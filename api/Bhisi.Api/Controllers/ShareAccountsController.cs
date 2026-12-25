using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Authorization;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Bhisi.Api.Data;
using Bhisi.Api.Helpers;
using Bhisi.Api.Models;
using System.Security.Claims;

namespace Bhisi.Api.Controllers
{
    [Route("api/[controller]")]
    [ApiController]
    [Authorize]
    [EnforceBranchScope]
    public class ShareAccountsController : ControllerBase
    {
        private readonly AppDbContext _context;
        private readonly Services.VoucherRollbackAndDeleteService _rollbackService;
        private readonly IMemoryCache? _cache;

        public ShareAccountsController(
            AppDbContext context,
            Services.VoucherRollbackAndDeleteService rollbackService,
            IMemoryCache? cache = null)
        {
            _context = context;
            _rollbackService = rollbackService;
            _cache = cache;
        }

        private void InvalidateCustomerAndShareCache()
        {
            ShareCleanupHelper.InvalidateCustomerListCache(_cache, HttpContext);
        }

        private (int userId, string username, int branchId) GetCurrentUserContext()
        {
            int userId = 1;
            string username = "System";
            int branchId = 1;

            var userClaim = User.FindFirst(ClaimTypes.NameIdentifier) ?? User.FindFirst("UserID") ?? User.FindFirst("sub");
            if (userClaim != null && int.TryParse(userClaim.Value, out int uid)) userId = uid;

            var nameClaim = User.FindFirst(ClaimTypes.Name) ?? User.FindFirst("Username");
            if (nameClaim != null && !string.IsNullOrWhiteSpace(nameClaim.Value)) username = nameClaim.Value;

            var branchClaim = User.FindFirst("BranchID") ?? User.FindFirst("branchID");
            if (branchClaim != null && int.TryParse(branchClaim.Value, out int bid)) branchId = bid;

            return (userId, username, branchId);
        }

        // Helper: Safely disambiguate MemberID vs CustomerID without primary-key collision
        private async Task<(Member? Member, Customer? Customer, string? ErrorMessage)> ResolveMemberAndCustomerAsync(int memberId, int? customerId)
        {
            Member? member = null;
            Customer? cust = null;
            int inputCustId = customerId.HasValue && customerId.Value > 0 ? customerId.Value : 0;

            // Case 1: Both memberId and customerId are provided and distinct -> resolve by MemberID first and verify CustomerID
            if (memberId > 0 && inputCustId > 0 && memberId != inputCustId)
            {
                member = await _context.Members.Include(m => m.Customer)
                    .FirstOrDefaultAsync(m => m.MemberID == memberId && !m.IsDeleted);

                if (member != null)
                {
                    if (member.CustomerID.HasValue && member.CustomerID.Value > 0 && member.CustomerID.Value != inputCustId)
                    {
                        return (null, null, "निवडलेला सभासद आणि ग्राहक क्रमांक (CIF) जुळत नाहीत. कृपया सभासद पुन्हा निवडा.");
                    }
                    cust = member.Customer ?? (member.CustomerID.HasValue ? await _context.Customers.FindAsync(member.CustomerID.Value) : null);
                    return (member, cust, null);
                }

                // Fallback if memberId was not found in Members (e.g. non-member customer)
                cust = await _context.Customers.FindAsync(inputCustId);
                if (cust != null)
                {
                    member = await _context.Members.Include(m => m.Customer)
                        .FirstOrDefaultAsync(m => m.CustomerID == cust.CustomerID && !m.IsDeleted);
                }
                return (member, cust, null);
            }

            // Case 2: memberId > 0 (and customerId is missing, 0, or equal to memberId because caller passed MemberID in both fields)
            // ALWAYS check Members table by MemberID FIRST to prevent MemberID=X colliding with CustomerID=X!
            if (memberId > 0)
            {
                member = await _context.Members.Include(m => m.Customer)
                    .FirstOrDefaultAsync(m => m.MemberID == memberId && !m.IsDeleted);

                if (member != null)
                {
                    cust = member.Customer ?? (member.CustomerID.HasValue && member.CustomerID.Value > 0
                        ? await _context.Customers.FindAsync(member.CustomerID.Value)
                        : null);
                    return (member, cust, null);
                }

                // Only if no Member exists with MemberID == memberId, check if caller passed a CustomerID
                cust = await _context.Customers.FindAsync(memberId);
                if (cust != null)
                {
                    member = await _context.Members.Include(m => m.Customer)
                        .FirstOrDefaultAsync(m => m.CustomerID == cust.CustomerID && !m.IsDeleted);
                }
                return (member, cust, null);
            }

            // Case 3: Only customerId > 0 was provided (memberId <= 0)
            if (inputCustId > 0)
            {
                cust = await _context.Customers.FindAsync(inputCustId);
                if (cust != null)
                {
                    member = await _context.Members.Include(m => m.Customer)
                        .FirstOrDefaultAsync(m => m.CustomerID == cust.CustomerID && !m.IsDeleted);
                }
            }

            return (member, cust, null);
        }

        // Ultra-fast read-only share capital balance lookup for Loan Disbursement / Forms (< 10ms, avoids heavy Customer360)
        // GET: api/ShareAccounts/customer-balance/5
        [HttpGet("customer-balance/{customerId:int}")]
        public async Task<IActionResult> GetCustomerShareBalance(int customerId)
        {
            if (customerId <= 0)
            {
                return Ok(new { customerId, shareCapital = 0m, totalShareCount = 0 });
            }

            var totals = await _context.ShareAccounts
                .AsNoTracking()
                .Where(sa => sa.CustomerID == customerId)
                .GroupBy(sa => sa.CustomerID)
                .Select(g => new
                {
                    ShareCapital = g.Sum(x => x.TotalShareAmount),
                    TotalShareCount = g.Sum(x => x.TotalShareCount)
                })
                .FirstOrDefaultAsync();

            if (totals == null)
            {
                // Fallback via Member link if legacy ShareAccount only had MemberId populated
                var memIds = await _context.Members
                    .AsNoTracking()
                    .Where(m => m.CustomerID == customerId && !m.IsDeleted)
                    .Select(m => m.MemberID)
                    .ToListAsync();

                if (memIds.Count > 0)
                {
                    totals = await _context.ShareAccounts
                        .AsNoTracking()
                        .Where(sa => memIds.Contains(sa.MemberId))
                        .GroupBy(_ => 1)
                        .Select(g => new
                        {
                            ShareCapital = g.Sum(x => x.TotalShareAmount),
                            TotalShareCount = g.Sum(x => x.TotalShareCount)
                        })
                        .FirstOrDefaultAsync();
                }
            }

            return Ok(new
            {
                customerId,
                shareCapital = totals?.ShareCapital ?? 0m,
                totalShareCount = totals?.TotalShareCount ?? 0
            });
        }

        // GET: api/ShareAccounts/Member/5 or api/ShareAccounts/Customer/5
        [HttpGet("Member/{memberId}")]
        [HttpGet("ByMember/{memberId}")]
        [HttpGet("Customer/{customerId}")]
        [HttpGet("ByCustomer/{customerId}")]
        public async Task<IActionResult> GetMemberShareAccount(int memberId, [FromRoute] int? customerId = null, [FromQuery] int? queryCustId = null)
        {
            ShareAccount? account = null;

            if (customerId.HasValue && customerId.Value > 0)
            {
                // Explicitly called via /Customer/{customerId} or /ByCustomer/{customerId}
                int targetCustId = customerId.Value;
                var mem = await _context.Members.AsNoTracking()
                    .FirstOrDefaultAsync(m => m.CustomerID == targetCustId && !m.IsDeleted);

                if (mem != null)
                {
                    account = await _context.ShareAccounts
                        .Include(s => s.Certificates)
                        .Include(s => s.Transactions)
                        .Where(s => s.MemberId == mem.MemberID)
                        .OrderByDescending(s => s.TotalShareCount > 0 || s.TotalShareAmount > 0m)
                        .ThenByDescending(s => s.ShareAccountId)
                        .FirstOrDefaultAsync();
                }

                if (account == null)
                {
                    account = await _context.ShareAccounts
                        .Include(s => s.Certificates)
                        .Include(s => s.Transactions)
                        .Where(s => s.CustomerID == targetCustId && (mem == null || s.MemberId == 0 || s.MemberId == mem.MemberID))
                        .OrderByDescending(s => s.TotalShareCount > 0 || s.TotalShareAmount > 0m)
                        .ThenByDescending(s => s.ShareAccountId)
                        .FirstOrDefaultAsync();
                }
            }
            else
            {
                // Called via /Member/{memberId} or /ByMember/{memberId} — resolve MemberID FIRST!
                var mem = await _context.Members.AsNoTracking()
                    .FirstOrDefaultAsync(m => m.MemberID == memberId && !m.IsDeleted);

                if (mem != null)
                {
                    int resolvedCustId = queryCustId ?? (mem.CustomerID ?? 0);
                    account = await _context.ShareAccounts
                        .Include(s => s.Certificates)
                        .Include(s => s.Transactions)
                        .Where(s => s.MemberId == mem.MemberID)
                        .OrderByDescending(s => s.TotalShareCount > 0 || s.TotalShareAmount > 0m)
                        .ThenByDescending(s => s.ShareAccountId)
                        .FirstOrDefaultAsync();

                    if (account == null && resolvedCustId > 0)
                    {
                        account = await _context.ShareAccounts
                            .Include(s => s.Certificates)
                            .Include(s => s.Transactions)
                            .Where(s => s.CustomerID == resolvedCustId && (s.MemberId == 0 || s.MemberId == mem.MemberID))
                            .OrderByDescending(s => s.TotalShareCount > 0 || s.TotalShareAmount > 0m)
                            .ThenByDescending(s => s.ShareAccountId)
                            .FirstOrDefaultAsync();
                    }
                }
                else
                {
                    // Fallback if no Member has MemberID == memberId (e.g. caller passed a CustomerID)
                    var cust = await _context.Customers.AsNoTracking().FirstOrDefaultAsync(c => c.CustomerID == memberId);
                    if (cust != null)
                    {
                        var memByCust = await _context.Members.AsNoTracking()
                            .FirstOrDefaultAsync(m => m.CustomerID == cust.CustomerID && !m.IsDeleted);
                        account = await _context.ShareAccounts
                            .Include(s => s.Certificates)
                            .Include(s => s.Transactions)
                            .Where(s => (memByCust != null && s.MemberId == memByCust.MemberID) || (s.CustomerID == cust.CustomerID && (memByCust == null || s.MemberId == 0 || s.MemberId == memByCust.MemberID)))
                            .OrderByDescending(s => s.TotalShareCount > 0 || s.TotalShareAmount > 0m)
                            .ThenByDescending(s => s.ShareAccountId)
                            .FirstOrDefaultAsync();
                    }
                }
            }

            if (account == null)
            {
                return NotFound("No share account found for this member.");
            }

            var sessionCutoffEnd = User.ResolveSessionCutoffEnd(Request);
            if (sessionCutoffEnd.HasValue && account.OpeningDate > sessionCutoffEnd.Value)
            {
                return NotFound("No share account found for this member.");
            }

            // 🌟 Permanent Auto-Sync & Self-Healing (only run when not viewing historical cutoff):
            // Preserves fractional share capital recorded in ShareTransactions (never downgrades TotalShareAmount to cert-only sum).
            if (!sessionCutoffEnd.HasValue &&
                ((account.Certificates != null && account.Certificates.Any()) ||
                 (account.Transactions != null && account.Transactions.Any())))
            {
                var (verifiedShareCount, verifiedShareAmount) = Helpers.ShareLedgerHelper.CalculateVerifiedShareTotals(
                    account.Certificates,
                    account.Transactions,
                    fallbackFaceValue: 100m);

                if (account.TotalShareCount != verifiedShareCount || account.TotalShareAmount != verifiedShareAmount)
                {
                    account.TotalShareCount = verifiedShareCount;
                    account.TotalShareAmount = verifiedShareAmount;
                    _context.Entry(account).State = EntityState.Modified;
                    await _context.SaveChangesAsync();
                }
            }

            var filteredCerts = (account.Certificates ?? Enumerable.Empty<ShareCertificate>())
                .Where(c => !sessionCutoffEnd.HasValue || c.IssueDate <= sessionCutoffEnd.Value)
                .ToList();
            var filteredTxns = (account.Transactions ?? Enumerable.Empty<ShareTransaction>())
                .Where(t => !sessionCutoffEnd.HasValue || t.TransactionDate <= sessionCutoffEnd.Value)
                .ToList();

            int effShareCount = account.TotalShareCount;
            decimal effShareAmount = account.TotalShareAmount;
            if (sessionCutoffEnd.HasValue && (filteredCerts.Any() || filteredTxns.Any()))
            {
                (effShareCount, effShareAmount) = Helpers.ShareLedgerHelper.CalculateVerifiedShareTotals(
                    filteredCerts,
                    filteredTxns,
                    fallbackFaceValue: 100m);
            }

            return Ok(new
            {
                account.ShareAccountId,
                account.MemberId,
                account.CustomerID,
                account.AccountNo,
                account.LegacyAccountNumber,
                TotalShareCount = effShareCount,
                TotalShareAmount = effShareAmount,
                account.OpeningDate,
                account.DividendPayableBalance,
                account.Status,
                Certificates = filteredCerts.Select(c => new
                {
                    c.CertificateId,
                    c.CertificateNo,
                    c.FromShareNo,
                    c.ToShareNo,
                    c.NumberOfShares,
                    c.FaceValue,
                    c.Status
                }).ToList(),
                Transactions = filteredTxns
                    .OrderByDescending(t => t.TransactionDate)
                    .ThenByDescending(t => t.TransactionId)
                    .Take(10)
                    .Select(t => new
                    {
                        t.TransactionId,
                        t.TransactionDate,
                        t.TransactionType,
                        t.NumberOfShares,
                        t.Amount,
                        t.Narration
                    }).ToList()
            });
        }

        // GET: api/ShareAccounts/Shareholders
        [HttpGet("Shareholders")]
        public async Task<IActionResult> GetShareholders([FromQuery] int? branchId)
        {
            var sessionCutoffEnd = User.ResolveSessionCutoffEnd(Request);
            var query = _context.ShareAccounts
                .AsNoTracking()
                .AsSplitQuery()
                .Include(s => s.Member)
                    .ThenInclude(m => m!.Customer)
                .Include(s => s.Customer)
                .Include(s => s.Certificates)
                .Include(s => s.Transactions)
                .Where(s => s.TotalShareCount > 0 || s.TotalShareAmount > 0m);

            if (sessionCutoffEnd.HasValue)
            {
                var cutoff = sessionCutoffEnd.Value;
                query = query.Where(s => s.OpeningDate <= cutoff);
            }

            if (branchId.HasValue && branchId.Value > 0)
            {
                query = query.Where(s => s.Member != null && s.Member.BranchID == branchId.Value);
            }

            var rawShareholders = await query
                .OrderBy(s => s.Member != null ? s.Member.MemberCode : "")
                .ToListAsync();

            var shareholders = rawShareholders
                .Select(s =>
                {
                    var visibleCerts = (s.Certificates ?? Enumerable.Empty<ShareCertificate>())
                        .Where(c => !sessionCutoffEnd.HasValue || c.IssueDate <= sessionCutoffEnd.Value)
                        .ToList();
                    var visibleTxns = (s.Transactions ?? Enumerable.Empty<ShareTransaction>())
                        .Where(t => !sessionCutoffEnd.HasValue || t.TransactionDate <= sessionCutoffEnd.Value)
                        .ToList();
                    int shareCnt = s.TotalShareCount;
                    decimal shareAmt = s.TotalShareAmount;
                    if (sessionCutoffEnd.HasValue && (visibleCerts.Any() || visibleTxns.Any()))
                    {
                        (shareCnt, shareAmt) = Helpers.ShareLedgerHelper.CalculateVerifiedShareTotals(
                            visibleCerts,
                            visibleTxns,
                            fallbackFaceValue: 100m);
                    }

                    return new
                    {
                        s.ShareAccountId,
                        s.AccountNo,
                        s.MemberId,
                        MemberCode = s.Member != null ? s.Member.MemberCode : "",
                        CIFNo = (s.Member != null && s.Member.Customer != null) ? s.Member.Customer.CIFNo : (s.Customer != null ? s.Customer.CIFNo : ""),
                        LegacyMemberNo = s.Member != null ? s.Member.LegacyMemberNo : "",
                        FirstName = (s.Member != null && s.Member.Customer != null) ? s.Member.Customer.FirstName : (s.Customer != null ? s.Customer.FirstName : ""),
                        MiddleName = (s.Member != null && s.Member.Customer != null) ? s.Member.Customer.MiddleName : (s.Customer != null ? s.Customer.MiddleName : ""),
                        LastName = (s.Member != null && s.Member.Customer != null) ? s.Member.Customer.LastName : (s.Customer != null ? s.Customer.LastName : ""),
                        FullName = (s.Member != null && s.Member.Customer != null)
                            ? $"{s.Member.Customer.FirstName} {s.Member.Customer.MiddleName} {s.Member.Customer.LastName}".Replace("  ", " ").Trim()
                            : (s.Customer != null ? $"{s.Customer.FirstName} {s.Customer.MiddleName} {s.Customer.LastName}".Replace("  ", " ").Trim() : ""),
                        MobileNo = (s.Member != null && s.Member.Customer != null) ? s.Member.Customer.MobileNo : (s.Customer != null ? s.Customer.MobileNo : ""),
                        Village = (s.Member != null && s.Member.Customer != null) ? s.Member.Customer.Village : (s.Customer != null ? s.Customer.Village : ""),
                        Address = (s.Member != null && s.Member.Customer != null) ? s.Member.Customer.Address : (s.Customer != null ? s.Customer.Address : ""),
                        TotalShareCount = shareCnt,
                        TotalShareAmount = shareAmt,
                        s.OpeningDate,
                        s.DividendPayableBalance,
                        s.Status,
                        LatestCertificateNo = visibleCerts.Any()
                            ? visibleCerts.OrderByDescending(c => c.CertificateId).Select(c => c.CertificateNo).FirstOrDefault()
                            : ""
                    };
                })
                .Where(x => x.TotalShareCount > 0 || x.TotalShareAmount > 0m)
                .ToList();

            return Ok(shareholders);
        }

        public class AllotmentRequest
        {
            public int? CustomerId { get; set; }
            public int MemberId { get; set; }
            public string? LegacyMemberNo { get; set; }
            public int NumberOfShares { get; set; }
            public decimal? FaceValue { get; set; }
            public decimal? AdmissionFee { get; set; } = 0;
            public decimal? BuildingFund { get; set; } = 0;
            public int BranchId { get; set; } = 1;
            public DateTime? TransactionDate { get; set; }
            public string Narration { get; set; } = "Share Allotment";
            public string PaymentMode { get; set; } = "Cash"; // "Cash", "Transfer", "Bank", "LedgerTransfer"
            public int? SavingAccountId { get; set; }
            public int? BankLedgerId { get; set; }
            public int? SourceLedgerId { get; set; }
            public int? CashLedgerId { get; set; }
            public string? ChequeNo { get; set; }
            public int? ShareSchemeId { get; set; }
            public long? FromShareNo { get; set; }
            public long? ToShareNo { get; set; }
            public string? CertificateNo { get; set; }
            public string? LegacyAccountNumber { get; set; }
            public string? AccountNo { get; set; }
        }

