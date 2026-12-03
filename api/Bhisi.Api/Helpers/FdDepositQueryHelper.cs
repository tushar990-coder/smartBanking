using System;
using System.Collections.Generic;
using System.Linq;
using System.Linq.Expressions;
using System.Threading.Tasks;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace Bhisi.Api.Helpers
{
    public sealed record FdSnapshotItem(
        int FdAccountID,
        int BranchID,
        int CustomerID,
        decimal DepositAmount,
        string Status,
        DateTime? ExitDate = null);

    /// <summary>
    /// Shared EF-translatable predicates and historical as-of-date snapshot helpers
    /// for live deposit liabilities (Active and unclosed Matured accounts, excluding
    /// Closed and Renewed cycles so multi-cycle renewals are never double-counted).
    /// </summary>
    public static class FdDepositQueryHelper
    {
        private static readonly string[] ClosureOrRenewalTxTypes =
        {
            "Close",
            "Matured_Close",
            "Premature_Close",
            "PrematureClose",
            "Maturity",
            "Closure",
            "Payout",
            "Renewal"
        };

        public static readonly Expression<Func<FdAccount, bool>> LiveFdPredicate =
            f => f.Status == "Active" || f.Status == "Matured" || string.IsNullOrEmpty(f.Status);

        public static readonly Expression<Func<RdAccount, bool>> LiveRdPredicate =
            r => r.Status == "Active" || r.Status == "Matured" || string.IsNullOrEmpty(r.Status);

        public static readonly Expression<Func<PigmyAccount, bool>> LivePigmyPredicate =
            p => p.Status == "Active" || p.Status == "Matured" || string.IsNullOrEmpty(p.Status);

        public static bool IsLiveDepositStatus(string? status)
        {
            return string.IsNullOrEmpty(status) || status == "Active" || status == "Matured";
        }

        public static async Task<decimal> GetLiveFdTotalAsOfAsync(
            AppDbContext context,
            DateTime asOnDate,
            int? branchId = null)
        {
            DateTime targetDate = asOnDate.Date;

            if (targetDate >= DateTime.Today)
            {
                var query = context.FdAccounts.AsNoTracking().Where(LiveFdPredicate);
                if (branchId.HasValue && branchId.Value > 0)
                {
                    int bId = branchId.Value;
                    query = query.Where(f => f.BranchID == bId);
                }
                return await query.SumAsync(f => (decimal?)f.DepositAmount) ?? 0m;
            }

            var snapshots = await GetLiveFdSnapshotsAsOfAsync(context, targetDate, branchId);
            return snapshots.Sum(s => s.DepositAmount);
        }

        public static async Task<List<FdSnapshotItem>> GetLiveFdSnapshotsAsOfAsync(
            AppDbContext context,
            DateTime asOnDate,
            int? branchId = null,
            bool forceAsOfEvaluation = false,
            bool excludePendingVouchers = false)
        {
            DateTime targetDate = asOnDate.Date;

            if (!forceAsOfEvaluation && !excludePendingVouchers && targetDate >= DateTime.Today)
            {
                var liveQuery = context.FdAccounts.AsNoTracking().Where(LiveFdPredicate);
                if (branchId.HasValue && branchId.Value > 0)
                {
                    int bId = branchId.Value;
                    liveQuery = liveQuery.Where(f => f.BranchID == bId);
                }

                return await liveQuery
                    .Select(f => new FdSnapshotItem(
                        f.FdAccountID,
                        f.BranchID,
                        f.CustomerID,
                        f.DepositAmount,
                        f.Status))
                    .ToListAsync();
            }

            var accQuery = context.FdAccounts.AsNoTracking()
                .Where(f => f.OpeningDate.Date <= targetDate);

            if (branchId.HasValue && branchId.Value > 0)
            {
                int bId = branchId.Value;
                accQuery = accQuery.Where(f => f.BranchID == bId);
            }

            var candidateAccounts = await accQuery
                .OrderBy(f => f.FdAccountID)
                .Select(f => new
                {
                    f.FdAccountID,
                    f.BranchID,
                    f.CustomerID,
                    f.DepositAmount,
                    f.Status,
                    f.IsLegacyAccount,
                    f.ModifiedDate,
                    f.ParentFdAccountID,
                    OpeningDate = f.OpeningDate.Date
                })
                .ToListAsync();

            if (candidateAccounts.Count == 0)
                return new List<FdSnapshotItem>();

            // Map Opening transaction dates for renewal child accounts (and optionally filter out
            // non-legacy FDs whose Opening voucher is still Pending/Unapproved/Draft/Rejected/Cancelled)
            var childCandidateIds = candidateAccounts
                .Where(a => a.ParentFdAccountID.HasValue && a.ParentFdAccountID.Value > 0)
                .Select(a => a.FdAccountID)
                .ToList();

            var nonLegacyCandidateIds = excludePendingVouchers
                ? candidateAccounts.Where(a => !a.IsLegacyAccount).Select(a => a.FdAccountID).ToList()
                : new List<int>();

            var openingLookupIds = childCandidateIds.Union(nonLegacyCandidateIds).Distinct().ToList();
            var childOpeningTxDateMap = new Dictionary<int, DateTime>();
            var pendingOpeningAccIds = new HashSet<int>();

            if (openingLookupIds.Count > 0)
            {
                var openingTxs = await context.FdTransactions.AsNoTracking()
                    .Where(t => openingLookupIds.Contains(t.FdAccountID) && t.TransactionType == "Opening")
                    .Select(t => new { t.FdAccountID, t.VoucherID, TxDate = t.TransactionDate.Date })
                    .ToListAsync();

                if (excludePendingVouchers && nonLegacyCandidateIds.Count > 0)
                {
                    var openVchIds = openingTxs.Where(x => x.VoucherID > 0).Select(x => x.VoucherID).Distinct().ToList();
                    if (openVchIds.Count > 0)
                    {
                        var nonApprovedOpenVchIds = new HashSet<int>(await context.Vouchers.AsNoTracking()
                            .Where(v => openVchIds.Contains(v.VoucherID) &&
                                        (v.Status == "Pending" || v.Status == "Unapproved" || v.Status == "Draft" ||
                                         v.Status == "Rejected" || v.Status == "Cancelled"))
                            .Select(v => v.VoucherID)
                            .ToListAsync());

                        foreach (var grp in openingTxs.Where(x => nonLegacyCandidateIds.Contains(x.FdAccountID)).GroupBy(x => x.FdAccountID))
                        {
                            bool hasApprovedOrNoVch = grp.Any(x => x.VoucherID <= 0 || !nonApprovedOpenVchIds.Contains(x.VoucherID));
                            if (!hasApprovedOrNoVch)
                                pendingOpeningAccIds.Add(grp.Key);
                        }
                    }
                }

                foreach (var grp in openingTxs.Where(x => childCandidateIds.Contains(x.FdAccountID)).GroupBy(t => t.FdAccountID))
                {
                    childOpeningTxDateMap[grp.Key] = grp.Min(x => x.TxDate);
                }
            }

            var nonLiveIds = candidateAccounts
                .Where(a => !IsLiveDepositStatus(a.Status))
                .Select(a => a.FdAccountID)
                .ToList();

            var exitDateMap = new Dictionary<int, DateTime>();
            var pendingOnlyClosureAccIds = new HashSet<int>();
            var revertedAutoRenewalIds = new HashSet<int>();

            if (nonLiveIds.Count > 0)
            {
                var revertedIds = await context.FdAutoRenewalLogs.AsNoTracking()
                    .Where(l => l.IsReverted && l.NewFdAccountID.HasValue && nonLiveIds.Contains(l.NewFdAccountID.Value))
                    .Select(l => l.NewFdAccountID!.Value)
                    .Distinct()
                    .ToListAsync();

                revertedAutoRenewalIds = new HashSet<int>(revertedIds);

                var remainingNonLiveIds = nonLiveIds
                    .Where(id => !revertedAutoRenewalIds.Contains(id))
                    .ToList();

                if (remainingNonLiveIds.Count > 0)
                {
                    var closeTxRows = await context.FdTransactions.AsNoTracking()
                        .Where(t => remainingNonLiveIds.Contains(t.FdAccountID) &&
                                    t.TransactionType != null &&
                                    ClosureOrRenewalTxTypes.Contains(t.TransactionType))
                        .Select(t => new { t.FdAccountID, t.VoucherID, TxDate = t.TransactionDate.Date })
                        .ToListAsync();

                    var closeVchIds = closeTxRows.Where(x => x.VoucherID > 0).Select(x => x.VoucherID).Distinct().ToList();
                    var ignoredCloseVchIds = closeVchIds.Count > 0
                        ? new HashSet<int>(await context.Vouchers.AsNoTracking()
                            .Where(v => closeVchIds.Contains(v.VoucherID) &&
                                        (v.Status == "Rejected" || v.Status == "Cancelled" ||
                                         (excludePendingVouchers && (v.Status == "Pending" || v.Status == "Unapproved" || v.Status == "Draft"))))
                            .Select(v => v.VoucherID)
                            .ToListAsync())
                        : new HashSet<int>();

                    foreach (var grp in closeTxRows.GroupBy(t => t.FdAccountID))
                    {
                        var validCloses = grp.Where(x => x.VoucherID <= 0 || !ignoredCloseVchIds.Contains(x.VoucherID)).ToList();
                        if (validCloses.Count > 0)
                        {
                            exitDateMap[grp.Key] = validCloses.Max(x => x.TxDate);
                        }
                        else if (excludePendingVouchers)
                        {
                            // Closure voucher is strictly Pending/Unapproved — account was NOT closed in GL as of targetDate
                            pendingOnlyClosureAccIds.Add(grp.Key);
                        }
                    }
                }
            }

            var results = new List<FdSnapshotItem>(candidateAccounts.Count);
            var includedAccountIds = new HashSet<int>();
            foreach (var acc in candidateAccounts)
            {
                if (revertedAutoRenewalIds.Contains(acc.FdAccountID))
                    continue;

                if (pendingOpeningAccIds.Contains(acc.FdAccountID))
                    continue;

                if (acc.ParentFdAccountID.HasValue && acc.ParentFdAccountID.Value > 0)
                {
                    // Prevent double-counting Parent + Child in retroactive renewals where
                    // OpeningDate = Old.MaturityDate <= targetDate < Child Opening Tx Date
                    if (includedAccountIds.Contains(acc.ParentFdAccountID.Value))
                        continue;

                    if (childOpeningTxDateMap.TryGetValue(acc.FdAccountID, out var childTxDate) && childTxDate > targetDate)
                        continue;
                }

                if (IsLiveDepositStatus(acc.Status))
                {
                    results.Add(new FdSnapshotItem(
                        acc.FdAccountID,
                        acc.BranchID,
                        acc.CustomerID,
                        acc.DepositAmount,
                        acc.Status));
                    includedAccountIds.Add(acc.FdAccountID);
                    continue;
                }

                if (pendingOnlyClosureAccIds.Contains(acc.FdAccountID))
                {
                    results.Add(new FdSnapshotItem(
                        acc.FdAccountID,
                        acc.BranchID,
                        acc.CustomerID,
                        acc.DepositAmount,
                        acc.Status));
                    includedAccountIds.Add(acc.FdAccountID);
                    continue;
                }

                DateTime? exitDate = exitDateMap.TryGetValue(acc.FdAccountID, out var txDate)
                    ? txDate
                    : acc.ModifiedDate?.Date;

                if (exitDate.HasValue && exitDate.Value > targetDate)
                {
                    results.Add(new FdSnapshotItem(
                        acc.FdAccountID,
                        acc.BranchID,
                        acc.CustomerID,
                        acc.DepositAmount,
                        acc.Status,
                        exitDate));
                    includedAccountIds.Add(acc.FdAccountID);
                }
            }

            return results;
        }
    }
}
