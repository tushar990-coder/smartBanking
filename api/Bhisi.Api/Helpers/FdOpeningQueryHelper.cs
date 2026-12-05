using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace Bhisi.Api.Helpers
{
    public sealed class FdOpeningSnapshotRow
    {
        public int FdAccountID { get; set; }
        public string RawAccountNo { get; set; } = string.Empty;
        public string AccountNo { get; set; } = string.Empty;
        public string LegacyAccountNo { get; set; } = string.Empty;
        public string CifNo { get; set; } = string.Empty;
        public string CustomerName { get; set; } = string.Empty;
        public string BranchName { get; set; } = "मुख्य शाखा";
        public int FdSchemeID { get; set; }
        public string SchemeCode { get; set; } = string.Empty;
        public string SchemeName { get; set; } = "मुदत ठेव योजना";
        public string PostingMethod { get; set; } = "On Principal";
        public bool IsCompound { get; set; }
        public DateTime OpeningDate { get; set; }
        public DateTime MaturityDate { get; set; }
        public DateTime? LastInterestPostingDate { get; set; }
        public decimal InterestRate { get; set; }
        public decimal DepositAmount { get; set; }
        public decimal CapitalizedInterest { get; set; }
        public decimal ProvisionInterest { get; set; }
        public decimal AccruedInterest { get; set; }
        public decimal CapitalizedTotal { get; set; }
        public decimal CurrentBalance { get; set; }
        public decimal MaturityAmount { get; set; }
        public string StatusAsOf { get; set; } = "Active";
        public string CurrentStatus { get; set; } = "Active";
        public DateTime? ExitDate { get; set; }
    }

    /// <summary>
    /// Single-source-of-truth query and GL reconciliation helper for Fixed Deposit (FD) Opening Balances
    /// across Initial OB mode (31/03 baseline) and Multi-Year / Custom As-Of mode (e.g. FY 2027-28 -> 31/03/2027).
    /// </summary>
    public static class FdOpeningQueryHelper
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

        private static readonly HashSet<string> NonApprovedVoucherStatuses = new(StringComparer.OrdinalIgnoreCase)
        {
            "Pending",
            "Unapproved",
            "Draft",
            "Rejected",
            "Cancelled"
        };

        public static bool IsNonApprovedVoucherStatus(string? status)
        {
            return !string.IsNullOrWhiteSpace(status) && NonApprovedVoucherStatuses.Contains(status.Trim());
        }

        public static string FormatCustomerName(string? first, string? middle, string? last)
        {
            return string.Join(" ", new[] { first, middle, last }
                .Where(s => !string.IsNullOrWhiteSpace(s))).Trim();
        }

        public static string ResolveLegacyAccountNo(
            string? legacyAccountNumber,
            string? receiptNo,
            int? legacyAccountId)
        {
            if (!string.IsNullOrWhiteSpace(legacyAccountNumber)) return legacyAccountNumber.Trim();
            if (!string.IsNullOrWhiteSpace(receiptNo)) return receiptNo.Trim();
            if (legacyAccountId.HasValue && legacyAccountId.Value > 0) return legacyAccountId.Value.ToString();
            return string.Empty;
        }

        public static long ExtractSortKey(string? value)
        {
            if (string.IsNullOrWhiteSpace(value)) return long.MaxValue;
            string digits = new string(value.Where(char.IsDigit).ToArray());
            if (digits.Length > 0 && long.TryParse(digits, out long parsed))
                return parsed;
            return long.MaxValue;
        }

        public static string FormatSchemeDropdownLabel(string? code, string? schemeName)
        {
            string cleanCode = (code ?? string.Empty).Trim();
            string cleanName = string.IsNullOrWhiteSpace(schemeName) ? "मुदत ठेव योजना" : schemeName.Trim();
            return string.IsNullOrEmpty(cleanCode) ? cleanName : $"{cleanCode} - {cleanName}";
        }

        private static string ComputeStatusAsOf(string? liveStatus, DateTime maturityDate, DateTime cutoffDate)
        {
            string normalized = string.IsNullOrWhiteSpace(liveStatus) ? "Active" : liveStatus.Trim();
            if (!FdDepositQueryHelper.IsLiveDepositStatus(normalized))
            {
                return (maturityDate != default && maturityDate.Date <= cutoffDate.Date) ? "Matured" : "Active";
            }
            return normalized;
        }

        /// <summary>
        /// Resolves all FD liability GL Ledger IDs from FdSchemes, with fallback matching
        /// FdOpeningBalanceSyncHelper whenever any scheme lacks FdLiabilityLedgerID.
        /// </summary>
        public static async Task<List<int>> ResolveFdLiabilityLedgerIdsAsync(AppDbContext db)
        {
            var schemesMeta = await db.FdSchemes.AsNoTracking()
                .Select(s => new { s.FdSchemeID, s.SchemeName, s.FdLiabilityLedgerID })
                .ToListAsync();

            var ledgerIds = schemesMeta
                .Where(s => s.FdLiabilityLedgerID.HasValue && s.FdLiabilityLedgerID.Value > 0)
                .Select(s => s.FdLiabilityLedgerID!.Value)
                .Distinct()
                .ToList();

            bool hasUnmappedScheme = schemesMeta.Count == 0 ||
                schemesMeta.Any(s => !s.FdLiabilityLedgerID.HasValue || s.FdLiabilityLedgerID.Value <= 0);

            if (hasUnmappedScheme || ledgerIds.Count == 0)
            {
                var unmappedNames = schemesMeta
                    .Where(s => !s.FdLiabilityLedgerID.HasValue || s.FdLiabilityLedgerID.Value <= 0)
                    .Select(s => (s.SchemeName ?? string.Empty).Trim())
                    .Where(n => n.Length > 0)
                    .ToHashSet(StringComparer.OrdinalIgnoreCase);

                var fallbackCandidates = await db.Ledgers.AsNoTracking()
                    .Where(l =>
                        l.AccountType == "FD" ||
                        l.AccountType == "FixedDeposit" ||
                        (l.LedgerName != null && (
                            l.LedgerName.Contains("मुदत बंद ठेव") ||
                            l.LedgerName.Contains("मुदत ठेव") ||
                            l.LedgerName.Contains("दामदुप्पट ठेव"))))
                    .Select(l => new { l.LedgerID, l.LedgerName, l.AccountType })
                    .ToListAsync();

                foreach (var f in fallbackCandidates)
                {
                    string lname = f.LedgerName ?? string.Empty;
                    string accType = f.AccountType ?? string.Empty;
                    // Never pull Interest Payable ("देणे मुदत ठेव व्याज") or Interest Expense ("मुदत ठेव व्याज") into FD Principal Liability GL!
                    bool isInterestOrExpense =
                        accType.Equals("Expense", StringComparison.OrdinalIgnoreCase) ||
                        accType.Equals("Expenses", StringComparison.OrdinalIgnoreCase) ||
                        lname.Contains("व्याज") ||
                        lname.Contains("देणे") ||
                        lname.Contains("Interest", StringComparison.OrdinalIgnoreCase);

                    if (!isInterestOrExpense && !ledgerIds.Contains(f.LedgerID))
                        ledgerIds.Add(f.LedgerID);
                }

                if (unmappedNames.Count > 0)
                {
                    var nameMatched = await db.Ledgers.AsNoTracking()
                        .Where(l => l.LedgerName != null)
                        .Select(l => new { l.LedgerID, l.LedgerName })
                        .ToListAsync();
                    foreach (var l in nameMatched)
                    {
                        if (unmappedNames.Contains(l.LedgerName!.Trim()) && !ledgerIds.Contains(l.LedgerID))
                            ledgerIds.Add(l.LedgerID);
                    }
                }
            }

            return ledgerIds;
        }

        /// <summary>
        /// Resolves all FD Interest Payable GL Ledger IDs from FdSchemes, with fallback matching
        /// FdOpeningBalanceSyncHelper when any scheme lacks InterestPayableLedgerID.
        /// </summary>
        public static async Task<List<int>> ResolveFdPayableLedgerIdsAsync(AppDbContext db)
        {
            var schemesMeta = await db.FdSchemes.AsNoTracking()
                .Select(s => new { s.FdSchemeID, s.InterestPayableLedgerID })
                .ToListAsync();

            var ledgerIds = schemesMeta
                .Where(s => s.InterestPayableLedgerID.HasValue && s.InterestPayableLedgerID.Value > 0)
                .Select(s => s.InterestPayableLedgerID!.Value)
                .Distinct()
                .ToList();

            bool hasUnmapped = schemesMeta.Count == 0 ||
                schemesMeta.Any(s => !s.InterestPayableLedgerID.HasValue || s.InterestPayableLedgerID.Value <= 0);

            if (hasUnmapped || ledgerIds.Count == 0)
            {
                var fallbackIds = await db.Ledgers.AsNoTracking()
                    .Where(l => l.LedgerName != null && (
                        l.LedgerName.Contains("देणे मुदत") ||
                        (l.LedgerName.Contains("देणे") && l.LedgerName.Contains("ठेव") && l.LedgerName.Contains("व्याज")) ||
                        l.LedgerName.Contains("देणे सभासद ठेव व्याज")))
                    .Select(l => l.LedgerID)
                    .ToListAsync();

                foreach (int fid in fallbackIds)
                {
                    if (!ledgerIds.Contains(fid)) ledgerIds.Add(fid);
                }
            }

            return ledgerIds;
        }

        /// <summary>
        /// Initial Opening Balance mode (e.g. 31/03/2026 baseline FY).
        /// Matches FdOpeningBalanceSyncHelper: excludes legacy FDs closed/renewed ON OR BEFORE initialCutoffDate,
        /// retains legacy FDs closed/renewed AFTER initialCutoffDate with StatusAsOf = Active/Matured & CurrentBalance = 0,
        /// and honors pre-v2.6.50 compound closure split.
        /// </summary>
        public static async Task<List<FdOpeningSnapshotRow>> GetInitialOpeningSnapshotsAsync(
            AppDbContext db,
            int? effBranchId,
            DateTime initialCutoffDate)
        {
            DateTime cutoffDay = initialCutoffDate.Date;
            // Match FdOpeningBalanceSyncHelper (Where(a => a.IsLegacyAccount)): all IsLegacyAccount == true receipts
            // are migrated 31/03 opening balances (even if OpeningDate was entered post-31/03 during migration).
            // Renewal child receipts always set IsLegacyAccount = false, and pre-cutoff closures are excluded below.
            var q = db.FdAccounts.AsNoTracking()
                .Where(f => f.IsLegacyAccount);
            if (effBranchId.HasValue && effBranchId.Value > 0)
                q = q.Where(f => f.BranchID == effBranchId.Value);

            var candidates = await q
                .Select(f => new
                {
                    f.FdAccountID,
                    f.AccountNo,
                    f.LegacyAccountNumber,
                    f.ReceiptNo,
                    f.LegacyAccountId,
                    CifNo = f.Customer != null ? f.Customer.CIFNo : "",
                    FirstName = f.Customer != null ? f.Customer.FirstName : "",
                    MiddleName = f.Customer != null ? f.Customer.MiddleName : "",
                    LastName = f.Customer != null ? f.Customer.LastName : "",
                    BranchName = f.Branch != null ? f.Branch.BranchName : "मुख्य शाखा",
                    f.FdSchemeID,
                    SchemeCode = f.FdScheme != null ? (f.FdScheme.SchemeCode ?? "") : "",
                    SchemeName = f.FdScheme != null ? f.FdScheme.SchemeName : "मुदत ठेव योजना",
                    PostingMethod = f.FdScheme != null ? f.FdScheme.InterestPostingMethod : null,
                    FdLiabilityLedgerID = f.FdScheme != null ? f.FdScheme.FdLiabilityLedgerID : null,
                    f.OpeningDate,
                    f.MaturityDate,
                    f.LastInterestPostingDate,
                    f.InterestRate,
                    f.DepositAmount,
                    f.LegacyAccruedInt,
                    f.MaturityAmount,
                    f.Status,
                    f.ModifiedDate
                })
                .ToListAsync();

            if (candidates.Count == 0) return new List<FdOpeningSnapshotRow>();

            var nonLiveIds = candidates
                .Where(a => !FdDepositQueryHelper.IsLiveDepositStatus(a.Status))
                .Select(a => a.FdAccountID)
                .ToList();

            var exitDateMap = new Dictionary<int, DateTime>();
            var pendingOnlyClosureAccIds = new HashSet<int>();
            var closedLiabilityDebitsByAccount = new Dictionary<int, decimal>();

            if (nonLiveIds.Count > 0)
            {
                var closeTxs = await db.FdTransactions.AsNoTracking()
                    .Include(t => t.Voucher)
                        .ThenInclude(v => v!.VoucherDetails)
                    .Where(t => nonLiveIds.Contains(t.FdAccountID) &&
                                t.TransactionType != null &&
                                ClosureOrRenewalTxTypes.Contains(t.TransactionType))
                    .ToListAsync();

                var liabByAcc = candidates.ToDictionary(c => c.FdAccountID, c => c.FdLiabilityLedgerID ?? 0);
                var accNoById = candidates.ToDictionary(c => c.FdAccountID, c => c.AccountNo ?? string.Empty);

                // Fallback lookup for real closure/renewal vouchers whenever FdTransactions.VoucherID was hijacked onto JV-FD-OP-*
                var hijackedAccIds = closeTxs
                    .Where(t => t.Voucher == null || FdInterestSettlementHelper.IsOpeningMigrationVoucherNo(t.Voucher.VoucherNo, t.Voucher.VoucherType))
                    .Select(t => t.FdAccountID)
                    .Distinct()
                    .ToList();

                var fallbackClosureVouchersByAcc = await ResolveFallbackClosureVouchersByAccountAsync(db, hijackedAccIds, accNoById);

                foreach (var grp in closeTxs.GroupBy(t => t.FdAccountID))
                {
                    var resolvedRows = grp.Select(t =>
                    {
                        Voucher? effVch = (t.Voucher != null && !FdInterestSettlementHelper.IsOpeningMigrationVoucherNo(t.Voucher.VoucherNo, t.Voucher.VoucherType))
                            ? t.Voucher
                            : (fallbackClosureVouchersByAcc.TryGetValue(grp.Key, out var fbVch) ? fbVch : null);
                        return new { Tx = t, EffectiveVoucher = effVch };
                    })
                    .Where(x => x.EffectiveVoucher == null ||
                                (!string.Equals(x.EffectiveVoucher.Status, "Rejected", StringComparison.OrdinalIgnoreCase) &&
                                 !string.Equals(x.EffectiveVoucher.Status, "Cancelled", StringComparison.OrdinalIgnoreCase)))
                    .ToList();

                    if (resolvedRows.Count == 0)
                        continue;

                    var approvedTxs = resolvedRows
                        .Where(x => x.EffectiveVoucher == null || !IsNonApprovedVoucherStatus(x.EffectiveVoucher.Status))
                        .ToList();

                    if (approvedTxs.Count > 0)
                    {
                        DateTime latestExit = approvedTxs.Max(x => x.EffectiveVoucher != null ? x.EffectiveVoucher.VoucherDate.Date : x.Tx.TransactionDate.Date);
                        exitDateMap[grp.Key] = latestExit;

                        int liabLedgerId = liabByAcc.GetValueOrDefault(grp.Key);
                        if (liabLedgerId > 0)
                        {
                            decimal maxDr = 0m;
                            foreach (var item in approvedTxs)
                            {
                                if (item.EffectiveVoucher?.VoucherDetails != null)
                                {
                                    decimal dr = item.EffectiveVoucher.VoucherDetails
                                        .Where(vd => vd.LedgerID == liabLedgerId && vd.DrCr == "Dr")
                                        .Sum(vd => vd.Amount);
                                    if (dr > maxDr) maxDr = dr;
                                }
                            }
                            if (maxDr > 0m) closedLiabilityDebitsByAccount[grp.Key] = maxDr;
                        }
                    }
                    else
                    {
                        pendingOnlyClosureAccIds.Add(grp.Key);
                    }
                }
            }

            var results = new List<FdOpeningSnapshotRow>(candidates.Count);
            foreach (var f in candidates)
            {
                string liveStatus = string.IsNullOrWhiteSpace(f.Status) ? "Active" : f.Status.Trim();
                bool isLive = FdDepositQueryHelper.IsLiveDepositStatus(liveStatus);

                if (!isLive && !pendingOnlyClosureAccIds.Contains(f.FdAccountID))
                {
                    DateTime? exitDt = exitDateMap.TryGetValue(f.FdAccountID, out var dt)
                        ? dt
                        : f.ModifiedDate?.Date;

                    // Exclude accounts closed/renewed ON OR BEFORE initialCutoffDate (or with no post-cutoff exit proof)
                    if (!exitDt.HasValue || exitDt.Value <= initialCutoffDate.Date)
                        continue;
                }

                bool isCompound = FdOpeningBalanceSyncHelper.IsCompoundCapitalizedMethod(f.PostingMethod);
                decimal depAmt = Math.Round(f.DepositAmount, 2, MidpointRounding.AwayFromZero);
                decimal accruedInt = Math.Round(Math.Max(0m, f.LegacyAccruedInt), 2, MidpointRounding.AwayFromZero);

                // Match FdOpeningBalanceSyncHelper pre-v2.6.50 compound closure split
                if (isCompound &&
                    !isLive &&
                    accruedInt > 0m &&
                    closedLiabilityDebitsByAccount.TryGetValue(f.FdAccountID, out decimal closedLiabDr) &&
                    closedLiabDr < depAmt + accruedInt - 0.01m)
                {
                    isCompound = false;
                }

                decimal capInt = isCompound ? accruedInt : 0m;
                decimal provInt = isCompound ? 0m : accruedInt;
                decimal capTotal = Math.Round(depAmt + capInt, 2, MidpointRounding.AwayFromZero);
                string statusAsOf = ComputeStatusAsOf(liveStatus, f.MaturityDate, initialCutoffDate.Date);
                decimal currentBal = isLive ? capTotal : 0m;

                results.Add(new FdOpeningSnapshotRow
                {
                    FdAccountID = f.FdAccountID,
                    RawAccountNo = f.AccountNo ?? string.Empty,
                    AccountNo = AccountNumberHelper.Format14Digit(f.AccountNo),
                    LegacyAccountNo = ResolveLegacyAccountNo(f.LegacyAccountNumber, f.ReceiptNo, f.LegacyAccountId),
                    CifNo = f.CifNo ?? string.Empty,
                    CustomerName = FormatCustomerName(f.FirstName, f.MiddleName, f.LastName),
                    BranchName = f.BranchName ?? "मुख्य शाखा",
                    FdSchemeID = f.FdSchemeID,
                    SchemeCode = (f.SchemeCode ?? string.Empty).Trim(),
                    SchemeName = string.IsNullOrWhiteSpace(f.SchemeName) ? "मुदत ठेव योजना" : f.SchemeName.Trim(),
                    PostingMethod = string.IsNullOrWhiteSpace(f.PostingMethod) ? "On Principal" : f.PostingMethod.Trim(),
                    IsCompound = isCompound,
                    OpeningDate = f.OpeningDate.Date,
                    MaturityDate = f.MaturityDate.Date,
                    LastInterestPostingDate = f.LastInterestPostingDate?.Date,
                    InterestRate = f.InterestRate,
                    DepositAmount = depAmt,
                    CapitalizedInterest = capInt,
                    ProvisionInterest = provInt,
                    AccruedInterest = accruedInt,
                    CapitalizedTotal = capTotal,
                    CurrentBalance = currentBal,
                    MaturityAmount = f.MaturityAmount > 0 ? Math.Round(f.MaturityAmount, 2, MidpointRounding.AwayFromZero) : Math.Round(depAmt + accruedInt, 2, MidpointRounding.AwayFromZero),
                    StatusAsOf = statusAsOf,
                    CurrentStatus = liveStatus,
                    ExitDate = !isLive && exitDateMap.TryGetValue(f.FdAccountID, out var postExitDt) ? postExitDt : null
                });
            }

            return results
                .OrderBy(r => ExtractSortKey(r.RawAccountNo))
                .ThenBy(r => r.RawAccountNo, StringComparer.OrdinalIgnoreCase)
                .ThenBy(r => r.FdAccountID)
                .ToList();
        }

        /// <summary>
        /// Multi-Year (e.g. FY 2027-28 -> 31/03/2027) or Custom As-Of-Date snapshot mode.
        /// Includes ALL FDs active as of targetAsOfDate (legacy + new + renewed cycles), excludes
        /// Pending opening vouchers & ignores Pending closure vouchers, and aggregates approved
        /// FdInterestAccruals (Provision + Capitalized Principal) up to targetAsOfDate.
        /// </summary>
        public static async Task<List<FdOpeningSnapshotRow>> GetAsOfSnapshotsAsync(
            AppDbContext db,
            int? effBranchId,
            DateTime targetAsOfDate)
        {
            var baseSnaps = await FdDepositQueryHelper.GetLiveFdSnapshotsAsOfAsync(
                db, targetAsOfDate, effBranchId, forceAsOfEvaluation: true, excludePendingVouchers: true);

            if (baseSnaps.Count == 0) return new List<FdOpeningSnapshotRow>();

            var targetIds = baseSnaps.Select(s => s.FdAccountID).Distinct().ToList();
            var snapExitDateById = baseSnaps
                .GroupBy(s => s.FdAccountID)
                .ToDictionary(g => g.Key, g => g.First().ExitDate);
            var accounts = new List<(
                int FdAccountID, string AccountNo, string? LegacyAccountNumber, string? ReceiptNo, int? LegacyAccountId,
                string CifNo, string FirstName, string MiddleName, string LastName, string BranchName,
                int FdSchemeID, string SchemeCode, string SchemeName, string? PostingMethod, int? FdLiabilityLedgerID,
                DateTime OpeningDate, DateTime MaturityDate, DateTime? LastInterestPostingDate,
                decimal InterestRate, decimal DepositAmount, decimal LegacyAccruedInt, decimal MaturityAmount,
                bool IsLegacyAccount, string Status)>();

            for (int i = 0; i < targetIds.Count; i += 1000)
            {
                var chunk = targetIds.Skip(i).Take(1000).ToList();
                var rows = await db.FdAccounts.AsNoTracking()
                    .Where(f => chunk.Contains(f.FdAccountID))
                    .Select(f => new
                    {
                        f.FdAccountID,
                        f.AccountNo,
                        f.LegacyAccountNumber,
                        f.ReceiptNo,
                        f.LegacyAccountId,
                        CifNo = f.Customer != null ? f.Customer.CIFNo : "",
                        FirstName = f.Customer != null ? f.Customer.FirstName : "",
                        MiddleName = f.Customer != null ? f.Customer.MiddleName : "",
                        LastName = f.Customer != null ? f.Customer.LastName : "",
                        BranchName = f.Branch != null ? f.Branch.BranchName : "मुख्य शाखा",
                        f.FdSchemeID,
                        SchemeCode = f.FdScheme != null ? (f.FdScheme.SchemeCode ?? "") : "",
                        SchemeName = f.FdScheme != null ? f.FdScheme.SchemeName : "मुदत ठेव योजना",
                        PostingMethod = f.FdScheme != null ? f.FdScheme.InterestPostingMethod : null,
                        FdLiabilityLedgerID = f.FdScheme != null ? f.FdScheme.FdLiabilityLedgerID : null,
                        f.OpeningDate,
                        f.MaturityDate,
                        f.LastInterestPostingDate,
                        f.InterestRate,
                        f.DepositAmount,
                        f.LegacyAccruedInt,
                        f.MaturityAmount,
                        f.IsLegacyAccount,
                        f.Status
                    })
                    .ToListAsync();

                foreach (var r in rows)
                {
                    accounts.Add((
                        r.FdAccountID, r.AccountNo ?? "", r.LegacyAccountNumber, r.ReceiptNo, r.LegacyAccountId,
                        r.CifNo ?? "", r.FirstName ?? "", r.MiddleName ?? "", r.LastName ?? "", r.BranchName ?? "मुख्य शाखा",
                        r.FdSchemeID, r.SchemeCode ?? "", r.SchemeName ?? "मुदत ठेव योजना", r.PostingMethod, r.FdLiabilityLedgerID,
                        r.OpeningDate.Date, r.MaturityDate.Date, r.LastInterestPostingDate?.Date,
                        r.InterestRate, r.DepositAmount, r.LegacyAccruedInt, r.MaturityAmount,
                        r.IsLegacyAccount, r.Status ?? "Active"));
                }
            }

            // Pre-v2.6.50 compound closure split lookup for non-live legacy accounts that were still open on targetAsOfDate
            var nonLiveLegacyIds = accounts
                .Where(a => a.IsLegacyAccount && !FdDepositQueryHelper.IsLiveDepositStatus(a.Status))
                .Select(a => a.FdAccountID)
                .ToList();
            var closedLiabilityDebitsByAccount = new Dictionary<int, decimal>();
            if (nonLiveLegacyIds.Count > 0)
            {
                var liabByAcc = accounts.ToDictionary(c => c.FdAccountID, c => c.FdLiabilityLedgerID ?? 0);
                var accNoById = accounts.ToDictionary(c => c.FdAccountID, c => c.AccountNo ?? string.Empty);
                for (int i = 0; i < nonLiveLegacyIds.Count; i += 1000)
                {
                    var chunk = nonLiveLegacyIds.Skip(i).Take(1000).ToList();
                    var closeTxs = await db.FdTransactions.AsNoTracking()
                        .Include(t => t.Voucher)
                            .ThenInclude(v => v!.VoucherDetails)
                        .Where(t => chunk.Contains(t.FdAccountID) &&
                                    t.TransactionType != null &&
                                    ClosureOrRenewalTxTypes.Contains(t.TransactionType))
                        .ToListAsync();

                    var hijackedChunkIds = closeTxs
                        .Where(t => t.Voucher == null || FdInterestSettlementHelper.IsOpeningMigrationVoucherNo(t.Voucher.VoucherNo, t.Voucher.VoucherType))
                        .Select(t => t.FdAccountID)
                        .Distinct()
                        .ToList();
                    var fbClosureByAcc = await ResolveFallbackClosureVouchersByAccountAsync(db, hijackedChunkIds, accNoById);

                    foreach (var grp in closeTxs.GroupBy(t => t.FdAccountID))
                    {
                        var approvedVouchers = grp
                            .Select(t => (t.Voucher != null && !FdInterestSettlementHelper.IsOpeningMigrationVoucherNo(t.Voucher.VoucherNo, t.Voucher.VoucherType))
                                ? t.Voucher
                                : (fbClosureByAcc.TryGetValue(grp.Key, out var fb) ? fb : null))
                            .Where(v => v != null && !IsNonApprovedVoucherStatus(v.Status))
                            .ToList();
                        int liabLedgerId = liabByAcc.GetValueOrDefault(grp.Key);
                        if (liabLedgerId > 0 && approvedVouchers.Count > 0)
                        {
                            decimal maxDr = 0m;
                            foreach (var vch in approvedVouchers)
                            {
                                if (vch?.VoucherDetails != null)
                                {
                                    decimal dr = vch.VoucherDetails
                                        .Where(vd => vd.LedgerID == liabLedgerId && vd.DrCr == "Dr")
                                        .Sum(vd => vd.Amount);
                                    if (dr > maxDr) maxDr = dr;
                                }
                            }
                            if (maxDr > 0m) closedLiabilityDebitsByAccount[grp.Key] = maxDr;
                        }
                    }
                }
            }

            // Aggregate verified, live-voucher-backed post-migration interest (FdInterestAccruals + FdTransactions fallback)
            // aligned to Voucher.VoucherDate <= targetAsOfDate and matching BranchLedgerBalanceHelper status rules.
            DateTime cutoffEnd = targetAsOfDate.Date.AddDays(1);
            var provisionAccrualMap = new Dictionary<int, decimal>();
            var principalCapAccrualMap = new Dictionary<int, decimal>();
            var latestAccrualDateMap = new Dictionary<int, DateTime>();
            var liabLedgerByAccId = accounts.ToDictionary(a => a.FdAccountID, a => a.FdLiabilityLedgerID ?? 0);

            for (int i = 0; i < targetIds.Count; i += 1000)
            {
                var chunk = targetIds.Skip(i).Take(1000).ToList();

                var rawAccruals = await db.FdInterestAccruals.AsNoTracking()
                    .Where(ia => chunk.Contains(ia.FdAccountID) && ia.IsPosted)
                    .Select(ia => new { ia.FdAccountID, ia.VoucherID, ia.InterestAmount, ia.PostingTarget, ia.AccrualDate })
                    .ToListAsync();

                var rawIntTxs = await db.FdTransactions.AsNoTracking()
                    .Where(t => chunk.Contains(t.FdAccountID) &&
                                (t.TransactionType == "Accrual" || t.TransactionType == "Interest_Capitalized"))
                    .Select(t => new { t.FdAccountID, t.VoucherID, t.TransactionType, t.TransactionDate, t.Amount })
                    .ToListAsync();

                var allVchIds = rawAccruals.Where(x => x.VoucherID > 0).Select(x => x.VoucherID)
                    .Concat(rawIntTxs.Where(x => x.VoucherID > 0).Select(x => x.VoucherID))
                    .Distinct()
                    .ToList();

                var liveVoucherMetaMap = new Dictionary<int, (string VoucherNo, DateTime VoucherDate, string? Status)>();
                var vchCreditedLedgersMap = new Dictionary<int, HashSet<int>>();
                if (allVchIds.Count > 0)
                {
                    var vchRows = await db.Vouchers.AsNoTracking()
                        .Where(v => allVchIds.Contains(v.VoucherID))
                        .Select(v => new { v.VoucherID, v.VoucherNo, v.VoucherDate, v.Status })
                        .ToListAsync();

                    foreach (var v in vchRows)
                    {
                        liveVoucherMetaMap[v.VoucherID] = (v.VoucherNo ?? string.Empty, v.VoucherDate.Date, v.Status);
                    }

                    // For any accrual with missing/blank PostingTarget, inspect VoucherDetails Cr ledgers to classify accurately
                    var blankTargetVchIds = rawAccruals
                        .Where(a => a.VoucherID > 0 && string.IsNullOrWhiteSpace(a.PostingTarget) && liveVoucherMetaMap.ContainsKey(a.VoucherID))
                        .Select(a => a.VoucherID)
                        .Distinct()
                        .ToList();
                    if (blankTargetVchIds.Count > 0)
                    {
                        var crRows = await db.VoucherDetails.AsNoTracking()
                            .Where(vd => blankTargetVchIds.Contains(vd.VoucherID) && vd.DrCr == "Cr")
                            .Select(vd => new { vd.VoucherID, vd.LedgerID })
                            .ToListAsync();
                        foreach (var cr in crRows)
                        {
                            if (!vchCreditedLedgersMap.TryGetValue(cr.VoucherID, out var set))
                            {
                                set = new HashSet<int>();
                                vchCreditedLedgersMap[cr.VoucherID] = set;
                            }
                            set.Add(cr.LedgerID);
                        }
                    }
                }

                var countedAccountVoucherPairs = new HashSet<(int FdAccountID, int VoucherID)>();

                // 1. Primary source: FdInterestAccruals (excluding orphaned deleted vouchers, non-approved vouchers & closure vouchers)
                foreach (var row in rawAccruals)
                {
                    DateTime effectiveDt;
                    if (row.VoucherID > 0)
                    {
                        if (!liveVoucherMetaMap.TryGetValue(row.VoucherID, out var vMeta))
                            continue; // Orphaned accrual whose voucher was deleted — NEVER count in OB!
                        if (IsNonApprovedVoucherStatus(vMeta.Status))
                            continue;
                        if (FdInterestSettlementHelper.IsClosureOrRenewalVoucherNo(vMeta.VoucherNo))
                            continue;
                        effectiveDt = vMeta.VoucherDate;
                    }
                    else
                    {
                        effectiveDt = row.AccrualDate.Date;
                    }

                    if (effectiveDt >= cutoffEnd)
                        continue;

                    bool isPrincipalTarget;
                    if (string.Equals(row.PostingTarget, "Principal", StringComparison.OrdinalIgnoreCase))
                    {
                        isPrincipalTarget = true;
                    }
                    else if (string.Equals(row.PostingTarget, "Provision", StringComparison.OrdinalIgnoreCase))
                    {
                        isPrincipalTarget = false;
                    }
                    else
                    {
                        int accLiabLedger = liabLedgerByAccId.GetValueOrDefault(row.FdAccountID);
                        isPrincipalTarget = accLiabLedger > 0 &&
                                            row.VoucherID > 0 &&
                                            vchCreditedLedgersMap.TryGetValue(row.VoucherID, out var crSet) &&
                                            crSet.Contains(accLiabLedger);
                    }

                    if (isPrincipalTarget)
                    {
                        principalCapAccrualMap[row.FdAccountID] = principalCapAccrualMap.GetValueOrDefault(row.FdAccountID) + row.InterestAmount;
                    }
                    else
                    {
                        provisionAccrualMap[row.FdAccountID] = provisionAccrualMap.GetValueOrDefault(row.FdAccountID) + row.InterestAmount;
                    }

                    if (row.VoucherID > 0)
                    {
                        countedAccountVoucherPairs.Add((row.FdAccountID, row.VoucherID));
                    }

                    if (!latestAccrualDateMap.TryGetValue(row.FdAccountID, out var prevDt) || effectiveDt > prevDt)
                    {
                        latestAccrualDateMap[row.FdAccountID] = effectiveDt;
                    }
                }

                // 2. Fallback source: Approved non-opening, non-closure FdTransactions not already counted via FdInterestAccruals
                foreach (var tx in rawIntTxs)
                {
                    if (tx.VoucherID <= 0)
                        continue; // Voucherless legacy opening rows are already represented by FdAccount.LegacyAccruedInt
                    if (countedAccountVoucherPairs.Contains((tx.FdAccountID, tx.VoucherID)))
                        continue;
                    if (!liveVoucherMetaMap.TryGetValue(tx.VoucherID, out var vMeta))
                        continue; // Deleted voucher
                    if (IsNonApprovedVoucherStatus(vMeta.Status))
                        continue;
                    if (vMeta.VoucherNo.StartsWith("JV-FD-OP-", StringComparison.OrdinalIgnoreCase))
                        continue; // Migration opening voucher already counted via LegacyAccruedInt
                    if (FdInterestSettlementHelper.IsClosureOrRenewalVoucherNo(vMeta.VoucherNo))
                        continue;

                    DateTime effectiveDt = vMeta.VoucherDate;
                    if (effectiveDt >= cutoffEnd)
                        continue;

                    if (string.Equals(tx.TransactionType, "Interest_Capitalized", StringComparison.OrdinalIgnoreCase))
                    {
                        principalCapAccrualMap[tx.FdAccountID] = principalCapAccrualMap.GetValueOrDefault(tx.FdAccountID) + tx.Amount;
                    }
                    else
                    {
                        provisionAccrualMap[tx.FdAccountID] = provisionAccrualMap.GetValueOrDefault(tx.FdAccountID) + tx.Amount;
                    }

                    if (!latestAccrualDateMap.TryGetValue(tx.FdAccountID, out var prevDt) || effectiveDt > prevDt)
                    {
                        latestAccrualDateMap[tx.FdAccountID] = effectiveDt;
                    }
                }
            }

            var results = new List<FdOpeningSnapshotRow>(accounts.Count);
            foreach (var f in accounts)
            {
                bool isCompound = FdOpeningBalanceSyncHelper.IsCompoundCapitalizedMethod(f.PostingMethod);
                string liveStatus = string.IsNullOrWhiteSpace(f.Status) ? "Active" : f.Status.Trim();
                bool isLive = FdDepositQueryHelper.IsLiveDepositStatus(liveStatus);
                decimal depAmt = Math.Round(f.DepositAmount, 2, MidpointRounding.AwayFromZero);
                decimal legacyInt = f.IsLegacyAccount ? Math.Round(Math.Max(0m, f.LegacyAccruedInt), 2, MidpointRounding.AwayFromZero) : 0m;

                // Honor pre-v2.6.50 compound closure split for closed legacy accounts
                if (isCompound &&
                    f.IsLegacyAccount &&
                    !isLive &&
                    legacyInt > 0m &&
                    closedLiabilityDebitsByAccount.TryGetValue(f.FdAccountID, out decimal closedLiabDr) &&
                    closedLiabDr < depAmt + legacyInt - 0.01m)
                {
                    isCompound = false;
                }

                decimal postProvisionInt = Math.Round(provisionAccrualMap.GetValueOrDefault(f.FdAccountID), 2, MidpointRounding.AwayFromZero);
                decimal postPrincipalCapInt = Math.Round(principalCapAccrualMap.GetValueOrDefault(f.FdAccountID), 2, MidpointRounding.AwayFromZero);

                decimal legacyCapInt = isCompound ? legacyInt : 0m;
                decimal legacyProvInt = isCompound ? 0m : legacyInt;

                decimal capitalizedIntPart = Math.Round(legacyCapInt + postPrincipalCapInt, 2, MidpointRounding.AwayFromZero);
                decimal provisionIntPart = Math.Round(legacyProvInt + postProvisionInt, 2, MidpointRounding.AwayFromZero);
                decimal totalAccruedAsOf = Math.Round(capitalizedIntPart + provisionIntPart, 2, MidpointRounding.AwayFromZero);
                decimal capTotal = Math.Round(depAmt + capitalizedIntPart, 2, MidpointRounding.AwayFromZero);

                string statusAsOf = ComputeStatusAsOf(liveStatus, f.MaturityDate, targetAsOfDate.Date);
                decimal currentBal = isLive ? capTotal : 0m;

                DateTime? lastIntDate = f.LastInterestPostingDate;
                if (latestAccrualDateMap.TryGetValue(f.FdAccountID, out var accDt) && (!lastIntDate.HasValue || accDt > lastIntDate.Value))
                {
                    lastIntDate = accDt;
                }

                results.Add(new FdOpeningSnapshotRow
                {
                    FdAccountID = f.FdAccountID,
                    RawAccountNo = f.AccountNo,
                    AccountNo = AccountNumberHelper.Format14Digit(f.AccountNo),
                    LegacyAccountNo = ResolveLegacyAccountNo(f.LegacyAccountNumber, f.ReceiptNo, f.LegacyAccountId),
                    CifNo = f.CifNo,
                    CustomerName = FormatCustomerName(f.FirstName, f.MiddleName, f.LastName),
                    BranchName = f.BranchName,
                    FdSchemeID = f.FdSchemeID,
                    SchemeCode = f.SchemeCode.Trim(),
                    SchemeName = string.IsNullOrWhiteSpace(f.SchemeName) ? "मुदत ठेव योजना" : f.SchemeName.Trim(),
                    PostingMethod = string.IsNullOrWhiteSpace(f.PostingMethod) ? "On Principal" : f.PostingMethod.Trim(),
                    IsCompound = isCompound,
                    OpeningDate = f.OpeningDate,
                    MaturityDate = f.MaturityDate,
                    LastInterestPostingDate = lastIntDate,
                    InterestRate = f.InterestRate,
                    DepositAmount = depAmt,
                    CapitalizedInterest = capitalizedIntPart,
                    ProvisionInterest = provisionIntPart,
                    AccruedInterest = totalAccruedAsOf,
                    CapitalizedTotal = capTotal,
                    CurrentBalance = currentBal,
                    MaturityAmount = f.MaturityAmount > 0 ? Math.Round(f.MaturityAmount, 2, MidpointRounding.AwayFromZero) : Math.Round(depAmt + totalAccruedAsOf, 2, MidpointRounding.AwayFromZero),
                    StatusAsOf = statusAsOf,
                    CurrentStatus = liveStatus,
                    ExitDate = snapExitDateById.TryGetValue(f.FdAccountID, out var sExDt) ? sExDt : null
                });
            }

            return results
                .OrderBy(r => ExtractSortKey(r.RawAccountNo))
                .ThenBy(r => r.RawAccountNo, StringComparer.OrdinalIgnoreCase)
                .ThenBy(r => r.FdAccountID)
                .ToList();
        }

        public static async Task<Dictionary<int, Voucher>> ResolveFallbackClosureVouchersByAccountAsync(
            AppDbContext db,
            List<int> accountIds,
            IReadOnlyDictionary<int, string> accNoById)
        {
            var result = new Dictionary<int, Voucher>();
            if (accountIds == null || accountIds.Count == 0) return result;

            var closureCandidates = await db.Vouchers.AsNoTracking()
                .Include(v => v.VoucherDetails)
                .Where(v => v.Status != "Rejected" &&
                            v.Status != "Cancelled" &&
                            v.VoucherNo != null &&
                            !v.VoucherNo.StartsWith("JV-FD-OP-") &&
                            !v.VoucherNo.StartsWith("REC-FD-OP-") &&
                            (v.VoucherNo.Contains("-FD-CLOSE-") ||
                             v.VoucherNo.Contains("-FD-PRECLOSE-") ||
                             v.VoucherNo.Contains("-FD-REN-") ||
                             v.VoucherNo.Contains("-FD-AUTOREN-")))
                .OrderByDescending(v => v.VoucherDate)
                .ThenByDescending(v => v.VoucherID)
                .ToListAsync();

            if (closureCandidates.Count == 0) return result;

            foreach (int accId in accountIds)
            {
                if (!accNoById.TryGetValue(accId, out string? rawAccNo) || string.IsNullOrWhiteSpace(rawAccNo))
                    continue;
                string cleanAcc = rawAccNo.Trim();
                string digitsAcc = cleanAcc.Replace("-", "");

                var match = closureCandidates.FirstOrDefault(v =>
                    (v.VoucherNo != null && (
                        v.VoucherNo.Contains(cleanAcc, StringComparison.OrdinalIgnoreCase) ||
                        (digitsAcc.Length >= 10 && v.VoucherNo.Replace("-", "").Contains(digitsAcc, StringComparison.OrdinalIgnoreCase)))) ||
                    (v.Narration != null && v.Narration.Contains(cleanAcc, StringComparison.OrdinalIgnoreCase)));

                if (match != null)
                {
                    result[accId] = match;
                }
            }

            return result;
        }
    }
}
