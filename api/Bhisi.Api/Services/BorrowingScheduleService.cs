using System;
using System.Collections.Generic;
using System.Linq;
using Bhisi.Api.Models;

namespace Bhisi.Api.Services
{
    public class BorrowingScheduleInput
    {
        public decimal PrincipalAmount { get; set; }
        public decimal AnnualInterestRate { get; set; }
        public string InstallmentType { get; set; } = "EMI"; // EMI | EqualPrincipal | Flat | Bullet
        public string InstallmentFrequency { get; set; } = "Monthly"; // Monthly | Quarterly | HalfYearly | Yearly | Bullet
        public int TenureMonths { get; set; } = 12;
        public int TotalInstallments { get; set; } = 0;
        public int MoratoriumMonths { get; set; } = 0;
        public DateTime DisbursementDate { get; set; } = DateTime.Today;
        public DateTime? FirstInstallmentDueDate { get; set; }
        public decimal? CustomInstallmentAmount { get; set; }
    }

    public static class BorrowingScheduleService
    {
        /// <summary>
        /// Rounds any positive rupee amount UP to the next whole rupee (0 decimals),
        /// avoiding floating-point boundary artifacts (e.g., 10000.0000001 -> 10000, 917.26 -> 918).
        /// </summary>
        public static decimal RoundUpRupee(decimal value)
        {
            if (value <= 0m) return 0m;
            decimal clean = Math.Round(value, 6, MidpointRounding.AwayFromZero);
            return Math.Ceiling(clean);
        }

        public static int ResolveStepMonths(string? frequency, int tenureMonths)
        {
            string f = (frequency ?? "Monthly").Trim();
            if (f.Equals("Quarterly", StringComparison.OrdinalIgnoreCase) || f.Contains("त्रैमासिक")) return 3;
            if (f.Equals("HalfYearly", StringComparison.OrdinalIgnoreCase) || f.Contains("सहामाही")) return 6;
            if (f.Equals("Yearly", StringComparison.OrdinalIgnoreCase) || f.Contains("वार्षिक")) return 12;
            if (f.Equals("Bullet", StringComparison.OrdinalIgnoreCase) || f.Contains("एकगठ्ठा"))
                return Math.Max(1, tenureMonths > 0 ? tenureMonths : 12);
            return 1;
        }

