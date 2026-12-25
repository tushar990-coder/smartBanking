using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Bhisi.Api.Helpers;

namespace Bhisi.Api.Controllers
{
    [Authorize]
    [Route("api/[controller]")]
    [ApiController]
    public class LoanCollectionsController : ControllerBase
    {
        private readonly AppDbContext _context;
        private readonly Services.VoucherRollbackAndDeleteService _rollbackService;
        private readonly IMemoryCache? _cache;

        public LoanCollectionsController(
            AppDbContext context,
            Services.VoucherRollbackAndDeleteService rollbackService,
            IMemoryCache? cache = null)
        {
            _context = context;
            _rollbackService = rollbackService;
            _cache = cache;
        }

        private (int? userId, string userRole, int userBranchId, bool isHOUser) GetCurrentUserInfo()
        {
            var user = HttpContext?.User;
            string? roleClaim = user?.FindFirst(ClaimTypes.Role)?.Value 
                ?? user?.FindFirst("role")?.Value;
            string? branchClaim = user?.FindFirst("BranchID")?.Value 
                ?? user?.FindFirst("branchId")?.Value 
                ?? user?.FindFirst("branch")?.Value;
            string? idClaim = user?.FindFirst(ClaimTypes.NameIdentifier)?.Value 
                ?? user?.FindFirst("id")?.Value 
                ?? user?.FindFirst("userId")?.Value;

            int.TryParse(idClaim, out int uid);
            int.TryParse(branchClaim, out int branchId);
            if (branchId <= 0) branchId = 1;

            string role = roleClaim ?? "User";
            bool isHO = user.IsHeadOfficeAdmin();

            return (uid > 0 ? uid : (int?)null, role, branchId, isHO);
        }

        public const string FeeIncomeLedgersCacheKey = "loan_collections_fee_income_ledgers_v1";
        public const string PersonalControlLedgerIdsCacheKey = "loan_collections_personal_control_ledger_ids_v1";

        public static void InvalidateFeeLedgerCache(IMemoryCache? cache)
        {
            if (cache == null) return;
            cache.Remove(FeeIncomeLedgersCacheKey);
            cache.Remove(PersonalControlLedgerIdsCacheKey);
        }

        private async Task<HashSet<int>> GetPersonalOrControlLedgerIdsAsync()
        {
            const string cacheKey = PersonalControlLedgerIdsCacheKey;
            if (_cache != null && _cache.TryGetValue(cacheKey, out HashSet<int>? cachedBlocked) && cachedBlocked != null)
            {
                return cachedBlocked;
            }

            var blocked = new HashSet<int>();

            void AddId(int? id)
            {
                if (id.HasValue && id.Value > 0) blocked.Add(id.Value);
            }

            foreach (var r in await _context.LoanRates.AsNoTracking().Select(r => new { r.LoanLedgerID, r.ReceivableInterestLedgerID }).ToListAsync())
            { AddId(r.LoanLedgerID); AddId(r.ReceivableInterestLedgerID); }

            foreach (var f in await _context.FdSchemes.AsNoTracking().Select(f => new { f.FdLiabilityLedgerID, f.InterestPayableLedgerID }).ToListAsync())
            { AddId(f.FdLiabilityLedgerID); AddId(f.InterestPayableLedgerID); }

            foreach (var r in await _context.RdSchemes.AsNoTracking().Select(r => new { r.RdLiabilityLedgerID, r.InterestPayableLedgerID }).ToListAsync())
            { AddId(r.RdLiabilityLedgerID); AddId(r.InterestPayableLedgerID); }

            foreach (var p in await _context.PigmySchemes.AsNoTracking().Select(p => new { p.PigmyLiabilityLedgerID, p.InterestPayableLedgerID }).ToListAsync())
            { AddId(p.PigmyLiabilityLedgerID); AddId(p.InterestPayableLedgerID); }

            foreach (var s in await _context.SavingInterestSettings.AsNoTracking().Select(s => new { s.LedgerID, s.SavingLiabilityLedgerID, s.InterestPayableLedgerID }).ToListAsync())
            { AddId(s.LedgerID); AddId(s.SavingLiabilityLedgerID); AddId(s.InterestPayableLedgerID); }

            foreach (var s in await _context.ShareSchemes.AsNoTracking().Select(s => new { s.ShareCapitalLedgerID, s.DividendPayableLedgerID }).ToListAsync())
            { AddId(s.ShareCapitalLedgerID); AddId(s.DividendPayableLedgerID); }

            foreach (var l in await _context.LockerTypes.AsNoTracking().Select(l => l.DepositLiabilityLedgerID).ToListAsync())
                AddId(l);

            foreach (var i in await _context.InvestmentSchemes.AsNoTracking().Select(i => new { i.InvestmentAssetLedgerID, i.InterestReceivableLedgerID }).ToListAsync())
            { AddId(i.InvestmentAssetLedgerID); AddId(i.InterestReceivableLedgerID); }

            foreach (var id in await _context.SavingAccountMasters.AsNoTracking().Select(s => s.LedgerID).Distinct().ToListAsync())
                if (id > 0) blocked.Add(id);

            foreach (var id in await _context.SansthaBorrowings.AsNoTracking().Select(b => b.BorrowingLiabilityLedgerID).Distinct().ToListAsync())
                if (id > 0) blocked.Add(id);

            foreach (var id in await _context.CustomerOpeningBalances.AsNoTracking().Select(o => o.LedgerID).Distinct().ToListAsync())
                if (id > 0) blocked.Add(id);

            foreach (var id in await _context.MemberOpeningBalances.AsNoTracking().Select(o => o.LedgerID).Distinct().ToListAsync())
                if (id > 0) blocked.Add(id);

            _cache?.Set(cacheKey, blocked, TimeSpan.FromMinutes(5));
            return blocked;
        }

