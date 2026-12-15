using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Bhisi.Api.Data;
using Bhisi.Api.Models;

namespace Bhisi.Api.Helpers
{
    public sealed class DeadstockOpeningSnapshotRow
    {
        public int AssetID { get; set; }
        public int BranchID { get; set; }
        public string BranchName { get; set; } = "मुख्य शाखा";
        public int CategoryID { get; set; }
        public string CategoryName { get; set; } = "-";
        public string AssetCode { get; set; } = string.Empty;
        public string AssetName { get; set; } = string.Empty;
        public int Quantity { get; set; } = 1;
        public DateTime PurchaseDate { get; set; }
        public decimal OriginalCost { get; set; }
        public decimal OpeningDepreciation { get; set; }
        public decimal OpeningBookValue { get; set; }
        public decimal CurrentBookValue { get; set; }
        public string Location { get; set; } = "-";
        public string Custodian { get; set; } = "-";
        public string StatusAsOf { get; set; } = "Active";
        public string CurrentStatus { get; set; } = "Active";
        public DateTime? ExitDate { get; set; }
    }

    public static class DeadstockLedgerHelper
    {
        public static decimal GetImmutableOpeningBookValue(Asset a)
        {
            if (a == null) return 0m;
            decimal val = a.OpeningBookValue.HasValue
                ? a.OpeningBookValue.Value
                : Math.Max(0m, a.OriginalCost - a.AccumulatedDepreciation);

            if (val <= 0m && a.CurrentBookValue > 0m && !a.OpeningBookValue.HasValue)
            {
                val = a.CurrentBookValue;
            }

            return Math.Round(val, 2, MidpointRounding.AwayFromZero);
        }

        public static decimal GetImmutableOpeningDepreciation(Asset a)
        {
            if (a == null) return 0m;
            decimal obWdv = GetImmutableOpeningBookValue(a);
            return Math.Max(0m, Math.Round(a.OriginalCost - obWdv, 2, MidpointRounding.AwayFromZero));
        }

        public static async Task<int> BackfillMissingOpeningBookValuesAsync(AppDbContext context)
        {
            var missingAssets = await context.Assets
                .Where(a => a.IsOpeningBalance && a.OpeningBookValue == null && a.Status != "Cancelled" && a.Status != "Deleted")
                .ToListAsync();

            if (missingAssets.Count == 0) return 0;

            var firstFy = await context.FinancialYears
                .AsNoTracking()
                .OrderBy(fy => fy.StartDate)
                .ThenBy(fy => fy.FinancialYearID)
                .FirstOrDefaultAsync();
            DateTime initCutoffDay = firstFy != null ? firstFy.StartDate.Date.AddDays(-1) : new DateTime(2026, 3, 31);

            var assetIds = missingAssets.Select(a => a.AssetID).ToList();
            var postDepsByAsset = new Dictionary<int, List<(DateTime CalcDate, int DepId, decimal Amount, decimal BookBefore)>>();

            for (int i = 0; i < assetIds.Count; i += 500)
            {
                var chunk = assetIds.Skip(i).Take(500).ToList();
                var depRows = await context.AssetDepreciations
                    .AsNoTracking()
                    .Where(d => chunk.Contains(d.AssetID) &&
                                d.CalculationDate.Date > initCutoffDay &&
                                (d.Voucher == null || (d.Voucher.Status != "Rejected" && d.Voucher.Status != "Cancelled" && d.Voucher.Status != "Pending")))
                    .OrderBy(d => d.CalculationDate)
                    .ThenBy(d => d.DepreciationID)
                    .Select(d => new { d.AssetID, CalcDate = d.CalculationDate.Date, d.DepreciationID, d.DepreciationAmount, d.BookValueBefore })
                    .ToListAsync();

                foreach (var d in depRows)
                {
                    if (!postDepsByAsset.TryGetValue(d.AssetID, out var list))
                        postDepsByAsset[d.AssetID] = list = new();
                    list.Add((d.CalcDate, d.DepreciationID, d.DepreciationAmount, d.BookValueBefore));
                }
            }

            foreach (var asset in missingAssets)
            {
                if (postDepsByAsset.TryGetValue(asset.AssetID, out var postDeps) && postDeps.Count > 0)
                {
                    decimal restored = postDeps[0].BookBefore > 0m
                        ? postDeps[0].BookBefore
                        : asset.CurrentBookValue + postDeps.Sum(x => x.Amount);
                    asset.OpeningBookValue = Math.Round(Math.Max(0m, restored), 2, MidpointRounding.AwayFromZero);
                }
                else
                {
                    decimal calc = Math.Max(0m, asset.OriginalCost - asset.AccumulatedDepreciation);
                    asset.OpeningBookValue = Math.Round(calc > 0m ? calc : asset.CurrentBookValue, 2, MidpointRounding.AwayFromZero);
                }
            }

            await context.SaveChangesAsync();
            return missingAssets.Count;
        }

