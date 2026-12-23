using System;
using System.Collections.Generic;
using System.Linq;
using Bhisi.Api.Models;

namespace Bhisi.Api.Services
{
    public enum LoanScheduleCalculationMode
    {
        Flat,
        ReducingEqualPrincipal,
        ReducingEmi,
        InterestOnlyBullet
    }

    public static class LoanScheduleGenerator
    {
        public static bool IsDailyReducingMethod(string? interestCalculationMethod)
        {
            string m = (interestCalculationMethod ?? string.Empty).Trim();
            return m.IndexOf("Daily", StringComparison.OrdinalIgnoreCase) >= 0 ||
                   m.Contains("दैनिक");
        }

        public static LoanScheduleCalculationMode ResolveCalculationMode(LoanRate? loanRate)
        {
            string calcMethod = (loanRate?.InterestCalculationMethod ?? "Reducing (घटती पद्धत)").Trim();
            string instType = (loanRate?.LoanInstallmentType ?? "समान हप्ता").Trim();

            // 1. Interest-Only / Bullet (व्याजवरती) always takes precedence when explicitly chosen
            if (instType.Contains("व्याजवरती") ||
                instType.IndexOf("Interest Only", StringComparison.OrdinalIgnoreCase) >= 0 ||
                instType.IndexOf("Bullet", StringComparison.OrdinalIgnoreCase) >= 0)
            {
                return LoanScheduleCalculationMode.InterestOnlyBullet;
            }

            // 2. Flat Interest method
            if (calcMethod.IndexOf("Flat", StringComparison.OrdinalIgnoreCase) >= 0 ||
                calcMethod.Contains("फ्लॅट") ||
                instType.IndexOf("Flat", StringComparison.OrdinalIgnoreCase) >= 0 ||
                instType.Contains("फ्लॅट"))
            {
                return LoanScheduleCalculationMode.Flat;
            }

            // 3. Reducing / Daily Reducing + Equal Principal (समान मुद्दल / कर्जावरती)
            if (instType == "समान मुद्दल" ||
                instType == "कर्जावरती" ||
                instType.Contains("मुद्दल") ||
                instType.Contains("कर्जावर") ||
                instType.IndexOf("Equal Principal", StringComparison.OrdinalIgnoreCase) >= 0)
            {
                return LoanScheduleCalculationMode.ReducingEqualPrincipal;
            }

            // 4. Default: Standard Reducing / Daily Reducing Equated Installment (EMI)
            return LoanScheduleCalculationMode.ReducingEmi;
        }

        public static decimal ResolveDefaultInstallmentAmount(List<OpeningBalanceScheduleDto> schedule, LoanRate? loanRate)
        {
            if (schedule == null || schedule.Count == 0) return 0m;
            var first = schedule[0];
            var mode = ResolveCalculationMode(loanRate);

            return mode switch
            {
                LoanScheduleCalculationMode.ReducingEqualPrincipal => Math.Round(first.Principal, 0, MidpointRounding.AwayFromZero),
                LoanScheduleCalculationMode.InterestOnlyBullet => Math.Round(first.Interest, 0, MidpointRounding.AwayFromZero),
                _ => Math.Round(first.Total, 0, MidpointRounding.AwayFromZero)
            };
        }

        public static decimal ResolveDefaultInstallmentAmount(List<LoanInstallmentSchedule> schedule, LoanRate? loanRate)
        {
            if (schedule == null || schedule.Count == 0) return 0m;
            var first = schedule[0];
            var mode = ResolveCalculationMode(loanRate);

            return mode switch
            {
                LoanScheduleCalculationMode.ReducingEqualPrincipal => Math.Round(first.PrincipalAmount, 0, MidpointRounding.AwayFromZero),
                LoanScheduleCalculationMode.InterestOnlyBullet => Math.Round(first.InterestAmount, 0, MidpointRounding.AwayFromZero),
                _ => Math.Round(first.TotalAmount, 0, MidpointRounding.AwayFromZero)
            };
        }

