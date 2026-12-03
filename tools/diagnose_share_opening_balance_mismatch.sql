/*
===============================================================================
  SmartBanking ERP - READ-ONLY Share Opening Balance Mismatch Diagnostic Script
  100% READ-ONLY (SELECT ONLY - ZERO WRITES / ZERO DATA MODIFICATIONS)
  Usage:
    Run in SSMS on VPS SQL Server (works dynamically across ALL SmartBanking_*
    databases automatically using each DB's initial FinancialYears.StartDate - 1
    cutoff date, e.g. 2026-03-31).
===============================================================================
*/
SET NOCOUNT ON;

IF OBJECT_ID('tempdb..#AllSansthaShareObSummary') IS NOT NULL DROP TABLE #AllSansthaShareObSummary;
CREATE TABLE #AllSansthaShareObSummary (
    DatabaseName              NVARCHAR(128),
    InitialCutoffDate         DATE,
    TotalShareAccounts        INT,
    AffectedMembersCount      INT,
    TotalMobInflatedDiff      DECIMAL(18,2),
    MissingOpTxnWithPostCount INT,
    PostCertMarkedAsObCount   INT,
    BranchGlObAmount          DECIMAL(18,2),
    MemberMobSumAmount        DECIMAL(18,2),
    ExpectedTrueObSumAmount   DECIMAL(18,2)
);

IF OBJECT_ID('tempdb..#AllSansthaAffectedAccounts') IS NOT NULL DROP TABLE #AllSansthaAffectedAccounts;
CREATE TABLE #AllSansthaAffectedAccounts (
    DatabaseName              NVARCHAR(128),
    InitialCutoffDate         DATE,
    LegacyMemberNo            NVARCHAR(100),
    MemberCode                NVARCHAR(100),
    MemberName                NVARCHAR(300),
    ShareAccountId            INT,
    OpeningDate               DATE,
    LiveShareAmount           DECIMAL(18,2),
    MemberOpeningBalance_DB   DECIMAL(18,2),
    OpTxnCount                INT,
    OpTxnAmount               DECIMAL(18,2),
    PostCutoffShareTxnNet     DECIMAL(18,2),
    PostCutoffVoucherCrNet    DECIMAL(18,2),
    ExpectedTrueOpeningBal    DECIMAL(18,2),
    MobInflationDiff          DECIMAL(18,2),
    DiagnosticFlag            NVARCHAR(200)
);

DECLARE @dbName NVARCHAR(128);
DECLARE @sql NVARCHAR(MAX);

DECLARE db_cursor CURSOR LOCAL FAST_FORWARD FOR
SELECT name
FROM sys.databases
WHERE name LIKE 'SmartBanking[_]%'
  AND state_desc = 'ONLINE'
  AND name NOT IN ('SmartBanking_Template')
ORDER BY name;

OPEN db_cursor;
FETCH NEXT FROM db_cursor INTO @dbName;

