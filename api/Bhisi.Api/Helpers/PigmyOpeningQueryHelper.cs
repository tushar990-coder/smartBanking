using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace Bhisi.Api.Helpers
{
    public sealed class PigmyOpeningSnapshotRow
    {
        public int PigmyAccountID { get; set; }
        public string RawAccountNo { get; set; } = string.Empty;
        public string AccountNo { get; set; } = string.Empty;
        public string LegacyAccountNo { get; set; } = string.Empty;
        public string CifNo { get; set; } = string.Empty;
        public string CustomerName { get; set; } = string.Empty;
        public string BranchName { get; set; } = "मुख्य शाखा";
        public int AgentId { get; set; }
        public string AgentName { get; set; } = "-";
        public int PigmySchemeID { get; set; }
        public string SchemeCode { get; set; } = string.Empty;
        public string SchemeName { get; set; } = "पिग्मी योजना";
        public string InterestPostingMethod { get; set; } = "CapitalizeToPrincipal";
        public DateTime OpeningDate { get; set; }
        public DateTime MaturityDate { get; set; }
        public DateTime AsOfDate { get; set; }
        public decimal DailyDepositAmount { get; set; }
        public decimal InterestRate { get; set; }
        public decimal OpeningBalance { get; set; }
        public decimal CapitalizedInterest { get; set; }
        public decimal OpeningPayableInterest { get; set; }
        public decimal CurrentBalance { get; set; }
        public bool IsPostedToLedger { get; set; }
        public string StatusAsOf { get; set; } = "Active";
        public string CurrentStatus { get; set; } = "Active";
        public DateTime? ExitDate { get; set; }
    }

    /// <summary>
    /// Single-source-of-truth query and GL reconciliation helper for Pigmy Deposit Opening Balances
    /// across Initial OB mode, Multi-Year / Custom As-Of mode, and GL opening syncs.
    /// </summary>
    public static class PigmyOpeningQueryHelper
    {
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
            string? oldAccountNo,
            string? previousAccountNo,
            int? legacyAccountId)
        {
            if (!string.IsNullOrWhiteSpace(legacyAccountNumber)) return legacyAccountNumber.Trim();
            if (!string.IsNullOrWhiteSpace(oldAccountNo)) return oldAccountNo.Trim();
            if (!string.IsNullOrWhiteSpace(previousAccountNo)) return previousAccountNo.Trim();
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

        /// <summary>
        /// Returns the latest approved (or voucher-less legacy) closure date per PigmyAccountID.
        /// Ignores closures whose linked Voucher is Pending, Unapproved, Draft, Rejected, or Cancelled.
        /// </summary>
        public static async Task<Dictionary<int, DateTime>> GetApprovedClosureDateMapAsync(AppDbContext db)
        {
            var rows = await db.PigmyAccountClosures.AsNoTracking()
                .Select(c => new
                {
                    c.PigmyAccountID,
                    ClosureDate = c.ClosureDate.Date,
                    c.VoucherID,
                    c.VoucherNo,
                    VoucherStatus = c.Voucher != null ? c.Voucher.Status : null
                })
                .ToListAsync();

            if (rows.Count == 0) return new Dictionary<int, DateTime>();

            var unresolvedVoucherNos = rows
                .Where(r => string.IsNullOrWhiteSpace(r.VoucherStatus) && !string.IsNullOrWhiteSpace(r.VoucherNo))
                .Select(r => r.VoucherNo!.Trim())
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToList();

            var voucherStatusByNo = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            if (unresolvedVoucherNos.Count > 0)
            {
                for (int i = 0; i < unresolvedVoucherNos.Count; i += 1000)
                {
                    var chunk = unresolvedVoucherNos.Skip(i).Take(1000).ToList();
                    var vRows = await db.Vouchers.AsNoTracking()
                        .Where(v => v.VoucherNo != null && chunk.Contains(v.VoucherNo))
                        .Select(v => new { v.VoucherNo, v.Status })
                        .ToListAsync();
                    foreach (var v in vRows)
                    {
                        if (!string.IsNullOrWhiteSpace(v.VoucherNo) && !string.IsNullOrWhiteSpace(v.Status))
                            voucherStatusByNo[v.VoucherNo.Trim()] = v.Status.Trim();
                    }
                }
            }

            var result = new Dictionary<int, DateTime>();
            foreach (var r in rows)
            {
                string? effectiveStatus = r.VoucherStatus;
                if (string.IsNullOrWhiteSpace(effectiveStatus) && !string.IsNullOrWhiteSpace(r.VoucherNo))
                {
                    voucherStatusByNo.TryGetValue(r.VoucherNo.Trim(), out effectiveStatus);
                }

                if (IsNonApprovedVoucherStatus(effectiveStatus))
                    continue;

                if (!result.TryGetValue(r.PigmyAccountID, out var existingDt) || r.ClosureDate > existingDt)
                {
                    result[r.PigmyAccountID] = r.ClosureDate;
                }
            }

            return result;
        }

        private static async Task<HashSet<string>> GetNonApprovedVoucherNosAsync(
            AppDbContext db,
            IEnumerable<string?> referenceIds)
        {
            var distinctRefs = referenceIds
                .Where(r => !string.IsNullOrWhiteSpace(r) && !string.Equals(r.Trim(), "SYS-OP-BAL", StringComparison.OrdinalIgnoreCase))
                .Select(r => r!.Trim())
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToList();

            var nonApproved = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            if (distinctRefs.Count == 0) return nonApproved;

            for (int i = 0; i < distinctRefs.Count; i += 1000)
            {
                var chunk = distinctRefs.Skip(i).Take(1000).ToList();
                var vRows = await db.Vouchers.AsNoTracking()
                    .Where(v => v.VoucherNo != null && chunk.Contains(v.VoucherNo))
                    .Select(v => new { v.VoucherNo, v.Status })
                    .ToListAsync();
                foreach (var v in vRows)
                {
                    if (!string.IsNullOrWhiteSpace(v.VoucherNo) && IsNonApprovedVoucherStatus(v.Status))
                    {
                        nonApproved.Add(v.VoucherNo.Trim());
                    }
                }
            }

            return nonApproved;
        }

        private static string ComputeStatusAsOf(string? liveStatus, DateTime maturityDate, DateTime cutoffDate)
        {
            string normalized = string.IsNullOrWhiteSpace(liveStatus) ? "Active" : liveStatus.Trim();
            if (string.Equals(normalized, "Closed", StringComparison.OrdinalIgnoreCase))
            {
                return (maturityDate != default && maturityDate.Date <= cutoffDate.Date) ? "Matured" : "Active";
            }
            return normalized;
        }

        /// <summary>
        /// Resolves all Pigmy liability GL Ledger IDs from PigmySchemes, with automatic fallback to
        /// default Pigmy ledgers when any scheme has PigmyLiabilityLedgerID == null.
        /// </summary>
        public static async Task<List<int>> ResolvePigmyLiabilityLedgerIdsAsync(AppDbContext db)
        {
            var schemesMeta = await db.PigmySchemes.AsNoTracking()
                .Select(s => new { s.PigmySchemeID, s.PigmyLiabilityLedgerID })
                .ToListAsync();

            var ledgerIds = schemesMeta
                .Where(s => s.PigmyLiabilityLedgerID.HasValue && s.PigmyLiabilityLedgerID.Value > 0)
                .Select(s => s.PigmyLiabilityLedgerID!.Value)
                .Distinct()
                .ToList();

            bool hasUnmappedScheme = schemesMeta.Count == 0 ||
                schemesMeta.Any(s => !s.PigmyLiabilityLedgerID.HasValue || s.PigmyLiabilityLedgerID.Value <= 0);

            if (hasUnmappedScheme || ledgerIds.Count == 0)
            {
                var allGroups = await db.AccountGroups.AsNoTracking().ToListAsync();
                var candidates = await db.Ledgers.AsNoTracking()
                    .Select(l => new { l.LedgerID, l.LedgerName, l.AccountType, l.GroupID })
                    .ToListAsync();

                foreach (var c in candidates)
                {
                    string? rootNat = allGroups.Count > 0
                        ? BranchLedgerBalanceHelper.ResolveGroupRootNature(c.GroupID, allGroups)
                        : null;
                    if (IsPigmyDepositLiabilityLedger(c.LedgerName, c.AccountType, rootNat) && !ledgerIds.Contains(c.LedgerID))
                    {
                        ledgerIds.Add(c.LedgerID);
                    }
                }
            }

            return ledgerIds;
        }

        public static async Task<List<int>> ResolvePigmyPayableLedgerIdsAsync(AppDbContext db)
        {
            var schemes = await db.PigmySchemes.AsNoTracking()
                .Select(s => s.InterestPayableLedgerID)
                .ToListAsync();

            var ids = schemes
                .Where(id => id.HasValue && id.Value > 0)
                .Select(id => id!.Value)
                .Distinct()
                .ToList();

            if (schemes.Count == 0 || schemes.Any(id => !id.HasValue || id.Value <= 0))
            {
                var allGroups = await db.AccountGroups.AsNoTracking().ToListAsync();
                var candidates = await db.Ledgers.AsNoTracking()
                    .Select(l => new { l.LedgerID, l.LedgerName, l.GroupID })
                    .ToListAsync();

                foreach (var l in candidates)
                {
                    string name = (l.LedgerName ?? string.Empty).Trim();
                    if (name.Length == 0) continue;

                    string rootNat = allGroups.Count > 0
                        ? BranchLedgerBalanceHelper.ResolveGroupRootNature(l.GroupID, allGroups)
                        : "Liabilities";
                    if (!string.Equals(rootNat, "Liabilities", StringComparison.OrdinalIgnoreCase)) continue;

                    bool hasPayable = name.Contains("देणे") || name.Contains("देय") || name.Contains("तरतूद") ||
                                      name.Contains("Payable", StringComparison.OrdinalIgnoreCase);
                    bool hasPigmy = name.Contains("पिग्मी") || name.Contains("पिग्मि") ||
                                    name.Contains("Pigmy", StringComparison.OrdinalIgnoreCase);
                    bool hasInterest = name.Contains("व्याज") || name.Contains("Interest", StringComparison.OrdinalIgnoreCase);

                    if (hasPayable && hasPigmy && hasInterest && !ids.Contains(l.LedgerID))
                    {
                        ids.Add(l.LedgerID);
                    }
                }
            }

            return ids;
        }

        public static bool IsPigmyDepositLiabilityLedger(string? ledgerName, string? accountType, string? rootNature = null)
        {
            if (!string.IsNullOrWhiteSpace(rootNature) &&
                !string.Equals(rootNature, "Liabilities", StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }

            string accType = (accountType ?? string.Empty).Trim();
            if (accType.Equals("Expense", StringComparison.OrdinalIgnoreCase) ||
                accType.Equals("Expenses", StringComparison.OrdinalIgnoreCase) ||
                accType.Equals("Income", StringComparison.OrdinalIgnoreCase) ||
                accType.Equals("Loan", StringComparison.OrdinalIgnoreCase) ||
                accType.Equals("Asset", StringComparison.OrdinalIgnoreCase) ||
                accType.Equals("Assets", StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }

            string lname = (ledgerName ?? string.Empty).Trim();
            if (lname.Contains("व्याज") ||
                lname.Contains("देणे") ||
                lname.Contains("देय") ||
                lname.Contains("तरतूद") ||
                lname.Contains("कमिशन") ||
                lname.Contains("खर्च") ||
                lname.Contains("एजंट") ||
                lname.Contains("अनामत") ||
                lname.Contains("कर्ज") ||
                lname.Contains("तारण") ||
                lname.Contains("दंड") ||
                lname.Contains("Interest", StringComparison.OrdinalIgnoreCase) ||
                lname.Contains("Commission", StringComparison.OrdinalIgnoreCase) ||
                lname.Contains("Payable", StringComparison.OrdinalIgnoreCase) ||
                lname.Contains("Expense", StringComparison.OrdinalIgnoreCase) ||
                lname.Contains("Loan", StringComparison.OrdinalIgnoreCase) ||
                lname.Contains("Penalty", StringComparison.OrdinalIgnoreCase) ||
                lname.Contains("Receivable", StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }

            if (accType.Equals("Pigmy", StringComparison.OrdinalIgnoreCase) ||
                accType.Equals("PigmyDeposit", StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }

            if (lname.Length == 0) return false;

            return lname.Contains("पिग्मी") ||
                   lname.Contains("पिग्मि") ||
                   lname.Contains("Pigmy", StringComparison.OrdinalIgnoreCase);
        }

        private static string NormalizePostingMethod(string? method)
        {
            return string.Equals(method?.Trim(), "ProvisionToPayable", StringComparison.OrdinalIgnoreCase)
                ? "ProvisionToPayable"
                : "CapitalizeToPrincipal";
        }

        private sealed class ApprovedInterestLogLight
        {
            public int PigmyAccountId { get; set; }
            public DateTime CalcDate { get; set; }
            public decimal Amount { get; set; }
            public bool IsPayable { get; set; }
        }

        private static async Task<Dictionary<int, List<ApprovedInterestLogLight>>> GetApprovedInterestLogsUpToAsync(
            AppDbContext db,
            List<int> accountIds,
            DateTime cutoffEnd)
        {
            var map = new Dictionary<int, List<ApprovedInterestLogLight>>();
            if (accountIds.Count == 0) return map;

            for (int i = 0; i < accountIds.Count; i += 1000)
            {
                var chunk = accountIds.Skip(i).Take(1000).ToList();
                var logs = await db.PigmyInterestLogs.AsNoTracking()
                    .Where(l => chunk.Contains(l.PigmyAccountId) &&
                                l.Status != "CANCELLED" &&
                                l.CalculationDate < cutoffEnd)
                    .Select(l => new
                    {
                        l.PigmyAccountId,
                        l.CalculationDate,
                        l.InterestAmount,
                        l.PostingTarget,
                        VoucherStatus = l.Voucher != null ? l.Voucher.Status : null
                    })
                    .ToListAsync();

                foreach (var l in logs)
                {
                    if (IsNonApprovedVoucherStatus(l.VoucherStatus)) continue;
                    bool isPayable = string.Equals(l.PostingTarget?.Trim(), "Payable", StringComparison.OrdinalIgnoreCase);
                    if (!map.TryGetValue(l.PigmyAccountId, out var list))
                    {
                        list = new List<ApprovedInterestLogLight>();
                        map[l.PigmyAccountId] = list;
                    }
                    list.Add(new ApprovedInterestLogLight
                    {
                        PigmyAccountId = l.PigmyAccountId,
                        CalcDate = l.CalculationDate.Date,
                        Amount = l.InterestAmount,
                        IsPayable = isPayable
                    });
                }
            }

            return map;
        }

        /// <summary>
        /// Initial Opening Balance mode (e.g., 31/03/2026 baseline FY).
        /// Reads latest PigmyOpeningBalances per account, includes pre-cutoff regular accounts with
        /// approved pre-cutoff PigmyTransactions when missing from PigmyOpeningBalances, excludes
        /// pre-cutoff closures & zero balances, and computes historical StatusAsOf vs CurrentStatus.
        /// </summary>
        public static async Task<List<PigmyOpeningSnapshotRow>> GetInitialOpeningSnapshotsAsync(
            AppDbContext db,
            int? effBranchId,
            DateTime initialCutoffDate)
        {
            var approvedClosureMap = await GetApprovedClosureDateMapAsync(db);

            var baseQ = db.PigmyOpeningBalances.AsNoTracking().AsQueryable();
            if (effBranchId.HasValue && effBranchId.Value > 0)
                baseQ = baseQ.Where(p => p.PigmyAccount != null && p.PigmyAccount.BranchID == effBranchId.Value);

            var allRawObs = await baseQ
                .Select(p => new
                {
                    p.PigmyAccountID,
                    p.PigmyOpeningBalanceID,
                    AccountNo = p.PigmyAccount != null ? p.PigmyAccount.AccountNo : "",
                    LegacyAccountNumber = p.PigmyAccount != null ? p.PigmyAccount.LegacyAccountNumber : null,
                    OldAccountNo = p.PigmyAccount != null ? p.PigmyAccount.OldAccountNo : null,
                    PreviousAccountNo = p.PigmyAccount != null ? p.PigmyAccount.PreviousAccountNo : null,
                    LegacyAccountId = p.PigmyAccount != null ? p.PigmyAccount.LegacyAccountId : null,
                    CifNo = p.PigmyAccount != null && p.PigmyAccount.Customer != null ? p.PigmyAccount.Customer.CIFNo : "",
                    FirstName = p.PigmyAccount != null && p.PigmyAccount.Customer != null ? p.PigmyAccount.Customer.FirstName : "",
                    MiddleName = p.PigmyAccount != null && p.PigmyAccount.Customer != null ? p.PigmyAccount.Customer.MiddleName : "",
                    LastName = p.PigmyAccount != null && p.PigmyAccount.Customer != null ? p.PigmyAccount.Customer.LastName : "",
                    BranchName = p.PigmyAccount != null && p.PigmyAccount.Branch != null ? p.PigmyAccount.Branch.BranchName : "मुख्य शाखा",
                    AgentId = p.PigmyAccount != null ? p.PigmyAccount.PigmyAgentID : 0,
                    AgentName = p.PigmyAccount != null && p.PigmyAccount.PigmyAgent != null ? p.PigmyAccount.PigmyAgent.AgentName : "-",
                    PigmySchemeID = p.PigmyAccount != null ? p.PigmyAccount.PigmySchemeID : 0,
                    SchemeCode = p.PigmyAccount != null && p.PigmyAccount.PigmyScheme != null ? p.PigmyAccount.PigmyScheme.SchemeCode : "",
                    SchemeName = p.PigmyAccount != null && p.PigmyAccount.PigmyScheme != null ? p.PigmyAccount.PigmyScheme.SchemeName : "पिग्मी योजना",
                    InterestPostingMethod = p.PigmyAccount != null && p.PigmyAccount.PigmyScheme != null ? p.PigmyAccount.PigmyScheme.InterestPostingMethod : "CapitalizeToPrincipal",
                    OpeningDate = p.PigmyAccount != null ? p.PigmyAccount.OpeningDate : p.AsOfDate,
                    MaturityDate = p.PigmyAccount != null ? p.PigmyAccount.MaturityDate : default,
                    DailyDepositAmount = p.PigmyAccount != null ? p.PigmyAccount.DailyDepositAmount : 0m,
                    InterestRate = p.PigmyAccount != null ? p.PigmyAccount.InterestRate : 0m,
                    p.AsOfDate,
                    p.MigratedBalanceAmount,
                    p.OpeningPayableInterest,
                    CurrentBalance = p.PigmyAccount != null ? p.PigmyAccount.TotalDepositedAmount : 0m,
                    p.IsPostedToLedger,
                    Status = p.PigmyAccount != null ? p.PigmyAccount.Status : "Active"
                })
                .ToListAsync();

            var latestObs = allRawObs
                .GroupBy(p => p.PigmyAccountID)
                .Select(g => g.OrderByDescending(x => x.PigmyOpeningBalanceID).First())
                .ToList();

            var obAccIds = new HashSet<int>(latestObs.Select(x => x.PigmyAccountID));

            DateTime maxObCutoffEnd = latestObs.Count > 0
                ? latestObs.Select(p => (p.AsOfDate.Date > initialCutoffDate.Date ? p.AsOfDate.Date : initialCutoffDate.Date).AddDays(1)).Max()
                : initialCutoffDate.Date.AddDays(1);
            var obInterestLogsMap = await GetApprovedInterestLogsUpToAsync(db, latestObs.Select(x => x.PigmyAccountID).ToList(), maxObCutoffEnd);

            // Detect closed accounts WITHOUT a PigmyAccountClosures record whose pre-cutoff transactions settled to ₹0
            var closedWithoutClosureRecIds = latestObs
                .Where(p => string.Equals(p.Status, "Closed", StringComparison.OrdinalIgnoreCase) &&
                            !approvedClosureMap.ContainsKey(p.PigmyAccountID))
                .Select(p => p.PigmyAccountID)
                .ToList();

            var preCutoffDrSettledIds = new HashSet<int>();
            if (closedWithoutClosureRecIds.Count > 0)
            {
                DateTime maxCheckEnd = latestObs
                    .Where(p => closedWithoutClosureRecIds.Contains(p.PigmyAccountID))
                    .Select(p => (p.AsOfDate.Date > initialCutoffDate.Date ? p.AsOfDate.Date : initialCutoffDate.Date).AddDays(1))
                    .DefaultIfEmpty(initialCutoffDate.Date.AddDays(1))
                    .Max();

                var closedTxs = await db.PigmyTransactions.AsNoTracking()
                    .Where(t => closedWithoutClosureRecIds.Contains(t.PigmyAccountID) && t.TransactionDate < maxCheckEnd)
                    .Select(t => new { t.PigmyAccountID, t.TransactionDate, t.TransactionType, t.CrAmount, t.DrAmount, t.ReferenceId })
                    .ToListAsync();
                var nonApprovedClosedRefs = await GetNonApprovedVoucherNosAsync(db, closedTxs.Select(t => t.ReferenceId));

                var obByAcc = latestObs.ToDictionary(x => x.PigmyAccountID);
                foreach (var grp in closedTxs.GroupBy(t => t.PigmyAccountID))
                {
                    var ob = obByAcc[grp.Key];
                    DateTime accCutoff = ob.AsOfDate.Date > initialCutoffDate.Date ? ob.AsOfDate.Date : initialCutoffDate.Date;
                    var validUpTo = grp
                        .Where(t => t.TransactionDate.Date <= accCutoff &&
                                    (string.IsNullOrWhiteSpace(t.ReferenceId) || !nonApprovedClosedRefs.Contains(t.ReferenceId.Trim())))
                        .ToList();

                    bool hadPreCutoffWithdrawal = validUpTo.Any(t => t.DrAmount > 0m);
                    if (hadPreCutoffWithdrawal)
                    {
                        decimal net = validUpTo.Sum(t => t.CrAmount - t.DrAmount);
                        if (net <= 0.01m) preCutoffDrSettledIds.Add(grp.Key);
                    }
                }
            }

            var results = new List<PigmyOpeningSnapshotRow>();
            foreach (var p in latestObs)
            {
                decimal obAmt = Math.Round(p.MigratedBalanceAmount, 2, MidpointRounding.AwayFromZero);
                decimal obPayable = Math.Round(p.OpeningPayableInterest, 2, MidpointRounding.AwayFromZero);
                DateTime accCutoff = p.AsOfDate.Date > initialCutoffDate.Date ? p.AsOfDate.Date : initialCutoffDate.Date;

                decimal capLogs = 0m;
                decimal provLogs = 0m;
                if (obInterestLogsMap.TryGetValue(p.PigmyAccountID, out var accLogs))
                {
                    capLogs = Math.Round(
                        accLogs.Where(l => !l.IsPayable && l.CalcDate <= accCutoff).Sum(l => l.Amount),
                        2, MidpointRounding.AwayFromZero);
                    // Avoid double-counting migrated OpeningPayableInterest with logs dated on/before AsOfDate
                    provLogs = Math.Round(
                        accLogs.Where(l => l.IsPayable && l.CalcDate <= accCutoff && (obPayable <= 0m || l.CalcDate > p.AsOfDate.Date)).Sum(l => l.Amount),
                        2, MidpointRounding.AwayFromZero);
                }
                decimal totalPayable = Math.Round(obPayable + provLogs, 2, MidpointRounding.AwayFromZero);

                if (obAmt <= 0.01m && totalPayable <= 0.01m) continue;

                bool hasPostCutoffClosure = approvedClosureMap.TryGetValue(p.PigmyAccountID, out var closeDt);
                if (hasPostCutoffClosure && closeDt <= accCutoff)
                    continue;

                if (preCutoffDrSettledIds.Contains(p.PigmyAccountID))
                    continue;

                string currentStatus = string.IsNullOrWhiteSpace(p.Status) ? "Active" : p.Status.Trim();
                string statusAsOf = ComputeStatusAsOf(currentStatus, p.MaturityDate, accCutoff);
                decimal currentBal = string.Equals(currentStatus, "Closed", StringComparison.OrdinalIgnoreCase)
                    ? 0m
                    : Math.Round(p.CurrentBalance, 2, MidpointRounding.AwayFromZero);

                results.Add(new PigmyOpeningSnapshotRow
                {
                    PigmyAccountID = p.PigmyAccountID,
                    RawAccountNo = p.AccountNo ?? string.Empty,
                    AccountNo = AccountNumberHelper.Format14Digit(p.AccountNo),
                    LegacyAccountNo = ResolveLegacyAccountNo(p.LegacyAccountNumber, p.OldAccountNo, p.PreviousAccountNo, p.LegacyAccountId),
                    CifNo = p.CifNo ?? string.Empty,
                    CustomerName = FormatCustomerName(p.FirstName, p.MiddleName, p.LastName),
                    BranchName = p.BranchName ?? "मुख्य शाखा",
                    AgentId = p.AgentId,
                    AgentName = p.AgentName ?? "-",
                    PigmySchemeID = p.PigmySchemeID,
                    SchemeCode = (p.SchemeCode ?? string.Empty).Trim(),
                    SchemeName = p.SchemeName ?? "पिग्मी योजना",
                    InterestPostingMethod = NormalizePostingMethod(p.InterestPostingMethod),
                    OpeningDate = p.OpeningDate.Date,
                    MaturityDate = p.MaturityDate.Date,
                    AsOfDate = p.AsOfDate.Date,
                    DailyDepositAmount = Math.Round(p.DailyDepositAmount, 2, MidpointRounding.AwayFromZero),
                    InterestRate = p.InterestRate,
                    OpeningBalance = obAmt,
                    CapitalizedInterest = capLogs,
                    OpeningPayableInterest = totalPayable,
                    CurrentBalance = currentBal,
                    IsPostedToLedger = p.IsPostedToLedger,
                    StatusAsOf = statusAsOf,
                    CurrentStatus = currentStatus,
                    ExitDate = hasPostCutoffClosure ? closeDt : null
                });
            }

            // Fallback: Regular Pigmy accounts opened <= initialCutoffDate without a PigmyOpeningBalances row
            // that have positive approved PigmyTransactions on/before initialCutoffDate (keeps Master & OB Report aligned)
            DateTime cutoffEnd = initialCutoffDate.Date.AddDays(1);
            var fallbackAccQ = db.PigmyAccounts.AsNoTracking()
                .Where(a => a.OpeningDate < cutoffEnd);
            if (effBranchId.HasValue && effBranchId.Value > 0)
                fallbackAccQ = fallbackAccQ.Where(a => a.BranchID == effBranchId.Value);

            var fallbackCandidates = await fallbackAccQ
                .Where(a => !obAccIds.Contains(a.PigmyAccountID))
                .Select(a => new
                {
                    a.PigmyAccountID,
                    a.AccountNo,
                    a.LegacyAccountNumber,
                    a.OldAccountNo,
                    a.PreviousAccountNo,
                    a.LegacyAccountId,
                    CifNo = a.Customer != null ? a.Customer.CIFNo : "",
                    FirstName = a.Customer != null ? a.Customer.FirstName : "",
                    MiddleName = a.Customer != null ? a.Customer.MiddleName : "",
                    LastName = a.Customer != null ? a.Customer.LastName : "",
                    BranchName = a.Branch != null ? a.Branch.BranchName : "मुख्य शाखा",
                    AgentId = a.PigmyAgentID,
                    AgentName = a.PigmyAgent != null ? a.PigmyAgent.AgentName : "-",
                    a.PigmySchemeID,
                    SchemeCode = a.PigmyScheme != null ? a.PigmyScheme.SchemeCode : "",
                    SchemeName = a.PigmyScheme != null ? a.PigmyScheme.SchemeName : "पिग्मी योजना",
                    InterestPostingMethod = a.PigmyScheme != null ? a.PigmyScheme.InterestPostingMethod : "CapitalizeToPrincipal",
                    a.OpeningDate,
                    a.MaturityDate,
                    a.DailyDepositAmount,
                    a.InterestRate,
                    a.TotalDepositedAmount,
                    a.Status
                })
                .ToListAsync();

            if (fallbackCandidates.Count > 0)
            {
                var fbIds = fallbackCandidates.Select(a => a.PigmyAccountID).ToList();
                var fbTxs = new List<(int AccId, decimal Cr, decimal Dr, string? RefId)>();
                for (int i = 0; i < fbIds.Count; i += 1000)
                {
                    var chunk = fbIds.Skip(i).Take(1000).ToList();
                    var rows = await db.PigmyTransactions.AsNoTracking()
                        .Where(t => chunk.Contains(t.PigmyAccountID) && t.TransactionDate < cutoffEnd)
                        .Select(t => new { t.PigmyAccountID, t.CrAmount, t.DrAmount, t.ReferenceId })
                        .ToListAsync();
                    foreach (var r in rows)
                        fbTxs.Add((r.PigmyAccountID, r.CrAmount, r.DrAmount, r.ReferenceId));
                }

                var nonApprovedFbRefs = await GetNonApprovedVoucherNosAsync(db, fbTxs.Select(t => t.RefId));
                var fbNetMap = fbTxs
                    .Where(t => string.IsNullOrWhiteSpace(t.RefId) || !nonApprovedFbRefs.Contains(t.RefId.Trim()))
                    .GroupBy(t => t.AccId)
                    .ToDictionary(g => g.Key, g => Math.Round(g.Sum(x => x.Cr - x.Dr), 2, MidpointRounding.AwayFromZero));

                var fbInterestLogsMap = await GetApprovedInterestLogsUpToAsync(db, fbIds, cutoffEnd);

                foreach (var acc in fallbackCandidates)
                {
                    fbNetMap.TryGetValue(acc.PigmyAccountID, out var netBal);
                    decimal fbCapInt = 0m;
                    decimal fbPayable = 0m;
                    if (fbInterestLogsMap.TryGetValue(acc.PigmyAccountID, out var accLogs))
                    {
                        fbCapInt = Math.Round(accLogs.Where(l => !l.IsPayable).Sum(l => l.Amount), 2, MidpointRounding.AwayFromZero);
                        fbPayable = Math.Round(accLogs.Where(l => l.IsPayable).Sum(l => l.Amount), 2, MidpointRounding.AwayFromZero);
                    }
                    if (netBal <= 0.01m && fbPayable <= 0.01m)
                        continue;

                    bool hasFbClosure = approvedClosureMap.TryGetValue(acc.PigmyAccountID, out var closeDt);
                    if (hasFbClosure && closeDt <= initialCutoffDate.Date)
                        continue;

                    string currentStatus = string.IsNullOrWhiteSpace(acc.Status) ? "Active" : acc.Status.Trim();
                    string statusAsOf = ComputeStatusAsOf(currentStatus, acc.MaturityDate, initialCutoffDate.Date);
                    decimal currentBal = string.Equals(currentStatus, "Closed", StringComparison.OrdinalIgnoreCase)
                        ? 0m
                        : Math.Round(acc.TotalDepositedAmount, 2, MidpointRounding.AwayFromZero);

                    results.Add(new PigmyOpeningSnapshotRow
                    {
                        PigmyAccountID = acc.PigmyAccountID,
                        RawAccountNo = acc.AccountNo ?? string.Empty,
                        AccountNo = AccountNumberHelper.Format14Digit(acc.AccountNo),
                        LegacyAccountNo = ResolveLegacyAccountNo(acc.LegacyAccountNumber, acc.OldAccountNo, acc.PreviousAccountNo, acc.LegacyAccountId),
                        CifNo = acc.CifNo ?? string.Empty,
                        CustomerName = FormatCustomerName(acc.FirstName, acc.MiddleName, acc.LastName),
                        BranchName = acc.BranchName ?? "मुख्य शाखा",
                        AgentId = acc.AgentId,
                        AgentName = acc.AgentName ?? "-",
                        PigmySchemeID = acc.PigmySchemeID,
                        SchemeCode = (acc.SchemeCode ?? string.Empty).Trim(),
                        SchemeName = acc.SchemeName ?? "पिग्मी योजना",
                        InterestPostingMethod = NormalizePostingMethod(acc.InterestPostingMethod),
                        OpeningDate = acc.OpeningDate.Date,
                        MaturityDate = acc.MaturityDate.Date,
                        AsOfDate = initialCutoffDate.Date,
                        DailyDepositAmount = Math.Round(acc.DailyDepositAmount, 2, MidpointRounding.AwayFromZero),
                        InterestRate = acc.InterestRate,
                        OpeningBalance = Math.Max(0m, netBal),
                        CapitalizedInterest = fbCapInt,
                        OpeningPayableInterest = fbPayable,
                        CurrentBalance = currentBal,
                        IsPostedToLedger = true,
                        StatusAsOf = statusAsOf,
                        CurrentStatus = currentStatus,
                        ExitDate = hasFbClosure ? closeDt : null
                    });
                }
            }

            return results
                .OrderBy(r => ExtractSortKey(r.RawAccountNo))
                .ThenBy(r => r.RawAccountNo, StringComparer.OrdinalIgnoreCase)
                .ThenBy(r => r.PigmyAccountID)
                .ToList();
        }

        /// <summary>
        /// Multi-Year (e.g. FY 2027-28 -> 31/03/2027) or Custom As-Of-Date snapshot mode.
        /// Preserves PigmyOpeningBalances when no OPENING_BALANCE passbook row exists, filters out
        /// Pending/Rejected/Cancelled closure & withdrawal vouchers, and computes accurate StatusAsOf.
        /// </summary>
        public static async Task<List<PigmyOpeningSnapshotRow>> GetAsOfSnapshotsAsync(
            AppDbContext db,
            int? effBranchId,
            DateTime targetAsOfDate)
        {
            DateTime cutoffEnd = targetAsOfDate.Date.AddDays(1);
            var q = db.PigmyAccounts.AsNoTracking()
                .Where(p => p.OpeningDate < cutoffEnd);
            if (effBranchId.HasValue && effBranchId.Value > 0)
                q = q.Where(p => p.BranchID == effBranchId.Value);

            var accounts = await q
                .Select(p => new
                {
                    p.PigmyAccountID,
                    p.AccountNo,
                    p.LegacyAccountNumber,
                    p.OldAccountNo,
                    p.PreviousAccountNo,
                    p.LegacyAccountId,
                    CifNo = p.Customer != null ? p.Customer.CIFNo : "",
                    FirstName = p.Customer != null ? p.Customer.FirstName : "",
                    MiddleName = p.Customer != null ? p.Customer.MiddleName : "",
                    LastName = p.Customer != null ? p.Customer.LastName : "",
                    BranchName = p.Branch != null ? p.Branch.BranchName : "मुख्य शाखा",
                    AgentId = p.PigmyAgentID,
                    AgentName = p.PigmyAgent != null ? p.PigmyAgent.AgentName : "-",
                    p.PigmySchemeID,
                    SchemeCode = p.PigmyScheme != null ? p.PigmyScheme.SchemeCode : "",
                    SchemeName = p.PigmyScheme != null ? p.PigmyScheme.SchemeName : "पिग्मी योजना",
                    InterestPostingMethod = p.PigmyScheme != null ? p.PigmyScheme.InterestPostingMethod : "CapitalizeToPrincipal",
                    p.OpeningDate,
                    p.MaturityDate,
                    p.DailyDepositAmount,
                    p.InterestRate,
                    p.TotalDepositedAmount,
                    p.Status
                })
                .ToListAsync();

            if (accounts.Count == 0) return new List<PigmyOpeningSnapshotRow>();

            var accIds = accounts.Select(a => a.PigmyAccountID).ToList();
            var allTxs = new List<(int AccId, DateTime TxDate, string TxType, decimal Cr, decimal Dr, string? RefId)>();
            var obFallback = new Dictionary<int, (decimal Amount, decimal OpeningPayable, DateTime AsOfDate, bool Posted)>();

            for (int i = 0; i < accIds.Count; i += 1000)
            {
                var chunk = accIds.Skip(i).Take(1000).ToList();

                var txChunk = await db.PigmyTransactions.AsNoTracking()
                    .Where(t => chunk.Contains(t.PigmyAccountID) && t.TransactionDate < cutoffEnd)
                    .Select(t => new { t.PigmyAccountID, t.TransactionDate, t.TransactionType, t.CrAmount, t.DrAmount, t.ReferenceId })
                    .ToListAsync();
                foreach (var t in txChunk)
                {
                    allTxs.Add((t.PigmyAccountID, t.TransactionDate.Date, t.TransactionType ?? string.Empty, t.CrAmount, t.DrAmount, t.ReferenceId));
                }

                var obChunk = await db.PigmyOpeningBalances.AsNoTracking()
                    .Where(o => chunk.Contains(o.PigmyAccountID) && o.AsOfDate < cutoffEnd)
                    .Select(o => new { o.PigmyAccountID, o.PigmyOpeningBalanceID, o.MigratedBalanceAmount, o.OpeningPayableInterest, o.AsOfDate, o.IsPostedToLedger })
                    .ToListAsync();
                foreach (var grp in obChunk.GroupBy(o => o.PigmyAccountID))
                {
                    var latest = grp.OrderByDescending(x => x.PigmyOpeningBalanceID).First();
                    obFallback[grp.Key] = (
                        Math.Round(latest.MigratedBalanceAmount, 2, MidpointRounding.AwayFromZero),
                        Math.Round(latest.OpeningPayableInterest, 2, MidpointRounding.AwayFromZero),
                        latest.AsOfDate.Date,
                        latest.IsPostedToLedger);
                }
            }

            var asOfInterestLogsMap = await GetApprovedInterestLogsUpToAsync(db, accIds, cutoffEnd);

            var nonApprovedVoucherNos = await GetNonApprovedVoucherNosAsync(db, allTxs.Select(t => t.RefId));
            var approvedTxsByAcc = allTxs
                .Where(t => string.IsNullOrWhiteSpace(t.RefId) || !nonApprovedVoucherNos.Contains(t.RefId.Trim()))
                .GroupBy(t => t.AccId)
                .ToDictionary(g => g.Key, g => g.ToList());

            var approvedClosureMap = await GetApprovedClosureDateMapAsync(db);
            var results = new List<PigmyOpeningSnapshotRow>();

            foreach (var acc in accounts)
            {
                bool hasOb = obFallback.TryGetValue(acc.PigmyAccountID, out var ob);
                bool hasApprovedTxs = approvedTxsByAcc.TryGetValue(acc.PigmyAccountID, out var accTxs) && accTxs.Count > 0;

                decimal asOfBal;
                DateTime effectiveDate = targetAsOfDate.Date;
                bool isPosted = true;

                if (hasOb)
                {
                    isPosted = ob.Posted;
                    if (!hasApprovedTxs)
                    {
                        asOfBal = Math.Max(0m, ob.Amount);
                        effectiveDate = ob.AsOfDate;
                    }
                    else
                    {
                        bool hasOpeningTxInLedger = accTxs!.Any(t =>
                            string.Equals(t.TxType, "OPENING_BALANCE", StringComparison.OrdinalIgnoreCase) ||
                            string.Equals(t.RefId?.Trim(), "SYS-OP-BAL", StringComparison.OrdinalIgnoreCase) ||
                            t.TxDate <= ob.AsOfDate);

                        if (hasOpeningTxInLedger)
                        {
                            asOfBal = Math.Max(0m, Math.Round(accTxs!.Sum(t => t.Cr - t.Dr), 2, MidpointRounding.AwayFromZero));
                        }
                        else
                        {
                            // Preserve migrated OB baseline when PigmyTransactions has only post-OB collections/withdrawals
                            decimal postObNet = accTxs!.Where(t => t.TxDate > ob.AsOfDate).Sum(t => t.Cr - t.Dr);
                            asOfBal = Math.Max(0m, Math.Round(ob.Amount + postObNet, 2, MidpointRounding.AwayFromZero));
                        }
                    }
                }
                else if (hasApprovedTxs)
                {
                    asOfBal = Math.Max(0m, Math.Round(accTxs!.Sum(t => t.Cr - t.Dr), 2, MidpointRounding.AwayFromZero));
                }
                else
                {
                    asOfBal = 0m;
                }

                bool hasApprovedClosure = approvedClosureMap.TryGetValue(acc.PigmyAccountID, out var closeDt);
                if (hasApprovedClosure && closeDt <= targetAsOfDate.Date)
                    continue;

                string currentStatus = string.IsNullOrWhiteSpace(acc.Status) ? "Active" : acc.Status.Trim();
                string statusAsOf;
                if (string.Equals(currentStatus, "Closed", StringComparison.OrdinalIgnoreCase))
                {
                    if ((hasApprovedClosure && closeDt > targetAsOfDate.Date) || (!hasApprovedClosure && asOfBal > 0.01m))
                    {
                        statusAsOf = ComputeStatusAsOf(currentStatus, acc.MaturityDate, targetAsOfDate.Date);
                    }
                    else
                    {
                        continue;
                    }
                }
                else
                {
                    statusAsOf = currentStatus;
                }

                decimal obPayableBase = hasOb ? ob.OpeningPayable : 0m;
                decimal asOfCapLogs = 0m;
                decimal asOfProvLogs = 0m;
                if (asOfInterestLogsMap.TryGetValue(acc.PigmyAccountID, out var accLogs))
                {
                    asOfCapLogs = Math.Round(accLogs.Where(l => !l.IsPayable).Sum(l => l.Amount), 2, MidpointRounding.AwayFromZero);
                    asOfProvLogs = Math.Round(
                        accLogs.Where(l => l.IsPayable && (!hasOb || obPayableBase <= 0m || l.CalcDate > ob.AsOfDate)).Sum(l => l.Amount),
                        2, MidpointRounding.AwayFromZero);
                }
                decimal asOfPayable = Math.Round(obPayableBase + asOfProvLogs, 2, MidpointRounding.AwayFromZero);

                if (asOfBal <= 0.01m && asOfPayable <= 0.01m) continue;

                decimal currentBal = string.Equals(currentStatus, "Closed", StringComparison.OrdinalIgnoreCase)
                    ? 0m
                    : Math.Round(acc.TotalDepositedAmount, 2, MidpointRounding.AwayFromZero);

                results.Add(new PigmyOpeningSnapshotRow
                {
                    PigmyAccountID = acc.PigmyAccountID,
                    RawAccountNo = acc.AccountNo ?? string.Empty,
                    AccountNo = AccountNumberHelper.Format14Digit(acc.AccountNo),
                    LegacyAccountNo = ResolveLegacyAccountNo(acc.LegacyAccountNumber, acc.OldAccountNo, acc.PreviousAccountNo, acc.LegacyAccountId),
                    CifNo = acc.CifNo ?? string.Empty,
                    CustomerName = FormatCustomerName(acc.FirstName, acc.MiddleName, acc.LastName),
                    BranchName = acc.BranchName ?? "मुख्य शाखा",
                    AgentId = acc.AgentId,
                    AgentName = acc.AgentName ?? "-",
                    PigmySchemeID = acc.PigmySchemeID,
                    SchemeCode = (acc.SchemeCode ?? string.Empty).Trim(),
                    SchemeName = acc.SchemeName ?? "पिग्मी योजना",
                    InterestPostingMethod = NormalizePostingMethod(acc.InterestPostingMethod),
                    OpeningDate = acc.OpeningDate.Date,
                    MaturityDate = acc.MaturityDate.Date,
                    AsOfDate = effectiveDate,
                    DailyDepositAmount = Math.Round(acc.DailyDepositAmount, 2, MidpointRounding.AwayFromZero),
                    InterestRate = acc.InterestRate,
                    OpeningBalance = asOfBal,
                    CapitalizedInterest = asOfCapLogs,
                    OpeningPayableInterest = asOfPayable,
                    CurrentBalance = currentBal,
                    IsPostedToLedger = isPosted,
                    StatusAsOf = statusAsOf,
                    CurrentStatus = currentStatus,
                    ExitDate = hasApprovedClosure ? closeDt : null
                });
            }

            return results
                .OrderBy(r => ExtractSortKey(r.RawAccountNo))
                .ThenBy(r => r.RawAccountNo, StringComparer.OrdinalIgnoreCase)
                .ThenBy(r => r.PigmyAccountID)
                .ToList();
        }

        public static async Task<DateTime> ResolveOpeningCutoffDateAsync(AppDbContext db)
        {
            int initialFyId = await BranchLedgerBalanceHelper.GetInitialFinancialYearIdAsync(db);
            DateTime initialFyStart = initialFyId > 0
                ? await db.FinancialYears.AsNoTracking()
                    .Where(fy => fy.FinancialYearID == initialFyId)
                    .Select(fy => fy.StartDate.Date)
                    .FirstOrDefaultAsync()
                : default;
            return initialFyStart != default ? initialFyStart.AddDays(-1) : new DateTime(2026, 3, 31);
        }

        public static async Task<decimal> SumLatestPigmyOpeningBalancesAsync(
            AppDbContext db,
            List<int> accountIds,
            DateTime initialCutoffDate,
            Dictionary<int, DateTime> approvedClosureMap)
        {
            if (accountIds.Count == 0) return 0m;
            var idSet = accountIds.Where(id => id > 0).ToHashSet();
            if (idSet.Count == 0) return 0m;

            var snapshots = await GetInitialOpeningSnapshotsAsync(db, null, initialCutoffDate);
            decimal sum = snapshots
                .Where(s => idSet.Contains(s.PigmyAccountID))
                .Sum(s => s.OpeningBalance);
            return Math.Round(sum, 2, MidpointRounding.AwayFromZero);
        }

        /// <summary>
        /// Re-syncs the Pigmy Liability GL Opening Balance in BranchLedgerOpeningBalances for a scheme
        /// (and all sibling schemes sharing the same liability ledger) across every branch.
        /// </summary>
        public static async Task SyncPigmySchemeGlOpeningBalanceAsync(AppDbContext db, int schemeId, bool syncPayableLedger = false)
        {
            try
            {
                var scheme = await db.PigmySchemes.FindAsync(schemeId);
                if (scheme == null) return;

                int liabilityLedgerId = 0;
                if (scheme.PigmyLiabilityLedgerID.HasValue && scheme.PigmyLiabilityLedgerID.Value > 0)
                {
                    liabilityLedgerId = scheme.PigmyLiabilityLedgerID.Value;
                }
                else
                {
                    var allGroups = await db.AccountGroups.AsNoTracking().ToListAsync();
                    var allLedgers = await db.Ledgers.ToListAsync();
                    var fallback = allLedgers.FirstOrDefault(l =>
                    {
                        string? rootNat = allGroups.Count > 0
                            ? BranchLedgerBalanceHelper.ResolveGroupRootNature(l.GroupID, allGroups)
                            : null;
                        return IsPigmyDepositLiabilityLedger(l.LedgerName, l.AccountType, rootNat);
                    });
                    if (fallback != null)
                    {
                        liabilityLedgerId = fallback.LedgerID;
                        scheme.PigmyLiabilityLedgerID = liabilityLedgerId;
                        await db.SaveChangesAsync();
                    }
                }

                if (liabilityLedgerId <= 0) return;

                int initialFyId = await BranchLedgerBalanceHelper.GetInitialFinancialYearIdAsync(db);
                if (initialFyId <= 0) return;

                var mappedSchemeIds = await db.PigmySchemes
                    .Where(s => s.PigmyLiabilityLedgerID == liabilityLedgerId)
                    .Select(s => s.PigmySchemeID)
                    .ToListAsync();

                if (!mappedSchemeIds.Contains(schemeId))
                    mappedSchemeIds.Add(schemeId);

                var allBranchIds = await db.Branches.AsNoTracking().Select(b => b.BranchID).ToListAsync();
                if (allBranchIds.Count == 0) allBranchIds.Add(1);

                DateTime syncCutoffDate = await ResolveOpeningCutoffDateAsync(db);
                var mappedSchemeSet = mappedSchemeIds.ToHashSet();

                foreach (int bId in allBranchIds)
                {
                    // Single Source of Truth (SSOT): compute exact 31/03 opening total via GetInitialOpeningSnapshotsAsync
                    // so pre-cutoff transaction-backed Pigmy accounts (e.g. ₹4,000 without a PigmyOpeningBalances row)
                    // and pre-cutoff settled closures stay 100% identical between Pigmy OB Report and Pigmy GL Sync.
                    var branchSnapshots = await GetInitialOpeningSnapshotsAsync(db, bId, syncCutoffDate);
                    decimal totalOpeningCr = Math.Round(
                        branchSnapshots
                            .Where(s => mappedSchemeSet.Contains(s.PigmySchemeID))
                            .Sum(s => s.OpeningBalance),
                        2,
                        MidpointRounding.AwayFromZero);

                    await BranchLedgerBalanceHelper.SetBranchLedgerOpeningBalanceAsync(
                        db, bId, liabilityLedgerId, totalOpeningCr, "Cr", "पिग्मी सुरुवातीची शिल्लक सिंक", initialFyId);
                }

                if (scheme.InterestPayableLedgerID.HasValue && scheme.InterestPayableLedgerID.Value > 0)
                {
                    int payableLedgerId = scheme.InterestPayableLedgerID.Value;
                    var payableSchemeIds = await db.PigmySchemes
                        .Where(s => s.InterestPayableLedgerID == payableLedgerId)
                        .Select(s => s.PigmySchemeID)
                        .ToListAsync();
                    if (!payableSchemeIds.Contains(schemeId))
                        payableSchemeIds.Add(schemeId);

                    var payableAccounts = await db.PigmyAccounts
                        .AsNoTracking()
                        .Where(a => payableSchemeIds.Contains(a.PigmySchemeID))
                        .Select(a => new { a.PigmyAccountID, a.BranchID })
                        .ToListAsync();

                    var payableAccIds = payableAccounts.Select(a => a.PigmyAccountID).ToList();
                    var latestPayableMap = new Dictionary<int, decimal>();
                    for (int i = 0; i < payableAccIds.Count; i += 1000)
                    {
                        var chunk = payableAccIds.Skip(i).Take(1000).ToList();
                        var obs = await db.PigmyOpeningBalances
                            .AsNoTracking()
                            .Where(o => chunk.Contains(o.PigmyAccountID))
                            .Select(o => new { o.PigmyOpeningBalanceID, o.PigmyAccountID, o.OpeningPayableInterest })
                            .ToListAsync();
                        foreach (var grp in obs.GroupBy(o => o.PigmyAccountID))
                        {
                            latestPayableMap[grp.Key] = grp.OrderByDescending(x => x.PigmyOpeningBalanceID).First().OpeningPayableInterest;
                        }
                    }

                    foreach (int bId in allBranchIds)
                    {
                        decimal totalOpeningPayableCr = Math.Round(
                            payableAccounts
                                .Where(a => a.BranchID == bId)
                                .Sum(a => latestPayableMap.TryGetValue(a.PigmyAccountID, out var pv) ? pv : 0m),
                            2,
                            MidpointRounding.AwayFromZero);

                        if (totalOpeningPayableCr > 0m || syncPayableLedger)
                        {
                            await BranchLedgerBalanceHelper.SetBranchLedgerOpeningBalanceAsync(
                                db, bId, payableLedgerId, totalOpeningPayableCr, "Cr", "पिग्मी देणे व्याज तरतूद सुरुवातीची शिल्लक सिंक", initialFyId);
                        }
                    }
                }

                await db.SaveChangesAsync();
            }
            catch (Exception ex)
            {
                Console.WriteLine($"[WARNING] SyncPigmySchemeGlOpeningBalanceAsync error for Scheme {schemeId}: {ex.Message}");
            }
        }
    }
}
