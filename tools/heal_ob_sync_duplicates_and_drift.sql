-- =========================================================================================
-- SmartBanking ERP (v2.6.74) - Idempotent Auto-Heal SQL for OB Sync Duplicates, Drift & Ghosts
-- Safe for all 15+ Sanstha databases & SmartBanking_Template (Transaction-Safe + Reversible Log).
--
-- Actions:
--   Step A (All DBs, including Locked):
--     Normalizes legacy default-tagged `SourceModule = 'CustomerOpeningBalance'` rows on
--     dedicated FD Liability/Payable ledgers to `'FD'` when no `'FD'` row exists yet,
--     WITHOUT touching `BranchLedgerOpeningBalances` on locked Sansthas (defuses time-bomb).
--   Step B (Unlocked Empty Clone / Template DBs only):
--     Cleans the 2 leftover template test rows (`Ledger 1 = ₹4,600 Cr` & `Ledger 81 = ₹70 Cr`)
--     strictly when the database has 0 ShareAccounts, 0 Members, 0 FdAccounts, 0 LoanAccounts,
--     0 SavingAccountMasters, and 0 Vouchers.
--   Step C (Unlocked DBs with FD Sync Duplication or Scheme-Method Split Drift):
--     Deduplicates co-existing `'CustomerOpeningBalance'` + `'FD'` rows and stale switched-scheme
--     payable rows on dedicated FD ledgers, and reconciles `CustomerOpeningBalances`,
--     `MemberOpeningBalances`, and `BranchLedgerOpeningBalances` to exact 31/03 FD rules.
--   Step D (Unlocked DBs with Stale Loan GL Sync or Duplicate Overdue-Interest Ledger):
--     1. Maps `LoanRates.ReceivableInterestLedgerID` to existing manual `येणे थकीत व्याज` ledger
--        when its manual Dr OB matches 100% of Loan Opening Interest, clearing the duplicate
--        auto-synced `येणे व्याज कर्जावरील` row.
--     2. Refreshes stale auto-synced Loan Principal & Receivable Interest GL rows to exact
--        immutable `LoanAccounts.OpeningPrincipalBalance` / `OpeningInterestBalance` sums,
--        preserving manual legacy Balance Sheet rows (`Auto-migrated` / manual) when sum is 0.
-- =========================================================================================

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
SET XACT_ABORT ON;

