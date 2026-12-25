using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;

namespace Bhisi.Api.Helpers
{
    public class LegalLedgerSideResolutionDto
    {
        public string Status { get; set; } = "NotFound"; // AlreadyMapped, ExistingMatched, WillCreateNew, NotFound
        public string BlueprintKey { get; set; } = string.Empty;
        public int LedgerId { get; set; }
        public string LedgerName { get; set; } = string.Empty;
        public string? LedgerNameEnglish { get; set; }
        public int GroupId { get; set; }
        public string GroupName { get; set; } = string.Empty;
        public string NatureOfGroup { get; set; } = string.Empty;
        public bool IsCashLedger { get; set; }
    }

    public class LegalMappingAutoSetupRowDto
    {
        public string TransactionType { get; set; } = string.Empty;
        public string Label { get; set; } = string.Empty;
        public string MappingStatus { get; set; } = "NeedsCreate"; // AlreadyMapped, ReadyExisting, NeedsCreate
        public int? ExistingMappingId { get; set; }
        public bool IsInheritedGlobal { get; set; }
        public LegalLedgerSideResolutionDto Debit { get; set; } = new();
        public LegalLedgerSideResolutionDto Credit { get; set; } = new();
    }

    public class LegalNewLedgerSummaryDto
    {
        public string BlueprintKey { get; set; } = string.Empty;
        public string LedgerName { get; set; } = string.Empty;
        public string? LedgerNameEnglish { get; set; }
        public string GroupName { get; set; } = string.Empty;
        public string NatureOfGroup { get; set; } = string.Empty;
        public string OpeningBalanceType { get; set; } = "Dr";
    }

    public class LegalMappingAutoSetupPreviewDto
    {
        public int? BranchId { get; set; }
        public int AlreadyMappedCount { get; set; }
        public int ExistingMatchedCount { get; set; }
        public int NewLedgersToCreateCount { get; set; }
        public List<LegalNewLedgerSummaryDto> NewLedgersSummary { get; set; } = new();
        public List<LegalMappingAutoSetupRowDto> Rows { get; set; } = new();
    }

    public class LegalMappingAutoSetupApplyRequest
    {
        public int? BranchId { get; set; }
        public bool CreateMissingLedgers { get; set; } = true;
        public List<string>? TransactionTypes { get; set; }
    }

    public class LegalMappingAutoSetupApplyResultDto
    {
        public string Message { get; set; } = string.Empty;
        public int CreatedLedgersCount { get; set; }
        public int MappedCount { get; set; }
        public int SkippedCount { get; set; }
        public List<string> CreatedLedgers { get; set; } = new();
        public List<string> UpdatedMappings { get; set; } = new();
    }

    public static class LegalRecoveryLedgerAutoSetupHelper
    {
        private sealed class LedgerBlueprint
        {
            public string Key { get; init; } = string.Empty;
            public bool IsCash { get; init; }
            public string NatureOfGroup { get; init; } = "Assets";
            public string[] PreferredGroupNames { get; init; } = Array.Empty<string>();
            public string DefaultGroupName { get; init; } = "इतर येणे";
            public string DefaultLedgerName { get; init; } = string.Empty;
            public string DefaultLedgerNameEnglish { get; init; } = string.Empty;
            public string OpeningBalanceType { get; init; } = "Dr";
            public string AccountType { get; init; } = "General";
            public string[] MatchKeywords { get; init; } = Array.Empty<string>();
        }

        private sealed class TransactionBlueprint
        {
            public string TransactionType { get; init; } = string.Empty;
            public string Label { get; init; } = string.Empty;
            public LedgerBlueprint Debit { get; init; } = new();
            public LedgerBlueprint Credit { get; init; } = new();
        }

        private static readonly LedgerBlueprint CashBlueprint = new()
        {
            Key = "BRANCH_CASH",
            IsCash = true,
            NatureOfGroup = "Assets",
            PreferredGroupNames = new[] { "रोख शिल्लक", "रोख व बँक शिल्लक", "Cash in Hand" },
            DefaultGroupName = "रोख शिल्लक",
            DefaultLedgerName = "हातावरील रोख शिल्लक",
            DefaultLedgerNameEnglish = "Cash in Hand",
            OpeningBalanceType = "Dr",
            AccountType = "Cash",
            MatchKeywords = new[] { "हातावरील रोख", "रोख शिल्लक", "cash in hand", "cash balance" }
        };

