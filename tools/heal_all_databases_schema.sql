-- ==============================================================================
-- UNIVERSAL DATABASE HEALER & SCHEMA SYNC SCRIPT
-- Ensures [CustomerOpeningBalances].[SourceModule] and all missing columns exist.
-- Safe, idempotent, zero data loss.
-- ==============================================================================

-- 1. [CustomerOpeningBalances].[SourceModule]
IF EXISTS (SELECT * FROM sys.tables WHERE name = 'CustomerOpeningBalances')
BEGIN
    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[CustomerOpeningBalances]') AND name = 'SourceModule')
    BEGIN
        ALTER TABLE [CustomerOpeningBalances] ADD [SourceModule] nvarchar(50) NOT NULL CONSTRAINT DF_CustomerOpeningBalances_SourceModule DEFAULT 'CustomerOpeningBalance';
        PRINT '  + Added [SourceModule] to [CustomerOpeningBalances]';
    END

    -- Synchronize existing saving account audit rows to SourceModule = 'Saving' using dynamic SQL to prevent batch compilation error
    IF EXISTS (SELECT * FROM sys.tables WHERE name = 'SavingAccountMasters')
    BEGIN
        EXEC('
            UPDATE cob
            SET cob.[SourceModule] = ''Saving''
            FROM [CustomerOpeningBalances] cob
            INNER JOIN [SavingAccountMasters] sam 
                ON cob.CustomerID = sam.CustomerID 
                AND cob.LedgerID = sam.LedgerID 
                AND cob.Amount = sam.OpeningBalance
            WHERE cob.[SourceModule] = ''CustomerOpeningBalance'';
        ');
        PRINT '  -> Synchronized existing Saving Account opening balances to SourceModule = ''Saving''';
    END

    -- Normalize existing dedicated FD & RD CustomerOpeningBalances away from default 'CustomerOpeningBalance' when no duplicate exists
    IF EXISTS (SELECT * FROM sys.tables WHERE name = 'FdSchemes') AND EXISTS (SELECT * FROM sys.tables WHERE name = 'FdAccounts')
    BEGIN
        EXEC('
            UPDATE cob
            SET cob.[SourceModule] = ''FD''
            FROM [CustomerOpeningBalances] cob
            INNER JOIN (
                SELECT DISTINCT v.LedgerID
                FROM [FdSchemes] f
                CROSS APPLY (VALUES (f.FdLiabilityLedgerID), (f.InterestPayableLedgerID)) v(LedgerID)
                WHERE v.LedgerID IS NOT NULL AND v.LedgerID > 0
            ) fdLed ON fdLed.LedgerID = cob.LedgerID
            WHERE cob.[SourceModule] = ''CustomerOpeningBalance''
              AND EXISTS (SELECT 1 FROM [FdAccounts] a WHERE a.CustomerID = cob.CustomerID AND a.IsLegacyAccount = 1)
              AND NOT EXISTS (
                  SELECT 1 FROM [CustomerOpeningBalances] c2
                  WHERE c2.CustomerID = cob.CustomerID
                    AND c2.LedgerID = cob.LedgerID
                    AND ISNULL(c2.BranchID, 1) = ISNULL(cob.BranchID, 1)
                    AND c2.SourceModule = ''FD''
                    AND c2.CustomerOpeningBalanceID <> cob.CustomerOpeningBalanceID
              );
        ');
    END
END

-- 2. [SavingAccountJointHolders].[MemberID]
IF EXISTS (SELECT * FROM sys.tables WHERE name = 'SavingAccountJointHolders')
BEGIN
    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[SavingAccountJointHolders]') AND name = 'MemberID')
    BEGIN
        ALTER TABLE [SavingAccountJointHolders] ADD [MemberID] int NULL;
        PRINT '  + Added [MemberID] to [SavingAccountJointHolders]';
    END
END

-- 3. [CifSequences].[BranchID] & [CurrentNumber]
IF EXISTS (SELECT * FROM sys.tables WHERE name = 'CifSequences')
BEGIN
    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[CifSequences]') AND name = 'BranchID')
    BEGIN
        ALTER TABLE [CifSequences] ADD [BranchID] int NOT NULL CONSTRAINT DF_CifSequences_BranchID DEFAULT 1;
        PRINT '  + Added [BranchID] to [CifSequences]';
    END
    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[CifSequences]') AND name = 'CurrentNumber')
    BEGIN
        ALTER TABLE [CifSequences] ADD [CurrentNumber] int NOT NULL CONSTRAINT DF_CifSequences_CurrentNumber DEFAULT 0;
        PRINT '  + Added [CurrentNumber] to [CifSequences]';
    END
END

-- 4. [CustomerImportBatches].[FileType]
IF EXISTS (SELECT * FROM sys.tables WHERE name = 'CustomerImportBatches')
BEGIN
    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[CustomerImportBatches]') AND name = 'FileType')
    BEGIN
        ALTER TABLE [CustomerImportBatches] ADD [FileType] nvarchar(50) NULL;
        PRINT '  + Added [FileType] to [CustomerImportBatches]';
    END
END

-- 5. [PigmySchemeInterestSlabs].[FromMonths] & [ToMonths]
IF EXISTS (SELECT * FROM sys.tables WHERE name = 'PigmySchemeInterestSlabs')
BEGIN
    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[PigmySchemeInterestSlabs]') AND name = 'FromMonths')
    BEGIN
        ALTER TABLE [PigmySchemeInterestSlabs] ADD [FromMonths] int NOT NULL CONSTRAINT DF_PigmySlabs_FromMonths DEFAULT 0;
        PRINT '  + Added [FromMonths] to [PigmySchemeInterestSlabs]';
    END
    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[PigmySchemeInterestSlabs]') AND name = 'ToMonths')
    BEGIN
        ALTER TABLE [PigmySchemeInterestSlabs] ADD [ToMonths] int NOT NULL CONSTRAINT DF_PigmySlabs_ToMonths DEFAULT 0;
        PRINT '  + Added [ToMonths] to [PigmySchemeInterestSlabs]';
    END
END

-- 6. [FdClosureApprovals] Table
IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'FdClosureApprovals')
BEGIN
    CREATE TABLE [dbo].[FdClosureApprovals] (
        [ApprovalID] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [FdAccountID] INT NOT NULL,
        [BranchID] INT NOT NULL,
        [CustomerID] INT NOT NULL,
        [ClosureType] NVARCHAR(30) NOT NULL,
        [ClosureDate] DATETIME2 NOT NULL,
        [DepositAmount] DECIMAL(18,2) NOT NULL,
        [InterestAmount] DECIMAL(18,2) NOT NULL,
        [OverdueInterest] DECIMAL(18,2) NOT NULL,
        [PenaltyAmount] DECIMAL(18,2) NOT NULL,
        [TdsAmount] DECIMAL(18,2) NOT NULL,
        [NetPayoutAmount] DECIMAL(18,2) NOT NULL,
        [PaymentMode] NVARCHAR(20) NOT NULL,
        [BankAccountLedgerID] INT NULL,
        [ChequeNo] NVARCHAR(50) NULL,
        [ChequeDate] DATETIME2 NULL,
        [TargetSavingAccountID] INT NULL,
        [AdjustInLoan] BIT NOT NULL DEFAULT 0,
        [TargetLoanAccountID] INT NULL,
        [LoanAdjustmentAmount] DECIMAL(18,2) NULL,
        [SurplusPayoutAmount] DECIMAL(18,2) NULL,
        [SurplusPaymentMode] NVARCHAR(20) NULL,
        [SurplusBankLedgerID] INT NULL,
        [SurplusChequeNo] NVARCHAR(50) NULL,
        [SurplusChequeDate] DATETIME2 NULL,
        [SurplusSavingAccountID] INT NULL,
        [Narration] NVARCHAR(500) NULL,
        [Status] NVARCHAR(30) NOT NULL DEFAULT 'Approved',
        [MakerUserID] INT NOT NULL DEFAULT 1,
        [MakerNotes] NVARCHAR(500) NULL,
        [CreatedOn] DATETIME2 NOT NULL DEFAULT GETDATE(),
        [CheckerUserID] INT NULL,
        [CheckerNotes] NVARCHAR(500) NULL,
        [ActionedOn] DATETIME2 NULL,
        [VoucherID] INT NULL
    );
    PRINT '  + Created table [FdClosureApprovals]';
END

-- 7. [LoanRates] Gold Loan Percentage Charge Parameters
IF EXISTS (SELECT * FROM sys.tables WHERE name = 'LoanRates')
BEGIN
    IF COL_LENGTH('LoanRates', 'IsLockerRentApplicable') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [IsLockerRentApplicable] BIT NOT NULL CONSTRAINT [DF_Heal_LoanRates_IsLockerRent] DEFAULT 0;
    IF COL_LENGTH('LoanRates', 'LockerRentRate') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [LockerRentRate] DECIMAL(9,4) NOT NULL CONSTRAINT [DF_Heal_LoanRates_LockerRentRate] DEFAULT 0;
    IF COL_LENGTH('LoanRates', 'LockerRentBasis') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [LockerRentBasis] NVARCHAR(30) NOT NULL CONSTRAINT [DF_Heal_LoanRates_LockerRentBasis] DEFAULT N'AnnualDays';
    IF COL_LENGTH('LoanRates', 'LockerRentLedgerID') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [LockerRentLedgerID] INT NULL;
    IF COL_LENGTH('LoanRates', 'IsPenalInterestApplicable') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [IsPenalInterestApplicable] BIT NOT NULL CONSTRAINT [DF_Heal_LoanRates_IsPenalAppl] DEFAULT 1;
    IF COL_LENGTH('LoanRates', 'IsNoticeFeeApplicable') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [IsNoticeFeeApplicable] BIT NOT NULL CONSTRAINT [DF_Heal_LoanRates_IsNoticeFee] DEFAULT 0;
    IF COL_LENGTH('LoanRates', 'NoticeFeeRate') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [NoticeFeeRate] DECIMAL(9,4) NOT NULL CONSTRAINT [DF_Heal_LoanRates_NoticeFeeRate] DEFAULT 0;
    IF COL_LENGTH('LoanRates', 'NoticeFeeBasis') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [NoticeFeeBasis] NVARCHAR(30) NOT NULL CONSTRAINT [DF_Heal_LoanRates_NoticeFeeBasis] DEFAULT N'FlatPrincipal';
    IF COL_LENGTH('LoanRates', 'NoticeFeeLedgerID') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [NoticeFeeLedgerID] INT NULL;
    IF COL_LENGTH('LoanRates', 'IsOtherIncomeApplicable') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [IsOtherIncomeApplicable] BIT NOT NULL CONSTRAINT [DF_Heal_LoanRates_IsOtherInc] DEFAULT 0;
    IF COL_LENGTH('LoanRates', 'OtherIncomeRate') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [OtherIncomeRate] DECIMAL(9,4) NOT NULL CONSTRAINT [DF_Heal_LoanRates_OtherIncRate] DEFAULT 0;
    IF COL_LENGTH('LoanRates', 'OtherIncomeBasis') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [OtherIncomeBasis] NVARCHAR(30) NOT NULL CONSTRAINT [DF_Heal_LoanRates_OtherIncBasis] DEFAULT N'AnnualDays';
    IF COL_LENGTH('LoanRates', 'OtherIncomeLedgerID') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [OtherIncomeLedgerID] INT NULL;
    IF COL_LENGTH('LoanRates', 'IsGoldCharge1Applicable') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [IsGoldCharge1Applicable] BIT NOT NULL CONSTRAINT [DF_Heal_LoanRates_IsGoldChg1] DEFAULT 0;
    IF COL_LENGTH('LoanRates', 'GoldCharge1LedgerID') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [GoldCharge1LedgerID] INT NULL;
    IF COL_LENGTH('LoanRates', 'GoldCharge1Rate') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [GoldCharge1Rate] DECIMAL(9,4) NOT NULL CONSTRAINT [DF_Heal_LoanRates_GoldChg1Rate] DEFAULT 0;
    IF COL_LENGTH('LoanRates', 'GoldCharge1Basis') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [GoldCharge1Basis] NVARCHAR(30) NOT NULL CONSTRAINT [DF_Heal_LoanRates_GoldChg1Basis] DEFAULT N'AnnualDays';
    IF COL_LENGTH('LoanRates', 'IsGoldCharge2Applicable') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [IsGoldCharge2Applicable] BIT NOT NULL CONSTRAINT [DF_Heal_LoanRates_IsGoldChg2] DEFAULT 0;
    IF COL_LENGTH('LoanRates', 'GoldCharge2LedgerID') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [GoldCharge2LedgerID] INT NULL;
    IF COL_LENGTH('LoanRates', 'GoldCharge2Rate') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [GoldCharge2Rate] DECIMAL(9,4) NOT NULL CONSTRAINT [DF_Heal_LoanRates_GoldChg2Rate] DEFAULT 0;
    IF COL_LENGTH('LoanRates', 'GoldCharge2Basis') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [GoldCharge2Basis] NVARCHAR(30) NOT NULL CONSTRAINT [DF_Heal_LoanRates_GoldChg2Basis] DEFAULT N'AnnualDays';
    IF COL_LENGTH('LoanRates', 'IsGoldCharge3Applicable') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [IsGoldCharge3Applicable] BIT NOT NULL CONSTRAINT [DF_Heal_LoanRates_IsGoldChg3] DEFAULT 0;
    IF COL_LENGTH('LoanRates', 'GoldCharge3LedgerID') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [GoldCharge3LedgerID] INT NULL;
    IF COL_LENGTH('LoanRates', 'GoldCharge3Rate') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [GoldCharge3Rate] DECIMAL(9,4) NOT NULL CONSTRAINT [DF_Heal_LoanRates_GoldChg3Rate] DEFAULT 0;
    IF COL_LENGTH('LoanRates', 'GoldCharge3Basis') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [GoldCharge3Basis] NVARCHAR(30) NOT NULL CONSTRAINT [DF_Heal_LoanRates_GoldChg3Basis] DEFAULT N'AnnualDays';
    IF COL_LENGTH('LoanRates', 'IsGoldCharge4Applicable') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [IsGoldCharge4Applicable] BIT NOT NULL CONSTRAINT [DF_Heal_LoanRates_IsGoldChg4] DEFAULT 0;
    IF COL_LENGTH('LoanRates', 'GoldCharge4LedgerID') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [GoldCharge4LedgerID] INT NULL;
    IF COL_LENGTH('LoanRates', 'GoldCharge4Rate') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [GoldCharge4Rate] DECIMAL(9,4) NOT NULL CONSTRAINT [DF_Heal_LoanRates_GoldChg4Rate] DEFAULT 0;
    IF COL_LENGTH('LoanRates', 'GoldCharge4Basis') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [GoldCharge4Basis] NVARCHAR(30) NOT NULL CONSTRAINT [DF_Heal_LoanRates_GoldChg4Basis] DEFAULT N'AnnualDays';
    EXEC(N'UPDATE [dbo].[LoanRates]
           SET [IsGoldCharge1Applicable] = [IsLockerRentApplicable],
               [GoldCharge1LedgerID] = [LockerRentLedgerID],
               [GoldCharge1Rate] = [LockerRentRate],
               [GoldCharge1Basis] = ISNULL(NULLIF([LockerRentBasis], N''''), N''AnnualDays''),
               [IsGoldCharge3Applicable] = [IsNoticeFeeApplicable],
               [GoldCharge3LedgerID] = ISNULL([NoticeFeeLedgerID], [RecoveryFeeLedgerID]),
               [GoldCharge3Rate] = [NoticeFeeRate],
               [GoldCharge3Basis] = CASE WHEN [NoticeFeeBasis] = N''AnnualDays'' THEN N''OverdueAnnualDays'' ELSE N''OverdueFlatPrincipal'' END,
               [IsGoldCharge4Applicable] = [IsOtherIncomeApplicable],
               [GoldCharge4LedgerID] = [OtherIncomeLedgerID],
               [GoldCharge4Rate] = [OtherIncomeRate],
               [GoldCharge4Basis] = ISNULL(NULLIF([OtherIncomeBasis], N''''), N''AnnualDays''),
               [IsLockerRentApplicable] = 0,
               [IsNoticeFeeApplicable] = 0,
               [IsOtherIncomeApplicable] = 0
           WHERE [IsGoldCharge1Applicable] = 0 AND [IsGoldCharge2Applicable] = 0
             AND [IsGoldCharge3Applicable] = 0 AND [IsGoldCharge4Applicable] = 0
             AND ([IsLockerRentApplicable] = 1 OR [IsNoticeFeeApplicable] = 1 OR [IsOtherIncomeApplicable] = 1);');
END

IF OBJECT_ID(N'[dbo].[InvestmentSchemes]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('InvestmentSchemes', 'FundPurpose') IS NULL
        ALTER TABLE [dbo].[InvestmentSchemes] ADD [FundPurpose] NVARCHAR(40) NOT NULL CONSTRAINT [DF_Heal_InvSchemes_FundPurpose] DEFAULT N'GENERAL';
END

IF OBJECT_ID(N'[dbo].[InvestmentAccounts]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('InvestmentAccounts', 'FundPurpose') IS NULL
        ALTER TABLE [dbo].[InvestmentAccounts] ADD [FundPurpose] NVARCHAR(40) NOT NULL CONSTRAINT [DF_Heal_InvAccounts_FundPurpose] DEFAULT N'GENERAL';
END
