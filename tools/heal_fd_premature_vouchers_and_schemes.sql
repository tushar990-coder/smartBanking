-- =========================================================================================
-- SmartBanking ERP (v2.6.71) - Idempotent Auto-Heal SQL for Premature FD Schemes & Vouchers
-- Safe for all 15+ Sanstha databases (ANSI_NULLS / QUOTED_IDENTIFIER / Transaction-Safe).
--
-- Actions performed:
--   1) Clears invalid FdSchemes.PrematurePenaltyLedgerID pointing to FdLiabilityLedgerID
--      or InterestPayableLedgerID (prevents premature reversal corrupting FD/Payable GL).
--   2) Auto-nets any historical -FD-PRECLOSE- voucher that has simultaneous gross Dr + Cr
--      lines on the EXACT same InterestExpenseLedgerID (preserving exact Dr == Cr balance).
--   3) Aligns Vouchers.TotalAmount = Sum(Dr) on balanced historical -FD-PRECLOSE- vouchers
--      where header TotalAmount was previously stored as NetPayout instead of Gross Dr Total.
-- =========================================================================================

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
SET XACT_ABORT ON;

BEGIN TRY
    BEGIN TRANSACTION;

    -- -------------------------------------------------------------------------------------
    -- 1. Heal Invalid FdSchemes.PrematurePenaltyLedgerID Mapping
    -- -------------------------------------------------------------------------------------
    IF OBJECT_ID('dbo.FdSchemes', 'U') IS NOT NULL
       AND COL_LENGTH('dbo.FdSchemes', 'PrematurePenaltyLedgerID') IS NOT NULL
    BEGIN
        DECLARE @healedSchemes INT = 0;
        UPDATE s
        SET s.PrematurePenaltyLedgerID = NULL
        FROM dbo.FdSchemes s
        WHERE s.PrematurePenaltyLedgerID IS NOT NULL
          AND (
                (s.FdLiabilityLedgerID IS NOT NULL AND s.PrematurePenaltyLedgerID = s.FdLiabilityLedgerID)
             OR (s.InterestPayableLedgerID IS NOT NULL AND s.PrematurePenaltyLedgerID = s.InterestPayableLedgerID)
          );
        SET @healedSchemes = @@ROWCOUNT;
        IF @healedSchemes > 0
            PRINT CONCAT('[v2.6.71 Auto-Heal] Cleared invalid FdSchemes.PrematurePenaltyLedgerID on ', @healedSchemes, ' scheme(s).');
    END

    -- -------------------------------------------------------------------------------------
    -- 2. Auto-Net Redundant Same-Ledger Dr + Cr Lines on Historical -FD-PRECLOSE- Vouchers
    --    (Strictly limited to FD InterestExpenseLedgerID on balanced vouchers)
    -- -------------------------------------------------------------------------------------
    IF OBJECT_ID('dbo.Vouchers', 'U') IS NOT NULL
       AND OBJECT_ID('dbo.VoucherDetails', 'U') IS NOT NULL
       AND OBJECT_ID('dbo.FdSchemes', 'U') IS NOT NULL
    BEGIN
        DECLARE @GrossPairs TABLE (
            VoucherID INT NOT NULL,
            LedgerID  INT NOT NULL,
            DrDetailID INT NOT NULL,
            CrDetailID INT NOT NULL,
            DrAmt DECIMAL(18,2) NOT NULL,
            CrAmt DECIMAL(18,2) NOT NULL
        );

        ;WITH ExpenseLedgers AS (
            SELECT DISTINCT InterestExpenseLedgerID AS LedgerID
            FROM dbo.FdSchemes
            WHERE InterestExpenseLedgerID IS NOT NULL AND InterestExpenseLedgerID > 0
        ),
        CandidateVouchers AS (
            SELECT v.VoucherID
            FROM dbo.Vouchers v
            INNER JOIN dbo.VoucherDetails vd ON vd.VoucherID = v.VoucherID
            WHERE v.VoucherNo LIKE '%-FD-PRECLOSE-%'
              AND ISNULL(v.Status, '') NOT IN ('Rejected', 'Cancelled')
            GROUP BY v.VoucherID
            HAVING ABS(
                SUM(CASE WHEN vd.DrCr = 'Dr' THEN vd.Amount ELSE 0 END) -
                SUM(CASE WHEN vd.DrCr = 'Cr' THEN vd.Amount ELSE 0 END)
            ) < 0.01
        ),
        SingleDrCrPerLedger AS (
            SELECT
                vd.VoucherID,
                vd.LedgerID,
                COUNT(CASE WHEN vd.DrCr = 'Dr' THEN 1 END) AS DrCnt,
                COUNT(CASE WHEN vd.DrCr = 'Cr' THEN 1 END) AS CrCnt,
                MAX(CASE WHEN vd.DrCr = 'Dr' THEN vd.VoucherDetailID END) AS DrDetailID,
                MAX(CASE WHEN vd.DrCr = 'Cr' THEN vd.VoucherDetailID END) AS CrDetailID,
                SUM(CASE WHEN vd.DrCr = 'Dr' THEN vd.Amount ELSE 0 END) AS DrAmt,
                SUM(CASE WHEN vd.DrCr = 'Cr' THEN vd.Amount ELSE 0 END) AS CrAmt
            FROM dbo.VoucherDetails vd
            INNER JOIN CandidateVouchers cv ON cv.VoucherID = vd.VoucherID
            INNER JOIN ExpenseLedgers el ON el.LedgerID = vd.LedgerID
            GROUP BY vd.VoucherID, vd.LedgerID
            HAVING COUNT(CASE WHEN vd.DrCr = 'Dr' THEN 1 END) = 1
               AND COUNT(CASE WHEN vd.DrCr = 'Cr' THEN 1 END) = 1
               AND SUM(CASE WHEN vd.DrCr = 'Dr' THEN vd.Amount ELSE 0 END) > 0
               AND SUM(CASE WHEN vd.DrCr = 'Cr' THEN vd.Amount ELSE 0 END) > 0
        )
        INSERT INTO @GrossPairs (VoucherID, LedgerID, DrDetailID, CrDetailID, DrAmt, CrAmt)
        SELECT VoucherID, LedgerID, DrDetailID, CrDetailID, DrAmt, CrAmt
        FROM SingleDrCrPerLedger;

        DECLARE @nettedCount INT = (SELECT COUNT(*) FROM @GrossPairs);
        IF @nettedCount > 0
        BEGIN
            -- Case A: Cr > Dr -> keep net Cr (Cr - Dr), delete Dr line
            UPDATE vd
            SET vd.Amount = ROUND(gp.CrAmt - gp.DrAmt, 2)
            FROM dbo.VoucherDetails vd
            INNER JOIN @GrossPairs gp ON gp.CrDetailID = vd.VoucherDetailID
            WHERE gp.CrAmt > gp.DrAmt;

            DELETE vd
            FROM dbo.VoucherDetails vd
            INNER JOIN @GrossPairs gp ON gp.DrDetailID = vd.VoucherDetailID
            WHERE gp.CrAmt > gp.DrAmt;

            -- Case B: Dr > Cr -> keep net Dr (Dr - Cr), delete Cr line
            UPDATE vd
            SET vd.Amount = ROUND(gp.DrAmt - gp.CrAmt, 2)
            FROM dbo.VoucherDetails vd
            INNER JOIN @GrossPairs gp ON gp.DrDetailID = vd.VoucherDetailID
            WHERE gp.DrAmt > gp.CrAmt;

            DELETE vd
            FROM dbo.VoucherDetails vd
            INNER JOIN @GrossPairs gp ON gp.CrDetailID = vd.VoucherDetailID
            WHERE gp.DrAmt > gp.CrAmt;

            -- Case C: Dr == Cr -> delete both exact offsetting lines
            DELETE vd
            FROM dbo.VoucherDetails vd
            INNER JOIN @GrossPairs gp ON (gp.DrDetailID = vd.VoucherDetailID OR gp.CrDetailID = vd.VoucherDetailID)
            WHERE gp.DrAmt = gp.CrAmt;

            PRINT CONCAT('[v2.6.71 Auto-Heal] Netted redundant same-ledger Dr+Cr lines on ', @nettedCount, ' premature FD voucher(s).');
        END

        -- ---------------------------------------------------------------------------------
        -- 3. Align Vouchers.TotalAmount = Sum(Dr) on Balanced -FD-PRECLOSE- Vouchers
        -- ---------------------------------------------------------------------------------
        DECLARE @alignedTotals INT = 0;
        ;WITH BalancedPrecloseTotals AS (
            SELECT
                v.VoucherID,
                ROUND(SUM(CASE WHEN vd.DrCr = 'Dr' THEN vd.Amount ELSE 0 END), 2) AS SumDr,
                ROUND(SUM(CASE WHEN vd.DrCr = 'Cr' THEN vd.Amount ELSE 0 END), 2) AS SumCr
            FROM dbo.Vouchers v
            INNER JOIN dbo.VoucherDetails vd ON vd.VoucherID = v.VoucherID
            WHERE v.VoucherNo LIKE '%-FD-PRECLOSE-%'
              AND ISNULL(v.Status, '') NOT IN ('Rejected', 'Cancelled')
            GROUP BY v.VoucherID
            HAVING ABS(
                SUM(CASE WHEN vd.DrCr = 'Dr' THEN vd.Amount ELSE 0 END) -
                SUM(CASE WHEN vd.DrCr = 'Cr' THEN vd.Amount ELSE 0 END)
            ) < 0.01
        )
        UPDATE v
        SET v.TotalAmount = bt.SumDr
        FROM dbo.Vouchers v
        INNER JOIN BalancedPrecloseTotals bt ON bt.VoucherID = v.VoucherID
        WHERE ABS(ISNULL(v.TotalAmount, 0) - bt.SumDr) > 0.005;

        SET @alignedTotals = @@ROWCOUNT;
        IF @alignedTotals > 0
            PRINT CONCAT('[v2.6.71 Auto-Heal] Aligned Vouchers.TotalAmount = Sum(Dr) on ', @alignedTotals, ' premature FD voucher(s).');
    END

    COMMIT TRANSACTION;
    PRINT '[v2.6.71 Auto-Heal] FD Premature Scheme & Voucher Auto-Heal completed cleanly.';
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0
        ROLLBACK TRANSACTION;

    DECLARE @ErrMsg NVARCHAR(4000) = ERROR_MESSAGE();
    DECLARE @ErrSev INT = ERROR_SEVERITY();
    DECLARE @ErrState INT = ERROR_STATE();
    RAISERROR(@ErrMsg, @ErrSev, @ErrState);
END CATCH;
