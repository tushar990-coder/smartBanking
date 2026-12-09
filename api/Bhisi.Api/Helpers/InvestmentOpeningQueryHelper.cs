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
        public int? AssetLedgerID { get; set; }
        public int? ReceivableLedgerID { get; set; }
        public string SchemeName { get; set; } = "-";
        public string InvestmentType { get; set; } = "Deposit";
        public string InstitutionName { get; set; } = "-";
        public string InstitutionType { get; set; } = "Bank";
        public string FundPurpose { get; set; } = "GENERAL";
        public string AssetLedgerName { get; set; } = string.Empty;
        public string Remarks { get; set; } = string.Empty;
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
        private static bool _fundPurposeColumnsVerified = false;

        public static async Task EnsureFundPurposeColumnsAsync(AppDbContext context)
        {
            if (_fundPurposeColumnsVerified) return;
            const string sql = @"
                IF EXISTS (SELECT * FROM sys.tables WHERE name = 'InvestmentSchemes')
                BEGIN
                    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[InvestmentSchemes]') AND name = 'FundPurpose')
                    BEGIN
                        ALTER TABLE [InvestmentSchemes] ADD [FundPurpose] nvarchar(40) NOT NULL DEFAULT 'GENERAL';
                    END
                END
                IF EXISTS (SELECT * FROM sys.tables WHERE name = 'InvestmentAccounts')
                BEGIN
                    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[InvestmentAccounts]') AND name = 'FundPurpose')
                    BEGIN
                        ALTER TABLE [InvestmentAccounts] ADD [FundPurpose] nvarchar(40) NOT NULL DEFAULT 'GENERAL';
                    END
                END";
            try
            {
                await context.Database.ExecuteSqlRawAsync(sql);
                _fundPurposeColumnsVerified = true;
            }
            catch
            {
                // Ignore on non-SQL-Server / in-memory test providers
            }
        }

        public static string NormalizeFundPurposeCode(string? raw)
        {
            if (string.IsNullOrWhiteSpace(raw)) return "GENERAL";
            string code = raw.Trim().ToUpperInvariant();
            return code switch
            {
                "RESERVE_FUND" or "RESERVE" => "RESERVE_FUND",
                "BUILDING_FUND" or "BUILDING" => "BUILDING_FUND",
                "OTHER_FUND" or "OTHER" => "OTHER_FUND",
                _ => "GENERAL"
            };
        }

        public static string ClassifyEffectiveFundPurpose(
            string? accountFundPurpose,
            string? schemeFundPurpose,
            string? schemeName,
            string? assetLedgerName,
            string? remarks)
        {
            string accCode = NormalizeFundPurposeCode(accountFundPurpose);
            if (accCode != "GENERAL") return accCode;

            string schCode = NormalizeFundPurposeCode(schemeFundPurpose);
            if (schCode != "GENERAL") return schCode;

            string combined = $"{schemeName} {assetLedgerName} {remarks}".ToLowerInvariant();
            if (combined.Contains("इमारत") || combined.Contains("building"))
                return "BUILDING_FUND";
            if (combined.Contains("राखीव") || combined.Contains("reserve"))
                return "RESERVE_FUND";
            if (combined.Contains("बुडीत") || combined.Contains("bddr") || combined.Contains("कल्याण") || combined.Contains("लाभांश"))
                return "OTHER_FUND";

            return "GENERAL";
        }

        /// <summary>
        /// Classifies an investment institution (or fallback GL investment ledger) into the official
        /// Maharashtra PatSanstha Regulatory Board MIS buckets:
        /// MSC_BANK, DCC_BANK, URBAN_COOP_BANK, NATIONALIZED_BANK, RRB_BANK, PRIVATE_BANK, OTHER_INSTITUTION.
        /// </summary>
        public static string ClassifyRegulatoryInstitutionBucket(string? institutionType, string? nameOrLedger)
        {
            string typeNorm = (institutionType ?? string.Empty).Trim().ToUpperInvariant();
            switch (typeNorm)
            {
                case "MSC_BANK":
                case "MSCBANK":
                case "STATE_COOP_BANK":
                    return "MSC_BANK";
                case "DCC_BANK":
                case "DCCB":
                    return "DCC_BANK";
                case "URBAN_COOP_BANK":
                case "URBAN_BANK":
                    return "URBAN_COOP_BANK";
                case "NATIONALIZED_BANK":
                case "PSU_BANK":
                    return "NATIONALIZED_BANK";
                case "PRIVATE_BANK":
                    return "PRIVATE_BANK";
                case "RRB_BANK":
                case "RRB":
                    return "RRB_BANK";
                case "PATSANSTHA":
                case "GOVERNMENT":
                case "MUTUALFUND":
                case "MUTUAL_FUND":
                case "BOND":
                case "OTHER":
                    return "OTHER_INSTITUTION";
            }

            string text = (nameOrLedger ?? string.Empty).Trim().ToLowerInvariant();

            if (text.Contains("राज्य सहकारी") || text.Contains("msc ") || text.Contains("mscb") || text.Contains("m.s.c") || text.Contains("state co-op") || text.Contains("state coop"))
                return "MSC_BANK";

            if (text.Contains("जिल्हा मध्यवर्ती") || text.Contains("जिल्हा बँक") || text.Contains("जि.म.") || text.Contains("जि. म.") ||
                text.Contains("dcc") || text.Contains("kdcc") || text.Contains("pdcc") || text.Contains("sdcc") ||
                text.Contains("ndcc") || text.Contains("adcc") || text.Contains("rdcc") || text.Contains("district central"))
                return "DCC_BANK";

            if (text.Contains("नागरी") || text.Contains("अर्बन") || text.Contains("urban") ||
                text.Contains("जनता सहकारी") || text.Contains("सारस्वत") || text.Contains("कॉसमॉस") || text.Contains("cosmos") || text.Contains("saraswat"))
                return "URBAN_COOP_BANK";

            if (text.Contains("ग्रामीण") || text.Contains("gramin") || text.Contains("rrb"))
                return "RRB_BANK";

            if (text.Contains("hdfc") || text.Contains("एचडीएफसी") || text.Contains("icici") || text.Contains("आयसीआयसीआय") ||
                text.Contains("axis") || text.Contains("अॅक्सिस") || text.Contains("ॲक्सिस") || text.Contains("kotak") || text.Contains("कोटक") ||
                text.Contains("indusind") || text.Contains("yes bank") || text.Contains("federal") || text.Contains("idfc") || text.Contains("खाजगी") || text.Contains("private"))
                return "PRIVATE_BANK";

            if (text.Contains("स्टेट बँक") || text.Contains("sbi") || text.Contains("state bank") ||
                text.Contains("महाराष्ट्र बँक") || text.Contains("bank of maharashtra") ||
                text.Contains("बँक ऑफ इंडिया") || text.Contains("bank of india") ||
                text.Contains("बँक ऑफ बडोदा") || text.Contains("baroda") ||
                text.Contains("कॅनरा") || text.Contains("canara") ||
                text.Contains("युनियन") || text.Contains("union bank") ||
                text.Contains("पंजाब नॅशनल") || text.Contains("pnb") ||
                text.Contains("सेंट्रल बँक") || text.Contains("central bank") ||
                text.Contains("इंडियन बँक") || text.Contains("indian bank") ||
                text.Contains("राष्ट्रीयकृत") || text.Contains("nationalized"))
                return "NATIONALIZED_BANK";

            if (typeNorm == "COOPERATIVE")
                return "DCC_BANK";

            if (typeNorm == "BANK")
                return "NATIONALIZED_BANK";

            return "OTHER_INSTITUTION";
        }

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
            await EnsureFundPurposeColumnsAsync(context);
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
                    AssetLedgerID = i.InvestmentScheme != null ? i.InvestmentScheme.InvestmentAssetLedgerID : null,
                    AssetLedgerName = i.InvestmentScheme != null && i.InvestmentScheme.InvestmentAssetLedger != null ? i.InvestmentScheme.InvestmentAssetLedger.LedgerName : "",
                    ReceivableLedgerID = i.InvestmentScheme != null ? i.InvestmentScheme.InterestReceivableLedgerID : null,
                    SchemeName = i.InvestmentScheme != null ? i.InvestmentScheme.SchemeName : "गुंतवणूक योजना",
                    InvestmentType = i.InvestmentScheme != null && !string.IsNullOrWhiteSpace(i.InvestmentScheme.InvestmentType) ? i.InvestmentScheme.InvestmentType : "Deposit",
                    SchemeFundPurpose = i.InvestmentScheme != null ? i.InvestmentScheme.FundPurpose : "GENERAL",
                    AccountFundPurpose = i.FundPurpose,
                    InstitutionName = i.InvestmentInstitution != null ? i.InvestmentInstitution.InstitutionName : "-",
                    InstitutionType = i.InvestmentInstitution != null && !string.IsNullOrWhiteSpace(i.InvestmentInstitution.InstitutionType) ? i.InvestmentInstitution.InstitutionType : "Bank",
                    i.Remarks,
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

            if (raw.Count == 0) return new List<InvestmentOpeningSnapshotRow>();

            var invIds = raw.Select(r => r.InvestmentAccountID).ToList();
            var exitDateMap = new Dictionary<int, DateTime>();
            var pendingOrFutureNewIds = new HashSet<int>();
            var postAccrualMap = new Dictionary<int, decimal>();
            var postReceivableSettledMap = new Dictionary<int, decimal>();

            // Check opening vouchers (PAY-INV-OP-*) & renewal-created investments for non-legacy accounts in As-Of mode
            if (useAsOfSnapshot)
            {
                var newInvOpVchNos = raw
                    .Where(r => !r.IsLegacyAccount && !string.IsNullOrWhiteSpace(r.InvestmentNo))
                    .Select(r => $"PAY-INV-OP-{r.InvestmentNo!.Trim()}")
                    .Distinct()
                    .ToList();

                var opVchMap = new Dictionary<string, (DateTime Date, string? Status)>(StringComparer.OrdinalIgnoreCase);
                for (int i = 0; i < newInvOpVchNos.Count; i += 500)
                {
                    var chunk = newInvOpVchNos.Skip(i).Take(500).ToList();
                    var vRows = await context.Vouchers.AsNoTracking()
                        .Where(v => v.VoucherNo != null && chunk.Contains(v.VoucherNo))
                        .Select(v => new { v.VoucherNo, v.VoucherDate, v.Status })
                        .ToListAsync();
                    foreach (var v in vRows)
                    {
                        if (!string.IsNullOrWhiteSpace(v.VoucherNo))
                            opVchMap[v.VoucherNo.Trim()] = (v.VoucherDate.Date, v.Status);
                    }
                }

                foreach (var r in raw.Where(x => !x.IsLegacyAccount && !string.IsNullOrWhiteSpace(x.InvestmentNo)))
                {
                    string expectedVchNo = $"PAY-INV-OP-{r.InvestmentNo!.Trim()}";
                    if (opVchMap.TryGetValue(expectedVchNo, out var vInfo))
                    {
                        if (!BranchLedgerBalanceHelper.IsPostedGlVoucherStatus(vInfo.Status) || vInfo.Date > cutoffDay)
                            pendingOrFutureNewIds.Add(r.InvestmentAccountID);
                    }
                }
            }

            for (int i = 0; i < invIds.Count; i += 1000)
            {
                var chunk = invIds.Skip(i).Take(1000).ToList();

                var maturities = await context.InvestmentMaturities.AsNoTracking()
                    .Where(m => chunk.Contains(m.InvestmentAccountID))
                    .Select(m => new
                    {
                        m.InvestmentAccountID,
                        Date = m.Voucher != null ? m.Voucher.VoucherDate.Date : m.MaturityDate.Date,
                        Status = m.Voucher != null ? m.Voucher.Status : null
                    })
                    .ToListAsync();
                foreach (var m in maturities)
                {
                    if (!BranchLedgerBalanceHelper.IsPostedGlVoucherStatus(m.Status)) continue;
                    if (!exitDateMap.TryGetValue(m.InvestmentAccountID, out var prev) || m.Date > prev)
                        exitDateMap[m.InvestmentAccountID] = m.Date;
                }

                var withdrawals = await context.InvestmentPrematureWithdrawals.AsNoTracking()
                    .Where(w => chunk.Contains(w.InvestmentAccountID))
                    .Select(w => new
                    {
                        w.InvestmentAccountID,
                        Date = w.Voucher != null ? w.Voucher.VoucherDate.Date : w.WithdrawalDate.Date,
                        Status = w.Voucher != null ? w.Voucher.Status : null
                    })
                    .ToListAsync();
                foreach (var w in withdrawals)
                {
                    if (!BranchLedgerBalanceHelper.IsPostedGlVoucherStatus(w.Status)) continue;
                    if (!exitDateMap.TryGetValue(w.InvestmentAccountID, out var prev) || w.Date > prev)
                        exitDateMap[w.InvestmentAccountID] = w.Date;
                }

                var renewals = await context.InvestmentRenewals.AsNoTracking()
                    .Where(rn => chunk.Contains(rn.OldInvestmentAccountID) || chunk.Contains(rn.NewInvestmentAccountID))
                    .Select(rn => new
                    {
                        rn.OldInvestmentAccountID,
                        rn.NewInvestmentAccountID,
                        Date = rn.Voucher != null ? rn.Voucher.VoucherDate.Date : rn.RenewalDate.Date,
                        Status = rn.Voucher != null ? rn.Voucher.Status : null
                    })
                    .ToListAsync();
                foreach (var rn in renewals)
                {
                    bool approved = BranchLedgerBalanceHelper.IsPostedGlVoucherStatus(rn.Status);
                    if (approved && chunk.Contains(rn.OldInvestmentAccountID))
                    {
                        if (!exitDateMap.TryGetValue(rn.OldInvestmentAccountID, out var prev) || rn.Date > prev)
                            exitDateMap[rn.OldInvestmentAccountID] = rn.Date;
                    }
                    if (useAsOfSnapshot && chunk.Contains(rn.NewInvestmentAccountID) && (!approved || rn.Date > cutoffDay))
                    {
                        pendingOrFutureNewIds.Add(rn.NewInvestmentAccountID);
                    }
                }

                if (useAsOfSnapshot)
                {
                    var accruals = await context.InvestmentInterestAccruals.AsNoTracking()
                        .Where(a => chunk.Contains(a.InvestmentAccountID) && a.IsPosted && a.AccrualDate.Date <= cutoffDay)
                        .Select(a => new
                        {
                            a.InvestmentAccountID,
                            a.InterestAmount,
                            Date = a.Voucher != null ? a.Voucher.VoucherDate.Date : a.AccrualDate.Date,
                            Status = a.Voucher != null ? a.Voucher.Status : null
                        })
                        .ToListAsync();
                    foreach (var a in accruals)
                    {
                        if (!BranchLedgerBalanceHelper.IsPostedGlVoucherStatus(a.Status) || a.Date > cutoffDay) continue;
                        postAccrualMap[a.InvestmentAccountID] = postAccrualMap.GetValueOrDefault(a.InvestmentAccountID) + a.InterestAmount;
                    }

                    var receipts = await context.InvestmentInterestReceipts.AsNoTracking()
                        .Where(rc => chunk.Contains(rc.InvestmentAccountID) && rc.VoucherID.HasValue && rc.ReceiptDate.Date <= cutoffDay)
                        .Select(rc => new
                        {
                            rc.InvestmentAccountID,
                            VoucherID = rc.VoucherID!.Value,
                            Date = rc.Voucher != null ? rc.Voucher.VoucherDate.Date : rc.ReceiptDate.Date,
                            Status = rc.Voucher != null ? rc.Voucher.Status : null
                        })
                        .ToListAsync();
                    var validReceipts = receipts
                        .Where(rc => BranchLedgerBalanceHelper.IsPostedGlVoucherStatus(rc.Status) && rc.Date <= cutoffDay)
                        .ToList();
                    if (validReceipts.Count > 0)
                    {
                        var recLedgerByInv = raw.ToDictionary(x => x.InvestmentAccountID, x => x.ReceivableLedgerID ?? 0);
                        var vIds = validReceipts.Select(x => x.VoucherID).Distinct().ToList();
                        var crLines = await context.VoucherDetails.AsNoTracking()
                            .Where(vd => vIds.Contains(vd.VoucherID) && vd.DrCr == "Cr")
                            .Select(vd => new { vd.VoucherID, vd.LedgerID, vd.Amount })
                            .ToListAsync();
                        foreach (var rc in validReceipts)
                        {
                            int recLedId = recLedgerByInv.GetValueOrDefault(rc.InvestmentAccountID);
                            if (recLedId <= 0) continue;
                            decimal settled = crLines.Where(l => l.VoucherID == rc.VoucherID && l.LedgerID == recLedId).Sum(l => l.Amount);
                            if (settled > 0m)
                                postReceivableSettledMap[rc.InvestmentAccountID] = postReceivableSettledMap.GetValueOrDefault(rc.InvestmentAccountID) + settled;
                        }
                    }
                }
            }

            var results = new List<InvestmentOpeningSnapshotRow>(raw.Count);
            DateTime checkCutoff = useAsOfSnapshot ? cutoffDay : initCutoffDay;

            foreach (var i in raw)
            {
                if (useAsOfSnapshot && pendingOrFutureNewIds.Contains(i.InvestmentAccountID))
                    continue;

                string currStatus = string.IsNullOrWhiteSpace(i.Status) ? "Active" : i.Status.Trim();
                bool isLive = string.Equals(currStatus, "Active", StringComparison.OrdinalIgnoreCase) ||
                              string.Equals(currStatus, "Matured", StringComparison.OrdinalIgnoreCase);

                DateTime? resolvedExitDt = exitDateMap.TryGetValue(i.InvestmentAccountID, out var vExitDt)
                    ? vExitDt
                    : (!isLive ? i.ModifiedDate?.Date : null);

                if (useAsOfSnapshot && !isLive)
                {
                    // If closed/matured/renewed on or before cutoff by an approved voucher, exclude from active As-Of snapshot.
                    // If its closure voucher is still Pending (so exitDateMap has no entry even though Status changed), keep it active!
                    if (exitDateMap.ContainsKey(i.InvestmentAccountID))
                    {
                        if (vExitDt <= cutoffDay) continue;
                    }
                    else if (i.ModifiedDate.HasValue && i.ModifiedDate.Value.Date <= cutoffDay)
                    {
                        // Check if there is a Pending closure voucher holding it open in GL
                        bool hasPendingClose = await context.InvestmentMaturities.AsNoTracking()
                                .AnyAsync(m => m.InvestmentAccountID == i.InvestmentAccountID && m.Voucher != null && m.Voucher.Status == "Pending")
                            || await context.InvestmentPrematureWithdrawals.AsNoTracking()
                                .AnyAsync(w => w.InvestmentAccountID == i.InvestmentAccountID && w.Voucher != null && w.Voucher.Status == "Pending");
                        if (!hasPendingClose)
                            continue;
                    }
                }

                string statusAsOf = currStatus;
                if (!isLive && (!resolvedExitDt.HasValue || resolvedExitDt.Value > checkCutoff))
                {
                    statusAsOf = i.MaturityDate.Date <= checkCutoff ? "Matured" : "Active";
                }

                decimal prin = Math.Round(i.PrincipalAmount, 2, MidpointRounding.AwayFromZero);
                decimal book = Math.Round(i.BookValue > 0m ? i.BookValue : i.PrincipalAmount, 2, MidpointRounding.AwayFromZero);
                decimal accrued = useAsOfSnapshot
                    ? Math.Max(0m, Math.Round(
                        i.AccruedInterestTillMigration
                        + postAccrualMap.GetValueOrDefault(i.InvestmentAccountID)
                        - postReceivableSettledMap.GetValueOrDefault(i.InvestmentAccountID),
                        2, MidpointRounding.AwayFromZero))
                    : Math.Round(i.AccruedInterestTillMigration, 2, MidpointRounding.AwayFromZero);

                results.Add(new InvestmentOpeningSnapshotRow
                {
                    InvestmentAccountID = i.InvestmentAccountID,
                    BranchID = i.BranchID,
                    BranchName = i.BranchName ?? "मुख्य शाखा",
                    SchemeID = i.SchemeID,
                    AssetLedgerID = i.AssetLedgerID,
                    ReceivableLedgerID = i.ReceivableLedgerID,
                    SchemeName = i.SchemeName ?? "गुंतवणूक योजना",
                    InvestmentType = i.InvestmentType ?? "Deposit",
                    InstitutionName = i.InstitutionName ?? "-",
                    InstitutionType = i.InstitutionType ?? "Bank",
                    FundPurpose = ClassifyEffectiveFundPurpose(
                        i.AccountFundPurpose,
                        i.SchemeFundPurpose,
                        i.SchemeName,
                        i.AssetLedgerName,
                        i.Remarks),
                    AssetLedgerName = i.AssetLedgerName ?? string.Empty,
                    Remarks = i.Remarks ?? string.Empty,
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
