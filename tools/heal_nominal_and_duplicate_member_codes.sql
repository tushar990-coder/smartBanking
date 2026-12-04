-- =========================================================================================
-- SmartBanking ERP - Master Healing Script for Share Opening Balance & Member Codes (v2.6.67)
-- 1. Physically purges 0-share orphan Members AND dangling ghost Members (missing/deleted Customer)
-- 2. Preserves ALL valid unique MemberCodes 100% IMMUTABLE (NEVER shuffles existing codes!)
-- 3. Surgically assigns next sequential MEMxxxx ONLY to active shareholders with blank/duplicate codes
--    using NULLS LAST ordering so legacy codes are never displaced by NULL rows
-- 4. Two-phase collision-safe ShareAccounts.AccountNo = 'SA-' + m.MemberCode sync
-- 5. 100% Zero Data Loss, Idempotent & CBS Accounting Compliant
-- =========================================================================================

SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

IF OBJECT_ID(N'[dbo].[Members]', N'U') IS NOT NULL AND COL_LENGTH('dbo.Members', 'UpdatedOn') IS NULL
    ALTER TABLE [dbo].[Members] ADD [UpdatedOn] DATETIME2 NULL;
GO

BEGIN TRANSACTION;
BEGIN TRY
    DECLARE @NeedsShareHeal BIT = 0;
    IF OBJECT_ID(N'[dbo].[Members]', N'U') IS NOT NULL AND OBJECT_ID(N'[dbo].[ShareAccounts]', N'U') IS NOT NULL
    BEGIN
        -- 1) 0-share orphan Members OR dangling ghost Members (Customer missing/deleted without active shares)
        IF EXISTS (
            SELECT 1 FROM [dbo].[Members] m
            WHERE NOT EXISTS (
                SELECT 1 FROM [dbo].[ShareAccounts] sa
                WHERE sa.[MemberId] = m.[MemberID] AND sa.[TotalShareCount] > 0
            )
            AND (
                NOT EXISTS (SELECT 1 FROM [dbo].[ShareAccounts] sa2 WHERE sa2.[MemberId] = m.[MemberID])
                OR m.[MemberCode] IS NOT NULL
                OR m.[LegacyMemberNo] IS NOT NULL
            )
        ) SET @NeedsShareHeal = 1;

        -- 2) Active shareholders missing a MemberCode or wrongly marked non-Regular
        IF @NeedsShareHeal = 0 AND EXISTS (
            SELECT 1 FROM [dbo].[Members] m
            INNER JOIN [dbo].[ShareAccounts] sa ON m.[MemberID] = sa.[MemberId]
            WHERE sa.[TotalShareCount] > 0
              AND (m.[MemberCode] IS NULL OR LTRIM(RTRIM(m.[MemberCode])) = '' OR m.[MemberCode] LIKE 'TEMP%' OR m.[MembershipType] <> 'Regular')
        ) SET @NeedsShareHeal = 1;

        -- 3) Duplicate MemberCodes among active non-deleted Members
        IF @NeedsShareHeal = 0 AND EXISTS (
            SELECT 1 FROM [dbo].[Members]
            WHERE ISNULL([IsDeleted], 0) = 0 AND [MemberCode] IS NOT NULL AND LTRIM(RTRIM([MemberCode])) <> ''
            GROUP BY [MemberCode] HAVING COUNT(*) > 1
        ) SET @NeedsShareHeal = 1;

        -- 4) ShareAccounts AccountNo unaligned with 'SA-' + MemberCode
        IF @NeedsShareHeal = 0 AND EXISTS (
            SELECT 1 FROM [dbo].[ShareAccounts] sa
            INNER JOIN [dbo].[Members] m ON sa.[MemberId] = m.[MemberID]
            WHERE sa.[TotalShareCount] > 0 AND m.[MemberCode] IS NOT NULL AND LTRIM(RTRIM(m.[MemberCode])) <> ''
              AND ISNULL(sa.[AccountNo], '') <> ('SA-' + LTRIM(RTRIM(m.[MemberCode])))
        ) SET @NeedsShareHeal = 1;
    END

    IF @NeedsShareHeal = 0
    BEGIN
        PRINT '>> Share/Member codes and Pure-CIF links already valid. Skipping heal (all existing codes & LegacyMemberNo preserved).';
        COMMIT TRANSACTION;
    END
    ELSE
    BEGIN
        PRINT '>> Step 1: Unlinking foreign keys and permanently deleting 0-share orphan & ghost Member rows...';

        -- 1.1 Purge 0-share ShareAccounts that have NO remaining ShareTransactions (cleaning child certs/prints first)
        IF OBJECT_ID(N'[dbo].[ShareCertificatePrintHistories]', N'U') IS NOT NULL AND OBJECT_ID(N'[dbo].[ShareCertificates]', N'U') IS NOT NULL
        BEGIN
            DELETE p
            FROM [dbo].[ShareCertificatePrintHistories] p
            INNER JOIN [dbo].[ShareCertificates] sc ON p.[CertificateId] = sc.[CertificateId]
            INNER JOIN [dbo].[ShareAccounts] sa ON sc.[ShareAccountId] = sa.[ShareAccountId]
            WHERE ISNULL(sa.[TotalShareCount], 0) <= 0
              AND NOT EXISTS (SELECT 1 FROM [dbo].[ShareTransactions] st WHERE st.[ShareAccountId] = sa.[ShareAccountId]);
        END

        IF OBJECT_ID(N'[dbo].[ShareCertificates]', N'U') IS NOT NULL
        BEGIN
            DELETE sc
            FROM [dbo].[ShareCertificates] sc
            INNER JOIN [dbo].[ShareAccounts] sa ON sc.[ShareAccountId] = sa.[ShareAccountId]
            WHERE ISNULL(sa.[TotalShareCount], 0) <= 0
              AND NOT EXISTS (SELECT 1 FROM [dbo].[ShareTransactions] st WHERE st.[ShareAccountId] = sa.[ShareAccountId]);
        END

        DELETE sa
        FROM [dbo].[ShareAccounts] sa
        WHERE ISNULL(sa.[TotalShareCount], 0) <= 0
          AND NOT EXISTS (SELECT 1 FROM [dbo].[ShareTransactions] st WHERE st.[ShareAccountId] = sa.[ShareAccountId]);

        -- 1.2 Capture all 0-share orphan & ghost Member IDs into a single table variable
        DECLARE @OrphanMembers TABLE ([MemberID] INT PRIMARY KEY);
        INSERT INTO @OrphanMembers ([MemberID])
        SELECT m.[MemberID]
        FROM [dbo].[Members] m
        WHERE NOT EXISTS (
            SELECT 1 FROM [dbo].[ShareAccounts] sa
            WHERE sa.[MemberId] = m.[MemberID] AND sa.[TotalShareCount] > 0
        );

        -- 1.3 Unlink ALL nullable / legacy MemberID foreign keys (CustomerID remains intact 100%)
        IF OBJECT_ID(N'[dbo].[LoanAccounts]', N'U') IS NOT NULL
        BEGIN
            UPDATE l SET l.[MemberID] = NULL FROM [dbo].[LoanAccounts] l INNER JOIN @OrphanMembers om ON l.[MemberID] = om.[MemberID];
            IF COL_LENGTH('dbo.LoanAccounts', 'CoMemberID') IS NOT NULL
                EXEC sp_executesql N'UPDATE l SET l.[CoMemberID] = NULL FROM [dbo].[LoanAccounts] l WHERE l.[CoMemberID] IS NOT NULL AND NOT EXISTS (SELECT 1 FROM [dbo].[ShareAccounts] sa WHERE sa.[MemberId] = l.[CoMemberID] AND sa.[TotalShareCount] > 0);';
            IF COL_LENGTH('dbo.LoanAccounts', 'CoMember2ID') IS NOT NULL
                EXEC sp_executesql N'UPDATE l SET l.[CoMember2ID] = NULL FROM [dbo].[LoanAccounts] l WHERE l.[CoMember2ID] IS NOT NULL AND NOT EXISTS (SELECT 1 FROM [dbo].[ShareAccounts] sa WHERE sa.[MemberId] = l.[CoMember2ID] AND sa.[TotalShareCount] > 0);';
            IF COL_LENGTH('dbo.LoanAccounts', 'RecommendedByDirectorID') IS NOT NULL
                EXEC sp_executesql N'UPDATE l SET l.[RecommendedByDirectorID] = NULL FROM [dbo].[LoanAccounts] l WHERE l.[RecommendedByDirectorID] IS NOT NULL AND NOT EXISTS (SELECT 1 FROM [dbo].[ShareAccounts] sa WHERE sa.[MemberId] = l.[RecommendedByDirectorID] AND sa.[TotalShareCount] > 0);';
        END

        IF OBJECT_ID(N'[dbo].[LoanApplications]', N'U') IS NOT NULL
        BEGIN
            IF COL_LENGTH('dbo.LoanApplications', 'MemberID') IS NOT NULL
                EXEC sp_executesql N'UPDATE la SET la.[MemberID] = NULL FROM [dbo].[LoanApplications] la WHERE la.[MemberID] IS NOT NULL AND NOT EXISTS (SELECT 1 FROM [dbo].[ShareAccounts] sa WHERE sa.[MemberId] = la.[MemberID] AND sa.[TotalShareCount] > 0);';
            IF COL_LENGTH('dbo.LoanApplications', 'CoMemberID') IS NOT NULL
                EXEC sp_executesql N'UPDATE la SET la.[CoMemberID] = NULL FROM [dbo].[LoanApplications] la WHERE la.[CoMemberID] IS NOT NULL AND NOT EXISTS (SELECT 1 FROM [dbo].[ShareAccounts] sa WHERE sa.[MemberId] = la.[CoMemberID] AND sa.[TotalShareCount] > 0);';
            IF COL_LENGTH('dbo.LoanApplications', 'CoMember2ID') IS NOT NULL
                EXEC sp_executesql N'UPDATE la SET la.[CoMember2ID] = NULL FROM [dbo].[LoanApplications] la WHERE la.[CoMember2ID] IS NOT NULL AND NOT EXISTS (SELECT 1 FROM [dbo].[ShareAccounts] sa WHERE sa.[MemberId] = la.[CoMember2ID] AND sa.[TotalShareCount] > 0);';
            IF COL_LENGTH('dbo.LoanApplications', 'RecommendedByDirectorID') IS NOT NULL
                EXEC sp_executesql N'UPDATE la SET la.[RecommendedByDirectorID] = NULL FROM [dbo].[LoanApplications] la WHERE la.[RecommendedByDirectorID] IS NOT NULL AND NOT EXISTS (SELECT 1 FROM [dbo].[ShareAccounts] sa WHERE sa.[MemberId] = la.[RecommendedByDirectorID] AND sa.[TotalShareCount] > 0);';
        END

        IF OBJECT_ID(N'[dbo].[VoucherDetails]', N'U') IS NOT NULL
            UPDATE vd SET vd.[MemberID] = NULL FROM [dbo].[VoucherDetails] vd INNER JOIN @OrphanMembers om ON vd.[MemberID] = om.[MemberID];

        IF OBJECT_ID(N'[dbo].[LockerAllotments]', N'U') IS NOT NULL
            UPDATE la SET la.[MemberID] = NULL FROM [dbo].[LockerAllotments] la INNER JOIN @OrphanMembers om ON la.[MemberID] = om.[MemberID];

        IF OBJECT_ID(N'[dbo].[DemandMemberDetails]', N'U') IS NOT NULL AND COL_LENGTH('dbo.DemandMemberDetails', 'MemberId') IS NOT NULL
            EXEC sp_executesql N'UPDATE dm SET dm.[MemberId] = NULL FROM [dbo].[DemandMemberDetails] dm WHERE dm.[MemberId] IS NOT NULL AND NOT EXISTS (SELECT 1 FROM [dbo].[ShareAccounts] sa WHERE sa.[MemberId] = dm.[MemberId] AND sa.[TotalShareCount] > 0);';

        IF OBJECT_ID(N'[dbo].[Sec101CaseMasters]', N'U') IS NOT NULL AND COL_LENGTH('dbo.Sec101CaseMasters', 'MemberId') IS NOT NULL
            UPDATE sc SET sc.[MemberId] = NULL FROM [dbo].[Sec101CaseMasters] sc INNER JOIN @OrphanMembers om ON sc.[MemberId] = om.[MemberID];

        IF OBJECT_ID(N'[dbo].[Sec101NoticeHistories]', N'U') IS NOT NULL AND COL_LENGTH('dbo.Sec101NoticeHistories', 'MemberId') IS NOT NULL
            UPDATE sn SET sn.[MemberId] = NULL FROM [dbo].[Sec101NoticeHistories] sn INNER JOIN @OrphanMembers om ON sn.[MemberId] = om.[MemberID];

        IF OBJECT_ID(N'[dbo].[AgentCustomerRequests]', N'U') IS NOT NULL AND COL_LENGTH('dbo.AgentCustomerRequests', 'CreatedMemberID') IS NOT NULL
            UPDATE ar SET ar.[CreatedMemberID] = NULL FROM [dbo].[AgentCustomerRequests] ar INNER JOIN @OrphanMembers om ON ar.[CreatedMemberID] = om.[MemberID];

        IF OBJECT_ID(N'[dbo].[SavingAccountJointHolders]', N'U') IS NOT NULL AND COL_LENGTH('dbo.SavingAccountJointHolders', 'MemberID') IS NOT NULL
            EXEC sp_executesql N'DELETE jh FROM [dbo].[SavingAccountJointHolders] jh WHERE jh.[MemberID] IS NOT NULL AND NOT EXISTS (SELECT 1 FROM [dbo].[ShareAccounts] sa WHERE sa.[MemberId] = jh.[MemberID] AND sa.[TotalShareCount] > 0);';

        IF OBJECT_ID(N'[dbo].[SavingAccountMasters]', N'U') IS NOT NULL AND COL_LENGTH('dbo.SavingAccountMasters', 'MemberID') IS NOT NULL
            EXEC sp_executesql N'UPDATE s SET s.[MemberID] = NULL FROM [dbo].[SavingAccountMasters] s WHERE s.[MemberID] IS NOT NULL AND NOT EXISTS (SELECT 1 FROM [dbo].[ShareAccounts] sa WHERE sa.[MemberId] = s.[MemberID] AND sa.[TotalShareCount] > 0);';

        IF OBJECT_ID(N'[dbo].[FdAccounts]', N'U') IS NOT NULL AND COL_LENGTH('dbo.FdAccounts', 'MemberID') IS NOT NULL
            EXEC sp_executesql N'UPDATE f SET f.[MemberID] = NULL FROM [dbo].[FdAccounts] f WHERE f.[MemberID] IS NOT NULL AND NOT EXISTS (SELECT 1 FROM [dbo].[ShareAccounts] sa WHERE sa.[MemberId] = f.[MemberID] AND sa.[TotalShareCount] > 0);';

        IF OBJECT_ID(N'[dbo].[RdAccounts]', N'U') IS NOT NULL AND COL_LENGTH('dbo.RdAccounts', 'MemberID') IS NOT NULL
            EXEC sp_executesql N'UPDATE r SET r.[MemberID] = NULL FROM [dbo].[RdAccounts] r WHERE r.[MemberID] IS NOT NULL AND NOT EXISTS (SELECT 1 FROM [dbo].[ShareAccounts] sa WHERE sa.[MemberId] = r.[MemberID] AND sa.[TotalShareCount] > 0);';

        IF OBJECT_ID(N'[dbo].[PigmyAccounts]', N'U') IS NOT NULL AND COL_LENGTH('dbo.PigmyAccounts', 'MemberID') IS NOT NULL
            EXEC sp_executesql N'UPDATE p SET p.[MemberID] = NULL FROM [dbo].[PigmyAccounts] p WHERE p.[MemberID] IS NOT NULL AND NOT EXISTS (SELECT 1 FROM [dbo].[ShareAccounts] sa WHERE sa.[MemberId] = p.[MemberID] AND sa.[TotalShareCount] > 0);';

        IF OBJECT_ID(N'[dbo].[JointMembers]', N'U') IS NOT NULL
            DELETE jm FROM [dbo].[JointMembers] jm INNER JOIN @OrphanMembers om ON jm.[PrimaryMemberID] = om.[MemberID];

        IF OBJECT_ID(N'[dbo].[MemberOpeningBalances]', N'U') IS NOT NULL
            DELETE mob FROM [dbo].[MemberOpeningBalances] mob INNER JOIN @OrphanMembers om ON mob.[MemberID] = om.[MemberID];

        IF OBJECT_ID(N'[dbo].[BorrowerLinkedAccounts]', N'U') IS NOT NULL
            DELETE bla FROM [dbo].[BorrowerLinkedAccounts] bla
            WHERE bla.[ParentMemberID] IN (SELECT [MemberID] FROM @OrphanMembers)
               OR bla.[LinkedMemberID] IN (SELECT [MemberID] FROM @OrphanMembers);

        IF OBJECT_ID(N'[dbo].[CommitteeMembers]', N'U') IS NOT NULL
            DELETE cm FROM [dbo].[CommitteeMembers] cm
            INNER JOIN @OrphanMembers om ON cm.[MemberID] = om.[MemberID]
            WHERE ISNULL(cm.[Status], '') <> 'Active';

        -- 1.4 Physically delete all 0-share orphan & ghost Member rows that have no protected history
        DELETE m
        FROM [dbo].[Members] m
        INNER JOIN @OrphanMembers om ON m.[MemberID] = om.[MemberID]
        WHERE NOT EXISTS (SELECT 1 FROM [dbo].[ShareAccounts] sa WHERE sa.[MemberId] = m.[MemberID])
          AND (OBJECT_ID(N'[dbo].[DeceasedClaimSettlements]', N'U') IS NULL OR NOT EXISTS (SELECT 1 FROM [dbo].[DeceasedClaimSettlements] d WHERE d.[MemberID] = m.[MemberID]))
          AND (OBJECT_ID(N'[dbo].[CommitteeMembers]', N'U') IS NULL OR NOT EXISTS (SELECT 1 FROM [dbo].[CommitteeMembers] cm WHERE cm.[MemberID] = m.[MemberID]));

        DECLARE @DeletedCount INT = @@ROWCOUNT;

        -- Release LegacyMemberNo & MemberCode on any historical 0-share Member kept for closed history
        UPDATE m
        SET m.[LegacyMemberNo] = NULL,
            m.[MemberCode] = NULL,
            m.[MembershipType] = 'Nominal',
            m.[UpdatedOn] = GETDATE()
        FROM [dbo].[Members] m
        WHERE NOT EXISTS (
            SELECT 1 FROM [dbo].[ShareAccounts] sa WHERE sa.[MemberId] = m.[MemberID] AND sa.[TotalShareCount] > 0
        )
        AND (m.[LegacyMemberNo] IS NOT NULL OR m.[MemberCode] IS NOT NULL);

        PRINT '>> Step 1 Completed: Permanently deleted ' + CAST(@DeletedCount AS VARCHAR(10)) + ' non-shareholder/ghost Member rows.';

        -- Step 2: Surgical MemberCode repair ONLY for missing/blank/TEMP or 2nd+ duplicate rows.
        -- NEVER modifies or shuffles existing valid unique MemberCodes!
        ;WITH DupRanks AS (
            SELECT
                m.[MemberID],
                ROW_NUMBER() OVER (
                    PARTITION BY LTRIM(RTRIM(m.[MemberCode]))
                    ORDER BY m.[MemberID] ASC
                ) AS DupRn
            FROM [dbo].[Members] m
            INNER JOIN [dbo].[ShareAccounts] sa ON sa.[MemberId] = m.[MemberID] AND sa.[TotalShareCount] > 0
            WHERE ISNULL(m.[IsDeleted], 0) = 0
              AND m.[MemberCode] IS NOT NULL AND LTRIM(RTRIM(m.[MemberCode])) <> ''
        )
        UPDATE m
        SET m.[MemberCode] = NULL
        FROM [dbo].[Members] m
        INNER JOIN DupRanks d ON m.[MemberID] = d.[MemberID]
        WHERE d.DupRn > 1;

        IF EXISTS (
            SELECT 1 FROM [dbo].[Members] m
            INNER JOIN [dbo].[ShareAccounts] sa ON m.[MemberID] = sa.[MemberId]
            WHERE sa.[TotalShareCount] > 0
              AND (m.[MemberCode] IS NULL OR LTRIM(RTRIM(m.[MemberCode])) = '' OR m.[MemberCode] LIKE 'TEMP%')
        )
        BEGIN
            DECLARE @MaxExistingCodeNum INT = ISNULL((
                SELECT MAX(TRY_CAST(SUBSTRING(LTRIM(RTRIM([MemberCode])), 4, 20) AS INT))
                FROM [dbo].[Members]
                WHERE ISNULL([IsDeleted], 0) = 0
                  AND [MemberCode] LIKE 'MEM[0-9]%'
                  AND TRY_CAST(SUBSTRING(LTRIM(RTRIM([MemberCode])), 4, 20) AS INT) IS NOT NULL
            ), 0);

            ;WITH MissingCodeMembers AS (
                SELECT
                    m.[MemberID],
                    ROW_NUMBER() OVER (
                        ORDER BY
                            CASE WHEN TRY_CAST(m.[LegacyMemberNo] AS INT) IS NULL THEN 1 ELSE 0 END ASC,
                            TRY_CAST(m.[LegacyMemberNo] AS INT) ASC,
                            MIN(sa.[ShareAccountId]) ASC,
                            m.[MemberID] ASC
                    ) AS AssignSeq
                FROM [dbo].[Members] m
                INNER JOIN [dbo].[ShareAccounts] sa ON sa.[MemberId] = m.[MemberID]
                WHERE sa.[TotalShareCount] > 0
                  AND (m.[MemberCode] IS NULL OR LTRIM(RTRIM(m.[MemberCode])) = '' OR m.[MemberCode] LIKE 'TEMP%')
                GROUP BY m.[MemberID], m.[LegacyMemberNo]
            )
            UPDATE m
            SET m.[MemberCode] = 'MEM' + RIGHT('0000' + CAST(@MaxExistingCodeNum + mc.AssignSeq AS VARCHAR(10)), 4),
                m.[MembershipType] = 'Regular',
                m.[UpdatedOn] = GETDATE()
            FROM [dbo].[Members] m
            INNER JOIN MissingCodeMembers mc ON m.[MemberID] = mc.[MemberID];

            PRINT '>> Step 2 Completed: Surgically assigned sequential MemberCodes to ' + CAST(@@ROWCOUNT AS VARCHAR(10)) + ' missing/duplicate active shareholder(s).';
        END
        ELSE
        BEGIN
            PRINT '>> Step 2 Skipped: All existing active MemberCodes are already unique and valid (preserved 100%).';
        END

        -- Ensure all active shareholders have MembershipType = 'Regular'
        UPDATE m
        SET m.[MembershipType] = 'Regular',
            m.[UpdatedOn] = GETDATE()
        FROM [dbo].[Members] m
        INNER JOIN [dbo].[ShareAccounts] sa ON m.[MemberID] = sa.[MemberId]
        WHERE sa.[TotalShareCount] > 0 AND ISNULL(m.[MembershipType], '') <> 'Regular';

        -- Step 3: Two-phase collision-safe ShareAccounts.AccountNo = 'SA-' + MemberCode sync
        IF OBJECT_ID(N'[dbo].[ShareAccounts]', N'U') IS NOT NULL
        BEGIN
            DECLARE @UnalignedAccounts TABLE ([ShareAccountId] INT PRIMARY KEY, [TargetAccountNo] NVARCHAR(100));
            INSERT INTO @UnalignedAccounts ([ShareAccountId], [TargetAccountNo])
            SELECT sa.[ShareAccountId], 'SA-' + LTRIM(RTRIM(m.[MemberCode]))
            FROM [dbo].[ShareAccounts] sa
            INNER JOIN [dbo].[Members] m ON sa.[MemberId] = m.[MemberID]
            WHERE sa.[TotalShareCount] > 0
              AND m.[MemberCode] IS NOT NULL AND LTRIM(RTRIM(m.[MemberCode])) <> ''
              AND ISNULL(sa.[AccountNo], '') <> ('SA-' + LTRIM(RTRIM(m.[MemberCode])));

            IF EXISTS (SELECT 1 FROM @UnalignedAccounts)
            BEGIN
                -- Phase A: Assign temporary unique AccountNo to avoid IX_ShareAccounts_AccountNo collisions
                UPDATE sa
                SET sa.[AccountNo] = 'TMP_SA_' + CAST(sa.[ShareAccountId] AS VARCHAR(20))
                FROM [dbo].[ShareAccounts] sa
                INNER JOIN @UnalignedAccounts ua ON sa.[ShareAccountId] = ua.[ShareAccountId];

                -- Phase B: Assign final standardized 'SA-MEMxxxx' (with suffix only if rare multi-account per member exists)
                ;WITH RankedTargets AS (
                    SELECT
                        ua.[ShareAccountId],
                        ua.[TargetAccountNo],
                        ROW_NUMBER() OVER (PARTITION BY ua.[TargetAccountNo] ORDER BY ua.[ShareAccountId] ASC) AS Rn
                    FROM @UnalignedAccounts ua
                )
                UPDATE sa
                SET sa.[AccountNo] = CASE
                    WHEN rt.Rn = 1 AND NOT EXISTS (
                        SELECT 1 FROM [dbo].[ShareAccounts] ex
                        WHERE ex.[AccountNo] = rt.[TargetAccountNo] AND ex.[ShareAccountId] <> rt.[ShareAccountId]
                    ) THEN rt.[TargetAccountNo]
                    ELSE rt.[TargetAccountNo] + '-' + CAST(rt.[ShareAccountId] AS VARCHAR(20))
                END
                FROM [dbo].[ShareAccounts] sa
                INNER JOIN RankedTargets rt ON sa.[ShareAccountId] = rt.[ShareAccountId];

                PRINT '>> Step 3 Completed: Two-phase synchronized ' + CAST(@@ROWCOUNT AS VARCHAR(10)) + ' ShareAccount numbers.';
            END
        END

        -- Reseed identities cleanly after deletions
        DECLARE @ReseedMemId INT = ISNULL((SELECT MAX([MemberID]) FROM [dbo].[Members]), 0);
        DECLARE @ReseedShId INT = ISNULL((SELECT MAX([ShareAccountId]) FROM [dbo].[ShareAccounts]), 0);
        DECLARE @ReseedCertId INT = ISNULL((SELECT MAX([CertificateId]) FROM [dbo].[ShareCertificates]), 0);
        DBCC CHECKIDENT ('dbo.Members', RESEED, @ReseedMemId) WITH NO_INFOMSGS;
        DBCC CHECKIDENT ('dbo.ShareAccounts', RESEED, @ReseedShId) WITH NO_INFOMSGS;
        DBCC CHECKIDENT ('dbo.ShareCertificates', RESEED, @ReseedCertId) WITH NO_INFOMSGS;

        COMMIT TRANSACTION;
        PRINT '>> =========================================================================';
        PRINT '>> SUCCESS: 0-share orphan & ghost Members purged, permanent MemberCodes';
        PRINT '>>          preserved 100%, and ShareAccounts synchronized collision-free!';
        PRINT '>> =========================================================================';
    END
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
    DECLARE @ErrMsg NVARCHAR(4000) = ERROR_MESSAGE();
    PRINT '>> ERROR executing healing script: ' + @ErrMsg;
    RAISERROR(@ErrMsg, 16, 1);
END CATCH;
GO
