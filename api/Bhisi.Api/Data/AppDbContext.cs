using Microsoft.EntityFrameworkCore;
using Bhisi.Api.Models;

namespace Bhisi.Api.Data
{
    public class AppDbContext : DbContext
    {
        public AppDbContext(DbContextOptions<AppDbContext> options) : base(options)
        {
        }

        public DbSet<FinancialYear> FinancialYears { get; set; }
        public DbSet<Branch> Branches { get; set; }

        // Authentication & Security
        public DbSet<Role> Roles { get; set; }
        public DbSet<RolePermission> RolePermissions { get; set; }
        public DbSet<User> Users { get; set; }
        public DbSet<UserBiometricCredential> UserBiometricCredentials { get; set; }
        public DbSet<UserLoginAudit> UserLoginAudits { get; set; }
        public DbSet<AuditLog> AuditLogs { get; set; }
        public DbSet<SystemNotification> SystemNotifications { get; set; }
        public DbSet<SupportTicket> SupportTickets { get; set; }
        public DbSet<SupportTicketAttachment> SupportTicketAttachments { get; set; }
        public DbSet<BranchDayEndStatus> BranchDayEndStatuses { get; set; }
        public DbSet<EodBatchProcessLog> EodBatchProcessLogs { get; set; }
        public DbSet<SystemVersionHistory> SystemVersionHistories { get; set; }

        public DbSet<AccountGroup> AccountGroups { get; set; }
        public DbSet<Ledger> Ledgers { get; set; }
        public DbSet<Customer> Customers { get; set; }
        public DbSet<CustomerServiceRequest> CustomerServiceRequests { get; set; }
        public DbSet<CifSequence> CifSequences { get; set; }
        public DbSet<CustomerImportBatch> CustomerImportBatches { get; set; }
        public DbSet<Member> Members { get; set; }
        public DbSet<EmployerMaster> EmployerMasters { get; set; }
        public DbSet<CommitteeMember> CommitteeMembers { get; set; }
        public DbSet<AuditLedgerMapping> AuditLedgerMappings { get; set; }
        public DbSet<SwanidhiLedgerMapping> SwanidhiLedgerMappings { get; set; }
        public DbSet<SwanidhiSetting> SwanidhiSettings { get; set; }
        public DbSet<RegulatoryMisReport> RegulatoryMisReports { get; set; }
        public DbSet<Voucher> Vouchers { get; set; }
        public DbSet<VoucherDetail> VoucherDetails { get; set; }
        public DbSet<SansthaDetail> SansthaDetails { get; set; }
        public DbSet<SansthaAuthorizedCapitalHistory> SansthaAuthorizedCapitalHistories { get; set; }
        public DbSet<VoucherMapping> VoucherMappings { get; set; }
        public DbSet<CustomerOpeningBalance> CustomerOpeningBalances { get; set; }
        public DbSet<MemberOpeningBalance> MemberOpeningBalances { get; set; }
        public DbSet<BranchLedgerOpeningBalance> BranchLedgerOpeningBalances { get; set; }
        public DbSet<LoanRate> LoanRates { get; set; }
        public DbSet<LoanRateHistory> LoanRateHistories { get; set; }
        public DbSet<LoanApplication> LoanApplications { get; set; }
        public DbSet<LoanAccount> LoanAccounts { get; set; }
        public DbSet<LoanDisbursement> LoanDisbursements { get; set; }
        public DbSet<LoanDisbursementDeduction> LoanDisbursementDeductions { get; set; }
        public DbSet<LoanCollection> LoanCollections { get; set; }
        public DbSet<LoanCollectionFee> LoanCollectionFees { get; set; }
        public DbSet<LoanInstallmentSchedule> LoanInstallmentSchedules { get; set; }
        public DbSet<GoldLoanDetail> GoldLoanDetails { get; set; }
        public DbSet<LoanDepositCollateral> LoanDepositCollaterals { get; set; }
        public DbSet<LoanDocument> LoanDocuments { get; set; }
        public DbSet<SecurityType> SecurityTypes { get; set; }

        public DbSet<SavingAccountMaster> SavingAccountMasters { get; set; }
        public DbSet<SavingTransaction> SavingTransactions { get; set; }
        public DbSet<SavingInterestSetting> SavingInterestSettings { get; set; }
        public DbSet<SavingInterestPosting> SavingInterestPostings { get; set; }
        public DbSet<SavingAccountClosing> SavingAccountClosings { get; set; }
        public DbSet<SavingPassbook> SavingPassbooks { get; set; }
        public DbSet<SavingVoucherMapping> SavingVoucherMappings { get; set; }
        public DbSet<SavingAccountJointHolder> SavingAccountJointHolders { get; set; }
        public DbSet<SavingAccountSequence> SavingAccountSequences { get; set; }
        public DbSet<JointMember> JointMembers { get; set; }
        public DbSet<DeceasedClaimSettlement> DeceasedClaimSettlements { get; set; }

        // Fixed Deposit Module DbSets
        public DbSet<FdScheme> FdSchemes { get; set; }
        public DbSet<FdSchemeInterestSlab> FdSchemeInterestSlabs { get; set; }
        public DbSet<FdAccount> FdAccounts { get; set; }
        public DbSet<FdTransaction> FdTransactions { get; set; }
        public DbSet<FdInterestAccrual> FdInterestAccruals { get; set; }
        public DbSet<FdAccountSequence> FdAccountSequences { get; set; }
        public DbSet<FdAutoRenewalLog> FdAutoRenewalLogs { get; set; }
        public DbSet<FdMisPayout> FdMisPayouts { get; set; }