        private static bool IsStrictIncomeFeeLedger(Ledger ledger, HashSet<int> personalControlIds, out string errorMessage)
        {
            errorMessage = string.Empty;
            if (ledger == null || !ledger.IsActive)
            {
                errorMessage = "निवडलेले इतर वसूल खाते डेटाबेसमध्ये सक्रिय आढळले नाही.";
                return false;
            }

            if (Helpers.BankLedgerHelper.IsCashLedger(ledger)
                || Helpers.BankLedgerHelper.IsBankLedger(ledger)
                || Helpers.BankLedgerHelper.IsBankAccountType(ledger.AccountType))
            {
                errorMessage = $"'{ledger.LedgerName}' हे रोख/बँक खाते आहे. इतर वसुलीमध्ये फक्त उत्पन्नाची खाती वापरता येतात.";
                return false;
            }

            if (personalControlIds.Contains(ledger.LedgerID))
            {
                errorMessage = $"'{ledger.LedgerName}' ({ledger.LedgerID}) हे वैयक्तिक / ठेव / कर्ज / भाग नियंत्रण खाते आहे. यादी व ताळेबंदामध्ये फरक पडू नये म्हणून इतर वसुलीत फक्त उत्पन्नाची खाती निवडा.";
                return false;
            }

            var reportType = (ledger.ReportType ?? string.Empty).Trim();
            if (reportType.Contains("ताळेबंद") || reportType.Contains("Balance Sheet", StringComparison.OrdinalIgnoreCase))
            {
                errorMessage = $"'{ledger.LedgerName}' ({ledger.LedgerID}) हे ताळेबंद खाते आहे. इतर वसुलीत फक्त नफातोटा पत्रकातील उत्पन्नाची खाती निवडा.";
                return false;
            }

            var groupNature = (ledger.AccountGroup?.NatureOfGroup ?? string.Empty).Trim();
            var accType = (ledger.AccountType ?? string.Empty).Trim();
            bool isIncomeGroup =
                string.Equals(groupNature, "Income", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(groupNature, "Revenue", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(groupNature, "उत्पन्न", StringComparison.OrdinalIgnoreCase) ||
                (string.IsNullOrEmpty(groupNature) && (
                    string.Equals(accType, "Income", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(accType, "Revenue", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(accType, "Direct Income", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(accType, "Indirect Income", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(accType, "उत्पन्न", StringComparison.OrdinalIgnoreCase)));

            if (!isIncomeGroup)
            {
                string groupLabel = ledger.AccountGroup?.GroupName ?? ledger.AccountType ?? "अज्ञात";
                errorMessage = $"'{ledger.LedgerName}' ({ledger.LedgerID}) हे '{groupLabel}' गटातील आहे. यादी व ताळेबंदात फरक टाळण्यासाठी इतर वसुलीत फक्त उत्पन्नाची खाती निवडा.";
                return false;
            }

            return true;
        }

        // GET: api/LoanCollections/fee-ledgers
        [HttpGet("fee-ledgers")]
        public async Task<ActionResult<IEnumerable<Ledger>>> GetFeeIncomeLedgers()
        {
            const string cacheKey = FeeIncomeLedgersCacheKey;
            if (_cache != null && _cache.TryGetValue(cacheKey, out List<Ledger>? cachedLedgers) && cachedLedgers != null)
            {
                return Ok(cachedLedgers);
            }

            var blockedControlIds = await GetPersonalOrControlLedgerIdsAsync();
            var allLedgers = await _context.Ledgers
                .AsNoTracking()
                .Include(l => l.AccountGroup)
                .Where(l => l.IsActive)
                .OrderBy(l => l.LedgerID)
                .ToListAsync();

            var validIncomeLedgers = allLedgers
                .Where(l => IsStrictIncomeFeeLedger(l, blockedControlIds, out _))
                .ToList();

            _cache?.Set(cacheKey, validIncomeLedgers, TimeSpan.FromMinutes(5));
            return Ok(validIncomeLedgers);
        }

        // GET: api/LoanCollections/today-summary?branchId=1&date=2026-12-13
        // Ultra-fast SQL aggregation replacing full-history pageSize=0 download on LoanCollectionMaster mount!
        [HttpGet("today-summary")]
        public async Task<ActionResult<object>> GetTodaySummary(
            [FromQuery] int? branchId = null,
            [FromQuery] DateTime? date = null)
        {
            var (_, _, userBranchId, isHOUser) = GetCurrentUserInfo();
            var sessionDate = User.GetSessionBusinessDate(Request);
            DateTime targetDay = (date ?? sessionDate ?? DateTime.Today).Date;
            DateTime dayEnd = targetDay.AddDays(1);

            var baseQ = _context.LoanCollections.AsNoTracking().AsQueryable();
            if (!isHOUser)
            {
                baseQ = baseQ.Where(c => c.BranchID == userBranchId);
            }
            else if (branchId.HasValue && branchId.Value > 0)
            {
                baseQ = baseQ.Where(c => c.BranchID == branchId.Value);
            }

            var sessionCutoffEnd = User.ResolveSessionCutoffEnd(Request);
            if (sessionCutoffEnd.HasValue)
            {
                var cutoff = sessionCutoffEnd.Value;
                baseQ = baseQ.Where(c => c.CollectionDate <= cutoff);
            }

            int totalCount = await baseQ.CountAsync();

            var todayRows = await baseQ
                .Where(c => c.CollectionDate >= targetDay && c.CollectionDate < dayEnd)
                .Select(c => new
                {
                    c.LoanCollectionID,
                    c.PaymentMode,
                    c.TotalAmountReceived
                })
                .ToListAsync();

            decimal cashTotal = 0m;
            decimal bankTotal = 0m;

            if (todayRows.Count > 0)
            {
                var todayIds = todayRows.Select(r => r.LoanCollectionID).ToList();
                var feeMap = await _context.LoanCollectionFees
                    .AsNoTracking()
                    .Where(f => todayIds.Contains(f.LoanCollectionID))
                    .GroupBy(f => f.LoanCollectionID)
                    .Select(g => new { LoanCollectionID = g.Key, FeeSum = g.Sum(x => x.Amount) })
                    .ToDictionaryAsync(x => x.LoanCollectionID, x => x.FeeSum);

                foreach (var r in todayRows)
                {
                    decimal feeAmt = feeMap.TryGetValue(r.LoanCollectionID, out var f) ? f : 0m;
                    decimal receiptAmt = r.TotalAmountReceived + feeAmt;
                    if (string.Equals(r.PaymentMode, "Cash", StringComparison.OrdinalIgnoreCase))
                        cashTotal += receiptAmt;
                    else
                        bankTotal += receiptAmt;
                }
            }

            return Ok(new
            {
                date = targetDay.ToString("yyyy-MM-dd"),
                todayCash = Math.Round(cashTotal, 2, MidpointRounding.AwayFromZero),
                todayBank = Math.Round(bankTotal, 2, MidpointRounding.AwayFromZero),
                todayCount = todayRows.Count,
                totalCount
            });
        }

        [HttpGet]
        public async Task<ActionResult<IEnumerable<LoanCollection>>> GetLoanCollections(
            [FromQuery] int? branchId = null,
            [FromQuery] int? page = null,
            [FromQuery] int? pageSize = null,
            [FromQuery] string? search = null,
            [FromQuery] DateTime? fromDate = null,
            [FromQuery] DateTime? toDate = null,
            [FromQuery] bool onlyWaivers = false,
            [FromQuery] bool ignoreSessionCutoff = false)
        {
            try
            {
                var (_, _, userBranchId, isHOUser) = GetCurrentUserInfo();

                var query = _context.LoanCollections
                    .AsNoTracking()
                    .AsSplitQuery()
                    .Include(c => c.Branch)
                    .Include(c => c.Voucher)
                    .Include(c => c.HomeBranchVoucher)
                    .Include(c => c.LoanAccount)
                        .ThenInclude(l => l!.Member)
                    .Include(c => c.LoanAccount)
                        .ThenInclude(l => l!.Customer)
                    .Include(c => c.LoanAccount)
                        .ThenInclude(l => l!.LoanRate)
                    .Include(c => c.LoanAccount)
                        .ThenInclude(l => l!.Branch)
                    .Include(c => c.Fees)
                        .ThenInclude(f => f.Ledger)
                    .AsQueryable();

                if (!isHOUser)
                {
                    // Non-HO users can only view collections where BranchID is their branch
                    query = query.Where(c => c.BranchID == userBranchId);
                }
                else if (branchId.HasValue && branchId.Value > 0)
                {
                    query = query.Where(c => c.BranchID == branchId.Value);
                }

                var sessionCutoffEnd = (ignoreSessionCutoff || onlyWaivers) ? (DateTime?)Helpers.UserContextExtensions.ResolveRealTodayCutoffEnd() : User.ResolveSessionCutoffEnd(Request);
                if (sessionCutoffEnd.HasValue)
                {
                    var cutoff = sessionCutoffEnd.Value;
                    query = query.Where(c => c.CollectionDate <= cutoff);
                }

                if (onlyWaivers)
                {
                    query = query.Where(c => c.IsOTS || c.InterestWaived > 0m || c.PenaltyWaived > 0m);
                }

                if (fromDate.HasValue)
                {
                    var fd = fromDate.Value.Date;
                    query = query.Where(c => c.CollectionDate >= fd);
                }
                if (toDate.HasValue)
                {
                    var tdEnd = (ignoreSessionCutoff || onlyWaivers)
                        ? Helpers.UserContextExtensions.CapAtRealToday(toDate.Value).AddDays(1)
                        : toDate.Value.Date.AddDays(1);
                    query = query.Where(c => c.CollectionDate < tdEnd);
                }
                if (!string.IsNullOrWhiteSpace(search))
                {
                    string s = search.Trim().ToLower();
                    query = query.Where(c =>
                        (c.ReceiptNo != null && c.ReceiptNo.ToLower().Contains(s)) ||
                        (c.LoanAccount != null && c.LoanAccount.LoanAccountNo != null && c.LoanAccount.LoanAccountNo.ToLower().Contains(s)) ||
                        (c.LoanAccount != null && c.LoanAccount.LegacyAccountNumber != null && c.LoanAccount.LegacyAccountNumber.ToLower().Contains(s)) ||
                        (c.LoanAccount != null && c.LoanAccount.Member != null && c.LoanAccount.Member.MemberCode != null && c.LoanAccount.Member.MemberCode.ToLower().Contains(s)) ||
                        (c.LoanAccount != null && c.LoanAccount.Customer != null && (
                            (c.LoanAccount.Customer.FirstName != null && c.LoanAccount.Customer.FirstName.ToLower().Contains(s)) ||
                            (c.LoanAccount.Customer.MiddleName != null && c.LoanAccount.Customer.MiddleName.ToLower().Contains(s)) ||
                            (c.LoanAccount.Customer.LastName != null && c.LoanAccount.Customer.LastName.ToLower().Contains(s)) ||
                            (((c.LoanAccount.Customer.FirstName ?? "") + " " + (c.LoanAccount.Customer.LastName ?? "")).ToLower().Contains(s)) ||
                            (((c.LoanAccount.Customer.FirstName ?? "") + " " + (c.LoanAccount.Customer.MiddleName ?? "") + " " + (c.LoanAccount.Customer.LastName ?? "")).ToLower().Contains(s)) ||
                            (c.LoanAccount.Customer.CIFNo != null && c.LoanAccount.Customer.CIFNo.ToLower().Contains(s))
                        )));
                }

                int totalCount = await query.CountAsync();
                Response.Headers["X-Total-Count"] = totalCount.ToString();

                query = query.OrderByDescending(c => c.CollectionDate).ThenByDescending(c => c.LoanCollectionID);

                if (pageSize.HasValue && (pageSize.Value <= 0 || pageSize.Value >= 10000))
                {
                    return await query.ToListAsync();
                }

                int p = page ?? 1;
                int ps = pageSize ?? 50;
                if (p < 1) p = 1;
                if (ps < 1 || ps > 5000) ps = 50;

                return await query.Skip((p - 1) * ps).Take(ps).ToListAsync();
            }
            catch (Exception ex)
            {
                Serilog.Log.Error(ex, "GetLoanCollections failure: {Message}", ex.Message);
                try
                {
                    var (_, _, userBranchId, isHOUser) = GetCurrentUserInfo();
                    var fallbackQuery = _context.LoanCollections
                        .AsNoTracking()
                        .AsSplitQuery()
                        .Include(c => c.Branch)
                        .Include(c => c.Voucher)
                        .Include(c => c.HomeBranchVoucher)
                        .Include(c => c.Fees)
                            .ThenInclude(f => f.Ledger)
                        .Include(c => c.LoanAccount)
                            .ThenInclude(l => l!.Customer)
                        .AsQueryable();

                    if (!isHOUser)
                    {
                        fallbackQuery = fallbackQuery.Where(c => c.BranchID == userBranchId);
                    }
                    else if (branchId.HasValue && branchId.Value > 0)
                    {
                        fallbackQuery = fallbackQuery.Where(c => c.BranchID == branchId.Value);
                    }

                    var fbCutoffEnd = User.ResolveSessionCutoffEnd(Request);
                    if (fbCutoffEnd.HasValue)
                    {
                        var cutoff = fbCutoffEnd.Value;
                        fallbackQuery = fallbackQuery.Where(c => c.CollectionDate <= cutoff);
                    }

                    if (onlyWaivers)
                    {
                        fallbackQuery = fallbackQuery.Where(c => c.IsOTS || c.InterestWaived > 0m || c.PenaltyWaived > 0m);
                    }
                    if (fromDate.HasValue)
                    {
                        var fd = fromDate.Value.Date;
                        fallbackQuery = fallbackQuery.Where(c => c.CollectionDate >= fd);
                    }
                    if (toDate.HasValue)
                    {
                        var tdEnd = toDate.Value.Date.AddDays(1);
                        fallbackQuery = fallbackQuery.Where(c => c.CollectionDate < tdEnd);
                    }
                    if (!string.IsNullOrWhiteSpace(search))
                    {
                        string s = search.Trim().ToLower();
                        fallbackQuery = fallbackQuery.Where(c =>
                            (c.ReceiptNo != null && c.ReceiptNo.ToLower().Contains(s)) ||
                            (c.LoanAccount != null && c.LoanAccount.LoanAccountNo != null && c.LoanAccount.LoanAccountNo.ToLower().Contains(s)) ||
                            (c.LoanAccount != null && c.LoanAccount.LegacyAccountNumber != null && c.LoanAccount.LegacyAccountNumber.ToLower().Contains(s)) ||
                            (c.LoanAccount != null && c.LoanAccount.Customer != null && (
                                (c.LoanAccount.Customer.FirstName != null && c.LoanAccount.Customer.FirstName.ToLower().Contains(s)) ||
                                (c.LoanAccount.Customer.LastName != null && c.LoanAccount.Customer.LastName.ToLower().Contains(s)) ||
                                (((c.LoanAccount.Customer.FirstName ?? "") + " " + (c.LoanAccount.Customer.LastName ?? "")).ToLower().Contains(s)) ||
                                (c.LoanAccount.Customer.CIFNo != null && c.LoanAccount.Customer.CIFNo.ToLower().Contains(s))
                            )));
                    }

                    int totalCount = await fallbackQuery.CountAsync();
                    Response.Headers["X-Total-Count"] = totalCount.ToString();

                    var orderedFallback = fallbackQuery.OrderByDescending(c => c.CollectionDate).ThenByDescending(c => c.LoanCollectionID);
                    if (pageSize.HasValue && (pageSize.Value <= 0 || pageSize.Value >= 10000))
                    {
                        return await orderedFallback.ToListAsync();
                    }

                    int p = page ?? 1;
                    int ps = pageSize ?? 50;
                    if (p < 1) p = 1;
                    if (ps < 1 || ps > 5000) ps = 50;

                    return await orderedFallback.Skip((p - 1) * ps).Take(ps).ToListAsync();
                }
                catch (Exception fallbackEx)
                {
                    Serilog.Log.Error(fallbackEx, "GetLoanCollections fallback failure: {Message}", fallbackEx.Message);
                    if (ex is InvalidOperationException) { return BadRequest(new { message = ex.Message }); }
                string detailedError = ex.InnerException?.Message ?? ex.Message;
                    return StatusCode(500, new { message = $"कर्ज वसुली नोंदी लोड करताना त्रुटी आली: {detailedError}" });
                }
            }
        }

        // GET: api/LoanCollections/next-receipt-no
        [HttpGet("next-receipt-no")]
        public async Task<ActionResult<object>> GetNextReceiptNo([FromQuery] int? branchId = null, [FromQuery] int? loanAccountId = null)
        {
            var (_, _, userBranchId, isHOUser) = GetCurrentUserInfo();
            int targetBranchId = (isHOUser && branchId.HasValue && branchId.Value > 0) ? branchId.Value : userBranchId;

            string nextNo = await GenerateNextReceiptNoAsync(targetBranchId);
            return Ok(new { receiptNo = nextNo });
        }

        private async Task<string> GenerateNextReceiptNoAsync(int targetBranchId)
        {
            var branch = await _context.Branches.FindAsync(targetBranchId);
            string branchCode = !string.IsNullOrWhiteSpace(branch?.BranchCode) ? branch.BranchCode.Trim() : "HQ";

            var activeYear = await Helpers.FinancialYearResolverHelper.ResolveActiveFinancialYearAsync(_context, null, null, User);
            string fy = Helpers.FinancialYearResolverHelper.FormatShortFyCode(activeYear, "26-27");

            int collectionCount = await _context.LoanCollections
                .CountAsync(c => c.BranchID == targetBranchId) + 1;

            string receiptNo = $"{branchCode}-REC-{fy}-{collectionCount:D5}";
            while (await _context.LoanCollections.AnyAsync(c => c.ReceiptNo == receiptNo))
            {
                collectionCount++;
                receiptNo = $"{branchCode}-REC-{fy}-{collectionCount:D5}";
            }

            return receiptNo;
        }

        [HttpPost]
        public async Task<ActionResult<LoanCollection>> PostLoanCollection(LoanCollection collection)
        {
            var (userId, userRole, userBranchId, isHOUser) = GetCurrentUserInfo();

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var loanAccount = await _context.LoanAccounts.Include(l => l.LoanRate).FirstOrDefaultAsync(l => l.LoanAccountID == collection.LoanAccountID);
                if (loanAccount == null) return BadRequest("Loan account not found");

                // Determine collecting branch (where the money is received)
                int collectingBranchId = isHOUser
                    ? ((collection.BranchID > 0) ? collection.BranchID : (loanAccount.BranchID > 0 ? loanAccount.BranchID : userBranchId))
                    : userBranchId;

                collection.BranchID = collectingBranchId;
                collection.HomeBranchID = loanAccount.BranchID;
                collection.IsCrossBranch = (collectingBranchId != loanAccount.BranchID);
                collection.CollectingCashierID = userId;
                collection.CreatedByUserID = userId;

                var eodCheckErr = await Helpers.TransactionDateGuardHelper.ValidateOpenBranchesDateAsync(
                    _context,
                    new[] { collectingBranchId, loanAccount.BranchID > 0 ? loanAccount.BranchID : collectingBranchId },
                    collection.CollectionDate,
                    "कर्ज वसुली पावती");
                if (eodCheckErr != null)
                {
                    await transaction.RollbackAsync();
                    return BadRequest(new { message = eodCheckErr });
                }

                // Core Banking Date Safeguards: Prevent future dating beyond latest active open financial year and transactions in closed financial years
                var activeFy = await _context.FinancialYears
                    .AsNoTracking()
                    .Where(fy => fy.IsActive && !fy.IsClosed)
                    .OrderByDescending(fy => fy.EndDate)
                    .FirstOrDefaultAsync()
                    ?? await Helpers.FinancialYearResolverHelper.ResolveActiveFinancialYearAsync(_context, collection.CollectionDate, null, User);
                if (activeFy != null)
                {
                    if (collection.CollectionDate.Date > activeFy.EndDate.Date)
                    {
                        return BadRequest($"पावतीची दिनांक चालू आर्थिक वर्षाच्या समाप्ती दिनांकापेक्षा ({activeFy.EndDate:dd/MM/yyyy}) पुढील असू शकत नाही.");
                    }
                }
                else if (collection.CollectionDate.Date > DateTime.Today.AddDays(1))
                {
                    return BadRequest("पावतीची दिनांक भविष्यातील (Future Date) असू शकत नाही.");
                }

                var closedFy = await _context.FinancialYears
                    .FirstOrDefaultAsync(fy => fy.IsClosed && collection.CollectionDate.Date >= fy.StartDate.Date && collection.CollectionDate.Date <= fy.EndDate.Date);
                if (closedFy != null)
                {
                    return BadRequest($"निवडलेली तारीख बंद झालेल्या आर्थिक वर्षात ({closedFy.YearCode}) मोडत असल्याने या तारखेवर पावती करता येत नाही.");
                }

                if (collection.PrincipalCollected > loanAccount.PrincipalBalance + 0.01m)
                {
                    return BadRequest($"जमा मुद्दल रक्कम (₹{collection.PrincipalCollected:N2}) ही शिल्लक मुद्दल रक्कमेपेक्षा (₹{loanAccount.PrincipalBalance:N2}) जास्त असू शकत नाही.");
                }

                if (collection.IsOTS && string.IsNullOrWhiteSpace(collection.ResolutionNo))
                {
                    return BadRequest("एकरकम तडजोड (OTS) साठी संचालक मंडळाचा ठराव क्रमांक (Resolution No.) प्रविष्ट करणे अनिवार्य आहे.");
                }

                if (collection.Fees != null)
                {
                    if (collection.Fees.Any(f => f.Amount < 0))
                    {
                        await transaction.RollbackAsync();
                        return BadRequest(new { message = "इतर वसूल फी रक्कम ऋण (Negative) असू शकत नाही." });
                    }
                    if (collection.Fees.Any(f => f.Amount > 0 && f.LedgerID <= 0))
                    {
                        await transaction.RollbackAsync();
                        return BadRequest(new { message = "वसुली शुल्कासाठी (Other Fee Ledger) वैध जी.एल. खाते निवडलेले नाही." });
                    }

                    collection.Fees = collection.Fees.Where(f => f.Amount > 0 && f.LedgerID > 0).ToList();
                    if (collection.Fees.Any())
                    {
                        var blockedControlIds = await GetPersonalOrControlLedgerIdsAsync();
                        var feeLedgerIds = collection.Fees.Select(f => f.LedgerID).Distinct().ToList();
                        var feeLedgers = await _context.Ledgers
                            .AsNoTracking()
                            .Include(l => l.AccountGroup)
                            .Where(l => feeLedgerIds.Contains(l.LedgerID))
                            .ToDictionaryAsync(l => l.LedgerID);

                        foreach (var fee in collection.Fees)
                        {
                            if (!feeLedgers.TryGetValue(fee.LedgerID, out var feeLedger))
                            {
                                await transaction.RollbackAsync();
                                return BadRequest(new { message = $"निवडलेले इतर वसूल खाते (LedgerID: {fee.LedgerID}) डेटाबेसमध्ये सापडले नाही." });
                            }
                            if (!IsStrictIncomeFeeLedger(feeLedger, blockedControlIds, out string validationMsg))
                            {
                                await transaction.RollbackAsync();
                                return BadRequest(new { message = validationMsg });
                            }
                        }
                    }
                }

                decimal earlyFeesTotal = collection.Fees?.Sum(f => f.Amount) ?? 0m;
                if (!collection.IsOTS && collection.TotalAmountReceived <= 0m && earlyFeesTotal <= 0m)
                {
                    await transaction.RollbackAsync();
                    return BadRequest(new { message = "कृपया कर्ज वसुली रक्कम किंवा इतर वसूल फी प्रविष्ट करा." });
                }

                if (string.IsNullOrWhiteSpace(collection.ReceiptNo) || collection.ReceiptNo.StartsWith("REC-"))
                {
                    collection.ReceiptNo = await GenerateNextReceiptNoAsync(collectingBranchId);
                }

                // 1. Fetch overdue expenses from OverdueRecoveryLedger
                bool isPigmyMode = collection.PaymentMode == "Pigmy Transfer" || collection.PaymentMode == "Pigmy";
                bool isSavingMode = collection.PaymentMode == "Saving Transfer" || collection.PaymentMode == "Saving";
                bool isBankMode = !isPigmyMode && !isSavingMode && Helpers.BankLedgerHelper.IsBankPaymentMode(collection.PaymentMode);
                int validatedBankLedgerId = 0;

                if (isBankMode)
                {
                    var bankCheck = await Helpers.BankLedgerHelper.ValidateBankLedgerAsync(_context, collection.BankAccountLedgerID);
                    if (!bankCheck.IsValid)
                    {
                        await transaction.RollbackAsync();
                        return BadRequest(bankCheck.ErrorMessage);
                    }
                    validatedBankLedgerId = bankCheck.LedgerId;
                    collection.BankAccountLedgerID = validatedBankLedgerId;
                }
                else
                {
                    collection.BankAccountLedgerID = null;
                    collection.BankName = null;
                    collection.ChequeNo = null;
                }

                if (isBankMode && string.Equals(collection.PaymentMode, "Cheque", StringComparison.OrdinalIgnoreCase) && string.IsNullOrWhiteSpace(collection.ChequeNo))
                {
                    await transaction.RollbackAsync();
                    return BadRequest("चेक वसुलीसाठी कृपया वैध चेक क्रमांक (Cheque No) प्रविष्ट करा.");
                }

                if (!isPigmyMode)
                {
                    collection.SourcePigmyAccountID = null;
                    collection.TransferFromPigmyAccountNo = null;
                    collection.PigmyTransferType = null;
                    collection.PigmyBalanceBefore = null;
                    collection.PigmyBalanceAfter = null;
                }

                if (!isSavingMode)
                {
                    collection.SourceSavingAccountID = null;
                    collection.TransferFromSavingAccountNo = null;
                    collection.SavingCustomerName = null;
                }
                decimal overdueExpenses = await _context.OverdueRecoveryLedgers
                    .Where(l => l.LoanAccountID == collection.LoanAccountID)
                    .SumAsync(l => l.DebitAmount - l.CreditAmount);
                if (overdueExpenses < 0) overdueExpenses = 0;

                decimal expensesPaid = 0;
                decimal interestPaid = 0;
                decimal penaltyPaid = 0;
                decimal regularInterestPaid = 0;
                decimal principalPaid = 0;
                LoanRate? loanRate = loanAccount.LoanRate;
                decimal preLoanPrin = loanAccount.PrincipalBalance;
                decimal preBookedInt = loanAccount.InterestBalance;
                decimal preBookedPen = loanAccount.OverdueInterestBalance;
                decimal preProvisionBalance = Math.Max(0m, loanAccount.InterestProvisionBalance);
                decimal actualProvisionRelease = 0m;

                if (collection.IsOTS)
                {
                    // OTS SPECIAL ALLOCATION LOGIC (Avoids double interest accrual and ensures clean closure)
                    decimal totalOutstanding = loanAccount.PrincipalBalance + loanAccount.InterestBalance + loanAccount.OverdueInterestBalance + overdueExpenses;
                    decimal totalWaiverNeeded = Math.Max(0, totalOutstanding - collection.TotalAmountReceived);

                    if (collection.InterestWaived <= 0 && collection.PenaltyWaived <= 0 && totalWaiverNeeded > 0)
                    {
                        collection.InterestWaived = totalWaiverNeeded;
                    }

                    decimal remaining = collection.TotalAmountReceived;
                    expensesPaid = Math.Min(remaining, overdueExpenses);
                    remaining -= expensesPaid;

                    regularInterestPaid = Math.Min(remaining, loanAccount.InterestBalance);
                    remaining -= regularInterestPaid;

                    penaltyPaid = Math.Min(remaining, loanAccount.OverdueInterestBalance);
                    remaining -= penaltyPaid;

                    interestPaid = regularInterestPaid + penaltyPaid;
                    principalPaid = Math.Min(remaining, loanAccount.PrincipalBalance);
                    decimal extraOtsInterest = Math.Max(0m, remaining - principalPaid);

                    collection.PenaltyInterestCollected = penaltyPaid;
                    collection.BookedPenaltySettled = penaltyPaid;
                    collection.ReceivableInterestCollected = regularInterestPaid;
                    collection.InterestCollected = extraOtsInterest;
                    collection.PrincipalCollected = principalPaid;
                    collection.ChargesPrincipalCollected = Math.Min(principalPaid, Math.Max(0m, loanAccount.CapitalizedRecoveryCharges));
                    collection.ExpensesCollected = expensesPaid;
                    collection.SurchargeCollected = 0;

                    // Fully settle account to zero for OTS
                    loanAccount.PrincipalBalance = 0;
                    loanAccount.PurePrincipalBalance = 0;
                    loanAccount.CapitalizedInterestAmount = 0;
                    loanAccount.CapitalizedRecoveryCharges = 0;
                    loanAccount.InterestBalance = 0;
                    loanAccount.OverdueInterestBalance = 0;
                    actualProvisionRelease = preProvisionBalance;
                    loanAccount.InterestProvisionBalance = 0;
                    loanAccount.Status = "Closed_OTS";
                    loanAccount.LastInstallmentPaidDate = collection.CollectionDate;
                    await Helpers.DepositLienHelper.ReleaseLiensForSettledLoanAsync(
                        _context,
                        loanAccount,
                        collection.CollectionDate,
                        userId ?? 1,
                        User?.Identity?.Name ?? "system",
                        $"OTS कर्ज निल पावती क्र. {collection.ReceiptNo}");
                }
                else
                {
                    // STANDARD COLLECTION WATERFALL LOGIC
                    bool isFlatMethod = loanRate != null &&
                        ((loanRate.InterestCalculationMethod?.Contains("Flat", StringComparison.OrdinalIgnoreCase) == true) ||
                         (loanRate.InterestCalculationMethod?.Contains("फ्लॅट") == true));
                    bool isDailyReducing = !isFlatMethod;

                    decimal existingReceivableInterest = loanAccount.InterestBalance;
                    decimal currentPeriodInterest = 0;

                    if (isDailyReducing)
                    {
                        bool hasOpeningBookedInterest = loanAccount.IsOpeningBalance &&
                            (loanAccount.InterestBalance > 0 || loanAccount.CapitalizedInterestAmount > 0);

                        DateTime fromDateStr;
                        if (loanAccount.LastInstallmentPaidDate.HasValue && loanAccount.LastInterestPostingDate.HasValue)
                        {
                            fromDateStr = loanAccount.LastInstallmentPaidDate.Value > loanAccount.LastInterestPostingDate.Value
                                ? loanAccount.LastInstallmentPaidDate.Value
                                : loanAccount.LastInterestPostingDate.Value;
                        }
                        else if (loanAccount.LastInterestPostingDate.HasValue)
                        {
                            fromDateStr = loanAccount.LastInterestPostingDate.Value;
                        }
                        else if (loanAccount.LastInstallmentPaidDate.HasValue)
                        {
                            fromDateStr = loanAccount.LastInstallmentPaidDate.Value;
                        }
                        else if (hasOpeningBookedInterest)
                        {
                            fromDateStr = loanAccount.OpeningDate;
                        }
                        else
                        {
                            fromDateStr = loanAccount.LoanDisbursementDate ?? loanAccount.OpeningDate;
                        }

                        var rate = loanRate?.InterestRate ?? loanAccount.InterestRate;
                        var diffTime = collection.CollectionDate.Date - fromDateStr.Date;
                        // Standard core banking rule: (CollectionDate - FromDate) inherently counts elapsed days (e.g. 05/04/2026 to 30/06/2026 => 86 days)
                        var diffDays = Math.Max(0, diffTime.Days);
                        decimal effectivePrincipal = LoanAccountsController.GetEffectiveInterestBearingPrincipal(loanAccount);
                        currentPeriodInterest = diffDays > 0 ? Math.Round((effectivePrincipal * rate * diffDays) / 36500m) : 0;
                    }
                    else
                    {
                        // Scheduled Loan Policy: Flat, Reducing (समान हप्ता / EMI), or Reducing (समान मुद्दल)
                        var dbSchedules = await _context.LoanInstallmentSchedules
                            .Where(s => s.LoanAccountID == loanAccount.LoanAccountID)
                            .ToListAsync();
                        
                        var pastCollections = await _context.LoanCollections
                            .Where(c => c.LoanAccountID == loanAccount.LoanAccountID)
                            .ToListAsync();

                        decimal unpaidScheduledInterest = Services.LoanScheduleGenerator.GetUnpaidScheduledInterest(
                            loanAccount,
                            dbSchedules,
                            pastCollections,
                            collection.CollectionDate);

                        currentPeriodInterest = unpaidScheduledInterest;
                    }

                    decimal receivablePaid = 0;
                    decimal surchargeCollected = 0;
                    decimal remaining = collection.TotalAmountReceived;

                    // A. Overdue Expenses
                    expensesPaid = Math.Min(remaining, overdueExpenses);
                    remaining -= expensesPaid;

                    // Strict validation: TotalAmountReceived must match the sum of allocated recovery components (no auto-dumping excess into Surcharge)
                    decimal declaredTotal = collection.PrincipalCollected + collection.ReceivableInterestCollected + collection.InterestCollected + collection.PenaltyInterestCollected + collection.SurchargeCollected;
                    decimal allocationDiff = collection.TotalAmountReceived - (declaredTotal + expensesPaid);

                    if (Math.Abs(allocationDiff) > 0.01m)
                    {
                        await transaction.RollbackAsync();
                        return BadRequest(new
                        {
                            message = $"एकूण जमा रक्कम (₹{collection.TotalAmountReceived:N2}) आणि घेतलेला एकूण वसूल (₹{(declaredTotal + expensesPaid):N2}) यामध्ये ₹{Math.Abs(allocationDiff):N2} ची तफावत (फरक) आहे. कृपया रक्कम व वसुली विभागणी तपासून दुरुस्त करा."
                        });
                    }

                    if (collection.ReceivableInterestCollected > existingReceivableInterest + 0.01m)
                    {
                        await transaction.RollbackAsync();
                        return BadRequest(new
                        {
                            message = $"येणे व्याज वसुली रक्कम (₹{collection.ReceivableInterestCollected:N2}) ही मागील येणे व्याजापेक्षा (₹{existingReceivableInterest:N2}) जास्त असू शकत नाही."
                        });
                    }

                    var scheduleListForPenal = await _context.LoanInstallmentSchedules
                        .AsNoTracking()
                        .Where(s => s.LoanAccountID == loanAccount.LoanAccountID)
                        .OrderBy(s => s.InstallmentNo)
                        .ToListAsync();
                    if (!scheduleListForPenal.Any())
                    {
                        scheduleListForPenal = Services.LoanScheduleGenerator.GenerateSchedules(loanAccount, loanRate);
                    }
                    var penalSnapshot = Helpers.LoanPenalInterestHelper.ComputePenalSnapshot(
                        loanAccount,
                        loanRate,
                        scheduleListForPenal,
                        collection.CollectionDate);

                    decimal preBookedPenaltyAvailable = Math.Max(0m, loanAccount.OverdueInterestBalance);
                    decimal maxSystemPenal = Math.Round(preBookedPenaltyAvailable + penalSnapshot.EstimatedAccruedPenalInterest, 2, MidpointRounding.AwayFromZero);
                    bool allowManualPenal = loanRate?.AllowManualPenalInRecovery ?? true;

                    if (!allowManualPenal && collection.PenaltyInterestCollected > maxSystemPenal + 0.01m)
                    {
                        await transaction.RollbackAsync();
                        return BadRequest(new
                        {
                            message = $"या कर्ज योजनेत थकीत व मोजलेल्या दंड व्याजापेक्षा (₹{maxSystemPenal:N2}) जास्त जादा/दंड व्याज वसुली रक्कम (₹{collection.PenaltyInterestCollected:N2}) घेण्याची परवानगी सेटिंगमध्ये बंद आहे."
                        });
                    }

                    penaltyPaid = collection.PenaltyInterestCollected;
                    decimal preBookedPenaltyPaid = Math.Min(penaltyPaid, preBookedPenaltyAvailable);
                    receivablePaid = collection.ReceivableInterestCollected;
                    regularInterestPaid = collection.InterestCollected;
                    principalPaid = collection.PrincipalCollected;
                    surchargeCollected = collection.SurchargeCollected;

                    collection.BookedPenaltySettled = preBookedPenaltyPaid;
                    collection.PrevLastPenalPostingDate = loanAccount.LastPenalPostingDate;
                    loanAccount.OverdueInterestBalance = Math.Max(0m, preBookedPenaltyAvailable - preBookedPenaltyPaid);
                    if (penalSnapshot.EstimatedAccruedPenalInterest > 0m &&
                        penaltyPaid >= preBookedPenaltyPaid + penalSnapshot.EstimatedAccruedPenalInterest - 0.01m &&
                        (!loanAccount.LastPenalPostingDate.HasValue || loanAccount.LastPenalPostingDate.Value.Date < collection.CollectionDate.Date))
                    {
                        loanAccount.LastPenalPostingDate = collection.CollectionDate.Date;
                    }
                    // When the user manually overrides interest (IsManualInterestOverride) or collects principal (principalPaid > 0),
                    // the current period's interest is settled at regularInterestPaid; do NOT push (currentPeriodInterest - regularInterestPaid) into InterestBalance (येणे व्याज).
                    // Only carry forward unpaid current-period interest when TotalAmountReceived > 0 (so LastInstallmentPaidDate advances),
                    // PrincipalCollected == 0, and interest was not manually overridden (genuine partial interest-only payment).
                    // Pure fee/charge-only receipts (TotalAmountReceived == 0, Fees > 0) must NOT book currentPeriodInterest into InterestBalance!
                    decimal unpaidCurrentPeriodInterest = (collection.TotalAmountReceived > 0m && !collection.IsManualInterestOverride && principalPaid <= 0m)
                        ? Math.Max(0m, currentPeriodInterest - regularInterestPaid)
                        : 0m;
                    loanAccount.InterestBalance = Math.Max(0m, (existingReceivableInterest - receivablePaid) + unpaidCurrentPeriodInterest);
                    loanAccount.PrincipalBalance = Math.Max(0, loanAccount.PrincipalBalance - principalPaid);

                    // CBS Waterfall: Settle Capitalized Recovery/Postage Charges first, then Capitalized Interest, then Pure Principal
                    decimal chargesPrinPaid = 0m;
                    if (principalPaid > 0)
                    {
                        decimal remPrin = principalPaid;
                        if (loanAccount.CapitalizedRecoveryCharges > 0)
                        {
                            chargesPrinPaid = Math.Min(remPrin, loanAccount.CapitalizedRecoveryCharges);
                            loanAccount.CapitalizedRecoveryCharges = Math.Round(loanAccount.CapitalizedRecoveryCharges - chargesPrinPaid, 2, MidpointRounding.AwayFromZero);
                            remPrin -= chargesPrinPaid;
                        }

                        if (remPrin > 0 && loanAccount.CapitalizedInterestAmount > 0)
                        {
                            decimal capDeduction = Math.Min(remPrin, loanAccount.CapitalizedInterestAmount);
                            loanAccount.CapitalizedInterestAmount = Math.Round(loanAccount.CapitalizedInterestAmount - capDeduction, 2, MidpointRounding.AwayFromZero);
                            decimal pureDeduction = remPrin - capDeduction;
                            loanAccount.PurePrincipalBalance = Math.Max(0, loanAccount.PurePrincipalBalance - pureDeduction);
                        }
                        else if (remPrin > 0)
                        {
                            loanAccount.PurePrincipalBalance = Math.Max(0, loanAccount.PurePrincipalBalance - remPrin);
                        }
                    }

                    interestPaid = receivablePaid + regularInterestPaid;

                    // CBS Suspense: Release Interest Provision on actual cash interest recovery
                    if (interestPaid > 0 && loanAccount.InterestProvisionBalance > 0)
                    {
                        decimal provisionRelease = Math.Min(interestPaid, loanAccount.InterestProvisionBalance);
                        loanAccount.InterestProvisionBalance -= provisionRelease;
                        actualProvisionRelease = Math.Round(provisionRelease, 2, MidpointRounding.AwayFromZero);
                    }

                    collection.PenaltyInterestCollected = penaltyPaid;
                    collection.ReceivableInterestCollected = receivablePaid;
                    collection.InterestCollected = regularInterestPaid;
                    collection.PrincipalCollected = principalPaid;
                    collection.ChargesPrincipalCollected = chargesPrinPaid;
                    collection.ExpensesCollected = expensesPaid;
                    collection.SurchargeCollected = surchargeCollected;

                    if (collection.TotalAmountReceived > 0m)
                    {
                        loanAccount.LastInstallmentPaidDate = collection.CollectionDate;
                    }

                    // Deduct Waived Amounts if any
                    if (collection.InterestWaived > 0)
                    {
                        loanAccount.InterestBalance = Math.Max(0, loanAccount.InterestBalance - collection.InterestWaived);
                    }
                    if (collection.PenaltyWaived > 0)
                    {
                        loanAccount.OverdueInterestBalance = Math.Max(0, loanAccount.OverdueInterestBalance - collection.PenaltyWaived);
                    }

                    if (loanAccount.PrincipalBalance <= 0 && (overdueExpenses - expensesPaid) <= 0m)
                    {
                        loanAccount.Status = "Closed";
                        if (loanAccount.InterestBalance <= 0 && loanAccount.OverdueInterestBalance <= 0)
                        {
                            var openSec101Cases = await _context.Sec101CaseMasters
                                .Where(c => c.LoanAccountId == loanAccount.LoanAccountID &&
                                            c.Status != "CLOSED_RECOVERED" &&
                                            c.Status != "DISMISSED" &&
                                            c.Status != "WITHDRAWN")
                                .ToListAsync();
                            foreach (var openCase in openSec101Cases)
                            {
                                openCase.Status = "CLOSED_RECOVERED";
                                openCase.ClosedDate = collection.CollectionDate;
                                openCase.ClosedReason = $"कर्ज पूर्ण वसुली पावती क्र. {collection.ReceiptNo}";
                            }
                            await Helpers.DepositLienHelper.ReleaseLiensForSettledLoanAsync(
                                _context,
                                loanAccount,
                                collection.CollectionDate,
                                userId ?? 1,
                                User?.Identity?.Name ?? "system",
                                $"कर्ज पूर्ण वसुली पावती क्र. {collection.ReceiptNo}");
                        }
                    }
                }

                _context.Entry(loanAccount).State = EntityState.Modified;

                // Audit Log entry for OTS / Interest Waiver
                if (collection.IsOTS || collection.InterestWaived > 0 || collection.PenaltyWaived > 0)
                {
                    decimal totalWaived = collection.InterestWaived + collection.PenaltyWaived;
                    _context.AuditLogs.Add(new AuditLog
                    {
                        UserID = collection.ApprovedByUserID ?? 1,
                        Username = "Manager",
                        Action = "LOAN_INTEREST_WAIVER_OTS",
                        EntityName = "LoanAccount",
                        EntityID = collection.LoanAccountID.ToString(),
                        Timestamp = DateTime.Now,
                        Details = $"OTS/Waiver Granted: ₹{totalWaived:N2} (Interest Waived: ₹{collection.InterestWaived:N2}, Penalty Waived: ₹{collection.PenaltyWaived:N2}). Resolution No: {collection.ResolutionNo ?? "N/A"}. Rect No: {collection.ReceiptNo}"
                    });
                }

                // Check if account is NPA
                var lastStatus = await _context.LoanAccountNpaStatuses
                    .Where(s => s.LoanAccountID == collection.LoanAccountID)
                    .OrderByDescending(s => s.AsOfDate)
                    .FirstOrDefaultAsync();
                bool isNpa = (lastStatus != null && lastStatus.Category != "Standard") || 
                             (!string.IsNullOrWhiteSpace(loanAccount.InitialNpaClassification) && loanAccount.InitialNpaClassification != "Standard");

                // Log in Overdue tracking ledgers
                if (expensesPaid > 0)
                {
                    _context.OverdueRecoveryLedgers.Add(new OverdueRecoveryLedger
                    {
                        LoanAccountID = collection.LoanAccountID,
                        TransactionDate = collection.CollectionDate,
                        DebitAmount = 0,
                        CreditAmount = expensesPaid,
                        Particulars = $"Recovery expenses paid via collection (Rect No: {collection.ReceiptNo})"
                    });
                }

                if (interestPaid > 0 && isNpa)
                {
                    _context.OverdueInterestLedgers.Add(new OverdueInterestLedger
                    {
                        LoanAccountID = collection.LoanAccountID,
                        TransactionDate = collection.CollectionDate,
                        DebitAmount = 0,
                        CreditAmount = interestPaid,
                        Particulars = $"Unrealized interest recovered on cash basis (Rect No: {collection.ReceiptNo})"
                    });
                }

                _context.LoanCollections.Add(collection);
                await _context.SaveChangesAsync();

                // Synchronize LoanInstallmentSchedules using CBS standard FIFO allocation
                var allSchedules = await _context.LoanInstallmentSchedules
                    .Where(s => s.LoanAccountID == collection.LoanAccountID)
                    .OrderBy(s => s.InstallmentNo)
                    .ToListAsync();

                if (allSchedules.Any() && collection.TotalAmountReceived > 0m)
                {
                    var allCollections = await _context.LoanCollections
                        .Where(c => c.LoanAccountID == collection.LoanAccountID)
                        .ToListAsync();

                    Services.LoanScheduleGenerator.SynchronizeSchedules(loanAccount, allSchedules, allCollections);
                    foreach (var schedule in allSchedules)
                    {
                        _context.Entry(schedule).State = EntityState.Modified;
                    }
                    // Scheduled changes are tracked in memory and saved together in the consolidated SaveChangesAsync
                }

                // Get LoanRate to fetch Ledger IDs
                var loanAccFetched = await _context.LoanAccounts.Include(l => l.Member).Include(l => l.Customer).FirstOrDefaultAsync(l => l.LoanAccountID == collection.LoanAccountID);
                loanRate = await _context.LoanRates.FindAsync(loanAccFetched?.LoanRateID ?? 0);

                int loanLedgerId = loanRate?.LoanLedgerID ?? 0;
                if (loanLedgerId == 0 && loanRate != null)
                {
                    string schemeName = (loanRate.ShortName ?? loanRate.LoanType ?? "").Trim();
                    var matchingLedger = await _context.Ledgers.FirstOrDefaultAsync(l => 
                        l.LedgerName == schemeName ||
                        l.LedgerName.Contains(schemeName) ||
                        (!string.IsNullOrWhiteSpace(loanRate.LoanType) && l.LedgerName.Contains(loanRate.LoanType.Trim())));
                    if (matchingLedger != null)
                    {
                        loanLedgerId = matchingLedger.LedgerID;
                        loanRate.LoanLedgerID = loanLedgerId;
                    }
                }
                if (loanLedgerId == 0)
                {
                    var fallbackLoanLedger = await _context.Ledgers.FirstOrDefaultAsync(l => (l.LedgerName.Contains("कर्ज") || l.LedgerName.Contains("Loan")) && (l.AccountType == "Assets" || l.AccountType == "Loans & Advances" || l.AccountType == "Asset"));
                    if (fallbackLoanLedger != null)
                    {
                        loanLedgerId = fallbackLoanLedger.LedgerID;
                    }
                    else
                    {
                        return BadRequest(new { message = $"कर्ज योजना '{loanRate?.LoanType ?? "अज्ञात"}' ला कर्ज मुद्दल खाते (Loan Ledger) जोडलेले नाही. कृपया कर्ज दर पत्रक (Loan Rate Master) तपासा." });
                    }
                }

                int interestLedgerId = loanRate?.InterestLedgerID ?? 0;
                if (interestLedgerId == 0 && loanRate != null)
                {
                    string schemeName = (loanRate.ShortName ?? loanRate.LoanType ?? "").Trim();
                    var matchingIntLedger = await _context.Ledgers.FirstOrDefaultAsync(l =>
                        (l.AccountType == "Income" || l.AccountType == "Revenue") &&
                        !l.LedgerName.Contains("येणे") &&
                        !l.LedgerName.Contains("Receivable") &&
                        ((l.LedgerName.Contains(schemeName) && l.LedgerName.Contains("व्याज")) ||
                         (!string.IsNullOrWhiteSpace(loanRate.LoanType) && l.LedgerName.Contains(loanRate.LoanType.Trim()) && l.LedgerName.Contains("व्याज"))));
                    if (matchingIntLedger == null)
                    {
                        matchingIntLedger = await _context.Ledgers.FirstOrDefaultAsync(l =>
                            (l.AccountType == "Income" || l.AccountType == "Revenue") &&
                            !l.LedgerName.Contains("येणे") &&
                            !l.LedgerName.Contains("Receivable") &&
                            (l.LedgerName.Contains("कर्ज व्याज") ||
                             l.LedgerName.Contains("Loan Interest") ||
                             l.LedgerName.Contains("व्याज खाते")));
                    }
                    if (matchingIntLedger != null)
                    {
                        interestLedgerId = matchingIntLedger.LedgerID;
                        loanRate.InterestLedgerID = interestLedgerId;
                    }
                }
                if (interestLedgerId == 0)
                {
                    var fallbackIntLedger = await _context.Ledgers.FirstOrDefaultAsync(l => (l.LedgerName.Contains("व्याज") || l.LedgerName.Contains("Interest")) && (l.AccountType == "Income" || l.AccountType == "Revenue"));
                    if (fallbackIntLedger != null)
                    {
                        interestLedgerId = fallbackIntLedger.LedgerID;
                    }
                    else
                    {
                        return BadRequest(new { message = $"कर्ज योजना '{loanRate?.LoanType ?? "अज्ञात"}' ला कर्ज व्याज खाते (Interest Ledger) जोडलेले नाही. कृपया कर्ज दर पत्रक (Loan Rate Master) तपासा." });
                    }
                }

                int receivableInterestLedgerId = (loanRate?.ReceivableInterestLedgerID ?? 0) > 0 
                    ? loanRate!.ReceivableInterestLedgerID!.Value 
                    : interestLedgerId;

                int overdueInterestLedgerId = (loanRate?.OverdueInterestLedgerID ?? 0) > 0 
                    ? loanRate!.OverdueInterestLedgerID!.Value 
                    : interestLedgerId;

                int collectingBranch = collectingBranchId;
                collection.BranchID = collectingBranch;

                int surchargeLedgerId = await Helpers.Step4AccountingHelper.ResolveSurchargeLedgerIdAsync(_context, loanRate?.SurchargeLedgerID ?? 0, overdueInterestLedgerId, collection.SurchargeCollected);
                int recoveryExpenseLedgerId = await Helpers.Step4AccountingHelper.ResolveRecoveryExpenseLedgerIdAsync(_context, loanRate, expensesPaid);
                int cashLedgerId;
                if (isBankMode)
                {
                    cashLedgerId = validatedBankLedgerId;
                }
                else
                {
                    collection.BankAccountLedgerID = null;
                    cashLedgerId = await Helpers.CashLedgerHelper.GetCashLedgerIdAsync(_context, collectingBranch, "LOAN");
                }

                PigmyAccount? sourcePigmyAcc = null;
                if (collection.PaymentMode == "Pigmy Transfer" || collection.PaymentMode == "Pigmy")
                {
                    if (collection.SourcePigmyAccountID.HasValue && collection.SourcePigmyAccountID.Value > 0)
                    {
                        sourcePigmyAcc = await _context.PigmyAccounts
                            .Include(p => p.PigmyScheme)
                            .FirstOrDefaultAsync(p => p.PigmyAccountID == collection.SourcePigmyAccountID.Value);
                    }
                    else if (!string.IsNullOrWhiteSpace(collection.TransferFromPigmyAccountNo))
                    {
                        string pNo = collection.TransferFromPigmyAccountNo.Trim();
                        sourcePigmyAcc = await _context.PigmyAccounts
                            .Include(p => p.PigmyScheme)
                            .FirstOrDefaultAsync(p => p.AccountNo == pNo || ((p.LegacyAccountNumber == pNo || p.OldAccountNo == pNo || p.PreviousAccountNo == pNo) && p.BranchID == loanAccount.BranchID));
                    }
                    else if (loanAccount.CustomerID > 0)
                    {
                        sourcePigmyAcc = await _context.PigmyAccounts
                            .Include(p => p.PigmyScheme)
                            .FirstOrDefaultAsync(p => p.CustomerID == loanAccount.CustomerID && p.Status == "Active");
                    }

                    if (sourcePigmyAcc == null)
                    {
                        return BadRequest(new { message = "वर्ग करण्यासाठी पिग्मी खाते निवडलेले नाही किंवा सिस्टीममध्ये सापडले नाही (Selected Pigmy account not found)." });
                    }

                    if (sourcePigmyAcc.Status == "Closed")
                    {
                        return BadRequest(new { message = $"पिग्मी खाते (#{sourcePigmyAcc.AccountNo}) आधीच बंद (Closed) झालेले आहे." });
                    }

                    decimal pigmyBalance = sourcePigmyAcc.TotalDepositedAmount;
                    decimal lienAmount = (sourcePigmyAcc.IsLienMarked && sourcePigmyAcc.LienAmount.HasValue) ? sourcePigmyAcc.LienAmount.Value : 0m;
                    decimal availablePigmyBal = Math.Max(0, pigmyBalance - lienAmount);

                    decimal totalReqAmt = collection.TotalAmountReceived + (collection.Fees?.Sum(f => f.Amount) ?? 0);
                    if (totalReqAmt > availablePigmyBal + 0.01m)
                    {
                        return BadRequest(new { message = $"पिग्मी खात्यात शिल्लक कमी आहे! उपलब्ध शिल्लक: ₹{availablePigmyBal:N2}" });
                    }

                    collection.SourcePigmyAccountID = sourcePigmyAcc.PigmyAccountID;
                    collection.TransferFromPigmyAccountNo = sourcePigmyAcc.AccountNo;
                    collection.PigmyBalanceBefore = pigmyBalance;

                    // Match Pigmy Liability Ledger
                    int pigmyLedgerId = sourcePigmyAcc.PigmyScheme?.PigmyLiabilityLedgerID ?? 0;
                    if (pigmyLedgerId == 0)
                    {
                        var pigmyLedger = await _context.Ledgers.FirstOrDefaultAsync(l => 
                            l.LedgerName.Contains("पिग्मी ठेवा") || 
                            l.LedgerName.Contains("पिग्मी ठेव") || 
                            l.LedgerName.Contains("दैनिक ठेव") || 
                            l.LedgerName.Contains("Pigmy Deposit") || 
                            l.LedgerName.Contains("Pigmy Account")
                        ) ?? await _context.Ledgers.FirstOrDefaultAsync(l => l.LedgerName.Contains("पिग्मी") || l.LedgerName.Contains("Pigmy"));

                        if (pigmyLedger != null)
                        {
                            pigmyLedgerId = pigmyLedger.LedgerID;
                        }
                    }

                    if (pigmyLedgerId <= 0) { await transaction.RollbackAsync(); return BadRequest(new { message = $"पिग्मी ठेव खाते (#{sourcePigmyAcc.AccountNo}) योजनेला वैध 'पिग्मी देयता लेजर' जोडलेले नाही." }); }
                    if (pigmyLedgerId > 0)
                    {
                        cashLedgerId = pigmyLedgerId;
                    }
                }
                SavingAccountMaster? sourceSavingAcc = null;
                if (collection.PaymentMode == "Saving Transfer" || collection.PaymentMode == "Saving") {
                    if (collection.SourceSavingAccountID.HasValue && collection.SourceSavingAccountID.Value > 0)
                    {
                        sourceSavingAcc = await _context.SavingAccountMasters
                            .Include(s => s.SavingScheme)
                            .Include(s => s.Customer)
                            .FirstOrDefaultAsync(s => s.SavingAccountID == collection.SourceSavingAccountID.Value);
                    }
                    else if (!string.IsNullOrWhiteSpace(collection.TransferFromSavingAccountNo))
                    {
                        string sNo = collection.TransferFromSavingAccountNo.Trim();
                        sourceSavingAcc = await _context.SavingAccountMasters
                            .Include(s => s.SavingScheme)
                            .Include(s => s.Customer)
                            .Where(s => s.AccountNo == sNo || ((s.LegacyAccountNumber == sNo || s.OldAccountNo == sNo) && s.BranchID == loanAccount.BranchID))
                            .FirstOrDefaultAsync();
                    }
                    else if (loanAccount.CustomerID > 0)
                    {
                        sourceSavingAcc = await _context.SavingAccountMasters
                            .Include(s => s.SavingScheme)
                            .Include(s => s.Customer)
                            .FirstOrDefaultAsync(s => s.CustomerID == loanAccount.CustomerID && s.Status == "Active");
                    }

                    if (sourceSavingAcc == null)
                    {
                        return BadRequest(new { message = "वर्ग करण्यासाठी बचत खाते निवडलेले नाही किंवा सिस्टीममध्ये सापडले नाही (Selected Saving account not found)." });
                    }

                    if (sourceSavingAcc.Status == "Closed")
                    {
                        return BadRequest(new { message = $"बचत खाते (#{sourceSavingAcc.AccountNo}) आधीच बंद (Closed) झालेले आहे." });
                    }

                    var (availableSavingBal, minBal) = await Helpers.SavingLedgerHelper.ResolveAvailableBalanceAsync(_context, sourceSavingAcc);

                    decimal totalReqAmt = collection.TotalAmountReceived + (collection.Fees?.Sum(f => f.Amount) ?? 0);
                    if (totalReqAmt > availableSavingBal + 0.01m)
                    {
                        return BadRequest(new { message = $"बचत खात्यात शिल्लक कमी आहे! किमान शिल्लक (₹{minBal:N2}) व तारण वगळता उपलब्ध शिल्लक: ₹{availableSavingBal:N2}" });
                    }

                    collection.SourceSavingAccountID = sourceSavingAcc.SavingAccountID;
                    collection.TransferFromSavingAccountNo = sourceSavingAcc.AccountNo;
                    if (sourceSavingAcc.Customer != null)
                    {
                        collection.SavingCustomerName = $"{sourceSavingAcc.Customer.FirstName} {sourceSavingAcc.Customer.LastName}".Trim();
                    }

                    // Dynamically resolve Saving Liability Ledger via SavingLedgerHelper (no hardcoded names or silent Cash fallback)
                    int savingLedgerId = await Helpers.SavingLedgerHelper.TryResolveSavingLiabilityLedgerIdAsync(_context, sourceSavingAcc);
                    if (savingLedgerId <= 0)
                    {
                        return BadRequest(new { message = Helpers.SavingLedgerHelper.GetMissingMappingErrorMessage(sourceSavingAcc.AccountNo) });
                    }
                    cashLedgerId = savingLedgerId;
                }

                // Find or create Interest Waiver Expense Ledger
                var waiverLedger = await _context.Ledgers.FirstOrDefaultAsync(l => l.LedgerName.Contains("१३३ कर्ज व्याज सूट") || l.LedgerName.Contains("व्याज सूट") || l.LedgerName.ToLower().Contains("interest waiver"));
                if (waiverLedger == null)
                {
                    var expGroup = await _context.AccountGroups.FirstOrDefaultAsync(g => g.GroupName.Contains("खर्च") || g.GroupName.Contains("Expense")) ?? await _context.AccountGroups.FirstOrDefaultAsync();
                    if (expGroup != null)
                    {
                        waiverLedger = new Ledger
                        {
                            GroupID = expGroup.GroupID,
                            LedgerName = "१३३ कर्ज व्याज सूट",
                            AccountType = "Expense",
                            OpeningBalance = 0,
                            OpeningBalanceType = "Dr",
                            IsActive = true
                        };
                        _context.Ledgers.Add(waiverLedger);
                        await _context.SaveChangesAsync();
                    }
                }

                // Load contra ledgers
                var ledgerOverdueIntRec = await _context.Ledgers.FirstOrDefaultAsync(l => l.LedgerName == "थकीत व्याज येणे खाते");
                var ledgerOverdueIntProv = await _context.Ledgers.FirstOrDefaultAsync(l => l.LedgerName == "थकीत व्याज तरतूद खाते");
                var ledgerOverdueRecRec = await _context.Ledgers.FirstOrDefaultAsync(l => l.LedgerName == "थकीत वसुली खर्च येणे खाते");
                var ledgerOverdueRecProv = await _context.Ledgers.FirstOrDefaultAsync(l => l.LedgerName == "थकीत वसुली खर्च तरतूद खाते");

                decimal totalFees = collection.Fees?.Sum(f => f.Amount) ?? 0;
                decimal totalReceiptAmount = collection.TotalAmountReceived + totalFees;
                decimal bookedPrincipalWaived = collection.IsOTS ? Math.Max(0m, preLoanPrin - collection.PrincipalCollected) : 0m;
                decimal bookedInterestWaived = collection.IsOTS
                    ? Math.Max(0m, preBookedInt - collection.ReceivableInterestCollected)
                    : Math.Min(Math.Max(0m, collection.InterestWaived), Math.Max(0m, preBookedInt - collection.ReceivableInterestCollected));
                decimal bookedPenaltyWaived = collection.IsOTS
                    ? Math.Max(0m, preBookedPen - collection.PenaltyInterestCollected)
                    : Math.Min(Math.Max(0m, collection.PenaltyWaived), Math.Max(0m, preBookedPen - collection.PenaltyInterestCollected));
                decimal totalWaiverAmount = bookedPrincipalWaived + bookedInterestWaived + bookedPenaltyWaived;
                if (totalWaiverAmount > 0m && waiverLedger == null)
                {
                    await transaction.RollbackAsync();
                    return BadRequest(new { message = "कर्ज सूट (OTS / Interest Waiver) नोंदवण्यासाठी व्याज सूट खर्च लेजर सापडले नाही." });
                }

                // Create Voucher under the Collecting Branch (where cash is physically received)
                var branch = await _context.Branches.FindAsync(collectingBranch);
                string branchCode = branch?.BranchCode ?? "HQ";
                string voucherType = (collection.PaymentMode == "Cash" || isBankMode) ? "Receipt" : "Journal";
                string typeCode = voucherType == "Receipt" ? "REC" : "JV";

                var activeYear = await Helpers.FinancialYearResolverHelper.ResolveActiveFinancialYearAsync(_context, collection.CollectionDate, null, User);
                string fy = Helpers.FinancialYearResolverHelper.FormatShortFyCode(activeYear, "26-27");

                int count = await Helpers.VoucherNumberHelper.NextSequenceAsync(_context, $"{branchCode}-{typeCode}-{fy}-", 5);
                string voucherNo = $"{branchCode}-{typeCode}-{fy}-{count:D5}";
                while (await _context.Vouchers.AnyAsync(v => v.VoucherNo == voucherNo))
                {
                    count++;
                    voucherNo = $"{branchCode}-{typeCode}-{fy}-{count:D5}";
                }

                var sanstha = await _context.SansthaDetails.FirstOrDefaultAsync();
                // Strict 100% Maker-Checker policy (auto-post removed)
                // All loan collection vouchers require Manager/Checker passing
                decimal totalVoucherAmt = totalReceiptAmount + totalWaiverAmount;
                var (vStatus, _, _) = await Helpers.ApprovalPolicyHelper.DetermineVoucherStatusAsync(_context, totalVoucherAmt, collection.ApprovedByUserID ?? userId);

                string borrowerName = loanAccFetched?.Customer != null 
                    ? $"{loanAccFetched.Customer.FirstName} {loanAccFetched.Customer.LastName}".Trim() 
                    : (loanAccFetched?.Member?.Customer != null 
                        ? $"{loanAccFetched.Member.Customer.FirstName} {loanAccFetched.Member.Customer.LastName}".Trim() 
                        : "Borrower");

                int targetHomeBranchId = collection.HomeBranchID ?? loanAccFetched?.BranchID ?? collectingBranch;
                bool isCrossBranchTxn = (collectingBranch != targetHomeBranchId);
                int? custId = loanAccFetched?.CustomerID;
                int? memId = loanAccFetched?.MemberID;
                int? drCustId = (isSavingMode && sourceSavingAcc != null)
                    ? sourceSavingAcc.CustomerID
                    : ((isPigmyMode && sourcePigmyAcc != null) ? sourcePigmyAcc.CustomerID : custId);

                int parentOirLinkVoucherId = 0;
                Voucher? parentOirLinkVoucher = null;

                if (!isCrossBranchTxn)
                {
                    // STANDARD SINGLE-BRANCH VOUCHER
                    var voucher = new Voucher
                    {
                        BranchID = collectingBranch,
                        VoucherNo = voucherNo,
                        VoucherDate = collection.CollectionDate,
                        VoucherType = voucherType,
                        Narration = $"Loan Collection (Rect No: {collection.ReceiptNo}) from {borrowerName} (A/C: {loanAccFetched?.LoanAccountNo}){(collection.IsOTS ? " [OTS / One Time Settlement]" : "")}",
                        TotalAmount = totalVoucherAmt,
                        Status = vStatus,
                        ApprovedBy = vStatus == "Approved" ? (collection.ApprovedByUserID ?? userId ?? 1) : null,
                        ApprovedOn = vStatus == "Approved" ? DateTime.Now : null
                    };
                    
                    _context.Vouchers.Add(voucher);
                    await _context.SaveChangesAsync();

                    // Add Voucher Details
                    if (cashLedgerId > 0 && totalReceiptAmount > 0)
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = voucher.VoucherID, LedgerID = cashLedgerId, DrCr = "Dr", Amount = totalReceiptAmount, CustomerID = drCustId, MemberID = drCustId == custId ? memId : null });

                    if (waiverLedger != null && totalWaiverAmount > 0)
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = voucher.VoucherID, LedgerID = waiverLedger.LedgerID, DrCr = "Dr", Amount = totalWaiverAmount, CustomerID = custId, MemberID = memId });

                    // Credit Lines in Recovery Waterfall Order: 1) Scheme/Other Fee Ledgers -> 2) Penal -> 3) Receivable Int -> 4) Current Int -> 5) Surcharge -> 6) Principal
                    if (collection.Fees != null)
                    {
                        foreach(var fee in collection.Fees)
                        {
                            if (fee.Amount > 0 && fee.LedgerID > 0)
                            {
                                _context.VoucherDetails.Add(new VoucherDetail { VoucherID = voucher.VoucherID, LedgerID = fee.LedgerID, DrCr = "Cr", Amount = fee.Amount, CustomerID = custId, MemberID = memId });
                            }
                        }
                    }

                    if (overdueInterestLedgerId > 0 && collection.PenaltyInterestCollected > 0)
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = voucher.VoucherID, LedgerID = overdueInterestLedgerId, DrCr = "Cr", Amount = collection.PenaltyInterestCollected, CustomerID = custId, MemberID = memId });

                    if (receivableInterestLedgerId > 0 && collection.ReceivableInterestCollected > 0)
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = voucher.VoucherID, LedgerID = receivableInterestLedgerId, DrCr = "Cr", Amount = collection.ReceivableInterestCollected, CustomerID = custId, MemberID = memId });