        // POST: api/ShareAccounts/Allot
        [HttpPost("Allot")]
        public async Task<IActionResult> AllotShares([FromBody] AllotmentRequest request)
        {
            if (request.NumberOfShares <= 0) return BadRequest("Number of shares must be greater than zero.");

            decimal faceValue = request.FaceValue.HasValue && request.FaceValue.Value > 0
                ? request.FaceValue.Value
                : await Helpers.ShareLedgerHelper.GetEffectiveShareFaceValueAsync(_context, request.ShareSchemeId);
            decimal shareCapitalAmount = request.NumberOfShares * faceValue;
            decimal admissionFee = request.AdmissionFee.HasValue && request.AdmissionFee.Value > 0 ? request.AdmissionFee.Value : 0;
            decimal buildingFund = request.BuildingFund.HasValue && request.BuildingFund.Value > 0 ? request.BuildingFund.Value : 0;
            decimal totalAmount = shareCapitalAmount + admissionFee + buildingFund;

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                // Smart Multi-Key Resolution: Safely disambiguate MemberID vs CustomerID (MemberID first!)
                var (member, cust, resolveErr) = await ResolveMemberAndCustomerAsync(request.MemberId, request.CustomerId);
                if (!string.IsNullOrEmpty(resolveErr))
                {
                    return BadRequest(resolveErr);
                }

                // If customer exists but does not have a Member record yet, enroll as Member
                if (member == null && cust != null)
                {
                    member = new Member
                    {
                        BranchID = cust.BranchID,
                        CustomerID = cust.CustomerID,
                        Customer = cust,
                        LegacyMemberNo = !string.IsNullOrWhiteSpace(request.LegacyMemberNo) ? request.LegacyMemberNo.Trim() : null,
                        JoiningDate = request.TransactionDate ?? DateTime.Today,
                        MembershipType = "Regular",
                        Status = "Active",
                        CreatedBy = 1,
                        CreatedOn = DateTime.UtcNow
                    };
                    _context.Members.Add(member);
                    await _context.SaveChangesAsync();
                }

                if (member == null) return NotFound("सभासद / ग्राहक माहिती सापडली नाही (Member/Customer not found).");
                request.MemberId = member.MemberID;
                int customerId = cust?.CustomerID ?? (member.CustomerID ?? 0);

                int allotBranchId = member.BranchID > 0 ? member.BranchID : (request.BranchId > 0 ? request.BranchId : 1);
                DateTime allotDate = request.TransactionDate ?? DateTime.Today;
                string? allotGuardErr = await Helpers.TransactionDateGuardHelper.ValidateOpenBranchDateAsync(
                    _context,
                    allotBranchId,
                    allotDate,
                    "शेअर्स वाटप");
                if (allotGuardErr != null)
                {
                    await transaction.RollbackAsync();
                    return BadRequest(allotGuardErr);
                }

                // Update Old ID (LegacyMemberNo) if entered by user
                if (!string.IsNullOrWhiteSpace(request.LegacyMemberNo))
                {
                    member.LegacyMemberNo = request.LegacyMemberNo.Trim();
                    _context.Entry(member).State = EntityState.Modified;
                }

                // Assign official Member Code (MEM0001 format) upon Share Allotment if missing
                if (string.IsNullOrWhiteSpace(member.MemberCode) || member.MemberCode.StartsWith("TEMP", StringComparison.OrdinalIgnoreCase))
                {
                    member.MemberCode = await GenerateNextMemberCodeAsync(member.LegacyMemberNo ?? request.LegacyMemberNo);
                    member.MembershipType = "Regular";
                    _context.Entry(member).State = EntityState.Modified;
                }

                // 1. Get or Create ShareAccount (Match by MemberID first to prevent CustomerID collision)
                var account = await _context.ShareAccounts
                    .FirstOrDefaultAsync(s => s.MemberId == member.MemberID);
                if (account == null && customerId > 0)
                {
                    account = await _context.ShareAccounts
                        .FirstOrDefaultAsync(s => s.CustomerID == customerId && (s.MemberId == 0 || s.MemberId == member.MemberID));
                }

                if (account == null)
                {
                    string finalAccNo = !string.IsNullOrWhiteSpace(request.AccountNo)
                        ? request.AccountNo.Trim()
                        : await ShareCleanupHelper.GenerateUniqueShareAccountNoAsync(_context, member.MemberCode, member.MemberID);

                    account = new ShareAccount
                    {
                        MemberId = member.MemberID,
                        CustomerID = customerId,
                        AccountNo = finalAccNo,
                        LegacyAccountNumber = !string.IsNullOrWhiteSpace(request.LegacyAccountNumber) ? request.LegacyAccountNumber.Trim() : null,
                        TotalShareCount = 0,
                        TotalShareAmount = 0
                    };
                    _context.ShareAccounts.Add(account);
                    await _context.SaveChangesAsync(); // Save to get ShareAccountId
                }
                else
                {
                    if (account.MemberId != member.MemberID)
                    {
                        account.MemberId = member.MemberID;
                    }
                    if (customerId > 0 && account.CustomerID != customerId)
                    {
                        account.CustomerID = customerId;
                    }
                    if (!string.IsNullOrWhiteSpace(request.LegacyAccountNumber))
                    {
                        account.LegacyAccountNumber = request.LegacyAccountNumber.Trim();
                    }
                    if (!string.IsNullOrWhiteSpace(request.AccountNo) && account.AccountNo != request.AccountNo.Trim())
                    {
                        account.AccountNo = request.AccountNo.Trim();
                    }
                    _context.ShareAccounts.Update(account);
                }

                // 2. Determine Share Range
                int maxShareNo = await _context.ShareCertificates.MaxAsync(c => (int?)c.ToShareNo) ?? 0;
                long startShareNo = (request.FromShareNo.HasValue && request.FromShareNo.Value > 0)
                    ? request.FromShareNo.Value
                    : (maxShareNo + 1);
                long endShareNo = (request.ToShareNo.HasValue && request.ToShareNo.Value >= startShareNo)
                    ? request.ToShareNo.Value
                    : (startShareNo + request.NumberOfShares - 1);

                int certCount = await _context.ShareCertificates.CountAsync() + 1;
                string certNo = !string.IsNullOrWhiteSpace(request.CertificateNo)
                    ? request.CertificateNo.Trim()
                    : $"CERT-{DateTime.Today.Year}-{certCount:D5}";

                DateTime txnDate = request.TransactionDate?.Date ?? DateTime.Today;
                int targetBranch = (member.BranchID > 0) ? member.BranchID : request.BranchId;
                if (targetBranch == 0) targetBranch = 1;
                var (actionUserId, _, _) = GetCurrentUserContext();

                // 3. Create ShareCertificate
                var certificate = new ShareCertificate
                {
                    ShareAccountId = account.ShareAccountId,
                    CustomerID = customerId,
                    CertificateNo = certNo,
                    IssueDate = txnDate,
                    FromShareNo = startShareNo,
                    ToShareNo = endShareNo,
                    NumberOfShares = request.NumberOfShares,
                    FaceValue = faceValue,
                    Status = "PendingApproval", // 🌟 CBS Maker-Checker: Becomes Active on Voucher Passing!
                    CreatedBy = actionUserId,
                    CreatedDate = DateTime.Now
                };
                _context.ShareCertificates.Add(certificate);

                // 4. Create Voucher (Resolved dynamically via ShareSchemeMaster & ShareLedgerHelper)
                var shareCapitalLedger = await Helpers.ShareLedgerHelper.GetShareCapitalLedgerAsync(_context, request.ShareSchemeId);

                // Process Payment Mode (Cash, Transfer, Bank)
                SavingAccountMaster? savingAccount = null;
                if (request.PaymentMode == "Transfer")
                {
                    if (!request.SavingAccountId.HasValue)
                    {
                        return BadRequest("हस्तांतरणासाठी सभासदाचे बचत खाते निवडणे आवश्यक आहे.");
                    }

                    savingAccount = await _context.SavingAccountMasters.FindAsync(request.SavingAccountId.Value);
                    if (savingAccount == null || savingAccount.CustomerID != customerId)
                    {
                        return BadRequest("निवडलेले बचत खाते अमान्य किंवा या सभासदाचे नाही.");
                    }

                    if (savingAccount.Status == "Closed" || savingAccount.Status == "Frozen" || savingAccount.Status == "Dormant")
                    {
                        return BadRequest($"बचत खाते {savingAccount.Status} (फ्रीझ/सुप्त) असल्याने यातून हस्तांतरण करता येणार नाही.");
                    }

                    var (availableBalance, effectiveMinBal) = await Helpers.SavingLedgerHelper.ResolveAvailableBalanceAsync(_context, savingAccount);
                    if (availableBalance < totalAmount)
                    {
                        return BadRequest($"बचत खात्यामध्ये अपुरी शिल्लक आहे. (किमान शिल्लक ₹{effectiveMinBal:N2} वगळता उपलब्ध शिल्लक: ₹{availableBalance:N2}, आवश्यक रक्कम: ₹{totalAmount:N2})");
                    }

                    // Deduct from saving account
                    savingAccount.CurrentBalance -= totalAmount;
                    _context.Entry(savingAccount).State = EntityState.Modified;

                    // Create SavingTransaction Withdrawal
                    var savingTxn = new SavingTransaction
                    {
                        SavingAccountID = savingAccount.SavingAccountID,
                        CustomerID = customerId,
                        BranchID = savingAccount.BranchID,
                        TransactionDate = txnDate,
                        TransactionType = "Withdrawal",
                        PaymentMode = "Transfer",
                        Amount = totalAmount,
                        BalanceAfterTxn = savingAccount.CurrentBalance,
                        Narration = $"शेअर खरेदी (Share Purchase) - Cert: {certNo}",
                        CreatedBy = actionUserId,
                        CreatedOn = DateTime.Now
                    };
                    _context.SavingTransactions.Add(savingTxn);
                }

                // 4. Determine Debit Ledger for Voucher
                int debitLedgerId;
                if (request.PaymentMode == "Transfer" && savingAccount != null)
                {
                    debitLedgerId = await Helpers.SavingLedgerHelper.ResolveSavingLiabilityLedgerIdAsync(_context, savingAccount);
                }
                else if (Helpers.BankLedgerHelper.IsBankPaymentMode(request.PaymentMode))
                {
                    var bankCheck = await Helpers.BankLedgerHelper.ValidateBankLedgerAsync(_context, request.BankLedgerId);
                    if (!bankCheck.IsValid)
                    {
                        await transaction.RollbackAsync();
                        return BadRequest(new { message = bankCheck.ErrorMessage });
                    }
                    debitLedgerId = bankCheck.LedgerId;
                }
                else if ((request.PaymentMode == "LedgerTransfer" || request.PaymentMode == "Cash") && request.SourceLedgerId.HasValue && request.SourceLedgerId.Value > 0)
                {
                    debitLedgerId = request.SourceLedgerId.Value;
                }
                else if (request.CashLedgerId.HasValue && request.CashLedgerId.Value > 0)
                {
                    debitLedgerId = request.CashLedgerId.Value;
                }
                else
                {
                    debitLedgerId = await Helpers.CashLedgerHelper.GetCashLedgerIdAsync(_context, targetBranch, "SHARE");
                }

                var voucherDate = txnDate;
                // VoucherNo sequence generated via VoucherNumberHelper

                // Day-wise and branch-wise ScrollNo
                int maxScroll = await _context.Vouchers
                    .Where(v => v.BranchID == targetBranch && v.VoucherDate.Date == txnDate.Date && v.ScrollNo != null)
                    .Select(v => (int?)v.ScrollNo)
                    .MaxAsync() ?? 0;

                // Build dynamic multi-split voucher details (Share Capital + Entrance Fee + Building Fund)
                var voucherDetailsList = new List<VoucherDetail>
                {
                    new VoucherDetail
                    {
                        LedgerID = debitLedgerId,
                        DrCr = "Dr",
                        Amount = totalAmount,
                        MemberID = member.MemberID,
                        CustomerID = customerId
                    },
                    new VoucherDetail
                    {
                        LedgerID = shareCapitalLedger.LedgerID,
                        DrCr = "Cr",
                        Amount = shareCapitalAmount,
                        MemberID = member.MemberID,
                        CustomerID = customerId
                    }
                };

                if (admissionFee > 0)
                {
                    var entranceFeeLedger = await Helpers.ShareLedgerHelper.GetEntranceFeeLedgerAsync(_context, request.ShareSchemeId);
                    voucherDetailsList.Add(new VoucherDetail
                    {
                        LedgerID = entranceFeeLedger.LedgerID,
                        DrCr = "Cr",
                        Amount = admissionFee,
                        MemberID = member.MemberID,
                        CustomerID = customerId
                    });
                }

                if (buildingFund > 0)
                {
                    var buildingFundLedger = await Helpers.ShareLedgerHelper.GetBuildingFundLedgerAsync(_context, request.ShareSchemeId);
                    voucherDetailsList.Add(new VoucherDetail
                    {
                        LedgerID = buildingFundLedger.LedgerID,
                        DrCr = "Cr",
                        Amount = buildingFund,
                        MemberID = member.MemberID,
                        CustomerID = customerId
                    });
                }

                var voucher = new Voucher
                {
                    BranchID = targetBranch,
                    VoucherNo = await Helpers.VoucherNumberHelper.NextVoucherNoAsync(_context, $"VCH-SHR-{voucherDate:yyyyMMdd}-", 4),
                    ScrollNo = null, // 🌟 CBS Maker-Checker: Scroll is only assigned upon Checker passing!
                    VoucherDate = voucherDate,
                    VoucherType = (request.PaymentMode == "Transfer" || request.PaymentMode == "LedgerTransfer") ? "Journal" : "Receipt",
                    TotalAmount = totalAmount,
                    Narration = $"Share Allotment ({request.PaymentMode}) for {(member.Customer != null ? $"{member.Customer.FirstName} {member.Customer.LastName}".Trim() : "")}. Cert: {certNo}. {request.Narration}{(string.IsNullOrWhiteSpace(request.ChequeNo) ? "" : $" [Ref: {request.ChequeNo.Trim()}]")}",
                    Status = "Pending", // 🌟 CBS Maker-Checker: Pending Voucher Passing Queue
                    CreatedBy = actionUserId,
                    ApprovedBy = null,
                    ApprovedOn = null,
                    VoucherDetails = voucherDetailsList.Select(d =>
                    {
                        d.MemberID = null;
                        bool isTransferSavingDr = request.PaymentMode == "Transfer" && savingAccount != null && d.DrCr == "Dr";
                        d.CustomerID = d.LedgerID == shareCapitalLedger.LedgerID ? customerId : (isTransferSavingDr ? savingAccount!.CustomerID : null);
                        return d;
                    }).ToList()
                };
                _context.Vouchers.Add(voucher);
                await _context.SaveChangesAsync(); // Get VoucherId
                foreach (var st in _context.SavingTransactions.Local.Where(x => string.IsNullOrEmpty(x.VoucherNo)))
                {
                    st.VoucherNo = voucher.VoucherNo;
                }

                // 5. Create ShareTransaction
                var shareTxn = new ShareTransaction
                {
                    ShareAccountId = account.ShareAccountId,
                    CustomerID = customerId,
                    TransactionDate = txnDate,
                    TransactionType = "Allotment",
                    NumberOfShares = request.NumberOfShares,
                    Amount = shareCapitalAmount,
                    Narration = request.Narration,
                    VoucherId = voucher.VoucherID
                };
                _context.ShareTransactions.Add(shareTxn);

                // 6. Update ShareAccount Totals
                account.TotalShareCount += request.NumberOfShares;
                account.TotalShareAmount += shareCapitalAmount;

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                return Ok(new
                {
                    message = "भाग वाटप अर्ज जतन झाला! व्हाउचर व्यवस्थापक मंजुरीसाठी पाठवले आहे.",
                    certificateNo = certNo,
                    accountNo = account.AccountNo,
                    voucherNo = voucher.VoucherNo,
                    voucherId = voucher.VoucherID,
                    status = "Pending",
                    amount = totalAmount,
                    sharesCount = request.NumberOfShares,
                    branchId = targetBranch
                });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, $"Internal server error: {ex.Message}");
            }
        }

        public class WithdrawalRequest
        {
            public int? CustomerId { get; set; }
            public int MemberId { get; set; }
            public int NumberOfShares { get; set; }
            public decimal? FaceValue { get; set; }
            public int BranchId { get; set; } = 1;
            public DateTime? WithdrawalDate { get; set; }
            public string Narration { get; set; } = "Share Withdrawal";
            public string PaymentMode { get; set; } = "Cash"; // "Cash", "Transfer", "Bank", "LedgerTransfer"
            public int? SavingAccountId { get; set; }
            public int? BankLedgerId { get; set; }
            public int? SourceLedgerId { get; set; }
            public int? CashLedgerId { get; set; }
            public string? ChequeNo { get; set; }
        }

        // POST: api/ShareAccounts/Withdraw
        [HttpPost("Withdraw")]
        public async Task<IActionResult> WithdrawShares([FromBody] WithdrawalRequest request)
        {
            if (request.NumberOfShares <= 0) return BadRequest("Number of shares must be greater than zero.");

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var (member, cust, resolveErr) = await ResolveMemberAndCustomerAsync(request.MemberId, request.CustomerId);
                if (!string.IsNullOrEmpty(resolveErr))
                {
                    return BadRequest(resolveErr);
                }

                if (member == null) return NotFound("सभासद / ग्राहक माहिती सापडली नाही (Member/Customer not found).");
                int customerId = cust?.CustomerID ?? (member.CustomerID ?? 0);

                var account = await _context.ShareAccounts
                    .Include(s => s.Certificates)
                    .Include(s => s.Transactions)
                    .FirstOrDefaultAsync(s => s.MemberId == member.MemberID);
                if (account == null && customerId > 0)
                {
                    account = await _context.ShareAccounts
                        .Include(s => s.Certificates)
                        .Include(s => s.Transactions)
                        .FirstOrDefaultAsync(s => s.CustomerID == customerId && (s.MemberId == 0 || s.MemberId == member.MemberID));
                }

                if (account == null) return NotFound("Share account not found for this member.");

                decimal defaultSchemeFaceVal = await Helpers.ShareLedgerHelper.GetEffectiveShareFaceValueAsync(
                    _context, memberType: member.MembershipType, shareAccountId: account.ShareAccountId);
                decimal faceValue = request.FaceValue.HasValue && request.FaceValue.Value > 0
                    ? request.FaceValue.Value
                    : defaultSchemeFaceVal;
                decimal totalAmount = Math.Round(request.NumberOfShares * faceValue, 2, MidpointRounding.AwayFromZero);

                // 🌟 Permanent Auto-Sync & Self-Healing before withdrawal validation (preserves fractional share capital):
                if ((account.Certificates != null && account.Certificates.Any()) ||
                    (account.Transactions != null && account.Transactions.Any()))
                {
                    var (verifiedShareCount, verifiedShareAmount) = Helpers.ShareLedgerHelper.CalculateVerifiedShareTotals(
                        account.Certificates,
                        account.Transactions,
                        fallbackFaceValue: defaultSchemeFaceVal);

                    if (account.TotalShareCount != verifiedShareCount || account.TotalShareAmount != verifiedShareAmount)
                    {
                        account.TotalShareCount = verifiedShareCount;
                        account.TotalShareAmount = verifiedShareAmount;
                        _context.Entry(account).State = EntityState.Modified;
                        await _context.SaveChangesAsync();
                    }
                }

                if (account.TotalShareCount < request.NumberOfShares)
                {
                    return BadRequest($"Insufficient shares. Available: {account.TotalShareCount}");
                }

                // Create Voucher (Resolved dynamically via ShareSchemeMaster & ShareLedgerHelper)
                var shareCapitalLedger = await Helpers.ShareLedgerHelper.GetShareCapitalLedgerAsync(_context);

                int targetBranch = (member.BranchID > 0) ? member.BranchID : request.BranchId;
                if (targetBranch == 0) targetBranch = 1;

                DateTime withdrawDate = request.WithdrawalDate ?? DateTime.Today;
                string? withdrawGuardErr = await Helpers.TransactionDateGuardHelper.ValidateOpenBranchDateAsync(
                    _context,
                    targetBranch,
                    withdrawDate,
                    "शेअर्स परतावा / विड्रॉल");
                if (withdrawGuardErr != null)
                {
                    await transaction.RollbackAsync();
                    return BadRequest(withdrawGuardErr);
                }

                // Process Payment Mode (Cash, Transfer, Bank)
                SavingAccountMaster? savingAccount = null;
                if (request.PaymentMode == "Transfer")
                {
                    if (!request.SavingAccountId.HasValue)
                    {
                        return BadRequest("हस्तांतरणासाठी सभासदाचे बचत खाते निवडणे आवश्यक आहे.");
                    }

                    savingAccount = await _context.SavingAccountMasters.FindAsync(request.SavingAccountId.Value);
                    if (savingAccount == null || (savingAccount.CustomerID != customerId))
                    {
                        return BadRequest("निवडलेले बचत खाते अमान्य किंवा या सभासदाचे नाही.");
                    }

                    if (savingAccount.Status == "Closed" || savingAccount.Status == "Frozen")
                    {
                        return BadRequest($"बचत खाते {savingAccount.Status} असल्याने यावर रक्कम जमा करता येणार नाही.");
                    }

                    // Deposit refund amount into saving account
                    savingAccount.CurrentBalance += totalAmount;
                    _context.Entry(savingAccount).State = EntityState.Modified;

                    // Create SavingTransaction Deposit
                    var (userId, _, _) = GetCurrentUserContext();
                    DateTime effDate = request.WithdrawalDate?.Date ?? DateTime.Today;
                    var savingTxn = new SavingTransaction
                    {
                        SavingAccountID = savingAccount.SavingAccountID,
                        CustomerID = savingAccount.CustomerID,
                        BranchID = targetBranch,
                        TransactionDate = effDate,
                        TransactionType = "Deposit",
                        PaymentMode = "Transfer",
                        Amount = totalAmount,
                        BalanceAfterTxn = savingAccount.CurrentBalance,
                        Narration = $"शेअर परतावा जमा (Share Refund Transfer)",
                        CreatedBy = userId,
                        CreatedOn = DateTime.Now
                    };
                    _context.SavingTransactions.Add(savingTxn);
                }

                // Determine Credit Ledger for Voucher
                int creditLedgerId;
                if (request.PaymentMode == "Transfer" && savingAccount != null)
                {
                    creditLedgerId = await Helpers.SavingLedgerHelper.ResolveSavingLiabilityLedgerIdAsync(_context, savingAccount);
                }
                else if (Helpers.BankLedgerHelper.IsBankPaymentMode(request.PaymentMode))
                {
                    var bankCheck = await Helpers.BankLedgerHelper.ValidateBankLedgerAsync(_context, request.BankLedgerId);
                    if (!bankCheck.IsValid)
                    {
                        await transaction.RollbackAsync();
                        return BadRequest(new { message = bankCheck.ErrorMessage });
                    }
                    creditLedgerId = bankCheck.LedgerId;
                }
                else if ((request.PaymentMode == "LedgerTransfer" || request.PaymentMode == "Cash") && request.SourceLedgerId.HasValue && request.SourceLedgerId.Value > 0)
                {
                    creditLedgerId = request.SourceLedgerId.Value;
                }
                else if (request.CashLedgerId.HasValue && request.CashLedgerId.Value > 0)
                {
                    creditLedgerId = request.CashLedgerId.Value;
                }
                else
                {
                    creditLedgerId = await Helpers.CashLedgerHelper.GetCashLedgerIdAsync(_context, targetBranch, "SHARE");
                }

                DateTime effWdDate = request.WithdrawalDate?.Date ?? DateTime.Today;
                var voucherDate = effWdDate;
                // VoucherNo sequence generated via VoucherNumberHelper

                int maxScroll = await _context.Vouchers
                    .Where(v => v.BranchID == targetBranch && v.VoucherDate.Date == voucherDate.Date && v.ScrollNo != null)
                    .Select(v => (int?)v.ScrollNo)
                    .MaxAsync() ?? 0;

                var (actionUserId, _, _) = GetCurrentUserContext();
                var voucher = new Voucher
                {
                    BranchID = targetBranch,
                    VoucherNo = await Helpers.VoucherNumberHelper.NextVoucherNoAsync(_context, $"VCH-SHR-WD-{voucherDate:yyyyMMdd}-", 4),
                    ScrollNo = null, // 🌟 CBS Maker-Checker: Scroll is only assigned upon Checker passing!
                    VoucherDate = voucherDate,
                    VoucherType = (request.PaymentMode == "Transfer" || request.PaymentMode == "LedgerTransfer") ? "Journal" : "Payment",
                    TotalAmount = totalAmount,
                    Narration = $"Share Withdrawal ({request.PaymentMode}) for {(member.Customer != null ? $"{member.Customer.FirstName} {member.Customer.LastName}".Trim() : "")}. {request.Narration}{(string.IsNullOrWhiteSpace(request.ChequeNo) ? "" : $" [Ref: {request.ChequeNo.Trim()}]")}",
                    Status = "Pending", // 🌟 CBS Maker-Checker: Pending Passing
                    CreatedBy = actionUserId,
                    ApprovedBy = null,
                    ApprovedOn = null,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        // Share Capital decreases -> Debit
                        new VoucherDetail
                        {
                            LedgerID = shareCapitalLedger.LedgerID,
                            DrCr = "Dr",
                            Amount = totalAmount,
                            MemberID = member.MemberID,
                            CustomerID = customerId
                        },
                        // Cash / Saving / Bank -> Credit
                        new VoucherDetail
                        {
                            LedgerID = creditLedgerId,
                            DrCr = "Cr",
                            Amount = totalAmount,
                            MemberID = member.MemberID,
                            CustomerID = customerId
                        }
                    }
                };
                _context.Vouchers.Add(voucher);
                await _context.SaveChangesAsync();

                // Create Transaction
                var shareTxn = new ShareTransaction
                {
                    ShareAccountId = account.ShareAccountId,
                    CustomerID = customerId,
                    TransactionDate = effWdDate,
                    TransactionType = "Withdrawal",
                    NumberOfShares = request.NumberOfShares,
                    Amount = totalAmount, // or -totalAmount depending on convention
                    Narration = request.Narration,
                    VoucherId = voucher.VoucherID
                };
                _context.ShareTransactions.Add(shareTxn);

                // Update Account Totals
                account.TotalShareCount -= request.NumberOfShares;
                account.TotalShareAmount -= totalAmount;

                foreach (var st in _context.SavingTransactions.Local.Where(x => string.IsNullOrEmpty(x.VoucherNo)))
                {
                    st.VoucherNo = voucher.VoucherNo;
                }
                foreach (var vd in voucher.VoucherDetails)
                {
                    vd.MemberID = null;
                    if (vd.LedgerID != shareCapitalLedger.LedgerID)
                    {
                        vd.CustomerID = (request.PaymentMode == "Transfer" && savingAccount != null) ? savingAccount.CustomerID : null;
                    }
                }
                // 🌟 Handle Certificates (FIFO Deduction & Surrender):
                int remainingToDeduct = request.NumberOfShares;
                var activeCerts = (account.Certificates ?? new List<ShareCertificate>())
                    .Where(c => c.Status != "Cancelled" && c.Status != "Surrendered")
                    .OrderBy(c => c.CertificateId)
                    .ToList();

                foreach (var cert in activeCerts)
                {
                    if (remainingToDeduct <= 0) break;

                    if (cert.NumberOfShares <= remainingToDeduct)
                    {
                        remainingToDeduct -= cert.NumberOfShares;
                        cert.Status = "Surrendered";
                        _context.Entry(cert).State = EntityState.Modified;
                    }
                    else
                    {
                        cert.NumberOfShares -= remainingToDeduct;
                        remainingToDeduct = 0;
                        _context.Entry(cert).State = EntityState.Modified;
                    }
                }

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                return Ok(new
                {
                    message = "Shares successfully withdrawn.",
                    accountNo = account.AccountNo,
                    voucherNo = voucher.VoucherNo
                });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, $"Internal server error: {ex.Message}");
            }
        }

        public class ShareOpeningBalanceDto
        {
            public int ShareAccountId { get; set; }
            public int CertificateId { get; set; }
            public int MemberId { get; set; }
            public int CustomerId { get; set; }
            public string AccountNo { get; set; } = string.Empty;
            public string MemberNo { get; set; } = string.Empty;
            public string? LegacyMemberNo { get; set; }
            public string MemberName { get; set; } = string.Empty;
            public string CIFNo { get; set; } = string.Empty;
            public DateTime OpeningDate { get; set; }
            public int ShareQuantity { get; set; }
            public decimal FaceValue { get; set; }
            public decimal ShareAmount { get; set; }
            public decimal DividendPayable { get; set; }
            public string? CertificateNo { get; set; }
            public long FromShareNo { get; set; }
            public long ToShareNo { get; set; }
        }

        // GET: api/ShareAccounts/OpeningBalance
        [HttpGet("OpeningBalance")]
        public async Task<IActionResult> GetOpeningBalances()
        {
            try
            {
                // Self-heal any leftover 0-share ShareAccounts or 0-share orphan Member rows left by older deletes
                bool hasOrphans = await _context.ShareAccounts.AnyAsync(sa => sa.TotalShareCount <= 0 && sa.TotalShareAmount <= 0m && !_context.ShareTransactions.Any(t => t.ShareAccountId == sa.ShareAccountId))
                    || await _context.Members.AnyAsync(m => !_context.ShareAccounts.Any(sa => sa.MemberId == m.MemberID && (sa.TotalShareCount > 0 || sa.TotalShareAmount > 0m)));
                if (hasOrphans)
                {
                    int cleaned = await ShareCleanupHelper.PurgeAllOrphanZeroShareRecordsAsync(_context);
                    if (cleaned > 0)
                    {
                        InvalidateCustomerAndShareCache();
                    }
                }

                var accounts = await _context.ShareAccounts
                    .AsNoTracking()
                    .AsSplitQuery()
                    .Include(s => s.Member)
                        .ThenInclude(m => m!.Customer)
                    .Include(s => s.Customer)
                    .Include(s => s.Certificates)
                    .Include(s => s.Transactions)
                    .Where(s => s.TotalShareCount > 0
                             || s.TotalShareAmount > 0m
                             || s.Transactions!.Any(t => t.TransactionType == "OpeningBalance")
                             || s.Certificates!.Any(c => c.Status == "OpeningBalance"))
                    .ToListAsync();

                if (User?.Identity?.IsAuthenticated == true && !User.IsHeadOfficeAdmin())
                {
                    int callerBranchId = User.GetOperatingBranchId();
                    accounts = accounts
                        .Where(s =>
                        {
                            int accBranch = (s.Member != null && s.Member.BranchID > 0)
                                ? s.Member.BranchID
                                : (s.Customer?.BranchID ?? s.Member?.Customer?.BranchID ?? 0);
                            return accBranch == callerBranchId;
                        })
                        .ToList();
                }

                DateTime initialCutoffDay = await Helpers.ShareOpeningQueryHelper.GetInitialCutoffDateAsync(_context);
                var defaultSchemeFaceVal = await Helpers.ShareLedgerHelper.GetEffectiveShareFaceValueAsync(_context);
                var balances = new List<ShareOpeningBalanceDto>();

                foreach (var s in accounts)
                {
                    string memberNo = !string.IsNullOrWhiteSpace(s.Member?.MemberCode)
                        ? s.Member.MemberCode.Trim()
                        : $"MEM{s.MemberId:D4}";

                    int resolvedCustId = s.CustomerID > 0 ? s.CustomerID : (s.Member?.CustomerID ?? 0);
                    var cust = s.Member?.Customer ?? s.Customer;
                    string memberName = $"{cust?.FirstName} {cust?.MiddleName} {cust?.LastName}".Replace("  ", " ").Trim();
                    string cifNo = cust?.CIFNo ?? "";
                    decimal openingDivVal = s.OpeningDividendPayable ?? s.DividendPayableBalance;

                    // Strictly select ONLY OpeningBalance certificates (NEVER leak post-cutoff Active allotments/loan deductions!)
                    var opCerts = s.Certificates?
                        .Where(c => string.Equals(c.Status, "OpeningBalance", StringComparison.OrdinalIgnoreCase))
                        .OrderBy(c => c.CertificateId)
                        .ToList() ?? new List<ShareCertificate>();

                    // Legacy fallback: certificates with empty/Active status ONLY if issued on or before initial cutoff AND not tied to post-opening transactions
                    if (!opCerts.Any() && s.Certificates != null)
                    {
                        var postTxnDates = s.Transactions?
                            .Where(t => !string.Equals(t.TransactionType, "OpeningBalance", StringComparison.OrdinalIgnoreCase) && t.TransactionDate.Date > initialCutoffDay)
                            .Select(t => t.TransactionDate.Date)
                            .ToHashSet() ?? new HashSet<DateTime>();

                        opCerts = s.Certificates
                            .Where(c => (string.IsNullOrEmpty(c.Status) || string.Equals(c.Status, "Active", StringComparison.OrdinalIgnoreCase))
                                     && c.IssueDate != DateTime.MinValue
                                     && c.IssueDate.Year > 1900
                                     && c.IssueDate.Date <= initialCutoffDay
                                     && !postTxnDates.Contains(c.IssueDate.Date))
                            .OrderBy(c => c.CertificateId)
                            .ToList();
                    }

                    // If account has opening certificates, list EACH opening certificate so user can see, edit, and delete individual OB entries.
                    // Guard: If a post-cutoff partial Share Withdrawal mutated the OpeningBalance cert's NumberOfShares downward
                    // (e.g. 2325 -> 500), restore the authoritative 31/03 OpeningBalance ShareTransaction count/amount for display!
                    var opTxnsForDisplay = s.Transactions?
                        .Where(t => string.Equals(t.TransactionType, "OpeningBalance", StringComparison.OrdinalIgnoreCase))
                        .OrderBy(t => t.TransactionId)
                        .ToList() ?? new List<ShareTransaction>();
                    decimal opCertsSumAmt = opCerts.Sum(c => c.NumberOfShares * (c.FaceValue > 0 ? c.FaceValue : defaultSchemeFaceVal));
                    decimal opTxnsSumAmt = opTxnsForDisplay.Sum(t => t.Amount);
                    int opTxnsSumShares = opTxnsForDisplay.Sum(t => t.NumberOfShares);
                    bool certReducedByPostWithdrawal = opCerts.Count == 1 && opTxnsForDisplay.Count > 0 && opTxnsSumAmt > opCertsSumAmt + 0.01m;

                    if (opCerts.Any())
                    {
                        for (int i = 0; i < opCerts.Count; i++)
                        {
                            var cert = opCerts[i];
                            decimal faceValue = cert.FaceValue > 0 ? cert.FaceValue : defaultSchemeFaceVal;
                            int shareQuantity = certReducedByPostWithdrawal ? opTxnsSumShares : cert.NumberOfShares;
                            decimal shareAmount = certReducedByPostWithdrawal ? opTxnsSumAmt : (shareQuantity * faceValue);
                            DateTime openingDate = cert.IssueDate != DateTime.MinValue && cert.IssueDate.Year > 1900
                                ? cert.IssueDate
                                : (opTxnsForDisplay.FirstOrDefault()?.TransactionDate ?? s.OpeningDate);

                            // Attach opening dividend payable to the primary entry of the account
                            decimal divPayable = (i == 0) ? openingDivVal : 0;

                            balances.Add(new ShareOpeningBalanceDto
                            {
                                ShareAccountId = s.ShareAccountId,
                                CertificateId = cert.CertificateId,
                                MemberId = s.MemberId,
                                CustomerId = resolvedCustId,
                                AccountNo = s.AccountNo,
                                MemberNo = memberNo,
                                LegacyMemberNo = s.Member?.LegacyMemberNo,
                                MemberName = memberName,
                                CIFNo = cifNo,
                                OpeningDate = openingDate,
                                ShareQuantity = shareQuantity,
                                FaceValue = faceValue,
                                ShareAmount = shareAmount,
                                DividendPayable = divPayable,
                                CertificateNo = cert.CertificateNo,
                                FromShareNo = cert.FromShareNo,
                                ToShareNo = cert.ToShareNo
                            });
                        }
                    }
                    else
                    {
                        // Fallback for direct / legacy accounts without opening certificates
                        var opTxns = s.Transactions?
                            .Where(t => string.Equals(t.TransactionType, "OpeningBalance", StringComparison.OrdinalIgnoreCase))
                            .OrderBy(t => t.TransactionId)
                            .ToList() ?? new List<ShareTransaction>();

                        if (opTxns.Any())
                        {
                            for (int i = 0; i < opTxns.Count; i++)
                            {
                                var txn = opTxns[i];
                                int shareQuantity = txn.NumberOfShares;
                                decimal shareAmount = txn.Amount;
                                decimal faceValue = shareQuantity > 0 ? shareAmount / shareQuantity : defaultSchemeFaceVal;
                                DateTime openingDate = txn.TransactionDate;
                                decimal divPayable = (i == 0) ? openingDivVal : 0;

                                balances.Add(new ShareOpeningBalanceDto
                                {
                                    ShareAccountId = s.ShareAccountId,
                                    CertificateId = 0,
                                    MemberId = s.MemberId,
                                    CustomerId = resolvedCustId,
                                    AccountNo = s.AccountNo,
                                    MemberNo = memberNo,
                                    LegacyMemberNo = s.Member?.LegacyMemberNo,
                                    MemberName = memberName,
                                    CIFNo = cifNo,
                                    OpeningDate = openingDate,
                                    ShareQuantity = shareQuantity,
                                    FaceValue = faceValue,
                                    ShareAmount = shareAmount,
                                    DividendPayable = divPayable,
                                    CertificateNo = s.AccountNo,
                                    FromShareNo = 0,
                                    ToShareNo = 0
                                });
                            }
                        }
                        else if (s.OpeningDate.Date <= initialCutoffDay)
                        {
                            // Legacy DataImportController account without OB cert/txn: subtract post-opening txns from live totals
                            int postNetShares = 0;
                            decimal postNetAmt = 0m;
                            if (s.Transactions != null && s.Transactions.Any())
                            {
                                foreach (var t in s.Transactions)
                                {
                                    if (Helpers.ShareOpeningQueryHelper.IsDebitShareTxn(t.TransactionType))
                                    {
                                        postNetShares -= t.NumberOfShares;
                                        postNetAmt -= t.Amount;
                                    }
                                    else
                                    {
                                        postNetShares += t.NumberOfShares;
                                        postNetAmt += t.Amount;
                                    }
                                }
                            }
                            int reconstructedShares = Math.Max(0, s.TotalShareCount - postNetShares);
                            decimal reconstructedAmt = Math.Max(0m, Math.Round(s.TotalShareAmount - postNetAmt, 2, MidpointRounding.AwayFromZero));

                            if (reconstructedShares > 0 || reconstructedAmt >= 0.01m)
                            {
                                balances.Add(new ShareOpeningBalanceDto
                                {
                                    ShareAccountId = s.ShareAccountId,
                                    CertificateId = 0,
                                    MemberId = s.MemberId,
                                    CustomerId = resolvedCustId,
                                    AccountNo = s.AccountNo,
                                    MemberNo = memberNo,
                                    LegacyMemberNo = s.Member?.LegacyMemberNo,
                                    MemberName = memberName,
                                    CIFNo = cifNo,
                                    OpeningDate = s.OpeningDate,
                                    ShareQuantity = reconstructedShares,
                                    FaceValue = reconstructedShares > 0 ? Math.Round(reconstructedAmt / reconstructedShares, 2) : defaultSchemeFaceVal,
                                    ShareAmount = reconstructedAmt,
                                    DividendPayable = openingDivVal,
                                    CertificateNo = s.AccountNo,
                                    FromShareNo = 0,
                                    ToShareNo = 0
                                });
                            }
                        }
                    }
                }

                return Ok(balances);
            }
            catch (Exception)
            {
                // Return empty list safely on initial/empty database state rather than throwing 500 error
                return Ok(new List<ShareOpeningBalanceDto>());
            }
        }

        public class ShareOpeningBalanceRequest
        {
            public int? CertificateId { get; set; }
            public int MemberId { get; set; }
            public int? CustomerId { get; set; }
            public int? ShareSchemeId { get; set; }
            public string? LegacyMemberNo { get; set; }
            public DateTime OpeningDate { get; set; }
            public int ShareQuantity { get; set; }
            public decimal FaceValue { get; set; }
            public decimal DividendPayable { get; set; }
            public int FromShareNo { get; set; }
            public int ToShareNo { get; set; }
            public string? CertificateNo { get; set; }
            public int? LedgerId { get; set; }
            public int? DividendPayableLedgerId { get; set; }
        }

        private Task<string> GenerateNextMemberCodeAsync(string? legacyMemberNo = null, bool autoHealOrphanConflicts = true)
        {
            // Strictly sequential MEM0001..MEMxxxx based on active shareholders (never jumps to LegacyMemberNo)
            // and auto-heals any 0-share orphan holding the candidate code on write paths so IX_Members_MemberCode never crashes.
            return ShareCleanupHelper.GenerateSafeNextMemberCodeAsync(_context, autoHealOrphanConflicts);
        }

        [HttpGet("NextShareConfig")]
        [HttpGet("NextRange")]
        public async Task<IActionResult> GetNextShareConfig(
            [FromQuery] int? shareSchemeId = null,
            [FromQuery] string? memberType = null)
        {
            try
            {
                var nextCertCount = await _context.ShareCertificates.CountAsync() + 1;
                var maxToShareNo = await _context.ShareCertificates.MaxAsync(c => (int?)c.ToShareNo) ?? 0;
                var nextFromShareNo = maxToShareNo + 1;

                string nextMemberCode = await GenerateNextMemberCodeAsync(autoHealOrphanConflicts: false);

                var lastCert = await _context.ShareCertificates
                    .OrderByDescending(c => c.CertificateId)
                    .Select(c => c.CertificateNo)
                    .FirstOrDefaultAsync();

                string nextCertStr = $"CERT-{nextCertCount:D4}";
                if (!string.IsNullOrEmpty(lastCert))
                {
                    var match = System.Text.RegularExpressions.Regex.Match(lastCert, @"^(.*?)(0*)(\d+)$");
                    if (match.Success)
                    {
                        string prefix = match.Groups[1].Value;
                        int padLen = match.Groups[2].Value.Length + match.Groups[3].Value.Length;
                        nextCertStr = $"{prefix}{nextCertCount.ToString($"D{padLen}")}";
                    }
                }

                var defaultScheme = await Helpers.ShareLedgerHelper.GetActiveShareSchemeAsync(_context, shareSchemeId, memberType);
                decimal defaultFaceVal = (defaultScheme != null && defaultScheme.ShareFaceValue > 0m) ? defaultScheme.ShareFaceValue : 100.00m;
                var resolvedShareLedger = await Helpers.ShareLedgerHelper.GetShareCapitalLedgerAsync(_context, defaultScheme?.ShareSchemeId);

                return Ok(new
                {
                    nextCertificateNo = nextCertStr,
                    nextFromShareNo = nextFromShareNo,
                    fromShareNo = nextFromShareNo,
                    nextShareNo = nextFromShareNo,
                    lastToShareNo = maxToShareNo,
                    nextMemberCode = nextMemberCode,
                    faceValue = defaultFaceVal,
                    shareSchemeId = defaultScheme?.ShareSchemeId,
                    schemeCode = defaultScheme?.SchemeCode,
                    schemeName = defaultScheme?.SchemeName,
                    memberType = defaultScheme?.MemberType ?? "Regular",
                    entranceFee = defaultScheme?.EntranceFee ?? 10.00m,
                    buildingFund = defaultScheme?.BuildingFund ?? 0.00m,
                    shareTransferFee = defaultScheme?.ShareTransferFee ?? 25.00m,
                    minSharesCount = defaultScheme?.MinSharesCount ?? 1,
                    maxSharesCount = defaultScheme?.MaxSharesCount ?? 1000,
                    requireMultipleOfFaceValue = defaultScheme?.RequireMultipleOfFaceValue ?? false,
                    shareCapitalLedgerID = defaultScheme?.ShareCapitalLedgerID ?? resolvedShareLedger?.LedgerID,
                    shareCapitalLedgerName = resolvedShareLedger?.LedgerName
                });
            }
            catch (Exception)
            {
                return Ok(new
                {
                    nextCertificateNo = "CERT-0001",
                    nextFromShareNo = 1,
                    fromShareNo = 1,
                    nextShareNo = 1,
                    lastToShareNo = 0,
                    nextMemberCode = "MEM0001",
                    faceValue = 100.00m,
                    entranceFee = 10.00m,
                    buildingFund = 0.00m,
                    shareTransferFee = 25.00m,
                    minSharesCount = 1,
                    maxSharesCount = 1000,
                    requireMultipleOfFaceValue = false
                });
            }
        }

        // POST: api/ShareAccounts/OpeningBalance
        [HttpPost("OpeningBalance")]
        public async Task<IActionResult> CreateOpeningBalance([FromBody] ShareOpeningBalanceRequest request)
        {
            string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
            if (lockError != null) return Conflict(new { message = lockError });

            if (request.ShareQuantity <= 0) return BadRequest(new { message = "Share quantity must be greater than zero." });
            if (request.FaceValue <= 0) return BadRequest(new { message = "Face value must be greater than zero." });
            if (!request.LedgerId.HasValue || request.LedgerId.Value <= 0)
            {
                return BadRequest(new { message = "कृपया शेअर भांडवल लेजर (Capital Ledger) निवडा. लेजर निवडल्याशिवाय शेअर ओपनिंग बॅलन्स सेव्ह करता येत नाही." });
            }

            decimal totalAmount = request.ShareQuantity * request.FaceValue;

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                // Smart Multi-Key Resolution: Safely disambiguate MemberID vs CustomerID
                var (member, cust, resolveErr) = await ResolveMemberAndCustomerAsync(request.MemberId, request.CustomerId);
                if (!string.IsNullOrEmpty(resolveErr))
                {
                    return BadRequest(new { message = resolveErr });
                }

                // 3. If customer exists but does not have a Member record yet, enroll this existing Customer as a Member
                if (member == null && cust != null)
                {
                    member = new Member
                    {
                        BranchID = cust.BranchID,
                        CustomerID = cust.CustomerID,
                        Customer = cust,
                        LegacyMemberNo = null, // Set null initially; duplicate resolution and self-healing assign it below safely
                        JoiningDate = request.OpeningDate,
                        MembershipType = "Regular",
                        Status = "Active",
                        CreatedBy = 1,
                        CreatedOn = DateTime.UtcNow
                    };
                    _context.Members.Add(member);
                    await _context.SaveChangesAsync();
                }

                if (member == null) return NotFound(new { message = "सभासद / ग्राहक माहिती सिस्टीममध्ये सापडली नाही (Member/Customer not found)." });

                if (User?.Identity?.IsAuthenticated == true && !User.IsHeadOfficeAdmin())
                {
                    int callerBranchId = User.GetOperatingBranchId();
                    int ownerBranchId = member.BranchID > 0 ? member.BranchID : (cust?.BranchID ?? 0);
                    if (ownerBranchId != callerBranchId)
                    {
                        await transaction.RollbackAsync();
                        return StatusCode(403, new { message = "तुम्ही फक्त स्वतःच्याच शाखेतील सभासदांची शेअर आरंभिक शिल्लक नोंदवू शकता." });
                    }
                }

                request.MemberId = member.MemberID;
                int resolvedCustId = cust?.CustomerID ?? (member.CustomerID ?? 0);

                if (request.ShareSchemeId.HasValue && request.ShareSchemeId.Value > 0)
                {
                    var reqScheme = await _context.ShareSchemes.AsNoTracking().FirstOrDefaultAsync(s => s.ShareSchemeId == request.ShareSchemeId.Value);
                    int ownerBranch = member.BranchID > 0 ? member.BranchID : (cust?.BranchID ?? 0);
                    if (reqScheme != null && reqScheme.BranchID.HasValue && reqScheme.BranchID.Value > 0 && ownerBranch > 0 && reqScheme.BranchID.Value != ownerBranch)
                    {
                        await transaction.RollbackAsync();
                        return BadRequest(new { message = $"निवडलेली भागभांडवल योजना '{reqScheme.SchemeName}' फक्त विशिष्ट शाखेसाठी (शाखा क्र. {reqScheme.BranchID.Value}) मर्यादित आहे — शाखा क्र. {ownerBranch} साठी वापरता येत नाही." });
                    }
                }

                // Update Old ID (LegacyMemberNo) if entered by user with self-healing duplicate resolution
                if (!string.IsNullOrWhiteSpace(request.LegacyMemberNo))
                {
                    var trimmedLegacyNo = request.LegacyMemberNo.Trim();
                    var existingLegacyMembers = await _context.Members
                        .Include(m => m.Customer)
                        .Where(m => m.MemberID != member.MemberID && !m.IsDeleted &&
                            m.BranchID == member.BranchID &&
                            m.LegacyMemberNo == trimmedLegacyNo)
                        .ToListAsync();

                    foreach (var exMem in existingLegacyMembers)
                    {
                        // Check if this member actually holds active shares
                        bool hasActiveShares = await _context.ShareAccounts.AnyAsync(sa => sa.MemberId == exMem.MemberID && sa.TotalShareCount > 0);
                        if (!hasActiveShares)
                        {
                            // Self-healing: This is a non-shareholder customer who had LegacyMemberNo erroneously assigned. Clear it!
                            exMem.LegacyMemberNo = null;
                            _context.Entry(exMem).State = EntityState.Modified;
                            await _context.SaveChangesAsync();
                        }
                        else
                        {
                            string ownerName = exMem.Customer != null
                                ? $"{exMem.Customer.FirstName} {exMem.Customer.LastName}".Trim()
                                : "इतर सभासद";
                            return BadRequest(new
                            {
                                message = $"हा जुना सभासद आयडी ({trimmedLegacyNo}) आधीच प्रत्यक्ष शेअरधारक '{ownerName}' (कोड: {exMem.MemberCode ?? exMem.MemberID.ToString()}) साठी नोंदवला आहे."
                            });
                        }
                    }

                    member.LegacyMemberNo = trimmedLegacyNo;
                    _context.Entry(member).State = EntityState.Modified;
                }

                // Assign official Member Code (MEM0001 format) ONLY IF MISSING (Preserve existing MemberCode on update/resave)
                if (string.IsNullOrWhiteSpace(member.MemberCode) || member.MemberCode.StartsWith("TEMP", StringComparison.OrdinalIgnoreCase))
                {
                    member.MemberCode = await GenerateNextMemberCodeAsync(member.LegacyMemberNo ?? request.LegacyMemberNo);
                    member.MembershipType = "Regular";
                    _context.Entry(member).State = EntityState.Modified;
                }

                // Check if account already exists
                var account = await _context.ShareAccounts
                    .Include(s => s.Certificates)
                    .Include(s => s.Transactions)
                    .FirstOrDefaultAsync(s => s.MemberId == request.MemberId);

                if (account == null)
                {
                    string uniqueAccNo = await ShareCleanupHelper.GenerateUniqueShareAccountNoAsync(_context, member.MemberCode, request.MemberId);
                    account = new ShareAccount
                    {
                        MemberId = request.MemberId,
                        CustomerID = resolvedCustId,
                        AccountNo = uniqueAccNo,
                        TotalShareCount = request.ShareQuantity,
                        TotalShareAmount = totalAmount,
                        DividendPayableBalance = request.DividendPayable,
                        OpeningDate = request.OpeningDate,
                        Status = "Active"
                    };
                    _context.ShareAccounts.Add(account);
                    await _context.SaveChangesAsync();
                }
                else if (resolvedCustId > 0 && account.CustomerID != resolvedCustId)
                {
                    account.CustomerID = resolvedCustId;
                    _context.ShareAccounts.Update(account);
                }

                // Auto-generate CertificateNo if empty
                var certNo = string.IsNullOrWhiteSpace(request.CertificateNo)
                    ? $"CERT-{(await _context.ShareCertificates.CountAsync() + 1):D4}"
                    : request.CertificateNo.Trim();

                // Auto-generate Share Nos if not provided
                int fromShareNo = request.FromShareNo;
                int toShareNo = request.ToShareNo;

                if (fromShareNo <= 0)
                {
                    var maxToShareNo = await _context.ShareCertificates.MaxAsync(c => (int?)c.ToShareNo) ?? 0;
                    fromShareNo = maxToShareNo + 1;
                    toShareNo = fromShareNo + request.ShareQuantity - 1;
                }

                // Check if an opening certificate with this certificate number or ID already exists on this account
                DateTime initialCutoffDay = await Helpers.ShareOpeningQueryHelper.GetInitialCutoffDateAsync(_context);
                ShareCertificate? cert = null;
                if (request.CertificateId.HasValue && request.CertificateId.Value > 0)
                {
                    cert = await _context.ShareCertificates.FindAsync(request.CertificateId.Value);
                }
                if (cert == null && !string.IsNullOrWhiteSpace(certNo))
                {
                    cert = account.Certificates?.FirstOrDefault(c => c.CertificateNo == certNo);
                }

                // Never allow OpeningBalance screen to hijack a post-cutoff Active allotment/loan-deduction certificate!
                if (cert != null
                    && !string.Equals(cert.Status, "OpeningBalance", StringComparison.OrdinalIgnoreCase)
                    && cert.IssueDate != DateTime.MinValue
                    && cert.IssueDate.Date > initialCutoffDay)
                {
                    await transaction.RollbackAsync();
                    return BadRequest(new { message = $"प्रमाणपत्र क्र. {cert.CertificateNo} हे कटऑफ दिनांक ({initialCutoffDay:dd/MM/yyyy}) नंतरच्या व्यवहाराचे ({cert.Status}) आहे. आरंभिक शिल्लक स्क्रीनवरून ते बदलता येत नाही." });
                }

                if (cert == null)
                {
                    cert = new ShareCertificate
                    {
                        ShareAccountId = account.ShareAccountId,
                        CustomerID = resolvedCustId > 0 ? resolvedCustId : account.CustomerID,
                        CertificateNo = certNo,
                        IssueDate = request.OpeningDate,
                        NumberOfShares = request.ShareQuantity,
                        FaceValue = request.FaceValue,
                        FromShareNo = fromShareNo,
                        ToShareNo = toShareNo,
                        Status = "OpeningBalance",
                        CreatedDate = DateTime.Now
                    };
                    _context.ShareCertificates.Add(cert);

                    var shareTxn = new ShareTransaction
                    {
                        ShareAccountId = account.ShareAccountId,
                        CustomerID = resolvedCustId > 0 ? resolvedCustId : account.CustomerID,
                        TransactionType = "OpeningBalance",
                        TransactionDate = request.OpeningDate,
                        NumberOfShares = request.ShareQuantity,
                        Amount = totalAmount,
                        Narration = $"Opening Balance - Cert: {certNo}"
                    };
                    _context.ShareTransactions.Add(shareTxn);
                }
                else
                {
                    cert.NumberOfShares = request.ShareQuantity;
                    cert.FaceValue = request.FaceValue;
                    cert.FromShareNo = fromShareNo;
                    cert.ToShareNo = toShareNo;
                    cert.CertificateNo = certNo;
                    cert.IssueDate = request.OpeningDate;
                    cert.Status = "OpeningBalance";
                    _context.ShareCertificates.Update(cert);

                    var matchingTxn = account.Transactions?.FirstOrDefault(t => string.Equals(t.TransactionType, "OpeningBalance", StringComparison.OrdinalIgnoreCase));
                    if (matchingTxn != null)
                    {
                        matchingTxn.NumberOfShares = request.ShareQuantity;
                        matchingTxn.Amount = totalAmount;
                        matchingTxn.TransactionDate = request.OpeningDate;
                        _context.ShareTransactions.Update(matchingTxn);
                    }
                    else
                    {
                        _context.ShareTransactions.Add(new ShareTransaction
                        {
                            ShareAccountId = account.ShareAccountId,
                            CustomerID = resolvedCustId > 0 ? resolvedCustId : account.CustomerID,
                            TransactionType = "OpeningBalance",
                            TransactionDate = request.OpeningDate,
                            NumberOfShares = request.ShareQuantity,
                            Amount = totalAmount,
                            Narration = $"Opening Balance - Cert: {certNo}"
                        });
                    }
                }

                await _context.SaveChangesAsync();

                // Re-calculate account total shares from certificates
                var allCerts = await _context.ShareCertificates
                    .Where(c => c.ShareAccountId == account.ShareAccountId && (c.Status == "OpeningBalance" || c.Status == "Active" || string.IsNullOrEmpty(c.Status)))
                    .ToListAsync();

                account.TotalShareCount = allCerts.Sum(c => c.NumberOfShares);
                account.TotalShareAmount = allCerts.Sum(c => c.NumberOfShares * c.FaceValue);
                account.DividendPayableBalance = request.DividendPayable;
                account.OpeningDividendPayable = request.DividendPayable;
                account.OpeningDate = request.OpeningDate;
                _context.ShareAccounts.Update(account);

                // Compute immutable 31/03 Opening Share Amount strictly from OpeningBalance transactions
                // (never let post-01/04 share purchases/surrenders leak into MemberOpeningBalances)
                var openingShareTxns = await _context.ShareTransactions
                    .Where(t => t.ShareAccountId == account.ShareAccountId && t.TransactionType == "OpeningBalance")
                    .ToListAsync();
                decimal immutableOpeningShareAmount = openingShareTxns.Any()
                    ? openingShareTxns.Sum(t => t.Amount)
                    : account.TotalShareAmount;
                int memberBranchId = member.BranchID > 0 ? member.BranchID : 1;

                // Reconcile MemberOpeningBalances for Share Capital
                Ledger? shareCapitalLedger = null;
                if (request.LedgerId.HasValue && request.LedgerId.Value > 0)
                {
                    shareCapitalLedger = await _context.Ledgers.FindAsync(request.LedgerId.Value);
                }
                if (shareCapitalLedger == null)
                {
                    shareCapitalLedger = await Helpers.ShareLedgerHelper.GetShareCapitalLedgerAsync(_context, request.ShareSchemeId);
                }

                int? targetCustId = member.CustomerID ?? (account.CustomerID > 0 ? account.CustomerID : (int?)null);

                if (shareCapitalLedger != null)
                {
                    var shareMobs = await _context.MemberOpeningBalances
                        .Where(m => (m.MemberID == request.MemberId || (targetCustId.HasValue && m.CustomerID == targetCustId.Value)) && m.LedgerID == shareCapitalLedger.LedgerID)
                        .ToListAsync();

                    if (!shareMobs.Any())
                    {
                        _context.MemberOpeningBalances.Add(new MemberOpeningBalance
                        {
                            MemberID = request.MemberId,
                            CustomerID = targetCustId,
                            LedgerID = shareCapitalLedger.LedgerID,
                            BranchID = memberBranchId,
                            Amount = immutableOpeningShareAmount,
                            BalanceType = "Cr",
                            CreatedOn = DateTime.Now
                        });
                    }
                    else
                    {
                        var primaryMob = shareMobs.First();
                        primaryMob.MemberID = request.MemberId;
                        if (targetCustId.HasValue) primaryMob.CustomerID = targetCustId.Value;
                        primaryMob.BranchID = memberBranchId;
                        primaryMob.Amount = immutableOpeningShareAmount;
                        primaryMob.BalanceType = "Cr";
                        _context.MemberOpeningBalances.Update(primaryMob);

                        if (shareMobs.Count > 1)
                        {
                            _context.MemberOpeningBalances.RemoveRange(shareMobs.Skip(1));
                        }
                    }

                    await _context.SaveChangesAsync();

                    // Sync Share Capital Ledger Opening Balance to BranchLedgerOpeningBalances
                    await Helpers.BranchLedgerBalanceHelper.SyncMemberOpeningBalancesToBranchAsync(
                        _context,
                        new[] { shareCapitalLedger.LedgerID },
                        "शेअर्स सुरुवातीची शिल्लक सिंक");
                }

                // Reconcile Dividend Payable
                Ledger? dividendLedger = null;
                if (request.DividendPayableLedgerId.HasValue && request.DividendPayableLedgerId.Value > 0)
                {
                    dividendLedger = await _context.Ledgers.FindAsync(request.DividendPayableLedgerId.Value);
                }
                if (dividendLedger == null)
                {
                    dividendLedger = await Helpers.ShareLedgerHelper.GetDividendPayableLedgerAsync(_context, request.ShareSchemeId);
                }

                if (dividendLedger != null)
                {
                    var divMobs = await _context.MemberOpeningBalances
                        .Where(m => (m.MemberID == request.MemberId || (targetCustId.HasValue && m.CustomerID == targetCustId.Value)) && m.LedgerID == dividendLedger.LedgerID)
                        .ToListAsync();

                    if (request.DividendPayable > 0)
                    {
                        if (!divMobs.Any())
                        {
                            _context.MemberOpeningBalances.Add(new MemberOpeningBalance
                            {
                                MemberID = request.MemberId,
                                CustomerID = targetCustId,
                                LedgerID = dividendLedger.LedgerID,
                                BranchID = memberBranchId,
                                Amount = request.DividendPayable,
                                BalanceType = "Cr",
                                CreatedOn = DateTime.Now
                            });
                        }
                        else
                        {
                            var primaryDivMob = divMobs.First();
                            primaryDivMob.MemberID = request.MemberId;
                            if (targetCustId.HasValue) primaryDivMob.CustomerID = targetCustId.Value;
                            primaryDivMob.BranchID = memberBranchId;
                            primaryDivMob.Amount = request.DividendPayable;
                            primaryDivMob.BalanceType = "Cr";
                            _context.MemberOpeningBalances.Update(primaryDivMob);

                            if (divMobs.Count > 1)
                            {
                                _context.MemberOpeningBalances.RemoveRange(divMobs.Skip(1));
                            }
                        }
                    }
                    else if (divMobs.Any())
                    {
                        _context.MemberOpeningBalances.RemoveRange(divMobs);
                    }

                    await _context.SaveChangesAsync();

                    await Helpers.BranchLedgerBalanceHelper.SyncMemberOpeningBalancesToBranchAsync(
                        _context,
                        new[] { dividendLedger.LedgerID },
                        "लाभांश देय सुरुवातीची शिल्लक सिंक");
                }

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();
                InvalidateCustomerAndShareCache();
                return Ok(new { message = "Opening balance saved successfully.", accountId = account.ShareAccountId });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, $"Internal server error: {ex.Message}");
            }
        }

        public class BulkShareOpeningBalanceRequest
        {
            public List<ShareOpeningBalanceRequest> Records { get; set; } = new List<ShareOpeningBalanceRequest>();
            public int? DefaultLedgerId { get; set; }
        }

        // POST: api/ShareAccounts/BulkOpeningBalance
        [HttpPost("BulkOpeningBalance")]
        public async Task<IActionResult> CreateBulkOpeningBalance([FromBody] BulkShareOpeningBalanceRequest bulkRequest)
        {
            string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
            if (lockError != null) return Conflict(new { message = lockError });

            if (bulkRequest?.Records == null || bulkRequest.Records.Count == 0)
            {
                return BadRequest(new { message = "कोणतीही नोंद पाठवली नाही (No records provided)." });
            }

            var validRecords = bulkRequest.Records
                .Where(r => (r.MemberId > 0 || (r.CustomerId.HasValue && r.CustomerId.Value > 0)) && r.ShareQuantity > 0 && r.FaceValue > 0)
                .ToList();

            if (validRecords.Count == 0)
            {
                return BadRequest(new { message = "कृपया किमान एका वैध सभासदाची माहिती भरा (At least one valid record is required)." });
            }

            if (!bulkRequest.DefaultLedgerId.HasValue || bulkRequest.DefaultLedgerId.Value <= 0)
            {
                if (validRecords.All(r => !r.LedgerId.HasValue || r.LedgerId.Value <= 0))
                {
                    return BadRequest(new { message = "कृपया शेअर भांडवल लेजर (Capital Ledger) निवडा. लेजर निवडल्याशिवाय शेअर ओपनिंग बॅलन्स सेव्ह करता येत नाही." });
                }
            }

            if (_context.Database.IsRelational()) _context.Database.SetCommandTimeout(300);
            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var shareCapitalLedger = bulkRequest.DefaultLedgerId.HasValue
                    ? await _context.Ledgers.FindAsync(bulkRequest.DefaultLedgerId.Value)
                    : await Helpers.ShareLedgerHelper.GetShareCapitalLedgerAsync(_context);

                int processedCount = 0;
                var createdAccountIds = new List<int>();

                foreach (var request in validRecords)
                {
                    // Safe Multi-Key Resolution: Prevents CustomerID from accidentally overwriting another MemberID!
                    var (member, cust, resolveErr) = await ResolveMemberAndCustomerAsync(request.MemberId, request.CustomerId);
                    if (!string.IsNullOrEmpty(resolveErr))
                    {
                        await transaction.RollbackAsync();
                        return BadRequest(new { message = resolveErr });
                    }

                    if (User?.Identity?.IsAuthenticated == true && !User.IsHeadOfficeAdmin())
                    {
                        int callerBranchId = User.GetOperatingBranchId();
                        int ownerBranchId = (member != null && member.BranchID > 0) ? member.BranchID : (cust?.BranchID ?? 0);
                        if (ownerBranchId > 0 && ownerBranchId != callerBranchId)
                        {
                            await transaction.RollbackAsync();
                            return StatusCode(403, new { message = "दुसऱ्या शाखेतील सभासदांची शेअर आरंभिक शिल्लक बल्क इम्पोर्ट करता येत नाही." });
                        }
                    }

                    // Create member only if customer exists and has NO linked active member
                    if (member == null && cust != null)
                    {
                        var existingMem = await _context.Members.FirstOrDefaultAsync(m => !m.IsDeleted && m.CustomerID == cust.CustomerID);
                        if (existingMem != null)
                        {
                            member = existingMem;
                        }
                        else
                        {
                            string newMemCode = await GenerateNextMemberCodeAsync(autoHealOrphanConflicts: true);
                            member = new Member
                            {
                                BranchID = cust.BranchID,
                                CustomerID = cust.CustomerID,
                                Customer = cust,
                                MemberCode = newMemCode,
                                LegacyMemberNo = null, // Assigned safely below after duplicate check
                                JoiningDate = request.OpeningDate,
                                MembershipType = "Regular",
                                Status = "Active",
                                CreatedBy = 1,
                                CreatedOn = DateTime.UtcNow
                            };
                            _context.Members.Add(member);
                            await _context.SaveChangesAsync();
                        }
                    }

                    if (member == null) continue;
                    request.MemberId = member.MemberID;
                    int resolvedCustomerId = member.CustomerID ?? cust?.CustomerID ?? 1;

                    if (string.IsNullOrWhiteSpace(member.MemberCode) || member.MemberCode.StartsWith("TEMP", StringComparison.OrdinalIgnoreCase))
                    {
                        member.MemberCode = await GenerateNextMemberCodeAsync(autoHealOrphanConflicts: true);
                        member.MembershipType = "Regular";
                        _context.Entry(member).State = EntityState.Modified;
                    }

                    if (!string.IsNullOrWhiteSpace(request.LegacyMemberNo))
                    {
                        var trimmedLegacy = request.LegacyMemberNo.Trim();
                        var staleOwners = await _context.Members
                            .Where(m => m.MemberID != member.MemberID && !m.IsDeleted && m.BranchID == member.BranchID && m.LegacyMemberNo == trimmedLegacy)
                            .ToListAsync();
                        foreach (var stMem in staleOwners)
                        {
                            bool stHasActive = await _context.ShareAccounts.AnyAsync(sa => sa.MemberId == stMem.MemberID && sa.TotalShareCount > 0);
                            if (!stHasActive)
                            {
                                stMem.LegacyMemberNo = null;
                                _context.Members.Update(stMem);
                            }
                        }
                        member.LegacyMemberNo = trimmedLegacy;
                    }
                    _context.Members.Update(member);

                    var account = await _context.ShareAccounts
                        .Include(a => a.Certificates)
                        .Include(a => a.Transactions)
                        .FirstOrDefaultAsync(s => s.MemberId == request.MemberId || (resolvedCustomerId > 0 && s.CustomerID == resolvedCustomerId));

                    decimal currentCertAmount = request.ShareQuantity * request.FaceValue;
                    string certNo = !string.IsNullOrWhiteSpace(request.CertificateNo)
                        ? request.CertificateNo.Trim()
                        : $"SC{request.MemberId:D4}";

                    if (account == null)
                    {
                        string accNo = await ShareCleanupHelper.GenerateUniqueShareAccountNoAsync(_context, member.MemberCode, request.MemberId);

                        account = new ShareAccount
                        {
                            MemberId = request.MemberId,
                            CustomerID = resolvedCustomerId,
                            AccountNo = accNo,
                            OpeningDate = request.OpeningDate,
                            TotalShareCount = request.ShareQuantity,
                            TotalShareAmount = currentCertAmount,
                            DividendPayableBalance = request.DividendPayable,
                            OpeningDividendPayable = request.DividendPayable,
                            Status = "Active"
                        };
                        _context.ShareAccounts.Add(account);
                        await _context.SaveChangesAsync();

                        var cert = new ShareCertificate
                        {
                            ShareAccountId = account.ShareAccountId,
                            CustomerID = resolvedCustomerId,
                            CertificateNo = certNo,
                            FromShareNo = request.FromShareNo > 0 ? request.FromShareNo : 1,
                            ToShareNo = request.ToShareNo > 0 ? request.ToShareNo : request.ShareQuantity,
                            NumberOfShares = request.ShareQuantity,
                            FaceValue = request.FaceValue,
                            IssueDate = request.OpeningDate,
                            Status = "OpeningBalance",
                            CreatedBy = 1,
                            CreatedDate = DateTime.UtcNow
                        };
                        _context.ShareCertificates.Add(cert);

                        var txn = new ShareTransaction
                        {
                            ShareAccountId = account.ShareAccountId,
                            CustomerID = resolvedCustomerId,
                            TransactionDate = request.OpeningDate,
                            TransactionType = "OpeningBalance",
                            NumberOfShares = request.ShareQuantity,
                            Amount = currentCertAmount,
                            Narration = "शेअर आरंभी शिल्लक (Bulk Opening Balance)"
                        };
                        _context.ShareTransactions.Add(txn);
                    }
                    else
                    {
                        var allAccTxns = account.Transactions?.ToList() ?? new List<ShareTransaction>();
                        var existingOpTxn = allAccTxns.FirstOrDefault(t => string.Equals(t.TransactionType, "OpeningBalance", StringComparison.OrdinalIgnoreCase));
                        var postOpeningTxns = allAccTxns.Where(t => !string.Equals(t.TransactionType, "OpeningBalance", StringComparison.OrdinalIgnoreCase)).ToList();
                        bool hasPostOpeningTxns = postOpeningTxns.Count > 0;

                        account.CustomerID = resolvedCustomerId;
                        if (hasPostOpeningTxns && existingOpTxn != null)
                        {
                            int deltaShares = request.ShareQuantity - existingOpTxn.NumberOfShares;
                            decimal deltaAmt = currentCertAmount - existingOpTxn.Amount;
                            account.TotalShareCount = Math.Max(0, account.TotalShareCount + deltaShares);
                            account.TotalShareAmount = Math.Max(0m, account.TotalShareAmount + deltaAmt);
                        }
                        else if (hasPostOpeningTxns)
                        {
                            // Legacy account (no OpeningBalance txn yet) with post-01/04 allotments: preserve post-01/04 net!
                            int postNetShares = 0;
                            decimal postNetAmt = 0m;
                            foreach (var pt in postOpeningTxns)
                            {
                                if (Helpers.ShareOpeningQueryHelper.IsDebitShareTxn(pt.TransactionType))
                                {
                                    postNetShares -= pt.NumberOfShares;
                                    postNetAmt -= pt.Amount;
                                }
                                else
                                {
                                    postNetShares += pt.NumberOfShares;
                                    postNetAmt += pt.Amount;
                                }
                            }
                            account.TotalShareCount = Math.Max(0, request.ShareQuantity + postNetShares);
                            account.TotalShareAmount = Math.Max(0m, currentCertAmount + postNetAmt);
                        }
                        else
                        {
                            account.TotalShareCount = request.ShareQuantity;
                            account.TotalShareAmount = currentCertAmount;
                        }
                        account.DividendPayableBalance = request.DividendPayable;
                        account.OpeningDividendPayable = request.DividendPayable;
                        account.OpeningDate = request.OpeningDate;
                        _context.ShareAccounts.Update(account);

                        // Strictly target ONLY an existing OpeningBalance certificate — NEVER hijack a post-01/04 Active certificate!
                        var cert = account.Certificates?.FirstOrDefault(c => string.Equals(c.Status, "OpeningBalance", StringComparison.OrdinalIgnoreCase));

                        if (cert != null)
                        {
                            cert.NumberOfShares = request.ShareQuantity;
                            cert.FaceValue = request.FaceValue;
                            cert.FromShareNo = request.FromShareNo > 0 ? request.FromShareNo : cert.FromShareNo;
                            cert.ToShareNo = request.ToShareNo > 0 ? request.ToShareNo : (cert.FromShareNo > 0 ? cert.FromShareNo + request.ShareQuantity - 1 : request.ShareQuantity);
                            cert.CertificateNo = certNo;
                            cert.IssueDate = request.OpeningDate;
                            cert.Status = "OpeningBalance";
                            _context.ShareCertificates.Update(cert);
                        }
                        else
                        {
                            cert = new ShareCertificate
                            {
                                ShareAccountId = account.ShareAccountId,
                                CustomerID = resolvedCustomerId,
                                CertificateNo = certNo,
                                FromShareNo = request.FromShareNo > 0 ? request.FromShareNo : 1,
                                ToShareNo = request.ToShareNo > 0 ? request.ToShareNo : request.ShareQuantity,
                                NumberOfShares = request.ShareQuantity,
                                FaceValue = request.FaceValue,
                                IssueDate = request.OpeningDate,
                                Status = "OpeningBalance",
                                CreatedBy = 1,
                                CreatedDate = DateTime.UtcNow
                            };
                            _context.ShareCertificates.Add(cert);
                        }

                        var txn = existingOpTxn;
                        if (txn != null)
                        {
                            txn.NumberOfShares = request.ShareQuantity;
                            txn.Amount = currentCertAmount;
                            txn.TransactionDate = request.OpeningDate;
                            _context.ShareTransactions.Update(txn);
                        }
                        else
                        {
                            txn = new ShareTransaction
                            {
                                ShareAccountId = account.ShareAccountId,
                                CustomerID = resolvedCustomerId,
                                TransactionDate = request.OpeningDate,
                                TransactionType = "OpeningBalance",
                                NumberOfShares = request.ShareQuantity,
                                Amount = currentCertAmount,
                                Narration = "शेअर आरंभी शिल्लक (Bulk Opening Balance)"
                            };
                            _context.ShareTransactions.Add(txn);
                        }
                    }

                    // Reconcile MemberOpeningBalances for Share Capital (with immutable Member BranchID)
                    if (shareCapitalLedger != null)
                    {
                        int bulkMemberBranchId = member.BranchID > 0 ? member.BranchID : 1;
                        int? targetCustId = (resolvedCustomerId > 0 ? resolvedCustomerId : (member.CustomerID ?? (account.CustomerID > 0 ? account.CustomerID : (int?)null)));
                        var primaryMob = await _context.MemberOpeningBalances
                            .FirstOrDefaultAsync(m => (m.MemberID == member.MemberID || (targetCustId.HasValue && m.CustomerID == targetCustId.Value)) && m.LedgerID == shareCapitalLedger.LedgerID);

                        if (primaryMob == null)
                        {
                            _context.MemberOpeningBalances.Add(new MemberOpeningBalance
                            {
                                MemberID = member.MemberID,
                                CustomerID = targetCustId,
                                LedgerID = shareCapitalLedger.LedgerID,
                                BranchID = bulkMemberBranchId,
                                Amount = currentCertAmount,
                                BalanceType = "Cr",
                                CreatedBy = 1,
                                CreatedOn = DateTime.Now
                            });
                        }
                        else
                        {
                            primaryMob.MemberID = member.MemberID;
                            if (targetCustId.HasValue) primaryMob.CustomerID = targetCustId.Value;
                            primaryMob.BranchID = bulkMemberBranchId;
                            primaryMob.Amount = currentCertAmount;
                            primaryMob.BalanceType = "Cr";
                            _context.MemberOpeningBalances.Update(primaryMob);
                        }
                    }

                    processedCount++;
                    createdAccountIds.Add(account.ShareAccountId);
                }

                await _context.SaveChangesAsync();

                // Sync Share Capital Ledger Opening Balance to BranchLedgerOpeningBalances
                if (shareCapitalLedger != null)
                {
                    await Helpers.BranchLedgerBalanceHelper.SyncMemberOpeningBalancesToBranchAsync(
                        _context.MemberOpeningBalances != null ? _context : _context,
                        new[] { shareCapitalLedger.LedgerID },
                        "शेअर्स सुरुवातीची शिल्लक सिंक");
                    await _context.SaveChangesAsync();
                }

                await transaction.CommitAsync();
                InvalidateCustomerAndShareCache();
                return Ok(new
                {
                    message = $"एकूण {processedCount} सभासदांचे शेअर ओपनिंग बॅलन्स यशस्वीरित्या सेव्ह झाले!",
                    count = processedCount,
                    accountIds = createdAccountIds
                });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                var inner = ex.InnerException != null ? $" ({ex.InnerException.Message})" : "";
                return StatusCode(500, new { message = $"बल्क सेव्ह करताना त्रुटी: {ex.Message}{inner}" });
            }
        }

        // PUT: api/ShareAccounts/OpeningBalance/5
        [HttpPut("OpeningBalance/{id}")]
        public async Task<IActionResult> UpdateOpeningBalance(int id, [FromBody] ShareOpeningBalanceRequest request)
        {
            string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
            if (lockError != null) return Conflict(new { message = lockError });

            if (request.ShareQuantity <= 0) return BadRequest(new { message = "Share quantity must be greater than zero." });
            if (request.FaceValue <= 0) return BadRequest(new { message = "Face value must be greater than zero." });

            decimal newTotalAmount = request.ShareQuantity * request.FaceValue;

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var account = await _context.ShareAccounts
                    .Include(s => s.Transactions)
                    .Include(s => s.Certificates)
                    .FirstOrDefaultAsync(s => s.ShareAccountId == id);

                if (account == null) return NotFound(new { message = "Share account not found." });

                if (User?.Identity?.IsAuthenticated == true && !User.IsHeadOfficeAdmin())
                {
                    int callerBranchId = User.GetOperatingBranchId();
                    var accMember = await _context.Members.AsNoTracking().FirstOrDefaultAsync(m => m.MemberID == account.MemberId);
                    var accCust = accMember?.CustomerID > 0 ? await _context.Customers.AsNoTracking().FirstOrDefaultAsync(c => c.CustomerID == accMember.CustomerID.Value) : null;
                    int accBranchId = (accMember != null && accMember.BranchID > 0) ? accMember.BranchID : (accCust?.BranchID ?? 0);
                    if (accBranchId > 0 && accBranchId != callerBranchId)
                    {
                        await transaction.RollbackAsync();
                        return StatusCode(403, new { message = "दुसऱ्या शाखेतील सभासदांची शेअर आरंभिक शिल्लक बदलता येत नाही." });
                    }
                }

                // Resolve target member and customer accurately (MemberID first!)
                var (member, cust, resolveErr) = await ResolveMemberAndCustomerAsync(request.MemberId, request.CustomerId);
                if (!string.IsNullOrEmpty(resolveErr))
                {
                    return BadRequest(new { message = resolveErr });
                }

                if (member == null)
                {
                    member = await _context.Members.FindAsync(account.MemberId);
                    if (member != null && member.CustomerID.HasValue && member.CustomerID.Value > 0)
                    {
                        cust = await _context.Customers.FindAsync(member.CustomerID.Value);
                    }
                }

                if (member != null)
                {
                    if (User?.Identity?.IsAuthenticated == true && !User.IsHeadOfficeAdmin())
                    {
                        int callerBranchId = User.GetOperatingBranchId();
                        int targetBranchId = member.BranchID > 0 ? member.BranchID : (cust?.BranchID ?? 0);
                        if (targetBranchId > 0 && targetBranchId != callerBranchId)
                        {
                            await transaction.RollbackAsync();
                            return StatusCode(403, new { message = "दुसऱ्या शाखेतील सभासदाकडे शेअर आरंभिक शिल्लक बदलता येत नाही." });
                        }
                    }

                    account.MemberId = member.MemberID;
                    account.CustomerID = cust?.CustomerID ?? member.CustomerID ?? account.CustomerID;

                    // RULE: On UPDATE, NEVER overwrite or increment existing MemberCode! Preserve it.
                    // Only if MemberCode is missing/blank, bind to LegacyMemberNo or safe sequential code.
                    if (string.IsNullOrWhiteSpace(member.MemberCode) || member.MemberCode.StartsWith("TEMP", StringComparison.OrdinalIgnoreCase))
                    {
                        string? targetLeg = !string.IsNullOrWhiteSpace(request.LegacyMemberNo)
                            ? request.LegacyMemberNo.Trim()
                            : member.LegacyMemberNo?.Trim();

                        member.MemberCode = await GenerateNextMemberCodeAsync(targetLeg);
                        member.MembershipType = "Regular";
                        _context.Entry(member).State = EntityState.Modified;
                    }

                    if (!string.IsNullOrWhiteSpace(request.LegacyMemberNo))
                    {
                        var trimmedLegacy = request.LegacyMemberNo.Trim();
                        var existingWithSameNo = await _context.Members
                            .Include(m => m.Customer)
                            .Where(m => m.MemberID != member.MemberID && !m.IsDeleted && m.BranchID == member.BranchID && m.LegacyMemberNo == trimmedLegacy)
                            .ToListAsync();

                        foreach (var exMem in existingWithSameNo)
                        {
                            bool hasActive = await _context.ShareAccounts.AnyAsync(sa => sa.MemberId == exMem.MemberID && sa.TotalShareCount > 0);
                            if (!hasActive)
                            {
                                exMem.LegacyMemberNo = null;
                                _context.Entry(exMem).State = EntityState.Modified;
                                await _context.SaveChangesAsync();
                            }
                            else
                            {
                                string ownerName = exMem.Customer != null
                                    ? $"{exMem.Customer.FirstName} {exMem.Customer.LastName}".Trim()
                                    : "इतर सभासद";
                                return BadRequest(new
                                {
                                    message = $"हा जुना सभासद आयडी ({trimmedLegacy}) आधीच प्रत्यक्ष शेअरधारक '{ownerName}' (कोड: {exMem.MemberCode ?? exMem.MemberID.ToString()}) साठी नोंदवला आहे."
                                });
                            }
                        }

                        member.LegacyMemberNo = trimmedLegacy;
                        _context.Entry(member).State = EntityState.Modified;
                    }
                }

                // Find opening certificate to update (NEVER convert a post-cutoff Active certificate into OpeningBalance!)
                DateTime updInitialCutoff = await Helpers.ShareOpeningQueryHelper.GetInitialCutoffDateAsync(_context);
                ShareCertificate? cert = null;
                if (request.CertificateId.HasValue && request.CertificateId.Value > 0)
                {
                    cert = account.Certificates?.FirstOrDefault(c => c.CertificateId == request.CertificateId.Value);
                    if (cert != null
                        && !string.Equals(cert.Status, "OpeningBalance", StringComparison.OrdinalIgnoreCase)
                        && cert.IssueDate != DateTime.MinValue
                        && cert.IssueDate.Date > updInitialCutoff)
                    {
                        await transaction.RollbackAsync();
                        return BadRequest(new { message = $"प्रमाणपत्र क्र. {cert.CertificateNo} हे कटऑफ दिनांक ({updInitialCutoff:dd/MM/yyyy}) नंतरच्या व्यवहाराचे ({cert.Status}) आहे. आरंभिक शिल्लक स्क्रीनवरून ते संपादित करता येत नाही." });
                    }
                }
                if (cert == null)
                {
                    cert = account.Certificates?.FirstOrDefault(c => string.Equals(c.Status, "OpeningBalance", StringComparison.OrdinalIgnoreCase));
                }

                if (cert != null)
                {
                    cert.NumberOfShares = request.ShareQuantity;
                    cert.FaceValue = request.FaceValue;
                    if (request.FromShareNo > 0) cert.FromShareNo = request.FromShareNo;
                    if (request.ToShareNo > 0) cert.ToShareNo = request.ToShareNo;
                    else cert.ToShareNo = cert.FromShareNo + request.ShareQuantity - 1;
                    if (!string.IsNullOrWhiteSpace(request.CertificateNo)) cert.CertificateNo = request.CertificateNo.Trim();
                    cert.IssueDate = request.OpeningDate;
                    cert.Status = "OpeningBalance";
                    _context.ShareCertificates.Update(cert);
                }
                else
                {
                    long maxToShareNo = await _context.ShareCertificates.MaxAsync(c => (long?)c.ToShareNo) ?? 0L;
                    long fromNo = request.FromShareNo > 0 ? request.FromShareNo : (maxToShareNo + 1);
                    long toNo = request.ToShareNo > 0 ? request.ToShareNo : (fromNo + request.ShareQuantity - 1);
                    cert = new ShareCertificate
                    {
                        ShareAccountId = account.ShareAccountId,
                        CustomerID = cust?.CustomerID ?? member?.CustomerID ?? account.CustomerID,
                        CertificateNo = !string.IsNullOrWhiteSpace(request.CertificateNo) ? request.CertificateNo.Trim() : $"OB-{account.ShareAccountId:D4}",
                        IssueDate = request.OpeningDate,
                        FromShareNo = fromNo,
                        ToShareNo = toNo,
                        NumberOfShares = request.ShareQuantity,
                        FaceValue = request.FaceValue,
                        Status = "OpeningBalance",
                        CreatedBy = 1,
                        CreatedDate = DateTime.UtcNow
                    };
                    _context.ShareCertificates.Add(cert);
                }

                var txn = account.Transactions?.FirstOrDefault(t => string.Equals(t.TransactionType, "OpeningBalance", StringComparison.OrdinalIgnoreCase));
                if (txn != null)
                {
                    txn.NumberOfShares = request.ShareQuantity;
                    txn.Amount = newTotalAmount;
                    txn.TransactionDate = request.OpeningDate;
                    _context.ShareTransactions.Update(txn);
                }
                else
                {
                    _context.ShareTransactions.Add(new ShareTransaction
                    {
                        ShareAccountId = account.ShareAccountId,
                        CustomerID = cust?.CustomerID ?? member?.CustomerID ?? account.CustomerID,
                        TransactionDate = request.OpeningDate,
                        TransactionType = "OpeningBalance",
                        NumberOfShares = request.ShareQuantity,
                        Amount = newTotalAmount,
                        Narration = $"Opening Balance - Cert: {cert.CertificateNo}"
                    });
                }

                await _context.SaveChangesAsync();

                // Re-sum account totals
                var allCerts = await _context.ShareCertificates
                    .Where(c => c.ShareAccountId == account.ShareAccountId && (c.Status == "OpeningBalance" || c.Status == "Active" || string.IsNullOrEmpty(c.Status)))
                    .ToListAsync();

                account.TotalShareCount = allCerts.Any() ? allCerts.Sum(c => c.NumberOfShares) : request.ShareQuantity;
                account.TotalShareAmount = allCerts.Any() ? allCerts.Sum(c => c.NumberOfShares * c.FaceValue) : newTotalAmount;
                account.DividendPayableBalance = request.DividendPayable;
                account.OpeningDividendPayable = request.DividendPayable;
                account.OpeningDate = request.OpeningDate;
                _context.ShareAccounts.Update(account);

                // Compute strictly OpeningBalance transactions sum so post-01/04 share allotments never leak into MemberOpeningBalances
                var updatedOpTxns = await _context.ShareTransactions
                    .Where(t => t.ShareAccountId == account.ShareAccountId && t.TransactionType == "OpeningBalance")
                    .ToListAsync();
                decimal immutableOpeningAmount = updatedOpTxns.Any()
                    ? updatedOpTxns.Sum(t => t.Amount)
                    : newTotalAmount;
                int updMemberBranchId = (member != null && member.BranchID > 0) ? member.BranchID : (cust != null && cust.BranchID > 0 ? cust.BranchID : 1);

                // 1. Reconcile Share Capital Ledger and MemberOpeningBalances
                Ledger? shareCapitalLedger = null;
                if (request.LedgerId.HasValue && request.LedgerId.Value > 0)
                {
                    shareCapitalLedger = await _context.Ledgers.FindAsync(request.LedgerId.Value);
                }
                if (shareCapitalLedger == null)
                {
                    shareCapitalLedger = await Helpers.ShareLedgerHelper.GetShareCapitalLedgerAsync(_context, request.ShareSchemeId);
                }

                int? targetCustId = cust?.CustomerID ?? member?.CustomerID ?? (account.CustomerID > 0 ? account.CustomerID : (int?)null);

                if (shareCapitalLedger != null)
                {
                    var mobs = await _context.MemberOpeningBalances
                        .Where(m => (m.MemberID == account.MemberId || (targetCustId.HasValue && m.CustomerID == targetCustId.Value)) && m.LedgerID == shareCapitalLedger.LedgerID)
                        .ToListAsync();

                    if (!mobs.Any())
                    {
                        _context.MemberOpeningBalances.Add(new MemberOpeningBalance
                        {
                            MemberID = account.MemberId,
                            CustomerID = targetCustId,
                            LedgerID = shareCapitalLedger.LedgerID,
                            BranchID = updMemberBranchId,
                            Amount = immutableOpeningAmount,
                            BalanceType = "Cr",
                            CreatedOn = DateTime.Now
                        });
                    }
                    else
                    {
                        var primaryMob = mobs.First();
                        primaryMob.MemberID = account.MemberId;
                        if (targetCustId.HasValue) primaryMob.CustomerID = targetCustId.Value;
                        primaryMob.BranchID = updMemberBranchId;
                        primaryMob.Amount = immutableOpeningAmount;
                        primaryMob.BalanceType = "Cr";
                        _context.MemberOpeningBalances.Update(primaryMob);

                        if (mobs.Count > 1)
                        {
                            _context.MemberOpeningBalances.RemoveRange(mobs.Skip(1));
                        }
                    }

                    await _context.SaveChangesAsync();

                    await Helpers.BranchLedgerBalanceHelper.SyncMemberOpeningBalancesToBranchAsync(
                        _context,
                        new[] { shareCapitalLedger.LedgerID },
                        "शेअर्स सुरुवातीची शिल्लक सिंक");
                }

                // 2. Reconcile Dividend Payable Ledger and MemberOpeningBalances
                Ledger? dividendLedger = null;
                if (request.DividendPayableLedgerId.HasValue && request.DividendPayableLedgerId.Value > 0)
                {
                    dividendLedger = await _context.Ledgers.FindAsync(request.DividendPayableLedgerId.Value);
                }
                if (dividendLedger == null)
                {
                    dividendLedger = await Helpers.ShareLedgerHelper.GetDividendPayableLedgerAsync(_context, request.ShareSchemeId);
                }

                if (dividendLedger != null)
                {
                    var divMobs = await _context.MemberOpeningBalances
                        .Where(m => (m.MemberID == account.MemberId || (targetCustId.HasValue && m.CustomerID == targetCustId.Value)) && m.LedgerID == dividendLedger.LedgerID)
                        .ToListAsync();

                    if (request.DividendPayable > 0)
                    {
                        if (!divMobs.Any())
                        {
                            _context.MemberOpeningBalances.Add(new MemberOpeningBalance
                            {
                                MemberID = account.MemberId,
                                CustomerID = targetCustId,
                                LedgerID = dividendLedger.LedgerID,
                                BranchID = updMemberBranchId,
                                Amount = request.DividendPayable,
                                BalanceType = "Cr",
                                CreatedOn = DateTime.Now
                            });
                        }
                        else
                        {
                            var primaryDivMob = divMobs.First();
                            primaryDivMob.MemberID = account.MemberId;
                            if (targetCustId.HasValue) primaryDivMob.CustomerID = targetCustId.Value;
                            primaryDivMob.BranchID = updMemberBranchId;
                            primaryDivMob.Amount = request.DividendPayable;
                            primaryDivMob.BalanceType = "Cr";
                            _context.MemberOpeningBalances.Update(primaryDivMob);

                            if (divMobs.Count > 1)
                            {
                                _context.MemberOpeningBalances.RemoveRange(divMobs.Skip(1));
                            }
                        }
                    }
                    else if (divMobs.Any())
                    {
                        _context.MemberOpeningBalances.RemoveRange(divMobs);
                    }

                    await _context.SaveChangesAsync();

                    await Helpers.BranchLedgerBalanceHelper.SyncMemberOpeningBalancesToBranchAsync(
                        _context,
                        new[] { dividendLedger.LedgerID },
                        "लाभांश देय सुरुवातीची शिल्लक सिंक");
                }

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();
                InvalidateCustomerAndShareCache();

                return Ok(new { message = "शेअर ओपनिंग बॅलन्स यशस्वीरित्या अपडेट केला! (Opening balance updated successfully.)" });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, $"Internal server error: {ex.Message}");
            }
        }

        // DELETE: api/ShareAccounts/OpeningBalance/{id}
        // DELETE: api/ShareAccounts/OpeningBalance/Certificate/{certId}
        [HttpDelete("OpeningBalance/{id}")]
        [HttpDelete("OpeningBalance/Certificate/{certId}")]
        public async Task<IActionResult> DeleteOpeningBalance(int? id, int? certId)
        {
            string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
            if (lockError != null) return Conflict(new { message = lockError });

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                ShareAccount? account = null;
                ShareCertificate? targetCert = null;

                if (certId.HasValue && certId.Value > 0)
                {
                    targetCert = await _context.ShareCertificates.FindAsync(certId.Value);
                    if (targetCert != null)
                    {
                        account = await _context.ShareAccounts
                            .Include(a => a.Member)
                            .Include(a => a.Transactions)
                            .Include(a => a.Certificates)
                            .FirstOrDefaultAsync(a => a.ShareAccountId == targetCert.ShareAccountId);
                    }
                }

                if (account == null && id.HasValue && id.Value > 0)
                {
                    account = await _context.ShareAccounts
                        .Include(a => a.Member)
                        .Include(a => a.Transactions)
                        .Include(a => a.Certificates)
                        .FirstOrDefaultAsync(a => a.ShareAccountId == id.Value);
                }

                if (account == null) return NotFound("Share account / certificate not found.");

                if (User?.Identity?.IsAuthenticated == true && !User.IsHeadOfficeAdmin())
                {
                    int callerBranchId = User.GetOperatingBranchId();
                    int accBranchId = (account.Member != null && account.Member.BranchID > 0)
                        ? account.Member.BranchID
                        : (account.Member?.Customer?.BranchID ?? 0);
                    if (accBranchId > 0 && accBranchId != callerBranchId)
                    {
                        await transaction.RollbackAsync();
                        return StatusCode(403, new { message = "दुसऱ्या शाखेतील सभासदांची शेअर आरंभिक शिल्लक डिलीट करता येत नाही." });
                    }
                }

                // If deleting a specific certificate and OTHER active certificates remain on this account
                if (targetCert != null && account.Certificates != null && account.Certificates.Count > 1)
                {
                    int certShares = targetCert.NumberOfShares;
                    decimal certAmount = certShares * targetCert.FaceValue;

                    var targetPrints = await _context.ShareCertificatePrintHistories
                        .Where(p => p.CertificateId == targetCert.CertificateId)
                        .ToListAsync();
                    if (targetPrints.Count > 0)
                    {
                        _context.ShareCertificatePrintHistories.RemoveRange(targetPrints);
                    }

                    _context.ShareCertificates.Remove(targetCert);

                    // Remove matching opening transaction if exists
                    var matchingTxn = account.Transactions?
                        .FirstOrDefault(t => t.TransactionType == "OpeningBalance" && t.NumberOfShares == certShares);
                    if (matchingTxn != null)
                    {
                        _context.ShareTransactions.Remove(matchingTxn);
                    }

                    account.TotalShareCount = Math.Max(0, account.TotalShareCount - certShares);
                    account.TotalShareAmount = Math.Max(0, account.TotalShareAmount - certAmount);
                    _context.ShareAccounts.Update(account);

                    await _context.SaveChangesAsync();

                    // Reconcile MemberOpeningBalances using strictly remaining OpeningBalance transactions (never post-01/04 live total)
                    var remainingOpTxns = await _context.ShareTransactions
                        .Where(t => t.ShareAccountId == account.ShareAccountId && t.TransactionType == "OpeningBalance")
                        .ToListAsync();
                    decimal remainingOpeningAmount = remainingOpTxns.Sum(t => t.Amount);
                    int certMemberBranchId = (account.Member != null && account.Member.BranchID > 0) ? account.Member.BranchID : 1;

                    int targetCustId = account.CustomerID > 0 ? account.CustomerID : (account.Member?.CustomerID ?? 0);
                    var mobs = await _context.MemberOpeningBalances
                        .Include(m => m.Ledger)
                        .Where(m => (m.MemberID == account.MemberId || (targetCustId > 0 && m.CustomerID == targetCustId)) && m.Ledger != null &&
                                    (m.Ledger.AccountType == "Share Capital" ||
                                     m.Ledger.LedgerName.Contains("भाग") ||
                                     m.Ledger.LedgerName.Contains("शेअर्स") ||
                                     m.Ledger.LedgerName.ToLower().Contains("share")))
                        .ToListAsync();

                    var certMobLedgerIds = mobs.Select(m => m.LedgerID).Distinct().ToList();
                    foreach (var mob in mobs)
                    {
                        mob.Amount = remainingOpeningAmount;
                        mob.BranchID ??= certMemberBranchId;
                        if (mob.Amount <= 0) _context.MemberOpeningBalances.Remove(mob);
                        else _context.MemberOpeningBalances.Update(mob);
                    }

                    await _context.SaveChangesAsync();
                    if (certMobLedgerIds.Any())
                    {
                        await Helpers.BranchLedgerBalanceHelper.SyncMemberOpeningBalancesToBranchAsync(
                            _context,
                            certMobLedgerIds,
                            "शेअर्स प्रमाणपत्र डिलीट सिंक");
                        await _context.SaveChangesAsync();
                    }

                    if (account.TotalShareCount <= 0)
                    {
                        await ShareCleanupHelper.PurgeZeroShareAccountAndOrphanMemberAsync(
                            _context,
                            account.ShareAccountId,
                            account.MemberId,
                            reseedIdentities: true);
                    }

                    await transaction.CommitAsync();
                    InvalidateCustomerAndShareCache();
                    return Ok(new { message = "प्रमाणपत्र यशस्वीरित्या डिलीट केले! (Certificate deleted successfully.)" });
                }

                // Otherwise, completely hard-delete the entire Share Opening Balance account & 0-share Member row
                int targetMemberId = account.MemberId;
                int resolvedCustId = account.CustomerID > 0 ? account.CustomerID : (account.Member?.CustomerID ?? 0);

                var shareCapitalMobs = await _context.MemberOpeningBalances
                    .Include(m => m.Ledger)
                    .Where(m => (m.MemberID == account.MemberId || (resolvedCustId > 0 && m.CustomerID == resolvedCustId)) && m.Ledger != null &&
                                (m.Ledger.AccountType == "Share Capital" ||
                                 m.Ledger.LedgerName.Contains("भाग") ||
                                 m.Ledger.LedgerName.Contains("शेअर्स") ||
                                 m.Ledger.LedgerName.ToLower().Contains("share")))
                    .ToListAsync();

                var affectedShareLedgerIds = new HashSet<int>();
                foreach (var mob in shareCapitalMobs)
                {
                    affectedShareLedgerIds.Add(mob.LedgerID);
                    _context.MemberOpeningBalances.Remove(mob);
                }

                // Clean linked Opening/Demo Vouchers if any exist for this account
                if (!string.IsNullOrWhiteSpace(account.AccountNo))
                {
                    var linkedVouchers = await _context.Vouchers
                        .Include(v => v.VoucherDetails)
                        .Where(v => v.VoucherNo == $"JV-SH-OP-{account.AccountNo}" ||
                                    (v.Narration != null && v.Narration.Contains(account.AccountNo)))
                        .ToListAsync();
                    if (linkedVouchers.Any())
                    {
                        _context.Vouchers.RemoveRange(linkedVouchers);
                    }
                }

                var divMobs = await _context.MemberOpeningBalances
                    .Include(m => m.Ledger)
                    .Where(m => (m.MemberID == account.MemberId || (resolvedCustId > 0 && m.CustomerID == resolvedCustId)) && m.Ledger != null &&
                                (m.Ledger.AccountType == "Dividend Payable" ||
                                 m.Ledger.LedgerName.Contains("लाभांश") ||
                                 m.Ledger.LedgerName.ToLower().Contains("dividend")))
                    .ToListAsync();

                foreach (var divMob in divMobs)
                {
                    affectedShareLedgerIds.Add(divMob.LedgerID);
                    _context.MemberOpeningBalances.Remove(divMob);
                }

                if (account.Certificates != null && account.Certificates.Any())
                {
                    var allCertIds = account.Certificates.Select(c => c.CertificateId).ToList();
                    var allCertPrints = await _context.ShareCertificatePrintHistories
                        .Where(p => allCertIds.Contains(p.CertificateId))
                        .ToListAsync();
                    if (allCertPrints.Count > 0)
                    {
                        _context.ShareCertificatePrintHistories.RemoveRange(allCertPrints);
                    }
                    _context.ShareCertificates.RemoveRange(account.Certificates);
                }

                if (account.Transactions != null && account.Transactions.Any())
                {
                    _context.ShareTransactions.RemoveRange(account.Transactions);
                }

                _context.ShareAccounts.Remove(account);
                await _context.SaveChangesAsync();

                if (affectedShareLedgerIds.Any())
                {
                    await Helpers.BranchLedgerBalanceHelper.SyncMemberOpeningBalancesToBranchAsync(
                        _context,
                        affectedShareLedgerIds,
                        "शेअर्स खाते डिलीट सिंक");
                    await _context.SaveChangesAsync();
                }

                // Physically delete orphan 0-share Member record & safely unlink all nullable MemberID FKs
                await ShareCleanupHelper.PurgeZeroShareAccountAndOrphanMemberAsync(
                    _context,
                    shareAccountId: null,
                    memberId: targetMemberId,
                    reseedIdentities: true);

                await transaction.CommitAsync();
                InvalidateCustomerAndShareCache();

                return Ok(new { message = "शेअर ओपनिंग बॅलन्स व संबंधित अनाथ सभासद नोंद १००% पूर्णपणे डिलीट केली व सभासद कोड पूर्ववत रोलबॅक केला!" });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, $"Internal server error: {ex.Message}");
            }
        }

        public class SyncShareBalancesRequest
        {
            public int LedgerId { get; set; }
        }

        [HttpPost("SyncImportedBalances")]
        public async Task<IActionResult> SyncImportedBalances([FromBody] SyncShareBalancesRequest request)
        {
            string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
            if (lockError != null) return Conflict(new { message = lockError });

            if (request.LedgerId <= 0) return BadRequest("Invalid ledger ID.");

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var shareAccounts = await _context.ShareAccounts
                    .Include(s => s.Member)
                    .Include(s => s.Transactions)
                    .Include(s => s.Certificates)
                    .Where(s => s.TotalShareCount > 0
                             || s.TotalShareAmount > 0m
                             || s.Transactions!.Any(t => t.TransactionType == "OpeningBalance")
                             || (s.OpeningDividendPayable ?? 0m) > 0m)
                    .ToListAsync();

                // Reconcile each account's immutable 31/03 Opening Balance (never mixing post-01/04 purchases/surrenders
                // and NEVER dropping DataImportController legacy accounts that lack OpeningBalance txns - RC-7 fix!)
                // Also separate Regular vs Nominal share accounts when a dedicated Nominal Share GL ledger exists!
                var (_, _, nominalCapIds) = await Helpers.ShareOpeningQueryHelper.ResolveShareCapitalLedgerSplitAsync(_context);
                int nominalLedgerId = nominalCapIds.FirstOrDefault(id => id > 0 && id != request.LedgerId);

                DateTime syncInitialCutoff = await Helpers.ShareOpeningQueryHelper.GetInitialCutoffDateAsync(_context);
                int reconciledCount = 0;
                var membersByTargetLedger = new Dictionary<int, HashSet<int>>
                {
                    [request.LedgerId] = new HashSet<int>()
                };
                if (nominalLedgerId > 0)
                {
                    membersByTargetLedger[nominalLedgerId] = new HashSet<int>();
                }
                foreach (var acc in shareAccounts)
                {
                    var allTxns = acc.Transactions?.ToList() ?? new List<ShareTransaction>();
                    var opTxns = allTxns
                        .Where(t => string.Equals(t.TransactionType, "OpeningBalance", StringComparison.OrdinalIgnoreCase))
                        .ToList();
                    var postTxns = allTxns
                        .Where(t => !string.Equals(t.TransactionType, "OpeningBalance", StringComparison.OrdinalIgnoreCase))
                        .ToList();
                    bool hasPostOpeningTxns = postTxns.Count > 0;

                    decimal trueOpAmount = 0m;
                    int trueOpShares = 0;

                    if (opTxns.Any())
                    {
                        // 1. Authoritative 31/03 opening share transactions
                        trueOpShares = opTxns.Sum(t => t.NumberOfShares);
                        trueOpAmount = opTxns.Sum(t => t.Amount);
                    }
                    else
                    {
                        // 2. Explicit OpeningBalance certificates (works even if post-01/04 allotments exist!)
                        var explicitOpCerts = acc.Certificates?
                            .Where(c => string.Equals(c.Status, "OpeningBalance", StringComparison.OrdinalIgnoreCase))
                            .ToList() ?? new List<ShareCertificate>();

                        if (explicitOpCerts.Any())
                        {
                            trueOpShares = explicitOpCerts.Sum(c => c.NumberOfShares);
                            trueOpAmount = explicitOpCerts.Sum(c => c.NumberOfShares * c.FaceValue);
                        }
                        else if (acc.OpeningDate.Date <= syncInitialCutoff)
                        {
                            // 3. Legacy DataImportController account without OB txn/cert: subtract post-opening net txns from live totals
                            int postNetShares = 0;
                            decimal postNetAmt = 0m;
                            foreach (var pt in postTxns)
                            {
                                if (Helpers.ShareOpeningQueryHelper.IsDebitShareTxn(pt.TransactionType))
                                {
                                    postNetShares -= pt.NumberOfShares;
                                    postNetAmt -= pt.Amount;
                                }
                                else
                                {
                                    postNetShares += pt.NumberOfShares;
                                    postNetAmt += pt.Amount;
                                }
                            }
                            trueOpShares = Math.Max(0, acc.TotalShareCount - postNetShares);
                            trueOpAmount = Math.Max(0m, Math.Round(acc.TotalShareAmount - postNetAmt, 2, MidpointRounding.AwayFromZero));
                        }
                        else
                        {
                            // 4. Purely post-01/04 share account (zero 31/03 opening balance)
                            trueOpShares = 0;
                            trueOpAmount = 0m;
                        }
                    }

                    if (trueOpAmount <= 0) continue;

                    string rawMemType = (acc.Member?.MembershipType ?? string.Empty).Trim();
                    bool isNominalMember = rawMemType.Equals("Nominal", StringComparison.OrdinalIgnoreCase) ||
                                           rawMemType.Contains("नाममात्र");
                    int targetShareLedgerId = (isNominalMember && nominalLedgerId > 0) ? nominalLedgerId : request.LedgerId;
                    membersByTargetLedger[targetShareLedgerId].Add(acc.MemberId);

                    int accBranchId = (acc.Member != null && acc.Member.BranchID > 0) ? acc.Member.BranchID : 1;

                    // Only repair acc.TotalShareAmount when no post-opening transactions exist (protect live post-01/04 total)
                    if (!hasPostOpeningTxns)
                    {
                        acc.TotalShareCount = trueOpShares;
                        acc.TotalShareAmount = trueOpAmount;
                        _context.ShareAccounts.Update(acc);
                    }

                    // Remove stale cross-ledger MemberOpeningBalances if member switched between Regular & Nominal ledger
                    if (nominalLedgerId > 0)
                    {
                        int otherShareLedgerId = targetShareLedgerId == request.LedgerId ? nominalLedgerId : request.LedgerId;
                        var staleCrossMobs = await _context.MemberOpeningBalances
                            .Where(m => m.MemberID == acc.MemberId && m.LedgerID == otherShareLedgerId)
                            .ToListAsync();
                        if (staleCrossMobs.Count > 0)
                            _context.MemberOpeningBalances.RemoveRange(staleCrossMobs);
                    }

                    // Reconcile MemberOpeningBalances for target Share Capital Ledger (Regular or Nominal)
                    var existingMobs = await _context.MemberOpeningBalances
                        .Where(m => m.MemberID == acc.MemberId && m.LedgerID == targetShareLedgerId)
                        .ToListAsync();

                    if (!existingMobs.Any())
                    {
                        _context.MemberOpeningBalances.Add(new MemberOpeningBalance
                        {
                            MemberID = acc.MemberId,
                            CustomerID = acc.CustomerID > 0 ? acc.CustomerID : acc.Member?.CustomerID,
                            LedgerID = targetShareLedgerId,
                            BranchID = accBranchId,
                            Amount = trueOpAmount,
                            BalanceType = "Cr",
                            CreatedBy = 1,
                            CreatedOn = DateTime.Now
                        });
                    }
                    else
                    {
                        var primaryMob = existingMobs.First();
                        primaryMob.BranchID = accBranchId;
                        primaryMob.Amount = trueOpAmount;
                        primaryMob.BalanceType = "Cr";
                        _context.MemberOpeningBalances.Update(primaryMob);

                        if (existingMobs.Count > 1)
                        {
                            _context.MemberOpeningBalances.RemoveRange(existingMobs.Skip(1));
                        }
                    }

                    reconciledCount++;
                }

                // Remove orphan MemberOpeningBalances per Share Capital ledger where member has no 31/03 opening share account
                foreach (var kvp in membersByTargetLedger)
                {
                    int ledId = kvp.Key;
                    var validMembers = kvp.Value;
                    var orphanMobs = await _context.MemberOpeningBalances
                        .Where(m => m.LedgerID == ledId && !validMembers.Contains(m.MemberID))
                        .ToListAsync();
                    if (orphanMobs.Any())
                    {
                        _context.MemberOpeningBalances.RemoveRange(orphanMobs);
                    }
                }

                await _context.SaveChangesAsync();

                // Sync Share Capital Ledger Opening Balance(s) to BranchLedgerOpeningBalances
                await Helpers.BranchLedgerBalanceHelper.SyncMemberOpeningBalancesToBranchAsync(
                    _context,
                    membersByTargetLedger.Keys,
                    "शेअर्स रिकन्सायलेशन सिंक");

                // Reconcile Dividend Payable Ledger using immutable OpeningDividendPayable snapshot
                Ledger? dividendLedger = await Helpers.ShareLedgerHelper.GetDividendPayableLedgerAsync(_context);
                if (dividendLedger != null)
                {
                    foreach (var acc in shareAccounts)
                    {
                        decimal immutableOpeningDiv = acc.OpeningDividendPayable ?? acc.DividendPayableBalance;
                        int accBranchId = (acc.Member != null && acc.Member.BranchID > 0) ? acc.Member.BranchID : 1;

                        var divMobs = await _context.MemberOpeningBalances
                            .Where(m => m.MemberID == acc.MemberId && m.LedgerID == dividendLedger.LedgerID)
                            .ToListAsync();

                        if (immutableOpeningDiv > 0)
                        {
                            if (!divMobs.Any())
                            {
                                _context.MemberOpeningBalances.Add(new MemberOpeningBalance
                                {
                                    MemberID = acc.MemberId,
                                    CustomerID = acc.CustomerID > 0 ? acc.CustomerID : acc.Member?.CustomerID,
                                    LedgerID = dividendLedger.LedgerID,
                                    BranchID = accBranchId,
                                    Amount = immutableOpeningDiv,
                                    BalanceType = "Cr",
                                    CreatedBy = 1,
                                    CreatedOn = DateTime.Now
                                });
                            }
                            else
                            {
                                var primaryDivMob = divMobs.First();
                                primaryDivMob.BranchID = accBranchId;
                                primaryDivMob.Amount = immutableOpeningDiv;
                                primaryDivMob.BalanceType = "Cr";
                                _context.MemberOpeningBalances.Update(primaryDivMob);

                                if (divMobs.Count > 1)
                                {
                                    _context.MemberOpeningBalances.RemoveRange(divMobs.Skip(1));
                                }
                            }
                        }
                        else if (divMobs.Any())
                        {
                            _context.MemberOpeningBalances.RemoveRange(divMobs);
                        }
                    }

                    await _context.SaveChangesAsync();

                    await Helpers.BranchLedgerBalanceHelper.SyncMemberOpeningBalancesToBranchAsync(
                        _context,
                        new[] { dividendLedger.LedgerID },
                        "लाभांश रिकन्सायलेशन सिंक");
                }

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                return Ok(new { message = $"सर्व {reconciledCount} शेअर्स खाती आणि लेजर शिल्लक यशस्वीरित्या सिंक व अचूक जुळवणी (Reconciled) झाली!" });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, $"Internal server error: {ex.Message}");
            }
        }

        // POST: api/ShareAccounts/ResequenceMemberCodes
        // POST: api/ShareAccounts/ResequenceMemberCodes
        [HttpPost("ResequenceMemberCodes")]
        public async Task<IActionResult> ResequenceMemberCodes([FromQuery] string orderBy = "CertificateNo")
        {
            // Safeguard: Resequencing is disabled in live system to prevent breaking immutable membership codes.
            // Members keep their permanent MemberCode once allocated.
            var totalShareholders = await _context.ShareAccounts.Where(s => s.TotalShareCount > 0 || s.TotalShareAmount > 0m).Select(s => s.MemberId).Distinct().CountAsync();
            return Ok(new
            {
                message = $"सभासद क्रमांक सुरक्षित (Immutable) ठेवण्यात आले आहेत. चालू सभासदांचे क्रमांक बदलले जाणार नाहीत.",
                totalUpdated = totalShareholders
            });
        }

        public class ShareTransferRequest
        {
            public int? FromCustomerId { get; set; }
            public int? ToCustomerId { get; set; }
            public int FromMemberId { get; set; }
            public int ToMemberId { get; set; }
            public int NumberOfShares { get; set; }
            public decimal? FaceValue { get; set; }
            public int? ShareSchemeId { get; set; }
            public int BranchId { get; set; } = 1;
            public DateTime? TransferDate { get; set; }
            public string? ResolutionNo { get; set; }
            public DateTime? ResolutionDate { get; set; }
            public decimal TransferFee { get; set; } = 0M;
            public string FeePaymentMode { get; set; } = "None"; // "Cash", "Saving", "Bank", "None"
            public int? BankLedgerId { get; set; }
            public int? SavingAccountId { get; set; }
            public string Narration { get; set; } = "Share Transfer between members";
        }

        // POST: api/ShareAccounts/Transfer
        [HttpPost("Transfer")]
        public async Task<IActionResult> TransferShares([FromBody] ShareTransferRequest request)
        {
            int fromCustId = request.FromCustomerId.HasValue && request.FromCustomerId.Value > 0 ? request.FromCustomerId.Value : 0;
            int toCustId = request.ToCustomerId.HasValue && request.ToCustomerId.Value > 0 ? request.ToCustomerId.Value : 0;

            if ((fromCustId <= 0 && request.FromMemberId <= 0) || (toCustId <= 0 && request.ToMemberId <= 0))
                return BadRequest("देणारा व घेणारा सभासद / ग्राहक निवडणे आवश्यक आहे.");

            if ((fromCustId > 0 && fromCustId == toCustId) || (request.FromMemberId > 0 && request.FromMemberId == request.ToMemberId))
                return BadRequest("एकाच सभासदाच्या नावावर शेअर हस्तांतरण करता येत नाही. कृपया वेगळा सभासद निवडा.");

            if (request.NumberOfShares <= 0)
                return BadRequest("हस्तांतरित करावयाच्या शेअर्सची संख्या किमान १ असणे आवश्यक आहे.");

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var (fromMember, fromCust, fromErr) = await ResolveMemberAndCustomerAsync(request.FromMemberId, request.FromCustomerId);
                if (!string.IsNullOrEmpty(fromErr))
                {
                    return BadRequest(fromErr);
                }

                var (toMember, toCust, toErr) = await ResolveMemberAndCustomerAsync(request.ToMemberId, request.ToCustomerId);
                if (!string.IsNullOrEmpty(toErr))
                {
                    return BadRequest(toErr);
                }

                if (fromMember == null) return NotFound("देणारा सभासद (Transferor) सिस्टीममध्ये सापडला नाही.");

                // If ToCustomer exists but has no Member record, auto-enroll as Member
                if (toMember == null && toCust != null)
                {
                    toMember = new Member
                    {
                        BranchID = toCust.BranchID,
                        CustomerID = toCust.CustomerID,
                        Customer = toCust,
                        JoiningDate = DateTime.Today,
                        MembershipType = "Regular",
                        Status = "Active",
                        CreatedBy = 1,
                        CreatedOn = DateTime.UtcNow
                    };
                    _context.Members.Add(toMember);
                    await _context.SaveChangesAsync();
                }

                if (toMember == null) return NotFound("घेणारा सभासद (Transferee) सिस्टीममध्ये सापडला नाही.");

                if (fromMember.MemberID == toMember.MemberID)
                {
                    return BadRequest("एकाच सभासदाच्या नावावर शेअर हस्तांतरण करता येत नाही. कृपया वेगळा सभासद निवडा.");
                }

                DateTime transferDate = request.TransferDate ?? DateTime.Today;
                string? transferGuardErr = await Helpers.TransactionDateGuardHelper.ValidateOpenBranchesDateAsync(
                    _context,
                    new[] { fromMember.BranchID, toMember.BranchID },
                    transferDate,
                    "शेअर्स हस्तांतरण");
                if (transferGuardErr != null)
                {
                    await transaction.RollbackAsync();
                    return BadRequest(transferGuardErr);
                }

                int fromResolvedCustId = fromCust?.CustomerID ?? (fromMember.CustomerID ?? 0);
                int toResolvedCustId = toCust?.CustomerID ?? (toMember.CustomerID ?? 0);

                var fromAccount = await _context.ShareAccounts
                    .Include(s => s.Certificates)
                    .FirstOrDefaultAsync(s => s.MemberId == fromMember.MemberID);
                if (fromAccount == null && fromResolvedCustId > 0)
                {
                    fromAccount = await _context.ShareAccounts
                        .Include(s => s.Certificates)
                        .FirstOrDefaultAsync(s => s.CustomerID == fromResolvedCustId && (s.MemberId == 0 || s.MemberId == fromMember.MemberID));
                }

                if (fromAccount == null || fromAccount.TotalShareCount < request.NumberOfShares)
                {
                    string fromName = fromMember.Customer != null ? $"{fromMember.Customer.FirstName} {fromMember.Customer.LastName}".Trim() : "";
                    return BadRequest($"देणाऱ्या सभासदाकडे ({fromName}) पुरेसे शेअर्स उपलब्ध नाहीत. चालू शेअर्स: {fromAccount?.TotalShareCount ?? 0}");
                }

                // Resolve authoritative share face value from request / transferor account / active ShareScheme (never hardcoded ₹100)
                decimal faceValue = request.FaceValue.HasValue && request.FaceValue.Value > 0m
                    ? request.FaceValue.Value
                    : await Helpers.ShareLedgerHelper.GetEffectiveShareFaceValueAsync(
                        _context, request.ShareSchemeId, fromMember.MembershipType, fromAccount.ShareAccountId);
                decimal totalAmount = Math.Round(request.NumberOfShares * faceValue, 2, MidpointRounding.AwayFromZero);

                // Get or create ToShareAccount
                var toAccount = await _context.ShareAccounts
                    .Include(s => s.Certificates)
                    .FirstOrDefaultAsync(s => s.MemberId == toMember.MemberID);
                if (toAccount == null && toResolvedCustId > 0)
                {
                    toAccount = await _context.ShareAccounts
                        .Include(s => s.Certificates)
                        .FirstOrDefaultAsync(s => s.CustomerID == toResolvedCustId && (s.MemberId == 0 || s.MemberId == toMember.MemberID));
                }

                if (toAccount == null)
                {
                    // Generate code for toMember if missing
                    if (string.IsNullOrWhiteSpace(toMember.MemberCode) || toMember.MemberCode.StartsWith("TEMP", StringComparison.OrdinalIgnoreCase))
                    {
                        toMember.MemberCode = await GenerateNextMemberCodeAsync(toMember.LegacyMemberNo);
                        toMember.MembershipType = "Regular";
                        _context.Entry(toMember).State = EntityState.Modified;
                    }

                    string uniqueToAccNo = await ShareCleanupHelper.GenerateUniqueShareAccountNoAsync(_context, toMember.MemberCode, toMember.MemberID);
                    toAccount = new ShareAccount
                    {
                        MemberId = toMember.MemberID,
                        CustomerID = toResolvedCustId,
                        AccountNo = uniqueToAccNo,
                        OpeningDate = DateTime.Today,
                        TotalShareCount = 0,
                        TotalShareAmount = 0m,
                        DividendPayableBalance = 0m,
                        Status = "Active"
                    };
                    _context.ShareAccounts.Add(toAccount);
                    await _context.SaveChangesAsync();
                }
                else if (toAccount.CustomerID <= 0)
                {
                    toAccount.CustomerID = toResolvedCustId;
                    _context.ShareAccounts.Update(toAccount);
                }

                // 1. Resolve Share Capital Ledger (via ShareSchemeMaster & ShareLedgerHelper)
                var shareCapitalLedger = await Helpers.ShareLedgerHelper.GetShareCapitalLedgerAsync(_context);

                // 2. Create Journal Voucher for Transfer
                DateTime effDate = request.TransferDate?.Date ?? (request.ResolutionDate?.Date ?? DateTime.Today);
                var voucherDate = effDate;
                // VoucherNo sequence generated via VoucherNumberHelper
                string vchNo = await Helpers.VoucherNumberHelper.NextVoucherNoAsync(_context, $"VCH-SHR-TRF-{voucherDate:yyyyMMdd}-", 4);

                string fromMemberName = fromMember.Customer != null ? $"{fromMember.Customer.FirstName} {fromMember.Customer.LastName}".Trim() : "";
                string toMemberName = toMember.Customer != null ? $"{toMember.Customer.FirstName} {toMember.Customer.LastName}".Trim() : "";

                var (actionUserId, _, _) = GetCurrentUserContext();
                var jvVoucher = new Voucher
                {
                    BranchID = request.BranchId,
                    VoucherNo = vchNo,
                    VoucherDate = voucherDate,
                    VoucherType = "Journal",
                    TotalAmount = totalAmount,
                    Narration = $"Share Transfer of {request.NumberOfShares} shares from {fromMemberName} ({fromMember.MemberCode}) to {toMemberName} ({toMember.MemberCode}). ठराव क्र: {request.ResolutionNo ?? "-"} दि. {request.ResolutionDate?.ToString("dd/MM/yyyy") ?? "-"}. {request.Narration}".Trim(),
                    Status = "Pending", // 🌟 CBS Maker-Checker: Pending Passing
                    CreatedBy = actionUserId,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        // Debit Transferor (Member A's shares reduce)
                        new VoucherDetail { LedgerID = shareCapitalLedger.LedgerID, DrCr = "Dr", Amount = totalAmount, CustomerID = fromResolvedCustId },
                        // Credit Transferee (Member B's shares increase)
                        new VoucherDetail { LedgerID = shareCapitalLedger.LedgerID, DrCr = "Cr", Amount = totalAmount, CustomerID = toResolvedCustId }
                    }
                };
                _context.Vouchers.Add(jvVoucher);
                await _context.SaveChangesAsync();

                // 3. Process Transfer Fee if applicable
                string? feeVoucherNo = null;
                if (request.TransferFee > 0 && request.FeePaymentMode != "None")
                {
                    var feeIncomeLedger = await Helpers.ShareLedgerHelper.GetShareTransferFeeLedgerAsync(_context);
                    int feeIncomeLedgerId = feeIncomeLedger.LedgerID;

                    int feeDebitLedgerId;
                    if (Helpers.BankLedgerHelper.IsBankPaymentMode(request.FeePaymentMode))
                    {
                        var bankCheck = await Helpers.BankLedgerHelper.ValidateBankLedgerAsync(_context, request.BankLedgerId);
                        if (!bankCheck.IsValid)
                        {
                            await transaction.RollbackAsync();
                            return BadRequest(new { message = bankCheck.ErrorMessage });
                        }
                        feeDebitLedgerId = bankCheck.LedgerId;
                    }
                    else if (request.FeePaymentMode == "Saving" && request.SavingAccountId.HasValue)
                    {
                        var savingAcc = await _context.SavingAccountMasters.FindAsync(request.SavingAccountId.Value);
                        if (savingAcc != null && savingAcc.CurrentBalance >= request.TransferFee)
                        {
                            savingAcc.CurrentBalance -= request.TransferFee;
                            _context.Entry(savingAcc).State = EntityState.Modified;
                            feeDebitLedgerId = await Helpers.SavingLedgerHelper.ResolveSavingLiabilityLedgerIdAsync(_context, savingAcc);

                            _context.SavingTransactions.Add(new SavingTransaction
                            {
                                SavingAccountID = savingAcc.SavingAccountID,
                                CustomerID = savingAcc.CustomerID,
                                BranchID = request.BranchId > 0 ? request.BranchId : savingAcc.BranchID,
                                TransactionDate = effDate,
                                TransactionType = "Withdrawal",
                                PaymentMode = "Transfer",
                                Amount = request.TransferFee,
                                BalanceAfterTxn = savingAcc.CurrentBalance,
                                Narration = $"शेअर हस्तांतरण फी कपात (Share Transfer Fee)",
                                CreatedBy = 1,
                                CreatedOn = DateTime.Now
                            });
                        }
                        else
                        {
                            feeDebitLedgerId = await Helpers.CashLedgerHelper.GetCashLedgerIdAsync(_context, request.BranchId, "SHARE");
                        }
                    }
                    else
                    {
                        feeDebitLedgerId = await Helpers.CashLedgerHelper.GetCashLedgerIdAsync(_context, request.BranchId, "SHARE");
                    }

                    // Fee VoucherNo sequence generated via VoucherNumberHelper
                    feeVoucherNo = await Helpers.VoucherNumberHelper.NextVoucherNoAsync(_context, $"VCH-SHR-FEE-{voucherDate:yyyyMMdd}-", 4);
                    var feeVoucher = new Voucher
                    {
                        BranchID = request.BranchId,
                        VoucherNo = feeVoucherNo,
                        VoucherDate = voucherDate,
                        VoucherType = (request.FeePaymentMode == "Cash" || Helpers.BankLedgerHelper.IsBankPaymentMode(request.FeePaymentMode)) ? "Receipt" : "Journal",
                        TotalAmount = request.TransferFee,
                        Narration = $"Share Transfer Fee for transfer of {request.NumberOfShares} shares from {fromMemberName} to {toMemberName}",
                        Status = "Pending", // 🌟 CBS Maker-Checker: Pending Passing
                        CreatedBy = actionUserId,
                        VoucherDetails = new List<VoucherDetail>
                        {
                            new VoucherDetail { LedgerID = feeDebitLedgerId, DrCr = "Dr", Amount = request.TransferFee, CustomerID = (request.FeePaymentMode == "Saving" && request.SavingAccountId.HasValue) ? fromResolvedCustId : null },
                            new VoucherDetail { LedgerID = feeIncomeLedgerId, DrCr = "Cr", Amount = request.TransferFee }
                        }
                    };
                    _context.Vouchers.Add(feeVoucher);
                    foreach (var st in _context.SavingTransactions.Local.Where(x => string.IsNullOrEmpty(x.VoucherNo)))
                    {
                        st.VoucherNo = feeVoucher.VoucherNo;
                    }
                    await _context.SaveChangesAsync();
                }

                // 4. Update Balances
                fromAccount.TotalShareCount -= request.NumberOfShares;
                fromAccount.TotalShareAmount -= totalAmount;
                _context.Entry(fromAccount).State = EntityState.Modified;

                toAccount.TotalShareCount += request.NumberOfShares;
                toAccount.TotalShareAmount += totalAmount;
                _context.Entry(toAccount).State = EntityState.Modified;

                // 5. Transfer Certificates & Serials
                int nextCertCount = await _context.ShareCertificates.CountAsync() + 1;
                string newCertNo = $"CERT-TRF-{voucherDate.Year}-{nextCertCount:D5}";

                // Identify serial range from fromAccount active certificates
                int sharesRemaining = request.NumberOfShares;
                var fromActiveCerts = (fromAccount.Certificates ?? new List<ShareCertificate>())
                    .Where(c => c.Status == "Active")
                    .OrderBy(c => c.CertificateId)
                    .ToList();

                long assignedFromShareNo = 0;
                long assignedToShareNo = 0;

                if (fromActiveCerts.Any())
                {
                    foreach (var cert in fromActiveCerts)
                    {
                        if (sharesRemaining <= 0) break;

                        if (cert.NumberOfShares <= sharesRemaining)
                        {
                            if (assignedFromShareNo == 0) assignedFromShareNo = cert.FromShareNo;
                            assignedToShareNo = cert.ToShareNo;

                            cert.Status = "Transferred";
                            cert.CancellationReason = $"Transferred to {toMemberName} ({toMember.MemberCode})";
                            cert.ModifiedDate = DateTime.UtcNow;
                            _context.Entry(cert).State = EntityState.Modified;

                            sharesRemaining -= cert.NumberOfShares;
                        }
                        else
                        {
                            // Partial transfer from this certificate
                            if (assignedFromShareNo == 0) assignedFromShareNo = cert.FromShareNo;
                            assignedToShareNo = cert.FromShareNo + sharesRemaining - 1;

                            // Update original cert to retain remaining
                            cert.FromShareNo = assignedToShareNo + 1;
                            cert.NumberOfShares -= sharesRemaining;
                            cert.ModifiedDate = DateTime.UtcNow;
                            _context.Entry(cert).State = EntityState.Modified;

                            sharesRemaining = 0;
                            break;
                        }
                    }
                }

                if (assignedFromShareNo == 0 || assignedToShareNo == 0)
                {
                    // Fallback to auto-sequential share numbers
                    long maxToShare = await _context.ShareCertificates.MaxAsync(c => (long?)c.ToShareNo) ?? 0;
                    assignedFromShareNo = maxToShare + 1;
                    assignedToShareNo = assignedFromShareNo + request.NumberOfShares - 1;
                }

                var newCert = new ShareCertificate
                {
                    ShareAccountId = toAccount.ShareAccountId,
                    CustomerID = toResolvedCustId > 0 ? toResolvedCustId : toAccount.CustomerID,
                    CertificateNo = newCertNo,
                    IssueDate = voucherDate,
                    FromShareNo = assignedFromShareNo,
                    ToShareNo = assignedToShareNo,
                    NumberOfShares = request.NumberOfShares,
                    FaceValue = faceValue,
                    Status = "Active",
                    CreatedBy = 1,
                    CreatedDate = DateTime.UtcNow
                };
                _context.ShareCertificates.Add(newCert);

                // 6. Record Share Transactions
                var txnOut = new ShareTransaction
                {
                    ShareAccountId = fromAccount.ShareAccountId,
                    CustomerID = fromResolvedCustId > 0 ? fromResolvedCustId : fromAccount.CustomerID,
                    TransactionDate = voucherDate,
                    TransactionType = "Transfer-Out",
                    NumberOfShares = request.NumberOfShares,
                    Amount = totalAmount,
                    Narration = $"शेअर हस्तांतरण -> {toMemberName} ({toMember.MemberCode}). ठराव: {request.ResolutionNo ?? "-"}",
                    VoucherId = jvVoucher.VoucherID
                };
                _context.ShareTransactions.Add(txnOut);

                var txnIn = new ShareTransaction
                {
                    ShareAccountId = toAccount.ShareAccountId,
                    CustomerID = toResolvedCustId > 0 ? toResolvedCustId : toAccount.CustomerID,
                    TransactionDate = voucherDate,
                    TransactionType = "Transfer-In",
                    NumberOfShares = request.NumberOfShares,
                    Amount = totalAmount,
                    Narration = $"शेअर हस्तांतरण <- {fromMemberName} ({fromMember.MemberCode}). ठराव: {request.ResolutionNo ?? "-"}",
                    VoucherId = jvVoucher.VoucherID
                };
                _context.ShareTransactions.Add(txnIn);

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                return Ok(new
                {
                    message = "शेअर्स यशस्वीरित्या हस्तांतरित करण्यात आले!",
                    voucherNo = vchNo,
                    feeVoucherNo = feeVoucherNo,
                    certificateNo = newCertNo,
                    fromShareNo = assignedFromShareNo,
                    toShareNo = assignedToShareNo,
                    fromMemberName = fromMemberName,
                    toMemberName = toMemberName,
                    numberOfShares = request.NumberOfShares,
                    totalAmount = totalAmount
                });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, $"हस्तांतरण प्रक्रिया अयशस्वी: {ex.Message}");
            }
        }

        // GET: api/ShareAccounts/TransferHistory
        [HttpGet("TransferHistory")]
        public async Task<IActionResult> GetTransferHistory([FromQuery] int? page = null, [FromQuery] int? pageSize = null)
        {
            var sessionCutoffEnd = User.ResolveSessionCutoffEnd(Request);
            var baseQuery = _context.ShareTransactions
                .AsNoTracking()
                .AsSplitQuery()
                .Include(t => t.ShareAccount)
                    .ThenInclude(s => s!.Member)
                        .ThenInclude(m => m!.Customer)
                .Include(t => t.Voucher)
                .Where(t => t.TransactionType == "Transfer-Out" || t.TransactionType == "Transfer-In");

            if (sessionCutoffEnd.HasValue)
            {
                var cutoff = sessionCutoffEnd.Value;
                baseQuery = baseQuery.Where(t => t.TransactionDate <= cutoff);
            }

            int totalCount = await baseQuery.CountAsync();
            Response.Headers["X-Total-Count"] = totalCount.ToString();

            var ordered = baseQuery
                .OrderByDescending(t => t.TransactionDate)
                .ThenByDescending(t => t.TransactionId)
                .AsQueryable();

            if (pageSize.HasValue && pageSize.Value > 0 && pageSize.Value < 10000)
            {
                int p = Math.Max(1, page ?? 1);
                ordered = ordered.Skip((p - 1) * pageSize.Value).Take(pageSize.Value);
            }
            else if (!pageSize.HasValue)
            {
                ordered = ordered.Take(1000);
            }

            var transfers = await ordered
                .Select(t => new
                {
                    t.TransactionId,
                    t.TransactionDate,
                    t.TransactionType,
                    t.NumberOfShares,
                    t.Amount,
                    t.Narration,
                    VoucherNo = t.Voucher != null ? t.Voucher.VoucherNo : null,
                    MemberId = t.ShareAccount != null ? t.ShareAccount.MemberId : 0,
                    MemberName = t.ShareAccount != null && t.ShareAccount.Member != null && t.ShareAccount.Member.Customer != null ? $"{t.ShareAccount.Member.Customer.FirstName} {t.ShareAccount.Member.Customer.LastName}".Trim() : "अज्ञात",
                    MemberCode = t.ShareAccount != null && t.ShareAccount.Member != null ? t.ShareAccount.Member.MemberCode : ""
                })
                .ToListAsync();

            return Ok(transfers);
        }
        // POST: api/ShareAccounts/CancelTransfer/5
        [HttpPost("CancelTransfer/{transactionId}")]
        public async Task<IActionResult> CancelTransfer(int transactionId)
        {
            var preCheckTxn = await _context.ShareTransactions
                .AsNoTracking()
                .Include(t => t.Voucher)
                .FirstOrDefaultAsync(t => t.TransactionId == transactionId);

            if (preCheckTxn == null) return NotFound("हस्तांतरण नोंद सापडली नाही.");
            if (preCheckTxn.TransactionType != "Transfer-Out" && preCheckTxn.TransactionType != "Transfer-In")
            {
                return BadRequest("फक्त शेअर हस्तांतरण नोंदीच रद्द करता येतात.");
            }

            int cancelTransferBranchId = preCheckTxn.Voucher?.BranchID ?? User.GetOperatingBranchId();
            DateTime cancelTransferDate = preCheckTxn.Voucher?.VoucherDate ?? preCheckTxn.TransactionDate;
            string? cancelTransferGuardErr = await Helpers.TransactionDateGuardHelper.ValidateOpenBranchDateAsync(
                _context,
                cancelTransferBranchId > 0 ? cancelTransferBranchId : 1,
                cancelTransferDate,
                "शेअर्स व्यवहार रद्द करणे");
            if (cancelTransferGuardErr != null)
            {
                return BadRequest(new { message = cancelTransferGuardErr });
            }

            if (preCheckTxn.VoucherId.HasValue && preCheckTxn.VoucherId.Value > 0)
            {
                if (preCheckTxn.Voucher != null && preCheckTxn.Voucher.Status == "Approved")
                {
                    return BadRequest(new { message = "मंजूर (Approved) शेअर हस्तांतरण व्हाउचर थेट रद्द/डिलीट करता येत नाही. प्रथम व्हाउचर पासिंगमधून संबंधित व्हाउचर अन-पास (Unpass) करा." });
                }

                var (uid, uname, bid) = GetCurrentUserContext();
                var delRes = await _rollbackService.DeleteVoucherWithRollbackAsync(
                    preCheckTxn.VoucherId.Value,
                    new Services.VoucherDeleteRequestContext
                    {
                        UserId = uid,
                        Username = uname,
                        UserRole = User.FindFirst(ClaimTypes.Role)?.Value ?? "Admin",
                        UserBranchId = bid,
                        IsHeadOfficeAdmin = User.IsHeadOfficeAdmin(),
                        Reason = "शेअर हस्तांतरण नोंद रद्द / Hard Delete (CancelTransfer)",
                        ActionSource = "SHARE_TRANSFER_HARD_DELETE",
                        ClientIpAddress = HttpContext?.Connection?.RemoteIpAddress?.ToString()
                    });

                if (!delRes.Success)
                {
                    return StatusCode(delRes.HttpStatusCode, new { message = delRes.Message });
                }

                return Ok(new { message = "शेअर हस्तांतरण नोंद व संलग्न व्हाउचर डेटाबेसमधून पूर्णपणे डिलीट व पूर्ववत (Hard Delete & Rollback) करण्यात आले आहे!" });
            }

            return await CancelLegacyUnlinkedTransferAsync(transactionId);
        }

        private async Task<IActionResult> CancelLegacyUnlinkedTransferAsync(int transactionId)
        {
            using var dbTransaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var targetTxn = await _context.ShareTransactions
                    .Include(t => t.ShareAccount)
                        .ThenInclude(s => s!.Member)
                    .Include(t => t.Voucher)
                    .FirstOrDefaultAsync(t => t.TransactionId == transactionId);

                if (targetTxn == null) return NotFound("हस्तांतरण नोंद सापडली नाही.");

                if (targetTxn.TransactionType != "Transfer-Out" && targetTxn.TransactionType != "Transfer-In")
                {
                    return BadRequest("फक्त शेअर हस्तांतरण नोंदीच रद्द करता येतात.");
                }

                // Find both paired transactions by VoucherId or timestamp/amount
                List<ShareTransaction> pairedTxns;
                if (targetTxn.VoucherId.HasValue)
                {
                    pairedTxns = await _context.ShareTransactions
                        .Include(t => t.ShareAccount)
                            .ThenInclude(s => s!.Member)
                        .Where(t => t.VoucherId == targetTxn.VoucherId.Value)
                        .ToListAsync();
                }
                else
                {
                    pairedTxns = new List<ShareTransaction> { targetTxn };
                }

                var outTxn = pairedTxns.FirstOrDefault(t => t.TransactionType == "Transfer-Out");
                var inTxn = pairedTxns.FirstOrDefault(t => t.TransactionType == "Transfer-In");

                if (outTxn != null && inTxn != null)
                {
                    var fromAccount = await _context.ShareAccounts.FindAsync(outTxn.ShareAccountId);
                    var toAccount = await _context.ShareAccounts.FindAsync(inTxn.ShareAccountId);

                    if (fromAccount == null || toAccount == null)
                    {
                        return BadRequest("संबंधित शेअर खाती सापडली नाहीत.");
                    }

                    // Check if transferee still has enough shares
                    if (toAccount.TotalShareCount < inTxn.NumberOfShares)
                    {
                        return BadRequest($"घेणाऱ्या सभासदाच्या खात्यावर पुरेसे शेअर्स उपलब्ध नसल्याने (चालू शेअर्स: {toAccount.TotalShareCount}) हे हस्तांतरण रद्द करता येत नाही.");
                    }

                    // 1. Revert Share Account Balances
                    fromAccount.TotalShareCount += outTxn.NumberOfShares;
                    fromAccount.TotalShareAmount += outTxn.Amount;
                    _context.Entry(fromAccount).State = EntityState.Modified;

                    toAccount.TotalShareCount -= inTxn.NumberOfShares;
                    toAccount.TotalShareAmount -= inTxn.Amount;
                    _context.Entry(toAccount).State = EntityState.Modified;

                    // 2. Revert Share Certificates
                    var transfereeCerts = await _context.ShareCertificates
                        .Where(c => c.ShareAccountId == toAccount.ShareAccountId && c.Status == "Active" && c.NumberOfShares == inTxn.NumberOfShares)
                        .OrderByDescending(c => c.CertificateId)
                        .ToListAsync();

                    if (transfereeCerts.Any())
                    {
                        var certToCancel = transfereeCerts.First();
                        if (false) certToCancel.Status = "Cancelled";
                        var certPrints = await _context.ShareCertificatePrintHistories.Where(p => p.CertificateId == certToCancel.CertificateId).ToListAsync();
                        if (certPrints.Any()) _context.ShareCertificatePrintHistories.RemoveRange(certPrints);
                        _context.ShareCertificates.Remove(certToCancel);
                        if (false)
                        {
                            certToCancel.CancellationReason = $"Transfer Reversal: Cancelled transfer from Member ID {fromAccount.MemberId}";
                            certToCancel.ModifiedDate = DateTime.UtcNow;
                            _context.Entry(certToCancel).State = EntityState.Modified;
                        }
                    }

                    // Restore Transferor's certificate if any marked as Transferred
                    var transferorCerts = await _context.ShareCertificates
                        .Where(c => c.ShareAccountId == fromAccount.ShareAccountId && c.Status == "Transferred")
                        .OrderByDescending(c => c.CertificateId)
                        .ToListAsync();

                    if (transferorCerts.Any())
                    {
                        var certToRestore = transferorCerts.First();
                        certToRestore.Status = "Active";
                        certToRestore.CancellationReason = null;
                        certToRestore.ModifiedDate = DateTime.UtcNow;
                        _context.Entry(certToRestore).State = EntityState.Modified;
                    }

                    // 3. Cancel Journal Voucher
                    if (targetTxn.VoucherId.HasValue)
                    {
                        var jv = await _context.Vouchers.FindAsync(targetTxn.VoucherId.Value);
                        if (jv != null)
                        {
                            jv.Status = "Cancelled";
                            jv.Narration = $"[CANCELLED / REVERSED] {jv.Narration}";
                            _context.Entry(jv).State = EntityState.Modified;
                        }
                    }

                    // 4. Remove or mark Transactions
                    _context.ShareTransactions.RemoveRange(pairedTxns);
                }
                else
                {
                    // Fallback for single transaction
                    var acc = await _context.ShareAccounts.FindAsync(targetTxn.ShareAccountId);
                    if (acc != null)
                    {
                        if (targetTxn.TransactionType == "Transfer-Out")
                        {
                            acc.TotalShareCount += targetTxn.NumberOfShares;
                            acc.TotalShareAmount += targetTxn.Amount;
                        }
                        else if (targetTxn.TransactionType == "Transfer-In")
                        {
                            acc.TotalShareCount -= targetTxn.NumberOfShares;
                            acc.TotalShareAmount -= targetTxn.Amount;
                        }
                        _context.Entry(acc).State = EntityState.Modified;
                    }
                    _context.ShareTransactions.Remove(targetTxn);
                }

                await _context.SaveChangesAsync();
                await dbTransaction.CommitAsync();

                return Ok(new { message = "शेअर हस्तांतरण नोंद यशस्वीरित्या रद्द (Reversed) करण्यात आली आहे!" });
            }
            catch (Exception ex)
            {
                await dbTransaction.RollbackAsync();
                return StatusCode(500, $"रद्दीकरण प्रक्रिया अयशस्वी: {ex.Message}");
            }
        }

        // GET: api/ShareAccounts/Transactions/Member/5 or api/ShareAccounts/TransactionsByMember/5
        [HttpGet("Transactions/Member/{memberId}")]
        [HttpGet("TransactionsByMember/{memberId}")]
        public async Task<IActionResult> GetMemberTransactions(int memberId)
        {
            var sessionCutoffEnd = User.ResolveSessionCutoffEnd(Request);
            var account = await _context.ShareAccounts
                .AsNoTracking()
                .AsSplitQuery()
                .Include(s => s.Customer)
                .Include(s => s.Member)
                .FirstOrDefaultAsync(s => s.MemberId == memberId);
            if (account == null || (sessionCutoffEnd.HasValue && account.OpeningDate > sessionCutoffEnd.Value))
            {
                return Ok(new List<object>());
            }

            var txQ = _context.ShareTransactions
                .Include(t => t.Voucher)
                    .ThenInclude(v => v!.VoucherDetails)
                        .ThenInclude(vd => vd.Ledger)
                .Where(t => t.ShareAccountId == account.ShareAccountId);
            if (sessionCutoffEnd.HasValue)
            {
                var cutoff = sessionCutoffEnd.Value;
                txQ = txQ.Where(t => t.TransactionDate <= cutoff);
            }
            var transactions = await txQ
                .OrderByDescending(t => t.TransactionDate)
                .ThenByDescending(t => t.TransactionId)
                .Select(t => new
                {
                    t.TransactionId,
                    t.ShareAccountId,
                    MemberId = account.MemberId,
                    MemberCode = account.Member != null ? account.Member.MemberCode : "",
                    MemberName = account.Customer != null ? (account.Customer.FirstName + " " + account.Customer.LastName).Trim() :
                        (account.Member != null && account.Member.Customer != null ? (account.Member.Customer.FirstName + " " + account.Member.Customer.LastName).Trim() : ""),
                    AccountNo = account.AccountNo,
                    t.TransactionDate,
                    t.TransactionType,
                    t.NumberOfShares,
                    t.Amount,
                    t.Narration,
                    t.VoucherId,
                    VoucherNo = t.Voucher != null ? t.Voucher.VoucherNo : null,
                    VoucherType = t.Voucher != null ? t.Voucher.VoucherType : null,
                    VoucherStatus = t.Voucher != null ? t.Voucher.Status : null,
                    PaymentMode = t.Voucher != null && t.Voucher.VoucherDetails != null && t.Voucher.VoucherDetails.Any(vd => vd.DrCr == "Dr" && vd.Ledger != null)
                        ? t.Voucher.VoucherDetails.First(vd => vd.DrCr == "Dr").Ledger!.LedgerName
                        : "रोख"
                })
                .ToListAsync();

            return Ok(transactions);
        }

        // GET: api/ShareAccounts/AllTransactions
        [HttpGet("AllTransactions")]
        public async Task<IActionResult> GetAllTransactions([FromQuery] int? branchId, [FromQuery] string? type, [FromQuery] DateTime? fromDate, [FromQuery] DateTime? toDate, [FromQuery] int? page = null, [FromQuery] int? pageSize = null)
        {
            toDate = Helpers.UserContextExtensions.ResolveReportUpperBoundToday(toDate);
            var query = _context.ShareTransactions
                .AsNoTracking()
                .AsSplitQuery()
                .Include(t => t.ShareAccount)
                    .ThenInclude(s => s!.Member)
                        .ThenInclude(m => m!.Customer)
                .Include(t => t.ShareAccount)
                    .ThenInclude(s => s!.Customer)
                .Include(t => t.Customer)
                .Include(t => t.Voucher)
                .Where(t => t.TransactionType != "OpeningBalance")
                .AsQueryable();

            if (branchId.HasValue && branchId.Value > 0)
            {
                query = query.Where(t => t.ShareAccount != null && t.ShareAccount.Member != null && t.ShareAccount.Member.BranchID == branchId.Value);
            }

            if (!string.IsNullOrWhiteSpace(type) && type != "All")
            {
                query = query.Where(t => t.TransactionType == type);
            }

            if (fromDate.HasValue)
            {
                query = query.Where(t => t.TransactionDate >= fromDate.Value.Date);
            }

            if (toDate.HasValue)
            {
                query = query.Where(t => t.TransactionDate <= toDate.Value.Date);
            }

            int totalCount = await query.CountAsync();
            Response.Headers["X-Total-Count"] = totalCount.ToString();

            var ordered = query
                .OrderByDescending(t => t.TransactionDate)
                .ThenByDescending(t => t.TransactionId)
                .AsQueryable();

            if (pageSize.HasValue && pageSize.Value > 0 && pageSize.Value < 10000)
            {
                int p = Math.Max(1, page ?? 1);
                ordered = ordered.Skip((p - 1) * pageSize.Value).Take(pageSize.Value);
            }
            else if (!pageSize.HasValue)
            {
                ordered = ordered.Take(1000);
            }

            var transactions = await ordered
                .Select(t => new
                {
                    t.TransactionId,
                    t.ShareAccountId,
                    MemberId = t.ShareAccount != null ? t.ShareAccount.MemberId : 0,
                    MemberCode = t.ShareAccount != null && t.ShareAccount.Member != null ? t.ShareAccount.Member.MemberCode : "",
                    MemberName = t.Customer != null ? $"{t.Customer.FirstName} {t.Customer.LastName}".Trim() :
                        (t.ShareAccount != null && t.ShareAccount.Customer != null ? $"{t.ShareAccount.Customer.FirstName} {t.ShareAccount.Customer.LastName}".Trim() :
                        (t.ShareAccount != null && t.ShareAccount.Member != null && t.ShareAccount.Member.Customer != null ? $"{t.ShareAccount.Member.Customer.FirstName} {t.ShareAccount.Member.Customer.LastName}".Trim() : "अज्ञात")),
                    AccountNo = t.ShareAccount != null ? t.ShareAccount.AccountNo : "",
                    t.TransactionDate,
                    t.TransactionType,
                    t.NumberOfShares,
                    t.Amount,
                    t.Narration,
                    t.VoucherId,
                    VoucherNo = t.Voucher != null ? t.Voucher.VoucherNo : null,
                    VoucherStatus = t.Voucher != null ? t.Voucher.Status : null
                })
                .ToListAsync();

            return Ok(transactions);
        }

        public class CancelAllotmentRequest
        {
            public string Reason { get; set; } = string.Empty;
        }

        // POST: api/ShareAccounts/CancelAllotment/5
        [HttpPost("CancelAllotment/{transactionId}")]
        [HttpPost("Transactions/{transactionId:int}/Cancel")]
        public async Task<IActionResult> CancelAllotment(int transactionId, [FromBody] CancelAllotmentRequest request)
        {
            var preCheckAllot = await _context.ShareTransactions
                .AsNoTracking()
                .Include(t => t.Voucher)
                .FirstOrDefaultAsync(t => t.TransactionId == transactionId);

            if (preCheckAllot == null) return NotFound("शेअर व्यवहार नोंद सापडली नाही.");
            if (preCheckAllot.TransactionType != "Allotment")
            {
                return BadRequest("फक्त शेअर वाटप (Allotment) नोंदीच या पर्यायातून रद्द करता येतात.");
            }

            int cancelAllotBranchId = preCheckAllot.Voucher?.BranchID ?? User.GetOperatingBranchId();
            DateTime cancelAllotDate = preCheckAllot.Voucher?.VoucherDate ?? preCheckAllot.TransactionDate;
            string? cancelAllotGuardErr = await Helpers.TransactionDateGuardHelper.ValidateOpenBranchDateAsync(
                _context,
                cancelAllotBranchId > 0 ? cancelAllotBranchId : 1,
                cancelAllotDate,
                "शेअर्स व्यवहार रद्द करणे");
            if (cancelAllotGuardErr != null)
            {
                return BadRequest(new { message = cancelAllotGuardErr });
            }

            if (preCheckAllot.VoucherId.HasValue && preCheckAllot.VoucherId.Value > 0)
            {
                if (preCheckAllot.Voucher != null && preCheckAllot.Voucher.Status == "Approved")
                {
                    return BadRequest(new { message = "मंजूर (Approved) शेअर वाटप व्हाउचर थेट रद्द/डिलीट करता येत नाही. प्रथम व्हाउचर पासिंगमधून संबंधित व्हाउचर अन-पास (Unpass) करा." });
                }

                var (uid, uname, bid) = GetCurrentUserContext();
                string reasonText = !string.IsNullOrWhiteSpace(request?.Reason)
                    ? request.Reason.Trim()
                    : "शेअर वाटप नोंद रद्द / Hard Delete (CancelAllotment)";

                var delRes = await _rollbackService.DeleteVoucherWithRollbackAsync(
                    preCheckAllot.VoucherId.Value,
                    new Services.VoucherDeleteRequestContext
                    {
                        UserId = uid,
                        Username = uname,
                        UserRole = User.FindFirst(ClaimTypes.Role)?.Value ?? "Admin",
                        UserBranchId = bid,
                        IsHeadOfficeAdmin = User.IsHeadOfficeAdmin(),
                        Reason = reasonText,
                        ActionSource = "SHARE_ALLOTMENT_HARD_DELETE",
                        ClientIpAddress = HttpContext?.Connection?.RemoteIpAddress?.ToString()
                    });

                if (!delRes.Success)
                {
                    return StatusCode(delRes.HttpStatusCode, new { message = delRes.Message });
                }

                InvalidateCustomerAndShareCache();
                return Ok(new { message = $"शेअर वाटप नोंद (शेअर्स: {preCheckAllot.NumberOfShares}, रक्कम: ₹{preCheckAllot.Amount:F2}) व संलग्न व्हाउचर पूर्णपणे डिलीट व पूर्ववत करण्यात आले!" });
            }

            return await CancelLegacyUnlinkedAllotmentAsync(transactionId, request ?? new CancelAllotmentRequest());
        }

        private async Task<IActionResult> CancelLegacyUnlinkedAllotmentAsync(int transactionId, CancelAllotmentRequest request)
        {
            using var dbTransaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var txn = await _context.ShareTransactions
                    .Include(t => t.ShareAccount)
                        .ThenInclude(s => s!.Member)
                    .Include(t => t.Voucher)
                        .ThenInclude(v => v!.VoucherDetails)
                    .FirstOrDefaultAsync(t => t.TransactionId == transactionId);

                if (txn == null) return NotFound("शेअर व्यवहार नोंद सापडली नाही.");

                if (txn.TransactionType != "Allotment")
                {
                    return BadRequest("फक्त शेअर वाटप (Allotment) नोंदीच या पर्यायातून रद्द करता येतात.");
                }

                var account = txn.ShareAccount;
                if (account == null)
                {
                    account = await _context.ShareAccounts.FindAsync(txn.ShareAccountId);
                }

                if (account == null)
                {
                    return BadRequest("संबंधित शेअर खाते सापडले नाही.");
                }

                if (account.TotalShareCount < txn.NumberOfShares)
                {
                    return BadRequest($"सभासदाच्या खात्यावर चालू शेअर्स {account.TotalShareCount} आहेत, जे रद्द करावयाच्या {txn.NumberOfShares} शेअर्सपेक्षा कमी असल्याने हे वाटप रद्द करता येत नाही.");
                }

                // 1. Rollback Share Account Totals
                account.TotalShareCount -= txn.NumberOfShares;
                account.TotalShareAmount -= txn.Amount;
                _context.Entry(account).State = EntityState.Modified;

                // 2. Find and Cancel matching Share Certificate
                var certs = await _context.ShareCertificates
                    .Where(c => c.ShareAccountId == account.ShareAccountId && (c.Status == "Active" || c.Status == "PendingApproval") && c.NumberOfShares == txn.NumberOfShares)
                    .OrderByDescending(c => c.CertificateId)
                    .ToListAsync();

                if (certs.Any())
                {
                    var certToCancel = certs.First();
                    if (false) certToCancel.Status = "Cancelled";
                    var certPrints = await _context.ShareCertificatePrintHistories.Where(p => p.CertificateId == certToCancel.CertificateId).ToListAsync();
                    if (certPrints.Any()) _context.ShareCertificatePrintHistories.RemoveRange(certPrints);
                    _context.ShareCertificates.Remove(certToCancel);
                    if (false)
                    {
                        certToCancel.CancellationReason = $"Allotment Cancelled: {request.Reason}";
                        certToCancel.ModifiedDate = DateTime.UtcNow;
                        _context.Entry(certToCancel).State = EntityState.Modified;
                    }
                }

                // 3. Cancel or Reverse Accounting Voucher
                if (txn.VoucherId.HasValue)
                {
                    var vch = await _context.Vouchers
                        .Include(v => v.VoucherDetails)
                        .FirstOrDefaultAsync(v => v.VoucherID == txn.VoucherId.Value);

                    if (vch != null)
                    {
                        vch.Status = "Cancelled";
                        vch.Narration = $"[CANCELLED / REVERSED - {request.Reason}] {vch.Narration}";
                        _context.Entry(vch).State = EntityState.Modified;

                        // If it affected a Saving account (Transfer mode), refund / reverse saving balance
                        if (vch.VoucherType == "Journal")
                        {
                            var savingDr = vch.VoucherDetails.FirstOrDefault(vd => vd.DrCr == "Dr");
                            if (savingDr != null)
                            {
                                var savAcc = await _context.SavingAccountMasters.FirstOrDefaultAsync(s => s.LedgerID == savingDr.LedgerID);
                                if (savAcc != null)
                                {
                                    savAcc.CurrentBalance += txn.Amount;
                                    _context.Entry(savAcc).State = EntityState.Modified;

                                    _context.SavingTransactions.Add(new SavingTransaction
                                    {
                                        SavingAccountID = savAcc.SavingAccountID,
                                        CustomerID = savAcc.CustomerID,
                                        BranchID = savAcc.BranchID,
                                        TransactionDate = DateTime.Today,
                                        TransactionType = "Deposit",
                                        PaymentMode = "Transfer",
                                        Amount = txn.Amount,
                                        BalanceAfterTxn = savAcc.CurrentBalance,
                                        Narration = $"शेअर वाटप रद्दीकरण परतावा (Share Allotment Cancellation Reversal): {request.Reason}",
                                        VoucherNo = vch.VoucherNo,
                                        CreatedBy = 1,
                                        CreatedOn = DateTime.Now
                                    });
                                }
                            }
                        }
                    }
                }

                // 4. Remove Transaction & purge 0-share ShareAccount + orphan Member if no shares remain
                int cancelledAccId = account.ShareAccountId;
                int cancelledMemId = account.MemberId;
                _context.ShareTransactions.Remove(txn);
                await _context.SaveChangesAsync();

                if (account.TotalShareCount <= 0)
                {
                    await ShareCleanupHelper.PurgeZeroShareAccountAndOrphanMemberAsync(
                        _context,
                        cancelledAccId,
                        cancelledMemId,
                        reseedIdentities: true);
                }

                await dbTransaction.CommitAsync();
                InvalidateCustomerAndShareCache();

                return Ok(new { message = $"शेअर वाटप नोंद (शेअर्स: {txn.NumberOfShares}, रक्कम: ₹{txn.Amount:F2}) यशस्वीरित्या रद्द व पूर्णपणे डिलीट करण्यात आली!" });
            }
            catch (Exception ex)
            {
                await dbTransaction.RollbackAsync();
                return StatusCode(500, $"रद्दीकरण प्रक्रिया अयशस्वी: {ex.Message}");
            }
        }

        public class UpdateTransactionRequest
        {
            public DateTime? TransactionDate { get; set; }
            public string? Narration { get; set; }
            public string? EditReason { get; set; }
        }

        // PUT: api/ShareAccounts/UpdateTransaction/5
        [HttpPut("UpdateTransaction/{transactionId}")]
        [HttpPut("Transactions/{transactionId:int}")]
        public async Task<IActionResult> UpdateTransaction(int transactionId, [FromBody] UpdateTransactionRequest request)
        {
            try
            {
                var txn = await _context.ShareTransactions
                    .Include(t => t.Voucher)
                    .FirstOrDefaultAsync(t => t.TransactionId == transactionId);

                if (txn == null) return NotFound("शेअर व्यवहार नोंद सापडली नाही.");

                int updateTxnBranchId = txn.Voucher?.BranchID ?? User.GetOperatingBranchId();
                int effUpdateBranchId = updateTxnBranchId > 0 ? updateTxnBranchId : 1;
                string? updateTxnGuardErr = await Helpers.TransactionDateGuardHelper.ValidateOpenBranchDateAsync(
                    _context,
                    effUpdateBranchId,
                    txn.TransactionDate,
                    "शेअर्स व्यवहार अद्ययावत करणे");
                if (updateTxnGuardErr == null && request.TransactionDate.HasValue && request.TransactionDate.Value.Date != txn.TransactionDate.Date)
                {
                    updateTxnGuardErr = await Helpers.TransactionDateGuardHelper.ValidateOpenBranchDateAsync(
                        _context,
                        effUpdateBranchId,
                        request.TransactionDate.Value,
                        "शेअर्स व्यवहार अद्ययावत करणे");
                }
                if (updateTxnGuardErr != null)
                {
                    return BadRequest(new { message = updateTxnGuardErr });
                }

                if (request.TransactionDate.HasValue)
                {
                    txn.TransactionDate = request.TransactionDate.Value.Date;
                }

                if (!string.IsNullOrWhiteSpace(request.Narration))
                {
                    var baseNarration = request.Narration.Trim();
                    if (!string.IsNullOrWhiteSpace(request.EditReason))
                    {
                        baseNarration = $"{baseNarration} (दुरुस्ती: {request.EditReason.Trim()})";
                    }
                    txn.Narration = baseNarration;
                }
                else if (!string.IsNullOrWhiteSpace(request.EditReason))
                {
                    txn.Narration = $"{txn.Narration} (दुरुस्ती: {request.EditReason.Trim()})";
                }

                if (txn.Voucher != null)
                {
                    if (request.TransactionDate.HasValue)
                    {
                        txn.Voucher.VoucherDate = request.TransactionDate.Value.Date;
                    }
                    if (!string.IsNullOrWhiteSpace(request.Narration))
                    {
                        var currentNarration = txn.Voucher.Narration ?? "";
                        var reasonPart = !string.IsNullOrWhiteSpace(request.EditReason) ? $" [कारण: {request.EditReason.Trim()}]" : "";
                        txn.Voucher.Narration = $"{currentNarration.Split(" - Edited:")[0]} - Edited: {request.Narration}{reasonPart}".Trim();
                    }
                    else if (!string.IsNullOrWhiteSpace(request.EditReason))
                    {
                        txn.Voucher.Narration = $"{txn.Voucher.Narration} [कारण: {request.EditReason.Trim()}]";
                    }
                    _context.Entry(txn.Voucher).State = EntityState.Modified;
                }

                _context.Entry(txn).State = EntityState.Modified;
                await _context.SaveChangesAsync();

                return Ok(new { message = "व्यवहार तपशील यशस्वीरित्या अद्ययावत केला!" });
            }
            catch (Exception ex)
            {
                return StatusCode(500, $"अद्ययावत करताना त्रुटी: {ex.Message}");
            }
        }

        // GET: api/ShareAccounts/by-voucher/{voucherId}
        [HttpGet("by-voucher/{voucherId}")]
        public async Task<IActionResult> GetByVoucher(int voucherId)
        {
            var voucher = await _context.Vouchers
                .AsNoTracking()
                .AsSplitQuery()
                .Include(v => v.VoucherDetails)
                    .ThenInclude(vd => vd.Ledger)
                .FirstOrDefaultAsync(v => v.VoucherID == voucherId);

            if (voucher == null)
            {
                return NotFound(new { message = "व्हाउचर सापडले नाही." });
            }

            var txns = await _context.ShareTransactions
                .AsNoTracking()
                .AsSplitQuery()
                .Include(t => t.ShareAccount)
                    .ThenInclude(s => s!.Member)
                        .ThenInclude(m => m!.Customer)
                .Include(t => t.ShareAccount)
                    .ThenInclude(s => s!.Customer)
                .Where(t => t.VoucherId == voucherId)
                .ToListAsync();

            var outTxn = txns.FirstOrDefault(t => t.TransactionType == "Transfer-Out");
            var inTxn = txns.FirstOrDefault(t => t.TransactionType == "Transfer-In");
            var mainTxn = txns.FirstOrDefault();

            int? memberId = null;
            if (mainTxn != null && mainTxn.ShareAccount != null)
            {
                memberId = mainTxn.ShareAccount.MemberId;
            }
            else
            {
                var vdWithMember = voucher.VoucherDetails?.FirstOrDefault(vd => vd.MemberID.HasValue && vd.MemberID > 0);
                if (vdWithMember != null) memberId = vdWithMember.MemberID;
            }

            Member? member = null;
            ShareAccount? shareAccount = null;
            if (memberId.HasValue && memberId.Value > 0)
            {
                member = await _context.Members.Include(m => m.Customer).FirstOrDefaultAsync(m => m.MemberID == memberId.Value);
                shareAccount = await _context.ShareAccounts.Include(s => s.Certificates).FirstOrDefaultAsync(s => s.MemberId == memberId.Value);
            }

            var cert = shareAccount?.Certificates?.OrderByDescending(c => c.CertificateId).FirstOrDefault();
            bool isTransfer = outTxn != null || inTxn != null || voucher.Narration?.Contains("हस्तांतरण") == true;
            var bankVd = voucher.VoucherDetails?.FirstOrDefault(vd => vd.Ledger != null && Helpers.BankLedgerHelper.IsBankAccountType(vd.Ledger.AccountType));
            string resolvedPaymentMode = bankVd != null
                ? "Bank"
                : (voucher.VoucherType == "Journal" ? "Transfer" : (voucher.VoucherType == "Receipt" ? "Cash" : "Payment"));

            decimal byVoucherFaceVal = await Helpers.ShareLedgerHelper.GetEffectiveShareFaceValueAsync(
                _context,
                memberType: member?.MembershipType,
                shareAccountId: shareAccount?.ShareAccountId);

            var result = new
            {
                voucher = new
                {
                    voucher.VoucherID,
                    voucher.VoucherNo,
                    voucher.VoucherDate,
                    voucher.VoucherType,
                    voucher.Status,
                    voucher.Narration,
                    voucher.TotalAmount
                },
                canPass = voucher.Status == "Pending" || voucher.Status == "Draft" || voucher.Status != "Approved",
                transaction = mainTxn != null ? new
                {
                    mainTxn.TransactionId,
                    mainTxn.TransactionDate,
                    mainTxn.TransactionType,
                    mainTxn.NumberOfShares,
                    mainTxn.Amount,
                    mainTxn.Narration
                } : null,
                shareAccount = shareAccount != null ? new
                {
                    shareAccount.ShareAccountId,
                    shareAccount.AccountNo,
                    shareAccount.TotalShareCount,
                    shareAccount.TotalShareAmount
                } : null,
                member = member != null ? new
                {
                    member.MemberID,
                    member.MemberCode,
                    member.LegacyMemberNo,
                    FullName = member.Customer != null ? $"{member.Customer.FirstName} {member.Customer.LastName}".Trim() : member.MemberCode,
                    Mobile = member.Customer?.MobileNo,
                    Address = member.Customer?.Address
                } : null,
                certificate = cert != null ? new
                {
                    cert.CertificateId,
                    cert.CertificateNo,
                    cert.FromShareNo,
                    cert.ToShareNo,
                    cert.NumberOfShares,
                    cert.FaceValue
                } : null,
                isTransfer,
                fromMember = outTxn?.ShareAccount?.Member != null ? new
                {
                    outTxn.ShareAccount.Member.MemberID,
                    outTxn.ShareAccount.Member.MemberCode,
                    FullName = outTxn.ShareAccount.Member.Customer != null ? $"{outTxn.ShareAccount.Member.Customer.FirstName} {outTxn.ShareAccount.Member.Customer.LastName}".Trim() : outTxn.ShareAccount.Member.MemberCode
                } : null,
                toMember = inTxn?.ShareAccount?.Member != null ? new
                {
                    inTxn.ShareAccount.Member.MemberID,
                    inTxn.ShareAccount.Member.MemberCode,
                    FullName = inTxn.ShareAccount.Member.Customer != null ? $"{inTxn.ShareAccount.Member.Customer.FirstName} {inTxn.ShareAccount.Member.Customer.LastName}".Trim() : inTxn.ShareAccount.Member.MemberCode
                } : null,
                numberOfShares = mainTxn?.NumberOfShares ?? (byVoucherFaceVal > 0m ? (int)Math.Round(voucher.TotalAmount / byVoucherFaceVal, 0, MidpointRounding.AwayFromZero) : 0),
                amount = voucher.TotalAmount,
                paymentMode = resolvedPaymentMode,
                bankLedgerId = bankVd?.LedgerID
            };

            return Ok(result);
        }
    }
}