        public static List<SansthaBorrowingInstallmentSchedule> GenerateSchedule(BorrowingScheduleInput input)
        {
            var list = new List<SansthaBorrowingInstallmentSchedule>();
            if (input == null || input.PrincipalAmount <= 0m)
                return list;

            decimal P = RoundUpRupee(input.PrincipalAmount);
            decimal annualRate = Math.Max(0m, input.AnnualInterestRate);
            int tenureMonths = input.TenureMonths > 0 ? input.TenureMonths : 12;
            int moratorium = Math.Max(0, input.MoratoriumMonths);
            string instType = string.IsNullOrWhiteSpace(input.InstallmentType) ? "EMI" : input.InstallmentType.Trim();
            string freq = string.IsNullOrWhiteSpace(input.InstallmentFrequency) ? "Monthly" : input.InstallmentFrequency.Trim();
            bool isSingleBullet = freq.Equals("Bullet", StringComparison.OrdinalIgnoreCase) || freq.Contains("एकगठ्ठा");

            int stepMonths = ResolveStepMonths(freq, tenureMonths);
            int n = input.TotalInstallments > 0
                ? input.TotalInstallments
                : (isSingleBullet ? 1 : Math.Max(1, (tenureMonths - moratorium) / Math.Max(1, stepMonths)));

            DateTime disbDate = input.DisbursementDate.Date;
            DateTime currentDueDate = input.FirstInstallmentDueDate.HasValue && input.FirstInstallmentDueDate.Value != default
                ? input.FirstInstallmentDueDate.Value.Date
                : disbDate.AddMonths(moratorium + stepMonths);

            // 1. Single Maturity Bullet (Principal + Full Tenure Interest at Maturity — Rounded Up)
            if (isSingleBullet && n == 1)
            {
                int days = Math.Max(1, (currentDueDate - disbDate).Days);
                decimal totalInt = RoundUpRupee((P * annualRate * days) / 36500m);
                list.Add(new SansthaBorrowingInstallmentSchedule
                {
                    InstallmentNo = 1,
                    DueDate = currentDueDate,
                    OpeningPrincipal = P,
                    PrincipalDue = P,
                    InterestDue = totalInt,
                    TotalInstallmentAmount = P + totalInt,
                    ClosingPrincipal = 0m,
                    Status = "Pending"
                });
                return list;
            }

            // 2. Periodic Interest-Only + Bullet Principal on Last Installment (Rounded Up)
            if (instType.Equals("Bullet", StringComparison.OrdinalIgnoreCase) || instType.Contains("Bullet"))
            {
                DateTime prevDate = disbDate;
                for (int i = 1; i <= n; i++)
                {
                    int days = Math.Max(1, (currentDueDate - prevDate).Days);
                    decimal interest = RoundUpRupee((P * annualRate * days) / 36500m);
                    decimal prin = (i == n) ? P : 0m;
                    decimal closeBal = Math.Max(0m, P - prin);

                    list.Add(new SansthaBorrowingInstallmentSchedule
                    {
                        InstallmentNo = i,
                        DueDate = currentDueDate,
                        OpeningPrincipal = P,
                        PrincipalDue = prin,
                        InterestDue = interest,
                        TotalInstallmentAmount = prin + interest,
                        ClosingPrincipal = closeBal,
                        Status = "Pending"
                    });

                    prevDate = currentDueDate;
                    currentDueDate = currentDueDate.AddMonths(stepMonths);
                }
                return list;
            }

            // 3. Flat Rate Schedule (All Amounts Rounded Up to Whole Rupees)
            if (instType.Equals("Flat", StringComparison.OrdinalIgnoreCase) || instType.Contains("फ्लॅट"))
            {
                decimal totalInterest = RoundUpRupee((P * annualRate * (tenureMonths / 12m)) / 100m);
                decimal prinPerInst = RoundUpRupee(P / n);
                decimal intPerInst = RoundUpRupee(totalInterest / n);
                decimal remPrin = P;
                decimal remInt = totalInterest;

                for (int i = 1; i <= n; i++)
                {
                    decimal curPrin = (i == n || remPrin <= prinPerInst) ? remPrin : prinPerInst;
                    decimal curInt = (i == n || remInt <= intPerInst) ? remInt : intPerInst;
                    decimal openBal = remPrin;
                    remPrin = Math.Max(0m, remPrin - curPrin);
                    remInt = Math.Max(0m, remInt - curInt);

                    list.Add(new SansthaBorrowingInstallmentSchedule
                    {
                        InstallmentNo = i,
                        DueDate = currentDueDate,
                        OpeningPrincipal = openBal,
                        PrincipalDue = curPrin,
                        InterestDue = curInt,
                        TotalInstallmentAmount = curPrin + curInt,
                        ClosingPrincipal = remPrin,
                        Status = "Pending"
                    });

                    if (remPrin <= 0m && remInt <= 0m) break;
                    currentDueDate = currentDueDate.AddMonths(stepMonths);
                }
                return list;
            }

            // 4. Equal Principal + Reducing Balance Interest (समान मुद्दल + घटते व्याज — Rounded Up)
            if (instType.Equals("EqualPrincipal", StringComparison.OrdinalIgnoreCase) || instType.Contains("मुद्दल"))
            {
                decimal fixedPrin = input.CustomInstallmentAmount.HasValue && input.CustomInstallmentAmount.Value > 0m && input.CustomInstallmentAmount.Value < P
                    ? RoundUpRupee(input.CustomInstallmentAmount.Value)
                    : RoundUpRupee(P / n);

                decimal bal = P;
                DateTime prevDate = disbDate;

                for (int i = 1; i <= n; i++)
                {
                    int days = Math.Max(1, (currentDueDate - prevDate).Days);
                    decimal interest = RoundUpRupee((bal * annualRate * days) / 36500m);
                    decimal curPrin = (i == n || bal <= fixedPrin) ? bal : fixedPrin;
                    decimal openBal = bal;
                    bal = Math.Max(0m, bal - curPrin);

                    list.Add(new SansthaBorrowingInstallmentSchedule
                    {
                        InstallmentNo = i,
                        DueDate = currentDueDate,
                        OpeningPrincipal = openBal,
                        PrincipalDue = curPrin,
                        InterestDue = interest,
                        TotalInstallmentAmount = curPrin + interest,
                        ClosingPrincipal = bal,
                        Status = "Pending"
                    });

                    if (bal <= 0m) break;
                    prevDate = currentDueDate;
                    currentDueDate = currentDueDate.AddMonths(stepMonths);
                }
                return list;
            }

            // 5. Default: Standard Reducing Balance EMI (समान हप्ता — All Amounts Rounded Up to Whole Rupees)
            decimal periodicRate = (annualRate / 100m) * (stepMonths / 12m);
            decimal emi;
            if (input.CustomInstallmentAmount.HasValue && input.CustomInstallmentAmount.Value > 0m)
            {
                emi = RoundUpRupee(input.CustomInstallmentAmount.Value);
            }
            else if (periodicRate <= 0m)
            {
                emi = RoundUpRupee(P / n);
            }
            else
            {
                double factor = Math.Pow((double)(1m + periodicRate), n);
                emi = RoundUpRupee(P * periodicRate * (decimal)factor / (decimal)(factor - 1.0));
            }

            decimal remBalance = P;
            for (int i = 1; i <= n; i++)
            {
                decimal interest = RoundUpRupee(remBalance * periodicRate);
                decimal curPrin;
                decimal curTotal;

                if (i == n || remBalance + interest <= emi)
                {
                    curPrin = remBalance;
                    curTotal = curPrin + interest;
                }
                else
                {
                    curPrin = Math.Max(0m, emi - interest);
                    if (curPrin > remBalance) curPrin = remBalance;
                    curTotal = curPrin + interest;
                }

                decimal openBal = remBalance;
                remBalance = Math.Max(0m, remBalance - curPrin);

                list.Add(new SansthaBorrowingInstallmentSchedule
                {
                    InstallmentNo = i,
                    DueDate = currentDueDate,
                    OpeningPrincipal = openBal,
                    PrincipalDue = curPrin,
                    InterestDue = interest,
                    TotalInstallmentAmount = curTotal,
                    ClosingPrincipal = remBalance,
                    Status = "Pending"
                });

                if (remBalance <= 0m) break;
                currentDueDate = currentDueDate.AddMonths(stepMonths);
            }

            return list;
        }

