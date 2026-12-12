using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading.Tasks;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Bhisi.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace Bhisi.Api.Helpers
{
    public sealed class LoanOpeningSnapshotRow
    {
        public int LoanAccountID { get; set; }
        public int BranchID { get; set; }
        public string BranchName { get; set; } = "मुख्य शाखा";
        public int LoanRateID { get; set; }
        public string LoanCode { get; set; } = string.Empty;
        public string LoanType { get; set; } = string.Empty;
        public string SchemeName { get; set; } = "कर्ज खाते";
        public string LoanAccountNo { get; set; } = string.Empty;
        public string LegacyAccountNumber { get; set; } = string.Empty;
        public string CifNo { get; set; } = string.Empty;
        public string CustomerName { get; set; } = string.Empty;
        public DateTime DisbursementDate { get; set; }
        public DateTime OpeningDate { get; set; }
        public DateTime? MaturityDate { get; set; }
        public decimal SanctionedAmount { get; set; }
        public decimal InterestRate { get; set; }
        public decimal OpeningPrincipalBalance { get; set; }
        public decimal OpeningPurePrincipalBalance { get; set; }
        public decimal OpeningCapitalizedInterestAmount { get; set; }
        public decimal OpeningInterestBalance { get; set; }
        public decimal OpeningOverdueInterestBalance { get; set; }
        public decimal OpeningInterestProvisionBalance { get; set; }
        public decimal CurrentPrincipalBalance { get; set; }
        public decimal CurrentInterestBalance { get; set; }
        public decimal CurrentOverdueInterestBalance { get; set; }
        public string InitialNpaClassification { get; set; } = "Standard";
        public string StatusAsOf { get; set; } = "Active";
        public string CurrentStatus { get; set; } = "Active";
        public DateTime? ExitDate { get; set; }
        public bool IsOpeningBalance { get; set; }
    }

    /// <summary>
    /// Shared immutable opening-balance & historical point-in-time query/backfill helper for Loan Accounts.
    /// Ensures Opening Balance Reports, GL Opening Syncs, and Multi-Year / Mid-Year As-Of reports
    /// are never corrupted by post-opening collections, interest runs, recovery charges, or closures.
    /// </summary>
    public static class LoanOpeningQueryHelper
    {
        private sealed record ParsedAuditOpening(
            decimal PrincipalBalance,
            decimal PurePrincipalBalance,
            decimal CapitalizedInterestAmount,
            decimal InterestBalance,
            decimal OverdueInterestBalance,
            decimal InterestProvisionBalance);

        private sealed record BatchInterestEntry(
            int LoanAccountID,
            DateTime PostingDate,
            decimal Interest,
            bool Capitalized,
            decimal PenalInterest);

        private static string FormatName(string? first, string? middle, string? last)
        {
            return string.Join(" ", new[] { first, middle, last }
                .Where(s => !string.IsNullOrWhiteSpace(s))).Trim();
        }

        private static long ExtractSortKey(string? accNo)
        {
            if (string.IsNullOrWhiteSpace(accNo)) return long.MaxValue;
            string digits = new string(accNo.Where(char.IsDigit).ToArray());
            if (digits.Length > 0 && long.TryParse(digits, out long parsed))
                return parsed;
            return long.MaxValue;
        }

        public static decimal GetImmutableOpeningPrincipal(LoanAccount l) =>
            Math.Round(l.OpeningPrincipalBalance ?? l.PrincipalBalance, 2, MidpointRounding.AwayFromZero);

        public static decimal GetImmutableOpeningPurePrincipal(LoanAccount l)
        {
            if (l.OpeningPurePrincipalBalance.HasValue)
                return Math.Round(l.OpeningPurePrincipalBalance.Value, 2, MidpointRounding.AwayFromZero);
            decimal obPrin = GetImmutableOpeningPrincipal(l);
            decimal obCap = GetImmutableOpeningCapitalizedInterest(l);
            return l.PurePrincipalBalance > 0m && !l.OpeningPrincipalBalance.HasValue
                ? Math.Round(l.PurePrincipalBalance, 2, MidpointRounding.AwayFromZero)
                : Math.Max(0m, Math.Round(obPrin - obCap, 2, MidpointRounding.AwayFromZero));
        }

        public static decimal GetImmutableOpeningCapitalizedInterest(LoanAccount l) =>
            Math.Round(l.OpeningCapitalizedInterestAmount ?? l.CapitalizedInterestAmount, 2, MidpointRounding.AwayFromZero);

        public static decimal GetImmutableOpeningInterest(LoanAccount l) =>
            Math.Round(l.OpeningInterestBalance ?? l.InterestBalance, 2, MidpointRounding.AwayFromZero);

        public static decimal GetImmutableOpeningOverdueInterest(LoanAccount l) =>
            Math.Round(l.OpeningOverdueInterestBalance ?? l.OverdueInterestBalance, 2, MidpointRounding.AwayFromZero);

        public static decimal GetImmutableOpeningProvision(LoanAccount l) =>
            Math.Round(l.OpeningInterestProvisionBalance ?? l.InterestProvisionBalance, 2, MidpointRounding.AwayFromZero);

        private static bool TryGetDecimal(JsonElement obj, string propName, out decimal value)
        {
            value = 0m;
            if (obj.ValueKind != JsonValueKind.Object) return false;
            if (obj.TryGetProperty(propName, out var el) && el.ValueKind == JsonValueKind.Number && el.TryGetDecimal(out value))
                return true;
            foreach (var prop in obj.EnumerateObject())
            {
                if (string.Equals(prop.Name, propName, StringComparison.OrdinalIgnoreCase) &&
                    prop.Value.ValueKind == JsonValueKind.Number &&
                    prop.Value.TryGetDecimal(out value))
                {
                    return true;
                }
            }
            return false;
        }

        private static ParsedAuditOpening? TryParseAuditOpeningPayload(string? action, string? details)
        {
            if (string.IsNullOrWhiteSpace(details)) return null;
            int idx = details.IndexOf("Payload:", StringComparison.OrdinalIgnoreCase);
            if (idx < 0) return null;
            string json = details.Substring(idx + "Payload:".Length).Trim();
            if (string.IsNullOrWhiteSpace(json)) return null;

            try
            {
                using var doc = JsonDocument.Parse(json);
                var root = doc.RootElement;
                JsonElement target = root;

                if (string.Equals(action, "LOAN_OPENING_BALANCE_UPDATED", StringComparison.OrdinalIgnoreCase))
                {
                    if (root.TryGetProperty("NewValues", out var nv) && nv.ValueKind == JsonValueKind.Object)
                        target = nv;
                }

                if (!TryGetDecimal(target, "PrincipalBalance", out decimal prin)) return null;
                TryGetDecimal(target, "PurePrincipalBalance", out decimal pure);
                TryGetDecimal(target, "CapitalizedInterestAmount", out decimal capInt);
                TryGetDecimal(target, "InterestBalance", out decimal intBal);
                TryGetDecimal(target, "OverdueInterestBalance", out decimal ovBal);
                TryGetDecimal(target, "InterestProvisionBalance", out decimal provBal);

                if (pure <= 0m && prin > 0m)
                    pure = Math.Max(0m, prin - capInt);

                return new ParsedAuditOpening(
                    Math.Round(prin, 2, MidpointRounding.AwayFromZero),
                    Math.Round(pure, 2, MidpointRounding.AwayFromZero),
                    Math.Round(capInt, 2, MidpointRounding.AwayFromZero),
                    Math.Round(intBal, 2, MidpointRounding.AwayFromZero),
                    Math.Round(ovBal, 2, MidpointRounding.AwayFromZero),
                    Math.Round(provBal, 2, MidpointRounding.AwayFromZero));
            }
            catch
            {
                return null;
            }
        }

        private static async Task<List<BatchInterestEntry>> LoadPostedBatchInterestEntriesAsync(
            AppDbContext context,
            HashSet<int> accountIdSet)
        {
            var results = new List<BatchInterestEntry>();
            if (accountIdSet.Count == 0) return results;

            var logs = await context.AuditLogs.AsNoTracking()
                .Where(a => a.Action == "LOAN_INTEREST_POSTING_BATCH" && a.Details != null && a.Details.Contains(VoucherRollbackAndDeleteService.BatchSnapshotPrefix))
                .Select(a => new { a.EntityID, a.Timestamp, a.Details })
                .ToListAsync();

            if (logs.Count == 0) return results;

            var voucherNos = logs
                .Select(l => (l.EntityID ?? string.Empty).Trim())
                .Where(v => !string.IsNullOrEmpty(v))
                .Distinct()
                .ToList();

            var voucherMap = new Dictionary<string, (DateTime Date, string Status)>(StringComparer.OrdinalIgnoreCase);
            for (int i = 0; i < voucherNos.Count; i += 500)
            {
                var chunk = voucherNos.Skip(i).Take(500).ToList();
                var vRows = await context.Vouchers.AsNoTracking()
                    .Where(v => chunk.Contains(v.VoucherNo))
                    .Select(v => new { v.VoucherNo, v.VoucherDate, v.Status })
                    .ToListAsync();
                foreach (var v in vRows)
                {
                    if (!string.IsNullOrWhiteSpace(v.VoucherNo))
                        voucherMap[v.VoucherNo.Trim()] = (v.VoucherDate.Date, v.Status ?? "Approved");
                }
            }

            foreach (var log in logs)
            {
                string vNo = (log.EntityID ?? string.Empty).Trim();
                DateTime postDate = log.Timestamp.Date;
                if (!string.IsNullOrEmpty(vNo) && voucherMap.TryGetValue(vNo, out var vInfo))
                {
                    if (string.Equals(vInfo.Status, "Rejected", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(vInfo.Status, "Cancelled", StringComparison.OrdinalIgnoreCase))
                        continue;
                    postDate = vInfo.Date;
                }
                else if (!string.IsNullOrEmpty(vNo) && voucherMap.Count > 0)
                {
                    // Voucher was deleted/rolled back — do not count rolled-back interest batch
                    continue;
                }

                string details = log.Details!;
                int snapIdx = details.IndexOf(VoucherRollbackAndDeleteService.BatchSnapshotPrefix, StringComparison.Ordinal);
                if (snapIdx < 0) continue;
                int jsonStart = snapIdx + VoucherRollbackAndDeleteService.BatchSnapshotPrefix.Length;
                int jsonEnd = details.LastIndexOf(']');
                if (jsonEnd <= jsonStart) continue;

                // Trim trailing ']' wrapper around [BATCH_SNAPSHOT:[...]]
                string rawJson = details.Substring(jsonStart, jsonEnd - jsonStart).Trim();
                if (!rawJson.EndsWith("]")) rawJson += "]";

                try
                {
                    var snaps = JsonSerializer.Deserialize<List<LoanInterestBatchAccountSnapshot>>(rawJson);
                    if (snaps == null) continue;
                    foreach (var s in snaps)
                    {
                        if (!accountIdSet.Contains(s.LoanAccountID)) continue;
                        results.Add(new BatchInterestEntry(s.LoanAccountID, postDate, s.Interest, s.Capitalized, s.PenalInterest));
                    }
                }
                catch
                {
                    // Ignore malformed legacy audit entries safely
                }
            }

            return results;
        }

        /// <summary>
        /// Checks whether any loan collections, disbursements, debit recovery expenses, or batch interest postings exist after cutoffEnd.
        /// </summary>
        public static async Task<bool> HasPostCutoffLoanActivityAsync(AppDbContext context, DateTime cutoffEnd)
        {
            if (await context.LoanCollections.AsNoTracking().AnyAsync(c => c.CollectionDate > cutoffEnd) ||
                await context.LoanDisbursements.AsNoTracking().AnyAsync(d => d.DisbursementDate > cutoffEnd) ||
                await context.Sec101LegalExpenses.AsNoTracking().AnyAsync(e => e.IsDebitedToLoan && e.ExpenseDate > cutoffEnd))
            {
                return true;
            }

            return await context.AuditLogs.AsNoTracking()
                .AnyAsync(a => a.Action == "LOAN_INTEREST_POSTING_BATCH" && a.Details != null && a.Timestamp > cutoffEnd);
        }

        /// <summary>
        /// Returns the latest posted interest and penal posting dates on or before cutoffEnd for an account.
        /// </summary>
        public static async Task<(DateTime? LastInterestDate, DateTime? LastPenalDate)> GetLatestPostedInterestDatesAsync(
            AppDbContext context,
            int loanAccountId,
            DateTime cutoffEnd)
        {
            var entries = await LoadPostedBatchInterestEntriesAsync(context, new HashSet<int> { loanAccountId });
            var valid = entries.Where(e => e.PostingDate <= cutoffEnd).ToList();
            DateTime? lastInt = valid.Any() ? valid.Max(e => (DateTime?)e.PostingDate) : null;
            DateTime? lastPenal = valid.Where(e => e.PenalInterest > 0m).Select(e => (DateTime?)e.PostingDate).DefaultIfEmpty(null).Max();
            return (lastInt, lastPenal);
        }

        /// <summary>
        /// Idempotently backfills immutable Opening* columns for existing IsOpeningBalance=true LoanAccounts
        /// where OpeningPrincipalBalance is still NULL.
        /// Tier 1: Restores exact original payload from AuditLogs (LOAN_OPENING_BALANCE_UPDATED / CREATED).
        /// Tier 2: Reverses post-opening collections, disbursements, principal charges &amp; capitalized interest batches.
        /// </summary>
        public static async Task<int> BackfillMissingOpeningSnapshotsAsync(AppDbContext context)
        {
            var missingLoans = await context.LoanAccounts
                .Where(l => l.IsOpeningBalance && l.OpeningPrincipalBalance == null)
                .ToListAsync();

            if (missingLoans.Count == 0) return 0;

            var loanIdSet = missingLoans.Select(l => l.LoanAccountID).ToHashSet();
            var entityIdStrings = missingLoans.Select(l => l.LoanAccountID.ToString()).ToList();

            // Tier 1: Forensic AuditLog lookup (latest LOAN_OPENING_BALANCE_UPDATED or LOAN_OPENING_BALANCE_CREATED per account)
            var auditLookup = new Dictionary<int, ParsedAuditOpening>();
            for (int i = 0; i < entityIdStrings.Count; i += 500)
            {
                var chunk = entityIdStrings.Skip(i).Take(500).ToList();
                var auditRows = await context.AuditLogs.AsNoTracking()
                    .Where(a => a.EntityName == "LoanAccount" &&
                                chunk.Contains(a.EntityID) &&
                                (a.Action == "LOAN_OPENING_BALANCE_UPDATED" || a.Action == "LOAN_OPENING_BALANCE_CREATED"))
                    .OrderByDescending(a => a.Timestamp)
                    .ThenByDescending(a => a.AuditLogID)
                    .Select(a => new { a.EntityID, a.Action, a.Details })
                    .ToListAsync();

                foreach (var row in auditRows)
                {
                    if (!int.TryParse(row.EntityID, out int accId) || auditLookup.ContainsKey(accId)) continue;
                    var parsed = TryParseAuditOpeningPayload(row.Action, row.Details);
                    if (parsed != null)
                        auditLookup[accId] = parsed;
                }
            }

            // Tier 2 fallback data for accounts without AuditLog payloads
            var fallbackIds = missingLoans
                .Where(l => !auditLookup.ContainsKey(l.LoanAccountID))
                .Select(l => l.LoanAccountID)
                .ToList();

            var collectionsByAcc = new Dictionary<int, List<(DateTime Date, decimal Prin, decimal RecInt, decimal IntWaiv, decimal BookedPen, decimal PenWaiv)>>();
            var disbByAcc = new Dictionary<int, List<(DateTime Date, decimal Amt)>>();
            var chargesByAcc = new Dictionary<int, List<(DateTime Date, decimal Amt)>>();
            var batchIntByAcc = new Dictionary<int, List<BatchInterestEntry>>();

            if (fallbackIds.Count > 0)
            {
                var fallbackSet = fallbackIds.ToHashSet();
                for (int i = 0; i < fallbackIds.Count; i += 500)
                {
                    var chunk = fallbackIds.Skip(i).Take(500).ToList();
                    var colRows = await context.LoanCollections.AsNoTracking()
                        .Where(c => chunk.Contains(c.LoanAccountID) &&
                                    (c.Voucher == null || (c.Voucher.Status != "Rejected" && c.Voucher.Status != "Cancelled")))
                        .Select(c => new
                        {
                            c.LoanAccountID,
                            Date = c.CollectionDate.Date,
                            c.PrincipalCollected,
                            c.ReceivableInterestCollected,
                            c.InterestWaived,
                            BookedPen = c.BookedPenaltySettled ?? 0m,
                            c.PenaltyWaived
                        })
                        .ToListAsync();
                    foreach (var c in colRows)
                    {
                        if (!collectionsByAcc.TryGetValue(c.LoanAccountID, out var list))
                            collectionsByAcc[c.LoanAccountID] = list = new();
                        list.Add((c.Date, c.PrincipalCollected, c.ReceivableInterestCollected, c.InterestWaived, c.BookedPen, c.PenaltyWaived));
                    }

                    var disbRows = await context.LoanDisbursements.AsNoTracking()
                        .Where(d => chunk.Contains(d.LoanAccountID) &&
                                    d.PaymentMode != "Opening Balance" &&
                                    (d.Remarks == null || !d.Remarks.Contains("Opening Balance")) &&
                                    (d.Voucher == null || (d.Voucher.Status != "Rejected" && d.Voucher.Status != "Cancelled")))
                        .Select(d => new { d.LoanAccountID, Date = d.DisbursementDate.Date, d.DisbursementAmount })
                        .ToListAsync();
                    foreach (var d in disbRows)
                    {
                        if (!disbByAcc.TryGetValue(d.LoanAccountID, out var list))
                            disbByAcc[d.LoanAccountID] = list = new();
                        list.Add((d.Date, d.DisbursementAmount));
                    }

                    var chgRows = await context.Sec101LegalExpenses.AsNoTracking()
                        .Where(e => chunk.Contains(e.LoanAccountId) &&
                                    e.IsDebitedToLoan &&
                                    e.CapitalizeToLoanPrincipal &&
                                    e.IsPrincipalApplied &&
                                    (e.Voucher == null || e.Voucher.Status == "Approved"))
                        .Select(e => new { LoanAccountID = e.LoanAccountId, Date = e.ExpenseDate.Date, e.Amount })
                        .ToListAsync();
                    foreach (var chg in chgRows)
                    {
                        if (!chargesByAcc.TryGetValue(chg.LoanAccountID, out var list))
                            chargesByAcc[chg.LoanAccountID] = list = new();
                        list.Add((chg.Date, chg.Amount));
                    }
                }

                var batchEntries = await LoadPostedBatchInterestEntriesAsync(context, fallbackSet);
                foreach (var b in batchEntries)
                {
                    if (!batchIntByAcc.TryGetValue(b.LoanAccountID, out var list))
                        batchIntByAcc[b.LoanAccountID] = list = new();
                    list.Add(b);
                }
            }

            foreach (var loan in missingLoans)
            {
                if (auditLookup.TryGetValue(loan.LoanAccountID, out var snap))
                {
                    loan.OpeningPrincipalBalance = snap.PrincipalBalance;
                    loan.OpeningPurePrincipalBalance = snap.PurePrincipalBalance;
                    loan.OpeningCapitalizedInterestAmount = snap.CapitalizedInterestAmount;
                    loan.OpeningInterestBalance = snap.InterestBalance;
                    loan.OpeningOverdueInterestBalance = snap.OverdueInterestBalance;
                    loan.OpeningInterestProvisionBalance = snap.InterestProvisionBalance;
                    continue;
                }

                DateTime obDate = loan.OpeningDate.Date;
                decimal postCollPrin = 0m, postRecInt = 0m, postIntWaiv = 0m, postBookedPen = 0m, postPenWaiv = 0m;
                if (collectionsByAcc.TryGetValue(loan.LoanAccountID, out var cols))
                {
                    foreach (var c in cols.Where(x => x.Date > obDate))
                    {
                        postCollPrin += c.Prin;
                        postRecInt += c.RecInt;
                        postIntWaiv += c.IntWaiv;
                        postBookedPen += c.BookedPen;
                        postPenWaiv += c.PenWaiv;
                    }
                }

                decimal postDisb = disbByAcc.TryGetValue(loan.LoanAccountID, out var disbs)
                    ? disbs.Where(x => x.Date > obDate).Sum(x => x.Amt)
                    : 0m;
                decimal postChg = chargesByAcc.TryGetValue(loan.LoanAccountID, out var chgs)
                    ? chgs.Where(x => x.Date > obDate).Sum(x => x.Amt)
                    : 0m;

                decimal postCapInt = 0m, postSepInt = 0m, postPenPosted = 0m;
                if (batchIntByAcc.TryGetValue(loan.LoanAccountID, out var batches))
                {
                    foreach (var b in batches.Where(x => x.PostingDate > obDate))
                    {
                        if (b.Capitalized) postCapInt += b.Interest;
                        else postSepInt += b.Interest;
                        postPenPosted += b.PenalInterest;
                    }
                }

                decimal obPrin = Math.Max(0m, Math.Round(
                    loan.PrincipalBalance + postCollPrin - postDisb - postChg - postCapInt,
                    2, MidpointRounding.AwayFromZero));
                decimal obCap = Math.Max(0m, Math.Round(loan.CapitalizedInterestAmount - postCapInt, 2, MidpointRounding.AwayFromZero));
                decimal obPure = (postCollPrin == 0m && postDisb == 0m && postChg == 0m && postCapInt == 0m && loan.PurePrincipalBalance > 0m)
                    ? Math.Round(loan.PurePrincipalBalance, 2, MidpointRounding.AwayFromZero)
                    : Math.Max(0m, Math.Round(obPrin - obCap, 2, MidpointRounding.AwayFromZero));
                decimal obInt = Math.Max(0m, Math.Round(loan.InterestBalance + postRecInt + postIntWaiv - postSepInt, 2, MidpointRounding.AwayFromZero));
                decimal obOv = Math.Max(0m, Math.Round(loan.OverdueInterestBalance + postBookedPen + postPenWaiv - postPenPosted, 2, MidpointRounding.AwayFromZero));

                loan.OpeningPrincipalBalance = obPrin;
                loan.OpeningPurePrincipalBalance = obPure;
                loan.OpeningCapitalizedInterestAmount = obCap;
                loan.OpeningInterestBalance = obInt;
                loan.OpeningOverdueInterestBalance = obOv;
                loan.OpeningInterestProvisionBalance = Math.Round(loan.InterestProvisionBalance, 2, MidpointRounding.AwayFromZero);
            }

            await context.SaveChangesAsync();
            return missingLoans.Count;
        }

        /// <summary>
        /// Returns immutable opening balance rows (useAsOfSnapshot=false, e.g. initial FY 31/03/2026)
        /// OR exact historical point-in-time loan snapshot rows (useAsOfSnapshot=true, e.g. mid-year or next FY 31/03/2027).
        /// </summary>
        public static async Task<List<LoanOpeningSnapshotRow>> GetLoanSnapshotsAsync(
            AppDbContext context,
            int? branchId,
            DateTime effectiveCutoffDate,
            bool useAsOfSnapshot)
        {
            if (await context.LoanAccounts.AsNoTracking().AnyAsync(l => l.IsOpeningBalance && l.OpeningPrincipalBalance == null))
            {
                await BackfillMissingOpeningSnapshotsAsync(context);
            }

            DateTime cutoffDate = effectiveCutoffDate.Date;
            DateTime cutoffEnd = cutoffDate.AddDays(1);

            IQueryable<LoanAccount> accQ = context.LoanAccounts.AsNoTracking();
            if (branchId.HasValue && branchId.Value > 0)
                accQ = accQ.Where(l => l.BranchID == branchId.Value);

            if (!useAsOfSnapshot)
            {
                accQ = accQ.Where(l => l.IsOpeningBalance);
            }
            else
            {
                accQ = accQ.Where(l =>
                    (l.IsOpeningBalance && l.OpeningDate < cutoffEnd) ||
                    (!l.IsOpeningBalance && ((l.LoanDisbursementDate ?? l.OpeningDate) < cutoffEnd)));
            }

            var rawAccounts = await accQ
                .Select(l => new
                {
                    l.LoanAccountID,
                    l.BranchID,
                    BranchName = l.Branch != null ? l.Branch.BranchName : "मुख्य शाखा",
                    l.LoanRateID,
                    LoanCode = l.LoanRate != null ? (l.LoanRate.LoanCode ?? "") : "",
                    LoanType = l.LoanRate != null ? (l.LoanRate.LoanType ?? "") : "",
                    LoanShortName = l.LoanRate != null ? (l.LoanRate.ShortName ?? "") : "",
                    l.LoanAccountNo,
                    l.LegacyAccountNumber,
                    l.LegacyAccountId,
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
                    l.LoanDisbursementDate,
                    l.OpeningDate,
                    l.MaturityDate,
                    l.SanctionedAmount,
                    l.InterestRate,
                    l.PrincipalBalance,
                    l.PurePrincipalBalance,
                    l.CapitalizedInterestAmount,
                    l.InterestBalance,
                    l.OverdueInterestBalance,
                    l.InterestProvisionBalance,
                    l.OpeningPrincipalBalance,
                    l.OpeningPurePrincipalBalance,
                    l.OpeningCapitalizedInterestAmount,
                    l.OpeningInterestBalance,
                    l.OpeningOverdueInterestBalance,
                    l.OpeningInterestProvisionBalance,
                    l.InitialNpaClassification,
                    l.Status,
                    l.IsOpeningBalance
                })
                .ToListAsync();

            if (rawAccounts.Count == 0) return new List<LoanOpeningSnapshotRow>();

            var accIds = rawAccounts.Select(a => a.LoanAccountID).ToList();

            if (!useAsOfSnapshot)
            {
                // Determine latest collection date per account so accounts closed AFTER initial cutoff still show StatusAsOf = "Active"
                var maxCollDateMap = new Dictionary<int, DateTime>();
                for (int i = 0; i < accIds.Count; i += 1000)
                {
                    var chunk = accIds.Skip(i).Take(1000).ToList();
                    var colDates = await context.LoanCollections.AsNoTracking()
                        .Where(c => chunk.Contains(c.LoanAccountID) &&
                                    (c.Voucher == null || (
                                        (c.Voucher.Status == "Approved" || c.Voucher.Status == "Posted" || c.Voucher.Status == null || c.Voucher.Status == "") &&
                                        c.Voucher.Status != "Pending" &&
                                        c.Voucher.Status != "Draft" &&
                                        c.Voucher.Status != "Rejected" &&
                                        c.Voucher.Status != "Cancelled")))
                        .GroupBy(c => c.LoanAccountID)
                        .Select(g => new { LoanAccountID = g.Key, MaxDate = g.Max(x => x.CollectionDate) })
                        .ToListAsync();
                    foreach (var row in colDates)
                        maxCollDateMap[row.LoanAccountID] = row.MaxDate.Date;
                }

                var rows = rawAccounts.Select(l =>
                {
                    decimal obPrin = Math.Round(l.OpeningPrincipalBalance ?? l.PrincipalBalance, 2, MidpointRounding.AwayFromZero);
                    decimal obCap = Math.Round(l.OpeningCapitalizedInterestAmount ?? l.CapitalizedInterestAmount, 2, MidpointRounding.AwayFromZero);
                    decimal obPure = l.OpeningPurePrincipalBalance.HasValue
                        ? Math.Round(l.OpeningPurePrincipalBalance.Value, 2, MidpointRounding.AwayFromZero)
                        : (!l.OpeningPrincipalBalance.HasValue && l.PurePrincipalBalance > 0m
                            ? Math.Round(l.PurePrincipalBalance, 2, MidpointRounding.AwayFromZero)
                            : Math.Max(0m, Math.Round(obPrin - obCap, 2, MidpointRounding.AwayFromZero)));
                    decimal obInt = Math.Round(l.OpeningInterestBalance ?? l.InterestBalance, 2, MidpointRounding.AwayFromZero);
                    decimal obOv = Math.Round(l.OpeningOverdueInterestBalance ?? l.OverdueInterestBalance, 2, MidpointRounding.AwayFromZero);
                    decimal obProv = Math.Round(l.OpeningInterestProvisionBalance ?? l.InterestProvisionBalance, 2, MidpointRounding.AwayFromZero);

                    string currStatus = string.IsNullOrWhiteSpace(l.Status) ? "Active" : l.Status.Trim();
                    string statusAsOf = currStatus;
                    DateTime? exitDate = null;
                    if (currStatus.StartsWith("Closed", StringComparison.OrdinalIgnoreCase))
                    {
                        DateTime accRefCutoff = l.OpeningDate.Date > cutoffDate ? l.OpeningDate.Date : cutoffDate;
                        bool hasLastCol = maxCollDateMap.TryGetValue(l.LoanAccountID, out var lastColDt);
                        bool closedAfterCutoff =
                            (hasLastCol && lastColDt > accRefCutoff) ||
                            obPrin > 0.01m;
                        if (closedAfterCutoff)
                        {
                            statusAsOf = "Active";
                            if (hasLastCol && lastColDt > accRefCutoff)
                                exitDate = lastColDt;
                        }
                    }

                    string resolvedSchemeName = !string.IsNullOrWhiteSpace(l.LoanShortName)
                        ? l.LoanShortName.Trim()
                        : (!string.IsNullOrWhiteSpace(l.LoanType) ? l.LoanType.Trim() : "कर्ज खाते");

                    string resolvedLegacyNo = !string.IsNullOrWhiteSpace(l.LegacyAccountNumber)
                        ? l.LegacyAccountNumber.Trim()
                        : (l.LegacyAccountId.HasValue && l.LegacyAccountId.Value > 0 ? l.LegacyAccountId.Value.ToString() : "");

                    return new LoanOpeningSnapshotRow
                    {
                        LoanAccountID = l.LoanAccountID,
                        BranchID = l.BranchID,
                        BranchName = l.BranchName ?? "मुख्य शाखा",
                        LoanRateID = l.LoanRateID,
                        LoanCode = (l.LoanCode ?? "").Trim(),
                        LoanType = (l.LoanType ?? "").Trim(),
                        SchemeName = resolvedSchemeName,
                        LoanAccountNo = l.LoanAccountNo ?? "",
                        LegacyAccountNumber = resolvedLegacyNo,
                        CifNo = l.CifNo ?? "",
                        CustomerName = FormatName(l.FirstName, l.MiddleName, l.LastName),
                        DisbursementDate = (l.LoanDisbursementDate ?? l.OpeningDate).Date,
                        OpeningDate = l.OpeningDate.Date,
                        MaturityDate = l.MaturityDate?.Date,
                        SanctionedAmount = Math.Round(l.SanctionedAmount, 2, MidpointRounding.AwayFromZero),
                        InterestRate = l.InterestRate,
                        OpeningPrincipalBalance = obPrin,
                        OpeningPurePrincipalBalance = obPure,
                        OpeningCapitalizedInterestAmount = obCap,
                        OpeningInterestBalance = obInt,
                        OpeningOverdueInterestBalance = obOv,
                        OpeningInterestProvisionBalance = obProv,
                        CurrentPrincipalBalance = Math.Round(l.PrincipalBalance, 2, MidpointRounding.AwayFromZero),
                        CurrentInterestBalance = Math.Round(l.InterestBalance, 2, MidpointRounding.AwayFromZero),
                        CurrentOverdueInterestBalance = Math.Round(l.OverdueInterestBalance, 2, MidpointRounding.AwayFromZero),
                        InitialNpaClassification = string.IsNullOrWhiteSpace(l.InitialNpaClassification) ? "Standard" : l.InitialNpaClassification,
                        StatusAsOf = statusAsOf,
                        CurrentStatus = currStatus,
                        ExitDate = exitDate,
                        IsOpeningBalance = l.IsOpeningBalance
                    };
                })
                .OrderBy(r => r.SchemeName)
                .ThenBy(r => ExtractSortKey(r.LoanAccountNo))
                .ThenBy(r => r.LoanAccountNo)
                .ThenBy(r => r.LoanAccountID)
                .ToList();

                return rows;
            }

            // As-Of / Multi-Year Mode: compute exact balances on effectiveCutoffDate across both Opening & New Loans
            // Strictly excludes Pending / Draft / Rejected / Cancelled vouchers so Loan Sub-Ledger matches Loan GL 100%.
            var accIdSet = accIds.ToHashSet();
            var collectionsByAcc = new Dictionary<int, List<(DateTime Date, decimal Prin, decimal RecInt, decimal IntWaiv, decimal BookedPen, decimal PenWaiv, bool IsOts)>>();
            var disbByAcc = new Dictionary<int, List<(DateTime Date, decimal Amt, bool IsOb)>>();
            var hasAnyDisbRowSet = new HashSet<int>();
            var chargesByAcc = new Dictionary<int, List<(DateTime Date, decimal Amt)>>();

            for (int i = 0; i < accIds.Count; i += 1000)
            {
                var chunk = accIds.Skip(i).Take(1000).ToList();
                var colRows = await context.LoanCollections.AsNoTracking()
                    .Where(c => chunk.Contains(c.LoanAccountID) &&
                                c.CollectionDate < cutoffEnd &&
                                (c.Voucher == null || (
                                    (c.Voucher.Status == "Approved" || c.Voucher.Status == "Posted" || c.Voucher.Status == null || c.Voucher.Status == "") &&
                                    c.Voucher.Status != "Pending" &&
                                    c.Voucher.Status != "Draft" &&
                                    c.Voucher.Status != "Unpassed" &&
                                    c.Voucher.Status != "Rejected" &&
                                    c.Voucher.Status != "Cancelled")))
                    .Select(c => new
                    {
                        c.LoanAccountID,
                        Date = c.CollectionDate.Date,
                        c.PrincipalCollected,
                        c.ReceivableInterestCollected,
                        c.InterestWaived,
                        BookedPen = c.BookedPenaltySettled ?? 0m,
                        c.PenaltyWaived,
                        c.IsOTS
                    })
                    .ToListAsync();
                foreach (var c in colRows)
                {
                    if (!collectionsByAcc.TryGetValue(c.LoanAccountID, out var list))
                        collectionsByAcc[c.LoanAccountID] = list = new();
                    list.Add((c.Date, c.PrincipalCollected, c.ReceivableInterestCollected, c.InterestWaived, c.BookedPen, c.PenaltyWaived, c.IsOTS));
                }

                var allDisbAccIds = await context.LoanDisbursements.AsNoTracking()
                    .Where(d => chunk.Contains(d.LoanAccountID))
                    .Select(d => d.LoanAccountID)
                    .Distinct()
                    .ToListAsync();
                foreach (var id in allDisbAccIds) hasAnyDisbRowSet.Add(id);

                var disbRows = await context.LoanDisbursements.AsNoTracking()
                    .Where(d => chunk.Contains(d.LoanAccountID) &&
                                d.DisbursementDate < cutoffEnd &&
                                (d.Voucher == null || (
                                    (d.Voucher.Status == "Approved" || d.Voucher.Status == "Posted" || d.Voucher.Status == null || d.Voucher.Status == "") &&
                                    d.Voucher.Status != "Pending" &&
                                    d.Voucher.Status != "Draft" &&
                                    d.Voucher.Status != "Unpassed" &&
                                    d.Voucher.Status != "Rejected" &&
                                    d.Voucher.Status != "Cancelled")))
                    .Select(d => new
                    {
                        d.LoanAccountID,
                        Date = d.DisbursementDate.Date,
                        d.DisbursementAmount,
                        IsOb = d.PaymentMode == "Opening Balance" || (d.Remarks != null && d.Remarks.Contains("Opening Balance"))
                    })
                    .ToListAsync();
                foreach (var d in disbRows)
                {
                    if (!disbByAcc.TryGetValue(d.LoanAccountID, out var list))
                        disbByAcc[d.LoanAccountID] = list = new();
                    list.Add((d.Date, d.DisbursementAmount, d.IsOb));
                }

                var chgRows = await context.Sec101LegalExpenses.AsNoTracking()
                    .Where(e => chunk.Contains(e.LoanAccountId) &&
                                e.IsDebitedToLoan &&
                                e.CapitalizeToLoanPrincipal &&
                                e.IsPrincipalApplied &&
                                e.ExpenseDate < cutoffEnd &&
                                (e.Voucher == null || e.Voucher.Status == "Approved"))
                    .Select(e => new { LoanAccountID = e.LoanAccountId, Date = e.ExpenseDate.Date, e.Amount })
                    .ToListAsync();
                foreach (var chg in chgRows)
                {
                    if (!chargesByAcc.TryGetValue(chg.LoanAccountID, out var list))
                        chargesByAcc[chg.LoanAccountID] = list = new();
                    list.Add((chg.Date, chg.Amount));
                }
            }

            var closedLiveIds = rawAccounts
                .Where(a => !string.IsNullOrWhiteSpace(a.Status) && a.Status.Trim().StartsWith("Closed", StringComparison.OrdinalIgnoreCase))
                .Select(a => a.LoanAccountID)
                .ToList();
            var postCutoffExitDateMap = new Dictionary<int, DateTime>();
            if (closedLiveIds.Count > 0)
            {
                for (int i = 0; i < closedLiveIds.Count; i += 500)
                {
                    var chunk = closedLiveIds.Skip(i).Take(500).ToList();
                    var postCols = await context.LoanCollections.AsNoTracking()
                        .Where(c => chunk.Contains(c.LoanAccountID) &&
                                    c.CollectionDate >= cutoffEnd &&
                                    (c.Voucher == null || (
                                        (c.Voucher.Status == "Approved" || c.Voucher.Status == "Posted" || c.Voucher.Status == null || c.Voucher.Status == "") &&
                                        c.Voucher.Status != "Pending" &&
                                        c.Voucher.Status != "Draft" &&
                                        c.Voucher.Status != "Unpassed" &&
                                        c.Voucher.Status != "Rejected" &&
                                        c.Voucher.Status != "Cancelled")))
                        .GroupBy(c => c.LoanAccountID)
                        .Select(g => new { LoanAccountID = g.Key, MaxDate = g.Max(x => x.CollectionDate) })
                        .ToListAsync();
                    foreach (var row in postCols)
                        postCutoffExitDateMap[row.LoanAccountID] = row.MaxDate.Date;
                }
            }

            var batchEntriesAll = await LoadPostedBatchInterestEntriesAsync(context, accIdSet);
            var batchByAcc = batchEntriesAll
                .Where(b => b.PostingDate < cutoffEnd)
                .GroupBy(b => b.LoanAccountID)
                .ToDictionary(g => g.Key, g => g.ToList());

            var asOfResults = new List<LoanOpeningSnapshotRow>();
            foreach (var l in rawAccounts)
            {
                DateTime obDate = l.OpeningDate.Date;
                decimal basePrin, basePure, baseCap, baseInt, baseOv, baseProv;

                if (l.IsOpeningBalance)
                {
                    basePrin = Math.Round(l.OpeningPrincipalBalance ?? l.PrincipalBalance, 2, MidpointRounding.AwayFromZero);
                    baseCap = Math.Round(l.OpeningCapitalizedInterestAmount ?? l.CapitalizedInterestAmount, 2, MidpointRounding.AwayFromZero);
                    basePure = l.OpeningPurePrincipalBalance.HasValue
                        ? Math.Round(l.OpeningPurePrincipalBalance.Value, 2, MidpointRounding.AwayFromZero)
                        : Math.Max(0m, Math.Round(basePrin - baseCap, 2, MidpointRounding.AwayFromZero));
                    baseInt = Math.Round(l.OpeningInterestBalance ?? l.InterestBalance, 2, MidpointRounding.AwayFromZero);
                    baseOv = Math.Round(l.OpeningOverdueInterestBalance ?? l.OverdueInterestBalance, 2, MidpointRounding.AwayFromZero);
                    baseProv = Math.Round(l.OpeningInterestProvisionBalance ?? l.InterestProvisionBalance, 2, MidpointRounding.AwayFromZero);
                }
                else
                {
                    decimal disbSum = disbByAcc.TryGetValue(l.LoanAccountID, out var dList)
                        ? dList.Sum(d => d.Amt)
                        : 0m;
                    if (disbSum <= 0m)
                    {
                        // If a LoanDisbursement row exists in DB (e.g. Pending / Rejected / post-cutoff), do NOT include this loan!
                        if (hasAnyDisbRowSet.Contains(l.LoanAccountID) ||
                            string.Equals(l.Status, "Pending", StringComparison.OrdinalIgnoreCase) ||
                            string.Equals(l.Status, "Rejected", StringComparison.OrdinalIgnoreCase) ||
                            string.Equals(l.Status, "Cancelled", StringComparison.OrdinalIgnoreCase))
                        {
                            continue;
                        }
                        disbSum = l.SanctionedAmount;
                    }
                    basePrin = Math.Round(disbSum, 2, MidpointRounding.AwayFromZero);
                    basePure = basePrin;
                    baseCap = 0m;
                    baseInt = 0m;
                    baseOv = 0m;
                    baseProv = 0m;
                }

                // Additions & deductions after OpeningDate (for OpeningBalance loans) or all up to cutoff (for new loans)
                decimal addDisb = 0m;
                if (l.IsOpeningBalance && disbByAcc.TryGetValue(l.LoanAccountID, out var obDisbs))
                    addDisb = obDisbs.Where(d => !d.IsOb && d.Date > obDate).Sum(d => d.Amt);

                decimal addCharges = 0m;
                if (chargesByAcc.TryGetValue(l.LoanAccountID, out var chgs))
                    addCharges = chgs.Where(e => !l.IsOpeningBalance || e.Date > obDate).Sum(e => e.Amt);

                decimal addCapInt = 0m, addSepInt = 0m, addPenal = 0m;
                if (batchByAcc.TryGetValue(l.LoanAccountID, out var batches))
                {
                    foreach (var b in batches.Where(x => !l.IsOpeningBalance || x.PostingDate > obDate))
                    {
                        if (b.Capitalized) addCapInt += b.Interest;
                        else addSepInt += b.Interest;
                        addPenal += b.PenalInterest;
                    }
                }

                decimal subPrin = 0m, subRecInt = 0m, subIntWaiv = 0m, subBookedPen = 0m, subPenWaiv = 0m;
                bool closedByOtsOnOrBeforeCutoff = false;
                if (collectionsByAcc.TryGetValue(l.LoanAccountID, out var cols))
                {
                    foreach (var c in cols.Where(x => !l.IsOpeningBalance || x.Date > obDate))
                    {
                        subPrin += c.Prin;
                        subRecInt += c.RecInt;
                        subIntWaiv += c.IntWaiv;
                        subBookedPen += c.BookedPen;
                        subPenWaiv += c.PenWaiv;
                        if (c.IsOts) closedByOtsOnOrBeforeCutoff = true;
                    }
                }

                decimal prinAsOf = closedByOtsOnOrBeforeCutoff
                    ? 0m
                    : Math.Max(0m, Math.Round(basePrin + addDisb + addCharges + addCapInt - subPrin, 2, MidpointRounding.AwayFromZero));
                decimal intAsOf = closedByOtsOnOrBeforeCutoff
                    ? 0m
                    : Math.Max(0m, Math.Round(baseInt + addSepInt - subRecInt - subIntWaiv, 2, MidpointRounding.AwayFromZero));
                decimal ovAsOf = closedByOtsOnOrBeforeCutoff
                    ? 0m
                    : Math.Max(0m, Math.Round(baseOv + addPenal - subBookedPen - subPenWaiv, 2, MidpointRounding.AwayFromZero));

                if (prinAsOf <= 0.01m && intAsOf <= 0.01m && ovAsOf <= 0.01m)
                    continue;

                decimal capAsOf = Math.Min(prinAsOf, Math.Max(0m, Math.Round(baseCap + addCapInt, 2, MidpointRounding.AwayFromZero)));
                decimal pureAsOf = Math.Max(0m, Math.Round(prinAsOf - capAsOf, 2, MidpointRounding.AwayFromZero));
                string currStatus = string.IsNullOrWhiteSpace(l.Status) ? "Active" : l.Status.Trim();

                string resolvedSchemeName = !string.IsNullOrWhiteSpace(l.LoanShortName)
                    ? l.LoanShortName.Trim()
                    : (!string.IsNullOrWhiteSpace(l.LoanType) ? l.LoanType.Trim() : "कर्ज खाते");

                string resolvedLegacyNo = !string.IsNullOrWhiteSpace(l.LegacyAccountNumber)
                    ? l.LegacyAccountNumber.Trim()
                    : (l.LegacyAccountId.HasValue && l.LegacyAccountId.Value > 0 ? l.LegacyAccountId.Value.ToString() : "");

                asOfResults.Add(new LoanOpeningSnapshotRow
                {
                    LoanAccountID = l.LoanAccountID,
                    BranchID = l.BranchID,
                    BranchName = l.BranchName ?? "मुख्य शाखा",
                    LoanRateID = l.LoanRateID,
                    LoanCode = (l.LoanCode ?? "").Trim(),
                    LoanType = (l.LoanType ?? "").Trim(),
                    SchemeName = resolvedSchemeName,
                    LoanAccountNo = l.LoanAccountNo ?? "",
                    LegacyAccountNumber = resolvedLegacyNo,
                    CifNo = l.CifNo ?? "",
                    CustomerName = FormatName(l.FirstName, l.MiddleName, l.LastName),
                    DisbursementDate = (l.LoanDisbursementDate ?? l.OpeningDate).Date,
                    OpeningDate = cutoffDate,
                    MaturityDate = l.MaturityDate?.Date,
                    SanctionedAmount = Math.Round(l.SanctionedAmount, 2, MidpointRounding.AwayFromZero),
                    InterestRate = l.InterestRate,
                    OpeningPrincipalBalance = prinAsOf,
                    OpeningPurePrincipalBalance = pureAsOf,
                    OpeningCapitalizedInterestAmount = capAsOf,
                    OpeningInterestBalance = intAsOf,
                    OpeningOverdueInterestBalance = ovAsOf,
                    OpeningInterestProvisionBalance = baseProv,
                    CurrentPrincipalBalance = Math.Round(l.PrincipalBalance, 2, MidpointRounding.AwayFromZero),
                    CurrentInterestBalance = Math.Round(l.InterestBalance, 2, MidpointRounding.AwayFromZero),
                    CurrentOverdueInterestBalance = Math.Round(l.OverdueInterestBalance, 2, MidpointRounding.AwayFromZero),
                    InitialNpaClassification = string.IsNullOrWhiteSpace(l.InitialNpaClassification) ? "Standard" : l.InitialNpaClassification,
                    StatusAsOf = "Active",
                    CurrentStatus = currStatus,
                    ExitDate = currStatus.StartsWith("Closed", StringComparison.OrdinalIgnoreCase) &&
                               postCutoffExitDateMap.TryGetValue(l.LoanAccountID, out var postExitDt)
                        ? postExitDt
                        : null,
                    IsOpeningBalance = l.IsOpeningBalance
                });
            }

            return asOfResults
                .OrderBy(r => r.SchemeName)
                .ThenBy(r => ExtractSortKey(r.LoanAccountNo))
                .ThenBy(r => r.LoanAccountNo)
                .ThenBy(r => r.LoanAccountID)
                .ToList();
        }

        public static bool IsLoanPrincipalAssetLedger(
            string? ledgerName,
            string? accountType,
            string? groupName,
            string? rootNature)
        {
            if (!string.IsNullOrWhiteSpace(rootNature) &&
                !string.Equals(rootNature, "Assets", StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }

            string accType = (accountType ?? string.Empty).Trim();
            if (accType.Contains("Investment", StringComparison.OrdinalIgnoreCase) ||
                accType.Contains("Expense", StringComparison.OrdinalIgnoreCase) ||
                accType.Contains("Income", StringComparison.OrdinalIgnoreCase) ||
                accType.Equals("Receivable", StringComparison.OrdinalIgnoreCase) ||
                accType.Equals("Loan Interest", StringComparison.OrdinalIgnoreCase) ||
                accType.Equals("Cash", StringComparison.OrdinalIgnoreCase) ||
                accType.Contains("Bank", StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }

            string lname = (ledgerName ?? string.Empty).Trim();
            string gname = (groupName ?? string.Empty).Trim();
            if (lname.Length == 0) return false;

            bool isExcluded =
                lname.Contains("व्याज") ||
                lname.Contains("थकव्याज") ||
                gname.Contains("येणे थकव्याज") ||
                gname.Contains("येणे व्याज") ||
                gname.Contains("येणे  व्याज") ||
                lname.Contains("देणे") ||
                lname.Contains("तरतूद") ||
                lname.Contains("निधी") ||
                lname.Contains("बँक") ||
                lname.Contains("गुंतवण") ||
                lname.Contains("एडव्हान्स") ||
                lname.Contains("अॅडव्हान्स") ||
                lname.Contains("दंड") ||
                lname.Contains("फी") ||
                lname.Contains("कमिशन") ||
                lname.Contains("सरचार्ज") ||
                lname.Contains("रोकड") ||
                lname.Contains("खर्च") ||
                lname.Contains("Interest", StringComparison.OrdinalIgnoreCase) ||
                lname.Contains("Investment", StringComparison.OrdinalIgnoreCase) ||
                lname.Contains("Receivable", StringComparison.OrdinalIgnoreCase) ||
                lname.Contains("Bank", StringComparison.OrdinalIgnoreCase) ||
                lname.Contains("Fee", StringComparison.OrdinalIgnoreCase) ||
                lname.Contains("Penalty", StringComparison.OrdinalIgnoreCase);

            if (isExcluded) return false;

            return accType.Equals("Loan", StringComparison.OrdinalIgnoreCase) ||
                   accType.Equals("Loan Account", StringComparison.OrdinalIgnoreCase) ||
                   accType.StartsWith("Loan", StringComparison.OrdinalIgnoreCase) ||
                   (lname.Contains("कर्ज") && (
                       gname.Contains("कर्ज") ||
                       gname.Contains("येणी") ||
                       gname.Contains("येणे") ||
                       gname.Contains("Loan", StringComparison.OrdinalIgnoreCase)));
        }

        public static bool IsLoanReceivableInterestAssetLedger(
            string? ledgerName,
            string? accountType,
            string? groupName,
            string? rootNature)
        {
            if (!string.IsNullOrWhiteSpace(rootNature) &&
                !string.Equals(rootNature, "Assets", StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }

            string accType = (accountType ?? string.Empty).Trim();
            if (accType.Contains("Investment", StringComparison.OrdinalIgnoreCase) ||
                accType.Contains("Expense", StringComparison.OrdinalIgnoreCase) ||
                accType.Contains("Income", StringComparison.OrdinalIgnoreCase) ||
                accType.Contains("Bank", StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }

            string lname = (ledgerName ?? string.Empty).Trim();
            string gname = (groupName ?? string.Empty).Trim();
            if (lname.Length == 0) return false;

            bool isNonLoanOrLiability =
                lname.Contains("गुंतवण") ||
                gname.Contains("गुंतवण") ||
                lname.Contains("बँक") ||
                gname.Contains("बँक") ||
                lname.Contains("ठेव") ||
                lname.Contains("देणे") ||
                lname.Contains("तरतूद") ||
                lname.Contains("निधी") ||
                lname.Contains("मुद्दल") ||
                lname.Contains("खर्च") ||
                lname.Contains("टी.डी.एस") ||
                lname.Contains("TDS", StringComparison.OrdinalIgnoreCase) ||
                lname.Contains("Investment", StringComparison.OrdinalIgnoreCase) ||
                lname.Contains("Deposit", StringComparison.OrdinalIgnoreCase) ||
                lname.Contains("Payable", StringComparison.OrdinalIgnoreCase);

            if (isNonLoanOrLiability) return false;

            bool hasReceivable =
                lname.Contains("येणे") ||
                gname.Contains("येणे") ||
                lname.Contains("Receivable", StringComparison.OrdinalIgnoreCase) ||
                accType.Equals("Receivable", StringComparison.OrdinalIgnoreCase) ||
                accType.Equals("Loan Interest", StringComparison.OrdinalIgnoreCase);

            bool hasInterest =
                lname.Contains("व्याज") ||
                lname.Contains("थकव्याज") ||
                gname.Contains("थकव्याज") ||
                lname.Contains("Interest", StringComparison.OrdinalIgnoreCase);

            bool hasLoanContext =
                lname.Contains("कर्ज") ||
                gname.Contains("कर्ज") ||
                lname.Contains("थकीत") ||
                lname.Contains("थकव्याज") ||
                gname.Contains("थकव्याज") ||
                lname.Contains("दंड") ||
                accType.StartsWith("Loan", StringComparison.OrdinalIgnoreCase) ||
                lname.Contains("Loan", StringComparison.OrdinalIgnoreCase);

            return hasReceivable && hasInterest && hasLoanContext;
        }

        public static bool IsLoanOverdueInterestReserveLedger(
            string? ledgerName,
            string? groupName,
            string? rootNature)
        {
            if (!string.IsNullOrWhiteSpace(rootNature) &&
                !string.Equals(rootNature, "Liabilities", StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }

            string lname = (ledgerName ?? string.Empty).Trim();
            string gname = (groupName ?? string.Empty).Trim();
            if (lname.Length == 0) return false;

            // Exclude statutory reserve funds ("थकव्याज कर्ज निधी") and deposit interest provisions ("देणे ... ठेव व्याज तरतूद")
            if (lname.Contains("निधी") ||
                gname.Contains("निधी") ||
                lname.Contains("ठेव") ||
                lname.Contains("देणे") ||
                lname.Contains("गुंतवण") ||
                lname.Contains("Fund", StringComparison.OrdinalIgnoreCase) ||
                lname.Contains("Deposit", StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }

            bool hasProvisionWord =
                lname.Contains("तरतूद") ||
                gname.Contains("तरतूद") ||
                lname.Contains("OIR", StringComparison.OrdinalIgnoreCase) ||
                lname.Contains("Overdue Interest Reserve", StringComparison.OrdinalIgnoreCase);

            bool hasOverdueLoanInterestWord =
                lname.Contains("थकव्याज") ||
                gname.Contains("थकव्याज") ||
                (lname.Contains("थकीत") && lname.Contains("व्याज")) ||
                (lname.Contains("कर्ज") && lname.Contains("व्याज"));

            return hasProvisionWord && hasOverdueLoanInterestWord;
        }

        public static async Task<List<int>> ResolveLoanPrincipalLedgerIdsAsync(AppDbContext context)
        {
            var ids = await context.LoanRates
                .AsNoTracking()
                .Where(r => r.LoanLedgerID.HasValue && r.LoanLedgerID.Value > 0)
                .Select(r => r.LoanLedgerID!.Value)
                .Distinct()
                .ToListAsync();

            var allGroups = await context.AccountGroups.AsNoTracking().ToListAsync();
            var groupMap = allGroups.ToDictionary(g => g.GroupID, g => g.GroupName ?? string.Empty);
            var ledgers = await context.Ledgers
                .AsNoTracking()
                .Select(l => new { l.LedgerID, l.LedgerName, l.AccountType, l.GroupID })
                .ToListAsync();

            foreach (var l in ledgers)
            {
                if (ids.Contains(l.LedgerID)) continue;
                string? rootNature = allGroups.Count > 0
                    ? BranchLedgerBalanceHelper.ResolveGroupRootNature(l.GroupID, allGroups)
                    : null;
                string gname = groupMap.GetValueOrDefault(l.GroupID, string.Empty);
                if (IsLoanPrincipalAssetLedger(l.LedgerName, l.AccountType, gname, rootNature))
                {
                    ids.Add(l.LedgerID);
                }
            }

            return ids;
        }

        public static async Task<List<int>> ResolveLoanReceivableInterestLedgerIdsAsync(AppDbContext context)
        {
            var ids = await context.LoanRates
                .AsNoTracking()
                .Where(r => r.ReceivableInterestLedgerID.HasValue && r.ReceivableInterestLedgerID.Value > 0)
                .Select(r => r.ReceivableInterestLedgerID!.Value)
                .Distinct()
                .ToListAsync();

            var allGroups = await context.AccountGroups.AsNoTracking().ToListAsync();
            var groupMap = allGroups.ToDictionary(g => g.GroupID, g => g.GroupName ?? string.Empty);
            var ledgers = await context.Ledgers
                .AsNoTracking()
                .Select(l => new { l.LedgerID, l.LedgerName, l.AccountType, l.GroupID })
                .ToListAsync();

            foreach (var l in ledgers)
            {
                if (ids.Contains(l.LedgerID)) continue;
                string? rootNature = allGroups.Count > 0
                    ? BranchLedgerBalanceHelper.ResolveGroupRootNature(l.GroupID, allGroups)
                    : null;
                string gname = groupMap.GetValueOrDefault(l.GroupID, string.Empty);
                if (IsLoanReceivableInterestAssetLedger(l.LedgerName, l.AccountType, gname, rootNature))
                {
                    ids.Add(l.LedgerID);
                }
            }

            return ids;
        }

        public static async Task<List<int>> ResolveLoanOverdueInterestReserveLedgerIdsAsync(AppDbContext context)
        {
            var ids = new List<int>();
            var allGroups = await context.AccountGroups.AsNoTracking().ToListAsync();
            var groupMap = allGroups.ToDictionary(g => g.GroupID, g => g.GroupName ?? string.Empty);
            var ledgers = await context.Ledgers
                .AsNoTracking()
                .Select(l => new { l.LedgerID, l.LedgerName, l.GroupID })
                .ToListAsync();

            foreach (var l in ledgers)
            {
                string? rootNature = allGroups.Count > 0
                    ? BranchLedgerBalanceHelper.ResolveGroupRootNature(l.GroupID, allGroups)
                    : null;
                string gname = groupMap.GetValueOrDefault(l.GroupID, string.Empty);
                if (IsLoanOverdueInterestReserveLedger(l.LedgerName, gname, rootNature) && !ids.Contains(l.LedgerID))
                {
                    ids.Add(l.LedgerID);
                }
            }

            return ids;
        }
    }
}