        /// <summary>
        /// Single source of truth for generating loan installment preview schedules across the entire application.
        /// Used by Loan Opening Balance, Loan Application, Loan Disbursement, Loan Rate Regeneration, and Loan Ledger Reports.
        /// </summary>
        public static List<OpeningBalanceScheduleDto> GeneratePreviewSchedule(LoanSchedulePreviewRequest request, LoanRate loanRate)
        {
            var scheduleList = new List<OpeningBalanceScheduleDto>();
            if (request == null || loanRate == null) return scheduleList;

            decimal P = request.LoanAmount;
            if (P <= 0m) return scheduleList;

            decimal ratePerYear = request.InterestRate;
            string frequency = request.InstallmentFrequency ?? loanRate.InstallmentType ?? "मासिक";
            var mode = ResolveCalculationMode(loanRate);
            bool isDailyReducing = IsDailyReducingMethod(loanRate.InterestCalculationMethod);

            bool isWeekly = frequency.Contains("साप्ताहिक") || frequency.IndexOf("weekly", StringComparison.OrdinalIgnoreCase) >= 0;
            int stepMonths = 1;
            if (isWeekly) stepMonths = 0;
            else if (frequency.Contains("त्रैमासिक") || frequency.IndexOf("quarterly", StringComparison.OrdinalIgnoreCase) >= 0) stepMonths = 3;
            else if (frequency.Contains("सहामाही") || frequency.IndexOf("half", StringComparison.OrdinalIgnoreCase) >= 0) stepMonths = 6;
            else if (frequency.Contains("वार्षिक") || frequency.IndexOf("yearly", StringComparison.OrdinalIgnoreCase) >= 0 || frequency.IndexOf("annual", StringComparison.OrdinalIgnoreCase) >= 0) stepMonths = 12;

            int n = request.NoOfInstallments;
            if (n <= 0)
            {
                int duration = request.DurationMonths > 0 ? request.DurationMonths : (loanRate.DurationMonths ?? 12);
                duration = Math.Clamp(duration, 1, 600);
                n = isWeekly ? Math.Max(1, (int)Math.Round(duration * 4.33)) : Math.Max(1, duration / (stepMonths > 0 ? stepMonths : 1));
            }
            n = Math.Clamp(n, 1, isWeekly ? 2600 : 1200);

            decimal r = isWeekly
                ? (ratePerYear / 100m) / 52m
                : (ratePerYear / 100m) * ((decimal)(stepMonths > 0 ? stepMonths : 1) / 12m);

            decimal bal = P;
            DateTime disbursementDate = request.LoanDisbursementDate != default ? request.LoanDisbursementDate.Date : DateTime.Today;
            DateTime currentDueDate = request.FirstInstallmentDate.HasValue && request.FirstInstallmentDate.Value != default
                ? request.FirstInstallmentDate.Value.Date
                : (isWeekly ? SafeAddDays(disbursementDate, 7) : SafeAddMonths(disbursementDate, stepMonths));

            if (mode == LoanScheduleCalculationMode.InterestOnlyBullet)
            {
                DateTime prevDueDate = disbursementDate;
                for (int i = 1; i <= n; i++)
                {
                    int days = Math.Max(0, (currentDueDate - prevDueDate).Days);
                    decimal interest = isDailyReducing
                        ? Math.Round((bal * (decimal)days * ratePerYear) / 36500m, 0, MidpointRounding.AwayFromZero)
                        : Math.Round(bal * r, 0, MidpointRounding.AwayFromZero);

                    decimal opBal = bal;
                    decimal principalPart = (i == n) ? Math.Round(bal, 0, MidpointRounding.AwayFromZero) : 0m;
                    if (i == n) bal = 0m;
                    decimal totalEmi = principalPart + interest;

                    scheduleList.Add(new OpeningBalanceScheduleDto
                    {
                        No = i,
                        Date = currentDueDate,
                        Principal = principalPart,
                        Interest = interest,
                        Total = totalEmi,
                        Balance = Math.Max(0m, Math.Round(bal, 0, MidpointRounding.AwayFromZero)),
                        OpeningBalance = Math.Max(0m, Math.Round(opBal, 0, MidpointRounding.AwayFromZero)),
                        ClosingBalance = Math.Max(0m, Math.Round(bal, 0, MidpointRounding.AwayFromZero)),
                        Days = days,
                        InterestRate = ratePerYear
                    });

                    prevDueDate = currentDueDate;
                    currentDueDate = isWeekly ? SafeAddDays(currentDueDate, 7) : SafeAddMonths(currentDueDate, stepMonths);
                }
            }
            else if (mode == LoanScheduleCalculationMode.Flat)
            {
                int totalMonths = request.DurationMonths > 0
                    ? Math.Clamp(request.DurationMonths, 1, 600)
                    : (isWeekly ? (int)Math.Max(1, Math.Ceiling(n / 4.33)) : n * stepMonths);
                decimal totalInterest = Math.Round((P * ratePerYear * ((decimal)totalMonths / 12m)) / 100m, 0, MidpointRounding.AwayFromZero);
                decimal totalAmount = P + totalInterest;
                decimal interestPerInstallment = n > 0 ? Math.Round(totalInterest / (decimal)n, 0, MidpointRounding.AwayFromZero) : 0m;
                decimal emi = request.CustomInstallmentAmount.HasValue && request.CustomInstallmentAmount.Value > 0m
                    ? Math.Round(request.CustomInstallmentAmount.Value, 0, MidpointRounding.AwayFromZero)
                    : (n > 0 ? Math.Round(totalAmount / (decimal)n, 0, MidpointRounding.AwayFromZero) : 0m);

                decimal totalInterestAllocated = 0m;
                DateTime prevDueDate = disbursementDate;

                for (int i = 1; i <= n; i++)
                {
                    decimal opBal = bal;
                    decimal interest;
                    decimal principalPart;
                    decimal totalEmi;

                    if (i == n || bal <= 0m)
                    {
                        interest = Math.Max(0m, totalInterest - totalInterestAllocated);
                        principalPart = Math.Round(bal, 0, MidpointRounding.AwayFromZero);
                        totalEmi = principalPart + interest;
                        bal = 0m;
                    }
                    else
                    {
                        interest = interestPerInstallment;
                        principalPart = emi - interest;
                        if (principalPart < 0m) principalPart = 0m;
                        if (principalPart > bal) principalPart = bal;
                        principalPart = Math.Round(principalPart, 0, MidpointRounding.AwayFromZero);
                        totalEmi = principalPart + interest;
                        totalInterestAllocated += interest;
                        bal = Math.Max(0m, bal - principalPart);
                    }

                    int days = Math.Max(0, (currentDueDate - prevDueDate).Days);

                    scheduleList.Add(new OpeningBalanceScheduleDto
                    {
                        No = i,
                        Date = currentDueDate,
                        Principal = principalPart,
                        Interest = interest,
                        Total = totalEmi,
                        Balance = Math.Max(0m, Math.Round(bal, 0, MidpointRounding.AwayFromZero)),
                        OpeningBalance = Math.Max(0m, Math.Round(opBal, 0, MidpointRounding.AwayFromZero)),
                        ClosingBalance = Math.Max(0m, Math.Round(bal, 0, MidpointRounding.AwayFromZero)),
                        Days = days,
                        InterestRate = ratePerYear
                    });

                    if (bal <= 0m) break;

                    prevDueDate = currentDueDate;
                    currentDueDate = isWeekly ? SafeAddDays(currentDueDate, 7) : SafeAddMonths(currentDueDate, stepMonths);
                }
            }
            else if (mode == LoanScheduleCalculationMode.ReducingEqualPrincipal)
            {
                decimal principalPart = (request.CustomInstallmentAmount.HasValue && request.CustomInstallmentAmount.Value > 0m && request.CustomInstallmentAmount.Value <= P)
                    ? Math.Round(request.CustomInstallmentAmount.Value, 0, MidpointRounding.AwayFromZero)
                    : (n > 0 ? Math.Round(P / (decimal)n, 0, MidpointRounding.AwayFromZero) : P);
                DateTime prevDueDate = disbursementDate;

                for (int i = 1; i <= n; i++)
                {
                    int days = Math.Max(0, (currentDueDate - prevDueDate).Days);
                    decimal interest = isDailyReducing
                        ? Math.Round((bal * (decimal)days * ratePerYear) / 36500m, 0, MidpointRounding.AwayFromZero)
                        : Math.Round(bal * r, 0, MidpointRounding.AwayFromZero);

                    decimal currentPrincipal = (i == n || bal <= principalPart)
                        ? Math.Round(bal, 0, MidpointRounding.AwayFromZero)
                        : principalPart;

                    decimal totalEmi = currentPrincipal + interest;
                    decimal opBal = bal;
                    bal = Math.Max(0m, bal - currentPrincipal);

                    scheduleList.Add(new OpeningBalanceScheduleDto
                    {
                        No = i,
                        Date = currentDueDate,
                        Principal = currentPrincipal,
                        Interest = interest,
                        Total = totalEmi,
                        Balance = Math.Max(0m, Math.Round(bal, 0, MidpointRounding.AwayFromZero)),
                        OpeningBalance = Math.Max(0m, Math.Round(opBal, 0, MidpointRounding.AwayFromZero)),
                        ClosingBalance = Math.Max(0m, Math.Round(bal, 0, MidpointRounding.AwayFromZero)),
                        Days = days,
                        InterestRate = ratePerYear
                    });

                    if (bal <= 0m) break;

                    prevDueDate = currentDueDate;
                    currentDueDate = isWeekly ? SafeAddDays(currentDueDate, 7) : SafeAddMonths(currentDueDate, stepMonths);
                }
            }
            else
            {
                // Standard Reducing / Daily Reducing Balance: Equated Installment (EMI)
                decimal emi = 0m;
                if (request.CustomInstallmentAmount.HasValue && request.CustomInstallmentAmount.Value > 0m)
                {
                    emi = request.CustomInstallmentAmount.Value;
                }
                else if (n <= 0) emi = 0m;
                else if (r == 0m) emi = P / (decimal)n;
                else emi = (P * r * (decimal)Math.Pow((double)(1 + r), n)) / (decimal)(Math.Pow((double)(1 + r), n) - 1);

                DateTime prevDueDate = disbursementDate;
                for (int i = 1; i <= n; i++)
                {
                    int days = Math.Max(0, (currentDueDate - prevDueDate).Days);
                    decimal opBal = bal;
                    decimal interest = isDailyReducing
                        ? Math.Round((bal * (decimal)days * ratePerYear) / 36500m, 0, MidpointRounding.AwayFromZero)
                        : Math.Round(bal * r, 0, MidpointRounding.AwayFromZero);

                    decimal principalPart;
                    decimal totalEmi;

                    if (i == n || bal <= 0m)
                    {
                        principalPart = Math.Round(bal, 0, MidpointRounding.AwayFromZero);
                        totalEmi = principalPart + interest;
                        bal = 0m;
                    }
                    else
                    {
                        totalEmi = Math.Round(emi, 0, MidpointRounding.AwayFromZero);
                        principalPart = totalEmi - interest;
                        if (principalPart < 0m) principalPart = 0m;
                        if (principalPart > bal)
                        {
                            principalPart = Math.Round(bal, 0, MidpointRounding.AwayFromZero);
                            totalEmi = principalPart + interest;
                        }
                        bal = Math.Max(0m, bal - principalPart);
                    }

                    scheduleList.Add(new OpeningBalanceScheduleDto
                    {
                        No = i,
                        Date = currentDueDate,
                        Principal = Math.Round(principalPart, 0, MidpointRounding.AwayFromZero),
                        Interest = interest,
                        Total = Math.Round(totalEmi, 0, MidpointRounding.AwayFromZero),
                        Balance = Math.Max(0m, Math.Round(bal, 0, MidpointRounding.AwayFromZero)),
                        OpeningBalance = Math.Max(0m, Math.Round(opBal, 0, MidpointRounding.AwayFromZero)),
                        ClosingBalance = Math.Max(0m, Math.Round(bal, 0, MidpointRounding.AwayFromZero)),
                        Days = days,
                        InterestRate = ratePerYear
                    });

                    if (bal <= 0m) break;

                    prevDueDate = currentDueDate;
                    currentDueDate = isWeekly ? SafeAddDays(currentDueDate, 7) : SafeAddMonths(currentDueDate, stepMonths);
                }
            }

            return scheduleList;
        }

