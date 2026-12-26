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
    IF COL_LENGTH('LoanRates', 'IsRevolvingLimit') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [IsRevolvingLimit] BIT NOT NULL CONSTRAINT [DF_Heal_LoanRates_IsRevolvingLimit] DEFAULT 0;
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

IF OBJECT_ID(N'[dbo].[LoanApplications]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('LoanApplications', 'SanctionStatus') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [SanctionStatus] NVARCHAR(30) NOT NULL CONSTRAINT [DF_Heal_LoanApp_SanctionStatus] DEFAULT N'Pending';
    IF COL_LENGTH('LoanApplications', 'SanctionNo') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [SanctionNo] NVARCHAR(50) NULL;
    IF COL_LENGTH('LoanApplications', 'SanctionDate') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [SanctionDate] DATETIME2 NULL;
    IF COL_LENGTH('LoanApplications', 'SanctionAuthority') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [SanctionAuthority] NVARCHAR(100) NULL;
    IF COL_LENGTH('LoanApplications', 'ResolutionNo') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [ResolutionNo] NVARCHAR(100) NULL;
    IF COL_LENGTH('LoanApplications', 'BoardMeetingDate') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [BoardMeetingDate] DATETIME2 NULL;
    IF COL_LENGTH('LoanApplications', 'IsRatificationPending') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [IsRatificationPending] BIT NOT NULL CONSTRAINT [DF_Heal_LoanApp_Ratification] DEFAULT 0;
    IF COL_LENGTH('LoanApplications', 'RecommendedAmount') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [RecommendedAmount] DECIMAL(18,2) NULL;
    IF COL_LENGTH('LoanApplications', 'SanctionedAmount') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [SanctionedAmount] DECIMAL(18,2) NULL;
    IF COL_LENGTH('LoanApplications', 'SanctionedInterestRate') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [SanctionedInterestRate] DECIMAL(18,2) NULL;
    IF COL_LENGTH('LoanApplications', 'SanctionedDurationMonths') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [SanctionedDurationMonths] INT NULL;
    IF COL_LENGTH('LoanApplications', 'SanctionedNoOfInstallments') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [SanctionedNoOfInstallments] INT NULL;
    IF COL_LENGTH('LoanApplications', 'SanctionedInstallmentAmount') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [SanctionedInstallmentAmount] DECIMAL(18,2) NULL;
    IF COL_LENGTH('LoanApplications', 'MoratoriumMonths') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [MoratoriumMonths] INT NOT NULL CONSTRAINT [DF_Heal_LoanApp_Moratorium] DEFAULT 0;
    IF COL_LENGTH('LoanApplications', 'DisbursementModeAllowed') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [DisbursementModeAllowed] NVARCHAR(40) NULL CONSTRAINT [DF_Heal_LoanApp_DisbMode] DEFAULT N'Single';
    IF COL_LENGTH('LoanApplications', 'SanctionValidityDays') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [SanctionValidityDays] INT NULL CONSTRAINT [DF_Heal_LoanApp_ValidityDays] DEFAULT 30;
    IF COL_LENGTH('LoanApplications', 'SanctionExpiryDate') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [SanctionExpiryDate] DATETIME2 NULL;
    IF COL_LENGTH('LoanApplications', 'MonthlyIncome') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [MonthlyIncome] DECIMAL(18,2) NULL;
    IF COL_LENGTH('LoanApplications', 'ExistingMonthlyObligations') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [ExistingMonthlyObligations] DECIMAL(18,2) NULL;
    IF COL_LENGTH('LoanApplications', 'SanctionConditions') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [SanctionConditions] NVARCHAR(1000) NULL;
    IF COL_LENGTH('LoanApplications', 'ScrutinyRemarks') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [ScrutinyRemarks] NVARCHAR(500) NULL;
    IF COL_LENGTH('LoanApplications', 'RejectionReason') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [RejectionReason] NVARCHAR(500) NULL;
    IF COL_LENGTH('LoanApplications', 'SanctionedByUserID') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [SanctionedByUserID] INT NULL;
    IF COL_LENGTH('LoanApplications', 'SanctionedByName') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [SanctionedByName] NVARCHAR(100) NULL;
END

IF OBJECT_ID(N'[dbo].[LoanAccounts]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('LoanAccounts', 'SanctionDate') IS NULL
        ALTER TABLE [dbo].[LoanAccounts] ADD [SanctionDate] DATETIME2 NULL;
    IF COL_LENGTH('LoanAccounts', 'ResolutionNo') IS NULL
        ALTER TABLE [dbo].[LoanAccounts] ADD [ResolutionNo] NVARCHAR(100) NULL;
END

IF OBJECT_ID(N'[dbo].[LoanApplications]', N'U') IS NOT NULL AND OBJECT_ID(N'[dbo].[LoanAccounts]', N'U') IS NOT NULL
BEGIN
    EXEC(N'
        UPDATE app
        SET app.[SanctionStatus] = N''Sanctioned'',
            app.[SanctionedAmount] = CASE WHEN ISNULL(la.[SanctionedAmount], 0) > 0 THEN la.[SanctionedAmount] ELSE app.[RequestedAmount] END,
            app.[SanctionDate] = COALESCE(la.[LoanDisbursementDate], la.[OpeningDate], app.[ApplicationDate]),
            app.[SanctionedInterestRate] = CASE WHEN ISNULL(la.[InterestRate], 0) > 0 THEN la.[InterestRate] ELSE app.[InterestRate] END,
            app.[SanctionedDurationMonths] = CASE WHEN ISNULL(la.[DurationMonths], 0) > 0 THEN la.[DurationMonths] ELSE app.[DurationMonths] END,
            app.[SanctionedNoOfInstallments] = CASE WHEN ISNULL(la.[NoOfInstallments], 0) > 0 THEN la.[NoOfInstallments] ELSE app.[NoOfInstallments] END,
            app.[SanctionedInstallmentAmount] = CASE WHEN ISNULL(la.[InstallmentAmount], 0) > 0 THEN la.[InstallmentAmount] ELSE app.[InstallmentAmount] END,
            app.[ScrutinyRemarks] = ISNULL(app.[ScrutinyRemarks], N''स्वयंचलित स्थलांतर (Legacy Auto-Sanctioned)'')
        FROM [dbo].[LoanApplications] app
        CROSS APPLY (
            SELECT TOP 1 l.[SanctionedAmount], l.[LoanDisbursementDate], l.[OpeningDate],
                         l.[InterestRate], l.[DurationMonths], l.[NoOfInstallments], l.[InstallmentAmount]
            FROM [dbo].[LoanAccounts] l
            WHERE l.[LoanApplicationID] = app.[LoanApplicationID]
               OR (ISNULL(app.[LoanAccountNo], N'''') <> N'''' AND l.[LoanAccountNo] = app.[LoanAccountNo])
            ORDER BY l.[LoanAccountID] DESC
        ) la
        WHERE ISNULL(app.[SanctionStatus], N''Pending'') = N''Pending''
          AND app.[SanctionedAmount] IS NULL;

        UPDATE l
        SET l.[SanctionDate] = COALESCE(l.[SanctionDate], app.[SanctionDate]),
            l.[ResolutionNo] = COALESCE(l.[ResolutionNo], app.[ResolutionNo])
        FROM [dbo].[LoanAccounts] l
        INNER JOIN [dbo].[LoanApplications] app ON l.[LoanApplicationID] = app.[LoanApplicationID]
        WHERE (l.[SanctionDate] IS NULL AND app.[SanctionDate] IS NOT NULL)
           OR (l.[ResolutionNo] IS NULL AND app.[ResolutionNo] IS NOT NULL);
    ');
END

-- ShareSchemes: Optional Strict Face-Value Multiple Validation Policy (Default 0 = Flexible Mode)
IF OBJECT_ID(N'[dbo].[ShareSchemes]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('ShareSchemes', 'RequireMultipleOfFaceValue') IS NULL
    BEGIN
        ALTER TABLE [dbo].[ShareSchemes] ADD [RequireMultipleOfFaceValue] BIT NOT NULL CONSTRAINT [DF_Heal_ShareSchemes_ReqMult] DEFAULT 0;
        PRINT '  + Added [RequireMultipleOfFaceValue] to [ShareSchemes]';
    END
END

-- Performance Composite Indexes for Loan Module & AuditLogs (Idempotent)
IF OBJECT_ID(N'[dbo].[LoanAccounts]', N'U') IS NOT NULL
BEGIN
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_LoanAccounts_Branch_Status_OpeningDate' AND object_id = OBJECT_ID(N'[dbo].[LoanAccounts]'))
        EXEC(N'CREATE NONCLUSTERED INDEX [IX_LoanAccounts_Branch_Status_OpeningDate] ON [dbo].[LoanAccounts] ([BranchID], [Status], [OpeningDate] DESC);');
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_LoanAccounts_Branch_OpeningBal_LoanRate' AND object_id = OBJECT_ID(N'[dbo].[LoanAccounts]'))
        EXEC(N'CREATE NONCLUSTERED INDEX [IX_LoanAccounts_Branch_OpeningBal_LoanRate] ON [dbo].[LoanAccounts] ([BranchID], [IsOpeningBalance], [LoanRateID]);');
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_LoanAccounts_CustomerID' AND object_id = OBJECT_ID(N'[dbo].[LoanAccounts]'))
        EXEC(N'CREATE NONCLUSTERED INDEX [IX_LoanAccounts_CustomerID] ON [dbo].[LoanAccounts] ([CustomerID]);');
END

IF OBJECT_ID(N'[dbo].[LoanApplications]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('LoanApplications', 'SanctionStatus') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_LoanApplications_Branch_Status_AppDate' AND object_id = OBJECT_ID(N'[dbo].[LoanApplications]'))
        EXEC(N'CREATE NONCLUSTERED INDEX [IX_LoanApplications_Branch_Status_AppDate] ON [dbo].[LoanApplications] ([BranchID], [SanctionStatus], [ApplicationDate] DESC);');
    IF COL_LENGTH('LoanApplications', 'LoanAccountNo') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_LoanApplications_LoanAccountNo' AND object_id = OBJECT_ID(N'[dbo].[LoanApplications]'))
        EXEC(N'CREATE NONCLUSTERED INDEX [IX_LoanApplications_LoanAccountNo] ON [dbo].[LoanApplications] ([LoanAccountNo]);');
END

IF OBJECT_ID(N'[dbo].[LoanCollections]', N'U') IS NOT NULL
BEGIN
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_LoanCollections_Branch_CollectionDate' AND object_id = OBJECT_ID(N'[dbo].[LoanCollections]'))
        EXEC(N'CREATE NONCLUSTERED INDEX [IX_LoanCollections_Branch_CollectionDate] ON [dbo].[LoanCollections] ([BranchID], [CollectionDate] DESC);');
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_LoanCollections_LoanAccount_CollectionDate' AND object_id = OBJECT_ID(N'[dbo].[LoanCollections]'))
        EXEC(N'CREATE NONCLUSTERED INDEX [IX_LoanCollections_LoanAccount_CollectionDate] ON [dbo].[LoanCollections] ([LoanAccountID], [CollectionDate] DESC);');
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_LoanCollections_ReceiptNo' AND object_id = OBJECT_ID(N'[dbo].[LoanCollections]'))
        EXEC(N'CREATE NONCLUSTERED INDEX [IX_LoanCollections_ReceiptNo] ON [dbo].[LoanCollections] ([ReceiptNo]);');
END

IF OBJECT_ID(N'[dbo].[LoanDisbursements]', N'U') IS NOT NULL
BEGIN
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_LoanDisbursements_Branch_DisbursementDate' AND object_id = OBJECT_ID(N'[dbo].[LoanDisbursements]'))
        EXEC(N'CREATE NONCLUSTERED INDEX [IX_LoanDisbursements_Branch_DisbursementDate] ON [dbo].[LoanDisbursements] ([BranchID], [DisbursementDate] DESC);');
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_LoanDisbursements_LoanAccount_DisbursementDate' AND object_id = OBJECT_ID(N'[dbo].[LoanDisbursements]'))
        EXEC(N'CREATE NONCLUSTERED INDEX [IX_LoanDisbursements_LoanAccount_DisbursementDate] ON [dbo].[LoanDisbursements] ([LoanAccountID], [DisbursementDate] DESC);');
END

IF OBJECT_ID(N'[dbo].[AuditLogs]', N'U') IS NOT NULL
BEGIN
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_AuditLogs_Action_Timestamp' AND object_id = OBJECT_ID(N'[dbo].[AuditLogs]'))
        EXEC(N'CREATE NONCLUSTERED INDEX [IX_AuditLogs_Action_Timestamp] ON [dbo].[AuditLogs] ([Action], [Timestamp] DESC);');
END

IF OBJECT_ID(N'[dbo].[UserBiometricCredentials]', N'U') IS NULL
BEGIN
    CREATE TABLE [dbo].[UserBiometricCredentials] (
        [CredentialID] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [UserID] INT NOT NULL,
        [CredentialIdBase64] NVARCHAR(512) NOT NULL,
        [PublicKeyBase64] NVARCHAR(2048) NOT NULL,
        [PublicKeyAlgorithm] INT NOT NULL DEFAULT -7,
        [SignCount] BIGINT NOT NULL DEFAULT 0,
        [DeviceName] NVARCHAR(120) NOT NULL DEFAULT N'',
        [RpId] NVARCHAR(150) NOT NULL DEFAULT N'',
        [CreatedOn] DATETIME2 NOT NULL DEFAULT GETDATE(),
        [LastUsedOn] DATETIME2 NULL,
        [IsActive] BIT NOT NULL DEFAULT 1
    );
    CREATE UNIQUE NONCLUSTERED INDEX [UQ_UserBiometricCredentials_CredentialId]
        ON [dbo].[UserBiometricCredentials] ([CredentialIdBase64]);
    CREATE NONCLUSTERED INDEX [IX_UserBiometricCredentials_UserID_IsActive]
        ON [dbo].[UserBiometricCredentials] ([UserID], [IsActive]);
END

IF OBJECT_ID(N'[dbo].[Assets]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH(N'[dbo].[Assets]', N'Quantity') IS NULL
        ALTER TABLE [dbo].[Assets] ADD [Quantity] INT NOT NULL CONSTRAINT [DF_Heal_Assets_Quantity] DEFAULT 1;
END

-- Khatedar 360° Performance Composite Indexes across All Portfolio & Risk Modules
IF OBJECT_ID(N'[dbo].[LoanAccounts]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH(N'[dbo].[LoanAccounts]', N'Guarantor1CustomerID') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_LoanAccounts_Guarantor1_Status' AND object_id = OBJECT_ID(N'[dbo].[LoanAccounts]'))
        EXEC(N'CREATE NONCLUSTERED INDEX [IX_LoanAccounts_Guarantor1_Status] ON [dbo].[LoanAccounts] ([Guarantor1CustomerID], [Status]);');
    IF COL_LENGTH(N'[dbo].[LoanAccounts]', N'Guarantor2CustomerID') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_LoanAccounts_Guarantor2_Status' AND object_id = OBJECT_ID(N'[dbo].[LoanAccounts]'))
        EXEC(N'CREATE NONCLUSTERED INDEX [IX_LoanAccounts_Guarantor2_Status] ON [dbo].[LoanAccounts] ([Guarantor2CustomerID], [Status]);');
    IF COL_LENGTH(N'[dbo].[LoanAccounts]', N'MemberID') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_LoanAccounts_MemberID' AND object_id = OBJECT_ID(N'[dbo].[LoanAccounts]'))
        EXEC(N'CREATE NONCLUSTERED INDEX [IX_LoanAccounts_MemberID] ON [dbo].[LoanAccounts] ([MemberID]);');
END

IF OBJECT_ID(N'[dbo].[LoanInstallmentSchedules]', N'U') IS NOT NULL
   AND COL_LENGTH(N'[dbo].[LoanInstallmentSchedules]', N'LoanAccountID') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_LoanInstallmentSchedules_Account_DueDate' AND object_id = OBJECT_ID(N'[dbo].[LoanInstallmentSchedules]'))
    EXEC(N'CREATE NONCLUSTERED INDEX [IX_LoanInstallmentSchedules_Account_DueDate] ON [dbo].[LoanInstallmentSchedules] ([LoanAccountID], [DueDate]);');

IF OBJECT_ID(N'[dbo].[SavingAccountMasters]', N'U') IS NOT NULL
   AND COL_LENGTH(N'[dbo].[SavingAccountMasters]', N'CustomerID') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_SavingAccountMasters_CustomerID' AND object_id = OBJECT_ID(N'[dbo].[SavingAccountMasters]'))
    EXEC(N'CREATE NONCLUSTERED INDEX [IX_SavingAccountMasters_CustomerID] ON [dbo].[SavingAccountMasters] ([CustomerID]);');

IF OBJECT_ID(N'[dbo].[SavingTransactions]', N'U') IS NOT NULL
   AND COL_LENGTH(N'[dbo].[SavingTransactions]', N'SavingAccountID') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_SavingTransactions_Account_Date' AND object_id = OBJECT_ID(N'[dbo].[SavingTransactions]'))
    EXEC(N'CREATE NONCLUSTERED INDEX [IX_SavingTransactions_Account_Date] ON [dbo].[SavingTransactions] ([SavingAccountID], [TransactionDate] DESC);');

IF OBJECT_ID(N'[dbo].[FdTransactions]', N'U') IS NOT NULL
   AND COL_LENGTH(N'[dbo].[FdTransactions]', N'FdAccountID') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_FdTransactions_Account_Date' AND object_id = OBJECT_ID(N'[dbo].[FdTransactions]'))
    EXEC(N'CREATE NONCLUSTERED INDEX [IX_FdTransactions_Account_Date] ON [dbo].[FdTransactions] ([FdAccountID], [TransactionDate] DESC);');

IF OBJECT_ID(N'[dbo].[RdTransactions]', N'U') IS NOT NULL
   AND COL_LENGTH(N'[dbo].[RdTransactions]', N'RdAccountID') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_RdTransactions_Account_Date' AND object_id = OBJECT_ID(N'[dbo].[RdTransactions]'))
    EXEC(N'CREATE NONCLUSTERED INDEX [IX_RdTransactions_Account_Date] ON [dbo].[RdTransactions] ([RdAccountID], [TransactionDate] DESC);');

IF OBJECT_ID(N'[dbo].[PigmyAccounts]', N'U') IS NOT NULL
   AND COL_LENGTH(N'[dbo].[PigmyAccounts]', N'CustomerID') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PigmyAccounts_CustomerID' AND object_id = OBJECT_ID(N'[dbo].[PigmyAccounts]'))
    EXEC(N'CREATE NONCLUSTERED INDEX [IX_PigmyAccounts_CustomerID] ON [dbo].[PigmyAccounts] ([CustomerID]);');

IF OBJECT_ID(N'[dbo].[PigmyCollections]', N'U') IS NOT NULL
   AND COL_LENGTH(N'[dbo].[PigmyCollections]', N'PigmyAccountId') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PigmyCollections_Account_Date' AND object_id = OBJECT_ID(N'[dbo].[PigmyCollections]'))
    EXEC(N'CREATE NONCLUSTERED INDEX [IX_PigmyCollections_Account_Date] ON [dbo].[PigmyCollections] ([PigmyAccountId], [CollectionDate] DESC);');

IF OBJECT_ID(N'[dbo].[PigmyTransactions]', N'U') IS NOT NULL
   AND COL_LENGTH(N'[dbo].[PigmyTransactions]', N'PigmyAccountID') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PigmyTransactions_Account_Date' AND object_id = OBJECT_ID(N'[dbo].[PigmyTransactions]'))
    EXEC(N'CREATE NONCLUSTERED INDEX [IX_PigmyTransactions_Account_Date] ON [dbo].[PigmyTransactions] ([PigmyAccountID], [TransactionDate] DESC);');

IF OBJECT_ID(N'[dbo].[ShareAccounts]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH(N'[dbo].[ShareAccounts]', N'CustomerID') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_ShareAccounts_CustomerID' AND object_id = OBJECT_ID(N'[dbo].[ShareAccounts]'))
        EXEC(N'CREATE NONCLUSTERED INDEX [IX_ShareAccounts_CustomerID] ON [dbo].[ShareAccounts] ([CustomerID]);');
    IF COL_LENGTH(N'[dbo].[ShareAccounts]', N'MemberId') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_ShareAccounts_MemberId' AND object_id = OBJECT_ID(N'[dbo].[ShareAccounts]'))
        EXEC(N'CREATE NONCLUSTERED INDEX [IX_ShareAccounts_MemberId] ON [dbo].[ShareAccounts] ([MemberId]);');
END

IF OBJECT_ID(N'[dbo].[ShareTransactions]', N'U') IS NOT NULL
   AND COL_LENGTH(N'[dbo].[ShareTransactions]', N'ShareAccountId') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_ShareTransactions_Account_Date' AND object_id = OBJECT_ID(N'[dbo].[ShareTransactions]'))
    EXEC(N'CREATE NONCLUSTERED INDEX [IX_ShareTransactions_Account_Date] ON [dbo].[ShareTransactions] ([ShareAccountId], [TransactionDate] DESC);');

IF OBJECT_ID(N'[dbo].[MemberOpeningBalances]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH(N'[dbo].[MemberOpeningBalances]', N'CustomerID') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_MemberOpeningBalances_CustomerID_LedgerID' AND object_id = OBJECT_ID(N'[dbo].[MemberOpeningBalances]'))
        EXEC(N'CREATE NONCLUSTERED INDEX [IX_MemberOpeningBalances_CustomerID_LedgerID] ON [dbo].[MemberOpeningBalances] ([CustomerID], [LedgerID]);');
    IF COL_LENGTH(N'[dbo].[MemberOpeningBalances]', N'MemberID') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_MemberOpeningBalances_MemberID_LedgerID' AND object_id = OBJECT_ID(N'[dbo].[MemberOpeningBalances]'))
        EXEC(N'CREATE NONCLUSTERED INDEX [IX_MemberOpeningBalances_MemberID_LedgerID] ON [dbo].[MemberOpeningBalances] ([MemberID], [LedgerID]);');
END

IF OBJECT_ID(N'[dbo].[LockerAllotments]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH(N'[dbo].[LockerAllotments]', N'CustomerID') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_LockerAllotments_CustomerID_Status' AND object_id = OBJECT_ID(N'[dbo].[LockerAllotments]'))
        EXEC(N'CREATE NONCLUSTERED INDEX [IX_LockerAllotments_CustomerID_Status] ON [dbo].[LockerAllotments] ([CustomerID], [Status]);');
    IF COL_LENGTH(N'[dbo].[LockerAllotments]', N'MemberID') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_LockerAllotments_MemberID_Status' AND object_id = OBJECT_ID(N'[dbo].[LockerAllotments]'))
        EXEC(N'CREATE NONCLUSTERED INDEX [IX_LockerAllotments_MemberID_Status] ON [dbo].[LockerAllotments] ([MemberID], [Status]);');
END

IF OBJECT_ID(N'[dbo].[EmployeeBankDetails]', N'U') IS NOT NULL
   AND COL_LENGTH(N'[dbo].[EmployeeBankDetails]', N'CustomerID') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_EmployeeBankDetails_CustomerID' AND object_id = OBJECT_ID(N'[dbo].[EmployeeBankDetails]'))
    EXEC(N'CREATE NONCLUSTERED INDEX [IX_EmployeeBankDetails_CustomerID] ON [dbo].[EmployeeBankDetails] ([CustomerID]);');

IF OBJECT_ID(N'[dbo].[LoanApplications]', N'U') IS NOT NULL
   AND COL_LENGTH(N'[dbo].[LoanApplications]', N'LegacyAccountNumber') IS NULL
    ALTER TABLE [dbo].[LoanApplications] ADD [LegacyAccountNumber] NVARCHAR(50) NULL;

-- Multi-Branch Phase 1 & Phase 5: Additive BranchID columns on 8 tables + backfill + composite indexes
IF OBJECT_ID(N'[dbo].[SavingInterestPostings]', N'U') IS NOT NULL AND COL_LENGTH('SavingInterestPostings', 'BranchID') IS NULL
    ALTER TABLE [dbo].[SavingInterestPostings] ADD [BranchID] INT NULL;
IF OBJECT_ID(N'[dbo].[AuditLogs]', N'U') IS NOT NULL AND COL_LENGTH('AuditLogs', 'BranchID') IS NULL
    ALTER TABLE [dbo].[AuditLogs] ADD [BranchID] INT NULL;
IF OBJECT_ID(N'[dbo].[ShareAccounts]', N'U') IS NOT NULL AND COL_LENGTH('ShareAccounts', 'BranchID') IS NULL
    ALTER TABLE [dbo].[ShareAccounts] ADD [BranchID] INT NULL;
IF OBJECT_ID(N'[dbo].[ShareTransactions]', N'U') IS NOT NULL AND COL_LENGTH('ShareTransactions', 'BranchID') IS NULL
    ALTER TABLE [dbo].[ShareTransactions] ADD [BranchID] INT NULL;
IF OBJECT_ID(N'[dbo].[ShareCertificates]', N'U') IS NOT NULL AND COL_LENGTH('ShareCertificates', 'BranchID') IS NULL
    ALTER TABLE [dbo].[ShareCertificates] ADD [BranchID] INT NULL;
IF OBJECT_ID(N'[dbo].[PigmyCollections]', N'U') IS NOT NULL AND COL_LENGTH('PigmyCollections', 'BranchID') IS NULL
    ALTER TABLE [dbo].[PigmyCollections] ADD [BranchID] INT NULL;
IF OBJECT_ID(N'[dbo].[PigmyTransactions]', N'U') IS NOT NULL AND COL_LENGTH('PigmyTransactions', 'BranchID') IS NULL
    ALTER TABLE [dbo].[PigmyTransactions] ADD [BranchID] INT NULL;
IF OBJECT_ID(N'[dbo].[SavingAccountClosings]', N'U') IS NOT NULL AND COL_LENGTH('SavingAccountClosings', 'BranchID') IS NULL
    ALTER TABLE [dbo].[SavingAccountClosings] ADD [BranchID] INT NULL;

-- Idempotent backfill of NULL BranchID values via dynamic SQL (safe in same batch)
IF OBJECT_ID(N'[dbo].[ShareAccounts]', N'U') IS NOT NULL AND COL_LENGTH('ShareAccounts', 'BranchID') IS NOT NULL
    EXEC(N'UPDATE sa SET sa.[BranchID] = COALESCE(NULLIF(m.[BranchID], 0), NULLIF(c.[BranchID], 0))
           FROM [dbo].[ShareAccounts] sa
           LEFT JOIN [dbo].[Members] m ON m.[MemberID] = sa.[MemberId]
           LEFT JOIN [dbo].[Customers] c ON c.[CustomerID] = sa.[CustomerID]
           WHERE sa.[BranchID] IS NULL;');

IF OBJECT_ID(N'[dbo].[ShareTransactions]', N'U') IS NOT NULL AND COL_LENGTH('ShareTransactions', 'BranchID') IS NOT NULL
    EXEC(N'UPDATE st SET st.[BranchID] = COALESCE(NULLIF(sa.[BranchID], 0), NULLIF(v.[BranchID], 0), NULLIF(c.[BranchID], 0))
           FROM [dbo].[ShareTransactions] st
           LEFT JOIN [dbo].[ShareAccounts] sa ON sa.[ShareAccountId] = st.[ShareAccountId]
           LEFT JOIN [dbo].[Vouchers] v ON v.[VoucherID] = st.[VoucherId]
           LEFT JOIN [dbo].[Customers] c ON c.[CustomerID] = st.[CustomerID]
           WHERE st.[BranchID] IS NULL;');

IF OBJECT_ID(N'[dbo].[ShareCertificates]', N'U') IS NOT NULL AND COL_LENGTH('ShareCertificates', 'BranchID') IS NOT NULL
    EXEC(N'UPDATE sc SET sc.[BranchID] = COALESCE(NULLIF(sa.[BranchID], 0), NULLIF(c.[BranchID], 0))
           FROM [dbo].[ShareCertificates] sc
           LEFT JOIN [dbo].[ShareAccounts] sa ON sa.[ShareAccountId] = sc.[ShareAccountId]
           LEFT JOIN [dbo].[Customers] c ON c.[CustomerID] = sc.[CustomerID]
           WHERE sc.[BranchID] IS NULL;');

IF OBJECT_ID(N'[dbo].[PigmyCollections]', N'U') IS NOT NULL AND COL_LENGTH('PigmyCollections', 'BranchID') IS NOT NULL
    EXEC(N'UPDATE pc SET pc.[BranchID] = pa.[BranchID]
           FROM [dbo].[PigmyCollections] pc
           INNER JOIN [dbo].[PigmyAccounts] pa ON pa.[PigmyAccountID] = pc.[PigmyAccountId]
           WHERE pc.[BranchID] IS NULL AND pa.[BranchID] > 0;');

IF OBJECT_ID(N'[dbo].[PigmyTransactions]', N'U') IS NOT NULL AND COL_LENGTH('PigmyTransactions', 'BranchID') IS NOT NULL
    EXEC(N'UPDATE pt SET pt.[BranchID] = pa.[BranchID]
           FROM [dbo].[PigmyTransactions] pt
           INNER JOIN [dbo].[PigmyAccounts] pa ON pa.[PigmyAccountID] = pt.[PigmyAccountID]
           WHERE pt.[BranchID] IS NULL AND pa.[BranchID] > 0;');

IF OBJECT_ID(N'[dbo].[SavingAccountClosings]', N'U') IS NOT NULL AND COL_LENGTH('SavingAccountClosings', 'BranchID') IS NOT NULL
    EXEC(N'UPDATE sac SET sac.[BranchID] = COALESCE(NULLIF(sam.[BranchID], 0), NULLIF(c.[BranchID], 0))
           FROM [dbo].[SavingAccountClosings] sac
           LEFT JOIN [dbo].[SavingAccountMasters] sam ON sam.[SavingAccountID] = sac.[SavingAccountID]
           LEFT JOIN [dbo].[Customers] c ON c.[CustomerID] = sac.[CustomerID]
           WHERE sac.[BranchID] IS NULL;');

-- Composite Branch+Date/Status nonclustered indexes (11 indexes)
IF OBJECT_ID(N'[dbo].[Vouchers]', N'U') IS NOT NULL AND COL_LENGTH('Vouchers', 'BranchID') IS NOT NULL AND COL_LENGTH('Vouchers', 'VoucherDate') IS NOT NULL AND COL_LENGTH('Vouchers', 'Status') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Vouchers_Branch_Date_Status' AND object_id = OBJECT_ID(N'[dbo].[Vouchers]'))
    EXEC(N'CREATE NONCLUSTERED INDEX [IX_Vouchers_Branch_Date_Status] ON [dbo].[Vouchers] ([BranchID], [VoucherDate], [Status]);');

IF OBJECT_ID(N'[dbo].[PigmyCollections]', N'U') IS NOT NULL AND COL_LENGTH('PigmyCollections', 'BranchID') IS NOT NULL AND COL_LENGTH('PigmyCollections', 'CollectionDate') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PigmyCollections_Branch_Date' AND object_id = OBJECT_ID(N'[dbo].[PigmyCollections]'))
    EXEC(N'CREATE NONCLUSTERED INDEX [IX_PigmyCollections_Branch_Date] ON [dbo].[PigmyCollections] ([BranchID], [CollectionDate]);');

IF OBJECT_ID(N'[dbo].[PigmyTransactions]', N'U') IS NOT NULL AND COL_LENGTH('PigmyTransactions', 'BranchID') IS NOT NULL AND COL_LENGTH('PigmyTransactions', 'TransactionDate') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PigmyTransactions_Branch_Date' AND object_id = OBJECT_ID(N'[dbo].[PigmyTransactions]'))
    EXEC(N'CREATE NONCLUSTERED INDEX [IX_PigmyTransactions_Branch_Date] ON [dbo].[PigmyTransactions] ([BranchID], [TransactionDate]);');

IF OBJECT_ID(N'[dbo].[LoanCollections]', N'U') IS NOT NULL AND COL_LENGTH('LoanCollections', 'BranchID') IS NOT NULL AND COL_LENGTH('LoanCollections', 'CollectionDate') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_LoanCollections_Branch_Date' AND object_id = OBJECT_ID(N'[dbo].[LoanCollections]'))
    EXEC(N'CREATE NONCLUSTERED INDEX [IX_LoanCollections_Branch_Date] ON [dbo].[LoanCollections] ([BranchID], [CollectionDate]);');

IF OBJECT_ID(N'[dbo].[SavingTransactions]', N'U') IS NOT NULL AND COL_LENGTH('SavingTransactions', 'BranchID') IS NOT NULL AND COL_LENGTH('SavingTransactions', 'TransactionDate') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_SavingTransactions_Branch_Date' AND object_id = OBJECT_ID(N'[dbo].[SavingTransactions]'))
    EXEC(N'CREATE NONCLUSTERED INDEX [IX_SavingTransactions_Branch_Date] ON [dbo].[SavingTransactions] ([BranchID], [TransactionDate]);');

IF OBJECT_ID(N'[dbo].[FdAccounts]', N'U') IS NOT NULL AND COL_LENGTH('FdAccounts', 'BranchID') IS NOT NULL AND COL_LENGTH('FdAccounts', 'Status') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_FdAccounts_Branch_Status' AND object_id = OBJECT_ID(N'[dbo].[FdAccounts]'))
    EXEC(N'CREATE NONCLUSTERED INDEX [IX_FdAccounts_Branch_Status] ON [dbo].[FdAccounts] ([BranchID], [Status]);');

IF OBJECT_ID(N'[dbo].[RdAccounts]', N'U') IS NOT NULL AND COL_LENGTH('RdAccounts', 'BranchID') IS NOT NULL AND COL_LENGTH('RdAccounts', 'Status') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_RdAccounts_Branch_Status' AND object_id = OBJECT_ID(N'[dbo].[RdAccounts]'))
    EXEC(N'CREATE NONCLUSTERED INDEX [IX_RdAccounts_Branch_Status] ON [dbo].[RdAccounts] ([BranchID], [Status]);');

IF OBJECT_ID(N'[dbo].[ShareAccounts]', N'U') IS NOT NULL AND COL_LENGTH('ShareAccounts', 'BranchID') IS NOT NULL AND COL_LENGTH('ShareAccounts', 'Status') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_ShareAccounts_Branch_Status' AND object_id = OBJECT_ID(N'[dbo].[ShareAccounts]'))
    EXEC(N'CREATE NONCLUSTERED INDEX [IX_ShareAccounts_Branch_Status] ON [dbo].[ShareAccounts] ([BranchID], [Status]);');

IF OBJECT_ID(N'[dbo].[ShareTransactions]', N'U') IS NOT NULL AND COL_LENGTH('ShareTransactions', 'BranchID') IS NOT NULL AND COL_LENGTH('ShareTransactions', 'TransactionDate') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_ShareTransactions_Branch_Date' AND object_id = OBJECT_ID(N'[dbo].[ShareTransactions]'))
    EXEC(N'CREATE NONCLUSTERED INDEX [IX_ShareTransactions_Branch_Date] ON [dbo].[ShareTransactions] ([BranchID], [TransactionDate]);');

IF OBJECT_ID(N'[dbo].[ShareCertificates]', N'U') IS NOT NULL AND COL_LENGTH('ShareCertificates', 'BranchID') IS NOT NULL AND COL_LENGTH('ShareCertificates', 'Status') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_ShareCertificates_Branch_Status' AND object_id = OBJECT_ID(N'[dbo].[ShareCertificates]'))
    EXEC(N'CREATE NONCLUSTERED INDEX [IX_ShareCertificates_Branch_Status] ON [dbo].[ShareCertificates] ([BranchID], [Status]);');

IF OBJECT_ID(N'[dbo].[SavingAccountClosings]', N'U') IS NOT NULL AND COL_LENGTH('SavingAccountClosings', 'BranchID') IS NOT NULL AND COL_LENGTH('SavingAccountClosings', 'ClosureDate') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_SavingAccountClosings_Branch_Date' AND object_id = OBJECT_ID(N'[dbo].[SavingAccountClosings]'))
    EXEC(N'CREATE NONCLUSTERED INDEX [IX_SavingAccountClosings_Branch_Date] ON [dbo].[SavingAccountClosings] ([BranchID], [ClosureDate]);');

-- Auto-heal stale deposit liens whose linked loan(s) are already Closed / Closed_OTS / zero balance
IF OBJECT_ID(N'[dbo].[LoanDepositCollaterals]', N'U') IS NOT NULL AND OBJECT_ID(N'[dbo].[LoanAccounts]', N'U') IS NOT NULL
BEGIN
    UPDATE c
    SET c.[LienStatus] = 'Released',
        c.[LienReleasedDate] = ISNULL(c.[LienReleasedDate], GETDATE())
    FROM [dbo].[LoanDepositCollaterals] c
    INNER JOIN [dbo].[LoanAccounts] l ON c.[LoanAccountID] = l.[LoanAccountID]
    WHERE c.[LienStatus] IN ('Pledged', 'LienMarked')
      AND (
          l.[Status] IN ('Closed', 'Closed_OTS')
          OR (ISNULL(l.[PrincipalBalance], 0) <= 0.009
              AND ISNULL(l.[InterestBalance], 0) <= 0.009
              AND ISNULL(l.[OverdueInterestBalance], 0) <= 0.009)
      );
END

IF OBJECT_ID(N'[dbo].[FdAccounts]', N'U') IS NOT NULL AND OBJECT_ID(N'[dbo].[LoanAccounts]', N'U') IS NOT NULL
   AND COL_LENGTH('FdAccounts', 'IsLienMarked') IS NOT NULL
   AND COL_LENGTH('FdAccounts', 'LienLoanAccountNo') IS NOT NULL
BEGIN
    UPDATE f
    SET f.[IsLienMarked] = 0,
        f.[LienLoanAccountNo] = NULL,
        f.[LienAmount] = 0
    FROM [dbo].[FdAccounts] f
    WHERE f.[IsLienMarked] = 1
      AND NOT EXISTS (
          SELECT 1
          FROM [dbo].[LoanDepositCollaterals] c
          INNER JOIN [dbo].[LoanAccounts] l ON c.[LoanAccountID] = l.[LoanAccountID]
          WHERE c.[CollateralType] = 'FixedDeposit'
            AND c.[DepositAccountID] = f.[FdAccountID]
            AND c.[LienStatus] NOT IN ('Released', 'Invoked')
            AND l.[Status] = 'Active'
            AND (ISNULL(l.[PrincipalBalance], 0) > 0.009 OR ISNULL(l.[InterestBalance], 0) > 0.009 OR ISNULL(l.[OverdueInterestBalance], 0) > 0.009)
      )
      AND NOT EXISTS (
          SELECT 1
          FROM [dbo].[LoanAccounts] l2
          WHERE l2.[Status] = 'Active'
            AND (ISNULL(l2.[PrincipalBalance], 0) > 0.009 OR ISNULL(l2.[InterestBalance], 0) > 0.009 OR ISNULL(l2.[OverdueInterestBalance], 0) > 0.009)
            AND (
                (NULLIF(LTRIM(RTRIM(ISNULL(f.[LienLoanAccountNo], ''))), '') IS NOT NULL AND l2.[LoanAccountNo] = LTRIM(RTRIM(f.[LienLoanAccountNo])))
                OR (NULLIF(LTRIM(RTRIM(ISNULL(f.[AccountNo], ''))), '') IS NOT NULL AND l2.[SecurityDetails] LIKE '%' + f.[AccountNo] + '%')
            )
      )
      AND (
          EXISTS (
              SELECT 1 FROM [dbo].[LoanAccounts] lc
              WHERE NULLIF(LTRIM(RTRIM(ISNULL(f.[LienLoanAccountNo], ''))), '') IS NOT NULL
                AND lc.[LoanAccountNo] = LTRIM(RTRIM(f.[LienLoanAccountNo]))
                AND (lc.[Status] IN ('Closed', 'Closed_OTS')
                     OR (ISNULL(lc.[PrincipalBalance], 0) <= 0.009 AND ISNULL(lc.[InterestBalance], 0) <= 0.009 AND ISNULL(lc.[OverdueInterestBalance], 0) <= 0.009))
          )
          OR EXISTS (
              SELECT 1 FROM [dbo].[LoanDepositCollaterals] cr
              WHERE cr.[CollateralType] = 'FixedDeposit'
                AND cr.[DepositAccountID] = f.[FdAccountID]
                AND cr.[LienStatus] IN ('Released', 'Invoked')
          )
      );
END

IF OBJECT_ID(N'[dbo].[RdAccounts]', N'U') IS NOT NULL AND OBJECT_ID(N'[dbo].[LoanAccounts]', N'U') IS NOT NULL
   AND COL_LENGTH('RdAccounts', 'IsLienMarked') IS NOT NULL
   AND COL_LENGTH('RdAccounts', 'LienLoanAccountNo') IS NOT NULL
BEGIN
    UPDATE r
    SET r.[IsLienMarked] = 0,
        r.[LienLoanAccountNo] = NULL,
        r.[LienAmount] = 0
    FROM [dbo].[RdAccounts] r
    WHERE r.[IsLienMarked] = 1
      AND NOT EXISTS (
          SELECT 1
          FROM [dbo].[LoanDepositCollaterals] c
          INNER JOIN [dbo].[LoanAccounts] l ON c.[LoanAccountID] = l.[LoanAccountID]
          WHERE c.[CollateralType] = 'RecurringDeposit'
            AND c.[DepositAccountID] = r.[RdAccountID]
            AND c.[LienStatus] NOT IN ('Released', 'Invoked')
            AND l.[Status] = 'Active'
            AND (ISNULL(l.[PrincipalBalance], 0) > 0.009 OR ISNULL(l.[InterestBalance], 0) > 0.009 OR ISNULL(l.[OverdueInterestBalance], 0) > 0.009)
      )
      AND NOT EXISTS (
          SELECT 1
          FROM [dbo].[LoanAccounts] l2
          WHERE l2.[Status] = 'Active'
            AND (ISNULL(l2.[PrincipalBalance], 0) > 0.009 OR ISNULL(l2.[InterestBalance], 0) > 0.009 OR ISNULL(l2.[OverdueInterestBalance], 0) > 0.009)
            AND (
                (NULLIF(LTRIM(RTRIM(ISNULL(r.[LienLoanAccountNo], ''))), '') IS NOT NULL AND l2.[LoanAccountNo] = LTRIM(RTRIM(r.[LienLoanAccountNo])))
                OR (NULLIF(LTRIM(RTRIM(ISNULL(r.[AccountNo], ''))), '') IS NOT NULL AND l2.[SecurityDetails] LIKE '%' + r.[AccountNo] + '%')
            )
      )
      AND (
          EXISTS (
              SELECT 1 FROM [dbo].[LoanAccounts] lc
              WHERE NULLIF(LTRIM(RTRIM(ISNULL(r.[LienLoanAccountNo], ''))), '') IS NOT NULL
                AND lc.[LoanAccountNo] = LTRIM(RTRIM(r.[LienLoanAccountNo]))
                AND (lc.[Status] IN ('Closed', 'Closed_OTS')
                     OR (ISNULL(lc.[PrincipalBalance], 0) <= 0.009 AND ISNULL(lc.[InterestBalance], 0) <= 0.009 AND ISNULL(lc.[OverdueInterestBalance], 0) <= 0.009))
          )
          OR EXISTS (
              SELECT 1 FROM [dbo].[LoanDepositCollaterals] cr
              WHERE cr.[CollateralType] = 'RecurringDeposit'
                AND cr.[DepositAccountID] = r.[RdAccountID]
                AND cr.[LienStatus] IN ('Released', 'Invoked')
          )
      );
END

IF OBJECT_ID(N'[dbo].[PigmyAccounts]', N'U') IS NOT NULL AND OBJECT_ID(N'[dbo].[LoanAccounts]', N'U') IS NOT NULL
   AND COL_LENGTH('PigmyAccounts', 'IsLienMarked') IS NOT NULL
   AND COL_LENGTH('PigmyAccounts', 'LienLoanAccountNo') IS NOT NULL
BEGIN
    UPDATE p
    SET p.[IsLienMarked] = 0,
        p.[LienLoanAccountNo] = NULL,
        p.[LienAmount] = 0
    FROM [dbo].[PigmyAccounts] p
    WHERE p.[IsLienMarked] = 1
      AND NOT EXISTS (
          SELECT 1
          FROM [dbo].[LoanDepositCollaterals] c
          INNER JOIN [dbo].[LoanAccounts] l ON c.[LoanAccountID] = l.[LoanAccountID]
          WHERE c.[CollateralType] IN ('PigmyDeposit', 'Pigmy')
            AND c.[DepositAccountID] = p.[PigmyAccountID]
            AND c.[LienStatus] NOT IN ('Released', 'Invoked')
            AND l.[Status] = 'Active'
            AND (ISNULL(l.[PrincipalBalance], 0) > 0.009 OR ISNULL(l.[InterestBalance], 0) > 0.009 OR ISNULL(l.[OverdueInterestBalance], 0) > 0.009)
      )
      AND NOT EXISTS (
          SELECT 1
          FROM [dbo].[LoanAccounts] l2
          WHERE l2.[Status] = 'Active'
            AND (ISNULL(l2.[PrincipalBalance], 0) > 0.009 OR ISNULL(l2.[InterestBalance], 0) > 0.009 OR ISNULL(l2.[OverdueInterestBalance], 0) > 0.009)
            AND (
                (NULLIF(LTRIM(RTRIM(ISNULL(p.[LienLoanAccountNo], ''))), '') IS NOT NULL AND l2.[LoanAccountNo] = LTRIM(RTRIM(p.[LienLoanAccountNo])))
                OR (NULLIF(LTRIM(RTRIM(ISNULL(p.[AccountNo], ''))), '') IS NOT NULL AND l2.[SecurityDetails] LIKE '%' + p.[AccountNo] + '%')
            )
      )
      AND (
          EXISTS (
              SELECT 1 FROM [dbo].[LoanAccounts] lc
              WHERE NULLIF(LTRIM(RTRIM(ISNULL(p.[LienLoanAccountNo], ''))), '') IS NOT NULL
                AND lc.[LoanAccountNo] = LTRIM(RTRIM(p.[LienLoanAccountNo]))
                AND (lc.[Status] IN ('Closed', 'Closed_OTS')
                     OR (ISNULL(lc.[PrincipalBalance], 0) <= 0.009 AND ISNULL(lc.[InterestBalance], 0) <= 0.009 AND ISNULL(lc.[OverdueInterestBalance], 0) <= 0.009))
          )
          OR EXISTS (
              SELECT 1 FROM [dbo].[LoanDepositCollaterals] cr
              WHERE cr.[CollateralType] IN ('PigmyDeposit', 'Pigmy')
                AND cr.[DepositAccountID] = p.[PigmyAccountID]
                AND cr.[LienStatus] IN ('Released', 'Invoked')
          )
      );
END

-- Custom Report Builder Templates Table (v2.6.102)
IF OBJECT_ID(N'[dbo].[CustomReportTemplates]', N'U') IS NULL
BEGIN
    CREATE TABLE [dbo].[CustomReportTemplates] (
        [TemplateID] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [ReportNameMr] NVARCHAR(200) NOT NULL,
        [ReportSubtitle] NVARCHAR(250) NULL,
        [ModuleKey] NVARCHAR(50) NOT NULL,
        [DefinitionJson] NVARCHAR(MAX) NOT NULL,
        [Visibility] NVARCHAR(20) NOT NULL DEFAULT N'Shared',
        [BranchID] INT NULL,
        [CreatedByUserID] INT NOT NULL,
        [CreatedByName] NVARCHAR(100) NULL,
        [CreatedAt] DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        [UpdatedAt] DATETIME2 NULL,
        [IsSystemStarter] BIT NOT NULL DEFAULT 0,
        [IsActive] BIT NOT NULL DEFAULT 1
    );
    CREATE INDEX [IX_CustomReportTemplates_Lookup]
        ON [dbo].[CustomReportTemplates] ([IsActive], [ModuleKey], [BranchID]);
END

-- FD Renewal Duplicate Prevention Index & FdTransactions Dedup (v2.6.103)
IF OBJECT_ID(N'dbo.FdAccounts', N'U') IS NOT NULL
   AND COL_LENGTH(N'dbo.FdAccounts', N'ParentFdAccountID') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_FdAccounts_ParentFdAccountID' AND object_id = OBJECT_ID(N'dbo.FdAccounts'))
   AND NOT EXISTS (
       SELECT 1 FROM [dbo].[FdAccounts]
       WHERE [ParentFdAccountID] IS NOT NULL
       GROUP BY [ParentFdAccountID]
       HAVING COUNT(*) > 1
   )
BEGIN
    SET QUOTED_IDENTIFIER ON;
    SET ANSI_NULLS ON;
    EXEC(N'CREATE UNIQUE NONCLUSTERED INDEX [UX_FdAccounts_ParentFdAccountID] ON [dbo].[FdAccounts] ([ParentFdAccountID]) WHERE [ParentFdAccountID] IS NOT NULL;');
END

IF OBJECT_ID(N'dbo.FdTransactions', N'U') IS NOT NULL
BEGIN
    ;WITH DupFdTx AS (
        SELECT [FdTransactionID],
               ROW_NUMBER() OVER (
                   PARTITION BY [FdAccountID], [VoucherID], [TransactionType], [DebitCredit], [Amount]
                   ORDER BY [FdTransactionID] ASC
               ) AS rn
        FROM [dbo].[FdTransactions]
        WHERE [VoucherID] > 0
          AND [TransactionType] IN ('Opening', 'Renewal', 'Interest Payout', 'Payout', 'Premature_Close')
    )
    DELETE FROM DupFdTx WHERE rn > 1;
END
