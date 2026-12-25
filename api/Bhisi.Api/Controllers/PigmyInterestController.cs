using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Bhisi.Api.Data;
using Bhisi.Api.Helpers;
using Bhisi.Api.Models;
using Bhisi.Api.Services;

namespace Bhisi.Api.Controllers
{
    [Route("api/[controller]")]
    [ApiController]
    [Authorize]
    [EnforceBranchScope]
    public class PigmyInterestController : ControllerBase
    {
        private readonly AppDbContext _context;

        public PigmyInterestController(AppDbContext context)
        {
            _context = context;
        }

        public class InterestPreviewResult
        {
            public int PigmyAccountId { get; set; }
            public int PigmySchemeId { get; set; }
            public string AccountNo { get; set; } = string.Empty;
            public string CustomerName { get; set; } = string.Empty;
            public string MemberName { get; set; } = string.Empty;
            public string SchemeName { get; set; } = string.Empty;
            public decimal AppliedInterestRate { get; set; }
            public string CalculationMethod { get; set; } = string.Empty;
            public string PostingMethod { get; set; } = "CapitalizeToPrincipal";
            public decimal CurrentBalance { get; set; }
            public decimal CalculatedInterest { get; set; }
        }

        [HttpGet("CalculatePreview")]
        public async Task<ActionResult<IEnumerable<InterestPreviewResult>>> CalculatePreview(
            DateTime startDate,
            DateTime endDate,
            [FromQuery] int? branchId = null,
            [FromQuery] int? pigmySchemeId = null)
        {
            if (endDate.Date < startDate.Date)
            {
                return BadRequest(new { message = "अखेरची तारीख सुरुवातीच्या तारखेपेक्षा मोठी असणे आवश्यक आहे." });
            }

            int? scopedBranch = User?.Identity?.IsAuthenticated == true
                ? User.ResolveOptionalBranchId(branchId > 0 ? branchId : null)
                : (branchId > 0 ? branchId : null);

            var query = _context.PigmyAccounts
                .AsNoTracking()
                .Include(a => a.Customer)
                .Include(a => a.PigmyScheme)
                    .ThenInclude(s => s!.Slabs)
                .Where(a => a.Status == "Active");

            if (scopedBranch.HasValue && scopedBranch.Value > 0)
            {
                query = query.Where(a => a.BranchID == scopedBranch.Value);
            }

            if (pigmySchemeId.HasValue && pigmySchemeId.Value > 0)
            {
                query = query.Where(a => a.PigmySchemeID == pigmySchemeId.Value);
            }

            var activeAccounts = await query.ToListAsync();
            var alreadyPostedAccountIds = (await _context.PigmyInterestLogs
                .AsNoTracking()
                .Where(l => l.Status != "CANCELLED" &&
                            l.PeriodStartDate.Date == startDate.Date &&
                            l.PeriodEndDate.Date == endDate.Date)
                .Select(l => l.PigmyAccountId)
                .Distinct()
                .ToListAsync())
                .ToHashSet();

            var results = new List<InterestPreviewResult>();

            foreach (var account in activeAccounts)
            {
                if (account.PigmyScheme == null) continue;
                if (alreadyPostedAccountIds.Contains(account.PigmyAccountID)) continue;

                DateTime cycleStart = (account.EffectiveStartDate ?? account.OpeningDate).Date;
                if (endDate.Date <= cycleStart) continue;

                DateTime effectiveMaturity = PigmyInterestCalculationService.ResolveEffectiveMaturityDate(account);
                bool isPremature = endDate.Date < effectiveMaturity;
                int elapsedDays = Math.Max(0, (int)(endDate.Date - cycleStart).TotalDays);

                var slabRes = PigmyInterestCalculationService.ResolveApplicableSlab(account.PigmyScheme, elapsedDays, isPremature);
                if (slabRes.InterestRate <= 0m) continue;

                decimal alreadyCapitalized = await _context.PigmyInterestLogs
                    .AsNoTracking()
                    .Where(l => l.PigmyAccountId == account.PigmyAccountID &&
                                l.Status != "CANCELLED" &&
                                l.PostingTarget != "Payable")
                    .SumAsync(l => (decimal?)l.InterestAmount) ?? 0m;

                decimal principalBase = Math.Max(0m, account.TotalDepositedAmount - alreadyCapitalized);
                DateTime calcStart = startDate.Date > cycleStart ? startDate.Date : cycleStart;

                decimal periodInterest;
                if (slabRes.NormalizedMethod == "FLAT")
                {
                    int daysInWindow = Math.Max(0, (int)(endDate.Date - calcStart).TotalDays);
                    periodInterest = Math.Round(
                        (principalBase * slabRes.InterestRate * daysInWindow) / (slabRes.InterestDaysInYear * 100m),
                        2,
                        MidpointRounding.AwayFromZero);
                }
                else
                {
                    periodInterest = await PigmyInterestCalculationService.CalculateClosureOrPeriodInterestAsync(
                        _context,
                        account,
                        principalBase,
                        slabRes,
                        calcStart,
                        endDate.Date);
                }

                if (periodInterest > 0m)
                {
                    string custName = account.Customer != null
                        ? string.Join(" ", new[] { account.Customer.FirstName, account.Customer.MiddleName, account.Customer.LastName }
                            .Where(s => !string.IsNullOrWhiteSpace(s))).Trim()
                        : string.Empty;

                    bool isProvisionScheme = string.Equals(
                        account.PigmyScheme.InterestPostingMethod?.Trim(),
                        "ProvisionToPayable",
                        StringComparison.OrdinalIgnoreCase);

                    results.Add(new InterestPreviewResult
                    {
                        PigmyAccountId = account.PigmyAccountID,
                        PigmySchemeId = account.PigmySchemeID,
                        AccountNo = account.AccountNo,
                        CustomerName = custName,
                        MemberName = custName,
                        SchemeName = account.PigmyScheme.SchemeName,
                        AppliedInterestRate = slabRes.InterestRate,
                        CalculationMethod = slabRes.MethodDisplayLabel,
                        PostingMethod = isProvisionScheme ? "ProvisionToPayable" : "CapitalizeToPrincipal",
                        CurrentBalance = account.TotalDepositedAmount,
                        CalculatedInterest = periodInterest
                    });
                }
            }

            return Ok(results);
        }

