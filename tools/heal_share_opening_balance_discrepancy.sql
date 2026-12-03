/*
===============================================================================
  SMARTBANKING CBS - SHARE OPENING BALANCE & GL AUTO-HEALER v2 (ALL SANSTHAS)
  -----------------------------------------------------------------------------
  Phase 0 (v2.6.65 Rollback Guard):
    - Automatically detects and rolls back any account where v2.6.65 inflated
      OpeningBalance/MOB upward due to Withdrawal + stale LiveShareAmount
      (recorded in dbo.ShareObRepairAuditLog where NewOpTxnAmount > OldOpTxnAmount
      or NewMobAmount > OldMobAmount).
  Phase 1 (Strict Ground-Truth Opening Balance Healing):
    - NEVER inflates an existing authoritative OpeningBalance ShareTransaction
      or MemberOpeningBalances row upward!
    - Priority 1: Existing OpeningBalance ShareTransaction (OpTxnAmount > 0),
      deflating ONLY when OpTxnAmount == LiveShareAmount AND PostCutoffNet > 0.
    - Priority 2: Legacy DataImport accounts (OpTxnCount = 0) via verified
      LiveShareAmount - PostCutoffNet (only when <= CurrentMobAmount).
    - Reverts post-cutoff ShareCertificates wrongly marked OpeningBalance -> Active.
  Phase 2 (Stale Live ShareAccounts Self-Heal):
    - When ExpectedObAmount + PostCutoffNet EXACTLY matches Non-Cancelled
      ShareCertificates sum, safely reconciles stale ShareAccounts.TotalShareAmount
      left behind by historically cancelled ShareCertificates (e.g. MEM0138: 4150 -> 500).
  Phase 3 (Branch GL Re-Sync):
    - Re-syncs BranchLedgerOpeningBalances for initial FY Share Capital Ledgers
      (skipped automatically if Opening Balance Freeze Lock is ON).
  100% Idempotent with full audit trail in dbo.ShareObRepairAuditLog.
===============================================================================
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;

PRINT '==============================================================================';
PRINT '  SmartBanking ERP - Share Opening Balance & GL Auto-Healer v2 (All Sansthas) ';
PRINT '==============================================================================';

IF OBJECT_ID(N'dbo.ShareAccounts', N'U') IS NULL
   OR OBJECT_ID(N'dbo.ShareTransactions', N'U') IS NULL
   OR OBJECT_ID(N'dbo.ShareCertificates', N'U') IS NULL
   OR OBJECT_ID(N'dbo.Members', N'U') IS NULL
   OR OBJECT_ID(N'dbo.MemberOpeningBalances', N'U') IS NULL
   OR OBJECT_ID(N'dbo.Ledgers', N'U') IS NULL
BEGIN
    PRINT '  [SKIP] Required Share / Opening Balance tables not found in this database.';
    RETURN;
END

-- 1. Ensure Permanent Audit & Rollback Table Exists
IF OBJECT_ID(N'dbo.ShareObRepairAuditLog', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.ShareObRepairAuditLog (
        RepairLogId            INT IDENTITY(1,1) PRIMARY KEY,
        RunBatchId             UNIQUEIDENTIFIER NOT NULL,
        RepairedOn             DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
        CutoffDate             DATE NOT NULL,
        ShareAccountId         INT NOT NULL,
        MemberId               INT NOT NULL,
        CustomerId             INT NULL,
        MemberCode             NVARCHAR(100) NULL,
        LegacyMemberNo         NVARCHAR(100) NULL,
        ActionTaken            NVARCHAR(200) NOT NULL,
        OldMobAmount           DECIMAL(18,2) NOT NULL,
        NewMobAmount           DECIMAL(18,2) NOT NULL,
        OldOpTxnAmount         DECIMAL(18,2) NOT NULL,
        NewOpTxnAmount         DECIMAL(18,2) NOT NULL,
        LiveShareAmount        DECIMAL(18,2) NOT NULL,
        PostCutoffShareTxnNet  DECIMAL(18,2) NOT NULL,
        PostCertsFixedCount    INT NOT NULL DEFAULT 0,
        Status                 NVARCHAR(50) NOT NULL, -- HEALED | ROLLED_BACK_INFLATION | NEEDS_MANUAL_REVIEW
        Notes                  NVARCHAR(500) NULL
    );
    PRINT '  -> Created permanent audit table [dbo].[ShareObRepairAuditLog].';
END

DECLARE @RunBatchId UNIQUEIDENTIFIER = NEWID();

-- 2. Resolve Initial Financial Year, Cutoff Date & Freeze Lock Status dynamically per Sanstha DB
DECLARE @InitialFyId INT = 1;
DECLARE @CutoffDate DATE = '2026-03-31';
DECLARE @IsObLocked BIT = 0;

IF OBJECT_ID(N'dbo.FinancialYears', N'U') IS NOT NULL
BEGIN
    SELECT TOP 1
        @InitialFyId = FinancialYearID,
        @CutoffDate = DATEADD(DAY, -1, CAST(StartDate AS DATE))
    FROM dbo.FinancialYears
    ORDER BY StartDate ASC, FinancialYearID ASC;

    IF COL_LENGTH(N'dbo.FinancialYears', N'IsOpeningBalanceLocked') IS NOT NULL
    BEGIN
        DECLARE @lockSql NVARCHAR(300) = N'SELECT @lck = ISNULL(IsOpeningBalanceLocked, 0) FROM dbo.FinancialYears WHERE FinancialYearID = @fyId;';
        EXEC sp_executesql @lockSql, N'@fyId INT, @lck BIT OUTPUT', @fyId = @InitialFyId, @lck = @IsObLocked OUTPUT;
    END
END

PRINT '  -> Initial FY ID: ' + CAST(@InitialFyId AS NVARCHAR(20))
    + ' | Cutoff Date: ' + CONVERT(NVARCHAR(10), @CutoffDate, 120)
    + ' | OB Freeze Lock: ' + CASE WHEN @IsObLocked = 1 THEN 'LOCKED' ELSE 'UNLOCKED' END;

-- 3. Resolve Share Capital Ledger IDs (SSOT priority: ShareSchemes -> VoucherMappings -> Ledgers)
DECLARE @ShareLedgers TABLE (LedgerID INT PRIMARY KEY);

IF OBJECT_ID(N'dbo.ShareSchemes', N'U') IS NOT NULL
BEGIN
    INSERT INTO @ShareLedgers (LedgerID)
    SELECT DISTINCT ShareCapitalLedgerID
    FROM dbo.ShareSchemes
    WHERE ShareCapitalLedgerID IS NOT NULL AND ShareCapitalLedgerID > 0;
END

IF NOT EXISTS (SELECT 1 FROM @ShareLedgers) AND OBJECT_ID(N'dbo.VoucherMappings', N'U') IS NOT NULL
BEGIN
    INSERT INTO @ShareLedgers (LedgerID)
    SELECT DISTINCT CreditLedgerID
    FROM dbo.VoucherMappings
    WHERE TransactionType = 'Share Capital' AND CreditLedgerID IS NOT NULL AND CreditLedgerID > 0;
END

IF NOT EXISTS (SELECT 1 FROM @ShareLedgers)
BEGIN
    INSERT INTO @ShareLedgers (LedgerID)
    SELECT DISTINCT LedgerID
    FROM dbo.Ledgers
    WHERE AccountType IN ('Share Capital', N'भाग भांडवल', N'वसुल भाग भांडवल')
       OR LedgerName LIKE N'%भाग भांडवल%'
       OR LedgerName LIKE N'%सभासद भाग%'
       OR LOWER(LedgerName) LIKE '%share capital%';
END

DECLARE @PrimaryShareLedgerId INT = NULL;
IF OBJECT_ID(N'dbo.ShareSchemes', N'U') IS NOT NULL
BEGIN
    SELECT TOP 1 @PrimaryShareLedgerId = ShareCapitalLedgerID
    FROM dbo.ShareSchemes
    WHERE ShareCapitalLedgerID IS NOT NULL AND ShareCapitalLedgerID > 0
    ORDER BY IsActive DESC, ShareSchemeId DESC;
END
IF @PrimaryShareLedgerId IS NULL
BEGIN
    SELECT TOP 1 @PrimaryShareLedgerId = LedgerID FROM @ShareLedgers ORDER BY LedgerID ASC;
END

IF @PrimaryShareLedgerId IS NULL
BEGIN
    PRINT '  [SKIP] No Share Capital ledger configured in this database.';
    RETURN;
END

DECLARE @DefaultFaceVal DECIMAL(18,2) = 100.00;
IF OBJECT_ID(N'dbo.ShareSchemes', N'U') IS NOT NULL
BEGIN
    SELECT TOP 1 @DefaultFaceVal = CASE WHEN ShareFaceValue > 0 THEN ShareFaceValue ELSE 100.00 END
    FROM dbo.ShareSchemes
    WHERE IsActive = 1 AND ShareFaceValue > 0
    ORDER BY ShareSchemeId DESC;
END

BEGIN TRY
    BEGIN TRANSACTION;

    -- =========================================================================
    -- PHASE 0: AUTOMATIC ROLLBACK OF ANY v2.6.65 UPWARD INFLATION
    -- =========================================================================
    IF OBJECT_ID('tempdb..#RollbackCandidates') IS NOT NULL DROP TABLE #RollbackCandidates;

    ;WITH LatestHealed AS (
        SELECT
            l.*,
            ROW_NUMBER() OVER (PARTITION BY l.ShareAccountId ORDER BY l.RepairLogId DESC) AS rn
        FROM dbo.ShareObRepairAuditLog l
        WHERE l.Status = N'HEALED'
    )
    SELECT
        lh.RepairLogId,
        lh.ShareAccountId,
        lh.MemberId,
        lh.CustomerId,
        lh.MemberCode,
        lh.LegacyMemberNo,
        lh.OldMobAmount,
        lh.NewMobAmount,
        lh.OldOpTxnAmount,
        lh.NewOpTxnAmount,
        lh.LiveShareAmount,
        lh.PostCutoffShareTxnNet,
        CASE
            WHEN lh.OldOpTxnAmount > 0 AND lh.NewOpTxnAmount > lh.OldOpTxnAmount THEN lh.OldOpTxnAmount
            WHEN lh.OldMobAmount > 0 AND lh.NewMobAmount > lh.OldMobAmount THEN lh.OldMobAmount
            ELSE lh.OldMobAmount
        END AS RestoredTargetAmount,
        ISNULL((
            SELECT TOP 1 CASE WHEN sc.FaceValue > 0 THEN sc.FaceValue ELSE @DefaultFaceVal END
            FROM dbo.ShareCertificates sc
            WHERE sc.ShareAccountId = lh.ShareAccountId AND sc.FaceValue > 0
            ORDER BY CASE WHEN sc.Status = 'OpeningBalance' THEN 0 ELSE 1 END, sc.CertificateId ASC
        ), @DefaultFaceVal) AS EffFaceValue
    INTO #RollbackCandidates
    FROM LatestHealed lh
    WHERE lh.rn = 1
      AND (
          (lh.OldOpTxnAmount > 0 AND lh.NewOpTxnAmount > lh.OldOpTxnAmount + 0.009)
          OR (lh.OldMobAmount > 0 AND lh.NewMobAmount > lh.OldMobAmount + 0.009)
      )
      AND NOT EXISTS (
          SELECT 1
          FROM dbo.ShareObRepairAuditLog rb
          WHERE rb.ShareAccountId = lh.ShareAccountId
            AND rb.Status = N'ROLLED_BACK_INFLATION'
            AND rb.RepairLogId > lh.RepairLogId
      );

    DECLARE @RolledBackCount INT = (SELECT COUNT(*) FROM #RollbackCandidates);
    IF @RolledBackCount > 0
    BEGIN
        -- Restore inflated OpeningBalance ShareTransaction back to original OldOpTxnAmount
        UPDATE t
        SET t.Amount = rc.RestoredTargetAmount,
            t.NumberOfShares = CASE
                WHEN rc.EffFaceValue > 0 THEN CAST(ROUND(rc.RestoredTargetAmount / rc.EffFaceValue, 0) AS INT)
                ELSE t.NumberOfShares
            END
        FROM dbo.ShareTransactions t
        INNER JOIN #RollbackCandidates rc ON rc.ShareAccountId = t.ShareAccountId
        WHERE t.TransactionType = 'OpeningBalance'
          AND rc.OldOpTxnAmount > 0
          AND ABS(t.Amount - rc.NewOpTxnAmount) < 0.01;

        -- Restore inflated MemberOpeningBalances back to RestoredTargetAmount
        UPDATE mo
        SET mo.Amount = rc.RestoredTargetAmount,
            mo.BalanceType = 'Cr'
        FROM dbo.MemberOpeningBalances mo
        INNER JOIN @ShareLedgers sl ON sl.LedgerID = mo.LedgerID
        INNER JOIN #RollbackCandidates rc
            ON (mo.MemberID = rc.MemberId OR (rc.CustomerId IS NOT NULL AND mo.CustomerID = rc.CustomerId))
        WHERE ABS(mo.Amount - rc.NewMobAmount) < 0.01;

        INSERT INTO dbo.ShareObRepairAuditLog (
            RunBatchId, CutoffDate, ShareAccountId, MemberId, CustomerId, MemberCode, LegacyMemberNo,
            ActionTaken, OldMobAmount, NewMobAmount, OldOpTxnAmount, NewOpTxnAmount,
            LiveShareAmount, PostCutoffShareTxnNet, PostCertsFixedCount, Status, Notes
        )
        SELECT
            @RunBatchId, @CutoffDate, rc.ShareAccountId, rc.MemberId, rc.CustomerId, rc.MemberCode, rc.LegacyMemberNo,
            N'ROLLBACK_V2665_INFLATION', rc.NewMobAmount, rc.RestoredTargetAmount, rc.NewOpTxnAmount, rc.RestoredTargetAmount,
            rc.LiveShareAmount, rc.PostCutoffShareTxnNet, 0, N'ROLLED_BACK_INFLATION',
            N'Rolled back upward OpeningBalance inflation caused by v2.6.65 BackCalc on Withdrawal/stale LiveShareAmount (Source RepairLogId=' + CAST(rc.RepairLogId AS NVARCHAR(20)) + N').'
        FROM #RollbackCandidates rc;

        PRINT '  -> [Phase 0] Rolled back ' + CAST(@RolledBackCount AS NVARCHAR(20)) + ' account(s) inflated by v2.6.65.';
    END

    -- =========================================================================
    -- PHASE 1 & 2: COMPUTE STRICT GROUND TRUTH INTO #ShareObWork
    -- =========================================================================
    IF OBJECT_ID('tempdb..#ShareObWork') IS NOT NULL DROP TABLE #ShareObWork;

    CREATE TABLE #ShareObWork (
        ShareAccountId          INT PRIMARY KEY,
        MemberId                INT NOT NULL,
        CustomerId              INT NULL,
        BranchId                INT NOT NULL,
        MemberCode              NVARCHAR(100) NULL,
        LegacyMemberNo          NVARCHAR(100) NULL,
        OpeningDate             DATE NOT NULL,
        LiveShareCount          INT NOT NULL,
        LiveShareAmount         DECIMAL(18,2) NOT NULL,
        CurrentMobCount         INT NOT NULL,
        CurrentMobAmount        DECIMAL(18,2) NOT NULL,
        OpTxnCount              INT NOT NULL,
        OpTxnShares             INT NOT NULL,
        OpTxnAmount             DECIMAL(18,2) NOT NULL,
        PostCutoffNetShares     INT NOT NULL,
        PostCutoffNetAmount     DECIMAL(18,2) NOT NULL,
        PreCutoffOpCertShares   INT NOT NULL,
        PreCutoffOpCertAmount   DECIMAL(18,2) NOT NULL,
        PostCertMarkedAsObCount INT NOT NULL,
        NonCancelledCertShares  INT NOT NULL,
        NonCancelledCertAmount  DECIMAL(18,2) NOT NULL,
        EffFaceValue            DECIMAL(18,2) NOT NULL,
        BackCalcShares          INT NOT NULL,
        BackCalcAmount          DECIMAL(18,2) NOT NULL,
        ExpectedObShares        INT NOT NULL,
        ExpectedObAmount        DECIMAL(18,2) NOT NULL,
        ExpectedLiveShares      INT NOT NULL,
        ExpectedLiveAmount      DECIMAL(18,2) NOT NULL,
        ShouldHealLiveTotal     BIT NOT NULL DEFAULT 0,
        NeedsManualReview       BIT NOT NULL DEFAULT 0,
        ActionSummary           NVARCHAR(200) NULL
    );

    INSERT INTO #ShareObWork (
        ShareAccountId, MemberId, CustomerId, BranchId, MemberCode, LegacyMemberNo,
        OpeningDate, LiveShareCount, LiveShareAmount,
        CurrentMobCount, CurrentMobAmount,
        OpTxnCount, OpTxnShares, OpTxnAmount,
        PostCutoffNetShares, PostCutoffNetAmount,
        PreCutoffOpCertShares, PreCutoffOpCertAmount,
        PostCertMarkedAsObCount,
        NonCancelledCertShares, NonCancelledCertAmount,
        EffFaceValue,
        BackCalcShares, BackCalcAmount,
        ExpectedObShares, ExpectedObAmount,
        ExpectedLiveShares, ExpectedLiveAmount,
        ShouldHealLiveTotal, NeedsManualReview, ActionSummary
    )
    SELECT
        sa.ShareAccountId,
        sa.MemberId,
        COALESCE(NULLIF(sa.CustomerID, 0), m.CustomerID) AS CustomerId,
        CASE
            WHEN m.BranchID > 0 THEN m.BranchID
            WHEN c.BranchID > 0 THEN c.BranchID
            ELSE 1
        END AS BranchId,
        m.MemberCode,
        m.LegacyMemberNo,
        CAST(sa.OpeningDate AS DATE) AS OpeningDate,
        ISNULL(sa.TotalShareCount, 0) AS LiveShareCount,
        CAST(ISNULL(sa.TotalShareAmount, 0) AS DECIMAL(18,2)) AS LiveShareAmount,
        ISNULL(mob.MobCount, 0) AS CurrentMobCount,
        CAST(ISNULL(mob.MobAmount, 0) AS DECIMAL(18,2)) AS CurrentMobAmount,
        ISNULL(tx.OpTxnCount, 0) AS OpTxnCount,
        ISNULL(tx.OpTxnShares, 0) AS OpTxnShares,
        CAST(ISNULL(tx.OpTxnAmount, 0) AS DECIMAL(18,2)) AS OpTxnAmount,
        ISNULL(tx.PostCutoffNetShares, 0) AS PostCutoffNetShares,
        CAST(ISNULL(tx.PostCutoffNetAmount, 0) AS DECIMAL(18,2)) AS PostCutoffNetAmount,
        ISNULL(ct.PreCutoffOpCertShares, 0) AS PreCutoffOpCertShares,
        CAST(ISNULL(ct.PreCutoffOpCertAmount, 0) AS DECIMAL(18,2)) AS PreCutoffOpCertAmount,
        ISNULL(ct.PostCertMarkedAsObCount, 0) AS PostCertMarkedAsObCount,
        ISNULL(ct.NonCancelledCertShares, 0) AS NonCancelledCertShares,
        CAST(ISNULL(ct.NonCancelledCertAmount, 0) AS DECIMAL(18,2)) AS NonCancelledCertAmount,
        ISNULL(NULLIF(ct.PrimaryFaceValue, 0), @DefaultFaceVal) AS EffFaceValue,
        (ISNULL(sa.TotalShareCount, 0) - ISNULL(tx.PostCutoffNetShares, 0)) AS BackCalcShares,
        CAST(ISNULL(sa.TotalShareAmount, 0) - ISNULL(tx.PostCutoffNetAmount, 0) AS DECIMAL(18,2)) AS BackCalcAmount,
        0, 0, 0, 0, 0, 0, NULL
    FROM dbo.ShareAccounts sa
    INNER JOIN dbo.Members m ON m.MemberID = sa.MemberId
    LEFT JOIN dbo.Customers c ON c.CustomerID = COALESCE(NULLIF(sa.CustomerID, 0), m.CustomerID)
    OUTER APPLY (
        SELECT
            COUNT(*) AS MobCount,
            SUM(CASE WHEN mo.BalanceType = 'Cr' THEN mo.Amount ELSE -mo.Amount END) AS MobAmount
        FROM dbo.MemberOpeningBalances mo
        INNER JOIN @ShareLedgers sl ON sl.LedgerID = mo.LedgerID
        WHERE mo.MemberID = sa.MemberId
           OR (COALESCE(NULLIF(sa.CustomerID, 0), m.CustomerID) IS NOT NULL
               AND mo.CustomerID = COALESCE(NULLIF(sa.CustomerID, 0), m.CustomerID))
    ) mob
    OUTER APPLY (
        SELECT
            SUM(CASE WHEN t.TransactionType = 'OpeningBalance' THEN 1 ELSE 0 END) AS OpTxnCount,
            SUM(CASE WHEN t.TransactionType = 'OpeningBalance' THEN t.NumberOfShares ELSE 0 END) AS OpTxnShares,
            SUM(CASE WHEN t.TransactionType = 'OpeningBalance' THEN t.Amount ELSE 0 END) AS OpTxnAmount,
            SUM(CASE WHEN t.TransactionType <> 'OpeningBalance' AND CAST(t.TransactionDate AS DATE) > @CutoffDate
                     THEN CASE WHEN t.TransactionType IN ('Withdrawal','Refund','Transfer-Out','Surrender') THEN -t.NumberOfShares ELSE t.NumberOfShares END
                     ELSE 0 END) AS PostCutoffNetShares,
            SUM(CASE WHEN t.TransactionType <> 'OpeningBalance' AND CAST(t.TransactionDate AS DATE) > @CutoffDate
                     THEN CASE WHEN t.TransactionType IN ('Withdrawal','Refund','Transfer-Out','Surrender') THEN -t.Amount ELSE t.Amount END
                     ELSE 0 END) AS PostCutoffNetAmount
        FROM dbo.ShareTransactions t
        WHERE t.ShareAccountId = sa.ShareAccountId
    ) tx
    OUTER APPLY (
        SELECT
            SUM(CASE WHEN sc.Status = 'OpeningBalance' AND (sc.IssueDate IS NULL OR YEAR(sc.IssueDate) <= 1900 OR CAST(sc.IssueDate AS DATE) <= @CutoffDate)
                     THEN sc.NumberOfShares ELSE 0 END) AS PreCutoffOpCertShares,
            SUM(CASE WHEN sc.Status = 'OpeningBalance' AND (sc.IssueDate IS NULL OR YEAR(sc.IssueDate) <= 1900 OR CAST(sc.IssueDate AS DATE) <= @CutoffDate)
                     THEN sc.NumberOfShares * sc.FaceValue ELSE 0 END) AS PreCutoffOpCertAmount,
            SUM(CASE WHEN sc.Status = 'OpeningBalance' AND CAST(sc.IssueDate AS DATE) > @CutoffDate
                     THEN 1 ELSE 0 END) AS PostCertMarkedAsObCount,
            SUM(CASE WHEN ISNULL(sc.Status, '') NOT IN ('Cancelled', 'Surrendered')
                     THEN sc.NumberOfShares ELSE 0 END) AS NonCancelledCertShares,
            SUM(CASE WHEN ISNULL(sc.Status, '') NOT IN ('Cancelled', 'Surrendered')
                     THEN sc.NumberOfShares * sc.FaceValue ELSE 0 END) AS NonCancelledCertAmount,
            MAX(CASE WHEN sc.Status = 'OpeningBalance' AND sc.FaceValue > 0 THEN sc.FaceValue ELSE 0 END) AS PrimaryFaceValue
        FROM dbo.ShareCertificates sc
        WHERE sc.ShareAccountId = sa.ShareAccountId
          AND ISNULL(sc.Status, '') <> 'Cancelled'
    ) ct;

    -- Determine authoritative ExpectedObAmount & ExpectedObShares (STRICT NO-INFLATION RULES!)
    UPDATE w
    SET
        ExpectedObShares = CASE
            -- Rule 1: Purely post-cutoff new member
            WHEN w.OpeningDate > @CutoffDate AND w.OpTxnCount = 0 AND w.PreCutoffOpCertAmount = 0
                THEN 0
            -- Rule 2: Existing OpeningBalance ShareTransaction exists (OpTxnAmount > 0)
            --   ONLY deflate if OpTxn was literally overwritten with LiveShareAmount while PostCutoffNet > 0!
            --   NEVER inflate OpTxn upward from a Withdrawal or stale LiveShareAmount!
            WHEN w.OpTxnCount > 0 AND w.OpTxnAmount > 0
                THEN CASE
                    WHEN w.PostCutoffNetAmount > 0.009
                         AND ABS(w.OpTxnAmount - w.LiveShareAmount) < 0.01
                         AND w.BackCalcAmount >= 0
                    THEN CASE WHEN w.BackCalcShares > 0 THEN w.BackCalcShares
                              WHEN w.BackCalcAmount > 0 AND w.EffFaceValue > 0 THEN CAST(ROUND(w.BackCalcAmount / w.EffFaceValue, 0) AS INT)
                              ELSE 0 END
                    ELSE w.OpTxnShares
                END
            -- Rule 3: Legacy DataImport account (no OpTxn yet) with safe non-inflating BackCalc
            WHEN w.BackCalcAmount >= 0
                 AND (w.CurrentMobAmount <= 0 OR w.BackCalcAmount <= w.CurrentMobAmount + 0.009)
                THEN CASE WHEN w.BackCalcShares > 0 THEN w.BackCalcShares
                          WHEN w.BackCalcAmount > 0 AND w.EffFaceValue > 0 THEN CAST(ROUND(w.BackCalcAmount / w.EffFaceValue, 0) AS INT)
                          ELSE 0 END
            -- Rule 4: Otherwise preserve existing PreCutoffOpCert or CurrentMob (NEVER inflate blindly!)
            WHEN w.PreCutoffOpCertAmount > 0 THEN w.PreCutoffOpCertShares
            WHEN w.CurrentMobAmount > 0 AND w.EffFaceValue > 0 THEN CAST(ROUND(w.CurrentMobAmount / w.EffFaceValue, 0) AS INT)
            ELSE 0
        END,
        ExpectedObAmount = CASE
            WHEN w.OpeningDate > @CutoffDate AND w.OpTxnCount = 0 AND w.PreCutoffOpCertAmount = 0
                THEN CAST(0 AS DECIMAL(18,2))
            WHEN w.OpTxnCount > 0 AND w.OpTxnAmount > 0
                THEN CASE
                    WHEN w.PostCutoffNetAmount > 0.009
                         AND ABS(w.OpTxnAmount - w.LiveShareAmount) < 0.01
                         AND w.BackCalcAmount >= 0
                    THEN w.BackCalcAmount
                    ELSE w.OpTxnAmount
                END
            WHEN w.BackCalcAmount >= 0
                 AND (w.CurrentMobAmount <= 0 OR w.BackCalcAmount <= w.CurrentMobAmount + 0.009)
                THEN w.BackCalcAmount
            WHEN w.PreCutoffOpCertAmount > 0 THEN w.PreCutoffOpCertAmount
            WHEN w.CurrentMobAmount > 0 THEN w.CurrentMobAmount
            ELSE CAST(0 AS DECIMAL(18,2))
        END,
        NeedsManualReview = CASE
            -- Flag only when no authoritative OpTxn exists AND BackCalc is negative or unexpectedly exceeds CurrentMob
            WHEN w.OpTxnCount = 0 AND (w.BackCalcAmount < -0.01 OR (w.CurrentMobAmount > 0 AND w.BackCalcAmount > w.CurrentMobAmount + 0.009))
                THEN 1
            ELSE 0
        END
    FROM #ShareObWork w;

    -- Compute Expected Live Share Total & detect stale ShareAccounts.TotalShareAmount (e.g. cancelled certs left TotalShareAmount at 4150 while true live is 500)
    UPDATE w
    SET
        ExpectedLiveShares = w.ExpectedObShares + w.PostCutoffNetShares,
        ExpectedLiveAmount = CAST(w.ExpectedObAmount + w.PostCutoffNetAmount AS DECIMAL(18,2)),
        ShouldHealLiveTotal = CASE
            -- Heal stale LiveShareAmount ONLY when BOTH (ExpectedOb + PostCutoffNet) AND NonCancelledCerts unanimously agree!
            WHEN w.NeedsManualReview = 0
                 AND (w.ExpectedObAmount + w.PostCutoffNetAmount) >= 0
                 AND ABS((w.ExpectedObAmount + w.PostCutoffNetAmount) - w.NonCancelledCertAmount) < 0.01
                 AND (w.NonCancelledCertAmount > 0 OR (w.ExpectedObAmount + w.PostCutoffNetAmount) = 0)
                 AND ABS(w.LiveShareAmount - (w.ExpectedObAmount + w.PostCutoffNetAmount)) >= 0.01
                THEN 1
            ELSE 0
        END
    FROM #ShareObWork w;

    -- Flag every account requiring any repair action
    UPDATE w
    SET ActionSummary = LTRIM(STUFF(
        CASE WHEN w.PostCertMarkedAsObCount > 0 THEN ';FIX_POST_CERT_STATUS' ELSE '' END +
        CASE WHEN w.ExpectedObAmount > 0 AND w.OpTxnCount = 0 THEN ';BACKFILL_OP_TXN'
             WHEN w.OpTxnCount = 1 AND ABS(w.OpTxnAmount - w.ExpectedObAmount) >= 0.01 THEN ';HEAL_OP_TXN'
             ELSE '' END +
        CASE WHEN ABS(w.CurrentMobAmount - w.ExpectedObAmount) >= 0.01 OR w.CurrentMobCount > 1 THEN ';HEAL_MOB'
             ELSE '' END +
        CASE WHEN w.ShouldHealLiveTotal = 1 THEN ';HEAL_STALE_LIVE_TOTAL' ELSE '' END,
        1, 1, ''
    ))
    FROM #ShareObWork w
    WHERE w.NeedsManualReview = 0
      AND (
          w.PostCertMarkedAsObCount > 0
          OR (w.ExpectedObAmount > 0 AND w.OpTxnCount = 0)
          OR (w.OpTxnCount = 1 AND ABS(w.OpTxnAmount - w.ExpectedObAmount) >= 0.01)
          OR ABS(w.CurrentMobAmount - w.ExpectedObAmount) >= 0.01
          OR w.CurrentMobCount > 1
          OR w.ShouldHealLiveTotal = 1
      );

    -- Log any anomalous accounts without mutating them (only once per account if not already logged)
    INSERT INTO dbo.ShareObRepairAuditLog (
        RunBatchId, CutoffDate, ShareAccountId, MemberId, CustomerId, MemberCode, LegacyMemberNo,
        ActionTaken, OldMobAmount, NewMobAmount, OldOpTxnAmount, NewOpTxnAmount,
        LiveShareAmount, PostCutoffShareTxnNet, PostCertsFixedCount, Status, Notes
    )
    SELECT
        @RunBatchId, @CutoffDate, w.ShareAccountId, w.MemberId, w.CustomerId, w.MemberCode, w.LegacyMemberNo,
        N'SKIPPED_ANOMALOUS_BACKCALC', w.CurrentMobAmount, w.CurrentMobAmount, w.OpTxnAmount, w.OpTxnAmount,
        w.LiveShareAmount, w.PostCutoffNetAmount, 0, N'NEEDS_MANUAL_REVIEW',
        N'No OpeningBalance txn found and LiveShareAmount - PostCutoffNet is negative or exceeds CurrentMob; skipped auto-repair for manual review.'
    FROM #ShareObWork w
    WHERE w.NeedsManualReview = 1
      AND NOT EXISTS (
          SELECT 1 FROM dbo.ShareObRepairAuditLog prev
          WHERE prev.ShareAccountId = w.ShareAccountId
            AND prev.Status = N'NEEDS_MANUAL_REVIEW'
            AND ABS(prev.OldMobAmount - w.CurrentMobAmount) < 0.01
      );

    -- 5A. Repair Step A: Revert post-cutoff certificates wrongly marked Status = 'OpeningBalance' back to 'Active'
    UPDATE sc
    SET sc.Status = 'Active'
    FROM dbo.ShareCertificates sc
    INNER JOIN #ShareObWork w ON w.ShareAccountId = sc.ShareAccountId
    WHERE w.NeedsManualReview = 0
      AND w.PostCertMarkedAsObCount > 0
      AND sc.Status = 'OpeningBalance'
      AND CAST(sc.IssueDate AS DATE) > @CutoffDate;

    -- 5B. Repair Step B: Backfill missing OpeningBalance ShareTransaction (RC-7 legacy DataImport accounts)
    INSERT INTO dbo.ShareTransactions (
        ShareAccountId, CustomerID, TransactionDate, TransactionType, NumberOfShares, Amount, Narration
    )
    SELECT
        w.ShareAccountId,
        ISNULL(w.CustomerId, w.MemberId),
        CASE WHEN w.OpeningDate <= @CutoffDate THEN w.OpeningDate ELSE @CutoffDate END,
        'OpeningBalance',
        w.ExpectedObShares,
        w.ExpectedObAmount,
        N'शेअर आरंभी शिल्लक (Auto-Healed 31/03 Baseline)'
    FROM #ShareObWork w
    WHERE w.NeedsManualReview = 0
      AND w.ExpectedObAmount > 0
      AND w.OpTxnCount = 0;

    -- 5B.2: Heal single corrupted OpeningBalance ShareTransaction (ONLY verified credit-inflation deflation!)
    UPDATE t
    SET t.NumberOfShares = w.ExpectedObShares,
        t.Amount = w.ExpectedObAmount,
        t.TransactionDate = CASE WHEN CAST(t.TransactionDate AS DATE) > @CutoffDate THEN @CutoffDate ELSE t.TransactionDate END
    FROM dbo.ShareTransactions t
    INNER JOIN #ShareObWork w ON w.ShareAccountId = t.ShareAccountId
    WHERE w.NeedsManualReview = 0
      AND w.OpTxnCount = 1
      AND t.TransactionType = 'OpeningBalance'
      AND ABS(w.OpTxnAmount - w.ExpectedObAmount) >= 0.01;

    -- 5C. Repair Step C: Heal MemberOpeningBalances on Share Capital Ledgers
    ;WITH MobRanked AS (
        SELECT
            mo.MemberOpeningBalanceID,
            w.ShareAccountId,
            ROW_NUMBER() OVER (PARTITION BY w.ShareAccountId ORDER BY mo.MemberOpeningBalanceID ASC) AS rn
        FROM dbo.MemberOpeningBalances mo
        INNER JOIN @ShareLedgers sl ON sl.LedgerID = mo.LedgerID
        INNER JOIN #ShareObWork w
            ON (mo.MemberID = w.MemberId OR (w.CustomerId IS NOT NULL AND mo.CustomerID = w.CustomerId))
        WHERE w.NeedsManualReview = 0
          AND (ABS(w.CurrentMobAmount - w.ExpectedObAmount) >= 0.01 OR w.CurrentMobCount > 1)
    )
    DELETE mo
    FROM dbo.MemberOpeningBalances mo
    INNER JOIN MobRanked r ON r.MemberOpeningBalanceID = mo.MemberOpeningBalanceID
    WHERE r.rn > 1;

    DELETE mo
    FROM dbo.MemberOpeningBalances mo
    INNER JOIN @ShareLedgers sl ON sl.LedgerID = mo.LedgerID
    INNER JOIN #ShareObWork w
        ON (mo.MemberID = w.MemberId OR (w.CustomerId IS NOT NULL AND mo.CustomerID = w.CustomerId))
    WHERE w.NeedsManualReview = 0
      AND w.ExpectedObAmount < 0.01
      AND w.CurrentMobAmount >= 0.01;

    UPDATE mo
    SET mo.Amount = w.ExpectedObAmount,
        mo.BalanceType = 'Cr',
        mo.MemberID = w.MemberId,
        mo.CustomerID = COALESCE(w.CustomerId, mo.CustomerID),
        mo.BranchID = w.BranchId
    FROM dbo.MemberOpeningBalances mo
    INNER JOIN @ShareLedgers sl ON sl.LedgerID = mo.LedgerID
    INNER JOIN #ShareObWork w
        ON (mo.MemberID = w.MemberId OR (w.CustomerId IS NOT NULL AND mo.CustomerID = w.CustomerId))
    WHERE w.NeedsManualReview = 0
      AND w.ExpectedObAmount >= 0.01
      AND (ABS(mo.Amount - w.ExpectedObAmount) >= 0.01 OR mo.BalanceType <> 'Cr' OR ISNULL(mo.BranchID, 0) <> w.BranchId);

    INSERT INTO dbo.MemberOpeningBalances (
        MemberID, CustomerID, LedgerID, BranchID, Amount, BalanceType, CreatedBy, CreatedOn
    )
    SELECT
        w.MemberId,
        w.CustomerId,
        @PrimaryShareLedgerId,
        w.BranchId,
        w.ExpectedObAmount,
        'Cr',
        1,
        GETDATE()
    FROM #ShareObWork w
    WHERE w.NeedsManualReview = 0
      AND w.ExpectedObAmount >= 0.01
      AND NOT EXISTS (
          SELECT 1
          FROM dbo.MemberOpeningBalances mo
          INNER JOIN @ShareLedgers sl ON sl.LedgerID = mo.LedgerID
          WHERE mo.MemberID = w.MemberId
             OR (w.CustomerId IS NOT NULL AND mo.CustomerID = w.CustomerId)
      );

    -- 5C-Live: Repair stale ShareAccounts.TotalShareAmount ONLY when BOTH (ExpectedOb + PostCutoffNet) AND NonCancelledCerts agree!
    UPDATE sa
    SET sa.TotalShareCount = w.ExpectedLiveShares,
        sa.TotalShareAmount = w.ExpectedLiveAmount
    FROM dbo.ShareAccounts sa
    INNER JOIN #ShareObWork w ON w.ShareAccountId = sa.ShareAccountId
    WHERE w.ShouldHealLiveTotal = 1;

    -- 5D. Write permanent audit log for every healed account
    DECLARE @HealedCount INT = 0;
    DECLARE @TotalMobReduction DECIMAL(18,2) = 0;

    INSERT INTO dbo.ShareObRepairAuditLog (
        RunBatchId, CutoffDate, ShareAccountId, MemberId, CustomerId, MemberCode, LegacyMemberNo,
        ActionTaken, OldMobAmount, NewMobAmount, OldOpTxnAmount, NewOpTxnAmount,
        LiveShareAmount, PostCutoffShareTxnNet, PostCertsFixedCount, Status, Notes
    )
    SELECT
        @RunBatchId,
        @CutoffDate,
        w.ShareAccountId,
        w.MemberId,
        w.CustomerId,
        w.MemberCode,
        w.LegacyMemberNo,
        ISNULL(w.ActionSummary, N'HEALED'),
        w.CurrentMobAmount,
        w.ExpectedObAmount,
        w.OpTxnAmount,
        CASE WHEN w.OpTxnCount <= 1 THEN w.ExpectedObAmount ELSE w.OpTxnAmount END,
        CASE WHEN w.ShouldHealLiveTotal = 1 THEN w.ExpectedLiveAmount ELSE w.LiveShareAmount END,
        w.PostCutoffNetAmount,
        w.PostCertMarkedAsObCount,
        N'HEALED',
        CASE WHEN w.ShouldHealLiveTotal = 1
             THEN N'Restored pre-cutoff OB and reconciled stale ShareAccounts.TotalShareAmount (' + CAST(w.LiveShareAmount AS NVARCHAR(30)) + N' -> ' + CAST(w.ExpectedLiveAmount AS NVARCHAR(30)) + N') matching non-cancelled certificates.'
             ELSE N'Restored exact pre-cutoff Opening Balance without altering live ShareAccounts.TotalShareAmount.'
        END
    FROM #ShareObWork w
    WHERE w.NeedsManualReview = 0
      AND w.ActionSummary IS NOT NULL
      AND LEN(w.ActionSummary) > 0;

    SELECT
        @HealedCount = COUNT(*),
        @TotalMobReduction = ISNULL(SUM(OldMobAmount - NewMobAmount), 0)
    FROM dbo.ShareObRepairAuditLog
    WHERE RunBatchId = @RunBatchId AND Status IN (N'HEALED', N'ROLLED_BACK_INFLATION');

    -- 5E. Re-sync BranchLedgerOpeningBalances for Share Capital Ledgers (whenever any rollback or heal occurred and OB is not locked)
    IF (@HealedCount > 0 OR @RolledBackCount > 0) AND @IsObLocked = 0 AND OBJECT_ID(N'dbo.BranchLedgerOpeningBalances', N'U') IS NOT NULL
    BEGIN
        ;WITH BranchMobSums AS (
            SELECT
                ISNULL(NULLIF(mo.BranchID, 0), ISNULL(NULLIF(m.BranchID, 0), 1)) AS BranchID,
                mo.LedgerID,
                SUM(CASE WHEN mo.BalanceType = 'Cr' THEN mo.Amount ELSE -mo.Amount END) AS NetCr
            FROM dbo.MemberOpeningBalances mo
            INNER JOIN @ShareLedgers sl ON sl.LedgerID = mo.LedgerID
            LEFT JOIN dbo.Members m ON m.MemberID = mo.MemberID
            GROUP BY ISNULL(NULLIF(mo.BranchID, 0), ISNULL(NULLIF(m.BranchID, 0), 1)), mo.LedgerID
        )
        UPDATE blob
        SET blob.OpeningBalance = ABS(ISNULL(s.NetCr, 0)),
            blob.OpeningBalanceType = CASE WHEN ISNULL(s.NetCr, 0) >= 0 THEN 'Cr' ELSE 'Dr' END,
            blob.Remarks = N'शेअर्स आरंभिक शिल्लक ऑटो-हील सिंक',
            blob.UpdatedOn = GETDATE()
        FROM dbo.BranchLedgerOpeningBalances blob
        INNER JOIN @ShareLedgers sl ON sl.LedgerID = blob.LedgerID
        LEFT JOIN BranchMobSums s ON s.BranchID = blob.BranchID AND s.LedgerID = blob.LedgerID
        WHERE blob.FinancialYearID = @InitialFyId;

        ;WITH BranchMobSums AS (
            SELECT
                ISNULL(NULLIF(mo.BranchID, 0), ISNULL(NULLIF(m.BranchID, 0), 1)) AS BranchID,
                mo.LedgerID,
                SUM(CASE WHEN mo.BalanceType = 'Cr' THEN mo.Amount ELSE -mo.Amount END) AS NetCr
            FROM dbo.MemberOpeningBalances mo
            INNER JOIN @ShareLedgers sl ON sl.LedgerID = mo.LedgerID
            LEFT JOIN dbo.Members m ON m.MemberID = mo.MemberID
            GROUP BY ISNULL(NULLIF(mo.BranchID, 0), ISNULL(NULLIF(m.BranchID, 0), 1)), mo.LedgerID
        )
        INSERT INTO dbo.BranchLedgerOpeningBalances (
            BranchID, LedgerID, FinancialYearID, OpeningBalance, OpeningBalanceType, Remarks, CreatedBy, CreatedOn
        )
        SELECT
            s.BranchID,
            s.LedgerID,
            @InitialFyId,
            ABS(s.NetCr),
            CASE WHEN s.NetCr >= 0 THEN 'Cr' ELSE 'Dr' END,
            N'शेअर्स आरंभिक शिल्लक ऑटो-हील सिंक',
            1,
            GETDATE()
        FROM BranchMobSums s
        WHERE ABS(s.NetCr) >= 0.01
          AND NOT EXISTS (
              SELECT 1
              FROM dbo.BranchLedgerOpeningBalances blob
              WHERE blob.BranchID = s.BranchID
                AND blob.LedgerID = s.LedgerID
                AND blob.FinancialYearID = @InitialFyId
          );

        PRINT '  -> Re-synced BranchLedgerOpeningBalances for Share Capital Ledger(s) in FY #' + CAST(@InitialFyId AS NVARCHAR(20)) + '.';
    END
    ELSE IF (@HealedCount > 0 OR @RolledBackCount > 0) AND @IsObLocked = 1
    BEGIN
        PRINT '  [NOTE] Opening Balance Freeze Lock is ON; BranchLedgerOpeningBalances was preserved untouched.';
    END

    COMMIT TRANSACTION;

    DECLARE @ManualReviewCount INT = (SELECT COUNT(*) FROM dbo.ShareObRepairAuditLog WHERE RunBatchId = @RunBatchId AND Status = N'NEEDS_MANUAL_REVIEW');
    PRINT '  [SUCCESS] Share OB Auto-Heal v2 Complete | Rolled Back: ' + CAST(@RolledBackCount AS NVARCHAR(20))
        + ' | Healed Entries: ' + CAST(@HealedCount AS NVARCHAR(20))
        + ' | Net Inflation Removed: Rs. ' + CAST(@TotalMobReduction AS NVARCHAR(30))
        + ' | Manual Review Flagged: ' + CAST(@ManualReviewCount AS NVARCHAR(20));
    PRINT '  -> Full audit trail saved in [dbo].[ShareObRepairAuditLog] (Batch: ' + CAST(@RunBatchId AS NVARCHAR(50)) + ').';
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
    DECLARE @ErrMsg NVARCHAR(4000) = ERROR_MESSAGE();
    DECLARE @ErrLine INT = ERROR_LINE();
    PRINT '  [ERROR] Share OB Auto-Heal v2 failed at line ' + CAST(@ErrLine AS NVARCHAR(20)) + ': ' + @ErrMsg;
    THROW;
END CATCH;
GO
