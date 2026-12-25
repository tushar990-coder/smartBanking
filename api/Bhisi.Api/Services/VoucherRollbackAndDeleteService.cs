using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Bhisi.Api.Data;
using Bhisi.Api.Helpers;
using Bhisi.Api.Models;

namespace Bhisi.Api.Services
{
    public class VoucherDeleteRequestContext
    {
        public int UserId { get; set; }
        public string Username { get; set; } = string.Empty;
        public string UserRole { get; set; } = string.Empty;
        public int UserBranchId { get; set; }
        public bool IsHeadOfficeAdmin { get; set; }
        public string Reason { get; set; } = string.Empty;
        public string ActionSource { get; set; } = "VOUCHER_HARD_DELETE";
        public bool EnforceSameBusinessDateForBranchUser { get; set; } = false;
        public DateTime? SessionBusinessDate { get; set; }
        public bool EnforceSessionBusinessDateForAllUsers { get; set; } = false;
        public bool RequireMinTenCharReason { get; set; } = false;
        public string? ClientIpAddress { get; set; }
    }

    public class VoucherDeleteResult
    {
        public bool Success { get; set; }
        public int HttpStatusCode { get; set; } = StatusCodes.Status200OK;
        public string Message { get; set; } = string.Empty;
        public int DeletedPrimaryVoucherId { get; set; }
        public string DeletedPrimaryVoucherNo { get; set; } = string.Empty;
        public List<string> DeletedVoucherNos { get; set; } = new();
        public bool ShareOrMemberPurged { get; set; }
    }

    public class LoanInterestBatchAccountSnapshot
    {
        public int LoanAccountID { get; set; }
        public decimal Interest { get; set; }
        public bool Capitalized { get; set; }
        public bool HasRegularInterest { get; set; } = true;
        public DateTime? PrevLastPaidDate { get; set; }
        public decimal PenalInterest { get; set; }
        public DateTime? PrevLastPenalPostingDate { get; set; }
    }

    internal sealed class VoucherRollbackDomainException : Exception
    {
        public int StatusCode { get; }

        public VoucherRollbackDomainException(int statusCode, string message) : base(message)
        {
            StatusCode = statusCode;
        }
    }

    /// <summary>
    /// Unified CBS Hard-Delete &amp; Full Parent State Rollback Service across all 17 ERP modules.
    /// Physically removes Pending/Unapproved Vouchers, VoucherDetails, and every linked module
    /// transaction row from SQL Server (zero soft-delete), while restoring parent account state
    /// and respecting global DeleteBehavior.Restrict FK constraints.
    /// </summary>
    public class VoucherRollbackAndDeleteService
    {
        public const string BatchSnapshotPrefix = "[BATCH_SNAPSHOT:";

        private readonly AppDbContext _context;

        public VoucherRollbackAndDeleteService(AppDbContext context)
        {
            _context = context;
        }

        public async Task<VoucherDeleteResult> DeleteVoucherWithRollbackAsync(
            int voucherId,
            VoucherDeleteRequestContext req)
        {
            string cleanReason = (req.Reason ?? string.Empty).Trim();
            if (req.RequireMinTenCharReason)
            {
                if (cleanReason.Length < 10)
                {
                    return new VoucherDeleteResult
                    {
                        Success = false,
                        HttpStatusCode = StatusCodes.Status400BadRequest,
                        Message = "ऑडिट नियमांनुसार व्हाउचर डिलीट करण्याचे किमान १० अक्षरांचे स्पष्ट कारण देणे आवश्यक आहे."
                    };
                }
            }
            else if (string.IsNullOrWhiteSpace(cleanReason))
            {
                return new VoucherDeleteResult
                {
                    Success = false,
                    HttpStatusCode = StatusCodes.Status400BadRequest,
                    Message = "व्हाउचर नाकारण्याचे / डिलीट करण्याचे कारण देणे आवश्यक आहे."
                };
            }

            bool ownsTransaction = _context.Database.CurrentTransaction == null;
            await using var transaction = ownsTransaction
                ? await _context.Database.BeginTransactionAsync()
                : null;

            try
            {
                var primaryVoucher = await _context.Vouchers
                    .Include(v => v.VoucherDetails)
                    .FirstOrDefaultAsync(v => v.VoucherID == voucherId);

                if (primaryVoucher == null)
                {
                    if (ownsTransaction && transaction != null) await transaction.RollbackAsync();
                    return new VoucherDeleteResult
                    {
                        Success = false,
                        HttpStatusCode = StatusCodes.Status404NotFound,
                        Message = "व्हाउचर सापडले नाही (Voucher not found)."
                    };
                }

                // 1. Branch authorization guard
                if (!req.IsHeadOfficeAdmin)
                {
                    bool allowedBranch = primaryVoucher.BranchID == req.UserBranchId ||
                                         (primaryVoucher.IsIbtVoucher && primaryVoucher.TargetBranchID == req.UserBranchId);
                    if (!allowedBranch)
                    {
                        throw new VoucherRollbackDomainException(
                            StatusCodes.Status403Forbidden,
                            "तुम्हाला इतर शाखेचे व्हाउचर नाकारण्याची किंवा डिलीट करण्याची परवानगी नाही.");
                    }
                }

                // 2. Discover complete paired/sibling voucher group (IBT, LoanCollection dual-voucher, LockerAllotment dual-voucher)
                var voucherGroup = await DiscoverVoucherGroupAsync(primaryVoucher);

                // 3. Strictly block Approved vouchers across the entire group
                var approvedVoucher = voucherGroup.FirstOrDefault(v =>
                    string.Equals(v.Status, "Approved", StringComparison.OrdinalIgnoreCase));
                if (approvedVoucher != null)
                {
                    throw new VoucherRollbackDomainException(
                        StatusCodes.Status400BadRequest,
                        $"मंजूर (Approved/Passed) व्हाउचर ({approvedVoucher.VoucherNo}) थेट डिलीट करता येत नाही. प्रथम व्हाउचर अन-पास (Unpass) करा आणि मग प्रलंबित यादीतून डिलीट करा.");
                }

                // 4. Financial Year & EOD / Active Business Date guards
                await ValidateFinancialYearAndDayEndGuardsAsync(primaryVoucher, voucherGroup, req);

                var voucherIds = voucherGroup.Select(v => v.VoucherID).Distinct().ToHashSet();
                var voucherNos = voucherGroup
                    .Where(v => !string.IsNullOrWhiteSpace(v.VoucherNo))
                    .Select(v => v.VoucherNo!.Trim())
                    .Distinct(StringComparer.OrdinalIgnoreCase)
                    .ToHashSet(StringComparer.OrdinalIgnoreCase);

                string primaryVoucherNo = primaryVoucher.VoucherNo ?? $"ID-{primaryVoucher.VoucherID}";
                decimal primaryTotalAmount = primaryVoucher.TotalAmount;
                DateTime primaryVoucherDate = primaryVoucher.VoucherDate.Date;

                // 5. Break circular self-referencing Vouchers.RelatedVoucherID FKs FIRST
                await UnlinkRelatedVoucherReferencesAsync(voucherIds);

                // Shared trackers to guarantee zero double-reversal & chronological running-balance integrity
                var reversedSavingTxnIds = new HashSet<int>();
                var affectedSavingAccountIds = new HashSet<int>();
                var affectedPigmyAccountIds = new HashSet<int>();
                var rolledBackLoanCollectionIds = new HashSet<int>();
                var extraDeletedVoucherNos = new HashSet<string>(voucherNos, StringComparer.OrdinalIgnoreCase);

                // =========================================================================
                // MODULE 1: DECEASED CLAIM SETTLEMENT (VCH-CLM-* / DeceasedClaimSettlements)
                // =========================================================================
                await RollbackDeceasedClaimsAsync(voucherIds, voucherNos, affectedPigmyAccountIds);

                // =========================================================================
                // MODULE 2: DEMAND RECOVERY (VCH-DMD-* / DemandRecoveries)
                // =========================================================================
                var demandRecoveryRows = await _context.DemandRecoveries
                    .Where(d => d.VoucherId.HasValue && voucherIds.Contains(d.VoucherId.Value))
                    .ToListAsync();
                var affectedDemandNoticeIds = demandRecoveryRows.Select(d => d.DemandNoticeId).Distinct().ToList();
                if (demandRecoveryRows.Any())
                {
                    var demandRecoveryIds = demandRecoveryRows.Select(d => d.DemandRecoveryId).ToList();

                    // Rollback exact per-column & multi-RD sub-row allocations
                    var allocRows = await _context.DemandRecoveryAllocations
                        .Where(a => demandRecoveryIds.Contains(a.DemandRecoveryId))
                        .ToListAsync();

                    if (allocRows.Any())
                    {
                        var colItemIds = allocRows.Select(a => a.DemandMemberColumnItemId).Distinct().ToList();
                        var colItemsMap = await _context.DemandMemberColumnItems
                            .Where(c => colItemIds.Contains(c.DemandMemberColumnItemId))
                            .ToDictionaryAsync(c => c.DemandMemberColumnItemId);

                        foreach (var al in allocRows)
                        {
                            if (colItemsMap.TryGetValue(al.DemandMemberColumnItemId, out var cItem))
                            {
                                cItem.RecoveredPrincipalOrDeposit = Math.Max(0m, Math.Round(cItem.RecoveredPrincipalOrDeposit - al.AllocatedPrincipalOrDeposit, 2, MidpointRounding.AwayFromZero));
                                cItem.RecoveredInterest = Math.Max(0m, Math.Round(cItem.RecoveredInterest - al.AllocatedInterest, 2, MidpointRounding.AwayFromZero));
                                cItem.RecoveredPenalInterest = Math.Max(0m, Math.Round(cItem.RecoveredPenalInterest - al.AllocatedPenalInterest, 2, MidpointRounding.AwayFromZero));
                                _context.Entry(cItem).State = EntityState.Modified;
                            }
                        }

                        _context.DemandRecoveryAllocations.RemoveRange(allocRows);
                    }

                    // Rollback RD Installments linked via VCH-DMD-* VoucherID (Module 4 handles JV-RD-COLL-* only)
                    var demandRdTxs = await _context.RdTransactions
                        .Where(rt => rt.VoucherID.HasValue && voucherIds.Contains(rt.VoucherID.Value) && rt.TransactionType == "Installment")
                        .ToListAsync();

                    if (demandRdTxs.Any())
                    {
                        var affectedRdAccIds = demandRdTxs.Select(r => r.RdAccountID).Distinct().ToList();
                        foreach (var rAccId in affectedRdAccIds)
                        {
                            var rdAcc = await _context.RdAccounts.Include(r => r.RdScheme).FirstOrDefaultAsync(r => r.RdAccountID == rAccId);
                            if (rdAcc != null)
                            {
                                decimal revAmt = demandRdTxs.Where(r => r.RdAccountID == rAccId && r.DebitCredit == "Cr").Sum(r => r.PrincipalAmount);
                                rdAcc.TotalDepositedAmount = Math.Max(0m, Math.Round(rdAcc.TotalDepositedAmount - revAmt, 2, MidpointRounding.AwayFromZero));
                                _context.Entry(rdAcc).State = EntityState.Modified;
                            }
                        }

                        _context.RdTransactions.RemoveRange(demandRdTxs);
                        await _context.SaveChangesAsync();

                        foreach (var rAccId in affectedRdAccIds)
                        {
                            var rdAcc = await _context.RdAccounts.Include(r => r.RdScheme).FirstOrDefaultAsync(r => r.RdAccountID == rAccId);
                            if (rdAcc != null)
                            {
                                await Helpers.RdInstallmentCollectionRollbackHelper.ReconcileRdSchedulesWithDepositedAmountAsync(
                                    _context, rdAcc, deletedVoucherIds: voucherIds);
                            }
                        }
                    }

                    // Reverse Demand's Pigmy credit deposits (linked via ReferenceId == VoucherNo)
                    var demandPigmyTxs = await _context.PigmyTransactions
                        .Where(pt => pt.ReferenceId != null &&
                                     voucherNos.Contains(pt.ReferenceId) &&
                                     pt.TransactionType == "DEPOSIT")
                        .ToListAsync();
                    foreach (var pt in demandPigmyTxs)
                    {
                        var pAcc = await _context.PigmyAccounts.FindAsync(pt.PigmyAccountID);
                        if (pAcc != null)
                        {
                            pAcc.TotalDepositedAmount = Math.Max(0m, Math.Round(pAcc.TotalDepositedAmount - pt.CrAmount, 2, MidpointRounding.AwayFromZero));
                            _context.Entry(pAcc).State = EntityState.Modified;
                            affectedPigmyAccountIds.Add(pAcc.PigmyAccountID);
                        }
                        _context.PigmyTransactions.Remove(pt);
                    }
                }

                // =========================================================================
                // PRE-CHECK: AGENT MULTI-PRODUCT CASH REMITTANCE UNLINK (PV-...-AGT-*)
                // CRITICAL DOMAIN RULE: Pre-collected mobile Loan/Saving/RD receipts must
                // NEVER be hard-deleted or balance-reversed when their consolidated branch
                // remittance voucher is deleted — only unlink RemittanceDepositId & VoucherID
                // BEFORE Modules 4 (RD), 7 (Loan), and Saving reversal run!
                // =========================================================================
                await UnlinkAgentMultiProductRemittanceIfApplicableAsync(voucherIds, reversedSavingTxnIds);

                // =========================================================================
                // MODULE 3: FIXED DEPOSIT (Renewal, MIS, Accrual, Closure/FD Settlement, Single & Bulk Opening)
                // =========================================================================
                await RollbackFdModuleAsync(
                    primaryVoucher,
                    voucherGroup,
                    voucherIds,
                    voucherNos,
                    reversedSavingTxnIds,
                    affectedSavingAccountIds,
                    affectedPigmyAccountIds,
                    rolledBackLoanCollectionIds,
                    extraDeletedVoucherNos);

                // =========================================================================
                // MODULE 4: RECURRING DEPOSIT (Closure/Renewal, Installment, Accrual, Opening)
                // =========================================================================
                await RollbackRdModuleAsync(
                    primaryVoucher,
                    voucherIds,
                    voucherNos,
                    cleanReason,
                    req,
                    reversedSavingTxnIds,
                    affectedSavingAccountIds);

                // =========================================================================
                // MODULE 5: PIGMY DEPOSIT (AgentDayBook, Direct Collection, Opening, Interest, Commission, Withdrawal & Closure)
                // =========================================================================
                await RollbackPigmyModuleAsync(
                    primaryVoucher,
                    voucherIds,
                    voucherNos,
                    reversedSavingTxnIds,
                    affectedSavingAccountIds,
                    affectedPigmyAccountIds,
                    rolledBackLoanCollectionIds);

                // =========================================================================
                // MODULE 6: SHARE & MEMBER (Allotment, Transfer, Withdrawal/Member Closure, Dividends)
                // =========================================================================
                bool shareOrMemberPurged = await RollbackShareAndMemberModuleAsync(
                    voucherGroup,
                    voucherIds,
                    voucherNos);

                // =========================================================================
                // MODULE 7: LOAN, NPA & LEGAL (Disbursement, Collection, Legal Expense, Batch Interest & NPA)
                // =========================================================================
                await RollbackLoanNpaLegalModuleAsync(
                    primaryVoucher,
                    voucherIds,
                    voucherNos,
                    reversedSavingTxnIds,
                    affectedSavingAccountIds,
                    affectedPigmyAccountIds,
                    rolledBackLoanCollectionIds);

                // Finalize DemandNotice Status after all Demand sub-ledgers (Share/Saving/RD/Pigmy/Loan) rolled back
                if (demandRecoveryRows.Any())
                {
                    _context.DemandRecoveries.RemoveRange(demandRecoveryRows);
                    await _context.SaveChangesAsync();

                    foreach (int noticeId in affectedDemandNoticeIds)
                    {
                        var notice = await _context.DemandNotices.FindAsync(noticeId);
                        if (notice == null) continue;

                        decimal remainingRecovered = await _context.DemandRecoveries
                            .Where(r => r.DemandNoticeId == noticeId)
                            .SumAsync(r => (decimal?)r.TotalReceivedAmount) ?? 0m;

                        notice.TotalRecoveredAmount = Math.Round(remainingRecovered, 2, MidpointRounding.AwayFromZero);

                        var memberDetails = await _context.DemandMemberDetails
                            .Include(m => m.ColumnItems)
                            .Where(m => m.DemandNoticeId == noticeId)
                            .ToListAsync();

                        foreach (var md in memberDetails)
                        {
                            if (md.ColumnItems.Any())
                            {
                                decimal memRec = Math.Round(md.ColumnItems.Sum(c => c.RecoveredPrincipalOrDeposit + c.RecoveredInterest + c.RecoveredPenalInterest), 2, MidpointRounding.AwayFromZero);
                                md.RecoveredAmount = memRec;
                                if (md.TotalDeduction > 0m && memRec >= md.TotalDeduction - 0.01m)
                                {
                                    md.RecoveryStatus = "Recovered";
                                    md.IsProcessed = true;
                                }
                                else if (memRec > 0.009m)
                                {
                                    md.RecoveryStatus = "Partial";
                                    md.IsProcessed = false;
                                }
                                else
                                {
                                    md.RecoveredAmount = 0m;
                                    md.RecoveryStatus = "Pending";
                                    md.IsProcessed = false;
                                }
                                _context.Entry(md).State = EntityState.Modified;
                            }
                            else if (remainingRecovered <= 0.009m)
                            {
                                md.RecoveredAmount = 0m;
                                md.RecoveryStatus = "Pending";
                                md.IsProcessed = false;
                                _context.Entry(md).State = EntityState.Modified;
                            }
                        }

                        if (remainingRecovered <= 0.009m)
                        {
                            notice.Status = "Pending";
                        }
                        else if (remainingRecovered < notice.TotalDemandAmount - 0.009m)
                        {
                            notice.Status = "PartiallyReceived";
                        }
                        _context.Entry(notice).State = EntityState.Modified;
                    }
                    await _context.SaveChangesAsync();
                }

                // =========================================================================
                // MODULE 8: INVESTMENT (Maturity, Premature, Renewal, Interest Receipt/Accrual, Opening)
                // =========================================================================
                await RollbackInvestmentModuleAsync(voucherIds, voucherNos);

                // =========================================================================
                // MODULE 8F: SANSTHA EXTERNAL BORROWINGS & GOLD REPLEDGES
                // =========================================================================
                await RollbackBorrowingModuleAsync(voucherIds);

                // =========================================================================
                // MODULE 9: LOCKER (Surrender, Allotment, Rent Posting)
                // =========================================================================
                await RollbackLockerModuleAsync(voucherIds);

                // =========================================================================
                // MODULE 10: FIXED ASSETS (Purchase, Maintenance, Disposal, Depreciation)
                // =========================================================================
                await RollbackFixedAssetModuleAsync(voucherIds);

                // =========================================================================
                // MODULE 11: SAVING (Account Closing, Interest Posting, Direct Txns, Opening & Passbook Resync)
                // =========================================================================
                await RollbackSavingModuleAsync(
                    voucherIds,
                    voucherNos,
                    reversedSavingTxnIds,
                    affectedSavingAccountIds);

                // =========================================================================
                // MODULE 12: CASH MANAGEMENT (CashAllocations & CashDenominations)
                // =========================================================================
                await RollbackCashManagementAsync(voucherNos);

                // Flush all sub-ledger removals & parent state updates before running-balance resync
                await _context.SaveChangesAsync();

                // Recalculate chronological running balances on surviving Saving & Pigmy accounts
                if (affectedSavingAccountIds.Any())
                {
                    await RecalculateSavingRunningBalancesAsync(affectedSavingAccountIds);
                }
                if (affectedPigmyAccountIds.Any())
                {
                    await RecalculatePigmyRunningBalancesAsync(affectedPigmyAccountIds);
                }

                // Clean up pending SystemNotifications for the deleted vouchers
                var idStrings = voucherIds.Select(id => id.ToString(CultureInfo.InvariantCulture)).ToHashSet();
                var voucherNotifications = await _context.SystemNotifications
                    .Where(n => n.EntityName == "Voucher" &&
                                n.EntityID != null &&
                                (idStrings.Contains(n.EntityID) || voucherNos.Contains(n.EntityID)))
                    .ToListAsync();
                if (voucherNotifications.Any())
                {
                    _context.SystemNotifications.RemoveRange(voucherNotifications);
                }

                // Record immutable AuditLog entry
                string actorUsername = !string.IsNullOrWhiteSpace(req.Username)
                    ? req.Username
                    : $"User-{req.UserId}";

                _context.AuditLogs.Add(new AuditLog
                {
                    UserID = req.UserId > 0 ? req.UserId : null,
                    Username = actorUsername,
                    Action = string.IsNullOrWhiteSpace(req.ActionSource) ? "VOUCHER_HARD_DELETE" : req.ActionSource,
                    EntityName = "Voucher",
                    EntityID = primaryVoucherNo.Length > 50 ? primaryVoucherNo.Substring(0, 50) : primaryVoucherNo,
                    Timestamp = DateTime.Now,
                    IPAddress = req.ClientIpAddress,
                    Details = $"व्हाउचर {string.Join(", ", extraDeletedVoucherNos)} (तारीख: {primaryVoucherDate:dd/MM/yyyy}, रक्कम: ₹{primaryTotalAmount:N2}) आणि सर्व संलग्न सब-लेजर नोंदी १००% फिजिकल हार्ड-डिलीट करून खात्यांची मूळ स्थिती पूर्ववत केली. कारण: {cleanReason}",
                    Status = "Success"
                });

                await _context.SaveChangesAsync();

                // Physically delete VoucherDetails & Vouchers for any remaining vouchers in voucherIds
                // (some helpers like FdRenewalRollbackHelper / RdClosureSettlementHelper may have already deleted sibling vouchers)
                await UnlinkRelatedVoucherReferencesAsync(voucherIds);

                var remainingDetails = await _context.VoucherDetails
                    .Where(vd => voucherIds.Contains(vd.VoucherID))
                    .ToListAsync();
                if (remainingDetails.Any())
                {
                    _context.VoucherDetails.RemoveRange(remainingDetails);
                    await _context.SaveChangesAsync();
                }

                var remainingVouchers = await _context.Vouchers
                    .Where(v => voucherIds.Contains(v.VoucherID))
                    .ToListAsync();
                if (remainingVouchers.Any())
                {
                    _context.Vouchers.RemoveRange(remainingVouchers);
                    await _context.SaveChangesAsync();
                }

                if (ownsTransaction && transaction != null)
                {
                    await transaction.CommitAsync();
                }

                // After independent transaction commits, reseed Share/Member SQL identities when a Share/Member row was purged
                if (ownsTransaction && shareOrMemberPurged)
                {
                    await ShareCleanupHelper.TryReseedShareAndMemberIdentitiesAsync(_context);
                }

                return new VoucherDeleteResult
                {
                    Success = true,
                    HttpStatusCode = StatusCodes.Status200OK,
                    Message = $"व्हाउचर {primaryVoucherNo} आणि सर्व संलग्न नोंदी डेटाबेसमधून पूर्णपणे डिलीट करून खात्याची मूळ स्थिती पूर्ववत करण्यात आली आहे.",
                    DeletedPrimaryVoucherId = primaryVoucher.VoucherID,
                    DeletedPrimaryVoucherNo = primaryVoucherNo,
                    DeletedVoucherNos = extraDeletedVoucherNos.ToList(),
                    ShareOrMemberPurged = shareOrMemberPurged
                };
            }
            catch (VoucherRollbackDomainException dex)
            {
                if (ownsTransaction && transaction != null)
                {
                    await transaction.RollbackAsync();
                    _context.ChangeTracker.Clear();
                }

                return new VoucherDeleteResult
                {
                    Success = false,
                    HttpStatusCode = dex.StatusCode,
                    Message = dex.Message
                };
            }
            catch (InvalidOperationException ioex)
            {
                if (ownsTransaction && transaction != null)
                {
                    await transaction.RollbackAsync();
                    _context.ChangeTracker.Clear();
                }

                return new VoucherDeleteResult
                {
                    Success = false,
                    HttpStatusCode = StatusCodes.Status400BadRequest,
                    Message = ioex.Message
                };
            }
            catch (Exception ex)
            {
                if (ownsTransaction && transaction != null)
                {
                    await transaction.RollbackAsync();
                    _context.ChangeTracker.Clear();
                }

                return new VoucherDeleteResult
                {
                    Success = false,
                    HttpStatusCode = StatusCodes.Status500InternalServerError,
                    Message = "व्हाउचर डिलीट व स्टेट रोलबॅक करताना तांत्रिक त्रुटी आली: " + (ex.InnerException?.Message ?? ex.Message)
                };
            }
        }

        // =====================================================================
        // GROUP DISCOVERY, GUARDS & SELF-FK UNLINKING
        // =====================================================================