        public class PostInterestRequest
        {
            public DateTime StartDate { get; set; }
            public DateTime EndDate { get; set; }
            public DateTime? PostingDate { get; set; }
            public int BranchId { get; set; } = 1;
            public int? PigmySchemeId { get; set; }
        }

        [HttpPost("PostInterest")]
        public async Task<IActionResult> PostInterest([FromBody] PostInterestRequest request)
        {
            int targetBranchId = User?.Identity?.IsAuthenticated == true
                ? User.ResolveBranchId(request.BranchId > 0 ? request.BranchId : 1)
                : (request.BranchId > 0 ? request.BranchId : 1);

            DateTime guardPostDate = request.PostingDate?.Date ?? request.EndDate.Date;
            string? pigmyIntGuardErr = await TransactionDateGuardHelper.ValidateOpenBranchDateAsync(
                _context,
                targetBranchId,
                guardPostDate,
                "पिग्मी व्याज पोस्टिंग");
            if (pigmyIntGuardErr != null)
            {
                return BadRequest(new { message = pigmyIntGuardErr });
            }

            var dupQuery = _context.PigmyInterestLogs
                .Include(l => l.PigmyAccount)
                .Where(l =>
                    l.Status != "CANCELLED" &&
                    l.PeriodStartDate.Date == request.StartDate.Date &&
                    l.PeriodEndDate.Date == request.EndDate.Date &&
                    (l.PigmyAccount == null || l.PigmyAccount.BranchID == targetBranchId));

            if (request.PigmySchemeId.HasValue && request.PigmySchemeId.Value > 0)
            {
                int sid = request.PigmySchemeId.Value;
                var duplicateSchemeExists = await dupQuery.AnyAsync(l => l.PigmyAccount != null && l.PigmyAccount.PigmySchemeID == sid);
                if (duplicateSchemeExists)
                {
                    return BadRequest(new { message = $"दिनांक {request.StartDate:dd/MM/yyyy} ते {request.EndDate:dd/MM/yyyy} या कालावधीचे निवडलेल्या पिग्मी योजनेचे व्याज आधीच खात्यावर जमा (Post) केलेले आहे." });
                }
            }

            var previewsResp = await CalculatePreview(request.StartDate, request.EndDate, targetBranchId, request.PigmySchemeId);
            if (previewsResp.Result is not OkObjectResult okResult)
                return BadRequest(new { message = "व्याज गणना करण्यात त्रुटी आली." });

            var previews = okResult.Value as List<InterestPreviewResult>;
            if (previews == null || !previews.Any())
            {
                bool anyAlreadyPostedInBranch = await dupQuery.AnyAsync();
                if (anyAlreadyPostedInBranch)
                {
                    return BadRequest(new { message = $"दिनांक {request.StartDate:dd/MM/yyyy} ते {request.EndDate:dd/MM/yyyy} या कालावधीचे पिग्मी व्याज आधीच खात्यावर जमा (Post) केलेले आहे." });
                }
                return Ok(new { message = "या कालावधीत जमा करण्यासाठी कोणतेही व्याज शिल्लक नाही." });
            }

            var accountsList = await _context.PigmyAccounts
                .Include(a => a.PigmyScheme)
                .Where(a => previews.Select(p => p.PigmyAccountId).Contains(a.PigmyAccountID))
                .ToListAsync();

            // Validate ALL Scheme GL Mappings dynamically upfront (ZERO hardcoded ledger lookups!)
            foreach (var acc in accountsList)
            {
                if (acc.PigmyScheme == null ||
                    !acc.PigmyScheme.PigmyLiabilityLedgerID.HasValue || acc.PigmyScheme.PigmyLiabilityLedgerID.Value <= 0 ||
                    !acc.PigmyScheme.InterestExpenseLedgerID.HasValue || acc.PigmyScheme.InterestExpenseLedgerID.Value <= 0)
                {
                    return BadRequest(new
                    {
                        message = $"पिग्मी योजना '{acc.PigmyScheme?.SchemeName ?? "अज्ञात"}' साठी 'पिग्मी ठेव देयता लेजर' किंवा 'पिग्मी व्याज खर्च लेजर' मॅप केलेले नाही. कृपया प्रथम 'पिग्मी योजना मास्टर' मध्ये लेजर मॅपिंग पूर्ण करा."
                    });
                }

                bool isProvision = string.Equals(
                    acc.PigmyScheme.InterestPostingMethod?.Trim(),
                    "ProvisionToPayable",
                    StringComparison.OrdinalIgnoreCase);

                if (isProvision && (!acc.PigmyScheme.InterestPayableLedgerID.HasValue || acc.PigmyScheme.InterestPayableLedgerID.Value <= 0))
                {
                    return BadRequest(new
                    {
                        message = $"पिग्मी योजना '{acc.PigmyScheme.SchemeName}' साठी व्याज पोस्टिंग पद्धत 'देणे व्याज तरतूद (Provision)' आहे, परंतु 'पिग्मी देणे व्याज तरतूद लेजर (Interest Payable GL)' मॅप केलेले नाही. कृपया प्रथम 'पिग्मी योजना मास्टर' मध्ये लेजर मॅपिंग पूर्ण करा."
                    });
                }
            }

            int userId = User?.Identity?.IsAuthenticated == true && User.GetUserId() > 0 ? User.GetUserId() : 1;

            IDbContextTransaction? transaction = _context.Database.IsRelational()
                ? await _context.Database.BeginTransactionAsync()
                : null;
            try
            {
                DateTime effPostDate = request.PostingDate?.Date ?? request.EndDate.Date;
                var todayStr = effPostDate.ToString("yyyyMMdd");
                var lastVoucher = await _context.Vouchers.OrderByDescending(v => v.VoucherID).FirstOrDefaultAsync();
                int nextSeq = (lastVoucher?.VoucherID ?? 0) + 1;

                decimal totalInterestToPost = previews.Sum(p => p.CalculatedInterest);
                var voucherDetails = new List<VoucherDetail>();

                var groupedByScheme = previews.GroupBy(p =>
                {
                    var acc = accountsList.First(a => a.PigmyAccountID == p.PigmyAccountId);
                    return acc.PigmyScheme!;
                });

                foreach (var group in groupedByScheme)
                {
                    var scheme = group.Key;
                    decimal schemeInterest = group.Sum(x => x.CalculatedInterest);
                    if (schemeInterest <= 0m) continue;

                    bool isProvision = string.Equals(
                        scheme.InterestPostingMethod?.Trim(),
                        "ProvisionToPayable",
                        StringComparison.OrdinalIgnoreCase);

                    voucherDetails.Add(new VoucherDetail
                    {
                        LedgerID = scheme.InterestExpenseLedgerID!.Value,
                        DrCr = "Dr",
                        Amount = schemeInterest
                    });

                    if (isProvision)
                    {
                        foreach (var item in group)
                        {
                            if (item.CalculatedInterest <= 0m) continue;
                            var acc = accountsList.First(a => a.PigmyAccountID == item.PigmyAccountId);
                            voucherDetails.Add(new VoucherDetail
                            {
                                LedgerID = scheme.InterestPayableLedgerID!.Value,
                                CustomerID = acc.CustomerID > 0 ? acc.CustomerID : null,
                                DrCr = "Cr",
                                Amount = item.CalculatedInterest
                            });
                        }
                    }
                    else
                    {
                        voucherDetails.Add(new VoucherDetail
                        {
                            LedgerID = scheme.PigmyLiabilityLedgerID!.Value,
                            DrCr = "Cr",
                            Amount = schemeInterest
                        });
                    }
                }

                bool hasProvision = accountsList.Any(a =>
                    string.Equals(a.PigmyScheme?.InterestPostingMethod?.Trim(), "ProvisionToPayable", StringComparison.OrdinalIgnoreCase));
                bool hasCapitalize = accountsList.Any(a =>
                    !string.Equals(a.PigmyScheme?.InterestPostingMethod?.Trim(), "ProvisionToPayable", StringComparison.OrdinalIgnoreCase));

                string narrationPrefix = hasProvision && !hasCapitalize
                    ? "पिग्मी देणे व्याज तरतूद (Provision)"
                    : (hasProvision && hasCapitalize ? "पिग्मी व्याज पोस्टिंग व तरतूद" : "पिग्मी व्याज पोस्टिंग");

                var voucher = new Voucher
                {
                    BranchID = targetBranchId,
                    VoucherNo = $"VCH-INT-{todayStr}-{nextSeq:D4}",
                    VoucherDate = effPostDate,
                    VoucherType = "Journal",
                    Status = "Pending",
                    TotalAmount = totalInterestToPost,
                    Narration = $"{narrationPrefix} ({request.StartDate:dd/MM/yyyy} ते {request.EndDate:dd/MM/yyyy})",
                    CreatedBy = userId,
                    CreatedOn = DateTime.Now,
                    VoucherDetails = voucherDetails
                };

                _context.Vouchers.Add(voucher);
                await _context.SaveChangesAsync();
                await VoucherBalanceHelper.EnsureBalancedInContextAsync(_context, voucher.VoucherID, voucher.VoucherNo);

                foreach (var p in previews)
                {
                    var account = accountsList.First(a => a.PigmyAccountID == p.PigmyAccountId);
                    bool isProvision = string.Equals(
                        account.PigmyScheme?.InterestPostingMethod?.Trim(),
                        "ProvisionToPayable",
                        StringComparison.OrdinalIgnoreCase);

                    if (!isProvision)
                    {
                        account.TotalDepositedAmount = Math.Round(account.TotalDepositedAmount + p.CalculatedInterest, 2, MidpointRounding.AwayFromZero);
                    }

                    _context.PigmyInterestLogs.Add(new PigmyInterestLog
                    {
                        PigmyAccountId = p.PigmyAccountId,
                        CalculationDate = effPostDate,
                        PeriodStartDate = request.StartDate,
                        PeriodEndDate = request.EndDate,
                        InterestAmount = p.CalculatedInterest,
                        VoucherId = voucher.VoucherID,
                        PostingTarget = isProvision ? "Payable" : "Principal"
                    });

                    if (isProvision)
                    {
                        _context.PigmyTransactions.Add(new PigmyTransaction
                        {
                            PigmyAccountID = account.PigmyAccountID,
                            TransactionDate = effPostDate,
                            ValueDate = effPostDate,
                            TransactionType = "INTEREST_PROVISION",
                            DrAmount = 0,
                            CrAmount = 0,
                            BalanceAmount = account.TotalDepositedAmount,
                            Narration = $"पिग्मी देणे व्याज तरतूद ₹{p.CalculatedInterest:N2} ({request.StartDate:dd/MM/yyyy} ते {request.EndDate:dd/MM/yyyy}) - {voucher.VoucherNo}",
                            ReferenceId = voucher.VoucherNo,
                            MakerId = userId,
                            PostedOn = DateTime.Now
                        });
                    }
                    else
                    {
                        _context.PigmyTransactions.Add(new PigmyTransaction
                        {
                            PigmyAccountID = account.PigmyAccountID,
                            TransactionDate = effPostDate,
                            ValueDate = effPostDate,
                            TransactionType = "INTEREST",
                            DrAmount = 0,
                            CrAmount = p.CalculatedInterest,
                            BalanceAmount = account.TotalDepositedAmount,
                            Narration = $"पिग्मी व्याज जमा ({request.StartDate:dd/MM/yyyy} ते {request.EndDate:dd/MM/yyyy}) - {voucher.VoucherNo}",
                            ReferenceId = voucher.VoucherNo,
                            MakerId = userId,
                            PostedOn = DateTime.Now
                        });
                    }
                }

                await _context.SaveChangesAsync();
                if (transaction != null)
                {
                    await transaction.CommitAsync();
                }

                return Ok(new
                {
                    message = hasProvision && !hasCapitalize
                        ? $"एकूण {previews.Count} पिग्मी खात्यांसाठी ₹{totalInterestToPost:N2} देणे व्याज तरतूद (Provision) करून व्हाउचर क्र. {voucher.VoucherNo} तयार केले."
                        : $"एकूण {previews.Count} पिग्मी खात्यांवर ₹{totalInterestToPost:N2} व्याज पोस्ट करून व्हाउचर क्र. {voucher.VoucherNo} तयार केले.",
                    voucherNo = voucher.VoucherNo,
                    voucherId = voucher.VoucherID
                });
            }
            catch (Exception ex)
            {
                if (transaction != null)
                {
                    await transaction.RollbackAsync();
                }
                return BadRequest(new { message = "व्याज जमा करताना त्रुटी आली: " + ex.Message });
            }
            finally
            {
                if (transaction != null)
                {
                    await transaction.DisposeAsync();
                }
            }
        }
    }
}