        // Recurring Deposit Module DbSets
        public DbSet<RdScheme> RdSchemes { get; set; }
        public DbSet<RdAccount> RdAccounts { get; set; }
        public DbSet<RdTransaction> RdTransactions { get; set; }
        public DbSet<RdInterestAccrual> RdInterestAccruals { get; set; }
        public DbSet<RdAccountSequence> RdAccountSequences { get; set; }
        public DbSet<RdInstallmentSchedule> RDInstallmentSchedules { get; set; }

        // Pigmy Deposit Module DbSets
        public DbSet<PigmyScheme> PigmySchemes { get; set; }
        public DbSet<PigmySchemeInterestSlab> PigmySchemeInterestSlabs { get; set; }
        public DbSet<PigmyAgent> PigmyAgents { get; set; }
        public DbSet<PigmyAccount> PigmyAccounts { get; set; }
        public DbSet<PigmyOpeningBalance> PigmyOpeningBalances { get; set; }
        public DbSet<PigmyTransaction> PigmyTransactions { get; set; }
        public DbSet<PigmyAccountSequence> PigmyAccountSequences { get; set; }
        public DbSet<PigmyCollection> PigmyCollections { get; set; }
        public DbSet<PigmyVoucherMapping> PigmyVoucherMappings { get; set; }
        public DbSet<PigmyAgentCashDeposit> PigmyAgentCashDeposits { get; set; }
        public DbSet<PigmyCommissionSetting> PigmyCommissionSettings { get; set; }
        public DbSet<PigmyAgentCommission> PigmyAgentCommissions { get; set; }
        public DbSet<PigmyInterestLog> PigmyInterestLogs { get; set; }
        public DbSet<AgentCustomerRequest> AgentCustomerRequests { get; set; }
        public DbSet<PigmyAgentAccountTransfer> PigmyAgentAccountTransfers { get; set; }
        public DbSet<PigmyWithdrawal> PigmyWithdrawals { get; set; }
        public DbSet<PigmyAccountClosure> PigmyAccountClosures { get; set; }

        // Investment Module DbSets
        public DbSet<InvestmentInstitution> InvestmentInstitutions { get; set; }
        public DbSet<InvestmentScheme> InvestmentSchemes { get; set; }
        public DbSet<InvestmentAccount> InvestmentAccounts { get; set; }
        public DbSet<InvestmentInterestAccrual> InvestmentInterestAccruals { get; set; }
        public DbSet<InvestmentInterestReceipt> InvestmentInterestReceipts { get; set; }
        public DbSet<InvestmentMaturity> InvestmentMaturities { get; set; }
        public DbSet<InvestmentRenewal> InvestmentRenewals { get; set; }
        public DbSet<InvestmentPrematureWithdrawal> InvestmentPrematureWithdrawals { get; set; }
        public DbSet<InvestmentVoucherMapping> InvestmentVoucherMappings { get; set; }
        public DbSet<InvestmentAccountSequence> InvestmentAccountSequences { get; set; }

        // Asset Management Module DbSets
        public DbSet<AssetCategory> AssetCategories { get; set; }
        public DbSet<Asset> Assets { get; set; }
        public DbSet<AssetPurchase> AssetPurchases { get; set; }
        public DbSet<AssetAllocation> AssetAllocations { get; set; }
        public DbSet<AssetTransfer> AssetTransfers { get; set; }
        public DbSet<AssetMaintenance> AssetMaintenances { get; set; }
        public DbSet<AssetDepreciation> AssetDepreciations { get; set; }
        public DbSet<AssetVerification> AssetVerifications { get; set; }
        public DbSet<AssetDisposal> AssetDisposals { get; set; }

        // NPA Module DbSets
        public DbSet<NpaConfig> NpaConfigs { get; set; }
        public DbSet<NpaProvisionSlab> NpaProvisionSlabs { get; set; }
        public DbSet<CollateralComplianceLog> CollateralComplianceLogs { get; set; }
        public DbSet<LoanAccountNpaStatus> LoanAccountNpaStatuses { get; set; }
        public DbSet<NpaClassificationRun> NpaClassificationRuns { get; set; }
        public DbSet<OverdueInterestLedger> OverdueInterestLedgers { get; set; }
        public DbSet<OverdueRecoveryLedger> OverdueRecoveryLedgers { get; set; }
        public DbSet<BorrowerLinkedAccounts> BorrowerLinkedAccounts { get; set; }

        // Share Module DbSets
        public DbSet<ShareScheme> ShareSchemes { get; set; }
        public DbSet<ShareAccount> ShareAccounts { get; set; }
        public DbSet<ShareCertificate> ShareCertificates { get; set; }
        public DbSet<ShareCertificatePrintHistory> ShareCertificatePrintHistories { get; set; }
        public DbSet<ShareTransaction> ShareTransactions { get; set; }
        public DbSet<DividendDistribution> DividendDistributions { get; set; }

        // Employee Bank Details Module DbSets
        public DbSet<BranchMaster> BranchMasters { get; set; }
        public DbSet<DepartmentMaster> DepartmentMasters { get; set; }
        public DbSet<EmployeeBankDetail> EmployeeBankDetails { get; set; }
        public DbSet<BankMaster> BankMasters { get; set; }

        // Demand & Recovery Module DbSets
        public DbSet<DemandNotice> DemandNotices { get; set; }
        public DbSet<DemandMemberDetail> DemandMemberDetails { get; set; }
        public DbSet<DemandRecovery> DemandRecoveries { get; set; }
        public DbSet<DemandColumnSetting> DemandColumnSettings { get; set; }
        public DbSet<DemandMemberColumnItem> DemandMemberColumnItems { get; set; }
        public DbSet<DemandRecoveryAllocation> DemandRecoveryAllocations { get; set; }

        // Locker Management Module DbSets
        public DbSet<LockerType> LockerTypes { get; set; }
        public DbSet<Locker> Lockers { get; set; }
        public DbSet<LockerAllotment> LockerAllotments { get; set; }
        public DbSet<LockerVisitRegister> LockerVisitRegisters { get; set; }
        public DbSet<LockerRentPosting> LockerRentPostings { get; set; }
        public DbSet<LockerSurrender> LockerSurrenders { get; set; }

