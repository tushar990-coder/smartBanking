using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace Bhisi.Api.Helpers
{
    public sealed class InvestmentOpeningSnapshotRow
    {
        public int InvestmentAccountID { get; set; }
        public int BranchID { get; set; }
        public string BranchName { get; set; } = "मुख्य शाखा";
        public int SchemeID { get; set; }
        public string SchemeName { get; set; } = "-";
        public string InstitutionName { get; set; } = "-";
        public string InvestmentNo { get; set; } = string.Empty;
        public string OldInvestmentNo { get; set; } = string.Empty;
        public string DepositReceiptNo { get; set; } = string.Empty;
        public DateTime InvestmentDate { get; set; }
        public DateTime MaturityDate { get; set; }
        public decimal InterestRate { get; set; }
        public decimal PrincipalAmount { get; set; }
        public decimal BookValue { get; set; }
        public decimal AccruedInterest { get; set; }
        public decimal MaturityAmount { get; set; }
        public string StatusAsOf { get; set; } = "Active";
        public string CurrentStatus { get; set; } = "Active";
    }

    /// <summary>
    /// Single-Source-of-Truth (SSOT) query and GL ledger resolution helper for Investment Opening Balances.
    /// Aligns 100% with InvestmentAccountsController.SyncInvestmentOpeningBalancesAsync by reconciling
    /// PrincipalAmount against InvestmentAssetLedgerID and AccruedInterestTillMigration against InterestReceivableLedgerID.
    /// </summary>
    public static class InvestmentOpeningQueryHelper
    {
        public static async Task<List<int>> ResolveInvestmentAssetLedgerIdsAsync(AppDbContext context)
        {
            var schemes = await context.InvestmentSchemes
                .AsNoTracking()
                .Select(s => new { s.SchemeID, s.InvestmentAssetLedgerID })
                .ToListAsync();

            var ledgerIds = schemes
                .Where(s => s.InvestmentAssetLedgerID.HasValue && s.InvestmentAssetLedgerID.Value > 0)
                .Select(s => s.InvestmentAssetLedgerID!.Value)
                .Distinct()
                .ToList();

            bool hasUnmapped = schemes.Count == 0 ||
                schemes.Any(s => !s.InvestmentAssetLedgerID.HasValue || s.InvestmentAssetLedgerID.Value <= 0);

            if (hasUnmapped || ledgerIds.Count == 0)
            {
                var allGroups = await context.AccountGroups.AsNoTracking().ToListAsync();
                var groupMap = allGroups.ToDictionary(g => g.GroupID, g => g.GroupName ?? string.Empty);

                var candidateLedgers = await context.Ledgers
                    .AsNoTracking()
                    .Select(l => new { l.LedgerID, l.LedgerName, l.GroupID, l.AccountType })
                    .ToListAsync();

                foreach (var l in candidateLedgers)
                {
                    if (ledgerIds.Contains(l.LedgerID)) continue;
                    string rootNature = BranchLedgerBalanceHelper.ResolveGroupRootNature(l.GroupID, allGroups);
                    if (!string.Equals(rootNature, "Assets", StringComparison.OrdinalIgnoreCase))
                        continue;

                    string lname = (l.LedgerName ?? string.Empty).Trim();
                    string gname = groupMap.GetValueOrDefault(l.GroupID, string.Empty).Trim();

                    bool isExcluded =
                        lname.Contains("व्याज") ||
                        lname.Contains("येणे") ||
                        lname.Contains("देणे") ||
                        lname.Contains("लाभांश") ||
                        lname.Contains("Interest", StringComparison.OrdinalIgnoreCase) ||
                        lname.Contains("Receivable", StringComparison.OrdinalIgnoreCase);
                    if (isExcluded) continue;

                    bool isInv =
                        string.Equals(l.AccountType, "Investment", StringComparison.OrdinalIgnoreCase) ||
                        gname.Contains("गुंतवणूक") ||
                        gname.Contains("Investment", StringComparison.OrdinalIgnoreCase) ||
                        lname.Contains("गुंतवणूक");

                    if (isInv)
                    {
                        ledgerIds.Add(l.LedgerID);
                    }
                }
            }

            return ledgerIds;
        }

        public static async Task<List<int>> ResolveInvestmentReceivableLedgerIdsAsync(AppDbContext context)
        {
            return await context.InvestmentSchemes
                .AsNoTracking()
                .Where(s => s.InterestReceivableLedgerID.HasValue && s.InterestReceivableLedgerID.Value > 0)
                .Select(s => s.InterestReceivableLedgerID!.Value)
                .Distinct()
                .ToListAsync();
        }

        public static async Task<List<InvestmentOpeningSnapshotRow>> GetSnapshotsAsync(
            AppDbContext context,
            int? branchId,
            DateTime effectiveCutoffDate,
            DateTime initialCutoffDate,
            bool useAsOfSnapshot)
        {
            DateTime cutoffDay = effectiveCutoffDate.Date;
            DateTime initCutoffDay = initialCutoffDate.Date;

            var q = context.InvestmentAccounts
                .AsNoTracking()
                .Where(i => i.Status != "Cancelled" && i.Status != "Deleted");

            if (branchId.HasValue && branchId.Value > 0)
                q = q.Where(i => i.BranchID == branchId.Value);

            if (!useAsOfSnapshot)
            {
                q = q.Where(i => i.IsLegacyAccount);
            }
            else
            {
                q = q.Where(i => i.IsLegacyAccount || i.InvestmentDate.Date <= cutoffDay);
            }

            var raw = await q
                .OrderBy(i => i.InvestmentNo)
                .ThenBy(i => i.InvestmentAccountID)
                .Select(i => new
                {
                    i.InvestmentAccountID,
                    i.BranchID,
                    BranchName = i.Branch != null ? i.Branch.BranchName : "मुख्य शाखा",
                    i.SchemeID,
                    SchemeName = i.InvestmentScheme != null ? i.InvestmentScheme.SchemeName : "गुंतवणूक योजना",
                    InstitutionName = i.InvestmentInstitution != null ? i.InvestmentInstitution.InstitutionName : "-",
                    i.InvestmentNo,
                    i.OldInvestmentNo,
                    i.DepositReceiptNo,
                    i.InvestmentDate,
                    i.MaturityDate,
                    i.InterestRate,
                    i.PrincipalAmount,
                    i.BookValue,
                    i.AccruedInterestTillMigration,
                    i.ExpectedMaturityAmount,
                    i.IsLegacyAccount,
                    i.Status,
                    i.ModifiedDate
                })
                .ToListAsync();

            var results = new List<InvestmentOpeningSnapshotRow>(raw.Count);
            DateTime checkCutoff = useAsOfSnapshot ? cutoffDay : initCutoffDay;

            foreach (var i in raw)
            {
                string currStatus = string.IsNullOrWhiteSpace(i.Status) ? "Active" : i.Status.Trim();
                bool isLive = string.Equals(currStatus, "Active", StringComparison.OrdinalIgnoreCase) ||
                              string.Equals(currStatus, "Matured", StringComparison.OrdinalIgnoreCase);

                if (useAsOfSnapshot && !isLive)
                {
                    if (!i.ModifiedDate.HasValue || i.ModifiedDate.Value.Date <= cutoffDay)
                        continue;
                }

                string statusAsOf = currStatus;
                if (!isLive && (!i.ModifiedDate.HasValue || i.ModifiedDate.Value.Date > checkCutoff))
                {
                    statusAsOf = i.MaturityDate.Date <= checkCutoff ? "Matured" : "Active";
                }

                decimal prin = Math.Round(i.PrincipalAmount, 2, MidpointRounding.AwayFromZero);
                decimal book = Math.Round(i.BookValue > 0m ? i.BookValue : i.PrincipalAmount, 2, MidpointRounding.AwayFromZero);
                decimal accrued = Math.Round(i.AccruedInterestTillMigration, 2, MidpointRounding.AwayFromZero);

                results.Add(new InvestmentOpeningSnapshotRow
                {
                    InvestmentAccountID = i.InvestmentAccountID,
                    BranchID = i.BranchID,
                    BranchName = i.BranchName ?? "मुख्य शाखा",
                    SchemeID = i.SchemeID,
                    SchemeName = i.SchemeName ?? "गुंतवणूक योजना",
                    InstitutionName = i.InstitutionName ?? "-",
                    InvestmentNo = i.InvestmentNo ?? string.Empty,
                    OldInvestmentNo = i.OldInvestmentNo ?? i.DepositReceiptNo ?? string.Empty,
                    DepositReceiptNo = i.DepositReceiptNo ?? string.Empty,
                    InvestmentDate = i.InvestmentDate.Date,
                    MaturityDate = i.MaturityDate.Date,
                    InterestRate = i.InterestRate,
                    PrincipalAmount = prin,
                    BookValue = book,
                    AccruedInterest = accrued,
                    MaturityAmount = Math.Round(i.ExpectedMaturityAmount, 2, MidpointRounding.AwayFromZero),
                    StatusAsOf = statusAsOf,
                    CurrentStatus = currStatus
                });
            }

            return results;
        }
    }
}
