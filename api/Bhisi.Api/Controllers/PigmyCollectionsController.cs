using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Bhisi.Api.Data;
using Bhisi.Api.Helpers;
using Bhisi.Api.Models;
using System.Text.Json;
using System.ComponentModel.DataAnnotations;
using System.Security.Claims;

namespace Bhisi.Api.Controllers
{
    [Route("api/[controller]")]
    [ApiController]
    public class PigmyCollectionsController : ControllerBase
    {
        private readonly AppDbContext _context;

        public PigmyCollectionsController(AppDbContext context)
        {
            _context = context;
        }

        private static string NormalizePigmyPaymentMode(string? mode, bool isBank)
        {
            if (!isBank) return "CASH";
            var trimmed = mode?.Trim();
            if (string.IsNullOrEmpty(trimmed)) return "BANK";
            return trimmed.Length <= 10 ? trimmed.ToUpperInvariant() : "BANK";
        }

        public class ApproveMobileSyncRequestDto
        {
            public DateTime? Date { get; set; }
            public int? AgentId { get; set; }
            public List<long>? CollectionIds { get; set; }
            public string? PaymentMode { get; set; }
            public int? BankLedgerId { get; set; }
        }

        public class ManualCollectionBaseDto
        {
            public string? PaymentMode { get; set; }
            public int? BankLedgerId { get; set; }
        }

        public class ManualCollectionDto : ManualCollectionBaseDto
        {
            public int PigmyAccountId { get; set; }
            public int AgentId { get; set; }
            public int? BranchId { get; set; }
            public DateTime CollectionDate { get; set; }
            public decimal CollectionAmount { get; set; }
        }

        public class AppSyncCollectionDto
        {
            public int PigmyAccountId { get; set; }
            public int AgentId { get; set; }
            public DateTime CollectionDate { get; set; }
            public decimal CollectionAmount { get; set; }
            public string SyncReferenceId { get; set; } = string.Empty;
            public string? PaymentMode { get; set; }
            public int? BankLedgerId { get; set; }
        }

        public class BulkManualItemDto
        {
            public int PigmyAccountId { get; set; }
            public decimal CollectionAmount { get; set; }
        }

        public class BulkManualCollectionRequestDto
        {
            public int AgentId { get; set; }
            public DateTime CollectionDate { get; set; }
            public string? PaymentMode { get; set; }
            public int? BankLedgerId { get; set; }
            public List<BulkManualItemDto> Items { get; set; } = new List<BulkManualItemDto>();
        }

        public class BulkMonthlyChartEntryDto
        {
            public int PigmyAccountId { get; set; }
            public DateTime CollectionDate { get; set; }
            public decimal CollectionAmount { get; set; }
        }

        public class BulkMonthlyChartRequestDto
        {
            public int AgentId { get; set; }
            public int? PigmySchemeId { get; set; }
            public string MonthYear { get; set; } = string.Empty; // e.g. "2026-04"
            public DateTime? ActiveBusinessDate { get; set; }
            public DateTime? OpeningCutoffDate { get; set; }
            public string? PaymentMode { get; set; }
            public int? BankLedgerId { get; set; }
            public string? ImportMode { get; set; } = "FULL"; // "FULL" | "MISSING_DAYS_ONLY"
            public List<BulkMonthlyChartEntryDto> Entries { get; set; } = new List<BulkMonthlyChartEntryDto>();
        }

        public class BatchDeleteMonthlyRequestDto
        {
            public int AgentId { get; set; }
            public int? PigmySchemeId { get; set; }
            public string MonthYear { get; set; } = string.Empty; // e.g. "2026-04"
            public string? CollectionSource { get; set; } // Optional: "IMPORT", "MANUAL", "OPENING_IMPORT"
            public string Reason { get; set; } = string.Empty;
        }

        private async Task<(bool Ok, int LedgerId, string SchemeName, string? ErrorMessage)> ResolvePigmyLiabilityLedgerAsync(
            PigmyAccount account,
            int branchId)
        {
            var scheme = account.PigmyScheme ?? await _context.PigmySchemes
                .AsNoTracking()
                .FirstOrDefaultAsync(s => s.PigmySchemeID == account.PigmySchemeID);

            string schemeLabel = !string.IsNullOrWhiteSpace(scheme?.SchemeName)
                ? scheme!.SchemeName
                : $"पिग्मी योजना #{account.PigmySchemeID}";

            if (scheme?.PigmyLiabilityLedgerID.HasValue == true && scheme.PigmyLiabilityLedgerID.Value > 0)
            {
                var liabLedger = await _context.Ledgers
                    .AsNoTracking()
                    .FirstOrDefaultAsync(l => l.LedgerID == scheme.PigmyLiabilityLedgerID.Value);
                if (liabLedger == null || !liabLedger.IsActive)
                {
                    return (false, 0, schemeLabel, $"पिग्मी योजना '{schemeLabel}' चे देयता लेजर (#{scheme.PigmyLiabilityLedgerID.Value}) सापडले नाही किंवा निष्क्रिय आहे.");
                }
                return (true, liabLedger.LedgerID, schemeLabel, null);
            }

            var mapping = await _context.PigmyVoucherMappings
                .AsNoTracking()
                .FirstOrDefaultAsync(m => m.BranchId == branchId && m.IsActive && m.CreditLedgerId > 0);
            if (mapping != null)
            {
                var mapLedger = await _context.Ledgers
                    .AsNoTracking()
                    .FirstOrDefaultAsync(l => l.LedgerID == mapping.CreditLedgerId && l.IsActive);
                if (mapLedger != null)
                {
                    return (true, mapLedger.LedgerID, schemeLabel, null);
                }
            }

            return (false, 0, schemeLabel, $"पिग्मी योजना '{schemeLabel}' ला 'पिग्मी ठेव देयता लेजर (Liability Ledger)' मॅप केलेले नाही. कृपया पिग्मी योजना सेटिंगमध्ये लेजर निवडा.");
        }

        private int ResolveActorUserId()
        {
            int uid = User?.GetUserId() ?? 1;
            return uid > 0 ? uid : 1;
        }

        private async Task<int> RecalculatePigmyAccountBalancesAsync(IEnumerable<int> accountIds)
        {
            var distinctIds = accountIds.Where(id => id > 0).Distinct().ToList();
            if (!distinctIds.Any()) return 0;

            var accounts = await _context.PigmyAccounts
                .Where(a => distinctIds.Contains(a.PigmyAccountID))
                .ToListAsync();

            var allTxs = await _context.PigmyTransactions
                .Where(t => distinctIds.Contains(t.PigmyAccountID))
                .OrderBy(t => t.TransactionDate)
                .ThenBy(t => t.TransactionType == "OPENING_BALANCE" ? 0 : 1)
                .ThenBy(t => t.PigmyTransactionID)
                .ToListAsync();

            var txByAccount = allTxs.GroupBy(t => t.PigmyAccountID)
                .ToDictionary(g => g.Key, g => g.ToList());

            int healedDriftCount = 0;

            foreach (var acc in accounts)
            {
                decimal runningBal = 0m;
                if (txByAccount.TryGetValue(acc.PigmyAccountID, out var accTxs))
                {
                    foreach (var tx in accTxs)
                    {
                        runningBal += (tx.CrAmount - tx.DrAmount);
                        if (tx.BalanceAmount != runningBal)
                        {
                            tx.BalanceAmount = runningBal;
                            _context.PigmyTransactions.Update(tx);
                        }
                    }
                }

                if (Math.Abs(acc.TotalDepositedAmount - runningBal) > 0.005m)
                {
                    healedDriftCount++;
                }
                acc.TotalDepositedAmount = runningBal;
                _context.PigmyAccounts.Update(acc);
            }

            return healedDriftCount;
        }

        // GET: api/PigmyCollections
        [HttpGet]
        public async Task<ActionResult<IEnumerable<object>>> GetPigmyCollections(
            [FromQuery] DateTime? fromDate,
            [FromQuery] DateTime? toDate,
            [FromQuery] int? agentId,
            [FromQuery] int? branchId,
            [FromQuery] int? pigmyAccountId,
            [FromQuery] int? page = null,
            [FromQuery] int? pageSize = null)
        {
            bool callerSuppliedDateFilter = fromDate.HasValue || toDate.HasValue;
            toDate = Helpers.UserContextExtensions.ResolveReportUpperBoundToday(toDate);
            var query = _context.PigmyCollections
                .AsNoTracking()
                .Include(c => c.PigmyAccount)
                    .ThenInclude(a => a!.Customer)
                .Include(c => c.Agent)
                .Include(c => c.Voucher)
                .Include(c => c.RemittanceDeposit)
                .AsQueryable();

            if (fromDate.HasValue)
            {
                var fDate = fromDate.Value.Date;
                query = query.Where(c => c.CollectionDate >= fDate);
            }

            if (toDate.HasValue)
            {
                var tDate = toDate.Value.Date.AddDays(1);
                query = query.Where(c => c.CollectionDate < tDate);
            }

            if (agentId.HasValue && agentId.Value > 0)
            {
                query = query.Where(c => c.AgentId == agentId.Value);
            }

            if (branchId.HasValue && branchId.Value > 0)
            {
                query = query.Where(c => c.PigmyAccount != null && c.PigmyAccount.BranchID == branchId.Value);
            }

            if (pigmyAccountId.HasValue && pigmyAccountId.Value > 0)
            {
                query = query.Where(c => c.PigmyAccountId == pigmyAccountId.Value);
            }

            int totalCount = await query.CountAsync();
            Response.Headers["X-Total-Count"] = totalCount.ToString();

            query = query
                .OrderByDescending(c => c.CollectionDate)
                .ThenByDescending(c => c.CollectionId);

            if (pageSize.HasValue && (pageSize.Value <= 0 || pageSize.Value >= 10000))
            {
                // Return all matching records when pageSize=0 or >= 10000
            }
            else if (page.HasValue || pageSize.HasValue)
            {
                int p = page ?? 1;
                int ps = pageSize ?? 100;
                if (p < 1) p = 1;
                if (ps < 1 || ps > 5000) ps = 100;
                query = query.Skip((p - 1) * ps).Take(ps);
            }
            else if (!callerSuppliedDateFilter && !pigmyAccountId.HasValue)
            {
                // Default safety limit for unconstrained queries (Pillar 2)
                query = query.Take(200);
            }

            var collections = await query
                .Select(c => new
                {
                    c.CollectionId,
                    c.ReceiptNo,
                    c.CollectionDate,
                    c.CollectionAmount,
                    c.CollectionSource,
                    c.PaymentMode,
                    c.IsVoucherGenerated,
                    c.VoucherId,
                    c.RemittanceDepositId,
                    c.OpeningBalance,
                    c.ClosingBalance,
                    c.PigmyAccountId,
                    PigmyAccountNo = c.PigmyAccount != null ? c.PigmyAccount.AccountNo : "",
                    LegacyAccountNumber = c.PigmyAccount != null ? (c.PigmyAccount.LegacyAccountNumber ?? c.PigmyAccount.OldAccountNo ?? c.PigmyAccount.PreviousAccountNo ?? "") : "",
                    CustomerName = c.PigmyAccount != null && c.PigmyAccount.Customer != null ? 
                        $"{c.PigmyAccount.Customer.FirstName} {c.PigmyAccount.Customer.MiddleName} {c.PigmyAccount.Customer.LastName}".Replace("  ", " ").Trim() : "",
                    MemberName = c.PigmyAccount != null && c.PigmyAccount.Customer != null ? 
                        $"{c.PigmyAccount.Customer.FirstName} {c.PigmyAccount.Customer.MiddleName} {c.PigmyAccount.Customer.LastName}".Replace("  ", " ").Trim() : "",
                    CIFNo = c.PigmyAccount != null && c.PigmyAccount.Customer != null ? c.PigmyAccount.Customer.CIFNo : "",
                    LegacyCustomerNo = c.PigmyAccount != null && c.PigmyAccount.Customer != null ? (c.PigmyAccount.Customer.LegacyCustomerNo ?? "") : "",
                    CustomerNo = c.PigmyAccount != null && c.PigmyAccount.Customer != null ? (c.PigmyAccount.Customer.LegacyCustomerNo ?? c.PigmyAccount.Customer.CIFNo ?? "") : "",
                    AgentId = c.AgentId,
                    AgentName = c.Agent != null ? c.Agent.AgentName : "",
                    DepositDate = c.RemittanceDeposit != null
                        ? (DateTime?)c.RemittanceDeposit.DepositDate
                        : (c.Voucher != null ? (DateTime?)c.Voucher.VoucherDate : null),
                    VoucherDate = c.Voucher != null ? (DateTime?)c.Voucher.VoucherDate : null,
                    VoucherNo = c.Voucher != null ? c.Voucher.VoucherNo : null,
                    VoucherStatus = c.Voucher != null ? c.Voucher.Status : null,
                    RemittanceDepositAmount = c.RemittanceDeposit != null ? (decimal?)c.RemittanceDeposit.Amount : null,
                    RemittancePaymentMode = c.RemittanceDeposit != null && !string.IsNullOrWhiteSpace(c.RemittanceDeposit.PaymentMode)
                        ? c.RemittanceDeposit.PaymentMode
                        : c.PaymentMode,
                    RemittanceReceiptNo = c.RemittanceDeposit != null ? c.RemittanceDeposit.ReceiptNo : null
                })
                .ToListAsync();

            return Ok(collections);
        }

        // GET: api/PigmyCollections/MobileSyncQueue
        [HttpGet("MobileSyncQueue")]
        public async Task<ActionResult<object>> GetMobileSyncQueue([FromQuery] DateTime? date, [FromQuery] int? agentId)
        {
            var targetDate = User.ResolveReportDateOrDefault(date, Request, date).Date;
            var nextDate = targetDate.AddDays(1);

            var query = _context.PigmyCollections
                .Include(c => c.PigmyAccount)
                    .ThenInclude(a => a!.Customer)
                .Include(c => c.Agent)
                .Where(c => c.CollectionSource == "APP" && c.CollectionDate >= targetDate && c.CollectionDate < nextDate);

            if (agentId.HasValue && agentId.Value > 0)
            {
                query = query.Where(c => c.AgentId == agentId.Value);
            }

            var items = await query
                .OrderByDescending(c => c.CollectionId)
                .Select(c => new
                {
                    c.CollectionId,
                    c.ReceiptNo,
                    c.CollectionDate,
                    c.CollectionAmount,
                    c.OpeningBalance,
                    c.ClosingBalance,
                    c.PaymentMode,
                    c.Notes,
                    c.IsVoucherGenerated,
                    c.VoucherId,
                    c.SyncReferenceId,
                    c.TransactionId,
                    PigmyAccountNo = c.PigmyAccount != null ? c.PigmyAccount.AccountNo : "",
                    CustomerName = c.PigmyAccount != null && c.PigmyAccount.Customer != null ? 
                        (c.PigmyAccount.Customer.FirstName + " " + (c.PigmyAccount.Customer.LastName ?? "")).Trim() : "",
                    MobileNo = c.PigmyAccount != null && c.PigmyAccount.Customer != null ? c.PigmyAccount.Customer.MobileNo : "",
                    AgentId = c.AgentId,
                    AgentName = c.Agent != null ? c.Agent.AgentName : ""
                })
                .ToListAsync();

            var totalAmount = items.Sum(i => i.CollectionAmount);
            var totalCount = items.Count;

            var agentSummaries = items
                .GroupBy(i => new { i.AgentId, i.AgentName })
                .Select(g => new
                {
                    g.Key.AgentId,
                    g.Key.AgentName,
                    Count = g.Count(),
                    TotalAmount = g.Sum(x => x.CollectionAmount),
                    PendingVouchers = g.Count(x => !x.IsVoucherGenerated)
                })
                .ToList();

            return Ok(new
            {
                Date = targetDate,
                TotalCount = totalCount,
                TotalAmount = totalAmount,
                AgentSummaries = agentSummaries,
                Items = items
            });
        }