WHILE @@FETCH_STATUS = 0
BEGIN
    SET @sql = N'
    USE ' + QUOTENAME(@dbName) + N';

    IF OBJECT_ID(''dbo.ShareAccounts'', ''U'') IS NOT NULL
       AND OBJECT_ID(''dbo.MemberOpeningBalances'', ''U'') IS NOT NULL
       AND OBJECT_ID(''dbo.FinancialYears'', ''U'') IS NOT NULL
    BEGIN
        DECLARE @cutoff DATE = ISNULL(
            (SELECT TOP 1 DATEADD(DAY, -1, CAST(StartDate AS DATE))
             FROM dbo.FinancialYears
             ORDER BY StartDate ASC, FinancialYearID ASC),
            ''2026-03-31''
        );
        DECLARE @initialFyId INT = ISNULL(
            (SELECT TOP 1 FinancialYearID
             FROM dbo.FinancialYears
             ORDER BY StartDate ASC, FinancialYearID ASC),
            1
        );

        ;WITH ShareLedgers AS (
            SELECT DISTINCT ShareCapitalLedgerID AS LedgerID
            FROM dbo.ShareSchemes
            WHERE ShareCapitalLedgerID IS NOT NULL AND ShareCapitalLedgerID > 0
            UNION
            SELECT LedgerID
            FROM dbo.Ledgers
            WHERE AccountType IN (''Share Capital'', N''भाग भांडवल'', N''वसुल भाग भांडवल'')
               OR LedgerName LIKE N''%भाग भांडवल%''
               OR LedgerName LIKE N''%सभासद भाग%''
        ),
        AcctDiag AS (
            SELECT
                sa.ShareAccountId,
                sa.MemberId,
                sa.CustomerID,
                m.MemberCode,
                m.LegacyMemberNo,
                LTRIM(RTRIM(CONCAT(ISNULL(c.FirstName, N''''), N'' '', ISNULL(c.MiddleName, N''''), N'' '', ISNULL(c.LastName, N'''')))) AS MemberName,
                CAST(sa.OpeningDate AS DATE) AS OpeningDate,
                CAST(ISNULL(sa.TotalShareAmount, 0) AS DECIMAL(18,2)) AS LiveShareAmount,
                CAST(ISNULL(mob.MobAmount, 0) AS DECIMAL(18,2)) AS MemberOpeningBalance_DB,
                ISNULL(tx.OpTxnCount, 0) AS OpTxnCount,
                CAST(ISNULL(tx.OpTxnAmount, 0) AS DECIMAL(18,2)) AS OpTxnAmount,
                CAST(ISNULL(tx.PostCutoffNet, 0) AS DECIMAL(18,2)) AS PostCutoffShareTxnNet,
                CAST(ISNULL(vd.PostCutoffVoucherNet, 0) AS DECIMAL(18,2)) AS PostCutoffVoucherCrNet,
                ISNULL(ct.PostCertMarkedAsOb, 0) AS PostCertMarkedAsOb,
                CASE
                    WHEN ISNULL(tx.OpTxnCount, 0) > 0 AND ABS(ISNULL(tx.OpTxnAmount, 0) - (ISNULL(sa.TotalShareAmount, 0) - ISNULL(tx.PostCutoffNet, 0))) < 0.01
                        THEN CAST(ISNULL(tx.OpTxnAmount, 0) AS DECIMAL(18,2))
                    WHEN CAST(sa.OpeningDate AS DATE) <= @cutoff
                        THEN CAST(CASE WHEN ISNULL(sa.TotalShareAmount, 0) - ISNULL(tx.PostCutoffNet, 0) < 0 THEN 0 ELSE ISNULL(sa.TotalShareAmount, 0) - ISNULL(tx.PostCutoffNet, 0) END AS DECIMAL(18,2))
                    ELSE CAST(0 AS DECIMAL(18,2))
                END AS ExpectedTrueOpeningBal
            FROM dbo.ShareAccounts sa
            INNER JOIN dbo.Members m ON m.MemberID = sa.MemberId
            LEFT JOIN dbo.Customers c ON c.CustomerID = COALESCE(NULLIF(sa.CustomerID, 0), m.CustomerID)
            OUTER APPLY (
                SELECT SUM(CASE WHEN mo.BalanceType = ''Cr'' THEN mo.Amount ELSE -mo.Amount END) AS MobAmount
                FROM dbo.MemberOpeningBalances mo
                INNER JOIN ShareLedgers sl ON sl.LedgerID = mo.LedgerID
                WHERE mo.MemberID = sa.MemberId
                   OR (m.CustomerID IS NOT NULL AND mo.CustomerID = m.CustomerID)
            ) mob
            OUTER APPLY (
                SELECT
                    SUM(CASE WHEN t.TransactionType = ''OpeningBalance'' THEN 1 ELSE 0 END) AS OpTxnCount,
                    SUM(CASE WHEN t.TransactionType = ''OpeningBalance'' THEN t.Amount ELSE 0 END) AS OpTxnAmount,
                    SUM(CASE WHEN t.TransactionType <> ''OpeningBalance'' AND CAST(t.TransactionDate AS DATE) > @cutoff
                             THEN CASE WHEN t.TransactionType IN (''Withdrawal'',''Refund'',''Transfer-Out'',''Surrender'') THEN -t.Amount ELSE t.Amount END
                             ELSE 0 END) AS PostCutoffNet
                FROM dbo.ShareTransactions t
                WHERE t.ShareAccountId = sa.ShareAccountId
            ) tx
            OUTER APPLY (
                SELECT COUNT(*) AS PostCertMarkedAsOb
                FROM dbo.ShareCertificates sc
                WHERE sc.ShareAccountId = sa.ShareAccountId
                  AND sc.Status = ''OpeningBalance''
                  AND CAST(sc.IssueDate AS DATE) > @cutoff
            ) ct
            OUTER APPLY (
                SELECT SUM(CASE WHEN d.DrCr = ''Cr'' THEN d.Amount ELSE -d.Amount END) AS PostCutoffVoucherNet
                FROM dbo.VoucherDetails d
                INNER JOIN dbo.Vouchers v ON v.VoucherID = d.VoucherID
                INNER JOIN ShareLedgers sl ON sl.LedgerID = d.LedgerID
                WHERE (d.MemberID = sa.MemberId OR (m.CustomerID IS NOT NULL AND d.CustomerID = m.CustomerID))
                  AND CAST(v.VoucherDate AS DATE) > @cutoff
                  AND ISNULL(v.Status, ''Approved'') IN (''Approved'', ''Posted'', '''')
            ) vd
        )
        INSERT INTO #AllSansthaAffectedAccounts
        SELECT
            @dbNameParam,
            @cutoff,
            ad.LegacyMemberNo,
            ad.MemberCode,
            ad.MemberName,
            ad.ShareAccountId,
            ad.OpeningDate,
            ad.LiveShareAmount,
            ad.MemberOpeningBalance_DB,
            ad.OpTxnCount,
            ad.OpTxnAmount,
            ad.PostCutoffShareTxnNet,
            ad.PostCutoffVoucherCrNet,
            ad.ExpectedTrueOpeningBal,
            (ad.MemberOpeningBalance_DB - ad.ExpectedTrueOpeningBal) AS MobInflationDiff,
            CASE
                WHEN ad.PostCertMarkedAsOb > 0 THEN N''POST_CERT_MARKED_AS_OB''
                WHEN ad.OpTxnCount = 0 AND ad.PostCutoffShareTxnNet <> 0 AND ad.OpeningDate <= @cutoff THEN N''MISSING_OB_TXN_WITH_POST_TXN (RC-7)''
                WHEN ABS(ad.PostCutoffShareTxnNet - ad.PostCutoffVoucherCrNet) >= 0.01 THEN N''SHARE_TXN_VS_VOUCHER_DIFF (REVIEW)''
                WHEN ABS(ad.MemberOpeningBalance_DB - ad.ExpectedTrueOpeningBal) >= 0.01 THEN N''MOB_INFLATED_BY_POST_CUTOFF''
                ELSE N''OK''
            END
        FROM AcctDiag ad
        WHERE ABS(ad.MemberOpeningBalance_DB - ad.ExpectedTrueOpeningBal) >= 0.01
           OR ad.PostCertMarkedAsOb > 0
           OR (ad.OpTxnCount = 0 AND ad.PostCutoffShareTxnNet <> 0 AND ad.OpeningDate <= @cutoff);

        DECLARE @branchGl DECIMAL(18,2) = ISNULL((
            SELECT SUM(CASE WHEN b.OpeningBalanceType = ''Cr'' THEN b.OpeningBalance ELSE -b.OpeningBalance END)
            FROM dbo.BranchLedgerOpeningBalances b
            WHERE b.FinancialYearID = @initialFyId
              AND b.LedgerID IN (
                  SELECT DISTINCT ShareCapitalLedgerID FROM dbo.ShareSchemes WHERE ShareCapitalLedgerID > 0
                  UNION
                  SELECT LedgerID FROM dbo.Ledgers WHERE AccountType IN (''Share Capital'', N''भाग भांडवल'', N''वसुल भाग भांडवल'')
                     OR LedgerName LIKE N''%भाग भांडवल%'' OR LedgerName LIKE N''%सभासद भाग%''
              )
        ), 0);

        DECLARE @mobSum DECIMAL(18,2) = ISNULL((
            SELECT SUM(CASE WHEN mo.BalanceType = ''Cr'' THEN mo.Amount ELSE -mo.Amount END)
            FROM dbo.MemberOpeningBalances mo
            WHERE mo.LedgerID IN (
                SELECT DISTINCT ShareCapitalLedgerID FROM dbo.ShareSchemes WHERE ShareCapitalLedgerID > 0
                UNION
                SELECT LedgerID FROM dbo.Ledgers WHERE AccountType IN (''Share Capital'', N''भाग भांडवल'', N''वसुल भाग भांडवल'')
                   OR LedgerName LIKE N''%भाग भांडवल%'' OR LedgerName LIKE N''%सभासद भाग%''
            )
        ), 0);

        INSERT INTO #AllSansthaShareObSummary
        SELECT
            @dbNameParam,
            @cutoff,
            (SELECT COUNT(*) FROM dbo.ShareAccounts),
            (SELECT COUNT(*) FROM #AllSansthaAffectedAccounts WHERE DatabaseName = @dbNameParam AND ABS(MobInflationDiff) >= 0.01),
            ISNULL((SELECT SUM(MobInflationDiff) FROM #AllSansthaAffectedAccounts WHERE DatabaseName = @dbNameParam), 0),
            (SELECT COUNT(*) FROM #AllSansthaAffectedAccounts WHERE DatabaseName = @dbNameParam AND DiagnosticFlag LIKE ''MISSING_OB_TXN%''),
            (SELECT COUNT(*) FROM #AllSansthaAffectedAccounts WHERE DatabaseName = @dbNameParam AND DiagnosticFlag = ''POST_CERT_MARKED_AS_OB''),
            @branchGl,
            @mobSum,
            @mobSum - ISNULL((SELECT SUM(MobInflationDiff) FROM #AllSansthaAffectedAccounts WHERE DatabaseName = @dbNameParam), 0);
    END
    ';

    EXEC sp_executesql @sql, N'@dbNameParam NVARCHAR(128)', @dbNameParam = @dbName;
    FETCH NEXT FROM db_cursor INTO @dbName;
END

CLOSE db_cursor;
DEALLOCATE db_cursor;

-- 1. Executive Summary across ALL Sanstha Databases
SELECT *
FROM #AllSansthaShareObSummary
ORDER BY AffectedMembersCount DESC, DatabaseName;

-- 2. Detailed Account-by-Account Mismatch List across ALL Sansthas
SELECT *
FROM #AllSansthaAffectedAccounts
ORDER BY DatabaseName, TRY_CAST(LegacyMemberNo AS INT), MemberCode;
