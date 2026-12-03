/*
===============================================================================
  SMARTBANKING CBS - SHARE OPENING BALANCE & GL AUTO-HEALER (ALL SANSTHAS)
  -----------------------------------------------------------------------------
  Safely heals post-cutoff (e.g. post-31.03.2026) Share Capital leaks out of:
    1. dbo.ShareCertificates       (reverts post-cutoff certs wrongly marked OpeningBalance -> Active)
    2. dbo.ShareTransactions       (backfills/heals authoritative OpeningBalance txn)
    3. dbo.MemberOpeningBalances   (restores exact pre-cutoff Opening Balance, eliminates double counting)
    4. dbo.BranchLedgerOpeningBalances (re-syncs initial FY Share Capital GL Opening Balance)
  Guarantees:
    - ZERO mutation to live dbo.ShareAccounts.TotalShareCount / TotalShareAmount
    - Permanent audit & rollback log in dbo.ShareObRepairAuditLog
    - 100% Idempotent (safe to re-run multiple times across all 13 VPS databases)
    - Automatically skips BranchLedgerOpeningBalances overwrite if Opening Balance Freeze Lock is ON
===============================================================================
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;

PRINT '==============================================================================';
PRINT '  SmartBanking ERP - Share Opening Balance & GL Auto-Healer (All Sansthas)    ';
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
        Status                 NVARCHAR(50) NOT NULL, -- HEALED | NEEDS_MANUAL_REVIEW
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

    -- 4. Compute Account-Level Ground Truth into #ShareObWork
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
        BackCalcShares          INT NOT NULL,
        BackCalcAmount          DECIMAL(18,2) NOT NULL,
        ExpectedObShares        INT NOT NULL,
        ExpectedObAmount        DECIMAL(18,2) NOT NULL,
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
        BackCalcShares, BackCalcAmount,
        ExpectedObShares, ExpectedObAmount,
        NeedsManualReview, ActionSummary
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
        (ISNULL(sa.TotalShareCount, 0) - ISNULL(tx.PostCutoffNetShares, 0)) AS BackCalcShares,
        CAST(ISNULL(sa.TotalShareAmount, 0) - ISNULL(tx.PostCutoffNetAmount, 0) AS DECIMAL(18,2)) AS BackCalcAmount,
        0 AS ExpectedObShares,
        CAST(0 AS DECIMAL(18,2)) AS ExpectedObAmount,
        0 AS NeedsManualReview,
        NULL AS ActionSummary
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
                     THEN 1 ELSE 0 END) AS PostCertMarkedAsObCount
        FROM dbo.ShareCertificates sc
        WHERE sc.ShareAccountId = sa.ShareAccountId
          AND ISNULL(sc.Status, '') <> 'Cancelled'
    ) ct;

    -- Determine authoritative ExpectedObAmount & ExpectedObShares per account
    UPDATE w
    SET
        ExpectedObShares = CASE
            -- Case 1: Purely post-cutoff new member (opened after cutoff, no pre-cutoff OB txn/cert)
            WHEN w.OpeningDate > @CutoffDate AND w.OpTxnCount = 0 AND w.PreCutoffOpCertAmount = 0
                THEN 0
            -- Case 2: Authoritative OpeningBalance txn agrees with Live - PostCutoffNet
            WHEN w.OpTxnCount > 0 AND ABS(w.OpTxnAmount - w.BackCalcAmount) < 0.01
                THEN w.OpTxnShares
            -- Case 3: Post-cutoff transactions exist and Live - PostCutoffNet >= 0
            --   Covers BOTH: (a) DataImportController legacy accounts missing OpTxn
            --                (b) Accounts where OpTxn/MOB got inflated to LiveShareAmount
            WHEN w.BackCalcAmount >= 0
                THEN CASE WHEN w.BackCalcShares > 0 THEN w.BackCalcShares
                          WHEN w.BackCalcAmount > 0 AND @DefaultFaceVal > 0 THEN CAST(ROUND(w.BackCalcAmount / @DefaultFaceVal, 0) AS INT)
                          ELSE 0 END
            -- Case 4: BackCalcAmount < 0 (anomalous live total) -> preserve OpTxn / PreCutoffCert and flag manual review
            WHEN w.OpTxnCount > 0 THEN w.OpTxnShares
            WHEN w.PreCutoffOpCertAmount > 0 THEN w.PreCutoffOpCertShares
            ELSE 0
        END,
        ExpectedObAmount = CASE
            WHEN w.OpeningDate > @CutoffDate AND w.OpTxnCount = 0 AND w.PreCutoffOpCertAmount = 0
                THEN CAST(0 AS DECIMAL(18,2))
            WHEN w.OpTxnCount > 0 AND ABS(w.OpTxnAmount - w.BackCalcAmount) < 0.01
                THEN w.OpTxnAmount
            WHEN w.BackCalcAmount >= 0
                THEN w.BackCalcAmount
            WHEN w.OpTxnCount > 0 THEN w.OpTxnAmount
            WHEN w.PreCutoffOpCertAmount > 0 THEN w.PreCutoffOpCertAmount
            ELSE CAST(0 AS DECIMAL(18,2))
        END,
        NeedsManualReview = CASE
            WHEN w.BackCalcAmount < -0.01 THEN 1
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
             ELSE '' END,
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
      );

    -- Log any anomalous accounts (BackCalc < 0) without mutating them
    INSERT INTO dbo.ShareObRepairAuditLog (
        RunBatchId, CutoffDate, ShareAccountId, MemberId, CustomerId, MemberCode, LegacyMemberNo,
        ActionTaken, OldMobAmount, NewMobAmount, OldOpTxnAmount, NewOpTxnAmount,
        LiveShareAmount, PostCutoffShareTxnNet, PostCertsFixedCount, Status, Notes
    )
    SELECT
        @RunBatchId, @CutoffDate, w.ShareAccountId, w.MemberId, w.CustomerId, w.MemberCode, w.LegacyMemberNo,
        N'SKIPPED_NEGATIVE_BACKCALC', w.CurrentMobAmount, w.CurrentMobAmount, w.OpTxnAmount, w.OpTxnAmount,
        w.LiveShareAmount, w.PostCutoffNetAmount, 0, N'NEEDS_MANUAL_REVIEW',
        N'LiveShareAmount minus PostCutoffShareTxnNet is negative; skipped auto-repair for manual review.'
    FROM #ShareObWork w
    WHERE w.NeedsManualReview = 1;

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

    -- 5B.2: Heal single corrupted OpeningBalance ShareTransaction (when inflated by older Bulk/Update bug)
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
    -- 5C.1: Delete duplicate MemberOpeningBalances rows per member on Share Capital Ledgers (keep lowest ID)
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

    -- 5C.2: Delete erroneous MemberOpeningBalances for purely post-cutoff new members (ExpectedObAmount = 0)
    DELETE mo
    FROM dbo.MemberOpeningBalances mo
    INNER JOIN @ShareLedgers sl ON sl.LedgerID = mo.LedgerID
    INNER JOIN #ShareObWork w
        ON (mo.MemberID = w.MemberId OR (w.CustomerId IS NOT NULL AND mo.CustomerID = w.CustomerId))
    WHERE w.NeedsManualReview = 0
      AND w.ExpectedObAmount < 0.01
      AND w.CurrentMobAmount >= 0.01;

    -- 5C.3: Update existing primary MemberOpeningBalances row to exact ExpectedObAmount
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

    -- 5C.4: Insert missing MemberOpeningBalances row for legacy members who have ExpectedObAmount > 0 and no MOB row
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
        w.LiveShareAmount,
        w.PostCutoffNetAmount,
        w.PostCertMarkedAsObCount,
        N'HEALED',
        N'Restored exact pre-cutoff Opening Balance without altering live ShareAccounts.TotalShareAmount.'
    FROM #ShareObWork w
    WHERE w.NeedsManualReview = 0
      AND w.ActionSummary IS NOT NULL
      AND LEN(w.ActionSummary) > 0;

    SELECT
        @HealedCount = COUNT(*),
        @TotalMobReduction = ISNULL(SUM(OldMobAmount - NewMobAmount), 0)
    FROM dbo.ShareObRepairAuditLog
    WHERE RunBatchId = @RunBatchId AND Status = N'HEALED';

    -- 5E. Re-sync BranchLedgerOpeningBalances for Share Capital Ledgers (when healed > 0 and OB is not frozen)
    IF @HealedCount > 0 AND @IsObLocked = 0 AND OBJECT_ID(N'dbo.BranchLedgerOpeningBalances', N'U') IS NOT NULL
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
    ELSE IF @HealedCount > 0 AND @IsObLocked = 1
    BEGIN
        PRINT '  [NOTE] Opening Balance Freeze Lock is ON; BranchLedgerOpeningBalances was preserved untouched.';
    END

    COMMIT TRANSACTION;

    DECLARE @ManualReviewCount INT = (SELECT COUNT(*) FROM dbo.ShareObRepairAuditLog WHERE RunBatchId = @RunBatchId AND Status = N'NEEDS_MANUAL_REVIEW');
    PRINT '  [SUCCESS] Share OB Auto-Heal Complete | Healed Accounts: ' + CAST(@HealedCount AS NVARCHAR(20))
        + ' | Net Inflation Removed: Rs. ' + CAST(@TotalMobReduction AS NVARCHAR(30))
        + ' | Manual Review Flagged: ' + CAST(@ManualReviewCount AS NVARCHAR(20));
    PRINT '  -> Full audit trail saved in [dbo].[ShareObRepairAuditLog] (Batch: ' + CAST(@RunBatchId AS NVARCHAR(50)) + ').';
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
    DECLARE @ErrMsg NVARCHAR(4000) = ERROR_MESSAGE();
    DECLARE @ErrLine INT = ERROR_LINE();
    PRINT '  [ERROR] Share OB Auto-Heal failed at line ' + CAST(@ErrLine AS NVARCHAR(20)) + ': ' + @ErrMsg;
    THROW;
END CATCH;
GO