        // Section 101 / 91 Legal Recovery Module DbSets
        public DbSet<LegalRecoveryLedgerMapping> LegalRecoveryLedgerMappings { get; set; }
        public DbSet<Sec101CaseMaster> Sec101CaseMasters { get; set; }
        public DbSet<Sec101NoticeHistory> Sec101NoticeHistories { get; set; }
        public DbSet<Sec101HearingLog> Sec101HearingLogs { get; set; }
        public DbSet<Sec101AttachmentAuction> Sec101AttachmentAuctions { get; set; }
        public DbSet<Sec101LegalExpense> Sec101LegalExpenses { get; set; }

        // Cash Management Module DbSets
        public DbSet<Cashier> Cashiers { get; set; }
        public DbSet<CashAllocation> CashAllocations { get; set; }
        public DbSet<CashDenomination> CashDenominations { get; set; }
        public DbSet<CashierBalance> CashierBalances { get; set; }
        public DbSet<CashManagementSetting> CashManagementSettings { get; set; }

        // Gold Custody & Bank/Patsanstha Borrowing Module DbSets
        public DbSet<SansthaExternalLocker> SansthaExternalLockers { get; set; }
        public DbSet<GoldLoanCustody> GoldLoanCustodies { get; set; }
        public DbSet<GoldCustodyMovementLog> GoldCustodyMovementLogs { get; set; }
        public DbSet<SansthaBorrowing> SansthaBorrowings { get; set; }
        public DbSet<SansthaBorrowingDisbursement> SansthaBorrowingDisbursements { get; set; }
        public DbSet<SansthaBorrowingInstallmentSchedule> SansthaBorrowingInstallmentSchedules { get; set; }
        public DbSet<SansthaBorrowingGoldPledge> SansthaBorrowingGoldPledges { get; set; }
        public DbSet<SansthaBorrowingRepayment> SansthaBorrowingRepayments { get; set; }

        // Custom Drag & Drop Report Builder
        public DbSet<CustomReportTemplate> CustomReportTemplates { get; set; }

        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            modelBuilder.Entity<AccountGroup>(entity =>
            {
                entity.HasOne(a => a.ParentGroup)
                      .WithMany(a => a.SubGroups)
                      .HasForeignKey(a => a.ParentGroupID)
                      .OnDelete(DeleteBehavior.Restrict);
            });

            modelBuilder.Entity<Ledger>(entity =>
            {
                entity.HasOne(l => l.AccountGroup)
                      .WithMany(g => g.Ledgers)
                      .HasForeignKey(l => l.GroupID)
                      .OnDelete(DeleteBehavior.Restrict);
            });

            modelBuilder.Entity<AuditLedgerMapping>(entity =>
            {
                entity.HasOne(m => m.Ledger)
                      .WithMany()
                      .HasForeignKey(m => m.LedgerID)
                      .OnDelete(DeleteBehavior.Restrict);
            });

            modelBuilder.Entity<Branch>(entity =>
            {
                entity.HasIndex(b => b.BranchCode).IsUnique();
                entity.HasOne(b => b.DefaultCashLedger)
                      .WithMany()
                      .HasForeignKey(b => b.DefaultCashLedgerID)
                      .OnDelete(DeleteBehavior.Restrict);
            });

            modelBuilder.Entity<Customer>(entity =>
            {
                entity.HasIndex(c => c.CIFNo).IsUnique().HasFilter("[CIFNo] IS NOT NULL AND [CIFNo] <> ''");
                entity.HasIndex(c => c.AadhaarNo).IsUnique().HasFilter("[AadhaarNo] IS NOT NULL AND [AadhaarNo] <> ''");
                entity.HasIndex(c => c.PANNo).IsUnique().HasFilter("[PANNo] IS NOT NULL AND [PANNo] <> ''");
                entity.HasIndex(c => c.CKYCNo).IsUnique().HasFilter("[CKYCNo] IS NOT NULL AND [CKYCNo] <> ''");
                entity.HasIndex(c => c.Village);
                entity.HasIndex(c => c.MobileNo);
                entity.HasIndex(c => new { c.BranchID, c.IsDeleted, c.RegistrationDate })
                      .HasDatabaseName("IX_Customers_Branch_Deleted_RegDate");

                entity.HasOne(c => c.Branch)
                      .WithMany()
                      .HasForeignKey(c => c.BranchID)
                      .OnDelete(DeleteBehavior.Restrict);

                entity.HasOne(c => c.MemberProfile)
                      .WithOne(m => m.Customer)
                      .HasForeignKey<Member>(m => m.CustomerID)
                      .OnDelete(DeleteBehavior.Restrict);
            });

            modelBuilder.Entity<Member>(entity =>
            {
                entity.HasIndex(m => m.MemberCode).IsUnique().HasFilter("[MemberCode] IS NOT NULL AND [MemberCode] <> ''");
                entity.HasIndex(m => m.CustomerID).IsUnique().HasFilter("[CustomerID] IS NOT NULL");

                entity.HasOne(m => m.Branch)
                      .WithMany()
                      .HasForeignKey(m => m.BranchID)
                      .OnDelete(DeleteBehavior.Restrict);
            });

            modelBuilder.Entity<JointMember>(entity =>
            {
                entity.HasOne(j => j.PrimaryMember)
                      .WithMany()
                      .HasForeignKey(j => j.PrimaryMemberID)
                      .OnDelete(DeleteBehavior.Restrict);
            });