        private async Task<List<Voucher>> DiscoverVoucherGroupAsync(Voucher primaryVoucher)
        {
            var groupById = new Dictionary<int, Voucher>
            {
                [primaryVoucher.VoucherID] = primaryVoucher
            };

            var queue = new Queue<int>();
            queue.Enqueue(primaryVoucher.VoucherID);

            while (queue.Count > 0)
            {
                int currentId = queue.Dequeue();
                var current = groupById[currentId];

                var discoveredIds = new HashSet<int>();
                if (current.RelatedVoucherID.HasValue && current.RelatedVoucherID.Value > 0)
                {
                    discoveredIds.Add(current.RelatedVoucherID.Value);
                }

                var reverseRelatedIds = await _context.Vouchers
                    .Where(v => v.RelatedVoucherID == currentId)
                    .Select(v => v.VoucherID)
                    .ToListAsync();
                foreach (var rid in reverseRelatedIds) discoveredIds.Add(rid);

                // Dual-voucher LoanCollections (VoucherID <-> HomeBranchVoucherID)
                var lcDuals = await _context.LoanCollections
                    .Where(lc => lc.VoucherID == currentId || lc.HomeBranchVoucherID == currentId)
                    .Select(lc => new { lc.VoucherID, lc.HomeBranchVoucherID })
                    .ToListAsync();
                foreach (var lc in lcDuals)
                {
                    if (lc.VoucherID.HasValue && lc.VoucherID.Value > 0) discoveredIds.Add(lc.VoucherID.Value);
                    if (lc.HomeBranchVoucherID.HasValue && lc.HomeBranchVoucherID.Value > 0) discoveredIds.Add(lc.HomeBranchVoucherID.Value);
                }

                // Dual-voucher LockerAllotments (DepositVoucherID <-> AdvanceRentVoucherID)
                var lkrDuals = await _context.LockerAllotments
                    .Where(a => a.DepositVoucherID == currentId || a.AdvanceRentVoucherID == currentId)
                    .Select(a => new { a.DepositVoucherID, a.AdvanceRentVoucherID })
                    .ToListAsync();
                foreach (var lkr in lkrDuals)
                {
                    if (lkr.DepositVoucherID.HasValue && lkr.DepositVoucherID.Value > 0) discoveredIds.Add(lkr.DepositVoucherID.Value);
                    if (lkr.AdvanceRentVoucherID.HasValue && lkr.AdvanceRentVoucherID.Value > 0) discoveredIds.Add(lkr.AdvanceRentVoucherID.Value);
                }

                foreach (int nextId in discoveredIds)
                {
                    if (!groupById.ContainsKey(nextId))
                    {
                        var nextV = await _context.Vouchers
                            .Include(v => v.VoucherDetails)
                            .FirstOrDefaultAsync(v => v.VoucherID == nextId);
                        if (nextV != null)
                        {
                            groupById[nextId] = nextV;
                            queue.Enqueue(nextId);
                        }
                    }
                }
            }

            return groupById.Values.ToList();
        }

        private async Task ValidateFinancialYearAndDayEndGuardsAsync(
            Voucher primaryVoucher,
            List<Voucher> voucherGroup,
            VoucherDeleteRequestContext req)
        {
            var vouchersToValidate = (voucherGroup != null && voucherGroup.Any())
                ? voucherGroup
                : new List<Voucher> { primaryVoucher };

            // 1. Closed Financial Year guard (strictly enforced for ALL users across entire paired voucher group)
            foreach (var v in vouchersToValidate)
            {
                DateTime vDate = v.VoucherDate.Date;
                bool isClosedFy = await _context.FinancialYears
                    .AsNoTracking()
                    .AnyAsync(fy => fy.IsClosed && vDate >= fy.StartDate.Date && vDate <= fy.EndDate.Date);
                if (isClosedFy)
                {
                    throw new VoucherRollbackDomainException(
                        StatusCodes.Status400BadRequest,
                        $"तारीख {vDate:dd/MM/yyyy} ही बंद केलेल्या आर्थिक वर्षात (Closed Financial Year) येत असल्यामुळे व्हाउचर क्र. {v.VoucherNo} डिलीट करता येत नाही.");
                }
            }

            // 2. Closed Day-End (EOD) guard (strictly enforced for ALL users including Admin/HO across entire group)
            var branchDatePairs = vouchersToValidate
                .Where(v => v.BranchID > 0)
                .Select(v => new { v.BranchID, Date = v.VoucherDate.Date, v.VoucherNo })
                .Distinct()
                .ToList();

            var latestClosedByBranch = new Dictionary<int, DateTime?>();
            foreach (var pair in branchDatePairs)
            {
                if (!latestClosedByBranch.TryGetValue(pair.BranchID, out var latestClosed))
                {
                    latestClosed = await _context.BranchDayEndStatuses
                        .AsNoTracking()
                        .Where(b => b.BranchID == pair.BranchID && b.IsDayClosed)
                        .OrderByDescending(b => b.BusinessDate)
                        .Select(b => (DateTime?)b.BusinessDate)
                        .FirstOrDefaultAsync();
                    latestClosedByBranch[pair.BranchID] = latestClosed;
                }

                bool exactClosed = await _context.BranchDayEndStatuses
                    .AsNoTracking()
                    .AnyAsync(b => b.BranchID == pair.BranchID && b.BusinessDate.Date == pair.Date && b.IsDayClosed);

                if (exactClosed || (latestClosed.HasValue && pair.Date <= latestClosed.Value.Date))
                {
                    throw new VoucherRollbackDomainException(
                        StatusCodes.Status400BadRequest,
                        $"शाखा क्र. #{pair.BranchID} साठी दिनांक {pair.Date:dd/MM/yyyy} चा डे-एंड (EOD) बंद झालेला असल्यामुळे व्हाउचर क्र. {pair.VoucherNo} डिलीट करता येत नाही.");
                }
            }

            // 3. Active Session / Login Business Date guard (strictly enforced for ALL roles including Admin/HO when enabled)
            if (req.EnforceSessionBusinessDateForAllUsers && req.SessionBusinessDate.HasValue)
            {
                DateTime sessionDay = req.SessionBusinessDate.Value.Date;
                var offDateVoucher = vouchersToValidate.FirstOrDefault(v => v.VoucherDate.Date != sessionDay);
                if (offDateVoucher != null)
                {
                    throw new VoucherRollbackDomainException(
                        StatusCodes.Status403Forbidden,
                        $"सुरक्षा नियम: फक्त चालू लॉगिन तारखेचेच ({sessionDay:dd/MM/yyyy}) प्रलंबित व्हाउचर डिलीट करता येतात. व्हाउचर क्र. {offDateVoucher.VoucherNo} ची तारीख ({offDateVoucher.VoucherDate:dd/MM/yyyy}) वेगळी असल्यामुळे डिलीट प्रतिबंधित आहे.");
                }
            }

            // 4. Branch-user same active business date guard (defense-in-depth fallback)
            if (!req.IsHeadOfficeAdmin && req.EnforceSameBusinessDateForBranchUser)
            {
                int checkBranchId = req.UserBranchId > 0 ? req.UserBranchId : primaryVoucher.BranchID;
                DateTime activeBusinessDate = req.SessionBusinessDate?.Date
                    ?? await _context.BranchDayEndStatuses
                        .AsNoTracking()
                        .Where(b => b.BranchID == checkBranchId && !b.IsDayClosed)
                        .OrderByDescending(b => b.BusinessDate)
                        .Select(b => (DateTime?)b.BusinessDate)
                        .FirstOrDefaultAsync()
                    ?? DateTime.Today;

                var mismatchedBranchVoucher = vouchersToValidate.FirstOrDefault(v => v.VoucherDate.Date != activeBusinessDate.Date);
                if (mismatchedBranchVoucher != null)
                {
                    throw new VoucherRollbackDomainException(
                        StatusCodes.Status403Forbidden,
                        $"शाखा वापरकर्त्यांना फक्त चालू कामकाजाच्या तारखेचे ({activeBusinessDate:dd/MM/yyyy}) प्रलंबित व्हाउचर डिलीट करण्याची परवानगी आहे.");
                }
            }
        }

        private async Task<DateTime> ResolveBranchEffectiveBusinessDateAsync(int branchId, DateTime? fallbackDate = null)
        {
            int targetBranchId = branchId > 0 ? branchId : 1;
            var latestDayEnd = await _context.BranchDayEndStatuses
                .AsNoTracking()
                .Where(b => b.BranchID == targetBranchId && b.BusinessDate.Year >= 2000)
                .OrderByDescending(b => b.BusinessDate)
                .FirstOrDefaultAsync();

            if (latestDayEnd != null)
            {
                return latestDayEnd.IsDayClosed
                    ? latestDayEnd.BusinessDate.Date.AddDays(1)
                    : latestDayEnd.BusinessDate.Date;
            }

            return (fallbackDate ?? DateTime.Today).Date;
        }

        private async Task UnlinkAgentMultiProductRemittanceIfApplicableAsync(
            HashSet<int> voucherIds,
            HashSet<int> reversedSavingTxnIds)
        {
            if (!voucherIds.Any()) return;

            var agentDepositIds = await _context.PigmyAgentCashDeposits
                .AsNoTracking()
                .Where(d => d.VoucherId.HasValue && voucherIds.Contains(d.VoucherId.Value))
                .Select(d => d.DepositId)
                .ToListAsync();

            if (!agentDepositIds.Any()) return;

            bool modified = false;

            var linkedLoanCols = await _context.LoanCollections
                .Where(l => (l.RemittanceDepositId.HasValue && agentDepositIds.Contains(l.RemittanceDepositId.Value)) ||
                            (l.CollectionSource == "AGENT_MOBILE" && l.VoucherID.HasValue && voucherIds.Contains(l.VoucherID.Value)))
                .ToListAsync();
            foreach (var lc in linkedLoanCols)
            {
                lc.RemittanceDepositId = null;
                lc.VoucherID = null;
                _context.Entry(lc).State = EntityState.Modified;
                modified = true;
            }

            var linkedSavingTxs = await _context.SavingTransactions
                .Where(s => (s.RemittanceDepositId.HasValue && agentDepositIds.Contains(s.RemittanceDepositId.Value)) ||
                            (s.CollectionSource == "AGENT_MOBILE" && s.VoucherID.HasValue && voucherIds.Contains(s.VoucherID.Value)))
                .ToListAsync();
            foreach (var st in linkedSavingTxs)
            {
                st.RemittanceDepositId = null;
                st.VoucherID = null;
                _context.Entry(st).State = EntityState.Modified;
                reversedSavingTxnIds.Add(st.TransactionID); // Prevent generic saving reversal from deleting pre-collected doorstep deposit
                modified = true;
            }

            var linkedRdTxs = await _context.RdTransactions
                .Where(r => (r.RemittanceDepositId.HasValue && agentDepositIds.Contains(r.RemittanceDepositId.Value)) ||
                            (r.CollectionSource == "AGENT_MOBILE" && r.VoucherID.HasValue && voucherIds.Contains(r.VoucherID.Value)))
                .ToListAsync();
            foreach (var rt in linkedRdTxs)
            {
                rt.RemittanceDepositId = null;
                rt.VoucherID = null;
                _context.Entry(rt).State = EntityState.Modified;
                modified = true;
            }

            if (modified)
            {
                await _context.SaveChangesAsync();
            }
        }

        private async Task UnlinkRelatedVoucherReferencesAsync(HashSet<int> voucherIds)
        {
            if (!voucherIds.Any()) return;

            var relatedVouchers = await _context.Vouchers
                .Where(v => voucherIds.Contains(v.VoucherID) ||
                            (v.RelatedVoucherID.HasValue && voucherIds.Contains(v.RelatedVoucherID.Value)))
                .ToListAsync();

            bool modified = false;
            foreach (var rv in relatedVouchers)
            {
                if (rv.RelatedVoucherID.HasValue)
                {
                    rv.RelatedVoucherID = null;
                    _context.Entry(rv).State = EntityState.Modified;
                    modified = true;
                }
            }

            if (modified)
            {
                await _context.SaveChangesAsync();
            }
        }

        // =====================================================================
        // IDEMPOTENT SINGLE-PASS SAVING REVERSAL & PASSBOOK RESYNC
        // =====================================================================

        private async Task ReverseAndHardDeleteSavingTxnOnceAsync(
            SavingTransaction st,
            HashSet<int> reversedSavingTxnIds,
            HashSet<int> affectedSavingAccountIds)
        {
            if (!reversedSavingTxnIds.Add(st.TransactionID))
            {
                return;
            }

            var passbookRows = await _context.SavingPassbooks
                .Where(p => p.TransactionID == st.TransactionID)
                .ToListAsync();
            if (passbookRows.Any())
            {
                _context.SavingPassbooks.RemoveRange(passbookRows);
            }

            var savAcc = await _context.SavingAccountMasters.FindAsync(st.SavingAccountID);
            if (savAcc != null)
            {
                if (st.TransactionType == "Deposit" || st.TransactionType == "Interest")
                {
                    savAcc.CurrentBalance = Math.Round(savAcc.CurrentBalance - st.Amount, 2, MidpointRounding.AwayFromZero);
                }
                else if (st.TransactionType == "Withdrawal" || st.TransactionType == "Charges")
                {
                    savAcc.CurrentBalance = Math.Round(savAcc.CurrentBalance + st.Amount, 2, MidpointRounding.AwayFromZero);
                }
                _context.Entry(savAcc).State = EntityState.Modified;
                affectedSavingAccountIds.Add(savAcc.SavingAccountID);
            }

            _context.SavingTransactions.Remove(st);

            // Handle legacy unstamped internal Saving-to-Saving transfer counter-row if VoucherNo was null on target leg
            if (st.TargetSavingAccountID.HasValue && st.TargetSavingAccountID.Value > 0)
            {
                string expectedCounterType = (st.TransactionType == "Withdrawal") ? "Deposit" : "Withdrawal";
                var unstampedCounter = await _context.SavingTransactions
                    .FirstOrDefaultAsync(ct =>
                        ct.TransactionID != st.TransactionID &&
                        ct.SavingAccountID == st.TargetSavingAccountID.Value &&
                        ct.TargetSavingAccountID == st.SavingAccountID &&
                        ct.TransactionType == expectedCounterType &&
                        ct.Amount == st.Amount &&
                        ct.TransactionDate.Date == st.TransactionDate.Date &&
                        ct.VoucherNo == null);

                if (unstampedCounter != null)
                {
                    await ReverseAndHardDeleteSavingTxnOnceAsync(unstampedCounter, reversedSavingTxnIds, affectedSavingAccountIds);
                }
            }
        }

        private async Task ReverseAllSavingTransactionsByVoucherNosAsync(
            HashSet<string> voucherNos,
            HashSet<int> reversedSavingTxnIds,
            HashSet<int> affectedSavingAccountIds)
        {
            if (!voucherNos.Any()) return;

            var vNoList = voucherNos.ToList();
            var matchedTxns = await _context.SavingTransactions
                .Where(st => st.VoucherNo != null && vNoList.Contains(st.VoucherNo))
                .OrderByDescending(st => st.TransactionDate)
                .ThenByDescending(st => st.TransactionID)
                .ToListAsync();

            foreach (var st in matchedTxns)
            {
                await ReverseAndHardDeleteSavingTxnOnceAsync(st, reversedSavingTxnIds, affectedSavingAccountIds);
            }
        }

        private Task RecalculateSavingRunningBalancesAsync(HashSet<int> savingAccountIds)
            => SavingLedgerHelper.RecalculateSavingRunningBalancesAsync(_context, savingAccountIds);

        private async Task RecalculatePigmyRunningBalancesAsync(HashSet<int> pigmyAccountIds)
        {
            foreach (int pgId in pigmyAccountIds)
            {
                var pAcc = await _context.PigmyAccounts.FindAsync(pgId);
                if (pAcc == null) continue;

                var txns = await _context.PigmyTransactions
                    .Where(t => t.PigmyAccountID == pgId)
                    .OrderBy(t => t.TransactionDate)
                    .ThenBy(t => t.PigmyTransactionID)
                    .ToListAsync();

                if (!txns.Any()) continue;

                decimal running = 0m;
                bool changed = false;
                foreach (var t in txns)
                {
                    running = Math.Round(running + t.CrAmount - t.DrAmount, 2, MidpointRounding.AwayFromZero);
                    if (Math.Abs(t.BalanceAmount - running) >= 0.01m)
                    {
                        t.BalanceAmount = running;
                        _context.Entry(t).State = EntityState.Modified;
                        changed = true;
                    }
                }

                if (changed)
                {
                    await _context.SaveChangesAsync();
                }
            }
        }

        // =====================================================================
        // MODULE 1: DECEASED CLAIM SETTLEMENT
        // =====================================================================

        private async Task RollbackDeceasedClaimsAsync(
            HashSet<int> voucherIds,
            HashSet<string> voucherNos,
            HashSet<int> affectedPigmyAccountIds)
        {
            var claims = await _context.DeceasedClaimSettlements
                .Where(c => c.VoucherID.HasValue && voucherIds.Contains(c.VoucherID.Value))
                .ToListAsync();

            if (!claims.Any()) return;

            foreach (var claim in claims)
            {
                var member = await _context.Members.FindAsync(claim.MemberID);
                if (member != null)
                {
                    member.Status = "Active";
                    _context.Entry(member).State = EntityState.Modified;

                    // Reopen Saving accounts of this deceased member that had 0 balance or were closed by this claim
                    if (member.CustomerID.HasValue && member.CustomerID.Value > 0)
                    {
                        var closedSavs = await _context.SavingAccountMasters
                            .Where(s => s.CustomerID == member.CustomerID.Value &&
                                        s.Status == "Closed" &&
                                        (!s.ClosingDate.HasValue || s.ClosingDate.Value.Date == claim.SettlementDate.Date))
                            .ToListAsync();
                        foreach (var s in closedSavs)
                        {
                            s.Status = "Active";
                            s.ClosingDate = null;
                            _context.Entry(s).State = EntityState.Modified;
                        }
                    }

                    // Restore ShareAccount & ShareCertificates cancelled/surrendered due to Deceased Claim
                    var shareAccounts = await _context.ShareAccounts
                        .Where(sa => sa.MemberId == member.MemberID)
                        .ToListAsync();
                    foreach (var sa in shareAccounts)
                    {
                        if (sa.Status == "Closed")
                        {
                            sa.Status = "Active";
                            _context.Entry(sa).State = EntityState.Modified;
                        }

                        var deceasedCerts = await _context.ShareCertificates
                            .Where(c => c.ShareAccountId == sa.ShareAccountId &&
                                        (c.Status == "Cancelled" || c.Status == "Surrendered") &&
                                        (c.CancellationReason == null ||
                                         c.CancellationReason.Contains("Deceased") ||
                                         c.CancellationReason.Contains("मयत") ||
                                         c.CancellationReason.Contains("Claim")))
                            .ToListAsync();
                        foreach (var cert in deceasedCerts)
                        {
                            cert.Status = "Active";
                            cert.CancellationReason = null;
                            if (cert.ToShareNo >= cert.FromShareNo && cert.FromShareNo > 0)
                            {
                                cert.NumberOfShares = (int)(cert.ToShareNo - cert.FromShareNo + 1);
                            }
                            _context.Entry(cert).State = EntityState.Modified;
                        }
                    }
                }
            }

            // Reverse Deceased Claim Pigmy closure transactions (ReferenceId == VoucherNo or Narration contains VoucherNo)
            if (voucherNos.Any())
            {
                var vNoList = voucherNos.ToList();
                var candidateClaimPigmyTxs = await _context.PigmyTransactions
                    .Where(pt => (pt.ReferenceId != null && vNoList.Contains(pt.ReferenceId)) ||
                                 (pt.Narration != null && pt.Narration.Contains("Deceased")))
                    .ToListAsync();
                var claimPigmyTxs = candidateClaimPigmyTxs
                    .Where(pt => (pt.ReferenceId != null && voucherNos.Contains(pt.ReferenceId)) ||
                                 (pt.Narration != null && pt.Narration.Contains("Deceased") && vNoList.Any(vn => pt.Narration.Contains(vn, StringComparison.OrdinalIgnoreCase))))
                    .ToList();

                foreach (var pt in claimPigmyTxs)
                {
                    var pAcc = await _context.PigmyAccounts.FindAsync(pt.PigmyAccountID);
                    if (pAcc != null)
                    {
                        DateTime effectiveBizDate = await ResolveBranchEffectiveBusinessDateAsync(pAcc.BranchID, pt.TransactionDate);
                        pAcc.TotalDepositedAmount = Math.Round(pAcc.TotalDepositedAmount + pt.DrAmount - pt.CrAmount, 2, MidpointRounding.AwayFromZero);
                        pAcc.Status = pAcc.MaturityDate.Date <= effectiveBizDate ? "Matured" : "Active";
                        _context.Entry(pAcc).State = EntityState.Modified;
                        affectedPigmyAccountIds.Add(pAcc.PigmyAccountID);
                    }
                    _context.PigmyTransactions.Remove(pt);
                }
            }

            _context.DeceasedClaimSettlements.RemoveRange(claims);
            await _context.SaveChangesAsync();
        }

        // =====================================================================
        // MODULE 3: FIXED DEPOSIT
        // =====================================================================