        private static readonly TransactionBlueprint[] Blueprints = new[]
        {
            new TransactionBlueprint
            {
                TransactionType = "NOTICE_FEE",
                Label = "१. नोटीस टपाल व प्रशासकीय फी (Notice Fee)",
                Debit = new LedgerBlueprint
                {
                    Key = "LEGAL_EXP_RECEIVABLE",
                    NatureOfGroup = "Assets",
                    PreferredGroupNames = new[] { "इतर येणे", "येणे", "Other Receivables", "Current Assets" },
                    DefaultGroupName = "इतर येणे",
                    DefaultLedgerName = "येणे कायदेशीर खर्च खाते",
                    DefaultLedgerNameEnglish = "Legal Expenses Receivable",
                    OpeningBalanceType = "Dr",
                    AccountType = "Receivable",
                    MatchKeywords = new[] { "येणे कायदेशीर", "कायदेशीर खर्च येणे", "legal expense receivable", "legal receivable", "कायदेशीर येणे", "नोटीस खर्च येणे", "overdue legal" }
                },
                Credit = new LedgerBlueprint
                {
                    Key = "NOTICE_FEE_INCOME",
                    NatureOfGroup = "Income",
                    PreferredGroupNames = new[] { "इतर उत्पन्न", "उत्पन्न", "Other Income", "Indirect Income" },
                    DefaultGroupName = "इतर उत्पन्न",
                    DefaultLedgerName = "नोटीस फी उत्पन्न खाते",
                    DefaultLedgerNameEnglish = "Notice Fee Income",
                    OpeningBalanceType = "Cr",
                    AccountType = "Income",
                    MatchKeywords = new[] { "नोटीस फी", "नोटिस फी", "notice fee", "नोटीस उत्पन्न", "टपाल उत्पन्न" }
                }
            },
            new TransactionBlueprint
            {
                TransactionType = "COURT_FEE",
                Label = "२. कलम १०१/९१ कोर्ट फी व शासकीय चलन (Court Fee)",
                Debit = new LedgerBlueprint
                {
                    Key = "COURT_FEE_RECEIVABLE",
                    NatureOfGroup = "Assets",
                    PreferredGroupNames = new[] { "इतर येणे", "येणे", "Other Receivables" },
                    DefaultGroupName = "इतर येणे",
                    DefaultLedgerName = "कोर्ट फी येणे खाते",
                    DefaultLedgerNameEnglish = "Court Fee Receivable",
                    OpeningBalanceType = "Dr",
                    AccountType = "Receivable",
                    MatchKeywords = new[] { "कोर्ट फी येणे", "कोर्ट फी", "court fee", "शासकीय चलन", "दावा फी", "कलम १०१ खर्च" }
                },
                Credit = CashBlueprint
            },
            new TransactionBlueprint
            {
                TransactionType = "ADVOCATE_FEE",
                Label = "३. वकिली फी व कायदेशीर सल्ला (Advocate Fees)",
                Debit = new LedgerBlueprint
                {
                    Key = "ADVOCATE_FEE_RECEIVABLE",
                    NatureOfGroup = "Assets",
                    PreferredGroupNames = new[] { "इतर येणे", "येणे", "Other Receivables" },
                    DefaultGroupName = "इतर येणे",
                    DefaultLedgerName = "वकिली फी येणे खाते",
                    DefaultLedgerNameEnglish = "Advocate Fee Receivable",
                    OpeningBalanceType = "Dr",
                    AccountType = "Receivable",
                    MatchKeywords = new[] { "वकिली फी", "वकील फी", "advocate fee", "lawyer fee", "कायदेशीर सल्ला" }
                },
                Credit = CashBlueprint
            },
            new TransactionBlueprint
            {
                TransactionType = "NEWSPAPER_AD",
                Label = "४. वर्तमानपत्र लिलाव जाहीरनामा खर्च (Newspaper Ad)",
                Debit = new LedgerBlueprint
                {
                    Key = "NEWSPAPER_AD_RECEIVABLE",
                    NatureOfGroup = "Assets",
                    PreferredGroupNames = new[] { "इतर येणे", "येणे", "Other Receivables" },
                    DefaultGroupName = "इतर येणे",
                    DefaultLedgerName = "लिलाव जाहिरात खर्च येणे खाते",
                    DefaultLedgerNameEnglish = "Auction Advertisement Expense Receivable",
                    OpeningBalanceType = "Dr",
                    AccountType = "Receivable",
                    MatchKeywords = new[] { "जाहिरात खर्च येणे", "लिलाव जाहिरात", "जाहीरनामा", "newspaper", "advertisement" }
                },
                Credit = CashBlueprint
            },
            new TransactionBlueprint
            {
                TransactionType = "SRO_COMMISSION",
                Label = "५. विशेष वसुली अधिकारी फी (SRO Commission)",
                Debit = new LedgerBlueprint
                {
                    Key = "SRO_EXPENSE_RECEIVABLE",
                    NatureOfGroup = "Assets",
                    PreferredGroupNames = new[] { "इतर येणे", "येणे", "Other Receivables" },
                    DefaultGroupName = "इतर येणे",
                    DefaultLedgerName = "विशेष वसुली अधिकारी (SRO) खर्च येणे खाते",
                    DefaultLedgerNameEnglish = "SRO Recovery Commission Receivable",
                    OpeningBalanceType = "Dr",
                    AccountType = "Receivable",
                    MatchKeywords = new[] { "sro", "विशेष वसुली अधिकारी", "sale officer", "वसुली अधिकारी", "जप्ती कमिशन" }
                },
                Credit = CashBlueprint
            },
            new TransactionBlueprint
            {
                TransactionType = "AUCTION_SUSPENSE",
                Label = "६. लिलाव अनामत सस्पेन्स खाते (Auction EMD / Suspense)",
                Debit = CashBlueprint,
                Credit = new LedgerBlueprint
                {
                    Key = "AUCTION_SUSPENSE_LIABILITY",
                    NatureOfGroup = "Liabilities",
                    PreferredGroupNames = new[] { "इतर देणे", "अनामत", "देणे", "Other Liabilities", "Current Liabilities" },
                    DefaultGroupName = "इतर देणे",
                    DefaultLedgerName = "लिलाव अनामत सस्पेन्स खाते",
                    DefaultLedgerNameEnglish = "Auction EMD & Suspense Account",
                    OpeningBalanceType = "Cr",
                    AccountType = "Payable",
                    MatchKeywords = new[] { "लिलाव अनामत", "लिलाव सस्पेन्स", "auction suspense", "auction emd", "लिलाव विक्री सस्पेन्स" }
                }
            },
            new TransactionBlueprint
            {
                TransactionType = "PENAL_INTEREST",
                Label = "७. दंडव्याज आकारणी (Penal Interest Income)",
                Debit = new LedgerBlueprint
                {
                    Key = "PENAL_INT_RECEIVABLE",
                    NatureOfGroup = "Assets",
                    PreferredGroupNames = new[] { "इतर येणे", "येणे", "Other Receivables" },
                    DefaultGroupName = "इतर येणे",
                    DefaultLedgerName = "येणे दंडव्याज खाते",
                    DefaultLedgerNameEnglish = "Penal Interest Receivable",
                    OpeningBalanceType = "Dr",
                    AccountType = "Receivable",
                    MatchKeywords = new[] { "येणे दंडव्याज", "दंडव्याज येणे", "penal interest receivable", "थकीत दंडव्याज येणे" }
                },
                Credit = new LedgerBlueprint
                {
                    Key = "PENAL_INT_INCOME",
                    NatureOfGroup = "Income",
                    PreferredGroupNames = new[] { "मिळालेले व्याज", "इतर उत्पन्न", "Interest Income", "Income" },
                    DefaultGroupName = "मिळालेले व्याज",
                    DefaultLedgerName = "दंडव्याज उत्पन्न खाते",
                    DefaultLedgerNameEnglish = "Penal Interest Income",
                    OpeningBalanceType = "Cr",
                    AccountType = "Income",
                    MatchKeywords = new[] { "दंडव्याज", "दंड व्याज", "penal interest", "overdue interest income", "थकीत व्याज उत्पन्न" }
                }
            },
            new TransactionBlueprint
            {
                TransactionType = "OTHER_LEGAL",
                Label = "८. इतर कायदेशीर / स्टॅम्प व प्रवास खर्च (Other Legal Expense)",
                Debit = new LedgerBlueprint
                {
                    Key = "OTHER_LEGAL_RECEIVABLE",
                    NatureOfGroup = "Assets",
                    PreferredGroupNames = new[] { "इतर येणे", "येणे", "Other Receivables" },
                    DefaultGroupName = "इतर येणे",
                    DefaultLedgerName = "इतर कायदेशीर खर्च येणे खाते",
                    DefaultLedgerNameEnglish = "Other Legal Expenses Receivable",
                    OpeningBalanceType = "Dr",
                    AccountType = "Receivable",
                    MatchKeywords = new[] { "इतर कायदेशीर खर्च येणे", "इतर कायदेशीर", "other legal", "पंचनामा खर्च", "स्टॅम्प व प्रवास" }
                },
                Credit = CashBlueprint
            },
            new TransactionBlueprint
            {
                TransactionType = "RECOVERY_EXPENSE",
                Label = "९. थकबाकी वसूली खर्च - कर्जात नावे (Recovery Expense)",
                Debit = new LedgerBlueprint
                {
                    Key = "RECOVERY_EXP_RECEIVABLE",
                    NatureOfGroup = "Assets",
                    PreferredGroupNames = new[] { "इतर येणे", "येणे", "Other Receivables" },
                    DefaultGroupName = "इतर येणे",
                    DefaultLedgerName = "येणे वसूली खर्च खाते",
                    DefaultLedgerNameEnglish = "Recovery Expenses Receivable",
                    OpeningBalanceType = "Dr",
                    AccountType = "Receivable",
                    MatchKeywords = new[] { "येणे वसूली खर्च", "येणे वसुली खर्च", "वसूली खर्च येणे", "वसुली खर्च येणे", "recovery expense receivable" }
                },
                Credit = new LedgerBlueprint
                {
                    Key = "RECOVERY_EXP_INCOME",
                    NatureOfGroup = "Income",
                    PreferredGroupNames = new[] { "इतर उत्पन्न", "उत्पन्न", "Other Income" },
                    DefaultGroupName = "इतर उत्पन्न",
                    DefaultLedgerName = "वसूली खर्च उत्पन्न खाते",
                    DefaultLedgerNameEnglish = "Recovery Expense Income",
                    OpeningBalanceType = "Cr",
                    AccountType = "Income",
                    MatchKeywords = new[] { "वसूली खर्च उत्पन्न", "वसुली खर्च उत्पन्न", "वसूली उत्पन्न", "वसुली उत्पन्न", "recovery fee", "recovery income", "वसूली फी", "वसुली फी" }
                }
            },
            new TransactionBlueprint
            {
                TransactionType = "POSTAGE_EXPENSE",
                Label = "१०. थकबाकी पोसटेज / टपाल खर्च - कर्जात नावे (Postage Expense)",
                Debit = new LedgerBlueprint
                {
                    Key = "POSTAGE_EXP_RECEIVABLE",
                    NatureOfGroup = "Assets",
                    PreferredGroupNames = new[] { "इतर येणे", "येणे", "Other Receivables" },
                    DefaultGroupName = "इतर येणे",
                    DefaultLedgerName = "येणे पोसटेज / टपाल खर्च खाते",
                    DefaultLedgerNameEnglish = "Postage Expenses Receivable",
                    OpeningBalanceType = "Dr",
                    AccountType = "Receivable",
                    MatchKeywords = new[] { "येणे पोसटेज", "येणे पोस्टेज", "येणे टपाल", "postage receivable" }
                },
                Credit = new LedgerBlueprint
                {
                    Key = "POSTAGE_EXP_INCOME",
                    NatureOfGroup = "Income",
                    PreferredGroupNames = new[] { "इतर उत्पन्न", "उत्पन्न", "Other Income" },
                    DefaultGroupName = "इतर उत्पन्न",
                    DefaultLedgerName = "पोसटेज / टपाल खर्च उत्पन्न खाते",
                    DefaultLedgerNameEnglish = "Postage Expense Income",
                    OpeningBalanceType = "Cr",
                    AccountType = "Income",
                    MatchKeywords = new[] { "पोसटेज", "पोस्टेज", "टपाल फी", "टपाल उत्पन्न", "postage income", "postage fee", "postage" }
                }
            },
            new TransactionBlueprint
            {
                TransactionType = "BORROWER_SURPLUS_PAYABLE",
                Label = "११. नियम १०७ लिलाव अतिरिक्त रक्कम देय (Borrower Surplus Payable)",
                Debit = CashBlueprint,
                Credit = new LedgerBlueprint
                {
                    Key = "BORROWER_SURPLUS_LIABILITY",
                    NatureOfGroup = "Liabilities",
                    PreferredGroupNames = new[] { "इतर देणे", "देणे", "Other Liabilities", "Current Liabilities" },
                    DefaultGroupName = "इतर देणे",
                    DefaultLedgerName = "कर्जदार अतिरिक्त लिलाव देय खाते",
                    DefaultLedgerNameEnglish = "Borrower Auction Surplus Payable",
                    OpeningBalanceType = "Cr",
                    AccountType = "Payable",
                    MatchKeywords = new[] { "अतिरिक्त लिलाव देय", "कर्जदार अतिरिक्त", "borrower surplus", "auction surplus payable" }
                }
            }
        };