        /// <summary>
        /// Daily-Product Chronological Accrued Interest Engine.
        /// Accurately handles multi-tranche drawdowns, revolving CC/OD limits, principal-only part-payments,
        /// partial interest payments (never wiping unpaid residual accrued interest), Flat vs Reducing method,
        /// and Opening Balance accounts as of <paramref name="asOfDate"/>.
        /// </summary>
        public static (decimal AccruedInterest, int Days, DateTime FromDate) CalculateAccruedInterest(
            SansthaBorrowing borrowing,
            DateTime asOfDate,
            IEnumerable<SansthaBorrowingDisbursement>? disbursementsOverride = null,
            IEnumerable<SansthaBorrowingRepayment>? repaymentsOverride = null)
        {
            DateTime targetDate = asOfDate.Date;
            var allDisbs = (disbursementsOverride ?? borrowing.Disbursements ?? Enumerable.Empty<SansthaBorrowingDisbursement>())
                .Where(d => d.DisbursementDate.Date <= targetDate &&
                            (d.Voucher == null || !string.Equals(d.Voucher.Status, "Rejected", StringComparison.OrdinalIgnoreCase)))
                .OrderBy(d => d.DisbursementDate.Date)
                .ThenBy(d => d.BorrowingDisbursementID)
                .ToList();

            var allRepays = (repaymentsOverride ?? borrowing.Repayments ?? Enumerable.Empty<SansthaBorrowingRepayment>())
                .Where(r => r.RepaymentDate.Date <= targetDate &&
                            (r.Voucher == null || !string.Equals(r.Voucher.Status, "Rejected", StringComparison.OrdinalIgnoreCase)))
                .OrderBy(r => r.RepaymentDate.Date)
                .ThenBy(r => r.BorrowingRepaymentID)
                .ToList();

            DateTime displayFromDate = (borrowing.LastInterestPaidDate ?? borrowing.DisbursementDate).Date;
            var lastIntRepay = allRepays.LastOrDefault(r => r.InterestPaid > 0m);
            if (lastIntRepay != null)
            {
                displayFromDate = lastIntRepay.RepaymentDate.Date;
            }
            else if (borrowing.IsOpeningBalance)
            {
                var firstRepay = (borrowing.Repayments ?? Enumerable.Empty<SansthaBorrowingRepayment>())
                    .OrderBy(r => r.RepaymentDate.Date)
                    .ThenBy(r => r.BorrowingRepaymentID)
                    .FirstOrDefault();
                displayFromDate = (firstRepay?.PreviousLastInterestPaidDate ?? borrowing.LastInterestPaidDate ?? borrowing.SanctionDate).Date;
            }
            else if (allDisbs.Any())
            {
                displayFromDate = allDisbs.First().DisbursementDate.Date;
            }

            if (borrowing.BorrowingInterestRate <= 0m)
            {
                return (0m, 0, displayFromDate);
            }

            // Build chronological daily balance deltas
            var dailyDeltas = new SortedDictionary<DateTime, (decimal DisbursedDelta, decimal RepaidPrincipalDelta)>();

            void AddDelta(DateTime dt, decimal disbDelta, decimal repayDelta)
            {
                DateTime key = dt.Date;
                dailyDeltas.TryGetValue(key, out var cur);
                dailyDeltas[key] = (cur.DisbursedDelta + disbDelta, cur.RepaidPrincipalDelta + repayDelta);
            }

            if (borrowing.IsOpeningBalance)
            {
                decimal obPrin = Helpers.GoldCustodyAndBorrowingHelper.ResolveImmutableOpeningPrincipal(borrowing);
                var earliestRepayAll = (borrowing.Repayments ?? Enumerable.Empty<SansthaBorrowingRepayment>())
                    .OrderBy(r => r.RepaymentDate.Date)
                    .ThenBy(r => r.BorrowingRepaymentID)
                    .FirstOrDefault();
                DateTime obAnchor = (earliestRepayAll?.PreviousLastInterestPaidDate
                                     ?? (allRepays.Count == 0 ? borrowing.LastInterestPaidDate : null)
                                     ?? borrowing.SanctionDate).Date;
                if (obPrin > 0m && obAnchor <= targetDate)
                {
                    AddDelta(obAnchor, obPrin, 0m);
                }
            }
            else if (!allDisbs.Any() && borrowing.DisbursedAmount > 0m && borrowing.DisbursementDate.Date <= targetDate)
            {
                // Legacy single-row borrowing without SansthaBorrowingDisbursements children
                decimal initialLegacyPrin = Math.Round(
                    borrowing.OutstandingPrincipal + (borrowing.Repayments ?? Enumerable.Empty<SansthaBorrowingRepayment>()).Sum(r => r.PrincipalPaid),
                    2,
                    MidpointRounding.AwayFromZero);
                if (initialLegacyPrin <= 0m) initialLegacyPrin = borrowing.DisbursedAmount;
                AddDelta(borrowing.DisbursementDate.Date, initialLegacyPrin, 0m);
            }

            foreach (var d in allDisbs)
            {
                AddDelta(d.DisbursementDate.Date, d.GrossDisbursedAmount, 0m);
            }

            foreach (var r in allRepays)
            {
                if (r.PrincipalPaid > 0m)
                {
                    AddDelta(r.RepaymentDate.Date, 0m, r.PrincipalPaid);
                }
            }

            if (dailyDeltas.Count == 0)
            {
                return (0m, 0, displayFromDate);
            }

            bool isFlatMethod =
                string.Equals(borrowing.InterestCalculationMethod, "Flat", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(borrowing.InstallmentType, "Flat", StringComparison.OrdinalIgnoreCase);

            var eventDates = dailyDeltas.Keys.Where(k => k <= targetDate).OrderBy(k => k).ToList();
            if (eventDates.Count == 0)
            {
                return (0m, 0, displayFromDate);
            }

            decimal runningPrincipal = 0m;
            decimal cumulativeDisbursed = 0m;
            decimal grossAccruedUnrounded = 0m;

            for (int i = 0; i < eventDates.Count; i++)
            {
                DateTime segStart = eventDates[i];
                DateTime segEnd = (i + 1 < eventDates.Count) ? eventDates[i + 1] : targetDate;

                var delta = dailyDeltas[segStart];
                cumulativeDisbursed = Math.Round(cumulativeDisbursed + delta.DisbursedDelta, 2, MidpointRounding.AwayFromZero);
                runningPrincipal = Math.Max(0m, Math.Round(runningPrincipal + delta.DisbursedDelta - delta.RepaidPrincipalDelta, 2, MidpointRounding.AwayFromZero));

                int segDays = Math.Max(0, (segEnd - segStart).Days);
                if (segDays > 0 && runningPrincipal > 0.009m)
                {
                    decimal basePrincipal = isFlatMethod ? cumulativeDisbursed : runningPrincipal;
                    grossAccruedUnrounded += (basePrincipal * borrowing.BorrowingInterestRate * segDays) / 36500m;
                }
            }

            if (runningPrincipal <= 0.009m && string.Equals(borrowing.Status, "Closed", StringComparison.OrdinalIgnoreCase))
            {
                return (0m, 0, displayFromDate);
            }

            decimal totalGrossAccrued = RoundUpRupee(grossAccruedUnrounded);
            decimal totalPureInterestPaid = Math.Round(allRepays.Sum(r => r.InterestPaid), 2, MidpointRounding.AwayFromZero);
            decimal netAccrued = RoundUpRupee(Math.Max(0m, totalGrossAccrued - totalPureInterestPaid));
            int displayDays = runningPrincipal > 0.009m ? Math.Max(0, (targetDate - displayFromDate).Days) : 0;

            return (netAccrued, displayDays, displayFromDate);
        }

        /// <summary>
        /// Replays all active repayments across the borrowing installment schedule to deterministically
        /// compute Paid / Partial / Overdue / Pending status for every installment (forward & rollback safe).
        /// </summary>
        public static void SynchronizeSchedules(
            SansthaBorrowing borrowing,
            List<SansthaBorrowingInstallmentSchedule> schedules,
            IEnumerable<SansthaBorrowingRepayment> repayments,
            DateTime businessDate)
        {
            if (schedules == null || schedules.Count == 0) return;

            var orderedSchedules = schedules.OrderBy(s => s.InstallmentNo).ToList();
            foreach (var s in orderedSchedules)
            {
                s.PrincipalPaid = 0m;
                s.InterestPaid = 0m;
                s.PenaltyPaid = 0m;
                s.PaidDate = null;
                s.Status = "Pending";
            }

            var orderedRepayments = (repayments ?? Enumerable.Empty<SansthaBorrowingRepayment>())
                .OrderBy(r => r.RepaymentDate)
                .ThenBy(r => r.BorrowingRepaymentID)
                .ToList();

            foreach (var rep in orderedRepayments)
            {
                decimal remPrin = rep.PrincipalPaid;
                decimal remInt = rep.InterestPaid;
                decimal remPen = rep.PenalOrChargesPaid;

                // Allocate Interest first across unpaid interest dues
                foreach (var sch in orderedSchedules)
                {
                    if (remInt <= 0.009m) break;
                    decimal intGap = Math.Max(0m, sch.InterestDue - sch.InterestPaid);
                    if (intGap <= 0.009m) continue;

                    decimal takeInt = Math.Min(remInt, intGap);
                    sch.InterestPaid = Math.Round(sch.InterestPaid + takeInt, 2, MidpointRounding.AwayFromZero);
                    remInt = Math.Round(remInt - takeInt, 2, MidpointRounding.AwayFromZero);
                    sch.PaidDate = rep.RepaymentDate;
                }

                // Allocate Principal across unpaid principal dues
                foreach (var sch in orderedSchedules)
                {
                    if (remPrin <= 0.009m) break;
                    decimal prinGap = Math.Max(0m, sch.PrincipalDue - sch.PrincipalPaid);
                    if (prinGap <= 0.009m) continue;

                    decimal takePrin = Math.Min(remPrin, prinGap);
                    sch.PrincipalPaid = Math.Round(sch.PrincipalPaid + takePrin, 2, MidpointRounding.AwayFromZero);
                    remPrin = Math.Round(remPrin - takePrin, 2, MidpointRounding.AwayFromZero);
                    sch.PaidDate = rep.RepaymentDate;

                    if (remPen > 0m)
                    {
                        sch.PenaltyPaid = Math.Round(sch.PenaltyPaid + remPen, 2, MidpointRounding.AwayFromZero);
                        remPen = 0m;
                    }
                }

                // If leftover interest was paid (e.g. overdue / extra days), attach to latest touched or first pending schedule
                if (remInt > 0.009m)
                {
                    var targetSch = orderedSchedules.FirstOrDefault(s => s.PrincipalPaid < s.PrincipalDue - 0.01m)
                                 ?? orderedSchedules.Last();
                    targetSch.InterestPaid = Math.Round(targetSch.InterestPaid + remInt, 2, MidpointRounding.AwayFromZero);
                    targetSch.PaidDate ??= rep.RepaymentDate;
                }
            }

            bool isLoanClosed = string.Equals(borrowing.Status, "Closed", StringComparison.OrdinalIgnoreCase)
                                || borrowing.OutstandingPrincipal <= 0.009m;
            DateTime? closedDate = borrowing.ClosedDate ?? orderedRepayments.LastOrDefault()?.RepaymentDate;

            foreach (var sch in orderedSchedules)
            {
                if (isLoanClosed && orderedRepayments.Any())
                {
                    sch.Status = "Paid";
                    sch.PaidDate ??= closedDate;
                    continue;
                }

                bool prinSatisfied = sch.PrincipalDue <= 0.009m || sch.PrincipalPaid + 0.01m >= sch.PrincipalDue;
                bool intSatisfied = sch.InterestDue <= 0.009m || sch.InterestPaid + 0.01m >= sch.InterestDue;

                // In reducing balance loans, early principal repayment satisfies principal obligation for the EMI
                if (sch.PrincipalDue > 0m && prinSatisfied && (intSatisfied || sch.InterestPaid > 0m))
                {
                    sch.Status = "Paid";
                }
                else if (sch.PrincipalDue <= 0.009m && sch.InterestDue > 0m && intSatisfied)
                {
                    sch.Status = "Paid";
                }
                else if (sch.PrincipalPaid > 0.009m || sch.InterestPaid > 0.009m)
                {
                    sch.Status = sch.DueDate.Date < businessDate.Date ? "Overdue" : "Partial";
                }
                else
                {
                    sch.Status = sch.DueDate.Date < businessDate.Date ? "Overdue" : "Pending";
                }
            }
        }
    }
}