        private async Task RollbackFdModuleAsync(
            Voucher primaryVoucher,
            List<Voucher> voucherGroup,
            HashSet<int> voucherIds,
            HashSet<string> voucherNos,
            HashSet<int> reversedSavingTxnIds,
            HashSet<int> affectedSavingAccountIds,
            HashSet<int> affectedPigmyAccountIds,
            HashSet<int> rolledBackLoanCollectionIds,
            HashSet<string> extraDeletedVoucherNos)
        {
            // 3A. FD Renewal (Manual Renewal & Auto-Renewal — Strict FK + Prefix check, zero Narration fallback)
            var renewalVoucher = voucherGroup.FirstOrDefault(FdRenewalRollbackHelper.IsFdRenewalVoucher);
            bool isAutoRenewalVoucher = voucherNos.Any(v => v.StartsWith("JV-FD-AUTOREN-", StringComparison.OrdinalIgnoreCase)) ||
                                        await _context.FdAutoRenewalLogs.AnyAsync(l => l.VoucherID.HasValue && voucherIds.Contains(l.VoucherID.Value));
            bool hasRenewalTx = await _context.FdTransactions.AnyAsync(t =>
                voucherIds.Contains(t.VoucherID) && t.TransactionType == "Renewal");

            if (renewalVoucher != null || isAutoRenewalVoucher || hasRenewalTx)
            {
                var targetRenV = renewalVoucher ?? primaryVoucher;

                // Pre-reverse any SavingTransactions on these voucherNos via our idempotent tracker so passbook balances resync
                await ReverseAllSavingTransactionsByVoucherNosAsync(voucherNos, reversedSavingTxnIds, affectedSavingAccountIds);
                await _context.SaveChangesAsync();

                var renResult = await FdRenewalRollbackHelper.RollbackRenewalByVoucherAsync(
                    _context,
                    targetRenV,
                    deletePrimaryVoucherRecord: false);

                foreach (var dv in renResult.DeletedVoucherNos)
                {
                    if (!string.IsNullOrWhiteSpace(dv)) extraDeletedVoucherNos.Add(dv);
                }
            }

            var fdAffectedForPostingDate = new HashSet<int>();

            // 3B. FD MIS Payouts
            var misPayouts = await _context.FdMisPayouts
                .Include(m => m.FdAccount)
                .Where(m => m.VoucherID.HasValue && voucherIds.Contains(m.VoucherID.Value))
                .ToListAsync();

            if (misPayouts.Any())
            {
                foreach (var mis in misPayouts)
                {
                    fdAffectedForPostingDate.Add(mis.FdAccountID);

                    if (mis.LoanAdjustedAmount > 0 && mis.TargetLoanAccountID.HasValue)
                    {
                        string fdAccNo = mis.FdAccount?.AccountNo ?? string.Empty;
                        var misLoanCols = await _context.LoanCollections
                            .Include(c => c.Fees)
                            .Where(c => c.LoanAccountID == mis.TargetLoanAccountID.Value &&
                                        c.CollectionDate.Date == mis.PayoutDate.Date &&
                                        Math.Abs(c.TotalAmountReceived - mis.LoanAdjustedAmount) < 0.01m &&
                                        ((c.VoucherID.HasValue && voucherIds.Contains(c.VoucherID.Value)) ||
                                         (!c.VoucherID.HasValue && (string.IsNullOrEmpty(fdAccNo) || (c.Remarks != null && c.Remarks.Contains(fdAccNo))))))
                            .ToListAsync();

                        foreach (var lc in misLoanCols)
                        {
                            await RollbackAndHardDeleteLoanCollectionAsync(
                                lc,
                                voucherIds,
                                voucherNos,
                                reversedSavingTxnIds,
                                affectedSavingAccountIds,
                                affectedPigmyAccountIds,
                                rolledBackLoanCollectionIds);
                        }
                    }
                }

                var misFdTxs = await _context.FdTransactions
                    .Where(t => voucherIds.Contains(t.VoucherID) && t.TransactionType == "MIS_Payout")
                    .ToListAsync();
                if (misFdTxs.Any())
                {
                    _context.FdTransactions.RemoveRange(misFdTxs);
                }

                _context.FdMisPayouts.RemoveRange(misPayouts);
                await _context.SaveChangesAsync();
            }

            // 3C. FD Interest Accruals
            var fdAccruals = await _context.FdInterestAccruals
                .Where(a => voucherIds.Contains(a.VoucherID))
                .ToListAsync();

            if (fdAccruals.Any())
            {
                foreach (var acc in fdAccruals)
                {
                    fdAffectedForPostingDate.Add(acc.FdAccountID);
                }

                var accrualFdTxs = await _context.FdTransactions
                    .Where(t => voucherIds.Contains(t.VoucherID) &&
                                (t.TransactionType == "Accrual" || t.TransactionType == "Interest_Capitalized"))
                    .ToListAsync();
                if (accrualFdTxs.Any())
                {
                    _context.FdTransactions.RemoveRange(accrualFdTxs);
                }

                _context.FdInterestAccruals.RemoveRange(fdAccruals);
                await _context.SaveChangesAsync();
            }

            // Restore FdAccount.LastInterestPostingDate for any MIS / Accrual reversals
            DateTime? legacyBaselineCutoff = null;
            if (fdAffectedForPostingDate.Count > 0)
            {
                var initFyStart = await _context.FinancialYears
                    .AsNoTracking()
                    .OrderBy(f => f.StartDate)
                    .ThenBy(f => f.FinancialYearID)
                    .Select(f => (DateTime?)f.StartDate)
                    .FirstOrDefaultAsync();
                if (initFyStart.HasValue)
                {
                    legacyBaselineCutoff = initFyStart.Value.Date.AddDays(-1);
                }
            }

            foreach (int fdId in fdAffectedForPostingDate)
            {
                var fdAcc = await _context.FdAccounts.FindAsync(fdId);
                if (fdAcc == null) continue;

                DateTime? latestAccrual = await _context.FdInterestAccruals
                    .Where(a => a.FdAccountID == fdId)
                    .OrderByDescending(a => a.AccrualDate)
                    .Select(a => (DateTime?)a.AccrualDate)
                    .FirstOrDefaultAsync();

                DateTime? latestMis = await _context.FdMisPayouts
                    .Where(m => m.FdAccountID == fdId && m.Status == "Success")
                    .OrderByDescending(m => m.PayoutDate)
                    .Select(m => (DateTime?)m.PayoutDate)
                    .FirstOrDefaultAsync();

                DateTime? restoredPostingDate;
                if (latestAccrual.HasValue && latestMis.HasValue)
                    restoredPostingDate = latestAccrual.Value >= latestMis.Value ? latestAccrual : latestMis;
                else
                    restoredPostingDate = latestAccrual ?? latestMis;

                if (!restoredPostingDate.HasValue && fdAcc.IsLegacyAccount && fdAcc.LegacyAccruedInt > 0m)
                {
                    DateTime? latestLegacyOpIntDt = await _context.FdTransactions
                        .Where(t => t.FdAccountID == fdId &&
                                    !voucherIds.Contains(t.VoucherID) &&
                                    (t.TransactionType == "Accrual" || t.TransactionType == "Interest_Capitalized"))
                        .OrderByDescending(t => t.TransactionDate)
                        .Select(t => (DateTime?)t.TransactionDate)
                        .FirstOrDefaultAsync();
                    restoredPostingDate = latestLegacyOpIntDt ?? legacyBaselineCutoff;
                }

                fdAcc.LastInterestPostingDate = restoredPostingDate;
                _context.Entry(fdAcc).State = EntityState.Modified;
            }

            // 3D. FD Closure & FD Settlement (Payout / Premature_Close / JV-FD-CLOSE-* / JV-FD-PRECLOSE-*)
            var fdClosureTxs = await _context.FdTransactions
                .Include(t => t.FdAccount)
                .Where(t => voucherIds.Contains(t.VoucherID) &&
                            (t.TransactionType == "Payout" || t.TransactionType == "Premature_Close"))
                .ToListAsync();

            var closedFdAccounts = fdClosureTxs
                .Where(t => t.FdAccount != null)
                .Select(t => t.FdAccount!)
                .GroupBy(f => f.FdAccountID)
                .Select(g => g.First())
                .ToList();

            // Fallback lookup by VoucherNo suffix if FdTransaction was missing
            foreach (var vNo in voucherNos)
            {
                string[] closePrefixes = { "JV-FD-CLOSE-", "JV-FD-PRECLOSE-", "PMT-FD-CLOSE-", "PAY-FD-CLOSE-", "PMT-FD-PRECLOSE-", "PAY-FD-PRECLOSE-" };
                string extracted = string.Empty;
                foreach (var p in closePrefixes)
                {
                    if (vNo.StartsWith(p, StringComparison.OrdinalIgnoreCase))
                    {
                        extracted = vNo.Substring(p.Length).Trim();
                        break;
                    }
                }
                if (string.IsNullOrEmpty(extracted))
                {
                    int idxClose = vNo.IndexOf("-FD-CLOSE-", StringComparison.OrdinalIgnoreCase);
                    if (idxClose >= 0) extracted = vNo.Substring(idxClose + "-FD-CLOSE-".Length).Trim();
                    int idxPre = vNo.IndexOf("-FD-PRECLOSE-", StringComparison.OrdinalIgnoreCase);
                    if (idxPre >= 0) extracted = vNo.Substring(idxPre + "-FD-PRECLOSE-".Length).Trim();
                }

                if (!string.IsNullOrEmpty(extracted))
                {
                    var fallbackFd = await FdRenewalRollbackHelper.FindFdAccountByAnyNumberAsync(_context, extracted);
                    if (fallbackFd != null && closedFdAccounts.All(f => f.FdAccountID != fallbackFd.FdAccountID))
                    {
                        closedFdAccounts.Add(fallbackFd);
                    }
                }
            }

            if (fdClosureTxs.Any() || closedFdAccounts.Any())
            {
                var closedFdAccNos = closedFdAccounts
                    .Where(f => !string.IsNullOrWhiteSpace(f.AccountNo))
                    .SelectMany(f => FdRenewalRollbackHelper.BuildAccountNumberVariants(f.AccountNo))
                    .Distinct(StringComparer.OrdinalIgnoreCase)
                    .ToList();

                // Roll back any FD Settlement LoanCollections (either linked directly via VoucherID or matching PaymentMode == "FD Settlement" & ChequeNo == fd.AccountNo)
                var fdSettlementLoanCols = await _context.LoanCollections
                    .Include(c => c.Fees)
                    .Where(c => (c.VoucherID.HasValue && voucherIds.Contains(c.VoucherID.Value)) ||
                                (c.PaymentMode == "FD Settlement" &&
                                 c.CollectionDate.Date == primaryVoucher.VoucherDate.Date &&
                                 c.ChequeNo != null &&
                                 closedFdAccNos.Contains(c.ChequeNo)))
                    .ToListAsync();

                foreach (var lc in fdSettlementLoanCols)
                {
                    await RollbackAndHardDeleteLoanCollectionAsync(
                        lc,
                        voucherIds,
                        voucherNos,
                        reversedSavingTxnIds,
                        affectedSavingAccountIds,
                        affectedPigmyAccountIds,
                        rolledBackLoanCollectionIds);
                }

                // Also remove companion closure-interest FdTransactions (Closure_Interest / Accrual / Interest_Capitalized posted on the same closure voucher or any stale Closure_Interest on the reopened account)
                var closedFdIds = closedFdAccounts.Select(f => f.FdAccountID).ToHashSet();
                var companionClosureIntTxs = await _context.FdTransactions
                    .Where(t => closedFdIds.Contains(t.FdAccountID) &&
                                (t.TransactionType == "Closure_Interest" ||
                                 (voucherIds.Contains(t.VoucherID) &&
                                  (t.TransactionType == "Accrual" ||
                                   t.TransactionType == "Interest_Capitalized"))))
                    .ToListAsync();
                if (companionClosureIntTxs.Any())
                {
                    _context.FdTransactions.RemoveRange(companionClosureIntTxs);
                }

                if (fdClosureTxs.Any())
                {
                    _context.FdTransactions.RemoveRange(fdClosureTxs);
                }

                foreach (var fd in closedFdAccounts)
                {
                    int targetBranchId = fd.BranchID > 0 ? fd.BranchID : primaryVoucher.BranchID;
                    DateTime effectiveBizDate = await ResolveBranchEffectiveBusinessDateAsync(targetBranchId, primaryVoucher.VoucherDate);
                    fd.Status = fd.MaturityDate.Date <= effectiveBizDate ? "Matured" : "Active";
                    if (!string.IsNullOrEmpty(fd.Remarks))
                    {
                        fd.Remarks = Regex.Replace(
                            fd.Remarks,
                            @"\s*\|\s*(?:बंद दिनांक|मुदतपूर्व बंद|मुदतपूर्ती बंद|नूतनीकरण दिनांक|स्वयंचलित नूतनीकरण|खाते पूर्ववत)[^|]*",
                            string.Empty).Trim();
                    }
                    _context.Entry(fd).State = EntityState.Modified;
                }

                await _context.SaveChangesAsync();

                // Recompute LastInterestPostingDate if companion closure interest rows were removed
                if (companionClosureIntTxs.Any())
                {
                    foreach (var fd in closedFdAccounts)
                    {
                        DateTime? latestAccrual = await _context.FdInterestAccruals
                            .Where(a => a.FdAccountID == fd.FdAccountID)
                            .OrderByDescending(a => a.AccrualDate)
                            .Select(a => (DateTime?)a.AccrualDate)
                            .FirstOrDefaultAsync();

                        DateTime? latestMis = await _context.FdMisPayouts
                            .Where(m => m.FdAccountID == fd.FdAccountID && m.Status == "Success")
                            .OrderByDescending(m => m.PayoutDate)
                            .Select(m => (DateTime?)m.PayoutDate)
                            .FirstOrDefaultAsync();

                        if (latestAccrual.HasValue && latestMis.HasValue)
                            fd.LastInterestPostingDate = latestAccrual.Value >= latestMis.Value ? latestAccrual : latestMis;
                        else
                            fd.LastInterestPostingDate = latestAccrual ?? latestMis;

                        _context.Entry(fd).State = EntityState.Modified;
                    }
                    await _context.SaveChangesAsync();
                }
            }

            // 3E. Single & Bulk FD Opening (REC-FD-* / JV-FD-* / REC-FD-BLK-* / JV-FD-BLK-* — excluding RD->FD renewal JV-RD-REN-*)
            bool isRdToFdRenewal = voucherNos.Any(v => v.StartsWith("JV-RD-REN-", StringComparison.OrdinalIgnoreCase));
            if (!isRdToFdRenewal && renewalVoucher == null && !isAutoRenewalVoucher)
            {
                var fdOpeningTxs = await _context.FdTransactions
                    .Include(t => t.FdAccount)
                    .Where(t => voucherIds.Contains(t.VoucherID) && t.TransactionType == "Opening")
                    .ToListAsync();

                var openedFdsInitial = fdOpeningTxs
                    .Where(t => t.FdAccount != null)
                    .Select(t => t.FdAccount!)
                    .GroupBy(f => f.FdAccountID)
                    .Select(g => g.First())
                    .ToList();

                var discoveredFdAccNos = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                foreach (var vNo in voucherNos)
                {
                    string ext = "";
                    if (vNo.StartsWith("REC-FD-OP-", StringComparison.OrdinalIgnoreCase)) ext = vNo.Substring("REC-FD-OP-".Length).Trim();
                    else if (vNo.StartsWith("JV-FD-OP-", StringComparison.OrdinalIgnoreCase)) ext = vNo.Substring("JV-FD-OP-".Length).Trim();
                    else if (vNo.StartsWith("REC-FD-", StringComparison.OrdinalIgnoreCase) && !vNo.StartsWith("REC-FD-BLK-", StringComparison.OrdinalIgnoreCase)) ext = vNo.Substring("REC-FD-".Length).Trim();
                    else if (vNo.StartsWith("JV-FD-", StringComparison.OrdinalIgnoreCase) && 
                             !vNo.StartsWith("JV-FD-CLOSE-", StringComparison.OrdinalIgnoreCase) &&
                             !vNo.StartsWith("JV-FD-PRECLOSE-", StringComparison.OrdinalIgnoreCase) &&
                             !vNo.StartsWith("PAY-FD-PRECLOSE-", StringComparison.OrdinalIgnoreCase) &&
                             !vNo.StartsWith("REC-FD-PRECLOSE-REV-", StringComparison.OrdinalIgnoreCase) &&
                             !vNo.StartsWith("JV-FD-REN-", StringComparison.OrdinalIgnoreCase) &&
                             !vNo.StartsWith("JV-FD-AUTOREN-", StringComparison.OrdinalIgnoreCase) &&
                             !vNo.StartsWith("JV-FD-INT-", StringComparison.OrdinalIgnoreCase) &&
                             !vNo.StartsWith("JV-FD-CAP-", StringComparison.OrdinalIgnoreCase) &&
                             !vNo.StartsWith("JV-FD-PROV-", StringComparison.OrdinalIgnoreCase) &&
                             !vNo.StartsWith("JV-FD-BLK-", StringComparison.OrdinalIgnoreCase))
                    {
                        ext = vNo.Substring("JV-FD-".Length).Trim();
                    }

                    if (!string.IsNullOrEmpty(ext)) discoveredFdAccNos.Add(ext);
                }

                if (!string.IsNullOrWhiteSpace(primaryVoucher.Narration))
                {
                    var narrMatch = Regex.Match(primaryVoucher.Narration, @"(?:खाते|Account|FD|खाते क्र\.?)\s*:?\s*([A-Za-z0-9-]+)");
                    if (narrMatch.Success) discoveredFdAccNos.Add(narrMatch.Groups[1].Value.Trim());
                }

                var openedFds = new List<FdAccount>(openedFdsInitial);
                foreach (var accNoCandidate in discoveredFdAccNos)
                {
                    var fallbackFd = await FdRenewalRollbackHelper.FindFdAccountByAnyNumberAsync(_context, accNoCandidate);
                    if (fallbackFd != null && openedFds.All(f => f.FdAccountID != fallbackFd.FdAccountID))
                    {
                        openedFds.Add(fallbackFd);
                    }
                }

                if (openedFds.Any())
                {







                    var nonLegacyFds = openedFds.Where(f => !f.IsLegacyAccount).ToList();
                    var legacyFds = openedFds.Where(f => f.IsLegacyAccount).ToList();

                    if (legacyFds.Any())
                    {
                        var legacyFdIds = legacyFds.Select(f => f.FdAccountID).ToList();
                        var legacyTxs = await _context.FdTransactions.Where(t => legacyFdIds.Contains(t.FdAccountID) && (voucherIds.Contains(t.VoucherID) || t.TransactionType == "Opening")).ToListAsync();
                        if (legacyTxs.Any()) _context.FdTransactions.RemoveRange(legacyTxs);
                        await _context.SaveChangesAsync();
                    }

                    // Validate ALL non-legacy operational accounts in single/bulk opening batch before deleting any
                    foreach (var fd in nonLegacyFds)
                    {
                        string accNo = fd.AccountNo ?? string.Empty;
                        bool pledgedInSecurityDetails = !string.IsNullOrEmpty(accNo) && await _context.LoanAccounts
                            .AnyAsync(l => l.Status == "Active" && l.SecurityDetails != null && l.SecurityDetails.Contains(accNo));
                        bool pledgedInCollaterals = await _context.LoanDepositCollaterals
                            .AnyAsync(c => c.CollateralType == "FixedDeposit" && c.DepositAccountID == fd.FdAccountID);

                        if (fd.IsLienMarked || pledgedInSecurityDetails || pledgedInCollaterals)
                        {
                            throw new VoucherRollbackDomainException(
                                StatusCodes.Status400BadRequest,
                                $"मुदत ठेव खाते क्र. {fd.AccountNo} वर कर्जाचा तारण बोजा (Lien/Security) असल्यामुळे ओपनिंग व्हाउचर डिलीट करता येत नाही.");
                        }

                        bool hasSubsequentFdTx = await _context.FdTransactions
                            .AnyAsync(t => t.FdAccountID == fd.FdAccountID && !voucherIds.Contains(t.VoucherID));
                        bool hasMis = await _context.FdMisPayouts
                            .AnyAsync(m => m.FdAccountID == fd.FdAccountID);
                        bool hasAccrual = await _context.FdInterestAccruals
                            .AnyAsync(a => a.FdAccountID == fd.FdAccountID);
                        bool hasAutoRen = await _context.FdAutoRenewalLogs
                            .AnyAsync(l => l.OldFdAccountID == fd.FdAccountID || l.NewFdAccountID == fd.FdAccountID);

                        if (hasSubsequentFdTx || hasMis || hasAccrual || hasAutoRen || fd.Status == "Closed" || fd.Status == "Renewed")
                        {
                            throw new VoucherRollbackDomainException(
                                StatusCodes.Status400BadRequest,
                                $"मुदत ठेव खाते क्र. {fd.AccountNo} वर पुढील व्याज/क्लोजर/नूतनीकरण व्यवहार झालेले असल्यामुळे ओपनिंग व्हाउचर डिलीट करता येत नाही.");
                        }
                    }

                    if (nonLegacyFds.Any())
                    {
                        var openedFdIds = nonLegacyFds.Select(f => f.FdAccountID).ToList();
                        var branchesToSync = nonLegacyFds.Select(f => f.BranchID).Where(b => b > 0).Distinct().ToList();

                        var allOpeningFdTxs = await _context.FdTransactions
                            .Where(t => openedFdIds.Contains(t.FdAccountID))
                            .ToListAsync();
                        if (allOpeningFdTxs.Any())
                        {
                            _context.FdTransactions.RemoveRange(allOpeningFdTxs);
                        }

                        var extraAccruals = await _context.FdInterestAccruals.Where(a => openedFdIds.Contains(a.FdAccountID)).ToListAsync();
                        if (extraAccruals.Any()) _context.FdInterestAccruals.RemoveRange(extraAccruals);

                        var extraMis = await _context.FdMisPayouts.Where(m => openedFdIds.Contains(m.FdAccountID)).ToListAsync();
                        if (extraMis.Any()) _context.FdMisPayouts.RemoveRange(extraMis);

                        var extraRenLogs = await _context.FdAutoRenewalLogs.Where(l => openedFdIds.Contains(l.OldFdAccountID) || (l.NewFdAccountID.HasValue && openedFdIds.Contains(l.NewFdAccountID.Value))).ToListAsync();
                        if (extraRenLogs.Any()) _context.FdAutoRenewalLogs.RemoveRange(extraRenLogs);

                        // Reverse any Transfer SavingTransactions linked to these FD openings (even if legacy/older records had null/mismatched VoucherNo)
                        var transferFds = nonLegacyFds
                            .Where(f => string.Equals(f.PaymentMode, "Transfer", StringComparison.OrdinalIgnoreCase) &&
                                        f.SavingAccountID.HasValue && f.SavingAccountID.Value > 0)
                            .ToList();
                        if (transferFds.Any())
                        {
                            var sbIds = transferFds.Select(f => f.SavingAccountID!.Value).Distinct().ToList();
                            var candidateSbTxns = await _context.SavingTransactions
                                .Where(st => sbIds.Contains(st.SavingAccountID) &&
                                             st.TransactionType == "Withdrawal" &&
                                             st.PaymentMode == "Transfer")
                                .ToListAsync();

                            foreach (var fd in transferFds)
                            {
                                var fdVariants = FdRenewalRollbackHelper.BuildAccountNumberVariants(fd.AccountNo);
                                foreach (var st in candidateSbTxns.Where(x =>
                                    x.SavingAccountID == fd.SavingAccountID!.Value &&
                                    x.TransactionDate.Date == fd.OpeningDate.Date &&
                                    Math.Abs(x.Amount - fd.DepositAmount) < 0.01m &&
                                    (string.IsNullOrWhiteSpace(x.VoucherNo) || voucherNos.Contains(x.VoucherNo)) &&
                                    !string.IsNullOrWhiteSpace(x.Narration) &&
                                    fdVariants.Any(av => x.Narration.Contains(av, StringComparison.OrdinalIgnoreCase))))
                                {
                                    await ReverseAndHardDeleteSavingTxnOnceAsync(st, reversedSavingTxnIds, affectedSavingAccountIds);
                                }
                            }

                            // Also catch consolidated Bulk FD Transfer debits where single SB txn equals sum of opened FDs
                            foreach (var grp in transferFds.GroupBy(f => new { SbId = f.SavingAccountID!.Value, Dt = f.OpeningDate.Date }))
                            {
                                decimal groupTotal = grp.Sum(f => f.DepositAmount);
                                foreach (var st in candidateSbTxns.Where(x =>
                                    x.SavingAccountID == grp.Key.SbId &&
                                    x.TransactionDate.Date == grp.Key.Dt &&
                                    Math.Abs(x.Amount - groupTotal) < 0.01m &&
                                    (string.IsNullOrWhiteSpace(x.VoucherNo) || voucherNos.Contains(x.VoucherNo)) &&
                                    !string.IsNullOrWhiteSpace(x.Narration) &&
                                    (x.Narration.Contains("बल्क मुदत ठेव", StringComparison.OrdinalIgnoreCase) ||
                                     x.Narration.Contains("Total SB Debit", StringComparison.OrdinalIgnoreCase))))
                                {
                                    await ReverseAndHardDeleteSavingTxnOnceAsync(st, reversedSavingTxnIds, affectedSavingAccountIds);
                                }
                            }
                        }

                        _context.FdAccounts.RemoveRange(nonLegacyFds);
                        await _context.SaveChangesAsync();

                        foreach (int bId in branchesToSync)
                        {
                            await FdRenewalRollbackHelper.SyncBranchFdSequenceAsync(_context, bId);
                        }
                    }
                }
            }
        }

        // =====================================================================
        // MODULE 4: RECURRING DEPOSIT
        // =====================================================================

