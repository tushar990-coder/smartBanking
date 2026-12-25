using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace Bhisi.Api.Helpers
{
    public static class DepositLienHelper
    {
        public static bool IsLoanSettled(LoanAccount? loan)
        {
            if (loan == null) return true;
            return string.Equals(loan.Status, "Closed", StringComparison.OrdinalIgnoreCase) ||
                   string.Equals(loan.Status, "Closed_OTS", StringComparison.OrdinalIgnoreCase) ||
                   (loan.PrincipalBalance <= 0.009m &&
                    loan.InterestBalance <= 0.009m &&
                    loan.OverdueInterestBalance <= 0.009m);
        }

        public static bool IsLoanActivelyOwed(LoanAccount loan)
        {
            return string.Equals(loan.Status, "Active", StringComparison.OrdinalIgnoreCase) &&
                   (loan.PrincipalBalance > 0.009m ||
                    loan.InterestBalance > 0.009m ||
                    loan.OverdueInterestBalance > 0.009m);
        }

        private static bool IsFdCollateral(string? collateralType) =>
            string.Equals(collateralType, "FixedDeposit", StringComparison.OrdinalIgnoreCase);

        private static bool IsRdCollateral(string? collateralType) =>
            string.Equals(collateralType, "RecurringDeposit", StringComparison.OrdinalIgnoreCase);

        private static bool IsPigmyCollateral(string? collateralType) =>
            string.Equals(collateralType, "PigmyDeposit", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(collateralType, "Pigmy", StringComparison.OrdinalIgnoreCase);

        private static bool IsSavingCollateral(string? collateralType) =>
            string.Equals(collateralType, "SavingDeposit", StringComparison.OrdinalIgnoreCase);

        /// <summary>
        /// Automatically releases deposit liens (LoanDepositCollaterals + FD/RD/Pigmy/Saving lien flags)
        /// when a pledged loan is fully settled/closed. Respects multi-loan pledges (never clears a deposit
        /// if a second active loan still pledges the same deposit).
        /// </summary>
        public static async Task<int> ReleaseLiensForSettledLoanAsync(
            AppDbContext context,
            LoanAccount loanAccount,
            DateTime releaseDate,
            int userId = 1,
            string username = "system",
            string? reason = null,
            bool saveChanges = false)
        {
            if (loanAccount == null || !IsLoanSettled(loanAccount))
            {
                return 0;
            }

            string loanNo = (loanAccount.LoanAccountNo ?? string.Empty).Trim();
            int releasedCount = 0;
            string note = string.IsNullOrWhiteSpace(reason)
                ? $"कर्ज खाते क्र. {loanNo} निल/बंद झाल्यामुळे तारण बोजा आपोआप मोकळा केला."
                : reason;

            var activeCollaterals = await context.LoanDepositCollaterals
                .Where(c => c.LoanAccountID == loanAccount.LoanAccountID &&
                            c.LienStatus != "Released" &&
                            c.LienStatus != "Invoked")
                .ToListAsync();

            var fdIds = new HashSet<int>();
            var rdIds = new HashSet<int>();
            var pigmyIds = new HashSet<int>();
            var savingIds = new HashSet<int>();

            foreach (var col in activeCollaterals)
            {
                col.LienStatus = "Released";
                col.LienReleasedDate = releaseDate;
                context.Entry(col).State = EntityState.Modified;
                releasedCount++;

                if (IsFdCollateral(col.CollateralType) && col.DepositAccountID > 0) fdIds.Add(col.DepositAccountID);
                else if (IsRdCollateral(col.CollateralType) && col.DepositAccountID > 0) rdIds.Add(col.DepositAccountID);
                else if (IsPigmyCollateral(col.CollateralType) && col.DepositAccountID > 0) pigmyIds.Add(col.DepositAccountID);
                else if (IsSavingCollateral(col.CollateralType) && col.DepositAccountID > 0) savingIds.Add(col.DepositAccountID);

                context.AuditLogs.Add(new AuditLog
                {
                    UserID = userId > 0 ? userId : 1,
                    Username = string.IsNullOrWhiteSpace(username) ? "system" : username,
                    Action = "AUTO_LIEN_RELEASED_ON_LOAN_CLOSE",
                    EntityName = "LoanDepositCollateral",
                    EntityID = col.CollateralID.ToString(),
                    Timestamp = DateTime.Now,
                    Details = $"{note} (ठेव: {col.CollateralType} - {col.DepositAccountNo}, रक्कम: ₹{col.LienAmount:N2})",
                    Status = "Success"
                });
            }

            // Include deposits directly linked via LienLoanAccountNo even if no collateral row exists
            if (!string.IsNullOrEmpty(loanNo))
            {
                var directFdIds = await context.FdAccounts
                    .Where(f => f.IsLienMarked && f.LienLoanAccountNo != null && f.LienLoanAccountNo.Trim() == loanNo)
                    .Select(f => f.FdAccountID)
                    .ToListAsync();
                foreach (var id in directFdIds) fdIds.Add(id);

                var directRdIds = await context.RdAccounts
                    .Where(r => r.IsLienMarked && r.LienLoanAccountNo != null && r.LienLoanAccountNo.Trim() == loanNo)
                    .Select(r => r.RdAccountID)
                    .ToListAsync();
                foreach (var id in directRdIds) rdIds.Add(id);

                var directPigmyIds = await context.PigmyAccounts
                    .Where(p => p.IsLienMarked && p.LienLoanAccountNo != null && p.LienLoanAccountNo.Trim() == loanNo)
                    .Select(p => p.PigmyAccountID)
                    .ToListAsync();
                foreach (var id in directPigmyIds) pigmyIds.Add(id);
            }

            // 1. Fixed Deposits
            if (fdIds.Count > 0)
            {
                var fds = await context.FdAccounts.Where(f => fdIds.Contains(f.FdAccountID)).ToListAsync();
                foreach (var fd in fds)
                {
                    var otherActiveLoanNo = await FindOtherActiveLoanForDepositAsync(
                        context, loanAccount.LoanAccountID, "FixedDeposit", fd.FdAccountID, fd.AccountNo);

                    if (!string.IsNullOrEmpty(otherActiveLoanNo))
                    {
                        fd.IsLienMarked = true;
                        fd.LienLoanAccountNo = otherActiveLoanNo;
                    }
                    else if (fd.IsLienMarked || !string.IsNullOrWhiteSpace(fd.LienLoanAccountNo) || (fd.LienAmount ?? 0m) > 0m)
                    {
                        fd.IsLienMarked = false;
                        fd.LienLoanAccountNo = null;
                        fd.LienAmount = 0m;
                        releasedCount++;
                    }
                    context.Entry(fd).State = EntityState.Modified;
                }
            }

            // 2. Recurring Deposits
            if (rdIds.Count > 0)
            {
                var rds = await context.RdAccounts.Where(r => rdIds.Contains(r.RdAccountID)).ToListAsync();
                foreach (var rd in rds)
                {
                    var otherActiveLoanNo = await FindOtherActiveLoanForDepositAsync(
                        context, loanAccount.LoanAccountID, "RecurringDeposit", rd.RdAccountID, rd.AccountNo);

                    if (!string.IsNullOrEmpty(otherActiveLoanNo))
                    {
                        rd.IsLienMarked = true;
                        rd.LienLoanAccountNo = otherActiveLoanNo;
                    }
                    else if (rd.IsLienMarked || !string.IsNullOrWhiteSpace(rd.LienLoanAccountNo) || (rd.LienAmount ?? 0m) > 0m)
                    {
                        rd.IsLienMarked = false;
                        rd.LienLoanAccountNo = null;
                        rd.LienAmount = 0m;
                        releasedCount++;
                    }
                    context.Entry(rd).State = EntityState.Modified;
                }
            }

            // 3. Pigmy Deposits
            if (pigmyIds.Count > 0)
            {
                var pigmies = await context.PigmyAccounts.Where(p => pigmyIds.Contains(p.PigmyAccountID)).ToListAsync();
                foreach (var pg in pigmies)
                {
                    var otherActiveLoanNo = await FindOtherActiveLoanForDepositAsync(
                        context, loanAccount.LoanAccountID, "PigmyDeposit", pg.PigmyAccountID, pg.AccountNo);

                    if (!string.IsNullOrEmpty(otherActiveLoanNo))
                    {
                        pg.IsLienMarked = true;
                        pg.LienLoanAccountNo = otherActiveLoanNo;
                    }
                    else if (pg.IsLienMarked || !string.IsNullOrWhiteSpace(pg.LienLoanAccountNo) || (pg.LienAmount ?? 0m) > 0m)
                    {
                        pg.IsLienMarked = false;
                        pg.LienLoanAccountNo = null;
                        pg.LienAmount = 0m;
                        releasedCount++;
                    }
                    context.Entry(pg).State = EntityState.Modified;
                }
            }

            // 4. Saving Deposits
            if (savingIds.Count > 0)
            {
                var savings = await context.SavingAccountMasters.Where(s => savingIds.Contains(s.SavingAccountID)).ToListAsync();
                foreach (var sav in savings)
                {
                    var otherActiveLoanNo = await FindOtherActiveLoanForDepositAsync(
                        context, loanAccount.LoanAccountID, "SavingDeposit", sav.SavingAccountID, sav.AccountNo);

                    if (string.IsNullOrEmpty(otherActiveLoanNo) && sav.LienAmount > 0m)
                    {
                        sav.LienAmount = 0m;
                        sav.LienReason = null;
                        context.Entry(sav).State = EntityState.Modified;
                        releasedCount++;
                    }
                }
            }

            if (saveChanges && releasedCount > 0)
            {
                await context.SaveChangesAsync();
            }

            return releasedCount;
        }

        /// <summary>
        /// Restores previously released deposit liens when a closed loan is reopened
        /// (for example when its closing collection receipt/voucher is deleted or rolled back).
        /// </summary>
        public static async Task<int> RestoreLiensForReopenedLoanAsync(
            AppDbContext context,
            LoanAccount loanAccount,
            bool saveChanges = false)
        {
            if (loanAccount == null || !string.Equals(loanAccount.Status, "Active", StringComparison.OrdinalIgnoreCase))
            {
                return 0;
            }

            var releasedCollaterals = await context.LoanDepositCollaterals
                .Where(c => c.LoanAccountID == loanAccount.LoanAccountID && c.LienStatus == "Released")
                .ToListAsync();

            if (!releasedCollaterals.Any())
            {
                return 0;
            }

            int restoredCount = 0;
            string loanNo = loanAccount.LoanAccountNo ?? string.Empty;

            foreach (var col in releasedCollaterals)
            {
                if (IsFdCollateral(col.CollateralType))
                {
                    var fd = await context.FdAccounts.FindAsync(col.DepositAccountID);
                    if (fd != null && !string.Equals(fd.Status, "Closed", StringComparison.OrdinalIgnoreCase))
                    {
                        col.LienStatus = "LienMarked";
                        col.LienReleasedDate = null;
                        fd.IsLienMarked = true;
                        fd.LienLoanAccountNo = loanNo;
                        fd.LienAmount = col.LienAmount > 0m ? col.LienAmount : fd.DepositAmount;
                        context.Entry(col).State = EntityState.Modified;
                        context.Entry(fd).State = EntityState.Modified;
                        restoredCount++;
                    }
                }
                else if (IsRdCollateral(col.CollateralType))
                {
                    var rd = await context.RdAccounts.FindAsync(col.DepositAccountID);
                    if (rd != null && !string.Equals(rd.Status, "Closed", StringComparison.OrdinalIgnoreCase))
                    {
                        col.LienStatus = "LienMarked";
                        col.LienReleasedDate = null;
                        rd.IsLienMarked = true;
                        rd.LienLoanAccountNo = loanNo;
                        rd.LienAmount = col.LienAmount > 0m ? col.LienAmount : rd.TotalDepositedAmount;
                        context.Entry(col).State = EntityState.Modified;
                        context.Entry(rd).State = EntityState.Modified;
                        restoredCount++;
                    }
                }
                else if (IsPigmyCollateral(col.CollateralType))
                {
                    var pg = await context.PigmyAccounts.FindAsync(col.DepositAccountID);
                    if (pg != null && !string.Equals(pg.Status, "Closed", StringComparison.OrdinalIgnoreCase))
                    {
                        col.LienStatus = "LienMarked";
                        col.LienReleasedDate = null;
                        pg.IsLienMarked = true;
                        pg.LienLoanAccountNo = loanNo;
                        pg.LienAmount = col.LienAmount > 0m ? col.LienAmount : pg.TotalDepositedAmount;
                        context.Entry(col).State = EntityState.Modified;
                        context.Entry(pg).State = EntityState.Modified;
                        restoredCount++;
                    }
                }
                else if (IsSavingCollateral(col.CollateralType))
                {
                    var sav = await context.SavingAccountMasters.FindAsync(col.DepositAccountID);
                    if (sav != null && !string.Equals(sav.Status, "Closed", StringComparison.OrdinalIgnoreCase))
                    {
                        col.LienStatus = "LienMarked";
                        col.LienReleasedDate = null;
                        sav.LienAmount = col.LienAmount > 0m ? col.LienAmount : sav.LienAmount;
                        sav.LienReason = string.IsNullOrWhiteSpace(sav.LienReason)
                            ? $"कर्ज खाते क्र. {loanNo} तारण बोजा"
                            : sav.LienReason;
                        context.Entry(col).State = EntityState.Modified;
                        context.Entry(sav).State = EntityState.Modified;
                        restoredCount++;
                    }
                }
            }

            if (saveChanges && restoredCount > 0)
            {
                await context.SaveChangesAsync();
            }

            return restoredCount;
        }

        /// <summary>
        /// Checks whether an FD still has a genuine live active loan pledge.
        /// If hasDirectLien is false but stale IsLienMarked / LienLoanAccountNo / collateral rows remain,
        /// cleans them up automatically so closed loans never keep blocking FD closure/renewal.
        /// </summary>
        public static async Task SelfHealStaleFdLienAsync(
            AppDbContext context,
            FdAccount account,
            List<LoanDepositCollateral> activeCollaterals,
            bool hasDirectLien)
        {
            if (hasDirectLien) return;

            bool hasStaleFlag = account.IsLienMarked ||
                                !string.IsNullOrWhiteSpace(account.LienLoanAccountNo) ||
                                (account.LienAmount ?? 0m) > 0m ||
                                activeCollaterals.Any();

            if (!hasStaleFlag) return;

            // Keep truly unlinked manual liens (no LienLoanAccountNo and no collateral rows) ONLY if
            // caller wants to protect them; if LienLoanAccountNo is set OR collateral rows exist and
            // none point to an active loan, it is definitively stale and safe to heal.
            bool hasExplicitReference = !string.IsNullOrWhiteSpace(account.LienLoanAccountNo) || activeCollaterals.Any();
            if (!hasExplicitReference)
            {
                // Still verify whether this customer has any active loan at all
                int custId = account.CustomerID;
                int? memberId = null;
                if (custId > 0)
                {
                    memberId = await context.Members
                        .Where(m => m.CustomerID == custId)
                        .Select(m => (int?)m.MemberID)
                        .FirstOrDefaultAsync();
                }

                bool hasAnyActiveCustomerLoan = await context.LoanAccounts.AnyAsync(l =>
                    l.Status == "Active" &&
                    (l.PrincipalBalance > 0.009m || l.InterestBalance > 0.009m || l.OverdueInterestBalance > 0.009m) &&
                    ((custId > 0 && l.CustomerID == custId) ||
                     (memberId.HasValue && memberId.Value > 0 && l.MemberID == memberId.Value)));

                if (hasAnyActiveCustomerLoan)
                {
                    return;
                }
            }

            bool dirty = false;
            foreach (var col in activeCollaterals)
            {
                if (col.LienStatus != "Released" && col.LienStatus != "Invoked")
                {
                    col.LienStatus = "Released";
                    col.LienReleasedDate = DateTime.Now;
                    context.Entry(col).State = EntityState.Modified;
                    dirty = true;
                }
            }

            if (account.IsLienMarked || !string.IsNullOrWhiteSpace(account.LienLoanAccountNo) || (account.LienAmount ?? 0m) > 0m)
            {
                account.IsLienMarked = false;
                account.LienLoanAccountNo = null;
                account.LienAmount = 0m;
                context.Entry(account).State = EntityState.Modified;
                dirty = true;
            }

            if (dirty)
            {
                await context.SaveChangesAsync();
            }
        }

        /// <summary>
        /// Checks whether an RD account has a live active loan pledge; if the pledged loan(s)
        /// are already Closed / zero balance, auto-heals the stale lien and returns (false, null).
        /// </summary>
        public static async Task<(bool HasDirectLien, string? DirectLienLoanNo)> CheckAndSelfHealRdLienAsync(
            AppDbContext context,
            RdAccount account,
            bool saveChanges = true)
        {
            var activeCollaterals = await context.LoanDepositCollaterals
                .Where(c => c.CollateralType == "RecurringDeposit" &&
                            c.DepositAccountID == account.RdAccountID &&
                            c.LienStatus != "Released" &&
                            c.LienStatus != "Invoked")
                .ToListAsync();

            var collateralLoanIds = activeCollaterals
                .Where(c => c.LoanAccountID.HasValue && c.LoanAccountID.Value > 0)
                .Select(c => c.LoanAccountID!.Value)
                .Distinct()
                .ToList();

            string accNo = account.AccountNo ?? string.Empty;
            string lienLoanNo = (account.LienLoanAccountNo ?? string.Empty).Trim();

            var activeLoans = await context.LoanAccounts
                .AsNoTracking()
                .Where(l => l.Status == "Active" &&
                            (l.PrincipalBalance > 0.009m || l.InterestBalance > 0.009m || l.OverdueInterestBalance > 0.009m) &&
                            (collateralLoanIds.Contains(l.LoanAccountID) ||
                             (!string.IsNullOrEmpty(lienLoanNo) && l.LoanAccountNo == lienLoanNo) ||
                             (!string.IsNullOrEmpty(accNo) && l.SecurityDetails != null && l.SecurityDetails.Contains(accNo))))
                .OrderBy(l => l.LoanAccountNo)
                .ToListAsync();

            if (activeLoans.Any())
            {
                string? matchedLoanNo = (!string.IsNullOrEmpty(lienLoanNo)
                    ? activeLoans.FirstOrDefault(l => string.Equals(l.LoanAccountNo, lienLoanNo, StringComparison.OrdinalIgnoreCase))?.LoanAccountNo
                    : null) ?? activeLoans.First().LoanAccountNo;
                return (true, matchedLoanNo);
            }

            // No direct active loan — check if truly unlinked manual lien with another active loan for same customer
            if (account.IsLienMarked && string.IsNullOrEmpty(lienLoanNo) && !collateralLoanIds.Any() && account.CustomerID > 0)
            {
                int custId = account.CustomerID;
                var memberId = await context.Members
                    .Where(m => m.CustomerID == custId)
                    .Select(m => (int?)m.MemberID)
                    .FirstOrDefaultAsync();

                var custActiveLoan = await context.LoanAccounts
                    .AsNoTracking()
                    .Where(l => l.Status == "Active" &&
                                (l.PrincipalBalance > 0.009m || l.InterestBalance > 0.009m || l.OverdueInterestBalance > 0.009m) &&
                                (l.CustomerID == custId || (memberId.HasValue && memberId.Value > 0 && l.MemberID == memberId.Value)))
                    .OrderBy(l => l.LoanAccountNo)
                    .FirstOrDefaultAsync();

                if (custActiveLoan != null)
                {
                    return (true, custActiveLoan.LoanAccountNo);
                }
            }

            bool dirty = false;
            foreach (var col in activeCollaterals)
            {
                col.LienStatus = "Released";
                col.LienReleasedDate = DateTime.Now;
                context.Entry(col).State = EntityState.Modified;
                dirty = true;
            }

            if (account.IsLienMarked || !string.IsNullOrWhiteSpace(account.LienLoanAccountNo) || (account.LienAmount ?? 0m) > 0m)
            {
                account.IsLienMarked = false;
                account.LienLoanAccountNo = null;
                account.LienAmount = 0m;
                context.Entry(account).State = EntityState.Modified;
                dirty = true;
            }

            if (dirty && saveChanges)
            {
                await context.SaveChangesAsync();
            }

            return (false, null);
        }

        /// <summary>
        /// Cleans stale Pigmy deposit lien flags and collateral rows when no live active loan exists.
        /// </summary>
        public static async Task SelfHealStalePigmyLienAsync(
            AppDbContext context,
            PigmyAccount account,
            List<LoanDepositCollateral> activeCollaterals,
            bool hasDirectLien)
        {
            if (hasDirectLien) return;

            bool dirty = false;
            foreach (var col in activeCollaterals)
            {
                if (col.LienStatus != "Released" && col.LienStatus != "Invoked")
                {
                    col.LienStatus = "Released";
                    col.LienReleasedDate = DateTime.Now;
                    context.Entry(col).State = EntityState.Modified;
                    dirty = true;
                }
            }

            if (account.IsLienMarked || !string.IsNullOrWhiteSpace(account.LienLoanAccountNo) || (account.LienAmount ?? 0m) > 0m)
            {
                account.IsLienMarked = false;
                account.LienLoanAccountNo = null;
                account.LienAmount = 0m;
                context.Entry(account).State = EntityState.Modified;
                dirty = true;
            }

            if (dirty)
            {
                await context.SaveChangesAsync();
            }
        }

        /// <summary>
        /// Finds another active loan (excluding excludedLoanAccountId) that still pledges the given deposit.
        /// </summary>
        private static async Task<string?> FindOtherActiveLoanForDepositAsync(
            AppDbContext context,
            int excludedLoanAccountId,
            string collateralType,
            int depositAccountId,
            string? depositAccountNo)
        {
            var otherCollateralLoanIds = await context.LoanDepositCollaterals
                .AsNoTracking()
                .Where(c => c.DepositAccountID == depositAccountId &&
                            c.LoanAccountID.HasValue &&
                            c.LoanAccountID.Value != excludedLoanAccountId &&
                            c.LienStatus != "Released" &&
                            c.LienStatus != "Invoked" &&
                            (collateralType == "PigmyDeposit"
                                ? (c.CollateralType == "PigmyDeposit" || c.CollateralType == "Pigmy")
                                : c.CollateralType == collateralType))
                .Select(c => c.LoanAccountID!.Value)
                .Distinct()
                .ToListAsync();

            string accNo = (depositAccountNo ?? string.Empty).Trim();

            var otherActiveLoanNo = await context.LoanAccounts
                .AsNoTracking()
                .Where(l => l.LoanAccountID != excludedLoanAccountId &&
                            l.Status == "Active" &&
                            (l.PrincipalBalance > 0.009m || l.InterestBalance > 0.009m || l.OverdueInterestBalance > 0.009m) &&
                            (otherCollateralLoanIds.Contains(l.LoanAccountID) ||
                             (!string.IsNullOrEmpty(accNo) && l.SecurityDetails != null && l.SecurityDetails.Contains(accNo))))
                .OrderBy(l => l.LoanAccountNo)
                .Select(l => l.LoanAccountNo)
                .FirstOrDefaultAsync();

            return otherActiveLoanNo;
        }
    }
}
