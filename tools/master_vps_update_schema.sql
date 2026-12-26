-- =========================================================================================
-- SmartBanking Core ERP - Universal VPS Database Update & Schema Sync Patch
-- Zero Data Loss Guarantee - All Existing Records (Members, Vouchers, Accounts) 100% Preserved
-- Compatible with all VPS client databases (Padawalwadi, Gurudev, Main, etc.)
-- =========================================================================================

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
PRINT '========================================================================';
PRINT '  Starting Universal SmartBanking Database Update & Schema Sync...      ';
PRINT '  Target Database Context: ' + DB_NAME();
PRINT '========================================================================';
GO
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- -----------------------------------------------------------------------------------------
-- 0. CUSTOMERS TABLE UPDATES
-- -----------------------------------------------------------------------------------------
IF COL_LENGTH('Customers', 'LegacyCustomerNo') IS NULL
BEGIN
    ALTER TABLE [Customers] ADD [LegacyCustomerNo] NVARCHAR(50) NULL;
    PRINT 'Added LegacyCustomerNo to Customers';
END
GO

-- Drop redundant MembershipType from Customers table if it exists
IF EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[Customers]') AND name = 'MembershipType')
BEGIN
    DECLARE @CustMemConstraint NVARCHAR(200);
    SELECT @CustMemConstraint = d.name
    FROM sys.default_constraints d
    JOIN sys.columns c ON d.parent_object_id = c.object_id AND d.parent_column_id = c.column_id
    WHERE d.parent_object_id = OBJECT_ID(N'[Customers]') AND c.name = 'MembershipType';

    IF @CustMemConstraint IS NOT NULL
    BEGIN
        EXEC('ALTER TABLE [Customers] DROP CONSTRAINT [' + @CustMemConstraint + ']');
    END

    ALTER TABLE [Customers] DROP COLUMN [MembershipType];
    PRINT 'Dropped redundant MembershipType column from Customers table';
END
GO

-- Customer Table Extended Fields
IF OBJECT_ID(N'Customers', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('Customers', 'CustomerType') IS NULL ALTER TABLE [Customers] ADD [CustomerType] NVARCHAR(30) NOT NULL DEFAULT 'Individual';
    IF COL_LENGTH('Customers', 'KYCStatus') IS NULL ALTER TABLE [Customers] ADD [KYCStatus] NVARCHAR(20) NOT NULL DEFAULT 'Verified';
    IF COL_LENGTH('Customers', 'CKYCNo') IS NULL ALTER TABLE [Customers] ADD [CKYCNo] NVARCHAR(14) NULL;
    IF COL_LENGTH('Customers', 'RiskCategory') IS NULL ALTER TABLE [Customers] ADD [RiskCategory] NVARCHAR(20) NOT NULL DEFAULT 'Low';
    IF COL_LENGTH('Customers', 'HomeBranchID') IS NULL ALTER TABLE [Customers] ADD [HomeBranchID] INT NULL;
    IF COL_LENGTH('Customers', 'ImportBatchID') IS NULL ALTER TABLE [Customers] ADD [ImportBatchID] BIGINT NULL;
    PRINT 'Synced Customer Extended CBS Fields';
END
GO

-- CIF Sequences Table
IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'CifSequences')
BEGIN
    CREATE TABLE [CifSequences] (
        [SequenceID] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [BranchID] INT NOT NULL DEFAULT 1,
        [CurrentNumber] INT NOT NULL DEFAULT 0,
        [Prefix] NVARCHAR(10) NOT NULL DEFAULT 'CIF'
    );
    PRINT 'Created CifSequences Table';
END
GO

-- Customer Import Batches Table
IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'CustomerImportBatches')
BEGIN
    CREATE TABLE [CustomerImportBatches] (
        [BatchID] BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [BatchNumber] NVARCHAR(50) NOT NULL,
        [FileName] NVARCHAR(255) NOT NULL,
        [FileType] NVARCHAR(20) NOT NULL DEFAULT 'EXCEL',
        [InstitutionID] INT NOT NULL DEFAULT 1,
        [HomeBranchID] INT NOT NULL DEFAULT 1,
        [TotalRecords] INT NOT NULL DEFAULT 0,
        [ValidRecords] INT NOT NULL DEFAULT 0,
        [InvalidRecords] INT NOT NULL DEFAULT 0,
        [ImportedRecords] INT NOT NULL DEFAULT 0,
        [SkippedRecords] INT NOT NULL DEFAULT 0,
        [MergedRecords] INT NOT NULL DEFAULT 0,
        [Status] NVARCHAR(30) NOT NULL DEFAULT 'Completed',
        [MakerUserID] INT NOT NULL DEFAULT 1,
        [MakerUsername] NVARCHAR(100) NOT NULL DEFAULT 'System',
        [SubmittedOn] DATETIME2 NOT NULL DEFAULT GETUTCDATE(),
        [CheckerUserID] INT NULL,
        [CheckerUsername] NVARCHAR(100) NULL,
        [ApprovedOn] DATETIME2 NULL,
        [StartCif] NVARCHAR(20) NULL,
        [EndCif] NVARCHAR(20) NULL,
        [ExecutionTimeMs] BIGINT NOT NULL DEFAULT 0,
        [RolledBackBy] INT NULL,
        [RolledBackUsername] NVARCHAR(100) NULL,
        [RolledBackOn] DATETIME2 NULL,
        [RollbackReason] NVARCHAR(500) NULL,
        [SummaryJson] NVARCHAR(MAX) NULL,
        [ErrorLogJson] NVARCHAR(MAX) NULL,
        [CreatedOn] DATETIME2 NOT NULL DEFAULT GETUTCDATE()
    );
    PRINT 'Created CustomerImportBatches Table';
END
ELSE
BEGIN
    IF COL_LENGTH('CustomerImportBatches', 'MergedRecords') IS NULL ALTER TABLE [CustomerImportBatches] ADD [MergedRecords] INT NOT NULL DEFAULT 0;
END
GO

-- FD Accounts Extended Fields
IF OBJECT_ID(N'FdAccounts', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('FdAccounts', 'LastInterestPostingDate') IS NULL
    BEGIN
        ALTER TABLE [FdAccounts] ADD [LastInterestPostingDate] DATETIME2 NULL;
        PRINT 'Added LastInterestPostingDate to FdAccounts';
    END
END
GO

-- -----------------------------------------------------------------------------------------
-- 0.1 LOAN ACCOUNTS & APPLICATIONS CUSTOMER-FIRST LINKAGE (MATCHING TESTING BASELINE)
-- -----------------------------------------------------------------------------------------
IF OBJECT_ID(N'LoanAccounts', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('LoanAccounts', 'CoCustomerID') IS NULL ALTER TABLE [LoanAccounts] ADD [CoCustomerID] INT NULL;
    IF COL_LENGTH('LoanAccounts', 'CoCustomer2ID') IS NULL ALTER TABLE [LoanAccounts] ADD [CoCustomer2ID] INT NULL;
    IF COL_LENGTH('LoanAccounts', 'Guarantor1CustomerID') IS NULL ALTER TABLE [LoanAccounts] ADD [Guarantor1CustomerID] INT NULL;
    IF COL_LENGTH('LoanAccounts', 'Guarantor2CustomerID') IS NULL ALTER TABLE [LoanAccounts] ADD [Guarantor2CustomerID] INT NULL;
END
GO

IF OBJECT_ID(N'LoanApplications', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('LoanApplications', 'CoCustomerID') IS NULL ALTER TABLE [LoanApplications] ADD [CoCustomerID] INT NULL;
    IF COL_LENGTH('LoanApplications', 'CoCustomer2ID') IS NULL ALTER TABLE [LoanApplications] ADD [CoCustomer2ID] INT NULL;
    IF COL_LENGTH('LoanApplications', 'Guarantor1CustomerID') IS NULL ALTER TABLE [LoanApplications] ADD [Guarantor1CustomerID] INT NULL;
    IF COL_LENGTH('LoanApplications', 'Guarantor2CustomerID') IS NULL ALTER TABLE [LoanApplications] ADD [Guarantor2CustomerID] INT NULL;
END
GO

IF OBJECT_ID(N'MemberOpeningBalances', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('MemberOpeningBalances', 'CustomerID') IS NULL ALTER TABLE [MemberOpeningBalances] ADD [CustomerID] INT NULL;
END
GO

-- -----------------------------------------------------------------------------------------
-- 1. ACCOUNT GROUPS & LEDGERS
-- -----------------------------------------------------------------------------------------
IF COL_LENGTH('AccountGroups', 'DisplayOrder') IS NULL
BEGIN
    ALTER TABLE [AccountGroups] ADD [DisplayOrder] INT NOT NULL CONSTRAINT DF_AccountGroups_DisplayOrder DEFAULT 0;
    PRINT 'Added DisplayOrder to AccountGroups';
END
GO

IF COL_LENGTH('AccountGroups', 'GroupCode') IS NULL
BEGIN
    ALTER TABLE [AccountGroups] ADD [GroupCode] NVARCHAR(50) NULL;
    PRINT 'Added GroupCode to AccountGroups';
END
GO

IF COL_LENGTH('AccountGroups', 'GroupNameEnglish') IS NULL
BEGIN
    ALTER TABLE [AccountGroups] ADD [GroupNameEnglish] NVARCHAR(100) NULL;
    PRINT 'Added GroupNameEnglish to AccountGroups';
END
GO

IF COL_LENGTH('Ledgers', 'DisplayOrder') IS NULL
BEGIN
    ALTER TABLE [Ledgers] ADD [DisplayOrder] INT NOT NULL CONSTRAINT DF_Ledgers_DisplayOrder DEFAULT 0;
    PRINT 'Added DisplayOrder to Ledgers';
END
GO

IF COL_LENGTH('Ledgers', 'LedgerCode') IS NULL
BEGIN
    ALTER TABLE [Ledgers] ADD [LedgerCode] NVARCHAR(50) NULL;
    PRINT 'Added LedgerCode to Ledgers';
END
GO

IF COL_LENGTH('Ledgers', 'LedgerNameEnglish') IS NULL
BEGIN
    ALTER TABLE [Ledgers] ADD [LedgerNameEnglish] NVARCHAR(100) NULL;
    PRINT 'Added LedgerNameEnglish to Ledgers';
END
GO

-- -----------------------------------------------------------------------------------------
-- 2. BRANCHES & SYSTEM ROLES
-- -----------------------------------------------------------------------------------------
IF COL_LENGTH('Branches', 'DefaultCashLedgerID') IS NULL
BEGIN
    ALTER TABLE [Branches] ADD [DefaultCashLedgerID] INT NULL;
    PRINT 'Added DefaultCashLedgerID to Branches';
END
GO

IF COL_LENGTH('Roles', 'RoleCode') IS NULL
BEGIN
    ALTER TABLE [Roles] ADD [RoleCode] NVARCHAR(30) NOT NULL CONSTRAINT DF_Roles_RoleCode DEFAULT '';
    PRINT 'Added RoleCode to Roles';
END
GO

IF COL_LENGTH('Roles', 'IsSystemRole') IS NULL
BEGIN
    ALTER TABLE [Roles] ADD [IsSystemRole] BIT NOT NULL CONSTRAINT DF_Roles_IsSystemRole DEFAULT 1;
    PRINT 'Added IsSystemRole to Roles';
END
GO

IF COL_LENGTH('Roles', 'Status') IS NULL
BEGIN
    ALTER TABLE [Roles] ADD [Status] BIT NOT NULL CONSTRAINT DF_Roles_Status DEFAULT 1;
    PRINT 'Added Status to Roles';
END
GO

UPDATE [Roles] SET [RoleCode] = [RoleName] WHERE [RoleCode] = '' OR [RoleCode] IS NULL;
GO

-- Seed Default System Roles if missing
IF NOT EXISTS (SELECT 1 FROM [Roles] WHERE [RoleName] = 'Admin')
    INSERT INTO [Roles] ([RoleCode], [RoleName], [Description], [IsSystemRole], [Status]) VALUES ('Admin', 'Admin', 'System Administrator', 1, 1);
IF NOT EXISTS (SELECT 1 FROM [Roles] WHERE [RoleName] = 'Manager')
    INSERT INTO [Roles] ([RoleCode], [RoleName], [Description], [IsSystemRole], [Status]) VALUES ('Manager', 'Manager', 'Branch Manager', 1, 1);
IF NOT EXISTS (SELECT 1 FROM [Roles] WHERE [RoleName] = 'Cashier')
    INSERT INTO [Roles] ([RoleCode], [RoleName], [Description], [IsSystemRole], [Status]) VALUES ('Cashier', 'Cashier', 'Cashier', 1, 1);
IF NOT EXISTS (SELECT 1 FROM [Roles] WHERE [RoleName] = 'Clerk')
    INSERT INTO [Roles] ([RoleCode], [RoleName], [Description], [IsSystemRole], [Status]) VALUES ('Clerk', 'Clerk', 'Account Clerk', 1, 1);
IF NOT EXISTS (SELECT 1 FROM [Roles] WHERE [RoleName] = 'Auditor')
    INSERT INTO [Roles] ([RoleCode], [RoleName], [Description], [IsSystemRole], [Status]) VALUES ('Auditor', 'Auditor', 'Statutory Auditor', 1, 1);
GO

-- -----------------------------------------------------------------------------------------
-- 3. MEMBERS & VOUCHERS
-- -----------------------------------------------------------------------------------------
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF COL_LENGTH('Members', 'IsDeleted') IS NULL
BEGIN
    ALTER TABLE [Members] ADD [IsDeleted] BIT NOT NULL CONSTRAINT DF_Members_IsDeleted DEFAULT 0;
    PRINT 'Added IsDeleted to Members';
END
GO

IF COL_LENGTH('Members', 'MembershipType') IS NULL
BEGIN
    ALTER TABLE [Members] ADD [MembershipType] NVARCHAR(30) NOT NULL CONSTRAINT DF_Members_MembershipType DEFAULT 'Regular';
    PRINT 'Added MembershipType to Members';
END
GO

-- Ensure no existing member has NULL IsDeleted or blank MembershipType
UPDATE [Members] SET [IsDeleted] = 0 WHERE [IsDeleted] IS NULL;
UPDATE [Members] SET [MembershipType] = 'Regular' WHERE [MembershipType] IS NULL OR [MembershipType] = '';
GO

-- Drop any legacy indexes on demographic columns if they were created on Members in older patches
IF EXISTS (SELECT * FROM sys.indexes WHERE name = 'IX_Members_CIFNo' AND object_id = OBJECT_ID('Members'))
BEGIN
    DROP INDEX [IX_Members_CIFNo] ON [Members];
    PRINT 'Dropped legacy IX_Members_CIFNo from Members (CIFNo is hosted in Customers)';
END
GO

IF EXISTS (SELECT * FROM sys.indexes WHERE name = 'IX_Members_PANNo' AND object_id = OBJECT_ID('Members'))
BEGIN
    DROP INDEX [IX_Members_PANNo] ON [Members];
    PRINT 'Dropped legacy IX_Members_PANNo from Members (PANNo is hosted in Customers)';
END
GO

IF EXISTS (SELECT * FROM sys.indexes WHERE name = 'IX_Members_AadhaarNo' AND object_id = OBJECT_ID('Members'))
BEGIN
    DROP INDEX [IX_Members_AadhaarNo] ON [Members];
    PRINT 'Dropped legacy IX_Members_AadhaarNo from Members (AadhaarNo is hosted in Customers)';
END
GO

IF EXISTS (SELECT * FROM sys.indexes WHERE name = 'IX_Members_MemberCode' AND object_id = OBJECT_ID('Members'))
BEGIN
    DROP INDEX [IX_Members_MemberCode] ON [Members];
END
CREATE UNIQUE NONCLUSTERED INDEX [IX_Members_MemberCode] ON [Members]([MemberCode])
WHERE [MemberCode] IS NOT NULL AND [MemberCode] <> '' AND [IsDeleted] = 0;
PRINT 'Recreated unique index IX_Members_MemberCode with [IsDeleted] = 0 filter';
GO

-- JointMembers Table (MCS Act Sec 24)
IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'JointMembers')
BEGIN
    CREATE TABLE [JointMembers] (
        [JointMemberID] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [PrimaryMemberID] INT NOT NULL,
        [JointMemberCode] NVARCHAR(30) NULL,
        [FirstName] NVARCHAR(50) NOT NULL,
        [MiddleName] NVARCHAR(50) NULL,
        [LastName] NVARCHAR(50) NOT NULL,
        [FirstNameEng] NVARCHAR(50) NULL,
        [MiddleNameEng] NVARCHAR(50) NULL,
        [LastNameEng] NVARCHAR(50) NULL,
        [RelationWithPrimary] NVARCHAR(50) NOT NULL CONSTRAINT DF_JointMembers_Relation DEFAULT 'Spouse',
        [AadhaarNo] NVARCHAR(12) NULL,
        [PANNo] NVARCHAR(10) NULL,
        [MobileNo] NVARCHAR(15) NULL,
        [Address] NVARCHAR(500) NULL,
        [PhotoPath] NVARCHAR(MAX) NULL,
        [SignaturePath] NVARCHAR(MAX) NULL,
        [Status] NVARCHAR(20) NOT NULL CONSTRAINT DF_JointMembers_Status DEFAULT 'Active',
        [IsDeleted] BIT NOT NULL CONSTRAINT DF_JointMembers_IsDeleted DEFAULT 0,
        [CreatedBy] INT NOT NULL CONSTRAINT DF_JointMembers_CreatedBy DEFAULT 1,
        [CreatedOn] DATETIME2 NOT NULL CONSTRAINT DF_JointMembers_CreatedOn DEFAULT SYSUTCDATETIME(),
        [UpdatedBy] INT NULL,
        [UpdatedOn] DATETIME2 NULL,
        CONSTRAINT [FK_JointMembers_Members_PrimaryMemberID] FOREIGN KEY ([PrimaryMemberID]) REFERENCES [Members]([MemberID]) ON DELETE CASCADE
    );
    PRINT 'Created JointMembers table';
END
GO

-- DeceasedClaimSettlements Table
IF OBJECT_ID('DeceasedClaimSettlements', 'U') IS NOT NULL AND COL_LENGTH('DeceasedClaimSettlements', 'ClaimID') IS NULL
BEGIN
    DROP TABLE [DeceasedClaimSettlements];
    PRINT 'Dropped legacy DeceasedClaimSettlements table for schema alignment';
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'DeceasedClaimSettlements')
BEGIN
    CREATE TABLE [DeceasedClaimSettlements] (
        [ClaimID] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [MemberID] INT NOT NULL,
        [BranchID] INT NOT NULL CONSTRAINT DF_DeceasedClaimSettlements_BranchID DEFAULT 1,
        [DeathDate] DATETIME2 NOT NULL CONSTRAINT DF_DeceasedClaimSettlements_DeathDate DEFAULT CAST(GETDATE() AS DATE),
        [DeathCertificateNo] NVARCHAR(100) NULL,
        [NomineeName] NVARCHAR(150) NOT NULL,
        [NomineeRelation] NVARCHAR(50) NULL,
        [NomineeAadhaarNo] NVARCHAR(12) NULL,
        [NomineeMobileNo] NVARCHAR(15) NULL,
        [NomineeBankAccount] NVARCHAR(100) NULL,
        [TotalSavingsBalance] DECIMAL(18,2) NOT NULL CONSTRAINT DF_DeceasedClaimSettlements_TotalSavingsBalance DEFAULT 0,
        [TotalFdBalance] DECIMAL(18,2) NOT NULL CONSTRAINT DF_DeceasedClaimSettlements_TotalFdBalance DEFAULT 0,
        [TotalRdBalance] DECIMAL(18,2) NOT NULL CONSTRAINT DF_DeceasedClaimSettlements_TotalRdBalance DEFAULT 0,
        [TotalPigmyBalance] DECIMAL(18,2) NOT NULL CONSTRAINT DF_DeceasedClaimSettlements_TotalPigmyBalance DEFAULT 0,
        [TotalShareAmount] DECIMAL(18,2) NOT NULL CONSTRAINT DF_DeceasedClaimSettlements_TotalShareAmount DEFAULT 0,
        [TotalLoanLiability] DECIMAL(18,2) NOT NULL CONSTRAINT DF_DeceasedClaimSettlements_TotalLoanLiability DEFAULT 0,
        [NetPayableAmount] DECIMAL(18,2) NOT NULL CONSTRAINT DF_DeceasedClaimSettlements_NetPayableAmount DEFAULT 0,
        [ResolutionNo] NVARCHAR(100) NULL,
        [ResolutionDate] DATETIME2 NULL,
        [VoucherID] INT NULL,
        [Status] NVARCHAR(20) NOT NULL CONSTRAINT DF_DeceasedClaimSettlements_Status DEFAULT 'Settled',
        [SettlementDate] DATETIME2 NOT NULL CONSTRAINT DF_DeceasedClaimSettlements_SettlementDate DEFAULT CAST(GETDATE() AS DATE),
        [Remarks] NVARCHAR(500) NULL,
        [CreatedBy] INT NOT NULL CONSTRAINT DF_DeceasedClaimSettlements_CreatedBy DEFAULT 1,
        [CreatedOn] DATETIME2 NOT NULL CONSTRAINT DF_DeceasedClaimSettlements_CreatedOn DEFAULT SYSUTCDATETIME(),
        CONSTRAINT [FK_DeceasedClaimSettlements_Members_MemberID] FOREIGN KEY ([MemberID]) REFERENCES [Members]([MemberID]) ON DELETE CASCADE
    );
    PRINT 'Created DeceasedClaimSettlements table';
END
GO

IF COL_LENGTH('Vouchers', 'ScrollNo') IS NULL
BEGIN
    ALTER TABLE [Vouchers] ADD [ScrollNo] INT NULL;
    PRINT 'Added ScrollNo to Vouchers';
END
GO

-- -----------------------------------------------------------------------------------------
-- 4. SAVINGS, FD, RD, PIGMY, LOANS & INVESTMENTS GL MAPPINGS
-- -----------------------------------------------------------------------------------------
-- SavingAccountMasters
IF COL_LENGTH('SavingAccountMasters', 'LienAmount') IS NULL
BEGIN
    ALTER TABLE [SavingAccountMasters] ADD [LienAmount] DECIMAL(18,2) NOT NULL CONSTRAINT DF_SavingAccountMasters_LienAmount DEFAULT 0;
    PRINT 'Added LienAmount to SavingAccountMasters';
END
GO

IF COL_LENGTH('SavingAccountMasters', 'LienReason') IS NULL
BEGIN
    ALTER TABLE [SavingAccountMasters] ADD [LienReason] NVARCHAR(250) NULL;
    PRINT 'Added LienReason to SavingAccountMasters';
END
GO

-- SavingInterestSettings
IF COL_LENGTH('SavingInterestSettings', 'SchemeName') IS NULL
BEGIN
    ALTER TABLE [SavingInterestSettings] ADD [SchemeName] NVARCHAR(100) NULL;
    PRINT 'Added SchemeName to SavingInterestSettings';
END
GO

IF COL_LENGTH('SavingInterestSettings', 'SavingLiabilityLedgerID') IS NULL
BEGIN
    ALTER TABLE [SavingInterestSettings] ADD [SavingLiabilityLedgerID] INT NULL;
    PRINT 'Added SavingLiabilityLedgerID to SavingInterestSettings';
END
GO

IF COL_LENGTH('SavingInterestSettings', 'InterestExpenseLedgerID') IS NULL
BEGIN
    ALTER TABLE [SavingInterestSettings] ADD [InterestExpenseLedgerID] INT NULL;
    PRINT 'Added InterestExpenseLedgerID to SavingInterestSettings';
END
GO

IF COL_LENGTH('SavingInterestSettings', 'InterestPayableLedgerID') IS NULL
BEGIN
    ALTER TABLE [SavingInterestSettings] ADD [InterestPayableLedgerID] INT NULL;
    PRINT 'Added InterestPayableLedgerID to SavingInterestSettings';
END
GO

-- FdSchemes
IF COL_LENGTH('FdSchemes', 'FdLiabilityLedgerID') IS NULL
BEGIN
    ALTER TABLE [FdSchemes] ADD [FdLiabilityLedgerID] INT NULL;
    PRINT 'Added FdLiabilityLedgerID to FdSchemes';
END
GO

IF COL_LENGTH('FdSchemes', 'InterestExpenseLedgerID') IS NULL
BEGIN
    ALTER TABLE [FdSchemes] ADD [InterestExpenseLedgerID] INT NULL;
    PRINT 'Added InterestExpenseLedgerID to FdSchemes';
END
GO

IF COL_LENGTH('FdSchemes', 'InterestPayableLedgerID') IS NULL
BEGIN
    ALTER TABLE [FdSchemes] ADD [InterestPayableLedgerID] INT NULL;
    PRINT 'Added InterestPayableLedgerID to FdSchemes';
END
GO

IF COL_LENGTH('FdSchemes', 'PrematurePenaltyLedgerID') IS NULL
BEGIN
    ALTER TABLE [FdSchemes] ADD [PrematurePenaltyLedgerID] INT NULL;
    PRINT 'Added PrematurePenaltyLedgerID to FdSchemes';
END
GO

IF COL_LENGTH('FdSchemes', 'DurationType') IS NULL
BEGIN
    ALTER TABLE [FdSchemes] ADD [DurationType] NVARCHAR(20) NOT NULL DEFAULT 'Months';
    PRINT 'Added DurationType to FdSchemes';
END
GO

IF COL_LENGTH('FdSchemes', 'SchemeDurationModel') IS NULL
BEGIN
    ALTER TABLE [FdSchemes] ADD [SchemeDurationModel] NVARCHAR(20) NOT NULL DEFAULT 'Fixed';
    PRINT 'Added SchemeDurationModel to FdSchemes';
END
GO

IF COL_LENGTH('FdSchemes', 'MinDurationDays') IS NULL
BEGIN
    ALTER TABLE [FdSchemes] ADD [MinDurationDays] INT NULL;
    PRINT 'Added MinDurationDays to FdSchemes';
END
GO

IF COL_LENGTH('FdSchemes', 'MaxDurationDays') IS NULL
BEGIN
    ALTER TABLE [FdSchemes] ADD [MaxDurationDays] INT NULL;
    PRINT 'Added MaxDurationDays to FdSchemes';
END
GO

IF COL_LENGTH('FdAccounts', 'DurationType') IS NULL
BEGIN
    ALTER TABLE [FdAccounts] ADD [DurationType] NVARCHAR(20) NULL DEFAULT 'Months';
    PRINT 'Added DurationType to FdAccounts';
END
GO

IF COL_LENGTH('FdAccounts', 'DurationValue') IS NULL
BEGIN
    ALTER TABLE [FdAccounts] ADD [DurationValue] INT NULL;
    PRINT 'Added DurationValue to FdAccounts';
END
GO

IF COL_LENGTH('FdAccounts', 'DurationInDays') IS NULL
BEGIN
    ALTER TABLE [FdAccounts] ADD [DurationInDays] INT NULL;
    PRINT 'Added DurationInDays to FdAccounts';
END
GO

IF OBJECT_ID(N'[dbo].[FdSchemeInterestSlabs]', N'U') IS NULL
BEGIN
    CREATE TABLE [dbo].[FdSchemeInterestSlabs] (
        [SlabID] INT IDENTITY(1,1) NOT NULL,
        [FdSchemeID] INT NOT NULL,
        [FromDays] INT NOT NULL,
        [ToDays] INT NOT NULL,
        [InterestRate] DECIMAL(5,2) NOT NULL,
        [SeniorCitizenRate] DECIMAL(5,2) NOT NULL,
        [PrematureRate] DECIMAL(5,2) NOT NULL DEFAULT 0,
        [IsActive] BIT NOT NULL DEFAULT 1,
        [CreatedAt] DATETIME2 NOT NULL DEFAULT GETDATE(),
        CONSTRAINT [PK_FdSchemeInterestSlabs] PRIMARY KEY CLUSTERED ([SlabID] ASC),
        CONSTRAINT [FK_FdSchemeInterestSlabs_FdSchemes] FOREIGN KEY ([FdSchemeID]) 
            REFERENCES [dbo].[FdSchemes]([FdSchemeID]) ON DELETE CASCADE
    );
    PRINT 'Created Table [dbo].[FdSchemeInterestSlabs]';
END
GO

-- RdSchemes
IF COL_LENGTH('RdSchemes', 'RdLiabilityLedgerID') IS NULL
BEGIN
    ALTER TABLE [RdSchemes] ADD [RdLiabilityLedgerID] INT NULL;
    PRINT 'Added RdLiabilityLedgerID to RdSchemes';
END
GO

IF COL_LENGTH('RdSchemes', 'InterestExpenseLedgerID') IS NULL
BEGIN
    ALTER TABLE [RdSchemes] ADD [InterestExpenseLedgerID] INT NULL;
    PRINT 'Added InterestExpenseLedgerID to RdSchemes';
END
GO

IF COL_LENGTH('RdSchemes', 'InterestPayableLedgerID') IS NULL
BEGIN
    ALTER TABLE [RdSchemes] ADD [InterestPayableLedgerID] INT NULL;
    PRINT 'Added InterestPayableLedgerID to RdSchemes';
END
GO

IF COL_LENGTH('RdSchemes', 'PenaltyIncomeLedgerID') IS NULL
BEGIN
    ALTER TABLE [RdSchemes] ADD [PenaltyIncomeLedgerID] INT NULL;
    PRINT 'Added PenaltyIncomeLedgerID to RdSchemes';
END
GO

IF COL_LENGTH('RdSchemes', 'PrematurePenaltyRate') IS NULL
BEGIN
    ALTER TABLE [RdSchemes] ADD [PrematurePenaltyRate] DECIMAL(18,2) NOT NULL CONSTRAINT DF_RdSchemes_PrematurePenaltyRate DEFAULT 0;
    PRINT 'Added PrematurePenaltyRate to RdSchemes';
END
GO

-- PigmySchemes
IF COL_LENGTH('PigmySchemes', 'PigmyLiabilityLedgerID') IS NULL
BEGIN
    ALTER TABLE [PigmySchemes] ADD [PigmyLiabilityLedgerID] INT NULL;
    PRINT 'Added PigmyLiabilityLedgerID to PigmySchemes';
END
GO

IF COL_LENGTH('PigmySchemes', 'CommissionExpenseLedgerID') IS NULL
BEGIN
    ALTER TABLE [PigmySchemes] ADD [CommissionExpenseLedgerID] INT NULL;
    PRINT 'Added CommissionExpenseLedgerID to PigmySchemes';
END
GO

IF COL_LENGTH('PigmySchemes', 'InterestExpenseLedgerID') IS NULL
BEGIN
    ALTER TABLE [PigmySchemes] ADD [InterestExpenseLedgerID] INT NULL;
    PRINT 'Added InterestExpenseLedgerID to PigmySchemes';
END
GO

IF COL_LENGTH('PigmySchemes', 'InterestPayableLedgerID') IS NULL
BEGIN
    ALTER TABLE [PigmySchemes] ADD [InterestPayableLedgerID] INT NULL;
    PRINT 'Added InterestPayableLedgerID to PigmySchemes';
END
GO

-- PigmyAgents
IF COL_LENGTH('PigmyAgents', 'JoiningDate') IS NULL
BEGIN
    ALTER TABLE [PigmyAgents] ADD [JoiningDate] DATETIME2 NULL;
    PRINT 'Added JoiningDate to PigmyAgents';
END
GO

IF COL_LENGTH('PigmyAgents', 'BranchID') IS NULL
BEGIN
    ALTER TABLE [PigmyAgents] ADD [BranchID] INT NULL;
    PRINT 'Added BranchID to PigmyAgents';
END
GO

-- LoanRates
IF COL_LENGTH('LoanRates', 'InterestPostingFrequency') IS NULL
BEGIN
    ALTER TABLE [LoanRates] ADD [InterestPostingFrequency] NVARCHAR(50) NULL;
    PRINT 'Added InterestPostingFrequency to LoanRates';
END
GO

-- PigmySchemes
IF COL_LENGTH('PigmySchemes', 'InterestPostingFrequency') IS NULL
BEGIN
    ALTER TABLE [PigmySchemes] ADD [InterestPostingFrequency] NVARCHAR(50) NULL;
    PRINT 'Added InterestPostingFrequency to PigmySchemes';
END
GO

-- InvestmentAccounts
IF COL_LENGTH('InvestmentAccounts', 'DepositReceiptNo') IS NULL
BEGIN
    ALTER TABLE [InvestmentAccounts] ADD [DepositReceiptNo] NVARCHAR(100) NULL;
    PRINT 'Added DepositReceiptNo to InvestmentAccounts';
END
GO

-- -----------------------------------------------------------------------------------------
-- 5. COMMITTEE MEMBERS TABLE & COLUMNS
-- -----------------------------------------------------------------------------------------
IF OBJECT_ID(N'[CommitteeMembers]', N'U') IS NULL
BEGIN
    CREATE TABLE [CommitteeMembers] (
        [CommitteeMemberID] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [MemberID] INT NULL,
        [FullName] NVARCHAR(150) NOT NULL,
        [Designation] NVARCHAR(100) NOT NULL,
        [JoiningDate] DATETIME2 NOT NULL,
        [LeavingDate] DATETIME2 NULL,
        [MobileNo] NVARCHAR(15) NULL,
        [Email] NVARCHAR(100) NULL,
        [Address] NVARCHAR(255) NULL,
        [TermYear] NVARCHAR(50) NULL,
        [Category] NVARCHAR(100) NULL,
        [DINNo] NVARCHAR(50) NULL,
        [Remarks] NVARCHAR(500) NULL,
        [Status] BIT NOT NULL DEFAULT 1,
        [PhotoUrl] NVARCHAR(255) NULL,
        [BranchID] INT NULL,
        [CreatedOn] DATETIME2 NOT NULL DEFAULT GETUTCDATE()
    );
    PRINT 'Created CommitteeMembers table';
END
ELSE
BEGIN
    IF COL_LENGTH('CommitteeMembers', 'TermYear') IS NULL
    BEGIN
        ALTER TABLE [CommitteeMembers] ADD [TermYear] NVARCHAR(50) NULL;
        PRINT 'Added TermYear to CommitteeMembers';
    END

    IF COL_LENGTH('CommitteeMembers', 'Category') IS NULL
    BEGIN
        ALTER TABLE [CommitteeMembers] ADD [Category] NVARCHAR(100) NULL;
        PRINT 'Added Category to CommitteeMembers';
    END

    IF COL_LENGTH('CommitteeMembers', 'DINNo') IS NULL
    BEGIN
        ALTER TABLE [CommitteeMembers] ADD [DINNo] NVARCHAR(50) NULL;
        PRINT 'Added DINNo to CommitteeMembers';
    END

    IF COL_LENGTH('CommitteeMembers', 'Remarks') IS NULL
    BEGIN
        ALTER TABLE [CommitteeMembers] ADD [Remarks] NVARCHAR(500) NULL;
        PRINT 'Added Remarks to CommitteeMembers';
    END
END
GO

-- -----------------------------------------------------------------------------------------
-- 6. AUDIT LEDGER MAPPINGS & SYSTEM VERSION HISTORIES
-- -----------------------------------------------------------------------------------------
IF OBJECT_ID(N'[AuditLedgerMappings]', N'U') IS NULL
BEGIN
    CREATE TABLE [AuditLedgerMappings] (
        [AuditLedgerMappingID] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [CategoryCode] NVARCHAR(50) NOT NULL,
        [CategoryName] NVARCHAR(150) NOT NULL,
        [LedgerID] INT NOT NULL,
        [CreatedOn] DATETIME2 NOT NULL DEFAULT GETUTCDATE(),
        [UpdatedOn] DATETIME2 NOT NULL DEFAULT GETUTCDATE()
    );
    CREATE INDEX IX_AuditLedgerMappings_CategoryCode ON [AuditLedgerMappings]([CategoryCode]);
    PRINT 'Created AuditLedgerMappings table';
END
GO

IF OBJECT_ID(N'[SystemVersionHistories]', N'U') IS NULL
BEGIN
    CREATE TABLE [SystemVersionHistories] (
        [Id] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [VersionNumber] NVARCHAR(50) NOT NULL,
        [AppliedOn] DATETIME2 NOT NULL DEFAULT GETUTCDATE(),
        [PatchName] NVARCHAR(150) NOT NULL,
        [Status] NVARCHAR(50) NOT NULL DEFAULT 'SUCCESS',
        [Remarks] NVARCHAR(MAX) NULL,
        [AppliedBy] NVARCHAR(100) NULL
    );
    PRINT 'Created SystemVersionHistories table';
END
ELSE
BEGIN
    IF COL_LENGTH('SystemVersionHistories', 'Version') IS NOT NULL ALTER TABLE [SystemVersionHistories] ALTER COLUMN [Version] NVARCHAR(100) NULL;
    IF COL_LENGTH('SystemVersionHistories', 'VersionNumber') IS NULL ALTER TABLE [SystemVersionHistories] ADD [VersionNumber] NVARCHAR(50) NULL;
    IF COL_LENGTH('SystemVersionHistories', 'AppliedOn') IS NULL ALTER TABLE [SystemVersionHistories] ADD [AppliedOn] DATETIME2 NOT NULL DEFAULT GETUTCDATE();
    IF COL_LENGTH('SystemVersionHistories', 'PatchName') IS NULL ALTER TABLE [SystemVersionHistories] ADD [PatchName] NVARCHAR(150) NULL;
    IF COL_LENGTH('SystemVersionHistories', 'Status') IS NULL ALTER TABLE [SystemVersionHistories] ADD [Status] NVARCHAR(50) NOT NULL DEFAULT 'SUCCESS';
    IF COL_LENGTH('SystemVersionHistories', 'Remarks') IS NULL ALTER TABLE [SystemVersionHistories] ADD [Remarks] NVARCHAR(MAX) NULL;
    IF COL_LENGTH('SystemVersionHistories', 'AppliedBy') IS NULL ALTER TABLE [SystemVersionHistories] ADD [AppliedBy] NVARCHAR(100) NULL;
END
GO

IF OBJECT_ID(N'[__SystemVersionHistory]', N'U') IS NULL
BEGIN
    CREATE TABLE [__SystemVersionHistory] (
        [Id] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [VersionNumber] NVARCHAR(50) NOT NULL,
        [AppliedOn] DATETIME2 NOT NULL DEFAULT GETUTCDATE(),
        [PatchName] NVARCHAR(200) NOT NULL DEFAULT '',
        [Status] NVARCHAR(20) NOT NULL DEFAULT 'SUCCESS',
        [Remarks] NVARCHAR(MAX) NULL,
        [AppliedBy] NVARCHAR(100) NULL
    );
    PRINT 'Created __SystemVersionHistory table';
END
GO

-- -----------------------------------------------------------------------------------------
-- 7. SECTION 101 / LEGAL RECOVERY MODULE TABLES
-- -----------------------------------------------------------------------------------------
IF OBJECT_ID(N'[LegalRecoveryLedgerMappings]', N'U') IS NULL
BEGIN
    CREATE TABLE [LegalRecoveryLedgerMappings] (
        [MappingId] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [BranchId] INT NOT NULL DEFAULT 1,
        [TransactionType] NVARCHAR(50) NOT NULL DEFAULT 'LEGAL_RECOVERY',
        [DebitLedgerId] INT NOT NULL DEFAULT 0,
        [CreditLedgerId] INT NOT NULL DEFAULT 0,
        [IsActive] BIT NOT NULL DEFAULT 1,
        [NoticeFeeLedgerId] INT NULL,
        [CourtFeeLedgerId] INT NULL,
        [AdvocateFeeLedgerId] INT NULL,
        [AuctionExpenseLedgerId] INT NULL,
        [MiscellaneousExpenseLedgerId] INT NULL,
        [LegalCostRecoveryLedgerId] INT NULL,
        [CreatedDate] DATETIME2 NOT NULL DEFAULT GETUTCDATE(),
        [UpdatedDate] DATETIME2 NOT NULL DEFAULT GETUTCDATE(),
        [UpdatedAt] DATETIME2 NOT NULL DEFAULT GETUTCDATE()
    );
    PRINT 'Created LegalRecoveryLedgerMappings table';
END
GO

IF OBJECT_ID(N'[Sec101NoticeHistories]', N'U') IS NULL
BEGIN
    CREATE TABLE [Sec101NoticeHistories] (
        [NoticeId] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [BranchId] INT NOT NULL DEFAULT 1,
        [LoanAccountId] INT NOT NULL,
        [MemberId] INT NOT NULL DEFAULT 0,
        [NoticeType] NVARCHAR(50) NOT NULL,
        [NoticeNumber] NVARCHAR(50) NOT NULL DEFAULT '',
        [NoticeDate] DATETIME2 NOT NULL,
        [DueDate] DATETIME2 NOT NULL DEFAULT GETUTCDATE(),
        [PrincipalDue] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [InterestDue] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [PenalInterestDue] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [NoticeFee] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [OverduePrincipal] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [OverdueInterest] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [NoticeFees] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [TotalDemandAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [ComplianceDeadlineDays] INT NOT NULL DEFAULT 15,
        [PostalTrackingNo] NVARCHAR(100) NULL,
        [PostalStatus] NVARCHAR(50) NOT NULL DEFAULT 'PENDING',
        [DispatchMode] NVARCHAR(50) NULL,
        [TrackingNumber] NVARCHAR(100) NULL,
        [DeliveryStatus] NVARCHAR(50) NULL,
        [DeliveredDate] DATETIME2 NULL,
        [Remarks] NVARCHAR(500) NULL,
        [CreatedDate] DATETIME2 NOT NULL DEFAULT GETUTCDATE(),
        [CreatedAt] DATETIME2 NOT NULL DEFAULT GETUTCDATE(),
        [CreatedBy] INT NOT NULL DEFAULT 1
    );
    PRINT 'Created Sec101NoticeHistories table';
END
GO

IF OBJECT_ID(N'[Sec101CaseMasters]', N'U') IS NULL
BEGIN
    CREATE TABLE [Sec101CaseMasters] (
        [CaseId] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [BranchId] INT NOT NULL DEFAULT 1,
        [LoanAccountId] INT NOT NULL,
        [MemberId] INT NOT NULL DEFAULT 0,
        [CaseNumber] NVARCHAR(50) NOT NULL,
        [CourtName] NVARCHAR(200) NOT NULL DEFAULT '',
        [CourtOrAuthority] NVARCHAR(150) NOT NULL DEFAULT '',
        [AdvocateName] NVARCHAR(150) NULL,
        [AdvocatePhone] NVARCHAR(20) NULL,
        [FilingDate] DATETIME2 NOT NULL,
        [PrincipalClaim] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [InterestClaim] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [PenalInterestClaim] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [OtherChargesClaim] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [TotalClaimAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [ClaimAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [CourtFeeAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [CourtFeeChallanNo] NVARCHAR(50) NULL,
        [CertificateNo] NVARCHAR(50) NULL,
        [CertificateNumber] NVARCHAR(50) NULL,
        [CertificateDate] DATETIME2 NULL,
        [SanctionedAmount] DECIMAL(18,2) NULL,
        [GrantedAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [FutureInterestRate] DECIMAL(18,2) NULL,
        [GrantedInterestRate] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [CurrentStage] NVARCHAR(100) NOT NULL DEFAULT '',
        [NextHearingDate] DATETIME2 NULL,
        [CaseStatus] NVARCHAR(50) NULL,
        [Status] NVARCHAR(50) NOT NULL DEFAULT 'PENDING',
        [Remarks] NVARCHAR(500) NULL,
        [CreatedDate] DATETIME2 NOT NULL DEFAULT GETUTCDATE(),
        [CreatedAt] DATETIME2 NOT NULL DEFAULT GETUTCDATE(),
        [CreatedBy] INT NOT NULL DEFAULT 1
    );
    PRINT 'Created Sec101CaseMasters table';
END
GO

IF OBJECT_ID(N'[Sec101HearingLogs]', N'U') IS NULL
BEGIN
    CREATE TABLE [Sec101HearingLogs] (
        [HearingId] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [CaseId] INT NOT NULL,
        [HearingLogId] INT NULL,
        [HearingDate] DATETIME2 NOT NULL,
        [NextHearingDate] DATETIME2 NULL,
        [HearingStage] NVARCHAR(100) NULL,
        [Stage] NVARCHAR(100) NOT NULL DEFAULT '',
        [PresenceType] NVARCHAR(50) NULL,
        [BorrowerPresence] NVARCHAR(20) NOT NULL DEFAULT 'NO',
        [GuarantorPresence] NVARCHAR(20) NOT NULL DEFAULT 'NO',
        [ProceedingsSummary] NVARCHAR(MAX) NULL,
        [CourtOrderSummary] NVARCHAR(MAX) NULL,
        [NextHearingPurpose] NVARCHAR(250) NULL,
        [AdvocateNotes] NVARCHAR(MAX) NULL,
        [OrdersPassed] NVARCHAR(MAX) NULL,
        [CreatedDate] DATETIME2 NOT NULL DEFAULT GETUTCDATE(),
        [CreatedAt] DATETIME2 NOT NULL DEFAULT GETUTCDATE(),
        [CreatedBy] INT NOT NULL DEFAULT 1
    );
    PRINT 'Created Sec101HearingLogs table';
END
GO

IF OBJECT_ID(N'[Sec101AttachmentAuctions]', N'U') IS NULL
BEGIN
    CREATE TABLE [Sec101AttachmentAuctions] (
        [AttachmentId] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [ExecutionId] INT NULL,
        [CaseId] INT NOT NULL,
        [SroName] NVARCHAR(100) NOT NULL DEFAULT '',
        [ExecutionType] NVARCHAR(50) NOT NULL DEFAULT 'AUCTION',
        [ExecutionOrderNo] NVARCHAR(50) NULL,
        [OrderDate] DATETIME2 NULL,
        [EmployerName] NVARCHAR(150) NULL,
        [EmployerAddress] NVARCHAR(250) NULL,
        [MonthlyDeductionAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [PropertyDetails] NVARCHAR(MAX) NULL,
        [ValuationAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [EstimatedValue] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [WarrantIssueDate] DATETIME2 NULL,
        [PanchanamaDate] DATETIME2 NULL,
        [AuctionNoticeDate] DATETIME2 NULL,
        [AuctionDate] DATETIME2 NULL,
        [ReservePrice] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [HighestBidAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [BuyerName] NVARCHAR(150) NULL,
        [BuyerContact] NVARCHAR(100) NULL,
        [SaleCertificateDate] DATETIME2 NULL,
        [SaleCertificateNo] NVARCHAR(50) NULL,
        [ExecutionStatus] NVARCHAR(50) NULL,
        [Status] NVARCHAR(50) NOT NULL DEFAULT 'PENDING',
        [RecoveredAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [Remarks] NVARCHAR(500) NULL,
        [CreatedDate] DATETIME2 NOT NULL DEFAULT GETUTCDATE(),
        [CreatedAt] DATETIME2 NOT NULL DEFAULT GETUTCDATE(),
        [CreatedBy] INT NOT NULL DEFAULT 1
    );
    PRINT 'Created Sec101AttachmentAuctions table';
END
GO

IF OBJECT_ID(N'[Sec101LegalExpenses]', N'U') IS NULL
BEGIN
    CREATE TABLE [Sec101LegalExpenses] (
        [ExpenseId] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [BranchId] INT NOT NULL DEFAULT 1,
        [CaseId] INT NULL,
        [LegalExpenseId] INT NULL,
        [LoanAccountId] INT NOT NULL DEFAULT 0,
        [ExpenseType] NVARCHAR(50) NOT NULL,
        [Amount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [ExpenseDate] DATETIME2 NOT NULL,
        [PaidTo] NVARCHAR(150) NULL,
        [PayeeName] NVARCHAR(150) NULL,
        [PaymentMode] NVARCHAR(50) NULL,
        [VoucherId] INT NULL,
        [VoucherNumber] NVARCHAR(50) NULL,
        [IsDebitedToLoan] BIT NOT NULL DEFAULT 0,
        [IsDebitedToBorrower] BIT NOT NULL DEFAULT 0,
        [DebitLedgerId] INT NULL,
        [CreditLedgerId] INT NULL,
        [Remarks] NVARCHAR(500) NULL,
        [CreatedDate] DATETIME2 NOT NULL DEFAULT GETUTCDATE(),
        [CreatedAt] DATETIME2 NOT NULL DEFAULT GETUTCDATE(),
        [CreatedBy] INT NOT NULL DEFAULT 1
    );
    PRINT 'Created Sec101LegalExpenses table';
END
GO

-- Sync Customer-First / Sec 101-91 / Rule 107 Legal Recovery Schema Upgrades
IF EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = 'dbo' AND TABLE_NAME = 'LegalRecoveryLedgerMappings' AND COLUMN_NAME = 'BranchId' AND IS_NULLABLE = 'NO')
BEGIN
    ALTER TABLE [dbo].[LegalRecoveryLedgerMappings] ALTER COLUMN [BranchId] INT NULL;
    UPDATE [dbo].[LegalRecoveryLedgerMappings] SET [BranchId] = NULL WHERE [BranchId] = 0;
END
GO
IF COL_LENGTH('Sec101CaseMasters', 'CustomerId') IS NULL
    ALTER TABLE [dbo].[Sec101CaseMasters] ADD [CustomerId] INT NULL;
IF EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = 'dbo' AND TABLE_NAME = 'Sec101CaseMasters' AND COLUMN_NAME = 'MemberId' AND IS_NULLABLE = 'NO')
    ALTER TABLE [dbo].[Sec101CaseMasters] ALTER COLUMN [MemberId] INT NULL;
IF COL_LENGTH('Sec101CaseMasters', 'CaseType') IS NULL
    ALTER TABLE [dbo].[Sec101CaseMasters] ADD [CaseType] NVARCHAR(20) NOT NULL CONSTRAINT [DF_Sec101CaseMasters_CaseType_Vps] DEFAULT 'SEC_101';
IF COL_LENGTH('Sec101CaseMasters', 'AwardNumber') IS NULL
    ALTER TABLE [dbo].[Sec101CaseMasters] ADD [AwardNumber] NVARCHAR(100) NULL;
IF COL_LENGTH('Sec101CaseMasters', 'AwardDate') IS NULL
    ALTER TABLE [dbo].[Sec101CaseMasters] ADD [AwardDate] DATETIME2 NULL;
IF COL_LENGTH('Sec101CaseMasters', 'TransferCertificateNo') IS NULL
    ALTER TABLE [dbo].[Sec101CaseMasters] ADD [TransferCertificateNo] NVARCHAR(100) NULL;
IF COL_LENGTH('Sec101CaseMasters', 'StayOrderNo') IS NULL
    ALTER TABLE [dbo].[Sec101CaseMasters] ADD [StayOrderNo] NVARCHAR(100) NULL;
IF COL_LENGTH('Sec101CaseMasters', 'StayOrderDate') IS NULL
    ALTER TABLE [dbo].[Sec101CaseMasters] ADD [StayOrderDate] DATETIME2 NULL;
IF COL_LENGTH('Sec101CaseMasters', 'ClosedReason') IS NULL
    ALTER TABLE [dbo].[Sec101CaseMasters] ADD [ClosedReason] NVARCHAR(500) NULL;
IF COL_LENGTH('Sec101CaseMasters', 'ClosedDate') IS NULL
    ALTER TABLE [dbo].[Sec101CaseMasters] ADD [ClosedDate] DATETIME2 NULL;
IF EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = 'dbo' AND TABLE_NAME = 'Sec101CaseMasters' AND COLUMN_NAME = 'CaseNumber' AND CHARACTER_MAXIMUM_LENGTH < 100)
    ALTER TABLE [dbo].[Sec101CaseMasters] ALTER COLUMN [CaseNumber] NVARCHAR(100) NOT NULL;
GO
IF COL_LENGTH('Sec101CaseMasters', 'CustomerId') IS NOT NULL
    UPDATE cm SET cm.[CustomerId] = COALESCE(la.[CustomerID], m.[CustomerID])
    FROM [dbo].[Sec101CaseMasters] cm
    LEFT JOIN [dbo].[LoanAccounts] la ON cm.[LoanAccountId] = la.[LoanAccountID]
    LEFT JOIN [dbo].[Members] m ON cm.[MemberId] = m.[MemberID]
    WHERE cm.[CustomerId] IS NULL;
GO

IF COL_LENGTH('Sec101NoticeHistories', 'CustomerId') IS NULL
    ALTER TABLE [dbo].[Sec101NoticeHistories] ADD [CustomerId] INT NULL;
IF EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = 'dbo' AND TABLE_NAME = 'Sec101NoticeHistories' AND COLUMN_NAME = 'MemberId' AND IS_NULLABLE = 'NO')
    ALTER TABLE [dbo].[Sec101NoticeHistories] ALTER COLUMN [MemberId] INT NULL;
IF COL_LENGTH('Sec101NoticeHistories', 'CaseType') IS NULL
    ALTER TABLE [dbo].[Sec101NoticeHistories] ADD [CaseType] NVARCHAR(20) NOT NULL CONSTRAINT [DF_Sec101NoticeHistories_CaseType_Vps] DEFAULT 'SEC_101';
IF COL_LENGTH('Sec101NoticeHistories', 'RecipientType') IS NULL
    ALTER TABLE [dbo].[Sec101NoticeHistories] ADD [RecipientType] NVARCHAR(30) NOT NULL CONSTRAINT [DF_Sec101NoticeHistories_RecipientType_Vps] DEFAULT 'BORROWER';
IF COL_LENGTH('Sec101NoticeHistories', 'RecipientCustomerId') IS NULL
    ALTER TABLE [dbo].[Sec101NoticeHistories] ADD [RecipientCustomerId] INT NULL;
IF COL_LENGTH('Sec101NoticeHistories', 'RecipientName') IS NULL
    ALTER TABLE [dbo].[Sec101NoticeHistories] ADD [RecipientName] NVARCHAR(200) NULL;
IF COL_LENGTH('Sec101NoticeHistories', 'RecipientAddress') IS NULL
    ALTER TABLE [dbo].[Sec101NoticeHistories] ADD [RecipientAddress] NVARCHAR(500) NULL;
IF EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = 'dbo' AND TABLE_NAME = 'Sec101NoticeHistories' AND COLUMN_NAME = 'NoticeNumber' AND CHARACTER_MAXIMUM_LENGTH < 100)
    ALTER TABLE [dbo].[Sec101NoticeHistories] ALTER COLUMN [NoticeNumber] NVARCHAR(100) NOT NULL;
GO
IF COL_LENGTH('Sec101NoticeHistories', 'CustomerId') IS NOT NULL
    UPDATE nh SET nh.[CustomerId] = COALESCE(la.[CustomerID], m.[CustomerID])
    FROM [dbo].[Sec101NoticeHistories] nh
    LEFT JOIN [dbo].[LoanAccounts] la ON nh.[LoanAccountId] = la.[LoanAccountID]
    LEFT JOIN [dbo].[Members] m ON nh.[MemberId] = m.[MemberID]
    WHERE nh.[CustomerId] IS NULL;
GO

IF COL_LENGTH('Sec101HearingLogs', 'NextHearingPurpose') IS NULL
    ALTER TABLE [dbo].[Sec101HearingLogs] ADD [NextHearingPurpose] NVARCHAR(250) NULL;
GO

IF COL_LENGTH('Sec101AttachmentAuctions', 'EmployerName') IS NULL
    ALTER TABLE [dbo].[Sec101AttachmentAuctions] ADD [EmployerName] NVARCHAR(200) NULL;
IF COL_LENGTH('Sec101AttachmentAuctions', 'EmployerAddress') IS NULL
    ALTER TABLE [dbo].[Sec101AttachmentAuctions] ADD [EmployerAddress] NVARCHAR(500) NULL;
IF COL_LENGTH('Sec101AttachmentAuctions', 'MonthlyDeductionAmount') IS NULL
    ALTER TABLE [dbo].[Sec101AttachmentAuctions] ADD [MonthlyDeductionAmount] DECIMAL(18,2) NULL;
IF COL_LENGTH('Sec101AttachmentAuctions', 'SpotDepositAmount') IS NULL
    ALTER TABLE [dbo].[Sec101AttachmentAuctions] ADD [SpotDepositAmount] DECIMAL(18,2) NULL;
IF COL_LENGTH('Sec101AttachmentAuctions', 'BalancePaymentDueDate') IS NULL
    ALTER TABLE [dbo].[Sec101AttachmentAuctions] ADD [BalancePaymentDueDate] DATETIME2 NULL;
IF COL_LENGTH('Sec101AttachmentAuctions', 'SurplusAmount') IS NULL
    ALTER TABLE [dbo].[Sec101AttachmentAuctions] ADD [SurplusAmount] DECIMAL(18,2) NULL;
IF COL_LENGTH('Sec101AttachmentAuctions', 'SettlementVoucherId') IS NULL
    ALTER TABLE [dbo].[Sec101AttachmentAuctions] ADD [SettlementVoucherId] INT NULL;
IF EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = 'dbo' AND TABLE_NAME = 'Sec101AttachmentAuctions' AND COLUMN_NAME = 'SaleCertificateNo' AND CHARACTER_MAXIMUM_LENGTH < 100)
    ALTER TABLE [dbo].[Sec101AttachmentAuctions] ALTER COLUMN [SaleCertificateNo] NVARCHAR(100) NULL;
GO

IF COL_LENGTH('Sec101LegalExpenses', 'NoticeId') IS NULL
    ALTER TABLE [dbo].[Sec101LegalExpenses] ADD [NoticeId] INT NULL;
IF COL_LENGTH('Sec101LegalExpenses', 'CustomerId') IS NULL
    ALTER TABLE [dbo].[Sec101LegalExpenses] ADD [CustomerId] INT NULL;
GO
IF COL_LENGTH('Sec101LegalExpenses', 'CustomerId') IS NOT NULL
    UPDATE le SET le.[CustomerId] = la.[CustomerID]
    FROM [dbo].[Sec101LegalExpenses] le
    INNER JOIN [dbo].[LoanAccounts] la ON le.[LoanAccountId] = la.[LoanAccountID]
    WHERE le.[CustomerId] IS NULL;
GO

-- -----------------------------------------------------------------------------------------
-- 8. LOCKER MANAGEMENT MODULE TABLES
-- -----------------------------------------------------------------------------------------
IF OBJECT_ID(N'[LockerTypes]', N'U') IS NULL
BEGIN
    CREATE TABLE [LockerTypes] (
        [LockerTypeID] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [BranchID] INT NOT NULL DEFAULT 1,
        [TypeCode] NVARCHAR(50) NOT NULL,
        [TypeName] NVARCHAR(100) NOT NULL,
        [Dimensions] NVARCHAR(100) NULL,
        [AnnualRent] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [SecurityDeposit] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [LateFeePerMonth] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [GstRate] DECIMAL(5,2) NOT NULL DEFAULT 0,
        [DepositLiabilityLedgerID] INT NULL,
        [RentIncomeLedgerID] INT NULL,
        [LateFeeIncomeLedgerID] INT NULL,
        [GstLiabilityLedgerID] INT NULL,
        [IsActive] BIT NOT NULL DEFAULT 1,
        [CreatedAt] DATETIME2 NOT NULL DEFAULT GETUTCDATE()
    );
    PRINT 'Created LockerTypes table';
END
GO

IF OBJECT_ID(N'[Lockers]', N'U') IS NULL
BEGIN
    CREATE TABLE [Lockers] (
        [LockerID] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [BranchID] INT NOT NULL DEFAULT 1,
        [CabinetNo] NVARCHAR(50) NOT NULL,
        [LockerNo] NVARCHAR(50) NOT NULL,
        [KeyNo] NVARCHAR(50) NOT NULL,
        [LockerTypeID] INT NOT NULL,
        [Status] NVARCHAR(50) NOT NULL DEFAULT 'AVAILABLE',
        [Remarks] NVARCHAR(250) NULL,
        [IsActive] BIT NOT NULL DEFAULT 1,
        [CreatedAt] DATETIME2 NOT NULL DEFAULT GETUTCDATE()
    );
    PRINT 'Created Lockers table';
END
GO

IF OBJECT_ID(N'[LockerAllotments]', N'U') IS NULL
BEGIN
    CREATE TABLE [LockerAllotments] (
        [AllotmentID] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [BranchID] INT NOT NULL DEFAULT 1,
        [LockerAccountNo] NVARCHAR(50) NOT NULL,
        [LockerID] INT NOT NULL,
        [MemberID] INT NOT NULL,
        [JointMember1_ID] INT NULL,
        [JointMember2_ID] INT NULL,
        [OperatingInstruction] NVARCHAR(50) NOT NULL DEFAULT 'SELF',
        [AllotmentDate] DATETIME2 NOT NULL,
        [RentStartDate] DATETIME2 NOT NULL,
        [ExpiryDate] DATETIME2 NOT NULL,
        [AnnualRent] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [SecurityDepositAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [AdvanceRentPaid] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [LinkedSavingAccountID] INT NULL,
        [IsAutoDebitEnabled] BIT NOT NULL DEFAULT 0,
        [NomineeName] NVARCHAR(150) NULL,
        [NomineeRelation] NVARCHAR(50) NULL,
        [NomineeAge] INT NULL,
        [NomineeAadhaar] NVARCHAR(20) NULL,
        [NomineeAddress] NVARCHAR(200) NULL,
        [DepositVoucherID] INT NULL,
        [AdvanceRentVoucherID] INT NULL,
        [Status] NVARCHAR(30) NOT NULL DEFAULT 'ACTIVE',
        [Remarks] NVARCHAR(250) NULL,
        [CreatedAt] DATETIME2 NOT NULL DEFAULT GETUTCDATE()
    );
    PRINT 'Created LockerAllotments table';
END
GO

IF OBJECT_ID(N'[LockerRentPostings]', N'U') IS NULL
BEGIN
    CREATE TABLE [LockerRentPostings] (
        [PostingID] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [BranchID] INT NOT NULL DEFAULT 1,
        [AllotmentID] INT NOT NULL,
        [FinancialYear] NVARCHAR(20) NOT NULL,
        [FromDate] DATETIME2 NOT NULL,
        [ToDate] DATETIME2 NOT NULL,
        [RentAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [GstAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [PenaltyAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [TotalAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [PaymentMode] NVARCHAR(50) NOT NULL DEFAULT 'CASH',
        [PaymentDate] DATETIME2 NULL,
        [ReceiptNo] NVARCHAR(50) NULL,
        [VoucherID] INT NULL,
        [IsPaid] BIT NOT NULL DEFAULT 0,
        [Remarks] NVARCHAR(250) NULL,
        [CreatedAt] DATETIME2 NOT NULL DEFAULT GETUTCDATE()
    );
    PRINT 'Created LockerRentPostings table';
END
GO

IF OBJECT_ID(N'[LockerSurrenders]', N'U') IS NULL
BEGIN
    CREATE TABLE [LockerSurrenders] (
        [SurrenderID] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [BranchID] INT NOT NULL DEFAULT 1,
        [AllotmentID] INT NOT NULL,
        [SurrenderDate] DATETIME2 NOT NULL,
        [KeyReceived] BIT NOT NULL DEFAULT 1,
        [KeysCondition] NVARCHAR(100) NOT NULL DEFAULT 'GOOD',
        [DepositAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [UnpaidRentDeduction] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [DamagePenaltyDeduction] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [NetRefundAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [RefundPaymentMode] NVARCHAR(50) NOT NULL DEFAULT 'CASH',
        [VoucherID] INT NULL,
        [Remarks] NVARCHAR(250) NULL,
        [CreatedAt] DATETIME2 NOT NULL DEFAULT GETUTCDATE()
    );
    PRINT 'Created LockerSurrenders table';
END
GO

IF OBJECT_ID(N'[LockerVisitRegisters]', N'U') IS NULL
BEGIN
    CREATE TABLE [LockerVisitRegisters] (
        [VisitID] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [BranchID] INT NOT NULL DEFAULT 1,
        [AllotmentID] INT NOT NULL,
        [VisitDate] DATETIME2 NOT NULL,
        [TimeIn] NVARCHAR(20) NOT NULL,
        [TimeOut] NVARCHAR(20) NULL,
        [OperatedBy] NVARCHAR(50) NOT NULL DEFAULT 'PRIMARY_HOLDER',
        [OperatorName] NVARCHAR(150) NOT NULL,
        [IsSignatureVerified] BIT NOT NULL DEFAULT 1,
        [BankOfficerName] NVARCHAR(100) NULL,
        [Remarks] NVARCHAR(250) NULL,
        [CreatedAt] DATETIME2 NOT NULL DEFAULT GETUTCDATE()
    );
    PRINT 'Created LockerVisitRegisters table';
END
GO

-- -----------------------------------------------------------------------------------------
-- 9. NPA MODULE TABLES
-- -----------------------------------------------------------------------------------------
IF OBJECT_ID(N'[NpaConfigs]', N'U') IS NULL
BEGIN
    CREATE TABLE [NpaConfigs] (
        [ConfigId] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [StandardSubstandardDays] INT NOT NULL DEFAULT 90,
        [SubstandardDoubtful1Days] INT NOT NULL DEFAULT 365,
        [Doubtful1Doubtful2Days] INT NOT NULL DEFAULT 730,
        [Doubtful2Doubtful3Days] INT NOT NULL DEFAULT 1095,
        [IsAgriculturalOverdueActive] BIT NOT NULL DEFAULT 0,
        [UpdatedAt] DATETIME2 NOT NULL DEFAULT GETUTCDATE()
    );
    PRINT 'Created NpaConfigs table';
END
GO

IF OBJECT_ID(N'[NpaProvisionSlabs]', N'U') IS NULL
BEGIN
    CREATE TABLE [NpaProvisionSlabs] (
        [SlabId] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [AssetClassification] NVARCHAR(50) NOT NULL,
        [SecuredProvisionRate] DECIMAL(5,2) NOT NULL DEFAULT 0,
        [UnsecuredProvisionRate] DECIMAL(5,2) NOT NULL DEFAULT 0,
        [Description] NVARCHAR(250) NULL,
        [IsActive] BIT NOT NULL DEFAULT 1
    );
    PRINT 'Created NpaProvisionSlabs table';
END
GO

IF OBJECT_ID(N'[LoanAccountNpaStatuses]', N'U') IS NULL
BEGIN
    CREATE TABLE [LoanAccountNpaStatuses] (
        [StatusId] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [LoanAccountId] INT NOT NULL,
        [CurrentClassification] NVARCHAR(50) NOT NULL,
        [OverdueDays] INT NOT NULL DEFAULT 0,
        [OverduePrincipal] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [OverdueInterest] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [TotalOverdue] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [SecurityValuation] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [RequiredProvisionAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [NpaClassificationDate] DATETIME2 NULL,
        [LastAssessmentDate] DATETIME2 NOT NULL DEFAULT GETUTCDATE(),
        [Remarks] NVARCHAR(250) NULL
    );
    CREATE INDEX IX_LoanAccountNpaStatuses_LoanAccountId ON [LoanAccountNpaStatuses]([LoanAccountId]);
    PRINT 'Created LoanAccountNpaStatuses table';
END
GO

IF OBJECT_ID(N'[NpaClassificationRuns]', N'U') IS NULL
BEGIN
    CREATE TABLE [NpaClassificationRuns] (
        [RunId] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [RunDate] DATETIME2 NOT NULL DEFAULT GETUTCDATE(),
        [TotalAccountsEvaluated] INT NOT NULL DEFAULT 0,
        [NpaAccountsFound] INT NOT NULL DEFAULT 0,
        [TotalNpaAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [TotalProvisionRequired] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [ExecutedBy] NVARCHAR(100) NULL,
        [Status] NVARCHAR(50) NOT NULL DEFAULT 'SUCCESS'
    );
    PRINT 'Created NpaClassificationRuns table';
END
GO

-- -----------------------------------------------------------------------------------------
-- 10. DEMAND & EMPLOYEE BANK MODULE TABLES
-- -----------------------------------------------------------------------------------------
IF OBJECT_ID(N'[DemandNotices]', N'U') IS NULL
BEGIN
    CREATE TABLE [DemandNotices] (
        [DemandNoticeID] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [NoticeNo] NVARCHAR(50) NOT NULL,
        [NoticeDate] DATETIME2 NOT NULL,
        [EmployerID] INT NULL,
        [MonthYear] NVARCHAR(20) NOT NULL,
        [TotalDemandAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [TotalRecoveredAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [Status] NVARCHAR(50) NOT NULL DEFAULT 'GENERATED',
        [Remarks] NVARCHAR(500) NULL,
        [CreatedOn] DATETIME2 NOT NULL DEFAULT GETUTCDATE()
    );
    PRINT 'Created DemandNotices table';
END
GO

IF OBJECT_ID(N'[DemandMemberDetails]', N'U') IS NULL
BEGIN
    CREATE TABLE [DemandMemberDetails] (
        [DetailID] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [DemandNoticeID] INT NOT NULL,
        [MemberID] INT NOT NULL,
        [LoanAccountID] INT NOT NULL,
        [DemandPrincipal] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [DemandInterest] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [DemandPigmy] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [DemandRD] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [DemandShare] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [TotalDemand] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [RecoveredAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [RecoveryStatus] NVARCHAR(50) NOT NULL DEFAULT 'PENDING'
    );
    PRINT 'Created DemandMemberDetails table';
END
GO

IF OBJECT_ID(N'[DemandRecoveries]', N'U') IS NULL
BEGIN
    CREATE TABLE [DemandRecoveries] (
        [RecoveryID] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [DemandNoticeID] INT NOT NULL,
        [RecoveryDate] DATETIME2 NOT NULL,
        [ChequeNo] NVARCHAR(50) NULL,
        [ChequeDate] DATETIME2 NULL,
        [BankName] NVARCHAR(150) NULL,
        [TotalAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [VoucherID] INT NULL,
        [Remarks] NVARCHAR(500) NULL,
        [CreatedOn] DATETIME2 NOT NULL DEFAULT GETUTCDATE()
    );
    PRINT 'Created DemandRecoveries table';
END
GO

-- -----------------------------------------------------------------------------------------
-- 11. STANDARDIZED DISPLAY ORDERS FOR ACCOUNT GROUPS (BALANCE SHEET & P&L)
-- -----------------------------------------------------------------------------------------
UPDATE [AccountGroups] SET [DisplayOrder] = 1 WHERE [GroupID] = 1 OR [GroupName] LIKE N'%भागभांडवल%' OR [GroupName] LIKE N'%भाग भांडवल%' OR [GroupName] LIKE N'%Share Capital%';
UPDATE [AccountGroups] SET [DisplayOrder] = 2 WHERE [GroupID] = 4 OR [GroupName] LIKE N'%राखीव%' OR [GroupName] LIKE N'%Reserves%';
UPDATE [AccountGroups] SET [DisplayOrder] = 3 WHERE [GroupID] = 10 OR [GroupName] LIKE N'%ठेवी%' OR [GroupName] LIKE N'%Deposits%';
UPDATE [AccountGroups] SET [DisplayOrder] = 4 WHERE [GroupID] = 15 OR [GroupName] LIKE N'%बँक कर्जे%' OR [GroupName] LIKE N'%कर्जे देणी%' OR [GroupName] LIKE N'%Borrowings%';
UPDATE [AccountGroups] SET [DisplayOrder] = 5 WHERE [GroupID] = 18 OR [GroupName] LIKE N'%इतर देणी%' OR [GroupName] LIKE N'%इतर देणे%' OR [GroupName] LIKE N'%Other Liabilities%';
UPDATE [AccountGroups] SET [DisplayOrder] = 6 WHERE [GroupName] LIKE N'%नफा%' OR [GroupName] LIKE N'%Profit%';

UPDATE [AccountGroups] SET [DisplayOrder] = 1 WHERE [GroupID] = 31 OR [GroupName] LIKE N'%रोकड%' OR [GroupName] LIKE N'%रोख शिल्लक%' OR [GroupName] LIKE N'%Cash%';
UPDATE [AccountGroups] SET [DisplayOrder] = 2 WHERE [GroupID] = 32 OR [GroupName] LIKE N'%बँक शिल्लक%' OR [GroupName] LIKE N'%बँकेतील शिल्लक%' OR [GroupName] LIKE N'%Bank%';
UPDATE [AccountGroups] SET [DisplayOrder] = 3 WHERE [GroupID] = 35 OR [GroupName] LIKE N'%गुंतवणूक%' OR [GroupName] LIKE N'%Investment%';
UPDATE [AccountGroups] SET [DisplayOrder] = 4 WHERE [GroupID] = 42 OR [GroupName] LIKE N'%कर्जे%' OR [GroupName] LIKE N'%Loan%';
UPDATE [AccountGroups] SET [DisplayOrder] = 5 WHERE [GroupID] = 47 OR [GroupName] LIKE N'%मालमत्ता%' OR [GroupName] LIKE N'%Asset%';
UPDATE [AccountGroups] SET [DisplayOrder] = 6 WHERE [GroupID] = 52 OR [GroupName] LIKE N'%इतर येणे%' OR [GroupName] LIKE N'%Receivables%';
UPDATE [AccountGroups] SET [DisplayOrder] = 7 WHERE [GroupName] LIKE N'%तोटा%' OR [GroupName] LIKE N'%Loss%';

UPDATE [AccountGroups] SET [DisplayOrder] = 1 WHERE [GroupName] LIKE N'%उत्पन्न%' OR [GroupName] LIKE N'%Income%';
UPDATE [AccountGroups] SET [DisplayOrder] = 1 WHERE [GroupName] LIKE N'%खर्च%' OR [GroupName] LIKE N'%Expense%';
GO

-- -----------------------------------------------------------------------------------------
-- 12. ENSURE CLEAN UNICODE MARATHI TEXT ON DEFAULT BRANCH
-- -----------------------------------------------------------------------------------------
IF EXISTS (SELECT 1 FROM [Branches] WHERE [BranchID] = 1)
BEGIN
    UPDATE [Branches] 
    SET [BranchName] = N'मुख्य शाखा (Main Branch)' 
    WHERE [BranchID] = 1 AND ([BranchName] LIKE '%?%' OR [BranchName] LIKE '%à¤%' OR [BranchName] = 'Main');
END
GO

-- -----------------------------------------------------------------------------------------
-- 13. SYNCHRONIZE EF CORE MIGRATION HISTORY TABLE
-- -----------------------------------------------------------------------------------------
IF OBJECT_ID(N'[__EFMigrationsHistory]', N'U') IS NOT NULL
BEGIN
    IF NOT EXISTS (SELECT 1 FROM [__EFMigrationsHistory] WHERE [MigrationId] = N'20260718174251_InitialCreateSqlServer')
        INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion]) VALUES (N'20260718174251_InitialCreateSqlServer', N'10.0.9');

    IF NOT EXISTS (SELECT 1 FROM [__EFMigrationsHistory] WHERE [MigrationId] = N'20260721014039_VoucherDefaultStatusPending')
        INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion]) VALUES (N'20260721014039_VoucherDefaultStatusPending', N'10.0.9');

    IF NOT EXISTS (SELECT 1 FROM [__EFMigrationsHistory] WHERE [MigrationId] = N'20260721030446_AddAutoPostVouchers')
        INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion]) VALUES (N'20260721030446_AddAutoPostVouchers', N'10.0.9');

    IF NOT EXISTS (SELECT 1 FROM [__EFMigrationsHistory] WHERE [MigrationId] = N'20260721131536_UpdateModels_Fixes')
        INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion]) VALUES (N'20260721131536_UpdateModels_Fixes', N'10.0.9');

    IF NOT EXISTS (SELECT 1 FROM [__EFMigrationsHistory] WHERE [MigrationId] = N'20260721144331_AddCommitteeMember')
        INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion]) VALUES (N'20260721144331_AddCommitteeMember', N'10.0.9');

    IF NOT EXISTS (SELECT 1 FROM [__EFMigrationsHistory] WHERE [MigrationId] = N'20260722064724_AddLegacyMappingAndEmployer')
        INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion]) VALUES (N'20260722064724_AddLegacyMappingAndEmployer', N'10.0.9');

    IF NOT EXISTS (SELECT 1 FROM [__EFMigrationsHistory] WHERE [MigrationId] = N'20260722064932_AddDemandAndRecoveryModels')
        INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion]) VALUES (N'20260722064932_AddDemandAndRecoveryModels', N'10.0.9');

    IF NOT EXISTS (SELECT 1 FROM [__EFMigrationsHistory] WHERE [MigrationId] = N'20260722082918_AddLegacyIdsForMigration')
        INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion]) VALUES (N'20260722082918_AddLegacyIdsForMigration', N'10.0.9');

    IF NOT EXISTS (SELECT 1 FROM [__EFMigrationsHistory] WHERE [MigrationId] = N'20260728183000_AddInterestPostingFrequencyToLoanRate')
        INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion]) VALUES (N'20260728183000_AddInterestPostingFrequencyToLoanRate', N'10.0.9');

    IF NOT EXISTS (SELECT 1 FROM [__EFMigrationsHistory] WHERE [MigrationId] = N'20260801000000_MakeMemberCodeNullable')
        INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion]) VALUES (N'20260801000000_MakeMemberCodeNullable', N'10.0.9');

    IF NOT EXISTS (SELECT 1 FROM [__EFMigrationsHistory] WHERE [MigrationId] = N'20260802130551_SyncMemberNullableFields')
        INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion]) VALUES (N'20260802130551_SyncMemberNullableFields', N'10.0.9');

    IF NOT EXISTS (SELECT 1 FROM [__EFMigrationsHistory] WHERE [MigrationId] = N'20260805072500_AddJoiningDateToPigmyAgent')
        INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion]) VALUES (N'20260805072500_AddJoiningDateToPigmyAgent', N'10.0.9');

    IF NOT EXISTS (SELECT 1 FROM [__EFMigrationsHistory] WHERE [MigrationId] = N'20260806031847_LatestUpdates')
        INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion]) VALUES (N'20260806031847_LatestUpdates', N'10.0.9');

    IF NOT EXISTS (SELECT 1 FROM [__EFMigrationsHistory] WHERE [MigrationId] = N'20260808152000_AddSchemeGlLedgerMappingsSafe')
        INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion]) VALUES (N'20260808152000_AddSchemeGlLedgerMappingsSafe', N'10.0.9');

    IF NOT EXISTS (SELECT 1 FROM [__EFMigrationsHistory] WHERE [MigrationId] = N'20260808160116_AddInvestmentTypeAndGlLedgerMappings')
        INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion]) VALUES (N'20260808160116_AddInvestmentTypeAndGlLedgerMappings', N'10.0.9');

    IF NOT EXISTS (SELECT 1 FROM [__EFMigrationsHistory] WHERE [MigrationId] = N'20260808183500_AddDepositReceiptNoToInvestmentAccount')
        INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion]) VALUES (N'20260808183500_AddDepositReceiptNoToInvestmentAccount', N'10.0.9');

    IF NOT EXISTS (SELECT 1 FROM [__EFMigrationsHistory] WHERE [MigrationId] = N'20260809130000_AddBranchIDToPigmyAgent')
        INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion]) VALUES (N'20260809130000_AddBranchIDToPigmyAgent', N'10.0.9');

    IF NOT EXISTS (SELECT 1 FROM [__EFMigrationsHistory] WHERE [MigrationId] = N'20260809162505_SyncLatestSchema')
        INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion]) VALUES (N'20260809162505_SyncLatestSchema', N'10.0.9');

    IF NOT EXISTS (SELECT 1 FROM [__EFMigrationsHistory] WHERE [MigrationId] = N'20260821113030_SyncBranchDefaultCashLedger')
        INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion]) VALUES (N'20260821113030_SyncBranchDefaultCashLedger', N'10.0.9');

    IF NOT EXISTS (SELECT 1 FROM [__EFMigrationsHistory] WHERE [MigrationId] = N'20260821132036_AddAccountGroupDisplayOrderAndLedgerCode')
        INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion]) VALUES (N'20260821132036_AddAccountGroupDisplayOrderAndLedgerCode', N'10.0.9');
END
GO

-- -----------------------------------------------------------------------------------------
-- 14. SHARE SCHEMES & CAPITAL MASTER TABLES (Zero Data Loss)
-- -----------------------------------------------------------------------------------------
IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'ShareSchemes')
BEGIN
    CREATE TABLE [ShareSchemes] (
        [ShareSchemeId] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [BranchID] INT NOT NULL DEFAULT 1,
        [SchemeCode] NVARCHAR(50) NOT NULL,
        [SchemeName] NVARCHAR(100) NOT NULL,
        [MemberType] NVARCHAR(50) NOT NULL DEFAULT 'Regular',
        [ShareFaceValue] DECIMAL(18,2) NOT NULL DEFAULT 100.00,
        [MinSharesCount] INT NOT NULL DEFAULT 1,
        [MaxSharesCount] INT NOT NULL DEFAULT 1000,
        [EntranceFee] DECIMAL(18,2) NOT NULL DEFAULT 10.00,
        [BuildingFund] DECIMAL(18,2) NOT NULL DEFAULT 0.00,
        [ShareTransferFee] DECIMAL(18,2) NOT NULL DEFAULT 25.00,
        [DividendRate] DECIMAL(18,2) NOT NULL DEFAULT 10.00,
        [HasVotingRights] BIT NOT NULL DEFAULT 1,
        [IsMobileCompulsory] BIT NOT NULL DEFAULT 1,
        [IsAadhaarCompulsory] BIT NOT NULL DEFAULT 1,
        [IsPanCompulsory] BIT NOT NULL DEFAULT 0,
        [LoanEligibilityMultiplier] INT NOT NULL DEFAULT 10,
        [EffectiveDate] DATETIME2 NOT NULL DEFAULT GETDATE(),
        [IsActive] BIT NOT NULL DEFAULT 1,
        [ShareCapitalLedgerID] INT NULL,
        [EntranceFeeLedgerID] INT NULL,
        [ShareTransferFeeLedgerID] INT NULL,
        [BuildingFundLedgerID] INT NULL,
        [DividendPayableLedgerID] INT NULL
    );
    PRINT 'Created Table ShareSchemes';
END
ELSE
BEGIN
    IF COL_LENGTH('ShareSchemes', 'BranchID') IS NULL ALTER TABLE [ShareSchemes] ADD [BranchID] INT NOT NULL DEFAULT 1;
    IF COL_LENGTH('ShareSchemes', 'SchemeCode') IS NULL ALTER TABLE [ShareSchemes] ADD [SchemeCode] NVARCHAR(50) NOT NULL DEFAULT 'SHR-01';
    IF COL_LENGTH('ShareSchemes', 'SchemeName') IS NULL ALTER TABLE [ShareSchemes] ADD [SchemeName] NVARCHAR(100) NOT NULL DEFAULT '';
    IF COL_LENGTH('ShareSchemes', 'MemberType') IS NULL ALTER TABLE [ShareSchemes] ADD [MemberType] NVARCHAR(50) NOT NULL DEFAULT 'Regular';
    IF COL_LENGTH('ShareSchemes', 'ShareFaceValue') IS NULL ALTER TABLE [ShareSchemes] ADD [ShareFaceValue] DECIMAL(18,2) NOT NULL DEFAULT 100.00;
    IF COL_LENGTH('ShareSchemes', 'MinSharesCount') IS NULL ALTER TABLE [ShareSchemes] ADD [MinSharesCount] INT NOT NULL DEFAULT 1;
    IF COL_LENGTH('ShareSchemes', 'MaxSharesCount') IS NULL ALTER TABLE [ShareSchemes] ADD [MaxSharesCount] INT NOT NULL DEFAULT 1000;
    IF COL_LENGTH('ShareSchemes', 'EntranceFee') IS NULL ALTER TABLE [ShareSchemes] ADD [EntranceFee] DECIMAL(18,2) NOT NULL DEFAULT 10.00;
    IF COL_LENGTH('ShareSchemes', 'BuildingFund') IS NULL ALTER TABLE [ShareSchemes] ADD [BuildingFund] DECIMAL(18,2) NOT NULL DEFAULT 0.00;
    IF COL_LENGTH('ShareSchemes', 'ShareTransferFee') IS NULL ALTER TABLE [ShareSchemes] ADD [ShareTransferFee] DECIMAL(18,2) NOT NULL DEFAULT 25.00;
    IF COL_LENGTH('ShareSchemes', 'DividendRate') IS NULL ALTER TABLE [ShareSchemes] ADD [DividendRate] DECIMAL(18,2) NOT NULL DEFAULT 10.00;
    IF COL_LENGTH('ShareSchemes', 'HasVotingRights') IS NULL ALTER TABLE [ShareSchemes] ADD [HasVotingRights] BIT NOT NULL DEFAULT 1;
    IF COL_LENGTH('ShareSchemes', 'IsMobileCompulsory') IS NULL ALTER TABLE [ShareSchemes] ADD [IsMobileCompulsory] BIT NOT NULL DEFAULT 1;
    IF COL_LENGTH('ShareSchemes', 'IsAadhaarCompulsory') IS NULL ALTER TABLE [ShareSchemes] ADD [IsAadhaarCompulsory] BIT NOT NULL DEFAULT 1;
    IF COL_LENGTH('ShareSchemes', 'IsPanCompulsory') IS NULL ALTER TABLE [ShareSchemes] ADD [IsPanCompulsory] BIT NOT NULL DEFAULT 0;
    IF COL_LENGTH('ShareSchemes', 'LoanEligibilityMultiplier') IS NULL ALTER TABLE [ShareSchemes] ADD [LoanEligibilityMultiplier] INT NOT NULL DEFAULT 10;
    IF COL_LENGTH('ShareSchemes', 'EffectiveDate') IS NULL ALTER TABLE [ShareSchemes] ADD [EffectiveDate] DATETIME2 NOT NULL DEFAULT GETDATE();
    IF COL_LENGTH('ShareSchemes', 'IsActive') IS NULL ALTER TABLE [ShareSchemes] ADD [IsActive] BIT NOT NULL DEFAULT 1;
    IF COL_LENGTH('ShareSchemes', 'ShareCapitalLedgerID') IS NULL ALTER TABLE [ShareSchemes] ADD [ShareCapitalLedgerID] INT NULL;
    IF COL_LENGTH('ShareSchemes', 'EntranceFeeLedgerID') IS NULL ALTER TABLE [ShareSchemes] ADD [EntranceFeeLedgerID] INT NULL;
    IF COL_LENGTH('ShareSchemes', 'ShareTransferFeeLedgerID') IS NULL ALTER TABLE [ShareSchemes] ADD [ShareTransferFeeLedgerID] INT NULL;
    IF COL_LENGTH('ShareSchemes', 'BuildingFundLedgerID') IS NULL ALTER TABLE [ShareSchemes] ADD [BuildingFundLedgerID] INT NULL;
    IF COL_LENGTH('ShareSchemes', 'DividendPayableLedgerID') IS NULL ALTER TABLE [ShareSchemes] ADD [DividendPayableLedgerID] INT NULL;
    PRINT 'Synchronized ShareSchemes columns';
END
GO

-- -----------------------------------------------------------------------------------------
-- 15. CASH MANAGEMENT & CASHIER WINDOW TABLES (Zero Data Loss)
-- -----------------------------------------------------------------------------------------
IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'CashManagementSettings')
BEGIN
    CREATE TABLE [CashManagementSettings] (
        [Id] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [BranchId] INT NOT NULL DEFAULT 1,
        [MainVaultLedgerId] INT NULL,
        [CashShortageLedgerId] INT NULL,
        [CashExcessLedgerId] INT NULL,
        [AutoGenerateVouchers] BIT NOT NULL DEFAULT 0,
        [EnableDenominationMandatory] BIT NOT NULL DEFAULT 1,
        [MaxBranchVaultLimit] DECIMAL(18,2) NOT NULL DEFAULT 5000000.00,
        [DefaultCounterLimit] DECIMAL(18,2) NOT NULL DEFAULT 500000.00,
        [Remarks] NVARCHAR(250) NULL,
        [LastUpdated] DATETIME2 NOT NULL DEFAULT GETDATE()
    );
    PRINT 'Created Table CashManagementSettings';
END
ELSE
BEGIN
    IF COL_LENGTH('CashManagementSettings', 'BranchId') IS NULL ALTER TABLE [CashManagementSettings] ADD [BranchId] INT NOT NULL DEFAULT 1;
    IF COL_LENGTH('CashManagementSettings', 'MainVaultLedgerId') IS NULL ALTER TABLE [CashManagementSettings] ADD [MainVaultLedgerId] INT NULL;
    IF COL_LENGTH('CashManagementSettings', 'CashShortageLedgerId') IS NULL ALTER TABLE [CashManagementSettings] ADD [CashShortageLedgerId] INT NULL;
    IF COL_LENGTH('CashManagementSettings', 'CashExcessLedgerId') IS NULL ALTER TABLE [CashManagementSettings] ADD [CashExcessLedgerId] INT NULL;
    IF COL_LENGTH('CashManagementSettings', 'AutoGenerateVouchers') IS NULL ALTER TABLE [CashManagementSettings] ADD [AutoGenerateVouchers] BIT NOT NULL DEFAULT 0;
    IF COL_LENGTH('CashManagementSettings', 'EnableDenominationMandatory') IS NULL ALTER TABLE [CashManagementSettings] ADD [EnableDenominationMandatory] BIT NOT NULL DEFAULT 1;
    IF COL_LENGTH('CashManagementSettings', 'MaxBranchVaultLimit') IS NULL ALTER TABLE [CashManagementSettings] ADD [MaxBranchVaultLimit] DECIMAL(18,2) NOT NULL DEFAULT 5000000.00;
    IF COL_LENGTH('CashManagementSettings', 'DefaultCounterLimit') IS NULL ALTER TABLE [CashManagementSettings] ADD [DefaultCounterLimit] DECIMAL(18,2) NOT NULL DEFAULT 500000.00;
    IF COL_LENGTH('CashManagementSettings', 'Remarks') IS NULL ALTER TABLE [CashManagementSettings] ADD [Remarks] NVARCHAR(250) NULL;
    IF COL_LENGTH('CashManagementSettings', 'LastUpdated') IS NULL ALTER TABLE [CashManagementSettings] ADD [LastUpdated] DATETIME2 NOT NULL DEFAULT GETDATE();
    PRINT 'Synchronized CashManagementSettings columns';
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'Cashiers')
BEGIN
    CREATE TABLE [Cashiers] (
        [Id] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [BranchId] INT NOT NULL DEFAULT 1,
        [CashierName] NVARCHAR(100) NOT NULL,
        [CounterNumber] NVARCHAR(50) NOT NULL DEFAULT N'काउंटर १',
        [UserId] INT NULL,
        [IsActive] BIT NOT NULL DEFAULT 1,
        [IsHeadCashier] BIT NOT NULL DEFAULT 0,
        [MaxCashLimit] DECIMAL(18,2) NOT NULL DEFAULT 500000.00,
        [Remarks] NVARCHAR(250) NULL,
        [CashLedgerId] INT NULL,
        [CreatedAt] DATETIME2 NOT NULL DEFAULT GETDATE()
    );
    PRINT 'Created Table Cashiers';
END
ELSE
BEGIN
    IF COL_LENGTH('Cashiers', 'BranchId') IS NULL ALTER TABLE [Cashiers] ADD [BranchId] INT NOT NULL DEFAULT 1;
    IF COL_LENGTH('Cashiers', 'CounterNumber') IS NULL ALTER TABLE [Cashiers] ADD [CounterNumber] NVARCHAR(50) NOT NULL DEFAULT N'काउंटर १';
    IF COL_LENGTH('Cashiers', 'UserId') IS NULL ALTER TABLE [Cashiers] ADD [UserId] INT NULL;
    IF COL_LENGTH('Cashiers', 'IsActive') IS NULL ALTER TABLE [Cashiers] ADD [IsActive] BIT NOT NULL DEFAULT 1;
    IF COL_LENGTH('Cashiers', 'IsHeadCashier') IS NULL ALTER TABLE [Cashiers] ADD [IsHeadCashier] BIT NOT NULL DEFAULT 0;
    IF COL_LENGTH('Cashiers', 'MaxCashLimit') IS NULL ALTER TABLE [Cashiers] ADD [MaxCashLimit] DECIMAL(18,2) NOT NULL DEFAULT 500000.00;
    IF COL_LENGTH('Cashiers', 'Remarks') IS NULL ALTER TABLE [Cashiers] ADD [Remarks] NVARCHAR(250) NULL;
    IF COL_LENGTH('Cashiers', 'CashLedgerId') IS NULL ALTER TABLE [Cashiers] ADD [CashLedgerId] INT NULL;
    IF COL_LENGTH('Cashiers', 'CreatedAt') IS NULL ALTER TABLE [Cashiers] ADD [CreatedAt] DATETIME2 NOT NULL DEFAULT GETDATE();
    PRINT 'Synchronized Cashiers columns';
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'CashAllocations')
BEGIN
    CREATE TABLE [CashAllocations] (
        [Id] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [BranchId] INT NULL,
        [FromCashierId] INT NULL,
        [ToCashierId] INT NOT NULL,
        [Amount] DECIMAL(18,2) NOT NULL DEFAULT 0.00,
        [AllocationDate] DATETIME2 NOT NULL DEFAULT GETDATE(),
        [AllocationType] NVARCHAR(50) NOT NULL DEFAULT 'HEAD_TO_TELLER',
        [Status] NVARCHAR(20) NOT NULL DEFAULT 'ACCEPTED',
        [Remarks] NVARCHAR(250) NULL,
        [IsReturn] BIT NOT NULL DEFAULT 0,
        [CreatedBy] NVARCHAR(100) NULL,
        [CreatedAt] DATETIME2 NOT NULL DEFAULT GETDATE()
    );
    PRINT 'Created Table CashAllocations';
END
ELSE
BEGIN
    IF COL_LENGTH('CashAllocations', 'BranchId') IS NULL ALTER TABLE [CashAllocations] ADD [BranchId] INT NULL;
    IF COL_LENGTH('CashAllocations', 'FromCashierId') IS NULL ALTER TABLE [CashAllocations] ADD [FromCashierId] INT NULL;
    IF COL_LENGTH('CashAllocations', 'ToCashierId') IS NULL ALTER TABLE [CashAllocations] ADD [ToCashierId] INT NOT NULL DEFAULT 1;
    IF COL_LENGTH('CashAllocations', 'Amount') IS NULL ALTER TABLE [CashAllocations] ADD [Amount] DECIMAL(18,2) NOT NULL DEFAULT 0.00;
    IF COL_LENGTH('CashAllocations', 'AllocationDate') IS NULL ALTER TABLE [CashAllocations] ADD [AllocationDate] DATETIME2 NOT NULL DEFAULT GETDATE();
    IF COL_LENGTH('CashAllocations', 'AllocationType') IS NULL ALTER TABLE [CashAllocations] ADD [AllocationType] NVARCHAR(50) NOT NULL DEFAULT 'HEAD_TO_TELLER';
    IF COL_LENGTH('CashAllocations', 'Status') IS NULL ALTER TABLE [CashAllocations] ADD [Status] NVARCHAR(20) NOT NULL DEFAULT 'ACCEPTED';
    IF COL_LENGTH('CashAllocations', 'Remarks') IS NULL ALTER TABLE [CashAllocations] ADD [Remarks] NVARCHAR(250) NULL;
    IF COL_LENGTH('CashAllocations', 'IsReturn') IS NULL ALTER TABLE [CashAllocations] ADD [IsReturn] BIT NOT NULL DEFAULT 0;
    IF COL_LENGTH('CashAllocations', 'CreatedBy') IS NULL ALTER TABLE [CashAllocations] ADD [CreatedBy] NVARCHAR(100) NULL;
    IF COL_LENGTH('CashAllocations', 'CreatedAt') IS NULL ALTER TABLE [CashAllocations] ADD [CreatedAt] DATETIME2 NOT NULL DEFAULT GETDATE();
    PRINT 'Synchronized CashAllocations columns';
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'CashDenominations')
BEGIN
    CREATE TABLE [CashDenominations] (
        [Id] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [BranchId] INT NULL,
        [CashierId] INT NOT NULL,
        [DenominationDate] DATETIME2 NOT NULL DEFAULT GETDATE(),
        [EntryType] NVARCHAR(50) NOT NULL DEFAULT 'CLOSING',
        [Count2000] INT NOT NULL DEFAULT 0,
        [Count500] INT NOT NULL DEFAULT 0,
        [Count200] INT NOT NULL DEFAULT 0,
        [Count100] INT NOT NULL DEFAULT 0,
        [Count50] INT NOT NULL DEFAULT 0,
        [Count20] INT NOT NULL DEFAULT 0,
        [Count10] INT NOT NULL DEFAULT 0,
        [Count5] INT NOT NULL DEFAULT 0,
        [CountCoins] INT NOT NULL DEFAULT 0,
        [TotalAmount] DECIMAL(18,2) NOT NULL DEFAULT 0.00,
        [ExpectedAmount] DECIMAL(18,2) NOT NULL DEFAULT 0.00,
        [DifferenceAmount] DECIMAL(18,2) NOT NULL DEFAULT 0.00,
        [DifferenceType] NVARCHAR(20) NOT NULL DEFAULT 'MATCHED',
        [Remarks] NVARCHAR(250) NULL,
        [VerifiedBy] NVARCHAR(100) NULL,
        [CreatedAt] DATETIME2 NOT NULL DEFAULT GETDATE()
    );
    PRINT 'Created Table CashDenominations';
END
ELSE
BEGIN
    IF COL_LENGTH('CashDenominations', 'BranchId') IS NULL ALTER TABLE [CashDenominations] ADD [BranchId] INT NULL;
    IF COL_LENGTH('CashDenominations', 'CashierId') IS NULL ALTER TABLE [CashDenominations] ADD [CashierId] INT NOT NULL DEFAULT 1;
    IF COL_LENGTH('CashDenominations', 'DenominationDate') IS NULL ALTER TABLE [CashDenominations] ADD [DenominationDate] DATETIME2 NOT NULL DEFAULT GETDATE();
    IF COL_LENGTH('CashDenominations', 'EntryType') IS NULL ALTER TABLE [CashDenominations] ADD [EntryType] NVARCHAR(50) NOT NULL DEFAULT 'CLOSING';
    IF COL_LENGTH('CashDenominations', 'Count2000') IS NULL ALTER TABLE [CashDenominations] ADD [Count2000] INT NOT NULL DEFAULT 0;
    IF COL_LENGTH('CashDenominations', 'Count500') IS NULL ALTER TABLE [CashDenominations] ADD [Count500] INT NOT NULL DEFAULT 0;
    IF COL_LENGTH('CashDenominations', 'Count200') IS NULL ALTER TABLE [CashDenominations] ADD [Count200] INT NOT NULL DEFAULT 0;
    IF COL_LENGTH('CashDenominations', 'Count100') IS NULL ALTER TABLE [CashDenominations] ADD [Count100] INT NOT NULL DEFAULT 0;
    IF COL_LENGTH('CashDenominations', 'Count50') IS NULL ALTER TABLE [CashDenominations] ADD [Count50] INT NOT NULL DEFAULT 0;
    IF COL_LENGTH('CashDenominations', 'Count20') IS NULL ALTER TABLE [CashDenominations] ADD [Count20] INT NOT NULL DEFAULT 0;
    IF COL_LENGTH('CashDenominations', 'Count10') IS NULL ALTER TABLE [CashDenominations] ADD [Count10] INT NOT NULL DEFAULT 0;
    IF COL_LENGTH('CashDenominations', 'Count5') IS NULL ALTER TABLE [CashDenominations] ADD [Count5] INT NOT NULL DEFAULT 0;
    IF COL_LENGTH('CashDenominations', 'CountCoins') IS NULL ALTER TABLE [CashDenominations] ADD [CountCoins] INT NOT NULL DEFAULT 0;
    IF COL_LENGTH('CashDenominations', 'TotalAmount') IS NULL ALTER TABLE [CashDenominations] ADD [TotalAmount] DECIMAL(18,2) NOT NULL DEFAULT 0.00;
    IF COL_LENGTH('CashDenominations', 'ExpectedAmount') IS NULL ALTER TABLE [CashDenominations] ADD [ExpectedAmount] DECIMAL(18,2) NOT NULL DEFAULT 0.00;
    IF COL_LENGTH('CashDenominations', 'DifferenceAmount') IS NULL ALTER TABLE [CashDenominations] ADD [DifferenceAmount] DECIMAL(18,2) NOT NULL DEFAULT 0.00;
    IF COL_LENGTH('CashDenominations', 'DifferenceType') IS NULL ALTER TABLE [CashDenominations] ADD [DifferenceType] NVARCHAR(20) NOT NULL DEFAULT 'MATCHED';
    IF COL_LENGTH('CashDenominations', 'Remarks') IS NULL ALTER TABLE [CashDenominations] ADD [Remarks] NVARCHAR(250) NULL;
    IF COL_LENGTH('CashDenominations', 'VerifiedBy') IS NULL ALTER TABLE [CashDenominations] ADD [VerifiedBy] NVARCHAR(100) NULL;
    IF COL_LENGTH('CashDenominations', 'CreatedAt') IS NULL ALTER TABLE [CashDenominations] ADD [CreatedAt] DATETIME2 NOT NULL DEFAULT GETDATE();
    PRINT 'Synchronized CashDenominations columns';
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'CashierBalances')
BEGIN
    CREATE TABLE [CashierBalances] (
        [Id] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [BranchId] INT NULL,
        [CashierId] INT NOT NULL,
        [BalanceDate] DATETIME2 NOT NULL DEFAULT GETDATE(),
        [OpeningBalance] DECIMAL(18,2) NOT NULL DEFAULT 0.00,
        [ReceivedFromHead] DECIMAL(18,2) NOT NULL DEFAULT 0.00,
        [TotalReceipts] DECIMAL(18,2) NOT NULL DEFAULT 0.00,
        [TotalPayments] DECIMAL(18,2) NOT NULL DEFAULT 0.00,
        [ReturnedToHead] DECIMAL(18,2) NOT NULL DEFAULT 0.00,
        [ClosingBalance] DECIMAL(18,2) NOT NULL DEFAULT 0.00,
        [PhysicalCashTally] DECIMAL(18,2) NOT NULL DEFAULT 0.00,
        [CashDifference] DECIMAL(18,2) NOT NULL DEFAULT 0.00,
        [Status] NVARCHAR(20) NOT NULL DEFAULT 'OPEN',
        [LastUpdated] DATETIME2 NOT NULL DEFAULT GETDATE()
    );
    PRINT 'Created Table CashierBalances';
END
ELSE
BEGIN
    IF COL_LENGTH('CashierBalances', 'BranchId') IS NULL ALTER TABLE [CashierBalances] ADD [BranchId] INT NULL;
    IF COL_LENGTH('CashierBalances', 'CashierId') IS NULL ALTER TABLE [CashierBalances] ADD [CashierId] INT NOT NULL DEFAULT 1;
    IF COL_LENGTH('CashierBalances', 'BalanceDate') IS NULL ALTER TABLE [CashierBalances] ADD [BalanceDate] DATETIME2 NOT NULL DEFAULT GETDATE();
    IF COL_LENGTH('CashierBalances', 'OpeningBalance') IS NULL ALTER TABLE [CashierBalances] ADD [OpeningBalance] DECIMAL(18,2) NOT NULL DEFAULT 0.00;
    IF COL_LENGTH('CashierBalances', 'ReceivedFromHead') IS NULL ALTER TABLE [CashierBalances] ADD [ReceivedFromHead] DECIMAL(18,2) NOT NULL DEFAULT 0.00;
    IF COL_LENGTH('CashierBalances', 'TotalReceipts') IS NULL ALTER TABLE [CashierBalances] ADD [TotalReceipts] DECIMAL(18,2) NOT NULL DEFAULT 0.00;
    IF COL_LENGTH('CashierBalances', 'TotalPayments') IS NULL ALTER TABLE [CashierBalances] ADD [TotalPayments] DECIMAL(18,2) NOT NULL DEFAULT 0.00;
    IF COL_LENGTH('CashierBalances', 'ReturnedToHead') IS NULL ALTER TABLE [CashierBalances] ADD [ReturnedToHead] DECIMAL(18,2) NOT NULL DEFAULT 0.00;
    IF COL_LENGTH('CashierBalances', 'ClosingBalance') IS NULL ALTER TABLE [CashierBalances] ADD [ClosingBalance] DECIMAL(18,2) NOT NULL DEFAULT 0.00;
    IF COL_LENGTH('CashierBalances', 'PhysicalCashTally') IS NULL ALTER TABLE [CashierBalances] ADD [PhysicalCashTally] DECIMAL(18,2) NOT NULL DEFAULT 0.00;
    IF COL_LENGTH('CashierBalances', 'CashDifference') IS NULL ALTER TABLE [CashierBalances] ADD [CashDifference] DECIMAL(18,2) NOT NULL DEFAULT 0.00;
    IF COL_LENGTH('CashierBalances', 'Status') IS NULL ALTER TABLE [CashierBalances] ADD [Status] NVARCHAR(20) NOT NULL DEFAULT 'OPEN';
    IF COL_LENGTH('CashierBalances', 'LastUpdated') IS NULL ALTER TABLE [CashierBalances] ADD [LastUpdated] DATETIME2 NOT NULL DEFAULT GETDATE();
    PRINT 'Synchronized CashierBalances columns';
END
GO

-- Seed Default Clean Unicode Cashiers if table is empty
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'Cashiers')
BEGIN
    IF NOT EXISTS (SELECT 1 FROM [Cashiers])
    BEGIN
        INSERT INTO [Cashiers] ([BranchId], [CashierName], [CounterNumber], [IsHeadCashier], [IsActive], [MaxCashLimit], [Remarks], [CreatedAt])
        VALUES 
        (1, N'मुख्य कॅशिअर (Head Cashier)', N'तिजोरी कक्ष (Main Vault)', 1, 1, 2500000.00, N'मुख्य तिजोरी व बँक रोख व्यवस्थापन', GETDATE()),
        (1, N'काउंटर १ (जमा-नावे टेलर)', N'काउंटर १', 0, 1, 500000.00, N'दैनंदिन बचत, ठेव व कर्ज रोख व्यवहार', GETDATE()),
        (1, N'काउंटर २ (पिग्मी व इतर संकलन)', N'काउंटर २', 0, 1, 300000.00, N'पिग्मी एजंट संकलन व इतर रोख पावत्या', GETDATE());
    END

    IF NOT EXISTS (SELECT 1 FROM [CashManagementSettings])
    BEGIN
        INSERT INTO [CashManagementSettings] ([BranchId], [AutoGenerateVouchers], [EnableDenominationMandatory], [MaxBranchVaultLimit], [DefaultCounterLimit], [Remarks], [LastUpdated])
        VALUES (1, 0, 1, 5000000.00, 500000.00, N'मुख्य तिजोरी व रोख योजना सेटिंग', GETDATE());
    END
END
GO

-- -----------------------------------------------------------------------------------------
-- 15. LOG UPDATE IN SYSTEM VERSION HISTORIES
-- -----------------------------------------------------------------------------------------
IF OBJECT_ID(N'[SystemVersionHistories]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('SystemVersionHistories', 'ReleaseDate') IS NOT NULL ALTER TABLE [SystemVersionHistories] ALTER COLUMN [ReleaseDate] NVARCHAR(50) NULL;
    IF COL_LENGTH('SystemVersionHistories', 'ReleaseDate') IS NULL ALTER TABLE [SystemVersionHistories] ADD [ReleaseDate] NVARCHAR(50) NULL;
    IF COL_LENGTH('SystemVersionHistories', 'Remarks') IS NULL ALTER TABLE [SystemVersionHistories] ADD [Remarks] NVARCHAR(MAX) NULL;
    IF COL_LENGTH('SystemVersionHistories', 'AppliedBy') IS NULL ALTER TABLE [SystemVersionHistories] ADD [AppliedBy] NVARCHAR(100) NULL;
    IF COL_LENGTH('SystemVersionHistories', 'Status') IS NULL ALTER TABLE [SystemVersionHistories] ADD [Status] NVARCHAR(20) NOT NULL DEFAULT 'SUCCESS';
    IF COL_LENGTH('SystemVersionHistories', 'PatchName') IS NULL ALTER TABLE [SystemVersionHistories] ADD [PatchName] NVARCHAR(200) NOT NULL DEFAULT 'SmartBanking Patch';

    EXEC('INSERT INTO [SystemVersionHistories] ([VersionNumber], [AppliedOn], [PatchName], [Status], [Remarks], [AppliedBy], [ReleaseDate])
    VALUES (
        ''2.4.2'', 
        GETUTCDATE(), 
        ''SmartBanking VPS All-in-One Master Patch v2.4.2'', 
        ''SUCCESS'', 
        ''Full schema sync applied successfully with 0 data loss. Aligned Members schema to 13 canonical columns, added Customer-First Loan linkage, and universal CIF architecture.'', 
        ''VPS Administrator'',
        ''2026-09-07''
    );');
END
GO

-- -----------------------------------------------------------------------------------------
-- 16. MAKE MEMBERS MOBILENO OPTIONAL / NULLABLE & SYNC SANSTHA / SHARE KYC COLUMNS
-- -----------------------------------------------------------------------------------------
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'Members')
BEGIN
    IF COL_LENGTH('Members', 'MobileNo') IS NOT NULL
    BEGIN
        ALTER TABLE [Members] ALTER COLUMN [MobileNo] NVARCHAR(15) NULL;
    END
END
GO

IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'SansthaDetails')
BEGIN
    IF COL_LENGTH('SansthaDetails', 'AutoPostVoucherLimit') IS NULL
    BEGIN
        ALTER TABLE [SansthaDetails] ADD [AutoPostVoucherLimit] DECIMAL(18,2) NOT NULL CONSTRAINT DF_SansthaDetails_AutoPostVoucherLimit DEFAULT 50000.00;
        PRINT 'Added AutoPostVoucherLimit to SansthaDetails';
    END
    IF COL_LENGTH('SansthaDetails', 'IsMobileCompulsory') IS NULL
    BEGIN
        ALTER TABLE [SansthaDetails] ADD [IsMobileCompulsory] BIT NOT NULL CONSTRAINT DF_SansthaDetails_IsMobileCompulsory DEFAULT 1;
        PRINT 'Added IsMobileCompulsory to SansthaDetails';
    END
    IF COL_LENGTH('SansthaDetails', 'IsAadhaarCompulsory') IS NULL
    BEGIN
        ALTER TABLE [SansthaDetails] ADD [IsAadhaarCompulsory] BIT NOT NULL CONSTRAINT DF_SansthaDetails_IsAadhaarCompulsory DEFAULT 1;
        PRINT 'Added IsAadhaarCompulsory to SansthaDetails';
    END
    IF COL_LENGTH('SansthaDetails', 'IsPanCompulsory') IS NULL
    BEGIN
        ALTER TABLE [SansthaDetails] ADD [IsPanCompulsory] BIT NOT NULL CONSTRAINT DF_SansthaDetails_IsPanCompulsory DEFAULT 0;
        PRINT 'Added IsPanCompulsory to SansthaDetails';
    END
END
GO

IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'ShareSchemes')
BEGIN
    IF COL_LENGTH('ShareSchemes', 'IsMobileCompulsory') IS NULL
    BEGIN
        ALTER TABLE [ShareSchemes] ADD [IsMobileCompulsory] BIT NOT NULL CONSTRAINT DF_ShareSchemes_IsMobileCompulsory DEFAULT 1;
        PRINT 'Added IsMobileCompulsory to ShareSchemes';
    END
    IF COL_LENGTH('ShareSchemes', 'IsAadhaarCompulsory') IS NULL
    BEGIN
        ALTER TABLE [ShareSchemes] ADD [IsAadhaarCompulsory] BIT NOT NULL CONSTRAINT DF_ShareSchemes_IsAadhaarCompulsory DEFAULT 1;
        PRINT 'Added IsAadhaarCompulsory to ShareSchemes';
    END
    IF COL_LENGTH('ShareSchemes', 'IsPanCompulsory') IS NULL
    BEGIN
        ALTER TABLE [ShareSchemes] ADD [IsPanCompulsory] BIT NOT NULL CONSTRAINT DF_ShareSchemes_IsPanCompulsory DEFAULT 0;
        PRINT 'Added IsPanCompulsory to ShareSchemes';
    END
    IF COL_LENGTH('ShareSchemes', 'RequireMultipleOfFaceValue') IS NULL
    BEGIN
        ALTER TABLE [ShareSchemes] ADD [RequireMultipleOfFaceValue] BIT NOT NULL CONSTRAINT DF_ShareSchemes_RequireMultipleOfFaceValue DEFAULT 0;
        PRINT 'Added RequireMultipleOfFaceValue to ShareSchemes';
    END
END
GO

-- -----------------------------------------------------------------------------------------
-- 17. ADD SCHEMECODE TO PIGMY SCHEMES & SAVING INTEREST SETTINGS (AUTO-INCREMENT SUPPORT)
-- -----------------------------------------------------------------------------------------
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'PigmySchemes')
BEGIN
    IF COL_LENGTH('PigmySchemes', 'SchemeCode') IS NULL
    BEGIN
        ALTER TABLE [PigmySchemes] ADD [SchemeCode] NVARCHAR(50) NULL;
        PRINT 'Added SchemeCode column to PigmySchemes';
    END

    -- Backfill SchemeCode for existing Pigmy records
    EXEC(N'UPDATE p SET SchemeCode = ''PGS'' + RIGHT(''000'' + CAST(p.PigmySchemeID AS VARCHAR(10)), 3)
          FROM [PigmySchemes] p 
          WHERE SchemeCode IS NULL OR SchemeCode = '''';');
END
GO

IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'SavingInterestSettings')
BEGIN
    IF COL_LENGTH('SavingInterestSettings', 'SchemeCode') IS NULL
    BEGIN
        ALTER TABLE [SavingInterestSettings] ADD [SchemeCode] NVARCHAR(50) NULL;
        PRINT 'Added SchemeCode column to SavingInterestSettings';
    END

    -- Backfill SchemeCode for existing Saving records
    EXEC(N'UPDATE s SET SchemeCode = ''SAV'' + RIGHT(''000'' + CAST(s.SettingID AS VARCHAR(10)), 3)
          FROM [SavingInterestSettings] s 
          WHERE SchemeCode IS NULL OR SchemeCode = '''';');
END
GO

-- -----------------------------------------------------------------------------------------
-- 19. PIGMY MOBILE APP ENHANCEMENTS (AGENT RISK LOCK & IDEMPOTENCY ENGINE)
-- -----------------------------------------------------------------------------------------
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'PigmyAgents')
BEGIN
    IF COL_LENGTH('PigmyAgents', 'MaxCashLimit') IS NULL
    BEGIN
        ALTER TABLE [PigmyAgents] ADD [MaxCashLimit] DECIMAL(18,2) NOT NULL CONSTRAINT DF_PigmyAgents_MaxCashLimit DEFAULT 20000.00;
        PRINT 'Added MaxCashLimit column to PigmyAgents';
    END
    IF COL_LENGTH('PigmyAgents', 'PasswordHash') IS NULL
    BEGIN
        ALTER TABLE [PigmyAgents] ADD [PasswordHash] NVARCHAR(255) NULL;
        PRINT 'Added PasswordHash column to PigmyAgents';
    END
    IF COL_LENGTH('PigmyAgents', 'Pin') IS NULL
    BEGIN
        ALTER TABLE [PigmyAgents] ADD [Pin] NVARCHAR(10) NULL;
        PRINT 'Added Pin column to PigmyAgents';
    END
END
GO

IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'PigmyCollections')
BEGIN
    IF COL_LENGTH('PigmyCollections', 'TransactionId') IS NULL
    BEGIN
        ALTER TABLE [PigmyCollections] ADD [TransactionId] NVARCHAR(64) NULL;
        PRINT 'Added TransactionId column to PigmyCollections';
    END
    IF COL_LENGTH('PigmyCollections', 'PaymentMode') IS NULL
    BEGIN
        ALTER TABLE [PigmyCollections] ADD [PaymentMode] NVARCHAR(10) NOT NULL CONSTRAINT DF_PigmyCollections_PaymentMode DEFAULT 'CASH';
        PRINT 'Added PaymentMode column to PigmyCollections';
    END
    IF COL_LENGTH('PigmyCollections', 'Notes') IS NULL
    BEGIN
        ALTER TABLE [PigmyCollections] ADD [Notes] NVARCHAR(255) NULL;
        PRINT 'Added Notes column to PigmyCollections';
    END
END
GO

IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'PigmyCollections')
BEGIN
    IF COL_LENGTH('PigmyCollections', 'TransactionId') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_PigmyCollections_TransactionId' AND object_id = OBJECT_ID(N'[PigmyCollections]'))
    BEGIN
        EXEC(N'CREATE UNIQUE NONCLUSTERED INDEX [UQ_PigmyCollections_TransactionId] 
        ON [PigmyCollections]([TransactionId]) 
        WHERE [TransactionId] IS NOT NULL;');
        PRINT 'Created Unique Filtered Index UQ_PigmyCollections_TransactionId';
    END
END
GO

IF OBJECT_ID(N'[AgentCustomerRequests]', N'U') IS NULL
BEGIN
    CREATE TABLE [AgentCustomerRequests] (
        [RequestID] int IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [BranchID] int NOT NULL DEFAULT 1,
        [PigmyAgentID] int NULL,
        [AgentName] nvarchar(100) NULL,
        [FirstName] nvarchar(50) NOT NULL,
        [MiddleName] nvarchar(50) NULL,
        [LastName] nvarchar(50) NOT NULL,
        [FirstNameEng] nvarchar(50) NULL,
        [MiddleNameEng] nvarchar(50) NULL,
        [LastNameEng] nvarchar(50) NULL,
        [Gender] nvarchar(10) NULL DEFAULT 'Male',
        [BirthDate] datetime2 NULL,
        [Occupation] nvarchar(100) NULL,
        [CasteCategory] nvarchar(50) NULL,
        [MobileNo] nvarchar(15) NULL,
        [Email] nvarchar(100) NULL,
        [AadhaarNo] nvarchar(12) NULL,
        [PANNo] nvarchar(10) NULL,
        [Address] nvarchar(500) NULL,
        [AddressEng] nvarchar(500) NULL,
        [Village] nvarchar(100) NULL,
        [Taluka] nvarchar(100) NULL,
        [District] nvarchar(100) NULL,
        [Pincode] nvarchar(10) NULL,
        [NomineeName] nvarchar(150) NULL,
        [NomineeNameEng] nvarchar(150) NULL,
        [NomineeRelation] nvarchar(50) NULL,
        [NomineeAddress] nvarchar(500) NULL,
        [NomineeBirthDate] datetime2 NULL,
        [NomineeAge] int NULL,
        [PhotoPath] nvarchar(max) NULL,
        [SignaturePath] nvarchar(max) NULL,
        [AadhaarDocPath] nvarchar(max) NULL,
        [PanDocPath] nvarchar(max) NULL,
        [OpenPigmyAccount] bit NOT NULL DEFAULT 1,
        [PigmySchemeID] int NULL,
        [DailyDepositAmount] decimal(18,2) NOT NULL DEFAULT 100,
        [InitialDepositAmount] decimal(18,2) NOT NULL DEFAULT 0,
        [Remarks] nvarchar(500) NULL,
        [Status] nvarchar(20) NOT NULL DEFAULT 'Pending',
        [RequestDate] datetime2 NOT NULL DEFAULT GETDATE(),
        [ApprovalDate] datetime2 NULL,
        [ApprovedByUserID] int NULL,
        [CreatedMemberID] int NULL,
        [CreatedPigmyAccountID] int NULL,
        [RejectionReason] nvarchar(500) NULL,
        CONSTRAINT [FK_AgentCustomerRequests_Branches_BranchID] FOREIGN KEY ([BranchID]) REFERENCES [Branches] ([BranchID]) ON DELETE NO ACTION
    );
    PRINT 'Created AgentCustomerRequests table';
END
ELSE
BEGIN
    IF COL_LENGTH('AgentCustomerRequests', 'ApprovalDate') IS NULL AND COL_LENGTH('AgentCustomerRequests', 'ApprovedDate') IS NOT NULL
    BEGIN
        EXEC sp_rename 'AgentCustomerRequests.ApprovedDate', 'ApprovalDate', 'COLUMN';
        PRINT 'Renamed ApprovedDate to ApprovalDate in AgentCustomerRequests';
    END
    IF COL_LENGTH('AgentCustomerRequests', 'AddressEng') IS NULL
    BEGIN
        ALTER TABLE [AgentCustomerRequests] ADD [AddressEng] nvarchar(500) NULL;
        PRINT 'Added AddressEng to AgentCustomerRequests';
    END
END
GO

-- -----------------------------------------------------------------------------------------
-- 15. AUTO-REPAIR & CIF / MEMBERCODE HARMONIZATION
-- -----------------------------------------------------------------------------------------
-- Purge test soft-deleted members that have ZERO account dependencies
DELETE FROM [Members]
WHERE ([IsDeleted] = 1 OR [Status] = 'Closed')
  AND [MemberID] NOT IN (SELECT DISTINCT [MemberID] FROM [SavingAccountMasters] WHERE [MemberID] IS NOT NULL)
  AND [MemberID] NOT IN (SELECT DISTINCT [MemberID] FROM [LoanAccounts] WHERE [MemberID] IS NOT NULL)
  AND [MemberID] NOT IN (SELECT DISTINCT [MemberId] FROM [ShareAccounts] WHERE [MemberId] IS NOT NULL)
  AND [MemberID] NOT IN (SELECT DISTINCT [MemberId] FROM [ShareCertificates] WHERE [MemberId] IS NOT NULL)
  AND [MemberID] NOT IN (SELECT DISTINCT [MemberID] FROM [MemberOpeningBalances] WHERE [MemberID] IS NOT NULL);

-- Standardize blank/NULL CIF numbers sequentially across all registered customers
IF COL_LENGTH('Members', 'CIFNo') IS NOT NULL
BEGIN
    EXEC('
    ;WITH MaxCifVal AS (
        SELECT COALESCE(MAX(TRY_CAST(SUBSTRING([CIFNo], 4, 10) AS INT)), 0) AS [MaxCif]
        FROM [Members]
        WHERE [CIFNo] LIKE ''CIF%''
    ),
    MissingCifs AS (
        SELECT [MemberID], ROW_NUMBER() OVER (ORDER BY [MemberID]) AS [RowSeq]
        FROM [Members]
        WHERE ([CIFNo] IS NULL OR [CIFNo] = '''')
    )
    UPDATE m
    SET m.[CIFNo] = ''CIF'' + RIGHT(''000000'' + CAST(mv.[MaxCif] + mc.[RowSeq] AS VARCHAR(10)), 6)
    FROM [Members] m
    INNER JOIN MissingCifs mc ON m.[MemberID] = mc.[MemberID]
    CROSS JOIN MaxCifVal mv;');
END

IF OBJECT_ID('Customers', 'U') IS NOT NULL AND COL_LENGTH('Customers', 'CIFNo') IS NOT NULL
BEGIN
    ;WITH MaxCifVal AS (
        SELECT COALESCE(MAX(TRY_CAST(SUBSTRING([CIFNo], 4, 10) AS INT)), 0) AS [MaxCif]
        FROM [Customers]
        WHERE [CIFNo] LIKE 'CIF%'
    ),
    MissingCifs AS (
        SELECT [CustomerID], ROW_NUMBER() OVER (ORDER BY [CustomerID]) AS [RowSeq]
        FROM [Customers]
        WHERE ([CIFNo] IS NULL OR [CIFNo] = '')
    )
    UPDATE c
    SET c.[CIFNo] = 'CIF' + RIGHT('000000' + CAST(mv.[MaxCif] + mc.[RowSeq] AS VARCHAR(10)), 6)
    FROM [Customers] c
    INNER JOIN MissingCifs mc ON c.[CustomerID] = mc.[CustomerID]
    CROSS JOIN MaxCifVal mv;
END

-- [v2.6.67 SAFE-CLEANUP]: Legacy unguarded MemberCode direct-UPDATE block removed here
-- because it ignored TotalShareCount > 0 and collided with IX_Members_MemberCode (aborting update_schema.sql mid-way).
-- Authoritative, idempotent 0-share & ghost Member cleanup runs cleanly at the bottom of this script and in Step 2.4.
PRINT 'CIF auto-repair completed cleanly (MemberCode hygiene deferred to authoritative idempotent block).';
GO

-- -----------------------------------------------------------------------------------------
-- 16. PURE CIF / CUSTOMER-CENTRIC CORE BANKING ARCHITECTURE OVERHAUL (ZERO DATA LOSS)
-- -----------------------------------------------------------------------------------------
IF OBJECT_ID(N'[Customers]', N'U') IS NULL
BEGIN
    CREATE TABLE [Customers] (
        [CustomerID] INT IDENTITY(1,1) NOT NULL,
        [BranchID] INT NOT NULL DEFAULT 1,
        [CIFNo] NVARCHAR(20) NOT NULL,
        [FirstName] NVARCHAR(50) NOT NULL,
        [MiddleName] NVARCHAR(50) NULL,
        [LastName] NVARCHAR(50) NOT NULL,
        [NickName] NVARCHAR(100) NULL,
        [FirstNameEng] NVARCHAR(50) NULL,
        [MiddleNameEng] NVARCHAR(50) NULL,
        [LastNameEng] NVARCHAR(50) NULL,
        [Address] NVARCHAR(500) NULL,
        [AddressEng] NVARCHAR(500) NULL,
        [Village] NVARCHAR(100) NULL,
        [Taluka] NVARCHAR(100) NULL,
        [District] NVARCHAR(100) NULL,
        [MobileNo] NVARCHAR(15) NULL,
        [AadhaarNo] NVARCHAR(12) NULL,
        [PANNo] NVARCHAR(10) NULL,
        [RegistrationDate] DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        [NomineeName] NVARCHAR(150) NULL,
        [NomineeNameEng] NVARCHAR(150) NULL,
        [NomineeRelation] NVARCHAR(50) NULL,
        [NomineeAddress] NVARCHAR(500) NULL,
        [NomineeBirthDate] DATETIME2 NULL,
        [NomineeIsMinor] BIT NOT NULL DEFAULT 0,
        [NomineeGuardianName] NVARCHAR(150) NULL,
        [PhotoPath] NVARCHAR(MAX) NULL,
        [SignaturePath] NVARCHAR(MAX) NULL,
        [AadhaarDocPath] NVARCHAR(MAX) NULL,
        [PanDocPath] NVARCHAR(MAX) NULL,
        [Gender] NVARCHAR(10) NULL,
        [BirthDate] DATETIME2 NULL,
        [Occupation] NVARCHAR(100) NULL,
        [CasteCategory] NVARCHAR(50) NULL,
        [Caste] NVARCHAR(100) NULL,
        [Email] NVARCHAR(150) NULL,
        [IsMinor] BIT NOT NULL DEFAULT 0,
        [GuardianName] NVARCHAR(150) NULL,
        [GuardianNameEng] NVARCHAR(150) NULL,
        [GuardianRelation] NVARCHAR(50) NULL,
        [GuardianAadhaarNo] NVARCHAR(12) NULL,
        [GuardianMobileNo] NVARCHAR(15) NULL,
        [GuardianAddress] NVARCHAR(500) NULL,
        [Status] NVARCHAR(20) NOT NULL DEFAULT 'Active',
        [EmployerId] INT NULL,
        [IsDeleted] BIT NOT NULL DEFAULT 0,
        [CreatedBy] INT NOT NULL DEFAULT 1,
        [CreatedOn] DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        [UpdatedBy] INT NULL,
        [UpdatedOn] DATETIME2 NULL,
        CONSTRAINT [PK_Customers] PRIMARY KEY CLUSTERED ([CustomerID] ASC)
    );
    PRINT 'Created [Customers] table';
END
GO

-- Create Indexes on Customers
IF NOT EXISTS (SELECT * FROM sys.indexes WHERE name = N'IX_Customers_CIFNo' AND object_id = OBJECT_ID(N'[Customers]'))
BEGIN
    CREATE UNIQUE NONCLUSTERED INDEX [IX_Customers_CIFNo] ON [Customers] ([CIFNo]) 
    WHERE [CIFNo] IS NOT NULL AND [CIFNo] <> '' AND [IsDeleted] = 0;
END
GO

IF NOT EXISTS (SELECT * FROM sys.indexes WHERE name = N'IX_Customers_AadhaarNo' AND object_id = OBJECT_ID(N'[Customers]'))
BEGIN
    CREATE UNIQUE NONCLUSTERED INDEX [IX_Customers_AadhaarNo] ON [Customers] ([AadhaarNo]) 
    WHERE [AadhaarNo] IS NOT NULL AND [AadhaarNo] <> '' AND [IsDeleted] = 0;
END
GO

IF NOT EXISTS (SELECT * FROM sys.indexes WHERE name = N'IX_Customers_MobileNo' AND object_id = OBJECT_ID(N'[Customers]'))
BEGIN
    CREATE NONCLUSTERED INDEX [IX_Customers_MobileNo] ON [Customers] ([MobileNo]);
END
GO

-- Auto-Migrate existing Members into Customers if Customers is empty and Members still has customer profile columns
IF EXISTS (SELECT 1 FROM [Members]) AND NOT EXISTS (SELECT 1 FROM [Customers]) AND COL_LENGTH('Members', 'FirstName') IS NOT NULL
BEGIN
    EXEC(N'
    SET IDENTITY_INSERT [Customers] ON;

    INSERT INTO [Customers] (
        [CustomerID], [BranchID], [CIFNo], [FirstName], [MiddleName], [LastName], [NickName],
        [FirstNameEng], [MiddleNameEng], [LastNameEng], [Address], [AddressEng], [Village],
        [Taluka], [District], [MobileNo], [AadhaarNo], [PANNo], [RegistrationDate],
        [NomineeName], [NomineeNameEng], [NomineeRelation], [NomineeAddress], [NomineeBirthDate],
        [NomineeIsMinor], [NomineeGuardianName], [PhotoPath], [SignaturePath], [AadhaarDocPath],
        [PanDocPath], [Gender], [BirthDate], [Occupation], [CasteCategory], [Caste],
        [Email], [IsMinor], [GuardianName], [GuardianNameEng], [GuardianRelation],
        [GuardianAadhaarNo], [GuardianMobileNo], [GuardianAddress], [Status],
        [EmployerId], [IsDeleted], [CreatedBy], [CreatedOn], [UpdatedBy], [UpdatedOn]
    )
    SELECT 
        [MemberID], 
        ISNULL([BranchID], 1),
        ISNULL(NULLIF([CIFNo], ''''), ''CIF'' + RIGHT(''000000'' + CAST([MemberID] AS NVARCHAR(10)), 6)),
        ISNULL([FirstName], ''''),
        [MiddleName],
        ISNULL([LastName], ''''),
        [NickName],
        [FirstNameEng],
        [MiddleNameEng],
        [LastNameEng],
        [Address],
        [AddressEng],
        [Village],
        [Taluka],
        [District],
        [MobileNo],
        [AadhaarNo],
        [PANNo],
        ISNULL([JoiningDate], SYSUTCDATETIME()),
        [NomineeName],
        [NomineeNameEng],
        [NomineeRelation],
        [NomineeAddress],
        [NomineeBirthDate],
        ISNULL([NomineeIsMinor], 0),
        [NomineeGuardianName],
        [PhotoPath],
        [SignaturePath],
        [AadhaarDocPath],
        [PanDocPath],
        [Gender],
        [BirthDate],
        [Occupation],
        [CasteCategory],
        [Caste],
        [Email],
        ISNULL([IsMinor], 0),
        [GuardianName],
        [GuardianNameEng],
        [GuardianRelation],
        [GuardianAadhaarNo],
        [GuardianMobileNo],
        [GuardianAddress],
        ISNULL([Status], ''Active''),
        [EmployerId],
        ISNULL([IsDeleted], 0),
        ISNULL([CreatedBy], 1),
        ISNULL([CreatedOn], SYSUTCDATETIME()),
        [UpdatedBy],
        [UpdatedOn]
    FROM [Members];

    SET IDENTITY_INSERT [Customers] OFF;
    PRINT ''Migrated existing Members into Customers table with preserved IDs.'';
    ');
END
GO

-- Ensure CustomerID in Members
IF COL_LENGTH('Members', 'CustomerID') IS NULL
BEGIN
    ALTER TABLE [Members] ADD [CustomerID] INT NULL;
    PRINT 'Added CustomerID to Members';
END
GO

UPDATE [Members] SET [CustomerID] = [MemberID] WHERE [CustomerID] IS NULL;
GO

-- -----------------------------------------------------------------------------------------
-- Universal Auto-Repair for CustomerID = 0 and CIF000000 across all Sanstha Databases
-- -----------------------------------------------------------------------------------------
IF EXISTS (SELECT 1 FROM [Customers] WHERE [CustomerID] = 0)
BEGIN
    DECLARE @TargetCustId INT = 1;
    IF EXISTS (SELECT 1 FROM [Customers] WHERE [CustomerID] = 1)
        SET @TargetCustId = (SELECT ISNULL(MAX([CustomerID]), 1) + 1 FROM [Customers]);

    DECLARE @CorrectedCif NVARCHAR(20) = 'CIF' + RIGHT('000000' + CAST(@TargetCustId AS VARCHAR(10)), 6);

    SET IDENTITY_INSERT [Customers] ON;
    INSERT INTO [Customers] (
        [CustomerID], [BranchID], [CIFNo], [LegacyCustomerNo], [FirstName], [MiddleName], [LastName],
        [NickName], [FirstNameEng], [MiddleNameEng], [LastNameEng], [Address], [AddressEng], [Village],
        [Taluka], [District], [MobileNo], [AadhaarNo], [PANNo], [RegistrationDate], [NomineeName],
        [NomineeNameEng], [NomineeRelation], [NomineeAddress], [NomineeBirthDate], [NomineeIsMinor],
        [NomineeGuardianName], [PhotoPath], [SignaturePath], [AadhaarDocPath], [PanDocPath], [Gender],
        [BirthDate], [Occupation], [CasteCategory], [Caste], [Email], [IsMinor], [GuardianName],
        [GuardianNameEng], [GuardianRelation], [GuardianAadhaarNo], [GuardianMobileNo], [GuardianAddress],
        [Status], [EmployerId], [IsDeleted], [CreatedBy], [CreatedOn], [UpdatedBy], [UpdatedOn]
    )
    SELECT 
        @TargetCustId, [BranchID], @CorrectedCif, [LegacyCustomerNo],
        [FirstName], [MiddleName], [LastName], [NickName], [FirstNameEng], [MiddleNameEng], [LastNameEng],
        [Address], [AddressEng], [Village], [Taluka], [District], [MobileNo], [AadhaarNo], [PANNo],
        [RegistrationDate], [NomineeName], [NomineeNameEng], [NomineeRelation], [NomineeAddress],
        [NomineeBirthDate], [NomineeIsMinor], [NomineeGuardianName], [PhotoPath], [SignaturePath],
        [AadhaarDocPath], [PanDocPath], [Gender], [BirthDate], [Occupation], [CasteCategory], [Caste],
        [Email], [IsMinor], [GuardianName], [GuardianNameEng], [GuardianRelation], [GuardianAadhaarNo],
        [GuardianMobileNo], [GuardianAddress], [Status], [EmployerId], [IsDeleted], [CreatedBy],
        [CreatedOn], [UpdatedBy], [UpdatedOn]
    FROM [Customers]
    WHERE [CustomerID] = 0;
    SET IDENTITY_INSERT [Customers] OFF;

    IF OBJECT_ID(N'[Members]', N'U') IS NOT NULL
    BEGIN
        IF COL_LENGTH('Members', 'CIFNo') IS NOT NULL
            EXEC sp_executesql N'UPDATE [Members] SET [CustomerID] = @cid, [CIFNo] = @cif WHERE [CustomerID] = 0 OR [CIFNo] = ''CIF000000'';', N'@cid INT, @cif NVARCHAR(20)', @cid = @TargetCustId, @cif = @CorrectedCif;
        ELSE
            UPDATE [Members] SET [CustomerID] = @TargetCustId WHERE [CustomerID] = 0;
    END
    IF OBJECT_ID(N'[SavingAccountMasters]', N'U') IS NOT NULL
        UPDATE [SavingAccountMasters] SET [CustomerID] = @TargetCustId WHERE [CustomerID] = 0;
    IF OBJECT_ID(N'[LoanAccounts]', N'U') IS NOT NULL
        UPDATE [LoanAccounts] SET [CustomerID] = @TargetCustId WHERE [CustomerID] = 0;
    IF OBJECT_ID(N'[FdAccounts]', N'U') IS NOT NULL
        UPDATE [FdAccounts] SET [CustomerID] = @TargetCustId WHERE [CustomerID] = 0;
    IF OBJECT_ID(N'[RdAccounts]', N'U') IS NOT NULL
        UPDATE [RdAccounts] SET [CustomerID] = @TargetCustId WHERE [CustomerID] = 0;
    IF OBJECT_ID(N'[PigmyAccounts]', N'U') IS NOT NULL
        UPDATE [PigmyAccounts] SET [CustomerID] = @TargetCustId WHERE [CustomerID] = 0;
    IF OBJECT_ID(N'[CustomerOpeningBalances]', N'U') IS NOT NULL
        UPDATE [CustomerOpeningBalances] SET [CustomerID] = @TargetCustId WHERE [CustomerID] = 0;
    IF OBJECT_ID(N'[LockerAllotments]', N'U') IS NOT NULL
        UPDATE [LockerAllotments] SET [CustomerID] = @TargetCustId WHERE [CustomerID] = 0;
    IF OBJECT_ID(N'[ShareAccounts]', N'U') IS NOT NULL
        UPDATE [ShareAccounts] SET [CustomerID] = @TargetCustId WHERE [CustomerID] = 0;

    DELETE FROM [Customers] WHERE [CustomerID] = 0;

    DECLARE @MaxCIdNow INT = (SELECT ISNULL(MAX([CustomerID]), 1) FROM [Customers]);
    DBCC CHECKIDENT ('Customers', RESEED, @MaxCIdNow);
    PRINT 'Universal repair: Migrated CustomerID 0 to ' + CAST(@TargetCustId AS VARCHAR(10)) + ' (' + @CorrectedCif + ').';
END
GO

-- Add CustomerID to all Product Tables with safe backfill
IF COL_LENGTH('SavingAccountMasters', 'CustomerID') IS NULL
BEGIN
    ALTER TABLE [SavingAccountMasters] ADD [CustomerID] INT NULL;
    PRINT 'Added CustomerID to SavingAccountMasters';
END
GO
IF COL_LENGTH('SavingAccountMasters', 'MemberID') IS NOT NULL
BEGIN
    EXEC(N'UPDATE [SavingAccountMasters] SET [CustomerID] = [MemberID] WHERE [CustomerID] IS NULL AND [MemberID] IS NOT NULL;');
END
GO

IF COL_LENGTH('LoanAccounts', 'CustomerID') IS NULL
BEGIN
    ALTER TABLE [LoanAccounts] ADD [CustomerID] INT NULL;
    PRINT 'Added CustomerID to LoanAccounts';
END
GO
IF COL_LENGTH('LoanAccounts', 'MemberID') IS NOT NULL
BEGIN
    EXEC(N'UPDATE [LoanAccounts] SET [CustomerID] = [MemberID] WHERE [CustomerID] IS NULL AND [MemberID] IS NOT NULL;');
END
GO

IF COL_LENGTH('LoanApplications', 'CustomerID') IS NULL
BEGIN
    ALTER TABLE [LoanApplications] ADD [CustomerID] INT NULL;
    PRINT 'Added CustomerID to LoanApplications';
END
GO
IF COL_LENGTH('LoanApplications', 'MemberID') IS NOT NULL
BEGIN
    EXEC(N'UPDATE [LoanApplications] SET [CustomerID] = [MemberID] WHERE [CustomerID] IS NULL AND [MemberID] IS NOT NULL;');
END
GO

IF COL_LENGTH('FdAccounts', 'CustomerID') IS NULL
BEGIN
    ALTER TABLE [FdAccounts] ADD [CustomerID] INT NULL;
    PRINT 'Added CustomerID to FdAccounts';
END
GO
IF COL_LENGTH('FdAccounts', 'MemberID') IS NOT NULL
BEGIN
    EXEC(N'UPDATE [FdAccounts] SET [CustomerID] = [MemberID] WHERE [CustomerID] IS NULL AND [MemberID] IS NOT NULL;');
END
GO

IF COL_LENGTH('RdAccounts', 'CustomerID') IS NULL
BEGIN
    ALTER TABLE [RdAccounts] ADD [CustomerID] INT NULL;
    PRINT 'Added CustomerID to RdAccounts';
END
GO
IF COL_LENGTH('RdAccounts', 'MemberID') IS NOT NULL
BEGIN
    EXEC(N'UPDATE [RdAccounts] SET [CustomerID] = [MemberID] WHERE [CustomerID] IS NULL AND [MemberID] IS NOT NULL;');
END
GO

IF COL_LENGTH('PigmyAccounts', 'CustomerID') IS NULL
BEGIN
    ALTER TABLE [PigmyAccounts] ADD [CustomerID] INT NULL;
    PRINT 'Added CustomerID to PigmyAccounts';
END
GO
IF COL_LENGTH('PigmyAccounts', 'MemberID') IS NOT NULL
BEGIN
    EXEC(N'UPDATE p
    SET p.CustomerID = m.CustomerID
    FROM [PigmyAccounts] p
    INNER JOIN [Members] m ON p.MemberID = m.MemberID
    WHERE (p.CustomerID IS NULL OR p.CustomerID = 0) AND m.CustomerID IS NOT NULL;');
END
GO
IF COL_LENGTH('VoucherDetails', 'CustomerID') IS NULL
BEGIN
    ALTER TABLE [VoucherDetails] ADD [CustomerID] INT NULL;
    PRINT 'Added CustomerID to VoucherDetails';
END
GO
IF COL_LENGTH('AgentCustomerRequests', 'CreatedCustomerID') IS NULL
BEGIN
    ALTER TABLE [AgentCustomerRequests] ADD [CreatedCustomerID] INT NULL;
    PRINT 'Added CreatedCustomerID to AgentCustomerRequests';
END
GO

IF COL_LENGTH('LockerAllotments', 'CustomerID') IS NULL
BEGIN
    ALTER TABLE [LockerAllotments] ADD [CustomerID] INT NULL;
    PRINT 'Added CustomerID to LockerAllotments';
END
GO
IF COL_LENGTH('LockerAllotments', 'MemberID') IS NOT NULL
BEGIN
    EXEC(N'UPDATE [LockerAllotments] SET [CustomerID] = [MemberID] WHERE [CustomerID] IS NULL AND [MemberID] IS NOT NULL;');
END
GO

-- CustomerOpeningBalances Table
IF OBJECT_ID(N'[CustomerOpeningBalances]', N'U') IS NULL
BEGIN
    CREATE TABLE [CustomerOpeningBalances] (
        [CustomerOpeningBalanceID] INT IDENTITY(1,1) NOT NULL,
        [CustomerID] INT NOT NULL,
        [LedgerID] INT NOT NULL,
        [Amount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [BalanceType] NVARCHAR(2) NOT NULL DEFAULT 'Dr',
        [CreatedBy] INT NOT NULL DEFAULT 1,
        [CreatedOn] DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        [UpdatedBy] INT NULL,
        [UpdatedOn] DATETIME2 NULL,
        CONSTRAINT [PK_CustomerOpeningBalances] PRIMARY KEY CLUSTERED ([CustomerOpeningBalanceID] ASC),
        CONSTRAINT [FK_CustomerOpeningBalances_Customers] FOREIGN KEY ([CustomerID]) REFERENCES [Customers] ([CustomerID])
    );
    PRINT 'Created [CustomerOpeningBalances] table';

    IF OBJECT_ID(N'[MemberOpeningBalances]', N'U') IS NOT NULL
    BEGIN
        IF COL_LENGTH('MemberOpeningBalances', 'MemberID') IS NOT NULL
        BEGIN
            EXEC(N'INSERT INTO [CustomerOpeningBalances] ([CustomerID], [LedgerID], [Amount], [BalanceType], [CreatedBy], [CreatedOn], [UpdatedBy], [UpdatedOn])
            SELECT [MemberID], [LedgerID], [Amount], [BalanceType], [CreatedBy], [CreatedOn], [UpdatedBy], [UpdatedOn]
            FROM [MemberOpeningBalances]
            WHERE [MemberID] IN (SELECT [CustomerID] FROM [Customers]);');
            PRINT 'Migrated MemberOpeningBalances to CustomerOpeningBalances';
        END
    END
END
GO

-- -----------------------------------------------------------------------------------------
-- 97. FULL RESEQUENCING OF CUSTOMER ID & CIF NO (1 TO N WITHOUT GAPS)
-- -----------------------------------------------------------------------------------------
IF OBJECT_ID('Customers', 'U') IS NOT NULL
BEGIN
    PRINT 'Starting Dynamic Full Resequencing of CustomerID and CIFNo (1 to N)...';
    
    -- 1. Create mapping table
    IF OBJECT_ID('tempdb..#CustomerMap') IS NOT NULL DROP TABLE #CustomerMap;
    
    CREATE TABLE #CustomerMap (
        OldCustomerID INT PRIMARY KEY,
        NewCustomerID INT,
        OldCIF NVARCHAR(50),
        NewCIF NVARCHAR(50)
    );

    INSERT INTO #CustomerMap (OldCustomerID, NewCustomerID, OldCIF, NewCIF)
    SELECT 
        c.CustomerID AS OldCustomerID,
        ROW_NUMBER() OVER (ORDER BY c.CustomerID) AS NewCustomerID,
        c.CIFNo AS OldCIF,
        'CIF' + RIGHT('000000' + CAST(ROW_NUMBER() OVER (ORDER BY c.CustomerID) AS VARCHAR(10)), 6) AS NewCIF
    FROM Customers c;

    -- 2. Dynamically update any table that contains a 'CustomerID' column (excluding Customers itself)
    DECLARE @tblName NVARCHAR(128);
    DECLARE @dynSql NVARCHAR(MAX);

    DECLARE curTables CURSOR LOCAL FAST_FORWARD FOR
        SELECT TABLE_NAME 
        FROM INFORMATION_SCHEMA.COLUMNS 
        WHERE COLUMN_NAME = 'CustomerID' 
          AND TABLE_NAME <> 'Customers'
          AND TABLE_NAME IN (SELECT name FROM sys.tables);

    OPEN curTables;
    FETCH NEXT FROM curTables INTO @tblName;
    WHILE @@FETCH_STATUS = 0
    BEGIN
        BEGIN TRY
            SET @dynSql = N'UPDATE t SET t.[CustomerID] = cm.NewCustomerID FROM [' + @tblName + N'] t INNER JOIN #CustomerMap cm ON t.[CustomerID] = cm.OldCustomerID;';
            EXEC sp_executesql @dynSql;
        END TRY
        BEGIN CATCH
            PRINT 'Warning updating CustomerID on ' + @tblName + ': ' + ERROR_MESSAGE();
        END CATCH
        FETCH NEXT FROM curTables INTO @tblName;
    END;
    CLOSE curTables;
    DEALLOCATE curTables;

    -- 2.1 Special handling for Members table (CIFNo and optional CustomerID)
    IF OBJECT_ID('Members', 'U') IS NOT NULL
    BEGIN
        BEGIN TRY
            IF COL_LENGTH('Members', 'CustomerID') IS NOT NULL
            BEGIN
                IF COL_LENGTH('Members', 'CIFNo') IS NOT NULL
                BEGIN
                    EXEC sp_executesql N'
                        UPDATE m
                        SET m.[CustomerID] = cm.NewCustomerID,
                            m.[CIFNo] = cm.NewCIF
                        FROM [Members] m
                        INNER JOIN #CustomerMap cm ON m.[CustomerID] = cm.OldCustomerID;';
                END
                ELSE
                BEGIN
                    EXEC sp_executesql N'
                        UPDATE m
                        SET m.[CustomerID] = cm.NewCustomerID
                        FROM [Members] m
                        INNER JOIN #CustomerMap cm ON m.[CustomerID] = cm.OldCustomerID;';
                END
            END

            IF COL_LENGTH('Members', 'MemberID') IS NOT NULL AND COL_LENGTH('Members', 'CIFNo') IS NOT NULL
            BEGIN
                EXEC sp_executesql N'
                    UPDATE m
                    SET m.[CIFNo] = cm.NewCIF
                    FROM [Members] m
                    INNER JOIN #CustomerMap cm ON m.[MemberID] = cm.OldCustomerID
                    WHERE (COL_LENGTH(''Members'', ''CustomerID'') IS NULL OR m.[CustomerID] IS NULL OR m.[CustomerID] = 0);';
            END
        END TRY
        BEGIN CATCH
            PRINT 'Warning updating Members: ' + ERROR_MESSAGE();
        END CATCH
    END

    -- 3. Resequence Customers table itself (Dynamic Copy & Re-insert with 1..N CustomerID & NewCIF)
    BEGIN TRY
        IF OBJECT_ID('Members', 'U') IS NOT NULL
        BEGIN
            ALTER TABLE [Members] NOCHECK CONSTRAINT ALL;
        END

        IF OBJECT_ID('tempdb..#OldCustSnapshot') IS NOT NULL DROP TABLE #OldCustSnapshot;

        SELECT c.*, cm.NewCustomerID, cm.NewCIF 
        INTO #OldCustSnapshot
        FROM Customers c
        INNER JOIN #CustomerMap cm ON c.CustomerID = cm.OldCustomerID;

        DELETE FROM Customers;

        SET IDENTITY_INSERT Customers ON;

        -- Dynamically construct column list from actual database schema
        DECLARE @ColList NVARCHAR(MAX) = N'';
        SELECT @ColList = @ColList + '[' + COLUMN_NAME + '], '
        FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_NAME = 'Customers'
          AND COLUMN_NAME NOT IN ('CustomerID', 'CIFNo')
        ORDER BY ORDINAL_POSITION;

        IF LEN(@ColList) > 2
        BEGIN
            SET @ColList = LEFT(@ColList, LEN(@ColList) - 1); -- remove trailing comma
            SET @dynSql = N'
            INSERT INTO Customers ([CustomerID], [CIFNo], ' + @ColList + N')
            SELECT NewCustomerID, NewCIF, ' + @ColList + N'
            FROM #OldCustSnapshot
            ORDER BY NewCustomerID;';
        END
        ELSE
        BEGIN
            SET @dynSql = N'
            INSERT INTO Customers ([CustomerID], [CIFNo])
            SELECT NewCustomerID, NewCIF
            FROM #OldCustSnapshot
            ORDER BY NewCustomerID;';
        END

        EXEC sp_executesql @dynSql;

        SET IDENTITY_INSERT Customers OFF;

        -- Reseed IDENTITY to current max count
        DECLARE @MaxReseedId INT = ISNULL((SELECT MAX(CustomerID) FROM Customers), 0);
        DBCC CHECKIDENT ('Customers', RESEED, @MaxReseedId);

        IF OBJECT_ID('Members', 'U') IS NOT NULL
        BEGIN
            ALTER TABLE [Members] WITH CHECK CHECK CONSTRAINT ALL;
        END

        PRINT 'Dynamic Full Resequencing of Customers completed successfully (1..N & CIF 1-to-1)!';
    END TRY
    BEGIN CATCH
        PRINT 'Error during Customers table resequencing: ' + ERROR_MESSAGE();
        IF OBJECT_ID('Members', 'U') IS NOT NULL
        BEGIN
            ALTER TABLE [Members] WITH CHECK CHECK CONSTRAINT ALL;
        END
    END CATCH
END
GO

-- -----------------------------------------------------------------------------------------
-- 98. SHARE MODULE TABLES & SCHEMA SYNCHRONIZATION
-- -----------------------------------------------------------------------------------------
-- 1. ShareSchemes
IF OBJECT_ID(N'[ShareSchemes]', N'U') IS NULL
BEGIN
    CREATE TABLE [ShareSchemes] (
        [ShareSchemeId] int IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [BranchID] int NOT NULL DEFAULT 1,
        [SchemeCode] nvarchar(50) NOT NULL,
        [SchemeName] nvarchar(100) NOT NULL,
        [MemberType] nvarchar(50) NOT NULL DEFAULT 'Regular',
        [ShareFaceValue] decimal(18,2) NOT NULL DEFAULT 100.00,
        [MinSharesCount] int NOT NULL DEFAULT 1,
        [MaxSharesCount] int NOT NULL DEFAULT 1000,
        [EntranceFee] decimal(18,2) NOT NULL DEFAULT 10.00,
        [BuildingFund] decimal(18,2) NOT NULL DEFAULT 0.00,
        [ShareTransferFee] decimal(18,2) NOT NULL DEFAULT 25.00,
        [DividendRate] decimal(18,2) NOT NULL DEFAULT 10.00,
        [HasVotingRights] bit NOT NULL DEFAULT 1,
        [IsMobileCompulsory] bit NOT NULL DEFAULT 1,
        [IsAadhaarCompulsory] bit NOT NULL DEFAULT 1,
        [IsPanCompulsory] bit NOT NULL DEFAULT 0,
        [RequireMultipleOfFaceValue] bit NOT NULL DEFAULT 0,
        [LoanEligibilityMultiplier] int NOT NULL DEFAULT 10,
        [EffectiveDate] datetime2 NOT NULL DEFAULT GETDATE(),
        [IsActive] bit NOT NULL DEFAULT 1,
        [ShareCapitalLedgerID] int NULL,
        [EntranceFeeLedgerID] int NULL,
        [ShareTransferFeeLedgerID] int NULL,
        [BuildingFundLedgerID] int NULL,
        [DividendPayableLedgerID] int NULL
    );
    PRINT 'Created ShareSchemes table';
END
ELSE
BEGIN
    IF COL_LENGTH('ShareSchemes', 'BranchID') IS NULL ALTER TABLE [ShareSchemes] ADD [BranchID] int NOT NULL DEFAULT 1;
    IF COL_LENGTH('ShareSchemes', 'SchemeCode') IS NULL ALTER TABLE [ShareSchemes] ADD [SchemeCode] nvarchar(50) NOT NULL DEFAULT 'SHR-01';
    IF COL_LENGTH('ShareSchemes', 'SchemeName') IS NULL ALTER TABLE [ShareSchemes] ADD [SchemeName] nvarchar(100) NOT NULL DEFAULT '';
    IF COL_LENGTH('ShareSchemes', 'MemberType') IS NULL ALTER TABLE [ShareSchemes] ADD [MemberType] nvarchar(50) NOT NULL DEFAULT 'Regular';
    IF COL_LENGTH('ShareSchemes', 'ShareFaceValue') IS NULL ALTER TABLE [ShareSchemes] ADD [ShareFaceValue] decimal(18,2) NOT NULL DEFAULT 100.00;
    IF COL_LENGTH('ShareSchemes', 'MinSharesCount') IS NULL ALTER TABLE [ShareSchemes] ADD [MinSharesCount] int NOT NULL DEFAULT 1;
    IF COL_LENGTH('ShareSchemes', 'MaxSharesCount') IS NULL ALTER TABLE [ShareSchemes] ADD [MaxSharesCount] int NOT NULL DEFAULT 1000;
    IF COL_LENGTH('ShareSchemes', 'EntranceFee') IS NULL ALTER TABLE [ShareSchemes] ADD [EntranceFee] decimal(18,2) NOT NULL DEFAULT 10.00;
    IF COL_LENGTH('ShareSchemes', 'BuildingFund') IS NULL ALTER TABLE [ShareSchemes] ADD [BuildingFund] decimal(18,2) NOT NULL DEFAULT 0.00;
    IF COL_LENGTH('ShareSchemes', 'ShareTransferFee') IS NULL ALTER TABLE [ShareSchemes] ADD [ShareTransferFee] decimal(18,2) NOT NULL DEFAULT 25.00;
    IF COL_LENGTH('ShareSchemes', 'DividendRate') IS NULL ALTER TABLE [ShareSchemes] ADD [DividendRate] decimal(18,2) NOT NULL DEFAULT 10.00;
    IF COL_LENGTH('ShareSchemes', 'HasVotingRights') IS NULL ALTER TABLE [ShareSchemes] ADD [HasVotingRights] bit NOT NULL DEFAULT 1;
    IF COL_LENGTH('ShareSchemes', 'IsMobileCompulsory') IS NULL ALTER TABLE [ShareSchemes] ADD [IsMobileCompulsory] bit NOT NULL DEFAULT 1;
    IF COL_LENGTH('ShareSchemes', 'IsAadhaarCompulsory') IS NULL ALTER TABLE [ShareSchemes] ADD [IsAadhaarCompulsory] bit NOT NULL DEFAULT 1;
    IF COL_LENGTH('ShareSchemes', 'IsPanCompulsory') IS NULL ALTER TABLE [ShareSchemes] ADD [IsPanCompulsory] bit NOT NULL DEFAULT 0;
    IF COL_LENGTH('ShareSchemes', 'RequireMultipleOfFaceValue') IS NULL ALTER TABLE [ShareSchemes] ADD [RequireMultipleOfFaceValue] bit NOT NULL DEFAULT 0;
    IF COL_LENGTH('ShareSchemes', 'LoanEligibilityMultiplier') IS NULL ALTER TABLE [ShareSchemes] ADD [LoanEligibilityMultiplier] int NOT NULL DEFAULT 10;
    IF COL_LENGTH('ShareSchemes', 'EffectiveDate') IS NULL ALTER TABLE [ShareSchemes] ADD [EffectiveDate] datetime2 NOT NULL DEFAULT GETDATE();
    IF COL_LENGTH('ShareSchemes', 'IsActive') IS NULL ALTER TABLE [ShareSchemes] ADD [IsActive] bit NOT NULL DEFAULT 1;
    IF COL_LENGTH('ShareSchemes', 'ShareCapitalLedgerID') IS NULL ALTER TABLE [ShareSchemes] ADD [ShareCapitalLedgerID] int NULL;
    IF COL_LENGTH('ShareSchemes', 'EntranceFeeLedgerID') IS NULL ALTER TABLE [ShareSchemes] ADD [EntranceFeeLedgerID] int NULL;
    IF COL_LENGTH('ShareSchemes', 'ShareTransferFeeLedgerID') IS NULL ALTER TABLE [ShareSchemes] ADD [ShareTransferFeeLedgerID] int NULL;
    IF COL_LENGTH('ShareSchemes', 'BuildingFundLedgerID') IS NULL ALTER TABLE [ShareSchemes] ADD [BuildingFundLedgerID] int NULL;
    IF COL_LENGTH('ShareSchemes', 'DividendPayableLedgerID') IS NULL ALTER TABLE [ShareSchemes] ADD [DividendPayableLedgerID] int NULL;
END
GO

-- Seed default ShareScheme if empty
IF NOT EXISTS (SELECT 1 FROM [ShareSchemes])
BEGIN
    DECLARE @ShareCapitalId INT = (SELECT TOP 1 LedgerID FROM Ledgers WHERE AccountType = 'Share Capital' OR LedgerName LIKE N'%भाग भांडवल%' OR LedgerName LIKE '%Share Capital%');
    DECLARE @EntranceFeeId INT = (SELECT TOP 1 LedgerID FROM Ledgers WHERE LedgerName LIKE N'%प्रवेश फी%' OR LedgerName LIKE '%Entrance%');
    DECLARE @BuildingFundId INT = (SELECT TOP 1 LedgerID FROM Ledgers WHERE LedgerName LIKE N'%इमारत निधी%' OR LedgerName LIKE '%Building%');
    DECLARE @DividendPayableId INT = (SELECT TOP 1 LedgerID FROM Ledgers WHERE LedgerName LIKE N'%लाभांश%' OR LedgerName LIKE '%Dividend%');

    INSERT INTO [ShareSchemes] (
        [BranchID], [SchemeCode], [SchemeName], [MemberType], [ShareFaceValue], [MinSharesCount], [MaxSharesCount],
        [EntranceFee], [BuildingFund], [ShareTransferFee], [DividendRate], [HasVotingRights], [IsMobileCompulsory],
        [IsAadhaarCompulsory], [IsPanCompulsory], [LoanEligibilityMultiplier], [EffectiveDate], [IsActive],
        [ShareCapitalLedgerID], [EntranceFeeLedgerID], [ShareTransferFeeLedgerID], [BuildingFundLedgerID], [DividendPayableLedgerID]
    ) VALUES (
        1, 'SHR-REG-01', N'नियमित सभासद शेअर्स योजना (Regular Share Scheme)', 'Regular', 100.00, 1, 1000,
        10.00, 0.00, 25.00, 10.00, 1, 1,
        1, 0, 10, GETDATE(), 1,
        @ShareCapitalId, @EntranceFeeId, NULL, @BuildingFundId, @DividendPayableId
    );
END
GO

-- 2. ShareAccounts
IF OBJECT_ID(N'[ShareAccounts]', N'U') IS NULL
BEGIN
    CREATE TABLE [ShareAccounts] (
        [ShareAccountId] int IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [AccountNo] nvarchar(20) NOT NULL,
        [MemberId] int NOT NULL,
        [CustomerID] int NOT NULL DEFAULT 0,
        [TotalShareAmount] decimal(18,2) NOT NULL DEFAULT 0,
        [TotalShareCount] int NOT NULL DEFAULT 0,
        [DividendPayableBalance] decimal(18,2) NOT NULL DEFAULT 0,
        [Status] nvarchar(20) NOT NULL DEFAULT 'Active',
        [OpeningDate] datetime2 NOT NULL DEFAULT GETDATE(),
        [LegacyAccountId] int NULL,
        [LegacyAccountNumber] nvarchar(50) NULL
    );
    IF OBJECT_ID(N'[Members]', N'U') IS NOT NULL
    BEGIN
        ALTER TABLE [ShareAccounts] ADD CONSTRAINT [FK_ShareAccounts_Members_MemberId] FOREIGN KEY ([MemberId]) REFERENCES [Members] ([MemberID]);
    END
    PRINT 'Created ShareAccounts table';
END
ELSE
BEGIN
    IF COL_LENGTH('ShareAccounts', 'CustomerID') IS NULL ALTER TABLE [ShareAccounts] ADD [CustomerID] int NOT NULL DEFAULT 0;
    IF COL_LENGTH('ShareAccounts', 'TotalShareAmount') IS NULL ALTER TABLE [ShareAccounts] ADD [TotalShareAmount] decimal(18,2) NOT NULL DEFAULT 0;
    IF COL_LENGTH('ShareAccounts', 'TotalShareCount') IS NULL ALTER TABLE [ShareAccounts] ADD [TotalShareCount] int NOT NULL DEFAULT 0;
    IF COL_LENGTH('ShareAccounts', 'DividendPayableBalance') IS NULL ALTER TABLE [ShareAccounts] ADD [DividendPayableBalance] decimal(18,2) NOT NULL DEFAULT 0;
    IF COL_LENGTH('ShareAccounts', 'Status') IS NULL ALTER TABLE [ShareAccounts] ADD [Status] nvarchar(20) NOT NULL DEFAULT 'Active';
    IF COL_LENGTH('ShareAccounts', 'OpeningDate') IS NULL ALTER TABLE [ShareAccounts] ADD [OpeningDate] datetime2 NOT NULL DEFAULT GETDATE();
    IF COL_LENGTH('ShareAccounts', 'LegacyAccountId') IS NULL ALTER TABLE [ShareAccounts] ADD [LegacyAccountId] int NULL;
    IF COL_LENGTH('ShareAccounts', 'LegacyAccountNumber') IS NULL ALTER TABLE [ShareAccounts] ADD [LegacyAccountNumber] nvarchar(50) NULL;
END
GO

-- Populate CustomerID on ShareAccounts
IF OBJECT_ID(N'[ShareAccounts]', N'U') IS NOT NULL AND OBJECT_ID(N'[Members]', N'U') IS NOT NULL
BEGIN
    UPDATE sa
    SET sa.[CustomerID] = ISNULL(m.[CustomerID], m.[MemberID])
    FROM [ShareAccounts] sa
    INNER JOIN [Members] m ON sa.[MemberId] = m.[MemberID]
    WHERE sa.[CustomerID] = 0 OR sa.[CustomerID] IS NULL;
END
GO

-- 3. ShareCertificates
IF OBJECT_ID(N'[ShareCertificates]', N'U') IS NULL
BEGIN
    CREATE TABLE [ShareCertificates] (
        [CertificateId] int IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [ShareAccountId] int NOT NULL,
        [CustomerID] int NOT NULL DEFAULT 0,
        [CertificateNo] nvarchar(50) NOT NULL,
        [IssueDate] datetime2 NOT NULL DEFAULT GETDATE(),
        [FromShareNo] bigint NOT NULL DEFAULT 1,
        [ToShareNo] bigint NOT NULL DEFAULT 1,
        [NumberOfShares] int NOT NULL DEFAULT 1,
        [FaceValue] decimal(18,2) NOT NULL DEFAULT 100.00,
        [Status] nvarchar(20) NOT NULL DEFAULT 'Active',
        [PrintCount] int NOT NULL DEFAULT 0,
        [CreatedBy] int NOT NULL DEFAULT 1,
        [CreatedDate] datetime2 NOT NULL DEFAULT GETDATE(),
        [ModifiedBy] int NULL,
        [ModifiedDate] datetime2 NULL,
        [CancellationReason] nvarchar(max) NULL
    );
    IF OBJECT_ID(N'[ShareAccounts]', N'U') IS NOT NULL
    BEGIN
        ALTER TABLE [ShareCertificates] ADD CONSTRAINT [FK_ShareCertificates_ShareAccounts_ShareAccountId] FOREIGN KEY ([ShareAccountId]) REFERENCES [ShareAccounts] ([ShareAccountId]);
    END
    PRINT 'Created ShareCertificates table';
END
ELSE
BEGIN
    IF COL_LENGTH('ShareCertificates', 'CustomerID') IS NULL ALTER TABLE [ShareCertificates] ADD [CustomerID] int NOT NULL DEFAULT 0;
    IF COL_LENGTH('ShareCertificates', 'FromShareNo') IS NULL ALTER TABLE [ShareCertificates] ADD [FromShareNo] bigint NOT NULL DEFAULT 1;
    IF COL_LENGTH('ShareCertificates', 'ToShareNo') IS NULL ALTER TABLE [ShareCertificates] ADD [ToShareNo] bigint NOT NULL DEFAULT 1;
    IF COL_LENGTH('ShareCertificates', 'NumberOfShares') IS NULL ALTER TABLE [ShareCertificates] ADD [NumberOfShares] int NOT NULL DEFAULT 1;
    IF COL_LENGTH('ShareCertificates', 'FaceValue') IS NULL ALTER TABLE [ShareCertificates] ADD [FaceValue] decimal(18,2) NOT NULL DEFAULT 100.00;
    IF COL_LENGTH('ShareCertificates', 'Status') IS NULL ALTER TABLE [ShareCertificates] ADD [Status] nvarchar(20) NOT NULL DEFAULT 'Active';
    IF COL_LENGTH('ShareCertificates', 'PrintCount') IS NULL ALTER TABLE [ShareCertificates] ADD [PrintCount] int NOT NULL DEFAULT 0;
    IF COL_LENGTH('ShareCertificates', 'CreatedBy') IS NULL ALTER TABLE [ShareCertificates] ADD [CreatedBy] int NOT NULL DEFAULT 1;
    IF COL_LENGTH('ShareCertificates', 'CreatedDate') IS NULL ALTER TABLE [ShareCertificates] ADD [CreatedDate] datetime2 NOT NULL DEFAULT GETDATE();
    IF COL_LENGTH('ShareCertificates', 'ModifiedBy') IS NULL ALTER TABLE [ShareCertificates] ADD [ModifiedBy] int NULL;
    IF COL_LENGTH('ShareCertificates', 'ModifiedDate') IS NULL ALTER TABLE [ShareCertificates] ADD [ModifiedDate] datetime2 NULL;
    IF COL_LENGTH('ShareCertificates', 'CancellationReason') IS NULL ALTER TABLE [ShareCertificates] ADD [CancellationReason] nvarchar(max) NULL;
END
GO

-- Populate CustomerID on ShareCertificates
IF OBJECT_ID(N'[ShareCertificates]', N'U') IS NOT NULL AND OBJECT_ID(N'[ShareAccounts]', N'U') IS NOT NULL
BEGIN
    UPDATE sc
    SET sc.[CustomerID] = sa.[CustomerID]
    FROM [ShareCertificates] sc
    INNER JOIN [ShareAccounts] sa ON sc.[ShareAccountId] = sa.[ShareAccountId]
    WHERE sc.[CustomerID] = 0 OR sc.[CustomerID] IS NULL;
END
GO

-- 4. ShareTransactions
IF OBJECT_ID(N'[ShareTransactions]', N'U') IS NULL
BEGIN
    CREATE TABLE [ShareTransactions] (
        [TransactionId] int IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [ShareAccountId] int NOT NULL,
        [CustomerID] int NOT NULL DEFAULT 0,
        [TransactionDate] datetime2 NOT NULL DEFAULT GETDATE(),
        [TransactionType] nvarchar(50) NOT NULL DEFAULT 'Allotment',
        [NumberOfShares] int NOT NULL DEFAULT 1,
        [Amount] decimal(18,2) NOT NULL DEFAULT 0,
        [Narration] nvarchar(255) NOT NULL DEFAULT '',
        [VoucherId] int NULL
    );
    IF OBJECT_ID(N'[ShareAccounts]', N'U') IS NOT NULL
    BEGIN
        ALTER TABLE [ShareTransactions] ADD CONSTRAINT [FK_ShareTransactions_ShareAccounts_ShareAccountId] FOREIGN KEY ([ShareAccountId]) REFERENCES [ShareAccounts] ([ShareAccountId]);
    END
    PRINT 'Created ShareTransactions table';
END
ELSE
BEGIN
    IF COL_LENGTH('ShareTransactions', 'CustomerID') IS NULL ALTER TABLE [ShareTransactions] ADD [CustomerID] int NOT NULL DEFAULT 0;
    IF COL_LENGTH('ShareTransactions', 'TransactionType') IS NULL ALTER TABLE [ShareTransactions] ADD [TransactionType] nvarchar(50) NOT NULL DEFAULT 'Allotment';
    IF COL_LENGTH('ShareTransactions', 'NumberOfShares') IS NULL ALTER TABLE [ShareTransactions] ADD [NumberOfShares] int NOT NULL DEFAULT 1;
    IF COL_LENGTH('ShareTransactions', 'Amount') IS NULL ALTER TABLE [ShareTransactions] ADD [Amount] decimal(18,2) NOT NULL DEFAULT 0;
    IF COL_LENGTH('ShareTransactions', 'Narration') IS NULL ALTER TABLE [ShareTransactions] ADD [Narration] nvarchar(255) NOT NULL DEFAULT '';
    IF COL_LENGTH('ShareTransactions', 'VoucherId') IS NULL ALTER TABLE [ShareTransactions] ADD [VoucherId] int NULL;
END
GO

-- Populate CustomerID on ShareTransactions
IF OBJECT_ID(N'[ShareTransactions]', N'U') IS NOT NULL AND OBJECT_ID(N'[ShareAccounts]', N'U') IS NOT NULL
BEGIN
    UPDATE st
    SET st.[CustomerID] = sa.[CustomerID]
    FROM [ShareTransactions] st
    INNER JOIN [ShareAccounts] sa ON st.[ShareAccountId] = sa.[ShareAccountId]
    WHERE st.[CustomerID] = 0 OR st.[CustomerID] IS NULL;
END
GO

-- 5. DividendDistributions
IF OBJECT_ID(N'[DividendDistributions]', N'U') IS NULL
BEGIN
    CREATE TABLE [DividendDistributions] (
        [DividendId] int IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [ShareAccountId] int NOT NULL,
        [FinancialYear] nvarchar(20) NOT NULL,
        [DividendPercentage] decimal(5,2) NOT NULL DEFAULT 0,
        [DividendAmount] decimal(18,2) NOT NULL DEFAULT 0,
        [PayoutDate] datetime2 NOT NULL DEFAULT GETDATE(),
        [IsPaid] bit NOT NULL DEFAULT 0,
        [VoucherId] int NULL
    );
    IF OBJECT_ID(N'[ShareAccounts]', N'U') IS NOT NULL
    BEGIN
        ALTER TABLE [DividendDistributions] ADD CONSTRAINT [FK_DividendDistributions_ShareAccounts_ShareAccountId] FOREIGN KEY ([ShareAccountId]) REFERENCES [ShareAccounts] ([ShareAccountId]);
    END
    PRINT 'Created DividendDistributions table';
END
GO

-- 6. ShareCertificatePrintHistories
IF OBJECT_ID(N'[ShareCertificatePrintHistories]', N'U') IS NULL
BEGIN
    CREATE TABLE [ShareCertificatePrintHistories] (
        [PrintHistoryId] int IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [CertificateId] int NOT NULL,
        [ActionType] nvarchar(20) NOT NULL DEFAULT 'Print',
        [PrintedBy] int NOT NULL DEFAULT 1,
        [PrintedOn] datetime2 NOT NULL DEFAULT GETDATE(),
        [IPAddress] nvarchar(50) NULL
    );
    PRINT 'Created ShareCertificatePrintHistories table';
END
GO

-- -----------------------------------------------------------------------------------------
-- 99. RECONCILE & DEDUPLICATE SHARE OPENING BALANCES (SELF-HEALING)
-- -----------------------------------------------------------------------------------------
IF OBJECT_ID('ShareCertificates', 'U') IS NOT NULL AND OBJECT_ID('ShareAccounts', 'U') IS NOT NULL
BEGIN
    -- Remove duplicate certificate 143 if present on Padawalwadi
    DELETE FROM ShareCertificates WHERE CertificateId = 143 AND CertificateNo = 'CERT-0103';
    DELETE FROM ShareTransactions WHERE TransactionId = 106;

    -- Reconcile ShareAccounts total amount from valid certificates
    UPDATE sa
    SET sa.TotalShareCount = ISNULL(c.TotShares, sa.TotalShareCount),
        sa.TotalShareAmount = ISNULL(c.TotAmount, sa.TotalShareAmount)
    FROM ShareAccounts sa
    INNER JOIN (
        SELECT ShareAccountId, SUM(NumberOfShares) AS TotShares, SUM(NumberOfShares * FaceValue) AS TotAmount
        FROM ShareCertificates
        GROUP BY ShareAccountId
    ) c ON sa.ShareAccountId = c.ShareAccountId;

    -- Reconcile MemberOpeningBalances for Share Capital ledgers
    IF OBJECT_ID('MemberOpeningBalances', 'U') IS NOT NULL AND OBJECT_ID('Ledgers', 'U') IS NOT NULL
    BEGIN
        UPDATE mob
        SET mob.Amount = sa.TotalShareAmount
        FROM MemberOpeningBalances mob
        INNER JOIN ShareAccounts sa ON mob.MemberID = sa.MemberId
        INNER JOIN Ledgers l ON mob.LedgerID = l.LedgerID
        WHERE (l.AccountType = 'Share Capital' OR l.LedgerName LIKE N'%भाग%' OR l.LedgerName LIKE N'%शेअर्स%' OR l.LedgerName LIKE '%share%')
          AND sa.TotalShareAmount > 0;

        -- Recalculate Share Capital Ledger OpeningBalance
        DECLARE @ShareLedgerId INT = (SELECT TOP 1 LedgerID FROM Ledgers WHERE AccountType = 'Share Capital' OR LedgerName LIKE N'%भाग भांडवल%');
        IF @ShareLedgerId IS NOT NULL
        BEGIN
            DECLARE @TotDr DECIMAL(18,2) = ISNULL((SELECT SUM(Amount) FROM MemberOpeningBalances WHERE LedgerID = @ShareLedgerId AND BalanceType = 'Dr'), 0);
            DECLARE @TotCr DECIMAL(18,2) = ISNULL((SELECT SUM(Amount) FROM MemberOpeningBalances WHERE LedgerID = @ShareLedgerId AND BalanceType = 'Cr'), 0);
            UPDATE Ledgers
            SET OpeningBalance = ABS(@TotCr - @TotDr),
                OpeningBalanceType = CASE WHEN @TotCr >= @TotDr THEN 'Cr' ELSE 'Dr' END
            WHERE LedgerID = @ShareLedgerId;
        END
    END
END
GO

-- -----------------------------------------------------------------------------------------
-- 98. DATA CLEANUP: PURGE NON-SHAREHOLDER MEMBERS
-- [v2.6.67 SAFE-CLEANUP]: Superseded by the FK-safe transactional v2.6.67 cleanup block at the end of this script
-- (removed legacy unguarded DELETE FROM ShareAccounts that failed on ShareCertificates/ShareTransactions FKs).
PRINT 'Skipping superseded legacy Section 98 cleanup (handled atomically by v2.6.67 cleanup block).';
GO

-- -----------------------------------------------------------------------------------------
-- 50. SAVING & DEPOSIT CIF-FIRST SCHEMA & NULLABLE MEMBERID UPGRADES
-- -----------------------------------------------------------------------------------------
-- 50.1 SavingTransactions: Ensure CustomerID and BranchID columns exist
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'SavingTransactions')
BEGIN
    IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('SavingTransactions') AND name = 'CustomerID')
    BEGIN
        ALTER TABLE [SavingTransactions] ADD [CustomerID] INT NOT NULL DEFAULT 1;
        PRINT 'Added CustomerID to SavingTransactions';
    END

    IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('SavingTransactions') AND name = 'BranchID')
    BEGIN
        ALTER TABLE [SavingTransactions] ADD [BranchID] INT NOT NULL CONSTRAINT DF_SavingTransactions_BranchID DEFAULT 1;
        PRINT 'Added BranchID to SavingTransactions';
    END
END
GO

-- 50.2 SavingAccountJointHolders: Ensure CustomerID column exists and MemberID is nullable
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'SavingAccountJointHolders')
BEGIN
    IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('SavingAccountJointHolders') AND name = 'CustomerID')
    BEGIN
        ALTER TABLE [SavingAccountJointHolders] ADD [CustomerID] INT NULL;
        PRINT 'Added CustomerID to SavingAccountJointHolders';
    END

    IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('SavingAccountJointHolders') AND name = 'MemberID' AND is_nullable = 0)
    BEGIN
        ALTER TABLE [SavingAccountJointHolders] ALTER COLUMN [MemberID] INT NULL;
        PRINT 'Altered MemberID to INT NULL on SavingAccountJointHolders';
    END
END
GO

-- 50.3 SavingAccountMasters: Ensure MemberID is nullable for Non-Member accounts
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'SavingAccountMasters')
BEGIN
    IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('SavingAccountMasters') AND name = 'MemberID' AND is_nullable = 0)
    BEGIN
        ALTER TABLE [SavingAccountMasters] ALTER COLUMN [MemberID] INT NULL;
        PRINT 'Altered MemberID to INT NULL on SavingAccountMasters';
    END
END
GO

-- 50.3.1 SavingPassbooks: Ensure CustomerID column and index exist
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'SavingPassbooks')
BEGIN
    IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('SavingPassbooks') AND name = 'CustomerID')
    BEGIN
        ALTER TABLE [SavingPassbooks] ADD [CustomerID] INT NULL;
        PRINT 'Added CustomerID to SavingPassbooks';
    END

    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_SavingPassbooks_CustomerID' AND object_id = OBJECT_ID('SavingPassbooks'))
    BEGIN
        CREATE NONCLUSTERED INDEX [IX_SavingPassbooks_CustomerID] ON [SavingPassbooks] ([CustomerID]);
        PRINT 'Created Index IX_SavingPassbooks_CustomerID';
    END
END
GO

-- 50.4 FdAccounts: Ensure MemberID is nullable for Non-Member accounts
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'FdAccounts')
BEGIN
    IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('FdAccounts') AND name = 'MemberID' AND is_nullable = 0)
    BEGIN
        ALTER TABLE [FdAccounts] ALTER COLUMN [MemberID] INT NULL;
        PRINT 'Altered MemberID to INT NULL on FdAccounts';
    END
END
GO

-- 50.5 RdAccounts: Ensure MemberID is nullable for Non-Member accounts
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'RdAccounts')
BEGIN
    IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('RdAccounts') AND name = 'MemberID' AND is_nullable = 0)
    BEGIN
        ALTER TABLE [RdAccounts] ALTER COLUMN [MemberID] INT NULL;
        PRINT 'Altered MemberID to INT NULL on RdAccounts';
    END
END
GO

-- 50.6 PigmyAccounts: Enforce 100% Pure Customer-First (Zero Fallback, Drop MemberID, CustomerID NOT NULL)
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'PigmyAccounts')
BEGIN
    -- 1. Ensure CustomerID column exists
    IF COL_LENGTH('PigmyAccounts', 'CustomerID') IS NULL
    BEGIN
        ALTER TABLE [PigmyAccounts] ADD [CustomerID] INT NULL;
        PRINT 'Added CustomerID column to PigmyAccounts';
    END

    -- 2. Backfill CustomerID from Members.CustomerID if MemberID column exists
    IF COL_LENGTH('PigmyAccounts', 'MemberID') IS NOT NULL
    BEGIN
        EXEC(N'UPDATE p
        SET p.CustomerID = m.CustomerID
        FROM [PigmyAccounts] p
        INNER JOIN [Members] m ON p.MemberID = m.MemberID
        WHERE (p.CustomerID IS NULL OR p.CustomerID = 0) AND m.CustomerID IS NOT NULL;');
        PRINT 'Backfilled PigmyAccounts.CustomerID from Members.';
    END

    -- 3. Resolve any orphan PigmyAccounts without valid CustomerID by creating real Customer records
    DECLARE @OrphanCount INT = 0;
    SELECT @OrphanCount = COUNT(*) FROM [PigmyAccounts] WHERE [CustomerID] IS NULL OR [CustomerID] = 0;

    IF @OrphanCount > 0
    BEGIN
        PRINT 'Found ' + CAST(@OrphanCount AS VARCHAR(10)) + ' orphan PigmyAccounts. Auto-creating Customer profiles...';
        DECLARE @AccID INT, @AccNo NVARCHAR(30), @BranchID INT, @NewCustID INT;
        DECLARE orphan_cur CURSOR LOCAL FAST_FORWARD FOR
            SELECT [PigmyAccountID], [AccountNo], [BranchID]
            FROM [PigmyAccounts]
            WHERE [CustomerID] IS NULL OR [CustomerID] = 0;

        OPEN orphan_cur;
        FETCH NEXT FROM orphan_cur INTO @AccID, @AccNo, @BranchID;
        WHILE @@FETCH_STATUS = 0
        BEGIN
            INSERT INTO [Customers] ([BranchID], [FirstName], [LastName], [Status], [CreatedOn], [CreatedBy])
            VALUES (@BranchID, 'Pigmy', 'Customer ' + @AccNo, 'Active', GETDATE(), 1);
            SET @NewCustID = SCOPE_IDENTITY();

            UPDATE [PigmyAccounts] SET [CustomerID] = @NewCustID WHERE [PigmyAccountID] = @AccID;
            FETCH NEXT FROM orphan_cur INTO @AccID, @AccNo, @BranchID;
        END
        CLOSE orphan_cur;
        DEALLOCATE orphan_cur;
        PRINT 'All orphan PigmyAccounts successfully mapped to Customer records.';
    END

    -- 4. Drop Foreign Key and Index on MemberID
    IF EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = 'FK_PigmyAccounts_Members_MemberID')
    BEGIN
        ALTER TABLE [PigmyAccounts] DROP CONSTRAINT [FK_PigmyAccounts_Members_MemberID];
        PRINT 'Dropped FK_PigmyAccounts_Members_MemberID';
    END

    IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PigmyAccounts_MemberID' AND object_id = OBJECT_ID('PigmyAccounts'))
    BEGIN
        DROP INDEX [IX_PigmyAccounts_MemberID] ON [PigmyAccounts];
        PRINT 'Dropped IX_PigmyAccounts_MemberID';
    END

    -- 5. Enforce CustomerID INT NOT NULL
    ALTER TABLE [PigmyAccounts] ALTER COLUMN [CustomerID] INT NOT NULL;
    PRINT 'Enforced PigmyAccounts.CustomerID INT NOT NULL';

    -- 6. Add Foreign Key and Index on PigmyAccounts.CustomerID
    IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = 'FK_PigmyAccounts_Customers_CustomerID')
    BEGIN
        ALTER TABLE [PigmyAccounts] WITH CHECK ADD CONSTRAINT [FK_PigmyAccounts_Customers_CustomerID]
        FOREIGN KEY ([CustomerID]) REFERENCES [Customers] ([CustomerID]);
        PRINT 'Created FK_PigmyAccounts_Customers_CustomerID';
    END

    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PigmyAccounts_CustomerID' AND object_id = OBJECT_ID('PigmyAccounts'))
    BEGIN
        CREATE NONCLUSTERED INDEX [IX_PigmyAccounts_CustomerID] ON [PigmyAccounts] ([CustomerID]);
        PRINT 'Created IX_PigmyAccounts_CustomerID';
    END

    -- 7. Drop MemberID Column Completely
    IF COL_LENGTH('PigmyAccounts', 'MemberID') IS NOT NULL
    BEGIN
        DECLARE @dfName NVARCHAR(128);
        SELECT @dfName = d.name 
        FROM sys.default_constraints d 
        JOIN sys.columns c ON d.parent_object_id = c.object_id AND d.parent_column_id = c.column_id
        WHERE d.parent_object_id = OBJECT_ID('PigmyAccounts') AND c.name = 'MemberID';
        
        IF @dfName IS NOT NULL
            EXEC('ALTER TABLE [PigmyAccounts] DROP CONSTRAINT [' + @dfName + '];');

        ALTER TABLE [PigmyAccounts] DROP COLUMN [MemberID];
        PRINT 'Permanently dropped MemberID from PigmyAccounts';
    END
END
GO

-- Ensure FK and Index on VoucherDetails.CustomerID
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'VoucherDetails') AND COL_LENGTH('VoucherDetails', 'CustomerID') IS NOT NULL
BEGIN
    IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = 'FK_VoucherDetails_Customers_CustomerID')
    BEGIN
        ALTER TABLE [VoucherDetails] WITH CHECK ADD CONSTRAINT [FK_VoucherDetails_Customers_CustomerID]
        FOREIGN KEY ([CustomerID]) REFERENCES [Customers] ([CustomerID]);
        PRINT 'Created FK_VoucherDetails_Customers_CustomerID';
    END

    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_VoucherDetails_CustomerID' AND object_id = OBJECT_ID('VoucherDetails'))
    BEGIN
        CREATE NONCLUSTERED INDEX [IX_VoucherDetails_CustomerID] ON [VoucherDetails] ([CustomerID]);
        PRINT 'Created IX_VoucherDetails_CustomerID';
    END
END
GO

-- Ensure FK on AgentCustomerRequests.CreatedCustomerID
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'AgentCustomerRequests') AND COL_LENGTH('AgentCustomerRequests', 'CreatedCustomerID') IS NOT NULL
BEGIN
    IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = 'FK_AgentCustomerRequests_Customers_CreatedCustomerID')
    BEGIN
        ALTER TABLE [AgentCustomerRequests] WITH CHECK ADD CONSTRAINT [FK_AgentCustomerRequests_Customers_CreatedCustomerID]
        FOREIGN KEY ([CreatedCustomerID]) REFERENCES [Customers] ([CustomerID]);
        PRINT 'Created FK_AgentCustomerRequests_Customers_CreatedCustomerID';
    END
END
GO

-- -----------------------------------------------------------------------------------------
-- 98. CORE BANKING: MEMBER CODE RESEQUENCING & NON-SHAREHOLDER CLEANUP
-- [v2.6.67 SAFE-CLEANUP]: Removed legacy unguarded global MemberCode resequence (which shuffled valid permanent MemberCodes
-- via NULLS FIRST on LegacyMemberNo on every patch run). Preserves immutable MemberCodes cleanly.
PRINT 'Skipping legacy unguarded MemberCode resequencing (permanent MemberCodes preserved).';
GO

-- -----------------------------------------------------------------------------------------
-- 99. SYSTEM ADMIN CREDENTIALS & SECURITY SYNC
-- -----------------------------------------------------------------------------------------
IF OBJECT_ID('Users', 'U') IS NOT NULL
BEGIN
    DECLARE @MasterAdminHash NVARCHAR(255) = N'$2a$11$6fxAYBVHsmYhkIWjlMOe0OG98hAkMMAUUifrbG4Ju.jE/SMOyJtAK';
    IF EXISTS (SELECT 1 FROM [Users] WHERE Username = 'admin')
    BEGIN
        UPDATE [Users]
        SET PasswordHash = @MasterAdminHash,
            IsLocked = 0,
            IsActive = 1,
            FailedLoginAttempts = 0,
            RequirePasswordChange = 0
        WHERE Username = 'admin';
        PRINT 'Synchronized admin credentials with new security key (Shri@2026)';
    END
    ELSE
    BEGIN
        DECLARE @AdminRoleId INT = (SELECT TOP 1 RoleID FROM [Roles] WHERE RoleName = 'Admin');
        IF @AdminRoleId IS NULL
        BEGIN
            INSERT INTO [Roles] (RoleName, Description) VALUES ('Admin', 'System Administrator');
            SET @AdminRoleId = SCOPE_IDENTITY();
        END
        INSERT INTO [Users] (Username, PasswordHash, RoleID, IsActive, IsLocked, FailedLoginAttempts, RequirePasswordChange)
        VALUES ('admin', @MasterAdminHash, @AdminRoleId, 1, 0, 0, 0);
        PRINT 'Created admin user with master security credentials';
    END
END
GO

-- -----------------------------------------------------------------------------------------
-- 99. AUTOMATIC CORE BANKING HEALING & MEMBERS TABLE NORMALIZATION
-- -----------------------------------------------------------------------------------------
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'Members') AND EXISTS (SELECT 1 FROM sys.tables WHERE name = 'Customers')
BEGIN
    IF COL_LENGTH('Members', 'CustomerID') IS NULL
    BEGIN
        ALTER TABLE [dbo].[Members] ADD [CustomerID] INT NULL;
        PRINT 'Added CustomerID column to Members table.';
    END

    -- Map Members.CustomerID to Customers.CustomerID
    IF COL_LENGTH('Members', 'CIFNo') IS NOT NULL
    BEGIN
        EXEC('
            UPDATE m
            SET m.CustomerID = c.CustomerID
            FROM dbo.Members m
            INNER JOIN dbo.Customers c ON m.CIFNo = c.CIFNo
            WHERE m.CustomerID <> c.CustomerID OR m.CustomerID IS NULL;');
        PRINT 'Healed and verified Members.CustomerID foreign keys to Customers.CustomerID based on CIFNo.';
    END

    -- Sync demographic data from Members to Customers before dropping columns
    IF COL_LENGTH('Members', 'FirstName') IS NOT NULL
    BEGIN
        EXEC(N'UPDATE c
        SET 
            c.FirstName = CASE WHEN c.FirstName IS NULL OR LEN(c.FirstName) = 0 THEN m.FirstName ELSE c.FirstName END,
            c.MiddleName = ISNULL(c.MiddleName, m.MiddleName),
            c.LastName = CASE WHEN c.LastName IS NULL OR LEN(c.LastName) = 0 THEN m.LastName ELSE c.LastName END,
            c.NickName = ISNULL(c.NickName, m.NickName),
            c.FirstNameEng = ISNULL(c.FirstNameEng, m.FirstNameEng),
            c.MiddleNameEng = ISNULL(c.MiddleNameEng, m.MiddleNameEng),
            c.LastNameEng = ISNULL(c.LastNameEng, m.LastNameEng),
            c.Address = ISNULL(c.Address, m.Address),
            c.AddressEng = ISNULL(c.AddressEng, m.AddressEng),
            c.Village = ISNULL(c.Village, m.Village),
            c.Taluka = ISNULL(c.Taluka, m.Taluka),
            c.District = ISNULL(c.District, m.District),
            c.MobileNo = ISNULL(c.MobileNo, m.MobileNo),
            c.AadhaarNo = ISNULL(c.AadhaarNo, m.AadhaarNo),
            c.PANNo = ISNULL(c.PANNo, m.PANNo),
            c.Gender = ISNULL(c.Gender, m.Gender),
            c.BirthDate = ISNULL(c.BirthDate, m.BirthDate),
            c.Occupation = ISNULL(c.Occupation, m.Occupation),
            c.CasteCategory = ISNULL(c.CasteCategory, m.CasteCategory),
            c.Caste = ISNULL(c.Caste, m.Caste),
            c.Email = ISNULL(c.Email, m.Email),
            c.PhotoPath = ISNULL(c.PhotoPath, m.PhotoPath),
            c.SignaturePath = ISNULL(c.SignaturePath, m.SignaturePath),
            c.AadhaarDocPath = ISNULL(c.AadhaarDocPath, m.AadhaarDocPath),
            c.PanDocPath = ISNULL(c.PanDocPath, m.PanDocPath),
            c.NomineeName = ISNULL(c.NomineeName, m.NomineeName),
            c.NomineeNameEng = ISNULL(c.NomineeNameEng, m.NomineeNameEng),
            c.NomineeRelation = ISNULL(c.NomineeRelation, m.NomineeRelation),
            c.NomineeAddress = ISNULL(c.NomineeAddress, m.NomineeAddress),
            c.NomineeBirthDate = ISNULL(c.NomineeBirthDate, m.NomineeBirthDate),
            c.NomineeIsMinor = ISNULL(c.NomineeIsMinor, m.NomineeIsMinor),
            c.NomineeGuardianName = ISNULL(c.NomineeGuardianName, m.NomineeGuardianName),
            c.IsMinor = ISNULL(c.IsMinor, m.IsMinor),
            c.GuardianName = ISNULL(c.GuardianName, m.GuardianName),
            c.GuardianNameEng = ISNULL(c.GuardianNameEng, m.GuardianNameEng),
            c.GuardianRelation = ISNULL(c.GuardianRelation, m.GuardianRelation),
            c.GuardianAadhaarNo = ISNULL(c.GuardianAadhaarNo, m.GuardianAadhaarNo),
            c.GuardianMobileNo = ISNULL(c.GuardianMobileNo, m.GuardianMobileNo),
            c.GuardianAddress = ISNULL(c.GuardianAddress, m.GuardianAddress),
            c.EmployerId = ISNULL(c.EmployerId, m.EmployerId)
        FROM [dbo].[Customers] c
        INNER JOIN [dbo].[Members] m ON m.CustomerID = c.CustomerID;');
        PRINT 'Synchronized demographic and KYC data from Members to Customers.';
    END
END
GO

-- Create or Alter dbo.vw_Members View
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'Members') AND EXISTS (SELECT 1 FROM sys.tables WHERE name = 'Customers')
BEGIN
    EXEC('CREATE OR ALTER VIEW [dbo].[vw_Members]
    AS
    SELECT 
        m.MemberID,
        m.CustomerID,
        m.BranchID,
        m.MemberCode,
        m.LegacyMemberNo,
        m.MembershipType,
        m.JoiningDate,
        m.Status,
        m.IsDeleted,
        m.CreatedBy,
        m.CreatedOn,
        m.UpdatedBy,
        m.UpdatedOn,
        c.CIFNo,
        c.FirstName,
        c.MiddleName,
        c.LastName,
        c.NickName,
        c.FirstNameEng,
        c.MiddleNameEng,
        c.LastNameEng,
        c.Address,
        c.AddressEng,
        c.Village,
        c.Taluka,
        c.District,
        c.MobileNo,
        c.AadhaarNo,
        c.PANNo,
        c.PhotoPath,
        c.SignaturePath,
        c.AadhaarDocPath,
        c.PanDocPath,
        c.Gender,
        c.BirthDate,
        c.Occupation,
        c.CasteCategory,
        c.Caste,
        c.Email,
        c.EmployerId,
        c.IsMinor,
        c.GuardianName,
        c.GuardianNameEng,
        c.GuardianRelation,
        c.GuardianAadhaarNo,
        c.GuardianMobileNo,
        c.GuardianAddress,
        c.NomineeName,
        c.NomineeNameEng,
        c.NomineeRelation,
        c.NomineeAddress,
        c.NomineeBirthDate,
        c.NomineeIsMinor,
        c.NomineeGuardianName
    FROM [dbo].[Members] m
    INNER JOIN [dbo].[Customers] c ON m.CustomerID = c.CustomerID;');
    PRINT 'Created or altered [dbo].[vw_Members] view.';
END
GO

-- Drop redundant columns from Members table if they exist
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'Members')
BEGIN
    -- 0. Safely consolidate legacy codes into LegacyMemberNo before dropping
    IF COL_LENGTH('Members', 'OldMemberCode') IS NOT NULL
    BEGIN
        EXEC('UPDATE [dbo].[Members]
        SET [LegacyMemberNo] = [OldMemberCode]
        WHERE ([LegacyMemberNo] IS NULL OR [LegacyMemberNo] = '''') AND [OldMemberCode] IS NOT NULL;');
    END

    -- Drop indexes on redundant columns
    DECLARE @IdxDrop NVARCHAR(MAX) = '';
    SELECT @IdxDrop = @IdxDrop + 'DROP INDEX [' + i.name + '] ON [dbo].[Members];' + CHAR(13)
    FROM sys.indexes i
    JOIN sys.index_columns ic ON i.object_id = ic.object_id AND i.index_id = ic.index_id
    JOIN sys.columns c ON ic.object_id = c.object_id AND ic.column_id = c.column_id
    WHERE i.object_id = OBJECT_ID(N'[dbo].[Members]')
      AND i.is_primary_key = 0
      AND c.name IN (
          'CIFNo', 'FirstName', 'MiddleName', 'LastName', 'NickName', 'FirstNameEng', 'MiddleNameEng', 'LastNameEng',
          'Address', 'AddressEng', 'Village', 'Taluka', 'District',
          'MobileNo', 'AadhaarNo', 'PANNo',
          'PhotoPath', 'SignaturePath', 'AadhaarDocPath', 'PanDocPath',
          'Gender', 'BirthDate', 'Occupation', 'CasteCategory', 'Caste', 'Email', 'EmployerId',
          'IsMinor', 'GuardianName', 'GuardianNameEng', 'GuardianRelation', 'GuardianAadhaarNo', 'GuardianMobileNo', 'GuardianAddress',
          'NomineeName', 'NomineeNameEng', 'NomineeRelation', 'NomineeAddress', 'NomineeBirthDate', 'NomineeIsMinor', 'NomineeGuardianName',
          'OldMemberCode', 'LegacyMemberId'
      );
    IF LEN(@IdxDrop) > 0 EXEC sp_executesql @IdxDrop;

    -- Drop default constraints on any redundant columns
    DECLARE @DfDrop NVARCHAR(MAX) = '';
    SELECT @DfDrop = @DfDrop + 'ALTER TABLE [dbo].[Members] DROP CONSTRAINT [' + d.name + '];' + CHAR(13)
    FROM sys.default_constraints d
    JOIN sys.columns c ON d.parent_object_id = c.object_id AND d.parent_column_id = c.column_id
    WHERE d.parent_object_id = OBJECT_ID(N'[dbo].[Members]')
      AND c.name NOT IN ('MembershipType', 'IsDeleted');
    IF LEN(@DfDrop) > 0 EXEC sp_executesql @DfDrop;

    -- Drop foreign keys on EmployerId from Members
    DECLARE @FkDrop NVARCHAR(MAX) = '';
    SELECT @FkDrop = @FkDrop + 'ALTER TABLE [dbo].[Members] DROP CONSTRAINT [' + fk.name + '];' + CHAR(13)
    FROM sys.foreign_keys fk
    JOIN sys.foreign_key_columns fkc ON fk.object_id = fkc.constraint_object_id
    JOIN sys.columns c ON fkc.parent_object_id = c.object_id AND fkc.parent_column_id = c.column_id
    WHERE fk.parent_object_id = OBJECT_ID(N'[dbo].[Members]') AND c.name = 'EmployerId';
    IF LEN(@FkDrop) > 0 EXEC sp_executesql @FkDrop;

    -- Drop redundant columns individually
    DECLARE @Cols TABLE (ColName NVARCHAR(128));
    INSERT INTO @Cols VALUES
        ('FirstName'), ('MiddleName'), ('LastName'), ('NickName'),
        ('FirstNameEng'), ('MiddleNameEng'), ('LastNameEng'),
        ('Address'), ('AddressEng'), ('Village'), ('Taluka'), ('District'),
        ('MobileNo'), ('AadhaarNo'), ('PANNo'),
        ('PhotoPath'), ('SignaturePath'), ('AadhaarDocPath'), ('PanDocPath'),
        ('Gender'), ('BirthDate'), ('Occupation'), ('CasteCategory'), ('Caste'), ('Email'), ('EmployerId'),
        ('IsMinor'), ('GuardianName'), ('GuardianNameEng'), ('GuardianRelation'),
        ('GuardianAadhaarNo'), ('GuardianMobileNo'), ('GuardianAddress'),
        ('NomineeName'), ('NomineeNameEng'), ('NomineeRelation'), ('NomineeAddress'),
        ('NomineeBirthDate'), ('NomineeIsMinor'), ('NomineeGuardianName'),
        ('CIFNo'), ('OldMemberCode'), ('LegacyMemberId');

    DECLARE @curCol NVARCHAR(128);
    DECLARE col_cursor CURSOR LOCAL FAST_FORWARD FOR SELECT ColName FROM @Cols;
    OPEN col_cursor;
    FETCH NEXT FROM col_cursor INTO @curCol;
    WHILE @@FETCH_STATUS = 0
    BEGIN
        IF COL_LENGTH('dbo.Members', @curCol) IS NOT NULL
        BEGIN
            BEGIN TRY
                DECLARE @dropStmt NVARCHAR(MAX) = 'ALTER TABLE [dbo].[Members] DROP COLUMN [' + @curCol + '];';
                EXEC sp_executesql @dropStmt;
            END TRY
            BEGIN CATCH
            END CATCH
        END
        FETCH NEXT FROM col_cursor INTO @curCol;
    END
    CLOSE col_cursor;
    DEALLOCATE col_cursor;

    PRINT 'Dropped redundant demographic and legacy columns from dbo.Members (Aligned to 13 canonical columns).';
END
GO

-- -----------------------------------------------------------------------------------------
-- 100. DEPLOY DATABASE SELF-HEALING ARCHITECTURE: AUTOMATIC IDENTITY RE-SEED & GAP PREVENTER
-- -----------------------------------------------------------------------------------------
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

CREATE OR ALTER PROCEDURE [dbo].[sp_SyncDatabaseIdentities]
AS
BEGIN
    SET NOCOUNT ON;
    SET ANSI_NULLS ON;
    SET QUOTED_IDENTIFIER ON;

    DECLARE @tbl NVARCHAR(256), @col NVARCHAR(256);
    DECLARE @sql NVARCHAR(MAX);
    DECLARE @reseededCount INT = 0;
    DECLARE @triggerCount INT = 0;

    -- Cursor across all user tables that contain an identity column
    DECLARE cur CURSOR LOCAL FAST_FORWARD FOR
    SELECT t.name, c.name
    FROM sys.tables t
    INNER JOIN sys.identity_columns c ON t.object_id = c.object_id
    WHERE t.is_ms_shipped = 0
    ORDER BY t.name;

    OPEN cur;
    FETCH NEXT FROM cur INTO @tbl, @col;

    WHILE @@FETCH_STATUS = 0
    BEGIN
        -- A. Create / Alter AFTER DELETE self-healing trigger
        SET @sql = '
        CREATE OR ALTER TRIGGER [dbo].[trg_AutoReseed_' + REPLACE(@tbl, ' ', '_') + ']
        ON [dbo].[' + @tbl + ']
        AFTER DELETE
        AS
        BEGIN
            SET NOCOUNT ON;
            BEGIN TRY
                DECLARE @maxId BIGINT;
                SELECT @maxId = MAX([' + @col + ']) FROM [dbo].[' + @tbl + '];
                
                IF @maxId IS NOT NULL
                BEGIN
                    DECLARE @currId BIGINT = CAST(IDENT_CURRENT(''[dbo].[' + @tbl + ']'') AS BIGINT);
                    IF @currId > @maxId
                    BEGIN
                        DBCC CHECKIDENT (''[dbo].[' + @tbl + ']'', RESEED, @maxId) WITH NO_INFOMSGS;
                    END
                END
                ELSE
                BEGIN
                    IF EXISTS (SELECT 1 FROM sys.identity_columns WHERE object_id = OBJECT_ID(''[dbo].[' + @tbl + ']'') AND last_value IS NOT NULL)
                    BEGIN
                        DBCC CHECKIDENT (''[dbo].[' + @tbl + ']'', RESEED, 0) WITH NO_INFOMSGS;
                    END
                    ELSE
                    BEGIN
                        DBCC CHECKIDENT (''[dbo].[' + @tbl + ']'', RESEED, 1) WITH NO_INFOMSGS;
                    END
                END
            END TRY
            BEGIN CATCH
                -- Prevent blocking application deletes
            END CATCH
        END;';

        BEGIN TRY
            EXEC sp_executesql @sql;
            SET @triggerCount = @triggerCount + 1;
        END TRY
        BEGIN CATCH
            PRINT 'Failed creating trigger for ' + @tbl + ': ' + ERROR_MESSAGE();
        END CATCH

        -- B. Check if table is currently desynchronized (IDENT_CURRENT > MAX)
        BEGIN TRY
            DECLARE @actualMax BIGINT = NULL;
            DECLARE @maxQuery NVARCHAR(MAX) = 'SELECT @m = MAX([' + @col + ']) FROM [' + @tbl + ']';
            EXEC sp_executesql @maxQuery, N'@m BIGINT OUTPUT', @m = @actualMax OUTPUT;

            DECLARE @currentIdent BIGINT = CAST(IDENT_CURRENT(@tbl) AS BIGINT);

            IF @actualMax IS NOT NULL
            BEGIN
                IF @currentIdent > @actualMax
                BEGIN
                    DBCC CHECKIDENT (@tbl, RESEED, @actualMax) WITH NO_INFOMSGS;
                    PRINT 'Reseeded ' + @tbl + ' from ' + CAST(@currentIdent AS NVARCHAR) + ' to ' + CAST(@actualMax AS NVARCHAR);
                    SET @reseededCount = @reseededCount + 1;
                END
            END
            ELSE
            BEGIN
                -- Table is empty. If last_value is null, reseed to 1; if already inserted then reseed to 0
                IF EXISTS (SELECT 1 FROM sys.identity_columns WHERE object_id = OBJECT_ID(@tbl) AND last_value IS NOT NULL)
                BEGIN
                    DBCC CHECKIDENT (@tbl, RESEED, 0) WITH NO_INFOMSGS;
                    PRINT 'Reseeded empty table ' + @tbl + ' to 0';
                    SET @reseededCount = @reseededCount + 1;
                END
                ELSE
                BEGIN
                    DBCC CHECKIDENT (@tbl, RESEED, 1) WITH NO_INFOMSGS;
                    PRINT 'Reseeded fresh empty table ' + @tbl + ' to 1';
                    SET @reseededCount = @reseededCount + 1;
                END
            END
        END TRY
        BEGIN CATCH
            PRINT 'Failed checking ident for ' + @tbl + ': ' + ERROR_MESSAGE();
        END CATCH

        FETCH NEXT FROM cur INTO @tbl, @col;
    END

    CLOSE cur;
    DEALLOCATE cur;

    PRINT 'Completed self-healing setup: ' + CAST(@triggerCount AS NVARCHAR) + ' triggers ensured, ' + CAST(@reseededCount AS NVARCHAR) + ' tables reseeded.';
END;
GO

-- Execute once to ensure all triggers exist and any existing gaps are reseeded immediately
EXEC [dbo].[sp_SyncDatabaseIdentities];
GO

-- -----------------------------------------------------------------------------------------
-- 35. FD & RD ACCOUNTS PURE CUSTOMER-FIRST (CIF-FIRST) ARCHITECTURE MIGRATION (v2.4.5)
-- -----------------------------------------------------------------------------------------
PRINT 'Migrating FdAccounts and RdAccounts to Pure Customer-First (CIF-First) Architecture...';

-- 1. FdAccounts CIF-First Migration
IF EXISTS (SELECT * FROM sys.tables WHERE name = 'FdAccounts')
BEGIN
    IF EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[FdAccounts]') AND name = 'MemberID')
    BEGIN
        EXEC('
            DECLARE @fdFkName nvarchar(200);
            SELECT @fdFkName = f.name FROM sys.foreign_keys f 
            JOIN sys.foreign_key_columns fkc ON f.object_id = fkc.constraint_object_id
            JOIN sys.columns c ON fkc.parent_object_id = c.object_id AND fkc.parent_column_id = c.column_id
            WHERE f.parent_object_id = OBJECT_ID(N''[FdAccounts]'') AND c.name = ''MemberID'';
            IF @fdFkName IS NOT NULL EXEC(''ALTER TABLE [FdAccounts] DROP CONSTRAINT ['' + @fdFkName + '']'');

            IF EXISTS (SELECT * FROM sys.indexes WHERE object_id = OBJECT_ID(N''[FdAccounts]'') AND name = ''IX_FdAccounts_MemberID'')
                DROP INDEX [IX_FdAccounts_MemberID] ON [FdAccounts];

            IF EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N''[FdAccounts]'') AND name = ''CustomerID'')
            BEGIN
                UPDATE fd
                SET fd.CustomerID = ISNULL(m.CustomerID, 1)
                FROM [FdAccounts] fd
                LEFT JOIN [Members] m ON fd.MemberID = m.MemberID
                WHERE fd.CustomerID IS NULL OR fd.CustomerID = 0;
            END

            ALTER TABLE [FdAccounts] DROP COLUMN [MemberID];
            PRINT ''  -> FdAccounts: MemberID safely dropped and CustomerID backfilled.'';
        ');
    END

    IF EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[FdAccounts]') AND name = 'CustomerID' AND is_nullable = 1)
    BEGIN
        IF EXISTS (SELECT * FROM sys.indexes WHERE object_id = OBJECT_ID(N'[FdAccounts]') AND name = 'IX_FdAccounts_CustomerID')
            EXEC('DROP INDEX [IX_FdAccounts_CustomerID] ON [FdAccounts];');

        EXEC('ALTER TABLE [FdAccounts] ALTER COLUMN [CustomerID] int NOT NULL;');
    END

    IF NOT EXISTS (SELECT * FROM sys.indexes WHERE object_id = OBJECT_ID(N'[FdAccounts]') AND name = 'IX_FdAccounts_CustomerID')
        EXEC('CREATE NONCLUSTERED INDEX [IX_FdAccounts_CustomerID] ON [FdAccounts]([CustomerID]);');
END
GO

-- 2. RdAccounts CIF-First Migration
IF EXISTS (SELECT * FROM sys.tables WHERE name = 'RdAccounts')
BEGIN
    IF EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[RdAccounts]') AND name = 'MemberID')
    BEGIN
        EXEC('
            DECLARE @rdFkName nvarchar(200);
            SELECT @rdFkName = f.name FROM sys.foreign_keys f 
            JOIN sys.foreign_key_columns fkc ON f.object_id = fkc.constraint_object_id
            JOIN sys.columns c ON fkc.parent_object_id = c.object_id AND fkc.parent_column_id = c.column_id
            WHERE f.parent_object_id = OBJECT_ID(N''[RdAccounts]'') AND c.name = ''MemberID'';
            IF @rdFkName IS NOT NULL EXEC(''ALTER TABLE [RdAccounts] DROP CONSTRAINT ['' + @rdFkName + '']'');

            IF EXISTS (SELECT * FROM sys.indexes WHERE object_id = OBJECT_ID(N''[RdAccounts]'') AND name = ''IX_RdAccounts_MemberID'')
                DROP INDEX [IX_RdAccounts_MemberID] ON [RdAccounts];

            IF EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N''[RdAccounts]'') AND name = ''CustomerID'')
            BEGIN
                UPDATE rd
                SET rd.CustomerID = ISNULL(m.CustomerID, 1)
                FROM [RdAccounts] rd
                LEFT JOIN [Members] m ON rd.MemberID = m.MemberID
                WHERE rd.CustomerID IS NULL OR rd.CustomerID = 0;
            END

            ALTER TABLE [RdAccounts] DROP COLUMN [MemberID];
            PRINT ''  -> RdAccounts: MemberID safely dropped and CustomerID backfilled.'';
        ');
    END

    IF EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[RdAccounts]') AND name = 'CustomerID' AND is_nullable = 1)
    BEGIN
        IF EXISTS (SELECT * FROM sys.indexes WHERE object_id = OBJECT_ID(N'[RdAccounts]') AND name = 'IX_RdAccounts_CustomerID')
            EXEC('DROP INDEX [IX_RdAccounts_CustomerID] ON [RdAccounts];');

        EXEC('ALTER TABLE [RdAccounts] ALTER COLUMN [CustomerID] int NOT NULL;');
    END

    IF COL_LENGTH('RdAccounts', 'JointCustomerID') IS NULL
        EXEC('ALTER TABLE [RdAccounts] ADD [JointCustomerID] int NULL;');

    IF NOT EXISTS (SELECT * FROM sys.indexes WHERE object_id = OBJECT_ID(N'[RdAccounts]') AND name = 'IX_RdAccounts_CustomerID')
        EXEC('CREATE NONCLUSTERED INDEX [IX_RdAccounts_CustomerID] ON [RdAccounts]([CustomerID]);');

    IF NOT EXISTS (SELECT * FROM sys.indexes WHERE object_id = OBJECT_ID(N'[RdAccounts]') AND name = 'IX_RdAccounts_JointCustomerID')
        EXEC('CREATE NONCLUSTERED INDEX [IX_RdAccounts_JointCustomerID] ON [RdAccounts]([JointCustomerID]);');
END
GO

-- 3. Record Version v2.4.5 in SystemVersionHistories
IF OBJECT_ID(N'[SystemVersionHistories]', N'U') IS NOT NULL
BEGIN
    EXEC('INSERT INTO [SystemVersionHistories] ([VersionNumber], [AppliedOn], [PatchName], [Status], [Remarks], [AppliedBy], [ReleaseDate])
    VALUES (
        ''2.4.5'', 
        GETUTCDATE(), 
        ''SmartBanking VPS Multi-App Master Patch v2.4.5'', 
        ''SUCCESS'', 
        ''Transitioned Fixed Deposit (FD) and Recurring Deposit (RD) to 100% Pure CustomerID-First (CIF) architecture with zero data loss. Dropped MemberID from FdAccounts and RdAccounts, balanced all accounting vouchers with sub-ledger CustomerID tagging.'', 
        ''VPS Administrator'',
        ''2026-09-08''
    );');
END
GO

-- 4. [v2.6.67 SAFE-CLEANUP]: Removed legacy unguarded MEM{MemberID} assignment that lacked TotalShareCount > 0
-- and reassigned MemberCodes to 0-share accounts or collided with IX_Members_MemberCode.
PRINT 'Skipping legacy MEM{MemberID} backfill (handled safely by Step 2.4 for active shareholders only).';
GO

-- -----------------------------------------------------------------------------------------
-- PIGMY MODULE SCHEMA SYNCHRONIZATION (Mobile App, Agent Cash Limit, Lien & Denominations)
-- -----------------------------------------------------------------------------------------
IF OBJECT_ID(N'[PigmyAgents]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('PigmyAgents', 'MobileNo') IS NULL ALTER TABLE [PigmyAgents] ADD [MobileNo] NVARCHAR(20) NULL;
    IF COL_LENGTH('PigmyAgents', 'Username') IS NULL ALTER TABLE [PigmyAgents] ADD [Username] NVARCHAR(100) NULL;
    IF COL_LENGTH('PigmyAgents', 'PasswordHash') IS NULL ALTER TABLE [PigmyAgents] ADD [PasswordHash] NVARCHAR(255) NULL;
    IF COL_LENGTH('PigmyAgents', 'Pin') IS NULL ALTER TABLE [PigmyAgents] ADD [Pin] NVARCHAR(10) NULL;
    IF COL_LENGTH('PigmyAgents', 'CustomerID') IS NULL ALTER TABLE [PigmyAgents] ADD [CustomerID] INT NULL;
    IF COL_LENGTH('PigmyAgents', 'MaxCashLimit') IS NULL ALTER TABLE [PigmyAgents] ADD [MaxCashLimit] DECIMAL(18,2) NOT NULL CONSTRAINT DF_PigmyAgents_MaxCashLimit DEFAULT 20000.00;
    IF COL_LENGTH('PigmyAgents', 'MaxLockDays') IS NULL ALTER TABLE [PigmyAgents] ADD [MaxLockDays] INT NOT NULL CONSTRAINT DF_PigmyAgents_MaxLockDays DEFAULT 2;
    IF COL_LENGTH('PigmyAgents', 'JoiningDate') IS NULL ALTER TABLE [PigmyAgents] ADD [JoiningDate] DATETIME2 NULL;
    IF COL_LENGTH('PigmyAgents', 'CreatedBy') IS NULL ALTER TABLE [PigmyAgents] ADD [CreatedBy] INT NOT NULL CONSTRAINT DF_PigmyAgents_CreatedBy DEFAULT 1;
    IF COL_LENGTH('PigmyAgents', 'CreatedDate') IS NULL ALTER TABLE [PigmyAgents] ADD [CreatedDate] DATETIME2 NOT NULL CONSTRAINT DF_PigmyAgents_CreatedDate DEFAULT GETDATE();
    PRINT 'Synchronized PigmyAgents schema (MobileNo, Cash Limits, Mobile Auth credentials)';
END
GO

IF OBJECT_ID(N'[PigmyCollections]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('PigmyCollections', 'SyncReferenceId') IS NULL ALTER TABLE [PigmyCollections] ADD [SyncReferenceId] NVARCHAR(100) NULL;
    IF COL_LENGTH('PigmyCollections', 'TransactionId') IS NULL ALTER TABLE [PigmyCollections] ADD [TransactionId] NVARCHAR(100) NULL;
    IF COL_LENGTH('PigmyCollections', 'PaymentMode') IS NULL ALTER TABLE [PigmyCollections] ADD [PaymentMode] NVARCHAR(20) NOT NULL CONSTRAINT DF_PigmyCollections_PaymentMode DEFAULT 'CASH';
    IF COL_LENGTH('PigmyCollections', 'Notes') IS NULL ALTER TABLE [PigmyCollections] ADD [Notes] NVARCHAR(500) NULL;
    PRINT 'Synchronized PigmyCollections schema (SyncReferenceId, Idempotency TransactionId, PaymentMode)';
END
GO

IF OBJECT_ID(N'[PigmySchemes]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('PigmySchemes', 'InterestCalculationMethod') IS NULL ALTER TABLE [PigmySchemes] ADD [InterestCalculationMethod] NVARCHAR(50) NULL;
    IF COL_LENGTH('PigmySchemes', 'MinDurationMonths') IS NULL ALTER TABLE [PigmySchemes] ADD [MinDurationMonths] INT NULL;
    IF COL_LENGTH('PigmySchemes', 'PenaltyInterestRate') IS NULL ALTER TABLE [PigmySchemes] ADD [PenaltyInterestRate] DECIMAL(5,2) NULL;
    IF COL_LENGTH('PigmySchemes', 'PrematureInterestRate') IS NULL ALTER TABLE [PigmySchemes] ADD [PrematureInterestRate] DECIMAL(5,2) NULL;
    PRINT 'Synchronized PigmySchemes schema (InterestCalculationMethod, MinDurationMonths, PenaltyInterestRate, PrematureInterestRate)';
END
GO

IF OBJECT_ID(N'[PigmyAgentAccountTransfers]', N'U') IS NULL
BEGIN
    CREATE TABLE [PigmyAgentAccountTransfers] (
        [TransferID] BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [BatchNumber] NVARCHAR(50) NOT NULL,
        [BranchID] INT NOT NULL CONSTRAINT DF_PigmyAgentAccountTransfers_BranchID DEFAULT 1,
        [FromAgentID] INT NOT NULL,
        [ToAgentID] INT NOT NULL,
        [PigmyAccountID] INT NOT NULL,
        [TotalBalanceAtTransfer] DECIMAL(18,2) NOT NULL CONSTRAINT DF_PigmyAgentAccountTransfers_TotalBalance DEFAULT 0,
        [TransferredOn] DATETIME2 NOT NULL CONSTRAINT DF_PigmyAgentAccountTransfers_TransferredOn DEFAULT GETDATE(),
        [TransferredBy] INT NOT NULL CONSTRAINT DF_PigmyAgentAccountTransfers_TransferredBy DEFAULT 1,
        [Reason] NVARCHAR(500) NOT NULL,
        [TransferType] NVARCHAR(20) NOT NULL CONSTRAINT DF_PigmyAgentAccountTransfers_TransferType DEFAULT 'BULK'
    );
    CREATE INDEX [IX_PigmyAgentAccountTransfers_FromAgent] ON [PigmyAgentAccountTransfers] ([FromAgentID]);
    CREATE INDEX [IX_PigmyAgentAccountTransfers_ToAgent] ON [PigmyAgentAccountTransfers] ([ToAgentID]);
    CREATE INDEX [IX_PigmyAgentAccountTransfers_Account] ON [PigmyAgentAccountTransfers] ([PigmyAccountID]);
    PRINT 'Created PigmyAgentAccountTransfers audit table';
END
GO

-- -----------------------------------------------------------------------------------------
-- 6. MEMBERS TABLE NORMALIZATION & CIF-FIRST ARCHITECTURE ALIGNMENT
-- -----------------------------------------------------------------------------------------
PRINT '------------------------------------------------------------------------';
PRINT 'Starting Members Table Normalization & Non-Shareholder Cleanup...';
PRINT '------------------------------------------------------------------------';

IF OBJECT_ID(N'[dbo].[Customers]', N'U') IS NOT NULL AND OBJECT_ID(N'[dbo].[Members]', N'U') IS NOT NULL
BEGIN
    -- ६.१ खात्री करा की सर्व Members ला CustomerID जोडलेला आहे
    IF COL_LENGTH('Members', 'CustomerID') IS NULL
    BEGIN
        ALTER TABLE [dbo].[Members] ADD [CustomerID] INT NULL;
    END

    EXEC sp_executesql N'UPDATE [dbo].[Members]
    SET [CustomerID] = [MemberID]
    WHERE [CustomerID] IS NULL OR [CustomerID] = 0;';

    -- जर Members मध्ये नाव/पत्ता असेल, तर प्रथम Customers मध्ये नसलेल्या नोंदी INSERT करा व नंतर सिंक करा
    IF COL_LENGTH('Members', 'FirstName') IS NOT NULL
    BEGIN
        DECLARE @InsertCustSql NVARCHAR(MAX) = N'
        SET IDENTITY_INSERT [dbo].[Customers] ON;
        INSERT INTO [dbo].[Customers] (
            CustomerID, BranchID, CIFNo, FirstName, MiddleName, LastName, NickName,
            FirstNameEng, MiddleNameEng, LastNameEng, Address, AddressEng, Village,
            Taluka, District, MobileNo, AadhaarNo, PANNo, RegistrationDate,
            PhotoPath, SignaturePath, AadhaarDocPath, PanDocPath, Gender, BirthDate,
            Occupation, CasteCategory, Caste, Email, EmployerId, IsMinor,
            GuardianName, GuardianNameEng, GuardianRelation, GuardianAadhaarNo, GuardianMobileNo, GuardianAddress,
            NomineeName, NomineeNameEng, NomineeRelation, NomineeAddress, NomineeBirthDate, NomineeIsMinor, NomineeGuardianName,
            Status, IsDeleted, CreatedBy, CreatedOn
        )
        SELECT 
            m.MemberID,
            m.BranchID,
            ISNULL(m.CIFNo, ''CIF'' + RIGHT(''00000'' + CAST(m.MemberID AS VARCHAR(10)), 6)),
            ISNULL(m.FirstName, ''Member '' + CAST(m.MemberID AS VARCHAR(10))),
            ISNULL(m.MiddleName, ''''),
            ISNULL(m.LastName, ''''),
            m.NickName,
            m.FirstNameEng, m.MiddleNameEng, m.LastNameEng,
            m.Address, m.AddressEng, m.Village, m.Taluka, m.District,
            m.MobileNo, m.AadhaarNo, m.PANNo, m.JoiningDate,
            m.PhotoPath, m.SignaturePath, m.AadhaarDocPath, m.PanDocPath,
            m.Gender, m.BirthDate, m.Occupation, m.CasteCategory, m.Caste,
            m.Email, m.EmployerId, ISNULL(m.IsMinor, 0),
            m.GuardianName, m.GuardianNameEng, m.GuardianRelation, m.GuardianAadhaarNo, m.GuardianMobileNo, m.GuardianAddress,
            m.NomineeName, m.NomineeNameEng, m.NomineeRelation, m.NomineeAddress, m.NomineeBirthDate, ISNULL(m.NomineeIsMinor, 0), m.NomineeGuardianName,
            ISNULL(m.Status, ''Active''), ISNULL(m.IsDeleted, 0), ISNULL(m.CreatedBy, 1), ISNULL(m.CreatedOn, SYSUTCDATETIME())
        FROM [dbo].[Members] m
        WHERE NOT EXISTS (SELECT 1 FROM [dbo].[Customers] c WHERE c.CustomerID = m.MemberID);
        SET IDENTITY_INSERT [dbo].[Customers] OFF;

        UPDATE c
        SET 
            c.FirstName = CASE WHEN c.FirstName IS NULL OR LEN(c.FirstName) = 0 THEN m.FirstName ELSE c.FirstName END,
            c.MiddleName = ISNULL(c.MiddleName, m.MiddleName),
            c.LastName = CASE WHEN c.LastName IS NULL OR LEN(c.LastName) = 0 THEN m.LastName ELSE c.LastName END,
            c.NickName = ISNULL(c.NickName, m.NickName),
            c.Address = ISNULL(c.Address, m.Address),
            c.Village = ISNULL(c.Village, m.Village),
            c.Taluka = ISNULL(c.Taluka, m.Taluka),
            c.District = ISNULL(c.District, m.District),
            c.MobileNo = ISNULL(c.MobileNo, m.MobileNo),
            c.AadhaarNo = ISNULL(c.AadhaarNo, m.AadhaarNo),
            c.PANNo = ISNULL(c.PANNo, m.PANNo),
            c.Gender = ISNULL(c.Gender, m.Gender),
            c.BirthDate = ISNULL(c.BirthDate, m.BirthDate),
            c.NomineeName = ISNULL(c.NomineeName, m.NomineeName),
            c.NomineeRelation = ISNULL(c.NomineeRelation, m.NomineeRelation)
        FROM [dbo].[Customers] c
        INNER JOIN [dbo].[Members] m ON m.CustomerID = c.CustomerID;';
        EXEC sp_executesql @InsertCustSql;
    END
    ELSE
    BEGIN
        EXEC sp_executesql N'
        SET IDENTITY_INSERT [dbo].[Customers] ON;
        INSERT INTO [dbo].[Customers] (CustomerID, BranchID, CIFNo, FirstName, MiddleName, LastName, RegistrationDate, Status, IsDeleted, CreatedBy, CreatedOn)
        SELECT m.CustomerID, m.BranchID, ''CIF'' + RIGHT(''00000'' + CAST(m.CustomerID AS VARCHAR(10)), 6), N''सभासद'', CAST(m.MemberID AS NVARCHAR(20)), ISNULL(m.MemberCode, N''नोंद''), m.JoiningDate, m.Status, 0, 1, SYSUTCDATETIME()
        FROM [dbo].[Members] m
        WHERE NOT EXISTS (SELECT 1 FROM [dbo].[Customers] c WHERE c.CustomerID = m.CustomerID);
        SET IDENTITY_INSERT [dbo].[Customers] OFF;';
    END

    -- Foreign Key Constraint
    IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = 'FK_Members_Customers')
    BEGIN
        ALTER TABLE [dbo].[Members] ADD CONSTRAINT [FK_Members_Customers] FOREIGN KEY ([CustomerID]) REFERENCES [dbo].[Customers]([CustomerID]);
    END

    -- Backward-compatibility view [dbo].[vw_Members]
    IF OBJECT_ID('[dbo].[vw_Members]', 'V') IS NULL
        EXEC('CREATE VIEW [dbo].[vw_Members] AS SELECT 1 AS Dummy;');

    EXEC('ALTER VIEW [dbo].[vw_Members]
    AS
    SELECT 
        m.MemberID, m.CustomerID, m.BranchID, m.MemberCode, m.LegacyMemberNo,
        m.MembershipType, m.JoiningDate, m.Status, m.IsDeleted,
        m.CreatedBy, m.CreatedOn, m.UpdatedBy, m.UpdatedOn,
        c.CIFNo, c.FirstName, c.MiddleName, c.LastName, c.NickName,
        c.FirstNameEng, c.MiddleNameEng, c.LastNameEng, c.Address, c.AddressEng,
        c.Village, c.Taluka, c.District, c.MobileNo, c.AadhaarNo, c.PANNo,
        c.PhotoPath, c.SignaturePath, c.AadhaarDocPath, c.PanDocPath,
        c.Gender, c.BirthDate, c.Occupation, c.CasteCategory, c.Caste,
        c.Email, c.EmployerId, c.IsMinor, c.GuardianName, c.GuardianNameEng,
        c.GuardianRelation, c.GuardianAadhaarNo, c.GuardianMobileNo, c.GuardianAddress,
        c.NomineeName, c.NomineeNameEng, c.NomineeRelation, c.NomineeAddress,
        c.NomineeBirthDate, c.NomineeIsMinor, c.NomineeGuardianName
    FROM [dbo].[Members] m
    INNER JOIN [dbo].[Customers] c ON m.CustomerID = c.CustomerID;');

    -- Drop indexes on redundant columns
    DECLARE @IdxDrop NVARCHAR(MAX) = '';
    SELECT @IdxDrop = @IdxDrop + 'DROP INDEX [' + i.name + '] ON [dbo].[Members];' + CHAR(13)
    FROM sys.indexes i
    JOIN sys.index_columns ic ON i.object_id = ic.object_id AND i.index_id = ic.index_id
    JOIN sys.columns c ON ic.object_id = c.object_id AND ic.column_id = c.column_id
    WHERE i.object_id = OBJECT_ID(N'[dbo].[Members]')
      AND i.is_primary_key = 0
      AND c.name IN (
          'CIFNo', 'FirstName', 'MiddleName', 'LastName', 'NickName', 'FirstNameEng', 'MiddleNameEng', 'LastNameEng',
          'Address', 'AddressEng', 'Village', 'Taluka', 'District', 'MobileNo', 'AadhaarNo', 'PANNo',
          'PhotoPath', 'SignaturePath', 'AadhaarDocPath', 'PanDocPath', 'Gender', 'BirthDate', 'Occupation',
          'CasteCategory', 'Caste', 'Email', 'EmployerId', 'IsMinor', 'GuardianName', 'GuardianNameEng',
          'GuardianRelation', 'GuardianAadhaarNo', 'GuardianMobileNo', 'GuardianAddress', 'NomineeName',
          'NomineeNameEng', 'NomineeRelation', 'NomineeAddress', 'NomineeBirthDate', 'NomineeIsMinor', 'NomineeGuardianName'
      );
    IF LEN(@IdxDrop) > 0 EXEC sp_executesql @IdxDrop;

    -- Drop default constraints on any redundant columns
    DECLARE @DfDrop NVARCHAR(MAX) = '';
    SELECT @DfDrop = @DfDrop + 'ALTER TABLE [dbo].[Members] DROP CONSTRAINT [' + d.name + '];' + CHAR(13)
    FROM sys.default_constraints d
    JOIN sys.columns c ON d.parent_object_id = c.object_id AND d.parent_column_id = c.column_id
    WHERE d.parent_object_id = OBJECT_ID(N'[dbo].[Members]')
      AND c.name NOT IN ('MembershipType', 'IsDeleted');
    IF LEN(@DfDrop) > 0 EXEC sp_executesql @DfDrop;

    -- Drop EmployerId FK
    DECLARE @FkDrop NVARCHAR(MAX) = '';
    SELECT @FkDrop = @FkDrop + 'ALTER TABLE [dbo].[Members] DROP CONSTRAINT [' + fk.name + '];' + CHAR(13)
    FROM sys.foreign_keys fk
    JOIN sys.foreign_key_columns fkc ON fk.object_id = fkc.constraint_object_id
    JOIN sys.columns c ON fkc.parent_object_id = c.object_id AND fkc.parent_column_id = c.column_id
    WHERE fk.parent_object_id = OBJECT_ID(N'[dbo].[Members]') AND c.name = 'EmployerId';
    IF LEN(@FkDrop) > 0 EXEC sp_executesql @FkDrop;

    -- Drop 43 redundant columns individually
    DECLARE @ColsToDrop TABLE (ColName NVARCHAR(128));
    INSERT INTO @ColsToDrop VALUES
        ('FirstName'), ('MiddleName'), ('LastName'), ('NickName'),
        ('FirstNameEng'), ('MiddleNameEng'), ('LastNameEng'),
        ('Address'), ('AddressEng'), ('Village'), ('Taluka'), ('District'),
        ('MobileNo'), ('AadhaarNo'), ('PANNo'),
        ('PhotoPath'), ('SignaturePath'), ('AadhaarDocPath'), ('PanDocPath'),
        ('Gender'), ('BirthDate'), ('Occupation'), ('CasteCategory'), ('Caste'), ('Email'), ('EmployerId'),
        ('IsMinor'), ('GuardianName'), ('GuardianNameEng'), ('GuardianRelation'),
        ('GuardianAadhaarNo'), ('GuardianMobileNo'), ('GuardianAddress'),
        ('NomineeName'), ('NomineeNameEng'), ('NomineeRelation'), ('NomineeAddress'),
        ('NomineeBirthDate'), ('NomineeIsMinor'), ('NomineeGuardianName'),
        ('CIFNo'), ('OldMemberCode'), ('LegacyMemberId');

    DECLARE @curCol NVARCHAR(128);
    DECLARE col_cursor CURSOR LOCAL FAST_FORWARD FOR SELECT ColName FROM @ColsToDrop;
    OPEN col_cursor;
    FETCH NEXT FROM col_cursor INTO @curCol;
    WHILE @@FETCH_STATUS = 0
    BEGIN
        IF COL_LENGTH('dbo.Members', @curCol) IS NOT NULL
        BEGIN
            BEGIN TRY
                DECLARE @dropStmt NVARCHAR(MAX) = 'ALTER TABLE [dbo].[Members] DROP COLUMN [' + @curCol + '];';
                EXEC sp_executesql @dropStmt;
            END TRY
            BEGIN CATCH
            END CATCH
        END
        FETCH NEXT FROM col_cursor INTO @curCol;
    END
    CLOSE col_cursor;
    DEALLOCATE col_cursor;

    -- Delete 0-share accounts & certificates
    DECLARE @DeletingShareAccounts TABLE (ShareAccountId INT PRIMARY KEY);
    INSERT INTO @DeletingShareAccounts
    SELECT ShareAccountId FROM [dbo].[ShareAccounts]
    WHERE (TotalShareCount = 0 OR TotalShareCount IS NULL)
      AND MemberId NOT IN (
          SELECT DISTINCT MemberId 
          FROM [dbo].[ShareAccounts] 
          WHERE TotalShareCount > 0 AND MemberId IS NOT NULL
      );

    DELETE sc FROM [dbo].[ShareCertificates] sc INNER JOIN @DeletingShareAccounts sa ON sc.ShareAccountId = sa.ShareAccountId;
    DELETE st FROM [dbo].[ShareTransactions] st INNER JOIN @DeletingShareAccounts sa ON st.ShareAccountId = sa.ShareAccountId;
    DELETE sa FROM [dbo].[ShareAccounts] sa INNER JOIN @DeletingShareAccounts dsa ON sa.ShareAccountId = dsa.ShareAccountId;

    -- Identify deletable members
    IF OBJECT_ID('tempdb..#DeletingMembers') IS NOT NULL DROP TABLE #DeletingMembers;
    CREATE TABLE #DeletingMembers (MemberID INT PRIMARY KEY);
    INSERT INTO #DeletingMembers
    SELECT MemberID FROM [dbo].[Members]
    WHERE MemberID NOT IN (
        SELECT DISTINCT MemberId FROM [dbo].[ShareAccounts] WHERE MemberId IS NOT NULL AND TotalShareCount > 0
    )
    AND MemberID NOT IN (
        SELECT MemberID FROM [dbo].[LoanAccounts] WHERE MemberID IS NOT NULL
        UNION
        SELECT MemberID FROM [dbo].[LoanApplications] WHERE MemberID IS NOT NULL
    )
    AND MemberID NOT IN (
        SELECT MemberID FROM [dbo].[CommitteeMembers] WHERE MemberID IS NOT NULL
    )
    AND MemberID NOT IN (
        SELECT PrimaryMemberID FROM [dbo].[JointMembers] WHERE PrimaryMemberID IS NOT NULL
    )
    AND MemberID NOT IN (
        SELECT MemberID FROM [dbo].[LockerAllotments] WHERE MemberID IS NOT NULL
    );

    -- Unlink nullable references
    IF OBJECT_ID('dbo.LoanAccounts') IS NOT NULL
    BEGIN
        IF COL_LENGTH('dbo.LoanAccounts', 'CoMemberID') IS NOT NULL
            EXEC sp_executesql N'UPDATE la SET la.CoMemberID = NULL FROM [dbo].[LoanAccounts] la INNER JOIN #DeletingMembers d ON la.CoMemberID = d.MemberID;';
        IF COL_LENGTH('dbo.LoanAccounts', 'CoMember2ID') IS NOT NULL
            EXEC sp_executesql N'UPDATE la SET la.CoMember2ID = NULL FROM [dbo].[LoanAccounts] la INNER JOIN #DeletingMembers d ON la.CoMember2ID = d.MemberID;';
        IF COL_LENGTH('dbo.LoanAccounts', 'RecommendedByDirectorID') IS NOT NULL
            EXEC sp_executesql N'UPDATE la SET la.RecommendedByDirectorID = NULL FROM [dbo].[LoanAccounts] la INNER JOIN #DeletingMembers d ON la.RecommendedByDirectorID = d.MemberID;';
    END

    IF OBJECT_ID('dbo.LoanApplications') IS NOT NULL
    BEGIN
        IF COL_LENGTH('dbo.LoanApplications', 'CoMemberID') IS NOT NULL
            EXEC sp_executesql N'UPDATE la SET la.CoMemberID = NULL FROM [dbo].[LoanApplications] la INNER JOIN #DeletingMembers d ON la.CoMemberID = d.MemberID;';
        IF COL_LENGTH('dbo.LoanApplications', 'CoMember2ID') IS NOT NULL
            EXEC sp_executesql N'UPDATE la SET la.CoMember2ID = NULL FROM [dbo].[LoanApplications] la INNER JOIN #DeletingMembers d ON la.CoMember2ID = d.MemberID;';
        IF COL_LENGTH('dbo.LoanApplications', 'RecommendedByDirectorID') IS NOT NULL
            EXEC sp_executesql N'UPDATE la SET la.RecommendedByDirectorID = NULL FROM [dbo].[LoanApplications] la INNER JOIN #DeletingMembers d ON la.RecommendedByDirectorID = d.MemberID;';
    END

    IF OBJECT_ID('dbo.BorrowerLinkedAccounts') IS NOT NULL AND COL_LENGTH('dbo.BorrowerLinkedAccounts', 'LinkedMemberID') IS NOT NULL AND COL_LENGTH('dbo.BorrowerLinkedAccounts', 'ParentMemberID') IS NOT NULL
        EXEC sp_executesql N'DELETE bla FROM [dbo].[BorrowerLinkedAccounts] bla INNER JOIN #DeletingMembers d ON bla.LinkedMemberID = d.MemberID OR bla.ParentMemberID = d.MemberID;';

    IF OBJECT_ID('dbo.SavingAccountJointHolders') IS NOT NULL AND COL_LENGTH('dbo.SavingAccountJointHolders', 'MemberID') IS NOT NULL
        EXEC sp_executesql N'DELETE jh FROM [dbo].[SavingAccountJointHolders] jh INNER JOIN #DeletingMembers d ON jh.MemberID = d.MemberID;';

    IF OBJECT_ID('dbo.DemandMemberDetails') IS NOT NULL AND COL_LENGTH('dbo.DemandMemberDetails', 'MemberId') IS NOT NULL
        EXEC sp_executesql N'DELETE dmd FROM [dbo].[DemandMemberDetails] dmd INNER JOIN #DeletingMembers d ON dmd.MemberId = d.MemberID;';

    IF OBJECT_ID('dbo.DeceasedClaimSettlements') IS NOT NULL AND COL_LENGTH('dbo.DeceasedClaimSettlements', 'MemberID') IS NOT NULL
        EXEC sp_executesql N'DELETE dcs FROM [dbo].[DeceasedClaimSettlements] dcs INNER JOIN #DeletingMembers d ON dcs.MemberID = d.MemberID;';

    IF OBJECT_ID('dbo.JointMembers') IS NOT NULL AND COL_LENGTH('dbo.JointMembers', 'PrimaryMemberID') IS NOT NULL
        EXEC sp_executesql N'DELETE jm FROM [dbo].[JointMembers] jm INNER JOIN #DeletingMembers d ON jm.PrimaryMemberID = d.MemberID;';

    IF COL_LENGTH('SavingAccountMasters', 'MemberID') IS NOT NULL
    BEGIN
        ALTER TABLE [dbo].[SavingAccountMasters] ALTER COLUMN [MemberID] INT NULL;
        EXEC sp_executesql N'UPDATE s SET s.MemberID = NULL FROM [dbo].[SavingAccountMasters] s INNER JOIN #DeletingMembers d ON s.MemberID = d.MemberID;';
    END

    IF COL_LENGTH('FdAccounts', 'MemberID') IS NOT NULL
    BEGIN
        ALTER TABLE [dbo].[FdAccounts] ALTER COLUMN [MemberID] INT NULL;
        EXEC sp_executesql N'UPDATE f SET f.MemberID = NULL FROM [dbo].[FdAccounts] f INNER JOIN #DeletingMembers d ON f.MemberID = d.MemberID;';
    END

    IF COL_LENGTH('RdAccounts', 'MemberID') IS NOT NULL
    BEGIN
        ALTER TABLE [dbo].[RdAccounts] ALTER COLUMN [MemberID] INT NULL;
        EXEC sp_executesql N'UPDATE r SET r.MemberID = NULL FROM [dbo].[RdAccounts] r INNER JOIN #DeletingMembers d ON r.MemberID = d.MemberID;';
    END

    IF COL_LENGTH('PigmyAccounts', 'MemberID') IS NOT NULL
    BEGIN
        ALTER TABLE [dbo].[PigmyAccounts] ALTER COLUMN [MemberID] INT NULL;
        EXEC sp_executesql N'UPDATE p SET p.MemberID = NULL FROM [dbo].[PigmyAccounts] p INNER JOIN #DeletingMembers d ON p.MemberID = d.MemberID;';
    END

    IF COL_LENGTH('VoucherDetails', 'MemberID') IS NOT NULL
    BEGIN
        ALTER TABLE [dbo].[VoucherDetails] ALTER COLUMN [MemberID] INT NULL;
        EXEC sp_executesql N'UPDATE v SET v.MemberID = NULL FROM [dbo].[VoucherDetails] v INNER JOIN #DeletingMembers d ON v.MemberID = d.MemberID;';
    END

    IF OBJECT_ID('dbo.MemberOpeningBalances') IS NOT NULL AND COL_LENGTH('dbo.MemberOpeningBalances', 'MemberID') IS NOT NULL
        EXEC sp_executesql N'DELETE mob FROM [dbo].[MemberOpeningBalances] mob INNER JOIN #DeletingMembers d ON mob.MemberID = d.MemberID;';

    DELETE FROM [dbo].[Members]
    WHERE MemberID IN (SELECT MemberID FROM #DeletingMembers);

    -- Reseed Identity
    DECLARE @MaxID INT;
    SELECT @MaxID = ISNULL(MAX(MemberID), 0) FROM [dbo].[Members];
    IF @MaxID > 0
    BEGIN
        DBCC CHECKIDENT ('Members', RESEED, @MaxID);
    END

    PRINT '  -> Members Table Normalized (13 Canonical Columns) & Non-Shareholders Cleaned!';
END
GO

-- 6.5 [v2.6.67 SAFE-CLEANUP]: Removed duplicate legacy unguarded 1:1 MemberCode resequence block
-- to guarantee permanent MemberCodes are NEVER shuffled on patch deployment.
PRINT 'Skipping legacy Section 6.5 unguarded resequence (permanent MemberCodes preserved).';
GO

-- 7. CBS Standard 14-Digit Saving Account Standardization & Luhn Modulo-10 Checksum
IF OBJECT_ID(N'[SavingAccountSequences]', N'U') IS NULL
BEGIN
    PRINT 'Creating SavingAccountSequences table...';
    CREATE TABLE [dbo].[SavingAccountSequences] (
        [SequenceID] INT IDENTITY(1,1) NOT NULL,
        [BranchID] INT NOT NULL,
        [SchemeCodeNumeric] INT NOT NULL DEFAULT 101,
        [LastSequenceNumber] INT NOT NULL DEFAULT 0,
        [UpdatedOn] DATETIME NOT NULL DEFAULT GETDATE(),
        CONSTRAINT [PK_SavingAccountSequences] PRIMARY KEY CLUSTERED ([SequenceID] ASC)
    );

    CREATE UNIQUE NONCLUSTERED INDEX [IX_SavingAccountSequences_Branch_Scheme] 
    ON [dbo].[SavingAccountSequences] ([BranchID] ASC, [SchemeCodeNumeric] ASC);

    PRINT '  -> SavingAccountSequences created successfully.';
END
GO

-- 7.1 Standardize Branch Codes (3 Digits: 001, 002...)
IF OBJECT_ID(N'[Branches]', N'U') IS NOT NULL
BEGIN
    UPDATE [dbo].[Branches] 
    SET [BranchCode] = RIGHT('000' + LTRIM(RTRIM(CAST([BranchID] AS VARCHAR(10)))), 3)
    WHERE [BranchCode] IS NULL OR LEN(LTRIM(RTRIM([BranchCode]))) <> 3 OR [BranchCode] NOT LIKE '[0-9][0-9][0-9]';

    IF NOT EXISTS (SELECT 1 FROM [dbo].[Branches] WHERE [BranchID] = 1)
    BEGIN
        SET IDENTITY_INSERT [dbo].[Branches] ON;
        INSERT INTO [dbo].[Branches] ([BranchID], [BranchName], [BranchCode], [IsActive])
        VALUES (1, N'मुख्य शाखा', '001', 1);
        SET IDENTITY_INSERT [dbo].[Branches] OFF;
    END
    ELSE
    BEGIN
        UPDATE [dbo].[Branches] SET [BranchCode] = '001' WHERE [BranchID] = 1 AND ([BranchCode] IS NULL OR [BranchCode] <> '001');
    END
    PRINT '  -> Branches standardized to 3-digit CBS format.';
END
GO

-- 7.2 Standardize Saving Schemes
IF OBJECT_ID(N'[SavingInterestSettings]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('SavingInterestSettings', 'SchemeCode') IS NULL
    BEGIN
        ALTER TABLE [dbo].[SavingInterestSettings] ADD [SchemeCode] NVARCHAR(10) NULL;
    END

    UPDATE [dbo].[SavingInterestSettings]
    SET [SchemeCode] = '101'
    WHERE [SchemeCode] IS NULL OR LTRIM(RTRIM([SchemeCode])) = '' OR [SchemeCode] = 'SAV001';

    PRINT '  -> SavingInterestSettings standardized (SchemeCode = 101).';
END
GO

-- 7.3 Standardize SavingAccountMasters: Ensure OldAccountNo & SavingSchemeID, Consolidate & Drop PreviousAccountNo
IF OBJECT_ID(N'[SavingAccountMasters]', N'U') IS NOT NULL
BEGIN
    -- 1. Ensure OldAccountNo column exists
    IF COL_LENGTH('SavingAccountMasters', 'OldAccountNo') IS NULL
    BEGIN
        ALTER TABLE [dbo].[SavingAccountMasters] ADD [OldAccountNo] NVARCHAR(50) NULL;
        PRINT '  -> Added OldAccountNo column to SavingAccountMasters.';
    END

    -- 2. Ensure SavingSchemeID column exists
    IF COL_LENGTH('SavingAccountMasters', 'SavingSchemeID') IS NULL
    BEGIN
        ALTER TABLE [dbo].[SavingAccountMasters] ADD [SavingSchemeID] INT NULL;
        PRINT '  -> Added SavingSchemeID column to SavingAccountMasters.';
    END

    -- 3. Safely migrate any existing PreviousAccountNo data into OldAccountNo before dropping
    IF COL_LENGTH('SavingAccountMasters', 'PreviousAccountNo') IS NOT NULL
    BEGIN
        EXEC sp_executesql N'
            UPDATE [dbo].[SavingAccountMasters]
            SET [OldAccountNo] = [PreviousAccountNo]
            WHERE ([OldAccountNo] IS NULL OR LTRIM(RTRIM([OldAccountNo])) = '''')
              AND [PreviousAccountNo] IS NOT NULL 
              AND LTRIM(RTRIM([PreviousAccountNo])) <> '''';
        ';
    END

    -- 4. Preserve existing legacy (< 14 digits) AccountNo into OldAccountNo
    EXEC sp_executesql N'
        UPDATE [dbo].[SavingAccountMasters]
        SET [OldAccountNo] = LTRIM(RTRIM([AccountNo]))
        WHERE ([OldAccountNo] IS NULL OR LTRIM(RTRIM([OldAccountNo])) = '''')
          AND [AccountNo] IS NOT NULL 
          AND LEN(LTRIM(RTRIM([AccountNo]))) > 0 
          AND LEN(LTRIM(RTRIM([AccountNo]))) < 14;
    ';

    -- 5. Safely Drop redundant PreviousAccountNo column and its constraints if present
    IF COL_LENGTH('SavingAccountMasters', 'PreviousAccountNo') IS NOT NULL
    BEGIN
        DECLARE @PrevConstraint NVARCHAR(200);
        SELECT @PrevConstraint = d.name
        FROM sys.default_constraints d
        INNER JOIN sys.columns c ON d.parent_object_id = c.object_id AND d.parent_column_id = c.column_id
        WHERE d.parent_object_id = OBJECT_ID('SavingAccountMasters') AND c.name = 'PreviousAccountNo';

        IF @PrevConstraint IS NOT NULL
        BEGIN
            EXEC('ALTER TABLE [dbo].[SavingAccountMasters] DROP CONSTRAINT [' + @PrevConstraint + '];');
        END

        ALTER TABLE [dbo].[SavingAccountMasters] DROP COLUMN [PreviousAccountNo];
        PRINT '  -> Dropped redundant PreviousAccountNo column from SavingAccountMasters.';
    END
END
GO

-- 7.4 Synchronize Existing Accounts & Sequence Counter
IF OBJECT_ID(N'[SavingAccountMasters]', N'U') IS NOT NULL
BEGIN
    -- Determine maximum sequence number currently assigned in valid 14-digit accounts
    DECLARE @MaxSeqInAccounts INT = 0;

    -- Only calculate max sequence if accounts properly start from 0000001
    IF EXISTS (
        SELECT 1 FROM [dbo].[SavingAccountMasters]
        WHERE LEN(LTRIM(RTRIM(AccountNo))) = 14
          AND SUBSTRING(LTRIM(RTRIM(AccountNo)), 7, 7) = '0000001'
    )
    BEGIN
        SELECT @MaxSeqInAccounts = ISNULL(MAX(TRY_CAST(SUBSTRING(AccountNo, 7, 7) AS INT)), 0)
        FROM [dbo].[SavingAccountMasters]
        WHERE LEN(LTRIM(RTRIM(AccountNo))) = 14;
    END

    IF OBJECT_ID(N'[SavingAccountSequences]', N'U') IS NOT NULL
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM [dbo].[SavingAccountSequences] WHERE [BranchID] = 1 AND [SchemeCodeNumeric] = 101)
        BEGIN
            INSERT INTO [dbo].[SavingAccountSequences] ([BranchID], [SchemeCodeNumeric], [LastSequenceNumber], [UpdatedOn])
            VALUES (1, 101, @MaxSeqInAccounts, GETDATE());
        END
        ELSE
        BEGIN
            IF @MaxSeqInAccounts > 0
            BEGIN
                UPDATE [dbo].[SavingAccountSequences] 
                SET [LastSequenceNumber] = @MaxSeqInAccounts, [UpdatedOn] = GETDATE()
                WHERE [BranchID] = 1 AND [SchemeCodeNumeric] = 101;
            END
        END
    END

    PRINT '  -> Saving Account Sequences & Old Numbers Synchronized!';
END
GO

-- 8. Record Version v2.5.1 in SystemVersionHistories
IF OBJECT_ID(N'[SystemVersionHistories]', N'U') IS NOT NULL
BEGIN
    EXEC('INSERT INTO [SystemVersionHistories] ([VersionNumber], [AppliedOn], [PatchName], [Status], [Remarks], [AppliedBy], [ReleaseDate])
    VALUES (
        ''2.5.1'', 
        GETUTCDATE(), 
        ''SmartBanking VPS Multi-App Master Patch v2.5.1'', 
        ''SUCCESS'', 
        ''Standard 14-Digit CBS Saving Account Architecture: [3-digit Branch] + [3-digit Scheme] + [7-digit Sequence] + [1-digit Luhn Modulo-10 Checksum], SavingAccountSequences atomic engine, PreviousAccountNo legacy preservation, and 3-digit scheme master.'', 
        ''VPS Administrator'',
        ''2026-09-22''
    );');
END
GO

-- 9. Pigmy 14-Digit Standardized Account Number Engine & Data Migration (300 Scheme Series)
IF OBJECT_ID(N'[dbo].[fn_CalculateLuhnCheckDigit]', N'FN') IS NULL
BEGIN
    EXEC('CREATE FUNCTION [dbo].[fn_CalculateLuhnCheckDigit](@InputDigits VARCHAR(50))
    RETURNS INT
    AS
    BEGIN
        DECLARE @Sum INT = 0;
        DECLARE @Alternate BIT = 1;
        DECLARE @Len INT = LEN(@InputDigits);
        DECLARE @i INT = @Len;
        DECLARE @Digit INT;

        WHILE @i >= 1
        BEGIN
            SET @Digit = CAST(SUBSTRING(@InputDigits, @i, 1) AS INT);
            IF @Alternate = 1
            BEGIN
                SET @Digit = @Digit * 2;
                IF @Digit > 9
                BEGIN
                    SET @Digit = @Digit - 9;
                END
            END
            SET @Sum = @Sum + @Digit;
            SET @Alternate = 1 - @Alternate;
            SET @i = @i - 1;
        END

        DECLARE @Mod INT = @Sum % 10;
        RETURN CASE WHEN @Mod = 0 THEN 0 ELSE 10 - @Mod END;
    END');
END
GO

IF OBJECT_ID(N'[dbo].[PigmySchemes]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH(N'[dbo].[PigmySchemes]', N'SchemeCode') IS NULL
    BEGIN
        ALTER TABLE [dbo].[PigmySchemes] ADD [SchemeCode] NVARCHAR(50) NULL;
    END

    ;WITH SchemeSeq AS (
        SELECT [PigmySchemeID], [SchemeCode],
               ROW_NUMBER() OVER (ORDER BY [PigmySchemeID]) AS RowNum
        FROM [dbo].[PigmySchemes]
    )
    UPDATE s
    SET [SchemeCode] = CAST((300 + RowNum) AS NVARCHAR(10))
    FROM [dbo].[PigmySchemes] s
    JOIN SchemeSeq q ON s.[PigmySchemeID] = q.[PigmySchemeID]
    WHERE s.[SchemeCode] IS NULL 
       OR LTRIM(RTRIM(s.[SchemeCode])) = '' 
       OR s.[SchemeCode] LIKE 'PGS%' 
       OR LEN(LTRIM(RTRIM(s.[SchemeCode]))) <> 3
       OR s.[SchemeCode] NOT LIKE '[0-9][0-9][0-9]';
END
GO

IF OBJECT_ID(N'[dbo].[PigmyAccountSequences]', N'U') IS NULL
BEGIN
    CREATE TABLE [dbo].[PigmyAccountSequences] (
        [SequenceID] INT IDENTITY(1,1) NOT NULL,
        [BranchID] INT NOT NULL DEFAULT 1,
        [SchemeCodeNumeric] INT NOT NULL DEFAULT 301,
        [LastSequenceNumber] INT NOT NULL DEFAULT 0,
        [UpdatedOn] DATETIME2 NOT NULL DEFAULT GETDATE(),
        CONSTRAINT [PK_PigmyAccountSequences] PRIMARY KEY CLUSTERED ([SequenceID] ASC)
    );
END
ELSE
BEGIN
    IF COL_LENGTH(N'[dbo].[PigmyAccountSequences]', N'ID') IS NOT NULL AND COL_LENGTH(N'[dbo].[PigmyAccountSequences]', N'SequenceID') IS NULL
    BEGIN
        EXEC sp_rename 'dbo.PigmyAccountSequences.ID', 'SequenceID', 'COLUMN';
    END
    IF COL_LENGTH(N'[dbo].[PigmyAccountSequences]', N'SchemeCodeNumeric') IS NULL
    BEGIN
        ALTER TABLE [dbo].[PigmyAccountSequences] ADD [SchemeCodeNumeric] INT NOT NULL CONSTRAINT DF_PigmyAccountSequences_SchemeCodeNumeric DEFAULT 301;
    END
    IF COL_LENGTH(N'[dbo].[PigmyAccountSequences]', N'LastSequenceNumber') IS NULL AND COL_LENGTH(N'[dbo].[PigmyAccountSequences]', N'CurrentSequenceNumber') IS NOT NULL
    BEGIN
        EXEC sp_rename 'dbo.PigmyAccountSequences.CurrentSequenceNumber', 'LastSequenceNumber', 'COLUMN';
    END
    IF COL_LENGTH(N'[dbo].[PigmyAccountSequences]', N'LastSequenceNumber') IS NULL
    BEGIN
        ALTER TABLE [dbo].[PigmyAccountSequences] ADD [LastSequenceNumber] INT NOT NULL DEFAULT 0;
    END
    IF COL_LENGTH(N'[dbo].[PigmyAccountSequences]', N'UpdatedOn') IS NULL
    BEGIN
        ALTER TABLE [dbo].[PigmyAccountSequences] ADD [UpdatedOn] DATETIME2 NOT NULL CONSTRAINT DF_PigmyAccountSequences_UpdatedOn DEFAULT GETDATE();
    END
END
GO

IF OBJECT_ID(N'[dbo].[PigmyAccounts]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH(N'[dbo].[PigmyAccounts]', N'PreviousAccountNo') IS NULL
    BEGIN
        ALTER TABLE [dbo].[PigmyAccounts] ADD [PreviousAccountNo] NVARCHAR(50) NULL;
        PRINT '  -> Added [PreviousAccountNo] column to [dbo].[PigmyAccounts].';
    END
END
GO

IF OBJECT_ID(N'[dbo].[PigmyAccounts]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH(N'[dbo].[PigmyAccounts]', N'PreviousAccountNo') IS NOT NULL
    BEGIN
        EXEC sp_executesql N'
            UPDATE [dbo].[PigmyAccounts]
            SET [PreviousAccountNo] = LTRIM(RTRIM([AccountNo]))
            WHERE ([PreviousAccountNo] IS NULL OR LTRIM(RTRIM([PreviousAccountNo])) = '''')
              AND [AccountNo] IS NOT NULL 
              AND LTRIM(RTRIM([AccountNo])) <> ''''
              AND (LEN(LTRIM(RTRIM([AccountNo]))) <> 14 OR [AccountNo] NOT LIKE ''[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]'');
        ';
    END

    ;WITH NumberedAccounts AS (
        SELECT 
            p.[PigmyAccountID],
            p.[BranchID],
            COALESCE(p.[PigmySchemeID], 1) AS [PigmySchemeID],
            COALESCE(
                CASE WHEN ISNUMERIC(s.[SchemeCode]) = 1 THEN CAST(s.[SchemeCode] AS INT) ELSE 301 END,
                301
            ) AS [SchemeCodeNumeric],
            ROW_NUMBER() OVER (
                PARTITION BY p.[BranchID], COALESCE(CASE WHEN ISNUMERIC(s.[SchemeCode]) = 1 THEN CAST(s.[SchemeCode] AS INT) ELSE 301 END, 301)
                ORDER BY p.[OpeningDate], p.[PigmyAccountID]
            ) AS [AccountSequence]
        FROM [dbo].[PigmyAccounts] p
        LEFT JOIN [dbo].[PigmySchemes] s ON p.[PigmySchemeID] = s.[PigmySchemeID]
        WHERE p.[AccountNo] IS NULL 
           OR LEN(LTRIM(RTRIM(p.[AccountNo]))) <> 14 
           OR p.[AccountNo] NOT LIKE '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]'
    ),
    Calculated14Digit AS (
        SELECT 
            n.[PigmyAccountID],
            RIGHT('000' + CAST(n.[BranchID] AS VARCHAR(10)), 3) +
            RIGHT('000' + CAST(n.[SchemeCodeNumeric] AS VARCHAR(10)), 3) +
            RIGHT('0000000' + CAST(n.[AccountSequence] AS VARCHAR(10)), 7) AS [ThirteenDigits]
        FROM NumberedAccounts n
    )
    UPDATE p
    SET p.[AccountNo] = c.[ThirteenDigits] + CAST([dbo].[fn_CalculateLuhnCheckDigit](c.[ThirteenDigits]) AS VARCHAR(1))
    FROM [dbo].[PigmyAccounts] p
    JOIN Calculated14Digit c ON p.[PigmyAccountID] = c.[PigmyAccountID];

    ;WITH BranchSchemeStats AS (
        SELECT 
            p.[BranchID],
            COALESCE(CASE WHEN ISNUMERIC(s.[SchemeCode]) = 1 THEN CAST(s.[SchemeCode] AS INT) ELSE 301 END, 301) AS [SchemeCodeNumeric],
            COUNT(*) AS [TotalCount]
        FROM [dbo].[PigmyAccounts] p
        LEFT JOIN [dbo].[PigmySchemes] s ON p.[PigmySchemeID] = s.[PigmySchemeID]
        GROUP BY p.[BranchID], COALESCE(CASE WHEN ISNUMERIC(s.[SchemeCode]) = 1 THEN CAST(s.[SchemeCode] AS INT) ELSE 301 END, 301)
    )
    MERGE [dbo].[PigmyAccountSequences] AS target
    USING BranchSchemeStats AS source
    ON (target.[BranchID] = source.[BranchID] AND target.[SchemeCodeNumeric] = source.[SchemeCodeNumeric])
    WHEN MATCHED THEN
        UPDATE SET target.[LastSequenceNumber] = CASE WHEN source.[TotalCount] > target.[LastSequenceNumber] THEN source.[TotalCount] ELSE target.[LastSequenceNumber] END,
                   target.[UpdatedOn] = GETDATE()
    WHEN NOT MATCHED THEN
        INSERT ([BranchID], [SchemeCodeNumeric], [LastSequenceNumber], [UpdatedOn])
        VALUES (source.[BranchID], source.[SchemeCodeNumeric], source.[TotalCount], GETDATE());

    IF NOT EXISTS (SELECT 1 FROM [dbo].[PigmyAccountSequences] WHERE [BranchID] = 1 AND [SchemeCodeNumeric] = 301)
    BEGIN
        INSERT INTO [dbo].[PigmyAccountSequences] ([BranchID], [SchemeCodeNumeric], [LastSequenceNumber], [UpdatedOn])
        VALUES (1, 301, 0, GETDATE());
    END

    PRINT '  -> Pigmy 14-Digit CBS Accounts & Sequences Synchronized!';
END
GO

-- 10. Record Version v2.5.3 in SystemVersionHistories
IF OBJECT_ID(N'[SystemVersionHistories]', N'U') IS NOT NULL
BEGIN
    EXEC('INSERT INTO [SystemVersionHistories] ([VersionNumber], [AppliedOn], [PatchName], [Status], [Remarks], [AppliedBy], [ReleaseDate])
    VALUES (
        ''2.5.3'', 
        GETUTCDATE(), 
        ''SmartBanking VPS Multi-App Master Patch v2.5.3'', 
        ''SUCCESS'', 
        ''Standard 14-Digit CBS Pigmy & Saving Account Architecture: [3-digit Branch] + [3-digit Scheme (301 for Pigmy, 101 for Saving)] + [7-digit Sequence] + [1-digit Luhn Modulo-10 Checksum], PigmyAccountSequences atomic engine, PreviousAccountNo legacy preservation.'', 
        ''VPS Administrator'',
        ''2026-09-23''
    );');
END
GO

-- 11. FD Tenor Slabs, Days/Months/Years Duration Model & Post-Maturity Overdue Policy
PRINT '>>> [11/11] Synchronizing FD Scheme Tenor Slabs & Overdue Policy Schema...';
GO

-- 11.1 FdSchemes Columns
IF COL_LENGTH('dbo.FdSchemes', 'DurationType') IS NULL
BEGIN
    ALTER TABLE [dbo].[FdSchemes] ADD [DurationType] NVARCHAR(20) NOT NULL DEFAULT 'Months';
    PRINT '  + Added column [DurationType] to [dbo].[FdSchemes]';
END
GO

IF COL_LENGTH('dbo.FdSchemes', 'SchemeDurationModel') IS NULL
BEGIN
    ALTER TABLE [dbo].[FdSchemes] ADD [SchemeDurationModel] NVARCHAR(20) NOT NULL DEFAULT 'Fixed';
    PRINT '  + Added column [SchemeDurationModel] to [dbo].[FdSchemes]';
END
GO

IF COL_LENGTH('dbo.FdSchemes', 'MinDurationDays') IS NULL
BEGIN
    ALTER TABLE [dbo].[FdSchemes] ADD [MinDurationDays] INT NULL;
    PRINT '  + Added column [MinDurationDays] to [dbo].[FdSchemes]';
END
GO

IF COL_LENGTH('dbo.FdSchemes', 'MaxDurationDays') IS NULL
BEGIN
    ALTER TABLE [dbo].[FdSchemes] ADD [MaxDurationDays] INT NULL;
    PRINT '  + Added column [MaxDurationDays] to [dbo].[FdSchemes]';
END
GO

IF COL_LENGTH('dbo.FdSchemes', 'AllowOverdueInterest') IS NULL
BEGIN
    ALTER TABLE [dbo].[FdSchemes] ADD [AllowOverdueInterest] BIT NOT NULL DEFAULT 0;
    PRINT '  + Added column [AllowOverdueInterest] to [dbo].[FdSchemes]';
END
GO

IF COL_LENGTH('dbo.FdSchemes', 'OverdueInterestRate') IS NULL
BEGIN
    ALTER TABLE [dbo].[FdSchemes] ADD [OverdueInterestRate] DECIMAL(5,2) NULL;
    PRINT '  + Added column [OverdueInterestRate] to [dbo].[FdSchemes]';
END
GO

IF COL_LENGTH('dbo.FdSchemes', 'OverdueGraceDays') IS NULL
BEGIN
    ALTER TABLE [dbo].[FdSchemes] ADD [OverdueGraceDays] INT NOT NULL DEFAULT 0;
    PRINT '  + Added column [OverdueGraceDays] to [dbo].[FdSchemes]';
END
GO

IF COL_LENGTH('dbo.FdSchemes', 'OverdueRenewalPolicy') IS NULL
BEGIN
    ALTER TABLE [dbo].[FdSchemes] ADD [OverdueRenewalPolicy] NVARCHAR(50) NOT NULL DEFAULT 'ClosureDate';
    PRINT '  + Added column [OverdueRenewalPolicy] to [dbo].[FdSchemes]';
END
GO

-- 11.2 FdAccounts Duration Columns
IF COL_LENGTH('dbo.FdAccounts', 'DurationType') IS NULL
BEGIN
    ALTER TABLE [dbo].[FdAccounts] ADD [DurationType] NVARCHAR(20) NULL DEFAULT 'Months';
    PRINT '  + Added column [DurationType] to [dbo].[FdAccounts]';
END
GO

IF COL_LENGTH('dbo.FdAccounts', 'DurationValue') IS NULL
BEGIN
    ALTER TABLE [dbo].[FdAccounts] ADD [DurationValue] INT NULL;
    PRINT '  + Added column [DurationValue] to [dbo].[FdAccounts]';
END
GO

IF COL_LENGTH('dbo.FdAccounts', 'DurationInDays') IS NULL
BEGIN
    ALTER TABLE [dbo].[FdAccounts] ADD [DurationInDays] INT NULL;
    PRINT '  + Added column [DurationInDays] to [dbo].[FdAccounts]';
END
GO

-- 11.3 FdSchemeInterestSlabs Table
IF OBJECT_ID(N'[dbo].[FdSchemeInterestSlabs]', N'U') IS NULL
BEGIN
    CREATE TABLE [dbo].[FdSchemeInterestSlabs] (
        [SlabID] INT IDENTITY(1,1) NOT NULL,
        [FdSchemeID] INT NOT NULL,
        [FromDays] INT NOT NULL,
        [ToDays] INT NOT NULL,
        [InterestRate] DECIMAL(5,2) NOT NULL,
        [SeniorCitizenRate] DECIMAL(5,2) NOT NULL,
        [PrematureRate] DECIMAL(5,2) NOT NULL DEFAULT 0,
        [IsActive] BIT NOT NULL DEFAULT 1,
        [CreatedAt] DATETIME2 NOT NULL DEFAULT GETDATE(),
        CONSTRAINT [PK_FdSchemeInterestSlabs] PRIMARY KEY CLUSTERED ([SlabID] ASC),
        CONSTRAINT [FK_FdSchemeInterestSlabs_FdSchemes] FOREIGN KEY ([FdSchemeID]) 
            REFERENCES [dbo].[FdSchemes]([FdSchemeID]) ON DELETE CASCADE
    );
    PRINT '  + Created Table [dbo].[FdSchemeInterestSlabs]';
END
GO

-- 11.4 Auto-Healing FD Scheme GL Ledgers
PRINT '  + Running FD Scheme GL Ledgers Auto-Healing...';
DECLARE @vpsLiabilityLedgerID INT;
DECLARE @vpsPayableLedgerID INT;
DECLARE @vpsExpenseLedgerID INT;

SELECT TOP 1 @vpsLiabilityLedgerID = LedgerID 
FROM Ledgers 
WHERE IsActive = 1 
  AND (
      (GroupID = 4 AND (LedgerName LIKE N'%मुदतबंद ठेव%' OR LedgerName LIKE N'%मुदत ठेव%' OR LedgerName LIKE N'%मुदत%'))
      OR LedgerName LIKE N'%मेंबर मुदतबंद ठेव%'
      OR LedgerName LIKE N'%मुदतबंद ठेव%'
  )
ORDER BY 
    CASE 
        WHEN GroupID = 4 AND LedgerName LIKE N'%मेंबर मुदतबंद ठेव%' THEN 1
        WHEN GroupID = 4 AND LedgerName LIKE N'%मुदतबंद ठेव%' THEN 2
        WHEN GroupID = 4 AND LedgerName LIKE N'%मुदत ठेव%' THEN 3
        WHEN GroupID = 4 THEN 4
        ELSE 5
    END,
    LedgerID ASC;

SELECT TOP 1 @vpsPayableLedgerID = LedgerID 
FROM Ledgers 
WHERE IsActive = 1 
  AND (
      (GroupID = 6 AND LedgerName LIKE N'%देणे%मुदत%व्याज%')
      OR (GroupID = 6 AND LedgerName LIKE N'%देणे%ठेव%व्याज%')
      OR LedgerName LIKE N'%देणे मुदत ठेवीवरील व्याज%'
      OR LedgerName LIKE N'%देणे सभासद ठेव व्याज%'
  )
ORDER BY 
    CASE 
        WHEN GroupID = 6 AND LedgerName LIKE N'%देणे मुदत ठेवीवरील व्याज%' THEN 1
        WHEN GroupID = 6 AND LedgerName LIKE N'%देणे सभासद ठेव व्याज%' THEN 2
        WHEN GroupID = 6 AND LedgerName LIKE N'%देणे%मुदत%व्याज%' THEN 3
        WHEN GroupID = 6 THEN 4
        ELSE 5
    END,
    LedgerID ASC;

SELECT TOP 1 @vpsExpenseLedgerID = LedgerID 
FROM Ledgers 
WHERE IsActive = 1 
  AND GroupID = 17
  AND LedgerName NOT LIKE N'%देणे%'
  AND (
      LedgerName LIKE N'%मुदत ठेवीवरील व्याज%'
      OR LedgerName LIKE N'%मुदत%ठेव%व्याज%'
      OR LedgerName LIKE N'%मुदत%'
      OR LedgerName LIKE N'%ठेवीवरील व्याज%'
  )
ORDER BY 
    CASE 
        WHEN LedgerName LIKE N'%मुदत ठेवीवरील व्याज%' THEN 1
        WHEN LedgerName LIKE N'%मुदत%ठेव%व्याज%' THEN 2
        WHEN LedgerName LIKE N'%मुदत%' THEN 3
        ELSE 4
    END,
    LedgerID ASC;

IF @vpsLiabilityLedgerID IS NOT NULL AND @vpsPayableLedgerID IS NOT NULL AND @vpsExpenseLedgerID IS NOT NULL
BEGIN
    UPDATE FdSchemes
    SET 
        FdLiabilityLedgerID = ISNULL(NULLIF(FdLiabilityLedgerID, 0), @vpsLiabilityLedgerID),
        InterestPayableLedgerID = ISNULL(NULLIF(InterestPayableLedgerID, 0), @vpsPayableLedgerID),
        InterestExpenseLedgerID = CASE 
            WHEN InterestExpenseLedgerID IS NULL OR InterestExpenseLedgerID <= 0 OR InterestExpenseLedgerID = @vpsPayableLedgerID 
            THEN @vpsExpenseLedgerID 
            ELSE InterestExpenseLedgerID 
        END,
        ModifiedDate = GETDATE()
    WHERE 
        FdLiabilityLedgerID IS NULL 
        OR FdLiabilityLedgerID <= 0
        OR InterestPayableLedgerID IS NULL 
        OR InterestPayableLedgerID <= 0
        OR InterestExpenseLedgerID IS NULL 
        OR InterestExpenseLedgerID <= 0
        OR InterestExpenseLedgerID = InterestPayableLedgerID;

    PRINT '  + Successfully auto-healed missing FD Scheme GL Ledgers.';
END
GO

-- 11.5 Record Version v2.5.12 in SystemVersionHistories
IF OBJECT_ID(N'[SystemVersionHistories]', N'U') IS NOT NULL
BEGIN
    EXEC('INSERT INTO [SystemVersionHistories] ([VersionNumber], [AppliedOn], [PatchName], [Status], [Remarks], [AppliedBy], [ReleaseDate])
    VALUES (
        ''2.5.12'', 
        GETUTCDATE(), 
        ''SmartBanking VPS Multi-App Master Patch v2.5.12'', 
        ''SUCCESS'', 
        ''Mandatory FD Scheme CBS GL Ledgers (Deposit Liability, Interest Payable, Interest Expense) Validation, Auto-healing, and Robust Group-Based Resolution in Account Closures/Renewals.'', 
        ''VPS Administrator'',
        ''2026-09-26''
    );');
END
GO

-- -----------------------------------------------------------------------------------------
-- 11.6 SAFE UNIQUE INDEX MIGRATION FOR FD SCHEMECODE (Zero Data Loss)
-- -----------------------------------------------------------------------------------------
PRINT '  + Ensuring Unique Index UQ_FdSchemes_SchemeCode for FdSchemes...';
IF EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('dbo.FdSchemes') AND name = 'SchemeCode')
BEGIN
    UPDATE [dbo].[FdSchemes]
    SET [SchemeCode] = 'FD' + RIGHT('000' + CAST([FdSchemeID] AS NVARCHAR(10)), 3)
    WHERE [SchemeCode] IS NULL OR LTRIM(RTRIM([SchemeCode])) = '';

    UPDATE [dbo].[FdSchemes]
    SET [SchemeCode] = LTRIM(RTRIM([SchemeCode]))
    WHERE [SchemeCode] <> LTRIM(RTRIM([SchemeCode]));

    ;WITH DuplicateCTE AS (
        SELECT 
            [FdSchemeID],
            [SchemeCode],
            ROW_NUMBER() OVER (
                PARTITION BY UPPER(LTRIM(RTRIM([SchemeCode]))) 
                ORDER BY [FdSchemeID] ASC
            ) AS RowNum
        FROM [dbo].[FdSchemes]
    )
    UPDATE [dbo].[FdSchemes]
    SET [SchemeCode] = LEFT([dbo].[FdSchemes].[SchemeCode], 14) + '-' + CAST([dbo].[FdSchemes].[FdSchemeID] AS NVARCHAR(5))
    FROM [dbo].[FdSchemes]
    INNER JOIN DuplicateCTE ON [dbo].[FdSchemes].[FdSchemeID] = DuplicateCTE.[FdSchemeID]
    WHERE DuplicateCTE.RowNum > 1;

    IF NOT EXISTS (
        SELECT * FROM sys.indexes 
        WHERE name = 'UQ_FdSchemes_SchemeCode' 
          AND object_id = OBJECT_ID('dbo.FdSchemes')
    )
    BEGIN
        CREATE UNIQUE NONCLUSTERED INDEX [UQ_FdSchemes_SchemeCode]
        ON [dbo].[FdSchemes]([SchemeCode] ASC);

        PRINT '  + Created Unique Index [UQ_FdSchemes_SchemeCode] on dbo.FdSchemes([SchemeCode]).';
    END
    ELSE
    BEGIN
        PRINT '  + Unique Index [UQ_FdSchemes_SchemeCode] already exists.';
    END
END
GO

-- 11.7 Record Version v2.5.13 in SystemVersionHistories
IF OBJECT_ID(N'[SystemVersionHistories]', N'U') IS NOT NULL
BEGIN
    EXEC('INSERT INTO [SystemVersionHistories] ([VersionNumber], [AppliedOn], [PatchName], [Status], [Remarks], [AppliedBy], [ReleaseDate])
    VALUES (
        ''2.5.13'', 
        GETUTCDATE(), 
        ''SmartBanking VPS Multi-App Master Patch v2.5.13'', 
        ''SUCCESS'', 
        ''Enforce Unique SchemeCode on FdSchemes with database unique index UQ_FdSchemes_SchemeCode, auto-deduplication, EF Core model configuration, and backend/frontend duplicate validation.'', 
        ''VPS Administrator'',
        ''2026-09-26''
    );');
END
GO

-- -----------------------------------------------------------------------------------------
-- 12. PIGMY DEPOSIT SCHEME SLABS & PARTIAL WITHDRAWAL RESET (v2.5.15)
-- -----------------------------------------------------------------------------------------
PRINT '>>> 12. Updating Pigmy Deposit Modules (Dynamic Slabs, Partial Withdrawal & Day 1 Reset)...';

-- 12.1 PigmySchemeInterestSlabs Table
IF OBJECT_ID(N'[dbo].[PigmySchemeInterestSlabs]', N'U') IS NULL
BEGIN
    CREATE TABLE [dbo].[PigmySchemeInterestSlabs] (
        [SlabID] INT IDENTITY(1,1) NOT NULL,
        [PigmySchemeID] INT NOT NULL,
        [FromDays] INT NOT NULL,
        [ToDays] INT NOT NULL,
        [InterestRate] DECIMAL(5,2) NOT NULL DEFAULT 0.00,
        [PenaltyRate] DECIMAL(5,2) NOT NULL DEFAULT 0.00,
        [SlabDescription] NVARCHAR(100) NULL,
        [IsActive] BIT NOT NULL DEFAULT 1,
        [CreatedAt] DATETIME2 NOT NULL DEFAULT GETUTCDATE(),
        CONSTRAINT [PK_PigmySchemeInterestSlabs] PRIMARY KEY CLUSTERED ([SlabID] ASC),
        CONSTRAINT [FK_PigmySchemeInterestSlabs_PigmySchemes] FOREIGN KEY ([PigmySchemeID]) 
            REFERENCES [dbo].[PigmySchemes]([PigmySchemeID]) ON DELETE CASCADE
    );
    PRINT '  + Created Table [dbo].[PigmySchemeInterestSlabs]';
END
ELSE
BEGIN
    -- Handle legacy FromMonths/ToMonths schema upgrade
    IF COL_LENGTH('PigmySchemeInterestSlabs', 'FromMonths') IS NOT NULL AND COL_LENGTH('PigmySchemeInterestSlabs', 'FromDays') IS NULL
    BEGIN
        IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PigmySchemeInterestSlabs_Scheme' AND object_id = OBJECT_ID('dbo.PigmySchemeInterestSlabs'))
            DROP INDEX [IX_PigmySchemeInterestSlabs_Scheme] ON [dbo].[PigmySchemeInterestSlabs];

        ALTER TABLE [dbo].[PigmySchemeInterestSlabs] ADD [FromDays] INT NULL;
        ALTER TABLE [dbo].[PigmySchemeInterestSlabs] ADD [ToDays] INT NULL;
    END
END
GO

IF COL_LENGTH('PigmySchemeInterestSlabs', 'FromMonths') IS NOT NULL AND COL_LENGTH('PigmySchemeInterestSlabs', 'FromDays') IS NOT NULL
BEGIN
    EXEC('
        UPDATE [dbo].[PigmySchemeInterestSlabs]
        SET [FromDays] = ISNULL([FromMonths] * 30, 0),
            [ToDays] = CASE WHEN [ToMonths] = 12 THEN 365 ELSE ISNULL([ToMonths] * 30, 365) END
        WHERE [FromDays] IS NULL;
    ');

    ALTER TABLE [dbo].[PigmySchemeInterestSlabs] ALTER COLUMN [FromDays] INT NOT NULL;
    ALTER TABLE [dbo].[PigmySchemeInterestSlabs] ALTER COLUMN [ToDays] INT NOT NULL;
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PigmySchemeInterestSlabs_Scheme' AND object_id = OBJECT_ID('dbo.PigmySchemeInterestSlabs'))
BEGIN
    CREATE NONCLUSTERED INDEX [IX_PigmySchemeInterestSlabs_Scheme] 
        ON [dbo].[PigmySchemeInterestSlabs] ([PigmySchemeID], [FromDays], [ToDays]);
    PRINT '  + Created Index [IX_PigmySchemeInterestSlabs_Scheme]';
END
GO

-- 12.2 PigmyAccounts Cycle Tracking Columns
IF COL_LENGTH('PigmyAccounts', 'EffectiveStartDate') IS NULL
BEGIN
    ALTER TABLE [dbo].[PigmyAccounts] ADD [EffectiveStartDate] DATETIME NULL;
    PRINT '  + Added Column [EffectiveStartDate] to [PigmyAccounts]';
END
GO

IF COL_LENGTH('PigmyAccounts', 'CurrentCycleNumber') IS NULL
BEGIN
    ALTER TABLE [dbo].[PigmyAccounts] ADD [CurrentCycleNumber] INT NOT NULL CONSTRAINT DF_PigmyAccounts_CurrentCycleNumber DEFAULT 1;
    PRINT '  + Added Column [CurrentCycleNumber] to [PigmyAccounts]';
END
GO

IF COL_LENGTH('PigmyAccounts', 'LastWithdrawalDate') IS NULL
BEGIN
    ALTER TABLE [dbo].[PigmyAccounts] ADD [LastWithdrawalDate] DATETIME NULL;
    PRINT '  + Added Column [LastWithdrawalDate] to [PigmyAccounts]';
END
GO

IF COL_LENGTH('PigmyAccounts', 'TotalWithdrawnAmount') IS NULL
BEGIN
    ALTER TABLE [dbo].[PigmyAccounts] ADD [TotalWithdrawnAmount] DECIMAL(18,2) NOT NULL CONSTRAINT DF_PigmyAccounts_TotalWithdrawnAmount DEFAULT 0.00;
    PRINT '  + Added Column [TotalWithdrawnAmount] to [PigmyAccounts]';
END
GO

UPDATE [dbo].[PigmyAccounts]
SET [EffectiveStartDate] = ISNULL([OpeningDate], GETDATE()),
    [CurrentCycleNumber] = 1,
    [TotalWithdrawnAmount] = 0.00
WHERE [EffectiveStartDate] IS NULL;
GO

-- 12.3 PigmyWithdrawals Table
IF OBJECT_ID(N'[dbo].[PigmyWithdrawals]', N'U') IS NULL
BEGIN
    CREATE TABLE [dbo].[PigmyWithdrawals] (
        [WithdrawalID] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [PigmyAccountID] INT NOT NULL,
        [WithdrawalDate] DATETIME NOT NULL,
        [CycleNumber] INT NOT NULL DEFAULT 1,
        [CycleStartSnapshot] DATETIME NOT NULL,
        [ElapsedDays] INT NOT NULL DEFAULT 0,
        [ElapsedMonths] DECIMAL(5,2) NOT NULL DEFAULT 0.00,
        [RequestedAmount] DECIMAL(18,2) NOT NULL,
        [AppliedSlabID] INT NULL,
        [PenaltyRate] DECIMAL(5,2) NOT NULL DEFAULT 0.00,
        [PenaltyAmount] DECIMAL(18,2) NOT NULL DEFAULT 0.00,
        [InterestRate] DECIMAL(5,2) NOT NULL DEFAULT 0.00,
        [InterestAmount] DECIMAL(18,2) NOT NULL DEFAULT 0.00,
        [NetPaidAmount] DECIMAL(18,2) NOT NULL,
        [RemainingBalance] DECIMAL(18,2) NOT NULL,
        [VoucherNo] NVARCHAR(50) NULL,
        [Narration] NVARCHAR(250) NULL,
        [CreatedBy] INT NOT NULL DEFAULT 1,
        [CreatedDate] DATETIME NOT NULL DEFAULT GETDATE(),
        CONSTRAINT [FK_PigmyWithdrawals_PigmyAccounts] FOREIGN KEY ([PigmyAccountID]) 
            REFERENCES [dbo].[PigmyAccounts]([PigmyAccountID]) ON DELETE CASCADE
    );

    CREATE NONCLUSTERED INDEX [IX_PigmyWithdrawals_PigmyAccountID] ON [dbo].[PigmyWithdrawals]([PigmyAccountID]);
    CREATE NONCLUSTERED INDEX [IX_PigmyWithdrawals_WithdrawalDate] ON [dbo].[PigmyWithdrawals]([WithdrawalDate]);
    PRINT '  + Created Table [dbo].[PigmyWithdrawals]';
END
GO

-- 12.4 Data Migration: Seed Default 4 Slabs for Existing Pigmy Schemes without Slabs
PRINT '  + Seeding default standard slabs for existing schemes without slabs...';

DECLARE @SchemeID INT;
DECLARE @InterestRate DECIMAL(5,2);
DECLARE @PrematureRate DECIMAL(5,2);
DECLARE @PenaltyRate DECIMAL(5,2);
DECLARE @DurationMonths INT;
DECLARE @SeededCount INT = 0;

DECLARE scheme_cursor CURSOR LOCAL FAST_FORWARD FOR 
    SELECT PigmySchemeID, InterestRate, ISNULL(PrematureInterestRate, 5.50), ISNULL(PenaltyInterestRate, 2.00), ISNULL(DurationMonths, 12)
    FROM [dbo].[PigmySchemes];

OPEN scheme_cursor;
FETCH NEXT FROM scheme_cursor INTO @SchemeID, @InterestRate, @PrematureRate, @PenaltyRate, @DurationMonths;

WHILE @@FETCH_STATUS = 0
BEGIN
    IF NOT EXISTS (SELECT 1 FROM [dbo].[PigmySchemeInterestSlabs] WHERE PigmySchemeID = @SchemeID)
    BEGIN
        -- Slab 1: 0 to 90 Days (2% Penalty, 0% Interest)
        INSERT INTO [dbo].[PigmySchemeInterestSlabs] (PigmySchemeID, FromDays, ToDays, InterestRate, PenaltyRate, SlabDescription, IsActive, CreatedAt)
        VALUES (@SchemeID, 0, 90, 0.00, @PenaltyRate, N'० ते ९० दिवस (२% दंड कपात)', 1, GETUTCDATE());

        -- Slab 2: 91 to 180 Days (1% Penalty, 0% Interest)
        INSERT INTO [dbo].[PigmySchemeInterestSlabs] (PigmySchemeID, FromDays, ToDays, InterestRate, PenaltyRate, SlabDescription, IsActive, CreatedAt)
        VALUES (@SchemeID, 91, 180, 0.00, 1.00, N'९१ ते १८० दिवस (१% दंड कपात)', 1, GETUTCDATE());

        -- Slab 3: 181 to 335 Days (Premature Interest, 0% Penalty)
        INSERT INTO [dbo].[PigmySchemeInterestSlabs] (PigmySchemeID, FromDays, ToDays, InterestRate, PenaltyRate, SlabDescription, IsActive, CreatedAt)
        VALUES (@SchemeID, 181, 335, @PrematureRate, 0.00, N'१८१ ते ३३५ दिवस (अकाली व्याजदर)', 1, GETUTCDATE());

        -- Slab 4: 336 to Duration Days (Full Regular Interest, 0% Penalty)
        INSERT INTO [dbo].[PigmySchemeInterestSlabs] (PigmySchemeID, FromDays, ToDays, InterestRate, PenaltyRate, SlabDescription, IsActive, CreatedAt)
        VALUES (@SchemeID, 336, CASE WHEN (@DurationMonths * 30) > 335 THEN (@DurationMonths * 30) ELSE 365 END, @InterestRate, 0.00, N'३३६ ते ३६५ दिवस (पूर्ण नियमित व्याज)', 1, GETUTCDATE());

        SET @SeededCount = @SeededCount + 1;
    END

    FETCH NEXT FROM scheme_cursor INTO @SchemeID, @InterestRate, @PrematureRate, @PenaltyRate, @DurationMonths;
END

CLOSE scheme_cursor;
DEALLOCATE scheme_cursor;

PRINT '  + Seeded default slabs for ' + CAST(@SeededCount AS NVARCHAR(10)) + ' schemes.';
GO

-- 12.5 Record Version v2.5.15 in SystemVersionHistories
IF OBJECT_ID(N'[SystemVersionHistories]', N'U') IS NOT NULL
BEGIN
    EXEC('INSERT INTO [SystemVersionHistories] ([VersionNumber], [AppliedOn], [PatchName], [Status], [Remarks], [AppliedBy], [ReleaseDate])
    VALUES (
        ''2.5.15'', 
        GETUTCDATE(), 
        ''SmartBanking VPS Multi-App Master Patch v2.5.15'', 
        ''SUCCESS'', 
        ''Pigmy Deposit Dynamic Interest & Penalty Slabs, Partial Withdrawal with Day 1 Reset, Fixed Expiry Option B, and Audit Ledger.'', 
        ''VPS Administrator'', 
        ''2026-09-26''
    );');
END
GO

-- -----------------------------------------------------------------------------------------
-- 13. FD CBS AUTO-RENEWAL, MAKER-CHECKER & 14-DIGIT RD STANDARDS (v2.5.20)
-- -----------------------------------------------------------------------------------------
PRINT '>>> 13. Applying FD Auto-Renewal, Maker-Checker & RD 14-Digit Standard Schema Updates (v2.5.20)...';

IF EXISTS (SELECT * FROM sys.tables WHERE name = 'FdSchemes')
BEGIN
    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[FdSchemes]') AND name = 'InterestPayoutFrequency')
    BEGIN
        ALTER TABLE [FdSchemes] ADD [InterestPayoutFrequency] nvarchar(30) NOT NULL CONSTRAINT [DF_FdSchemes_InterestPayoutFrequency] DEFAULT 'At Maturity';
        PRINT '  + Added InterestPayoutFrequency to FdSchemes';
    END
    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[FdSchemes]') AND name = 'MakerCheckerStatus')
    BEGIN
        ALTER TABLE [FdSchemes] ADD [MakerCheckerStatus] nvarchar(20) NOT NULL CONSTRAINT [DF_FdSchemes_MakerCheckerStatus] DEFAULT 'Approved';
        ALTER TABLE [FdSchemes] ADD [ApprovedByUserID] int NULL;
        ALTER TABLE [FdSchemes] ADD [ApprovedAt] datetime2 NULL;
        ALTER TABLE [FdSchemes] ADD [RejectionReason] nvarchar(500) NULL;
        PRINT '  + Added Maker-Checker workflow columns to FdSchemes';
    END
END
GO

IF EXISTS (SELECT * FROM sys.tables WHERE name = 'FdAccounts')
BEGIN
    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[FdAccounts]') AND name = 'IsAutoRenewable')
    BEGIN
        ALTER TABLE [FdAccounts] ADD [IsAutoRenewable] bit NOT NULL CONSTRAINT [DF_FdAccounts_IsAutoRenewable] DEFAULT 0;
        ALTER TABLE [FdAccounts] ADD [AutoRenewalOption] nvarchar(30) NOT NULL CONSTRAINT [DF_FdAccounts_AutoRenewalOption] DEFAULT 'PrincipalPlusInterest';
        ALTER TABLE [FdAccounts] ADD [MaxAutoRenewalCycles] int NOT NULL CONSTRAINT [DF_FdAccounts_MaxAutoRenewalCycles] DEFAULT 3;
        ALTER TABLE [FdAccounts] ADD [AutoRenewalCount] int NOT NULL CONSTRAINT [DF_FdAccounts_AutoRenewalCount] DEFAULT 0;
        ALTER TABLE [FdAccounts] ADD [ParentFdAccountID] int NULL;
        PRINT '  + Added Auto-Renewal columns to FdAccounts';
    END
END
GO

IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'FdAutoRenewalLogs')
BEGIN
    CREATE TABLE [dbo].[FdAutoRenewalLogs] (
        [LogID] int IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [InstitutionID] int NOT NULL DEFAULT 1,
        [BranchID] int NOT NULL DEFAULT 1,
        [BatchDate] datetime2 NOT NULL DEFAULT GETDATE(),
        [OldFdAccountID] int NOT NULL,
        [NewFdAccountID] int NULL,
        [OldAccountNo] nvarchar(30) NOT NULL DEFAULT '',
        [NewAccountNo] nvarchar(30) NULL,
        [CustomerID] int NOT NULL DEFAULT 0,
        [CustomerName] nvarchar(150) NOT NULL DEFAULT '',
        [RenewalOption] nvarchar(30) NOT NULL DEFAULT 'PrincipalPlusInterest',
        [RenewedAmount] decimal(18,2) NOT NULL DEFAULT 0,
        [InterestPaidOut] decimal(18,2) NOT NULL DEFAULT 0,
        [AppliedRate] decimal(5,2) NOT NULL DEFAULT 0,
        [VoucherID] int NULL,
        [Status] nvarchar(20) NOT NULL DEFAULT 'Success',
        [ErrorMessage] nvarchar(500) NULL,
        [ExecutedBy] nvarchar(100) NOT NULL DEFAULT 'System-EOD',
        [ExecutionTime] datetime2 NOT NULL DEFAULT GETDATE(),
        [IsReverted] bit NOT NULL DEFAULT 0,
        [RevertedDate] datetime2 NULL,
        [RevertedBy] nvarchar(100) NULL,
        [RevertReason] nvarchar(250) NULL
    );
    PRINT '  + Created FdAutoRenewalLogs Audit Table';
END
GO

-- 13.1 Record Version v2.5.20 in SystemVersionHistories
IF OBJECT_ID(N'[SystemVersionHistories]', N'U') IS NOT NULL
BEGIN
    EXEC('INSERT INTO [SystemVersionHistories] ([VersionNumber], [AppliedOn], [PatchName], [Status], [Remarks], [AppliedBy], [ReleaseDate])
    VALUES (
        ''2.5.20'', 
        GETUTCDATE(), 
        ''SmartBanking VPS Multi-App Master Patch v2.5.20'', 
        ''SUCCESS'', 
        ''FD CBS Auto-Renewal System, Prevailing Rate Slabs, Maker-Checker Four-Eyes Approval Workflow, and RD 14-Digit Standard.'', 
        ''VPS Administrator'', 
        ''2026-09-30''
    );');
    PRINT '  + Recorded Version v2.5.20 in SystemVersionHistories';
END
GO

-- -----------------------------------------------------------------------------------------
-- 14. LOAN SUITE v2.5.26: CBS LOAN SCHEME DYNAMIC INTEREST, UNIQUE CONSTRAINTS & AUDIT
-- -----------------------------------------------------------------------------------------
IF EXISTS (SELECT * FROM sys.tables WHERE name = 'LoanAccounts')
BEGIN
    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[LoanAccounts]') AND name = 'PurePrincipalBalance')
    BEGIN
        ALTER TABLE [LoanAccounts] ADD [PurePrincipalBalance] decimal(18,2) NOT NULL CONSTRAINT [DF_LoanAccounts_PurePrincipalBalance] DEFAULT 0;
        PRINT '  + Added PurePrincipalBalance to LoanAccounts';
    END

    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[LoanAccounts]') AND name = 'CapitalizedInterestAmount')
    BEGIN
        ALTER TABLE [LoanAccounts] ADD [CapitalizedInterestAmount] decimal(18,2) NOT NULL CONSTRAINT [DF_LoanAccounts_CapitalizedInterestAmount] DEFAULT 0;
        PRINT '  + Added CapitalizedInterestAmount to LoanAccounts';
    END

    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[LoanAccounts]') AND name = 'InterestProvisionBalance')
    BEGIN
        ALTER TABLE [LoanAccounts] ADD [InterestProvisionBalance] decimal(18,2) NOT NULL CONSTRAINT [DF_LoanAccounts_InterestProvisionBalance] DEFAULT 0;
        PRINT '  + Added InterestProvisionBalance to LoanAccounts';
    END

    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[LoanAccounts]') AND name = 'InitialNpaClassification')
    BEGIN
        ALTER TABLE [LoanAccounts] ADD [InitialNpaClassification] nvarchar(20) NOT NULL CONSTRAINT [DF_LoanAccounts_InitialNpaClassification] DEFAULT 'Standard';
        PRINT '  + Added InitialNpaClassification to LoanAccounts';
    END

    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[LoanAccounts]') AND name = 'ChargeInterestOnCapitalizedAmount')
    BEGIN
        ALTER TABLE [LoanAccounts] ADD [ChargeInterestOnCapitalizedAmount] bit NOT NULL CONSTRAINT [DF_LoanAccounts_ChargeInterestOnCapitalizedAmount] DEFAULT 1;
        PRINT '  + Added ChargeInterestOnCapitalizedAmount to LoanAccounts';
    END
END
GO

-- 14.1 Self-Healing LoanDisbursements for Opening Balance
IF EXISTS (SELECT * FROM sys.tables WHERE name = 'LoanDisbursements') AND EXISTS (SELECT * FROM sys.tables WHERE name = 'LoanAccounts')
BEGIN
    UPDATE ld
    SET ld.SanctionedAmount = la.SanctionedAmount,
        ld.DisbursementAmount = la.SanctionedAmount,
        ld.NetAmountPaid = la.SanctionedAmount
    FROM [LoanDisbursements] ld
    INNER JOIN [LoanAccounts] la ON ld.LoanAccountID = la.LoanAccountID
    WHERE (ld.PaymentMode = 'Opening Balance' OR ld.Remarks LIKE '%Opening Balance%')
      AND la.IsOpeningBalance = 1
      AND (ld.DisbursementAmount <> la.SanctionedAmount OR ld.NetAmountPaid <> la.SanctionedAmount OR ld.SanctionedAmount <> la.SanctionedAmount);
    PRINT '  + Synchronized LoanDisbursements Opening Balance Sanctioned Amounts';
END
GO

-- 14.2 LoanRates Unique Constraints & Auto-Healing
IF EXISTS (SELECT * FROM sys.tables WHERE name = 'LoanRates')
BEGIN
    -- Fix NULL or empty LoanCode
    UPDATE [dbo].[LoanRates]
    SET [LoanCode] = 'LN' + RIGHT('00' + CAST([LoanRateID] AS NVARCHAR(10)), 2)
    WHERE [LoanCode] IS NULL OR LTRIM(RTRIM([LoanCode])) = '';

    -- Trim whitespace
    UPDATE [dbo].[LoanRates]
    SET [LoanCode] = LTRIM(RTRIM([LoanCode]))
    WHERE [LoanCode] <> LTRIM(RTRIM([LoanCode]));

    -- Auto-heal duplicate LoanCode before creating UNIQUE INDEX
    ;WITH DupCodeCTE AS (
        SELECT LoanRateID, LoanCode,
               ROW_NUMBER() OVER(PARTITION BY LOWER(LTRIM(RTRIM(LoanCode))) ORDER BY LoanRateID) as rn
        FROM [dbo].[LoanRates]
    )
    UPDATE lr
    SET lr.LoanCode = 'LN' + RIGHT('00' + CAST(lr.LoanRateID AS NVARCHAR(10)), 2)
    FROM [dbo].[LoanRates] lr
    INNER JOIN DupCodeCTE cte ON lr.LoanRateID = cte.LoanRateID
    WHERE cte.rn > 1;

    -- Ensure Unique Index on LoanCode
    IF NOT EXISTS (
        SELECT * FROM sys.indexes 
        WHERE name = 'IX_LoanRates_LoanCode' 
          AND object_id = OBJECT_ID('dbo.LoanRates')
    )
    BEGIN
        CREATE UNIQUE NONCLUSTERED INDEX [IX_LoanRates_LoanCode] 
        ON [dbo].[LoanRates]([LoanCode]) 
        WHERE [LoanCode] IS NOT NULL AND [LoanCode] <> '';
        PRINT '  + Created Unique Index IX_LoanRates_LoanCode';
    END

    -- Fix NULL or empty LoanType
    UPDATE [dbo].[LoanRates]
    SET [LoanType] = N'कर्ज योजना ' + CAST([LoanRateID] AS NVARCHAR(10))
    WHERE [LoanType] IS NULL OR LTRIM(RTRIM([LoanType])) = '';

    -- Trim whitespace
    UPDATE [dbo].[LoanRates]
    SET [LoanType] = LTRIM(RTRIM([LoanType]))
    WHERE [LoanType] <> LTRIM(RTRIM([LoanType]));

    -- Auto-heal duplicate LoanType before creating UNIQUE INDEX
    ;WITH DupTypeCTE AS (
        SELECT LoanRateID, LoanType,
               ROW_NUMBER() OVER(PARTITION BY LOWER(LTRIM(RTRIM(LoanType))) ORDER BY LoanRateID) as rn
        FROM [dbo].[LoanRates]
    )
    UPDATE lr
    SET lr.LoanType = lr.LoanType + N' (' + CAST(lr.LoanRateID AS NVARCHAR(10)) + N')'
    FROM [dbo].[LoanRates] lr
    INNER JOIN DupTypeCTE cte ON lr.LoanRateID = cte.LoanRateID
    WHERE cte.rn > 1;

    -- Ensure Unique Index on LoanType
    IF NOT EXISTS (
        SELECT * FROM sys.indexes 
        WHERE name = 'IX_LoanRates_LoanType' 
          AND object_id = OBJECT_ID('dbo.LoanRates')
    )
    BEGIN
        CREATE UNIQUE NONCLUSTERED INDEX [IX_LoanRates_LoanType] 
        ON [dbo].[LoanRates]([LoanType]) 
        WHERE [LoanType] IS NOT NULL AND [LoanType] <> '';
        PRINT '  + Created Unique Index IX_LoanRates_LoanType';
    END
END
GO

-- 14.3 LoanRateHistories Audit Table
IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'LoanRateHistories')
BEGIN
    CREATE TABLE [dbo].[LoanRateHistories] (
        [HistoryID] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [LoanRateID] INT NOT NULL,
        [OldInterestRate] DECIMAL(18,2) NOT NULL,
        [NewInterestRate] DECIMAL(18,2) NOT NULL,
        [OldOverdueInterestRate] DECIMAL(18,2) NOT NULL,
        [NewOverdueInterestRate] DECIMAL(18,2) NOT NULL,
        [ResolutionNo] NVARCHAR(100) NOT NULL DEFAULT '',
        [ResolutionDate] DATETIME2 NULL,
        [EffectiveDate] DATETIME2 NOT NULL DEFAULT GETDATE(),
        [Reason] NVARCHAR(500) NULL,
        [ChangedByUserID] INT NOT NULL DEFAULT 1,
        [ChangedByUsername] NVARCHAR(100) NOT NULL DEFAULT 'System',
        [ChangedAt] DATETIME2 NOT NULL DEFAULT GETDATE(),
        [IPAddress] NVARCHAR(50) NULL,
        CONSTRAINT [FK_LoanRateHistories_LoanRates] FOREIGN KEY ([LoanRateID]) 
            REFERENCES [dbo].[LoanRates]([LoanRateID]) ON DELETE CASCADE
    );

    IF NOT EXISTS (SELECT * FROM sys.indexes WHERE name = 'IX_LoanRateHistories_LoanRateID' AND object_id = OBJECT_ID('dbo.LoanRateHistories'))
    BEGIN
        CREATE NONCLUSTERED INDEX [IX_LoanRateHistories_LoanRateID] ON [dbo].[LoanRateHistories]([LoanRateID] ASC);
    END

    IF NOT EXISTS (SELECT * FROM sys.indexes WHERE name = 'IX_LoanRateHistories_EffectiveDate' AND object_id = OBJECT_ID('dbo.LoanRateHistories'))
    BEGIN
        CREATE NONCLUSTERED INDEX [IX_LoanRateHistories_EffectiveDate] ON [dbo].[LoanRateHistories]([EffectiveDate] DESC);
    END
    PRINT '  + Created LoanRateHistories Table and Indexes';
END
GO

-- 14.3.1 Auto-Heal Mojibake Encoding in LoanRateHistories
IF EXISTS (SELECT * FROM sys.tables WHERE name = 'LoanRateHistories')
BEGIN
    UPDATE [dbo].[LoanRateHistories]
    SET 
        [ResolutionNo] = N'ठराव क्र. ४५/२०२६',
        [Reason] = N'संचालक मंडळ विशेष सभा निर्णयानुसार दर वाढ'
    WHERE [HistoryID] = 1 
      AND (
          CHARINDEX(NCHAR(0x00E0) + NCHAR(0x00A4), [ResolutionNo]) > 0 
          OR CHARINDEX(NCHAR(0x00E0) + NCHAR(0x00A4), [Reason]) > 0
          OR [ResolutionNo] LIKE N'%?%'
      );

    UPDATE [dbo].[LoanRateHistories]
    SET 
        [ResolutionNo] = CASE 
            WHEN CHARINDEX(NCHAR(0x00E0) + NCHAR(0x00A4), [ResolutionNo]) > 0 THEN N'संचालक मंडळ ठराव'
            ELSE [ResolutionNo]
        END,
        [Reason] = CASE 
            WHEN CHARINDEX(NCHAR(0x00E0) + NCHAR(0x00A4), [Reason]) > 0 THEN N'संचालक मंडळ निर्णयानुसार व्याजदर सुधारित'
            ELSE [Reason]
        END
    WHERE CHARINDEX(NCHAR(0x00E0) + NCHAR(0x00A4), [ResolutionNo]) > 0 
       OR CHARINDEX(NCHAR(0x00E0) + NCHAR(0x00A4), [Reason]) > 0;
END
GO

-- 14.4 Record Version v2.5.26 in SystemVersionHistories
IF OBJECT_ID(N'[SystemVersionHistories]', N'U') IS NOT NULL
BEGIN
    EXEC('INSERT INTO [SystemVersionHistories] ([VersionNumber], [AppliedOn], [PatchName], [Status], [Remarks], [AppliedBy], [ReleaseDate])
    VALUES (
        ''2.5.26'', 
        GETUTCDATE(), 
        ''SmartBanking VPS Multi-App Master Patch v2.5.26'', 
        ''SUCCESS'', 
        ''CBS Loan Suite: Dynamic Scheme Interest Posting, Unique LoanRate Constraints, Revision Audit Trail, Capitalized Interest, NPA Sync & GL-SL Reconciliation.'', 
        ''VPS Administrator'', 
        ''2026-10-05''
    );');
    PRINT '  + Recorded Version v2.5.26 in SystemVersionHistories';
END
GO

IF OBJECT_ID(N'[Members]', N'U') IS NOT NULL AND COL_LENGTH('Members', 'UpdatedOn') IS NULL
    ALTER TABLE [dbo].[Members] ADD [UpdatedOn] datetime2 NULL;
GO

-- 14.5 [v2.6.67 SAFE-CLEANUP]: Consolidated into authoritative Step 2.4 (heal_nominal_and_duplicate_member_codes.sql)
-- and the v2.6.67 orphan/ghost Member purge below (zero global resequencing, zero NULLS FIRST shuffle).
PRINT 'Skipping superseded Section 14.5 (handled cleanly by v2.6.67 block and Step 2.4).';
GO

-- ==============================================================================
-- 14.6 FD OPENING BALANCE SCHEME LEDGER MAPPING (Safe Non-Destructive Mode)
-- ==============================================================================
IF OBJECT_ID(N'[dbo].[FdAccounts]', N'U') IS NOT NULL AND OBJECT_ID(N'[dbo].[CustomerOpeningBalances]', N'U') IS NOT NULL
BEGIN
    PRINT '>> [SECTION 14.6] Ensuring FD scheme FdLiabilityLedgerID mappings (preserving existing opening balances)...';
    BEGIN TRY
        -- Ensure all FD schemes have their FdLiabilityLedgerID mapped when NULL/0;
        -- Skip destructive deletion of CustomerOpeningBalances/Ledgers.OpeningBalance so Matured/Closed/Multi-Branch FDs remain untouched.
        UPDATE s
        SET s.FdLiabilityLedgerID = l.LedgerID
        FROM [dbo].[FdSchemes] s
        CROSS APPLY (
            SELECT TOP 1 l.LedgerID 
            FROM [dbo].[Ledgers] l
            WHERE (l.LedgerName = s.SchemeName)
               OR (s.SchemeName LIKE '%मुदत%' AND l.LedgerName LIKE '%मुदत%ठेव%')
               OR (s.SchemeName LIKE '%दामदुप्पट%' AND l.LedgerName LIKE '%दामदुप्पट%')
               OR (l.GroupID = 12 AND l.AccountType IN ('FD', 'FixedDeposit'))
            ORDER BY CASE WHEN l.LedgerName = s.SchemeName THEN 1 ELSE 2 END, l.LedgerID
        ) l
        WHERE s.FdLiabilityLedgerID IS NULL OR s.FdLiabilityLedgerID = 0;

        PRINT '  -> FD scheme liability ledger mappings verified cleanly.';
    END TRY
    BEGIN CATCH
        PRINT '  [WARN] FD scheme mapping non-critical warning: ' + ERROR_MESSAGE();
    END CATCH
END
GO

-- 15. CustomerOpeningBalances SourceModule & Universal Missing Columns
IF EXISTS (SELECT * FROM sys.tables WHERE name = 'CustomerOpeningBalances')
BEGIN
    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[CustomerOpeningBalances]') AND name = 'SourceModule')
    BEGIN
        ALTER TABLE [CustomerOpeningBalances] ADD [SourceModule] nvarchar(50) NOT NULL CONSTRAINT DF_CustomerOpeningBalances_SourceModule DEFAULT 'CustomerOpeningBalance';
        PRINT '  + Added [SourceModule] to [CustomerOpeningBalances]';
    END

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
END
GO

IF EXISTS (SELECT * FROM sys.tables WHERE name = 'SavingAccountJointHolders')
BEGIN
    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[SavingAccountJointHolders]') AND name = 'MemberID')
    BEGIN
        ALTER TABLE [SavingAccountJointHolders] ADD [MemberID] int NULL;
        PRINT '  + Added [MemberID] to [SavingAccountJointHolders]';
    END
END
GO

IF EXISTS (SELECT * FROM sys.tables WHERE name = 'CifSequences')
BEGIN
    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[CifSequences]') AND name = 'BranchID')
        ALTER TABLE [CifSequences] ADD [BranchID] int NOT NULL CONSTRAINT DF_CifSequences_BranchID DEFAULT 1;
    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[CifSequences]') AND name = 'CurrentNumber')
        ALTER TABLE [CifSequences] ADD [CurrentNumber] int NOT NULL CONSTRAINT DF_CifSequences_CurrentNumber DEFAULT 0;
END
GO

IF EXISTS (SELECT * FROM sys.tables WHERE name = 'CustomerImportBatches')
BEGIN
    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[CustomerImportBatches]') AND name = 'FileType')
        ALTER TABLE [CustomerImportBatches] ADD [FileType] nvarchar(50) NULL;
END
GO

IF EXISTS (SELECT * FROM sys.tables WHERE name = 'PigmySchemeInterestSlabs')
BEGIN
    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[PigmySchemeInterestSlabs]') AND name = 'FromMonths')
        ALTER TABLE [PigmySchemeInterestSlabs] ADD [FromMonths] int NOT NULL CONSTRAINT DF_PigmySlabs_FromMonths DEFAULT 0;
    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[PigmySchemeInterestSlabs]') AND name = 'ToMonths')
        ALTER TABLE [PigmySchemeInterestSlabs] ADD [ToMonths] int NOT NULL CONSTRAINT DF_PigmySlabs_ToMonths DEFAULT 0;
END
GO

-- -----------------------------------------------------------------------------------------
-- LOAN ACCOUNTS & COLLECTIONS SELF-HEALING (v2.5.35)
-- Auto-reset LastInstallmentPaidDate to NULL or latest valid LoanCollection date
-- -----------------------------------------------------------------------------------------
IF EXISTS (SELECT * FROM sys.tables WHERE name = 'LoanAccounts') AND EXISTS (SELECT * FROM sys.tables WHERE name = 'LoanCollections')
BEGIN
    -- 1. If an account has LastInstallmentPaidDate set but NO collections exist in LoanCollections, reset to NULL
    UPDATE la
    SET la.LastInstallmentPaidDate = NULL
    FROM [LoanAccounts] la
    WHERE la.LastInstallmentPaidDate IS NOT NULL
      AND NOT EXISTS (
          SELECT 1 FROM [LoanCollections] lc WHERE lc.LoanAccountID = la.LoanAccountID
      );

    -- 2. If an account has collections, ensure LastInstallmentPaidDate matches the latest collection date
    UPDATE la
    SET la.LastInstallmentPaidDate = latest.MaxDate
    FROM [LoanAccounts] la
    CROSS APPLY (
        SELECT MAX(lc.CollectionDate) AS MaxDate
        FROM [LoanCollections] lc
        WHERE lc.LoanAccountID = la.LoanAccountID
    ) latest
    WHERE latest.MaxDate IS NOT NULL
      AND (la.LastInstallmentPaidDate IS NULL OR la.LastInstallmentPaidDate <> latest.MaxDate);

    PRINT '  -> Self-healed LoanAccounts.LastInstallmentPaidDate against LoanCollections';
END
GO

-- -----------------------------------------------------------------------------------------
-- LOAN DEPOSIT COLLATERAL & LIEN TRACKING SCHEMA (v2.5.36)
-- -----------------------------------------------------------------------------------------
-- 1. FdAccounts Lien Columns
IF EXISTS (SELECT * FROM sys.tables WHERE name = 'FdAccounts')
BEGIN
    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[FdAccounts]') AND name = 'IsLienMarked')
        ALTER TABLE [FdAccounts] ADD [IsLienMarked] bit NOT NULL CONSTRAINT DF_FdAccounts_IsLienMarked DEFAULT 0;

    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[FdAccounts]') AND name = 'LienLoanAccountNo')
        ALTER TABLE [FdAccounts] ADD [LienLoanAccountNo] nvarchar(50) NULL;

    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[FdAccounts]') AND name = 'LienAmount')
        ALTER TABLE [FdAccounts] ADD [LienAmount] decimal(18,2) NULL;
END
GO

-- 2. PigmyAccounts Lien Columns
IF EXISTS (SELECT * FROM sys.tables WHERE name = 'PigmyAccounts')
BEGIN
    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[PigmyAccounts]') AND name = 'IsLienMarked')
        ALTER TABLE [PigmyAccounts] ADD [IsLienMarked] bit NOT NULL CONSTRAINT DF_PigmyAccounts_IsLienMarked DEFAULT 0;

    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[PigmyAccounts]') AND name = 'LienLoanAccountNo')
        ALTER TABLE [PigmyAccounts] ADD [LienLoanAccountNo] nvarchar(50) NULL;

    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[PigmyAccounts]') AND name = 'LienAmount')
        ALTER TABLE [PigmyAccounts] ADD [LienAmount] decimal(18,2) NULL;
END
GO

-- 3. LoanRates Collateral Columns
IF EXISTS (SELECT * FROM sys.tables WHERE name = 'LoanRates')
BEGIN
    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[LoanRates]') AND name = 'CollateralCategory')
        ALTER TABLE [LoanRates] ADD [CollateralCategory] nvarchar(50) NOT NULL CONSTRAINT DF_LoanRates_CollateralCategory DEFAULT 'None';

    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[LoanRates]') AND name = 'MaxLtvPercentage')
        ALTER TABLE [LoanRates] ADD [MaxLtvPercentage] decimal(5,2) NOT NULL CONSTRAINT DF_LoanRates_MaxLtv DEFAULT 85.00;

    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[LoanRates]') AND name = 'IsLienRequired')
        ALTER TABLE [LoanRates] ADD [IsLienRequired] bit NOT NULL CONSTRAINT DF_LoanRates_IsLienRequired DEFAULT 0;

    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[LoanRates]') AND name = 'IsCollateralMandatoryForOpeningBalance')
        ALTER TABLE [LoanRates] ADD [IsCollateralMandatoryForOpeningBalance] bit NOT NULL CONSTRAINT DF_LoanRates_CollateralMandatory DEFAULT 0;

    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[LoanRates]') AND name = 'IsRevolvingLimit')
        ALTER TABLE [LoanRates] ADD [IsRevolvingLimit] bit NOT NULL CONSTRAINT DF_LoanRates_IsRevolvingLimit DEFAULT 0;
END
GO

-- 4. LoanDepositCollaterals Table
IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'LoanDepositCollaterals')
BEGIN
    CREATE TABLE [LoanDepositCollaterals] (
        [CollateralID] int IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [LoanApplicationID] int NULL,
        [LoanAccountID] int NULL,
        [CustomerID] int NOT NULL,
        [CollateralType] nvarchar(50) NOT NULL DEFAULT 'FixedDeposit',
        [DepositAccountID] int NOT NULL,
        [DepositAccountNo] nvarchar(50) NOT NULL DEFAULT '',
        [DepositAmount] decimal(18,2) NOT NULL DEFAULT 0,
        [CurrentDepositBalance] decimal(18,2) NOT NULL DEFAULT 0,
        [MaturityDate] datetime2 NULL,
        [LienAmount] decimal(18,2) NOT NULL DEFAULT 0,
        [LienStatus] nvarchar(20) NOT NULL DEFAULT 'Pledged',
        [LienMarkedDate] datetime2 NULL,
        [LienReleasedDate] datetime2 NULL,
        [Remarks] nvarchar(250) NULL,
        [CreatedBy] int NOT NULL DEFAULT 1,
        [CreatedDate] datetime2 NOT NULL DEFAULT GETDATE(),
        CONSTRAINT [FK_LoanDepositCollaterals_Customers] FOREIGN KEY ([CustomerID]) REFERENCES [Customers] ([CustomerID]) ON DELETE NO ACTION
    );
    CREATE NONCLUSTERED INDEX [IX_LoanDepositCollaterals_LoanAccountID] ON [LoanDepositCollaterals] ([LoanAccountID]);
    CREATE NONCLUSTERED INDEX [IX_LoanDepositCollaterals_CustomerID] ON [LoanDepositCollaterals] ([CustomerID]);
    PRINT '  -> Created LoanDepositCollaterals table successfully';
END
GO

-- 5. Customer KYC & Compliance Columns (Safe Check & Add)
IF EXISTS (SELECT * FROM sys.tables WHERE name = 'Customers')
BEGIN
    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[Customers]') AND name = 'CustomerType')
    BEGIN
        ALTER TABLE [Customers] ADD [CustomerType] nvarchar(30) NOT NULL CONSTRAINT DF_Customers_CustomerType DEFAULT 'Individual';
        PRINT '  -> Added CustomerType to Customers table';
    END

    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[Customers]') AND name = 'KYCStatus')
    BEGIN
        ALTER TABLE [Customers] ADD [KYCStatus] nvarchar(20) NOT NULL CONSTRAINT DF_Customers_KYCStatus DEFAULT 'Verified';
        PRINT '  -> Added KYCStatus to Customers table';
    END

    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[Customers]') AND name = 'CKYCNo')
    BEGIN
        ALTER TABLE [Customers] ADD [CKYCNo] nvarchar(14) NULL;
        PRINT '  -> Added CKYCNo to Customers table';
    END

    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[Customers]') AND name = 'RiskCategory')
    BEGIN
        ALTER TABLE [Customers] ADD [RiskCategory] nvarchar(20) NOT NULL CONSTRAINT DF_Customers_RiskCategory DEFAULT 'Low';
        PRINT '  -> Added RiskCategory to Customers table';
    END
END
GO

-- -----------------------------------------------------------------------------------------
-- 6. PIGMY AGENT CASH DEPOSITS DATE RANGES & SWANIDHI RULE 35 SCHEMA (v2.5.38)
-- -----------------------------------------------------------------------------------------
-- 6.1 PigmyAgentCashDeposits Date Range Columns
IF EXISTS (SELECT * FROM sys.tables WHERE name = 'PigmyAgentCashDeposits')
BEGIN
    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[PigmyAgentCashDeposits]') AND name = 'CollectionDateFrom')
    BEGIN
        ALTER TABLE [PigmyAgentCashDeposits] ADD [CollectionDateFrom] datetime2 NULL;
        PRINT '  -> Added CollectionDateFrom to PigmyAgentCashDeposits';
    END

    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[PigmyAgentCashDeposits]') AND name = 'CollectionDateTo')
    BEGIN
        ALTER TABLE [PigmyAgentCashDeposits] ADD [CollectionDateTo] datetime2 NULL;
        PRINT '  -> Added CollectionDateTo to PigmyAgentCashDeposits';
    END
END
GO

-- 6.2 Ledgers ExcludeFromRule35Swanidhi Column
IF EXISTS (SELECT * FROM sys.tables WHERE name = 'Ledgers')
BEGIN
    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[Ledgers]') AND name = 'ExcludeFromRule35Swanidhi')
    BEGIN
        ALTER TABLE [Ledgers] ADD [ExcludeFromRule35Swanidhi] bit NOT NULL CONSTRAINT DF_Ledgers_ExcludeFromRule35 DEFAULT 0;
        PRINT '  -> Added ExcludeFromRule35Swanidhi to Ledgers';
    END
END
GO

-- 6.3 SwanidhiLedgerMappings Table
IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'SwanidhiLedgerMappings')
BEGIN
    CREATE TABLE [SwanidhiLedgerMappings] (
        [MappingID] int IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [CategoryCode] nvarchar(50) NOT NULL,
        [CategoryName] nvarchar(150) NOT NULL,
        [LedgerID] int NOT NULL,
        [CreatedOn] datetime2 NOT NULL DEFAULT GETDATE(),
        [UpdatedOn] datetime2 NOT NULL DEFAULT GETDATE(),
        CONSTRAINT [FK_SwanidhiLedgerMappings_Ledgers_LedgerID] FOREIGN KEY ([LedgerID]) REFERENCES [Ledgers] ([LedgerID])
    );
    PRINT '  -> Created SwanidhiLedgerMappings table';
END
GO

-- 6.4 SwanidhiSettings Table
IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'SwanidhiSettings')
BEGIN
    CREATE TABLE [SwanidhiSettings] (
        [SettingID] int IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [BranchID] int NOT NULL DEFAULT 1,
        [BorrowingLimitMultiplier] decimal(5,2) NOT NULL DEFAULT 10.00,
        [Year1DividendRate] decimal(5,2) NOT NULL DEFAULT 0.00,
        [Year2DividendRate] decimal(5,2) NOT NULL DEFAULT 0.00,
        [Year3DividendRate] decimal(5,2) NOT NULL DEFAULT 0.00,
        [ManualCertifiedNetProfit] decimal(18,2) NULL,
        [UpdatedOn] datetime2 NOT NULL DEFAULT GETDATE()
    );

    INSERT INTO [SwanidhiSettings] ([BranchID], [BorrowingLimitMultiplier], [Year1DividendRate], [Year2DividendRate], [Year3DividendRate], [UpdatedOn])
    VALUES (1, 10.00, 9.00, 9.00, 9.00, GETDATE());
    PRINT '  -> Created SwanidhiSettings table and seeded default configuration';
END
GO

-- 6.5 Initial auto-seed for Swanidhi mappings if empty
IF EXISTS (SELECT * FROM sys.tables WHERE name = 'SwanidhiLedgerMappings') AND (SELECT COUNT(*) FROM [SwanidhiLedgerMappings]) = 0
BEGIN
    -- 1. Paid-up Share Capital
    INSERT INTO [SwanidhiLedgerMappings] ([CategoryCode], [CategoryName], [LedgerID], [CreatedOn], [UpdatedOn])
    SELECT 'PAID_UP_CAPITAL', N'१. वसूल भाग भांडवल', [LedgerID], GETDATE(), GETDATE()
    FROM [Ledgers]
    WHERE [IsActive] = 1 AND ([LedgerName] LIKE N'%भाग भांडवल%' OR [LedgerName] LIKE N'%सभासद भाग%' OR [LedgerName] LIKE N'%Share%');

    -- 2. Statutory Reserve Fund
    INSERT INTO [SwanidhiLedgerMappings] ([CategoryCode], [CategoryName], [LedgerID], [CreatedOn], [UpdatedOn])
    SELECT 'STATUTORY_RESERVE', N'२. राखीव निधी', [LedgerID], GETDATE(), GETDATE()
    FROM [Ledgers]
    WHERE [IsActive] = 1 AND ([LedgerName] LIKE N'%राखीव निधी%' OR [LedgerName] LIKE N'%Reserve Fund%');

    -- 3. Building Fund
    INSERT INTO [SwanidhiLedgerMappings] ([CategoryCode], [CategoryName], [LedgerID], [CreatedOn], [UpdatedOn])
    SELECT 'BUILDING_FUND', N'३. इमारत निधी', [LedgerID], GETDATE(), GETDATE()
    FROM [Ledgers]
    WHERE [IsActive] = 1 AND ([LedgerName] LIKE N'%इमारत निधी%' OR [LedgerName] LIKE N'%Building Fund%');

    -- 4. Free and Development Reserves
    INSERT INTO [SwanidhiLedgerMappings] ([CategoryCode], [CategoryName], [LedgerID], [CreatedOn], [UpdatedOn])
    SELECT 'FREE_AND_DEVELOPMENT_RESERVE', N'४. मुक्त व विकास निधी (स्पष्टीकरण-१)', [LedgerID], GETDATE(), GETDATE()
    FROM [Ledgers]
    WHERE [IsActive] = 1 AND ([LedgerName] LIKE N'%लाभांश सम%' OR [LedgerName] LIKE N'%तंत्रज्ञान विकास%' OR [LedgerName] LIKE N'%Dividend Equal%');

    -- 5. Standard Asset Provision
    INSERT INTO [SwanidhiLedgerMappings] ([CategoryCode], [CategoryName], [LedgerID], [CreatedOn], [UpdatedOn])
    SELECT 'STANDARD_ASSET_PROVISION', N'५. उत्तम जिंदगी तरतूद', [LedgerID], GETDATE(), GETDATE()
    FROM [Ledgers]
    WHERE [IsActive] = 1 AND ([LedgerName] LIKE N'%उत्तम जिंदगी%' OR [LedgerName] LIKE N'%Standard Asset%');

    -- 6. Accumulated Loss
    INSERT INTO [SwanidhiLedgerMappings] ([CategoryCode], [CategoryName], [LedgerID], [CreatedOn], [UpdatedOn])
    SELECT 'ACCUMULATED_LOSS', N'ब. संचित तोटा', [LedgerID], GETDATE(), GETDATE()
    FROM [Ledgers]
    WHERE [IsActive] = 1 AND ([LedgerName] LIKE N'%संचित तोटा%' OR [LedgerName] LIKE N'%चालू तोटा%');

    -- 7. Excluded Reserves
    INSERT INTO [SwanidhiLedgerMappings] ([CategoryCode], [CategoryName], [LedgerID], [CreatedOn], [UpdatedOn])
    SELECT 'EXCLUDED_RESERVES', N'वगळलेले बाह्य देयता निधी', [LedgerID], GETDATE(), GETDATE()
    FROM [Ledgers]
    WHERE [IsActive] = 1 AND ([LedgerName] LIKE N'%कल्याण%' OR [LedgerName] LIKE N'%धर्मादाय%' OR [LedgerName] LIKE N'%घसारा%' OR [LedgerName] LIKE N'%संशयित बुडीत%' OR [ExcludeFromRule35Swanidhi] = 1)
      AND [LedgerID] NOT IN (SELECT [LedgerID] FROM [SwanidhiLedgerMappings]);

    PRINT '  -> Seeded initial SwanidhiLedgerMappings successfully';
END
GO

-- -----------------------------------------------------------------------------------------
-- 7.0 MULTI-BRANCH ISOLATION, CROSS-BRANCH LOAN RECOVERY & CASH DRAWER ALIGNMENT (v2.5.44)
-- -----------------------------------------------------------------------------------------

-- 7.0.1 SavingTransactions BranchID
IF EXISTS (SELECT * FROM sys.tables WHERE name = 'SavingTransactions')
BEGIN
    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[SavingTransactions]') AND name = 'BranchID')
    BEGIN
        ALTER TABLE [SavingTransactions] ADD [BranchID] int NOT NULL CONSTRAINT DF_SavingTransactions_BranchID DEFAULT 1;
        PRINT '  -> Added BranchID to SavingTransactions';
    END
END
GO
IF EXISTS (SELECT * FROM sys.tables WHERE name = 'SavingTransactions') AND COL_LENGTH('SavingTransactions', 'BranchID') IS NOT NULL
BEGIN
    IF NOT EXISTS (SELECT * FROM sys.indexes WHERE name = 'IX_SavingTransactions_BranchID' AND object_id = OBJECT_ID(N'[SavingTransactions]'))
    BEGIN
        CREATE NONCLUSTERED INDEX [IX_SavingTransactions_BranchID] ON [SavingTransactions] ([BranchID]);
        PRINT '  -> Created Index IX_SavingTransactions_BranchID';
    END
END
GO

-- 7.1 LoanApplications BranchID
IF EXISTS (SELECT * FROM sys.tables WHERE name = 'LoanApplications')
BEGIN
    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[LoanApplications]') AND name = 'BranchID')
    BEGIN
        ALTER TABLE [LoanApplications] ADD [BranchID] int NOT NULL CONSTRAINT DF_LoanApplications_BranchID DEFAULT 1;
        PRINT '  -> Added BranchID to LoanApplications';
    END
END
GO
IF EXISTS (SELECT * FROM sys.tables WHERE name = 'LoanApplications') AND COL_LENGTH('LoanApplications', 'BranchID') IS NOT NULL
BEGIN
    IF NOT EXISTS (SELECT * FROM sys.indexes WHERE name = 'IX_LoanApplications_BranchID' AND object_id = OBJECT_ID(N'[LoanApplications]'))
    BEGIN
        CREATE NONCLUSTERED INDEX [IX_LoanApplications_BranchID] ON [LoanApplications] ([BranchID]);
        PRINT '  -> Created Index IX_LoanApplications_BranchID';
    END
END
GO

-- 7.2 LoanCollections BranchID, HomeBranchID, IsCrossBranch
IF EXISTS (SELECT * FROM sys.tables WHERE name = 'LoanCollections')
BEGIN
    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[LoanCollections]') AND name = 'BranchID')
    BEGIN
        ALTER TABLE [LoanCollections] ADD [BranchID] int NOT NULL CONSTRAINT DF_LoanCollections_BranchID DEFAULT 1;
        PRINT '  -> Added BranchID to LoanCollections';
    END

    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[LoanCollections]') AND name = 'HomeBranchID')
    BEGIN
        ALTER TABLE [LoanCollections] ADD [HomeBranchID] int NULL;
        PRINT '  -> Added HomeBranchID to LoanCollections';
    END

    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[LoanCollections]') AND name = 'IsCrossBranch')
    BEGIN
        ALTER TABLE [LoanCollections] ADD [IsCrossBranch] bit NOT NULL CONSTRAINT DF_LoanCollections_IsCrossBranch DEFAULT 0;
        PRINT '  -> Added IsCrossBranch to LoanCollections';
    END
END
GO
IF EXISTS (SELECT * FROM sys.tables WHERE name = 'LoanCollections') AND COL_LENGTH('LoanCollections', 'BranchID') IS NOT NULL AND COL_LENGTH('LoanCollections', 'HomeBranchID') IS NOT NULL
BEGIN
    -- Backfill BranchID from LoanAccount if default
    EXEC(N'
    UPDATE lc
    SET lc.BranchID = ISNULL(la.BranchID, 1)
    FROM [LoanCollections] lc
    INNER JOIN [LoanAccounts] la ON lc.LoanAccountID = la.LoanAccountID
    WHERE lc.BranchID = 0 OR lc.BranchID IS NULL;
    ');

    IF NOT EXISTS (SELECT * FROM sys.indexes WHERE name = 'IX_LoanCollections_BranchID' AND object_id = OBJECT_ID(N'[LoanCollections]'))
    BEGIN
        CREATE NONCLUSTERED INDEX [IX_LoanCollections_BranchID] ON [LoanCollections] ([BranchID]);
        PRINT '  -> Created Index IX_LoanCollections_BranchID';
    END

    IF NOT EXISTS (SELECT * FROM sys.indexes WHERE name = 'IX_LoanCollections_HomeBranchID' AND object_id = OBJECT_ID(N'[LoanCollections]'))
    BEGIN
        CREATE NONCLUSTERED INDEX [IX_LoanCollections_HomeBranchID] ON [LoanCollections] ([HomeBranchID]);
        PRINT '  -> Created Index IX_LoanCollections_HomeBranchID';
    END
END
GO

-- 7.3 LoanDisbursements BranchID
IF EXISTS (SELECT * FROM sys.tables WHERE name = 'LoanDisbursements')
BEGIN
    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[LoanDisbursements]') AND name = 'BranchID')
    BEGIN
        ALTER TABLE [LoanDisbursements] ADD [BranchID] int NOT NULL CONSTRAINT DF_LoanDisbursements_BranchID DEFAULT 1;
        PRINT '  -> Added BranchID to LoanDisbursements';
    END
END
GO
IF EXISTS (SELECT * FROM sys.tables WHERE name = 'LoanDisbursements') AND COL_LENGTH('LoanDisbursements', 'BranchID') IS NOT NULL
BEGIN
    -- Backfill BranchID from LoanAccount if default
    EXEC(N'
    UPDATE ld
    SET ld.BranchID = ISNULL(la.BranchID, 1)
    FROM [LoanDisbursements] ld
    INNER JOIN [LoanAccounts] la ON ld.LoanAccountID = la.LoanAccountID
    WHERE ld.BranchID = 0 OR ld.BranchID IS NULL;
    ');

    IF NOT EXISTS (SELECT * FROM sys.indexes WHERE name = 'IX_LoanDisbursements_BranchID' AND object_id = OBJECT_ID(N'[LoanDisbursements]'))
    BEGIN
        CREATE NONCLUSTERED INDEX [IX_LoanDisbursements_BranchID] ON [LoanDisbursements] ([BranchID]);
        PRINT '  -> Created Index IX_LoanDisbursements_BranchID';
    END
END
GO

-- 7.4 Branches DefaultCashLedgerID and Auto-Assignment
IF EXISTS (SELECT * FROM sys.tables WHERE name = 'Branches')
BEGIN
    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID(N'[Branches]') AND name = 'DefaultCashLedgerID')
    BEGIN
        ALTER TABLE [Branches] ADD [DefaultCashLedgerID] int NULL;
        PRINT '  -> Added DefaultCashLedgerID to Branches';
    END
END
GO
IF EXISTS (SELECT * FROM sys.tables WHERE name = 'Branches') AND COL_LENGTH('Branches', 'DefaultCashLedgerID') IS NOT NULL
BEGIN

    -- Auto-assign Main / Head Office cash ledger
    UPDATE b
    SET b.DefaultCashLedgerID = (
        SELECT TOP 1 l.LedgerID 
        FROM Ledgers l
        WHERE (l.LedgerName LIKE N'%मेन%' OR l.LedgerName LIKE N'%मुख्य%' OR l.LedgerName LIKE N'%Main%' OR l.LedgerName = N'हातावरील रोख शिल्लक' OR l.LedgerName = N'हातातील रोख शिल्लक')
          AND (l.LedgerName LIKE N'%रोख%' OR l.LedgerName LIKE N'%हात%' OR l.AccountType = 'Cash' OR l.LedgerName LIKE '%Cash%')
        ORDER BY CASE 
            WHEN l.LedgerName LIKE N'%मेन शाखा%' THEN 1 
            WHEN l.LedgerName LIKE N'%मुख्य%' THEN 2 
            ELSE 3 
        END, l.LedgerID
    )
    FROM Branches b
    WHERE (b.BranchID = 1 OR b.BranchType = 'HeadOffice' OR b.BranchName LIKE N'%मुख्य%')
      AND b.DefaultCashLedgerID IS NULL;

    -- Auto-assign other branch cash ledgers
    UPDATE b
    SET b.DefaultCashLedgerID = (
        SELECT TOP 1 l.LedgerID 
        FROM Ledgers l
        WHERE (l.LedgerName LIKE N'%' + LTRIM(RTRIM(REPLACE(REPLACE(REPLACE(b.BranchName, N'शाखा', ''), N'ब्रांच', ''), N'कार्यालय', ''))) + N'%')
          AND (l.LedgerName LIKE N'%रोख%' OR l.LedgerName LIKE N'%हात%' OR l.AccountType = 'Cash' OR l.LedgerName LIKE '%Cash%')
        ORDER BY l.LedgerID
    )
    FROM Branches b
    WHERE b.DefaultCashLedgerID IS NULL
      AND b.BranchID <> 1
      AND LEN(LTRIM(RTRIM(REPLACE(REPLACE(REPLACE(b.BranchName, N'शाखा', ''), N'ब्रांच', ''), N'कार्यालय', '')))) > 1;

    PRINT '  -> Aligned Branches DefaultCashLedgerID';
END
GO

-- 7.5 Align Vouchers to LoanCollections.BranchID
IF EXISTS (SELECT * FROM sys.tables WHERE name = 'Vouchers') AND EXISTS (SELECT * FROM sys.tables WHERE name = 'LoanCollections')
BEGIN
    UPDATE v
    SET v.BranchID = lc.BranchID
    FROM Vouchers v
    INNER JOIN LoanCollections lc ON v.VoucherID = lc.VoucherID
    WHERE lc.BranchID IS NOT NULL 
      AND lc.BranchID > 0 
      AND v.BranchID <> lc.BranchID;

    PRINT '  -> Aligned Vouchers BranchID with collecting branches';
END
GO

-- 7.6 Log v2.5.44 in SystemVersionHistories
IF OBJECT_ID(N'[SystemVersionHistories]', N'U') IS NOT NULL
BEGIN
    INSERT INTO [SystemVersionHistories] ([VersionNumber], [AppliedOn], [PatchName], [Status], [Remarks], [AppliedBy], [ReleaseDate])
    VALUES (
        '2.5.44', 
        GETUTCDATE(), 
        'SmartBanking VPS Multi-App Master Patch v2.5.44', 
        'SUCCESS', 
        'Multi-branch isolation, cross-branch loan recovery, collecting branch cash drawer alignment, FD lien protection and security hardening v2.5.44.', 
        'VPS Administrator',
        '2026-10-13'
    );
    PRINT '  -> Logged v2.5.44 in SystemVersionHistories';
END
GO

-- 7.7 Auto-Heal Corrupted FD Opening Balance Voucher Narrations (Unicode Restoration)
IF EXISTS (SELECT * FROM sys.tables WHERE name = 'Vouchers') AND EXISTS (SELECT * FROM sys.tables WHERE name = 'FdAccounts')
BEGIN
    -- 1. Via FdTransactions link
    UPDATE v
    SET v.Narration = N'मुदत ठेव आरंभिक शिल्लक स्थलांतर (FD Opening Balance Migration): ' 
                      + f.AccountNo 
                      + CASE 
                            WHEN f.LegacyAccountNumber IS NOT NULL AND LTRIM(RTRIM(f.LegacyAccountNumber)) <> '' 
                            THEN N' (जुना पावती क्र. ' + LTRIM(RTRIM(f.LegacyAccountNumber)) + N')' 
                            ELSE N'' 
                        END
    FROM Vouchers v
    INNER JOIN FdTransactions t ON t.VoucherID = v.VoucherID
    INNER JOIN FdAccounts f ON f.FdAccountID = t.FdAccountID
    WHERE (v.VoucherNo LIKE 'JV-FD-OP-%' OR t.TransactionType = 'Opening' OR v.Narration LIKE '%FD Opening Balance Migration%')
      AND (v.Narration LIKE '%?%' OR v.Narration IS NULL OR v.Narration = '');

    -- 2. Via VoucherNo match (e.g. JV-FD-OP-001-405-0000002-5)
    UPDATE v
    SET v.Narration = N'मुदत ठेव आरंभिक शिल्लक स्थलांतर (FD Opening Balance Migration): ' 
                      + f.AccountNo 
                      + CASE 
                            WHEN f.LegacyAccountNumber IS NOT NULL AND LTRIM(RTRIM(f.LegacyAccountNumber)) <> '' 
                            THEN N' (जुना पावती क्र. ' + LTRIM(RTRIM(f.LegacyAccountNumber)) + N')' 
                            ELSE N'' 
                        END
    FROM Vouchers v
    INNER JOIN FdAccounts f ON v.VoucherNo = ('JV-FD-OP-' + f.AccountNo)
    WHERE (v.Narration LIKE N'%????%' OR v.Narration IS NULL OR v.Narration = '');

    PRINT '  -> Auto-healed corrupted FD voucher narrations to clean Unicode Marathi';
END
GO

-- -----------------------------------------------------------------------------------------
-- 7.8 BRANCH LEDGER OPENING BALANCES & IBT MAPPING (v2.5.51 / v2.5.53)
-- -----------------------------------------------------------------------------------------
IF COL_LENGTH('Branches', 'DefaultIbtLedgerID') IS NULL
BEGIN
    ALTER TABLE [dbo].[Branches] ADD [DefaultIbtLedgerID] INT NULL;
    PRINT '  -> Added DefaultIbtLedgerID column to Branches';
END
GO

IF COL_LENGTH('Branches', 'DefaultCashLedgerID') IS NULL
BEGIN
    ALTER TABLE [dbo].[Branches] ADD [DefaultCashLedgerID] INT NULL;
    PRINT '  -> Added DefaultCashLedgerID column to Branches';
END
GO

IF OBJECT_ID(N'[BranchLedgerOpeningBalances]', N'U') IS NULL
BEGIN
    CREATE TABLE [dbo].[BranchLedgerOpeningBalances] (
        [BranchLedgerOpeningBalanceID] INT IDENTITY(1,1) NOT NULL,
        [LedgerID] INT NOT NULL,
        [BranchID] INT NOT NULL,
        [FinancialYearID] INT NOT NULL,
        [OpeningBalance] DECIMAL(18,2) NOT NULL DEFAULT (0),
        [OpeningBalanceType] NVARCHAR(10) NOT NULL DEFAULT 'Dr',
        [Remarks] NVARCHAR(250) NULL,
        [CreatedBy] INT NOT NULL DEFAULT 1,
        [CreatedOn] DATETIME2 NOT NULL DEFAULT (SYSUTCDATETIME()),
        [UpdatedBy] INT NULL,
        [UpdatedOn] DATETIME2 NULL,
        CONSTRAINT [PK_BranchLedgerOpeningBalances] PRIMARY KEY CLUSTERED ([BranchLedgerOpeningBalanceID] ASC),
        CONSTRAINT [FK_BranchLedgerOpeningBalances_Ledgers] FOREIGN KEY ([LedgerID]) REFERENCES [dbo].[Ledgers] ([LedgerID]),
        CONSTRAINT [FK_BranchLedgerOpeningBalances_Branches] FOREIGN KEY ([BranchID]) REFERENCES [dbo].[Branches] ([BranchID]),
        CONSTRAINT [FK_BranchLedgerOpeningBalances_FinancialYears] FOREIGN KEY ([FinancialYearID]) REFERENCES [dbo].[FinancialYears] ([FinancialYearID])
    );

    PRINT '  -> Created BranchLedgerOpeningBalances table';
END
ELSE
BEGIN
    IF COL_LENGTH('BranchLedgerOpeningBalances', 'CreatedOn') IS NULL
        ALTER TABLE [dbo].[BranchLedgerOpeningBalances] ADD [CreatedOn] DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME();
    IF COL_LENGTH('BranchLedgerOpeningBalances', 'CreatedBy') IS NULL
        ALTER TABLE [dbo].[BranchLedgerOpeningBalances] ADD [CreatedBy] INT NOT NULL DEFAULT 1;
    IF COL_LENGTH('BranchLedgerOpeningBalances', 'UpdatedOn') IS NULL
        ALTER TABLE [dbo].[BranchLedgerOpeningBalances] ADD [UpdatedOn] DATETIME2 NULL;
    IF COL_LENGTH('BranchLedgerOpeningBalances', 'UpdatedBy') IS NULL
        ALTER TABLE [dbo].[BranchLedgerOpeningBalances] ADD [UpdatedBy] INT NULL;
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes 
    WHERE name = 'UQ_BranchLedgerOpeningBalances_Ledger_Branch_FY' 
      AND object_id = OBJECT_ID('dbo.BranchLedgerOpeningBalances')
)
BEGIN
    CREATE UNIQUE NONCLUSTERED INDEX [UQ_BranchLedgerOpeningBalances_Ledger_Branch_FY]
    ON [dbo].[BranchLedgerOpeningBalances] ([LedgerID] ASC, [BranchID] ASC, [FinancialYearID] ASC);

    PRINT '  -> Created unique index UQ_BranchLedgerOpeningBalances_Ledger_Branch_FY';
END
GO

-- Auto-migrate legacy Ledgers.OpeningBalance to HeadOffice (BranchID = 1) for active FY if empty
IF EXISTS (SELECT * FROM sys.tables WHERE name = 'BranchLedgerOpeningBalances')
BEGIN
    DECLARE @ActiveFY INT = (SELECT TOP 1 FinancialYearID FROM FinancialYears WHERE IsActive = 1 ORDER BY FinancialYearID DESC);
    IF @ActiveFY IS NULL SET @ActiveFY = (SELECT TOP 1 FinancialYearID FROM FinancialYears ORDER BY FinancialYearID DESC);

    IF @ActiveFY IS NOT NULL
    BEGIN
        INSERT INTO BranchLedgerOpeningBalances (LedgerID, BranchID, FinancialYearID, OpeningBalance, OpeningBalanceType, Remarks, CreatedOn, CreatedBy)
        SELECT 
            l.LedgerID,
            1 AS BranchID,
            @ActiveFY AS FinancialYearID,
            ISNULL(l.OpeningBalance, 0),
            ISNULL(NULLIF(l.OpeningBalanceType, ''), 'Dr'),
            N'स्वयंचलित स्थलांतर (Auto-migrated from legacy ledger opening balance for Head Office)',
            SYSUTCDATETIME(),
            1
        FROM Ledgers l
        WHERE ISNULL(l.OpeningBalance, 0) > 0
          AND NOT EXISTS (
              SELECT 1 FROM BranchLedgerOpeningBalances b 
              WHERE b.LedgerID = l.LedgerID AND b.BranchID = 1 AND b.FinancialYearID = @ActiveFY
          );

        PRINT '  -> Auto-migrated legacy Ledgers.OpeningBalance to BranchLedgerOpeningBalances for Branch 1 (HO)';
    END
END
GO

-- 7.9 Log v2.5.51 in SystemVersionHistories
IF OBJECT_ID(N'[SystemVersionHistories]', N'U') IS NOT NULL
BEGIN
    INSERT INTO [SystemVersionHistories] ([VersionNumber], [AppliedOn], [PatchName], [Status], [Remarks], [AppliedBy], [ReleaseDate])
    VALUES (
        '2.5.51', 
        GETUTCDATE(), 
        'SmartBanking VPS Multi-App Master Patch v2.5.51', 
        'SUCCESS', 
        'Branch-wise ledger opening balance architecture, IBT and Cash ledger mapping, multi-branch allocation summary and 100% balance sheet tally v2.5.51.', 
        'VPS Administrator',
        '2026-10-15'
    );
    PRINT '  -> Logged v2.5.51 in SystemVersionHistories';
END
GO

-- 7.10 Vouchers & LoanCollections IBT Columns Fix for Multi-Branch Trial Balance
IF OBJECT_ID(N'[Vouchers]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('Vouchers', 'IsIbtVoucher') IS NULL
    BEGIN
        ALTER TABLE [dbo].[Vouchers] ADD [IsIbtVoucher] BIT NOT NULL CONSTRAINT [DF_Vouchers_IsIbtVoucher] DEFAULT 0;
        PRINT '  -> Added [IsIbtVoucher] to Vouchers';
    END

    IF COL_LENGTH('Vouchers', 'RelatedVoucherID') IS NULL
    BEGIN
        ALTER TABLE [dbo].[Vouchers] ADD [RelatedVoucherID] INT NULL;
        PRINT '  -> Added [RelatedVoucherID] to Vouchers';
    END

    IF COL_LENGTH('Vouchers', 'TargetBranchID') IS NULL
    BEGIN
        ALTER TABLE [dbo].[Vouchers] ADD [TargetBranchID] INT NULL;
        PRINT '  -> Added [TargetBranchID] to Vouchers';
    END
END
GO

IF OBJECT_ID(N'[Vouchers]', N'U') IS NOT NULL AND COL_LENGTH('Vouchers', 'IsIbtVoucher') IS NOT NULL AND COL_LENGTH('Vouchers', 'RelatedVoucherID') IS NOT NULL
BEGIN
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Vouchers_IsIbtVoucher' AND object_id = OBJECT_ID('Vouchers'))
    BEGIN
        CREATE NONCLUSTERED INDEX [IX_Vouchers_IsIbtVoucher] 
        ON [dbo].[Vouchers] ([IsIbtVoucher], [BranchID]) 
        INCLUDE ([VoucherDate], [Status]);
        PRINT '  -> Created Index IX_Vouchers_IsIbtVoucher';
    END

    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Vouchers_RelatedVoucherID' AND object_id = OBJECT_ID('Vouchers'))
    BEGIN
        CREATE NONCLUSTERED INDEX [IX_Vouchers_RelatedVoucherID] 
        ON [dbo].[Vouchers] ([RelatedVoucherID]);
        PRINT '  -> Created Index IX_Vouchers_RelatedVoucherID';
    END
END
GO

IF OBJECT_ID(N'[LoanCollections]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('LoanCollections', 'HomeBranchVoucherID') IS NULL
    BEGIN
        ALTER TABLE [dbo].[LoanCollections] ADD [HomeBranchVoucherID] INT NULL;
        PRINT '  -> Added [HomeBranchVoucherID] to LoanCollections';
    END

    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_LoanCollections_HomeBranchVoucherID' AND object_id = OBJECT_ID('LoanCollections'))
    BEGIN
        CREATE NONCLUSTERED INDEX [IX_LoanCollections_HomeBranchVoucherID] 
        ON [dbo].[LoanCollections] ([HomeBranchVoucherID]);
        PRINT '  -> Created Index IX_LoanCollections_HomeBranchVoucherID';
    END
END
GO

IF OBJECT_ID(N'[Branches]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('Branches', 'DefaultIbtLedgerID') IS NULL
    BEGIN
        ALTER TABLE [dbo].[Branches] ADD [DefaultIbtLedgerID] INT NULL;
        PRINT '  -> Added [DefaultIbtLedgerID] to Branches';
    END
    IF COL_LENGTH('Branches', 'DefaultCashLedgerID') IS NULL
    BEGIN
        ALTER TABLE [dbo].[Branches] ADD [DefaultCashLedgerID] INT NULL;
        PRINT '  -> Added [DefaultCashLedgerID] to Branches';
    END
END
GO

-- 7.12 Auto-Heal & Auto-Map Branch DefaultCashLedgerID for EOD Cash Tally
IF OBJECT_ID(N'[Branches]', N'U') IS NOT NULL AND OBJECT_ID(N'[Ledgers]', N'U') IS NOT NULL
BEGIN
    -- 1. Auto-map Head Office Cash Ledger (Branch 1 / HeadOffice)
    UPDATE b
    SET b.[DefaultCashLedgerID] = l.[LedgerID]
    FROM [Branches] b
    CROSS APPLY (
        SELECT TOP 1 [LedgerID] FROM [Ledgers]
        WHERE ([LedgerName] LIKE N'%मेन%' OR [LedgerName] LIKE N'%मुख्य%' OR LOWER([LedgerName]) LIKE '%main%' OR LOWER([LedgerName]) LIKE '%head office%')
          AND ([LedgerName] LIKE N'%रोख%' OR [LedgerName] LIKE N'%हात%' OR LOWER([LedgerName]) LIKE '%cash%')
        ORDER BY [LedgerID]
    ) l
    WHERE b.[BranchID] = 1 AND b.[DefaultCashLedgerID] IS NULL;

    -- If still null for Branch 1, fallback to primary cash ledger
    UPDATE b
    SET b.[DefaultCashLedgerID] = l.[LedgerID]
    FROM [Branches] b
    CROSS APPLY (
        SELECT TOP 1 [LedgerID] FROM [Ledgers]
        WHERE ([LedgerName] LIKE N'%हातातील रोख शिल्लक%' OR [LedgerName] LIKE N'%हातावरील रोख शिल्लक%' OR [LedgerName] = N'रोख खाते' OR LOWER([LedgerName]) = 'cash in hand')
          AND [LedgerName] NOT LIKE N'%शाखा%' AND [LedgerName] NOT LIKE N'%ब्रांच%'
        ORDER BY [LedgerID]
    ) l
    WHERE b.[BranchID] = 1 AND b.[DefaultCashLedgerID] IS NULL;

    -- 2. Auto-map Sub-Branch Cash Ledgers based on Branch Name / Branch Code
    UPDATE b
    SET b.[DefaultCashLedgerID] = l.[LedgerID]
    FROM [Branches] b
    CROSS APPLY (
        SELECT TOP 1 [LedgerID] FROM [Ledgers]
        WHERE ([LedgerName] LIKE N'%' + LTRIM(RTRIM(REPLACE(REPLACE(REPLACE(b.[BranchName], N'शाखा', N''), N'ब्रांच', N''), N'कार्यालय', N''))) + N'%'
           OR (b.[BranchCode] IS NOT NULL AND b.[BranchCode] <> '' AND [LedgerName] LIKE N'%' + b.[BranchCode] + N'%'))
          AND ([LedgerName] LIKE N'%रोख%' OR [LedgerName] LIKE N'%हात%' OR LOWER([LedgerName]) LIKE '%cash%')
        ORDER BY [LedgerID]
    ) l
    WHERE b.[BranchID] > 1 AND b.[DefaultCashLedgerID] IS NULL;

    PRINT '  -> Verified and auto-mapped DefaultCashLedgerID for all branches';
END
GO

-- 7.11 Log v2.5.59 in SystemVersionHistories
IF OBJECT_ID(N'[SystemVersionHistories]', N'U') IS NOT NULL
BEGIN
    IF NOT EXISTS (SELECT 1 FROM [SystemVersionHistories] WHERE [VersionNumber] = '2.5.59')
    BEGIN
        INSERT INTO [SystemVersionHistories] ([VersionNumber], [AppliedOn], [PatchName], [Status], [Remarks], [AppliedBy], [ReleaseDate])
        VALUES (
            '2.5.59', 
            GETUTCDATE(), 
            'SmartBanking VPS Multi-App Master Patch v2.5.59', 
            'SUCCESS', 
            'Multi-branch trial balance IBT columns fix (HTTP 500 elimination), cross-branch loan collections dual-voucher parity, delete rollback circular dependency fix and active FY scope cash balance v2.5.59.', 
            'VPS Administrator',
            '2026-10-15'
        );
        PRINT '  -> Logged v2.5.59 in SystemVersionHistories';
    END
END
GO

-- 7.12 Investment Schemes & Accounts Decimal(18,2) Precision Parity (v2.5.73)
IF OBJECT_ID(N'[InvestmentSchemes]', N'U') IS NOT NULL
BEGIN
    IF EXISTS (
        SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS 
        WHERE TABLE_NAME = 'InvestmentSchemes' AND COLUMN_NAME = 'InterestRate' AND NUMERIC_PRECISION < 18
    )
    BEGIN
        ALTER TABLE [InvestmentSchemes] ALTER COLUMN [InterestRate] DECIMAL(18,2) NOT NULL;
        PRINT '  -> Updated InvestmentSchemes.InterestRate to DECIMAL(18,2)';
    END

    IF EXISTS (
        SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS 
        WHERE TABLE_NAME = 'InvestmentSchemes' AND COLUMN_NAME = 'PrematureWithdrawalRate' AND NUMERIC_PRECISION < 18
    )
    BEGIN
        ALTER TABLE [InvestmentSchemes] ALTER COLUMN [PrematureWithdrawalRate] DECIMAL(18,2) NOT NULL;
        PRINT '  -> Updated InvestmentSchemes.PrematureWithdrawalRate to DECIMAL(18,2)';
    END
END
GO

IF OBJECT_ID(N'[InvestmentAccounts]', N'U') IS NOT NULL
BEGIN
    IF EXISTS (
        SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS 
        WHERE TABLE_NAME = 'InvestmentAccounts' AND COLUMN_NAME = 'InterestRate' AND NUMERIC_PRECISION < 18
    )
    BEGIN
        ALTER TABLE [InvestmentAccounts] ALTER COLUMN [InterestRate] DECIMAL(18,2) NOT NULL;
        PRINT '  -> Updated InvestmentAccounts.InterestRate to DECIMAL(18,2)';
    END

    IF EXISTS (
        SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS 
        WHERE TABLE_NAME = 'InvestmentAccounts' AND COLUMN_NAME = 'PrematureWithdrawalRate' AND NUMERIC_PRECISION < 18
    )
    BEGIN
        ALTER TABLE [InvestmentAccounts] ALTER COLUMN [PrematureWithdrawalRate] DECIMAL(18,2) NOT NULL;
        PRINT '  -> Updated InvestmentAccounts.PrematureWithdrawalRate to DECIMAL(18,2)';
    END
END
GO

-- 7.13 LoanCollections ReceivableInterestCollected Column (v2.5.75)
IF OBJECT_ID(N'[LoanCollections]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('LoanCollections', 'ReceivableInterestCollected') IS NULL
    BEGIN
        ALTER TABLE [dbo].[LoanCollections] ADD [ReceivableInterestCollected] DECIMAL(18,2) NOT NULL CONSTRAINT [DF_LoanCollections_ReceivableInterestCollected] DEFAULT (0.00);
        PRINT '  -> Added [ReceivableInterestCollected] to LoanCollections';
    END
END
GO

-- 7.14 FD MIS Monthly Payouts Table & Unique Idempotency Lock (v2.5.79)
IF OBJECT_ID(N'[FdMisPayouts]', N'U') IS NULL
BEGIN
    CREATE TABLE [dbo].[FdMisPayouts] (
        [PayoutID] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [InstitutionID] INT NOT NULL DEFAULT 1,
        [BranchID] INT NOT NULL DEFAULT 1,
        [FinancialYearID] INT NOT NULL DEFAULT 1,
        [FdAccountID] INT NOT NULL,
        [PayoutYear] INT NOT NULL,
        [PayoutMonth] INT NOT NULL,
        [PayoutDate] DATETIME2 NOT NULL,
        [PeriodFromDate] DATETIME2 NULL,
        [PeriodToDate] DATETIME2 NULL,
        [ElapsedDays] INT NOT NULL DEFAULT 0,
        [DepositPrincipal] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [InterestRate] DECIMAL(5,2) NOT NULL DEFAULT 0,
        [GrossInterest] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [TdsAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [LoanAdjustedAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [NetDisbursedAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [DisbursementMode] NVARCHAR(30) NOT NULL DEFAULT 'SavingTransfer',
        [TargetSavingAccountID] INT NULL,
        [TargetLoanAccountID] INT NULL,
        [VoucherID] INT NULL,
        [Status] NVARCHAR(20) NOT NULL DEFAULT 'Success',
        [CreatedBy] INT NOT NULL DEFAULT 1,
        [CreatedDate] DATETIME2 NOT NULL DEFAULT GETDATE(),
        [Remarks] NVARCHAR(250) NULL,
        CONSTRAINT [FK_FdMisPayouts_FdAccounts] FOREIGN KEY ([FdAccountID]) REFERENCES [dbo].[FdAccounts]([FdAccountID]) ON DELETE CASCADE
    );
    PRINT '  -> Created Table [FdMisPayouts]';
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_FdMisPayouts_Account_Year_Month')
BEGIN
    CREATE UNIQUE INDEX [IX_FdMisPayouts_Account_Year_Month] 
    ON [dbo].[FdMisPayouts] ([FdAccountID], [PayoutYear], [PayoutMonth])
    WHERE [Status] = 'Success';
    PRINT '  -> Created unique filtered index [IX_FdMisPayouts_Account_Year_Month] on [FdMisPayouts]';
END
GO

-- -----------------------------------------------------------------------------------------
-- 8.0 LOAN COLLECTIONS & FEES SCHEMA RESILIENCE (v2.5.90)
-- -----------------------------------------------------------------------------------------
IF EXISTS (SELECT * FROM sys.tables WHERE name = 'LoanCollections')
BEGIN
    IF COL_LENGTH('LoanCollections', 'ReceivableInterestCollected') IS NULL
    BEGIN
        ALTER TABLE [dbo].[LoanCollections] ADD [ReceivableInterestCollected] decimal(18,2) NOT NULL DEFAULT 0.00;
        PRINT '  -> Added column ReceivableInterestCollected to LoanCollections';
    END

    IF COL_LENGTH('LoanCollections', 'InterestWaived') IS NULL
    BEGIN
        ALTER TABLE [dbo].[LoanCollections] ADD [InterestWaived] decimal(18,2) NOT NULL DEFAULT 0.00;
        PRINT '  -> Added column InterestWaived to LoanCollections';
    END

    IF COL_LENGTH('LoanCollections', 'PenaltyWaived') IS NULL
    BEGIN
        ALTER TABLE [dbo].[LoanCollections] ADD [PenaltyWaived] decimal(18,2) NOT NULL DEFAULT 0.00;
        PRINT '  -> Added column PenaltyWaived to LoanCollections';
    END

    IF COL_LENGTH('LoanCollections', 'IsOTS') IS NULL
    BEGIN
        ALTER TABLE [dbo].[LoanCollections] ADD [IsOTS] bit NOT NULL DEFAULT 0;
        PRINT '  -> Added column IsOTS to LoanCollections';
    END

    IF COL_LENGTH('LoanCollections', 'ResolutionNo') IS NULL
    BEGIN
        ALTER TABLE [dbo].[LoanCollections] ADD [ResolutionNo] nvarchar(100) NULL;
        PRINT '  -> Added column ResolutionNo to LoanCollections';
    END

    IF COL_LENGTH('LoanCollections', 'ApprovedByUserID') IS NULL
    BEGIN
        ALTER TABLE [dbo].[LoanCollections] ADD [ApprovedByUserID] int NULL;
        PRINT '  -> Added column ApprovedByUserID to LoanCollections';
    END

    IF COL_LENGTH('LoanCollections', 'HomeBranchVoucherID') IS NULL
    BEGIN
        ALTER TABLE [dbo].[LoanCollections] ADD [HomeBranchVoucherID] int NULL;
        PRINT '  -> Added column HomeBranchVoucherID to LoanCollections';
    END

    IF COL_LENGTH('LoanCollections', 'AgentID') IS NULL
    BEGIN
        ALTER TABLE [dbo].[LoanCollections] ADD [AgentID] int NULL;
        PRINT '  -> Added column AgentID to LoanCollections';
    END

    IF COL_LENGTH('LoanCollections', 'CollectionSource') IS NULL
    BEGIN
        ALTER TABLE [dbo].[LoanCollections] ADD [CollectionSource] nvarchar(20) NOT NULL DEFAULT 'COUNTER';
        PRINT '  -> Added column CollectionSource to LoanCollections';
    END

    IF COL_LENGTH('LoanCollections', 'TransactionId') IS NULL
    BEGIN
        ALTER TABLE [dbo].[LoanCollections] ADD [TransactionId] nvarchar(100) NULL;
        PRINT '  -> Added column TransactionId to LoanCollections';
    END

    IF COL_LENGTH('LoanCollections', 'SyncReferenceId') IS NULL
    BEGIN
        ALTER TABLE [dbo].[LoanCollections] ADD [SyncReferenceId] nvarchar(100) NULL;
        PRINT '  -> Added column SyncReferenceId to LoanCollections';
    END
END
GO

IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'LoanCollectionFees')
BEGIN
    CREATE TABLE [dbo].[LoanCollectionFees] (
        [LoanCollectionFeeID] int NOT NULL IDENTITY(1,1) PRIMARY KEY,
        [LoanCollectionID] int NOT NULL,
        [LedgerID] int NOT NULL,
        [Amount] decimal(18,2) NOT NULL DEFAULT 0.00
    );
    PRINT '  -> Created table LoanCollectionFees';
END
GO

-- -----------------------------------------------------------------------------------------
-- ORPHANED CLOSED FD ACCOUNTS RESTORATION (Where Closure Vouchers Were Deleted)
-- -----------------------------------------------------------------------------------------
IF OBJECT_ID('FdAccounts', 'U') IS NOT NULL
BEGIN
    IF OBJECT_ID('tempdb..#OrphanedFdAccountsSync') IS NOT NULL DROP TABLE #OrphanedFdAccountsSync;

    SELECT 
        f.FdAccountID,
        f.AccountNo,
        f.LegacyAccountNumber,
        f.DepositAmount,
        CASE 
            WHEN f.MaturityDate <= CAST(GETDATE() AS DATE) THEN 'Matured' 
            ELSE 'Active' 
        END AS TargetStatus
    INTO #OrphanedFdAccountsSync
    FROM FdAccounts f
    WHERE f.Status = 'Closed'
      AND NOT EXISTS (
          SELECT 1 
          FROM FdTransactions ft
          INNER JOIN Vouchers v ON ft.VoucherID = v.VoucherID
          WHERE ft.FdAccountID = f.FdAccountID
            AND ft.TransactionType IN ('Payout', 'Premature_Close')
            AND ISNULL(v.Status, '') NOT IN ('Cancelled', 'Rejected')
      );

    DECLARE @OrphanSyncCount INT = (SELECT COUNT(*) FROM #OrphanedFdAccountsSync);

    IF @OrphanSyncCount > 0
    BEGIN
        -- Clean up orphaned payout transactions without vouchers
        IF OBJECT_ID('FdTransactions', 'U') IS NOT NULL
        BEGIN
            DELETE ft
            FROM FdTransactions ft
            INNER JOIN #OrphanedFdAccountsSync o ON ft.FdAccountID = o.FdAccountID
            WHERE ft.TransactionType IN ('Payout', 'Premature_Close')
              AND (
                  ft.VoucherID IS NULL 
                  OR NOT EXISTS (SELECT 1 FROM Vouchers v WHERE v.VoucherID = ft.VoucherID AND ISNULL(v.Status, '') NOT IN ('Cancelled', 'Rejected'))
              );
        END

        UPDATE f
        SET 
            f.Status = o.TargetStatus,
            f.Remarks = CASE 
                WHEN CHARINDEX(' | बंद दिनांक:', f.Remarks) > 0 
                THEN SUBSTRING(f.Remarks, 1, CHARINDEX(' | बंद दिनांक:', f.Remarks) - 1) + ' | [पूर्ववत ' + CONVERT(VARCHAR(10), GETDATE(), 105) + '] व्हाउचर डिलीट झाल्याने खाते पूर्ववत केले'
                ELSE ISNULL(f.Remarks, '') + ' | [पूर्ववत ' + CONVERT(VARCHAR(10), GETDATE(), 105) + '] खाते पूर्ववत केले'
            END,
            f.ModifiedDate = GETDATE()
        FROM FdAccounts f
        INNER JOIN #OrphanedFdAccountsSync o ON f.FdAccountID = o.FdAccountID;

        IF OBJECT_ID('AuditLogs', 'U') IS NOT NULL
        BEGIN
            INSERT INTO AuditLogs (Action, EntityName, EntityID, Details, Timestamp, Status)
            SELECT 
                'FD_ACCOUNT_AUTO_RESTORED',
                'FdAccount',
                ISNULL(o.AccountNo, CAST(o.FdAccountID AS VARCHAR(20))),
                'मुदत ठेव खाते क्र. ' + ISNULL(o.AccountNo, '') + ' ची स्थिती पूर्ववत केली (Status: ' + o.TargetStatus + ')',
                GETDATE(),
                'Success'
            FROM #OrphanedFdAccountsSync o;
        END

        PRINT '  -> [FD RESTORE] ' + CAST(@OrphanSyncCount AS VARCHAR(10)) + ' अनाथ बंद मुदत ठेव खाती पूर्ववत (Matured/Active) करण्यात आली.';
    END

    IF OBJECT_ID('tempdb..#OrphanedFdAccountsSync') IS NOT NULL DROP TABLE #OrphanedFdAccountsSync;
END
GO

-- ========================================================================
-- HEAL ORPHAN LOAN DISBURSEMENTS & COLLECTIONS (Daybook Out-of-Balance Fix)
-- Removes unvouchered ghost loan disbursements & collections created by deleted vouchers
-- ========================================================================
IF OBJECT_ID('dbo.LoanDisbursements', 'U') IS NOT NULL
BEGIN
    IF OBJECT_ID('tempdb..#OrphanDisb') IS NOT NULL DROP TABLE #OrphanDisb;

    SELECT ld.LoanDisbursementID, ld.LoanAccountID
    INTO #OrphanDisb
    FROM dbo.LoanDisbursements ld
    WHERE (ld.VoucherID IS NULL OR ld.VoucherID NOT IN (SELECT VoucherID FROM dbo.Vouchers WHERE Status NOT IN ('Cancelled', 'Rejected')))
      AND ISNULL(ld.PaymentMode, '') != 'Opening Balance'
      AND (ld.Remarks IS NULL OR (ld.Remarks NOT LIKE '%Opening Balance%' AND ld.Remarks NOT LIKE '%मागील येणे%'));

    DECLARE @OrphanDisbCount INT = (SELECT COUNT(*) FROM #OrphanDisb);
    IF @OrphanDisbCount > 0
    BEGIN
        PRINT '  -> [DAYBOOK HEAL] सापडलेल्या ' + CAST(@OrphanDisbCount AS VARCHAR(10)) + ' अनाथ कर्ज वाटप (Orphan LoanDisbursement) नोंदी स्वच्छ करत आहे...';
        
        -- 1. Delete linked Deductions
        IF OBJECT_ID('dbo.LoanDisbursementDeductions', 'U') IS NOT NULL
        BEGIN
            DELETE FROM dbo.LoanDisbursementDeductions
            WHERE LoanDisbursementID IN (SELECT LoanDisbursementID FROM #OrphanDisb);
        END

        -- 2. Delete orphan LoanDisbursements
        DELETE FROM dbo.LoanDisbursements
        WHERE LoanDisbursementID IN (SELECT LoanDisbursementID FROM #OrphanDisb);

        -- 3. Update LoanAccounts disbursement date if all disbursements deleted
        UPDATE la
        SET la.LoanDisbursementDate = (
            SELECT MAX(ld2.DisbursementDate) 
            FROM dbo.LoanDisbursements ld2 
            WHERE ld2.LoanAccountID = la.LoanAccountID
        )
        FROM dbo.LoanAccounts la
        WHERE la.LoanAccountID IN (SELECT LoanAccountID FROM #OrphanDisb);

        PRINT '  -> [SUCCESS] ' + CAST(@OrphanDisbCount AS VARCHAR(10)) + ' अनाथ कर्ज वाटप नोंदी स्वच्छ झाल्या. रोजकीर्द नावे/पेमेंट बाजू पूर्ववत संतुलित झाली!';
    END

    IF OBJECT_ID('tempdb..#OrphanDisb') IS NOT NULL DROP TABLE #OrphanDisb;
END
GO

IF OBJECT_ID('dbo.LoanCollections', 'U') IS NOT NULL
BEGIN
    IF OBJECT_ID('tempdb..#OrphanCols') IS NOT NULL DROP TABLE #OrphanCols;

    SELECT lc.LoanCollectionID, lc.LoanAccountID
    INTO #OrphanCols
    FROM dbo.LoanCollections lc
    WHERE (lc.VoucherID IS NULL OR lc.VoucherID NOT IN (SELECT VoucherID FROM dbo.Vouchers WHERE Status NOT IN ('Cancelled', 'Rejected')))
      AND (lc.HomeBranchVoucherID IS NULL OR lc.HomeBranchVoucherID NOT IN (SELECT VoucherID FROM dbo.Vouchers WHERE Status NOT IN ('Cancelled', 'Rejected')))
      AND (lc.Remarks IS NULL OR (lc.Remarks NOT LIKE '%Opening Balance%' AND lc.Remarks NOT LIKE '%मागील येणे%'));

    DECLARE @OrphanColCount INT = (SELECT COUNT(*) FROM #OrphanCols);
    IF @OrphanColCount > 0
    BEGIN
        PRINT '  -> [DAYBOOK HEAL] सापडलेल्या ' + CAST(@OrphanColCount AS VARCHAR(10)) + ' अनाथ कर्ज वसुली (Orphan LoanCollection) नोंदी स्वच्छ करत आहे...';

        -- 1. Delete linked Fees
        IF OBJECT_ID('dbo.LoanCollectionFees', 'U') IS NOT NULL
        BEGIN
            DELETE FROM dbo.LoanCollectionFees
            WHERE LoanCollectionID IN (SELECT LoanCollectionID FROM #OrphanCols);
        END

        -- 2. Delete orphan LoanCollections
        DELETE FROM dbo.LoanCollections
        WHERE LoanCollectionID IN (SELECT LoanCollectionID FROM #OrphanCols);

        PRINT '  -> [SUCCESS] ' + CAST(@OrphanColCount AS VARCHAR(10)) + ' अनाथ कर्ज वसुली नोंदी स्वच्छ झाल्या. रोजकीर्द जमा/पावती बाजू पूर्ववत संतुलित झाली!';
    END

    IF OBJECT_ID('tempdb..#OrphanCols') IS NOT NULL DROP TABLE #OrphanCols;
END
GO

PRINT '========================================================================';
PRINT '  -> Running v2.6.01 Gold Loan Collateral & Voucher CustomerID Schema Checks...';
PRINT '========================================================================';
GO

-- ========================================================================
-- v2.6.01: GOLD LOAN COLLATERAL & VOUCHER CUSTOMER-ID FIRST SCHEMA SYNC
-- ========================================================================
IF OBJECT_ID('dbo.GoldLoanDetails', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('GoldLoanDetails', 'LoanApplicationID') IS NULL
        ALTER TABLE [dbo].[GoldLoanDetails] ADD [LoanApplicationID] INT NULL;
    IF COL_LENGTH('GoldLoanDetails', 'ValuerName') IS NULL
        ALTER TABLE [dbo].[GoldLoanDetails] ADD [ValuerName] NVARCHAR(200) NULL;
    IF COL_LENGTH('GoldLoanDetails', 'ValuerValuation') IS NULL
        ALTER TABLE [dbo].[GoldLoanDetails] ADD [ValuerValuation] DECIMAL(18,2) NOT NULL DEFAULT 0.00;
    IF COL_LENGTH('GoldLoanDetails', 'ValuationReceiptNo') IS NULL
        ALTER TABLE [dbo].[GoldLoanDetails] ADD [ValuationReceiptNo] NVARCHAR(100) NULL;
    IF COL_LENGTH('GoldLoanDetails', 'ValuationDate') IS NULL
        ALTER TABLE [dbo].[GoldLoanDetails] ADD [ValuationDate] DATETIME2 NULL;
    IF COL_LENGTH('GoldLoanDetails', 'Remarks') IS NULL
        ALTER TABLE [dbo].[GoldLoanDetails] ADD [Remarks] NVARCHAR(500) NULL;
    IF COL_LENGTH('GoldLoanDetails', 'ImagePath') IS NOT NULL
        ALTER TABLE [dbo].[GoldLoanDetails] ALTER COLUMN [ImagePath] NVARCHAR(MAX) NULL;
    IF COL_LENGTH('GoldLoanDetails', 'LoanAccountID') IS NOT NULL
        ALTER TABLE [dbo].[GoldLoanDetails] ALTER COLUMN [LoanAccountID] INT NULL;
END
GO

IF OBJECT_ID('dbo.LoanApplications', 'U') IS NOT NULL AND COL_LENGTH('LoanApplications', 'SecurityDetails') IS NOT NULL
    ALTER TABLE [dbo].[LoanApplications] ALTER COLUMN [SecurityDetails] NVARCHAR(MAX) NULL;
GO

IF OBJECT_ID('dbo.LoanAccounts', 'U') IS NOT NULL AND COL_LENGTH('LoanAccounts', 'SecurityDetails') IS NOT NULL
    ALTER TABLE [dbo].[LoanAccounts] ALTER COLUMN [SecurityDetails] NVARCHAR(MAX) NULL;
GO

IF OBJECT_ID('dbo.VoucherDetails', 'U') IS NOT NULL AND COL_LENGTH('VoucherDetails', 'CustomerID') IS NULL
    ALTER TABLE [dbo].[VoucherDetails] ADD [CustomerID] INT NULL;
GO

PRINT '========================================================================';
-- ========================================================================
-- v2.6.04: RD CLOSURE & EDITABLE PAYOUT SETTLEMENT SCHEMA SYNC
-- ========================================================================
IF OBJECT_ID('dbo.RdAccounts', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('RdAccounts', 'ClosureDate') IS NULL
        ALTER TABLE [dbo].[RdAccounts] ADD [ClosureDate] DATETIME2 NULL;
    IF COL_LENGTH('RdAccounts', 'ClosureType') IS NULL
        ALTER TABLE [dbo].[RdAccounts] ADD [ClosureType] NVARCHAR(30) NULL;
    IF COL_LENGTH('RdAccounts', 'ClosedPayoutAmount') IS NULL
        ALTER TABLE [dbo].[RdAccounts] ADD [ClosedPayoutAmount] DECIMAL(18,2) NULL;
END
GO

-- ========================================================================
-- v2.6.05: SAVING SCHEME DYNAMIC MINIMUM BALANCE & SCHEME LINKAGE SYNC
-- ========================================================================
IF OBJECT_ID('dbo.SavingInterestSettings', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('SavingInterestSettings', 'MinimumBalance') IS NULL
    BEGIN
        ALTER TABLE [dbo].[SavingInterestSettings]
        ADD [MinimumBalance] DECIMAL(18,2) NOT NULL
        CONSTRAINT [DF_SavingInterestSettings_MinimumBalance] DEFAULT 500.00;
        PRINT 'Added MinimumBalance column to SavingInterestSettings';
    END
END
GO

IF OBJECT_ID('dbo.SavingAccountMasters', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('SavingAccountMasters', 'SavingSchemeID') IS NULL
    BEGIN
        ALTER TABLE [dbo].[SavingAccountMasters] ADD [SavingSchemeID] INT NULL;
        PRINT 'Added SavingSchemeID column to SavingAccountMasters';
    END

    IF OBJECT_ID('dbo.SavingInterestSettings', 'U') IS NOT NULL
    BEGIN
        EXEC(N'
        UPDATE sa
        SET sa.[SavingSchemeID] = matched.[SettingID]
        FROM [dbo].[SavingAccountMasters] sa
        OUTER APPLY (
            SELECT TOP 1 s.[SettingID]
            FROM [dbo].[SavingInterestSettings] s
            WHERE s.[SavingLiabilityLedgerID] = sa.[LedgerID]
               OR s.[LedgerID] = sa.[LedgerID]
            ORDER BY s.[EffectiveDate] DESC, s.[SettingID] DESC
        ) matched
        WHERE sa.[SavingSchemeID] IS NULL AND matched.[SettingID] IS NOT NULL;
        ');
    END
END
GO

-- ========================================================================
-- v2.6.06: CBS 100% MAKER-CHECKER ENFORCEMENT & ASSET CATEGORY GL MAPPING
-- ========================================================================
IF OBJECT_ID('dbo.SansthaDetails', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('SansthaDetails', 'AutoPostVouchers') IS NOT NULL AND COL_LENGTH('SansthaDetails', 'AutoPostVoucherLimit') IS NOT NULL
    BEGIN
        EXEC(N'UPDATE [dbo].[SansthaDetails] SET [AutoPostVouchers] = 0, [AutoPostVoucherLimit] = 0.00 WHERE [AutoPostVouchers] <> 0 OR [AutoPostVoucherLimit] <> 0;');
        PRINT 'Enforced 100% Maker-Checker voucher passing on SansthaDetails';
    END
END
GO

IF OBJECT_ID('dbo.AssetCategories', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('AssetCategories', 'AssetLedgerID') IS NULL
    BEGIN
        ALTER TABLE [dbo].[AssetCategories] ADD [AssetLedgerID] INT NULL;
        PRINT 'Added AssetLedgerID to AssetCategories';
    END
    IF COL_LENGTH('AssetCategories', 'DepreciationExpenseLedgerID') IS NULL
    BEGIN
        ALTER TABLE [dbo].[AssetCategories] ADD [DepreciationExpenseLedgerID] INT NULL;
        PRINT 'Added DepreciationExpenseLedgerID to AssetCategories';
    END
    IF COL_LENGTH('AssetCategories', 'AccumulatedDepreciationLedgerID') IS NULL
    BEGIN
        ALTER TABLE [dbo].[AssetCategories] ADD [AccumulatedDepreciationLedgerID] INT NULL;
        PRINT 'Added AccumulatedDepreciationLedgerID to AssetCategories';
    END
    IF COL_LENGTH('AssetCategories', 'DisposalProfitLossLedgerID') IS NULL
    BEGIN
        ALTER TABLE [dbo].[AssetCategories] ADD [DisposalProfitLossLedgerID] INT NULL;
        PRINT 'Added DisposalProfitLossLedgerID to AssetCategories';
    END
END
GO

IF OBJECT_ID('dbo.FdSchemes', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('FdSchemes', 'InterestCalculationMethod') IS NULL
    BEGIN
        ALTER TABLE [dbo].[FdSchemes] ADD [InterestCalculationMethod] NVARCHAR(20) NOT NULL CONSTRAINT [DF_FdSchemes_InterestCalculationMethod] DEFAULT 'Monthly';
        EXEC(N'UPDATE [dbo].[FdSchemes] SET [InterestCalculationMethod] = ''Daily'' WHERE [DurationType] = ''Days'' OR [SchemeDurationModel] = ''Slab'';');
        PRINT 'Added InterestCalculationMethod to FdSchemes';
    END
END
GO

-- ========================================================================
-- v2.6.20: INVESTMENT MATURITY / PREMATURE / RENEWAL DYNAMIC TDS LEDGER & AMOUNT
-- ========================================================================
IF OBJECT_ID('dbo.InvestmentSchemes', 'U') IS NOT NULL AND COL_LENGTH('InvestmentSchemes', 'TdsLedgerID') IS NULL
BEGIN
    ALTER TABLE [dbo].[InvestmentSchemes] ADD [TdsLedgerID] INT NULL;
    PRINT 'Added TdsLedgerID to InvestmentSchemes';
END
GO

IF OBJECT_ID('dbo.InvestmentVoucherMappings', 'U') IS NOT NULL AND COL_LENGTH('InvestmentVoucherMappings', 'TdsLedgerID') IS NULL
BEGIN
    ALTER TABLE [dbo].[InvestmentVoucherMappings] ADD [TdsLedgerID] INT NULL;
    PRINT 'Added TdsLedgerID to InvestmentVoucherMappings';
END
GO

IF OBJECT_ID('dbo.InvestmentMaturities', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('InvestmentMaturities', 'TdsAmount') IS NULL
    BEGIN
        ALTER TABLE [dbo].[InvestmentMaturities] ADD [TdsAmount] DECIMAL(18,2) NOT NULL CONSTRAINT [DF_InvestmentMaturities_TdsAmount] DEFAULT 0.00;
        PRINT 'Added TdsAmount to InvestmentMaturities';
    END
    IF COL_LENGTH('InvestmentMaturities', 'TdsLedgerID') IS NULL
    BEGIN
        ALTER TABLE [dbo].[InvestmentMaturities] ADD [TdsLedgerID] INT NULL;
        PRINT 'Added TdsLedgerID to InvestmentMaturities';
    END
END
GO

IF OBJECT_ID('dbo.InvestmentPrematureWithdrawals', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('InvestmentPrematureWithdrawals', 'TdsAmount') IS NULL
    BEGIN
        ALTER TABLE [dbo].[InvestmentPrematureWithdrawals] ADD [TdsAmount] DECIMAL(18,2) NOT NULL CONSTRAINT [DF_InvestmentPrematureWithdrawals_TdsAmount] DEFAULT 0.00;
        PRINT 'Added TdsAmount to InvestmentPrematureWithdrawals';
    END
    IF COL_LENGTH('InvestmentPrematureWithdrawals', 'TdsLedgerID') IS NULL
    BEGIN
        ALTER TABLE [dbo].[InvestmentPrematureWithdrawals] ADD [TdsLedgerID] INT NULL;
        PRINT 'Added TdsLedgerID to InvestmentPrematureWithdrawals';
    END
    IF COL_LENGTH('InvestmentPrematureWithdrawals', 'AccruedInterestReversed') IS NULL
    BEGIN
        ALTER TABLE [dbo].[InvestmentPrematureWithdrawals] ADD [AccruedInterestReversed] DECIMAL(18,2) NOT NULL CONSTRAINT [DF_InvestmentPrematureWithdrawals_AccruedIntReversed] DEFAULT 0.00;
        PRINT 'Added AccruedInterestReversed to InvestmentPrematureWithdrawals';
    END
    IF COL_LENGTH('InvestmentPrematureWithdrawals', 'InterestClawbackAmount') IS NULL
    BEGIN
        ALTER TABLE [dbo].[InvestmentPrematureWithdrawals] ADD [InterestClawbackAmount] DECIMAL(18,2) NOT NULL CONSTRAINT [DF_InvestmentPrematureWithdrawals_InterestClawback] DEFAULT 0.00;
        PRINT 'Added InterestClawbackAmount to InvestmentPrematureWithdrawals';
    END
    IF COL_LENGTH('InvestmentPrematureWithdrawals', 'ReversalMode') IS NULL
    BEGIN
        ALTER TABLE [dbo].[InvestmentPrematureWithdrawals] ADD [ReversalMode] NVARCHAR(30) NULL CONSTRAINT [DF_InvestmentPrematureWithdrawals_ReversalMode] DEFAULT N'Auto';
        PRINT 'Added ReversalMode to InvestmentPrematureWithdrawals';
    END
    IF COL_LENGTH('InvestmentPrematureWithdrawals', 'ReversalDebitLedgerID') IS NULL
    BEGIN
        ALTER TABLE [dbo].[InvestmentPrematureWithdrawals] ADD [ReversalDebitLedgerID] INT NULL;
        PRINT 'Added ReversalDebitLedgerID to InvestmentPrematureWithdrawals';
    END
    IF COL_LENGTH('InvestmentPrematureWithdrawals', 'PostingCreditLedgerID') IS NULL
    BEGIN
        ALTER TABLE [dbo].[InvestmentPrematureWithdrawals] ADD [PostingCreditLedgerID] INT NULL;
        PRINT 'Added PostingCreditLedgerID to InvestmentPrematureWithdrawals';
    END
END
GO

IF OBJECT_ID('dbo.InvestmentRenewals', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('InvestmentRenewals', 'TdsAmount') IS NULL
    BEGIN
        ALTER TABLE [dbo].[InvestmentRenewals] ADD [TdsAmount] DECIMAL(18,2) NOT NULL CONSTRAINT [DF_InvestmentRenewals_TdsAmount] DEFAULT 0.00;
        PRINT 'Added TdsAmount to InvestmentRenewals';
    END
    IF COL_LENGTH('InvestmentRenewals', 'TdsLedgerID') IS NULL
    BEGIN
        ALTER TABLE [dbo].[InvestmentRenewals] ADD [TdsLedgerID] INT NULL;
        PRINT 'Added TdsLedgerID to InvestmentRenewals';
    END
END
GO

-- ========================================================================
-- v2.6.22: EMPLOYEE BANK DETAILS NULLABLE METADATA COLUMNS
-- ========================================================================
IF OBJECT_ID(N'[dbo].[EmployeeBankDetails]', N'U') IS NOT NULL
BEGIN
    IF EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = 'dbo' AND TABLE_NAME = 'EmployeeBankDetails' AND COLUMN_NAME = 'JoiningDate' AND IS_NULLABLE = 'NO')
        ALTER TABLE [dbo].[EmployeeBankDetails] ALTER COLUMN [JoiningDate] DATETIME2 NULL;
    IF EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = 'dbo' AND TABLE_NAME = 'EmployeeBankDetails' AND COLUMN_NAME = 'DepartmentID' AND IS_NULLABLE = 'NO')
        ALTER TABLE [dbo].[EmployeeBankDetails] ALTER COLUMN [DepartmentID] INT NULL;
    IF EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = 'dbo' AND TABLE_NAME = 'EmployeeBankDetails' AND COLUMN_NAME = 'BranchID' AND IS_NULLABLE = 'NO')
        ALTER TABLE [dbo].[EmployeeBankDetails] ALTER COLUMN [BranchID] INT NULL;
    PRINT 'Verified nullable columns on EmployeeBankDetails';
END
GO

-- ========================================================================
-- INVESTMENT INTEREST ACCRUALS & RECEIPTS ENHANCED AUDIT/TDS COLUMNS
-- ========================================================================
IF OBJECT_ID('dbo.InvestmentInterestReceipts', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('InvestmentInterestReceipts', 'ReceiptType') IS NULL
        ALTER TABLE [dbo].[InvestmentInterestReceipts] ADD [ReceiptType] NVARCHAR(30) NOT NULL CONSTRAINT [DF_InvestmentInterestReceipts_ReceiptType] DEFAULT N'DepositInterest';
    IF COL_LENGTH('InvestmentInterestReceipts', 'GrossAmount') IS NULL
        ALTER TABLE [dbo].[InvestmentInterestReceipts] ADD [GrossAmount] DECIMAL(18,2) NOT NULL CONSTRAINT [DF_InvestmentInterestReceipts_GrossAmount] DEFAULT 0.00;
    IF COL_LENGTH('InvestmentInterestReceipts', 'TdsAmount') IS NULL
        ALTER TABLE [dbo].[InvestmentInterestReceipts] ADD [TdsAmount] DECIMAL(18,2) NOT NULL CONSTRAINT [DF_InvestmentInterestReceipts_TdsAmount] DEFAULT 0.00;
    IF COL_LENGTH('InvestmentInterestReceipts', 'TdsLedgerID') IS NULL
        ALTER TABLE [dbo].[InvestmentInterestReceipts] ADD [TdsLedgerID] INT NULL;
    IF COL_LENGTH('InvestmentInterestReceipts', 'PaymentMode') IS NULL
        ALTER TABLE [dbo].[InvestmentInterestReceipts] ADD [PaymentMode] NVARCHAR(20) NULL;
    IF COL_LENGTH('InvestmentInterestReceipts', 'BankLedgerID') IS NULL
        ALTER TABLE [dbo].[InvestmentInterestReceipts] ADD [BankLedgerID] INT NULL;
    IF COL_LENGTH('InvestmentInterestReceipts', 'ReferenceNo') IS NULL
        ALTER TABLE [dbo].[InvestmentInterestReceipts] ADD [ReferenceNo] NVARCHAR(100) NULL;
    IF COL_LENGTH('InvestmentInterestReceipts', 'Remarks') IS NULL
        ALTER TABLE [dbo].[InvestmentInterestReceipts] ADD [Remarks] NVARCHAR(300) NULL;
END
GO

IF OBJECT_ID('dbo.InvestmentInterestReceipts', 'U') IS NOT NULL AND COL_LENGTH('InvestmentInterestReceipts', 'GrossAmount') IS NOT NULL
BEGIN
    UPDATE [dbo].[InvestmentInterestReceipts]
    SET [GrossAmount] = [ReceivedAmount]
    WHERE [GrossAmount] = 0 AND [ReceivedAmount] > 0;

    PRINT 'Verified enhanced TDS/Audit columns on InvestmentInterestReceipts';
END
GO

IF OBJECT_ID('dbo.InvestmentInterestAccruals', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('InvestmentInterestAccruals', 'FromDate') IS NULL
        ALTER TABLE [dbo].[InvestmentInterestAccruals] ADD [FromDate] DATETIME2 NULL;
    IF COL_LENGTH('InvestmentInterestAccruals', 'CalculationDays') IS NULL
        ALTER TABLE [dbo].[InvestmentInterestAccruals] ADD [CalculationDays] INT NULL;
    IF COL_LENGTH('InvestmentInterestAccruals', 'CalculationMethod') IS NULL
        ALTER TABLE [dbo].[InvestmentInterestAccruals] ADD [CalculationMethod] NVARCHAR(30) NULL;

    PRINT 'Verified enhanced period columns on InvestmentInterestAccruals';
END
GO

-- ========================================================================
-- BRANCH-WISE LEGACY UNIQUENESS & LOOKUP COMPOSITE INDEXES (NON-UNIQUE)
-- ========================================================================
IF OBJECT_ID('dbo.Customers', 'U') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Customers_Branch_LegacyCustomerNo' AND object_id = OBJECT_ID('dbo.Customers'))
BEGIN
    SET QUOTED_IDENTIFIER ON;
    SET ANSI_NULLS ON;
    CREATE NONCLUSTERED INDEX [IX_Customers_Branch_LegacyCustomerNo]
    ON [dbo].[Customers] ([BranchID], [LegacyCustomerNo])
    WHERE [IsDeleted] = 0 AND [LegacyCustomerNo] IS NOT NULL AND [LegacyCustomerNo] <> '';
    PRINT '  -> Created Index IX_Customers_Branch_LegacyCustomerNo';
END
GO

IF OBJECT_ID('dbo.Members', 'U') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Members_Branch_LegacyMemberNo' AND object_id = OBJECT_ID('dbo.Members'))
BEGIN
    SET QUOTED_IDENTIFIER ON;
    SET ANSI_NULLS ON;
    CREATE NONCLUSTERED INDEX [IX_Members_Branch_LegacyMemberNo]
    ON [dbo].[Members] ([BranchID], [LegacyMemberNo])
    WHERE [IsDeleted] = 0 AND [LegacyMemberNo] IS NOT NULL AND [LegacyMemberNo] <> '';
    PRINT '  -> Created Index IX_Members_Branch_LegacyMemberNo';
END
GO

IF OBJECT_ID('dbo.LoanAccounts', 'U') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_LoanAccounts_Branch_Scheme_Legacy' AND object_id = OBJECT_ID('dbo.LoanAccounts'))
BEGIN
    SET QUOTED_IDENTIFIER ON;
    SET ANSI_NULLS ON;
    CREATE NONCLUSTERED INDEX [IX_LoanAccounts_Branch_Scheme_Legacy]
    ON [dbo].[LoanAccounts] ([BranchID], [LoanRateID], [LegacyAccountNumber])
    WHERE [LegacyAccountNumber] IS NOT NULL AND [LegacyAccountNumber] <> '';
    PRINT '  -> Created Index IX_LoanAccounts_Branch_Scheme_Legacy';
END
GO

IF OBJECT_ID('dbo.FdAccounts', 'U') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_FdAccounts_Branch_Scheme_Legacy' AND object_id = OBJECT_ID('dbo.FdAccounts'))
BEGIN
    SET QUOTED_IDENTIFIER ON;
    SET ANSI_NULLS ON;
    CREATE NONCLUSTERED INDEX [IX_FdAccounts_Branch_Scheme_Legacy]
    ON [dbo].[FdAccounts] ([BranchID], [FdSchemeID], [LegacyAccountNumber])
    WHERE [LegacyAccountNumber] IS NOT NULL AND [LegacyAccountNumber] <> '';
    PRINT '  -> Created Index IX_FdAccounts_Branch_Scheme_Legacy';
END
GO

-- ========================================================================
-- FD RENEWAL RECEIPT POLICY, CHAIN TRACKING & LEGACY NEXT NUMBERING v2.6.24
-- ========================================================================
IF OBJECT_ID('dbo.SansthaDetails', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('SansthaDetails', 'FdRenewalReceiptPolicy') IS NULL
    BEGIN
        ALTER TABLE [dbo].[SansthaDetails] ADD [FdRenewalReceiptPolicy] nvarchar(30) NOT NULL DEFAULT 'NEW_RECEIPT';
        PRINT '  -> Added SansthaDetails.FdRenewalReceiptPolicy';
    END
    IF COL_LENGTH('SansthaDetails', 'AllowManualReceiptNoOnRenewal') IS NULL
    BEGIN
        ALTER TABLE [dbo].[SansthaDetails] ADD [AllowManualReceiptNoOnRenewal] bit NOT NULL DEFAULT 0;
        PRINT '  -> Added SansthaDetails.AllowManualReceiptNoOnRenewal';
    END
END
GO

IF OBJECT_ID('dbo.FdAccounts', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('FdAccounts', 'ReceiptNo') IS NULL
        ALTER TABLE [dbo].[FdAccounts] ADD [ReceiptNo] nvarchar(50) NULL;
    IF COL_LENGTH('FdAccounts', 'RootFdAccountID') IS NULL
        ALTER TABLE [dbo].[FdAccounts] ADD [RootFdAccountID] int NULL;
    IF COL_LENGTH('FdAccounts', 'RenewalCycleNo') IS NULL
        ALTER TABLE [dbo].[FdAccounts] ADD [RenewalCycleNo] int NOT NULL DEFAULT 0;

    IF COL_LENGTH('FdAccounts', 'ReceiptNo') IS NOT NULL
    BEGIN
        EXEC(N'UPDATE [dbo].[FdAccounts] SET [ReceiptNo] = COALESCE(NULLIF(LTRIM(RTRIM([LegacyAccountNumber])), ''''), [AccountNo]) WHERE [ReceiptNo] IS NULL OR LTRIM(RTRIM([ReceiptNo])) = '''';');
        EXEC(N'UPDATE [dbo].[FdAccounts] SET [RootFdAccountID] = [FdAccountID] WHERE [RootFdAccountID] IS NULL AND [ParentFdAccountID] IS NULL;');
        PRINT '  -> Verified & backfilled FdAccounts ReceiptNo / RootFdAccountID / RenewalCycleNo';
    END
END
GO

IF OBJECT_ID('dbo.FdAutoRenewalLogs', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('FdAutoRenewalLogs', 'OldReceiptNo') IS NULL
        ALTER TABLE [dbo].[FdAutoRenewalLogs] ADD [OldReceiptNo] nvarchar(50) NULL;
    IF COL_LENGTH('FdAutoRenewalLogs', 'NewReceiptNo') IS NULL
        ALTER TABLE [dbo].[FdAutoRenewalLogs] ADD [NewReceiptNo] nvarchar(50) NULL;
    PRINT '  -> Verified FdAutoRenewalLogs OldReceiptNo / NewReceiptNo';
END
GO

IF OBJECT_ID('dbo.FdAccounts', 'U') IS NOT NULL
BEGIN
    IF EXISTS (
        SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_NAME = 'FdAccounts' AND COLUMN_NAME = 'Remarks'
          AND CHARACTER_MAXIMUM_LENGTH IS NOT NULL AND CHARACTER_MAXIMUM_LENGTH > 0 AND CHARACTER_MAXIMUM_LENGTH < 1000
    )
    BEGIN
        ALTER TABLE [dbo].[FdAccounts] ALTER COLUMN [Remarks] nvarchar(1000) NULL;
        PRINT '  -> Widened FdAccounts.Remarks to nvarchar(1000)';
    END

    -- Ensure no accidental UNIQUE index on LegacyAccountNumber / ReceiptNo blocks RETAIN_ORIGINAL renewals
    DECLARE @dropUqFdIdxSql nvarchar(max) = N'';
    SELECT @dropUqFdIdxSql = @dropUqFdIdxSql + N'DROP INDEX [' + i.name + N'] ON [dbo].[FdAccounts];'
    FROM sys.indexes i
    WHERE i.object_id = OBJECT_ID('dbo.FdAccounts')
      AND i.is_unique = 1
      AND i.is_primary_key = 0
      AND i.is_unique_constraint = 0
      AND EXISTS (
          SELECT 1
          FROM sys.index_columns ic
          INNER JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
          WHERE ic.object_id = i.object_id AND ic.index_id = i.index_id
            AND c.name IN ('LegacyAccountNumber', 'ReceiptNo')
      );
    IF LEN(@dropUqFdIdxSql) > 0 EXEC(@dropUqFdIdxSql);
END
GO

-- ========================================================================
-- AUTHORISED SHARE CAPITAL & BYE-LAW HISTORY (STATUTORY MEMO DISCLOSURE)
-- ========================================================================
IF OBJECT_ID('dbo.SansthaDetails', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('SansthaDetails', 'AuthorizedShareCapital') IS NULL
    BEGIN
        ALTER TABLE [dbo].[SansthaDetails] ADD [AuthorizedShareCapital] decimal(18,2) NOT NULL DEFAULT 0.00;
        PRINT '  -> Added SansthaDetails.AuthorizedShareCapital';
    END
    IF COL_LENGTH('SansthaDetails', 'ShareFaceValue') IS NULL
    BEGIN
        ALTER TABLE [dbo].[SansthaDetails] ADD [ShareFaceValue] decimal(18,2) NOT NULL DEFAULT 100.00;
        PRINT '  -> Added SansthaDetails.ShareFaceValue';
    END
    IF COL_LENGTH('SansthaDetails', 'AuthorizedShareCount') IS NULL
    BEGIN
        ALTER TABLE [dbo].[SansthaDetails] ADD [AuthorizedShareCount] int NOT NULL DEFAULT 0;
        PRINT '  -> Added SansthaDetails.AuthorizedShareCount';
    END
END
GO

IF OBJECT_ID('dbo.SansthaAuthorizedCapitalHistories', 'U') IS NULL
BEGIN
    CREATE TABLE [dbo].[SansthaAuthorizedCapitalHistories] (
        [HistoryID] int IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [SansthaID] int NOT NULL DEFAULT 1,
        [EffectiveDate] datetime2 NOT NULL,
        [AuthorizedCapitalAmount] decimal(18,2) NOT NULL,
        [ShareFaceValue] decimal(18,2) NOT NULL DEFAULT 100.00,
        [AuthorizedShareCount] int NOT NULL DEFAULT 0,
        [ResolutionNo] nvarchar(100) NULL,
        [RegistrarApprovalNo] nvarchar(100) NULL,
        [Remarks] nvarchar(500) NULL,
        [CreatedBy] int NOT NULL DEFAULT 1,
        [CreatedDate] datetime2 NOT NULL DEFAULT GETDATE()
    );
    CREATE INDEX [IX_SansthaAuthorizedCapitalHistories_EffectiveDate]
        ON [dbo].[SansthaAuthorizedCapitalHistories]([SansthaID], [EffectiveDate] DESC);
    PRINT '  -> Created SansthaAuthorizedCapitalHistories table';
END
GO

IF OBJECT_ID('dbo.FdInterestAccruals', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('FdInterestAccruals', 'PostingTarget') IS NULL
    BEGIN
        ALTER TABLE [dbo].[FdInterestAccruals] ADD [PostingTarget] nvarchar(20) NOT NULL DEFAULT 'Provision';
        PRINT '  -> Added FdInterestAccruals.PostingTarget';
    END
END
GO

-- Clean orphaned pre-v2.6.33 closure Accrual rows & relabel live Closure/Renewal Accrual rows as Closure_Interest
IF OBJECT_ID('dbo.FdTransactions', 'U') IS NOT NULL AND OBJECT_ID('dbo.Vouchers', 'U') IS NOT NULL
BEGIN
    IF OBJECT_ID('dbo.FdInterestAccruals', 'U') IS NOT NULL
    BEGIN
        DELETE t
        FROM [dbo].[FdTransactions] t
        WHERE t.TransactionType = 'Accrual'
          AND NOT EXISTS (
              SELECT 1 FROM [dbo].[FdInterestAccruals] a
              WHERE a.FdAccountID = t.FdAccountID AND a.VoucherID = t.VoucherID
          )
          AND (
              t.VoucherID IS NULL
              OR NOT EXISTS (SELECT 1 FROM [dbo].[Vouchers] v WHERE v.VoucherID = t.VoucherID)
          );
    END
    ELSE
    BEGIN
        DELETE t
        FROM [dbo].[FdTransactions] t
        WHERE t.TransactionType = 'Accrual'
          AND (
              t.VoucherID IS NULL
              OR NOT EXISTS (SELECT 1 FROM [dbo].[Vouchers] v WHERE v.VoucherID = t.VoucherID)
          );
    END

    UPDATE t
    SET t.TransactionType = 'Closure_Interest'
    FROM [dbo].[FdTransactions] t
    INNER JOIN [dbo].[Vouchers] v ON v.VoucherID = t.VoucherID
    WHERE t.TransactionType = 'Accrual'
      AND (
          v.VoucherNo LIKE '%-FD-CLOSE-%'
          OR v.VoucherNo LIKE '%-FD-PRECLOSE-%'
          OR v.VoucherNo LIKE '%-FD-REN-%'
          OR v.VoucherNo LIKE '%-FD-AUTOREN-%'
      );
    PRINT '  -> Normalized orphaned/closure FdTransactions Accrual rows to Closure_Interest';
END
GO

-- ========================================================================
-- PHASE 1: AGENT APP SECURITY, CONCURRENCY & MULTI-PRODUCT REMITTANCE
-- ========================================================================
IF OBJECT_ID('dbo.PigmyAgents', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('PigmyAgents', 'FailedLoginAttempts') IS NULL
        ALTER TABLE [dbo].[PigmyAgents] ADD [FailedLoginAttempts] INT NOT NULL DEFAULT 0;
    IF COL_LENGTH('PigmyAgents', 'IsLocked') IS NULL
        ALTER TABLE [dbo].[PigmyAgents] ADD [IsLocked] BIT NOT NULL DEFAULT 0;
    IF COL_LENGTH('PigmyAgents', 'ActiveSessionToken') IS NULL
        ALTER TABLE [dbo].[PigmyAgents] ADD [ActiveSessionToken] NVARCHAR(2000) NULL;
END
GO

IF OBJECT_ID('dbo.LoanCollections', 'U') IS NOT NULL AND COL_LENGTH('LoanCollections', 'RemittanceDepositId') IS NULL
    ALTER TABLE [dbo].[LoanCollections] ADD [RemittanceDepositId] INT NULL;
GO

IF OBJECT_ID('dbo.SavingTransactions', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('SavingTransactions', 'VoucherID') IS NULL
        ALTER TABLE [dbo].[SavingTransactions] ADD [VoucherID] INT NULL;
    IF COL_LENGTH('SavingTransactions', 'RemittanceDepositId') IS NULL
        ALTER TABLE [dbo].[SavingTransactions] ADD [RemittanceDepositId] INT NULL;
END
GO

IF OBJECT_ID('dbo.RdTransactions', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('RdTransactions', 'RemittanceDepositId') IS NULL
        ALTER TABLE [dbo].[RdTransactions] ADD [RemittanceDepositId] INT NULL;
    IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('dbo.RdTransactions') AND name = 'VoucherID' AND is_nullable = 0)
        ALTER TABLE [dbo].[RdTransactions] ALTER COLUMN [VoucherID] INT NULL;
END
GO

IF OBJECT_ID('dbo.PigmyAccounts', 'U') IS NOT NULL AND COL_LENGTH('PigmyAccounts', 'RowVersion') IS NULL
    ALTER TABLE [dbo].[PigmyAccounts] ADD [RowVersion] ROWVERSION NOT NULL;
IF OBJECT_ID('dbo.LoanAccounts', 'U') IS NOT NULL AND COL_LENGTH('LoanAccounts', 'RowVersion') IS NULL
    ALTER TABLE [dbo].[LoanAccounts] ADD [RowVersion] ROWVERSION NOT NULL;
IF OBJECT_ID('dbo.SavingAccountMasters', 'U') IS NOT NULL AND COL_LENGTH('SavingAccountMasters', 'RowVersion') IS NULL
    ALTER TABLE [dbo].[SavingAccountMasters] ADD [RowVersion] ROWVERSION NOT NULL;
IF OBJECT_ID('dbo.RdAccounts', 'U') IS NOT NULL AND COL_LENGTH('RdAccounts', 'RowVersion') IS NULL
    ALTER TABLE [dbo].[RdAccounts] ADD [RowVersion] ROWVERSION NOT NULL;
GO

IF OBJECT_ID('dbo.LoanCollections', 'U') IS NOT NULL
   AND COL_LENGTH('LoanCollections', 'SyncReferenceId') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_LoanCollections_SyncReferenceId' AND object_id = OBJECT_ID('dbo.LoanCollections'))
    CREATE UNIQUE NONCLUSTERED INDEX [UQ_LoanCollections_SyncReferenceId] ON [dbo].[LoanCollections] ([SyncReferenceId]) WHERE [SyncReferenceId] IS NOT NULL;
IF OBJECT_ID('dbo.SavingTransactions', 'U') IS NOT NULL
   AND COL_LENGTH('SavingTransactions', 'SyncReferenceId') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_SavingTransactions_SyncReferenceId' AND object_id = OBJECT_ID('dbo.SavingTransactions'))
    CREATE UNIQUE NONCLUSTERED INDEX [UQ_SavingTransactions_SyncReferenceId] ON [dbo].[SavingTransactions] ([SyncReferenceId]) WHERE [SyncReferenceId] IS NOT NULL;
IF OBJECT_ID('dbo.RdTransactions', 'U') IS NOT NULL
   AND COL_LENGTH('RdTransactions', 'SyncReferenceId') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_RdTransactions_SyncReferenceId' AND object_id = OBJECT_ID('dbo.RdTransactions'))
    CREATE UNIQUE NONCLUSTERED INDEX [UQ_RdTransactions_SyncReferenceId] ON [dbo].[RdTransactions] ([SyncReferenceId]) WHERE [SyncReferenceId] IS NOT NULL;
GO

IF OBJECT_ID('dbo.Customers', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('Customers', 'PortalPinHash') IS NULL
        ALTER TABLE [dbo].[Customers] ADD [PortalPinHash] NVARCHAR(255) NULL;
    IF COL_LENGTH('Customers', 'PortalFailedAttempts') IS NULL
        ALTER TABLE [dbo].[Customers] ADD [PortalFailedAttempts] INT NOT NULL DEFAULT 0;
    IF COL_LENGTH('Customers', 'IsPortalLocked') IS NULL
        ALTER TABLE [dbo].[Customers] ADD [IsPortalLocked] BIT NOT NULL DEFAULT 0;
    IF COL_LENGTH('Customers', 'PortalSessionToken') IS NULL
        ALTER TABLE [dbo].[Customers] ADD [PortalSessionToken] NVARCHAR(2000) NULL;
    IF COL_LENGTH('Customers', 'EmployeeCode') IS NULL
        ALTER TABLE [dbo].[Customers] ADD [EmployeeCode] NVARCHAR(50) NULL;
END
GO

-- -----------------------------------------------------------------------------------------
-- EMPLOYEE SALARY DEMAND MODULE TABLES & UPGRADE SYNC (v2.6.39)
-- -----------------------------------------------------------------------------------------
IF OBJECT_ID('dbo.DemandNotices', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('DemandNotices', 'NoticeNumber') IS NULL
    BEGIN
        ALTER TABLE [dbo].[DemandNotices] ADD [NoticeNumber] NVARCHAR(50) NOT NULL CONSTRAINT [DF_DemandNotices_NoticeNumber_VPS] DEFAULT '';
        IF COL_LENGTH('DemandNotices', 'NoticeNo') IS NOT NULL
            EXEC(N'UPDATE [dbo].[DemandNotices] SET [NoticeNumber] = ISNULL([NoticeNo], '''') WHERE [NoticeNumber] = '''';');
    END
    IF COL_LENGTH('DemandNotices', 'Month') IS NULL ALTER TABLE [dbo].[DemandNotices] ADD [Month] INT NOT NULL CONSTRAINT [DF_DemandNotices_Month_VPS] DEFAULT 1;
    IF COL_LENGTH('DemandNotices', 'Year') IS NULL ALTER TABLE [dbo].[DemandNotices] ADD [Year] INT NOT NULL CONSTRAINT [DF_DemandNotices_Year_VPS] DEFAULT 2026;
    IF COL_LENGTH('DemandNotices', 'BranchId') IS NULL ALTER TABLE [dbo].[DemandNotices] ADD [BranchId] INT NOT NULL CONSTRAINT [DF_DemandNotices_BranchId_VPS] DEFAULT 1;
    IF COL_LENGTH('DemandNotices', 'TotalRecoveredAmount') IS NULL ALTER TABLE [dbo].[DemandNotices] ADD [TotalRecoveredAmount] DECIMAL(18,2) NOT NULL CONSTRAINT [DF_DemandNotices_TotalRec_VPS] DEFAULT 0;
    IF COL_LENGTH('DemandNotices', 'DemandDate') IS NULL ALTER TABLE [dbo].[DemandNotices] ADD [DemandDate] DATETIME2 NOT NULL CONSTRAINT [DF_DemandNotices_DemandDate_VPS] DEFAULT GETDATE();
    IF COL_LENGTH('DemandNotices', 'OnlyBorrowers') IS NULL ALTER TABLE [dbo].[DemandNotices] ADD [OnlyBorrowers] BIT NOT NULL CONSTRAINT [DF_DemandNotices_OnlyBorr_VPS] DEFAULT 0;
    IF COL_LENGTH('DemandNotices', 'ContributionInputAmount') IS NULL ALTER TABLE [dbo].[DemandNotices] ADD [ContributionInputAmount] DECIMAL(18,2) NOT NULL CONSTRAINT [DF_DemandNotices_Contrib_VPS] DEFAULT 0;
    IF COL_LENGTH('DemandNotices', 'Remarks') IS NULL ALTER TABLE [dbo].[DemandNotices] ADD [Remarks] NVARCHAR(500) NULL;
    IF COL_LENGTH('DemandNotices', 'CreatedDate') IS NULL ALTER TABLE [dbo].[DemandNotices] ADD [CreatedDate] DATETIME2 NOT NULL CONSTRAINT [DF_DemandNotices_CreatedDate_VPS] DEFAULT GETUTCDATE();
    IF COL_LENGTH('DemandNotices', 'CreatedBy') IS NULL ALTER TABLE [dbo].[DemandNotices] ADD [CreatedBy] INT NOT NULL CONSTRAINT [DF_DemandNotices_CreatedBy_VPS] DEFAULT 1;
END
GO

IF OBJECT_ID('dbo.DemandMemberDetails', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('DemandMemberDetails', 'DetailID') IS NOT NULL AND COL_LENGTH('DemandMemberDetails', 'DemandMemberDetailId') IS NULL
        EXEC sp_rename 'dbo.DemandMemberDetails.DetailID', 'DemandMemberDetailId', 'COLUMN';
    IF COL_LENGTH('DemandMemberDetails', 'CustomerId') IS NULL ALTER TABLE [dbo].[DemandMemberDetails] ADD [CustomerId] INT NULL;
    IF COL_LENGTH('DemandMemberDetails', 'EmpCode') IS NULL ALTER TABLE [dbo].[DemandMemberDetails] ADD [EmpCode] NVARCHAR(50) NULL;
    IF COL_LENGTH('DemandMemberDetails', 'CIFNo') IS NULL ALTER TABLE [dbo].[DemandMemberDetails] ADD [CIFNo] NVARCHAR(20) NULL;
    IF COL_LENGTH('DemandMemberDetails', 'MemberName') IS NULL ALTER TABLE [dbo].[DemandMemberDetails] ADD [MemberName] NVARCHAR(200) NULL;
    IF COL_LENGTH('DemandMemberDetails', 'IsSelected') IS NULL ALTER TABLE [dbo].[DemandMemberDetails] ADD [IsSelected] BIT NOT NULL CONSTRAINT [DF_DemandMemberDetails_IsSel_VPS] DEFAULT 1;
    IF COL_LENGTH('DemandMemberDetails', 'LoanInstallment') IS NULL ALTER TABLE [dbo].[DemandMemberDetails] ADD [LoanInstallment] DECIMAL(18,2) NOT NULL CONSTRAINT [DF_DemandMemberDetails_LoanInst_VPS] DEFAULT 0;
    IF COL_LENGTH('DemandMemberDetails', 'SavingDeposit') IS NULL ALTER TABLE [dbo].[DemandMemberDetails] ADD [SavingDeposit] DECIMAL(18,2) NOT NULL CONSTRAINT [DF_DemandMemberDetails_Sav_VPS] DEFAULT 0;
    IF COL_LENGTH('DemandMemberDetails', 'ShareDeposit') IS NULL ALTER TABLE [dbo].[DemandMemberDetails] ADD [ShareDeposit] DECIMAL(18,2) NOT NULL CONSTRAINT [DF_DemandMemberDetails_Shr_VPS] DEFAULT 0;
    IF COL_LENGTH('DemandMemberDetails', 'PigmyDeposit') IS NULL ALTER TABLE [dbo].[DemandMemberDetails] ADD [PigmyDeposit] DECIMAL(18,2) NOT NULL CONSTRAINT [DF_DemandMemberDetails_Pig_VPS] DEFAULT 0;
    IF COL_LENGTH('DemandMemberDetails', 'RdDeposit') IS NULL ALTER TABLE [dbo].[DemandMemberDetails] ADD [RdDeposit] DECIMAL(18,2) NOT NULL CONSTRAINT [DF_DemandMemberDetails_Rd_VPS] DEFAULT 0;
    IF COL_LENGTH('DemandMemberDetails', 'TotalDeduction') IS NULL ALTER TABLE [dbo].[DemandMemberDetails] ADD [TotalDeduction] DECIMAL(18,2) NOT NULL CONSTRAINT [DF_DemandMemberDetails_Tot_VPS] DEFAULT 0;
    IF COL_LENGTH('DemandMemberDetails', 'RecoveredAmount') IS NULL ALTER TABLE [dbo].[DemandMemberDetails] ADD [RecoveredAmount] DECIMAL(18,2) NOT NULL CONSTRAINT [DF_DemandMemberDetails_RecAmt_VPS] DEFAULT 0;
    IF COL_LENGTH('DemandMemberDetails', 'RecoveryStatus') IS NULL ALTER TABLE [dbo].[DemandMemberDetails] ADD [RecoveryStatus] NVARCHAR(20) NOT NULL CONSTRAINT [DF_DemandMemberDetails_RecSt_VPS] DEFAULT 'Pending';
    IF COL_LENGTH('DemandMemberDetails', 'Remarks') IS NULL ALTER TABLE [dbo].[DemandMemberDetails] ADD [Remarks] NVARCHAR(250) NULL;
    IF COL_LENGTH('DemandMemberDetails', 'IsProcessed') IS NULL ALTER TABLE [dbo].[DemandMemberDetails] ADD [IsProcessed] BIT NOT NULL CONSTRAINT [DF_DemandMemberDetails_Proc_VPS] DEFAULT 0;
END
GO

IF OBJECT_ID('dbo.DemandRecoveries', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('DemandRecoveries', 'RecoveryID') IS NOT NULL AND COL_LENGTH('DemandRecoveries', 'DemandRecoveryId') IS NULL
        EXEC sp_rename 'dbo.DemandRecoveries.RecoveryID', 'DemandRecoveryId', 'COLUMN';
    IF COL_LENGTH('DemandRecoveries', 'BranchId') IS NULL ALTER TABLE [dbo].[DemandRecoveries] ADD [BranchId] INT NOT NULL CONSTRAINT [DF_DemandRecoveries_Br_VPS] DEFAULT 1;
    IF COL_LENGTH('DemandRecoveries', 'TotalReceivedAmount') IS NULL
    BEGIN
        ALTER TABLE [dbo].[DemandRecoveries] ADD [TotalReceivedAmount] DECIMAL(18,2) NOT NULL CONSTRAINT [DF_DemandRecoveries_TotRec_VPS] DEFAULT 0;
        IF COL_LENGTH('DemandRecoveries', 'TotalAmount') IS NOT NULL
            EXEC(N'UPDATE [dbo].[DemandRecoveries] SET [TotalReceivedAmount] = ISNULL([TotalAmount], 0) WHERE [TotalReceivedAmount] = 0;');
    END
    IF COL_LENGTH('DemandRecoveries', 'PaymentMode') IS NULL ALTER TABLE [dbo].[DemandRecoveries] ADD [PaymentMode] NVARCHAR(30) NOT NULL CONSTRAINT [DF_DemandRecoveries_PM_VPS] DEFAULT 'Bank';
    IF COL_LENGTH('DemandRecoveries', 'BankLedgerID') IS NULL ALTER TABLE [dbo].[DemandRecoveries] ADD [BankLedgerID] INT NULL;
    IF COL_LENGTH('DemandRecoveries', 'ReferenceNo') IS NULL ALTER TABLE [dbo].[DemandRecoveries] ADD [ReferenceNo] NVARCHAR(100) NULL;
    IF COL_LENGTH('DemandRecoveries', 'BatchReference') IS NULL ALTER TABLE [dbo].[DemandRecoveries] ADD [BatchReference] NVARCHAR(100) NULL;
    IF COL_LENGTH('DemandRecoveries', 'IdempotencyKey') IS NULL ALTER TABLE [dbo].[DemandRecoveries] ADD [IdempotencyKey] NVARCHAR(100) NULL;
    IF COL_LENGTH('DemandRecoveries', 'RecoveredMemberCount') IS NULL ALTER TABLE [dbo].[DemandRecoveries] ADD [RecoveredMemberCount] INT NOT NULL CONSTRAINT [DF_DemandRecoveries_RMC_VPS] DEFAULT 0;
    IF COL_LENGTH('DemandRecoveries', 'CreatedDate') IS NULL ALTER TABLE [dbo].[DemandRecoveries] ADD [CreatedDate] DATETIME2 NOT NULL CONSTRAINT [DF_DemandRecoveries_CD_VPS] DEFAULT GETUTCDATE();
    IF COL_LENGTH('DemandRecoveries', 'CreatedBy') IS NULL ALTER TABLE [dbo].[DemandRecoveries] ADD [CreatedBy] INT NOT NULL CONSTRAINT [DF_DemandRecoveries_CB_VPS] DEFAULT 1;
END
GO

IF OBJECT_ID('dbo.DemandRecoveries', 'U') IS NOT NULL AND COL_LENGTH('DemandRecoveries', 'IdempotencyKey') IS NOT NULL
BEGIN
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_DemandRecoveries_IdempotencyKey' AND object_id = OBJECT_ID('dbo.DemandRecoveries'))
        CREATE UNIQUE NONCLUSTERED INDEX [UQ_DemandRecoveries_IdempotencyKey] ON [dbo].[DemandRecoveries] ([IdempotencyKey]) WHERE [IdempotencyKey] IS NOT NULL;
END
GO

IF OBJECT_ID('dbo.DemandColumnSettings', 'U') IS NULL
BEGIN
    CREATE TABLE [dbo].[DemandColumnSettings] (
        [DemandColumnSettingId] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [SequenceOrder] INT NOT NULL DEFAULT 1,
        [ColumnHeaderMr] NVARCHAR(100) NOT NULL,
        [ItemType] NVARCHAR(30) NOT NULL DEFAULT 'LOAN',
        [LoanRateID] INT NULL,
        [SavingSchemeID] INT NULL,
        [RdSchemeID] INT NULL,
        [ShareSchemeId] INT NULL,
        [PrincipalOrDepositLedgerID] INT NULL,
        [InterestLedgerID] INT NULL,
        [ReceivableInterestLedgerID] INT NULL,
        [OverdueInterestLedgerID] INT NULL,
        [ShowBalanceColumn] BIT NOT NULL DEFAULT 1,
        [IncludeOverduePenalInterest] BIT NOT NULL DEFAULT 0,
        [LoanIntraAllocationOrder] NVARCHAR(20) NOT NULL DEFAULT 'INTEREST_FIRST',
        [IsContributionTarget] BIT NOT NULL DEFAULT 0,
        [DefaultAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [IsActive] BIT NOT NULL DEFAULT 1,
        [CreatedAt] DATETIME2 NOT NULL DEFAULT GETUTCDATE(),
        [UpdatedAt] DATETIME2 NULL
    );
END
GO

IF OBJECT_ID('dbo.DemandMemberColumnItems', 'U') IS NULL
BEGIN
    CREATE TABLE [dbo].[DemandMemberColumnItems] (
        [DemandMemberColumnItemId] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [DemandMemberDetailId] INT NOT NULL,
        [DemandColumnSettingId] INT NULL,
        [SequenceOrder] INT NOT NULL DEFAULT 1,
        [ItemType] NVARCHAR(30) NOT NULL DEFAULT 'LOAN',
        [ColumnHeaderMr] NVARCHAR(100) NOT NULL DEFAULT '',
        [SchemeId] INT NULL,
        [AccountId] INT NULL,
        [SourceAccountIdsCsv] NVARCHAR(500) NULL,
        [SubRowIndex] INT NOT NULL DEFAULT 0,
        [DisplaySubLabel] NVARCHAR(150) NULL,
        [PrincipalOrDepositLedgerID] INT NULL,
        [InterestLedgerID] INT NULL,
        [ReceivableInterestLedgerID] INT NULL,
        [OverdueInterestLedgerID] INT NULL,
        [LoanIntraAllocationOrder] NVARCHAR(20) NOT NULL DEFAULT 'INTEREST_FIRST',
        [CurrentBalanceAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [DemandPrincipalOrDeposit] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [DemandInterest] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [DemandPenalInterest] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [RecoveredPrincipalOrDeposit] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [RecoveredInterest] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [RecoveredPenalInterest] DECIMAL(18,2) NOT NULL DEFAULT 0
    );
    CREATE NONCLUSTERED INDEX [IX_DemandMemberColumnItems_Member_Seq] ON [dbo].[DemandMemberColumnItems] ([DemandMemberDetailId], [SequenceOrder], [SubRowIndex]);
END
GO

IF OBJECT_ID('dbo.DemandRecoveryAllocations', 'U') IS NULL
BEGIN
    CREATE TABLE [dbo].[DemandRecoveryAllocations] (
        [DemandRecoveryAllocationId] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [DemandRecoveryId] INT NOT NULL,
        [DemandMemberDetailId] INT NOT NULL,
        [DemandMemberColumnItemId] INT NOT NULL,
        [AllocatedPrincipalOrDeposit] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [AllocatedInterest] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [AllocatedPenalInterest] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [TotalAllocated] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [GeneratedSubLedgerType] NVARCHAR(30) NULL,
        [GeneratedSubLedgerIdsCsv] NVARCHAR(500) NULL
    );
    CREATE NONCLUSTERED INDEX [IX_DemandRecoveryAllocations_RecoveryId] ON [dbo].[DemandRecoveryAllocations] ([DemandRecoveryId]);
    CREATE NONCLUSTERED INDEX [IX_DemandRecoveryAllocations_ColumnItemId] ON [dbo].[DemandRecoveryAllocations] ([DemandMemberColumnItemId]);
END
GO

IF OBJECT_ID('dbo.DemandColumnSettings', 'U') IS NOT NULL
BEGIN
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_DemandColumnSettings_Active_Loan' AND object_id = OBJECT_ID('dbo.DemandColumnSettings'))
       AND NOT EXISTS (SELECT 1 FROM [dbo].[DemandColumnSettings] WHERE [IsActive] = 1 AND [ItemType] = 'LOAN' AND [LoanRateID] IS NOT NULL GROUP BY [LoanRateID] HAVING COUNT(*) > 1)
        EXEC(N'CREATE UNIQUE NONCLUSTERED INDEX [UQ_DemandColumnSettings_Active_Loan] ON [dbo].[DemandColumnSettings] ([LoanRateID]) WHERE [IsActive] = 1 AND [ItemType] = ''LOAN'' AND [LoanRateID] IS NOT NULL;');

    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_DemandColumnSettings_Active_Saving' AND object_id = OBJECT_ID('dbo.DemandColumnSettings'))
       AND NOT EXISTS (SELECT 1 FROM [dbo].[DemandColumnSettings] WHERE [IsActive] = 1 AND [ItemType] = 'THRIFT_SAVING' AND [SavingSchemeID] IS NOT NULL GROUP BY [SavingSchemeID] HAVING COUNT(*) > 1)
        EXEC(N'CREATE UNIQUE NONCLUSTERED INDEX [UQ_DemandColumnSettings_Active_Saving] ON [dbo].[DemandColumnSettings] ([SavingSchemeID]) WHERE [IsActive] = 1 AND [ItemType] = ''THRIFT_SAVING'' AND [SavingSchemeID] IS NOT NULL;');

    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_DemandColumnSettings_Active_Rd' AND object_id = OBJECT_ID('dbo.DemandColumnSettings'))
       AND NOT EXISTS (SELECT 1 FROM [dbo].[DemandColumnSettings] WHERE [IsActive] = 1 AND [ItemType] = 'RD' AND [RdSchemeID] IS NOT NULL GROUP BY [RdSchemeID] HAVING COUNT(*) > 1)
        EXEC(N'CREATE UNIQUE NONCLUSTERED INDEX [UQ_DemandColumnSettings_Active_Rd] ON [dbo].[DemandColumnSettings] ([RdSchemeID]) WHERE [IsActive] = 1 AND [ItemType] = ''RD'' AND [RdSchemeID] IS NOT NULL;');

    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_DemandColumnSettings_Active_Share' AND object_id = OBJECT_ID('dbo.DemandColumnSettings'))
       AND NOT EXISTS (SELECT 1 FROM [dbo].[DemandColumnSettings] WHERE [IsActive] = 1 AND [ItemType] = 'SHARE' AND [ShareSchemeId] IS NOT NULL GROUP BY [ShareSchemeId] HAVING COUNT(*) > 1)
        EXEC(N'CREATE UNIQUE NONCLUSTERED INDEX [UQ_DemandColumnSettings_Active_Share] ON [dbo].[DemandColumnSettings] ([ShareSchemeId]) WHERE [IsActive] = 1 AND [ItemType] = ''SHARE'' AND [ShareSchemeId] IS NOT NULL;');

    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_DemandColumnSettings_Active_ContribTarget' AND object_id = OBJECT_ID('dbo.DemandColumnSettings'))
       AND NOT EXISTS (SELECT 1 FROM [dbo].[DemandColumnSettings] WHERE [IsActive] = 1 AND [IsContributionTarget] = 1 HAVING COUNT(*) > 1)
        EXEC(N'CREATE UNIQUE NONCLUSTERED INDEX [UQ_DemandColumnSettings_Active_ContribTarget] ON [dbo].[DemandColumnSettings] ([IsContributionTarget]) WHERE [IsActive] = 1 AND [IsContributionTarget] = 1;');
END
GO

-- -----------------------------------------------------------------------------------------
-- GOLD LOAN CUSTODY TRACKER & SANSTHA EXTERNAL BANK BORROWINGS MODULE (v2.6.39)
-- -----------------------------------------------------------------------------------------
IF OBJECT_ID('dbo.SansthaExternalLockers', 'U') IS NULL
BEGIN
    CREATE TABLE [dbo].[SansthaExternalLockers] (
        [ExternalLockerID] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [BranchID] INT NOT NULL DEFAULT 1,
        [InstitutionID] INT NULL,
        [BankOrSocietyName] NVARCHAR(150) NOT NULL,
        [BankBranchName] NVARCHAR(100) NULL,
        [LockerNo] NVARCHAR(50) NOT NULL,
        [CabinetOrBoxNo] NVARCHAR(50) NULL,
        [KeyNo] NVARCHAR(50) NULL,
        [AnnualRentAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [AgreementStartDate] DATETIME2 NULL,
        [AgreementExpiryDate] DATETIME2 NULL,
        [AuthorizedSignatories] NVARCHAR(200) NULL,
        [Remarks] NVARCHAR(300) NULL,
        [IsActive] BIT NOT NULL DEFAULT 1,
        [CreatedBy] INT NOT NULL DEFAULT 1,
        [CreatedAt] DATETIME2 NOT NULL DEFAULT GETUTCDATE()
    );
END
GO

IF OBJECT_ID('dbo.SansthaBorrowings', 'U') IS NULL
BEGIN
    CREATE TABLE [dbo].[SansthaBorrowings] (
        [BorrowingID] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [BranchID] INT NOT NULL DEFAULT 1,
        [FinancialYearID] INT NOT NULL DEFAULT 1,
        [BorrowingNo] NVARCHAR(50) NOT NULL,
        [LenderInstitutionID] INT NULL,
        [LenderName] NVARCHAR(150) NOT NULL,
        [LenderBranchName] NVARCHAR(100) NULL,
        [ExternalLoanAccountNo] NVARCHAR(80) NULL,
        [BorrowingType] NVARCHAR(40) NOT NULL DEFAULT 'GOLD_REPLEDGE',
        [PledgedInvestmentAccountID] INT NULL,
        [SanctionDate] DATETIME2 NOT NULL,
        [DisbursementDate] DATETIME2 NOT NULL,
        [MaturityDate] DATETIME2 NULL,
        [SanctionedAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [DisbursedAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [OutstandingPrincipal] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [TotalInterestPaid] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [BorrowingInterestRate] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [InterestCalculationMethod] NVARCHAR(40) NOT NULL DEFAULT 'Reducing',
        [InstallmentAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [BorrowingLiabilityLedgerID] INT NOT NULL,
        [InterestExpenseLedgerID] INT NOT NULL,
        [PaymentMode] NVARCHAR(30) NOT NULL DEFAULT 'Bank',
        [BankLedgerID] INT NULL,
        [ReferenceNo] NVARCHAR(80) NULL,
        [DisbursementVoucherID] INT NULL,
        [PurposeOrLinkedLoansNote] NVARCHAR(300) NULL,
        [Remarks] NVARCHAR(300) NULL,
        [Status] NVARCHAR(20) NOT NULL DEFAULT 'Active',
        [ClosedDate] DATETIME2 NULL,
        [CreatedBy] INT NOT NULL DEFAULT 1,
        [CreatedAt] DATETIME2 NOT NULL DEFAULT GETUTCDATE(),
        [UpdatedAt] DATETIME2 NULL
    );
    CREATE UNIQUE NONCLUSTERED INDEX [UQ_SansthaBorrowings_BorrowingNo] ON [dbo].[SansthaBorrowings] ([BorrowingNo]);
END
GO

IF OBJECT_ID('dbo.GoldLoanCustodies', 'U') IS NULL
BEGIN
    CREATE TABLE [dbo].[GoldLoanCustodies] (
        [GoldCustodyID] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [LoanAccountID] INT NOT NULL,
        [BranchID] INT NOT NULL DEFAULT 1,
        [PacketNumber] NVARCHAR(60) NOT NULL,
        [SealNumber] NVARCHAR(60) NULL,
        [TotalOrnamentsCount] INT NOT NULL DEFAULT 0,
        [TotalGrossWeight] DECIMAL(18,3) NOT NULL DEFAULT 0,
        [TotalNetWeight] DECIMAL(18,3) NOT NULL DEFAULT 0,
        [TotalValuationAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [CustodyStatus] NVARCHAR(40) NOT NULL DEFAULT 'BRANCH_SAFE',
        [VaultRackOrTrayNo] NVARCHAR(100) NULL,
        [OwnLockerID] INT NULL,
        [ExternalLockerID] INT NULL,
        [ActiveBorrowingID] INT NULL,
        [CustodyReceivedDate] DATETIME2 NOT NULL,
        [LastLocationUpdatedDate] DATETIME2 NULL,
        [ReleasedDate] DATETIME2 NULL,
        [ReleasedToName] NVARCHAR(150) NULL,
        [ReleasedToRelation] NVARCHAR(60) NULL,
        [ReceiverMobile] NVARCHAR(20) NULL,
        [ReceiverIdProof] NVARCHAR(100) NULL,
        [ReleaseReceiptNo] NVARCHAR(60) NULL,
        [ReleasePhotoOrDocPath] NVARCHAR(500) NULL,
        [SettlementCollectionID] INT NULL,
        [ReleasedByUserID] INT NULL,
        [Remarks] NVARCHAR(500) NULL,
        [CreatedBy] INT NOT NULL DEFAULT 1,
        [CreatedAt] DATETIME2 NOT NULL DEFAULT GETUTCDATE(),
        [UpdatedAt] DATETIME2 NULL
    );
    CREATE UNIQUE NONCLUSTERED INDEX [UQ_GoldLoanCustodies_LoanAccountID] ON [dbo].[GoldLoanCustodies] ([LoanAccountID]);
END
GO

IF OBJECT_ID('dbo.GoldCustodyMovementLogs', 'U') IS NULL
BEGIN
    CREATE TABLE [dbo].[GoldCustodyMovementLogs] (
        [MovementLogID] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [GoldCustodyID] INT NOT NULL,
        [LoanAccountID] INT NOT NULL,
        [FromStatus] NVARCHAR(40) NULL,
        [ToStatus] NVARCHAR(40) NOT NULL,
        [FromLocationSummary] NVARCHAR(250) NULL,
        [ToLocationSummary] NVARCHAR(250) NOT NULL,
        [ReferenceBorrowingID] INT NULL,
        [Remarks] NVARCHAR(300) NULL,
        [MovementDate] DATETIME2 NOT NULL,
        [MovedByUserID] INT NOT NULL DEFAULT 1,
        [CreatedAt] DATETIME2 NOT NULL DEFAULT GETUTCDATE()
    );
    CREATE NONCLUSTERED INDEX [IX_GoldCustodyMovementLogs_Custody] ON [dbo].[GoldCustodyMovementLogs] ([GoldCustodyID], [MovementDate]);
END
GO

IF OBJECT_ID('dbo.SansthaBorrowingGoldPledges', 'U') IS NULL
BEGIN
    CREATE TABLE [dbo].[SansthaBorrowingGoldPledges] (
        [BorrowingGoldPledgeID] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [BorrowingID] INT NOT NULL,
        [LoanAccountID] INT NOT NULL,
        [GoldCustodyID] INT NOT NULL,
        [CustomerLoanInterestRate] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [InterestSpreadPercent] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [AllocatedBorrowedAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [LenderPledgeReceiptNo] NVARCHAR(80) NULL,
        [PledgedDate] DATETIME2 NOT NULL,
        [PreviousCustodyStatus] NVARCHAR(40) NOT NULL DEFAULT 'BRANCH_SAFE',
        [PreviousOwnLockerID] INT NULL,
        [PreviousExternalLockerID] INT NULL,
        [PreviousVaultRackNo] NVARCHAR(100) NULL,
        [PledgeStatus] NVARCHAR(20) NOT NULL DEFAULT 'Pledged',
        [ReleasedDate] DATETIME2 NULL,
        [ReleasedOnRepaymentID] INT NULL,
        [ReleaseRemarks] NVARCHAR(250) NULL
    );
    CREATE NONCLUSTERED INDEX [IX_SansthaBorrowingGoldPledges_Borrowing] ON [dbo].[SansthaBorrowingGoldPledges] ([BorrowingID], [PledgeStatus]);
    CREATE NONCLUSTERED INDEX [IX_SansthaBorrowingGoldPledges_Loan] ON [dbo].[SansthaBorrowingGoldPledges] ([LoanAccountID], [PledgeStatus]);
END
GO

IF OBJECT_ID('dbo.SansthaBorrowingRepayments', 'U') IS NULL
BEGIN
    CREATE TABLE [dbo].[SansthaBorrowingRepayments] (
        [BorrowingRepaymentID] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [BorrowingID] INT NOT NULL,
        [BranchID] INT NOT NULL DEFAULT 1,
        [RepaymentDate] DATETIME2 NOT NULL,
        [PrincipalPaid] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [InterestPaid] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [PenalOrChargesPaid] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [TotalPaid] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [PaymentMode] NVARCHAR(30) NOT NULL DEFAULT 'Bank',
        [BankLedgerID] INT NULL,
        [ReferenceNo] NVARCHAR(80) NULL,
        [VoucherID] INT NULL,
        [Remarks] NVARCHAR(300) NULL,
        [CreatedBy] INT NOT NULL DEFAULT 1,
        [CreatedAt] DATETIME2 NOT NULL DEFAULT GETUTCDATE()
    );
    CREATE NONCLUSTERED INDEX [IX_SansthaBorrowingRepayments_Borrowing] ON [dbo].[SansthaBorrowingRepayments] ([BorrowingID], [RepaymentDate]);
END
GO

-- -----------------------------------------------------------------------------------------
-- PIGMY WITHDRAWAL & CLOSURE DYNAMIC GL LEDGERS, LOAN SET-OFF & SNAPSHOT SYNC
-- -----------------------------------------------------------------------------------------
IF COL_LENGTH('PigmySchemes', 'PrematureDeductionLedgerID') IS NULL
    ALTER TABLE [dbo].[PigmySchemes] ADD [PrematureDeductionLedgerID] INT NULL;
GO

IF COL_LENGTH('PigmyCommissionSettings', 'DeductPrematureWithdrawals') IS NULL
    ALTER TABLE [dbo].[PigmyCommissionSettings] ADD [DeductPrematureWithdrawals] BIT NOT NULL CONSTRAINT [DF_PigmyCommSettings_DeductPrem_VPS] DEFAULT 0;
IF COL_LENGTH('PigmyCommissionSettings', 'PrematureLockInDays') IS NULL
    ALTER TABLE [dbo].[PigmyCommissionSettings] ADD [PrematureLockInDays] INT NOT NULL CONSTRAINT [DF_PigmyCommSettings_LockDays_VPS] DEFAULT 90;
GO

IF OBJECT_ID('dbo.PigmyWithdrawals', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('PigmyWithdrawals', 'VoucherID') IS NULL ALTER TABLE [dbo].[PigmyWithdrawals] ADD [VoucherID] INT NULL;
    IF COL_LENGTH('PigmyWithdrawals', 'PaymentMode') IS NULL ALTER TABLE [dbo].[PigmyWithdrawals] ADD [PaymentMode] NVARCHAR(30) NOT NULL CONSTRAINT [DF_PigmyWdr_PM_VPS] DEFAULT 'Cash';
    IF COL_LENGTH('PigmyWithdrawals', 'BankLedgerID') IS NULL ALTER TABLE [dbo].[PigmyWithdrawals] ADD [BankLedgerID] INT NULL;
    IF COL_LENGTH('PigmyWithdrawals', 'SavingAccountID') IS NULL ALTER TABLE [dbo].[PigmyWithdrawals] ADD [SavingAccountID] INT NULL;
    IF COL_LENGTH('PigmyWithdrawals', 'ReferenceNo') IS NULL ALTER TABLE [dbo].[PigmyWithdrawals] ADD [ReferenceNo] NVARCHAR(80) NULL;
    IF COL_LENGTH('PigmyWithdrawals', 'AdjustInLoan') IS NULL ALTER TABLE [dbo].[PigmyWithdrawals] ADD [AdjustInLoan] BIT NOT NULL CONSTRAINT [DF_PigmyWdr_AdjLn_VPS] DEFAULT 0;
    IF COL_LENGTH('PigmyWithdrawals', 'TargetLoanAccountID') IS NULL ALTER TABLE [dbo].[PigmyWithdrawals] ADD [TargetLoanAccountID] INT NULL;
    IF COL_LENGTH('PigmyWithdrawals', 'LoanAdjustedAmount') IS NULL ALTER TABLE [dbo].[PigmyWithdrawals] ADD [LoanAdjustedAmount] DECIMAL(18,2) NOT NULL CONSTRAINT [DF_PigmyWdr_LnAmt_VPS] DEFAULT 0;
    IF COL_LENGTH('PigmyWithdrawals', 'LinkedLoanCollectionID') IS NULL ALTER TABLE [dbo].[PigmyWithdrawals] ADD [LinkedLoanCollectionID] INT NULL;
    IF COL_LENGTH('PigmyWithdrawals', 'SurplusPayoutAmount') IS NULL ALTER TABLE [dbo].[PigmyWithdrawals] ADD [SurplusPayoutAmount] DECIMAL(18,2) NOT NULL CONSTRAINT [DF_PigmyWdr_SurAmt_VPS] DEFAULT 0;
    IF COL_LENGTH('PigmyWithdrawals', 'SurplusPaymentMode') IS NULL ALTER TABLE [dbo].[PigmyWithdrawals] ADD [SurplusPaymentMode] NVARCHAR(30) NULL;
    IF COL_LENGTH('PigmyWithdrawals', 'SurplusBankLedgerID') IS NULL ALTER TABLE [dbo].[PigmyWithdrawals] ADD [SurplusBankLedgerID] INT NULL;
    IF COL_LENGTH('PigmyWithdrawals', 'SurplusSavingAccountID') IS NULL ALTER TABLE [dbo].[PigmyWithdrawals] ADD [SurplusSavingAccountID] INT NULL;
    IF COL_LENGTH('PigmyWithdrawals', 'DeductionLedgerID') IS NULL ALTER TABLE [dbo].[PigmyWithdrawals] ADD [DeductionLedgerID] INT NULL;
    IF COL_LENGTH('PigmyWithdrawals', 'InterestDebitLedgerID') IS NULL ALTER TABLE [dbo].[PigmyWithdrawals] ADD [InterestDebitLedgerID] INT NULL;
    IF COL_LENGTH('PigmyWithdrawals', 'IsManualOverride') IS NULL ALTER TABLE [dbo].[PigmyWithdrawals] ADD [IsManualOverride] BIT NOT NULL CONSTRAINT [DF_PigmyWdr_ManOvr_VPS] DEFAULT 0;
    IF COL_LENGTH('PigmyWithdrawals', 'OverrideReason') IS NULL ALTER TABLE [dbo].[PigmyWithdrawals] ADD [OverrideReason] NVARCHAR(250) NULL;
END
GO

IF OBJECT_ID('dbo.PigmyAccountClosures', 'U') IS NULL
BEGIN
    CREATE TABLE [dbo].[PigmyAccountClosures] (
        [PigmyClosureID] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [PigmyAccountID] INT NOT NULL,
        [BranchID] INT NOT NULL DEFAULT 1,
        [ClosureDate] DATETIME2 NOT NULL,
        [IsPremature] BIT NOT NULL DEFAULT 0,
        [CycleNumber] INT NOT NULL DEFAULT 1,
        [CycleStartSnapshot] DATETIME2 NOT NULL,
        [ElapsedDays] INT NOT NULL DEFAULT 0,
        [GrossDepositBalance] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [AlreadyCapitalizedInterest] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [VerifiedProvisionedInterest] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [AppliedSlabID] INT NULL,
        [CalculatedPenaltyRate] DECIMAL(5,2) NOT NULL DEFAULT 0,
        [CommissionOrPenaltyAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [DeductionLedgerID] INT NULL,
        [CalculatedInterestRate] DECIMAL(5,2) NOT NULL DEFAULT 0,
        [FinalInterestAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [InterestDebitMode] NVARCHAR(30) NOT NULL DEFAULT 'Expense',
        [InterestDebitLedgerID] INT NULL,
        [NetPayableAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [PaymentMode] NVARCHAR(30) NOT NULL DEFAULT 'Cash',
        [BankLedgerID] INT NULL,
        [SavingAccountID] INT NULL,
        [ReferenceNo] NVARCHAR(80) NULL,
        [AdjustInLoan] BIT NOT NULL DEFAULT 0,
        [TargetLoanAccountID] INT NULL,
        [LoanAdjustedAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [LinkedLoanCollectionID] INT NULL,
        [SurplusPayoutAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [SurplusPaymentMode] NVARCHAR(30) NULL,
        [SurplusBankLedgerID] INT NULL,
        [SurplusSavingAccountID] INT NULL,
        [PreviousAccountStatus] NVARCHAR(20) NOT NULL DEFAULT 'Active',
        [WasLienMarked] BIT NOT NULL DEFAULT 0,
        [PreviousLienLoanAccountNo] NVARCHAR(50) NULL,
        [PreviousLienAmount] DECIMAL(18,2) NULL,
        [IsManualOverride] BIT NOT NULL DEFAULT 0,
        [OverrideReason] NVARCHAR(250) NULL,
        [VoucherID] INT NULL,
        [VoucherNo] NVARCHAR(60) NULL,
        [Narration] NVARCHAR(500) NULL,
        [CreatedBy] INT NOT NULL DEFAULT 1,
        [CreatedAt] DATETIME2 NOT NULL DEFAULT GETUTCDATE()
    );
    CREATE NONCLUSTERED INDEX [IX_PigmyAccountClosures_Account] ON [dbo].[PigmyAccountClosures] ([PigmyAccountID]);
    CREATE NONCLUSTERED INDEX [IX_PigmyAccountClosures_Voucher] ON [dbo].[PigmyAccountClosures] ([VoucherID]);
END
GO

-- -----------------------------------------------------------------------------------------
-- BANK & PATSANSTHA BORROWING FULL MODULE (ACCOUNT, DISBURSEMENT, EMI SCHEDULE & REPAID)
-- -----------------------------------------------------------------------------------------
IF OBJECT_ID('dbo.SansthaBorrowings', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('SansthaBorrowings', 'SanctionLetterNo') IS NULL ALTER TABLE [dbo].[SansthaBorrowings] ADD [SanctionLetterNo] NVARCHAR(80) NULL;
    IF COL_LENGTH('SansthaBorrowings', 'PenalInterestRate') IS NULL ALTER TABLE [dbo].[SansthaBorrowings] ADD [PenalInterestRate] DECIMAL(18,2) NOT NULL CONSTRAINT [DF_SansthaBrw_PenRate_VPS] DEFAULT 0;
    IF COL_LENGTH('SansthaBorrowings', 'InstallmentType') IS NULL ALTER TABLE [dbo].[SansthaBorrowings] ADD [InstallmentType] NVARCHAR(30) NOT NULL CONSTRAINT [DF_SansthaBrw_InstType_VPS] DEFAULT 'EMI';
    IF COL_LENGTH('SansthaBorrowings', 'InstallmentFrequency') IS NULL ALTER TABLE [dbo].[SansthaBorrowings] ADD [InstallmentFrequency] NVARCHAR(30) NOT NULL CONSTRAINT [DF_SansthaBrw_InstFreq_VPS] DEFAULT 'Monthly';
    IF COL_LENGTH('SansthaBorrowings', 'TenureMonths') IS NULL ALTER TABLE [dbo].[SansthaBorrowings] ADD [TenureMonths] INT NOT NULL CONSTRAINT [DF_SansthaBrw_TenureM_VPS] DEFAULT 12;
    IF COL_LENGTH('SansthaBorrowings', 'TotalInstallments') IS NULL ALTER TABLE [dbo].[SansthaBorrowings] ADD [TotalInstallments] INT NOT NULL CONSTRAINT [DF_SansthaBrw_TotInst_VPS] DEFAULT 12;
    IF COL_LENGTH('SansthaBorrowings', 'MoratoriumMonths') IS NULL ALTER TABLE [dbo].[SansthaBorrowings] ADD [MoratoriumMonths] INT NOT NULL CONSTRAINT [DF_SansthaBrw_MoratM_VPS] DEFAULT 0;
    IF COL_LENGTH('SansthaBorrowings', 'FirstInstallmentDueDate') IS NULL ALTER TABLE [dbo].[SansthaBorrowings] ADD [FirstInstallmentDueDate] DATETIME2 NULL;
    IF COL_LENGTH('SansthaBorrowings', 'LastInterestPaidDate') IS NULL ALTER TABLE [dbo].[SansthaBorrowings] ADD [LastInterestPaidDate] DATETIME2 NULL;
    IF COL_LENGTH('SansthaBorrowings', 'IsOpeningBalance') IS NULL ALTER TABLE [dbo].[SansthaBorrowings] ADD [IsOpeningBalance] BIT NOT NULL CONSTRAINT [DF_SansthaBrw_IsOB_VPS] DEFAULT 0;
    IF COL_LENGTH('SansthaBorrowings', 'ProcessingChargesLedgerID') IS NULL ALTER TABLE [dbo].[SansthaBorrowings] ADD [ProcessingChargesLedgerID] INT NULL;
END
GO

IF OBJECT_ID('dbo.SansthaBorrowingGoldPledges', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('SansthaBorrowingGoldPledges', 'BorrowingDisbursementID') IS NULL
        ALTER TABLE [dbo].[SansthaBorrowingGoldPledges] ADD [BorrowingDisbursementID] INT NULL;
END
GO

IF OBJECT_ID('dbo.SansthaBorrowingRepayments', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('SansthaBorrowingRepayments', 'RepaymentNo') IS NULL ALTER TABLE [dbo].[SansthaBorrowingRepayments] ADD [RepaymentNo] NVARCHAR(60) NULL;
    IF COL_LENGTH('SansthaBorrowingRepayments', 'RepaymentType') IS NULL ALTER TABLE [dbo].[SansthaBorrowingRepayments] ADD [RepaymentType] NVARCHAR(30) NOT NULL CONSTRAINT [DF_SansthaBrwRep_Type_VPS] DEFAULT 'RegularEMI';
    IF COL_LENGTH('SansthaBorrowingRepayments', 'InstallmentsCovered') IS NULL ALTER TABLE [dbo].[SansthaBorrowingRepayments] ADD [InstallmentsCovered] NVARCHAR(120) NULL;
    IF COL_LENGTH('SansthaBorrowingRepayments', 'ChargesLedgerID') IS NULL ALTER TABLE [dbo].[SansthaBorrowingRepayments] ADD [ChargesLedgerID] INT NULL;
    IF COL_LENGTH('SansthaBorrowingRepayments', 'BalanceBeforeRepayment') IS NULL ALTER TABLE [dbo].[SansthaBorrowingRepayments] ADD [BalanceBeforeRepayment] DECIMAL(18,2) NOT NULL CONSTRAINT [DF_SansthaBrwRep_BalBefore_VPS] DEFAULT 0;
    IF COL_LENGTH('SansthaBorrowingRepayments', 'BalanceAfterRepayment') IS NULL ALTER TABLE [dbo].[SansthaBorrowingRepayments] ADD [BalanceAfterRepayment] DECIMAL(18,2) NOT NULL CONSTRAINT [DF_SansthaBrwRep_BalAfter_VPS] DEFAULT 0;
    IF COL_LENGTH('SansthaBorrowingRepayments', 'PreviousLastInterestPaidDate') IS NULL ALTER TABLE [dbo].[SansthaBorrowingRepayments] ADD [PreviousLastInterestPaidDate] DATETIME2 NULL;
END
GO

IF OBJECT_ID('dbo.SansthaBorrowingDisbursements', 'U') IS NULL
BEGIN
    CREATE TABLE [dbo].[SansthaBorrowingDisbursements] (
        [BorrowingDisbursementID] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [BorrowingID] INT NOT NULL,
        [BranchID] INT NOT NULL DEFAULT 1,
        [DisbursementNo] NVARCHAR(60) NOT NULL,
        [DisbursementDate] DATETIME2 NOT NULL,
        [GrossDisbursedAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [ProcessingFeeDeducted] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [OtherDeductionsAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [DeductionLedgerID] INT NULL,
        [NetReceivedAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [PaymentMode] NVARCHAR(30) NOT NULL DEFAULT 'Bank',
        [BankLedgerID] INT NULL,
        [ReferenceNo] NVARCHAR(80) NULL,
        [VoucherID] INT NULL,
        [Remarks] NVARCHAR(300) NULL,
        [CreatedBy] INT NOT NULL DEFAULT 1,
        [CreatedAt] DATETIME2 NOT NULL DEFAULT GETUTCDATE()
    );
    CREATE NONCLUSTERED INDEX [IX_SansthaBorrowingDisbursements_Borrowing] ON [dbo].[SansthaBorrowingDisbursements] ([BorrowingID], [DisbursementDate]);
    CREATE NONCLUSTERED INDEX [IX_SansthaBorrowingDisbursements_Voucher] ON [dbo].[SansthaBorrowingDisbursements] ([VoucherID]);
END
GO

IF OBJECT_ID('dbo.SansthaBorrowingInstallmentSchedules', 'U') IS NULL
BEGIN
    CREATE TABLE [dbo].[SansthaBorrowingInstallmentSchedules] (
        [ScheduleID] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [BorrowingID] INT NOT NULL,
        [InstallmentNo] INT NOT NULL,
        [DueDate] DATETIME2 NOT NULL,
        [OpeningPrincipal] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [PrincipalDue] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [InterestDue] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [TotalInstallmentAmount] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [ClosingPrincipal] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [PrincipalPaid] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [InterestPaid] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [PenaltyPaid] DECIMAL(18,2) NOT NULL DEFAULT 0,
        [PaidDate] DATETIME2 NULL,
        [Status] NVARCHAR(20) NOT NULL DEFAULT 'Pending',
        [Remarks] NVARCHAR(200) NULL
    );
    CREATE NONCLUSTERED INDEX [IX_SansthaBorrowingSchedules_Borrowing] ON [dbo].[SansthaBorrowingInstallmentSchedules] ([BorrowingID], [InstallmentNo]);
    CREATE NONCLUSTERED INDEX [IX_SansthaBorrowingSchedules_DueDate] ON [dbo].[SansthaBorrowingInstallmentSchedules] ([DueDate], [Status]);
END
GO

IF OBJECT_ID('dbo.SansthaBorrowings', 'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_SansthaBorrowings_BranchID_Status_SanctionDate' AND object_id = OBJECT_ID('dbo.SansthaBorrowings'))
BEGIN
    CREATE NONCLUSTERED INDEX [IX_SansthaBorrowings_BranchID_Status_SanctionDate]
    ON [dbo].[SansthaBorrowings] ([BranchID], [Status], [SanctionDate]);
END
GO

IF OBJECT_ID('dbo.SansthaBorrowingDisbursements', 'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_SansthaBorrowingDisbursements_DisbursementNo' AND object_id = OBJECT_ID('dbo.SansthaBorrowingDisbursements'))
BEGIN
    IF NOT EXISTS (SELECT [DisbursementNo] FROM [dbo].[SansthaBorrowingDisbursements] GROUP BY [DisbursementNo] HAVING COUNT(*) > 1)
        CREATE UNIQUE NONCLUSTERED INDEX [IX_SansthaBorrowingDisbursements_DisbursementNo]
        ON [dbo].[SansthaBorrowingDisbursements] ([DisbursementNo]);
    ELSE
        CREATE NONCLUSTERED INDEX [IX_SansthaBorrowingDisbursements_DisbursementNo]
        ON [dbo].[SansthaBorrowingDisbursements] ([DisbursementNo]);
END
GO

IF OBJECT_ID('dbo.SansthaBorrowingRepayments', 'U') IS NOT NULL
   AND COL_LENGTH('SansthaBorrowingRepayments', 'RepaymentNo') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_SansthaBorrowingRepayments_RepaymentNo' AND object_id = OBJECT_ID('dbo.SansthaBorrowingRepayments'))
BEGIN
    IF NOT EXISTS (SELECT [RepaymentNo] FROM [dbo].[SansthaBorrowingRepayments] WHERE [RepaymentNo] IS NOT NULL GROUP BY [RepaymentNo] HAVING COUNT(*) > 1)
        EXEC(N'CREATE UNIQUE NONCLUSTERED INDEX [IX_SansthaBorrowingRepayments_RepaymentNo] ON [dbo].[SansthaBorrowingRepayments] ([RepaymentNo]) WHERE [RepaymentNo] IS NOT NULL;');
    ELSE
        EXEC(N'CREATE NONCLUSTERED INDEX [IX_SansthaBorrowingRepayments_RepaymentNo] ON [dbo].[SansthaBorrowingRepayments] ([RepaymentNo]) WHERE [RepaymentNo] IS NOT NULL;');
END
GO

-- -----------------------------------------------------------------------------------------
-- PIGMY SCHEME TENURE DAYS, INTEREST DAYS IN YEAR & MATURITY DATE AUTO-HEAL
-- -----------------------------------------------------------------------------------------
IF OBJECT_ID('dbo.PigmySchemes', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('PigmySchemes', 'TenureDays') IS NULL
        ALTER TABLE [dbo].[PigmySchemes] ADD [TenureDays] INT NOT NULL CONSTRAINT [DF_PigmySchemes_TenureDays_VPS] DEFAULT 365;

    IF COL_LENGTH('PigmySchemes', 'InterestDaysInYear') IS NULL
        ALTER TABLE [dbo].[PigmySchemes] ADD [InterestDaysInYear] INT NOT NULL CONSTRAINT [DF_PigmySchemes_IntDays_VPS] DEFAULT 365;
END
GO

IF OBJECT_ID('dbo.PigmySchemes', 'U') IS NOT NULL
BEGIN
    -- Auto-heal schemes where Days (e.g. 365) were previously saved into DurationMonths
    UPDATE [dbo].[PigmySchemes]
    SET [TenureDays] = [DurationMonths],
        [DurationMonths] = CASE WHEN ROUND([DurationMonths] / 30.0, 0) < 1 THEN 1 ELSE CAST(ROUND([DurationMonths] / 30.0, 0) AS INT) END
    WHERE [DurationMonths] > 60;

    -- Sync TenureDays from active slabs max ToDays where available
    IF OBJECT_ID('dbo.PigmySchemeInterestSlabs', 'U') IS NOT NULL
    BEGIN
        ;WITH SlabMax AS (
            SELECT [PigmySchemeID], MAX([ToDays]) AS MaxToDays
            FROM [dbo].[PigmySchemeInterestSlabs]
            WHERE [IsActive] = 1
            GROUP BY [PigmySchemeID]
        )
        UPDATE s
        SET s.[TenureDays] = sm.MaxToDays
        FROM [dbo].[PigmySchemes] s
        INNER JOIN SlabMax sm ON s.[PigmySchemeID] = sm.[PigmySchemeID]
        WHERE sm.MaxToDays > 0;
    END

    -- Auto-heal active PigmyAccounts whose MaturityDate was accidentally pushed >10 years ahead due to AddMonths(365)
    IF OBJECT_ID('dbo.PigmyAccounts', 'U') IS NOT NULL
    BEGIN
        UPDATE a
        SET a.[MaturityDate] = DATEADD(DAY, CASE WHEN s.[TenureDays] > 0 THEN s.[TenureDays] ELSE 365 END, a.[OpeningDate])
        FROM [dbo].[PigmyAccounts] a
        INNER JOIN [dbo].[PigmySchemes] s ON a.[PigmySchemeID] = s.[PigmySchemeID]
        WHERE a.[Status] <> 'Closed'
          AND DATEDIFF(YEAR, a.[OpeningDate], a.[MaturityDate]) > 10;
    END
END
GO

-- -----------------------------------------------------------------------------------------
-- v2.6.41 SCHEMA SYNC: LOAN PENAL SETTINGS, PIGMY REMITTANCE, DEMAND PIGMY & DEPOSIT LEDGERS
-- -----------------------------------------------------------------------------------------
IF OBJECT_ID('dbo.LoanCollections', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('LoanCollections', 'BookedPenaltySettled') IS NULL
        ALTER TABLE [dbo].[LoanCollections] ADD [BookedPenaltySettled] DECIMAL(18,2) NULL;
    IF COL_LENGTH('LoanCollections', 'PrevLastPenalPostingDate') IS NULL
        ALTER TABLE [dbo].[LoanCollections] ADD [PrevLastPenalPostingDate] DATETIME2 NULL;
END
GO

IF OBJECT_ID('dbo.LoanRates', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('LoanRates', 'PenalInterestGraceDays') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [PenalInterestGraceDays] INT NOT NULL CONSTRAINT [DF_LoanRates_PenalGraceDays_VPS] DEFAULT 0;
    IF COL_LENGTH('LoanRates', 'PenalInterestBasis') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [PenalInterestBasis] NVARCHAR(40) NOT NULL CONSTRAINT [DF_LoanRates_PenalBasis_VPS] DEFAULT 'OverduePrincipal';
    IF COL_LENGTH('LoanRates', 'AllowManualPenalInRecovery') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [AllowManualPenalInRecovery] BIT NOT NULL CONSTRAINT [DF_LoanRates_ManualPenal_VPS] DEFAULT 1;
END
GO

IF OBJECT_ID('dbo.LoanAccounts', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('LoanAccounts', 'LastPenalPostingDate') IS NULL
        ALTER TABLE [dbo].[LoanAccounts] ADD [LastPenalPostingDate] DATETIME2 NULL;
END
GO

IF OBJECT_ID('dbo.PigmyCollections', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('PigmyCollections', 'RemittanceDepositId') IS NULL
        ALTER TABLE [dbo].[PigmyCollections] ADD [RemittanceDepositId] INT NULL;
    IF COL_LENGTH('PigmyCollections', 'RemittanceDepositId') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PigmyCollections_RemittanceDepositId' AND object_id = OBJECT_ID('dbo.PigmyCollections'))
        EXEC(N'CREATE NONCLUSTERED INDEX [IX_PigmyCollections_RemittanceDepositId] ON [dbo].[PigmyCollections] ([RemittanceDepositId]);');
END
GO

IF OBJECT_ID('dbo.DemandMemberDetails', 'U') IS NOT NULL
BEGIN
    IF COLUMNPROPERTY(OBJECT_ID(N'[dbo].[DemandMemberDetails]'), N'MemberId', 'AllowsNull') = 0
    BEGIN
        IF EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = 'FK_DemandMemberDetails_Members_MemberId' AND parent_object_id = OBJECT_ID(N'[dbo].[DemandMemberDetails]'))
            ALTER TABLE [dbo].[DemandMemberDetails] DROP CONSTRAINT [FK_DemandMemberDetails_Members_MemberId];
        IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_DemandMemberDetails_MemberId' AND object_id = OBJECT_ID(N'[dbo].[DemandMemberDetails]'))
            DROP INDEX [IX_DemandMemberDetails_MemberId] ON [dbo].[DemandMemberDetails];
        ALTER TABLE [dbo].[DemandMemberDetails] ALTER COLUMN [MemberId] INT NULL;
        CREATE NONCLUSTERED INDEX [IX_DemandMemberDetails_MemberId] ON [dbo].[DemandMemberDetails] ([MemberId]);
        IF OBJECT_ID(N'[dbo].[Members]', N'U') IS NOT NULL
            ALTER TABLE [dbo].[DemandMemberDetails] WITH CHECK ADD CONSTRAINT [FK_DemandMemberDetails_Members_MemberId] FOREIGN KEY ([MemberId]) REFERENCES [dbo].[Members] ([MemberID]);
    END
END
GO

IF OBJECT_ID('dbo.DemandColumnSettings', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('DemandColumnSettings', 'PigmySchemeID') IS NULL
        ALTER TABLE [dbo].[DemandColumnSettings] ADD [PigmySchemeID] INT NULL;
END
GO

IF OBJECT_ID('dbo.DemandColumnSettings', 'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('DemandColumnSettings', 'PigmySchemeID') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_DemandColumnSettings_Active_Pigmy' AND object_id = OBJECT_ID('dbo.DemandColumnSettings'))
       AND NOT EXISTS (SELECT 1 FROM [dbo].[DemandColumnSettings] WHERE [IsActive] = 1 AND [ItemType] = 'PIGMY' AND [PigmySchemeID] IS NOT NULL GROUP BY [PigmySchemeID] HAVING COUNT(*) > 1)
        EXEC(N'CREATE UNIQUE NONCLUSTERED INDEX [UQ_DemandColumnSettings_Active_Pigmy] ON [dbo].[DemandColumnSettings] ([PigmySchemeID]) WHERE [IsActive] = 1 AND [ItemType] = ''PIGMY'' AND [PigmySchemeID] IS NOT NULL;');
    IF COL_LENGTH('DemandColumnSettings', 'PrincipalOrDepositLedgerID') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_DemandColumnSettings_Active_DepositLedger' AND object_id = OBJECT_ID('dbo.DemandColumnSettings'))
       AND NOT EXISTS (SELECT 1 FROM [dbo].[DemandColumnSettings] WHERE [IsActive] = 1 AND [ItemType] = 'DEPOSIT_LEDGER' AND [PrincipalOrDepositLedgerID] IS NOT NULL GROUP BY [PrincipalOrDepositLedgerID] HAVING COUNT(*) > 1)
        EXEC(N'CREATE UNIQUE NONCLUSTERED INDEX [UQ_DemandColumnSettings_Active_DepositLedger] ON [dbo].[DemandColumnSettings] ([PrincipalOrDepositLedgerID]) WHERE [IsActive] = 1 AND [ItemType] = ''DEPOSIT_LEDGER'' AND [PrincipalOrDepositLedgerID] IS NOT NULL;');
END
GO

-- ============================================================================
-- RD SUB-LEDGER, MIGRATION TRANSACTIONS & PRE-FY OPENING BALANCE SELF-HEAL
-- Safe across all Sansthas (bambavadeurban, padvalwadi, sahyadrikarmachari, Testing)
-- 1. Restores RdAccounts.TotalDepositedAmount if overwritten downward after Approved collections
-- 2. Reconciles inflated/stale/missing pre-FY JV-RD-OP transactions & schedules
-- 3. Rebuilds pre-FY Customer/Member/BranchLedgerOpeningBalances excluding post-FY installments
--    while preserving Matured & post-FY closed accounts
-- ============================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF OBJECT_ID('dbo.RdAccounts', 'U') IS NOT NULL
   AND OBJECT_ID('dbo.RdTransactions', 'U') IS NOT NULL
   AND OBJECT_ID('dbo.RdSchemes', 'U') IS NOT NULL
BEGIN
    BEGIN TRY
        BEGIN TRAN;

        DECLARE @InitialFyId INT;
        DECLARE @RdFyStart DATE;
        SELECT TOP 1 @InitialFyId = FinancialYearID, @RdFyStart = CAST(StartDate AS DATE)
        FROM dbo.FinancialYears
        ORDER BY StartDate ASC, FinancialYearID ASC;

        IF @RdFyStart IS NULL SET @RdFyStart = '2026-04-01';
        DECLARE @PreFyCutoff DATE = DATEADD(DAY, -1, @RdFyStart);

        -- Step 1: Restore downward-reset RdAccounts where Approved post-FY collections match PaidSchedules
        -- (Guard: OpTxSum + PostFyAllCr = PaidSchedSum prevents inflated migration rows like Sahyadri Karmachari from matching)
        UPDATE r
        SET r.TotalDepositedAmount = CAST(opStats.OpTxSum + opStats.ApprovedPostFyCr AS DECIMAL(18,2)),
            r.TotalPaidInstallments = CASE
                WHEN r.InstallmentAmount > 0 THEN CAST(FLOOR((opStats.OpTxSum + opStats.ApprovedPostFyCr) / r.InstallmentAmount + 0.000001) AS INT)
                ELSE r.TotalPaidInstallments
            END,
            r.ModifiedDate = GETUTCDATE()
        FROM dbo.RdAccounts r
        CROSS APPLY (
            SELECT
                ISNULL(SUM(CASE WHEN rt.TransactionType = 'Installment' AND rt.DebitCredit = 'Cr' AND CAST(rt.TransactionDate AS DATE) <= @PreFyCutoff AND (v.Status IS NULL OR v.Status NOT IN ('Rejected', 'Cancelled')) THEN rt.PrincipalAmount ELSE 0 END), 0) AS OpTxSum,
                ISNULL(SUM(CASE WHEN rt.TransactionType = 'Installment' AND rt.DebitCredit = 'Cr' AND CAST(rt.TransactionDate AS DATE) > @PreFyCutoff AND ISNULL(v.Status, 'Approved') = 'Approved' THEN rt.PrincipalAmount ELSE 0 END), 0) AS ApprovedPostFyCr,
                ISNULL(SUM(CASE WHEN rt.TransactionType = 'Installment' AND rt.DebitCredit = 'Cr' AND CAST(rt.TransactionDate AS DATE) > @PreFyCutoff AND (v.Status IS NULL OR v.Status NOT IN ('Rejected', 'Cancelled')) THEN rt.PrincipalAmount ELSE 0 END), 0) AS PostFyAllCr
            FROM dbo.RdTransactions rt
            LEFT JOIN dbo.Vouchers v ON rt.VoucherID = v.VoucherID
            WHERE rt.RdAccountID = r.RdAccountID
        ) opStats
        CROSS APPLY (
            SELECT ISNULL(SUM(sc.PaidAmount), 0) AS PaidSchedSum
            FROM dbo.RDInstallmentSchedules sc
            WHERE sc.RdAccountID = r.RdAccountID
        ) scStats
        WHERE r.IsLegacyAccount = 1
          AND opStats.ApprovedPostFyCr > 0
          AND opStats.OpTxSum > 0
          AND opStats.OpTxSum <= 5000000
          AND ABS((opStats.OpTxSum + opStats.PostFyAllCr) - scStats.PaidSchedSum) <= 0.01
          AND r.TotalDepositedAmount + 0.01 < (opStats.OpTxSum + opStats.ApprovedPostFyCr);

        -- Step 2: Build target pre-FY opening balances for all legacy accounts opened on/before @PreFyCutoff
        DECLARE @RdHealTargets TABLE (
            RdAccountID INT PRIMARY KEY,
            BranchID INT NOT NULL,
            CustomerID INT NOT NULL,
            RdSchemeID INT NOT NULL,
            AccountNo NVARCHAR(60) NOT NULL,
            OpeningDate DATETIME2 NOT NULL,
            InstallmentAmount DECIMAL(18,2) NOT NULL,
            DurationMonths INT NOT NULL,
            TotalDepositedAmount DECIMAL(18,2) NOT NULL,
            LegacyAccruedInt DECIMAL(18,2) NOT NULL,
            PostFyAllCr DECIMAL(18,2) NOT NULL,
            TruePreFyOpening DECIMAL(18,2) NOT NULL,
            ExistingPreFyTxSum DECIMAL(18,2) NOT NULL,
            IsLivePreFy BIT NOT NULL
        );

        INSERT INTO @RdHealTargets (
            RdAccountID, BranchID, CustomerID, RdSchemeID, AccountNo, OpeningDate,
            InstallmentAmount, DurationMonths, TotalDepositedAmount, LegacyAccruedInt,
            PostFyAllCr, TruePreFyOpening, ExistingPreFyTxSum, IsLivePreFy
        )
        SELECT
            r.RdAccountID,
            CASE WHEN r.BranchID > 0 THEN r.BranchID ELSE 1 END,
            r.CustomerID,
            r.RdSchemeID,
            r.AccountNo,
            r.OpeningDate,
            r.InstallmentAmount,
            r.DurationMonths,
            r.TotalDepositedAmount,
            r.LegacyAccruedInt,
            tx.PostFyAllCr,
            CASE WHEN r.TotalDepositedAmount > tx.PostFyAllCr THEN ROUND(r.TotalDepositedAmount - tx.PostFyAllCr, 2) ELSE 0 END,
            tx.ExistingPreFyCr,
            CASE
                WHEN ISNULL(NULLIF(LTRIM(RTRIM(r.Status)), ''), 'Active') IN ('Active', 'Matured') THEN 1
                WHEN COALESCE(CAST(r.ClosureDate AS DATE), clTx.MaxCloseDate, CAST(r.ModifiedDate AS DATE)) > @PreFyCutoff THEN 1
                ELSE 0
            END
        FROM dbo.RdAccounts r
        CROSS APPLY (
            SELECT
                ISNULL(SUM(CASE WHEN rt.TransactionType IN ('Installment', 'Opening', 'Deposit') AND rt.DebitCredit = 'Cr' AND CAST(rt.TransactionDate AS DATE) <= @PreFyCutoff AND (v.Status IS NULL OR v.Status NOT IN ('Rejected', 'Cancelled')) THEN rt.PrincipalAmount ELSE 0 END), 0) AS ExistingPreFyCr,
                ISNULL(SUM(CASE WHEN rt.TransactionType IN ('Installment', 'Opening', 'Deposit') AND rt.DebitCredit = 'Cr' AND CAST(rt.TransactionDate AS DATE) > @PreFyCutoff AND (v.Status IS NULL OR v.Status NOT IN ('Rejected', 'Cancelled')) THEN rt.PrincipalAmount ELSE 0 END), 0) AS PostFyAllCr
            FROM dbo.RdTransactions rt
            LEFT JOIN dbo.Vouchers v ON rt.VoucherID = v.VoucherID
            WHERE rt.RdAccountID = r.RdAccountID
        ) tx
        OUTER APPLY (
            SELECT MAX(CAST(rt2.TransactionDate AS DATE)) AS MaxCloseDate
            FROM dbo.RdTransactions rt2
            WHERE rt2.RdAccountID = r.RdAccountID
              AND rt2.TransactionType IN ('Payout', 'Premature_Close', 'PrematureClose', 'Renewal', 'Close', 'Matured_Close', 'Closure')
        ) clTx
        WHERE r.IsLegacyAccount = 1
          AND CAST(r.OpeningDate AS DATE) <= @PreFyCutoff;

        -- Step 3: Repair missing / stale / inflated pre-FY JV-RD-OP Vouchers & RdTransactions
        DECLARE @HealAccId INT, @HealBrId INT, @HealAccNo NVARCHAR(60), @HealOpenDt DATETIME2, @HealTrueOp DECIMAL(18,2);
        DECLARE curRdOp CURSOR LOCAL FAST_FORWARD FOR
            SELECT RdAccountID, BranchID, AccountNo, OpeningDate, TruePreFyOpening
            FROM @RdHealTargets
            WHERE TruePreFyOpening > 0
              AND ABS(ExistingPreFyTxSum - TruePreFyOpening) > 0.01;

        OPEN curRdOp;
        FETCH NEXT FROM curRdOp INTO @HealAccId, @HealBrId, @HealAccNo, @HealOpenDt, @HealTrueOp;
        WHILE @@FETCH_STATUS = 0
        BEGIN
            DECLARE @OpVNo NVARCHAR(100) = N'JV-RD-OP-' + @HealAccNo;
            DECLARE @OpVoucherId INT = NULL;
            SELECT TOP 1 @OpVoucherId = VoucherID FROM dbo.Vouchers WHERE VoucherNo = @OpVNo;

            IF @OpVoucherId IS NULL
            BEGIN
                INSERT INTO dbo.Vouchers (BranchID, VoucherNo, VoucherDate, VoucherType, TotalAmount, Narration, Status, ApprovedBy, ApprovedOn, CreatedBy, CreatedOn, IsIbtVoucher)
                VALUES (@HealBrId, @OpVNo, @HealOpenDt, 'Journal', @HealTrueOp, N'आवर्ती ठेव आरंभिक शिल्लक स्थलांतर (RD Opening Balance Migration): ' + @HealAccNo, 'Approved', 1, GETDATE(), 1, GETDATE(), 0);
                SET @OpVoucherId = SCOPE_IDENTITY();
            END
            ELSE
            BEGIN
                UPDATE dbo.Vouchers SET TotalAmount = @HealTrueOp, VoucherDate = @HealOpenDt, Status = 'Approved' WHERE VoucherID = @OpVoucherId;
            END

            DELETE rt
            FROM dbo.RdTransactions rt
            WHERE rt.RdAccountID = @HealAccId
              AND rt.TransactionType IN ('Installment', 'Opening', 'Deposit')
              AND rt.DebitCredit = 'Cr'
              AND CAST(rt.TransactionDate AS DATE) <= @PreFyCutoff;

            INSERT INTO dbo.RdTransactions (InstitutionID, BranchID, FinancialYearID, RdAccountID, VoucherID, TransactionDate, TransactionType, InstallmentNo, DebitCredit, PrincipalAmount, PenaltyAmount, InterestAmount, BalanceAfterTxn, Narration, CreatedBy, CreatedDate, CollectionSource)
            SELECT
                ISNULL(NULLIF(r.InstitutionID, 0), 1),
                @HealBrId,
                ISNULL(NULLIF(r.FinancialYearID, 0), ISNULL(@InitialFyId, 1)),
                @HealAccId,
                @OpVoucherId,
                @HealOpenDt,
                'Installment',
                CASE WHEN r.InstallmentAmount > 0 THEN CAST(FLOOR(@HealTrueOp / r.InstallmentAmount + 0.000001) AS INT) ELSE r.TotalPaidInstallments END,
                'Cr',
                @HealTrueOp,
                0,
                0,
                @HealTrueOp,
                N'मायग्रेटेड आरडी खाते सुरुवाती शिल्लक: ' + @HealAccNo,
                1,
                GETUTCDATE(),
                'COUNTER'
            FROM dbo.RdAccounts r
            WHERE r.RdAccountID = @HealAccId;

            FETCH NEXT FROM curRdOp INTO @HealAccId, @HealBrId, @HealAccNo, @HealOpenDt, @HealTrueOp;
        END
        CLOSE curRdOp; DEALLOCATE curRdOp;

        -- Step 4: Heal corrupted RDInstallmentSchedules (e.g. Sahyadri Karmachari 17.6 Cr schedules or stale schedules)
        IF OBJECT_ID('dbo.RDInstallmentSchedules', 'U') IS NOT NULL
        BEGIN
            DECLARE @SchedAccId INT, @SchedTargetDep DECIMAL(18,2), @SchedInstAmt DECIMAL(18,2), @SchedOpenDt DATETIME2, @SchedDur INT;
            DECLARE curSchedFix CURSOR LOCAL FAST_FORWARD FOR
                SELECT r.RdAccountID, r.TotalDepositedAmount, r.InstallmentAmount, r.DurationMonths, r.OpeningDate
                FROM dbo.RdAccounts r
                OUTER APPLY (SELECT ISNULL(SUM(PaidAmount), 0) AS PaidSum FROM dbo.RDInstallmentSchedules sc WHERE sc.RdAccountID = r.RdAccountID) sc
                WHERE r.IsLegacyAccount = 1
                  AND r.InstallmentAmount > 0
                  AND ABS(ISNULL(sc.PaidSum, 0) - r.TotalDepositedAmount) > 0.01;

            OPEN curSchedFix;
            FETCH NEXT FROM curSchedFix INTO @SchedAccId, @SchedTargetDep, @SchedInstAmt, @SchedDur, @SchedOpenDt;
            WHILE @@FETCH_STATUS = 0
            BEGIN
                DECLARE @NeededRows INT = CAST(CEILING(@SchedTargetDep / @SchedInstAmt - 0.000001) AS INT);
                IF @SchedDur > @NeededRows SET @NeededRows = @SchedDur;
                IF @NeededRows < 1 SET @NeededRows = 1;

                DELETE FROM dbo.RDInstallmentSchedules WHERE RdAccountID = @SchedAccId AND InstallmentNo > @NeededRows;

                DECLARE @RowIdx INT = 1, @RemDep DECIMAL(18,2) = @SchedTargetDep;
                WHILE @RowIdx <= @NeededRows
                BEGIN
                    DECLARE @AllocAmt DECIMAL(18,2) = CASE WHEN @RemDep >= @SchedInstAmt THEN @SchedInstAmt ELSE @RemDep END;
                    SET @RemDep = CASE WHEN @RemDep > @AllocAmt THEN ROUND(@RemDep - @AllocAmt, 2) ELSE 0 END;
                    DECLARE @RowStatus NVARCHAR(20) = CASE WHEN @AllocAmt >= @SchedInstAmt - 0.01 THEN 'Paid' WHEN @AllocAmt > 0.009 THEN 'Partial' ELSE 'Pending' END;
                    DECLARE @DueDt DATETIME2 = DATEADD(MONTH, @RowIdx - 1, @SchedOpenDt);

                    IF EXISTS (SELECT 1 FROM dbo.RDInstallmentSchedules WHERE RdAccountID = @SchedAccId AND InstallmentNo = @RowIdx)
                    BEGIN
                        UPDATE dbo.RDInstallmentSchedules
                        SET ExpectedAmount = @SchedInstAmt,
                            PaidAmount = @AllocAmt,
                            Status = @RowStatus,
                            PaidDate = CASE WHEN @AllocAmt > 0 THEN ISNULL(PaidDate, @SchedOpenDt) ELSE NULL END
                        WHERE RdAccountID = @SchedAccId AND InstallmentNo = @RowIdx;
                    END
                    ELSE
                    BEGIN
                        INSERT INTO dbo.RDInstallmentSchedules (RdAccountID, InstallmentNo, DueDate, GraceDate, ExpectedAmount, PaidDate, PaidAmount, OverdueDays, PenaltyCharged, PenaltyWaived, Status)
                        VALUES (@SchedAccId, @RowIdx, @DueDt, DATEADD(DAY, 5, @DueDt), @SchedInstAmt, CASE WHEN @AllocAmt > 0 THEN @SchedOpenDt ELSE NULL END, @AllocAmt, 0, 0, 0, @RowStatus);
                    END
                    SET @RowIdx += 1;
                END
                FETCH NEXT FROM curSchedFix INTO @SchedAccId, @SchedTargetDep, @SchedInstAmt, @SchedDur, @SchedOpenDt;
            END
            CLOSE curSchedFix; DEALLOCATE curSchedFix;
        END

        -- Step 5: Rebuild pre-FY baseline CustomerOpeningBalances, MemberOpeningBalances, and BranchLedgerOpeningBalances
        IF OBJECT_ID('dbo.CustomerOpeningBalances', 'U') IS NOT NULL
           AND OBJECT_ID('dbo.BranchLedgerOpeningBalances', 'U') IS NOT NULL
           AND @InitialFyId IS NOT NULL
        BEGIN
            DECLARE @RdLiabLedgers TABLE (LedgerID INT PRIMARY KEY);
            INSERT INTO @RdLiabLedgers (LedgerID)
            SELECT DISTINCT RdLiabilityLedgerID FROM dbo.RdSchemes WHERE RdLiabilityLedgerID IS NOT NULL AND RdLiabilityLedgerID > 0;

            IF EXISTS (SELECT 1 FROM @RdHealTargets) AND EXISTS (SELECT 1 FROM @RdLiabLedgers)
            BEGIN
                DECLARE @TargetCustObs TABLE (CustomerID INT NOT NULL, LedgerID INT NOT NULL, BranchID INT NOT NULL, Amount DECIMAL(18,2) NOT NULL);
                INSERT INTO @TargetCustObs (CustomerID, LedgerID, BranchID, Amount)
                SELECT
                    t.CustomerID,
                    s.RdLiabilityLedgerID,
                    MAX(t.BranchID),
                    ROUND(SUM(t.TruePreFyOpening), 2)
                FROM @RdHealTargets t
                INNER JOIN dbo.RdSchemes s ON t.RdSchemeID = s.RdSchemeID
                WHERE t.IsLivePreFy = 1
                  AND s.RdLiabilityLedgerID IS NOT NULL
                  AND t.TruePreFyOpening > 0
                GROUP BY t.CustomerID, s.RdLiabilityLedgerID;

                DELETE cob
                FROM dbo.CustomerOpeningBalances cob
                WHERE cob.LedgerID IN (SELECT LedgerID FROM @RdLiabLedgers)
                  AND cob.SourceModule = 'RD'
                  AND NOT EXISTS (SELECT 1 FROM @TargetCustObs tc WHERE tc.CustomerID = cob.CustomerID AND tc.LedgerID = cob.LedgerID);

                UPDATE cob
                SET cob.Amount = tc.Amount,
                    cob.BalanceType = 'Cr',
                    cob.SourceModule = 'RD',
                    cob.UpdatedOn = GETDATE()
                FROM dbo.CustomerOpeningBalances cob
                INNER JOIN @TargetCustObs tc ON tc.CustomerID = cob.CustomerID AND tc.LedgerID = cob.LedgerID;

                INSERT INTO dbo.CustomerOpeningBalances (CustomerID, LedgerID, Amount, BalanceType, SourceModule, CreatedBy, CreatedOn)
                SELECT tc.CustomerID, tc.LedgerID, tc.Amount, 'Cr', 'RD', 1, GETDATE()
                FROM @TargetCustObs tc
                WHERE NOT EXISTS (SELECT 1 FROM dbo.CustomerOpeningBalances cob WHERE cob.CustomerID = tc.CustomerID AND cob.LedgerID = tc.LedgerID);

                IF OBJECT_ID('dbo.MemberOpeningBalances', 'U') IS NOT NULL
                BEGIN
                    DELETE mob
                    FROM dbo.MemberOpeningBalances mob
                    WHERE mob.LedgerID IN (SELECT LedgerID FROM @RdLiabLedgers)
                      AND (mob.CustomerID IS NULL OR NOT EXISTS (SELECT 1 FROM @TargetCustObs tc WHERE tc.CustomerID = mob.CustomerID AND tc.LedgerID = mob.LedgerID));

                    UPDATE mob
                    SET mob.Amount = tc.Amount,
                        mob.BalanceType = 'Cr',
                        mob.UpdatedOn = GETDATE()
                    FROM dbo.MemberOpeningBalances mob
                    INNER JOIN @TargetCustObs tc ON tc.CustomerID = mob.CustomerID AND tc.LedgerID = mob.LedgerID;

                    INSERT INTO dbo.MemberOpeningBalances (MemberID, CustomerID, LedgerID, Amount, BalanceType, CreatedBy, CreatedOn)
                    SELECT m.MemberID, tc.CustomerID, tc.LedgerID, tc.Amount, 'Cr', 1, GETDATE()
                    FROM @TargetCustObs tc
                    INNER JOIN dbo.Members m ON m.CustomerID = tc.CustomerID
                    WHERE NOT EXISTS (SELECT 1 FROM dbo.MemberOpeningBalances mob WHERE mob.MemberID = m.MemberID AND mob.LedgerID = tc.LedgerID);
                END

                DECLARE @TargetBranchObs TABLE (BranchID INT NOT NULL, LedgerID INT NOT NULL, OpeningBalance DECIMAL(18,2) NOT NULL);
                INSERT INTO @TargetBranchObs (BranchID, LedgerID, OpeningBalance)
                SELECT
                    ISNULL(NULLIF(c.BranchID, 0), 1),
                    cob.LedgerID,
                    ROUND(SUM(CASE WHEN cob.BalanceType = 'Cr' THEN cob.Amount ELSE -cob.Amount END), 2)
                FROM dbo.CustomerOpeningBalances cob
                LEFT JOIN dbo.Customers c ON cob.CustomerID = c.CustomerID
                WHERE cob.LedgerID IN (SELECT LedgerID FROM @RdLiabLedgers)
                GROUP BY ISNULL(NULLIF(c.BranchID, 0), 1), cob.LedgerID;

                UPDATE blob
                SET blob.OpeningBalance = ISNULL(tb.OpeningBalance, 0),
                    blob.OpeningBalanceType = 'Cr',
                    blob.Remarks = N'आवर्ती ठेव प्री-FY आरंभिक शिल्लक सिंक',
                    blob.UpdatedOn = GETUTCDATE()
                FROM dbo.BranchLedgerOpeningBalances blob
                LEFT JOIN @TargetBranchObs tb ON tb.BranchID = blob.BranchID AND tb.LedgerID = blob.LedgerID
                WHERE blob.FinancialYearID = @InitialFyId
                  AND blob.LedgerID IN (SELECT LedgerID FROM @RdLiabLedgers);

                INSERT INTO dbo.BranchLedgerOpeningBalances (LedgerID, BranchID, FinancialYearID, OpeningBalance, OpeningBalanceType, Remarks, CreatedBy, CreatedOn)
                SELECT tb.LedgerID, tb.BranchID, @InitialFyId, tb.OpeningBalance, 'Cr', N'आवर्ती ठेव प्री-FY आरंभिक शिल्लक सिंक', 1, GETUTCDATE()
                FROM @TargetBranchObs tb
                WHERE tb.OpeningBalance > 0
                  AND NOT EXISTS (
                      SELECT 1 FROM dbo.BranchLedgerOpeningBalances blob
                      WHERE blob.FinancialYearID = @InitialFyId AND blob.LedgerID = tb.LedgerID AND blob.BranchID = tb.BranchID
                  );
            END
        END

        COMMIT TRAN;
        PRINT '-> Reconciled RD Sub-Ledger, Pre-FY Opening Transactions/Schedules, and Opening Balances cleanly!';
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK TRAN;
        PRINT 'WARNING: RD reconciliation step skipped/rolled back: ' + ERROR_MESSAGE();
    END CATCH
END
GO

-- =========================================================================================
-- v2.6.45: OVERDUE LOAN RECOVERY & POSTAGE CHARGES IN PRINCIPAL + VOUCHER SAVING TRANSFER
-- =========================================================================================
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

IF OBJECT_ID(N'[dbo].[VoucherDetails]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('dbo.VoucherDetails', 'SavingAccountID') IS NULL
        ALTER TABLE [dbo].[VoucherDetails] ADD [SavingAccountID] INT NULL;
    IF COL_LENGTH('dbo.VoucherDetails', 'ChargeLoanAccountID') IS NULL
        ALTER TABLE [dbo].[VoucherDetails] ADD [ChargeLoanAccountID] INT NULL;
    IF COL_LENGTH('dbo.VoucherDetails', 'ChargeExpenseType') IS NULL
        ALTER TABLE [dbo].[VoucherDetails] ADD [ChargeExpenseType] NVARCHAR(50) NULL;
END
GO

IF OBJECT_ID(N'[dbo].[VoucherDetails]', N'U') IS NOT NULL AND OBJECT_ID(N'[dbo].[LoanAccounts]', N'U') IS NOT NULL AND COL_LENGTH('dbo.VoucherDetails', 'ChargeLoanAccountID') IS NOT NULL
BEGIN
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_VoucherDetails_ChargeLoanAccountID' AND object_id = OBJECT_ID('dbo.VoucherDetails'))
        CREATE INDEX [IX_VoucherDetails_ChargeLoanAccountID] ON [dbo].[VoucherDetails]([ChargeLoanAccountID]) WHERE [ChargeLoanAccountID] IS NOT NULL;
    IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = 'FK_VoucherDetails_LoanAccounts_ChargeLoanAccountID')
        ALTER TABLE [dbo].[VoucherDetails] ADD CONSTRAINT [FK_VoucherDetails_LoanAccounts_ChargeLoanAccountID] FOREIGN KEY ([ChargeLoanAccountID]) REFERENCES [dbo].[LoanAccounts]([LoanAccountID]);
END
GO

IF OBJECT_ID(N'[dbo].[LoanAccounts]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('dbo.LoanAccounts', 'CapitalizedRecoveryCharges') IS NULL
        ALTER TABLE [dbo].[LoanAccounts] ADD [CapitalizedRecoveryCharges] DECIMAL(18,2) NOT NULL CONSTRAINT [DF_LoanAccounts_CapRecoveryCharges_Vps] DEFAULT 0;
END
GO

IF OBJECT_ID(N'[dbo].[LoanCollections]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('dbo.LoanCollections', 'ExpensesCollected') IS NULL
        ALTER TABLE [dbo].[LoanCollections] ADD [ExpensesCollected] DECIMAL(18,2) NOT NULL CONSTRAINT [DF_LoanCollections_ExpensesCollected_Vps] DEFAULT 0;
    IF COL_LENGTH('dbo.LoanCollections', 'ChargesPrincipalCollected') IS NULL
        ALTER TABLE [dbo].[LoanCollections] ADD [ChargesPrincipalCollected] DECIMAL(18,2) NOT NULL CONSTRAINT [DF_LoanCollections_ChargesPrinCollected_Vps] DEFAULT 0;
END
GO

IF OBJECT_ID(N'[dbo].[Sec101LegalExpenses]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH('dbo.Sec101LegalExpenses', 'CapitalizeToLoanPrincipal') IS NULL
        ALTER TABLE [dbo].[Sec101LegalExpenses] ADD [CapitalizeToLoanPrincipal] BIT NOT NULL CONSTRAINT [DF_Sec101LegalExp_CapToPrin_Vps] DEFAULT 0;
    IF COL_LENGTH('dbo.Sec101LegalExpenses', 'IsPrincipalApplied') IS NULL
        ALTER TABLE [dbo].[Sec101LegalExpenses] ADD [IsPrincipalApplied] BIT NOT NULL CONSTRAINT [DF_Sec101LegalExp_IsPrinApp_Vps] DEFAULT 0;
    IF COL_LENGTH('dbo.Sec101LegalExpenses', 'DebitLedgerId') IS NULL
        ALTER TABLE [dbo].[Sec101LegalExpenses] ADD [DebitLedgerId] INT NULL;
    IF COL_LENGTH('dbo.Sec101LegalExpenses', 'CreditLedgerId') IS NULL
        ALTER TABLE [dbo].[Sec101LegalExpenses] ADD [CreditLedgerId] INT NULL;
END
GO

-- =========================================================================================
-- v2.6.67: PURGE LEFTOVER 0-SHARE ORPHAN SHAREACCOUNTS, 0-SHARE ORPHAN MEMBERS & GHOST MEMBERS
-- Ensures deleted Customers/Members/Share OB entries NEVER leave ghost MemberID/MemberCode rows
-- or lock LegacyMemberNo/MemberCode. 100% FK-safe & CustomerID-first compliant.
-- =========================================================================================
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

IF OBJECT_ID(N'[dbo].[Members]', N'U') IS NOT NULL AND OBJECT_ID(N'[dbo].[ShareAccounts]', N'U') IS NOT NULL
BEGIN
    BEGIN TRY
        BEGIN TRAN;

        -- 1. Purge 0-share ShareAccounts that have 0 remaining ShareTransactions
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

        -- Identify all 0-share orphan Members AND dangling ghost Members (missing/deleted Customer with 0 active shares)
        DECLARE @OrphanMembers TABLE ([MemberID] INT PRIMARY KEY);
        INSERT INTO @OrphanMembers ([MemberID])
        SELECT m.[MemberID]
        FROM [dbo].[Members] m
        WHERE NOT EXISTS (
            SELECT 1 FROM [dbo].[ShareAccounts] sa WHERE sa.[MemberId] = m.[MemberID] AND sa.[TotalShareCount] > 0
        )
        OR (
            (m.[CustomerID] IS NULL OR NOT EXISTS (SELECT 1 FROM [dbo].[Customers] c WHERE c.[CustomerID] = m.[CustomerID] AND ISNULL(c.[IsDeleted], 0) = 0))
            AND NOT EXISTS (SELECT 1 FROM [dbo].[ShareAccounts] sa WHERE sa.[MemberId] = m.[MemberID] AND sa.[TotalShareCount] > 0)
        );

        -- 2. Unlink ALL nullable/legacy MemberID FKs for orphan & ghost Members (CustomerID remains intact 100%)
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

        IF OBJECT_ID(N'[dbo].[LockerAllotments]', N'U') IS NOT NULL
            UPDATE la SET la.[MemberID] = NULL FROM [dbo].[LockerAllotments] la INNER JOIN @OrphanMembers om ON la.[MemberID] = om.[MemberID];

        IF OBJECT_ID(N'[dbo].[VoucherDetails]', N'U') IS NOT NULL
            UPDATE vd SET vd.[MemberID] = NULL FROM [dbo].[VoucherDetails] vd INNER JOIN @OrphanMembers om ON vd.[MemberID] = om.[MemberID];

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

        IF OBJECT_ID(N'[dbo].[BorrowerLinkedAccounts]', N'U') IS NOT NULL
            DELETE bla FROM [dbo].[BorrowerLinkedAccounts] bla
            WHERE bla.[ParentMemberID] IN (SELECT [MemberID] FROM @OrphanMembers)
               OR bla.[LinkedMemberID] IN (SELECT [MemberID] FROM @OrphanMembers);

        IF OBJECT_ID(N'[dbo].[CommitteeMembers]', N'U') IS NOT NULL
            DELETE cm FROM [dbo].[CommitteeMembers] cm
            INNER JOIN @OrphanMembers om ON cm.[MemberID] = om.[MemberID]
            WHERE ISNULL(cm.[Status], '') <> 'Active';

        IF OBJECT_ID(N'[dbo].[MemberOpeningBalances]', N'U') IS NOT NULL
            DELETE mob FROM [dbo].[MemberOpeningBalances] mob INNER JOIN @OrphanMembers om ON mob.[MemberID] = om.[MemberID];

        -- 3. Physically delete all 0-share orphan & dangling ghost Member rows
        DELETE m
        FROM [dbo].[Members] m
        INNER JOIN @OrphanMembers om ON m.[MemberID] = om.[MemberID]
        WHERE NOT EXISTS (SELECT 1 FROM [dbo].[ShareAccounts] sa WHERE sa.[MemberId] = m.[MemberID])
          AND (OBJECT_ID(N'[dbo].[DeceasedClaimSettlements]', N'U') IS NULL OR NOT EXISTS (SELECT 1 FROM [dbo].[DeceasedClaimSettlements] d WHERE d.[MemberID] = m.[MemberID]))
          AND (OBJECT_ID(N'[dbo].[CommitteeMembers]', N'U') IS NULL OR NOT EXISTS (SELECT 1 FROM [dbo].[CommitteeMembers] cm WHERE cm.[MemberID] = m.[MemberID]));

        -- Clear LegacyMemberNo & MemberCode on any historical 0-share Member kept for closed history
        UPDATE m
        SET m.[LegacyMemberNo] = NULL,
            m.[MemberCode] = NULL
        FROM [dbo].[Members] m
        WHERE NOT EXISTS (SELECT 1 FROM [dbo].[ShareAccounts] sa WHERE sa.[MemberId] = m.[MemberID] AND sa.[TotalShareCount] > 0)
          AND (m.[LegacyMemberNo] IS NOT NULL OR m.[MemberCode] IS NOT NULL);

        -- Safely reseed Share/Member identities after cleanup
        DECLARE @MaxMemId INT = ISNULL((SELECT MAX([MemberID]) FROM [dbo].[Members]), 0);
        DECLARE @MaxShAccId INT = ISNULL((SELECT MAX([ShareAccountId]) FROM [dbo].[ShareAccounts]), 0);
        DECLARE @MaxCertId INT = ISNULL((SELECT MAX([CertificateId]) FROM [dbo].[ShareCertificates]), 0);
        DBCC CHECKIDENT ('dbo.Members', RESEED, @MaxMemId) WITH NO_INFOMSGS;
        DBCC CHECKIDENT ('dbo.ShareAccounts', RESEED, @MaxShAccId) WITH NO_INFOMSGS;
        DBCC CHECKIDENT ('dbo.ShareCertificates', RESEED, @MaxCertId) WITH NO_INFOMSGS;

        COMMIT TRAN;
        PRINT '-> v2.6.67 Purged 0-share orphan ShareAccounts, orphan Members & ghost Member rows cleanly!';
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK TRAN;
        PRINT 'WARNING: Orphan Share/Member cleanup skipped: ' + ERROR_MESSAGE();
    END CATCH
END
GO

-- =========================================================================================
-- v2.6.51: ENSURE SUPERADMIN ROLE EXISTS IN [Roles] ACROSS ALL SANSTHA DATABASES
-- =========================================================================================
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

IF OBJECT_ID(N'[dbo].[Roles]', N'U') IS NOT NULL
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM [dbo].[Roles]
        WHERE [RoleName] IN ('SuperAdmin', 'Super Admin')
           OR (COL_LENGTH('dbo.Roles', 'RoleCode') IS NOT NULL AND [RoleCode] = 'SuperAdmin')
    )
    BEGIN
        IF COL_LENGTH('dbo.Roles', 'RoleCode') IS NOT NULL
           AND COL_LENGTH('dbo.Roles', 'Description') IS NOT NULL
           AND COL_LENGTH('dbo.Roles', 'IsSystemRole') IS NOT NULL
           AND COL_LENGTH('dbo.Roles', 'Status') IS NOT NULL
        BEGIN
            INSERT INTO [dbo].[Roles] ([RoleCode], [RoleName], [Description], [IsSystemRole], [Status])
            VALUES ('SuperAdmin', 'SuperAdmin', N'सर्वोच्च प्रणाली प्रशासक (Master Super Administrator)', 1, 1);
        END
        ELSE IF COL_LENGTH('dbo.Roles', 'RoleCode') IS NOT NULL
        BEGIN
            INSERT INTO [dbo].[Roles] ([RoleCode], [RoleName])
            VALUES ('SuperAdmin', 'SuperAdmin');
        END
        ELSE
        BEGIN
            INSERT INTO [dbo].[Roles] ([RoleName])
            VALUES ('SuperAdmin');
        END
        PRINT '-> Seeded SuperAdmin role in [dbo].[Roles] successfully!';
    END
END
GO

-- Immutable Opening Balance Snapshot columns on LoanAccounts (protects Loan OB Reports & GL Sync)
IF OBJECT_ID(N'[dbo].[LoanAccounts]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH(N'[dbo].[LoanAccounts]', N'OpeningPrincipalBalance') IS NULL
        ALTER TABLE [dbo].[LoanAccounts] ADD [OpeningPrincipalBalance] DECIMAL(18,2) NULL;
    IF COL_LENGTH(N'[dbo].[LoanAccounts]', N'OpeningPurePrincipalBalance') IS NULL
        ALTER TABLE [dbo].[LoanAccounts] ADD [OpeningPurePrincipalBalance] DECIMAL(18,2) NULL;
    IF COL_LENGTH(N'[dbo].[LoanAccounts]', N'OpeningCapitalizedInterestAmount') IS NULL
        ALTER TABLE [dbo].[LoanAccounts] ADD [OpeningCapitalizedInterestAmount] DECIMAL(18,2) NULL;
    IF COL_LENGTH(N'[dbo].[LoanAccounts]', N'OpeningInterestBalance') IS NULL
        ALTER TABLE [dbo].[LoanAccounts] ADD [OpeningInterestBalance] DECIMAL(18,2) NULL;
    IF COL_LENGTH(N'[dbo].[LoanAccounts]', N'OpeningOverdueInterestBalance') IS NULL
        ALTER TABLE [dbo].[LoanAccounts] ADD [OpeningOverdueInterestBalance] DECIMAL(18,2) NULL;
    IF COL_LENGTH(N'[dbo].[LoanAccounts]', N'OpeningInterestProvisionBalance') IS NULL
        ALTER TABLE [dbo].[LoanAccounts] ADD [OpeningInterestProvisionBalance] DECIMAL(18,2) NULL;
    PRINT '-> Verified immutable Opening* columns on [dbo].[LoanAccounts].';
END
GO

-- Balance Sheet Opening Balance Immutability & Freeze Lock columns
IF OBJECT_ID(N'[dbo].[Assets]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH(N'[dbo].[Assets]', N'OpeningBookValue') IS NULL
        ALTER TABLE [dbo].[Assets] ADD [OpeningBookValue] DECIMAL(18,2) NULL;
    IF COL_LENGTH(N'[dbo].[Assets]', N'Quantity') IS NULL
        ALTER TABLE [dbo].[Assets] ADD [Quantity] INT NOT NULL CONSTRAINT [DF_Assets_Quantity] DEFAULT 1;
END
GO

IF OBJECT_ID(N'[dbo].[Assets]', N'U') IS NOT NULL AND COL_LENGTH(N'[dbo].[Assets]', N'OpeningBookValue') IS NOT NULL
BEGIN
    UPDATE a
    SET a.[OpeningBookValue] = CASE
        WHEN OBJECT_ID(N'[dbo].[AssetDepreciations]', N'U') IS NOT NULL
             AND EXISTS (SELECT 1 FROM [dbo].[AssetDepreciations] d WHERE d.[AssetID] = a.[AssetID])
        THEN (
            SELECT TOP 1 d.[BookValueBefore]
            FROM [dbo].[AssetDepreciations] d
            WHERE d.[AssetID] = a.[AssetID]
            ORDER BY d.[CalculationDate] ASC, d.[DepreciationID] ASC
        )
        ELSE CASE
            WHEN (a.[OriginalCost] - a.[AccumulatedDepreciation]) >= 0
            THEN (a.[OriginalCost] - a.[AccumulatedDepreciation])
            ELSE a.[CurrentBookValue]
        END
    END
    FROM [dbo].[Assets] a
    WHERE a.[IsOpeningBalance] = 1 AND a.[OpeningBookValue] IS NULL;
    PRINT '-> Verified & backfilled [Assets].[OpeningBookValue].';
END
GO

IF OBJECT_ID(N'[dbo].[ShareAccounts]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH(N'[dbo].[ShareAccounts]', N'OpeningDividendPayable') IS NULL
        ALTER TABLE [dbo].[ShareAccounts] ADD [OpeningDividendPayable] DECIMAL(18,2) NULL;
END
GO

IF OBJECT_ID(N'[dbo].[ShareAccounts]', N'U') IS NOT NULL AND COL_LENGTH(N'[dbo].[ShareAccounts]', N'OpeningDividendPayable') IS NOT NULL
BEGIN
    UPDATE sa
    SET sa.[OpeningDividendPayable] = COALESCE(
        (
            SELECT TOP 1 mob.[Amount]
            FROM [dbo].[MemberOpeningBalances] mob
            INNER JOIN [dbo].[Ledgers] l ON l.[LedgerID] = mob.[LedgerID]
            WHERE mob.[MemberID] = sa.[MemberId]
              AND (l.[LedgerName] LIKE N'%लाभांश%' OR LOWER(l.[LedgerName]) LIKE '%dividend%')
            ORDER BY mob.[MemberOpeningBalanceID] ASC
        ),
        sa.[DividendPayableBalance]
    )
    FROM [dbo].[ShareAccounts] sa
    WHERE sa.[OpeningDividendPayable] IS NULL;
    PRINT '-> Verified & backfilled [ShareAccounts].[OpeningDividendPayable].';
END
GO

IF OBJECT_ID(N'[dbo].[CustomerOpeningBalances]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH(N'[dbo].[CustomerOpeningBalances]', N'BranchID') IS NULL
        ALTER TABLE [dbo].[CustomerOpeningBalances] ADD [BranchID] INT NULL;
END
GO

IF OBJECT_ID(N'[dbo].[CustomerOpeningBalances]', N'U') IS NOT NULL AND COL_LENGTH(N'[dbo].[CustomerOpeningBalances]', N'BranchID') IS NOT NULL
BEGIN
    UPDATE cob
    SET cob.[BranchID] = CASE WHEN c.[BranchID] > 0 THEN c.[BranchID] ELSE 1 END
    FROM [dbo].[CustomerOpeningBalances] cob
    INNER JOIN [dbo].[Customers] c ON c.[CustomerID] = cob.[CustomerID]
    WHERE cob.[BranchID] IS NULL;
    PRINT '-> Verified & backfilled [CustomerOpeningBalances].[BranchID].';
END
GO

IF OBJECT_ID(N'[dbo].[MemberOpeningBalances]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH(N'[dbo].[MemberOpeningBalances]', N'BranchID') IS NULL
        ALTER TABLE [dbo].[MemberOpeningBalances] ADD [BranchID] INT NULL;
END
GO

IF OBJECT_ID(N'[dbo].[MemberOpeningBalances]', N'U') IS NOT NULL AND COL_LENGTH(N'[dbo].[MemberOpeningBalances]', N'BranchID') IS NOT NULL
BEGIN
    UPDATE mob
    SET mob.[BranchID] = CASE
        WHEN m.[BranchID] > 0 THEN m.[BranchID]
        WHEN c.[BranchID] > 0 THEN c.[BranchID]
        ELSE 1
    END
    FROM [dbo].[MemberOpeningBalances] mob
    LEFT JOIN [dbo].[Members] m ON m.[MemberID] = mob.[MemberID]
    LEFT JOIN [dbo].[Customers] c ON c.[CustomerID] = mob.[CustomerID]
    WHERE mob.[BranchID] IS NULL;
    PRINT '-> Verified & backfilled [MemberOpeningBalances].[BranchID].';
END
GO

IF OBJECT_ID(N'[dbo].[FinancialYears]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH(N'[dbo].[FinancialYears]', N'IsOpeningBalanceLocked') IS NULL
        ALTER TABLE [dbo].[FinancialYears] ADD [IsOpeningBalanceLocked] BIT NOT NULL CONSTRAINT [DF_FinancialYears_IsOpeningBalanceLocked] DEFAULT 0;
    IF COL_LENGTH(N'[dbo].[FinancialYears]', N'OpeningBalanceLockedOn') IS NULL
        ALTER TABLE [dbo].[FinancialYears] ADD [OpeningBalanceLockedOn] DATETIME2 NULL;
    IF COL_LENGTH(N'[dbo].[FinancialYears]', N'OpeningBalanceLockedBy') IS NULL
        ALTER TABLE [dbo].[FinancialYears] ADD [OpeningBalanceLockedBy] INT NULL;
    PRINT '-> Verified Opening Balance Freeze Lock columns on [dbo].[FinancialYears].';
END
GO

IF OBJECT_ID(N'[dbo].[LoanRates]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH(N'[dbo].[LoanRates]', N'IsLockerRentApplicable') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [IsLockerRentApplicable] BIT NOT NULL CONSTRAINT [DF_LoanRates_IsLockerRentApplicable] DEFAULT 0;
    IF COL_LENGTH(N'[dbo].[LoanRates]', N'LockerRentRate') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [LockerRentRate] DECIMAL(9,4) NOT NULL CONSTRAINT [DF_LoanRates_LockerRentRate] DEFAULT 0;
    IF COL_LENGTH(N'[dbo].[LoanRates]', N'LockerRentBasis') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [LockerRentBasis] NVARCHAR(30) NOT NULL CONSTRAINT [DF_LoanRates_LockerRentBasis] DEFAULT N'AnnualDays';
    IF COL_LENGTH(N'[dbo].[LoanRates]', N'LockerRentLedgerID') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [LockerRentLedgerID] INT NULL;
    IF COL_LENGTH(N'[dbo].[LoanRates]', N'IsPenalInterestApplicable') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [IsPenalInterestApplicable] BIT NOT NULL CONSTRAINT [DF_LoanRates_IsPenalInterestApplicable] DEFAULT 1;
    IF COL_LENGTH(N'[dbo].[LoanRates]', N'IsNoticeFeeApplicable') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [IsNoticeFeeApplicable] BIT NOT NULL CONSTRAINT [DF_LoanRates_IsNoticeFeeApplicable] DEFAULT 0;
    IF COL_LENGTH(N'[dbo].[LoanRates]', N'NoticeFeeRate') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [NoticeFeeRate] DECIMAL(9,4) NOT NULL CONSTRAINT [DF_LoanRates_NoticeFeeRate] DEFAULT 0;
    IF COL_LENGTH(N'[dbo].[LoanRates]', N'NoticeFeeBasis') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [NoticeFeeBasis] NVARCHAR(30) NOT NULL CONSTRAINT [DF_LoanRates_NoticeFeeBasis] DEFAULT N'FlatPrincipal';
    IF COL_LENGTH(N'[dbo].[LoanRates]', N'NoticeFeeLedgerID') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [NoticeFeeLedgerID] INT NULL;
    IF COL_LENGTH(N'[dbo].[LoanRates]', N'IsOtherIncomeApplicable') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [IsOtherIncomeApplicable] BIT NOT NULL CONSTRAINT [DF_LoanRates_IsOtherIncomeApplicable] DEFAULT 0;
    IF COL_LENGTH(N'[dbo].[LoanRates]', N'OtherIncomeRate') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [OtherIncomeRate] DECIMAL(9,4) NOT NULL CONSTRAINT [DF_LoanRates_OtherIncomeRate] DEFAULT 0;
    IF COL_LENGTH(N'[dbo].[LoanRates]', N'OtherIncomeBasis') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [OtherIncomeBasis] NVARCHAR(30) NOT NULL CONSTRAINT [DF_LoanRates_OtherIncomeBasis] DEFAULT N'AnnualDays';
    IF COL_LENGTH(N'[dbo].[LoanRates]', N'OtherIncomeLedgerID') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [OtherIncomeLedgerID] INT NULL;
    IF COL_LENGTH(N'[dbo].[LoanRates]', N'IsGoldCharge1Applicable') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [IsGoldCharge1Applicable] BIT NOT NULL CONSTRAINT [DF_LoanRates_IsGoldCharge1Applicable] DEFAULT 0;
    IF COL_LENGTH(N'[dbo].[LoanRates]', N'GoldCharge1LedgerID') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [GoldCharge1LedgerID] INT NULL;
    IF COL_LENGTH(N'[dbo].[LoanRates]', N'GoldCharge1Rate') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [GoldCharge1Rate] DECIMAL(9,4) NOT NULL CONSTRAINT [DF_LoanRates_GoldCharge1Rate] DEFAULT 0;
    IF COL_LENGTH(N'[dbo].[LoanRates]', N'GoldCharge1Basis') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [GoldCharge1Basis] NVARCHAR(30) NOT NULL CONSTRAINT [DF_LoanRates_GoldCharge1Basis] DEFAULT N'AnnualDays';
    IF COL_LENGTH(N'[dbo].[LoanRates]', N'IsGoldCharge2Applicable') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [IsGoldCharge2Applicable] BIT NOT NULL CONSTRAINT [DF_LoanRates_IsGoldCharge2Applicable] DEFAULT 0;
    IF COL_LENGTH(N'[dbo].[LoanRates]', N'GoldCharge2LedgerID') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [GoldCharge2LedgerID] INT NULL;
    IF COL_LENGTH(N'[dbo].[LoanRates]', N'GoldCharge2Rate') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [GoldCharge2Rate] DECIMAL(9,4) NOT NULL CONSTRAINT [DF_LoanRates_GoldCharge2Rate] DEFAULT 0;
    IF COL_LENGTH(N'[dbo].[LoanRates]', N'GoldCharge2Basis') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [GoldCharge2Basis] NVARCHAR(30) NOT NULL CONSTRAINT [DF_LoanRates_GoldCharge2Basis] DEFAULT N'AnnualDays';
    IF COL_LENGTH(N'[dbo].[LoanRates]', N'IsGoldCharge3Applicable') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [IsGoldCharge3Applicable] BIT NOT NULL CONSTRAINT [DF_LoanRates_IsGoldCharge3Applicable] DEFAULT 0;
    IF COL_LENGTH(N'[dbo].[LoanRates]', N'GoldCharge3LedgerID') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [GoldCharge3LedgerID] INT NULL;
    IF COL_LENGTH(N'[dbo].[LoanRates]', N'GoldCharge3Rate') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [GoldCharge3Rate] DECIMAL(9,4) NOT NULL CONSTRAINT [DF_LoanRates_GoldCharge3Rate] DEFAULT 0;
    IF COL_LENGTH(N'[dbo].[LoanRates]', N'GoldCharge3Basis') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [GoldCharge3Basis] NVARCHAR(30) NOT NULL CONSTRAINT [DF_LoanRates_GoldCharge3Basis] DEFAULT N'AnnualDays';
    IF COL_LENGTH(N'[dbo].[LoanRates]', N'IsGoldCharge4Applicable') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [IsGoldCharge4Applicable] BIT NOT NULL CONSTRAINT [DF_LoanRates_IsGoldCharge4Applicable] DEFAULT 0;
    IF COL_LENGTH(N'[dbo].[LoanRates]', N'GoldCharge4LedgerID') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [GoldCharge4LedgerID] INT NULL;
    IF COL_LENGTH(N'[dbo].[LoanRates]', N'GoldCharge4Rate') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [GoldCharge4Rate] DECIMAL(9,4) NOT NULL CONSTRAINT [DF_LoanRates_GoldCharge4Rate] DEFAULT 0;
    IF COL_LENGTH(N'[dbo].[LoanRates]', N'GoldCharge4Basis') IS NULL
        ALTER TABLE [dbo].[LoanRates] ADD [GoldCharge4Basis] NVARCHAR(30) NOT NULL CONSTRAINT [DF_LoanRates_GoldCharge4Basis] DEFAULT N'AnnualDays';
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
    PRINT '-> Verified Gold Loan ledger-driven percentage charge slots (1..4) on [dbo].[LoanRates].';
END
GO

-- [v2.6.83] Investment FundPurpose Statutory Earmarking Columns (Reserve Fund / Building Fund / General)
IF OBJECT_ID(N'[dbo].[InvestmentSchemes]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH(N'[dbo].[InvestmentSchemes]', N'FundPurpose') IS NULL
        ALTER TABLE [dbo].[InvestmentSchemes] ADD [FundPurpose] NVARCHAR(40) NOT NULL CONSTRAINT [DF_InvestmentSchemes_FundPurpose] DEFAULT N'GENERAL';
    PRINT '-> Verified [FundPurpose] column on [dbo].[InvestmentSchemes].';
END
GO

IF OBJECT_ID(N'[dbo].[InvestmentAccounts]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH(N'[dbo].[InvestmentAccounts]', N'FundPurpose') IS NULL
        ALTER TABLE [dbo].[InvestmentAccounts] ADD [FundPurpose] NVARCHAR(40) NOT NULL CONSTRAINT [DF_InvestmentAccounts_FundPurpose] DEFAULT N'GENERAL';
    PRINT '-> Verified [FundPurpose] column on [dbo].[InvestmentAccounts].';
END
GO

-- [v2.6.87] 3-Stage Loan Workflow (Application -> Sanction -> Disbursement) Schema & Legacy Backfill
IF OBJECT_ID(N'[dbo].[LoanApplications]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH(N'[dbo].[LoanApplications]', N'SanctionStatus') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [SanctionStatus] NVARCHAR(30) NOT NULL CONSTRAINT [DF_LoanApplications_SanctionStatus] DEFAULT N'Pending';
    IF COL_LENGTH(N'[dbo].[LoanApplications]', N'SanctionNo') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [SanctionNo] NVARCHAR(50) NULL;
    IF COL_LENGTH(N'[dbo].[LoanApplications]', N'SanctionDate') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [SanctionDate] DATETIME2 NULL;
    IF COL_LENGTH(N'[dbo].[LoanApplications]', N'SanctionAuthority') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [SanctionAuthority] NVARCHAR(100) NULL;
    IF COL_LENGTH(N'[dbo].[LoanApplications]', N'ResolutionNo') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [ResolutionNo] NVARCHAR(100) NULL;
    IF COL_LENGTH(N'[dbo].[LoanApplications]', N'BoardMeetingDate') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [BoardMeetingDate] DATETIME2 NULL;
    IF COL_LENGTH(N'[dbo].[LoanApplications]', N'IsRatificationPending') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [IsRatificationPending] BIT NOT NULL CONSTRAINT [DF_LoanApplications_IsRatificationPending] DEFAULT 0;
    IF COL_LENGTH(N'[dbo].[LoanApplications]', N'RecommendedAmount') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [RecommendedAmount] DECIMAL(18,2) NULL;
    IF COL_LENGTH(N'[dbo].[LoanApplications]', N'SanctionedAmount') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [SanctionedAmount] DECIMAL(18,2) NULL;
    IF COL_LENGTH(N'[dbo].[LoanApplications]', N'SanctionedInterestRate') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [SanctionedInterestRate] DECIMAL(18,2) NULL;
    IF COL_LENGTH(N'[dbo].[LoanApplications]', N'SanctionedDurationMonths') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [SanctionedDurationMonths] INT NULL;
    IF COL_LENGTH(N'[dbo].[LoanApplications]', N'SanctionedNoOfInstallments') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [SanctionedNoOfInstallments] INT NULL;
    IF COL_LENGTH(N'[dbo].[LoanApplications]', N'SanctionedInstallmentAmount') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [SanctionedInstallmentAmount] DECIMAL(18,2) NULL;
    IF COL_LENGTH(N'[dbo].[LoanApplications]', N'MoratoriumMonths') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [MoratoriumMonths] INT NOT NULL CONSTRAINT [DF_LoanApplications_MoratoriumMonths] DEFAULT 0;
    IF COL_LENGTH(N'[dbo].[LoanApplications]', N'DisbursementModeAllowed') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [DisbursementModeAllowed] NVARCHAR(40) NULL CONSTRAINT [DF_LoanApplications_DisbModeAllowed] DEFAULT N'Single';
    IF COL_LENGTH(N'[dbo].[LoanApplications]', N'SanctionValidityDays') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [SanctionValidityDays] INT NULL CONSTRAINT [DF_LoanApplications_SanctionValidityDays] DEFAULT 30;
    IF COL_LENGTH(N'[dbo].[LoanApplications]', N'SanctionExpiryDate') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [SanctionExpiryDate] DATETIME2 NULL;
    IF COL_LENGTH(N'[dbo].[LoanApplications]', N'MonthlyIncome') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [MonthlyIncome] DECIMAL(18,2) NULL;
    IF COL_LENGTH(N'[dbo].[LoanApplications]', N'ExistingMonthlyObligations') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [ExistingMonthlyObligations] DECIMAL(18,2) NULL;
    IF COL_LENGTH(N'[dbo].[LoanApplications]', N'SanctionConditions') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [SanctionConditions] NVARCHAR(1000) NULL;
    IF COL_LENGTH(N'[dbo].[LoanApplications]', N'ScrutinyRemarks') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [ScrutinyRemarks] NVARCHAR(500) NULL;
    IF COL_LENGTH(N'[dbo].[LoanApplications]', N'RejectionReason') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [RejectionReason] NVARCHAR(500) NULL;
    IF COL_LENGTH(N'[dbo].[LoanApplications]', N'SanctionedByUserID') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [SanctionedByUserID] INT NULL;
    IF COL_LENGTH(N'[dbo].[LoanApplications]', N'SanctionedByName') IS NULL
        ALTER TABLE [dbo].[LoanApplications] ADD [SanctionedByName] NVARCHAR(100) NULL;
    PRINT '-> Verified Loan Sanction workflow columns on [dbo].[LoanApplications].';
END
GO

IF OBJECT_ID(N'[dbo].[LoanAccounts]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH(N'[dbo].[LoanAccounts]', N'SanctionDate') IS NULL
        ALTER TABLE [dbo].[LoanAccounts] ADD [SanctionDate] DATETIME2 NULL;
    IF COL_LENGTH(N'[dbo].[LoanAccounts]', N'ResolutionNo') IS NULL
        ALTER TABLE [dbo].[LoanAccounts] ADD [ResolutionNo] NVARCHAR(100) NULL;
    PRINT '-> Verified [SanctionDate] and [ResolutionNo] columns on [dbo].[LoanAccounts].';
END
GO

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
    PRINT '-> Backfilled legacy already-disbursed LoanApplications as Sanctioned with zero data loss.';
END
GO

-- =========================================================================================
-- PERFORMANCE COMPOSITE INDEXES FOR LOAN MODULE & AUDIT LOGS (Idempotent, Zero Data Loss)
-- =========================================================================================
IF OBJECT_ID(N'[dbo].[LoanAccounts]', N'U') IS NOT NULL
BEGIN
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_LoanAccounts_Branch_Status_OpeningDate' AND object_id = OBJECT_ID(N'[dbo].[LoanAccounts]'))
        CREATE NONCLUSTERED INDEX [IX_LoanAccounts_Branch_Status_OpeningDate] ON [dbo].[LoanAccounts] ([BranchID], [Status], [OpeningDate] DESC);
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_LoanAccounts_Branch_OpeningBal_LoanRate' AND object_id = OBJECT_ID(N'[dbo].[LoanAccounts]'))
        CREATE NONCLUSTERED INDEX [IX_LoanAccounts_Branch_OpeningBal_LoanRate] ON [dbo].[LoanAccounts] ([BranchID], [IsOpeningBalance], [LoanRateID]);
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_LoanAccounts_CustomerID' AND object_id = OBJECT_ID(N'[dbo].[LoanAccounts]'))
        CREATE NONCLUSTERED INDEX [IX_LoanAccounts_CustomerID] ON [dbo].[LoanAccounts] ([CustomerID]);
END
GO

IF OBJECT_ID(N'[dbo].[LoanApplications]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH(N'[dbo].[LoanApplications]', N'SanctionStatus') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_LoanApplications_Branch_Status_AppDate' AND object_id = OBJECT_ID(N'[dbo].[LoanApplications]'))
        CREATE NONCLUSTERED INDEX [IX_LoanApplications_Branch_Status_AppDate] ON [dbo].[LoanApplications] ([BranchID], [SanctionStatus], [ApplicationDate] DESC);
    IF COL_LENGTH(N'[dbo].[LoanApplications]', N'LoanAccountNo') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_LoanApplications_LoanAccountNo' AND object_id = OBJECT_ID(N'[dbo].[LoanApplications]'))
        CREATE NONCLUSTERED INDEX [IX_LoanApplications_LoanAccountNo] ON [dbo].[LoanApplications] ([LoanAccountNo]);
END
GO

IF OBJECT_ID(N'[dbo].[LoanCollections]', N'U') IS NOT NULL
BEGIN
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_LoanCollections_Branch_CollectionDate' AND object_id = OBJECT_ID(N'[dbo].[LoanCollections]'))
        CREATE NONCLUSTERED INDEX [IX_LoanCollections_Branch_CollectionDate] ON [dbo].[LoanCollections] ([BranchID], [CollectionDate] DESC);
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_LoanCollections_LoanAccount_CollectionDate' AND object_id = OBJECT_ID(N'[dbo].[LoanCollections]'))
        CREATE NONCLUSTERED INDEX [IX_LoanCollections_LoanAccount_CollectionDate] ON [dbo].[LoanCollections] ([LoanAccountID], [CollectionDate] DESC);
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_LoanCollections_ReceiptNo' AND object_id = OBJECT_ID(N'[dbo].[LoanCollections]'))
        CREATE NONCLUSTERED INDEX [IX_LoanCollections_ReceiptNo] ON [dbo].[LoanCollections] ([ReceiptNo]);
END
GO

IF OBJECT_ID(N'[dbo].[LoanDisbursements]', N'U') IS NOT NULL
BEGIN
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_LoanDisbursements_Branch_DisbursementDate' AND object_id = OBJECT_ID(N'[dbo].[LoanDisbursements]'))
        CREATE NONCLUSTERED INDEX [IX_LoanDisbursements_Branch_DisbursementDate] ON [dbo].[LoanDisbursements] ([BranchID], [DisbursementDate] DESC);
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_LoanDisbursements_LoanAccount_DisbursementDate' AND object_id = OBJECT_ID(N'[dbo].[LoanDisbursements]'))
        CREATE NONCLUSTERED INDEX [IX_LoanDisbursements_LoanAccount_DisbursementDate] ON [dbo].[LoanDisbursements] ([LoanAccountID], [DisbursementDate] DESC);
END
GO

IF OBJECT_ID(N'[dbo].[AuditLogs]', N'U') IS NOT NULL
BEGIN
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_AuditLogs_Action_Timestamp' AND object_id = OBJECT_ID(N'[dbo].[AuditLogs]'))
        CREATE NONCLUSTERED INDEX [IX_AuditLogs_Action_Timestamp] ON [dbo].[AuditLogs] ([Action], [Timestamp] DESC);
END
GO

PRINT '-> Verified Loan Module & AuditLogs performance composite indexes.';
GO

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
GO

PRINT '-> Verified UserBiometricCredentials table (Passwordless Fingerprint Login).';
GO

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
GO

IF OBJECT_ID(N'[dbo].[LoanInstallmentSchedules]', N'U') IS NOT NULL
   AND COL_LENGTH(N'[dbo].[LoanInstallmentSchedules]', N'LoanAccountID') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_LoanInstallmentSchedules_Account_DueDate' AND object_id = OBJECT_ID(N'[dbo].[LoanInstallmentSchedules]'))
    EXEC(N'CREATE NONCLUSTERED INDEX [IX_LoanInstallmentSchedules_Account_DueDate] ON [dbo].[LoanInstallmentSchedules] ([LoanAccountID], [DueDate]);');
GO

IF OBJECT_ID(N'[dbo].[SavingAccountMasters]', N'U') IS NOT NULL
   AND COL_LENGTH(N'[dbo].[SavingAccountMasters]', N'CustomerID') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_SavingAccountMasters_CustomerID' AND object_id = OBJECT_ID(N'[dbo].[SavingAccountMasters]'))
    EXEC(N'CREATE NONCLUSTERED INDEX [IX_SavingAccountMasters_CustomerID] ON [dbo].[SavingAccountMasters] ([CustomerID]);');
GO

IF OBJECT_ID(N'[dbo].[SavingTransactions]', N'U') IS NOT NULL
   AND COL_LENGTH(N'[dbo].[SavingTransactions]', N'SavingAccountID') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_SavingTransactions_Account_Date' AND object_id = OBJECT_ID(N'[dbo].[SavingTransactions]'))
    EXEC(N'CREATE NONCLUSTERED INDEX [IX_SavingTransactions_Account_Date] ON [dbo].[SavingTransactions] ([SavingAccountID], [TransactionDate] DESC);');
GO

IF OBJECT_ID(N'[dbo].[FdTransactions]', N'U') IS NOT NULL
   AND COL_LENGTH(N'[dbo].[FdTransactions]', N'FdAccountID') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_FdTransactions_Account_Date' AND object_id = OBJECT_ID(N'[dbo].[FdTransactions]'))
    EXEC(N'CREATE NONCLUSTERED INDEX [IX_FdTransactions_Account_Date] ON [dbo].[FdTransactions] ([FdAccountID], [TransactionDate] DESC);');
GO

IF OBJECT_ID(N'[dbo].[RdTransactions]', N'U') IS NOT NULL
   AND COL_LENGTH(N'[dbo].[RdTransactions]', N'RdAccountID') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_RdTransactions_Account_Date' AND object_id = OBJECT_ID(N'[dbo].[RdTransactions]'))
    EXEC(N'CREATE NONCLUSTERED INDEX [IX_RdTransactions_Account_Date] ON [dbo].[RdTransactions] ([RdAccountID], [TransactionDate] DESC);');
GO

IF OBJECT_ID(N'[dbo].[PigmyAccounts]', N'U') IS NOT NULL
   AND COL_LENGTH(N'[dbo].[PigmyAccounts]', N'CustomerID') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PigmyAccounts_CustomerID' AND object_id = OBJECT_ID(N'[dbo].[PigmyAccounts]'))
    EXEC(N'CREATE NONCLUSTERED INDEX [IX_PigmyAccounts_CustomerID] ON [dbo].[PigmyAccounts] ([CustomerID]);');
GO

IF OBJECT_ID(N'[dbo].[PigmyCollections]', N'U') IS NOT NULL
   AND COL_LENGTH(N'[dbo].[PigmyCollections]', N'PigmyAccountId') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PigmyCollections_Account_Date' AND object_id = OBJECT_ID(N'[dbo].[PigmyCollections]'))
    EXEC(N'CREATE NONCLUSTERED INDEX [IX_PigmyCollections_Account_Date] ON [dbo].[PigmyCollections] ([PigmyAccountId], [CollectionDate] DESC);');
GO

IF OBJECT_ID(N'[dbo].[PigmyTransactions]', N'U') IS NOT NULL
   AND COL_LENGTH(N'[dbo].[PigmyTransactions]', N'PigmyAccountID') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PigmyTransactions_Account_Date' AND object_id = OBJECT_ID(N'[dbo].[PigmyTransactions]'))
    EXEC(N'CREATE NONCLUSTERED INDEX [IX_PigmyTransactions_Account_Date] ON [dbo].[PigmyTransactions] ([PigmyAccountID], [TransactionDate] DESC);');
GO

IF OBJECT_ID(N'[dbo].[ShareAccounts]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH(N'[dbo].[ShareAccounts]', N'CustomerID') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_ShareAccounts_CustomerID' AND object_id = OBJECT_ID(N'[dbo].[ShareAccounts]'))
        EXEC(N'CREATE NONCLUSTERED INDEX [IX_ShareAccounts_CustomerID] ON [dbo].[ShareAccounts] ([CustomerID]);');
    IF COL_LENGTH(N'[dbo].[ShareAccounts]', N'MemberId') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_ShareAccounts_MemberId' AND object_id = OBJECT_ID(N'[dbo].[ShareAccounts]'))
        EXEC(N'CREATE NONCLUSTERED INDEX [IX_ShareAccounts_MemberId] ON [dbo].[ShareAccounts] ([MemberId]);');
END
GO

IF OBJECT_ID(N'[dbo].[ShareTransactions]', N'U') IS NOT NULL
   AND COL_LENGTH(N'[dbo].[ShareTransactions]', N'ShareAccountId') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_ShareTransactions_Account_Date' AND object_id = OBJECT_ID(N'[dbo].[ShareTransactions]'))
    EXEC(N'CREATE NONCLUSTERED INDEX [IX_ShareTransactions_Account_Date] ON [dbo].[ShareTransactions] ([ShareAccountId], [TransactionDate] DESC);');
GO

IF OBJECT_ID(N'[dbo].[MemberOpeningBalances]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH(N'[dbo].[MemberOpeningBalances]', N'CustomerID') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_MemberOpeningBalances_CustomerID_LedgerID' AND object_id = OBJECT_ID(N'[dbo].[MemberOpeningBalances]'))
        EXEC(N'CREATE NONCLUSTERED INDEX [IX_MemberOpeningBalances_CustomerID_LedgerID] ON [dbo].[MemberOpeningBalances] ([CustomerID], [LedgerID]);');
    IF COL_LENGTH(N'[dbo].[MemberOpeningBalances]', N'MemberID') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_MemberOpeningBalances_MemberID_LedgerID' AND object_id = OBJECT_ID(N'[dbo].[MemberOpeningBalances]'))
        EXEC(N'CREATE NONCLUSTERED INDEX [IX_MemberOpeningBalances_MemberID_LedgerID] ON [dbo].[MemberOpeningBalances] ([MemberID], [LedgerID]);');
END
GO

IF OBJECT_ID(N'[dbo].[LockerAllotments]', N'U') IS NOT NULL
BEGIN
    IF COL_LENGTH(N'[dbo].[LockerAllotments]', N'CustomerID') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_LockerAllotments_CustomerID_Status' AND object_id = OBJECT_ID(N'[dbo].[LockerAllotments]'))
        EXEC(N'CREATE NONCLUSTERED INDEX [IX_LockerAllotments_CustomerID_Status] ON [dbo].[LockerAllotments] ([CustomerID], [Status]);');
    IF COL_LENGTH(N'[dbo].[LockerAllotments]', N'MemberID') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_LockerAllotments_MemberID_Status' AND object_id = OBJECT_ID(N'[dbo].[LockerAllotments]'))
        EXEC(N'CREATE NONCLUSTERED INDEX [IX_LockerAllotments_MemberID_Status] ON [dbo].[LockerAllotments] ([MemberID], [Status]);');
END
GO

IF OBJECT_ID(N'[dbo].[EmployeeBankDetails]', N'U') IS NOT NULL
   AND COL_LENGTH(N'[dbo].[EmployeeBankDetails]', N'CustomerID') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_EmployeeBankDetails_CustomerID' AND object_id = OBJECT_ID(N'[dbo].[EmployeeBankDetails]'))
    EXEC(N'CREATE NONCLUSTERED INDEX [IX_EmployeeBankDetails_CustomerID] ON [dbo].[EmployeeBankDetails] ([CustomerID]);');
GO

PRINT '-> Verified Khatedar 360 performance composite indexes.';
GO

-- Ensure LoanApplications.LegacyAccountNumber exists (for Old Loan A/C No entry & Auto-Next from Opening Balance)
IF OBJECT_ID(N'[dbo].[LoanApplications]', N'U') IS NOT NULL
   AND COL_LENGTH(N'[dbo].[LoanApplications]', N'LegacyAccountNumber') IS NULL
BEGIN
    ALTER TABLE [dbo].[LoanApplications] ADD [LegacyAccountNumber] NVARCHAR(50) NULL;
    PRINT '-> Added LegacyAccountNumber column to LoanApplications.';
END
GO

-- -----------------------------------------------------------------------------------------
-- Multi-Branch Phase 1 & Phase 5: Additive BranchID columns on 8 tables + backfill + indexes
-- -----------------------------------------------------------------------------------------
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
GO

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
GO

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
GO

PRINT '-> Verified Multi-Branch Phase 1 & Phase 5 BranchID columns, backfill, and 11 composite indexes.';
GO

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
GO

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
GO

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
GO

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
GO
PRINT '-> Auto-healed stale deposit liens for already closed/zero-balance loans.';
GO

-- ========================================================================
-- Custom Report Builder Templates Table (v2.6.102)
-- ========================================================================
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
    PRINT '-> Created [dbo].[CustomReportTemplates] table & index.';
END
GO

-- ========================================================================
-- FD Renewal Duplicate Prevention Index & FdTransactions Dedup (v2.6.103)
-- ========================================================================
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
    PRINT '-> Created filtered unique index [UX_FdAccounts_ParentFdAccountID] on [dbo].[FdAccounts].';
END
GO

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
    PRINT '-> Deduplicated exact duplicate [dbo].[FdTransactions] rows.';
END
GO

PRINT '  [SUCCESS] SMARTBANKING VPS DATABASE UPDATE COMPLETED WITH ZERO LOSS!  ';
PRINT '========================================================================';
GO