        private async Task RollbackRdModuleAsync(
            Voucher primaryVoucher,
            HashSet<int> voucherIds,
            HashSet<string> voucherNos,
            string cleanReason,
            VoucherDeleteRequestContext req,
            HashSet<int> reversedSavingTxnIds,
            HashSet<int> affectedSavingAccountIds)
        {
            // Pre-reverse SavingTransactions through our idempotent tracker so helpers don't double-reverse
            // and affectedSavingAccountIds gets full chronological BalanceAfterTxn recalculation
            await ReverseAllSavingTransactionsByVoucherNosAsync(voucherNos, reversedSavingTxnIds, affectedSavingAccountIds);
            await _context.SaveChangesAsync();

            // 4A. RD Closure & RD->FD Renewal
            bool handledClosure = await RdClosureSettlementHelper.RollbackRdClosureOrRenewalByVoucherAsync(
                _context,
                primaryVoucher,
                cleanReason,
                req.UserId,
                req.Username);

            if (handledClosure)
            {
                return;
            }

            // 4B. RD Installment Collection (excluding RD Opening vouchers REC-RD-OPEN-* / JV-RD-OPEN-*)
            bool isRdOpeningPrefix = voucherNos.Any(v =>
                v.StartsWith("REC-RD-OPEN-", StringComparison.OrdinalIgnoreCase) ||
                v.StartsWith("JV-RD-OPEN-", StringComparison.OrdinalIgnoreCase) ||
                v.StartsWith("REC-RD-OP-", StringComparison.OrdinalIgnoreCase) ||
                v.StartsWith("JV-RD-OP-", StringComparison.OrdinalIgnoreCase));

            if (!isRdOpeningPrefix)
            {
                bool handledInstallment = await RdInstallmentCollectionRollbackHelper.RollbackRdInstallmentCollectionByVoucherAsync(
                    _context,
                    primaryVoucher,
                    cleanReason,
                    req.UserId,
                    req.Username);

                if (handledInstallment)
                {
                    return;
                }
            }

            // 4C. RD Interest Accruals
            var rdAccruals = await _context.RdInterestAccruals
                .Where(a => voucherIds.Contains(a.VoucherID))
                .ToListAsync();

            if (rdAccruals.Any())
            {
                foreach (var acc in rdAccruals)
                {
                    var rdAcc = await _context.RdAccounts.FindAsync(acc.RdAccountID);
                    if (rdAcc != null)
                    {
                        rdAcc.CumulativeInterestAccrued = Math.Max(0m, Math.Round(rdAcc.CumulativeInterestAccrued - acc.InterestAmount, 2, MidpointRounding.AwayFromZero));
                        if (string.Equals(acc.PostingTarget?.Trim(), "Principal", StringComparison.OrdinalIgnoreCase))
                        {
                            rdAcc.TotalDepositedAmount = Math.Max(0m, Math.Round(rdAcc.TotalDepositedAmount - acc.InterestAmount, 2, MidpointRounding.AwayFromZero));
                        }
                        _context.Entry(rdAcc).State = EntityState.Modified;
                    }
                }

                var rdAccrualTxs = await _context.RdTransactions
                    .Where(t => t.VoucherID.HasValue && voucherIds.Contains(t.VoucherID.Value) &&
                                (t.TransactionType == "Accrual" || t.TransactionType == "InterestCapitalized"))
                    .ToListAsync();
                if (rdAccrualTxs.Any())
                {
                    _context.RdTransactions.RemoveRange(rdAccrualTxs);
                }

                _context.RdInterestAccruals.RemoveRange(rdAccruals);
                await _context.SaveChangesAsync();
            }

            // 4D. RD Opening (REC-RD-OPEN-{AccountNo} / JV-RD-OPEN-{AccountNo} / REC-RD-OP-* / JV-RD-OP-*)
            if (isRdOpeningPrefix)
            {
                var openRdTxs = await _context.RdTransactions
                    .Include(t => t.RdAccount)
                    .Where(t => t.VoucherID.HasValue && voucherIds.Contains(t.VoucherID.Value))
                    .ToListAsync();

                var openedRds = openRdTxs
                    .Where(t => t.RdAccount != null)
                    .Select(t => t.RdAccount!)
                    .GroupBy(r => r.RdAccountID)
                    .Select(g => g.First())
                    .ToList();

                foreach (var vNo in voucherNos)
                {
                    string[] rdOpenPrefixes = { "REC-RD-OPEN-", "JV-RD-OPEN-", "REC-RD-OP-", "JV-RD-OP-" };
                    foreach (var p in rdOpenPrefixes)
                    {
                        if (vNo.StartsWith(p, StringComparison.OrdinalIgnoreCase))
                        {
                            string accToken = vNo.Substring(p.Length).Trim();
                            var rdFallback = await _context.RdAccounts.FirstOrDefaultAsync(r => r.AccountNo == accToken);
                            if (rdFallback != null && openedRds.All(x => x.RdAccountID != rdFallback.RdAccountID))
                            {
                                openedRds.Add(rdFallback);
                            }
                        }
                    }
                }

                if (openedRds.Any())
                {
                    var legacyRds = openedRds.Where(r => r.IsLegacyAccount).ToList();
                    if (legacyRds.Any())
                    {
                        var legRdIds = legacyRds.Select(r => r.RdAccountID).ToList();
                        var legTxs = openRdTxs.Where(t => legRdIds.Contains(t.RdAccountID)).ToList();
                        if (legTxs.Any()) _context.RdTransactions.RemoveRange(legTxs);
                        await _context.SaveChangesAsync();
                    }

                    var nonLegacyRds = openedRds.Where(r => !r.IsLegacyAccount).ToList();
                    foreach (var rd in nonLegacyRds)
                    {
                        if (rd.IsLienMarked)
                        {
                            throw new VoucherRollbackDomainException(
                                StatusCodes.Status400BadRequest,
                                $"आरडी खाते क्र. {rd.AccountNo} वर कर्जाचा तारण बोजा (Lien) असल्यामुळे ओपनिंग व्हाउचर डिलीट करता येत नाही.");
                        }

                        bool hasLaterTx = await _context.RdTransactions
                            .AnyAsync(t => t.RdAccountID == rd.RdAccountID && (!t.VoucherID.HasValue || !voucherIds.Contains(t.VoucherID.Value)));
                        bool hasAccrual = await _context.RdInterestAccruals
                            .AnyAsync(a => a.RdAccountID == rd.RdAccountID);
                        bool hasExtraPaidSched = await _context.RDInstallmentSchedules
                            .AnyAsync(s => s.RdAccountID == rd.RdAccountID &&
                                           s.PaidAmount > 0 &&
                                           s.InstallmentNo > 1 &&
                                           (!s.VoucherID.HasValue || !voucherIds.Contains(s.VoucherID.Value)));

                        if (hasLaterTx || hasAccrual || hasExtraPaidSched || rd.Status == "Closed")
                        {
                            throw new VoucherRollbackDomainException(
                                StatusCodes.Status400BadRequest,
                                $"आरडी खाते क्र. {rd.AccountNo} वर पुढील हप्ते/व्याज/क्लोजर नोंदी अस्तित्वात असल्यामुळे ओपनिंग व्हाउचर डिलीट करता येत नाही.");
                        }
                    }

                    if (nonLegacyRds.Any())
                    {
                        var rdIds = nonLegacyRds.Select(r => r.RdAccountID).ToList();
                        var rdBranches = nonLegacyRds.Select(r => r.BranchID).Where(b => b > 0).Distinct().ToList();

                        var schedules = await _context.RDInstallmentSchedules.Where(s => rdIds.Contains(s.RdAccountID)).ToListAsync();
                        if (schedules.Any()) _context.RDInstallmentSchedules.RemoveRange(schedules);

                        var allRdTxs = await _context.RdTransactions.Where(t => rdIds.Contains(t.RdAccountID)).ToListAsync();
                        if (allRdTxs.Any()) _context.RdTransactions.RemoveRange(allRdTxs);

                        _context.RdAccounts.RemoveRange(nonLegacyRds);
                        await _context.SaveChangesAsync();

                        foreach (int bId in rdBranches)
                        {
                            await SyncBranchRdSequenceAsync(bId);
                        }
                    }
                }
            }
        }

        // =====================================================================
        // MODULE 5: PIGMY DEPOSIT
        // =====================================================================

        private async Task RollbackPigmyModuleAsync(
            Voucher primaryVoucher,
            HashSet<int> voucherIds,
            HashSet<string> voucherNos,
            HashSet<int> reversedSavingTxnIds,
            HashSet<int> affectedSavingAccountIds,
            HashSet<int> affectedPigmyAccountIds,
            HashSet<int> rolledBackLoanCollectionIds)
        {
            // 5A. AgentDayBook / MobileSync Cash Remittance (PigmyAgentCashDeposits)
            // CRITICAL DOMAIN RULE: Pre-collected PigmyCollections are NOT deleted; only their remittance link is cleared!
            var agentDeposits = await _context.PigmyAgentCashDeposits
                .Where(d => d.VoucherId.HasValue && voucherIds.Contains(d.VoucherId.Value))
                .ToListAsync();

            if (agentDeposits.Any())
            {
                var depositIds = agentDeposits.Select(d => d.DepositId).ToList();
                var remittedCols = await _context.PigmyCollections
                    .Where(c => (c.VoucherId.HasValue && voucherIds.Contains(c.VoucherId.Value)) ||
                                (c.RemittanceDepositId.HasValue && depositIds.Contains(c.RemittanceDepositId.Value)))
                    .ToListAsync();

                if (remittedCols.Any())
                {
                    var rcpts = remittedCols.Where(c => !string.IsNullOrEmpty(c.ReceiptNo)).Select(c => c.ReceiptNo).Distinct().ToList();
                    var accIds = remittedCols.Select(c => c.PigmyAccountId).Distinct().ToList();

                    foreach (var col in remittedCols)
                    {
                        col.RemittanceDepositId = null;
                        col.VoucherId = null;
                        col.IsVoucherGenerated = false;
                        _context.Entry(col).State = EntityState.Modified;
                    }

                    if (accIds.Any())
                    {
                        var matchingTxs = await _context.PigmyTransactions
                            .Where(pt => accIds.Contains(pt.PigmyAccountID) && pt.TransactionType == "DEPOSIT")
                            .ToListAsync();

                        var rcptSet = new HashSet<string>(rcpts, StringComparer.OrdinalIgnoreCase);

                        foreach (var pt in matchingTxs)
                        {
                            bool isMatch = rcptSet.Any(r => !string.IsNullOrEmpty(r) && pt.Narration.Contains(r));
                            if (!isMatch && !string.IsNullOrEmpty(pt.ReferenceId))
                            {
                                isMatch = voucherNos.Contains(pt.ReferenceId);
                            }

                            if (isMatch)
                            {
                                pt.TransactionDate = pt.ValueDate; // Revert to collection date (वसुली दिनांक)
                                pt.ReferenceId = null;
                                _context.Entry(pt).State = EntityState.Modified;
                            }
                        }
                    }

                    await _context.SaveChangesAsync();
                }

                foreach (var dep in agentDeposits)
                {
                    if (!string.IsNullOrWhiteSpace(dep.ReceiptNo))
                    {
                        var denoms = await _context.CashDenominations
                            .Where(cd => cd.Remarks != null && cd.Remarks.Contains(dep.ReceiptNo))
                            .ToListAsync();
                        if (denoms.Any())
                        {
                            _context.CashDenominations.RemoveRange(denoms);
                        }
                    }
                }

                _context.PigmyAgentCashDeposits.RemoveRange(agentDeposits);
                await _context.SaveChangesAsync();
            }
            else
            {
                // 5B. Direct Manual / BulkManual / OpeningImport PigmyCollections
                var directCols = await _context.PigmyCollections
                    .Where(c => c.VoucherId.HasValue && voucherIds.Contains(c.VoucherId.Value))
                    .ToListAsync();

                if (directCols.Any())
                {
                    // Same-day manual collection merge case (single row incremented by primaryVoucher.TotalAmount)
                    if (directCols.Count == 1 &&
                        directCols[0].CollectionSource == "MANUAL" &&
                        directCols[0].CollectionAmount > primaryVoucher.TotalAmount + 0.01m)
                    {
                        var col = directCols[0];
                        var pAcc = await _context.PigmyAccounts.FindAsync(col.PigmyAccountId);
                        if (pAcc != null)
                        {
                            pAcc.TotalDepositedAmount = Math.Max(0m, Math.Round(pAcc.TotalDepositedAmount - primaryVoucher.TotalAmount, 2, MidpointRounding.AwayFromZero));
                            _context.Entry(pAcc).State = EntityState.Modified;
                            affectedPigmyAccountIds.Add(pAcc.PigmyAccountID);
                        }

                        col.CollectionAmount = Math.Round(col.CollectionAmount - primaryVoucher.TotalAmount, 2, MidpointRounding.AwayFromZero);
                        col.ClosingBalance = Math.Max(0m, Math.Round(col.ClosingBalance - primaryVoucher.TotalAmount, 2, MidpointRounding.AwayFromZero));
                        col.VoucherId = null;
                        col.IsVoucherGenerated = false;
                        _context.Entry(col).State = EntityState.Modified;

                        var mergedTx = await _context.PigmyTransactions
                            .Where(pt => pt.PigmyAccountID == col.PigmyAccountId &&
                                         pt.TransactionType == "DEPOSIT" &&
                                         Math.Abs(pt.CrAmount - primaryVoucher.TotalAmount) < 0.01m &&
                                         (string.IsNullOrEmpty(col.ReceiptNo) || pt.Narration.Contains(col.ReceiptNo)))
                            .OrderByDescending(pt => pt.PigmyTransactionID)
                            .FirstOrDefaultAsync();
                        if (mergedTx != null)
                        {
                            _context.PigmyTransactions.Remove(mergedTx);
                        }

                        await _context.SaveChangesAsync();
                    }
                    else
                    {
                        var depositTxsToDelete = new List<PigmyTransaction>();
                        foreach (var col in directCols)
                        {
                            var pAcc = await _context.PigmyAccounts.FindAsync(col.PigmyAccountId);
                            if (pAcc != null)
                            {
                                pAcc.TotalDepositedAmount = Math.Max(0m, Math.Round(pAcc.TotalDepositedAmount - col.CollectionAmount, 2, MidpointRounding.AwayFromZero));
                                _context.Entry(pAcc).State = EntityState.Modified;
                                affectedPigmyAccountIds.Add(pAcc.PigmyAccountID);
                            }

                            var matchedTxs = await _context.PigmyTransactions
                                .Where(pt => pt.PigmyAccountID == col.PigmyAccountId &&
                                             pt.TransactionType == "DEPOSIT" &&
                                             ((!string.IsNullOrEmpty(col.ReceiptNo) && pt.Narration.Contains(col.ReceiptNo)) ||
                                              (!string.IsNullOrEmpty(col.TransactionId) && pt.ReferenceId == col.TransactionId)))
                                .ToListAsync();

                            foreach (var mt in matchedTxs)
                            {
                                if (depositTxsToDelete.All(x => x.PigmyTransactionID != mt.PigmyTransactionID))
                                {
                                    depositTxsToDelete.Add(mt);
                                }
                            }
                        }

                        _context.PigmyCollections.RemoveRange(directCols);
                        await _context.SaveChangesAsync();

                        if (depositTxsToDelete.Any())
                        {
                            _context.PigmyTransactions.RemoveRange(depositTxsToDelete);
                            await _context.SaveChangesAsync();
                        }
                    }
                }
            }

            // 5C. Pigmy Initial Opening Deposit (PV-{BranchID}-{yyyyMMdd}-OPN-{guid})
            if (voucherNos.Any(v => v.Contains("-OPN-", StringComparison.OrdinalIgnoreCase)) &&
                !string.IsNullOrWhiteSpace(primaryVoucher.Narration))
            {
                var accMatch = Regex.Match(primaryVoucher.Narration, @"A/C\s+([0-9A-Za-z-]+)");
                if (accMatch.Success)
                {
                    string pgAccNo = accMatch.Groups[1].Value.Trim();
                    string pgDigits = new string(pgAccNo.Where(char.IsDigit).ToArray());
                    var pAcc = await _context.PigmyAccounts.FirstOrDefaultAsync(p =>
                        p.AccountNo == pgAccNo || (pgDigits.Length == 14 && p.AccountNo == pgDigits));

                    if (pAcc != null)
                    {
                        var openTx = await _context.PigmyTransactions
                            .Where(pt => pt.PigmyAccountID == pAcc.PigmyAccountID &&
                                         pt.TransactionType == "DEPOSIT" &&
                                         Math.Abs(pt.CrAmount - primaryVoucher.TotalAmount) < 0.01m &&
                                         pt.Narration.Contains("Opening", StringComparison.OrdinalIgnoreCase))
                            .OrderByDescending(pt => pt.PigmyTransactionID)
                            .FirstOrDefaultAsync();

                        if (openTx != null)
                        {
                            pAcc.TotalDepositedAmount = Math.Max(0m, Math.Round(pAcc.TotalDepositedAmount - openTx.CrAmount, 2, MidpointRounding.AwayFromZero));
                            _context.Entry(pAcc).State = EntityState.Modified;
                            _context.PigmyTransactions.Remove(openTx);
                            await _context.SaveChangesAsync();
                        }

                        bool hasAnyRemainingActivity =
                            pAcc.IsLienMarked ||
                            await _context.PigmyTransactions.AnyAsync(t => t.PigmyAccountID == pAcc.PigmyAccountID) ||
                            await _context.PigmyCollections.AnyAsync(c => c.PigmyAccountId == pAcc.PigmyAccountID) ||
                            await _context.PigmyWithdrawals.AnyAsync(w => w.PigmyAccountID == pAcc.PigmyAccountID) ||
                            await _context.PigmyInterestLogs.AnyAsync(l => l.PigmyAccountId == pAcc.PigmyAccountID);

                        if (!hasAnyRemainingActivity)
                        {
                            int pgBranchId = pAcc.BranchID;
                            var openBals = await _context.PigmyOpeningBalances.Where(o => o.PigmyAccountID == pAcc.PigmyAccountID).ToListAsync();
                            if (openBals.Any()) _context.PigmyOpeningBalances.RemoveRange(openBals);

                            var agentTrfs = await _context.PigmyAgentAccountTransfers.Where(t => t.PigmyAccountID == pAcc.PigmyAccountID).ToListAsync();
                            if (agentTrfs.Any()) _context.PigmyAgentAccountTransfers.RemoveRange(agentTrfs);

                            _context.PigmyAccounts.Remove(pAcc);
                            affectedPigmyAccountIds.Remove(pAcc.PigmyAccountID);
                            await _context.SaveChangesAsync();
                            await SyncBranchPigmySequenceAsync(pgBranchId);
                        }
                        else
                        {
                            affectedPigmyAccountIds.Add(pAcc.PigmyAccountID);
                        }
                    }
                }
            }

            // 5D. Pigmy Interest Posting (PigmyInterestLogs / VCH-INT-*)
            var pigmyIntLogs = await _context.PigmyInterestLogs
                .Where(l => l.VoucherId.HasValue && voucherIds.Contains(l.VoucherId.Value))
                .ToListAsync();

            if (pigmyIntLogs.Any())
            {
                var vNoList = voucherNos.ToList();
                foreach (var log in pigmyIntLogs)
                {
                    bool isProvisionLog = string.Equals(log.PostingTarget?.Trim(), "Payable", StringComparison.OrdinalIgnoreCase);

                    var pAcc = await _context.PigmyAccounts.FindAsync(log.PigmyAccountId);
                    if (pAcc != null)
                    {
                        if (!isProvisionLog)
                        {
                            pAcc.TotalDepositedAmount = Math.Max(0m, Math.Round(pAcc.TotalDepositedAmount - log.InterestAmount, 2, MidpointRounding.AwayFromZero));
                            _context.Entry(pAcc).State = EntityState.Modified;
                        }
                        affectedPigmyAccountIds.Add(pAcc.PigmyAccountID);
                    }

                    var accountIntTxs = await _context.PigmyTransactions
                        .Where(pt => pt.PigmyAccountID == log.PigmyAccountId &&
                                     (pt.TransactionType == "INTEREST" || pt.TransactionType == "INTEREST_PROVISION"))
                        .ToListAsync();
                    var intTxs = accountIntTxs
                        .Where(pt => (!string.IsNullOrWhiteSpace(pt.ReferenceId) && vNoList.Any(vn => string.Equals(pt.ReferenceId.Trim(), vn.Trim(), StringComparison.OrdinalIgnoreCase))) ||
                                     (pt.Narration != null && vNoList.Any(vn => pt.Narration.Contains(vn, StringComparison.OrdinalIgnoreCase))) ||
                                     (!isProvisionLog && pt.TransactionType == "INTEREST" && Math.Abs(pt.CrAmount - log.InterestAmount) < 0.01m && pt.TransactionDate.Date == log.CalculationDate.Date) ||
                                     (isProvisionLog && pt.TransactionType == "INTEREST_PROVISION" && pt.TransactionDate.Date == log.CalculationDate.Date))
                        .ToList();

                    if (intTxs.Any())
                    {
                        _context.PigmyTransactions.RemoveRange(intTxs);
                    }
                }

                _context.PigmyInterestLogs.RemoveRange(pigmyIntLogs);
                await _context.SaveChangesAsync();
            }

            // 5E. Pigmy Agent Commission Payout (PigmyAgentCommissions / VCH-COMM-*)
            // Pre-calculated commission bill row returns to Status = "PENDING", VoucherId = null
            var agentComms = await _context.PigmyAgentCommissions
                .Where(c => c.VoucherId.HasValue && voucherIds.Contains(c.VoucherId.Value))
                .ToListAsync();

            if (agentComms.Any())
            {
                foreach (var comm in agentComms)
                {
                    comm.Status = "PENDING";
                    comm.VoucherId = null;
                    _context.Entry(comm).State = EntityState.Modified;
                }
                await _context.SaveChangesAsync();
            }

            // 5F. Pigmy Partial Withdrawals & Full Closures (PigmyWithdrawals / PigmyAccountClosures)
            if (voucherIds.Any() || voucherNos.Any())
            {
                var vNoList = voucherNos.ToList();
                var withdrawals = await _context.PigmyWithdrawals
                    .Where(w => (w.VoucherID.HasValue && voucherIds.Contains(w.VoucherID.Value)) ||
                                (w.VoucherNo != null && vNoList.Contains(w.VoucherNo)))
                    .ToListAsync();

                foreach (var w in withdrawals)
                {
                    // Reverse any linked Pigmy Settlement LoanCollection first
                    var wLoanCols = await _context.LoanCollections
                        .Include(c => c.Fees)
                        .Where(c => (w.LinkedLoanCollectionID.HasValue && c.LoanCollectionID == w.LinkedLoanCollectionID.Value) ||
                                    (c.PaymentMode == "Pigmy Settlement" && c.VoucherID.HasValue && voucherIds.Contains(c.VoucherID.Value)))
                        .ToListAsync();
                    foreach (var lc in wLoanCols)
                    {
                        await RollbackAndHardDeleteLoanCollectionAsync(
                            lc,
                            voucherIds,
                            voucherNos,
                            reversedSavingTxnIds,
                            affectedSavingAccountIds,
                            affectedPigmyAccountIds,
                            rolledBackLoanCollectionIds);
                    }

                    // Reverse any approved Saving Transfer credit once
                    if (vNoList.Any())
                    {
                        var savTxs = await _context.SavingTransactions
                            .Where(st => (st.VoucherID.HasValue && voucherIds.Contains(st.VoucherID.Value)) ||
                                         (st.VoucherNo != null && vNoList.Contains(st.VoucherNo)))
                            .ToListAsync();
                        foreach (var st in savTxs)
                        {
                            await ReverseAndHardDeleteSavingTxnOnceAsync(st, reversedSavingTxnIds, affectedSavingAccountIds);
                        }
                    }

                    var pAcc = await _context.PigmyAccounts.FindAsync(w.PigmyAccountID);
                    if (pAcc != null)
                    {
                        pAcc.TotalDepositedAmount = Math.Round(pAcc.TotalDepositedAmount + w.RequestedAmount, 2, MidpointRounding.AwayFromZero);
                        pAcc.TotalWithdrawnAmount = Math.Max(0m, Math.Round(pAcc.TotalWithdrawnAmount - w.RequestedAmount, 2, MidpointRounding.AwayFromZero));
                        pAcc.CurrentCycleNumber = w.CycleNumber;
                        pAcc.EffectiveStartDate = w.CycleStartSnapshot;
                        pAcc.LastWithdrawalDate = await _context.PigmyWithdrawals
                            .Where(x => x.PigmyAccountID == pAcc.PigmyAccountID && x.WithdrawalID != w.WithdrawalID)
                            .OrderByDescending(x => x.WithdrawalDate)
                            .ThenByDescending(x => x.WithdrawalID)
                            .Select(x => (DateTime?)x.WithdrawalDate)
                            .FirstOrDefaultAsync();
                        _context.Entry(pAcc).State = EntityState.Modified;
                        affectedPigmyAccountIds.Add(pAcc.PigmyAccountID);
                    }

                    var wTx = await _context.PigmyTransactions
                        .Where(pt => pt.PigmyAccountID == w.PigmyAccountID &&
                                     pt.TransactionType == "WITHDRAWAL" &&
                                     ((pt.ReferenceId != null && vNoList.Contains(pt.ReferenceId)) ||
                                      (Math.Abs(pt.DrAmount - w.RequestedAmount) < 0.01m && pt.TransactionDate.Date == w.WithdrawalDate.Date)))
                        .OrderByDescending(pt => pt.PigmyTransactionID)
                        .FirstOrDefaultAsync();

                    if (wTx != null)
                    {
                        _context.PigmyTransactions.Remove(wTx);
                    }

                    _context.PigmyWithdrawals.Remove(w);
                }

                if (withdrawals.Any())
                {
                    await _context.SaveChangesAsync();
                }

                // 5G. Pigmy Full Account Closures via PigmyAccountClosures snapshot table
                var closures = await _context.PigmyAccountClosures
                    .Where(c => (c.VoucherID.HasValue && voucherIds.Contains(c.VoucherID.Value)) ||
                                (c.VoucherNo != null && vNoList.Contains(c.VoucherNo)))
                    .ToListAsync();

                var handledClosureAccountIds = new HashSet<int>();
                foreach (var clo in closures)
                {
                    handledClosureAccountIds.Add(clo.PigmyAccountID);

                    var cLoanCols = await _context.LoanCollections
                        .Include(c => c.Fees)
                        .Where(c => (clo.LinkedLoanCollectionID.HasValue && c.LoanCollectionID == clo.LinkedLoanCollectionID.Value) ||
                                    (c.PaymentMode == "Pigmy Settlement" && c.VoucherID.HasValue && voucherIds.Contains(c.VoucherID.Value)))
                        .ToListAsync();
                    foreach (var lc in cLoanCols)
                    {
                        await RollbackAndHardDeleteLoanCollectionAsync(
                            lc,
                            voucherIds,
                            voucherNos,
                            reversedSavingTxnIds,
                            affectedSavingAccountIds,
                            affectedPigmyAccountIds,
                            rolledBackLoanCollectionIds);
                    }

                    if (vNoList.Any())
                    {
                        var savTxs = await _context.SavingTransactions
                            .Where(st => (st.VoucherID.HasValue && voucherIds.Contains(st.VoucherID.Value)) ||
                                         (st.VoucherNo != null && vNoList.Contains(st.VoucherNo)))
                            .ToListAsync();
                        foreach (var st in savTxs)
                        {
                            await ReverseAndHardDeleteSavingTxnOnceAsync(st, reversedSavingTxnIds, affectedSavingAccountIds);
                        }
                    }

                    var pAcc = await _context.PigmyAccounts.FindAsync(clo.PigmyAccountID);
                    if (pAcc != null)
                    {
                        DateTime effectiveBizDate = await ResolveBranchEffectiveBusinessDateAsync(pAcc.BranchID, clo.ClosureDate);
                        pAcc.TotalDepositedAmount = Math.Round(clo.GrossDepositBalance, 2, MidpointRounding.AwayFromZero);
                        pAcc.Status = !string.IsNullOrWhiteSpace(clo.PreviousAccountStatus) && clo.PreviousAccountStatus != "Closed"
                            ? clo.PreviousAccountStatus
                            : (pAcc.MaturityDate.Date <= effectiveBizDate ? "Matured" : "Active");

                        if (clo.WasLienMarked)
                        {
                            pAcc.IsLienMarked = true;
                            pAcc.LienLoanAccountNo = clo.PreviousLienLoanAccountNo;
                            pAcc.LienAmount = clo.PreviousLienAmount;
                        }

                        var releasedCollaterals = await _context.LoanDepositCollaterals
                            .Where(col => (col.CollateralType == "Pigmy" || col.CollateralType == "PigmyDeposit") &&
                                          col.DepositAccountID == pAcc.PigmyAccountID &&
                                          (col.LienStatus == "Released" || col.LienStatus == "Invoked"))
                            .ToListAsync();
                        foreach (var col in releasedCollaterals)
                        {
                            col.LienStatus = "Pledged";
                            col.LienReleasedDate = null;
                            col.CurrentDepositBalance = clo.GrossDepositBalance;
                        }

                        _context.Entry(pAcc).State = EntityState.Modified;
                        affectedPigmyAccountIds.Add(pAcc.PigmyAccountID);
                    }

                    var candidateCloTxs = await _context.PigmyTransactions
                        .Where(pt => pt.PigmyAccountID == clo.PigmyAccountID &&
                                     pt.TransactionType == "WITHDRAWAL")
                        .ToListAsync();
                    var cloTxs = candidateCloTxs
                        .Where(pt => (pt.ReferenceId != null && vNoList.Contains(pt.ReferenceId)) ||
                                     (pt.Narration != null && vNoList.Any(vn => pt.Narration.Contains(vn, StringComparison.OrdinalIgnoreCase))))
                        .ToList();
                    if (cloTxs.Any())
                    {
                        _context.PigmyTransactions.RemoveRange(cloTxs);
                    }

                    _context.PigmyAccountClosures.Remove(clo);
                }

                if (closures.Any())
                {
                    await _context.SaveChangesAsync();
                }

                // Legacy fallback for historical Pigmy Full Account Closure without PigmyAccountClosures row
                if (vNoList.Any())
                {
                    var closurePigmyTxsByRef = await _context.PigmyTransactions
                        .Where(pt => pt.TransactionType == "WITHDRAWAL" &&
                                     !handledClosureAccountIds.Contains(pt.PigmyAccountID) &&
                                     pt.ReferenceId != null &&
                                     vNoList.Contains(pt.ReferenceId))
                        .ToListAsync();

                    var candidateWithdrawalPigmyTxs = await _context.PigmyTransactions
                        .Where(pt => pt.TransactionType == "WITHDRAWAL" &&
                                     !handledClosureAccountIds.Contains(pt.PigmyAccountID) &&
                                     pt.Narration != null)
                        .ToListAsync();
                    var closurePigmyTxsByNarr = candidateWithdrawalPigmyTxs
                        .Where(pt => vNoList.Any(vn => pt.Narration!.Contains(vn, StringComparison.OrdinalIgnoreCase)))
                        .ToList();

                    var closurePigmyTxs = closurePigmyTxsByRef
                        .Concat(closurePigmyTxsByNarr)
                        .GroupBy(pt => pt.PigmyTransactionID)
                        .Select(g => g.First())
                        .ToList();

                    foreach (var cloTx in closurePigmyTxs)
                    {
                        var pAcc = await _context.PigmyAccounts.FindAsync(cloTx.PigmyAccountID);
                        if (pAcc != null)
                        {
                            DateTime effectiveBizDate = await ResolveBranchEffectiveBusinessDateAsync(pAcc.BranchID, cloTx.TransactionDate);
                            pAcc.TotalDepositedAmount = Math.Round(pAcc.TotalDepositedAmount + cloTx.DrAmount, 2, MidpointRounding.AwayFromZero);
                            pAcc.Status = pAcc.MaturityDate.Date <= effectiveBizDate ? "Matured" : "Active";
                            _context.Entry(pAcc).State = EntityState.Modified;
                            affectedPigmyAccountIds.Add(pAcc.PigmyAccountID);
                        }
                        _context.PigmyTransactions.Remove(cloTx);
                    }

                    if (closurePigmyTxs.Any())
                    {
                        await _context.SaveChangesAsync();
                    }
                }
            }
        }

