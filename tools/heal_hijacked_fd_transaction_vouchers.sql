-- =========================================================================================
-- SmartBanking ERP (v2.6.72) - Idempotent Auto-Heal SQL for Hijacked FD Transaction VoucherIDs
-- Safe for all 15+ Sanstha databases (ANSI_NULLS / QUOTED_IDENTIFIER / Transaction-Safe).
--
-- Background:
--   Earlier runs of heal_migrated_fd_account_numbers.sql lacked `AND TransactionType = 'Opening'`
--   and overwrote `FdTransactions.VoucherID` on post-cutoff Closure / Premature_Close / Payout /
--   Renewal / Interest Payout / Accrual / MIS_Payout rows onto the legacy `JV-FD-OP-*` voucher.
--
-- Action:
--   Restores `FdTransactions.VoucherID` on non-Opening rows back to their exact 1-to-1 live
--   operational voucher (`FdMisPayouts`, `FdInterestAccruals`, or `-FD-CLOSE-` / `-FD-PRECLOSE-` /
--   `-FD-REN-` / `-FD-AUTOREN-` / `-FD-INT-` in `dbo.Vouchers`), without touching any Opening row,
--   GL balance, or VoucherDetail line.
-- =========================================================================================

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
SET XACT_ABORT ON;

BEGIN TRY
    BEGIN TRANSACTION;

    IF OBJECT_ID('dbo.FdTransactions', 'U') IS NOT NULL
       AND OBJECT_ID('dbo.FdAccounts', 'U') IS NOT NULL
       AND OBJECT_ID('dbo.Vouchers', 'U') IS NOT NULL
    BEGIN
        DECLARE @RelinkPlan TABLE (
            FdTransactionID INT NOT NULL PRIMARY KEY,
            NewVoucherID    INT NOT NULL
        );

        -- 1. Recover MIS_Payout transactions via dbo.FdMisPayouts
        IF OBJECT_ID('dbo.FdMisPayouts', 'U') IS NOT NULL
        BEGIN
            INSERT INTO @RelinkPlan (FdTransactionID, NewVoucherID)
            SELECT
                t.FdTransactionID,
                mp.VoucherID
            FROM dbo.FdTransactions t
            INNER JOIN dbo.Vouchers vWrong ON vWrong.VoucherID = t.VoucherID
            CROSS APPLY (
                SELECT TOP 1 p.VoucherID
                FROM dbo.FdMisPayouts p
                INNER JOIN dbo.Vouchers vLive ON vLive.VoucherID = p.VoucherID
                WHERE p.FdAccountID = t.FdAccountID
                  AND p.VoucherID IS NOT NULL
                  AND p.VoucherID > 0
                  AND vLive.VoucherNo NOT LIKE 'JV-FD-OP-%'
                  AND vLive.VoucherNo NOT LIKE 'REC-FD-OP-%'
                  AND CAST(p.PayoutDate AS DATE) = CAST(t.TransactionDate AS DATE)
                ORDER BY ABS(ISNULL(p.GrossInterest, 0) - ISNULL(t.Amount, 0)), p.PayoutID DESC
            ) mp
            WHERE t.TransactionType = 'MIS_Payout'
              AND (vWrong.VoucherNo LIKE 'JV-FD-OP-%' OR vWrong.VoucherNo LIKE 'REC-FD-OP-%' OR vWrong.VoucherType = 'Opening');
        END

        -- 2. Recover post-migration Accrual / Interest_Capitalized transactions via dbo.FdInterestAccruals
        IF OBJECT_ID('dbo.FdInterestAccruals', 'U') IS NOT NULL
        BEGIN
            INSERT INTO @RelinkPlan (FdTransactionID, NewVoucherID)
            SELECT
                t.FdTransactionID,
                ia.VoucherID
            FROM dbo.FdTransactions t
            INNER JOIN dbo.Vouchers vWrong ON vWrong.VoucherID = t.VoucherID
            CROSS APPLY (
                SELECT TOP 1 a2.VoucherID
                FROM dbo.FdInterestAccruals a2
                INNER JOIN dbo.Vouchers vLive ON vLive.VoucherID = a2.VoucherID
                WHERE a2.FdAccountID = t.FdAccountID
                  AND a2.IsPosted = 1
                  AND a2.VoucherID > 0
                  AND vLive.VoucherNo NOT LIKE 'JV-FD-OP-%'
                  AND vLive.VoucherNo NOT LIKE 'REC-FD-OP-%'
                  AND CAST(a2.AccrualDate AS DATE) = CAST(t.TransactionDate AS DATE)
                ORDER BY ABS(ISNULL(a2.InterestAmount, 0) - ISNULL(t.Amount, 0)), a2.VoucherID DESC
            ) ia
            WHERE t.TransactionType IN ('Accrual', 'Interest_Capitalized')
              AND NOT EXISTS (SELECT 1 FROM @RelinkPlan rp WHERE rp.FdTransactionID = t.FdTransactionID)
              AND (vWrong.VoucherNo LIKE 'JV-FD-OP-%' OR vWrong.VoucherNo LIKE 'REC-FD-OP-%' OR vWrong.VoucherType = 'Opening');
        END

        -- 3. Recover Closure / Premature_Close / Payout / Renewal / Interest Payout / Closure-Accrual via dbo.Vouchers
        INSERT INTO @RelinkPlan (FdTransactionID, NewVoucherID)
        SELECT
            t.FdTransactionID,
            vReal.VoucherID
        FROM dbo.FdTransactions t
        INNER JOIN dbo.FdAccounts a ON a.FdAccountID = t.FdAccountID
        INNER JOIN dbo.Vouchers vWrong ON vWrong.VoucherID = t.VoucherID
        CROSS APPLY (
            SELECT TOP 1 v2.VoucherID
            FROM dbo.Vouchers v2
            WHERE v2.VoucherNo NOT LIKE 'JV-FD-OP-%'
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
                 OR v2.VoucherNo LIKE '%-FD-INT-%'
              )
            ORDER BY ABS(DATEDIFF(DAY, v2.VoucherDate, t.TransactionDate)), v2.VoucherID DESC
        ) vReal
        WHERE ISNULL(t.TransactionType, '') <> 'Opening'
          AND NOT EXISTS (SELECT 1 FROM @RelinkPlan rp WHERE rp.FdTransactionID = t.FdTransactionID)
          AND (vWrong.VoucherNo LIKE 'JV-FD-OP-%' OR vWrong.VoucherNo LIKE 'REC-FD-OP-%' OR vWrong.VoucherType = 'Opening');

        DECLARE @relinkedCount INT = 0;
        IF EXISTS (SELECT 1 FROM @RelinkPlan)
        BEGIN
            UPDATE t
            SET t.VoucherID = rp.NewVoucherID
            FROM dbo.FdTransactions t
            INNER JOIN @RelinkPlan rp ON rp.FdTransactionID = t.FdTransactionID
            WHERE t.VoucherID <> rp.NewVoucherID;

            SET @relinkedCount = @@ROWCOUNT;
            PRINT CONCAT('[v2.6.72 Auto-Heal] Restored true operational VoucherID on ', @relinkedCount, ' hijacked FD transaction(s).');
        END
        ELSE
        BEGIN
            PRINT '[v2.6.72 Auto-Heal] Zero hijacked FD transaction VoucherIDs found (already clean).';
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