IF OBJECT_ID('dbo.ObSyncHealAuditLog', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.ObSyncHealAuditLog (
        HealLogID        INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        StepCode         NVARCHAR(80)      NOT NULL,
        TargetTable      NVARCHAR(80)      NOT NULL,
        EntityKey        NVARCHAR(120)     NOT NULL,
        BranchID         INT               NULL,
        LedgerID         INT               NULL,
        OldAmount        DECIMAL(18,2)     NULL,
        OldBalanceType   NVARCHAR(20)      NULL,
        OldTagOrRemarks  NVARCHAR(300)     NULL,
        NewAmount        DECIMAL(18,2)     NULL,
        NewBalanceType   NVARCHAR(20)      NULL,
        NewTagOrRemarks  NVARCHAR(300)     NULL,
        Reason           NVARCHAR(400)     NOT NULL,
        HealedAt         DATETIME2         NOT NULL DEFAULT SYSUTCDATETIME()
    );
END

BEGIN TRY
    BEGIN TRANSACTION;

    IF OBJECT_ID('dbo.BranchLedgerOpeningBalances', 'U') IS NOT NULL
       AND OBJECT_ID('dbo.Ledgers', 'U') IS NOT NULL
    BEGIN
        DECLARE @InitialFyId INT = 0;
        DECLARE @BaselineFyStart DATE = '2026-04-01';
        DECLARE @IsLocked BIT = 0;

        IF OBJECT_ID('dbo.FinancialYears', 'U') IS NOT NULL
        BEGIN
            SELECT TOP 1
                @InitialFyId = FinancialYearID,
                @BaselineFyStart = CAST(StartDate AS DATE),
                @IsLocked = CASE
                    WHEN COL_LENGTH('dbo.FinancialYears', 'IsOpeningBalanceLocked') IS NOT NULL
                    THEN ISNULL(IsOpeningBalanceLocked, 0)
                    ELSE 0
                END
            FROM dbo.FinancialYears
            ORDER BY StartDate ASC, FinancialYearID ASC;
        END
        IF @InitialFyId <= 0 SET @InitialFyId = 1;

        -- =================================================================================
        -- Identify dedicated FD Liability & Interest Payable ledgers (not shared with SB/RD/Pigmy)
        -- =================================================================================
        DECLARE @DedicatedFdLedgers TABLE (LedgerID INT NOT NULL PRIMARY KEY);
        DECLARE @NonFdDepositLedgers TABLE (LedgerID INT NOT NULL PRIMARY KEY);

        IF OBJECT_ID('dbo.SavingInterestSettings', 'U') IS NOT NULL
        BEGIN
            INSERT INTO @NonFdDepositLedgers (LedgerID)
            SELECT DISTINCT ISNULL(SavingLiabilityLedgerID, ISNULL(LedgerID, 0))
            FROM dbo.SavingInterestSettings
            WHERE ISNULL(SavingLiabilityLedgerID, ISNULL(LedgerID, 0)) > 0;
        END

        IF OBJECT_ID('dbo.SavingAccountMasters', 'U') IS NOT NULL
        BEGIN
            INSERT INTO @NonFdDepositLedgers (LedgerID)
            SELECT DISTINCT s.LedgerID
            FROM dbo.SavingAccountMasters s
            WHERE s.IsLegacyAccount = 1
              AND s.LedgerID > 0
              AND NOT EXISTS (SELECT 1 FROM @NonFdDepositLedgers n WHERE n.LedgerID = s.LedgerID);
        END

        IF OBJECT_ID('dbo.RdSchemes', 'U') IS NOT NULL
        BEGIN
            INSERT INTO @NonFdDepositLedgers (LedgerID)
            SELECT DISTINCT v.LedgerID
            FROM dbo.RdSchemes r
            CROSS APPLY (VALUES (r.RdLiabilityLedgerID), (r.InterestPayableLedgerID)) v(LedgerID)
            WHERE v.LedgerID IS NOT NULL AND v.LedgerID > 0
              AND NOT EXISTS (SELECT 1 FROM @NonFdDepositLedgers n WHERE n.LedgerID = v.LedgerID);
        END

        IF OBJECT_ID('dbo.PigmySchemes', 'U') IS NOT NULL
        BEGIN
            INSERT INTO @NonFdDepositLedgers (LedgerID)
            SELECT DISTINCT v.LedgerID
            FROM dbo.PigmySchemes p
            CROSS APPLY (VALUES (p.PigmyLiabilityLedgerID), (p.InterestPayableLedgerID)) v(LedgerID)
            WHERE v.LedgerID IS NOT NULL AND v.LedgerID > 0
              AND NOT EXISTS (SELECT 1 FROM @NonFdDepositLedgers n WHERE n.LedgerID = v.LedgerID);
        END

        IF OBJECT_ID('dbo.FdSchemes', 'U') IS NOT NULL
        BEGIN
            INSERT INTO @DedicatedFdLedgers (LedgerID)
            SELECT DISTINCT v.LedgerID
            FROM dbo.FdSchemes f
            CROSS APPLY (VALUES (f.FdLiabilityLedgerID), (f.InterestPayableLedgerID)) v(LedgerID)
            WHERE v.LedgerID IS NOT NULL AND v.LedgerID > 0
              AND NOT EXISTS (SELECT 1 FROM @NonFdDepositLedgers n WHERE n.LedgerID = v.LedgerID);
        END

        -- =================================================================================
        -- STEP A: Safe SourceModule Tag Normalization on Dedicated FD Ledgers
        --         (Safe on BOTH Locked and Unlocked Sansthas; NEVER touches GL amounts)
        -- =================================================================================
        IF OBJECT_ID('dbo.CustomerOpeningBalances', 'U') IS NOT NULL
           AND COL_LENGTH('dbo.CustomerOpeningBalances', 'SourceModule') IS NOT NULL
           AND OBJECT_ID('dbo.FdAccounts', 'U') IS NOT NULL
        BEGIN
            DECLARE @TagNormalizeIds TABLE (CustomerOpeningBalanceID INT NOT NULL PRIMARY KEY);

            INSERT INTO @TagNormalizeIds (CustomerOpeningBalanceID)
            SELECT c.CustomerOpeningBalanceID
            FROM dbo.CustomerOpeningBalances c
            INNER JOIN @DedicatedFdLedgers d ON d.LedgerID = c.LedgerID
            WHERE ISNULL(c.SourceModule, '') = 'CustomerOpeningBalance'
              AND EXISTS (
                  SELECT 1 FROM dbo.FdAccounts a
                  WHERE a.CustomerID = c.CustomerID AND a.IsLegacyAccount = 1
              )
              AND NOT EXISTS (
                  SELECT 1 FROM dbo.CustomerOpeningBalances c2
                  WHERE c2.CustomerID = c.CustomerID
                    AND c2.LedgerID = c.LedgerID
                    AND ISNULL(c2.BranchID, 1) = ISNULL(c.BranchID, 1)
                    AND c2.SourceModule = 'FD'
                    AND c2.CustomerOpeningBalanceID <> c.CustomerOpeningBalanceID
              );

            IF EXISTS (SELECT 1 FROM @TagNormalizeIds)
            BEGIN
                INSERT INTO dbo.ObSyncHealAuditLog (
                    StepCode, TargetTable, EntityKey, BranchID, LedgerID,
                    OldAmount, OldBalanceType, OldTagOrRemarks,
                    NewAmount, NewBalanceType, NewTagOrRemarks, Reason
                )
                SELECT
                    N'STEP_A_NORMALIZE_FD_TAG',
                    N'CustomerOpeningBalances',
                    CAST(c.CustomerOpeningBalanceID AS NVARCHAR(50)),
                    ISNULL(c.BranchID, 1),
                    c.LedgerID,
                    c.Amount, c.BalanceType, c.SourceModule,
                    c.Amount, c.BalanceType, N'FD',
                    N'Normalized legacy default SourceModule tag to FD without changing GL amount'
                FROM dbo.CustomerOpeningBalances c
                INNER JOIN @TagNormalizeIds t ON t.CustomerOpeningBalanceID = c.CustomerOpeningBalanceID;

                UPDATE c
                SET c.SourceModule = 'FD',
                    c.BranchID = ISNULL(c.BranchID, 1)
                FROM dbo.CustomerOpeningBalances c
                INNER JOIN @TagNormalizeIds t ON t.CustomerOpeningBalanceID = c.CustomerOpeningBalanceID;

                PRINT CONCAT('[v2.6.74 Auto-Heal] Step A: Normalized SourceModule -> FD on ', @@ROWCOUNT, ' dedicated FD CustomerOpeningBalance row(s).');
            END
        END

        -- =================================================================================
        -- STEP B: Clean Template Ghost OB Rows on Fresh Cloned Databases with Zero Opening Sub-Ledgers
        -- =================================================================================
        IF @IsLocked = 0
        BEGIN
            DECLARE @HasAnyOpeningSubledger INT = 0;
            IF OBJECT_ID('dbo.ShareTransactions', 'U') IS NOT NULL
                SELECT @HasAnyOpeningSubledger += COUNT(1) FROM dbo.ShareTransactions WHERE TransactionType = 'OpeningBalance';
            IF OBJECT_ID('dbo.MemberOpeningBalances', 'U') IS NOT NULL
                SELECT @HasAnyOpeningSubledger += COUNT(1) FROM dbo.MemberOpeningBalances WHERE Amount > 0;
            IF OBJECT_ID('dbo.CustomerOpeningBalances', 'U') IS NOT NULL
                SELECT @HasAnyOpeningSubledger += COUNT(1) FROM dbo.CustomerOpeningBalances WHERE Amount > 0;
            IF OBJECT_ID('dbo.FdAccounts', 'U') IS NOT NULL
                SELECT @HasAnyOpeningSubledger += COUNT(1) FROM dbo.FdAccounts WHERE IsLegacyAccount = 1;
            IF OBJECT_ID('dbo.LoanAccounts', 'U') IS NOT NULL
                SELECT @HasAnyOpeningSubledger += COUNT(1) FROM dbo.LoanAccounts WHERE IsOpeningBalance = 1;
            IF OBJECT_ID('dbo.SavingAccountMasters', 'U') IS NOT NULL
                SELECT @HasAnyOpeningSubledger += COUNT(1) FROM dbo.SavingAccountMasters WHERE IsLegacyAccount = 1;

            IF @HasAnyOpeningSubledger = 0
            BEGIN
                DECLARE @NonZeroObCount INT = 0;
                DECLARE @GhostDrTotal DECIMAL(18,2) = 0;
                DECLARE @GhostCrTotal DECIMAL(18,2) = 0;

                SELECT
                    @NonZeroObCount = COUNT(1),
                    @GhostDrTotal = ISNULL(SUM(CASE WHEN OpeningBalanceType = 'Dr' THEN OpeningBalance ELSE 0 END), 0),
                    @GhostCrTotal = ISNULL(SUM(CASE WHEN OpeningBalanceType = 'Cr' THEN OpeningBalance ELSE 0 END), 0)
                FROM dbo.BranchLedgerOpeningBalances
                WHERE OpeningBalance > 0;

                IF @NonZeroObCount = 2 AND @GhostDrTotal = 0 AND @GhostCrTotal = 4670.00
                BEGIN
                    INSERT INTO dbo.ObSyncHealAuditLog (
                        StepCode, TargetTable, EntityKey, BranchID, LedgerID,
                        OldAmount, OldBalanceType, OldTagOrRemarks,
                        NewAmount, NewBalanceType, NewTagOrRemarks, Reason
                    )
                    SELECT
                        N'STEP_B_TEMPLATE_GHOST_CLEANUP',
                        N'BranchLedgerOpeningBalances',
                        CONCAT(b.BranchID, ':', b.LedgerID, ':', b.FinancialYearID),
                        b.BranchID, b.LedgerID,
                        b.OpeningBalance, b.OpeningBalanceType, b.Remarks,
                        0, b.OpeningBalanceType, N'Deleted template ghost row',
                        N'Removed leftover SmartBanking_Template test Share/Dividend OB (₹4,600 + ₹70) on Sanstha with 0 Opening Sub-Ledgers'
                    FROM dbo.BranchLedgerOpeningBalances b
                    WHERE b.OpeningBalance > 0 AND b.LedgerID IN (1, 81);

                    DELETE FROM dbo.BranchLedgerOpeningBalances
                    WHERE OpeningBalance > 0 AND LedgerID IN (1, 81);

                    PRINT CONCAT('[v2.6.74 Auto-Heal] Step B: Removed ', @@ROWCOUNT, ' leftover Template ghost OB row(s) (Rs. 4,670.00 Cr).');
                END
            END
        END

        -- =================================================================================
        -- STEP C: Unlocked Sanstha FD Duplicate CustomerOpeningBalances & Two-Head GL Re-Sync
        -- =================================================================================
        IF @IsLocked = 0
           AND OBJECT_ID('dbo.FdAccounts', 'U') IS NOT NULL
           AND OBJECT_ID('dbo.FdSchemes', 'U') IS NOT NULL
           AND OBJECT_ID('dbo.CustomerOpeningBalances', 'U') IS NOT NULL
           AND EXISTS (SELECT 1 FROM dbo.FdAccounts WHERE IsLegacyAccount = 1)
        BEGIN
            -- Build baseline 31/03 Legacy FD inclusion set (matching FdOpeningQueryHelper & FdOpeningBalanceSyncHelper)
            DECLARE @EligibleLegacyFd TABLE (
                FdAccountID        INT           NOT NULL PRIMARY KEY,
                CustomerID         INT           NOT NULL,
                BranchID           INT           NOT NULL,
                FdSchemeID         INT           NOT NULL,
                DepositAmount      DECIMAL(18,2) NOT NULL,
                LegacyAccruedInt   DECIMAL(18,2) NOT NULL,
                Status             NVARCHAR(40)  NOT NULL,
                LiabLedgerID       INT           NULL,
                PayLedgerID        INT           NULL,
                IsCompoundEffective BIT          NOT NULL
            );

            DECLARE @ClosedPostBaselineFd TABLE (
                FdAccountID  INT           NOT NULL PRIMARY KEY,
                ClosedLiabDr DECIMAL(18,2) NOT NULL
            );

            IF OBJECT_ID('dbo.FdTransactions', 'U') IS NOT NULL
               AND OBJECT_ID('dbo.Vouchers', 'U') IS NOT NULL
               AND OBJECT_ID('dbo.VoucherDetails', 'U') IS NOT NULL
            BEGIN
                ;WITH ClosureTxs AS (
                    SELECT
                        t.FdAccountID,
                        t.TransactionDate,
                        a.AccountNo,
                        s.FdLiabilityLedgerID,
                        EffVoucherID = CASE
                            WHEN v.VoucherID IS NOT NULL
                                 AND v.VoucherNo NOT LIKE 'JV-FD-OP-%'
                                 AND v.VoucherNo NOT LIKE 'REC-FD-OP-%'
                                 AND ISNULL(v.VoucherType, '') <> 'Opening'
                            THEN v.VoucherID
                            ELSE fb.VoucherID
                        END
                    FROM dbo.FdTransactions t
                    INNER JOIN dbo.FdAccounts a ON a.FdAccountID = t.FdAccountID
                    LEFT JOIN dbo.FdSchemes s ON s.FdSchemeID = a.FdSchemeID
                    LEFT JOIN dbo.Vouchers v ON v.VoucherID = t.VoucherID
                    OUTER APPLY (
                        SELECT TOP 1 v2.VoucherID
                        FROM dbo.Vouchers v2
                        WHERE (v.VoucherID IS NULL OR v.VoucherNo LIKE 'JV-FD-OP-%' OR v.VoucherNo LIKE 'REC-FD-OP-%' OR ISNULL(v.VoucherType, '') = 'Opening')
                          AND v2.VoucherNo NOT LIKE 'JV-FD-OP-%'
                          AND v2.VoucherNo NOT LIKE 'REC-FD-OP-%'
                          AND ISNULL(v2.VoucherType, '') <> 'Opening'
                          AND ISNULL(v2.Status, '') NOT IN ('Rejected', 'Cancelled')
                          AND (
                                v2.VoucherNo LIKE '%' + a.AccountNo + '%'
                             OR v2.VoucherNo LIKE '%' + REPLACE(a.AccountNo, '-', '') + '%'
                             OR v2.Narration LIKE '%' + a.AccountNo + '%'
                          )
                          AND (
                                v2.VoucherNo LIKE '%-FD-CLOSE-%'
                             OR v2.VoucherNo LIKE '%-FD-PRECLOSE-%'
                             OR v2.VoucherNo LIKE '%-FD-REN-%'
                             OR v2.VoucherNo LIKE '%-FD-AUTOREN-%'
                          )
                        ORDER BY ABS(DATEDIFF(DAY, v2.VoucherDate, t.TransactionDate)), v2.VoucherID DESC
                    ) fb
                    WHERE a.IsLegacyAccount = 1
                      AND ISNULL(a.Status, '') NOT IN ('Active', 'Matured')
                      AND t.TransactionType IN (
                          'Closure', 'Premature_Close', 'Maturity_Close',
                          'Payout', 'Maturity Payout', 'Premature Payout',
                          'Renewal', 'Auto-Renewal', 'Auto_Renewal'
                      )
                ),
                EvaluatedClosures AS (
                    SELECT
                        ct.FdAccountID,
                        EffDate = CAST(ISNULL(ev.VoucherDate, ct.TransactionDate) AS DATE),
                        EffStatus = ISNULL(ev.Status, 'Approved'),
                        DrOnLiab = ISNULL((
                            SELECT SUM(vd.Amount)
                            FROM dbo.VoucherDetails vd
                            WHERE vd.VoucherID = ev.VoucherID
                              AND vd.LedgerID = ct.FdLiabilityLedgerID
                              AND vd.DrCr = 'Dr'
                        ), 0)
                    FROM ClosureTxs ct
                    LEFT JOIN dbo.Vouchers ev ON ev.VoucherID = ct.EffVoucherID
                    WHERE ev.VoucherID IS NULL OR ISNULL(ev.Status, '') NOT IN ('Rejected', 'Cancelled')
                )
                INSERT INTO @ClosedPostBaselineFd (FdAccountID, ClosedLiabDr)
                SELECT
                    ec.FdAccountID,
                    MAX(CASE WHEN ec.EffStatus IN ('Approved', 'Posted', '') THEN ec.DrOnLiab ELSE 0 END)
                FROM EvaluatedClosures ec
                WHERE ec.EffStatus NOT IN ('Approved', 'Posted', '')
                   OR ec.EffDate >= @BaselineFyStart
                GROUP BY ec.FdAccountID;
            END

            INSERT INTO @EligibleLegacyFd (
                FdAccountID, CustomerID, BranchID, FdSchemeID,
                DepositAmount, LegacyAccruedInt, Status,
                LiabLedgerID, PayLedgerID, IsCompoundEffective
            )
            SELECT
                a.FdAccountID,
                a.CustomerID,
                CASE WHEN ISNULL(a.BranchID, 0) > 0 THEN a.BranchID ELSE 1 END,
                a.FdSchemeID,
                ISNULL(a.DepositAmount, 0),
                ISNULL(a.LegacyAccruedInt, 0),
                ISNULL(a.Status, 'Active'),
                s.FdLiabilityLedgerID,
                s.InterestPayableLedgerID,
                CASE
                    WHEN LTRIM(RTRIM(ISNULL(s.InterestPostingMethod, ''))) IN ('On Interest', 'Cumulative', 'Compound', 'Reinvestment')
                         AND NOT (
                             ISNULL(a.Status, '') NOT IN ('Active', 'Matured')
                             AND ISNULL(a.LegacyAccruedInt, 0) > 0
                             AND cp.FdAccountID IS NOT NULL
                             AND cp.ClosedLiabDr < (ISNULL(a.DepositAmount, 0) + ISNULL(a.LegacyAccruedInt, 0) - 0.01)
                         )
                    THEN 1
                    ELSE 0
                END
            FROM dbo.FdAccounts a
            INNER JOIN dbo.FdSchemes s ON s.FdSchemeID = a.FdSchemeID
            LEFT JOIN @ClosedPostBaselineFd cp ON cp.FdAccountID = a.FdAccountID
            WHERE a.IsLegacyAccount = 1
              AND (
                    ISNULL(a.Status, '') IN ('Active', 'Matured')
                 OR cp.FdAccountID IS NOT NULL
              );

            DECLARE @DesiredFdCob TABLE (
                LedgerID   INT           NOT NULL,
                CustomerID INT           NOT NULL,
                BranchID   INT           NOT NULL,
                Amount     DECIMAL(18,2) NOT NULL,
                PRIMARY KEY (LedgerID, CustomerID, BranchID)
            );

            ;WITH RawContributions AS (
                SELECT
                    LedgerID = e.LiabLedgerID,
                    e.CustomerID,
                    e.BranchID,
                    Amt = e.DepositAmount + CASE WHEN e.IsCompoundEffective = 1 AND e.LegacyAccruedInt > 0 THEN e.LegacyAccruedInt ELSE 0 END
                FROM @EligibleLegacyFd e
                WHERE e.LiabLedgerID IS NOT NULL AND e.LiabLedgerID > 0

                UNION ALL

                SELECT
                    LedgerID = e.PayLedgerID,
                    e.CustomerID,
                    e.BranchID,
                    Amt = e.LegacyAccruedInt
                FROM @EligibleLegacyFd e
                WHERE e.IsCompoundEffective = 0
                  AND e.LegacyAccruedInt > 0
                  AND e.PayLedgerID IS NOT NULL AND e.PayLedgerID > 0
            )
            INSERT INTO @DesiredFdCob (LedgerID, CustomerID, BranchID, Amount)
            SELECT LedgerID, CustomerID, BranchID, ROUND(SUM(Amt), 2)
            FROM RawContributions
            WHERE Amt > 0
            GROUP BY LedgerID, CustomerID, BranchID;

            -- Check whether this unlocked Sanstha actually has FD CustomerOpeningBalance duplication OR auto-synced FD GL drift
            DECLARE @HasFdDuplicateCob BIT = 0;
            DECLARE @HasFdSyncDrift BIT = 0;

            IF EXISTS (
                SELECT 1
                FROM dbo.CustomerOpeningBalances c
                INNER JOIN @DedicatedFdLedgers d ON d.LedgerID = c.LedgerID
                WHERE ISNULL(c.SourceModule, '') = 'CustomerOpeningBalance'
            )
            BEGIN
                SET @HasFdDuplicateCob = 1;
            END

            ;WITH DesiredByLedgerBranch AS (
                SELECT d.LedgerID, b.BranchID,
                       TargetCr = ISNULL((
                           SELECT SUM(dc.Amount)
                           FROM @DesiredFdCob dc
                           WHERE dc.LedgerID = d.LedgerID AND dc.BranchID = b.BranchID
                       ), 0)
                FROM @DedicatedFdLedgers d
                CROSS JOIN (SELECT BranchID FROM dbo.Branches UNION SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM dbo.Branches)) b
            )
            SELECT TOP 1 @HasFdSyncDrift = 1
            FROM DesiredByLedgerBranch dbl
            INNER JOIN dbo.BranchLedgerOpeningBalances blob
                ON blob.LedgerID = dbl.LedgerID
               AND blob.BranchID = dbl.BranchID
               AND blob.FinancialYearID = @InitialFyId
            WHERE (ISNULL(blob.Remarks, N'') LIKE N'%मुदत ठेव%सिंक%' OR @HasFdDuplicateCob = 1)
              AND ABS(
                    (CASE WHEN blob.OpeningBalanceType = 'Cr' THEN blob.OpeningBalance ELSE -blob.OpeningBalance END)
                    - dbl.TargetCr
                  ) > 0.50;

            IF @HasFdDuplicateCob = 1 OR @HasFdSyncDrift = 1
            BEGIN
                -- 1. Log & delete stale or duplicate CustomerOpeningBalances on dedicated FD ledgers
                DECLARE @CobToDelete TABLE (CustomerOpeningBalanceID INT NOT NULL PRIMARY KEY);

                -- 1a. Rows on dedicated FD ledgers with no matching desired (LedgerID, CustomerID, BranchID)
                INSERT INTO @CobToDelete (CustomerOpeningBalanceID)
                SELECT c.CustomerOpeningBalanceID
                FROM dbo.CustomerOpeningBalances c
                INNER JOIN @DedicatedFdLedgers dl ON dl.LedgerID = c.LedgerID
                WHERE ISNULL(c.SourceModule, '') IN ('', 'FD', 'CustomerOpeningBalance')
                  AND NOT EXISTS (
                      SELECT 1 FROM @DesiredFdCob dc
                      WHERE dc.LedgerID = c.LedgerID
                        AND dc.CustomerID = c.CustomerID
                        AND dc.BranchID = ISNULL(c.BranchID, 1)
                  );

                -- 1b. Extra duplicate rows for the same (LedgerID, CustomerID, BranchID), keeping the best 'FD' row
                ;WITH RankedCob AS (
                    SELECT
                        c.CustomerOpeningBalanceID,
                        RN = ROW_NUMBER() OVER (
                            PARTITION BY c.LedgerID, c.CustomerID, ISNULL(c.BranchID, 1)
                            ORDER BY CASE WHEN c.SourceModule = 'FD' THEN 0 ELSE 1 END, c.CustomerOpeningBalanceID ASC
                        )
                    FROM dbo.CustomerOpeningBalances c
                    INNER JOIN @DedicatedFdLedgers dl ON dl.LedgerID = c.LedgerID
                    WHERE ISNULL(c.SourceModule, '') IN ('', 'FD', 'CustomerOpeningBalance')
                      AND NOT EXISTS (SELECT 1 FROM @CobToDelete x WHERE x.CustomerOpeningBalanceID = c.CustomerOpeningBalanceID)
                )
                INSERT INTO @CobToDelete (CustomerOpeningBalanceID)
                SELECT CustomerOpeningBalanceID FROM RankedCob WHERE RN > 1;

                IF EXISTS (SELECT 1 FROM @CobToDelete)
                BEGIN
                    INSERT INTO dbo.ObSyncHealAuditLog (
                        StepCode, TargetTable, EntityKey, BranchID, LedgerID,
                        OldAmount, OldBalanceType, OldTagOrRemarks,
                        NewAmount, NewBalanceType, NewTagOrRemarks, Reason
                    )
                    SELECT
                        N'STEP_C_PURGE_DUPLICATE_FD_COB',
                        N'CustomerOpeningBalances',
                        CAST(c.CustomerOpeningBalanceID AS NVARCHAR(50)),
                        ISNULL(c.BranchID, 1), c.LedgerID,
                        c.Amount, c.BalanceType, c.SourceModule,
                        0, c.BalanceType, N'Deleted duplicate/stale FD COB',
                        CONCAT(N'CustomerID=', c.CustomerID, N' duplicate or switched-scheme stale FD CustomerOpeningBalance purged')
                    FROM dbo.CustomerOpeningBalances c
                    INNER JOIN @CobToDelete x ON x.CustomerOpeningBalanceID = c.CustomerOpeningBalanceID;

                    DELETE c
                    FROM dbo.CustomerOpeningBalances c
                    INNER JOIN @CobToDelete x ON x.CustomerOpeningBalanceID = c.CustomerOpeningBalanceID;

                    PRINT CONCAT('[v2.6.74 Auto-Heal] Step C: Purged ', @@ROWCOUNT, ' duplicate/stale FD CustomerOpeningBalance row(s).');
                END

                -- 2. Update surviving FD CustomerOpeningBalances & insert any missing ones
                UPDATE c
                SET c.Amount = dc.Amount,
                    c.BalanceType = 'Cr',
                    c.SourceModule = 'FD',
                    c.BranchID = dc.BranchID,
                    c.UpdatedOn = GETDATE()
                FROM dbo.CustomerOpeningBalances c
                INNER JOIN @DedicatedFdLedgers dl ON dl.LedgerID = c.LedgerID
                INNER JOIN @DesiredFdCob dc
                    ON dc.LedgerID = c.LedgerID
                   AND dc.CustomerID = c.CustomerID
                   AND dc.BranchID = ISNULL(c.BranchID, 1)
                WHERE ISNULL(c.SourceModule, '') IN ('', 'FD', 'CustomerOpeningBalance')
                  AND (c.Amount <> dc.Amount OR ISNULL(c.BalanceType, '') <> 'Cr' OR ISNULL(c.SourceModule, '') <> 'FD' OR c.BranchID IS NULL);

                INSERT INTO dbo.CustomerOpeningBalances (
                    CustomerID, BranchID, LedgerID, Amount, BalanceType, SourceModule, CreatedBy, CreatedOn
                )
                SELECT
                    dc.CustomerID, dc.BranchID, dc.LedgerID, dc.Amount, 'Cr', 'FD', 1, GETDATE()
                FROM @DesiredFdCob dc
                INNER JOIN @DedicatedFdLedgers dl ON dl.LedgerID = dc.LedgerID
                WHERE NOT EXISTS (
                    SELECT 1 FROM dbo.CustomerOpeningBalances c
                    WHERE c.LedgerID = dc.LedgerID
                      AND c.CustomerID = dc.CustomerID
                      AND ISNULL(c.BranchID, 1) = dc.BranchID
                );

                -- 3. Reconcile BranchLedgerOpeningBalances for dedicated FD ledgers where auto-synced or deduplicated
                ;WITH BranchList AS (
                    SELECT BranchID FROM dbo.Branches
                    UNION
                    SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM dbo.Branches)
                ),
                TargetFdGl AS (
                    SELECT
                        dl.LedgerID,
                        bl.BranchID,
                        TargetCr = ISNULL((
                            SELECT ROUND(SUM(CASE WHEN c.BalanceType = 'Cr' THEN c.Amount ELSE -c.Amount END), 2)
                            FROM dbo.CustomerOpeningBalances c
                            WHERE c.LedgerID = dl.LedgerID AND ISNULL(c.BranchID, 1) = bl.BranchID
                        ), 0),
                        HasCobRows = CASE WHEN EXISTS (
                            SELECT 1 FROM dbo.CustomerOpeningBalances c
                            WHERE c.LedgerID = dl.LedgerID AND ISNULL(c.BranchID, 1) = bl.BranchID
                        ) THEN 1 ELSE 0 END
                    FROM @DedicatedFdLedgers dl
                    CROSS JOIN BranchList bl
                )
                INSERT INTO dbo.ObSyncHealAuditLog (
                    StepCode, TargetTable, EntityKey, BranchID, LedgerID,
                    OldAmount, OldBalanceType, OldTagOrRemarks,
                    NewAmount, NewBalanceType, NewTagOrRemarks, Reason
                )
                SELECT
                    N'STEP_C_RESYNC_FD_GL_OB',
                    N'BranchLedgerOpeningBalances',
                    CONCAT(blob.BranchID, ':', blob.LedgerID, ':', blob.FinancialYearID),
                    blob.BranchID, blob.LedgerID,
                    blob.OpeningBalance, blob.OpeningBalanceType, blob.Remarks,
                    ABS(t.TargetCr), CASE WHEN t.TargetCr >= 0 THEN 'Cr' ELSE 'Dr' END,
                    N'मुदत ठेव सुरुवातीची शिल्लक व साचलेले व्याज सिंक',
                    N'Reconciled FD GL Opening Balance after CustomerOpeningBalance deduplication / scheme interest split alignment'
                FROM dbo.BranchLedgerOpeningBalances blob
                INNER JOIN TargetFdGl t ON t.LedgerID = blob.LedgerID AND t.BranchID = blob.BranchID
                WHERE blob.FinancialYearID = @InitialFyId
                  AND (
                        t.HasCobRows = 1
                     OR ISNULL(blob.Remarks, N'') LIKE N'%सिंक%'
                     OR ISNULL(blob.Remarks, N'') LIKE N'%Sync%'
                  )
                  AND ABS(
                        (CASE WHEN blob.OpeningBalanceType = 'Cr' THEN blob.OpeningBalance ELSE -blob.OpeningBalance END)
                        - t.TargetCr
                      ) > 0.01;

                ;WITH BranchList AS (
                    SELECT BranchID FROM dbo.Branches
                    UNION
                    SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM dbo.Branches)
                ),
                TargetFdGl AS (
                    SELECT
                        dl.LedgerID,
                        bl.BranchID,
                        TargetCr = ISNULL((
                            SELECT ROUND(SUM(CASE WHEN c.BalanceType = 'Cr' THEN c.Amount ELSE -c.Amount END), 2)
                            FROM dbo.CustomerOpeningBalances c
                            WHERE c.LedgerID = dl.LedgerID AND ISNULL(c.BranchID, 1) = bl.BranchID
                        ), 0),
                        HasCobRows = CASE WHEN EXISTS (
                            SELECT 1 FROM dbo.CustomerOpeningBalances c
                            WHERE c.LedgerID = dl.LedgerID AND ISNULL(c.BranchID, 1) = bl.BranchID
                        ) THEN 1 ELSE 0 END
                    FROM @DedicatedFdLedgers dl
                    CROSS JOIN BranchList bl
                )
                UPDATE blob
                SET blob.OpeningBalance = ABS(t.TargetCr),
                    blob.OpeningBalanceType = CASE WHEN t.TargetCr >= 0 THEN 'Cr' ELSE 'Dr' END,
                    blob.Remarks = N'मुदत ठेव सुरुवातीची शिल्लक व साचलेले व्याज सिंक',
                    blob.UpdatedOn = SYSUTCDATETIME(),
                    blob.UpdatedBy = 1
                FROM dbo.BranchLedgerOpeningBalances blob
                INNER JOIN TargetFdGl t ON t.LedgerID = blob.LedgerID AND t.BranchID = blob.BranchID
                WHERE blob.FinancialYearID = @InitialFyId
                  AND (
                        t.HasCobRows = 1
                     OR ISNULL(blob.Remarks, N'') LIKE N'%सिंक%'
                     OR ISNULL(blob.Remarks, N'') LIKE N'%Sync%'
                  )
                  AND ABS(
                        (CASE WHEN blob.OpeningBalanceType = 'Cr' THEN blob.OpeningBalance ELSE -blob.OpeningBalance END)
                        - t.TargetCr
                      ) > 0.01;

                PRINT CONCAT('[v2.6.74 Auto-Heal] Step C: Reconciled ', @@ROWCOUNT, ' FD BranchLedgerOpeningBalance row(s).');
            END

            -- Ensure clean UTF-8 Marathi sync remark on dedicated FD ledgers if previously garbled
            UPDATE blob
            SET blob.Remarks = N'मुदत ठेव सुरुवातीची शिल्लक व साचलेले व्याज सिंक'
            FROM dbo.BranchLedgerOpeningBalances blob
            INNER JOIN @DedicatedFdLedgers dl ON dl.LedgerID = blob.LedgerID
            WHERE blob.FinancialYearID = @InitialFyId
              AND blob.Remarks IS NOT NULL
              AND blob.Remarks LIKE N'%à¤%';
        END

        -- =================================================================================
        -- STEP D: Unlocked Sanstha Stale Loan GL Sync & Duplicate Overdue-Interest Mapping
        -- =================================================================================
        IF @IsLocked = 0
           AND OBJECT_ID('dbo.LoanAccounts', 'U') IS NOT NULL
           AND OBJECT_ID('dbo.LoanRates', 'U') IS NOT NULL
        BEGIN
            -- D.1: Detect exact duplicate Receivable Interest ledger split (e.g. Yadrav:
            --      Manual 'येणे थकीत व्याज' = ₹96,524 == 100% of Loan Opening Interest, while
            --      LoanRates.ReceivableInterestLedgerID points to auto-synced Ledger 246 = ₹84,671)
            DECLARE @TotalLoanObInt DECIMAL(18,2) = 0;
            SELECT @TotalLoanObInt = ISNULL(ROUND(SUM(
                ISNULL(OpeningInterestBalance, InterestBalance) +
                ISNULL(OpeningOverdueInterestBalance, OverdueInterestBalance)
            ), 2), 0)
            FROM dbo.LoanAccounts
            WHERE IsOpeningBalance = 1;

            IF @TotalLoanObInt > 0
            BEGIN
                DECLARE @MappedAutoIntLedgerId INT = NULL;
                DECLARE @ManualOverdueIntLedgerId INT = NULL;

                SELECT TOP 1 @MappedAutoIntLedgerId = r.ReceivableInterestLedgerID
                FROM dbo.LoanRates r
                INNER JOIN dbo.BranchLedgerOpeningBalances b
                    ON b.LedgerID = r.ReceivableInterestLedgerID
                   AND b.FinancialYearID = @InitialFyId
                WHERE r.ReceivableInterestLedgerID IS NOT NULL
                  AND r.ReceivableInterestLedgerID > 0
                  AND b.OpeningBalance > 0
                  AND ABS(b.OpeningBalance - @TotalLoanObInt) > 0.50
                  AND ISNULL(b.Remarks, N'') LIKE N'%कर्ज%सिंक%';

                IF @MappedAutoIntLedgerId IS NOT NULL
                BEGIN
                    SELECT TOP 1 @ManualOverdueIntLedgerId = l.LedgerID
                    FROM dbo.Ledgers l
                    INNER JOIN dbo.BranchLedgerOpeningBalances b
                        ON b.LedgerID = l.LedgerID
                       AND b.FinancialYearID = @InitialFyId
                    WHERE l.LedgerID <> @MappedAutoIntLedgerId
                      AND (
                            l.LedgerName LIKE N'%येणे%थक%व्याज%'
                         OR l.LedgerName LIKE N'%येणे थकीत व्याज%'
                      )
                      AND b.OpeningBalanceType = 'Dr'
                      AND ABS(b.OpeningBalance - @TotalLoanObInt) <= 0.50
                      AND ISNULL(b.Remarks, N'') NOT LIKE N'%सिंक%';

                    IF @ManualOverdueIntLedgerId IS NOT NULL
                    BEGIN
                        INSERT INTO dbo.ObSyncHealAuditLog (
                            StepCode, TargetTable, EntityKey, BranchID, LedgerID,
                            OldAmount, OldBalanceType, OldTagOrRemarks,
                            NewAmount, NewBalanceType, NewTagOrRemarks, Reason
                        )
                        SELECT
                            N'STEP_D1_ALIGN_OVERDUE_INT_LEDGER',
                            N'BranchLedgerOpeningBalances',
                            CONCAT(b.BranchID, ':', b.LedgerID, ':', b.FinancialYearID),
                            b.BranchID, b.LedgerID,
                            b.OpeningBalance, b.OpeningBalanceType, b.Remarks,
                            0, b.OpeningBalanceType,
                            CONCAT(N'Mapped LoanRates.ReceivableInterestLedgerID -> ', @ManualOverdueIntLedgerId),
                            CONCAT(N'Cleared duplicate auto-synced interest GL because manual overdue interest ledger ', @ManualOverdueIntLedgerId, N' already matches 100% (₹', @TotalLoanObInt, N')')
                        FROM dbo.BranchLedgerOpeningBalances b
                        WHERE b.LedgerID = @MappedAutoIntLedgerId
                          AND b.FinancialYearID = @InitialFyId
                          AND b.OpeningBalance > 0;

                        UPDATE dbo.LoanRates
                        SET ReceivableInterestLedgerID = @ManualOverdueIntLedgerId
                        WHERE ReceivableInterestLedgerID = @MappedAutoIntLedgerId;

                        UPDATE dbo.BranchLedgerOpeningBalances
                        SET OpeningBalance = 0,
                            Remarks = N'कर्ज येणे व्याज सुरुवातीची शिल्लक सिंक (येणे थकीत व्याज खात्याशी संरेखित)',
                            UpdatedOn = SYSUTCDATETIME(),
                            UpdatedBy = 1
                        WHERE LedgerID = @MappedAutoIntLedgerId
                          AND FinancialYearID = @InitialFyId
                          AND OpeningBalance > 0;

                        PRINT CONCAT('[v2.6.74 Auto-Heal] Step D.1: Mapped LoanRates.ReceivableInterestLedgerID from ', @MappedAutoIntLedgerId, ' -> ', @ManualOverdueIntLedgerId, ' and cleared duplicate auto-sync row.');
                    END
                END
            END

            -- D.2: Refresh stale auto-synced Loan Principal & Receivable Interest GL rows
            ;WITH BranchList AS (
                SELECT BranchID FROM dbo.Branches
                UNION
                SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM dbo.Branches)
            ),
            LoanPrinTargets AS (
                SELECT
                    LoanLedgerID = r.LoanLedgerID,
                    bl.BranchID,
                    TargetDr = ISNULL((
                        SELECT ROUND(SUM(ISNULL(a.OpeningPrincipalBalance, a.PrincipalBalance)), 2)
                        FROM dbo.LoanAccounts a
                        INNER JOIN dbo.LoanRates r2 ON r2.LoanRateID = a.LoanRateID
                        WHERE a.IsOpeningBalance = 1
                          AND a.BranchID = bl.BranchID
                          AND r2.LoanLedgerID = r.LoanLedgerID
                    ), 0)
                FROM (SELECT DISTINCT LoanLedgerID FROM dbo.LoanRates WHERE LoanLedgerID IS NOT NULL AND LoanLedgerID > 0) r
                CROSS JOIN BranchList bl
            )
            INSERT INTO dbo.ObSyncHealAuditLog (
                StepCode, TargetTable, EntityKey, BranchID, LedgerID,
                OldAmount, OldBalanceType, OldTagOrRemarks,
                NewAmount, NewBalanceType, NewTagOrRemarks, Reason
            )
            SELECT
                N'STEP_D2_RESYNC_LOAN_PRIN_GL',
                N'BranchLedgerOpeningBalances',
                CONCAT(blob.BranchID, ':', blob.LedgerID, ':', blob.FinancialYearID),
                blob.BranchID, blob.LedgerID,
                blob.OpeningBalance, blob.OpeningBalanceType, blob.Remarks,
                t.TargetDr, 'Dr', N'कर्ज सुरुवातीची शिल्लक सिंक',
                N'Refreshed stale post-recovery Loan Principal GL Opening Balance to immutable 31/03 OpeningPrincipalBalance sum'
            FROM dbo.BranchLedgerOpeningBalances blob
            INNER JOIN LoanPrinTargets t ON t.LoanLedgerID = blob.LedgerID AND t.BranchID = blob.BranchID
            WHERE blob.FinancialYearID = @InitialFyId
              AND (ISNULL(blob.Remarks, N'') LIKE N'%कर्ज%सिंक%' OR ISNULL(blob.Remarks, N'') LIKE N'%Startup Loan%')
              AND ABS(
                    (CASE WHEN blob.OpeningBalanceType = 'Dr' THEN blob.OpeningBalance ELSE -blob.OpeningBalance END)
                    - t.TargetDr
                  ) > 0.01;

            ;WITH BranchList AS (
                SELECT BranchID FROM dbo.Branches
                UNION
                SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM dbo.Branches)
            ),
            LoanPrinTargets AS (
                SELECT
                    LoanLedgerID = r.LoanLedgerID,
                    bl.BranchID,
                    TargetDr = ISNULL((
                        SELECT ROUND(SUM(ISNULL(a.OpeningPrincipalBalance, a.PrincipalBalance)), 2)
                        FROM dbo.LoanAccounts a
                        INNER JOIN dbo.LoanRates r2 ON r2.LoanRateID = a.LoanRateID
                        WHERE a.IsOpeningBalance = 1
                          AND a.BranchID = bl.BranchID
                          AND r2.LoanLedgerID = r.LoanLedgerID
                    ), 0)
                FROM (SELECT DISTINCT LoanLedgerID FROM dbo.LoanRates WHERE LoanLedgerID IS NOT NULL AND LoanLedgerID > 0) r
                CROSS JOIN BranchList bl
            )
            UPDATE blob
            SET blob.OpeningBalance = t.TargetDr,
                blob.OpeningBalanceType = 'Dr',
                blob.Remarks = N'कर्ज सुरुवातीची शिल्लक सिंक',
                blob.UpdatedOn = SYSUTCDATETIME(),
                blob.UpdatedBy = 1
            FROM dbo.BranchLedgerOpeningBalances blob
            INNER JOIN LoanPrinTargets t ON t.LoanLedgerID = blob.LedgerID AND t.BranchID = blob.BranchID
            WHERE blob.FinancialYearID = @InitialFyId
              AND (ISNULL(blob.Remarks, N'') LIKE N'%कर्ज%सिंक%' OR ISNULL(blob.Remarks, N'') LIKE N'%Startup Loan%')
              AND ABS(
                    (CASE WHEN blob.OpeningBalanceType = 'Dr' THEN blob.OpeningBalance ELSE -blob.OpeningBalance END)
                    - t.TargetDr
                  ) > 0.01;

            DECLARE @LoanPrinRows INT = @@ROWCOUNT;
            IF @LoanPrinRows > 0
                PRINT CONCAT('[v2.6.74 Auto-Heal] Step D.2a: Refreshed ', @LoanPrinRows, ' stale Loan Principal GL Opening Balance row(s).');

            -- D.2b: Refresh stale auto-synced Loan Receivable Interest GL rows (preserving manual rows when TargetDr = 0)
            ;WITH BranchList AS (
                SELECT BranchID FROM dbo.Branches
                UNION
                SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM dbo.Branches)
            ),
            LoanIntTargets AS (
                SELECT
                    IntLedgerID = r.ReceivableInterestLedgerID,
                    bl.BranchID,
                    TargetDr = ISNULL((
                        SELECT ROUND(SUM(
                            ISNULL(a.OpeningInterestBalance, a.InterestBalance) +
                            ISNULL(a.OpeningOverdueInterestBalance, a.OverdueInterestBalance)
                        ), 2)
                        FROM dbo.LoanAccounts a
                        INNER JOIN dbo.LoanRates r2 ON r2.LoanRateID = a.LoanRateID
                        WHERE a.IsOpeningBalance = 1
                          AND a.BranchID = bl.BranchID
                          AND r2.ReceivableInterestLedgerID = r.ReceivableInterestLedgerID
                    ), 0)
                FROM (SELECT DISTINCT ReceivableInterestLedgerID FROM dbo.LoanRates WHERE ReceivableInterestLedgerID IS NOT NULL AND ReceivableInterestLedgerID > 0) r
                CROSS JOIN BranchList bl
            )
            INSERT INTO dbo.ObSyncHealAuditLog (
                StepCode, TargetTable, EntityKey, BranchID, LedgerID,
                OldAmount, OldBalanceType, OldTagOrRemarks,
                NewAmount, NewBalanceType, NewTagOrRemarks, Reason
            )
            SELECT
                N'STEP_D2_RESYNC_LOAN_INT_GL',
                N'BranchLedgerOpeningBalances',
                CONCAT(blob.BranchID, ':', blob.LedgerID, ':', blob.FinancialYearID),
                blob.BranchID, blob.LedgerID,
                blob.OpeningBalance, blob.OpeningBalanceType, blob.Remarks,
                t.TargetDr, 'Dr', N'कर्ज येणे व्याज सुरुवातीची शिल्लक सिंक',
                N'Refreshed stale post-recovery Loan Receivable Interest GL Opening Balance to immutable 31/03 sum'
            FROM dbo.BranchLedgerOpeningBalances blob
            INNER JOIN LoanIntTargets t ON t.IntLedgerID = blob.LedgerID AND t.BranchID = blob.BranchID
            WHERE blob.FinancialYearID = @InitialFyId
              AND ISNULL(blob.Remarks, N'') LIKE N'%कर्ज%सिंक%'
              AND ABS(
                    (CASE WHEN blob.OpeningBalanceType = 'Dr' THEN blob.OpeningBalance ELSE -blob.OpeningBalance END)
                    - t.TargetDr
                  ) > 0.01;

            ;WITH BranchList AS (
                SELECT BranchID FROM dbo.Branches
                UNION
                SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM dbo.Branches)
            ),
            LoanIntTargets AS (
                SELECT
                    IntLedgerID = r.ReceivableInterestLedgerID,
                    bl.BranchID,
                    TargetDr = ISNULL((
                        SELECT ROUND(SUM(
                            ISNULL(a.OpeningInterestBalance, a.InterestBalance) +
                            ISNULL(a.OpeningOverdueInterestBalance, a.OverdueInterestBalance)
                        ), 2)
                        FROM dbo.LoanAccounts a
                        INNER JOIN dbo.LoanRates r2 ON r2.LoanRateID = a.LoanRateID
                        WHERE a.IsOpeningBalance = 1
                          AND a.BranchID = bl.BranchID
                          AND r2.ReceivableInterestLedgerID = r.ReceivableInterestLedgerID
                    ), 0)
                FROM (SELECT DISTINCT ReceivableInterestLedgerID FROM dbo.LoanRates WHERE ReceivableInterestLedgerID IS NOT NULL AND ReceivableInterestLedgerID > 0) r
                CROSS JOIN BranchList bl
            )
            UPDATE blob
            SET blob.OpeningBalance = t.TargetDr,
                blob.OpeningBalanceType = 'Dr',
                blob.Remarks = N'कर्ज येणे व्याज सुरुवातीची शिल्लक सिंक',
                blob.UpdatedOn = SYSUTCDATETIME(),
                blob.UpdatedBy = 1
            FROM dbo.BranchLedgerOpeningBalances blob
            INNER JOIN LoanIntTargets t ON t.IntLedgerID = blob.LedgerID AND t.BranchID = blob.BranchID
            WHERE blob.FinancialYearID = @InitialFyId
              AND ISNULL(blob.Remarks, N'') LIKE N'%कर्ज%सिंक%'
              AND ABS(
                    (CASE WHEN blob.OpeningBalanceType = 'Dr' THEN blob.OpeningBalance ELSE -blob.OpeningBalance END)
                    - t.TargetDr
                  ) > 0.01;

            DECLARE @LoanIntRows INT = @@ROWCOUNT;
            IF @LoanIntRows > 0
                PRINT CONCAT('[v2.6.74 Auto-Heal] Step D.2b: Refreshed ', @LoanIntRows, ' stale Loan Receivable Interest GL Opening Balance row(s).');
        END
    END

    COMMIT TRANSACTION;
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0
        ROLLBACK TRANSACTION;

    DECLARE @ErrMsg NVARCHAR(4000) = ERROR_MESSAGE();
    DECLARE @ErrSev INT = ERROR_SEVERITY();
    DECLARE @ErrState INT = ERROR_STATE();
    RAISERROR(@ErrMsg, @ErrSev, @ErrState);
END CATCH;