        // =====================================================================
        // MODULE 6: SHARE & MEMBER
        // =====================================================================

        private async Task<bool> RollbackShareAndMemberModuleAsync(
            List<Voucher> voucherGroup,
            HashSet<int> voucherIds,
            HashSet<string> voucherNos)
        {
            bool shareOrMemberPurged = false;

            // Skip ShareTransactions belonging to LoanDisbursement here so LoanDisbursementReversalHelper reverses them once
            bool isLoanDisbursement = await _context.LoanDisbursements
                .AnyAsync(d => d.VoucherID.HasValue && voucherIds.Contains(d.VoucherID.Value));

            if (!isLoanDisbursement)
            {
                var shareTxns = await _context.ShareTransactions
                    .Where(st => st.VoucherId.HasValue && voucherIds.Contains(st.VoucherId.Value))
                    .ToListAsync();

                // Detect Share Allotment / Member Registration / Admission Fee vouchers for fallback hard-delete
                bool isShareOrMemberRegVoucher = voucherGroup.Any(v =>
                    (!string.IsNullOrWhiteSpace(v.VoucherNo) &&
                     (v.VoucherNo.StartsWith("VCH-SHR-", StringComparison.OrdinalIgnoreCase) ||
                      v.VoucherNo.StartsWith("VCH-ADM-", StringComparison.OrdinalIgnoreCase))) ||
                    (!string.IsNullOrWhiteSpace(v.Narration) &&
                     (v.Narration.Contains("सभासद नोंदणी", StringComparison.OrdinalIgnoreCase) ||
                      v.Narration.Contains("सभासद प्रवेश शुल्क", StringComparison.OrdinalIgnoreCase) ||
                      v.Narration.Contains("Admission Fee", StringComparison.OrdinalIgnoreCase) ||
                      v.Narration.Contains("भाग वाटप", StringComparison.OrdinalIgnoreCase))));

                var candidateMemberIdsFromVoucher = new HashSet<int>();
                if (isShareOrMemberRegVoucher)
                {
                    var detailMemberIds = voucherGroup
                        .SelectMany(v => v.VoucherDetails ?? Enumerable.Empty<VoucherDetail>())
                        .Where(d => d.MemberID.HasValue && d.MemberID.Value > 0)
                        .Select(d => d.MemberID!.Value)
                        .ToList();
                    foreach (var mId in detailMemberIds) candidateMemberIdsFromVoucher.Add(mId);

                    var detailCustomerIds = voucherGroup
                        .SelectMany(v => v.VoucherDetails ?? Enumerable.Empty<VoucherDetail>())
                        .Where(d => d.CustomerID.HasValue && d.CustomerID.Value > 0)
                        .Select(d => d.CustomerID!.Value)
                        .Distinct()
                        .ToList();
                    if (detailCustomerIds.Count > 0)
                    {
                        var custMemIds = await _context.Members
                            .Where(m => m.CustomerID.HasValue && detailCustomerIds.Contains(m.CustomerID.Value))
                            .Select(m => m.MemberID)
                            .ToListAsync();
                        foreach (var mId in custMemIds) candidateMemberIdsFromVoucher.Add(mId);
                    }

                    // Extract explicit MemberCode (MEM0001) or (M-1) token from Voucher Narration
                    var extractedCodes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                    foreach (var v in voucherGroup)
                    {
                        if (string.IsNullOrWhiteSpace(v.Narration)) continue;
                        foreach (Match mCode in Regex.Matches(v.Narration, @"\b(MEM\d+)\b", RegexOptions.IgnoreCase))
                        {
                            extractedCodes.Add(mCode.Groups[1].Value.Trim());
                        }
                        foreach (Match mIdTok in Regex.Matches(v.Narration, @"\(M-(\d+)\)", RegexOptions.IgnoreCase))
                        {
                            if (int.TryParse(mIdTok.Groups[1].Value, out int parsedMid) && parsedMid > 0)
                            {
                                candidateMemberIdsFromVoucher.Add(parsedMid);
                            }
                        }
                    }

                    if (extractedCodes.Count > 0)
                    {
                        var codeMemIds = await _context.Members
                            .Where(m => m.MemberCode != null && extractedCodes.Contains(m.MemberCode))
                            .Select(m => m.MemberID)
                            .ToListAsync();
                        foreach (var mId in codeMemIds) candidateMemberIdsFromVoucher.Add(mId);
                    }

                    // Fallback A: Unlinked Allotment ShareTransaction (VoucherId == null) for the same member/date
                    if (!shareTxns.Any() && candidateMemberIdsFromVoucher.Count > 0)
                    {
                        var voucherDates = voucherGroup.Select(v => v.VoucherDate.Date).Distinct().ToList();
                        var fallbackAccIds = await _context.ShareAccounts
                            .Where(sa => candidateMemberIdsFromVoucher.Contains(sa.MemberId))
                            .Select(sa => sa.ShareAccountId)
                            .ToListAsync();
                        if (fallbackAccIds.Count > 0)
                        {
                            shareTxns = await _context.ShareTransactions
                                .Where(st => st.VoucherId == null &&
                                             st.TransactionType == "Allotment" &&
                                             fallbackAccIds.Contains(st.ShareAccountId) &&
                                             voucherDates.Contains(st.TransactionDate.Date))
                                .ToListAsync();
                        }
                    }
                }

                if (shareTxns.Any())
                {
                    // 6A. Share Transfer (Transfer-Out + Transfer-In)
                    var outTxns = shareTxns.Where(t => t.TransactionType == "Transfer-Out").ToList();
                    var inTxns = shareTxns.Where(t => t.TransactionType == "Transfer-In").ToList();

                    if (outTxns.Any() || inTxns.Any())
                    {
                        foreach (var inTxn in inTxns)
                        {
                            var toAcc = await _context.ShareAccounts.FindAsync(inTxn.ShareAccountId);
                            if (toAcc != null)
                            {
                                if (toAcc.TotalShareCount < inTxn.NumberOfShares)
                                {
                                    throw new VoucherRollbackDomainException(
                                        StatusCodes.Status400BadRequest,
                                        $"हस्तांतरित शेअर्स पुढील व्यवहारात वापरले गेले असल्यामुळे शेअर ट्रान्सफर व्हाउचर डिलीट करता येत नाही (सध्याचे शेअर्स: {toAcc.TotalShareCount}, आवश्यक: {inTxn.NumberOfShares}).");
                                }

                                toAcc.TotalShareCount = Math.Max(0, toAcc.TotalShareCount - inTxn.NumberOfShares);
                                toAcc.TotalShareAmount = Math.Max(0m, toAcc.TotalShareAmount - inTxn.Amount);
                                _context.Entry(toAcc).State = EntityState.Modified;
                            }

                            ShareCertificate? newCert = await FindShareCertificateForTransactionAsync(inTxn);
                            long restoredFromNo = newCert?.FromShareNo ?? 0;
                            long restoredToNo = newCert?.ToShareNo ?? 0;

                            if (newCert != null)
                            {
                                var prints = await _context.ShareCertificatePrintHistories
                                    .Where(p => p.CertificateId == newCert.CertificateId)
                                    .ToListAsync();
                                if (prints.Any()) _context.ShareCertificatePrintHistories.RemoveRange(prints);
                                _context.ShareCertificates.Remove(newCert);
                            }

                            // Restore transferor certificate(s)
                            foreach (var outTxn in outTxns)
                            {
                                var fromCerts = await _context.ShareCertificates
                                    .Where(c => c.ShareAccountId == outTxn.ShareAccountId)
                                    .OrderByDescending(c => c.CertificateId)
                                    .ToListAsync();

                                foreach (var fc in fromCerts)
                                {
                                    if (fc.Status == "Transferred" &&
                                        ((restoredFromNo > 0 && fc.FromShareNo >= restoredFromNo && fc.ToShareNo <= restoredToNo) ||
                                         restoredFromNo == 0))
                                    {
                                        fc.Status = "Active";
                                        fc.CancellationReason = null;
                                        if (fc.ToShareNo >= fc.FromShareNo && fc.FromShareNo > 0)
                                        {
                                            fc.NumberOfShares = (int)(fc.ToShareNo - fc.FromShareNo + 1);
                                        }
                                        _context.Entry(fc).State = EntityState.Modified;
                                    }
                                    else if (restoredToNo > 0 && fc.FromShareNo == restoredToNo + 1)
                                    {
                                        fc.FromShareNo = restoredFromNo;
                                        fc.NumberOfShares = (int)(fc.ToShareNo - fc.FromShareNo + 1);
                                        _context.Entry(fc).State = EntityState.Modified;
                                    }
                                    else if (restoredFromNo > 0 && fc.ToShareNo == restoredFromNo - 1 && fc.Status == "Active")
                                    {
                                        fc.ToShareNo = restoredToNo;
                                        fc.NumberOfShares = (int)(fc.ToShareNo - fc.FromShareNo + 1);
                                        _context.Entry(fc).State = EntityState.Modified;
                                    }
                                }
                            }
                        }

                        foreach (var outTxn in outTxns)
                        {
                            var fromAcc = await _context.ShareAccounts.FindAsync(outTxn.ShareAccountId);
                            if (fromAcc != null)
                            {
                                fromAcc.TotalShareCount += outTxn.NumberOfShares;
                                fromAcc.TotalShareAmount += outTxn.Amount;
                                if (fromAcc.Status == "Closed") fromAcc.Status = "Active";
                                _context.Entry(fromAcc).State = EntityState.Modified;
                            }
                        }
                    }

                    // 6B. Share Allotment
                    var allotmentAccountRefs = new List<(int ShareAccountId, int MemberId)>();
                    foreach (var st in shareTxns.Where(t => t.TransactionType == "Allotment"))
                    {
                        var shAcc = await _context.ShareAccounts.FindAsync(st.ShareAccountId);
                        if (shAcc != null)
                        {
                            if (shAcc.TotalShareCount < st.NumberOfShares)
                            {
                                throw new VoucherRollbackDomainException(
                                    StatusCodes.Status400BadRequest,
                                    $"शेअर खात्यावरील ({shAcc.AccountNo}) शेअर्स आधीच हस्तांतरित किंवा परत केले गेले असल्यामुळे हे शेअर वाटप व्हाउचर डिलीट करता येत नाही.");
                            }

                            shAcc.TotalShareCount = Math.Max(0, shAcc.TotalShareCount - st.NumberOfShares);
                            shAcc.TotalShareAmount = Math.Max(0m, shAcc.TotalShareAmount - st.Amount);
                            _context.Entry(shAcc).State = EntityState.Modified;
                            allotmentAccountRefs.Add((shAcc.ShareAccountId, shAcc.MemberId));
                        }

                        var cert = await FindShareCertificateForTransactionAsync(st);
                        if (cert != null)
                        {
                            var prints = await _context.ShareCertificatePrintHistories
                                .Where(p => p.CertificateId == cert.CertificateId)
                                .ToListAsync();
                            if (prints.Any()) _context.ShareCertificatePrintHistories.RemoveRange(prints);
                            _context.ShareCertificates.Remove(cert);
                        }
                    }

                    // 6C. Share Withdrawal / Refund / Member Closure (VCH-SHR-WD-*)
                    bool isMemberClosureVoucher = voucherGroup.Any(v =>
                        v.Narration != null &&
                        (v.Narration.Contains("Member Closure", StringComparison.OrdinalIgnoreCase) ||
                         v.Narration.Contains("सभासदत्व रद्द")));

                    foreach (var st in shareTxns.Where(t => t.TransactionType == "Withdrawal" || t.TransactionType == "Refund"))
                    {
                        var shAcc = await _context.ShareAccounts.FindAsync(st.ShareAccountId);
                        if (shAcc != null)
                        {
                            shAcc.TotalShareCount += st.NumberOfShares;
                            shAcc.TotalShareAmount += st.Amount;
                            shAcc.Status = "Active";
                            _context.Entry(shAcc).State = EntityState.Modified;

                            var surrenderedCerts = await _context.ShareCertificates
                                .Where(c => c.ShareAccountId == shAcc.ShareAccountId &&
                                            (c.Status == "Surrendered" || c.Status == "Cancelled"))
                                .ToListAsync();
                            foreach (var sc in surrenderedCerts)
                            {
                                sc.Status = "Active";
                                sc.CancellationReason = null;
                                if (sc.ToShareNo >= sc.FromShareNo && sc.FromShareNo > 0)
                                {
                                    sc.NumberOfShares = (int)(sc.ToShareNo - sc.FromShareNo + 1);
                                }
                                _context.Entry(sc).State = EntityState.Modified;
                            }

                            bool isTxnMemberClosure = isMemberClosureVoucher ||
                                                      (st.Narration != null && st.Narration.Contains("Member Closure", StringComparison.OrdinalIgnoreCase));
                            if (isTxnMemberClosure && shAcc.MemberId > 0)
                            {
                                var member = await _context.Members.FindAsync(shAcc.MemberId);
                                if (member != null && member.Status == "Closed")
                                {
                                    member.Status = "Active";
                                    _context.Entry(member).State = EntityState.Modified;
                                }
                            }
                        }
                    }

                    _context.ShareTransactions.RemoveRange(shareTxns);
                    await _context.SaveChangesAsync();

                    // Hard-delete 0-share ShareAccounts and 0-share Member rows left behind after cancelling initial Share Allotment
                    foreach (var accRef in allotmentAccountRefs.Distinct())
                    {
                        var (accRemoved, memRemoved) = await ShareCleanupHelper.PurgeZeroShareAccountAndOrphanMemberAsync(
                            _context,
                            accRef.ShareAccountId,
                            accRef.MemberId,
                            reseedIdentities: false);
                        if (accRemoved || memRemoved) shareOrMemberPurged = true;
                        candidateMemberIdsFromVoucher.Remove(accRef.MemberId);
                    }
                }

                // Fallback B: Hard-delete 0-share Member row created by Admission-Fee-Only voucher (VCH-ADM-*) or unlinked Member registration
                if (isShareOrMemberRegVoucher && candidateMemberIdsFromVoucher.Count > 0)
                {
                    foreach (int candMemId in candidateMemberIdsFromVoucher)
                    {
                        var (accRemoved, memRemoved) = await ShareCleanupHelper.PurgeZeroShareAccountAndOrphanMemberAsync(
                            _context,
                            shareAccountId: null,
                            memberId: candMemId,
                            reseedIdentities: false);
                        if (accRemoved || memRemoved) shareOrMemberPurged = true;
                    }
                }
            }

            // 6D. Dividend Distributions
            var dividends = await _context.DividendDistributions
                .Where(d => d.VoucherId.HasValue && voucherIds.Contains(d.VoucherId.Value))
                .ToListAsync();

            if (dividends.Any())
            {
                _context.DividendDistributions.RemoveRange(dividends);
                await _context.SaveChangesAsync();
            }

            return shareOrMemberPurged;
        }

        private async Task<ShareCertificate?> FindShareCertificateForTransactionAsync(ShareTransaction st)
        {
            if (!string.IsNullOrWhiteSpace(st.Narration))
            {
                var match = Regex.Match(st.Narration, @"Cert(?:ificate)?(?:\s*No)?:\s*([A-Za-z0-9-]+)", RegexOptions.IgnoreCase);
                if (match.Success)
                {
                    string certNo = match.Groups[1].Value.Trim();
                    var exact = await _context.ShareCertificates
                        .FirstOrDefaultAsync(c => c.ShareAccountId == st.ShareAccountId && c.CertificateNo == certNo);
                    if (exact != null) return exact;
                }
            }

            return await _context.ShareCertificates
                .Where(c => c.ShareAccountId == st.ShareAccountId &&
                            c.NumberOfShares == st.NumberOfShares &&
                            c.IssueDate.Date == st.TransactionDate.Date)
                .OrderByDescending(c => c.CertificateId)
                .FirstOrDefaultAsync();
        }

        // =====================================================================
        // MODULE 7: LOAN, NPA & LEGAL
        // =====================================================================