        private static DateTime SafeAddMonths(DateTime date, int months)
        {
            if (months == 0) return date;
            int minYear = DateTime.MinValue.Year;
            int maxYear = DateTime.MaxValue.Year;
            int maxAdd = ((maxYear - date.Year) * 12) + (12 - date.Month);
            int minAdd = -(((date.Year - minYear) * 12) + (date.Month - 1));
            int clamped = Math.Clamp(months, minAdd, maxAdd);
            return date.AddMonths(clamped);
        }

        private static DateTime SafeAddDays(DateTime date, int days)
        {
            if (days == 0) return date;
            double maxDays = (DateTime.MaxValue - date).TotalDays;
            double minDays = (DateTime.MinValue - date).TotalDays;
            int clamped = (int)Math.Clamp((double)days, Math.Ceiling(minDays), Math.Floor(maxDays));
            return date.AddDays(clamped);
        }

        /// <summary>
        /// Generates entity schedule records for loan accounts upon disbursement, opening balance migration, or scheme regeneration.
        /// Utilizes the exact same calculation engine as GeneratePreviewSchedule to guarantee 100% consistency.
        /// </summary>
        public static List<LoanInstallmentSchedule> GenerateSchedules(
            LoanAccount account,
            LoanRate? loanRate = null,
            bool ignoreCustomInstallment = false)
        {
            var schedules = new List<LoanInstallmentSchedule>();
            if (account == null) return schedules;

            var rate = loanRate ?? account.LoanRate;
            if (rate == null) return schedules;

            decimal P = account.SanctionedAmount > 0m ? account.SanctionedAmount : (account.PrincipalBalance > 0m ? account.PrincipalBalance : 0m);
            string frequency = !string.IsNullOrWhiteSpace(account.InstallmentFrequency)
                ? account.InstallmentFrequency
                : (!string.IsNullOrWhiteSpace(rate.InstallmentType) ? rate.InstallmentType : "मासिक");

            int n = account.NoOfInstallments;
            if (n <= 0 && account.DurationMonths > 0)
            {
                bool isWeekly = frequency.Contains("साप्ताहिक") || frequency.IndexOf("weekly", StringComparison.OrdinalIgnoreCase) >= 0;
                int step = 1;
                if (isWeekly) step = 0;
                else if (frequency.Contains("त्रैमासिक") || frequency.IndexOf("quarterly", StringComparison.OrdinalIgnoreCase) >= 0) step = 3;
                else if (frequency.Contains("सहामाही") || frequency.IndexOf("half", StringComparison.OrdinalIgnoreCase) >= 0) step = 6;
                else if (frequency.Contains("वार्षिक") || frequency.IndexOf("yearly", StringComparison.OrdinalIgnoreCase) >= 0) step = 12;

                n = isWeekly ? Math.Max(1, (int)Math.Round(account.DurationMonths * 4.33)) : Math.Max(1, account.DurationMonths / step);
            }

            var request = new LoanSchedulePreviewRequest
            {
                LoanRateID = rate.LoanRateID,
                LoanAmount = P,
                InterestRate = account.InterestRate,
                NoOfInstallments = n,
                DurationMonths = account.DurationMonths > 0 ? account.DurationMonths : (rate.DurationMonths ?? 12),
                InstallmentFrequency = frequency,
                LoanDisbursementDate = account.LoanDisbursementDate ?? account.OpeningDate,
                FirstInstallmentDate = account.FirstInstallmentDate,
                CustomInstallmentAmount = (!ignoreCustomInstallment && account.InstallmentAmount > 0m) ? account.InstallmentAmount : null
            };

            var previewList = GeneratePreviewSchedule(request, rate);

            decimal totalPrincipalPaid = (account.SanctionedAmount > account.PrincipalBalance && account.PrincipalBalance > 0m)
                ? (account.SanctionedAmount - account.PrincipalBalance)
                : 0m;

            foreach (var p in previewList)
            {
                string status = "Pending";
                DateTime? paidDate = null;

                if (totalPrincipalPaid >= p.Principal && p.Principal > 0m)
                {
                    status = "Paid";
                    paidDate = account.OpeningDate;
                    totalPrincipalPaid -= p.Principal;
                }
                else
                {
                    totalPrincipalPaid = 0m;
                    status = p.Date < DateTime.Today ? "Overdue" : "Pending";
                }

                schedules.Add(new LoanInstallmentSchedule
                {
                    LoanAccountID = account.LoanAccountID,
                    InstallmentNo = p.No,
                    DueDate = p.Date,
                    PrincipalAmount = p.Principal,
                    InterestAmount = p.Interest,
                    TotalAmount = p.Total,
                    BalanceAmount = p.Balance,
                    OpeningBalance = p.OpeningBalance,
                    ClosingBalance = p.ClosingBalance,
                    Days = p.Days,
                    InterestRate = p.InterestRate,
                    Status = status,
                    PaidDate = paidDate
                });
            }

            return schedules;
        }

