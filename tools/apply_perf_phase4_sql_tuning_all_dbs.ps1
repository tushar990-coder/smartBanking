param(
    [string]$Server = "tcp:43.239.93.47,15050",
    [string]$SqlUser = "sa",
    [string]$SqlPassword = "Mindspace2026",
    [switch]$UseWindowsAuth,
    [int]$ShrinkTargetMB = 32
)

$ErrorActionPreference = "Stop"

function Get-ConnStr([string]$DbName) {
    if ($UseWindowsAuth) {
        return "Server=$Server;Database=$DbName;Trusted_Connection=True;TrustServerCertificate=True;Connect Timeout=20;"
    }
    return "Server=$Server;Database=$DbName;User Id=$SqlUser;Password=$SqlPassword;Trusted_Connection=False;Encrypt=true;TrustServerCertificate=True;Connect Timeout=20;"
}

function Invoke-SqlNonQuery([System.Data.SqlClient.SqlConnection]$Conn, [string]$Sql, [int]$TimeoutSec = 120) {
    $cmd = $Conn.CreateCommand()
    $cmd.CommandTimeout = $TimeoutSec
    $cmd.CommandText = $Sql
    [void]$cmd.ExecuteNonQuery()
}

function Invoke-SqlTable([System.Data.SqlClient.SqlConnection]$Conn, [string]$Sql, [int]$TimeoutSec = 60) {
    $cmd = $Conn.CreateCommand()
    $cmd.CommandTimeout = $TimeoutSec
    $cmd.CommandText = $Sql
    $adapter = New-Object System.Data.SqlClient.SqlDataAdapter($cmd)
    $dt = New-Object System.Data.DataTable
    [void]$adapter.Fill($dt)
    return ,$dt
}