        private async Task RollbackLoanNpaLegalModuleAsync(
            Voucher primaryVoucher,
            HashSet<int> voucherIds,
            HashSet<string> voucherNos,
            HashSet<int> reversedSavingTxnIds,
            HashSet<int> affectedSavingAccountIds,
            HashSet<int> affectedPigmyAccountIds,
            HashSet<int> rolledBackLoanCollectionIds)
        {
            // 7A. Loan Disbursements
            var disbursements = await _context.LoanDisbursements
                .Include(d => d.Deductions)
                .Where(d => d.VoucherID.HasValue && voucherIds.Contains(d.VoucherID.Value))
                .ToListAsync();

            if (disbursements.Any())
            {
                // Reverse any credited SavingTransactions first via our idempotent tracker
                await ReverseAllSavingTransactionsByVoucherNosAsync(voucherNos, reversedSavingTxnIds, affectedSavingAccountIds);
                await _context.SaveChangesAsync();

                foreach (var disb in disbursements)
                {
                    await LoanDisbursementReversalHelper.ReverseAndDeleteDisbursementAsync(
                        _context,
                        disb,
                        primaryVoucher,
                        deleteVoucherRecord: false);
                }
                await _context.SaveChangesAsync();
            }

            // 7B. Loan Collections (Single-branch, Cross-branch IBT, OTS, Demand, FD Settlement)
            var collections = await _context.LoanCollections
                .Include(c => c.Fees)
                .Where(c => (c.VoucherID.HasValue && voucherIds.Contains(c.VoucherID.Value)) ||
                            (c.HomeBranchVoucherID.HasValue && voucherIds.Contains(c.HomeBranchVoucherID.Value)))
                .ToListAsync();

            foreach (var lc in collections)
            {
                await RollbackAndHardDeleteLoanCollectionAsync(
                    lc,
                    voucherIds,
                    voucherNos,
                    reversedSavingTxnIds,
                    affectedSavingAccountIds,
                    affectedPigmyAccountIds,
                    rolledBackLoanCollectionIds);
            }

            // 7C. Section 101 / 91 Legal Expenses (LEG-* / Sec101LegalExpenses) & Rule 107 Settlement Vouchers
            var settledExecutions = await _context.Sec101AttachmentAuctions
                .Include(e => e.Case)
                .Where(e => e.SettlementVoucherId.HasValue && voucherIds.Contains(e.SettlementVoucherId.Value))
                .ToListAsync();

            foreach (var settled in settledExecutions)
            {
                settled.SettlementVoucherId = null;
                settled.SurplusAmount = null;
                settled.Status = "AUCTION_COMPLETED";
                if (settled.Case != null && settled.Case.Status == "CLOSED_RECOVERED")
                {
                    settled.Case.Status = "EXECUTION_RULE107";
                    settled.Case.ClosedDate = null;
                    settled.Case.ClosedReason = null;
                }
            }

            var legalExpenses = await _context.Sec101LegalExpenses
                .Where(e => e.VoucherId.HasValue && voucherIds.Contains(e.VoucherId.Value))
                .ToListAsync();

            if (legalExpenses.Any())
            {
                var principalLegalExpenses = legalExpenses
                    .Where(e => e.CapitalizeToLoanPrincipal && e.IsPrincipalApplied && e.LoanAccountId > 0)
                    .ToList();
                var rolledBackPrincipalLoanIds = new HashSet<int>();
                if (principalLegalExpenses.Any())
                {
                    var groupedByLoan = principalLegalExpenses
                        .GroupBy(e => e.LoanAccountId)
                        .Select(g => new { LoanAccountId = g.Key, TotalAmount = g.Sum(x => x.Amount) })
                        .ToList();

                    var affectedPrincipalLoans = new Dictionary<int, (LoanAccount Loan, decimal TotalAmount)>();
                    foreach (var grp in groupedByLoan)
                    {
                        var loan = await _context.LoanAccounts.FindAsync(grp.LoanAccountId);
                        if (loan != null)
                        {
                            if (loan.CapitalizedRecoveryCharges < grp.TotalAmount - 0.01m || loan.PrincipalBalance < grp.TotalAmount - 0.01m)
                            {
                                throw new VoucherRollbackDomainException(
                                    StatusCodes.Status400BadRequest,
                                    $"या खर्चाची मुद्दल रक्कम (₹{grp.TotalAmount:N2}) कर्ज वसुलीतून आधीच वसूल झालेली असल्याने हे व्हाउचर डिलीट करता येत नाही.");
                            }
                            affectedPrincipalLoans[grp.LoanAccountId] = (loan, grp.TotalAmount);
                        }
                    }

                    foreach (var kv in affectedPrincipalLoans.Values)
                    {
                        kv.Loan.PrincipalBalance = Math.Max(0m, Math.Round(kv.Loan.PrincipalBalance - kv.TotalAmount, 2, MidpointRounding.AwayFromZero));
                        kv.Loan.CapitalizedRecoveryCharges = Math.Max(0m, Math.Round(kv.Loan.CapitalizedRecoveryCharges - kv.TotalAmount, 2, MidpointRounding.AwayFromZero));
                        _context.Entry(kv.Loan).State = EntityState.Modified;
                        rolledBackPrincipalLoanIds.Add(kv.Loan.LoanAccountID);
                    }
                }

                var legalOverdueRows = await _context.OverdueRecoveryLedgers
                    .Where(o => o.VoucherID.HasValue && voucherIds.Contains(o.VoucherID.Value) && o.DebitAmount > 0)
                    .ToListAsync();

                if (legalOverdueRows.Any())
                {
                    var affectedLoanIds = legalOverdueRows.Select(r => r.LoanAccountID).Distinct().ToList();
                    foreach (int lid in affectedLoanIds)
                    {
                        decimal totalDebits = await _context.OverdueRecoveryLedgers
                            .Where(o => o.LoanAccountID == lid)
                            .SumAsync(o => (decimal?)o.DebitAmount) ?? 0m;
                        decimal totalCredits = await _context.OverdueRecoveryLedgers
                            .Where(o => o.LoanAccountID == lid)
                            .SumAsync(o => (decimal?)o.CreditAmount) ?? 0m;
                        decimal removingDebit = legalOverdueRows.Where(r => r.LoanAccountID == lid).Sum(r => r.DebitAmount);
                        if (totalCredits > (totalDebits - removingDebit + 0.01m))
                        {
                            throw new VoucherRollbackDomainException(
                                StatusCodes.Status400BadRequest,
                                "या कायदेशीर खर्च व्हाउचरची रक्कम कर्ज वसुलीतून आधीच वसूल झालेली असल्याने हे व्हाउचर डिलीट करता येत नाही.");
                        }
                    }
                    _context.OverdueRecoveryLedgers.RemoveRange(legalOverdueRows);
                }

                // Sync fee totals back onto Sec101NoticeHistory and Sec101CaseMaster
                var noticeIdsToSync = legalExpenses.Where(e => e.NoticeId.HasValue && e.NoticeId.Value > 0).Select(e => e.NoticeId!.Value).Distinct().ToList();
                if (noticeIdsToSync.Any())
                {
                    var notices = await _context.Sec101NoticeHistories.Where(n => noticeIdsToSync.Contains(n.NoticeId)).ToListAsync();
                    foreach (var n in notices)
                    {
                        decimal removedFee = legalExpenses.Where(e => e.NoticeId == n.NoticeId).Sum(e => e.Amount);
                        n.NoticeFee = Math.Max(0m, n.NoticeFee - removedFee);
                        n.TotalDemandAmount = Math.Max(0m, n.PrincipalDue + n.InterestDue + n.PenalInterestDue + n.NoticeFee);
                    }
                }

                var courtCaseIds = legalExpenses
                    .Where(e => e.CaseId.HasValue && e.CaseId.Value > 0 && string.Equals(e.ExpenseType, "COURT_FEE", StringComparison.OrdinalIgnoreCase))
                    .Select(e => e.CaseId!.Value)
                    .Distinct()
                    .ToList();
                if (courtCaseIds.Any())
                {
                    var cases = await _context.Sec101CaseMasters.Where(c => courtCaseIds.Contains(c.CaseId)).ToListAsync();
                    foreach (var c in cases)
                    {
                        decimal removedCourtFee = legalExpenses
                            .Where(e => e.CaseId == c.CaseId && string.Equals(e.ExpenseType, "COURT_FEE", StringComparison.OrdinalIgnoreCase))
                            .Sum(e => e.Amount);
                        c.CourtFeeAmount = Math.Max(0m, c.CourtFeeAmount - removedCourtFee);
                    }
                }

                _context.Sec101LegalExpenses.RemoveRange(legalExpenses);
                await _context.SaveChangesAsync();

                foreach (int lid in rolledBackPrincipalLoanIds)
                {
                    var loanAcc = await _context.LoanAccounts.FirstOrDefaultAsync(l => l.LoanAccountID == lid);
                    if (loanAcc == null) continue;
                    var schedules = await _context.LoanInstallmentSchedules
                        .Where(s => s.LoanAccountID == lid)
                        .OrderBy(s => s.InstallmentNo)
                        .ToListAsync();
                    if (schedules.Any())
                    {
                        var loanCollectionsForSync = await _context.LoanCollections
                            .Where(c => c.LoanAccountID == lid)
                            .ToListAsync();
                        LoanScheduleGenerator.SynchronizeSchedules(loanAcc, schedules, loanCollectionsForSync);
                        foreach (var s in schedules) _context.Entry(s).State = EntityState.Modified;
                    }
                }
                if (rolledBackPrincipalLoanIds.Any())
                {
                    await _context.SaveChangesAsync();
                }
            }

            // 7D. Batch Loan Interest Posting (PostInterestBatch) & NPA Contra / Provision (HQ-JV-* / JV-LN-INT-*)
            await RollbackBatchLoanInterestAndNpaAsync(primaryVoucher, voucherIds, voucherNos);
        }

        private async Task RollbackAndHardDeleteLoanCollectionAsync(
            LoanCollection collection,
            HashSet<int> voucherIds,
            HashSet<string> voucherNos,
            HashSet<int> reversedSavingTxnIds,
            HashSet<int> affectedSavingAccountIds,
            HashSet<int> affectedPigmyAccountIds,
            HashSet<int> rolledBackLoanCollectionIds)
        {
            if (!rolledBackLoanCollectionIds.Add(collection.LoanCollectionID))
            {
                return;
            }

            var loanAccount = await _context.LoanAccounts.FindAsync(collection.LoanAccountID);
            if (loanAccount != null)
            {
                decimal chargesRestored = Math.Min(collection.PrincipalCollected, Math.Max(0m, collection.ChargesPrincipalCollected));
                decimal remPrinRestore = Math.Max(0m, collection.PrincipalCollected - chargesRestored);
                loanAccount.PrincipalBalance = Math.Round(loanAccount.PrincipalBalance + collection.PrincipalCollected, 2, MidpointRounding.AwayFromZero);
                if (chargesRestored > 0m)
                {
                    loanAccount.CapitalizedRecoveryCharges = Math.Round(loanAccount.CapitalizedRecoveryCharges + chargesRestored, 2, MidpointRounding.AwayFromZero);
                }
                loanAccount.PurePrincipalBalance = Math.Min(
                    Math.Max(0m, loanAccount.PrincipalBalance - loanAccount.CapitalizedRecoveryCharges - loanAccount.CapitalizedInterestAmount),
                    Math.Round(loanAccount.PurePrincipalBalance + remPrinRestore, 2, MidpointRounding.AwayFromZero));

                decimal bookedPenaltyToRestore = collection.BookedPenaltySettled ?? collection.PenaltyInterestCollected;
                decimal penaltyToRestore = bookedPenaltyToRestore + collection.PenaltyWaived;
                if (penaltyToRestore > 0)
                {
                    loanAccount.OverdueInterestBalance = Math.Round(loanAccount.OverdueInterestBalance + penaltyToRestore, 2, MidpointRounding.AwayFromZero);
                }
                if (collection.PenaltyInterestCollected > 0 &&
                    loanAccount.LastPenalPostingDate.HasValue &&
                    loanAccount.LastPenalPostingDate.Value.Date == collection.CollectionDate.Date)
                {
                    loanAccount.LastPenalPostingDate = collection.PrevLastPenalPostingDate;
                }

                // Check for exact pre-settlement snapshot tag [PreIntBal:...|PreIntDt:...] from FD Settlement
                bool appliedPreSettlementSnapshot = false;
                if (!string.IsNullOrWhiteSpace(collection.Remarks))
                {
                    var snapMatch = Regex.Match(collection.Remarks, @"\[PreIntBal:([0-9.\-]+)\|PreIntDt:([0-9\-A-Za-z]+)\]");
                    if (snapMatch.Success &&
                        decimal.TryParse(snapMatch.Groups[1].Value, NumberStyles.Any, CultureInfo.InvariantCulture, out decimal preIntBal))
                    {
                        loanAccount.InterestBalance = Math.Round(Math.Max(0m, preIntBal), 2, MidpointRounding.AwayFromZero);
                        string dtToken = snapMatch.Groups[2].Value.Trim();
                        if (string.Equals(dtToken, "NULL", StringComparison.OrdinalIgnoreCase))
                        {
                            loanAccount.LastInterestPostingDate = null;
                        }
                        else if (DateTime.TryParseExact(dtToken, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out DateTime parsedDt))
                        {
                            loanAccount.LastInterestPostingDate = parsedDt;
                        }
                        appliedPreSettlementSnapshot = true;
                    }
                }

                if (!appliedPreSettlementSnapshot)
                {
                    decimal receivableToRestore = collection.ReceivableInterestCollected + collection.InterestWaived;
                    if (receivableToRestore > 0)
                    {
                        loanAccount.InterestBalance = Math.Round(loanAccount.InterestBalance + receivableToRestore, 2, MidpointRounding.AwayFromZero);
                    }
                }

                if ((loanAccount.Status == "Closed" || loanAccount.Status == "Closed_OTS") &&
                    (loanAccount.PrincipalBalance > 0.009m || loanAccount.InterestBalance > 0.009m || loanAccount.OverdueInterestBalance > 0.009m))
                {
                    loanAccount.Status = "Active";
                    await Helpers.DepositLienHelper.RestoreLiensForReopenedLoanAsync(_context, loanAccount);
                    if (!string.IsNullOrWhiteSpace(collection.ReceiptNo))
                    {
                        var autoClosedCases = await _context.Sec101CaseMasters
                            .Include(c => c.Executions)
                            .Include(c => c.HearingLogs)
                            .Where(c => c.LoanAccountId == loanAccount.LoanAccountID &&
                                        c.Status == "CLOSED_RECOVERED" &&
                                        c.ClosedReason != null &&
                                        c.ClosedReason.Contains(collection.ReceiptNo))
                            .ToListAsync();
                        foreach (var ac in autoClosedCases)
                        {
                            ac.Status = ac.Executions.Any() ? "EXECUTION_RULE107"
                                : ((ac.CertificateDate.HasValue || ac.AwardDate.HasValue) ? "CERTIFICATE_ISSUED"
                                : (ac.HearingLogs.Any() ? "HEARING" : "FILED"));
                            ac.ClosedDate = null;
                            ac.ClosedReason = null;
                        }
                    }
                }
            }

            // Reverse Pigmy Transfer if used
            if ((collection.PaymentMode == "Pigmy Transfer" || collection.PaymentMode == "Pigmy") &&
                collection.SourcePigmyAccountID.HasValue && collection.SourcePigmyAccountID.Value > 0)
            {
                decimal totalDeducted = collection.TotalAmountReceived + (collection.Fees?.Sum(f => f.Amount) ?? 0m);
                var pigmyAcc = await _context.PigmyAccounts.FindAsync(collection.SourcePigmyAccountID.Value);
                if (pigmyAcc != null)
                {
                    pigmyAcc.TotalDepositedAmount = Math.Round(pigmyAcc.TotalDepositedAmount + totalDeducted, 2, MidpointRounding.AwayFromZero);
                    pigmyAcc.TotalWithdrawnAmount = Math.Max(0m, Math.Round(pigmyAcc.TotalWithdrawnAmount - totalDeducted, 2, MidpointRounding.AwayFromZero));
                    if (collection.PigmyTransferType == "CLOSURE" && pigmyAcc.Status == "Closed")
                    {
                        DateTime effectiveBizDate = await ResolveBranchEffectiveBusinessDateAsync(pigmyAcc.BranchID, collection.CollectionDate);
                        pigmyAcc.Status = pigmyAcc.MaturityDate.Date <= effectiveBizDate ? "Matured" : "Active";
                    }
                    _context.Entry(pigmyAcc).State = EntityState.Modified;
                    affectedPigmyAccountIds.Add(pigmyAcc.PigmyAccountID);

                    if (!string.IsNullOrWhiteSpace(collection.ReceiptNo))
                    {
                        var pigmyTxns = await _context.PigmyTransactions
                            .Where(pt => pt.PigmyAccountID == pigmyAcc.PigmyAccountID &&
                                         (pt.ReferenceId == collection.ReceiptNo || pt.Narration.Contains(collection.ReceiptNo)))
                            .ToListAsync();
                        if (pigmyTxns.Any())
                        {
                            _context.PigmyTransactions.RemoveRange(pigmyTxns);
                        }
                    }
                }
            }

            // Reverse Saving Transfer ONCE (never double-refunding!)
            if (collection.PaymentMode == "Saving Transfer" || collection.PaymentMode == "Saving")
            {
                var vNoList = voucherNos.ToList();
                var candidateSavTxns = await _context.SavingTransactions
                    .Where(st => (st.VoucherNo != null && vNoList.Contains(st.VoucherNo)) ||
                                 (!string.IsNullOrEmpty(collection.ReceiptNo) && st.Narration != null && st.Narration.Contains(collection.ReceiptNo)))
                    .ToListAsync();

                if (candidateSavTxns.Any())
                {
                    foreach (var st in candidateSavTxns)
                    {
                        await ReverseAndHardDeleteSavingTxnOnceAsync(st, reversedSavingTxnIds, affectedSavingAccountIds);
                    }
                }
            }

            // Remove associated LoanCollectionFees
            var fees = (collection.Fees != null && collection.Fees.Any())
                ? collection.Fees.ToList()
                : await _context.LoanCollectionFees.Where(f => f.LoanCollectionID == collection.LoanCollectionID).ToListAsync();
            if (fees.Any())
            {
                _context.LoanCollectionFees.RemoveRange(fees);
            }

            // Remove any OverdueInterestLedgers / OverdueRecoveryLedgers linked to this collection
            var colVoucherIds = new HashSet<int>(voucherIds);
            if (collection.VoucherID.HasValue) colVoucherIds.Add(collection.VoucherID.Value);
            if (collection.HomeBranchVoucherID.HasValue) colVoucherIds.Add(collection.HomeBranchVoucherID.Value);

            var colOverdueInt = await _context.OverdueInterestLedgers
                .Where(o => (o.VoucherID.HasValue && colVoucherIds.Contains(o.VoucherID.Value)) ||
                            (!string.IsNullOrEmpty(collection.ReceiptNo) && o.Particulars.Contains(collection.ReceiptNo)))
                .ToListAsync();
            if (colOverdueInt.Any())
            {
                foreach (var oi in colOverdueInt)
                {
                    if (loanAccount != null && oi.LoanAccountID == loanAccount.LoanAccountID && oi.DebitAmount > 0)
                    {
                        loanAccount.InterestProvisionBalance = Math.Round(loanAccount.InterestProvisionBalance + oi.DebitAmount, 2, MidpointRounding.AwayFromZero);
                    }
                }
                _context.OverdueInterestLedgers.RemoveRange(colOverdueInt);
            }

            var colOverdueRec = await _context.OverdueRecoveryLedgers
                .Where(o => (o.VoucherID.HasValue && colVoucherIds.Contains(o.VoucherID.Value)) ||
                            (!string.IsNullOrEmpty(collection.ReceiptNo) && o.Particulars.Contains(collection.ReceiptNo)))
                .ToListAsync();
            if (colOverdueRec.Any())
            {
                _context.OverdueRecoveryLedgers.RemoveRange(colOverdueRec);
            }

            collection.VoucherID = null;
            collection.HomeBranchVoucherID = null;
            _context.LoanCollections.Remove(collection);
            await _context.SaveChangesAsync();

            if (loanAccount != null)
            {
                var remainingCols = await _context.LoanCollections
                    .Where(c => c.LoanAccountID == loanAccount.LoanAccountID)
                    .OrderByDescending(c => c.CollectionDate)
                    .ThenByDescending(c => c.LoanCollectionID)
                    .ToListAsync();

                loanAccount.LastInstallmentPaidDate = remainingCols.FirstOrDefault(c => c.TotalAmountReceived > 0m)?.CollectionDate;
                _context.Entry(loanAccount).State = EntityState.Modified;

                var allSchedules = await _context.LoanInstallmentSchedules
                    .Where(s => s.LoanAccountID == loanAccount.LoanAccountID)
                    .OrderBy(s => s.InstallmentNo)
                    .ToListAsync();

                if (allSchedules.Any())
                {
                    LoanScheduleGenerator.SynchronizeSchedules(loanAccount, allSchedules, remainingCols);
                    foreach (var sch in allSchedules)
                    {
                        _context.Entry(sch).State = EntityState.Modified;
                    }
                }

                await _context.SaveChangesAsync();
            }
        }

        private async Task RollbackBatchLoanInterestAndNpaAsync(
            Voucher primaryVoucher,
            HashSet<int> voucherIds,
            HashSet<string> voucherNos)
        {
            var vNoList = voucherNos.ToList();
            bool reversedFromSnapshot = false;

            if (vNoList.Any())
            {
                var batchAudit = await _context.AuditLogs
                    .Where(a => a.Action == "LOAN_INTEREST_POSTING_BATCH" &&
                                a.EntityID != null &&
                                vNoList.Contains(a.EntityID))
                    .OrderByDescending(a => a.AuditLogID)
                    .FirstOrDefaultAsync();

                if (batchAudit?.Details != null)
                {
                    int snapIdx = batchAudit.Details.IndexOf(BatchSnapshotPrefix, StringComparison.Ordinal);
                    if (snapIdx >= 0)
                    {
                        int jsonStart = snapIdx + BatchSnapshotPrefix.Length;
                        int jsonEnd = batchAudit.Details.LastIndexOf(']');
                        if (jsonEnd > jsonStart)
                        {
                            string json = batchAudit.Details.Substring(jsonStart, jsonEnd - jsonStart);
                            var snapshots = JsonSerializer.Deserialize<List<LoanInterestBatchAccountSnapshot>>(json);
                            if (snapshots != null && snapshots.Any())
                            {
                                foreach (var snap in snapshots)
                                {
                                    var loan = await _context.LoanAccounts.FindAsync(snap.LoanAccountID);
                                    if (loan == null) continue;

                                    if (snap.HasRegularInterest && snap.Interest > 0)
                                    {
                                        if (snap.Capitalized)
                                        {
                                            loan.PrincipalBalance = Math.Max(0m, Math.Round(loan.PrincipalBalance - snap.Interest, 2, MidpointRounding.AwayFromZero));
                                            loan.CapitalizedInterestAmount = Math.Max(0m, Math.Round(loan.CapitalizedInterestAmount - snap.Interest, 2, MidpointRounding.AwayFromZero));
                                        }
                                        else
                                        {
                                            loan.InterestBalance = Math.Max(0m, Math.Round(loan.InterestBalance - snap.Interest, 2, MidpointRounding.AwayFromZero));
                                        }

                                        loan.LastInterestPostingDate = snap.PrevLastPaidDate;
                                    }

                                    if (snap.PenalInterest > 0)
                                    {
                                        loan.OverdueInterestBalance = Math.Max(0m, Math.Round(loan.OverdueInterestBalance - snap.PenalInterest, 2, MidpointRounding.AwayFromZero));
                                        loan.LastPenalPostingDate = snap.PrevLastPenalPostingDate;
                                    }
                                    _context.Entry(loan).State = EntityState.Modified;
                                }
                                reversedFromSnapshot = true;
                            }
                        }
                    }
                }
            }

            // Fallback for older Loan Interest Run vouchers created before JSON snapshot tagging
            if (!reversedFromSnapshot &&
                !string.IsNullOrWhiteSpace(primaryVoucher.Narration) &&
                primaryVoucher.Narration.StartsWith("Loan Interest Run", StringComparison.OrdinalIgnoreCase))
            {
                var detailLedgerIds = (primaryVoucher.VoucherDetails ?? new List<VoucherDetail>())
                    .Where(vd => vd.DrCr == "Dr")
                    .Select(vd => vd.LedgerID)
                    .Distinct()
                    .ToList();

                var matchingSchemeIds = await _context.LoanRates
                    .Where(r => (r.LoanLedgerID.HasValue && detailLedgerIds.Contains(r.LoanLedgerID.Value)) ||
                                (r.ReceivableInterestLedgerID.HasValue && detailLedgerIds.Contains(r.ReceivableInterestLedgerID.Value)))
                    .Select(r => r.LoanRateID)
                    .ToListAsync();

                if (matchingSchemeIds.Any())
                {
                    var candidateLoans = await _context.LoanAccounts
                        .Where(l => l.BranchID == primaryVoucher.BranchID &&
                                    matchingSchemeIds.Contains(l.LoanRateID) &&
                                    l.LastInterestPostingDate.HasValue &&
                                    l.LastInterestPostingDate.Value.Date == primaryVoucher.VoucherDate.Date)
                        .ToListAsync();

                    decimal remainingDrToReverse = (primaryVoucher.VoucherDetails ?? new List<VoucherDetail>())
                        .Where(vd => vd.DrCr == "Dr")
                        .Sum(vd => vd.Amount);

                    foreach (var loan in candidateLoans)
                    {
                        if (remainingDrToReverse <= 0.009m) break;
                        if (loan.InterestBalance > 0)
                        {
                            decimal deduct = Math.Min(loan.InterestBalance, remainingDrToReverse);
                            loan.InterestBalance = Math.Max(0m, Math.Round(loan.InterestBalance - deduct, 2, MidpointRounding.AwayFromZero));
                            remainingDrToReverse -= deduct;
                        }
                        else if (loan.CapitalizedInterestAmount > 0)
                        {
                            decimal deduct = Math.Min(loan.CapitalizedInterestAmount, remainingDrToReverse);
                            loan.CapitalizedInterestAmount = Math.Max(0m, Math.Round(loan.CapitalizedInterestAmount - deduct, 2, MidpointRounding.AwayFromZero));
                            loan.PrincipalBalance = Math.Max(0m, Math.Round(loan.PrincipalBalance - deduct, 2, MidpointRounding.AwayFromZero));
                            remainingDrToReverse -= deduct;
                        }
                        loan.LastInterestPostingDate = null;
                        _context.Entry(loan).State = EntityState.Modified;
                    }
                }
            }

            // Clean OverdueInterestLedgers & OverdueRecoveryLedgers (NPA Contra HQ-JV-* / Monthly Interest JV-LN-INT-*)
            var overdueIntRows = await _context.OverdueInterestLedgers
                .Where(o => o.VoucherID.HasValue && voucherIds.Contains(o.VoucherID.Value))
                .ToListAsync();

            if (overdueIntRows.Any())
            {
                foreach (var oi in overdueIntRows)
                {
                    var loan = await _context.LoanAccounts.FindAsync(oi.LoanAccountID);
                    if (loan != null)
                    {
                        decimal netContra = oi.CreditAmount - oi.DebitAmount;
                        if (netContra > 0)
                        {
                            loan.InterestProvisionBalance = Math.Max(0m, Math.Round(loan.InterestProvisionBalance - netContra, 2, MidpointRounding.AwayFromZero));
                            _context.Entry(loan).State = EntityState.Modified;
                        }
                    }
                }
                _context.OverdueInterestLedgers.RemoveRange(overdueIntRows);
            }

            var overdueRecRows = await _context.OverdueRecoveryLedgers
                .Where(o => o.VoucherID.HasValue && voucherIds.Contains(o.VoucherID.Value))
                .ToListAsync();

            if (overdueRecRows.Any())
            {
                _context.OverdueRecoveryLedgers.RemoveRange(overdueRecRows);
            }

            await _context.SaveChangesAsync();
        }

        // =====================================================================
        // MODULE 8: INVESTMENT
        // =====================================================================

