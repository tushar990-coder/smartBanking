using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Bhisi.Api.Data;
using Bhisi.Api.Helpers;
using Bhisi.Api.Models;

namespace Bhisi.Api.Controllers
{
    [Route("api/[controller]")]
    [ApiController]
    [Authorize]
    [EnforceBranchScope]
    public class CrrReportController : ControllerBase
    {
        private readonly AppDbContext _context;

        public CrrReportController(AppDbContext context)
        {
            _context = context;
        }

        private sealed class LiquidBankLedgerMeta
        {
            public required Ledger Ledger { get; init; }
            public bool IsSavingBank { get; init; }
            public required string DisplayAccountType { get; init; }
        }

        private sealed class LiquidCashAndBankScopeResult
        {
            public List<Ledger> CashLedgers { get; init; } = new();
            public List<LiquidBankLedgerMeta> LiquidBankLedgers { get; init; } = new();
            public Dictionary<int, string> DedicatedCashLedgerBranchNames { get; init; } = new();
        }

        private sealed class DepositAsOfSummary
        {
            public decimal FixedDeposits { get; init; }
            public decimal SavingDeposits { get; init; }
            public decimal RecurringDeposits { get; init; }
            public decimal PigmyDeposits { get; init; }
            public decimal TotalDeposits => Math.Round(FixedDeposits + SavingDeposits + RecurringDeposits + PigmyDeposits, 2);
            public HashSet<int> AllDepositPrincipalLedgerIds { get; init; } = new();
        }

        private async Task<SansthaDetail?> GetSansthaAsync()
        {
            return await _context.SansthaDetails.AsNoTracking().FirstOrDefaultAsync();
        }

        private static string BuildFormattedAddress(SansthaDetail? sanstha)
        {
            if (sanstha == null) return string.Empty;
            if (!string.IsNullOrWhiteSpace(sanstha.Address))
                return sanstha.Address.Trim();

            var parts = new List<string>();
            if (!string.IsNullOrWhiteSpace(sanstha.Village)) parts.Add($"मु. पो. {sanstha.Village.Trim()}");
            if (!string.IsNullOrWhiteSpace(sanstha.Taluka)) parts.Add($"ता. {sanstha.Taluka.Trim()}");
            if (!string.IsNullOrWhiteSpace(sanstha.District)) parts.Add($"जि. {sanstha.District.Trim()}");
            if (!string.IsNullOrWhiteSpace(sanstha.PinCode)) parts.Add(sanstha.PinCode.Trim());
            return string.Join(", ", parts);
        }