        private static bool MatchesNature(string? actualNature, string expectedNature)
        {
            if (string.IsNullOrWhiteSpace(actualNature)) return false;
            string norm = actualNature.Trim();
            if (string.Equals(expectedNature, "Income", StringComparison.OrdinalIgnoreCase))
            {
                return norm.Contains("Income", StringComparison.OrdinalIgnoreCase) ||
                       norm.Contains("Revenue", StringComparison.OrdinalIgnoreCase) ||
                       norm.Contains("उत्पन्न");
            }
            if (string.Equals(expectedNature, "Expenses", StringComparison.OrdinalIgnoreCase))
            {
                return norm.Contains("Expense", StringComparison.OrdinalIgnoreCase) ||
                       norm.Contains("खर्च");
            }
            if (string.Equals(expectedNature, "Assets", StringComparison.OrdinalIgnoreCase))
            {
                return norm.Contains("Asset", StringComparison.OrdinalIgnoreCase) ||
                       norm.Contains("मालमत्ता");
            }
            if (string.Equals(expectedNature, "Liabilities", StringComparison.OrdinalIgnoreCase))
            {
                return norm.Contains("Liabilit", StringComparison.OrdinalIgnoreCase) ||
                       norm.Contains("देणे") ||
                       norm.Contains("दायित्व");
            }
            return string.Equals(norm, expectedNature, StringComparison.OrdinalIgnoreCase);
        }