            modelBuilder.Entity<DeceasedClaimSettlement>(entity =>
            {
                entity.HasOne(d => d.Member)
                      .WithMany()
                      .HasForeignKey(d => d.MemberID)
                      .OnDelete(DeleteBehavior.Restrict);

                entity.HasOne(d => d.Branch)
                      .WithMany()
                      .HasForeignKey(d => d.BranchID)
                      .OnDelete(DeleteBehavior.Restrict);

                entity.HasOne(d => d.Voucher)
                      .WithMany()
                      .HasForeignKey(d => d.VoucherID)
                      .OnDelete(DeleteBehavior.Restrict);
            });

            modelBuilder.Entity<SavingAccountMaster>(entity =>
            {
                entity.HasIndex(s => new { s.BranchID, s.Status, s.OpeningDate })
                      .HasDatabaseName("IX_SavingAccountMasters_Branch_Status_OpeningDate");
                entity.HasOne(s => s.Branch)
                      .WithMany()
                      .HasForeignKey(s => s.BranchID)
                      .OnDelete(DeleteBehavior.Restrict);

                entity.HasOne(s => s.Customer)
                      .WithMany(c => c.SavingAccounts)
                      .HasForeignKey(s => s.CustomerID)
                      .OnDelete(DeleteBehavior.Restrict);
            });

            modelBuilder.Entity<SavingTransaction>(entity =>
            {
                entity.HasOne(s => s.Customer)
                      .WithMany(c => c.SavingTransactions)
                      .HasForeignKey(s => s.CustomerID)
                      .OnDelete(DeleteBehavior.Restrict);
            });

            modelBuilder.Entity<ShareAccount>(entity =>
            {
                entity.HasOne(s => s.Customer)
                      .WithMany(c => c.ShareAccounts)
                      .HasForeignKey(s => s.CustomerID)
                      .OnDelete(DeleteBehavior.Restrict);
            });

            modelBuilder.Entity<ShareCertificate>(entity =>
            {
                entity.HasOne(s => s.Customer)
                      .WithMany(c => c.ShareCertificates)
                      .HasForeignKey(s => s.CustomerID)
                      .OnDelete(DeleteBehavior.Restrict);
            });

            modelBuilder.Entity<ShareTransaction>(entity =>
            {
                entity.HasOne(s => s.Customer)
                      .WithMany(c => c.ShareTransactions)
                      .HasForeignKey(s => s.CustomerID)
                      .OnDelete(DeleteBehavior.Restrict);
            });

            modelBuilder.Entity<FdAccount>(entity =>
            {
                entity.HasIndex(f => new { f.BranchID, f.Status, f.MaturityDate })
                      .HasDatabaseName("IX_FdAccounts_Branch_Status_Maturity");
                entity.HasIndex(f => f.CustomerID)
                      .HasDatabaseName("IX_FdAccounts_CustomerID");
                entity.HasOne(f => f.Customer)
                      .WithMany(c => c.FdAccounts)
                      .HasForeignKey(f => f.CustomerID)
                      .OnDelete(DeleteBehavior.Restrict);
            });

            modelBuilder.Entity<RdAccount>(entity =>
            {
                entity.HasIndex(r => new { r.BranchID, r.Status, r.OpeningDate })
                      .HasDatabaseName("IX_RdAccounts_Branch_Status_OpeningDate");
                entity.HasIndex(r => r.CustomerID)
                      .HasDatabaseName("IX_RdAccounts_CustomerID");
                entity.HasOne(r => r.Customer)
                      .WithMany(c => c.RdAccounts)
                      .HasForeignKey(r => r.CustomerID)
                      .OnDelete(DeleteBehavior.Restrict);

                entity.HasOne(r => r.JointCustomer)
                      .WithMany()
                      .HasForeignKey(r => r.JointCustomerID)
                      .OnDelete(DeleteBehavior.Restrict);
            });

            modelBuilder.Entity<LoanAccount>(entity =>
            {
                entity.HasIndex(l => new { l.BranchID, l.LoanAccountNo })
                      .IsUnique()
                      .HasDatabaseName("IX_LoanAccounts_Branch_AccountNo")
                      .HasFilter("[LoanAccountNo] IS NOT NULL AND [LoanAccountNo] <> ''");

                entity.HasIndex(l => new { l.BranchID, l.Status, l.OpeningDate })
                      .HasDatabaseName("IX_LoanAccounts_Branch_Status_OpeningDate");

                entity.HasIndex(l => new { l.BranchID, l.IsOpeningBalance, l.LoanRateID })
                      .HasDatabaseName("IX_LoanAccounts_Branch_OpeningBal_LoanRate");

                entity.HasIndex(l => l.CustomerID)
                      .HasDatabaseName("IX_LoanAccounts_CustomerID");

                entity.HasOne(l => l.Branch)
                      .WithMany()
                      .HasForeignKey(l => l.BranchID)
                      .OnDelete(DeleteBehavior.Restrict);

                entity.HasOne(l => l.Customer)
                      .WithMany(c => c.LoanAccounts)
                      .HasForeignKey(l => l.CustomerID)
                      .OnDelete(DeleteBehavior.Restrict);

                entity.HasOne(l => l.CoCustomer)
                      .WithMany()
                      .HasForeignKey(l => l.CoCustomerID)
                      .OnDelete(DeleteBehavior.Restrict);

                entity.HasOne(l => l.CoCustomer2)
                      .WithMany()
                      .HasForeignKey(l => l.CoCustomer2ID)
                      .OnDelete(DeleteBehavior.Restrict);

                entity.HasOne(l => l.Guarantor1Customer)
                      .WithMany()
                      .HasForeignKey(l => l.Guarantor1CustomerID)
                      .OnDelete(DeleteBehavior.Restrict);

                entity.HasOne(l => l.Guarantor2Customer)
                      .WithMany()
                      .HasForeignKey(l => l.Guarantor2CustomerID)
                      .OnDelete(DeleteBehavior.Restrict);
            });

