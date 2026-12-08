using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace Bhisi.Api.Helpers
{
    public static class GoldLoanChargeHelper
    {
        public const string BasisAnnualDays = "AnnualDays";
        public const string BasisFlatPrincipal = "FlatPrincipal";
        public const string BasisOverdueAnnualDays = "OverdueAnnualDays";
        public const string BasisOverdueFlatPrincipal = "OverdueFlatPrincipal";

        public const string FeeTypeLockerRent = "LockerRent";
        public const string FeeTypeNoticeFee = "NoticeFee";
        public const string FeeTypeOtherIncome = "OtherIncome";

        /// <summary>
        /// Strict Guard 1: Returns true ONLY for Gold Loan (सोने तारण / सुवर्ण तारण) schemes.
        /// Never returns true for regular secured/unsecured, deposit-backed, salary, housing, or vehicle loans.
        /// </summary>
        public static bool IsGoldLoanScheme(LoanRate? rate)
        {
            if (rate == null) return false;
            if (string.Equals(rate.CollateralCategory?.Trim(), "Gold", StringComparison.OrdinalIgnoreCase))
                return true;

            return GoldCustodyAndBorrowingHelper.HasGoldKeyword(rate.LoanType)
                || GoldCustodyAndBorrowingHelper.HasGoldKeyword(rate.SecurityType);
        }

        public static string NormalizeChargeBasis(string? basis, string defaultBasis = BasisAnnualDays)
        {
            if (string.IsNullOrWhiteSpace(basis)) return defaultBasis;
            string trimmed = basis.Trim();

            bool isOverdue =
                trimmed.StartsWith("Overdue", StringComparison.OrdinalIgnoreCase) ||
                trimmed.Contains("मुदतीनंतर") ||
                trimmed.Contains("थकीत");

            bool isFlat =
                string.Equals(trimmed, BasisFlatPrincipal, StringComparison.OrdinalIgnoreCase) ||
                string.Equals(trimmed, BasisOverdueFlatPrincipal, StringComparison.OrdinalIgnoreCase) ||
                trimmed.IndexOf("Flat", StringComparison.OrdinalIgnoreCase) >= 0 ||
                trimmed.Contains("थेट") ||
                trimmed.Contains("एकरकमी");

            bool isAnnualDays =
                string.Equals(trimmed, BasisAnnualDays, StringComparison.OrdinalIgnoreCase) ||
                string.Equals(trimmed, BasisOverdueAnnualDays, StringComparison.OrdinalIgnoreCase) ||
                trimmed.IndexOf("Annual", StringComparison.OrdinalIgnoreCase) >= 0 ||
                trimmed.Contains("दिवस");

            if (isOverdue)
            {
                return isFlat && !isAnnualDays ? BasisOverdueFlatPrincipal : (isAnnualDays ? BasisOverdueAnnualDays : BasisOverdueFlatPrincipal);
            }

            if (isFlat) return BasisFlatPrincipal;
            if (isAnnualDays) return BasisAnnualDays;
            return defaultBasis;
        }

        public static List<(int SlotNo, bool IsApplicable, int? LedgerID, decimal Rate, string Basis)> ExtractEffectiveGoldChargeSlots(LoanRate rate)
        {
            bool anyNewSlotConfigured =
                rate.IsGoldCharge1Applicable || rate.IsGoldCharge2Applicable ||
                rate.IsGoldCharge3Applicable || rate.IsGoldCharge4Applicable ||
                (rate.GoldCharge1LedgerID ?? 0) > 0 || (rate.GoldCharge2LedgerID ?? 0) > 0 ||
                (rate.GoldCharge3LedgerID ?? 0) > 0 || (rate.GoldCharge4LedgerID ?? 0) > 0 ||
                rate.GoldCharge1Rate > 0m || rate.GoldCharge2Rate > 0m ||
                rate.GoldCharge3Rate > 0m || rate.GoldCharge4Rate > 0m;

            if (anyNewSlotConfigured)
            {
                return new List<(int, bool, int?, decimal, string)>
                {
                    (1, rate.IsGoldCharge1Applicable, rate.GoldCharge1LedgerID, rate.GoldCharge1Rate, NormalizeChargeBasis(rate.GoldCharge1Basis, BasisAnnualDays)),
                    (2, rate.IsGoldCharge2Applicable, rate.GoldCharge2LedgerID, rate.GoldCharge2Rate, NormalizeChargeBasis(rate.GoldCharge2Basis, BasisAnnualDays)),
                    (3, rate.IsGoldCharge3Applicable, rate.GoldCharge3LedgerID, rate.GoldCharge3Rate, NormalizeChargeBasis(rate.GoldCharge3Basis, BasisAnnualDays)),
                    (4, rate.IsGoldCharge4Applicable, rate.GoldCharge4LedgerID, rate.GoldCharge4Rate, NormalizeChargeBasis(rate.GoldCharge4Basis, BasisAnnualDays))
                };
            }

            // Backward-compatible fallback for any un-migrated v2.6.79 rows
            int? legacyNoticeLedger = (rate.NoticeFeeLedgerID.HasValue && rate.NoticeFeeLedgerID.Value > 0)
                ? rate.NoticeFeeLedgerID
                : ((rate.RecoveryFeeLedgerID.HasValue && rate.RecoveryFeeLedgerID.Value > 0) ? rate.RecoveryFeeLedgerID : null);
            string legacyNoticeBasis = string.Equals(rate.NoticeFeeBasis?.Trim(), BasisAnnualDays, StringComparison.OrdinalIgnoreCase)
                ? BasisOverdueAnnualDays
                : BasisOverdueFlatPrincipal;

            return new List<(int, bool, int?, decimal, string)>
            {
                (1, rate.IsLockerRentApplicable, rate.LockerRentLedgerID, rate.LockerRentRate, NormalizeChargeBasis(rate.LockerRentBasis, BasisAnnualDays)),
                (2, false, null, 0m, BasisAnnualDays),
                (3, rate.IsNoticeFeeApplicable, legacyNoticeLedger, rate.NoticeFeeRate, legacyNoticeBasis),
                (4, rate.IsOtherIncomeApplicable, rate.OtherIncomeLedgerID, rate.OtherIncomeRate, NormalizeChargeBasis(rate.OtherIncomeBasis, BasisAnnualDays))
            };
        }

        /// <summary>
        /// Validates that a ledger configured for Gold Loan percentage fees is strictly an active Income ledger
        /// (never Cash/Bank, Balance Sheet, or personal/control GL), matching LoanCollectionsController fee rules.
        /// </summary>
        public static bool IsValidIncomeFeeLedger(Ledger? ledger, HashSet<int>? blockedControlIds, string parameterLabelMarathi, out string errorMessage)
        {
            errorMessage = string.Empty;
            if (ledger == null || !ledger.IsActive)
            {
                errorMessage = $"{parameterLabelMarathi} साठी निवडलेले लेजर खाते सक्रिय आढळले नाही.";
                return false;
            }

            if (BankLedgerHelper.IsCashLedger(ledger)
                || BankLedgerHelper.IsBankLedger(ledger)
                || BankLedgerHelper.IsBankAccountType(ledger.AccountType))
            {
                errorMessage = $"{parameterLabelMarathi} साठी '{ledger.LedgerName}' हे रोख/बँक खाते निवडता येणार नाही. कृपया फक्त 'उत्पन्न (Income)' गटातील खाते निवडा.";
                return false;
            }

            if (blockedControlIds != null && blockedControlIds.Contains(ledger.LedgerID))
            {
                errorMessage = $"{parameterLabelMarathi} साठी '{ledger.LedgerName}' हे वैयक्तिक / कर्ज / ठेव / भाग नियंत्रण खाते निवडता येणार नाही. कृपया स्वतंत्र उत्पन्न (Income) खाते निवडा.";
                return false;
            }

            string reportType = (ledger.ReportType ?? string.Empty).Trim();
            if (reportType.Contains("ताळेबंद") || reportType.Contains("Balance Sheet", StringComparison.OrdinalIgnoreCase))
            {
                errorMessage = $"{parameterLabelMarathi} साठी '{ledger.LedgerName}' हे ताळेबंद खाते निवडता येणार नाही. कृपया नफा-तोटा पत्रकातील उत्पन्न (Income) खाते निवडा.";
                return false;
            }

            string groupNature = (ledger.AccountGroup?.NatureOfGroup ?? string.Empty).Trim();
            string accType = (ledger.AccountType ?? string.Empty).Trim();
            bool isIncomeGroup =
                string.Equals(groupNature, "Income", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(groupNature, "Revenue", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(groupNature, "उत्पन्न", StringComparison.OrdinalIgnoreCase) ||
                (string.IsNullOrEmpty(groupNature) && (
                    string.Equals(accType, "Income", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(accType, "Revenue", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(accType, "Direct Income", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(accType, "Indirect Income", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(accType, "उत्पन्न", StringComparison.OrdinalIgnoreCase)));

            if (!isIncomeGroup)
            {
                string groupLabel = ledger.AccountGroup?.GroupName ?? ledger.AccountType ?? "अज्ञात";
                errorMessage = $"{parameterLabelMarathi} साठी निवडलेले '{ledger.LedgerName}' हे '{groupLabel}' गटातील खाते आहे. कृपया फक्त 'उत्पन्न (Income)' गटातील खाते निवडा.";
                return false;
            }

            return true;
        }

        /// <summary>
        /// Computes automatic Gold Loan percentage charges (Locker Rent %, Other Income %, Notice Fee %)
        /// as of targetDate, enforcing both the Gold-Only guard and per-parameter applicability flags,
        /// and deducting prior valid collections on each fee ledger to prevent double-charging.
        /// </summary>
        public static async Task<List<GoldLoanAutoChargeDto>> ComputeAutoSchemeChargesAsync(
            AppDbContext context,
            LoanAccount loan,
            LoanRate? rate,
            LoanPenalSnapshot penalSnapshot,
            IReadOnlyList<LoanDisbursement> allDisbursements,
            IReadOnlyList<LoanCollection> allCollections,
            DateTime targetDate)
        {
            var results = new List<GoldLoanAutoChargeDto>();

            // Strict Double-Guard 1: Only Gold Loan schemes with positive principal balance
            if (loan == null || rate == null || !IsGoldLoanScheme(rate) || loan.PrincipalBalance <= 0m)
            {
                return results;
            }

            var activeSlots = ExtractEffectiveGoldChargeSlots(rate)
                .Where(s => s.IsApplicable && s.Rate > 0m && (s.LedgerID ?? 0) > 0)
                .ToList();

            // Strict Double-Guard 2: If none of the 4 charge slots are enabled, return immediately
            if (activeSlots.Count == 0)
            {
                return results;
            }

            DateTime target = targetDate.Date;

            var validDisbursements = (allDisbursements ?? Array.Empty<LoanDisbursement>())
                .Where(d => d.DisbursementDate.Date <= target &&
                            (d.Voucher == null || (d.Voucher.Status != "Rejected" && d.Voucher.Status != "Cancelled")))
                .OrderBy(d => d.DisbursementDate.Date)
                .ThenBy(d => d.LoanDisbursementID)
                .ToList();

            var validCollections = (allCollections ?? Array.Empty<LoanCollection>())
                .Where(c => c.CollectionDate.Date <= target &&
                            (c.Voucher == null || (c.Voucher.Status != "Rejected" && c.Voucher.Status != "Cancelled")))
                .OrderBy(c => c.CollectionDate.Date)
                .ThenBy(c => c.LoanCollectionID)
                .ToList();

            // Build daily principal-day product (Σ Principal_i * Days_i) and base principal
            DateTime startDate;
            decimal principalDayProduct = 0m;
            int totalElapsedDays = 0;
            decimal flatBasePrincipal = 0m;

            if (!loan.IsOpeningBalance && validDisbursements.Count > 0)
            {
                startDate = validDisbursements[0].DisbursementDate.Date;
                flatBasePrincipal = validDisbursements.Sum(d => d.DisbursementAmount);

                var events = new List<(DateTime date, int order, decimal delta)>();
                foreach (var d in validDisbursements)
                {
                    events.Add((d.DisbursementDate.Date, 0, d.DisbursementAmount));
                }
                foreach (var c in validCollections.Where(c => c.CollectionDate.Date >= startDate))
                {
                    decimal purePrincipalPaid = Math.Max(0m, c.PrincipalCollected - c.ChargesPrincipalCollected);
                    if (purePrincipalPaid > 0m)
                    {
                        events.Add((c.CollectionDate.Date, 1, -purePrincipalPaid));
                    }
                }

                var orderedEvents = events
                    .OrderBy(e => e.date)
                    .ThenBy(e => e.order)
                    .ToList();

                DateTime cursor = startDate;
                decimal runningPrincipal = 0m;

                foreach (var ev in orderedEvents)
                {
                    if (ev.date > cursor)
                    {
                        int segDays = (ev.date - cursor).Days;
                        if (segDays > 0 && runningPrincipal > 0m)
                        {
                            principalDayProduct += runningPrincipal * segDays;
                        }
                        cursor = ev.date;
                    }
                    runningPrincipal = Math.Max(0m, runningPrincipal + ev.delta);
                }

                if (target > cursor)
                {
                    int tailDays = (target - cursor).Days;
                    if (tailDays > 0 && runningPrincipal > 0m)
                    {
                        principalDayProduct += runningPrincipal * tailDays;
                    }
                }

                totalElapsedDays = Math.Max(0, (target - startDate).Days);
                if (totalElapsedDays == 0 && target == startDate && runningPrincipal > 0m)
                {
                    totalElapsedDays = 1;
                    principalDayProduct = runningPrincipal;
                }
            }
            else
            {
                startDate = loan.IsOpeningBalance
                    ? (loan.LastInterestPostingDate ?? loan.OpeningDate).Date
                    : (loan.LoanDisbursementDate ?? loan.OpeningDate).Date;

                if (target < startDate)
                {
                    startDate = target;
                }

                decimal currentNetPrincipal = Math.Max(0m, loan.PrincipalBalance - Math.Max(0m, loan.CapitalizedRecoveryCharges));
                var postStartDisb = validDisbursements.Where(d => d.DisbursementDate.Date > startDate).ToList();
                var postStartCols = validCollections.Where(c => c.CollectionDate.Date > startDate).ToList();

                decimal initialPrincipalAtStart = Math.Max(
                    0m,
                    currentNetPrincipal
                    - postStartDisb.Sum(d => d.DisbursementAmount)
                    + postStartCols.Sum(c => Math.Max(0m, c.PrincipalCollected - c.ChargesPrincipalCollected)));

                flatBasePrincipal = initialPrincipalAtStart + postStartDisb.Sum(d => d.DisbursementAmount);
                if (flatBasePrincipal <= 0m)
                {
                    flatBasePrincipal = loan.SanctionedAmount > 0m ? loan.SanctionedAmount : currentNetPrincipal;
                }

                var events = new List<(DateTime date, int order, decimal delta)>();
                foreach (var d in postStartDisb)
                {
                    events.Add((d.DisbursementDate.Date, 0, d.DisbursementAmount));
                }
                foreach (var c in postStartCols)
                {
                    decimal purePrincipalPaid = Math.Max(0m, c.PrincipalCollected - c.ChargesPrincipalCollected);
                    if (purePrincipalPaid > 0m)
                    {
                        events.Add((c.CollectionDate.Date, 1, -purePrincipalPaid));
                    }
                }

                DateTime cursor = startDate;
                decimal runningPrincipal = initialPrincipalAtStart;

                foreach (var ev in events.OrderBy(e => e.date).ThenBy(e => e.order))
                {
                    if (ev.date > cursor)
                    {
                        int segDays = (ev.date - cursor).Days;
                        if (segDays > 0 && runningPrincipal > 0m)
                        {
                            principalDayProduct += runningPrincipal * segDays;
                        }
                        cursor = ev.date;
                    }
                    runningPrincipal = Math.Max(0m, runningPrincipal + ev.delta);
                }

                if (target > cursor)
                {
                    int tailDays = (target - cursor).Days;
                    if (tailDays > 0 && runningPrincipal > 0m)
                    {
                        principalDayProduct += runningPrincipal * tailDays;
                    }
                }

                totalElapsedDays = Math.Max(0, (target - startDate).Days);
                if (totalElapsedDays == 0 && target == startDate && runningPrincipal > 0m)
                {
                    totalElapsedDays = 1;
                    principalDayProduct = runningPrincipal;
                }
            }

            // Query prior paid fee amounts on this loan account (excluding Rejected/Cancelled vouchers)
            var validCollectionIds = validCollections
                .Where(c => c.CollectionDate.Date >= startDate && c.CollectionDate.Date <= target)
                .Select(c => c.LoanCollectionID)
                .ToList();

            var priorFees = validCollectionIds.Count > 0
                ? await context.LoanCollectionFees
                    .AsNoTracking()
                    .Include(f => f.LoanCollection)
                        .ThenInclude(c => c!.Voucher)
                    .Where(f => validCollectionIds.Contains(f.LoanCollectionID)
                             && f.Amount > 0m
                             && f.LoanCollection != null
                             && (f.LoanCollection.Voucher == null ||
                                 (f.LoanCollection.Voucher.Status != "Rejected" && f.LoanCollection.Voucher.Status != "Cancelled")))
                    .ToListAsync()
                : new List<LoanCollectionFee>();

            var remainingPaidPoolByLedger = priorFees
                .GroupBy(f => f.LedgerID)
                .ToDictionary(g => g.Key, g => g.Sum(x => x.Amount));

            var targetLedgerIds = activeSlots
                .Select(s => s.LedgerID!.Value)
                .Distinct()
                .ToHashSet();

            var ledgerNames = targetLedgerIds.Count > 0
                ? await context.Ledgers
                    .AsNoTracking()
                    .Where(l => targetLedgerIds.Contains(l.LedgerID))
                    .ToDictionaryAsync(l => l.LedgerID, l => l.LedgerName)
                : new Dictionary<int, string>();

            void AddChargeRow(
                string feeType,
                string labelMarathi,
                decimal ratePercent,
                string basis,
                int days,
                decimal basePrincipal,
                decimal grossAmount,
                int ledgerId)
            {
                if (grossAmount <= 0m || ledgerId <= 0) return;

                decimal availablePaid = remainingPaidPoolByLedger.TryGetValue(ledgerId, out var pool) ? pool : 0m;
                decimal consumedPaid = Math.Min(grossAmount, availablePaid);
                if (consumedPaid > 0m)
                {
                    remainingPaidPoolByLedger[ledgerId] = availablePaid - consumedPaid;
                }

                decimal netDue = Math.Max(0m, Math.Round(grossAmount - consumedPaid, 0, MidpointRounding.AwayFromZero));

                results.Add(new GoldLoanAutoChargeDto
                {
                    FeeType = feeType,
                    LabelMarathi = labelMarathi,
                    RatePercent = ratePercent,
                    Basis = basis,
                    Days = days,
                    BasePrincipal = Math.Round(basePrincipal, 2, MidpointRounding.AwayFromZero),
                    GrossCalculatedAmount = grossAmount,
                    AlreadyPaidAmount = Math.Round(consumedPaid, 2, MidpointRounding.AwayFromZero),
                    NetDueAmount = netDue,
                    LedgerID = ledgerId,
                    LedgerName = ledgerNames.TryGetValue(ledgerId, out var lName) ? lName : string.Empty
                });
            }

            foreach (var slot in activeSlots)
            {
                int ledgerId = slot.LedgerID!.Value;
                string ledgerDisplayLabel = ledgerNames.TryGetValue(ledgerId, out var lName) && !string.IsNullOrWhiteSpace(lName)
                    ? lName
                    : $"सोने तारण आकारणी #{slot.SlotNo}";
                string basis = slot.Basis;
                string feeType = $"GoldCharge{slot.SlotNo}";

                if (basis == BasisOverdueAnnualDays || basis == BasisOverdueFlatPrincipal)
                {
                    if (penalSnapshot == null) continue;
                    int graceDays = Math.Max(0, rate.PenalInterestGraceDays);
                    bool isOverdue = loan.PrincipalBalance > 0m &&
                                     (penalSnapshot.EffectivePenalDays > 0 || penalSnapshot.OverdueDays > graceDays);
                    if (!isOverdue) continue;

                    decimal overdueBase = penalSnapshot.OverduePrincipal > 0m
                        ? penalSnapshot.OverduePrincipal
                        : loan.PrincipalBalance;
                    int overdueDays = Math.Max(1, penalSnapshot.EffectivePenalDays > 0
                        ? penalSnapshot.EffectivePenalDays
                        : Math.Max(1, penalSnapshot.OverdueDays - graceDays));

                    decimal overdueGross = basis == BasisOverdueAnnualDays
                        ? Math.Round((overdueBase * slot.Rate * overdueDays) / 36500m, 0, MidpointRounding.AwayFromZero)
                        : Math.Round((overdueBase * slot.Rate) / 100m, 0, MidpointRounding.AwayFromZero);

                    AddChargeRow(
                        feeType,
                        ledgerDisplayLabel,
                        slot.Rate,
                        basis,
                        basis == BasisOverdueAnnualDays ? overdueDays : 0,
                        overdueBase,
                        overdueGross,
                        ledgerId);
                }
                else
                {
                    decimal gross = basis == BasisFlatPrincipal
                        ? Math.Round((flatBasePrincipal * slot.Rate) / 100m, 0, MidpointRounding.AwayFromZero)
                        : Math.Round((principalDayProduct * slot.Rate) / 36500m, 0, MidpointRounding.AwayFromZero);

                    decimal displayBase = basis == BasisFlatPrincipal
                        ? flatBasePrincipal
                        : (totalElapsedDays > 0 ? Math.Round(principalDayProduct / totalElapsedDays, 2, MidpointRounding.AwayFromZero) : loan.PrincipalBalance);

                    AddChargeRow(
                        feeType,
                        ledgerDisplayLabel,
                        slot.Rate,
                        basis,
                        basis == BasisFlatPrincipal ? 0 : totalElapsedDays,
                        displayBase,
                        gross,
                        ledgerId);
                }
            }

            return results;
        }
    }
}
