using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Bhisi.Api.Data;
using Bhisi.Api.Models;

namespace Bhisi.Api.Helpers
{
    public sealed class CashAndBankLedgerScope
    {
        public HashSet<int> CashLedgerIds { get; set; } = new();
        public HashSet<int> BankLedgerIds { get; set; } = new();
        public Dictionary<int, string> DedicatedCashLedgerBranchNames { get; set; } = new();
    }

    public static class BankLedgerHelper
    {
        public static bool IsBankAccountType(string? accountType)
        {
            if (string.IsNullOrWhiteSpace(accountType))
                return false;

            var normalized = accountType.Trim();
            return string.Equals(normalized, "Bank Account", StringComparison.OrdinalIgnoreCase)
                || string.Equals(normalized, "Bank Accounts", StringComparison.OrdinalIgnoreCase)
                || string.Equals(normalized, "Bank", StringComparison.OrdinalIgnoreCase)
                || string.Equals(normalized, "बँक खाते", StringComparison.OrdinalIgnoreCase)
                || string.Equals(normalized, "बँक", StringComparison.OrdinalIgnoreCase)
                || string.Equals(normalized, "Current Account", StringComparison.OrdinalIgnoreCase)
                || string.Equals(normalized, "Saving Bank Account", StringComparison.OrdinalIgnoreCase)
                || string.Equals(normalized, "OD Account", StringComparison.OrdinalIgnoreCase)
                || string.Equals(normalized, "CC Account", StringComparison.OrdinalIgnoreCase);
        }

        private static bool IsNonCashShortageOrPnlName(string name, string nameLower)
        {
            return name.Contains("तफावत")
                || name.Contains("खर्च")
                || name.Contains("उत्पन्न")
                || nameLower.Contains("shortage")
                || nameLower.Contains("excess")
                || nameLower.Contains("difference");
        }