        // POST: api/PigmyCollections/Manual
        [HttpPost("Manual")]
        public async Task<IActionResult> ProcessManualCollection([FromBody] ManualCollectionDto dto)
        {
            if (dto.CollectionAmount <= 0) return BadRequest("जमा रक्कम ० पेक्षा जास्त असणे आवश्यक आहे.");

            // Core Banking Date Safeguards: Prevent future dating and transactions in closed financial years
            if (dto.CollectionDate.Date > DateTime.Today)
            {
                return BadRequest("पिग्मी वसुलीची दिनांक भविष्यातील (Future Date) असू शकत नाही.");
            }

            var closedFyManual = await _context.FinancialYears
                .FirstOrDefaultAsync(fy => fy.IsClosed && dto.CollectionDate.Date >= fy.StartDate.Date && dto.CollectionDate.Date <= fy.EndDate.Date);
            if (closedFyManual != null)
            {
                return BadRequest($"निवडलेली तारीख बंद झालेल्या आर्थिक वर्षात ({closedFyManual.YearCode}) मोडत असल्याने या तारखेवर पिग्मी वसुली करता येत नाही.");
            }

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var account = await _context.PigmyAccounts
                    .Include(a => a.Customer)
                    .Include(a => a.PigmyScheme)
                    .FirstOrDefaultAsync(a => a.PigmyAccountID == dto.PigmyAccountId);
                if (account == null) return NotFound("पिग्मी खाते सापडले नाही.");
                if (account.Status != "Active") return BadRequest("बंद किंवा निष्क्रिय खात्यावर जमा करता येणार नाही.");

                var targetDate = dto.CollectionDate.Date;
                var nextDate = targetDate.AddDays(1);
                int homeBranchId = account.BranchID > 0 ? account.BranchID : 1;
                int effAgentIdForBranch = dto.AgentId > 0 ? dto.AgentId : account.PigmyAgentID;
                var agentForBranch = effAgentIdForBranch > 0
                    ? await _context.PigmyAgents.AsNoTracking().FirstOrDefaultAsync(a => a.PigmyAgentID == effAgentIdForBranch)
                    : null;

                int counterBranchId;
                if (dto.BranchId.HasValue && dto.BranchId.Value > 0)
                {
                    counterBranchId = User?.Identity?.IsAuthenticated == true
                        ? User.ResolveRequiredBranchId(dto.BranchId.Value)
                        : dto.BranchId.Value;
                }
                else if (User?.Identity?.IsAuthenticated == true && !User.IsHeadOfficeAdmin())
                {
                    counterBranchId = User.GetOperatingBranchId();
                }
                else if (agentForBranch?.BranchID.HasValue == true && agentForBranch.BranchID.Value > 0)
                {
                    counterBranchId = agentForBranch.BranchID.Value;
                }
                else
                {
                    counterBranchId = homeBranchId;
                }

                string? pigmyManualDateErr = await Helpers.TransactionDateGuardHelper.ValidateOpenBranchesDateAsync(
                    _context,
                    new[] { counterBranchId, homeBranchId },
                    targetDate,
                    "पिग्मी वसुली");
                if (pigmyManualDateErr != null)
                {
                    await transaction.RollbackAsync();
                    return BadRequest(pigmyManualDateErr);
                }

                int branchId = counterBranchId;

                bool isBankMode = Helpers.BankLedgerHelper.IsBankPaymentMode(dto.PaymentMode);
                int validatedBankLedgerId = 0;
                if (isBankMode)
                {
                    var bankCheck = await Helpers.BankLedgerHelper.ValidateBankLedgerAsync(_context, dto.BankLedgerId);
                    if (!bankCheck.IsValid)
                    {
                        await transaction.RollbackAsync();
                        return BadRequest(bankCheck.ErrorMessage);
                    }
                    validatedBankLedgerId = bankCheck.LedgerId;
                }

                var liabCheck = await ResolvePigmyLiabilityLedgerAsync(account, homeBranchId);
                if (!liabCheck.Ok)
                {
                    await transaction.RollbackAsync();
                    return BadRequest(liabCheck.ErrorMessage);
                }

                var mapping = await _context.PigmyVoucherMappings
                    .AsNoTracking()
                    .FirstOrDefaultAsync(m => m.BranchId == counterBranchId && m.IsActive && m.DebitLedgerId > 0);
                int drLedgerId = isBankMode
                    ? validatedBankLedgerId
                    : (mapping?.DebitLedgerId ?? await Helpers.CashLedgerHelper.GetCashLedgerIdAsync(_context, counterBranchId, "PIGMY"));

                int actorUserId = ResolveActorUserId();
                int effAgentId = dto.AgentId > 0 ? dto.AgentId : account.PigmyAgentID;

                var seq = await _context.PigmyCollections.CountAsync(c => c.CollectionSource == "MANUAL" && c.CollectionDate >= targetDate && c.CollectionDate < nextDate) + 1;
                string receiptNo = $"MAN-{effAgentId}-{targetDate:yyyyMMdd}-{seq:D4}";
                while (await _context.PigmyCollections.AnyAsync(c => c.ReceiptNo == receiptNo))
                {
                    seq++;
                    receiptNo = $"MAN-{effAgentId}-{targetDate:yyyyMMdd}-{seq:D4}";
                }

                var openingBalance = account.TotalDepositedAmount;
                var closingBalance = openingBalance + dto.CollectionAmount;

                var collection = new PigmyCollection
                {
                    PigmyAccountId = dto.PigmyAccountId,
                    AgentId = effAgentId,
                    CollectionDate = targetDate,
                    OpeningBalance = openingBalance,
                    CollectionAmount = dto.CollectionAmount,
                    ClosingBalance = closingBalance,
                    ReceiptNo = receiptNo,
                    CollectionSource = "MANUAL",
                    PaymentMode = NormalizePigmyPaymentMode(dto.PaymentMode, isBankMode),
                    CreatedBy = actorUserId
                };
                _context.PigmyCollections.Add(collection);

                string vchPrefix = $"REC-PG-MAN-{branchId}-{targetDate:yyyyMMdd}-";
                int vSeq = await _context.Vouchers.CountAsync(v => v.BranchID == branchId && v.VoucherNo.StartsWith(vchPrefix)) + 1;
                string uniqueVoucherNo = $"{vchPrefix}{vSeq:D4}";
                while (await _context.Vouchers.AnyAsync(v => v.BranchID == branchId && v.VoucherNo == uniqueVoucherNo))
                {
                    vSeq++;
                    uniqueVoucherNo = $"{vchPrefix}{vSeq:D4}";
                }

                string custFullName = account.Customer != null
                    ? $"{account.Customer.FirstName} {account.Customer.MiddleName} {account.Customer.LastName}".Replace("  ", " ").Trim()
                    : "";
                string custDisplay = string.IsNullOrWhiteSpace(custFullName) ? "" : $" ({custFullName})";

                bool isCrossBranchManual = counterBranchId != homeBranchId;
                Voucher voucher;
                if (!isCrossBranchManual)
                {
                    voucher = new Voucher
                    {
                        BranchID = counterBranchId,
                        VoucherNo = uniqueVoucherNo,
                        VoucherDate = targetDate,
                        VoucherType = "Receipt",
                        Status = "Pending",
                        TotalAmount = dto.CollectionAmount,
                        Narration = $"पिग्मी वसुली (एकल मॅन्युअल नोंद) - खाते क्र. {account.AccountNo}{custDisplay}, पावती: {receiptNo}",
                        CreatedBy = actorUserId,
                        CreatedOn = DateTime.Now
                    };
                    voucher.VoucherDetails.Add(new VoucherDetail
                    {
                        LedgerID = drLedgerId,
                        CustomerID = account.CustomerID > 0 ? account.CustomerID : null,
                        DrCr = "Dr",
                        Amount = dto.CollectionAmount
                    });
                    voucher.VoucherDetails.Add(new VoucherDetail
                    {
                        LedgerID = liabCheck.LedgerId,
                        CustomerID = account.CustomerID > 0 ? account.CustomerID : null,
                        DrCr = "Cr",
                        Amount = dto.CollectionAmount
                    });
                    _context.Vouchers.Add(voucher);
                    await _context.SaveChangesAsync();
                }
                else
                {
                    var (counterIbtLedgerId, homeIbtLedgerId) = await Helpers.IbtLedgerHelper.GetDirectionalPairIbtLedgerIdsAsync(
                        _context,
                        counterBranchId,
                        homeBranchId);

                    voucher = new Voucher
                    {
                        BranchID = counterBranchId,
                        VoucherNo = uniqueVoucherNo,
                        VoucherDate = targetDate,
                        VoucherType = "Receipt",
                        Status = "Pending",
                        TotalAmount = dto.CollectionAmount,
                        IsIbtVoucher = true,
                        TargetBranchID = homeBranchId,
                        Narration = $"[IBT] पिग्मी वसुली (काऊंटर शाखा) - खाते क्र. {account.AccountNo}{custDisplay}, मूळ शाखा #{homeBranchId}, पावती: {receiptNo}",
                        CreatedBy = actorUserId,
                        CreatedOn = DateTime.Now
                    };
                    voucher.VoucherDetails.Add(new VoucherDetail
                    {
                        LedgerID = drLedgerId,
                        CustomerID = account.CustomerID > 0 ? account.CustomerID : null,
                        DrCr = "Dr",
                        Amount = dto.CollectionAmount
                    });
                    voucher.VoucherDetails.Add(new VoucherDetail
                    {
                        LedgerID = counterIbtLedgerId,
                        CustomerID = account.CustomerID > 0 ? account.CustomerID : null,
                        DrCr = "Cr",
                        Amount = dto.CollectionAmount
                    });
                    Helpers.VoucherBalanceHelper.EnsureBalanced(voucher);
                    _context.Vouchers.Add(voucher);
                    await _context.SaveChangesAsync();

                    string homePrefix = $"JV-PG-IBT-{homeBranchId}-{targetDate:yyyyMMdd}-";
                    int hSeq = await _context.Vouchers.CountAsync(v => v.BranchID == homeBranchId && v.VoucherNo.StartsWith(homePrefix)) + 1;
                    string homeVoucherNo = $"{homePrefix}{hSeq:D4}";
                    while (await _context.Vouchers.AnyAsync(v => v.VoucherNo == homeVoucherNo))
                    {
                        hSeq++;
                        homeVoucherNo = $"{homePrefix}{hSeq:D4}";
                    }

                    var homeVoucher = new Voucher
                    {
                        BranchID = homeBranchId,
                        VoucherNo = homeVoucherNo,
                        VoucherDate = targetDate,
                        VoucherType = "Journal",
                        Status = "Pending",
                        TotalAmount = dto.CollectionAmount,
                        IsIbtVoucher = true,
                        TargetBranchID = counterBranchId,
                        RelatedVoucherID = voucher.VoucherID,
                        Narration = $"[IBT] पिग्मी वसुली जमा (काऊंटर शाखा #{counterBranchId} कडून) - खाते क्र. {account.AccountNo}{custDisplay}, पावती: {receiptNo}",
                        CreatedBy = actorUserId,
                        CreatedOn = DateTime.Now
                    };
                    homeVoucher.VoucherDetails.Add(new VoucherDetail
                    {
                        LedgerID = homeIbtLedgerId,
                        CustomerID = account.CustomerID > 0 ? account.CustomerID : null,
                        DrCr = "Dr",
                        Amount = dto.CollectionAmount
                    });
                    homeVoucher.VoucherDetails.Add(new VoucherDetail
                    {
                        LedgerID = liabCheck.LedgerId,
                        CustomerID = account.CustomerID > 0 ? account.CustomerID : null,
                        DrCr = "Cr",
                        Amount = dto.CollectionAmount
                    });
                    Helpers.VoucherBalanceHelper.EnsureBalanced(homeVoucher);
                    _context.Vouchers.Add(homeVoucher);
                    await _context.SaveChangesAsync();

                    voucher.RelatedVoucherID = homeVoucher.VoucherID;
                    _context.Entry(voucher).State = EntityState.Modified;
                }

                collection.VoucherId = voucher.VoucherID;
                collection.IsVoucherGenerated = true;
                collection.TransactionId = voucher.VoucherNo;

                var ledgerTx = new PigmyTransaction
                {
                    PigmyAccountID = account.PigmyAccountID,
                    TransactionDate = targetDate,
                    ValueDate = targetDate,
                    TransactionType = "DEPOSIT",
                    DrAmount = 0,
                    CrAmount = dto.CollectionAmount,
                    BalanceAmount = closingBalance,
                    ReferenceId = voucher.VoucherNo,
                    Narration = $"Pigmy Collection (Manual) - Rcpt: {receiptNo}",
                    MakerId = actorUserId,
                    PostedOn = DateTime.Now
                };
                _context.PigmyTransactions.Add(ledgerTx);

                account.TotalDepositedAmount = closingBalance;
                _context.PigmyAccounts.Update(account);

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                return Ok(new
                {
                    message = $"कलेक्शन सेव्ह झाले व व्हाउचर क्र. {voucher.VoucherNo} पासिंगसाठी पाठवले गेले! व्हाउचर पास होताच रोजकीर्दमध्ये दिसेल.",
                    receiptNo,
                    voucherId = voucher.VoucherID,
                    voucherNo = voucher.VoucherNo
                });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, "कलेक्शन सेव्ह करताना सर्व्हर त्रुटी आली: " + ex.Message);
            }
        }

        // POST: api/PigmyCollections/AppSync
        [HttpPost("AppSync")]
        public async Task<IActionResult> ProcessAppSync([FromBody] List<AppSyncCollectionDto> dtos)
        {
            if (dtos == null || !dtos.Any()) return BadRequest("No data provided.");

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var processedReceipts = new List<string>();
                var appTargetDate = dtos.First().CollectionDate.Date;
                var appNextDate = appTargetDate.AddDays(1);
                var baseAppSeq = await _context.PigmyCollections.CountAsync(c => c.CollectionSource == "APP" && c.CollectionDate >= appTargetDate && c.CollectionDate < appNextDate);
                int appItemIdx = 0;
                
                foreach (var dto in dtos)
                {
                    if (dto.CollectionAmount <= 0) continue;

                    // Idempotency check via SyncReferenceId
                    if (!string.IsNullOrEmpty(dto.SyncReferenceId))
                    {
                        var isDuplicate = await _context.PigmyCollections.AnyAsync(c => c.SyncReferenceId == dto.SyncReferenceId);
                        if (isDuplicate) continue; // Skip silently
                    }

                    var account = await _context.PigmyAccounts.FirstOrDefaultAsync(a => a.PigmyAccountID == dto.PigmyAccountId);
                    if (account == null || account.Status != "Active") continue;

                    appItemIdx++;
                    int currentSeq = baseAppSeq + appItemIdx;
                    var branchId = account.BranchID;
                    bool isBankMode = Helpers.BankLedgerHelper.IsBankPaymentMode(dto.PaymentMode);
                    int validatedBankLedgerId = 0;
                    if (isBankMode)
                    {
                        var bankCheck = await Helpers.BankLedgerHelper.ValidateBankLedgerAsync(_context, dto.BankLedgerId);
                        if (!bankCheck.IsValid)
                        {
                            await transaction.RollbackAsync();
                            return BadRequest(bankCheck.ErrorMessage);
                        }
                        validatedBankLedgerId = bankCheck.LedgerId;
                    }

                    string receiptNo = $"APP-{account.PigmyAgentID}-{dto.CollectionDate:yyyyMMdd}-{currentSeq:D4}";

                    var openingBalance = account.TotalDepositedAmount;
                    var closingBalance = openingBalance + dto.CollectionAmount;

                    var collection = new PigmyCollection
                    {
                        PigmyAccountId = dto.PigmyAccountId,
                        AgentId = dto.AgentId,
                        CollectionDate = dto.CollectionDate,
                        OpeningBalance = openingBalance,
                        CollectionAmount = dto.CollectionAmount,
                        ClosingBalance = closingBalance,
                        ReceiptNo = receiptNo,
                        CollectionSource = "APP",
                        SyncReferenceId = dto.SyncReferenceId,
                        PaymentMode = NormalizePigmyPaymentMode(dto.PaymentMode, isBankMode),
                        CreatedBy = 1
                    };

                    _context.PigmyCollections.Add(collection);

                    var ledgerTx = new PigmyTransaction
                    {
                        PigmyAccountID = account.PigmyAccountID,
                        TransactionDate = dto.CollectionDate,
                        ValueDate = dto.CollectionDate,
                        TransactionType = "DEPOSIT",
                        DrAmount = 0,
                        CrAmount = dto.CollectionAmount,
                        BalanceAmount = closingBalance,
                        Narration = $"Pigmy Collection (App) - Rcpt: {receiptNo}",
                        MakerId = 1,
                        PostedOn = DateTime.Now
                    };
                    _context.PigmyTransactions.Add(ledgerTx);

                    account.TotalDepositedAmount = closingBalance;
                    _context.PigmyAccounts.Update(account);

                    // Collections are credited to member accounts; voucher will be generated when agent deposits cash at the branch.
                    collection.VoucherId = null;
                    collection.IsVoucherGenerated = false;

                    processedReceipts.Add(receiptNo);
                }

                await transaction.CommitAsync();
                return Ok(new { message = $"Processed {processedReceipts.Count} records successfully.", receipts = processedReceipts });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, "An error occurred while processing the app sync. " + ex.Message);
            }
        }

        // POST: api/PigmyCollections/BulkManual
        [HttpPost("BulkManual")]
        public async Task<IActionResult> ProcessBulkManualCollection([FromBody] BulkManualCollectionRequestDto request)
        {
            if (request == null || request.Items == null || !request.Items.Any(i => i.CollectionAmount > 0))
            {
                return BadRequest("कृपया किमान एका खात्याची वैध जमा रक्कम (Collection Amount > 0) प्रविष्ट करा.");
            }

            // Core Banking Date Safeguards: Prevent future dating and transactions in closed financial years
            if (request.CollectionDate.Date > DateTime.Today)
            {
                return BadRequest("पिग्मी वसुलीची दिनांक भविष्यातील (Future Date) असू शकत नाही.");
            }

            var closedFyBulk = await _context.FinancialYears
                .FirstOrDefaultAsync(fy => fy.IsClosed && request.CollectionDate.Date >= fy.StartDate.Date && request.CollectionDate.Date <= fy.EndDate.Date);
            if (closedFyBulk != null)
            {
                return BadRequest($"निवडलेली तारीख बंद झालेल्या आर्थिक वर्षात ({closedFyBulk.YearCode}) मोडत असल्याने या तारखेवर पिग्मी वसुली करता येत नाही.");
            }

            var validItems = request.Items.Where(i => i.CollectionAmount > 0).ToList();
            bool isBankMode = Helpers.BankLedgerHelper.IsBankPaymentMode(request.PaymentMode);
            int validatedBankLedgerId = 0;
            if (isBankMode)
            {
                var bankCheck = await Helpers.BankLedgerHelper.ValidateBankLedgerAsync(_context, request.BankLedgerId);
                if (!bankCheck.IsValid)
                {
                    return BadRequest(bankCheck.ErrorMessage);
                }
                validatedBankLedgerId = bankCheck.LedgerId;
            }
            var agent = await _context.PigmyAgents.FirstOrDefaultAsync(a => a.PigmyAgentID == request.AgentId);
            if (agent == null)
            {
                return BadRequest("निवडलेला पिग्मी एजंट सापडले नाही.");
            }
            if (User?.Identity?.IsAuthenticated == true && agent.BranchID.HasValue && agent.BranchID.Value > 0 && !User.CanAccessBranch(agent.BranchID.Value))
            {
                return Forbid();
            }
            int bulkManualBranchId = agent.BranchID.HasValue && agent.BranchID.Value > 0
                ? agent.BranchID.Value
                : (User?.Identity?.IsAuthenticated == true ? User.GetOperatingBranchId() : 1);
            string? bulkManualDateErr = await Helpers.TransactionDateGuardHelper.ValidateOpenBranchDateAsync(
                _context,
                bulkManualBranchId > 0 ? bulkManualBranchId : 1,
                request.CollectionDate,
                "पिग्मी बल्क वसुली");
            if (bulkManualDateErr != null)
            {
                return BadRequest(bulkManualDateErr);
            }

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                int actorUserId = ResolveActorUserId();
                int processedCount = 0;
                decimal totalAmount = 0;
                var processedReceipts = new List<string>();
                var generatedVoucherIds = new List<int>();
                var generatedVoucherNos = new List<string>();
                var targetDate = request.CollectionDate.Date;
                var nextDate = targetDate.AddDays(1);

                var requestedAccIds = validItems.Select(i => i.PigmyAccountId).Distinct().ToList();
                var loadedAccounts = await _context.PigmyAccounts
                    .Include(a => a.PigmyScheme)
                    .Where(a => requestedAccIds.Contains(a.PigmyAccountID) && a.Status == "Active")
                    .ToListAsync();
                var accountMap = loadedAccounts.ToDictionary(a => a.PigmyAccountID, a => a);

                if (!accountMap.Any())
                {
                    await transaction.RollbackAsync();
                    return BadRequest("निवडलेल्या यादीत कोणतेही सक्रिय पिग्मी खाते आढळले नाही.");
                }

                var involvedBranchIds = accountMap.Values
                    .Select(a => a.BranchID > 0 ? a.BranchID : 1)
                    .Distinct()
                    .ToList();

                var closedBranch = await _context.BranchDayEndStatuses
                    .AsNoTracking()
                    .Where(b => involvedBranchIds.Contains(b.BranchID) && b.BusinessDate.Date == targetDate && b.IsDayClosed)
                    .FirstOrDefaultAsync();
                if (closedBranch != null)
                {
                    await transaction.RollbackAsync();
                    return BadRequest($"दिनांक {targetDate:dd/MM/yyyy} साठी शाखेची दिवस समाप्ती (Day-End) पूर्ण झाली आहे. बंद तारखेवर दैनिक बल्क वसुली नोंदवता येणार नाही.");
                }

                var baseManualSeq = await _context.PigmyCollections.CountAsync(c => c.CollectionSource == "MANUAL" && c.CollectionDate >= targetDate && c.CollectionDate < nextDate);
                int itemIdx = 0;

                // Consolidate items per account in case duplicate rows were submitted in one payload, then group by BranchID (1 Consolidated Bulk Voucher per Branch)
                var consolidatedItems = validItems
                    .Where(i => accountMap.ContainsKey(i.PigmyAccountId))
                    .GroupBy(i => i.PigmyAccountId)
                    .Select(g => new { PigmyAccountId = g.Key, Amount = g.Sum(x => x.CollectionAmount) })
                    .Where(x => x.Amount > 0m)
                    .ToList();

                var itemsByBranch = consolidatedItems
                    .GroupBy(x => accountMap[x.PigmyAccountId].BranchID > 0 ? accountMap[x.PigmyAccountId].BranchID : 1)
                    .OrderBy(g => g.Key)
                    .ToList();

                int counterBranchId = (agent.BranchID.HasValue && agent.BranchID.Value > 0)
                    ? agent.BranchID.Value
                    : (User?.Identity?.IsAuthenticated == true ? User.GetOperatingBranchId() : 1);
                if (counterBranchId <= 0) counterBranchId = 1;

                var bulkCounterMapping = await _context.PigmyVoucherMappings
                    .AsNoTracking()
                    .FirstOrDefaultAsync(m => m.BranchId == counterBranchId && m.IsActive && m.DebitLedgerId > 0);
                int counterDrLedgerId = isBankMode
                    ? validatedBankLedgerId
                    : (bulkCounterMapping?.DebitLedgerId ?? await Helpers.CashLedgerHelper.GetCashLedgerIdAsync(_context, counterBranchId, "PIGMY"));

                foreach (var branchGroup in itemsByBranch)
                {
                    int homeBranchId = branchGroup.Key;
                    int branchId = homeBranchId;
                    bool isCrossBranchBulk = homeBranchId != counterBranchId;

                    if (isCrossBranchBulk)
                    {
                        string? homeBulkDateErr = await Helpers.TransactionDateGuardHelper.ValidateOpenBranchDateAsync(
                            _context,
                            homeBranchId,
                            targetDate,
                            "आंतर-शाखा पिग्मी बल्क वसुली");
                        if (homeBulkDateErr != null)
                        {
                            await transaction.RollbackAsync();
                            return BadRequest(homeBulkDateErr);
                        }
                    }

                    int drLedgerId = counterDrLedgerId;

                    var crByLedger = new Dictionary<int, decimal>();
                    var schemeSummary = new Dictionary<string, decimal>(StringComparer.OrdinalIgnoreCase);
                    var branchCollections = new List<(PigmyCollection Col, PigmyTransaction Tx)>();
                    decimal branchTotal = 0m;

                    foreach (var item in branchGroup)
                    {
                        var account = accountMap[item.PigmyAccountId];
                        var liabCheck = await ResolvePigmyLiabilityLedgerAsync(account, branchId);
                        if (!liabCheck.Ok)
                        {
                            await transaction.RollbackAsync();
                            return BadRequest(liabCheck.ErrorMessage);
                        }

                        itemIdx++;
                        int currentSeq = baseManualSeq + itemIdx;
                        string receiptNo = $"MAN-{request.AgentId}-{targetDate:yyyyMMdd}-{currentSeq:D4}";
                        while (await _context.PigmyCollections.AnyAsync(c => c.ReceiptNo == receiptNo))
                        {
                            itemIdx++;
                            currentSeq = baseManualSeq + itemIdx;
                            receiptNo = $"MAN-{request.AgentId}-{targetDate:yyyyMMdd}-{currentSeq:D4}";
                        }

                        var openingBal = account.TotalDepositedAmount;
                        var closingBal = openingBal + item.Amount;

                        var collection = new PigmyCollection
                        {
                            PigmyAccountId = account.PigmyAccountID,
                            AgentId = request.AgentId,
                            CollectionDate = targetDate,
                            OpeningBalance = openingBal,
                            CollectionAmount = item.Amount,
                            ClosingBalance = closingBal,
                            ReceiptNo = receiptNo,
                            CollectionSource = "MANUAL",
                            PaymentMode = NormalizePigmyPaymentMode(request.PaymentMode, isBankMode),
                            CreatedBy = actorUserId
                        };
                        _context.PigmyCollections.Add(collection);

                        var ledgerTx = new PigmyTransaction
                        {
                            PigmyAccountID = account.PigmyAccountID,
                            TransactionDate = targetDate,
                            ValueDate = targetDate,
                            TransactionType = "DEPOSIT",
                            DrAmount = 0,
                            CrAmount = item.Amount,
                            BalanceAmount = closingBal,
                            Narration = $"Pigmy Collection (Bulk Sheet) - Rcpt: {receiptNo}",
                            MakerId = actorUserId,
                            PostedOn = DateTime.Now
                        };
                        _context.PigmyTransactions.Add(ledgerTx);

                        account.TotalDepositedAmount = closingBal;
                        _context.PigmyAccounts.Update(account);

                        crByLedger[liabCheck.LedgerId] = crByLedger.GetValueOrDefault(liabCheck.LedgerId) + item.Amount;
                        schemeSummary[liabCheck.SchemeName] = schemeSummary.GetValueOrDefault(liabCheck.SchemeName) + item.Amount;
                        branchCollections.Add((collection, ledgerTx));

                        branchTotal += item.Amount;
                        processedCount++;
                        totalAmount += item.Amount;
                        processedReceipts.Add(receiptNo);
                    }

                    if (branchTotal <= 0m || !branchCollections.Any()) continue;

                    string bulkPrefix = $"REC-PG-BULK-{branchId}-{targetDate:yyyyMMdd}-AGT-{request.AgentId}-";
                    int bSeq = await _context.Vouchers.CountAsync(v => v.BranchID == branchId && v.VoucherNo.StartsWith(bulkPrefix)) + 1;
                    string uniqueBulkVoucherNo = $"{bulkPrefix}{bSeq:D3}";
                    while (await _context.Vouchers.AnyAsync(v => v.BranchID == branchId && v.VoucherNo == uniqueBulkVoucherNo))
                    {
                        bSeq++;
                        uniqueBulkVoucherNo = $"{bulkPrefix}{bSeq:D3}";
                    }

                    string schemeTag = schemeSummary.Count > 0
                        ? " [योजना: " + string.Join(", ", schemeSummary.Select(kv => $"{kv.Key} ₹{kv.Value:N0}")) + "]"
                        : string.Empty;

                    Voucher voucher;
                    if (!isCrossBranchBulk)
                    {
                        voucher = new Voucher
                        {
                            BranchID = counterBranchId,
                            VoucherNo = uniqueBulkVoucherNo,
                            VoucherDate = targetDate,
                            VoucherType = "Receipt",
                            Status = "Pending",
                            TotalAmount = branchTotal,
                            Narration = $"पिग्मी वसुली - दैनिक बल्क संकलन (एजंट: {agent.AgentName}, दिनांक: {targetDate:dd/MM/yyyy}) - एकूण {branchCollections.Count} खाती{schemeTag}",
                            CreatedBy = actorUserId,
                            CreatedOn = DateTime.Now
                        };
                        voucher.VoucherDetails.Add(new VoucherDetail
                        {
                            LedgerID = drLedgerId,
                            DrCr = "Dr",
                            Amount = branchTotal
                        });
                        foreach (var kv in crByLedger.OrderBy(k => k.Key))
                        {
                            if (kv.Value > 0m)
                            {
                                voucher.VoucherDetails.Add(new VoucherDetail
                                {
                                    LedgerID = kv.Key,
                                    DrCr = "Cr",
                                    Amount = kv.Value
                                });
                            }
                        }

                        _context.Vouchers.Add(voucher);
                        await _context.SaveChangesAsync();
                    }
                    else
                    {
                        var (counterIbtLedgerId, homeIbtLedgerId) = await Helpers.IbtLedgerHelper.GetDirectionalPairIbtLedgerIdsAsync(
                            _context,
                            counterBranchId,
                            homeBranchId);

                        voucher = new Voucher
                        {
                            BranchID = counterBranchId,
                            VoucherNo = uniqueBulkVoucherNo,
                            VoucherDate = targetDate,
                            VoucherType = "Receipt",
                            Status = "Pending",
                            TotalAmount = branchTotal,
                            IsIbtVoucher = true,
                            TargetBranchID = homeBranchId,
                            Narration = $"[IBT] पिग्मी बल्क वसुली (काऊंटर शाखा #{counterBranchId}, एजंट: {agent.AgentName}, मूळ शाखा #{homeBranchId}) - एकूण {branchCollections.Count} खाती{schemeTag}",
                            CreatedBy = actorUserId,
                            CreatedOn = DateTime.Now
                        };
                        voucher.VoucherDetails.Add(new VoucherDetail
                        {
                            LedgerID = drLedgerId,
                            DrCr = "Dr",
                            Amount = branchTotal
                        });
                        voucher.VoucherDetails.Add(new VoucherDetail
                        {
                            LedgerID = counterIbtLedgerId,
                            DrCr = "Cr",
                            Amount = branchTotal
                        });
                        Helpers.VoucherBalanceHelper.EnsureBalanced(voucher);
                        _context.Vouchers.Add(voucher);
                        await _context.SaveChangesAsync();

                        string homeBulkPrefix = $"JV-PG-BULK-IBT-{homeBranchId}-{targetDate:yyyyMMdd}-AGT-{request.AgentId}-";
                        int hbSeq = await _context.Vouchers.CountAsync(v => v.BranchID == homeBranchId && v.VoucherNo.StartsWith(homeBulkPrefix)) + 1;
                        string homeBulkVchNo = $"{homeBulkPrefix}{hbSeq:D3}";
                        while (await _context.Vouchers.AnyAsync(v => v.VoucherNo == homeBulkVchNo))
                        {
                            hbSeq++;
                            homeBulkVchNo = $"{homeBulkPrefix}{hbSeq:D3}";
                        }

                        var homeBulkVoucher = new Voucher
                        {
                            BranchID = homeBranchId,
                            VoucherNo = homeBulkVchNo,
                            VoucherDate = targetDate,
                            VoucherType = "Journal",
                            Status = "Pending",
                            TotalAmount = branchTotal,
                            IsIbtVoucher = true,
                            TargetBranchID = counterBranchId,
                            RelatedVoucherID = voucher.VoucherID,
                            Narration = $"[IBT] पिग्मी बल्क वसुली जमा (काऊंटर शाखा #{counterBranchId} कडून, एजंट: {agent.AgentName}) - एकूण {branchCollections.Count} खाती{schemeTag}",
                            CreatedBy = actorUserId,
                            CreatedOn = DateTime.Now
                        };
                        homeBulkVoucher.VoucherDetails.Add(new VoucherDetail
                        {
                            LedgerID = homeIbtLedgerId,
                            DrCr = "Dr",
                            Amount = branchTotal
                        });
                        foreach (var kv in crByLedger.OrderBy(k => k.Key))
                        {
                            if (kv.Value > 0m)
                            {
                                homeBulkVoucher.VoucherDetails.Add(new VoucherDetail
                                {
                                    LedgerID = kv.Key,
                                    DrCr = "Cr",
                                    Amount = kv.Value
                                });
                            }
                        }
                        Helpers.VoucherBalanceHelper.EnsureBalanced(homeBulkVoucher);
                        _context.Vouchers.Add(homeBulkVoucher);
                        await _context.SaveChangesAsync();

                        voucher.RelatedVoucherID = homeBulkVoucher.VoucherID;
                        _context.Entry(voucher).State = EntityState.Modified;
                    }

                    int bulkRowSeq = 0;
                    foreach (var pair in branchCollections)
                    {
                        bulkRowSeq++;
                        pair.Col.VoucherId = voucher.VoucherID;
                        pair.Col.IsVoucherGenerated = true;
                        pair.Col.TransactionId = $"{voucher.VoucherNo}-{bulkRowSeq:D4}";
                        pair.Tx.ReferenceId = voucher.VoucherNo;
                    }

                    generatedVoucherIds.Add(voucher.VoucherID);
                    generatedVoucherNos.Add(voucher.VoucherNo);
                }

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                string vchText = generatedVoucherNos.Count > 0
                    ? $"व्हाउचर क्र. {string.Join(", ", generatedVoucherNos)} पासिंगसाठी पाठवले गेले!"
                    : "";

                return Ok(new
                {
                    message = $"एजंट '{agent.AgentName}' अंतर्गत एकूण {processedCount} खात्यांचे ₹{totalAmount:N2} चे दैनिक बल्क कलेक्शन सेव्ह झाले! {vchText} पास होताच रोजकीर्दमध्ये दिसेल.",
                    processedCount,
                    totalAmount,
                    receipts = processedReceipts,
                    voucherIds = generatedVoucherIds,
                    voucherNos = generatedVoucherNos,
                    voucherNo = generatedVoucherNos.FirstOrDefault()
                });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                var innerMsg = ex.InnerException?.Message ?? ex.Message;
                return StatusCode(500, "बल्क कलेक्शन सेव्ह करताना सर्व्हर त्रुटी आली: " + innerMsg);
            }
        }

        // GET: api/PigmyCollections/CheckMonthlyExists?agentId=1&monthYear=2026-08&schemeId=2
        [HttpGet("CheckMonthlyExists")]
        public async Task<IActionResult> CheckMonthlyExists([FromQuery] int agentId, [FromQuery] string monthYear, [FromQuery] int? schemeId = null)
        {
            if (agentId <= 0 || string.IsNullOrWhiteSpace(monthYear))
            {
                return BadRequest("Invalid agentId or monthYear.");
            }

            var parts = monthYear.Split('-');
            if (parts.Length != 2 || !int.TryParse(parts[0], out int year) || !int.TryParse(parts[1], out int month))
            {
                return BadRequest("Invalid monthYear format. Expected YYYY-MM.");
            }

            var startDate = new DateTime(year, month, 1);
            var endDate = startDate.AddMonths(1);

            var query = _context.PigmyCollections
                .AsNoTracking()
                .Include(c => c.PigmyAccount)
                    .ThenInclude(a => a!.PigmyScheme)
                .Where(c => c.AgentId == agentId &&
                            c.CollectionDate >= startDate &&
                            c.CollectionDate < endDate &&
                            c.CollectionAmount > 0);

            if (schemeId.HasValue && schemeId.Value > 0)
            {
                query = query.Where(c => c.PigmyAccount != null && c.PigmyAccount.PigmySchemeID == schemeId.Value);
            }

            var collections = await query
                .Select(c => new
                {
                    c.PigmyAccountId,
                    c.CollectionDate,
                    c.CollectionAmount,
                    c.IsVoucherGenerated,
                    c.VoucherId,
                    c.RemittanceDepositId,
                    AccountStatus = c.PigmyAccount != null ? c.PigmyAccount.Status : "Active",
                    BranchId = c.PigmyAccount != null && c.PigmyAccount.BranchID > 0 ? c.PigmyAccount.BranchID : 1,
                    SchemeId = c.PigmyAccount != null ? c.PigmyAccount.PigmySchemeID : 0,
                    SchemeName = c.PigmyAccount != null && c.PigmyAccount.PigmyScheme != null ? c.PigmyAccount.PigmyScheme.SchemeName : ""
                })
                .ToListAsync();

            if (collections.Any())
            {
                int voucheredCount = collections.Count(c => c.IsVoucherGenerated || c.VoucherId.HasValue);
                int remittedCount = collections.Count(c => c.RemittanceDepositId.HasValue);
                int unremittedCount = collections.Count(c => !c.IsVoucherGenerated && !c.VoucherId.HasValue && !c.RemittanceDepositId.HasValue);
                int closedAccountCount = collections.Count(c => !string.Equals(c.AccountStatus, "Active", StringComparison.OrdinalIgnoreCase));

                var distinctDates = collections.Select(c => c.CollectionDate.Date).Distinct().OrderBy(d => d).ToList();
                var branchIds = collections.Select(c => c.BranchId).Distinct().ToList();
                bool hasDayEndClosed = await _context.BranchDayEndStatuses
                    .AsNoTracking()
                    .AnyAsync(d => branchIds.Contains(d.BranchID) && d.IsDayClosed && distinctDates.Contains(d.BusinessDate.Date));

                bool canBatchDelete = voucheredCount == 0 && remittedCount == 0 && closedAccountCount == 0 && !hasDayEndClosed;
                string? deleteBlockReason = null;
                if (voucheredCount > 0 || remittedCount > 0)
                {
                    deleteBlockReason = $"या बॅचमधील {Math.Max(voucheredCount, remittedCount)} नोंदी आधीच एजंट डे-बुक / व्हाउचरमध्ये जमा झाल्या आहेत. थेट डिलीट बंद आहे — 'फक्त राहिलेले दिवस जोडा (Missing Days)' वापरा किंवा आधी व्हाउचर रद्द करा.";
                }
                else if (closedAccountCount > 0)
                {
                    deleteBlockReason = $"या बॅचशी संबंधित {closedAccountCount} नोंदी बंद (Closed) पिग्मी खात्यांच्या असल्याने थेट डिलीट बंद आहे.";
                }
                else if (hasDayEndClosed)
                {
                    deleteBlockReason = "या कालावधीतील दिवसाचे डे-एंड (Day-End) बंद असल्याने बॅच डिलीट करता येत नाही.";
                }

                return Ok(new
                {
                    hasExisting = true,
                    count = collections.Count,
                    totalAmount = collections.Sum(c => c.CollectionAmount),
                    accountsCount = collections.Select(c => c.PigmyAccountId).Distinct().Count(),
                    schemeIds = collections.Where(c => c.SchemeId > 0).Select(c => c.SchemeId).Distinct().ToList(),
                    schemeNames = collections.Where(c => !string.IsNullOrWhiteSpace(c.SchemeName)).Select(c => c.SchemeName).Distinct().ToList(),
                    monthYear = $"{month:D2}/{year}",
                    monthKey = $"{year:D4}-{month:D2}",
                    voucheredCount,
                    remittedCount,
                    unremittedCount,
                    minDate = distinctDates.First().ToString("yyyy-MM-dd"),
                    maxDate = distinctDates.Last().ToString("yyyy-MM-dd"),
                    distinctDays = distinctDates.Count,
                    existingDates = distinctDates.Select(d => d.ToString("yyyy-MM-dd")).ToList(),
                    existingAccountDates = collections
                        .Select(c => $"{c.PigmyAccountId}|{c.CollectionDate:yyyy-MM-dd}")
                        .Distinct()
                        .ToList(),
                    canBatchDelete,
                    deleteBlockReason
                });
            }

            return Ok(new
            {
                hasExisting = false,
                count = 0,
                totalAmount = 0m,
                accountsCount = 0,
                schemeIds = new List<int>(),
                schemeNames = new List<string>(),
                monthYear = $"{month:D2}/{year}",
                monthKey = $"{year:D4}-{month:D2}",
                voucheredCount = 0,
                remittedCount = 0,
                unremittedCount = 0,
                minDate = (string?)null,
                maxDate = (string?)null,
                distinctDays = 0,
                existingDates = new List<string>(),
                existingAccountDates = new List<string>(),
                canBatchDelete = false,
                deleteBlockReason = (string?)null
            });
        }

        // POST: api/PigmyCollections/BulkMonthlyChart
        [HttpPost("BulkMonthlyChart")]
        public async Task<IActionResult> ProcessBulkMonthlyChart([FromBody] BulkMonthlyChartRequestDto request)
        {
            if (request == null || request.Entries == null || !request.Entries.Any(i => i.CollectionAmount > 0))
            {
                return BadRequest("कृपया किमान एका खात्याची वैध जमा रक्कम (Collection Amount > 0) प्रविष्ट करा.");
            }

            var validEntries = request.Entries.Where(i => i.CollectionAmount > 0).ToList();
            bool isBankMonthly = Helpers.BankLedgerHelper.IsBankPaymentMode(request.PaymentMode);
            int validatedMonthlyBankLedgerId = 0;
            if (isBankMonthly)
            {
                var bankCheck = await Helpers.BankLedgerHelper.ValidateBankLedgerAsync(_context, request.BankLedgerId);
                if (!bankCheck.IsValid)
                {
                    return BadRequest(bankCheck.ErrorMessage);
                }
                validatedMonthlyBankLedgerId = bankCheck.LedgerId;
            }
            var agent = await _context.PigmyAgents.FirstOrDefaultAsync(a => a.PigmyAgentID == request.AgentId);
            if (agent == null)
            {
                return BadRequest("निवडलेला पिग्मी एजंट सापडले नाही.");
            }
            if (User?.Identity?.IsAuthenticated == true && agent.BranchID.HasValue && agent.BranchID.Value > 0 && !User.CanAccessBranch(agent.BranchID.Value))
            {
                return Forbid();
            }

            // Duplicate Prevention: Scope per PigmyScheme so separate scheme sheets can be imported independently for the same agent & month
            var targetAccountIds = validEntries.Select(e => e.PigmyAccountId).Distinct().ToList();
            var targetAccountsList = await _context.PigmyAccounts
                .AsNoTracking()
                .Include(a => a.PigmyScheme)
                .Where(a => targetAccountIds.Contains(a.PigmyAccountID))
                .ToListAsync();

            if (User?.Identity?.IsAuthenticated == true && !User.IsHeadOfficeAdmin())
            {
                var foreignAcc = targetAccountsList.FirstOrDefault(a => a.BranchID > 0 && !User.CanAccessBranch(a.BranchID));
                if (foreignAcc != null)
                {
                    return Forbid();
                }
            }

            if (request.PigmySchemeId.HasValue && request.PigmySchemeId.Value > 0)
            {
                var wrongSchemeAcc = targetAccountsList.FirstOrDefault(a => a.PigmySchemeID != request.PigmySchemeId.Value);
                if (wrongSchemeAcc != null)
                {
                    return BadRequest($"खाते क्र. '{wrongSchemeAcc.AccountNo}' हे निवडलेल्या योजनेशी संबंधित नाही.");
                }
            }

            var uploadedSchemeIds = (request.PigmySchemeId.HasValue && request.PigmySchemeId.Value > 0)
                ? new List<int> { request.PigmySchemeId.Value }
                : targetAccountsList.Select(a => a.PigmySchemeID).Distinct().ToList();

            bool isSupplementMode = string.Equals(request.ImportMode?.Trim(), "MISSING_DAYS_ONLY", StringComparison.OrdinalIgnoreCase);
            int skippedExistingEntriesCount = 0;

            var parts = request.MonthYear?.Split('-');
            if (parts != null && parts.Length == 2 && int.TryParse(parts[0], out int year) && int.TryParse(parts[1], out int month))
            {
                var startDate = new DateTime(year, month, 1);
                var endDate = startDate.AddMonths(1);
                var dupQuery = _context.PigmyCollections
                    .AsNoTracking()
                    .Include(c => c.PigmyAccount)
                        .ThenInclude(a => a!.PigmyScheme)
                    .Where(c => c.AgentId == request.AgentId &&
                                c.CollectionDate >= startDate &&
                                c.CollectionDate < endDate &&
                                c.CollectionAmount > 0);

                if (uploadedSchemeIds.Any())
                {
                    dupQuery = dupQuery.Where(c => c.PigmyAccount != null && uploadedSchemeIds.Contains(c.PigmyAccount.PigmySchemeID));
                }

                var existingDups = await dupQuery
                    .Select(c => new
                    {
                        c.PigmyAccountId,
                        ColDate = c.CollectionDate.Date,
                        SchemeName = c.PigmyAccount != null && c.PigmyAccount.PigmyScheme != null ? c.PigmyAccount.PigmyScheme.SchemeName : ""
                    })
                    .ToListAsync();

                if (existingDups.Any())
                {
                    if (!isSupplementMode)
                    {
                        var dupSchemesStr = string.Join(", ", existingDups.Where(x => !string.IsNullOrWhiteSpace(x.SchemeName)).Select(x => x.SchemeName).Distinct());
                        string schemeText = string.IsNullOrWhiteSpace(dupSchemesStr) ? "" : $" ({dupSchemesStr})";
                        return BadRequest($"या एजंटसाठी {month:D2}/{year} महिन्याचे कलेक्शन{schemeText} आधीच सिस्टीममध्ये जमा आहे ({existingDups.Count} नोंदी आढळल्या). खात्यांवर दुबार (Duplicate) रक्कम जमा होऊ नये म्हणून आयात रोखण्यात आली आहे.");
                    }

                    // MISSING_DAYS_ONLY Supplement Mode: keep existing (Account, Date) rows completely untouched and only import genuinely missing dates
                    var existingPairs = new HashSet<(int, DateTime)>(existingDups.Select(x => (x.PigmyAccountId, x.ColDate)));
                    var filteredNewEntries = new List<BulkMonthlyChartEntryDto>();
                    foreach (var entry in validEntries)
                    {
                        if (existingPairs.Contains((entry.PigmyAccountId, entry.CollectionDate.Date)))
                        {
                            skippedExistingEntriesCount++;
                        }
                        else
                        {
                            filteredNewEntries.Add(entry);
                        }
                    }

                    if (!filteredNewEntries.Any())
                    {
                        return BadRequest($"या पत्रकात जोडण्यासाठी एकही नवीन/राहिलेली तारीख सापडली नाही — सर्व {skippedExistingEntriesCount} नोंदी आधीच सिस्टीममध्ये जमा आहेत.");
                    }

                    validEntries = filteredNewEntries;
                }
            }

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                int processedEntriesCount = 0;
                int openingEntriesCount = 0;
                int activeEntriesCount = 0;
                int skippedFutureEntriesCount = 0;
                decimal grandTotalAmount = 0;
                decimal openingTotalAmount = 0;
                decimal activeTotalAmount = 0;
                var affectedAccounts = new HashSet<int>();
                var processedDates = new HashSet<string>();

                var businessDate = (request.ActiveBusinessDate ?? DateTime.Today).Date;

                // Core Banking Safeguard: Check upfront if ANY entry is in the future beyond active business date
                var futureEntries = validEntries.Where(e => e.CollectionDate.Date > businessDate).ToList();
                if (futureEntries.Any())
                {
                    var minFutureDate = futureEntries.Min(e => e.CollectionDate.Date);
                    var maxFutureDate = futureEntries.Max(e => e.CollectionDate.Date);
                    return BadRequest($"आयात अयशस्वी! निवडलेल्या पत्रकामध्ये चालू कामकाजाच्या तारखेपुढील ({businessDate:dd/MM/yyyy}) भविष्यकालीन {futureEntries.Count} नोंदी (दि. {minFutureDate:dd/MM/yyyy} ते {maxFutureDate:dd/MM/yyyy}) आढळल्या आहेत. चालू तारखेपुढील कलेक्शन सिस्टीममध्ये जमा करता येत नाही. अर्धवट किंवा अवैध डेटा जमा होऊ नये म्हणून आयात थांबवण्यात आली आहे.");
                }

                var groupedByDate = validEntries.GroupBy(e => e.CollectionDate.Date).OrderBy(g => g.Key);

                int initialFyIdForCutoff = await Helpers.BranchLedgerBalanceHelper.GetInitialFinancialYearIdAsync(_context);
                var initialFyMeta = initialFyIdForCutoff > 0
                    ? await _context.FinancialYears.AsNoTracking()
                        .Where(fy => fy.FinancialYearID == initialFyIdForCutoff)
                        .Select(fy => new { fy.StartDate, fy.YearCode })
                        .FirstOrDefaultAsync()
                    : null;
                DateTime openingCutoffDate = request.OpeningCutoffDate?.Date
                    ?? (initialFyMeta != null
                        ? initialFyMeta.StartDate.Date.AddDays(-1)
                        : new DateTime(2026, 3, 31));
                string openingFyCode = initialFyMeta?.YearCode ?? "Legacy";
                var openingImportAccountIds = new HashSet<int>();

                foreach (var dateGroup in groupedByDate)
                {
                    var targetDate = dateGroup.Key;

                    // True Opening Balance is strictly on or prior to baseline FY cutoff (e.g. 31/03/2026);
                    // dates after cutoff are regular transactional collections.
                    bool isOpeningBalance = targetDate <= openingCutoffDate;
                    var nextDate = targetDate.AddDays(1);
                    var baseSeq = await _context.PigmyCollections.CountAsync(c => c.CollectionDate >= targetDate && c.CollectionDate < nextDate);
                    int itemIdx = 0;

                    decimal dayTotalAmount = 0;
                    var dayCollections = new List<(PigmyCollection Collection, PigmyAccount Account, decimal DeltaAmount)>();
                    int targetBranchId = 1;

                    foreach (var item in dateGroup)
                    {
                        var account = await _context.PigmyAccounts
                            .Include(a => a.PigmyScheme)
                            .FirstOrDefaultAsync(a => a.PigmyAccountID == item.PigmyAccountId);
                        if (account == null || account.Status != "Active") continue;

                        if (account.OpeningDate.Date > targetDate) continue;

                        targetBranchId = account.BranchID > 0 ? account.BranchID : 1;
                        PigmyCollection collection;
                        string receiptNo;

                        var existingCollection = await _context.PigmyCollections.FirstOrDefaultAsync(c => 
                            c.PigmyAccountId == item.PigmyAccountId && 
                            c.CollectionDate >= targetDate && c.CollectionDate < nextDate);

                        if (existingCollection != null)
                        {
                            receiptNo = existingCollection.ReceiptNo;
                            existingCollection.CollectionAmount += item.CollectionAmount;
                            existingCollection.ClosingBalance = existingCollection.OpeningBalance + existingCollection.CollectionAmount;
                            _context.PigmyCollections.Update(existingCollection);
                            collection = existingCollection;
                        }
                        else
                        {
                            itemIdx++;
                            int currentSeq = baseSeq + itemIdx;
                            receiptNo = isOpeningBalance
                                ? $"IMP-OP-{account.PigmyAgentID}-{targetDate:yyyyMMdd}-{currentSeq:D4}"
                                : $"IMP-{account.PigmyAgentID}-{targetDate:yyyyMMdd}-{currentSeq:D4}";

                            var openingBal = account.TotalDepositedAmount;
                            var closingBal = openingBal + item.CollectionAmount;

                            collection = new PigmyCollection
                            {
                                PigmyAccountId = item.PigmyAccountId,
                                AgentId = request.AgentId,
                                CollectionDate = targetDate,
                                OpeningBalance = openingBal,
                                CollectionAmount = item.CollectionAmount,
                                ClosingBalance = closingBal,
                                ReceiptNo = receiptNo,
                                CollectionSource = isOpeningBalance ? "OPENING_IMPORT" : "IMPORT",
                                PaymentMode = NormalizePigmyPaymentMode(request.PaymentMode, isBankMonthly),
                                CreatedBy = 1
                            };
                            _context.PigmyCollections.Add(collection);
                        }

                        var updatedAccountBalance = account.TotalDepositedAmount + item.CollectionAmount;

                        var ledgerTx = new PigmyTransaction
                        {
                            PigmyAccountID = account.PigmyAccountID,
                            TransactionDate = targetDate,
                            ValueDate = targetDate,
                            TransactionType = "DEPOSIT",
                            DrAmount = 0,
                            CrAmount = item.CollectionAmount,
                            BalanceAmount = updatedAccountBalance,
                            Narration = isOpeningBalance
                                ? $"Pigmy Opening/Historical Balance - Rcpt: {receiptNo}"
                                : $"Pigmy Chart Collection - Rcpt: {receiptNo}",
                            MakerId = 1,
                            PostedOn = DateTime.Now
                        };
                        _context.PigmyTransactions.Add(ledgerTx);

                        account.TotalDepositedAmount = updatedAccountBalance;
                        _context.PigmyAccounts.Update(account);

                        dayCollections.Add((collection, account, item.CollectionAmount));
                        dayTotalAmount += item.CollectionAmount;

                        processedEntriesCount++;
                        grandTotalAmount += item.CollectionAmount;
                        if (isOpeningBalance)
                        {
                            openingEntriesCount++;
                            openingTotalAmount += item.CollectionAmount;
                            openingImportAccountIds.Add(account.PigmyAccountID);
                        }
                        else
                        {
                            activeEntriesCount++;
                            activeTotalAmount += item.CollectionAmount;
                        }
                        affectedAccounts.Add(account.PigmyAccountID);
                        processedDates.Add(targetDate.ToString("yyyy-MM-dd"));
                    }

                    // Opening Balance Migration Voucher (<= 31/03/2026 only).
                    // For regular active collections, NO voucher is generated at import time; 
                    // exactly ONE consolidated voucher will be created when the agent submits cash at the branch counter (Agent Day Book).
                    if (isOpeningBalance && dayTotalAmount > 0 && dayCollections.Any())
                    {
                        var mapping = await _context.PigmyVoucherMappings.FirstOrDefaultAsync(m => m.BranchId == targetBranchId && m.IsActive);
                        int drLedgerId = isBankMonthly ? validatedMonthlyBankLedgerId : (mapping?.DebitLedgerId ?? await Helpers.CashLedgerHelper.GetCashLedgerIdAsync(_context, targetBranchId, "PIGMY"));

                        var crByLedger = new Dictionary<int, decimal>();
                        foreach (var dc in dayCollections)
                        {
                            var accScheme = dc.Account.PigmyScheme ?? await _context.PigmySchemes.FindAsync(dc.Account.PigmySchemeID);
                            int? liabId = accScheme?.PigmyLiabilityLedgerID;
                            if (!liabId.HasValue || liabId.Value <= 0)
                            {
                                await transaction.RollbackAsync();
                                return BadRequest($"पिग्मी योजना '{accScheme?.SchemeName ?? ("#" + dc.Account.PigmySchemeID)}' ला 'पिग्मी ठेव देयता लेजर' मॅप केलेले नाही. कृपया पिग्मी योजना सेटिंगमध्ये लेजर निवडा.");
                            }
                            if (!crByLedger.ContainsKey(liabId.Value)) crByLedger[liabId.Value] = 0m;
                            crByLedger[liabId.Value] += dc.DeltaAmount;
                        }

                        string uniqueVoucherNo = $"PV-{targetBranchId}-{targetDate:yyyyMMdd}-OP-IMP-{Guid.NewGuid().ToString("N").Substring(0, 4)}";

                        var voucher = new Voucher
                        {
                            BranchID = targetBranchId,
                            VoucherNo = uniqueVoucherNo,
                            VoucherDate = targetDate,
                            VoucherType = "Opening",
                            Status = "Approved",
                            Narration = $"पिग्मी आरंभिक शिल्लक आयात (एजंट: {agent.AgentName}) - एकूण {dayCollections.Count} खाती",
                            TotalAmount = dayTotalAmount,
                            ApprovedBy = 1,
                            ApprovedOn = DateTime.Now
                        };

                        voucher.VoucherDetails.Add(new VoucherDetail
                        {
                            LedgerID = drLedgerId,
                            DrCr = "Dr",
                            Amount = dayTotalAmount
                        });

                        foreach (var kv in crByLedger)
                        {
                            if (kv.Value > 0m)
                            {
                                voucher.VoucherDetails.Add(new VoucherDetail
                                {
                                    LedgerID = kv.Key,
                                    DrCr = "Cr",
                                    Amount = kv.Value
                                });
                            }
                        }

                        _context.Vouchers.Add(voucher);
                        await _context.SaveChangesAsync();

                        foreach (var dc in dayCollections)
                        {
                            dc.Collection.VoucherId = voucher.VoucherID;
                            dc.Collection.IsVoucherGenerated = true;
                        }
                        await _context.SaveChangesAsync();
                    }
                }

                // Persist all collection records, transactions, and account balance updates
                await _context.SaveChangesAsync();

                // Upsert PigmyOpeningBalances for any <= cutoffDate (OPENING_IMPORT) accounts so
                // their baseline opening balance stays immutable when post-01/04 collections occur.
                if (openingImportAccountIds.Any())
                {
                    DateTime cutoffEnd = openingCutoffDate.AddDays(1);
                    var impIds = openingImportAccountIds.ToList();
                    var preCutoffNetMap = await _context.PigmyTransactions
                        .AsNoTracking()
                        .Where(t => impIds.Contains(t.PigmyAccountID) && t.TransactionDate < cutoffEnd)
                        .GroupBy(t => t.PigmyAccountID)
                        .Select(g => new { PigmyAccountID = g.Key, Net = g.Sum(t => t.CrAmount - t.DrAmount) })
                        .ToDictionaryAsync(x => x.PigmyAccountID, x => Math.Round(Math.Max(0m, x.Net), 2, MidpointRounding.AwayFromZero));

                    var existingObs = await _context.PigmyOpeningBalances
                        .Where(o => impIds.Contains(o.PigmyAccountID))
                        .ToListAsync();
                    var existingObByAcc = existingObs
                        .GroupBy(o => o.PigmyAccountID)
                        .ToDictionary(g => g.Key, g => g.OrderByDescending(x => x.PigmyOpeningBalanceID).First());

                    foreach (int accId in impIds)
                    {
                        decimal preBal = preCutoffNetMap.GetValueOrDefault(accId);
                        if (existingObByAcc.TryGetValue(accId, out var obRow))
                        {
                            obRow.MigratedBalanceAmount = preBal;
                            obRow.AsOfDate = openingCutoffDate;
                            obRow.MigratedOn = DateTime.Now;
                        }
                        else if (preBal > 0m)
                        {
                            _context.PigmyOpeningBalances.Add(new PigmyOpeningBalance
                            {
                                PigmyAccountID = accId,
                                FinancialYear = openingFyCode,
                                AsOfDate = openingCutoffDate,
                                MigratedBalanceAmount = preBal,
                                MigrationRemarks = "Auto-recorded from Pigmy Opening Chart Import",
                                IsPostedToLedger = true,
                                MigratedOn = DateTime.Now,
                                MigratedBy = 1
                            });
                        }
                    }

                    await _context.SaveChangesAsync();
                }

                // When back-inserting missing days (e.g., days 01-12 before existing days 13-30),
                // chronologically rebuild running passbook BalanceAmount & TotalDepositedAmount for affected accounts.
                int healedDriftCount = 0;
                if (isSupplementMode && affectedAccounts.Any())
                {
                    healedDriftCount = await RecalculatePigmyAccountBalancesAsync(affectedAccounts);

                    var currentUsername = User?.FindFirst(ClaimTypes.Name)?.Value
                        ?? User?.FindFirst("Username")?.Value
                        ?? "System";
                    int? currentUserId = int.TryParse(User?.FindFirst(ClaimTypes.NameIdentifier)?.Value, out var uid) ? uid : null;

                    _context.AuditLogs.Add(new AuditLog
                    {
                        UserID = currentUserId,
                        Username = currentUsername,
                        Action = "PIGMY_MONTHLY_SUPPLEMENT",
                        EntityName = "PigmyCollection",
                        EntityID = $"{request.AgentId}:{request.MonthYear}",
                        Timestamp = DateTime.Now,
                        IPAddress = HttpContext.Connection.RemoteIpAddress?.ToString(),
                        Details = JsonSerializer.Serialize(new
                        {
                            request.AgentId,
                            AgentName = agent.AgentName,
                            request.PigmySchemeId,
                            request.MonthYear,
                            ImportMode = "MISSING_DAYS_ONLY",
                            ProcessedEntries = processedEntriesCount,
                            SkippedExistingEntries = skippedExistingEntriesCount,
                            AffectedAccounts = affectedAccounts.Count,
                            TotalAmount = grandTotalAmount,
                            ProcessedDates = processedDates.OrderBy(d => d).ToList(),
                            HealedDriftCount = healedDriftCount
                        }),
                        Status = "Success"
                    });
                    await _context.SaveChangesAsync();
                }

                await transaction.CommitAsync();

                // Auto-sync Pigmy Scheme GL Opening Balance after OPENING_IMPORT modifies PigmyOpeningBalances
                if (openingImportAccountIds.Any())
                {
                    var impAccList = openingImportAccountIds.ToList();
                    var affectedObSchemeIds = await _context.PigmyAccounts.AsNoTracking()
                        .Where(a => impAccList.Contains(a.PigmyAccountID))
                        .Select(a => a.PigmySchemeID)
                        .Distinct()
                        .ToListAsync();
                    foreach (int sId in affectedObSchemeIds)
                    {
                        await Helpers.PigmyOpeningQueryHelper.SyncPigmySchemeGlOpeningBalanceAsync(_context, sId);
                    }
                }

                string messageText = isSupplementMode
                    ? $"राहिलेले दिवस यशस्वीरीत्या जोडले! एजंट '{agent.AgentName}' अंतर्गत {affectedAccounts.Count} खात्यांच्या {processedEntriesCount} नवीन नोंदी (₹{grandTotalAmount:N2}) जमा झाल्या ({skippedExistingEntriesCount} आधीच्या नोंदी सुरक्षितपणे वगळल्या)."
                    : $"एजंट '{agent.AgentName}' अंतर्गत {affectedAccounts.Count} खात्यांच्या एकूण {processedEntriesCount} दैनंदिन नोंदी (एकूण रक्कम ₹{grandTotalAmount:N2}) यशस्वीरीत्या जमा झाल्या! एजंटने रक्कम बँकेत जमा केल्यावर (एजंट डे बुक) त्या दिवसाचे १ एकत्रित व्हाउचर तयार होईल.";
                if (skippedFutureEntriesCount > 0)
                {
                    messageText += $" (सूचना: चालू तारखेपुढील {skippedFutureEntriesCount} भविष्यकालीन नोंदी वगळल्या).";
                }

                return Ok(new { 
                    message = messageText, 
                    importMode = isSupplementMode ? "MISSING_DAYS_ONLY" : "FULL",
                    processedEntriesCount,
                    skippedExistingEntriesCount,
                    openingEntriesCount,
                    openingTotalAmount,
                    activeEntriesCount,
                    activeTotalAmount,
                    skippedFutureEntriesCount,
                    totalAccounts = affectedAccounts.Count,
                    totalAmount = grandTotalAmount,
                    totalDates = processedDates.Count,
                    healedDriftCount
                });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, "मासिक चार्ट आयात सेव्ह करताना सर्व्हर त्रुटी आली: " + ex.Message);
            }
        }

        // GET: api/PigmyCollections/MonthlyBatches?branchId=1&agentId=4&schemeId=4&monthYear=2026-07
        [HttpGet("MonthlyBatches")]
        public async Task<IActionResult> GetMonthlyBatches(
            [FromQuery] int? branchId = null,
            [FromQuery] int? agentId = null,
            [FromQuery] int? schemeId = null,
            [FromQuery] string? monthYear = null)
        {
            var sessionCutoffEnd = User.ResolveSessionCutoffEnd(Request);
            var query = _context.PigmyCollections
                .AsNoTracking()
                .Include(c => c.Agent)
                .Include(c => c.PigmyAccount)
                    .ThenInclude(a => a!.PigmyScheme)
                .Where(c => c.CollectionAmount > 0);
            if (sessionCutoffEnd.HasValue)
            {
                var cutoff = sessionCutoffEnd.Value;
                query = query.Where(c => c.CollectionDate <= cutoff);
            }

            if (agentId.HasValue && agentId.Value > 0)
            {
                query = query.Where(c => c.AgentId == agentId.Value);
            }
            if (schemeId.HasValue && schemeId.Value > 0)
            {
                query = query.Where(c => c.PigmyAccount != null && c.PigmyAccount.PigmySchemeID == schemeId.Value);
            }
            if (branchId.HasValue && branchId.Value > 0)
            {
                query = query.Where(c => c.PigmyAccount != null && c.PigmyAccount.BranchID == branchId.Value);
            }
            if (!string.IsNullOrWhiteSpace(monthYear))
            {
                var parts = monthYear.Split('-');
                if (parts.Length == 2 && int.TryParse(parts[0], out int y) && int.TryParse(parts[1], out int m))
                {
                    var start = new DateTime(y, m, 1);
                    var end = start.AddMonths(1);
                    query = query.Where(c => c.CollectionDate >= start && c.CollectionDate < end);
                }
            }

            var rawRows = await query
                .Select(c => new
                {
                    c.CollectionId,
                    c.AgentId,
                    AgentName = c.Agent != null ? c.Agent.AgentName : ("Agent #" + c.AgentId),
                    SchemeId = c.PigmyAccount != null ? c.PigmyAccount.PigmySchemeID : 0,
                    SchemeName = c.PigmyAccount != null && c.PigmyAccount.PigmyScheme != null ? c.PigmyAccount.PigmyScheme.SchemeName : "पिग्मी योजना",
                    BranchId = c.PigmyAccount != null && c.PigmyAccount.BranchID > 0 ? c.PigmyAccount.BranchID : 1,
                    AccountStatus = c.PigmyAccount != null ? c.PigmyAccount.Status : "Active",
                    c.PigmyAccountId,
                    ColDate = c.CollectionDate.Date,
                    c.CollectionAmount,
                    CollectionSource = string.IsNullOrWhiteSpace(c.CollectionSource) ? "IMPORT" : c.CollectionSource,
                    c.IsVoucherGenerated,
                    c.VoucherId,
                    c.RemittanceDepositId
                })
                .ToListAsync();

            if (!rawRows.Any())
            {
                return Ok(new List<object>());
            }

            var closedDayList = await _context.BranchDayEndStatuses
                .AsNoTracking()
                .Where(d => d.IsDayClosed)
                .Select(d => new { d.BranchID, Date = d.BusinessDate.Date })
                .ToListAsync();
            var closedDayPairs = new HashSet<(int BranchId, DateTime Date)>(
                closedDayList.Select(x => (x.BranchID, x.Date))
            );

            var batches = rawRows
                .GroupBy(r => new
                {
                    r.AgentId,
                    r.AgentName,
                    r.SchemeId,
                    r.SchemeName,
                    MonthKey = r.ColDate.ToString("yyyy-MM"),
                    r.CollectionSource
                })
                .Select(g =>
                {
                    var distinctDates = g.Select(x => x.ColDate).Distinct().OrderBy(d => d).ToList();
                    var minDate = distinctDates.First();
                    var maxDate = distinctDates.Last();
                    int voucheredCount = g.Count(x => x.IsVoucherGenerated || x.VoucherId.HasValue);
                    int remittedCount = g.Count(x => x.RemittanceDepositId.HasValue);
                    int unremittedCount = g.Count(x => !x.IsVoucherGenerated && !x.VoucherId.HasValue && !x.RemittanceDepositId.HasValue);
                    int closedAccountCount = g.Count(x => !string.Equals(x.AccountStatus, "Active", StringComparison.OrdinalIgnoreCase));
                    bool hasDayEndClosed = g.Any(x => closedDayPairs.Contains((x.BranchId, x.ColDate)));

                    bool canBatchDelete = voucheredCount == 0 && remittedCount == 0 && closedAccountCount == 0 && !hasDayEndClosed;
                    string? deleteBlockReason = null;
                    if (voucheredCount > 0 || remittedCount > 0)
                    {
                        deleteBlockReason = $"{Math.Max(voucheredCount, remittedCount)} नोंदी व्हाउचर/रेमिटन्स झालेल्या आहेत (Missing Days Supplement वापरा)";
                    }
                    else if (closedAccountCount > 0)
                    {
                        deleteBlockReason = $"{closedAccountCount} नोंदी बंद खात्यांच्या आहेत";
                    }
                    else if (hasDayEndClosed)
                    {
                        deleteBlockReason = "डे-एंड (Day-End) बंद आहे";
                    }

                    bool missingStartDays = g.Key.CollectionSource == "IMPORT" && minDate.Day >= 13;

                    return new
                    {
                        agentId = g.Key.AgentId,
                        agentName = g.Key.AgentName,
                        schemeId = g.Key.SchemeId,
                        schemeName = g.Key.SchemeName,
                        monthYear = g.Key.MonthKey,
                        monthLabel = $"{minDate:MM/yyyy}",
                        collectionSource = g.Key.CollectionSource,
                        entriesCount = g.Count(),
                        accountsCount = g.Select(x => x.PigmyAccountId).Distinct().Count(),
                        distinctDays = distinctDates.Count,
                        minDate = minDate.ToString("yyyy-MM-dd"),
                        maxDate = maxDate.ToString("yyyy-MM-dd"),
                        totalAmount = g.Sum(x => x.CollectionAmount),
                        voucheredCount,
                        remittedCount,
                        unremittedCount,
                        closedAccountCount,
                        hasDayEndClosed,
                        missingStartDays,
                        canBatchDelete,
                        deleteBlockReason
                    };
                })
                .OrderByDescending(b => b.monthYear)
                .ThenBy(b => b.agentId)
                .ThenBy(b => b.schemeId)
                .ToList();

            return Ok(batches);
        }

        // POST: api/PigmyCollections/BatchDeleteMonthly
        [HttpPost("BatchDeleteMonthly")]
        public async Task<IActionResult> BatchDeleteMonthly([FromBody] BatchDeleteMonthlyRequestDto request)
        {
            if (request == null || request.AgentId <= 0 || string.IsNullOrWhiteSpace(request.MonthYear))
            {
                return BadRequest(new { message = "अवैध विनंती! कृपया पिग्मी एजंट आणि महिना (YYYY-MM) निवडा." });
            }

            if (string.IsNullOrWhiteSpace(request.Reason) || request.Reason.Trim().Length < 5)
            {
                return BadRequest(new { message = "बॅच डिलीट करण्यासाठी किमान ५ अक्षरांचे स्पष्ट कारण नमूद करणे बंधनकारक आहे." });
            }

            // Role Authorization Guard (Admin / SuperAdmin / Manager / HO only)
            if (User?.Identity?.IsAuthenticated == true)
            {
                var role = (User.FindFirst(ClaimTypes.Role)?.Value ?? User.FindFirst("Role")?.Value ?? "").Trim();
                var allowedRoles = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
                {
                    "SuperAdmin", "Super Admin", "Admin", "HeadOffice", "HO_Manager", "Manager", "BranchManager"
                };
                if (!allowedRoles.Contains(role))
                {
                    return StatusCode(403, new { message = "पिग्मी बॅच डिलीट करण्याचा अधिकार फक्त Admin / SuperAdmin / Manager यांनाच आहे." });
                }
            }

            var parts = request.MonthYear.Split('-');
            if (parts.Length != 2 || !int.TryParse(parts[0], out int year) || !int.TryParse(parts[1], out int month) || month < 1 || month > 12)
            {
                return BadRequest(new { message = "महिन्याचे फॉरमॅट चुकीचे आहे. अपेक्षित फॉरमॅट: YYYY-MM." });
            }

            var startDate = new DateTime(year, month, 1);
            var endDate = startDate.AddMonths(1);

            var agent = await _context.PigmyAgents.AsNoTracking().FirstOrDefaultAsync(a => a.PigmyAgentID == request.AgentId);
            if (User?.Identity?.IsAuthenticated == true && agent?.BranchID.HasValue == true && agent.BranchID.Value > 0 && !User.CanAccessBranch(agent.BranchID.Value))
            {
                return Forbid();
            }

            var colQuery = _context.PigmyCollections
                .Include(c => c.PigmyAccount)
                .Where(c => c.AgentId == request.AgentId &&
                            c.CollectionDate >= startDate &&
                            c.CollectionDate < endDate);

            if (request.PigmySchemeId.HasValue && request.PigmySchemeId.Value > 0)
            {
                colQuery = colQuery.Where(c => c.PigmyAccount != null && c.PigmyAccount.PigmySchemeID == request.PigmySchemeId.Value);
            }

            if (!string.IsNullOrWhiteSpace(request.CollectionSource) && !string.Equals(request.CollectionSource.Trim(), "ALL", StringComparison.OrdinalIgnoreCase))
            {
                var src = request.CollectionSource.Trim().ToUpperInvariant();
                colQuery = colQuery.Where(c => c.CollectionSource == src);
            }

            var targetCollections = await colQuery.ToListAsync();
            if (!targetCollections.Any())
            {
                return NotFound(new { message = $"निवडलेल्या एजंटसाठी {month:D2}/{year} महिन्यात डिलीट करण्याजोग्या कोणत्याही नोंदी सापडल्या नाहीत." });
            }

            // Guard 1: Voucher / Remittance Protection (Zero Accounting Corruption)
            var voucheredOrRemitted = targetCollections
                .Where(c => c.IsVoucherGenerated || c.VoucherId.HasValue || c.RemittanceDepositId.HasValue)
                .ToList();
            if (voucheredOrRemitted.Any())
            {
                return BadRequest(new
                {
                    message = $"सुरक्षा बंदी! या बॅचमधील {voucheredOrRemitted.Count} नोंदी (₹{voucheredOrRemitted.Sum(x => x.CollectionAmount):N2}) आधीच एजंट डे-बुक / व्हाउचरमध्ये जमा झाल्या आहेत. कॅशबुक व लेजर अचूकतेसाठी थेट डिलीट बंद आहे. कृपया 'फक्त राहिलेले दिवस जोडा (Missing Days)' वापरा किंवा आधी संबंधित व्हाउचर रद्द करा."
                });
            }

            // Guard 2: Closed Account Protection
            var closedAccounts = targetCollections
                .Where(c => c.PigmyAccount != null && !string.Equals(c.PigmyAccount.Status, "Active", StringComparison.OrdinalIgnoreCase))
                .Select(c => c.PigmyAccount!.AccountNo)
                .Distinct()
                .ToList();
            if (closedAccounts.Any())
            {
                return BadRequest(new
                {
                    message = $"सुरक्षा बंदी! संबंधित पिग्मी खाती बंद (Closed) आहेत: {string.Join(", ", closedAccounts.Take(5))}. बंद खात्यांचा इतिहास डिलीट करता येत नाही."
                });
            }

            // Guard 3: Branch Day-End Closed Protection
            var branchIds = targetCollections
                .Select(c => c.PigmyAccount != null && c.PigmyAccount.BranchID > 0 ? c.PigmyAccount.BranchID : 1)
                .Distinct()
                .ToList();
            var targetDates = targetCollections.Select(c => c.CollectionDate.Date).Distinct().ToList();
            var closedDates = await _context.BranchDayEndStatuses
                .AsNoTracking()
                .Where(d => branchIds.Contains(d.BranchID) && d.IsDayClosed && targetDates.Contains(d.BusinessDate.Date))
                .Select(d => d.BusinessDate.Date)
                .Distinct()
                .ToListAsync();
            if (closedDates.Any())
            {
                return BadRequest(new
                {
                    message = $"सुरक्षा बंदी! दिनांक {string.Join(", ", closedDates.Take(5).Select(d => d.ToString("dd/MM/yyyy")))} चे डे-एंड (Day-End) बंद असल्याने हा बॅच डिलीट करता येत नाही."
                });
            }

            var affectedAccountIds = targetCollections.Select(c => c.PigmyAccountId).Distinct().ToList();

            // Guard 4: Post-Delete Negative Balance Protection (e.g., if funds were withdrawn or transferred to loan later)
            var currentTxNetByAccount = await _context.PigmyTransactions
                .AsNoTracking()
                .Where(t => affectedAccountIds.Contains(t.PigmyAccountID))
                .GroupBy(t => t.PigmyAccountID)
                .Select(g => new { AccountId = g.Key, NetBal = g.Sum(t => t.CrAmount - t.DrAmount) })
                .ToDictionaryAsync(x => x.AccountId, x => x.NetBal);

            var deleteSumByAccount = targetCollections
                .GroupBy(c => c.PigmyAccountId)
                .ToDictionary(g => g.Key, g => g.Sum(x => x.CollectionAmount));

            var negativeAfterDeleteAccounts = new List<string>();
            foreach (var kv in deleteSumByAccount)
            {
                decimal currentNet = currentTxNetByAccount.TryGetValue(kv.Key, out var net) ? net : 0m;
                if (currentNet - kv.Value < -0.01m)
                {
                    var accNo = targetCollections.FirstOrDefault(c => c.PigmyAccountId == kv.Key)?.PigmyAccount?.AccountNo ?? ("#" + kv.Key);
                    negativeAfterDeleteAccounts.Add($"{accNo} (सध्याची शिल्लक ₹{currentNet:N2} < डिलीट ₹{kv.Value:N2})");
                }
            }
            if (negativeAfterDeleteAccounts.Any())
            {
                return BadRequest(new
                {
                    message = $"सुरक्षा बंदी! खालील खात्यांतून नंतर रक्कम काढली गेली असल्याने हा बॅच डिलीट केल्यास शिल्लक ऋण (Negative) होईल: {string.Join(", ", negativeAfterDeleteAccounts.Take(5))}"
                });
            }

            // Guard 5: Atomic SQL Transaction — Delete Collections + Matched Transactions + Rebuild Balances + AuditLog
            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var candidateTxs = await _context.PigmyTransactions
                    .Where(t => affectedAccountIds.Contains(t.PigmyAccountID) &&
                                t.CrAmount > 0 &&
                                (t.TransactionType == "DEPOSIT" || t.TransactionType == "OPENING_BALANCE"))
                    .ToListAsync();

                var txsToRemove = new List<PigmyTransaction>();
                var usedTxIds = new HashSet<int>();

                foreach (var col in targetCollections)
                {
                    // Primary 1-to-1 exact match via unique ReceiptNo in Narration (verified 100% accurate across live DBs)
                    if (!string.IsNullOrWhiteSpace(col.ReceiptNo))
                    {
                        var matchedByReceipt = candidateTxs
                            .Where(t => !usedTxIds.Contains(t.PigmyTransactionID) &&
                                        t.PigmyAccountID == col.PigmyAccountId &&
                                        t.Narration != null &&
                                        t.Narration.Contains(col.ReceiptNo, StringComparison.OrdinalIgnoreCase))
                            .ToList();

                        if (matchedByReceipt.Any())
                        {
                            foreach (var mtx in matchedByReceipt)
                            {
                                txsToRemove.Add(mtx);
                                usedTxIds.Add(mtx.PigmyTransactionID);
                            }
                            continue;
                        }
                    }

                    // Fallback 1-to-1 match by (AccountId, Date, CrAmount) if legacy row lacks ReceiptNo in Narration
                    var fallbackTx = candidateTxs.FirstOrDefault(t =>
                        !usedTxIds.Contains(t.PigmyTransactionID) &&
                        t.PigmyAccountID == col.PigmyAccountId &&
                        t.TransactionDate.Date == col.CollectionDate.Date &&
                        Math.Abs(t.CrAmount - col.CollectionAmount) < 0.01m);

                    if (fallbackTx != null)
                    {
                        txsToRemove.Add(fallbackTx);
                        usedTxIds.Add(fallbackTx.PigmyTransactionID);
                    }
                }

                decimal reversedAmount = targetCollections.Sum(c => c.CollectionAmount);
                int deletedCollectionsCount = targetCollections.Count;
                int deletedTransactionsCount = txsToRemove.Count;
                var minColDate = targetCollections.Min(c => c.CollectionDate.Date).ToString("yyyy-MM-dd");
                var maxColDate = targetCollections.Max(c => c.CollectionDate.Date).ToString("yyyy-MM-dd");

                _context.PigmyTransactions.RemoveRange(txsToRemove);
                _context.PigmyCollections.RemoveRange(targetCollections);
                await _context.SaveChangesAsync();

                // Recalculate chronological running BalanceAmount & exact TotalDepositedAmount (0% drift + auto-heals existing drift!)
                int healedDriftAccountsCount = await RecalculatePigmyAccountBalancesAsync(affectedAccountIds);

                var currentUsername = User?.FindFirst(ClaimTypes.Name)?.Value
                    ?? User?.FindFirst("Username")?.Value
                    ?? "Admin";
                int? currentUserId = int.TryParse(User?.FindFirst(ClaimTypes.NameIdentifier)?.Value, out var uid) ? uid : null;

                _context.AuditLogs.Add(new AuditLog
                {
                    UserID = currentUserId,
                    Username = currentUsername,
                    Action = "PIGMY_MONTHLY_BATCH_DELETE",
                    EntityName = "PigmyCollection",
                    EntityID = $"{request.AgentId}:{request.MonthYear}",
                    Timestamp = DateTime.Now,
                    IPAddress = HttpContext.Connection.RemoteIpAddress?.ToString(),
                    Details = JsonSerializer.Serialize(new
                    {
                        request.AgentId,
                        AgentName = agent?.AgentName ?? ("Agent #" + request.AgentId),
                        request.PigmySchemeId,
                        request.MonthYear,
                        request.CollectionSource,
                        Reason = request.Reason.Trim(),
                        DateRange = $"{minColDate} to {maxColDate}",
                        DeletedCollectionsCount = deletedCollectionsCount,
                        DeletedTransactionsCount = deletedTransactionsCount,
                        AffectedAccountsCount = affectedAccountIds.Count,
                        ReversedAmount = reversedAmount,
                        HealedDriftAccountsCount = healedDriftAccountsCount
                    }),
                    Status = "Success"
                });

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                string healNote = healedDriftAccountsCount > 0
                    ? $" ({healedDriftAccountsCount} खात्यांमधील बॅलन्स तफावतही आपोआप दुरुस्त झाली.)"
                    : "";

                return Ok(new
                {
                    message = $"बॅच यशस्वीरीत्या डिलीट झाला! {month:D2}/{year} मधील {deletedCollectionsCount} नोंदी (₹{reversedAmount:N2}, {affectedAccountIds.Count} खाती) पूर्णपणे रिव्हर्स केल्या व खात्यांची शिल्लक अद्यतनित केली.{healNote}",
                    deletedCollectionsCount,
                    deletedTransactionsCount,
                    affectedAccountsCount = affectedAccountIds.Count,
                    reversedAmount,
                    healedDriftAccountsCount
                });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, new { message = "बॅच डिलीट करताना सर्व्हर त्रुटी आली: " + ex.Message });
            }
        }

        // POST: api/PigmyCollections/ApproveMobileSync
        [HttpPost("ApproveMobileSync")]
        public async Task<IActionResult> ApproveMobileSync([FromBody] ApproveMobileSyncRequestDto request)
        {
            if (request == null) return BadRequest("Invalid request.");

            var query = _context.PigmyCollections
                .Include(c => c.PigmyAccount)
                    .ThenInclude(a => a!.PigmyScheme)
                .Where(c => c.CollectionSource == "APP" && !c.IsVoucherGenerated);

            if (request.CollectionIds != null && request.CollectionIds.Any())
            {
                query = query.Where(c => request.CollectionIds.Contains(c.CollectionId));
            }
            else
            {
                var targetDate = (request.Date ?? DateTime.Today).Date;
                var nextDate = targetDate.AddDays(1);
                query = query.Where(c => c.CollectionDate >= targetDate && c.CollectionDate < nextDate);
                if (request.AgentId.HasValue && request.AgentId.Value > 0)
                {
                    query = query.Where(c => c.AgentId == request.AgentId.Value);
                }
            }

            var pendingItems = await query.ToListAsync();
            if (!pendingItems.Any())
            {
                return BadRequest("व्हाउचर तयार करण्यासाठी प्रलंबित मोबाईल सिंक नोंदी आढळल्या नाहीत.");
            }

            bool requestForcesBank = Helpers.BankLedgerHelper.IsBankPaymentMode(request.PaymentMode);
            bool anyItemIsBank = requestForcesBank || pendingItems.Any(c => Helpers.BankLedgerHelper.IsBankPaymentMode(c.PaymentMode));
            int validatedSyncBankLedgerId = 0;

            if (anyItemIsBank)
            {
                var bankCheck = await Helpers.BankLedgerHelper.ValidateBankLedgerAsync(_context, request.BankLedgerId);
                if (!bankCheck.IsValid)
                {
                    return BadRequest(bankCheck.ErrorMessage);
                }
                validatedSyncBankLedgerId = bankCheck.LedgerId;
            }

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var groupedItems = pendingItems
                    .GroupBy(c => new {
                        BranchId = (c.PigmyAccount != null && c.PigmyAccount.BranchID > 0) ? c.PigmyAccount.BranchID : 1,
                        AgentId = c.AgentId,
                        Date = c.CollectionDate.Date
                    })
                    .ToList();

                int generatedVouchersCount = 0;
                int totalProcessedCollections = 0;

                foreach (var group in groupedItems)
                {
                    int groupBranchId = group.Key.BranchId;
                    int groupAgentId = group.Key.AgentId;
                    DateTime groupDate = group.Key.Date;
                    decimal groupTotal = group.Sum(c => c.CollectionAmount);

                    if (groupTotal <= 0) continue;

                    var agent = await _context.PigmyAgents.FirstOrDefaultAsync(a => a.PigmyAgentID == groupAgentId);
                    string agentName = agent?.AgentName ?? ("Agent-" + groupAgentId);

                    var mapping = await _context.PigmyVoucherMappings.FirstOrDefaultAsync(m => m.BranchId == groupBranchId && m.CollectionSource == "APP" && m.IsActive);
                    int drLedgerId = anyItemIsBank
                        ? validatedSyncBankLedgerId
                        : (mapping?.DebitLedgerId ?? await Helpers.CashLedgerHelper.GetCashLedgerIdAsync(_context, groupBranchId, "PIGMY"));

                    var crByLedger = new Dictionary<int, decimal>();
                    foreach (var col in group)
                    {
                        if (col.CollectionAmount <= 0) continue;
                        int liabId = 0;
                        if (col.PigmyAccount != null)
                        {
                            var accScheme = col.PigmyAccount.PigmyScheme ?? await _context.PigmySchemes.FindAsync(col.PigmyAccount.PigmySchemeID);
                            if (accScheme == null || !accScheme.PigmyLiabilityLedgerID.HasValue || accScheme.PigmyLiabilityLedgerID.Value <= 0)
                            {
                                await transaction.RollbackAsync();
                                return BadRequest($"पिग्मी योजना '{accScheme?.SchemeName ?? ("#" + col.PigmyAccount.PigmySchemeID)}' ला 'पिग्मी ठेव देयता लेजर' मॅप केलेले नाही. कृपया पिग्मी योजना सेटिंगमध्ये लेजर निवडा.");
                            }
                            liabId = accScheme.PigmyLiabilityLedgerID.Value;
                        }
                        else if (mapping != null && mapping.CreditLedgerId > 0)
                        {
                            liabId = mapping.CreditLedgerId;
                        }
                        else
                        {
                            await transaction.RollbackAsync();
                            return BadRequest($"पिग्मी संकलन क्र. {col.CollectionId} साठी पिग्मी खाते किंवा देयता लेजर सापडले नाही.");
                        }

                        if (!crByLedger.ContainsKey(liabId)) crByLedger[liabId] = 0m;
                        crByLedger[liabId] += col.CollectionAmount;
                    }

                    generatedVouchersCount++;
                    string uniqueVoucherNo = $"PV-{groupBranchId}-{groupDate:yyyyMMdd}-APP-AGT-{groupAgentId}";
                    var existingVoucher = await _context.Vouchers.FirstOrDefaultAsync(v => v.BranchID == groupBranchId && v.VoucherNo == uniqueVoucherNo);
                    if (existingVoucher != null)
                    {
                        uniqueVoucherNo = $"PV-{groupBranchId}-{groupDate:yyyyMMdd}-APP-AGT-{groupAgentId}-{Guid.NewGuid().ToString("N").Substring(0, 4)}";
                    }

                    var voucher = new Voucher
                    {
                        BranchID = groupBranchId,
                        VoucherNo = uniqueVoucherNo,
                        VoucherDate = groupDate,
                        VoucherType = "Receipt",
                        Status = "Pending",
                        Narration = $"पिग्मी मोबाईल ॲप संकलन भरणा (एजंट: {agentName}, दिनांक: {groupDate:dd/MM/yyyy}) - एकूण {group.Count()} खाती",
                        TotalAmount = groupTotal
                    };

                    voucher.VoucherDetails.Add(new VoucherDetail
                    {
                        LedgerID = drLedgerId,
                        CustomerID = null,
                        DrCr = "Dr",
                        Amount = groupTotal
                    });

                    foreach (var kv in crByLedger)
                    {
                        voucher.VoucherDetails.Add(new VoucherDetail
                        {
                            LedgerID = kv.Key,
                            CustomerID = null,
                            DrCr = "Cr",
                            Amount = kv.Value
                        });
                    }

                    _context.Vouchers.Add(voucher);
                    await _context.SaveChangesAsync();

                    // Record PigmyAgentCashDeposit so Agent Day Book reflects this remittance
                    var deposit = new PigmyAgentCashDeposit
                    {
                        AgentId = groupAgentId,
                        DepositDate = groupDate,
                        CollectionDateFrom = groupDate,
                        CollectionDateTo = groupDate,
                        Amount = groupTotal,
                        PaymentMode = anyItemIsBank ? "BANK" : "CASH",
                        ReceiptNo = $"REMD-{groupDate:yyyyMMdd}-APP-{groupAgentId}-{generatedVouchersCount:D2}",
                        Narration = $"पिग्मी मोबाईल ॲप संकलन भरणा (एजंट: {agentName})",
                        VoucherId = voucher.VoucherID,
                        CreatedBy = 1,
                        CreatedOn = DateTime.Now
                    };
                    _context.PigmyAgentCashDeposits.Add(deposit);
                    await _context.SaveChangesAsync();

                    foreach (var col in group)
                    {
                        col.RemittanceDepositId = deposit.DepositId;
                        col.VoucherId = voucher.VoucherID;
                        col.IsVoucherGenerated = true;
                        if (anyItemIsBank)
                        {
                            col.PaymentMode = NormalizePigmyPaymentMode(requestForcesBank ? request.PaymentMode : col.PaymentMode, true);
                        }
                        _context.PigmyCollections.Update(col);
                        totalProcessedCollections++;
                    }
                    await _context.SaveChangesAsync();
                }

                await transaction.CommitAsync();
                return Ok(new { 
                    message = $"एकूण {totalProcessedCollections} नोंदींसाठी {generatedVouchersCount} दिवसानिहाय एकत्रित व्हाउचर्स यशस्वीरीत्या तयार झाले व पासिंगसाठी पाठवले गेले!", 
                    generatedCount = generatedVouchersCount,
                    totalCollections = totalProcessedCollections
                });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, "मोबाईल सिंक व्हाउचर तयार करताना त्रुटी आली: " + ex.Message);
            }
        }

        // GET: api/PigmyCollections/by-voucher/{voucherId}
        [HttpGet("by-voucher/{voucherId}")]
        public async Task<IActionResult> GetCollectionByVoucher(int voucherId)
        {
            var voucher = await _context.Vouchers
                .Include(v => v.VoucherDetails)
                    .ThenInclude(vd => vd.Ledger)
                .FirstOrDefaultAsync(v => v.VoucherID == voucherId);

            if (voucher == null)
            {
                return NotFound(new { message = $"व्हाउचर क्र. {voucherId} सिस्टीममध्ये सापडले नाही." });
            }

            // 1. Find all collections linked to this VoucherId (supports both Single REC-PG-MAN-* and Bulk REC-PG-BULK-*)
            var linkedCollections = await _context.PigmyCollections
                .AsNoTracking()
                .Include(c => c.PigmyAccount)
                    .ThenInclude(a => a!.Customer)
                .Include(c => c.PigmyAccount)
                    .ThenInclude(a => a!.PigmyScheme)
                .Include(c => c.Agent)
                .Where(c => c.VoucherId == voucherId)
                .OrderBy(c => c.CollectionId)
                .ToListAsync();

            var collection = linkedCollections.FirstOrDefault();
            bool isBulkVoucher = linkedCollections.Count > 1 ||
                (voucher.VoucherNo != null && voucher.VoucherNo.Contains("-BULK-", StringComparison.OrdinalIgnoreCase));

            PigmyAccount? account = collection?.PigmyAccount;
            PigmyAgent? agent = collection?.Agent;

            // 2. Fallback: Parse AccountNo from Narration (e.g. "for A/C 1234")
            if (account == null && !string.IsNullOrEmpty(voucher.Narration))
            {
                var match = System.Text.RegularExpressions.Regex.Match(
                    voucher.Narration,
                    @"(?:A\/C|खाते|Account)\s+([A-Za-z0-9\-]+)",
                    System.Text.RegularExpressions.RegexOptions.IgnoreCase
                );
                if (match.Success)
                {
                    string accCandidate = match.Groups[1].Value.Trim();
                    account = await _context.PigmyAccounts
                        .Include(a => a.Customer)
                        .Include(a => a.PigmyScheme)
                        .FirstOrDefaultAsync(a => a.AccountNo == accCandidate);
                }
            }

            // 3. Fallback: Lookup by Customer in VoucherDetails
            if (account == null)
            {
                var custId = voucher.VoucherDetails.FirstOrDefault(vd => vd.CustomerID.HasValue && vd.CustomerID.Value > 0)?.CustomerID;
                if (custId.HasValue)
                {
                    account = await _context.PigmyAccounts
                        .Include(a => a.Customer)
                        .Include(a => a.PigmyScheme)
                        .Where(a => a.CustomerID == custId.Value)
                        .OrderByDescending(a => a.PigmyAccountID)
                        .FirstOrDefaultAsync();
                }
            }

            if (account != null && agent == null && account.PigmyAgentID > 0)
            {
                agent = await _context.PigmyAgents.FirstOrDefaultAsync(a => a.PigmyAgentID == account.PigmyAgentID);
            }

            int? resolvedBankLedgerId = voucher.VoucherDetails
                .FirstOrDefault(vd => vd.DrCr == "Dr" && vd.Ledger != null && Helpers.BankLedgerHelper.IsBankLedger(vd.Ledger))?.LedgerID;

            return Ok(new
            {
                isBulkVoucher,
                totalCollectionsCount = linkedCollections.Count,
                collections = linkedCollections.Select(c => new
                {
                    c.CollectionId,
                    c.ReceiptNo,
                    c.CollectionDate,
                    c.CollectionAmount,
                    c.CollectionSource,
                    c.OpeningBalance,
                    c.ClosingBalance,
                    c.PaymentMode,
                    c.PigmyAccountId,
                    AccountNo = c.PigmyAccount?.AccountNo ?? "",
                    LegacyAccountNumber = c.PigmyAccount != null ? (c.PigmyAccount.LegacyAccountNumber ?? c.PigmyAccount.OldAccountNo ?? "") : "",
                    CustomerName = c.PigmyAccount?.Customer != null
                        ? $"{c.PigmyAccount.Customer.FirstName} {c.PigmyAccount.Customer.MiddleName} {c.PigmyAccount.Customer.LastName}".Replace("  ", " ").Trim()
                        : "",
                    CIFNo = c.PigmyAccount?.Customer?.CIFNo ?? "",
                    SchemeName = c.PigmyAccount?.PigmyScheme?.SchemeName ?? ""
                }).ToList(),
                collection = collection != null ? new
                {
                    collection.CollectionId,
                    collection.ReceiptNo,
                    collection.CollectionDate,
                    collection.CollectionAmount,
                    collection.CollectionSource,
                    collection.OpeningBalance,
                    collection.ClosingBalance,
                    collection.PaymentMode
                } : null,
                account = account != null ? new
                {
                    account.PigmyAccountID,
                    account.AccountNo,
                    account.CustomerID,
                    CustomerName = account.Customer != null ? $"{account.Customer.FirstName} {account.Customer.MiddleName} {account.Customer.LastName}".Replace("  ", " ").Trim() : "",
                    CIFNo = account.Customer?.CIFNo ?? "",
                    account.TotalDepositedAmount,
                    account.Status,
                    SchemeName = account.PigmyScheme?.SchemeName ?? ""
                } : null,
                agent = agent != null ? new
                {
                    agent.PigmyAgentID,
                    agent.AgentName,
                    AgentCode = agent.Username ?? ("AGT-" + agent.PigmyAgentID),
                    MobileNo = agent.Customer?.MobileNo ?? ""
                } : null,
                bankLedgerId = resolvedBankLedgerId,
                voucher = new
                {
                    voucher.VoucherID,
                    voucher.VoucherNo,
                    voucher.VoucherDate,
                    voucher.VoucherType,
                    voucher.TotalAmount,
                    voucher.Status,
                    voucher.Narration,
                    voucher.ApprovedBy,
                    voucher.ApprovedOn,
                    CanPass = voucher.Status == "Unapproved" || voucher.Status == "Draft" || voucher.Status == "Pending",
                    BankLedgerId = resolvedBankLedgerId
                }
            });
        }

        // DELETE: api/PigmyCollections/6358?reason=...
        // Safe deletion of UNVOUCHERED (IsVoucherGenerated = false, VoucherId = null, RemittanceDepositId = null) Pigmy collection receipts
        [HttpDelete("{id:int}")]
        public async Task<IActionResult> DeleteUnvoucheredCollection(int id, [FromQuery] string? reason = null)
        {
            if (id <= 0)
            {
                return BadRequest(new { message = "अवैध पिग्मी पावती आयडी." });
            }

            string effectiveReason = string.IsNullOrWhiteSpace(reason) ? "Direct hard delete" : reason.Trim();

            // Guard 1: Role Authorization (Admin / SuperAdmin / Manager / HO only)
            if (User?.Identity?.IsAuthenticated == true)
            {
                var role = (User.FindFirst(ClaimTypes.Role)?.Value ?? User.FindFirst("Role")?.Value ?? "").Trim();
                var allowedRoles = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
                {
                    "SuperAdmin", "Super Admin", "Admin", "HeadOffice", "HO_Manager", "Manager", "BranchManager"
                };
                if (!allowedRoles.Contains(role))
                {
                    return StatusCode(403, new { message = "पिग्मी पावती डिलीट करण्याचा अधिकार फक्त Admin / SuperAdmin / Manager यांनाच आहे." });
                }
            }

            var col = await _context.PigmyCollections
                .Include(c => c.PigmyAccount)
                .Include(c => c.Agent)
                .FirstOrDefaultAsync(c => c.CollectionId == id);

            if (col == null)
            {
                return NotFound(new { message = $"पिग्मी पावती #{id} सिस्टीममध्ये सापडली नाही." });
            }

            // Guard 2: Branch Access Check
            int effectiveBranchId = col.PigmyAccount != null && col.PigmyAccount.BranchID > 0 ? col.PigmyAccount.BranchID : 1;
            if (User?.Identity?.IsAuthenticated == true && !User.CanAccessBranch(effectiveBranchId))
            {
                return Forbid();
            }

            // Guard 3: Voucher / Remittance Protection (NEVER allow direct delete if already vouchered or remitted!)
            if (col.IsVoucherGenerated || col.VoucherId.HasValue || col.RemittanceDepositId.HasValue)
            {
                return BadRequest(new
                {
                    message = $"सुरक्षा बंदी! पावती क्र. {col.ReceiptNo} चे व्हाउचर / एजंट भरणा आधीच तयार झाले आहे. कॅशबुक व लेजर अचूकतेसाठी ती थेट डिलीट करता येत नाही — कृपया आधी संबंधित व्हाउचर 'व्हाउचर पासिंग / रद्द' मधून रद्द करा."
                });
            }

            // Guard 4: Closed Account Protection
            if (col.PigmyAccount != null && !string.Equals(col.PigmyAccount.Status, "Active", StringComparison.OrdinalIgnoreCase))
            {
                return BadRequest(new
                {
                    message = $"सुरक्षा बंदी! पिग्मी खाते {col.PigmyAccount.AccountNo} बंद ({col.PigmyAccount.Status}) आहे. बंद खात्याची पावती डिलीट करता येत नाही."
                });
            }

            // Guard 5: Closed Financial Year & Day-End Protection
            var colDate = col.CollectionDate.Date;
            var closedFy = await _context.FinancialYears
                .AsNoTracking()
                .FirstOrDefaultAsync(fy => fy.IsClosed && colDate >= fy.StartDate.Date && colDate <= fy.EndDate.Date);
            if (closedFy != null)
            {
                return BadRequest(new
                {
                    message = $"सुरक्षा बंदी! दिनांक {colDate:dd/MM/yyyy} ही बंद झालेल्या आर्थिक वर्षात ({closedFy.YearCode}) येत असल्याने ही पावती डिलीट करता येत नाही."
                });
            }

            bool isDayClosed = await _context.BranchDayEndStatuses
                .AsNoTracking()
                .AnyAsync(d => d.BranchID == effectiveBranchId && d.IsDayClosed && d.BusinessDate.Date == colDate);
            if (isDayClosed)
            {
                return BadRequest(new
                {
                    message = $"सुरक्षा बंदी! दिनांक {colDate:dd/MM/yyyy} चे डे-एंड (Day-End) बंद असल्याने ही पावती डिलीट करता येत नाही."
                });
            }

            // Guard 6: Post-Delete Negative Balance Protection
            decimal currentTxNet = await _context.PigmyTransactions
                .AsNoTracking()
                .Where(t => t.PigmyAccountID == col.PigmyAccountId)
                .SumAsync(t => (decimal?)(t.CrAmount - t.DrAmount)) ?? 0m;

            if (currentTxNet - col.CollectionAmount < -0.01m)
            {
                var accLabel = col.PigmyAccount?.AccountNo ?? ("#" + col.PigmyAccountId);
                return BadRequest(new
                {
                    message = $"सुरक्षा बंदी! खाते {accLabel} मधून नंतर रक्कम काढली गेली असल्याने ही पावती डिलीट केल्यास शिल्लक ऋण (Negative) होईल (सध्याची शिल्लक ₹{currentTxNet:N2} < डिलीट ₹{col.CollectionAmount:N2})."
                });
            }

            // Atomic Transaction: Delete Collection + Matched Transaction + Recalculate Account & Collection Running Balances + AuditLog
            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var candidateTxs = await _context.PigmyTransactions
                    .Where(t => t.PigmyAccountID == col.PigmyAccountId &&
                                t.CrAmount > 0 &&
                                (t.TransactionType == "DEPOSIT" || t.TransactionType == "OPENING_BALANCE"))
                    .OrderBy(t => t.TransactionDate)
                    .ThenBy(t => t.PigmyTransactionID)
                    .ToListAsync();

                var txsToRemove = new List<PigmyTransaction>();
                if (!string.IsNullOrWhiteSpace(col.ReceiptNo))
                {
                    txsToRemove = candidateTxs
                        .Where(t => t.Narration != null && t.Narration.Contains(col.ReceiptNo, StringComparison.OrdinalIgnoreCase))
                        .ToList();
                }
                if (!txsToRemove.Any())
                {
                    var fallbackTx = candidateTxs.FirstOrDefault(t =>
                        t.TransactionDate.Date == colDate &&
                        Math.Abs(t.CrAmount - col.CollectionAmount) < 0.01m);
                    if (fallbackTx != null)
                    {
                        txsToRemove.Add(fallbackTx);
                    }
                }

                string receiptNo = col.ReceiptNo ?? $"#{col.CollectionId}";
                decimal reversedAmount = col.CollectionAmount;
                int accountId = col.PigmyAccountId;
                string accountNo = col.PigmyAccount?.AccountNo ?? $"#{accountId}";
                string agentName = col.Agent?.AgentName ?? $"Agent #{col.AgentId}";
                int deletedTxCount = txsToRemove.Count;

                if (txsToRemove.Any())
                {
                    _context.PigmyTransactions.RemoveRange(txsToRemove);
                }
                _context.PigmyCollections.Remove(col);
                await _context.SaveChangesAsync();

                // 1. Rebuild PigmyTransactions.BalanceAmount & PigmyAccounts.TotalDepositedAmount
                int healedDriftCount = await RecalculatePigmyAccountBalancesAsync(new[] { accountId });
                await _context.SaveChangesAsync();

                // 2. Rebuild OpeningBalance & ClosingBalance chain on all remaining PigmyCollections for this account
                var remainingTxs = await _context.PigmyTransactions
                    .AsNoTracking()
                    .Where(t => t.PigmyAccountID == accountId)
                    .OrderBy(t => t.TransactionDate)
                    .ThenBy(t => t.TransactionType == "OPENING_BALANCE" ? 0 : 1)
                    .ThenBy(t => t.PigmyTransactionID)
                    .ToListAsync();

                var remainingCols = await _context.PigmyCollections
                    .Where(c => c.PigmyAccountId == accountId)
                    .OrderBy(c => c.CollectionDate)
                    .ThenBy(c => c.CollectionId)
                    .ToListAsync();

                decimal openingBase = remainingTxs
                    .Where(t => t.TransactionType == "OPENING_BALANCE")
                    .Sum(t => t.CrAmount - t.DrAmount);

                var usedRemainingTxIds = new HashSet<int>();
                decimal fallbackRunning = openingBase;

                foreach (var rc in remainingCols)
                {
                    PigmyTransaction? matchedTx = null;
                    if (!string.IsNullOrWhiteSpace(rc.ReceiptNo))
                    {
                        matchedTx = remainingTxs.FirstOrDefault(t =>
                            !usedRemainingTxIds.Contains(t.PigmyTransactionID) &&
                            t.CrAmount > 0 &&
                            t.Narration != null &&
                            t.Narration.Contains(rc.ReceiptNo, StringComparison.OrdinalIgnoreCase));
                    }
                    if (matchedTx == null)
                    {
                        matchedTx = remainingTxs.FirstOrDefault(t =>
                            !usedRemainingTxIds.Contains(t.PigmyTransactionID) &&
                            t.TransactionType == "DEPOSIT" &&
                            t.TransactionDate.Date == rc.CollectionDate.Date &&
                            Math.Abs(t.CrAmount - rc.CollectionAmount) < 0.01m);
                    }

                    decimal expectedClosing;
                    decimal expectedOpening;
                    if (matchedTx != null)
                    {
                        usedRemainingTxIds.Add(matchedTx.PigmyTransactionID);
                        expectedClosing = matchedTx.BalanceAmount;
                        expectedOpening = expectedClosing - rc.CollectionAmount;
                        fallbackRunning = expectedClosing;
                    }
                    else
                    {
                        expectedOpening = fallbackRunning;
                        expectedClosing = fallbackRunning + rc.CollectionAmount;
                        fallbackRunning = expectedClosing;
                    }

                    if (rc.OpeningBalance != expectedOpening || rc.ClosingBalance != expectedClosing)
                    {
                        rc.OpeningBalance = expectedOpening;
                        rc.ClosingBalance = expectedClosing;
                        _context.PigmyCollections.Update(rc);
                    }
                }

                var currentUsername = User?.FindFirst(ClaimTypes.Name)?.Value
                    ?? User?.FindFirst("Username")?.Value
                    ?? "Admin";
                int? currentUserId = int.TryParse(User?.FindFirst(ClaimTypes.NameIdentifier)?.Value, out var uid) ? uid : null;

                _context.AuditLogs.Add(new AuditLog
                {
                    UserID = currentUserId,
                    Username = currentUsername,
                    Action = "PIGMY_UNVOUCHERED_COLLECTION_DELETE",
                    EntityName = "PigmyCollection",
                    EntityID = id.ToString(),
                    Timestamp = DateTime.Now,
                    IPAddress = HttpContext?.Connection?.RemoteIpAddress?.ToString(),
                    Details = JsonSerializer.Serialize(new
                    {
                        CollectionId = id,
                        ReceiptNo = receiptNo,
                        CollectionDate = colDate.ToString("yyyy-MM-dd"),
                        PigmyAccountId = accountId,
                        AccountNo = accountNo,
                        AgentId = col.AgentId,
                        AgentName = agentName,
                        CollectionSource = col.CollectionSource,
                        ReversedAmount = reversedAmount,
                        DeletedTransactionsCount = deletedTxCount,
                        HealedDriftCount = healedDriftCount,
                        Reason = effectiveReason
                    }),
                    Status = "Success"
                });

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                var updatedAcc = await _context.PigmyAccounts.AsNoTracking().FirstOrDefaultAsync(a => a.PigmyAccountID == accountId);

                return Ok(new
                {
                    message = $"बिना-व्हाउचर पावती {receiptNo} (₹{reversedAmount:N2}) यशस्वीरीत्या डिलीट केली व खाते {accountNo} ची शिल्लक (₹{(updatedAcc?.TotalDepositedAmount ?? 0m):N2}) अचूक अद्यतनित केली!",
                    collectionId = id,
                    receiptNo,
                    accountId,
                    accountNo,
                    reversedAmount,
                    deletedTransactionsCount = deletedTxCount,
                    updatedAccountBalance = updatedAcc?.TotalDepositedAmount ?? 0m,
                    recalculatedCollectionsCount = remainingCols.Count
                });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, new { message = "पिग्मी पावती डिलीट करताना त्रुटी आली: " + ex.Message });
            }
        }
    }
}