$indexSql = @"
IF OBJECT_ID('dbo.Vouchers', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('dbo.Vouchers', 'VoucherNo') IS NOT NULL
       AND COL_LENGTH('dbo.Vouchers', 'BranchID') IS NOT NULL
       AND COL_LENGTH('dbo.Vouchers', 'VoucherDate') IS NOT NULL
       AND COL_LENGTH('dbo.Vouchers', 'Status') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Vouchers_VoucherNo' AND object_id = OBJECT_ID('dbo.Vouchers'))
        EXEC(N'CREATE NONCLUSTERED INDEX [IX_Vouchers_VoucherNo] ON [dbo].[Vouchers] ([VoucherNo]) INCLUDE ([BranchID], [VoucherDate], [Status]);');
    IF COL_LENGTH('dbo.Vouchers', 'BranchID') IS NOT NULL
       AND COL_LENGTH('dbo.Vouchers', 'VoucherType') IS NOT NULL
       AND COL_LENGTH('dbo.Vouchers', 'VoucherNo') IS NOT NULL
       AND COL_LENGTH('dbo.Vouchers', 'VoucherDate') IS NOT NULL
       AND COL_LENGTH('dbo.Vouchers', 'Status') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Vouchers_Branch_VoucherType' AND object_id = OBJECT_ID('dbo.Vouchers'))
        EXEC(N'CREATE NONCLUSTERED INDEX [IX_Vouchers_Branch_VoucherType] ON [dbo].[Vouchers] ([BranchID], [VoucherType]) INCLUDE ([VoucherNo], [VoucherDate], [Status]);');
END

IF OBJECT_ID('dbo.PigmyCollections', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('dbo.PigmyCollections', 'VoucherId') IS NOT NULL
       AND COL_LENGTH('dbo.PigmyCollections', 'PigmyAccountId') IS NOT NULL
       AND COL_LENGTH('dbo.PigmyCollections', 'CollectionDate') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PigmyCollections_VoucherId' AND object_id = OBJECT_ID('dbo.PigmyCollections'))
        EXEC(N'CREATE NONCLUSTERED INDEX [IX_PigmyCollections_VoucherId] ON [dbo].[PigmyCollections] ([VoucherId]) INCLUDE ([PigmyAccountId], [CollectionDate]);');
    IF COL_LENGTH('dbo.PigmyCollections', 'AgentId') IS NOT NULL
       AND COL_LENGTH('dbo.PigmyCollections', 'CollectionDate') IS NOT NULL
       AND COL_LENGTH('dbo.PigmyCollections', 'CollectionAmount') IS NOT NULL
       AND COL_LENGTH('dbo.PigmyCollections', 'PigmyAccountId') IS NOT NULL
       AND COL_LENGTH('dbo.PigmyCollections', 'CollectionSource') IS NOT NULL
       AND COL_LENGTH('dbo.PigmyCollections', 'IsVoucherGenerated') IS NOT NULL
       AND COL_LENGTH('dbo.PigmyCollections', 'VoucherId') IS NOT NULL
       AND COL_LENGTH('dbo.PigmyCollections', 'RemittanceDepositId') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PigmyCollections_Agent_Date_Amount' AND object_id = OBJECT_ID('dbo.PigmyCollections'))
        EXEC(N'CREATE NONCLUSTERED INDEX [IX_PigmyCollections_Agent_Date_Amount] ON [dbo].[PigmyCollections] ([AgentId], [CollectionDate], [CollectionAmount]) INCLUDE ([PigmyAccountId], [CollectionSource], [IsVoucherGenerated], [VoucherId], [RemittanceDepositId]);');
END

IF OBJECT_ID('dbo.FdTransactions', 'U') IS NOT NULL
   AND COL_LENGTH('dbo.FdTransactions', 'VoucherID') IS NOT NULL
   AND COL_LENGTH('dbo.FdTransactions', 'TransactionType') IS NOT NULL
   AND COL_LENGTH('dbo.FdTransactions', 'FdAccountID') IS NOT NULL
   AND COL_LENGTH('dbo.FdTransactions', 'Amount') IS NOT NULL
   AND COL_LENGTH('dbo.FdTransactions', 'TransactionDate') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_FdTransactions_VoucherID_Type' AND object_id = OBJECT_ID('dbo.FdTransactions'))
    EXEC(N'CREATE NONCLUSTERED INDEX [IX_FdTransactions_VoucherID_Type] ON [dbo].[FdTransactions] ([VoucherID], [TransactionType]) INCLUDE ([FdAccountID], [Amount], [TransactionDate]);');

IF OBJECT_ID('dbo.FdAccounts', 'U') IS NOT NULL
   AND COL_LENGTH('dbo.FdAccounts', 'BranchID') IS NOT NULL
   AND COL_LENGTH('dbo.FdAccounts', 'FdSchemeID') IS NOT NULL
   AND COL_LENGTH('dbo.FdAccounts', 'IsLegacyAccount') IS NOT NULL
   AND COL_LENGTH('dbo.FdAccounts', 'Status') IS NOT NULL
   AND COL_LENGTH('dbo.FdAccounts', 'CustomerID') IS NOT NULL
   AND COL_LENGTH('dbo.FdAccounts', 'OpeningDate') IS NOT NULL
   AND COL_LENGTH('dbo.FdAccounts', 'DepositAmount') IS NOT NULL
   AND COL_LENGTH('dbo.FdAccounts', 'MaturityDate') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_FdAccounts_Branch_Scheme_Legacy_Status' AND object_id = OBJECT_ID('dbo.FdAccounts'))
    EXEC(N'CREATE NONCLUSTERED INDEX [IX_FdAccounts_Branch_Scheme_Legacy_Status] ON [dbo].[FdAccounts] ([BranchID], [FdSchemeID], [IsLegacyAccount], [Status]) INCLUDE ([CustomerID], [OpeningDate], [DepositAmount], [MaturityDate]);');

IF OBJECT_ID('dbo.PigmyTransactions', 'U') IS NOT NULL
   AND COL_LENGTH('dbo.PigmyTransactions', 'TransactionDate') IS NOT NULL
   AND COL_LENGTH('dbo.PigmyTransactions', 'PigmyAccountID') IS NOT NULL
   AND COL_LENGTH('dbo.PigmyTransactions', 'TransactionType') IS NOT NULL
   AND COL_LENGTH('dbo.PigmyTransactions', 'DrAmount') IS NOT NULL
   AND COL_LENGTH('dbo.PigmyTransactions', 'CrAmount') IS NOT NULL
   AND COL_LENGTH('dbo.PigmyTransactions', 'ReferenceId') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PigmyTransactions_TransactionDate' AND object_id = OBJECT_ID('dbo.PigmyTransactions'))
    EXEC(N'CREATE NONCLUSTERED INDEX [IX_PigmyTransactions_TransactionDate] ON [dbo].[PigmyTransactions] ([TransactionDate]) INCLUDE ([PigmyAccountID], [TransactionType], [DrAmount], [CrAmount], [ReferenceId]);');

IF OBJECT_ID('dbo.SavingTransactions', 'U') IS NOT NULL
   AND COL_LENGTH('dbo.SavingTransactions', 'VoucherNo') IS NOT NULL
   AND COL_LENGTH('dbo.SavingTransactions', 'SavingAccountID') IS NOT NULL
   AND COL_LENGTH('dbo.SavingTransactions', 'TargetSavingAccountID') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_SavingTransactions_VoucherNo' AND object_id = OBJECT_ID('dbo.SavingTransactions'))
    EXEC(N'CREATE NONCLUSTERED INDEX [IX_SavingTransactions_VoucherNo] ON [dbo].[SavingTransactions] ([VoucherNo]) INCLUDE ([SavingAccountID], [TargetSavingAccountID]);');
"@

$updateStatsSql = @"
IF OBJECT_ID('dbo.Vouchers', 'U') IS NOT NULL UPDATE STATISTICS [dbo].[Vouchers];
IF OBJECT_ID('dbo.VoucherDetails', 'U') IS NOT NULL UPDATE STATISTICS [dbo].[VoucherDetails];
IF OBJECT_ID('dbo.FdAccounts', 'U') IS NOT NULL UPDATE STATISTICS [dbo].[FdAccounts];
IF OBJECT_ID('dbo.FdTransactions', 'U') IS NOT NULL UPDATE STATISTICS [dbo].[FdTransactions];
IF OBJECT_ID('dbo.PigmyCollections', 'U') IS NOT NULL UPDATE STATISTICS [dbo].[PigmyCollections];
IF OBJECT_ID('dbo.PigmyTransactions', 'U') IS NOT NULL UPDATE STATISTICS [dbo].[PigmyTransactions];
IF OBJECT_ID('dbo.SavingTransactions', 'U') IS NOT NULL UPDATE STATISTICS [dbo].[SavingTransactions];
IF OBJECT_ID('dbo.Customers', 'U') IS NOT NULL UPDATE STATISTICS [dbo].[Customers];
"@

$countIdxSql = @"
SELECT COUNT(*) AS IdxCount
FROM sys.indexes
WHERE name IN (
    'IX_Vouchers_VoucherNo',
    'IX_Vouchers_Branch_VoucherType',
    'IX_PigmyCollections_VoucherId',
    'IX_PigmyCollections_Agent_Date_Amount',
    'IX_FdTransactions_VoucherID_Type',
    'IX_FdAccounts_Branch_Scheme_Legacy_Status',
    'IX_PigmyTransactions_TransactionDate',
    'IX_SavingTransactions_VoucherNo'
);
"@

Write-Host "==================================================================" -ForegroundColor Cyan
Write-Host "  SmartBanking Phase 4 SQL Performance Tuning (ALL SmartBanking DBs)" -ForegroundColor Cyan
Write-Host "  Server: $Server" -ForegroundColor Cyan
Write-Host "==================================================================" -ForegroundColor Cyan

$masterConn = New-Object System.Data.SqlClient.SqlConnection (Get-ConnStr "master")
$masterConn.Open()

$dbs = Invoke-SqlTable $masterConn @"
SELECT d.name AS DbName,
       d.recovery_model_desc AS RecoveryModel,
       d.is_query_store_on AS QueryStoreOn,
       mf.name AS LogLogicalName,
       CAST(mf.size * 8.0 / 1024 AS DECIMAL(10,1)) AS LogMB,
       (SELECT COUNT(*) FROM sys.dm_db_log_info(d.database_id)) AS VlfCount
FROM sys.databases d
JOIN sys.master_files mf ON d.database_id = mf.database_id AND mf.type = 1
WHERE d.name LIKE 'SmartBanking_%' AND d.state_desc = 'ONLINE'
ORDER BY mf.size DESC;
"@

$results = New-Object System.Collections.Generic.List[object]
$totalBeforeLogMB = 0.0
$totalAfterLogMB = 0.0

foreach ($row in $dbs.Rows) {
    $dbName = [string]$row.DbName
    $escapedDb = $dbName.Replace(']', ']]')
    $logLogicalName = [string]$row.LogLogicalName
    $escapedLog = $logLogicalName.Replace("'", "''")
    $beforeRec = [string]$row.RecoveryModel
    $beforeQs = [bool]$row.QueryStoreOn
    $beforeLog = [double]$row.LogMB
    $beforeVlf = [int]$row.VlfCount
    $totalBeforeLogMB += $beforeLog

    $status = "OK"
    $idxCount = 0
    $afterLog = $beforeLog
    $afterRec = $beforeRec
    $afterQs = $beforeQs
    $afterVlf = $beforeVlf

    try {
        if ($beforeRec -ne "SIMPLE") {
            Invoke-SqlNonQuery $masterConn "ALTER DATABASE [$escapedDb] SET RECOVERY SIMPLE WITH NO_WAIT;"
        }
        if ($beforeQs) {
            Invoke-SqlNonQuery $masterConn "ALTER DATABASE [$escapedDb] SET QUERY_STORE = OFF;"
        }

        $dbConn = New-Object System.Data.SqlClient.SqlConnection (Get-ConnStr $dbName)
        $dbConn.Open()
        try {
            Invoke-SqlNonQuery $dbConn "CHECKPOINT;"
            if ($beforeLog -gt ($ShrinkTargetMB + 4)) {
                Invoke-SqlNonQuery $dbConn "DBCC SHRINKFILE (N'$escapedLog', $ShrinkTargetMB) WITH NO_INFOMSGS;" 180
            }
            Invoke-SqlNonQuery $dbConn $indexSql 180
            Invoke-SqlNonQuery $dbConn $updateStatsSql 180
            $idxDt = Invoke-SqlTable $dbConn $countIdxSql
            $idxCount = [int]$idxDt.Rows[0].IdxCount
        }
        finally {
            $dbConn.Close()
        }

        $afterDt = Invoke-SqlTable $masterConn @"
SELECT d.recovery_model_desc AS RecoveryModel,
       d.is_query_store_on AS QueryStoreOn,
       CAST(mf.size * 8.0 / 1024 AS DECIMAL(10,1)) AS LogMB,
       (SELECT COUNT(*) FROM sys.dm_db_log_info(d.database_id)) AS VlfCount
FROM sys.databases d
JOIN sys.master_files mf ON d.database_id = mf.database_id AND mf.type = 1
WHERE d.name = N'$($dbName.Replace("'", "''"))';
"@
        if ($afterDt.Rows.Count -gt 0) {
            $afterRec = [string]$afterDt.Rows[0].RecoveryModel
            $afterQs = [bool]$afterDt.Rows[0].QueryStoreOn
            $afterLog = [double]$afterDt.Rows[0].LogMB
            $afterVlf = [int]$afterDt.Rows[0].VlfCount
        }
    }
    catch {
        $status = "ERR: $($_.Exception.Message)"
        Write-Warning "[$dbName] $status"
    }

    $totalAfterLogMB += $afterLog
    $results.Add([PSCustomObject]@{
        DbName        = $dbName
        BeforeLogMB   = $beforeLog
        AfterLogMB    = $afterLog
        FreedMB       = [math]::Round($beforeLog - $afterLog, 1)
        BeforeRec     = $beforeRec
        AfterRec      = $afterRec
        BeforeQS      = $beforeQs
        AfterQS       = $afterQs
        BeforeVLF     = $beforeVlf
        AfterVLF      = $afterVlf
        Indexes       = "$idxCount/8"
        Status        = $status
    })
    Write-Host ("  [{0,-34}] Log: {1,7:N1} -> {2,6:N1} MB | VLF: {3,2}->{4,2} | QS: {5}->{6} | Idx: {7}/8 | {8}" -f $dbName, $beforeLog, $afterLog, $beforeVlf, $afterVlf, $beforeQs, $afterQs, $idxCount, $status)
}

$masterConn.Close()

$totalFreedMB = [math]::Round($totalBeforeLogMB - $totalAfterLogMB, 1)
$totalFreedGB = [math]::Round($totalFreedMB / 1024.0, 2)
Write-Host ""
Write-Host "==================================================================" -ForegroundColor Green
Write-Host ("  DONE! Total Log: {0:N1} MB -> {1:N1} MB | RECLAIMED: {2:N1} MB ({3:N2} GB)" -f $totalBeforeLogMB, $totalAfterLogMB, $totalFreedMB, $totalFreedGB) -ForegroundColor Green
Write-Host "==================================================================" -ForegroundColor Green
$results | Format-Table -AutoSize
