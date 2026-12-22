using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Bhisi.Api.Data;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.DependencyInjection;

namespace Bhisi.Api.Helpers
{
    /// <summary>
    /// Centralized hard-delete & orphan cleanup engine for Share Opening Balance, Share Accounts,
    /// Share Certificates, and zero-share Member records (100% CustomerID-First compliant).
    /// Ensures deleted Share entries never leave behind 0-share ShareAccounts or orphan Member rows
    /// that lock LegacyMemberNo or MemberCode.
    /// </summary>
    public static class ShareCleanupHelper
    {
        public static void InvalidateCustomerListCache(IMemoryCache? cache = null, HttpContext? httpContext = null)
        {
            try
            {
                var resolvedCache = cache ?? httpContext?.RequestServices?.GetService<IMemoryCache>();
                if (resolvedCache != null)
                {
                    int current = resolvedCache.GetOrCreate("customers_cache_ver", _ => 1);
                    resolvedCache.Set("customers_cache_ver", current + 1);
                    int memVer = resolvedCache.GetOrCreate("members_cache_ver", _ => 1);
                    resolvedCache.Set("members_cache_ver", memVer + 1);
                }
            }
            catch
            {
                // Ignore cache invalidation errors cleanly
            }
        }

        /// <summary>
        /// Physically deletes a ShareAccount if its TotalShareCount &lt;= 0 and it has no remaining active/historical
        /// ShareTransactions, and physically deletes the linked Member record if the Member holds 0 active shares
        /// across all ShareAccounts (safely unlinking all nullable MemberID foreign keys while keeping Customer intact).
        /// </summary>
        public static async Task<(bool ShareAccountRemoved, bool MemberRemoved)> PurgeZeroShareAccountAndOrphanMemberAsync(
            AppDbContext context,
            int? shareAccountId,
            int? memberId,
            bool reseedIdentities = true)
        {
            bool shareAccountRemoved = false;
            bool memberRemoved = false;
            int resolvedMemberId = memberId ?? 0;

            // 1. Purge target ShareAccount if it now has 0 shares and 0 remaining transactions
            if (shareAccountId.HasValue && shareAccountId.Value > 0)
            {
                var account = await context.ShareAccounts
                    .Include(a => a.Certificates)
                    .Include(a => a.Transactions)
                    .FirstOrDefaultAsync(a => a.ShareAccountId == shareAccountId.Value);

                if (account != null)
                {
                    if (resolvedMemberId <= 0 && account.MemberId > 0)
                    {
                        resolvedMemberId = account.MemberId;
                    }

                    if (account.TotalShareCount <= 0 && account.TotalShareAmount <= 0m)
                    {
                        bool hasRemainingTxns = await context.ShareTransactions
                            .AnyAsync(t => t.ShareAccountId == account.ShareAccountId);

                        if (!hasRemainingTxns)
                        {
                            var certIds = await context.ShareCertificates
                                .Where(c => c.ShareAccountId == account.ShareAccountId)
                                .Select(c => c.CertificateId)
                                .ToListAsync();

                            if (certIds.Count > 0)
                            {
                                var prints = await context.ShareCertificatePrintHistories
                                    .Where(p => certIds.Contains(p.CertificateId))
                                    .ToListAsync();
                                if (prints.Count > 0)
                                {
                                    context.ShareCertificatePrintHistories.RemoveRange(prints);
                                }

                                var certs = await context.ShareCertificates
                                    .Where(c => c.ShareAccountId == account.ShareAccountId)
                                    .ToListAsync();
                                if (certs.Count > 0)
                                {
                                    context.ShareCertificates.RemoveRange(certs);
                                }
                            }

                            int resolvedCustId = account.CustomerID;
                            bool isObLocked = await BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(context) != null;
                            bool hasApprovedMemberVouchers = account.MemberId > 0 && await context.VoucherDetails
                                .AsNoTracking()
                                .AnyAsync(vd => vd.MemberID == account.MemberId &&
                                                vd.Voucher != null &&
                                                (vd.Voucher.Status == "Approved" || vd.Voucher.Status == "Posted"));

                            var orphanShareMobs = await context.MemberOpeningBalances
                                .Include(m => m.Ledger)
                                .Where(m => (m.MemberID == account.MemberId || (resolvedCustId > 0 && m.CustomerID == resolvedCustId)) &&
                                            m.Ledger != null &&
                                            (m.Ledger.AccountType == "Share Capital" ||
                                             m.Ledger.AccountType == "Dividend Payable" ||
                                             m.Ledger.LedgerName.Contains("भाग") ||
                                             m.Ledger.LedgerName.Contains("शेअर्स") ||
                                             m.Ledger.LedgerName.Contains("लाभांश") ||
                                             m.Ledger.LedgerName.ToLower().Contains("share") ||
                                             m.Ledger.LedgerName.ToLower().Contains("dividend")))
                                .ToListAsync();

                            // NEVER delete historical 31/03 MemberOpeningBalances when OB is Frozen (Locked)
                            // or when the member has post-01/04 approved financial vouchers.
                            var affectedLedgerIds = new List<int>();
                            if (!isObLocked && !hasApprovedMemberVouchers && orphanShareMobs.Count > 0)
                            {
                                affectedLedgerIds = orphanShareMobs.Select(m => m.LedgerID).Distinct().ToList();
                                context.MemberOpeningBalances.RemoveRange(orphanShareMobs);
                            }

                            context.ShareAccounts.Remove(account);
                            await context.SaveChangesAsync();
                            shareAccountRemoved = true;

                            if (!isObLocked && !hasApprovedMemberVouchers && affectedLedgerIds.Count > 0)
                            {
                                await BranchLedgerBalanceHelper.SyncMemberOpeningBalancesToBranchAsync(
                                    context,
                                    affectedLedgerIds,
                                    "शेअर्स खाते शून्य झाल्यामुळे सिंक");
                                await context.SaveChangesAsync();
                            }
                        }
                    }
                }
            }

            // 2. Purge Member row if it holds 0 active shares across all ShareAccounts
            if (resolvedMemberId > 0)
            {
                var member = await context.Members.FirstOrDefaultAsync(m => m.MemberID == resolvedMemberId);
                if (member != null)
                {
                    bool hasActiveShares = await context.ShareAccounts
                        .AnyAsync(s => s.MemberId == resolvedMemberId && (s.TotalShareCount > 0 || s.TotalShareAmount > 0m));

                    if (!hasActiveShares)
                    {
                        // Remove any leftover 0-share ShareAccounts for this member that have 0 transactions
                        var zeroShareAccounts = await context.ShareAccounts
                            .Where(s => s.MemberId == resolvedMemberId && s.TotalShareCount <= 0 && s.TotalShareAmount <= 0m)
                            .ToListAsync();

                        foreach (var zAcc in zeroShareAccounts)
                        {
                            bool zHasTxns = await context.ShareTransactions
                                .AnyAsync(t => t.ShareAccountId == zAcc.ShareAccountId);
                            if (!zHasTxns)
                            {
                                var zCertIds = await context.ShareCertificates
                                    .Where(c => c.ShareAccountId == zAcc.ShareAccountId)
                                    .Select(c => c.CertificateId)
                                    .ToListAsync();
                                if (zCertIds.Count > 0)
                                {
                                    var zPrints = await context.ShareCertificatePrintHistories
                                        .Where(p => zCertIds.Contains(p.CertificateId))
                                        .ToListAsync();
                                    if (zPrints.Count > 0) context.ShareCertificatePrintHistories.RemoveRange(zPrints);

                                    var zCerts = await context.ShareCertificates
                                        .Where(c => c.ShareAccountId == zAcc.ShareAccountId)
                                        .ToListAsync();
                                    if (zCerts.Count > 0) context.ShareCertificates.RemoveRange(zCerts);
                                }
                                context.ShareAccounts.Remove(zAcc);
                                shareAccountRemoved = true;
                            }
                        }

                        await context.SaveChangesAsync();

                        bool anyRemainingShareAccounts = await context.ShareAccounts
                            .AnyAsync(s => s.MemberId == resolvedMemberId);
                        bool hasDeceasedClaims = await context.DeceasedClaimSettlements
                            .AnyAsync(d => d.MemberID == resolvedMemberId);
                        bool hasActiveCommitteeRole = await context.CommitteeMembers
                            .AnyAsync(c => c.MemberID == resolvedMemberId && c.Status == "Active");

                        bool isObLockedForMember = await BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(context) != null;
                        bool hasMemberOpeningRows = await context.MemberOpeningBalances
                            .AsNoTracking()
                            .AnyAsync(m => m.MemberID == resolvedMemberId);
                        bool hasApprovedPostVouchers = await context.VoucherDetails
                            .AsNoTracking()
                            .AnyAsync(vd => vd.MemberID == resolvedMemberId &&
                                            vd.Voucher != null &&
                                            (vd.Voucher.Status == "Approved" || vd.Voucher.Status == "Posted"));
                        bool preserveHistoricalOb = hasMemberOpeningRows && (isObLockedForMember || hasApprovedPostVouchers);

                        if (!anyRemainingShareAccounts && !hasDeceasedClaims && !hasActiveCommitteeRole && !preserveHistoricalOb)
                        {
                            // Unlink all nullable MemberID foreign keys (CustomerID remains intact 100%)
                            var linkedLoans = await context.LoanAccounts
                                .Where(l => l.MemberID == resolvedMemberId || l.RecommendedByDirectorID == resolvedMemberId)
                                .ToListAsync();
                            foreach (var l in linkedLoans)
                            {
                                if (l.MemberID == resolvedMemberId) l.MemberID = null;
                                if (l.RecommendedByDirectorID == resolvedMemberId) l.RecommendedByDirectorID = null;
                            }

                            var linkedLockers = await context.LockerAllotments.Where(l => l.MemberID == resolvedMemberId).ToListAsync();
                            foreach (var l in linkedLockers) l.MemberID = null;

                            var linkedVoucherDetails = await context.VoucherDetails.Where(v => v.MemberID == resolvedMemberId).ToListAsync();
                            foreach (var v in linkedVoucherDetails) v.MemberID = null;

                            var linkedCases = await context.Sec101CaseMasters.Where(s => s.MemberId == resolvedMemberId).ToListAsync();
                            foreach (var s in linkedCases) s.MemberId = null;

                            var linkedNotices = await context.Sec101NoticeHistories.Where(n => n.MemberId == resolvedMemberId).ToListAsync();
                            foreach (var n in linkedNotices) n.MemberId = null;

                            var linkedAgentRequests = await context.AgentCustomerRequests.Where(r => r.CreatedMemberID == resolvedMemberId).ToListAsync();
                            foreach (var r in linkedAgentRequests) r.CreatedMemberID = null;

                            // Remove strict Member-only child rows
                            var linkedJoints = await context.JointMembers.Where(j => j.PrimaryMemberID == resolvedMemberId).ToListAsync();
                            if (linkedJoints.Count > 0) context.JointMembers.RemoveRange(linkedJoints);

                            var linkedBorrowers = await context.BorrowerLinkedAccounts
                                .Where(b => b.ParentMemberID == resolvedMemberId || b.LinkedMemberID == resolvedMemberId)
                                .ToListAsync();
                            if (linkedBorrowers.Count > 0) context.BorrowerLinkedAccounts.RemoveRange(linkedBorrowers);

                            var inactiveCommittee = await context.CommitteeMembers.Where(c => c.MemberID == resolvedMemberId).ToListAsync();
                            if (inactiveCommittee.Count > 0) context.CommitteeMembers.RemoveRange(inactiveCommittee);

                            var remainingMobs = await context.MemberOpeningBalances.Where(m => m.MemberID == resolvedMemberId).ToListAsync();
                            var remMobLedgerIds = remainingMobs.Select(m => m.LedgerID).Distinct().ToList();
                            if (remainingMobs.Count > 0) context.MemberOpeningBalances.RemoveRange(remainingMobs);

                            await context.SaveChangesAsync();

                            // Unlink any legacy physical SQL Server FK columns that may still exist on upgraded VPS databases
                            await TryUnlinkLegacySqlMemberReferencesAsync(context, resolvedMemberId);

                            context.Members.Remove(member);
                            await context.SaveChangesAsync();
                            memberRemoved = true;

                            if (remMobLedgerIds.Count > 0)
                            {
                                await BranchLedgerBalanceHelper.SyncMemberOpeningBalancesToBranchAsync(
                                    context,
                                    remMobLedgerIds,
                                    "अनाथ सभासद डिलीट सिंक");
                                await context.SaveChangesAsync();
                            }
                        }
                        else
                        {
                            // Even if historical records prevent full Member row deletion, release LegacyMemberNo & MemberCode
                            if (!string.IsNullOrEmpty(member.LegacyMemberNo) || !string.IsNullOrEmpty(member.MemberCode))
                            {
                                member.LegacyMemberNo = null;
                                member.MemberCode = null;
                                context.Members.Update(member);
                                await context.SaveChangesAsync();
                            }
                        }
                    }
                }
            }

            if (reseedIdentities && (shareAccountRemoved || memberRemoved))
            {
                await TryReseedShareAndMemberIdentitiesAsync(context);
            }

            return (shareAccountRemoved, memberRemoved);
        }

