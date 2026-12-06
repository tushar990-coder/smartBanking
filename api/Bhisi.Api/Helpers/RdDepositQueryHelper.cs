using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Bhisi.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace Bhisi.Api.Helpers
{
    public sealed record RdSnapshotItem(
        int RdAccountID,
        int BranchID,
        int CustomerID,
        int RdSchemeID,
        string AccountNo,
        string? LegacyAccountNumber,
        DateTime OpeningDate,
        DateTime MaturityDate,
        decimal InstallmentAmount,
        int DurationMonths,
        decimal InterestRate,
        decimal MaturityAmount,
        decimal DepositedAmountAsOf,
        int PaidInstallmentsAsOf,
        decimal LegacyAccruedInt,
        string StatusAsOf,
        bool IsLegacyAccount,
        bool IsClosedLater,
        DateTime? ClosureDate,
        decimal PostCutoffInstallmentsAmount
    );

    public sealed record RdLegacyOpeningItem(
        int RdAccountID,
        int BranchID,
        int CustomerID,
        int RdSchemeID,
        decimal OpeningBalance,
        int OpeningPaidInstallments,
        DateTime OpeningAsOfDate,
        decimal LegacyAccruedInt,
        string StatusAsOf = "Active"
    );

    /// <summary>
    /// Shared historical as-of-date snapshot helper for Recurring Deposit (RD) liabilities.
    /// Ensures point-in-time RD reports (e.g. as of 31-03-2026) and baseline FY opening syncs
    /// exclude installments deposited after the target cutoff date and retain accounts that were
    /// still open on the target date even if closed later.
    /// </summary>
    public static class RdDepositQueryHelper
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

        private static readonly string[] InstallmentCreditTxTypes =
        {
            "Installment",
            "Opening",
            "Deposit"
        };

        public static async Task<decimal> GetLiveRdTotalAsOfAsync(
            AppDbContext context,
            DateTime asOnDate,
            int? branchId = null,
            int? schemeId = null)
        {
            var snapshots = await GetLiveRdSnapshotsAsOfAsync(context, asOnDate, branchId, schemeId);
            return snapshots.Sum(s => s.DepositedAmountAsOf);
        }

        public static async Task<List<RdSnapshotItem>> GetLiveRdSnapshotsAsOfAsync(
            AppDbContext context,
            DateTime asOnDate,
            int? branchId = null,
            int? schemeId = null)
        {
            DateTime targetDate = asOnDate.Date;

            var accQuery = context.RdAccounts
                .AsNoTracking()
                .Where(r => r.OpeningDate.Date <= targetDate);

            if (branchId.HasValue && branchId.Value > 0)
            {
                int bId = branchId.Value;
                accQuery = accQuery.Where(r => r.BranchID == bId);
            }

            if (schemeId.HasValue && schemeId.Value > 0)
            {
                int sId = schemeId.Value;
                accQuery = accQuery.Where(r => r.RdSchemeID == sId);
            }

            var candidates = await accQuery
                .OrderBy(r => r.RdAccountID)
                .Select(r => new
                {
                    r.RdAccountID,
                    r.BranchID,
                    r.CustomerID,
                    r.RdSchemeID,
                    r.AccountNo,
                    r.LegacyAccountNumber,
                    OpeningDate = r.OpeningDate.Date,
                    MaturityDate = r.MaturityDate.Date,
                    r.InstallmentAmount,
                    r.DurationMonths,
                    r.InterestRate,
                    r.MaturityAmount,
                    r.TotalPaidInstallments,
                    r.TotalDepositedAmount,
                    r.IsLegacyAccount,
                    r.LegacyAccruedInt,
                    r.Status,
                    ClosureDate = r.ClosureDate.HasValue ? (DateTime?)r.ClosureDate.Value.Date : null,
                    ModifiedDate = r.ModifiedDate.HasValue ? (DateTime?)r.ModifiedDate.Value.Date : null
                })
                .ToListAsync();

            if (candidates.Count == 0)
            {
                return new List<RdSnapshotItem>();
            }

            // 1. Resolve exit dates for non-live accounts (Closed / Renewed)
            var nonLiveIds = candidates
                .Where(c => !FdDepositQueryHelper.IsLiveDepositStatus(c.Status))
                .Select(c => c.RdAccountID)
                .ToList();

            var exitDateMap = new Dictionary<int, DateTime>();
            if (nonLiveIds.Count > 0)
            {
                var closeTxs = await context.RdTransactions
                    .AsNoTracking()
                    .Where(t => nonLiveIds.Contains(t.RdAccountID) &&
                                t.TransactionType != null &&
                                ClosureOrRenewalTxTypes.Contains(t.TransactionType) &&
                                (t.Voucher == null || (
                                    (t.Voucher.Status == "Approved" || t.Voucher.Status == "Posted" || t.Voucher.Status == null || t.Voucher.Status == "") &&
                                    t.Voucher.Status != "Pending" &&
                                    t.Voucher.Status != "Draft" &&
                                    t.Voucher.Status != "Rejected" &&
                                    t.Voucher.Status != "Cancelled")))
                    .Select(t => new { t.RdAccountID, TxDate = t.TransactionDate.Date })
                    .ToListAsync();

                foreach (var grp in closeTxs.GroupBy(x => x.RdAccountID))
                {
                    exitDateMap[grp.Key] = grp.Max(x => x.TxDate);
                }
            }

            var liveCandidateIds = new List<int>();
            var isClosedLaterMap = new Dictionary<int, (bool IsClosedLater, DateTime? ExitDate)>();

            foreach (var c in candidates)
            {
                if (FdDepositQueryHelper.IsLiveDepositStatus(c.Status))
                {
                    liveCandidateIds.Add(c.RdAccountID);
                    isClosedLaterMap[c.RdAccountID] = (false, null);
                    continue;
                }

                DateTime? exitDate = c.ClosureDate
                    ?? (exitDateMap.TryGetValue(c.RdAccountID, out var txExitDt) ? txExitDt : c.ModifiedDate);

                if (exitDate.HasValue && exitDate.Value > targetDate)
                {
                    liveCandidateIds.Add(c.RdAccountID);
                    isClosedLaterMap[c.RdAccountID] = (true, exitDate.Value);
                }
            }

            if (liveCandidateIds.Count == 0)
            {
                return new List<RdSnapshotItem>();
            }

            // 2. Aggregate post-cutoff / unapproved installment credits, approved up-to-cutoff credits & accruals in chunks
            var txAfterOrPendingMap = new Dictionary<int, decimal>();
            var txUpToMap = new Dictionary<int, decimal>();
            var txAllMap = new Dictionary<int, decimal>();
            var hasAnyTxSet = new HashSet<int>();
            var accrualNonMigCrMap = new Dictionary<int, decimal>();
            var accrualAllCrMap = new Dictionary<int, decimal>();
            var accrualAllDrMap = new Dictionary<int, decimal>();

            const int chunkSize = 1000;
            for (int i = 0; i < liveCandidateIds.Count; i += chunkSize)
            {
                var chunk = liveCandidateIds.Skip(i).Take(chunkSize).ToList();
                var txRows = await context.RdTransactions
                    .AsNoTracking()
                    .Where(t => chunk.Contains(t.RdAccountID) &&
                                t.DebitCredit == "Cr" &&
                                t.TransactionType != null &&
                                InstallmentCreditTxTypes.Contains(t.TransactionType) &&
                                (t.Voucher == null || (t.Voucher.Status != "Rejected" && t.Voucher.Status != "Cancelled")))
                    .Select(t => new
                    {
                        t.RdAccountID,
                        TxDate = t.TransactionDate.Date,
                        t.PrincipalAmount,
                        VoucherStatus = t.Voucher != null ? t.Voucher.Status : null
                    })
                    .ToListAsync();

                foreach (var tx in txRows)
                {
                    hasAnyTxSet.Add(tx.RdAccountID);
                    bool isApprovedOrNoVoucher = BranchLedgerBalanceHelper.IsPostedGlVoucherStatus(tx.VoucherStatus);
                    if (isApprovedOrNoVoucher)
                    {
                        txAllMap[tx.RdAccountID] = txAllMap.GetValueOrDefault(tx.RdAccountID) + tx.PrincipalAmount;
                    }

                    if (tx.TxDate > targetDate || !isApprovedOrNoVoucher)
                    {
                        txAfterOrPendingMap[tx.RdAccountID] = txAfterOrPendingMap.GetValueOrDefault(tx.RdAccountID) + tx.PrincipalAmount;
                    }
                    else
                    {
                        txUpToMap[tx.RdAccountID] = txUpToMap.GetValueOrDefault(tx.RdAccountID) + tx.PrincipalAmount;
                    }
                }

                var accrualRows = await context.RdTransactions
                    .AsNoTracking()
                    .Where(t => chunk.Contains(t.RdAccountID) &&
                                t.TransactionType == "Accrual" &&
                                t.TransactionDate <= targetDate &&
                                (t.Voucher == null || t.Voucher.Status == "Approved" || t.Voucher.Status == "Posted"))
                    .Select(t => new
                    {
                        t.RdAccountID,
                        t.DebitCredit,
                        t.InterestAmount,
                        t.Narration
                    })
                    .ToListAsync();

                foreach (var ac in accrualRows)
                {
                    if (string.Equals(ac.DebitCredit, "Cr", StringComparison.OrdinalIgnoreCase))
                    {
                        accrualAllCrMap[ac.RdAccountID] = accrualAllCrMap.GetValueOrDefault(ac.RdAccountID) + ac.InterestAmount;
                        if (string.IsNullOrEmpty(ac.Narration) || !ac.Narration.Contains("मायग्रेटेड आरडी संचित व्याज"))
                        {
                            accrualNonMigCrMap[ac.RdAccountID] = accrualNonMigCrMap.GetValueOrDefault(ac.RdAccountID) + ac.InterestAmount;
                        }
                    }
                    else if (string.Equals(ac.DebitCredit, "Dr", StringComparison.OrdinalIgnoreCase))
                    {
                        accrualAllDrMap[ac.RdAccountID] = accrualAllDrMap.GetValueOrDefault(ac.RdAccountID) + ac.InterestAmount;
                    }
                }
            }

            var results = new List<RdSnapshotItem>(liveCandidateIds.Count);
            foreach (var c in candidates)
            {
                if (!isClosedLaterMap.TryGetValue(c.RdAccountID, out var closureMeta))
                {
                    continue;
                }

                decimal txAfter = Math.Round(txAfterOrPendingMap.GetValueOrDefault(c.RdAccountID), 2, MidpointRounding.AwayFromZero);
                decimal txUpTo = Math.Round(txUpToMap.GetValueOrDefault(c.RdAccountID), 2, MidpointRounding.AwayFromZero);

                // Safe Backward Reconstruction:
                // - Standard accounts: use forward approved txUpTo when tx history exists (so Pending opening/installment vouchers stay excluded!).
                // - Legacy accounts: subtract post-cutoff and Pending deposits from live TotalDepositedAmount.
                decimal depositedAsOf = !c.IsLegacyAccount && hasAnyTxSet.Contains(c.RdAccountID)
                    ? Math.Max(0m, txUpTo)
                    : Math.Max(0m, Math.Round(c.TotalDepositedAmount - txAfter, 2, MidpointRounding.AwayFromZero));

                if (!c.IsLegacyAccount && depositedAsOf <= 0m)
                {
                    continue;
                }

                int paidInstAsOf;
                if (txAfter <= 0m)
                {
                    paidInstAsOf = c.TotalPaidInstallments;
                }
                else if (c.InstallmentAmount > 0m)
                {
                    paidInstAsOf = Math.Max(0, (int)Math.Floor((double)(depositedAsOf / c.InstallmentAmount) + 1e-6));
                }
                else
                {
                    paidInstAsOf = 0;
                }

                string statusAsOf;
                if (c.DurationMonths > 0 && paidInstAsOf >= c.DurationMonths && !c.IsLegacyAccount)
                {
                    statusAsOf = "Matured";
                }
                else if (FdDepositQueryHelper.IsLiveDepositStatus(c.Status) && txAfter <= 0m)
                {
                    statusAsOf = string.IsNullOrWhiteSpace(c.Status) ? "Active" : c.Status;
                }
                else if (c.MaturityDate <= targetDate || (c.DurationMonths > 0 && paidInstAsOf >= c.DurationMonths))
                {
                    statusAsOf = "Matured";
                }
                else
                {
                    statusAsOf = "Active";
                }

                decimal accDr = accrualAllDrMap.GetValueOrDefault(c.RdAccountID);
                decimal accruedAsOf = c.IsLegacyAccount
                    ? Math.Max(0m, Math.Round(c.LegacyAccruedInt + accrualNonMigCrMap.GetValueOrDefault(c.RdAccountID) - accDr, 2, MidpointRounding.AwayFromZero))
                    : Math.Max(0m, Math.Round(accrualAllCrMap.GetValueOrDefault(c.RdAccountID) - accDr, 2, MidpointRounding.AwayFromZero));

                results.Add(new RdSnapshotItem(
                    RdAccountID: c.RdAccountID,
                    BranchID: c.BranchID,
                    CustomerID: c.CustomerID,
                    RdSchemeID: c.RdSchemeID,
                    AccountNo: c.AccountNo,
                    LegacyAccountNumber: c.LegacyAccountNumber,
                    OpeningDate: c.OpeningDate,
                    MaturityDate: c.MaturityDate,
                    InstallmentAmount: c.InstallmentAmount,
                    DurationMonths: c.DurationMonths,
                    InterestRate: c.InterestRate,
                    MaturityAmount: c.MaturityAmount,
                    DepositedAmountAsOf: depositedAsOf,
                    PaidInstallmentsAsOf: paidInstAsOf,
                    LegacyAccruedInt: accruedAsOf,
                    StatusAsOf: statusAsOf,
                    IsLegacyAccount: c.IsLegacyAccount,
                    IsClosedLater: closureMeta.IsClosedLater,
                    ClosureDate: closureMeta.ExitDate,
                    PostCutoffInstallmentsAmount: txAfter
                ));
            }

            return results;
        }

        /// <summary>
        /// Resolves the exact immutable migration Opening Balance for every legacy RD account,
        /// supporting any opening/migration date (mid-year e.g. 30/06/2025, 31/03/2026, 31/03/2027)
        /// by preferring the explicit JV-RD-OP-* migration transaction and safely falling back to
        /// subtracting post-cutoff installments when no explicit opening transaction exists.
        /// </summary>
        public static async Task<Dictionary<int, RdLegacyOpeningItem>> GetLegacyMigrationOpeningMapAsync(
            AppDbContext context,
            int? branchId = null,
            IEnumerable<int>? specificAccountIds = null)
        {
            var accQuery = context.RdAccounts
                .AsNoTracking()
                .Where(r => r.IsLegacyAccount);

            if (branchId.HasValue && branchId.Value > 0)
            {
                int bId = branchId.Value;
                accQuery = accQuery.Where(r => r.BranchID == bId);
            }

            List<int>? filterIds = specificAccountIds?.Where(id => id > 0).Distinct().ToList();
            if (filterIds != null)
            {
                if (filterIds.Count == 0) return new Dictionary<int, RdLegacyOpeningItem>();
                accQuery = accQuery.Where(r => filterIds.Contains(r.RdAccountID));
            }

            var accounts = await accQuery
                .Select(r => new
                {
                    r.RdAccountID,
                    r.BranchID,
                    r.CustomerID,
                    r.RdSchemeID,
                    OpeningDate = r.OpeningDate.Date,
                    MaturityDate = r.MaturityDate.Date,
                    r.InstallmentAmount,
                    r.TotalPaidInstallments,
                    r.TotalDepositedAmount,
                    r.LegacyAccruedInt,
                    r.Status,
                    ClosureDate = r.ClosureDate.HasValue ? (DateTime?)r.ClosureDate.Value.Date : null,
                    ModifiedDate = r.ModifiedDate.HasValue ? (DateTime?)r.ModifiedDate.Value.Date : null
                })
                .ToListAsync();

            var result = new Dictionary<int, RdLegacyOpeningItem>(accounts.Count);
            if (accounts.Count == 0) return result;

            int initialFyId = await BranchLedgerBalanceHelper.GetInitialFinancialYearIdAsync(context);
            DateTime initialFyStart = initialFyId > 0
                ? await context.FinancialYears.AsNoTracking()
                    .Where(fy => fy.FinancialYearID == initialFyId)
                    .Select(fy => fy.StartDate.Date)
                    .FirstOrDefaultAsync()
                : default;
            DateTime initialFyCutoff = initialFyStart != default ? initialFyStart.AddDays(-1) : new DateTime(2026, 3, 31);

            var accIds = accounts.Select(a => a.RdAccountID).ToList();
            var txByAcc = new Dictionary<int, List<(DateTime TxDate, int? InstNo, decimal Principal, string? Narration, string? VoucherNo)>>();
            var nonLiveExitDateMap = new Dictionary<int, DateTime>();

            var nonLiveLegacyIds = accounts
                .Where(a => !FdDepositQueryHelper.IsLiveDepositStatus(a.Status))
                .Select(a => a.RdAccountID)
                .ToList();
            if (nonLiveLegacyIds.Count > 0)
            {
                for (int i = 0; i < nonLiveLegacyIds.Count; i += 1000)
                {
                    var chunk = nonLiveLegacyIds.Skip(i).Take(1000).ToList();
                    var closeTxs = await context.RdTransactions
                        .AsNoTracking()
                        .Where(t => chunk.Contains(t.RdAccountID) &&
                                    t.TransactionType != null &&
                                    ClosureOrRenewalTxTypes.Contains(t.TransactionType) &&
                                    (t.Voucher == null || (t.Voucher.Status != "Rejected" && t.Voucher.Status != "Cancelled")))
                        .Select(t => new { t.RdAccountID, TxDate = t.TransactionDate.Date })
                        .ToListAsync();
                    foreach (var grp in closeTxs.GroupBy(x => x.RdAccountID))
                        nonLiveExitDateMap[grp.Key] = grp.Max(x => x.TxDate);
                }
            }

            const int chunkSize = 1000;
            for (int i = 0; i < accIds.Count; i += chunkSize)
            {
                var chunk = accIds.Skip(i).Take(chunkSize).ToList();
                var txs = await context.RdTransactions
                    .AsNoTracking()
                    .Where(t => chunk.Contains(t.RdAccountID) &&
                                t.DebitCredit == "Cr" &&
                                t.TransactionType != null &&
                                InstallmentCreditTxTypes.Contains(t.TransactionType) &&
                                (t.Voucher == null || (t.Voucher.Status != "Rejected" && t.Voucher.Status != "Cancelled")))
                    .Select(t => new
                    {
                        t.RdAccountID,
                        TxDate = t.TransactionDate.Date,
                        t.InstallmentNo,
                        t.PrincipalAmount,
                        t.Narration,
                        VoucherNo = t.Voucher != null ? t.Voucher.VoucherNo : null
                    })
                    .ToListAsync();

                foreach (var tx in txs)
                {
                    if (!txByAcc.TryGetValue(tx.RdAccountID, out var list))
                    {
                        list = new List<(DateTime, int?, decimal, string?, string?)>();
                        txByAcc[tx.RdAccountID] = list;
                    }
                    list.Add((tx.TxDate, tx.InstallmentNo, tx.PrincipalAmount, tx.Narration, tx.VoucherNo));
                }
            }

            foreach (var acc in accounts)
            {
                txByAcc.TryGetValue(acc.RdAccountID, out var accTxs);
                var opTxs = accTxs?
                    .Where(t =>
                        (!string.IsNullOrEmpty(t.VoucherNo) && t.VoucherNo.StartsWith("JV-RD-OP-", StringComparison.OrdinalIgnoreCase)) ||
                        (!string.IsNullOrEmpty(t.Narration) && t.Narration.Contains("मायग्रेटेड आरडी खाते सुरुवाती शिल्लक", StringComparison.OrdinalIgnoreCase)))
                    .ToList();

                decimal openingBal;
                int openingPaidInst;
                DateTime openingAsOfDate;

                if (opTxs != null && opTxs.Count > 0)
                {
                    openingBal = Math.Round(opTxs.Sum(t => t.Principal), 2, MidpointRounding.AwayFromZero);
                    openingAsOfDate = opTxs.Max(t => t.TxDate);
                    int? explicitInst = opTxs.Where(t => t.InstNo.HasValue).Select(t => t.InstNo).Max();
                    openingPaidInst = explicitInst
                        ?? (acc.InstallmentAmount > 0m
                            ? Math.Max(0, (int)Math.Floor((double)(openingBal / acc.InstallmentAmount) + 1e-6))
                            : acc.TotalPaidInstallments);
                }
                else
                {
                    // Legacy account without explicit JV-RD-OP-* voucher: honor mid-year OpeningDate if later than initialFyCutoff
                    DateTime effectiveCutoff = acc.OpeningDate > initialFyCutoff ? acc.OpeningDate : initialFyCutoff;
                    decimal txAfter = accTxs != null
                        ? Math.Round(accTxs.Where(t => t.TxDate > effectiveCutoff).Sum(t => t.Principal), 2, MidpointRounding.AwayFromZero)
                        : 0m;
                    openingBal = Math.Max(0m, Math.Round(acc.TotalDepositedAmount - txAfter, 2, MidpointRounding.AwayFromZero));
                    openingAsOfDate = effectiveCutoff;
                    openingPaidInst = txAfter <= 0m
                        ? acc.TotalPaidInstallments
                        : (acc.InstallmentAmount > 0m
                            ? Math.Max(0, (int)Math.Floor((double)(openingBal / acc.InstallmentAmount) + 1e-6))
                            : 0);
                }

                string statusAsOf;
                if (!FdDepositQueryHelper.IsLiveDepositStatus(acc.Status))
                {
                    DateTime? exitDate = acc.ClosureDate
                        ?? (nonLiveExitDateMap.TryGetValue(acc.RdAccountID, out var txExitDt) ? txExitDt : acc.ModifiedDate);
                    DateTime effectiveCheckCutoff = openingAsOfDate > initialFyCutoff ? openingAsOfDate : initialFyCutoff;
                    if (exitDate.HasValue && exitDate.Value <= effectiveCheckCutoff)
                    {
                        // Account was already closed on or before its opening cutoff — exclude from opening balances
                        continue;
                    }
                    statusAsOf = acc.MaturityDate <= effectiveCheckCutoff ? "Matured" : "Active";
                }
                else
                {
                    statusAsOf = string.IsNullOrWhiteSpace(acc.Status) ? "Active" : acc.Status.Trim();
                }

                result[acc.RdAccountID] = new RdLegacyOpeningItem(
                    RdAccountID: acc.RdAccountID,
                    BranchID: acc.BranchID,
                    CustomerID: acc.CustomerID,
                    RdSchemeID: acc.RdSchemeID,
                    OpeningBalance: openingBal,
                    OpeningPaidInstallments: openingPaidInst,
                    OpeningAsOfDate: openingAsOfDate,
                    LegacyAccruedInt: acc.LegacyAccruedInt,
                    StatusAsOf: statusAsOf
                );
            }

            return result;
        }
    }
}