        public static bool IsDeadstockFixedAssetLedger(
            string? ledgerName,
            string? ledgerNameEnglish,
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
            if (accType.Equals("Cash", StringComparison.OrdinalIgnoreCase) ||
                accType.Equals("Cash In Hand", StringComparison.OrdinalIgnoreCase) ||
                accType.Contains("Bank", StringComparison.OrdinalIgnoreCase) ||
                accType.Contains("Loan", StringComparison.OrdinalIgnoreCase) ||
                accType.Contains("Investment", StringComparison.OrdinalIgnoreCase) ||
                accType.Equals("Receivable", StringComparison.OrdinalIgnoreCase) ||
                accType.Contains("Expense", StringComparison.OrdinalIgnoreCase) ||
                accType.Contains("Income", StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }

            string lname = (ledgerName ?? string.Empty).Trim();
            string lnameEn = (ledgerNameEnglish ?? string.Empty).Trim();
            string gname = (groupName ?? string.Empty).Trim();
            if (lname.Length == 0) return false;

            // Strictly exclude non-deadstock asset / contra / advance / fund / investment / deposit / expense names
            bool isExcluded =
                lname.Contains("घसारा") ||
                lname.Contains("दुरुस्ती") ||
                lname.Contains("देखभाल") ||
                lname.Contains("निधी") ||
                gname.Contains("निधी") ||
                lname.Contains("अनामत") ||
                lname.Contains("लॉकर डिपॉजिट") ||
                lname.Contains("शेअर्स") ||
                gname.Contains("शेअर्स") ||
                lname.Contains("एडव्हान्स") ||
                lname.Contains("अॅडव्हान्स") ||
                lname.Contains("येणे") ||
                gname.Contains("येणे") ||
                lname.Contains("देणे") ||
                gname.Contains("देणे") ||
                lname.Contains("भाडे") ||
                lname.Contains("व्याज") ||
                lname.Contains("कर्ज") ||
                gname.Contains("कर्ज") ||
                lname.Contains("गुंतवण") ||
                gname.Contains("गुंतवण") ||
                lname.Contains("ठेव") ||
                gname.Contains("ठेव") ||
                lname.Contains("बँक") ||
                gname.Contains("बँक") ||
                gname.Contains("करंट खाते") ||
                gname.Contains("बचत खाते") ||
                lname.Contains("रोख") ||
                lname.Contains("रोकड") ||
                gname.Contains("रोख") ||
                gname.Contains("रोकड") ||
                lnameEn.Contains("Depreciation", StringComparison.OrdinalIgnoreCase) ||
                lnameEn.Contains("Advance", StringComparison.OrdinalIgnoreCase) ||
                lnameEn.Contains("Fund", StringComparison.OrdinalIgnoreCase) ||
                lnameEn.Contains("Investment", StringComparison.OrdinalIgnoreCase) ||
                lnameEn.Contains("Deposit", StringComparison.OrdinalIgnoreCase);

            if (isExcluded) return false;

            bool isFixedAssetGroup =
                gname.Contains("स्थिर मालमत्ता") ||
                gname.Contains("स्थावर मालमत्ता") ||
                gname.Contains("अन्य मालमत्ता") ||
                gname.Contains("अन्य  मालमत्ता") ||
                gname.Contains("डेडस्टॉक") ||
                gname.Contains("संगणक") ||
                gname.Contains("फर्निचर") ||
                gname.Contains("जमीन व इमारत") ||
                gname.Contains("Fixed Asset", StringComparison.OrdinalIgnoreCase) ||
                gname.Contains("Deadstock", StringComparison.OrdinalIgnoreCase);

            bool isDeadstockLedgerName =
                lname.Contains("डेडस्टॉक") ||
                lname.Contains("फर्निचर") ||
                lname.Contains("संगणक") ||
                lname.Contains("सॉफ्टवेअर") ||
                lname.Contains("इलेक्ट्रिक") ||
                lname.Contains("विद्युत") ||
                lname.Contains("इमारत") ||
                lname.Contains("जमीन व इमारत") ||
                lname.Contains("वाहन") ||
                lname.Contains("मोटर") ||
                lname.Contains("तिजोरी") ||
                lname.Contains("सोलर") ||
                lname.Contains("जनरेटर") ||
                lname.Contains("सी.सी.टी.व्ही") ||
                lname.Contains("प्रिंटर") ||
                lnameEn.Contains("Deadstock", StringComparison.OrdinalIgnoreCase) ||
                lnameEn.Contains("Furniture", StringComparison.OrdinalIgnoreCase) ||
                lnameEn.Contains("Software", StringComparison.OrdinalIgnoreCase) ||
                lnameEn.Contains("Computer", StringComparison.OrdinalIgnoreCase) ||
                lnameEn.Contains("Electric", StringComparison.OrdinalIgnoreCase) ||
                lnameEn.Contains("Vehicle", StringComparison.OrdinalIgnoreCase) ||
                lnameEn.Contains("Equipment", StringComparison.OrdinalIgnoreCase);

            return isFixedAssetGroup || isDeadstockLedgerName;
        }

        public static async Task<List<int>> ResolveAllDeadstockAssetLedgerIdsAsync(AppDbContext context)
        {
            var categories = await context.AssetCategories
                .AsNoTracking()
                .ToListAsync();

            var ledgerIds = categories
                .Where(c => c.AssetLedgerID.HasValue && c.AssetLedgerID.Value > 0)
                .Select(c => c.AssetLedgerID!.Value)
                .Distinct()
                .ToList();

            foreach (var cat in categories.Where(c => !c.AssetLedgerID.HasValue || c.AssetLedgerID.Value <= 0))
            {
                int resolvedId = await ResolveLedgerIdForCategoryAsync(context, cat);
                if (resolvedId > 0 && !ledgerIds.Contains(resolvedId))
                {
                    ledgerIds.Add(resolvedId);
                }
            }

            var allGroups = await context.AccountGroups.AsNoTracking().ToListAsync();
            var allLedgers = await context.Ledgers
                .AsNoTracking()
                .Select(l => new { l.LedgerID, l.LedgerName, l.LedgerNameEnglish, l.GroupID, l.AccountType })
                .ToListAsync();

            var groupMap = allGroups.ToDictionary(g => g.GroupID, g => g.GroupName ?? string.Empty);

            foreach (var l in allLedgers)
            {
                if (ledgerIds.Contains(l.LedgerID)) continue;

                string? rootNature = allGroups.Count > 0
                    ? BranchLedgerBalanceHelper.ResolveGroupRootNature(l.GroupID, allGroups)
                    : null;
                string gname = groupMap.GetValueOrDefault(l.GroupID, string.Empty);

                if (IsDeadstockFixedAssetLedger(l.LedgerName, l.LedgerNameEnglish, l.AccountType, gname, rootNature))
                {
                    ledgerIds.Add(l.LedgerID);
                }
            }

            return ledgerIds;
        }

        private static readonly Regex SplitNameRegex = new(@"^(?<baseName>.+?)\s+-\s+(?<idx>\d+)$", RegexOptions.Compiled);
        private static readonly Regex SplitCodeRegex = new(@"^(?<baseCode>.+?)-\d{3,}$", RegexOptions.Compiled);

        /// <summary>
        /// Idempotently consolidates legacy multi-quantity Opening Balance assets that were previously split
        /// into '- 1', '- 2', ... rows (e.g. '1-001 लोखंडी टेबल व तिजोरी - 1' + '1-002 लोखंडी टेबल व तिजोरी - 2')
        /// into a single consolidated row ('1 लोखंडी टेबल व तिजोरी', Quantity = 2, Cost = ₹2,088.00) with zero GL drift.
        /// </summary>
        public static async Task<int> ConsolidateSplitOpeningBalanceAssetsAsync(AppDbContext context, int? branchId = null)
        {
            var q = context.Assets.Where(a =>
                a.IsOpeningBalance &&
                a.Status == "Active" &&
                a.AssetName.Contains(" - "));

            if (branchId.HasValue && branchId.Value > 0)
            {
                q = q.Where(a => a.BranchID == branchId.Value);
            }

            var candidates = await q.OrderBy(a => a.AssetID).ToListAsync();
            if (candidates.Count < 2) return 0;

            var parsed = new List<(Asset Asset, string BaseCode, string BaseName, int SplitIndex)>();
            foreach (var c in candidates)
            {
                var nm = SplitNameRegex.Match((c.AssetName ?? string.Empty).Trim());
                var cm = SplitCodeRegex.Match((c.AssetCode ?? string.Empty).Trim());
                if (!nm.Success || !cm.Success) continue;
                if (!int.TryParse(nm.Groups["idx"].Value, out int idx) || idx <= 0) continue;

                string baseName = nm.Groups["baseName"].Value.Trim();
                string baseCode = cm.Groups["baseCode"].Value.Trim();
                if (string.IsNullOrEmpty(baseName) || string.IsNullOrEmpty(baseCode)) continue;

                parsed.Add((c, baseCode, baseName, idx));
            }

            if (parsed.Count < 2) return 0;

            var groups = parsed
                .GroupBy(x => (
                    x.Asset.BranchID,
                    x.Asset.CategoryID,
                    PurchaseDay: x.Asset.PurchaseDate.Date,
                    BaseCode: x.BaseCode.ToUpperInvariant(),
                    BaseName: x.BaseName,
                    Loc: (x.Asset.Location ?? string.Empty).Trim(),
                    Cust: (x.Asset.Custodian ?? string.Empty).Trim()))
                .Where(g => g.Count() >= 2 && g.Any(x => x.SplitIndex == 1))
                .ToList();

            if (groups.Count == 0) return 0;

            var allGroupAssetIds = groups.SelectMany(g => g.Select(x => x.Asset.AssetID)).Distinct().ToList();
            var busyIds = new HashSet<int>();

            foreach (var id in await context.AssetDepreciations.AsNoTracking().Where(d => allGroupAssetIds.Contains(d.AssetID)).Select(d => d.AssetID).Distinct().ToListAsync()) busyIds.Add(id);
            foreach (var id in await context.AssetDisposals.AsNoTracking().Where(d => allGroupAssetIds.Contains(d.AssetID)).Select(d => d.AssetID).Distinct().ToListAsync()) busyIds.Add(id);
            foreach (var id in await context.AssetAllocations.AsNoTracking().Where(d => allGroupAssetIds.Contains(d.AssetID)).Select(d => d.AssetID).Distinct().ToListAsync()) busyIds.Add(id);
            foreach (var id in await context.AssetMaintenances.AsNoTracking().Where(d => allGroupAssetIds.Contains(d.AssetID)).Select(d => d.AssetID).Distinct().ToListAsync()) busyIds.Add(id);
            foreach (var id in await context.AssetTransfers.AsNoTracking().Where(d => allGroupAssetIds.Contains(d.AssetID)).Select(d => d.AssetID).Distinct().ToListAsync()) busyIds.Add(id);
            foreach (var id in await context.AssetVerifications.AsNoTracking().Where(d => allGroupAssetIds.Contains(d.AssetID)).Select(d => d.AssetID).Distinct().ToListAsync()) busyIds.Add(id);

            var allExistingCodes = new HashSet<string>(
                await context.Assets.AsNoTracking().Select(a => a.AssetCode).ToListAsync(),
                StringComparer.OrdinalIgnoreCase);

            int mergedGroups = 0;
            foreach (var grp in groups)
            {
                var ordered = grp.OrderBy(x => x.SplitIndex).ThenBy(x => x.Asset.AssetID).ToList();
                if (ordered.Any(x => busyIds.Contains(x.Asset.AssetID))) continue;

                var keeper = ordered[0].Asset;
                var duplicates = ordered.Skip(1).Select(x => x.Asset).ToList();
                string cleanBaseCode = ordered[0].BaseCode;
                string cleanBaseName = ordered[0].BaseName;

                foreach (var item in ordered)
                {
                    allExistingCodes.Remove(item.Asset.AssetCode);
                }

                if (!allExistingCodes.Contains(cleanBaseCode))
                {
                    keeper.AssetCode = cleanBaseCode;
                    allExistingCodes.Add(cleanBaseCode);
                }
                else
                {
                    allExistingCodes.Add(keeper.AssetCode);
                }

                keeper.AssetName = cleanBaseName;
                keeper.Quantity = ordered.Sum(x => x.Asset.Quantity > 0 ? x.Asset.Quantity : 1);
                keeper.OriginalCost = Math.Round(ordered.Sum(x => x.Asset.OriginalCost), 2, MidpointRounding.AwayFromZero);
                keeper.AccumulatedDepreciation = Math.Round(ordered.Sum(x => x.Asset.AccumulatedDepreciation), 2, MidpointRounding.AwayFromZero);
                keeper.CurrentBookValue = Math.Round(ordered.Sum(x => x.Asset.CurrentBookValue), 2, MidpointRounding.AwayFromZero);
                keeper.OpeningBookValue = Math.Round(ordered.Sum(x => GetImmutableOpeningBookValue(x.Asset)), 2, MidpointRounding.AwayFromZero);
                keeper.UpdatedOn = DateTime.Now;

                context.Assets.RemoveRange(duplicates);
                mergedGroups++;
            }

            if (mergedGroups > 0)
            {
                await context.SaveChangesAsync();
            }

            return mergedGroups;
        }

        public static async Task<List<DeadstockOpeningSnapshotRow>> GetSnapshotsAsync(
            AppDbContext context,
            int? branchId,
            DateTime effectiveCutoffDate,
            DateTime initialCutoffDate,
            bool useAsOfSnapshot)
        {
            await ConsolidateSplitOpeningBalanceAssetsAsync(context, branchId);

            if (await context.Assets.AsNoTracking().AnyAsync(a => a.IsOpeningBalance && a.OpeningBookValue == null && a.Status != "Cancelled" && a.Status != "Deleted"))
            {
                await BackfillMissingOpeningBookValuesAsync(context);
            }

            DateTime cutoffDay = effectiveCutoffDate.Date;
            DateTime initCutoffDay = initialCutoffDate.Date;

            var q = context.Assets
                .AsNoTracking()
                .Where(a => a.Status != "Cancelled" && a.Status != "Deleted");

            if (branchId.HasValue && branchId.Value > 0)
                q = q.Where(a => a.BranchID == branchId.Value);

            if (!useAsOfSnapshot)
            {
                q = q.Where(a => a.IsOpeningBalance);
            }
            else
            {
                q = q.Where(a => a.IsOpeningBalance || a.PurchaseDate.Date <= cutoffDay);
            }

            var rawAssets = await q
                .OrderBy(a => a.AssetCode)
                .ThenBy(a => a.AssetID)
                .Select(a => new
                {
                    Asset = a,
                    CategoryName = a.Category != null ? a.Category.CategoryName : "-",
                    BranchName = a.Branch != null ? a.Branch.BranchName : "मुख्य शाखा"
                })
                .ToListAsync();

            if (rawAssets.Count == 0) return new List<DeadstockOpeningSnapshotRow>();

            var assetIds = rawAssets.Select(x => x.Asset.AssetID).ToList();
            var disposalDateMap = new Dictionary<int, DateTime>();
            var postDepByAsset = new Dictionary<int, List<(DateTime Date, decimal Amount)>>();
            var unapprovedOrFuturePurchaseAssetIds = new HashSet<int>();

            if (useAsOfSnapshot && rawAssets.Any(x => !x.Asset.IsOpeningBalance))
            {
                var purchases = await context.AssetPurchases
                    .AsNoTracking()
                    .Where(p => p.AssetIdsJson != null && p.AssetIdsJson != "")
                    .Select(p => new
                    {
                        p.AssetIdsJson,
                        Date = p.Voucher != null ? p.Voucher.VoucherDate.Date : p.InvoiceDate.Date,
                        Status = p.Voucher != null ? p.Voucher.Status : null
                    })
                    .ToListAsync();

                foreach (var p in purchases)
                {
                    if (BranchLedgerBalanceHelper.IsPostedGlVoucherStatus(p.Status) && p.Date <= cutoffDay)
                        continue;

                    try
                    {
                        var parsedIds = System.Text.Json.JsonSerializer.Deserialize<List<int>>(p.AssetIdsJson!);
                        if (parsedIds != null)
                        {
                            foreach (var aid in parsedIds)
                                unapprovedOrFuturePurchaseAssetIds.Add(aid);
                        }
                    }
                    catch { }
                }
            }

            for (int i = 0; i < assetIds.Count; i += 1000)
            {
                var chunk = assetIds.Skip(i).Take(1000).ToList();
                var disposals = await context.AssetDisposals
                    .AsNoTracking()
                    .Where(d => chunk.Contains(d.AssetID) &&
                                (d.Voucher == null || (d.Voucher.Status != "Rejected" && d.Voucher.Status != "Cancelled" && d.Voucher.Status != "Pending")))
                    .Select(d => new { d.AssetID, DisposalDate = d.DisposalDate.Date })
                    .ToListAsync();
                foreach (var grp in disposals.GroupBy(d => d.AssetID))
                {
                    disposalDateMap[grp.Key] = grp.Max(x => x.DisposalDate);
                }

                if (useAsOfSnapshot)
                {
                    var deps = await context.AssetDepreciations
                        .AsNoTracking()
                        .Where(d => chunk.Contains(d.AssetID) &&
                                    d.CalculationDate.Date <= cutoffDay &&
                                    (d.Voucher == null || d.Voucher.Status == "Approved" || d.Voucher.Status == "Posted"))
                        .Select(d => new { d.AssetID, CalcDate = d.CalculationDate.Date, d.DepreciationAmount })
                        .ToListAsync();
                    foreach (var d in deps)
                    {
                        if (!postDepByAsset.TryGetValue(d.AssetID, out var list))
                            postDepByAsset[d.AssetID] = list = new();
                        list.Add((d.CalcDate, d.DepreciationAmount));
                    }
                }
            }

            var results = new List<DeadstockOpeningSnapshotRow>(rawAssets.Count);
            foreach (var item in rawAssets)
            {
                var a = item.Asset;
                if (useAsOfSnapshot && !a.IsOpeningBalance && unapprovedOrFuturePurchaseAssetIds.Contains(a.AssetID))
                    continue;

                DateTime checkCutoff = useAsOfSnapshot ? cutoffDay : initCutoffDay;

                if (disposalDateMap.TryGetValue(a.AssetID, out var dispDt) && dispDt <= checkCutoff)
                    continue;

                string currStatus = string.IsNullOrWhiteSpace(a.Status) ? "Active" : a.Status.Trim();
                string statusAsOf = currStatus;
                DateTime? exitDate = null;
                if (string.Equals(currStatus, "Disposed", StringComparison.OrdinalIgnoreCase) &&
                    (!disposalDateMap.ContainsKey(a.AssetID) || disposalDateMap[a.AssetID] > checkCutoff))
                {
                    statusAsOf = "Active";
                    if (disposalDateMap.TryGetValue(a.AssetID, out var postDispDt) && postDispDt > checkCutoff)
                        exitDate = postDispDt;
                }

                decimal wdv;
                decimal dep;
                if (!useAsOfSnapshot)
                {
                    wdv = GetImmutableOpeningBookValue(a);
                    dep = GetImmutableOpeningDepreciation(a);
                }
                else
                {
                    decimal baseVal = a.IsOpeningBalance ? GetImmutableOpeningBookValue(a) : Math.Round(a.OriginalCost, 2, MidpointRounding.AwayFromZero);
                    decimal postDep = 0m;
                    if (postDepByAsset.TryGetValue(a.AssetID, out var depList))
                    {
                        postDep = depList
                            .Where(x => !a.IsOpeningBalance || x.Date > initCutoffDay)
                            .Sum(x => x.Amount);
                    }
                    wdv = Math.Max(0m, Math.Round(baseVal - postDep, 2, MidpointRounding.AwayFromZero));
                    dep = Math.Max(0m, Math.Round(a.OriginalCost - wdv, 2, MidpointRounding.AwayFromZero));
                }

                results.Add(new DeadstockOpeningSnapshotRow
                {
                    AssetID = a.AssetID,
                    BranchID = a.BranchID,
                    BranchName = item.BranchName ?? "मुख्य शाखा",
                    CategoryID = a.CategoryID,
                    CategoryName = item.CategoryName ?? "-",
                    AssetCode = a.AssetCode ?? string.Empty,
                    AssetName = a.AssetName ?? string.Empty,
                    Quantity = a.Quantity > 0 ? a.Quantity : 1,
                    PurchaseDate = a.PurchaseDate.Date,
                    OriginalCost = Math.Round(a.OriginalCost, 2, MidpointRounding.AwayFromZero),
                    OpeningDepreciation = dep,
                    OpeningBookValue = wdv,
                    CurrentBookValue = Math.Round(a.CurrentBookValue, 2, MidpointRounding.AwayFromZero),
                    Location = string.IsNullOrWhiteSpace(a.Location) ? "-" : a.Location,
                    Custodian = string.IsNullOrWhiteSpace(a.Custodian) ? "-" : a.Custodian,
                    StatusAsOf = statusAsOf,
                    CurrentStatus = currStatus,
                    ExitDate = exitDate
                });
            }

            return results;
        }
        public static async Task<int> ResolveLedgerIdForCategoryAsync(AppDbContext context, AssetCategory? category)
        {
            // Candidate groups (Fixed Assets: 48, 49, 50, 51 or NatureOfGroup == "Assets")
            var candidateLedgers = await context.Ledgers
                .AsNoTracking()
                .Where(l => l.GroupID == 48 || l.GroupID == 49 || l.GroupID == 50 || l.GroupID == 51 ||
                            l.LedgerName.Contains("डेडस्टॉक") || 
                            l.LedgerName.Contains("संगणक") || 
                            l.LedgerName.Contains("फर्निचर") ||
                            (l.LedgerNameEnglish != null && (l.LedgerNameEnglish.Contains("Deadstock") || l.LedgerNameEnglish.Contains("Asset"))))
                .ToListAsync();

            if (category != null)
            {
                if (category.AssetLedgerID.HasValue && category.AssetLedgerID.Value > 0)
                {
                    return category.AssetLedgerID.Value;
                }

                string catName = (category.CategoryName ?? "").ToLower().Trim();

                if (catName.Contains("सॉफ्टवेअर") || catName.Contains("software"))
                {
                    var match = candidateLedgers.FirstOrDefault(l => l.LedgerName.Contains("सॉफ्टवेअर"))
                             ?? candidateLedgers.FirstOrDefault(l => l.LedgerID == 241 || l.LedgerID == 244)
                             ?? candidateLedgers.FirstOrDefault(l => l.LedgerID == 240);
                    if (match != null) return match.LedgerID;
                }
                else if (catName.Contains("इलेक्ट्रिक") || catName.Contains("विद्युत") || catName.Contains("electric") || catName.Contains("फिटिंग"))
                {
                    var match = candidateLedgers.FirstOrDefault(l => l.LedgerName.Contains("इलेक्ट्रिक") || l.LedgerName.Contains("विद्युत"))
                             ?? candidateLedgers.FirstOrDefault(l => l.LedgerID == 243);
                    if (match != null) return match.LedgerID;
                }
                else if (catName.Contains("संगणक") || catName.Contains("computer") || catName.Contains("प्रिंटर"))
                {
                    var match = candidateLedgers.FirstOrDefault(l => l.LedgerID == 240)
                             ?? candidateLedgers.FirstOrDefault(l => l.LedgerName.Contains("संगणक"));
                    if (match != null) return match.LedgerID;
                }
                else if (catName.Contains("जागा") || catName.Contains("इमारत") || catName.Contains("building"))
                {
                    var match = candidateLedgers.FirstOrDefault(l => l.LedgerID == 237)
                             ?? candidateLedgers.FirstOrDefault(l => l.LedgerName.Contains("जागा") || l.LedgerName.Contains("इमारत"));
                    if (match != null) return match.LedgerID;
                }
                else if (catName.Contains("फर्निचर") || catName.Contains("furniture"))
                {
                    var match = candidateLedgers.FirstOrDefault(l => l.LedgerID == 238)
                             ?? candidateLedgers.FirstOrDefault(l => l.LedgerName.Contains("फर्निचर"));
                    if (match != null) return match.LedgerID;
                }
                else if (catName.Contains("वाहन") || catName.Contains("मोटर") || catName.Contains("vehicle"))
                {
                    var match = candidateLedgers.FirstOrDefault(l => l.LedgerID == 242)
                             ?? candidateLedgers.FirstOrDefault(l => l.LedgerName.Contains("मोटर") || l.LedgerName.Contains("वाहन"));
                    if (match != null) return match.LedgerID;
                }
            }

            // Default Deadstock ledger (Ledger 239 - 'डेडस्टॉक' or any ledger matching 'डेडस्टॉक')
            var defDeadstock = candidateLedgers.FirstOrDefault(l => l.LedgerID == 239)
                            ?? candidateLedgers.FirstOrDefault(l => l.LedgerName.Contains("डेडस्टॉक"))
                            ?? await context.Ledgers.FirstOrDefaultAsync(l => l.LedgerID == 239)
                            ?? await context.Ledgers.FirstOrDefaultAsync(l => l.LedgerName.Contains("डेडस्टॉक"))
                            ?? candidateLedgers.FirstOrDefault();

            return defDeadstock?.LedgerID ?? 239;
        }

        public static async Task SyncDeadstockOpeningBalancesAsync(AppDbContext context, int? targetBranchId = null)
        {
            // 1. Identify the initial (Go-Live / earliest) financial year for opening balance assets
            int activeFyId = await context.FinancialYears
                .OrderBy(fy => fy.StartDate)
                .ThenBy(fy => fy.FinancialYearID)
                .Select(fy => fy.FinancialYearID)
                .FirstOrDefaultAsync();

            if (activeFyId == 0) return;

            // Respect Opening Balance Freeze Lock before touching any rows
            if (await BranchLedgerBalanceHelper.IsOpeningBalanceLockedAsync(context, activeFyId))
            {
                return;
            }

            if (await context.Assets.AsNoTracking().AnyAsync(a => a.IsOpeningBalance && a.OpeningBookValue == null && a.Status != "Cancelled" && a.Status != "Deleted"))
            {
                await BackfillMissingOpeningBookValuesAsync(context);
            }

            // Remove any stray auto-synced Deadstock rows that were accidentally written to subsequent financial years
            var straySubsequentRows = await context.BranchLedgerOpeningBalances
                .Where(b => b.FinancialYearID != activeFyId &&
                            b.Remarks != null &&
                            b.Remarks.Contains("डेडस्टॉक सुरुवातीची शिल्लक"))
                .ToListAsync();
            if (straySubsequentRows.Count > 0)
            {
                context.BranchLedgerOpeningBalances.RemoveRange(straySubsequentRows);
                await context.SaveChangesAsync();
            }

            // 2. Resolve default Deadstock ledger
            int defaultDeadstockLedgerId = await ResolveLedgerIdForCategoryAsync(context, null);

            // 3. Query ALL opening balance assets (including those depreciated or disposed after 01/04!)
            //    Using immutable OpeningBookValue so post-01/04 depreciation/disposal never mutates 31/03 Opening Balance.
            var assetQuery = context.Assets
                .AsNoTracking()
                .Include(a => a.Category)
                .Where(a => a.IsOpeningBalance && a.Status != "Cancelled" && a.Status != "Deleted");

            if (targetBranchId.HasValue && targetBranchId.Value > 0)
            {
                assetQuery = assetQuery.Where(a => a.BranchID == targetBranchId.Value);
            }

            var openingAssets = await assetQuery.ToListAsync();

            // 4. Determine branches to sync
            List<int> branchIdsToSync;
            if (targetBranchId.HasValue && targetBranchId.Value > 0)
            {
                branchIdsToSync = new List<int> { targetBranchId.Value };
            }
            else
            {
                branchIdsToSync = await context.Branches.Select(b => b.BranchID).Distinct().ToListAsync();
                if (!branchIdsToSync.Any()) branchIdsToSync = new List<int> { 1 };
            }

            // 5. Aggregate immutable 31/03 opening balances per (BranchID, LedgerID)
            var targetBalances = new Dictionary<(int BranchId, int LedgerId), decimal>();

            foreach (var bId in branchIdsToSync)
            {
                targetBalances[(bId, defaultDeadstockLedgerId)] = 0m;
            }

            foreach (var asset in openingAssets)
            {
                int bId = asset.BranchID;
                if (!branchIdsToSync.Contains(bId)) continue;

                int resolvedLedgerId = defaultDeadstockLedgerId;
                if (asset.Category != null)
                {
                    resolvedLedgerId = await ResolveLedgerIdForCategoryAsync(context, asset.Category);
                }

                var key = (bId, resolvedLedgerId);
                decimal immutableOpeningVal = asset.OpeningBookValue.HasValue
                    ? asset.OpeningBookValue.Value
                    : Math.Max(0m, asset.OriginalCost - asset.AccumulatedDepreciation);

                if (immutableOpeningVal <= 0m && asset.CurrentBookValue > 0m && !asset.OpeningBookValue.HasValue)
                {
                    immutableOpeningVal = asset.CurrentBookValue;
                }

                targetBalances[key] = targetBalances.GetValueOrDefault(key, 0m) + immutableOpeningVal;
            }

            // 6. Upsert via central BranchLedgerBalanceHelper (enforces Freeze Lock, Audit Trail, and Manual OB preservation)
            foreach (var kvp in targetBalances)
            {
                int bId = kvp.Key.BranchId;
                int lId = kvp.Key.LedgerId;
                decimal neededBalance = Math.Round(kvp.Value, 2);

                await BranchLedgerBalanceHelper.SetBranchLedgerOpeningBalanceAsync(
                    context,
                    bId,
                    lId,
                    neededBalance,
                    "Dr",
                    "डेडस्टॉक सुरुवातीची शिल्लक सिंक (Dynamic CBS Engine)",
                    activeFyId,
                    createdBy: 1,
                    throwIfLocked: false,
                    preserveManualWhenZero: neededBalance == 0m);
            }

            await context.SaveChangesAsync();
        }
    }
}
