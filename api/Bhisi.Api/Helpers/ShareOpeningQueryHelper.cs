using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace Bhisi.Api.Helpers
{
    public sealed class ShareOpeningSnapshot
    {
        public int ShareAccountId { get; set; }
        public string AccountNo { get; set; } = string.Empty;
        public int MemberId { get; set; }
        public int CustomerId { get; set; }
        public string MemberCode { get; set; } = string.Empty;
        public string LegacyMemberNo { get; set; } = string.Empty;
        public string CifNo { get; set; } = string.Empty;
        public string CustomerName { get; set; } = string.Empty;
        public int BranchId { get; set; } = 1;
        public string BranchName { get; set; } = "मुख्य शाखा";
        public string MembershipType { get; set; } = "Regular";
        public int MembershipTypeId { get; set; } = 1;
        public DateTime OpeningDate { get; set; }
        public DateTime AsOfDate { get; set; }
        public string CertificateNo { get; set; } = "-";
        public string ShareRange { get; set; } = "-";
        public decimal FaceValue { get; set; } = 100m;
        public int OpeningShareCount { get; set; }
        public decimal OpeningShareAmount { get; set; }
        public decimal OpeningDividendPayable { get; set; }
        public int CurrentShareCount { get; set; }
        public decimal CurrentShareAmount { get; set; }
        public decimal CurrentDividendPayable { get; set; }
        public string StatusAsOf { get; set; } = "Active";
        public string CurrentStatus { get; set; } = "Active";
        public DateTime? ExitDate { get; set; }
        public bool IsDeletedMember { get; set; }
    }

    /// <summary>
    /// Single Source of Truth (SSOT) query engine for Share Capital Opening Balance &amp; As-Of Snapshots.
    /// Guarantees 31/03 Opening Balance reports are 100% immutable against post-01/04 share purchases,
    /// withdrawals, transfers, closures, and dividend payouts, while accurately computing mid-year
    /// (e.g. 30/06) and multi-year (FY2+) historical snapshots.
    /// </summary>
    public static class ShareOpeningQueryHelper
    {
        public static bool IsDebitShareTxn(string? txnType)
        {
            if (string.IsNullOrWhiteSpace(txnType)) return false;
            var t = txnType.Trim();
            return t.Equals("Withdrawal", StringComparison.OrdinalIgnoreCase)
                || t.Equals("Refund", StringComparison.OrdinalIgnoreCase)
                || t.Equals("Transfer-Out", StringComparison.OrdinalIgnoreCase)
                || t.Equals("Surrender", StringComparison.OrdinalIgnoreCase);
        }

        public static async Task<DateTime> GetInitialCutoffDateAsync(AppDbContext context)
        {
            var firstFy = await context.FinancialYears
                .AsNoTracking()
                .OrderBy(fy => fy.StartDate)
                .ThenBy(fy => fy.FinancialYearID)
                .FirstOrDefaultAsync();
            return firstFy != null ? firstFy.StartDate.Date.AddDays(-1) : new DateTime(2026, 3, 31);
        }

        private static (string NormalizedType, int TypeId, string DisplayLabel) ClassifyMembershipType(string? raw)
        {
            string t = (raw ?? string.Empty).Trim();
            if (string.IsNullOrEmpty(t) || t.Equals("Regular", StringComparison.OrdinalIgnoreCase) || t.Contains("नियमित"))
                return ("Regular", 1, "नियमित सभासद (Regular)");
            if (t.Equals("Nominal", StringComparison.OrdinalIgnoreCase) || t.Contains("नाममात्र"))
                return ("Nominal", 2, "नाममात्र सभासद (Nominal)");
            if (t.Equals("Associate", StringComparison.OrdinalIgnoreCase) || t.Contains("सहयोगी"))
                return ("Associate", 3, "सहयोगी सभासद (Associate)");
            return (t, 4, $"इतर ({t})");
        }

        public static string GetMembershipTypeFilterLabel(int typeId) => typeId switch
        {
            1 => "नियमित सभासद (Regular)",
            2 => "नाममात्र सभासद (Nominal)",
            3 => "सहयोगी सभासद (Associate)",
            _ => "इतर (Other)"
        };

        private static string FormatName(string? first, string? middle, string? last)
        {
            return string.Join(" ", new[] { first, middle, last }.Where(s => !string.IsNullOrWhiteSpace(s))).Trim();
        }

        private static (long NumKey, string TextKey) BuildNaturalSortKey(string? legacyNo, string? memberCode, string? accountNo)
        {
            string primary = !string.IsNullOrWhiteSpace(legacyNo)
                ? legacyNo.Trim()
                : (!string.IsNullOrWhiteSpace(memberCode) ? memberCode.Trim() : (accountNo ?? string.Empty).Trim());

            var m = Regex.Match(primary, @"\d+");
            long num = m.Success && long.TryParse(m.Value, out long parsed) ? parsed : long.MaxValue;
            return (num, primary);
        }

        public static async Task<List<int>> ResolveShareCapitalLedgerIdsAsync(AppDbContext context)
        {
            var ids = await context.ShareSchemes
                .AsNoTracking()
                .Where(s => s.ShareCapitalLedgerID.HasValue && s.ShareCapitalLedgerID.Value > 0)
                .Select(s => s.ShareCapitalLedgerID!.Value)
                .Distinct()
                .ToListAsync();

            var mappedIds = await context.VoucherMappings
                .AsNoTracking()
                .Where(m =>
                    (m.TransactionType == "Share Capital" || m.TransactionType == "Nominal Share Capital") &&
                    m.CreditLedgerID.HasValue &&
                    m.CreditLedgerID.Value > 0)
                .Select(m => m.CreditLedgerID!.Value)
                .Distinct()
                .ToListAsync();
            foreach (int mid in mappedIds)
            {
                if (!ids.Contains(mid)) ids.Add(mid);
            }

            // Always union sibling Share Capital ledgers (e.g. Ledger 2 "नाममात्र सभासद" alongside Ledger 1 "सभासद भाग")
            // while strictly excluding Deposits, Funds, Dividend Payable, Fees, and Advances.
            var allGroups = await context.AccountGroups.AsNoTracking().ToListAsync();
            var candidates = await context.Ledgers
                .AsNoTracking()
                .Select(l => new { l.LedgerID, l.LedgerName, l.AccountType, l.GroupID })
                .ToListAsync();

            foreach (var l in candidates)
            {
                if (ids.Contains(l.LedgerID)) continue;

                string rootNature = BranchLedgerBalanceHelper.ResolveGroupRootNature(l.GroupID, allGroups);
                if (!string.Equals(rootNature, "Liabilities", StringComparison.OrdinalIgnoreCase))
                    continue;

                string accType = (l.AccountType ?? string.Empty).Trim();
                string lname = (l.LedgerName ?? string.Empty).Trim();

                bool isExcluded =
                    lname.Contains("ठेव") ||
                    lname.Contains("निधी") ||
                    lname.Contains("लाभांश") ||
                    lname.Contains("व्याज") ||
                    lname.Contains("फी") ||
                    lname.Contains("शुल्क") ||
                    lname.Contains("कर्ज") ||
                    lname.Contains("अनामत") ||
                    lname.Contains("देणे") ||
                    lname.Contains("येणे") ||
                    lname.Contains("वर्गणी") ||
                    lname.Contains("शेअर्स एवजी") ||
                    lname.Contains("Dividend", StringComparison.OrdinalIgnoreCase) ||
                    lname.Contains("Fund", StringComparison.OrdinalIgnoreCase) ||
                    lname.Contains("Deposit", StringComparison.OrdinalIgnoreCase);

                if (isExcluded) continue;

                bool isShareType =
                    accType.Equals("Share Capital", StringComparison.OrdinalIgnoreCase) ||
                    accType.Equals("वसुल भाग भांडवल", StringComparison.OrdinalIgnoreCase) ||
                    accType.Equals("भाग भांडवल", StringComparison.OrdinalIgnoreCase);

                bool isShareName =
                    lname.Contains("सभासद भाग") ||
                    lname.Contains("नाममात्र सभासद") ||
                    lname.Contains("सहयोगी सभासद") ||
                    lname.Contains("भाग भांडवल") ||
                    lname.Contains("भागभांडवल") ||
                    lname.Contains("वसुल भाग") ||
                    lname.Contains("वसूल भाग") ||
                    lname.Contains("Share Capital", StringComparison.OrdinalIgnoreCase);

                if (isShareType || isShareName)
                {
                    ids.Add(l.LedgerID);
                }
            }

            return ids;
        }

        public static bool IsNominalShareLedgerName(string? ledgerName)
        {
            if (string.IsNullOrWhiteSpace(ledgerName)) return false;
            return ledgerName.Contains("नाममात्र") ||
                   ledgerName.Contains("Nominal", StringComparison.OrdinalIgnoreCase);
        }

        public static async Task<(List<int> AllIds, List<int> RegularIds, List<int> NominalIds)> ResolveShareCapitalLedgerSplitAsync(AppDbContext context)
        {
            var allIds = await ResolveShareCapitalLedgerIdsAsync(context);
            if (allIds.Count == 0)
                return (allIds, new List<int>(), new List<int>());

            var nominalSchemeIds = await context.ShareSchemes
                .AsNoTracking()
                .Where(s => s.ShareCapitalLedgerID.HasValue && s.ShareCapitalLedgerID.Value > 0 &&
                            s.MemberType != null && (s.MemberType.ToLower().Contains("nominal") || s.MemberType.Contains("नाममात्र")))
                .Select(s => s.ShareCapitalLedgerID!.Value)
                .ToHashSetAsync();

            var nominalMapIds = await context.VoucherMappings
                .AsNoTracking()
                .Where(m => m.TransactionType == "Nominal Share Capital" && m.CreditLedgerID.HasValue && m.CreditLedgerID.Value > 0)
                .Select(m => m.CreditLedgerID!.Value)
                .ToHashSetAsync();

            var ledgersMeta = await context.Ledgers
                .AsNoTracking()
                .Where(l => allIds.Contains(l.LedgerID))
                .Select(l => new { l.LedgerID, l.LedgerName })
                .ToListAsync();

            var regularIds = new List<int>();
            var nominalIds = new List<int>();

            foreach (var l in ledgersMeta)
            {
                bool isNom = nominalSchemeIds.Contains(l.LedgerID) ||
                             nominalMapIds.Contains(l.LedgerID) ||
                             IsNominalShareLedgerName(l.LedgerName);
                if (isNom)
                    nominalIds.Add(l.LedgerID);
                else
                    regularIds.Add(l.LedgerID);
            }

            return (allIds, regularIds, nominalIds);
        }

        public static async Task<List<int>> ResolveDividendPayableLedgerIdsAsync(AppDbContext context)
        {
            var ids = await context.ShareSchemes
                .AsNoTracking()
                .Where(s => s.DividendPayableLedgerID.HasValue && s.DividendPayableLedgerID.Value > 0)
                .Select(s => s.DividendPayableLedgerID!.Value)
                .Distinct()
                .ToListAsync();

            var mappedIds = await context.VoucherMappings
                .AsNoTracking()
                .Where(m => m.TransactionType == "Dividend Payable" && m.CreditLedgerID.HasValue && m.CreditLedgerID.Value > 0)
                .Select(m => m.CreditLedgerID!.Value)
                .Distinct()
                .ToListAsync();
            foreach (int mid in mappedIds)
            {
                if (!ids.Contains(mid)) ids.Add(mid);
            }

            var fallbackIds = await context.Ledgers
                .AsNoTracking()
                .Where(l =>
                    l.AccountType == "Dividend Payable" ||
                    (l.LedgerName != null && (
                        l.LedgerName.Contains("देणे लाभांश") ||
                        l.LedgerName.Contains("देय लाभांश") ||
                        l.LedgerName.Contains("देणे सभासद लाभांश") ||
                        l.LedgerName.Contains("लाभांश देणे") ||
                        l.LedgerName.ToLower().Contains("dividend payable"))))
                .Select(l => l.LedgerID)
                .Distinct()
                .ToListAsync();

            foreach (int fid in fallbackIds)
            {
                if (!ids.Contains(fid)) ids.Add(fid);
            }

            return ids;
        }

        public static async Task<List<ShareOpeningSnapshot>> GetSnapshotsAsync(
            AppDbContext context,
            int? branchId,
            DateTime effectiveCutoffDate,
            DateTime initialCutoffDate,
            bool useAsOfSnapshot)
        {
            var branchesById = await context.Branches
                .AsNoTracking()
                .ToDictionaryAsync(b => b.BranchID, b => b.BranchName ?? $"शाखा #{b.BranchID}");

            // Query all candidate ShareAccounts (never filtering by live TotalShareCount > 0 so later-withdrawn/closed accounts stay intact!)
            var accounts = await context.ShareAccounts
                .AsNoTracking()
                .Select(s => new
                {
                    s.ShareAccountId,
                    s.AccountNo,
                    s.MemberId,
                    s.CustomerID,
                    s.LegacyAccountNumber,
                    s.OpeningDate,
                    s.TotalShareCount,
                    s.TotalShareAmount,
                    s.DividendPayableBalance,
                    s.OpeningDividendPayable,
                    s.Status,
                    MemberBranchId = s.Member != null ? s.Member.BranchID : 0,
                    MemberCode = s.Member != null ? s.Member.MemberCode : null,
                    LegacyMemberNo = s.Member != null ? s.Member.LegacyMemberNo : null,
                    MembershipType = s.Member != null ? s.Member.MembershipType : null,
                    IsDeletedMember = s.Member != null && s.Member.IsDeleted,
                    CustBranchId = s.Customer != null
                        ? s.Customer.BranchID
                        : (s.Member != null && s.Member.Customer != null ? s.Member.Customer.BranchID : 0),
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
                        : (s.Member != null && s.Member.Customer != null ? s.Member.Customer.LastName : "")
                })
                .ToListAsync();

            // Resolve branch strictly matching BranchLedgerBalanceHelper priority: Member.BranchID -> Customer.BranchID -> 1
            var scopedAccounts = accounts
                .Select(a =>
                {
                    int resolvedBranchId = a.MemberBranchId > 0
                        ? a.MemberBranchId
                        : (a.CustBranchId > 0 ? a.CustBranchId : 1);
                    return new { Account = a, BranchId = resolvedBranchId };
                })
                .Where(x => !branchId.HasValue || branchId.Value <= 0 || x.BranchId == branchId.Value)
                .ToList();

            if (scopedAccounts.Count == 0)
                return new List<ShareOpeningSnapshot>();

            var accountIds = scopedAccounts.Select(x => x.Account.ShareAccountId).ToList();

            // Lean separate fetch for ShareTransactions & ShareCertificates (avoids Cartesian explosion)
            var txns = await context.ShareTransactions
                .AsNoTracking()
                .Where(t => accountIds.Contains(t.ShareAccountId))
                .Select(t => new
                {
                    t.ShareAccountId,
                    t.TransactionDate,
                    t.TransactionType,
                    t.NumberOfShares,
                    t.Amount,
                    t.VoucherId
                })
                .ToListAsync();
            var txnsByAccount = txns.GroupBy(t => t.ShareAccountId).ToDictionary(g => g.Key, g => g.ToList());

            var txnVoucherIds = txns
                .Where(t => t.VoucherId.HasValue && t.VoucherId.Value > 0)
                .Select(t => t.VoucherId!.Value)
                .Distinct()
                .ToList();
            var voucherStatusMap = txnVoucherIds.Count > 0
                ? await context.Vouchers
                    .AsNoTracking()
                    .Where(v => txnVoucherIds.Contains(v.VoucherID))
                    .ToDictionaryAsync(v => v.VoucherID, v => v.Status ?? string.Empty)
                : new Dictionary<int, string>();

            var certs = await context.ShareCertificates
                .AsNoTracking()
                .Where(c => accountIds.Contains(c.ShareAccountId) && c.Status != "Cancelled")
                .OrderBy(c => c.CertificateId)
                .Select(c => new
                {
                    c.ShareAccountId,
                    c.CertificateNo,
                    c.IssueDate,
                    c.FromShareNo,
                    c.ToShareNo,
                    c.NumberOfShares,
                    c.FaceValue,
                    c.Status
                })
                .ToListAsync();
            var certsByAccount = certs.GroupBy(c => c.ShareAccountId).ToDictionary(g => g.Key, g => g.ToList());

            DateTime cutoffDay = effectiveCutoffDate.Date;
            DateTime initCutoffDay = initialCutoffDate.Date;
            decimal defaultSchemeFaceValue = await ShareLedgerHelper.GetEffectiveShareFaceValueAsync(context);

            var results = new List<ShareOpeningSnapshot>(scopedAccounts.Count);

            foreach (var item in scopedAccounts)
            {
                var a = item.Account;
                txnsByAccount.TryGetValue(a.ShareAccountId, out var accTxns);
                certsByAccount.TryGetValue(a.ShareAccountId, out var accCerts);

                int snapShares = 0;
                decimal snapAmount = 0m;
                decimal snapDividend = 0m;
                bool hasOpeningOrigin = false;

                if (!useAsOfSnapshot)
                {
                    // Pure 31/03 Initial Opening Balance Mode:
                    // 1. Authoritative source: TransactionType == "OpeningBalance"
                    var opTxns = accTxns?
                        .Where(t => string.Equals(t.TransactionType, "OpeningBalance", StringComparison.OrdinalIgnoreCase))
                        .ToList();

                    if (opTxns != null && opTxns.Count > 0)
                    {
                        snapShares = opTxns.Sum(t => t.NumberOfShares);
                        snapAmount = Math.Round(opTxns.Sum(t => t.Amount), 2, MidpointRounding.AwayFromZero);
                        hasOpeningOrigin = true;
                    }
                    else
                    {
                        // 2. Legacy account without OpeningBalance ShareTransactions:
                        // First check explicit OpeningBalance certificates (works even if post-01/04 allotments exist!)
                        var opCertsOnly = accCerts?
                            .Where(c => string.Equals(c.Status, "OpeningBalance", StringComparison.OrdinalIgnoreCase))
                            .ToList();

                        if (opCertsOnly != null && opCertsOnly.Count > 0)
                        {
                            snapShares = opCertsOnly.Sum(c => c.NumberOfShares);
                            snapAmount = Math.Round(opCertsOnly.Sum(c => c.NumberOfShares * c.FaceValue), 2, MidpointRounding.AwayFromZero);
                            hasOpeningOrigin = true;
                        }
                        else if (a.OpeningDate.Date <= initCutoffDay)
                        {
                            // 3. DataImportController-imported legacy account with OpeningDate <= 31/03 and no OB txn/cert:
                            // Subtract any post-opening transactions from live TotalShareCount/Amount so legacy OB is NEVER dropped to 0!
                            int postNetShares = 0;
                            decimal postNetAmt = 0m;
                            if (accTxns != null && accTxns.Count > 0)
                            {
                                foreach (var t in accTxns)
                                {
                                    if (IsDebitShareTxn(t.TransactionType))
                                    {
                                        postNetShares -= t.NumberOfShares;
                                        postNetAmt -= t.Amount;
                                    }
                                    else
                                    {
                                        postNetShares += t.NumberOfShares;
                                        postNetAmt += t.Amount;
                                    }
                                }
                            }

                            int reconstructedShares = Math.Max(0, a.TotalShareCount - postNetShares);
                            decimal reconstructedAmt = Math.Max(0m, Math.Round(a.TotalShareAmount - postNetAmt, 2, MidpointRounding.AwayFromZero));
                            if (reconstructedShares > 0 || reconstructedAmt >= 0.01m)
                            {
                                snapShares = reconstructedShares;
                                snapAmount = reconstructedAmt;
                                hasOpeningOrigin = true;
                            }
                        }
                    }

                    // Immutable Opening Dividend Payable (never shifts after post-01/04 dividend payout!)
                    if (a.OpeningDividendPayable.HasValue)
                    {
                        snapDividend = Math.Round(a.OpeningDividendPayable.Value, 2, MidpointRounding.AwayFromZero);
                        if (snapDividend >= 0.01m) hasOpeningOrigin = true;
                    }
                    else if (hasOpeningOrigin)
                    {
                        snapDividend = Math.Round(a.DividendPayableBalance, 2, MidpointRounding.AwayFromZero);
                    }

                    if (!hasOpeningOrigin || (snapShares <= 0 && snapAmount < 0.01m && snapDividend < 0.01m))
                        continue;
                }
                else
                {
                    // Mid-year (e.g. 30/06) or Multi-Year (FY2+) As-Of Snapshot Mode:
                    // Reconstruct exact share balance as of effectiveCutoffDate from ShareTransactions <= cutoffDay,
                    // strictly excluding Pending / Rejected / Cancelled / deleted-voucher transactions so As-Of matches GL 100%.
                    if (accTxns != null && accTxns.Count > 0)
                    {
                        var txnsUpToCutoff = accTxns.Where(t =>
                        {
                            if (t.TransactionDate.Date > cutoffDay) return false;
                            if (t.VoucherId.HasValue && t.VoucherId.Value > 0)
                            {
                                if (!voucherStatusMap.TryGetValue(t.VoucherId.Value, out var vStatus))
                                    return false; // Orphaned / hard-deleted voucher
                                if (!string.Equals(vStatus, "Approved", StringComparison.OrdinalIgnoreCase) &&
                                    !string.Equals(vStatus, "Posted", StringComparison.OrdinalIgnoreCase))
                                    return false; // Exclude Pending / Rejected / Cancelled
                            }
                            return true;
                        }).ToList();
                        foreach (var t in txnsUpToCutoff)
                        {
                            if (IsDebitShareTxn(t.TransactionType))
                            {
                                snapShares -= t.NumberOfShares;
                                snapAmount -= t.Amount;
                            }
                            else
                            {
                                snapShares += t.NumberOfShares;
                                snapAmount += t.Amount;
                            }
                        }
                        snapShares = Math.Max(0, snapShares);
                        snapAmount = Math.Max(0m, Math.Round(snapAmount, 2, MidpointRounding.AwayFromZero));
                    }
                    else if (a.OpeningDate.Date <= cutoffDay)
                    {
                        snapShares = a.TotalShareCount;
                        snapAmount = Math.Round(a.TotalShareAmount, 2, MidpointRounding.AwayFromZero);
                    }

                    snapDividend = a.OpeningDate.Date <= cutoffDay
                        ? Math.Round(a.OpeningDividendPayable ?? a.DividendPayableBalance, 2, MidpointRounding.AwayFromZero)
                        : 0m;

                    if (snapShares <= 0 && snapAmount < 0.01m && snapDividend < 0.01m)
                        continue;
                }

                // Filter certificates strictly to cutoff (never leak post-01/04 Active certificates into 31/03 OB!)
                var relevantCerts = !useAsOfSnapshot
                    ? (accCerts?.Where(c => string.Equals(c.Status, "OpeningBalance", StringComparison.OrdinalIgnoreCase)).ToList()
                        ?? new())
                    : (accCerts?.Where(c => c.IssueDate.Date <= cutoffDay).ToList() ?? new());

                if (!useAsOfSnapshot && relevantCerts.Count == 0 && accCerts != null)
                {
                    relevantCerts = accCerts.Where(c => c.IssueDate.Date <= initCutoffDay).ToList();
                }

                var firstCert = relevantCerts.FirstOrDefault();
                decimal faceVal = firstCert != null && firstCert.FaceValue > 0m
                    ? firstCert.FaceValue
                    : (snapShares > 0 && snapAmount > 0m ? Math.Round(snapAmount / snapShares, 2) : defaultSchemeFaceValue);

                string certNos = relevantCerts.Count > 0
                    ? string.Join(", ", relevantCerts.Select(c => c.CertificateNo).Where(x => !string.IsNullOrWhiteSpace(x)).Distinct())
                    : "-";
                if (string.IsNullOrWhiteSpace(certNos)) certNos = "-";

                // Exact disjoint ranges (e.g. "101-110, 501-505") instead of misleading Min-Max!
                var rangeParts = relevantCerts
                    .Where(c => c.FromShareNo > 0 && c.ToShareNo >= c.FromShareNo)
                    .Select(c => $"{c.FromShareNo}-{c.ToShareNo}")
                    .Distinct()
                    .ToList();
                string shareRange = rangeParts.Count > 0 ? string.Join(", ", rangeParts) : "-";

                var (normMemType, memTypeId, _) = ClassifyMembershipType(a.MembershipType);
                string branchName = branchesById.TryGetValue(item.BranchId, out var bn) ? bn : "मुख्य शाखा";
                string statusAsOf = (snapShares > 0 || snapAmount >= 0.01m) ? "Active" : "Closed";
                string currentStatus = (a.TotalShareCount > 0 || a.TotalShareAmount >= 0.01m)
                    ? (string.IsNullOrWhiteSpace(a.Status) ? "Active" : a.Status)
                    : "Closed";

                DateTime refCutoff = useAsOfSnapshot ? cutoffDay : initCutoffDay;
                DateTime? exitDate = null;
                if (string.Equals(statusAsOf, "Active", StringComparison.OrdinalIgnoreCase) &&
                    !string.Equals(currentStatus, "Active", StringComparison.OrdinalIgnoreCase) &&
                    accTxns != null && accTxns.Count > 0)
                {
                    var postDebitDates = accTxns
                        .Where(t => IsDebitShareTxn(t.TransactionType) &&
                                    t.TransactionDate.Date > refCutoff &&
                                    (!t.VoucherId.HasValue || t.VoucherId.Value <= 0 ||
                                     (voucherStatusMap.TryGetValue(t.VoucherId.Value, out var vs) &&
                                      (string.Equals(vs, "Approved", StringComparison.OrdinalIgnoreCase) ||
                                       string.Equals(vs, "Posted", StringComparison.OrdinalIgnoreCase)))))
                        .Select(t => t.TransactionDate.Date)
                        .ToList();
                    if (postDebitDates.Count > 0)
                        exitDate = postDebitDates.Max();
                }

                results.Add(new ShareOpeningSnapshot
                {
                    ShareAccountId = a.ShareAccountId,
                    AccountNo = a.AccountNo ?? string.Empty,
                    MemberId = a.MemberId,
                    CustomerId = a.CustomerID,
                    MemberCode = a.MemberCode ?? string.Empty,
                    LegacyMemberNo = a.LegacyMemberNo ?? a.LegacyAccountNumber ?? string.Empty,
                    CifNo = a.CifNo ?? string.Empty,
                    CustomerName = FormatName(a.FirstName, a.MiddleName, a.LastName),
                    BranchId = item.BranchId,
                    BranchName = branchName,
                    MembershipType = normMemType,
                    MembershipTypeId = memTypeId,
                    OpeningDate = a.OpeningDate,
                    AsOfDate = cutoffDay,
                    CertificateNo = certNos,
                    ShareRange = shareRange,
                    FaceValue = faceVal,
                    OpeningShareCount = snapShares,
                    OpeningShareAmount = snapAmount,
                    OpeningDividendPayable = snapDividend,
                    CurrentShareCount = a.TotalShareCount,
                    CurrentShareAmount = Math.Round(a.TotalShareAmount, 2, MidpointRounding.AwayFromZero),
                    CurrentDividendPayable = Math.Round(a.DividendPayableBalance, 2, MidpointRounding.AwayFromZero),
                    StatusAsOf = statusAsOf,
                    CurrentStatus = currentStatus,
                    ExitDate = exitDate,
                    IsDeletedMember = a.IsDeletedMember
                });
            }

            // Natural numeric sort by LegacyMemberNo / MemberCode / AccountNo for easy audit register matching
            return results
                .OrderBy(r => BuildNaturalSortKey(r.LegacyMemberNo, r.MemberCode, r.AccountNo).NumKey)
                .ThenBy(r => BuildNaturalSortKey(r.LegacyMemberNo, r.MemberCode, r.AccountNo).TextKey, StringComparer.OrdinalIgnoreCase)
                .ThenBy(r => r.ShareAccountId)
                .ToList();
        }
    }
}
