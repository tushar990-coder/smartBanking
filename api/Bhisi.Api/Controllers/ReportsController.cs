using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.DependencyInjection;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Microsoft.AspNetCore.Authorization;
using Bhisi.Api.Helpers;

namespace Bhisi.Api.Controllers
{
    [Route("api/[controller]")]
    [ApiController]
    [Authorize]
    [EnforceBranchScope]
    public class ReportsController : ControllerBase
    {
        private readonly AppDbContext _context;
        private readonly IMemoryCache _cache;

        public ReportsController(AppDbContext context, IMemoryCache cache)
        {
            _context = context;
            _cache = cache;
        }

        // GET: api/Reports/system-health
        [HttpGet("system-health")]
        public async Task<IActionResult> GetSystemHealth([FromQuery] int branchId = 1)
        {
            try
            {
                // 1. Check DB Connectivity
                bool canConnect = await _context.Database.CanConnectAsync();

                // 2. Active Financial Year
                var activeFy = await Helpers.FinancialYearResolverHelper.ResolveActiveFinancialYearAsync(_context, null, null, User);

                // 3. Pending / Unposted Vouchers
                var pendingVouchersCount = await _context.Vouchers.CountAsync(v => v.Status == "Pending");

                // 4. Check Unbalanced Vouchers (Debit != Credit)
                var unbalancedVouchersCount = await _context.Vouchers
                    .Include(v => v.VoucherDetails)
                    .Where(v => v.VoucherDetails.Where(d => d.DrCr == "Dr").Sum(d => d.Amount) != v.VoucherDetails.Where(d => d.DrCr == "Cr").Sum(d => d.Amount))
                    .CountAsync();

                // 5. Day End Status for today
                var today = DateTime.Today;
                var eodStatus = await _context.BranchDayEndStatuses
                    .FirstOrDefaultAsync(b => b.BranchID == branchId && b.BusinessDate == today);

                var isEodClosed = eodStatus?.IsDayClosed ?? false;

                // 6. Basic Totals
                var totalMembers = await _context.Members.CountAsync();
                var activeLoans = await _context.LoanAccounts.CountAsync(l => l.Status == "Active");

                return Ok(new
                {
                    status = canConnect && unbalancedVouchersCount == 0 ? "Healthy" : "Warning",
                    databaseConnected = canConnect,
                    activeFinancialYear = activeFy?.YearCode ?? "Not Configured",
                    pendingVouchers = pendingVouchersCount,
                    unbalancedVouchers = unbalancedVouchersCount,
                    isEodClosed = isEodClosed,
                    totalMembers = totalMembers,
                    activeLoans = activeLoans,
                    checkedAt = DateTime.Now
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { status = "Critical", error = ex.Message });
            }
        }

        private decimal CalculateOutstandingInterest(LoanAccount la, DateTime targetDate, List<LoanInstallmentSchedule> schedules, List<LoanCollection>? collections = null)
        {
            var loanRate = la.LoanRate;
            bool isFlatMethod = loanRate != null &&
                (loanRate.InterestCalculationMethod?.Contains("Flat", StringComparison.OrdinalIgnoreCase) == true ||
                 loanRate.InterestCalculationMethod?.Contains("फ्लॅट") == true);
            bool isDailyReducing = !isFlatMethod;

            if (isDailyReducing)
            {
                var fromDate = la.LastInstallmentPaidDate ?? la.LoanDisbursementDate ?? la.OpeningDate;
                var rate = la.InterestRate;
                var diffTime = targetDate.Date - fromDate.Date;
                var diffDays = Math.Max(0, diffTime.Days);
                decimal effectivePrincipal = LoanAccountsController.GetEffectiveInterestBearingPrincipal(la);
                decimal newInterest = diffDays > 0 ? Math.Round((effectivePrincipal * rate * diffDays) / 36500m) : 0;
                return la.InterestBalance + newInterest;
            }
            else
            {
                var accountCollections = collections != null 
                    ? collections.Where(c => c.LoanAccountID == la.LoanAccountID).ToList()
                    : new List<LoanCollection>();
                return la.InterestBalance + Services.LoanScheduleGenerator.GetUnpaidScheduledInterest(la, schedules, accountCollections, targetDate);
            }
        }

        private string ResolveGroupRootNature(int groupId, List<AccountGroup> allGroups)
        {
            var currentGroup = allGroups.FirstOrDefault(g => g.GroupID == groupId);
            int guard = 0;
            while (currentGroup != null && guard++ < 25)
            {
                string n = NormalizeNature(currentGroup.NatureOfGroup);
                if (!string.IsNullOrEmpty(n))
                {
                    return n;
                }
                if (currentGroup.ParentGroupID.HasValue)
                {
                    currentGroup = allGroups.FirstOrDefault(g => g.GroupID == currentGroup.ParentGroupID.Value);
                }
                else
                {
                    break;
                }
            }
            return "";
        }

        private ReportNodeDto BuildGroupTree(AccountGroup group, List<AccountGroup> allGroups, Dictionary<int, List<ReportNodeDto>> ledgersByGroupId)
        {
            var node = new ReportNodeDto
            {
                Id = group.GroupID,
                Name = group.GroupName,
                Code = group.GroupCode,
                DisplayOrder = group.DisplayOrder,
                GroupDisplayOrder = group.DisplayOrder,
                Nature = ResolveGroupRootNature(group.GroupID, allGroups),
                IsGroup = true
            };

            if (ledgersByGroupId.ContainsKey(group.GroupID))
            {
                var sortedLedgers = ledgersByGroupId[group.GroupID]
                    .OrderBy(l => l.Code, new AlphanumericComparer())
                    .ThenBy(l => l.Name)
                    .ToList();
                node.Children.AddRange(sortedLedgers);
            }

            var subGroups = allGroups.Where(g => g.ParentGroupID == group.GroupID)
                .OrderBy(g => g.DisplayOrder)
                .ThenBy(g => g.GroupCode, new AlphanumericComparer())
                .ThenBy(g => g.GroupID)
                .ToList();

            foreach (var subGroup in subGroups)
            {
                var subNode = BuildGroupTree(subGroup, allGroups, ledgersByGroupId);
                if (subNode.Children.Count > 0 || subNode.Amount != 0 || subNode.PreviousYearAmount != 0 || subNode.ClosingBalance != 0 || subNode.OpeningBalance != 0 || subNode.TotalDebit != 0 || subNode.TotalCredit != 0)
                {
                    node.Children.Add(subNode);
                }
            }

            decimal totalOpeningDr = node.Children.Where(c => c.OpeningType == "Dr").Sum(c => c.OpeningBalance);
            decimal totalOpeningCr = node.Children.Where(c => c.OpeningType == "Cr").Sum(c => c.OpeningBalance);
            if (totalOpeningDr > totalOpeningCr)
            {
                node.OpeningBalance = totalOpeningDr - totalOpeningCr;
                node.OpeningType = "Dr";
            }
            else if (totalOpeningCr > totalOpeningDr)
            {
                node.OpeningBalance = totalOpeningCr - totalOpeningDr;
                node.OpeningType = "Cr";
            }

            node.TotalDebit = node.Children.Sum(c => c.TotalDebit);
            node.TotalCredit = node.Children.Sum(c => c.TotalCredit);

            decimal totalClosingDr = node.Children.Where(c => c.ClosingType == "Dr").Sum(c => c.ClosingBalance);
            decimal totalClosingCr = node.Children.Where(c => c.ClosingType == "Cr").Sum(c => c.ClosingBalance);
            if (totalClosingDr > totalClosingCr)
            {
                node.ClosingBalance = totalClosingDr - totalClosingCr;
                node.ClosingType = "Dr";
            }
            else if (totalClosingCr > totalClosingDr)
            {
                node.ClosingBalance = totalClosingCr - totalClosingDr;
                node.ClosingType = "Cr";
            }

            node.Amount = node.Children.Sum(c => c.Amount);
            node.PreviousYearAmount = node.Children.Sum(c => c.PreviousYearAmount);

            return node;
        }

        private Task<Dictionary<int, (decimal Dr, decimal Cr)>> GetBranchLedgerOpeningBalanceMapAsync(
            int? branchId,
            int? financialYearId = null,
            DateTime? referenceDate = null,
            Helpers.FinancialYearBaselineResult? preResolvedBaseline = null)
        {
            return Helpers.BranchLedgerBalanceHelper.GetOpeningBalanceMapAsync(
                _context,
                branchId,
                financialYearId,
                referenceDate,
                preResolvedBaseline);
        }

        // GET: api/Reports/TrialBalance
        [HttpGet("TrialBalance")]
        public async Task<ActionResult<IEnumerable<ReportNodeDto>>> GetTrialBalance(
            [FromQuery] DateTime? fromDate,
            [FromQuery] DateTime? toDate,
            [FromQuery] int? branchId,
            [FromQuery] int? financialYearId = null,
            [FromQuery] bool includeZeroBalances = false)
        {
            // Strictly read-only: never mutate BranchLedgerOpeningBalances during GET report reads.
            branchId = User?.Identity?.IsAuthenticated == true ? User.ResolveOptionalBranchId(branchId) : branchId;
            var (nodes, _, _) = await BuildTrialBalanceNodesAsync(fromDate, toDate, branchId, financialYearId, includeZeroBalances);
            return nodes;
        }

        // GET: api/Reports/TrialBalanceFull
        [HttpGet("TrialBalanceFull")]
        public async Task<ActionResult<TrialBalanceResponseDto>> GetTrialBalanceFull(
            [FromQuery] DateTime? fromDate,
            [FromQuery] DateTime? toDate,
            [FromQuery] int? branchId,
            [FromQuery] int? financialYearId = null,
            [FromQuery] bool includeZeroBalances = false)
        {
            // Strictly read-only: returns full Trial Balance tree plus audit metadata in one round-trip.
            branchId = User?.Identity?.IsAuthenticated == true ? User.ResolveOptionalBranchId(branchId) : branchId;
            var (nodes, fyBaseline, effectiveToDate) = await BuildTrialBalanceNodesAsync(fromDate, toDate, branchId, financialYearId, includeZeroBalances);

            var response = new TrialBalanceResponseDto
            {
                Nodes = nodes
            };

            if (fyBaseline.BaselineFinancialYearId > 0)
            {
                var baselineFy = await _context.FinancialYears
                    .AsNoTracking()
                    .FirstOrDefaultAsync(f => f.FinancialYearID == fyBaseline.BaselineFinancialYearId);
                if (baselineFy != null)
                {
                    response.IsOpeningBalanceLocked = baselineFy.IsOpeningBalanceLocked;
                    response.OpeningBalanceLockedOn = baselineFy.OpeningBalanceLockedOn;
                }
            }

            if (financialYearId.HasValue && financialYearId.Value > 0)
            {
                response.FinancialYearCode = await _context.FinancialYears
                    .AsNoTracking()
                    .Where(f => f.FinancialYearID == financialYearId.Value)
                    .Select(f => f.YearCode)
                    .FirstOrDefaultAsync();
            }
            if (string.IsNullOrWhiteSpace(response.FinancialYearCode) && fyBaseline.TargetFinancialYearId > 0)
            {
                response.FinancialYearCode = await _context.FinancialYears
                    .AsNoTracking()
                    .Where(f => f.FinancialYearID == fyBaseline.TargetFinancialYearId)
                    .Select(f => f.YearCode)
                    .FirstOrDefaultAsync();
            }

            // Count pending vouchers up to effectiveToDate
            var pendingQuery = _context.Vouchers
                .AsNoTracking()
                .Where(v => v.Status == "Pending" && v.VoucherDate <= effectiveToDate.AddDays(1).AddTicks(-1));
            if (fyBaseline.BaselineStartDate.HasValue)
            {
                var minDate = fyBaseline.BaselineStartDate.Value;
                pendingQuery = pendingQuery.Where(v => v.VoucherDate >= minDate);
            }
            if (branchId.HasValue && branchId.Value > 0)
            {
                int bId = branchId.Value;
                pendingQuery = pendingQuery.Where(v => v.BranchID == bId);
            }
            var pendingStats = await pendingQuery
                .GroupBy(_ => 1)
                .Select(g => new { Count = g.Count(), Total = g.Sum(x => x.TotalAmount) })
                .FirstOrDefaultAsync();
            if (pendingStats != null)
            {
                response.PendingVouchersCount = pendingStats.Count;
                response.PendingVouchersAmount = pendingStats.Total;
            }

            // Diagnostic: identify any non-zero Opening Balances on Income/Expenses/Unmapped ledgers
            // (included in Trial Balance but excluded from Asset/Liability Balance Sheet)
            var diagHolder = new BalanceSheetDto();
            await PopulateExcludedOpeningLedgersAsync(diagHolder, branchId, fyBaseline);
            response.IncomeExpenseOpeningLedgers = diagHolder.ExcludedOpeningLedgers;
            response.IncomeExpenseOpeningNetDifference = diagHolder.ExcludedOpeningNetDifference;

            return response;
        }

        private async Task<(List<ReportNodeDto> Nodes, Helpers.FinancialYearBaselineResult FyBaseline, DateTime EffectiveToDate)> BuildTrialBalanceNodesAsync(
            DateTime? fromDate,
            DateTime? toDate,
            int? branchId,
            int? financialYearId,
            bool includeZeroBalances)
        {
            var groups = await _context.AccountGroups.AsNoTracking().ToListAsync();
            var ledgers = await _context.Ledgers.AsNoTracking().ToListAsync();
            var groupById = groups.ToDictionary(g => g.GroupID, g => g);

            string ResolveNatureFast(int groupId)
            {
                groupById.TryGetValue(groupId, out var cur);
                var visited = new HashSet<int>();
                while (cur != null && visited.Add(cur.GroupID))
                {
                    string n = NormalizeNature(cur.NatureOfGroup);
                    if (!string.IsNullOrEmpty(n)) return n;
                    cur = cur.ParentGroupID.HasValue && groupById.TryGetValue(cur.ParentGroupID.Value, out var parent)
                        ? parent
                        : null;
                }
                return "";
            }

            toDate = User?.Identity?.IsAuthenticated == true ? User.ResolveReportDate(toDate, Request) : toDate;

            // Resolve Financial Year baseline according to the report's date range (handling 31/03 cutoff safely)
            DateTime? refDate = (toDate.HasValue && fromDate.HasValue && fromDate.Value.Date < toDate.Value.Date && fromDate.Value.Month == 3 && fromDate.Value.Day == 31)
                ? toDate
                : (fromDate ?? toDate);
            var fyBaseline = await Helpers.FinancialYearBaselineHelper.ResolveBaselineAsync(
                _context,
                refDate,
                explicitFinancialYearId: financialYearId,
                branchId: branchId);
            DateTime? fyStartDate = fyBaseline.BaselineStartDate;
            DateTime? targetFyStartDate = fyBaseline.TargetFyStartDate ?? fyStartDate;

            var incomeExpenseLedgerIds = ledgers
                .Where(l =>
                {
                    string nat = ResolveNatureFast(l.GroupID);
                    return nat == "Income" || nat == "Expenses";
                })
                .Select(l => l.LedgerID)
                .ToHashSet();

            DateTime? effectiveFromDate = fromDate?.Date;
            if (!effectiveFromDate.HasValue && targetFyStartDate.HasValue)
            {
                effectiveFromDate = targetFyStartDate.Value;
            }
            else if (effectiveFromDate.HasValue && fyStartDate.HasValue && effectiveFromDate.Value < fyStartDate.Value && fyBaseline.BaselineFinancialYearId == fyBaseline.TargetFinancialYearId)
            {
                effectiveFromDate = fyStartDate.Value;
            }

            DateTime effectiveToDate = (toDate ?? DateTime.Today).Date;

            // 1. Current period vouchers — SQL-side GroupBy aggregation (eliminates O(L x V) full-table RAM scan)
            var periodQuery = _context.VoucherDetails
                .AsNoTracking()
                .Where(vd => vd.Voucher != null
                          && (vd.Voucher.Status == "Approved" || string.IsNullOrEmpty(vd.Voucher.Status) || vd.Voucher.Status == "Posted")
                          && vd.Voucher.Status != "Rejected"
                          && vd.Voucher.Status != "Cancelled");

            if (effectiveFromDate.HasValue)
            {
                var effFrom = effectiveFromDate.Value;
                periodQuery = periodQuery.Where(vd => vd.Voucher != null && vd.Voucher.VoucherDate >= effFrom);
            }
            if (toDate.HasValue)
            {
                var toDateEnd = toDate.Value.Date.AddDays(1).AddTicks(-1);
                periodQuery = periodQuery.Where(vd => vd.Voucher != null && vd.Voucher.VoucherDate <= toDateEnd);
            }
            if (branchId.HasValue && branchId.Value > 0)
            {
                int bId = branchId.Value;
                periodQuery = periodQuery.Where(vd => vd.Voucher != null && vd.Voucher.BranchID == bId);
            }

            var periodAgg = await periodQuery
                .GroupBy(vd => new { vd.LedgerID, vd.DrCr })
                .Select(g => new { g.Key.LedgerID, g.Key.DrCr, Total = g.Sum(x => x.Amount) })
                .ToListAsync();

            var periodDict = new Dictionary<int, (decimal Dr, decimal Cr)>();
            foreach (var row in periodAgg)
            {
                periodDict.TryGetValue(row.LedgerID, out var cur);
                if (row.DrCr == "Dr") cur.Dr += row.Total;
                else if (row.DrCr == "Cr") cur.Cr += row.Total;
                periodDict[row.LedgerID] = cur;
            }

            // 2. Prior period vouchers (between FY baseline start and effectiveFromDate) — SQL-side GroupBy aggregation
            var priorDict = new Dictionary<int, (decimal Dr, decimal Cr)>();
            if (effectiveFromDate.HasValue && (!fyStartDate.HasValue || effectiveFromDate.Value > fyStartDate.Value))
            {
                var effFrom = effectiveFromDate.Value;
                var maxSessionEnd = effectiveToDate.AddDays(1).AddTicks(-1);
                var priorVouchersQuery = _context.VoucherDetails
                    .AsNoTracking()
                    .Where(vd => vd.Voucher != null
                              && (vd.Voucher.Status == "Approved" || string.IsNullOrEmpty(vd.Voucher.Status) || vd.Voucher.Status == "Posted")
                              && vd.Voucher.Status != "Rejected"
                              && vd.Voucher.Status != "Cancelled"
                              && vd.Voucher.VoucherDate < effFrom
                              && vd.Voucher.VoucherDate <= maxSessionEnd);

                if (fyStartDate.HasValue)
                {
                    var fyStart = fyStartDate.Value;
                    priorVouchersQuery = priorVouchersQuery.Where(vd => vd.Voucher!.VoucherDate >= fyStart);
                }

                if (targetFyStartDate.HasValue && fyStartDate.HasValue && fyStartDate.Value < targetFyStartDate.Value && effectiveFromDate.Value >= targetFyStartDate.Value)
                {
                    var targetStart = targetFyStartDate.Value;
                    priorVouchersQuery = priorVouchersQuery.Where(vd =>
                        !incomeExpenseLedgerIds.Contains(vd.LedgerID) ||
                        vd.Voucher!.VoucherDate >= targetStart);
                }

                if (branchId.HasValue && branchId.Value > 0)
                {
                    int bId = branchId.Value;
                    priorVouchersQuery = priorVouchersQuery.Where(vd => vd.Voucher!.BranchID == bId);
                }

                var priorAgg = await priorVouchersQuery
                    .GroupBy(vd => new { vd.LedgerID, vd.DrCr })
                    .Select(g => new { g.Key.LedgerID, g.Key.DrCr, Total = g.Sum(x => x.Amount) })
                    .ToListAsync();

                foreach (var row in priorAgg)
                {
                    priorDict.TryGetValue(row.LedgerID, out var cur);
                    if (row.DrCr == "Dr") cur.Dr += row.Total;
                    else if (row.DrCr == "Cr") cur.Cr += row.Total;
                    priorDict[row.LedgerID] = cur;
                }
            }

            // 2.1 Branch Ledger Opening Balances Map
            var branchOBMap = await GetBranchLedgerOpeningBalanceMapAsync(branchId, preResolvedBaseline: fyBaseline);

            var ledgersByGroupId = new Dictionary<int, List<ReportNodeDto>>();

            foreach (var ledger in ledgers)
            {
                periodDict.TryGetValue(ledger.LedgerID, out var per);
                decimal totalDr = per.Dr;
                decimal totalCr = per.Cr;

                decimal initialDr = 0;
                decimal initialCr = 0;
                if (branchOBMap.TryGetValue(ledger.LedgerID, out var obEntry))
                {
                    initialDr = obEntry.Dr;
                    initialCr = obEntry.Cr;
                }

                if (priorDict.TryGetValue(ledger.LedgerID, out var prior))
                {
                    initialDr += prior.Dr;
                    initialCr += prior.Cr;
                }

                decimal openingBal = 0;
                string openingType = "";
                if (initialDr > initialCr)
                {
                    openingBal = initialDr - initialCr;
                    openingType = "Dr";
                }
                else if (initialCr > initialDr)
                {
                    openingBal = initialCr - initialDr;
                    openingType = "Cr";
                }

                decimal drBal = initialDr + totalDr;
                decimal crBal = initialCr + totalCr;

                decimal closingBal = 0;
                string closingType = "";

                if (drBal > crBal)
                {
                    closingBal = drBal - crBal;
                    closingType = "Dr";
                }
                else if (crBal > drBal)
                {
                    closingBal = crBal - drBal;
                    closingType = "Cr";
                }

                groupById.TryGetValue(ledger.GroupID, out var directGroup);
                string rootNature = ResolveNatureFast(ledger.GroupID);

                var node = new ReportNodeDto
                {
                    Id = ledger.LedgerID,
                    Name = ledger.LedgerName,
                    Code = !string.IsNullOrWhiteSpace(ledger.LedgerCode) ? ledger.LedgerCode.Trim() : ledger.LedgerID.ToString(),
                    DisplayOrder = directGroup?.DisplayOrder ?? 0,
                    GroupDisplayOrder = directGroup?.DisplayOrder ?? 0,
                    Nature = rootNature,
                    IsGroup = false,
                    OpeningBalance = openingBal,
                    OpeningType = openingType,
                    TotalDebit = totalDr,
                    TotalCredit = totalCr,
                    ClosingBalance = closingBal,
                    ClosingType = closingType
                };

                bool hasActivity = Math.Abs(openingBal) >= 0.01m || Math.Abs(totalDr) >= 0.01m || Math.Abs(totalCr) >= 0.01m || Math.Abs(closingBal) >= 0.01m;
                if (hasActivity || (includeZeroBalances && ledger.IsActive))
                {
                    if (!ledgersByGroupId.ContainsKey(ledger.GroupID))
                        ledgersByGroupId[ledger.GroupID] = new List<ReportNodeDto>();
                    ledgersByGroupId[ledger.GroupID].Add(node);
                }
            }

            var result = new List<ReportNodeDto>();
            int GetNatureOrder(AccountGroup g)
            {
                string nat = ResolveNatureFast(g.GroupID);
                return nat switch
                {
                    "Liabilities" => 1,
                    "Income" => 2,
                    "Assets" => 3,
                    "Expenses" => 4,
                    _ => 5
                };
            }
            var rootGroups = groups.Where(g => g.ParentGroupID == null || !groupById.ContainsKey(g.ParentGroupID.Value))
                .OrderBy(GetNatureOrder)
                .ThenBy(g => g.DisplayOrder)
                .ThenBy(g => g.GroupCode, new AlphanumericComparer())
                .ThenBy(g => g.GroupID)
                .ToList();
            foreach (var group in rootGroups)
            {
                var tree = BuildGroupTree(group, groups, ledgersByGroupId);
                if (tree.Children.Count > 0 || Math.Abs(tree.OpeningBalance) >= 0.01m || Math.Abs(tree.TotalDebit) >= 0.01m || Math.Abs(tree.TotalCredit) >= 0.01m || Math.Abs(tree.ClosingBalance) >= 0.01m)
                {
                    result.Add(tree);
                }
            }

            // Multi-Year Case A Safeguard (TB-04): If FY2 starts before Carry Forward ran
            // (fyStartDate < targetFyStartDate) and NO Liabilities/Assets P&L Appropriation ledger exists,
            // synthesize prior unclosed FY Net Profit/Loss so Trial Balance Opening & Closing tally 100%.
            if (fyStartDate.HasValue &&
                targetFyStartDate.HasValue &&
                fyStartDate.Value.Date < targetFyStartDate.Value.Date &&
                effectiveFromDate.HasValue &&
                effectiveFromDate.Value.Date >= targetFyStartDate.Value.Date)
            {
                var existingPlLedger = Helpers.BranchLedgerBalanceHelper.FindProfitLossAppropriationLedger(ledgers, groups);
                if (existingPlLedger == null && incomeExpenseLedgerIds.Count > 0)
                {
                    var priorStart = fyStartDate.Value.Date;
                    var targetStart = targetFyStartDate.Value.Date;
                    var priorPnlQuery = _context.VoucherDetails
                        .AsNoTracking()
                        .Where(vd => incomeExpenseLedgerIds.Contains(vd.LedgerID)
                                  && vd.Voucher != null
                                  && (vd.Voucher.Status == "Approved" || string.IsNullOrEmpty(vd.Voucher.Status) || vd.Voucher.Status == "Posted")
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
                    decimal priorUnclosedNet = Math.Round(priorCr - priorDr, 2);

                    if (Math.Abs(priorUnclosedNet) >= 0.01m)
                    {
                        bool isProfit = priorUnclosedNet > 0m;
                        decimal absNet = Math.Abs(priorUnclosedNet);
                        string synthNature = isProfit ? "Liabilities" : "Assets";
                        string synthType = isProfit ? "Cr" : "Dr";
                        string synthName = isProfit
                            ? "मागील वर्षाचा नफा (असमायोजित / Prior Year Net Profit)"
                            : "मागील वर्षाचा तोटा (असमायोजित / Prior Year Net Loss)";

                        result.Add(new ReportNodeDto
                        {
                            Id = -9001,
                            Name = synthName,
                            Code = "PL-PRIOR",
                            DisplayOrder = 9999,
                            GroupDisplayOrder = 9999,
                            Nature = synthNature,
                            IsGroup = true,
                            OpeningBalance = absNet,
                            OpeningType = synthType,
                            ClosingBalance = absNet,
                            ClosingType = synthType,
                            Children = new List<ReportNodeDto>
                            {
                                new ReportNodeDto
                                {
                                    Id = -9002,
                                    Name = synthName,
                                    Code = "PL-PRIOR",
                                    DisplayOrder = 9999,
                                    GroupDisplayOrder = 9999,
                                    Nature = synthNature,
                                    IsGroup = false,
                                    OpeningBalance = absNet,
                                    OpeningType = synthType,
                                    ClosingBalance = absNet,
                                    ClosingType = synthType
                                }
                            }
                        });
                    }
                }
            }

            return (result, fyBaseline, effectiveToDate);
        }

        private static string FormatVoucherPartyNarration(VoucherDetail vd, string? fallbackNarration)
        {
            var customer = vd.Customer ?? vd.Member?.Customer;
            if (customer != null)
            {
                string cif = !string.IsNullOrWhiteSpace(customer.CIFNo)
                    ? customer.CIFNo
                    : (customer.CustomerID > 0 ? $"CIF{customer.CustomerID:D6}" : "");

                string fullName = string.Join(" ", new[] { customer.FirstName, customer.MiddleName, customer.LastName }.Where(s => !string.IsNullOrWhiteSpace(s))).Trim();

                if (!string.IsNullOrWhiteSpace(cif) && !string.IsNullOrWhiteSpace(fullName))
                    return $"{cif} - {fullName}";
                if (!string.IsNullOrWhiteSpace(fullName))
                    return fullName;
                if (!string.IsNullOrWhiteSpace(cif))
                    return cif;
            }

            if (vd.Member != null)
            {
                string code = !string.IsNullOrWhiteSpace(vd.Member.MemberCode)
                    ? vd.Member.MemberCode
                    : $"MEM{vd.Member.MemberID:D4}";

                string memName = vd.Member.Customer != null
                    ? string.Join(" ", new[] { vd.Member.Customer.FirstName, vd.Member.Customer.LastName }.Where(s => !string.IsNullOrWhiteSpace(s))).Trim()
                    : "";

                return !string.IsNullOrWhiteSpace(memName) ? $"{code} - {memName}" : code;
            }

            return fallbackNarration ?? "";
        }

        private static DateTime ResolveExplicitDaybookRangeEnd(DateTime startDate, DateTime? toDate)
        {
            DateTime effectiveTo = (toDate.HasValue && toDate.Value.Year >= 2000)
                ? toDate.Value.Date
                : startDate.Date;
            if (effectiveTo < startDate.Date)
            {
                effectiveTo = startDate.Date;
            }
            if (effectiveTo > DateTime.Today)
            {
                effectiveTo = DateTime.Today;
            }
            return DateTime.SpecifyKind(effectiveTo.AddDays(1).AddTicks(-1), DateTimeKind.Unspecified);
        }

        [HttpGet("Daybook")]
        public async Task<ActionResult<DaybookResponseDto>> GetDaybook([FromQuery] DateTime date, [FromQuery] DateTime? toDate, [FromQuery] int? branchId, [FromQuery] string? voucherStatus = "approved")
        {
            DateTime startDate = DateTime.SpecifyKind(date.Date, DateTimeKind.Unspecified);
            DateTime endDate = ResolveExplicitDaybookRangeEnd(startDate, toDate);
            string statusFilter = (voucherStatus ?? "approved").Trim().ToLower();

            var ledgers = await _context.Ledgers.AsNoTracking().Include(l => l.AccountGroup).ToListAsync();

            // Match cash ledgers scoped to the requested branch (or all cash ledgers for consolidated view)
            var cashLedgerIds = await Helpers.CashLedgerHelper.GetCashLedgerIdsForBranchAsync(_context, branchId);
            var fyBaseline = await Helpers.FinancialYearBaselineHelper.ResolveBaselineAsync(_context, startDate, branchId: branchId);
            var obMap = await GetBranchLedgerOpeningBalanceMapAsync(branchId, preResolvedBaseline: fyBaseline);

            // Calculate Opening Balance for Cash across matched cash ledgers
            decimal openingBalance = 0;
            var cashLedgersList = ledgers.Where(l => cashLedgerIds.Contains(l.LedgerID)).ToList();
            foreach (var cl in cashLedgersList)
            {
                if (obMap.TryGetValue(cl.LedgerID, out var obEntry))
                {
                    openingBalance += (obEntry.Dr - obEntry.Cr);
                }
            }

            if (cashLedgerIds.Count > 0)
            {
                var priorDrQuery = _context.VoucherDetails.AsNoTracking()
                    .Where(vd => cashLedgerIds.Contains(vd.LedgerID) && vd.DrCr == "Dr" && vd.Voucher != null && (vd.Voucher.Status == "Approved" || string.IsNullOrEmpty(vd.Voucher.Status) || vd.Voucher.Status == "Posted") && vd.Voucher.Status != "Rejected" && vd.Voucher.Status != "Cancelled" && vd.Voucher.VoucherDate < startDate && !(vd.Voucher.VoucherDate > new DateTime(2026, 3, 31, 23, 59, 59) && vd.Voucher.VoucherNo != null && vd.Voucher.VoucherNo.StartsWith("PV-") && !vd.Voucher.VoucherNo.Contains("-AGT-") && !vd.Voucher.VoucherNo.Contains("-OP-") && !vd.Voucher.VoucherNo.Contains("-PIGMY-") && (vd.Voucher.VoucherNo.Contains("-IMP-") || vd.Voucher.VoucherNo.Contains("-BLK-"))));
                var priorCrQuery = _context.VoucherDetails.AsNoTracking()
                    .Where(vd => cashLedgerIds.Contains(vd.LedgerID) && vd.DrCr == "Cr" && vd.Voucher != null && (vd.Voucher.Status == "Approved" || string.IsNullOrEmpty(vd.Voucher.Status) || vd.Voucher.Status == "Posted") && vd.Voucher.Status != "Rejected" && vd.Voucher.Status != "Cancelled" && vd.Voucher.VoucherDate < startDate && !(vd.Voucher.VoucherDate > new DateTime(2026, 3, 31, 23, 59, 59) && vd.Voucher.VoucherNo != null && vd.Voucher.VoucherNo.StartsWith("PV-") && !vd.Voucher.VoucherNo.Contains("-AGT-") && !vd.Voucher.VoucherNo.Contains("-OP-") && !vd.Voucher.VoucherNo.Contains("-PIGMY-") && (vd.Voucher.VoucherNo.Contains("-IMP-") || vd.Voucher.VoucherNo.Contains("-BLK-"))));

                if (fyBaseline.BaselineStartDate.HasValue)
                {
                    priorDrQuery = priorDrQuery.Where(vd => vd.Voucher != null && vd.Voucher.VoucherDate >= fyBaseline.BaselineStartDate.Value);
                    priorCrQuery = priorCrQuery.Where(vd => vd.Voucher != null && vd.Voucher.VoucherDate >= fyBaseline.BaselineStartDate.Value);
                }

                if (branchId.HasValue && branchId.Value > 0)
                {
                    priorDrQuery = priorDrQuery.Where(vd => vd.Voucher != null && vd.Voucher.BranchID == branchId.Value);
                    priorCrQuery = priorCrQuery.Where(vd => vd.Voucher != null && vd.Voucher.BranchID == branchId.Value);
                }

                decimal priorDr = await priorDrQuery.SumAsync(vd => (decimal?)vd.Amount) ?? 0m;
                decimal priorCr = await priorCrQuery.SumAsync(vd => (decimal?)vd.Amount) ?? 0m;

                openingBalance += (priorDr - priorCr);
            }

            var vouchersQuery = _context.Vouchers.AsNoTracking()
                .AsSplitQuery()
                .Include(v => v.Branch)
                .Include(v => v.VoucherDetails)
                    .ThenInclude(vd => vd.Ledger)
                .Include(v => v.VoucherDetails)
                    .ThenInclude(vd => vd.Customer)
                .Include(v => v.VoucherDetails)
                    .ThenInclude(vd => vd.Member)
                        .ThenInclude(m => m!.Customer)
                .Where(v => v.VoucherDate >= startDate 
                         && v.VoucherDate <= endDate
                         && v.VoucherType != "Opening Balance"
                         && v.VoucherType != "Opening"
                         && !(v.VoucherDate > new DateTime(2026, 3, 31, 23, 59, 59) && v.VoucherNo != null && v.VoucherNo.StartsWith("PV-") && !v.VoucherNo.Contains("-AGT-") && !v.VoucherNo.Contains("-OP-") && !v.VoucherNo.Contains("-PIGMY-") && (v.VoucherNo.Contains("-IMP-") || v.VoucherNo.Contains("-BLK-")))
                         && !(v.VoucherDate <= new DateTime(2026, 3, 31, 23, 59, 59) && ((v.VoucherNo != null && v.VoucherNo.Contains("-OP-")) || (v.Narration != null && v.Narration.Contains("जुनी प्रणाली स्थलांतर")))) && (v.Narration == null || (!v.Narration.Contains("Opening Balance") && !v.Narration.Contains("आरंभीची शिल्लक"))));

            if (statusFilter == "pending" || statusFilter == "draft" || statusFilter == "unposted")
            {
                vouchersQuery = vouchersQuery.Where(v => v.Status == "Pending" || string.IsNullOrEmpty(v.Status));
            }
            else if (statusFilter == "all" || statusFilter == "both")
            {
                vouchersQuery = vouchersQuery.Where(v => v.Status != "Rejected" && v.Status != "Cancelled");
            }
            else
            {
                vouchersQuery = vouchersQuery.Where(v => (v.Status == "Approved" || string.IsNullOrEmpty(v.Status) || v.Status == "Posted") && v.Status != "Rejected" && v.Status != "Cancelled");
            }

            if (branchId.HasValue && branchId.Value > 0)
            {
                vouchersQuery = vouchersQuery.Where(v => v.BranchID == branchId.Value);
            }
            var vouchers = await vouchersQuery.ToListAsync();

            var jamaGroups = new Dictionary<int, DaybookGroupDto>();
            var naveGroups = new Dictionary<int, DaybookGroupDto>();

            foreach (var v in vouchers)
            {
                var cashDetail = v.VoucherDetails.FirstOrDefault(vd => cashLedgerIds.Contains(vd.LedgerID));
                decimal cashAmountInVoucher = cashDetail?.Amount ?? 0m;
                string cashDrCr = cashDetail?.DrCr ?? "";

                var nonCashDetails = v.VoucherDetails.Where(vd => !cashLedgerIds.Contains(vd.LedgerID)).ToList();
                bool isPureCashPremature = IsPureCashPrematureReversalVoucher(v, cashLedgerIds);
                Dictionary<VoucherDetail, decimal>? cashAllocMap = null;
                if (!isPureCashPremature && cashDetail != null)
                {
                    var targetLines = cashDrCr == "Cr"
                        ? nonCashDetails.Where(vd => vd.DrCr == "Dr").ToList()
                        : nonCashDetails.Where(vd => vd.DrCr == "Cr").ToList();
                    cashAllocMap = AllocateExactProportionalCash(targetLines, cashAmountInVoucher);
                }

                foreach (var vd in nonCashDetails)
                {
                    var targetDict = vd.DrCr == "Cr" ? jamaGroups : naveGroups;

                    if (!targetDict.ContainsKey(vd.LedgerID))
                    {
                        targetDict[vd.LedgerID] = new DaybookGroupDto
                        {
                            LedgerId = vd.LedgerID,
                            LedgerName = vd.Ledger?.LedgerName ?? "Unknown",
                            Entries = new List<DaybookEntryDto>()
                        };
                    }

                    var group = targetDict[vd.LedgerID];

                    string fallbackNarration = string.IsNullOrWhiteSpace(v.Narration) ? (v.VoucherType ?? "") : v.Narration;
                    string narration = FormatVoucherPartyNarration(vd, fallbackNarration);

                    decimal cashAmt = 0m;
                    decimal transferAmt = 0m;

                    if (isPureCashPremature)
                    {
                        // Co-op Cash-Basis Premature FD/RD Closure: all Dr legs (FD + Payable) go 100% to Cash Payment
                        // and Cr reversal leg (Interest Expense Reversal) goes 100% to Cash Receipt (Transfer = 0).
                        // Net Cash change = Sum(Cr Reversal) - Sum(Dr) = -CashAmountInVoucher (100% GL Tally).
                        cashAmt = vd.Amount;
                        transferAmt = 0m;
                    }
                    else if (cashDetail == null)
                    {
                        // Pure Transfer / Journal Voucher
                        transferAmt = vd.Amount;
                    }
                    else if (cashDrCr == "Cr")
                    {
                        // Payment Voucher: Cash is being paid out
                        if (vd.DrCr == "Dr")
                        {
                            cashAmt = cashAllocMap != null && cashAllocMap.TryGetValue(vd, out var aDr) ? aDr : 0m;
                            transferAmt = Math.Round(vd.Amount - cashAmt, 2);
                        }
                        else
                        {
                            // Deduction inside Payment voucher
                            transferAmt = vd.Amount;
                        }
                    }
                    else // cashDrCr == "Dr"
                    {
                        // Receipt Voucher: Cash is being received
                        if (vd.DrCr == "Cr")
                        {
                            cashAmt = cashAllocMap != null && cashAllocMap.TryGetValue(vd, out var aCr) ? aCr : 0m;
                            transferAmt = Math.Round(vd.Amount - cashAmt, 2);
                        }
                        else
                        {
                            // Debit side inside Receipt voucher
                            transferAmt = vd.Amount;
                        }
                    }

                    int? customerBranch = vd.Customer?.BranchID ?? vd.Member?.Customer?.BranchID ?? vd.Member?.BranchID;
                    bool isCrossBranch = customerBranch.HasValue && customerBranch.Value > 0 && customerBranch.Value != v.BranchID;

                    var entry = new DaybookEntryDto
                    {
                        Narration = isCrossBranch && !narration.Contains("आंतर-शाखा")
                            ? $"{narration} [आंतर-शाखा: मूळ शाखा #{customerBranch}]"
                            : narration,
                        VoucherNo = v.VoucherNo ?? "",
                        CashAmount = Math.Round(cashAmt, 2),
                        TransferAmount = Math.Round(transferAmt, 2),
                        Status = v.Status ?? "Pending",
                        BranchId = v.BranchID,
                        BranchName = v.Branch?.BranchName,
                        IsCrossBranch = isCrossBranch,
                        HomeBranchId = customerBranch
                    };

                    group.TotalCash += entry.CashAmount;
                    group.TotalTransfer += entry.TransferAmount;
                    group.Entries.Add(entry);
                }
            }

            // Include unvouchered Loan Disbursements and Collections ONLY when explicitly requesting unposted/draft or all entries (कच्ची रोजकीर्द / सर्व).
            // Approved Daybook (पक्की रोजकीर्द - मंजूर) MUST ONLY contain approved vouchers and never inject unvouchered ghost entries.
            bool includeUnvouchered = (statusFilter == "all" || statusFilter == "both" || statusFilter == "pending" || statusFilter == "draft" || statusFilter == "unposted");
            if (includeUnvouchered)
            {
                var existingVoucherIds = vouchers.Select(v => v.VoucherID).ToHashSet();
                var unvoucheredDisbQuery = _context.LoanDisbursements
                    .Where(ld => ld.LoanAccount != null 
                              && ld.DisbursementDate >= startDate 
                              && ld.DisbursementDate <= endDate
                              && !ld.VoucherID.HasValue
                              && ld.PaymentMode != "Opening Balance"
                              && (ld.Remarks == null || (!ld.Remarks.Contains("Opening Balance") && !ld.Remarks.Contains("मागील येणे"))));

                if (branchId.HasValue && branchId.Value > 0)
                {
                    unvoucheredDisbQuery = unvoucheredDisbQuery.Where(ld => (ld.BranchID != 0 ? ld.BranchID : (ld.LoanAccount != null ? ld.LoanAccount.BranchID : 1)) == branchId.Value);
                }

                var unvoucheredDisb = await unvoucheredDisbQuery
                    .Include(ld => ld.LoanAccount!).ThenInclude(la => la!.Member).ThenInclude(m => m!.Customer)
                    .Include(ld => ld.LoanAccount!).ThenInclude(la => la!.LoanRate)
                    .ToListAsync();


                var defaultLoanLedger = ledgers.FirstOrDefault(l => l.LedgerName.Contains("कर्ज") || l.LedgerName.Contains("Loan") || l.LedgerName.Contains("मुद्दल")) ?? ledgers.FirstOrDefault();

                foreach (var ld in unvoucheredDisb)
                {
                    int lId = ld.LoanAccount?.LoanRate?.LoanLedgerID ?? defaultLoanLedger?.LedgerID ?? 0;
                    if (lId == 0) continue;
                    string lName = ledgers.FirstOrDefault(l => l.LedgerID == lId)?.LedgerName ?? "कर्ज खाते (Loan Account)";

                    if (!naveGroups.ContainsKey(lId))
                    {
                        naveGroups[lId] = new DaybookGroupDto
                        {
                            LedgerId = lId,
                            LedgerName = lName,
                            Entries = new List<DaybookEntryDto>()
                        };
                    }

                    var group = naveGroups[lId];
                    var member = ld.LoanAccount?.Member;
                    string narration = member?.Customer != null 
                        ? $"{member.MemberCode}-{member.Customer.FirstName} {member.Customer.LastName}".Trim() 
                        : (member != null ? $"{member.MemberCode}" : $"Loan Disbursed (A/C: {ld.LoanAccount?.LoanAccountNo})");

                    int disbBranch = ld.BranchID != 0 ? ld.BranchID : (ld.LoanAccount?.BranchID ?? 1);
                    int? accBranch = ld.LoanAccount?.BranchID;
                    bool isCrossBranch = accBranch.HasValue && accBranch.Value > 0 && accBranch.Value != disbBranch;

                    bool isCash = ld.PaymentMode == "Cash";
                    var entry = new DaybookEntryDto
                    {
                        Narration = isCrossBranch && !narration.Contains("आंतर-शाखा")
                            ? $"{narration} [आंतर-शाखा: मूळ शाखा #{accBranch}]"
                            : narration,
                        VoucherNo = "DISB-" + ld.LoanDisbursementID,
                        CashAmount = isCash ? ld.DisbursementAmount : 0,
                        TransferAmount = isCash ? 0 : ld.DisbursementAmount,
                        Status = "Direct",
                        BranchId = disbBranch,
                        IsCrossBranch = isCrossBranch,
                        HomeBranchId = accBranch
                    };
                    group.TotalCash += entry.CashAmount;
                    group.TotalTransfer += entry.TransferAmount;
                    group.Entries.Add(entry);
                }

                // Include unvouchered Loan Collections into Jama (Receipts)
                var unvoucheredColQuery = _context.LoanCollections
                    .Where(lc => lc.LoanAccount != null && lc.CollectionDate >= startDate && lc.CollectionDate <= endDate
                              && !lc.VoucherID.HasValue);

                if (branchId.HasValue && branchId.Value > 0)
                {
                    unvoucheredColQuery = unvoucheredColQuery.Where(lc => (lc.BranchID != 0 ? lc.BranchID : (lc.LoanAccount != null ? lc.LoanAccount.BranchID : 1)) == branchId.Value);
                }

                var unvoucheredCols = await unvoucheredColQuery
                    .AsSplitQuery()
                    .Include(lc => lc.LoanAccount!).ThenInclude(la => la!.Member).ThenInclude(m => m!.Customer)
                    .Include(lc => lc.LoanAccount!).ThenInclude(la => la!.LoanRate)
                    .Include(lc => lc.Fees!).ThenInclude(f => f.Ledger)
                    .ToListAsync();


                var defaultInterestLedger = ledgers.FirstOrDefault(l => l.LedgerName.Contains("कर्ज व्याज") || l.LedgerName.Contains("व्याज जमा") || l.LedgerName.Contains("Interest")) ?? defaultLoanLedger;

                foreach (var lc in unvoucheredCols)
                {
                    var member = lc.LoanAccount?.Member;
                    string memberNarration = member?.Customer != null 
                        ? $"{member.MemberCode}-{member.Customer.FirstName} {member.Customer.LastName}".Trim() 
                        : (member != null ? $"{member.MemberCode}" : $"Loan Collection (Rect: {lc.ReceiptNo})");
                    bool isCash = lc.PaymentMode == "Cash";
                    int colBranch = lc.BranchID != 0 ? lc.BranchID : (lc.LoanAccount?.BranchID ?? 1);
                    int? accBranch = lc.HomeBranchID ?? lc.LoanAccount?.BranchID;
                    bool isCrossBranch = lc.IsCrossBranch || (accBranch.HasValue && accBranch.Value > 0 && accBranch.Value != colBranch);

                    // Principal Collected -> Loan Ledger
                    if (lc.PrincipalCollected > 0)
                    {
                        int lId = lc.LoanAccount?.LoanRate?.LoanLedgerID ?? defaultLoanLedger?.LedgerID ?? 0;
                        if (lId > 0)
                        {
                            string lName = ledgers.FirstOrDefault(l => l.LedgerID == lId)?.LedgerName ?? "कर्ज खाते (Loan Account)";
                            if (!jamaGroups.ContainsKey(lId))
                            {
                                jamaGroups[lId] = new DaybookGroupDto
                                {
                                    LedgerId = lId,
                                    LedgerName = lName,
                                    Entries = new List<DaybookEntryDto>()
                                };
                            }
                            var group = jamaGroups[lId];
                            var entry = new DaybookEntryDto
                            {
                                Narration = isCrossBranch && !memberNarration.Contains("आंतर-शाखा")
                                    ? $"{memberNarration} [आंतर-शाखा: मूळ शाखा #{accBranch}]"
                                    : memberNarration,
                                VoucherNo = lc.ReceiptNo ?? ("REC-" + lc.LoanCollectionID),
                                CashAmount = isCash ? lc.PrincipalCollected : 0,
                                TransferAmount = isCash ? 0 : lc.PrincipalCollected,
                                Status = "Direct",
                                BranchId = colBranch,
                                IsCrossBranch = isCrossBranch,
                                HomeBranchId = accBranch
                            };
                            group.TotalCash += entry.CashAmount;
                            group.TotalTransfer += entry.TransferAmount;
                            group.Entries.Add(entry);
                        }
                    }

                    // Receivable Interest Collected -> Receivable Interest Ledger
                    if (lc.ReceivableInterestCollected > 0)
                    {
                        int rId = lc.LoanAccount?.LoanRate?.ReceivableInterestLedgerID ?? lc.LoanAccount?.LoanRate?.InterestLedgerID ?? defaultInterestLedger?.LedgerID ?? 0;
                        if (rId > 0)
                        {
                            string rName = ledgers.FirstOrDefault(l => l.LedgerID == rId)?.LedgerName ?? "कर्ज येणे व्याज (Loan Interest Receivable)";
                            if (!jamaGroups.ContainsKey(rId))
                            {
                                jamaGroups[rId] = new DaybookGroupDto
                                {
                                    LedgerId = rId,
                                    LedgerName = rName,
                                    Entries = new List<DaybookEntryDto>()
                                };
                            }
                            var group = jamaGroups[rId];
                            var entry = new DaybookEntryDto
                            {
                                Narration = isCrossBranch && !memberNarration.Contains("आंतर-शाखा")
                                    ? $"{memberNarration} [आंतर-शाखा: मूळ शाखा #{accBranch}]"
                                    : memberNarration,
                                VoucherNo = lc.ReceiptNo ?? ("REC-" + lc.LoanCollectionID),
                                CashAmount = isCash ? lc.ReceivableInterestCollected : 0,
                                TransferAmount = isCash ? 0 : lc.ReceivableInterestCollected,
                                Status = "Direct",
                                BranchId = colBranch,
                                IsCrossBranch = isCrossBranch,
                                HomeBranchId = accBranch
                            };
                            group.TotalCash += entry.CashAmount;
                            group.TotalTransfer += entry.TransferAmount;
                            group.Entries.Add(entry);
                        }
                    }

                    // Interest Collected -> Interest Ledger
                    if (lc.InterestCollected + lc.PenaltyInterestCollected > 0)
                    {
                        int iId = lc.LoanAccount?.LoanRate?.InterestLedgerID ?? defaultInterestLedger?.LedgerID ?? 0;
                        if (iId > 0)
                        {
                            string iName = ledgers.FirstOrDefault(l => l.LedgerID == iId)?.LedgerName ?? "कर्ज व्याज जमा (Loan Interest)";
                            if (!jamaGroups.ContainsKey(iId))
                            {
                                jamaGroups[iId] = new DaybookGroupDto
                                {
                                    LedgerId = iId,
                                    LedgerName = iName,
                                    Entries = new List<DaybookEntryDto>()
                                };
                            }
                            var group = jamaGroups[iId];
                            decimal intAmt = lc.InterestCollected + lc.PenaltyInterestCollected;
                            var entry = new DaybookEntryDto
                            {
                                Narration = isCrossBranch && !memberNarration.Contains("आंतर-शाखा")
                                    ? $"{memberNarration} [आंतर-शाखा: मूळ शाखा #{accBranch}]"
                                    : memberNarration,
                                VoucherNo = lc.ReceiptNo ?? ("REC-" + lc.LoanCollectionID),
                                CashAmount = isCash ? intAmt : 0,
                                TransferAmount = isCash ? 0 : intAmt,
                                Status = "Direct",
                                BranchId = colBranch,
                                IsCrossBranch = isCrossBranch,
                                HomeBranchId = accBranch
                            };
                            group.TotalCash += entry.CashAmount;
                            group.TotalTransfer += entry.TransferAmount;
                            group.Entries.Add(entry);
                        }
                    }

                    // Other Fee Ledgers -> Respective Fee GLs
                    if (lc.Fees != null)
                    {
                        foreach (var fee in lc.Fees.Where(f => f.Amount > 0 && f.LedgerID > 0))
                        {
                            string feeLedgerName = fee.Ledger?.LedgerName
                                ?? ledgers.FirstOrDefault(l => l.LedgerID == fee.LedgerID)?.LedgerName
                                ?? $"इतर वसूल #{fee.LedgerID}";
                            AddUnvoucheredLoanCreditEntry(
                                jamaGroups,
                                fee.LedgerID,
                                feeLedgerName,
                                memberNarration,
                                lc.ReceiptNo ?? ("REC-" + lc.LoanCollectionID),
                                null,
                                null,
                                isCash,
                                fee.Amount,
                                colBranch,
                                accBranch,
                                isCrossBranch);
                        }
                    }
                }
            }

            var response = new DaybookResponseDto
            {
                OpeningBalance = openingBalance,
                Receipts = jamaGroups.Values.OrderBy(g => g.LedgerId).ToList(),
                Payments = naveGroups.Values.OrderBy(g => g.LedgerId).ToList(),
                VoucherStatus = statusFilter,
                IsDraft = (statusFilter == "pending" || statusFilter == "draft" || statusFilter == "unposted")
            };

            // Calculate totals
            response.TotalReceiptsCash = response.Receipts.Sum(g => g.TotalCash);
            response.TotalReceiptsTransfer = response.Receipts.Sum(g => g.TotalTransfer);
            response.TotalPaymentsCash = response.Payments.Sum(g => g.TotalCash);
            response.TotalPaymentsTransfer = response.Payments.Sum(g => g.TotalTransfer);

            response.ClosingBalance = openingBalance + response.TotalReceiptsCash - response.TotalPaymentsCash;

            return Ok(response);
        }

        private static void AddUnvoucheredLoanCreditEntry(
            Dictionary<int, DaybookGroupDto> jamaGroups,
            int ledgerId,
            string ledgerName,
            string memberNarration,
            string voucherNo,
            string? fullVoucherNo,
            Helpers.LegacyDaybookHelper.FormattedLegacyLine? legacyFmt,
            bool isCash,
            decimal amount,
            int colBranch,
            int? accBranch,
            bool isCrossBranch)
        {
            if (ledgerId <= 0 || amount <= 0) return;
            if (!jamaGroups.ContainsKey(ledgerId))
            {
                jamaGroups[ledgerId] = new DaybookGroupDto
                {
                    LedgerId = ledgerId,
                    LedgerName = ledgerName,
                    Entries = new List<DaybookEntryDto>()
                };
            }
            var group = jamaGroups[ledgerId];
            var entry = new DaybookEntryDto
            {
                Narration = isCrossBranch && !memberNarration.Contains("आंतर-शाखा")
                    ? $"{memberNarration} [आंतर-शाखा: मूळ शाखा #{accBranch}]"
                    : memberNarration,
                VoucherNo = voucherNo,
                FullVoucherNo = fullVoucherNo,
                DisplayCustomerNo = legacyFmt?.DisplayCustomerNo,
                DisplayAccountNo = legacyFmt?.DisplayAccountNo,
                IsLegacyCustomerNo = legacyFmt?.IsLegacyCustomerNo ?? false,
                IsLegacyAccountNo = legacyFmt?.IsLegacyAccountNo ?? false,
                CashAmount = isCash ? amount : 0,
                TransferAmount = isCash ? 0 : amount,
                Status = "Direct",
                BranchId = colBranch,
                IsCrossBranch = isCrossBranch,
                HomeBranchId = accBranch
            };
            group.TotalCash += entry.CashAmount;
            group.TotalTransfer += entry.TransferAmount;
            group.Entries.Add(entry);
        }

        private static void AddUnvoucheredLoanSummaryCreditEntry(
            Dictionary<int, DaybookSummaryLedgerDto> ledgerSummaries,
            int ledgerId,
            string ledgerName,
            bool isCash,
            decimal amount,
            string memberDetails)
        {
            if (ledgerId <= 0 || amount <= 0) return;
            if (!ledgerSummaries.ContainsKey(ledgerId))
            {
                ledgerSummaries[ledgerId] = new DaybookSummaryLedgerDto
                {
                    LedgerId = ledgerId,
                    LedgerName = ledgerName
                };
            }
            var summary = ledgerSummaries[ledgerId];
            if (isCash) summary.ReceiptCash += amount;
            else summary.ReceiptTransfer += amount;

            if (!string.IsNullOrEmpty(memberDetails))
            {
                if (string.IsNullOrEmpty(summary.MemberDetails)) summary.MemberDetails = memberDetails;
                else if (!summary.MemberDetails.Contains(memberDetails)) summary.MemberDetails += ", " + memberDetails;
            }
        }

        [HttpGet("DaybookBatch")]
        public Task<ActionResult<DaybookBatchResponseDto>> GetDaybookBatch([FromQuery] DateTime date, [FromQuery] DateTime? toDate, [FromQuery] int? branchId, [FromQuery] string? voucherStatus = "approved")
        {
            return BuildDaybookBatchCoreAsync(date, toDate, branchId, voucherStatus, isLegacyMode: false);
        }

        [HttpGet("LegacyDaybookBatch")]
        public Task<ActionResult<DaybookBatchResponseDto>> GetLegacyDaybookBatch([FromQuery] DateTime date, [FromQuery] DateTime? toDate, [FromQuery] int? branchId, [FromQuery] string? voucherStatus = "approved")
        {
            return BuildDaybookBatchCoreAsync(date, toDate, branchId, voucherStatus, isLegacyMode: true);
        }

        private async Task<ActionResult<DaybookBatchResponseDto>> BuildDaybookBatchCoreAsync(DateTime date, DateTime? toDate, int? branchId, string? voucherStatus, bool isLegacyMode)
        {
            DateTime rangeStart = DateTime.SpecifyKind(date.Date, DateTimeKind.Unspecified);
            DateTime rangeEnd = ResolveExplicitDaybookRangeEnd(rangeStart, toDate);
            string statusFilter = (voucherStatus ?? "approved").Trim().ToLower();

            // Load ledgers once
            var ledgers = await _context.Ledgers.AsNoTracking().Include(l => l.AccountGroup).ToListAsync();

            // Match cash ledgers scoped to the requested branch (or all cash ledgers for consolidated view)
            var cashLedgerIds = await Helpers.CashLedgerHelper.GetCashLedgerIdsForBranchAsync(_context, branchId);
            var fyBaseline = await Helpers.FinancialYearBaselineHelper.ResolveBaselineAsync(_context, rangeStart, branchId: branchId);
            var obMap = await GetBranchLedgerOpeningBalanceMapAsync(branchId, preResolvedBaseline: fyBaseline);

            // Opening balance as of rangeStart
            decimal baseOpeningBalance = 0;
            var cashLedgersList = ledgers.Where(l => cashLedgerIds.Contains(l.LedgerID)).ToList();
            foreach (var cl in cashLedgersList)
            {
                if (obMap.TryGetValue(cl.LedgerID, out var obEntry))
                {
                    baseOpeningBalance += (obEntry.Dr - obEntry.Cr);
                }
            }

            if (cashLedgerIds.Count > 0)
            {
                var priorDrQuery = _context.VoucherDetails.AsNoTracking()
                    .Where(vd => cashLedgerIds.Contains(vd.LedgerID) && vd.DrCr == "Dr" && vd.Voucher != null && (vd.Voucher.Status == "Approved" || string.IsNullOrEmpty(vd.Voucher.Status) || vd.Voucher.Status == "Posted") && vd.Voucher.Status != "Rejected" && vd.Voucher.Status != "Cancelled" && vd.Voucher.VoucherDate < rangeStart && !(vd.Voucher.VoucherDate > new DateTime(2026, 3, 31, 23, 59, 59) && vd.Voucher.VoucherNo != null && vd.Voucher.VoucherNo.StartsWith("PV-") && !vd.Voucher.VoucherNo.Contains("-AGT-") && !vd.Voucher.VoucherNo.Contains("-OP-") && !vd.Voucher.VoucherNo.Contains("-PIGMY-") && (vd.Voucher.VoucherNo.Contains("-IMP-") || vd.Voucher.VoucherNo.Contains("-BLK-"))));
                var priorCrQuery = _context.VoucherDetails.AsNoTracking()
                    .Where(vd => cashLedgerIds.Contains(vd.LedgerID) && vd.DrCr == "Cr" && vd.Voucher != null && (vd.Voucher.Status == "Approved" || string.IsNullOrEmpty(vd.Voucher.Status) || vd.Voucher.Status == "Posted") && vd.Voucher.Status != "Rejected" && vd.Voucher.Status != "Cancelled" && vd.Voucher.VoucherDate < rangeStart && !(vd.Voucher.VoucherDate > new DateTime(2026, 3, 31, 23, 59, 59) && vd.Voucher.VoucherNo != null && vd.Voucher.VoucherNo.StartsWith("PV-") && !vd.Voucher.VoucherNo.Contains("-AGT-") && !vd.Voucher.VoucherNo.Contains("-OP-") && !vd.Voucher.VoucherNo.Contains("-PIGMY-") && (vd.Voucher.VoucherNo.Contains("-IMP-") || vd.Voucher.VoucherNo.Contains("-BLK-"))));

                if (fyBaseline.BaselineStartDate.HasValue)
                {
                    priorDrQuery = priorDrQuery.Where(vd => vd.Voucher != null && vd.Voucher.VoucherDate >= fyBaseline.BaselineStartDate.Value);
                    priorCrQuery = priorCrQuery.Where(vd => vd.Voucher != null && vd.Voucher.VoucherDate >= fyBaseline.BaselineStartDate.Value);
                }

                if (branchId.HasValue && branchId.Value > 0)
                {
                    priorDrQuery = priorDrQuery.Where(vd => vd.Voucher != null && vd.Voucher.BranchID == branchId.Value);
                    priorCrQuery = priorCrQuery.Where(vd => vd.Voucher != null && vd.Voucher.BranchID == branchId.Value);
                }

                decimal priorDr = await priorDrQuery.SumAsync(vd => (decimal?)vd.Amount) ?? 0m;
                decimal priorCr = await priorCrQuery.SumAsync(vd => (decimal?)vd.Amount) ?? 0m;
                baseOpeningBalance += (priorDr - priorCr);
            }

            // Load ALL vouchers for the entire range in one query
            var vouchersQuery = _context.Vouchers.AsNoTracking()
                .AsSplitQuery()
                .Include(v => v.Branch)
                .Include(v => v.VoucherDetails).ThenInclude(vd => vd.Ledger)
                .Include(v => v.VoucherDetails).ThenInclude(vd => vd.Customer)
                .Include(v => v.VoucherDetails).ThenInclude(vd => vd.Member).ThenInclude(m => m!.Customer)
                .Where(v => v.VoucherDate >= rangeStart 
                         && v.VoucherDate <= rangeEnd
                         && v.VoucherType != "Opening Balance"
                         && v.VoucherType != "Opening"
                         && !(v.VoucherDate > new DateTime(2026, 3, 31, 23, 59, 59) && v.VoucherNo != null && v.VoucherNo.StartsWith("PV-") && !v.VoucherNo.Contains("-AGT-") && !v.VoucherNo.Contains("-OP-") && !v.VoucherNo.Contains("-PIGMY-") && (v.VoucherNo.Contains("-IMP-") || v.VoucherNo.Contains("-BLK-")))
                         && !(v.VoucherDate <= new DateTime(2026, 3, 31, 23, 59, 59) && ((v.VoucherNo != null && v.VoucherNo.Contains("-OP-")) || (v.Narration != null && v.Narration.Contains("जुनी प्रणाली स्थलांतर")))) && (v.Narration == null || (!v.Narration.Contains("Opening Balance") && !v.Narration.Contains("आरंभीची शिल्लक"))));

            if (statusFilter == "pending" || statusFilter == "draft" || statusFilter == "unposted")
            {
                vouchersQuery = vouchersQuery.Where(v => v.Status == "Pending" || string.IsNullOrEmpty(v.Status));
            }
            else if (statusFilter == "all" || statusFilter == "both")
            {
                vouchersQuery = vouchersQuery.Where(v => v.Status != "Rejected" && v.Status != "Cancelled");
            }
            else
            {
                vouchersQuery = vouchersQuery.Where(v => (v.Status == "Approved" || string.IsNullOrEmpty(v.Status) || v.Status == "Posted") && v.Status != "Rejected" && v.Status != "Cancelled");
            }

            if (branchId.HasValue && branchId.Value > 0)
            {
                vouchersQuery = vouchersQuery.Where(v => v.BranchID == branchId.Value);
            }
            var allVouchers = await vouchersQuery.ToListAsync();

            // Load unvouchered loan disbursements and collections for the range ONLY when explicitly requesting unposted/draft or all entries (कच्ची रोजकीर्द / सर्व)
            var allUnvoucheredDisb = new List<LoanDisbursement>();
            var allUnvoucheredCols = new List<LoanCollection>();

            bool includeUnvoucheredBatch = (statusFilter == "all" || statusFilter == "both" || statusFilter == "pending" || statusFilter == "draft" || statusFilter == "unposted");
            if (includeUnvoucheredBatch)
            {
                var unvoucheredDisbQuery = _context.LoanDisbursements.AsNoTracking()
                    .Where(ld => ld.LoanAccount != null 
                              && ld.DisbursementDate >= rangeStart 
                              && ld.DisbursementDate <= rangeEnd
                              && !ld.VoucherID.HasValue
                              && ld.PaymentMode != "Opening Balance"
                              && (ld.Remarks == null || (!ld.Remarks.Contains("Opening Balance") && !ld.Remarks.Contains("मागील येणे"))));
                if (branchId.HasValue && branchId.Value > 0)
                {
                    unvoucheredDisbQuery = unvoucheredDisbQuery.Where(ld => (ld.BranchID != 0 ? ld.BranchID : (ld.LoanAccount != null ? ld.LoanAccount.BranchID : 1)) == branchId.Value);
                }
                allUnvoucheredDisb = await unvoucheredDisbQuery
                    .AsSplitQuery()
                    .Include(ld => ld.LoanAccount!).ThenInclude(la => la!.Customer)
                    .Include(ld => ld.LoanAccount!).ThenInclude(la => la!.Member).ThenInclude(m => m!.Customer)
                    .Include(ld => ld.LoanAccount!).ThenInclude(la => la!.LoanRate)
                    .ToListAsync();

                var unvoucheredColQuery = _context.LoanCollections.AsNoTracking()
                    .Where(lc => lc.LoanAccount != null && lc.CollectionDate >= rangeStart && lc.CollectionDate <= rangeEnd
                              && !lc.VoucherID.HasValue);
                if (branchId.HasValue && branchId.Value > 0)
                {
                    unvoucheredColQuery = unvoucheredColQuery.Where(lc => (lc.BranchID != 0 ? lc.BranchID : (lc.LoanAccount != null ? lc.LoanAccount.BranchID : 1)) == branchId.Value);
                }
                allUnvoucheredCols = await unvoucheredColQuery
                    .AsSplitQuery()
                    .Include(lc => lc.LoanAccount!).ThenInclude(la => la!.Customer)
                    .Include(lc => lc.LoanAccount!).ThenInclude(la => la!.Member).ThenInclude(m => m!.Customer)
                    .Include(lc => lc.LoanAccount!).ThenInclude(la => la!.LoanRate)
                    .Include(lc => lc.Fees!).ThenInclude(f => f.Ledger)
                    .ToListAsync();
            }

            Helpers.LegacyDaybookHelper.VoucherAccountContext? legacyAccountCtx = isLegacyMode
                ? await Helpers.LegacyDaybookHelper.BuildVoucherAccountContextAsync(_context, allVouchers, ledgers)
                : null;

            var defaultLoanLedger = ledgers.FirstOrDefault(l => l.LedgerName.Contains("कर्ज") || l.LedgerName.Contains("Loan") || l.LedgerName.Contains("मुद्दल")) ?? ledgers.FirstOrDefault();
            var defaultInterestLedger = ledgers.FirstOrDefault(l => l.LedgerName.Contains("कर्ज व्याज") || l.LedgerName.Contains("व्याज जमा") || l.LedgerName.Contains("Interest")) ?? defaultLoanLedger;

            // Group data by date
            var vouchersByDate = allVouchers.GroupBy(v => v.VoucherDate.Date).ToDictionary(g => g.Key, g => g.ToList());
            var disbByDate = allUnvoucheredDisb.GroupBy(ld => ld.DisbursementDate.Date).ToDictionary(g => g.Key, g => g.ToList());
            var colsByDate = allUnvoucheredCols.GroupBy(lc => lc.CollectionDate.Date).ToDictionary(g => g.Key, g => g.ToList());

            var batchResponse = new DaybookBatchResponseDto();
            decimal runningOpeningBalance = baseOpeningBalance;

            // Iterate through each date in range
            for (var currentDate = rangeStart.Date; currentDate <= rangeEnd.Date; currentDate = currentDate.AddDays(1))
            {
                var jamaGroups = new Dictionary<int, DaybookGroupDto>();
                var naveGroups = new Dictionary<int, DaybookGroupDto>();

                // Process vouchers for this date
                if (vouchersByDate.TryGetValue(currentDate, out var dayVouchers))
                {
                    foreach (var v in dayVouchers)
                    {
                        var cashDetail = v.VoucherDetails.FirstOrDefault(vd => cashLedgerIds.Contains(vd.LedgerID));
                        decimal cashAmountInVoucher = cashDetail?.Amount ?? 0m;
                        string cashDrCr = cashDetail?.DrCr ?? "";

                        var nonCashDetails = v.VoucherDetails.Where(vd => !cashLedgerIds.Contains(vd.LedgerID)).ToList();
                        bool isPureCashPremature = IsPureCashPrematureReversalVoucher(v, cashLedgerIds);
                        Dictionary<VoucherDetail, decimal>? cashAllocMap = null;
                        if (!isPureCashPremature && cashDetail != null)
                        {
                            var targetLines = cashDrCr == "Cr"
                                ? nonCashDetails.Where(vd => vd.DrCr == "Dr").ToList()
                                : nonCashDetails.Where(vd => vd.DrCr == "Cr").ToList();
                            cashAllocMap = AllocateExactProportionalCash(targetLines, cashAmountInVoucher);
                        }

                        foreach (var vd in nonCashDetails)
                        {
                            var targetDict = vd.DrCr == "Cr" ? jamaGroups : naveGroups;

                            if (!targetDict.ContainsKey(vd.LedgerID))
                            {
                                targetDict[vd.LedgerID] = new DaybookGroupDto
                                {
                                    LedgerId = vd.LedgerID,
                                    LedgerName = vd.Ledger?.LedgerName ?? "Unknown",
                                    Entries = new List<DaybookEntryDto>()
                                };
                            }

                            var group = targetDict[vd.LedgerID];

                            string fallbackNarration = string.IsNullOrWhiteSpace(v.Narration) ? (v.VoucherType ?? "") : v.Narration;
                            Helpers.LegacyDaybookHelper.FormattedLegacyLine? legacyFmt = isLegacyMode && legacyAccountCtx != null
                                ? Helpers.LegacyDaybookHelper.FormatLegacyEntry(v, vd, fallbackNarration, legacyAccountCtx)
                                : null;
                            string narration = legacyFmt != null
                                ? legacyFmt.Narration
                                : FormatVoucherPartyNarration(vd, fallbackNarration);

                            decimal cashAmt = 0m;
                            decimal transferAmt = 0m;

                            if (isPureCashPremature)
                            {
                                cashAmt = vd.Amount;
                                transferAmt = 0m;
                            }
                            else if (cashDetail == null)
                            {
                                // Pure Transfer / Journal Voucher
                                transferAmt = vd.Amount;
                            }
                            else if (cashDrCr == "Cr")
                            {
                                // Payment Voucher: Cash is being paid out
                                if (vd.DrCr == "Dr")
                                {
                                    cashAmt = cashAllocMap != null && cashAllocMap.TryGetValue(vd, out var aDr) ? aDr : 0m;
                                    transferAmt = Math.Round(vd.Amount - cashAmt, 2);
                                }
                                else
                                {
                                    // Deduction inside Payment voucher
                                    transferAmt = vd.Amount;
                                }
                            }
                            else // cashDrCr == "Dr"
                            {
                                // Receipt Voucher: Cash is being received
                                if (vd.DrCr == "Cr")
                                {
                                    cashAmt = cashAllocMap != null && cashAllocMap.TryGetValue(vd, out var aCr) ? aCr : 0m;
                                    transferAmt = Math.Round(vd.Amount - cashAmt, 2);
                                }
                                else
                                {
                                    // Debit side inside Receipt voucher
                                    transferAmt = vd.Amount;
                                }
                            }

                            int? customerBranch = vd.Customer?.BranchID ?? vd.Member?.Customer?.BranchID ?? vd.Member?.BranchID;
                            bool isCrossBranch = customerBranch.HasValue && customerBranch.Value > 0 && customerBranch.Value != v.BranchID;

                            var entry = new DaybookEntryDto
                            {
                                Narration = isCrossBranch && !narration.Contains("आंतर-शाखा")
                                    ? $"{narration} [आंतर-शाखा: मूळ शाखा #{customerBranch}]"
                                    : narration,
                                VoucherNo = isLegacyMode
                                    ? Helpers.LegacyDaybookHelper.FormatShortVoucherNo(v.VoucherNo)
                                    : (v.VoucherNo ?? ""),
                                FullVoucherNo = isLegacyMode ? (v.VoucherNo ?? "") : null,
                                DisplayCustomerNo = legacyFmt?.DisplayCustomerNo,
                                DisplayAccountNo = legacyFmt?.DisplayAccountNo,
                                IsLegacyCustomerNo = legacyFmt?.IsLegacyCustomerNo ?? false,
                                IsLegacyAccountNo = legacyFmt?.IsLegacyAccountNo ?? false,
                                CashAmount = Math.Round(cashAmt, 2),
                                TransferAmount = Math.Round(transferAmt, 2),
                                Status = v.Status ?? "Pending",
                                BranchId = v.BranchID,
                                BranchName = v.Branch?.BranchName,
                                IsCrossBranch = isCrossBranch,
                                HomeBranchId = customerBranch
                            };

                            group.TotalCash += entry.CashAmount;
                            group.TotalTransfer += entry.TransferAmount;
                            group.Entries.Add(entry);
                        }
                    }
                }

                // Process unvouchered disbursements and collections for this date
                if (statusFilter == "all" || statusFilter == "both" || statusFilter == "pending" || statusFilter == "draft" || statusFilter == "unposted")
                {
                    if (disbByDate.TryGetValue(currentDate, out var dayDisb))
                    {
                        foreach (var ld in dayDisb)
                        {
                            int lId = ld.LoanAccount?.LoanRate?.LoanLedgerID ?? defaultLoanLedger?.LedgerID ?? 0;
                            if (lId == 0) continue;
                            string lName = ledgers.FirstOrDefault(l => l.LedgerID == lId)?.LedgerName ?? "कर्ज खाते (Loan Account)";

                            if (!naveGroups.ContainsKey(lId))
                            {
                                naveGroups[lId] = new DaybookGroupDto
                                {
                                    LedgerId = lId,
                                    LedgerName = lName,
                                    Entries = new List<DaybookEntryDto>()
                                };
                            }

                            var group = naveGroups[lId];
                            var member = ld.LoanAccount?.Member;
                            string stdDisbNarration = member?.Customer != null 
                                ? $"{member.MemberCode}-{member.Customer.FirstName} {member.Customer.LastName}".Trim() 
                                : (member != null ? $"{member.MemberCode}" : $"Loan Disbursed (A/C: {ld.LoanAccount?.LoanAccountNo})");
                            var legacyDisbFmt = isLegacyMode
                                ? Helpers.LegacyDaybookHelper.FormatUnvoucheredLoanLine(ld.LoanAccount, stdDisbNarration)
                                : null;
                            string narration = legacyDisbFmt != null ? legacyDisbFmt.Narration : stdDisbNarration;
                            string rawDisbVch = "DISB-" + ld.LoanDisbursementID;

                            int disbBranch = ld.BranchID != 0 ? ld.BranchID : (ld.LoanAccount?.BranchID ?? 1);
                            int? accBranch = ld.LoanAccount?.BranchID;
                            bool isCrossBranch = accBranch.HasValue && accBranch.Value > 0 && accBranch.Value != disbBranch;

                            bool isCash = ld.PaymentMode == "Cash";
                            var entry = new DaybookEntryDto
                            {
                                Narration = isCrossBranch && !narration.Contains("आंतर-शाखा")
                                    ? $"{narration} [आंतर-शाखा: मूळ शाखा #{accBranch}]"
                                    : narration,
                                VoucherNo = isLegacyMode ? Helpers.LegacyDaybookHelper.FormatShortVoucherNo(rawDisbVch) : rawDisbVch,
                                FullVoucherNo = isLegacyMode ? rawDisbVch : null,
                                DisplayCustomerNo = legacyDisbFmt?.DisplayCustomerNo,
                                DisplayAccountNo = legacyDisbFmt?.DisplayAccountNo,
                                IsLegacyCustomerNo = legacyDisbFmt?.IsLegacyCustomerNo ?? false,
                                IsLegacyAccountNo = legacyDisbFmt?.IsLegacyAccountNo ?? false,
                                CashAmount = isCash ? ld.DisbursementAmount : 0,
                                TransferAmount = isCash ? 0 : ld.DisbursementAmount,
                                Status = "Direct",
                                BranchId = disbBranch,
                                IsCrossBranch = isCrossBranch,
                                HomeBranchId = accBranch
                            };
                            group.TotalCash += entry.CashAmount;
                            group.TotalTransfer += entry.TransferAmount;
                            group.Entries.Add(entry);
                        }
                    }

                    // Process unvouchered collections for this date
                    if (colsByDate.TryGetValue(currentDate, out var dayCols))
                    {
                        foreach (var lc in dayCols)
                        {
                            var member = lc.LoanAccount?.Member;
                            string stdColNarration = member?.Customer != null 
                                ? $"{member.MemberCode}-{member.Customer.FirstName} {member.Customer.LastName}".Trim() 
                                : (member != null ? $"{member.MemberCode}" : $"Loan Collection (Rect: {lc.ReceiptNo})");
                            var legacyColFmt = isLegacyMode
                                ? Helpers.LegacyDaybookHelper.FormatUnvoucheredLoanLine(lc.LoanAccount, stdColNarration)
                                : null;
                            string memberNarration = legacyColFmt != null ? legacyColFmt.Narration : stdColNarration;
                            string rawColVch = lc.ReceiptNo ?? ("REC-" + lc.LoanCollectionID);
                            string effColVch = isLegacyMode ? Helpers.LegacyDaybookHelper.FormatShortVoucherNo(rawColVch) : rawColVch;
                            bool isCash = lc.PaymentMode == "Cash";
                            int colBranch = lc.BranchID != 0 ? lc.BranchID : (lc.LoanAccount?.BranchID ?? 1);
                            int? accBranch = lc.HomeBranchID ?? lc.LoanAccount?.BranchID;
                            bool isCrossBranch = lc.IsCrossBranch || (accBranch.HasValue && accBranch.Value > 0 && accBranch.Value != colBranch);

                            if (lc.PrincipalCollected > 0)
                            {
                                int lId = lc.LoanAccount?.LoanRate?.LoanLedgerID ?? defaultLoanLedger?.LedgerID ?? 0;
                                if (lId > 0)
                                {
                                    string lName = ledgers.FirstOrDefault(l => l.LedgerID == lId)?.LedgerName ?? "कर्ज खाते (Loan Account)";
                                    if (!jamaGroups.ContainsKey(lId))
                                    {
                                        jamaGroups[lId] = new DaybookGroupDto
                                        {
                                            LedgerId = lId,
                                            LedgerName = lName,
                                            Entries = new List<DaybookEntryDto>()
                                        };
                                    }
                                    var group = jamaGroups[lId];
                                    var entry = new DaybookEntryDto
                                    {
                                        Narration = isCrossBranch && !memberNarration.Contains("आंतर-शाखा")
                                            ? $"{memberNarration} [आंतर-शाखा: मूळ शाखा #{accBranch}]"
                                            : memberNarration,
                                        VoucherNo = effColVch,
                                        FullVoucherNo = isLegacyMode ? rawColVch : null,
                                        DisplayCustomerNo = legacyColFmt?.DisplayCustomerNo,
                                        DisplayAccountNo = legacyColFmt?.DisplayAccountNo,
                                        IsLegacyCustomerNo = legacyColFmt?.IsLegacyCustomerNo ?? false,
                                        IsLegacyAccountNo = legacyColFmt?.IsLegacyAccountNo ?? false,
                                        CashAmount = isCash ? lc.PrincipalCollected : 0,
                                        TransferAmount = isCash ? 0 : lc.PrincipalCollected,
                                        Status = "Direct",
                                        BranchId = colBranch,
                                        IsCrossBranch = isCrossBranch,
                                        HomeBranchId = accBranch
                                    };
                                    group.TotalCash += entry.CashAmount;
                                    group.TotalTransfer += entry.TransferAmount;
                                    group.Entries.Add(entry);
                                }
                            }

                            if (lc.ReceivableInterestCollected > 0)
                            {
                                int rId = lc.LoanAccount?.LoanRate?.ReceivableInterestLedgerID ?? lc.LoanAccount?.LoanRate?.InterestLedgerID ?? defaultInterestLedger?.LedgerID ?? 0;
                                if (rId > 0)
                                {
                                    string rName = ledgers.FirstOrDefault(l => l.LedgerID == rId)?.LedgerName ?? "कर्ज येणे व्याज (Loan Interest Receivable)";
                                    if (!jamaGroups.ContainsKey(rId))
                                    {
                                        jamaGroups[rId] = new DaybookGroupDto
                                        {
                                            LedgerId = rId,
                                            LedgerName = rName,
                                            Entries = new List<DaybookEntryDto>()
                                        };
                                    }
                                    var group = jamaGroups[rId];
                                    var entry = new DaybookEntryDto
                                    {
                                        Narration = isCrossBranch && !memberNarration.Contains("आंतर-शाखा")
                                            ? $"{memberNarration} [आंतर-शाखा: मूळ शाखा #{accBranch}]"
                                            : memberNarration,
                                        VoucherNo = effColVch,
                                        FullVoucherNo = isLegacyMode ? rawColVch : null,
                                        DisplayCustomerNo = legacyColFmt?.DisplayCustomerNo,
                                        DisplayAccountNo = legacyColFmt?.DisplayAccountNo,
                                        IsLegacyCustomerNo = legacyColFmt?.IsLegacyCustomerNo ?? false,
                                        IsLegacyAccountNo = legacyColFmt?.IsLegacyAccountNo ?? false,
                                        CashAmount = isCash ? lc.ReceivableInterestCollected : 0,
                                        TransferAmount = isCash ? 0 : lc.ReceivableInterestCollected,
                                        Status = "Direct",
                                        BranchId = colBranch,
                                        IsCrossBranch = isCrossBranch,
                                        HomeBranchId = accBranch
                                    };
                                    group.TotalCash += entry.CashAmount;
                                    group.TotalTransfer += entry.TransferAmount;
                                    group.Entries.Add(entry);
                                }
                            }

                            if (lc.InterestCollected + lc.PenaltyInterestCollected > 0)
                            {
                                int iId = lc.LoanAccount?.LoanRate?.InterestLedgerID ?? defaultInterestLedger?.LedgerID ?? 0;
                                if (iId > 0)
                                {
                                    string iName = ledgers.FirstOrDefault(l => l.LedgerID == iId)?.LedgerName ?? "कर्ज व्याज जमा (Loan Interest)";
                                    if (!jamaGroups.ContainsKey(iId))
                                    {
                                        jamaGroups[iId] = new DaybookGroupDto
                                        {
                                            LedgerId = iId,
                                            LedgerName = iName,
                                            Entries = new List<DaybookEntryDto>()
                                        };
                                    }
                                    var group = jamaGroups[iId];
                                    decimal intAmt = lc.InterestCollected + lc.PenaltyInterestCollected;
                                    var entry = new DaybookEntryDto
                                    {
                                        Narration = isCrossBranch && !memberNarration.Contains("आंतर-शाखा")
                                            ? $"{memberNarration} [आंतर-शाखा: मूळ शाखा #{accBranch}]"
                                            : memberNarration,
                                        VoucherNo = effColVch,
                                        FullVoucherNo = isLegacyMode ? rawColVch : null,
                                        DisplayCustomerNo = legacyColFmt?.DisplayCustomerNo,
                                        DisplayAccountNo = legacyColFmt?.DisplayAccountNo,
                                        IsLegacyCustomerNo = legacyColFmt?.IsLegacyCustomerNo ?? false,
                                        IsLegacyAccountNo = legacyColFmt?.IsLegacyAccountNo ?? false,
                                        CashAmount = isCash ? intAmt : 0,
                                        TransferAmount = isCash ? 0 : intAmt,
                                        Status = "Direct",
                                        BranchId = colBranch,
                                        IsCrossBranch = isCrossBranch,
                                        HomeBranchId = accBranch
                                    };
                                    group.TotalCash += entry.CashAmount;
                                    group.TotalTransfer += entry.TransferAmount;
                                    group.Entries.Add(entry);
                                }
                            }

                            if (lc.Fees != null)
                            {
                                foreach (var fee in lc.Fees.Where(f => f.Amount > 0 && f.LedgerID > 0))
                                {
                                    string feeLedgerName = fee.Ledger?.LedgerName
                                        ?? ledgers.FirstOrDefault(l => l.LedgerID == fee.LedgerID)?.LedgerName
                                        ?? $"इतर वसूल #{fee.LedgerID}";
                                    AddUnvoucheredLoanCreditEntry(
                                        jamaGroups,
                                        fee.LedgerID,
                                        feeLedgerName,
                                        memberNarration,
                                        effColVch,
                                        isLegacyMode ? rawColVch : null,
                                        legacyColFmt,
                                        isCash,
                                        fee.Amount,
                                        colBranch,
                                        accBranch,
                                        isCrossBranch);
                                }
                            }
                        }
                    }
                }

                // Build day response
                var dayResponse = new DaybookResponseDto
                {
                    OpeningBalance = runningOpeningBalance,
                    Receipts = jamaGroups.Values.OrderBy(g => g.LedgerId).ToList(),
                    Payments = naveGroups.Values.OrderBy(g => g.LedgerId).ToList(),
                    VoucherStatus = statusFilter,
                    IsDraft = (statusFilter == "pending" || statusFilter == "draft" || statusFilter == "unposted")
                };

                dayResponse.TotalReceiptsCash = dayResponse.Receipts.Sum(g => g.TotalCash);
                dayResponse.TotalReceiptsTransfer = dayResponse.Receipts.Sum(g => g.TotalTransfer);
                dayResponse.TotalPaymentsCash = dayResponse.Payments.Sum(g => g.TotalCash);
                dayResponse.TotalPaymentsTransfer = dayResponse.Payments.Sum(g => g.TotalTransfer);
                dayResponse.ClosingBalance = runningOpeningBalance + dayResponse.TotalReceiptsCash - dayResponse.TotalPaymentsCash;

                bool hasTransactions = dayResponse.TotalReceiptsCash > 0 || dayResponse.TotalPaymentsCash > 0
                    || dayResponse.TotalReceiptsTransfer > 0 || dayResponse.TotalPaymentsTransfer > 0
                    || dayResponse.Receipts.Count > 0 || dayResponse.Payments.Count > 0;

                // Include day if it has transactions or if it's a single-day query
                if (hasTransactions || rangeStart.Date == rangeEnd.Date)
                {
                    batchResponse.Days.Add(new DaybookDayDto
                    {
                        Date = currentDate.ToString("yyyy-MM-dd"),
                        Data = dayResponse
                    });
                }

                // Carry forward closing balance as next day's opening
                runningOpeningBalance = dayResponse.ClosingBalance;
            }

            return Ok(batchResponse);
        }

        [HttpGet("DaybookSummary")]
        public async Task<ActionResult<DaybookSummaryResponseDto>> GetDaybookSummary([FromQuery] DateTime date, [FromQuery] DateTime? toDate, [FromQuery] int? branchId, [FromQuery] string? voucherStatus = "approved")
        {
            DateTime startDate = DateTime.SpecifyKind(date.Date, DateTimeKind.Unspecified);
            DateTime endDate = ResolveExplicitDaybookRangeEnd(startDate, toDate);
            string statusFilter = (voucherStatus ?? "approved").Trim().ToLower();

            var ledgers = await _context.Ledgers.AsNoTracking().Include(l => l.AccountGroup).ToListAsync();
            var groups = await _context.AccountGroups.AsNoTracking().ToListAsync();
            
            // Match cash ledgers scoped to the requested branch (or all cash ledgers for consolidated view)
            var cashLedgerIds = await Helpers.CashLedgerHelper.GetCashLedgerIdsForBranchAsync(_context, branchId);
            var fyBaseline = await Helpers.FinancialYearBaselineHelper.ResolveBaselineAsync(_context, startDate, branchId: branchId);
            var obMap = await GetBranchLedgerOpeningBalanceMapAsync(branchId, preResolvedBaseline: fyBaseline);

            // Calculate Opening Balance for Cash across matched cash ledgers
            decimal openingBalance = 0;
            var cashLedgersList = ledgers.Where(l => cashLedgerIds.Contains(l.LedgerID)).ToList();
            foreach (var cl in cashLedgersList)
            {
                if (obMap.TryGetValue(cl.LedgerID, out var obEntry))
                {
                    openingBalance += (obEntry.Dr - obEntry.Cr);
                }
            }

            if (cashLedgerIds.Count > 0)
            {
                var priorDrQuery = _context.VoucherDetails.AsNoTracking()
                    .Where(vd => cashLedgerIds.Contains(vd.LedgerID) && vd.DrCr == "Dr" && vd.Voucher != null && (vd.Voucher.Status == "Approved" || string.IsNullOrEmpty(vd.Voucher.Status) || vd.Voucher.Status == "Posted") && vd.Voucher.Status != "Rejected" && vd.Voucher.Status != "Cancelled" && vd.Voucher.VoucherDate < startDate && !(vd.Voucher.VoucherDate > new DateTime(2026, 3, 31, 23, 59, 59) && vd.Voucher.VoucherNo != null && vd.Voucher.VoucherNo.StartsWith("PV-") && !vd.Voucher.VoucherNo.Contains("-AGT-") && !vd.Voucher.VoucherNo.Contains("-OP-") && !vd.Voucher.VoucherNo.Contains("-PIGMY-") && (vd.Voucher.VoucherNo.Contains("-IMP-") || vd.Voucher.VoucherNo.Contains("-BLK-"))));
                var priorCrQuery = _context.VoucherDetails.AsNoTracking()
                    .Where(vd => cashLedgerIds.Contains(vd.LedgerID) && vd.DrCr == "Cr" && vd.Voucher != null && (vd.Voucher.Status == "Approved" || string.IsNullOrEmpty(vd.Voucher.Status) || vd.Voucher.Status == "Posted") && vd.Voucher.Status != "Rejected" && vd.Voucher.Status != "Cancelled" && vd.Voucher.VoucherDate < startDate && !(vd.Voucher.VoucherDate > new DateTime(2026, 3, 31, 23, 59, 59) && vd.Voucher.VoucherNo != null && vd.Voucher.VoucherNo.StartsWith("PV-") && !vd.Voucher.VoucherNo.Contains("-AGT-") && !vd.Voucher.VoucherNo.Contains("-OP-") && !vd.Voucher.VoucherNo.Contains("-PIGMY-") && (vd.Voucher.VoucherNo.Contains("-IMP-") || vd.Voucher.VoucherNo.Contains("-BLK-"))));

                if (fyBaseline.BaselineStartDate.HasValue)
                {
                    priorDrQuery = priorDrQuery.Where(vd => vd.Voucher != null && vd.Voucher.VoucherDate >= fyBaseline.BaselineStartDate.Value);
                    priorCrQuery = priorCrQuery.Where(vd => vd.Voucher != null && vd.Voucher.VoucherDate >= fyBaseline.BaselineStartDate.Value);
                }

                if (branchId.HasValue && branchId.Value > 0)
                {
                    priorDrQuery = priorDrQuery.Where(vd => vd.Voucher != null && vd.Voucher.BranchID == branchId.Value);
                    priorCrQuery = priorCrQuery.Where(vd => vd.Voucher != null && vd.Voucher.BranchID == branchId.Value);
                }

                decimal priorDr = await priorDrQuery.SumAsync(vd => (decimal?)vd.Amount) ?? 0m;
                decimal priorCr = await priorCrQuery.SumAsync(vd => (decimal?)vd.Amount) ?? 0m;

                openingBalance += (priorDr - priorCr);
            }

            var vouchersQuery = _context.Vouchers.AsNoTracking()
                .AsSplitQuery()
                .Include(v => v.Branch)
                .Include(v => v.VoucherDetails).ThenInclude(vd => vd.Ledger)
                .Include(v => v.VoucherDetails).ThenInclude(vd => vd.Customer)
                .Include(v => v.VoucherDetails).ThenInclude(vd => vd.Member).ThenInclude(m => m!.Customer)
                .Where(v => v.VoucherDate >= startDate 
                         && v.VoucherDate <= endDate
                         && v.VoucherType != "Opening Balance"
                         && v.VoucherType != "Opening"
                         && !(v.VoucherDate > new DateTime(2026, 3, 31, 23, 59, 59) && v.VoucherNo != null && v.VoucherNo.StartsWith("PV-") && !v.VoucherNo.Contains("-AGT-") && !v.VoucherNo.Contains("-OP-") && !v.VoucherNo.Contains("-PIGMY-") && (v.VoucherNo.Contains("-IMP-") || v.VoucherNo.Contains("-BLK-")))
                         && !(v.VoucherDate <= new DateTime(2026, 3, 31, 23, 59, 59) && ((v.VoucherNo != null && v.VoucherNo.Contains("-OP-")) || (v.Narration != null && v.Narration.Contains("जुनी प्रणाली स्थलांतर")))) && (v.Narration == null || (!v.Narration.Contains("Opening Balance") && !v.Narration.Contains("आरंभीची शिल्लक"))));

            if (statusFilter == "pending" || statusFilter == "draft" || statusFilter == "unposted")
            {
                vouchersQuery = vouchersQuery.Where(v => v.Status == "Pending" || string.IsNullOrEmpty(v.Status));
            }
            else if (statusFilter == "all" || statusFilter == "both")
            {
                vouchersQuery = vouchersQuery.Where(v => v.Status != "Rejected" && v.Status != "Cancelled");
            }
            else
            {
                vouchersQuery = vouchersQuery.Where(v => (v.Status == "Approved" || string.IsNullOrEmpty(v.Status) || v.Status == "Posted") && v.Status != "Rejected" && v.Status != "Cancelled");
            }
            
            if (branchId.HasValue && branchId.Value > 0)
            {
                vouchersQuery = vouchersQuery.Where(v => v.BranchID == branchId.Value);
            }
            var vouchers = await vouchersQuery.ToListAsync();

            var ledgerSummaries = new Dictionary<int, DaybookSummaryLedgerDto>();

            foreach (var v in vouchers)
            {
                var cashDetail = v.VoucherDetails.FirstOrDefault(vd => cashLedgerIds.Contains(vd.LedgerID));
                decimal cashAmountInVoucher = v.VoucherDetails.Where(vd => cashLedgerIds.Contains(vd.LedgerID)).Sum(vd => vd.Amount);
                string cashDrCr = cashDetail?.DrCr ?? "";
                var nonCashDetails = v.VoucherDetails.Where(vd => !cashLedgerIds.Contains(vd.LedgerID)).ToList();
                decimal totalNonCashDr = nonCashDetails.Where(vd => vd.DrCr == "Dr").Sum(vd => vd.Amount);
                decimal totalNonCashCr = nonCashDetails.Where(vd => vd.DrCr == "Cr").Sum(vd => vd.Amount);
                bool isPureCashPremature = IsPureCashPrematureReversalVoucher(v, cashLedgerIds);

                foreach (var vd in nonCashDetails)
                {
                    if (!ledgerSummaries.ContainsKey(vd.LedgerID))
                    {
                        var l = ledgers.FirstOrDefault(x => x.LedgerID == vd.LedgerID);
                        ledgerSummaries[vd.LedgerID] = new DaybookSummaryLedgerDto
                        {
                            LedgerId = vd.LedgerID,
                            LedgerName = l?.LedgerName ?? "Unknown"
                        };
                    }

                    var summary = ledgerSummaries[vd.LedgerID];
                    
                    if (!string.IsNullOrEmpty(v.VoucherNo))
                    {
                        if (string.IsNullOrEmpty(summary.VoucherNo))
                        {
                            summary.VoucherNo = v.VoucherNo;
                        }
                        else
                        {
                            var existingVouchers = summary.VoucherNo.Split(new[] { ", " }, StringSplitOptions.RemoveEmptyEntries);
                            if (!existingVouchers.Contains(v.VoucherNo))
                            {
                                summary.VoucherNo += ", " + v.VoucherNo;
                            }
                        }
                    }

                    // Collect Member / Customer Details / Narration
                    string memInfo = FormatVoucherPartyNarration(vd, v.Narration ?? "");

                    if (!string.IsNullOrEmpty(memInfo))
                    {
                        if (string.IsNullOrEmpty(summary.MemberDetails))
                        {
                            summary.MemberDetails = memInfo;
                        }
                        else
                        {
                            var existingMems = summary.MemberDetails.Split(new[] { ", " }, StringSplitOptions.RemoveEmptyEntries);
                            if (!existingMems.Contains(memInfo))
                            {
                                summary.MemberDetails += ", " + memInfo;
                            }
                        }
                    }

                    var (cashAmt, transferAmt) = SplitVoucherDetailCashVsTransfer(
                        vd, cashDetail, cashDrCr, cashAmountInVoucher, totalNonCashDr, totalNonCashCr, isPureCashPremature);

                    if (vd.DrCr == "Cr") // Receipt (Jama)
                    {
                        summary.ReceiptCash += cashAmt;
                        summary.ReceiptTransfer += transferAmt;
                    }
                    else // Payment (Nave)
                    {
                        summary.PaymentCash += cashAmt;
                        summary.PaymentTransfer += transferAmt;
                    }
                }
            }

            // Include unvouchered Loan Disbursements and Collections into GetDaybookSummary ONLY when explicitly requesting unposted/draft or all entries (कच्ची रोजकीर्द / सर्व)
            bool includeUnvoucheredSummary = (statusFilter == "all" || statusFilter == "both" || statusFilter == "pending" || statusFilter == "draft" || statusFilter == "unposted");
            if (includeUnvoucheredSummary)
            {
                var existingVoucherIdsSummary = vouchers.Select(v => v.VoucherID).ToHashSet();
                var unvoucheredDisbQuerySummary = _context.LoanDisbursements.AsNoTracking()
                    .Include(ld => ld.LoanAccount!).ThenInclude(la => la!.Member).ThenInclude(m => m!.Customer)
                    .Include(ld => ld.LoanAccount!).ThenInclude(la => la!.LoanRate)
                    .Where(ld => ld.DisbursementDate >= startDate 
                              && ld.DisbursementDate <= endDate
                              && !ld.VoucherID.HasValue
                              && ld.PaymentMode != "Opening Balance"
                              && (ld.Remarks == null || (!ld.Remarks.Contains("Opening Balance") && !ld.Remarks.Contains("मागील येणे"))));
                if (branchId.HasValue && branchId.Value > 0)
                {
                    unvoucheredDisbQuerySummary = unvoucheredDisbQuerySummary.Where(ld => (ld.BranchID != 0 ? ld.BranchID : (ld.LoanAccount != null ? ld.LoanAccount.BranchID : 1)) == branchId.Value);
                }
                var unvoucheredDisbSummary = await unvoucheredDisbQuerySummary.ToListAsync();
                var defaultLoanLedgerSummary = ledgers.FirstOrDefault(l => l.LedgerName.Contains("कर्ज") || l.LedgerName.Contains("Loan") || l.LedgerName.Contains("मुद्दल")) ?? ledgers.FirstOrDefault();

                foreach (var ld in unvoucheredDisbSummary)
                {
                    int lId = ld.LoanAccount?.LoanRate?.LoanLedgerID ?? defaultLoanLedgerSummary?.LedgerID ?? 0;
                    if (lId == 0) continue;

                    if (!ledgerSummaries.ContainsKey(lId))
                    {
                        var l = ledgers.FirstOrDefault(x => x.LedgerID == lId);
                        ledgerSummaries[lId] = new DaybookSummaryLedgerDto
                        {
                            LedgerId = lId,
                            LedgerName = l?.LedgerName ?? "कर्ज खाते (Loan Account)"
                        };
                    }
                    var summary = ledgerSummaries[lId];
                    bool isCash = ld.PaymentMode == "Cash";
                    if (isCash) summary.PaymentCash += ld.DisbursementAmount;
                    else summary.PaymentTransfer += ld.DisbursementAmount;

                    var m = ld.LoanAccount?.Member;
                    if (m != null)
                    {
                        string mStr = m.Customer != null ? $"{m.MemberCode}-{m.Customer.FirstName} {m.Customer.LastName}".Trim() : $"{m.MemberCode}";
                        if (string.IsNullOrEmpty(summary.MemberDetails)) summary.MemberDetails = mStr;
                        else if (!summary.MemberDetails.Contains(mStr)) summary.MemberDetails += ", " + mStr;
                    }
                }

                // Include unvouchered Loan Collections into GetDaybookSummary (Receipt side)
                var unvoucheredColQuerySummary = _context.LoanCollections.AsNoTracking()
                    .AsSplitQuery()
                    .Include(lc => lc.LoanAccount!).ThenInclude(la => la!.Member).ThenInclude(m => m!.Customer)
                    .Include(lc => lc.LoanAccount!).ThenInclude(la => la!.LoanRate)
                    .Include(lc => lc.Fees!).ThenInclude(f => f.Ledger)
                    .Where(lc => lc.CollectionDate >= startDate && lc.CollectionDate <= endDate
                              && !lc.VoucherID.HasValue);
                if (branchId.HasValue && branchId.Value > 0)
                {
                    unvoucheredColQuerySummary = unvoucheredColQuerySummary.Where(lc => (lc.BranchID != 0 ? lc.BranchID : (lc.LoanAccount != null ? lc.LoanAccount.BranchID : 1)) == branchId.Value);
                }
                var unvoucheredColSummary = await unvoucheredColQuerySummary.ToListAsync();
                var defaultInterestLedgerSummary = ledgers.FirstOrDefault(l => l.LedgerName.Contains("कर्ज व्याज") || l.LedgerName.Contains("व्याज जमा") || l.LedgerName.Contains("Interest")) ?? defaultLoanLedgerSummary;

                foreach (var lc in unvoucheredColSummary)
                {
                    bool isCash = lc.PaymentMode == "Cash";
                    var m = lc.LoanAccount?.Member;
                    string mStr = m?.Customer != null ? $"{m.MemberCode}-{m.Customer.FirstName} {m.Customer.LastName}".Trim() : (m != null ? $"{m.MemberCode}" : "");

                    if (lc.PrincipalCollected > 0)
                    {
                        int lId = lc.LoanAccount?.LoanRate?.LoanLedgerID ?? defaultLoanLedgerSummary?.LedgerID ?? 0;
                        if (lId > 0)
                        {
                            if (!ledgerSummaries.ContainsKey(lId))
                            {
                                var l = ledgers.FirstOrDefault(x => x.LedgerID == lId);
                                ledgerSummaries[lId] = new DaybookSummaryLedgerDto
                                {
                                    LedgerId = lId,
                                    LedgerName = l?.LedgerName ?? "कर्ज खाते (Loan Account)"
                                };
                            }
                            var summary = ledgerSummaries[lId];
                            if (isCash) summary.ReceiptCash += lc.PrincipalCollected;
                            else summary.ReceiptTransfer += lc.PrincipalCollected;

                            if (!string.IsNullOrEmpty(mStr))
                            {
                                if (string.IsNullOrEmpty(summary.MemberDetails)) summary.MemberDetails = mStr;
                                else if (!summary.MemberDetails.Contains(mStr)) summary.MemberDetails += ", " + mStr;
                            }
                        }
                    }

                    if (lc.ReceivableInterestCollected > 0)
                    {
                        int rId = lc.LoanAccount?.LoanRate?.ReceivableInterestLedgerID ?? lc.LoanAccount?.LoanRate?.InterestLedgerID ?? defaultInterestLedgerSummary?.LedgerID ?? 0;
                        if (rId > 0)
                        {
                            if (!ledgerSummaries.ContainsKey(rId))
                            {
                                var l = ledgers.FirstOrDefault(x => x.LedgerID == rId);
                                ledgerSummaries[rId] = new DaybookSummaryLedgerDto
                                {
                                    LedgerId = rId,
                                    LedgerName = l?.LedgerName ?? "कर्ज येणे व्याज (Loan Interest Receivable)"
                                };
                            }
                            var summary = ledgerSummaries[rId];
                            if (isCash) summary.ReceiptCash += lc.ReceivableInterestCollected;
                            else summary.ReceiptTransfer += lc.ReceivableInterestCollected;

                            if (!string.IsNullOrEmpty(mStr))
                            {
                                if (string.IsNullOrEmpty(summary.MemberDetails)) summary.MemberDetails = mStr;
                                else if (!summary.MemberDetails.Contains(mStr)) summary.MemberDetails += ", " + mStr;
                            }
                        }
                    }

                    if (lc.InterestCollected + lc.PenaltyInterestCollected > 0)
                    {
                        int iId = lc.LoanAccount?.LoanRate?.InterestLedgerID ?? defaultInterestLedgerSummary?.LedgerID ?? 0;
                        if (iId > 0)
                        {
                            if (!ledgerSummaries.ContainsKey(iId))
                            {
                                var l = ledgers.FirstOrDefault(x => x.LedgerID == iId);
                                ledgerSummaries[iId] = new DaybookSummaryLedgerDto
                                {
                                    LedgerId = iId,
                                    LedgerName = l?.LedgerName ?? "कर्ज व्याज जमा (Loan Interest)"
                                };
                            }
                            var summary = ledgerSummaries[iId];
                            decimal intAmt = lc.InterestCollected + lc.PenaltyInterestCollected;
                            if (isCash) summary.ReceiptCash += intAmt;
                            else summary.ReceiptTransfer += intAmt;

                            if (!string.IsNullOrEmpty(mStr))
                            {
                                if (string.IsNullOrEmpty(summary.MemberDetails)) summary.MemberDetails = mStr;
                                else if (!summary.MemberDetails.Contains(mStr)) summary.MemberDetails += ", " + mStr;
                            }
                        }
                    }

                    if (lc.Fees != null)
                    {
                        foreach (var fee in lc.Fees.Where(f => f.Amount > 0 && f.LedgerID > 0))
                        {
                            string feeLedgerName = fee.Ledger?.LedgerName
                                ?? ledgers.FirstOrDefault(x => x.LedgerID == fee.LedgerID)?.LedgerName
                                ?? $"इतर वसूल #{fee.LedgerID}";
                            AddUnvoucheredLoanSummaryCreditEntry(ledgerSummaries, fee.LedgerID, feeLedgerName, isCash, fee.Amount, mStr);
                        }
                    }
                }
            }

            // Group by parent AccountGroup
            var groupSummaries = new Dictionary<int, DaybookSummaryGroupDto>();

            foreach (var ls in ledgerSummaries.Values)
            {
                var l = ledgers.FirstOrDefault(x => x.LedgerID == ls.LedgerId);
                int groupId = l?.GroupID ?? 0;
                
                // Find top-level or nearest parent group for grouping (simplified logic: just use its direct group or parent)
                var grp = groups.FirstOrDefault(g => g.GroupID == groupId);
                int effectiveGroupId = grp?.ParentGroupID ?? grp?.GroupID ?? 0;
                var effectiveGroup = groups.FirstOrDefault(g => g.GroupID == effectiveGroupId);
                string effectiveGroupName = effectiveGroup?.GroupName ?? "Other";

                if (!groupSummaries.ContainsKey(effectiveGroupId))
                {
                    groupSummaries[effectiveGroupId] = new DaybookSummaryGroupDto
                    {
                        GroupId = effectiveGroupId,
                        GroupName = effectiveGroupName,
                        Ledgers = new List<DaybookSummaryLedgerDto>()
                    };
                }

                groupSummaries[effectiveGroupId].Ledgers.Add(ls);
            }

            var response = new DaybookSummaryResponseDto
            {
                OpeningBalance = openingBalance,
                Groups = groupSummaries.Values.OrderBy(g => g.GroupId).ToList(),
                TotalReceiptsCash = ledgerSummaries.Values.Sum(l => l.ReceiptCash),
                TotalReceiptsTransfer = ledgerSummaries.Values.Sum(l => l.ReceiptTransfer),
                TotalPaymentsCash = ledgerSummaries.Values.Sum(l => l.PaymentCash),
                TotalPaymentsTransfer = ledgerSummaries.Values.Sum(l => l.PaymentTransfer),
                VoucherStatus = statusFilter,
                IsDraft = (statusFilter == "pending" || statusFilter == "draft" || statusFilter == "unposted")
            };

            response.ClosingBalance = openingBalance + response.TotalReceiptsCash - response.TotalPaymentsCash;

            return Ok(response);
        }

        [HttpGet("DaybookSummaryBatch")]
        public async Task<ActionResult<DaybookSummaryBatchResponseDto>> GetDaybookSummaryBatch([FromQuery] DateTime date, [FromQuery] DateTime? toDate, [FromQuery] int? branchId, [FromQuery] string? voucherStatus = "approved")
        {
            DateTime rangeStart = DateTime.SpecifyKind(date.Date, DateTimeKind.Unspecified);
            DateTime rangeEnd = ResolveExplicitDaybookRangeEnd(rangeStart, toDate);
            string statusFilter = (voucherStatus ?? "approved").Trim().ToLower();

            var ledgers = await _context.Ledgers.AsNoTracking().Include(l => l.AccountGroup).ToListAsync();
            var groups = await _context.AccountGroups.AsNoTracking().ToListAsync();

            // Match cash ledgers scoped to the requested branch (or all cash ledgers for consolidated view)
            var cashLedgerIds = await Helpers.CashLedgerHelper.GetCashLedgerIdsForBranchAsync(_context, branchId);
            var fyBaseline = await Helpers.FinancialYearBaselineHelper.ResolveBaselineAsync(_context, rangeStart, branchId: branchId);
            var obMap = await GetBranchLedgerOpeningBalanceMapAsync(branchId, preResolvedBaseline: fyBaseline);

            // Calculate Opening Balance for Cash as of rangeStart
            decimal baseOpeningBalance = 0;
            var cashLedgersList = ledgers.Where(l => cashLedgerIds.Contains(l.LedgerID)).ToList();
            foreach (var cl in cashLedgersList)
            {
                if (obMap.TryGetValue(cl.LedgerID, out var obEntry))
                {
                    baseOpeningBalance += (obEntry.Dr - obEntry.Cr);
                }
            }

            if (cashLedgerIds.Count > 0)
            {
                var priorDrQuery = _context.VoucherDetails.AsNoTracking()
                    .Where(vd => cashLedgerIds.Contains(vd.LedgerID) && vd.DrCr == "Dr" && vd.Voucher != null && (vd.Voucher.Status == "Approved" || string.IsNullOrEmpty(vd.Voucher.Status) || vd.Voucher.Status == "Posted") && vd.Voucher.Status != "Rejected" && vd.Voucher.Status != "Cancelled" && vd.Voucher.VoucherDate < rangeStart && !(vd.Voucher.VoucherDate > new DateTime(2026, 3, 31, 23, 59, 59) && vd.Voucher.VoucherNo != null && vd.Voucher.VoucherNo.StartsWith("PV-") && !vd.Voucher.VoucherNo.Contains("-AGT-") && !vd.Voucher.VoucherNo.Contains("-OP-") && !vd.Voucher.VoucherNo.Contains("-PIGMY-") && (vd.Voucher.VoucherNo.Contains("-IMP-") || vd.Voucher.VoucherNo.Contains("-BLK-"))));
                var priorCrQuery = _context.VoucherDetails.AsNoTracking()
                    .Where(vd => cashLedgerIds.Contains(vd.LedgerID) && vd.DrCr == "Cr" && vd.Voucher != null && (vd.Voucher.Status == "Approved" || string.IsNullOrEmpty(vd.Voucher.Status) || vd.Voucher.Status == "Posted") && vd.Voucher.Status != "Rejected" && vd.Voucher.Status != "Cancelled" && vd.Voucher.VoucherDate < rangeStart && !(vd.Voucher.VoucherDate > new DateTime(2026, 3, 31, 23, 59, 59) && vd.Voucher.VoucherNo != null && vd.Voucher.VoucherNo.StartsWith("PV-") && !vd.Voucher.VoucherNo.Contains("-AGT-") && !vd.Voucher.VoucherNo.Contains("-OP-") && !vd.Voucher.VoucherNo.Contains("-PIGMY-") && (vd.Voucher.VoucherNo.Contains("-IMP-") || vd.Voucher.VoucherNo.Contains("-BLK-"))));

                if (fyBaseline.BaselineStartDate.HasValue)
                {
                    priorDrQuery = priorDrQuery.Where(vd => vd.Voucher != null && vd.Voucher.VoucherDate >= fyBaseline.BaselineStartDate.Value);
                    priorCrQuery = priorCrQuery.Where(vd => vd.Voucher != null && vd.Voucher.VoucherDate >= fyBaseline.BaselineStartDate.Value);
                }

                if (branchId.HasValue && branchId.Value > 0)
                {
                    priorDrQuery = priorDrQuery.Where(vd => vd.Voucher != null && vd.Voucher.BranchID == branchId.Value);
                    priorCrQuery = priorCrQuery.Where(vd => vd.Voucher != null && vd.Voucher.BranchID == branchId.Value);
                }

                decimal priorDr = await priorDrQuery.SumAsync(vd => (decimal?)vd.Amount) ?? 0m;
                decimal priorCr = await priorCrQuery.SumAsync(vd => (decimal?)vd.Amount) ?? 0m;

                baseOpeningBalance += (priorDr - priorCr);
            }

            // Load ALL vouchers for the entire range in one query
            var vouchersQuery = _context.Vouchers.AsNoTracking()
                .AsSplitQuery()
                .Include(v => v.Branch)
                .Include(v => v.VoucherDetails).ThenInclude(vd => vd.Ledger)
                .Include(v => v.VoucherDetails).ThenInclude(vd => vd.Customer)
                .Include(v => v.VoucherDetails).ThenInclude(vd => vd.Member).ThenInclude(m => m!.Customer)
                .Where(v => v.VoucherDate >= rangeStart 
                         && v.VoucherDate <= rangeEnd
                         && v.VoucherType != "Opening Balance"
                         && v.VoucherType != "Opening"
                         && !(v.VoucherDate > new DateTime(2026, 3, 31, 23, 59, 59) && v.VoucherNo != null && v.VoucherNo.StartsWith("PV-") && !v.VoucherNo.Contains("-AGT-") && !v.VoucherNo.Contains("-OP-") && !v.VoucherNo.Contains("-PIGMY-") && (v.VoucherNo.Contains("-IMP-") || v.VoucherNo.Contains("-BLK-")))
                         && !(v.VoucherDate <= new DateTime(2026, 3, 31, 23, 59, 59) && ((v.VoucherNo != null && v.VoucherNo.Contains("-OP-")) || (v.Narration != null && v.Narration.Contains("जुनी प्रणाली स्थलांतर")))) && (v.Narration == null || (!v.Narration.Contains("Opening Balance") && !v.Narration.Contains("आरंभीची शिल्लक"))));

            if (statusFilter == "pending" || statusFilter == "draft" || statusFilter == "unposted")
            {
                vouchersQuery = vouchersQuery.Where(v => v.Status == "Pending" || string.IsNullOrEmpty(v.Status));
            }
            else if (statusFilter == "all" || statusFilter == "both")
            {
                vouchersQuery = vouchersQuery.Where(v => v.Status != "Rejected" && v.Status != "Cancelled");
            }
            else
            {
                vouchersQuery = vouchersQuery.Where(v => (v.Status == "Approved" || string.IsNullOrEmpty(v.Status) || v.Status == "Posted") && v.Status != "Rejected" && v.Status != "Cancelled");
            }

            if (branchId.HasValue && branchId.Value > 0)
            {
                vouchersQuery = vouchersQuery.Where(v => v.BranchID == branchId.Value);
            }
            var allVouchers = await vouchersQuery.ToListAsync();

            // Load unvouchered loan disbursements and collections for the range (only if not draft/pending)
            var allUnvoucheredDisb = new List<LoanDisbursement>();
            var allUnvoucheredCols = new List<LoanCollection>();

            bool includeUnvoucheredSummaryBatch = (statusFilter == "all" || statusFilter == "both" || statusFilter == "pending" || statusFilter == "draft" || statusFilter == "unposted");
            if (includeUnvoucheredSummaryBatch)
            {
                var unvoucheredDisbQuery = _context.LoanDisbursements.AsNoTracking()
                    .Include(ld => ld.LoanAccount!).ThenInclude(la => la!.Member).ThenInclude(m => m!.Customer)
                    .Include(ld => ld.LoanAccount!).ThenInclude(la => la!.LoanRate)
                    .Where(ld => ld.DisbursementDate >= rangeStart 
                              && ld.DisbursementDate <= rangeEnd
                              && !ld.VoucherID.HasValue
                              && ld.PaymentMode != "Opening Balance"
                              && (ld.Remarks == null || (!ld.Remarks.Contains("Opening Balance") && !ld.Remarks.Contains("मागील येणे"))));
                if (branchId.HasValue && branchId.Value > 0)
                {
                    unvoucheredDisbQuery = unvoucheredDisbQuery.Where(ld => (ld.BranchID != 0 ? ld.BranchID : (ld.LoanAccount != null ? ld.LoanAccount.BranchID : 1)) == branchId.Value);
                }
                allUnvoucheredDisb = await unvoucheredDisbQuery.ToListAsync();

                var unvoucheredColQuery = _context.LoanCollections.AsNoTracking()
                    .AsSplitQuery()
                    .Include(lc => lc.LoanAccount!).ThenInclude(la => la!.Member).ThenInclude(m => m!.Customer)
                    .Include(lc => lc.LoanAccount!).ThenInclude(la => la!.LoanRate)
                    .Include(lc => lc.Fees!).ThenInclude(f => f.Ledger)
                    .Where(lc => lc.CollectionDate >= rangeStart && lc.CollectionDate <= rangeEnd
                              && !lc.VoucherID.HasValue);
                if (branchId.HasValue && branchId.Value > 0)
                {
                    unvoucheredColQuery = unvoucheredColQuery.Where(lc => (lc.BranchID != 0 ? lc.BranchID : (lc.LoanAccount != null ? lc.LoanAccount.BranchID : 1)) == branchId.Value);
                }
                allUnvoucheredCols = await unvoucheredColQuery.ToListAsync();
            }

            var defaultLoanLedger = ledgers.FirstOrDefault(l => l.LedgerName.Contains("कर्ज") || l.LedgerName.Contains("Loan") || l.LedgerName.Contains("मुद्दल")) ?? ledgers.FirstOrDefault();
            var defaultInterestLedger = ledgers.FirstOrDefault(l => l.LedgerName.Contains("कर्ज व्याज") || l.LedgerName.Contains("व्याज जमा") || l.LedgerName.Contains("Interest")) ?? defaultLoanLedger;

            // Group by Date
            var vouchersByDate = allVouchers.GroupBy(v => v.VoucherDate.Date).ToDictionary(g => g.Key, g => g.ToList());
            var disbByDate = allUnvoucheredDisb.GroupBy(ld => ld.DisbursementDate.Date).ToDictionary(g => g.Key, g => g.ToList());
            var colsByDate = allUnvoucheredCols.GroupBy(lc => lc.CollectionDate.Date).ToDictionary(g => g.Key, g => g.ToList());

            var batchResponse = new DaybookSummaryBatchResponseDto();
            decimal runningOpeningBalance = baseOpeningBalance;

            for (var currentDate = rangeStart.Date; currentDate <= rangeEnd.Date; currentDate = currentDate.AddDays(1))
            {
                var ledgerSummaries = new Dictionary<int, DaybookSummaryLedgerDto>();

                // 1. Vouchers for currentDate
                if (vouchersByDate.TryGetValue(currentDate, out var dayVouchers))
                {
                    foreach (var v in dayVouchers)
                    {
                        var cashDetail = v.VoucherDetails.FirstOrDefault(vd => cashLedgerIds.Contains(vd.LedgerID));
                        decimal cashAmountInVoucher = v.VoucherDetails.Where(vd => cashLedgerIds.Contains(vd.LedgerID)).Sum(vd => vd.Amount);
                        string cashDrCr = cashDetail?.DrCr ?? "";
                        var nonCashDetails = v.VoucherDetails.Where(vd => !cashLedgerIds.Contains(vd.LedgerID)).ToList();
                        decimal totalNonCashDr = nonCashDetails.Where(vd => vd.DrCr == "Dr").Sum(vd => vd.Amount);
                        decimal totalNonCashCr = nonCashDetails.Where(vd => vd.DrCr == "Cr").Sum(vd => vd.Amount);
                        bool isPureCashPremature = IsPureCashPrematureReversalVoucher(v, cashLedgerIds);

                        foreach (var vd in nonCashDetails)
                        {
                            if (!ledgerSummaries.ContainsKey(vd.LedgerID))
                            {
                                var l = ledgers.FirstOrDefault(x => x.LedgerID == vd.LedgerID);
                                ledgerSummaries[vd.LedgerID] = new DaybookSummaryLedgerDto
                                {
                                    LedgerId = vd.LedgerID,
                                    LedgerName = l?.LedgerName ?? "Unknown"
                                };
                            }

                            var summary = ledgerSummaries[vd.LedgerID];

                            if (!string.IsNullOrEmpty(v.VoucherNo))
                            {
                                if (string.IsNullOrEmpty(summary.VoucherNo))
                                {
                                    summary.VoucherNo = v.VoucherNo;
                                }
                                else
                                {
                                    var existingVouchers = summary.VoucherNo.Split(new[] { ", " }, StringSplitOptions.RemoveEmptyEntries);
                                    if (!existingVouchers.Contains(v.VoucherNo))
                                    {
                                        summary.VoucherNo += ", " + v.VoucherNo;
                                    }
                                }
                            }

                            string memInfo = FormatVoucherPartyNarration(vd, v.Narration ?? "");

                            if (!string.IsNullOrEmpty(memInfo))
                            {
                                if (string.IsNullOrEmpty(summary.MemberDetails))
                                {
                                    summary.MemberDetails = memInfo;
                                }
                                else
                                {
                                    var existingMems = summary.MemberDetails.Split(new[] { ", " }, StringSplitOptions.RemoveEmptyEntries);
                                    if (!existingMems.Contains(memInfo))
                                    {
                                        summary.MemberDetails += ", " + memInfo;
                                    }
                                }
                            }

                            var (cashAmt, transferAmt) = SplitVoucherDetailCashVsTransfer(
                                vd, cashDetail, cashDrCr, cashAmountInVoucher, totalNonCashDr, totalNonCashCr, isPureCashPremature);

                            if (vd.DrCr == "Cr")
                            {
                                summary.ReceiptCash += cashAmt;
                                summary.ReceiptTransfer += transferAmt;
                            }
                            else
                            {
                                summary.PaymentCash += cashAmt;
                                summary.PaymentTransfer += transferAmt;
                            }
                        }
                    }
                }

                // 2. Disbursements and Collections for currentDate
                if (statusFilter == "all" || statusFilter == "both" || statusFilter == "pending" || statusFilter == "draft" || statusFilter == "unposted")
                {
                    if (disbByDate.TryGetValue(currentDate, out var dayDisb))
                    {
                        foreach (var ld in dayDisb)
                        {
                            int lId = ld.LoanAccount?.LoanRate?.LoanLedgerID ?? defaultLoanLedger?.LedgerID ?? 0;
                            if (lId == 0) continue;

                            if (!ledgerSummaries.ContainsKey(lId))
                            {
                                var l = ledgers.FirstOrDefault(x => x.LedgerID == lId);
                                ledgerSummaries[lId] = new DaybookSummaryLedgerDto
                                {
                                    LedgerId = lId,
                                    LedgerName = l?.LedgerName ?? "कर्ज खाते (Loan Account)"
                                };
                            }
                            var summary = ledgerSummaries[lId];
                            bool isCash = ld.PaymentMode == "Cash";
                            if (isCash) summary.PaymentCash += ld.DisbursementAmount;
                            else summary.PaymentTransfer += ld.DisbursementAmount;

                            var m = ld.LoanAccount?.Member;
                            if (m != null)
                            {
                                string mStr = m.Customer != null ? $"{m.MemberCode}-{m.Customer.FirstName} {m.Customer.LastName}".Trim() : $"{m.MemberCode}";
                                if (string.IsNullOrEmpty(summary.MemberDetails)) summary.MemberDetails = mStr;
                                else if (!summary.MemberDetails.Contains(mStr)) summary.MemberDetails += ", " + mStr;
                            }
                        }
                    }

                    // 3. Collections for currentDate
                    if (colsByDate.TryGetValue(currentDate, out var dayCols))
                    {
                        foreach (var lc in dayCols)
                        {
                            bool isCash = lc.PaymentMode == "Cash";
                            var m = lc.LoanAccount?.Member;
                            string mStr = m?.Customer != null ? $"{m.MemberCode}-{m.Customer.FirstName} {m.Customer.LastName}".Trim() : (m != null ? $"{m.MemberCode}" : "");

                            if (lc.PrincipalCollected > 0)
                            {
                                int lId = lc.LoanAccount?.LoanRate?.LoanLedgerID ?? defaultLoanLedger?.LedgerID ?? 0;
                                if (lId > 0)
                                {
                                    if (!ledgerSummaries.ContainsKey(lId))
                                    {
                                        var l = ledgers.FirstOrDefault(x => x.LedgerID == lId);
                                        ledgerSummaries[lId] = new DaybookSummaryLedgerDto
                                        {
                                            LedgerId = lId,
                                            LedgerName = l?.LedgerName ?? "कर्ज खाते (Loan Account)"
                                        };
                                    }
                                    var summary = ledgerSummaries[lId];
                                    if (isCash) summary.ReceiptCash += lc.PrincipalCollected;
                                    else summary.ReceiptTransfer += lc.PrincipalCollected;

                                    if (!string.IsNullOrEmpty(mStr))
                                    {
                                        if (string.IsNullOrEmpty(summary.MemberDetails)) summary.MemberDetails = mStr;
                                        else if (!summary.MemberDetails.Contains(mStr)) summary.MemberDetails += ", " + mStr;
                                    }
                                }
                            }

                            if (lc.ReceivableInterestCollected > 0)
                            {
                                int rId = lc.LoanAccount?.LoanRate?.ReceivableInterestLedgerID ?? lc.LoanAccount?.LoanRate?.InterestLedgerID ?? defaultInterestLedger?.LedgerID ?? 0;
                                if (rId > 0)
                                {
                                    if (!ledgerSummaries.ContainsKey(rId))
                                    {
                                        var l = ledgers.FirstOrDefault(x => x.LedgerID == rId);
                                        ledgerSummaries[rId] = new DaybookSummaryLedgerDto
                                        {
                                            LedgerId = rId,
                                            LedgerName = l?.LedgerName ?? "कर्ज येणे व्याज (Loan Interest Receivable)"
                                        };
                                    }
                                    var summary = ledgerSummaries[rId];
                                    if (isCash) summary.ReceiptCash += lc.ReceivableInterestCollected;
                                    else summary.ReceiptTransfer += lc.ReceivableInterestCollected;

                                    if (!string.IsNullOrEmpty(mStr))
                                    {
                                        if (string.IsNullOrEmpty(summary.MemberDetails)) summary.MemberDetails = mStr;
                                        else if (!summary.MemberDetails.Contains(mStr)) summary.MemberDetails += ", " + mStr;
                                    }
                                }
                            }

                            if (lc.InterestCollected + lc.PenaltyInterestCollected > 0)
                            {
                                int iId = lc.LoanAccount?.LoanRate?.InterestLedgerID ?? defaultInterestLedger?.LedgerID ?? 0;
                                if (iId > 0)
                                {
                                    if (!ledgerSummaries.ContainsKey(iId))
                                    {
                                        var l = ledgers.FirstOrDefault(x => x.LedgerID == iId);
                                        ledgerSummaries[iId] = new DaybookSummaryLedgerDto
                                        {
                                            LedgerId = iId,
                                            LedgerName = l?.LedgerName ?? "कर्ज व्याज जमा (Loan Interest)"
                                        };
                                    }
                                    var summary = ledgerSummaries[iId];
                                    decimal intAmt = lc.InterestCollected + lc.PenaltyInterestCollected;
                                    if (isCash) summary.ReceiptCash += intAmt;
                                    else summary.ReceiptTransfer += intAmt;

                                    if (!string.IsNullOrEmpty(mStr))
                                    {
                                        if (string.IsNullOrEmpty(summary.MemberDetails)) summary.MemberDetails = mStr;
                                        else if (!summary.MemberDetails.Contains(mStr)) summary.MemberDetails += ", " + mStr;
                                    }
                                }
                            }

                            if (lc.Fees != null)
                            {
                                foreach (var fee in lc.Fees.Where(f => f.Amount > 0 && f.LedgerID > 0))
                                {
                                    string feeLedgerName = fee.Ledger?.LedgerName
                                        ?? ledgers.FirstOrDefault(x => x.LedgerID == fee.LedgerID)?.LedgerName
                                        ?? $"इतर वसूल #{fee.LedgerID}";
                                    AddUnvoucheredLoanSummaryCreditEntry(ledgerSummaries, fee.LedgerID, feeLedgerName, isCash, fee.Amount, mStr);
                                }
                            }
                        }
                    }
                }

                // Group by parent AccountGroup for currentDate
                var groupSummaries = new Dictionary<int, DaybookSummaryGroupDto>();

                foreach (var ls in ledgerSummaries.Values)
                {
                    var l = ledgers.FirstOrDefault(x => x.LedgerID == ls.LedgerId);
                    int groupId = l?.GroupID ?? 0;

                    var grp = groups.FirstOrDefault(g => g.GroupID == groupId);
                    int effectiveGroupId = grp?.ParentGroupID ?? grp?.GroupID ?? 0;
                    var effectiveGroup = groups.FirstOrDefault(g => g.GroupID == effectiveGroupId);
                    string effectiveGroupName = effectiveGroup?.GroupName ?? "Other";

                    if (!groupSummaries.ContainsKey(effectiveGroupId))
                    {
                        groupSummaries[effectiveGroupId] = new DaybookSummaryGroupDto
                        {
                            GroupId = effectiveGroupId,
                            GroupName = effectiveGroupName,
                            Ledgers = new List<DaybookSummaryLedgerDto>()
                        };
                    }

                    groupSummaries[effectiveGroupId].Ledgers.Add(ls);
                }

                var dayResponse = new DaybookSummaryResponseDto
                {
                    OpeningBalance = runningOpeningBalance,
                    Groups = groupSummaries.Values.OrderBy(g => g.GroupId).ToList(),
                    TotalReceiptsCash = ledgerSummaries.Values.Sum(l => l.ReceiptCash),
                    TotalReceiptsTransfer = ledgerSummaries.Values.Sum(l => l.ReceiptTransfer),
                    TotalPaymentsCash = ledgerSummaries.Values.Sum(l => l.PaymentCash),
                    TotalPaymentsTransfer = ledgerSummaries.Values.Sum(l => l.PaymentTransfer),
                    VoucherStatus = statusFilter,
                    IsDraft = (statusFilter == "pending" || statusFilter == "draft" || statusFilter == "unposted")
                };

                dayResponse.ClosingBalance = runningOpeningBalance + dayResponse.TotalReceiptsCash - dayResponse.TotalPaymentsCash;

                bool hasTransactions = dayResponse.TotalReceiptsCash > 0 || dayResponse.TotalPaymentsCash > 0
                    || dayResponse.TotalReceiptsTransfer > 0 || dayResponse.TotalPaymentsTransfer > 0
                    || dayResponse.Groups.Count > 0;

                if (hasTransactions || rangeStart.Date == rangeEnd.Date)
                {
                    batchResponse.Days.Add(new DaybookSummaryDayDto
                    {
                        Date = currentDate.ToString("yyyy-MM-dd"),
                        Data = dayResponse
                    });
                }

                runningOpeningBalance = dayResponse.ClosingBalance;
            }

            return Ok(batchResponse);
        }

        private string NormalizeNature(string? n)
        {
            if (string.IsNullOrWhiteSpace(n)) return "";
            var s = n.Trim().ToLower();
            if (s.StartsWith("liab") || s.Contains("देयता") || s.Contains("भांडवल") || s.Contains("देणी")) return "Liabilities";
            if (s.StartsWith("asset") || s.Contains("मालमत्ता") || s.Contains("येणी") || s.Contains("संपत्ती") || s.Contains("जिंदगी")) return "Assets";
            if (s.StartsWith("inc") || s.Contains("उत्पन्न") || s.Contains("जमा")) return "Income";
            if (s.StartsWith("exp") || s.Contains("खर्च") || s.Contains("नावे")) return "Expenses";
            return n.Trim();
        }

        private async Task<List<ReportNodeDto>> BuildReportNodes(
            string nature,
            DateTime? fromDate,
            DateTime? toDate,
            int? branchId = null,
            bool openingOnly = false,
            int? financialYearId = null)
        {
            var groups = await _context.AccountGroups.AsNoTracking().ToListAsync();
            var ledgers = await _context.Ledgers.AsNoTracking().ToListAsync();
            string targetNature = NormalizeNature(nature);
            toDate = User?.Identity?.IsAuthenticated == true ? User.ResolveReportDate(toDate, Request) : toDate;

            DateTime? refDate = (toDate.HasValue && fromDate.HasValue && fromDate.Value.Date < toDate.Value.Date && fromDate.Value.Month == 3 && fromDate.Value.Day == 31)
                ? toDate
                : (fromDate ?? toDate);
            var fyBaseline = await Helpers.FinancialYearBaselineHelper.ResolveBaselineAsync(
                _context,
                refDate,
                explicitFinancialYearId: financialYearId,
                branchId: branchId);
            bool isIncomeOrExpense = targetNature == "Expenses" || targetNature == "Income";
            DateTime? baselineStart = isIncomeOrExpense
                ? (fyBaseline.TargetFyStartDate ?? fyBaseline.BaselineStartDate)
                : fyBaseline.BaselineStartDate;

            bool isCaseAMultiYearOpening = openingOnly
                && !isIncomeOrExpense
                && fyBaseline.BaselineStartDate.HasValue
                && fyBaseline.TargetFyStartDate.HasValue
                && fyBaseline.BaselineStartDate.Value.Date < fyBaseline.TargetFyStartDate.Value.Date;

            DateTime? openingCutoffDate = isCaseAMultiYearOpening
                ? fyBaseline.TargetFyStartDate!.Value.Date
                : (fromDate.HasValue ? fromDate.Value.Date : (DateTime?)null);

            var ledgerTotals = new Dictionary<int, (decimal PastDr, decimal PastCr, decimal PeriodDr, decimal PeriodCr)>();

            static void AccumulateLedgerAgg(
                Dictionary<int, (decimal PastDr, decimal PastCr, decimal PeriodDr, decimal PeriodCr)> target,
                int ledgerId,
                string? drCr,
                decimal total,
                bool isPast)
            {
                if (total == 0m) return;
                target.TryGetValue(ledgerId, out var cur);
                if (isPast)
                {
                    if (drCr == "Dr") cur.PastDr += total;
                    else if (drCr == "Cr") cur.PastCr += total;
                }
                else
                {
                    if (drCr == "Dr") cur.PeriodDr += total;
                    else if (drCr == "Cr") cur.PeriodCr += total;
                }
                target[ledgerId] = cur;
            }

            if (openingOnly && !isCaseAMultiYearOpening)
            {
                // Pure Initial-FY Opening Balance mode: zero live vouchers accumulated
            }
            else if (isCaseAMultiYearOpening)
            {
                // Multi-Year Case A (new FY opened before CarryForwardYearEnd ran):
                // Roll forward approved prior-FY Asset/Liability vouchers in [BaselineStartDate, TargetFyStartDate)
                // using SQL-side GroupBy aggregation so FY2 Opening Balance Sheet stays fast and tallies 100%.
                var priorStart = fyBaseline.BaselineStartDate!.Value.Date;
                var targetStart = fyBaseline.TargetFyStartDate!.Value.Date;
                var query = _context.VoucherDetails
                    .AsNoTracking()
                    .Where(vd => vd.Voucher != null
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
                    query = query.Where(vd => vd.Voucher != null && vd.Voucher.BranchID == bId);
                }

                var priorAgg = await query
                    .GroupBy(vd => new { vd.LedgerID, vd.DrCr })
                    .Select(g => new { g.Key.LedgerID, g.Key.DrCr, Total = g.Sum(x => x.Amount) })
                    .ToListAsync();

                foreach (var row in priorAgg)
                {
                    AccumulateLedgerAgg(ledgerTotals, row.LedgerID, row.DrCr, row.Total, isPast: true);
                }
            }
            else
            {
                var baseQuery = _context.VoucherDetails
                    .AsNoTracking()
                    .Where(vd => vd.Voucher != null
                              && (vd.Voucher.Status == "Approved" || string.IsNullOrEmpty(vd.Voucher.Status) || vd.Voucher.Status == "Posted")
                              && vd.Voucher.Status != "Pending"
                              && vd.Voucher.Status != "Draft"
                              && vd.Voucher.Status != "Unpassed"
                              && vd.Voucher.Status != "Rejected"
                              && vd.Voucher.Status != "Cancelled");
                if (baselineStart.HasValue)
                {
                    var minStart = baselineStart.Value;
                    baseQuery = baseQuery.Where(vd => vd.Voucher != null && vd.Voucher.VoucherDate >= minStart);
                }
                if (toDate.HasValue)
                {
                    var toDateEnd = toDate.Value.Date.AddDays(1).AddTicks(-1);
                    baseQuery = baseQuery.Where(vd => vd.Voucher != null && vd.Voucher.VoucherDate <= toDateEnd);
                }
                if (branchId.HasValue && branchId.Value > 0)
                {
                    int bId = branchId.Value;
                    baseQuery = baseQuery.Where(vd => vd.Voucher != null && vd.Voucher.BranchID == bId);
                }

                if (openingCutoffDate.HasValue)
                {
                    var cutoff = openingCutoffDate.Value;
                    // Skip past-period SQL aggregate completely when cutoff <= baselineStart (0 matching rows possible)
                    if (!baselineStart.HasValue || cutoff > baselineStart.Value)
                    {
                        var pastAgg = await baseQuery
                            .Where(vd => vd.Voucher != null && vd.Voucher.VoucherDate < cutoff)
                            .GroupBy(vd => new { vd.LedgerID, vd.DrCr })
                            .Select(g => new { g.Key.LedgerID, g.Key.DrCr, Total = g.Sum(x => x.Amount) })
                            .ToListAsync();

                        foreach (var row in pastAgg)
                        {
                            AccumulateLedgerAgg(ledgerTotals, row.LedgerID, row.DrCr, row.Total, isPast: true);
                        }
                    }

                    var periodAgg = await baseQuery
                        .Where(vd => vd.Voucher != null && vd.Voucher.VoucherDate >= cutoff)
                        .GroupBy(vd => new { vd.LedgerID, vd.DrCr })
                        .Select(g => new { g.Key.LedgerID, g.Key.DrCr, Total = g.Sum(x => x.Amount) })
                        .ToListAsync();

                    foreach (var row in periodAgg)
                    {
                        AccumulateLedgerAgg(ledgerTotals, row.LedgerID, row.DrCr, row.Total, isPast: false);
                    }
                }
                else
                {
                    var periodAgg = await baseQuery
                        .GroupBy(vd => new { vd.LedgerID, vd.DrCr })
                        .Select(g => new { g.Key.LedgerID, g.Key.DrCr, Total = g.Sum(x => x.Amount) })
                        .ToListAsync();

                    foreach (var row in periodAgg)
                    {
                        AccumulateLedgerAgg(ledgerTotals, row.LedgerID, row.DrCr, row.Total, isPast: false);
                    }
                }
            }

            var branchOBMap = isIncomeOrExpense
                ? new Dictionary<int, (decimal Dr, decimal Cr)>()
                : await GetBranchLedgerOpeningBalanceMapAsync(branchId, preResolvedBaseline: fyBaseline);

            var groupById = groups.ToDictionary(g => g.GroupID, g => g);
            var ledgersByGroupId = new Dictionary<int, List<ReportNodeDto>>();

            foreach (var ledger in ledgers)
            {
                // To determine if ledger falls under this nature, trace back to its root group in O(1) per hop
                groupById.TryGetValue(ledger.GroupID, out var currentGroup);
                string rootNature = "";
                var visitedGroupIds = new HashSet<int>();
                while (currentGroup != null && visitedGroupIds.Add(currentGroup.GroupID))
                {
                    rootNature = NormalizeNature(currentGroup.NatureOfGroup);
                    if (!string.IsNullOrEmpty(rootNature)) break;
                    if (currentGroup.ParentGroupID.HasValue && groupById.TryGetValue(currentGroup.ParentGroupID.Value, out var parentGroup))
                        currentGroup = parentGroup;
                    else
                        break;
                }

                if (string.IsNullOrEmpty(rootNature) && currentGroup != null)
                {
                    rootNature = NormalizeNature(currentGroup.NatureOfGroup);
                }

                if (rootNature?.Trim().ToLower() != targetNature.ToLower()) continue;

                ledgerTotals.TryGetValue(ledger.LedgerID, out var lTot);
                decimal pastDr = lTot.PastDr;
                decimal pastCr = lTot.PastCr;
                decimal periodDr = lTot.PeriodDr;
                decimal periodCr = lTot.PeriodCr;

                decimal totalDr = periodDr;
                decimal totalCr = periodCr;

                decimal obDr = 0;
                decimal obCr = 0;
                if (!isIncomeOrExpense && branchOBMap.TryGetValue(ledger.LedgerID, out var obEntry))
                {
                    obDr = obEntry.Dr;
                    obCr = obEntry.Cr;
                }

                decimal drBalOpening = obDr + pastDr;
                decimal crBalOpening = obCr + pastCr;

                decimal drBal = drBalOpening + periodDr;
                decimal crBal = crBalOpening + periodCr;

                decimal netBal = 0;
                decimal prevNetBal = 0;
                if (targetNature == "Expenses")
                {
                    netBal = periodDr - periodCr;
                    prevNetBal = pastDr - pastCr;
                }
                else if (targetNature == "Income")
                {
                    netBal = periodCr - periodDr;
                    prevNetBal = pastCr - pastDr;
                }
                else if (targetNature == "Assets")
                {
                    netBal = drBal - crBal;
                    prevNetBal = drBalOpening - crBalOpening;
                }
                else
                {
                    netBal = crBal - drBal;
                    prevNetBal = crBalOpening - drBalOpening;
                }

                decimal openingBal = 0;
                string openingType = "";
                if (drBalOpening > crBalOpening) { openingBal = drBalOpening - crBalOpening; openingType = "Dr"; }
                else if (crBalOpening > drBalOpening) { openingBal = crBalOpening - drBalOpening; openingType = "Cr"; }

                string ledgerCode = !string.IsNullOrWhiteSpace(ledger.LedgerCode) ? ledger.LedgerCode.Trim() : ledger.LedgerID.ToString();

                var node = new ReportNodeDto
                {
                    Id = ledger.LedgerID,
                    Name = ledger.LedgerName,
                    Code = ledgerCode,
                    IsGroup = false,
                    Amount = netBal,
                    PreviousYearAmount = prevNetBal,
                    OpeningBalance = openingBal,
                    OpeningType = openingType,
                    TotalDebit = totalDr,
                    TotalCredit = totalCr,
                    ClosingBalance = netBal,
                    Children = new List<ReportNodeDto>()
                };
                if (!ledgersByGroupId.ContainsKey(ledger.GroupID))
                    ledgersByGroupId[ledger.GroupID] = new List<ReportNodeDto>();
                ledgersByGroupId[ledger.GroupID].Add(node);
            }

            // Determine Section Groups:
            // 1. Find all root groups for this nature
            var candidateRootGroups = groups
                .Where(g => (g.ParentGroupID == null || !groups.Any(p => p.GroupID == g.ParentGroupID)) && NormalizeNature(g.NatureOfGroup) == targetNature)
                .ToList();

            var sectionGroups = new List<AccountGroup>();
            var expandedUmbrellaRoots = new List<AccountGroup>();

            foreach (var root in candidateRootGroups)
            {
                var directChildren = groups.Where(g => g.ParentGroupID == root.GroupID).ToList();
                string gName = root.GroupName?.Trim() ?? "";
                bool isGenericUmbrella = gName.Contains("भांडवल व देणी") || gName.Contains("देयता") || gName.Contains("Liabilities") ||
                                         gName.Contains("मालमत्ता व येणी") || gName.Contains("जिंदगी") || gName.Contains("Assets") ||
                                         gName.Contains("उत्पन्न") || gName.Contains("Income") || gName.Contains("खर्च") || gName.Contains("Expenses");

                // If root group is generic container and has child section groups, expand its direct children as section groups
                if (isGenericUmbrella && directChildren.Count > 0)
                {
                    sectionGroups.AddRange(directChildren);
                    expandedUmbrellaRoots.Add(root);
                }
                else
                {
                    sectionGroups.Add(root);
                }
            }

            // Order section groups by DisplayOrder, then GroupCode, then GroupID
            var sortedSectionGroups = sectionGroups
                .OrderBy(g => g.DisplayOrder)
                .ThenBy(g => g.GroupCode, new AlphanumericComparer())
                .ThenBy(g => g.GroupID)
                .ToList();

            var result = new List<ReportNodeDto>();

            foreach (var group in sortedSectionGroups)
            {
                var rootNode = new ReportNodeDto
                {
                    Id = group.GroupID,
                    Name = group.GroupName,
                    Code = group.GroupCode,
                    DisplayOrder = group.DisplayOrder,
                    IsGroup = true
                };

                // Get all child ledgers directly under this section group and its sub-groups (flattened pure accounts)
                var allAccounts = GetAllLedgerNodesUnderGroup(group, groups, ledgersByGroupId);
                
                // Filter out accounts that have 0 balance and 0 transactions in both current and previous years
                var activeAccounts = allAccounts
                    .Where(a => Math.Abs(a.Amount) >= 0.01m || Math.Abs(a.PreviousYearAmount) >= 0.01m || Math.Abs(a.OpeningBalance) >= 0.01m || a.TotalDebit >= 0.01m || a.TotalCredit >= 0.01m)
                    .ToList();

                rootNode.Children.AddRange(activeAccounts);
                rootNode.Amount = activeAccounts.Sum(c => c.Amount);
                rootNode.PreviousYearAmount = activeAccounts.Sum(c => c.PreviousYearAmount);
                // Signed net opening total so contra accounts subtract rather than add
                rootNode.OpeningBalance = isIncomeOrExpense
                    ? activeAccounts.Sum(c => c.OpeningBalance)
                    : rootNode.PreviousYearAmount;

                // Only include group if it has active accounts or non-zero total
                if (activeAccounts.Count > 0 || Math.Abs(rootNode.Amount) >= 0.01m || Math.Abs(rootNode.PreviousYearAmount) >= 0.01m)
                {
                    result.Add(rootNode);
                }
            }

            // Safeguard: include any active ledgers mapped directly under an expanded umbrella root group so Balance Sheet never drops them
            foreach (var umbrellaRoot in expandedUmbrellaRoots)
            {
                if (!ledgersByGroupId.TryGetValue(umbrellaRoot.GroupID, out var directRootLedgers) || !directRootLedgers.Any())
                    continue;

                var activeDirect = directRootLedgers
                    .Where(a => Math.Abs(a.Amount) >= 0.01m || Math.Abs(a.PreviousYearAmount) >= 0.01m || Math.Abs(a.OpeningBalance) >= 0.01m || a.TotalDebit >= 0.01m || a.TotalCredit >= 0.01m)
                    .OrderBy(l => l.Code, new AlphanumericComparer())
                    .ThenBy(l => l.Name)
                    .ToList();

                if (activeDirect.Any())
                {
                    result.Add(new ReportNodeDto
                    {
                        Id = umbrellaRoot.GroupID,
                        Name = string.IsNullOrWhiteSpace(umbrellaRoot.GroupName) ? "इतर खाती" : $"{umbrellaRoot.GroupName} (थेट खाती)",
                        Code = umbrellaRoot.GroupCode,
                        DisplayOrder = 999,
                        IsGroup = true,
                        Children = activeDirect,
                        Amount = activeDirect.Sum(c => c.Amount),
                        PreviousYearAmount = activeDirect.Sum(c => c.PreviousYearAmount),
                        OpeningBalance = isIncomeOrExpense
                            ? activeDirect.Sum(c => c.OpeningBalance)
                            : activeDirect.Sum(c => c.PreviousYearAmount)
                    });
                }
            }

            return result;
        }

        private List<ReportNodeDto> GetAllLedgerNodesUnderGroup(AccountGroup group, List<AccountGroup> allGroups, Dictionary<int, List<ReportNodeDto>> ledgersByGroupId)
        {
            var list = new List<ReportNodeDto>();
            if (ledgersByGroupId.ContainsKey(group.GroupID))
            {
                list.AddRange(ledgersByGroupId[group.GroupID]);
            }

            var subGroups = allGroups.Where(g => g.ParentGroupID == group.GroupID)
                .OrderBy(g => g.DisplayOrder)
                .ThenBy(g => g.GroupCode, new AlphanumericComparer())
                .ThenBy(g => g.GroupID)
                .ToList();

            foreach (var sub in subGroups)
            {
                list.AddRange(GetAllLedgerNodesUnderGroup(sub, allGroups, ledgersByGroupId));
            }

            return list
                .OrderBy(l => l.Code, new AlphanumericComparer())
                .ThenBy(l => l.Name)
                .ToList();
        }

        // GET: api/Reports/ProfitAndLoss
        [HttpGet("ProfitAndLoss")]
        public async Task<ActionResult<ProfitAndLossDto>> GetProfitAndLoss(
            [FromQuery] DateTime? fromDate,
            [FromQuery] DateTime? toDate,
            [FromQuery] int? branchId,
            [FromQuery] int? financialYearId = null,
            [FromQuery] bool includeComparativePriorFy = false,
            [FromQuery] bool includeAuditMeta = false)
        {
            branchId = User?.Identity?.IsAuthenticated == true ? User.ResolveOptionalBranchId(branchId) : branchId;
            toDate = User?.Identity?.IsAuthenticated == true ? User.ResolveReportDate(toDate, Request) : toDate;
            var dto = new ProfitAndLossDto();

            DateTime? pnlRefDate = (toDate.HasValue && fromDate.HasValue && fromDate.Value.Date < toDate.Value.Date && fromDate.Value.Month == 3 && fromDate.Value.Day == 31)
                ? toDate
                : (fromDate ?? toDate);

            FinancialYear? targetFy = null;
            if (financialYearId.HasValue && financialYearId.Value > 0)
            {
                targetFy = await _context.FinancialYears
                    .AsNoTracking()
                    .FirstOrDefaultAsync(f => f.FinancialYearID == financialYearId.Value);
            }
            if (targetFy == null && pnlRefDate.HasValue)
            {
                var refDay = pnlRefDate.Value.Date;
                targetFy = await _context.FinancialYears
                    .AsNoTracking()
                    .FirstOrDefaultAsync(f => refDay >= f.StartDate.Date && refDay <= f.EndDate.Date);
            }
            if (targetFy == null)
            {
                targetFy = await Helpers.FinancialYearResolverHelper.ResolveActiveFinancialYearAsync(_context, toDate ?? fromDate, financialYearId, User);
            }

            int? resolvedFyId = financialYearId ?? targetFy?.FinancialYearID;
            dto.IsMidYearFromDate = targetFy != null
                && fromDate.HasValue
                && fromDate.Value.Date > targetFy.StartDate.Date;
            dto.FinancialYearCode = targetFy?.YearCode;

            dto.Expenses = await BuildReportNodes("Expenses", fromDate, toDate, branchId, financialYearId: resolvedFyId);
            dto.Incomes = await BuildReportNodes("Income", fromDate, toDate, branchId, financialYearId: resolvedFyId);

            // Comparative Prior Financial Year Support (PL-02):
            // When viewing a full-FY P&L (not mid-year), load actual FY-1 Income & Expense figures
            // into PreviousYearAmount without affecting GetBalanceSheet's internal call (default false).
            if (includeComparativePriorFy && !dto.IsMidYearFromDate && targetFy != null)
            {
                var prevFy = await _context.FinancialYears
                    .AsNoTracking()
                    .Where(f => f.EndDate.Date < targetFy.StartDate.Date)
                    .OrderByDescending(f => f.EndDate)
                    .FirstOrDefaultAsync();

                if (prevFy != null)
                {
                    var prevExpenses = await BuildReportNodes("Expenses", prevFy.StartDate, prevFy.EndDate, branchId, financialYearId: prevFy.FinancialYearID);
                    var prevIncomes = await BuildReportNodes("Income", prevFy.StartDate, prevFy.EndDate, branchId, financialYearId: prevFy.FinancialYearID);

                    dto.Expenses = MergeComparativePriorFyNodes(dto.Expenses, prevExpenses);
                    dto.Incomes = MergeComparativePriorFyNodes(dto.Incomes, prevIncomes);
                    dto.IsComparativePriorFy = true;
                    dto.PreviousFinancialYearCode = prevFy.YearCode;
                    dto.PreviousYearLabel = prevFy.EndDate.ToString("dd/MM/yyyy", System.Globalization.CultureInfo.InvariantCulture);
                }
            }

            dto.TotalExpense = dto.Expenses.Sum(e => e.Amount);
            dto.TotalIncome = dto.Incomes.Sum(i => i.Amount);
            dto.TotalPreviousYearExpense = dto.Expenses.Sum(e => e.PreviousYearAmount);
            dto.TotalPreviousYearIncome = dto.Incomes.Sum(i => i.PreviousYearAmount);

            if (dto.TotalIncome > dto.TotalExpense)
            {
                dto.NetProfit = dto.TotalIncome - dto.TotalExpense;
            }
            else if (dto.TotalExpense > dto.TotalIncome)
            {
                dto.NetLoss = dto.TotalExpense - dto.TotalIncome;
            }

            if (dto.TotalPreviousYearIncome > dto.TotalPreviousYearExpense)
            {
                dto.PreviousYearNetProfit = dto.TotalPreviousYearIncome - dto.TotalPreviousYearExpense;
            }
            else if (dto.TotalPreviousYearExpense > dto.TotalPreviousYearIncome)
            {
                dto.PreviousYearNetLoss = dto.TotalPreviousYearExpense - dto.TotalPreviousYearIncome;
            }

            if (string.IsNullOrWhiteSpace(dto.PreviousYearLabel))
            {
                dto.PreviousYearLabel = fromDate.HasValue
                    ? fromDate.Value.AddDays(-1).ToString("dd/MM/yyyy", System.Globalization.CultureInfo.InvariantCulture)
                    : "मागील वर्ष";
            }
            dto.CurrentYearLabel = toDate.HasValue
                ? toDate.Value.ToString("dd/MM/yyyy", System.Globalization.CultureInfo.InvariantCulture)
                : "चालू वर्ष";

            if (includeAuditMeta)
            {
                var pnlBaseline = await Helpers.FinancialYearBaselineHelper.ResolveBaselineAsync(
                    _context,
                    pnlRefDate,
                    explicitFinancialYearId: resolvedFyId,
                    branchId: branchId);

                if (pnlBaseline.BaselineFinancialYearId > 0)
                {
                    var baselineFy = await _context.FinancialYears
                        .AsNoTracking()
                        .FirstOrDefaultAsync(f => f.FinancialYearID == pnlBaseline.BaselineFinancialYearId);
                    if (baselineFy != null)
                    {
                        dto.IsOpeningBalanceLocked = baselineFy.IsOpeningBalanceLocked;
                        dto.OpeningBalanceLockedOn = baselineFy.OpeningBalanceLockedOn;
                    }
                }

                DateTime effStart = fromDate?.Date ?? targetFy?.StartDate.Date ?? pnlBaseline.BaselineStartDate ?? DateTime.Today;
                DateTime effEnd = (toDate ?? targetFy?.EndDate ?? DateTime.Today).Date.AddDays(1).AddTicks(-1);

                var pendingQuery = _context.Vouchers
                    .AsNoTracking()
                    .Where(v => v.Status == "Pending" && v.VoucherDate >= effStart && v.VoucherDate <= effEnd);
                if (branchId.HasValue && branchId.Value > 0)
                {
                    int bId = branchId.Value;
                    pendingQuery = pendingQuery.Where(v => v.BranchID == bId);
                }
                var pendingStats = await pendingQuery
                    .GroupBy(_ => 1)
                    .Select(g => new { Count = g.Count(), Total = g.Sum(x => x.TotalAmount) })
                    .FirstOrDefaultAsync();
                if (pendingStats != null)
                {
                    dto.PendingVouchersCount = pendingStats.Count;
                    dto.PendingVouchersAmount = pendingStats.Total;
                }

                var diagHolder = new BalanceSheetDto();
                await PopulateExcludedOpeningLedgersAsync(diagHolder, branchId, pnlBaseline);
                dto.IncomeExpenseOpeningLedgers = diagHolder.ExcludedOpeningLedgers;
                dto.IncomeExpenseOpeningNetDifference = diagHolder.ExcludedOpeningNetDifference;
            }

            return dto;
        }

        private static List<ReportNodeDto> MergeComparativePriorFyNodes(
            List<ReportNodeDto> currentGroups,
            List<ReportNodeDto> priorGroups)
        {
            var mergedByKey = new Dictionary<string, ReportNodeDto>(StringComparer.OrdinalIgnoreCase);
            var orderedResult = new List<ReportNodeDto>();

            static string GroupKey(ReportNodeDto g) => $"{g.Id}::{g.Name?.Trim() ?? ""}";

            foreach (var curGrp in currentGroups)
            {
                var cloned = new ReportNodeDto
                {
                    Id = curGrp.Id,
                    Name = curGrp.Name,
                    Code = curGrp.Code,
                    DisplayOrder = curGrp.DisplayOrder,
                    GroupDisplayOrder = curGrp.GroupDisplayOrder,
                    Nature = curGrp.Nature,
                    IsGroup = curGrp.IsGroup,
                    Amount = curGrp.Amount,
                    PreviousYearAmount = 0m,
                    Children = curGrp.Children.Select(c => new ReportNodeDto
                    {
                        Id = c.Id,
                        Name = c.Name,
                        Code = c.Code,
                        DisplayOrder = c.DisplayOrder,
                        GroupDisplayOrder = c.GroupDisplayOrder,
                        Nature = c.Nature,
                        IsGroup = c.IsGroup,
                        Amount = c.Amount,
                        PreviousYearAmount = 0m,
                        TotalDebit = c.TotalDebit,
                        TotalCredit = c.TotalCredit,
                        ClosingBalance = c.ClosingBalance,
                        Children = new List<ReportNodeDto>()
                    }).ToList()
                };
                string key = GroupKey(cloned);
                mergedByKey[key] = cloned;
                orderedResult.Add(cloned);
            }

            foreach (var priorGrp in priorGroups)
            {
                string key = GroupKey(priorGrp);
                if (!mergedByKey.TryGetValue(key, out var targetGrp))
                {
                    targetGrp = new ReportNodeDto
                    {
                        Id = priorGrp.Id,
                        Name = priorGrp.Name,
                        Code = priorGrp.Code,
                        DisplayOrder = priorGrp.DisplayOrder,
                        GroupDisplayOrder = priorGrp.GroupDisplayOrder,
                        Nature = priorGrp.Nature,
                        IsGroup = priorGrp.IsGroup,
                        Amount = 0m,
                        PreviousYearAmount = 0m,
                        Children = new List<ReportNodeDto>()
                    };
                    mergedByKey[key] = targetGrp;
                    orderedResult.Add(targetGrp);
                }

                var childById = targetGrp.Children.ToDictionary(c => c.Id, c => c);
                foreach (var priorLeaf in priorGrp.Children)
                {
                    if (childById.TryGetValue(priorLeaf.Id, out var curLeaf))
                    {
                        curLeaf.PreviousYearAmount = priorLeaf.Amount;
                    }
                    else if (Math.Abs(priorLeaf.Amount) >= 0.01m)
                    {
                        var addedLeaf = new ReportNodeDto
                        {
                            Id = priorLeaf.Id,
                            Name = priorLeaf.Name,
                            Code = priorLeaf.Code,
                            DisplayOrder = priorLeaf.DisplayOrder,
                            GroupDisplayOrder = priorLeaf.GroupDisplayOrder,
                            Nature = priorLeaf.Nature,
                            IsGroup = false,
                            Amount = 0m,
                            PreviousYearAmount = priorLeaf.Amount,
                            Children = new List<ReportNodeDto>()
                        };
                        targetGrp.Children.Add(addedLeaf);
                        childById[addedLeaf.Id] = addedLeaf;
                    }
                }

                targetGrp.Children = targetGrp.Children
                    .OrderBy(l => l.Code, new AlphanumericComparer())
                    .ThenBy(l => l.Name)
                    .ToList();
                targetGrp.PreviousYearAmount = targetGrp.Children.Sum(c => c.PreviousYearAmount);
            }

            return orderedResult
                .OrderBy(g => g.DisplayOrder)
                .ThenBy(g => g.Code, new AlphanumericComparer())
                .ThenBy(g => g.Id)
                .ToList();
        }

        // GET: api/Reports/BalanceSheet
        [HttpGet("BalanceSheet")]
        public async Task<ActionResult<BalanceSheetDto>> GetBalanceSheet(
            [FromQuery] DateTime? fromDate,
            [FromQuery] DateTime? toDate,
            [FromQuery] int? branchId,
            [FromQuery] bool openingOnly = false,
            [FromQuery] int? financialYearId = null,
            [FromQuery] bool includeFormNDisclosures = false)
        {
            // Strictly read-only: NEVER trigger Deadstock or any other OB write/sync during GET Balance Sheet.
            branchId = User?.Identity?.IsAuthenticated == true ? User.ResolveOptionalBranchId(branchId) : branchId;
            toDate = User?.Identity?.IsAuthenticated == true ? User.ResolveReportDate(toDate, Request) : toDate;

            var dto = new BalanceSheetDto();

            int? effectiveFinancialYearId = financialYearId;
            if (openingOnly && toDate.HasValue && toDate.Value != default)
            {
                var orderedFys = await _context.FinancialYears
                    .AsNoTracking()
                    .OrderBy(f => f.StartDate)
                    .ThenBy(f => f.FinancialYearID)
                    .ToListAsync();
                if (orderedFys.Count > 0)
                {
                    var earliestFy = orderedFys.First();
                    DateTime earliestCutoff = earliestFy.StartDate.Date.AddDays(-1);
                    if (toDate.Value.Date <= earliestCutoff)
                    {
                        effectiveFinancialYearId = earliestFy.FinancialYearID;
                    }
                    else
                    {
                        var selectedTargetFy = effectiveFinancialYearId.HasValue && effectiveFinancialYearId.Value > 0
                            ? orderedFys.FirstOrDefault(f => f.FinancialYearID == effectiveFinancialYearId.Value)
                            : null;
                        if (selectedTargetFy == null || toDate.Value.Date != selectedTargetFy.StartDate.Date.AddDays(-1))
                        {
                            var matchingAsOfFy = orderedFys.FirstOrDefault(f =>
                                toDate.Value.Date >= f.StartDate.Date && toDate.Value.Date <= f.EndDate.Date);
                            if (matchingAsOfFy != null)
                            {
                                effectiveFinancialYearId = matchingAsOfFy.FinancialYearID;
                            }
                        }
                    }
                }
            }

            DateTime? bsRefDate = (toDate.HasValue && fromDate.HasValue && fromDate.Value.Date < toDate.Value.Date && fromDate.Value.Month == 3 && fromDate.Value.Day == 31)
                ? toDate
                : (fromDate ?? toDate);
            var bsBaseline = await Helpers.FinancialYearBaselineHelper.ResolveBaselineAsync(
                _context,
                bsRefDate,
                explicitFinancialYearId: effectiveFinancialYearId,
                branchId: branchId);
            int? resolvedBsFyId = bsBaseline.TargetFinancialYearId > 0 ? bsBaseline.TargetFinancialYearId : effectiveFinancialYearId;

            if (bsBaseline.BaselineFinancialYearId > 0)
            {
                var baselineFy = await _context.FinancialYears
                    .AsNoTracking()
                    .FirstOrDefaultAsync(f => f.FinancialYearID == bsBaseline.BaselineFinancialYearId);
                if (baselineFy != null)
                {
                    dto.IsOpeningBalanceLocked = baselineFy.IsOpeningBalanceLocked;
                    dto.OpeningBalanceLockedOn = baselineFy.OpeningBalanceLockedOn;
                }
            }

            // Detect custom mid-year As-Of Opening Snapshot (e.g. 30/06/2026 > 31/03/2026) so header & figures always match
            DateTime? defaultOpeningCutoff = bsBaseline.TargetFyStartDate.HasValue
                ? bsBaseline.TargetFyStartDate.Value.Date.AddDays(-1)
                : (bsBaseline.BaselineStartDate.HasValue ? bsBaseline.BaselineStartDate.Value.Date.AddDays(-1) : (DateTime?)null);
            bool isCustomAsOfOpening = openingOnly
                && toDate.HasValue
                && defaultOpeningCutoff.HasValue
                && toDate.Value.Date > defaultOpeningCutoff.Value.Date;
            dto.IsAsOfSnapshotMode = isCustomAsOfOpening;

            DateTime? effectiveFromDate = isCustomAsOfOpening
                ? (bsBaseline.TargetFyStartDate ?? bsBaseline.BaselineStartDate)
                : fromDate;
            bool effectiveOpeningOnly = openingOnly && !isCustomAsOfOpening;

            dto.Liabilities = await BuildReportNodes("Liabilities", effectiveFromDate, toDate, branchId, openingOnly: effectiveOpeningOnly, financialYearId: resolvedBsFyId);
            dto.Assets = await BuildReportNodes("Assets", effectiveFromDate, toDate, branchId, openingOnly: effectiveOpeningOnly, financialYearId: resolvedBsFyId);

            dto.TotalLiabilities = dto.Liabilities.Sum(l => l.Amount);
            dto.TotalAssets = dto.Assets.Sum(a => a.Amount);
            dto.TotalPreviousYearLiabilities = dto.Liabilities.Sum(l => l.PreviousYearAmount);
            dto.TotalPreviousYearAssets = dto.Assets.Sum(a => a.PreviousYearAmount);

            // Multi-Year Case A Safeguard (F-03): When FY2 starts before Year-End Carry Forward runs
            // (BaselineStartDate < TargetFyStartDate), BranchLedgerBalanceHelper injects prior-FY Net P&L
            // into the P&L Appropriation ledger if one exists under Liabilities/Assets. If no such ledger
            // exists in the society's Chart of Accounts, synthesize the prior unclosed FY Net Profit/Loss
            // node here so both Previous Year and Current Year columns tally 100%.
            if (bsBaseline.BaselineStartDate.HasValue &&
                bsBaseline.TargetFyStartDate.HasValue &&
                bsBaseline.BaselineStartDate.Value.Date < bsBaseline.TargetFyStartDate.Value.Date)
            {
                var priorCheckGroups = await _context.AccountGroups.AsNoTracking().ToListAsync();
                var priorCheckLedgers = await _context.Ledgers.AsNoTracking().ToListAsync();
                var existingPlLedger = Helpers.BranchLedgerBalanceHelper.FindProfitLossAppropriationLedger(priorCheckLedgers, priorCheckGroups);
                if (existingPlLedger == null)
                {
                    var incomeExpenseLedgerIds = priorCheckLedgers
                        .Where(l =>
                        {
                            string nat = Helpers.BranchLedgerBalanceHelper.ResolveGroupRootNature(l.GroupID, priorCheckGroups);
                            return nat == "Income" || nat == "Expenses";
                        })
                        .Select(l => l.LedgerID)
                        .ToHashSet();

                    if (incomeExpenseLedgerIds.Count > 0)
                    {
                        var priorStart = bsBaseline.BaselineStartDate.Value.Date;
                        var targetStart = bsBaseline.TargetFyStartDate.Value.Date;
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
                        decimal priorUnclosedNet = Math.Round(priorCr - priorDr, 2);

                        if (priorUnclosedNet >= 0.01m)
                        {
                            dto.Liabilities.Add(new ReportNodeDto
                            {
                                Name = "मागील वर्षाचा नफा (असमायोजित / Prior Year Net Profit)",
                                Amount = priorUnclosedNet,
                                PreviousYearAmount = priorUnclosedNet,
                                IsGroup = true
                            });
                            dto.TotalLiabilities += priorUnclosedNet;
                            dto.TotalPreviousYearLiabilities += priorUnclosedNet;
                        }
                        else if (priorUnclosedNet <= -0.01m)
                        {
                            decimal priorLoss = Math.Abs(priorUnclosedNet);
                            dto.Assets.Add(new ReportNodeDto
                            {
                                Name = "मागील वर्षाचा तोटा (असमायोजित / Prior Year Net Loss)",
                                Amount = priorLoss,
                                PreviousYearAmount = priorLoss,
                                IsGroup = true
                            });
                            dto.TotalAssets += priorLoss;
                            dto.TotalPreviousYearAssets += priorLoss;
                        }
                    }
                }
            }

            DateTime currentAsOfDate;
            DateTime previousAsOfDate;

            if (openingOnly)
            {
                if (isCustomAsOfOpening)
                {
                    // Include Net Profit/Loss from TargetFyStartDate through custom as-of toDate so mid-year snapshot tallies 100%
                    var pnlDto = await GetProfitAndLoss(effectiveFromDate, toDate, branchId, financialYearId: resolvedBsFyId);
                    var pnl = pnlDto.Value;
                    if (pnl != null)
                    {
                        decimal cumulativeIncomeToDate = pnl.TotalPreviousYearIncome + pnl.TotalIncome;
                        decimal cumulativeExpenseToDate = pnl.TotalPreviousYearExpense + pnl.TotalExpense;
                        decimal bsCurrentNetProfit = cumulativeIncomeToDate > cumulativeExpenseToDate
                            ? cumulativeIncomeToDate - cumulativeExpenseToDate
                            : 0m;
                        decimal bsCurrentNetLoss = cumulativeExpenseToDate > cumulativeIncomeToDate
                            ? cumulativeExpenseToDate - cumulativeIncomeToDate
                            : 0m;

                        if (bsCurrentNetProfit > 0m)
                        {
                            dto.Liabilities.Add(new ReportNodeDto
                            {
                                Name = "निव्वळ नफा (Net Profit)",
                                Amount = bsCurrentNetProfit,
                                PreviousYearAmount = bsCurrentNetProfit,
                                IsGroup = true
                            });
                            dto.TotalLiabilities += bsCurrentNetProfit;
                            dto.TotalPreviousYearLiabilities += bsCurrentNetProfit;
                        }
                        if (bsCurrentNetLoss > 0m)
                        {
                            dto.Assets.Add(new ReportNodeDto
                            {
                                Name = "निव्वळ तोटा (Net Loss)",
                                Amount = bsCurrentNetLoss,
                                PreviousYearAmount = bsCurrentNetLoss,
                                IsGroup = true
                            });
                            dto.TotalAssets += bsCurrentNetLoss;
                            dto.TotalPreviousYearAssets += bsCurrentNetLoss;
                        }
                    }
                }
                else
                {
                    await PopulateExcludedOpeningLedgersAsync(dto, branchId, bsBaseline);
                }

                DateTime openingDate = isCustomAsOfOpening
                    ? toDate!.Value.Date
                    : (toDate.HasValue
                        ? toDate.Value.Date
                        : (defaultOpeningCutoff ?? (fromDate.HasValue ? fromDate.Value.Date.AddDays(-1) : DateTime.Today)));

                currentAsOfDate = openingDate;
                previousAsOfDate = openingDate;
                dto.PreviousYearLabel = openingDate.ToString("dd/MM/yyyy", System.Globalization.CultureInfo.InvariantCulture);
                dto.CurrentYearLabel = openingDate.ToString("dd/MM/yyyy", System.Globalization.CultureInfo.InvariantCulture);
            }
            else
            {
                // Add Net Profit/Loss (cumulative from baseline FY start through toDate so Balance Sheet always tallies)
                var pnlDto = await GetProfitAndLoss(fromDate, toDate, branchId, financialYearId: resolvedBsFyId);
                var pnl = pnlDto.Value;
                if (pnl != null)
                {
                    decimal cumulativeIncomeToDate = pnl.TotalPreviousYearIncome + pnl.TotalIncome;
                    decimal cumulativeExpenseToDate = pnl.TotalPreviousYearExpense + pnl.TotalExpense;
                    decimal bsCurrentNetProfit = cumulativeIncomeToDate > cumulativeExpenseToDate
                        ? cumulativeIncomeToDate - cumulativeExpenseToDate
                        : 0m;
                    decimal bsCurrentNetLoss = cumulativeExpenseToDate > cumulativeIncomeToDate
                        ? cumulativeExpenseToDate - cumulativeIncomeToDate
                        : 0m;

                    if (bsCurrentNetProfit > 0 || pnl.PreviousYearNetProfit > 0)
                    {
                        dto.Liabilities.Add(new ReportNodeDto
                        {
                            Name = "निव्वळ नफा (Net Profit)",
                            Amount = bsCurrentNetProfit,
                            PreviousYearAmount = pnl.PreviousYearNetProfit,
                            IsGroup = true
                        });
                        dto.TotalLiabilities += bsCurrentNetProfit;
                        dto.TotalPreviousYearLiabilities += pnl.PreviousYearNetProfit;
                    }
                    if (bsCurrentNetLoss > 0 || pnl.PreviousYearNetLoss > 0)
                    {
                        dto.Assets.Add(new ReportNodeDto
                        {
                            Name = "निव्वळ तोटा (Net Loss)",
                            Amount = bsCurrentNetLoss,
                            PreviousYearAmount = pnl.PreviousYearNetLoss,
                            IsGroup = true
                        });
                        dto.TotalAssets += bsCurrentNetLoss;
                        dto.TotalPreviousYearAssets += pnl.PreviousYearNetLoss;
                    }
                }

                dto.PreviousYearLabel = fromDate.HasValue ? fromDate.Value.AddDays(-1).ToString("dd/MM/yyyy", System.Globalization.CultureInfo.InvariantCulture) : "मागील वर्ष";
                dto.CurrentYearLabel = toDate.HasValue ? toDate.Value.ToString("dd/MM/yyyy", System.Globalization.CultureInfo.InvariantCulture) : "चालू वर्ष";

                currentAsOfDate = (toDate ?? DateTime.Today).Date;
                previousAsOfDate = fromDate.HasValue
                    ? fromDate.Value.Date.AddDays(-1)
                    : currentAsOfDate.AddYears(-1);
            }

            var sansthaForCap = await _context.SansthaDetails.AsNoTracking().FirstOrDefaultAsync();
            decimal effectiveDefaultShareFaceValue = await Helpers.ShareLedgerHelper.GetEffectiveShareFaceValueAsync(_context);
            if (effectiveDefaultShareFaceValue <= 0m) effectiveDefaultShareFaceValue = 100m;

            var capHistories = await _context.SansthaAuthorizedCapitalHistories
                .AsNoTracking()
                .OrderByDescending(h => h.EffectiveDate)
                .ThenByDescending(h => h.HistoryID)
                .ToListAsync();

            if (capHistories.Any())
            {
                var curRow = capHistories.FirstOrDefault(h => h.EffectiveDate.Date <= currentAsOfDate);
                var prevRow = capHistories.FirstOrDefault(h => h.EffectiveDate.Date <= previousAsOfDate);

                decimal curAmt = curRow?.AuthorizedCapitalAmount ?? 0m;
                decimal prevAmt = prevRow?.AuthorizedCapitalAmount ?? 0m;
                decimal faceVal = curRow?.ShareFaceValue > 0m
                    ? curRow.ShareFaceValue
                    : (prevRow?.ShareFaceValue > 0m
                        ? prevRow.ShareFaceValue
                        : (sansthaForCap?.ShareFaceValue > 0m ? sansthaForCap.ShareFaceValue : effectiveDefaultShareFaceValue));

                if (curAmt > 0m || prevAmt > 0m)
                {
                    dto.AuthorizedCapital = new AuthorizedCapitalDisclosureDto
                    {
                        CurrentYearAmount = curAmt,
                        PreviousYearAmount = prevAmt,
                        ShareFaceValue = faceVal,
                        CurrentYearShareCount = curRow != null && curRow.AuthorizedShareCount > 0
                            ? curRow.AuthorizedShareCount
                            : (curAmt > 0m && faceVal > 0m ? (int)Math.Floor(curAmt / faceVal) : 0),
                        PreviousYearShareCount = prevRow != null && prevRow.AuthorizedShareCount > 0
                            ? prevRow.AuthorizedShareCount
                            : (prevAmt > 0m && faceVal > 0m ? (int)Math.Floor(prevAmt / faceVal) : 0),
                        CurrentEffectiveDate = curRow?.EffectiveDate,
                        PreviousEffectiveDate = prevRow?.EffectiveDate,
                        CurrentResolutionNo = curRow?.ResolutionNo,
                        IsInstitutionLevel = true
                    };
                }
            }
            else if (sansthaForCap != null && sansthaForCap.AuthorizedShareCapital > 0m)
            {
                decimal faceVal = sansthaForCap.ShareFaceValue > 0m ? sansthaForCap.ShareFaceValue : effectiveDefaultShareFaceValue;
                int shareCnt = sansthaForCap.AuthorizedShareCount > 0
                    ? sansthaForCap.AuthorizedShareCount
                    : (int)Math.Floor(sansthaForCap.AuthorizedShareCapital / faceVal);
                dto.AuthorizedCapital = new AuthorizedCapitalDisclosureDto
                {
                    CurrentYearAmount = sansthaForCap.AuthorizedShareCapital,
                    PreviousYearAmount = sansthaForCap.AuthorizedShareCapital,
                    ShareFaceValue = faceVal,
                    CurrentYearShareCount = shareCnt,
                    PreviousYearShareCount = shareCnt,
                    IsInstitutionLevel = true
                };
            }

            if (includeFormNDisclosures)
            {
                string? targetFyCode = null;
                if (financialYearId.HasValue && financialYearId.Value > 0)
                {
                    targetFyCode = await _context.FinancialYears
                        .AsNoTracking()
                        .Where(f => f.FinancialYearID == financialYearId.Value)
                        .Select(f => f.YearCode)
                        .FirstOrDefaultAsync();
                }
                if (string.IsNullOrWhiteSpace(targetFyCode) && bsRefDate.HasValue)
                {
                    var refDay = bsRefDate.Value.Date;
                    targetFyCode = await _context.FinancialYears
                        .AsNoTracking()
                        .Where(f => refDay >= f.StartDate.Date && refDay <= f.EndDate.Date)
                        .Select(f => f.YearCode)
                        .FirstOrDefaultAsync();
                }
                if (string.IsNullOrWhiteSpace(targetFyCode) && bsBaseline.BaselineFinancialYearId > 0)
                {
                    targetFyCode = await _context.FinancialYears
                        .AsNoTracking()
                        .Where(f => f.FinancialYearID == bsBaseline.BaselineFinancialYearId)
                        .Select(f => f.YearCode)
                        .FirstOrDefaultAsync();
                }

                var loanQuery = _context.LoanAccounts
                    .AsNoTracking()
                    .Where(l => l.Status == "Active");
                if (branchId.HasValue && branchId.Value > 0)
                {
                    int bId = branchId.Value;
                    loanQuery = loanQuery.Where(l => l.BranchID == bId);
                }

                var loanRows = await loanQuery
                    .Select(l => new
                    {
                        l.PrincipalBalance,
                        l.InterestBalance,
                        l.OverdueInterestBalance,
                        l.MaturityDate
                    })
                    .ToListAsync();

                int activeLoanCount = loanRows.Count;
                decimal totalLoanPrincipal = 0m;
                int overdueLoanCount = 0;
                decimal overdueLoanPrincipal = 0m;
                decimal receivableInterest = 0m;
                decimal overdueInterest = 0m;

                foreach (var lr in loanRows)
                {
                    totalLoanPrincipal += lr.PrincipalBalance;
                    receivableInterest += lr.InterestBalance;
                    overdueInterest += lr.OverdueInterestBalance;

                    bool isOverdue = lr.OverdueInterestBalance > 0m
                        || (lr.MaturityDate.HasValue && lr.MaturityDate.Value.Date < currentAsOfDate && lr.PrincipalBalance > 0m);
                    if (isOverdue)
                    {
                        overdueLoanCount++;
                        overdueLoanPrincipal += lr.PrincipalBalance;
                    }
                }

                var legalQuery = _context.Sec101CaseMasters
                    .AsNoTracking()
                    .Where(c => c.Status != "CLOSED_RECOVERED"
                             && c.Status != "DISMISSED"
                             && c.Status != "WITHDRAWN"
                             && c.Status != "CLOSED");
                if (branchId.HasValue && branchId.Value > 0)
                {
                    int bId = branchId.Value;
                    legalQuery = legalQuery.Where(c => c.BranchId == bId);
                }

                var legalStats = await legalQuery
                    .GroupBy(_ => 1)
                    .Select(g => new { Count = g.Count(), TotalClaim = g.Sum(x => x.TotalClaimAmount) })
                    .FirstOrDefaultAsync();

                dto.FormNDisclosures = new FormNDisclosuresDto
                {
                    RegistrationNo = sansthaForCap?.RegistrationNo,
                    RegistrationDate = sansthaForCap?.RegistrationDate,
                    FinancialYearCode = targetFyCode,
                    ActiveLoanAccountsCount = activeLoanCount,
                    TotalLoanPrincipalOutstanding = Math.Round(totalLoanPrincipal, 2),
                    OverdueLoanAccountsCount = overdueLoanCount,
                    OverdueLoanPrincipalAmount = Math.Round(overdueLoanPrincipal, 2),
                    ReceivableInterestAmount = Math.Round(receivableInterest, 2),
                    OverdueInterestAmount = Math.Round(overdueInterest, 2),
                    ActiveLegalCasesCount = legalStats?.Count ?? 0,
                    ActiveLegalCasesClaimAmount = Math.Round(legalStats?.TotalClaim ?? 0m, 2)
                };
            }

            dto.Difference = Math.Abs(dto.TotalLiabilities - dto.TotalAssets);
            dto.IsTallied = dto.Difference < 0.01m;
            dto.PreviousYearDifference = Math.Abs(dto.TotalPreviousYearLiabilities - dto.TotalPreviousYearAssets);
            dto.IsPreviousYearTallied = dto.PreviousYearDifference < 0.01m;

            // Diagnostic (F-05): Also detect Income/Expenses/Unmapped Opening Balances in Live / Form 'N' mode
            // whenever either Current Year or Previous Year Balance Sheet is out of tally.
            if (!openingOnly && (!dto.IsTallied || !dto.IsPreviousYearTallied))
            {
                await PopulateExcludedOpeningLedgersAsync(dto, branchId, bsBaseline);
            }

            if (!openingOnly)
            {
                if (fromDate.HasValue)
                {
                    var matchingFy = await _context.FinancialYears
                        .AsNoTracking()
                        .FirstOrDefaultAsync(fy => fromDate.Value.Date >= fy.StartDate.Date && fromDate.Value.Date <= fy.EndDate.Date);
                    dto.IsMidYearFromDate = matchingFy != null && matchingFy.StartDate.Date != fromDate.Value.Date;
                }

                var pendingVQuery = _context.Vouchers
                    .AsNoTracking()
                    .Where(v => v.Status == "Pending" && v.VoucherDate <= currentAsOfDate.AddDays(1).AddTicks(-1));
                if (bsBaseline.BaselineStartDate.HasValue)
                {
                    pendingVQuery = pendingVQuery.Where(v => v.VoucherDate >= bsBaseline.BaselineStartDate.Value);
                }
                if (branchId.HasValue && branchId.Value > 0)
                {
                    pendingVQuery = pendingVQuery.Where(v => v.BranchID == branchId.Value);
                }
                var pendingStats = await pendingVQuery
                    .GroupBy(_ => 1)
                    .Select(g => new { Count = g.Count(), Total = g.Sum(x => x.TotalAmount) })
                    .FirstOrDefaultAsync();
                if (pendingStats != null)
                {
                    dto.PendingVouchersCount = pendingStats.Count;
                    dto.PendingVouchersAmount = pendingStats.Total;
                }
            }

            return dto;
        }

        private async Task PopulateExcludedOpeningLedgersAsync(
            BalanceSheetDto dto,
            int? branchId,
            Helpers.FinancialYearBaselineResult bsBaseline)
        {
            var obMap = await GetBranchLedgerOpeningBalanceMapAsync(branchId, preResolvedBaseline: bsBaseline);
            if (obMap.Count == 0) return;

            var diagGroups = await _context.AccountGroups.AsNoTracking().ToListAsync();
            var diagLedgers = await _context.Ledgers.AsNoTracking()
                .Where(l => obMap.Keys.Contains(l.LedgerID))
                .ToDictionaryAsync(l => l.LedgerID, l => l);
            var groupById = diagGroups.ToDictionary(g => g.GroupID, g => g);

            decimal excludedDr = 0m;
            decimal excludedCr = 0m;
            foreach (var kv in obMap)
            {
                decimal netDr = Math.Round(kv.Value.Dr - kv.Value.Cr, 2);
                if (Math.Abs(netDr) < 0.01m) continue;

                diagLedgers.TryGetValue(kv.Key, out var led);
                string resolvedNature = "Unmapped";
                if (led != null)
                {
                    groupById.TryGetValue(led.GroupID, out var curGrp);
                    var visited = new HashSet<int>();
                    string nat = "";
                    while (curGrp != null && visited.Add(curGrp.GroupID))
                    {
                        nat = NormalizeNature(curGrp.NatureOfGroup);
                        if (!string.IsNullOrEmpty(nat)) break;
                        curGrp = curGrp.ParentGroupID.HasValue && groupById.TryGetValue(curGrp.ParentGroupID.Value, out var parentGrp)
                            ? parentGrp
                            : null;
                    }
                    resolvedNature = string.IsNullOrEmpty(nat) ? "Unmapped" : nat;
                }

                if (!string.Equals(resolvedNature, "Assets", StringComparison.OrdinalIgnoreCase) &&
                    !string.Equals(resolvedNature, "Liabilities", StringComparison.OrdinalIgnoreCase))
                {
                    string balType = netDr >= 0m ? "Dr" : "Cr";
                    decimal absAmt = Math.Abs(netDr);
                    if (balType == "Dr") excludedDr += absAmt; else excludedCr += absAmt;

                    dto.ExcludedOpeningLedgers.Add(new ExcludedOpeningLedgerDto
                    {
                        LedgerID = kv.Key,
                        LedgerCode = led != null && !string.IsNullOrWhiteSpace(led.LedgerCode) ? led.LedgerCode.Trim() : kv.Key.ToString(),
                        LedgerName = led?.LedgerName ?? $"Deleted/Missing Ledger #{kv.Key}",
                        GroupName = led != null && groupById.TryGetValue(led.GroupID, out var grp) ? (grp.GroupName ?? "") : "गट नाही (Unmapped)",
                        RootNature = resolvedNature,
                        OpeningBalance = absAmt,
                        OpeningBalanceType = balType
                    });
                }
            }

            dto.ExcludedOpeningNetDifference = Math.Round(Math.Abs(excludedDr - excludedCr), 2);
        }

        // GET: api/Reports/GeneralLedger
        [HttpGet("GeneralLedger")]
        public async Task<ActionResult<GeneralLedgerDto>> GetGeneralLedger([FromQuery] int ledgerId, [FromQuery] DateTime? fromDate, [FromQuery] DateTime? toDate, [FromQuery] int? branchId)
        {
            var ledger = await _context.Ledgers.FindAsync(ledgerId);
            if (ledger == null) return NotFound();

            toDate = User?.Identity?.IsAuthenticated == true ? User.ResolveReportDate(toDate, Request) : toDate;

            var dto = new GeneralLedgerDto
            {
                LedgerName = ledger.LedgerName
            };

            DateTime? refDate = fromDate ?? toDate;
            var fyBaseline = await Helpers.FinancialYearBaselineHelper.ResolveBaselineAsync(_context, refDate, branchId: branchId);
            var groups = await _context.AccountGroups.AsNoTracking().ToListAsync();
            string rootNature = ResolveGroupRootNature(ledger.GroupID, groups);
            bool isIncomeOrExpense = rootNature == "Income" || rootNature == "Expenses";
            DateTime? effectiveStart = isIncomeOrExpense
                ? (fyBaseline.TargetFyStartDate ?? fyBaseline.BaselineStartDate)
                : fyBaseline.BaselineStartDate;

            // Calculate opening balance up to fromDate
            decimal openingDr = 0;
            decimal openingCr = 0;
            if (!isIncomeOrExpense)
            {
                var obMap = await GetBranchLedgerOpeningBalanceMapAsync(branchId, preResolvedBaseline: fyBaseline);
                if (obMap.TryGetValue(ledgerId, out var obEntry))
                {
                    openingDr = obEntry.Dr;
                    openingCr = obEntry.Cr;
                }
            }

            var allVdsQuery = _context.VoucherDetails.Include(vd => vd.Voucher)
                                       .Where(vd => vd.LedgerID == ledgerId && vd.Voucher != null && (vd.Voucher.Status == "Approved" || string.IsNullOrEmpty(vd.Voucher.Status) || vd.Voucher.Status == "Posted") && vd.Voucher.Status != "Rejected" && vd.Voucher.Status != "Cancelled");
            if (toDate.HasValue)
            {
                var maxGlEnd = toDate.Value.Date.AddDays(1).AddTicks(-1);
                allVdsQuery = allVdsQuery.Where(vd => vd.Voucher != null && vd.Voucher.VoucherDate <= maxGlEnd);
            }
            if (effectiveStart.HasValue)
            {
                DateTime minQueryDate = fromDate.HasValue && fromDate.Value.Date < effectiveStart.Value
                    ? fromDate.Value.Date
                    : effectiveStart.Value;
                allVdsQuery = allVdsQuery.Where(vd => vd.Voucher != null && vd.Voucher.VoucherDate >= minQueryDate);
            }
            if (branchId.HasValue && branchId.Value > 0)
            {
                allVdsQuery = allVdsQuery.Where(vd => vd.Voucher != null && vd.Voucher.BranchID == branchId.Value);
            }
            var allVds = await allVdsQuery
                                       .OrderBy(vd => vd.Voucher!.VoucherDate)
                                       .ThenBy(vd => vd.VoucherID)
                                       .ToListAsync();

            if (fromDate.HasValue)
            {
                var pastVds = allVds
                    .Where(vd => vd.Voucher != null &&
                                 vd.Voucher.VoucherDate < fromDate.Value.Date &&
                                 (!effectiveStart.HasValue || vd.Voucher.VoucherDate >= effectiveStart.Value))
                    .ToList();
                openingDr += pastVds.Where(vd => vd.DrCr == "Dr").Sum(vd => vd.Amount);
                openingCr += pastVds.Where(vd => vd.DrCr == "Cr").Sum(vd => vd.Amount);
            }

            if (openingDr > openingCr)
            {
                dto.OpeningBalance = openingDr - openingCr;
                dto.OpeningType = "Dr";
            }
            else if (openingCr > openingDr)
            {
                dto.OpeningBalance = openingCr - openingDr;
                dto.OpeningType = "Cr";
            }
            else
            {
                dto.OpeningBalance = 0;
                dto.OpeningType = "";
            }

            // Current transactions
            var currentVds = allVds.AsEnumerable();
            if (fromDate.HasValue)
            {
                currentVds = currentVds.Where(vd => vd.Voucher != null && vd.Voucher.VoucherDate >= fromDate.Value.Date);
            }
            else if (effectiveStart.HasValue)
            {
                currentVds = currentVds.Where(vd => vd.Voucher != null && vd.Voucher.VoucherDate >= effectiveStart.Value);
            }
            if (toDate.HasValue) 
            {
                var toDateEnd = toDate.Value.Date.AddDays(1).AddTicks(-1);
                currentVds = currentVds.Where(vd => vd.Voucher != null && vd.Voucher.VoucherDate <= toDateEnd);
            }

            decimal runningBalDr = dto.OpeningType == "Dr" ? dto.OpeningBalance : 0;
            decimal runningBalCr = dto.OpeningType == "Cr" ? dto.OpeningBalance : 0;

            foreach (var vd in currentVds)
            {
                var trans = new GeneralLedgerTransactionDto
                {
                    Date = vd.Voucher?.VoucherDate ?? DateTime.MinValue,
                    VoucherNo = vd.Voucher?.VoucherNo ?? "",
                    VoucherType = vd.Voucher?.VoucherType ?? "",
                    Narration = vd.Voucher?.Narration ?? "",
                    Debit = vd.DrCr == "Dr" ? vd.Amount : 0,
                    Credit = vd.DrCr == "Cr" ? vd.Amount : 0
                };

                dto.TotalDebit += trans.Debit;
                dto.TotalCredit += trans.Credit;

                runningBalDr += trans.Debit;
                runningBalCr += trans.Credit;

                if (runningBalDr > runningBalCr)
                {
                    trans.Balance = runningBalDr - runningBalCr;
                    trans.BalanceType = "Dr";
                }
                else if (runningBalCr > runningBalDr)
                {
                    trans.Balance = runningBalCr - runningBalDr;
                    trans.BalanceType = "Cr";
                }
                else
                {
                    trans.Balance = 0;
                    trans.BalanceType = "";
                }

                dto.Transactions.Add(trans);
            }

            if (runningBalDr > runningBalCr)
            {
                dto.ClosingBalance = runningBalDr - runningBalCr;
                dto.ClosingType = "Dr";
            }
            else if (runningBalCr > runningBalDr)
            {
                dto.ClosingBalance = runningBalCr - runningBalDr;
                dto.ClosingType = "Cr";
            }
            else
            {
                dto.ClosingBalance = 0;
                dto.ClosingType = "";
            }

            return dto;
        }

        private async Task<HashSet<int>> ResolveBookTargetLedgerIdsAsync(List<Ledger> ledgers, int? branchId, string? bookMode, int? bankLedgerId)
        {
            if (string.Equals(bookMode, "Bank", StringComparison.OrdinalIgnoreCase))
            {
                if (bankLedgerId.HasValue && bankLedgerId.Value > 0)
                {
                    return new HashSet<int> { bankLedgerId.Value };
                }

                return ledgers
                    .Where(l => Helpers.BankLedgerHelper.IsBankLedger(l))
                    .Select(l => l.LedgerID)
                    .ToHashSet();
            }

            var cashIds = await Helpers.CashLedgerHelper.GetCashLedgerIdsForBranchAsync(_context, branchId);
            return cashIds.ToHashSet();
        }

        private void AddBookGroupEntry(Dictionary<int, CashBookGroupDto> dict, Voucher v, VoucherDetail vd, decimal amount)
        {
            if (amount <= 0) return;

            if (!dict.ContainsKey(vd.LedgerID))
            {
                dict[vd.LedgerID] = new CashBookGroupDto
                {
                    LedgerId = vd.LedgerID,
                    LedgerName = vd.Ledger?.LedgerName ?? "Unknown"
                };
            }

            var group = dict[vd.LedgerID];
            string details = FormatVoucherPartyNarration(vd, string.IsNullOrWhiteSpace(v.Narration) ? (vd.Ledger?.LedgerName ?? "") : v.Narration);

            var entry = new CashBookEntryDto
            {
                VoucherNo = v.VoucherNo ?? "",
                Details = details,
                Amount = amount
            };

            group.Entries.Add(entry);
            group.TotalAmount += entry.Amount;
        }

        private static (decimal CashAmt, decimal TransferAmt) SplitVoucherDetailCashVsTransfer(
            VoucherDetail vd,
            VoucherDetail? cashDetail,
            string cashDrCr,
            decimal cashAmountInVoucher,
            decimal totalNonCashDr,
            decimal totalNonCashCr,
            bool isPureCashPremature)
        {
            if (isPureCashPremature)
            {
                return (vd.Amount, 0m);
            }
            if (cashDetail == null)
            {
                return (0m, vd.Amount);
            }
            if (cashDrCr == "Cr")
            {
                if (vd.DrCr == "Dr")
                {
                    if (totalNonCashDr <= 0m || cashAmountInVoucher >= totalNonCashDr)
                    {
                        return (vd.Amount, 0m);
                    }
                    decimal cashAmt = Math.Min(vd.Amount, Math.Round(cashAmountInVoucher * (vd.Amount / totalNonCashDr), 2, MidpointRounding.AwayFromZero));
                    return (cashAmt, vd.Amount - cashAmt);
                }
                return (0m, vd.Amount);
            }
            else
            {
                if (vd.DrCr == "Cr")
                {
                    if (totalNonCashCr <= 0m || cashAmountInVoucher >= totalNonCashCr)
                    {
                        return (vd.Amount, 0m);
                    }
                    decimal cashAmt = Math.Min(vd.Amount, Math.Round(cashAmountInVoucher * (vd.Amount / totalNonCashCr), 2, MidpointRounding.AwayFromZero));
                    return (cashAmt, vd.Amount - cashAmt);
                }
                return (0m, vd.Amount);
            }
        }

        private static bool IsPureCashPrematureReversalVoucher(Voucher v, HashSet<int> cashLedgerIds)
        {
            if (v == null || v.VoucherDetails == null || v.VoucherDetails.Count == 0) return false;
            string vNo = v.VoucherNo ?? string.Empty;
            bool isPrematureDepositVoucher =
                vNo.Contains("-FD-PRECLOSE-", StringComparison.OrdinalIgnoreCase) ||
                vNo.Contains("-RD-PRECLOSE-", StringComparison.OrdinalIgnoreCase);
            if (!isPrematureDepositVoucher) return false;
            if (!string.Equals(v.VoucherType, "Payment", StringComparison.OrdinalIgnoreCase)) return false;

            var cashLines = v.VoucherDetails.Where(vd => cashLedgerIds.Contains(vd.LedgerID)).ToList();
            if (cashLines.Count == 0 || !cashLines.All(vd => string.Equals(vd.DrCr, "Cr", StringComparison.OrdinalIgnoreCase)))
                return false;

            return v.VoucherDetails.Any(vd =>
                !cashLedgerIds.Contains(vd.LedgerID) &&
                string.Equals(vd.DrCr, "Cr", StringComparison.OrdinalIgnoreCase) &&
                vd.Amount > 0m);
        }

        private void AddVoucherToBookGroups(
            Voucher v,
            HashSet<int> targetLedgerIds,
            Dictionary<int, CashBookGroupDto> receiptsDict,
            Dictionary<int, CashBookGroupDto> paymentsDict,
            bool isCashBook = true)
        {
            var bookDetails = v.VoucherDetails.Where(vd => targetLedgerIds.Contains(vd.LedgerID)).ToList();
            if (bookDetails.Count == 0) return;

            decimal bookDr = bookDetails.Where(vd => vd.DrCr == "Dr").Sum(vd => vd.Amount);
            decimal bookCr = bookDetails.Where(vd => vd.DrCr == "Cr").Sum(vd => vd.Amount);
            var nonBookDetails = v.VoucherDetails.Where(vd => !targetLedgerIds.Contains(vd.LedgerID)).ToList();

            // Pure Cash FD/RD Premature Closure with Interest Reversal:
            // Show gross Dr legs (FD + Payable) on Payment side and Cr reversal leg (Interest Expense Reversal)
            // on Receipt side so Cash Book Closing Balance matches GL 100% with zero fractional distortion.
            if (isCashBook && IsPureCashPrematureReversalVoucher(v, targetLedgerIds))
            {
                foreach (var vd in nonBookDetails)
                {
                    if (vd.Amount <= 0m) continue;
                    if (string.Equals(vd.DrCr, "Dr", StringComparison.OrdinalIgnoreCase))
                        AddBookGroupEntry(paymentsDict, v, vd, vd.Amount);
                    else if (string.Equals(vd.DrCr, "Cr", StringComparison.OrdinalIgnoreCase))
                        AddBookGroupEntry(receiptsDict, v, vd, vd.Amount);
                }
                return;
            }

            // Case 1: Pure internal Contra within the selected book ledgers (e.g. Bank A -> Bank B in All-Banks view)
            // or balanced internal book movement where bookDr == bookCr.
            if (nonBookDetails.Count == 0 || bookDr == bookCr)
            {
                foreach (var bvd in bookDetails)
                {
                    if (bvd.DrCr == "Dr")
                        AddBookGroupEntry(receiptsDict, v, bvd, bvd.Amount);
                    else if (bvd.DrCr == "Cr")
                        AddBookGroupEntry(paymentsDict, v, bvd, bvd.Amount);
                }
                return;
            }

            // Case 2: Net inflow (bookDr > bookCr) or Net outflow (bookCr > bookDr).
            // Scale opposite non-book lines proportionally to netBookAmount so multi-split vouchers with deductions
            // (e.g. Loan Disbursement 1,00,000 with 5,000 Share deduction and 95,000 Bank/Cash payout) tally 100% with GL!
            bool isNetReceipt = bookDr > bookCr;
            decimal netBookAmount = isNetReceipt ? (bookDr - bookCr) : (bookCr - bookDr);
            var targetDict = isNetReceipt ? receiptsDict : paymentsDict;
            string oppositeDrCr = isNetReceipt ? "Cr" : "Dr";

            var oppositeLines = nonBookDetails.Where(vd => vd.DrCr == oppositeDrCr && vd.Amount > 0).ToList();
            if (oppositeLines.Count == 0)
            {
                foreach (var bvd in bookDetails)
                {
                    if (bvd.DrCr == "Dr")
                        AddBookGroupEntry(receiptsDict, v, bvd, bvd.Amount);
                    else if (bvd.DrCr == "Cr")
                        AddBookGroupEntry(paymentsDict, v, bvd, bvd.Amount);
                }
                return;
            }

            decimal totalOpposite = oppositeLines.Sum(vd => vd.Amount);
            if (totalOpposite == netBookAmount)
            {
                foreach (var vd in oppositeLines)
                {
                    AddBookGroupEntry(targetDict, v, vd, vd.Amount);
                }
            }
            else
            {
                decimal allocated = 0m;
                for (int i = 0; i < oppositeLines.Count; i++)
                {
                    var vd = oppositeLines[i];
                    decimal lineAmt = (i == oppositeLines.Count - 1)
                        ? Math.Max(0m, netBookAmount - allocated)
                        : Math.Round(netBookAmount * (vd.Amount / totalOpposite), 2);
                    allocated += lineAmt;
                    AddBookGroupEntry(targetDict, v, vd, lineAmt);
                }
            }
        }

        // GET: api/Reports/BankBookBatch
        [HttpGet("BankBookBatch")]
        public Task<ActionResult<CashBookBatchResponseDto>> GetBankBookBatch([FromQuery] DateTime date, [FromQuery] DateTime? toDate, [FromQuery] int? branchId, [FromQuery] int? bankLedgerId = null)
        {
            return GetCashBookBatch(date, toDate, branchId, "Bank", bankLedgerId);
        }

        // GET: api/Reports/CashBookBatch
        [HttpGet("CashBookBatch")]
        public async Task<ActionResult<CashBookBatchResponseDto>> GetCashBookBatch([FromQuery] DateTime date, [FromQuery] DateTime? toDate, [FromQuery] int? branchId, [FromQuery] string? bookMode = "Cash", [FromQuery] int? bankLedgerId = null)
        {
            DateTime rangeStart = DateTime.SpecifyKind(date.Date, DateTimeKind.Unspecified);
            DateTime rangeEnd = User.ResolveReportRangeEnd(toDate, date, Request);

            var ledgers = await _context.Ledgers.AsNoTracking().Include(l => l.AccountGroup).ToListAsync();
            var targetLedgerIds = await ResolveBookTargetLedgerIdsAsync(ledgers, branchId, bookMode, bankLedgerId);
            var fyBaseline = await Helpers.FinancialYearBaselineHelper.ResolveBaselineAsync(_context, rangeStart, branchId: branchId);
            var obMap = await GetBranchLedgerOpeningBalanceMapAsync(branchId, preResolvedBaseline: fyBaseline);

            decimal baseOpeningDr = 0;
            decimal baseOpeningCr = 0;

            foreach (var lId in targetLedgerIds)
            {
                if (obMap.TryGetValue(lId, out var obEntry))
                {
                    baseOpeningDr += obEntry.Dr;
                    baseOpeningCr += obEntry.Cr;
                }
            }

            if (targetLedgerIds.Count > 0)
            {
                var priorDrQuery = _context.VoucherDetails.AsNoTracking()
                    .Where(vd => targetLedgerIds.Contains(vd.LedgerID) && vd.DrCr == "Dr" && vd.Voucher != null && (vd.Voucher.Status == "Approved" || string.IsNullOrEmpty(vd.Voucher.Status) || vd.Voucher.Status == "Posted") && vd.Voucher.Status != "Rejected" && vd.Voucher.Status != "Cancelled" && vd.Voucher.VoucherDate < rangeStart);
                var priorCrQuery = _context.VoucherDetails.AsNoTracking()
                    .Where(vd => targetLedgerIds.Contains(vd.LedgerID) && vd.DrCr == "Cr" && vd.Voucher != null && (vd.Voucher.Status == "Approved" || string.IsNullOrEmpty(vd.Voucher.Status) || vd.Voucher.Status == "Posted") && vd.Voucher.Status != "Rejected" && vd.Voucher.Status != "Cancelled" && vd.Voucher.VoucherDate < rangeStart);

                if (fyBaseline.BaselineStartDate.HasValue)
                {
                    priorDrQuery = priorDrQuery.Where(vd => vd.Voucher != null && vd.Voucher.VoucherDate >= fyBaseline.BaselineStartDate.Value);
                    priorCrQuery = priorCrQuery.Where(vd => vd.Voucher != null && vd.Voucher.VoucherDate >= fyBaseline.BaselineStartDate.Value);
                }

                if (branchId.HasValue && branchId.Value > 0)
                {
                    priorDrQuery = priorDrQuery.Where(vd => vd.Voucher != null && vd.Voucher.BranchID == branchId.Value);
                    priorCrQuery = priorCrQuery.Where(vd => vd.Voucher != null && vd.Voucher.BranchID == branchId.Value);
                }

                baseOpeningDr += await priorDrQuery.SumAsync(vd => (decimal?)vd.Amount) ?? 0m;
                baseOpeningCr += await priorCrQuery.SumAsync(vd => (decimal?)vd.Amount) ?? 0m;
            }

            var vouchersQuery = _context.Vouchers.AsNoTracking()
                .AsSplitQuery()
                .Include(v => v.VoucherDetails)
                    .ThenInclude(vd => vd.Ledger)
                .Include(v => v.VoucherDetails)
                    .ThenInclude(vd => vd.Customer)
                .Include(v => v.VoucherDetails)
                    .ThenInclude(vd => vd.Member)
                        .ThenInclude(m => m!.Customer)
                .Where(v => (v.Status == "Approved" || string.IsNullOrEmpty(v.Status) || v.Status == "Posted") && v.Status != "Rejected" && v.Status != "Cancelled" && v.VoucherDate >= rangeStart && v.VoucherDate <= rangeEnd);

            if (branchId.HasValue && branchId.Value > 0)
            {
                vouchersQuery = vouchersQuery.Where(v => v.BranchID == branchId.Value);
            }

            var allVouchers = await vouchersQuery.ToListAsync();

            var vouchersByDate = allVouchers
                .GroupBy(v => v.VoucherDate.Date)
                .ToDictionary(g => g.Key, g => g.ToList());

            var batchResponse = new CashBookBatchResponseDto();
            decimal runningDr = baseOpeningDr;
            decimal runningCr = baseOpeningCr;

            for (var currentDate = rangeStart.Date; currentDate <= rangeEnd.Date; currentDate = currentDate.AddDays(1))
            {
                var response = new CashBookResponseDto();

                if (runningDr > runningCr)
                {
                    response.OpeningBalance = runningDr - runningCr;
                    response.OpeningType = "Dr";
                }
                else if (runningCr > runningDr)
                {
                    response.OpeningBalance = runningCr - runningDr;
                    response.OpeningType = "Cr";
                }
                else
                {
                    response.OpeningBalance = 0;
                    response.OpeningType = "";
                }

                var receiptsDict = new Dictionary<int, CashBookGroupDto>();
                var paymentsDict = new Dictionary<int, CashBookGroupDto>();

                if (vouchersByDate.TryGetValue(currentDate, out var dayVouchers))
                {
                    foreach (var v in dayVouchers)
                    {
                        AddVoucherToBookGroups(v, targetLedgerIds, receiptsDict, paymentsDict, isCashBook: !string.Equals(bookMode, "Bank", StringComparison.OrdinalIgnoreCase));
                    }
                }

                response.Receipts = receiptsDict.Values.OrderBy(g => g.LedgerId).ToList();
                response.Payments = paymentsDict.Values.OrderBy(g => g.LedgerId).ToList();

                response.TotalReceipts = response.Receipts.Sum(g => g.TotalAmount);
                response.TotalPayments = response.Payments.Sum(g => g.TotalAmount);

                runningDr += response.TotalReceipts;
                runningCr += response.TotalPayments;

                if (runningDr > runningCr)
                {
                    response.ClosingBalance = runningDr - runningCr;
                    response.ClosingType = "Dr";
                }
                else if (runningCr > runningDr)
                {
                    response.ClosingBalance = runningCr - runningDr;
                    response.ClosingType = "Cr";
                }
                else
                {
                    response.ClosingBalance = 0;
                    response.ClosingType = "";
                }

                bool hasTransactions = response.Receipts.Count > 0 || response.Payments.Count > 0;
                if (hasTransactions || rangeStart.Date == rangeEnd.Date)
                {
                    batchResponse.Days.Add(new CashBookDayDto
                    {
                        Date = currentDate.ToString("yyyy-MM-dd"),
                        Data = response
                    });
                }
            }

            return Ok(batchResponse);
        }

        // GET: api/Reports/BankBook
        [HttpGet("BankBook")]
        public Task<ActionResult<CashBookResponseDto>> GetBankBook([FromQuery] DateTime date, [FromQuery] DateTime? toDate, [FromQuery] int? branchId, [FromQuery] int? bankLedgerId = null)
        {
            return GetCashBook(date, toDate, branchId, "Bank", bankLedgerId);
        }

        // GET: api/Reports/CashBook
        [HttpGet("CashBook")]
        public async Task<ActionResult<CashBookResponseDto>> GetCashBook([FromQuery] DateTime date, [FromQuery] DateTime? toDate, [FromQuery] int? branchId, [FromQuery] string? bookMode = "Cash", [FromQuery] int? bankLedgerId = null)
        {
            DateTime startDate = DateTime.SpecifyKind(date.Date, DateTimeKind.Unspecified);
            DateTime endDate = User.ResolveReportRangeEnd(toDate, date, Request);

            var ledgers = await _context.Ledgers.AsNoTracking().Include(l => l.AccountGroup).ToListAsync();
            var targetLedgerIds = await ResolveBookTargetLedgerIdsAsync(ledgers, branchId, bookMode, bankLedgerId);
            var fyBaseline = await Helpers.FinancialYearBaselineHelper.ResolveBaselineAsync(_context, startDate, branchId: branchId);
            var obMap = await GetBranchLedgerOpeningBalanceMapAsync(branchId, preResolvedBaseline: fyBaseline);

            decimal openingDr = 0;
            decimal openingCr = 0;

            foreach (var lId in targetLedgerIds)
            {
                if (obMap.TryGetValue(lId, out var obEntry))
                {
                    openingDr += obEntry.Dr;
                    openingCr += obEntry.Cr;
                }
            }

            if (targetLedgerIds.Count > 0)
            {
                var priorDrQuery = _context.VoucherDetails.AsNoTracking()
                    .Where(vd => targetLedgerIds.Contains(vd.LedgerID) && vd.DrCr == "Dr" && vd.Voucher != null && (vd.Voucher.Status == "Approved" || string.IsNullOrEmpty(vd.Voucher.Status) || vd.Voucher.Status == "Posted") && vd.Voucher.Status != "Rejected" && vd.Voucher.Status != "Cancelled" && vd.Voucher.VoucherDate < startDate);
                var priorCrQuery = _context.VoucherDetails.AsNoTracking()
                    .Where(vd => targetLedgerIds.Contains(vd.LedgerID) && vd.DrCr == "Cr" && vd.Voucher != null && (vd.Voucher.Status == "Approved" || string.IsNullOrEmpty(vd.Voucher.Status) || vd.Voucher.Status == "Posted") && vd.Voucher.Status != "Rejected" && vd.Voucher.Status != "Cancelled" && vd.Voucher.VoucherDate < startDate);

                if (fyBaseline.BaselineStartDate.HasValue)
                {
                    priorDrQuery = priorDrQuery.Where(vd => vd.Voucher != null && vd.Voucher.VoucherDate >= fyBaseline.BaselineStartDate.Value);
                    priorCrQuery = priorCrQuery.Where(vd => vd.Voucher != null && vd.Voucher.VoucherDate >= fyBaseline.BaselineStartDate.Value);
                }

                if (branchId.HasValue && branchId.Value > 0)
                {
                    priorDrQuery = priorDrQuery.Where(vd => vd.Voucher != null && vd.Voucher.BranchID == branchId.Value);
                    priorCrQuery = priorCrQuery.Where(vd => vd.Voucher != null && vd.Voucher.BranchID == branchId.Value);
                }

                openingDr += await priorDrQuery.SumAsync(vd => (decimal?)vd.Amount) ?? 0m;
                openingCr += await priorCrQuery.SumAsync(vd => (decimal?)vd.Amount) ?? 0m;
            }

            var response = new CashBookResponseDto();

            if (openingDr > openingCr)
            {
                response.OpeningBalance = openingDr - openingCr;
                response.OpeningType = "Dr";
            }
            else if (openingCr > openingDr)
            {
                response.OpeningBalance = openingCr - openingDr;
                response.OpeningType = "Cr";
            }
            else
            {
                response.OpeningBalance = 0;
                response.OpeningType = "";
            }

            var vouchersQuery = _context.Vouchers.AsNoTracking()
                .AsSplitQuery()
                .Include(v => v.VoucherDetails)
                    .ThenInclude(vd => vd.Ledger)
                .Include(v => v.VoucherDetails)
                    .ThenInclude(vd => vd.Customer)
                .Include(v => v.VoucherDetails)
                    .ThenInclude(vd => vd.Member)
                        .ThenInclude(m => m!.Customer)
                .Where(v => (v.Status == "Approved" || string.IsNullOrEmpty(v.Status) || v.Status == "Posted") && v.Status != "Rejected" && v.Status != "Cancelled" && v.VoucherDate >= startDate && v.VoucherDate <= endDate);
            if (branchId.HasValue && branchId.Value > 0)
            {
                vouchersQuery = vouchersQuery.Where(v => v.BranchID == branchId.Value);
            }
            var vouchers = await vouchersQuery.ToListAsync();

            var receiptsDict = new Dictionary<int, CashBookGroupDto>();
            var paymentsDict = new Dictionary<int, CashBookGroupDto>();

            foreach (var v in vouchers)
            {
                AddVoucherToBookGroups(v, targetLedgerIds, receiptsDict, paymentsDict, isCashBook: !string.Equals(bookMode, "Bank", StringComparison.OrdinalIgnoreCase));
            }

            response.Receipts = receiptsDict.Values.OrderBy(g => g.LedgerId).ToList();
            response.Payments = paymentsDict.Values.OrderBy(g => g.LedgerId).ToList();

            response.TotalReceipts = response.Receipts.Sum(g => g.TotalAmount);
            response.TotalPayments = response.Payments.Sum(g => g.TotalAmount);

            decimal runningBalDr = response.OpeningType == "Dr" ? response.OpeningBalance : 0;
            decimal runningBalCr = response.OpeningType == "Cr" ? response.OpeningBalance : 0;

            runningBalDr += response.TotalReceipts;
            runningBalCr += response.TotalPayments;

            if (runningBalDr > runningBalCr)
            {
                response.ClosingBalance = runningBalDr - runningBalCr;
                response.ClosingType = "Dr";
            }
            else if (runningBalCr > runningBalDr)
            {
                response.ClosingBalance = runningBalCr - runningBalDr;
                response.ClosingType = "Cr";
            }
            else
            {
                response.ClosingBalance = 0;
                response.ClosingType = "";
            }

            return Ok(response);
        }

        // GET: api/Reports/MemberBalances
        [HttpGet("MemberBalances")]
        public async Task<ActionResult<IEnumerable<MemberBalanceReportDto>>> GetMemberBalances([FromQuery] int ledgerId, [FromQuery] DateTime? asOfDate, [FromQuery] int? branchId)
        {
            asOfDate = User.ResolveReportDate(asOfDate, Request);
            var sessionCutoffEnd = User.ResolveReportCutoffEnd(asOfDate, Request);

            var targetLedger = await _context.Ledgers.FindAsync(ledgerId);
            bool isShareLedger = targetLedger != null && (
                targetLedger.AccountType == "Share Capital" || 
                targetLedger.LedgerName.Contains("भाग") || 
                targetLedger.LedgerName.Contains("शेअर्स") ||
                targetLedger.LedgerName.ToLower().Contains("share")
            );

            var membersQuery = _context.Members.Include(m => m.Customer).AsQueryable();
            if (branchId.HasValue && branchId.Value > 0)
            {
                membersQuery = membersQuery.Where(m => m.BranchID == branchId.Value);
            }
            if (sessionCutoffEnd.HasValue)
            {
                membersQuery = membersQuery.Where(m => m.JoiningDate <= sessionCutoffEnd.Value);
            }
            var members = await membersQuery.ToListAsync();

            // Get opening balances for this ledger
            var openingBalancesList = await _context.MemberOpeningBalances
                .Where(m => m.LedgerID == ledgerId)
                .ToListAsync();

            // CustomerID-First: get all APPROVED voucher details for this ledger up to asOfDate
            var query = _context.VoucherDetails.AsNoTracking()
                .Include(vd => vd.Voucher)
                .Where(vd => vd.LedgerID == ledgerId
                          && (vd.CustomerID != null || vd.MemberID != null)
                          && vd.Voucher != null
                          && (vd.Voucher.Status == "Approved" || string.IsNullOrEmpty(vd.Voucher.Status) || vd.Voucher.Status == "Posted")
                          && vd.Voucher.Status != "Rejected"
                          && vd.Voucher.Status != "Cancelled");

            if (asOfDate.HasValue)
            {
                var dateEnd = asOfDate.Value.Date.AddDays(1).AddTicks(-1);
                query = query.Where(vd => vd.Voucher != null && vd.Voucher.VoucherDate <= dateEnd);
            }
            if (branchId.HasValue && branchId.Value > 0)
            {
                query = query.Where(vd => vd.Voucher != null && vd.Voucher.BranchID == branchId.Value);
            }

            var voucherDetails = await query.ToListAsync();

            var memberCustomerIds = members.Where(m => m.CustomerID.HasValue).Select(m => m.CustomerID!.Value).ToHashSet();

            var result = new List<MemberBalanceReportDto>();

            foreach (var member in members)
            {
                int? custId = member.CustomerID;
                int memId = member.MemberID;

                var matchingObs = openingBalancesList.Where(ob =>
                    custId.HasValue
                        ? (ob.CustomerID.HasValue ? ob.CustomerID.Value == custId.Value : ob.MemberID == memId)
                        : (!ob.CustomerID.HasValue && ob.MemberID == memId)).ToList();

                var matchingVds = voucherDetails.Where(vd =>
                    custId.HasValue
                        ? (vd.CustomerID.HasValue ? vd.CustomerID.Value == custId.Value : vd.MemberID == memId)
                        : (!vd.CustomerID.HasValue && vd.MemberID == memId)).ToList();

                decimal obNet = matchingObs.Sum(ob => ob.BalanceType == "Dr" ? ob.Amount : -ob.Amount);
                decimal drSum = matchingVds.Where(vd => vd.DrCr == "Dr").Sum(vd => vd.Amount);
                decimal crSum = matchingVds.Where(vd => vd.DrCr == "Cr").Sum(vd => vd.Amount);

                decimal netBal = obNet + drSum - crSum;
                if (netBal != 0)
                {
                    result.Add(new MemberBalanceReportDto
                    {
                        MemberId = member.MemberID,
                        CustomerID = custId,
                        MemberCode = member.MemberCode ?? "",
                        LegacyMemberNo = member.LegacyMemberNo ?? "",
                        CIFNo = member.Customer?.CIFNo ?? "",
                        MemberName = member.Customer != null ? string.Join(" ", new[] { member.Customer.FirstName, member.Customer.MiddleName, member.Customer.LastName }.Where(s => !string.IsNullOrWhiteSpace(s))).Trim() : "",
                        Balance = Math.Abs(netBal),
                        BalanceType = netBal > 0 ? "Dr" : "Cr"
                    });
                }
            }

            // Include non-member Customers (CustomerID-only depositors/borrowers without a Member record)
            var nonMemberCustomerIds = voucherDetails.Where(vd => vd.CustomerID.HasValue && !memberCustomerIds.Contains(vd.CustomerID.Value)).Select(vd => vd.CustomerID!.Value)
                .Union(openingBalancesList.Where(ob => ob.CustomerID.HasValue && !memberCustomerIds.Contains(ob.CustomerID.Value)).Select(ob => ob.CustomerID!.Value))
                .Distinct()
                .ToList();

            if (nonMemberCustomerIds.Count > 0)
            {
                var nonMemberCustomersQuery = _context.Customers.AsNoTracking().Where(c => nonMemberCustomerIds.Contains(c.CustomerID));
                if (branchId.HasValue && branchId.Value > 0)
                {
                    nonMemberCustomersQuery = nonMemberCustomersQuery.Where(c => c.BranchID == branchId.Value);
                }
                if (sessionCutoffEnd.HasValue)
                {
                    nonMemberCustomersQuery = nonMemberCustomersQuery.Where(c => c.RegistrationDate <= sessionCutoffEnd.Value);
                }
                var nonMemberCustomers = await nonMemberCustomersQuery.ToListAsync();

                foreach (var cust in nonMemberCustomers)
                {
                    var matchingObs = openingBalancesList.Where(ob => ob.CustomerID == cust.CustomerID).ToList();
                    var matchingVds = voucherDetails.Where(vd => vd.CustomerID == cust.CustomerID).ToList();

                    decimal obNet = matchingObs.Sum(ob => ob.BalanceType == "Dr" ? ob.Amount : -ob.Amount);
                    decimal drSum = matchingVds.Where(vd => vd.DrCr == "Dr").Sum(vd => vd.Amount);
                    decimal crSum = matchingVds.Where(vd => vd.DrCr == "Cr").Sum(vd => vd.Amount);

                    decimal netBal = obNet + drSum - crSum;
                    if (netBal != 0)
                    {
                        result.Add(new MemberBalanceReportDto
                        {
                            MemberId = cust.CustomerID,
                            CustomerID = cust.CustomerID,
                            MemberCode = cust.CIFNo ?? $"CUST-{cust.CustomerID}",
                            LegacyMemberNo = "",
                            CIFNo = cust.CIFNo ?? "",
                            MemberName = string.Join(" ", new[] { cust.FirstName, cust.MiddleName, cust.LastName }.Where(s => !string.IsNullOrWhiteSpace(s))).Trim(),
                            Balance = Math.Abs(netBal),
                            BalanceType = netBal > 0 ? "Dr" : "Cr"
                        });
                    }
                }
            }

            return Ok(result.OrderBy(r => r.MemberCode).ToList());
        }

        [HttpGet("LoanDisbursementRegister")]
        public async Task<ActionResult<IEnumerable<LoanDisbursementRegisterDto>>> GetLoanDisbursementRegister([FromQuery] DateTime? fromDate, [FromQuery] DateTime? toDate, [FromQuery] int? branchId)
        {
            toDate = UserContextExtensions.ResolveReportUpperBoundToday(toDate);

            var query = _context.LoanDisbursements
                .AsNoTracking()
                .AsSplitQuery()
                .Include(d => d.Voucher)
                .Include(d => d.LoanAccount!)
                    .ThenInclude(a => a!.Customer)
                .Include(d => d.LoanAccount!)
                    .ThenInclude(a => a!.Member)
                        .ThenInclude(m => m!.Customer)
                .Include(d => d.LoanAccount!)
                    .ThenInclude(a => a!.Guarantor1Customer)
                .Include(d => d.LoanAccount!)
                    .ThenInclude(a => a!.Guarantor2Customer)
                .Include(d => d.LoanAccount!)
                    .ThenInclude(a => a!.LoanRate)
                .AsQueryable();

            if (fromDate.HasValue)
                query = query.Where(d => d.DisbursementDate >= fromDate.Value.Date);
            
            if (toDate.HasValue)
            {
                var toDateEnd = toDate.Value.Date.AddDays(1).AddTicks(-1);
                query = query.Where(d => d.DisbursementDate <= toDateEnd);
            }
            if (branchId.HasValue && branchId.Value > 0)
            {
                query = query.Where(d => d.LoanAccount != null && d.LoanAccount.BranchID == branchId.Value);
            }

            var disbursements = await query.OrderBy(d => d.DisbursementDate).ThenBy(d => d.LoanDisbursementID).ToListAsync();

            var resultList = disbursements.Select(d =>
            {
                var acc = d.LoanAccount;
                var cust = acc?.Customer;
                var mem = acc?.Member;
                var memCust = mem?.Customer;
                string bName = cust != null
                    ? string.Join(" ", new[] { cust.FirstName, cust.MiddleName, cust.LastName }.Where(s => !string.IsNullOrWhiteSpace(s))).Trim()
                    : (memCust != null ? string.Join(" ", new[] { memCust.FirstName, memCust.MiddleName, memCust.LastName }.Where(s => !string.IsNullOrWhiteSpace(s))).Trim() : "");
                string cif = cust?.CIFNo ?? memCust?.CIFNo ?? "";
                string mCode = mem?.MemberCode ?? "";

                var g1Cust = acc?.Guarantor1Customer;
                var g2Cust = acc?.Guarantor2Customer;

                return new LoanDisbursementRegisterDto
                {
                    LoanDisbursementID = d.LoanDisbursementID,
                    DisbursementDate = d.DisbursementDate,
                    LoanAccountNo = acc?.LoanAccountNo ?? "",
                    LegacyAccountNumber = acc?.LegacyAccountNumber ?? "",
                    CifNo = cif,
                    MemberCode = mCode,
                    BorrowerName = bName,
                    LoanType = !string.IsNullOrWhiteSpace(acc?.LoanRate?.ShortName) ? acc.LoanRate.ShortName : (acc?.LoanRate?.LoanType ?? ""),
                    SanctionedAmount = d.SanctionedAmount,
                    ShareDeduction = d.ShareDeduction,
                    DepositDeduction = 0,
                    OtherDeductions = d.ProcessingFee + d.InsuranceDeduction + d.StationeryCharges + d.OtherDeductions,
                    NetAmountPaid = d.NetAmountPaid,
                    Guarantor1Name = g1Cust != null ? string.Join(" ", new[] { g1Cust.FirstName, g1Cust.MiddleName, g1Cust.LastName }.Where(s => !string.IsNullOrWhiteSpace(s))).Trim() : "",
                    Guarantor2Name = g2Cust != null ? string.Join(" ", new[] { g2Cust.FirstName, g2Cust.MiddleName, g2Cust.LastName }.Where(s => !string.IsNullOrWhiteSpace(s))).Trim() : "",
                    VoucherNo = d.Voucher?.VoucherNo,
                    PassingStatus = d.Voucher != null ? (string.IsNullOrWhiteSpace(d.Voucher.Status) ? "Approved" : d.Voucher.Status) : null
                };
            });

            return Ok(resultList);
        }

        [HttpGet("LoanCollectionRegister")]
        public async Task<ActionResult<IEnumerable<LoanCollectionRegisterDto>>> GetLoanCollectionRegister([FromQuery] DateTime? fromDate, [FromQuery] DateTime? toDate, [FromQuery] int? branchId)
        {
            toDate = UserContextExtensions.ResolveReportUpperBoundToday(toDate);

            var query = _context.LoanCollections
                .AsNoTracking()
                .AsSplitQuery()
                .Include(c => c.Voucher)
                .Include(c => c.Branch)
                .Include(c => c.Fees!)
                    .ThenInclude(f => f.Ledger)
                .Include(c => c.LoanAccount!)
                    .ThenInclude(a => a!.Branch)
                .Include(c => c.LoanAccount!)
                    .ThenInclude(a => a!.Customer)
                .Include(c => c.LoanAccount!)
                    .ThenInclude(a => a!.Member)
                        .ThenInclude(m => m!.Customer)
                .Include(c => c.LoanAccount!)
                    .ThenInclude(a => a!.LoanRate)
                .AsQueryable();

            if (fromDate.HasValue)
                query = query.Where(c => c.CollectionDate >= fromDate.Value.Date);
            
            if (toDate.HasValue)
            {
                var toDateEnd = toDate.Value.Date.AddDays(1).AddTicks(-1);
                query = query.Where(c => c.CollectionDate <= toDateEnd);
            }
            if (branchId.HasValue && branchId.Value > 0)
            {
                // Filter by collecting branch (where cash entered the counter and physical drawer)
                query = query.Where(c => c.BranchID == branchId.Value);
            }

            var collections = await query.OrderBy(c => c.CollectionDate).ThenBy(c => c.LoanCollectionID).ToListAsync();

            var resultList = collections.Select(c =>
            {
                var acc = c.LoanAccount;
                var cust = acc?.Customer;
                var mem = acc?.Member;
                var memCust = mem?.Customer;
                string mName = cust != null
                    ? string.Join(" ", new[] { cust.FirstName, cust.MiddleName, cust.LastName }.Where(s => !string.IsNullOrWhiteSpace(s))).Trim()
                    : (memCust != null ? string.Join(" ", new[] { memCust.FirstName, memCust.MiddleName, memCust.LastName }.Where(s => !string.IsNullOrWhiteSpace(s))).Trim() : "");
                string cif = cust?.CIFNo ?? memCust?.CIFNo ?? "";
                string mCode = mem?.MemberCode ?? "";

                decimal feesAmt = c.Fees?.Where(f => f.Amount > 0).Sum(f => f.Amount) ?? 0m;
                string? feesSummary = (c.Fees != null && c.Fees.Any(f => f.Amount > 0))
                    ? string.Join(", ", c.Fees.Where(f => f.Amount > 0).Select(f => $"{f.Ledger?.LedgerName ?? $"खाते #{f.LedgerID}"}: ₹{f.Amount:N2}"))
                    : null;

                return new LoanCollectionRegisterDto
                {
                    LoanCollectionID = c.LoanCollectionID,
                    CollectionDate = c.CollectionDate,
                    ReceiptNo = c.ReceiptNo ?? "",
                    LoanAccountNo = acc?.LoanAccountNo ?? "",
                    LegacyAccountNumber = acc?.LegacyAccountNumber ?? "",
                    CifNo = cif,
                    MemberCode = mCode,
                    MemberName = mName,
                    LoanType = !string.IsNullOrWhiteSpace(acc?.LoanRate?.ShortName) ? acc.LoanRate.ShortName : (acc?.LoanRate?.LoanType ?? ""),
                    PrincipalCollected = c.PrincipalCollected,
                    ReceivableInterestCollected = c.ReceivableInterestCollected,
                    InterestCollected = c.InterestCollected,
                    PenaltyInterestCollected = c.PenaltyInterestCollected,
                    SurchargeCollected = c.SurchargeCollected,
                    FeesCollected = feesAmt,
                    TotalAmountReceived = c.TotalAmountReceived,
                    GrandTotalReceived = c.TotalAmountReceived + feesAmt,
                    FeesSummary = feesSummary,
                    PaymentMode = c.PaymentMode,
                    BranchID = c.BranchID,
                    BranchName = c.Branch?.BranchName ?? $"शाखा #{c.BranchID}",
                    HomeBranchID = c.HomeBranchID ?? acc?.BranchID,
                    HomeBranchName = acc?.Branch?.BranchName ?? (c.HomeBranchID.HasValue ? $"शाखा #{c.HomeBranchID}" : ""),
                    IsCrossBranch = c.IsCrossBranch || (c.HomeBranchID.HasValue && c.HomeBranchID != c.BranchID) || (acc != null && acc.BranchID != c.BranchID),
                    VoucherID = c.VoucherID,
                    HomeBranchVoucherID = c.HomeBranchVoucherID,
                    VoucherNo = c.Voucher?.VoucherNo,
                    PassingStatus = c.Voucher != null ? (string.IsNullOrWhiteSpace(c.Voucher.Status) ? "Approved" : c.Voucher.Status) : null
                };
            });

            return Ok(resultList);
        }

        // GET: api/Reports/LoanLedger?loanAccountId=1&fromDate=2024-04-01&toDate=2025-03-31
        [HttpGet("LoanLedger")]
        public async Task<ActionResult<LoanLedgerReportDto>> GetLoanLedger([FromQuery] int loanAccountId, [FromQuery] DateTime fromDate, [FromQuery] DateTime toDate)
        {
            try
            {
                var sanstha = await _context.SansthaDetails.FirstOrDefaultAsync();
                var loanAccount = await _context.LoanAccounts
                    .AsNoTracking()
                    .AsSplitQuery()
                    .Include(la => la.Customer)
                    .Include(la => la.Member).ThenInclude(m => m!.Customer)
                    .Include(la => la.LoanRate)
                    .Include(la => la.Branch)
                    .Include(la => la.LoanApplication)
                    .FirstOrDefaultAsync(la => la.LoanAccountID == loanAccountId);

                if (loanAccount == null) return NotFound("Loan Account not found");

                // Branch isolation guard: non-HO branch users can only inspect their own branch's loan ledger
                if (User?.Identity?.IsAuthenticated == true && loanAccount.BranchID > 0 && !User.CanAccessBranch(loanAccount.BranchID))
                {
                    return Forbid();
                }

                DateTime fromDateStart = fromDate.Date;
                DateTime toDateStart = (User?.Identity?.IsAuthenticated == true ? User.ResolveReportDate(toDate, Request) : null)
                    ?? (toDate.Year >= 1900 ? toDate.Date : DateTime.Today);
                DateTime toDateEnd = toDateStart.AddDays(1).AddTicks(-1);
                DateTime? sessionCutoffEnd = (User?.Identity?.IsAuthenticated == true || toDateStart < DateTime.Today)
                    ? DateTime.SpecifyKind(toDateEnd, DateTimeKind.Unspecified)
                    : null;

                var cust = loanAccount.Customer;
                var mem = loanAccount.Member;
                var memCust = mem?.Customer;
                string bName = cust != null
                    ? $"{cust.FirstName} {cust.MiddleName} {cust.LastName}".Trim()
                    : (memCust != null ? $"{memCust.FirstName} {memCust.MiddleName} {memCust.LastName}".Trim() : "");
                string aadhaar = cust?.AadhaarNo ?? memCust?.AadhaarNo ?? "";
                string pan = cust?.PANNo ?? memCust?.PANNo ?? "";
                string cif = cust?.CIFNo ?? memCust?.CIFNo ?? "";

                var report = new LoanLedgerReportDto
                {
                    SansthaInfo = sanstha,
                    LoanType = !string.IsNullOrWhiteSpace(loanAccount.LoanRate?.ShortName) ? loanAccount.LoanRate.ShortName : (loanAccount.LoanRate?.LoanType ?? ""),
                    LoanAccountNo = loanAccount.LoanAccountNo ?? "",
                    LegacyAccountNumber = loanAccount.LegacyAccountNumber,
                    Status = loanAccount.Status,
                    SanctionedAmount = loanAccount.SanctionedAmount,
                    MemberName = bName,
                    InterestRate = loanAccount.InterestRate,
                    DisbursementDate = loanAccount.LoanDisbursementDate,
                    InstallmentAmount = loanAccount.InstallmentAmount,
                    AadhaarNo = aadhaar,
                    PanNo = pan,
                    CifNo = cif,
                    MaturityDate = loanAccount.MaturityDate,
                    DurationMonths = loanAccount.DurationMonths,
                    OverdueAmount = loanAccount.OverdueInterestBalance,
                    BranchName = loanAccount.Branch?.BranchName ?? "मुख्य शाखा",
                    PrincipalBalance = loanAccount.PrincipalBalance,
                    MobileNo = cust?.MobileNo ?? memCust?.MobileNo ?? "",
                    LegacyCustomerNo = cust?.LegacyCustomerNo ?? memCust?.LegacyCustomerNo,
                    InstallmentFrequency = !string.IsNullOrWhiteSpace(loanAccount.InstallmentFrequency)
                        ? loanAccount.InstallmentFrequency
                        : (loanAccount.LoanRate?.InstallmentType ?? loanAccount.LoanRate?.LoanInstallmentType ?? "मासिक"),
                    InterestCalculationMethod = loanAccount.LoanRate?.InterestCalculationMethod,
                    LoanInstallmentType = loanAccount.LoanRate?.LoanInstallmentType,
                    CollateralCategory = loanAccount.LoanRate?.CollateralCategory,
                    SecurityDetails = !string.IsNullOrWhiteSpace(loanAccount.SecurityDetails)
                        ? loanAccount.SecurityDetails
                        : (!string.IsNullOrWhiteSpace(loanAccount.LoanApplication?.SecurityDetails)
                            ? loanAccount.LoanApplication.SecurityDetails
                            : loanAccount.LoanRate?.SecurityType),
                    SecurityValue = loanAccount.SecurityValue > 0
                        ? loanAccount.SecurityValue
                        : (loanAccount.LoanApplication?.SecurityValue ?? 0),
                };

                // Guarantors (consistent full name with MiddleName across LoanAccount & LoanApplication)
                static string FormatCustomerFullName(Customer? c, string fallback)
                {
                    if (c == null) return fallback;
                    var full = string.Join(" ", new[] { c.FirstName, c.MiddleName, c.LastName }.Where(s => !string.IsNullOrWhiteSpace(s))).Trim();
                    return string.IsNullOrWhiteSpace(full) ? fallback : full;
                }

                if (loanAccount.Guarantor1CustomerID.HasValue && loanAccount.Guarantor1CustomerID.Value > 0)
                {
                    var gc1 = await _context.Customers.FindAsync(loanAccount.Guarantor1CustomerID.Value);
                    if (gc1 != null) report.Guarantors.Add(new LoanLedgerGuarantorDto { Name = FormatCustomerFullName(gc1, "") });
                }

                if (loanAccount.Guarantor2CustomerID.HasValue && loanAccount.Guarantor2CustomerID.Value > 0)
                {
                    var gc2 = await _context.Customers.FindAsync(loanAccount.Guarantor2CustomerID.Value);
                    if (gc2 != null) report.Guarantors.Add(new LoanLedgerGuarantorDto { Name = FormatCustomerFullName(gc2, "") });
                }

                // Fallback guarantors from LoanApplication
                if (report.Guarantors.Count == 0 && loanAccount.LoanApplication != null)
                {
                    if (loanAccount.LoanApplication.Guarantor1CustomerID.HasValue && loanAccount.LoanApplication.Guarantor1CustomerID.Value > 0)
                    {
                        var gc1 = await _context.Customers.FindAsync(loanAccount.LoanApplication.Guarantor1CustomerID.Value);
                        if (gc1 != null) report.Guarantors.Add(new LoanLedgerGuarantorDto { Name = FormatCustomerFullName(gc1, "") });
                    }
                    if (loanAccount.LoanApplication.Guarantor2CustomerID.HasValue && loanAccount.LoanApplication.Guarantor2CustomerID.Value > 0)
                    {
                        var gc2 = await _context.Customers.FindAsync(loanAccount.LoanApplication.Guarantor2CustomerID.Value);
                        if (gc2 != null) report.Guarantors.Add(new LoanLedgerGuarantorDto { Name = FormatCustomerFullName(gc2, "") });
                    }
                }

                // Fetch Pledged Deposit Collaterals (LoanDepositCollaterals + Direct Lien Fallback) with Legacy Deposit Account Numbers
                static string NormalizeDepositType(string? rawType)
                {
                    var t = (rawType ?? "").Trim();
                    if (t.Equals("FixedDeposit", StringComparison.OrdinalIgnoreCase) || t.Equals("FD", StringComparison.OrdinalIgnoreCase) || t.Contains("मुदत"))
                        return "FixedDeposit";
                    if (t.Equals("RecurringDeposit", StringComparison.OrdinalIgnoreCase) || t.Equals("RD", StringComparison.OrdinalIgnoreCase) || t.Contains("आवर्ती"))
                        return "RecurringDeposit";
                    if (t.Equals("PigmyDeposit", StringComparison.OrdinalIgnoreCase) || t.Contains("Pigmy", StringComparison.OrdinalIgnoreCase) || t.Contains("पिग्मी"))
                        return "PigmyDeposit";
                    if (t.Equals("SavingDeposit", StringComparison.OrdinalIgnoreCase) || t.Contains("Saving", StringComparison.OrdinalIgnoreCase) || t.Contains("बचत"))
                        return "SavingDeposit";
                    return t;
                }

                int? linkedAppId = loanAccount.LoanApplicationID;
                var rawCollaterals = await _context.LoanDepositCollaterals
                    .Where(c => c.LoanAccountID == loanAccount.LoanAccountID || (linkedAppId.HasValue && linkedAppId.Value > 0 && c.LoanApplicationID == linkedAppId.Value))
                    .OrderByDescending(c => c.LoanAccountID.HasValue)
                    .ThenBy(c => c.CollateralID)
                    .ToListAsync();

                var seenDeposits = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

                foreach (var col in rawCollaterals)
                {
                    string normType = NormalizeDepositType(col.CollateralType);

                    if (normType == "FixedDeposit")
                    {
                        var fd = await _context.FdAccounts
                            .Include(f => f.FdScheme)
                            .Include(f => f.Customer)
                            .FirstOrDefaultAsync(f => f.FdAccountID == col.DepositAccountID);
                        if (fd == null && !string.IsNullOrWhiteSpace(col.DepositAccountNo))
                        {
                            fd = await _context.FdAccounts
                                .Include(f => f.FdScheme)
                                .Include(f => f.Customer)
                                .FirstOrDefaultAsync(f => f.AccountNo == col.DepositAccountNo);
                        }

                        int resolvedId = fd?.FdAccountID ?? col.DepositAccountID;
                        string dedupKey = $"FixedDeposit:{resolvedId}:{fd?.AccountNo ?? col.DepositAccountNo}";
                        if (!seenDeposits.Add(dedupKey)) continue;

                        report.DepositCollaterals.Add(new LoanLedgerDepositCollateralDto
                        {
                            CollateralID = col.CollateralID,
                            CollateralType = "FixedDeposit",
                            DepositTypeLabel = "मुदत ठेव (FD)",
                            SchemeName = fd?.FdScheme?.SchemeName ?? "मुदत ठेव योजना",
                            DepositAccountID = resolvedId,
                            DepositAccountNo = fd?.AccountNo ?? col.DepositAccountNo,
                            LegacyDepositAccountNo = fd?.LegacyAccountNumber,
                            HolderName = FormatCustomerFullName(fd?.Customer, bName),
                            OpeningDate = fd?.OpeningDate,
                            MaturityDate = fd?.MaturityDate ?? col.MaturityDate,
                            InterestRate = fd?.InterestRate ?? 0,
                            DepositAmount = fd?.DepositAmount ?? col.DepositAmount,
                            CurrentBalance = fd?.DepositAmount ?? (col.CurrentDepositBalance > 0 ? col.CurrentDepositBalance : col.DepositAmount),
                            MaturityAmount = fd?.MaturityAmount,
                            LienAmount = col.LienAmount > 0 ? col.LienAmount : (fd?.LienAmount ?? col.DepositAmount),
                            LienStatus = !string.IsNullOrWhiteSpace(col.LienStatus) ? col.LienStatus : (fd?.IsLienMarked == true ? "LienMarked" : "Pledged"),
                            DepositStatus = fd?.Status ?? "Active"
                        });
                    }
                    else if (normType == "RecurringDeposit")
                    {
                        var rd = await _context.RdAccounts
                            .Include(r => r.RdScheme)
                            .Include(r => r.Customer)
                            .FirstOrDefaultAsync(r => r.RdAccountID == col.DepositAccountID);
                        if (rd == null && !string.IsNullOrWhiteSpace(col.DepositAccountNo))
                        {
                            rd = await _context.RdAccounts
                                .Include(r => r.RdScheme)
                                .Include(r => r.Customer)
                                .FirstOrDefaultAsync(r => r.AccountNo == col.DepositAccountNo);
                        }

                        int resolvedId = rd?.RdAccountID ?? col.DepositAccountID;
                        string dedupKey = $"RecurringDeposit:{resolvedId}:{rd?.AccountNo ?? col.DepositAccountNo}";
                        if (!seenDeposits.Add(dedupKey)) continue;

                        report.DepositCollaterals.Add(new LoanLedgerDepositCollateralDto
                        {
                            CollateralID = col.CollateralID,
                            CollateralType = "RecurringDeposit",
                            DepositTypeLabel = "आवर्ती ठेव (RD)",
                            SchemeName = rd?.RdScheme?.SchemeName ?? "आवर्ती ठेव योजना",
                            DepositAccountID = resolvedId,
                            DepositAccountNo = rd?.AccountNo ?? col.DepositAccountNo,
                            LegacyDepositAccountNo = rd?.LegacyAccountNumber,
                            HolderName = FormatCustomerFullName(rd?.Customer, bName),
                            OpeningDate = rd?.OpeningDate,
                            MaturityDate = rd?.MaturityDate ?? col.MaturityDate,
                            InterestRate = rd?.InterestRate ?? 0,
                            DepositAmount = rd?.TotalDepositedAmount ?? col.DepositAmount,
                            CurrentBalance = rd?.TotalDepositedAmount ?? (col.CurrentDepositBalance > 0 ? col.CurrentDepositBalance : col.DepositAmount),
                            MaturityAmount = rd?.MaturityAmount,
                            LienAmount = col.LienAmount > 0 ? col.LienAmount : (rd?.LienAmount ?? col.DepositAmount),
                            LienStatus = !string.IsNullOrWhiteSpace(col.LienStatus) ? col.LienStatus : (rd?.IsLienMarked == true ? "LienMarked" : "Pledged"),
                            DepositStatus = rd?.Status ?? "Active"
                        });
                    }
                    else if (normType == "PigmyDeposit")
                    {
                        var pg = await _context.PigmyAccounts
                            .Include(p => p.PigmyScheme)
                            .Include(p => p.Customer)
                            .FirstOrDefaultAsync(p => p.PigmyAccountID == col.DepositAccountID);
                        if (pg == null && !string.IsNullOrWhiteSpace(col.DepositAccountNo))
                        {
                            pg = await _context.PigmyAccounts
                                .Include(p => p.PigmyScheme)
                                .Include(p => p.Customer)
                                .FirstOrDefaultAsync(p => p.AccountNo == col.DepositAccountNo);
                        }

                        int resolvedId = pg?.PigmyAccountID ?? col.DepositAccountID;
                        string dedupKey = $"PigmyDeposit:{resolvedId}:{pg?.AccountNo ?? col.DepositAccountNo}";
                        if (!seenDeposits.Add(dedupKey)) continue;

                        decimal pgNetBal = pg != null
                            ? Math.Max(0, pg.TotalDepositedAmount - pg.TotalWithdrawnAmount)
                            : (col.CurrentDepositBalance > 0 ? col.CurrentDepositBalance : col.DepositAmount);
                        string? pgLegacy = pg != null
                            ? (!string.IsNullOrWhiteSpace(pg.LegacyAccountNumber)
                                ? pg.LegacyAccountNumber
                                : (!string.IsNullOrWhiteSpace(pg.OldAccountNo) ? pg.OldAccountNo : pg.PreviousAccountNo))
                            : null;

                        report.DepositCollaterals.Add(new LoanLedgerDepositCollateralDto
                        {
                            CollateralID = col.CollateralID,
                            CollateralType = "PigmyDeposit",
                            DepositTypeLabel = "पिग्मी ठेव (Pigmy)",
                            SchemeName = pg?.PigmyScheme?.SchemeName ?? "दैनिक पिग्मी ठेव योजना",
                            DepositAccountID = resolvedId,
                            DepositAccountNo = pg?.AccountNo ?? col.DepositAccountNo,
                            LegacyDepositAccountNo = pgLegacy,
                            HolderName = FormatCustomerFullName(pg?.Customer, bName),
                            OpeningDate = pg?.OpeningDate,
                            MaturityDate = pg?.MaturityDate ?? col.MaturityDate,
                            InterestRate = pg?.InterestRate ?? 0,
                            DepositAmount = pg?.TotalDepositedAmount ?? col.DepositAmount,
                            CurrentBalance = pgNetBal,
                            MaturityAmount = null,
                            LienAmount = col.LienAmount > 0 ? col.LienAmount : (pg?.LienAmount ?? pgNetBal),
                            LienStatus = !string.IsNullOrWhiteSpace(col.LienStatus) ? col.LienStatus : (pg?.IsLienMarked == true ? "LienMarked" : "Pledged"),
                            DepositStatus = pg?.Status ?? "Active"
                        });
                    }
                    else if (normType == "SavingDeposit")
                    {
                        var sav = await _context.SavingAccountMasters
                            .Include(s => s.SavingScheme)
                            .Include(s => s.Ledger)
                            .Include(s => s.Customer)
                            .FirstOrDefaultAsync(s => s.SavingAccountID == col.DepositAccountID);
                        if (sav == null && !string.IsNullOrWhiteSpace(col.DepositAccountNo))
                        {
                            sav = await _context.SavingAccountMasters
                                .Include(s => s.SavingScheme)
                                .Include(s => s.Ledger)
                                .Include(s => s.Customer)
                                .FirstOrDefaultAsync(s => s.AccountNo == col.DepositAccountNo);
                        }

                        int resolvedId = sav?.SavingAccountID ?? col.DepositAccountID;
                        string dedupKey = $"SavingDeposit:{resolvedId}:{sav?.AccountNo ?? col.DepositAccountNo}";
                        if (!seenDeposits.Add(dedupKey)) continue;

                        string? savLegacy = sav != null
                            ? (!string.IsNullOrWhiteSpace(sav.LegacyAccountNumber) ? sav.LegacyAccountNumber : sav.OldAccountNo)
                            : null;

                        report.DepositCollaterals.Add(new LoanLedgerDepositCollateralDto
                        {
                            CollateralID = col.CollateralID,
                            CollateralType = "SavingDeposit",
                            DepositTypeLabel = "बचत ठेव (Saving)",
                            SchemeName = sav?.SavingScheme?.SchemeName ?? sav?.Ledger?.LedgerName ?? "बचत ठेव खाते",
                            DepositAccountID = resolvedId,
                            DepositAccountNo = sav?.AccountNo ?? col.DepositAccountNo,
                            LegacyDepositAccountNo = savLegacy,
                            HolderName = FormatCustomerFullName(sav?.Customer, bName),
                            OpeningDate = sav?.OpeningDate,
                            MaturityDate = null,
                            InterestRate = sav?.InterestRate ?? 0,
                            DepositAmount = sav?.CurrentBalance ?? col.DepositAmount,
                            CurrentBalance = sav?.CurrentBalance ?? (col.CurrentDepositBalance > 0 ? col.CurrentDepositBalance : col.DepositAmount),
                            MaturityAmount = null,
                            LienAmount = col.LienAmount > 0 ? col.LienAmount : (sav?.LienAmount ?? col.DepositAmount),
                            LienStatus = !string.IsNullOrWhiteSpace(col.LienStatus) ? col.LienStatus : ((sav?.LienAmount ?? 0) > 0 ? "LienMarked" : "Pledged"),
                            DepositStatus = sav?.Status ?? "Active"
                        });
                    }
                    else
                    {
                        string dedupKey = $"{normType}:{col.DepositAccountID}:{col.DepositAccountNo}";
                        if (!seenDeposits.Add(dedupKey)) continue;

                        report.DepositCollaterals.Add(new LoanLedgerDepositCollateralDto
                        {
                            CollateralID = col.CollateralID,
                            CollateralType = normType,
                            DepositTypeLabel = "ठेव तारण",
                            SchemeName = col.CollateralType,
                            DepositAccountID = col.DepositAccountID,
                            DepositAccountNo = col.DepositAccountNo,
                            LegacyDepositAccountNo = null,
                            HolderName = bName,
                            OpeningDate = null,
                            MaturityDate = col.MaturityDate,
                            InterestRate = 0,
                            DepositAmount = col.DepositAmount,
                            CurrentBalance = col.CurrentDepositBalance > 0 ? col.CurrentDepositBalance : col.DepositAmount,
                            MaturityAmount = null,
                            LienAmount = col.LienAmount > 0 ? col.LienAmount : col.DepositAmount,
                            LienStatus = col.LienStatus,
                            DepositStatus = "Active"
                        });
                    }
                }

                // Fallback: Also check direct LienLoanAccountNo on FD / RD / Pigmy / Saving tables for migrated / legacy loans
                string loanAccNoClean = (loanAccount.LoanAccountNo ?? "").Trim();
                if (!string.IsNullOrWhiteSpace(loanAccNoClean))
                {
                    var directFds = await _context.FdAccounts
                        .Include(f => f.FdScheme)
                        .Include(f => f.Customer)
                        .Where(f => f.LienLoanAccountNo == loanAccNoClean)
                        .ToListAsync();
                    foreach (var fd in directFds)
                    {
                        string dedupKey = $"FixedDeposit:{fd.FdAccountID}:{fd.AccountNo}";
                        if (!seenDeposits.Add(dedupKey)) continue;
                        report.DepositCollaterals.Add(new LoanLedgerDepositCollateralDto
                        {
                            CollateralID = 0,
                            CollateralType = "FixedDeposit",
                            DepositTypeLabel = "मुदत ठेव (FD)",
                            SchemeName = fd.FdScheme?.SchemeName ?? "मुदत ठेव योजना",
                            DepositAccountID = fd.FdAccountID,
                            DepositAccountNo = fd.AccountNo,
                            LegacyDepositAccountNo = fd.LegacyAccountNumber,
                            HolderName = FormatCustomerFullName(fd.Customer, bName),
                            OpeningDate = fd.OpeningDate,
                            MaturityDate = fd.MaturityDate,
                            InterestRate = fd.InterestRate,
                            DepositAmount = fd.DepositAmount,
                            CurrentBalance = fd.DepositAmount,
                            MaturityAmount = fd.MaturityAmount,
                            LienAmount = fd.LienAmount ?? fd.DepositAmount,
                            LienStatus = fd.IsLienMarked ? "LienMarked" : "Pledged",
                            DepositStatus = fd.Status
                        });
                    }

                    var directRds = await _context.RdAccounts
                        .Include(r => r.RdScheme)
                        .Include(r => r.Customer)
                        .Where(r => r.LienLoanAccountNo == loanAccNoClean)
                        .ToListAsync();
                    foreach (var rd in directRds)
                    {
                        string dedupKey = $"RecurringDeposit:{rd.RdAccountID}:{rd.AccountNo}";
                        if (!seenDeposits.Add(dedupKey)) continue;
                        report.DepositCollaterals.Add(new LoanLedgerDepositCollateralDto
                        {
                            CollateralID = 0,
                            CollateralType = "RecurringDeposit",
                            DepositTypeLabel = "आवर्ती ठेव (RD)",
                            SchemeName = rd.RdScheme?.SchemeName ?? "आवर्ती ठेव योजना",
                            DepositAccountID = rd.RdAccountID,
                            DepositAccountNo = rd.AccountNo,
                            LegacyDepositAccountNo = rd.LegacyAccountNumber,
                            HolderName = FormatCustomerFullName(rd.Customer, bName),
                            OpeningDate = rd.OpeningDate,
                            MaturityDate = rd.MaturityDate,
                            InterestRate = rd.InterestRate,
                            DepositAmount = rd.TotalDepositedAmount,
                            CurrentBalance = rd.TotalDepositedAmount,
                            MaturityAmount = rd.MaturityAmount,
                            LienAmount = rd.LienAmount ?? rd.TotalDepositedAmount,
                            LienStatus = rd.IsLienMarked ? "LienMarked" : "Pledged",
                            DepositStatus = rd.Status
                        });
                    }

                    var directPigmies = await _context.PigmyAccounts
                        .Include(p => p.PigmyScheme)
                        .Include(p => p.Customer)
                        .Where(p => p.LienLoanAccountNo == loanAccNoClean)
                        .ToListAsync();
                    foreach (var pg in directPigmies)
                    {
                        string dedupKey = $"PigmyDeposit:{pg.PigmyAccountID}:{pg.AccountNo}";
                        if (!seenDeposits.Add(dedupKey)) continue;
                        decimal pgNetBal = Math.Max(0, pg.TotalDepositedAmount - pg.TotalWithdrawnAmount);
                        string? pgLegacy = !string.IsNullOrWhiteSpace(pg.LegacyAccountNumber)
                            ? pg.LegacyAccountNumber
                            : (!string.IsNullOrWhiteSpace(pg.OldAccountNo) ? pg.OldAccountNo : pg.PreviousAccountNo);

                        report.DepositCollaterals.Add(new LoanLedgerDepositCollateralDto
                        {
                            CollateralID = 0,
                            CollateralType = "PigmyDeposit",
                            DepositTypeLabel = "पिग्मी ठेव (Pigmy)",
                            SchemeName = pg.PigmyScheme?.SchemeName ?? "दैनिक पिग्मी ठेव योजना",
                            DepositAccountID = pg.PigmyAccountID,
                            DepositAccountNo = pg.AccountNo,
                            LegacyDepositAccountNo = pgLegacy,
                            HolderName = FormatCustomerFullName(pg.Customer, bName),
                            OpeningDate = pg.OpeningDate,
                            MaturityDate = pg.MaturityDate,
                            InterestRate = pg.InterestRate,
                            DepositAmount = pg.TotalDepositedAmount,
                            CurrentBalance = pgNetBal,
                            MaturityAmount = null,
                            LienAmount = pg.LienAmount ?? pgNetBal,
                            LienStatus = pg.IsLienMarked ? "LienMarked" : "Pledged",
                            DepositStatus = pg.Status
                        });
                    }

                    var directSavings = await _context.SavingAccountMasters
                        .Include(s => s.SavingScheme)
                        .Include(s => s.Ledger)
                        .Include(s => s.Customer)
                        .Where(s => s.LienAmount > 0 && s.LienReason != null && s.LienReason.Contains(loanAccNoClean))
                        .ToListAsync();
                    foreach (var sav in directSavings)
                    {
                        string dedupKey = $"SavingDeposit:{sav.SavingAccountID}:{sav.AccountNo}";
                        if (!seenDeposits.Add(dedupKey)) continue;
                        string? savLegacy = !string.IsNullOrWhiteSpace(sav.LegacyAccountNumber) ? sav.LegacyAccountNumber : sav.OldAccountNo;

                        report.DepositCollaterals.Add(new LoanLedgerDepositCollateralDto
                        {
                            CollateralID = 0,
                            CollateralType = "SavingDeposit",
                            DepositTypeLabel = "बचत ठेव (Saving)",
                            SchemeName = sav.SavingScheme?.SchemeName ?? sav.Ledger?.LedgerName ?? "बचत ठेव खाते",
                            DepositAccountID = sav.SavingAccountID,
                            DepositAccountNo = sav.AccountNo,
                            LegacyDepositAccountNo = savLegacy,
                            HolderName = FormatCustomerFullName(sav.Customer, bName),
                            OpeningDate = sav.OpeningDate,
                            MaturityDate = null,
                            InterestRate = sav.InterestRate,
                            DepositAmount = sav.CurrentBalance,
                            CurrentBalance = sav.CurrentBalance,
                            MaturityAmount = null,
                            LienAmount = sav.LienAmount,
                            LienStatus = "LienMarked",
                            DepositStatus = sav.Status
                        });
                    }
                }

                string catCheck = (loanAccount.LoanRate?.CollateralCategory ?? "").Trim();
                bool categoryIsDeposit =
                    catCheck.Equals("FixedDeposit", StringComparison.OrdinalIgnoreCase) ||
                    catCheck.Equals("RecurringDeposit", StringComparison.OrdinalIgnoreCase) ||
                    catCheck.Equals("PigmyDeposit", StringComparison.OrdinalIgnoreCase) ||
                    catCheck.Equals("SavingDeposit", StringComparison.OrdinalIgnoreCase);

                string combinedSecText = $"{loanAccount.LoanRate?.LoanType} {loanAccount.LoanRate?.ShortName} {loanAccount.LoanRate?.SecurityType} {report.SecurityDetails}";
                bool textMentionsDeposit = new[]
                {
                    "ठेव", "मुदत ठेव", "आवर्ती ठेव", "पिग्मी", "बचत ठेव",
                    "Pigmy", "Fixed Deposit", "Recurring Deposit", "Saving Deposit",
                    "FD तारण", "RD तारण", "F.D.", "R.D."
                }.Any(kw => combinedSecText.IndexOf(kw, StringComparison.OrdinalIgnoreCase) >= 0);

                report.IsDepositBackedLoan = report.DepositCollaterals.Count > 0 || categoryIsDeposit || textMentionsDeposit;

                var transactions = new List<LoanLedgerTransactionDto>();

                decimal sanctionedDisbursement = loanAccount.SanctionedAmount > 0 ? loanAccount.SanctionedAmount : loanAccount.PrincipalBalance;
                DateTime openingDateCutoff = loanAccount.OpeningDate.Date;
                DateTime openingDateEnd = openingDateCutoff.AddDays(1).AddTicks(-1);

                var allApprovedPrincipalCharges = await _context.Sec101LegalExpenses
                    .Include(e => e.Voucher)
                    .Where(e => e.LoanAccountId == loanAccountId &&
                                e.IsDebitedToLoan &&
                                e.CapitalizeToLoanPrincipal &&
                                e.IsPrincipalApplied &&
                                e.ExpenseDate <= toDateEnd &&
                                (e.Voucher == null || e.Voucher.Status == "Approved"))
                    .OrderBy(e => e.ExpenseDate)
                    .ThenBy(e => e.ExpenseId)
                    .ToListAsync();

                decimal openingPrincipal;
                if (loanAccount.IsOpeningBalance && loanAccount.OpeningPrincipalBalance.HasValue)
                {
                    // Prefer immutable OpeningPrincipalBalance snapshot saved at migration time
                    openingPrincipal = LoanOpeningQueryHelper.GetImmutableOpeningPrincipal(loanAccount);
                }
                else if (loanAccount.IsOpeningBalance)
                {
                    // Legacy fallback when OpeningPrincipalBalance column has not yet been backfilled
                    var postOpeningCollections = await _context.LoanCollections
                        .Include(c => c.Voucher)
                        .Where(c => c.LoanAccountID == loanAccountId &&
                                    c.CollectionDate > openingDateEnd &&
                                    (c.Voucher == null || c.Voucher.Status != "Rejected"))
                        .SumAsync(c => (decimal?)c.PrincipalCollected) ?? 0m;

                    var postOpeningDisbursements = await _context.LoanDisbursements
                        .Include(d => d.Voucher)
                        .Where(d => d.LoanAccountID == loanAccountId &&
                                    d.DisbursementDate > openingDateEnd &&
                                    (d.Voucher == null || d.Voucher.Status != "Rejected"))
                        .SumAsync(d => (decimal?)d.DisbursementAmount) ?? 0m;

                    decimal postOpeningPrincipalCharges = allApprovedPrincipalCharges
                        .Where(e => e.ExpenseDate > openingDateEnd)
                        .Sum(e => e.Amount);

                    openingPrincipal = Math.Max(0m, loanAccount.PrincipalBalance + postOpeningCollections - postOpeningDisbursements - postOpeningPrincipalCharges);
                }
                else
                {
                    openingPrincipal = sanctionedDisbursement;
                }

                DateTime effectiveDisbursementDate = (loanAccount.LoanDisbursementDate ?? loanAccount.OpeningDate).Date;

                // Opening Balance Row when OpeningDate falls inside [fromDateStart, toDateStart]
                if (loanAccount.IsOpeningBalance && openingDateCutoff <= toDateStart && openingDateCutoff >= fromDateStart)
                {
                    transactions.Add(new LoanLedgerTransactionDto
                    {
                        Date = openingDateCutoff,
                        ReceiptNo = "-",
                        Particulars = $"{openingDateCutoff.ToString("dd/MM/yyyy", System.Globalization.CultureInfo.InvariantCulture)} ची बाकी",
                        IsOpeningRow = true,
                        LoanDisbursement = 0m,
                        Balance = openingPrincipal
                    });
                    report.OpeningPrincipalBalance = openingPrincipal;
                }

                // Disbursements (exclude Rejected vouchers; for Opening Balance loans exclude disbursements on/before OpeningDate to avoid double-counting)
                var disbursementsQuery = _context.LoanDisbursements
                    .Include(d => d.Voucher)
                    .Where(d => d.LoanAccountID == loanAccountId
                             && d.DisbursementDate >= fromDateStart
                             && d.DisbursementDate <= toDateEnd
                             && (d.Voucher == null || d.Voucher.Status != "Rejected"));

                if (loanAccount.IsOpeningBalance)
                {
                    disbursementsQuery = disbursementsQuery.Where(d => d.DisbursementDate > openingDateEnd);
                }

                var disbursements = await disbursementsQuery.ToListAsync();

                foreach (var d in disbursements)
                {
                    transactions.Add(new LoanLedgerTransactionDto
                    {
                        Date = d.DisbursementDate,
                        ReceiptNo = !string.IsNullOrWhiteSpace(d.Voucher?.VoucherNo) ? d.Voucher.VoucherNo : (d.VoucherID?.ToString() ?? "-"),
                        VoucherNo = d.Voucher?.VoucherNo,
                        PassingStatus = d.Voucher != null ? (string.IsNullOrWhiteSpace(d.Voucher.Status) ? "Approved" : d.Voucher.Status) : null,
                        Particulars = "Loan Disbursement",
                        LoanDisbursement = d.DisbursementAmount
                    });
                }

                // Approved Recovery & Postage Charges added directly into Loan Principal (CapitalizeToLoanPrincipal)
                var inRangePrincipalCharges = allApprovedPrincipalCharges
                    .Where(e => e.ExpenseDate >= fromDateStart && e.ExpenseDate <= toDateEnd &&
                                (!loanAccount.IsOpeningBalance || e.ExpenseDate > openingDateEnd))
                    .ToList();

                foreach (var chg in inRangePrincipalCharges)
                {
                    string typeLabel = !string.IsNullOrWhiteSpace(chg.PaidTo)
                        ? chg.PaidTo.Trim()
                        : Helpers.VoucherLoanChargeHelper.GetExpenseTypeMarathiLabel(chg.ExpenseType);
                    string cleanRemark = (chg.Remarks ?? string.Empty).Trim();
                    string remarkPart = (!string.IsNullOrEmpty(cleanRemark) && !string.Equals(cleanRemark, typeLabel, StringComparison.OrdinalIgnoreCase))
                        ? $" - {cleanRemark}"
                        : "";
                    transactions.Add(new LoanLedgerTransactionDto
                    {
                        Date = chg.ExpenseDate,
                        ReceiptNo = !string.IsNullOrWhiteSpace(chg.Voucher?.VoucherNo) ? chg.Voucher!.VoucherNo : (chg.VoucherId?.ToString() ?? "-"),
                        VoucherNo = chg.Voucher?.VoucherNo,
                        PassingStatus = chg.Voucher != null ? (string.IsNullOrWhiteSpace(chg.Voucher.Status) ? "Approved" : chg.Voucher.Status) : "Approved",
                        Particulars = $"{typeLabel} (मुद्दल नावे){remarkPart}",
                        LoanDisbursement = chg.Amount,
                        RecoveryCharges = 0m
                    });
                }

                // Collections (include full toDate end-of-day, exclude Rejected vouchers)
                var collections = await _context.LoanCollections
                    .Include(c => c.Voucher)
                    .Include(c => c.Fees!)
                        .ThenInclude(f => f.Ledger)
                    .Where(c => c.LoanAccountID == loanAccountId
                             && c.CollectionDate >= fromDateStart
                             && c.CollectionDate <= toDateEnd
                             && (c.Voucher == null || c.Voucher.Status != "Rejected"))
                    .ToListAsync();

                foreach (var c in collections)
                {
                    decimal feesAmt = c.Fees?.Where(f => f.Amount > 0).Sum(f => f.Amount) ?? 0m;
                    string? feesDetails = (c.Fees != null && c.Fees.Any(f => f.Amount > 0))
                        ? string.Join(", ", c.Fees.Where(f => f.Amount > 0).Select(f => $"{f.Ledger?.LedgerName ?? $"खाते #{f.LedgerID}"}: ₹{f.Amount:N2}"))
                        : null;

                    transactions.Add(new LoanLedgerTransactionDto
                    {
                        Date = c.CollectionDate,
                        ReceiptNo = c.ReceiptNo ?? "",
                        VoucherNo = c.Voucher?.VoucherNo,
                        PassingStatus = c.Voucher != null ? (string.IsNullOrWhiteSpace(c.Voucher.Status) ? "Approved" : c.Voucher.Status) : null,
                        Particulars = feesAmt > 0 ? $"Loan Collection (+ इतर फी: {feesDetails})" : "Loan Collection",
                        PrincipalDeposit = c.PrincipalCollected,
                        ReceivableInterest = c.ReceivableInterestCollected,
                        Interest = c.InterestCollected,
                        PenalInterest = c.PenaltyInterestCollected,
                        RecoveryCharges = c.ExpensesCollected,
                        OtherFees = feesAmt,
                        OtherFeesDetails = feesDetails,
                        Total = c.TotalAmountReceived + feesAmt
                    });
                }

                // Sort by Date
                transactions = transactions
                    .OrderBy(t => t.Date)
                    .ThenBy(t => t.IsOpeningRow || t.Particulars.Contains("Disbursement") || t.Particulars.Contains("(मुद्दल नावे)") || t.Particulars.Contains("Opening Balance") || t.Particulars.Contains("ची बाकी") ? 0 : 1)
                    .ToList();

                // Calculate running balance brought forward strictly before fromDateStart
                var hasDisbursementsTableRows = await _context.LoanDisbursements
                    .Include(d => d.Voucher)
                    .AnyAsync(d => d.LoanAccountID == loanAccountId && d.DisbursementDate <= toDateEnd && (d.Voucher == null || d.Voucher.Status != "Rejected"));

                decimal runningBalance = 0m;

                if (loanAccount.IsOpeningBalance && openingDateCutoff < fromDateStart)
                {
                    runningBalance += openingPrincipal;
                }
                else if (!loanAccount.IsOpeningBalance && !hasDisbursementsTableRows && loanAccount.LoanDisbursementDate.HasValue && loanAccount.LoanDisbursementDate.Value.Date < fromDateStart)
                {
                    runningBalance += sanctionedDisbursement;
                }

                var priorDisbursementsQuery = _context.LoanDisbursements
                    .Include(d => d.Voucher)
                    .Where(d => d.LoanAccountID == loanAccountId
                             && d.DisbursementDate < fromDateStart
                             && (d.Voucher == null || d.Voucher.Status != "Rejected"));

                if (loanAccount.IsOpeningBalance)
                {
                    priorDisbursementsQuery = priorDisbursementsQuery.Where(d => d.DisbursementDate > openingDateEnd);
                }

                var priorDisbursements = await priorDisbursementsQuery
                    .SumAsync(d => (decimal?)d.DisbursementAmount) ?? 0m;

                decimal priorPrincipalCharges = allApprovedPrincipalCharges
                    .Where(e => e.ExpenseDate < fromDateStart && (!loanAccount.IsOpeningBalance || e.ExpenseDate > openingDateEnd))
                    .Sum(e => e.Amount);

                var priorCollectionsQuery = _context.LoanCollections
                    .Include(c => c.Voucher)
                    .Where(c => c.LoanAccountID == loanAccountId
                             && c.CollectionDate < fromDateStart
                             && (c.Voucher == null || c.Voucher.Status != "Rejected"));

                if (loanAccount.IsOpeningBalance)
                {
                    priorCollectionsQuery = priorCollectionsQuery.Where(c => c.CollectionDate > openingDateEnd);
                }

                var priorCollections = await priorCollectionsQuery
                    .SumAsync(c => (decimal?)c.PrincipalCollected) ?? 0m;

                runningBalance += priorDisbursements + priorPrincipalCharges - priorCollections;
                if (runningBalance < 0m) runningBalance = 0m;

                // Add brought-forward Opening Balance row when period starts strictly after OpeningDate
                if (runningBalance > 0m && fromDateStart > openingDateCutoff)
                {
                    DateTime bakiAsOfDate = (loanAccount.IsOpeningBalance && priorDisbursements == 0m && priorPrincipalCharges == 0m && priorCollections == 0m)
                        ? openingDateCutoff
                        : fromDateStart.AddDays(-1);

                    var initialBalanceRow = new LoanLedgerTransactionDto
                    {
                        Date = bakiAsOfDate,
                        ReceiptNo = "-",
                        Particulars = $"{bakiAsOfDate.ToString("dd/MM/yyyy", System.Globalization.CultureInfo.InvariantCulture)} ची बाकी",
                        IsOpeningRow = true,
                        LoanDisbursement = 0m,
                        Balance = runningBalance
                    };

                    transactions.Insert(0, initialBalanceRow);
                    report.OpeningPrincipalBalance = runningBalance;
                }

                DateTime? priorPaymentDate = await _context.LoanCollections
                    .Include(c => c.Voucher)
                    .Where(c => c.LoanAccountID == loanAccountId
                             && c.CollectionDate < fromDateStart
                             && (c.Voucher == null || c.Voucher.Status != "Rejected"))
                    .OrderByDescending(c => c.CollectionDate)
                    .Select(c => (DateTime?)c.CollectionDate)
                    .FirstOrDefaultAsync();

                // CRITICAL CBS RULE: For any Opening/Migrated loan, interest accrual MUST NEVER anchor earlier than OpeningDate (e.g. 31/03/2026).
                // Pre-migration interest up to OpeningDate is already settled or recorded in Opening InterestBalance / CapitalizedInterestAmount.
                DateTime defaultInterestAnchor = loanAccount.IsOpeningBalance
                    ? openingDateCutoff
                    : effectiveDisbursementDate;

                DateTime? lastDate = priorPaymentDate.HasValue && (!loanAccount.IsOpeningBalance || priorPaymentDate.Value.Date >= openingDateCutoff)
                    ? priorPaymentDate.Value.Date
                    : (loanAccount.LastInterestPostingDate.HasValue && (!loanAccount.IsOpeningBalance || loanAccount.LastInterestPostingDate.Value.Date >= openingDateCutoff)
                        ? loanAccount.LastInterestPostingDate.Value.Date
                        : (loanAccount.LastInstallmentPaidDate.HasValue && (!loanAccount.IsOpeningBalance || loanAccount.LastInstallmentPaidDate.Value.Date >= openingDateCutoff)
                            ? loanAccount.LastInstallmentPaidDate.Value.Date
                            : defaultInterestAnchor));
                decimal currentBalance = runningBalance;

                for (int i = 0; i < transactions.Count; i++)
                {
                    var t = transactions[i];

                    if (t.IsOpeningRow || t.Particulars == "मागील शिल्लक (Previous Balance)" || t.Particulars.Contains("ची बाकी"))
                    {
                        t.Days = 0;
                        currentBalance = t.Balance;
                    }
                    else if (t.Particulars.Contains("Opening Balance"))
                    {
                        t.Days = 0;
                        currentBalance = t.Balance;
                        lastDate = defaultInterestAnchor;
                    }
                    else if (t.Particulars.Contains("Disbursement") || t.Particulars.Contains("(मुद्दल नावे)"))
                    {
                        t.Days = 0;
                        currentBalance += t.LoanDisbursement;
                        t.Balance = currentBalance;
                        lastDate = t.Date.Date;
                    }
                    else
                    {
                        if (lastDate.HasValue)
                        {
                            t.Days = Math.Max(0, (int)(t.Date.Date - lastDate.Value.Date).TotalDays);
                        }
                        else
                        {
                            t.Days = 0;
                        }

                        currentBalance = currentBalance - t.PrincipalDeposit;
                        if (currentBalance < 0m) currentBalance = 0m;
                        t.Balance = currentBalance;
                        lastDate = t.Date.Date;
                    }
                }

                report.Transactions = transactions;

                // Populate End-of-Report Loan, Interest & Overdue Summary as of toDate
                decimal closingPrincipalForSummary = transactions.Count > 0
                    ? transactions.Last().Balance
                    : (loanAccount.IsOpeningBalance && toDateStart >= openingDateCutoff ? openingPrincipal : loanAccount.PrincipalBalance);

                LoanOpeningSnapshotRow? asOfLedgerSnap = null;
                if (sessionCutoffEnd.HasValue)
                {
                    var snaps = await LoanOpeningQueryHelper.GetLoanSnapshotsAsync(_context, loanAccount.BranchID, toDateStart, useAsOfSnapshot: true);
                    asOfLedgerSnap = snaps.FirstOrDefault(s => s.LoanAccountID == loanAccountId);
                    if (asOfLedgerSnap != null)
                    {
                        closingPrincipalForSummary = asOfLedgerSnap.OpeningPrincipalBalance;
                    }
                    else
                    {
                        bool hasActivityAfterCutoff =
                            await _context.LoanCollections.AsNoTracking().AnyAsync(c => c.LoanAccountID == loanAccountId && c.CollectionDate > toDateEnd) ||
                            await _context.LoanDisbursements.AsNoTracking().AnyAsync(d => d.LoanAccountID == loanAccountId && d.DisbursementDate > toDateEnd);
                        if (hasActivityAfterCutoff && transactions.Count > 0)
                        {
                            closingPrincipalForSummary = transactions.Last().Balance;
                        }
                        else
                        {
                            closingPrincipalForSummary = 0m;
                        }
                    }
                }

                bool isEffectivelyClosed = closingPrincipalForSummary <= 0m || (asOfLedgerSnap == null && !sessionCutoffEnd.HasValue && string.Equals(loanAccount.Status, "Closed", StringComparison.OrdinalIgnoreCase));
                report.PrincipalBalance = closingPrincipalForSummary;
                report.Status = isEffectivelyClosed ? "Closed" : "Active";

                decimal resolvedCapCharges = Math.Max(0m, loanAccount.CapitalizedRecoveryCharges);
                decimal resolvedCapInt = asOfLedgerSnap?.OpeningCapitalizedInterestAmount ?? loanAccount.CapitalizedInterestAmount;
                decimal resolvedPurePrin = asOfLedgerSnap?.OpeningPurePrincipalBalance ?? loanAccount.PurePrincipalBalance;
                decimal maxNonRecovery = Math.Max(0m, closingPrincipalForSummary - resolvedCapCharges);
                if (resolvedCapInt <= 0m && sanctionedDisbursement > 0m && maxNonRecovery > sanctionedDisbursement)
                {
                    resolvedPurePrin = (resolvedPurePrin > 0m && resolvedPurePrin < maxNonRecovery)
                        ? resolvedPurePrin
                        : sanctionedDisbursement;
                    resolvedCapInt = Math.Max(0m, maxNonRecovery - resolvedPurePrin);
                }
                else if (resolvedPurePrin <= 0m && closingPrincipalForSummary > 0m)
                {
                    resolvedPurePrin = Math.Max(0m, closingPrincipalForSummary - resolvedCapInt - resolvedCapCharges);
                }

                decimal unpaidRecoveryExpenses = await _context.OverdueRecoveryLedgers
                    .Where(o => o.LoanAccountID == loanAccountId && o.TransactionDate <= toDateEnd)
                    .SumAsync(o => (decimal?)(o.DebitAmount - o.CreditAmount)) ?? 0m;
                if (unpaidRecoveryExpenses < 0m) unpaidRecoveryExpenses = 0m;

                DateTime? latestCollectionUpToToDate = collections
                    .OrderByDescending(c => c.CollectionDate)
                    .Select(c => (DateTime?)c.CollectionDate.Date)
                    .FirstOrDefault() ?? priorPaymentDate?.Date;

                var candidateInterestDates = new List<DateTime> { defaultInterestAnchor.Date };
                if (latestCollectionUpToToDate.HasValue && latestCollectionUpToToDate.Value <= toDateStart)
                    candidateInterestDates.Add(latestCollectionUpToToDate.Value);
                if (loanAccount.LastInterestPostingDate.HasValue && loanAccount.LastInterestPostingDate.Value.Date <= toDateStart)
                    candidateInterestDates.Add(loanAccount.LastInterestPostingDate.Value.Date);
                if (loanAccount.LastInstallmentPaidDate.HasValue && loanAccount.LastInstallmentPaidDate.Value.Date <= toDateStart)
                    candidateInterestDates.Add(loanAccount.LastInstallmentPaidDate.Value.Date);

                DateTime interestFromDate = candidateInterestDates.Max();

                int interestDaysToDate = (!isEffectivelyClosed && toDateStart > interestFromDate)
                    ? Math.Max(0, (int)(toDateStart - interestFromDate).TotalDays)
                    : 0;

                decimal effectiveInterestBearingPrin = (!loanAccount.ChargeInterestOnCapitalizedAmount && resolvedPurePrin > 0m)
                    ? Math.Min(resolvedPurePrin, closingPrincipalForSummary)
                    : closingPrincipalForSummary;

                decimal calculatedInterestToDate = (!isEffectivelyClosed && interestDaysToDate > 0 && effectiveInterestBearingPrin > 0m)
                    ? Math.Round((effectiveInterestBearingPrin * loanAccount.InterestRate * interestDaysToDate) / 36500m, 0, MidpointRounding.AwayFromZero)
                    : 0m;

                decimal receivableInterestAsOf = isEffectivelyClosed ? 0m : Math.Max(0m, asOfLedgerSnap?.OpeningInterestBalance ?? loanAccount.InterestBalance);
                decimal overdueInterestAsOf = isEffectivelyClosed ? 0m : Math.Max(0m, asOfLedgerSnap?.OpeningOverdueInterestBalance ?? loanAccount.OverdueInterestBalance);
                report.OverdueAmount = overdueInterestAsOf;

                // Fetch Schedule & calculate true Overdue Installments, Overdue Principal, and Overdue Since Date as of toDate
                var schedule = await _context.LoanInstallmentSchedules
                    .Where(s => s.LoanAccountID == loanAccountId)
                    .OrderBy(s => s.InstallmentNo)
                    .ToListAsync();

                report.InstallmentChart = schedule.Select(s => new OpeningBalanceScheduleDto
                {
                    No = s.InstallmentNo,
                    Date = s.DueDate,
                    Principal = s.PrincipalAmount,
                    Interest = s.InterestAmount,
                    Total = s.TotalAmount,
                    Balance = s.BalanceAmount,
                    OpeningBalance = s.OpeningBalance,
                    ClosingBalance = s.ClosingBalance,
                    Days = s.Days,
                    InterestRate = s.InterestRate
                }).ToList();

                int overdueCount = 0;
                decimal overduePrincipal = 0m;
                DateTime? overdueSinceDate = null;

                if (!isEffectivelyClosed)
                {
                    var overdueSchedules = schedule
                        .Where(s => s.DueDate.Date <= toDateStart && !string.Equals(s.Status, "Paid", StringComparison.OrdinalIgnoreCase))
                        .OrderBy(s => s.DueDate)
                        .ToList();

                    overdueCount = overdueSchedules.Count;
                    overduePrincipal = overdueSchedules.Sum(s => s.PrincipalAmount);
                    overdueSinceDate = overdueSchedules.FirstOrDefault()?.DueDate;

                    if (loanAccount.MaturityDate.HasValue && loanAccount.MaturityDate.Value.Date <= toDateStart && closingPrincipalForSummary > overduePrincipal)
                    {
                        overduePrincipal = closingPrincipalForSummary;
                        if (!overdueSinceDate.HasValue)
                        {
                            overdueSinceDate = loanAccount.MaturityDate.Value.Date;
                        }
                        if (overdueCount == 0)
                        {
                            overdueCount = loanAccount.NoOfInstallments > 0 ? loanAccount.NoOfInstallments : 1;
                        }
                    }

                    if (overduePrincipal > closingPrincipalForSummary)
                    {
                        overduePrincipal = closingPrincipalForSummary;
                    }
                }

                report.OpeningBalanceDate = loanAccount.IsOpeningBalance ? openingDateCutoff : fromDateStart.AddDays(-1);
                report.PurePrincipalBalance = resolvedPurePrin;
                report.CapitalizedInterestAmount = resolvedCapInt;
                report.CapitalizedRecoveryCharges = resolvedCapCharges;
                report.UnpaidRecoveryExpenses = unpaidRecoveryExpenses;
                report.ReceivableInterestBalance = receivableInterestAsOf;
                report.OverdueAmount = overdueInterestAsOf;
                report.OverdueInstallmentCount = overdueCount;
                report.OverduePrincipal = Math.Round(overduePrincipal, 2, MidpointRounding.AwayFromZero);
                report.OverdueSinceDate = overdueSinceDate;
                report.InterestFromDate = interestFromDate;
                report.InterestToDate = toDateStart;
                report.InterestDaysToDate = interestDaysToDate;
                report.CalculatedInterestToDate = calculatedInterestToDate;
                report.TotalPayableAsOfToDate = closingPrincipalForSummary + calculatedInterestToDate + receivableInterestAsOf + overdueInterestAsOf + unpaidRecoveryExpenses;

                return Ok(report);
            }
            catch (Exception ex)
            {
                return StatusCode(500, $"Error in GetLoanLedger: {ex.Message}");
            }
        }

        // Dashboard Summary API
        [HttpGet("DashboardSummary")]
        [HttpGet("dashboard-summary")]
        [HttpGet("Dashboard")]
        [HttpGet("dashboard-stats")]
        [HttpGet("summary")]
        public async Task<ActionResult> GetDashboardSummary([FromQuery] int? branchId)
        {
            try
            {
                branchId = User.ResolveOptionalBranchId(branchId > 0 ? branchId : null);
                var sessionDate = User.GetSessionBusinessDate(Request);
                var sessionCutoffEnd = User.ResolveSessionCutoffEnd(Request);

                // Members
                var membersQuery = _context.Members.Include(m => m.Customer).AsNoTracking();
                if (branchId.HasValue && branchId.Value > 0) membersQuery = membersQuery.Where(m => m.BranchID == branchId.Value);
                if (sessionCutoffEnd.HasValue) membersQuery = membersQuery.Where(m => m.JoiningDate <= sessionCutoffEnd.Value);
                var totalMembers = await membersQuery.CountAsync();

                // Loan Module
                var loanAccountsQuery = _context.LoanAccounts.AsNoTracking();
                if (branchId.HasValue && branchId.Value > 0) loanAccountsQuery = loanAccountsQuery.Where(l => l.BranchID == branchId.Value);
                if (sessionCutoffEnd.HasValue)
                {
                    var cutoff = sessionCutoffEnd.Value;
                    loanAccountsQuery = loanAccountsQuery.Where(l => (l.LoanDisbursementDate ?? l.OpeningDate) <= cutoff);
                }

                var totalLoanAccounts = await loanAccountsQuery.CountAsync();
                int activeLoanAccounts;
                decimal totalLoanDisbursed = await loanAccountsQuery.SumAsync(l => (decimal?)l.SanctionedAmount) ?? 0m;
                decimal totalLoanPrincipalBalance;
                decimal totalLoanInterestBalance;
                decimal totalLoanOverdueBalance;

                if (sessionDate.HasValue && sessionCutoffEnd.HasValue)
                {
                    var snaps = await LoanOpeningQueryHelper.GetLoanSnapshotsAsync(_context, branchId, sessionDate.Value, useAsOfSnapshot: true);
                    activeLoanAccounts = snaps.Count;
                    totalLoanPrincipalBalance = snaps.Sum(s => s.OpeningPrincipalBalance);
                    totalLoanInterestBalance = snaps.Sum(s => s.OpeningInterestBalance);
                    totalLoanOverdueBalance = snaps.Sum(s => s.OpeningOverdueInterestBalance);
                }
                else
                {
                    activeLoanAccounts = await loanAccountsQuery.Where(l => l.Status == "Active").CountAsync();
                    totalLoanPrincipalBalance = await loanAccountsQuery.Where(l => l.Status == "Active").SumAsync(l => (decimal?)l.PrincipalBalance) ?? 0m;
                    totalLoanInterestBalance = await loanAccountsQuery.Where(l => l.Status == "Active").SumAsync(l => (decimal?)l.InterestBalance) ?? 0m;
                    totalLoanOverdueBalance = await loanAccountsQuery.Where(l => l.Status == "Active").SumAsync(l => (decimal?)l.OverdueInterestBalance) ?? 0m;
                }

                var loanCollectionsQuery = _context.LoanCollections.AsNoTracking();
                if (branchId.HasValue && branchId.Value > 0) loanCollectionsQuery = loanCollectionsQuery.Where(c => (c.BranchID != 0 ? c.BranchID : (c.LoanAccount != null ? c.LoanAccount.BranchID : 1)) == branchId.Value);
                if (sessionCutoffEnd.HasValue) loanCollectionsQuery = loanCollectionsQuery.Where(c => c.CollectionDate <= sessionCutoffEnd.Value);
                var totalLoanCollected = await loanCollectionsQuery.SumAsync(c => (decimal?)c.TotalAmountReceived) ?? 0m;
                
                // Saving Module
                var savingAccountsQuery = _context.SavingAccountMasters.AsNoTracking();
                if (branchId.HasValue && branchId.Value > 0) savingAccountsQuery = savingAccountsQuery.Where(s => s.BranchID == branchId.Value);
                if (sessionCutoffEnd.HasValue) savingAccountsQuery = savingAccountsQuery.Where(s => s.OpeningDate <= sessionCutoffEnd.Value);

                var totalSavingAccounts = await savingAccountsQuery.CountAsync();
                var activeSavingAccounts = await savingAccountsQuery.Where(s => s.Status == "Active").CountAsync();
                var totalSavingBalance = await savingAccountsQuery.Where(s => s.Status == "Active").SumAsync(s => (decimal?)s.CurrentBalance) ?? 0m;
                
                var savingTxnsQuery = _context.SavingTransactions.AsNoTracking();
                if (branchId.HasValue && branchId.Value > 0) savingTxnsQuery = savingTxnsQuery.Where(t => t.SavingAccount != null && t.SavingAccount.BranchID == branchId.Value);
                if (sessionCutoffEnd.HasValue) savingTxnsQuery = savingTxnsQuery.Where(t => t.TransactionDate <= sessionCutoffEnd.Value);
                var totalSavingDeposits = await savingTxnsQuery
                    .Where(t => t.TransactionType == "Deposit" && t.Narration != "Opening Balance")
                    .SumAsync(t => (decimal?)t.Amount) ?? 0m;
                var totalSavingWithdrawals = await savingTxnsQuery
                    .Where(t => t.TransactionType == "Withdrawal")
                    .SumAsync(t => (decimal?)t.Amount) ?? 0m;

                // Member OB
                var memberOBsQuery = _context.MemberOpeningBalances.AsNoTracking();
                if (branchId.HasValue && branchId.Value > 0) memberOBsQuery = memberOBsQuery.Where(o => o.Member != null && o.Member.BranchID == branchId.Value);
                var totalMemberOBDr = await memberOBsQuery.Where(o => o.BalanceType == "Dr").SumAsync(o => (decimal?)o.Amount) ?? 0m;
                var totalMemberOBCr = await memberOBsQuery.Where(o => o.BalanceType == "Cr").SumAsync(o => (decimal?)o.Amount) ?? 0m;

                // Voucher / Accounting
                var vouchersQuery = _context.Vouchers.AsNoTracking();
                if (branchId.HasValue && branchId.Value > 0) vouchersQuery = vouchersQuery.Where(v => v.BranchID == branchId.Value);
                if (sessionCutoffEnd.HasValue) vouchersQuery = vouchersQuery.Where(v => v.VoucherDate <= sessionCutoffEnd.Value);
                var totalVouchers = await vouchersQuery.CountAsync();
                var totalLedgers = await _context.Ledgers.AsNoTracking().CountAsync();

                return Ok(new
                {
                    members = new { totalMembers },
                    loan = new
                    {
                        totalAccounts = totalLoanAccounts,
                        activeAccounts = activeLoanAccounts,
                        totalDisbursed = totalLoanDisbursed,
                        principalBalance = totalLoanPrincipalBalance,
                        interestBalance = totalLoanInterestBalance,
                        overdueBalance = totalLoanOverdueBalance,
                        totalCollected = totalLoanCollected
                    },
                    saving = new
                    {
                        totalAccounts = totalSavingAccounts,
                        activeAccounts = activeSavingAccounts,
                        totalBalance = totalSavingBalance,
                        totalDeposits = totalSavingDeposits,
                        totalWithdrawals = totalSavingWithdrawals
                    },
                    memberOB = new
                    {
                        totalDr = totalMemberOBDr,
                        totalCr = totalMemberOBCr
                    },
                    accounting = new
                    {
                        totalVouchers,
                        totalLedgers
                    }
                });
            }
            catch (Exception ex)
            {
                // Fallback safe zero values on error so Dashboard frontend cards never crash or show empty
                return Ok(new
                {
                    members = new { totalMembers = 0 },
                    loan = new
                    {
                        totalAccounts = 0,
                        activeAccounts = 0,
                        totalDisbursed = 0m,
                        principalBalance = 0m,
                        interestBalance = 0m,
                        overdueBalance = 0m,
                        totalCollected = 0m
                    },
                    saving = new
                    {
                        totalAccounts = 0,
                        activeAccounts = 0,
                        totalBalance = 0m,
                        totalDeposits = 0m,
                        totalWithdrawals = 0m
                    },
                    memberOB = new
                    {
                        totalDr = 0m,
                        totalCr = 0m
                    },
                    accounting = new
                    {
                        totalVouchers = 0,
                        totalLedgers = 0
                    },
                    error = ex.Message
                });
            }
        }

        private async Task<(List<int> ShareCapIds, List<int> DivPayIds)> GetCachedShareAndDividendLedgerIdsAsync(
            AppDbContext db,
            System.Threading.CancellationToken ct = default)
        {
            const string cacheKey = "c360_share_and_div_ledger_ids_v1";
            if (_cache.TryGetValue(cacheKey, out (List<int> ShareCapIds, List<int> DivPayIds) cached))
            {
                return cached;
            }

            var ledgers = await db.Ledgers
                .AsNoTracking()
                .Select(l => new { l.LedgerID, l.AccountType, l.LedgerName })
                .ToListAsync(ct);

            var shareIds = ledgers
                .Where(l =>
                    l.AccountType == "Share Capital" ||
                    (l.LedgerName != null && (
                        l.LedgerName.Contains("भाग") ||
                        l.LedgerName.Contains("शेअर्स") ||
                        l.LedgerName.Contains("share", StringComparison.OrdinalIgnoreCase))))
                .Select(l => l.LedgerID)
                .ToList();

            var divIds = ledgers
                .Where(l =>
                    l.AccountType == "Dividend Payable" ||
                    (l.LedgerName != null && (
                        l.LedgerName.Contains("लाभांश") ||
                        l.LedgerName.Contains("डिव्हीडंड") ||
                        l.LedgerName.Contains("dividend", StringComparison.OrdinalIgnoreCase))))
                .Select(l => l.LedgerID)
                .ToList();

            var result = (shareIds, divIds);
            _cache.Set(cacheKey, result, TimeSpan.FromMinutes(10));
            return result;
        }

        // GET: api/Reports/Customer360/{customerId}/transactions or api/Reports/Member360/{memberId}/transactions
        [HttpGet("Member360/{memberId}/transactions")]
        [HttpGet("Customer360/{customerId}/transactions")]
        public async Task<ActionResult<List<RecentTransactionDto>>> GetMember360RecentTransactions(
            int? memberId,
            int? customerId,
            [FromQuery] string? cifNo = null,
            [FromQuery] DateTime? asOfDate = null,
            [FromQuery] bool refresh = false,
            System.Threading.CancellationToken cancellationToken = default)
        {
            var fullRes = await GetMember360(memberId, customerId, cifNo, asOfDate, refresh, includeTransactions: true, cancellationToken: cancellationToken);
            if (fullRes.Result is ObjectResult objRes)
            {
                if (objRes.Value is Member360Dto dto)
                {
                    return Ok(dto.RecentTransactions ?? new List<RecentTransactionDto>());
                }
                return StatusCode(objRes.StatusCode ?? 500, objRes.Value);
            }
            if (fullRes.Result != null)
            {
                return fullRes.Result;
            }
            return Ok(fullRes.Value?.RecentTransactions ?? new List<RecentTransactionDto>());
        }

        // GET: api/Reports/Member360/{memberId} or api/Reports/Customer360/{customerId}
        [HttpGet("Member360/{memberId}")]
        [HttpGet("Customer360/{customerId}")]
        public async Task<ActionResult<Member360Dto>> GetMember360(
            int? memberId,
            int? customerId,
            [FromQuery] string? cifNo = null,
            [FromQuery] DateTime? asOfDate = null,
            [FromQuery] bool refresh = false,
            [FromQuery] bool includeTransactions = true,
            System.Threading.CancellationToken cancellationToken = default)
        {
            try
            {
                int lookupId = memberId ?? customerId ?? 0;

                bool isHoUser = User.IsHeadOfficeAdmin();
                int callerBranchId = isHoUser ? 0 : User.GetOperatingBranchId();

                // Lock Member 360° strictly to the active session/branch System Business Date (never allow arbitrary date override)
                DateTime targetAsOfDate;
                var sessionBizDate = User.GetSessionBusinessDate(Request);
                if (sessionBizDate.HasValue && sessionBizDate.Value.Year >= 2000 && sessionBizDate.Value.Year <= 2099)
                {
                    targetAsOfDate = sessionBizDate.Value.Date;
                }
                else
                {
                    int guardBranchId = callerBranchId > 0 ? callerBranchId : 1;
                    var dateGuard = new Services.BusinessDateGuardService(_context);
                    var (branchBizDate, _) = await dateGuard.GetBranchBusinessDateAsync(guardBranchId);
                    targetAsOfDate = branchBizDate.Date;
                }

                string fullLookupCacheKey = $"customer_360_b{callerBranchId}_{lookupId}_{cifNo ?? ""}_{targetAsOfDate:yyyyMMdd}_tx1";
                string cacheKey = includeTransactions
                    ? fullLookupCacheKey
                    : $"customer_360_b{callerBranchId}_{lookupId}_{cifNo ?? ""}_{targetAsOfDate:yyyyMMdd}_tx0";

                if (!refresh)
                {
                    if (_cache.TryGetValue(fullLookupCacheKey, out Member360Dto? fullCachedDto) && fullCachedDto != null)
                    {
                        return Ok(fullCachedDto);
                    }
                    if (!includeTransactions && _cache.TryGetValue(cacheKey, out Member360Dto? cachedDto) && cachedDto != null)
                    {
                        return Ok(cachedDto);
                    }
                }

                Customer? customer = null;
                Member? member = null;

                if (!string.IsNullOrWhiteSpace(cifNo))
                {
                    customer = await _context.Customers.AsNoTracking().Include(c => c.Branch).FirstOrDefaultAsync(c => c.CIFNo == cifNo.Trim(), cancellationToken);
                    if (customer != null)
                    {
                        member = await _context.Members.AsNoTracking().Include(m => m.Customer).Include(m => m.Branch).FirstOrDefaultAsync(m => m.CustomerID == customer.CustomerID && !m.IsDeleted, cancellationToken);
                    }
                }
                else
                {
                    if (lookupId <= 0) return BadRequest("वैध खातेदार आयडी आवश्यक आहे.");

                    // 1. Prioritize CustomerID lookup (Customer-ID-First architecture)
                    customer = await _context.Customers.AsNoTracking().Include(c => c.Branch).FirstOrDefaultAsync(c => c.CustomerID == lookupId, cancellationToken);
                    if (customer != null)
                    {
                        member = await _context.Members.AsNoTracking().Include(m => m.Customer).Include(m => m.Branch).FirstOrDefaultAsync(m => m.CustomerID == customer.CustomerID && !m.IsDeleted, cancellationToken);
                    }
                    else
                    {
                        // 2. Fallback to MemberID lookup only if no customer matches lookupId
                        member = await _context.Members.AsNoTracking().Include(m => m.Customer).Include(m => m.Branch).FirstOrDefaultAsync(m => m.MemberID == lookupId && !m.IsDeleted, cancellationToken);
                        if (member?.CustomerID != null)
                        {
                            customer = await _context.Customers.AsNoTracking().Include(c => c.Branch).FirstOrDefaultAsync(c => c.CustomerID == member.CustomerID.Value, cancellationToken);
                        }
                    }
                }

                if (member == null && customer == null)
                {
                    return NotFound("सभासद किंवा ग्राहक सापडला नाही (Member or Customer not found)");
                }

                int partyBranchId = customer?.BranchID ?? member?.BranchID ?? 0;
                if (!isHoUser && callerBranchId > 0 && partyBranchId > 0 && partyBranchId != callerBranchId)
                {
                    return Forbid();
                }

                int? targetCustId = customer?.CustomerID ?? member?.CustomerID;
                int? targetMemId = member?.MemberID;
                string? targetCifNo = customer?.CIFNo ?? member?.Customer?.CIFNo;
                string fullCanonicalCacheKey = $"customer_360_b{callerBranchId}_cust_{targetCustId ?? 0}_mem_{targetMemId ?? 0}_{targetAsOfDate:yyyyMMdd}_tx1";
                string canonicalCacheKey = includeTransactions
                    ? fullCanonicalCacheKey
                    : $"customer_360_b{callerBranchId}_cust_{targetCustId ?? 0}_mem_{targetMemId ?? 0}_{targetAsOfDate:yyyyMMdd}_tx0";

                if (!refresh)
                {
                    if (_cache.TryGetValue(fullCanonicalCacheKey, out Member360Dto? fullCanonicalCached) && fullCanonicalCached != null)
                    {
                        return Ok(fullCanonicalCached);
                    }
                    if (!includeTransactions && _cache.TryGetValue(canonicalCacheKey, out Member360Dto? canonicalCachedDto) && canonicalCachedDto != null)
                    {
                        return Ok(canonicalCachedDto);
                    }
                }

                string branchName = customer?.Branch?.BranchName ?? member?.Branch?.BranchName ?? "Main Branch";
                var scopeFactory = HttpContext?.RequestServices?.GetService<IServiceScopeFactory>();

                // Cap concurrent SQL connections to at most 2 per Customer360 request (prevents SQL Connection Pool Exhaustion under multi-user load!)
                using var dbThrottle = new System.Threading.SemaphoreSlim(2, 2);

                async Task<T> RunScopedAsync<T>(Func<AppDbContext, Task<T>> work)
                {
                    if (scopeFactory == null) return await work(_context);
                    await dbThrottle.WaitAsync(cancellationToken);
                    try
                    {
                        cancellationToken.ThrowIfCancellationRequested();
                        using var scope = scopeFactory.CreateScope();
                        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                        return await work(db);
                    }
                    finally
                    {
                        dbThrottle.Release();
                    }
                }

                static bool IsSavingCreditTx(string? txType)
                {
                    if (string.IsNullOrWhiteSpace(txType)) return true;
                    string t = txType.Trim().ToLowerInvariant();
                    if (t.Contains("withdraw") || t.Contains("debit") || t == "dr" || t.Contains("charge") || t.Contains("fee") || t.Contains("close") || t.Contains("transferout") || t.Contains("out"))
                        return false;
                    return true; // Deposit, Interest, Credit, BulkTransfer, TransferIn, Dividend, Opening
                }

                static string FormatSavingTxLabel(string? txType, bool isCredit)
                {
                    string t = (txType ?? string.Empty).Trim().ToLowerInvariant();
                    if (t.Contains("interest")) return "व्याज जमा (Interest)";
                    if (t.Contains("dividend")) return "लाभांश जमा (Dividend)";
                    if (t.Contains("bulk")) return isCredit ? "बल्क जमा (Bulk Cr)" : "बल्क नावे (Bulk Dr)";
                    if (t.Contains("transfer")) return isCredit ? "वर्ग जमा (Transfer Cr)" : "वर्ग नावे (Transfer Dr)";
                    if (t.Contains("close")) return "खाते बंद (Closure)";
                    return isCredit ? "जमा (Deposit)" : "नावे (Withdrawal)";
                }

                // Throttled parallel fan-out across portfolio & risk modules (max 2 concurrent SQL connections)
                var savingsTask = RunScopedAsync(async db =>
                {
                    if (!targetCustId.HasValue)
                        return (Rows: new List<Member360AccountRowDto>(), Txs: new List<RecentTransactionDto>(), LastTxDate: (string?)null, ActiveCount: 0, ClosedCount: 0, DormantCount: 0, ActiveBalance: 0m, LienBalance: 0m);

                    var accs = await db.SavingAccountMasters
                        .AsNoTracking()
                        .Where(s => s.CustomerID == targetCustId.Value)
                        .Select(s => new
                        {
                            s.SavingAccountID,
                            s.AccountNo,
                            s.OldAccountNo,
                            SchemeName = s.SavingScheme != null ? s.SavingScheme.SchemeName : (s.Ledger != null ? s.Ledger.LedgerName : "बचत ठेव"),
                            s.Status,
                            s.CurrentBalance,
                            s.InterestRate,
                            s.OpeningDate,
                            s.LienAmount
                        })
                        .ToListAsync(cancellationToken);

                    var accNoMap = accs.ToDictionary(a => a.SavingAccountID, a => a.AccountNo ?? "");
                    var rows = accs.Select(s =>
                    {
                        bool isAct = string.Equals(s.Status, "Active", StringComparison.OrdinalIgnoreCase) || string.Equals(s.Status, "Dormant", StringComparison.OrdinalIgnoreCase);
                        return new Member360AccountRowDto
                        {
                            AccountId = s.SavingAccountID,
                            AccountNo = s.AccountNo ?? "",
                            LegacyNo = s.OldAccountNo,
                            SchemeOrType = s.SchemeName ?? "बचत ठेव",
                            Balance = s.CurrentBalance,
                            InterestRate = s.InterestRate,
                            OpeningDate = s.OpeningDate.ToString("yyyy-MM-dd"),
                            Status = s.Status ?? "Active",
                            IsActive = isAct,
                            IsLienMarked = s.LienAmount > 0m,
                            LienRefNo = s.LienAmount > 0m ? $"₹ {s.LienAmount:N0}" : null
                        };
                    }).OrderByDescending(r => r.IsActive).ThenBy(r => r.AccountNo).ToList();

                    var txs = new List<RecentTransactionDto>();
                    string? lastDate = null;

                    if (accs.Count > 0)
                    {
                        var ids = accs.Select(s => s.SavingAccountID).ToList();
                        if (includeTransactions)
                        {
                            var rawTxs = await db.SavingTransactions
                                .AsNoTracking()
                                .Where(st => ids.Contains(st.SavingAccountID))
                                .OrderByDescending(st => st.TransactionDate)
                                .ThenByDescending(st => st.TransactionID)
                                .Take(20)
                                .Select(st => new { st.SavingAccountID, st.TransactionDate, st.TransactionType, st.Amount, st.VoucherNo })
                                .ToListAsync(cancellationToken);

                            if (rawTxs.Count > 0)
                            {
                                lastDate = rawTxs[0].TransactionDate.ToString("yyyy-MM-dd");
                                foreach (var tx in rawTxs)
                                {
                                    bool isCr = IsSavingCreditTx(tx.TransactionType);
                                    txs.Add(new RecentTransactionDto
                                    {
                                        Date = tx.TransactionDate.ToString("yyyy-MM-dd HH:mm"),
                                        Module = "बचत ठेव (Saving)",
                                        ModuleKey = "savings",
                                        TransactionType = FormatSavingTxLabel(tx.TransactionType, isCr),
                                        IsCredit = isCr,
                                        Amount = tx.Amount,
                                        Branch = branchName,
                                        VoucherNo = tx.VoucherNo ?? "-",
                                        AccountNo = accNoMap.TryGetValue(tx.SavingAccountID, out var an) ? an : null
                                    });
                                }
                            }
                        }
                        else
                        {
                            var latestDt = await db.SavingTransactions
                                .AsNoTracking()
                                .Where(st => ids.Contains(st.SavingAccountID))
                                .OrderByDescending(st => st.TransactionDate)
                                .Select(st => (DateTime?)st.TransactionDate)
                                .FirstOrDefaultAsync(cancellationToken);
                            if (latestDt.HasValue)
                            {
                                lastDate = latestDt.Value.ToString("yyyy-MM-dd");
                            }
                        }
                    }

                    var activeList = accs.Where(s => string.Equals(s.Status, "Active", StringComparison.OrdinalIgnoreCase)).ToList();
                    var dormantCount = accs.Count(s => string.Equals(s.Status, "Dormant", StringComparison.OrdinalIgnoreCase));
                    var closedCount = accs.Count(s => string.Equals(s.Status, "Closed", StringComparison.OrdinalIgnoreCase));

                    return (
                        Rows: rows,
                        Txs: txs,
                        LastTxDate: lastDate,
                        ActiveCount: activeList.Count,
                        ClosedCount: closedCount,
                        DormantCount: dormantCount,
                        ActiveBalance: activeList.Sum(s => s.CurrentBalance),
                        LienBalance: activeList.Where(s => s.LienAmount > 0m).Sum(s => s.LienAmount)
                    );
                });

                var loansTask = RunScopedAsync(async db =>
                {
                    var lAccs = new List<LoanAccount>();
                    if (targetCustId.HasValue)
                    {
                        var byCust = await db.LoanAccounts
                            .AsNoTracking()
                            .Include(l => l.LoanRate)
                            .Where(l => l.CustomerID == targetCustId.Value)
                            .ToListAsync(cancellationToken);
                        lAccs.AddRange(byCust);
                    }
                    if (targetMemId.HasValue)
                    {
                        var existingIds = lAccs.Select(x => x.LoanAccountID).ToHashSet();
                        var byMem = await db.LoanAccounts
                            .AsNoTracking()
                            .Include(l => l.LoanRate)
                            .Where(l => l.MemberID == targetMemId.Value && (!targetCustId.HasValue || l.CustomerID != targetCustId.Value))
                            .ToListAsync(cancellationToken);
                        foreach (var mLoan in byMem)
                        {
                            if (existingIds.Add(mLoan.LoanAccountID))
                            {
                                lAccs.Add(mLoan);
                            }
                        }
                    }

                    if (lAccs.Count == 0)
                    {
                        return (
                            Accounts: lAccs,
                            Schedules: new List<LoanInstallmentSchedule>(),
                            FlatCollections: new List<LoanCollection>(),
                            RecentCollections: new List<(int LoanAccountID, DateTime CollectionDate, decimal TotalAmountReceived, string? ReceiptNo, decimal FeeSum)>(),
                            Disbursements: new List<(int LoanAccountID, DateTime DisbursementDate, decimal DisbursementAmount)>(),
                            LastTxDate: (string?)null
                        );
                    }

                    var activeLoanList = lAccs.Where(l => l.Status == "Active").ToList();
                    var activeIds = activeLoanList.Select(l => l.LoanAccountID).ToList();
                    var allIds = lAccs.Select(l => l.LoanAccountID).ToList();

                    var schedules = activeIds.Count > 0
                        ? await db.LoanInstallmentSchedules
                            .AsNoTracking()
                            .Where(s => activeIds.Contains(s.LoanAccountID))
                            .ToListAsync(cancellationToken)
                        : new List<LoanInstallmentSchedule>();

                    // Only active FLAT-interest loans ever use LoanCollections inside CalculateOutstandingInterest!
                    var flatActiveIds = activeLoanList
                        .Where(l => l.LoanRate != null &&
                            (l.LoanRate.InterestCalculationMethod?.Contains("Flat", StringComparison.OrdinalIgnoreCase) == true ||
                             l.LoanRate.InterestCalculationMethod?.Contains("फ्लॅट") == true))
                        .Select(l => l.LoanAccountID)
                        .ToList();

                    var flatCollections = flatActiveIds.Count > 0
                        ? await db.LoanCollections
                            .AsNoTracking()
                            .Where(c => flatActiveIds.Contains(c.LoanAccountID))
                            .ToListAsync(cancellationToken)
                        : new List<LoanCollection>();

                    var recentCollections = new List<(int LoanAccountID, DateTime CollectionDate, decimal TotalAmountReceived, string? ReceiptNo, decimal FeeSum)>();
                    var recentDisbs = new List<(int LoanAccountID, DateTime DisbursementDate, decimal DisbursementAmount)>();
                    string? lastTxDate = null;

                    if (includeTransactions)
                    {
                        var topCols = await db.LoanCollections
                            .AsNoTracking()
                            .Where(lc => allIds.Contains(lc.LoanAccountID))
                            .OrderByDescending(lc => lc.CollectionDate)
                            .ThenByDescending(lc => lc.LoanCollectionID)
                            .Take(20)
                            .Select(lc => new
                            {
                                lc.LoanAccountID,
                                lc.CollectionDate,
                                lc.TotalAmountReceived,
                                lc.ReceiptNo,
                                FeeSum = lc.Fees != null ? (lc.Fees.Sum(f => (decimal?)f.Amount) ?? 0m) : 0m
                            })
                            .ToListAsync(cancellationToken);

                        recentCollections = topCols
                            .Select(c => (c.LoanAccountID, c.CollectionDate, c.TotalAmountReceived, c.ReceiptNo, c.FeeSum))
                            .ToList();

                        var disbs = await db.LoanDisbursements
                            .AsNoTracking()
                            .Where(ld => allIds.Contains(ld.LoanAccountID))
                            .OrderByDescending(ld => ld.DisbursementDate)
                            .ThenByDescending(ld => ld.LoanDisbursementID)
                            .Take(20)
                            .Select(ld => new { ld.LoanAccountID, ld.DisbursementDate, ld.DisbursementAmount })
                            .ToListAsync(cancellationToken);

                        recentDisbs = disbs.Select(d => (d.LoanAccountID, d.DisbursementDate, d.DisbursementAmount)).ToList();

                        if (recentCollections.Count > 0)
                            lastTxDate = recentCollections[0].CollectionDate.ToString("yyyy-MM-dd");
                        else if (recentDisbs.Count > 0)
                            lastTxDate = recentDisbs[0].DisbursementDate.ToString("yyyy-MM-dd");
                    }
                    else
                    {
                        var latestColDt = await db.LoanCollections
                            .AsNoTracking()
                            .Where(lc => allIds.Contains(lc.LoanAccountID))
                            .OrderByDescending(lc => lc.CollectionDate)
                            .Select(lc => (DateTime?)lc.CollectionDate)
                            .FirstOrDefaultAsync(cancellationToken);

                        if (latestColDt.HasValue)
                        {
                            lastTxDate = latestColDt.Value.ToString("yyyy-MM-dd");
                        }
                        else
                        {
                            var latestDisbDt = await db.LoanDisbursements
                                .AsNoTracking()
                                .Where(ld => allIds.Contains(ld.LoanAccountID))
                                .OrderByDescending(ld => ld.DisbursementDate)
                                .Select(ld => (DateTime?)ld.DisbursementDate)
                                .FirstOrDefaultAsync(cancellationToken);
                            if (latestDisbDt.HasValue)
                            {
                                lastTxDate = latestDisbDt.Value.ToString("yyyy-MM-dd");
                            }
                        }
                    }

                    return (
                        Accounts: lAccs,
                        Schedules: schedules,
                        FlatCollections: flatCollections,
                        RecentCollections: recentCollections,
                        Disbursements: recentDisbs,
                        LastTxDate: lastTxDate
                    );
                });

                var fdTask = RunScopedAsync(async db =>
                {
                    if (!targetCustId.HasValue)
                        return (Rows: new List<Member360AccountRowDto>(), Txs: new List<RecentTransactionDto>(), LastTxDate: (string?)null, ActiveCount: 0, ClosedCount: 0, ActiveBalance: 0m, HasActive: false, LienCount: 0, LienAmount: 0m, UpcomingMaturityCount: 0);

                    var list = await db.FdAccounts
                        .AsNoTracking()
                        .Where(f => f.CustomerID == targetCustId.Value)
                        .Select(f => new
                        {
                            f.FdAccountID,
                            f.AccountNo,
                            f.LegacyAccountNumber,
                            SchemeName = f.FdScheme != null ? f.FdScheme.SchemeName : "मुदत ठेव",
                            f.Status,
                            f.DepositAmount,
                            f.MaturityAmount,
                            f.InterestRate,
                            f.OpeningDate,
                            f.MaturityDate,
                            f.IsLienMarked,
                            f.LienLoanAccountNo,
                            f.LienAmount
                        })
                        .ToListAsync(cancellationToken);

                    var accNoMap = list.ToDictionary(f => f.FdAccountID, f => f.AccountNo ?? "");
                    var rows = list.Select(f =>
                    {
                        bool isAct = f.Status == "Active" || f.Status == "Matured";
                        return new Member360AccountRowDto
                        {
                            AccountId = f.FdAccountID,
                            AccountNo = f.AccountNo ?? "",
                            LegacyNo = f.LegacyAccountNumber,
                            SchemeOrType = f.SchemeName ?? "मुदत ठेव",
                            Balance = f.DepositAmount,
                            SecondaryAmount = f.MaturityAmount,
                            InterestRate = f.InterestRate,
                            OpeningDate = f.OpeningDate.ToString("yyyy-MM-dd"),
                            MaturityDate = f.MaturityDate.ToString("yyyy-MM-dd"),
                            Status = f.Status ?? "Active",
                            IsActive = isAct,
                            IsLienMarked = f.IsLienMarked,
                            LienRefNo = f.LienLoanAccountNo
                        };
                    }).OrderByDescending(r => r.IsActive).ThenBy(r => r.MaturityDate).ToList();

                    var txs = new List<RecentTransactionDto>();
                    DateTime? maxOpenDt = list.Count > 0 ? list.Max(f => f.OpeningDate) : (DateTime?)null;
                    string? lastDate = maxOpenDt?.ToString("yyyy-MM-dd");

                    if (list.Count > 0)
                    {
                        var ids = list.Select(f => f.FdAccountID).ToList();
                        if (includeTransactions)
                        {
                            var rawTxs = await db.FdTransactions
                                .AsNoTracking()
                                .Where(ft => ids.Contains(ft.FdAccountID))
                                .OrderByDescending(ft => ft.TransactionDate)
                                .ThenByDescending(ft => ft.FdTransactionID)
                                .Take(15)
                                .Select(ft => new
                                {
                                    ft.FdAccountID,
                                    ft.TransactionDate,
                                    ft.TransactionType,
                                    ft.DebitCredit,
                                    ft.Amount,
                                    VoucherNo = ft.VoucherID > 0
                                        ? db.Vouchers.Where(v => v.VoucherID == ft.VoucherID).Select(v => v.VoucherNo).FirstOrDefault()
                                        : null
                                })
                                .ToListAsync(cancellationToken);

                            if (rawTxs.Count > 0)
                            {
                                var latestTx = rawTxs[0].TransactionDate;
                                if (!maxOpenDt.HasValue || latestTx >= maxOpenDt.Value)
                                {
                                    lastDate = latestTx.ToString("yyyy-MM-dd");
                                }
                                foreach (var tx in rawTxs)
                                {
                                    bool isCr = string.Equals(tx.DebitCredit, "Cr", StringComparison.OrdinalIgnoreCase);
                                    string txLabel = tx.TransactionType switch
                                    {
                                        "Opening" => "ठेव जमा (FD Open)",
                                        "Renewal" => "नूतनीकरण (Renewal)",
                                        "Accrual" => "व्याज तरतूद (Accrual)",
                                        "Payout" => "परतावा (Payout)",
                                        "Premature_Close" => "मुदतपूर्व बंद",
                                        _ => isCr ? $"जमा ({tx.TransactionType})" : $"नावे ({tx.TransactionType})"
                                    };
                                    txs.Add(new RecentTransactionDto
                                    {
                                        Date = tx.TransactionDate.ToString("yyyy-MM-dd HH:mm"),
                                        Module = "मुदत ठेव (FD)",
                                        ModuleKey = "fd",
                                        TransactionType = txLabel,
                                        IsCredit = isCr,
                                        Amount = tx.Amount,
                                        Branch = branchName,
                                        VoucherNo = tx.VoucherNo ?? "-",
                                        AccountNo = accNoMap.TryGetValue(tx.FdAccountID, out var an) ? an : null
                                    });
                                }
                            }
                        }
                        else
                        {
                            var latestTx = await db.FdTransactions
                                .AsNoTracking()
                                .Where(ft => ids.Contains(ft.FdAccountID))
                                .OrderByDescending(ft => ft.TransactionDate)
                                .Select(ft => (DateTime?)ft.TransactionDate)
                                .FirstOrDefaultAsync(cancellationToken);
                            if (latestTx.HasValue && (!maxOpenDt.HasValue || latestTx.Value >= maxOpenDt.Value))
                            {
                                lastDate = latestTx.Value.ToString("yyyy-MM-dd");
                            }
                        }
                    }

                    var activeFds = list.Where(f => f.Status == "Active" || f.Status == "Matured").ToList();
                    var closedCount = list.Count(f => f.Status == "Closed" || f.Status == "Renewed");
                    var lienFds = activeFds.Where(f => f.IsLienMarked).ToList();
                    DateTime horizon30 = targetAsOfDate.AddDays(30);
                    int upcomingMat = activeFds.Count(f => f.MaturityDate.Date <= horizon30);

                    return (
                        Rows: rows,
                        Txs: txs,
                        LastTxDate: lastDate,
                        ActiveCount: activeFds.Count,
                        ClosedCount: closedCount,
                        ActiveBalance: activeFds.Sum(f => f.DepositAmount),
                        HasActive: activeFds.Any(f => Helpers.FdDepositQueryHelper.IsLiveDepositStatus(f.Status)),
                        LienCount: lienFds.Count,
                        LienAmount: lienFds.Sum(f => (f.LienAmount.HasValue && f.LienAmount.Value > 0m) ? f.LienAmount.Value : f.DepositAmount),
                        UpcomingMaturityCount: upcomingMat
                    );
                });

                var rdTask = RunScopedAsync(async db =>
                {
                    if (!targetCustId.HasValue)
                        return (Rows: new List<Member360AccountRowDto>(), Txs: new List<RecentTransactionDto>(), LastTxDate: (string?)null, ActiveCount: 0, ClosedCount: 0, ActiveBalance: 0m, HasActive: false, UpcomingMaturityCount: 0);

                    var list = await db.RdAccounts
                        .AsNoTracking()
                        .Where(r => r.CustomerID == targetCustId.Value)
                        .Select(r => new
                        {
                            r.RdAccountID,
                            r.AccountNo,
                            r.LegacyAccountNumber,
                            SchemeName = r.RdScheme != null ? r.RdScheme.SchemeName : "आवर्ती ठेव",
                            r.Status,
                            r.TotalDepositedAmount,
                            r.InstallmentAmount,
                            r.InterestRate,
                            r.OpeningDate,
                            r.MaturityDate
                        })
                        .ToListAsync(cancellationToken);

                    var accNoMap = list.ToDictionary(r => r.RdAccountID, r => r.AccountNo ?? "");
                    var rows = list.Select(r =>
                    {
                        bool isAct = r.Status == "Active" || r.Status == "Matured";
                        return new Member360AccountRowDto
                        {
                            AccountId = r.RdAccountID,
                            AccountNo = r.AccountNo ?? "",
                            LegacyNo = r.LegacyAccountNumber,
                            SchemeOrType = r.SchemeName ?? "आवर्ती ठेव",
                            Balance = r.TotalDepositedAmount,
                            SecondaryAmount = r.InstallmentAmount,
                            InterestRate = r.InterestRate,
                            OpeningDate = r.OpeningDate.ToString("yyyy-MM-dd"),
                            MaturityDate = r.MaturityDate.ToString("yyyy-MM-dd"),
                            Status = r.Status ?? "Active",
                            IsActive = isAct,
                            ExtraInfo = $"हप्ता ₹ {r.InstallmentAmount:N0}"
                        };
                    }).OrderByDescending(r => r.IsActive).ThenBy(r => r.MaturityDate).ToList();

                    var txs = new List<RecentTransactionDto>();
                    DateTime? maxOpenDt = list.Count > 0 ? list.Max(r => r.OpeningDate) : (DateTime?)null;
                    string? lastDate = maxOpenDt?.ToString("yyyy-MM-dd");

                    if (list.Count > 0)
                    {
                        var ids = list.Select(r => r.RdAccountID).ToList();
                        if (includeTransactions)
                        {
                            var rawTxs = await db.RdTransactions
                                .AsNoTracking()
                                .Where(rt => ids.Contains(rt.RdAccountID))
                                .OrderByDescending(rt => rt.TransactionDate)
                                .ThenByDescending(rt => rt.RdTransactionID)
                                .Take(15)
                                .Select(rt => new
                                {
                                    rt.RdAccountID,
                                    rt.TransactionDate,
                                    rt.TransactionType,
                                    rt.DebitCredit,
                                    TotalAmt = rt.PrincipalAmount + rt.InterestAmount + rt.PenaltyAmount,
                                    VoucherNo = rt.Voucher != null ? rt.Voucher.VoucherNo : null
                                })
                                .ToListAsync(cancellationToken);

                            if (rawTxs.Count > 0)
                            {
                                var latestTx = rawTxs[0].TransactionDate;
                                if (!maxOpenDt.HasValue || latestTx >= maxOpenDt.Value)
                                {
                                    lastDate = latestTx.ToString("yyyy-MM-dd");
                                }
                                foreach (var tx in rawTxs)
                                {
                                    bool isCr = string.Equals(tx.DebitCredit, "Cr", StringComparison.OrdinalIgnoreCase);
                                    string txLabel = tx.TransactionType switch
                                    {
                                        "Installment" => "हप्ता जमा (RD Inst.)",
                                        "Payout" => "परतावा (RD Payout)",
                                        "Accrual" => "व्याज तरतूद",
                                        _ => isCr ? $"जमा ({tx.TransactionType})" : $"नावे ({tx.TransactionType})"
                                    };
                                    txs.Add(new RecentTransactionDto
                                    {
                                        Date = tx.TransactionDate.ToString("yyyy-MM-dd HH:mm"),
                                        Module = "आवर्ती ठेव (RD)",
                                        ModuleKey = "rd",
                                        TransactionType = txLabel,
                                        IsCredit = isCr,
                                        Amount = tx.TotalAmt,
                                        Branch = branchName,
                                        VoucherNo = tx.VoucherNo ?? "-",
                                        AccountNo = accNoMap.TryGetValue(tx.RdAccountID, out var an) ? an : null
                                    });
                                }
                            }
                        }
                        else
                        {
                            var latestTx = await db.RdTransactions
                                .AsNoTracking()
                                .Where(rt => ids.Contains(rt.RdAccountID))
                                .OrderByDescending(rt => rt.TransactionDate)
                                .Select(rt => (DateTime?)rt.TransactionDate)
                                .FirstOrDefaultAsync(cancellationToken);
                            if (latestTx.HasValue && (!maxOpenDt.HasValue || latestTx.Value >= maxOpenDt.Value))
                            {
                                lastDate = latestTx.Value.ToString("yyyy-MM-dd");
                            }
                        }
                    }

                    var activeRds = list.Where(r => r.Status == "Active" || r.Status == "Matured").ToList();
                    var closedCount = list.Count(r => r.Status == "Closed");
                    DateTime horizon30 = targetAsOfDate.AddDays(30);
                    int upcomingMat = activeRds.Count(r => r.MaturityDate.Date <= horizon30);

                    return (
                        Rows: rows,
                        Txs: txs,
                        LastTxDate: lastDate,
                        ActiveCount: activeRds.Count,
                        ClosedCount: closedCount,
                        ActiveBalance: activeRds.Sum(r => r.TotalDepositedAmount),
                        HasActive: activeRds.Any(r => r.Status == "Active"),
                        UpcomingMaturityCount: upcomingMat
                    );
                });

                var pigmyTask = RunScopedAsync(async db =>
                {
                    if (!targetCustId.HasValue)
                        return (Rows: new List<Member360AccountRowDto>(), Txs: new List<RecentTransactionDto>(), LastTxDate: (string?)null, ActiveCount: 0, ClosedCount: 0, ActiveBalance: 0m, HasActive: false, LienCount: 0, LienAmount: 0m);

                    var pAccs = await db.PigmyAccounts
                        .AsNoTracking()
                        .Where(p => p.CustomerID == targetCustId.Value)
                        .Select(p => new
                        {
                            p.PigmyAccountID,
                            p.AccountNo,
                            p.OldAccountNo,
                            SchemeName = p.PigmyScheme != null ? p.PigmyScheme.SchemeName : "पिग्मी ठेव",
                            AgentName = p.PigmyAgent != null ? p.PigmyAgent.AgentName : null,
                            p.Status,
                            p.TotalDepositedAmount,
                            p.DailyDepositAmount,
                            p.InterestRate,
                            p.OpeningDate,
                            p.MaturityDate,
                            p.LienLoanAccountNo,
                            p.LienAmount
                        })
                        .ToListAsync(cancellationToken);

                    var accNoMap = pAccs.ToDictionary(p => p.PigmyAccountID, p => p.AccountNo ?? "");
                    var rows = pAccs.Select(p =>
                    {
                        bool isAct = p.Status == "Active" || p.Status == "Matured";
                        bool hasLien = !string.IsNullOrWhiteSpace(p.LienLoanAccountNo) || (p.LienAmount.HasValue && p.LienAmount.Value > 0m);
                        return new Member360AccountRowDto
                        {
                            AccountId = p.PigmyAccountID,
                            AccountNo = p.AccountNo ?? "",
                            LegacyNo = p.OldAccountNo,
                            SchemeOrType = p.SchemeName ?? "पिग्मी ठेव",
                            Balance = p.TotalDepositedAmount,
                            SecondaryAmount = p.DailyDepositAmount,
                            InterestRate = p.InterestRate,
                            OpeningDate = p.OpeningDate.ToString("yyyy-MM-dd"),
                            MaturityDate = p.MaturityDate.ToString("yyyy-MM-dd"),
                            Status = p.Status ?? "Active",
                            IsActive = isAct,
                            IsLienMarked = hasLien,
                            LienRefNo = p.LienLoanAccountNo,
                            ExtraInfo = !string.IsNullOrWhiteSpace(p.AgentName) ? $"एजंट: {p.AgentName}" : null
                        };
                    }).OrderByDescending(r => r.IsActive).ThenBy(r => r.AccountNo).ToList();

                    string? lastDate = pAccs.Count > 0 ? pAccs.Max(p => p.OpeningDate).ToString("yyyy-MM-dd") : null;
                    var txs = new List<RecentTransactionDto>();

                    if (pAccs.Count > 0)
                    {
                        var ids = pAccs.Select(p => p.PigmyAccountID).ToList();
                        if (includeTransactions)
                        {
                            var pCols = await db.PigmyCollections
                                .AsNoTracking()
                                .Where(pc => ids.Contains(pc.PigmyAccountId))
                                .OrderByDescending(pc => pc.CollectionDate)
                                .ThenByDescending(pc => pc.CollectionId)
                                .Take(20)
                                .Select(pc => new { pc.PigmyAccountId, pc.CollectionDate, pc.CollectionAmount, pc.ReceiptNo })
                                .ToListAsync(cancellationToken);

                            var pTxs = await db.PigmyTransactions
                                .AsNoTracking()
                                .Where(pt => ids.Contains(pt.PigmyAccountID))
                                .OrderByDescending(pt => pt.TransactionDate)
                                .ThenByDescending(pt => pt.PigmyTransactionID)
                                .Take(20)
                                .Select(pt => new { pt.PigmyAccountID, pt.TransactionDate, pt.CrAmount, pt.DrAmount, pt.ReferenceId })
                                .ToListAsync(cancellationToken);

                            DateTime? latestPigmyDate = pCols.Count > 0 ? pCols[0].CollectionDate : (DateTime?)null;
                            if (pTxs.Count > 0 && (!latestPigmyDate.HasValue || pTxs[0].TransactionDate > latestPigmyDate.Value))
                            {
                                latestPigmyDate = pTxs[0].TransactionDate;
                            }
                            if (latestPigmyDate.HasValue)
                            {
                                lastDate = latestPigmyDate.Value.ToString("yyyy-MM-dd");
                            }

                            foreach (var col in pCols)
                            {
                                txs.Add(new RecentTransactionDto
                                {
                                    Date = col.CollectionDate.ToString("yyyy-MM-dd HH:mm"),
                                    Module = "पिग्मी ठेव (Pigmy)",
                                    ModuleKey = "pigmy",
                                    TransactionType = "जमा (Collection)",
                                    IsCredit = true,
                                    Amount = col.CollectionAmount,
                                    Branch = branchName,
                                    VoucherNo = col.ReceiptNo ?? "-",
                                    AccountNo = accNoMap.TryGetValue(col.PigmyAccountId, out var an) ? an : null
                                });
                            }

                            foreach (var ptx in pTxs)
                            {
                                bool isPigmyCredit = ptx.CrAmount > 0 && ptx.DrAmount <= 0;
                                txs.Add(new RecentTransactionDto
                                {
                                    Date = ptx.TransactionDate.ToString("yyyy-MM-dd HH:mm"),
                                    Module = "पिग्मी ठेव (Pigmy)",
                                    ModuleKey = "pigmy",
                                    TransactionType = isPigmyCredit ? "जमा (Deposit)" : "नावे / वर्ग (Withdrawal)",
                                    IsCredit = isPigmyCredit,
                                    Amount = isPigmyCredit ? ptx.CrAmount : ptx.DrAmount,
                                    Branch = branchName,
                                    VoucherNo = ptx.ReferenceId ?? "-",
                                    AccountNo = accNoMap.TryGetValue(ptx.PigmyAccountID, out var an) ? an : null
                                });
                            }
                        }
                        else
                        {
                            var latestCol = await db.PigmyCollections
                                .AsNoTracking()
                                .Where(pc => ids.Contains(pc.PigmyAccountId))
                                .OrderByDescending(pc => pc.CollectionDate)
                                .Select(pc => (DateTime?)pc.CollectionDate)
                                .FirstOrDefaultAsync(cancellationToken);

                            var latestPtx = await db.PigmyTransactions
                                .AsNoTracking()
                                .Where(pt => ids.Contains(pt.PigmyAccountID))
                                .OrderByDescending(pt => pt.TransactionDate)
                                .Select(pt => (DateTime?)pt.TransactionDate)
                                .FirstOrDefaultAsync(cancellationToken);

                            DateTime? latestPigmyDate = latestCol;
                            if (latestPtx.HasValue && (!latestPigmyDate.HasValue || latestPtx.Value > latestPigmyDate.Value))
                            {
                                latestPigmyDate = latestPtx;
                            }
                            if (latestPigmyDate.HasValue)
                            {
                                lastDate = latestPigmyDate.Value.ToString("yyyy-MM-dd");
                            }
                        }
                    }

                    var activeP = pAccs.Where(p => p.Status == "Active" || p.Status == "Matured").ToList();
                    var closedP = pAccs.Count(p => p.Status == "Closed");
                    var lienP = activeP.Where(p => !string.IsNullOrWhiteSpace(p.LienLoanAccountNo) || (p.LienAmount.HasValue && p.LienAmount.Value > 0m)).ToList();

                    return (
                        Rows: rows,
                        Txs: txs,
                        LastTxDate: lastDate,
                        ActiveCount: activeP.Count,
                        ClosedCount: closedP,
                        ActiveBalance: activeP.Sum(p => p.TotalDepositedAmount),
                        HasActive: activeP.Any(p => p.Status == "Active"),
                        LienCount: lienP.Count,
                        LienAmount: lienP.Sum(p => (p.LienAmount.HasValue && p.LienAmount.Value > 0m) ? p.LienAmount.Value : p.TotalDepositedAmount)
                    );
                });

                var sharesTask = RunScopedAsync(async db =>
                {
                    if (!targetMemId.HasValue && !targetCustId.HasValue)
                        return (ShareCapital: 0m, ShareCount: 0, DividendPayable: 0m, Rows: new List<Member360AccountRowDto>(), Txs: new List<RecentTransactionDto>(), LastTxDate: (string?)null);

                    var shRowsList = new List<(int ShareAccountId, string? AccountNo, string? LegacyAccountNumber, string? Status, decimal TotalShareAmount, int TotalShareCount, decimal DividendPayableBalance, DateTime OpeningDate)>();
                    var seenShareIds = new HashSet<int>();

                    if (targetCustId.HasValue)
                    {
                        var byCust = await db.ShareAccounts
                            .AsNoTracking()
                            .Where(s => s.CustomerID == targetCustId.Value)
                            .Select(s => new { s.ShareAccountId, s.AccountNo, s.LegacyAccountNumber, s.Status, s.TotalShareAmount, s.TotalShareCount, s.DividendPayableBalance, s.OpeningDate })
                            .ToListAsync(cancellationToken);
                        foreach (var s in byCust)
                        {
                            if (seenShareIds.Add(s.ShareAccountId))
                                shRowsList.Add((s.ShareAccountId, s.AccountNo, s.LegacyAccountNumber, s.Status, s.TotalShareAmount, s.TotalShareCount, s.DividendPayableBalance, s.OpeningDate));
                        }
                    }

                    if (targetMemId.HasValue)
                    {
                        var byMem = await db.ShareAccounts
                            .AsNoTracking()
                            .Where(s => s.MemberId == targetMemId.Value)
                            .Select(s => new { s.ShareAccountId, s.AccountNo, s.LegacyAccountNumber, s.Status, s.TotalShareAmount, s.TotalShareCount, s.DividendPayableBalance, s.OpeningDate })
                            .ToListAsync(cancellationToken);
                        foreach (var s in byMem)
                        {
                            if (seenShareIds.Add(s.ShareAccountId))
                                shRowsList.Add((s.ShareAccountId, s.AccountNo, s.LegacyAccountNumber, s.Status, s.TotalShareAmount, s.TotalShareCount, s.DividendPayableBalance, s.OpeningDate));
                        }
                    }

                    var activeSh = shRowsList.Where(s => s.Status == "Active").ToList();
                    decimal cap = activeSh.Sum(s => s.TotalShareAmount);
                    int shCount = activeSh.Sum(s => s.TotalShareCount);
                    decimal divPayable = shRowsList.Sum(s => s.DividendPayableBalance);

                    if (cap == 0 && shRowsList.Count > 0)
                    {
                        cap = shRowsList[0].TotalShareAmount;
                        shCount = shRowsList[0].TotalShareCount;
                    }

                    if ((cap == 0m && targetMemId.HasValue) || (divPayable == 0m && (targetMemId.HasValue || targetCustId.HasValue)))
                    {
                        var (shareLedgerIds, divLedgerIds) = await GetCachedShareAndDividendLedgerIdsAsync(db, cancellationToken);

                        if (cap == 0m && targetMemId.HasValue && shareLedgerIds.Count > 0)
                        {
                            cap = await db.MemberOpeningBalances
                                .AsNoTracking()
                                .Where(ob => ob.MemberID == targetMemId.Value && shareLedgerIds.Contains(ob.LedgerID))
                                .SumAsync(ob => (decimal?)ob.Amount, cancellationToken) ?? 0m;
                        }

                        if (divPayable == 0m && divLedgerIds.Count > 0)
                        {
                            if (targetCustId.HasValue)
                            {
                                divPayable = await db.MemberOpeningBalances
                                    .AsNoTracking()
                                    .Where(ob => ob.CustomerID == targetCustId.Value && divLedgerIds.Contains(ob.LedgerID))
                                    .SumAsync(ob => (decimal?)ob.Amount, cancellationToken) ?? 0m;
                            }
                            if (divPayable == 0m && targetMemId.HasValue)
                            {
                                divPayable = await db.MemberOpeningBalances
                                    .AsNoTracking()
                                    .Where(ob => ob.MemberID == targetMemId.Value && divLedgerIds.Contains(ob.LedgerID))
                                    .SumAsync(ob => (decimal?)ob.Amount, cancellationToken) ?? 0m;
                            }
                        }
                    }

                    var rows = shRowsList.Select(s => new Member360AccountRowDto
                    {
                        AccountId = s.ShareAccountId,
                        AccountNo = s.AccountNo ?? "",
                        LegacyNo = s.LegacyAccountNumber,
                        SchemeOrType = "भाग भांडवल (Shares)",
                        Balance = s.TotalShareAmount,
                        SecondaryAmount = s.DividendPayableBalance > 0m ? s.DividendPayableBalance : (decimal?)null,
                        OpeningDate = s.OpeningDate.ToString("yyyy-MM-dd"),
                        Status = s.Status ?? "Active",
                        IsActive = string.Equals(s.Status, "Active", StringComparison.OrdinalIgnoreCase),
                        ExtraInfo = $"{s.TotalShareCount} शेअर्स"
                    }).ToList();

                    var txs = new List<RecentTransactionDto>();
                    string? lastDate = shRowsList.Count > 0 ? shRowsList.Max(s => s.OpeningDate).ToString("yyyy-MM-dd") : null;
                    if (shRowsList.Count > 0)
                    {
                        var shIds = shRowsList.Select(s => s.ShareAccountId).ToList();
                        if (includeTransactions)
                        {
                            var accNoMap = shRowsList.ToDictionary(s => s.ShareAccountId, s => s.AccountNo ?? "");
                            var rawShTxs = await db.ShareTransactions
                                .AsNoTracking()
                                .Where(st => shIds.Contains(st.ShareAccountId))
                                .OrderByDescending(st => st.TransactionDate)
                                .ThenByDescending(st => st.TransactionId)
                                .Take(10)
                                .Select(st => new
                                {
                                    st.ShareAccountId,
                                    st.TransactionDate,
                                    st.TransactionType,
                                    st.Amount,
                                    st.NumberOfShares,
                                    VoucherNo = st.Voucher != null ? st.Voucher.VoucherNo : null
                                })
                                .ToListAsync(cancellationToken);

                            if (rawShTxs.Count > 0)
                            {
                                lastDate = rawShTxs[0].TransactionDate.ToString("yyyy-MM-dd");
                                foreach (var stx in rawShTxs)
                                {
                                    string tt = (stx.TransactionType ?? "").ToLowerInvariant();
                                    bool isCr = !tt.Contains("refund") && !tt.Contains("withdraw") && !tt.Contains("transfer_out");
                                    string label = tt.Contains("refund") || tt.Contains("withdraw")
                                        ? $"शेअर परतावा ({stx.NumberOfShares})"
                                        : tt.Contains("transfer")
                                            ? $"शेअर हस्तांतरण ({stx.NumberOfShares})"
                                            : $"शेअर वाटप ({stx.NumberOfShares})";
                                    txs.Add(new RecentTransactionDto
                                    {
                                        Date = stx.TransactionDate.ToString("yyyy-MM-dd HH:mm"),
                                        Module = "भाग भांडवल (Shares)",
                                        ModuleKey = "shares",
                                        TransactionType = label,
                                        IsCredit = isCr,
                                        Amount = stx.Amount,
                                        Branch = branchName,
                                        VoucherNo = stx.VoucherNo ?? "-",
                                        AccountNo = accNoMap.TryGetValue(stx.ShareAccountId, out var an) ? an : null
                                    });
                                }
                            }
                        }
                        else
                        {
                            var latestShTx = await db.ShareTransactions
                                .AsNoTracking()
                                .Where(st => shIds.Contains(st.ShareAccountId))
                                .OrderByDescending(st => st.TransactionDate)
                                .Select(st => (DateTime?)st.TransactionDate)
                                .FirstOrDefaultAsync(cancellationToken);
                            if (latestShTx.HasValue)
                            {
                                lastDate = latestShTx.Value.ToString("yyyy-MM-dd");
                            }
                        }
                    }

                    return (ShareCapital: cap, ShareCount: shCount, DividendPayable: divPayable, Rows: rows, Txs: txs, LastTxDate: lastDate);
                });

                var guarantorTask = RunScopedAsync(async db =>
                {
                    if (!targetCustId.HasValue) return new List<Member360GuarantorLoanDto>();
                    int gCustId = targetCustId.Value;

                    // Query Guarantor1 and Guarantor2 via dedicated index seeks (avoids OR full-table scan on LoanAccounts!)
                    var g1Loans = await db.LoanAccounts
                        .AsNoTracking()
                        .Where(l => l.Guarantor1CustomerID == gCustId && l.Status == "Active")
                        .Select(l => new
                        {
                            l.LoanAccountID,
                            l.LoanAccountNo,
                            l.LegacyAccountNumber,
                            l.CustomerID,
                            BorrowerFirst = l.Customer != null ? l.Customer.FirstName : (l.Member != null && l.Member.Customer != null ? l.Member.Customer.FirstName : ""),
                            BorrowerMiddle = l.Customer != null ? l.Customer.MiddleName : (l.Member != null && l.Member.Customer != null ? l.Member.Customer.MiddleName : ""),
                            BorrowerLast = l.Customer != null ? l.Customer.LastName : (l.Member != null && l.Member.Customer != null ? l.Member.Customer.LastName : ""),
                            BorrowerMobile = l.Customer != null ? l.Customer.MobileNo : (l.Member != null && l.Member.Customer != null ? l.Member.Customer.MobileNo : ""),
                            LoanType = l.LoanRate != null ? l.LoanRate.ShortName : "कर्ज",
                            l.PrincipalBalance,
                            l.InterestBalance,
                            l.OverdueInterestBalance,
                            l.Status,
                            l.InitialNpaClassification,
                            l.MaturityDate,
                            l.Guarantor1CustomerID
                        })
                        .ToListAsync(cancellationToken);

                    var g2Loans = await db.LoanAccounts
                        .AsNoTracking()
                        .Where(l => l.Guarantor2CustomerID == gCustId && l.Status == "Active" && l.Guarantor1CustomerID != gCustId)
                        .Select(l => new
                        {
                            l.LoanAccountID,
                            l.LoanAccountNo,
                            l.LegacyAccountNumber,
                            l.CustomerID,
                            BorrowerFirst = l.Customer != null ? l.Customer.FirstName : (l.Member != null && l.Member.Customer != null ? l.Member.Customer.FirstName : ""),
                            BorrowerMiddle = l.Customer != null ? l.Customer.MiddleName : (l.Member != null && l.Member.Customer != null ? l.Member.Customer.MiddleName : ""),
                            BorrowerLast = l.Customer != null ? l.Customer.LastName : (l.Member != null && l.Member.Customer != null ? l.Member.Customer.LastName : ""),
                            BorrowerMobile = l.Customer != null ? l.Customer.MobileNo : (l.Member != null && l.Member.Customer != null ? l.Member.Customer.MobileNo : ""),
                            LoanType = l.LoanRate != null ? l.LoanRate.ShortName : "कर्ज",
                            l.PrincipalBalance,
                            l.InterestBalance,
                            l.OverdueInterestBalance,
                            l.Status,
                            l.InitialNpaClassification,
                            l.MaturityDate,
                            l.Guarantor1CustomerID
                        })
                        .ToListAsync(cancellationToken);

                    var gLoans = g1Loans.Concat(g2Loans).ToList();

                    return gLoans.Select(g =>
                    {
                        string bName = string.Join(" ", new[] { g.BorrowerFirst, g.BorrowerMiddle, g.BorrowerLast }.Where(x => !string.IsNullOrWhiteSpace(x))).Trim();
                        decimal outAmt = g.PrincipalBalance + g.InterestBalance + g.OverdueInterestBalance;
                        bool isOver = g.OverdueInterestBalance > 0m ||
                                      (!string.IsNullOrWhiteSpace(g.InitialNpaClassification) && !string.Equals(g.InitialNpaClassification, "Standard", StringComparison.OrdinalIgnoreCase)) ||
                                      (g.MaturityDate.HasValue && g.MaturityDate.Value.Date < targetAsOfDate && g.PrincipalBalance > 0m);
                        return new Member360GuarantorLoanDto
                        {
                            LoanAccountId = g.LoanAccountID,
                            LoanAccountNo = g.LoanAccountNo ?? $"LN #{g.LoanAccountID}",
                            LegacyAccountNo = g.LegacyAccountNumber,
                            BorrowerCustomerId = g.CustomerID,
                            BorrowerName = string.IsNullOrWhiteSpace(bName) ? "कर्जदार" : bName,
                            BorrowerMobile = g.BorrowerMobile,
                            LoanType = g.LoanType,
                            OutstandingAmount = outAmt,
                            OverdueAmount = g.OverdueInterestBalance,
                            Status = g.Status ?? "Active",
                            NpaClass = g.InitialNpaClassification,
                            IsOverdue = isOver,
                            GuarantorRole = g.Guarantor1CustomerID == gCustId ? "जामीनदार १" : "जामीनदार २"
                        };
                    }).OrderByDescending(x => x.IsOverdue).ThenByDescending(x => x.OutstandingAmount).ToList();
                });

                var lockerTask = RunScopedAsync(async db =>
                {
                    if (!targetCustId.HasValue && !targetMemId.HasValue) return new List<Member360LockerDto>();

                    var results = new List<Member360LockerDto>();
                    var seenAllotments = new HashSet<int>();

                    if (targetCustId.HasValue)
                    {
                        var byCust = await db.LockerAllotments
                            .AsNoTracking()
                            .Where(a => a.CustomerID == targetCustId.Value && a.Status == "Active")
                            .Select(a => new
                            {
                                a.AllotmentID,
                                a.LockerAccountNo,
                                LockerNo = a.Locker != null ? a.Locker.LockerNo : null,
                                a.ExpiryDate,
                                a.AnnualRent,
                                a.Status
                            })
                            .ToListAsync(cancellationToken);

                        foreach (var a in byCust)
                        {
                            if (seenAllotments.Add(a.AllotmentID))
                            {
                                results.Add(new Member360LockerDto
                                {
                                    AllotmentId = a.AllotmentID,
                                    LockerAccountNo = a.LockerAccountNo ?? "",
                                    LockerNo = a.LockerNo,
                                    ExpiryDate = a.ExpiryDate.ToString("yyyy-MM-dd"),
                                    AnnualRent = a.AnnualRent,
                                    Status = a.Status ?? "Active",
                                    IsRentDue = a.ExpiryDate.Date <= targetAsOfDate.AddDays(30)
                                });
                            }
                        }
                    }

                    if (targetMemId.HasValue)
                    {
                        var byMem = await db.LockerAllotments
                            .AsNoTracking()
                            .Where(a => a.MemberID == targetMemId.Value && a.Status == "Active")
                            .Select(a => new
                            {
                                a.AllotmentID,
                                a.LockerAccountNo,
                                LockerNo = a.Locker != null ? a.Locker.LockerNo : null,
                                a.ExpiryDate,
                                a.AnnualRent,
                                a.Status
                            })
                            .ToListAsync(cancellationToken);

                        foreach (var a in byMem)
                        {
                            if (seenAllotments.Add(a.AllotmentID))
                            {
                                results.Add(new Member360LockerDto
                                {
                                    AllotmentId = a.AllotmentID,
                                    LockerAccountNo = a.LockerAccountNo ?? "",
                                    LockerNo = a.LockerNo,
                                    ExpiryDate = a.ExpiryDate.ToString("yyyy-MM-dd"),
                                    AnnualRent = a.AnnualRent,
                                    Status = a.Status ?? "Active",
                                    IsRentDue = a.ExpiryDate.Date <= targetAsOfDate.AddDays(30)
                                });
                            }
                        }
                    }

                    return results;
                });

                var bankDetailsTask = RunScopedAsync(async db =>
                {
                    if (!targetCustId.HasValue && string.IsNullOrWhiteSpace(targetCifNo)) return (HasBank: false, Summary: (string?)null);
                    string trimmedCif = targetCifNo?.Trim() ?? string.Empty;

                    if (targetCustId.HasValue)
                    {
                        var byCust = await db.EmployeeBankDetails
                            .AsNoTracking()
                            .Where(e => e.CustomerID == targetCustId.Value)
                            .Select(e => new { e.BankName, e.AccountNumber, e.IFSCCode })
                            .FirstOrDefaultAsync(cancellationToken);
                        if (byCust != null && (!string.IsNullOrWhiteSpace(byCust.BankName) || !string.IsNullOrWhiteSpace(byCust.AccountNumber)))
                        {
                            bool complete = !string.IsNullOrWhiteSpace(byCust.BankName) && !string.IsNullOrWhiteSpace(byCust.AccountNumber);
                            string summary = $"{byCust.BankName}{(string.IsNullOrWhiteSpace(byCust.AccountNumber) ? "" : $" • {byCust.AccountNumber}")}".Trim();
                            return (HasBank: complete, Summary: (string?)summary);
                        }
                    }

                    if (!string.IsNullOrEmpty(trimmedCif))
                    {
                        var byCif = await db.EmployeeBankDetails
                            .AsNoTracking()
                            .Where(e => !e.CustomerID.HasValue && e.CIFNo == trimmedCif)
                            .Select(e => new { e.BankName, e.AccountNumber, e.IFSCCode })
                            .FirstOrDefaultAsync(cancellationToken);
                        if (byCif != null && (!string.IsNullOrWhiteSpace(byCif.BankName) || !string.IsNullOrWhiteSpace(byCif.AccountNumber)))
                        {
                            bool complete = !string.IsNullOrWhiteSpace(byCif.BankName) && !string.IsNullOrWhiteSpace(byCif.AccountNumber);
                            string summary = $"{byCif.BankName}{(string.IsNullOrWhiteSpace(byCif.AccountNumber) ? "" : $" • {byCif.AccountNumber}")}".Trim();
                            return (HasBank: complete, Summary: (string?)summary);
                        }
                    }

                    return (HasBank: false, Summary: (string?)null);
                });

                if (scopeFactory != null)
                {
                    await Task.WhenAll(savingsTask, loansTask, fdTask, rdTask, pigmyTask, sharesTask, guarantorTask, lockerTask, bankDetailsTask);
                }

                var savingsRes = await savingsTask;
                var loansRes = await loansTask;
                var fdRes = await fdTask;
                var rdRes = await rdTask;
                var pigmyRes = await pigmyTask;
                var sharesRes = await sharesTask;
                var guarantorLoans = await guarantorTask;
                var lockers = await lockerTask;
                var bankRes = await bankDetailsTask;

                var loanAccs = loansRes.Accounts;
                var memberSchedules = loansRes.Schedules;
                var flatLoanCollections = loansRes.FlatCollections;

                var activeLoanAccs = loanAccs.Where(l => l.Status == "Active").ToList();
                var closedLoanCount = loanAccs.Count(l => l.Status != "Active");

                var totalDeposits = savingsRes.ActiveBalance + fdRes.ActiveBalance + rdRes.ActiveBalance + pigmyRes.ActiveBalance;

                // BUG FIX #4: Sum ONLY Active loans into TotalLoansOutstanding (never include residual balances on Closed loans!)
                decimal totalLoansOutstanding = 0m;
                decimal overdueLoanAmount = 0m;
                int npaLoanCount = 0;
                var loanDetailRows = new List<Member360AccountRowDto>();
                var loanAccNoMap = loanAccs.ToDictionary(l => l.LoanAccountID, l => l.LoanAccountNo ?? "");

                foreach (var l in loanAccs)
                {
                    bool isAct = l.Status == "Active";
                    decimal accOutstanding = 0m;
                    bool accOverdue = false;

                    if (isAct)
                    {
                        var schedulesForAccount = memberSchedules.Where(s => s.LoanAccountID == l.LoanAccountID).ToList();
                        if (!schedulesForAccount.Any() && l.LoanRate != null)
                        {
                            try
                            {
                                schedulesForAccount = Services.LoanScheduleGenerator.GenerateSchedules(l, l.LoanRate);
                            }
                            catch (Exception ex)
                            {
                                Console.WriteLine($"Error generating schedules for loan account {l.LoanAccountID}: {ex.Message}");
                            }
                        }
                        decimal calcInt = CalculateOutstandingInterest(l, targetAsOfDate, schedulesForAccount, flatLoanCollections);
                        accOutstanding = l.PrincipalBalance + calcInt + l.OverdueInterestBalance;
                        totalLoansOutstanding += accOutstanding;

                        accOverdue = l.OverdueInterestBalance > 0m ||
                            schedulesForAccount.Any(s =>
                                s.Status != "Paid" &&
                                (!l.IsOpeningBalance || s.DueDate.Date > l.OpeningDate.Date) &&
                                s.DueDate.Date < targetAsOfDate);

                        if (accOverdue)
                        {
                            overdueLoanAmount += l.OverdueInterestBalance > 0m ? l.OverdueInterestBalance : l.InstallmentAmount;
                        }
                        if (!string.IsNullOrWhiteSpace(l.InitialNpaClassification) &&
                            !string.Equals(l.InitialNpaClassification, "Standard", StringComparison.OrdinalIgnoreCase))
                        {
                            npaLoanCount++;
                        }
                    }

                    loanDetailRows.Add(new Member360AccountRowDto
                    {
                        AccountId = l.LoanAccountID,
                        AccountNo = l.LoanAccountNo ?? $"LN #{l.LoanAccountID}",
                        LegacyNo = l.LegacyAccountNumber,
                        SchemeOrType = l.LoanRate?.ShortName ?? "कर्ज",
                        Balance = isAct ? accOutstanding : 0m,
                        SecondaryAmount = l.SanctionedAmount,
                        InterestRate = l.InterestRate,
                        OpeningDate = l.OpeningDate.ToString("yyyy-MM-dd"),
                        MaturityDate = l.MaturityDate?.ToString("yyyy-MM-dd"),
                        Status = l.Status ?? "Active",
                        IsActive = isAct,
                        NpaClass = l.InitialNpaClassification,
                        IsOverdue = accOverdue,
                        OverdueAmount = l.OverdueInterestBalance,
                        ExtraInfo = l.InstallmentAmount > 0m ? $"हप्ता ₹ {l.InstallmentAmount:N0}" : null
                    });
                }
                loanDetailRows = loanDetailRows.OrderByDescending(r => r.IsActive).ThenByDescending(r => r.IsOverdue).ThenByDescending(r => r.Balance).ToList();

                string? lastLoanTxDate = loansRes.LastTxDate;
                var recentTxs = new List<RecentTransactionDto>();

                if (includeTransactions)
                {
                    recentTxs = new List<RecentTransactionDto>(
                        savingsRes.Txs.Count + fdRes.Txs.Count + rdRes.Txs.Count + pigmyRes.Txs.Count + sharesRes.Txs.Count + 40);
                    recentTxs.AddRange(savingsRes.Txs);
                    recentTxs.AddRange(fdRes.Txs);
                    recentTxs.AddRange(rdRes.Txs);
                    recentTxs.AddRange(pigmyRes.Txs);
                    recentTxs.AddRange(sharesRes.Txs);

                    if (loanAccs.Count > 0)
                    {
                        foreach (var col in loansRes.RecentCollections)
                        {
                            recentTxs.Add(new RecentTransactionDto
                            {
                                Date = col.CollectionDate.ToString("yyyy-MM-dd HH:mm"),
                                Module = "कर्ज विभाग (Loan)",
                                ModuleKey = "loans",
                                TransactionType = col.FeeSum > 0 ? "वसुली + फी (Collection)" : "वसुली (Collection)",
                                IsCredit = true,
                                Amount = col.TotalAmountReceived + col.FeeSum,
                                Branch = branchName,
                                VoucherNo = col.ReceiptNo ?? "-",
                                AccountNo = loanAccNoMap.TryGetValue(col.LoanAccountID, out var lan) ? lan : null
                            });
                        }

                        foreach (var disb in loansRes.Disbursements)
                        {
                            recentTxs.Add(new RecentTransactionDto
                            {
                                Date = disb.DisbursementDate.ToString("yyyy-MM-dd HH:mm"),
                                Module = "कर्ज विभाग (Loan)",
                                ModuleKey = "loans",
                                TransactionType = "वितरण (Disbursement)",
                                IsCredit = false,
                                Amount = disb.DisbursementAmount,
                                Branch = branchName,
                                VoucherNo = "-",
                                AccountNo = loanAccNoMap.TryGetValue(disb.LoanAccountID, out var lan) ? lan : null
                            });
                        }
                    }

                    // Sort and take top 30 across ALL 6 modules
                    recentTxs = recentTxs.OrderByDescending(t => t.Date).Take(30).ToList();
                }

                bool anyLoanOverdue = loanDetailRows.Any(r => r.IsActive && r.IsOverdue);
                decimal totalLienLocked = savingsRes.LienBalance + fdRes.LienAmount + pigmyRes.LienAmount;
                decimal guarantorExposure = guarantorLoans.Sum(g => g.OutstandingAmount);

                // Build Smart Alerts Ribbon (KYC, Nominee, Bank, Lien, Upcoming Maturity, Overdue/NPA, Guarantor, Locker)
                string rawAadhaar = customer?.AadhaarNo ?? member?.Customer?.AadhaarNo ?? "";
                string rawPan = customer?.PANNo ?? member?.Customer?.PANNo ?? "";
                string rawNominee = customer?.NomineeName ?? member?.Customer?.NomineeName ?? "";
                string rawPhoto = customer?.PhotoPath ?? member?.Customer?.PhotoPath ?? "";
                string rawSignature = customer?.SignaturePath ?? member?.Customer?.SignaturePath ?? "";
                string rawAadhaarDoc = customer?.AadhaarDocPath ?? member?.Customer?.AadhaarDocPath ?? "";
                string rawPanDoc = customer?.PanDocPath ?? member?.Customer?.PanDocPath ?? "";

                var alerts = new List<Member360AlertDto>();
                if (npaLoanCount > 0)
                    alerts.Add(new Member360AlertDto { Code = "NPA", Severity = "danger", Label = $"🚨 NPA कर्ज खाते ({npaLoanCount})", TargetTab = "loan-collection" });
                else if (anyLoanOverdue)
                    alerts.Add(new Member360AlertDto { Code = "OVERDUE", Severity = "danger", Label = "⚠️ कर्ज हप्ता थकीत आहे", TargetTab = "loan-collection" });

                int guarantorOverdue = guarantorLoans.Count(g => g.IsOverdue);
                if (guarantorLoans.Count > 0)
                    alerts.Add(new Member360AlertDto
                    {
                        Code = "GUARANTOR",
                        Severity = guarantorOverdue > 0 ? "danger" : "warning",
                        Label = guarantorOverdue > 0
                            ? $"🛡️ जामीनदार: {guarantorLoans.Count} कर्जे ({guarantorOverdue} थकीत! • ₹ {guarantorExposure:N0})"
                            : $"🛡️ जामीनदार जबाबदारी: {guarantorLoans.Count} कर्जे (₹ {guarantorExposure:N0})"
                    });

                if (fdRes.LienCount > 0 || pigmyRes.LienCount > 0 || savingsRes.LienBalance > 0m)
                    alerts.Add(new Member360AlertDto { Code = "LIEN", Severity = "warning", Label = $"🔒 ठेव तारण लॉक (Lien): ₹ {totalLienLocked:N0}" });

                if (fdRes.UpcomingMaturityCount > 0)
                    alerts.Add(new Member360AlertDto { Code = "FD_MAT", Severity = "warning", Label = $"⏰ ३० दिवसांत FD मुदतपूर्ती ({fdRes.UpcomingMaturityCount} पावत्या)", TargetTab = "fd-withdrawal" });

                if (rdRes.UpcomingMaturityCount > 0)
                    alerts.Add(new Member360AlertDto { Code = "RD_MAT", Severity = "warning", Label = $"⏰ ३० दिवसांत RD मुदतपूर्ती ({rdRes.UpcomingMaturityCount})", TargetTab = "rd-withdrawal" });

                int dueLockers = lockers.Count(l => l.IsRentDue);
                if (lockers.Count > 0)
                    alerts.Add(new Member360AlertDto
                    {
                        Code = "LOCKER",
                        Severity = dueLockers > 0 ? "warning" : "info",
                        Label = dueLockers > 0 ? $"🔐 लॉकर भाडे देय ({dueLockers})" : $"🔐 सक्रिय लॉकर ({lockers.Count})",
                        TargetTab = "locker-rent-renewal"
                    });

                if (string.IsNullOrWhiteSpace(rawAadhaar))
                    alerts.Add(new Member360AlertDto { Code = "NO_AADHAAR", Severity = "warning", Label = "⚠️ आधार क्र. नाही", TargetTab = "customers" });
                if (string.IsNullOrWhiteSpace(rawPan))
                    alerts.Add(new Member360AlertDto { Code = "NO_PAN", Severity = "info", Label = "PAN नोंद बाकी", TargetTab = "customers" });
                if (string.IsNullOrWhiteSpace(rawNominee))
                    alerts.Add(new Member360AlertDto { Code = "NO_NOMINEE", Severity = "warning", Label = "⚠️ वारसदार (Nominee) नाही", TargetTab = "customers" });
                if (bankRes.HasBank)
                    alerts.Add(new Member360AlertDto { Code = "BANK_OK", Severity = "success", Label = "✅ बँक तपशील पूर्ण", TargetTab = "employee-bank" });
                else
                    alerts.Add(new Member360AlertDto { Code = "NO_BANK", Severity = "info", Label = "बँक तपशील बाकी", TargetTab = "employee-bank" });

                var dto = new Member360Dto
                {
                    MemberInfo = new MemberInfoDto
                    {
                        CustomerID = targetCustId,
                        MemberID = targetMemId ?? 0,
                        HasValidMemberRecord = targetMemId.HasValue && targetMemId.Value > 0,
                        BranchID = partyBranchId,
                        MemberCode = member?.MemberCode ?? "",
                        LegacyCustomerNo = customer?.LegacyCustomerNo ?? "",
                        CustomerType = customer?.CustomerType ?? "Individual",
                        OldMemberCode = !string.IsNullOrWhiteSpace(customer?.LegacyCustomerNo) ? customer.LegacyCustomerNo : (member?.LegacyMemberNo ?? ""),
                        CIFNo = targetCifNo ?? "",
                        FirstName = customer?.FirstName ?? member?.Customer?.FirstName ?? "",
                        MiddleName = customer?.MiddleName ?? member?.Customer?.MiddleName,
                        LastName = customer?.LastName ?? member?.Customer?.LastName ?? "",
                        NickName = customer?.NickName ?? member?.Customer?.NickName,
                        MobileNo = customer?.MobileNo ?? member?.Customer?.MobileNo ?? "",
                        AadhaarNo = MaskAadhaar(rawAadhaar),
                        HasAadhaar = !string.IsNullOrWhiteSpace(rawAadhaar),
                        PANNo = rawPan,
                        Address = customer?.Address ?? member?.Customer?.Address,
                        Village = customer?.Village ?? member?.Customer?.Village,
                        Taluka = customer?.Taluka ?? member?.Customer?.Taluka,
                        District = customer?.District ?? member?.Customer?.District,
                        NomineeName = rawNominee,
                        NomineeRelation = customer?.NomineeRelation ?? member?.Customer?.NomineeRelation,
                        KYCStatus = customer?.KYCStatus ?? "Verified",
                        HasBankDetails = bankRes.HasBank,
                        BankSummary = bankRes.Summary,
                        BranchName = branchName,
                        JoiningDate = customer?.RegistrationDate ?? member?.JoiningDate ?? DateTime.Today,
                        Status = customer?.Status ?? member?.Status ?? "Active",
                        MembershipType = member != null ? (member.MembershipType ?? "Regular") : "Non-Member",
                        PhotoPath = string.IsNullOrWhiteSpace(rawPhoto) ? null : rawPhoto,
                        SignaturePath = string.IsNullOrWhiteSpace(rawSignature) ? null : rawSignature,
                        AadhaarDocPath = string.IsNullOrWhiteSpace(rawAadhaarDoc) ? null : rawAadhaarDoc,
                        PanDocPath = string.IsNullOrWhiteSpace(rawPanDoc) ? null : rawPanDoc
                    },
                    Balances = new BalanceSummaryDto
                    {
                        TotalDeposits = totalDeposits,
                        TotalLoansOutstanding = totalLoansOutstanding,
                        ShareCapital = sharesRes.ShareCapital,
                        DividendPayable = sharesRes.DividendPayable,
                        LienLockedDeposits = totalLienLocked,
                        GuarantorExposure = guarantorExposure,
                        OverdueLoanAmount = overdueLoanAmount
                    },
                    Portfolio = new PortfolioSummaryDto
                    {
                        Savings = new ProductSummaryDto
                        {
                            Accounts = savingsRes.ActiveCount,
                            ClosedAccounts = savingsRes.ClosedCount,
                            DormantAccounts = savingsRes.DormantCount,
                            Balance = savingsRes.ActiveBalance,
                            StatusColor = savingsRes.ActiveBalance > 500 ? "Green" : (savingsRes.ActiveCount > 0 ? "Red" : "Gray"),
                            LastTxDate = savingsRes.LastTxDate
                        },
                        FixedDeposits = new ProductSummaryDto
                        {
                            Accounts = fdRes.ActiveCount,
                            ClosedAccounts = fdRes.ClosedCount,
                            Balance = fdRes.ActiveBalance,
                            StatusColor = fdRes.HasActive ? "Green" : (fdRes.ActiveCount > 0 ? "Yellow" : "Gray"),
                            LastTxDate = fdRes.LastTxDate,
                            LienAccounts = fdRes.LienCount,
                            UpcomingMaturityCount = fdRes.UpcomingMaturityCount
                        },
                        RecurringDeposits = new ProductSummaryDto
                        {
                            Accounts = rdRes.ActiveCount,
                            ClosedAccounts = rdRes.ClosedCount,
                            Balance = rdRes.ActiveBalance,
                            StatusColor = rdRes.HasActive ? "Green" : (rdRes.ActiveCount > 0 ? "Yellow" : "Gray"),
                            LastTxDate = rdRes.LastTxDate,
                            UpcomingMaturityCount = rdRes.UpcomingMaturityCount
                        },
                        Pigmy = new ProductSummaryDto
                        {
                            Accounts = pigmyRes.ActiveCount,
                            ClosedAccounts = pigmyRes.ClosedCount,
                            Balance = pigmyRes.ActiveBalance,
                            StatusColor = pigmyRes.HasActive ? "Green" : (pigmyRes.ActiveCount > 0 ? "Yellow" : "Gray"),
                            LastTxDate = pigmyRes.LastTxDate,
                            LienAccounts = pigmyRes.LienCount
                        },
                        Loans = new ProductSummaryDto
                        {
                            Accounts = activeLoanAccs.Count,
                            ClosedAccounts = closedLoanCount,
                            Balance = totalLoansOutstanding,
                            StatusColor = anyLoanOverdue || npaLoanCount > 0 ? "Red" : (activeLoanAccs.Count > 0 ? "Green" : "Gray"),
                            LastTxDate = lastLoanTxDate,
                            NpaAccounts = npaLoanCount
                        },
                        Shares = new ProductSummaryDto
                        {
                            Accounts = sharesRes.ShareCapital > 0 ? 1 : 0,
                            Balance = sharesRes.ShareCapital,
                            ShareCount = sharesRes.ShareCount,
                            DividendPayable = sharesRes.DividendPayable,
                            StatusColor = sharesRes.ShareCapital > 0 ? "Green" : "Gray",
                            LastTxDate = sharesRes.LastTxDate,
                            FolioNo = sharesRes.ShareCapital > 0 ? (targetCifNo ?? "") : null
                        }
                    },
                    AccountDetails = new Member360AccountDetailsDto
                    {
                        Savings = savingsRes.Rows,
                        FixedDeposits = fdRes.Rows,
                        RecurringDeposits = rdRes.Rows,
                        Pigmy = pigmyRes.Rows,
                        Loans = loanDetailRows,
                        Shares = sharesRes.Rows
                    },
                    GuarantorLoans = guarantorLoans,
                    Lockers = lockers,
                    SmartAlerts = alerts,
                    RecentTransactions = recentTxs
                };

                // Cache Member 360 result for 45 seconds under both lookup key and canonical customer/member key
                _cache.Set(cacheKey, dto, TimeSpan.FromSeconds(45));
                _cache.Set(canonicalCacheKey, dto, TimeSpan.FromSeconds(45));

                return Ok(dto);
            }
            catch (Exception ex)
            {
                Console.WriteLine($"Error fetching Customer/Member 360 profile for memberId {memberId}/customerId {customerId}: {ex}");
                return StatusCode(500, $"३६०° प्रोफाइल लोडिंग करताना त्रुटी आली: {ex.Message}");
            }
        }

        // GET: api/Reports/OverdueLoans
        [HttpGet("OverdueLoans")]
        public async Task<ActionResult<OverdueLoanReportDto>> GetOverdueLoans([FromQuery] DateTime toDate, [FromQuery] string filterType = "All", [FromQuery] int? loanRateId = null, [FromQuery] int? branchId = null)
        {
            var sanstha = await _context.SansthaDetails.FirstOrDefaultAsync();
            toDate = (User?.Identity?.IsAuthenticated == true ? User.ResolveReportDate(toDate, Request) : null)
                ?? (toDate.Year >= 1900 ? toDate.Date : DateTime.Today);
            DateTime? sessionDate = (User?.Identity?.IsAuthenticated == true && User.GetSessionBusinessDate(Request).HasValue) || toDate.Date < DateTime.Today
                ? toDate.Date
                : null;
            DateTime toDateEnd = DateTime.SpecifyKind(toDate.Date.AddDays(1).AddTicks(-1), DateTimeKind.Unspecified);

            var query = _context.LoanAccounts
                .AsNoTracking()
                .AsSplitQuery()
                .Include(la => la.Customer)
                .Include(la => la.Member).ThenInclude(m => m!.Customer)
                .Include(la => la.LoanRate)
                .Include(la => la.Guarantor1Customer)
                .Include(la => la.Guarantor2Customer)
                .Where(la => (la.LoanDisbursementDate ?? la.OpeningDate) <= toDateEnd);

            if (!sessionDate.HasValue)
            {
                query = query.Where(la => la.Status == "Active");
            }

            if (branchId.HasValue && branchId.Value > 0)
            {
                query = query.Where(la => la.BranchID == branchId.Value);
            }

            if (loanRateId.HasValue && loanRateId.Value > 0)
            {
                query = query.Where(la => la.LoanRateID == loanRateId.Value);
            }

            if (filterType == "Secured")
            {
                query = query.Where(la => la.LoanRate != null && la.LoanRate.SecurityType == "तारणी");
            }
            else if (filterType == "Unsecured")
            {
                query = query.Where(la => la.LoanRate == null || la.LoanRate.SecurityType != "तारणी");
            }

            var loanAccounts = await query.ToListAsync();

            if (sessionDate.HasValue && loanAccounts.Count > 0)
            {
                var snaps = await LoanOpeningQueryHelper.GetLoanSnapshotsAsync(_context, branchId, toDate.Date, useAsOfSnapshot: true);
                var snapMap = snaps.ToDictionary(s => s.LoanAccountID);
                var filtered = new List<LoanAccount>();
                foreach (var la in loanAccounts)
                {
                    if (snapMap.TryGetValue(la.LoanAccountID, out var snap))
                    {
                        la.PrincipalBalance = snap.OpeningPrincipalBalance;
                        la.PurePrincipalBalance = snap.OpeningPurePrincipalBalance;
                        la.CapitalizedInterestAmount = snap.OpeningCapitalizedInterestAmount;
                        la.InterestBalance = snap.OpeningInterestBalance;
                        la.OverdueInterestBalance = snap.OpeningOverdueInterestBalance;
                        la.Status = "Active";
                        filtered.Add(la);
                    }
                }
                loanAccounts = filtered;
            }

            var loanAccountIds = loanAccounts.Select(la => la.LoanAccountID).ToList();
            var schedules = await _context.LoanInstallmentSchedules
                .Where(s => loanAccountIds.Contains(s.LoanAccountID))
                .ToListAsync();

            var recoveryDueByLoan = await _context.OverdueRecoveryLedgers
                .Where(o => loanAccountIds.Contains(o.LoanAccountID) && o.TransactionDate <= toDateEnd)
                .GroupBy(o => o.LoanAccountID)
                .Select(g => new { LoanAccountID = g.Key, NetDue = g.Sum(x => x.DebitAmount - x.CreditAmount) })
                .ToDictionaryAsync(x => x.LoanAccountID, x => Math.Max(0m, x.NetDue));

            var collectionsUpToCutoff = await _context.LoanCollections
                .AsNoTracking()
                .Where(c => loanAccountIds.Contains(c.LoanAccountID) && c.CollectionDate <= toDateEnd &&
                            (c.Voucher == null || (c.Voucher.Status != "Rejected" && c.Voucher.Status != "Cancelled")))
                .ToListAsync();

            var rows = new List<OverdueLoanRowDto>();
            foreach (var la in loanAccounts)
            {
                var overdueSchedulesForAccount = schedules
                    .Where(s => s.LoanAccountID == la.LoanAccountID && s.DueDate <= toDate && s.Status != "Paid")
                    .ToList();

                decimal overduePrincipal = overdueSchedulesForAccount.Sum(s => s.PrincipalAmount);
                if (la.MaturityDate.HasValue && la.MaturityDate.Value <= toDate && la.PrincipalBalance > overduePrincipal)
                {
                    overduePrincipal = la.PrincipalBalance;
                }

                if (overduePrincipal > la.PrincipalBalance)
                {
                    overduePrincipal = la.PrincipalBalance;
                }

                // Show in Thakit Karj Yadi if there is overdue principal, or interest overdue, recovery due, or past maturity
                decimal recoveryExpensesDue = recoveryDueByLoan.TryGetValue(la.LoanAccountID, out var rDue) ? rDue : 0m;
                bool isOverdue = overduePrincipal > 0 || la.OverdueInterestBalance > 0 || recoveryExpensesDue > 0 || (la.MaturityDate.HasValue && la.MaturityDate.Value <= toDate && la.PrincipalBalance > 0);

                if (!isOverdue)
                {
                    continue;
                }

                int overdueCount = overdueSchedulesForAccount.Count;
                DateTime? overdueSince = overdueSchedulesForAccount.Any() 
                    ? overdueSchedulesForAccount.Min(s => s.DueDate) 
                    : (la.MaturityDate.HasValue && la.MaturityDate.Value <= toDate && la.PrincipalBalance > 0 ? la.MaturityDate.Value : (DateTime?)null);

                var gList = new List<string>();
                if (la.Guarantor1Customer != null)
                {
                    var g1Cust = la.Guarantor1Customer;
                    string g1Name = $"{g1Cust.FirstName} {g1Cust.MiddleName} {g1Cust.LastName}".Replace("  ", " ").Trim();
                    string g1Mobile = !string.IsNullOrWhiteSpace(g1Cust.MobileNo) ? $" ({g1Cust.MobileNo})" : "";
                    gList.Add($"१) {g1Name}{g1Mobile}");
                }
                if (la.Guarantor2Customer != null)
                {
                    var g2Cust = la.Guarantor2Customer;
                    string g2Name = $"{g2Cust.FirstName} {g2Cust.MiddleName} {g2Cust.LastName}".Replace("  ", " ").Trim();
                    string g2Mobile = !string.IsNullOrWhiteSpace(g2Cust.MobileNo) ? $" ({g2Cust.MobileNo})" : "";
                    gList.Add($"२) {g2Name}{g2Mobile}");
                }
                string guarantorDetails = string.Join("\n", gList);

                var cust = la.Customer;
                var mem = la.Member;
                string mName = cust != null
                    ? $"{cust.FirstName} {cust.MiddleName} {cust.LastName}".Trim()
                    : (mem?.Customer != null ? $"{mem.Customer.FirstName} {mem.Customer.MiddleName} {mem.Customer.LastName}".Trim() : "");
                string mob = cust?.MobileNo ?? mem?.Customer?.MobileNo ?? "";
                string cif = cust?.CIFNo ?? mem?.Customer?.CIFNo ?? "";
                string mCode = mem?.MemberCode ?? "";

                rows.Add(new OverdueLoanRowDto
                {
                    LoanAccountID = la.LoanAccountID,
                    LoanAccountNo = la.LoanAccountNo ?? "",
                    LoanType = la.LoanRate?.ShortName ?? la.LoanRate?.LoanType ?? "",
                    CustomerID = la.CustomerID,
                    CifNo = cif,
                    MemberID = la.MemberID ?? la.CustomerID ?? 0,
                    MemberCode = mCode,
                    MemberName = mName,
                    MobileNo = mob,
                    LoanDate = la.LoanDisbursementDate ?? la.OpeningDate,
                    SanctionedAmount = la.SanctionedAmount,
                    PrincipalBalance = la.PrincipalBalance,
                    OverduePrincipal = overduePrincipal,
                    CapitalizedRecoveryCharges = la.CapitalizedRecoveryCharges,
                    RecoveryExpensesDue = recoveryExpensesDue,
                    OverdueSinceDate = overdueSince,
                    OverdueInstallmentsCount = overdueCount > 0 ? overdueCount : (la.MaturityDate.HasValue && la.MaturityDate.Value <= toDate ? la.NoOfInstallments : 1),
                    InstallmentAmount = la.InstallmentAmount,
                    OutstandingInterest = CalculateOutstandingInterest(la, toDate, schedules, collectionsUpToCutoff),
                    GuarantorDetails = guarantorDetails,
                    MaturityDate = la.MaturityDate,
                    Remarks = ""
                });
            }

            var report = new OverdueLoanReportDto
            {
                SansthaInfo = sanstha,
                Rows = rows.OrderBy(r => r.LoanType).ThenBy(r => r.LoanAccountNo).ToList()
            };

            return Ok(report);
        }
        [HttpGet("member-ledger-balances")]
        public async Task<ActionResult<MemberLedgerBalanceReportDto>> GetMemberLedgerBalances([FromQuery] int ledgerId, [FromQuery] DateTime asOfDate, [FromQuery] int? branchId = null)
        {
            asOfDate = User.ResolveReportDateOrDefault(asOfDate, Request, asOfDate);
            var sessionCutoffEnd = User.ResolveReportCutoffEnd(asOfDate, Request);

            var sanstha = await _context.SansthaDetails.FirstOrDefaultAsync();
            var ledger = await _context.Ledgers.FindAsync(ledgerId);
            
            if (ledger == null)
            {
                return NotFound("Ledger not found.");
            }

            bool isShareLedger = ledger.AccountType == "Share Capital" || 
                                 ledger.LedgerName.Contains("भाग") || 
                                 ledger.LedgerName.Contains("शेअर्स") ||
                                 ledger.LedgerName.ToLower().Contains("share");

            // Get Opening Balances
            var openingBalances = await _context.MemberOpeningBalances
                .Where(m => m.LedgerID == ledgerId)
                .ToListAsync();

            var asOfEnd = asOfDate.Date.AddDays(1).AddTicks(-1);

            // CustomerID-First: Get APPROVED Voucher Details
            var voucherQuery = _context.VoucherDetails.AsNoTracking()
                .Include(vd => vd.Voucher)
                .Where(vd => vd.LedgerID == ledgerId
                          && (vd.CustomerID != null || vd.MemberID != null)
                          && vd.Voucher != null
                          && (vd.Voucher.Status == "Approved" || string.IsNullOrEmpty(vd.Voucher.Status) || vd.Voucher.Status == "Posted")
                          && vd.Voucher.Status != "Rejected"
                          && vd.Voucher.Status != "Cancelled"
                          && vd.Voucher.VoucherDate <= asOfEnd);

            if (branchId.HasValue && branchId.Value > 0)
            {
                voucherQuery = voucherQuery.Where(vd => vd.Voucher != null && vd.Voucher.BranchID == branchId.Value);
            }

            var voucherDetails = await voucherQuery.ToListAsync();

            var activeShareMemberIds = isShareLedger 
                ? await _context.ShareAccounts.Where(s => (s.TotalShareCount > 0 || s.TotalShareAmount > 0m) && s.OpeningDate <= asOfEnd).Select(s => s.MemberId).ToHashSetAsync()
                : null;
            var activeShareCustomerIds = isShareLedger
                ? await _context.ShareAccounts.Where(s => (s.TotalShareCount > 0 || s.TotalShareAmount > 0m) && s.CustomerID > 0 && s.OpeningDate <= asOfEnd).Select(s => s.CustomerID).ToHashSetAsync()
                : null;

            var referencedMemberIds = openingBalances.Select(ob => ob.MemberID)
                .Union(voucherDetails.Where(vd => vd.MemberID.HasValue).Select(vd => vd.MemberID!.Value))
                .Distinct()
                .ToHashSet();

            var referencedCustomerIds = openingBalances.Where(ob => ob.CustomerID.HasValue).Select(ob => ob.CustomerID!.Value)
                .Union(voucherDetails.Where(vd => vd.CustomerID.HasValue).Select(vd => vd.CustomerID!.Value))
                .Distinct()
                .ToHashSet();

            var membersQuery = _context.Members.Include(m => m.Customer)
                .Where(m => referencedMemberIds.Contains(m.MemberID) || (m.CustomerID.HasValue && referencedCustomerIds.Contains(m.CustomerID.Value)));
            if (branchId.HasValue && branchId.Value > 0)
            {
                membersQuery = membersQuery.Where(m => m.BranchID == branchId.Value);
            }
            if (sessionCutoffEnd.HasValue)
            {
                membersQuery = membersQuery.Where(m => m.JoiningDate <= sessionCutoffEnd.Value);
            }
            var members = await membersQuery.ToListAsync();
            var memberCustomerIds = members.Where(m => m.CustomerID.HasValue).Select(m => m.CustomerID!.Value).ToHashSet();

            var rows = new List<MemberLedgerBalanceDto>();

            foreach (var member in members)
            {
                int? custId = member.CustomerID;
                int memId = member.MemberID;

                var matchingObs = openingBalances.Where(ob =>
                    custId.HasValue
                        ? (ob.CustomerID.HasValue ? ob.CustomerID.Value == custId.Value : ob.MemberID == memId)
                        : (!ob.CustomerID.HasValue && ob.MemberID == memId)).ToList();

                var matchingVds = voucherDetails.Where(vd =>
                    custId.HasValue
                        ? (vd.CustomerID.HasValue ? vd.CustomerID.Value == custId.Value : vd.MemberID == memId)
                        : (!vd.CustomerID.HasValue && vd.MemberID == memId)).ToList();

                if (isShareLedger)
                {
                    bool hasActiveShares = (activeShareMemberIds != null && activeShareMemberIds.Contains(memId)) ||
                                           (custId.HasValue && activeShareCustomerIds != null && activeShareCustomerIds.Contains(custId.Value));
                    if (!hasActiveShares && matchingVds.Count == 0) continue;
                }

                decimal obDr = matchingObs.Where(ob => ob.BalanceType == "Dr").Sum(ob => ob.Amount);
                decimal obCr = matchingObs.Where(ob => ob.BalanceType == "Cr").Sum(ob => ob.Amount);

                decimal vDr = matchingVds.Where(vd => vd.DrCr == "Dr").Sum(vd => vd.Amount);
                decimal vCr = matchingVds.Where(vd => vd.DrCr == "Cr").Sum(vd => vd.Amount);

                decimal netBalance = (obCr + vCr) - (obDr + vDr);
                if (netBalance == 0) continue;

                rows.Add(new MemberLedgerBalanceDto
                {
                    MemberID = member.MemberID,
                    CustomerID = custId,
                    MemberNo = member.MemberCode ?? "",
                    LegacyMemberNo = member.LegacyMemberNo ?? "",
                    MemberName = member.Customer != null ? string.Join(" ", new[] { member.Customer.FirstName, member.Customer.MiddleName, member.Customer.LastName }.Where(s => !string.IsNullOrWhiteSpace(s))).Trim() : "",
                    Balance = Math.Abs(netBalance),
                    BalanceType = netBalance > 0 ? "Cr" : "Dr"
                });
            }

            // Also include non-member Customers (CustomerID-First)
            var nonMemberCustIds = referencedCustomerIds.Where(cid => !memberCustomerIds.Contains(cid)).ToList();
            if (nonMemberCustIds.Count > 0)
            {
                var nonMemberCustQuery = _context.Customers.AsNoTracking().Where(c => nonMemberCustIds.Contains(c.CustomerID));
                if (branchId.HasValue && branchId.Value > 0)
                {
                    nonMemberCustQuery = nonMemberCustQuery.Where(c => c.BranchID == branchId.Value);
                }
                if (sessionCutoffEnd.HasValue)
                {
                    nonMemberCustQuery = nonMemberCustQuery.Where(c => c.RegistrationDate <= sessionCutoffEnd.Value);
                }
                var nonMemberCusts = await nonMemberCustQuery.ToListAsync();

                foreach (var cust in nonMemberCusts)
                {
                    var matchingObs = openingBalances.Where(ob => ob.CustomerID == cust.CustomerID).ToList();
                    var matchingVds = voucherDetails.Where(vd => vd.CustomerID == cust.CustomerID).ToList();

                    decimal obDr = matchingObs.Where(ob => ob.BalanceType == "Dr").Sum(ob => ob.Amount);
                    decimal obCr = matchingObs.Where(ob => ob.BalanceType == "Cr").Sum(ob => ob.Amount);
                    decimal vDr = matchingVds.Where(vd => vd.DrCr == "Dr").Sum(vd => vd.Amount);
                    decimal vCr = matchingVds.Where(vd => vd.DrCr == "Cr").Sum(vd => vd.Amount);

                    decimal netBalance = (obCr + vCr) - (obDr + vDr);
                    if (netBalance == 0) continue;

                    rows.Add(new MemberLedgerBalanceDto
                    {
                        MemberID = cust.CustomerID,
                        CustomerID = cust.CustomerID,
                        MemberNo = cust.CIFNo ?? $"CUST-{cust.CustomerID}",
                        MemberName = string.Join(" ", new[] { cust.FirstName, cust.MiddleName, cust.LastName }.Where(s => !string.IsNullOrWhiteSpace(s))).Trim(),
                        Balance = Math.Abs(netBalance),
                        BalanceType = netBalance > 0 ? "Cr" : "Dr"
                    });
                }
            }

            var report = new MemberLedgerBalanceReportDto
            {
                SansthaInfo = sanstha,
                LedgerName = ledger.LedgerName,
                AsOfDate = asOfDate,
                Rows = rows.OrderBy(r => r.MemberNo).ToList()
            };

            return Ok(report);
        }

        [HttpGet("member-ledger-statement")]
        public async Task<IActionResult> GetMemberLedgerStatement([FromQuery] int memberId, [FromQuery] int ledgerId, [FromQuery] DateTime fromDate, [FromQuery] DateTime toDate, [FromQuery] int? customerId = null)
        {
            toDate = User.ResolveReportDateOrDefault(toDate, Request, toDate);

            var sanstha = await _context.SansthaDetails.FirstOrDefaultAsync();
            Member? member = null;
            Customer? customer = null;

            if (customerId.HasValue && customerId.Value > 0)
            {
                customer = await _context.Customers.FirstOrDefaultAsync(c => c.CustomerID == customerId.Value);
                member = await _context.Members.Include(m => m.Customer).FirstOrDefaultAsync(m => m.CustomerID == customerId.Value);
            }
            else
            {
                member = await _context.Members.Include(m => m.Customer).FirstOrDefaultAsync(m => m.MemberID == memberId);
                if (member != null)
                {
                    customer = member.Customer;
                }
                else
                {
                    customer = await _context.Customers.FirstOrDefaultAsync(c => c.CustomerID == memberId);
                    if (customer != null)
                    {
                        member = await _context.Members.Include(m => m.Customer).FirstOrDefaultAsync(m => m.CustomerID == customer.CustomerID);
                    }
                }
            }

            if (member == null && customer == null) return NotFound("Customer/Member not found.");

            var ledger = await _context.Ledgers.FindAsync(ledgerId);
            if (ledger == null) return NotFound("Ledger not found.");

            int? resolvedCustomerId = customer?.CustomerID ?? member?.CustomerID;
            int? resolvedMemberId = member?.MemberID;

            // 1. Opening Balance up to fromDate (CustomerID-First)
            var allLedgerOpBals = await _context.MemberOpeningBalances
                .Where(m => m.LedgerID == ledgerId && ((resolvedCustomerId.HasValue && m.CustomerID == resolvedCustomerId.Value) || (resolvedMemberId.HasValue && m.MemberID == resolvedMemberId.Value)))
                .ToListAsync();

            var memberOpBals = allLedgerOpBals.Where(ob =>
                resolvedCustomerId.HasValue
                    ? (ob.CustomerID.HasValue ? ob.CustomerID.Value == resolvedCustomerId.Value : (resolvedMemberId.HasValue && ob.MemberID == resolvedMemberId.Value))
                    : (!ob.CustomerID.HasValue && resolvedMemberId.HasValue && ob.MemberID == resolvedMemberId.Value)).ToList();

            decimal obDr = memberOpBals.Where(ob => ob.BalanceType == "Dr").Sum(ob => ob.Amount);
            decimal obCr = memberOpBals.Where(ob => ob.BalanceType == "Cr").Sum(ob => ob.Amount);

            var fromStart = fromDate.Date;
            var toEnd = toDate.Date.AddDays(1).AddTicks(-1);

            var prevVouchersRaw = await _context.VoucherDetails.AsNoTracking()
                .Include(vd => vd.Voucher)
                .Where(vd => vd.LedgerID == ledgerId
                          && ((resolvedCustomerId.HasValue && vd.CustomerID == resolvedCustomerId.Value) || (vd.CustomerID == null && resolvedMemberId.HasValue && vd.MemberID == resolvedMemberId.Value))
                          && vd.Voucher != null
                          && (vd.Voucher.Status == "Approved" || string.IsNullOrEmpty(vd.Voucher.Status) || vd.Voucher.Status == "Posted")
                          && vd.Voucher.Status != "Rejected"
                          && vd.Voucher.Status != "Cancelled"
                          && vd.Voucher.VoucherDate < fromStart)
                .ToListAsync();

            obDr += prevVouchersRaw.Where(vd => vd.DrCr == "Dr").Sum(vd => vd.Amount);
            obCr += prevVouchersRaw.Where(vd => vd.DrCr == "Cr").Sum(vd => vd.Amount);

            // Resolve effective Share Face Value for this member/scheme (never hardcode ₹100)
            int? memberShareAccId = null;
            if (resolvedMemberId.HasValue && resolvedMemberId.Value > 0)
            {
                memberShareAccId = await _context.ShareAccounts.AsNoTracking()
                    .Where(s => s.MemberId == resolvedMemberId.Value)
                    .Select(s => (int?)s.ShareAccountId)
                    .FirstOrDefaultAsync();
            }
            else if (resolvedCustomerId.HasValue && resolvedCustomerId.Value > 0)
            {
                memberShareAccId = await _context.ShareAccounts.AsNoTracking()
                    .Where(s => s.CustomerID == resolvedCustomerId.Value)
                    .Select(s => (int?)s.ShareAccountId)
                    .FirstOrDefaultAsync();
            }
            decimal effectiveShareFaceVal = await Helpers.ShareLedgerHelper.GetEffectiveShareFaceValueAsync(
                _context, memberType: member?.MembershipType, shareAccountId: memberShareAccId);
            if (effectiveShareFaceVal <= 0m) effectiveShareFaceVal = 100m;

            decimal runningBalance = obCr - obDr; // Positive means Cr balance, negative means Dr balance
            decimal openingNetBalance = obCr - obDr;
            int openingShares = (int)Math.Round(Math.Abs(openingNetBalance) / effectiveShareFaceVal, 0, MidpointRounding.AwayFromZero);

            // 2. Current period APPROVED transactions (CustomerID-First)
            var currVouchers = await _context.VoucherDetails.AsNoTracking()
                .Include(vd => vd.Voucher)
                .Where(vd => vd.LedgerID == ledgerId
                          && ((resolvedCustomerId.HasValue && vd.CustomerID == resolvedCustomerId.Value) || (vd.CustomerID == null && resolvedMemberId.HasValue && vd.MemberID == resolvedMemberId.Value))
                          && vd.Voucher != null
                          && (vd.Voucher.Status == "Approved" || string.IsNullOrEmpty(vd.Voucher.Status) || vd.Voucher.Status == "Posted")
                          && vd.Voucher.Status != "Rejected"
                          && vd.Voucher.Status != "Cancelled"
                          && vd.Voucher.VoucherDate >= fromStart
                          && vd.Voucher.VoucherDate <= toEnd)
                .OrderBy(vd => vd.Voucher!.VoucherDate)
                .ThenBy(vd => vd.VoucherID)
                .ToListAsync();

            var transactions = new List<MemberLedgerTransactionDto>();
            decimal totalDebit = 0;
            decimal totalCredit = 0;
            int totalDrShares = 0;
            int totalCrShares = 0;

            foreach (var vd in currVouchers)
            {
                int sharesQty = (int)Math.Round(vd.Amount / effectiveShareFaceVal, 0, MidpointRounding.AwayFromZero);
                if (vd.DrCr == "Cr") 
                {
                    runningBalance += vd.Amount;
                    totalCredit += vd.Amount;
                    totalCrShares += sharesQty;
                }
                else 
                {
                    runningBalance -= vd.Amount;
                    totalDebit += vd.Amount;
                    totalDrShares += sharesQty;
                }

                int runningSharesCount = (int)Math.Round(Math.Abs(runningBalance) / effectiveShareFaceVal, 0, MidpointRounding.AwayFromZero);

                transactions.Add(new MemberLedgerTransactionDto
                {
                    Date = vd.Voucher?.VoucherDate ?? DateTime.MinValue,
                    VoucherNo = vd.Voucher?.VoucherNo ?? "",
                    Particulars = !string.IsNullOrWhiteSpace(vd.Voucher?.Narration) ? vd.Voucher.Narration : (vd.Voucher?.VoucherType ?? ""),
                    SharesQuantity = sharesQty,
                    Debit = vd.DrCr == "Dr" ? vd.Amount : 0,
                    Credit = vd.DrCr == "Cr" ? vd.Amount : 0,
                    BalanceShares = runningSharesCount,
                    Balance = Math.Abs(runningBalance),
                    BalanceType = runningBalance >= 0 ? "Cr" : "Dr"
                });
            }

            var partyCust = customer ?? member?.Customer;
            var report = new MemberLedgerStatementReportDto
            {
                SansthaInfo = sanstha,
                MemberNo = member?.MemberCode ?? partyCust?.CIFNo ?? "",
                LegacyMemberNo = member?.LegacyMemberNo ?? string.Empty,
                MemberName = partyCust != null ? string.Join(" ", new[] { partyCust.FirstName, partyCust.MiddleName, partyCust.LastName }.Where(s => !string.IsNullOrWhiteSpace(s))).Trim() : "",
                MobileNo = partyCust?.MobileNo ?? string.Empty,
                Village = partyCust?.Village ?? string.Empty,
                Taluka = partyCust?.Taluka ?? string.Empty,
                Address = partyCust?.Address ?? string.Empty,
                AadhaarNo = partyCust?.AadhaarNo ?? string.Empty,
                PANNo = partyCust?.PANNo ?? string.Empty,
                LedgerName = ledger.LedgerName,
                FromDate = fromDate,
                ToDate = toDate,
                OpeningBalance = Math.Abs(openingNetBalance),
                OpeningBalanceType = openingNetBalance >= 0 ? "Cr" : "Dr",
                OpeningShares = openingShares,
                Transactions = transactions,
                TotalDebit = totalDebit,
                TotalCredit = totalCredit,
                TotalDebitShares = totalDrShares,
                TotalCreditShares = totalCrShares,
                ClosingBalance = Math.Abs(runningBalance),
                ClosingBalanceType = runningBalance >= 0 ? "Cr" : "Dr",
                ClosingShares = (int)Math.Round(Math.Abs(runningBalance) / effectiveShareFaceVal, 0, MidpointRounding.AwayFromZero)
            };

            return Ok(report);
        }

        [HttpGet("sabhasad-labhansh-khatavani")]
        public async Task<ActionResult<DividendKhatavaniReportDto>> GetSabhasadLabhanshKhatavani(
            [FromQuery] int? memberId = null,
            [FromQuery] int? customerId = null,
            [FromQuery] int? ledgerId = null,
            [FromQuery] DateTime? fromDate = null,
            [FromQuery] DateTime? toDate = null,
            [FromQuery] int? branchId = null)
        {
            if ((!memberId.HasValue || memberId.Value <= 0) && (!customerId.HasValue || customerId.Value <= 0))
            {
                return BadRequest("कृपया वैध सभासद किंवा खातेदार निवडा.");
            }

            bool isHoRole = User.IsHeadOfficeAdmin() ||
                            User?.IsInRole("Admin") == true ||
                            User?.IsInRole("SuperAdmin") == true ||
                            User?.IsInRole("Super Admin") == true ||
                            User?.IsInRole("HeadOffice") == true ||
                            User?.IsInRole("HO_Manager") == true ||
                            User?.IsInRole("HO Manager") == true;

            int? effectiveBranchId = branchId.HasValue && branchId.Value > 0 ? branchId.Value : null;
            int? userBranchId = null;
            if (!isHoRole)
            {
                int claimBranch = User.GetOperatingBranchId();
                if (claimBranch <= 0)
                {
                    var rawBranch = User?.FindFirst("BranchID")?.Value ?? User?.FindFirst("DefaultBranchID")?.Value;
                    if (int.TryParse(rawBranch, out int parsedBranch) && parsedBranch > 0)
                    {
                        claimBranch = parsedBranch;
                    }
                }
                if (claimBranch > 0)
                {
                    userBranchId = claimBranch;
                    effectiveBranchId = claimBranch;
                }
            }

            // 1. Resolve Customer & Member (CustomerID-First)
            Member? member = null;
            Customer? customer = null;

            if (customerId.HasValue && customerId.Value > 0)
            {
                customer = await _context.Customers.AsNoTracking()
                    .FirstOrDefaultAsync(c => c.CustomerID == customerId.Value);

                var memberQuery = _context.Members.AsNoTracking()
                    .Include(m => m.Customer)
                    .Where(m => m.CustomerID == customerId.Value && !m.IsDeleted);
                if (effectiveBranchId.HasValue)
                {
                    member = await memberQuery.FirstOrDefaultAsync(m => m.BranchID == effectiveBranchId.Value)
                        ?? await memberQuery.FirstOrDefaultAsync();
                }
                else
                {
                    member = await memberQuery.FirstOrDefaultAsync();
                }
            }
            else if (memberId.HasValue && memberId.Value > 0)
            {
                member = await _context.Members.AsNoTracking()
                    .Include(m => m.Customer)
                    .FirstOrDefaultAsync(m => m.MemberID == memberId.Value);
                if (member != null)
                {
                    customer = member.Customer;
                }
                else
                {
                    customer = await _context.Customers.AsNoTracking()
                        .FirstOrDefaultAsync(c => c.CustomerID == memberId.Value);
                    if (customer != null)
                    {
                        member = await _context.Members.AsNoTracking()
                            .Include(m => m.Customer)
                            .FirstOrDefaultAsync(m => m.CustomerID == customer.CustomerID && !m.IsDeleted);
                    }
                }
            }

            if (member == null && customer == null)
            {
                return NotFound("सभासद / खातेदार आढळला नाही.");
            }

            int partyBranchId = member?.BranchID > 0 ? member.BranchID : (customer?.BranchID ?? 0);
            if (!isHoRole && userBranchId.HasValue && partyBranchId > 0 && partyBranchId != userBranchId.Value)
            {
                return Forbid();
            }

            // 2. Resolve Dividend Payable Ledger (Zero Hardcoding)
            Ledger? ledger = null;
            if (ledgerId.HasValue && ledgerId.Value > 0)
            {
                ledger = await _context.Ledgers.AsNoTracking()
                    .FirstOrDefaultAsync(l => l.LedgerID == ledgerId.Value);
            }
            else
            {
                ledger = await ShareLedgerHelper.GetDividendPayableLedgerAsync(_context);
            }

            if (ledger == null)
            {
                return NotFound("लाभांश लेजर आढळले नाही.");
            }

            // 3. Resolve Date Window
            DateTime effectiveFrom;
            DateTime effectiveTo;
            if (fromDate.HasValue)
            {
                effectiveFrom = fromDate.Value.Date;
            }
            else
            {
                var activeFy = await Helpers.FinancialYearResolverHelper.ResolveActiveFinancialYearAsync(_context, null, null, User);
                if (activeFy != null)
                {
                    effectiveFrom = activeFy.StartDate.Date;
                }
                else
                {
                    var today = DateTime.Today;
                    int fyStartYear = today.Month < 4 ? today.Year - 1 : today.Year;
                    effectiveFrom = new DateTime(fyStartYear, 4, 1);
                }
            }

            effectiveTo = User.ResolveReportDateOrDefault(toDate, Request, toDate);
            if (effectiveTo < effectiveFrom)
            {
                return BadRequest("अंतिम तारीख ही सुरुवातीच्या तारखेपेक्षा लहान असू शकत नाही.");
            }

            var fromStart = effectiveFrom.Date;
            var toEnd = effectiveTo.Date.AddDays(1).AddTicks(-1);
            DateTime? sessionCutoffEnd = DateTime.SpecifyKind(toEnd, DateTimeKind.Unspecified);

            int? resolvedCustomerId = customer?.CustomerID ?? member?.CustomerID;
            int? resolvedMemberId = member?.MemberID;

            // 4. Load ShareAccounts & DividendDistributions metadata
            var shareAccounts = await _context.ShareAccounts.AsNoTracking()
                .Include(s => s.Member)
                .Include(s => s.Customer)
                .Where(s =>
                    (!sessionCutoffEnd.HasValue || s.OpeningDate <= sessionCutoffEnd.Value) &&
                    ((resolvedCustomerId.HasValue && s.CustomerID == resolvedCustomerId.Value) ||
                     (resolvedMemberId.HasValue && s.MemberId == resolvedMemberId.Value)))
                .OrderByDescending(s => s.Status == "Active")
                .ThenByDescending(s => s.TotalShareCount)
                .ThenBy(s => s.ShareAccountId)
                .ToListAsync();

            if (effectiveBranchId.HasValue)
            {
                var branchShares = shareAccounts.Where(s =>
                    (s.Member != null && s.Member.BranchID == effectiveBranchId.Value) ||
                    (s.Customer != null && s.Customer.BranchID == effectiveBranchId.Value)).ToList();
                if (branchShares.Count > 0)
                {
                    shareAccounts = branchShares;
                }
            }

            var primaryShareAcc = shareAccounts.FirstOrDefault();
            int totalShareCount = shareAccounts.Sum(s => s.TotalShareCount);
            decimal totalShareCapital = shareAccounts.Sum(s => s.TotalShareAmount);
            decimal fallbackShareDivPayable = shareAccounts.Sum(s => s.DividendPayableBalance);

            var shareAccountIds = shareAccounts.Select(s => s.ShareAccountId).Distinct().ToList();
            var dividendDistByVoucherId = new Dictionary<int, DividendDistribution>();
            if (shareAccountIds.Count > 0)
            {
                var dists = await _context.DividendDistributions.AsNoTracking()
                    .Where(d => shareAccountIds.Contains(d.ShareAccountId) && d.VoucherId.HasValue)
                    .OrderByDescending(d => d.DividendId)
                    .ToListAsync();
                foreach (var d in dists)
                {
                    if (d.VoucherId.HasValue && !dividendDistByVoucherId.ContainsKey(d.VoucherId.Value))
                    {
                        dividendDistByVoucherId[d.VoucherId.Value] = d;
                    }
                }
            }

            // 5. Opening Balance Resolution (CustomerID-First + Zero Double-Count)
            var memberObCandidates = await _context.MemberOpeningBalances.AsNoTracking()
                .Where(m => m.LedgerID == ledger.LedgerID &&
                            ((resolvedCustomerId.HasValue && m.CustomerID == resolvedCustomerId.Value) ||
                             (resolvedMemberId.HasValue && m.MemberID == resolvedMemberId.Value)))
                .ToListAsync();

            var matchedMemberObs = memberObCandidates.Where(ob =>
                resolvedCustomerId.HasValue
                    ? (ob.CustomerID.HasValue ? ob.CustomerID.Value == resolvedCustomerId.Value : (resolvedMemberId.HasValue && ob.MemberID == resolvedMemberId.Value))
                    : (!ob.CustomerID.HasValue && resolvedMemberId.HasValue && ob.MemberID == resolvedMemberId.Value)).ToList();

            decimal baseObDr = 0m;
            decimal baseObCr = 0m;
            string obSource = "None";

            if (matchedMemberObs.Count > 0)
            {
                baseObDr = matchedMemberObs.Where(ob => string.Equals(ob.BalanceType, "Dr", StringComparison.OrdinalIgnoreCase)).Sum(ob => ob.Amount);
                baseObCr = matchedMemberObs.Where(ob => string.Equals(ob.BalanceType, "Cr", StringComparison.OrdinalIgnoreCase)).Sum(ob => ob.Amount);
                obSource = "MemberOpeningBalance";
            }
            else if (resolvedCustomerId.HasValue)
            {
                var matchedCustObs = await _context.CustomerOpeningBalances.AsNoTracking()
                    .Where(c => c.LedgerID == ledger.LedgerID && c.CustomerID == resolvedCustomerId.Value)
                    .ToListAsync();
                if (matchedCustObs.Count > 0)
                {
                    baseObDr = matchedCustObs.Where(ob => string.Equals(ob.BalanceType, "Dr", StringComparison.OrdinalIgnoreCase)).Sum(ob => ob.Amount);
                    baseObCr = matchedCustObs.Where(ob => string.Equals(ob.BalanceType, "Cr", StringComparison.OrdinalIgnoreCase)).Sum(ob => ob.Amount);
                    obSource = "CustomerOpeningBalance";
                }
            }

            if (obSource == "None" && fallbackShareDivPayable > 0m)
            {
                baseObCr = fallbackShareDivPayable;
                obSource = "ShareAccountFallback";
            }

            bool hasBaseOpeningBalance = baseObDr > 0m || baseObCr > 0m;

            // 6. Load Approved / Posted Voucher Details up to toEnd (CustomerID-First + Branch-Scoped)
            var voucherQuery = _context.VoucherDetails.AsNoTracking()
                .Include(vd => vd.Voucher)
                .Where(vd => vd.LedgerID == ledger.LedgerID
                          && ((resolvedCustomerId.HasValue && vd.CustomerID == resolvedCustomerId.Value) ||
                              (vd.CustomerID == null && resolvedMemberId.HasValue && vd.MemberID == resolvedMemberId.Value))
                          && vd.Voucher != null
                          && (vd.Voucher.Status == "Approved" || string.IsNullOrEmpty(vd.Voucher.Status) || vd.Voucher.Status == "Posted")
                          && vd.Voucher.Status != "Rejected"
                          && vd.Voucher.Status != "Cancelled"
                          && vd.Voucher.Status != "Pending"
                          && vd.Voucher.Status != "Unposted"
                          && vd.Voucher.VoucherDate <= toEnd);

            if (effectiveBranchId.HasValue)
            {
                voucherQuery = voucherQuery.Where(vd => vd.Voucher != null && vd.Voucher.BranchID == effectiveBranchId.Value);
            }

            var allApprovedVds = await voucherQuery
                .OrderBy(vd => vd.Voucher!.VoucherDate)
                .ThenBy(vd => vd.VoucherID)
                .ThenBy(vd => vd.VoucherDetailID)
                .ToListAsync();

            static bool IsOpeningMigrationVoucher(Voucher? v)
            {
                if (v == null) return false;
                if (string.Equals(v.VoucherType, "Opening", StringComparison.OrdinalIgnoreCase)) return true;
                string vNo = v.VoucherNo ?? string.Empty;
                if (vNo.Contains("-OP-", StringComparison.OrdinalIgnoreCase) ||
                    vNo.StartsWith("JV-SH-OP-", StringComparison.OrdinalIgnoreCase) ||
                    vNo.StartsWith("JV-DIV-OP-", StringComparison.OrdinalIgnoreCase))
                {
                    return true;
                }
                string narr = v.Narration ?? string.Empty;
                if (narr.Contains("आरंभिक शिल्लक", StringComparison.OrdinalIgnoreCase) ||
                    narr.Contains("Opening Balance Migration", StringComparison.OrdinalIgnoreCase))
                {
                    return true;
                }
                return false;
            }

            var filteredVds = hasBaseOpeningBalance
                ? allApprovedVds.Where(vd => !IsOpeningMigrationVoucher(vd.Voucher)).ToList()
                : allApprovedVds;

            decimal priorDr = filteredVds
                .Where(vd => vd.Voucher!.VoucherDate < fromStart && string.Equals(vd.DrCr, "Dr", StringComparison.OrdinalIgnoreCase))
                .Sum(vd => vd.Amount);
            decimal priorCr = filteredVds
                .Where(vd => vd.Voucher!.VoucherDate < fromStart && string.Equals(vd.DrCr, "Cr", StringComparison.OrdinalIgnoreCase))
                .Sum(vd => vd.Amount);

            decimal openingNet = (baseObCr + priorCr) - (baseObDr + priorDr); // Positive = Cr (Payable), Negative = Dr
            decimal runningNet = openingNet;

            var periodVds = filteredVds
                .Where(vd => vd.Voucher!.VoucherDate >= fromStart && vd.Voucher!.VoucherDate <= toEnd)
                .ToList();

            var periodVoucherIds = periodVds.Select(vd => vd.VoucherID).Distinct().ToList();
            var contraLinesByVoucherId = periodVoucherIds.Count > 0
                ? (await _context.VoucherDetails.AsNoTracking()
                    .Include(d => d.Ledger)
                    .Where(d => periodVoucherIds.Contains(d.VoucherID) && d.LedgerID != ledger.LedgerID)
                    .ToListAsync())
                    .GroupBy(d => d.VoucherID)
                    .ToDictionary(g => g.Key, g => g.ToList())
                : new Dictionary<int, List<VoucherDetail>>();

            var branchMap = await _context.Branches.AsNoTracking()
                .ToDictionaryAsync(b => b.BranchID, b => b.BranchName);

            var transactions = new List<DividendKhatavaniRowDto>();
            decimal totalDebit = 0m;
            decimal totalCredit = 0m;

            foreach (var vd in periodVds)
            {
                var v = vd.Voucher!;
                bool isCredit = string.Equals(vd.DrCr, "Cr", StringComparison.OrdinalIgnoreCase);
                decimal drAmt = isCredit ? 0m : vd.Amount;
                decimal crAmt = isCredit ? vd.Amount : 0m;

                if (isCredit)
                {
                    runningNet += vd.Amount;
                    totalCredit += vd.Amount;
                }
                else
                {
                    runningNet -= vd.Amount;
                    totalDebit += vd.Amount;
                }

                dividendDistByVoucherId.TryGetValue(v.VoucherID, out var distMeta);
                contraLinesByVoucherId.TryGetValue(v.VoucherID, out var contraLines);

                string paymentMode = ResolveDividendVoucherMode(v, contraLines);

                string particulars = !string.IsNullOrWhiteSpace(v.Narration)
                    ? v.Narration
                    : (!string.IsNullOrWhiteSpace(v.VoucherType) ? v.VoucherType : (isCredit ? "लाभांश जमा" : "लाभांश वाटप"));

                transactions.Add(new DividendKhatavaniRowDto
                {
                    VoucherID = v.VoucherID,
                    VoucherDetailID = vd.VoucherDetailID,
                    VoucherDate = v.VoucherDate,
                    VoucherNo = v.VoucherNo ?? string.Empty,
                    VoucherType = v.VoucherType ?? string.Empty,
                    PaymentMode = paymentMode,
                    Particulars = particulars,
                    FinancialYear = distMeta?.FinancialYear,
                    DividendPercentage = distMeta?.DividendPercentage,
                    DebitAmount = drAmt,
                    CreditAmount = crAmt,
                    RunningBalance = Math.Abs(runningNet),
                    BalanceType = runningNet >= 0m ? "Cr" : "Dr",
                    BranchName = branchMap.TryGetValue(v.BranchID, out var bName) ? bName : string.Empty
                });
            }

            var sanstha = await _context.SansthaDetails.AsNoTracking().FirstOrDefaultAsync();
            var partyCust = customer ?? member?.Customer;
            string resolvedBranchName = effectiveBranchId.HasValue && branchMap.TryGetValue(effectiveBranchId.Value, out var selBName)
                ? selBName
                : (effectiveBranchId.HasValue ? $"शाखा #{effectiveBranchId.Value}" : "सर्व शाखा (All Branches)");

            var dto = new DividendKhatavaniReportDto
            {
                SansthaInfo = sanstha,
                BranchID = effectiveBranchId,
                BranchName = resolvedBranchName,
                LedgerID = ledger.LedgerID,
                LedgerName = ledger.LedgerName,
                FromDate = effectiveFrom,
                ToDate = effectiveTo,
                MemberID = resolvedMemberId,
                CustomerID = resolvedCustomerId,
                MemberNo = member?.MemberCode ?? partyCust?.CIFNo ?? string.Empty,
                LegacyMemberNo = member?.LegacyMemberNo ?? string.Empty,
                CIFNo = partyCust?.CIFNo ?? string.Empty,
                MemberName = partyCust != null
                    ? string.Join(" ", new[] { partyCust.FirstName, partyCust.MiddleName, partyCust.LastName }.Where(s => !string.IsNullOrWhiteSpace(s))).Trim()
                    : string.Empty,
                MobileNo = partyCust?.MobileNo ?? string.Empty,
                Village = partyCust?.Village ?? string.Empty,
                Taluka = partyCust?.Taluka ?? string.Empty,
                Address = partyCust?.Address ?? string.Empty,
                ShareAccountNo = primaryShareAcc?.AccountNo ?? string.Empty,
                TotalShareCount = totalShareCount,
                TotalShareCapital = totalShareCapital,
                OpeningBalance = Math.Abs(openingNet),
                OpeningBalanceType = openingNet >= 0m ? "Cr" : "Dr",
                OpeningBalanceSource = obSource,
                TotalDebit = totalDebit,
                TotalCredit = totalCredit,
                ClosingBalance = Math.Abs(runningNet),
                ClosingBalanceType = runningNet >= 0m ? "Cr" : "Dr",
                Transactions = transactions
            };

            return Ok(dto);
        }

        private static string ResolveDividendVoucherMode(Voucher voucher, List<VoucherDetail>? contraLines)
        {
            if (contraLines != null && contraLines.Count > 0)
            {
                if (contraLines.Any(d => d.SavingAccountID.HasValue && d.SavingAccountID.Value > 0))
                    return "बचत वर्ग (Saving)";

                foreach (var cl in contraLines)
                {
                    string accType = cl.Ledger?.AccountType ?? string.Empty;
                    string lName = cl.Ledger?.LedgerName ?? string.Empty;
                    if (string.Equals(accType, "Cash", StringComparison.OrdinalIgnoreCase) ||
                        lName.Contains("रोख", StringComparison.OrdinalIgnoreCase) ||
                        lName.Contains("Cash", StringComparison.OrdinalIgnoreCase))
                        return "रोख (Cash)";
                    if (string.Equals(accType, "Bank", StringComparison.OrdinalIgnoreCase) ||
                        lName.Contains("बँक", StringComparison.OrdinalIgnoreCase) ||
                        lName.Contains("Bank", StringComparison.OrdinalIgnoreCase))
                        return "बँक (Bank)";
                    if (string.Equals(accType, "Saving Deposit", StringComparison.OrdinalIgnoreCase) ||
                        lName.Contains("बचत", StringComparison.OrdinalIgnoreCase) ||
                        lName.Contains("सेव्हिंग", StringComparison.OrdinalIgnoreCase))
                        return "बचत वर्ग (Saving)";
                }
            }

            return voucher.VoucherType switch
            {
                "Payment" => "पेमेंट (Payment)",
                "Receipt" => "पावती (Receipt)",
                "Contra" => "कॉन्ट्रा (Contra)",
                _ => "जर्नल (Journal)"
            };
        }

        [HttpGet("i-namuna")]
        public async Task<ActionResult<INamunaReportDto>> GetINamunaReport([FromQuery] int memberId, [FromQuery] DateTime? asOfDate = null)
        {
            DateTime? sessionCutoffEnd = DateTime.SpecifyKind(UserContextExtensions.ResolveReportUpperBoundToday(asOfDate).AddDays(1).AddTicks(-1), DateTimeKind.Unspecified);
            var sanstha = await _context.SansthaDetails.FirstOrDefaultAsync();
            var member = await _context.Members.Include(m => m.Customer).FirstOrDefaultAsync(m => m.MemberID == memberId);
            if (member == null) return NotFound("Member not found.");

            var shareAccount = await _context.ShareAccounts
                .AsNoTracking()
                .AsSplitQuery()
                .Include(s => s.Transactions)
                .Include(s => s.Certificates)
                .FirstOrDefaultAsync(s => s.MemberId == memberId);

            if (shareAccount != null && sessionCutoffEnd.HasValue && shareAccount.OpeningDate > sessionCutoffEnd.Value)
            {
                shareAccount = null;
            }

            if (shareAccount != null && shareAccount.Transactions != null)
            {
                var shareVoucherIds = shareAccount.Transactions
                    .Where(t => t.VoucherId.HasValue)
                    .Select(t => t.VoucherId!.Value)
                    .Distinct()
                    .ToList();
                var shareVoucherMap = shareVoucherIds.Count > 0
                    ? await _context.Vouchers
                        .AsNoTracking()
                        .Where(v => shareVoucherIds.Contains(v.VoucherID))
                        .ToDictionaryAsync(v => v.VoucherID)
                    : new Dictionary<int, Voucher>();
                foreach (var t in shareAccount.Transactions)
                {
                    if (t.VoucherId.HasValue && shareVoucherMap.TryGetValue(t.VoucherId.Value, out var matchedVoucher))
                    {
                        t.Voucher = matchedVoucher;
                    }
                }
                if (sessionCutoffEnd.HasValue)
                {
                    shareAccount.Transactions = shareAccount.Transactions
                        .Where(t => t.TransactionDate <= sessionCutoffEnd.Value &&
                                    (t.Voucher == null || t.Voucher.VoucherDate <= sessionCutoffEnd.Value))
                        .ToList();
                }
            }
            if (shareAccount != null && shareAccount.Certificates != null && sessionCutoffEnd.HasValue)
            {
                shareAccount.Certificates = shareAccount.Certificates
                    .Where(c => c.IssueDate <= sessionCutoffEnd.Value)
                    .ToList();
            }

            bool isClosedAsOf = member.Status == "Closed" && (!sessionCutoffEnd.HasValue || !(member.UpdatedOn > sessionCutoffEnd.Value));

            var report = new INamunaReportDto
            {
                SansthaInfo = sanstha,
                MemberInfo = new MemberDetailsDto
                {
                    MemberID = member.MemberID,
                    MemberCode = member.MemberCode ?? "",
                    LegacyMemberNo = member.LegacyMemberNo ?? "",
                    CIFNo = member.Customer?.CIFNo ?? "",
                    AccountNo = shareAccount?.AccountNo ?? member.MemberCode ?? "",
                    JoiningDate = member.JoiningDate,
                    EntranceFeeDate = member.JoiningDate,
                    FullName = member.Customer != null ? $"{member.Customer.FirstName} {member.Customer.MiddleName} {member.Customer.LastName}".Trim() : "",
                    Address = member.Customer != null ? $"{member.Customer.Address}, {member.Customer.Village}, {member.Customer.Taluka}, {member.Customer.District}".Trim(new char[] { ',', ' ' }) : "",
                    AgeAtJoining = (member.Customer?.BirthDate.HasValue == true) ? (member.JoiningDate.Year - member.Customer.BirthDate.Value.Year) : 0,
                    NomineeName = member.Customer?.NomineeName ?? "-",
                    NomineeAddress = member.Customer?.NomineeAddress ?? "-",
                    NominationDate = member.JoiningDate,
                    Occupation = member.Customer?.Occupation ?? "-",
                    CessationDate = isClosedAsOf ? member.UpdatedOn : null,
                    CessationReason = "-",
                    Remarks = isClosedAsOf ? "Account Closed" : "-"
                }
            };

                        decimal runningBalance = 0;
            string currentCertificate = "";

            // 1. Fetch Opening Balance from MemberOpeningBalances
            var opBal = await _context.MemberOpeningBalances
                .Include(o => o.Ledger)
                .FirstOrDefaultAsync(o => o.MemberID == memberId && o.Ledger != null && (o.Ledger.LedgerName.Contains("सभासद भाग") || o.Ledger.LedgerName.Contains("Share")));

            if (opBal != null && opBal.Amount > 0)
            {
                bool hasExistingOpBal = shareAccount != null && shareAccount.Transactions != null && 
                                        shareAccount.Transactions.Any(t => t.TransactionType == "OpeningBalance");
                
                if (!hasExistingOpBal)
                {
                    var opBalAmount = opBal.BalanceType == "Cr" ? opBal.Amount : -opBal.Amount;
                    var dto = new INamunaTransactionDto
                    {
                        AllotmentDate = member.JoiningDate,
                        AllotmentCashbookNo = "OP-BAL",
                        Application = "-",
                        TotalAmountReceived = opBalAmount,
                        NumberOfSharesHeld = (int)(opBalAmount / 100),
                        AllotmentCertificateNo = "-",
                        Remarks = "Opening Balance",
                        BalanceAmount = opBalAmount,
                        BalanceCertificateNo = "-"
                    };
                    runningBalance += opBalAmount;
                    report.Transactions.Add(dto);
                }
            }

            if (shareAccount != null && shareAccount.Transactions != null)
            {

                var transactions = shareAccount.Transactions.OrderBy(t => t.TransactionDate).ThenBy(t => t.TransactionId).ToList();

                foreach (var t in transactions)
                {
                    var dto = new INamunaTransactionDto();
                    if (t.TransactionType == "Allotment" || t.TransactionType == "OpeningBalance")
                    {
                        dto.AllotmentDate = t.TransactionDate;
                        dto.AllotmentCashbookNo = t.Voucher?.VoucherNo ?? "-";
                        dto.Application = "-";
                        dto.TotalAmountReceived = t.Amount;
                        dto.NumberOfSharesHeld = t.NumberOfShares;
                        
                        var cert = shareAccount.Certificates?.FirstOrDefault(c => c.IssueDate.Date == t.TransactionDate.Date);
                        if (cert != null) currentCertificate = cert.CertificateNo;
                        
                        dto.AllotmentCertificateNo = currentCertificate;
                        
                        runningBalance += t.Amount;
                    }
                    else if (t.TransactionType == "Refund" || t.TransactionType == "Transfer")
                    {
                        dto.TransferDate = t.TransactionDate;
                        dto.TransferCashbookNo = t.Voucher?.VoucherNo ?? "-";
                        if (t.TransactionType == "Transfer") dto.NumberOfSharesTransferred = t.NumberOfShares;
                        if (t.TransactionType == "Refund") dto.NumberOfSharesReturned = t.NumberOfShares;
                        
                        runningBalance -= t.Amount;
                    }

                    dto.BalanceAmount = runningBalance;
                    dto.BalanceCertificateNo = currentCertificate;
                    dto.Remarks = t.Narration;

                    report.Transactions.Add(dto);
                }
            }

            return Ok(report);
        }

        // GET: api/Reports/i-namuna-register
        [HttpGet("i-namuna-register")]
        public async Task<ActionResult<INamunaRegisterResponseDto>> GetINamunaRegisterReport(
            [FromQuery] int? branchId = null,
            [FromQuery] string? status = null,
            [FromQuery] DateTime? asOfDate = null)
        {
            DateTime? sessionCutoffEnd = DateTime.SpecifyKind(UserContextExtensions.ResolveReportUpperBoundToday(asOfDate).AddDays(1).AddTicks(-1), DateTimeKind.Unspecified);
            var sanstha = await _context.SansthaDetails.FirstOrDefaultAsync();

            var query = _context.Members.Include(m => m.Customer).AsQueryable();
            if (branchId.HasValue && branchId.Value > 0)
            {
                query = query.Where(m => m.BranchID == branchId.Value);
            }
            if (sessionCutoffEnd.HasValue)
            {
                query = query.Where(m => m.JoiningDate <= sessionCutoffEnd.Value);
            }
            if (!string.IsNullOrWhiteSpace(status) && status != "सर्व" && status != "All")
            {
                query = query.Where(m => m.Status == status);
            }

            var membersRaw = await query.ToListAsync();
            var members = membersRaw
                .OrderBy(m => {
                    if (!string.IsNullOrWhiteSpace(m.MemberCode))
                    {
                        var digits = new string(m.MemberCode.Where(char.IsDigit).ToArray());
                        if (int.TryParse(digits, out int num) && num > 0) return num;
                    }
                    return m.MemberID;
                })
                .ThenBy(m => m.MemberID)
                .ToList();
            var memberIds = members.Select(m => m.MemberID).ToList();

            var shareAccounts = await _context.ShareAccounts
                .Include(s => s.Certificates)
                .Where(s => memberIds.Contains(s.MemberId) && (!sessionCutoffEnd.HasValue || s.OpeningDate <= sessionCutoffEnd.Value))
                .ToListAsync();

            var rows = new List<INamunaRegisterRowDto>();
            int sr = 1;

            foreach (var m in members)
            {
                var sh = shareAccounts.FirstOrDefault(s => s.MemberId == m.MemberID);
                var shCerts = (sh?.Certificates ?? Enumerable.Empty<ShareCertificate>())
                    .Where(c => !sessionCutoffEnd.HasValue || c.IssueDate <= sessionCutoffEnd.Value)
                    .ToList();
                var certNos = shCerts.Any()
                    ? string.Join(", ", shCerts.Select(c => c.CertificateNo).Distinct())
                    : "-";
                int effShareCount = sh?.TotalShareCount ?? 0;
                decimal effShareAmount = sh?.TotalShareAmount ?? 0m;
                if (sh != null && sessionCutoffEnd.HasValue && sh.Certificates != null && sh.Certificates.Any())
                {
                    var validAsOf = shCerts.Where(c => c.Status != "Cancelled" && c.Status != "Surrendered").ToList();
                    effShareCount = validAsOf.Sum(c => c.NumberOfShares);
                    effShareAmount = validAsOf.Sum(c => c.NumberOfShares * (c.FaceValue > 0 ? c.FaceValue : 100m));
                }
                string effStatus = (sessionCutoffEnd.HasValue && (m.Status == "Closed" || m.Status == "Mayat") && m.UpdatedOn > sessionCutoffEnd.Value)
                    ? "Active"
                    : m.Status;

                int age = 0;
                if (m.Customer?.BirthDate.HasValue == true)
                {
                    age = m.JoiningDate.Year - m.Customer.BirthDate.Value.Year;
                    if (m.Customer.BirthDate.Value.Date > m.JoiningDate.AddYears(-age)) age--;
                }

                rows.Add(new INamunaRegisterRowDto
                {
                    SrNo = sr++,
                    MemberID = m.MemberID,
                    MemberCode = m.MemberCode ?? m.Customer?.CIFNo ?? "",
                    CIFNo = m.Customer?.CIFNo ?? "",
                    FullName = m.Customer != null ? $"{m.Customer.FirstName} {m.Customer.MiddleName} {m.Customer.LastName}".Trim().Replace("  ", " ") : "",
                    FullNameEng = m.Customer != null ? $"{m.Customer.FirstNameEng} {m.Customer.MiddleNameEng} {m.Customer.LastNameEng}".Trim().Replace("  ", " ") : "",
                    Address = m.Customer != null ? $"{m.Customer.Address}, {m.Customer.Village}, {m.Customer.Taluka}".Trim(new char[] { ',', ' ' }) : "",
                    Occupation = m.Customer?.Occupation ?? "-",
                    JoiningDate = m.JoiningDate,
                    AgeAtJoining = age > 0 ? age : null,
                    TotalShareCount = effShareCount,
                    TotalShareAmount = effShareAmount,
                    CertificateNos = certNos,
                    NomineeName = m.Customer?.NomineeName ?? "-",
                    NomineeRelation = m.Customer?.NomineeRelation ?? "-",
                    NomineeAddress = m.Customer?.NomineeAddress ?? "-",
                    NomineeIsMinor = false,
                    NomineeGuardianName = "-",
                    Status = effStatus,
                    CessationDate = effStatus == "Closed" || effStatus == "Mayat" ? m.UpdatedOn : null,
                    CessationReason = effStatus == "Mayat" ? "मयत (Deceased Claim Settled)" : (effStatus == "Closed" ? "सभासदत्व राजीनामा/रद्द (Closed)" : "-"),
                    Remarks = effStatus != "Active" ? effStatus : "-"
                });
            }

            return Ok(new INamunaRegisterResponseDto
            {
                SansthaInfo = sanstha,
                Rows = rows,
                TotalMembers = rows.Count,
                TotalShares = rows.Sum(r => r.TotalShareCount),
                TotalShareCapital = rows.Sum(r => r.TotalShareAmount)
            });
        }

        // GET: api/Reports/voter-list
        [HttpGet("voter-list")]
        public async Task<ActionResult<VoterListResponseDto>> GetVoterListReport(
            [FromQuery] int? branchId = null,
            [FromQuery] string? membershipType = null,
            [FromQuery] string? status = null,
            [FromQuery] string? eligibility = null,
            [FromQuery] DateTime? asOfDate = null)
        {
            DateTime? sessionCutoffEnd = DateTime.SpecifyKind(UserContextExtensions.ResolveReportUpperBoundToday(asOfDate).AddDays(1).AddTicks(-1), DateTimeKind.Unspecified);
            var sanstha = await _context.SansthaDetails.FirstOrDefaultAsync();

            var query = _context.Members.Include(m => m.Customer).AsQueryable();
            if (branchId.HasValue && branchId.Value > 0)
            {
                query = query.Where(m => m.BranchID == branchId.Value);
            }
            if (sessionCutoffEnd.HasValue)
            {
                query = query.Where(m => m.JoiningDate <= sessionCutoffEnd.Value);
            }
            if (!string.IsNullOrWhiteSpace(status) && status != "सर्व" && status != "All")
            {
                query = query.Where(m => m.Status == status);
            }
            if (!string.IsNullOrWhiteSpace(membershipType) && membershipType != "सर्व" && membershipType != "All")
            {
                query = query.Where(m => m.MembershipType == membershipType);
            }

            var membersRaw = await query.ToListAsync();
            var members = membersRaw
                .OrderBy(m => {
                    if (!string.IsNullOrWhiteSpace(m.MemberCode))
                    {
                        var digits = new string(m.MemberCode.Where(char.IsDigit).ToArray());
                        if (int.TryParse(digits, out int num) && num > 0) return num;
                    }
                    return m.MemberID;
                })
                .ThenBy(m => m.MemberID)
                .ToList();
            var memberIds = members.Select(m => m.MemberID).ToList();

            var shareAccounts = await _context.ShareAccounts
                .Include(s => s.Certificates)
                .Where(s => memberIds.Contains(s.MemberId) && (!sessionCutoffEnd.HasValue || s.OpeningDate <= sessionCutoffEnd.Value))
                .ToListAsync();

            var jointMembers = await _context.JointMembers
                .Where(j => memberIds.Contains(j.PrimaryMemberID))
                .ToListAsync();

            var rows = new List<VoterListRowDto>();
            int sr = 1;

            foreach (var m in members)
            {
                var sh = shareAccounts.FirstOrDefault(s => s.MemberId == m.MemberID);
                var jList = jointMembers.Where(j => j.PrimaryMemberID == m.MemberID).ToList();
                string jointNames = jList.Any()
                    ? string.Join(", ", jList.Select(j => $"{j.FirstName} {j.LastName}".Trim() + (string.IsNullOrWhiteSpace(j.RelationWithPrimary) ? "" : $" ({j.RelationWithPrimary})")))
                    : "-";

                string mType = string.IsNullOrWhiteSpace(m.MembershipType) ? "Regular" : m.MembershipType;
                int shareCount = sh?.TotalShareCount ?? 0;
                decimal shareAmt = sh?.TotalShareAmount ?? 0;
                if (sh != null && sessionCutoffEnd.HasValue && sh.Certificates != null && sh.Certificates.Any())
                {
                    var validAsOf = sh.Certificates
                        .Where(c => c.IssueDate <= sessionCutoffEnd.Value && c.Status != "Cancelled" && c.Status != "Surrendered")
                        .ToList();
                    shareCount = validAsOf.Sum(c => c.NumberOfShares);
                    shareAmt = validAsOf.Sum(c => c.NumberOfShares * (c.FaceValue > 0 ? c.FaceValue : 100m));
                }
                string effMemberStatus = (sessionCutoffEnd.HasValue && m.Status != "Active" && m.UpdatedOn > sessionCutoffEnd.Value)
                    ? "Active"
                    : m.Status;

                bool isEligible = true;
                string? ineligibilityReason = null;

                if (effMemberStatus != "Active")
                {
                    isEligible = false;
                    ineligibilityReason = $"अपात्र (खाते स्थिती: {effMemberStatus})";
                }
                else if (mType == "Nominal")
                {
                    isEligible = false;
                    ineligibilityReason = "अपात्र (कलम २४(१) नाममात्र सभासद - मतदानाचा अधिकार नाही)";
                }
                else if (mType == "Associate")
                {
                    isEligible = false;
                    ineligibilityReason = "अपात्र (कलम २४(२) सह-सभासद - केवळ मुख्य सभासदाच्या संमतीने/अनुपस्थितीत)";
                }
                else if (shareCount <= 0)
                {
                    isEligible = false;
                    ineligibilityReason = "अपात्र (किमान शेअर्स भागभांडवल नाही)";
                }

                if (!string.IsNullOrWhiteSpace(eligibility) && eligibility != "सर्व" && eligibility != "All")
                {
                    if (eligibility == "Eligible" && !isEligible) continue;
                    if (eligibility == "Ineligible" && isEligible) continue;
                }

                rows.Add(new VoterListRowDto
                {
                    SrNo = sr++,
                    MemberID = m.MemberID,
                    MemberCode = m.MemberCode ?? m.Customer?.CIFNo ?? "",
                    CIFNo = m.Customer?.CIFNo ?? "",
                    FullName = m.Customer != null ? $"{m.Customer.FirstName} {m.Customer.MiddleName} {m.Customer.LastName}".Trim().Replace("  ", " ") : "",
                    FullNameEng = m.Customer != null ? $"{m.Customer.FirstNameEng} {m.Customer.MiddleNameEng} {m.Customer.LastNameEng}".Trim().Replace("  ", " ") : "",
                    Address = m.Customer != null ? $"{m.Customer.Address}, {m.Customer.Village}".Trim(new char[] { ',', ' ' }) : "",
                    MobileNo = m.Customer?.MobileNo ?? "-",
                    MembershipType = mType,
                    TotalShareCount = shareCount,
                    TotalShareAmount = shareAmt,
                    JointMemberNames = jointNames,
                    Status = m.Status,
                    IsVotingEligible = isEligible,
                    VotingEligibilityText = isEligible ? "पात्र (Eligible)" : "अपात्र (Ineligible)",
                    IneligibilityReason = ineligibilityReason
                });
            }

            return Ok(new VoterListResponseDto
            {
                SansthaInfo = sanstha,
                Rows = rows,
                TotalMembers = rows.Count,
                TotalEligibleVoters = rows.Count(r => r.IsVotingEligible),
                TotalIneligibleVoters = rows.Count(r => !r.IsVotingEligible),
                TotalShares = rows.Sum(r => r.TotalShareCount),
                TotalShareCapital = rows.Sum(r => r.TotalShareAmount)
            });
        }

        // GET: api/Reports/GuarantorReport
        [HttpGet("GuarantorReport")]
        public async Task<IActionResult> GetGuarantorReport([FromQuery] int? memberId = null, [FromQuery] int? customerId = null, [FromQuery] int? branchId = null, [FromQuery] DateTime? asOfDate = null)
        {
            var sanstha = await _context.SansthaDetails.FirstOrDefaultAsync();
            DateTime? sessionDate = (asOfDate.HasValue && asOfDate.Value.Year >= 1900) ? UserContextExtensions.CapAtRealToday(asOfDate.Value) : null;
            DateTime? sessionCutoffEnd = sessionDate.HasValue
                ? DateTime.SpecifyKind(sessionDate.Value.AddDays(1).AddTicks(-1), DateTimeKind.Unspecified)
                : UserContextExtensions.ResolveRealTodayCutoffEnd();
            DateTime effectiveToday = sessionDate ?? DateTime.Today;

            var accountsQuery = _context.LoanAccounts
                .AsNoTracking()
                .AsSplitQuery()
                .Include(l => l.Customer)
                .Include(l => l.Member).ThenInclude(m => m!.Customer)
                .Include(l => l.Guarantor1Customer)
                .Include(l => l.Guarantor2Customer)
                .Include(l => l.LoanRate)
                .AsQueryable();

            if (sessionCutoffEnd.HasValue)
            {
                var cutoff = sessionCutoffEnd.Value;
                accountsQuery = accountsQuery.Where(l => (l.LoanDisbursementDate ?? l.OpeningDate) <= cutoff);
            }
            else
            {
                accountsQuery = accountsQuery.Where(l => l.Status == "Active");
            }

            if (branchId.HasValue && branchId.Value > 0)
            {
                accountsQuery = accountsQuery.Where(l => l.BranchID == branchId.Value);
            }

            var activeAccounts = await accountsQuery.ToListAsync();

            Dictionary<int, LoanOpeningSnapshotRow>? guarantorSnapMap = null;
            if (sessionDate.HasValue && activeAccounts.Count > 0)
            {
                var snaps = await LoanOpeningQueryHelper.GetLoanSnapshotsAsync(_context, branchId, sessionDate.Value, useAsOfSnapshot: true);
                guarantorSnapMap = snaps.ToDictionary(s => s.LoanAccountID);
                var filteredActive = new List<LoanAccount>();
                foreach (var acc in activeAccounts)
                {
                    if (guarantorSnapMap.TryGetValue(acc.LoanAccountID, out var snap))
                    {
                        acc.PrincipalBalance = snap.OpeningPrincipalBalance;
                        acc.InterestBalance = snap.OpeningInterestBalance;
                        acc.OverdueInterestBalance = snap.OpeningOverdueInterestBalance;
                        acc.Status = "Active";
                        filteredActive.Add(acc);
                    }
                }
                activeAccounts = filteredActive;
            }

            var appsQuery = _context.LoanApplications
                .AsNoTracking()
                .Include(a => a.Customer)
                .Include(a => a.Guarantor1Customer)
                .Include(a => a.Guarantor2Customer)
                .Include(a => a.LoanRate)
                .Where(a => a.SanctionStatus != "Rejected" && a.SanctionStatus != "Cancelled")
                .AsQueryable();

            if (branchId.HasValue && branchId.Value > 0)
            {
                appsQuery = appsQuery.Where(a => a.Customer != null && a.Customer.BranchID == branchId.Value);
            }
            if (sessionCutoffEnd.HasValue)
            {
                var cutoff = sessionCutoffEnd.Value;
                appsQuery = appsQuery.Where(a => a.ApplicationDate <= cutoff);
            }

            var applications = await appsQuery.ToListAsync();

            // Collect all unique guarantor entities (identified by CustomerID)
            var guarantorProfiles = new Dictionary<int, (int? mId, int cId, string name, string code, string cif, string mobile)>();

            async Task RegisterGuarantor(Customer? c, int? cId)
            {
                if (c == null && cId.HasValue && cId.Value > 0)
                {
                    c = await _context.Customers.FindAsync(cId.Value);
                }
                if (c == null) return;

                int resCId = c.CustomerID;
                if (guarantorProfiles.ContainsKey(resCId)) return;

                var mem = await _context.Members.FirstOrDefaultAsync(m => m.CustomerID == resCId);
                int? resMId = mem?.MemberID;

                string name = $"{c.FirstName} {c.MiddleName} {c.LastName}".Trim();
                string code = mem?.MemberCode ?? c.CIFNo ?? "-";
                string cif = c.CIFNo ?? "-";
                string mobile = !string.IsNullOrWhiteSpace(c.MobileNo) ? c.MobileNo : "-";

                guarantorProfiles[resCId] = (resMId, resCId, name, code, cif, mobile);
            }

            foreach (var l in activeAccounts)
            {
                if (l.Guarantor1Customer != null || l.Guarantor1CustomerID.HasValue)
                    await RegisterGuarantor(l.Guarantor1Customer, l.Guarantor1CustomerID);

                if (l.Guarantor2Customer != null || l.Guarantor2CustomerID.HasValue)
                    await RegisterGuarantor(l.Guarantor2Customer, l.Guarantor2CustomerID);
            }

            foreach (var a in applications)
            {
                if (a.Guarantor1Customer != null || a.Guarantor1CustomerID.HasValue)
                    await RegisterGuarantor(a.Guarantor1Customer, a.Guarantor1CustomerID);

                if (a.Guarantor2Customer != null || a.Guarantor2CustomerID.HasValue)
                    await RegisterGuarantor(a.Guarantor2Customer, a.Guarantor2CustomerID);
            }

            var allGuarantorCIds = guarantorProfiles.Keys.ToList();

            // Fetch shares & savings of all guarantors in batch
            var sharesDict = await _context.ShareAccounts
                .Where(s => s.Status == "Active" && allGuarantorCIds.Contains(s.CustomerID))
                .GroupBy(s => s.CustomerID)
                .Select(g => new { CustomerId = g.Key, TotalShares = g.Sum(s => s.TotalShareAmount) })
                .ToDictionaryAsync(x => x.CustomerId, x => x.TotalShares);

            var savingsDict = await _context.SavingAccountMasters
                .Where(s => allGuarantorCIds.Contains(s.CustomerID))
                .GroupBy(s => s.CustomerID)
                .Select(g => new { CustomerId = g.Key, TotalSavings = g.Sum(s => s.CurrentBalance) })
                .ToDictionaryAsync(x => x.CustomerId, x => x.TotalSavings);

            // Fetch own active loans for guarantors
            var ownLoansQuery = _context.LoanAccounts
                .AsNoTracking()
                .Include(l => l.LoanRate)
                .Where(l => l.CustomerID.HasValue && allGuarantorCIds.Contains(l.CustomerID.Value));

            if (sessionCutoffEnd.HasValue)
            {
                var cutoff = sessionCutoffEnd.Value;
                ownLoansQuery = ownLoansQuery.Where(l => (l.LoanDisbursementDate ?? l.OpeningDate) <= cutoff);
            }
            else
            {
                ownLoansQuery = ownLoansQuery.Where(l => l.Status == "Active");
            }

            var ownLoansList = await ownLoansQuery.ToListAsync();
            if (sessionDate.HasValue && ownLoansList.Count > 0)
            {
                var allSnaps = guarantorSnapMap ?? (await LoanOpeningQueryHelper.GetLoanSnapshotsAsync(_context, null, sessionDate.Value, useAsOfSnapshot: true)).ToDictionary(s => s.LoanAccountID);
                var filteredOwn = new List<LoanAccount>();
                foreach (var ol in ownLoansList)
                {
                    if (allSnaps.TryGetValue(ol.LoanAccountID, out var snap))
                    {
                        ol.PrincipalBalance = snap.OpeningPrincipalBalance;
                        ol.InterestBalance = snap.OpeningInterestBalance;
                        ol.OverdueInterestBalance = snap.OpeningOverdueInterestBalance;
                        ol.Status = "Active";
                        filteredOwn.Add(ol);
                    }
                }
                ownLoansList = filteredOwn;
            }

            var ownLoansByCustomer = ownLoansList
                .GroupBy(l => l.CustomerID!.Value)
                .ToDictionary(g => g.Key, g => g.ToList());

            var resultList = new List<object>();

            foreach (var kvp in guarantorProfiles)
            {
                var (gMId, gCId, gName, gCode, gCif, gMobile) = kvp.Value;

                // Filter by memberId or customerId if requested
                if (memberId.HasValue && memberId.Value > 0 && gMId != memberId.Value) continue;
                if (customerId.HasValue && customerId.Value > 0 && gCId != customerId.Value) continue;

                bool MatchesG1(LoanAccount l) => l.Guarantor1CustomerID == gCId;
                bool MatchesG2(LoanAccount l) => l.Guarantor2CustomerID == gCId;
                bool MatchesAppG1(LoanApplication a) => a.Guarantor1CustomerID == gCId;
                bool MatchesAppG2(LoanApplication a) => a.Guarantor2CustomerID == gCId;

                var gActiveLoans = activeAccounts
                    .Where(l => (MatchesG1(l) || MatchesG2(l)) && (l.PrincipalBalance + l.InterestBalance + l.OverdueInterestBalance > 0))
                    .Select(l => new
                    {
                        loanAccountID = l.LoanAccountID,
                        loanAccountNo = l.LoanAccountNo,
                        legacyAccountNumber = l.LegacyAccountNumber,
                        borrowerName = l.Customer != null 
                            ? $"{l.Customer.FirstName} {l.Customer.MiddleName} {l.Customer.LastName}".Trim() 
                            : (l.Member?.Customer != null ? $"{l.Member.Customer.FirstName} {l.Member.Customer.MiddleName} {l.Member.Customer.LastName}".Trim() : ""),
                        borrowerCode = l.Member?.MemberCode ?? l.Customer?.CIFNo ?? "",
                        borrowerCIF = l.Customer?.CIFNo ?? l.Member?.Customer?.CIFNo ?? "",
                        loanType = l.LoanRate?.ShortName ?? l.LoanRate?.LoanType ?? "",
                        disbursementDate = l.LoanDisbursementDate ?? l.OpeningDate,
                        disbursementDateDisplay = (l.LoanDisbursementDate ?? l.OpeningDate).ToString("dd/MM/yyyy"),
                        sanctionedAmount = l.SanctionedAmount,
                        principalBalance = l.PrincipalBalance,
                        interestBalance = l.InterestBalance + l.OverdueInterestBalance,
                        currentBalance = l.PrincipalBalance + l.InterestBalance + l.OverdueInterestBalance,
                        guarantorType = MatchesG1(l) ? "जामीनदार १" : "जामीनदार २",
                        isBorrowerOverdue = l.OverdueInterestBalance > 0 || (l.MaturityDate.HasValue && l.MaturityDate < effectiveToday),
                        status = "Active"
                    }).ToList();

                var gPendingApps = applications
                    .Where(a => (MatchesAppG1(a) || MatchesAppG2(a)) && !activeAccounts.Any(l => l.LoanApplicationID == a.LoanApplicationID))
                    .Select(a => new
                    {
                        loanApplicationID = a.LoanApplicationID,
                        applicationNo = a.ApplicationNo,
                        borrowerName = a.Customer != null 
                            ? $"{a.Customer.FirstName} {a.Customer.MiddleName} {a.Customer.LastName}".Trim() 
                            : "",
                        borrowerCode = a.Customer?.CIFNo ?? "",
                        borrowerCIF = a.Customer?.CIFNo ?? "",
                        loanType = a.LoanRate?.ShortName ?? a.LoanRate?.LoanType ?? "",
                        requestedAmount = (a.SanctionedAmount.HasValue && a.SanctionedAmount.Value > 0) ? a.SanctionedAmount.Value : a.RequestedAmount,
                        guarantorType = MatchesAppG1(a) ? "जामीनदार १" : "जामीनदार २",
                        status = string.Equals(a.SanctionStatus, "Sanctioned", StringComparison.OrdinalIgnoreCase) ? "Sanctioned" : (a.SanctionStatus ?? "Pending")
                    }).ToList();

                if (!memberId.HasValue && !customerId.HasValue && gActiveLoans.Count == 0 && gPendingApps.Count == 0) continue;

                // Guarantor's own financial strength in the Sanstha
                decimal guarantorShares = sharesDict.GetValueOrDefault(gCId, 0m);
                decimal guarantorSavings = savingsDict.GetValueOrDefault(gCId, 0m);

                // Own loans
                var ownLoans = ownLoansByCustomer.GetValueOrDefault(gCId, new List<LoanAccount>());
                int ownLoansCount = ownLoans.Count;
                decimal ownLoansSanctioned = ownLoans.Sum(l => l.SanctionedAmount);
                decimal ownLoansPrincipal = ownLoans.Sum(l => l.PrincipalBalance);
                decimal ownLoansInterest = ownLoans.Sum(l => l.InterestBalance + l.OverdueInterestBalance);
                decimal ownLoansBalance = ownLoansPrincipal + ownLoansInterest;
                bool hasOverdueOwnLoan = ownLoans.Any(l => l.OverdueInterestBalance > 0 || (l.MaturityDate.HasValue && l.MaturityDate < effectiveToday));
                string ownLoanInfo = ownLoansCount > 0 
                    ? $"{ownLoans[0].LoanAccountNo} (₹{ownLoansBalance:N0})"
                    : "-";

                // Audit Status / Compliance Evaluation
                string auditStatus = "नियमित (योग्य)";
                string auditAlertCode = "NORMAL";
                if (gActiveLoans.Count > 2)
                {
                    auditStatus = "२+ जामीन (मर्यादा उल्लंघन)";
                    auditAlertCode = "EXCESS_GUARANTEE";
                }
                else if (hasOverdueOwnLoan)
                {
                    auditStatus = "स्वतः थकीत कर्जदार जामीनदार";
                    auditAlertCode = "DEFAULTER_GUARANTOR";
                }
                else if (ownLoansBalance > 0)
                {
                    auditStatus = "स्वतः कर्जदार (सक्रिय)";
                    auditAlertCode = "OWN_BORROWER";
                }

                resultList.Add(new
                {
                    guarantorMemberID = gMId ?? 0,
                    guarantorCustomerID = gCId,
                    guarantorName = gName,
                    guarantorCode = gCode,
                    cifNo = gCif,
                    mobileNo = string.IsNullOrWhiteSpace(gMobile) || gMobile == "0000000000" ? "-" : gMobile,
                    guarantorShares,
                    guarantorSavings,
                    ownLoansCount,
                    ownLoansSanctioned,
                    ownLoansPrincipal,
                    ownLoansInterest,
                    ownLoansBalance,
                    hasOverdueOwnLoan,
                    ownLoanInfo,
                    auditStatus,
                    auditAlertCode,
                    activeGuaranteedLoansCount = gActiveLoans.Count,
                    pendingGuaranteedAppsCount = gPendingApps.Count,
                    totalGuaranteedSanctionedAmount = gActiveLoans.Sum(l => l.sanctionedAmount) + gPendingApps.Sum(a => a.requestedAmount),
                    totalGuaranteedPrincipalBalance = gActiveLoans.Sum(l => l.principalBalance),
                    totalGuaranteedInterestBalance = gActiveLoans.Sum(l => l.interestBalance),
                    totalGuaranteedCurrentBalance = gActiveLoans.Sum(l => l.currentBalance),
                    activeLoans = gActiveLoans,
                    pendingApplications = gPendingApps
                });
            }

            var today = DateTime.Today;

            return Ok(new
            {
                sansthaInfo = sanstha,
                asOnDate = today.ToString("yyyy-MM-dd"),
                asOnDateDisplay = today.ToString("dd/MM/yyyy"),
                totalGuarantorsCount = resultList.Count,
                guarantors = resultList
            });
        }

        private static string MaskAadhaar(string? aadhaar)
        {
            if (string.IsNullOrWhiteSpace(aadhaar)) return "-";
            var clean = aadhaar.Trim().Replace(" ", "").Replace("-", "");
            if (clean.Length == 12)
            {
                return $"XXXX-XXXX-{clean.Substring(8)}";
            }
            if (clean.Length > 4)
            {
                return new string('X', clean.Length - 4) + clean.Substring(clean.Length - 4);
            }
            return clean;
        }

        [HttpGet("aadhaar-list")]
        public async Task<ActionResult<AadhaarReportResponseDto>> GetAadhaarListReport([FromQuery] int? branchId = null, [FromQuery] DateTime? asOfDate = null)
        {
            DateTime? sessionCutoffEnd = DateTime.SpecifyKind(UserContextExtensions.ResolveReportUpperBoundToday(asOfDate).AddDays(1).AddTicks(-1), DateTimeKind.Unspecified);
            var sanstha = await _context.SansthaDetails.FirstOrDefaultAsync();

            var membersQuery = _context.Members.Include(m => m.Customer).AsQueryable();
            var savingQuery = _context.SavingAccountMasters.AsQueryable();

            if (branchId.HasValue && branchId.Value > 0)
            {
                membersQuery = membersQuery.Where(m => m.BranchID == branchId.Value);
                savingQuery = savingQuery.Where(s => s.BranchID == branchId.Value);
            }
            if (sessionCutoffEnd.HasValue)
            {
                membersQuery = membersQuery.Where(m => m.JoiningDate <= sessionCutoffEnd.Value);
                savingQuery = savingQuery.Where(s => s.OpeningDate <= sessionCutoffEnd.Value);
            }

            var membersRaw = await membersQuery.ToListAsync();
            var members = membersRaw
                .OrderBy(m => {
                    if (!string.IsNullOrWhiteSpace(m.MemberCode))
                    {
                        var digits = new string(m.MemberCode.Where(char.IsDigit).ToArray());
                        if (int.TryParse(digits, out int num) && num > 0) return num;
                    }
                    return m.MemberID;
                })
                .ThenBy(m => m.MemberID)
                .ToList();
            var savingAccounts = await savingQuery.ToListAsync();

            var list = new List<AadhaarReportRowDto>();
            int srNo = 1;
            
            foreach (var m in members)
            {
                var accounts = savingAccounts.Where(a => m.CustomerID.HasValue && a.CustomerID == m.CustomerID.Value).ToList();
                if (accounts.Any())
                {
                    foreach (var a in accounts)
                    {
                        list.Add(new AadhaarReportRowDto
                        {
                            SrNo = srNo++,
                            CifNo = m.MemberCode ?? m.Customer?.CIFNo ?? "",
                            AccountHolderName = m.Customer != null ? $"{m.Customer.FirstName} {m.Customer.MiddleName} {m.Customer.LastName}".Trim().Replace("  ", " ") : "",
                            SavingAccountNo = a.AccountNo,
                            AadhaarNo = MaskAadhaar(m.Customer?.AadhaarNo)
                        });
                    }
                }
                else
                {
                    list.Add(new AadhaarReportRowDto
                    {
                        SrNo = srNo++,
                        CifNo = m.MemberCode ?? m.Customer?.CIFNo ?? "",
                        AccountHolderName = m.Customer != null ? $"{m.Customer.FirstName} {m.Customer.MiddleName} {m.Customer.LastName}".Trim().Replace("  ", " ") : "",
                        SavingAccountNo = "",
                        AadhaarNo = MaskAadhaar(m.Customer?.AadhaarNo)
                    });
                }
            }

            return Ok(new AadhaarReportResponseDto
            {
                SansthaInfo = sanstha,
                Rows = list
            });
        }
        [HttpGet("SavingKhatavani/{accountId}")]
        public async Task<ActionResult<SavingKhatavaniReportDto>> GetSavingKhatavani(int accountId, [FromQuery] DateTime? fromDate, [FromQuery] DateTime? toDate)
        {
            toDate = UserContextExtensions.ResolveReportUpperBoundToday(toDate);
            DateTime? sessionCutoffEnd = DateTime.SpecifyKind(toDate.Value.Date.AddDays(1).AddTicks(-1), DateTimeKind.Unspecified);

            var account = await _context.SavingAccountMasters
                .Include(a => a.Customer)
                    .ThenInclude(c => c!.MemberProfile)
                .Include(a => a.Ledger)
                .Include(a => a.SavingScheme)
                .FirstOrDefaultAsync(a => a.SavingAccountID == accountId);

            if (account == null)
                return NotFound(new { message = "Saving account not found" });

            var sanstha = await _context.SansthaDetails.FirstOrDefaultAsync();

            var txQuery = _context.SavingTransactions
                .Where(t => t.SavingAccountID == accountId);
            if (sessionCutoffEnd.HasValue)
            {
                txQuery = txQuery.Where(t => t.TransactionDate <= sessionCutoffEnd.Value);
            }
            var allTransactions = await txQuery
                .OrderBy(t => t.TransactionDate)
                .ThenBy(t => t.TransactionID)
                .ToListAsync();

            // Check if an Opening Balance transaction is already recorded in the transactions table
            bool hasOpeningTxn = allTransactions.Any(t => 
                !string.IsNullOrEmpty(t.Narration) && 
                (t.Narration.IndexOf("Opening Balance", StringComparison.OrdinalIgnoreCase) >= 0 || 
                 t.Narration.Contains("आरंभीची शिल्लक") || 
                 t.Narration.Contains("सुरुवातीची शिल्लक")));

            // Base running balance before the start of all transactions:
            // If an opening transaction exists in table, base starting balance is 0 to prevent double counting.
            // If no opening transaction exists, base starting balance is account.OpeningBalance.
            decimal runningBalance = hasOpeningTxn ? 0 : account.OpeningBalance;
            var responseTxns = new List<SavingKhatavaniTransactionDto>();

            // 1. Calculate Period Opening Balance (transactions before fromDate)
            if (fromDate.HasValue)
            {
                var beforeFromDate = allTransactions.Where(t => t.TransactionDate.Date < fromDate.Value.Date).ToList();
                foreach (var t in beforeFromDate)
                {
                    if (t.TransactionType == "Deposit" || t.TransactionType == "Interest")
                        runningBalance += t.Amount;
                    else
                        runningBalance -= t.Amount;
                }

                // Add "मागील शिल्लक (Opening Balance)" row only if there were prior transactions or runningBalance > 0
                if (beforeFromDate.Count > 0 || runningBalance > 0)
                {
                    responseTxns.Add(new SavingKhatavaniTransactionDto
                    {
                        Date = fromDate.Value.AddDays(-1),
                        Particulars = "मागील शिल्लक (Opening Balance)",
                        Debit = 0,
                        Credit = 0,
                        Balance = runningBalance
                    });
                }
            }
            else
            {
                // If no fromDate was specified and there's no opening txn in table but account.OpeningBalance > 0
                if (!hasOpeningTxn && account.OpeningBalance > 0)
                {
                    responseTxns.Add(new SavingKhatavaniTransactionDto
                    {
                        Date = account.OpeningDate,
                        Particulars = "सुरुवातीची शिल्लक (Opening Balance)",
                        Debit = 0,
                        Credit = 0,
                        Balance = runningBalance
                    });
                }
            }

            decimal periodOpeningBal = runningBalance;

            // 2. Filter transactions within the selected date range
            var periodTxnsQuery = allTransactions.AsEnumerable();
            if (fromDate.HasValue)
                periodTxnsQuery = periodTxnsQuery.Where(t => t.TransactionDate.Date >= fromDate.Value.Date);
            if (toDate.HasValue)
                periodTxnsQuery = periodTxnsQuery.Where(t => t.TransactionDate.Date <= toDate.Value.Date);

            var periodTxns = periodTxnsQuery.ToList();
            var savingVoucherNos = periodTxns
                .Where(t => !string.IsNullOrWhiteSpace(t.VoucherNo))
                .Select(t => t.VoucherNo!)
                .Distinct()
                .ToList();

            var savingVoucherStatusMap = savingVoucherNos.Count > 0
                ? (await _context.Vouchers.AsNoTracking()
                    .Where(v => v.VoucherNo != null && savingVoucherNos.Contains(v.VoucherNo))
                    .Select(v => new { v.VoucherNo, v.Status })
                    .ToListAsync())
                    .GroupBy(v => v.VoucherNo!)
                    .ToDictionary(g => g.Key, g => string.IsNullOrWhiteSpace(g.First().Status) ? "Approved" : g.First().Status)
                : new Dictionary<string, string>();

            decimal periodTotalDr = 0;
            decimal periodTotalCr = 0;

            foreach (var t in periodTxns)
            {
                decimal dr = 0;
                decimal cr = 0;
                if (t.TransactionType == "Deposit" || t.TransactionType == "Interest")
                {
                    cr = t.Amount;
                    runningBalance += cr;
                    periodTotalCr += cr;
                }
                else
                {
                    dr = t.Amount;
                    runningBalance -= dr;
                    periodTotalDr += dr;
                }

                string typeLabel = t.TransactionType switch {
                    "Deposit" => "जमा (Deposit)",
                    "Withdrawal" => "नावे (Withdrawal)",
                    "Interest" => "व्याज जमा (Interest)",
                    "Charges" => "शुल्क नावे (Charges)",
                    _ => t.TransactionType
                };

                string particulars = typeLabel;
                if (!string.IsNullOrEmpty(t.PaymentMode) && t.PaymentMode != "Cash")
                    particulars += $" [{t.PaymentMode}]";
                if (!string.IsNullOrEmpty(t.VoucherNo))
                    particulars += $" (व्हा. {t.VoucherNo})";
                if (!string.IsNullOrEmpty(t.Narration))
                    particulars += $" - {t.Narration}";

                bool isOrphanEntry = string.IsNullOrWhiteSpace(t.VoucherNo) &&
                    !(!string.IsNullOrWhiteSpace(t.Narration) &&
                      (t.Narration.IndexOf("Opening Balance", StringComparison.OrdinalIgnoreCase) >= 0 ||
                       t.Narration.Contains("आरंभीची शिल्लक") ||
                       t.Narration.Contains("सुरुवातीची शिल्लक")));

                bool hasLiveLinkedFd = false;
                string? linkedFdAccountNo = null;
                if (isOrphanEntry && SavingLedgerHelper.IsFdOpeningSbDebitNarration(t.Narration))
                {
                    string? extractedFdNo = SavingLedgerHelper.ExtractFdAccountNoFromSbDebitNarration(t.Narration);
                    if (!string.IsNullOrWhiteSpace(extractedFdNo))
                    {
                        var liveFd = await FdRenewalRollbackHelper.FindFdAccountByAnyNumberAsync(_context, extractedFdNo);
                        if (liveFd != null)
                        {
                            hasLiveLinkedFd = true;
                            linkedFdAccountNo = liveFd.AccountNo;
                        }
                    }
                }

                responseTxns.Add(new SavingKhatavaniTransactionDto
                {
                    TransactionID = t.TransactionID,
                    Date = t.TransactionDate,
                    Particulars = particulars,
                    VoucherNo = t.VoucherNo,
                    Debit = dr,
                    Credit = cr,
                    Balance = runningBalance,
                    IsOrphanEntry = isOrphanEntry,
                    HasLiveLinkedFd = hasLiveLinkedFd,
                    LinkedFdAccountNo = linkedFdAccountNo,
                    PassingStatus = (!string.IsNullOrWhiteSpace(t.VoucherNo) && savingVoucherStatusMap.TryGetValue(t.VoucherNo, out var savVSt)) ? savVSt : null
                });
            }

            string holderName = account.Customer != null
                ? $"{account.Customer.FirstName} {account.Customer.MiddleName} {account.Customer.LastName}".Trim()
                : "";

            string memberCode = account.Customer?.MemberProfile?.MemberCode ?? "";
            string cifNo = account.Customer?.CIFNo ?? "";
            var matchedScheme = await SavingLedgerHelper.ResolveSavingSchemeAsync(_context, account);
            decimal effectiveMinBal = SavingLedgerHelper.ResolveEffectiveMinimumBalance(account, matchedScheme);
            decimal asOfCurrentBal = account.CurrentBalance;
            if (sessionCutoffEnd.HasValue)
            {
                asOfCurrentBal = hasOpeningTxn ? 0m : account.OpeningBalance;
                foreach (var t in allTransactions)
                {
                    if (t.TransactionType == "Deposit" || t.TransactionType == "Interest")
                        asOfCurrentBal += t.Amount;
                    else
                        asOfCurrentBal -= t.Amount;
                }
            }
            decimal availableBal = Math.Max(0m, asOfCurrentBal - account.LienAmount - effectiveMinBal);
            string resolvedSchemeName = !string.IsNullOrWhiteSpace(matchedScheme?.SchemeName)
                ? matchedScheme.SchemeName
                : (account.Ledger?.LedgerName ?? "बचत ठेव");

            var report = new SavingKhatavaniReportDto
            {
                SansthaDetail = sanstha,
                AccountNo = account.AccountNo,
                LedgerName = account.Ledger?.LedgerName ?? "बचत ठेव",
                SchemeName = resolvedSchemeName,
                OpeningDate = account.OpeningDate,
                OpeningBalance = account.OpeningBalance,
                CurrentBalance = asOfCurrentBal,
                MinimumBalance = effectiveMinBal,
                LienAmount = account.LienAmount,
                AvailableBalance = availableBal,
                InterestRate = account.InterestRate,
                PeriodOpeningBalance = periodOpeningBal,
                PeriodTotalDebit = periodTotalDr,
                PeriodTotalCredit = periodTotalCr,
                ClosingBalance = runningBalance,
                Transactions = responseTxns
            };

            return Ok(report);
        }

        // GET: api/Reports/RdKhatavani/{accountId}
        [HttpGet("RdKhatavani/{accountId}")]
        public async Task<ActionResult<RdKhatavaniReportDto>> GetRdKhatavani(int accountId, [FromQuery] DateTime? fromDate, [FromQuery] DateTime? toDate)
        {
            toDate = UserContextExtensions.ResolveReportUpperBoundToday(toDate);
            DateTime? sessionCutoffEnd = DateTime.SpecifyKind(toDate.Value.Date.AddDays(1).AddTicks(-1), DateTimeKind.Unspecified);

            var account = await _context.RdAccounts
                .Include(a => a.Customer)
                    .ThenInclude(c => c!.MemberProfile)
                .Include(a => a.JointCustomer)
                .Include(a => a.RdScheme)
                .Include(a => a.Branch)
                .FirstOrDefaultAsync(a => a.RdAccountID == accountId);

            if (account == null)
                return NotFound(new { message = "आरडी खाते सापडले नाही (RD Account not found)" });

            var sanstha = await _context.SansthaDetails.FirstOrDefaultAsync();

            var rdTxQuery = _context.RdTransactions
                .Include(t => t.Voucher)
                .Include(t => t.Agent)
                .Where(t => t.RdAccountID == accountId);
            if (sessionCutoffEnd.HasValue)
            {
                rdTxQuery = rdTxQuery.Where(t => t.TransactionDate <= sessionCutoffEnd.Value);
            }
            var allTransactions = await rdTxQuery
                .OrderBy(t => t.TransactionDate)
                .ThenBy(t => t.RdTransactionID)
                .ToListAsync();

            var schedules = await _context.RDInstallmentSchedules
                .Include(s => s.Voucher)
                .Where(s => s.RdAccountID == accountId)
                .OrderBy(s => s.InstallmentNo)
                .ToListAsync();

            var scheduleDtos = schedules.Select(s =>
            {
                bool isPostCutoffPaid = sessionCutoffEnd.HasValue && s.PaidDate.HasValue && s.PaidDate.Value > sessionCutoffEnd.Value;
                return new RdKhatavaniScheduleDto
                {
                    InstallmentNo = s.InstallmentNo,
                    DueDate = s.DueDate,
                    ExpectedAmount = s.ExpectedAmount,
                    PaidDate = isPostCutoffPaid ? null : s.PaidDate,
                    PaidAmount = isPostCutoffPaid ? 0m : s.PaidAmount,
                    OverdueDays = isPostCutoffPaid ? 0 : s.OverdueDays,
                    PenaltyCharged = isPostCutoffPaid ? 0m : s.PenaltyCharged,
                    PenaltyWaived = isPostCutoffPaid ? 0m : s.PenaltyWaived,
                    Status = isPostCutoffPaid ? "Pending" : s.Status,
                    VoucherNo = isPostCutoffPaid ? null : s.Voucher?.VoucherNo,
                    PassingStatus = isPostCutoffPaid ? null : (s.Voucher != null ? (string.IsNullOrWhiteSpace(s.Voucher.Status) ? "Approved" : s.Voucher.Status) : null)
                };
            }).ToList();

            // Calculate Period Running Balance
            decimal runningBalance = 0;
            var responseTxns = new List<RdKhatavaniTransactionDto>();
            int srCounter = 1;

            // 1. Transactions before fromDate
            if (fromDate.HasValue)
            {
                var beforeFromDate = allTransactions.Where(t => t.TransactionDate.Date < fromDate.Value.Date).ToList();
                foreach (var t in beforeFromDate)
                {
                    var (preDr, preCr) = Helpers.RdClosureSettlementHelper.ResolveRdKhatavaniLineAmounts(t, runningBalance);
                    decimal amt = t.DebitCredit == "Cr" ? preCr : preDr;
                    if (t.DebitCredit == "Cr")
                        runningBalance += amt;
                    else
                        runningBalance -= amt;
                }

                if (beforeFromDate.Count > 0 || runningBalance > 0)
                {
                    responseTxns.Add(new RdKhatavaniTransactionDto
                    {
                        SrNo = srCounter++,
                        Date = fromDate.Value.AddDays(-1),
                        Particulars = "मागील शिल्लक (Opening Balance)",
                        TransactionType = "Opening",
                        Debit = 0,
                        Credit = 0,
                        InterestAmount = 0,
                        PenaltyAmount = 0,
                        Balance = runningBalance
                    });
                }
            }

            decimal periodOpeningBal = runningBalance;

            // 2. Filter transactions within date range
            var periodTxns = allTransactions.AsEnumerable();
            if (fromDate.HasValue)
                periodTxns = periodTxns.Where(t => t.TransactionDate.Date >= fromDate.Value.Date);
            if (toDate.HasValue)
                periodTxns = periodTxns.Where(t => t.TransactionDate.Date <= toDate.Value.Date);

            decimal periodTotalDr = 0;
            decimal periodTotalCr = 0;
            decimal periodTotalInterest = 0;
            decimal periodTotalPenalty = 0;

            foreach (var t in periodTxns)
            {
                decimal dr = 0;
                decimal cr = 0;

                if (t.DebitCredit == "Cr")
                {
                    (_, cr) = Helpers.RdClosureSettlementHelper.ResolveRdKhatavaniLineAmounts(t, runningBalance);
                    runningBalance += cr;
                    periodTotalCr += cr;
                }
                else
                {
                    (dr, _) = Helpers.RdClosureSettlementHelper.ResolveRdKhatavaniLineAmounts(t, runningBalance);
                    runningBalance -= dr;
                    periodTotalDr += dr;
                }

                periodTotalInterest += t.InterestAmount;
                periodTotalPenalty += t.PenaltyAmount;

                string typeLabel = t.TransactionType switch
                {
                    "Installment" => t.InstallmentNo.HasValue ? $"हप्ता जमा (हप्ता क्र. {t.InstallmentNo})" : "हप्ता जमा (Installment)",
                    "Accrual" => "देणे व्याज तरतूद (Interest Provision)",
                    "InterestCapitalized" => "मुद्दलात व्याज जमा (Interest Capitalized)",
                    "Penalty" => "दंड आकारणी/वसुली (Penalty)",
                    "Payout" => "मुदतपूर्ती परतावा (Maturity Payout)",
                    "Premature_Close" => "मुदतपूर्व बंद परतावा (Premature Payout)",
                    "Renewal" => "मुदत ठेव नूतनीकरण (Renewal)",
                    _ => t.TransactionType
                };

                string particulars = typeLabel;
                if (!string.IsNullOrEmpty(t.Narration))
                {
                    if (!particulars.Contains(t.Narration))
                        particulars += $" - {t.Narration}";
                }

                string agentName = t.Agent != null 
                    ? (!string.IsNullOrEmpty(t.Agent.Username) ? $"{t.Agent.AgentName} ({t.Agent.Username})" : t.Agent.AgentName)
                    : "";

                responseTxns.Add(new RdKhatavaniTransactionDto
                {
                    SrNo = srCounter++,
                    Date = t.TransactionDate,
                    VoucherNo = t.Voucher?.VoucherNo ?? "",
                    InstallmentNo = t.InstallmentNo,
                    TransactionType = t.TransactionType,
                    Particulars = particulars,
                    PaymentMode = !string.IsNullOrEmpty(t.CollectionSource) && t.CollectionSource != "COUNTER" ? t.CollectionSource : "रोख (Cash)",
                    CollectionSource = t.CollectionSource,
                    AgentName = agentName,
                    Debit = dr,
                    Credit = cr,
                    InterestAmount = t.InterestAmount,
                    PenaltyAmount = t.PenaltyAmount,
                    Balance = runningBalance,
                    PassingStatus = t.Voucher != null ? (string.IsNullOrWhiteSpace(t.Voucher.Status) ? "Approved" : t.Voucher.Status) : null
                });
            }

            // Fallback if no transactions exist but account has deposited amount (e.g. initial setup)
            if (responseTxns.Count == 0 && account.TotalDepositedAmount > 0)
            {
                runningBalance = account.TotalDepositedAmount;
                periodTotalCr = account.TotalDepositedAmount;
                responseTxns.Add(new RdKhatavaniTransactionDto
                {
                    SrNo = srCounter++,
                    Date = account.OpeningDate,
                    Particulars = "आरंभीची शिल्लक (Opening Deposit)",
                    TransactionType = "Opening",
                    Debit = 0,
                    Credit = account.TotalDepositedAmount,
                    InterestAmount = account.LegacyAccruedInt,
                    PenaltyAmount = 0,
                    Balance = runningBalance
                });
            }

            string holderName = account.Customer != null
                ? $"{account.Customer.FirstName} {account.Customer.MiddleName} {account.Customer.LastName}".Trim()
                : "";

            string jointHolderName = account.JointCustomer != null
                ? $"{account.JointCustomer.FirstName} {account.JointCustomer.MiddleName} {account.JointCustomer.LastName}".Trim()
                : "";

            string memberCode = account.Customer?.MemberProfile?.MemberCode ?? "";
            string cifNo = account.Customer?.CIFNo ?? "";
            string mobileNo = account.Customer?.MobileNo ?? "";

            string effRdStatus = account.Status;
            int effRdPaidCount = account.TotalPaidInstallments;
            decimal effRdDeposited = account.TotalDepositedAmount;
            if (sessionCutoffEnd.HasValue)
            {
                var snaps = await Helpers.RdDepositQueryHelper.GetLiveRdSnapshotsAsOfAsync(
                    _context, sessionCutoffEnd.Value.Date, null, account.RdSchemeID);
                var snap = snaps.FirstOrDefault(s => s.RdAccountID == accountId);
                if (snap != null)
                {
                    effRdStatus = snap.StatusAsOf;
                    effRdPaidCount = snap.PaidInstallmentsAsOf;
                    effRdDeposited = snap.DepositedAmountAsOf;
                }
            }

            var rdAccrualsForReportQuery = _context.RdInterestAccruals
                .AsNoTracking()
                .Where(a => a.RdAccountID == accountId);
            if (sessionCutoffEnd.HasValue)
            {
                rdAccrualsForReportQuery = rdAccrualsForReportQuery.Where(a => a.AccrualDate <= sessionCutoffEnd.Value);
            }
            var rdAccrualsForReport = await rdAccrualsForReportQuery.ToListAsync();
            decimal totalCapitalizedInterest = rdAccrualsForReport
                .Where(a => string.Equals(a.PostingTarget?.Trim(), "Principal", StringComparison.OrdinalIgnoreCase))
                .Sum(a => a.InterestAmount);
            decimal totalProvisionedInterest = account.LegacyAccruedInt + rdAccrualsForReport
                .Where(a => !string.Equals(a.PostingTarget?.Trim(), "Principal", StringComparison.OrdinalIgnoreCase))
                .Sum(a => a.InterestAmount);

            var report = new RdKhatavaniReportDto
            {
                SansthaDetail = sanstha,
                RdAccountID = account.RdAccountID,
                AccountNo = account.AccountNo,
                OldAccountNo = account.LegacyAccountNumber ?? account.LegacyAccountId?.ToString(),
                LegacyAccountNumber = account.LegacyAccountNumber,
                IsLegacyAccount = account.IsLegacyAccount,
                MemberCode = memberCode,
                CIFNo = cifNo,
                CustomerName = holderName,
                MobileNo = mobileNo,
                JointCustomerName = jointHolderName,
                NomineeName = account.NomineeName,
                NomineeRelation = account.NomineeRelation,
                PassbookNo = account.PassbookNo,
                AccountType = account.AccountType,
                SchemeName = account.RdScheme?.SchemeName ?? "आवर्ती ठेव (RD)",
                SchemeCode = account.RdScheme?.SchemeCode ?? "",
                InterestRate = account.InterestRate,
                InterestMethod = account.RdScheme?.InterestMethod ?? "Flat",
                DurationMonths = account.DurationMonths,
                InstallmentAmount = account.InstallmentAmount,
                OpeningDate = account.OpeningDate,
                MaturityDate = account.MaturityDate,
                MaturityAmount = account.MaturityAmount,
                Status = effRdStatus,
                TotalPaidInstallments = effRdPaidCount,
                TotalDepositedAmount = effRdDeposited,
                CumulativeInterestAccrued = account.CumulativeInterestAccrued,
                LegacyAccruedInt = account.LegacyAccruedInt,
                InterestPostingMethod = string.Equals(account.RdScheme?.InterestPostingMethod?.Trim(), "CapitalizeToPrincipal", StringComparison.OrdinalIgnoreCase)
                    ? "CapitalizeToPrincipal"
                    : "ProvisionToPayable",
                TotalCapitalizedInterest = totalCapitalizedInterest,
                TotalProvisionedInterest = totalProvisionedInterest,
                CurrentTotalBalance = effRdStatus == "Closed" && !toDate.HasValue ? 0m : runningBalance,
                PeriodOpeningBalance = periodOpeningBal,
                PeriodTotalDebit = periodTotalDr,
                PeriodTotalCredit = periodTotalCr,
                PeriodTotalInterest = periodTotalInterest,
                PeriodTotalPenalty = periodTotalPenalty,
                ClosingBalance = runningBalance,
                Transactions = responseTxns,
                Schedules = scheduleDtos
            };

            return Ok(report);
        }

        // GET: api/Reports/PigmyKhatavani/{accountId}
        [HttpGet("PigmyKhatavani/{accountId}")]
        public async Task<ActionResult<PigmyKhatavaniReportDto>> GetPigmyKhatavani(int accountId, [FromQuery] DateTime? fromDate, [FromQuery] DateTime? toDate)
        {
            toDate = UserContextExtensions.ResolveReportUpperBoundToday(toDate);
            DateTime? sessionCutoffEnd = DateTime.SpecifyKind(toDate.Value.Date.AddDays(1).AddTicks(-1), DateTimeKind.Unspecified);

            var account = await _context.PigmyAccounts
                .Include(a => a.Customer)
                    .ThenInclude(c => c!.MemberProfile)
                .Include(a => a.PigmyScheme)
                .Include(a => a.PigmyAgent)
                .Include(a => a.Branch)
                .FirstOrDefaultAsync(a => a.PigmyAccountID == accountId);

            if (account == null)
                return NotFound(new { message = "पिग्मी खाते सापडले नाही (Pigmy Account not found)" });

            var sanstha = await _context.SansthaDetails.FirstOrDefaultAsync();

            var rawPigmyTxs = await _context.PigmyTransactions
                .Where(t => t.PigmyAccountID == accountId)
                .OrderBy(t => t.TransactionDate)
                .ThenBy(t => t.PigmyTransactionID)
                .ToListAsync();
            var allTransactions = sessionCutoffEnd.HasValue
                ? rawPigmyTxs.Where(t => (t.ValueDate != default ? t.ValueDate : t.TransactionDate) <= sessionCutoffEnd.Value).ToList()
                : rawPigmyTxs;

            // Load all collections for this account with linked Agent Day Book vouchers
            var colQuery = _context.PigmyCollections
                .AsNoTracking()
                .Include(c => c.Voucher)
                .Where(c => c.PigmyAccountId == accountId);
            if (sessionCutoffEnd.HasValue)
            {
                colQuery = colQuery.Where(c => c.CollectionDate <= sessionCutoffEnd.Value);
            }
            var accountCollections = await colQuery.ToListAsync();

            var colReceiptMap = accountCollections
                .Where(c => !string.IsNullOrEmpty(c.ReceiptNo))
                .GroupBy(c => c.ReceiptNo)
                .ToDictionary(g => g.Key, g => g.First());

            decimal totalPostedInterest = allTransactions
                .Where(t => t.TransactionType == "INTEREST" || (!string.IsNullOrEmpty(t.Narration) && t.Narration.Contains("व्याज जमा")))
                .Sum(t => t.CrAmount);

            var accountProvisionLogsQuery = _context.PigmyInterestLogs
                .AsNoTracking()
                .Where(l => l.PigmyAccountId == accountId &&
                            l.Status != "CANCELLED" &&
                            l.PostingTarget == "Payable");
            if (sessionCutoffEnd.HasValue)
            {
                accountProvisionLogsQuery = accountProvisionLogsQuery.Where(l => l.CalculationDate <= sessionCutoffEnd.Value);
            }
            var accountProvisionLogs = await accountProvisionLogsQuery.ToListAsync();
            decimal openingPayable = await _context.PigmyOpeningBalances
                .AsNoTracking()
                .Where(o => o.PigmyAccountID == accountId)
                .OrderByDescending(o => o.PigmyOpeningBalanceID)
                .Select(o => (decimal?)o.OpeningPayableInterest)
                .FirstOrDefaultAsync() ?? 0m;
            decimal totalProvisionedInterest = openingPayable + accountProvisionLogs.Sum(l => l.InterestAmount);
            decimal periodProvisionedInterest = accountProvisionLogs
                .Where(l => (!fromDate.HasValue || l.CalculationDate.Date >= fromDate.Value.Date) &&
                            (!toDate.HasValue || l.CalculationDate.Date <= toDate.Value.Date))
                .Sum(l => l.InterestAmount);

            decimal runningBalance = 0;
            var responseTxns = new List<PigmyKhatavaniTransactionDto>();
            int srCounter = 1;

            // 1. Transactions before fromDate (computed based on collection/effective date)
            if (fromDate.HasValue)
            {
                var beforeFromDate = allTransactions.Where(t => {
                    var effDate = t.ValueDate != default ? t.ValueDate.Date : t.TransactionDate.Date;
                    return effDate < fromDate.Value.Date;
                }).ToList();

                foreach (var t in beforeFromDate)
                {
                    runningBalance += (t.CrAmount - t.DrAmount);
                }

                if (beforeFromDate.Count > 0 || runningBalance > 0)
                {
                    responseTxns.Add(new PigmyKhatavaniTransactionDto
                    {
                        SrNo = srCounter++,
                        Date = fromDate.Value.AddDays(-1),
                        TransactionDate = fromDate.Value.AddDays(-1),
                        ValueDate = fromDate.Value.AddDays(-1),
                        SystemPostedOn = fromDate.Value.AddDays(-1),
                        DelayDays = 0,
                        IsDelayedPosting = false,
                        Particulars = "मागील शिल्लक (Opening Balance)",
                        TransactionType = "OPENING_BALANCE",
                        Debit = 0,
                        Credit = 0,
                        InterestAmount = 0,
                        IsInterest = false,
                        Balance = runningBalance
                    });
                }
            }

            decimal periodOpeningBal = runningBalance;

            // 2. Filter transactions within date range (based on collection/effective date)
            var periodTxnsQuery = allTransactions.AsEnumerable();
            if (fromDate.HasValue)
                periodTxnsQuery = periodTxnsQuery.Where(t => (t.ValueDate != default ? t.ValueDate.Date : t.TransactionDate.Date) >= fromDate.Value.Date);
            if (toDate.HasValue)
                periodTxnsQuery = periodTxnsQuery.Where(t => (t.ValueDate != default ? t.ValueDate.Date : t.TransactionDate.Date) <= toDate.Value.Date);

            var periodTxns = periodTxnsQuery.ToList();

            // Collect all voucher references from transactions AND linked collections
            var allVoucherRefs = periodTxns
                .Where(t => !string.IsNullOrWhiteSpace(t.ReferenceId))
                .Select(t => t.ReferenceId!)
                .Concat(accountCollections.Where(c => c.Voucher != null && !string.IsNullOrWhiteSpace(c.Voucher.VoucherNo)).Select(c => c.Voucher!.VoucherNo!))
                .Distinct()
                .ToList();

            var pigmyVoucherInfoMap = new Dictionary<string, (DateTime VoucherDate, string Status)>();
            if (allVoucherRefs.Count > 0)
            {
                var vList = await _context.Vouchers.AsNoTracking()
                    .Where(v => v.VoucherNo != null && allVoucherRefs.Contains(v.VoucherNo))
                    .Select(v => new { v.VoucherNo, v.VoucherDate, Status = v.Status ?? "Approved" })
                    .ToListAsync();
                foreach (var v in vList)
                {
                    if (!string.IsNullOrEmpty(v.VoucherNo) && !pigmyVoucherInfoMap.ContainsKey(v.VoucherNo))
                    {
                        pigmyVoucherInfoMap[v.VoucherNo] = (v.VoucherDate, v.Status);
                    }
                }
            }

            decimal periodTotalDr = 0;
            decimal periodTotalCr = 0;
            decimal periodPostedInterest = 0;

            foreach (var t in periodTxns)
            {
                runningBalance += (t.CrAmount - t.DrAmount);
                periodTotalDr += t.DrAmount;
                periodTotalCr += t.CrAmount;

                bool isInterestTxn = t.TransactionType == "INTEREST" || (!string.IsNullOrEmpty(t.Narration) && t.Narration.Contains("व्याज जमा"));
                decimal interestAmt = isInterestTxn ? t.CrAmount : 0;
                if (isInterestTxn)
                {
                    periodPostedInterest += interestAmt;
                }

                // Match linked collection by receiptNo in narration or referenceId
                PigmyCollection? matchedCol = null;
                if (!string.IsNullOrEmpty(t.Narration))
                {
                    matchedCol = colReceiptMap.Values.FirstOrDefault(c => t.Narration.Contains(c.ReceiptNo));
                }
                if (matchedCol == null && !string.IsNullOrEmpty(t.ReferenceId))
                {
                    colReceiptMap.TryGetValue(t.ReferenceId, out matchedCol);
                }

                // 1. वसुली दिनांक (Collection Date / Value Date): ग्राहकाकडून प्रत्यक्ष संकलन झालेली तारीख
                DateTime valDate = t.ValueDate != default 
                    ? t.ValueDate.Date 
                    : (matchedCol != null ? matchedCol.CollectionDate.Date : t.TransactionDate.Date);

                // 2. व्यवहार दिनांक (Transaction Date / शाखेत भरणा दिनांक / Deposit Date):
                // एजंट डे बुक (Agent Day Book - Cash Remittance) मध्ये भरणा केल्याची अधिकृत तारीख
                DateTime txDate;
                string refId = t.ReferenceId ?? "";
                string? passingStatus = null;

                if (matchedCol?.Voucher != null)
                {
                    txDate = matchedCol.Voucher.VoucherDate.Date; // शाखेत भरणा दिनांक (Deposit Date)
                    refId = matchedCol.Voucher.VoucherNo ?? refId;
                    passingStatus = string.IsNullOrWhiteSpace(matchedCol.Voucher.Status) ? "Approved" : matchedCol.Voucher.Status;
                }
                else if (!string.IsNullOrWhiteSpace(t.ReferenceId) && pigmyVoucherInfoMap.TryGetValue(t.ReferenceId, out var vInfo))
                {
                    txDate = vInfo.VoucherDate.Date;
                    refId = t.ReferenceId;
                    passingStatus = string.IsNullOrWhiteSpace(vInfo.Status) ? "Approved" : vInfo.Status;
                }
                else
                {
                    // भरणा अजून झालेला नसल्यास किंवा डायरेक्ट ट्रान्झॅक्शन असल्यास
                    txDate = t.TransactionDate != default ? t.TransactionDate.Date : valDate;
                    if (string.IsNullOrEmpty(refId) && matchedCol != null)
                    {
                        refId = matchedCol.ReceiptNo;
                    }
                }

                DateTime postDate = t.PostedOn != default ? t.PostedOn : t.TransactionDate;
                int delayDays = (txDate > valDate && t.TransactionType != "OPENING_BALANCE")
                    ? (int)(txDate - valDate).TotalDays
                    : 0;
                bool isDelayed = delayDays >= 1;

                string typeLabel = t.TransactionType switch
                {
                    "OPENING_BALANCE" => "आरंभीची शिल्लक (Opening Balance)",
                    "DEPOSIT" => "पिग्मी ठेव जमा (Pigmy Deposit)",
                    "WITHDRAWAL" => "रक्कम उचल/नावे (Withdrawal)",
                    "INTEREST" => "पिग्मी व्याज जमा (Interest Credit)",
                    "INTEREST_PROVISION" => "देणे व्याज तरतूद (Interest Provision)",
                    "CLOSURE" => "खाते बंद/परतावा (Closure Payout)",
                    _ => t.TransactionType
                };

                string particulars = typeLabel;
                if (!string.IsNullOrWhiteSpace(t.Narration))
                {
                    if (!particulars.Contains(t.Narration))
                        particulars += $" - {t.Narration}";
                }

                responseTxns.Add(new PigmyKhatavaniTransactionDto
                {
                    SrNo = srCounter++,
                    Date = valDate,
                    TransactionDate = txDate, // ✅ व्यवहार दिनांक = शाखेत भरणा दिनांक (Deposit Date)!
                    ValueDate = valDate,      // ✅ वसुली दिनांक = संकलन दिनांक (Collection Date)!
                    SystemPostedOn = postDate,
                    DelayDays = delayDays,
                    IsDelayedPosting = isDelayed,
                    ReferenceId = refId,
                    TransactionType = t.TransactionType,
                    Particulars = particulars,
                    Debit = t.DrAmount,
                    Credit = t.CrAmount,
                    InterestAmount = interestAmt,
                    IsInterest = isInterestTxn,
                    Balance = runningBalance,
                    PassingStatus = passingStatus
                });
            }

            // Fallback if no transactions exist but account has deposited amount
            if (responseTxns.Count == 0 && account.TotalDepositedAmount > 0)
            {
                runningBalance = account.TotalDepositedAmount - account.TotalWithdrawnAmount;
                periodTotalCr = account.TotalDepositedAmount;
                periodTotalDr = account.TotalWithdrawnAmount;
                responseTxns.Add(new PigmyKhatavaniTransactionDto
                {
                    SrNo = srCounter++,
                    Date = account.OpeningDate,
                    TransactionDate = account.OpeningDate,
                    ValueDate = account.OpeningDate,
                    SystemPostedOn = account.OpeningDate,
                    DelayDays = 0,
                    IsDelayedPosting = false,
                    Particulars = "आरंभीची ठेव (Opening Balance)",
                    TransactionType = "OPENING_BALANCE",
                    Debit = 0,
                    Credit = account.TotalDepositedAmount,
                    InterestAmount = 0,
                    IsInterest = false,
                    Balance = runningBalance
                });
            }

            string holderName = account.Customer != null
                ? $"{account.Customer.FirstName} {account.Customer.MiddleName} {account.Customer.LastName}".Trim()
                : "";

            string memberCode = account.Customer?.MemberProfile?.MemberCode ?? "";
            string cifNo = account.Customer?.CIFNo ?? "";
            string mobileNo = account.Customer?.MobileNo ?? "";

            string agentName = account.PigmyAgent?.AgentName ?? "";
            string agentCode = account.PigmyAgent?.Username ?? "";

            int delayedTxCount = responseTxns.Count(x => x.IsDelayedPosting);
            int maxDelay = responseTxns.Any() ? responseTxns.Max(x => x.DelayDays) : 0;

            var report = new PigmyKhatavaniReportDto
            {
                SansthaDetail = sanstha,
                PigmyAccountID = account.PigmyAccountID,
                AccountNo = account.AccountNo,
                OldAccountNo = account.OldAccountNo ?? account.LegacyAccountNumber ?? account.LegacyAccountId?.ToString(),
                LegacyAccountNumber = account.LegacyAccountNumber,
                MemberCode = memberCode,
                CIFNo = cifNo,
                CustomerName = holderName,
                MobileNo = mobileNo,
                BranchName = account.Branch?.BranchName ?? "मुख्य शाखा",
                PigmyAgentID = account.PigmyAgentID,
                AgentName = agentName,
                AgentCode = agentCode,
                SchemeName = account.PigmyScheme?.SchemeName ?? "दैनिक पिग्मी ठेव योजना",
                InterestRate = account.InterestRate,
                DailyDepositAmount = account.DailyDepositAmount,
                OpeningDate = account.OpeningDate,
                MaturityDate = account.MaturityDate,
                TotalDepositedAmount = account.TotalDepositedAmount,
                TotalWithdrawnAmount = account.TotalWithdrawnAmount,
                CurrentBalance = Math.Max(0, account.TotalDepositedAmount - account.TotalWithdrawnAmount),
                Status = account.Status,
                TotalPostedInterest = totalPostedInterest,
                PeriodPostedInterest = periodPostedInterest,
                InterestPostingMethod = string.Equals(account.PigmyScheme?.InterestPostingMethod?.Trim(), "ProvisionToPayable", StringComparison.OrdinalIgnoreCase)
                    ? "ProvisionToPayable"
                    : "CapitalizeToPrincipal",
                TotalProvisionedInterest = totalProvisionedInterest,
                PeriodProvisionedInterest = periodProvisionedInterest,
                DelayedTransactionsCount = delayedTxCount,
                MaxDelayDays = maxDelay,
                PeriodOpeningBalance = periodOpeningBal,
                PeriodTotalDebit = periodTotalDr,
                PeriodTotalCredit = periodTotalCr,
                ClosingBalance = runningBalance,
                Transactions = responseTxns
            };

            return Ok(report);
        }

        // GET: api/Reports/GoldJewelryReport
        [HttpGet("GoldJewelryReport")]
        public async Task<ActionResult<GoldJewelryReportResponseDto>> GetGoldJewelryReport(
            [FromQuery] int? branchId,
            [FromQuery] int? loanAccountId,
            [FromQuery] string? status,
            [FromQuery] DateTime? asOfDate)
        {
            var sanstha = await _context.SansthaDetails.AsNoTracking().FirstOrDefaultAsync();
            asOfDate = User?.Identity?.IsAuthenticated == true ? User.ResolveReportDate(asOfDate, Request) : asOfDate;
            DateTime? asOfDateEnd = asOfDate.HasValue
                ? DateTime.SpecifyKind(asOfDate.Value.Date.AddDays(1).AddTicks(-1), DateTimeKind.Unspecified)
                : null;

            string branchName = "सर्व शाखा";
            if (branchId.HasValue && branchId.Value > 0)
            {
                var branch = await _context.Branches.AsNoTracking().FirstOrDefaultAsync(b => b.BranchID == branchId.Value);
                if (branch != null)
                {
                    branchName = branch.BranchName;
                }
            }

            static bool HasGoldKeyword(string? text)
            {
                if (string.IsNullOrWhiteSpace(text)) return false;
                var t = text.Trim().ToLowerInvariant();
                return t.Contains("gold") ||
                       t.Contains("सोने") ||
                       t.Contains("सोन्या") ||
                       t.Contains("सुवर्ण") ||
                       t.Contains("दागिन") ||
                       t.Contains("अलंकार") ||
                       t.Contains("ornament") ||
                       t.Contains("jewel");
            }

            var allLoanRates = await _context.LoanRates.AsNoTracking().ToListAsync();
            var goldLoanRateIds = allLoanRates
                .Where(r => string.Equals(r.CollateralCategory, "Gold", StringComparison.OrdinalIgnoreCase) ||
                            HasGoldKeyword(r.LoanType) ||
                            HasGoldKeyword(r.ShortName) ||
                            HasGoldKeyword(r.SecurityType))
                .Select(r => r.LoanRateID)
                .ToHashSet();

            string normStatus = (status ?? string.Empty).Trim().ToLowerInvariant();
            bool filterActiveOnly = normStatus == "active" || normStatus == "चालू";
            bool filterClosedOnly = normStatus == "closed" || normStatus == "बंद";

            // Track all accounts & applications that have explicit GoldLoanDetails rows in DB
            var allGoldLinkMeta = await _context.GoldLoanDetails
                .AsNoTracking()
                .Select(g => new { g.LoanAccountID, g.LoanApplicationID })
                .ToListAsync();

            var accountsWithGoldDetails = allGoldLinkMeta
                .Where(x => x.LoanAccountID.HasValue && x.LoanAccountID.Value > 0)
                .Select(x => x.LoanAccountID!.Value)
                .ToHashSet();

            var appsWithGoldDetails = allGoldLinkMeta
                .Where(x => x.LoanApplicationID.HasValue && x.LoanApplicationID.Value > 0)
                .Select(x => x.LoanApplicationID!.Value)
                .ToHashSet();

            // Load LoanAccounts so we can both:
            // 1) Resolve orphan GoldLoanDetails rows that only had LoanApplicationID set, and
            // 2) Include Gold Loan accounts that do not yet have child rows in GoldLoanDetails.
            var loanAccountsQuery = _context.LoanAccounts
                .AsNoTracking()
                .Include(l => l.Customer)
                .Include(l => l.Member)
                    .ThenInclude(m => m!.Customer)
                .Include(l => l.Branch)
                .Include(l => l.LoanRate)
                .Include(l => l.LoanDisbursements)
                    .ThenInclude(d => d.Voucher)
                .AsQueryable();

            if (branchId.HasValue && branchId.Value > 0)
            {
                loanAccountsQuery = loanAccountsQuery.Where(l => l.BranchID == branchId.Value);
            }
            if (asOfDateEnd.HasValue)
            {
                var cutoffEnd = asOfDateEnd.Value;
                loanAccountsQuery = loanAccountsQuery.Where(l => (l.LoanDisbursementDate ?? l.OpeningDate) <= cutoffEnd);
            }

            var candidateLoanAccounts = await loanAccountsQuery.ToListAsync();

            Dictionary<int, LoanOpeningSnapshotRow>? goldAsOfMap = null;
            if (asOfDate.HasValue && candidateLoanAccounts.Count > 0)
            {
                var snaps = await LoanOpeningQueryHelper.GetLoanSnapshotsAsync(_context, branchId, asOfDate.Value.Date, useAsOfSnapshot: true);
                goldAsOfMap = snaps.ToDictionary(s => s.LoanAccountID);
                foreach (var acc in candidateLoanAccounts)
                {
                    if (goldAsOfMap.TryGetValue(acc.LoanAccountID, out var snap))
                    {
                        acc.PrincipalBalance = snap.OpeningPrincipalBalance;
                        acc.Status = "Active";
                    }
                    else if (!asOfDateEnd.HasValue || (acc.LoanDisbursementDate ?? acc.OpeningDate) <= asOfDateEnd.Value)
                    {
                        acc.PrincipalBalance = 0m;
                        if (string.Equals(acc.Status, "Active", StringComparison.OrdinalIgnoreCase))
                        {
                            acc.Status = "Closed";
                        }
                    }
                }
            }

            var accountsByAppId = new Dictionary<int, LoanAccount>();
            var accountsByAccNo = new Dictionary<string, LoanAccount>(StringComparer.OrdinalIgnoreCase);
            foreach (var acc in candidateLoanAccounts)
            {
                if (acc.LoanApplicationID.HasValue && acc.LoanApplicationID.Value > 0 && !accountsByAppId.ContainsKey(acc.LoanApplicationID.Value))
                {
                    accountsByAppId[acc.LoanApplicationID.Value] = acc;
                }
                if (!string.IsNullOrWhiteSpace(acc.LoanAccountNo) && !accountsByAccNo.ContainsKey(acc.LoanAccountNo.Trim()))
                {
                    accountsByAccNo[acc.LoanAccountNo.Trim()] = acc;
                }
            }

            var goldQuery = _context.GoldLoanDetails
                .AsNoTracking()
                .Include(g => g.LoanAccount)
                    .ThenInclude(l => l!.Customer)
                .Include(g => g.LoanAccount)
                    .ThenInclude(l => l!.Member)
                        .ThenInclude(m => m!.Customer)
                .Include(g => g.LoanAccount)
                    .ThenInclude(l => l!.Branch)
                .Include(g => g.LoanAccount)
                    .ThenInclude(l => l!.LoanRate)
                .Include(g => g.LoanAccount)
                    .ThenInclude(l => l!.LoanDisbursements)
                        .ThenInclude(d => d.Voucher)
                .Include(g => g.LoanApplication)
                    .ThenInclude(a => a!.Customer)
                .Include(g => g.LoanApplication)
                    .ThenInclude(a => a!.LoanRate)
                .Include(g => g.LoanApplication)
                    .ThenInclude(a => a!.Branch)
                .AsQueryable();

            var rawGoldList = await goldQuery
                .OrderBy(g => g.GoldLoanDetailID)
                .ToListAsync();

            static string ResolveVoucherStatus(LoanAccount? l, LoanApplication? app)
            {
                if (l == null)
                {
                    return app != null ? "PendingDisbursement" : "Approved";
                }
                if (l.IsOpeningBalance)
                {
                    return "OpeningBalance";
                }
                if (l.LoanDisbursements != null && l.LoanDisbursements.Any())
                {
                    if (l.LoanDisbursements.Any(d => d.Voucher != null && string.Equals(d.Voucher.Status, "Pending", StringComparison.OrdinalIgnoreCase)))
                    {
                        return "Pending";
                    }
                    return "Approved";
                }
                return "Approved";
            }

            static (string BorrowerName, string CifNo, string MemberCode, int MemberId, string Mobile, string Address) ResolveBorrowerMeta(
                LoanAccount? l,
                LoanApplication? app)
            {
                var m = l?.Member;
                var c = l?.Customer ?? app?.Customer ?? m?.Customer;

                string cif = c?.CIFNo ?? m?.Customer?.CIFNo ?? string.Empty;
                string memCode = m?.MemberCode ?? cif;
                int memId = m?.MemberID ?? l?.CustomerID ?? app?.CustomerID ?? 0;
                string mobile = c?.MobileNo ?? string.Empty;
                string addr = c != null
                    ? $"{c.Address ?? ""} {c.Village ?? ""} {c.Taluka ?? ""}".Trim().Replace("  ", " ")
                    : string.Empty;

                string borrowerName;
                if (c != null)
                {
                    borrowerName = $"{c.FirstName} {c.MiddleName} {c.LastName}".Trim().Replace("  ", " ");
                    if (!string.IsNullOrEmpty(cif))
                    {
                        borrowerName = $"{cif} - {borrowerName}";
                    }
                }
                else if (m != null && !string.IsNullOrEmpty(m.MemberCode))
                {
                    borrowerName = m.MemberCode;
                }
                else if (l != null)
                {
                    borrowerName = $"खाते क्र. {l.LoanAccountNo}";
                }
                else if (app != null)
                {
                    borrowerName = $"अर्ज क्र. {app.ApplicationNo}";
                }
                else
                {
                    borrowerName = "-";
                }

                return (borrowerName, cif, memCode, memId, mobile, addr);
            }

            var items = new List<GoldJewelryReportItemDto>();
            var custodiesByAccount = await _context.GoldLoanCustodies
                .AsNoTracking()
                .Include(c => c.OwnLocker)
                .Include(c => c.ExternalLocker)
                .Include(c => c.ActiveBorrowing)
                .ToDictionaryAsync(c => c.LoanAccountID);

            // 1. Add rows from GoldLoanDetails
            foreach (var g in rawGoldList)
            {
                var l = g.LoanAccount;
                var app = g.LoanApplication;

                // Auto-resolve LoanAccount if GoldLoanDetail was saved on Application before account creation
                if (l == null && g.LoanApplicationID.HasValue && accountsByAppId.TryGetValue(g.LoanApplicationID.Value, out var matchedByApp))
                {
                    l = matchedByApp;
                }
                else if (l == null && !string.IsNullOrWhiteSpace(app?.LoanAccountNo) && accountsByAccNo.TryGetValue(app.LoanAccountNo.Trim(), out var matchedByNo))
                {
                    l = matchedByNo;
                }

                if (l != null)
                {
                    accountsWithGoldDetails.Add(l.LoanAccountID);
                }
                else if (app != null &&
                         (string.Equals(app.SanctionStatus, "Rejected", StringComparison.OrdinalIgnoreCase) ||
                          string.Equals(app.SanctionStatus, "Cancelled", StringComparison.OrdinalIgnoreCase)))
                {
                    continue;
                }

                int? effectiveBranchId = l?.BranchID ?? app?.BranchID;
                if (branchId.HasValue && branchId.Value > 0 && effectiveBranchId != branchId.Value)
                {
                    continue;
                }

                int resolvedAccId = l?.LoanAccountID ?? g.LoanAccountID ?? 0;
                if (loanAccountId.HasValue && loanAccountId.Value > 0)
                {
                    if (resolvedAccId != loanAccountId.Value && g.LoanApplicationID != loanAccountId.Value)
                    {
                        continue;
                    }
                }

                if (asOfDate.HasValue)
                {
                    DateTime? rowDate = l != null
                        ? (l.LoanDisbursementDate ?? l.OpeningDate)
                        : app?.ApplicationDate;
                    if (rowDate.HasValue && rowDate.Value.Date > asOfDate.Value.Date)
                    {
                        continue;
                    }
                    if (l != null && goldAsOfMap != null)
                    {
                        if (goldAsOfMap.TryGetValue(l.LoanAccountID, out var snap))
                        {
                            l.PrincipalBalance = snap.OpeningPrincipalBalance;
                            l.Status = "Active";
                        }
                        else
                        {
                            l.PrincipalBalance = 0m;
                            if (string.Equals(l.Status, "Active", StringComparison.OrdinalIgnoreCase))
                            {
                                l.Status = "Closed";
                            }
                        }
                    }
                }

                if (filterActiveOnly)
                {
                    bool isActiveRow = (l != null && string.Equals(l.Status, "Active", StringComparison.OrdinalIgnoreCase)) ||
                                       (l == null && app != null);
                    if (!isActiveRow) continue;
                }
                else if (filterClosedOnly)
                {
                    bool isClosedRow = l != null &&
                                       (string.Equals(l.Status, "Closed", StringComparison.OrdinalIgnoreCase) ||
                                        string.Equals(l.Status, "Settled", StringComparison.OrdinalIgnoreCase));
                    if (!isClosedRow) continue;
                }

                var lr = l?.LoanRate ?? app?.LoanRate;
                var meta = ResolveBorrowerMeta(l, app);

                custodiesByAccount.TryGetValue(resolvedAccId, out var custForRow);
                items.Add(new GoldJewelryReportItemDto
                {
                    GoldLoanDetailID = g.GoldLoanDetailID,
                    LoanAccountID = resolvedAccId,
                    LoanAccountNo = l?.LoanAccountNo ?? (app?.ApplicationNo != null ? $"अर्ज: {app.ApplicationNo}" : (resolvedAccId > 0 ? resolvedAccId.ToString() : "")),
                    LegacyAccountNumber = l?.LegacyAccountNumber,
                    ApplicationNo = app?.ApplicationNo,
                    LoanApplicationID = g.LoanApplicationID ?? l?.LoanApplicationID,
                    CustomerID = l?.CustomerID ?? app?.CustomerID,
                    CifNo = meta.CifNo,
                    MemberID = meta.MemberId,
                    MemberCode = meta.MemberCode,
                    BorrowerName = meta.BorrowerName,
                    CustomerMobile = meta.Mobile,
                    CustomerAddress = meta.Address,
                    BranchName = l?.Branch?.BranchName ?? app?.Branch?.BranchName ?? branchName,
                    LoanRateName = lr?.ShortName ?? lr?.LoanType ?? "सुवर्ण कर्ज",
                    InterestRate = l?.InterestRate ?? (app?.InterestRate ?? 12),
                    DurationMonths = l?.DurationMonths ?? (app?.DurationMonths ?? 12),
                    OrnamentName = g.OrnamentName,
                    EstimatedValue = g.EstimatedValue > 0 ? g.EstimatedValue : (g.NetWeight * g.GoldRatePerGram),
                    NetWeight = g.NetWeight,
                    GrossWeight = g.GrossWeight,
                    Quantity = g.Quantity > 0 ? g.Quantity : 1,
                    Purity = g.Purity,
                    GoldRatePerGram = g.GoldRatePerGram,
                    ValuerName = g.ValuerName,
                    ValuerValuation = g.ValuerValuation,
                    ValuationReceiptNo = g.ValuationReceiptNo,
                    ValuationDate = g.ValuationDate,
                    ImagePath = g.ImagePath,
                    Remarks = g.Remarks,
                    SecurityDetails = l?.SecurityDetails ?? app?.SecurityDetails,
                    SecurityValue = l?.SecurityValue ?? app?.SecurityValue ?? 0,
                    IsCollateralDetailPending = false,
                    VoucherStatus = ResolveVoucherStatus(l, app),
                    LoanStatus = l?.Status ?? (l == null && app != null
                        ? (string.Equals(app.SanctionStatus, "Sanctioned", StringComparison.OrdinalIgnoreCase) ? "Pending Disbursement" : "Pending Sanction")
                        : "Active"),
                    SanctionedAmount = l?.SanctionedAmount ?? ((app?.SanctionedAmount.HasValue == true && app.SanctionedAmount.Value > 0) ? app.SanctionedAmount.Value : (app?.RequestedAmount ?? 0)),
                    PrincipalBalance = l?.PrincipalBalance ?? ((app?.SanctionedAmount.HasValue == true && app.SanctionedAmount.Value > 0) ? app.SanctionedAmount.Value : (app?.RequestedAmount ?? 0)),
                    LoanDisbursementDate = l?.LoanDisbursementDate ?? l?.OpeningDate ?? app?.ApplicationDate,
                    PacketNumber = custForRow?.PacketNumber,
                    CustodyStatus = custForRow?.CustodyStatus ?? (resolvedAccId > 0 ? "BRANCH_SAFE" : "PENDING_DISBURSEMENT"),
                    CustodyLocationDisplay = resolvedAccId > 0
                        ? Helpers.GoldCustodyAndBorrowingHelper.FormatCustodyLocationSummary(custForRow)
                        : "वाटप बाकी",
                    IsRepledged = string.Equals(custForRow?.CustodyStatus, "REPLEDGED_BORROWING", StringComparison.OrdinalIgnoreCase)
                });
            }

            // 2. Include Gold Loan Accounts that do not yet have individual ornament rows in GoldLoanDetails
            foreach (var l in candidateLoanAccounts)
            {
                bool hasGoldRows = accountsWithGoldDetails.Contains(l.LoanAccountID) ||
                                   (l.LoanApplicationID.HasValue && appsWithGoldDetails.Contains(l.LoanApplicationID.Value));
                if (hasGoldRows) continue;

                bool isGoldAccount = goldLoanRateIds.Contains(l.LoanRateID) ||
                                     HasGoldKeyword(l.LoanRate?.LoanType) ||
                                     HasGoldKeyword(l.LoanRate?.ShortName) ||
                                     HasGoldKeyword(l.LoanRate?.SecurityType) ||
                                     HasGoldKeyword(l.SecurityDetails);
                if (!isGoldAccount) continue;

                if (loanAccountId.HasValue && loanAccountId.Value > 0 && l.LoanAccountID != loanAccountId.Value)
                {
                    continue;
                }

                if (filterActiveOnly && !string.Equals(l.Status, "Active", StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }
                if (filterClosedOnly &&
                    !string.Equals(l.Status, "Closed", StringComparison.OrdinalIgnoreCase) &&
                    !string.Equals(l.Status, "Settled", StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }

                if (asOfDate.HasValue)
                {
                    var effDate = l.LoanDisbursementDate ?? l.OpeningDate;
                    if (effDate.Date > asOfDate.Value.Date)
                    {
                        continue;
                    }
                }

                var meta = ResolveBorrowerMeta(l, null);
                var lr = l.LoanRate;

                custodiesByAccount.TryGetValue(l.LoanAccountID, out var custForPendingAcc);
                items.Add(new GoldJewelryReportItemDto
                {
                    GoldLoanDetailID = 0,
                    LoanAccountID = l.LoanAccountID,
                    LoanAccountNo = l.LoanAccountNo ?? l.LoanAccountID.ToString(),
                    LegacyAccountNumber = l.LegacyAccountNumber,
                    LoanApplicationID = l.LoanApplicationID,
                    CustomerID = l.CustomerID,
                    CifNo = meta.CifNo,
                    MemberID = meta.MemberId,
                    MemberCode = meta.MemberCode,
                    BorrowerName = meta.BorrowerName,
                    CustomerMobile = meta.Mobile,
                    CustomerAddress = meta.Address,
                    BranchName = l.Branch?.BranchName ?? branchName,
                    LoanRateName = !string.IsNullOrWhiteSpace(lr?.ShortName) ? lr!.ShortName! : (lr?.LoanType ?? "सोनेतारण कर्जे"),
                    InterestRate = l.InterestRate,
                    DurationMonths = l.DurationMonths,
                    OrnamentName = !string.IsNullOrWhiteSpace(l.SecurityDetails)
                        ? l.SecurityDetails!
                        : "सोने तारण (दागिन्यांचा तपशील भरणे बाकी)",
                    EstimatedValue = 0,
                    NetWeight = 0,
                    GrossWeight = 0,
                    Quantity = 0,
                    Purity = 0,
                    GoldRatePerGram = 0,
                    ValuerName = null,
                    ValuerValuation = 0,
                    ValuationReceiptNo = null,
                    ValuationDate = null,
                    ImagePath = null,
                    Remarks = l.SecurityDetails,
                    SecurityDetails = l.SecurityDetails,
                    SecurityValue = l.SecurityValue,
                    IsCollateralDetailPending = true,
                    VoucherStatus = ResolveVoucherStatus(l, null),
                    LoanStatus = l.Status,
                    SanctionedAmount = l.SanctionedAmount,
                    PrincipalBalance = l.PrincipalBalance,
                    LoanDisbursementDate = l.LoanDisbursementDate ?? l.OpeningDate,
                    PacketNumber = custForPendingAcc?.PacketNumber,
                    CustodyStatus = custForPendingAcc?.CustodyStatus ?? "BRANCH_SAFE",
                    CustodyLocationDisplay = Helpers.GoldCustodyAndBorrowingHelper.FormatCustodyLocationSummary(custForPendingAcc),
                    IsRepledged = string.Equals(custForPendingAcc?.CustodyStatus, "REPLEDGED_BORROWING", StringComparison.OrdinalIgnoreCase)
                });
            }

            // 3. Include undisbursed Gold Loan Applications that do not yet have a LoanAccount or GoldLoanDetails rows
            if (!filterClosedOnly)
            {
                var appsQuery = _context.LoanApplications
                    .AsNoTracking()
                    .Include(a => a.Customer)
                    .Include(a => a.LoanRate)
                    .Include(a => a.Branch)
                    .Where(a => a.SanctionStatus != "Rejected" && a.SanctionStatus != "Cancelled")
                    .AsQueryable();

                if (branchId.HasValue && branchId.Value > 0)
                {
                    appsQuery = appsQuery.Where(a => a.BranchID == branchId.Value);
                }
                if (asOfDateEnd.HasValue)
                {
                    var cutoffEnd = asOfDateEnd.Value;
                    appsQuery = appsQuery.Where(a => a.ApplicationDate <= cutoffEnd);
                }

                var candidateApps = await appsQuery.ToListAsync();

                // Check across all branches whether an account already exists for an application on or before cutoff
                var linkedAppQuery = _context.LoanAccounts
                    .AsNoTracking()
                    .Where(l => l.LoanApplicationID.HasValue);
                if (asOfDateEnd.HasValue)
                {
                    var cutoffEnd = asOfDateEnd.Value;
                    linkedAppQuery = linkedAppQuery.Where(l => (l.LoanDisbursementDate ?? l.OpeningDate) <= cutoffEnd);
                }
                var allLinkedAppIdsInDb = await linkedAppQuery
                    .Select(l => l.LoanApplicationID!.Value)
                    .ToListAsync();
                var linkedAppIdSet = allLinkedAppIdsInDb.ToHashSet();

                foreach (var app in candidateApps)
                {
                    if (appsWithGoldDetails.Contains(app.LoanApplicationID)) continue;
                    if (linkedAppIdSet.Contains(app.LoanApplicationID)) continue;
                    if (!string.IsNullOrWhiteSpace(app.LoanAccountNo) && accountsByAccNo.ContainsKey(app.LoanAccountNo.Trim())) continue;

                    bool isGoldApp = goldLoanRateIds.Contains(app.LoanRateID) ||
                                     HasGoldKeyword(app.LoanRate?.LoanType) ||
                                     HasGoldKeyword(app.LoanRate?.ShortName) ||
                                     HasGoldKeyword(app.LoanRate?.SecurityType) ||
                                     HasGoldKeyword(app.SecurityDetails);
                    if (!isGoldApp) continue;

                    if (loanAccountId.HasValue && loanAccountId.Value > 0)
                    {
                        // When a specific LoanAccountID is selected in dropdown, skip unrelated undisbursed applications
                        continue;
                    }

                    if (asOfDate.HasValue && app.ApplicationDate.Date > asOfDate.Value.Date)
                    {
                        continue;
                    }

                    var meta = ResolveBorrowerMeta(null, app);
                    var lr = app.LoanRate;

                    items.Add(new GoldJewelryReportItemDto
                    {
                        GoldLoanDetailID = 0,
                        LoanAccountID = 0,
                        LoanAccountNo = !string.IsNullOrWhiteSpace(app.ApplicationNo)
                            ? $"अर्ज: {app.ApplicationNo}"
                            : $"अर्ज #{app.LoanApplicationID}",
                        ApplicationNo = app.ApplicationNo,
                        LoanApplicationID = app.LoanApplicationID,
                        CustomerID = app.CustomerID,
                        CifNo = meta.CifNo,
                        MemberID = meta.MemberId,
                        MemberCode = meta.MemberCode,
                        BorrowerName = meta.BorrowerName,
                        CustomerMobile = meta.Mobile,
                        CustomerAddress = meta.Address,
                        BranchName = app.Branch?.BranchName ?? branchName,
                        LoanRateName = !string.IsNullOrWhiteSpace(lr?.ShortName) ? lr!.ShortName! : (lr?.LoanType ?? "सोनेतारण कर्जे"),
                        InterestRate = app.InterestRate,
                        DurationMonths = app.DurationMonths,
                        OrnamentName = !string.IsNullOrWhiteSpace(app.SecurityDetails)
                            ? app.SecurityDetails!
                            : "सोने तारण अर्ज (वाटप व दागिना तपशील बाकी)",
                        EstimatedValue = 0,
                        NetWeight = 0,
                        GrossWeight = 0,
                        Quantity = 0,
                        Purity = 0,
                        GoldRatePerGram = 0,
                        ValuerName = null,
                        ValuerValuation = 0,
                        ValuationReceiptNo = null,
                        ValuationDate = null,
                        ImagePath = null,
                        Remarks = app.SecurityDetails,
                        SecurityDetails = app.SecurityDetails,
                        SecurityValue = app.SecurityValue,
                        IsCollateralDetailPending = true,
                        VoucherStatus = "PendingDisbursement",
                        LoanStatus = string.Equals(app.SanctionStatus, "Sanctioned", StringComparison.OrdinalIgnoreCase) ? "Pending Disbursement" : "Pending Sanction",
                        SanctionedAmount = (app.SanctionedAmount.HasValue && app.SanctionedAmount.Value > 0) ? app.SanctionedAmount.Value : app.RequestedAmount,
                        PrincipalBalance = (app.SanctionedAmount.HasValue && app.SanctionedAmount.Value > 0) ? app.SanctionedAmount.Value : app.RequestedAmount,
                        LoanDisbursementDate = app.SanctionDate ?? app.ApplicationDate
                    });
                }
            }

            var comparer = new AlphanumericComparer();
            items = items
                .OrderBy(i => i.LoanAccountID > 0 ? 0 : 1)
                .ThenBy(i => !string.IsNullOrWhiteSpace(i.LegacyAccountNumber) ? i.LegacyAccountNumber : i.LoanAccountNo, comparer)
                .ThenBy(i => i.LoanAccountNo, comparer)
                .ThenBy(i => i.IsCollateralDetailPending ? 1 : 0)
                .ThenBy(i => i.GoldLoanDetailID)
                .ToList();

            var accountTotals = new Dictionary<string, (decimal Sanctioned, decimal Balance)>();
            static (int Quantity, decimal NetWeight, decimal GrossWeight, decimal EstimatedValue, decimal ValuerValuation, string? ValuerName) ParseGoldSecuritySummary(string? securityDetails, decimal securityValue)
            {
                int qty = 0;
                decimal netWt = 0m;
                decimal grossWt = 0m;
                decimal sysVal = 0m;
                decimal valuerVal = 0m;
                string? valuerName = null;

                if (!string.IsNullOrWhiteSpace(securityDetails))
                {
                    var normalizedChars = securityDetails.Select(ch =>
                        (ch >= '\u0966' && ch <= '\u096F') ? (char)('0' + (ch - '\u0966')) : ch
                    ).ToArray();
                    string norm = new string(normalizedChars);

                    static decimal ParseDec(string raw)
                    {
                        if (string.IsNullOrWhiteSpace(raw)) return 0m;
                        string cleaned = raw.Replace(",", "").Trim();
                        return decimal.TryParse(cleaned, System.Globalization.NumberStyles.Any, System.Globalization.CultureInfo.InvariantCulture, out var d) ? d : 0m;
                    }

                    var qtyMatch = System.Text.RegularExpressions.Regex.Match(norm, @"(\d+)\s*नग");
                    if (!qtyMatch.Success)
                    {
                        qtyMatch = System.Text.RegularExpressions.Regex.Match(norm, @"(\d+)\s*जिन्नस");
                    }
                    if (qtyMatch.Success && int.TryParse(qtyMatch.Groups[1].Value, out int parsedQty) && parsedQty > 0)
                    {
                        qty = parsedQty;
                    }

                    var netMatch = System.Text.RegularExpressions.Regex.Match(
                        norm,
                        @"(?:निव्वळ\s*वजन|शुद्ध\s*वजन|शुध्द\s*वजन|net\s*weight|वजन)\s*[:\-]?\s*([\d,]+(?:\.\d+)?)",
                        System.Text.RegularExpressions.RegexOptions.IgnoreCase);
                    if (netMatch.Success)
                    {
                        netWt = ParseDec(netMatch.Groups[1].Value);
                    }

                    var grossMatch = System.Text.RegularExpressions.Regex.Match(
                        norm,
                        @"(?:ग्रॉस\s*वजन|एकूण\s*वजन|gross\s*weight)\s*[:\-]?\s*([\d,]+(?:\.\d+)?)",
                        System.Text.RegularExpressions.RegexOptions.IgnoreCase);
                    if (grossMatch.Success)
                    {
                        grossWt = ParseDec(grossMatch.Groups[1].Value);
                    }
                    if (grossWt <= 0m && netWt > 0m)
                    {
                        grossWt = netWt;
                    }

                    var sysValMatch = System.Text.RegularExpressions.Regex.Match(
                        norm,
                        @"सिस्टीम\s*मूल्यांकन\s*[:\-]?\s*₹?\s*([\d,]+(?:\.\d+)?)",
                        System.Text.RegularExpressions.RegexOptions.IgnoreCase);
                    if (sysValMatch.Success)
                    {
                        sysVal = ParseDec(sysValMatch.Groups[1].Value);
                    }

                    var valuerValMatch = System.Text.RegularExpressions.Regex.Match(
                        norm,
                        @"(?:सोनाराचे\s*मूल्यांकन|व्हॅल्यूअर\s*मूल्यांकन|सोनार\s*मूल्यांकन)\s*[:\-]?\s*₹?\s*([\d,]+(?:\.\d+)?)",
                        System.Text.RegularExpressions.RegexOptions.IgnoreCase);
                    if (valuerValMatch.Success)
                    {
                        valuerVal = ParseDec(valuerValMatch.Groups[1].Value);
                    }
                    else
                    {
                        var genericValMatch = System.Text.RegularExpressions.Regex.Match(
                            norm,
                            @"मूल्यांकन\s*[:\-]?\s*₹?\s*([\d,]+(?:\.\d+)?)",
                            System.Text.RegularExpressions.RegexOptions.IgnoreCase);
                        if (genericValMatch.Success)
                        {
                            valuerVal = ParseDec(genericValMatch.Groups[1].Value);
                        }
                    }

                    var valuerNameMatch = System.Text.RegularExpressions.Regex.Match(
                        securityDetails,
                        @"(?:सोनार|व्हॅल्यूअर|valuer)\s*[:\-]\s*([^|,;\r\n]+)",
                        System.Text.RegularExpressions.RegexOptions.IgnoreCase);
                    if (valuerNameMatch.Success)
                    {
                        string extractedName = valuerNameMatch.Groups[1].Value.Trim();
                        if (!string.IsNullOrWhiteSpace(extractedName))
                        {
                            valuerName = extractedName;
                        }
                    }
                }

                decimal finalValuerVal = securityValue > 0m
                    ? securityValue
                    : (valuerVal > 0m ? valuerVal : sysVal);
                decimal finalSysVal = sysVal > 0m ? sysVal : finalValuerVal;

                return (qty, netWt, grossWt, finalSysVal, finalValuerVal, valuerName);
            }

            // Enrich pending Gold Loan rows using SecurityDetails / SecurityValue (including linked LoanApplication fallback)
            var pendingAppIds = items
                .Where(i => i.IsCollateralDetailPending && i.LoanApplicationID.HasValue && i.LoanApplicationID.Value > 0)
                .Select(i => i.LoanApplicationID!.Value)
                .Distinct()
                .ToList();

            Dictionary<int, (string? SecurityDetails, decimal SecurityValue)> appSecLookup = new();
            if (pendingAppIds.Count > 0)
            {
                var appSecRows = await _context.LoanApplications
                    .AsNoTracking()
                    .Where(a => pendingAppIds.Contains(a.LoanApplicationID))
                    .Select(a => new { a.LoanApplicationID, a.SecurityDetails, a.SecurityValue })
                    .ToListAsync();
                foreach (var row in appSecRows)
                {
                    appSecLookup[row.LoanApplicationID] = (row.SecurityDetails, row.SecurityValue);
                }
            }

            foreach (var pendingItem in items.Where(i => i.IsCollateralDetailPending))
            {
                if (pendingItem.LoanApplicationID.HasValue &&
                    appSecLookup.TryGetValue(pendingItem.LoanApplicationID.Value, out var appSec))
                {
                    if (string.IsNullOrWhiteSpace(pendingItem.SecurityDetails) && !string.IsNullOrWhiteSpace(appSec.SecurityDetails))
                    {
                        pendingItem.SecurityDetails = appSec.SecurityDetails;
                        pendingItem.Remarks = appSec.SecurityDetails;
                        pendingItem.OrnamentName = appSec.SecurityDetails;
                    }
                    if (pendingItem.SecurityValue <= 0m && appSec.SecurityValue > 0m)
                    {
                        pendingItem.SecurityValue = appSec.SecurityValue;
                    }
                }

                var parsed = ParseGoldSecuritySummary(pendingItem.SecurityDetails, pendingItem.SecurityValue);
                if (parsed.Quantity > 0) pendingItem.Quantity = parsed.Quantity;
                if (parsed.NetWeight > 0m) pendingItem.NetWeight = parsed.NetWeight;
                if (parsed.GrossWeight > 0m) pendingItem.GrossWeight = parsed.GrossWeight;
                if (parsed.EstimatedValue > 0m) pendingItem.EstimatedValue = parsed.EstimatedValue;
                if (parsed.ValuerValuation > 0m) pendingItem.ValuerValuation = parsed.ValuerValuation;
                if (pendingItem.SecurityValue <= 0m && parsed.ValuerValuation > 0m)
                {
                    pendingItem.SecurityValue = parsed.ValuerValuation;
                }
                if (string.IsNullOrWhiteSpace(pendingItem.ValuerName) && !string.IsNullOrWhiteSpace(parsed.ValuerName))
                {
                    pendingItem.ValuerName = parsed.ValuerName;
                }
            }

            var pendingCollateralKeys = new HashSet<string>();

            for (int idx = 0; idx < items.Count; idx++)
            {
                var item = items[idx];
                item.SrNo = idx + 1;

                string accKey = item.LoanAccountID > 0
                    ? $"ACC_{item.LoanAccountID}"
                    : $"APP_{item.LoanApplicationID ?? item.SrNo}";

                if (!accountTotals.ContainsKey(accKey))
                {
                    accountTotals[accKey] = (item.SanctionedAmount, item.PrincipalBalance);
                }

                if (item.IsCollateralDetailPending)
                {
                    pendingCollateralKeys.Add(accKey);
                }
            }

            var response = new GoldJewelryReportResponseDto
            {
                SansthaInfo = sanstha,
                ReportDate = (asOfDate ?? DateTime.Today).ToString("dd/MM/yyyy"),
                BranchName = branchName,
                Items = items,
                TotalEstimatedValue = items.Sum(i => i.EstimatedValue),
                TotalValuerValuation = items.Sum(i => i.ValuerValuation > 0 ? i.ValuerValuation : i.EstimatedValue),
                TotalNetWeight = items.Sum(i => i.NetWeight),
                TotalGrossWeight = items.Sum(i => i.GrossWeight),
                TotalQuantity = items.Sum(i => i.Quantity),
                TotalAccountsCount = accountTotals.Count,
                PendingCollateralAccountsCount = pendingCollateralKeys.Count,
                TotalSanctionedAmount = accountTotals.Values.Sum(x => x.Sanctioned),
                TotalPrincipalBalance = accountTotals.Values.Sum(x => x.Balance)
            };

            return Ok(response);
        }
        // GET: api/Reports/CustomerListReport
        [HttpGet("CustomerListReport")]
        public async Task<ActionResult<CustomerReportResponseDto>> GetCustomerListReport(
            [FromQuery] int? branchId = null,
            [FromQuery] string? customerType = null,
            [FromQuery] string? kycStatus = null,
            [FromQuery] string? status = null,
            [FromQuery] DateTime? fromDate = null,
            [FromQuery] DateTime? toDate = null,
            [FromQuery] string? search = null)
        {
            try
            {
                toDate = UserContextExtensions.ResolveReportUpperBoundToday(toDate);

                var query = _context.Customers
                    .AsNoTracking()
                    .Include(c => c.Branch)
                    .Where(c => !c.IsDeleted)
                    .AsQueryable();

                if (branchId.HasValue && branchId.Value > 0)
                {
                    query = query.Where(c => c.BranchID == branchId.Value);
                }

                if (!string.IsNullOrWhiteSpace(customerType) && customerType != "सर्व" && customerType != "All")
                {
                    query = query.Where(c => c.CustomerType == customerType);
                }

                if (!string.IsNullOrWhiteSpace(kycStatus) && kycStatus != "सर्व" && kycStatus != "All")
                {
                    if (kycStatus == "Pending" || kycStatus == "अपूर्ण")
                    {
                        query = query.Where(c => c.KYCStatus == "Pending" || c.KYCStatus == "अपूर्ण" || string.IsNullOrEmpty(c.KYCStatus));
                    }
                    else if (kycStatus == "Verified" || kycStatus == "पूर्ण")
                    {
                        query = query.Where(c => c.KYCStatus == "Verified" || c.KYCStatus == "पूर्ण");
                    }
                    else
                    {
                        query = query.Where(c => c.KYCStatus == kycStatus);
                    }
                }

                if (!string.IsNullOrWhiteSpace(status) && status != "सर्व" && status != "All")
                {
                    query = query.Where(c => c.Status == status);
                }

                if (fromDate.HasValue)
                {
                    var from = fromDate.Value.Date;
                    query = query.Where(c => c.RegistrationDate >= from);
                }

                if (toDate.HasValue)
                {
                    var to = toDate.Value.Date.AddDays(1).AddTicks(-1);
                    query = query.Where(c => c.RegistrationDate <= to);
                }

                if (!string.IsNullOrWhiteSpace(search))
                {
                    string s = search.Trim().ToLower();
                    query = query.Where(c => (c.FirstName != null && c.FirstName.ToLower().Contains(s)) ||
                                             (c.LastName != null && c.LastName.ToLower().Contains(s)) ||
                                             (c.FirstNameEng != null && c.FirstNameEng.ToLower().Contains(s)) ||
                                             (c.LastNameEng != null && c.LastNameEng.ToLower().Contains(s)) ||
                                             (c.CIFNo != null && c.CIFNo.ToLower().Contains(s)) ||
                                             (c.LegacyCustomerNo != null && c.LegacyCustomerNo.ToLower().Contains(s)) ||
                                             (c.MobileNo != null && c.MobileNo.Contains(s)) ||
                                             (c.AadhaarNo != null && c.AadhaarNo.Contains(s)) ||
                                             (c.Village != null && c.Village.ToLower().Contains(s)));
                }

                var customerList = await query
                    .OrderBy(c => c.CustomerID)
                    .ToListAsync();

                // Calculate summary counts
                int total = customerList.Count;
                int active = customerList.Count(c => c.Status == "Active");
                int inactive = customerList.Count(c => c.Status != "Active");
                int kycVerified = customerList.Count(c => c.KYCStatus == "Verified" || c.KYCStatus == "पूर्ण");
                int kycPending = total - kycVerified;
                int individual = customerList.Count(c => string.Equals(c.CustomerType, "Individual", StringComparison.OrdinalIgnoreCase) || string.Equals(c.CustomerType, "वैयक्तिक", StringComparison.OrdinalIgnoreCase));
                int commercial = total - individual;

                var rows = new List<CustomerReportRowDto>();
                int srNo = 1;

                foreach (var c in customerList)
                {
                    string fullName = $"{c.FirstName} {c.MiddleName} {c.LastName}".Trim().Replace("  ", " ");
                    string fullNameEng = $"{c.FirstNameEng} {c.MiddleNameEng} {c.LastNameEng}".Trim().Replace("  ", " ");

                    rows.Add(new CustomerReportRowDto
                    {
                        SrNo = srNo++,
                        CustomerID = c.CustomerID,
                        CIFNo = c.CIFNo ?? string.Empty,
                        LegacyCustomerNo = c.LegacyCustomerNo,
                        FullName = fullName,
                        FullNameEng = string.IsNullOrWhiteSpace(fullNameEng) ? null : fullNameEng,
                        MobileNo = c.MobileNo,
                        Email = c.Email,
                        Address = c.Address,
                        Village = c.Village,
                        Taluka = c.Taluka,
                        District = c.District,
                        CustomerType = c.CustomerType ?? "Individual",
                        KYCStatus = string.IsNullOrWhiteSpace(c.KYCStatus) ? "Pending" : c.KYCStatus,
                        AadhaarNoMasked = MaskAadhaar(c.AadhaarNo),
                        PANNo = string.IsNullOrWhiteSpace(c.PANNo) ? "-" : c.PANNo,
                        Gender = c.Gender,
                        BirthDate = c.BirthDate,
                        RegistrationDate = c.RegistrationDate,
                        BranchID = c.BranchID,
                        BranchName = c.Branch?.BranchName ?? "शाखा",
                        Status = c.Status ?? "Active",
                        RiskCategory = c.RiskCategory ?? "Low"
                    });
                }

                var response = new CustomerReportResponseDto
                {
                    TotalCustomers = total,
                    ActiveCustomers = active,
                    InactiveCustomers = inactive,
                    KycVerifiedCount = kycVerified,
                    KycPendingCount = kycPending,
                    IndividualCount = individual,
                    CommercialCount = commercial,
                    Rows = rows
                };

                return Ok(response);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "खातेदार यादी अहवाल तयार करताना त्रुटी आली.", error = ex.Message });
            }
        }

        // GET: api/Reports/CustomerOpeningBalanceLedgers
        [HttpGet("CustomerOpeningBalanceLedgers")]
        public async Task<ActionResult<IEnumerable<LedgerOptionWithEntryDto>>> GetCustomerOpeningBalanceLedgers([FromQuery] string? sourceModule = "CustomerOpeningBalance")
        {
            try
            {
                var query = _context.CustomerOpeningBalances
                    .AsNoTracking()
                    .Include(b => b.Ledger)
                    .AsQueryable();

                if (!string.IsNullOrWhiteSpace(sourceModule) && sourceModule != "all")
                {
                    query = query.Where(b => b.SourceModule == sourceModule);
                }

                var distinctLedgersWithBalances = await query
                    .GroupBy(b => new 
                    { 
                        b.LedgerID, 
                        LedgerName = b.Ledger != null ? b.Ledger.LedgerName : "इतर लेजर", 
                        AccountType = (b.Ledger != null && b.Ledger.AccountType != null) ? b.Ledger.AccountType : "" 
                    })
                    .Select(g => new LedgerOptionWithEntryDto
                    {
                        LedgerID = g.Key.LedgerID,
                        LedgerName = g.Key.LedgerName,
                        AccountType = g.Key.AccountType ?? "",
                        EntryCount = g.Count(),
                        TotalDebit = g.Where(x => x.BalanceType == "Dr").Sum(x => x.Amount),
                        TotalCredit = g.Where(x => x.BalanceType == "Cr").Sum(x => x.Amount),
                        NetBalance = Math.Abs(g.Where(x => x.BalanceType == "Dr").Sum(x => x.Amount) - g.Where(x => x.BalanceType == "Cr").Sum(x => x.Amount)),
                        NetBalanceType = g.Where(x => x.BalanceType == "Dr").Sum(x => x.Amount) >= g.Where(x => x.BalanceType == "Cr").Sum(x => x.Amount) ? "Dr" : "Cr"
                    })
                    .OrderBy(l => l.LedgerName)
                    .ToListAsync();

                return Ok(distinctLedgersWithBalances);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "लेजर यादी लोड करताना त्रुटी आली.", error = ex.Message });
            }
        }

        // GET: api/Reports/CustomerOpeningBalanceReport
        [HttpGet("CustomerOpeningBalanceReport")]
        public async Task<ActionResult<CustomerOpeningBalanceReportDto>> GetCustomerOpeningBalanceReport(
            [FromQuery] int? ledgerId = null,
            [FromQuery] string? balanceType = null,
            [FromQuery] string? search = null,
            [FromQuery] int? branchId = null,
            [FromQuery] string? sourceModule = "CustomerOpeningBalance",
            [FromQuery] DateTime? asOfDate = null)
        {
            try
            {
                DateTime? sessionCutoffEnd = DateTime.SpecifyKind(UserContextExtensions.ResolveReportUpperBoundToday(asOfDate).AddDays(1).AddTicks(-1), DateTimeKind.Unspecified);

                var query = _context.CustomerOpeningBalances
                    .AsNoTracking()
                    .Include(b => b.Customer)
                        .ThenInclude(c => c!.MemberProfile)
                    .Include(b => b.Customer)
                        .ThenInclude(c => c!.Branch)
                    .Include(b => b.Ledger)
                    .AsQueryable();

                if (!string.IsNullOrWhiteSpace(sourceModule) && sourceModule != "all")
                {
                    query = query.Where(b => b.SourceModule == sourceModule);
                }

                if (ledgerId.HasValue && ledgerId.Value > 0)
                {
                    query = query.Where(b => b.LedgerID == ledgerId.Value);
                }

                if (!string.IsNullOrWhiteSpace(balanceType) && balanceType != "सर्व" && balanceType != "All")
                {
                    query = query.Where(b => b.BalanceType == balanceType);
                }

                if (branchId.HasValue && branchId.Value > 0)
                {
                    query = query.Where(b => b.Customer != null && b.Customer.BranchID == branchId.Value);
                }
                if (sessionCutoffEnd.HasValue)
                {
                    query = query.Where(b => b.Customer != null && b.Customer.RegistrationDate <= sessionCutoffEnd.Value);
                }

                var list = await query.ToListAsync();

                if (!string.IsNullOrWhiteSpace(search))
                {
                    var term = search.Trim().ToLower();
                    list = list.Where(b =>
                    {
                        var cust = b.Customer;
                        if (cust == null) return false;
                        var fullName = $"{cust.FirstName} {cust.MiddleName} {cust.LastName}".ToLower();
                        var cif = (cust.CIFNo ?? "").ToLower();
                        var mob = (cust.MobileNo ?? "").ToLower();
                        var mem = (cust.MemberProfile?.MemberCode ?? cust.MemberProfile?.LegacyMemberNo ?? "").ToLower();
                        var ledger = (b.Ledger?.LedgerName ?? "").ToLower();
                        return fullName.Contains(term) || cif.Contains(term) || mob.Contains(term) || mem.Contains(term) || ledger.Contains(term);
                    }).ToList();
                }

                list = list.OrderBy(b => b.Ledger != null ? b.Ledger.LedgerName : "")
                           .ThenBy(b => b.Customer != null ? (b.Customer.CIFNo ?? "") : "", new AlphanumericComparer())
                           .ToList();

                var rows = new List<CustomerOpeningBalanceRowDto>();
                int sr = 1;
                foreach (var item in list)
                {
                    var cust = item.Customer;
                    var fullName = cust != null 
                        ? string.Join(" ", new[] { cust.FirstName, cust.MiddleName, cust.LastName }.Where(s => !string.IsNullOrWhiteSpace(s))).Trim()
                        : "अज्ञात खातेदार";

                    rows.Add(new CustomerOpeningBalanceRowDto
                    {
                        SrNo = sr++,
                        CustomerOpeningBalanceID = item.CustomerOpeningBalanceID,
                        CustomerID = item.CustomerID,
                        CIFNo = cust?.CIFNo ?? string.Empty,
                        LegacyCustomerNo = cust?.LegacyCustomerNo,
                        MemberNo = cust?.MemberProfile?.MemberCode ?? cust?.MemberProfile?.LegacyMemberNo,
                        CustomerName = fullName,
                        MobileNo = cust?.MobileNo,
                        Village = cust?.Village,
                        Address = cust?.Address,
                        LedgerID = item.LedgerID,
                        LedgerName = item.Ledger?.LedgerName ?? "लेजर",
                        Amount = item.Amount,
                        BalanceType = item.BalanceType ?? "Dr",
                        CreatedOn = item.CreatedOn
                    });
                }

                decimal totalDebit = rows.Sum(r => r.DebitAmount);
                decimal totalCredit = rows.Sum(r => r.CreditAmount);
                decimal netBalance = Math.Abs(totalDebit - totalCredit);
                string netType = totalDebit >= totalCredit ? "Dr" : "Cr";

                string selectedLedgerName = "सर्व नोंदी असलेले लेजर्स";
                if (ledgerId.HasValue && ledgerId.Value > 0)
                {
                    var ledgerObj = await _context.Ledgers.FindAsync(ledgerId.Value);
                    if (ledgerObj != null)
                    {
                        selectedLedgerName = ledgerObj.LedgerName;
                    }
                }

                var response = new CustomerOpeningBalanceReportDto
                {
                    SelectedLedgerId = ledgerId,
                    SelectedLedgerName = selectedLedgerName,
                    TotalCustomers = rows.Count,
                    TotalDebit = totalDebit,
                    TotalCredit = totalCredit,
                    NetBalance = netBalance,
                    NetBalanceType = netType,
                    Rows = rows
                };

                return Ok(response);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "खातेदार आरंभी शिल्लक अहवाल तयार करताना त्रुटी आली.", error = ex.Message });
            }
        }

        // =========================================================================
        // FD REPORTS (मुदत ठेव अहवाल - नोंदवही, बाकी, मुदतपूर्ती देय, खातावणी, स्थलांतरित यादी)
        // =========================================================================

        private async Task AutoHealDuplicateMigratedAccountsAsync(int? targetBranchId)
        {
            try
            {
                var query = _context.FdAccounts.Where(f => f.IsLegacyAccount);
                if (targetBranchId.HasValue && targetBranchId.Value > 0)
                {
                    query = query.Where(f => f.BranchID == targetBranchId.Value);
                }

                var legacyAccounts = await query.ToListAsync();
                if (!legacyAccounts.Any()) return;

                var duplicateGroups = legacyAccounts
                    .GroupBy(f => new { f.BranchID, f.AccountNo })
                    .Where(g => g.Count() > 1)
                    .ToList();

                if (!duplicateGroups.Any()) return;

                var branchIds = duplicateGroups.Select(g => g.Key.BranchID).Distinct().ToList();

                foreach (var bId in branchIds)
                {
                    var branch = await _context.Branches.FindAsync(bId);
                    string branchPrefix = branch != null && !string.IsNullOrWhiteSpace(branch.BranchCode) ? branch.BranchCode : "001";

                    var seq = await _context.FdAccountSequences
                        .FirstOrDefaultAsync(s => s.BranchID == bId && s.ProductType == "FD");
                    if (seq == null)
                    {
                        seq = new FdAccountSequence { BranchID = bId, ProductType = "FD", CurrentValue = 0 };
                        _context.FdAccountSequences.Add(seq);
                        await _context.SaveChangesAsync();
                    }

                    var allBranchLegacy = await _context.FdAccounts
                        .Where(f => f.BranchID == bId && f.IsLegacyAccount)
                        .OrderBy(f => f.OpeningDate)
                        .ThenBy(f => f.FdAccountID)
                        .ToListAsync();

                    var seenNumbers = new HashSet<string>();

                    foreach (var acc in allBranchLegacy)
                    {
                        if (seenNumbers.Contains(acc.AccountNo))
                        {
                            do
                            {
                                seq.CurrentValue += 1;
                                string raw14 = Helpers.AccountNumberHelper.Generate14DigitAccountNo(bId, 401, seq.CurrentValue);
                                acc.AccountNo = Helpers.AccountNumberHelper.Format14Digit(raw14);
                            }
                            while (await _context.FdAccounts.AnyAsync(a => a.BranchID == bId && a.AccountNo == acc.AccountNo));

                            seenNumbers.Add(acc.AccountNo);

                            // Dedicated opening voucher for this re-sequenced account
                            var newVoucherNo = $"JV-FD-OP-{acc.AccountNo}";
                            var vch = await _context.Vouchers.FirstOrDefaultAsync(v => v.VoucherNo == newVoucherNo);
                            if (vch == null)
                            {
                                vch = new Voucher
                                {
                                    BranchID = acc.BranchID,
                                    VoucherNo = newVoucherNo,
                                    VoucherDate = acc.OpeningDate,
                                    VoucherType = "Journal",
                                    TotalAmount = acc.DepositAmount,
                                    Narration = $"मुदत ठेव आरंभिक शिल्लक स्थलांतर (FD Opening Balance Migration): {acc.AccountNo} (जुना क्र. {acc.LegacyAccountNumber})",
                                    Status = "Approved",
                                    ApprovedBy = acc.CreatedBy > 0 ? acc.CreatedBy : 1,
                                    ApprovedOn = DateTime.Now,
                                    CreatedBy = acc.CreatedBy > 0 ? acc.CreatedBy : 1,
                                    CreatedOn = DateTime.Now
                                };
                                _context.Vouchers.Add(vch);
                                await _context.SaveChangesAsync();
                            }

                            // Re-link ONLY Opening transactions to the opening voucher (NEVER overwrite Closure/Renewal/Accrual/MIS VoucherIDs!)
                            var txs = await _context.FdTransactions
                                .Where(t => t.FdAccountID == acc.FdAccountID && t.TransactionType == "Opening")
                                .ToListAsync();
                            foreach (var tx in txs)
                            {
                                tx.VoucherID = vch.VoucherID;
                            }
                        }
                        else
                        {
                            seenNumbers.Add(acc.AccountNo);
                            var digitsOnly = new string((acc.AccountNo ?? "").Where(char.IsDigit).ToArray());
                            if (digitsOnly.Length == 14)
                            {
                                string seqPart = digitsOnly.Substring(6, 7);
                                if (int.TryParse(seqPart, out int sVal) && sVal > seq.CurrentValue) seq.CurrentValue = sVal;
                            }
                            else
                            {
                                var match = System.Text.RegularExpressions.Regex.Match(acc.AccountNo, @"-FD-(\d+)$");
                                if (match.Success && int.TryParse(match.Groups[1].Value, out int curSeq))
                                {
                                    if (curSeq > seq.CurrentValue) seq.CurrentValue = curSeq;
                                }
                            }
                        }
                    }

                    await _context.SaveChangesAsync();
                }
            }
            catch (Exception ex)
            {
                Console.WriteLine($"[AutoHeal] Warning: failed to auto-heal duplicate FD account numbers: {ex.Message}");
            }
        }

        // GET: api/Reports/fd-migrated (स्थलांतरित मुदत ठेव यादी अहवाल - Strict Customer-First Architecture)
        [HttpGet("fd-migrated")]
        public async Task<IActionResult> GetFdMigratedReport(
            [FromQuery] int? branchID,
            [FromQuery] DateTime? fromDate,
            [FromQuery] DateTime? toDate,
            [FromQuery] int? fdSchemeID,
            [FromQuery] DateTime? asOfDate = null,
            [FromQuery] bool onlyLiveAsOfDate = false)
        {
            try
            {
                // Strictly Read-Only GET report (do NOT mutate FdAccounts/Vouchers/FdTransactions inside GET)
                toDate = UserContextExtensions.ResolveReportUpperBoundToday(toDate);
                Dictionary<int, DateTime?>? liveExitMap = null;
                List<int>? liveIdsAsOf = null;
                DateTime? effectiveAsOf = (asOfDate.HasValue && asOfDate.Value.Year >= 1900)
                    ? UserContextExtensions.CapAtRealToday(asOfDate.Value)
                    : toDate;

                if (onlyLiveAsOfDate && effectiveAsOf.HasValue)
                {
                    var snapshots = await Helpers.FdDepositQueryHelper.GetLiveFdSnapshotsAsOfAsync(
                        _context, effectiveAsOf.Value, branchID, forceAsOfEvaluation: true);
                    liveExitMap = snapshots.ToDictionary(s => s.FdAccountID, s => s.ExitDate);
                    liveIdsAsOf = snapshots.Select(s => s.FdAccountID).ToList();
                }

                var query = _context.FdAccounts
                    .AsNoTracking()
                    .Include(f => f.Branch)
                    .Include(f => f.Customer)
                    .Include(f => f.FdScheme)
                    .Where(f => f.IsLegacyAccount)
                    .AsQueryable();

                if (liveIdsAsOf != null)
                {
                    query = query.Where(f => liveIdsAsOf.Contains(f.FdAccountID));
                }

                if (branchID.HasValue && branchID.Value > 0)
                    query = query.Where(f => f.BranchID == branchID.Value);

                if (fdSchemeID.HasValue && fdSchemeID.Value > 0)
                    query = query.Where(f => f.FdSchemeID == fdSchemeID.Value);

                if (fromDate.HasValue)
                    query = query.Where(f => f.OpeningDate >= fromDate.Value.Date);

                if (toDate.HasValue)
                    query = query.Where(f => f.OpeningDate <= toDate.Value.Date.AddDays(1).AddTicks(-1));
                else if (!onlyLiveAsOfDate && effectiveAsOf.HasValue)
                    query = query.Where(f => f.OpeningDate <= effectiveAsOf.Value.AddDays(1).AddTicks(-1));

                var rawMigrated = await query
                    .OrderBy(f => f.AccountNo)
                    .ThenBy(f => f.FdAccountID)
                    .ToListAsync();

                var accounts = rawMigrated.Select(f =>
                {
                    DateTime? exitDate = (liveExitMap != null && liveExitMap.TryGetValue(f.FdAccountID, out var ex)) ? ex : null;
                    string statusDisplay = (onlyLiveAsOfDate && effectiveAsOf.HasValue)
                        ? (f.MaturityDate.Date <= effectiveAsOf.Value ? "Matured" : "Active")
                        : (f.Status ?? "Active");

                    return new
                    {
                        f.FdAccountID,
                        f.FdSchemeID,
                        SchemeCode = f.FdScheme != null ? f.FdScheme.SchemeCode : "",
                        f.BranchID,
                        BranchName = f.Branch != null ? f.Branch.BranchName : "मुख्य शाखा",
                        CustomerID = f.CustomerID,
                        CIFNo = f.Customer != null ? f.Customer.CIFNo : "",
                        CustomerName = f.Customer != null ? (f.Customer.FirstName + " " + (string.IsNullOrEmpty(f.Customer.MiddleName) ? "" : f.Customer.MiddleName + " ") + f.Customer.LastName).Trim() : "",
                        MemberID = (int?)null,
                        MemberCode = f.Customer != null ? f.Customer.CIFNo : "",
                        MemberName = f.Customer != null ? (f.Customer.FirstName + " " + (string.IsNullOrEmpty(f.Customer.MiddleName) ? "" : f.Customer.MiddleName + " ") + f.Customer.LastName).Trim() : "",
                        f.AccountNo,
                        f.LegacyAccountNumber,
                        IsLegacyAccount = true,
                        SchemeName = f.FdScheme != null ? f.FdScheme.SchemeName : "मुदत ठेव योजना",
                        OpeningDate = f.OpeningDate.ToString("yyyy-MM-dd"),
                        DurationType = f.DurationType ?? "Months",
                        f.DurationValue,
                        f.DurationInDays,
                        f.DepositAmount,
                        f.InterestRate,
                        MaturityDate = f.MaturityDate.ToString("yyyy-MM-dd"),
                        MaturityAmount = f.MaturityAmount > 0 ? f.MaturityAmount : (decimal?)(f.DepositAmount + f.LegacyAccruedInt),
                        f.LegacyAccruedInt,
                        LastInterestPostingDate = f.LastInterestPostingDate.HasValue ? f.LastInterestPostingDate.Value.ToString("yyyy-MM-dd") : null,
                        f.NomineeName,
                        f.NomineeRelation,
                        f.Remarks,
                        Status = statusDisplay,
                        CurrentStatus = f.Status ?? "Active",
                        ExitDate = exitDate.HasValue ? exitDate.Value.ToString("yyyy-MM-dd") : null
                    };
                }).ToList();

                return Ok(accounts);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "स्थलांतरित मुदत ठेव अहवाल लोड करताना त्रुटी आली.", error = ex.Message });
            }
        }

        // GET: api/Reports/investment-renewed (गुंतवणूक नूतनीकरण अहवाल - Old Investment -> Interest & TDS -> New Investment)
        [HttpGet("investment-renewed")]
        public async Task<IActionResult> GetInvestmentRenewedReport(
            [FromQuery] int? branchID,
            [FromQuery] int? institutionID,
            [FromQuery] int? schemeID,
            [FromQuery] DateTime? fromDate,
            [FromQuery] DateTime? toDate,
            [FromQuery] string? renewalType = "ALL",
            [FromQuery] string? passingStatus = "ALL")
        {
            try
            {
                toDate = UserContextExtensions.ResolveReportUpperBoundToday(toDate);
                bool isHoRole = User.IsHeadOfficeAdmin() ||
                                User?.IsInRole("Admin") == true ||
                                User?.IsInRole("SuperAdmin") == true ||
                                User?.IsInRole("Super Admin") == true ||
                                User?.IsInRole("HeadOffice") == true ||
                                User?.IsInRole("HO_Manager") == true ||
                                User?.IsInRole("HO Manager") == true;

                int? effectiveBranchId = branchID;
                if (!isHoRole)
                {
                    var claimBranch = User?.FindFirst("BranchID")?.Value ?? User?.FindFirst("DefaultBranchID")?.Value;
                    if (int.TryParse(claimBranch, out int userBranchId) && userBranchId > 0)
                    {
                        effectiveBranchId = userBranchId;
                    }
                }

                var query = _context.InvestmentRenewals
                    .AsNoTracking()
                    .Include(r => r.Branch)
                    .Include(r => r.OldInvestmentAccount)
                        .ThenInclude(a => a!.InvestmentInstitution)
                    .Include(r => r.OldInvestmentAccount)
                        .ThenInclude(a => a!.InvestmentScheme)
                    .Include(r => r.NewInvestmentAccount)
                        .ThenInclude(a => a!.InvestmentInstitution)
                    .Include(r => r.NewInvestmentAccount)
                        .ThenInclude(a => a!.InvestmentScheme)
                    .Include(r => r.Voucher)
                        .ThenInclude(v => v!.VoucherDetails)
                            .ThenInclude(vd => vd.Ledger)
                    .AsQueryable();

                if (effectiveBranchId.HasValue && effectiveBranchId.Value > 0)
                {
                    query = query.Where(r => r.BranchID == effectiveBranchId.Value);
                }

                if (fromDate.HasValue)
                {
                    query = query.Where(r => r.RenewalDate >= fromDate.Value.Date);
                }

                if (toDate.HasValue)
                {
                    query = query.Where(r => r.RenewalDate <= toDate.Value.Date.AddDays(1).AddTicks(-1));
                }

                var renewals = await query
                    .OrderBy(r => r.RenewalDate)
                    .ThenBy(r => r.RenewalID)
                    .ToListAsync();

                var rows = new List<object>();

                foreach (var ren in renewals)
                {
                    var oldAcc = ren.OldInvestmentAccount;
                    var newAcc = ren.NewInvestmentAccount;
                    if (oldAcc == null || newAcc == null)
                    {
                        continue;
                    }

                    if (ren.Voucher != null &&
                        (string.Equals(ren.Voucher.Status, "Rejected", StringComparison.OrdinalIgnoreCase) ||
                         string.Equals(ren.Voucher.Status, "Cancelled", StringComparison.OrdinalIgnoreCase)))
                    {
                        continue;
                    }

                    if (institutionID.HasValue && institutionID.Value > 0 &&
                        newAcc.InvestmentInstitutionID != institutionID.Value &&
                        oldAcc.InvestmentInstitutionID != institutionID.Value)
                    {
                        continue;
                    }

                    if (schemeID.HasValue && schemeID.Value > 0 &&
                        newAcc.SchemeID != schemeID.Value &&
                        oldAcc.SchemeID != schemeID.Value)
                    {
                        continue;
                    }

                    string normalizedType = string.IsNullOrWhiteSpace(ren.RenewalType)
                        ? (newAcc.PrincipalAmount > oldAcc.PrincipalAmount + 0.01m ? "PrincipalAndInterest" : "PrincipalOnly")
                        : ren.RenewalType.Trim();

                    if (!string.IsNullOrWhiteSpace(renewalType) &&
                        !string.Equals(renewalType, "ALL", StringComparison.OrdinalIgnoreCase) &&
                        !string.Equals(normalizedType, renewalType, StringComparison.OrdinalIgnoreCase))
                    {
                        continue;
                    }

                    string rowPassingStatus = string.IsNullOrWhiteSpace(ren.Voucher?.Status) ? "Approved" : ren.Voucher!.Status;
                    if (!string.IsNullOrWhiteSpace(passingStatus) &&
                        !string.Equals(passingStatus, "ALL", StringComparison.OrdinalIgnoreCase) &&
                        !string.Equals(rowPassingStatus, passingStatus, StringComparison.OrdinalIgnoreCase))
                    {
                        continue;
                    }

                    decimal oldPrincipal = Math.Round(oldAcc.PrincipalAmount, 2, MidpointRounding.AwayFromZero);
                    decimal newPrincipal = Math.Round(newAcc.PrincipalAmount, 2, MidpointRounding.AwayFromZero);
                    decimal reinvestedInterest = Math.Max(0m, Math.Round(newPrincipal - oldPrincipal, 2, MidpointRounding.AwayFromZero));
                    decimal principalRefunded = Math.Max(0m, Math.Round(oldPrincipal - newPrincipal, 2, MidpointRounding.AwayFromZero));
                    decimal tdsAmount = Math.Max(0m, Math.Round(ren.TdsAmount, 2, MidpointRounding.AwayFromZero));

                    int newAssetLedgerId = newAcc.InvestmentScheme?.InvestmentAssetLedgerID ?? 0;
                    int oldIncomeLedgerId = oldAcc.InvestmentScheme?.InterestIncomeLedgerID ?? 0;
                    int tdsLedgerId = ren.TdsLedgerID
                                      ?? oldAcc.InvestmentScheme?.TdsLedgerID
                                      ?? newAcc.InvestmentScheme?.TdsLedgerID
                                      ?? 0;

                    decimal totalCashOrBankReceived = 0m;
                    Ledger? payoutLedger = null;
                    if (ren.Voucher?.VoucherDetails != null)
                    {
                        bool skippedAssetLine = false;
                        foreach (var vd in ren.Voucher.VoucherDetails.Where(d => string.Equals(d.DrCr, "Dr", StringComparison.OrdinalIgnoreCase)))
                        {
                            if (newAssetLedgerId > 0 && vd.LedgerID == newAssetLedgerId && !skippedAssetLine && Math.Abs(vd.Amount - newPrincipal) < 0.05m)
                            {
                                skippedAssetLine = true;
                                continue;
                            }
                            if (tdsLedgerId > 0 && vd.LedgerID == tdsLedgerId && tdsAmount > 0m)
                            {
                                continue;
                            }
                            if (oldIncomeLedgerId > 0 && vd.LedgerID == oldIncomeLedgerId)
                            {
                                continue;
                            }
                            if (newAssetLedgerId <= 0 && !skippedAssetLine && Math.Abs(vd.Amount - newPrincipal) < 0.05m &&
                                vd.Ledger != null &&
                                !string.Equals(vd.Ledger.AccountType, "Cash", StringComparison.OrdinalIgnoreCase) &&
                                !string.Equals(vd.Ledger.AccountType, "Bank", StringComparison.OrdinalIgnoreCase))
                            {
                                skippedAssetLine = true;
                                continue;
                            }

                            totalCashOrBankReceived += vd.Amount;
                            payoutLedger ??= vd.Ledger;
                        }
                    }

                    decimal netInterestReceived = Math.Max(0m, Math.Round(totalCashOrBankReceived - principalRefunded, 2, MidpointRounding.AwayFromZero));
                    decimal grossRenewalInterest = Math.Round(reinvestedInterest + netInterestReceived + tdsAmount, 2, MidpointRounding.AwayFromZero);

                    string receiptModeLabel;
                    if (totalCashOrBankReceived > 0.01m)
                    {
                        bool isCash = payoutLedger != null &&
                            (string.Equals(payoutLedger.AccountType, "Cash", StringComparison.OrdinalIgnoreCase) ||
                             (payoutLedger.LedgerName != null && payoutLedger.LedgerName.Contains("रोख")));
                        receiptModeLabel = isCash ? "रोख जमा" : "बँक जमा";
                    }
                    else if (reinvestedInterest > 0.01m)
                    {
                        receiptModeLabel = "ठेवीत जमा";
                    }
                    else
                    {
                        receiptModeLabel = "-";
                    }

                    var inst = newAcc.InvestmentInstitution ?? oldAcc.InvestmentInstitution;

                    rows.Add(new
                    {
                        RenewalID = ren.RenewalID,
                        RenewalDate = ren.RenewalDate.ToString("yyyy-MM-dd"),
                        RenewalType = normalizedType,

                        BranchID = ren.BranchID,
                        BranchName = ren.Branch != null ? ren.Branch.BranchName : "मुख्य शाखा",
                        InvestmentInstitutionID = inst?.InstitutionID ?? newAcc.InvestmentInstitutionID,
                        InstitutionName = inst?.InstitutionName ?? "बँक / संस्था",

                        OldInvestmentAccountID = oldAcc.InvestmentAccountID,
                        OldInvestmentNo = oldAcc.InvestmentNo ?? "",
                        OldDepositReceiptNo = oldAcc.DepositReceiptNo ?? "",
                        OldLegacyInvestmentNo = oldAcc.OldInvestmentNo ?? "",
                        OldSchemeID = oldAcc.SchemeID,
                        OldSchemeName = oldAcc.InvestmentScheme != null ? oldAcc.InvestmentScheme.SchemeName : "मुदत ठेव",
                        OldInvestmentDate = oldAcc.InvestmentDate.ToString("yyyy-MM-dd"),
                        OldMaturityDate = oldAcc.MaturityDate.ToString("yyyy-MM-dd"),
                        OldPrincipalAmount = oldPrincipal,
                        OldInterestRate = oldAcc.InterestRate,

                        ReinvestedInterest = reinvestedInterest,
                        PrincipalRefunded = principalRefunded,
                        NetInterestReceived = netInterestReceived,
                        TotalCashOrBankReceived = Math.Round(totalCashOrBankReceived, 2, MidpointRounding.AwayFromZero),
                        TdsAmount = tdsAmount,
                        GrossRenewalInterest = grossRenewalInterest,
                        ReceiptModeLabel = receiptModeLabel,

                        NewInvestmentAccountID = newAcc.InvestmentAccountID,
                        NewInvestmentNo = newAcc.InvestmentNo ?? "",
                        NewDepositReceiptNo = newAcc.DepositReceiptNo ?? "",
                        NewLegacyInvestmentNo = newAcc.OldInvestmentNo ?? "",
                        NewSchemeID = newAcc.SchemeID,
                        NewSchemeName = newAcc.InvestmentScheme != null ? newAcc.InvestmentScheme.SchemeName : "मुदत ठेव",
                        NewInvestmentDate = newAcc.InvestmentDate.ToString("yyyy-MM-dd"),
                        NewPrincipalAmount = newPrincipal,
                        NewInterestRate = newAcc.InterestRate,
                        NewMaturityDate = newAcc.MaturityDate.ToString("yyyy-MM-dd"),
                        NewExpectedMaturityAmount = newAcc.ExpectedMaturityAmount,
                        NewBookValue = newAcc.BookValue,
                        NewStatus = newAcc.Status ?? "Active",

                        VoucherID = ren.VoucherID,
                        VoucherNo = ren.Voucher?.VoucherNo ?? "",
                        PassingStatus = rowPassingStatus
                    });
                }

                return Ok(rows);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "गुंतवणूक नूतनीकरण अहवाल लोड करताना त्रुटी आली.", error = ex.Message });
            }
        }

        // GET: api/Reports/fd-renewed (मुदत ठेव नूतनीकरण झालेल्या पावत्यांचा अहवाल - Strict Customer-First & Relational Chain)
        [HttpGet("fd-renewed")]
        public async Task<IActionResult> GetFdRenewedReport(
            [FromQuery] int? branchID,
            [FromQuery] DateTime? fromDate,
            [FromQuery] DateTime? toDate,
            [FromQuery] int? fdSchemeID,
            [FromQuery] string? dateBasis = "RenewalDate",
            [FromQuery] string? renewalType = "ALL",
            [FromQuery] string? passingStatus = "ALL")
        {
            try
            {
                toDate = UserContextExtensions.ResolveReportUpperBoundToday(toDate);
                bool isHoRole = User.IsHeadOfficeAdmin() ||
                                User?.IsInRole("Admin") == true ||
                                User?.IsInRole("SuperAdmin") == true ||
                                User?.IsInRole("Super Admin") == true ||
                                User?.IsInRole("HeadOffice") == true ||
                                User?.IsInRole("HO_Manager") == true ||
                                User?.IsInRole("HO Manager") == true;

                int? effectiveBranchId = branchID;
                if (!isHoRole)
                {
                    var claimBranch = User?.FindFirst("BranchID")?.Value ?? User?.FindFirst("DefaultBranchID")?.Value;
                    if (int.TryParse(claimBranch, out int userBranchId) && userBranchId > 0)
                    {
                        effectiveBranchId = userBranchId;
                    }
                }

                var childQuery = _context.FdAccounts
                    .AsNoTracking()
                    .Include(f => f.Branch)
                    .Include(f => f.Customer)
                    .Include(f => f.FdScheme)
                    .Where(f => f.ParentFdAccountID != null && f.ParentFdAccountID > 0);

                if (effectiveBranchId.HasValue && effectiveBranchId.Value > 0)
                {
                    childQuery = childQuery.Where(f => f.BranchID == effectiveBranchId.Value);
                }

                var childAccounts = await childQuery
                    .OrderBy(f => f.OpeningDate)
                    .ThenBy(f => f.FdAccountID)
                    .ToListAsync();

                if (childAccounts.Count == 0)
                {
                    return Ok(new List<object>());
                }

                var childIds = childAccounts.Select(c => c.FdAccountID).ToList();
                var parentIds = childAccounts
                    .Where(c => c.ParentFdAccountID.HasValue)
                    .Select(c => c.ParentFdAccountID!.Value)
                    .Distinct()
                    .ToList();

                var parentMap = await _context.FdAccounts
                    .AsNoTracking()
                    .Include(f => f.FdScheme)
                    .Where(f => parentIds.Contains(f.FdAccountID))
                    .ToDictionaryAsync(f => f.FdAccountID);

                var allInvolvedFdIds = childIds.Concat(parentIds).Distinct().ToList();

                var involvedTxs = await _context.FdTransactions
                    .AsNoTracking()
                    .Include(t => t.Voucher)
                    .Where(t => allInvolvedFdIds.Contains(t.FdAccountID) && t.VoucherID > 0 && t.Voucher != null)
                    .OrderByDescending(t => t.FdTransactionID)
                    .ToListAsync();

                var txsByFdId = involvedTxs
                    .GroupBy(t => t.FdAccountID)
                    .ToDictionary(g => g.Key, g => g.ToList());

                var relatedVoucherIds = involvedTxs
                    .Where(t => t.Voucher?.RelatedVoucherID != null && t.Voucher.RelatedVoucherID > 0)
                    .Select(t => t.Voucher!.RelatedVoucherID!.Value)
                    .Distinct()
                    .ToList();

                var relatedVouchersMap = relatedVoucherIds.Count > 0
                    ? await _context.Vouchers
                        .AsNoTracking()
                        .Where(v => relatedVoucherIds.Contains(v.VoucherID))
                        .ToDictionaryAsync(v => v.VoucherID)
                    : new Dictionary<int, Voucher>();

                var autoLogs = await _context.FdAutoRenewalLogs
                    .AsNoTracking()
                    .Where(l => l.NewFdAccountID != null && childIds.Contains(l.NewFdAccountID.Value))
                    .OrderByDescending(l => l.LogID)
                    .ToListAsync();

                var autoLogByNewId = autoLogs
                    .Where(l => l.NewFdAccountID.HasValue)
                    .GroupBy(l => l.NewFdAccountID!.Value)
                    .ToDictionary(g => g.Key, g => g.First());

                var autoVoucherIds = autoLogs
                    .Where(l => l.VoucherID.HasValue && l.VoucherID.Value > 0)
                    .Select(l => l.VoucherID!.Value)
                    .Distinct()
                    .ToList();

                var autoVouchersMap = autoVoucherIds.Count > 0
                    ? await _context.Vouchers
                        .AsNoTracking()
                        .Where(v => autoVoucherIds.Contains(v.VoucherID))
                        .ToDictionaryAsync(v => v.VoucherID)
                    : new Dictionary<int, Voucher>();

                var rows = new List<(DateTime SortDate, int SortId, object Payload)>();

                foreach (var newAcc in childAccounts)
                {
                    if (!newAcc.ParentFdAccountID.HasValue ||
                        !parentMap.TryGetValue(newAcc.ParentFdAccountID.Value, out var oldAcc))
                    {
                        continue;
                    }

                    if (fdSchemeID.HasValue && fdSchemeID.Value > 0 &&
                        newAcc.FdSchemeID != fdSchemeID.Value &&
                        oldAcc.FdSchemeID != fdSchemeID.Value)
                    {
                        continue;
                    }

                    autoLogByNewId.TryGetValue(newAcc.FdAccountID, out var autoLog);
                    if (autoLog != null && (autoLog.IsReverted || string.Equals(autoLog.Status, "Reverted", StringComparison.OrdinalIgnoreCase) || string.Equals(autoLog.Status, "Failed", StringComparison.OrdinalIgnoreCase)))
                    {
                        continue;
                    }

                    txsByFdId.TryGetValue(newAcc.FdAccountID, out var newAccTxs);
                    txsByFdId.TryGetValue(oldAcc.FdAccountID, out var oldAccTxs);

                    // Resolve primary renewal voucher
                    Voucher? primaryVoucher = newAccTxs?
                        .Where(t => string.Equals(t.TransactionType, "Opening", StringComparison.OrdinalIgnoreCase) &&
                                    FdRenewalRollbackHelper.IsFdRenewalVoucher(t.Voucher))
                        .Select(t => t.Voucher)
                        .FirstOrDefault();

                    if (primaryVoucher == null && newAccTxs != null && oldAccTxs != null)
                    {
                        var newOpenVoucherIds = newAccTxs
                            .Where(t => string.Equals(t.TransactionType, "Opening", StringComparison.OrdinalIgnoreCase) && t.VoucherID > 0)
                            .Select(t => t.VoucherID)
                            .ToHashSet();

                        primaryVoucher = oldAccTxs
                            .Where(t => string.Equals(t.TransactionType, "Renewal", StringComparison.OrdinalIgnoreCase) &&
                                        t.VoucherID > 0 &&
                                        newOpenVoucherIds.Contains(t.VoucherID))
                            .Select(t => t.Voucher)
                            .FirstOrDefault();
                    }

                    if (primaryVoucher == null && autoLog?.VoucherID != null)
                    {
                        autoVouchersMap.TryGetValue(autoLog.VoucherID.Value, out primaryVoucher);
                    }

                    if (primaryVoucher != null &&
                        (string.Equals(primaryVoucher.Status, "Rejected", StringComparison.OrdinalIgnoreCase) ||
                         string.Equals(primaryVoucher.Status, "Cancelled", StringComparison.OrdinalIgnoreCase)))
                    {
                        continue;
                    }

                    // Resolve sibling interest payout voucher (if PrincipalOnly renewal)
                    Voucher? intVoucher = null;
                    if (primaryVoucher?.RelatedVoucherID != null &&
                        relatedVouchersMap.TryGetValue(primaryVoucher.RelatedVoucherID.Value, out var relVch) &&
                        !string.Equals(relVch.Status, "Rejected", StringComparison.OrdinalIgnoreCase) &&
                        !string.Equals(relVch.Status, "Cancelled", StringComparison.OrdinalIgnoreCase))
                    {
                        intVoucher = relVch;
                    }
                    else if (oldAccTxs != null)
                    {
                        string newAccClean = newAcc.AccountNo ?? "";
                        intVoucher = oldAccTxs
                            .Where(t => string.Equals(t.TransactionType, "Interest Payout", StringComparison.OrdinalIgnoreCase) &&
                                        t.Voucher != null &&
                                        !string.Equals(t.Voucher.Status, "Rejected", StringComparison.OrdinalIgnoreCase) &&
                                        !string.Equals(t.Voucher.Status, "Cancelled", StringComparison.OrdinalIgnoreCase) &&
                                        (!string.IsNullOrEmpty(newAccClean) && t.Voucher.VoucherNo.Contains(newAccClean)))
                            .Select(t => t.Voucher)
                            .FirstOrDefault();
                    }

                    bool isAutoRenewal = (autoLog != null) ||
                        (primaryVoucher?.VoucherNo?.StartsWith("JV-FD-AUTOREN-", StringComparison.OrdinalIgnoreCase) == true);

                    DateTime effectiveRenewalDate = (primaryVoucher?.VoucherDate ?? autoLog?.BatchDate ?? newAcc.OpeningDate).Date;
                    DateTime filterTargetDate = string.Equals(dateBasis, "NewOpeningDate", StringComparison.OrdinalIgnoreCase)
                        ? newAcc.OpeningDate.Date
                        : effectiveRenewalDate;

                    if (fromDate.HasValue && filterTargetDate < fromDate.Value.Date)
                    {
                        continue;
                    }
                    if (toDate.HasValue && filterTargetDate > toDate.Value.Date)
                    {
                        continue;
                    }

                    decimal reinvestedInterest = Math.Max(0m, Math.Round(newAcc.DepositAmount - oldAcc.DepositAmount, 2, MidpointRounding.AwayFromZero));

                    decimal interestPaidOut = 0m;
                    if (autoLog != null && autoLog.InterestPaidOut > 0m)
                    {
                        interestPaidOut = Math.Round(autoLog.InterestPaidOut, 2, MidpointRounding.AwayFromZero);
                    }
                    else if (intVoucher != null)
                    {
                        interestPaidOut = Math.Round(intVoucher.TotalAmount, 2, MidpointRounding.AwayFromZero);
                    }

                    decimal overdueInterest = 0m;
                    if (oldAccTxs != null)
                    {
                        int? pVid = primaryVoucher?.VoucherID;
                        int? iVid = intVoucher?.VoucherID;
                        overdueInterest = oldAccTxs
                            .Where(t => string.Equals(t.TransactionType, "Closure_Interest", StringComparison.OrdinalIgnoreCase) &&
                                        ((pVid.HasValue && t.VoucherID == pVid.Value) || (iVid.HasValue && t.VoucherID == iVid.Value)))
                            .Sum(t => t.Amount);
                    }

                    string resolvedRenewalOption;
                    if (autoLog != null && !string.IsNullOrWhiteSpace(autoLog.RenewalOption))
                    {
                        resolvedRenewalOption = autoLog.RenewalOption;
                    }
                    else if (interestPaidOut > 0m && reinvestedInterest <= 0.01m)
                    {
                        resolvedRenewalOption = "PrincipalOnly";
                    }
                    else if (reinvestedInterest > 0.01m)
                    {
                        resolvedRenewalOption = "PrincipalPlusInterest";
                    }
                    else
                    {
                        resolvedRenewalOption = (oldAcc.Remarks != null && oldAcc.Remarks.Contains("PrincipalOnly", StringComparison.OrdinalIgnoreCase))
                            ? "PrincipalOnly"
                            : "PrincipalPlusInterest";
                    }

                    if (!string.IsNullOrWhiteSpace(renewalType) && !string.Equals(renewalType, "ALL", StringComparison.OrdinalIgnoreCase))
                    {
                        if (string.Equals(renewalType, "AutoRenewal", StringComparison.OrdinalIgnoreCase))
                        {
                            if (!isAutoRenewal) continue;
                        }
                        else if (!string.Equals(resolvedRenewalOption, renewalType, StringComparison.OrdinalIgnoreCase))
                        {
                            continue;
                        }
                    }

                    string pStatus1 = string.IsNullOrWhiteSpace(primaryVoucher?.Status) ? "Approved" : primaryVoucher!.Status;
                    string pStatus2 = intVoucher == null || string.IsNullOrWhiteSpace(intVoucher.Status) ? "Approved" : intVoucher.Status;
                    string rowPassingStatus = (string.Equals(pStatus1, "Pending", StringComparison.OrdinalIgnoreCase) ||
                                               string.Equals(pStatus2, "Pending", StringComparison.OrdinalIgnoreCase))
                        ? "Pending"
                        : pStatus1;

                    if (!string.IsNullOrWhiteSpace(passingStatus) &&
                        !string.Equals(passingStatus, "ALL", StringComparison.OrdinalIgnoreCase) &&
                        !string.Equals(rowPassingStatus, passingStatus, StringComparison.OrdinalIgnoreCase))
                    {
                        continue;
                    }

                    string payoutModeLabel;
                    if (reinvestedInterest > 0.01m && interestPaidOut <= 0.01m)
                    {
                        payoutModeLabel = "ठेवीत जमा";
                    }
                    else if (interestPaidOut > 0.01m)
                    {
                        if (isAutoRenewal || (intVoucher?.VoucherNo?.StartsWith("JV-FD-INT-", StringComparison.OrdinalIgnoreCase) == true))
                        {
                            payoutModeLabel = "बचत वर्ग";
                        }
                        else if (intVoucher?.Narration != null &&
                                 (intVoucher.Narration.Contains("Bank", StringComparison.OrdinalIgnoreCase) ||
                                  intVoucher.Narration.Contains("बँक", StringComparison.OrdinalIgnoreCase)))
                        {
                            payoutModeLabel = "बँक";
                        }
                        else
                        {
                            payoutModeLabel = "रोख";
                        }
                    }
                    else
                    {
                        payoutModeLabel = "-";
                    }

                    string oldEffectiveReceipt = FdRenewalPolicyHelper.GetEffectiveReceiptNo(oldAcc);
                    string newEffectiveReceipt = FdRenewalPolicyHelper.GetEffectiveReceiptNo(newAcc);
                    bool isSameReceiptRetained = !string.IsNullOrWhiteSpace(oldEffectiveReceipt) &&
                        string.Equals(oldEffectiveReceipt.Trim(), newEffectiveReceipt.Trim(), StringComparison.OrdinalIgnoreCase);

                    string durationShort = "-";
                    if (newAcc.DurationValue.HasValue && newAcc.DurationValue.Value > 0)
                    {
                        string dt = (newAcc.DurationType ?? "Months").Trim();
                        string unitMr = string.Equals(dt, "Days", StringComparison.OrdinalIgnoreCase)
                            ? "दि."
                            : string.Equals(dt, "Years", StringComparison.OrdinalIgnoreCase)
                                ? "व."
                                : "म.";
                        durationShort = $"{newAcc.DurationValue.Value}{unitMr}";
                    }
                    else if (newAcc.DurationInDays.HasValue && newAcc.DurationInDays.Value > 0)
                    {
                        durationShort = $"{newAcc.DurationInDays.Value}दि.";
                    }

                    var cust = newAcc.Customer;
                    string fullCustomerName = cust != null
                        ? $"{cust.FirstName} {(string.IsNullOrWhiteSpace(cust.MiddleName) ? "" : cust.MiddleName + " ")}{cust.LastName}".Trim()
                        : "";

                    rows.Add((effectiveRenewalDate, newAcc.FdAccountID, new
                    {
                        RenewalDate = effectiveRenewalDate.ToString("yyyy-MM-dd"),
                        RenewalCycleNo = newAcc.RenewalCycleNo > 0 ? newAcc.RenewalCycleNo : 1,
                        IsAutoRenewal = isAutoRenewal,
                        RenewalOption = resolvedRenewalOption,

                        BranchID = newAcc.BranchID,
                        BranchName = newAcc.Branch != null ? newAcc.Branch.BranchName : "मुख्य शाखा",
                        CustomerID = newAcc.CustomerID,
                        CIFNo = cust?.CIFNo ?? "",
                        LegacyCustomerNo = cust?.LegacyCustomerNo ?? "",
                        CustomerName = fullCustomerName,
                        MobileNo = cust?.MobileNo ?? "",

                        OldFdAccountID = oldAcc.FdAccountID,
                        OldAccountNo = oldAcc.AccountNo,
                        OldReceiptNo = oldEffectiveReceipt,
                        OldLegacyAccountNumber = oldAcc.LegacyAccountNumber ?? "",
                        OldFdSchemeID = oldAcc.FdSchemeID,
                        OldSchemeName = oldAcc.FdScheme != null ? oldAcc.FdScheme.SchemeName : "मुदत ठेव",
                        OldOpeningDate = oldAcc.OpeningDate.ToString("yyyy-MM-dd"),
                        OldMaturityDate = oldAcc.MaturityDate.ToString("yyyy-MM-dd"),
                        OldDepositAmount = oldAcc.DepositAmount,
                        OldInterestRate = oldAcc.InterestRate,

                        ReinvestedInterest = reinvestedInterest,
                        InterestPaidOut = interestPaidOut,
                        OverdueInterest = Math.Round(overdueInterest, 2, MidpointRounding.AwayFromZero),
                        TotalRenewalInterest = Math.Round(reinvestedInterest + interestPaidOut, 2, MidpointRounding.AwayFromZero),
                        InterestPayoutMode = payoutModeLabel,

                        NewFdAccountID = newAcc.FdAccountID,
                        NewAccountNo = newAcc.AccountNo,
                        NewReceiptNo = newEffectiveReceipt,
                        NewLegacyAccountNumber = newAcc.LegacyAccountNumber ?? "",
                        IsSameReceiptRetained = isSameReceiptRetained,
                        NewFdSchemeID = newAcc.FdSchemeID,
                        NewSchemeName = newAcc.FdScheme != null ? newAcc.FdScheme.SchemeName : "मुदत ठेव",
                        NewOpeningDate = newAcc.OpeningDate.ToString("yyyy-MM-dd"),
                        NewDurationDisplay = durationShort,
                        NewDepositAmount = newAcc.DepositAmount,
                        NewInterestRate = newAcc.InterestRate,
                        NewMaturityDate = newAcc.MaturityDate.ToString("yyyy-MM-dd"),
                        NewMaturityAmount = newAcc.MaturityAmount,
                        NewStatus = newAcc.Status ?? "Active",
                        IsLienCarriedForward = newAcc.IsLienMarked,
                        LienLoanAccountNo = newAcc.LienLoanAccountNo ?? "",

                        VoucherID = primaryVoucher?.VoucherID,
                        VoucherNo = primaryVoucher?.VoucherNo ?? "",
                        InterestVoucherNo = intVoucher?.VoucherNo ?? "",
                        PassingStatus = rowPassingStatus
                    }));
                }

                var sortedRows = rows
                    .OrderBy(r => r.SortDate)
                    .ThenBy(r => r.SortId)
                    .Select(r => r.Payload)
                    .ToList();

                return Ok(sortedRows);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "मुदत ठेव नूतनीकरण अहवाल लोड करताना त्रुटी आली.", error = ex.Message });
            }
        }

        // GET: api/Reports/fd-register
        [HttpGet("fd-register")]
        public async Task<IActionResult> GetFdRegister([FromQuery] int? branchID, [FromQuery] DateTime? fromDate, [FromQuery] DateTime? toDate, [FromQuery] int? fdSchemeID)
        {
            try
            {
                toDate = UserContextExtensions.ResolveReportUpperBoundToday(toDate);
                DateTime? sessionDate = toDate;

                var query = _context.FdAccounts
                    .Include(f => f.Branch)
                    .Include(f => f.Customer)
                    .Include(f => f.FdScheme)
                    .AsQueryable();

                if (branchID.HasValue && branchID.Value > 0)
                    query = query.Where(f => f.BranchID == branchID.Value);

                if (fdSchemeID.HasValue && fdSchemeID.Value > 0)
                    query = query.Where(f => f.FdSchemeID == fdSchemeID.Value);

                if (fromDate.HasValue)
                    query = query.Where(f => f.OpeningDate >= fromDate.Value.Date);

                if (toDate.HasValue)
                    query = query.Where(f => f.OpeningDate <= toDate.Value.Date.AddDays(1).AddTicks(-1));

                var rawAccounts = await query
                    .OrderBy(f => f.AccountNo)
                    .ThenBy(f => f.FdAccountID)
                    .Select(f => new
                    {
                        f.FdAccountID,
                        f.FdSchemeID,
                        SchemeCode = f.FdScheme != null ? f.FdScheme.SchemeCode : "",
                        BranchName = f.Branch != null ? f.Branch.BranchName : "मुख्य शाखा",
                        CustomerID = f.CustomerID,
                        CIFNo = f.Customer != null ? f.Customer.CIFNo : "",
                        CustomerName = f.Customer != null ? (f.Customer.FirstName + " " + (string.IsNullOrEmpty(f.Customer.MiddleName) ? "" : f.Customer.MiddleName + " ") + f.Customer.LastName).Trim() : "",
                        MemberCode = f.Customer != null ? f.Customer.CIFNo : "",
                        MemberName = f.Customer != null ? (f.Customer.FirstName + " " + (string.IsNullOrEmpty(f.Customer.MiddleName) ? "" : f.Customer.MiddleName + " ") + f.Customer.LastName).Trim() : "",
                        f.AccountNo,
                        f.LegacyAccountNumber,
                        SchemeName = f.FdScheme != null ? f.FdScheme.SchemeName : "मुदत ठेव योजना",
                        OpeningDate = f.OpeningDate.ToString("yyyy-MM-dd"),
                        f.DepositAmount,
                        f.InterestRate,
                        MaturityDate = f.MaturityDate.ToString("yyyy-MM-dd"),
                        MaturityAmount = f.MaturityAmount > 0 ? f.MaturityAmount : (decimal?)(f.DepositAmount + f.LegacyAccruedInt),
                        f.LegacyAccruedInt,
                        Status = f.Status ?? "Active"
                    })
                    .ToListAsync();

                var fdIds = rawAccounts.Select(a => a.FdAccountID).ToList();
                var fdVoucherTxs = fdIds.Count > 0
                    ? await _context.FdTransactions.AsNoTracking()
                        .Include(t => t.Voucher)
                        .Where(t => fdIds.Contains(t.FdAccountID) && t.VoucherID != null && t.Voucher != null)
                        .OrderByDescending(t => t.FdTransactionID)
                        .Select(t => new
                        {
                            t.FdAccountID,
                            VoucherNo = t.Voucher!.VoucherNo,
                            Status = string.IsNullOrWhiteSpace(t.Voucher.Status) ? "Approved" : t.Voucher.Status
                        })
                        .ToListAsync()
                    : new();

                var fdVoucherMap = fdVoucherTxs
                    .GroupBy(t => t.FdAccountID)
                    .ToDictionary(
                        g => g.Key,
                        g => new
                        {
                            VoucherNo = g.First().VoucherNo,
                            // If any voucher on this FD is Pending, surface Pending so checker approval status is clear
                            PassingStatus = g.Any(x => x.Status == "Pending") ? "Pending" : g.First().Status
                        });

                HashSet<int>? liveAsOfIds = null;
                if (sessionDate.HasValue && rawAccounts.Count > 0)
                {
                    var liveSnaps = await Helpers.FdDepositQueryHelper.GetLiveFdSnapshotsAsOfAsync(
                        _context, sessionDate.Value, branchID, forceAsOfEvaluation: true);
                    liveAsOfIds = liveSnaps.Select(s => s.FdAccountID).ToHashSet();
                }

                var accounts = rawAccounts.Select(f =>
                {
                    fdVoucherMap.TryGetValue(f.FdAccountID, out var vInfo);
                    string effStatus = f.Status;
                    if (sessionDate.HasValue && liveAsOfIds != null && liveAsOfIds.Contains(f.FdAccountID) &&
                        !Helpers.FdDepositQueryHelper.IsLiveDepositStatus(f.Status))
                    {
                        DateTime.TryParse(f.MaturityDate, out var parsedMat);
                        effStatus = (parsedMat != default && parsedMat.Date <= sessionDate.Value) ? "Matured" : "Active";
                    }
                    return new
                    {
                        f.FdAccountID,
                        f.FdSchemeID,
                        f.SchemeCode,
                        f.BranchName,
                        f.CustomerID,
                        f.CIFNo,
                        f.CustomerName,
                        f.MemberCode,
                        f.MemberName,
                        f.AccountNo,
                        f.LegacyAccountNumber,
                        f.SchemeName,
                        f.OpeningDate,
                        f.DepositAmount,
                        f.InterestRate,
                        f.MaturityDate,
                        f.MaturityAmount,
                        f.LegacyAccruedInt,
                        Status = effStatus,
                        VoucherNo = vInfo?.VoucherNo,
                        PassingStatus = vInfo?.PassingStatus
                    };
                }).ToList();

                return Ok(accounts);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "मुदत ठेव नोंदवही लोड करताना त्रुटी आली.", error = ex.Message });
            }
        }

        // GET: api/Reports/fd-outstanding (मुदत ठेव बाकी अहवाल - As-Of Date Historical Snapshot + Opening Balance Filter)
        [HttpGet("fd-outstanding")]
        public async Task<IActionResult> GetFdOutstanding(
            [FromQuery] int? branchID,
            [FromQuery] int? fdSchemeID,
            [FromQuery] DateTime? asOfDate = null,
            [FromQuery] string? sourceFilter = "ALL",
            [FromQuery] bool includeAllOpeningHistory = false)
        {
            try
            {
                DateTime targetDate = User.ResolveReportDateOrDefault(asOfDate, Request, asOfDate);
                string normalizedSource = (sourceFilter ?? "ALL").Trim().ToUpperInvariant();
                bool onlyOpeningBalance =
                    normalizedSource == "OPENING_BALANCE" ||
                    normalizedSource == "OPENING" ||
                    normalizedSource == "LEGACY" ||
                    normalizedSource == "MIGRATED";
                bool onlyNewAccounts =
                    normalizedSource == "NEW_ONLY" ||
                    normalizedSource == "NEW";

                var exitDateById = new Dictionary<int, DateTime?>();
                List<FdAccount> rawAccounts;

                if (onlyOpeningBalance && includeAllOpeningHistory)
                {
                    // Complete Opening Balance (Migrated) list (including subsequently closed/renewed)
                    var obQuery = _context.FdAccounts
                        .AsNoTracking()
                        .Include(f => f.Branch)
                        .Include(f => f.Customer)
                        .Include(f => f.FdScheme)
                        .Where(f => f.IsLegacyAccount && f.OpeningDate.Date <= targetDate)
                        .AsQueryable();

                    if (branchID.HasValue && branchID.Value > 0)
                        obQuery = obQuery.Where(f => f.BranchID == branchID.Value);

                    if (fdSchemeID.HasValue && fdSchemeID.Value > 0)
                        obQuery = obQuery.Where(f => f.FdSchemeID == fdSchemeID.Value);

                    rawAccounts = await obQuery
                        .OrderBy(f => f.AccountNo)
                        .ThenBy(f => f.FdAccountID)
                        .ToListAsync();

                    var closedObIds = rawAccounts
                        .Where(a => !Helpers.FdDepositQueryHelper.IsLiveDepositStatus(a.Status))
                        .Select(a => a.FdAccountID)
                        .ToList();

                    if (closedObIds.Count > 0)
                    {
                        string[] closureTypes = { "Close", "Matured_Close", "Premature_Close", "PrematureClose", "Maturity", "Closure", "Payout", "Renewal" };
                        var closeTxRows = await _context.FdTransactions
                            .AsNoTracking()
                            .Where(t => closedObIds.Contains(t.FdAccountID) &&
                                        t.TransactionType != null &&
                                        closureTypes.Contains(t.TransactionType))
                            .Select(t => new { t.FdAccountID, t.VoucherID, TxDate = t.TransactionDate.Date })
                            .ToListAsync();

                        var closeVchIds = closeTxRows.Where(x => x.VoucherID > 0).Select(x => x.VoucherID).Distinct().ToList();
                        var rejectedCloseVchIds = closeVchIds.Count > 0
                            ? new HashSet<int>(await _context.Vouchers.AsNoTracking()
                                .Where(v => closeVchIds.Contains(v.VoucherID) && (v.Status == "Rejected" || v.Status == "Cancelled"))
                                .Select(v => v.VoucherID)
                                .ToListAsync())
                            : new HashSet<int>();

                        foreach (var grp in closeTxRows.Where(x => x.VoucherID <= 0 || !rejectedCloseVchIds.Contains(x.VoucherID)).GroupBy(t => t.FdAccountID))
                        {
                            exitDateById[grp.Key] = grp.Max(x => x.TxDate);
                        }
                        foreach (var acc in rawAccounts.Where(a => closedObIds.Contains(a.FdAccountID)))
                        {
                            if (!exitDateById.ContainsKey(acc.FdAccountID) && acc.ModifiedDate.HasValue)
                            {
                                exitDateById[acc.FdAccountID] = acc.ModifiedDate.Value.Date;
                            }
                        }
                    }
                }
                else
                {
                    var snapshots = await Helpers.FdDepositQueryHelper.GetLiveFdSnapshotsAsOfAsync(
                        _context, targetDate, branchID, forceAsOfEvaluation: true, excludePendingVouchers: true);

                    if (snapshots.Count == 0)
                    {
                        return Ok(new List<object>());
                    }

                    foreach (var s in snapshots)
                    {
                        exitDateById[s.FdAccountID] = s.ExitDate;
                    }

                    var liveIds = snapshots.Select(s => s.FdAccountID).ToList();
                    var query = _context.FdAccounts
                        .AsNoTracking()
                        .Include(f => f.Branch)
                        .Include(f => f.Customer)
                        .Include(f => f.FdScheme)
                        .Where(f => liveIds.Contains(f.FdAccountID))
                        .AsQueryable();

                    if (fdSchemeID.HasValue && fdSchemeID.Value > 0)
                        query = query.Where(f => f.FdSchemeID == fdSchemeID.Value);

                    if (onlyOpeningBalance)
                        query = query.Where(f => f.IsLegacyAccount);
                    else if (onlyNewAccounts)
                        query = query.Where(f => !f.IsLegacyAccount);

                    rawAccounts = await query
                        .OrderBy(f => f.AccountNo)
                        .ThenBy(f => f.FdAccountID)
                        .ToListAsync();
                }

                var accountIds = rawAccounts.Select(f => f.FdAccountID).ToList();

                var txAccrualRows = accountIds.Count > 0
                    ? await _context.FdTransactions
                        .AsNoTracking()
                        .Where(t => accountIds.Contains(t.FdAccountID) &&
                                    (t.TransactionType == "Accrual" || t.TransactionType == "Interest_Capitalized"))
                        .Select(t => new { t.FdAccountID, t.VoucherID, t.Amount, TxDate = t.TransactionDate.Date })
                        .ToListAsync()
                    : new List<dynamic>().Select(_ => new { FdAccountID = 0, VoucherID = 0, Amount = 0m, TxDate = DateTime.MinValue }).ToList();

                var logAccrualRows = accountIds.Count > 0
                    ? await _context.FdInterestAccruals
                        .AsNoTracking()
                        .Where(a => accountIds.Contains(a.FdAccountID) &&
                                    a.IsPosted)
                        .Select(a => new { a.FdAccountID, a.VoucherID, a.InterestAmount, AccDate = a.AccrualDate.Date })
                        .ToListAsync()
                    : new List<dynamic>().Select(_ => new { FdAccountID = 0, VoucherID = 0, InterestAmount = 0m, AccDate = DateTime.MinValue }).ToList();

                var accrualVchIds = txAccrualRows.Where(x => x.VoucherID > 0).Select(x => x.VoucherID)
                    .Concat(logAccrualRows.Where(x => x.VoucherID > 0).Select(x => x.VoucherID))
                    .Distinct()
                    .ToList();

                var liveAccrualVoucherMeta = new Dictionary<int, (string VoucherNo, string? VoucherType, string? Status, DateTime VDate)>();
                if (accrualVchIds.Count > 0)
                {
                    var vRows = await _context.Vouchers
                        .AsNoTracking()
                        .Where(v => accrualVchIds.Contains(v.VoucherID))
                        .Select(v => new { v.VoucherID, v.VoucherNo, v.VoucherType, v.Status, VDate = v.VoucherDate.Date })
                        .ToListAsync();
                    foreach (var vr in vRows)
                    {
                        liveAccrualVoucherMeta[vr.VoucherID] = (vr.VoucherNo ?? string.Empty, vr.VoucherType, vr.Status, vr.VDate);
                    }
                }

                // Exclude Pending/Rejected/Deleted orphan vouchers, JV-FD-OP-* opening vouchers (already counted via LegacyAccruedInt),
                // and Closure/Renewal vouchers (so closure-time Accrual rows never inflate live PostedInterest!)
                var countedLogPairs = new HashSet<(int FdAccountID, int VoucherID)>();
                var logAccruals = new Dictionary<int, decimal>();
                foreach (var row in logAccrualRows)
                {
                    DateTime effDt = row.AccDate;
                    if (row.VoucherID > 0)
                    {
                        if (!liveAccrualVoucherMeta.TryGetValue(row.VoucherID, out var vm)) continue;
                        if (Helpers.FdOpeningQueryHelper.IsNonApprovedVoucherStatus(vm.Status)) continue;
                        if (Helpers.FdInterestSettlementHelper.IsOpeningMigrationVoucherNo(vm.VoucherNo, vm.VoucherType)) continue;
                        if (Helpers.FdInterestSettlementHelper.IsClosureOrRenewalVoucherNo(vm.VoucherNo)) continue;
                        effDt = vm.VDate;
                    }
                    if (effDt > targetDate) continue;
                    logAccruals[row.FdAccountID] = logAccruals.GetValueOrDefault(row.FdAccountID) + row.InterestAmount;
                    if (row.VoucherID > 0) countedLogPairs.Add((row.FdAccountID, row.VoucherID));
                }

                var txAccruals = new Dictionary<int, decimal>();
                foreach (var row in txAccrualRows)
                {
                    if (row.VoucherID <= 0) continue; // Voucherless legacy rows are represented by LegacyAccruedInt
                    if (countedLogPairs.Contains((row.FdAccountID, row.VoucherID))) continue;
                    if (!liveAccrualVoucherMeta.TryGetValue(row.VoucherID, out var vm)) continue;
                    if (Helpers.FdOpeningQueryHelper.IsNonApprovedVoucherStatus(vm.Status)) continue;
                    if (Helpers.FdInterestSettlementHelper.IsOpeningMigrationVoucherNo(vm.VoucherNo, vm.VoucherType)) continue;
                    if (Helpers.FdInterestSettlementHelper.IsClosureOrRenewalVoucherNo(vm.VoucherNo)) continue;
                    DateTime effDt = vm.VDate;
                    if (effDt > targetDate) continue;
                    txAccruals[row.FdAccountID] = txAccruals.GetValueOrDefault(row.FdAccountID) + row.Amount;
                }

                var accounts = rawAccounts.Select(f =>
                {
                    decimal txSum = txAccruals.TryGetValue(f.FdAccountID, out var tv) ? tv : 0m;
                    decimal logSum = logAccruals.TryGetValue(f.FdAccountID, out var lv) ? lv : 0m;
                    DateTime legacyIntCutoff = (f.LastInterestPostingDate ?? f.OpeningDate).Date;
                    decimal eligibleLegacyInt = (f.IsLegacyAccount && f.LegacyAccruedInt > 0m && legacyIntCutoff <= targetDate)
                        ? f.LegacyAccruedInt
                        : 0m;

                    decimal totalPostedInterest = Math.Round(eligibleLegacyInt + logSum + txSum, 2, MidpointRounding.AwayFromZero);

                    // Strictly align capitalization rule 1-to-1 with FdOpeningQueryHelper & FdOpeningBalanceSyncHelper
                    bool isCapitalized = Helpers.FdOpeningBalanceSyncHelper.IsCompoundCapitalizedScheme(f.FdScheme);

                    decimal totalOutstandingWithInterest = isCapitalized
                        ? (f.DepositAmount + totalPostedInterest)
                        : f.DepositAmount;

                    exitDateById.TryGetValue(f.FdAccountID, out DateTime? exitDate);
                    bool closedOnOrBeforeTarget = onlyOpeningBalance && includeAllOpeningHistory &&
                                                  !Helpers.FdDepositQueryHelper.IsLiveDepositStatus(f.Status) &&
                                                  (!exitDate.HasValue || exitDate.Value <= targetDate);

                    string statusAsOfDate = closedOnOrBeforeTarget
                        ? (f.Status ?? "Closed")
                        : (f.MaturityDate.Date <= targetDate ? "Matured" : "Active");

                    return new
                    {
                        f.FdAccountID,
                        f.FdSchemeID,
                        SchemeCode = f.FdScheme != null ? f.FdScheme.SchemeCode : "",
                        BranchName = f.Branch != null ? f.Branch.BranchName : "मुख्य शाखा",
                        CustomerID = f.CustomerID,
                        CIFNo = f.Customer != null ? f.Customer.CIFNo : "",
                        CustomerName = f.Customer != null ? (f.Customer.FirstName + " " + (string.IsNullOrEmpty(f.Customer.MiddleName) ? "" : f.Customer.MiddleName + " ") + f.Customer.LastName).Trim() : "",
                        MemberCode = f.Customer != null ? f.Customer.CIFNo : "",
                        MemberName = f.Customer != null ? (f.Customer.FirstName + " " + (string.IsNullOrEmpty(f.Customer.MiddleName) ? "" : f.Customer.MiddleName + " ") + f.Customer.LastName).Trim() : "",
                        AccountNo = Helpers.AccountNumberHelper.Format14Digit(f.AccountNo),
                        f.LegacyAccountNumber,
                        IsLegacyAccount = f.IsLegacyAccount,
                        OpeningBalanceSource = f.IsLegacyAccount ? "Opening Balance" : "New",
                        SchemeName = f.FdScheme != null ? f.FdScheme.SchemeName : "मुदत ठेव योजना",
                        OpeningDate = f.OpeningDate.ToString("yyyy-MM-dd"),
                        f.DepositAmount,
                        f.InterestRate,
                        MaturityDate = f.MaturityDate.ToString("yyyy-MM-dd"),
                        MaturityAmount = f.MaturityAmount > 0 ? f.MaturityAmount : (decimal?)(f.DepositAmount + f.LegacyAccruedInt),
                        f.LegacyAccruedInt,
                        LastInterestPostingDate = f.LastInterestPostingDate.HasValue ? f.LastInterestPostingDate.Value.ToString("yyyy-MM-dd") : null,
                        PostedInterest = totalPostedInterest,
                        IsInterestCapitalized = isCapitalized,
                        TotalOutstandingWithInterest = totalOutstandingWithInterest,
                        AsOfDate = targetDate.ToString("yyyy-MM-dd"),
                        Status = statusAsOfDate,
                        StatusAsOfDate = statusAsOfDate,
                        CurrentStatus = f.Status ?? "Active",
                        ExitDate = exitDate.HasValue ? exitDate.Value.ToString("yyyy-MM-dd") : null
                    };
                }).ToList();

                return Ok(accounts);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "मुदत ठेव बाकी अहवाल लोड करताना त्रुटी आली.", error = ex.Message });
            }
        }

        // GET: api/Reports/fd-customer-summary (मुदतबंद ठेव यादी - ग्राहक-निहाय एकत्रित मुदत ठेव सारांश)
        [HttpGet("fd-customer-summary")]
        public async Task<IActionResult> GetFdCustomerSummary([FromQuery] int? branchID, [FromQuery] DateTime? asOfDate)
        {
            try
            {
                DateTime targetDate = User.ResolveReportDateOrDefault(asOfDate, Request, asOfDate);

                // 1. Identify closed or renewed accounts on or before targetDate
                var closedAccountIdsBeforeTarget = await _context.FdTransactions
                    .Where(t => t.TransactionType != null && 
                               (t.TransactionType == "Close" ||
                                t.TransactionType == "Matured_Close" ||
                                t.TransactionType == "Premature_Close" ||
                                t.TransactionType == "Payout" ||
                                t.TransactionType == "Renewal") && 
                               t.TransactionDate.Date <= targetDate)
                    .Select(t => t.FdAccountID)
                    .Distinct()
                    .ToListAsync();

                var closedSet = new HashSet<int>(closedAccountIdsBeforeTarget);

                // 2. Fetch all FD accounts opened on or before targetDate
                var query = _context.FdAccounts
                    .Include(f => f.Branch)
                    .Include(f => f.Customer)
                    .Include(f => f.FdScheme)
                    .Where(f => f.OpeningDate.Date <= targetDate)
                    .AsQueryable();

                if (branchID.HasValue && branchID.Value > 0)
                {
                    query = query.Where(f => f.BranchID == branchID.Value);
                }

                var allFdAccounts = await query.ToListAsync();

                // 3. Filter accounts that were active as of targetDate
                var activeAccounts = allFdAccounts
                    .Where(f => !closedSet.Contains(f.FdAccountID) && (f.Status != "Closed" || (f.ModifiedDate.HasValue && f.ModifiedDate.Value.Date > targetDate)))
                    .ToList();

                // 4. Group by Customer and Aggregate
                var grouped = activeAccounts
                    .GroupBy(f => f.CustomerID)
                    .Select(g =>
                    {
                        var first = g.First();
                        var cust = first.Customer;
                        string cif = !string.IsNullOrWhiteSpace(cust?.CIFNo) ? cust.CIFNo.Trim() : first.CustomerID.ToString();
                        string custName = cust != null
                            ? $"{cust.FirstName} {(string.IsNullOrWhiteSpace(cust.MiddleName) ? "" : cust.MiddleName.Trim() + " ")}{cust.LastName}".Trim()
                            : "अज्ञात खातेदार";

                        decimal totalDeposit = g.Sum(x => x.DepositAmount);
                        decimal totalMaturity = g.Sum(x => x.MaturityAmount > 0 ? x.MaturityAmount : x.DepositAmount + x.LegacyAccruedInt);
                        int count = g.Count();

                        var individualAccounts = g.OrderBy(x => x.OpeningDate).Select(x => new
                        {
                            x.FdAccountID,
                            x.AccountNo,
                            x.LegacyAccountNumber,
                            x.DepositAmount,
                            x.InterestRate,
                            OpeningDate = x.OpeningDate.ToString("yyyy-MM-dd"),
                            MaturityDate = x.MaturityDate.ToString("yyyy-MM-dd"),
                            MaturityAmount = x.MaturityAmount > 0 ? x.MaturityAmount : x.DepositAmount + x.LegacyAccruedInt,
                            Status = x.Status ?? "Active",
                            SchemeName = x.FdScheme != null ? x.FdScheme.SchemeName : "मुदत ठेव योजना"
                        }).ToList();

                        return new
                        {
                            CustomerID = g.Key,
                            CIFNo = cif,
                            AccountNo = cif,
                            CustomerName = custName,
                            MobileNo = cust?.MobileNo ?? "",
                            DepositAmount = totalDeposit,
                            MaturityAmount = totalMaturity,
                            FdCount = count,
                            Accounts = individualAccounts
                        };
                    })
                    .ToList();

                // Sort numerically by CIF if possible, or CustomerID
                var sorted = grouped
                    .OrderBy(x =>
                    {
                        if (int.TryParse(x.CIFNo, out int num)) return num;
                        return x.CustomerID;
                    })
                    .ThenBy(x => x.CustomerName)
                    .Select((x, index) => new
                    {
                        SrNo = index + 1,
                        x.CustomerID,
                        x.CIFNo,
                        x.AccountNo,
                        x.CustomerName,
                        x.MobileNo,
                        x.DepositAmount,
                        x.MaturityAmount,
                        x.FdCount,
                        x.Accounts
                    })
                    .ToList();

                return Ok(new
                {
                    AsOfDate = targetDate.ToString("yyyy-MM-dd"),
                    BranchID = branchID ?? 0,
                    TotalCustomers = sorted.Count,
                    TotalDepositAmount = sorted.Sum(x => x.DepositAmount),
                    TotalMaturityAmount = sorted.Sum(x => x.MaturityAmount),
                    TotalFdCount = sorted.Sum(x => x.FdCount),
                    Data = sorted
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "मुदतबंद ठेव यादी अहवाल लोड करताना त्रुटी आली.", error = ex.Message });
            }
        }

        // GET: api/Reports/fd-maturity-due
        [HttpGet("fd-maturity-due")]
        public async Task<IActionResult> GetFdMaturityDue(
            [FromQuery] int? branchID,
            [FromQuery] DateTime? fromDate,
            [FromQuery] DateTime? toDate,
            [FromQuery] int? fdSchemeID,
            [FromQuery] bool includeOverdueMatured = false)
        {
            try
            {
                DateTime? sessionCutoffEnd = UserContextExtensions.ResolveRealTodayCutoffEnd();

                var query = _context.FdAccounts
                    .Include(f => f.Branch)
                    .Include(f => f.Customer)
                    .Include(f => f.FdScheme)
                    .Where(f => f.Status == "Active" || f.Status == "Matured" || string.IsNullOrEmpty(f.Status))
                    .AsQueryable();

                if (sessionCutoffEnd.HasValue)
                    query = query.Where(f => f.OpeningDate <= sessionCutoffEnd.Value);

                if (branchID.HasValue && branchID.Value > 0)
                    query = query.Where(f => f.BranchID == branchID.Value);

                if (fdSchemeID.HasValue && fdSchemeID.Value > 0)
                    query = query.Where(f => f.FdSchemeID == fdSchemeID.Value);

                if (!includeOverdueMatured && fromDate.HasValue)
                    query = query.Where(f => f.MaturityDate >= fromDate.Value.Date);

                if (toDate.HasValue)
                    query = query.Where(f => f.MaturityDate <= toDate.Value.Date.AddDays(1).AddTicks(-1));

                var accounts = await query
                    .OrderBy(f => f.MaturityDate)
                    .Select(f => new
                    {
                        f.FdAccountID,
                        f.FdSchemeID,
                        SchemeCode = f.FdScheme != null ? f.FdScheme.SchemeCode : "",
                        BranchName = f.Branch != null ? f.Branch.BranchName : "मुख्य शाखा",
                        CustomerID = f.CustomerID,
                        CIFNo = f.Customer != null ? f.Customer.CIFNo : "",
                        CustomerName = f.Customer != null ? (f.Customer.FirstName + " " + (string.IsNullOrEmpty(f.Customer.MiddleName) ? "" : f.Customer.MiddleName + " ") + f.Customer.LastName).Trim() : "",
                        MemberCode = f.Customer != null ? f.Customer.CIFNo : "",
                        MemberName = f.Customer != null ? (f.Customer.FirstName + " " + (string.IsNullOrEmpty(f.Customer.MiddleName) ? "" : f.Customer.MiddleName + " ") + f.Customer.LastName).Trim() : "",
                        f.AccountNo,
                        f.LegacyAccountNumber,
                        SchemeName = f.FdScheme != null ? f.FdScheme.SchemeName : "मुदत ठेव योजना",
                        OpeningDate = f.OpeningDate.ToString("yyyy-MM-dd"),
                        f.DepositAmount,
                        f.InterestRate,
                        MaturityDate = f.MaturityDate.ToString("yyyy-MM-dd"),
                        MaturityAmount = f.MaturityAmount > 0 ? f.MaturityAmount : (decimal?)(f.DepositAmount + f.LegacyAccruedInt),
                        f.LegacyAccruedInt,
                        Status = f.Status ?? "Active"
                    })
                    .ToListAsync();

                return Ok(accounts);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "मुदतपूर्ती देय अहवाल लोड करताना त्रुटी आली.", error = ex.Message });
            }
        }

        private static string FormatCustomerFullName(Customer? customer)
        {
            if (customer == null) return string.Empty;
            var marathi = $"{customer.FirstName} {customer.MiddleName} {customer.LastName}".Replace("  ", " ").Trim();
            if (!string.IsNullOrWhiteSpace(marathi)) return marathi;
            return $"{customer.FirstNameEng} {customer.MiddleNameEng} {customer.LastNameEng}".Replace("  ", " ").Trim();
        }

        private async Task<bool> ShouldMergeSameReceiptRenewalChainsAsync()
        {
            var (policy, allowManual, _) = await Helpers.FdRenewalPolicyHelper.GetSansthaRenewalPolicyAsync(_context);
            if (string.IsNullOrWhiteSpace(policy)) return true;
            if (string.Equals(policy, Helpers.FdRenewalPolicyHelper.PolicyRetainOriginal, StringComparison.OrdinalIgnoreCase))
                return true;
            if (string.Equals(policy, Helpers.FdRenewalPolicyHelper.PolicyHybridChoice, StringComparison.OrdinalIgnoreCase))
                return true;
            return allowManual;
        }

        private static string ResolveEffectiveReceiptKey(string? receiptNo, string? legacyAccountNo, string? accountNo)
        {
            string eff = !string.IsNullOrWhiteSpace(receiptNo)
                ? receiptNo.Trim()
                : (!string.IsNullOrWhiteSpace(legacyAccountNo) ? legacyAccountNo.Trim() : (accountNo?.Trim() ?? string.Empty));
            return eff.ToUpperInvariant();
        }

        private static Dictionary<int, int> BuildRootIdMap(IEnumerable<(int FdAccountID, int? ParentFdAccountID, int? RootFdAccountID)> nodes)
        {
            var nodeDict = nodes.ToDictionary(n => n.FdAccountID);
            var rootMap = new Dictionary<int, int>(nodeDict.Count);
            foreach (var n in nodeDict.Values)
            {
                if (n.RootFdAccountID.HasValue && n.RootFdAccountID.Value > 0)
                {
                    rootMap[n.FdAccountID] = n.RootFdAccountID.Value;
                    continue;
                }
                int curr = n.FdAccountID;
                var visited = new HashSet<int> { curr };
                while (nodeDict.TryGetValue(curr, out var info) && info.ParentFdAccountID.HasValue && info.ParentFdAccountID.Value > 0)
                {
                    int parent = info.ParentFdAccountID.Value;
                    if (!visited.Add(parent)) break;
                    curr = parent;
                    if (nodeDict.TryGetValue(curr, out var pInfo) && pInfo.RootFdAccountID.HasValue && pInfo.RootFdAccountID.Value > 0)
                    {
                        curr = pInfo.RootFdAccountID.Value;
                        break;
                    }
                }
                rootMap[n.FdAccountID] = curr;
            }
            return rootMap;
        }

        private static string BuildSameReceiptChainKey(
            bool allowSameReceiptMerge,
            int fdAccountId,
            int branchId,
            int customerId,
            int resolvedRootId,
            bool isPartOfChain,
            string? receiptNo,
            string? legacyAccountNo,
            string? accountNo)
        {
            if (!allowSameReceiptMerge || !isPartOfChain)
                return $"SINGLE_{fdAccountId}";

            string effReceipt = ResolveEffectiveReceiptKey(receiptNo, legacyAccountNo, accountNo);
            if (string.IsNullOrEmpty(effReceipt))
                return $"SINGLE_{fdAccountId}";

            return $"CHAIN_{branchId}_{customerId}_{resolvedRootId}_{effReceipt}";
        }

        private async Task<(List<FdLedgerAccountDto> Accounts, List<FdSchemeLedgerGroupDto> SchemeGroups)> BuildFdAccountLedgersAsync(
            IQueryable<FdAccount> accountsQuery,
            DateTime? fromDate,
            DateTime? toDate)
        {
            toDate = UserContextExtensions.ResolveReportUpperBoundToday(toDate);
            DateTime? sessionCutoffEnd = DateTime.SpecifyKind(toDate.Value.Date.AddDays(1).AddTicks(-1), DateTimeKind.Unspecified);
            if (sessionCutoffEnd.HasValue)
            {
                accountsQuery = accountsQuery.Where(a => a.OpeningDate <= sessionCutoffEnd.Value);
            }

            var accounts = await accountsQuery
                .AsNoTracking()
                .Include(a => a.FdScheme)
                .Include(a => a.Customer)
                .OrderBy(a => a.FdScheme != null ? a.FdScheme.SchemeName : string.Empty)
                .ThenBy(a => a.AccountNo)
                .ThenBy(a => a.FdAccountID)
                .ToListAsync();

            if (accounts.Count == 0)
            {
                return (new List<FdLedgerAccountDto>(), new List<FdSchemeLedgerGroupDto>());
            }

            var accountIds = accounts.Select(a => a.FdAccountID).ToList();
            var txQuery = _context.FdTransactions
                .AsNoTracking()
                .Include(t => t.Voucher)
                .Where(t => accountIds.Contains(t.FdAccountID));
            if (sessionCutoffEnd.HasValue)
            {
                txQuery = txQuery.Where(t => t.TransactionDate <= sessionCutoffEnd.Value);
            }
            var allTransactions = await txQuery.ToListAsync();

            var accrualQuery = _context.FdInterestAccruals
                .AsNoTracking()
                .Where(a => accountIds.Contains(a.FdAccountID));
            if (sessionCutoffEnd.HasValue)
            {
                accrualQuery = accrualQuery.Where(a => a.AccrualDate <= sessionCutoffEnd.Value);
            }
            var accrualDateRows = await accrualQuery
                .Select(a => new { a.FdAccountID, a.AccrualDate })
                .ToListAsync();
            var accrualDatesLookup = accrualDateRows.ToLookup(x => x.FdAccountID, x => x.AccrualDate);

            var misQuery = _context.FdMisPayouts
                .AsNoTracking()
                .Where(m => accountIds.Contains(m.FdAccountID) && m.Status == "Success");
            if (sessionCutoffEnd.HasValue)
            {
                misQuery = misQuery.Where(m => m.PayoutDate <= sessionCutoffEnd.Value);
            }
            var misDateRows = await misQuery
                .Select(m => new { m.FdAccountID, m.PayoutDate })
                .ToListAsync();
            var misDatesLookup = misDateRows.ToLookup(x => x.FdAccountID, x => x.PayoutDate);

            var txByAccountLookup = allTransactions.ToLookup(t => t.FdAccountID);
            DateTime? filterFrom = fromDate?.Date;
            DateTime? filterTo = toDate?.Date;

            var accountLedgerList = new List<FdLedgerAccountDto>(accounts.Count);
            var accountTxMetaByAccountId = new Dictionary<int, List<(DateTime Date, int CycleNo, string DebitCredit, decimal EffectiveBalDr, int TxId, FdLedgerTxDto Dto)>>();
            var accountMetaById = accounts.ToDictionary(a => a.FdAccountID);
            var rawMergedTxByScheme = new Dictionary<int, List<(DateTime Date, string DebitCredit, decimal EffectiveBalDr, int TxId, FdLedgerTxDto Dto)>>();

            foreach (var acc in accounts)
            {
                var rawTransactions = txByAccountLookup[acc.FdAccountID].ToList();
                string custFullName = FormatCustomerFullName(acc.Customer);
                string cifNo = acc.Customer?.CIFNo ?? string.Empty;

                // Compare LegacyAccruedInt only against pre-closure accruals/capitalizations so Closure_Interest never hides LEG-INT-MIG
                decimal preClosureAccrualSum = rawTransactions
                    .Where(t => string.Equals(t.TransactionType, "Accrual", StringComparison.OrdinalIgnoreCase)
                             || string.Equals(t.TransactionType, "Interest_Capitalized", StringComparison.OrdinalIgnoreCase))
                    .Sum(t => t.Amount);

                DateTime resolvedLegacyIntDate = FdLedgerHelper.ResolveLegacyOpeningInterestDate(
                    acc,
                    rawTransactions,
                    accrualDatesLookup[acc.FdAccountID],
                    misDatesLookup[acc.FdAccountID]);
                string openingVoucherNo = $"JV-FD-OP-{acc.AccountNo}";

                var fullTxList = rawTransactions.Select(t =>
                {
                    string drcr = t.DebitCredit?.Trim() ?? string.Empty;
                    if (string.IsNullOrEmpty(drcr))
                    {
                        string tt = (t.TransactionType ?? string.Empty).ToLowerInvariant();
                        drcr = (tt.Contains("opening") || tt.Contains("deposit") || tt.Contains("accrual") || tt.Contains("interest"))
                            ? "Cr"
                            : "Dr";
                    }

                    string rawNarration = t.Voucher?.Narration ?? string.Empty;
                    string rawVoucherNo = t.Voucher?.VoucherNo ?? string.Empty;
                    string vnUpper = rawVoucherNo.ToUpperInvariant();
                    string ttLower = (t.TransactionType ?? string.Empty).ToLowerInvariant();
                    string legPart = !string.IsNullOrWhiteSpace(acc.LegacyAccountNumber) ? $" (जुनी पावती: {acc.LegacyAccountNumber.Trim()})" : string.Empty;
                    bool isOpeningVoucherAccrual = ttLower == "accrual"
                        && string.Equals(rawVoucherNo, openingVoucherNo, StringComparison.OrdinalIgnoreCase);

                    DateTime effectiveTxDate = (isOpeningVoucherAccrual && t.TransactionDate.Date == acc.OpeningDate.Date && resolvedLegacyIntDate > acc.OpeningDate.Date)
                        ? resolvedLegacyIntDate
                        : t.TransactionDate;

                    string narration;

                    if (ttLower == "closure_interest" || ttLower == "interest_capitalized")
                    {
                        narration = rawNarration.Contains("मुदतपूर्व") || vnUpper.Contains("PRECLOSE")
                            ? "मुदतपूर्व व्याज जमा"
                            : (rawNarration.Contains("मुदतपूर्ती") || vnUpper.Contains("MAT") || vnUpper.Contains("CLOSE")
                                ? "मुदतपूर्ती व्याज जमा"
                                : "मुदत ठेव व्याज जमा");
                    }
                    else if (ttLower == "accrual")
                    {
                        narration = isOpeningVoucherAccrual || vnUpper.Contains("LEG-INT")
                            ? $"साचलेले जुने व्याज जमा{legPart}"
                            : (rawNarration.Contains("मुदतपूर्व") || vnUpper.Contains("PRECLOSE")
                                ? "मुदतपूर्व व्याज जमा"
                                : (rawNarration.Contains("मुदतपूर्ती") || vnUpper.Contains("MAT") || vnUpper.Contains("CLOSE")
                                    ? "मुदतपूर्ती व्याज जमा"
                                    : "मुदत ठेव व्याज जमा"));
                    }
                    else if (ttLower.Contains("premature") || vnUpper.Contains("PRECLOSE") || rawNarration.Contains("मुदतपूर्व बंद") || rawNarration.Contains("Premature Close"))
                    {
                        narration = "मुदतपूर्व बंद परतावा";
                    }
                    else if (ttLower.Contains("matur") || vnUpper.Contains("MAT") || vnUpper.Contains("CLOSE") || rawNarration.Contains("मुदतपूर्ती") || rawNarration.Contains("Maturity"))
                    {
                        narration = "मुदतपूर्ती परतावा";
                    }
                    else if (ttLower == "opening" || vnUpper.Contains("FD-OP") || rawNarration.Contains("खाते उघडले") || rawNarration.Contains("Account Opened") || rawNarration.Contains("आरंभिक") || rawNarration.Contains("Migration"))
                    {
                        narration = FdLedgerHelper.BuildOpeningDepositNarration(acc);
                    }
                    else if (ttLower.Contains("renew") || vnUpper.Contains("REN") || rawNarration.Contains("नूतनीकरण") || rawNarration.Contains("Renewal"))
                    {
                        narration = "मुदत ठेव नूतनीकरण";
                    }
                    else if (ttLower == "mis_payout" || vnUpper.Contains("-MIS-") || rawNarration.Contains("मासिक व्याज ट्रान्सफर"))
                    {
                        narration = FdLedgerHelper.BuildMisPayoutNarration(rawNarration, rawVoucherNo);
                    }
                    else if (ttLower == "mis_interest")
                    {
                        narration = FdLedgerHelper.BuildMisInterestNarration(rawNarration, rawVoucherNo);
                    }
                    else if (vnUpper.Contains("INT") || vnUpper.Contains("PROV") || rawNarration.Contains("व्याज जमा") || rawNarration.Contains("व्याज तरतूद") || rawNarration.Contains("Accrued Interest"))
                    {
                        narration = rawNarration.Contains("मुदतपूर्व") || vnUpper.Contains("PRECLOSE")
                            ? "मुदतपूर्व व्याज जमा"
                            : (rawNarration.Contains("मुदतपूर्ती") || vnUpper.Contains("MAT") ? "मुदतपूर्ती व्याज जमा" : "मुदत ठेव व्याज जमा");
                    }
                    else if (string.IsNullOrWhiteSpace(rawNarration) || rawNarration.Contains("???") || rawNarration.Contains("????"))
                    {
                        narration = "मुदत ठेव व्यवहार";
                    }
                    else
                    {
                        narration = rawNarration
                            .Replace(" (FD Account Opened - Cash)", "")
                            .Replace(" (Premature Close - Cash)", "")
                            .Replace(" (Maturity Payout - Cash)", "")
                            .Trim();
                        if (string.IsNullOrWhiteSpace(narration)) narration = "मुदत ठेव व्यवहार";
                    }

                    return new
                    {
                        t.FdTransactionID,
                        TransactionDate = effectiveTxDate,
                        TransactionType = (string?)t.TransactionType,
                        DebitCredit = drcr,
                        t.Amount,
                        VoucherNo = (string?)rawVoucherNo,
                        PassingStatus = (string?)(t.Voucher != null ? (string.IsNullOrWhiteSpace(t.Voucher.Status) ? "Approved" : t.Voucher.Status) : null),
                        Narration = narration
                    };
                }).ToList();

                if (acc.DepositAmount > 0 && !rawTransactions.Any(t => string.Equals(t.TransactionType, "Opening", StringComparison.OrdinalIgnoreCase)))
                {
                    fullTxList.Add(new
                    {
                        FdTransactionID = -3,
                        TransactionDate = acc.OpeningDate,
                        TransactionType = (string?)"Opening",
                        DebitCredit = "Cr",
                        Amount = acc.DepositAmount,
                        VoucherNo = (string?)openingVoucherNo,
                        PassingStatus = (string?)null,
                        Narration = FdLedgerHelper.BuildOpeningDepositNarration(acc)
                    });
                }

                if (acc.IsLegacyAccount && acc.LegacyAccruedInt > 0 && preClosureAccrualSum < acc.LegacyAccruedInt)
                {
                    decimal missingLegacyInt = acc.LegacyAccruedInt - preClosureAccrualSum;
                    string legPart = !string.IsNullOrWhiteSpace(acc.LegacyAccountNumber) ? $" (जुनी पावती: {acc.LegacyAccountNumber.Trim()})" : string.Empty;
                    fullTxList.Add(new
                    {
                        FdTransactionID = -1,
                        TransactionDate = resolvedLegacyIntDate,
                        TransactionType = (string?)"Accrual",
                        DebitCredit = "Cr",
                        Amount = missingLegacyInt,
                        VoucherNo = (string?)"LEG-INT-MIG",
                        PassingStatus = (string?)null,
                        Narration = $"साचलेले जुने व्याज जमा{legPart}"
                    });
                }

                // DirectExpense MIS_Payout (Dr) rows appear ONLY on the Dr column without eroding FD Principal
                var misBalanceImpactMap = FdLedgerHelper.ResolveMisBalanceImpactMap(
                    fullTxList.Select(t => (t.FdTransactionID, t.TransactionDate, t.TransactionType, t.DebitCredit, t.Amount)));

                var closeTx = fullTxList.FirstOrDefault(t => t.DebitCredit == "Dr" && (
                    t.TransactionType == "Premature_Close" ||
                    t.TransactionType == "PrematureClose" ||
                    t.TransactionType == "Maturity" ||
                    t.TransactionType == "Closure" ||
                    t.TransactionType == "Payout" ||
                    t.TransactionType == "Renewal" ||
                    (!string.IsNullOrEmpty(t.VoucherNo) && (t.VoucherNo.Contains("PRECLOSE") || t.VoucherNo.Contains("CLOSE") || t.VoucherNo.Contains("REN")))));
                if (closeTx != null)
                {
                    decimal totalCrBeforeClosure = fullTxList.Where(t => t != closeTx && t.DebitCredit == "Cr").Sum(t => t.Amount);
                    decimal otherDr = fullTxList
                        .Where(t => t != closeTx && t.DebitCredit == "Dr")
                        .Sum(t => FdLedgerHelper.GetEffectiveBalanceDebit(t.FdTransactionID, t.TransactionType, t.Amount, misBalanceImpactMap));
                    decimal netLiabilityBeforeClosure = totalCrBeforeClosure - otherDr;

                    if (closeTx.Amount > netLiabilityBeforeClosure && (closeTx.Amount - netLiabilityBeforeClosure) >= 0.01m)
                    {
                        decimal closureInterest = Math.Round(closeTx.Amount - netLiabilityBeforeClosure, 2);
                        if (!fullTxList.Any(t => t.FdTransactionID == -2))
                        {
                            bool isPremature = (closeTx.TransactionType ?? string.Empty).Contains("Premature") || (!string.IsNullOrEmpty(closeTx.VoucherNo) && closeTx.VoucherNo.Contains("PRECLOSE"));
                            bool isRenewal = closeTx.TransactionType == "Renewal" || (!string.IsNullOrEmpty(closeTx.VoucherNo) && closeTx.VoucherNo.Contains("REN"));
                            fullTxList.Add(new
                            {
                                FdTransactionID = -2,
                                TransactionDate = closeTx.TransactionDate,
                                TransactionType = (string?)"Closure_Interest",
                                DebitCredit = "Cr",
                                Amount = closureInterest,
                                VoucherNo = closeTx.VoucherNo,
                                PassingStatus = closeTx.PassingStatus,
                                Narration = isPremature ? "मुदतपूर्व व्याज जमा" : (isRenewal ? "नूतनीकरण मुदतपूर्ती व्याज जमा" : "मुदतपूर्ती व्याज जमा")
                            });
                        }
                    }
                }

                decimal totalAccruedInt = fullTxList
                    .Where(t => t.DebitCredit == "Cr" && FdLedgerHelper.IsInterestTransaction(t.TransactionType, t.VoucherNo))
                    .Sum(t => t.Amount);

                var sortedTxList = fullTxList
                    .OrderBy(t => t.TransactionDate.Date)
                    .ThenBy(t => FdLedgerHelper.ResolveTransactionSortRank(t.TransactionType, t.DebitCredit, t.VoucherNo))
                    .ThenBy(t => t.FdTransactionID)
                    .ToList();

                decimal openingBal = 0m;
                decimal openingPrincipalBal = 0m;
                decimal openingInterestBal = 0m;
                if (filterFrom.HasValue)
                {
                    var prePeriodTxs = sortedTxList
                        .Where(t => t.TransactionDate.Date < filterFrom.Value)
                        .Select(t => (t.TransactionType, t.DebitCredit, t.Amount, t.VoucherNo));
                    (openingBal, openingPrincipalBal, openingInterestBal) = FdLedgerHelper.SplitOpeningBalances(prePeriodTxs);
                }

                var periodTxs = sortedTxList.Where(t =>
                {
                    if (filterFrom.HasValue && t.TransactionDate.Date < filterFrom.Value) return false;
                    if (filterTo.HasValue && t.TransactionDate.Date > filterTo.Value) return false;
                    return true;
                }).ToList();

                decimal runningBal = openingBal;
                decimal periodTotalDebit = 0m;
                decimal periodTotalCredit = 0m;
                var finalLedgerRows = new List<FdLedgerTxDto>();

                if (!rawMergedTxByScheme.TryGetValue(acc.FdSchemeID, out var schemeMergedList))
                {
                    schemeMergedList = new List<(DateTime, string, decimal, int, FdLedgerTxDto)>();
                    rawMergedTxByScheme[acc.FdSchemeID] = schemeMergedList;
                }

                foreach (var tx in periodTxs)
                {
                    decimal drAmt = tx.DebitCredit == "Dr" ? tx.Amount : 0m;
                    decimal crAmt = tx.DebitCredit == "Cr" ? tx.Amount : 0m;
                    decimal effectiveBalDr = tx.DebitCredit == "Dr"
                        ? FdLedgerHelper.GetEffectiveBalanceDebit(tx.FdTransactionID, tx.TransactionType, tx.Amount, misBalanceImpactMap)
                        : 0m;

                    runningBal += (crAmt - effectiveBalDr);
                    if (Math.Abs(runningBal) < 0.0001m) runningBal = 0m;
                    periodTotalDebit += drAmt;
                    periodTotalCredit += crAmt;

                    var rowDto = new FdLedgerTxDto
                    {
                        FdTransactionID = tx.FdTransactionID,
                        FdAccountID = acc.FdAccountID,
                        AccountNo = acc.AccountNo,
                        LegacyAccountNumber = acc.LegacyAccountNumber,
                        CustomerName = custFullName,
                        CIFNo = cifNo,
                        TransactionDate = tx.TransactionDate.ToString("yyyy-MM-dd"),
                        TransactionType = tx.TransactionType,
                        DebitCredit = tx.DebitCredit,
                        Debit = drAmt,
                        Credit = crAmt,
                        Balance = runningBal,
                        Amount = tx.Amount,
                        VoucherNo = tx.VoucherNo,
                        PassingStatus = tx.PassingStatus,
                        Narration = tx.Narration
                    };
                    finalLedgerRows.Add(rowDto);

                    if (!accountTxMetaByAccountId.TryGetValue(acc.FdAccountID, out var accMetaTxList))
                    {
                        accMetaTxList = new List<(DateTime Date, int CycleNo, string DebitCredit, decimal EffectiveBalDr, int TxId, FdLedgerTxDto Dto)>();
                        accountTxMetaByAccountId[acc.FdAccountID] = accMetaTxList;
                    }
                    accMetaTxList.Add((tx.TransactionDate, acc.RenewalCycleNo, tx.DebitCredit, effectiveBalDr, tx.FdTransactionID, rowDto));

                    schemeMergedList.Add((tx.TransactionDate, tx.DebitCredit, effectiveBalDr, tx.FdTransactionID, new FdLedgerTxDto
                    {
                        FdTransactionID = rowDto.FdTransactionID,
                        FdAccountID = rowDto.FdAccountID,
                        AccountNo = rowDto.AccountNo,
                        LegacyAccountNumber = rowDto.LegacyAccountNumber,
                        CustomerName = rowDto.CustomerName,
                        CIFNo = rowDto.CIFNo,
                        TransactionDate = rowDto.TransactionDate,
                        TransactionType = rowDto.TransactionType,
                        DebitCredit = rowDto.DebitCredit,
                        Debit = rowDto.Debit,
                        Credit = rowDto.Credit,
                        Balance = 0m,
                        Amount = rowDto.Amount,
                        VoucherNo = rowDto.VoucherNo,
                        PassingStatus = rowDto.PassingStatus,
                        Narration = rowDto.Narration
                    }));
                }

                bool isLien = acc.IsLienMarked || !string.IsNullOrWhiteSpace(acc.LienLoanAccountNo);
                decimal closingBal = ((acc.Status == "Closed" || acc.Status == "Closed-Premature") && Math.Abs(runningBal) < 0.01m)
                    ? 0m
                    : runningBal;

                accountLedgerList.Add(new FdLedgerAccountDto
                {
                    FdAccountID = acc.FdAccountID,
                    FdSchemeID = acc.FdSchemeID,
                    SchemeCode = acc.FdScheme?.SchemeCode ?? string.Empty,
                    SchemeName = acc.FdScheme?.SchemeName ?? "Standard Scheme",
                    InterestPostingMethod = acc.FdScheme?.InterestPostingMethod ?? "On Principal",
                    InterestType = acc.FdScheme?.InterestType ?? "Maturity",
                    CustomerID = acc.CustomerID,
                    CustomerName = custFullName,
                    CIFNo = cifNo,
                    LegacyCustomerNo = acc.Customer?.LegacyCustomerNo,
                    AccountNo = acc.AccountNo,
                    LegacyAccountNumber = acc.LegacyAccountNumber,
                    OpeningDate = acc.OpeningDate.ToString("yyyy-MM-dd"),
                    MaturityDate = acc.MaturityDate.ToString("yyyy-MM-dd"),
                    DepositAmount = acc.DepositAmount,
                    InterestRate = acc.InterestRate,
                    MaturityAmount = acc.MaturityAmount,
                    Status = acc.Status,
                    PaymentMode = acc.PaymentMode,
                    NomineeName = acc.NomineeName,
                    NomineeRelation = acc.NomineeRelation,
                    DurationType = acc.DurationType ?? "Months",
                    DurationValue = acc.DurationValue ?? (acc.FdScheme != null ? acc.FdScheme.DurationMonths : 12),
                    DurationInDays = acc.DurationInDays ?? 0,
                    IsLienMarked = isLien,
                    LienLoanAccountNo = acc.LienLoanAccountNo ?? string.Empty,
                    LienAmount = acc.LienAmount ?? 0m,
                    Remarks = acc.Remarks,
                    DurationMonths = acc.FdScheme != null ? acc.FdScheme.DurationMonths : 12,
                    TotalAccruedInterest = totalAccruedInt,
                    OpeningBalance = openingBal,
                    OpeningPrincipalBalance = openingPrincipalBal,
                    OpeningInterestBalance = openingInterestBal,
                    PeriodTotalDebit = periodTotalDebit,
                    PeriodTotalCredit = periodTotalCredit,
                    ClosingBalance = closingBal,
                    Transactions = finalLedgerRows
                });
            }

            // Merge same-receipt renewal chains into ONE continuous Khatavani per institutional FdRenewalReceiptPolicy
            bool allowSameReceiptMerge = await ShouldMergeSameReceiptRenewalChainsAsync();
            if (allowSameReceiptMerge && accountLedgerList.Count > 1)
            {
                var rootMap = BuildRootIdMap(accounts.Select(a => (a.FdAccountID, a.ParentFdAccountID, a.RootFdAccountID)));
                var childRootSet = new HashSet<int>(
                    accounts.Where(a => a.ParentFdAccountID.HasValue && a.ParentFdAccountID.Value > 0)
                            .Select(a => rootMap.TryGetValue(a.FdAccountID, out var rId) ? rId : a.FdAccountID));

                var groupedByChain = accountLedgerList
                    .GroupBy(dto =>
                    {
                        var acc = accountMetaById[dto.FdAccountID];
                        int rootId = rootMap.TryGetValue(acc.FdAccountID, out var rId) ? rId : acc.FdAccountID;
                        bool inChain = acc.RenewalCycleNo > 0
                            || (acc.ParentFdAccountID.HasValue && acc.ParentFdAccountID.Value > 0)
                            || childRootSet.Contains(rootId);
                        return BuildSameReceiptChainKey(
                            allowSameReceiptMerge,
                            acc.FdAccountID,
                            acc.BranchID,
                            acc.CustomerID,
                            rootId,
                            inChain,
                            acc.ReceiptNo,
                            acc.LegacyAccountNumber,
                            acc.AccountNo);
                    })
                    .ToList();

                var mergedAccountLedgers = new List<FdLedgerAccountDto>(groupedByChain.Count);
                foreach (var chainGrp in groupedByChain)
                {
                    var orderedDtos = chainGrp
                        .OrderBy(d => accountMetaById[d.FdAccountID].RenewalCycleNo)
                        .ThenBy(d => accountMetaById[d.FdAccountID].OpeningDate)
                        .ThenBy(d => d.FdAccountID)
                        .ToList();

                    if (orderedDtos.Count == 1)
                    {
                        mergedAccountLedgers.Add(orderedDtos[0]);
                        continue;
                    }

                    var firstDto = orderedDtos.First();
                    var latestDto = orderedDtos.Last();

                    decimal mergedOpening = orderedDtos.Sum(x => x.OpeningBalance);
                    decimal mergedOpeningPrincipal = orderedDtos.Sum(x => x.OpeningPrincipalBalance);
                    decimal mergedOpeningInterest = orderedDtos.Sum(x => x.OpeningInterestBalance);
                    decimal mergedDebit = orderedDtos.Sum(x => x.PeriodTotalDebit);
                    decimal mergedCredit = orderedDtos.Sum(x => x.PeriodTotalCredit);
                    decimal mergedAccruedInt = orderedDtos.Sum(x => x.TotalAccruedInterest);

                    var combinedTxMeta = orderedDtos
                        .SelectMany(d => accountTxMetaByAccountId.TryGetValue(d.FdAccountID, out var lst)
                            ? lst
                            : Enumerable.Empty<(DateTime Date, int CycleNo, string DebitCredit, decimal EffectiveBalDr, int TxId, FdLedgerTxDto Dto)>())
                        .OrderBy(x => x.Date.Date)
                        .ThenBy(x => x.CycleNo)
                        .ThenBy(x => FdLedgerHelper.ResolveTransactionSortRank(x.Dto.TransactionType, x.DebitCredit, x.Dto.VoucherNo))
                        .ThenBy(x => x.TxId)
                        .ToList();

                    decimal chainRunning = mergedOpening;
                    var combinedRows = new List<FdLedgerTxDto>(combinedTxMeta.Count);
                    foreach (var item in combinedTxMeta)
                    {
                        chainRunning += (item.Dto.Credit - item.EffectiveBalDr);
                        if (Math.Abs(chainRunning) < 0.0001m) chainRunning = 0m;
                        item.Dto.Balance = chainRunning;
                        combinedRows.Add(item.Dto);
                    }

                    decimal mergedClosing = ((latestDto.Status == "Closed" || latestDto.Status == "Closed-Premature") && Math.Abs(chainRunning) < 0.01m)
                        ? 0m
                        : chainRunning;

                    // Keep consolidated scheme pool aligned if earlier cycle belonged to a different scheme
                    foreach (var earlierDto in orderedDtos)
                    {
                        if (earlierDto.FdSchemeID != latestDto.FdSchemeID &&
                            rawMergedTxByScheme.TryGetValue(earlierDto.FdSchemeID, out var oldSchemeList))
                        {
                            var toMove = oldSchemeList.Where(x => x.Dto.FdAccountID == earlierDto.FdAccountID).ToList();
                            if (toMove.Count > 0)
                            {
                                oldSchemeList.RemoveAll(x => x.Dto.FdAccountID == earlierDto.FdAccountID);
                                if (!rawMergedTxByScheme.TryGetValue(latestDto.FdSchemeID, out var targetSchemeList))
                                {
                                    targetSchemeList = new List<(DateTime Date, string DebitCredit, decimal EffectiveBalDr, int TxId, FdLedgerTxDto Dto)>();
                                    rawMergedTxByScheme[latestDto.FdSchemeID] = targetSchemeList;
                                }
                                targetSchemeList.AddRange(toMove);
                            }
                        }
                    }

                    mergedAccountLedgers.Add(new FdLedgerAccountDto
                    {
                        FdAccountID = latestDto.FdAccountID,
                        FdSchemeID = latestDto.FdSchemeID,
                        SchemeCode = latestDto.SchemeCode,
                        SchemeName = latestDto.SchemeName,
                        CustomerID = latestDto.CustomerID,
                        CustomerName = latestDto.CustomerName,
                        CIFNo = latestDto.CIFNo,
                        LegacyCustomerNo = latestDto.LegacyCustomerNo,
                        AccountNo = latestDto.AccountNo,
                        LegacyAccountNumber = latestDto.LegacyAccountNumber ?? firstDto.LegacyAccountNumber,
                        OpeningDate = latestDto.OpeningDate,
                        MaturityDate = latestDto.MaturityDate,
                        DepositAmount = latestDto.DepositAmount,
                        InterestRate = latestDto.InterestRate,
                        MaturityAmount = latestDto.MaturityAmount,
                        Status = latestDto.Status,
                        PaymentMode = latestDto.PaymentMode,
                        NomineeName = latestDto.NomineeName ?? firstDto.NomineeName,
                        NomineeRelation = latestDto.NomineeRelation ?? firstDto.NomineeRelation,
                        DurationType = latestDto.DurationType,
                        DurationValue = latestDto.DurationValue,
                        DurationInDays = latestDto.DurationInDays,
                        IsLienMarked = latestDto.IsLienMarked,
                        LienLoanAccountNo = latestDto.LienLoanAccountNo,
                        LienAmount = latestDto.LienAmount,
                        Remarks = latestDto.Remarks,
                        DurationMonths = latestDto.DurationMonths,
                        TotalAccruedInterest = mergedAccruedInt,
                        OpeningBalance = mergedOpening,
                        OpeningPrincipalBalance = mergedOpeningPrincipal,
                        OpeningInterestBalance = mergedOpeningInterest,
                        PeriodTotalDebit = mergedDebit,
                        PeriodTotalCredit = mergedCredit,
                        ClosingBalance = mergedClosing,
                        RenewalCount = orderedDtos.Count - 1,
                        OriginalOpeningDate = firstDto.OpeningDate,
                        Transactions = combinedRows
                    });
                }

                accountLedgerList = mergedAccountLedgers;
            }

            // Group scheme-wise and compute chronological consolidated ledger per scheme
            var schemeGroups = accountLedgerList
                .GroupBy(a => new { a.FdSchemeID, a.SchemeName, a.SchemeCode })
                .OrderBy(g => g.Key.SchemeName)
                .ThenBy(g => g.Key.FdSchemeID)
                .Select(g =>
                {
                    var groupAccounts = g.OrderBy(a => a.CustomerName).ThenBy(a => a.AccountNo).ThenBy(a => a.FdAccountID).ToList();
                    decimal grpOpening = groupAccounts.Sum(a => a.OpeningBalance);
                    decimal grpOpeningPrincipal = groupAccounts.Sum(a => a.OpeningPrincipalBalance);
                    decimal grpOpeningInterest = groupAccounts.Sum(a => a.OpeningInterestBalance);
                    decimal grpDr = groupAccounts.Sum(a => a.PeriodTotalDebit);
                    decimal grpCr = groupAccounts.Sum(a => a.PeriodTotalCredit);
                    decimal grpClosing = groupAccounts.Sum(a => a.ClosingBalance);

                    var rawMerged = rawMergedTxByScheme.TryGetValue(g.Key.FdSchemeID, out var list)
                        ? list
                        : new List<(DateTime Date, string DebitCredit, decimal EffectiveBalDr, int TxId, FdLedgerTxDto Dto)>();

                    decimal consRunning = grpOpening;
                    var mergedRows = rawMerged
                        .OrderBy(x => x.Date.Date)
                        .ThenBy(x => FdLedgerHelper.ResolveTransactionSortRank(x.Dto.TransactionType, x.DebitCredit, x.Dto.VoucherNo))
                        .ThenBy(x => x.Dto.AccountNo)
                        .ThenBy(x => x.TxId)
                        .Select(x =>
                        {
                            consRunning += (x.Dto.Credit - x.EffectiveBalDr);
                            if (Math.Abs(consRunning) < 0.0001m) consRunning = 0m;
                            x.Dto.Balance = consRunning;
                            return x.Dto;
                        })
                        .ToList();

                    decimal consClosing = Math.Abs(consRunning) < 0.01m && grpClosing == 0m ? 0m : grpClosing;

                    return new FdSchemeLedgerGroupDto
                    {
                        FdSchemeID = g.Key.FdSchemeID,
                        SchemeName = g.Key.SchemeName,
                        SchemeCode = g.Key.SchemeCode,
                        AccountsCount = groupAccounts.Count,
                        TotalDepositAmount = groupAccounts.Sum(a => a.DepositAmount),
                        TotalMaturityAmount = groupAccounts.Sum(a => a.MaturityAmount),
                        OpeningBalance = grpOpening,
                        OpeningPrincipalBalance = grpOpeningPrincipal,
                        OpeningInterestBalance = grpOpeningInterest,
                        PeriodTotalDebit = grpDr,
                        PeriodTotalCredit = grpCr,
                        ClosingBalance = consClosing,
                        Accounts = groupAccounts,
                        Consolidated = new FdConsolidatedLedgerDto
                        {
                            AccountsCount = groupAccounts.Count,
                            TotalDepositAmount = groupAccounts.Sum(a => a.DepositAmount),
                            TotalMaturityAmount = groupAccounts.Sum(a => a.MaturityAmount),
                            OpeningBalance = grpOpening,
                            OpeningPrincipalBalance = grpOpeningPrincipal,
                            OpeningInterestBalance = grpOpeningInterest,
                            PeriodTotalDebit = grpDr,
                            PeriodTotalCredit = grpCr,
                            ClosingBalance = consClosing,
                            Transactions = mergedRows
                        }
                    };
                })
                .ToList();

            return (accountLedgerList, schemeGroups);
        }

        // GET: api/Reports/FdAccountKhatavani/123
        [HttpGet("FdAccountKhatavani/{fdAccountId}")]
        public async Task<IActionResult> GetFdAccountKhatavani(int fdAccountId)
        {
            var target = await _context.FdAccounts
                .AsNoTracking()
                .Include(f => f.FdScheme)
                .FirstOrDefaultAsync(f => f.FdAccountID == fdAccountId);
            if (target == null)
            {
                return NotFound(new { message = "मुदत ठेव खाते सापडले नाही." });
            }

            bool allowSameReceiptMerge = await ShouldMergeSameReceiptRenewalChainsAsync();
            var chainIds = new HashSet<int> { target.FdAccountID };
            if (allowSameReceiptMerge)
            {
                int rootId = target.RootFdAccountID.HasValue && target.RootFdAccountID.Value > 0
                    ? target.RootFdAccountID.Value
                    : target.FdAccountID;
                var siblingIds = await _context.FdAccounts
                    .AsNoTracking()
                    .Where(f => f.CustomerID == target.CustomerID &&
                                f.BranchID == target.BranchID &&
                                (f.FdAccountID == rootId || f.RootFdAccountID == rootId || f.ParentFdAccountID == target.FdAccountID || f.FdAccountID == target.ParentFdAccountID))
                    .Select(f => f.FdAccountID)
                    .ToListAsync();
                foreach (var sid in siblingIds) chainIds.Add(sid);
            }

            var accountsQuery = _context.FdAccounts
                .AsNoTracking()
                .Where(f => chainIds.Contains(f.FdAccountID));

            var (ledgers, _) = await BuildFdAccountLedgersAsync(accountsQuery, null, null);
            var dto = ledgers.FirstOrDefault(l => l.FdAccountID == fdAccountId) ?? ledgers.FirstOrDefault();
            if (dto == null)
            {
                return NotFound(new { message = "मुदत ठेव खातावणी तपशील उपलब्ध नाही." });
            }

            // Ensure scheme InterestPostingMethod & InterestType are preserved even after chain merge
            string postingMethod = target.FdScheme?.InterestPostingMethod ?? dto.InterestPostingMethod ?? "On Principal";
            string interestType = target.FdScheme?.InterestType ?? dto.InterestType ?? "Maturity";
            dto.InterestPostingMethod = postingMethod;
            dto.InterestType = interestType;

            bool isOnInterest = string.Equals(postingMethod, "On Interest", StringComparison.OrdinalIgnoreCase);

            decimal runPrincipal = 0m;
            decimal runInterest = 0m;
            decimal runCombined = 0m;
            decimal totalInterestPosted = 0m;
            decimal totalInterestPaid = 0m;

            foreach (var tx in dto.Transactions)
            {
                string tt = (tx.TransactionType ?? string.Empty).Trim();
                bool isIntTx = FdLedgerHelper.IsInterestTransaction(tt, tx.VoucherNo);
                bool isMisPay = string.Equals(tt, "MIS_Payout", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(tt, "Interest_Payout", StringComparison.OrdinalIgnoreCase)
                    || (string.Equals(tx.DebitCredit, "Dr", StringComparison.OrdinalIgnoreCase) &&
                        ((tx.VoucherNo ?? string.Empty).Contains("-MIS-", StringComparison.OrdinalIgnoreCase) ||
                         (tx.Narration ?? string.Empty).Contains("मासिक व्याज", StringComparison.OrdinalIgnoreCase)));
                bool isCapTx = string.Equals(tt, "Interest_Capitalized", StringComparison.OrdinalIgnoreCase)
                    || (isOnInterest && isIntTx && string.Equals(tx.DebitCredit, "Cr", StringComparison.OrdinalIgnoreCase));

                tx.IsInterestPosting = isIntTx && string.Equals(tx.DebitCredit, "Cr", StringComparison.OrdinalIgnoreCase);
                tx.IsCapitalizedInterest = isCapTx;

                if (isOnInterest)
                {
                    // On Interest (व्याजावर व्याज): interest postings capitalize into deposit running balance
                    if (tx.IsInterestPosting)
                    {
                        tx.InterestCredit = tx.Credit;
                        totalInterestPosted += tx.Credit;
                        runCombined += tx.Credit;
                    }
                    else if (isMisPay || (isIntTx && string.Equals(tx.DebitCredit, "Dr", StringComparison.OrdinalIgnoreCase)))
                    {
                        tx.InterestDebit = tx.Debit;
                        totalInterestPaid += tx.Debit;
                        runCombined = Math.Max(0m, runCombined - tx.Debit);
                    }
                    else
                    {
                        runPrincipal += (tx.Credit - tx.Debit);
                        runCombined += (tx.Credit - tx.Debit);
                    }

                    if (Math.Abs(runCombined) < 0.01m) runCombined = 0m;
                    tx.PrincipalBalance = Math.Max(0m, runPrincipal);
                    tx.InterestBalance = Math.Max(0m, runCombined - runPrincipal);
                    tx.Balance = Math.Max(0m, runCombined);
                }
                else
                {
                    // On Principal (मुद्दलावर व्याज): principal stays intact; interest postings & payouts tracked separately
                    if (tx.IsInterestPosting)
                    {
                        tx.InterestCredit = tx.Credit;
                        totalInterestPosted += tx.Credit;
                        runInterest += tx.Credit;
                    }
                    else if (isMisPay || (isIntTx && string.Equals(tx.DebitCredit, "Dr", StringComparison.OrdinalIgnoreCase)))
                    {
                        tx.InterestDebit = tx.Debit;
                        totalInterestPaid += tx.Debit;
                        runInterest = Math.Max(0m, runInterest - tx.Debit);
                    }
                    else
                    {
                        runPrincipal += (tx.Credit - tx.Debit);
                    }

                    if (Math.Abs(runPrincipal) < 0.01m) runPrincipal = 0m;
                    if (Math.Abs(runInterest) < 0.01m) runInterest = 0m;
                    tx.PrincipalBalance = Math.Max(0m, runPrincipal);
                    tx.InterestBalance = Math.Max(0m, runInterest);
                    tx.Balance = Math.Max(0m, runPrincipal);
                }
            }

            return Ok(new
            {
                account = dto,
                interestPostingMethod = postingMethod,
                interestType,
                isOnInterest,
                totalInterestPosted,
                totalInterestPaid,
                closingPrincipalBalance = Math.Max(0m, runPrincipal),
                closingInterestBalance = isOnInterest ? Math.Max(0m, runCombined - runPrincipal) : Math.Max(0m, runInterest),
                closingCombinedBalance = isOnInterest ? Math.Max(0m, runCombined) : Math.Max(0m, runPrincipal)
            });
        }

        // GET: api/Reports/fd-ledger-options?branchID=&fdSchemeID=
        [HttpGet("fd-ledger-options")]
        public async Task<IActionResult> GetFdLedgerOptions(
            [FromQuery] int? branchID = null,
            [FromQuery] int? fdSchemeID = null)
        {
            try
            {
                int? effectiveBranchId = User?.ResolveOptionalBranchId(branchID.HasValue && branchID.Value > 0 ? branchID.Value : null);
                var query = _context.FdAccounts.AsNoTracking().AsQueryable();

                if (effectiveBranchId.HasValue && effectiveBranchId.Value > 0)
                    query = query.Where(f => f.BranchID == effectiveBranchId.Value || f.BranchID == 0);

                if (fdSchemeID.HasValue && fdSchemeID.Value > 0)
                    query = query.Where(f => f.FdSchemeID == fdSchemeID.Value);

                var rawRows = await query
                    .Select(f => new
                    {
                        f.FdAccountID,
                        f.BranchID,
                        f.CustomerID,
                        f.FdSchemeID,
                        f.ParentFdAccountID,
                        f.RootFdAccountID,
                        f.RenewalCycleNo,
                        f.AccountNo,
                        f.LegacyAccountNumber,
                        f.ReceiptNo,
                        f.DepositAmount,
                        f.MaturityAmount,
                        f.Status,
                        f.OpeningDate,
                        SchemeName = f.FdScheme != null ? f.FdScheme.SchemeName : string.Empty,
                        CIFNo = f.Customer != null ? (f.Customer.CIFNo ?? string.Empty) : string.Empty,
                        LegacyCustomerNo = f.Customer != null ? f.Customer.LegacyCustomerNo : null,
                        FirstName = f.Customer != null ? f.Customer.FirstName : string.Empty,
                        MiddleName = f.Customer != null ? f.Customer.MiddleName : null,
                        LastName = f.Customer != null ? f.Customer.LastName : string.Empty,
                        FirstNameEng = f.Customer != null ? f.Customer.FirstNameEng : null,
                        MiddleNameEng = f.Customer != null ? f.Customer.MiddleNameEng : null,
                        LastNameEng = f.Customer != null ? f.Customer.LastNameEng : null,
                        NickName = f.Customer != null ? f.Customer.NickName : null,
                        MobileNo = f.Customer != null ? (f.Customer.MobileNo ?? string.Empty) : string.Empty
                    })
                    .ToListAsync();

                // Deduplicate same-receipt renewal chains so dropdown shows ONE entry (latest cycle) per retained receipt
                bool allowSameReceiptMerge = await ShouldMergeSameReceiptRenewalChainsAsync();
                if (allowSameReceiptMerge && rawRows.Count > 1)
                {
                    var optRootMap = BuildRootIdMap(rawRows.Select(r => (r.FdAccountID, r.ParentFdAccountID, r.RootFdAccountID)));
                    var optChildRoots = new HashSet<int>(
                        rawRows.Where(r => r.ParentFdAccountID.HasValue && r.ParentFdAccountID.Value > 0)
                               .Select(r => optRootMap.TryGetValue(r.FdAccountID, out var rId) ? rId : r.FdAccountID));

                    rawRows = rawRows
                        .GroupBy(r =>
                        {
                            int rootId = optRootMap.TryGetValue(r.FdAccountID, out var rId) ? rId : r.FdAccountID;
                            bool inChain = r.RenewalCycleNo > 0
                                || (r.ParentFdAccountID.HasValue && r.ParentFdAccountID.Value > 0)
                                || optChildRoots.Contains(rootId);
                            return BuildSameReceiptChainKey(
                                allowSameReceiptMerge,
                                r.FdAccountID,
                                r.BranchID,
                                r.CustomerID,
                                rootId,
                                inChain,
                                r.ReceiptNo,
                                r.LegacyAccountNumber,
                                r.AccountNo);
                        })
                        .Select(g => g
                            .OrderByDescending(x => x.RenewalCycleNo)
                            .ThenByDescending(x => x.OpeningDate)
                            .ThenByDescending(x => x.FdAccountID)
                            .First())
                        .ToList();
                }

                string BuildFullName(string? fName, string? mName, string? lName) =>
                    $"{fName} {mName} {lName}".Replace("  ", " ").Trim();

                var accountOptions = rawRows
                    .Select(r =>
                    {
                        string engName = BuildFullName(r.FirstNameEng, r.MiddleNameEng, r.LastNameEng);
                        string marName = BuildFullName(r.FirstName, r.MiddleName, r.LastName);
                        string fullName = !string.IsNullOrWhiteSpace(marName) ? marName : engName;
                        return new FdLedgerAccountOptionDto
                        {
                            FdAccountID = r.FdAccountID,
                            CustomerID = r.CustomerID,
                            FdSchemeID = r.FdSchemeID,
                            SchemeName = r.SchemeName,
                            AccountNo = r.AccountNo,
                            LegacyAccountNumber = string.IsNullOrWhiteSpace(r.LegacyAccountNumber) ? null : r.LegacyAccountNumber.Trim(),
                            ReceiptNo = string.IsNullOrWhiteSpace(r.ReceiptNo) ? null : r.ReceiptNo.Trim(),
                            DepositAmount = r.DepositAmount,
                            MaturityAmount = r.MaturityAmount,
                            Status = r.Status,
                            OpeningDate = r.OpeningDate.ToString("yyyy-MM-dd"),
                            CustomerName = fullName,
                            CustomerNameEng = engName,
                            NickName = string.IsNullOrWhiteSpace(r.NickName) ? null : r.NickName.Trim(),
                            CIFNo = r.CIFNo,
                            LegacyCustomerNo = r.LegacyCustomerNo,
                            MobileNo = r.MobileNo
                        };
                    })
                    .OrderBy(a => a.LegacyAccountNumber ?? a.ReceiptNo ?? a.AccountNo)
                    .ThenBy(a => a.AccountNo)
                    .ThenBy(a => a.FdAccountID)
                    .ToList();

                var customerOptions = rawRows
                    .GroupBy(r => r.CustomerID)
                    .Select(g =>
                    {
                        var first = g.First();
                        string engName = BuildFullName(first.FirstNameEng, first.MiddleNameEng, first.LastNameEng);
                        string marName = BuildFullName(first.FirstName, first.MiddleName, first.LastName);
                        string fullName = !string.IsNullOrWhiteSpace(marName) ? marName : engName;

                        var accNos = g
                            .SelectMany(x => new[] { x.LegacyAccountNumber, x.ReceiptNo, x.AccountNo })
                            .Where(s => !string.IsNullOrWhiteSpace(s))
                            .Select(s => s!.Trim())
                            .Distinct(StringComparer.OrdinalIgnoreCase)
                            .ToList();

                        var schemeNames = g
                            .Select(x => x.SchemeName)
                            .Where(s => !string.IsNullOrWhiteSpace(s))
                            .Distinct(StringComparer.OrdinalIgnoreCase)
                            .ToList();

                        return new FdLedgerCustomerOptionDto
                        {
                            CustomerID = g.Key,
                            CIFNo = first.CIFNo,
                            LegacyCustomerNo = first.LegacyCustomerNo,
                            CustomerName = fullName,
                            CustomerNameEng = engName,
                            NickName = string.IsNullOrWhiteSpace(first.NickName) ? null : first.NickName.Trim(),
                            MobileNo = first.MobileNo,
                            FdCount = g.Count(),
                            TotalDepositAmount = g.Sum(x => x.DepositAmount),
                            AccountNumbers = accNos,
                            SchemeNames = schemeNames
                        };
                    })
                    .OrderBy(c => c.CustomerName)
                    .ThenBy(c => c.CIFNo)
                    .ToList();

                return Ok(new FdLedgerOptionsResponseDto
                {
                    BranchID = effectiveBranchId,
                    FdSchemeID = fdSchemeID,
                    TotalAccountsCount = rawRows.Count,
                    TotalDepositAmount = rawRows.Sum(r => r.DepositAmount),
                    Customers = customerOptions,
                    Accounts = accountOptions
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "मुदत ठेव खातेदार यादी लोड करताना त्रुटी आली.", error = ex.Message });
            }
        }

        // GET: api/Reports/fd-ledger-statement?branchID=&fdSchemeID=&customerID=&fdAccountId=&fromDate=&toDate=
        [HttpGet("fd-ledger-statement")]
        public async Task<IActionResult> GetFdLedgerStatement(
            [FromQuery] int? branchID = null,
            [FromQuery] int? fdSchemeID = null,
            [FromQuery] int? customerID = null,
            [FromQuery] int? fdAccountId = null,
            [FromQuery] DateTime? fromDate = null,
            [FromQuery] DateTime? toDate = null)
        {
            try
            {
                int? effectiveBranchId = User?.ResolveOptionalBranchId(branchID.HasValue && branchID.Value > 0 ? branchID.Value : null);
                bool isAllCustomers = !customerID.HasValue || customerID.Value <= 0;

                Customer? customer = null;
                Member? member = null;
                int? targetCustId = null;

                if (!isAllCustomers)
                {
                    customer = await _context.Customers.AsNoTracking().Include(c => c.Branch).FirstOrDefaultAsync(c => c.CustomerID == customerID!.Value);
                    if (customer != null)
                    {
                        member = await _context.Members.AsNoTracking().Include(m => m.Branch).FirstOrDefaultAsync(m => m.CustomerID == customer.CustomerID);
                    }
                    else
                    {
                        member = await _context.Members.AsNoTracking().Include(m => m.Customer).Include(m => m.Branch).FirstOrDefaultAsync(m => m.MemberID == customerID!.Value);
                        if (member?.CustomerID != null)
                        {
                            customer = member.Customer ?? await _context.Customers.AsNoTracking().Include(c => c.Branch).FirstOrDefaultAsync(c => c.CustomerID == member.CustomerID.Value);
                        }
                    }

                    if (customer == null && member == null)
                        return NotFound("सभासद किंवा खातेदार सापडला नाही.");

                    targetCustId = customer?.CustomerID ?? member?.CustomerID;
                }

                var accountsQuery = _context.FdAccounts.AsQueryable();
                if (effectiveBranchId.HasValue && effectiveBranchId.Value > 0)
                    accountsQuery = accountsQuery.Where(a => a.BranchID == effectiveBranchId.Value || a.BranchID == 0);

                if (fdSchemeID.HasValue && fdSchemeID.Value > 0)
                    accountsQuery = accountsQuery.Where(a => a.FdSchemeID == fdSchemeID.Value);

                if (targetCustId.HasValue)
                    accountsQuery = accountsQuery.Where(a => a.CustomerID == targetCustId.Value);

                if (fdAccountId.HasValue && fdAccountId.Value > 0)
                {
                    bool allowSameReceiptMerge = await ShouldMergeSameReceiptRenewalChainsAsync();
                    var targetAcc = await _context.FdAccounts
                        .AsNoTracking()
                        .Where(a => a.FdAccountID == fdAccountId.Value)
                        .Select(a => new { a.FdAccountID, a.BranchID, a.CustomerID, a.ParentFdAccountID, a.RootFdAccountID, a.RenewalCycleNo, a.ReceiptNo, a.LegacyAccountNumber, a.AccountNo })
                        .FirstOrDefaultAsync();

                    if (allowSameReceiptMerge && targetAcc != null)
                    {
                        string targetReceipt = ResolveEffectiveReceiptKey(targetAcc.ReceiptNo, targetAcc.LegacyAccountNumber, targetAcc.AccountNo);
                        var custChainNodes = await _context.FdAccounts
                            .AsNoTracking()
                            .Where(a => a.BranchID == targetAcc.BranchID && a.CustomerID == targetAcc.CustomerID)
                            .Select(a => new { a.FdAccountID, a.ParentFdAccountID, a.RootFdAccountID, a.RenewalCycleNo, a.ReceiptNo, a.LegacyAccountNumber, a.AccountNo })
                            .ToListAsync();

                        var rootMap = BuildRootIdMap(custChainNodes.Select(n => (n.FdAccountID, n.ParentFdAccountID, n.RootFdAccountID)));
                        int targetRootId = rootMap.TryGetValue(targetAcc.FdAccountID, out var rId) ? rId : targetAcc.FdAccountID;

                        var sameReceiptChainIds = custChainNodes
                            .Where(n =>
                                (rootMap.TryGetValue(n.FdAccountID, out var nRoot) ? nRoot : n.FdAccountID) == targetRootId &&
                                ResolveEffectiveReceiptKey(n.ReceiptNo, n.LegacyAccountNumber, n.AccountNo) == targetReceipt)
                            .Select(n => n.FdAccountID)
                            .Distinct()
                            .ToList();

                        if (sameReceiptChainIds.Count > 1)
                        {
                            // Expand across full same-receipt chain (ignore scheme filter so parent cycles are never cut off)
                            accountsQuery = _context.FdAccounts.Where(a => sameReceiptChainIds.Contains(a.FdAccountID));
                        }
                        else
                        {
                            accountsQuery = accountsQuery.Where(a => a.FdAccountID == fdAccountId.Value);
                        }
                    }
                    else
                    {
                        accountsQuery = accountsQuery.Where(a => a.FdAccountID == fdAccountId.Value);
                    }
                }

                var (accountLedgers, schemeGroups) = await BuildFdAccountLedgersAsync(accountsQuery, fromDate, toDate);

                string selectedSchemeName = "सर्व ठेव प्रकार";
                if (fdSchemeID.HasValue && fdSchemeID.Value > 0)
                {
                    selectedSchemeName = await _context.FdSchemes
                        .AsNoTracking()
                        .Where(s => s.FdSchemeID == fdSchemeID.Value)
                        .Select(s => s.SchemeName)
                        .FirstOrDefaultAsync() ?? "निवडलेली ठेव योजना";
                }

                string branchName = "सर्व शाखा";
                if (effectiveBranchId.HasValue && effectiveBranchId.Value > 0)
                {
                    branchName = await _context.Branches
                        .AsNoTracking()
                        .Where(b => b.BranchID == effectiveBranchId.Value)
                        .Select(b => b.BranchName)
                        .FirstOrDefaultAsync() ?? "मुख्य शाखा";
                }
                else if (customer?.Branch?.BranchName != null)
                {
                    branchName = customer.Branch.BranchName;
                }

                string fullName = isAllCustomers
                    ? $"सर्व खातेदार ({selectedSchemeName})"
                    : FormatCustomerFullName(customer);

                return Ok(new FdLedgerStatementResponseDto
                {
                    CustomerID = targetCustId ?? 0,
                    CustomerName = fullName,
                    MemberID = member?.MemberID ?? (customer?.CustomerID ?? 0),
                    MemberCode = member?.MemberCode ?? (customer?.CIFNo ?? string.Empty),
                    CIFNo = customer?.CIFNo ?? (isAllCustomers ? "ALL" : string.Empty),
                    LegacyCustomerNo = customer?.LegacyCustomerNo,
                    MemberName = fullName,
                    MobileNo = customer?.MobileNo ?? string.Empty,
                    Address = customer?.Address ?? string.Empty,
                    BranchName = branchName,
                    IsAllCustomers = isAllCustomers,
                    SelectedSchemeId = fdSchemeID ?? 0,
                    SelectedSchemeName = selectedSchemeName,
                    TotalFDAccountsCount = accountLedgers.Count,
                    TotalPrincipalInvested = accountLedgers.Sum(a => a.DepositAmount),
                    TotalMaturityValue = accountLedgers.Sum(a => a.MaturityAmount),
                    TotalOpeningBalance = schemeGroups.Sum(g => g.OpeningBalance),
                    TotalOpeningPrincipalBalance = schemeGroups.Sum(g => g.OpeningPrincipalBalance),
                    TotalOpeningInterestBalance = schemeGroups.Sum(g => g.OpeningInterestBalance),
                    TotalPeriodDebit = schemeGroups.Sum(g => g.PeriodTotalDebit),
                    TotalPeriodCredit = schemeGroups.Sum(g => g.PeriodTotalCredit),
                    TotalClosingBalance = schemeGroups.Sum(g => g.ClosingBalance),
                    FromDate = fromDate?.ToString("yyyy-MM-dd"),
                    ToDate = toDate?.ToString("yyyy-MM-dd"),
                    Accounts = accountLedgers,
                    SchemeGroups = schemeGroups
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "मुदत ठेव खातावणी लोड करताना त्रुटी आली.", error = ex.Message });
            }
        }

        // GET: api/Reports/fd-member-ledger/5
        [HttpGet("fd-member-ledger/{memberId}")]
        public Task<IActionResult> GetFdMemberLedgerReport(
            int memberId,
            [FromQuery] DateTime? fromDate = null,
            [FromQuery] DateTime? toDate = null,
            [FromQuery] int? fdAccountId = null,
            [FromQuery] int? branchID = null,
            [FromQuery] int? fdSchemeID = null)
        {
            return GetFdLedgerStatement(
                branchID: branchID,
                fdSchemeID: fdSchemeID,
                customerID: memberId > 0 ? memberId : null,
                fdAccountId: fdAccountId,
                fromDate: fromDate,
                toDate: toDate);
        }

        // GET: api/Reports/fd-voucher-passing
        [HttpGet("fd-voucher-passing")]
        public async Task<IActionResult> GetFdVoucherPassing([FromQuery] int? branchId, [FromQuery] DateTime? fromDate, [FromQuery] DateTime? toDate, [FromQuery] string? status)
        {
            try
            {
                toDate = UserContextExtensions.ResolveReportUpperBoundToday(toDate);
                var query = _context.Vouchers
                    .AsNoTracking()
                    .Include(v => v.Branch)
                    .Include(v => v.VoucherDetails)
                        .ThenInclude(vd => vd.Customer)
                    .Where(v =>
                        (v.VoucherNo != null && (
                            v.VoucherNo.StartsWith("JV-FD-") ||
                            v.VoucherNo.StartsWith("PAY-FD-") ||
                            v.VoucherNo.StartsWith("PMT-FD-") ||
                            v.VoucherNo.StartsWith("REC-FD-") || v.VoucherNo.StartsWith("RV-FD-") || v.VoucherNo.StartsWith("PV-MIS-") || v.VoucherNo.StartsWith("JV-MIS-"))) ||
                        (v.Narration != null && (v.Narration.Contains("मुदत ठेव") || v.Narration.Contains("FD Renewal") || v.Narration.Contains("FD Maturity"))))
                    .AsQueryable();

                if (branchId.HasValue && branchId.Value > 0)
                    query = query.Where(v => v.BranchID == branchId.Value);

                if (fromDate.HasValue)
                    query = query.Where(v => v.VoucherDate >= fromDate.Value.Date);

                if (toDate.HasValue)
                    query = query.Where(v => v.VoucherDate <= toDate.Value.Date.AddDays(1).AddTicks(-1));

                if (!string.IsNullOrEmpty(status) && status != "ALL")
                    query = query.Where(v => v.Status == status);

                var rawVouchers = await query
                    .OrderByDescending(v => v.VoucherDate)
                    .ThenByDescending(v => v.VoucherID)
                    .Take(500)
                    .ToListAsync();

                string[] fdVoucherPrefixes = {
                    "JV-FD-REN-", "PAY-FD-INT-", "JV-FD-INT-",
                    "REC-FD-OP-", "JV-FD-OP-", "REC-FD-", "JV-FD-",
                    "JV-FD-PRECLOSE-", "PAY-FD-PRECLOSE-", "PMT-FD-PRECLOSE-",
                    "JV-FD-CLOSE-", "PAY-FD-CLOSE-", "PMT-FD-CLOSE-",
                    "REC-FD-BLK-", "JV-FD-BLK-", "PV-MIS-", "JV-MIS-", "RV-FD-", "JV-FD-PROV-", "JV-FD-ACC-"
                };

                var list = rawVouchers.Select(v =>
                {
                    string vNo = v.VoucherNo ?? "";
                    string accNo = vNo;
                    foreach (var pfx in fdVoucherPrefixes)
                    {
                        if (vNo.StartsWith(pfx, StringComparison.OrdinalIgnoreCase))
                        {
                            accNo = vNo.Substring(pfx.Length).Trim();
                            break;
                        }
                    }

                    string txType = "व्याज तरतूद";
                    string badge = "bg-amber-100 text-amber-800";
                    if (vNo.Contains("-FD-REN-", StringComparison.OrdinalIgnoreCase))
                    {
                        txType = "मुदत ठेव नूतनीकरण";
                        badge = "bg-indigo-100 text-indigo-800";
                    }
                    else if (vNo.Contains("-FD-INT-", StringComparison.OrdinalIgnoreCase))
                    {
                        txType = "नूतनीकरण व्याज परतावा";
                        badge = "bg-purple-100 text-purple-800";
                    }
                    else if (vNo.StartsWith("PV-MIS-", StringComparison.OrdinalIgnoreCase) || vNo.StartsWith("JV-MIS-", StringComparison.OrdinalIgnoreCase)) { txType = "मासिक व्याज परतावा (MIS)"; badge = "bg-teal-100 text-teal-800"; } else if (vNo.Contains("PRECLOSE", StringComparison.OrdinalIgnoreCase))
                    {
                        txType = "मुदतपूर्व परतावा";
                        badge = "bg-rose-100 text-rose-800";
                    }
                    else if (vNo.Contains("CLOSE", StringComparison.OrdinalIgnoreCase))
                    {
                        txType = "मुदतपूर्ती परतावा";
                        badge = "bg-emerald-100 text-emerald-800";
                    }
                    else if (vNo.StartsWith("REC-FD-OP-", StringComparison.OrdinalIgnoreCase) ||
                             vNo.StartsWith("REC-FD-", StringComparison.OrdinalIgnoreCase) ||
                             vNo.StartsWith("RV-FD-", StringComparison.OrdinalIgnoreCase) || vNo.StartsWith("JV-FD-", StringComparison.OrdinalIgnoreCase))
                    {
                        txType = "नवीन मुदत ठेव जमा";
                        badge = "bg-blue-100 text-blue-800";
                    }
                    else if (vNo.StartsWith("JV-FD-OP-", StringComparison.OrdinalIgnoreCase))
                    {
                        txType = "आरंभिक शिल्लक";
                        badge = "bg-sky-100 text-sky-800";
                    }

                    var cust = v.VoucherDetails?.FirstOrDefault(vd => vd.Customer != null)?.Customer;
                    string custName = cust != null
                        ? $"{cust.FirstName} {cust.LastName}".Trim()
                        : (v.Narration ?? "-");
                    string custCode = cust?.CIFNo ?? "";

                    return new
                    {
                        v.VoucherID,
                        v.VoucherNo,
                        VoucherDate = v.VoucherDate.ToString("yyyy-MM-dd"),
                        BranchName = v.Branch != null ? v.Branch.BranchName : "मुख्य शाखा",
                        AccountNo = accNo,
                        CustomerName = custName,
                        CustomerCode = custCode,
                        TransactionType = txType,
                        TypeBadge = badge,
                        v.VoucherType,
                        v.TotalAmount,
                        Status = string.IsNullOrWhiteSpace(v.Status) ? "Pending" : v.Status,
                        ScrollNo = v.ScrollNo,
                        v.Narration,
                        CreatedBy = "Admin",
                        ApprovedBy = v.ApprovedBy.HasValue ? "Admin" : "-",
                        ApprovedOn = v.ApprovedOn.HasValue ? v.ApprovedOn.Value.ToString("yyyy-MM-dd") : "-"
                    };
                }).ToList();

                return Ok(list);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "FD व्हाउचर पासिंग डेटा लोड करताना त्रुटी आली.", error = ex.Message });
            }
        }

        // GET: api/Reports/fd-deleted-entries
        [HttpGet("fd-deleted-entries")]
        public async Task<IActionResult> GetFdDeletedEntries([FromQuery] int? branchId, [FromQuery] DateTime? fromDate, [FromQuery] DateTime? toDate)
        {
            try
            {
                toDate = UserContextExtensions.ResolveReportUpperBoundToday(toDate);
                var query = _context.AuditLogs
                    .AsNoTracking()
                    .Where(a =>
                        (a.Action.StartsWith("FD_") && a.Action.Contains("DELETE")) ||
                        (a.EntityName == "FdAccount" && a.Action.Contains("DELETE")) ||
                        (a.EntityName == "Voucher" && a.Action.Contains("DELETE") &&
                         ((a.EntityID != null && a.EntityID.Contains("-FD-")) ||
                          (a.Details != null && a.Details.Contains("मुदत ठेव")))))
                    .AsQueryable();

                if (fromDate.HasValue)
                    query = query.Where(a => a.Timestamp >= fromDate.Value.Date);

                if (toDate.HasValue)
                    query = query.Where(a => a.Timestamp <= toDate.Value.Date.AddDays(1).AddTicks(-1));

                var rawLogs = await query
                    .OrderByDescending(a => a.Timestamp)
                    .ThenByDescending(a => a.AuditLogID)
                    .Take(300)
                    .ToListAsync();

                var list = rawLogs.Select(a =>
                {
                    string details = a.Details ?? "";
                    string entityId = a.EntityID ?? "";

                    string voucherNo = "-";
                    if (entityId.Contains("-FD-", StringComparison.OrdinalIgnoreCase) &&
                        (entityId.StartsWith("JV-", StringComparison.OrdinalIgnoreCase) ||
                         entityId.StartsWith("PAY-", StringComparison.OrdinalIgnoreCase) ||
                         entityId.StartsWith("PMT-", StringComparison.OrdinalIgnoreCase) ||
                         entityId.StartsWith("REC-", StringComparison.OrdinalIgnoreCase)))
                    {
                        voucherNo = entityId;
                    }
                    else
                    {
                        var vMatch = System.Text.RegularExpressions.Regex.Match(details, @"(?:JV|PAY|PMT|REC)-FD-[A-Za-z0-9-]+");
                        if (vMatch.Success) voucherNo = vMatch.Value;
                    }

                    string accountNo = (!string.IsNullOrEmpty(entityId) && entityId != voucherNo) ? entityId : "-";
                    if (accountNo == "-")
                    {
                        var accMatch = System.Text.RegularExpressions.Regex.Match(details, @"\d{3}-\d{3}-\d{7}-\d|\d{14}|[A-Za-z0-9]+-\d+-FD-\d+");
                        if (accMatch.Success) accountNo = accMatch.Value;
                    }

                    decimal amount = 0m;
                    var amtMatch = System.Text.RegularExpressions.Regex.Match(details, @"₹\s*([0-9,]+(?:\.[0-9]+)?)");
                    if (amtMatch.Success)
                    {
                        decimal.TryParse(amtMatch.Groups[1].Value.Replace(",", ""), out amount);
                    }
                    else
                    {
                        var jsonAmtMatch = System.Text.RegularExpressions.Regex.Match(details, @"""TotalAmount""\s*:\s*([0-9]+(?:\.[0-9]+)?)");
                        if (jsonAmtMatch.Success)
                        {
                            decimal.TryParse(jsonAmtMatch.Groups[1].Value, out amount);
                        }
                    }

                    string deleteType = "FD व्हाउचर डिलीट";
                    string typeBadge = "bg-rose-100 text-rose-800";
                    string rollbackInfo = "व्हाउचर व संबंधित व्यवहार पूर्ववत";

                    if (a.Action.Contains("RENEWAL", StringComparison.OrdinalIgnoreCase) || voucherNo.Contains("-FD-REN-", StringComparison.OrdinalIgnoreCase))
                    {
                        deleteType = "नूतनीकरण रद्द (Renewal Rollback)";
                        typeBadge = "bg-indigo-100 text-indigo-800";
                        rollbackInfo = "नवीन FD खाते हटवून मूळ खाते पूर्ववत";
                    }
                    else if (a.Action.Contains("OPENING", StringComparison.OrdinalIgnoreCase) || a.EntityName == "FdAccount")
                    {
                        deleteType = "मुदत ठेव खाते डिलीट";
                        typeBadge = "bg-amber-100 text-amber-800";
                        rollbackInfo = "पावती, व्हाउचर व अनुक्रमांक पूर्ववत";
                    }
                    else if (voucherNo.Contains("CLOSE", StringComparison.OrdinalIgnoreCase))
                    {
                        deleteType = "ठेव क्लोजर रद्द";
                        typeBadge = "bg-emerald-100 text-emerald-800";
                        rollbackInfo = "परतावा रद्द करून खाते पुन्हा सक्रिय";
                    }

                    int snapIdx = details.IndexOf("| Snapshot:", StringComparison.OrdinalIgnoreCase);
                    if (snapIdx < 0) snapIdx = details.IndexOf("| OldVoucherDetails:", StringComparison.OrdinalIgnoreCase);
                    string cleanDetails = snapIdx > 0 ? details.Substring(0, snapIdx).Trim() : details;

                    return new
                    {
                        LogID = a.AuditLogID,
                        DeletedDate = a.Timestamp.ToString("yyyy-MM-dd HH:mm"),
                        AccountNo = accountNo,
                        VoucherNo = voucherNo,
                        DeleteType = deleteType,
                        TypeBadge = typeBadge,
                        Amount = amount,
                        DeletedBy = !string.IsNullOrWhiteSpace(a.Username) ? a.Username : "Admin",
                        RollbackInfo = rollbackInfo,
                        ReasonOrDetails = cleanDetails
                    };
                }).ToList();

                return Ok(list);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "डिलीट केलेल्या FD नोंदी लोड करताना त्रुटी आली.", error = ex.Message });
            }
        }

        // GET: api/Reports/LoanOutstandingReport
        [HttpGet("LoanOutstandingReport")]
        public async Task<ActionResult<LoanOutstandingReportResponseDto>> GetLoanOutstandingReport(
            [FromQuery] DateTime? asOnDate,
            [FromQuery] int? loanRateId,
            [FromQuery] int? branchId,
            [FromQuery] bool includeZeroBalance = false)
        {
            try
            {
                var sessionDate = User?.Identity?.IsAuthenticated == true ? User.GetSessionBusinessDate(Request) : null;
                var targetDate = ((User?.Identity?.IsAuthenticated == true ? User.ResolveReportDate(asOnDate, Request) : asOnDate) ?? DateTime.Today).Date;
                var targetDateEnd = targetDate.AddDays(1).AddTicks(-1);

                var sanstha = await _context.SansthaDetails.FirstOrDefaultAsync();

                // 1. Base query for loan accounts
                var query = _context.LoanAccounts
                    .Include(la => la.LoanRate)
                    .Include(la => la.Customer)
                    .Include(la => la.Member).ThenInclude(m => m!.Customer)
                    .AsQueryable();

                if (branchId.HasValue && branchId.Value > 0)
                {
                    query = query.Where(la => la.BranchID == branchId.Value);
                }

                if (loanRateId.HasValue && loanRateId.Value > 0)
                {
                    query = query.Where(la => la.LoanRateID == loanRateId.Value);
                }

                var accounts = await query.ToListAsync();

                bool hasPostTargetActivity = targetDate < DateTime.Today ||
                    (sessionDate.HasValue && await LoanOpeningQueryHelper.HasPostCutoffLoanActivityAsync(_context, targetDateEnd));

                DateTime initialCutoffDate = new DateTime(2026, 3, 31);
                if (hasPostTargetActivity)
                {
                    int initialFyId = await BranchLedgerBalanceHelper.GetInitialFinancialYearIdAsync(_context);
                    DateTime initialFyStart = initialFyId > 0
                        ? await _context.FinancialYears.AsNoTracking()
                            .Where(fy => fy.FinancialYearID == initialFyId)
                            .Select(fy => fy.StartDate.Date)
                            .FirstOrDefaultAsync()
                        : default;
                    if (initialFyStart != default)
                        initialCutoffDate = initialFyStart.AddDays(-1);
                }

                // Filter out loans that were disbursed / opened AFTER the targetDate
                accounts = accounts.Where(la =>
                {
                    if (hasPostTargetActivity && targetDate == initialCutoffDate.Date && la.IsOpeningBalance)
                        return true;
                    var dDate = la.LoanDisbursementDate ?? la.OpeningDate;
                    return dDate.Date <= targetDate;
                }).ToList();

                var accountIds = accounts.Select(la => la.LoanAccountID).ToList();

                // 2. Single Source of Truth (SSOT) for historical dates (e.g. 31/03/2026 or any past asOnDate):
                //    Delegates to LoanOpeningQueryHelper.GetLoanSnapshotsAsync so OpeningPrincipalBalance, Sec101 bulk charges,
                //    capitalized interest batches, OTS closures, and Pending/Rejected voucher exclusions match Loan OB & Loan GL 100%!
                Dictionary<int, LoanOpeningSnapshotRow>? historicalSnapshotMap = null;
                if (hasPostTargetActivity)
                {
                    bool useAsOfSnapshot = targetDate != initialCutoffDate.Date;

                    var historicalSnapshots = await LoanOpeningQueryHelper.GetLoanSnapshotsAsync(
                        _context,
                        branchId,
                        targetDate,
                        useAsOfSnapshot);
                    historicalSnapshotMap = historicalSnapshots.ToDictionary(s => s.LoanAccountID, s => s);
                }

                var allDisbursements = await _context.LoanDisbursements
                    .AsNoTracking()
                    .Where(d => accountIds.Contains(d.LoanAccountID) &&
                                d.DisbursementDate <= targetDateEnd &&
                                (d.Voucher == null || (
                                    d.Voucher.Status != "Pending" &&
                                    d.Voucher.Status != "Draft" &&
                                    d.Voucher.Status != "Unpassed" &&
                                    d.Voucher.Status != "Rejected" &&
                                    d.Voucher.Status != "Cancelled")))
                    .ToListAsync();

                var disbursementsByAccount = allDisbursements
                    .GroupBy(d => d.LoanAccountID)
                    .ToDictionary(g => g.Key, g => g.ToList());

                // Fetch approved collections up to targetDateEnd for Principal, Interest and Penalty breakdowns
                var collectionsTillCutoff = await _context.LoanCollections
                    .AsNoTracking()
                    .Where(c => accountIds.Contains(c.LoanAccountID) &&
                                c.CollectionDate <= targetDateEnd &&
                                (c.Voucher == null || (
                                    c.Voucher.Status != "Pending" &&
                                    c.Voucher.Status != "Draft" &&
                                    c.Voucher.Status != "Unpassed" &&
                                    c.Voucher.Status != "Rejected" &&
                                    c.Voucher.Status != "Cancelled")))
                    .GroupBy(c => c.LoanAccountID)
                    .Select(g => new
                    {
                        LoanAccountID = g.Key,
                        TotalPrincipal = g.Sum(x => x.PrincipalCollected),
                        TotalReceivableInterest = g.Sum(x => x.ReceivableInterestCollected),
                        TotalInterest = g.Sum(x => x.InterestCollected),
                        TotalPenalty = g.Sum(x => x.PenaltyInterestCollected)
                    })
                    .ToListAsync();

                var collectionsByAccount = collectionsTillCutoff.ToDictionary(x => x.LoanAccountID, x => x);

                var rows = new List<LoanOutstandingReportRowDto>();

                foreach (var la in accounts)
                {
                    // Calculate As-On-Date Outstanding Balance & Status
                    decimal outstanding;
                    string effectiveStatus = la.Status ?? "Active";
                    if (historicalSnapshotMap != null)
                    {
                        if (historicalSnapshotMap.TryGetValue(la.LoanAccountID, out var snap))
                        {
                            outstanding = snap.OpeningPrincipalBalance;
                            effectiveStatus = snap.StatusAsOf;
                        }
                        else
                        {
                            outstanding = 0m;
                        }
                    }
                    else
                    {
                        if (string.Equals(la.Status, "Pending", StringComparison.OrdinalIgnoreCase) ||
                            string.Equals(la.Status, "Rejected", StringComparison.OrdinalIgnoreCase) ||
                            string.Equals(la.Status, "Cancelled", StringComparison.OrdinalIgnoreCase))
                        {
                            continue;
                        }
                        outstanding = la.PrincipalBalance;
                    }

                    if (!includeZeroBalance && outstanding <= 0)
                    {
                        continue;
                    }

                    // Resolve Borrower Name
                    var cust = la.Customer;
                    var mem = la.Member;
                    var memCust = mem?.Customer;
                    string bName = cust != null
                        ? string.Join(" ", new[] { cust.FirstName, cust.MiddleName, cust.LastName }.Where(s => !string.IsNullOrWhiteSpace(s))).Trim()
                        : (memCust != null ? string.Join(" ", new[] { memCust.FirstName, memCust.MiddleName, memCust.LastName }.Where(s => !string.IsNullOrWhiteSpace(s))).Trim() : "");

                    if (string.IsNullOrWhiteSpace(bName) && mem != null)
                    {
                        bName = mem.MemberCode ?? "";
                    }

                    // Sanctioned / Disbursed Amount (कर्ज वाटप रक्कम)
                    decimal vatapRakkam = la.SanctionedAmount;
                    if (vatapRakkam <= 0 && disbursementsByAccount.TryGetValue(la.LoanAccountID, out var dList))
                    {
                        vatapRakkam = dList.Sum(d => d.DisbursementAmount);
                    }
                    if (vatapRakkam <= 0)
                    {
                        vatapRakkam = Math.Max(la.PrincipalBalance, outstanding);
                    }

                    // Collections Breakdown (मुद्दल जमा, व्याज जमा, दंड व्याज जमा)
                    decimal collPrincipal = 0m;
                    decimal collInterest = 0m;
                    decimal collPenalty = 0m;
                    if (collectionsByAccount.TryGetValue(la.LoanAccountID, out var cInfo))
                    {
                        collPrincipal = cInfo.TotalPrincipal;
                        collInterest = cInfo.TotalInterest + cInfo.TotalReceivableInterest;
                        collPenalty = cInfo.TotalPenalty;
                    }

                    // मुद्दल जमा = कर्ज रक्कम व येणे बाकी यातील फरक किंवा संकलित मुद्दल
                    decimal principalPaid = collPrincipal;
                    if (vatapRakkam > outstanding)
                    {
                        principalPaid = Math.Max(collPrincipal, vatapRakkam - outstanding);
                    }

                    var loanTypeStr = !string.IsNullOrWhiteSpace(la.LoanRate?.ShortName)
                        ? la.LoanRate.ShortName.Trim()
                        : (!string.IsNullOrWhiteSpace(la.LoanRate?.LoanType) ? la.LoanRate.LoanType.Trim() : "इतर कर्ज");

                    var disbDate = la.LoanDisbursementDate ?? la.OpeningDate;

                    rows.Add(new LoanOutstandingReportRowDto
                    {
                        LoanAccountID = la.LoanAccountID,
                        LoanRateID = la.LoanRateID,
                        LoanType = loanTypeStr,
                        LoanAccountNo = la.LoanAccountNo ?? "",
                        LegacyAccountNumber = la.LegacyAccountNumber,
                        BorrowerName = bName,
                        MemberCode = mem?.MemberCode ?? "",
                        DisbursementDate = disbDate,
                        DisbursementDateDisplay = disbDate.ToString("dd/MM/yyyy"),
                        SanctionedAmount = vatapRakkam,
                        OutstandingAmount = outstanding,
                        PrincipalPaid = principalPaid,
                        InterestPaid = collInterest,
                        PenaltyInterestPaid = collPenalty,
                        InterestRate = la.InterestRate,
                        Status = effectiveStatus
                    });
                }

                // Sort: Scheme-wise and then numerically by LoanAccountNo
                rows = rows
                    .OrderBy(r => r.LoanType)
                    .ThenBy(r => int.TryParse(r.LoanAccountNo, out int num) ? num : int.MaxValue)
                    .ThenBy(r => r.LoanAccountNo)
                    .ToList();

                // Assign 1-based SrNo
                for (int i = 0; i < rows.Count; i++)
                {
                    rows[i].SrNo = i + 1;
                }

                // Group by Scheme
                var schemeGroups = rows
                    .GroupBy(r => new { r.LoanRateID, r.LoanType })
                    .Select(g => new LoanOutstandingSchemeGroupDto
                    {
                        LoanRateID = g.Key.LoanRateID,
                        LoanType = g.Key.LoanType,
                        AccountCount = g.Count(),
                        TotalSanctionedAmount = g.Sum(x => x.SanctionedAmount),
                        TotalOutstandingAmount = g.Sum(x => x.OutstandingAmount),
                        TotalPrincipalPaid = g.Sum(x => x.PrincipalPaid),
                        TotalInterestPaid = g.Sum(x => x.InterestPaid),
                        TotalPenaltyInterestPaid = g.Sum(x => x.PenaltyInterestPaid),
                        Accounts = g.ToList()
                    })
                    .OrderBy(g => g.LoanType)
                    .ToList();

                string selectedSchemeName = "सर्व कर्ज प्रकार (एकत्रित)";
                if (loanRateId.HasValue && loanRateId.Value > 0)
                {
                    var selRate = await _context.LoanRates.FindAsync(loanRateId.Value);
                    if (selRate != null)
                    {
                        selectedSchemeName = !string.IsNullOrWhiteSpace(selRate.ShortName)
                            ? selRate.ShortName.Trim()
                            : (!string.IsNullOrWhiteSpace(selRate.LoanType) ? selRate.LoanType.Trim() : "कर्ज");
                    }
                }

                var response = new LoanOutstandingReportResponseDto
                {
                    SansthaInfo = sanstha,
                    AsOnDate = targetDate,
                    AsOnDateDisplay = targetDate.ToString("dd/MM/yyyy"),
                    SelectedLoanRateId = loanRateId,
                    SelectedLoanTypeName = selectedSchemeName,
                    TotalAccounts = rows.Count,
                    GrandTotalSanctionedAmount = rows.Sum(r => r.SanctionedAmount),
                    GrandTotalOutstandingAmount = rows.Sum(r => r.OutstandingAmount),
                    GrandTotalPrincipalPaid = rows.Sum(r => r.PrincipalPaid),
                    GrandTotalInterestPaid = rows.Sum(r => r.InterestPaid),
                    GrandTotalPenaltyInterestPaid = rows.Sum(r => r.PenaltyInterestPaid),
                    Rows = rows,
                    SchemeGroups = schemeGroups
                };

                return Ok(response);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "Error generating Loan Outstanding Report", error = ex.Message });
            }
        }

        // GET: api/Reports/ClosedLoanReport
        [HttpGet("ClosedLoanReport")]
        public async Task<ActionResult<ClosedLoanReportResponseDto>> GetClosedLoanReport(
            [FromQuery] DateTime? fromDate,
            [FromQuery] DateTime? toDate,
            [FromQuery] bool allDates = true,
            [FromQuery] int? loanRateId = null,
            [FromQuery] int? branchId = null,
            [FromQuery] string? closureType = "All")
        {
            try
            {
                var sanstha = await _context.SansthaDetails.AsNoTracking().FirstOrDefaultAsync();
                toDate = (!allDates || toDate.HasValue)
                    ? UserContextExtensions.ResolveReportUpperBoundToday(toDate)
                    : DateTime.Today;
                DateTime? sessionDate = (!allDates && toDate.HasValue) ? toDate.Value.Date : DateTime.Today;
                DateTime? sessionCutoffEnd = DateTime.SpecifyKind(sessionDate.Value.AddDays(1).AddTicks(-1), DateTimeKind.Unspecified);

                var query = _context.LoanAccounts
                    .AsNoTracking()
                    .Include(la => la.LoanRate)
                    .Include(la => la.Customer)
                    .Include(la => la.Member).ThenInclude(m => m!.Customer)
                    .Where(la =>
                        la.Status == "Closed" ||
                        la.Status == "Closed_OTS" ||
                        (la.Status != "Active" && la.PrincipalBalance <= 0 && la.InterestBalance <= 0 && la.OverdueInterestBalance <= 0))
                    .AsQueryable();

                if (sessionCutoffEnd.HasValue)
                {
                    var cutoff = sessionCutoffEnd.Value;
                    query = query.Where(la => (la.LoanDisbursementDate ?? la.OpeningDate) <= cutoff);
                }

                if (branchId.HasValue && branchId.Value > 0)
                {
                    query = query.Where(la => la.BranchID == branchId.Value);
                }

                if (loanRateId.HasValue && loanRateId.Value > 0)
                {
                    query = query.Where(la => la.LoanRateID == loanRateId.Value);
                }

                var closedAccounts = await query.ToListAsync();
                var asOfActiveIds = sessionDate.HasValue && closedAccounts.Count > 0
                    ? (await LoanOpeningQueryHelper.GetLoanSnapshotsAsync(_context, branchId, sessionDate.Value, useAsOfSnapshot: true))
                        .Select(s => s.LoanAccountID).ToHashSet()
                    : new HashSet<int>();
                var accountIds = closedAccounts.Select(la => la.LoanAccountID).ToList();

                var colQ = _context.LoanCollections
                    .AsNoTracking()
                    .Include(c => c.Fees)
                    .Where(c => accountIds.Contains(c.LoanAccountID));
                if (sessionCutoffEnd.HasValue)
                {
                    var cutoff = sessionCutoffEnd.Value;
                    colQ = colQ.Where(c => c.CollectionDate <= cutoff);
                }
                var collections = accountIds.Count > 0
                    ? await colQ.ToListAsync()
                    : new List<LoanCollection>();

                var collectionsByAccount = collections
                    .GroupBy(c => c.LoanAccountID)
                    .ToDictionary(g => g.Key, g => g.OrderByDescending(x => x.CollectionDate).ThenByDescending(x => x.LoanCollectionID).ToList());

                var disbQ = _context.LoanDisbursements
                    .AsNoTracking()
                    .Where(d => accountIds.Contains(d.LoanAccountID));
                if (sessionCutoffEnd.HasValue)
                {
                    var cutoff = sessionCutoffEnd.Value;
                    disbQ = disbQ.Where(d => d.DisbursementDate <= cutoff);
                }
                var disbursements = accountIds.Count > 0
                    ? await disbQ.ToListAsync()
                    : new List<LoanDisbursement>();

                var disbursementsByAccount = disbursements
                    .GroupBy(d => d.LoanAccountID)
                    .ToDictionary(g => g.Key, g => g.Sum(x => x.DisbursementAmount));

                var normalizedClosureFilter = (closureType ?? "All").Trim();
                var rows = new List<ClosedLoanReportRowDto>();

                foreach (var la in closedAccounts)
                {
                    if (asOfActiveIds.Contains(la.LoanAccountID))
                        continue;

                    collectionsByAccount.TryGetValue(la.LoanAccountID, out var accCollections);
                    var latestCollection = accCollections?.FirstOrDefault();

                    decimal collPrincipal = accCollections?.Sum(x => x.PrincipalCollected) ?? 0m;
                    decimal collInterest = accCollections?.Sum(x => x.InterestCollected + x.ReceivableInterestCollected) ?? 0m;
                    decimal collPenalty = accCollections?.Sum(x => x.PenaltyInterestCollected + x.SurchargeCollected) ?? 0m;
                    decimal collWaived = accCollections?.Sum(x => x.InterestWaived + x.PenaltyWaived) ?? 0m;
                    decimal collFees = accCollections?.Sum(x => x.Fees?.Sum(f => f.Amount) ?? 0m) ?? 0m;
                    decimal collTotal = (accCollections?.Sum(x => x.TotalAmountReceived) ?? 0m) + collFees;

                    var closedDate = latestCollection?.CollectionDate
                        ?? la.LastInstallmentPaidDate
                        ?? la.MaturityDate
                        ?? la.OpeningDate;

                    if (sessionDate.HasValue && closedDate.Date > sessionDate.Value)
                        continue;

                    if (!allDates)
                    {
                        if (fromDate.HasValue && closedDate.Date < fromDate.Value.Date)
                            continue;
                        if (toDate.HasValue && closedDate.Date > toDate.Value.Date)
                            continue;
                    }

                    bool isOts = string.Equals(la.Status, "Closed_OTS", StringComparison.OrdinalIgnoreCase)
                        || (latestCollection?.IsOTS == true)
                        || collWaived > 0m;

                    if (string.Equals(normalizedClosureFilter, "Normal", StringComparison.OrdinalIgnoreCase) && isOts)
                        continue;
                    if (string.Equals(normalizedClosureFilter, "OTS", StringComparison.OrdinalIgnoreCase) && !isOts)
                        continue;

                    var cust = la.Customer ?? la.Member?.Customer;
                    var mem = la.Member;
                    string bName = cust != null
                        ? string.Join(" ", new[] { cust.FirstName, cust.MiddleName, cust.LastName }.Where(s => !string.IsNullOrWhiteSpace(s))).Trim()
                        : "";
                    if (string.IsNullOrWhiteSpace(bName) && mem != null)
                    {
                        bName = mem.MemberCode ?? "";
                    }

                    decimal vatapRakkam = la.SanctionedAmount;
                    if (vatapRakkam <= 0 && disbursementsByAccount.TryGetValue(la.LoanAccountID, out var disbSum))
                    {
                        vatapRakkam = disbSum;
                    }
                    if (vatapRakkam <= 0 && collPrincipal > 0)
                    {
                        vatapRakkam = collPrincipal;
                    }

                    decimal principalPaid = collPrincipal > 0 ? collPrincipal : vatapRakkam;
                    decimal totalCollected = collTotal > 0 ? collTotal : (principalPaid + collInterest + collPenalty + collFees);

                    var loanTypeStr = !string.IsNullOrWhiteSpace(la.LoanRate?.ShortName)
                        ? la.LoanRate.ShortName.Trim()
                        : (!string.IsNullOrWhiteSpace(la.LoanRate?.LoanType) ? la.LoanRate.LoanType.Trim() : "इतर कर्ज");

                    var disbDate = la.LoanDisbursementDate ?? la.OpeningDate;

                    rows.Add(new ClosedLoanReportRowDto
                    {
                        LoanAccountID = la.LoanAccountID,
                        LoanRateID = la.LoanRateID,
                        LoanType = loanTypeStr,
                        LoanAccountNo = la.LoanAccountNo ?? "",
                        LegacyAccountNumber = la.LegacyAccountNumber,
                        CIFNo = cust?.CIFNo ?? "",
                        MemberCode = mem?.MemberCode ?? "",
                        BorrowerName = bName,
                        MobileNo = cust?.MobileNo ?? "",
                        DisbursementDate = disbDate,
                        DisbursementDateDisplay = disbDate.ToString("dd/MM/yyyy"),
                        ClosedDate = closedDate,
                        ClosedDateDisplay = closedDate.ToString("dd/MM/yyyy"),
                        TenureMonths = la.DurationMonths,
                        InterestRate = la.InterestRate,
                        SanctionedAmount = vatapRakkam,
                        PrincipalPaid = principalPaid,
                        InterestPaid = collInterest,
                        PenaltyInterestPaid = collPenalty,
                        WaivedAmount = collWaived,
                        TotalCollected = totalCollected,
                        LastReceiptNo = latestCollection?.ReceiptNo ?? "-",
                        LastPaymentMode = latestCollection?.PaymentMode ?? "-",
                        ClosureType = isOts ? "एकवेळ तडजोड (OTS)" : "नियमित पूर्ण फेड",
                        IsOTS = isOts,
                        Status = la.Status
                    });
                }

                rows = rows
                    .OrderBy(r => r.LoanType)
                    .ThenByDescending(r => r.ClosedDate)
                    .ThenBy(r => int.TryParse(r.LoanAccountNo, out int num) ? num : int.MaxValue)
                    .ThenBy(r => r.LoanAccountNo)
                    .ToList();

                for (int i = 0; i < rows.Count; i++)
                {
                    rows[i].SrNo = i + 1;
                }

                var schemeGroups = rows
                    .GroupBy(r => new { r.LoanRateID, r.LoanType })
                    .Select(g => new ClosedLoanSchemeGroupDto
                    {
                        LoanRateID = g.Key.LoanRateID,
                        LoanType = g.Key.LoanType,
                        AccountCount = g.Count(),
                        TotalSanctionedAmount = g.Sum(x => x.SanctionedAmount),
                        TotalPrincipalPaid = g.Sum(x => x.PrincipalPaid),
                        TotalInterestPaid = g.Sum(x => x.InterestPaid),
                        TotalPenaltyInterestPaid = g.Sum(x => x.PenaltyInterestPaid),
                        TotalWaivedAmount = g.Sum(x => x.WaivedAmount),
                        TotalCollected = g.Sum(x => x.TotalCollected),
                        Accounts = g.ToList()
                    })
                    .OrderBy(g => g.LoanType)
                    .ToList();

                string selectedSchemeName = "सर्व कर्ज प्रकार (एकत्रित)";
                if (loanRateId.HasValue && loanRateId.Value > 0)
                {
                    var selRate = await _context.LoanRates.FindAsync(loanRateId.Value);
                    if (selRate != null)
                    {
                        selectedSchemeName = !string.IsNullOrWhiteSpace(selRate.ShortName)
                            ? selRate.ShortName.Trim()
                            : (!string.IsNullOrWhiteSpace(selRate.LoanType) ? selRate.LoanType.Trim() : "कर्ज");
                    }
                }

                var response = new ClosedLoanReportResponseDto
                {
                    SansthaInfo = sanstha,
                    AllDates = allDates,
                    FromDate = fromDate,
                    FromDateDisplay = fromDate.HasValue ? fromDate.Value.ToString("dd/MM/yyyy") : "सुरुवातीपासून",
                    ToDate = toDate,
                    ToDateDisplay = toDate.HasValue ? toDate.Value.ToString("dd/MM/yyyy") : DateTime.Today.ToString("dd/MM/yyyy"),
                    SelectedLoanRateId = loanRateId,
                    SelectedLoanTypeName = selectedSchemeName,
                    ClosureTypeFilter = normalizedClosureFilter,
                    TotalClosedAccounts = rows.Count,
                    NormalClosedCount = rows.Count(r => !r.IsOTS),
                    OtsClosedCount = rows.Count(r => r.IsOTS),
                    GrandTotalSanctionedAmount = rows.Sum(r => r.SanctionedAmount),
                    GrandTotalPrincipalPaid = rows.Sum(r => r.PrincipalPaid),
                    GrandTotalInterestPaid = rows.Sum(r => r.InterestPaid),
                    GrandTotalPenaltyInterestPaid = rows.Sum(r => r.PenaltyInterestPaid),
                    GrandTotalWaivedAmount = rows.Sum(r => r.WaivedAmount),
                    GrandTotalCollected = rows.Sum(r => r.TotalCollected),
                    Rows = rows,
                    SchemeGroups = schemeGroups
                };

                return Ok(response);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "Error generating Closed Loan Report", error = ex.Message });
            }
        }

        // =================================================================================================
        // CBS COMPONENT 9: INTER-BRANCH TRANSFER (IBT) CLEARING & RECONCILIATION MATRIX ENGINE
        // =================================================================================================

        // GET: api/Reports/IbtReconciliationMatrix
        [HttpGet("IbtReconciliationMatrix")]
        public async Task<ActionResult<IbtMatrixResponseDto>> GetIbtReconciliationMatrix(
            [FromQuery] DateTime? fromDate,
            [FromQuery] DateTime? toDate,
            [FromQuery] int? financialYearId,
            [FromQuery] int? branchId)
        {
            try
            {
                var fyBaseline = await Helpers.FinancialYearBaselineHelper.ResolveBaselineAsync(_context, fromDate ?? toDate, financialYearId);
                var activeFy = fyBaseline.TargetFinancialYearId > 0
                    ? await _context.FinancialYears.FindAsync(fyBaseline.TargetFinancialYearId)
                    : await Helpers.FinancialYearResolverHelper.ResolveActiveFinancialYearAsync(_context, fromDate ?? toDate, financialYearId, User);
                int baselineFyId = fyBaseline.BaselineFinancialYearId > 0
                    ? fyBaseline.BaselineFinancialYearId
                    : (activeFy?.FinancialYearID ?? 0);

                DateTime startDate = fromDate ?? activeFy?.StartDate ?? new DateTime(DateTime.Today.Year, 4, 1);
                DateTime endDate = User.ResolveReportDateOrDefault(toDate, Request, activeFy?.EndDate);

                var allBranches = await _context.Branches
                    .AsNoTracking()
                    .Where(b => b.IsActive)
                    .OrderBy(b => b.BranchID)
                    .ToListAsync();

                var branchLedgerIds = allBranches
                    .SelectMany(b => new[] { b.DefaultCashLedgerID, b.DefaultIbtLedgerID })
                    .Where(id => id.HasValue && id.Value > 0)
                    .Select(id => id!.Value)
                    .Distinct()
                    .ToList();
                var branchLedgerNameMap = branchLedgerIds.Count > 0
                    ? await _context.Ledgers
                        .AsNoTracking()
                        .Where(l => branchLedgerIds.Contains(l.LedgerID))
                        .ToDictionaryAsync(l => l.LedgerID, l => l.LedgerName)
                    : new Dictionary<int, string>();

                // Build branch items
                var branchItems = new List<IbtBranchItemDto>();
                foreach (var b in allBranches)
                {
                    string? cashLedgerName = b.DefaultCashLedgerID.HasValue && branchLedgerNameMap.TryGetValue(b.DefaultCashLedgerID.Value, out var cName) ? cName : null;
                    string? ibtLedgerName = b.DefaultIbtLedgerID.HasValue && branchLedgerNameMap.TryGetValue(b.DefaultIbtLedgerID.Value, out var iName) ? iName : null;

                    branchItems.Add(new IbtBranchItemDto
                    {
                        BranchID = b.BranchID,
                        BranchCode = b.BranchCode,
                        BranchName = b.BranchName,
                        BranchType = b.BranchType ?? "Branch",
                        DefaultCashLedgerID = b.DefaultCashLedgerID,
                        DefaultCashLedgerName = cashLedgerName,
                        DefaultIbtLedgerID = b.DefaultIbtLedgerID,
                        DefaultIbtLedgerName = ibtLedgerName
                    });
                }

                // Gather all IBT Ledgers in the system
                var ibtLedgers = await _context.Ledgers
                    .Where(l => l.IsActive && 
                               (l.LedgerName.Contains("आंतर-शाखा") || 
                                l.LedgerName.Contains("IBT") || 
                                l.LedgerName.Contains("Inter-Branch") || 
                                l.LedgerCode == Helpers.IbtLedgerHelper.StandardIbtLedgerCode))
                    .ToListAsync();

                var ibtLedgerIds = ibtLedgers.Select(l => l.LedgerID).ToHashSet();
                foreach (var b in allBranches)
                {
                    if (b.DefaultIbtLedgerID.HasValue && b.DefaultIbtLedgerID.Value > 0)
                        ibtLedgerIds.Add(b.DefaultIbtLedgerID.Value);
                }

                // Preload Branch Opening Balances for IBT Ledgers
                var ibtOpeningBalances = await _context.BranchLedgerOpeningBalances
                    .Where(ob => ibtLedgerIds.Contains(ob.LedgerID) && 
                                (baselineFyId == 0 || ob.FinancialYearID == baselineFyId))
                    .ToListAsync();

                branchId = User.ResolveOptionalBranchId(branchId > 0 ? branchId : null);

                var ibtVouchers = await _context.Vouchers
                    .Include(v => v.VoucherDetails)
                    .Where(v => v.IsIbtVoucher && 
                                v.Status == "Approved" && 
                                v.VoucherDate.Date >= startDate.Date && 
                                v.VoucherDate.Date <= endDate.Date &&
                                (!branchId.HasValue || v.BranchID == branchId.Value || v.TargetBranchID == branchId.Value))
                    .ToListAsync();

                var matrixCells = new List<IbtMatrixCellDto>();
                var pairSummaries = new List<IbtPairSummaryDto>();
                decimal totalTurnover = 0;
                int totalVoucherCount = 0;
                decimal totalDiscrepancy = 0;

                // 1. Compute cell metrics for every directed branch pair (i -> j)
                var directedBalances = new Dictionary<(int Source, int Target), decimal>();

                foreach (var source in allBranches)
                {
                    foreach (var target in allBranches)
                    {
                        if (source.BranchID == target.BranchID) continue;

                        int srcId = source.BranchID;
                        int tgtId = target.BranchID;

                        // Identify target-specific or general IBT ledger for this source branch
                        int ibtLedgerId = await Helpers.IbtLedgerHelper.GetIbtLedgerIdAsync(_context, srcId, tgtId);

                        // Calculate opening balance
                        decimal obAmount = 0;
                        var branchOb = ibtOpeningBalances.FirstOrDefault(b => b.BranchID == srcId && b.LedgerID == ibtLedgerId);
                        if (branchOb != null)
                        {
                            obAmount = branchOb.OpeningBalanceType == "Dr" ? branchOb.OpeningBalance : -branchOb.OpeningBalance;
                        }

                        // Filter vouchers generated in source branch targeting target branch
                        var relevantVouchers = ibtVouchers
                            .Where(v => v.BranchID == srcId && 
                                       (v.TargetBranchID == tgtId || (v.TargetBranchID == null && v.Narration.Contains(target.BranchName))))
                            .ToList();

                        decimal drSum = 0;
                        decimal crSum = 0;

                        foreach (var v in relevantVouchers)
                        {
                            var ibtDetails = v.VoucherDetails.Where(d => ibtLedgerIds.Contains(d.LedgerID));
                            foreach (var d in ibtDetails)
                            {
                                if (d.DrCr == "Dr") drSum += d.Amount;
                                else if (d.DrCr == "Cr") crSum += d.Amount;
                            }
                        }

                        decimal netMovement = drSum - crSum;
                        decimal closingBal = obAmount + netMovement;
                        directedBalances[(srcId, tgtId)] = closingBal;

                        matrixCells.Add(new IbtMatrixCellDto
                        {
                            SourceBranchID = srcId,
                            SourceBranchName = source.BranchName,
                            TargetBranchID = tgtId,
                            TargetBranchName = target.BranchName,
                            OpeningBalance = obAmount,
                            DebitAmount = drSum,
                            CreditAmount = crSum,
                            TotalVouchersCount = relevantVouchers.Count
                        });

                        totalTurnover += (drSum + crSum);
                        totalVoucherCount += relevantVouchers.Count;
                    }
                }

                // 2. Pair-wise contra reconciliation (A < B)
                for (int a = 0; a < allBranches.Count; a++)
                {
                    for (int b = a + 1; b < allBranches.Count; b++)
                    {
                        var branchA = allBranches[a];
                        var branchB = allBranches[b];

                        decimal posA = directedBalances.GetValueOrDefault((branchA.BranchID, branchB.BranchID), 0);
                        decimal posB = directedBalances.GetValueOrDefault((branchB.BranchID, branchA.BranchID), 0);

                        decimal diff = posA + posB;
                        totalDiscrepancy += Math.Abs(diff);

                        // Update contra balance in cells
                        var cellAB = matrixCells.FirstOrDefault(c => c.SourceBranchID == branchA.BranchID && c.TargetBranchID == branchB.BranchID);
                        if (cellAB != null) cellAB.ContraClosingBalance = posB;

                        var cellBA = matrixCells.FirstOrDefault(c => c.SourceBranchID == branchB.BranchID && c.TargetBranchID == branchA.BranchID);
                        if (cellBA != null) cellBA.ContraClosingBalance = posA;

                        var pairVouchers = ibtVouchers.Count(v => 
                            (v.BranchID == branchA.BranchID && v.TargetBranchID == branchB.BranchID) ||
                            (v.BranchID == branchB.BranchID && v.TargetBranchID == branchA.BranchID));

                        var cellABMovement = cellAB != null ? cellAB.DebitAmount + cellAB.CreditAmount : 0;
                        var cellBAMovement = cellBA != null ? cellBA.DebitAmount + cellBA.CreditAmount : 0;

                        pairSummaries.Add(new IbtPairSummaryDto
                        {
                            BranchAId = branchA.BranchID,
                            BranchAName = branchA.BranchName,
                            BranchACode = branchA.BranchCode,
                            BranchBId = branchB.BranchID,
                            BranchBName = branchB.BranchName,
                            BranchBCode = branchB.BranchCode,
                            BranchAPosition = posA,
                            BranchBPosition = posB,
                            TotalTurnover = cellABMovement + cellBAMovement,
                            VoucherCount = pairVouchers
                        });
                    }
                }

                var response = new IbtMatrixResponseDto
                {
                    FinancialYearID = activeFy?.FinancialYearID ?? 1,
                    FinancialYearCode = activeFy?.YearCode ?? "2026-2027",
                    FromDate = startDate,
                    ToDate = endDate,
                    Branches = branchItems,
                    Pairs = pairSummaries,
                    MatrixCells = matrixCells,
                    TotalInterBranchTurnover = totalTurnover,
                    TotalVouchersCount = totalVoucherCount,
                    TotalDiscrepancy = totalDiscrepancy,
                    OverallStatus = totalDiscrepancy < 0.01m ? "ALL_TALLIED" : "DISCREPANCY_DETECTED"
                };

                return Ok(response);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "Error calculating IBT Reconciliation Matrix", error = ex.Message });
            }
        }

        // GET: api/Reports/IbtPairStatement
        [HttpGet("IbtPairStatement")]
        public async Task<ActionResult<IbtPairStatementResponseDto>> GetIbtPairStatement(
            [FromQuery] int branchAId,
            [FromQuery] int branchBId,
            [FromQuery] DateTime? fromDate,
            [FromQuery] DateTime? toDate)
        {
            try
            {
                var branchA = await _context.Branches.FindAsync(branchAId);
                var branchB = await _context.Branches.FindAsync(branchBId);

                if (branchA == null || branchB == null)
                {
                    return BadRequest("Invalid branch IDs specified.");
                }

                var fyBaseline = await Helpers.FinancialYearBaselineHelper.ResolveBaselineAsync(_context, fromDate ?? toDate);
                var activeFy = fyBaseline.TargetFinancialYearId > 0
                    ? await _context.FinancialYears.FindAsync(fyBaseline.TargetFinancialYearId)
                    : await Helpers.FinancialYearResolverHelper.ResolveActiveFinancialYearAsync(_context, fromDate ?? toDate, null, User);
                int baselineFyId = fyBaseline.BaselineFinancialYearId > 0
                    ? fyBaseline.BaselineFinancialYearId
                    : (activeFy?.FinancialYearID ?? 0);

                DateTime startDate = fromDate ?? activeFy?.StartDate ?? new DateTime(DateTime.Today.Year, 4, 1);
                DateTime endDate = User.ResolveReportDateOrDefault(toDate, Request, activeFy?.EndDate);

                // Identify IBT ledgers
                int ibtLedgerInA = await Helpers.IbtLedgerHelper.GetIbtLedgerIdAsync(_context, branchAId, branchBId);
                int ibtLedgerInB = await Helpers.IbtLedgerHelper.GetIbtLedgerIdAsync(_context, branchBId, branchAId);

                // Opening balances
                decimal obInA = 0;
                var obA = await _context.BranchLedgerOpeningBalances
                    .FirstOrDefaultAsync(ob => ob.BranchID == branchAId && ob.LedgerID == ibtLedgerInA && (baselineFyId == 0 || ob.FinancialYearID == baselineFyId));
                if (obA != null) obInA = obA.OpeningBalanceType == "Dr" ? obA.OpeningBalance : -obA.OpeningBalance;

                decimal obInB = 0;
                var obB = await _context.BranchLedgerOpeningBalances
                    .FirstOrDefaultAsync(ob => ob.BranchID == branchBId && ob.LedgerID == ibtLedgerInB && (baselineFyId == 0 || ob.FinancialYearID == baselineFyId));
                if (obB != null) obInB = obB.OpeningBalanceType == "Dr" ? obB.OpeningBalance : -obB.OpeningBalance;

                // Fetch paired approved vouchers (IBT statement & reconciliation only count posted/approved ledger movements)
                var vouchers = await _context.Vouchers
                    .Include(v => v.VoucherDetails)
                        .ThenInclude(vd => vd.Customer)
                    .Include(v => v.VoucherDetails)
                        .ThenInclude(vd => vd.Member)
                    .Where(v => v.IsIbtVoucher &&
                                v.Status == "Approved" &&
                                ((v.BranchID == branchAId && v.TargetBranchID == branchBId) ||
                                 (v.BranchID == branchBId && v.TargetBranchID == branchAId)) &&
                                v.VoucherDate.Date >= startDate.Date && 
                                v.VoucherDate.Date <= endDate.Date)
                    .OrderBy(v => v.VoucherDate)
                    .ThenBy(v => v.VoucherID)
                    .ToListAsync();

                var rows = new List<IbtVoucherRowDto>();
                decimal drInA = 0, crInA = 0, drInB = 0, crInB = 0;

                var relatedVoucherIds = vouchers.Where(v => v.RelatedVoucherID.HasValue).Select(v => v.RelatedVoucherID!.Value).Distinct().ToList();
                var relatedVouchers = await _context.Vouchers
                    .Where(v => relatedVoucherIds.Contains(v.VoucherID))
                    .ToDictionaryAsync(v => v.VoucherID, v => v.VoucherNo);

                foreach (var v in vouchers)
                {
                    string targetBranchName = v.TargetBranchID == branchAId ? branchA.BranchName : branchB.BranchName;
                    string branchName = v.BranchID == branchAId ? branchA.BranchName : branchB.BranchName;

                    string module = "GENERAL";
                    var narr = (v.Narration ?? "").ToUpper();
                    if (narr.Contains("LOAN") || narr.Contains("कर्ज")) module = "LOAN";
                    else if (narr.Contains("SAVING") || narr.Contains("बचत")) module = "SAVING";
                    else if (narr.Contains("PIGMY") || narr.Contains("पिग्मी")) module = "PIGMY";
                    else if (narr.Contains("RD") || narr.Contains("आवर्ती")) module = "RD";
                    else if (narr.Contains("FD") || narr.Contains("मुदत")) module = "FD";
                    else if (narr.Contains("SETTLEMENT") || narr.Contains("तडजोड")) module = "SETTLEMENT";

                    var primaryDetail = v.VoucherDetails.FirstOrDefault(d => d.Customer != null || d.Member != null) 
                                        ?? v.VoucherDetails.FirstOrDefault();

                    string drCr = "Dr";
                    int primaryIbtLedger = v.BranchID == branchAId ? ibtLedgerInA : ibtLedgerInB;
                    int fallbackIbtLedger = v.BranchID == branchAId ? ibtLedgerInB : ibtLedgerInA;
                    var ibtLine = v.VoucherDetails.FirstOrDefault(d => d.LedgerID == primaryIbtLedger)
                                  ?? v.VoucherDetails.FirstOrDefault(d => d.LedgerID == fallbackIbtLedger);
                    if (ibtLine != null)
                    {
                        drCr = ibtLine.DrCr;
                        if (v.BranchID == branchAId)
                        {
                            if (drCr == "Dr") drInA += ibtLine.Amount;
                            else crInA += ibtLine.Amount;
                        }
                        else
                        {
                            if (drCr == "Dr") drInB += ibtLine.Amount;
                            else crInB += ibtLine.Amount;
                        }
                    }

                    string? relatedNo = null;
                    if (v.RelatedVoucherID.HasValue && relatedVouchers.TryGetValue(v.RelatedVoucherID.Value, out var rNo))
                    {
                        relatedNo = rNo;
                    }

                    rows.Add(new IbtVoucherRowDto
                    {
                        VoucherID = v.VoucherID,
                        VoucherNo = v.VoucherNo,
                        VoucherDate = v.VoucherDate,
                        VoucherType = v.VoucherType,
                        BranchID = v.BranchID,
                        BranchName = branchName,
                        TargetBranchID = v.TargetBranchID,
                        TargetBranchName = targetBranchName,
                        RelatedVoucherID = v.RelatedVoucherID,
                        RelatedVoucherNo = relatedNo,
                        Amount = v.TotalAmount,
                        IbtDrCr = drCr,
                        Narration = v.Narration,
                        CustomerName = primaryDetail?.Customer?.FullName,
                        MemberNo = primaryDetail?.Member?.MemberCode,
                        Module = module,
                        Status = v.Status,
                        IsContraMatched = v.RelatedVoucherID.HasValue
                    });
                }

                decimal closingInA = obInA + (drInA - crInA);
                decimal closingInB = obInB + (drInB - crInB);

                var response = new IbtPairStatementResponseDto
                {
                    BranchA = new IbtBranchItemDto { BranchID = branchA.BranchID, BranchName = branchA.BranchName, BranchCode = branchA.BranchCode },
                    BranchB = new IbtBranchItemDto { BranchID = branchB.BranchID, BranchName = branchB.BranchName, BranchCode = branchB.BranchCode },
                    FromDate = startDate,
                    ToDate = endDate,
                    OpeningBalanceInA = obInA,
                    OpeningBalanceInB = obInB,
                    TotalDebitInA = drInA,
                    TotalCreditInA = crInA,
                    TotalDebitInB = drInB,
                    TotalCreditInB = crInB,
                    ClosingBalanceInA = closingInA,
                    ClosingBalanceInB = closingInB,
                    Vouchers = rows
                };

                return Ok(response);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "Error generating IBT Pair Statement", error = ex.Message });
            }
        }

        // GET: api/Reports/IbtUnreconciledVouchers
        [HttpGet("IbtUnreconciledVouchers")]
        public async Task<ActionResult<IbtUnreconciledResponseDto>> GetIbtUnreconciledVouchers(
            [FromQuery] DateTime? fromDate,
            [FromQuery] DateTime? toDate,
            [FromQuery] int? branchId)
        {
            try
            {
                toDate = UserContextExtensions.ResolveReportUpperBoundToday(toDate);
                var query = _context.Vouchers
                    .Include(v => v.Branch)
                    .Include(v => v.TargetBranch)
                    .Include(v => v.VoucherDetails)
                    .Where(v => v.IsIbtVoucher);

                if (fromDate.HasValue) query = query.Where(v => v.VoucherDate.Date >= fromDate.Value.Date);
                if (toDate.HasValue) query = query.Where(v => v.VoucherDate.Date <= toDate.Value.Date);
                if (branchId.HasValue && branchId.Value > 0)
                {
                    query = query.Where(v => v.BranchID == branchId.Value || v.TargetBranchID == branchId.Value);
                }

                var ibtVouchers = await query.ToListAsync();
                var relatedIds = ibtVouchers.Where(v => v.RelatedVoucherID.HasValue).Select(v => v.RelatedVoucherID!.Value).Distinct().ToList();
                var relatedMap = await _context.Vouchers.Where(v => relatedIds.Contains(v.VoucherID)).ToDictionaryAsync(v => v.VoucherID);

                var unreconciled = new List<IbtUnreconciledVoucherItemDto>();
                decimal totalDiscrepancyAmount = 0;

                foreach (var v in ibtVouchers)
                {
                    bool isDiscrepancy = false;
                    string reason = "";

                    if (!v.RelatedVoucherID.HasValue)
                    {
                        isDiscrepancy = true;
                        reason = "संलग्न व्हाउचर अस्तित्वात नाही (One-sided Voucher - Missing Related Voucher ID)";
                    }
                    else if (!relatedMap.TryGetValue(v.RelatedVoucherID.Value, out var relVoucher))
                    {
                        isDiscrepancy = true;
                        reason = "संलग्न व्हाउचर डेटाबेसमध्ये सापडला नाही (Orphaned Related Voucher ID)";
                    }
                    else if (relVoucher.Status != v.Status)
                    {
                        isDiscrepancy = true;
                        reason = $"स्थिती विसंगती (Status Mismatch: हा व्हाउचर '{v.Status}' व संलग्न '{relVoucher.Status}')";
                    }
                    else if (Math.Abs(v.TotalAmount - relVoucher.TotalAmount) > 0.01m)
                    {
                        isDiscrepancy = true;
                        reason = $"रक्कम विसंगती (Amount Mismatch: ₹{v.TotalAmount:N2} vs ₹{relVoucher.TotalAmount:N2})";
                    }

                    if (isDiscrepancy)
                    {
                        totalDiscrepancyAmount += v.TotalAmount;
                        unreconciled.Add(new IbtUnreconciledVoucherItemDto
                        {
                            VoucherID = v.VoucherID,
                            VoucherNo = v.VoucherNo,
                            VoucherDate = v.VoucherDate,
                            BranchID = v.BranchID,
                            BranchName = v.Branch?.BranchName ?? $"Branch_{v.BranchID}",
                            TargetBranchID = v.TargetBranchID,
                            TargetBranchName = v.TargetBranch?.BranchName ?? (v.TargetBranchID.HasValue ? $"Branch_{v.TargetBranchID}" : "Not Set"),
                            Amount = v.TotalAmount,
                            DrCr = v.VoucherDetails.FirstOrDefault()?.DrCr ?? "Dr",
                            Status = v.Status,
                            Reason = reason,
                            RelatedVoucherID = v.RelatedVoucherID,
                            RelatedVoucherStatus = v.RelatedVoucherID.HasValue && relatedMap.TryGetValue(v.RelatedVoucherID.Value, out var rv) ? rv.Status : null,
                            Narration = v.Narration
                        });
                    }
                }

                return Ok(new IbtUnreconciledResponseDto
                {
                    TotalUnreconciled = unreconciled.Count,
                    TotalDiscrepancyAmount = totalDiscrepancyAmount,
                    Vouchers = unreconciled
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "Error finding unreconciled IBT vouchers", error = ex.Message });
            }
        }

        // POST: api/Reports/CreateIbtSettlement
        [HttpPost("CreateIbtSettlement")]
        public async Task<IActionResult> CreateIbtSettlement([FromBody] IbtSettlementRequestDto request)
        {
            try
            {
                if (request.FromBranchID <= 0 || request.ToBranchID <= 0 || request.FromBranchID == request.ToBranchID)
                {
                    return BadRequest("वैध देणारी व घेणारी शाखा निवडणे आवश्यक आहे.");
                }

                if (request.SettlementAmount <= 0)
                {
                    return BadRequest("सेटलमेंट रक्कम शून्यापेक्षा जास्त असणे आवश्यक आहे.");
                }

                var fromBranch = await _context.Branches.FindAsync(request.FromBranchID);
                var toBranch = await _context.Branches.FindAsync(request.ToBranchID);

                if (fromBranch == null || toBranch == null)
                {
                    return BadRequest("निवडलेली शाखा अस्तित्वात नाही.");
                }

                var activeFy = await Helpers.FinancialYearResolverHelper.ResolveActiveFinancialYearAsync(_context, null, null, User);
                string fyCode = activeFy?.YearCode?.Replace(" ", "") ?? "26-27";

                // Identify IBT Ledgers
                int ibtInFrom = await Helpers.IbtLedgerHelper.GetIbtLedgerIdAsync(_context, request.FromBranchID, request.ToBranchID);
                int ibtInTo = await Helpers.IbtLedgerHelper.GetIbtLedgerIdAsync(_context, request.ToBranchID, request.FromBranchID);

                // Identify Settlement Source/Destination Ledgers (Bank or Cash)
                int fromFundLedgerId;
                int toFundLedgerId;
                if (string.Equals(request.PaymentMode, "Cash", StringComparison.OrdinalIgnoreCase))
                {
                    fromFundLedgerId = await Helpers.CashLedgerHelper.GetCashLedgerIdAsync(_context, request.FromBranchID);
                    toFundLedgerId = await Helpers.CashLedgerHelper.GetCashLedgerIdAsync(_context, request.ToBranchID);
                }
                else
                {
                    int? reqFromBankId = request.FromBankLedgerID ?? request.BankLedgerID;
                    int? reqToBankId = request.ToBankLedgerID ?? request.FromBankLedgerID ?? request.BankLedgerID;

                    var fromBankCheck = await Helpers.BankLedgerHelper.ValidateBankLedgerAsync(_context, reqFromBankId);
                    if (!fromBankCheck.IsValid)
                    {
                        return BadRequest(fromBankCheck.ErrorMessage);
                    }

                    var toBankCheck = await Helpers.BankLedgerHelper.ValidateBankLedgerAsync(_context, reqToBankId);
                    if (!toBankCheck.IsValid)
                    {
                        return BadRequest(toBankCheck.ErrorMessage);
                    }

                    fromFundLedgerId = fromBankCheck.LedgerId;
                    toFundLedgerId = toBankCheck.LedgerId;
                }

                // 1. Voucher in FromBranch (Payment: Dr IBT, Cr Fund)
                int countFrom = await Helpers.VoucherNumberHelper.NextSequenceAsync(_context, $"{fromBranch.BranchCode}-BP-{fyCode}-", 5);
                string vNoFrom = $"{fromBranch.BranchCode}-BP-{fyCode}-{countFrom:D5}";

                string narrFrom = string.IsNullOrWhiteSpace(request.Narration)
                    ? $"[आंतर-शाखा सेटलमेंट] {toBranch.BranchName} कडील IBT शिल्लक सेटलमेंट अदा ({request.PaymentMode})"
                    : $"[आंतर-शाखा सेटलमेंट] {request.Narration}";

                var vFrom = new Voucher
                {
                    BranchID = request.FromBranchID,
                    VoucherNo = vNoFrom,
                    VoucherDate = request.SettlementDate,
                    VoucherType = "Payment",
                    Narration = narrFrom,
                    TotalAmount = request.SettlementAmount,
                    Status = "Pending",
                    IsIbtVoucher = true,
                    TargetBranchID = request.ToBranchID,
                    CreatedBy = request.CreatedBy ?? 1,
                    ApprovedBy = null,
                    ApprovedOn = null
                };
                _context.Vouchers.Add(vFrom);
                await _context.SaveChangesAsync();

                _context.VoucherDetails.Add(new VoucherDetail
                {
                    VoucherID = vFrom.VoucherID,
                    LedgerID = ibtInFrom,
                    DrCr = "Dr",
                    Amount = request.SettlementAmount
                });

                _context.VoucherDetails.Add(new VoucherDetail
                {
                    VoucherID = vFrom.VoucherID,
                    LedgerID = fromFundLedgerId,
                    DrCr = "Cr",
                    Amount = request.SettlementAmount
                });

                // 2. Voucher in ToBranch (Receipt: Dr Fund, Cr IBT)
                int countTo = await Helpers.VoucherNumberHelper.NextSequenceAsync(_context, $"{toBranch.BranchCode}-BR-{fyCode}-", 5);
                string vNoTo = $"{toBranch.BranchCode}-BR-{fyCode}-{countTo:D5}";

                string narrTo = string.IsNullOrWhiteSpace(request.Narration)
                    ? $"[आंतर-शाखा सेटलमेंट] {fromBranch.BranchName} कडून IBT शिल्लक सेटलमेंट जमा ({request.PaymentMode})"
                    : $"[आंतर-शाखा सेटलमेंट] {request.Narration}";

                var vTo = new Voucher
                {
                    BranchID = request.ToBranchID,
                    VoucherNo = vNoTo,
                    VoucherDate = request.SettlementDate,
                    VoucherType = "Receipt",
                    Narration = narrTo,
                    TotalAmount = request.SettlementAmount,
                    Status = "Pending",
                    IsIbtVoucher = true,
                    TargetBranchID = request.FromBranchID,
                    CreatedBy = request.CreatedBy ?? 1,
                    ApprovedBy = null,
                    ApprovedOn = null,
                    RelatedVoucherID = vFrom.VoucherID
                };
                _context.Vouchers.Add(vTo);
                await _context.SaveChangesAsync();

                _context.VoucherDetails.Add(new VoucherDetail
                {
                    VoucherID = vTo.VoucherID,
                    LedgerID = toFundLedgerId,
                    DrCr = "Dr",
                    Amount = request.SettlementAmount
                });

                _context.VoucherDetails.Add(new VoucherDetail
                {
                    VoucherID = vTo.VoucherID,
                    LedgerID = ibtInTo,
                    DrCr = "Cr",
                    Amount = request.SettlementAmount
                });

                vFrom.RelatedVoucherID = vTo.VoucherID;
                await _context.SaveChangesAsync();

                return Ok(new
                {
                    message = $"आंतर-शाखा सेटलमेंट यशस्वीरित्या पूर्ण झाली! व्हाउचर्स तयार झाले: {vNoFrom} व {vNoTo}",
                    fromVoucherNo = vNoFrom,
                    toVoucherNo = vNoTo,
                    amount = request.SettlementAmount
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "Error creating IBT settlement vouchers", error = ex.Message });
            }
        }

        // GET: api/Reports/rd-outstanding?branchId=1&schemeId=1&asOfDate=2026-03-31
        [HttpGet("rd-outstanding")]
        public async Task<IActionResult> GetRdOutstanding(
            [FromQuery] int? branchId = null,
            [FromQuery] int? schemeId = null,
            [FromQuery] DateTime? asOfDate = null,
            [FromQuery] DateTime? toDate = null)
        {
            try
            {
                int? effectiveBranchId = User?.ResolveOptionalBranchId(branchId.HasValue && branchId.Value > 0 ? branchId : null)
                    ?? (branchId.HasValue && branchId.Value > 0 ? branchId : null);
                int? effectiveSchemeId = schemeId.HasValue && schemeId.Value > 0 ? schemeId : null;
                DateTime targetDate = User.ResolveReportDateOrDefault(asOfDate ?? toDate, Request, asOfDate ?? toDate);

                var rows = await BuildRdReportRowsAsync("outstanding", targetDate, null, targetDate, effectiveBranchId, effectiveSchemeId);
                return Ok(rows);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "आवर्ती ठेव बाकी अहवाल लोड करताना त्रुटी आली.", error = ex.Message });
            }
        }

        // GET: api/Reports/rd-report?reportType=outstanding&branchId=1&schemeId=1&fromDate=2026-01-01&toDate=2026-03-31
        [HttpGet("rd-report")]
        public async Task<IActionResult> GetRdReport(
            [FromQuery] string reportType = "outstanding",
            [FromQuery] int? branchId = null,
            [FromQuery] int? schemeId = null,
            [FromQuery] DateTime? fromDate = null,
            [FromQuery] DateTime? toDate = null,
            [FromQuery] DateTime? asOfDate = null)
        {
            try
            {
                int? effectiveBranchId = User?.ResolveOptionalBranchId(branchId.HasValue && branchId.Value > 0 ? branchId : null)
                    ?? (branchId.HasValue && branchId.Value > 0 ? branchId : null);
                int? effectiveSchemeId = schemeId.HasValue && schemeId.Value > 0 ? schemeId : null;
                string normalizedType = (reportType ?? "outstanding").Trim().ToLowerInvariant();
                DateTime targetAsOfDate = normalizedType == "maturity"
                    ? ((asOfDate ?? toDate)?.Date ?? DateTime.Today)
                    : User.ResolveReportDateOrDefault(asOfDate ?? toDate, Request, asOfDate ?? toDate);
                DateTime? resolvedToDate = normalizedType == "maturity"
                    ? toDate?.Date
                    : User.ResolveReportDate(toDate, Request);
                DateTime? targetFromDate = fromDate?.Date;

                var rows = await BuildRdReportRowsAsync(normalizedType, targetAsOfDate, targetFromDate, resolvedToDate?.Date, effectiveBranchId, effectiveSchemeId);

                return Ok(new
                {
                    ReportType = normalizedType,
                    AsOfDate = targetAsOfDate.ToString("yyyy-MM-dd"),
                    FromDate = targetFromDate?.ToString("yyyy-MM-dd"),
                    ToDate = (resolvedToDate ?? targetAsOfDate).ToString("yyyy-MM-dd"),
                    BranchID = effectiveBranchId ?? 0,
                    SchemeID = effectiveSchemeId ?? 0,
                    TotalAccounts = rows.Count,
                    TotalDepositedAmount = rows.Sum(r => r.TotalDepositedAmount),
                    Rows = rows
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "आवर्ती ठेव अहवाल लोड करताना त्रुटी आली.", error = ex.Message });
            }
        }

        private async Task<List<RdReportRowDto>> BuildRdReportRowsAsync(
            string reportType,
            DateTime targetAsOfDate,
            DateTime? fromDate,
            DateTime? toDate,
            int? branchId,
            int? schemeId)
        {
            DateTime effectiveToDate = (toDate ?? targetAsOfDate).Date;

            if (reportType == "closed")
            {
                var closedAccQuery = _context.RdAccounts
                    .AsNoTracking()
                    .AsSplitQuery()
                    .Include(r => r.Customer).ThenInclude(c => c!.MemberProfile)
                    .Include(r => r.RdScheme)
                    .Include(r => r.Branch)
                    .Where(r => r.Status == "Closed" || r.Status == "Renewed");

                if (branchId.HasValue && branchId.Value > 0)
                    closedAccQuery = closedAccQuery.Where(r => r.BranchID == branchId.Value);
                if (schemeId.HasValue && schemeId.Value > 0)
                    closedAccQuery = closedAccQuery.Where(r => r.RdSchemeID == schemeId.Value);

                var closedAccounts = await closedAccQuery.ToListAsync();
                var closedIds = closedAccounts.Select(r => r.RdAccountID).ToList();

                var closureTxList = closedIds.Count > 0
                    ? await _context.RdTransactions.AsNoTracking()
                        .Where(t => closedIds.Contains(t.RdAccountID) &&
                                    (t.TransactionType == "Payout" ||
                                     t.TransactionType == "Premature_Close" ||
                                     t.TransactionType == "Renewal" ||
                                     t.TransactionType == "Close" ||
                                     t.TransactionType == "Matured_Close") &&
                                    (t.Voucher == null || (t.Voucher.Status != "Rejected" && t.Voucher.Status != "Cancelled")))
                        .Select(t => new { t.RdAccountID, t.TransactionDate, t.PrincipalAmount, t.InterestAmount, t.PenaltyAmount })
                        .ToListAsync()
                    : new();

                var closureMap = closureTxList
                    .GroupBy(x => x.RdAccountID)
                    .ToDictionary(g => g.Key, g => g.OrderByDescending(x => x.TransactionDate).First());

                var closedRows = new List<RdReportRowDto>();
                foreach (var r in closedAccounts)
                {
                    closureMap.TryGetValue(r.RdAccountID, out var ctx);
                    DateTime? effCloseDate = (r.ClosureDate ?? ctx?.TransactionDate ?? r.ModifiedDate)?.Date;
                    if (fromDate.HasValue && effCloseDate.HasValue && effCloseDate.Value < fromDate.Value)
                        continue;
                    if (effCloseDate.HasValue && effCloseDate.Value > effectiveToDate)
                        continue;

                    decimal payout = r.ClosedPayoutAmount
                        ?? (ctx != null ? ctx.PrincipalAmount + ctx.InterestAmount : r.TotalDepositedAmount);

                    closedRows.Add(MapRdReportRow(r, r.TotalDepositedAmount, r.TotalPaidInstallments, r.Status, false, effCloseDate, 0m, payout, ctx?.PenaltyAmount ?? 0m));
                }

                return SortRdReportRows(closedRows);
            }

            if (reportType == "register")
            {
                var regQuery = _context.RdAccounts
                    .AsNoTracking()
                    .AsSplitQuery()
                    .Include(r => r.Customer).ThenInclude(c => c!.MemberProfile)
                    .Include(r => r.RdScheme)
                    .Include(r => r.Branch)
                    .Where(r => r.OpeningDate.Date <= effectiveToDate);

                if (fromDate.HasValue)
                {
                    DateTime fStart = fromDate.Value.Date;
                    regQuery = regQuery.Where(r => r.OpeningDate.Date >= fStart);
                }
                if (branchId.HasValue && branchId.Value > 0)
                    regQuery = regQuery.Where(r => r.BranchID == branchId.Value);
                if (schemeId.HasValue && schemeId.Value > 0)
                    regQuery = regQuery.Where(r => r.RdSchemeID == schemeId.Value);

                var regAccounts = await regQuery.ToListAsync();
                var regIds = regAccounts.Select(r => r.RdAccountID).ToList();
                var postTxMap = await GetRdPostCutoffInstallmentMapAsync(regIds, effectiveToDate);

                var regRows = regAccounts.Select(r =>
                {
                    decimal txAfter = postTxMap.GetValueOrDefault(r.RdAccountID);
                    decimal balAsOf = Math.Max(0m, Math.Round(r.TotalDepositedAmount - txAfter, 2, MidpointRounding.AwayFromZero));
                    int instAsOf = txAfter <= 0m
                        ? r.TotalPaidInstallments
                        : (r.InstallmentAmount > 0m ? Math.Max(0, (int)Math.Floor((double)(balAsOf / r.InstallmentAmount) + 1e-6)) : 0);
                    string statusOnDt = FdDepositQueryHelper.IsLiveDepositStatus(r.Status) || (r.ClosureDate.HasValue && r.ClosureDate.Value.Date > effectiveToDate)
                        ? (r.MaturityDate.Date <= effectiveToDate ? "Matured" : "Active")
                        : r.Status;
                    return MapRdReportRow(r, balAsOf, instAsOf, statusOnDt, r.ClosureDate.HasValue && r.ClosureDate.Value.Date > effectiveToDate, r.ClosureDate, txAfter, null, 0m);
                }).ToList();

                return SortRdReportRows(regRows);
            }

            // outstanding, defaulters, maturity -> strictly live as of targetAsOfDate
            var snapshots = await Helpers.RdDepositQueryHelper.GetLiveRdSnapshotsAsOfAsync(
                _context,
                targetAsOfDate,
                branchId,
                schemeId);

            if (snapshots.Count == 0)
            {
                return new List<RdReportRowDto>();
            }

            var liveIds = snapshots.Select(s => s.RdAccountID).ToList();
            var accountMetaMap = new Dictionary<int, RdAccount>();
            for (int i = 0; i < liveIds.Count; i += 1000)
            {
                var chunk = liveIds.Skip(i).Take(1000).ToList();
                var batch = await _context.RdAccounts
                    .AsNoTracking()
                    .AsSplitQuery()
                    .Include(r => r.Customer).ThenInclude(c => c!.MemberProfile)
                    .Include(r => r.RdScheme)
                    .Include(r => r.Branch)
                    .Where(r => chunk.Contains(r.RdAccountID))
                    .ToListAsync();
                foreach (var acc in batch)
                {
                    accountMetaMap[acc.RdAccountID] = acc;
                }
            }

            var resultRows = new List<RdReportRowDto>();
            foreach (var snap in snapshots)
            {
                if (!accountMetaMap.TryGetValue(snap.RdAccountID, out var acc))
                    continue;

                if (reportType == "maturity")
                {
                    if (!string.Equals(snap.StatusAsOf, "Matured", StringComparison.OrdinalIgnoreCase) &&
                        snap.MaturityDate > targetAsOfDate)
                    {
                        continue;
                    }
                }
                else if (reportType == "defaulters")
                {
                    if (!string.Equals(snap.StatusAsOf, "Active", StringComparison.OrdinalIgnoreCase))
                        continue;

                    int monthsElapsed = ((targetAsOfDate.Year - snap.OpeningDate.Year) * 12)
                                        + targetAsOfDate.Month - snap.OpeningDate.Month
                                        + (targetAsOfDate.Day >= snap.OpeningDate.Day ? 1 : 0);
                    int expectedDue = snap.DurationMonths > 0
                        ? Math.Min(snap.DurationMonths, Math.Max(1, monthsElapsed))
                        : Math.Max(1, monthsElapsed);

                    if (snap.PaidInstallmentsAsOf >= expectedDue)
                        continue;
                }

                resultRows.Add(MapRdReportRow(
                    acc,
                    snap.DepositedAmountAsOf,
                    snap.PaidInstallmentsAsOf,
                    snap.StatusAsOf,
                    snap.IsClosedLater,
                    snap.ClosureDate,
                    snap.PostCutoffInstallmentsAmount,
                    null,
                    0m));
            }

            return SortRdReportRows(resultRows);
        }

        private async Task<Dictionary<int, decimal>> GetRdPostCutoffInstallmentMapAsync(List<int> accountIds, DateTime cutoffDate)
        {
            var map = new Dictionary<int, decimal>();
            if (accountIds.Count == 0) return map;

            for (int i = 0; i < accountIds.Count; i += 1000)
            {
                var chunk = accountIds.Skip(i).Take(1000).ToList();
                var txs = await _context.RdTransactions
                    .AsNoTracking()
                    .Where(t => chunk.Contains(t.RdAccountID) &&
                                t.DebitCredit == "Cr" &&
                                (t.TransactionType == "Installment" || t.TransactionType == "Opening" || t.TransactionType == "Deposit") &&
                                t.TransactionDate.Date > cutoffDate &&
                                (t.Voucher == null || (t.Voucher.Status != "Rejected" && t.Voucher.Status != "Cancelled")))
                    .Select(t => new { t.RdAccountID, t.PrincipalAmount })
                    .ToListAsync();

                foreach (var tx in txs)
                {
                    map[tx.RdAccountID] = map.GetValueOrDefault(tx.RdAccountID) + tx.PrincipalAmount;
                }
            }
            return map;
        }

        private static RdReportRowDto MapRdReportRow(
            RdAccount r,
            decimal depositedAsOf,
            int paidInstAsOf,
            string statusAsOf,
            bool isClosedLater,
            DateTime? closureDate,
            decimal postCutoffAmt,
            decimal? payoutAmount,
            decimal penaltyAmount)
        {
            string fullName = r.Customer != null
                ? $"{r.Customer.FirstName} {r.Customer.MiddleName} {r.Customer.LastName}".Replace("  ", " ").Trim()
                : "";

            return new RdReportRowDto
            {
                RdAccountID = r.RdAccountID,
                BranchID = r.BranchID,
                BranchName = r.Branch?.BranchName ?? "मुख्य शाखा",
                CustomerID = r.CustomerID,
                CIFNo = r.Customer?.CIFNo ?? "",
                MemberCode = r.Customer?.MemberProfile?.MemberCode ?? r.Customer?.CIFNo ?? "",
                MemberName = fullName,
                CustomerName = fullName,
                RdSchemeID = r.RdSchemeID,
                SchemeName = r.RdScheme?.SchemeName ?? "",
                SchemeCode = r.RdScheme?.SchemeCode ?? "",
                AccountNo = r.AccountNo,
                FormattedAccountNo = Helpers.AccountNumberHelper.Format14Digit(r.AccountNo),
                LegacyAccountNumber = r.LegacyAccountNumber,
                OpeningDate = r.OpeningDate.ToString("yyyy-MM-dd"),
                InstallmentAmount = r.InstallmentAmount,
                DurationMonths = r.DurationMonths,
                InterestRate = r.InterestRate,
                MaturityDate = r.MaturityDate.ToString("yyyy-MM-dd"),
                MaturityAmount = r.MaturityAmount,
                TotalPaidInstallments = paidInstAsOf,
                TotalDepositedAmount = depositedAsOf,
                LiveDepositedAmount = r.TotalDepositedAmount,
                PostCutoffInstallmentsAmount = postCutoffAmt,
                LegacyAccruedInt = r.LegacyAccruedInt,
                Status = statusAsOf,
                IsClosedLater = isClosedLater,
                ClosureDate = closureDate?.ToString("yyyy-MM-dd"),
                TransactionDate = closureDate?.ToString("yyyy-MM-dd"),
                PayoutAmount = payoutAmount,
                PenaltyAmount = penaltyAmount
            };
        }

        private static Dictionary<VoucherDetail, decimal> AllocateExactProportionalCash(
            List<VoucherDetail> targetSideLines,
            decimal cashAmountInVoucher)
        {
            var result = new Dictionary<VoucherDetail, decimal>(targetSideLines.Count);
            if (targetSideLines.Count == 0)
            {
                return result;
            }

            if (cashAmountInVoucher <= 0m)
            {
                foreach (var line in targetSideLines) result[line] = 0m;
                return result;
            }

            decimal totalSide = targetSideLines.Sum(l => l.Amount);
            if (totalSide <= 0m)
            {
                foreach (var line in targetSideLines) result[line] = 0m;
                return result;
            }

            decimal targetCash = Math.Round(Math.Min(cashAmountInVoucher, totalSide), 2, MidpointRounding.AwayFromZero);
            if (targetCash >= Math.Round(totalSide, 2, MidpointRounding.AwayFromZero))
            {
                foreach (var line in targetSideLines) result[line] = Math.Round(line.Amount, 2, MidpointRounding.AwayFromZero);
                return result;
            }

            var items = new List<(VoucherDetail Line, decimal Allocated, decimal Remainder)>(targetSideLines.Count);
            decimal sumBase = 0m;
            foreach (var line in targetSideLines)
            {
                decimal raw = targetCash * (line.Amount / totalSide);
                decimal baseAmt = Math.Min(Math.Round(line.Amount, 2, MidpointRounding.AwayFromZero), Math.Floor(raw * 100m) / 100m);
                items.Add((line, baseAmt, raw - baseAmt));
                sumBase += baseAmt;
            }

            int remainingPaise = (int)Math.Round((targetCash - sumBase) * 100m, MidpointRounding.AwayFromZero);
            var order = Enumerable.Range(0, items.Count)
                .OrderByDescending(i => items[i].Remainder)
                .ThenByDescending(i => items[i].Line.Amount)
                .ToList();

            int safety = 0;
            while (remainingPaise > 0 && safety < order.Count * 2)
            {
                bool progressed = false;
                foreach (int idx in order)
                {
                    if (remainingPaise <= 0) break;
                    var cur = items[idx];
                    decimal maxLine = Math.Round(cur.Line.Amount, 2, MidpointRounding.AwayFromZero);
                    if (cur.Allocated + 0.01m <= maxLine)
                    {
                        items[idx] = (cur.Line, cur.Allocated + 0.01m, cur.Remainder);
                        remainingPaise--;
                        progressed = true;
                    }
                }
                if (!progressed) break;
                safety++;
            }

            foreach (var item in items)
            {
                result[item.Line] = item.Allocated;
            }

            return result;
        }

        private static List<RdReportRowDto> SortRdReportRows(List<RdReportRowDto> rows)
        {
            return rows
                .OrderBy(r =>
                {
                    var parts = (r.AccountNo ?? string.Empty).Split('-');
                    return parts.Length >= 3 && int.TryParse(parts[2], out int seq) && seq > 0 ? seq : int.MaxValue;
                })
                .ThenBy(r => r.AccountNo, StringComparer.OrdinalIgnoreCase)
                .ThenBy(r => r.RdAccountID)
                .ToList();
        }

        // GET: api/Reports/BranchComparativeMis?asOnDate=2026-12-25&financialYearId=1
        [HttpGet("BranchComparativeMis")]
        public async Task<IActionResult> GetBranchComparativeMis(
            [FromQuery] DateTime? asOnDate,
            [FromQuery] int? financialYearId)
        {
            try
            {
                bool isHoAdmin = User.IsHeadOfficeAdmin();
                int? scopedBranchId = isHoAdmin ? (int?)null : User.GetOperatingBranchId();

                DateTime targetDate = User.ResolveReportDateOrDefault(asOnDate, Request, null).Date;
                DateTime cutoffEnd = targetDate.AddDays(1);

                var fyBaseline = await Helpers.FinancialYearBaselineHelper.ResolveBaselineAsync(_context, targetDate, financialYearId, scopedBranchId);
                var activeFy = fyBaseline.TargetFinancialYearId > 0
                    ? await _context.FinancialYears.AsNoTracking().FirstOrDefaultAsync(f => f.FinancialYearID == fyBaseline.TargetFinancialYearId)
                    : await Helpers.FinancialYearResolverHelper.ResolveActiveFinancialYearAsync(_context, targetDate, financialYearId, User);

                DateTime fyStart = activeFy?.StartDate.Date ?? new DateTime(targetDate.Month >= 4 ? targetDate.Year : targetDate.Year - 1, 4, 1);
                int baselineFyId = fyBaseline.BaselineFinancialYearId > 0
                    ? fyBaseline.BaselineFinancialYearId
                    : (activeFy?.FinancialYearID ?? 0);

                var branchesQuery = _context.Branches.AsNoTracking().Where(b => b.IsActive);
                if (!isHoAdmin && scopedBranchId.HasValue && scopedBranchId.Value > 0)
                {
                    branchesQuery = branchesQuery.Where(b => b.BranchID == scopedBranchId.Value);
                }
                var branches = await branchesQuery.OrderBy(b => b.BranchID).ToListAsync();
                var branchIdSet = branches.Select(b => b.BranchID).ToHashSet();

                // Preload IBT ledger IDs once
                var ibtLedgerIds = (await _context.Ledgers
                    .AsNoTracking()
                    .Where(l => l.IsActive &&
                                (l.LedgerName.Contains("आंतर-शाखा") ||
                                 l.LedgerName.Contains("IBT") ||
                                 l.LedgerName.Contains("Inter-Branch") ||
                                 l.LedgerCode == Helpers.IbtLedgerHelper.StandardIbtLedgerCode))
                    .Select(l => l.LedgerID)
                    .ToListAsync())
                    .ToHashSet();

                foreach (var b in branches)
                {
                    if (b.DefaultIbtLedgerID.HasValue && b.DefaultIbtLedgerID.Value > 0)
                    {
                        ibtLedgerIds.Add(b.DefaultIbtLedgerID.Value);
                    }
                }

                // Preload Income & Expense ledger IDs once for FY Net Profit/Loss
                var incomeExpenseLedgers = await (
                    from l in _context.Ledgers.AsNoTracking()
                    join g in _context.AccountGroups.AsNoTracking() on l.GroupID equals g.GroupID
                    where g.NatureOfGroup == "Income" || g.NatureOfGroup == "Expenses"
                    select new { l.LedgerID, g.NatureOfGroup }
                ).ToListAsync();

                var incomeLedgerIds = incomeExpenseLedgers
                    .Where(x => x.NatureOfGroup == "Income")
                    .Select(x => x.LedgerID)
                    .ToHashSet();
                var expenseLedgerIds = incomeExpenseLedgers
                    .Where(x => x.NatureOfGroup == "Expenses")
                    .Select(x => x.LedgerID)
                    .ToHashSet();

                // Preload Member -> Branch map (used for ShareAccounts with null BranchID)
                var memberRows = await _context.Members
                    .AsNoTracking()
                    .Select(m => new { m.MemberID, m.BranchID, m.Status, m.JoiningDate })
                    .ToListAsync();
                var memberBranchMap = memberRows.ToDictionary(m => m.MemberID, m => m.BranchID);

                // Preload deposit/share datasets scoped to visible branches
                var shareRows = await _context.ShareAccounts
                    .AsNoTracking()
                    .Where(s => s.Status == "Active" && s.OpeningDate < cutoffEnd)
                    .Select(s => new { s.BranchID, s.MemberId, s.TotalShareAmount })
                    .ToListAsync();

                var savingByBranch = await _context.SavingAccountMasters
                    .AsNoTracking()
                    .Where(s => branchIdSet.Contains(s.BranchID) && s.Status == "Active" && s.OpeningDate < cutoffEnd)
                    .GroupBy(s => s.BranchID)
                    .Select(g => new { BranchID = g.Key, Total = g.Sum(x => x.CurrentBalance) })
                    .ToDictionaryAsync(x => x.BranchID, x => x.Total);

                var fdByBranch = await _context.FdAccounts
                    .AsNoTracking()
                    .Where(f => branchIdSet.Contains(f.BranchID) && f.Status == "Active" && f.OpeningDate < cutoffEnd)
                    .GroupBy(f => f.BranchID)
                    .Select(g => new { BranchID = g.Key, Total = g.Sum(x => x.DepositAmount) })
                    .ToDictionaryAsync(x => x.BranchID, x => x.Total);

                var rdByBranch = await _context.RdAccounts
                    .AsNoTracking()
                    .Where(r => branchIdSet.Contains(r.BranchID) && r.Status == "Active" && r.OpeningDate < cutoffEnd)
                    .GroupBy(r => r.BranchID)
                    .Select(g => new { BranchID = g.Key, Total = g.Sum(x => x.TotalDepositedAmount) })
                    .ToDictionaryAsync(x => x.BranchID, x => x.Total);

                var pigmyByBranch = await _context.PigmyAccounts
                    .AsNoTracking()
                    .Where(p => branchIdSet.Contains(p.BranchID) && p.Status == "Active" && p.OpeningDate < cutoffEnd)
                    .GroupBy(p => p.BranchID)
                    .Select(g => new { BranchID = g.Key, Total = g.Sum(x => x.TotalDepositedAmount) })
                    .ToDictionaryAsync(x => x.BranchID, x => x.Total);

                // Loan as-of snapshots via LoanOpeningQueryHelper
                Dictionary<int, (int Count, decimal Outstanding)> loanByBranch;
                try
                {
                    var loanSnaps = await LoanOpeningQueryHelper.GetLoanSnapshotsAsync(
                        _context,
                        branchId: scopedBranchId,
                        effectiveCutoffDate: targetDate,
                        useAsOfSnapshot: true);

                    loanByBranch = loanSnaps
                        .Where(s => branchIdSet.Contains(s.BranchID))
                        .GroupBy(s => s.BranchID)
                        .ToDictionary(
                            g => g.Key,
                            g => (g.Count(), g.Sum(x => x.OpeningPrincipalBalance)));
                }
                catch
                {
                    loanByBranch = await _context.LoanAccounts
                        .AsNoTracking()
                        .Where(l => branchIdSet.Contains(l.BranchID) && l.Status == "Active")
                        .GroupBy(l => l.BranchID)
                        .Select(g => new { BranchID = g.Key, Count = g.Count(), Total = g.Sum(x => x.PrincipalBalance) })
                        .ToDictionaryAsync(x => x.BranchID, x => (x.Count, x.Total));
                }

                // Preload Cash & IBT opening balances and FY Income/Expense totals
                var allBranchObs = await _context.BranchLedgerOpeningBalances
                    .AsNoTracking()
                    .Where(ob => branchIdSet.Contains(ob.BranchID) &&
                                 (baselineFyId == 0 || ob.FinancialYearID == baselineFyId))
                    .ToListAsync();

                var fyPlVouchers = await _context.VoucherDetails
                    .AsNoTracking()
                    .Where(vd => vd.Voucher != null &&
                                 vd.Voucher.Status == "Approved" &&
                                 branchIdSet.Contains(vd.Voucher.BranchID) &&
                                 vd.Voucher.VoucherDate >= fyStart &&
                                 vd.Voucher.VoucherDate < cutoffEnd &&
                                 (incomeLedgerIds.Contains(vd.LedgerID) || expenseLedgerIds.Contains(vd.LedgerID)))
                    .Select(vd => new { vd.Voucher!.BranchID, vd.LedgerID, vd.DrCr, vd.Amount })
                    .ToListAsync();

                var rows = new List<BranchComparativeMisRowDto>();
                int sr = 1;

                foreach (var b in branches)
                {
                    int activeMembers = memberRows.Count(m => m.BranchID == b.BranchID && m.Status != "Closed" && m.JoiningDate < cutoffEnd);

                    decimal shareCapital = shareRows
                        .Where(s => (s.BranchID ?? (memberBranchMap.TryGetValue(s.MemberId, out var mb) ? mb : 0)) == b.BranchID)
                        .Sum(s => s.TotalShareAmount);

                    decimal savingBal = savingByBranch.TryGetValue(b.BranchID, out var sv) ? sv : 0m;
                    decimal fdBal = fdByBranch.TryGetValue(b.BranchID, out var fd) ? fd : 0m;
                    decimal rdBal = rdByBranch.TryGetValue(b.BranchID, out var rd) ? rd : 0m;
                    decimal pigmyBal = pigmyByBranch.TryGetValue(b.BranchID, out var pg) ? pg : 0m;
                    decimal totalDeposits = Math.Round(savingBal + fdBal + rdBal + pigmyBal, 2);

                    var (activeLoans, loanOutstanding) = loanByBranch.TryGetValue(b.BranchID, out var ln) ? ln : (0, 0m);
                    loanOutstanding = Math.Round(loanOutstanding, 2);

                    decimal cdRatio = totalDeposits > 0m ? Math.Round((loanOutstanding / totalDeposits) * 100m, 2) : 0m;

                    // Cash balance as of targetDate
                    var cashLedgerIds = await Helpers.CashLedgerHelper.GetCashLedgerIdsForBranchAsync(_context, b.BranchID);
                    if (cashLedgerIds == null || !cashLedgerIds.Any())
                    {
                        int singleCashId = await Helpers.CashLedgerHelper.GetCashLedgerIdAsync(_context, b.BranchID);
                        cashLedgerIds = new HashSet<int> { singleCashId };
                    }

                    decimal cashOb = allBranchObs
                        .Where(ob => ob.BranchID == b.BranchID && cashLedgerIds.Contains(ob.LedgerID))
                        .Sum(ob => ob.OpeningBalanceType == "Dr" ? ob.OpeningBalance : -ob.OpeningBalance);

                    var cashQuery = _context.VoucherDetails
                        .AsNoTracking()
                        .Where(vd => cashLedgerIds.Contains(vd.LedgerID) &&
                                     vd.Voucher != null &&
                                     vd.Voucher.Status == "Approved" &&
                                     vd.Voucher.BranchID == b.BranchID &&
                                     vd.Voucher.VoucherDate < cutoffEnd);

                    if (fyBaseline.BaselineStartDate.HasValue)
                    {
                        cashQuery = cashQuery.Where(vd => vd.Voucher != null && vd.Voucher.VoucherDate >= fyBaseline.BaselineStartDate.Value);
                    }

                    decimal cashDr = await cashQuery.Where(vd => vd.DrCr == "Dr").SumAsync(vd => (decimal?)vd.Amount) ?? 0m;
                    decimal cashCr = await cashQuery.Where(vd => vd.DrCr == "Cr").SumAsync(vd => (decimal?)vd.Amount) ?? 0m;
                    decimal cashBalance = Math.Round(cashOb + cashDr - cashCr, 2);

                    // IBT net position as of targetDate
                    decimal ibtNet = 0m;
                    if (ibtLedgerIds.Count > 0)
                    {
                        decimal ibtOb = allBranchObs
                            .Where(ob => ob.BranchID == b.BranchID && ibtLedgerIds.Contains(ob.LedgerID))
                            .Sum(ob => ob.OpeningBalanceType == "Dr" ? ob.OpeningBalance : -ob.OpeningBalance);

                        var ibtQuery = _context.VoucherDetails
                            .AsNoTracking()
                            .Where(vd => ibtLedgerIds.Contains(vd.LedgerID) &&
                                         vd.Voucher != null &&
                                         vd.Voucher.Status == "Approved" &&
                                         vd.Voucher.BranchID == b.BranchID &&
                                         vd.Voucher.VoucherDate < cutoffEnd);

                        if (fyBaseline.BaselineStartDate.HasValue)
                        {
                            ibtQuery = ibtQuery.Where(vd => vd.Voucher != null && vd.Voucher.VoucherDate >= fyBaseline.BaselineStartDate.Value);
                        }

                        decimal ibtDr = await ibtQuery.Where(vd => vd.DrCr == "Dr").SumAsync(vd => (decimal?)vd.Amount) ?? 0m;
                        decimal ibtCr = await ibtQuery.Where(vd => vd.DrCr == "Cr").SumAsync(vd => (decimal?)vd.Amount) ?? 0m;
                        ibtNet = Math.Round(ibtOb + ibtDr - ibtCr, 2);
                    }

                    // Net Profit / Loss for current FY up to targetDate
                    var bPl = fyPlVouchers.Where(v => v.BranchID == b.BranchID);
                    decimal totalIncome = bPl.Where(v => incomeLedgerIds.Contains(v.LedgerID))
                        .Sum(v => v.DrCr == "Cr" ? v.Amount : -v.Amount);
                    decimal totalExpense = bPl.Where(v => expenseLedgerIds.Contains(v.LedgerID))
                        .Sum(v => v.DrCr == "Dr" ? v.Amount : -v.Amount);
                    decimal netProfitLoss = Math.Round(totalIncome - totalExpense, 2);

                    rows.Add(new BranchComparativeMisRowDto
                    {
                        SrNo = sr++,
                        BranchID = b.BranchID,
                        BranchCode = b.BranchCode,
                        BranchName = b.BranchName,
                        BranchType = b.BranchType ?? "Branch",
                        ActiveMembers = activeMembers,
                        ShareCapital = Math.Round(shareCapital, 2),
                        SavingBalance = Math.Round(savingBal, 2),
                        FdBalance = Math.Round(fdBal, 2),
                        RdBalance = Math.Round(rdBal, 2),
                        PigmyBalance = Math.Round(pigmyBal, 2),
                        TotalDeposits = totalDeposits,
                        ActiveLoanAccounts = activeLoans,
                        TotalLoanOutstanding = loanOutstanding,
                        CdRatio = cdRatio,
                        CashBalance = cashBalance,
                        IbtNetPosition = ibtNet,
                        NetProfitLoss = netProfitLoss
                    });
                }

                decimal sumDeposits = Math.Round(rows.Sum(r => r.TotalDeposits), 2);
                decimal sumLoans = Math.Round(rows.Sum(r => r.TotalLoanOutstanding), 2);
                decimal sumIbtNet = Math.Round(rows.Sum(r => r.IbtNetPosition), 2);

                var totals = new BranchComparativeMisTotalsDto
                {
                    BranchCount = rows.Count,
                    ActiveMembers = rows.Sum(r => r.ActiveMembers),
                    ShareCapital = Math.Round(rows.Sum(r => r.ShareCapital), 2),
                    SavingBalance = Math.Round(rows.Sum(r => r.SavingBalance), 2),
                    FdBalance = Math.Round(rows.Sum(r => r.FdBalance), 2),
                    RdBalance = Math.Round(rows.Sum(r => r.RdBalance), 2),
                    PigmyBalance = Math.Round(rows.Sum(r => r.PigmyBalance), 2),
                    TotalDeposits = sumDeposits,
                    ActiveLoanAccounts = rows.Sum(r => r.ActiveLoanAccounts),
                    TotalLoanOutstanding = sumLoans,
                    CdRatio = sumDeposits > 0m ? Math.Round((sumLoans / sumDeposits) * 100m, 2) : 0m,
                    CashBalance = Math.Round(rows.Sum(r => r.CashBalance), 2),
                    IbtNetPosition = sumIbtNet,
                    NetProfitLoss = Math.Round(rows.Sum(r => r.NetProfitLoss), 2),
                    IsIbtTallied = Math.Abs(sumIbtNet) < 0.01m
                };

                var response = new BranchComparativeMisResponseDto
                {
                    AsOnDate = targetDate.ToString("yyyy-MM-dd"),
                    FinancialYearCode = activeFy?.YearCode ?? string.Empty,
                    FinancialYearStart = fyStart.ToString("yyyy-MM-dd"),
                    IsConsolidated = isHoAdmin,
                    ScopeLabel = isHoAdmin ? "सर्व सक्रिय शाखा (एकत्रित)" : (branches.FirstOrDefault()?.BranchName ?? "स्वतःची शाखा"),
                    Rows = rows,
                    Totals = totals
                };

                return Ok(response);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "शाखानिहाय तुलनात्मक MIS अहवाल तयार करताना त्रुटी आली: " + ex.Message });
            }
        }
    }

    public class RdReportRowDto
    {
        public int RdAccountID { get; set; }
        public int BranchID { get; set; }
        public string BranchName { get; set; } = string.Empty;
        public int CustomerID { get; set; }
        public string CIFNo { get; set; } = string.Empty;
        public string MemberCode { get; set; } = string.Empty;
        public string MemberName { get; set; } = string.Empty;
        public string CustomerName { get; set; } = string.Empty;
        public int RdSchemeID { get; set; }
        public string SchemeName { get; set; } = string.Empty;
        public string SchemeCode { get; set; } = string.Empty;
        public string AccountNo { get; set; } = string.Empty;
        public string FormattedAccountNo { get; set; } = string.Empty;
        public string? LegacyAccountNumber { get; set; }
        public string OpeningDate { get; set; } = string.Empty;
        public decimal InstallmentAmount { get; set; }
        public int DurationMonths { get; set; }
        public decimal InterestRate { get; set; }
        public string MaturityDate { get; set; } = string.Empty;
        public decimal MaturityAmount { get; set; }
        public int TotalPaidInstallments { get; set; }
        public decimal TotalDepositedAmount { get; set; }
        public decimal LiveDepositedAmount { get; set; }
        public decimal PostCutoffInstallmentsAmount { get; set; }
        public decimal LegacyAccruedInt { get; set; }
        public string Status { get; set; } = "Active";
        public bool IsClosedLater { get; set; }
        public string? ClosureDate { get; set; }
        public string? TransactionDate { get; set; }
        public decimal? PayoutAmount { get; set; }
        public decimal PenaltyAmount { get; set; }
    }



    public class MemberLedgerBalanceDto
    {
        public int MemberID { get; set; }
        public int? CustomerID { get; set; }
        public string MemberNo { get; set; } = string.Empty;
        public string LegacyMemberNo { get; set; } = string.Empty;
        public string MemberName { get; set; } = string.Empty;
        public decimal Balance { get; set; }
        public string BalanceType { get; set; } = string.Empty;
    }

    public class MemberLedgerBalanceReportDto
    {
        public SansthaDetail? SansthaInfo { get; set; }
        public string LedgerName { get; set; } = string.Empty;
        public DateTime AsOfDate { get; set; }
        public List<MemberLedgerBalanceDto> Rows { get; set; } = new();
    }

    public class MemberLedgerTransactionDto
    {
        public DateTime Date { get; set; }
        public string Particulars { get; set; } = string.Empty;
        public string VoucherNo { get; set; } = string.Empty;
        public int SharesQuantity { get; set; }
        public decimal Debit { get; set; }
        public decimal Credit { get; set; }
        public int BalanceShares { get; set; }
        public decimal Balance { get; set; }
        public string BalanceType { get; set; } = string.Empty;
    }

    public class MemberLedgerStatementReportDto
    {
        public SansthaDetail? SansthaInfo { get; set; }
        public string MemberNo { get; set; } = string.Empty;
        public string LegacyMemberNo { get; set; } = string.Empty;
        public string MemberName { get; set; } = string.Empty;
        public string MobileNo { get; set; } = string.Empty;
        public string Village { get; set; } = string.Empty;
        public string Taluka { get; set; } = string.Empty;
        public string Address { get; set; } = string.Empty;
        public string AadhaarNo { get; set; } = string.Empty;
        public string PANNo { get; set; } = string.Empty;
        public string LedgerName { get; set; } = string.Empty;
        public DateTime FromDate { get; set; }
        public DateTime ToDate { get; set; }
        public decimal OpeningBalance { get; set; }
        public string OpeningBalanceType { get; set; } = string.Empty;
        public int OpeningShares { get; set; }
        public List<MemberLedgerTransactionDto> Transactions { get; set; } = new();
        public decimal TotalDebit { get; set; }
        public decimal TotalCredit { get; set; }
        public int TotalDebitShares { get; set; }
        public int TotalCreditShares { get; set; }
        public decimal ClosingBalance { get; set; }
        public string ClosingBalanceType { get; set; } = string.Empty;
        public int ClosingShares { get; set; }
    }

    public class DividendKhatavaniRowDto
    {
        public int VoucherID { get; set; }
        public int VoucherDetailID { get; set; }
        public DateTime VoucherDate { get; set; }
        public string VoucherNo { get; set; } = string.Empty;
        public string VoucherType { get; set; } = string.Empty;
        public string PaymentMode { get; set; } = string.Empty;
        public string Particulars { get; set; } = string.Empty;
        public string? FinancialYear { get; set; }
        public decimal? DividendPercentage { get; set; }
        public decimal DebitAmount { get; set; }
        public decimal CreditAmount { get; set; }
        public decimal RunningBalance { get; set; }
        public string BalanceType { get; set; } = "Cr";
        public string BranchName { get; set; } = string.Empty;
    }

    public class DividendKhatavaniReportDto
    {
        public SansthaDetail? SansthaInfo { get; set; }
        public int? BranchID { get; set; }
        public string BranchName { get; set; } = string.Empty;
        public int LedgerID { get; set; }
        public string LedgerName { get; set; } = string.Empty;
        public DateTime FromDate { get; set; }
        public DateTime ToDate { get; set; }
        public int? MemberID { get; set; }
        public int? CustomerID { get; set; }
        public string MemberNo { get; set; } = string.Empty;
        public string LegacyMemberNo { get; set; } = string.Empty;
        public string CIFNo { get; set; } = string.Empty;
        public string MemberName { get; set; } = string.Empty;
        public string MobileNo { get; set; } = string.Empty;
        public string Village { get; set; } = string.Empty;
        public string Taluka { get; set; } = string.Empty;
        public string Address { get; set; } = string.Empty;
        public string ShareAccountNo { get; set; } = string.Empty;
        public int TotalShareCount { get; set; }
        public decimal TotalShareCapital { get; set; }
        public decimal OpeningBalance { get; set; }
        public string OpeningBalanceType { get; set; } = "Cr";
        public string OpeningBalanceSource { get; set; } = "None";
        public decimal TotalDebit { get; set; }
        public decimal TotalCredit { get; set; }
        public decimal ClosingBalance { get; set; }
        public string ClosingBalanceType { get; set; } = "Cr";
        public List<DividendKhatavaniRowDto> Transactions { get; set; } = new();
    }

    public class INamunaReportDto
    {
        public SansthaDetail? SansthaInfo { get; set; }
        public MemberDetailsDto MemberInfo { get; set; } = new();
        public List<INamunaTransactionDto> Transactions { get; set; } = new();
    }

    public class MemberDetailsDto
    {
        public int MemberID { get; set; }
        public string MemberCode { get; set; } = string.Empty;
        public string LegacyMemberNo { get; set; } = string.Empty;
        public string CIFNo { get; set; } = string.Empty;
        public string AccountNo { get; set; } = string.Empty;
        public DateTime JoiningDate { get; set; }
        public DateTime EntranceFeeDate { get; set; }
        public string FullName { get; set; } = string.Empty;
        public string Address { get; set; } = string.Empty;
        public int AgeAtJoining { get; set; }
        public string NomineeName { get; set; } = string.Empty;
        public string NomineeAddress { get; set; } = string.Empty;
        public DateTime? NominationDate { get; set; }
        public DateTime? CessationDate { get; set; }
        public string Occupation { get; set; } = string.Empty;
        public string CessationReason { get; set; } = string.Empty;
        public string Remarks { get; set; } = string.Empty;
    }

    public class INamunaTransactionDto
    {
        public DateTime? AllotmentDate { get; set; }
        public string? AllotmentCashbookNo { get; set; }
        public string Application { get; set; } = string.Empty;
        public decimal TotalAmountReceived { get; set; }
        public int NumberOfSharesHeld { get; set; }
        public string AllotmentCertificateNo { get; set; } = string.Empty;

        public DateTime? TransferDate { get; set; }
        public string? TransferCashbookNo { get; set; }
        public int NumberOfSharesTransferred { get; set; }
        public int NumberOfSharesReturned { get; set; }

        public decimal BalanceAmount { get; set; }
        public string BalanceCertificateNo { get; set; } = string.Empty;
        public string Remarks { get; set; } = string.Empty;
    }
}




    public class AadhaarReportRowDto
    {
        public int SrNo { get; set; }
        public string CifNo { get; set; } = string.Empty;
        public string AccountHolderName { get; set; } = string.Empty;
        public string SavingAccountNo { get; set; } = string.Empty;
        public string AadhaarNo { get; set; } = string.Empty;
    }

    public class AadhaarReportResponseDto
    {
        public SansthaDetail? SansthaInfo { get; set; }
        public List<AadhaarReportRowDto> Rows { get; set; } = new();
    }

    public class INamunaRegisterRowDto
    {
        public int SrNo { get; set; }
        public int MemberID { get; set; }
        public string MemberCode { get; set; } = string.Empty;
        public string CIFNo { get; set; } = string.Empty;
        public string FullName { get; set; } = string.Empty;
        public string FullNameEng { get; set; } = string.Empty;
        public string Address { get; set; } = string.Empty;
        public string Occupation { get; set; } = string.Empty;
        public DateTime JoiningDate { get; set; }
        public int? AgeAtJoining { get; set; }
        public int TotalShareCount { get; set; } = 0;
        public decimal TotalShareAmount { get; set; } = 0;
        public string CertificateNos { get; set; } = string.Empty;
        public string NomineeName { get; set; } = string.Empty;
        public string NomineeRelation { get; set; } = string.Empty;
        public string NomineeAddress { get; set; } = string.Empty;
        public bool NomineeIsMinor { get; set; } = false;
        public string? NomineeGuardianName { get; set; }
        public string Status { get; set; } = "Active";
        public DateTime? CessationDate { get; set; }
        public string? CessationReason { get; set; }
        public string? Remarks { get; set; }
    }

    public class INamunaRegisterResponseDto
    {
        public SansthaDetail? SansthaInfo { get; set; }
        public List<INamunaRegisterRowDto> Rows { get; set; } = new();
        public int TotalMembers { get; set; }
        public int TotalShares { get; set; }
        public decimal TotalShareCapital { get; set; }
    }

    public class VoterListRowDto
    {
        public int SrNo { get; set; }
        public int MemberID { get; set; }
        public string MemberCode { get; set; } = string.Empty;
        public string CIFNo { get; set; } = string.Empty;
        public string FullName { get; set; } = string.Empty;
        public string FullNameEng { get; set; } = string.Empty;
        public string Address { get; set; } = string.Empty;
        public string MobileNo { get; set; } = string.Empty;
        public string MembershipType { get; set; } = "Regular";
        public int TotalShareCount { get; set; } = 0;
        public decimal TotalShareAmount { get; set; } = 0;
        public string JointMemberNames { get; set; } = string.Empty;
        public string Status { get; set; } = "Active";
        public bool IsVotingEligible { get; set; } = true;
        public string VotingEligibilityText { get; set; } = "पात्र (Eligible)";
        public string? IneligibilityReason { get; set; }
    }

    public class VoterListResponseDto
    {
        public SansthaDetail? SansthaInfo { get; set; }
        public List<VoterListRowDto> Rows { get; set; } = new();
        public int TotalMembers { get; set; }
        public int TotalEligibleVoters { get; set; }
        public int TotalIneligibleVoters { get; set; }
        public int TotalShares { get; set; }
        public decimal TotalShareCapital { get; set; }
    }

    public class LoanOutstandingReportRowDto
    {
        public int SrNo { get; set; }
        public int LoanAccountID { get; set; }
        public int LoanRateID { get; set; }
        public string LoanType { get; set; } = string.Empty;
        public string LoanAccountNo { get; set; } = string.Empty;
        public string? LegacyAccountNumber { get; set; }
        public string BorrowerName { get; set; } = string.Empty;
        public string MemberCode { get; set; } = string.Empty;
        public DateTime? DisbursementDate { get; set; }
        public string DisbursementDateDisplay { get; set; } = string.Empty;
        public decimal SanctionedAmount { get; set; } // कर्ज रक्कम (वाटप रक्कम)
        public decimal OutstandingAmount { get; set; } // येणे बाकी (निवडलेल्या तारखेअखेर) / शिल्लक रक्कम
        public decimal PrincipalPaid { get; set; } // आज अखेर मुद्दल जमा
        public decimal InterestPaid { get; set; } // आज अखेर व्याज जमा
        public decimal PenaltyInterestPaid { get; set; } // दंड व्याज जमा
        public decimal InterestRate { get; set; }
        public string Status { get; set; } = "Active";
    }

    public class LoanOutstandingSchemeGroupDto
    {
        public int LoanRateID { get; set; }
        public string LoanType { get; set; } = string.Empty;
        public int AccountCount { get; set; }
        public decimal TotalSanctionedAmount { get; set; }
        public decimal TotalOutstandingAmount { get; set; }
        public decimal TotalPrincipalPaid { get; set; }
        public decimal TotalInterestPaid { get; set; }
        public decimal TotalPenaltyInterestPaid { get; set; }
        public List<LoanOutstandingReportRowDto> Accounts { get; set; } = new();
    }

    public class LoanOutstandingReportResponseDto
    {
        public SansthaDetail? SansthaInfo { get; set; }
        public DateTime AsOnDate { get; set; }
        public string AsOnDateDisplay { get; set; } = string.Empty;
        public int? SelectedLoanRateId { get; set; }
        public string SelectedLoanTypeName { get; set; } = "सर्व कर्ज प्रकार (एकत्रित)";
        public int TotalAccounts { get; set; }
        public decimal GrandTotalSanctionedAmount { get; set; }
        public decimal GrandTotalOutstandingAmount { get; set; }
        public decimal GrandTotalPrincipalPaid { get; set; }
        public decimal GrandTotalInterestPaid { get; set; }
        public decimal GrandTotalPenaltyInterestPaid { get; set; }
        public List<LoanOutstandingReportRowDto> Rows { get; set; } = new();
        public List<LoanOutstandingSchemeGroupDto> SchemeGroups { get; set; } = new();
    }

    public class ClosedLoanReportRowDto
    {
        public int SrNo { get; set; }
        public int LoanAccountID { get; set; }
        public int LoanRateID { get; set; }
        public string LoanType { get; set; } = string.Empty;
        public string LoanAccountNo { get; set; } = string.Empty;
        public string? LegacyAccountNumber { get; set; }
        public string CIFNo { get; set; } = string.Empty;
        public string MemberCode { get; set; } = string.Empty;
        public string BorrowerName { get; set; } = string.Empty;
        public string MobileNo { get; set; } = string.Empty;
        public DateTime? DisbursementDate { get; set; }
        public string DisbursementDateDisplay { get; set; } = string.Empty;
        public DateTime? ClosedDate { get; set; }
        public string ClosedDateDisplay { get; set; } = string.Empty;
        public int TenureMonths { get; set; }
        public decimal InterestRate { get; set; }
        public decimal SanctionedAmount { get; set; }
        public decimal PrincipalPaid { get; set; }
        public decimal InterestPaid { get; set; }
        public decimal PenaltyInterestPaid { get; set; }
        public decimal WaivedAmount { get; set; }
        public decimal TotalCollected { get; set; }
        public string LastReceiptNo { get; set; } = "-";
        public string LastPaymentMode { get; set; } = "-";
        public string ClosureType { get; set; } = "नियमित पूर्ण फेड";
        public bool IsOTS { get; set; }
        public string Status { get; set; } = "Closed";
    }

    public class ClosedLoanSchemeGroupDto
    {
        public int LoanRateID { get; set; }
        public string LoanType { get; set; } = string.Empty;
        public int AccountCount { get; set; }
        public decimal TotalSanctionedAmount { get; set; }
        public decimal TotalPrincipalPaid { get; set; }
        public decimal TotalInterestPaid { get; set; }
        public decimal TotalPenaltyInterestPaid { get; set; }
        public decimal TotalWaivedAmount { get; set; }
        public decimal TotalCollected { get; set; }
        public List<ClosedLoanReportRowDto> Accounts { get; set; } = new();
    }

    public class ClosedLoanReportResponseDto
    {
        public SansthaDetail? SansthaInfo { get; set; }
        public bool AllDates { get; set; } = true;
        public DateTime? FromDate { get; set; }
        public string FromDateDisplay { get; set; } = string.Empty;
        public DateTime? ToDate { get; set; }
        public string ToDateDisplay { get; set; } = string.Empty;
        public int? SelectedLoanRateId { get; set; }
        public string SelectedLoanTypeName { get; set; } = "सर्व कर्ज प्रकार (एकत्रित)";
        public string ClosureTypeFilter { get; set; } = "All";
        public int TotalClosedAccounts { get; set; }
        public int NormalClosedCount { get; set; }
        public int OtsClosedCount { get; set; }
        public decimal GrandTotalSanctionedAmount { get; set; }
        public decimal GrandTotalPrincipalPaid { get; set; }
        public decimal GrandTotalInterestPaid { get; set; }
        public decimal GrandTotalPenaltyInterestPaid { get; set; }
        public decimal GrandTotalWaivedAmount { get; set; }
        public decimal GrandTotalCollected { get; set; }
        public List<ClosedLoanReportRowDto> Rows { get; set; } = new();
        public List<ClosedLoanSchemeGroupDto> SchemeGroups { get; set; } = new();
    }

    public class BranchComparativeMisRowDto
    {
        public int SrNo { get; set; }
        public int BranchID { get; set; }
        public string BranchCode { get; set; } = string.Empty;
        public string BranchName { get; set; } = string.Empty;
        public string BranchType { get; set; } = "Branch";
        public int ActiveMembers { get; set; }
        public decimal ShareCapital { get; set; }
        public decimal SavingBalance { get; set; }
        public decimal FdBalance { get; set; }
        public decimal RdBalance { get; set; }
        public decimal PigmyBalance { get; set; }
        public decimal TotalDeposits { get; set; }
        public int ActiveLoanAccounts { get; set; }
        public decimal TotalLoanOutstanding { get; set; }
        public decimal CdRatio { get; set; }
        public decimal CashBalance { get; set; }
        public decimal IbtNetPosition { get; set; }
        public decimal NetProfitLoss { get; set; }
    }

    public class BranchComparativeMisTotalsDto
    {
        public int BranchCount { get; set; }
        public int ActiveMembers { get; set; }
        public decimal ShareCapital { get; set; }
        public decimal SavingBalance { get; set; }
        public decimal FdBalance { get; set; }
        public decimal RdBalance { get; set; }
        public decimal PigmyBalance { get; set; }
        public decimal TotalDeposits { get; set; }
        public int ActiveLoanAccounts { get; set; }
        public decimal TotalLoanOutstanding { get; set; }
        public decimal CdRatio { get; set; }
        public decimal CashBalance { get; set; }
        public decimal IbtNetPosition { get; set; }
        public decimal NetProfitLoss { get; set; }
        public bool IsIbtTallied { get; set; }
    }

    public class BranchComparativeMisResponseDto
    {
        public string AsOnDate { get; set; } = string.Empty;
        public string FinancialYearCode { get; set; } = string.Empty;
        public string FinancialYearStart { get; set; } = string.Empty;
        public bool IsConsolidated { get; set; }
        public string ScopeLabel { get; set; } = string.Empty;
        public List<BranchComparativeMisRowDto> Rows { get; set; } = new();
        public BranchComparativeMisTotalsDto Totals { get; set; } = new();
    }