            modelBuilder.Entity<Voucher>(entity =>
            {
                entity.HasIndex(v => new { v.BranchID, v.Status, v.VoucherDate })
                      .HasDatabaseName("IX_Vouchers_Branch_Status_Date");
                entity.HasIndex(v => new { v.VoucherDate, v.Status })
                      .HasDatabaseName("IX_Vouchers_Date_Status");
                entity.HasOne(v => v.Branch)
                      .WithMany()
                      .HasForeignKey(v => v.BranchID)
                      .OnDelete(DeleteBehavior.Restrict);
            });

            modelBuilder.Entity<VoucherDetail>(entity =>
            {
                entity.HasIndex(d => new { d.LedgerID, d.VoucherID })
                      .HasDatabaseName("IX_VoucherDetails_LedgerID_VoucherID");
                entity.HasIndex(d => new { d.VoucherID, d.LedgerID })
                      .HasDatabaseName("IX_VoucherDetails_VoucherID_LedgerID");
                entity.HasIndex(d => new { d.CustomerID, d.LedgerID })
                      .HasDatabaseName("IX_VoucherDetails_CustomerID_LedgerID");
                entity.HasOne(d => d.Voucher)
                      .WithMany(v => v.VoucherDetails)
                      .HasForeignKey(d => d.VoucherID)
                      .OnDelete(DeleteBehavior.Cascade);

                entity.HasOne(d => d.Ledger)
                      .WithMany()
                      .HasForeignKey(d => d.LedgerID)
                      .OnDelete(DeleteBehavior.Restrict);

                entity.HasOne(d => d.SavingAccount)
                      .WithMany()
                      .HasForeignKey(d => d.SavingAccountID)
                      .OnDelete(DeleteBehavior.Restrict);

                entity.HasOne(d => d.ChargeLoanAccount)
                      .WithMany()
                      .HasForeignKey(d => d.ChargeLoanAccountID)
                      .OnDelete(DeleteBehavior.Restrict);
            });

            modelBuilder.Entity<BorrowerLinkedAccounts>(entity =>
            {
                entity.HasOne(b => b.ParentMember)
                      .WithMany()
                      .HasForeignKey(b => b.ParentMemberID)
                      .OnDelete(DeleteBehavior.Restrict);

                entity.HasOne(b => b.LinkedMember)
                      .WithMany()
                      .HasForeignKey(b => b.LinkedMemberID)
                      .OnDelete(DeleteBehavior.Restrict);
            });

            modelBuilder.Entity<EmployeeBankDetail>(entity =>
            {
                entity.HasIndex(e => e.CIFNo).IsUnique();
                entity.HasIndex(e => e.EmployeeID).IsUnique();
                entity.HasIndex(e => e.CustomerID)
                      .IsUnique()
                      .HasFilter("[CustomerID] IS NOT NULL");

                entity.HasOne(e => e.Customer)
                      .WithMany()
                      .HasForeignKey(e => e.CustomerID)
                      .OnDelete(DeleteBehavior.Restrict);

                entity.HasOne(e => e.Branch)
                      .WithMany()
                      .HasForeignKey(e => e.BranchID)
                      .OnDelete(DeleteBehavior.Restrict);

                entity.HasOne(e => e.Department)
                      .WithMany()
                      .HasForeignKey(e => e.DepartmentID)
                      .OnDelete(DeleteBehavior.Restrict);
            });

            modelBuilder.Entity<PigmyCollection>(entity =>
            {
                entity.HasIndex(p => new { p.PigmyAccountId, p.CollectionDate })
                      .IsUnique()
                      .HasFilter("[CollectionSource] IN ('MANUAL', 'IMPORT')");

                entity.HasIndex(p => p.TransactionId)
                      .IsUnique()
                      .HasFilter("[TransactionId] IS NOT NULL");

                entity.HasIndex(p => new { p.AgentId, p.CollectionDate });

                entity.HasIndex(p => p.RemittanceDepositId);
            });

            modelBuilder.Entity<FdScheme>(entity =>
            {
                entity.HasIndex(s => s.SchemeCode)
                      .IsUnique()
                      .HasDatabaseName("UQ_FdSchemes_SchemeCode");
            });

            modelBuilder.Entity<BranchLedgerOpeningBalance>(entity =>
            {
                entity.HasIndex(b => new { b.LedgerID, b.BranchID, b.FinancialYearID })
                      .IsUnique()
                      .HasDatabaseName("UQ_BranchLedgerOpeningBalances_Ledger_Branch_FY");
            });

            modelBuilder.Entity<Sec101CaseMaster>(entity =>
            {
                entity.HasIndex(c => new { c.BranchId, c.CaseNumber })
                      .IsUnique()
                      .HasDatabaseName("UQ_Sec101CaseMasters_Branch_CaseNumber");
                entity.HasIndex(c => c.CustomerId);
            });

            modelBuilder.Entity<Sec101NoticeHistory>(entity =>
            {
                entity.HasIndex(n => new { n.BranchId, n.NoticeNumber })
                      .IsUnique()
                      .HasDatabaseName("UQ_Sec101NoticeHistories_Branch_NoticeNumber");
                entity.HasIndex(n => n.CustomerId);
            });

            modelBuilder.Entity<Sec101LegalExpense>(entity =>
            {
                entity.HasIndex(e => e.CustomerId);
                entity.HasIndex(e => e.NoticeId);
            });

            modelBuilder.Entity<DemandRecovery>(entity =>
            {
                entity.HasIndex(r => r.IdempotencyKey)
                      .IsUnique()
                      .HasFilter("[IdempotencyKey] IS NOT NULL")
                      .HasDatabaseName("UQ_DemandRecoveries_IdempotencyKey");
            });