        public static decimal GetUnpaidScheduledInterest(
            LoanAccount account,
            List<LoanInstallmentSchedule> schedules,
            List<LoanCollection> collections,
            DateTime targetDate)
        {
            decimal totalInterestPaid = collections.Sum(c => c.InterestCollected + c.ReceivableInterestCollected);
            decimal totalUnpaidInterest = 0m;

            var sortedSchedules = schedules
                .Where(s => s.DueDate <= targetDate)
                .OrderBy(s => s.InstallmentNo)
                .ToList();

            foreach (var s in sortedSchedules)
            {
                if (account.IsOpeningBalance && s.DueDate <= account.OpeningDate)
                {
                    continue; // Skip interest from schedules that were due before software entry
                }

                if (string.Equals(s.Status, "Paid", StringComparison.OrdinalIgnoreCase))
                {
                    decimal consumedForPaid = Math.Min(totalInterestPaid, s.InterestAmount);
                    totalInterestPaid -= consumedForPaid;
                    continue;
                }

                decimal interestPaidForThis = Math.Min(totalInterestPaid, s.InterestAmount);
                totalInterestPaid -= interestPaidForThis;
                totalUnpaidInterest += s.InterestAmount - interestPaidForThis;
            }

            return totalUnpaidInterest;
        }