        public static bool IsCashLedger(Ledger? ledger)
        {
            if (ledger == null)
                return false;

            var name = (ledger.LedgerName ?? string.Empty).Trim();
            var nameLower = name.ToLowerInvariant();
            if (IsNonCashShortageOrPnlName(name, nameLower))
                return false;

            var accType = (ledger.AccountType ?? string.Empty).Trim();
            if (string.Equals(accType, "Cash", StringComparison.OrdinalIgnoreCase)
                || string.Equals(accType, "Cash In Hand", StringComparison.OrdinalIgnoreCase)
                || string.Equals(accType, "रोख खाते", StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }

            bool hasBankWord = name.Contains("बँक")
                || nameLower.Contains("bank")
                || nameLower.Contains("dccb")
                || nameLower.Contains("od ")
                || nameLower.Contains("cc ");

            if (hasBankWord && !name.Contains("हातातील") && !name.Contains("हातावरील") && !nameLower.Contains("cash in hand"))
                return false;

            if (name.Contains("हातातील रोख")
                || name.Contains("हातावरील रोख")
                || name.Contains("हाता. रोख")
                || name.Contains("हात शिल्लक")
                || name.Contains("रोख शिल्लक")
                || name == "रोख खाते"
                || nameLower == "cash"
                || nameLower.Contains("cash in hand")
                || nameLower.Contains("petty cash")
                || ((name.Contains("रोख") || name.Contains("रोकड") || nameLower.Contains("cash")) && !hasBankWord))
            {
                return true;
            }

            if (ledger.AccountGroup != null)
            {
                var gName = $"{ledger.AccountGroup.GroupName} {ledger.AccountGroup.GroupNameEnglish}".Trim();
                var gLower = gName.ToLowerInvariant();
                bool groupHasCash = gName.Contains("रोख") || gName.Contains("रोकड") || gName.Contains("हातावरील") || gName.Contains("हातातील") || gLower.Contains("cash");
                bool groupHasBank = gName.Contains("बँक") || gLower.Contains("bank");
                if (groupHasCash && !groupHasBank)
                    return true;
            }

            return false;
        }

        private static (string CombinedGroupNames, string RootNature) BuildGroupAncestryInfo(
            int groupId,
            AccountGroup? directGroup,
            IReadOnlyDictionary<int, AccountGroup>? groupById)
        {
            if (groupById != null && groupId > 0 && groupById.Count > 0)
            {
                var parts = new List<string>();
                var visited = new HashSet<int>();
                int? currentId = groupId;
                string lastNature = string.Empty;

                while (currentId.HasValue && currentId.Value > 0 && visited.Add(currentId.Value))
                {
                    if (!groupById.TryGetValue(currentId.Value, out var grp))
                        break;
                    if (!string.IsNullOrWhiteSpace(grp.GroupName))
                        parts.Add(grp.GroupName.Trim());
                    if (!string.IsNullOrWhiteSpace(grp.GroupNameEnglish))
                        parts.Add(grp.GroupNameEnglish.Trim());
                    if (!string.IsNullOrWhiteSpace(grp.NatureOfGroup))
                        lastNature = grp.NatureOfGroup.Trim();
                    currentId = grp.ParentGroupID;
                }

                return (string.Join(" | ", parts), lastNature);
            }

            if (directGroup != null)
            {
                string combined = $"{directGroup.GroupName} {directGroup.GroupNameEnglish}".Trim();
                string nature = (directGroup.NatureOfGroup ?? string.Empty).Trim();
                return (combined, nature);
            }

            return (string.Empty, string.Empty);
        }

        public static bool IsBankLedger(Ledger? ledger)
        {
            return IsBankLedger(ledger, groupById: null, requireActive: true);
        }

        public static bool IsBankLedger(
            Ledger? ledger,
            IReadOnlyDictionary<int, AccountGroup>? groupById,
            bool requireActive = true)
        {
            if (ledger == null)
                return false;

            if (requireActive && !ledger.IsActive)
                return false;

            if (IsCashLedger(ledger))
                return false;

            if (IsBankAccountType(ledger.AccountType))
                return true;

            var accType = (ledger.AccountType ?? string.Empty).Trim();
            bool isGenericType = string.IsNullOrEmpty(accType)
                || string.Equals(accType, "GL", StringComparison.OrdinalIgnoreCase)
                || string.Equals(accType, "Assets", StringComparison.OrdinalIgnoreCase)
                || string.Equals(accType, "Asset", StringComparison.OrdinalIgnoreCase)
                || string.Equals(accType, "Liabilities", StringComparison.OrdinalIgnoreCase)
                || string.Equals(accType, "Liability", StringComparison.OrdinalIgnoreCase)
                || string.Equals(accType, "Personal Account", StringComparison.OrdinalIgnoreCase)
                || string.Equals(accType, "Real Account", StringComparison.OrdinalIgnoreCase);

            if (!isGenericType)
                return false;

            var (groupChainText, inferredRootNature) = BuildGroupAncestryInfo(ledger.GroupID, ledger.AccountGroup, groupById);
            var groupName = groupChainText;
            var groupLower = groupName.ToLowerInvariant();
            var ledgerName = $"{ledger.LedgerName} {ledger.LedgerNameEnglish}".Trim();
            var ledgerLower = ledgerName.ToLowerInvariant();

            if (string.Equals(inferredRootNature, "Income", StringComparison.OrdinalIgnoreCase)
                || string.Equals(inferredRootNature, "Expenses", StringComparison.OrdinalIgnoreCase)
                || string.Equals(inferredRootNature, "Expense", StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }

            // Exclude investment/FD/share/reserve-fund/TDS/receivable/payable/interest ledgers even if placed in a generic group
            bool isNonBankLedgerName = ledgerName.Contains("मुदत ठेव")
                || ledgerName.Contains("मुदतबंद")
                || ledgerName.Contains("गुंतवणूक")
                || ledgerLower.Contains("investment")
                || ledgerLower.Contains("fixed deposit")
                || ledgerName.Contains("शेअर्स")
                || ledgerName.Contains("भागभांडवल")
                || ledgerName.Contains("भाग भांडवल")
                || ledgerLower.Contains("shares")
                || ledgerName.Contains("राखीव निधी")
                || ledgerName.Contains("रिझर्व फंड")
                || ledgerName.Contains("रिजर्व फंड")
                || ledgerLower.Contains("reserve fund")
                || ledgerName.Contains("बॉण्ड")
                || ledgerLower.Contains("bond")
                || ledgerName.Contains("टी डी एस")
                || ledgerName.Contains("टीडीएस")
                || ledgerLower.Contains("tds")
                || ledgerName.Contains("व्याज")
                || ledgerLower.Contains("interest")
                || ledgerName.Contains("लाभांश")
                || ledgerLower.Contains("dividend");

            if (isNonBankLedgerName)
                return false;

            // Explicit Bank Overdraft / Cash Credit check (allowed even when grouped under Liability Bank Borrowings)
            bool isExplicitOdOrCc = ledgerName.Contains("कॅश क्रेडिट")
                || ledgerName.Contains("ओव्हरड्राफ्ट")
                || ledgerLower.Contains("cash credit")
                || ledgerLower.Contains("overdraft")
                || ledgerLower.Contains("bank od")
                || ledgerLower.Contains("od a/c")
                || ledgerLower.Contains("cc a/c")
                || groupName.Contains("कॅश क्रेडिट")
                || groupName.Contains("ओव्हरड्राफ्ट")
                || groupLower.Contains("cash credit")
                || groupLower.Contains("overdraft")
                || groupLower.Contains("od/cc");

            if (isExplicitOdOrCc)
                return true;

            // Exclude non-bank operational groups (loans, customer deposits, investments, income, expenses, share capital, receivables/payables, fixed assets)
            bool isNonBankGroup = groupName.Contains("कर्ज") || groupLower.Contains("loan")
                || groupName.Contains("गुंतवणूक") || groupLower.Contains("investment")
                || groupName.Contains("शेअर्स") || groupName.Contains("रिझर्व") || groupName.Contains("रिजर्व")
                || groupName.Contains("मुदत") || groupName.Contains("आवर्ती") || groupName.Contains("पिग्मी") || groupName.Contains("बचत ठेव") || groupName.Contains("ठेवी")
                || groupLower.Contains("deposit")
                || groupName.Contains("व्याज") || groupLower.Contains("interest")
                || groupName.Contains("भांडवल") || groupLower.Contains("capital") || groupLower.Contains("share")
                || groupName.Contains("उत्पन्न") || groupLower.Contains("income")
                || groupName.Contains("खर्च") || groupLower.Contains("expense")
                || groupName.Contains("डेडस्टॉक") || groupName.Contains("मालमत्ता")
                || groupName.Contains("इतर येणे") || groupName.Contains("इतर देणे")
                || groupName.Contains("तरतुदी") || groupName.Contains("तरतूद");

            if (isNonBankGroup)
                return false;

            bool isAssetsRoot = string.Equals(inferredRootNature, "Assets", StringComparison.OrdinalIgnoreCase)
                || string.Equals(inferredRootNature, "Asset", StringComparison.OrdinalIgnoreCase);

            bool groupHasBank = groupName.Contains("बँक") || groupLower.Contains("bank")
                || groupName.Contains("चालू खात") || groupName.Contains("करंट खात") || groupLower.Contains("current account")
                || (isAssetsRoot && (groupName.Contains("बचत खात") || groupLower.Contains("saving account") || groupLower.Contains("savings account")))
                || groupLower.Contains("dccb");
            bool groupHasCash = groupName.Contains("रोख") || groupName.Contains("रोकड") || groupLower.Contains("cash");

            if (groupHasBank && !groupHasCash)
                return true;

            if (groupHasBank && groupHasCash)
            {
                bool ledgerHasBank = ledgerName.Contains("बँक") || ledgerLower.Contains("bank")
                    || ledgerLower.Contains("dccb") || ledgerLower.Contains("sbi")
                    || ledgerLower.Contains("hdfc") || ledgerLower.Contains("icici")
                    || ledgerLower.Contains("axis") || ledgerLower.Contains("maharashtra")
                    || ledgerName.Contains("चालू") || ledgerName.Contains("करंट") || ledgerLower.Contains("current")
                    || ledgerLower.Contains("od") || ledgerLower.Contains("cc");
                bool ledgerHasCash = ledgerName.Contains("रोख") || ledgerName.Contains("रोकड") || ledgerName.Contains("हात") || ledgerLower.Contains("cash");
                return ledgerHasBank && !ledgerHasCash;
            }

            return false;
        }

        /// <summary>
        /// Single-Source-of-Truth (SSOT) resolver for Module 11 (Cash OB) and Module 12 (Bank OB).
        /// Integrates Branches.DefaultCashLedgerID, Cashiers.CashLedgerId, CashManagementSettings.MainVaultLedgerId,
        /// AccountGroup hierarchy (Group 31 Cash, Group 32->33/34 Current & Saving Bank Assets, OD/CC),
        /// and SansthaBorrowings (CASH_CREDIT_OD), while strictly preventing overlap with InvestmentSchemes.
        /// </summary>
        public static async Task<CashAndBankLedgerScope> ResolveCashAndBankScopeAsync(AppDbContext context)
        {
            var scope = new CashAndBankLedgerScope();

            var allGroups = await context.AccountGroups.AsNoTracking().ToListAsync();
            var groupById = allGroups.ToDictionary(g => g.GroupID, g => g);

            var allLedgers = await context.Ledgers.AsNoTracking().ToListAsync();
            var ledgerById = allLedgers.ToDictionary(l => l.LedgerID, l => l);

            // 1. Exclude Investment Asset & Interest Receivable ledgers so FD/Reserve investments placed in Group 33/34 are never double-counted in Bank OB
            var investmentExcludedIds = new HashSet<int>();
            try
            {
                var invAssetIds = await InvestmentOpeningQueryHelper.ResolveInvestmentAssetLedgerIdsAsync(context);
                var invRecIds = await InvestmentOpeningQueryHelper.ResolveInvestmentReceivableLedgerIdsAsync(context);
                foreach (var id in invAssetIds) investmentExcludedIds.Add(id);
                foreach (var id in invRecIds) investmentExcludedIds.Add(id);
            }
            catch
            {
                // Schema fallback for partial test contexts
            }

            var explicitNonCashIds = new HashSet<int>();
            var cashLedgerBranches = new Dictionary<int, HashSet<string>>();

            void RegisterCashLedgerBranch(int ledgerId, string? branchName)
            {
                if (ledgerId <= 0 || string.IsNullOrWhiteSpace(branchName)) return;
                if (!cashLedgerBranches.TryGetValue(ledgerId, out var set))
                {
                    set = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                    cashLedgerBranches[ledgerId] = set;
                }
                set.Add(branchName.Trim());
            }

            Dictionary<int, string> branchNameById = new();
            try
            {
                var branches = await context.Branches.AsNoTracking()
                    .Select(b => new { b.BranchID, b.BranchName, b.DefaultCashLedgerID })
                    .ToListAsync();
                foreach (var b in branches)
                {
                    if (!string.IsNullOrWhiteSpace(b.BranchName))
                        branchNameById[b.BranchID] = b.BranchName.Trim();

                    if (b.DefaultCashLedgerID.HasValue && b.DefaultCashLedgerID.Value > 0 &&
                        ledgerById.TryGetValue(b.DefaultCashLedgerID.Value, out var defLed))
                    {
                        string rootNat = BranchLedgerBalanceHelper.ResolveGroupRootNature(defLed.GroupID, allGroups);
                        if (!IsBankAccountType(defLed.AccountType)
                            && !string.Equals(rootNat, "Income", StringComparison.OrdinalIgnoreCase)
                            && !string.Equals(rootNat, "Expenses", StringComparison.OrdinalIgnoreCase))
                        {
                            scope.CashLedgerIds.Add(defLed.LedgerID);
                            RegisterCashLedgerBranch(defLed.LedgerID, b.BranchName);
                        }
                    }
                }
            }
            catch
            {
                // Tolerate legacy schemas missing DefaultCashLedgerID
                try
                {
                    var basicBranches = await context.Branches.AsNoTracking()
                        .Select(b => new { b.BranchID, b.BranchName })
                        .ToListAsync();
                    foreach (var b in basicBranches)
                    {
                        if (!string.IsNullOrWhiteSpace(b.BranchName))
                            branchNameById[b.BranchID] = b.BranchName.Trim();
                    }
                }
                catch { }
            }

            try
            {
                var cashSettings = await context.CashManagementSettings.AsNoTracking()
                    .Select(s => new { s.BranchId, s.MainVaultLedgerId, s.CashShortageLedgerId, s.CashExcessLedgerId })
                    .ToListAsync();
                foreach (var s in cashSettings)
                {
                    if (s.CashShortageLedgerId.HasValue && s.CashShortageLedgerId.Value > 0)
                        explicitNonCashIds.Add(s.CashShortageLedgerId.Value);
                    if (s.CashExcessLedgerId.HasValue && s.CashExcessLedgerId.Value > 0)
                        explicitNonCashIds.Add(s.CashExcessLedgerId.Value);

                    if (s.MainVaultLedgerId.HasValue && s.MainVaultLedgerId.Value > 0 &&
                        ledgerById.TryGetValue(s.MainVaultLedgerId.Value, out var vaultLed) &&
                        !IsBankAccountType(vaultLed.AccountType))
                    {
                        scope.CashLedgerIds.Add(vaultLed.LedgerID);
                        if (s.BranchId.HasValue && branchNameById.TryGetValue(s.BranchId.Value, out var bName))
                            RegisterCashLedgerBranch(vaultLed.LedgerID, bName);
                    }
                }
            }
            catch { }

            try
            {
                var cashiers = await context.Cashiers.AsNoTracking()
                    .Select(c => new { c.BranchId, c.CashLedgerId })
                    .ToListAsync();
                foreach (var c in cashiers)
                {
                    if (c.CashLedgerId.HasValue && c.CashLedgerId.Value > 0 &&
                        ledgerById.TryGetValue(c.CashLedgerId.Value, out var counterLed) &&
                        !IsBankAccountType(counterLed.AccountType))
                    {
                        scope.CashLedgerIds.Add(counterLed.LedgerID);
                        if (c.BranchId.HasValue && branchNameById.TryGetValue(c.BranchId.Value, out var bName))
                            RegisterCashLedgerBranch(counterLed.LedgerID, bName);
                    }
                }
            }
            catch { }

            foreach (var id in explicitNonCashIds)
                scope.CashLedgerIds.Remove(id);

            var explicitBankOdIds = new HashSet<int>();
            try
            {
                var ccOdBorrowings = await context.SansthaBorrowings.AsNoTracking()
                    .Where(sb => sb.BorrowingType == "CASH_CREDIT_OD" && sb.Status != "Cancelled")
                    .Select(sb => new { sb.BorrowingLiabilityLedgerID, sb.BankLedgerID })
                    .ToListAsync();
                foreach (var sb in ccOdBorrowings)
                {
                    if (sb.BorrowingLiabilityLedgerID > 0)
                        explicitBankOdIds.Add(sb.BorrowingLiabilityLedgerID);
                    if (sb.BankLedgerID.HasValue && sb.BankLedgerID.Value > 0)
                        explicitBankOdIds.Add(sb.BankLedgerID.Value);
                }
            }
            catch { }

            foreach (var l in allLedgers)
            {
                string rootNat = BranchLedgerBalanceHelper.ResolveGroupRootNature(l.GroupID, allGroups);
                bool isIncomeOrExpense = string.Equals(rootNat, "Income", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(rootNat, "Expenses", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(rootNat, "Expense", StringComparison.OrdinalIgnoreCase);
                if (isIncomeOrExpense)
                    continue;

                var (groupChainText, _) = BuildGroupAncestryInfo(l.GroupID, null, groupById);
                string gLower = groupChainText.ToLowerInvariant();
                string lName = (l.LedgerName ?? string.Empty).Trim();
                string lLower = lName.ToLowerInvariant();

                // Step A: Cash classification
                if (!explicitNonCashIds.Contains(l.LedgerID) && !IsBankAccountType(l.AccountType))
                {
                    bool groupPureCash = (groupChainText.Contains("रोख") || groupChainText.Contains("रोकड") || groupChainText.Contains("हातावरील") || groupChainText.Contains("हातातील") || gLower.Contains("cash"))
                        && !groupChainText.Contains("बँक")
                        && !gLower.Contains("bank")
                        && string.Equals(rootNat, "Assets", StringComparison.OrdinalIgnoreCase);

                    if ((groupPureCash && !IsNonCashShortageOrPnlName(lName, lLower)) || IsCashLedger(l))
                    {
                        scope.CashLedgerIds.Add(l.LedgerID);
                    }
                }

                if (scope.CashLedgerIds.Contains(l.LedgerID))
                    continue;

                // Step B: Bank & OD/CC classification (strictly excluding Investment module ledgers)
                if (investmentExcludedIds.Contains(l.LedgerID))
                    continue;

                if (explicitBankOdIds.Contains(l.LedgerID) || IsBankLedger(l, groupById, requireActive: false))
                {
                    scope.BankLedgerIds.Add(l.LedgerID);
                }
            }

            foreach (var kvp in cashLedgerBranches)
            {
                if (kvp.Value.Count == 1 && scope.CashLedgerIds.Contains(kvp.Key))
                {
                    scope.DedicatedCashLedgerBranchNames[kvp.Key] = kvp.Value.First();
                }
            }

            return scope;
        }

        public static bool IsBankPaymentMode(string? paymentMode)
        {
            if (string.IsNullOrWhiteSpace(paymentMode))
                return false;

            var normalized = paymentMode.Trim();
            return string.Equals(normalized, "Bank", StringComparison.OrdinalIgnoreCase)
                || string.Equals(normalized, "Bank Account", StringComparison.OrdinalIgnoreCase)
                || string.Equals(normalized, "BankTransfer", StringComparison.OrdinalIgnoreCase)
                || string.Equals(normalized, "Bank Transfer", StringComparison.OrdinalIgnoreCase)
                || string.Equals(normalized, "BANK_TRANSFER", StringComparison.OrdinalIgnoreCase)
                || string.Equals(normalized, "Cheque", StringComparison.OrdinalIgnoreCase)
                || string.Equals(normalized, "Online", StringComparison.OrdinalIgnoreCase)
                || string.Equals(normalized, "UPI", StringComparison.OrdinalIgnoreCase)
                || string.Equals(normalized, "NEFT", StringComparison.OrdinalIgnoreCase)
                || string.Equals(normalized, "RTGS", StringComparison.OrdinalIgnoreCase)
                || string.Equals(normalized, "IMPS", StringComparison.OrdinalIgnoreCase)
                || string.Equals(normalized, "DD", StringComparison.OrdinalIgnoreCase)
                || string.Equals(normalized, "Demand Draft", StringComparison.OrdinalIgnoreCase)
                || string.Equals(normalized, "DEMAND_DRAFT", StringComparison.OrdinalIgnoreCase)
                || string.Equals(normalized, "Card", StringComparison.OrdinalIgnoreCase);
        }

        public static async Task<(bool IsValid, int LedgerId, Ledger? Ledger, string? ErrorMessage)> ValidateBankLedgerAsync(
            AppDbContext context,
            int? bankLedgerId)
        {
            if (!bankLedgerId.HasValue || bankLedgerId.Value <= 0)
            {
                return (false, 0, null, "बँक / चेक / ऑनलाईन व्यवहारासाठी बँक जी.एल. खाते (Bank GL Account) निवडणे बंधनकारक आहे.");
            }

            var ledger = await context.Ledgers
                .Include(l => l.AccountGroup)
                .FirstOrDefaultAsync(l => l.LedgerID == bankLedgerId.Value);

            if (ledger == null)
            {
                return (false, 0, null, $"निवडलेले बँक जी.एल. खाते (ID: {bankLedgerId.Value}) सापडले नाही.");
            }

            if (!ledger.IsActive)
            {
                return (false, 0, ledger, $"निवडलेले बँक जी.एल. खाते '{ledger.LedgerName}' निष्क्रिय (Inactive) आहे.");
            }

            if (!IsBankLedger(ledger))
            {
                return (false, 0, ledger, $"निवडलेले खाते '{ledger.LedgerName}' हे वैध बँक जी.एल. खाते (Bank Account) नाही. कृपया लेजर मास्टरमधील बँक खाते निवडा.");
            }

            return (true, ledger.LedgerID, ledger, null);
        }
    }
}