        /// <summary>
        /// Single-Source-of-Truth resolver for Physical Cash Ledgers and Liquid Demand Bank Ledgers
        /// (Bank Current + Bank Saving Demand Accounts), strictly excluding Investment Module FD/Share/Reserve
        /// ledgers, Cash Shortage/Excess P&amp;L ledgers, and Bank OD/CC Borrowing facilities.
        /// </summary>
        private async Task<LiquidCashAndBankScopeResult> ResolveLiquidCashAndBankLedgersAsync()
        {
            var scope = await BankLedgerHelper.ResolveCashAndBankScopeAsync(_context);
            var allLedgers = await _context.Ledgers.AsNoTracking()
                .Where(l => l.IsActive)
                .OrderBy(l => l.LedgerID)
                .ToListAsync();

            var explicitOdIds = new HashSet<int>();
            try
            {
                var odBorrowings = await _context.SansthaBorrowings.AsNoTracking()
                    .Where(sb => sb.BorrowingType == "CASH_CREDIT_OD" && sb.Status != "Cancelled")
                    .Select(sb => new { sb.BorrowingLiabilityLedgerID, sb.BankLedgerID })
                    .ToListAsync();
                foreach (var sb in odBorrowings)
                {
                    if (sb.BorrowingLiabilityLedgerID > 0)
                        explicitOdIds.Add(sb.BorrowingLiabilityLedgerID);
                    if (sb.BankLedgerID.HasValue && sb.BankLedgerID.Value > 0)
                        explicitOdIds.Add(sb.BankLedgerID.Value);
                }
            }
            catch
            {
                // Tolerate legacy schemas without SansthaBorrowings
            }

            var cashLedgers = allLedgers
                .Where(l => scope.CashLedgerIds.Contains(l.LedgerID))
                .ToList();

            var liquidBankLedgers = new List<LiquidBankLedgerMeta>();
            foreach (var bl in allLedgers.Where(l => scope.BankLedgerIds.Contains(l.LedgerID)))
            {
                string lname = (bl.LedgerName ?? string.Empty).Trim();
                string lnameLower = lname.ToLowerInvariant();
                string accType = (bl.AccountType ?? string.Empty).Trim();

                bool isOdOrCcAccount =
                    explicitOdIds.Contains(bl.LedgerID) ||
                    string.Equals(accType, "OD Account", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(accType, "CC Account", StringComparison.OrdinalIgnoreCase) ||
                    lname.Contains("अधिकर्ष") ||
                    lname.Contains("कॅश क्रेडिट") ||
                    lname.Contains("ओव्हरड्राफ्ट") ||
                    lnameLower.Contains("overdraft") ||
                    lnameLower.Contains("cash credit") ||
                    lnameLower.Contains("bank od") ||
                    lnameLower.Contains("od a/c") ||
                    lnameLower.Contains("cc a/c") ||
                    lnameLower.EndsWith(" od") ||
                    lnameLower.StartsWith("od ") ||
                    lnameLower.StartsWith("cc ");

                if (isOdOrCcAccount)
                    continue;

                bool isSavingBank =
                    string.Equals(accType, "Saving Bank Account", StringComparison.OrdinalIgnoreCase) ||
                    lname.Contains("बचत") ||
                    lname.Contains("सेव्हिंग") ||
                    lnameLower.Contains("saving");

                liquidBankLedgers.Add(new LiquidBankLedgerMeta
                {
                    Ledger = bl,
                    IsSavingBank = isSavingBank,
                    DisplayAccountType = isSavingBank ? "बँक बचत खाते (Saving)" : "बँक चालू खाते (Current)"
                });
            }

            return new LiquidCashAndBankScopeResult
            {
                CashLedgers = cashLedgers,
                LiquidBankLedgers = liquidBankLedgers,
                DedicatedCashLedgerBranchNames = scope.DedicatedCashLedgerBranchNames
            };
        }

        private async Task<List<int>> ResolveFdPrincipalLiabilityLedgerIdsAsync()
        {
            var schemeIds = await _context.FdSchemes.AsNoTracking()
                .Where(s => s.FdLiabilityLedgerID.HasValue && s.FdLiabilityLedgerID.Value > 0)
                .Select(s => s.FdLiabilityLedgerID!.Value)
                .Distinct()
                .ToListAsync();

            var ids = new HashSet<int>(schemeIds);

            bool hasUnmapped = !await _context.FdSchemes.AsNoTracking().AnyAsync() ||
                await _context.FdSchemes.AsNoTracking().AnyAsync(s => !s.FdLiabilityLedgerID.HasValue || s.FdLiabilityLedgerID.Value <= 0);

            if (hasUnmapped || ids.Count == 0)
            {
                var allGroups = await _context.AccountGroups.AsNoTracking().ToListAsync();
                var candidates = await _context.Ledgers.AsNoTracking()
                    .Select(l => new { l.LedgerID, l.LedgerName, l.AccountType, l.GroupID })
                    .ToListAsync();

                foreach (var l in candidates)
                {
                    string rootNat = allGroups.Count > 0
                        ? BranchLedgerBalanceHelper.ResolveGroupRootNature(l.GroupID, allGroups)
                        : "Liabilities";
                    if (!string.Equals(rootNat, "Liabilities", StringComparison.OrdinalIgnoreCase))
                        continue;

                    string name = (l.LedgerName ?? string.Empty).Trim();
                    if (name.Length == 0) continue;

                    if (name.Contains("व्याज") ||
                        name.Contains("देणे") ||
                        name.Contains("देय") ||
                        name.Contains("तरतूद") ||
                        name.Contains("कर्ज") ||
                        name.Contains("दंड") ||
                        name.Contains("गुंतवणूक") ||
                        name.Contains("बँक") ||
                        name.Contains("जिल्हा") ||
                        name.Contains("Interest", StringComparison.OrdinalIgnoreCase) ||
                        name.Contains("Payable", StringComparison.OrdinalIgnoreCase) ||
                        name.Contains("Loan", StringComparison.OrdinalIgnoreCase) ||
                        name.Contains("Investment", StringComparison.OrdinalIgnoreCase))
                    {
                        continue;
                    }

                    string accType = (l.AccountType ?? string.Empty).Trim();
                    if (accType.Equals("FD", StringComparison.OrdinalIgnoreCase) ||
                        accType.Equals("FixedDeposit", StringComparison.OrdinalIgnoreCase) ||
                        name.Contains("मुदत ठेव") ||
                        name.Contains("मुदतबंद") ||
                        name.Contains("दामदुप्पट") ||
                        name.Contains("मासिक व्याज ठेव") ||
                        name.Contains("Fixed Deposit", StringComparison.OrdinalIgnoreCase) ||
                        name.Contains("Term Deposit", StringComparison.OrdinalIgnoreCase))
                    {
                        ids.Add(l.LedgerID);
                    }
                }
            }

            return ids.ToList();
        }

        /// <summary>
        /// Computes exact As-Of-Date customer deposit liabilities (FD + Saving + RD + Pigmy)
        /// with pure-GL principal liability fallback when a society has only GL opening entries.
        /// </summary>
        private async Task<DepositAsOfSummary> ComputeDepositsAsOfAsync(DateTime targetDate, int? scopedBranch)
        {
            DateTime asOfDay = targetDate.Date;
            DateTime initialCutoffDate = await PigmyOpeningQueryHelper.ResolveOpeningCutoffDateAsync(_context);

            var fdSnapshots = await FdDepositQueryHelper.GetLiveFdSnapshotsAsOfAsync(
                _context,
                asOfDay,
                scopedBranch,
                forceAsOfEvaluation: true,
                excludePendingVouchers: true);
            decimal fdDeposits = Math.Round(fdSnapshots.Where(f => f.DepositAmount > 0m).Sum(f => f.DepositAmount), 2);

            var savingSnapshots = await SavingOpeningQueryHelper.GetSnapshotsAsync(
                _context,
                scopedBranch,
                asOfDay,
                initialCutoffDate,
                useAsOfSnapshot: true);
            decimal savingDeposits = Math.Round(
                savingSnapshots
                    .Where(s => !string.Equals(s.StatusAsOf, "Closed", StringComparison.OrdinalIgnoreCase) && s.OpeningBalance > 0m)
                    .Sum(s => s.OpeningBalance),
                2);

            var rdSnapshots = await RdDepositQueryHelper.GetLiveRdSnapshotsAsOfAsync(_context, asOfDay, scopedBranch);
            decimal rdDeposits = Math.Round(
                rdSnapshots.Where(r => r.DepositedAmountAsOf > 0m).Sum(r => r.DepositedAmountAsOf),
                2);

            var pigmySnapshots = asOfDay <= initialCutoffDate.Date
                ? await PigmyOpeningQueryHelper.GetInitialOpeningSnapshotsAsync(_context, scopedBranch, initialCutoffDate)
                : await PigmyOpeningQueryHelper.GetAsOfSnapshotsAsync(_context, scopedBranch, asOfDay);
            decimal pigmyDeposits = Math.Round(
                pigmySnapshots
                    .Where(p => !string.Equals(p.StatusAsOf, "Closed", StringComparison.OrdinalIgnoreCase) && p.OpeningBalance > 0m)
                    .Sum(p => p.OpeningBalance),
                2);

            var fdLedgerIds = await ResolveFdPrincipalLiabilityLedgerIdsAsync();
            var savingLedgerIds = await SavingOpeningQueryHelper.ResolveSavingLiabilityLedgerIdsAsync(_context);
            var rdLedgerIds = await RdDepositQueryHelper.ResolveRdLiabilityLedgerIdsAsync(_context);
            var pigmyLedgerIds = await PigmyOpeningQueryHelper.ResolvePigmyLiabilityLedgerIdsAsync(_context);

            var allPrincipalIds = new HashSet<int>();
            foreach (var id in fdLedgerIds) allPrincipalIds.Add(id);
            foreach (var id in savingLedgerIds) allPrincipalIds.Add(id);
            foreach (var id in rdLedgerIds) allPrincipalIds.Add(id);
            foreach (var id in pigmyLedgerIds) allPrincipalIds.Add(id);

            // Safe GL fallback only for any deposit category whose sub-ledger count/amount is zero
            if ((fdDeposits == 0m || savingDeposits == 0m || rdDeposits == 0m || pigmyDeposits == 0m) && allPrincipalIds.Count > 0)
            {
                var glMap = await BranchLedgerBalanceHelper.GetAsOfLedgerBalancesAsync(
                    _context,
                    allPrincipalIds.ToList(),
                    asOfDay,
                    scopedBranch,
                    approvedOnly: true);

                decimal SumCr(IEnumerable<int> ids) =>
                    Math.Round(ids.Distinct().Sum(id => glMap.TryGetValue(id, out var netDr) ? Math.Max(0m, -netDr) : 0m), 2);

                if (fdDeposits == 0m && fdLedgerIds.Count > 0)
                    fdDeposits = SumCr(fdLedgerIds);
                if (savingDeposits == 0m && savingLedgerIds.Count > 0)
                    savingDeposits = SumCr(savingLedgerIds);
                if (rdDeposits == 0m && rdLedgerIds.Count > 0)
                    rdDeposits = SumCr(rdLedgerIds);
                if (pigmyDeposits == 0m && pigmyLedgerIds.Count > 0)
                    pigmyDeposits = SumCr(pigmyLedgerIds);
            }

            return new DepositAsOfSummary
            {
                FixedDeposits = fdDeposits,
                SavingDeposits = savingDeposits,
                RecurringDeposits = rdDeposits,
                PigmyDeposits = pigmyDeposits,
                AllDepositPrincipalLedgerIds = allPrincipalIds
            };
        }

        // GET: api/CrrReport/Summary?asOnDate=2026-03-31&branchId=0&targetCrrPercent=3.0
        [HttpGet("Summary")]
        public async Task<IActionResult> GetSummary([FromQuery] string? asOnDate, [FromQuery] int branchId = 0, [FromQuery] decimal targetCrrPercent = 3.0m)
        {
            int? scopedBranch = User.ResolveOptionalBranchId(branchId > 0 ? branchId : null);
            DateTime? parsedReq = null;
            if (!string.IsNullOrWhiteSpace(asOnDate) && DateTime.TryParse(asOnDate, out var dt))
            {
                parsedReq = dt.Date;
            }
            DateTime targetDate = User.ResolveReportDateOrDefault(parsedReq, Request).Date;

            try
            {
                var sanstha = await GetSansthaAsync();

                // 1. Accurate As-Of-Date Deposits Calculation (FD + Saving + RD + Pigmy)
                var depositSummary = await ComputeDepositsAsOfAsync(targetDate, scopedBranch);
                decimal totalDeposits = depositSummary.TotalDeposits;

                // 2. Identify Official Cash & Liquid Demand Bank Ledgers (SSOT)
                var cashAndBank = await ResolveLiquidCashAndBankLedgersAsync();

                var allLiquidIds = cashAndBank.CashLedgers.Select(l => l.LedgerID)
                    .Concat(cashAndBank.LiquidBankLedgers.Select(b => b.Ledger.LedgerID))
                    .Distinct()
                    .ToList();

                var netBalances = allLiquidIds.Count > 0
                    ? await BranchLedgerBalanceHelper.GetAsOfLedgerBalancesAsync(
                        _context,
                        allLiquidIds,
                        targetDate,
                        scopedBranch,
                        approvedOnly: true)
                    : new Dictionary<int, decimal>();

                decimal totalCashInHand = 0m;
                var cashRowsAll = new List<(int LedgerId, string LedgerName, decimal Balance)>();

                foreach (var cl in cashAndBank.CashLedgers)
                {
                    decimal netDr = netBalances.TryGetValue(cl.LedgerID, out var cb) ? cb : 0m;
                    decimal bal = Math.Round(Math.Max(0m, netDr), 2);
                    totalCashInHand += bal;
                    cashRowsAll.Add((cl.LedgerID, cl.LedgerName, bal));
                }

                var visibleCashRows = cashRowsAll.Any(r => r.Balance > 0m)
                    ? cashRowsAll.Where(r => r.Balance > 0m).ToList()
                    : cashRowsAll;

                var cashDetails = visibleCashRows
                    .Select(r => new
                    {
                        ledgerId = r.LedgerId,
                        ledgerName = r.LedgerName,
                        balance = r.Balance
                    })
                    .ToList();

                // 3. Liquid Bank Demand Accounts (Current + Saving Demand Accounts with Debit Balance > 0)
                decimal bankCurrentSubTotal = 0m;
                decimal bankSavingSubTotal = 0m;
                var bankRowsAll = new List<(int LedgerId, string LedgerName, string AccountType, bool IsSavingBank, decimal Balance)>();

                foreach (var bm in cashAndBank.LiquidBankLedgers)
                {
                    decimal netDr = netBalances.TryGetValue(bm.Ledger.LedgerID, out var bb) ? bb : 0m;
                    decimal bal = Math.Round(Math.Max(0m, netDr), 2);
                    if (bm.IsSavingBank)
                        bankSavingSubTotal += bal;
                    else
                        bankCurrentSubTotal += bal;

                    bankRowsAll.Add((bm.Ledger.LedgerID, bm.Ledger.LedgerName, bm.DisplayAccountType, bm.IsSavingBank, bal));
                }

                var visibleBankRows = bankRowsAll.Any(r => r.Balance > 0m)
                    ? bankRowsAll.Where(r => r.Balance > 0m).ToList()
                    : bankRowsAll;

                var bankCurrentDetails = visibleBankRows
                    .Select(r => new
                    {
                        ledgerId = r.LedgerId,
                        ledgerName = r.LedgerName,
                        accountType = r.AccountType,
                        isSavingBank = r.IsSavingBank,
                        balance = r.Balance
                    })
                    .ToList();

                totalCashInHand = Math.Round(totalCashInHand, 2);
                bankCurrentSubTotal = Math.Round(bankCurrentSubTotal, 2);
                bankSavingSubTotal = Math.Round(bankSavingSubTotal, 2);
                decimal totalBankLiquid = Math.Round(bankCurrentSubTotal + bankSavingSubTotal, 2);

                // 4. CRR Calculations
                decimal totalLiquidCash = Math.Round(totalCashInHand + totalBankLiquid, 2);
                decimal actualCrrPercent = totalDeposits > 0m
                    ? Math.Round((totalLiquidCash * 100m) / totalDeposits, 2)
                    : 0m;

                decimal requiredCrrPercent = targetCrrPercent > 0m ? targetCrrPercent : 3.0m;
                decimal requiredCrrAmount = Math.Round(totalDeposits * (requiredCrrPercent / 100m), 2);
                decimal surplusDeficitAmount = Math.Round(totalLiquidCash - requiredCrrAmount, 2);

                // Status Logic:
                // Deficit: < 1.0%
                // Complied / Optimal: 1.0% to 5.0%
                // Excess: > 5.0%
                string complianceStatus = "Complied";
                string statusTextMarathi = "🟢 आदर्श विहित प्रमाणात (Complied)";
                string statusColor = "green";

                if (actualCrrPercent < 1.0m)
                {
                    complianceStatus = "Deficit";
                    statusTextMarathi = "🔴 रोख तरलता तुटवडा (Deficit Alert)";
                    statusColor = "red";
                }
                else if (actualCrrPercent > 5.0m)
                {
                    complianceStatus = "Excess";
                    statusTextMarathi = "🟡 अतिरिक्त पडून रोकड (Excess Cash)";
                    statusColor = "yellow";
                }

                var response = new
                {
                    asOnDate = targetDate.ToString("yyyy-MM-dd"),
                    branchId = scopedBranch ?? 0,
                    targetCrrPercent = requiredCrrPercent,
                    statutoryMinPercent = 1.0m,
                    statutoryMaxPercent = 5.0m,
                    totalDeposits = totalDeposits,
                    depositBreakup = new
                    {
                        fixedDeposits = depositSummary.FixedDeposits,
                        savingDeposits = depositSummary.SavingDeposits,
                        recurringDeposits = depositSummary.RecurringDeposits,
                        pigmyDeposits = depositSummary.PigmyDeposits
                    },
                    cashInHand = totalCashInHand,
                    cashDetails = cashDetails,
                    bankCurrentBalances = totalBankLiquid,
                    bankCurrentSubTotal = bankCurrentSubTotal,
                    bankSavingSubTotal = bankSavingSubTotal,
                    bankCurrentDetails = bankCurrentDetails,
                    totalLiquidCash = totalLiquidCash,
                    actualCrrPercent = actualCrrPercent,
                    requiredCrrAmount = requiredCrrAmount,
                    surplusDeficitAmount = surplusDeficitAmount,
                    complianceStatus = complianceStatus,
                    statusTextMarathi = statusTextMarathi,
                    statusColor = statusColor,
                    isEligibleForContribution = (actualCrrPercent >= 1.0m && actualCrrPercent <= 5.0m),
                    sanstha = new
                    {
                        name = sanstha?.SansthaName ?? "नागरी सहकारी पतसंस्था मर्यादित",
                        registrationNo = sanstha?.RegistrationNo ?? "",
                        registrationDate = sanstha?.RegistrationDate?.ToString("yyyy-MM-dd") ?? "",
                        address = BuildFormattedAddress(sanstha),
                        contactNo = sanstha?.ContactNo ?? ""
                    }
                };

                return Ok(response);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = $"Error generating CRR summary: {ex.Message}" });
            }
        }