        public static void SynchronizeSchedules(
            LoanAccount account,
            List<LoanInstallmentSchedule> schedules,
            List<LoanCollection> collections,
            DateTime? asOfDate = null)
        {
            if (schedules == null || !schedules.Any()) return;

            DateTime effectiveToday = (asOfDate ?? DateTime.Today).Date;
            var validCollections = (collections ?? new List<LoanCollection>())
                .Where(c => c.Voucher == null || !string.Equals(c.Voucher.Status, "Rejected", StringComparison.OrdinalIgnoreCase))
                .ToList();

            decimal softwarePrincipalPaid = validCollections.Sum(c => Math.Max(0m, c.PrincipalCollected - c.ChargesPrincipalCollected));
            decimal openingPrincipalAtMigration = Math.Max(0m, account.PrincipalBalance - account.CapitalizedRecoveryCharges) + softwarePrincipalPaid;
            decimal priorPrincipalPaid = (account.IsOpeningBalance && account.SanctionedAmount > openingPrincipalAtMigration)
                ? (account.SanctionedAmount - openingPrincipalAtMigration)
                : 0m;

            decimal totalPrincipalPaid = priorPrincipalPaid + softwarePrincipalPaid;
            decimal totalInterestPaid = validCollections.Sum(c => c.InterestCollected + c.ReceivableInterestCollected);

            var sortedSchedules = schedules.OrderBy(s => s.InstallmentNo).ToList();
            var orderedCollections = validCollections
                .OrderBy(c => c.CollectionDate)
                .ThenBy(c => c.LoanCollectionID)
                .ToList();

            DateTime ResolveFifoPaidDate(decimal principalConsumedThroughInstallment)
            {
                if (priorPrincipalPaid > 0m && principalConsumedThroughInstallment <= priorPrincipalPaid + 0.01m)
                {
                    return account.OpeningDate;
                }

                decimal running = priorPrincipalPaid;
                foreach (var c in orderedCollections)
                {
                    running += c.PrincipalCollected;
                    if (running + 0.01m >= principalConsumedThroughInstallment)
                    {
                        return c.CollectionDate;
                    }
                }

                return orderedCollections.LastOrDefault()?.CollectionDate ?? effectiveToday;
            }

            decimal runningPrincipalPaid = totalPrincipalPaid;
            decimal runningInterestPaid = totalInterestPaid;
            decimal consumedPrincipalSoFar = 0m;

            foreach (var s in sortedSchedules)
            {
                if (account.IsOpeningBalance && s.DueDate.Date <= account.OpeningDate.Date)
                {
                    s.Status = "Paid";
                    s.PaidDate = account.OpeningDate;
                    decimal used = Math.Min(runningPrincipalPaid, s.PrincipalAmount);
                    runningPrincipalPaid = Math.Max(0m, runningPrincipalPaid - s.PrincipalAmount);
                    consumedPrincipalSoFar += used;
                    continue;
                }

                bool isInterestOnlyRow = s.PrincipalAmount <= 0m && s.InterestAmount > 0m;
                bool isCovered = isInterestOnlyRow
                    ? (runningInterestPaid + 0.01m >= s.InterestAmount)
                    : (runningPrincipalPaid + 0.01m >= s.PrincipalAmount);

                if (isCovered)
                {
                    s.Status = "Paid";
                    if (!isInterestOnlyRow)
                    {
                        consumedPrincipalSoFar += s.PrincipalAmount;
                        runningPrincipalPaid = Math.Max(0m, runningPrincipalPaid - s.PrincipalAmount);
                    }
                    if (s.InterestAmount > 0m)
                    {
                        runningInterestPaid = Math.Max(0m, runningInterestPaid - s.InterestAmount);
                    }

                    s.PaidDate = isInterestOnlyRow
                        ? (orderedCollections.LastOrDefault()?.CollectionDate ?? effectiveToday)
                        : ResolveFifoPaidDate(consumedPrincipalSoFar);
                }
                else if (runningPrincipalPaid > 0m || runningInterestPaid > 0m)
                {
                    s.Status = "PartiallyPaid";
                    consumedPrincipalSoFar += runningPrincipalPaid;
                    runningPrincipalPaid = 0m;
                    if (s.InterestAmount > 0m)
                    {
                        runningInterestPaid = Math.Max(0m, runningInterestPaid - s.InterestAmount);
                    }
                    var lastColl = orderedCollections.LastOrDefault();
                    s.PaidDate = lastColl?.CollectionDate ?? effectiveToday;
                }
                else
                {
                    s.Status = s.DueDate.Date < effectiveToday ? "Overdue" : "Pending";
                    s.PaidDate = null;
                }
            }
        }
    }
}