        private static AccountGroup? ResolveTargetGroup(List<AccountGroup> groups, LedgerBlueprint bp)
        {
            var natureGroups = groups.Where(g => g.IsActive && MatchesNature(g.NatureOfGroup, bp.NatureOfGroup)).ToList();
            if (!natureGroups.Any())
            {
                natureGroups = groups.Where(g => MatchesNature(g.NatureOfGroup, bp.NatureOfGroup)).ToList();
            }

            foreach (var pref in bp.PreferredGroupNames)
            {
                var exact = natureGroups.FirstOrDefault(g =>
                    string.Equals((g.GroupName ?? string.Empty).Trim(), pref, StringComparison.OrdinalIgnoreCase) ||
                    string.Equals((g.GroupNameEnglish ?? string.Empty).Trim(), pref, StringComparison.OrdinalIgnoreCase));
                if (exact != null) return exact;
            }

            foreach (var pref in bp.PreferredGroupNames)
            {
                var partial = natureGroups.FirstOrDefault(g =>
                    (g.GroupName != null && g.GroupName.Contains(pref, StringComparison.OrdinalIgnoreCase)) ||
                    (g.GroupNameEnglish != null && g.GroupNameEnglish.Contains(pref, StringComparison.OrdinalIgnoreCase)));
                if (partial != null) return partial;
            }

            var otherMatch = natureGroups.FirstOrDefault(g =>
                (g.GroupName != null && g.GroupName.Contains("इतर")) ||
                (g.GroupNameEnglish != null && g.GroupNameEnglish.Contains("Other", StringComparison.OrdinalIgnoreCase)));
            return otherMatch ?? natureGroups.FirstOrDefault();
        }