            modelBuilder.Entity<DemandMemberDetail>(entity =>
            {
                entity.HasIndex(d => d.CustomerId);

                entity.HasOne(d => d.Customer)
                      .WithMany()
                      .HasForeignKey(d => d.CustomerId)
                      .OnDelete(DeleteBehavior.Restrict);
            });

            modelBuilder.Entity<DemandMemberColumnItem>(entity =>
            {
                entity.HasIndex(i => new { i.DemandMemberDetailId, i.SequenceOrder, i.SubRowIndex });
            });

            modelBuilder.Entity<DemandRecoveryAllocation>(entity =>
            {
                entity.HasIndex(a => a.DemandRecoveryId);
                entity.HasIndex(a => a.DemandMemberColumnItemId);
            });

            modelBuilder.Entity<GoldLoanCustody>(entity =>
            {
                entity.HasIndex(c => c.LoanAccountID).IsUnique();
                entity.Property(c => c.TotalGrossWeight).HasPrecision(18, 3);
                entity.Property(c => c.TotalNetWeight).HasPrecision(18, 3);
            });

            modelBuilder.Entity<SansthaBorrowing>(entity =>
            {
                entity.HasIndex(b => b.BorrowingNo).IsUnique();
                entity.HasIndex(b => new { b.BranchID, b.Status, b.SanctionDate });
            });

            modelBuilder.Entity<SansthaBorrowingDisbursement>(entity =>
            {
                entity.HasIndex(d => d.DisbursementNo).IsUnique();
            });

            modelBuilder.Entity<SansthaBorrowingRepayment>(entity =>
            {
                entity.HasIndex(r => r.RepaymentNo).IsUnique();
            });

            modelBuilder.Entity<SansthaBorrowingGoldPledge>(entity =>
            {
                entity.HasIndex(p => new { p.BorrowingID, p.PledgeStatus });
                entity.HasIndex(p => new { p.LoanAccountID, p.PledgeStatus });
            });

            // Performance Composite Indexes for Loan Module & Audit Logs
            modelBuilder.Entity<LoanApplication>(entity =>
            {
                entity.HasIndex(a => new { a.BranchID, a.SanctionStatus, a.ApplicationDate })
                      .HasDatabaseName("IX_LoanApplications_Branch_Status_AppDate");
                entity.HasIndex(a => a.LoanAccountNo)
                      .HasDatabaseName("IX_LoanApplications_LoanAccountNo");
            });

            modelBuilder.Entity<LoanCollection>(entity =>
            {
                entity.HasIndex(c => new { c.BranchID, c.CollectionDate })
                      .HasDatabaseName("IX_LoanCollections_Branch_CollectionDate");
                entity.HasIndex(c => new { c.LoanAccountID, c.CollectionDate })
                      .HasDatabaseName("IX_LoanCollections_LoanAccount_CollectionDate");
                entity.HasIndex(c => c.ReceiptNo)
                      .HasDatabaseName("IX_LoanCollections_ReceiptNo");
            });

            modelBuilder.Entity<LoanDisbursement>(entity =>
            {
                entity.HasIndex(d => new { d.BranchID, d.DisbursementDate })
                      .HasDatabaseName("IX_LoanDisbursements_Branch_DisbursementDate");
                entity.HasIndex(d => new { d.LoanAccountID, d.DisbursementDate })
                      .HasDatabaseName("IX_LoanDisbursements_LoanAccount_DisbursementDate");
            });

            modelBuilder.Entity<AuditLog>(entity =>
            {
                entity.HasIndex(a => new { a.Action, a.Timestamp })
                      .HasDatabaseName("IX_AuditLogs_Action_Timestamp");
            });

            modelBuilder.Entity<PigmyAccount>(entity =>
            {
                entity.HasIndex(p => new { p.BranchID, p.Status, p.PigmyAgentID })
                      .HasDatabaseName("IX_PigmyAccounts_Branch_Status_Agent");
            });

            modelBuilder.Entity<SystemNotification>(entity =>
            {
                entity.HasIndex(n => new { n.BranchID, n.Status, n.ModuleName })
                      .HasDatabaseName("IX_SystemNotifications_Branch_Status_Module");
            });

            // Disable cascade deletes globally to prevent SQL Server multiple cascade paths error
            foreach (var relationship in modelBuilder.Model.GetEntityTypes().SelectMany(e => e.GetForeignKeys()))
            {
                relationship.DeleteBehavior = DeleteBehavior.Restrict;
            }

            // Inform EF Core that tables have database triggers (e.g. trg_AutoReseed_*)
            // This disables EF Core's default 'OUTPUT' clause on SQL Server, preventing Error 334
            foreach (var entityType in modelBuilder.Model.GetEntityTypes())
            {
                var tableName = entityType.GetTableName();
                if (!string.IsNullOrEmpty(tableName) && entityType.ClrType != null && !entityType.IsKeyless)
                {
                    entityType.AddTrigger($"trg_AutoReseed_{tableName}");
                }
            }
        }

        protected override void ConfigureConventions(ModelConfigurationBuilder configurationBuilder)
        {
            configurationBuilder.Properties<decimal>().HavePrecision(18, 2);
            base.ConfigureConventions(configurationBuilder);
        }

        private bool HasAddedBranchStampCandidates()
        {
            foreach (var entry in ChangeTracker.Entries())
            {
                if (entry.State == EntityState.Added &&
                    (entry.Entity is ShareAccount ||
                     entry.Entity is ShareTransaction ||
                     entry.Entity is ShareCertificate ||
                     entry.Entity is PigmyCollection ||
                     entry.Entity is PigmyTransaction ||
                     entry.Entity is SavingAccountClosing))
                {
                    return true;
                }
            }
            return false;
        }