        private async Task RollbackInvestmentModuleAsync(
            HashSet<int> voucherIds,
            HashSet<string> voucherNos)
        {
            var affectedInvIds = new HashSet<int>();

            // 8A. Investment Maturity
            var maturities = await _context.InvestmentMaturities
                .Where(m => m.VoucherID.HasValue && voucherIds.Contains(m.VoucherID.Value))
                .ToListAsync();
            foreach (var mat in maturities)
            {
                affectedInvIds.Add(mat.InvestmentAccountID);
                var inv = await _context.InvestmentAccounts.FindAsync(mat.InvestmentAccountID);
                if (inv != null)
                {
                    inv.Status = "Active";
                    _context.Entry(inv).State = EntityState.Modified;
                }
            }
            if (maturities.Any()) _context.InvestmentMaturities.RemoveRange(maturities);

            // 8B. Investment Premature Withdrawal
            var prematures = await _context.InvestmentPrematureWithdrawals
                .Where(p => p.VoucherID.HasValue && voucherIds.Contains(p.VoucherID.Value))
                .ToListAsync();
            foreach (var pre in prematures)
            {
                affectedInvIds.Add(pre.InvestmentAccountID);
                var inv = await _context.InvestmentAccounts.FindAsync(pre.InvestmentAccountID);
                if (inv != null)
                {
                    inv.Status = "Active";
                    _context.Entry(inv).State = EntityState.Modified;
                }
            }
            if (prematures.Any()) _context.InvestmentPrematureWithdrawals.RemoveRange(prematures);

            // 8C. Investment Interest Receipts & Accruals
            var intReceipts = await _context.InvestmentInterestReceipts
                .Where(r => r.VoucherID.HasValue && voucherIds.Contains(r.VoucherID.Value))
                .ToListAsync();
            foreach (var r in intReceipts) affectedInvIds.Add(r.InvestmentAccountID);
            if (intReceipts.Any()) _context.InvestmentInterestReceipts.RemoveRange(intReceipts);

            var intAccruals = await _context.InvestmentInterestAccruals
                .Where(a => a.VoucherID.HasValue && voucherIds.Contains(a.VoucherID.Value))
                .ToListAsync();
            foreach (var a in intAccruals) affectedInvIds.Add(a.InvestmentAccountID);
            if (intAccruals.Any()) _context.InvestmentInterestAccruals.RemoveRange(intAccruals);

            await _context.SaveChangesAsync();

            if (affectedInvIds.Any())
            {
                foreach (int invId in affectedInvIds)
                {
                    var invAcc = await _context.InvestmentAccounts.FindAsync(invId);
                    if (invAcc == null) continue;
                    var summary = await InvestmentInterestSettlementHelper.ResolveVerifiedInterestSummaryAsync(_context, invId, invAcc);
                    invAcc.BookValue = invAcc.Status == "Active"
                        ? Math.Round(invAcc.PrincipalAmount + summary.OutstandingReceivable, 2, MidpointRounding.AwayFromZero)
                        : 0m;
                    _context.Entry(invAcc).State = EntityState.Modified;
                }
                await _context.SaveChangesAsync();
            }

            // 8D. Investment Renewals
            var renewals = await _context.InvestmentRenewals
                .Where(r => r.VoucherID.HasValue && voucherIds.Contains(r.VoucherID.Value))
                .ToListAsync();
            if (renewals.Any())
            {
                var invBranchesToSync = new HashSet<int>();
                foreach (var ren in renewals)
                {
                    int newInvId = ren.NewInvestmentAccountID;
                    bool childHasActivity =
                        await _context.InvestmentMaturities.AnyAsync(m => m.InvestmentAccountID == newInvId) ||
                        await _context.InvestmentPrematureWithdrawals.AnyAsync(p => p.InvestmentAccountID == newInvId) ||
                        await _context.InvestmentRenewals.AnyAsync(r => r.OldInvestmentAccountID == newInvId && r.RenewalID != ren.RenewalID) ||
                        await _context.InvestmentInterestReceipts.AnyAsync(r => r.InvestmentAccountID == newInvId) ||
                        await _context.InvestmentInterestAccruals.AnyAsync(a => a.InvestmentAccountID == newInvId);

                    if (childHasActivity)
                    {
                        throw new VoucherRollbackDomainException(
                            StatusCodes.Status400BadRequest,
                            "नूतनीकरणातून तयार झालेल्या नवीन गुंतवणूक खात्यावर पुढील व्यवहार नोंदवले गेले असल्यामुळे हे गुंतवणूक नूतनीकरण व्हाउचर डिलीट करता येत नाही.");
                    }

                    var oldInv = await _context.InvestmentAccounts.FindAsync(ren.OldInvestmentAccountID);
                    if (oldInv != null)
                    {
                        oldInv.Status = "Active";
                        var oldSummary = await InvestmentInterestSettlementHelper.ResolveVerifiedInterestSummaryAsync(_context, oldInv.InvestmentAccountID, oldInv);
                        oldInv.BookValue = Math.Round(oldInv.PrincipalAmount + oldSummary.OutstandingReceivable, 2, MidpointRounding.AwayFromZero);
                        _context.Entry(oldInv).State = EntityState.Modified;
                    }

                    _context.InvestmentRenewals.Remove(ren);
                    await _context.SaveChangesAsync();

                    var newInv = await _context.InvestmentAccounts.FindAsync(newInvId);
                    if (newInv != null)
                    {
                        invBranchesToSync.Add(newInv.BranchID);
                        _context.InvestmentAccounts.Remove(newInv);
                        await _context.SaveChangesAsync();
                    }
                }

                foreach (int bId in invBranchesToSync.Where(b => b > 0))
                {
                    await SyncBranchInvestmentSequenceAsync(bId);
                }
            }

            // 8E. Investment Opening (PAY-INV-OP-{InvestmentNo})
            foreach (var vNo in voucherNos)
            {
                if (!vNo.StartsWith("PAY-INV-OP-", StringComparison.OrdinalIgnoreCase)) continue;
                string invNo = vNo.Substring("PAY-INV-OP-".Length).Trim();
                if (string.IsNullOrEmpty(invNo)) continue;

                var invAcc = await _context.InvestmentAccounts.FirstOrDefaultAsync(i => i.InvestmentNo == invNo);
                if (invAcc == null || invAcc.IsLegacyAccount) continue;

                int invId = invAcc.InvestmentAccountID;
                bool hasChildRows =
                    await _context.InvestmentMaturities.AnyAsync(m => m.InvestmentAccountID == invId) ||
                    await _context.InvestmentPrematureWithdrawals.AnyAsync(p => p.InvestmentAccountID == invId) ||
                    await _context.InvestmentRenewals.AnyAsync(r => r.OldInvestmentAccountID == invId || r.NewInvestmentAccountID == invId) ||
                    await _context.InvestmentInterestReceipts.AnyAsync(r => r.InvestmentAccountID == invId) ||
                    await _context.InvestmentInterestAccruals.AnyAsync(a => a.InvestmentAccountID == invId);

                if (hasChildRows)
                {
                    throw new VoucherRollbackDomainException(
                        StatusCodes.Status400BadRequest,
                        $"गुंतवणूक खाते क्र. {invAcc.InvestmentNo} वर पुढील व्याज/मॅच्युरिटी/नूतनीकरण व्यवहार अस्तित्वात असल्यामुळे ओपनिंग व्हाउचर डिलीट करता येत नाही.");
                }

                int invBranchId = invAcc.BranchID;
                _context.InvestmentAccounts.Remove(invAcc);
                await _context.SaveChangesAsync();
                await SyncBranchInvestmentSequenceAsync(invBranchId);
            }
        }

        // =====================================================================
        // MODULE 8F: SANSTHA EXTERNAL BORROWINGS & GOLD REPLEDGES
        // =====================================================================

        private async Task RollbackBorrowingModuleAsync(HashSet<int> voucherIds)
        {
            // 1. Rollback Borrowing Repayments (PAY-BRW-*)
            var repayments = await _context.SansthaBorrowingRepayments
                .Where(r => r.VoucherID.HasValue && voucherIds.Contains(r.VoucherID.Value))
                .OrderByDescending(r => r.BorrowingRepaymentID)
                .ToListAsync();

            foreach (var rep in repayments)
            {
                var borrowing = await _context.SansthaBorrowings.FindAsync(rep.BorrowingID);
                if (borrowing != null)
                {
                    var releasedPledges = await _context.SansthaBorrowingGoldPledges
                        .Include(p => p.GoldCustody)
                        .Where(p => p.BorrowingID == borrowing.BorrowingID && p.ReleasedOnRepaymentID == rep.BorrowingRepaymentID)
                        .ToListAsync();

                    foreach (var pl in releasedPledges)
                    {
                        if (pl.GoldCustody != null &&
                            string.Equals(pl.GoldCustody.CustodyStatus, "RELEASED_TO_CUSTOMER", StringComparison.OrdinalIgnoreCase))
                        {
                            throw new VoucherRollbackDomainException(
                                StatusCodes.Status409Conflict,
                                $"बाह्य कर्ज परतफेड रद्द करता येत नाही कारण सोने पाकीट '{pl.GoldCustody.PacketNumber}' आधीच खातेदारास सुपूर्द केले गेले आहे.");
                        }

                        pl.PledgeStatus = "Pledged";
                        pl.ReleasedDate = null;
                        pl.ReleasedOnRepaymentID = null;
                        pl.ReleaseRemarks = null;

                        if (pl.GoldCustody != null)
                        {
                            string prevLoc = Helpers.GoldCustodyAndBorrowingHelper.FormatCustodyLocationSummary(pl.GoldCustody);
                            pl.GoldCustody.CustodyStatus = "REPLEDGED_BORROWING";
                            pl.GoldCustody.ActiveBorrowingID = borrowing.BorrowingID;
                            pl.GoldCustody.OwnLockerID = null;
                            pl.GoldCustody.ExternalLockerID = null;
                            pl.GoldCustody.VaultRackOrTrayNo = null;
                            pl.GoldCustody.UpdatedAt = DateTime.UtcNow;

                            _context.GoldCustodyMovementLogs.Add(new GoldCustodyMovementLog
                            {
                                GoldCustodyID = pl.GoldCustody.GoldCustodyID,
                                LoanAccountID = pl.GoldCustody.LoanAccountID,
                                FromStatus = pl.PreviousCustodyStatus,
                                ToStatus = "REPLEDGED_BORROWING",
                                FromLocationSummary = prevLoc,
                                ToLocationSummary = Helpers.GoldCustodyAndBorrowingHelper.FormatCustodyLocationSummary(pl.GoldCustody, null, null, borrowing),
                                ReferenceBorrowingID = borrowing.BorrowingID,
                                MovementDate = DateTime.Today,
                                MovedByUserID = 1,
                                Remarks = "बाह्य कर्ज परतफेड व्हाउचर डिलीट/रिजेक्ट रोल्बॅक"
                            });
                        }
                    }

                    borrowing.OutstandingPrincipal = Math.Round(borrowing.OutstandingPrincipal + rep.PrincipalPaid, 2, MidpointRounding.AwayFromZero);
                    borrowing.TotalInterestPaid = Math.Max(0m, Math.Round(borrowing.TotalInterestPaid - (rep.InterestPaid + rep.PenalOrChargesPaid), 2, MidpointRounding.AwayFromZero));
                    borrowing.LastInterestPaidDate = rep.PreviousLastInterestPaidDate;
                    borrowing.Status = "Active";
                    borrowing.ClosedDate = null;
                    borrowing.UpdatedAt = DateTime.UtcNow;
                }

                _context.SansthaBorrowingRepayments.Remove(rep);
                await _context.SaveChangesAsync();

                if (borrowing != null)
                {
                    var schedules = await _context.SansthaBorrowingInstallmentSchedules
                        .Where(s => s.BorrowingID == borrowing.BorrowingID)
                        .OrderBy(s => s.InstallmentNo)
                        .ToListAsync();
                    if (schedules.Any())
                    {
                        var remainingReps = await _context.SansthaBorrowingRepayments
                            .Where(r => r.BorrowingID == borrowing.BorrowingID)
                            .ToListAsync();
                        DateTime bizDate = await ResolveBranchEffectiveBusinessDateAsync(borrowing.BranchID, rep.RepaymentDate);
                        BorrowingScheduleService.SynchronizeSchedules(borrowing, schedules, remainingReps, bizDate);
                        foreach (var sch in schedules)
                        {
                            _context.Entry(sch).State = EntityState.Modified;
                        }
                        await _context.SaveChangesAsync();
                    }
                }
            }

            // 2. Rollback Borrowing Disbursements / Drawdowns (REC-BRW-*)
            var matchedDisbursements = await _context.SansthaBorrowingDisbursements
                .Where(d => d.VoucherID.HasValue && voucherIds.Contains(d.VoucherID.Value))
                .OrderByDescending(d => d.BorrowingDisbursementID)
                .ToListAsync();

            var handledBorrowingIds = new HashSet<int>();
            foreach (var disb in matchedDisbursements)
            {
                var brw = await _context.SansthaBorrowings.FindAsync(disb.BorrowingID);
                if (brw == null)
                {
                    _context.SansthaBorrowingDisbursements.Remove(disb);
                    await _context.SaveChangesAsync();
                    continue;
                }

                handledBorrowingIds.Add(brw.BorrowingID);

                bool hasRemainingRepayments = await _context.SansthaBorrowingRepayments
                    .AnyAsync(r => r.BorrowingID == brw.BorrowingID);
                if (hasRemainingRepayments)
                {
                    throw new VoucherRollbackDomainException(
                        StatusCodes.Status400BadRequest,
                        $"बाह्य कर्ज क्र. '{brw.BorrowingNo}' वर परतफेड व्यवहार अस्तित्वात असल्याने मूळ कर्ज प्राप्ती व्हाउचर डिलीट करता येत नाही.");
                }

                var pledges = await _context.SansthaBorrowingGoldPledges
                    .Include(p => p.GoldCustody)
                    .Where(p => p.BorrowingID == brw.BorrowingID &&
                                (!p.BorrowingDisbursementID.HasValue || p.BorrowingDisbursementID.Value == disb.BorrowingDisbursementID))
                    .ToListAsync();

                foreach (var pl in pledges)
                {
                    var cust = pl.GoldCustody;
                    if (string.Equals(pl.PledgeStatus, "Released", StringComparison.OrdinalIgnoreCase) ||
                        (cust != null && string.Equals(cust.CustodyStatus, "RELEASED_TO_CUSTOMER", StringComparison.OrdinalIgnoreCase)))
                    {
                        throw new VoucherRollbackDomainException(
                            StatusCodes.Status409Conflict,
                            $"बाह्य कर्ज क्र. '{brw.BorrowingNo}' डिलीट करता येत नाही कारण पुनर्गहाण पाकीट '{cust?.PacketNumber ?? pl.LoanAccountID.ToString()}' वर पुढील सुटका / खातेदारास सुपूर्दगी व्यवहार झालेला आहे.");
                    }

                    if (cust != null && string.Equals(cust.CustodyStatus, "REPLEDGED_BORROWING", StringComparison.OrdinalIgnoreCase) && cust.ActiveBorrowingID == brw.BorrowingID)
                    {
                        string fromLoc = Helpers.GoldCustodyAndBorrowingHelper.FormatCustodyLocationSummary(cust, null, null, brw);
                        cust.CustodyStatus = string.IsNullOrWhiteSpace(pl.PreviousCustodyStatus) ? "BRANCH_SAFE" : pl.PreviousCustodyStatus;
                        cust.ActiveBorrowingID = null;
                        cust.OwnLockerID = cust.CustodyStatus == "OWN_LOCKER" ? pl.PreviousOwnLockerID : null;
                        cust.ExternalLockerID = cust.CustodyStatus == "EXTERNAL_LOCKER" ? pl.PreviousExternalLockerID : null;
                        cust.VaultRackOrTrayNo = cust.CustodyStatus == "BRANCH_SAFE" ? (pl.PreviousVaultRackNo ?? "मुख्य तिजोरी") : null;
                        cust.UpdatedAt = DateTime.UtcNow;

                        _context.GoldCustodyMovementLogs.Add(new GoldCustodyMovementLog
                        {
                            GoldCustodyID = cust.GoldCustodyID,
                            LoanAccountID = cust.LoanAccountID,
                            FromStatus = "REPLEDGED_BORROWING",
                            ToStatus = cust.CustodyStatus,
                            FromLocationSummary = fromLoc,
                            ToLocationSummary = Helpers.GoldCustodyAndBorrowingHelper.FormatCustodyLocationSummary(cust),
                            ReferenceBorrowingID = null,
                            MovementDate = DateTime.Today,
                            MovedByUserID = 1,
                            Remarks = $"बाह्य कर्ज '{brw.BorrowingNo}' व्हाउचर रद्द/डिलीट केल्यामुळे मूळ लॉकर/तिजोरीत परत"
                        });
                    }
                }

                if (pledges.Any())
                {
                    _context.SansthaBorrowingGoldPledges.RemoveRange(pledges);
                }

                bool isOneStepCreated = disb.Remarks != null && disb.Remarks.Contains("[ONE_STEP_CREATE]", StringComparison.OrdinalIgnoreCase);

                brw.DisbursedAmount = Math.Max(0m, Math.Round(brw.DisbursedAmount - disb.GrossDisbursedAmount, 2, MidpointRounding.AwayFromZero));
                brw.OutstandingPrincipal = Math.Max(0m, Math.Round(brw.OutstandingPrincipal - disb.GrossDisbursedAmount, 2, MidpointRounding.AwayFromZero));

                _context.SansthaBorrowingDisbursements.Remove(disb);
                await _context.SaveChangesAsync();

                var otherDisbs = await _context.SansthaBorrowingDisbursements
                    .Where(d => d.BorrowingID == brw.BorrowingID)
                    .OrderBy(d => d.DisbursementDate)
                    .ThenBy(d => d.BorrowingDisbursementID)
                    .ToListAsync();

                bool remainsActiveFromOb = brw.IsOpeningBalance && brw.OutstandingPrincipal > 0.009m;

                if (otherDisbs.Any() || remainsActiveFromOb)
                {
                    var firstDisb = otherDisbs.FirstOrDefault();
                    brw.DisbursementVoucherID = firstDisb?.VoucherID;
                    if (firstDisb != null)
                    {
                        brw.DisbursementDate = firstDisb.DisbursementDate;
                    }
                    brw.Status = "Active";
                    brw.ClosedDate = null;
                    brw.UpdatedAt = DateTime.UtcNow;

                    if (!string.Equals(brw.BorrowingType, "CASH_CREDIT_OD", StringComparison.OrdinalIgnoreCase))
                    {
                        var existingSchedules = await _context.SansthaBorrowingInstallmentSchedules
                            .Where(s => s.BorrowingID == brw.BorrowingID)
                            .ToListAsync();
                        if (existingSchedules.Any())
                        {
                            _context.SansthaBorrowingInstallmentSchedules.RemoveRange(existingSchedules);
                            await _context.SaveChangesAsync();
                        }

                        decimal scheduleBasePrincipal = (!otherDisbs.Any() && brw.IsOpeningBalance)
                            ? Helpers.GoldCustodyAndBorrowingHelper.ResolveImmutableOpeningPrincipal(brw)
                            : brw.DisbursedAmount;

                        if (scheduleBasePrincipal > 0.009m)
                        {
                            var regenerated = BorrowingScheduleService.GenerateSchedule(new BorrowingScheduleInput
                            {
                                PrincipalAmount = scheduleBasePrincipal,
                                AnnualInterestRate = brw.BorrowingInterestRate,
                                InstallmentType = brw.InstallmentType,
                                InstallmentFrequency = brw.InstallmentFrequency,
                                TenureMonths = brw.TenureMonths > 0 ? brw.TenureMonths : 12,
                                TotalInstallments = brw.TotalInstallments,
                                MoratoriumMonths = (!otherDisbs.Any() && brw.IsOpeningBalance) ? 0 : brw.MoratoriumMonths,
                                DisbursementDate = (!otherDisbs.Any() && brw.IsOpeningBalance)
                                    ? (brw.LastInterestPaidDate ?? brw.SanctionDate)
                                    : brw.DisbursementDate,
                                FirstInstallmentDueDate = brw.FirstInstallmentDueDate,
                                CustomInstallmentAmount = brw.InstallmentAmount > 0m ? brw.InstallmentAmount : null
                            });

                            var remainingReps = await _context.SansthaBorrowingRepayments
                                .Where(r => r.BorrowingID == brw.BorrowingID)
                                .ToListAsync();
                            if (remainingReps.Any())
                            {
                                DateTime bizDate = await ResolveBranchEffectiveBusinessDateAsync(brw.BranchID, disb.DisbursementDate);
                                BorrowingScheduleService.SynchronizeSchedules(brw, regenerated, remainingReps, bizDate);
                            }

                            foreach (var s in regenerated)
                            {
                                s.BorrowingID = brw.BorrowingID;
                                _context.SansthaBorrowingInstallmentSchedules.Add(s);
                            }
                        }
                    }

                    await _context.SaveChangesAsync();
                }
                else
                {
                    var schedules = await _context.SansthaBorrowingInstallmentSchedules
                        .Where(s => s.BorrowingID == brw.BorrowingID)
                        .ToListAsync();
                    if (schedules.Any())
                    {
                        _context.SansthaBorrowingInstallmentSchedules.RemoveRange(schedules);
                    }

                    var linkedMoveLogs = await _context.GoldCustodyMovementLogs
                        .Where(m => m.ReferenceBorrowingID == brw.BorrowingID)
                        .ToListAsync();
                    foreach (var mLog in linkedMoveLogs)
                    {
                        mLog.ReferenceBorrowingID = null;
                    }

                    brw.DisbursementVoucherID = null;
                    brw.Status = "Sanctioned";
                    brw.UpdatedAt = DateTime.UtcNow;
                    await _context.SaveChangesAsync();

                    if (isOneStepCreated)
                    {
                        _context.SansthaBorrowings.Remove(brw);
                        await _context.SaveChangesAsync();
                    }
                }
            }

            // 3. Legacy fallback for SansthaBorrowings without SansthaBorrowingDisbursements rows
            var legacyBorrowings = await _context.SansthaBorrowings
                .Where(b => !handledBorrowingIds.Contains(b.BorrowingID) &&
                            b.DisbursementVoucherID.HasValue &&
                            voucherIds.Contains(b.DisbursementVoucherID.Value))
                .ToListAsync();

            foreach (var brw in legacyBorrowings)
            {
                bool hasRemainingRepayments = await _context.SansthaBorrowingRepayments
                    .AnyAsync(r => r.BorrowingID == brw.BorrowingID);

                if (hasRemainingRepayments)
                {
                    throw new VoucherRollbackDomainException(
                        StatusCodes.Status400BadRequest,
                        $"बाह्य कर्ज क्र. '{brw.BorrowingNo}' वर परतफेड व्यवहार अस्तित्वात असल्याने मूळ कर्ज प्राप्ती व्हाउचर डिलीट करता येत नाही.");
                }

                var pledges = await _context.SansthaBorrowingGoldPledges
                    .Include(p => p.GoldCustody)
                    .Where(p => p.BorrowingID == brw.BorrowingID)
                    .ToListAsync();

                foreach (var pl in pledges)
                {
                    var cust = pl.GoldCustody;
                    if (string.Equals(pl.PledgeStatus, "Released", StringComparison.OrdinalIgnoreCase) ||
                        (cust != null && string.Equals(cust.CustodyStatus, "RELEASED_TO_CUSTOMER", StringComparison.OrdinalIgnoreCase)))
                    {
                        throw new VoucherRollbackDomainException(
                            StatusCodes.Status409Conflict,
                            $"बाह्य कर्ज क्र. '{brw.BorrowingNo}' डिलीट करता येत नाही कारण पुनर्गहाण पाकीट '{cust?.PacketNumber ?? pl.LoanAccountID.ToString()}' वर पुढील सुटका / खातेदारास सुपूर्दगी व्यवहार झालेला आहे.");
                    }

                    if (cust != null && string.Equals(cust.CustodyStatus, "REPLEDGED_BORROWING", StringComparison.OrdinalIgnoreCase) && cust.ActiveBorrowingID == brw.BorrowingID)
                    {
                        string fromLoc = Helpers.GoldCustodyAndBorrowingHelper.FormatCustodyLocationSummary(cust, null, null, brw);
                        cust.CustodyStatus = string.IsNullOrWhiteSpace(pl.PreviousCustodyStatus) ? "BRANCH_SAFE" : pl.PreviousCustodyStatus;
                        cust.ActiveBorrowingID = null;
                        cust.OwnLockerID = cust.CustodyStatus == "OWN_LOCKER" ? pl.PreviousOwnLockerID : null;
                        cust.ExternalLockerID = cust.CustodyStatus == "EXTERNAL_LOCKER" ? pl.PreviousExternalLockerID : null;
                        cust.VaultRackOrTrayNo = cust.CustodyStatus == "BRANCH_SAFE" ? (pl.PreviousVaultRackNo ?? "मुख्य तिजोरी") : null;
                        cust.UpdatedAt = DateTime.UtcNow;

                        _context.GoldCustodyMovementLogs.Add(new GoldCustodyMovementLog
                        {
                            GoldCustodyID = cust.GoldCustodyID,
                            LoanAccountID = cust.LoanAccountID,
                            FromStatus = "REPLEDGED_BORROWING",
                            ToStatus = cust.CustodyStatus,
                            FromLocationSummary = fromLoc,
                            ToLocationSummary = Helpers.GoldCustodyAndBorrowingHelper.FormatCustodyLocationSummary(cust),
                            ReferenceBorrowingID = null,
                            MovementDate = DateTime.Today,
                            MovedByUserID = 1,
                            Remarks = $"बाह्य कर्ज '{brw.BorrowingNo}' व्हाउचर रद्द/डिलीट केल्यामुळे मूळ लॉकर/तिजोरीत परत"
                        });
                    }
                }

                var linkedMoveLogs = await _context.GoldCustodyMovementLogs
                    .Where(m => m.ReferenceBorrowingID == brw.BorrowingID)
                    .ToListAsync();
                foreach (var mLog in linkedMoveLogs)
                {
                    mLog.ReferenceBorrowingID = null;
                }

                if (pledges.Any())
                {
                    _context.SansthaBorrowingGoldPledges.RemoveRange(pledges);
                }

                await _context.SaveChangesAsync();
                _context.SansthaBorrowings.Remove(brw);
                await _context.SaveChangesAsync();
            }
        }