        private static Ledger? MatchExistingLedger(
            List<Ledger> ledgers,
            HashSet<int> blockedControlIds,
            LedgerBlueprint bp)
        {
            var candidates = ledgers
                .Where(l => l.IsActive &&
                            !blockedControlIds.Contains(l.LedgerID) &&
                            l.AccountGroup != null &&
                            MatchesNature(l.AccountGroup.NatureOfGroup, bp.NatureOfGroup))
                .ToList();

            // 1. Exact name match (Marathi or English)
            var exact = candidates.FirstOrDefault(l =>
                string.Equals((l.LedgerName ?? string.Empty).Trim(), bp.DefaultLedgerName, StringComparison.OrdinalIgnoreCase) ||
                (!string.IsNullOrWhiteSpace(l.LedgerNameEnglish) &&
                 string.Equals(l.LedgerNameEnglish.Trim(), bp.DefaultLedgerNameEnglish, StringComparison.OrdinalIgnoreCase)));
            if (exact != null) return exact;

            // 2. For Assets receivables, exclude cash/bank/loan/investment groups to prevent wrong match
            var filtered = bp.NatureOfGroup == "Assets" && !bp.IsCash
                ? candidates.Where(l =>
                {
                    string gName = (l.AccountGroup?.GroupName ?? string.Empty) + " " + (l.AccountGroup?.GroupNameEnglish ?? string.Empty);
                    bool isExcludedGroup = gName.Contains("रोख") || gName.Contains("बँक") || gName.Contains("बैंक") ||
                                           gName.Contains("कर्ज") || gName.Contains("गुंतवणूक") ||
                                           gName.Contains("Cash", StringComparison.OrdinalIgnoreCase) ||
                                           gName.Contains("Bank", StringComparison.OrdinalIgnoreCase) ||
                                           gName.Contains("Loan", StringComparison.OrdinalIgnoreCase) ||
                                           gName.Contains("Investment", StringComparison.OrdinalIgnoreCase);
                    return !isExcludedGroup;
                }).ToList()
                : candidates;

            if (!filtered.Any()) filtered = candidates;

            // 3. Keyword match
            foreach (var kw in bp.MatchKeywords)
            {
                var matched = filtered.FirstOrDefault(l =>
                    (l.LedgerName != null && l.LedgerName.Contains(kw, StringComparison.OrdinalIgnoreCase)) ||
                    (l.LedgerNameEnglish != null && l.LedgerNameEnglish.Contains(kw, StringComparison.OrdinalIgnoreCase)));
                if (matched != null) return matched;
            }

            return null;
        }

        private static async Task<Ledger?> ResolveCashLedgerAsync(
            AppDbContext context,
            List<Ledger> ledgers,
            int? targetBranchId)
        {
            int effectiveBranchId = targetBranchId.HasValue && targetBranchId.Value > 0 ? targetBranchId.Value : 1;
            int cashLedgerId = 0;
            try
            {
                cashLedgerId = await CashLedgerHelper.GetCashLedgerIdAsync(context, effectiveBranchId, "LEGAL");
            }
            catch
            {
                cashLedgerId = 0;
            }

            if (cashLedgerId > 0)
            {
                var found = ledgers.FirstOrDefault(l => l.LedgerID == cashLedgerId);
                if (found != null) return found;
            }

            // Fallback: find any active cash ledger
            return ledgers.FirstOrDefault(l =>
                l.IsActive &&
                l.AccountGroup != null &&
                MatchesNature(l.AccountGroup.NatureOfGroup, "Assets") &&
                (((l.AccountGroup.GroupName ?? string.Empty).Contains("रोख")) ||
                 ((l.LedgerName ?? string.Empty).Contains("हातावरील रोख")) ||
                 ((l.LedgerName ?? string.Empty).Contains("Cash in Hand", StringComparison.OrdinalIgnoreCase))));
        }

        private static LegalLedgerSideResolutionDto ResolveSideForPreview(
            LedgerBlueprint bp,
            Ledger? branchCashLedger,
            List<Ledger> ledgers,
            List<AccountGroup> groups,
            HashSet<int> blockedControlIds)
        {
            if (bp.IsCash)
            {
                if (branchCashLedger != null)
                {
                    return new LegalLedgerSideResolutionDto
                    {
                        Status = "ExistingMatched",
                        BlueprintKey = bp.Key,
                        LedgerId = branchCashLedger.LedgerID,
                        LedgerName = branchCashLedger.LedgerName,
                        LedgerNameEnglish = branchCashLedger.LedgerNameEnglish,
                        GroupId = branchCashLedger.GroupID,
                        GroupName = branchCashLedger.AccountGroup?.GroupName ?? "रोख शिल्लक",
                        NatureOfGroup = branchCashLedger.AccountGroup?.NatureOfGroup ?? "Assets",
                        IsCashLedger = true
                    };
                }

                var cashGrp = ResolveTargetGroup(groups, bp);
                return new LegalLedgerSideResolutionDto
                {
                    Status = "WillCreateNew",
                    BlueprintKey = bp.Key,
                    LedgerId = 0,
                    LedgerName = bp.DefaultLedgerName,
                    LedgerNameEnglish = bp.DefaultLedgerNameEnglish,
                    GroupId = cashGrp?.GroupID ?? 0,
                    GroupName = cashGrp?.GroupName ?? bp.DefaultGroupName,
                    NatureOfGroup = bp.NatureOfGroup,
                    IsCashLedger = true
                };
            }

            var existing = MatchExistingLedger(ledgers, blockedControlIds, bp);
            if (existing != null)
            {
                return new LegalLedgerSideResolutionDto
                {
                    Status = "ExistingMatched",
                    BlueprintKey = bp.Key,
                    LedgerId = existing.LedgerID,
                    LedgerName = existing.LedgerName,
                    LedgerNameEnglish = existing.LedgerNameEnglish,
                    GroupId = existing.GroupID,
                    GroupName = existing.AccountGroup?.GroupName ?? string.Empty,
                    NatureOfGroup = existing.AccountGroup?.NatureOfGroup ?? bp.NatureOfGroup,
                    IsCashLedger = false
                };
            }

            var grp = ResolveTargetGroup(groups, bp);
            return new LegalLedgerSideResolutionDto
            {
                Status = "WillCreateNew",
                BlueprintKey = bp.Key,
                LedgerId = 0,
                LedgerName = bp.DefaultLedgerName,
                LedgerNameEnglish = bp.DefaultLedgerNameEnglish,
                GroupId = grp?.GroupID ?? 0,
                GroupName = grp?.GroupName ?? bp.DefaultGroupName,
                NatureOfGroup = bp.NatureOfGroup,
                IsCashLedger = false
            };
        }

