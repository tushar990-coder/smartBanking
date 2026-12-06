using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace Bhisi.Api.Helpers
{
    public sealed class CustomerOpeningSnapshotRow
    {
        public int CustomerOpeningBalanceID { get; set; }
        public int CustomerID { get; set; }
        public int BranchID { get; set; }
        public string BranchName { get; set; } = "मुख्य शाखा";
        public int LedgerID { get; set; }
        public string LedgerName { get; set; } = string.Empty;
        public int GroupID { get; set; }
        public string GroupName { get; set; } = string.Empty;
        public string RootNature { get; set; } = "Liabilities";
        public string CifNo { get; set; } = string.Empty;
        public string LegacyCustomerNo { get; set; } = string.Empty;
        public string CustomerName { get; set; } = string.Empty;
        public string SourceModule { get; set; } = "CustomerOpeningBalance";
        public bool IsStandaloneSource { get; set; }
        public string BalanceType { get; set; } = "Cr";
        public decimal Amount { get; set; }
        public decimal DebitAmount { get; set; }
        public decimal CreditAmount { get; set; }
        public DateTime CreatedOn { get; set; }
    }

    public sealed class CustomerLedgerReconciliationRow
    {
        public int LedgerID { get; set; }
        public string LedgerName { get; set; } = string.Empty;
        public string GroupName { get; set; } = string.Empty;
        public string RootNature { get; set; } = "Liabilities";
        public int AccountCount { get; set; }
        public decimal TotalDebit { get; set; }
        public decimal TotalCredit { get; set; }
        public decimal SubLedgerNetAmount { get; set; }
        public string SubLedgerNetType { get; set; } = "Cr";
        public decimal OtherSyncedNetCr { get; set; }
        public bool IsSharedWithModule { get; set; }
        public decimal GlOpeningAmount { get; set; }
        public string GlOpeningType { get; set; } = "Cr";
        public decimal DifferenceSigned { get; set; }
        public bool IsMatched { get; set; }
    }

    public sealed class CustomerOpeningSummaryResult
    {
        public List<CustomerOpeningSnapshotRow> Rows { get; set; } = new();
        public List<CustomerLedgerReconciliationRow> LedgerBreakdown { get; set; } = new();
        public int StandaloneCount { get; set; }
        public int AutoSyncedCount { get; set; }
        public decimal TotalDebit { get; set; }
        public decimal TotalCredit { get; set; }
        public string PrimarySide { get; set; } = "Cr";
        public decimal PrimarySubLedgerTotal { get; set; }
        public decimal PrimaryGlTotal { get; set; }
        public decimal PrimaryCompareTarget { get; set; }
        public decimal SecondarySubLedgerTotal { get; set; }
        public decimal? SecondaryGlTotal { get; set; }
        public string SecondaryLabel { get; set; } = "-";
        public int UnmatchedLedgerCount { get; set; }
        public decimal TotalAbsoluteLedgerDiscrepancy { get; set; }
    }

    /// <summary>
    /// Single-Source-of-Truth (SSOT) helper for Module 14: Customer-wise Opening Balance (customer).
    /// Separates standalone customer opening records (SourceModule == 'CustomerOpeningBalance') from
    /// auto-mirrored Saving/FD/RD/Pigmy/Loan rows, prevents gross Dr+Cr addition, and reconciles
    /// each linked GL ledger individually against 31/03 BranchLedgerOpeningBalances.
    /// </summary>
    public static class CustomerOpeningQueryHelper
    {
        private static readonly HashSet<string> AutoSyncedSourceModules = new(StringComparer.OrdinalIgnoreCase)
        {
            "Saving",
            "Savings",
            "FD",
            "FixedDeposit",
            "RD",
            "RecurringDeposit",
            "Pigmy",
            "Loan",
            "Loans",
            "Share",
            "Shares",
            "Investment",
            "Deadstock"
        };

        public static bool IsAutoModuleSource(string? sourceModule)
        {
            if (string.IsNullOrWhiteSpace(sourceModule))
                return false;
            return AutoSyncedSourceModules.Contains(sourceModule.Trim());
        }

        private static string FormatFullName(string? first, string? middle, string? last)
        {
            return string.Join(" ", new[] { first, middle, last }
                .Where(s => !string.IsNullOrWhiteSpace(s))).Trim();
        }

        public static async Task<CustomerOpeningSummaryResult> GetReconciledSnapshotAsync(
            AppDbContext context,
            int? branchId,
            int? initialFinancialYearId,
            bool includeAutoSyncedModules = false,
            int? filterLedgerId = null)
        {
            var allGroups = await context.AccountGroups.AsNoTracking().ToListAsync();
            var groupById = allGroups.ToDictionary(g => g.GroupID, g => g);

            var branchNameMap = await context.Branches.AsNoTracking()
                .ToDictionaryAsync(b => b.BranchID, b => b.BranchName ?? "मुख्य शाखा");

            var baseQ = context.CustomerOpeningBalances
                .AsNoTracking()
                .Where(c => c.Amount > 0);

            if (branchId.HasValue && branchId.Value > 0)
            {
                int targetBranch = branchId.Value;
                baseQ = baseQ.Where(c =>
                    (c.BranchID.HasValue && c.BranchID.Value > 0
                        ? c.BranchID.Value
                        : (c.Customer != null && c.Customer.BranchID > 0 ? c.Customer.BranchID : 1)) == targetBranch);
            }

            var allBranchScopedRaw = await baseQ
                .OrderBy(c => c.Ledger != null ? c.Ledger.LedgerName : "")
                .ThenBy(c => c.Customer != null ? c.Customer.CIFNo : "")
                .ThenBy(c => c.CustomerOpeningBalanceID)
                .Select(c => new
                {
                    c.CustomerOpeningBalanceID,
                    c.CustomerID,
                    c.LedgerID,
                    EffBranchId = c.BranchID.HasValue && c.BranchID.Value > 0
                        ? c.BranchID.Value
                        : (c.Customer != null && c.Customer.BranchID > 0 ? c.Customer.BranchID : 1),
                    CifNo = c.Customer != null ? c.Customer.CIFNo : "",
                    LegacyCustomerNo = c.Customer != null ? c.Customer.LegacyCustomerNo : "",
                    FirstName = c.Customer != null ? c.Customer.FirstName : "",
                    MiddleName = c.Customer != null ? c.Customer.MiddleName : "",
                    LastName = c.Customer != null ? c.Customer.LastName : "",
                    CustBranchName = c.Customer != null && c.Customer.Branch != null ? c.Customer.Branch.BranchName : null,
                    LedgerName = c.Ledger != null ? c.Ledger.LedgerName : null,
                    GroupID = c.Ledger != null ? c.Ledger.GroupID : 0,
                    c.SourceModule,
                    c.BalanceType,
                    c.Amount,
                    c.CreatedOn
                })
                .ToListAsync();

            var allMappedRows = new List<CustomerOpeningSnapshotRow>(allBranchScopedRaw.Count);
            int standaloneCount = 0;
            int autoSyncedCount = 0;

            foreach (var c in allBranchScopedRaw)
            {
                bool isAuto = IsAutoModuleSource(c.SourceModule);
                if (isAuto) autoSyncedCount++;
                else standaloneCount++;

                bool isDr = string.Equals(c.BalanceType, "Dr", StringComparison.OrdinalIgnoreCase);
                string rootNat = BranchLedgerBalanceHelper.ResolveGroupRootNature(c.GroupID, allGroups);
                groupById.TryGetValue(c.GroupID, out var grp);
                string brName = branchNameMap.TryGetValue(c.EffBranchId, out var bn)
                    ? bn
                    : (c.CustBranchName ?? "मुख्य शाखा");

                allMappedRows.Add(new CustomerOpeningSnapshotRow
                {
                    CustomerOpeningBalanceID = c.CustomerOpeningBalanceID,
                    CustomerID = c.CustomerID,
                    BranchID = c.EffBranchId,
                    BranchName = brName,
                    LedgerID = c.LedgerID,
                    LedgerName = !string.IsNullOrWhiteSpace(c.LedgerName) ? c.LedgerName! : $"Ledger #{c.LedgerID}",
                    GroupID = c.GroupID,
                    GroupName = grp?.GroupName ?? "-",
                    RootNature = string.IsNullOrWhiteSpace(rootNat) ? "Liabilities" : rootNat,
                    CifNo = c.CifNo ?? string.Empty,
                    LegacyCustomerNo = c.LegacyCustomerNo ?? string.Empty,
                    CustomerName = FormatFullName(c.FirstName, c.MiddleName, c.LastName),
                    SourceModule = string.IsNullOrWhiteSpace(c.SourceModule) ? "CustomerOpeningBalance" : c.SourceModule!.Trim(),
                    IsStandaloneSource = !isAuto,
                    BalanceType = isDr ? "Dr" : "Cr",
                    Amount = Math.Round(c.Amount, 2, MidpointRounding.AwayFromZero),
                    DebitAmount = isDr ? Math.Round(c.Amount, 2, MidpointRounding.AwayFromZero) : 0m,
                    CreditAmount = !isDr ? Math.Round(c.Amount, 2, MidpointRounding.AwayFromZero) : 0m,
                    CreatedOn = c.CreatedOn
                });
            }

            // Track auto-synced net Cr per LedgerID so shared legacy ledgers (e.g. SmartBanking_Testing Ledger 48) don't report false GL diffs
            var autoSyncedNetCrByLedger = allMappedRows
                .Where(r => !r.IsStandaloneSource)
                .GroupBy(r => r.LedgerID)
                .ToDictionary(
                    g => g.Key,
                    g => Math.Round(g.Sum(x => x.CreditAmount - x.DebitAmount), 2, MidpointRounding.AwayFromZero));

            var scopedRows = includeAutoSyncedModules
                ? allMappedRows
                : allMappedRows.Where(r => r.IsStandaloneSource).ToList();

            if (filterLedgerId.HasValue && filterLedgerId.Value > 0)
            {
                scopedRows = scopedRows.Where(r => r.LedgerID == filterLedgerId.Value).ToList();
            }

            var targetLedgerIds = scopedRows.Select(r => r.LedgerID).Distinct().ToList();
            if (filterLedgerId.HasValue && filterLedgerId.Value > 0 && !targetLedgerIds.Contains(filterLedgerId.Value))
            {
                targetLedgerIds.Add(filterLedgerId.Value);
            }

            int effFyId = initialFinancialYearId ?? 0;
            if (effFyId <= 0)
            {
                effFyId = await BranchLedgerBalanceHelper.GetInitialFinancialYearIdAsync(context);
            }

            var glQuery = context.BranchLedgerOpeningBalances
                .AsNoTracking()
                .Where(b => targetLedgerIds.Contains(b.LedgerID) && b.OpeningBalance > 0);
            if (branchId.HasValue && branchId.Value > 0)
                glQuery = glQuery.Where(b => b.BranchID == branchId.Value);
            if (effFyId > 0)
                glQuery = glQuery.Where(b => b.FinancialYearID == effFyId);

            var glRows = await glQuery
                .Select(b => new { b.LedgerID, b.OpeningBalance, b.OpeningBalanceType })
                .ToListAsync();

            var glNetCrByLedger = glRows
                .GroupBy(b => b.LedgerID)
                .ToDictionary(
                    g => g.Key,
                    g => Math.Round(
                        g.Sum(x => string.Equals(x.OpeningBalanceType, "Cr", StringComparison.OrdinalIgnoreCase)
                            ? x.OpeningBalance
                            : -x.OpeningBalance),
                        2, MidpointRounding.AwayFromZero));

            var breakdowns = new List<CustomerLedgerReconciliationRow>();
            foreach (var grp in scopedRows.GroupBy(r => r.LedgerID).OrderBy(g => g.First().LedgerName))
            {
                var sample = grp.First();
                decimal totDr = Math.Round(grp.Sum(x => x.DebitAmount), 2, MidpointRounding.AwayFromZero);
                decimal totCr = Math.Round(grp.Sum(x => x.CreditAmount), 2, MidpointRounding.AwayFromZero);
                decimal subNetCr = Math.Round(totCr - totDr, 2, MidpointRounding.AwayFromZero);

                decimal otherSyncedCr = !includeAutoSyncedModules
                    ? autoSyncedNetCrByLedger.GetValueOrDefault(grp.Key, 0m)
                    : 0m;
                bool isShared = Math.Abs(otherSyncedCr) > 0.005m;

                decimal glNetCr = glNetCrByLedger.GetValueOrDefault(grp.Key, 0m);
                bool isAssetsLedger = string.Equals(sample.RootNature, "Assets", StringComparison.OrdinalIgnoreCase);

                // Sign convention matches the ledger's natural side:
                // - Liabilities (Deposit/Payable): compare (SubCr - SubDr [+ OtherSyncedCr]) - GlNetCr
                // - Assets (Advance/Receivable): compare (SubDr - SubCr [- OtherSyncedCr]) - GlNetDr
                decimal diffSigned = isAssetsLedger
                    ? Math.Round((-subNetCr - otherSyncedCr) - (-glNetCr), 2, MidpointRounding.AwayFromZero)
                    : Math.Round((subNetCr + otherSyncedCr) - glNetCr, 2, MidpointRounding.AwayFromZero);

                breakdowns.Add(new CustomerLedgerReconciliationRow
                {
                    LedgerID = grp.Key,
                    LedgerName = sample.LedgerName,
                    GroupName = sample.GroupName,
                    RootNature = sample.RootNature,
                    AccountCount = grp.Count(),
                    TotalDebit = totDr,
                    TotalCredit = totCr,
                    SubLedgerNetAmount = Math.Abs(subNetCr),
                    SubLedgerNetType = subNetCr >= 0m ? "Cr" : "Dr",
                    OtherSyncedNetCr = otherSyncedCr,
                    IsSharedWithModule = isShared,
                    GlOpeningAmount = Math.Abs(glNetCr),
                    GlOpeningType = glNetCr >= 0m ? "Cr" : "Dr",
                    DifferenceSigned = diffSigned,
                    IsMatched = Math.Abs(diffSigned) <= 0.50m
                });
            }

            // Partition into Liability (Cr) bucket vs Asset (Dr) bucket so Dr & Cr are NEVER added together!
            var crBucket = breakdowns
                .Where(b => !string.Equals(b.RootNature, "Assets", StringComparison.OrdinalIgnoreCase))
                .ToList();
            var drBucket = breakdowns
                .Where(b => string.Equals(b.RootNature, "Assets", StringComparison.OrdinalIgnoreCase))
                .ToList();

            decimal crSubNet = Math.Round(
                crBucket.Sum(b => (b.TotalCredit - b.TotalDebit)),
                2, MidpointRounding.AwayFromZero);
            decimal crGlEffective = Math.Round(
                crBucket.Sum(b =>
                {
                    decimal glSignedCr = b.GlOpeningType == "Cr" ? b.GlOpeningAmount : -b.GlOpeningAmount;
                    return glSignedCr - b.OtherSyncedNetCr;
                }),
                2, MidpointRounding.AwayFromZero);

            decimal drSubNet = Math.Round(
                drBucket.Sum(b => (b.TotalDebit - b.TotalCredit)),
                2, MidpointRounding.AwayFromZero);
            decimal drGlEffective = Math.Round(
                drBucket.Sum(b =>
                {
                    decimal glSignedDr = b.GlOpeningType == "Dr" ? b.GlOpeningAmount : -b.GlOpeningAmount;
                    return glSignedDr + b.OtherSyncedNetCr;
                }),
                2, MidpointRounding.AwayFromZero);

            int unmatchedCount = breakdowns.Count(b => !b.IsMatched);
            decimal totalAbsDiscrepancy = Math.Round(breakdowns.Where(b => !b.IsMatched).Sum(b => Math.Abs(b.DifferenceSigned)), 2, MidpointRounding.AwayFromZero);

            string primarySide;
            decimal primarySub;
            decimal primaryGl;
            decimal primaryCompareTarget;
            decimal secondarySub = 0m;
            decimal? secondaryGl = null;
            string secondaryLabel = "-";

            if (crBucket.Count > 0)
            {
                primarySide = crSubNet < -0.005m && crGlEffective < -0.005m ? "Dr" : "Cr";
                primarySub = Math.Abs(crSubNet);
                primaryGl = Math.Abs(crGlEffective);
                // Preserve exact signed discrepancy even if two ledgers in crBucket have opposite signs or cancelled errors!
                decimal crSignedDiff = Math.Round(crSubNet - crGlEffective, 2, MidpointRounding.AwayFromZero);
                if (Math.Abs(crSignedDiff) <= 0.50m && crBucket.Any(b => !b.IsMatched))
                {
                    decimal worstDiff = crBucket.Where(b => !b.IsMatched).OrderByDescending(b => Math.Abs(b.DifferenceSigned)).First().DifferenceSigned;
                    primaryCompareTarget = primaryGl + worstDiff;
                }
                else
                {
                    primaryCompareTarget = primaryGl + crSignedDiff;
                }

                if (drBucket.Count > 0)
                {
                    secondarySub = Math.Abs(drSubNet);
                    decimal drSignedDiff = Math.Round(drSubNet - drGlEffective, 2, MidpointRounding.AwayFromZero);
                    if (Math.Abs(drSignedDiff) <= 0.50m && drBucket.Any(b => !b.IsMatched))
                    {
                        decimal worstDr = drBucket.Where(b => !b.IsMatched).OrderByDescending(b => Math.Abs(b.DifferenceSigned)).First().DifferenceSigned;
                        secondaryGl = secondarySub - worstDr;
                    }
                    else
                    {
                        secondaryGl = secondarySub - drSignedDiff;
                    }
                    secondaryLabel = $"येणे / ॲडव्हान्स बाकी Dr (GL: ₹{Math.Abs(drGlEffective):N2})";
                }
            }
            else if (drBucket.Count > 0)
            {
                primarySide = "Dr";
                primarySub = Math.Abs(drSubNet);
                primaryGl = Math.Abs(drGlEffective);
                decimal drSignedDiff = Math.Round(drSubNet - drGlEffective, 2, MidpointRounding.AwayFromZero);
                if (Math.Abs(drSignedDiff) <= 0.50m && drBucket.Any(b => !b.IsMatched))
                {
                    decimal worstDr = drBucket.Where(b => !b.IsMatched).OrderByDescending(b => Math.Abs(b.DifferenceSigned)).First().DifferenceSigned;
                    primaryCompareTarget = primaryGl + worstDr;
                }
                else
                {
                    primaryCompareTarget = primaryGl + drSignedDiff;
                }
            }
            else
            {
                primarySide = "Cr";
                primarySub = 0m;
                primaryGl = 0m;
                primaryCompareTarget = 0m;
            }

            return new CustomerOpeningSummaryResult
            {
                Rows = scopedRows,
                LedgerBreakdown = breakdowns,
                StandaloneCount = standaloneCount,
                AutoSyncedCount = autoSyncedCount,
                TotalDebit = Math.Round(scopedRows.Sum(r => r.DebitAmount), 2, MidpointRounding.AwayFromZero),
                TotalCredit = Math.Round(scopedRows.Sum(r => r.CreditAmount), 2, MidpointRounding.AwayFromZero),
                PrimarySide = primarySide,
                PrimarySubLedgerTotal = primarySub,
                PrimaryGlTotal = primaryGl,
                PrimaryCompareTarget = primaryCompareTarget,
                SecondarySubLedgerTotal = secondarySub,
                SecondaryGlTotal = secondaryGl,
                SecondaryLabel = secondaryLabel,
                UnmatchedLedgerCount = unmatchedCount,
                TotalAbsoluteLedgerDiscrepancy = totalAbsDiscrepancy
            };
        }
    }
}
