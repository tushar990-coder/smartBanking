using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace Bhisi.Api.Helpers
{
    public sealed class FdOpeningBalanceSyncResult
    {
        public bool Success { get; init; } = true;
        public string Message { get; init; } = string.Empty;
        public int TotalLegacyAccounts { get; init; }
        public decimal TotalDepositsSynced { get; init; }
        public decimal TotalCapitalizedInterestSynced { get; init; }
        public decimal TotalAccruedProvisionSynced { get; init; }
        public decimal TotalAccruedSynced => TotalCapitalizedInterestSynced + TotalAccruedProvisionSynced;
        public List<object> AffectedLedgers { get; init; } = new();
    }

    /// <summary>
    /// Single Source of Truth for synchronizing Legacy FD Opening Balances (Principal + 31/03 Cutoff Accrued Interest)
    /// into CustomerOpeningBalances, MemberOpeningBalances, and BranchLedgerOpeningBalances:
    /// - "On Interest" (व्याजावर व्याज चक्रवाढ): DepositAmount + LegacyAccruedInt -> FdLiabilityLedgerID (ठेवी), Provision = ₹0.
    /// - "On Principal" / "Monthly Payout" (मूळ मुद्दलावर साधे व्याज): DepositAmount -> FdLiabilityLedgerID, LegacyAccruedInt -> InterestPayableLedgerID (देणे व्याज तरतूद).
    /// </summary>
    public static class FdOpeningBalanceSyncHelper
    {
        public static bool IsCompoundCapitalizedScheme(FdScheme? scheme)
        {
            if (scheme == null) return false;
            return string.Equals(scheme.InterestPostingMethod?.Trim(), "On Interest", StringComparison.OrdinalIgnoreCase);
        }

        public static bool IsCompoundCapitalizedMethod(string? interestPostingMethod)
        {
            return string.Equals(interestPostingMethod?.Trim(), "On Interest", StringComparison.OrdinalIgnoreCase);
        }

        /// <summary>
        /// Checks whether changing a scheme's InterestPostingMethod ("On Principal" ⇄ "On Interest")
        /// or mapped GL ledgers conflicts with Opening Balance Freeze Lock, actual compound-debited Closure/Renewal
        /// vouchers, or live/pending Interest Accrual vouchers.
        /// </summary>
        public static async Task<string?> ValidateSchemePostingMethodChangeSafetyAsync(
            AppDbContext context,
            int fdSchemeId,
            string? oldMethod,
            string? newMethod,
            int? oldLiabilityLedgerId = null,
            int? newLiabilityLedgerId = null,
            int? oldPayableLedgerId = null,
            int? newPayableLedgerId = null)
        {
            bool wasCompound = IsCompoundCapitalizedMethod(oldMethod);
            bool willBeCompound = IsCompoundCapitalizedMethod(newMethod);
            bool methodFlipped = wasCompound != willBeCompound;
            bool ledgerMappingChanged =
                (oldLiabilityLedgerId.HasValue && newLiabilityLedgerId.HasValue && oldLiabilityLedgerId != newLiabilityLedgerId) ||
                (oldPayableLedgerId.HasValue && newPayableLedgerId.HasValue && oldPayableLedgerId != newPayableLedgerId);

            if (!methodFlipped && !ledgerMappingChanged)
            {
                return null;
            }

            if (ledgerMappingChanged)
            {
                bool hasAnyLegacyAccounts = await context.FdAccounts
                    .AsNoTracking()
                    .AnyAsync(a => a.FdSchemeID == fdSchemeId && a.IsLegacyAccount && (a.DepositAmount > 0m || a.LegacyAccruedInt > 0m));
                if (hasAnyLegacyAccounts)
                {
                    string? freezeErr = await BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(context);
                    if (!string.IsNullOrEmpty(freezeErr))
                    {
                        return "या संस्थेची ३१/०३ आरंभिक शिल्लक लॉक (Freeze) केलेली आहे. मुदत ठेव योजनेचे ताळेबंद लेजर बदलण्यापूर्वी कृपया प्रथम 'आरंभिक शिल्लक अनलॉक' करा, जेणेकरून ताळेबंद आणि FD अहवाल १००% जुळलेले राहतील.";
                    }
                }
            }

            if (!methodFlipped)
            {
                return null;
            }

            var legacyWithInt = await context.FdAccounts
                .AsNoTracking()
                .Where(a => a.FdSchemeID == fdSchemeId && a.IsLegacyAccount && a.LegacyAccruedInt > 0m)
                .Select(a => new
                {
                    a.FdAccountID,
                    a.AccountNo,
                    a.ReceiptNo,
                    a.LegacyAccountNumber,
                    a.DepositAmount,
                    a.LegacyAccruedInt,
                    a.Status,
                    SchemeLiabId = a.FdScheme != null ? a.FdScheme.FdLiabilityLedgerID : null
                })
                .ToListAsync();

            if (legacyWithInt.Count == 0)
            {
                return null;
            }

            // 1. Opening Balance Freeze Lock Guard: prevent silent GL desync when 31/03 OB is locked
            string? obFreezeError = await BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(context);
            if (!string.IsNullOrEmpty(obFreezeError))
            {
                return "या संस्थेची ३१/०३ आरंभिक शिल्लक लॉक (Freeze) केलेली आहे. योजनेची 'व्याज मोजणी पद्धत' बदलल्यास ३१/०३ संचित व्याज मुद्दल लेजर व देणे व्याज तरतूद लेजर दरम्यान वर्ग होते; कृपया प्रथम 'आरंभिक शिल्लक अनलॉक' करा आणि मग हा बदल सेव्ह करा.";
            }

            // 2. Smart Voucher-Aware Closure / Renewal Check:
            // Inspect actual closure/renewal vouchers instead of blindly blocking all closed legacy accounts.
            // If switching On Interest -> On Principal and closed accounts debited ONLY DepositAmount from FdLiabilityLedgerID
            // (already closed under On Principal accounting, e.g. Yadrav FD002), allow the change with zero unnecessary reversals!
            var closedCandidates = legacyWithInt
                .Where(a => !FdDepositQueryHelper.IsLiveDepositStatus(a.Status))
                .ToList();

            if (closedCandidates.Count > 0)
            {
                string[] closureTxTypes =
                {
                    "Close", "Matured_Close", "Premature_Close", "PrematureClose",
                    "Maturity", "Closure", "Payout", "Renewal"
                };

                var closedIds = closedCandidates.Select(c => c.FdAccountID).ToList();
                var closeTxs = await context.FdTransactions
                    .AsNoTracking()
                    .Include(t => t.Voucher)
                        .ThenInclude(v => v!.VoucherDetails)
                    .Where(t => closedIds.Contains(t.FdAccountID) &&
                                t.TransactionType != null &&
                                closureTxTypes.Contains(t.TransactionType))
                    .ToListAsync();

                var accNoById = closedCandidates.ToDictionary(c => c.FdAccountID, c => c.AccountNo ?? string.Empty);
                var hijackedIds = closeTxs
                    .Where(t => t.Voucher == null || FdInterestSettlementHelper.IsOpeningMigrationVoucherNo(t.Voucher.VoucherNo, t.Voucher.VoucherType))
                    .Select(t => t.FdAccountID)
                    .Distinct()
                    .ToList();
                var fallbackClosures = await FdOpeningQueryHelper.ResolveFallbackClosureVouchersByAccountAsync(context, hijackedIds, accNoById);

                var txsByAccount = closeTxs.GroupBy(t => t.FdAccountID).ToDictionary(g => g.Key, g => g.ToList());

                foreach (var closedAcc in closedCandidates)
                {
                    string dispNo = !string.IsNullOrWhiteSpace(closedAcc.LegacyAccountNumber)
                        ? closedAcc.LegacyAccountNumber
                        : (closedAcc.ReceiptNo ?? closedAcc.AccountNo);

                    int effLiabId = oldLiabilityLedgerId ?? closedAcc.SchemeLiabId ?? newLiabilityLedgerId ?? 0;

                    if (txsByAccount.TryGetValue(closedAcc.FdAccountID, out var accCloseTxs))
                    {
                        var validVouchers = accCloseTxs
                            .Select(t => (t.Voucher != null && !FdInterestSettlementHelper.IsOpeningMigrationVoucherNo(t.Voucher.VoucherNo, t.Voucher.VoucherType))
                                ? t.Voucher
                                : (fallbackClosures.TryGetValue(closedAcc.FdAccountID, out var fb) ? fb : null))
                            .Where(v => v != null &&
                                        !string.Equals(v.Status, "Rejected", StringComparison.OrdinalIgnoreCase) &&
                                        !string.Equals(v.Status, "Cancelled", StringComparison.OrdinalIgnoreCase))
                            .ToList();

                        // 2a. Pending closure voucher must be passed or rejected first
                        var pendingCloseVch = validVouchers.FirstOrDefault(v => v != null && FdOpeningQueryHelper.IsNonApprovedVoucherStatus(v.Status));
                        if (pendingCloseVch != null)
                        {
                            return $"या योजनेतील जुनी मुदत ठेव पावती क्र. '{dispNo}' ({closedAcc.AccountNo}) चे क्लोजर/नूतनीकरण व्हाउचर क्र. '{pendingCloseVch.VoucherNo}' (दि. {pendingCloseVch.VoucherDate:dd/MM/yyyy}) सध्या 'Pending (प्रलंबित)' स्थितीत आहे. कृपया प्रथम 'व्हाउचर पासिंग' मध्ये ('सर्व तारखा पहा' टिक करून) ते पास किंवा नामंजूर करा आणि मगच 'व्याज मोजणी पद्धत' बदला.";
                        }

                        // 2b. When switching On Interest -> On Principal:
                        // Block ONLY if an approved closure voucher genuinely debited DepositAmount + LegacyAccruedInt from FdLiabilityLedgerID
                        if (wasCompound && !willBeCompound && effLiabId > 0 && validVouchers.Count > 0)
                        {
                            decimal maxLiabDr = 0m;
                            Voucher? compoundCloseVch = null;
                            foreach (var vch in validVouchers)
                            {
                                if (vch?.VoucherDetails == null) continue;
                                decimal dr = vch.VoucherDetails
                                    .Where(vd => vd.LedgerID == effLiabId && vd.DrCr == "Dr")
                                    .Sum(vd => vd.Amount);
                                if (dr > maxLiabDr)
                                {
                                    maxLiabDr = dr;
                                    compoundCloseVch = vch;
                                }
                            }

                            if (maxLiabDr >= closedAcc.DepositAmount + closedAcc.LegacyAccruedInt - 0.01m)
                            {
                                string vchRef = compoundCloseVch != null ? $" (व्हाउचर क्र. '{compoundCloseVch.VoucherNo}')" : string.Empty;
                                return $"या योजनेतील जुनी मुदत ठेव पावती क्र. '{dispNo}' ({closedAcc.AccountNo}) चक्रवाढ व्याजासह मुद्दल लेजरमधून मोडली गेली आहे{vchRef}. ताळेबंद तफावत टाळण्यासाठी प्रथम संबंधित क्लोजर व्हाउचर रिव्हर्स करा किंवा नवीन योजना तयार करा.";
                            }
                        }
                    }
                }
            }

            // 3. Live / Pending Interest Accrual & Capitalization Voucher Check (ignoring deleted/Rejected/Cancelled vouchers)
            var legacyIds = legacyWithInt.Select(x => x.FdAccountID).ToList();
            var accrualCandidates = await context.FdInterestAccruals
                .AsNoTracking()
                .Where(ia => legacyIds.Contains(ia.FdAccountID) && ia.IsPosted && ia.VoucherID > 0)
                .Select(ia => new { ia.FdAccountID, ia.VoucherID })
                .ToListAsync();

            if (accrualCandidates.Count > 0)
            {
                var accVchIds = accrualCandidates.Select(x => x.VoucherID).Distinct().ToList();
                var liveAccVouchers = await context.Vouchers
                    .AsNoTracking()
                    .Where(v => accVchIds.Contains(v.VoucherID))
                    .Select(v => new { v.VoucherID, v.VoucherNo, v.VoucherType, v.VoucherDate, v.Status })
                    .ToDictionaryAsync(v => v.VoucherID);

                foreach (var cand in accrualCandidates)
                {
                    if (!liveAccVouchers.TryGetValue(cand.VoucherID, out var vch)) continue;
                    if (string.Equals(vch.Status, "Rejected", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(vch.Status, "Cancelled", StringComparison.OrdinalIgnoreCase))
                    {
                        continue;
                    }
                    if (FdInterestSettlementHelper.IsOpeningMigrationVoucherNo(vch.VoucherNo, vch.VoucherType) ||
                        FdInterestSettlementHelper.IsClosureOrRenewalVoucherNo(vch.VoucherNo))
                    {
                        continue;
                    }

                    var matched = legacyWithInt.First(x => x.FdAccountID == cand.FdAccountID);
                    string dispNo = !string.IsNullOrWhiteSpace(matched.LegacyAccountNumber)
                        ? matched.LegacyAccountNumber
                        : (matched.ReceiptNo ?? matched.AccountNo);

                    bool isPendingAccrual = FdOpeningQueryHelper.IsNonApprovedVoucherStatus(vch.Status);
                    if (isPendingAccrual)
                    {
                        return $"या योजनेतील पावती क्र. '{dispNo}' ({matched.AccountNo}) वर प्रलंबित व्याज व्हाउचर क्र. '{vch.VoucherNo}' (दि. {vch.VoucherDate:dd/MM/yyyy}, स्थिती: Pending) अस्तित्वात आहे. कृपया प्रथम 'व्हाउचर पासिंग' मध्ये ('सर्व तारखा पहा' टिक करून) हे प्रलंबित व्हाउचर नामंजूर/डिलीट करा आणि मगच 'व्याज मोजणी पद्धत' बदला.";
                    }

                    return $"या योजनेतील पावती क्र. '{dispNo}' ({matched.AccountNo}) वर मंजूर व्याज व्हाउचर क्र. '{vch.VoucherNo}' (दि. {vch.VoucherDate:dd/MM/yyyy}, स्थिती: Approved) पोस्ट झालेले आहे. कृपया प्रथम ते व्हाउचर अन-पास/रिव्हर्स करा आणि मगच 'व्याज मोजणी पद्धत' बदला.";
                }
            }

            return null;
        }

        /// <summary>
        /// Updates JV-FD-OP-* opening vouchers and FdTransactions for all legacy accounts (both active/matured and
        /// historical post-cutoff closed accounts honoring their actual closure GL split) under a scheme when its
        /// InterestPostingMethod or mapped GL ledgers change, keeping FD Khatavani & all reports 100% consistent.
        /// </summary>
        public static async Task SyncSchemeLegacyOpeningVouchersAndTransactionsAsync(
            AppDbContext context,
            FdScheme scheme)
        {
            if (scheme == null || scheme.FdSchemeID <= 0) return;

            bool schemeIsCompound = IsCompoundCapitalizedScheme(scheme);

            var legacyAccounts = await context.FdAccounts
                .Where(a => a.FdSchemeID == scheme.FdSchemeID && a.IsLegacyAccount)
                .ToListAsync();

            if (legacyAccounts.Count == 0) return;

            int liabilityLedgerId = scheme.FdLiabilityLedgerID ?? 0;

            // Compute closed-account liability debits so any On-Principal-closed receipt stays Accrual/DepositAmount
            // even if scheme is On Interest, matching SyncAllFdOpeningBalancesAsync & FdOpeningQueryHelper 1-to-1
            var nonLiveIds = legacyAccounts
                .Where(a => !FdDepositQueryHelper.IsLiveDepositStatus(a.Status))
                .Select(a => a.FdAccountID)
                .ToList();
            var closedLiabDebitsByAcc = new Dictionary<int, decimal>();
            if (nonLiveIds.Count > 0 && liabilityLedgerId > 0)
            {
                string[] closureTxTypes =
                {
                    "Close", "Matured_Close", "Premature_Close", "PrematureClose",
                    "Maturity", "Closure", "Payout", "Renewal"
                };
                var closeTxs = await context.FdTransactions
                    .AsNoTracking()
                    .Include(t => t.Voucher)
                        .ThenInclude(v => v!.VoucherDetails)
                    .Where(t => nonLiveIds.Contains(t.FdAccountID) &&
                                t.TransactionType != null &&
                                closureTxTypes.Contains(t.TransactionType))
                    .ToListAsync();
                var accNoMap = legacyAccounts.ToDictionary(a => a.FdAccountID, a => a.AccountNo ?? string.Empty);
                var hijacked = closeTxs
                    .Where(t => t.Voucher == null || FdInterestSettlementHelper.IsOpeningMigrationVoucherNo(t.Voucher.VoucherNo, t.Voucher.VoucherType))
                    .Select(t => t.FdAccountID)
                    .Distinct()
                    .ToList();
                var fbClosures = await FdOpeningQueryHelper.ResolveFallbackClosureVouchersByAccountAsync(context, hijacked, accNoMap);

                foreach (var tx in closeTxs)
                {
                    Voucher? effVch = (tx.Voucher != null && !FdInterestSettlementHelper.IsOpeningMigrationVoucherNo(tx.Voucher.VoucherNo, tx.Voucher.VoucherType))
                        ? tx.Voucher
                        : (fbClosures.TryGetValue(tx.FdAccountID, out var fb) ? fb : null);
                    if (effVch?.VoucherDetails == null || FdOpeningQueryHelper.IsNonApprovedVoucherStatus(effVch.Status))
                        continue;
                    decimal dr = effVch.VoucherDetails
                        .Where(vd => vd.LedgerID == liabilityLedgerId && vd.DrCr == "Dr")
                        .Sum(vd => vd.Amount);
                    if (!closedLiabDebitsByAcc.TryGetValue(tx.FdAccountID, out decimal prevDr) || dr > prevDr)
                        closedLiabDebitsByAcc[tx.FdAccountID] = dr;
                }
            }

            var migrationLedger = await context.Ledgers
                .AsNoTracking()
                .FirstOrDefaultAsync(l =>
                    l.AccountType == "Migration" ||
                    (l.LedgerName != null && l.LedgerName.Contains("आरंभिक शिल्लक स्थलांतर")) ||
                    l.LedgerID == 412);
            int migrationLedgerId = migrationLedger?.LedgerID ?? 412;

            var voucherNos = legacyAccounts
                .Where(a => !string.IsNullOrWhiteSpace(a.AccountNo))
                .Select(a => $"JV-FD-OP-{a.AccountNo}")
                .Distinct()
                .ToList();

            var opVouchers = voucherNos.Count > 0
                ? await context.Vouchers
                    .Include(v => v.VoucherDetails)
                    .Where(v => voucherNos.Contains(v.VoucherNo))
                    .ToDictionaryAsync(v => v.VoucherNo)
                : new Dictionary<string, Voucher>();

            var accIds = legacyAccounts.Select(a => a.FdAccountID).ToList();
            var allTxs = await context.FdTransactions
                .Where(t => accIds.Contains(t.FdAccountID))
                .ToListAsync();

            foreach (var acc in legacyAccounts)
            {
                bool acctIsCompound = schemeIsCompound;
                if (acctIsCompound &&
                    !FdDepositQueryHelper.IsLiveDepositStatus(acc.Status) &&
                    acc.LegacyAccruedInt > 0m &&
                    closedLiabDebitsByAcc.TryGetValue(acc.FdAccountID, out decimal closedDr) &&
                    closedDr < acc.DepositAmount + acc.LegacyAccruedInt - 0.01m)
                {
                    acctIsCompound = false;
                }

                string expectedIntTxType = acctIsCompound ? "Interest_Capitalized" : "Accrual";
                string opVoucherNo = $"JV-FD-OP-{acc.AccountNo}";
                opVouchers.TryGetValue(opVoucherNo, out var opVoucher);

                decimal expectedVoucherLiabilityAmt = acctIsCompound
                    ? acc.DepositAmount + acc.LegacyAccruedInt
                    : acc.DepositAmount;

                if (opVoucher != null)
                {
                    opVoucher.TotalAmount = expectedVoucherLiabilityAmt;
                    if (opVoucher.VoucherDetails != null)
                    {
                        foreach (var vd in opVoucher.VoucherDetails)
                        {
                            if (vd.DrCr == "Dr" && vd.LedgerID == migrationLedgerId)
                            {
                                vd.Amount = expectedVoucherLiabilityAmt;
                            }
                            else if (vd.DrCr == "Cr")
                            {
                                if (liabilityLedgerId > 0) vd.LedgerID = liabilityLedgerId;
                                vd.Amount = expectedVoucherLiabilityAmt;
                            }
                        }
                    }
                }

                var accTxs = allTxs
                    .Where(t => t.FdAccountID == acc.FdAccountID &&
                                (opVoucher == null || t.VoucherID == opVoucher.VoucherID || t.VoucherID == 0))
                    .ToList();

                var intTx = accTxs.FirstOrDefault(t =>
                    t.TransactionType == "Accrual" || t.TransactionType == "Interest_Capitalized");

                if (acc.LegacyAccruedInt > 0m)
                {
                    if (intTx != null)
                    {
                        intTx.TransactionType = expectedIntTxType;
                        intTx.Amount = acc.LegacyAccruedInt;
                        intTx.TransactionDate = acc.LastInterestPostingDate ?? acc.OpeningDate;
                    }
                    else if (opVoucher != null)
                    {
                        context.FdTransactions.Add(new FdTransaction
                        {
                            BranchID = acc.BranchID,
                            FdAccountID = acc.FdAccountID,
                            VoucherID = opVoucher.VoucherID,
                            TransactionDate = acc.LastInterestPostingDate ?? acc.OpeningDate,
                            TransactionType = expectedIntTxType,
                            DebitCredit = "Cr",
                            Amount = acc.LegacyAccruedInt,
                            CreatedBy = acc.CreatedBy > 0 ? acc.CreatedBy : 1
                        });
                    }
                }
                else if (intTx != null)
                {
                    context.FdTransactions.Remove(intTx);
                }
            }

            await context.SaveChangesAsync();
        }

        public static async Task<FdOpeningBalanceSyncResult> SyncAllFdOpeningBalancesAsync(AppDbContext context)
        {
            var initialFy = await context.FinancialYears
                .AsNoTracking()
                .OrderBy(fy => fy.StartDate)
                .ThenBy(fy => fy.FinancialYearID)
                .FirstOrDefaultAsync();
            DateTime? baselineFyStart = initialFy?.StartDate.Date;

            var allLegacyCandidates = await context.FdAccounts
                .Include(a => a.FdScheme)
                .Where(a => a.IsLegacyAccount)
                .ToListAsync();

            // Include Active/Matured legacy accounts PLUS legacy accounts that were open on baselineFyStart
            // and closed/renewed during or after baselineFyStart (so post-FY-start closure debits don't drive OB negative).
            var nonLiveLegacyIds = allLegacyCandidates
                .Where(a => a.Status != "Active" && a.Status != "Matured")
                .Select(a => a.FdAccountID)
                .ToList();

            var closedAfterBaselineIds = new HashSet<int>();
            var closedLiabilityDebitsByAccount = new Dictionary<int, decimal>();
            if (nonLiveLegacyIds.Count > 0 && baselineFyStart.HasValue)
            {
                string[] closureTxTypes =
                {
                    "Close", "Matured_Close", "Premature_Close", "PrematureClose",
                    "Maturity", "Closure", "Payout", "Renewal"
                };

                var closeTxs = await context.FdTransactions
                    .AsNoTracking()
                    .Include(t => t.Voucher)
                        .ThenInclude(v => v!.VoucherDetails)
                    .Where(t => nonLiveLegacyIds.Contains(t.FdAccountID) &&
                                t.TransactionType != null &&
                                closureTxTypes.Contains(t.TransactionType))
                    .ToListAsync();

                var accNoById = allLegacyCandidates.ToDictionary(a => a.FdAccountID, a => a.AccountNo ?? string.Empty);
                var hijackedIds = closeTxs
                    .Where(t => t.Voucher == null || FdInterestSettlementHelper.IsOpeningMigrationVoucherNo(t.Voucher.VoucherNo, t.Voucher.VoucherType))
                    .Select(t => t.FdAccountID)
                    .Distinct()
                    .ToList();
                var fbClosureByAcc = await FdOpeningQueryHelper.ResolveFallbackClosureVouchersByAccountAsync(context, hijackedIds, accNoById);

                foreach (var tx in closeTxs)
                {
                    Voucher? effVch = (tx.Voucher != null && !FdInterestSettlementHelper.IsOpeningMigrationVoucherNo(tx.Voucher.VoucherNo, tx.Voucher.VoucherType))
                        ? tx.Voucher
                        : (fbClosureByAcc.TryGetValue(tx.FdAccountID, out var fb) ? fb : null);

                    if (effVch != null &&
                        (string.Equals(effVch.Status, "Rejected", StringComparison.OrdinalIgnoreCase) ||
                         string.Equals(effVch.Status, "Cancelled", StringComparison.OrdinalIgnoreCase)))
                    {
                        continue;
                    }

                    DateTime effExitDate = effVch != null ? effVch.VoucherDate.Date : tx.TransactionDate.Date;
                    bool isPendingClose = effVch != null && FdOpeningQueryHelper.IsNonApprovedVoucherStatus(effVch.Status);
                    if (!isPendingClose && effExitDate < baselineFyStart.Value)
                    {
                        continue;
                    }

                    closedAfterBaselineIds.Add(tx.FdAccountID);
                    var accCandidate = allLegacyCandidates.FirstOrDefault(a => a.FdAccountID == tx.FdAccountID);
                    int liabLedgerId = accCandidate?.FdScheme?.FdLiabilityLedgerID ?? 0;
                    if (liabLedgerId > 0 && effVch?.VoucherDetails != null && !isPendingClose)
                    {
                        decimal drOnLiab = effVch.VoucherDetails
                            .Where(vd => vd.LedgerID == liabLedgerId && vd.DrCr == "Dr")
                            .Sum(vd => vd.Amount);
                        if (!closedLiabilityDebitsByAccount.TryGetValue(tx.FdAccountID, out decimal prevDr) || drOnLiab > prevDr)
                        {
                            closedLiabilityDebitsByAccount[tx.FdAccountID] = drOnLiab;
                        }
                    }
                }
            }

            var legacyAccounts = allLegacyCandidates
                .Where(a => a.Status == "Active" ||
                            a.Status == "Matured" ||
                            closedAfterBaselineIds.Contains(a.FdAccountID))
                .ToList();

            var schemes = await context.FdSchemes.ToListAsync();
            var allLedgers = await context.Ledgers.ToListAsync();
            var allCustObs = await context.CustomerOpeningBalances.ToListAsync();
            var allMemObs = await context.MemberOpeningBalances.ToListAsync();
            var allMembers = await context.Members.Where(m => m.CustomerID.HasValue).ToListAsync();
            var memberByCustId = allMembers
                .GroupBy(m => m.CustomerID!.Value)
                .ToDictionary(g => g.Key, g => g.First());

            var affectedLedgerIds = new HashSet<int>();
            decimal totalDepositsSynced = 0m;
            decimal totalCapitalizedInterestSynced = 0m;
            decimal totalAccruedProvisionSynced = 0m;

            var schemeById = schemes.ToDictionary(s => s.FdSchemeID);
            var schemeLiabilityMap = new Dictionary<int, Ledger>();
            var schemePayableMap = new Dictionary<int, Ledger>();

            foreach (var scheme in schemes)
            {
                Ledger? liabilityLedger = null;
                if (scheme.FdLiabilityLedgerID.HasValue && scheme.FdLiabilityLedgerID.Value > 0)
                {
                    liabilityLedger = allLedgers.FirstOrDefault(l => l.LedgerID == scheme.FdLiabilityLedgerID.Value);
                }
                if (liabilityLedger == null)
                {
                    liabilityLedger = allLedgers.FirstOrDefault(l =>
                        (l.LedgerName != null && l.LedgerName.Trim() == scheme.SchemeName.Trim()) ||
                        (l.LedgerName != null && (l.LedgerName.Contains("मुदत बंद ठेव") || l.LedgerName.Contains("मुदत ठेव") || l.LedgerName.Contains("दामदुप्पट ठेव"))) ||
                        (l.AccountType == "FD" || l.AccountType == "FixedDeposit"));

                    if (liabilityLedger != null && (!scheme.FdLiabilityLedgerID.HasValue || scheme.FdLiabilityLedgerID == 0))
                    {
                        scheme.FdLiabilityLedgerID = liabilityLedger.LedgerID;
                        context.Entry(scheme).State = EntityState.Modified;
                    }
                }
                if (liabilityLedger != null)
                {
                    schemeLiabilityMap[scheme.FdSchemeID] = liabilityLedger;
                    affectedLedgerIds.Add(liabilityLedger.LedgerID);
                }

                Ledger? payableLedger = null;
                if (scheme.InterestPayableLedgerID.HasValue && scheme.InterestPayableLedgerID.Value > 0)
                {
                    payableLedger = allLedgers.FirstOrDefault(l => l.LedgerID == scheme.InterestPayableLedgerID.Value);
                }
                if (payableLedger == null)
                {
                    payableLedger = allLedgers.FirstOrDefault(l =>
                        l.LedgerName != null && (
                            l.LedgerName.Contains("देणे मुदत") ||
                            (l.LedgerName.Contains("देणे") && l.LedgerName.Contains("ठेव") && l.LedgerName.Contains("व्याज")) ||
                            l.LedgerName.Contains("देणे सभासद ठेव व्याज") ||
                            l.LedgerName.Contains("देय व्याज") ||
                            l.LedgerName.ToLower().Contains("interest payable")));

                    if (payableLedger != null && (!scheme.InterestPayableLedgerID.HasValue || scheme.InterestPayableLedgerID == 0))
                    {
                        scheme.InterestPayableLedgerID = payableLedger.LedgerID;
                        context.Entry(scheme).State = EntityState.Modified;
                    }
                }
                if (payableLedger != null)
                {
                    schemePayableMap[scheme.FdSchemeID] = payableLedger;
                    affectedLedgerIds.Add(payableLedger.LedgerID);
                }
            }

            // Compute exact per-(LedgerID, CustomerID, BranchID) opening credit totals according to scheme.InterestPostingMethod
            var desiredCreditsByLedgerCustomerBranch = new Dictionary<(int LedgerId, int CustomerId, int BranchId), decimal>();

            foreach (var acc in legacyAccounts)
            {
                int accBranchId = acc.BranchID > 0 ? acc.BranchID : 1;
                schemeById.TryGetValue(acc.FdSchemeID, out var schemeObj);
                schemeObj ??= acc.FdScheme;
                bool isCompound = IsCompoundCapitalizedScheme(schemeObj);

                // If an account was already closed in the current FY under pre-v2.6.50 logic where only DepositAmount
                // was debited from FdLiabilityLedgerID, preserve its historical split so neither ledger goes negative.
                if (isCompound &&
                    acc.Status != "Active" &&
                    acc.Status != "Matured" &&
                    acc.LegacyAccruedInt > 0m &&
                    closedLiabilityDebitsByAccount.TryGetValue(acc.FdAccountID, out decimal closedLiabDr) &&
                    closedLiabDr < acc.DepositAmount + acc.LegacyAccruedInt - 0.01m)
                {
                    isCompound = false;
                }

                if (schemeLiabilityMap.TryGetValue(acc.FdSchemeID, out var liabLedger))
                {
                    decimal principalPart = acc.DepositAmount;
                    decimal capIntPart = isCompound ? Math.Max(0m, acc.LegacyAccruedInt) : 0m;
                    decimal liabContribution = principalPart + capIntPart;

                    totalDepositsSynced += principalPart;
                    totalCapitalizedInterestSynced += capIntPart;

                    if (liabContribution > 0m)
                    {
                        var key = (liabLedger.LedgerID, acc.CustomerID, accBranchId);
                        desiredCreditsByLedgerCustomerBranch.TryGetValue(key, out decimal prev);
                        desiredCreditsByLedgerCustomerBranch[key] = prev + liabContribution;
                    }
                }

                if (!isCompound && acc.LegacyAccruedInt > 0m && schemePayableMap.TryGetValue(acc.FdSchemeID, out var payLedger))
                {
                    totalAccruedProvisionSynced += acc.LegacyAccruedInt;
                    var key = (payLedger.LedgerID, acc.CustomerID, accBranchId);
                    desiredCreditsByLedgerCustomerBranch.TryGetValue(key, out decimal prev);
                    desiredCreditsByLedgerCustomerBranch[key] = prev + acc.LegacyAccruedInt;
                }
            }

            // Identify non-FD deposit ledgers & customers so dedicated FD ledgers safely claim & deduplicate
            // legacy pre-v2.6 'CustomerOpeningBalance' default-tagged rows without touching Saving/RD/Pigmy rows.
            var nonFdMappedLedgerIds = new HashSet<int>();
            var savingSettingLedgers = await context.SavingInterestSettings.AsNoTracking()
                .Select(s => s.SavingLiabilityLedgerID ?? s.LedgerID ?? 0)
                .Where(id => id > 0)
                .Distinct()
                .ToListAsync();
            foreach (var id in savingSettingLedgers) nonFdMappedLedgerIds.Add(id);

            var savingAccountLedgers = await context.SavingAccountMasters.AsNoTracking()
                .Where(s => s.IsLegacyAccount && s.LedgerID > 0)
                .Select(s => s.LedgerID)
                .Distinct()
                .ToListAsync();
            foreach (var id in savingAccountLedgers) nonFdMappedLedgerIds.Add(id);

            var rdSchemeLedgers = await context.RdSchemes.AsNoTracking()
                .Select(s => new { s.RdLiabilityLedgerID, s.InterestPayableLedgerID })
                .ToListAsync();
            foreach (var r in rdSchemeLedgers)
            {
                if (r.RdLiabilityLedgerID.HasValue && r.RdLiabilityLedgerID.Value > 0) nonFdMappedLedgerIds.Add(r.RdLiabilityLedgerID.Value);
                if (r.InterestPayableLedgerID.HasValue && r.InterestPayableLedgerID.Value > 0) nonFdMappedLedgerIds.Add(r.InterestPayableLedgerID.Value);
            }

            var pigmySchemeLedgers = await context.PigmySchemes.AsNoTracking()
                .Select(p => new { p.PigmyLiabilityLedgerID, p.InterestPayableLedgerID })
                .ToListAsync();
            foreach (var p in pigmySchemeLedgers)
            {
                if (p.PigmyLiabilityLedgerID.HasValue && p.PigmyLiabilityLedgerID.Value > 0) nonFdMappedLedgerIds.Add(p.PigmyLiabilityLedgerID.Value);
                if (p.InterestPayableLedgerID.HasValue && p.InterestPayableLedgerID.Value > 0) nonFdMappedLedgerIds.Add(p.InterestPayableLedgerID.Value);
            }

            var allFdCustomerIds = allLegacyCandidates.Select(a => a.CustomerID).ToHashSet();
            var nonFdLegacyCustomerIds = new HashSet<int>();
            var rdCustIds = await context.RdAccounts.AsNoTracking().Where(r => r.IsLegacyAccount).Select(r => r.CustomerID).Distinct().ToListAsync();
            foreach (var cid in rdCustIds) nonFdLegacyCustomerIds.Add(cid);
            var savCustIds = await context.SavingAccountMasters.AsNoTracking().Where(s => s.IsLegacyAccount).Select(s => s.CustomerID).Distinct().ToListAsync();
            foreach (var cid in savCustIds) nonFdLegacyCustomerIds.Add(cid);

            bool IsClaimableByFd(CustomerOpeningBalance c, int lId)
            {
                if (string.IsNullOrWhiteSpace(c.SourceModule) ||
                    string.Equals(c.SourceModule, "FD", StringComparison.OrdinalIgnoreCase))
                {
                    return true;
                }

                if (string.Equals(c.SourceModule, "CustomerOpeningBalance", StringComparison.OrdinalIgnoreCase))
                {
                    if (!nonFdMappedLedgerIds.Contains(lId))
                    {
                        return true;
                    }

                    if (allFdCustomerIds.Contains(c.CustomerID) && !nonFdLegacyCustomerIds.Contains(c.CustomerID))
                    {
                        return true;
                    }
                }

                return false;
            }

            var zeroedLedgersFromStalePurge = new HashSet<int>();

            // Reconcile CustomerOpeningBalances & MemberOpeningBalances for every affected FD Liability & Payable Ledger
            foreach (int ledgerId in affectedLedgerIds)
            {
                var desiredForLedger = desiredCreditsByLedgerCustomerBranch
                    .Where(kv => kv.Key.LedgerId == ledgerId && kv.Value > 0m)
                    .ToDictionary(
                        kv => (kv.Key.CustomerId, kv.Key.BranchId),
                        kv => Math.Round(kv.Value, 2, MidpointRounding.AwayFromZero));

                var activeCustBranchKeysForLedger = desiredForLedger.Keys.ToHashSet();
                var activeCustIdsForLedger = desiredForLedger.Keys.Select(k => k.CustomerId).ToHashSet();

                // 1. Purge stale/orphan FD (and legacy default-tagged FD) CustomerOpeningBalances for this Ledger
                var staleCustObs = allCustObs
                    .Where(c => c.LedgerID == ledgerId &&
                                IsClaimableByFd(c, ledgerId) &&
                                !activeCustBranchKeysForLedger.Contains((c.CustomerID, c.BranchID ?? 1)))
                    .ToList();
                if (staleCustObs.Count > 0)
                {
                    context.CustomerOpeningBalances.RemoveRange(staleCustObs);
                    foreach (var o in staleCustObs) allCustObs.Remove(o);
                    if (desiredForLedger.Count == 0 && !allCustObs.Any(c => c.LedgerID == ledgerId))
                    {
                        zeroedLedgersFromStalePurge.Add(ledgerId);
                    }
                }

                // 2. Purge stale/orphan MemberOpeningBalances for this Ledger (only when no non-FD CustomerOpeningBalance remains)
                var remainingNonFdCustIds = allCustObs
                    .Where(c => c.LedgerID == ledgerId && !IsClaimableByFd(c, ledgerId))
                    .Select(c => c.CustomerID)
                    .ToHashSet();

                var staleMemObs = allMemObs
                    .Where(m => m.LedgerID == ledgerId &&
                                (!m.CustomerID.HasValue ||
                                 (!activeCustIdsForLedger.Contains(m.CustomerID.Value) && !remainingNonFdCustIds.Contains(m.CustomerID.Value))))
                    .ToList();
                if (staleMemObs.Count > 0)
                {
                    context.MemberOpeningBalances.RemoveRange(staleMemObs);
                    foreach (var o in staleMemObs) allMemObs.Remove(o);
                }

                // 3. Upsert exact CustomerOpeningBalances per (CustomerID, BranchID) scoped to SourceModule == "FD"
                //    and collapse any co-existing legacy 'CustomerOpeningBalance' + 'FD' duplicate pairs.
                foreach (var (key, targetCrAmount) in desiredForLedger)
                {
                    int custId = key.CustomerId;
                    int branchId = key.BranchId;
                    var matchingCustObs = allCustObs
                        .Where(c => c.CustomerID == custId &&
                                    c.LedgerID == ledgerId &&
                                    IsClaimableByFd(c, ledgerId) &&
                                    (!c.BranchID.HasValue || c.BranchID.Value == branchId))
                        .OrderByDescending(c => string.Equals(c.SourceModule, "FD", StringComparison.OrdinalIgnoreCase))
                        .ThenBy(c => c.CustomerOpeningBalanceID)
                        .ToList();

                    if (matchingCustObs.Count > 0)
                    {
                        var custOb = matchingCustObs[0];
                        custOb.Amount = targetCrAmount;
                        custOb.BalanceType = "Cr";
                        custOb.SourceModule = "FD";
                        custOb.BranchID = branchId;
                        custOb.UpdatedOn = DateTime.Now;
                        context.Entry(custOb).State = EntityState.Modified;

                        if (matchingCustObs.Count > 1)
                        {
                            var duplicates = matchingCustObs.Skip(1).ToList();
                            context.CustomerOpeningBalances.RemoveRange(duplicates);
                            foreach (var dup in duplicates) allCustObs.Remove(dup);
                        }
                    }
                    else
                    {
                        var newOb = new CustomerOpeningBalance
                        {
                            CustomerID = custId,
                            LedgerID = ledgerId,
                            BranchID = branchId,
                            Amount = targetCrAmount,
                            BalanceType = "Cr",
                            SourceModule = "FD",
                            CreatedBy = 1,
                            CreatedOn = DateTime.Now
                        };
                        context.CustomerOpeningBalances.Add(newOb);
                        allCustObs.Add(newOb);
                    }
                }

                // 4. Upsert MemberOpeningBalances per Customer (aggregated across branches for member display)
                foreach (var custGrp in desiredForLedger.GroupBy(kv => kv.Key.CustomerId))
                {
                    int custId = custGrp.Key;
                    decimal custTotalCr = Math.Round(custGrp.Sum(x => x.Value), 2, MidpointRounding.AwayFromZero);
                    int primaryBranchId = custGrp.Select(x => x.Key.BranchId).FirstOrDefault();
                    if (primaryBranchId <= 0) primaryBranchId = 1;

                    if (memberByCustId.TryGetValue(custId, out var mem))
                    {
                        var memOb = allMemObs.FirstOrDefault(m => m.MemberID == mem.MemberID && m.LedgerID == ledgerId);
                        if (memOb != null)
                        {
                            memOb.Amount = custTotalCr;
                            memOb.BalanceType = "Cr";
                            memOb.BranchID = primaryBranchId;
                            memOb.UpdatedOn = DateTime.Now;
                            context.Entry(memOb).State = EntityState.Modified;
                        }
                        else
                        {
                            var newMemOb = new MemberOpeningBalance
                            {
                                MemberID = mem.MemberID,
                                CustomerID = custId,
                                LedgerID = ledgerId,
                                BranchID = primaryBranchId,
                                Amount = custTotalCr,
                                BalanceType = "Cr",
                                CreatedBy = 1,
                                CreatedOn = DateTime.Now
                            };
                            context.MemberOpeningBalances.Add(newMemOb);
                            allMemObs.Add(newMemOb);
                        }
                    }
                }
            }

            await context.SaveChangesAsync();

            // 4. Sync BranchLedgerOpeningBalances for all affected FD Liability & Payable ledgers
            await BranchLedgerBalanceHelper.SyncCustomerOpeningBalancesToBranchAsync(
                context, affectedLedgerIds, "मुदत ठेव सुरुवातीची शिल्लक व साचलेले व्याज सिंक");

            // If dedicated FD ledgers had stale CustomerOpeningBalances purged down to 0 (e.g. scheme switched to On Interest),
            // explicitly zero their BranchLedgerOpeningBalances even if their old Remarks lacked an auto-sync tag.
            if (zeroedLedgersFromStalePurge.Count > 0)
            {
                int fyIdForZero = await BranchLedgerBalanceHelper.GetInitialFinancialYearIdAsync(context);
                if (fyIdForZero > 0 && !await BranchLedgerBalanceHelper.IsOpeningBalanceLockedAsync(context, fyIdForZero))
                {
                    var bIds = await context.Branches.AsNoTracking().Select(b => b.BranchID).ToListAsync();
                    if (bIds.Count == 0) bIds.Add(1);
                    foreach (int zId in zeroedLedgersFromStalePurge.Where(id => !nonFdMappedLedgerIds.Contains(id)))
                    {
                        foreach (int bId in bIds)
                        {
                            await BranchLedgerBalanceHelper.SetBranchLedgerOpeningBalanceAsync(
                                context, bId, zId, 0m, "Cr", "मुदत ठेव सुरुवातीची शिल्लक व साचलेले व्याज सिंक",
                                fyIdForZero, preserveManualWhenZero: false);
                        }
                    }
                }
            }

            await context.SaveChangesAsync();

            var updatedLedgers = new List<object>();
            var initialFyId = await BranchLedgerBalanceHelper.GetInitialFinancialYearIdAsync(context);
            foreach (var lId in affectedLedgerIds)
            {
                var ledger = allLedgers.FirstOrDefault(l => l.LedgerID == lId);
                if (ledger == null) continue;
                var branchRows = await context.BranchLedgerOpeningBalances
                    .AsNoTracking()
                    .Where(b => b.LedgerID == lId && (initialFyId == 0 || b.FinancialYearID == initialFyId))
                    .ToListAsync();
                decimal totalCr = branchRows.Where(b => b.OpeningBalanceType == "Cr").Sum(b => b.OpeningBalance);
                decimal totalDr = branchRows.Where(b => b.OpeningBalanceType == "Dr").Sum(b => b.OpeningBalance);
                decimal net = totalCr - totalDr;
                updatedLedgers.Add(new
                {
                    ledgerId = ledger.LedgerID,
                    ledgerName = ledger.LedgerName,
                    openingBalance = Math.Abs(net),
                    openingBalanceType = net >= 0 ? "Cr" : "Dr"
                });
            }

            return new FdOpeningBalanceSyncResult
            {
                Success = true,
                Message = "मुदत ठेव सुरुवातीची शिल्लक आणि साचलेले जुने व्याज योजनेच्या व्याज पद्धतीनुसार (On Principal / On Interest) ताळेबंद व तेरीज पत्रकाशी यशस्वीरीत्या सिंक झाले आहे.",
                TotalLegacyAccounts = legacyAccounts.Count,
                TotalDepositsSynced = totalDepositsSynced,
                TotalCapitalizedInterestSynced = totalCapitalizedInterestSynced,
                TotalAccruedProvisionSynced = totalAccruedProvisionSynced,
                AffectedLedgers = updatedLedgers
            };
        }
    }
}