        /// <summary>
        /// Fast idempotent sweep for any previously half-deleted 0-share ShareAccounts and 0-share Member rows.
        /// </summary>
        public static async Task<int> PurgeAllOrphanZeroShareRecordsAsync(AppDbContext context)
        {
            int cleanedCount = 0;

            var zeroShareAccIds = await context.ShareAccounts
                .AsNoTracking()
                .Where(sa => sa.TotalShareCount <= 0 && sa.TotalShareAmount <= 0m && !context.ShareTransactions.Any(t => t.ShareAccountId == sa.ShareAccountId))
                .Select(sa => new { sa.ShareAccountId, sa.MemberId })
                .ToListAsync();

            foreach (var z in zeroShareAccIds)
            {
                var (accRemoved, memRemoved) = await PurgeZeroShareAccountAndOrphanMemberAsync(
                    context,
                    z.ShareAccountId,
                    z.MemberId,
                    reseedIdentities: false);
                if (accRemoved || memRemoved) cleanedCount++;
            }

            var orphanMemberIds = await context.Members
                .AsNoTracking()
                .Where(m => !context.ShareAccounts.Any(sa => sa.MemberId == m.MemberID && (sa.TotalShareCount > 0 || sa.TotalShareAmount > 0m)) ||
                            m.CustomerID == null ||
                            !context.Customers.Any(c => c.CustomerID == m.CustomerID && !c.IsDeleted))
                .Select(m => m.MemberID)
                .ToListAsync();

            foreach (var mId in orphanMemberIds)
            {
                var (_, memRemoved) = await PurgeZeroShareAccountAndOrphanMemberAsync(
                    context,
                    shareAccountId: null,
                    memberId: mId,
                    reseedIdentities: false);
                if (memRemoved) cleanedCount++;
            }

            if (cleanedCount > 0)
            {
                await TryReseedShareAndMemberIdentitiesAsync(context);
            }

            return cleanedCount;
        }