        private void PopulateMissingBranchIdsSync()
        {
            if (!HasAddedBranchStampCandidates()) return;
            try
            {
                foreach (var entry in ChangeTracker.Entries().Where(e => e.State == EntityState.Added).ToList())
                {
                    switch (entry.Entity)
                    {
                        case ShareAccount sa when !sa.BranchID.HasValue || sa.BranchID.Value <= 0:
                            int? saBranch = (sa.Member?.BranchID > 0 ? sa.Member.BranchID : (int?)null)
                                ?? (sa.Customer?.BranchID > 0 ? sa.Customer.BranchID : (int?)null)
                                ?? (sa.MemberId > 0 ? Members.AsNoTracking().Where(m => m.MemberID == sa.MemberId).Select(m => (int?)m.BranchID).FirstOrDefault() : null)
                                ?? (sa.CustomerID > 0 ? Customers.AsNoTracking().Where(c => c.CustomerID == sa.CustomerID).Select(c => (int?)c.BranchID).FirstOrDefault() : null);
                            if (saBranch.HasValue && saBranch.Value > 0) sa.BranchID = saBranch.Value;
                            break;

                        case ShareTransaction st when !st.BranchID.HasValue || st.BranchID.Value <= 0:
                            int? stBranch = (st.ShareAccount?.BranchID > 0 ? st.ShareAccount.BranchID : (int?)null)
                                ?? (st.Voucher?.BranchID > 0 ? st.Voucher.BranchID : (int?)null)
                                ?? (st.Customer?.BranchID > 0 ? st.Customer.BranchID : (int?)null)
                                ?? (st.ShareAccountId > 0 ? ShareAccounts.AsNoTracking().Where(s => s.ShareAccountId == st.ShareAccountId).Select(s => s.BranchID).FirstOrDefault() : null)
                                ?? (st.CustomerID > 0 ? Customers.AsNoTracking().Where(c => c.CustomerID == st.CustomerID).Select(c => (int?)c.BranchID).FirstOrDefault() : null);
                            if (stBranch.HasValue && stBranch.Value > 0) st.BranchID = stBranch.Value;
                            break;

                        case ShareCertificate sc when !sc.BranchID.HasValue || sc.BranchID.Value <= 0:
                            int? scBranch = (sc.ShareAccount?.BranchID > 0 ? sc.ShareAccount.BranchID : (int?)null)
                                ?? (sc.Customer?.BranchID > 0 ? sc.Customer.BranchID : (int?)null)
                                ?? (sc.ShareAccountId > 0 ? ShareAccounts.AsNoTracking().Where(s => s.ShareAccountId == sc.ShareAccountId).Select(s => s.BranchID).FirstOrDefault() : null)
                                ?? (sc.CustomerID > 0 ? Customers.AsNoTracking().Where(c => c.CustomerID == sc.CustomerID).Select(c => (int?)c.BranchID).FirstOrDefault() : null);
                            if (scBranch.HasValue && scBranch.Value > 0) sc.BranchID = scBranch.Value;
                            break;

                        case PigmyCollection pc when !pc.BranchID.HasValue || pc.BranchID.Value <= 0:
                            int? pcBranch = (pc.PigmyAccount?.BranchID > 0 ? pc.PigmyAccount.BranchID : (int?)null)
                                ?? (pc.Agent?.BranchID > 0 ? pc.Agent.BranchID : (int?)null)
                                ?? (pc.Voucher?.BranchID > 0 ? pc.Voucher.BranchID : (int?)null)
                                ?? (pc.PigmyAccountId > 0 ? PigmyAccounts.AsNoTracking().Where(p => p.PigmyAccountID == pc.PigmyAccountId).Select(p => (int?)p.BranchID).FirstOrDefault() : null);
                            if (pcBranch.HasValue && pcBranch.Value > 0) pc.BranchID = pcBranch.Value;
                            break;

                        case PigmyTransaction pt when !pt.BranchID.HasValue || pt.BranchID.Value <= 0:
                            int? ptBranch = (pt.PigmyAccount?.BranchID > 0 ? pt.PigmyAccount.BranchID : (int?)null)
                                ?? (pt.PigmyAccountID > 0 ? PigmyAccounts.AsNoTracking().Where(p => p.PigmyAccountID == pt.PigmyAccountID).Select(p => (int?)p.BranchID).FirstOrDefault() : null);
                            if (ptBranch.HasValue && ptBranch.Value > 0) pt.BranchID = ptBranch.Value;
                            break;

                        case SavingAccountClosing sav when !sav.BranchID.HasValue || sav.BranchID.Value <= 0:
                            int? savBranch = (sav.SavingAccount?.BranchID > 0 ? sav.SavingAccount.BranchID : (int?)null)
                                ?? (sav.Customer?.BranchID > 0 ? sav.Customer.BranchID : (int?)null)
                                ?? (sav.SavingAccountID > 0 ? SavingAccountMasters.AsNoTracking().Where(s => s.SavingAccountID == sav.SavingAccountID).Select(s => (int?)s.BranchID).FirstOrDefault() : null)
                                ?? (sav.CustomerID > 0 ? Customers.AsNoTracking().Where(c => c.CustomerID == sav.CustomerID).Select(c => (int?)c.BranchID).FirstOrDefault() : null);
                            if (savBranch.HasValue && savBranch.Value > 0) sav.BranchID = savBranch.Value;
                            break;
                    }
                }
            }
            catch
            {
                // Never block saves if optional BranchID auto-stamping encounters an edge case
            }
        }