        public static async Task<LegalMappingAutoSetupPreviewDto> BuildPreviewAsync(
            AppDbContext context,
            int? targetBranchId)
        {
            int? normalizedBranchId = targetBranchId.HasValue && targetBranchId.Value > 0 ? targetBranchId.Value : (int?)null;

            var groups = await context.AccountGroups.AsNoTracking().ToListAsync();
            var ledgers = await context.Ledgers.AsNoTracking().Include(l => l.AccountGroup).ToListAsync();
            var ledgerById = ledgers.ToDictionary(l => l.LedgerID);
            var blockedControlIds = await VoucherLoanChargeHelper.GetPersonalOrControlLedgerIdsAsync(context);
            var branchCashLedger = await ResolveCashLedgerAsync(context, ledgers, normalizedBranchId);

            var existingMappings = await context.LegalRecoveryLedgerMappings
                .AsNoTracking()
                .Where(m => m.BranchId == normalizedBranchId || m.BranchId == null || m.BranchId == 0)
                .ToListAsync();

            var preview = new LegalMappingAutoSetupPreviewDto
            {
                BranchId = normalizedBranchId
            };
            var newLedgersByKey = new Dictionary<string, LegalNewLedgerSummaryDto>(StringComparer.OrdinalIgnoreCase);

            foreach (var bp in Blueprints)
            {
                var exactMap = existingMappings.FirstOrDefault(m =>
                    string.Equals(m.TransactionType, bp.TransactionType, StringComparison.OrdinalIgnoreCase) &&
                    (normalizedBranchId.HasValue
                        ? m.BranchId == normalizedBranchId.Value
                        : (!m.BranchId.HasValue || m.BranchId.Value <= 0)));

                var globalFallback = normalizedBranchId.HasValue
                    ? existingMappings.FirstOrDefault(m =>
                        string.Equals(m.TransactionType, bp.TransactionType, StringComparison.OrdinalIgnoreCase) &&
                        (!m.BranchId.HasValue || m.BranchId.Value <= 0))
                    : null;

                if (exactMap != null && exactMap.DebitLedgerId > 0 && exactMap.CreditLedgerId > 0 &&
                    ledgerById.TryGetValue(exactMap.DebitLedgerId, out var savedDr) &&
                    ledgerById.TryGetValue(exactMap.CreditLedgerId, out var savedCr))
                {
                    preview.AlreadyMappedCount++;
                    preview.Rows.Add(new LegalMappingAutoSetupRowDto
                    {
                        TransactionType = bp.TransactionType,
                        Label = bp.Label,
                        MappingStatus = "AlreadyMapped",
                        ExistingMappingId = exactMap.MappingId,
                        IsInheritedGlobal = false,
                        Debit = new LegalLedgerSideResolutionDto
                        {
                            Status = "AlreadyMapped",
                            BlueprintKey = bp.Debit.Key,
                            LedgerId = savedDr.LedgerID,
                            LedgerName = savedDr.LedgerName,
                            LedgerNameEnglish = savedDr.LedgerNameEnglish,
                            GroupId = savedDr.GroupID,
                            GroupName = savedDr.AccountGroup?.GroupName ?? string.Empty,
                            NatureOfGroup = savedDr.AccountGroup?.NatureOfGroup ?? bp.Debit.NatureOfGroup,
                            IsCashLedger = bp.Debit.IsCash
                        },
                        Credit = new LegalLedgerSideResolutionDto
                        {
                            Status = "AlreadyMapped",
                            BlueprintKey = bp.Credit.Key,
                            LedgerId = savedCr.LedgerID,
                            LedgerName = savedCr.LedgerName,
                            LedgerNameEnglish = savedCr.LedgerNameEnglish,
                            GroupId = savedCr.GroupID,
                            GroupName = savedCr.AccountGroup?.GroupName ?? string.Empty,
                            NatureOfGroup = savedCr.AccountGroup?.NatureOfGroup ?? bp.Credit.NatureOfGroup,
                            IsCashLedger = bp.Credit.IsCash
                        }
                    });
                    continue;
                }

                var drRes = ResolveSideForPreview(bp.Debit, branchCashLedger, ledgers, groups, blockedControlIds);
                var crRes = ResolveSideForPreview(bp.Credit, branchCashLedger, ledgers, groups, blockedControlIds);

                bool needsCreate = drRes.Status == "WillCreateNew" || crRes.Status == "WillCreateNew";
                if (needsCreate)
                {
                    if (drRes.Status == "WillCreateNew" && !newLedgersByKey.ContainsKey(bp.Debit.Key))
                    {
                        newLedgersByKey[bp.Debit.Key] = new LegalNewLedgerSummaryDto
                        {
                            BlueprintKey = bp.Debit.Key,
                            LedgerName = drRes.LedgerName,
                            LedgerNameEnglish = drRes.LedgerNameEnglish,
                            GroupName = drRes.GroupName,
                            NatureOfGroup = drRes.NatureOfGroup,
                            OpeningBalanceType = bp.Debit.OpeningBalanceType
                        };
                    }
                    if (crRes.Status == "WillCreateNew" && !newLedgersByKey.ContainsKey(bp.Credit.Key))
                    {
                        newLedgersByKey[bp.Credit.Key] = new LegalNewLedgerSummaryDto
                        {
                            BlueprintKey = bp.Credit.Key,
                            LedgerName = crRes.LedgerName,
                            LedgerNameEnglish = crRes.LedgerNameEnglish,
                            GroupName = crRes.GroupName,
                            NatureOfGroup = crRes.NatureOfGroup,
                            OpeningBalanceType = bp.Credit.OpeningBalanceType
                        };
                    }
                }
                else
                {
                    preview.ExistingMatchedCount++;
                }

                preview.Rows.Add(new LegalMappingAutoSetupRowDto
                {
                    TransactionType = bp.TransactionType,
                    Label = bp.Label,
                    MappingStatus = needsCreate ? "NeedsCreate" : "ReadyExisting",
                    ExistingMappingId = exactMap?.MappingId,
                    IsInheritedGlobal = exactMap == null && globalFallback != null,
                    Debit = drRes,
                    Credit = crRes
                });
            }

            preview.NewLedgersSummary = newLedgersByKey.Values.ToList();
            preview.NewLedgersToCreateCount = preview.NewLedgersSummary.Count;
            return preview;
        }