        /// <summary>
        /// Safely unlinks any legacy physical MemberID foreign keys that may still exist in older upgraded SQL Server databases
        /// (even after EF models migrated to CustomerID-first) so physical Member deletion never fails mid-way leaving ghost rows.
        /// </summary>
        public static async Task TryUnlinkLegacySqlMemberReferencesAsync(AppDbContext context, int memberId)
        {
            if (memberId <= 0) return;
            try
            {
                if (!context.Database.IsRelational()) return;
                string? provider = context.Database.ProviderName;
                if (provider == null || !provider.Contains("SqlServer", StringComparison.OrdinalIgnoreCase)) return;

                string sql = @"
IF OBJECT_ID(N'[dbo].[DemandMemberDetails]', N'U') IS NOT NULL AND COL_LENGTH('dbo.DemandMemberDetails', 'MemberId') IS NOT NULL
    EXEC sp_executesql N'UPDATE [dbo].[DemandMemberDetails] SET [MemberId] = NULL WHERE [MemberId] = @p0;', N'@p0 INT', @p0 = {0};

IF OBJECT_ID(N'[dbo].[LoanAccounts]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('dbo.LoanAccounts', 'CoMemberID') IS NOT NULL
        EXEC sp_executesql N'UPDATE [dbo].[LoanAccounts] SET [CoMemberID] = NULL WHERE [CoMemberID] = @p0;', N'@p0 INT', @p0 = {0};
    IF COL_LENGTH('dbo.LoanAccounts', 'CoMember2ID') IS NOT NULL
        EXEC sp_executesql N'UPDATE [dbo].[LoanAccounts] SET [CoMember2ID] = NULL WHERE [CoMember2ID] = @p0;', N'@p0 INT', @p0 = {0};
    IF COL_LENGTH('dbo.LoanAccounts', 'RecommendedByDirectorID') IS NOT NULL
        EXEC sp_executesql N'UPDATE [dbo].[LoanAccounts] SET [RecommendedByDirectorID] = NULL WHERE [RecommendedByDirectorID] = @p0;', N'@p0 INT', @p0 = {0};
END

IF OBJECT_ID(N'[dbo].[LoanApplications]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('dbo.LoanApplications', 'MemberID') IS NOT NULL
        EXEC sp_executesql N'UPDATE [dbo].[LoanApplications] SET [MemberID] = NULL WHERE [MemberID] = @p0;', N'@p0 INT', @p0 = {0};
    IF COL_LENGTH('dbo.LoanApplications', 'CoMemberID') IS NOT NULL
        EXEC sp_executesql N'UPDATE [dbo].[LoanApplications] SET [CoMemberID] = NULL WHERE [CoMemberID] = @p0;', N'@p0 INT', @p0 = {0};
    IF COL_LENGTH('dbo.LoanApplications', 'CoMember2ID') IS NOT NULL
        EXEC sp_executesql N'UPDATE [dbo].[LoanApplications] SET [CoMember2ID] = NULL WHERE [CoMember2ID] = @p0;', N'@p0 INT', @p0 = {0};
    IF COL_LENGTH('dbo.LoanApplications', 'RecommendedByDirectorID') IS NOT NULL
        EXEC sp_executesql N'UPDATE [dbo].[LoanApplications] SET [RecommendedByDirectorID] = NULL WHERE [RecommendedByDirectorID] = @p0;', N'@p0 INT', @p0 = {0};
END

IF OBJECT_ID(N'[dbo].[SavingAccountJointHolders]', N'U') IS NOT NULL AND COL_LENGTH('dbo.SavingAccountJointHolders', 'MemberID') IS NOT NULL
    EXEC sp_executesql N'DELETE FROM [dbo].[SavingAccountJointHolders] WHERE [MemberID] = @p0;', N'@p0 INT', @p0 = {0};

IF OBJECT_ID(N'[dbo].[SavingAccountMasters]', N'U') IS NOT NULL AND COL_LENGTH('dbo.SavingAccountMasters', 'MemberID') IS NOT NULL
    EXEC sp_executesql N'UPDATE [dbo].[SavingAccountMasters] SET [MemberID] = NULL WHERE [MemberID] = @p0;', N'@p0 INT', @p0 = {0};

IF OBJECT_ID(N'[dbo].[FdAccounts]', N'U') IS NOT NULL AND COL_LENGTH('dbo.FdAccounts', 'MemberID') IS NOT NULL
    EXEC sp_executesql N'UPDATE [dbo].[FdAccounts] SET [MemberID] = NULL WHERE [MemberID] = @p0;', N'@p0 INT', @p0 = {0};

IF OBJECT_ID(N'[dbo].[RdAccounts]', N'U') IS NOT NULL AND COL_LENGTH('dbo.RdAccounts', 'MemberID') IS NOT NULL
    EXEC sp_executesql N'UPDATE [dbo].[RdAccounts] SET [MemberID] = NULL WHERE [MemberID] = @p0;', N'@p0 INT', @p0 = {0};

IF OBJECT_ID(N'[dbo].[PigmyAccounts]', N'U') IS NOT NULL AND COL_LENGTH('dbo.PigmyAccounts', 'MemberID') IS NOT NULL
    EXEC sp_executesql N'UPDATE [dbo].[PigmyAccounts] SET [MemberID] = NULL WHERE [MemberID] = @p0;', N'@p0 INT', @p0 = {0};
";
                await context.Database.ExecuteSqlRawAsync(sql, memberId);
            }
            catch
            {
                // Ignore if restricted environment or legacy columns absent
            }
        }

        /// <summary>
        /// Checks whether an explicit MemberCode is already held by a REAL active shareholder.
        /// If held ONLY by 0-share orphan/ghost Member rows, auto-clears MemberCode on those orphans so
        /// IX_Members_MemberCode never causes false 400/500 duplicate key failures.
        /// Returns true ONLY when a real active shareholder (or active member conflict) owns the code.
        /// </summary>
        public static async Task<bool> ResolveOrphanMemberCodeConflictAsync(
            AppDbContext context,
            string? rawMemberCode,
            int excludeMemberId = 0)
        {
            if (string.IsNullOrWhiteSpace(rawMemberCode)) return false;
            string code = rawMemberCode.Trim();

            var holders = await context.Members
                .Where(m => !m.IsDeleted && m.MemberID != excludeMemberId && m.MemberCode != null && m.MemberCode == code)
                .ToListAsync();

            if (holders.Count == 0) return false;

            bool hasActiveConflict = false;
            bool clearedAny = false;
            foreach (var holder in holders)
            {
                bool hasActiveShares = await context.ShareAccounts
                    .AnyAsync(sa => sa.MemberId == holder.MemberID && (sa.TotalShareCount > 0 || sa.TotalShareAmount > 0m));
                bool hasValidCustomer = holder.CustomerID.HasValue && holder.CustomerID.Value > 0 &&
                    await context.Customers.AnyAsync(c => c.CustomerID == holder.CustomerID.Value && !c.IsDeleted);

                if (hasActiveShares && hasValidCustomer)
                {
                    hasActiveConflict = true;
                }
                else
                {
                    holder.MemberCode = null;
                    holder.LegacyMemberNo = null;
                    context.Members.Update(holder);
                    clearedAny = true;
                }
            }

            if (clearedAny)
            {
                await context.SaveChangesAsync();
            }

            return hasActiveConflict;
        }

        /// <summary>
        /// Single-source-of-truth sequential MemberCode generator (MEM0001, MEM0002...).
        /// Strictly calculates next code from active shareholders (TotalShareCount > 0) without jumping to LegacyMemberNo.
        /// When autoHealOrphanConflicts is true (write paths), any 0-share orphan holding the candidate code has its
        /// MemberCode cleared automatically so SQL Server IX_Members_MemberCode NEVER crashes with duplicate key errors.
        /// </summary>
        public static async Task<string> GenerateSafeNextMemberCodeAsync(
            AppDbContext context,
            bool autoHealOrphanConflicts = true)
        {
            var activeShareholderMemberIds = await context.ShareAccounts
                .AsNoTracking()
                .Where(sa => sa.TotalShareCount > 0 || sa.TotalShareAmount > 0m)
                .Select(sa => sa.MemberId)
                .Distinct()
                .ToListAsync();

            var activeShareholderIdSet = new HashSet<int>(activeShareholderMemberIds);

            var activeShareholderCodes = activeShareholderMemberIds.Count > 0
                ? await context.Members
                    .AsNoTracking()
                    .Where(m => !m.IsDeleted && activeShareholderMemberIds.Contains(m.MemberID) && m.MemberCode != null && m.MemberCode != "")
                    .Select(m => m.MemberCode!)
                    .ToListAsync()
                : new List<string>();

            var activeCodeSet = new HashSet<string>(
                activeShareholderCodes.Select(c => c.Trim()),
                StringComparer.OrdinalIgnoreCase);

            int maxCodeNum = 0;
            foreach (var code in activeShareholderCodes)
            {
                if (string.IsNullOrWhiteSpace(code)) continue;
                var trimmed = code.Trim();
                if (trimmed.StartsWith("MEM", StringComparison.OrdinalIgnoreCase))
                {
                    var digits = new string(trimmed.Substring(3).Where(char.IsDigit).ToArray());
                    if (int.TryParse(digits, out int num) && num > maxCodeNum)
                    {
                        maxCodeNum = num;
                    }
                }
            }

            if (maxCodeNum == 0)
            {
                maxCodeNum = activeShareholderMemberIds.Count;
            }

            int nextNum = maxCodeNum + 1;
            string candidate = $"MEM{nextNum:D4}";

            while (activeCodeSet.Contains(candidate))
            {
                nextNum++;
                candidate = $"MEM{nextNum:D4}";
            }

            if (autoHealOrphanConflicts)
            {
                // Verify against ALL !IsDeleted rows (same filter as IX_Members_MemberCode) and heal any 0-share orphan collision
                while (true)
                {
                    bool realConflict = await ResolveOrphanMemberCodeConflictAsync(context, candidate, excludeMemberId: 0);
                    if (!realConflict)
                    {
                        break;
                    }
                    nextNum++;
                    candidate = $"MEM{nextNum:D4}";
                    while (activeCodeSet.Contains(candidate))
                    {
                        nextNum++;
                        candidate = $"MEM{nextNum:D4}";
                    }
                }
            }

            return candidate;
        }

        /// <summary>
        /// Single-source-of-truth ShareAccount.AccountNo generator standardized to 'SA-{MemberCode}' (e.g. SA-MEM0001).
        /// Prevents CountAsync()+1 collisions after deletions and matches VPS patch normalization 100%.
        /// </summary>
        public static async Task<string> GenerateUniqueShareAccountNoAsync(
            AppDbContext context,
            string? memberCode,
            int memberId)
        {
            string cleanCode = !string.IsNullOrWhiteSpace(memberCode)
                ? memberCode.Trim().ToUpperInvariant()
                : $"MEM{Math.Max(1, memberId):D4}";

            string baseNo = $"SA-{cleanCode}";
            if (!await context.ShareAccounts.AsNoTracking().AnyAsync(a => a.AccountNo == baseNo))
            {
                return baseNo;
            }

            int suffix = 2;
            string candidate = $"{baseNo}-{suffix}";
            while (await context.ShareAccounts.AsNoTracking().AnyAsync(a => a.AccountNo == candidate))
            {
                suffix++;
                candidate = $"{baseNo}-{suffix}";
            }
            return candidate;
        }

        public static async Task TryReseedShareAndMemberIdentitiesAsync(AppDbContext context)
        {
            try
            {
                if (!context.Database.IsRelational()) return;
                string? provider = context.Database.ProviderName;
                if (provider == null || !provider.Contains("SqlServer", StringComparison.OrdinalIgnoreCase)) return;

                int maxCertId = await context.ShareCertificates.MaxAsync(c => (int?)c.CertificateId) ?? 0;
                int maxShareAccId = await context.ShareAccounts.MaxAsync(a => (int?)a.ShareAccountId) ?? 0;
                int maxMemberId = await context.Members.MaxAsync(m => (int?)m.MemberID) ?? 0;

                await context.Database.ExecuteSqlInterpolatedAsync($"DBCC CHECKIDENT ('ShareCertificates', RESEED, {maxCertId});");
                await context.Database.ExecuteSqlInterpolatedAsync($"DBCC CHECKIDENT ('ShareAccounts', RESEED, {maxShareAccId});");
                await context.Database.ExecuteSqlInterpolatedAsync($"DBCC CHECKIDENT ('Members', RESEED, {maxMemberId});");
            }
            catch
            {
                // Ignore DBCC CHECKIDENT warnings on restricted environments
            }
        }
    }
}