        // GET: api/CrrReport/DailyStatement?fromDate=2026-03-01&toDate=2026-03-31&branchId=0&targetCrrPercent=3.0
        [HttpGet("DailyStatement")]
        public async Task<IActionResult> GetDailyStatement(
            [FromQuery] string? fromDate,
            [FromQuery] string? toDate,
            [FromQuery] int branchId = 0,
            [FromQuery] decimal targetCrrPercent = 3.0m)
        {
            int? scopedBranch = User.ResolveOptionalBranchId(branchId > 0 ? branchId : null);
            var sessionDate = User.GetSessionBusinessDate(Request);
            DateTime end = sessionDate ?? DateTime.Today;
            DateTime start = end.AddDays(-30);

            if (!string.IsNullOrWhiteSpace(fromDate) && DateTime.TryParse(fromDate, out var s)) start = Helpers.UserContextExtensions.CapAtRealToday(s.Date);
            if (!string.IsNullOrWhiteSpace(toDate) && DateTime.TryParse(toDate, out var e)) end = Helpers.UserContextExtensions.CapAtRealToday(e.Date);
            else if (sessionDate.HasValue) end = Helpers.UserContextExtensions.CapAtRealToday(sessionDate.Value);
            if (end > DateTime.Today) end = DateTime.Today;

            if (start > end)
            {
                var temp = start;
                start = end;
                end = temp;
            }

            // Cap at 60 days for performance
            if ((end - start).TotalDays > 60)
            {
                start = end.AddDays(-60);
            }

            try
            {
                // 1. Anchor End-Date Deposits & Official Liquid Cash/Bank Balances
                var endDepositSummary = await ComputeDepositsAsOfAsync(end, scopedBranch);
                var cashAndBank = await ResolveLiquidCashAndBankLedgersAsync();

                var cashLedgerIds = cashAndBank.CashLedgers.Select(l => l.LedgerID).ToList();
                var bankLedgerIds = cashAndBank.LiquidBankLedgers.Select(b => b.Ledger.LedgerID).ToList();
                var depositLedgerIds = endDepositSummary.AllDepositPrincipalLedgerIds;

                var liquidAssetIds = cashLedgerIds.Concat(bankLedgerIds).Distinct().ToList();
                var endAssetBalances = liquidAssetIds.Count > 0
                    ? await BranchLedgerBalanceHelper.GetAsOfLedgerBalancesAsync(
                        _context,
                        liquidAssetIds,
                        end,
                        scopedBranch,
                        approvedOnly: true)
                    : new Dictionary<int, decimal>();

                // Check whether [start .. end] crosses an FY Carry-Forward Baseline boundary
                var baselineAtStart = await FinancialYearBaselineHelper.ResolveBaselineAsync(_context, start, branchId: scopedBranch);
                var baselineAtEnd = await FinancialYearBaselineHelper.ResolveBaselineAsync(_context, end, branchId: scopedBranch);
                DateTime? fyBoundaryStart = null;
                Dictionary<int, decimal>? preBoundaryAssetBalances = null;
                decimal? preBoundaryDeposits = null;

                if (baselineAtStart.BaselineFinancialYearId != baselineAtEnd.BaselineFinancialYearId &&
                    baselineAtEnd.BaselineStartDate.HasValue &&
                    baselineAtEnd.BaselineStartDate.Value.Date > start.Date &&
                    baselineAtEnd.BaselineStartDate.Value.Date <= end.Date)
                {
                    fyBoundaryStart = baselineAtEnd.BaselineStartDate.Value.Date;
                    DateTime prevFyLastDay = fyBoundaryStart.Value.AddDays(-1);
                    preBoundaryAssetBalances = liquidAssetIds.Count > 0
                        ? await BranchLedgerBalanceHelper.GetAsOfLedgerBalancesAsync(
                            _context,
                            liquidAssetIds,
                            prevFyLastDay,
                            scopedBranch,
                            approvedOnly: true)
                        : new Dictionary<int, decimal>();
                    var prevDep = await ComputeDepositsAsOfAsync(prevFyLastDay, scopedBranch);
                    preBoundaryDeposits = prevDep.TotalDeposits;
                }

                // 2. Single Range Query for Posted GL Deltas across (start.Date .. end.Date]
                var trackedLedgerIds = liquidAssetIds.Concat(depositLedgerIds).Distinct().ToList();
                DateTime rangeAfterStart = start.Date.AddDays(1);
                DateTime rangeEndExclusive = end.Date.AddDays(1);

                var rawDeltaRows = trackedLedgerIds.Count > 0 && rangeAfterStart < rangeEndExclusive
                    ? await _context.VoucherDetails.AsNoTracking()
                        .Where(vd => trackedLedgerIds.Contains(vd.LedgerID) &&
                                     vd.Voucher != null &&
                                     (!scopedBranch.HasValue || vd.Voucher.BranchID == scopedBranch.Value) &&
                                     vd.Voucher.VoucherDate >= rangeAfterStart &&
                                     vd.Voucher.VoucherDate < rangeEndExclusive)
                        .Select(vd => new
                        {
                            vd.LedgerID,
                            vd.DrCr,
                            vd.Amount,
                            VoucherDate = vd.Voucher!.VoucherDate,
                            Status = vd.Voucher!.Status
                        })
                        .ToListAsync()
                    : new();

                // Map: Day -> LedgerID -> NetDr (Dr - Cr)
                var assetNetDrDeltaByDay = new Dictionary<DateTime, Dictionary<int, decimal>>();
                // Map: Day -> Total Deposit Principal NetCr (Cr - Dr)
                var depositNetCrDeltaByDay = new Dictionary<DateTime, decimal>();
                var liquidAssetSet = new HashSet<int>(liquidAssetIds);

                foreach (var row in rawDeltaRows)
                {
                    if (!BranchLedgerBalanceHelper.IsPostedGlVoucherStatus(row.Status))
                        continue;

                    DateTime vDay = row.VoucherDate.Date;
                    bool isDr = string.Equals(row.DrCr, "Dr", StringComparison.OrdinalIgnoreCase);

                    if (liquidAssetSet.Contains(row.LedgerID))
                    {
                        if (!assetNetDrDeltaByDay.TryGetValue(vDay, out var ledMap))
                        {
                            ledMap = new Dictionary<int, decimal>();
                            assetNetDrDeltaByDay[vDay] = ledMap;
                        }
                        decimal signedDr = isDr ? row.Amount : -row.Amount;
                        ledMap[row.LedgerID] = ledMap.GetValueOrDefault(row.LedgerID, 0m) + signedDr;
                    }

                    if (depositLedgerIds.Contains(row.LedgerID))
                    {
                        decimal signedCr = isDr ? -row.Amount : row.Amount;
                        depositNetCrDeltaByDay[vDay] = depositNetCrDeltaByDay.GetValueOrDefault(vDay, 0m) + signedCr;
                    }
                }

                // 3. Reconstruct Daily Balances Backwards from End-Date Anchor
                var runningAssetNetDr = liquidAssetIds.ToDictionary(
                    id => id,
                    id => endAssetBalances.TryGetValue(id, out var val) ? val : 0m);
                decimal runningDeposits = endDepositSummary.TotalDeposits;

                decimal targetPercent = targetCrrPercent > 0m ? targetCrrPercent : 3.0m;
                var computedRowsReversed = new List<(DateTime Day, decimal Deposits, decimal Cash, decimal Bank, decimal LiquidTotal, decimal CrrPercent, decimal Required, decimal SurplusDeficit, string Status, string Badge)>();

                for (DateTime d = end.Date; d >= start.Date; d = d.AddDays(-1))
                {
                    decimal dayCash = 0m;
                    foreach (var cid in cashLedgerIds)
                    {
                        decimal netDr = runningAssetNetDr.TryGetValue(cid, out var val) ? val : 0m;
                        if (netDr > 0m) dayCash += netDr;
                    }

                    decimal dayBank = 0m;
                    foreach (var bid in bankLedgerIds)
                    {
                        decimal netDr = runningAssetNetDr.TryGetValue(bid, out var val) ? val : 0m;
                        if (netDr > 0m) dayBank += netDr;
                    }

                    dayCash = Math.Round(dayCash, 2);
                    dayBank = Math.Round(dayBank, 2);
                    decimal dayDeposits = Math.Round(Math.Max(0m, runningDeposits), 2);
                    decimal dayLiquidTotal = Math.Round(dayCash + dayBank, 2);
                    decimal dayCrrPercent = dayDeposits > 0m
                        ? Math.Round((dayLiquidTotal * 100m) / dayDeposits, 2)
                        : 0m;

                    decimal dayRequired = Math.Round(dayDeposits * (targetPercent / 100m), 2);
                    decimal daySurplusDeficit = Math.Round(dayLiquidTotal - dayRequired, 2);

                    string status = "Complied";
                    string statusBadge = "🟢 योग्य";
                    if (dayCrrPercent < 1.0m)
                    {
                        status = "Deficit";
                        statusBadge = "🔴 तुटवडा";
                    }
                    else if (dayCrrPercent > 5.0m)
                    {
                        status = "Excess";
                        statusBadge = "🟡 अतिरिक्त";
                    }

                    computedRowsReversed.Add((
                        d,
                        dayDeposits,
                        dayCash,
                        dayBank,
                        dayLiquidTotal,
                        dayCrrPercent,
                        dayRequired,
                        daySurplusDeficit,
                        status,
                        statusBadge));

                    // Step backwards to d - 1
                    if (d > start.Date)
                    {
                        if (fyBoundaryStart.HasValue && d == fyBoundaryStart.Value && preBoundaryAssetBalances != null && preBoundaryDeposits.HasValue)
                        {
                            foreach (var id in liquidAssetIds)
                            {
                                runningAssetNetDr[id] = preBoundaryAssetBalances.TryGetValue(id, out var pbVal) ? pbVal : 0m;
                            }
                            runningDeposits = preBoundaryDeposits.Value;
                        }
                        else
                        {
                            if (assetNetDrDeltaByDay.TryGetValue(d, out var dayAssetDeltas))
                            {
                                foreach (var kvp in dayAssetDeltas)
                                {
                                    runningAssetNetDr[kvp.Key] = runningAssetNetDr.GetValueOrDefault(kvp.Key, 0m) - kvp.Value;
                                }
                            }

                            if (depositNetCrDeltaByDay.TryGetValue(d, out var dayDepCrDelta))
                            {
                                runningDeposits -= dayDepCrDelta;
                            }
                        }
                    }
                }

                computedRowsReversed.Reverse();

                decimal sumCrr = 0m;
                decimal maxCrr = 0m;
                decimal minCrr = 999m;
                int deficitDays = 0;
                int totalDays = computedRowsReversed.Count;
                var rows = new List<object>(totalDays);

                foreach (var item in computedRowsReversed)
                {
                    if (item.Status == "Deficit") deficitDays++;
                    sumCrr += item.CrrPercent;
                    if (item.CrrPercent > maxCrr) maxCrr = item.CrrPercent;
                    if (item.CrrPercent < minCrr) minCrr = item.CrrPercent;

                    rows.Add(new
                    {
                        date = item.Day.ToString("yyyy-MM-dd"),
                        displayDate = item.Day.ToString("dd/MM/yyyy"),
                        dayOfWeek = GetMarathiDayShort(item.Day.DayOfWeek),
                        totalDeposits = item.Deposits,
                        cashInHand = item.Cash,
                        bankCurrent = item.Bank,
                        totalLiquidCash = item.LiquidTotal,
                        crrPercent = item.CrrPercent,
                        requiredAmount = item.Required,
                        surplusDeficit = item.SurplusDeficit,
                        status = item.Status,
                        statusBadge = item.Badge
                    });
                }

                if (minCrr == 999m) minCrr = 0m;
                decimal avgCrr = totalDays > 0 ? Math.Round(sumCrr / totalDays, 2) : 0m;

                return Ok(new
                {
                    fromDate = start.ToString("yyyy-MM-dd"),
                    toDate = end.ToString("yyyy-MM-dd"),
                    branchId = scopedBranch ?? 0,
                    targetCrrPercent = targetPercent,
                    totalDays = totalDays,
                    averageCrrPercent = avgCrr,
                    maxCrrPercent = maxCrr,
                    minCrrPercent = minCrr,
                    deficitDaysCount = deficitDays,
                    isOverallCompliant = avgCrr >= 1.0m && avgCrr <= 5.0m,
                    rows = rows
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = $"Error generating daily statement: {ex.Message}" });
            }
        }

