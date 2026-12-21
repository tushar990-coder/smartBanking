using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Bhisi.Api.Data;
using Bhisi.Api.Helpers;
using Bhisi.Api.Models;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Bhisi.Api.Controllers
{
    [Route("api/[controller]")]
    [ApiController]
    [Authorize]
    [EnforceBranchScope]
    public class OpeningBalanceReportsController : ControllerBase
    {
        private readonly AppDbContext _context;

        public OpeningBalanceReportsController(AppDbContext context)
        {
            _context = context;
        }

        private sealed class BranchLedgerObLight
        {
            public int LedgerID { get; set; }
            public decimal OpeningBalance { get; set; }
            public string OpeningBalanceType { get; set; } = string.Empty;
            public string? AccountType { get; set; }
            public int GroupID { get; set; }
            public string? GroupName { get; set; }
            public string? NatureOfGroup { get; set; }
            public string? RootNature { get; set; }
            public string? LedgerName { get; set; }
            public string? Remarks { get; set; }
            public bool IsAutoSynced { get; set; }
        }

        private static string ResolveLedgerRootNature(int groupId, IReadOnlyDictionary<int, AccountGroup> groupById)
        {
            if (groupId <= 0 || !groupById.TryGetValue(groupId, out var cur))
                return "Unmapped";

            var visited = new HashSet<int>();
            while (cur != null && visited.Add(cur.GroupID))
            {
                string norm = BranchLedgerBalanceHelper.NormalizeNatureName(cur.NatureOfGroup, string.Empty);
                if (norm == "Assets" || norm == "Liabilities" || norm == "Income" || norm == "Expenses")
                    return norm;

                if (cur.ParentGroupID.HasValue && cur.ParentGroupID.Value > 0 && groupById.TryGetValue(cur.ParentGroupID.Value, out var parent))
                    cur = parent;
                else
                    break;
            }

            string fallback = BranchLedgerBalanceHelper.NormalizeNatureName(cur?.NatureOfGroup, string.Empty);
            return string.IsNullOrWhiteSpace(fallback) ? "Unmapped" : fallback;
        }

        private static string FormatName(string? first, string? middle, string? last)
        {
            return string.Join(" ", new[] { first, middle, last }
                .Where(s => !string.IsNullOrWhiteSpace(s))).Trim();
        }

        private async Task<(int? EffectiveBranchId, string BranchName)> ResolveBranchScopeAsync(int? branchId)
        {
            int? effectiveBranchId = User.ResolveOptionalBranchId(branchId > 0 ? branchId : null);

            string branchName = "सर्व शाखा (All Branches)";
            if (effectiveBranchId.HasValue && effectiveBranchId.Value > 0)
            {
                var foundName = await _context.Branches.AsNoTracking()
                    .Where(b => b.BranchID == effectiveBranchId.Value)
                    .Select(b => b.BranchName)
                    .FirstOrDefaultAsync();
                branchName = !string.IsNullOrWhiteSpace(foundName) ? foundName : $"शाखा #{effectiveBranchId.Value}";
            }

            return (effectiveBranchId, branchName);
        }

        private static (bool UseAsOfSnapshot, DateTime EffectiveCutoffDate, DateTime InitialCutoffDate) ResolveEffectiveAsOfMode(
            FinancialYear? targetFy,
            List<FinancialYear> allFys,
            DateTime? explicitAsOfDate)
        {
            var initialFy = allFys.FirstOrDefault();
            DateTime initialCutoff = initialFy != null
                ? initialFy.StartDate.Date.AddDays(-1)
                : new DateTime(2026, 3, 31);

            if (explicitAsOfDate.HasValue && explicitAsOfDate.Value != default)
            {
                return (true, explicitAsOfDate.Value.Date, initialCutoff);
            }

            if (targetFy != null && initialFy != null && targetFy.StartDate.Date > initialFy.StartDate.Date)
            {
                return (true, targetFy.StartDate.Date.AddDays(-1), initialCutoff);
            }

            return (false, initialCutoff, initialCutoff);
        }

        private async Task<(int? EffectiveBranchId, string BranchName, FinancialYear? TargetFy, List<FinancialYear> AllFys)> ResolveScopeAsync(
            int? branchId,
            int? financialYearId,
            DateTime? explicitAsOfDate = null)
        {
            var (effectiveBranchId, branchName) = await ResolveBranchScopeAsync(branchId);

            var allFys = await _context.FinancialYears.AsNoTracking()
                .OrderBy(fy => fy.StartDate)
                .ThenBy(fy => fy.FinancialYearID)
                .ToListAsync();

            FinancialYear? targetFy = null;
            if (financialYearId.HasValue && financialYearId.Value > 0)
            {
                targetFy = allFys.FirstOrDefault(fy => fy.FinancialYearID == financialYearId.Value);
            }
            targetFy ??= allFys.FirstOrDefault(fy => fy.IsActive) ?? allFys.FirstOrDefault();

            if (explicitAsOfDate.HasValue && explicitAsOfDate.Value != default && allFys.Count > 0)
            {
                var earliestFy = allFys.First();
                DateTime earliestCutoff = earliestFy.StartDate.Date.AddDays(-1);
                if (explicitAsOfDate.Value.Date <= earliestCutoff)
                {
                    targetFy = earliestFy;
                }
                else if (targetFy == null || explicitAsOfDate.Value.Date != targetFy.StartDate.Date.AddDays(-1))
                {
                    var fyForAsOf = allFys.FirstOrDefault(fy =>
                        explicitAsOfDate.Value.Date >= fy.StartDate.Date && explicitAsOfDate.Value.Date <= fy.EndDate.Date);
                    if (fyForAsOf != null)
                    {
                        targetFy = fyForAsOf;
                    }
                }
            }

            return (effectiveBranchId, branchName, targetFy, allFys);
        }

        private async Task<List<BranchLedgerObLight>> LoadBranchLedgerObsLightAsync(
            int? branchId,
            int? fyId,
            DateTime? effectiveCutoffDate = null,
            bool useAsOfSnapshot = false)
        {
            var allGroups = await _context.AccountGroups.AsNoTracking().ToListAsync();
            var groupById = allGroups.ToDictionary(g => g.GroupID, g => g);

            if (useAsOfSnapshot && effectiveCutoffDate.HasValue)
            {
                // Multi-Year (Case A before Carry Forward, Case B after Carry Forward) or Custom Mid-Year As-Of Snapshot:
                // Compute true GL balances as of effectiveCutoffDate via BranchLedgerBalanceHelper AND collapse
                // current-period / unclosed prior-period Income & Expense net P&L into single Balance-Sheet-equivalent
                // lines so Summary, Branch-Ledger, and Opening Balance Sheet totals match 100%.
                var allLedgers = await _context.Ledgers.AsNoTracking().ToListAsync();

                var asOfMap = await BranchLedgerBalanceHelper.GetAsOfLedgerBalancesAsync(
                    _context,
                    allLedgers.Select(l => l.LedgerID),
                    effectiveCutoffDate.Value.Date,
                    branchId,
                    fyId,
                    approvedOnly: false);

                var baseline = await FinancialYearBaselineHelper.ResolveBaselineAsync(
                    _context,
                    effectiveCutoffDate.Value.Date,
                    fyId,
                    branchId.HasValue && branchId.Value > 0 ? branchId : null);

                var autoSyncLedgerIds = (await _context.BranchLedgerOpeningBalances
                    .AsNoTracking()
                    .Where(b => (baseline.BaselineFinancialYearId == 0 || b.FinancialYearID == baseline.BaselineFinancialYearId)
                             && (!branchId.HasValue || branchId.Value <= 0 || b.BranchID == branchId.Value)
                             && b.OpeningBalance > 0)
                    .Select(b => new { b.LedgerID, b.Remarks })
                    .ToListAsync())
                    .Where(x => BranchLedgerBalanceHelper.IsAutoSyncRemark(x.Remarks))
                    .Select(x => x.LedgerID)
                    .ToHashSet();

                var snapshotList = new List<BranchLedgerObLight>();
                decimal currentPeriodPnlNetDr = 0m;
                var incomeExpenseLedgerIds = new HashSet<int>();

                foreach (var l in allLedgers)
                {
                    string rootNature = ResolveLedgerRootNature(l.GroupID, groupById);
                    if (rootNature == "Income" || rootNature == "Expenses")
                    {
                        incomeExpenseLedgerIds.Add(l.LedgerID);
                        if (asOfMap.TryGetValue(l.LedgerID, out decimal ieNetDr))
                        {
                            currentPeriodPnlNetDr += ieNetDr;
                        }
                        continue;
                    }

                    if (!asOfMap.TryGetValue(l.LedgerID, out decimal netDr)) continue;
                    decimal absAmt = Math.Round(Math.Abs(netDr), 2, MidpointRounding.AwayFromZero);
                    if (absAmt < 0.01m) continue;

                    groupById.TryGetValue(l.GroupID, out var grp);
                    snapshotList.Add(new BranchLedgerObLight
                    {
                        LedgerID = l.LedgerID,
                        OpeningBalance = absAmt,
                        OpeningBalanceType = netDr >= 0m ? "Dr" : "Cr",
                        AccountType = l.AccountType,
                        GroupID = l.GroupID,
                        GroupName = grp?.GroupName,
                        NatureOfGroup = grp?.NatureOfGroup ?? rootNature,
                        RootNature = rootNature,
                        LedgerName = l.LedgerName,
                        Remarks = autoSyncLedgerIds.Contains(l.LedgerID) ? "Auto-Sync (As-Of)" : null,
                        IsAutoSynced = autoSyncLedgerIds.Contains(l.LedgerID)
                    });
                }

                // Multi-Year Case A safeguard when no P&L Appropriation ledger exists in Chart of Accounts:
                if (baseline.BaselineStartDate.HasValue &&
                    baseline.TargetFyStartDate.HasValue &&
                    baseline.BaselineStartDate.Value.Date < baseline.TargetFyStartDate.Value.Date &&
                    incomeExpenseLedgerIds.Count > 0 &&
                    BranchLedgerBalanceHelper.FindProfitLossAppropriationLedger(allLedgers, allGroups) == null)
                {
                    DateTime priorStart = baseline.BaselineStartDate.Value.Date;
                    DateTime targetStart = baseline.TargetFyStartDate.Value.Date;
                    var priorPnlQuery = _context.VoucherDetails
                        .AsNoTracking()
                        .Where(vd => incomeExpenseLedgerIds.Contains(vd.LedgerID)
                                  && vd.Voucher != null
                                  && (vd.Voucher.Status == "Approved" || string.IsNullOrEmpty(vd.Voucher.Status) || vd.Voucher.Status == "Posted")
                                  && vd.Voucher.Status != "Pending"
                                  && vd.Voucher.Status != "Draft"
                                  && vd.Voucher.Status != "Unpassed"
                                  && vd.Voucher.Status != "Rejected"
                                  && vd.Voucher.Status != "Cancelled"
                                  && vd.Voucher.VoucherDate >= priorStart
                                  && vd.Voucher.VoucherDate < targetStart);
                    if (branchId.HasValue && branchId.Value > 0)
                    {
                        int bId = branchId.Value;
                        priorPnlQuery = priorPnlQuery.Where(vd => vd.Voucher != null && vd.Voucher.BranchID == bId);
                    }

                    var priorTotals = await priorPnlQuery
                        .GroupBy(vd => vd.DrCr)
                        .Select(g => new { DrCr = g.Key, Total = g.Sum(x => x.Amount) })
                        .ToListAsync();

                    decimal priorDr = priorTotals.Where(t => t.DrCr == "Dr").Sum(t => t.Total);
                    decimal priorCr = priorTotals.Where(t => t.DrCr == "Cr").Sum(t => t.Total);
                    decimal priorNetDr = Math.Round(priorDr - priorCr, 2, MidpointRounding.AwayFromZero);
                    if (Math.Abs(priorNetDr) >= 0.01m)
                    {
                        bool isPriorLoss = priorNetDr > 0m;
                        snapshotList.Add(new BranchLedgerObLight
                        {
                            LedgerID = -999902,
                            OpeningBalance = Math.Abs(priorNetDr),
                            OpeningBalanceType = isPriorLoss ? "Dr" : "Cr",
                            AccountType = "ProfitAndLoss",
                            GroupID = 0,
                            GroupName = "नफा-तोटा खाते (Prior Year P&L)",
                            NatureOfGroup = isPriorLoss ? "Assets" : "Liabilities",
                            RootNature = isPriorLoss ? "Assets" : "Liabilities",
                            LedgerName = isPriorLoss
                                ? "मागील वर्षाचा तोटा (असमायोजित / Prior Year Net Loss)"
                                : "मागील वर्षाचा नफा (असमायोजित / Prior Year Net Profit)"
                        });
                    }
                }

                decimal roundedCurrentPnlNetDr = Math.Round(currentPeriodPnlNetDr, 2, MidpointRounding.AwayFromZero);
                if (Math.Abs(roundedCurrentPnlNetDr) >= 0.01m)
                {
                    bool isLoss = roundedCurrentPnlNetDr > 0m;
                    snapshotList.Add(new BranchLedgerObLight
                    {
                        LedgerID = -999901,
                        OpeningBalance = Math.Abs(roundedCurrentPnlNetDr),
                        OpeningBalanceType = isLoss ? "Dr" : "Cr",
                        AccountType = "ProfitAndLoss",
                        GroupID = 0,
                        GroupName = "नफा-तोटा खाते (P&L)",
                        NatureOfGroup = isLoss ? "Assets" : "Liabilities",
                        RootNature = isLoss ? "Assets" : "Liabilities",
                        LedgerName = isLoss
                            ? "निव्वळ तोटा (चालू कालावधी / Net Loss)"
                            : "निव्वळ नफा (चालू कालावधी / Net Profit)"
                    });
                }

                return snapshotList;
            }

            var q = _context.BranchLedgerOpeningBalances.AsNoTracking().AsQueryable();

            if (branchId.HasValue && branchId.Value > 0)
                q = q.Where(b => b.BranchID == branchId.Value);

            if (fyId.HasValue && fyId.Value > 0)
                q = q.Where(b => b.FinancialYearID == fyId.Value);

            var rawObs = await q
                .Select(b => new BranchLedgerObLight
                {
                    LedgerID = b.LedgerID,
                    OpeningBalance = b.OpeningBalance,
                    OpeningBalanceType = b.OpeningBalanceType ?? string.Empty,
                    AccountType = b.Ledger != null ? b.Ledger.AccountType : null,
                    GroupID = b.Ledger != null ? b.Ledger.GroupID : 0,
                    GroupName = b.Ledger != null && b.Ledger.AccountGroup != null ? b.Ledger.AccountGroup.GroupName : null,
                    NatureOfGroup = b.Ledger != null && b.Ledger.AccountGroup != null ? b.Ledger.AccountGroup.NatureOfGroup : null,
                    LedgerName = b.Ledger != null ? b.Ledger.LedgerName : null,
                    Remarks = b.Remarks
                })
                .ToListAsync();

            foreach (var item in rawObs)
            {
                item.RootNature = ResolveLedgerRootNature(item.GroupID, groupById);
                item.IsAutoSynced = BranchLedgerBalanceHelper.IsAutoSyncRemark(item.Remarks);
            }

            return rawObs;
        }

        private static decimal SumGlBySide(IEnumerable<BranchLedgerObLight> rows, IEnumerable<int> ledgerIds, string expectedSide)
        {
            var idSet = ledgerIds.Where(id => id > 0).ToHashSet();
            if (idSet.Count == 0) return 0m;

            decimal cr = rows.Where(r => idSet.Contains(r.LedgerID) && string.Equals(r.OpeningBalanceType, "Cr", StringComparison.OrdinalIgnoreCase))
                .Sum(r => r.OpeningBalance);
            decimal dr = rows.Where(r => idSet.Contains(r.LedgerID) && string.Equals(r.OpeningBalanceType, "Dr", StringComparison.OrdinalIgnoreCase))
                .Sum(r => r.OpeningBalance);

            decimal net = string.Equals(expectedSide, "Dr", StringComparison.OrdinalIgnoreCase)
                ? (dr - cr)
                : (cr - dr);
            return Math.Round(net, 2, MidpointRounding.AwayFromZero);
        }

        // GET: api/OpeningBalanceReports/meta
        [HttpGet("meta")]
        public async Task<IActionResult> GetMeta(
            [FromQuery] int? branchId = null,
            [FromQuery] int? financialYearId = null,
            [FromQuery] DateTime? asOfDate = null)
        {
            try
            {
                var (effBranchId, branchName, targetFy, allFys) = await ResolveScopeAsync(branchId, financialYearId, asOfDate);
                int fyId = targetFy?.FinancialYearID ?? 0;
                var (useAsOfSnapshot, effectiveCutoffDate, _) = ResolveEffectiveAsOfMode(targetFy, allFys, asOfDate);

                return Ok(new
                {
                    branchId = effBranchId ?? 0,
                    branchName,
                    financialYearId = fyId,
                    effectiveCutoffDate = effectiveCutoffDate.ToString("yyyy-MM-dd"),
                    isAsOfMode = useAsOfSnapshot,
                    financialYearLabel = targetFy != null
                        ? $"{targetFy.YearCode} ({targetFy.StartDate:dd/MM/yyyy} - {targetFy.EndDate:dd/MM/yyyy})"
                        : "सर्व आर्थिक वर्षे",
                    financialYears = allFys.Select(fy => new
                    {
                        fy.FinancialYearID,
                        fy.YearCode,
                        StartDate = fy.StartDate.ToString("yyyy-MM-dd"),
                        EndDate = fy.EndDate.ToString("yyyy-MM-dd"),
                        fy.IsActive
                    }).ToList()
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "आरंभिक शिल्लक मेटाडेटा लोड करताना त्रुटी आली.", error = ex.Message });
            }
        }

        // GET: api/OpeningBalanceReports/summary
        [HttpGet("summary")]
        public async Task<IActionResult> GetSummary(
            [FromQuery] int? branchId = null,
            [FromQuery] int? financialYearId = null,
            [FromQuery] DateTime? asOfDate = null)
        {
            try
            {
                if (asOfDate.HasValue && asOfDate.Value.Year >= 1900)
                {
                    asOfDate = Helpers.UserContextExtensions.CapAtRealToday(asOfDate.Value);
                }
                var (effBranchId, branchName, targetFy, allFys) = await ResolveScopeAsync(branchId, financialYearId, asOfDate);
                int fyId = targetFy?.FinancialYearID ?? 0;
                var (useAsOfSnapshot, effectiveCutoffDate, initialCutoffDate) = ResolveEffectiveAsOfMode(targetFy, allFys, asOfDate);
                if (effectiveCutoffDate.Date > DateTime.Today)
                {
                    effectiveCutoffDate = DateTime.Today;
                }

                var branchLedgerObs = await LoadBranchLedgerObsLightAsync(
                    effBranchId,
                    fyId > 0 ? fyId : null,
                    effectiveCutoffDate,
                    useAsOfSnapshot);

                // 1. Saving OB (Initial 31/03 Snapshot + Custom As-Of / Multi-Year Snapshot)
                var savingSnapshots = await SavingOpeningQueryHelper.GetSnapshotsAsync(
                    _context, effBranchId, effectiveCutoffDate, initialCutoffDate, useAsOfSnapshot);
                var savingLedgerIds = await SavingOpeningQueryHelper.ResolveSavingLiabilityLedgerIdsAsync(_context);
                int savingCount = savingSnapshots.Count;
                decimal savingPrincipal = Math.Round(savingSnapshots.Sum(s => s.OpeningBalance), 2, MidpointRounding.AwayFromZero);
                decimal savingGl = SumGlBySide(branchLedgerObs, savingLedgerIds, "Cr");

                // 2. FD OB (Initial OB + Multi-Year / Custom As-Of Snapshot with Two-Head Interest Split & Dual GL Reconciliation)
                var fdSnapshots = useAsOfSnapshot
                    ? await FdOpeningQueryHelper.GetAsOfSnapshotsAsync(_context, effBranchId, effectiveCutoffDate)
                    : await FdOpeningQueryHelper.GetInitialOpeningSnapshotsAsync(_context, effBranchId, initialCutoffDate);
                int fdCount = fdSnapshots.Count;
                decimal fdPrincipal = Math.Round(fdSnapshots.Sum(x => x.DepositAmount), 2, MidpointRounding.AwayFromZero);
                decimal fdCapitalizedInt = Math.Round(fdSnapshots.Sum(x => x.CapitalizedInterest), 2, MidpointRounding.AwayFromZero);
                decimal fdProvisionInt = Math.Round(fdSnapshots.Sum(x => x.ProvisionInterest), 2, MidpointRounding.AwayFromZero);
                decimal fdAccrued = Math.Round(fdSnapshots.Sum(x => x.AccruedInterest), 2, MidpointRounding.AwayFromZero);
                decimal fdCompareTarget = Math.Round(fdSnapshots.Sum(x => x.CapitalizedTotal), 2, MidpointRounding.AwayFromZero);
                var fdSchemeLiabIds = await FdOpeningQueryHelper.ResolveFdLiabilityLedgerIdsAsync(_context);
                var fdPayableLedgerIds = await FdOpeningQueryHelper.ResolveFdPayableLedgerIdsAsync(_context);
                decimal fdGl = SumGlBySide(branchLedgerObs, fdSchemeLiabIds, "Cr");
                decimal fdInterestGl = SumGlBySide(branchLedgerObs, fdPayableLedgerIds, "Cr");

                // 3. RD OB (Supports mid-year e.g. 30/06/2025, initial FY, later FY e.g. 2027-28, and custom asOfDate)
                var rdLedgerIds = await RdDepositQueryHelper.ResolveRdLiabilityLedgerIdsAsync(_context);
                var rdPayableLedgerIds = await RdDepositQueryHelper.ResolveRdPayableLedgerIdsAsync(_context);
                bool isRdPayableSharedSummary = await RdDepositQueryHelper.IsRdPayableLedgerSharedAsync(_context, rdPayableLedgerIds);
                int rdCount;
                decimal rdPrincipal;
                decimal rdAccrued;
                if (useAsOfSnapshot)
                {
                    var rdSnapshots = await RdDepositQueryHelper.GetLiveRdSnapshotsAsOfAsync(
                        _context, effectiveCutoffDate, effBranchId, keepPendingClosuresLiveForGlParity: true);
                    rdCount = rdSnapshots.Count;
                    rdPrincipal = Math.Round(rdSnapshots.Sum(s => s.DepositedAmountAsOf), 2, MidpointRounding.AwayFromZero);
                    rdAccrued = Math.Round(rdSnapshots.Sum(s => s.LegacyAccruedInt), 2, MidpointRounding.AwayFromZero);
                }
                else
                {
                    var rdLegacyMap = await RdDepositQueryHelper.GetLegacyMigrationOpeningMapAsync(_context, effBranchId);
                    rdCount = rdLegacyMap.Count;
                    rdPrincipal = Math.Round(rdLegacyMap.Values.Sum(s => s.OpeningBalance), 2, MidpointRounding.AwayFromZero);
                    rdAccrued = Math.Round(rdLegacyMap.Values.Sum(s => s.LegacyAccruedInt), 2, MidpointRounding.AwayFromZero);
                }
                decimal rdGl = SumGlBySide(branchLedgerObs, rdLedgerIds, "Cr");
                decimal rdInterestGl = SumGlBySide(branchLedgerObs, rdPayableLedgerIds, "Cr");

                // 4. Pigmy OB (Supports mid-year AsOfDate e.g. 30/06/2025, later FY e.g. 2027-28, and custom asOfDate)
                var pigmyLedgerIds = await PigmyOpeningQueryHelper.ResolvePigmyLiabilityLedgerIdsAsync(_context);
                var pigmyPayableLedgerIds = await PigmyOpeningQueryHelper.ResolvePigmyPayableLedgerIdsAsync(_context);
                var pigmySnapshots = useAsOfSnapshot
                    ? await PigmyOpeningQueryHelper.GetAsOfSnapshotsAsync(_context, effBranchId, effectiveCutoffDate)
                    : await PigmyOpeningQueryHelper.GetInitialOpeningSnapshotsAsync(_context, effBranchId, initialCutoffDate);
                int pigmyCount = pigmySnapshots.Count;
                decimal pigmyPrincipal = Math.Round(pigmySnapshots.Sum(p => p.OpeningBalance), 2, MidpointRounding.AwayFromZero);
                decimal pigmyPayableSubTotal = Math.Round(pigmySnapshots.Sum(p => p.OpeningPayableInterest), 2, MidpointRounding.AwayFromZero);
                decimal pigmyGl = SumGlBySide(branchLedgerObs, pigmyLedgerIds, "Cr");
                decimal pigmyInterestGl = SumGlBySide(branchLedgerObs, pigmyPayableLedgerIds, "Cr");

                // 5. Loan OB (Immutable Opening Snapshot / Multi-Year As-Of Snapshot + Fallback Loan Ledgers)
                var loanSnapshots = await LoanOpeningQueryHelper.GetLoanSnapshotsAsync(
                    _context, effBranchId, effectiveCutoffDate, useAsOfSnapshot);
                var loanLedgerIds = await LoanOpeningQueryHelper.ResolveLoanPrincipalLedgerIdsAsync(_context);
                var loanReceivableIntLedgerIds = await LoanOpeningQueryHelper.ResolveLoanReceivableInterestLedgerIdsAsync(_context);
                int loanCount = loanSnapshots.Count;
                decimal loanPrincipal = Math.Round(loanSnapshots.Sum(l => l.OpeningPrincipalBalance), 2, MidpointRounding.AwayFromZero);
                decimal loanInterest = Math.Round(loanSnapshots.Sum(l => l.OpeningInterestBalance + l.OpeningOverdueInterestBalance), 2, MidpointRounding.AwayFromZero);
                decimal loanGl = SumGlBySide(branchLedgerObs, loanLedgerIds, "Dr");
                decimal loanInterestGl = SumGlBySide(branchLedgerObs, loanReceivableIntLedgerIds, "Dr");

                // 6. Share OB (Immutable 31/03 Snapshot / Multi-Year & Mid-Year As-Of Snapshot with Regular + Nominal GL)
                var shareSnapshots = await ShareOpeningQueryHelper.GetSnapshotsAsync(
                    _context, effBranchId, effectiveCutoffDate, initialCutoffDate, useAsOfSnapshot);
                var shareLedgerIds = await ShareOpeningQueryHelper.ResolveShareCapitalLedgerIdsAsync(_context);
                var shareDividendLedgerIds = await ShareOpeningQueryHelper.ResolveDividendPayableLedgerIdsAsync(_context);
                int shareCount = shareSnapshots.Count;
                decimal sharePrincipal = Math.Round(shareSnapshots.Sum(s => s.OpeningShareAmount), 2, MidpointRounding.AwayFromZero);
                decimal shareDividend = Math.Round(shareSnapshots.Sum(s => s.OpeningDividendPayable), 2, MidpointRounding.AwayFromZero);
                decimal shareGl = SumGlBySide(branchLedgerObs, shareLedgerIds, "Cr");
                decimal shareDividendGl = SumGlBySide(branchLedgerObs, shareDividendLedgerIds, "Cr");

                // 7. Investment OB (PrincipalAmount reconciled against InvestmentAssetLedgerID + Accrued against InterestReceivableLedgerID)
                var invSnapshots = await InvestmentOpeningQueryHelper.GetSnapshotsAsync(
                    _context, effBranchId, effectiveCutoffDate, initialCutoffDate, useAsOfSnapshot);
                var invLedgerIds = await InvestmentOpeningQueryHelper.ResolveInvestmentAssetLedgerIdsAsync(_context);
                var invReceivableLedgerIds = await InvestmentOpeningQueryHelper.ResolveInvestmentReceivableLedgerIdsAsync(_context);
                int invCount = invSnapshots.Count;
                decimal invPrincipal = Math.Round(invSnapshots.Sum(i => i.PrincipalAmount), 2, MidpointRounding.AwayFromZero);
                decimal invAccrued = Math.Round(invSnapshots.Sum(i => i.AccruedInterest), 2, MidpointRounding.AwayFromZero);
                decimal invGl = SumGlBySide(branchLedgerObs, invLedgerIds, "Dr");
                decimal invInterestGl = SumGlBySide(branchLedgerObs, invReceivableLedgerIds, "Dr");

                // 8. Deadstock OB (Immutable OpeningBookValue + Fallback Deadstock/Fixed-Asset GL Ledgers)
                var assetSnapshots = await DeadstockLedgerHelper.GetSnapshotsAsync(
                    _context, effBranchId, effectiveCutoffDate, initialCutoffDate, useAsOfSnapshot);
                var assetLedgerIds = await DeadstockLedgerHelper.ResolveAllDeadstockAssetLedgerIdsAsync(_context);
                int assetCount = assetSnapshots.Count;
                decimal assetGross = Math.Round(assetSnapshots.Sum(a => a.OriginalCost), 2, MidpointRounding.AwayFromZero);
                decimal assetWdv = Math.Round(assetSnapshots.Sum(a => a.OpeningBookValue), 2, MidpointRounding.AwayFromZero);
                decimal assetDep = Math.Round(assetSnapshots.Sum(a => a.OpeningDepreciation), 2, MidpointRounding.AwayFromZero);
                decimal assetGl = SumGlBySide(branchLedgerObs, assetLedgerIds, "Dr");

                // 9 & 10. Cash OB & Bank OB (SSOT via BankLedgerHelper — includes Group 31/32/33/34, DefaultCashLedgerID, Cashiers, Vault, OD/CC while excluding InvestmentSchemes)
                var cashBankScope = await BankLedgerHelper.ResolveCashAndBankScopeAsync(_context);

                var cashObs = branchLedgerObs
                    .Where(b => cashBankScope.CashLedgerIds.Contains(b.LedgerID) && b.OpeningBalance > 0)
                    .ToList();
                decimal cashDrTotal = Math.Round(
                    cashObs.Where(b => string.Equals(b.OpeningBalanceType, "Dr", StringComparison.OrdinalIgnoreCase)).Sum(b => b.OpeningBalance),
                    2, MidpointRounding.AwayFromZero);
                decimal cashCrTotal = Math.Round(
                    cashObs.Where(b => !string.Equals(b.OpeningBalanceType, "Dr", StringComparison.OrdinalIgnoreCase)).Sum(b => b.OpeningBalance),
                    2, MidpointRounding.AwayFromZero);
                decimal cashTotal = Math.Round(cashDrTotal - cashCrTotal, 2, MidpointRounding.AwayFromZero);
                string cashSide = cashTotal < -0.005m ? "Cr" : "Dr";
                decimal cashSecondary = cashDrTotal > 0m && cashCrTotal > 0m
                    ? (cashSide == "Dr" ? cashCrTotal : cashDrTotal)
                    : 0m;
                string cashSecondaryLabel = cashCrTotal > 0m
                    ? (cashSide == "Dr" ? "⚠ विपरीत रोख जमा (Cr)" : "नावे रोख शिल्लक (Dr)")
                    : "-";

                var bankObs = branchLedgerObs
                    .Where(b => cashBankScope.BankLedgerIds.Contains(b.LedgerID) && b.OpeningBalance > 0)
                    .ToList();
                decimal bankDrTotal = Math.Round(
                    bankObs.Where(b => string.Equals(b.OpeningBalanceType, "Dr", StringComparison.OrdinalIgnoreCase)).Sum(b => b.OpeningBalance),
                    2, MidpointRounding.AwayFromZero);
                decimal bankCrTotal = Math.Round(
                    bankObs.Where(b => !string.Equals(b.OpeningBalanceType, "Dr", StringComparison.OrdinalIgnoreCase)).Sum(b => b.OpeningBalance),
                    2, MidpointRounding.AwayFromZero);
                decimal bankTotal = Math.Round(bankDrTotal - bankCrTotal, 2, MidpointRounding.AwayFromZero);
                string bankSide = bankTotal < -0.005m ? "Cr" : "Dr";
                decimal bankSecondary = bankDrTotal > 0m && bankCrTotal > 0m
                    ? (bankSide == "Dr" ? bankCrTotal : bankDrTotal)
                    : 0m;
                string bankSecondaryLabel = bankDrTotal > 0m && bankCrTotal > 0m
                    ? (bankSide == "Dr" ? "जमा / OD बँक खाती (Cr)" : "नावे बँक खाती (Dr)")
                    : (bankSide == "Cr" ? "बँक ओव्हरड्राफ्ट / CC (Cr)" : "-");

                // 11. Branch & Other Ledger OB (All BranchLedgerOpeningBalances with > 0)
                var activeLedgerObs = branchLedgerObs.Where(b => b.OpeningBalance > 0).ToList();
                decimal totalGlDr = Math.Round(activeLedgerObs.Where(b => string.Equals(b.OpeningBalanceType, "Dr", StringComparison.OrdinalIgnoreCase)).Sum(b => b.OpeningBalance), 2);
                decimal totalGlCr = Math.Round(activeLedgerObs.Where(b => string.Equals(b.OpeningBalanceType, "Cr", StringComparison.OrdinalIgnoreCase)).Sum(b => b.OpeningBalance), 2);
                decimal glTrialDiff = Math.Round(totalGlDr - totalGlCr, 2);

                // Compute Contra-Ledger & Excluded Income/Expense diagnostics by net per-Ledger balance
                // so Summary explains any difference between Gross Trial Balance (Dr/Cr) and Opening Balance Sheet (Net Assets/Liabilities).
                decimal netBsAssets = 0m;
                decimal netBsLiabilities = 0m;
                var contraLedgers = new List<object>();
                decimal contraTotalAmount = 0m;
                var excludedIncomeExpenseLedgers = new List<object>();
                decimal excludedTotalDr = 0m;
                decimal excludedTotalCr = 0m;

                foreach (var lg in activeLedgerObs.GroupBy(b => b.LedgerID))
                {
                    decimal lDr = lg.Where(x => string.Equals(x.OpeningBalanceType, "Dr", StringComparison.OrdinalIgnoreCase)).Sum(x => x.OpeningBalance);
                    decimal lCr = lg.Where(x => string.Equals(x.OpeningBalanceType, "Cr", StringComparison.OrdinalIgnoreCase)).Sum(x => x.OpeningBalance);
                    decimal netDr = Math.Round(lDr - lCr, 2, MidpointRounding.AwayFromZero);
                    if (Math.Abs(netDr) < 0.01m) continue;

                    var sample = lg.First();
                    string rootNat = sample.RootNature ?? "Unmapped";
                    decimal absAmt = Math.Abs(netDr);
                    string balSide = netDr >= 0m ? "Dr" : "Cr";

                    if (string.Equals(rootNat, "Assets", StringComparison.OrdinalIgnoreCase))
                    {
                        netBsAssets += netDr;
                        if (netDr < 0m)
                        {
                            contraTotalAmount += absAmt;
                            contraLedgers.Add(new
                            {
                                ledgerId = sample.LedgerID,
                                ledgerName = sample.LedgerName ?? $"Ledger #{sample.LedgerID}",
                                groupName = sample.GroupName ?? "-",
                                rootNature = "Assets",
                                amount = absAmt,
                                balanceType = "Cr"
                            });
                        }
                    }
                    else if (string.Equals(rootNat, "Liabilities", StringComparison.OrdinalIgnoreCase))
                    {
                        netBsLiabilities += -netDr;
                        if (netDr > 0m)
                        {
                            contraTotalAmount += absAmt;
                            contraLedgers.Add(new
                            {
                                ledgerId = sample.LedgerID,
                                ledgerName = sample.LedgerName ?? $"Ledger #{sample.LedgerID}",
                                groupName = sample.GroupName ?? "-",
                                rootNature = "Liabilities",
                                amount = absAmt,
                                balanceType = "Dr"
                            });
                        }
                    }
                    else
                    {
                        if (balSide == "Dr") excludedTotalDr += absAmt;
                        else excludedTotalCr += absAmt;

                        excludedIncomeExpenseLedgers.Add(new
                        {
                            ledgerId = sample.LedgerID,
                            ledgerName = sample.LedgerName ?? $"Ledger #{sample.LedgerID}",
                            groupName = sample.GroupName ?? "-",
                            rootNature = rootNat,
                            amount = absAmt,
                            balanceType = balSide
                        });
                    }
                }

                netBsAssets = Math.Round(netBsAssets, 2, MidpointRounding.AwayFromZero);
                netBsLiabilities = Math.Round(netBsLiabilities, 2, MidpointRounding.AwayFromZero);
                contraTotalAmount = Math.Round(contraTotalAmount, 2, MidpointRounding.AwayFromZero);
                decimal excludedNetDifference = Math.Round(Math.Abs(excludedTotalDr - excludedTotalCr), 2, MidpointRounding.AwayFromZero);

                // 12. Customer OB (SSOT via CustomerOpeningQueryHelper — standalone CustomerOpeningBalance records only, Dr vs Cr separated, reconciled per-ledger against 31/03 GL)
                int? initialSummaryFyId = allFys.FirstOrDefault()?.FinancialYearID ?? targetFy?.FinancialYearID;
                var custObSummary = await CustomerOpeningQueryHelper.GetReconciledSnapshotAsync(
                    _context,
                    effBranchId,
                    initialSummaryFyId,
                    includeAutoSyncedModules: false);
                bool hasCustObRows = custObSummary.StandaloneCount > 0;

                object BuildCard(
                    string key,
                    string titleMr,
                    string titleEn,
                    string balanceSide,
                    int count,
                    decimal principal,
                    decimal secondaryAmt,
                    string secondaryLabel,
                    decimal compareTarget,
                    decimal glTotal,
                    bool hasGlComparison = true,
                    decimal? rawPrincipalTotal = null,
                    decimal? capitalizedInterestTotal = null,
                    decimal? totalAccruedInterest = null,
                    decimal? interestGlTotal = null,
                    bool infoOnlyInterestGl = false)
                {
                    decimal diff = hasGlComparison ? Math.Round(compareTarget - glTotal, 2) : 0m;
                    decimal intDiff = interestGlTotal.HasValue ? Math.Round(secondaryAmt - interestGlTotal.Value, 2) : 0m;
                    return new
                    {
                        moduleKey = key,
                        titleMr,
                        titleEn,
                        balanceSide,
                        accountCount = count,
                        principalTotal = Math.Round(principal, 2),
                        rawPrincipalTotal = rawPrincipalTotal.HasValue ? Math.Round(rawPrincipalTotal.Value, 2) : Math.Round(principal, 2),
                        capitalizedInterestTotal = capitalizedInterestTotal.HasValue ? Math.Round(capitalizedInterestTotal.Value, 2) : 0m,
                        totalAccruedInterest = totalAccruedInterest.HasValue ? Math.Round(totalAccruedInterest.Value, 2) : Math.Round(secondaryAmt, 2),
                        secondaryTotal = Math.Round(secondaryAmt, 2),
                        secondaryLabel,
                        combinedTotal = Math.Round(principal + secondaryAmt, 2),
                        glOpeningTotal = Math.Round(glTotal, 2),
                        difference = diff,
                        hasGlComparison,
                        isMatched = !hasGlComparison || Math.Abs(diff) <= 0.50m,
                        interestGlTotal = interestGlTotal.HasValue ? Math.Round(interestGlTotal.Value, 2) : (decimal?)null,
                        interestDifference = (interestGlTotal.HasValue && !infoOnlyInterestGl) ? intDiff : (decimal?)null,
                        isInterestMatched = infoOnlyInterestGl || !interestGlTotal.HasValue || Math.Abs(intDiff) <= 0.50m,
                        isInterestInfoOnly = infoOnlyInterestGl && interestGlTotal.HasValue
                    };
                }

                var modules = new List<object>
                {
                    BuildCard("saving", "बचत खाते शिल्लक", "Saving OB", "Cr", savingCount, savingPrincipal, 0m, "-", savingPrincipal, savingGl),
                    BuildCard("fd", "मुदत ठेव शिल्लक (FD)", "FD OB", "Cr", fdCount, fdCompareTarget, fdProvisionInt,
                        fdInterestGl > 0m ? $"देणे व्याज तरतूद (देणे व्याज GL: ₹{fdInterestGl:N2})" : "देणे व्याज तरतूद",
                        fdCompareTarget, fdGl,
                        hasGlComparison: true,
                        rawPrincipalTotal: fdPrincipal,
                        capitalizedInterestTotal: fdCapitalizedInt,
                        totalAccruedInterest: fdAccrued,
                        interestGlTotal: fdInterestGl),
                    BuildCard("rd", "आवर्ती ठेव शिल्लक (RD)", "RD OB", "Cr", rdCount, rdPrincipal, rdAccrued,
                        Math.Abs(rdInterestGl) > 0m
                            ? (isRdPayableSharedSummary
                                ? $"साचलेले व्याज (सामायिक देणे व्याज GL: ₹{rdInterestGl:N2})"
                                : $"साचलेले व्याज (देणे व्याज GL: ₹{rdInterestGl:N2})")
                            : "साचलेले व्याज",
                        rdPrincipal, rdGl,
                        interestGlTotal: (!isRdPayableSharedSummary && rdPayableLedgerIds.Count > 0 && (Math.Abs(rdInterestGl) > 0m || rdAccrued > 0m))
                            ? rdInterestGl
                            : (decimal?)null),
                    BuildCard("pigmy", "पिग्मी ठेव शिल्लक", "Pigmy OB", "Cr", pigmyCount, pigmyPrincipal, pigmyPayableSubTotal,
                        Math.Abs(pigmyInterestGl) > 0m || pigmyPayableSubTotal > 0m
                            ? $"देणे पिग्मी व्याज तरतूद (GL: ₹{pigmyInterestGl:N2})"
                            : "देणे पिग्मी व्याज तरतूद",
                        pigmyPrincipal, pigmyGl,
                        interestGlTotal: (pigmyPayableLedgerIds.Count > 0 && (Math.Abs(pigmyInterestGl) > 0m || pigmyPayableSubTotal > 0m))
                            ? pigmyInterestGl
                            : (decimal?)null,
                        infoOnlyInterestGl: pigmyPayableSubTotal <= 0m && Math.Abs(pigmyInterestGl) > 0m),
                    BuildCard("loan", "कर्ज बाकी शिल्लक", "Loan OB", "Dr", loanCount, loanPrincipal, loanInterest,
                        Math.Abs(loanInterestGl) > 0m ? $"व्याज + दंड बाकी (येणे व्याज GL: ₹{loanInterestGl:N2})" : "व्याज + दंड बाकी",
                        loanPrincipal, loanGl,
                        interestGlTotal: (loanReceivableIntLedgerIds.Count > 0 && (Math.Abs(loanInterestGl) > 0m || loanInterest > 0m))
                            ? loanInterestGl
                            : (decimal?)null),
                    BuildCard("share", "शेअर (भाग भांडवल) शिल्लक", "Share OB", "Cr", shareCount, sharePrincipal, shareDividend,
                        Math.Abs(shareDividendGl) > 0m ? $"देय लाभांश (देणे लाभांश GL: ₹{shareDividendGl:N2})" : "देय लाभांश",
                        sharePrincipal, shareGl,
                        interestGlTotal: (shareDividendLedgerIds.Count > 0 && (Math.Abs(shareDividendGl) > 0m || shareDividend > 0m))
                            ? shareDividendGl
                            : (decimal?)null),
                    BuildCard("investment", "गुंतवणूक शिल्लक", "Investment OB", "Dr", invCount, invPrincipal, invAccrued,
                        Math.Abs(invInterestGl) > 0m ? $"साचलेले व्याज (येणे व्याज GL: ₹{invInterestGl:N2})" : "साचलेले व्याज",
                        invPrincipal, invGl,
                        interestGlTotal: (invReceivableLedgerIds.Count > 0 && (Math.Abs(invInterestGl) > 0m || invAccrued > 0m))
                            ? invInterestGl
                            : (decimal?)null),
                    BuildCard("deadstock", "डेडस्टॉक / मालमत्ता शिल्लक", "Deadstock OB", "Dr", assetCount, assetWdv, assetDep, "साचलेला घसारा", assetWdv, assetGl),
                    BuildCard("cash", "रोख शिल्लक", "Cash OB", cashSide, cashObs.Count, Math.Abs(cashTotal), cashSecondary, cashSecondaryLabel, Math.Abs(cashTotal), Math.Abs(cashTotal), hasGlComparison: false),
                    BuildCard("bank", "बँक शिल्लक", "Bank OB", bankSide, bankObs.Count, Math.Abs(bankTotal), bankSecondary, bankSecondaryLabel, Math.Abs(bankTotal), Math.Abs(bankTotal), hasGlComparison: false),
                    BuildCard("branch-ledger", "शाखानिहाय व इतर लेजर शिल्लक", "Branch & Ledger OB", "Dr/Cr", activeLedgerObs.Count, totalGlDr, 0m, "-", totalGlDr, totalGlCr),
                    BuildCard(
                        "customer",
                        "खातेदार शिल्लक",
                        "Customer OB",
                        hasCustObRows ? custObSummary.PrimarySide : "Dr/Cr",
                        custObSummary.StandaloneCount,
                        custObSummary.PrimarySubLedgerTotal,
                        custObSummary.SecondarySubLedgerTotal,
                        custObSummary.SecondaryLabel,
                        custObSummary.PrimaryCompareTarget,
                        custObSummary.PrimaryGlTotal,
                        hasGlComparison: hasCustObRows,
                        interestGlTotal: custObSummary.SecondaryGlTotal)
                };

                bool isTrialBalanced = Math.Abs(glTrialDiff) <= 0.50m;
                string? shortfallSummary = null;
                var missingBalanceSheetHints = new List<string>();

                if (!isTrialBalanced)
                {
                    shortfallSummary = glTrialDiff < -0.50m
                        ? $"नावे (Dr / मालमत्ता) बाजू ₹{Math.Abs(glTrialDiff):N2} ने कमी आहे"
                        : $"जमा (Cr / देयता व निधी) बाजू ₹{Math.Abs(glTrialDiff):N2} ने कमी आहे";

                    decimal totalDepositsAndSharesCr = savingGl + fdGl + rdGl + pigmyGl + shareGl;

                    if (cashObs.Count == 0 && Math.Abs(cashTotal) < 0.01m)
                        missingBalanceSheetHints.Add("रोख शिल्लक (Cash in Hand) ₹0.00 आहे");
                    if (bankObs.Count == 0 && Math.Abs(bankTotal) < 0.01m)
                        missingBalanceSheetHints.Add("बँक शिल्लक (Bank Accounts) ₹0.00 आहे");
                    if (loanGl < 0.01m && loanCount == 0 && totalDepositsAndSharesCr > 0m)
                        missingBalanceSheetHints.Add("कर्ज येणे बाकी (Loans) ₹0.00 आहे");
                    if (invGl < 0.01m && invCount == 0 && totalDepositsAndSharesCr > 0m)
                        missingBalanceSheetHints.Add("गुंतवणूक (Investments) ₹0.00 आहे");
                    if (assetGl < 0.01m && assetCount == 0 && totalDepositsAndSharesCr > 0m)
                        missingBalanceSheetHints.Add("डेडस्टॉक / स्थिर मालमत्ता ₹0.00 आहे");
                    if (savingGl < 0.01m && savingCount == 0 && (loanGl > 0m || fdGl > 0m))
                        missingBalanceSheetHints.Add("बचत ठेव शिल्लक (Saving OB) ₹0.00 आहे");
                    if (fdGl < 0.01m && fdCount == 0 && (loanGl > 0m || savingGl > 0m))
                        missingBalanceSheetHints.Add("मुदत ठेव शिल्लक (FD OB) ₹0.00 आहे");

                    bool hasReserveOrPnl = activeLedgerObs.Any(b =>
                        (b.GroupName != null && (
                            b.GroupName.Contains("निधी") ||
                            b.GroupName.Contains("राखीव") ||
                            b.GroupName.Contains("Reserve", StringComparison.OrdinalIgnoreCase) ||
                            b.GroupName.Contains("Fund", StringComparison.OrdinalIgnoreCase) ||
                            b.GroupName.Contains("नफा"))) ||
                        (b.LedgerName != null && (
                            b.LedgerName.Contains("निधी") ||
                            b.LedgerName.Contains("राखीव") ||
                            b.LedgerName.Contains("Reserve", StringComparison.OrdinalIgnoreCase) ||
                            b.LedgerName.Contains("Fund", StringComparison.OrdinalIgnoreCase) ||
                            b.LedgerName.Contains("नफा") ||
                            b.LedgerName.Contains("तोटा"))));

                    if (!hasReserveOrPnl && (totalGlDr > 0m || totalGlCr > 0m))
                        missingBalanceSheetHints.Add("राखीव निधी व संचित नफा-तोटा ₹0.00 आहेत");
                }

                return Ok(new
                {
                    branchId = effBranchId ?? 0,
                    branchName,
                    financialYearId = fyId,
                    effectiveCutoffDate = effectiveCutoffDate.ToString("yyyy-MM-dd"),
                    isAsOfMode = useAsOfSnapshot,
                    financialYearLabel = targetFy != null
                        ? $"{targetFy.YearCode} ({targetFy.StartDate:dd/MM/yyyy} - {targetFy.EndDate:dd/MM/yyyy})"
                        : "सर्व आर्थिक वर्षे",
                    financialYears = allFys.Select(fy => new
                    {
                        fy.FinancialYearID,
                        fy.YearCode,
                        StartDate = fy.StartDate.ToString("yyyy-MM-dd"),
                        EndDate = fy.EndDate.ToString("yyyy-MM-dd"),
                        fy.IsActive
                    }).ToList(),
                    trialBalanceCheck = new
                    {
                        totalDebit = totalGlDr,
                        totalCredit = totalGlCr,
                        difference = glTrialDiff,
                        isBalanced = isTrialBalanced,
                        totalLedgers = activeLedgerObs.Count,
                        shortfallSummary,
                        missingBalanceSheetHints,
                        netBalanceSheetAssets = netBsAssets,
                        netBalanceSheetLiabilities = netBsLiabilities,
                        contraLedgerCount = contraLedgers.Count,
                        contraTotalAmount,
                        contraLedgers,
                        excludedIncomeExpenseCount = excludedIncomeExpenseLedgers.Count,
                        excludedIncomeExpenseNetDifference = excludedNetDifference,
                        excludedIncomeExpenseLedgers
                    },
                    modules
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "आरंभिक शिल्लक एकत्रित सारांश लोड करताना त्रुटी आली.", error = ex.Message });
            }
        }

        // GET: api/OpeningBalanceReports/module/{moduleKey}
        [HttpGet("module/{moduleKey}")]
        public async Task<IActionResult> GetModuleReport(
            string moduleKey,
            [FromQuery] int? branchId = null,
            [FromQuery] int? financialYearId = null,
            [FromQuery] DateTime? asOfDate = null,
            [FromQuery] int? schemeId = null,
            [FromQuery] int? ledgerId = null,
            [FromQuery] string? status = null,
            [FromQuery] string? search = null,
            [FromQuery] int? agentId = null)
        {
            try
            {
                string key = (moduleKey ?? string.Empty).Trim().ToLowerInvariant();
                string searchNorm = (search ?? string.Empty).Trim().ToLowerInvariant();
                string statusNorm = (status ?? "ALL").Trim();
                bool hasStatusFilter = !string.Equals(statusNorm, "ALL", StringComparison.OrdinalIgnoreCase);
                string statusLower = statusNorm.ToLowerInvariant();

                if (asOfDate.HasValue && asOfDate.Value.Year >= 1900)
                {
                    asOfDate = Helpers.UserContextExtensions.CapAtRealToday(asOfDate.Value);
                }
                var (effBranchId, branchName, targetFy, allFys) = await ResolveScopeAsync(branchId, financialYearId, asOfDate);
                var (useAsOfSnapshot, effectiveCutoffDate, initialCutoffDate) = ResolveEffectiveAsOfMode(targetFy, allFys, asOfDate);
                if (effectiveCutoffDate.Date > DateTime.Today)
                {
                    effectiveCutoffDate = DateTime.Today;
                }
                string effectiveCutoffDateStr = effectiveCutoffDate.ToString("yyyy-MM-dd");
                string financialYearCode = targetFy?.YearCode ?? "";

                switch (key)
                {
                    case "saving":
                    {
                        var allSavingSnapshots = await SavingOpeningQueryHelper.GetSnapshotsAsync(
                            _context, effBranchId, effectiveCutoffDate, initialCutoffDate, useAsOfSnapshot);

                        var filterOptions = allSavingSnapshots
                            .GroupBy(s => new { Id = s.SchemeOrLedgerID, Name = s.SchemeName })
                            .Select(g => new { id = g.Key.Id, name = g.Key.Name ?? "बचत खाते", count = g.Count() })
                            .OrderBy(x => x.name)
                            .ToList();

                        IEnumerable<SavingOpeningSnapshotRow> filtered = allSavingSnapshots;
                        if (schemeId.HasValue && schemeId.Value > 0)
                            filtered = filtered.Where(s => s.SchemeOrLedgerID == schemeId.Value);

                        if (hasStatusFilter)
                        {
                            if (statusLower == "closed")
                            {
                                filtered = filtered.Where(s =>
                                    string.Equals(s.StatusAsOf, "Closed", StringComparison.OrdinalIgnoreCase) ||
                                    string.Equals(s.CurrentStatus, "Closed", StringComparison.OrdinalIgnoreCase));
                            }
                            else if (statusLower == "active")
                            {
                                filtered = filtered.Where(s =>
                                    string.IsNullOrWhiteSpace(s.StatusAsOf) ||
                                    string.Equals(s.StatusAsOf, "Active", StringComparison.OrdinalIgnoreCase));
                            }
                            else
                            {
                                filtered = filtered.Where(s =>
                                    string.Equals(s.StatusAsOf, statusNorm, StringComparison.OrdinalIgnoreCase) ||
                                    string.Equals(s.CurrentStatus, statusNorm, StringComparison.OrdinalIgnoreCase));
                            }
                        }

                        if (!string.IsNullOrEmpty(searchNorm))
                        {
                            filtered = filtered.Where(s =>
                                (s.AccountNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (s.LegacyAccountNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (s.OldAccountNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (s.CifNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (s.SchemeName ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (s.CustomerName ?? "").ToLowerInvariant().Contains(searchNorm));
                        }

                        var rows = filtered.Select((s, idx) => new
                        {
                            srNo = idx + 1,
                            id = s.SavingAccountID,
                            accountNo = s.AccountNo,
                            legacyAccountNo = s.LegacyAccountNo,
                            cifNo = s.CifNo,
                            customerName = s.CustomerName,
                            branchName = s.BranchName,
                            schemeName = s.SchemeName,
                            openingDate = s.OpeningDate.ToString("yyyy-MM-dd"),
                            interestRate = s.InterestRate,
                            openingBalance = s.OpeningBalance,
                            currentBalance = s.CurrentBalance,
                            status = s.StatusAsOf,
                            currentStatus = s.CurrentStatus,
                            exitDate = s.ExitDate.HasValue ? s.ExitDate.Value.ToString("yyyy-MM-dd") : ""
                        }).ToList();

                        var savingBranchLedgerObs = await LoadBranchLedgerObsLightAsync(
                            effBranchId, targetFy?.FinancialYearID, effectiveCutoffDate, useAsOfSnapshot);
                        var savingModLiabIds = await SavingOpeningQueryHelper.ResolveSavingLiabilityLedgerIdsAsync(_context);
                        decimal savingModLiabilityGl = SumGlBySide(savingBranchLedgerObs, savingModLiabIds, "Cr");
                        decimal sumSavingOb = Math.Round(rows.Sum(r => r.openingBalance), 2);

                        decimal? schemeSavingGl = null;
                        decimal? schemeSavingDiff = null;
                        bool isSchemeGlExclusive = false;
                        if (schemeId.HasValue && schemeId.Value > 0)
                        {
                            var selLedgers = allSavingSnapshots
                                .Where(s => s.SchemeOrLedgerID == schemeId.Value && s.LedgerID > 0)
                                .Select(s => s.LedgerID)
                                .Distinct()
                                .ToList();
                            if (selLedgers.Count == 0)
                            {
                                var settingLedId = await _context.SavingInterestSettings.AsNoTracking()
                                    .Where(st => st.SettingID == schemeId.Value)
                                    .Select(st => st.SavingLiabilityLedgerID ?? st.LedgerID ?? 0)
                                    .FirstOrDefaultAsync();
                                if (settingLedId > 0) selLedgers.Add(settingLedId);
                                else if (await _context.Ledgers.AsNoTracking().AnyAsync(l => l.LedgerID == schemeId.Value))
                                    selLedgers.Add(schemeId.Value);
                            }

                            if (selLedgers.Count > 0)
                            {
                                var selSet = selLedgers.ToHashSet();
                                schemeSavingGl = SumGlBySide(savingBranchLedgerObs, selSet, "Cr");
                                bool sharedWithOtherScheme = allSavingSnapshots.Any(x => x.SchemeOrLedgerID != schemeId.Value && selSet.Contains(x.LedgerID));
                                isSchemeGlExclusive = !sharedWithOtherScheme;
                                decimal targetSubTotal = isSchemeGlExclusive
                                    ? sumSavingOb
                                    : Math.Round(allSavingSnapshots.Where(x => selSet.Contains(x.LedgerID)).Sum(x => x.OpeningBalance), 2);
                                schemeSavingDiff = Math.Round(targetSubTotal - schemeSavingGl.Value, 2);
                            }
                        }

                        return Ok(new
                        {
                            moduleKey = key,
                            titleMr = "बचत खाते आरंभिक शिल्लक अहवाल",
                            titleEn = "Saving Account Opening Balance Report",
                            branchName,
                            effectiveCutoffDate = effectiveCutoffDateStr,
                            isAsOfMode = useAsOfSnapshot,
                            financialYearCode,
                            filterLabel = "बचत योजना / लेजर",
                            filterOptions,
                            totals = new
                            {
                                count = rows.Count,
                                openingBalance = sumSavingOb,
                                currentBalance = Math.Round(rows.Sum(r => r.currentBalance), 2),
                                savingLiabilityGl = savingModLiabilityGl,
                                savingLiabilityDiff = Math.Round(sumSavingOb - savingModLiabilityGl, 2),
                                schemeSavingGl,
                                schemeSavingDiff,
                                isSchemeGlExclusive
                            },
                            rows
                        });
                    }

                    case "fd":
                    {
                        var snapshots = useAsOfSnapshot
                            ? await FdOpeningQueryHelper.GetAsOfSnapshotsAsync(_context, effBranchId, effectiveCutoffDate)
                            : await FdOpeningQueryHelper.GetInitialOpeningSnapshotsAsync(_context, effBranchId, initialCutoffDate);

                        var filterOptions = snapshots
                            .GroupBy(f => new
                            {
                                Id = f.FdSchemeID,
                                Code = f.SchemeCode,
                                Name = FdOpeningQueryHelper.FormatSchemeDropdownLabel(f.SchemeCode, f.SchemeName)
                            })
                            .Select(g => new { id = g.Key.Id, code = g.Key.Code, name = g.Key.Name, count = g.Count() })
                            .OrderBy(x => x.code)
                            .ThenBy(x => x.name)
                            .Select(x => new { x.id, x.name, x.count })
                            .ToList();

                        IEnumerable<FdOpeningSnapshotRow> filtered = snapshots;
                        if (schemeId.HasValue && schemeId.Value > 0)
                            filtered = filtered.Where(f => f.FdSchemeID == schemeId.Value);

                        if (hasStatusFilter)
                        {
                            if (statusLower == "closed")
                            {
                                filtered = filtered.Where(f =>
                                    string.Equals(f.StatusAsOf, "Closed", StringComparison.OrdinalIgnoreCase) ||
                                    string.Equals(f.CurrentStatus, "Closed", StringComparison.OrdinalIgnoreCase) ||
                                    string.Equals(f.CurrentStatus, "Renewed", StringComparison.OrdinalIgnoreCase));
                            }
                            else if (statusLower == "active")
                            {
                                filtered = filtered.Where(f =>
                                    string.IsNullOrWhiteSpace(f.StatusAsOf) ||
                                    string.Equals(f.StatusAsOf, "Active", StringComparison.OrdinalIgnoreCase));
                            }
                            else
                            {
                                filtered = filtered.Where(f =>
                                    string.Equals(f.StatusAsOf, statusNorm, StringComparison.OrdinalIgnoreCase) ||
                                    string.Equals(f.CurrentStatus, statusNorm, StringComparison.OrdinalIgnoreCase));
                            }
                        }

                        if (!string.IsNullOrEmpty(searchNorm))
                        {
                            filtered = filtered.Where(f =>
                                (f.AccountNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (f.RawAccountNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (f.LegacyAccountNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (f.CifNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (f.SchemeCode ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (f.SchemeName ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (f.CustomerName ?? "").ToLowerInvariant().Contains(searchNorm));
                        }

                        var rows = filtered.Select((f, idx) => new
                        {
                            srNo = idx + 1,
                            id = f.FdAccountID,
                            accountNo = f.AccountNo,
                            legacyAccountNo = f.LegacyAccountNo,
                            cifNo = f.CifNo,
                            customerName = f.CustomerName,
                            branchName = f.BranchName,
                            schemeCode = f.SchemeCode,
                            schemeName = f.SchemeName,
                            postingMethod = f.PostingMethod,
                            isCompound = f.IsCompound,
                            openingDate = f.OpeningDate.ToString("yyyy-MM-dd"),
                            maturityDate = f.MaturityDate.ToString("yyyy-MM-dd"),
                            interestRate = f.InterestRate,
                            depositAmount = f.DepositAmount,
                            capitalizedInterest = f.CapitalizedInterest,
                            provisionInterest = f.ProvisionInterest,
                            legacyAccruedInt = f.AccruedInterest,
                            capitalizedTotal = f.CapitalizedTotal,
                            currentBalance = f.CurrentBalance,
                            maturityAmount = f.MaturityAmount,
                            lastInterestDate = f.LastInterestPostingDate.HasValue ? f.LastInterestPostingDate.Value.ToString("yyyy-MM-dd") : "",
                            status = f.StatusAsOf,
                            currentStatus = f.CurrentStatus,
                            exitDate = f.ExitDate.HasValue ? f.ExitDate.Value.ToString("yyyy-MM-dd") : ""
                        }).ToList();

                        var fdBranchLedgerObs = await LoadBranchLedgerObsLightAsync(
                            effBranchId, targetFy?.FinancialYearID, effectiveCutoffDate, useAsOfSnapshot);
                        var fdModLiabIds = await FdOpeningQueryHelper.ResolveFdLiabilityLedgerIdsAsync(_context);
                        var fdModPayIds = await FdOpeningQueryHelper.ResolveFdPayableLedgerIdsAsync(_context);
                        decimal fdModLiabilityGl = SumGlBySide(fdBranchLedgerObs, fdModLiabIds, "Cr");
                        decimal fdModPayableGl = SumGlBySide(fdBranchLedgerObs, fdModPayIds, "Cr");

                        decimal sumDeposit = Math.Round(rows.Sum(r => r.depositAmount), 2);
                        decimal sumCapInt = Math.Round(rows.Sum(r => r.capitalizedInterest), 2);
                        decimal sumProvInt = Math.Round(rows.Sum(r => r.provisionInterest), 2);
                        decimal sumTotalInt = Math.Round(rows.Sum(r => r.legacyAccruedInt), 2);
                        decimal sumCapTotal = Math.Round(rows.Sum(r => r.capitalizedTotal), 2);

                        decimal? schemeLiabilityGl = null;
                        decimal? schemeLiabilityDiff = null;
                        bool isSchemeGlExclusive = false;
                        if (schemeId.HasValue && schemeId.Value > 0)
                        {
                            var allSchemesLiab = await _context.FdSchemes.AsNoTracking()
                                .Select(s => new { s.FdSchemeID, s.FdLiabilityLedgerID })
                                .ToListAsync();
                            var selScheme = allSchemesLiab.FirstOrDefault(s => s.FdSchemeID == schemeId.Value);
                            if (selScheme?.FdLiabilityLedgerID is int selLiabId && selLiabId > 0)
                            {
                                schemeLiabilityGl = SumGlBySide(fdBranchLedgerObs, new[] { selLiabId }, "Cr");
                                var siblingSchemeIds = allSchemesLiab
                                    .Where(s => s.FdLiabilityLedgerID == selLiabId)
                                    .Select(s => s.FdSchemeID)
                                    .ToHashSet();
                                bool otherSchemeHasAccounts = snapshots.Any(x => x.FdSchemeID != schemeId.Value && siblingSchemeIds.Contains(x.FdSchemeID));
                                isSchemeGlExclusive = !otherSchemeHasAccounts;
                                decimal targetSubTotal = isSchemeGlExclusive
                                    ? sumCapTotal
                                    : Math.Round(snapshots.Where(x => siblingSchemeIds.Contains(x.FdSchemeID)).Sum(x => x.CapitalizedTotal), 2);
                                schemeLiabilityDiff = Math.Round(targetSubTotal - schemeLiabilityGl.Value, 2);
                            }
                        }

                        return Ok(new
                        {
                            moduleKey = key,
                            titleMr = "मुदत ठेव (FD) आरंभिक शिल्लक अहवाल",
                            titleEn = "Fixed Deposit Opening Balance Report",
                            branchName,
                            effectiveCutoffDate = effectiveCutoffDateStr,
                            isAsOfMode = useAsOfSnapshot,
                            financialYearCode,
                            filterLabel = "मुदत ठेव योजना",
                            filterOptions,
                            totals = new
                            {
                                count = rows.Count,
                                depositAmount = sumDeposit,
                                capitalizedInterest = sumCapInt,
                                provisionInterest = sumProvInt,
                                legacyAccruedInt = sumTotalInt,
                                capitalizedTotal = sumCapTotal,
                                currentBalance = Math.Round(rows.Sum(r => r.currentBalance), 2),
                                maturityAmount = Math.Round(rows.Sum(r => r.maturityAmount), 2),
                                fdLiabilityGl = fdModLiabilityGl,
                                fdLiabilityDiff = Math.Round(sumCapTotal - fdModLiabilityGl, 2),
                                fdPayableGl = fdModPayableGl,
                                fdPayableDiff = Math.Round(sumProvInt - fdModPayableGl, 2),
                                schemeLiabilityGl,
                                schemeLiabilityDiff,
                                isSchemeGlExclusive
                            },
                            rows
                        });
                    }

                    case "rd":
                    {
                        Dictionary<int, (decimal ObPrincipal, int ObPaidInst, DateTime ObAsOfDate, decimal ObAccruedInt, string StatusAsOf, DateTime? ExitDate)> rdComputed;
                        List<int> targetRdIds;

                        if (useAsOfSnapshot)
                        {
                            var snaps = await RdDepositQueryHelper.GetLiveRdSnapshotsAsOfAsync(
                                _context, effectiveCutoffDate, effBranchId, keepPendingClosuresLiveForGlParity: true);
                            rdComputed = snaps.ToDictionary(
                                s => s.RdAccountID,
                                s => (s.DepositedAmountAsOf, s.PaidInstallmentsAsOf, effectiveCutoffDate, s.LegacyAccruedInt, s.StatusAsOf, s.ClosureDate));
                            targetRdIds = rdComputed.Keys.ToList();
                        }
                        else
                        {
                            var legacyMap = await RdDepositQueryHelper.GetLegacyMigrationOpeningMapAsync(_context, effBranchId);
                            rdComputed = legacyMap.ToDictionary(
                                kv => kv.Key,
                                kv => (kv.Value.OpeningBalance, kv.Value.OpeningPaidInstallments, kv.Value.OpeningAsOfDate, kv.Value.LegacyAccruedInt, kv.Value.StatusAsOf, kv.Value.ExitDate));
                            targetRdIds = rdComputed.Keys.ToList();
                        }

                        var baseQ = targetRdIds.Count > 0
                            ? _context.RdAccounts.AsNoTracking().Where(r => targetRdIds.Contains(r.RdAccountID))
                            : _context.RdAccounts.AsNoTracking().Where(r => false);

                        static string FormatRdSchemeDropdownLabel(string? code, string? schemeName)
                        {
                            string cleanCode = (code ?? string.Empty).Trim();
                            string cleanName = string.IsNullOrWhiteSpace(schemeName) ? "आवर्ती ठेव योजना" : schemeName.Trim();
                            return string.IsNullOrEmpty(cleanCode) ? cleanName : $"{cleanCode} - {cleanName}";
                        }

                        static long ExtractRdSortKey(string? accNo)
                        {
                            if (string.IsNullOrWhiteSpace(accNo)) return long.MaxValue;
                            string digits = new string(accNo.Where(char.IsDigit).ToArray());
                            return digits.Length > 0 && long.TryParse(digits, out long parsed) ? parsed : long.MaxValue;
                        }

                        var filterRaw = await baseQ
                            .GroupBy(r => new
                            {
                                Id = r.RdSchemeID,
                                Code = r.RdScheme != null ? (r.RdScheme.SchemeCode ?? "") : "",
                                Name = r.RdScheme != null ? (r.RdScheme.SchemeName ?? "आवर्ती ठेव योजना") : "आवर्ती ठेव योजना"
                            })
                            .Select(g => new { id = g.Key.Id, code = g.Key.Code, name = g.Key.Name, count = g.Count() })
                            .ToListAsync();

                        var filterOptions = filterRaw
                            .Select(x => new { x.id, code = (x.code ?? "").Trim(), name = FormatRdSchemeDropdownLabel(x.code, x.name), x.count })
                            .OrderBy(x => x.code)
                            .ThenBy(x => x.name)
                            .Select(x => new { x.id, x.name, x.count })
                            .ToList();

                        var q = baseQ;
                        if (schemeId.HasValue && schemeId.Value > 0)
                            q = q.Where(r => r.RdSchemeID == schemeId.Value);

                        var raw = await q
                            .Select(r => new
                            {
                                r.RdAccountID,
                                r.AccountNo,
                                r.LegacyAccountNumber,
                                r.LegacyAccountId,
                                CifNo = r.Customer != null ? r.Customer.CIFNo : "",
                                FirstName = r.Customer != null ? r.Customer.FirstName : "",
                                MiddleName = r.Customer != null ? r.Customer.MiddleName : "",
                                LastName = r.Customer != null ? r.Customer.LastName : "",
                                BranchName = r.Branch != null ? r.Branch.BranchName : "मुख्य शाखा",
                                SchemeCode = r.RdScheme != null ? (r.RdScheme.SchemeCode ?? "") : "",
                                SchemeName = r.RdScheme != null ? r.RdScheme.SchemeName : "आवर्ती ठेव योजना",
                                r.OpeningDate,
                                r.MaturityDate,
                                r.InstallmentAmount,
                                r.TotalPaidInstallments,
                                r.InterestRate,
                                r.TotalDepositedAmount,
                                r.LegacyAccruedInt,
                                r.MaturityAmount,
                                r.Status,
                                r.ClosureDate
                            })
                            .ToListAsync();

                        var mapped = raw.Select(r =>
                        {
                            bool hasComp = rdComputed.TryGetValue(r.RdAccountID, out var comp);
                            decimal obPrincipal = hasComp ? comp.ObPrincipal : r.TotalDepositedAmount;
                            int obPaidInst = hasComp ? comp.ObPaidInst : r.TotalPaidInstallments;
                            DateTime obDate = hasComp ? comp.ObAsOfDate : r.OpeningDate.Date;
                            decimal obAccrued = hasComp ? comp.ObAccruedInt : r.LegacyAccruedInt;
                            string liveStatus = string.IsNullOrWhiteSpace(r.Status) ? "Active" : r.Status.Trim();
                            string rowStatus = hasComp && !string.IsNullOrWhiteSpace(comp.StatusAsOf)
                                ? comp.StatusAsOf
                                : liveStatus;
                            DateTime? resolvedExitDate = hasComp && comp.ExitDate.HasValue
                                ? comp.ExitDate
                                : (!FdDepositQueryHelper.IsLiveDepositStatus(liveStatus) && r.ClosureDate.HasValue ? r.ClosureDate.Value.Date : (DateTime?)null);
                            decimal liveCurrentBal = FdDepositQueryHelper.IsLiveDepositStatus(liveStatus)
                                ? Math.Round(r.TotalDepositedAmount, 2, MidpointRounding.AwayFromZero)
                                : 0m;
                            string resolvedLegacyNo = !string.IsNullOrWhiteSpace(r.LegacyAccountNumber)
                                ? r.LegacyAccountNumber.Trim()
                                : (r.LegacyAccountId.HasValue && r.LegacyAccountId.Value > 0 ? r.LegacyAccountId.Value.ToString() : "");

                            return new
                            {
                                r.RdAccountID,
                                r.AccountNo,
                                LegacyAccountNumber = resolvedLegacyNo,
                                r.CifNo,
                                CustomerName = FormatName(r.FirstName, r.MiddleName, r.LastName),
                                r.BranchName,
                                SchemeCode = (r.SchemeCode ?? "").Trim(),
                                SchemeName = string.IsNullOrWhiteSpace(r.SchemeName) ? "आवर्ती ठेव योजना" : r.SchemeName.Trim(),
                                r.OpeningDate,
                                r.MaturityDate,
                                r.InstallmentAmount,
                                ObPaidInst = obPaidInst,
                                r.InterestRate,
                                ObPrincipal = obPrincipal,
                                CurrentBalance = liveCurrentBal,
                                ObAsOfDate = obDate,
                                LegacyAccruedInt = obAccrued,
                                r.MaturityAmount,
                                Status = rowStatus,
                                CurrentStatus = liveStatus,
                                ExitDate = resolvedExitDate
                            };
                        })
                        .OrderBy(r => r.SchemeName)
                        .ThenBy(r => ExtractRdSortKey(r.AccountNo))
                        .ThenBy(r => r.AccountNo)
                        .ThenBy(r => r.RdAccountID)
                        .AsEnumerable();

                        if (hasStatusFilter)
                        {
                            if (statusLower == "closed")
                            {
                                mapped = mapped.Where(r =>
                                    r.Status.StartsWith("closed", StringComparison.OrdinalIgnoreCase) ||
                                    r.CurrentStatus.StartsWith("closed", StringComparison.OrdinalIgnoreCase) ||
                                    string.Equals(r.CurrentStatus, "Renewed", StringComparison.OrdinalIgnoreCase));
                            }
                            else if (statusLower == "active")
                            {
                                mapped = mapped.Where(r =>
                                    string.IsNullOrWhiteSpace(r.Status) ||
                                    string.Equals(r.Status, "Active", StringComparison.OrdinalIgnoreCase));
                            }
                            else
                            {
                                mapped = mapped.Where(r =>
                                    string.Equals(r.Status, statusNorm, StringComparison.OrdinalIgnoreCase) ||
                                    string.Equals(r.CurrentStatus, statusNorm, StringComparison.OrdinalIgnoreCase));
                            }
                        }

                        if (!string.IsNullOrEmpty(searchNorm))
                        {
                            mapped = mapped.Where(r =>
                                (r.AccountNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (r.LegacyAccountNumber ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (r.CifNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (r.SchemeCode ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (r.SchemeName ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                r.CustomerName.ToLowerInvariant().Contains(searchNorm));
                        }

                        var rows = mapped.Select((r, idx) => new
                        {
                            srNo = idx + 1,
                            id = r.RdAccountID,
                            accountNo = AccountNumberHelper.Format14Digit(r.AccountNo),
                            legacyAccountNo = r.LegacyAccountNumber,
                            cifNo = r.CifNo ?? "",
                            customerName = r.CustomerName,
                            branchName = r.BranchName ?? "मुख्य शाखा",
                            schemeCode = r.SchemeCode,
                            schemeName = r.SchemeName,
                            openingDate = r.OpeningDate.ToString("yyyy-MM-dd"),
                            asOfDate = r.ObAsOfDate.ToString("yyyy-MM-dd"),
                            maturityDate = r.MaturityDate.ToString("yyyy-MM-dd"),
                            installmentAmount = r.InstallmentAmount,
                            paidInstallments = r.ObPaidInst,
                            interestRate = r.InterestRate,
                            depositAmount = r.ObPrincipal,
                            currentBalance = r.CurrentBalance,
                            legacyAccruedInt = r.LegacyAccruedInt,
                            maturityAmount = r.MaturityAmount,
                            status = r.Status,
                            currentStatus = r.CurrentStatus,
                            exitDate = r.ExitDate.HasValue ? r.ExitDate.Value.ToString("yyyy-MM-dd") : ""
                        }).ToList();

                        var rdBranchLedgerObs = await LoadBranchLedgerObsLightAsync(
                            effBranchId, targetFy?.FinancialYearID, effectiveCutoffDate, useAsOfSnapshot);
                        var rdSchemesMetaMod = await _context.RdSchemes.AsNoTracking()
                            .Select(s => new { s.RdSchemeID, s.RdLiabilityLedgerID, s.InterestPayableLedgerID })
                            .ToListAsync();
                        var rdModLiabIds = await RdDepositQueryHelper.ResolveRdLiabilityLedgerIdsAsync(_context);
                        var rdModPayIds = await RdDepositQueryHelper.ResolveRdPayableLedgerIdsAsync(_context);
                        bool isRdPayableShared = await RdDepositQueryHelper.IsRdPayableLedgerSharedAsync(_context, rdModPayIds);

                        decimal rdModLiabilityGl = SumGlBySide(rdBranchLedgerObs, rdModLiabIds, "Cr");
                        decimal rdModPayableGl = SumGlBySide(rdBranchLedgerObs, rdModPayIds, "Cr");
                        decimal sumRdDeposit = Math.Round(rows.Sum(r => r.depositAmount), 2);
                        decimal sumRdAccrued = Math.Round(rows.Sum(r => r.legacyAccruedInt), 2);

                        decimal? schemeRdGl = null;
                        decimal? schemeRdDiff = null;
                        bool isSchemeGlExclusive = false;
                        decimal? schemeRdPayableGl = null;
                        decimal? schemeRdPayableDiff = null;
                        bool isSchemePayableExclusive = false;
                        if (schemeId.HasValue && schemeId.Value > 0)
                        {
                            var selRd = rdSchemesMetaMod.FirstOrDefault(s => s.RdSchemeID == schemeId.Value);
                            var allRdSchemeMap = await _context.RdAccounts.AsNoTracking()
                                .Where(a => targetRdIds.Contains(a.RdAccountID))
                                .Select(a => new { a.RdAccountID, a.RdSchemeID })
                                .ToListAsync();

                            if (selRd?.RdLiabilityLedgerID is int selRdLiabId && selRdLiabId > 0)
                            {
                                schemeRdGl = SumGlBySide(rdBranchLedgerObs, new[] { selRdLiabId }, "Cr");
                                var siblingRdSchemeIds = rdSchemesMetaMod
                                    .Where(s => s.RdLiabilityLedgerID == selRdLiabId)
                                    .Select(s => s.RdSchemeID)
                                    .ToHashSet();
                                bool otherSchemeHasAccounts = allRdSchemeMap.Any(x => x.RdSchemeID != schemeId.Value && siblingRdSchemeIds.Contains(x.RdSchemeID));
                                isSchemeGlExclusive = !otherSchemeHasAccounts;
                                decimal targetSubTotal = isSchemeGlExclusive
                                    ? sumRdDeposit
                                    : Math.Round(allRdSchemeMap
                                        .Where(x => siblingRdSchemeIds.Contains(x.RdSchemeID) && rdComputed.ContainsKey(x.RdAccountID))
                                        .Sum(x => rdComputed[x.RdAccountID].ObPrincipal), 2);
                                schemeRdDiff = Math.Round(targetSubTotal - schemeRdGl.Value, 2);
                            }

                            if (!isRdPayableShared && selRd?.InterestPayableLedgerID is int selRdPayId && selRdPayId > 0)
                            {
                                schemeRdPayableGl = SumGlBySide(rdBranchLedgerObs, new[] { selRdPayId }, "Cr");
                                var siblingPaySchemeIds = rdSchemesMetaMod
                                    .Where(s => s.InterestPayableLedgerID == selRdPayId)
                                    .Select(s => s.RdSchemeID)
                                    .ToHashSet();
                                bool otherPaySchemeHasAccrued = allRdSchemeMap.Any(x =>
                                    x.RdSchemeID != schemeId.Value &&
                                    siblingPaySchemeIds.Contains(x.RdSchemeID) &&
                                    rdComputed.ContainsKey(x.RdAccountID) &&
                                    rdComputed[x.RdAccountID].ObAccruedInt > 0m);
                                isSchemePayableExclusive = !otherPaySchemeHasAccrued;
                                decimal targetPaySubTotal = isSchemePayableExclusive
                                    ? sumRdAccrued
                                    : Math.Round(allRdSchemeMap
                                        .Where(x => siblingPaySchemeIds.Contains(x.RdSchemeID) && rdComputed.ContainsKey(x.RdAccountID))
                                        .Sum(x => rdComputed[x.RdAccountID].ObAccruedInt), 2);
                                schemeRdPayableDiff = Math.Round(targetPaySubTotal - schemeRdPayableGl.Value, 2);
                            }
                        }

                        return Ok(new
                        {
                            moduleKey = key,
                            titleMr = "आवर्ती ठेव (RD) आरंभिक शिल्लक अहवाल",
                            titleEn = "Recurring Deposit Opening Balance Report",
                            branchName,
                            effectiveCutoffDate = effectiveCutoffDateStr,
                            isAsOfMode = useAsOfSnapshot,
                            financialYearCode,
                            filterLabel = "आवर्ती ठेव योजना",
                            filterOptions,
                            totals = new
                            {
                                count = rows.Count,
                                installmentAmount = Math.Round(rows.Sum(r => r.installmentAmount), 2),
                                depositAmount = sumRdDeposit,
                                currentBalance = Math.Round(rows.Sum(r => r.currentBalance), 2),
                                legacyAccruedInt = sumRdAccrued,
                                maturityAmount = Math.Round(rows.Sum(r => r.maturityAmount), 2),
                                rdLiabilityGl = rdModLiabilityGl,
                                rdLiabilityDiff = Math.Round(sumRdDeposit - rdModLiabilityGl, 2),
                                rdPayableGl = (rdModPayIds.Count > 0 || Math.Abs(rdModPayableGl) > 0m) ? rdModPayableGl : (decimal?)null,
                                rdPayableDiff = (!isRdPayableShared && (rdModPayIds.Count > 0 || Math.Abs(rdModPayableGl) > 0m))
                                    ? Math.Round(sumRdAccrued - rdModPayableGl, 2)
                                    : (decimal?)null,
                                isRdPayableShared,
                                schemeRdGl,
                                schemeRdDiff,
                                isSchemeGlExclusive,
                                schemeRdPayableGl,
                                schemeRdPayableDiff,
                                isSchemePayableExclusive
                            },
                            rows
                        });
                    }

                    case "pigmy":
                    {
                        var deduped = useAsOfSnapshot
                            ? await PigmyOpeningQueryHelper.GetAsOfSnapshotsAsync(_context, effBranchId, effectiveCutoffDate)
                            : await PigmyOpeningQueryHelper.GetInitialOpeningSnapshotsAsync(_context, effBranchId, initialCutoffDate);

                        static string FormatPigmySchemeDropdownLabel(string? code, string? schemeName)
                        {
                            string cleanCode = (code ?? string.Empty).Trim();
                            string cleanName = string.IsNullOrWhiteSpace(schemeName) ? "पिग्मी योजना" : schemeName.Trim();
                            return string.IsNullOrEmpty(cleanCode) ? cleanName : $"{cleanCode} - {cleanName}";
                        }

                        var filterOptions = deduped
                            .GroupBy(p => new
                            {
                                Id = p.PigmySchemeID > 0 ? p.PigmySchemeID : -1,
                                Code = (p.SchemeCode ?? string.Empty).Trim(),
                                Name = FormatPigmySchemeDropdownLabel(p.SchemeCode, p.SchemeName)
                            })
                            .Select(g => new { id = g.Key.Id, code = g.Key.Code, name = g.Key.Name, count = g.Count() })
                            .OrderBy(x => x.id == -1 ? 1 : 0)
                            .ThenBy(x => x.code)
                            .ThenBy(x => x.name)
                            .Select(x => new { x.id, x.name, x.count })
                            .ToList();

                        var agentOptions = deduped
                            .GroupBy(p => new
                            {
                                Id = p.AgentId > 0 ? p.AgentId : -1,
                                Name = string.IsNullOrWhiteSpace(p.AgentName) || p.AgentName == "-" ? "एजंट नाही" : p.AgentName.Trim()
                            })
                            .Select(g => new { id = g.Key.Id, name = g.Key.Name, count = g.Count() })
                            .OrderBy(x => x.id == -1 ? 1 : 0)
                            .ThenBy(x => x.name)
                            .ToList();

                        IEnumerable<PigmyOpeningSnapshotRow> filtered = deduped;
                        if (schemeId.HasValue && schemeId.Value != 0)
                        {
                            filtered = schemeId.Value == -1
                                ? filtered.Where(p => p.PigmySchemeID <= 0)
                                : filtered.Where(p => p.PigmySchemeID == schemeId.Value);
                        }

                        if (agentId.HasValue && agentId.Value != 0)
                        {
                            filtered = agentId.Value == -1
                                ? filtered.Where(p => p.AgentId <= 0)
                                : filtered.Where(p => p.AgentId == agentId.Value);
                        }

                        if (hasStatusFilter)
                        {
                            if (statusLower == "closed")
                            {
                                filtered = filtered.Where(p =>
                                    string.Equals(p.StatusAsOf, "Closed", StringComparison.OrdinalIgnoreCase) ||
                                    string.Equals(p.CurrentStatus, "Closed", StringComparison.OrdinalIgnoreCase));
                            }
                            else if (statusLower == "active")
                            {
                                filtered = filtered.Where(p =>
                                    string.IsNullOrWhiteSpace(p.StatusAsOf) ||
                                    string.Equals(p.StatusAsOf, "Active", StringComparison.OrdinalIgnoreCase));
                            }
                            else
                            {
                                filtered = filtered.Where(p =>
                                    string.Equals(p.StatusAsOf, statusNorm, StringComparison.OrdinalIgnoreCase) ||
                                    string.Equals(p.CurrentStatus, statusNorm, StringComparison.OrdinalIgnoreCase));
                            }
                        }

                        if (!string.IsNullOrEmpty(searchNorm))
                        {
                            filtered = filtered.Where(p =>
                                (p.AccountNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (p.RawAccountNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (p.LegacyAccountNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (p.CifNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (p.AgentName ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (p.SchemeCode ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (p.SchemeName ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (p.CustomerName ?? "").ToLowerInvariant().Contains(searchNorm));
                        }

                        var rows = filtered.Select((p, idx) => new
                        {
                            srNo = idx + 1,
                            id = p.PigmyAccountID,
                            accountNo = p.AccountNo,
                            legacyAccountNo = p.LegacyAccountNo,
                            cifNo = p.CifNo,
                            customerName = p.CustomerName,
                            branchName = p.BranchName,
                            agentName = p.AgentName,
                            schemeCode = p.SchemeCode,
                            schemeName = p.SchemeName,
                            interestPostingMethod = p.InterestPostingMethod,
                            openingDate = p.OpeningDate != default ? p.OpeningDate.ToString("yyyy-MM-dd") : "",
                            maturityDate = p.MaturityDate != default ? p.MaturityDate.ToString("yyyy-MM-dd") : "",
                            asOfDate = p.AsOfDate.ToString("yyyy-MM-dd"),
                            dailyDepositAmount = p.DailyDepositAmount,
                            interestRate = p.InterestRate,
                            openingBalance = p.OpeningBalance,
                            capitalizedInterest = p.CapitalizedInterest,
                            openingPayableInterest = p.OpeningPayableInterest,
                            currentBalance = p.CurrentBalance,
                            isPostedToLedger = p.IsPostedToLedger,
                            status = p.StatusAsOf,
                            currentStatus = p.CurrentStatus,
                            exitDate = p.ExitDate.HasValue ? p.ExitDate.Value.ToString("yyyy-MM-dd") : ""
                        }).ToList();

                        var pigmyBranchLedgerObs = await LoadBranchLedgerObsLightAsync(
                            effBranchId, targetFy?.FinancialYearID, effectiveCutoffDate, useAsOfSnapshot);
                        var pigmySchemesMetaMod = await _context.PigmySchemes.AsNoTracking()
                            .Select(s => new { s.PigmySchemeID, s.PigmyLiabilityLedgerID, s.InterestPayableLedgerID })
                            .ToListAsync();
                        var pigmyModLiabIds = await PigmyOpeningQueryHelper.ResolvePigmyLiabilityLedgerIdsAsync(_context);
                        var pigmyModPayIds = await PigmyOpeningQueryHelper.ResolvePigmyPayableLedgerIdsAsync(_context);
                        decimal pigmyModLiabGl = SumGlBySide(pigmyBranchLedgerObs, pigmyModLiabIds, "Cr");
                        decimal pigmyModPayGl = SumGlBySide(pigmyBranchLedgerObs, pigmyModPayIds, "Cr");
                        decimal sumPigmyOb = Math.Round(rows.Sum(r => r.openingBalance), 2);
                        decimal sumPigmyCapInt = Math.Round(rows.Sum(r => r.capitalizedInterest), 2);
                        decimal sumPigmyPayable = Math.Round(rows.Sum(r => r.openingPayableInterest), 2);
                        bool hasPayableRecon = pigmyModPayIds.Count > 0 || Math.Abs(pigmyModPayGl) > 0m || sumPigmyPayable > 0m;

                        decimal? schemePigmyGl = null;
                        decimal? schemePigmyDiff = null;
                        bool isSchemeGlExclusive = false;
                        decimal? schemePigmyPayableGl = null;
                        decimal? schemePigmyPayableDiff = null;
                        bool isSchemePayableExclusive = false;
                        bool hasAgentOrRowFilter = (agentId.HasValue && agentId.Value != 0) || hasStatusFilter || !string.IsNullOrEmpty(searchNorm);
                        if (schemeId.HasValue && schemeId.Value > 0 && !hasAgentOrRowFilter)
                        {
                            var selPigmy = pigmySchemesMetaMod.FirstOrDefault(s => s.PigmySchemeID == schemeId.Value);
                            int? targetLedgerId = selPigmy?.PigmyLiabilityLedgerID;
                            if ((!targetLedgerId.HasValue || targetLedgerId.Value <= 0) && pigmyModLiabIds.Count == 1)
                            {
                                targetLedgerId = pigmyModLiabIds[0];
                            }

                            if (targetLedgerId is int selPigmyLiabId && selPigmyLiabId > 0)
                            {
                                schemePigmyGl = SumGlBySide(pigmyBranchLedgerObs, new[] { selPigmyLiabId }, "Cr");
                                var siblingPigmySchemeIds = pigmySchemesMetaMod
                                    .Where(s => s.PigmyLiabilityLedgerID == selPigmyLiabId ||
                                                ((!s.PigmyLiabilityLedgerID.HasValue || s.PigmyLiabilityLedgerID.Value <= 0) && pigmyModLiabIds.Count == 1 && pigmyModLiabIds[0] == selPigmyLiabId))
                                    .Select(s => s.PigmySchemeID)
                                    .ToHashSet();
                                bool otherSchemeHasAccounts = deduped.Any(x => x.PigmySchemeID != schemeId.Value && siblingPigmySchemeIds.Contains(x.PigmySchemeID));
                                isSchemeGlExclusive = !otherSchemeHasAccounts;
                                decimal targetSubTotal = isSchemeGlExclusive
                                    ? sumPigmyOb
                                    : Math.Round(deduped.Where(x => siblingPigmySchemeIds.Contains(x.PigmySchemeID)).Sum(x => x.OpeningBalance), 2);
                                schemePigmyDiff = Math.Round(targetSubTotal - schemePigmyGl.Value, 2);
                            }

                            if (selPigmy?.InterestPayableLedgerID is int selPigmyPayId && selPigmyPayId > 0)
                            {
                                schemePigmyPayableGl = SumGlBySide(pigmyBranchLedgerObs, new[] { selPigmyPayId }, "Cr");
                                var siblingPaySchemeIds = pigmySchemesMetaMod
                                    .Where(s => s.InterestPayableLedgerID == selPigmyPayId)
                                    .Select(s => s.PigmySchemeID)
                                    .ToHashSet();
                                bool otherPaySchemeHasPayable = deduped.Any(x =>
                                    x.PigmySchemeID != schemeId.Value &&
                                    siblingPaySchemeIds.Contains(x.PigmySchemeID) &&
                                    x.OpeningPayableInterest > 0m);
                                isSchemePayableExclusive = !otherPaySchemeHasPayable;
                                decimal targetPaySubTotal = isSchemePayableExclusive
                                    ? sumPigmyPayable
                                    : Math.Round(deduped.Where(x => siblingPaySchemeIds.Contains(x.PigmySchemeID)).Sum(x => x.OpeningPayableInterest), 2);
                                schemePigmyPayableDiff = Math.Round(targetPaySubTotal - schemePigmyPayableGl.Value, 2);
                            }
                        }

                        return Ok(new
                        {
                            moduleKey = key,
                            titleMr = "पिग्मी ठेव आरंभिक शिल्लक अहवाल",
                            titleEn = "Pigmy Deposit Opening Balance Report",
                            branchName,
                            effectiveCutoffDate = effectiveCutoffDateStr,
                            isAsOfMode = useAsOfSnapshot,
                            financialYearCode,
                            filterLabel = "पिग्मी योजना",
                            filterOptions,
                            agentOptions,
                            totals = new
                            {
                                count = rows.Count,
                                openingBalance = sumPigmyOb,
                                capitalizedInterest = sumPigmyCapInt,
                                openingPayableInterest = sumPigmyPayable,
                                currentBalance = Math.Round(rows.Sum(r => r.currentBalance), 2),
                                dailyDepositAmount = Math.Round(rows.Sum(r => r.dailyDepositAmount), 2),
                                pigmyLiabilityGl = pigmyModLiabGl,
                                pigmyLiabilityDiff = Math.Round(sumPigmyOb - pigmyModLiabGl, 2),
                                pigmyPayableGl = hasPayableRecon ? pigmyModPayGl : (decimal?)null,
                                pigmyPayableDiff = hasPayableRecon ? Math.Round(sumPigmyPayable - pigmyModPayGl, 2) : (decimal?)null,
                                schemePigmyGl,
                                schemePigmyDiff,
                                isSchemeGlExclusive,
                                schemePigmyPayableGl,
                                schemePigmyPayableDiff,
                                isSchemePayableExclusive
                            },
                            rows
                        });
                    }

                    case "loan":
                    {
                        var snapshots = await LoanOpeningQueryHelper.GetLoanSnapshotsAsync(
                            _context, effBranchId, effectiveCutoffDate, useAsOfSnapshot);

                        static string FormatLoanSchemeDropdownLabel(string? code, string? schemeName)
                        {
                            string cleanCode = (code ?? string.Empty).Trim();
                            string cleanName = string.IsNullOrWhiteSpace(schemeName) ? "कर्ज योजना" : schemeName.Trim();
                            return string.IsNullOrEmpty(cleanCode) ? cleanName : $"{cleanCode} - {cleanName}";
                        }

                        var filterOptions = snapshots
                            .GroupBy(l => new
                            {
                                Id = l.LoanRateID,
                                Code = (l.LoanCode ?? string.Empty).Trim(),
                                Name = FormatLoanSchemeDropdownLabel(l.LoanCode, l.SchemeName)
                            })
                            .Select(g => new { id = g.Key.Id, name = g.Key.Name, count = g.Count(), code = g.Key.Code })
                            .OrderBy(x => x.code)
                            .ThenBy(x => x.name)
                            .Select(x => new { x.id, x.name, x.count })
                            .ToList();

                        IEnumerable<LoanOpeningSnapshotRow> filtered = snapshots;
                        if (schemeId.HasValue && schemeId.Value > 0)
                            filtered = filtered.Where(l => l.LoanRateID == schemeId.Value);

                        if (hasStatusFilter)
                        {
                            if (statusLower == "closed")
                            {
                                filtered = filtered.Where(l =>
                                    l.StatusAsOf.StartsWith("closed", StringComparison.OrdinalIgnoreCase) ||
                                    l.CurrentStatus.StartsWith("closed", StringComparison.OrdinalIgnoreCase));
                            }
                            else if (statusLower == "active")
                            {
                                filtered = filtered.Where(l =>
                                    string.IsNullOrWhiteSpace(l.StatusAsOf) ||
                                    string.Equals(l.StatusAsOf, "Active", StringComparison.OrdinalIgnoreCase));
                            }
                            else
                            {
                                filtered = filtered.Where(l =>
                                    string.Equals(l.StatusAsOf, statusNorm, StringComparison.OrdinalIgnoreCase) ||
                                    string.Equals(l.CurrentStatus, statusNorm, StringComparison.OrdinalIgnoreCase));
                            }
                        }

                        if (!string.IsNullOrEmpty(searchNorm))
                        {
                            filtered = filtered.Where(l =>
                                (l.LoanAccountNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (l.LegacyAccountNumber ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (l.CifNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (l.CustomerName ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (l.LoanCode ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (l.SchemeName ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (l.LoanType ?? "").ToLowerInvariant().Contains(searchNorm));
                        }

                        var rows = filtered.Select((l, idx) =>
                        {
                            decimal totalDue = Math.Round(
                                l.OpeningPrincipalBalance + l.OpeningInterestBalance + l.OpeningOverdueInterestBalance,
                                2, MidpointRounding.AwayFromZero);
                            return new
                            {
                                srNo = idx + 1,
                                id = l.LoanAccountID,
                                accountNo = AccountNumberHelper.Format14Digit(l.LoanAccountNo),
                                legacyAccountNo = l.LegacyAccountNumber ?? "",
                                cifNo = l.CifNo ?? "",
                                customerName = l.CustomerName ?? "",
                                branchName = l.BranchName ?? "मुख्य शाखा",
                                loanCode = l.LoanCode ?? "",
                                loanType = l.LoanType ?? "",
                                schemeName = l.SchemeName ?? "कर्ज खाते",
                                disbursementDate = l.DisbursementDate.ToString("yyyy-MM-dd"),
                                openingDate = l.OpeningDate.ToString("yyyy-MM-dd"),
                                maturityDate = l.MaturityDate.HasValue ? l.MaturityDate.Value.ToString("yyyy-MM-dd") : "",
                                sanctionedAmount = l.SanctionedAmount,
                                interestRate = l.InterestRate,
                                purePrincipalBalance = l.OpeningPurePrincipalBalance,
                                capitalizedInterest = l.OpeningCapitalizedInterestAmount,
                                principalBalance = l.OpeningPrincipalBalance,
                                currentPrincipalBalance = l.CurrentPrincipalBalance,
                                interestBalance = l.OpeningInterestBalance,
                                overdueBalance = l.OpeningOverdueInterestBalance,
                                interestProvision = l.OpeningInterestProvisionBalance,
                                totalOutstanding = totalDue,
                                npaClassification = l.InitialNpaClassification,
                                status = l.StatusAsOf,
                                currentStatus = l.CurrentStatus,
                                exitDate = l.ExitDate.HasValue ? l.ExitDate.Value.ToString("yyyy-MM-dd") : ""
                            };
                        }).ToList();

                        var loanBranchLedgerObs = await LoadBranchLedgerObsLightAsync(
                            effBranchId, targetFy?.FinancialYearID, effectiveCutoffDate, useAsOfSnapshot);
                        var loanModPrinIds = await LoanOpeningQueryHelper.ResolveLoanPrincipalLedgerIdsAsync(_context);
                        var loanModIntIds = await LoanOpeningQueryHelper.ResolveLoanReceivableInterestLedgerIdsAsync(_context);
                        var loanModOirIds = await LoanOpeningQueryHelper.ResolveLoanOverdueInterestReserveLedgerIdsAsync(_context);
                        decimal loanModPrincipalGl = SumGlBySide(loanBranchLedgerObs, loanModPrinIds, "Dr");
                        decimal loanModInterestGl = SumGlBySide(loanBranchLedgerObs, loanModIntIds, "Dr");
                        decimal loanModOirGl = SumGlBySide(loanBranchLedgerObs, loanModOirIds, "Cr");

                        decimal sumLoanPrin = Math.Round(rows.Sum(r => r.principalBalance), 2);
                        decimal sumLoanInt = Math.Round(rows.Sum(r => r.interestBalance), 2);
                        decimal sumLoanOv = Math.Round(rows.Sum(r => r.overdueBalance), 2);
                        decimal sumLoanTotalInt = Math.Round(sumLoanInt + sumLoanOv, 2);

                        decimal? schemeLoanGl = null;
                        decimal? schemeLoanDiff = null;
                        bool isSchemeGlExclusive = false;
                        decimal? schemeLoanInterestGl = null;
                        decimal? schemeLoanInterestDiff = null;
                        bool isSchemeInterestGlExclusive = false;
                        if (schemeId.HasValue && schemeId.Value > 0 && !hasStatusFilter && string.IsNullOrEmpty(searchNorm))
                        {
                            var allRatesLiab = await _context.LoanRates.AsNoTracking()
                                .Select(r => new { r.LoanRateID, r.LoanLedgerID, r.ReceivableInterestLedgerID })
                                .ToListAsync();
                            var selRate = allRatesLiab.FirstOrDefault(r => r.LoanRateID == schemeId.Value);
                            if (selRate?.LoanLedgerID is int selLedgerId && selLedgerId > 0)
                            {
                                schemeLoanGl = SumGlBySide(loanBranchLedgerObs, new[] { selLedgerId }, "Dr");
                                var siblingRateIds = allRatesLiab
                                    .Where(r => r.LoanLedgerID == selLedgerId)
                                    .Select(r => r.LoanRateID)
                                    .ToHashSet();
                                bool otherRateHasAccounts = snapshots.Any(x => x.LoanRateID != schemeId.Value && siblingRateIds.Contains(x.LoanRateID));
                                isSchemeGlExclusive = !otherRateHasAccounts;
                                decimal targetSubTotal = isSchemeGlExclusive
                                    ? sumLoanPrin
                                    : Math.Round(snapshots.Where(x => siblingRateIds.Contains(x.LoanRateID)).Sum(x => x.OpeningPrincipalBalance), 2);
                                schemeLoanDiff = Math.Round(targetSubTotal - schemeLoanGl.Value, 2);
                            }

                            if (selRate?.ReceivableInterestLedgerID is int selIntLedgerId && selIntLedgerId > 0)
                            {
                                schemeLoanInterestGl = SumGlBySide(loanBranchLedgerObs, new[] { selIntLedgerId }, "Dr");
                                var siblingIntRateIds = allRatesLiab
                                    .Where(r => r.ReceivableInterestLedgerID == selIntLedgerId)
                                    .Select(r => r.LoanRateID)
                                    .ToHashSet();
                                bool otherIntRateHasAccounts = snapshots.Any(x => x.LoanRateID != schemeId.Value && siblingIntRateIds.Contains(x.LoanRateID));
                                isSchemeInterestGlExclusive = !otherIntRateHasAccounts;
                                decimal targetIntSubTotal = isSchemeInterestGlExclusive
                                    ? sumLoanTotalInt
                                    : Math.Round(snapshots.Where(x => siblingIntRateIds.Contains(x.LoanRateID)).Sum(x => x.OpeningInterestBalance + x.OpeningOverdueInterestBalance), 2);
                                schemeLoanInterestDiff = Math.Round(targetIntSubTotal - schemeLoanInterestGl.Value, 2);
                            }
                        }

                        return Ok(new
                        {
                            moduleKey = key,
                            titleMr = "कर्ज खाते आरंभिक शिल्लक अहवाल",
                            titleEn = "Loan Account Opening Balance Report",
                            branchName,
                            effectiveCutoffDate = effectiveCutoffDateStr,
                            isAsOfMode = useAsOfSnapshot,
                            financialYearCode,
                            filterLabel = "कर्ज योजना",
                            filterOptions,
                            totals = new
                            {
                                count = rows.Count,
                                sanctionedAmount = Math.Round(rows.Sum(r => r.sanctionedAmount), 2),
                                purePrincipalBalance = Math.Round(rows.Sum(r => r.purePrincipalBalance), 2),
                                capitalizedInterest = Math.Round(rows.Sum(r => r.capitalizedInterest), 2),
                                principalBalance = sumLoanPrin,
                                currentPrincipalBalance = Math.Round(rows.Sum(r => r.currentPrincipalBalance), 2),
                                interestBalance = sumLoanInt,
                                overdueBalance = sumLoanOv,
                                totalInterestAndOverdue = sumLoanTotalInt,
                                interestProvision = Math.Round(rows.Sum(r => r.interestProvision), 2),
                                totalOutstanding = Math.Round(rows.Sum(r => r.totalOutstanding), 2),
                                loanPrincipalGl = loanModPrincipalGl,
                                loanPrincipalDiff = Math.Round(sumLoanPrin - loanModPrincipalGl, 2),
                                loanInterestGl = (loanModIntIds.Count > 0 || Math.Abs(loanModInterestGl) > 0m) ? loanModInterestGl : (decimal?)null,
                                loanInterestDiff = (loanModIntIds.Count > 0 || Math.Abs(loanModInterestGl) > 0m)
                                    ? Math.Round(sumLoanTotalInt - loanModInterestGl, 2)
                                    : (decimal?)null,
                                loanOirGl = Math.Abs(loanModOirGl) > 0m ? loanModOirGl : (decimal?)null,
                                schemeLoanGl,
                                schemeLoanDiff,
                                isSchemeGlExclusive,
                                schemeLoanInterestGl,
                                schemeLoanInterestDiff,
                                isSchemeInterestGlExclusive
                            },
                            rows
                        });
                    }

                    case "share":
                    {
                        var allSnapshots = await ShareOpeningQueryHelper.GetSnapshotsAsync(
                            _context, effBranchId, effectiveCutoffDate, initialCutoffDate, useAsOfSnapshot);

                        var shareBranchLedgerObs = await LoadBranchLedgerObsLightAsync(
                            effBranchId, targetFy?.FinancialYearID, effectiveCutoffDate, useAsOfSnapshot);
                        var (shareModCapIds, regularCapIds, nominalCapIds) = await ShareOpeningQueryHelper.ResolveShareCapitalLedgerSplitAsync(_context);
                        var shareModDivIds = await ShareOpeningQueryHelper.ResolveDividendPayableLedgerIdsAsync(_context);
                        decimal shareModCapitalGl = SumGlBySide(shareBranchLedgerObs, shareModCapIds, "Cr");
                        decimal regularShareGl = SumGlBySide(shareBranchLedgerObs, regularCapIds, "Cr");
                        decimal nominalShareGl = SumGlBySide(shareBranchLedgerObs, nominalCapIds, "Cr");
                        decimal shareModDivGl = SumGlBySide(shareBranchLedgerObs, shareModDivIds, "Cr");

                        // Dynamic Membership Type filter options (Regular / Nominal / Associate / Other),
                        // ensuring Nominal (0) is also selectable whenever Nominal Share GL > 0!
                        var filterOptMap = allSnapshots
                            .GroupBy(s => s.MembershipTypeId)
                            .ToDictionary(g => g.Key, g => g.Count());
                        if (Math.Abs(nominalShareGl) > 0m && !filterOptMap.ContainsKey(2))
                        {
                            filterOptMap[2] = 0;
                        }
                        if (Math.Abs(regularShareGl) > 0m && !filterOptMap.ContainsKey(1) && filterOptMap.Count > 0)
                        {
                            filterOptMap[1] = 0;
                        }
                        var filterOptions = filterOptMap
                            .OrderBy(kvp => kvp.Key)
                            .Select(kvp => new
                            {
                                id = kvp.Key,
                                name = ShareOpeningQueryHelper.GetMembershipTypeFilterLabel(kvp.Key),
                                count = kvp.Value
                            })
                            .ToList();

                        IEnumerable<ShareOpeningSnapshot> filtered = allSnapshots;
                        if (schemeId.HasValue && schemeId.Value > 0)
                        {
                            filtered = filtered.Where(s => s.MembershipTypeId == schemeId.Value);
                        }
                        if (hasStatusFilter)
                        {
                            filtered = statusLower == "active"
                                ? filtered.Where(s => string.Equals(s.StatusAsOf, "Active", StringComparison.OrdinalIgnoreCase))
                                : filtered.Where(s => string.Equals(s.StatusAsOf, statusLower, StringComparison.OrdinalIgnoreCase)
                                                   || string.Equals(s.CurrentStatus, statusLower, StringComparison.OrdinalIgnoreCase));
                        }
                        if (!string.IsNullOrEmpty(searchNorm))
                        {
                            filtered = filtered.Where(s =>
                                (s.AccountNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (s.MemberCode ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (s.LegacyMemberNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (s.CifNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (s.CustomerName ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (s.CertificateNo ?? "").ToLowerInvariant().Contains(searchNorm));
                        }

                        var rows = filtered.Select((s, idx) => new
                        {
                            srNo = idx + 1,
                            id = s.ShareAccountId,
                            accountNo = s.AccountNo,
                            memberCode = s.MemberCode,
                            legacyMemberNo = s.LegacyMemberNo,
                            cifNo = s.CifNo,
                            customerName = s.CustomerName,
                            branchName = s.BranchName,
                            membershipType = s.MembershipType,
                            openingDate = s.OpeningDate.ToString("yyyy-MM-dd"),
                            asOfDate = s.AsOfDate.ToString("yyyy-MM-dd"),
                            certificateNo = s.CertificateNo,
                            shareRange = s.ShareRange,
                            shareCount = s.OpeningShareCount,
                            faceValue = s.FaceValue,
                            shareAmount = s.OpeningShareAmount,
                            currentShareCount = s.CurrentShareCount,
                            currentShareAmount = s.CurrentShareAmount,
                            dividendPayable = s.OpeningDividendPayable,
                            currentDividendPayable = s.CurrentDividendPayable,
                            status = s.StatusAsOf,
                            currentStatus = s.CurrentStatus,
                            exitDate = s.ExitDate.HasValue ? s.ExitDate.Value.ToString("yyyy-MM-dd") : "",
                            isDeletedMember = s.IsDeletedMember
                        }).ToList();

                        decimal sumShareAmt = Math.Round(rows.Sum(r => r.shareAmount), 2);
                        decimal sumShareDiv = Math.Round(rows.Sum(r => r.dividendPayable), 2);

                        decimal? schemeShareGl = null;
                        decimal? schemeShareDiff = null;
                        bool isSchemeGlExclusive = false;
                        if (schemeId.HasValue && schemeId.Value > 0 && !hasStatusFilter && string.IsNullOrEmpty(searchNorm))
                        {
                            if (schemeId.Value == 2 && nominalCapIds.Count > 0)
                            {
                                schemeShareGl = nominalShareGl;
                                isSchemeGlExclusive = true;
                                schemeShareDiff = Math.Round(sumShareAmt - schemeShareGl.Value, 2);
                            }
                            else if (schemeId.Value == 1 && regularCapIds.Count > 0)
                            {
                                schemeShareGl = regularShareGl;
                                isSchemeGlExclusive = true;
                                schemeShareDiff = Math.Round(sumShareAmt - schemeShareGl.Value, 2);
                            }
                        }

                        return Ok(new
                        {
                            moduleKey = key,
                            titleMr = "शेअर (भाग भांडवल) आरंभिक शिल्लक अहवाल",
                            titleEn = "Share Capital Opening Balance Report",
                            branchName,
                            effectiveCutoffDate = effectiveCutoffDateStr,
                            isAsOfMode = useAsOfSnapshot,
                            financialYearCode,
                            filterLabel = "सदस्यत्व प्रकार",
                            filterOptions,
                            totals = new
                            {
                                count = rows.Count,
                                shareCount = rows.Sum(r => r.shareCount),
                                shareAmount = sumShareAmt,
                                currentShareAmount = Math.Round(rows.Sum(r => r.currentShareAmount), 2),
                                dividendPayable = sumShareDiv,
                                shareCapitalGl = shareModCapitalGl,
                                shareCapitalDiff = Math.Round(sumShareAmt - shareModCapitalGl, 2),
                                regularShareGl,
                                nominalShareGl,
                                dividendPayableGl = (shareModDivIds.Count > 0 || Math.Abs(shareModDivGl) > 0m) ? shareModDivGl : (decimal?)null,
                                dividendPayableDiff = (shareModDivIds.Count > 0 || Math.Abs(shareModDivGl) > 0m)
                                    ? Math.Round(sumShareDiv - shareModDivGl, 2)
                                    : (decimal?)null,
                                schemeShareGl,
                                schemeShareDiff,
                                isSchemeGlExclusive
                            },
                            rows
                        });
                    }

                    case "investment":
                    {
                        var allInvSnapshots = await InvestmentOpeningQueryHelper.GetSnapshotsAsync(
                            _context, effBranchId, effectiveCutoffDate, initialCutoffDate, useAsOfSnapshot);

                        var filterOptions = allInvSnapshots
                            .GroupBy(i => new { Id = i.SchemeID, Name = i.SchemeName })
                            .Select(g => new { id = g.Key.Id, name = g.Key.Name ?? "गुंतवणूक योजना", count = g.Count() })
                            .OrderBy(x => x.name)
                            .ToList();

                        IEnumerable<InvestmentOpeningSnapshotRow> filtered = allInvSnapshots;
                        if (schemeId.HasValue && schemeId.Value > 0)
                            filtered = filtered.Where(i => i.SchemeID == schemeId.Value);

                        if (hasStatusFilter)
                        {
                            if (statusLower == "closed")
                            {
                                filtered = filtered.Where(i =>
                                    string.Equals(i.StatusAsOf, "Closed", StringComparison.OrdinalIgnoreCase) ||
                                    string.Equals(i.CurrentStatus, "Closed", StringComparison.OrdinalIgnoreCase) ||
                                    string.Equals(i.CurrentStatus, "Renewed", StringComparison.OrdinalIgnoreCase));
                            }
                            else if (statusLower == "active")
                            {
                                filtered = filtered.Where(i =>
                                    string.IsNullOrWhiteSpace(i.StatusAsOf) ||
                                    string.Equals(i.StatusAsOf, "Active", StringComparison.OrdinalIgnoreCase));
                            }
                            else
                            {
                                filtered = filtered.Where(i =>
                                    string.Equals(i.StatusAsOf, statusNorm, StringComparison.OrdinalIgnoreCase) ||
                                    string.Equals(i.CurrentStatus, statusNorm, StringComparison.OrdinalIgnoreCase));
                            }
                        }

                        if (!string.IsNullOrEmpty(searchNorm))
                        {
                            filtered = filtered.Where(i =>
                                (i.InvestmentNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (i.OldInvestmentNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (i.DepositReceiptNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (i.InstitutionName ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (i.SchemeName ?? "").ToLowerInvariant().Contains(searchNorm));
                        }

                        var rows = filtered.Select((i, idx) => new
                        {
                            srNo = idx + 1,
                            id = i.InvestmentAccountID,
                            investmentNo = i.InvestmentNo ?? "",
                            oldInvestmentNo = i.OldInvestmentNo ?? "",
                            institutionName = i.InstitutionName ?? "-",
                            schemeName = i.SchemeName ?? "-",
                            branchName = i.BranchName ?? "मुख्य शाखा",
                            investmentDate = i.InvestmentDate.ToString("yyyy-MM-dd"),
                            maturityDate = i.MaturityDate.ToString("yyyy-MM-dd"),
                            interestRate = i.InterestRate,
                            principalAmount = i.PrincipalAmount,
                            bookValue = i.BookValue,
                            accruedInterest = i.AccruedInterest,
                            maturityAmount = i.MaturityAmount,
                            status = i.StatusAsOf,
                            currentStatus = i.CurrentStatus
                        }).ToList();

                        var invBranchLedgerObs = await LoadBranchLedgerObsLightAsync(
                            effBranchId, targetFy?.FinancialYearID, effectiveCutoffDate, useAsOfSnapshot);
                        var invModAssetIds = await InvestmentOpeningQueryHelper.ResolveInvestmentAssetLedgerIdsAsync(_context);
                        var invModIntIds = await InvestmentOpeningQueryHelper.ResolveInvestmentReceivableLedgerIdsAsync(_context);
                        decimal invModGl = SumGlBySide(invBranchLedgerObs, invModAssetIds, "Dr");
                        decimal invModIntGl = SumGlBySide(invBranchLedgerObs, invModIntIds, "Dr");

                        decimal sumInvPrin = Math.Round(rows.Sum(r => r.principalAmount), 2);
                        decimal sumInvBook = Math.Round(rows.Sum(r => r.bookValue), 2);
                        decimal sumInvAccr = Math.Round(rows.Sum(r => r.accruedInterest), 2);

                        decimal? schemeInvestmentGl = null;
                        decimal? schemeInvestmentDiff = null;
                        bool isSchemeGlExclusive = false;
                        if (schemeId.HasValue && schemeId.Value > 0)
                        {
                            var allInvSchemesMeta = await _context.InvestmentSchemes.AsNoTracking()
                                .Select(s => new { s.SchemeID, s.InvestmentAssetLedgerID })
                                .ToListAsync();
                            var selInvScheme = allInvSchemesMeta.FirstOrDefault(s => s.SchemeID == schemeId.Value);
                            if (selInvScheme?.InvestmentAssetLedgerID is int selAssetLedgerId && selAssetLedgerId > 0)
                            {
                                schemeInvestmentGl = SumGlBySide(invBranchLedgerObs, new[] { selAssetLedgerId }, "Dr");
                                var siblingInvSchemeIds = allInvSchemesMeta
                                    .Where(s => s.InvestmentAssetLedgerID == selAssetLedgerId)
                                    .Select(s => s.SchemeID)
                                    .ToHashSet();
                                bool otherSchemeHasInv = allInvSnapshots.Any(x => x.SchemeID != schemeId.Value && siblingInvSchemeIds.Contains(x.SchemeID));
                                isSchemeGlExclusive = !otherSchemeHasInv;
                                decimal targetSubTotal = isSchemeGlExclusive
                                    ? sumInvPrin
                                    : Math.Round(allInvSnapshots.Where(x => siblingInvSchemeIds.Contains(x.SchemeID)).Sum(x => x.PrincipalAmount), 2);
                                schemeInvestmentDiff = Math.Round(targetSubTotal - schemeInvestmentGl.Value, 2);
                            }
                        }

                        return Ok(new
                        {
                            moduleKey = key,
                            titleMr = "गुंतवणूक आरंभिक शिल्लक अहवाल",
                            titleEn = "Investment Opening Balance Report",
                            branchName,
                            effectiveCutoffDate = effectiveCutoffDateStr,
                            isAsOfMode = useAsOfSnapshot,
                            financialYearCode,
                            filterLabel = "गुंतवणूक योजना",
                            filterOptions,
                            totals = new
                            {
                                count = rows.Count,
                                principalAmount = sumInvPrin,
                                bookValue = sumInvBook,
                                accruedInterest = sumInvAccr,
                                maturityAmount = Math.Round(rows.Sum(r => r.maturityAmount), 2),
                                investmentGl = invModGl,
                                investmentDiff = Math.Round(sumInvPrin - invModGl, 2),
                                interestGl = (invModIntIds.Count > 0 || Math.Abs(invModIntGl) > 0m) ? invModIntGl : (decimal?)null,
                                interestDiff = (invModIntIds.Count > 0 || Math.Abs(invModIntGl) > 0m)
                                    ? Math.Round(sumInvAccr - invModIntGl, 2)
                                    : (decimal?)null,
                                schemeInvestmentGl,
                                schemeInvestmentDiff,
                                isSchemeGlExclusive
                            },
                            rows
                        });
                    }

                    case "deadstock":
                    {
                        var allAssetSnapshots = await DeadstockLedgerHelper.GetSnapshotsAsync(
                            _context, effBranchId, effectiveCutoffDate, initialCutoffDate, useAsOfSnapshot);

                        var filterOptions = allAssetSnapshots
                            .GroupBy(a => new { Id = a.CategoryID, Name = a.CategoryName })
                            .Select(g => new { id = g.Key.Id, name = g.Key.Name ?? "वर्गवारी", count = g.Count() })
                            .OrderBy(x => x.name)
                            .ToList();

                        IEnumerable<DeadstockOpeningSnapshotRow> filtered = allAssetSnapshots;
                        if (schemeId.HasValue && schemeId.Value > 0)
                            filtered = filtered.Where(a => a.CategoryID == schemeId.Value);

                        if (hasStatusFilter)
                        {
                            if (statusLower == "closed")
                            {
                                filtered = filtered.Where(a =>
                                    string.Equals(a.StatusAsOf, "Disposed", StringComparison.OrdinalIgnoreCase) ||
                                    string.Equals(a.CurrentStatus, "Disposed", StringComparison.OrdinalIgnoreCase) ||
                                    string.Equals(a.StatusAsOf, "Closed", StringComparison.OrdinalIgnoreCase));
                            }
                            else if (statusLower == "active")
                            {
                                filtered = filtered.Where(a =>
                                    string.IsNullOrWhiteSpace(a.StatusAsOf) ||
                                    string.Equals(a.StatusAsOf, "Active", StringComparison.OrdinalIgnoreCase));
                            }
                            else
                            {
                                filtered = filtered.Where(a =>
                                    string.Equals(a.StatusAsOf, statusNorm, StringComparison.OrdinalIgnoreCase) ||
                                    string.Equals(a.CurrentStatus, statusNorm, StringComparison.OrdinalIgnoreCase));
                            }
                        }

                        if (!string.IsNullOrEmpty(searchNorm))
                        {
                            filtered = filtered.Where(a =>
                                (a.AssetCode ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (a.AssetName ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (a.CategoryName ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (a.Location ?? "").ToLowerInvariant().Contains(searchNorm));
                        }

                        var rows = filtered.Select((a, idx) => new
                        {
                            srNo = idx + 1,
                            id = a.AssetID,
                            assetCode = a.AssetCode,
                            assetName = a.AssetName,
                            categoryName = a.CategoryName ?? "-",
                            quantity = a.Quantity > 0 ? a.Quantity : 1,
                            branchName = a.BranchName ?? "मुख्य शाखा",
                            purchaseDate = a.PurchaseDate.ToString("yyyy-MM-dd"),
                            originalCost = a.OriginalCost,
                            accumulatedDepreciation = a.OpeningDepreciation,
                            openingBookValue = a.OpeningBookValue,
                            currentBookValue = a.OpeningBookValue,
                            liveBookValue = a.CurrentBookValue,
                            location = a.Location ?? "-",
                            custodian = a.Custodian ?? "-",
                            status = a.StatusAsOf,
                            currentStatus = a.CurrentStatus,
                            exitDate = a.ExitDate.HasValue ? a.ExitDate.Value.ToString("yyyy-MM-dd") : ""
                        }).ToList();

                        var dsBranchLedgerObs = await LoadBranchLedgerObsLightAsync(
                            effBranchId, targetFy?.FinancialYearID, effectiveCutoffDate, useAsOfSnapshot);
                        var dsModLedgerIds = await DeadstockLedgerHelper.ResolveAllDeadstockAssetLedgerIdsAsync(_context);
                        decimal dsModGl = SumGlBySide(dsBranchLedgerObs, dsModLedgerIds, "Dr");
                        decimal sumDsWdv = Math.Round(rows.Sum(r => r.openingBookValue), 2);

                        var dsIdSet = dsModLedgerIds.ToHashSet();
                        var glLedgerBreakdown = dsBranchLedgerObs
                            .Where(b => dsIdSet.Contains(b.LedgerID))
                            .GroupBy(b => new { b.LedgerID, Name = b.LedgerName ?? $"Ledger #{b.LedgerID}" })
                            .Select(g =>
                            {
                                decimal dr = g.Where(x => string.Equals(x.OpeningBalanceType, "Dr", StringComparison.OrdinalIgnoreCase)).Sum(x => x.OpeningBalance);
                                decimal cr = g.Where(x => string.Equals(x.OpeningBalanceType, "Cr", StringComparison.OrdinalIgnoreCase)).Sum(x => x.OpeningBalance);
                                return new { ledgerId = g.Key.LedgerID, ledgerName = g.Key.Name, amount = Math.Round(dr - cr, 2) };
                            })
                            .Where(x => Math.Abs(x.amount) >= 0.01m)
                            .OrderBy(x => x.ledgerId)
                            .ToList();

                        decimal? schemeDeadstockGl = null;
                        decimal? schemeDeadstockDiff = null;
                        bool isSchemeGlExclusive = false;
                        if (schemeId.HasValue && schemeId.Value > 0 && !hasStatusFilter && string.IsNullOrEmpty(searchNorm))
                        {
                            var allCategories = await _context.AssetCategories.AsNoTracking().ToListAsync();
                            var selCat = allCategories.FirstOrDefault(c => c.CategoryID == schemeId.Value);
                            if (selCat != null)
                            {
                                int selCatLedgerId = await DeadstockLedgerHelper.ResolveLedgerIdForCategoryAsync(_context, selCat);
                                if (selCatLedgerId > 0)
                                {
                                    schemeDeadstockGl = SumGlBySide(dsBranchLedgerObs, new[] { selCatLedgerId }, "Dr");
                                    var siblingCatIds = new HashSet<int> { selCat.CategoryID };
                                    foreach (var otherCat in allCategories.Where(c => c.CategoryID != selCat.CategoryID))
                                    {
                                        int otherLedgerId = await DeadstockLedgerHelper.ResolveLedgerIdForCategoryAsync(_context, otherCat);
                                        if (otherLedgerId == selCatLedgerId) siblingCatIds.Add(otherCat.CategoryID);
                                    }
                                    bool otherCatHasAssets = allAssetSnapshots.Any(x => x.CategoryID != schemeId.Value && siblingCatIds.Contains(x.CategoryID));
                                    isSchemeGlExclusive = !otherCatHasAssets;
                                    decimal targetSubTotal = isSchemeGlExclusive
                                        ? sumDsWdv
                                        : Math.Round(allAssetSnapshots.Where(x => siblingCatIds.Contains(x.CategoryID)).Sum(x => x.OpeningBookValue), 2);
                                    schemeDeadstockDiff = Math.Round(targetSubTotal - schemeDeadstockGl.Value, 2);
                                }
                            }
                        }

                        return Ok(new
                        {
                            moduleKey = key,
                            titleMr = "डेडस्टॉक व मालमत्ता आरंभिक शिल्लक अहवाल",
                            titleEn = "Deadstock & Fixed Assets Opening Balance Report",
                            branchName,
                            effectiveCutoffDate = effectiveCutoffDateStr,
                            isAsOfMode = useAsOfSnapshot,
                            financialYearCode,
                            filterLabel = "मालमत्ता वर्गवारी",
                            filterOptions,
                            totals = new
                            {
                                count = rows.Count,
                                totalQuantity = rows.Sum(r => r.quantity),
                                originalCost = Math.Round(rows.Sum(r => r.originalCost), 2),
                                accumulatedDepreciation = Math.Round(rows.Sum(r => r.accumulatedDepreciation), 2),
                                openingBookValue = sumDsWdv,
                                currentBookValue = sumDsWdv,
                                liveBookValue = Math.Round(rows.Sum(r => r.liveBookValue), 2),
                                deadstockGl = dsModGl,
                                deadstockDiff = Math.Round(sumDsWdv - dsModGl, 2),
                                glLedgerBreakdown,
                                schemeDeadstockGl,
                                schemeDeadstockDiff,
                                isSchemeGlExclusive
                            },
                            rows
                        });
                    }

                    case "cash":
                    case "bank":
                    case "branch-ledger":
                    {
                        int fyId = targetFy?.FinancialYearID ?? 0;
                        var ledgerGroups = await _context.AccountGroups.AsNoTracking().ToListAsync();
                        var ledgerGroupById = ledgerGroups.ToDictionary(g => g.GroupID, g => g);
                        CashAndBankLedgerScope? cashBankScope = (key == "cash" || key == "bank")
                            ? await BankLedgerHelper.ResolveCashAndBankScopeAsync(_context)
                            : null;

                        List<(int RowId, int LedgerID, string? LedgerName, string? AccountType, int GroupID, string? GroupName, string? NatureOfGroup, string RootNature, string BranchName, string YearCode, decimal OpeningBalance, string OpeningBalanceType, string? Remarks, bool IsAutoSynced)> allObs;

                        if (useAsOfSnapshot)
                        {
                            var asOfLight = await LoadBranchLedgerObsLightAsync(
                                effBranchId,
                                fyId > 0 ? fyId : null,
                                effectiveCutoffDate,
                                useAsOfSnapshot: true);

                            string asOfBranchLabel = effBranchId.HasValue ? branchName : "सर्व शाखा (एकत्रित)";
                            string asOfYearLabel = string.IsNullOrWhiteSpace(financialYearCode) ? "-" : financialYearCode;
                            string asOfRemark = $"दि. {effectiveCutoffDate:dd/MM/yyyy} अखेर निव्वळ शिल्लक (As-Of GL)";

                            allObs = asOfLight
                                .Where(b => b.OpeningBalance > 0)
                                .Select(b =>
                                {
                                    string resolvedBranchLabel = asOfBranchLabel;
                                    if (!effBranchId.HasValue
                                        && cashBankScope != null
                                        && cashBankScope.DedicatedCashLedgerBranchNames.TryGetValue(b.LedgerID, out var dedicatedBrName)
                                        && !string.IsNullOrWhiteSpace(dedicatedBrName))
                                    {
                                        resolvedBranchLabel = dedicatedBrName;
                                    }

                                    return (
                                        RowId: b.LedgerID,
                                        b.LedgerID,
                                        b.LedgerName,
                                        b.AccountType,
                                        b.GroupID,
                                        b.GroupName,
                                        b.NatureOfGroup,
                                        RootNature: b.RootNature ?? ResolveLedgerRootNature(b.GroupID, ledgerGroupById),
                                        BranchName: resolvedBranchLabel,
                                        YearCode: asOfYearLabel,
                                        b.OpeningBalance,
                                        b.OpeningBalanceType,
                                        Remarks: b.LedgerID < 0
                                            ? $"दि. {effectiveCutoffDate:dd/MM/yyyy} अखेर नफा-तोटा समायोजन"
                                            : (string?)asOfRemark,
                                        b.IsAutoSynced
                                    );
                                })
                                .ToList();
                        }
                        else
                        {
                            var q = _context.BranchLedgerOpeningBalances.AsNoTracking()
                                .Where(b => b.OpeningBalance > 0);
                            if (effBranchId.HasValue) q = q.Where(b => b.BranchID == effBranchId.Value);
                            if (fyId > 0) q = q.Where(b => b.FinancialYearID == fyId);

                            var dbObs = await q
                                .Select(b => new
                                {
                                    b.BranchLedgerOpeningBalanceID,
                                    b.LedgerID,
                                    LedgerName = b.Ledger != null ? b.Ledger.LedgerName : null,
                                    AccountType = b.Ledger != null ? b.Ledger.AccountType : null,
                                    GroupID = b.Ledger != null ? b.Ledger.GroupID : 0,
                                    GroupName = b.Ledger != null && b.Ledger.AccountGroup != null ? b.Ledger.AccountGroup.GroupName : null,
                                    NatureOfGroup = b.Ledger != null && b.Ledger.AccountGroup != null ? b.Ledger.AccountGroup.NatureOfGroup : null,
                                    BranchName = b.Branch != null ? b.Branch.BranchName : "मुख्य शाखा",
                                    YearCode = b.FinancialYear != null ? b.FinancialYear.YearCode : "-",
                                    b.OpeningBalance,
                                    b.OpeningBalanceType,
                                    b.Remarks
                                })
                                .ToListAsync();

                            allObs = dbObs.Select(b => (
                                RowId: b.BranchLedgerOpeningBalanceID,
                                b.LedgerID,
                                b.LedgerName,
                                b.AccountType,
                                b.GroupID,
                                b.GroupName,
                                b.NatureOfGroup,
                                RootNature: ResolveLedgerRootNature(b.GroupID, ledgerGroupById),
                                BranchName: b.BranchName ?? "मुख्य शाखा",
                                YearCode: b.YearCode ?? "-",
                                b.OpeningBalance,
                                OpeningBalanceType: b.OpeningBalanceType ?? "Dr",
                                b.Remarks,
                                IsAutoSynced: BranchLedgerBalanceHelper.IsAutoSyncRemark(b.Remarks)
                            )).ToList();
                        }

                        var scoped = allObs.AsEnumerable();
                        if (key == "cash" && cashBankScope != null)
                            scoped = scoped.Where(b => cashBankScope.CashLedgerIds.Contains(b.LedgerID));
                        else if (key == "bank" && cashBankScope != null)
                            scoped = scoped.Where(b => cashBankScope.BankLedgerIds.Contains(b.LedgerID));

                        var scopedList = scoped
                            .OrderBy(b => b.GroupName ?? "")
                            .ThenBy(b => b.LedgerName ?? "")
                            .ThenBy(b => b.BranchName ?? "")
                            .ToList();

                        int totalAutoSyncCount = scopedList.Count(b => b.IsAutoSynced);
                        int totalManualCount = scopedList.Count(b => !b.IsAutoSynced && b.LedgerID > 0);
                        int totalContraCount = scopedList.Count(b =>
                        {
                            bool isRowDr = string.Equals(b.OpeningBalanceType, "Dr", StringComparison.OrdinalIgnoreCase);
                            return (string.Equals(b.RootNature, "Assets", StringComparison.OrdinalIgnoreCase) && !isRowDr)
                                || (string.Equals(b.RootNature, "Liabilities", StringComparison.OrdinalIgnoreCase) && isRowDr);
                        });
                        int totalExcludedCount = scopedList.Count(b =>
                            !string.Equals(b.RootNature, "Assets", StringComparison.OrdinalIgnoreCase) &&
                            !string.Equals(b.RootNature, "Liabilities", StringComparison.OrdinalIgnoreCase));

                        var filterOptions = scopedList
                            .Where(b => b.GroupID > 0 && !string.IsNullOrWhiteSpace(b.GroupName))
                            .GroupBy(b => new { Id = b.GroupID, Name = b.GroupName! })
                            .Select(g => new { id = g.Key.Id, name = g.Key.Name, count = g.Count() })
                            .OrderBy(x => x.name)
                            .ToList();

                        var filtered = scopedList.AsEnumerable();
                        if (schemeId.HasValue && schemeId.Value > 0)
                            filtered = filtered.Where(b => b.GroupID == schemeId.Value);
                        if (ledgerId.HasValue && ledgerId.Value > 0)
                            filtered = filtered.Where(b => b.LedgerID == ledgerId.Value);
                        if (hasStatusFilter)
                        {
                            if (statusLower == "dr")
                            {
                                filtered = filtered.Where(b => string.Equals(b.OpeningBalanceType, "Dr", StringComparison.OrdinalIgnoreCase));
                            }
                            else if (statusLower == "cr")
                            {
                                filtered = filtered.Where(b => !string.Equals(b.OpeningBalanceType, "Dr", StringComparison.OrdinalIgnoreCase));
                            }
                            else if (statusLower == "contra")
                            {
                                filtered = filtered.Where(b =>
                                {
                                    bool isRowDr = string.Equals(b.OpeningBalanceType, "Dr", StringComparison.OrdinalIgnoreCase);
                                    bool rowContra = (string.Equals(b.RootNature, "Assets", StringComparison.OrdinalIgnoreCase) && !isRowDr)
                                        || (string.Equals(b.RootNature, "Liabilities", StringComparison.OrdinalIgnoreCase) && isRowDr);
                                    bool rowExcluded = !string.Equals(b.RootNature, "Assets", StringComparison.OrdinalIgnoreCase)
                                        && !string.Equals(b.RootNature, "Liabilities", StringComparison.OrdinalIgnoreCase);
                                    return rowContra || rowExcluded;
                                });
                            }
                            else if (key == "branch-ledger")
                            {
                                if (statusLower == "manual")
                                {
                                    filtered = filtered.Where(b => !b.IsAutoSynced && b.LedgerID > 0);
                                }
                                else if (statusLower == "autosync" || statusLower == "sync")
                                {
                                    filtered = filtered.Where(b => b.IsAutoSynced);
                                }
                            }
                        }
                        if (!string.IsNullOrEmpty(searchNorm))
                        {
                            filtered = filtered.Where(b =>
                                (b.LedgerName ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (b.GroupName ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (b.BranchName ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (b.Remarks ?? "").ToLowerInvariant().Contains(searchNorm));
                        }

                        var rows = filtered.Select((b, idx) =>
                        {
                            bool isDr = string.Equals(b.OpeningBalanceType, "Dr", StringComparison.OrdinalIgnoreCase);
                            bool isContra = (string.Equals(b.RootNature, "Assets", StringComparison.OrdinalIgnoreCase) && !isDr)
                                || (string.Equals(b.RootNature, "Liabilities", StringComparison.OrdinalIgnoreCase) && isDr);
                            bool isExcludedIncomeExpense = !string.Equals(b.RootNature, "Assets", StringComparison.OrdinalIgnoreCase)
                                && !string.Equals(b.RootNature, "Liabilities", StringComparison.OrdinalIgnoreCase);
                            string entrySource = b.LedgerID < 0
                                ? "AsOfPnl"
                                : (b.IsAutoSynced ? "AutoSync" : "Manual");
                            return new
                            {
                                srNo = idx + 1,
                                id = b.RowId,
                                ledgerId = b.LedgerID,
                                ledgerName = b.LedgerName ?? $"Ledger #{b.LedgerID}",
                                groupName = b.GroupName ?? "-",
                                nature = b.NatureOfGroup ?? "-",
                                rootNature = b.RootNature,
                                accountType = b.AccountType ?? "-",
                                branchName = b.BranchName ?? "मुख्य शाखा",
                                yearCode = b.YearCode ?? "-",
                                balanceType = b.OpeningBalanceType,
                                debitAmount = isDr ? b.OpeningBalance : 0m,
                                creditAmount = !isDr ? b.OpeningBalance : 0m,
                                remarks = b.Remarks ?? "",
                                isAutoSynced = b.IsAutoSynced,
                                isContra,
                                isExcludedIncomeExpense,
                                entrySource
                            };
                        }).ToList();

                        decimal sumDr = Math.Round(rows.Sum(r => r.debitAmount), 2);
                        decimal sumCr = Math.Round(rows.Sum(r => r.creditAmount), 2);
                        decimal netSignedDr = Math.Round(sumDr - sumCr, 2);

                        string tMr = key == "cash"
                            ? "रोख आरंभिक शिल्लक अहवाल"
                            : key == "bank"
                                ? "बँक आरंभिक शिल्लक अहवाल"
                                : "शाखानिहाय व इतर जी.एल. लेजर आरंभिक शिल्लक अहवाल";
                        string tEn = key == "cash"
                            ? "Cash Opening Balance Report"
                            : key == "bank"
                                ? "Bank Opening Balance Report"
                                : "Branch & General Ledger Opening Balance Report";

                        return Ok(new
                        {
                            moduleKey = key,
                            titleMr = tMr,
                            titleEn = tEn,
                            branchName,
                            effectiveCutoffDate = effectiveCutoffDateStr,
                            isAsOfMode = useAsOfSnapshot,
                            financialYearCode,
                            filterLabel = "खाते गट (Account Group)",
                            filterOptions,
                            totals = new
                            {
                                count = rows.Count,
                                drLedgerCount = rows.Count(r => r.debitAmount > 0m),
                                crLedgerCount = rows.Count(r => r.creditAmount > 0m),
                                totalDebit = sumDr,
                                totalCredit = sumCr,
                                difference = netSignedDr,
                                netBalance = Math.Abs(netSignedDr),
                                netBalanceType = netSignedDr < -0.005m ? "Cr" : "Dr",
                                isBalanced = Math.Abs(netSignedDr) <= 0.50m,
                                autoSyncCount = totalAutoSyncCount,
                                manualCount = totalManualCount,
                                contraCount = totalContraCount,
                                excludedCount = totalExcludedCount
                            },
                            rows
                        });
                    }

                    case "customer":
                    {
                        bool includeAutoSynced = hasStatusFilter &&
                            (statusLower == "include_synced" || statusLower == "all_sources" || statusLower == "synced");

                        int? initialFyId = allFys.FirstOrDefault()?.FinancialYearID ?? targetFy?.FinancialYearID;

                        // Load full scope for filterOptions (before ledger filter)
                        var baseCustSnapshot = await CustomerOpeningQueryHelper.GetReconciledSnapshotAsync(
                            _context,
                            effBranchId,
                            initialFyId,
                            includeAutoSyncedModules: includeAutoSynced,
                            filterLedgerId: null);

                        var filterOptions = baseCustSnapshot.Rows
                            .GroupBy(c => new { Id = c.LedgerID, Name = c.LedgerName })
                            .Select(g => new { id = g.Key.Id, name = g.Key.Name, count = g.Count() })
                            .OrderBy(x => x.name)
                            .ToList();

                        int? selectedCustLedgerId = (schemeId.HasValue && schemeId.Value > 0)
                            ? schemeId.Value
                            : ((ledgerId.HasValue && ledgerId.Value > 0) ? ledgerId.Value : null);

                        var activeCustSnapshot = selectedCustLedgerId.HasValue
                            ? await CustomerOpeningQueryHelper.GetReconciledSnapshotAsync(
                                _context,
                                effBranchId,
                                initialFyId,
                                includeAutoSyncedModules: includeAutoSynced,
                                filterLedgerId: selectedCustLedgerId.Value)
                            : baseCustSnapshot;

                        var mismatchedLedgerIds = activeCustSnapshot.LedgerBreakdown
                            .Where(b => !b.IsMatched)
                            .Select(b => b.LedgerID)
                            .ToHashSet();

                        var filtered = activeCustSnapshot.Rows.AsEnumerable();
                        if (hasStatusFilter && !includeAutoSynced)
                        {
                            if (statusLower == "dr")
                            {
                                filtered = filtered.Where(c => c.DebitAmount > 0m);
                            }
                            else if (statusLower == "cr")
                            {
                                filtered = filtered.Where(c => c.CreditAmount > 0m);
                            }
                            else if (statusLower == "mismatch")
                            {
                                filtered = filtered.Where(c => mismatchedLedgerIds.Contains(c.LedgerID));
                            }
                        }

                        if (!string.IsNullOrEmpty(searchNorm))
                        {
                            filtered = filtered.Where(c =>
                                c.CifNo.ToLowerInvariant().Contains(searchNorm) ||
                                c.LegacyCustomerNo.ToLowerInvariant().Contains(searchNorm) ||
                                c.CustomerName.ToLowerInvariant().Contains(searchNorm) ||
                                c.LedgerName.ToLowerInvariant().Contains(searchNorm) ||
                                c.GroupName.ToLowerInvariant().Contains(searchNorm) ||
                                c.BranchName.ToLowerInvariant().Contains(searchNorm) ||
                                c.SourceModule.ToLowerInvariant().Contains(searchNorm));
                        }

                        var rows = filtered.Select((c, idx) => new
                        {
                            srNo = idx + 1,
                            id = c.CustomerOpeningBalanceID,
                            ledgerId = c.LedgerID,
                            cifNo = c.CifNo,
                            legacyCustomerNo = c.LegacyCustomerNo,
                            customerName = c.CustomerName,
                            branchName = c.BranchName,
                            ledgerName = c.LedgerName,
                            groupName = c.GroupName,
                            sourceModule = c.SourceModule,
                            isStandaloneSource = c.IsStandaloneSource,
                            balanceType = c.BalanceType,
                            debitAmount = c.DebitAmount,
                            creditAmount = c.CreditAmount,
                            isLedgerMatched = !mismatchedLedgerIds.Contains(c.LedgerID),
                            createdOn = c.CreatedOn.ToString("yyyy-MM-dd")
                        }).ToList();

                        decimal sumDr = Math.Round(rows.Sum(r => r.debitAmount), 2, MidpointRounding.AwayFromZero);
                        decimal sumCr = Math.Round(rows.Sum(r => r.creditAmount), 2, MidpointRounding.AwayFromZero);
                        decimal subNetCr = Math.Round(sumCr - sumDr, 2, MidpointRounding.AwayFromZero);

                        var visibleBreakdowns = (hasStatusFilter && statusLower == "mismatch")
                            ? activeCustSnapshot.LedgerBreakdown.Where(b => !b.IsMatched).ToList()
                            : activeCustSnapshot.LedgerBreakdown;

                        decimal effectiveGlNetCr = Math.Round(
                            visibleBreakdowns.Sum(b =>
                            {
                                decimal glSignedCr = b.GlOpeningType == "Cr" ? b.GlOpeningAmount : -b.GlOpeningAmount;
                                return glSignedCr - b.OtherSyncedNetCr;
                            }),
                            2, MidpointRounding.AwayFromZero);
                        decimal customerGlAbs = Math.Abs(effectiveGlNetCr);
                        string customerGlType = effectiveGlNetCr >= 0m ? "Cr" : "Dr";
                        decimal rawCustomerGlDiff = Math.Round(subNetCr - effectiveGlNetCr, 2, MidpointRounding.AwayFromZero);

                        int visibleUnmatchedCount = visibleBreakdowns.Count(b => !b.IsMatched);
                        decimal visibleAbsDiscrepancy = Math.Round(
                            visibleBreakdowns.Where(b => !b.IsMatched).Sum(b => Math.Abs(b.DifferenceSigned)),
                            2, MidpointRounding.AwayFromZero);

                        // Prevent opposite-direction errors across two ledgers from cancelling out to 0.00!
                        decimal customerGlDiff = (Math.Abs(rawCustomerGlDiff) <= 0.50m && visibleUnmatchedCount > 0)
                            ? visibleAbsDiscrepancy
                            : rawCustomerGlDiff;

                        var ledgerBreakdownDto = visibleBreakdowns.Select(b => new
                        {
                            ledgerId = b.LedgerID,
                            ledgerName = b.LedgerName,
                            groupName = b.GroupName,
                            rootNature = b.RootNature,
                            accountCount = b.AccountCount,
                            totalDebit = b.TotalDebit,
                            totalCredit = b.TotalCredit,
                            subLedgerNetAmount = b.SubLedgerNetAmount,
                            subLedgerNetType = b.SubLedgerNetType,
                            glOpeningAmount = b.GlOpeningAmount,
                            glOpeningType = b.GlOpeningType,
                            otherSyncedNetCr = b.OtherSyncedNetCr,
                            isSharedWithModule = b.IsSharedWithModule,
                            difference = b.DifferenceSigned,
                            isMatched = b.IsMatched
                        }).ToList();

                        return Ok(new
                        {
                            moduleKey = key,
                            titleMr = includeAutoSynced
                                ? "खातेदारनिहाय आरंभिक शिल्लक अहवाल (सर्व स्रोत — Saving/FD/RD सह)"
                                : "खातेदारनिहाय आरंभिक शिल्लक अहवाल (स्वतंत्र खातेदार ओपनिंग)",
                            titleEn = "Customer-wise Opening Balance Report",
                            branchName,
                            effectiveCutoffDate = initialCutoffDate.ToString("yyyy-MM-dd"),
                            isAsOfMode = false,
                            isHistoricalBaselineOnly = useAsOfSnapshot,
                            requestedCutoffDate = effectiveCutoffDateStr,
                            financialYearCode,
                            filterLabel = "जी.एल. लेजर",
                            filterOptions,
                            totals = new
                            {
                                count = rows.Count,
                                standaloneCount = baseCustSnapshot.StandaloneCount,
                                autoSyncedCount = baseCustSnapshot.AutoSyncedCount,
                                isIncludeSyncedMode = includeAutoSynced,
                                totalDebit = sumDr,
                                totalCredit = sumCr,
                                netBalance = Math.Abs(subNetCr),
                                netBalanceType = subNetCr >= 0m ? "Cr" : "Dr",
                                customerGl = customerGlAbs,
                                customerGlType,
                                customerGlDiff,
                                unmatchedLedgerCount = visibleUnmatchedCount,
                                totalAbsoluteDiscrepancy = visibleAbsDiscrepancy,
                                ledgerBreakdown = ledgerBreakdownDto
                            },
                            rows
                        });
                    }

                    default:
                        return BadRequest(new { message = $"अवैध मॉड्यूल की '{moduleKey}'." });
                }
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "मॉड्यूल आरंभिक शिल्लक अहवाल लोड करताना त्रुटी आली.", error = ex.Message });
            }
        }
    }
}
