using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace Bhisi.Api.Helpers
{
    public sealed class SavingOpeningSnapshotRow
    {
        public int SavingAccountID { get; set; }
        public int BranchID { get; set; }
        public string BranchName { get; set; } = "मुख्य शाखा";
        public int SchemeOrLedgerID { get; set; }
        public int? SavingSchemeID { get; set; }
        public int LedgerID { get; set; }
        public string SchemeName { get; set; } = "बचत खाते";
        public string RawAccountNo { get; set; } = string.Empty;
        public string AccountNo { get; set; } = string.Empty;
        public string LegacyAccountNo { get; set; } = string.Empty;
        public string OldAccountNo { get; set; } = string.Empty;
        public string CifNo { get; set; } = string.Empty;
        public string CustomerName { get; set; } = string.Empty;
        public DateTime OpeningDate { get; set; }
        public decimal InterestRate { get; set; }
        public decimal OpeningBalance { get; set; }
        public decimal CurrentBalance { get; set; }
        public string StatusAsOf { get; set; } = "Active";
        public string CurrentStatus { get; set; } = "Active";
        public DateTime? ExitDate { get; set; }
        public bool IsLegacyAccount { get; set; }
    }

    /// <summary>
    /// Single-Source-of-Truth (SSOT) Opening &amp; As-Of / Multi-Year snapshot helper for Saving Accounts.
    /// Ensures initial 31/03 Opening Balance reports and custom As-Of / subsequent Financial Year reports
    /// reconcile 100% with Saving Liability GL ledgers while excluding Pending/Draft/Rejected/Cancelled vouchers.
    /// </summary>
    public static class SavingOpeningQueryHelper
    {
        private static string FormatName(string? first, string? middle, string? last)
        {
            return string.Join(" ", new[] { first, middle, last }
                .Where(s => !string.IsNullOrWhiteSpace(s))).Trim();
        }

        private static bool IsCreditTxType(string? txType)
        {
            if (string.IsNullOrWhiteSpace(txType)) return false;
            string t = txType.Trim();
            return t.Equals("Deposit", StringComparison.OrdinalIgnoreCase) ||
                   t.Equals("Interest", StringComparison.OrdinalIgnoreCase) ||
                   t.Equals("Credit", StringComparison.OrdinalIgnoreCase) ||
                   t.Equals("Opening", StringComparison.OrdinalIgnoreCase) ||
                   t.Equals("OpeningBalance", StringComparison.OrdinalIgnoreCase);
        }

        private static bool IsOpeningNarrationOrType(string? txType, string? narration)
        {
            if (!string.IsNullOrWhiteSpace(txType))
            {
                string t = txType.Trim();
                if (t.Equals("Opening", StringComparison.OrdinalIgnoreCase) ||
                    t.Equals("OpeningBalance", StringComparison.OrdinalIgnoreCase))
                {
                    return true;
                }
            }
            if (string.IsNullOrWhiteSpace(narration)) return false;
            return narration.Contains("Opening Balance", StringComparison.OrdinalIgnoreCase) ||
                   narration.Contains("आरंभीची शिल्लक") ||
                   narration.Contains("सुरुवातीची शिल्लक");
        }

        public static async Task<List<int>> ResolveSavingLiabilityLedgerIdsAsync(AppDbContext context)
        {
            var ledgerIds = new HashSet<int>();

            var settingIds = await context.SavingInterestSettings
                .AsNoTracking()
                .Select(s => s.SavingLiabilityLedgerID ?? s.LedgerID ?? 0)
                .Where(id => id > 0)
                .Distinct()
                .ToListAsync();
            foreach (var id in settingIds) ledgerIds.Add(id);

            var accLedgerIds = await context.SavingAccountMasters
                .AsNoTracking()
                .Where(s => s.LedgerID > 0)
                .Select(s => s.LedgerID)
                .Distinct()
                .ToListAsync();
            foreach (var id in accLedgerIds) ledgerIds.Add(id);

            var mapIds = await context.SavingVoucherMappings
                .AsNoTracking()
                .Where(m => m.LedgerID > 0 && m.OperationType == "SavingControl")
                .Select(m => m.LedgerID)
                .Distinct()
                .ToListAsync();
            foreach (var id in mapIds) ledgerIds.Add(id);

            if (ledgerIds.Count == 0)
            {
                var allGroups = await context.AccountGroups.AsNoTracking().ToListAsync();
                var candidateLedgers = await context.Ledgers
                    .AsNoTracking()
                    .Select(l => new { l.LedgerID, l.LedgerName, l.GroupID, l.AccountType })
                    .ToListAsync();

                foreach (var l in candidateLedgers)
                {
                    string rootNature = BranchLedgerBalanceHelper.ResolveGroupRootNature(l.GroupID, allGroups);
                    if (!string.Equals(rootNature, "Liabilities", StringComparison.OrdinalIgnoreCase))
                        continue;

                    string lname = (l.LedgerName ?? string.Empty).Trim();
                    if (lname.Contains("व्याज") || lname.Contains("Interest", StringComparison.OrdinalIgnoreCase) || lname.Contains("चार्जेस"))
                        continue;

                    if (string.Equals(l.AccountType, "Saving", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(l.AccountType, "Savings", StringComparison.OrdinalIgnoreCase) ||
                        lname.Contains("बचत ठेव") ||
                        lname.Contains("सेव्हिंग"))
                    {
                        ledgerIds.Add(l.LedgerID);
                    }
                }
            }

            return ledgerIds.ToList();
        }

        public static async Task<List<SavingOpeningSnapshotRow>> GetSnapshotsAsync(
            AppDbContext context,
            int? branchId,
            DateTime effectiveCutoffDate,
            DateTime initialCutoffDate,
            bool useAsOfSnapshot,
            bool includeClosedZeroBalance = false)
        {
            DateTime cutoffDay = effectiveCutoffDate.Date;
            DateTime initCutoffDay = initialCutoffDate.Date;

            var q = context.SavingAccountMasters
                .AsNoTracking()
                .Where(s => s.Status != "Cancelled" && s.Status != "Deleted");

            if (branchId.HasValue && branchId.Value > 0)
            {
                int targetBranch = branchId.Value;
                q = targetBranch == 1
                    ? q.Where(s => s.BranchID == 1 || s.BranchID == 0)
                    : q.Where(s => s.BranchID == targetBranch);
            }

            if (!useAsOfSnapshot)
            {
                q = q.Where(s => s.IsLegacyAccount);
            }
            else
            {
                q = q.Where(s => s.IsLegacyAccount || s.OpeningDate.Date <= cutoffDay);
            }

            var rawAccounts = await q
                .OrderBy(s => s.AccountNo)
                .ThenBy(s => s.SavingAccountID)
                .Select(s => new
                {
                    s.SavingAccountID,
                    s.BranchID,
                    BranchName = s.Branch != null ? s.Branch.BranchName : "मुख्य शाखा",
                    s.SavingSchemeID,
                    s.LedgerID,
                    SchemeName = s.SavingScheme != null
                        ? s.SavingScheme.SchemeName
                        : (s.Ledger != null ? s.Ledger.LedgerName : "बचत खाते"),
                    s.AccountNo,
                    s.LegacyAccountNumber,
                    s.OldAccountNo,
                    CifNo = s.Customer != null ? s.Customer.CIFNo : "",
                    FirstName = s.Customer != null ? s.Customer.FirstName : "",
                    MiddleName = s.Customer != null ? s.Customer.MiddleName : "",
                    LastName = s.Customer != null ? s.Customer.LastName : "",
                    s.OpeningDate,
                    s.InterestRate,
                    s.OpeningBalance,
                    s.CurrentBalance,
                    s.Status,
                    s.ClosingDate,
                    s.IsLegacyAccount
                })
                .ToListAsync();

            if (rawAccounts.Count == 0) return new List<SavingOpeningSnapshotRow>();

            var accIds = rawAccounts.Select(a => a.SavingAccountID).ToList();

            // Resolve closure dates & voucher statuses from SavingAccountClosings
            var closingDateMap = new Dictionary<int, DateTime>();
            var rawClosings = new List<(int SavingAccountID, DateTime ClosureDate, string? VoucherNo)>();
            for (int i = 0; i < accIds.Count; i += 1000)
            {
                var chunk = accIds.Skip(i).Take(1000).ToList();
                var cls = await context.SavingAccountClosings
                    .AsNoTracking()
                    .Where(c => chunk.Contains(c.SavingAccountID))
                    .Select(c => new { c.SavingAccountID, c.ClosureDate, c.VoucherNo })
                    .ToListAsync();
                foreach (var c in cls)
                    rawClosings.Add((c.SavingAccountID, c.ClosureDate.Date, c.VoucherNo));
            }

            var closingVoucherNos = rawClosings
                .Where(c => !string.IsNullOrWhiteSpace(c.VoucherNo))
                .Select(c => c.VoucherNo!.Trim())
                .Distinct()
                .ToList();
            var closingVchMap = new Dictionary<string, (DateTime Date, string? Status)>(StringComparer.OrdinalIgnoreCase);
            for (int i = 0; i < closingVoucherNos.Count; i += 500)
            {
                var chunk = closingVoucherNos.Skip(i).Take(500).ToList();
                var vRows = await context.Vouchers.AsNoTracking()
                    .Where(v => v.VoucherNo != null && chunk.Contains(v.VoucherNo))
                    .Select(v => new { v.VoucherNo, v.VoucherDate, v.Status })
                    .ToListAsync();
                foreach (var v in vRows)
                {
                    if (!string.IsNullOrWhiteSpace(v.VoucherNo))
                        closingVchMap[v.VoucherNo.Trim()] = (v.VoucherDate.Date, v.Status);
                }
            }

            foreach (var c in rawClosings)
            {
                DateTime effCloseDate = c.ClosureDate;
                if (!string.IsNullOrWhiteSpace(c.VoucherNo) && closingVchMap.TryGetValue(c.VoucherNo.Trim(), out var vInfo))
                {
                    if (!BranchLedgerBalanceHelper.IsPostedGlVoucherStatus(vInfo.Status))
                        continue; // Ignore Pending / Rejected / Cancelled closure vouchers!
                    effCloseDate = vInfo.Date;
                }
                if (!closingDateMap.TryGetValue(c.SavingAccountID, out var prevDt) || effCloseDate > prevDt)
                    closingDateMap[c.SavingAccountID] = effCloseDate;
            }

            if (!useAsOfSnapshot)
            {
                var initialResults = new List<SavingOpeningSnapshotRow>(rawAccounts.Count);
                foreach (var s in rawAccounts)
                {
                    string currStatus = string.IsNullOrWhiteSpace(s.Status) ? "Active" : s.Status.Trim();
                    DateTime? exitDt = closingDateMap.TryGetValue(s.SavingAccountID, out var cd)
                        ? cd
                        : s.ClosingDate?.Date;

                    string statusAsOf = currStatus;
                    if (string.Equals(currStatus, "Closed", StringComparison.OrdinalIgnoreCase) &&
                        (!exitDt.HasValue || exitDt.Value > initCutoffDay))
                    {
                        statusAsOf = "Active";
                    }

                    initialResults.Add(new SavingOpeningSnapshotRow
                    {
                        SavingAccountID = s.SavingAccountID,
                        BranchID = s.BranchID,
                        BranchName = s.BranchName ?? "मुख्य शाखा",
                        SchemeOrLedgerID = s.SavingSchemeID ?? s.LedgerID,
                        SavingSchemeID = s.SavingSchemeID,
                        LedgerID = s.LedgerID,
                        SchemeName = s.SchemeName ?? "बचत खाते",
                        RawAccountNo = s.AccountNo ?? string.Empty,
                        AccountNo = s.AccountNo ?? string.Empty,
                        LegacyAccountNo = s.LegacyAccountNumber ?? s.OldAccountNo ?? string.Empty,
                        OldAccountNo = s.OldAccountNo ?? string.Empty,
                        CifNo = s.CifNo ?? string.Empty,
                        CustomerName = FormatName(s.FirstName, s.MiddleName, s.LastName),
                        OpeningDate = s.OpeningDate.Date,
                        InterestRate = s.InterestRate,
                        OpeningBalance = Math.Round(s.OpeningBalance, 2, MidpointRounding.AwayFromZero),
                        CurrentBalance = Math.Round(s.CurrentBalance, 2, MidpointRounding.AwayFromZero),
                        StatusAsOf = statusAsOf,
                        CurrentStatus = currStatus,
                        ExitDate = exitDt,
                        IsLegacyAccount = s.IsLegacyAccount
                    });
                }
                return initialResults;
            }

            // As-Of / Multi-Year Snapshot Reconstruction
            var hasAnyTxInDb = new HashSet<int>();
            var rawTxsUpToCutoff = new List<(int SavingAccountID, DateTime TxDate, string TxType, decimal Amount, string? Narration, string? VoucherNo)>();

            for (int i = 0; i < accIds.Count; i += 1000)
            {
                var chunk = accIds.Skip(i).Take(1000).ToList();
                var anyIds = await context.SavingTransactions
                    .AsNoTracking()
                    .Where(t => chunk.Contains(t.SavingAccountID))
                    .Select(t => t.SavingAccountID)
                    .Distinct()
                    .ToListAsync();
                foreach (var id in anyIds) hasAnyTxInDb.Add(id);

                var txRows = await context.SavingTransactions
                    .AsNoTracking()
                    .Where(t => chunk.Contains(t.SavingAccountID) && t.TransactionDate.Date <= cutoffDay)
                    .Select(t => new
                    {
                        t.SavingAccountID,
                        TxDate = t.TransactionDate.Date,
                        t.TransactionType,
                        t.Amount,
                        t.Narration,
                        t.VoucherNo
                    })
                    .ToListAsync();

                foreach (var t in txRows)
                {
                    rawTxsUpToCutoff.Add((t.SavingAccountID, t.TxDate, t.TransactionType ?? "", t.Amount, t.Narration, t.VoucherNo));
                }
            }

            var allVoucherNos = rawTxsUpToCutoff
                .Where(t => !string.IsNullOrWhiteSpace(t.VoucherNo))
                .Select(t => t.VoucherNo!.Trim())
                .Distinct()
                .ToList();

            var voucherStatusMap = new Dictionary<string, (DateTime Date, string? Status)>(StringComparer.OrdinalIgnoreCase);
            for (int i = 0; i < allVoucherNos.Count; i += 500)
            {
                var chunk = allVoucherNos.Skip(i).Take(500).ToList();
                var vRows = await context.Vouchers.AsNoTracking()
                    .Where(v => v.VoucherNo != null && chunk.Contains(v.VoucherNo))
                    .Select(v => new { v.VoucherNo, v.VoucherDate, v.Status })
                    .ToListAsync();
                foreach (var v in vRows)
                {
                    if (!string.IsNullOrWhiteSpace(v.VoucherNo))
                        voucherStatusMap[v.VoucherNo.Trim()] = (v.VoucherDate.Date, v.Status);
                }
            }

            var approvedTxsByAccount = new Dictionary<int, List<(string TxType, decimal Amount, string? Narration)>>();
            foreach (var t in rawTxsUpToCutoff)
            {
                if (!string.IsNullOrWhiteSpace(t.VoucherNo))
                {
                    if (voucherStatusMap.TryGetValue(t.VoucherNo.Trim(), out var vInfo))
                    {
                        if (!BranchLedgerBalanceHelper.IsPostedGlVoucherStatus(vInfo.Status))
                            continue;
                        if (vInfo.Date > cutoffDay)
                            continue;
                    }
                }

                if (!approvedTxsByAccount.TryGetValue(t.SavingAccountID, out var list))
                    approvedTxsByAccount[t.SavingAccountID] = list = new();
                list.Add((t.TxType, t.Amount, t.Narration));
            }

            var asOfResults = new List<SavingOpeningSnapshotRow>(rawAccounts.Count);
            foreach (var s in rawAccounts)
            {
                approvedTxsByAccount.TryGetValue(s.SavingAccountID, out var accTxs);
                bool hasOpeningTxn = accTxs != null && accTxs.Any(t => IsOpeningNarrationOrType(t.TxType, t.Narration));

                decimal baseBal;
                if (hasOpeningTxn)
                {
                    baseBal = 0m;
                }
                else if (s.IsLegacyAccount)
                {
                    baseBal = s.OpeningBalance;
                }
                else if (!hasAnyTxInDb.Contains(s.SavingAccountID) &&
                         !string.Equals(s.Status, "Pending", StringComparison.OrdinalIgnoreCase))
                {
                    baseBal = s.OpeningBalance;
                }
                else
                {
                    baseBal = 0m;
                }

                decimal netTx = 0m;
                if (accTxs != null)
                {
                    foreach (var t in accTxs)
                    {
                        if (IsCreditTxType(t.TxType))
                            netTx += t.Amount;
                        else
                            netTx -= t.Amount;
                    }
                }

                decimal balAsOf = Math.Round(baseBal + netTx, 2, MidpointRounding.AwayFromZero);

                DateTime? exitDt = closingDateMap.TryGetValue(s.SavingAccountID, out var cd)
                    ? cd
                    : (string.Equals(s.Status, "Closed", StringComparison.OrdinalIgnoreCase) ? s.ClosingDate?.Date : null);

                bool closedOnOrBeforeCutoff = exitDt.HasValue && exitDt.Value <= cutoffDay;

                // Exclude new post-01/04 accounts whose opening deposit voucher is still Pending (0 approved txs & 0 balance)
                if (!s.IsLegacyAccount && hasAnyTxInDb.Contains(s.SavingAccountID) && (accTxs == null || accTxs.Count == 0) && balAsOf == 0m)
                {
                    continue;
                }

                // Exclude accounts already closed on or before cutoff with zero remaining balance
                if (!includeClosedZeroBalance && closedOnOrBeforeCutoff && Math.Abs(balAsOf) < 0.01m)
                {
                    continue;
                }

                string currStatus = string.IsNullOrWhiteSpace(s.Status) ? "Active" : s.Status.Trim();
                string statusAsOf = currStatus;
                if (closedOnOrBeforeCutoff)
                {
                    statusAsOf = "Closed";
                }
                else if (string.Equals(currStatus, "Closed", StringComparison.OrdinalIgnoreCase))
                {
                    statusAsOf = "Active";
                }

                asOfResults.Add(new SavingOpeningSnapshotRow
                {
                    SavingAccountID = s.SavingAccountID,
                    BranchID = s.BranchID,
                    BranchName = s.BranchName ?? "मुख्य शाखा",
                    SchemeOrLedgerID = s.SavingSchemeID ?? s.LedgerID,
                    SavingSchemeID = s.SavingSchemeID,
                    LedgerID = s.LedgerID,
                    SchemeName = s.SchemeName ?? "बचत खाते",
                    RawAccountNo = s.AccountNo ?? string.Empty,
                    AccountNo = s.AccountNo ?? string.Empty,
                    LegacyAccountNo = s.LegacyAccountNumber ?? s.OldAccountNo ?? string.Empty,
                    OldAccountNo = s.OldAccountNo ?? string.Empty,
                    CifNo = s.CifNo ?? string.Empty,
                    CustomerName = FormatName(s.FirstName, s.MiddleName, s.LastName),
                    OpeningDate = s.OpeningDate.Date,
                    InterestRate = s.InterestRate,
                    OpeningBalance = balAsOf,
                    CurrentBalance = Math.Round(s.CurrentBalance, 2, MidpointRounding.AwayFromZero),
                    StatusAsOf = statusAsOf,
                    CurrentStatus = currStatus,
                    ExitDate = exitDt,
                    IsLegacyAccount = s.IsLegacyAccount
                });
            }

            return asOfResults;
        }
    }
}