        private static string GetMarathiDayShort(DayOfWeek dayOfWeek)
        {
            return dayOfWeek switch
            {
                DayOfWeek.Sunday => "रवि",
                DayOfWeek.Monday => "सोम",
                DayOfWeek.Tuesday => "मंगळ",
                DayOfWeek.Wednesday => "बुध",
                DayOfWeek.Thursday => "गुरु",
                DayOfWeek.Friday => "शुक्र",
                DayOfWeek.Saturday => "शनि",
                _ => dayOfWeek.ToString()
            };
        }

        // GET: api/CrrReport/BranchRetention?asOnDate=2026-03-31&branchId=0
        [HttpGet("BranchRetention")]
        public async Task<IActionResult> GetBranchRetention([FromQuery] string? asOnDate, [FromQuery] int? branchId = null)
        {
            int? scopedBranch = User.ResolveOptionalBranchId(branchId > 0 ? branchId : null);
            DateTime? parsedReq = null;
            if (!string.IsNullOrWhiteSpace(asOnDate) && DateTime.TryParse(asOnDate, out var dt))
            {
                parsedReq = dt.Date;
            }
            DateTime targetDate = User.ResolveReportDateOrDefault(parsedReq, Request).Date;

            try
            {
                var branchQuery = _context.Branches.AsNoTracking()
                    .Where(b => b.IsActive)
                    .OrderBy(b => b.BranchID)
                    .AsQueryable();

                if (scopedBranch.HasValue)
                {
                    branchQuery = branchQuery.Where(b => b.BranchID == scopedBranch.Value);
                }

                var branches = await branchQuery.ToListAsync();
                var cashAndBank = await ResolveLiquidCashAndBankLedgersAsync();

                var branchVaultLimitMap = new Dictionary<int, decimal>();
                decimal? globalVaultLimit = null;
                try
                {
                    var cashSettings = await _context.CashManagementSettings.AsNoTracking()
                        .OrderByDescending(s => s.LastUpdated)
                        .Select(s => new { s.BranchId, s.MaxBranchVaultLimit })
                        .ToListAsync();

                    foreach (var s in cashSettings)
                    {
                        if (s.MaxBranchVaultLimit <= 0m) continue;
                        if (s.BranchId.HasValue && s.BranchId.Value > 0)
                        {
                            if (!branchVaultLimitMap.ContainsKey(s.BranchId.Value))
                                branchVaultLimitMap[s.BranchId.Value] = s.MaxBranchVaultLimit;
                        }
                        else if (!globalVaultLimit.HasValue)
                        {
                            globalVaultLimit = s.MaxBranchVaultLimit;
                        }
                    }
                }
                catch
                {
                    // Tolerate legacy schemas missing CashManagementSettings
                }

                var branchRows = new List<object>();
                decimal totalApprovedLimit = 0m;
                decimal totalActualCash = 0m;
                decimal totalInsuranceLimit = 0m;
                int breachedCount = 0;

                foreach (var b in branches)
                {
                    bool isHeadOffice = b.BranchType?.Equals("HeadOffice", StringComparison.OrdinalIgnoreCase) == true ||
                                       (b.BranchName != null && b.BranchName.Contains("मुख्य")) ||
                                       b.BranchID == 1;

                    decimal defaultLimit = isHeadOffice ? 1000000m : 500000m;
                    decimal approvedLimit = branchVaultLimitMap.TryGetValue(b.BranchID, out var configuredBranchLimit)
                        ? configuredBranchLimit
                        : (isHeadOffice && globalVaultLimit.HasValue ? globalVaultLimit.Value : defaultLimit);

                    decimal defaultInsurance = isHeadOffice ? 1500000m : 750000m;
                    decimal insuranceLimit = Math.Max(defaultInsurance, Math.Round(approvedLimit * 1.25m, 2));

                    // Include all shared cash ledgers + any cash ledger dedicated specifically to this branch
                    string bNameTrimmed = (b.BranchName ?? string.Empty).Trim();
                    var branchCashIds = cashAndBank.CashLedgers
                        .Where(cl =>
                        {
                            if (cashAndBank.DedicatedCashLedgerBranchNames.TryGetValue(cl.LedgerID, out var dedicatedBranchName))
                            {
                                return string.Equals(dedicatedBranchName, bNameTrimmed, StringComparison.OrdinalIgnoreCase);
                            }
                            return true;
                        })
                        .Select(cl => cl.LedgerID)
                        .Distinct()
                        .ToList();

                    decimal actualCash = 0m;
                    if (branchCashIds.Count > 0)
                    {
                        var balMap = await BranchLedgerBalanceHelper.GetAsOfLedgerBalancesAsync(
                            _context,
                            branchCashIds,
                            targetDate,
                            b.BranchID,
                            approvedOnly: true);

                        foreach (var cid in branchCashIds)
                        {
                            if (balMap.TryGetValue(cid, out var netDr) && netDr > 0m)
                            {
                                actualCash += netDr;
                            }
                        }
                    }

                    actualCash = Math.Round(actualCash, 2);
                    decimal variance = Math.Round(actualCash - approvedLimit, 2);
                    bool isBreached = variance > 0m;
                    bool isInsuranceAdequate = actualCash <= insuranceLimit;

                    if (isBreached) breachedCount++;
                    totalApprovedLimit += approvedLimit;
                    totalActualCash += actualCash;
                    totalInsuranceLimit += insuranceLimit;

                    branchRows.Add(new
                    {
                        branchId = b.BranchID,
                        branchCode = b.BranchCode,
                        branchName = b.BranchName,
                        branchType = isHeadOffice ? "मुख्य शाखा (Head Office)" : "उप-शाखा (Branch)",
                        approvedCashLimit = approvedLimit,
                        actualCashBalance = actualCash,
                        variance = variance,
                        isBreached = isBreached,
                        insuranceLimit = insuranceLimit,
                        isInsuranceAdequate = isInsuranceAdequate,
                        statusBadge = isBreached ? "🔴 मर्यादा ओलांडली" : "🟢 मर्यादेत"
                    });
                }

                return Ok(new
                {
                    asOnDate = targetDate.ToString("yyyy-MM-dd"),
                    totalApprovedLimit = Math.Round(totalApprovedLimit, 2),
                    totalActualCashBalance = Math.Round(totalActualCash, 2),
                    totalInsuranceLimit = Math.Round(totalInsuranceLimit, 2),
                    breachedBranchesCount = breachedCount,
                    branches = branchRows
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = $"Error generating branch retention statement: {ex.Message}" });
            }
        }
    }
}
