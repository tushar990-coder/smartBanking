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
            public string? GroupName { get; set; }
        }

        private static string FormatName(string? first, string? middle, string? last)
        {
            return string.Join(" ", new[] { first, middle, last }
                .Where(s => !string.IsNullOrWhiteSpace(s))).Trim();
        }

        private static bool IsCashLedger(string? accountType, string? groupName)
        {
            string t = (accountType ?? string.Empty).Trim();
            if (t.Equals("Cash", StringComparison.OrdinalIgnoreCase) ||
                t.Equals("Cash In Hand", StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
            string g = (groupName ?? string.Empty).Trim();
            return g.Contains("रोकड", StringComparison.OrdinalIgnoreCase) ||
                   g.Contains("Cash", StringComparison.OrdinalIgnoreCase);
        }

        private static bool IsBankLedger(string? accountType, string? groupName)
        {
            string t = (accountType ?? string.Empty).Trim();
            if (t.Equals("Bank", StringComparison.OrdinalIgnoreCase) ||
                t.Equals("Bank Account", StringComparison.OrdinalIgnoreCase) ||
                t.Equals("Bank Accounts", StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
            string g = (groupName ?? string.Empty).Trim();
            return g.Contains("बँकेतील शिल्लक", StringComparison.OrdinalIgnoreCase) ||
                   g.Contains("बँक खाते", StringComparison.OrdinalIgnoreCase) ||
                   g.Contains("Bank", StringComparison.OrdinalIgnoreCase);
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

        private sealed class PigmyAsOfRow
        {
            public int PigmyAccountID { get; set; }
            public int RowId { get; set; }
            public string AccountNo { get; set; } = string.Empty;
            public string? LegacyAccountNumber { get; set; }
            public string? OldAccountNo { get; set; }
            public string CifNo { get; set; } = string.Empty;
            public string FirstName { get; set; } = string.Empty;
            public string MiddleName { get; set; } = string.Empty;
            public string LastName { get; set; } = string.Empty;
            public string BranchName { get; set; } = "मुख्य शाखा";
            public int AgentId { get; set; }
            public string AgentName { get; set; } = "-";
            public string SchemeName { get; set; } = "पिग्मी योजना";
            public DateTime AsOfDate { get; set; }
            public decimal OpeningBalance { get; set; }
            public decimal CurrentBalance { get; set; }
            public bool IsPostedToLedger { get; set; }
            public string Status { get; set; } = "Active";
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

        private async Task<Dictionary<int, DateTime>> GetLatestPigmyClosureDateMapAsync()
        {
            var rows = await _context.PigmyAccountClosures.AsNoTracking()
                .Select(c => new { c.PigmyAccountID, ClosureDate = c.ClosureDate.Date })
                .ToListAsync();
            return rows
                .GroupBy(c => c.PigmyAccountID)
                .ToDictionary(g => g.Key, g => g.Max(x => x.ClosureDate));
        }

        private async Task<List<PigmyAsOfRow>> GetPigmyAsOfSnapshotRowsAsync(int? effBranchId, DateTime targetAsOfDate)
        {
            DateTime cutoffEnd = targetAsOfDate.Date.AddDays(1);
            var q = _context.PigmyAccounts.AsNoTracking()
                .Where(p => p.OpeningDate < cutoffEnd);
            if (effBranchId.HasValue)
                q = q.Where(p => p.BranchID == effBranchId.Value);

            var accounts = await q
                .OrderBy(p => p.AccountNo)
                .ThenBy(p => p.PigmyAccountID)
                .Select(p => new
                {
                    p.PigmyAccountID,
                    p.AccountNo,
                    p.LegacyAccountNumber,
                    p.OldAccountNo,
                    CifNo = p.Customer != null ? p.Customer.CIFNo : "",
                    FirstName = p.Customer != null ? p.Customer.FirstName : "",
                    MiddleName = p.Customer != null ? p.Customer.MiddleName : "",
                    LastName = p.Customer != null ? p.Customer.LastName : "",
                    BranchName = p.Branch != null ? p.Branch.BranchName : "मुख्य शाखा",
                    AgentId = p.PigmyAgentID,
                    AgentName = p.PigmyAgent != null ? p.PigmyAgent.AgentName : "-",
                    SchemeName = p.PigmyScheme != null ? p.PigmyScheme.SchemeName : "पिग्मी योजना",
                    p.TotalDepositedAmount,
                    p.Status
                })
                .ToListAsync();

            if (accounts.Count == 0) return new List<PigmyAsOfRow>();

            var accIds = accounts.Select(a => a.PigmyAccountID).ToList();
            var txStats = new Dictionary<int, (int TxCount, decimal NetBalance)>();
            var obFallback = new Dictionary<int, (int Id, decimal Amount, DateTime AsOfDate, bool Posted)>();

            for (int i = 0; i < accIds.Count; i += 1000)
            {
                var chunk = accIds.Skip(i).Take(1000).ToList();
                var txChunk = await _context.PigmyTransactions.AsNoTracking()
                    .Where(t => chunk.Contains(t.PigmyAccountID) && t.TransactionDate < cutoffEnd)
                    .GroupBy(t => t.PigmyAccountID)
                    .Select(g => new { PigmyAccountID = g.Key, TxCount = g.Count(), Net = g.Sum(t => t.CrAmount - t.DrAmount) })
                    .ToListAsync();
                foreach (var x in txChunk)
                {
                    txStats[x.PigmyAccountID] = (x.TxCount, Math.Round(x.Net, 2, MidpointRounding.AwayFromZero));
                }

                var obChunk = await _context.PigmyOpeningBalances.AsNoTracking()
                    .Where(o => chunk.Contains(o.PigmyAccountID) && o.AsOfDate < cutoffEnd)
                    .Select(o => new { o.PigmyAccountID, o.PigmyOpeningBalanceID, o.MigratedBalanceAmount, o.AsOfDate, o.IsPostedToLedger })
                    .ToListAsync();
                foreach (var grp in obChunk.GroupBy(o => o.PigmyAccountID))
                {
                    var latest = grp.OrderByDescending(x => x.PigmyOpeningBalanceID).First();
                    obFallback[grp.Key] = (latest.PigmyOpeningBalanceID, latest.MigratedBalanceAmount, latest.AsOfDate.Date, latest.IsPostedToLedger);
                }
            }

            var closureMap = await GetLatestPigmyClosureDateMapAsync();
            var results = new List<PigmyAsOfRow>();

            foreach (var acc in accounts)
            {
                decimal asOfBal;
                DateTime effectiveDate = targetAsOfDate.Date;
                bool isPosted = true;

                if (txStats.TryGetValue(acc.PigmyAccountID, out var stat) && stat.TxCount > 0)
                {
                    asOfBal = Math.Max(0m, stat.NetBalance);
                }
                else if (obFallback.TryGetValue(acc.PigmyAccountID, out var ob))
                {
                    asOfBal = ob.Amount;
                    effectiveDate = ob.AsOfDate;
                    isPosted = ob.Posted;
                }
                else
                {
                    asOfBal = 0m;
                }

                bool hasClosure = closureMap.TryGetValue(acc.PigmyAccountID, out var closeDt);
                bool wasClosedOnOrBefore = hasClosure && closeDt <= targetAsOfDate.Date;
                if (wasClosedOnOrBefore) continue;

                string statusAsOf = string.IsNullOrWhiteSpace(acc.Status) ? "Active" : acc.Status;
                if (string.Equals(statusAsOf, "Closed", StringComparison.OrdinalIgnoreCase))
                {
                    if ((hasClosure && closeDt > targetAsOfDate.Date) || (!hasClosure && asOfBal > 0.01m))
                    {
                        statusAsOf = "Active";
                    }
                    else
                    {
                        continue;
                    }
                }

                if (asOfBal <= 0.01m && !obFallback.ContainsKey(acc.PigmyAccountID)) continue;

                results.Add(new PigmyAsOfRow
                {
                    PigmyAccountID = acc.PigmyAccountID,
                    RowId = obFallback.TryGetValue(acc.PigmyAccountID, out var obIdRow) ? obIdRow.Id : acc.PigmyAccountID,
                    AccountNo = acc.AccountNo ?? "",
                    LegacyAccountNumber = acc.LegacyAccountNumber,
                    OldAccountNo = acc.OldAccountNo,
                    CifNo = acc.CifNo ?? "",
                    FirstName = acc.FirstName ?? "",
                    MiddleName = acc.MiddleName ?? "",
                    LastName = acc.LastName ?? "",
                    BranchName = acc.BranchName ?? "मुख्य शाखा",
                    AgentId = acc.AgentId,
                    AgentName = acc.AgentName ?? "-",
                    SchemeName = acc.SchemeName ?? "पिग्मी योजना",
                    AsOfDate = effectiveDate,
                    OpeningBalance = asOfBal,
                    CurrentBalance = acc.TotalDepositedAmount,
                    IsPostedToLedger = isPosted,
                    Status = statusAsOf
                });
            }

            return results;
        }

        private async Task<(int? EffectiveBranchId, string BranchName, FinancialYear? TargetFy, List<FinancialYear> AllFys)> ResolveScopeAsync(
            int? branchId,
            int? financialYearId)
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

            return (effectiveBranchId, branchName, targetFy, allFys);
        }

        private async Task<List<BranchLedgerObLight>> LoadBranchLedgerObsLightAsync(int? branchId, int? fyId)
        {
            var q = _context.BranchLedgerOpeningBalances.AsNoTracking().AsQueryable();

            if (branchId.HasValue && branchId.Value > 0)
                q = q.Where(b => b.BranchID == branchId.Value);

            if (fyId.HasValue && fyId.Value > 0)
                q = q.Where(b => b.FinancialYearID == fyId.Value);

            return await q
                .Select(b => new BranchLedgerObLight
                {
                    LedgerID = b.LedgerID,
                    OpeningBalance = b.OpeningBalance,
                    OpeningBalanceType = b.OpeningBalanceType ?? string.Empty,
                    AccountType = b.Ledger != null ? b.Ledger.AccountType : null,
                    GroupName = b.Ledger != null && b.Ledger.AccountGroup != null ? b.Ledger.AccountGroup.GroupName : null
                })
                .ToListAsync();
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
            [FromQuery] int? financialYearId = null)
        {
            try
            {
                var (effBranchId, branchName, targetFy, allFys) = await ResolveScopeAsync(branchId, financialYearId);
                int fyId = targetFy?.FinancialYearID ?? 0;
                var (useAsOfSnapshot, effectiveCutoffDate, _) = ResolveEffectiveAsOfMode(targetFy, allFys, null);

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
                var (effBranchId, branchName, targetFy, allFys) = await ResolveScopeAsync(branchId, financialYearId);
                int fyId = targetFy?.FinancialYearID ?? 0;
                var (useAsOfSnapshot, effectiveCutoffDate, initialCutoffDate) = ResolveEffectiveAsOfMode(targetFy, allFys, asOfDate);

                var branchLedgerObs = await LoadBranchLedgerObsLightAsync(effBranchId, fyId > 0 ? fyId : null);

                // 1. Saving OB (SQL COUNT + SUM)
                var savingQuery = _context.SavingAccountMasters.AsNoTracking().Where(s => s.IsLegacyAccount);
                if (effBranchId.HasValue) savingQuery = savingQuery.Where(s => s.BranchID == effBranchId.Value);
                var savingAgg = await savingQuery
                    .GroupBy(_ => 1)
                    .Select(g => new
                    {
                        Count = g.Count(),
                        Principal = g.Sum(s => s.OpeningBalance)
                    })
                    .FirstOrDefaultAsync();
                var savingDistinctLedgers = await savingQuery
                    .Where(s => s.LedgerID > 0)
                    .Select(s => s.LedgerID)
                    .Distinct()
                    .ToListAsync();
                var savingLedgerIds = await _context.SavingInterestSettings.AsNoTracking()
                    .Select(s => s.SavingLiabilityLedgerID ?? s.LedgerID ?? 0)
                    .Where(id => id > 0)
                    .Distinct()
                    .ToListAsync();
                savingLedgerIds.AddRange(savingDistinctLedgers);
                int savingCount = savingAgg?.Count ?? 0;
                decimal savingPrincipal = savingAgg?.Principal ?? 0m;
                decimal savingGl = SumGlBySide(branchLedgerObs, savingLedgerIds, "Cr");

                // 2. FD OB (SQL GROUP BY PostingMethod — 2-4 rows max)
                var fdQuery = _context.FdAccounts.AsNoTracking().Where(f => f.IsLegacyAccount);
                if (effBranchId.HasValue) fdQuery = fdQuery.Where(f => f.BranchID == effBranchId.Value);
                var fdGrouped = await fdQuery
                    .GroupBy(f => f.FdScheme != null ? f.FdScheme.InterestPostingMethod : null)
                    .Select(g => new
                    {
                        PostingMethod = g.Key,
                        Count = g.Count(),
                        Principal = g.Sum(f => f.DepositAmount),
                        Accrued = g.Sum(f => f.LegacyAccruedInt)
                    })
                    .ToListAsync();
                int fdCount = fdGrouped.Sum(x => x.Count);
                decimal fdPrincipal = fdGrouped.Sum(x => x.Principal);
                decimal fdAccrued = fdGrouped.Sum(x => x.Accrued);
                decimal fdCompoundCap = fdGrouped
                    .Where(x => FdOpeningBalanceSyncHelper.IsCompoundCapitalizedMethod(x.PostingMethod))
                    .Sum(x => x.Accrued);
                var fdSchemeLiabIds = await _context.FdSchemes.AsNoTracking()
                    .Where(s => s.FdLiabilityLedgerID.HasValue && s.FdLiabilityLedgerID.Value > 0)
                    .Select(s => s.FdLiabilityLedgerID!.Value)
                    .Distinct()
                    .ToListAsync();
                decimal fdGl = SumGlBySide(branchLedgerObs, fdSchemeLiabIds, "Cr");

                // 3. RD OB (Supports mid-year e.g. 30/06/2025, initial FY, later FY e.g. 2027-28, and custom asOfDate)
                var rdLedgerIds = await _context.RdSchemes.AsNoTracking()
                    .Where(s => s.RdLiabilityLedgerID.HasValue && s.RdLiabilityLedgerID.Value > 0)
                    .Select(s => s.RdLiabilityLedgerID!.Value)
                    .Distinct()
                    .ToListAsync();
                int rdCount;
                decimal rdPrincipal;
                decimal rdAccrued;
                if (useAsOfSnapshot)
                {
                    var rdSnapshots = await RdDepositQueryHelper.GetLiveRdSnapshotsAsOfAsync(
                        _context, effectiveCutoffDate, effBranchId);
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

                // 4. Pigmy OB (Supports mid-year AsOfDate e.g. 30/06/2025, later FY e.g. 2027-28, and custom asOfDate)
                var pigmyLedgerIds = await _context.PigmySchemes.AsNoTracking()
                    .Where(s => s.PigmyLiabilityLedgerID.HasValue && s.PigmyLiabilityLedgerID.Value > 0)
                    .Select(s => s.PigmyLiabilityLedgerID!.Value)
                    .Distinct()
                    .ToListAsync();
                int pigmyCount;
                decimal pigmyPrincipal;
                if (useAsOfSnapshot)
                {
                    var pigmyAsOfRows = await GetPigmyAsOfSnapshotRowsAsync(effBranchId, effectiveCutoffDate);
                    pigmyCount = pigmyAsOfRows.Count;
                    pigmyPrincipal = Math.Round(pigmyAsOfRows.Sum(p => p.OpeningBalance), 2, MidpointRounding.AwayFromZero);
                }
                else
                {
                    var closureDateMap = await GetLatestPigmyClosureDateMapAsync();
                    var pigmyQuery = _context.PigmyOpeningBalances.AsNoTracking().AsQueryable();
                    if (effBranchId.HasValue)
                        pigmyQuery = pigmyQuery.Where(p => p.PigmyAccount != null && p.PigmyAccount.BranchID == effBranchId.Value);
                    var pigmyRawObs = await pigmyQuery
                        .Select(p => new { p.PigmyAccountID, p.PigmyOpeningBalanceID, p.MigratedBalanceAmount, AsOfDate = p.AsOfDate.Date })
                        .ToListAsync();
                    var pigmyLatestObs = pigmyRawObs
                        .GroupBy(p => p.PigmyAccountID)
                        .Select(g => g.OrderByDescending(x => x.PigmyOpeningBalanceID).First())
                        .Where(p =>
                        {
                            DateTime accCutoff = p.AsOfDate > initialCutoffDate ? p.AsOfDate : initialCutoffDate;
                            return !closureDateMap.TryGetValue(p.PigmyAccountID, out var cDt) || cDt > accCutoff;
                        })
                        .ToList();
                    pigmyCount = pigmyLatestObs.Count;
                    pigmyPrincipal = Math.Round(pigmyLatestObs.Sum(p => p.MigratedBalanceAmount), 2, MidpointRounding.AwayFromZero);
                }
                decimal pigmyGl = SumGlBySide(branchLedgerObs, pigmyLedgerIds, "Cr");

                // 5. Loan OB (SQL COUNT + SUM)
                var loanQuery = _context.LoanAccounts.AsNoTracking().Where(l => l.IsOpeningBalance);
                if (effBranchId.HasValue) loanQuery = loanQuery.Where(l => l.BranchID == effBranchId.Value);
                var loanAgg = await loanQuery
                    .GroupBy(_ => 1)
                    .Select(g => new
                    {
                        Count = g.Count(),
                        Principal = g.Sum(l => l.PrincipalBalance),
                        Interest = g.Sum(l => l.InterestBalance + l.OverdueInterestBalance)
                    })
                    .FirstOrDefaultAsync();
                var loanLedgerIds = await _context.LoanRates.AsNoTracking()
                    .Where(r => r.LoanLedgerID.HasValue && r.LoanLedgerID.Value > 0)
                    .Select(r => r.LoanLedgerID!.Value)
                    .Distinct()
                    .ToListAsync();
                int loanCount = loanAgg?.Count ?? 0;
                decimal loanPrincipal = loanAgg?.Principal ?? 0m;
                decimal loanInterest = loanAgg?.Interest ?? 0m;
                decimal loanGl = SumGlBySide(branchLedgerObs, loanLedgerIds, "Dr");

                // 6. Share OB (SQL COUNT + SUM)
                var shareQuery = _context.ShareAccounts.AsNoTracking().Where(s => s.TotalShareCount > 0);
                if (effBranchId.HasValue)
                {
                    shareQuery = shareQuery.Where(s =>
                        (s.Customer != null && s.Customer.BranchID == effBranchId.Value) ||
                        (s.Customer == null && s.Member != null && s.Member.BranchID == effBranchId.Value));
                }
                var shareAgg = await shareQuery
                    .GroupBy(_ => 1)
                    .Select(g => new
                    {
                        Count = g.Count(),
                        Principal = g.Sum(s => s.TotalShareAmount),
                        Dividend = g.Sum(s => s.DividendPayableBalance)
                    })
                    .FirstOrDefaultAsync();
                var shareLedgerIds = await _context.ShareSchemes.AsNoTracking()
                    .Where(s => s.ShareCapitalLedgerID.HasValue && s.ShareCapitalLedgerID.Value > 0)
                    .Select(s => s.ShareCapitalLedgerID!.Value)
                    .Distinct()
                    .ToListAsync();
                int shareCount = shareAgg?.Count ?? 0;
                decimal sharePrincipal = shareAgg?.Principal ?? 0m;
                decimal shareDividend = shareAgg?.Dividend ?? 0m;
                decimal shareGl = SumGlBySide(branchLedgerObs, shareLedgerIds, "Cr");

                // 7. Investment OB (SQL COUNT + SUM)
                var invQuery = _context.InvestmentAccounts.AsNoTracking().Where(i => i.IsLegacyAccount);
                if (effBranchId.HasValue) invQuery = invQuery.Where(i => i.BranchID == effBranchId.Value);
                var invAgg = await invQuery
                    .GroupBy(_ => 1)
                    .Select(g => new
                    {
                        Count = g.Count(),
                        Principal = g.Sum(i => i.BookValue > 0 ? i.BookValue : i.PrincipalAmount),
                        Accrued = g.Sum(i => i.AccruedInterestTillMigration)
                    })
                    .FirstOrDefaultAsync();
                var invLedgerIds = await _context.InvestmentSchemes.AsNoTracking()
                    .Where(s => s.InvestmentAssetLedgerID.HasValue && s.InvestmentAssetLedgerID.Value > 0)
                    .Select(s => s.InvestmentAssetLedgerID!.Value)
                    .Distinct()
                    .ToListAsync();
                int invCount = invAgg?.Count ?? 0;
                decimal invPrincipal = invAgg?.Principal ?? 0m;
                decimal invAccrued = invAgg?.Accrued ?? 0m;
                decimal invGl = SumGlBySide(branchLedgerObs, invLedgerIds, "Dr");

                // 8. Deadstock OB (SQL COUNT + SUM)
                var assetQuery = _context.Assets.AsNoTracking()
                    .Where(a => a.IsOpeningBalance || a.AccumulatedDepreciation > 0);
                if (effBranchId.HasValue) assetQuery = assetQuery.Where(a => a.BranchID == effBranchId.Value);
                var assetAgg = await assetQuery
                    .GroupBy(_ => 1)
                    .Select(g => new
                    {
                        Count = g.Count(),
                        Gross = g.Sum(a => a.OriginalCost),
                        Wdv = g.Sum(a => a.CurrentBookValue),
                        Dep = g.Sum(a => a.AccumulatedDepreciation)
                    })
                    .FirstOrDefaultAsync();
                var assetLedgerIds = await _context.AssetCategories.AsNoTracking()
                    .Where(c => c.AssetLedgerID.HasValue && c.AssetLedgerID.Value > 0)
                    .Select(c => c.AssetLedgerID!.Value)
                    .Distinct()
                    .ToListAsync();
                int assetCount = assetAgg?.Count ?? 0;
                decimal assetGross = assetAgg?.Gross ?? 0m;
                decimal assetWdv = assetAgg?.Wdv ?? 0m;
                decimal assetDep = assetAgg?.Dep ?? 0m;
                decimal assetGl = SumGlBySide(branchLedgerObs, assetLedgerIds, "Dr");

                // 9. Cash OB
                var cashObs = branchLedgerObs.Where(b => IsCashLedger(b.AccountType, b.GroupName) && b.OpeningBalance > 0).ToList();
                decimal cashTotal = cashObs.Sum(b => string.Equals(b.OpeningBalanceType, "Dr", StringComparison.OrdinalIgnoreCase) ? b.OpeningBalance : -b.OpeningBalance);

                // 10. Bank OB
                var bankObs = branchLedgerObs.Where(b => IsBankLedger(b.AccountType, b.GroupName) && b.OpeningBalance > 0).ToList();
                decimal bankTotal = bankObs.Sum(b => string.Equals(b.OpeningBalanceType, "Dr", StringComparison.OrdinalIgnoreCase) ? b.OpeningBalance : -b.OpeningBalance);

                // 11. Branch & Other Ledger OB (All BranchLedgerOpeningBalances with > 0)
                var activeLedgerObs = branchLedgerObs.Where(b => b.OpeningBalance > 0).ToList();
                decimal totalGlDr = Math.Round(activeLedgerObs.Where(b => string.Equals(b.OpeningBalanceType, "Dr", StringComparison.OrdinalIgnoreCase)).Sum(b => b.OpeningBalance), 2);
                decimal totalGlCr = Math.Round(activeLedgerObs.Where(b => string.Equals(b.OpeningBalanceType, "Cr", StringComparison.OrdinalIgnoreCase)).Sum(b => b.OpeningBalance), 2);
                decimal glTrialDiff = Math.Round(totalGlDr - totalGlCr, 2);

                // 12. Customer OB (SQL COUNT + SUM)
                var custObQuery = _context.CustomerOpeningBalances.AsNoTracking().Where(c => c.Amount > 0);
                if (effBranchId.HasValue)
                    custObQuery = custObQuery.Where(c => c.Customer != null && c.Customer.BranchID == effBranchId.Value);
                var custObAgg = await custObQuery
                    .GroupBy(_ => 1)
                    .Select(g => new
                    {
                        Count = g.Count(),
                        Total = g.Sum(c => c.Amount)
                    })
                    .FirstOrDefaultAsync();
                int custObCount = custObAgg?.Count ?? 0;
                decimal custObTotal = custObAgg?.Total ?? 0m;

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
                    bool hasGlComparison = true)
                {
                    decimal diff = hasGlComparison ? Math.Round(compareTarget - glTotal, 2) : 0m;
                    return new
                    {
                        moduleKey = key,
                        titleMr,
                        titleEn,
                        balanceSide,
                        accountCount = count,
                        principalTotal = Math.Round(principal, 2),
                        secondaryTotal = Math.Round(secondaryAmt, 2),
                        secondaryLabel,
                        combinedTotal = Math.Round(principal + secondaryAmt, 2),
                        glOpeningTotal = Math.Round(glTotal, 2),
                        difference = diff,
                        hasGlComparison,
                        isMatched = !hasGlComparison || Math.Abs(diff) <= 0.50m
                    };
                }

                var modules = new List<object>
                {
                    BuildCard("saving", "बचत खाते शिल्लक", "Saving OB", "Cr", savingCount, savingPrincipal, 0m, "-", savingPrincipal, savingGl),
                    BuildCard("fd", "मुदत ठेव शिल्लक (FD)", "FD OB", "Cr", fdCount, fdPrincipal, fdAccrued, "साचलेले व्याज", fdPrincipal + fdCompoundCap, fdGl),
                    BuildCard("rd", "आवर्ती ठेव शिल्लक (RD)", "RD OB", "Cr", rdCount, rdPrincipal, rdAccrued, "साचलेले व्याज", rdPrincipal, rdGl),
                    BuildCard("pigmy", "पिग्मी ठेव शिल्लक", "Pigmy OB", "Cr", pigmyCount, pigmyPrincipal, 0m, "-", pigmyPrincipal, pigmyGl),
                    BuildCard("loan", "कर्ज बाकी शिल्लक", "Loan OB", "Dr", loanCount, loanPrincipal, loanInterest, "व्याज + दंड बाकी", loanPrincipal, loanGl),
                    BuildCard("share", "शेअर (भाग भांडवल) शिल्लक", "Share OB", "Cr", shareCount, sharePrincipal, shareDividend, "देय लाभांश", sharePrincipal, shareGl),
                    BuildCard("investment", "गुंतवणूक शिल्लक", "Investment OB", "Dr", invCount, invPrincipal, invAccrued, "साचलेले व्याज", invPrincipal, invGl),
                    BuildCard("deadstock", "डेडस्टॉक / मालमत्ता शिल्लक", "Deadstock OB", "Dr", assetCount, assetWdv, assetDep, "साचलेला घसारा", assetWdv > 0 ? assetWdv : assetGross, assetGl),
                    BuildCard("cash", "रोख शिल्लक", "Cash OB", "Dr", cashObs.Count, Math.Abs(cashTotal), 0m, "-", Math.Abs(cashTotal), Math.Abs(cashTotal), hasGlComparison: false),
                    BuildCard("bank", "बँक शिल्लक", "Bank OB", "Dr", bankObs.Count, Math.Abs(bankTotal), 0m, "-", Math.Abs(bankTotal), Math.Abs(bankTotal), hasGlComparison: false),
                    BuildCard("branch-ledger", "शाखानिहाय व इतर लेजर शिल्लक", "Branch & Ledger OB", "Dr/Cr", activeLedgerObs.Count, totalGlDr, totalGlCr, "एकूण जमा (Cr)", totalGlDr, totalGlCr),
                    BuildCard("customer", "खातेदार शिल्लक", "Customer OB", "Dr/Cr", custObCount, custObTotal, 0m, "-", custObTotal, custObTotal, hasGlComparison: false)
                };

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
                        isBalanced = Math.Abs(glTrialDiff) <= 0.50m,
                        totalLedgers = activeLedgerObs.Count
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
            [FromQuery] string? search = null)
        {
            try
            {
                string key = (moduleKey ?? string.Empty).Trim().ToLowerInvariant();
                string searchNorm = (search ?? string.Empty).Trim().ToLowerInvariant();
                string statusNorm = (status ?? "ALL").Trim();
                bool hasStatusFilter = !string.Equals(statusNorm, "ALL", StringComparison.OrdinalIgnoreCase);
                string statusLower = statusNorm.ToLowerInvariant();

                var (effBranchId, branchName, targetFy, allFys) = await ResolveScopeAsync(branchId, financialYearId);
                var (useAsOfSnapshot, effectiveCutoffDate, initialCutoffDate) = ResolveEffectiveAsOfMode(targetFy, allFys, asOfDate);
                string effectiveCutoffDateStr = effectiveCutoffDate.ToString("yyyy-MM-dd");
                string financialYearCode = targetFy?.YearCode ?? "";

                switch (key)
                {
                    case "saving":
                    {
                        var baseQ = _context.SavingAccountMasters.AsNoTracking().Where(s => s.IsLegacyAccount);
                        if (effBranchId.HasValue) baseQ = baseQ.Where(s => s.BranchID == effBranchId.Value);

                        var filterOptions = await baseQ
                            .GroupBy(s => new
                            {
                                Id = s.SavingSchemeID ?? s.LedgerID,
                                Name = s.SavingScheme != null
                                    ? s.SavingScheme.SchemeName
                                    : (s.Ledger != null ? s.Ledger.LedgerName : "बचत खाते")
                            })
                            .Select(g => new { id = g.Key.Id, name = g.Key.Name ?? "बचत खाते", count = g.Count() })
                            .OrderBy(x => x.name)
                            .ToListAsync();

                        var q = baseQ;
                        if (schemeId.HasValue && schemeId.Value > 0)
                            q = q.Where(s => (s.SavingSchemeID ?? s.LedgerID) == schemeId.Value);
                        if (hasStatusFilter)
                        {
                            q = statusLower == "active"
                                ? q.Where(s => s.Status == null || s.Status == "" || s.Status.ToLower() == "active")
                                : q.Where(s => s.Status != null && s.Status.ToLower() == statusLower);
                        }

                        var raw = await q
                            .OrderBy(s => s.AccountNo)
                            .ThenBy(s => s.SavingAccountID)
                            .Select(s => new
                            {
                                s.SavingAccountID,
                                s.AccountNo,
                                s.LegacyAccountNumber,
                                s.OldAccountNo,
                                CifNo = s.Customer != null ? s.Customer.CIFNo : "",
                                FirstName = s.Customer != null ? s.Customer.FirstName : "",
                                MiddleName = s.Customer != null ? s.Customer.MiddleName : "",
                                LastName = s.Customer != null ? s.Customer.LastName : "",
                                BranchName = s.Branch != null ? s.Branch.BranchName : "मुख्य शाखा",
                                SchemeName = s.SavingScheme != null
                                    ? s.SavingScheme.SchemeName
                                    : (s.Ledger != null ? s.Ledger.LedgerName : "बचत खाते"),
                                s.OpeningDate,
                                s.InterestRate,
                                s.OpeningBalance,
                                s.CurrentBalance,
                                s.Status
                            })
                            .ToListAsync();

                        var filtered = raw.AsEnumerable();
                        if (!string.IsNullOrEmpty(searchNorm))
                        {
                            filtered = filtered.Where(s =>
                                (s.AccountNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (s.LegacyAccountNumber ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (s.OldAccountNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (s.CifNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                FormatName(s.FirstName, s.MiddleName, s.LastName).ToLowerInvariant().Contains(searchNorm));
                        }

                        var rows = filtered.Select((s, idx) => new
                        {
                            srNo = idx + 1,
                            id = s.SavingAccountID,
                            accountNo = s.AccountNo,
                            legacyAccountNo = s.LegacyAccountNumber ?? s.OldAccountNo ?? "",
                            cifNo = s.CifNo ?? "",
                            customerName = FormatName(s.FirstName, s.MiddleName, s.LastName),
                            branchName = s.BranchName ?? "मुख्य शाखा",
                            schemeName = s.SchemeName ?? "बचत खाते",
                            openingDate = s.OpeningDate.ToString("yyyy-MM-dd"),
                            interestRate = s.InterestRate,
                            openingBalance = s.OpeningBalance,
                            currentBalance = s.CurrentBalance,
                            status = string.IsNullOrWhiteSpace(s.Status) ? "Active" : s.Status
                        }).ToList();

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
                                openingBalance = Math.Round(rows.Sum(r => r.openingBalance), 2),
                                currentBalance = Math.Round(rows.Sum(r => r.currentBalance), 2)
                            },
                            rows
                        });
                    }

                    case "fd":
                    {
                        var baseQ = _context.FdAccounts.AsNoTracking().Where(f => f.IsLegacyAccount);
                        if (effBranchId.HasValue) baseQ = baseQ.Where(f => f.BranchID == effBranchId.Value);

                        var filterOptions = await baseQ
                            .GroupBy(f => new
                            {
                                Id = f.FdSchemeID,
                                Name = f.FdScheme != null ? f.FdScheme.SchemeName : "मुदत ठेव योजना"
                            })
                            .Select(g => new { id = g.Key.Id, name = g.Key.Name ?? "मुदत ठेव योजना", count = g.Count() })
                            .OrderBy(x => x.name)
                            .ToListAsync();

                        var q = baseQ;
                        if (schemeId.HasValue && schemeId.Value > 0)
                            q = q.Where(f => f.FdSchemeID == schemeId.Value);
                        if (hasStatusFilter)
                        {
                            q = statusLower == "active"
                                ? q.Where(f => f.Status == null || f.Status == "" || f.Status.ToLower() == "active")
                                : q.Where(f => f.Status != null && f.Status.ToLower() == statusLower);
                        }

                        var raw = await q
                            .OrderBy(f => f.AccountNo)
                            .ThenBy(f => f.FdAccountID)
                            .Select(f => new
                            {
                                f.FdAccountID,
                                f.AccountNo,
                                f.LegacyAccountNumber,
                                f.ReceiptNo,
                                CifNo = f.Customer != null ? f.Customer.CIFNo : "",
                                FirstName = f.Customer != null ? f.Customer.FirstName : "",
                                MiddleName = f.Customer != null ? f.Customer.MiddleName : "",
                                LastName = f.Customer != null ? f.Customer.LastName : "",
                                BranchName = f.Branch != null ? f.Branch.BranchName : "मुख्य शाखा",
                                SchemeName = f.FdScheme != null ? f.FdScheme.SchemeName : "मुदत ठेव योजना",
                                PostingMethod = f.FdScheme != null ? f.FdScheme.InterestPostingMethod : null,
                                f.OpeningDate,
                                f.MaturityDate,
                                f.InterestRate,
                                f.DepositAmount,
                                f.LegacyAccruedInt,
                                f.MaturityAmount,
                                f.LastInterestPostingDate,
                                f.Status
                            })
                            .ToListAsync();

                        var filtered = raw.AsEnumerable();
                        if (!string.IsNullOrEmpty(searchNorm))
                        {
                            filtered = filtered.Where(f =>
                                (f.AccountNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (f.LegacyAccountNumber ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (f.ReceiptNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (f.CifNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                FormatName(f.FirstName, f.MiddleName, f.LastName).ToLowerInvariant().Contains(searchNorm));
                        }

                        var rows = filtered.Select((f, idx) =>
                        {
                            bool isComp = FdOpeningBalanceSyncHelper.IsCompoundCapitalizedMethod(f.PostingMethod);
                            decimal capTotal = isComp ? (f.DepositAmount + f.LegacyAccruedInt) : f.DepositAmount;
                            return new
                            {
                                srNo = idx + 1,
                                id = f.FdAccountID,
                                accountNo = AccountNumberHelper.Format14Digit(f.AccountNo),
                                legacyAccountNo = f.LegacyAccountNumber ?? f.ReceiptNo ?? "",
                                cifNo = f.CifNo ?? "",
                                customerName = FormatName(f.FirstName, f.MiddleName, f.LastName),
                                branchName = f.BranchName ?? "मुख्य शाखा",
                                schemeName = f.SchemeName ?? "मुदत ठेव योजना",
                                openingDate = f.OpeningDate.ToString("yyyy-MM-dd"),
                                maturityDate = f.MaturityDate.ToString("yyyy-MM-dd"),
                                interestRate = f.InterestRate,
                                depositAmount = f.DepositAmount,
                                legacyAccruedInt = f.LegacyAccruedInt,
                                capitalizedTotal = capTotal,
                                maturityAmount = f.MaturityAmount > 0 ? f.MaturityAmount : (f.DepositAmount + f.LegacyAccruedInt),
                                lastInterestDate = f.LastInterestPostingDate.HasValue ? f.LastInterestPostingDate.Value.ToString("yyyy-MM-dd") : "",
                                status = string.IsNullOrWhiteSpace(f.Status) ? "Active" : f.Status
                            };
                        }).ToList();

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
                                depositAmount = Math.Round(rows.Sum(r => r.depositAmount), 2),
                                legacyAccruedInt = Math.Round(rows.Sum(r => r.legacyAccruedInt), 2),
                                capitalizedTotal = Math.Round(rows.Sum(r => r.capitalizedTotal), 2),
                                maturityAmount = Math.Round(rows.Sum(r => r.maturityAmount), 2)
                            },
                            rows
                        });
                    }

                    case "rd":
                    {
                        Dictionary<int, (decimal ObPrincipal, int ObPaidInst, DateTime ObAsOfDate, string StatusAsOf)> rdComputed;
                        IQueryable<RdAccount> baseQ;

                        if (useAsOfSnapshot)
                        {
                            var snaps = await RdDepositQueryHelper.GetLiveRdSnapshotsAsOfAsync(
                                _context, effectiveCutoffDate, effBranchId);
                            rdComputed = snaps.ToDictionary(
                                s => s.RdAccountID,
                                s => (s.DepositedAmountAsOf, s.PaidInstallmentsAsOf, effectiveCutoffDate, s.StatusAsOf));
                            var liveIds = rdComputed.Keys.ToList();
                            baseQ = _context.RdAccounts.AsNoTracking().Where(r => liveIds.Contains(r.RdAccountID));
                        }
                        else
                        {
                            var legacyMap = await RdDepositQueryHelper.GetLegacyMigrationOpeningMapAsync(_context, effBranchId);
                            rdComputed = legacyMap.ToDictionary(
                                kv => kv.Key,
                                kv => (kv.Value.OpeningBalance, kv.Value.OpeningPaidInstallments, kv.Value.OpeningAsOfDate, string.Empty));
                            baseQ = _context.RdAccounts.AsNoTracking().Where(r => r.IsLegacyAccount);
                            if (effBranchId.HasValue) baseQ = baseQ.Where(r => r.BranchID == effBranchId.Value);
                        }

                        var filterOptions = await baseQ
                            .GroupBy(r => new
                            {
                                Id = r.RdSchemeID,
                                Name = r.RdScheme != null ? r.RdScheme.SchemeName : "आवर्ती ठेव योजना"
                            })
                            .Select(g => new { id = g.Key.Id, name = g.Key.Name ?? "आवर्ती ठेव योजना", count = g.Count() })
                            .OrderBy(x => x.name)
                            .ToListAsync();

                        var q = baseQ;
                        if (schemeId.HasValue && schemeId.Value > 0)
                            q = q.Where(r => r.RdSchemeID == schemeId.Value);

                        var raw = await q
                            .OrderBy(r => r.AccountNo)
                            .ThenBy(r => r.RdAccountID)
                            .Select(r => new
                            {
                                r.RdAccountID,
                                r.AccountNo,
                                r.LegacyAccountNumber,
                                CifNo = r.Customer != null ? r.Customer.CIFNo : "",
                                FirstName = r.Customer != null ? r.Customer.FirstName : "",
                                MiddleName = r.Customer != null ? r.Customer.MiddleName : "",
                                LastName = r.Customer != null ? r.Customer.LastName : "",
                                BranchName = r.Branch != null ? r.Branch.BranchName : "मुख्य शाखा",
                                SchemeName = r.RdScheme != null ? r.RdScheme.SchemeName : "आवर्ती ठेव योजना",
                                r.OpeningDate,
                                r.MaturityDate,
                                r.InstallmentAmount,
                                r.TotalPaidInstallments,
                                r.InterestRate,
                                r.TotalDepositedAmount,
                                r.LegacyAccruedInt,
                                r.MaturityAmount,
                                r.Status
                            })
                            .ToListAsync();

                        var mapped = raw.Select(r =>
                        {
                            bool hasComp = rdComputed.TryGetValue(r.RdAccountID, out var comp);
                            decimal obPrincipal = hasComp ? comp.ObPrincipal : r.TotalDepositedAmount;
                            int obPaidInst = hasComp ? comp.ObPaidInst : r.TotalPaidInstallments;
                            DateTime obDate = hasComp ? comp.ObAsOfDate : r.OpeningDate.Date;
                            string rowStatus = hasComp && !string.IsNullOrWhiteSpace(comp.StatusAsOf)
                                ? comp.StatusAsOf
                                : (string.IsNullOrWhiteSpace(r.Status) ? "Active" : r.Status);
                            return new
                            {
                                r.RdAccountID,
                                r.AccountNo,
                                r.LegacyAccountNumber,
                                r.CifNo,
                                CustomerName = FormatName(r.FirstName, r.MiddleName, r.LastName),
                                r.BranchName,
                                r.SchemeName,
                                r.OpeningDate,
                                r.MaturityDate,
                                r.InstallmentAmount,
                                ObPaidInst = obPaidInst,
                                r.InterestRate,
                                ObPrincipal = obPrincipal,
                                CurrentBalance = r.TotalDepositedAmount,
                                ObAsOfDate = obDate,
                                r.LegacyAccruedInt,
                                r.MaturityAmount,
                                Status = rowStatus
                            };
                        });

                        if (hasStatusFilter)
                            mapped = mapped.Where(r => string.Equals(r.Status, statusNorm, StringComparison.OrdinalIgnoreCase));

                        if (!string.IsNullOrEmpty(searchNorm))
                        {
                            mapped = mapped.Where(r =>
                                (r.AccountNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (r.LegacyAccountNumber ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (r.CifNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                r.CustomerName.ToLowerInvariant().Contains(searchNorm));
                        }

                        var rows = mapped.Select((r, idx) => new
                        {
                            srNo = idx + 1,
                            id = r.RdAccountID,
                            accountNo = r.AccountNo,
                            legacyAccountNo = r.LegacyAccountNumber ?? "",
                            cifNo = r.CifNo ?? "",
                            customerName = r.CustomerName,
                            branchName = r.BranchName ?? "मुख्य शाखा",
                            schemeName = r.SchemeName ?? "आवर्ती ठेव योजना",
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
                            status = r.Status
                        }).ToList();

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
                                depositAmount = Math.Round(rows.Sum(r => r.depositAmount), 2),
                                currentBalance = Math.Round(rows.Sum(r => r.currentBalance), 2),
                                legacyAccruedInt = Math.Round(rows.Sum(r => r.legacyAccruedInt), 2),
                                maturityAmount = Math.Round(rows.Sum(r => r.maturityAmount), 2)
                            },
                            rows
                        });
                    }

                    case "pigmy":
                    {
                        List<PigmyAsOfRow> deduped;
                        if (useAsOfSnapshot)
                        {
                            deduped = await GetPigmyAsOfSnapshotRowsAsync(effBranchId, effectiveCutoffDate);
                        }
                        else
                        {
                            var closureDateMap = await GetLatestPigmyClosureDateMapAsync();
                            var baseQ = _context.PigmyOpeningBalances.AsNoTracking().AsQueryable();
                            if (effBranchId.HasValue)
                                baseQ = baseQ.Where(p => p.PigmyAccount != null && p.PigmyAccount.BranchID == effBranchId.Value);

                            var allRaw = await baseQ
                                .OrderBy(p => p.PigmyAccount != null ? p.PigmyAccount.AccountNo : "")
                                .ThenBy(p => p.PigmyOpeningBalanceID)
                                .Select(p => new
                                {
                                    p.PigmyAccountID,
                                    p.PigmyOpeningBalanceID,
                                    AccountNo = p.PigmyAccount != null ? p.PigmyAccount.AccountNo : "",
                                    LegacyAccountNumber = p.PigmyAccount != null ? p.PigmyAccount.LegacyAccountNumber : null,
                                    OldAccountNo = p.PigmyAccount != null ? p.PigmyAccount.OldAccountNo : null,
                                    CifNo = p.PigmyAccount != null && p.PigmyAccount.Customer != null ? p.PigmyAccount.Customer.CIFNo : "",
                                    FirstName = p.PigmyAccount != null && p.PigmyAccount.Customer != null ? p.PigmyAccount.Customer.FirstName : "",
                                    MiddleName = p.PigmyAccount != null && p.PigmyAccount.Customer != null ? p.PigmyAccount.Customer.MiddleName : "",
                                    LastName = p.PigmyAccount != null && p.PigmyAccount.Customer != null ? p.PigmyAccount.Customer.LastName : "",
                                    BranchName = p.PigmyAccount != null && p.PigmyAccount.Branch != null ? p.PigmyAccount.Branch.BranchName : "मुख्य शाखा",
                                    AgentId = p.PigmyAccount != null ? p.PigmyAccount.PigmyAgentID : 0,
                                    AgentName = p.PigmyAccount != null && p.PigmyAccount.PigmyAgent != null ? p.PigmyAccount.PigmyAgent.AgentName : "-",
                                    SchemeName = p.PigmyAccount != null && p.PigmyAccount.PigmyScheme != null ? p.PigmyAccount.PigmyScheme.SchemeName : "पिग्मी योजना",
                                    p.AsOfDate,
                                    p.MigratedBalanceAmount,
                                    CurrentBalance = p.PigmyAccount != null ? p.PigmyAccount.TotalDepositedAmount : 0m,
                                    p.IsPostedToLedger,
                                    Status = p.PigmyAccount != null ? p.PigmyAccount.Status : "Active"
                                })
                                .ToListAsync();

                            deduped = allRaw
                                .GroupBy(p => p.PigmyAccountID)
                                .Select(g => g.OrderByDescending(x => x.PigmyOpeningBalanceID).First())
                                .Where(p =>
                                {
                                    DateTime accCutoff = p.AsOfDate.Date > initialCutoffDate ? p.AsOfDate.Date : initialCutoffDate;
                                    return !closureDateMap.TryGetValue(p.PigmyAccountID, out var cDt) || cDt > accCutoff;
                                })
                                .OrderBy(p => p.AccountNo)
                                .ThenBy(p => p.PigmyOpeningBalanceID)
                                .Select(p => new PigmyAsOfRow
                                {
                                    PigmyAccountID = p.PigmyAccountID,
                                    RowId = p.PigmyOpeningBalanceID,
                                    AccountNo = p.AccountNo ?? "",
                                    LegacyAccountNumber = p.LegacyAccountNumber,
                                    OldAccountNo = p.OldAccountNo,
                                    CifNo = p.CifNo ?? "",
                                    FirstName = p.FirstName ?? "",
                                    MiddleName = p.MiddleName ?? "",
                                    LastName = p.LastName ?? "",
                                    BranchName = p.BranchName ?? "मुख्य शाखा",
                                    AgentId = p.AgentId,
                                    AgentName = p.AgentName ?? "-",
                                    SchemeName = p.SchemeName ?? "पिग्मी योजना",
                                    AsOfDate = p.AsOfDate.Date,
                                    OpeningBalance = p.MigratedBalanceAmount,
                                    CurrentBalance = p.CurrentBalance,
                                    IsPostedToLedger = p.IsPostedToLedger,
                                    Status = string.IsNullOrWhiteSpace(p.Status) ? "Active" : p.Status
                                })
                                .ToList();
                        }

                        var filterOptions = deduped
                            .GroupBy(p => new { Id = p.AgentId, Name = string.IsNullOrWhiteSpace(p.AgentName) || p.AgentName == "-" ? "एजंट नाही" : p.AgentName })
                            .Select(g => new { id = g.Key.Id, name = g.Key.Name, count = g.Count() })
                            .OrderBy(x => x.name)
                            .ToList();

                        var filtered = deduped.AsEnumerable();
                        if (schemeId.HasValue && schemeId.Value > 0)
                            filtered = filtered.Where(p => p.AgentId == schemeId.Value);
                        if (hasStatusFilter)
                            filtered = filtered.Where(p => string.Equals(string.IsNullOrWhiteSpace(p.Status) ? "Active" : p.Status, statusNorm, StringComparison.OrdinalIgnoreCase));
                        if (!string.IsNullOrEmpty(searchNorm))
                        {
                            filtered = filtered.Where(p =>
                                (p.AccountNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (p.LegacyAccountNumber ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (p.OldAccountNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (p.CifNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (p.AgentName ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                FormatName(p.FirstName, p.MiddleName, p.LastName).ToLowerInvariant().Contains(searchNorm));
                        }

                        var rows = filtered.Select((p, idx) => new
                        {
                            srNo = idx + 1,
                            id = p.RowId,
                            accountNo = p.AccountNo ?? "",
                            legacyAccountNo = p.LegacyAccountNumber ?? p.OldAccountNo ?? "",
                            cifNo = p.CifNo ?? "",
                            customerName = FormatName(p.FirstName, p.MiddleName, p.LastName),
                            branchName = p.BranchName ?? "मुख्य शाखा",
                            agentName = p.AgentName ?? "-",
                            schemeName = p.SchemeName ?? "पिग्मी योजना",
                            asOfDate = p.AsOfDate.ToString("yyyy-MM-dd"),
                            openingBalance = p.OpeningBalance,
                            currentBalance = p.CurrentBalance,
                            isPostedToLedger = p.IsPostedToLedger,
                            status = string.IsNullOrWhiteSpace(p.Status) ? "Active" : p.Status
                        }).ToList();

                        return Ok(new
                        {
                            moduleKey = key,
                            titleMr = "पिग्मी ठेव आरंभिक शिल्लक अहवाल",
                            titleEn = "Pigmy Deposit Opening Balance Report",
                            branchName,
                            effectiveCutoffDate = effectiveCutoffDateStr,
                            isAsOfMode = useAsOfSnapshot,
                            financialYearCode,
                            filterLabel = "पिग्मी एजंट",
                            filterOptions,
                            totals = new
                            {
                                count = rows.Count,
                                openingBalance = Math.Round(rows.Sum(r => r.openingBalance), 2),
                                currentBalance = Math.Round(rows.Sum(r => r.currentBalance), 2)
                            },
                            rows
                        });
                    }

                    case "loan":
                    {
                        var baseQ = _context.LoanAccounts.AsNoTracking().Where(l => l.IsOpeningBalance);
                        if (effBranchId.HasValue) baseQ = baseQ.Where(l => l.BranchID == effBranchId.Value);

                        var filterOptions = await baseQ
                            .GroupBy(l => new
                            {
                                Id = l.LoanRateID,
                                Name = l.LoanRate != null ? l.LoanRate.LoanType : "कर्ज प्रकार"
                            })
                            .Select(g => new { id = g.Key.Id, name = g.Key.Name ?? "कर्ज प्रकार", count = g.Count() })
                            .OrderBy(x => x.name)
                            .ToListAsync();

                        var q = baseQ;
                        if (schemeId.HasValue && schemeId.Value > 0)
                            q = q.Where(l => l.LoanRateID == schemeId.Value);
                        if (hasStatusFilter)
                        {
                            q = statusLower == "active"
                                ? q.Where(l => l.Status == null || l.Status == "" || l.Status.ToLower() == "active")
                                : q.Where(l => l.Status != null && l.Status.ToLower() == statusLower);
                        }

                        var raw = await q
                            .OrderBy(l => l.LoanAccountNo)
                            .ThenBy(l => l.LoanAccountID)
                            .Select(l => new
                            {
                                l.LoanAccountID,
                                l.LoanAccountNo,
                                l.LegacyAccountNumber,
                                CifNo = l.Customer != null
                                    ? l.Customer.CIFNo
                                    : (l.Member != null && l.Member.Customer != null ? l.Member.Customer.CIFNo : ""),
                                FirstName = l.Customer != null
                                    ? l.Customer.FirstName
                                    : (l.Member != null && l.Member.Customer != null ? l.Member.Customer.FirstName : ""),
                                MiddleName = l.Customer != null
                                    ? l.Customer.MiddleName
                                    : (l.Member != null && l.Member.Customer != null ? l.Member.Customer.MiddleName : ""),
                                LastName = l.Customer != null
                                    ? l.Customer.LastName
                                    : (l.Member != null && l.Member.Customer != null ? l.Member.Customer.LastName : ""),
                                BranchName = l.Branch != null ? l.Branch.BranchName : "मुख्य शाखा",
                                SchemeName = l.LoanRate != null ? l.LoanRate.LoanType : "कर्ज खाते",
                                l.LoanDisbursementDate,
                                l.OpeningDate,
                                l.MaturityDate,
                                l.SanctionedAmount,
                                l.InterestRate,
                                l.PrincipalBalance,
                                l.InterestBalance,
                                l.OverdueInterestBalance,
                                l.Status
                            })
                            .ToListAsync();

                        var filtered = raw.AsEnumerable();
                        if (!string.IsNullOrEmpty(searchNorm))
                        {
                            filtered = filtered.Where(l =>
                                (l.LoanAccountNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (l.LegacyAccountNumber ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (l.CifNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                FormatName(l.FirstName, l.MiddleName, l.LastName).ToLowerInvariant().Contains(searchNorm));
                        }

                        var rows = filtered.Select((l, idx) =>
                        {
                            decimal totalDue = l.PrincipalBalance + l.InterestBalance + l.OverdueInterestBalance;
                            return new
                            {
                                srNo = idx + 1,
                                id = l.LoanAccountID,
                                accountNo = l.LoanAccountNo ?? "",
                                legacyAccountNo = l.LegacyAccountNumber ?? "",
                                cifNo = l.CifNo ?? "",
                                customerName = FormatName(l.FirstName, l.MiddleName, l.LastName),
                                branchName = l.BranchName ?? "मुख्य शाखा",
                                schemeName = l.SchemeName ?? "कर्ज खाते",
                                openingDate = (l.LoanDisbursementDate ?? l.OpeningDate).ToString("yyyy-MM-dd"),
                                maturityDate = l.MaturityDate.HasValue ? l.MaturityDate.Value.ToString("yyyy-MM-dd") : "",
                                sanctionedAmount = l.SanctionedAmount,
                                interestRate = l.InterestRate,
                                principalBalance = l.PrincipalBalance,
                                interestBalance = l.InterestBalance,
                                overdueBalance = l.OverdueInterestBalance,
                                totalOutstanding = totalDue,
                                status = string.IsNullOrWhiteSpace(l.Status) ? "Active" : l.Status
                            };
                        }).ToList();

                        return Ok(new
                        {
                            moduleKey = key,
                            titleMr = "कर्ज खाते आरंभिक शिल्लक अहवाल",
                            titleEn = "Loan Account Opening Balance Report",
                            branchName,
                            effectiveCutoffDate = effectiveCutoffDateStr,
                            isAsOfMode = useAsOfSnapshot,
                            financialYearCode,
                            filterLabel = "कर्ज प्रकार",
                            filterOptions,
                            totals = new
                            {
                                count = rows.Count,
                                sanctionedAmount = Math.Round(rows.Sum(r => r.sanctionedAmount), 2),
                                principalBalance = Math.Round(rows.Sum(r => r.principalBalance), 2),
                                interestBalance = Math.Round(rows.Sum(r => r.interestBalance), 2),
                                overdueBalance = Math.Round(rows.Sum(r => r.overdueBalance), 2),
                                totalOutstanding = Math.Round(rows.Sum(r => r.totalOutstanding), 2)
                            },
                            rows
                        });
                    }

                    case "share":
                    {
                        var q = _context.ShareAccounts.AsNoTracking().Where(s => s.TotalShareCount > 0);
                        if (effBranchId.HasValue)
                        {
                            q = q.Where(s =>
                                (s.Customer != null && s.Customer.BranchID == effBranchId.Value) ||
                                (s.Customer == null && s.Member != null && s.Member.BranchID == effBranchId.Value));
                        }
                        if (hasStatusFilter)
                        {
                            q = statusLower == "active"
                                ? q.Where(s => s.Status == null || s.Status == "" || s.Status.ToLower() == "active")
                                : q.Where(s => s.Status != null && s.Status.ToLower() == statusLower);
                        }

                        var raw = await q
                            .OrderBy(s => s.AccountNo)
                            .ThenBy(s => s.ShareAccountId)
                            .Select(s => new
                            {
                                s.ShareAccountId,
                                s.AccountNo,
                                s.LegacyAccountNumber,
                                MemberCode = s.Member != null ? s.Member.MemberCode : "",
                                LegacyMemberNo = s.Member != null ? s.Member.LegacyMemberNo : null,
                                CifNo = s.Customer != null
                                    ? s.Customer.CIFNo
                                    : (s.Member != null && s.Member.Customer != null ? s.Member.Customer.CIFNo : ""),
                                FirstName = s.Customer != null
                                    ? s.Customer.FirstName
                                    : (s.Member != null && s.Member.Customer != null ? s.Member.Customer.FirstName : ""),
                                MiddleName = s.Customer != null
                                    ? s.Customer.MiddleName
                                    : (s.Member != null && s.Member.Customer != null ? s.Member.Customer.MiddleName : ""),
                                LastName = s.Customer != null
                                    ? s.Customer.LastName
                                    : (s.Member != null && s.Member.Customer != null ? s.Member.Customer.LastName : ""),
                                BranchName = s.Customer != null && s.Customer.Branch != null
                                    ? s.Customer.Branch.BranchName
                                    : (s.Member != null && s.Member.Customer != null && s.Member.Customer.Branch != null
                                        ? s.Member.Customer.Branch.BranchName
                                        : "मुख्य शाखा"),
                                s.OpeningDate,
                                s.TotalShareCount,
                                s.TotalShareAmount,
                                s.DividendPayableBalance,
                                s.Status
                            })
                            .ToListAsync();

                        // Lean separate query for share certificates (avoids Cartesian explosion & heavy entity includes)
                        var certQ = _context.ShareCertificates.AsNoTracking()
                            .Where(c => c.ShareAccount != null && c.ShareAccount.TotalShareCount > 0 &&
                                        (c.Status == "OpeningBalance" || c.Status == null || c.Status == "" || c.Status == "Active"));
                        if (effBranchId.HasValue)
                        {
                            certQ = certQ.Where(c =>
                                (c.ShareAccount!.Customer != null && c.ShareAccount.Customer.BranchID == effBranchId.Value) ||
                                (c.ShareAccount.Customer == null && c.ShareAccount.Member != null && c.ShareAccount.Member.BranchID == effBranchId.Value));
                        }
                        var certs = await certQ
                            .OrderBy(c => c.CertificateId)
                            .Select(c => new
                            {
                                c.ShareAccountId,
                                c.CertificateNo,
                                c.FaceValue,
                                c.FromShareNo,
                                c.ToShareNo
                            })
                            .ToListAsync();
                        var certLookup = certs.GroupBy(c => c.ShareAccountId).ToDictionary(g => g.Key, g => g.ToList());

                        var filtered = raw.AsEnumerable();
                        if (!string.IsNullOrEmpty(searchNorm))
                        {
                            filtered = filtered.Where(s =>
                                (s.AccountNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (s.LegacyAccountNumber ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (s.MemberCode ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (s.LegacyMemberNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (s.CifNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                FormatName(s.FirstName, s.MiddleName, s.LastName).ToLowerInvariant().Contains(searchNorm));
                        }

                        var rows = filtered.Select((s, idx) =>
                        {
                            certLookup.TryGetValue(s.ShareAccountId, out var activeCerts);
                            var firstCert = activeCerts?.FirstOrDefault();
                            decimal faceVal = firstCert != null && firstCert.FaceValue > 0
                                ? firstCert.FaceValue
                                : (s.TotalShareCount > 0 ? Math.Round(s.TotalShareAmount / s.TotalShareCount, 2) : 100m);
                            string certNos = activeCerts != null
                                ? string.Join(", ", activeCerts.Select(c => c.CertificateNo).Where(x => !string.IsNullOrWhiteSpace(x)))
                                : "";
                            string shareRange = activeCerts != null && activeCerts.Count > 0
                                ? $"{activeCerts.Min(c => c.FromShareNo)} - {activeCerts.Max(c => c.ToShareNo)}"
                                : "-";

                            return new
                            {
                                srNo = idx + 1,
                                id = s.ShareAccountId,
                                accountNo = s.AccountNo,
                                memberCode = s.MemberCode ?? "",
                                legacyMemberNo = s.LegacyMemberNo ?? s.LegacyAccountNumber ?? "",
                                cifNo = s.CifNo ?? "",
                                customerName = FormatName(s.FirstName, s.MiddleName, s.LastName),
                                branchName = s.BranchName ?? "मुख्य शाखा",
                                openingDate = s.OpeningDate.ToString("yyyy-MM-dd"),
                                certificateNo = string.IsNullOrWhiteSpace(certNos) ? "-" : certNos,
                                shareRange,
                                shareCount = s.TotalShareCount,
                                faceValue = faceVal,
                                shareAmount = s.TotalShareAmount,
                                dividendPayable = s.DividendPayableBalance,
                                status = string.IsNullOrWhiteSpace(s.Status) ? "Active" : s.Status
                            };
                        }).ToList();

                        return Ok(new
                        {
                            moduleKey = key,
                            titleMr = "शेअर (भाग भांडवल) आरंभिक शिल्लक अहवाल",
                            titleEn = "Share Capital Opening Balance Report",
                            branchName,
                            effectiveCutoffDate = effectiveCutoffDateStr,
                            isAsOfMode = useAsOfSnapshot,
                            financialYearCode,
                            filterLabel = "",
                            filterOptions = Array.Empty<object>(),
                            totals = new
                            {
                                count = rows.Count,
                                shareCount = rows.Sum(r => r.shareCount),
                                shareAmount = Math.Round(rows.Sum(r => r.shareAmount), 2),
                                dividendPayable = Math.Round(rows.Sum(r => r.dividendPayable), 2)
                            },
                            rows
                        });
                    }

                    case "investment":
                    {
                        var baseQ = _context.InvestmentAccounts.AsNoTracking().Where(i => i.IsLegacyAccount);
                        if (effBranchId.HasValue) baseQ = baseQ.Where(i => i.BranchID == effBranchId.Value);

                        var filterOptions = await baseQ
                            .GroupBy(i => new
                            {
                                Id = i.SchemeID,
                                Name = i.InvestmentScheme != null ? i.InvestmentScheme.SchemeName : "गुंतवणूक योजना"
                            })
                            .Select(g => new { id = g.Key.Id, name = g.Key.Name ?? "गुंतवणूक योजना", count = g.Count() })
                            .OrderBy(x => x.name)
                            .ToListAsync();

                        var q = baseQ;
                        if (schemeId.HasValue && schemeId.Value > 0)
                            q = q.Where(i => i.SchemeID == schemeId.Value);
                        if (hasStatusFilter)
                        {
                            q = statusLower == "active"
                                ? q.Where(i => i.Status == null || i.Status == "" || i.Status.ToLower() == "active")
                                : q.Where(i => i.Status != null && i.Status.ToLower() == statusLower);
                        }

                        var raw = await q
                            .OrderBy(i => i.InvestmentNo)
                            .ThenBy(i => i.InvestmentAccountID)
                            .Select(i => new
                            {
                                i.InvestmentAccountID,
                                i.InvestmentNo,
                                i.OldInvestmentNo,
                                i.DepositReceiptNo,
                                InstitutionName = i.InvestmentInstitution != null ? i.InvestmentInstitution.InstitutionName : "-",
                                SchemeName = i.InvestmentScheme != null ? i.InvestmentScheme.SchemeName : "-",
                                BranchName = i.Branch != null ? i.Branch.BranchName : "मुख्य शाखा",
                                i.InvestmentDate,
                                i.MaturityDate,
                                i.InterestRate,
                                i.PrincipalAmount,
                                i.BookValue,
                                i.AccruedInterestTillMigration,
                                i.ExpectedMaturityAmount,
                                i.Status
                            })
                            .ToListAsync();

                        var filtered = raw.AsEnumerable();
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
                            oldInvestmentNo = i.OldInvestmentNo ?? i.DepositReceiptNo ?? "",
                            institutionName = i.InstitutionName ?? "-",
                            schemeName = i.SchemeName ?? "-",
                            branchName = i.BranchName ?? "मुख्य शाखा",
                            investmentDate = i.InvestmentDate.ToString("yyyy-MM-dd"),
                            maturityDate = i.MaturityDate.ToString("yyyy-MM-dd"),
                            interestRate = i.InterestRate,
                            principalAmount = i.PrincipalAmount,
                            bookValue = i.BookValue > 0 ? i.BookValue : i.PrincipalAmount,
                            accruedInterest = i.AccruedInterestTillMigration,
                            maturityAmount = i.ExpectedMaturityAmount,
                            status = string.IsNullOrWhiteSpace(i.Status) ? "Active" : i.Status
                        }).ToList();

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
                                principalAmount = Math.Round(rows.Sum(r => r.principalAmount), 2),
                                bookValue = Math.Round(rows.Sum(r => r.bookValue), 2),
                                accruedInterest = Math.Round(rows.Sum(r => r.accruedInterest), 2),
                                maturityAmount = Math.Round(rows.Sum(r => r.maturityAmount), 2)
                            },
                            rows
                        });
                    }

                    case "deadstock":
                    {
                        var baseQ = _context.Assets.AsNoTracking()
                            .Where(a => a.IsOpeningBalance || a.AccumulatedDepreciation > 0);
                        if (effBranchId.HasValue) baseQ = baseQ.Where(a => a.BranchID == effBranchId.Value);

                        var filterOptions = await baseQ
                            .GroupBy(a => new
                            {
                                Id = a.CategoryID,
                                Name = a.Category != null ? a.Category.CategoryName : "वर्गवारी"
                            })
                            .Select(g => new { id = g.Key.Id, name = g.Key.Name ?? "वर्गवारी", count = g.Count() })
                            .OrderBy(x => x.name)
                            .ToListAsync();

                        var q = baseQ;
                        if (schemeId.HasValue && schemeId.Value > 0)
                            q = q.Where(a => a.CategoryID == schemeId.Value);
                        if (hasStatusFilter)
                        {
                            q = statusLower == "active"
                                ? q.Where(a => a.Status == null || a.Status == "" || a.Status.ToLower() == "active")
                                : q.Where(a => a.Status != null && a.Status.ToLower() == statusLower);
                        }

                        var raw = await q
                            .OrderBy(a => a.AssetCode)
                            .ThenBy(a => a.AssetID)
                            .Select(a => new
                            {
                                a.AssetID,
                                a.AssetCode,
                                a.AssetName,
                                CategoryName = a.Category != null ? a.Category.CategoryName : "-",
                                BranchName = a.Branch != null ? a.Branch.BranchName : "मुख्य शाखा",
                                a.PurchaseDate,
                                a.OriginalCost,
                                a.AccumulatedDepreciation,
                                a.CurrentBookValue,
                                a.Location,
                                a.Custodian,
                                a.Status
                            })
                            .ToListAsync();

                        var filtered = raw.AsEnumerable();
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
                            branchName = a.BranchName ?? "मुख्य शाखा",
                            purchaseDate = a.PurchaseDate.ToString("yyyy-MM-dd"),
                            originalCost = a.OriginalCost,
                            accumulatedDepreciation = a.AccumulatedDepreciation,
                            currentBookValue = a.CurrentBookValue,
                            location = a.Location ?? "-",
                            custodian = a.Custodian ?? "-",
                            status = string.IsNullOrWhiteSpace(a.Status) ? "Active" : a.Status
                        }).ToList();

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
                                originalCost = Math.Round(rows.Sum(r => r.originalCost), 2),
                                accumulatedDepreciation = Math.Round(rows.Sum(r => r.accumulatedDepreciation), 2),
                                currentBookValue = Math.Round(rows.Sum(r => r.currentBookValue), 2)
                            },
                            rows
                        });
                    }

                    case "cash":
                    case "bank":
                    case "branch-ledger":
                    {
                        int fyId = targetFy?.FinancialYearID ?? 0;

                        var q = _context.BranchLedgerOpeningBalances.AsNoTracking()
                            .Where(b => b.OpeningBalance > 0);
                        if (effBranchId.HasValue) q = q.Where(b => b.BranchID == effBranchId.Value);
                        if (fyId > 0) q = q.Where(b => b.FinancialYearID == fyId);

                        var allObs = await q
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

                        var scoped = allObs.AsEnumerable();
                        if (key == "cash") scoped = scoped.Where(b => IsCashLedger(b.AccountType, b.GroupName));
                        else if (key == "bank") scoped = scoped.Where(b => IsBankLedger(b.AccountType, b.GroupName));

                        var scopedList = scoped
                            .OrderBy(b => b.GroupName ?? "")
                            .ThenBy(b => b.LedgerName ?? "")
                            .ThenBy(b => b.BranchName ?? "")
                            .ToList();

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
                            return new
                            {
                                srNo = idx + 1,
                                id = b.BranchLedgerOpeningBalanceID,
                                ledgerId = b.LedgerID,
                                ledgerName = b.LedgerName ?? $"Ledger #{b.LedgerID}",
                                groupName = b.GroupName ?? "-",
                                nature = b.NatureOfGroup ?? "-",
                                accountType = b.AccountType ?? "-",
                                branchName = b.BranchName ?? "मुख्य शाखा",
                                yearCode = b.YearCode ?? "-",
                                balanceType = b.OpeningBalanceType,
                                debitAmount = isDr ? b.OpeningBalance : 0m,
                                creditAmount = !isDr ? b.OpeningBalance : 0m,
                                remarks = b.Remarks ?? ""
                            };
                        }).ToList();

                        decimal sumDr = Math.Round(rows.Sum(r => r.debitAmount), 2);
                        decimal sumCr = Math.Round(rows.Sum(r => r.creditAmount), 2);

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
                                totalDebit = sumDr,
                                totalCredit = sumCr,
                                difference = Math.Round(sumDr - sumCr, 2)
                            },
                            rows
                        });
                    }

                    case "customer":
                    {
                        var baseQ = _context.CustomerOpeningBalances.AsNoTracking().Where(c => c.Amount > 0);
                        if (effBranchId.HasValue)
                            baseQ = baseQ.Where(c => c.Customer != null && c.Customer.BranchID == effBranchId.Value);

                        var filterOptions = await baseQ
                            .GroupBy(c => new
                            {
                                Id = c.LedgerID,
                                Name = c.Ledger != null ? c.Ledger.LedgerName : null
                            })
                            .Select(g => new { id = g.Key.Id, name = g.Key.Name ?? $"Ledger #{g.Key.Id}", count = g.Count() })
                            .OrderBy(x => x.name)
                            .ToListAsync();

                        var q = baseQ;
                        if (schemeId.HasValue && schemeId.Value > 0)
                            q = q.Where(c => c.LedgerID == schemeId.Value);
                        if (ledgerId.HasValue && ledgerId.Value > 0)
                            q = q.Where(c => c.LedgerID == ledgerId.Value);

                        var raw = await q
                            .OrderBy(c => c.Ledger != null ? c.Ledger.LedgerName : "")
                            .ThenBy(c => c.Customer != null ? c.Customer.CIFNo : "")
                            .Select(c => new
                            {
                                c.CustomerOpeningBalanceID,
                                c.LedgerID,
                                CifNo = c.Customer != null ? c.Customer.CIFNo : "",
                                LegacyCustomerNo = c.Customer != null ? c.Customer.LegacyCustomerNo : "",
                                FirstName = c.Customer != null ? c.Customer.FirstName : "",
                                MiddleName = c.Customer != null ? c.Customer.MiddleName : "",
                                LastName = c.Customer != null ? c.Customer.LastName : "",
                                BranchName = c.Customer != null && c.Customer.Branch != null ? c.Customer.Branch.BranchName : "मुख्य शाखा",
                                LedgerName = c.Ledger != null ? c.Ledger.LedgerName : null,
                                c.SourceModule,
                                c.BalanceType,
                                c.Amount,
                                c.CreatedOn
                            })
                            .ToListAsync();

                        var filtered = raw.AsEnumerable();
                        if (!string.IsNullOrEmpty(searchNorm))
                        {
                            filtered = filtered.Where(c =>
                                (c.CifNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (c.LegacyCustomerNo ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                FormatName(c.FirstName, c.MiddleName, c.LastName).ToLowerInvariant().Contains(searchNorm) ||
                                (c.LedgerName ?? "").ToLowerInvariant().Contains(searchNorm) ||
                                (c.SourceModule ?? "").ToLowerInvariant().Contains(searchNorm));
                        }

                        var rows = filtered.Select((c, idx) =>
                        {
                            bool isDr = string.Equals(c.BalanceType, "Dr", StringComparison.OrdinalIgnoreCase);
                            return new
                            {
                                srNo = idx + 1,
                                id = c.CustomerOpeningBalanceID,
                                cifNo = c.CifNo ?? "",
                                legacyCustomerNo = c.LegacyCustomerNo ?? "",
                                customerName = FormatName(c.FirstName, c.MiddleName, c.LastName),
                                branchName = c.BranchName ?? "मुख्य शाखा",
                                ledgerName = c.LedgerName ?? $"Ledger #{c.LedgerID}",
                                sourceModule = c.SourceModule ?? "CustomerOpeningBalance",
                                balanceType = c.BalanceType,
                                debitAmount = isDr ? c.Amount : 0m,
                                creditAmount = !isDr ? c.Amount : 0m,
                                createdOn = c.CreatedOn.ToString("yyyy-MM-dd")
                            };
                        }).ToList();

                        decimal sumDr = Math.Round(rows.Sum(r => r.debitAmount), 2);
                        decimal sumCr = Math.Round(rows.Sum(r => r.creditAmount), 2);

                        return Ok(new
                        {
                            moduleKey = key,
                            titleMr = "खातेदारनिहाय आरंभिक शिल्लक अहवाल",
                            titleEn = "Customer-wise Opening Balance Report",
                            branchName,
                            effectiveCutoffDate = effectiveCutoffDateStr,
                            isAsOfMode = useAsOfSnapshot,
                            financialYearCode,
                            filterLabel = "जी.एल. लेजर",
                            filterOptions,
                            totals = new
                            {
                                count = rows.Count,
                                totalDebit = sumDr,
                                totalCredit = sumCr,
                                netBalance = Math.Round(Math.Abs(sumCr - sumDr), 2),
                                netBalanceType = sumCr >= sumDr ? "Cr" : "Dr"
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