        private async Task PopulateMissingBranchIdsAsync(CancellationToken cancellationToken)
        {
            if (!HasAddedBranchStampCandidates()) return;
            try
            {
                foreach (var entry in ChangeTracker.Entries().Where(e => e.State == EntityState.Added).ToList())
                {
                    switch (entry.Entity)
                    {
                        case ShareAccount sa when !sa.BranchID.HasValue || sa.BranchID.Value <= 0:
                            int? saBranch = (sa.Member?.BranchID > 0 ? sa.Member.BranchID : (int?)null)
                                ?? (sa.Customer?.BranchID > 0 ? sa.Customer.BranchID : (int?)null)
                                ?? (sa.MemberId > 0 ? await Members.AsNoTracking().Where(m => m.MemberID == sa.MemberId).Select(m => (int?)m.BranchID).FirstOrDefaultAsync(cancellationToken) : null)
                                ?? (sa.CustomerID > 0 ? await Customers.AsNoTracking().Where(c => c.CustomerID == sa.CustomerID).Select(c => (int?)c.BranchID).FirstOrDefaultAsync(cancellationToken) : null);
                            if (saBranch.HasValue && saBranch.Value > 0) sa.BranchID = saBranch.Value;
                            break;

                        case ShareTransaction st when !st.BranchID.HasValue || st.BranchID.Value <= 0:
                            int? stBranch = (st.ShareAccount?.BranchID > 0 ? st.ShareAccount.BranchID : (int?)null)
                                ?? (st.Voucher?.BranchID > 0 ? st.Voucher.BranchID : (int?)null)
                                ?? (st.Customer?.BranchID > 0 ? st.Customer.BranchID : (int?)null)
                                ?? (st.ShareAccountId > 0 ? await ShareAccounts.AsNoTracking().Where(s => s.ShareAccountId == st.ShareAccountId).Select(s => s.BranchID).FirstOrDefaultAsync(cancellationToken) : null)
                                ?? (st.CustomerID > 0 ? await Customers.AsNoTracking().Where(c => c.CustomerID == st.CustomerID).Select(c => (int?)c.BranchID).FirstOrDefaultAsync(cancellationToken) : null);
                            if (stBranch.HasValue && stBranch.Value > 0) st.BranchID = stBranch.Value;
                            break;

                        case ShareCertificate sc when !sc.BranchID.HasValue || sc.BranchID.Value <= 0:
                            int? scBranch = (sc.ShareAccount?.BranchID > 0 ? sc.ShareAccount.BranchID : (int?)null)
                                ?? (sc.Customer?.BranchID > 0 ? sc.Customer.BranchID : (int?)null)
                                ?? (sc.ShareAccountId > 0 ? await ShareAccounts.AsNoTracking().Where(s => s.ShareAccountId == sc.ShareAccountId).Select(s => s.BranchID).FirstOrDefaultAsync(cancellationToken) : null)
                                ?? (sc.CustomerID > 0 ? await Customers.AsNoTracking().Where(c => c.CustomerID == sc.CustomerID).Select(c => (int?)c.BranchID).FirstOrDefaultAsync(cancellationToken) : null);
                            if (scBranch.HasValue && scBranch.Value > 0) sc.BranchID = scBranch.Value;
                            break;

                        case PigmyCollection pc when !pc.BranchID.HasValue || pc.BranchID.Value <= 0:
                            int? pcBranch = (pc.PigmyAccount?.BranchID > 0 ? pc.PigmyAccount.BranchID : (int?)null)
                                ?? (pc.Agent?.BranchID > 0 ? pc.Agent.BranchID : (int?)null)
                                ?? (pc.Voucher?.BranchID > 0 ? pc.Voucher.BranchID : (int?)null)
                                ?? (pc.PigmyAccountId > 0 ? await PigmyAccounts.AsNoTracking().Where(p => p.PigmyAccountID == pc.PigmyAccountId).Select(p => (int?)p.BranchID).FirstOrDefaultAsync(cancellationToken) : null);
                            if (pcBranch.HasValue && pcBranch.Value > 0) pc.BranchID = pcBranch.Value;
                            break;

                        case PigmyTransaction pt when !pt.BranchID.HasValue || pt.BranchID.Value <= 0:
                            int? ptBranch = (pt.PigmyAccount?.BranchID > 0 ? pt.PigmyAccount.BranchID : (int?)null)
                                ?? (pt.PigmyAccountID > 0 ? await PigmyAccounts.AsNoTracking().Where(p => p.PigmyAccountID == pt.PigmyAccountID).Select(p => (int?)p.BranchID).FirstOrDefaultAsync(cancellationToken) : null);
                            if (ptBranch.HasValue && ptBranch.Value > 0) pt.BranchID = ptBranch.Value;
                            break;

                        case SavingAccountClosing sav when !sav.BranchID.HasValue || sav.BranchID.Value <= 0:
                            int? savBranch = (sav.SavingAccount?.BranchID > 0 ? sav.SavingAccount.BranchID : (int?)null)
                                ?? (sav.Customer?.BranchID > 0 ? sav.Customer.BranchID : (int?)null)
                                ?? (sav.SavingAccountID > 0 ? await SavingAccountMasters.AsNoTracking().Where(s => s.SavingAccountID == sav.SavingAccountID).Select(s => (int?)s.BranchID).FirstOrDefaultAsync(cancellationToken) : null)
                                ?? (sav.CustomerID > 0 ? await Customers.AsNoTracking().Where(c => c.CustomerID == sav.CustomerID).Select(c => (int?)c.BranchID).FirstOrDefaultAsync(cancellationToken) : null);
                            if (savBranch.HasValue && savBranch.Value > 0) sav.BranchID = savBranch.Value;
                            break;
                    }
                }
            }
            catch
            {
                // Never block saves if optional BranchID auto-stamping encounters an edge case
            }
        }

        public override int SaveChanges(bool acceptAllChangesOnSuccess)
        {
            PopulateMissingBranchIdsSync();
            return base.SaveChanges(acceptAllChangesOnSuccess);
        }

        public override async Task<int> SaveChangesAsync(bool acceptAllChangesOnSuccess, CancellationToken cancellationToken = default)
        {
            await PopulateMissingBranchIdsAsync(cancellationToken);
            return await base.SaveChangesAsync(acceptAllChangesOnSuccess, cancellationToken);
        }
    }
}