                    if (interestLedgerId > 0 && collection.InterestCollected > 0)
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = voucher.VoucherID, LedgerID = interestLedgerId, DrCr = "Cr", Amount = collection.InterestCollected, CustomerID = custId, MemberID = memId });

                    if (surchargeLedgerId > 0 && collection.SurchargeCollected > 0)
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = voucher.VoucherID, LedgerID = surchargeLedgerId, DrCr = "Cr", Amount = collection.SurchargeCollected, CustomerID = custId, MemberID = memId });

                    if (loanLedgerId > 0 && collection.PrincipalCollected > 0)
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = voucher.VoucherID, LedgerID = loanLedgerId, DrCr = "Cr", Amount = collection.PrincipalCollected, CustomerID = custId, MemberID = memId });

                    // Voucher details and collection link will be saved in the consolidated batch SaveChangesAsync
                    collection.VoucherID = voucher.VoucherID;
                    if (recoveryExpenseLedgerId > 0 && expensesPaid > 0)
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = voucher.VoucherID, LedgerID = recoveryExpenseLedgerId, DrCr = "Cr", Amount = expensesPaid, CustomerID = custId, MemberID = memId });
                    if (loanLedgerId > 0 && bookedPrincipalWaived > 0)
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = voucher.VoucherID, LedgerID = loanLedgerId, DrCr = "Cr", Amount = bookedPrincipalWaived, CustomerID = custId, MemberID = memId });
                    if (receivableInterestLedgerId > 0 && bookedInterestWaived > 0)
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = voucher.VoucherID, LedgerID = receivableInterestLedgerId, DrCr = "Cr", Amount = bookedInterestWaived, CustomerID = custId, MemberID = memId });
                    if (overdueInterestLedgerId > 0 && bookedPenaltyWaived > 0)
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = voucher.VoucherID, LedgerID = overdueInterestLedgerId, DrCr = "Cr", Amount = bookedPenaltyWaived, CustomerID = custId, MemberID = memId });
                    await Helpers.VoucherBalanceHelper.EnsureBalancedInContextAsync(_context, voucher.VoucherID, voucher.VoucherNo);
                    collection.HomeBranchVoucherID = null;
                    parentOirLinkVoucherId = voucher.VoucherID;
                    parentOirLinkVoucher = voucher;
                }
                else
                {
                    // DUAL-VOUCHER IBT (INTER-BRANCH TRANSFER) ARCHITECTURE
                    var (counterIbtLedgerId, homeIbtLedgerId) = await Helpers.IbtLedgerHelper.GetDirectionalPairIbtLedgerIdsAsync(_context, collectingBranch, targetHomeBranchId);

                    // 1. Voucher 1: Collecting / Counter Branch (Dr Cash, Cr IBT)
                    var counterVoucher = new Voucher
                    {
                        BranchID = collectingBranch,
                        VoucherNo = voucherNo,
                        VoucherDate = collection.CollectionDate,
                        VoucherType = voucherType,
                        Narration = $"[आंतर-शाखा वसुली] खातेदार: {borrowerName} (कर्ज खाते: {loanAccFetched?.LoanAccountNo}, मूळ शाखा #{targetHomeBranchId}) साठी काऊंटरवर रोख जमा (पावती क्र: {collection.ReceiptNo})",
                        TotalAmount = totalReceiptAmount,
                        Status = vStatus,
                        IsIbtVoucher = true,
                        TargetBranchID = targetHomeBranchId,
                        ApprovedBy = vStatus == "Approved" ? (collection.ApprovedByUserID ?? userId ?? 1) : null,
                        ApprovedOn = vStatus == "Approved" ? DateTime.Now : null
                    };
                    _context.Vouchers.Add(counterVoucher);

                    // 2. Voucher 2: Home Branch Settlement (Dr IBT, Cr Loan Principal, Cr Interest, Cr Penalty, Cr Surcharge, Cr Fees)
                    var homeBranch = await _context.Branches.FindAsync(targetHomeBranchId);
                    string hbCode = homeBranch?.BranchCode ?? "HB";
                    int countHb = await Helpers.VoucherNumberHelper.NextSequenceAsync(_context, $"{hbCode}-JV-{fy}-", 5);
                    string voucherNoHb = $"{hbCode}-JV-{fy}-{countHb:D5}";
                    while (await _context.Vouchers.AnyAsync(v => v.VoucherNo == voucherNoHb))
                    {
                        countHb++;
                        voucherNoHb = $"{hbCode}-JV-{fy}-{countHb:D5}";
                    }

                    var homeVoucher = new Voucher
                    {
                        BranchID = targetHomeBranchId,
                        VoucherNo = voucherNoHb,
                        VoucherDate = collection.CollectionDate,
                        VoucherType = "Journal",
                        Narration = $"[आंतर-शाखा जमा] काऊंटर शाखा #{collectingBranch} कडून वसुली जमा (खातेदार: {borrowerName}, कर्ज खाते: {loanAccFetched?.LoanAccountNo}, पावती क्र: {collection.ReceiptNo}){(collection.IsOTS ? " [OTS / One Time Settlement]" : "")}",
                        TotalAmount = totalVoucherAmt,
                        Status = vStatus,
                        IsIbtVoucher = true,
                        TargetBranchID = collectingBranch,
                        ApprovedBy = vStatus == "Approved" ? (collection.ApprovedByUserID ?? userId ?? 1) : null,
                        ApprovedOn = vStatus == "Approved" ? DateTime.Now : null
                    };
                    _context.Vouchers.Add(homeVoucher);
                    await _context.SaveChangesAsync();

                    if (cashLedgerId > 0 && totalReceiptAmount > 0)
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = counterVoucher.VoucherID, LedgerID = cashLedgerId, DrCr = "Dr", Amount = totalReceiptAmount, CustomerID = drCustId, MemberID = drCustId == custId ? memId : null });

                    if (counterIbtLedgerId > 0 && totalReceiptAmount > 0)
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = counterVoucher.VoucherID, LedgerID = counterIbtLedgerId, DrCr = "Cr", Amount = totalReceiptAmount, CustomerID = custId, MemberID = memId });

                    if (homeIbtLedgerId > 0 && totalReceiptAmount > 0)
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = homeVoucher.VoucherID, LedgerID = homeIbtLedgerId, DrCr = "Dr", Amount = totalReceiptAmount, CustomerID = custId, MemberID = memId });

                    if (waiverLedger != null && totalWaiverAmount > 0)
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = homeVoucher.VoucherID, LedgerID = waiverLedger.LedgerID, DrCr = "Dr", Amount = totalWaiverAmount, CustomerID = custId, MemberID = memId });

                    if (collection.Fees != null)
                    {
                        foreach(var fee in collection.Fees)
                        {
                            if (fee.Amount > 0 && fee.LedgerID > 0)
                                _context.VoucherDetails.Add(new VoucherDetail { VoucherID = homeVoucher.VoucherID, LedgerID = fee.LedgerID, DrCr = "Cr", Amount = fee.Amount, CustomerID = custId, MemberID = memId });
                        }
                    }

                    if (overdueInterestLedgerId > 0 && collection.PenaltyInterestCollected > 0)
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = homeVoucher.VoucherID, LedgerID = overdueInterestLedgerId, DrCr = "Cr", Amount = collection.PenaltyInterestCollected, CustomerID = custId, MemberID = memId });

                    if (receivableInterestLedgerId > 0 && collection.ReceivableInterestCollected > 0)
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = homeVoucher.VoucherID, LedgerID = receivableInterestLedgerId, DrCr = "Cr", Amount = collection.ReceivableInterestCollected, CustomerID = custId, MemberID = memId });

                    if (interestLedgerId > 0 && collection.InterestCollected > 0)
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = homeVoucher.VoucherID, LedgerID = interestLedgerId, DrCr = "Cr", Amount = collection.InterestCollected, CustomerID = custId, MemberID = memId });

                    if (surchargeLedgerId > 0 && collection.SurchargeCollected > 0)
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = homeVoucher.VoucherID, LedgerID = surchargeLedgerId, DrCr = "Cr", Amount = collection.SurchargeCollected, CustomerID = custId, MemberID = memId });

                    if (loanLedgerId > 0 && collection.PrincipalCollected > 0)
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = homeVoucher.VoucherID, LedgerID = loanLedgerId, DrCr = "Cr", Amount = collection.PrincipalCollected, CustomerID = custId, MemberID = memId });

                    // Link the two paired vouchers
                    counterVoucher.RelatedVoucherID = homeVoucher.VoucherID;
                    homeVoucher.RelatedVoucherID = counterVoucher.VoucherID;

                    collection.VoucherID = counterVoucher.VoucherID;
                    if (recoveryExpenseLedgerId > 0 && expensesPaid > 0)
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = homeVoucher.VoucherID, LedgerID = recoveryExpenseLedgerId, DrCr = "Cr", Amount = expensesPaid, CustomerID = custId, MemberID = memId });
                    if (loanLedgerId > 0 && bookedPrincipalWaived > 0)
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = homeVoucher.VoucherID, LedgerID = loanLedgerId, DrCr = "Cr", Amount = bookedPrincipalWaived, CustomerID = custId, MemberID = memId });
                    if (receivableInterestLedgerId > 0 && bookedInterestWaived > 0)
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = homeVoucher.VoucherID, LedgerID = receivableInterestLedgerId, DrCr = "Cr", Amount = bookedInterestWaived, CustomerID = custId, MemberID = memId });
                    if (overdueInterestLedgerId > 0 && bookedPenaltyWaived > 0)
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = homeVoucher.VoucherID, LedgerID = overdueInterestLedgerId, DrCr = "Cr", Amount = bookedPenaltyWaived, CustomerID = custId, MemberID = memId });
                    await Helpers.VoucherBalanceHelper.EnsureBalancedInContextAsync(_context, counterVoucher.VoucherID, counterVoucher.VoucherNo);
                    await Helpers.VoucherBalanceHelper.EnsureBalancedInContextAsync(_context, homeVoucher.VoucherID, homeVoucher.VoucherNo);
                    collection.HomeBranchVoucherID = homeVoucher.VoucherID;
                    parentOirLinkVoucherId = homeVoucher.VoucherID;
                    parentOirLinkVoucher = homeVoucher;
                }

                // Separate linked Journal Voucher (JV) for NPA Overdue Interest Reserve (OIR) contra release
                // Prevents mixing non-cash contra legs into Cash Receipt vouchers and only fires when actual provision was held.
                decimal oirIntContraAmt = (isNpa &&
                                           actualProvisionRelease > 0m &&
                                           ledgerOverdueIntProv != null &&
                                           ledgerOverdueIntRec != null &&
                                           receivableInterestLedgerId != ledgerOverdueIntRec.LedgerID)
                    ? actualProvisionRelease
                    : 0m;
                decimal oirExpContraAmt = (isNpa &&
                                           expensesPaid > 0m &&
                                           ledgerOverdueRecProv != null &&
                                           ledgerOverdueRecRec != null &&
                                           recoveryExpenseLedgerId != ledgerOverdueRecRec.LedgerID)
                    ? expensesPaid
                    : 0m;
                decimal totalOirContraAmt = Math.Round(oirIntContraAmt + oirExpContraAmt, 2, MidpointRounding.AwayFromZero);

                if (totalOirContraAmt > 0m && parentOirLinkVoucherId > 0)
                {
                    var oirBranch = await _context.Branches.FindAsync(targetHomeBranchId);
                    string oirBranchCode = oirBranch?.BranchCode ?? branchCode;
                    int oirCount = await Helpers.VoucherNumberHelper.NextSequenceAsync(_context, $"{oirBranchCode}-JV-{fy}-", 5);
                    string oirVoucherNo = $"{oirBranchCode}-JV-{fy}-{oirCount:D5}";
                    while (await _context.Vouchers.AnyAsync(v => v.VoucherNo == oirVoucherNo))
                    {
                        oirCount++;
                        oirVoucherNo = $"{oirBranchCode}-JV-{fy}-{oirCount:D5}";
                    }

                    var oirVoucher = new Voucher
                    {
                        BranchID = targetHomeBranchId,
                        VoucherNo = oirVoucherNo,
                        VoucherDate = collection.CollectionDate,
                        VoucherType = "Journal",
                        Narration = $"[NPA तरतूद समायोजन] कर्ज वसुली पावती क्र. {collection.ReceiptNo} ({borrowerName}, खाते: {loanAccFetched?.LoanAccountNo})",
                        TotalAmount = totalOirContraAmt,
                        Status = vStatus,
                        RelatedVoucherID = parentOirLinkVoucherId,
                        ApprovedBy = vStatus == "Approved" ? (collection.ApprovedByUserID ?? userId ?? 1) : null,
                        ApprovedOn = vStatus == "Approved" ? DateTime.Now : null
                    };
                    _context.Vouchers.Add(oirVoucher);
                    await _context.SaveChangesAsync();

                    if (!isCrossBranchTxn && parentOirLinkVoucher != null && !parentOirLinkVoucher.RelatedVoucherID.HasValue)
                    {
                        parentOirLinkVoucher.RelatedVoucherID = oirVoucher.VoucherID;
                    }

                    if (oirIntContraAmt > 0m && ledgerOverdueIntProv != null && ledgerOverdueIntRec != null)
                    {
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = oirVoucher.VoucherID, LedgerID = ledgerOverdueIntProv.LedgerID, DrCr = "Dr", Amount = oirIntContraAmt, CustomerID = custId, MemberID = memId });
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = oirVoucher.VoucherID, LedgerID = ledgerOverdueIntRec.LedgerID, DrCr = "Cr", Amount = oirIntContraAmt, CustomerID = custId, MemberID = memId });
                    }
                    if (oirExpContraAmt > 0m && ledgerOverdueRecProv != null && ledgerOverdueRecRec != null)
                    {
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = oirVoucher.VoucherID, LedgerID = ledgerOverdueRecProv.LedgerID, DrCr = "Dr", Amount = oirExpContraAmt, CustomerID = custId, MemberID = memId });
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = oirVoucher.VoucherID, LedgerID = ledgerOverdueRecRec.LedgerID, DrCr = "Cr", Amount = oirExpContraAmt, CustomerID = custId, MemberID = memId });
                    }

                    await Helpers.VoucherBalanceHelper.EnsureBalancedInContextAsync(_context, oirVoucher.VoucherID, oirVoucher.VoucherNo);
                }

                // If PaymentMode is Saving Transfer, auto-debit member's Saving Account
                if (collection.PaymentMode == "Saving Transfer" || collection.PaymentMode == "Saving")
                {
                    SavingAccountMaster? savingAccount = sourceSavingAcc;
                    if (savingAccount == null && collection.SourceSavingAccountID.HasValue && collection.SourceSavingAccountID.Value > 0)
                    {
                        savingAccount = await _context.SavingAccountMasters.FirstOrDefaultAsync(s => s.SavingAccountID == collection.SourceSavingAccountID.Value);
                    }
                    if (savingAccount == null && !string.IsNullOrEmpty(collection.TransferFromSavingAccountNo))
                    {
                        savingAccount = await _context.SavingAccountMasters.FirstOrDefaultAsync(s => s.AccountNo == collection.TransferFromSavingAccountNo);
                    }
                    if (custId == null)
                    {
                        custId = loanAccFetched?.Customer?.CustomerID ?? loanAccFetched?.Member?.CustomerID;
                    }
                    if (savingAccount == null && custId != null)
                    {
                        savingAccount = await _context.SavingAccountMasters.FirstOrDefaultAsync(s => s.CustomerID == custId.Value && s.Status == "Active");
                    }

                    if (savingAccount != null && totalReceiptAmount > 0)
                    {
                        savingAccount.CurrentBalance -= totalReceiptAmount;
                        _context.Entry(savingAccount).State = EntityState.Modified;

                        var savingTxn = new SavingTransaction
                        {
                            SavingAccountID = savingAccount.SavingAccountID,
                            CustomerID = savingAccount.CustomerID,
                            BranchID = collection.BranchID > 0 ? collection.BranchID : savingAccount.BranchID,
                            TransactionDate = collection.CollectionDate,
                            TransactionType = "Withdrawal",
                            Amount = totalReceiptAmount,
                            BalanceAfterTxn = savingAccount.CurrentBalance,
                            PaymentMode = "Transfer",
                            VoucherNo = voucherNo,
                            Narration = $"Loan Collection Debit for Loan A/C: {loanAccFetched?.LoanAccountNo} (Receipt No: {collection.ReceiptNo})"
                        };
                        _context.SavingTransactions.Add(savingTxn);
                    }
                }

                // If PaymentMode is Pigmy Transfer, auto-debit member's Pigmy Account
                if ((collection.PaymentMode == "Pigmy Transfer" || collection.PaymentMode == "Pigmy") && sourcePigmyAcc != null && totalReceiptAmount > 0)
                {
                    decimal newPigmyBal = Math.Max(0, sourcePigmyAcc.TotalDepositedAmount - totalReceiptAmount);
                    collection.PigmyBalanceAfter = newPigmyBal;

                    sourcePigmyAcc.TotalDepositedAmount = newPigmyBal;
                    sourcePigmyAcc.TotalWithdrawnAmount += totalReceiptAmount;
                    sourcePigmyAcc.LastWithdrawalDate = collection.CollectionDate;

                    if (collection.PigmyTransferType == "CLOSURE")
                    {
                        sourcePigmyAcc.Status = "Closed";
                        sourcePigmyAcc.TotalDepositedAmount = 0;
                    }
                    _context.Entry(sourcePigmyAcc).State = EntityState.Modified;

                    var pigmyTxn = new PigmyTransaction
                    {
                        PigmyAccountID = sourcePigmyAcc.PigmyAccountID,
                        TransactionDate = collection.CollectionDate,
                        ValueDate = collection.CollectionDate,
                        TransactionType = "LOAN_TRANSFER",
                        DrAmount = totalReceiptAmount,
                        CrAmount = 0,
                        BalanceAmount = sourcePigmyAcc.TotalDepositedAmount,
                        Narration = $"कर्ज खात्याला वर्ग ₹{totalReceiptAmount:N2} (कर्ज खाते: {loanAccFetched?.LoanAccountNo}, पावती क्र: {collection.ReceiptNo})",
                        ReferenceId = collection.ReceiptNo,
                        MakerId = userId ?? 1,
                        PostedOn = DateTime.Now
                    };
                    _context.PigmyTransactions.Add(pigmyTxn);
                }

                await _context.SaveChangesAsync();

                await transaction.CommitAsync();

                bool isLoanFullySettled = (loanAccount.PrincipalBalance <= 0 || loanAccount.Status == "Closed" || loanAccount.Status == "Closed_OTS");
                if (isLoanFullySettled)
                {
                    var activeCollaterals = await _context.LoanDepositCollaterals
                        .Where(c => c.LoanAccountID == loanAccount.LoanAccountID && c.LienStatus == "LienMarked")
                        .Select(c => new
                        {
                            c.CollateralID,
                            c.DepositAccountNo,
                            c.CollateralType,
                            c.DepositAccountID,
                            c.LienAmount,
                            c.LienStatus
                        })
                        .ToListAsync();

                    object? goldCustodySummary = null;
                    bool hasGoldRows = await _context.GoldLoanDetails
                        .AsNoTracking()
                        .AnyAsync(g => g.LoanAccountID == loanAccount.LoanAccountID ||
                                       (loanAccount.LoanApplicationID.HasValue && g.LoanApplicationID == loanAccount.LoanApplicationID.Value));

                    if (Helpers.GoldCustodyAndBorrowingHelper.IsGoldLoanAccount(loanAccFetched ?? loanAccount, loanRate, null, hasGoldRows))
                    {
                        var goldCustody = await _context.GoldLoanCustodies
                            .AsNoTracking()
                            .Include(c => c.OwnLocker)
                            .Include(c => c.ExternalLocker)
                            .Include(c => c.ActiveBorrowing)
                            .FirstOrDefaultAsync(c => c.LoanAccountID == loanAccount.LoanAccountID);

                        if (goldCustody == null)
                        {
                            await Helpers.GoldCustodyAndBorrowingHelper.EnsureOrSyncGoldCustodyAsync(
                                _context,
                                loanAccFetched ?? loanAccount,
                                1,
                                collection.CollectionDate);

                            goldCustody = await _context.GoldLoanCustodies
                                .AsNoTracking()
                                .Include(c => c.OwnLocker)
                                .Include(c => c.ExternalLocker)
                                .Include(c => c.ActiveBorrowing)
                                .FirstOrDefaultAsync(c => c.LoanAccountID == loanAccount.LoanAccountID);
                        }

                        if (goldCustody != null)
                        {
                            goldCustodySummary = new
                            {
                                isGoldLoan = true,
                                goldCustody.GoldCustodyID,
                                goldCustody.PacketNumber,
                                goldCustody.SealNumber,
                                goldCustody.CustodyStatus,
                                locationDisplay = Helpers.GoldCustodyAndBorrowingHelper.FormatCustodyLocationSummary(goldCustody),
                                isRepledged = string.Equals(goldCustody.CustodyStatus, "REPLEDGED_BORROWING", StringComparison.OrdinalIgnoreCase),
                                isAlreadyReleased = string.Equals(goldCustody.CustodyStatus, "RELEASED_TO_CUSTOMER", StringComparison.OrdinalIgnoreCase),
                                goldCustody.ActiveBorrowingID,
                                repledgedLenderName = goldCustody.ActiveBorrowing?.LenderName,
                                repledgedBorrowingNo = goldCustody.ActiveBorrowing?.BorrowingNo,
                                goldCustody.TotalOrnamentsCount,
                                goldCustody.TotalNetWeight
                            };
                        }
                    }

                    return CreatedAtAction("GetLoanCollection", new { id = collection.LoanCollectionID }, new
                    {
                        collection.LoanCollectionID,
                        collection.LoanAccountID,
                        collection.ReceiptNo,
                        collection.CollectionDate,
                        collection.TotalAmountReceived,
                        collection.Fees,
                        feesTotal = totalFees,
                        totalReceiptAmount,
                        collection.PrincipalCollected,
                        collection.ReceivableInterestCollected,
                        collection.InterestCollected,
                        collection.PenaltyInterestCollected,
                        collection.SurchargeCollected,
                        isLoanFullySettled = true,
                        settledLoanAccountNo = loanAccount.LoanAccountNo,
                        activeCollaterals = activeCollaterals,
                        goldCustodySummary
                    });
                }

                return CreatedAtAction("GetLoanCollection", new { id = collection.LoanCollectionID }, collection);
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                if (ex is InvalidOperationException) { return BadRequest(new { message = ex.Message }); }
                string detailedError = ex.InnerException?.Message ?? ex.Message;
                return StatusCode(500, new { message = $"पावती जतन करताना सर्व्हर त्रुटी आली: {detailedError}" });
            }
        }

        [HttpGet("{id}")]
        public async Task<ActionResult<LoanCollection>> GetLoanCollection(int id)
        {
            var (_, _, userBranchId, isHOUser) = GetCurrentUserInfo();

            var collection = await _context.LoanCollections
                .AsNoTracking()
                .AsSplitQuery()
                .Include(c => c.Branch)
                .Include(c => c.LoanAccount)
                    .ThenInclude(l => l!.Member)
                .Include(c => c.LoanAccount)
                    .ThenInclude(l => l!.Customer)
                .Include(c => c.LoanAccount)
                    .ThenInclude(l => l!.LoanRate)
                .Include(c => c.LoanAccount)
                    .ThenInclude(l => l!.Branch)
                .Include(c => c.Fees)
                .ThenInclude(f => f.Ledger)
                .FirstOrDefaultAsync(c => c.LoanCollectionID == id);

            if (collection == null) return NotFound();

            var sessionCutoffEnd = User.ResolveSessionCutoffEnd(Request);
            if (sessionCutoffEnd.HasValue && collection.CollectionDate > sessionCutoffEnd.Value)
            {
                return NotFound();
            }

            if (!isHOUser && collection.BranchID != userBranchId)
            {
                return StatusCode(StatusCodes.Status403Forbidden, new { message = "तुम्हाला फक्त तुमच्या शाखेच्या वसुली पावत्या पाहण्याची परवानगी आहे." });
            }

            return collection;
        }

        // GET: api/LoanCollections/by-voucher/5
        [HttpGet("by-voucher/{voucherId}")]
        public async Task<ActionResult<LoanCollection>> GetLoanCollectionByVoucher(int voucherId)
        {
            var (_, _, userBranchId, isHOUser) = GetCurrentUserInfo();

            var collection = await _context.LoanCollections
                .AsNoTracking()
                .AsSplitQuery()
                .Include(c => c.Branch)
                .Include(c => c.LoanAccount)
                    .ThenInclude(l => l!.Member)
                .Include(c => c.LoanAccount)
                    .ThenInclude(l => l!.Customer)
                .Include(c => c.LoanAccount)
                    .ThenInclude(l => l!.LoanRate)
                .Include(c => c.LoanAccount)
                    .ThenInclude(l => l!.Branch)
                .Include(c => c.Fees)
                    .ThenInclude(f => f.Ledger)
                .Include(c => c.Voucher)
                .Include(c => c.HomeBranchVoucher)
                .FirstOrDefaultAsync(c => c.VoucherID == voucherId || c.HomeBranchVoucherID == voucherId);

            if (collection == null) return NotFound("या व्हाउचरशी जोडलेली कोणतीही कर्ज वसुली पावती सापडली नाही.");

            if (!isHOUser && collection.BranchID != userBranchId && collection.HomeBranchID != userBranchId)
            {
                return StatusCode(StatusCodes.Status403Forbidden, new { message = "तुम्हाला फक्त तुमच्या शाखेच्या वसुली पावत्या पाहण्याची परवानगी आहे." });
            }

            return collection;
        }

        [HttpPut("{id}")]
        public async Task<IActionResult> UpdateLoanCollectionMinor(int id, LoanCollection updatedData)
        {
            if (id != updatedData.LoanCollectionID) return BadRequest();

            var (_, _, userBranchId, isHOUser) = GetCurrentUserInfo();

            var existingCollection = await _context.LoanCollections.FindAsync(id);
            if (existingCollection == null) return NotFound();

            if (!isHOUser && existingCollection.BranchID != userBranchId)
            {
                return StatusCode(StatusCodes.Status403Forbidden, new { message = "तुम्हाला इतर शाखेची कर्ज वसुली पावती संपादित करण्याची परवानगी नाही." });
            }

            bool isOrigPigmy = existingCollection.PaymentMode == "Pigmy Transfer" || existingCollection.PaymentMode == "Pigmy";
            bool isOrigSaving = existingCollection.PaymentMode == "Saving Transfer" || existingCollection.PaymentMode == "Saving";
            bool isMinorPigmy = updatedData.PaymentMode == "Pigmy Transfer" || updatedData.PaymentMode == "Pigmy";
            if ((isOrigPigmy != isMinorPigmy) || (isOrigSaving != (updatedData.PaymentMode == "Saving Transfer" || updatedData.PaymentMode == "Saving")))
            {
                return BadRequest(new { message = "बचत / पिग्मी खाते वर्ग (Transfer) पावतीची पेमेंट पद्धत थेट बदलता येत नाही. कृपया पावती रद्द करून नवीन पावती नोंदवा." });
            }
            bool isMinorSaving = updatedData.PaymentMode == "Saving Transfer" || updatedData.PaymentMode == "Saving";
            bool isMinorBank = !isMinorPigmy && !isMinorSaving && Helpers.BankLedgerHelper.IsBankPaymentMode(updatedData.PaymentMode);
            if (isMinorBank)
            {
                int? targetBankLedgerId = updatedData.BankAccountLedgerID ?? existingCollection.BankAccountLedgerID;
                var bankCheck = await Helpers.BankLedgerHelper.ValidateBankLedgerAsync(_context, targetBankLedgerId);
                if (!bankCheck.IsValid)
                {
                    return BadRequest(bankCheck.ErrorMessage);
                }
                if (string.Equals(updatedData.PaymentMode, "Cheque", StringComparison.OrdinalIgnoreCase) && string.IsNullOrWhiteSpace(updatedData.ChequeNo))
                {
                    return BadRequest(new { message = "चेक वसुलीसाठी कृपया वैध चेक क्रमांक (Cheque No) प्रविष्ट करा." });
                }
                existingCollection.BankAccountLedgerID = bankCheck.LedgerId;
                if (!string.IsNullOrWhiteSpace(updatedData.BankName)) existingCollection.BankName = updatedData.BankName;
                existingCollection.ChequeNo = string.IsNullOrWhiteSpace(updatedData.ChequeNo) ? null : updatedData.ChequeNo.Trim();
            }
            else if (string.Equals(updatedData.PaymentMode, "Cash", StringComparison.OrdinalIgnoreCase) || isMinorPigmy || isMinorSaving)
            {
                existingCollection.BankAccountLedgerID = null;
                existingCollection.BankName = null;
                existingCollection.ChequeNo = null;
            }

            existingCollection.CollectionDate = updatedData.CollectionDate;
            existingCollection.PaymentMode = updatedData.PaymentMode;
            existingCollection.Remarks = updatedData.Remarks;

            // Also update the VoucherDate and Debit GL Ledger (Bank vs Cash) if a Voucher is associated
            if (existingCollection.VoucherID.HasValue)
            {
                var voucher = await _context.Vouchers
                    .Include(v => v.VoucherDetails)
                    .FirstOrDefaultAsync(v => v.VoucherID == existingCollection.VoucherID.Value);
                if (voucher != null)
                {
                    voucher.VoucherDate = updatedData.CollectionDate;
                    if (voucher.Status == "Approved") return BadRequest(new { message = "मंजूर (Approved) वसुली पावतीत बदल करण्यापूर्वी कृपया व्हाउचर पासिंगमधून ती अन-पास (Unpass) करा." });
                    _context.Entry(voucher).State = EntityState.Modified;

                    if (!isMinorPigmy && !isMinorSaving) { voucher.VoucherType = "Receipt"; } if (!isMinorPigmy && !isMinorSaving && voucher.VoucherDetails != null)
                    {
                        var drDetail = voucher.VoucherDetails.FirstOrDefault(vd => vd.DrCr == "Dr");
                        if (drDetail != null)
                        {
                            drDetail.LedgerID = isMinorBank && existingCollection.BankAccountLedgerID.HasValue
                                ? existingCollection.BankAccountLedgerID.Value
                                : await Helpers.CashLedgerHelper.GetCashLedgerIdAsync(_context, existingCollection.BranchID, "LOAN");
                            _context.Entry(drDetail).State = EntityState.Modified;
                        }
                    }
                }
            }

            if (existingCollection.HomeBranchVoucherID.HasValue)
            {
                var homeVoucher = await _context.Vouchers.FirstOrDefaultAsync(v => v.VoucherID == existingCollection.HomeBranchVoucherID.Value);
                if (homeVoucher != null)
                {
                    if (homeVoucher.Status == "Approved") return BadRequest(new { message = "मंजूर (Approved) आंतर-शाखा वसुली पावतीत बदल करण्यापूर्वी कृपया व्हाउचर पासिंगमधून ती अन-पास (Unpass) करा." });
                    homeVoucher.VoucherDate = updatedData.CollectionDate;
                    _context.Entry(homeVoucher).State = EntityState.Modified;
                }
            }

            _context.Entry(existingCollection).State = EntityState.Modified;

            try
            {
                await _context.SaveChangesAsync();
            }
            catch (DbUpdateConcurrencyException)
            {
                if (!LoanCollectionExists(id)) return NotFound();
                else throw;
            }

            return NoContent();
        }

        // DELETE: api/LoanCollections/5
        [HttpDelete("{id}")]
        public async Task<IActionResult> DeleteLoanCollection(int id)
        {
            var (curUserId, curUserRole, curBranchId, curIsHO) = GetCurrentUserInfo();

            var preCol = await _context.LoanCollections
                .AsNoTracking()
                .Include(c => c.Voucher)
                .Include(c => c.HomeBranchVoucher)
                .FirstOrDefaultAsync(c => c.LoanCollectionID == id);

            if (preCol == null) return NotFound(new { message = "कर्ज वसुली पावती सापडली नाही." });

            if (!curIsHO && preCol.BranchID != curBranchId)
            {
                return StatusCode(StatusCodes.Status403Forbidden, new { message = "तुम्हाला इतर शाखेची कर्ज वसुली पावती डिलीट करण्याची परवानगी नाही." });
            }

            var delEodCheckErr = await Helpers.TransactionDateGuardHelper.ValidateOpenBranchesDateAsync(
                _context,
                new[] { preCol.BranchID, preCol.HomeBranchID ?? preCol.BranchID },
                preCol.CollectionDate,
                "कर्ज वसुली पावती डिलीट");
            if (delEodCheckErr != null)
            {
                return BadRequest(new { message = delEodCheckErr });
            }

            if ((preCol.Voucher != null && preCol.Voucher.Status == "Approved") ||
                (preCol.HomeBranchVoucher != null && preCol.HomeBranchVoucher.Status == "Approved"))
            {
                return BadRequest(new { message = "मंजूर (Approved) कर्ज वसुली पावती थेट डिलीट करता येत नाही. प्रथम व्हाउचर पासिंगमधून संबंधित व्हाउचर अन-पास (Unpass) करा." });
            }

            int? targetVoucherId = (preCol.VoucherID.HasValue && preCol.VoucherID.Value > 0)
                ? preCol.VoucherID
                : ((preCol.HomeBranchVoucherID.HasValue && preCol.HomeBranchVoucherID.Value > 0) ? preCol.HomeBranchVoucherID : null);

            if (targetVoucherId.HasValue)
            {
                var delRes = await _rollbackService.DeleteVoucherWithRollbackAsync(
                    targetVoucherId.Value,
                    new Services.VoucherDeleteRequestContext
                    {
                        UserId = curUserId ?? 1,
                        Username = User?.Identity?.Name ?? "User",
                        UserRole = curUserRole,
                        UserBranchId = curBranchId,
                        IsHeadOfficeAdmin = curIsHO,
                        Reason = $"कर्ज वसुली पावती क्र. {preCol.ReceiptNo} थेट डिलीट (Hard Delete)",
                        ActionSource = "LOAN_COLLECTION_HARD_DELETE",
                        ClientIpAddress = HttpContext?.Connection?.RemoteIpAddress?.ToString()
                    });

                if (!delRes.Success)
                {
                    return StatusCode(delRes.HttpStatusCode, new { message = delRes.Message });
                }

                return Ok(new { message = "पावती व संलग्न व्हाउचर यशस्वीरित्या डिलीट व पूर्ववत केले (Receipt & Voucher hard-deleted)." });
            }

            return await DeleteLegacyUnlinkedLoanCollectionAsync(id);
        }

        private async Task<IActionResult> DeleteLegacyUnlinkedLoanCollectionAsync(int id)
        {
            var (_, _, userBranchId, isHOUser) = GetCurrentUserInfo();

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var collection = await _context.LoanCollections
                    .Include(c => c.Fees)
                    .FirstOrDefaultAsync(c => c.LoanCollectionID == id);

                if (collection == null) return NotFound("Receipt not found.");

                if (!isHOUser && collection.BranchID != userBranchId)
                {
                    return StatusCode(StatusCodes.Status403Forbidden, new { message = "तुम्हाला इतर शाखेची कर्ज वसुली पावती डिलीट करण्याची परवानगी नाही." });
                }

                // Revert LoanAccount PrincipalBalance and LastInstallmentPaidDate
                var loanAccount = await _context.LoanAccounts.FindAsync(collection.LoanAccountID);
                if (loanAccount != null)
                {
                    loanAccount.PrincipalBalance += collection.PrincipalCollected;
                    loanAccount.PurePrincipalBalance = Math.Min(loanAccount.PrincipalBalance, loanAccount.PurePrincipalBalance + collection.PrincipalCollected);
                    decimal bookedPenaltyToRestore = collection.BookedPenaltySettled ?? collection.PenaltyInterestCollected;
                    if (bookedPenaltyToRestore > 0)
                    {
                        loanAccount.OverdueInterestBalance += bookedPenaltyToRestore;
                    }
                    if (collection.PenaltyInterestCollected > 0 &&
                        loanAccount.LastPenalPostingDate.HasValue &&
                        loanAccount.LastPenalPostingDate.Value.Date == collection.CollectionDate.Date)
                    {
                        loanAccount.LastPenalPostingDate = collection.PrevLastPenalPostingDate;
                    }
                    if (collection.ReceivableInterestCollected > 0)
                    {
                        loanAccount.InterestBalance += collection.ReceivableInterestCollected;
                    }
                    if (collection.PenaltyWaived > 0)
                    {
                        loanAccount.OverdueInterestBalance += collection.PenaltyWaived;
                    }
                    if (collection.InterestWaived > 0)
                    {
                        loanAccount.InterestBalance += collection.InterestWaived;
                    }
                    if ((loanAccount.Status == "Closed" || loanAccount.Status == "Closed_OTS") &&
                        (loanAccount.PrincipalBalance > 0 || loanAccount.InterestBalance > 0 || loanAccount.OverdueInterestBalance > 0))
                    {
                        loanAccount.Status = "Active";
                        await Helpers.DepositLienHelper.RestoreLiensForReopenedLoanAsync(_context, loanAccount);
                    }

                    // Revert LastInstallmentPaidDate to latest remaining collection or null
                    var remainingCollections = await _context.LoanCollections
                        .Where(c => c.LoanAccountID == loanAccount.LoanAccountID && c.LoanCollectionID != id)
                        .OrderByDescending(c => c.CollectionDate)
                        .ThenByDescending(c => c.LoanCollectionID)
                        .ToListAsync();

                    if (remainingCollections.Any())
                    {
                        loanAccount.LastInstallmentPaidDate = remainingCollections.First().CollectionDate;
                    }
                    else
                    {
                        loanAccount.LastInstallmentPaidDate = null;
                    }

                    _context.Entry(loanAccount).State = EntityState.Modified;
                }

                // Strict Physical Hard Delete: Revert and Clean up Pigmy Account & Transactions
                if ((collection.PaymentMode == "Pigmy Transfer" || collection.PaymentMode == "Pigmy") &&
                    collection.SourcePigmyAccountID.HasValue && collection.SourcePigmyAccountID.Value > 0)
                {
                    decimal totalDeducted = collection.TotalAmountReceived + (collection.Fees?.Sum(f => f.Amount) ?? 0);
                    var pigmyAcc = await _context.PigmyAccounts.FindAsync(collection.SourcePigmyAccountID.Value);
                    if (pigmyAcc != null)
                    {
                        pigmyAcc.TotalDepositedAmount += totalDeducted;
                        if (pigmyAcc.TotalWithdrawnAmount >= totalDeducted)
                        {
                            pigmyAcc.TotalWithdrawnAmount -= totalDeducted;
                        }
                        if (collection.PigmyTransferType == "CLOSURE" && pigmyAcc.Status == "Closed")
                        {
                            pigmyAcc.Status = "Active";
                        }
                        _context.Entry(pigmyAcc).State = EntityState.Modified;

                        // Physically Hard Delete PigmyTransaction rows associated with this collection
                        var pigmyTxns = await _context.PigmyTransactions
                            .Where(pt => pt.PigmyAccountID == pigmyAcc.PigmyAccountID && 
                                         ((!string.IsNullOrEmpty(collection.ReceiptNo) && pt.ReferenceId == collection.ReceiptNo) || 
                                          (!string.IsNullOrEmpty(collection.ReceiptNo) && pt.Narration.Contains(collection.ReceiptNo))))
                            .ToListAsync();

                        if (pigmyTxns.Any())
                        {
                            _context.PigmyTransactions.RemoveRange(pigmyTxns);
                        }
                    }
                }
                else if (collection.PaymentMode == "Saving Transfer" || collection.PaymentMode == "Saving")
                {
                    SavingAccountMaster? savingAccount = null;
                    if (collection.SourceSavingAccountID.HasValue && collection.SourceSavingAccountID.Value > 0)
                    {
                        savingAccount = await _context.SavingAccountMasters.FirstOrDefaultAsync(s => s.SavingAccountID == collection.SourceSavingAccountID.Value);
                    }
                    if (savingAccount == null && !string.IsNullOrEmpty(collection.TransferFromSavingAccountNo))
                    {
                        savingAccount = await _context.SavingAccountMasters.FirstOrDefaultAsync(s => s.AccountNo == collection.TransferFromSavingAccountNo);
                    }
                    if (savingAccount != null)
                    {
                        decimal totalDeducted = collection.TotalAmountReceived + (collection.Fees?.Sum(f => f.Amount) ?? 0);
                        savingAccount.CurrentBalance += totalDeducted;
                        _context.Entry(savingAccount).State = EntityState.Modified;

                        var savingTxns = await _context.SavingTransactions
                            .Where(st => st.SavingAccountID == savingAccount.SavingAccountID && 
                                         !string.IsNullOrEmpty(collection.ReceiptNo) && st.Narration != null && st.Narration.Contains(collection.ReceiptNo))
                            .ToListAsync();
                        if (savingTxns.Any())
                        {
                            var savTxnIds = savingTxns.Select(x => x.TransactionID).ToList();
                            var savPbs = await _context.SavingPassbooks.Where(p => savTxnIds.Contains(p.TransactionID)).ToListAsync();
                            if (savPbs.Any()) _context.SavingPassbooks.RemoveRange(savPbs);
                            _context.SavingTransactions.RemoveRange(savingTxns);
                        }
                    }
                }

                // Delete associated Fees records
                if (collection.Fees != null && collection.Fees.Any())
                {
                    _context.LoanCollectionFees.RemoveRange(collection.Fees);
                }

                // Delete associated Voucher & Details if present (including IBT Home Branch Voucher)
                var voucherIdsToDelete = new List<int>();
                if (collection.VoucherID.HasValue) voucherIdsToDelete.Add(collection.VoucherID.Value);
                if (collection.HomeBranchVoucherID.HasValue) voucherIdsToDelete.Add(collection.HomeBranchVoucherID.Value);

                collection.VoucherID = null;
                collection.HomeBranchVoucherID = null;
                await _context.SaveChangesAsync();

                var vouchersToDelete = new List<Voucher>();
                foreach (var vId in voucherIdsToDelete.Distinct())
                {
                    var v = await _context.Vouchers
                        .Include(x => x.VoucherDetails)
                        .FirstOrDefaultAsync(x => x.VoucherID == vId);
                    if (v != null)
                    {
                        v.RelatedVoucherID = null; // Break circular foreign key cycle before deletion
                        vouchersToDelete.Add(v);
                    }
                }
                await _context.SaveChangesAsync();

                foreach (var v in vouchersToDelete)
                {
                    if (v.VoucherDetails != null && v.VoucherDetails.Any())
                    {
                        _context.VoucherDetails.RemoveRange(v.VoucherDetails);
                    }
                    _context.Vouchers.Remove(v);
                }

                // Remove collection record
                _context.LoanCollections.Remove(collection);
                await _context.SaveChangesAsync();

                // Resynchronize LoanInstallmentSchedules for this account
                if (loanAccount != null)
                {
                    var allSchedules = await _context.LoanInstallmentSchedules
                        .Where(s => s.LoanAccountID == loanAccount.LoanAccountID)
                        .OrderBy(s => s.InstallmentNo)
                        .ToListAsync();

                    if (allSchedules.Any())
                    {
                        var remainingCollections = await _context.LoanCollections
                            .Where(c => c.LoanAccountID == loanAccount.LoanAccountID && c.LoanCollectionID != id)
                            .ToListAsync();

                        Services.LoanScheduleGenerator.SynchronizeSchedules(loanAccount, allSchedules, remainingCollections);
                        foreach (var schedule in allSchedules)
                        {
                            _context.Entry(schedule).State = EntityState.Modified;
                        }
                        await _context.SaveChangesAsync();
                    }
                }

                await transaction.CommitAsync();
                return Ok(new { message = "पावती यशस्वीरित्या डिलीट केली (Receipt deleted successfully)." });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, new { message = "पावती डिलीट करताना त्रुटी आली: " + ex.Message });
            }
        }

        private bool LoanCollectionExists(int id)
        {
            return _context.LoanCollections.Any(e => e.LoanCollectionID == id);
        }
    }
}