        // =====================================================================
        // MODULE 9: LOCKER
        // =====================================================================

        private async Task RollbackLockerModuleAsync(HashSet<int> voucherIds)
        {
            // 9A. Locker Surrenders (VCH-LKR-REF-*)
            var surrenders = await _context.LockerSurrenders
                .Where(s => s.VoucherID.HasValue && voucherIds.Contains(s.VoucherID.Value))
                .ToListAsync();

            foreach (var sur in surrenders)
            {
                var allotment = await _context.LockerAllotments.FindAsync(sur.AllotmentID);
                if (allotment != null)
                {
                    allotment.Status = "Active";
                    _context.Entry(allotment).State = EntityState.Modified;

                    var locker = await _context.Lockers.FindAsync(allotment.LockerID);
                    if (locker != null)
                    {
                        locker.Status = "Allotted";
                        _context.Entry(locker).State = EntityState.Modified;
                    }
                }
            }
            if (surrenders.Any())
            {
                _context.LockerSurrenders.RemoveRange(surrenders);
                await _context.SaveChangesAsync();
            }

            // 9B. Locker Allotments (VCH-LKR-DEP-* & VCH-LKR-RNT-*)
            var allotments = await _context.LockerAllotments
                .Where(a => (a.DepositVoucherID.HasValue && voucherIds.Contains(a.DepositVoucherID.Value)) ||
                            (a.AdvanceRentVoucherID.HasValue && voucherIds.Contains(a.AdvanceRentVoucherID.Value)))
                .ToListAsync();

            if (allotments.Any())
            {
                foreach (var allot in allotments)
                {
                    bool hasSurrender = await _context.LockerSurrenders.AnyAsync(s => s.AllotmentID == allot.AllotmentID);
                    bool hasLaterRent = await _context.LockerRentPostings
                        .AnyAsync(rp => rp.AllotmentID == allot.AllotmentID &&
                                        (!rp.VoucherID.HasValue || !voucherIds.Contains(rp.VoucherID.Value)));

                    if (hasSurrender || hasLaterRent)
                    {
                        throw new VoucherRollbackDomainException(
                            StatusCodes.Status400BadRequest,
                            $"लॉकर वाटप क्र. {allot.LockerAccountNo} वर पुढील भाडे वसुली किंवा सरेंडर व्यवहार झालेला असल्यामुळे वाटप व्हाउचर डिलीट करता येत नाही.");
                    }

                    var initialRentRows = await _context.LockerRentPostings
                        .Where(rp => rp.AllotmentID == allot.AllotmentID)
                        .ToListAsync();
                    if (initialRentRows.Any()) _context.LockerRentPostings.RemoveRange(initialRentRows);

                    var visits = await _context.LockerVisitRegisters
                        .Where(v => v.AllotmentID == allot.AllotmentID)
                        .ToListAsync();
                    if (visits.Any()) _context.LockerVisitRegisters.RemoveRange(visits);

                    var locker = await _context.Lockers.FindAsync(allot.LockerID);
                    if (locker != null)
                    {
                        locker.Status = "Available";
                        _context.Entry(locker).State = EntityState.Modified;
                    }
                }

                await _context.SaveChangesAsync();
                _context.LockerAllotments.RemoveRange(allotments);
                await _context.SaveChangesAsync();
            }

            // 9C. Subsequent Locker Rent Postings (VCH-LKR-REN-*)
            var rentPostings = await _context.LockerRentPostings
                .Where(rp => rp.VoucherID.HasValue && voucherIds.Contains(rp.VoucherID.Value))
                .OrderByDescending(rp => rp.ToDate)
                .ToListAsync();

            if (rentPostings.Any())
            {
                foreach (var rp in rentPostings)
                {
                    var allot = await _context.LockerAllotments.FindAsync(rp.AllotmentID);
                    if (allot != null)
                    {
                        allot.ExpiryDate = rp.FromDate;
                        _context.Entry(allot).State = EntityState.Modified;
                    }
                }

                _context.LockerRentPostings.RemoveRange(rentPostings);
                await _context.SaveChangesAsync();
            }
        }

        // =====================================================================
        // MODULE 10: FIXED ASSETS
        // =====================================================================

        private async Task RollbackFixedAssetModuleAsync(HashSet<int> voucherIds)
        {
            // 10A. Asset Purchases
            var purchases = await _context.AssetPurchases
                .Where(p => p.VoucherID.HasValue && voucherIds.Contains(p.VoucherID.Value))
                .ToListAsync();

            if (purchases.Any())
            {
                foreach (var pur in purchases)
                {
                    var assetIds = new List<int>();
                    if (!string.IsNullOrWhiteSpace(pur.AssetIdsJson))
                    {
                        var parsed = JsonSerializer.Deserialize<List<int>>(pur.AssetIdsJson);
                        if (parsed != null) assetIds.AddRange(parsed);
                    }

                    var assetsToDelete = assetIds.Any()
                        ? await _context.Assets.Where(a => assetIds.Contains(a.AssetID)).ToListAsync()
                        : await _context.Assets
                            .Where(a => a.BranchID == pur.BranchID &&
                                        !a.IsOpeningBalance &&
                                        a.PurchaseDate.Date == pur.InvoiceDate.Date &&
                                        a.OriginalCost <= pur.TotalAmount)
                            .ToListAsync();

                    foreach (var asset in assetsToDelete)
                    {
                        int aId = asset.AssetID;
                        bool hasDownstream =
                            await _context.AssetDepreciations.AnyAsync(d => d.AssetID == aId) ||
                            await _context.AssetDisposals.AnyAsync(d => d.AssetID == aId) ||
                            await _context.AssetMaintenances.AnyAsync(m => m.AssetID == aId) ||
                            await _context.AssetAllocations.AnyAsync(al => al.AssetID == aId) ||
                            await _context.AssetTransfers.AnyAsync(tr => tr.AssetID == aId) ||
                            await _context.AssetVerifications.AnyAsync(vf => vf.AssetID == aId);

                        if (hasDownstream)
                        {
                            throw new VoucherRollbackDomainException(
                                StatusCodes.Status400BadRequest,
                                $"मालमत्ता '{asset.AssetCode} - {asset.AssetName}' वर घसारा/दुरुस्ती/वाटप/विक्री व्यवहार अस्तित्वात असल्यामुळे खरेदी व्हाउचर डिलीट करता येत नाही.");
                        }
                    }

                    if (assetsToDelete.Any())
                    {
                        _context.Assets.RemoveRange(assetsToDelete);
                    }
                }

                _context.AssetPurchases.RemoveRange(purchases);
                await _context.SaveChangesAsync();
            }

            // 10B. Asset Maintenances
            var maintenances = await _context.AssetMaintenances
                .Where(m => m.VoucherID.HasValue && voucherIds.Contains(m.VoucherID.Value))
                .ToListAsync();
            if (maintenances.Any())
            {
                _context.AssetMaintenances.RemoveRange(maintenances);
                await _context.SaveChangesAsync();
            }

            // 10C. Asset Disposals
            var disposals = await _context.AssetDisposals
                .Where(d => d.VoucherID.HasValue && voucherIds.Contains(d.VoucherID.Value))
                .ToListAsync();
            if (disposals.Any())
            {
                foreach (var disp in disposals)
                {
                    var asset = await _context.Assets.FindAsync(disp.AssetID);
                    if (asset != null)
                    {
                        asset.Status = "Active";
                        asset.CurrentBookValue = disp.BookValueAtDisposal;
                        _context.Entry(asset).State = EntityState.Modified;
                    }
                }
                _context.AssetDisposals.RemoveRange(disposals);
                await _context.SaveChangesAsync();
            }

            // 10D. Asset Depreciations
            var depreciations = await _context.AssetDepreciations
                .Where(d => d.VoucherID.HasValue && voucherIds.Contains(d.VoucherID.Value))
                .ToListAsync();
            if (depreciations.Any())
            {
                foreach (var dep in depreciations)
                {
                    var asset = await _context.Assets.FindAsync(dep.AssetID);
                    if (asset != null)
                    {
                        asset.AccumulatedDepreciation = Math.Max(0m, Math.Round(asset.AccumulatedDepreciation - dep.DepreciationAmount, 2, MidpointRounding.AwayFromZero));
                        asset.CurrentBookValue = Math.Round(asset.CurrentBookValue + dep.DepreciationAmount, 2, MidpointRounding.AwayFromZero);
                        _context.Entry(asset).State = EntityState.Modified;
                    }
                }
                _context.AssetDepreciations.RemoveRange(depreciations);
                await _context.SaveChangesAsync();
            }
        }

        // =====================================================================
        // MODULE 11: SAVING
        // =====================================================================

        private async Task RollbackSavingModuleAsync(
            HashSet<int> voucherIds,
            HashSet<string> voucherNos,
            HashSet<int> reversedSavingTxnIds,
            HashSet<int> affectedSavingAccountIds)
        {
            if (!voucherNos.Any()) return;
            var vNoList = voucherNos.ToList();

            // 11A. Saving Account Closings (VCH-SAV-CLS-*)
            var closings = await _context.SavingAccountClosings
                .Where(c => c.VoucherNo != null && vNoList.Contains(c.VoucherNo))
                .ToListAsync();

            if (closings.Any())
            {
                foreach (var cls in closings)
                {
                    bool hadLinkedSavTxns = await _context.SavingTransactions
                        .AnyAsync(st => st.SavingAccountID == cls.SavingAccountID &&
                                        st.VoucherNo != null &&
                                        vNoList.Contains(st.VoucherNo));

                    await ReverseAllSavingTransactionsByVoucherNosAsync(voucherNos, reversedSavingTxnIds, affectedSavingAccountIds);

                    var savAcc = await _context.SavingAccountMasters.FindAsync(cls.SavingAccountID);
                    if (savAcc != null)
                    {
                        if (!hadLinkedSavTxns && cls.GrossBalance > 0)
                        {
                            savAcc.CurrentBalance = Math.Round(savAcc.CurrentBalance + cls.GrossBalance, 2, MidpointRounding.AwayFromZero);
                        }
                        savAcc.Status = "Active";
                        savAcc.ClosingDate = null;
                        _context.Entry(savAcc).State = EntityState.Modified;
                        affectedSavingAccountIds.Add(savAcc.SavingAccountID);
                    }
                }

                _context.SavingAccountClosings.RemoveRange(closings);
                await _context.SaveChangesAsync();
            }

            // 11B. Saving Interest Postings (VCH-SAV-INT-*)
            var interestTxns = await _context.SavingTransactions
                .Where(st => st.VoucherNo != null &&
                             vNoList.Contains(st.VoucherNo) &&
                             st.TransactionType == "Interest")
                .ToListAsync();

            var interestAccountIds = interestTxns.Select(t => t.SavingAccountID).Distinct().ToList();
            decimal reversedInterestTotal = interestTxns.Sum(t => t.Amount);

            foreach (var itx in interestTxns)
            {
                await ReverseAndHardDeleteSavingTxnOnceAsync(itx, reversedSavingTxnIds, affectedSavingAccountIds);
            }

            if (interestTxns.Any())
            {
                await _context.SaveChangesAsync();

                foreach (int savAccId in interestAccountIds)
                {
                    var savAcc = await _context.SavingAccountMasters.FindAsync(savAccId);
                    if (savAcc == null) continue;

                    var prevInterestTx = await _context.SavingTransactions
                        .Where(t => t.SavingAccountID == savAccId && t.TransactionType == "Interest")
                        .OrderByDescending(t => t.TransactionDate)
                        .ThenByDescending(t => t.TransactionID)
                        .FirstOrDefaultAsync();

                    savAcc.LastInterestPostingDate = prevInterestTx?.TransactionDate;
                    savAcc.LastInterestAmount = prevInterestTx?.Amount;
                    _context.Entry(savAcc).State = EntityState.Modified;
                }
            }

            // Match SavingInterestPostings (handles both single VoucherNo and comma-separated multi-branch VoucherNo)
            var allInterestPostings = await _context.SavingInterestPostings
                .Where(p => p.VoucherNo != null)
                .ToListAsync();
            var candidatePostings = allInterestPostings
                .Where(p => vNoList.Any(vn => p.VoucherNo!.Contains(vn, StringComparison.OrdinalIgnoreCase)))
                .ToList();

            foreach (var post in candidatePostings)
            {
                var tokens = (post.VoucherNo ?? string.Empty)
                    .Split(',', StringSplitOptions.RemoveEmptyEntries)
                    .Select(t => t.Trim())
                    .Where(t => !string.IsNullOrWhiteSpace(t))
                    .ToList();

                int removedCount = tokens.RemoveAll(t => voucherNos.Contains(t));
                if (removedCount <= 0) continue;

                decimal remainingInterest = Math.Max(0m, Math.Round(post.TotalInterest - reversedInterestTotal, 2, MidpointRounding.AwayFromZero));
                if (!tokens.Any() || remainingInterest <= 0.009m)
                {
                    _context.SavingInterestPostings.Remove(post);
                }
                else
                {
                    post.VoucherNo = string.Join(", ", tokens);
                    post.TotalInterest = remainingInterest;
                    _context.Entry(post).State = EntityState.Modified;
                }
            }

            // 11C. General Sweep: Reverse all remaining SavingTransactions matching voucherNos or voucherIds
            await ReverseAllSavingTransactionsByVoucherNosAsync(voucherNos, reversedSavingTxnIds, affectedSavingAccountIds);
            if (voucherIds.Any())
            {
                var idMatchedTxns = await _context.SavingTransactions
                    .Where(st => st.VoucherID.HasValue && voucherIds.Contains(st.VoucherID.Value))
                    .OrderByDescending(st => st.TransactionDate)
                    .ThenByDescending(st => st.TransactionID)
                    .ToListAsync();
                foreach (var st in idMatchedTxns)
                {
                    await ReverseAndHardDeleteSavingTxnOnceAsync(st, reversedSavingTxnIds, affectedSavingAccountIds);
                }
            }
            await _context.SaveChangesAsync();

            // 11D. Saving Account Opening Deposit (VCH-SAV-OPN-*)
            bool isSavingOpeningVoucher = voucherNos.Any(v => v.StartsWith("VCH-SAV-OPN-", StringComparison.OrdinalIgnoreCase));
            if (isSavingOpeningVoucher && affectedSavingAccountIds.Any())
            {
                var savBranchesToSync = new HashSet<int>();
                foreach (int savAccId in affectedSavingAccountIds.ToList())
                {
                    var savAcc = await _context.SavingAccountMasters.FindAsync(savAccId);
                    if (savAcc == null || savAcc.IsLegacyAccount) continue;

                    bool hasRemainingTxns = await _context.SavingTransactions.AnyAsync(t => t.SavingAccountID == savAccId);
                    if (hasRemainingTxns)
                    {
                        throw new VoucherRollbackDomainException(
                            StatusCodes.Status400BadRequest,
                            $"बचत खाते क्र. {savAcc.AccountNo} वर पुढील व्यवहार अस्तित्वात असल्यामुळे ओपनिंग ठेव व्हाउचर डिलीट करता येत नाही.");
                    }

                    bool referencedElsewhere =
                        savAcc.LienAmount > 0 ||
                        await _context.SavingAccountClosings.AnyAsync(c => c.SavingAccountID == savAccId) ||
                        await _context.FdAccounts.AnyAsync(f => f.SavingAccountID == savAccId) ||
                        await _context.RdAccounts.AnyAsync(r => r.SavingAccountID == savAccId) ||
                        await _context.LockerAllotments.AnyAsync(l => l.LinkedSavingAccountID == savAccId) ||
                        await _context.FdMisPayouts.AnyAsync(m => m.TargetSavingAccountID == savAccId) ||
                        await _context.LoanCollections.AnyAsync(c => c.SourceSavingAccountID == savAccId);

                    if (!referencedElsewhere)
                    {
                        var jointHolders = await _context.SavingAccountJointHolders
                            .Where(j => j.SavingAccountID == savAccId)
                            .ToListAsync();
                        if (jointHolders.Any()) _context.SavingAccountJointHolders.RemoveRange(jointHolders);

                        var passbooks = await _context.SavingPassbooks
                            .Where(p => p.SavingAccountID == savAccId)
                            .ToListAsync();
                        if (passbooks.Any()) _context.SavingPassbooks.RemoveRange(passbooks);

                        savBranchesToSync.Add(savAcc.BranchID);
                        _context.SavingAccountMasters.Remove(savAcc);
                        affectedSavingAccountIds.Remove(savAccId);
                        await _context.SaveChangesAsync();
                    }
                }

                foreach (int bId in savBranchesToSync.Where(b => b > 0))
                {
                    await SyncBranchSavingSequencesAsync(bId);
                }
            }
        }

        // =====================================================================
        // MODULE 12: CASH MANAGEMENT
        // =====================================================================

        private async Task RollbackCashManagementAsync(HashSet<string> voucherNos)
        {
            if (!voucherNos.Any()) return;
            var vNoList = voucherNos.ToList();

            var candidateAllocations = await _context.CashAllocations
                .Where(ca => ca.Remarks != null)
                .ToListAsync();
            var allocations = candidateAllocations
                .Where(ca => vNoList.Any(vn => ca.Remarks!.Contains(vn, StringComparison.OrdinalIgnoreCase)))
                .ToList();
            if (allocations.Any())
            {
                _context.CashAllocations.RemoveRange(allocations);
            }

            var candidateDenominations = await _context.CashDenominations
                .Where(cd => cd.Remarks != null)
                .ToListAsync();
            var denominations = candidateDenominations
                .Where(cd => vNoList.Any(vn => cd.Remarks!.Contains(vn, StringComparison.OrdinalIgnoreCase)))
                .ToList();
            if (denominations.Any())
            {
                _context.CashDenominations.RemoveRange(denominations);
            }
        }

        // =====================================================================
        // SEQUENCE RESYNC HELPERS (14-DIGIT CBS SAFE)
        // =====================================================================

        private async Task SyncBranchSavingSequencesAsync(int branchId)
        {
            if (branchId <= 0) return;

            var seqRows = await _context.SavingAccountSequences
                .Where(s => s.BranchID == branchId)
                .ToListAsync();
            if (!seqRows.Any()) return;

            var accounts = await _context.SavingAccountMasters
                .Where(a => a.BranchID == branchId && a.AccountNo != null)
                .Select(a => a.AccountNo!)
                .ToListAsync();

            foreach (var seqRow in seqRows)
            {
                int maxSeq = 0;
                string schemeStr = seqRow.SchemeCodeNumeric.ToString("D3", CultureInfo.InvariantCulture);
                foreach (var accNo in accounts)
                {
                    string digits = new string(accNo.Where(char.IsDigit).ToArray());
                    if (digits.Length == 14 && digits.Substring(3, 3) == schemeStr)
                    {
                        if (int.TryParse(digits.Substring(6, 7), out int sVal) && sVal > maxSeq)
                        {
                            maxSeq = sVal;
                        }
                    }
                }

                if (seqRow.LastSequenceNumber != maxSeq)
                {
                    seqRow.LastSequenceNumber = maxSeq;
                    seqRow.UpdatedOn = DateTime.UtcNow;
                    _context.Entry(seqRow).State = EntityState.Modified;
                }
            }
            await _context.SaveChangesAsync();
        }

        private async Task SyncBranchRdSequenceAsync(int branchId)
        {
            if (branchId <= 0) return;

            var seqRows = await _context.RdAccountSequences
                .Where(s => s.BranchID == branchId)
                .ToListAsync();
            if (!seqRows.Any()) return;

            var accounts = await _context.RdAccounts
                .Where(a => a.BranchID == branchId && a.AccountNo != null)
                .Select(a => a.AccountNo!)
                .ToListAsync();

            int overallMax = 0;
            foreach (var accNo in accounts)
            {
                string digits = new string(accNo.Where(char.IsDigit).ToArray());
                if (digits.Length == 14 && int.TryParse(digits.Substring(6, 7), out int sVal) && sVal > overallMax)
                {
                    overallMax = sVal;
                }
            }

            foreach (var seqRow in seqRows)
            {
                int schemeMax = 0;
                string schemeStr = seqRow.SchemeCodeNumeric.ToString("D3", CultureInfo.InvariantCulture);
                foreach (var accNo in accounts)
                {
                    string digits = new string(accNo.Where(char.IsDigit).ToArray());
                    if (digits.Length == 14 && digits.Substring(3, 3) == schemeStr)
                    {
                        if (int.TryParse(digits.Substring(6, 7), out int sVal) && sVal > schemeMax)
                        {
                            schemeMax = sVal;
                        }
                    }
                }

                int targetVal = schemeMax > 0 ? schemeMax : overallMax;
                seqRow.LastSequenceNumber = targetVal;
                seqRow.CurrentValue = targetVal;
                seqRow.UpdatedOn = DateTime.UtcNow;
                _context.Entry(seqRow).State = EntityState.Modified;
            }
            await _context.SaveChangesAsync();
        }

        private async Task SyncBranchPigmySequenceAsync(int branchId)
        {
            if (branchId <= 0) return;

            var seqRows = await _context.PigmyAccountSequences
                .Where(s => s.BranchID == branchId)
                .ToListAsync();
            if (!seqRows.Any()) return;

            var accounts = await _context.PigmyAccounts
                .Where(a => a.BranchID == branchId && a.AccountNo != null)
                .Select(a => a.AccountNo!)
                .ToListAsync();

            foreach (var seqRow in seqRows)
            {
                int maxSeq = 0;
                string schemeStr = seqRow.SchemeCodeNumeric.ToString("D3", CultureInfo.InvariantCulture);
                foreach (var accNo in accounts)
                {
                    string digits = new string(accNo.Where(char.IsDigit).ToArray());
                    if (digits.Length == 14 && digits.Substring(3, 3) == schemeStr)
                    {
                        if (int.TryParse(digits.Substring(6, 7), out int sVal) && sVal > maxSeq)
                        {
                            maxSeq = sVal;
                        }
                    }
                }

                if (seqRow.LastSequenceNumber != maxSeq)
                {
                    seqRow.LastSequenceNumber = maxSeq;
                    seqRow.UpdatedOn = DateTime.UtcNow;
                    _context.Entry(seqRow).State = EntityState.Modified;
                }
            }
            await _context.SaveChangesAsync();
        }

        private async Task SyncBranchInvestmentSequenceAsync(int branchId)
        {
            if (branchId <= 0) return;

            var seqRow = await _context.InvestmentAccountSequences
                .FirstOrDefaultAsync(s => s.BranchID == branchId && s.ProductType == "INV");
            if (seqRow == null) return;

            var invNos = await _context.InvestmentAccounts
                .Where(i => i.BranchID == branchId && i.InvestmentNo != null)
                .Select(i => i.InvestmentNo!)
                .ToListAsync();

            int maxSeq = 0;
            foreach (var invNo in invNos)
            {
                string digits = new string(invNo.Where(char.IsDigit).ToArray());
                if (digits.Length == 14)
                {
                    if (int.TryParse(digits.Substring(6, 7), out int sVal) && sVal > maxSeq)
                    {
                        maxSeq = sVal;
                    }
                }
                else
                {
                    int lastDash = invNo.LastIndexOf('-');
                    if (lastDash >= 0 && lastDash < invNo.Length - 1 &&
                        int.TryParse(invNo.Substring(lastDash + 1), out int legacyVal) &&
                        legacyVal > maxSeq)
                    {
                        maxSeq = legacyVal;
                    }
                }
            }

            if (seqRow.CurrentValue != maxSeq)
            {
                seqRow.CurrentValue = maxSeq;
                _context.Entry(seqRow).State = EntityState.Modified;
                await _context.SaveChangesAsync();
            }
        }
    }
}