        private static int GetNextNumericLedgerCode(IEnumerable<Ledger> ledgers)
        {
            int maxCode = 700;
            foreach (var l in ledgers)
            {
                if (!string.IsNullOrWhiteSpace(l.LedgerCode) &&
                    int.TryParse(l.LedgerCode.Trim(), out int parsed) &&
                    parsed > maxCode &&
                    parsed < 99999)
                {
                    maxCode = parsed;
                }
            }
            return maxCode + 1;
        }

        public static async Task<LegalMappingAutoSetupApplyResultDto> ApplyAutoSetupAsync(
            AppDbContext context,
            int? targetBranchId,
            bool createMissingLedgers,
            IEnumerable<string>? transactionTypes,
            int userId,
            string username)
        {
            int? normalizedBranchId = targetBranchId.HasValue && targetBranchId.Value > 0 ? targetBranchId.Value : (int?)null;
            var filterSet = transactionTypes != null && transactionTypes.Any()
                ? new HashSet<string>(transactionTypes.Where(t => !string.IsNullOrWhiteSpace(t)).Select(t => t.Trim().ToUpperInvariant()))
                : null;

            var result = new LegalMappingAutoSetupApplyResultDto();

            IDbContextTransaction? transaction = context.Database.IsRelational()
                ? await context.Database.BeginTransactionAsync()
                : null;

            try
            {
                var groups = await context.AccountGroups.ToListAsync();
                var ledgers = await context.Ledgers.Include(l => l.AccountGroup).ToListAsync();
                var blockedControlIds = await VoucherLoanChargeHelper.GetPersonalOrControlLedgerIdsAsync(context);
                var branchCashLedger = await ResolveCashLedgerAsync(context, ledgers, normalizedBranchId);

                var existingMappings = await context.LegalRecoveryLedgerMappings
                    .Where(m => normalizedBranchId.HasValue
                        ? m.BranchId == normalizedBranchId.Value
                        : (!m.BranchId.HasValue || m.BranchId.Value <= 0))
                    .ToListAsync();

                int nextCode = GetNextNumericLedgerCode(ledgers);
                var createdLedgerCache = new Dictionary<string, Ledger>(StringComparer.OrdinalIgnoreCase);

                async Task<Ledger?> GetOrCreateLedgerAsync(LedgerBlueprint bp)
                {
                    if (createdLedgerCache.TryGetValue(bp.Key, out var cached))
                        return cached;

                    if (bp.IsCash)
                    {
                        if (branchCashLedger != null) return branchCashLedger;
                    }
                    else
                    {
                        var matched = MatchExistingLedger(ledgers, blockedControlIds, bp);
                        if (matched != null) return matched;
                    }

                    // Double-check exact name across all ledgers to stay strictly duplicate-free
                    var exactAny = ledgers.FirstOrDefault(l =>
                        string.Equals((l.LedgerName ?? string.Empty).Trim(), bp.DefaultLedgerName, StringComparison.OrdinalIgnoreCase));
                    if (exactAny != null)
                    {
                        createdLedgerCache[bp.Key] = exactAny;
                        return exactAny;
                    }

                    if (!createMissingLedgers) return null;

                    var targetGroup = ResolveTargetGroup(groups, bp);
                    if (targetGroup == null)
                    {
                        targetGroup = new AccountGroup
                        {
                            GroupName = bp.DefaultGroupName,
                            NatureOfGroup = bp.NatureOfGroup,
                            IsActive = true
                        };
                        context.AccountGroups.Add(targetGroup);
                        await context.SaveChangesAsync();
                        groups.Add(targetGroup);
                    }

                    string codeStr = nextCode.ToString();
                    while (ledgers.Any(l => string.Equals((l.LedgerCode ?? string.Empty).Trim(), codeStr, StringComparison.OrdinalIgnoreCase)))
                    {
                        nextCode++;
                        codeStr = nextCode.ToString();
                    }
                    nextCode++;

                    var newLedger = new Ledger
                    {
                        LedgerName = bp.DefaultLedgerName,
                        LedgerNameEnglish = bp.DefaultLedgerNameEnglish,
                        LedgerCode = codeStr,
                        GroupID = targetGroup.GroupID,
                        AccountGroup = targetGroup,
                        OpeningBalance = 0m,
                        OpeningBalanceType = bp.OpeningBalanceType,
                        AccountType = bp.AccountType,
                        IsActive = true
                    };
                    context.Ledgers.Add(newLedger);
                    await context.SaveChangesAsync();

                    ledgers.Add(newLedger);
                    createdLedgerCache[bp.Key] = newLedger;
                    result.CreatedLedgers.Add($"{newLedger.LedgerName} [{targetGroup.GroupName}]");
                    result.CreatedLedgersCount++;
                    return newLedger;
                }

                foreach (var bp in Blueprints)
                {
                    if (filterSet != null && !filterSet.Contains(bp.TransactionType))
                    {
                        result.SkippedCount++;
                        continue;
                    }

                    var existingMap = existingMappings.FirstOrDefault(m =>
                        string.Equals(m.TransactionType, bp.TransactionType, StringComparison.OrdinalIgnoreCase));

                    // Never overwrite an already-complete saved mapping
                    if (existingMap != null && existingMap.DebitLedgerId > 0 && existingMap.CreditLedgerId > 0)
                    {
                        result.SkippedCount++;
                        continue;
                    }

                    var drLedger = await GetOrCreateLedgerAsync(bp.Debit);
                    var crLedger = await GetOrCreateLedgerAsync(bp.Credit);

                    if (drLedger == null || crLedger == null)
                    {
                        result.SkippedCount++;
                        continue;
                    }

                    if (existingMap != null)
                    {
                        existingMap.DebitLedgerId = drLedger.LedgerID;
                        existingMap.CreditLedgerId = crLedger.LedgerID;
                        existingMap.IsActive = true;
                        existingMap.UpdatedAt = DateTime.UtcNow;
                        context.Entry(existingMap).State = EntityState.Modified;
                    }
                    else
                    {
                        var newMap = new LegalRecoveryLedgerMapping
                        {
                            BranchId = normalizedBranchId,
                            TransactionType = bp.TransactionType,
                            DebitLedgerId = drLedger.LedgerID,
                            CreditLedgerId = crLedger.LedgerID,
                            IsActive = true,
                            UpdatedAt = DateTime.UtcNow
                        };
                        context.LegalRecoveryLedgerMappings.Add(newMap);
                        existingMappings.Add(newMap);
                    }

                    result.UpdatedMappings.Add($"{bp.Label}: Dr={drLedger.LedgerName} / Cr={crLedger.LedgerName}");
                    result.MappedCount++;
                }

                if (result.MappedCount > 0 || result.CreatedLedgersCount > 0)
                {
                    context.AuditLogs.Add(new AuditLog
                    {
                        UserID = userId > 0 ? userId : 1,
                        Username = string.IsNullOrWhiteSpace(username) ? "system" : username,
                        Action = "LEGAL_MAPPING_AUTO_SETUP",
                        EntityName = "LegalRecoveryLedgerMapping",
                        EntityID = normalizedBranchId?.ToString() ?? "GLOBAL",
                        Timestamp = DateTime.Now,
                        Details = $"कलम १०१/९१ कायदेशीर लेजर ऑटो-सेटअप: {result.CreatedLedgersCount} नवीन लेजर्स तयार, {result.MappedCount} मॅपिंग सेव्ह ({result.SkippedCount} वगळले).",
                        Status = "Success"
                    });

                    await context.SaveChangesAsync();
                }

                if (transaction != null)
                {
                    await transaction.CommitAsync();
                }

                result.Message = result.CreatedLedgersCount > 0 || result.MappedCount > 0
                    ? $"ऑटो-सेटअप पूर्ण झाले: {result.CreatedLedgersCount} नवीन लेजर्स तयार व {result.MappedCount} कायदेशीर मॅपिंग सेव्ह झाली!"
                    : "सर्व वैध मॅपिंग आधीच सेव्ह आहेत किंवा नवीन लेजर तयार करण्यास परवानगी निवडलेली नाही.";

                return result;
            }
            catch
            {
                if (transaction != null)
                {
                    await transaction.RollbackAsync();
                }
                throw;
            }
            finally
            {
                if (transaction != null)
                {
                    await transaction.DisposeAsync();
                }
            }
        }
    }
}
