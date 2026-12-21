using System;
using System.Collections.Generic;

namespace Bhisi.Api.Models
{
    public class MemberBalanceReportDto
    {
        public int? CustomerID { get; set; }
        public int MemberId { get; set; }
        public string MemberCode { get; set; } = string.Empty;
        public string LegacyMemberNo { get; set; } = string.Empty;
        public string CIFNo { get; set; } = string.Empty;
        public string MemberName { get; set; } = string.Empty;
        public decimal Balance { get; set; }
        public string BalanceType { get; set; } = string.Empty; // "Dr" or "Cr"
    }

    public class TrialBalanceItemDto
    {
        public string LedgerName { get; set; } = string.Empty;
        public decimal OpeningBalance { get; set; }
        public string OpeningType { get; set; } = string.Empty; // "Dr" or "Cr"
        public decimal TotalDebit { get; set; }
        public decimal TotalCredit { get; set; }
        public decimal ClosingBalance { get; set; }
        public string ClosingType { get; set; } = string.Empty; // "Dr" or "Cr"
    }

    public class ReportNodeDto
    {
        public int Id { get; set; }
        public string Name { get; set; } = string.Empty;
        public string? Code { get; set; }
        public int DisplayOrder { get; set; }
        public int GroupDisplayOrder { get; set; }
        public string Nature { get; set; } = string.Empty;
        public bool IsGroup { get; set; }

        // For P&L and Balance Sheet
        public decimal Amount { get; set; }
        public decimal PreviousYearAmount { get; set; }

        // For Trial Balance
        public decimal OpeningBalance { get; set; }
        public string OpeningType { get; set; } = string.Empty;
        public decimal TotalDebit { get; set; }
        public decimal TotalCredit { get; set; }
        public decimal ClosingBalance { get; set; }
        public string ClosingType { get; set; } = string.Empty;

        public List<ReportNodeDto> Children { get; set; } = new();
    }

    public class TrialBalanceResponseDto
    {
        public List<ReportNodeDto> Nodes { get; set; } = new();
        public string? FinancialYearCode { get; set; }
        public bool IsOpeningBalanceLocked { get; set; }
        public DateTime? OpeningBalanceLockedOn { get; set; }
        public int PendingVouchersCount { get; set; }
        public decimal PendingVouchersAmount { get; set; }
        public List<ExcludedOpeningLedgerDto> IncomeExpenseOpeningLedgers { get; set; } = new();
        public decimal IncomeExpenseOpeningNetDifference { get; set; }
    }

    public class ProfitAndLossDto
    {
        public List<ReportNodeDto> Expenses { get; set; } = new();
        public List<ReportNodeDto> Incomes { get; set; } = new();
        public decimal TotalExpense { get; set; }
        public decimal TotalIncome { get; set; }
        public decimal TotalPreviousYearExpense { get; set; }
        public decimal TotalPreviousYearIncome { get; set; }
        public decimal NetProfit { get; set; }
        public decimal NetLoss { get; set; }
        public decimal PreviousYearNetProfit { get; set; }
        public decimal PreviousYearNetLoss { get; set; }
        public string? PreviousYearLabel { get; set; }
        public string? CurrentYearLabel { get; set; }
        public string? FinancialYearCode { get; set; }
        public string? PreviousFinancialYearCode { get; set; }
        public bool IsMidYearFromDate { get; set; }
        public bool IsComparativePriorFy { get; set; }
        public bool IsOpeningBalanceLocked { get; set; }
        public DateTime? OpeningBalanceLockedOn { get; set; }
        public int PendingVouchersCount { get; set; }
        public decimal PendingVouchersAmount { get; set; }
        public List<ExcludedOpeningLedgerDto> IncomeExpenseOpeningLedgers { get; set; } = new();
        public decimal IncomeExpenseOpeningNetDifference { get; set; }
    }

    public class AuthorizedCapitalDisclosureDto
    {
        public decimal CurrentYearAmount { get; set; }
        public decimal PreviousYearAmount { get; set; }
        public decimal ShareFaceValue { get; set; } = 100m;
        public int CurrentYearShareCount { get; set; }
        public int PreviousYearShareCount { get; set; }
        public DateTime? CurrentEffectiveDate { get; set; }
        public DateTime? PreviousEffectiveDate { get; set; }
        public string? CurrentResolutionNo { get; set; }
        public bool IsInstitutionLevel { get; set; } = true;
    }

    public class ExcludedOpeningLedgerDto
    {
        public int LedgerID { get; set; }
        public string LedgerCode { get; set; } = string.Empty;
        public string LedgerName { get; set; } = string.Empty;
        public string GroupName { get; set; } = string.Empty;
        public string RootNature { get; set; } = string.Empty; // Income, Expenses, Unmapped
        public decimal OpeningBalance { get; set; }
        public string OpeningBalanceType { get; set; } = "Dr";
    }

    public class FormNDisclosuresDto
    {
        public string? RegistrationNo { get; set; }
        public DateTime? RegistrationDate { get; set; }
        public string? FinancialYearCode { get; set; }
        public int ActiveLoanAccountsCount { get; set; }
        public decimal TotalLoanPrincipalOutstanding { get; set; }
        public int OverdueLoanAccountsCount { get; set; }
        public decimal OverdueLoanPrincipalAmount { get; set; }
        public decimal ReceivableInterestAmount { get; set; }
        public decimal OverdueInterestAmount { get; set; }
        public int ActiveLegalCasesCount { get; set; }
        public decimal ActiveLegalCasesClaimAmount { get; set; }
    }

    public class BalanceSheetDto
    {
        public AuthorizedCapitalDisclosureDto? AuthorizedCapital { get; set; }
        public FormNDisclosuresDto? FormNDisclosures { get; set; }
        public List<ReportNodeDto> Liabilities { get; set; } = new();
        public List<ReportNodeDto> Assets { get; set; } = new();
        public decimal TotalLiabilities { get; set; }
        public decimal TotalAssets { get; set; }
        public decimal TotalPreviousYearLiabilities { get; set; }
        public decimal TotalPreviousYearAssets { get; set; }
        public decimal Difference { get; set; }
        public bool IsTallied { get; set; }
        public decimal PreviousYearDifference { get; set; }
        public bool IsPreviousYearTallied { get; set; } = true;
        public int PendingVouchersCount { get; set; }
        public decimal PendingVouchersAmount { get; set; }
        public bool IsMidYearFromDate { get; set; }
        public string? PreviousYearLabel { get; set; }
        public string? CurrentYearLabel { get; set; }
        public bool IsOpeningBalanceLocked { get; set; }
        public DateTime? OpeningBalanceLockedOn { get; set; }
        public bool IsAsOfSnapshotMode { get; set; }
        public List<ExcludedOpeningLedgerDto> ExcludedOpeningLedgers { get; set; } = new();
        public decimal ExcludedOpeningNetDifference { get; set; }
    }

    public class GeneralLedgerDto
    {
        public string LedgerName { get; set; } = string.Empty;
        public decimal OpeningBalance { get; set; }
        public string OpeningType { get; set; } = string.Empty;
        public List<GeneralLedgerTransactionDto> Transactions { get; set; } = new();
        public decimal TotalDebit { get; set; }
        public decimal TotalCredit { get; set; }
        public decimal ClosingBalance { get; set; }
        public string ClosingType { get; set; } = string.Empty;
    }

    public class GeneralLedgerTransactionDto
    {
        public DateTime Date { get; set; }
        public string VoucherNo { get; set; } = string.Empty;
        public string VoucherType { get; set; } = string.Empty;
        public string Narration { get; set; } = string.Empty;
        public decimal Debit { get; set; }
        public decimal Credit { get; set; }
        public decimal Balance { get; set; }
        public string BalanceType { get; set; } = string.Empty;
    }

    public class DaybookResponseDto
    {
        public decimal OpeningBalance { get; set; }
        public decimal ClosingBalance { get; set; }
        public List<DaybookGroupDto> Receipts { get; set; } = new List<DaybookGroupDto>();
        public List<DaybookGroupDto> Payments { get; set; } = new List<DaybookGroupDto>();
        public decimal TotalReceiptsCash { get; set; }
        public decimal TotalReceiptsTransfer { get; set; }
        public decimal TotalPaymentsCash { get; set; }
        public decimal TotalPaymentsTransfer { get; set; }
        public string VoucherStatus { get; set; } = "approved";
        public bool IsDraft { get; set; } = false;
    }

    public class DaybookGroupDto
    {
        public int LedgerId { get; set; }
        public string LedgerName { get; set; } = string.Empty;
        public decimal TotalCash { get; set; }
        public decimal TotalTransfer { get; set; }
        public List<DaybookEntryDto> Entries { get; set; } = new List<DaybookEntryDto>();
    }

    public class DaybookEntryDto
    {
        public string VoucherNo { get; set; } = string.Empty;
        public string Narration { get; set; } = string.Empty;
        public decimal CashAmount { get; set; }
        public decimal TransferAmount { get; set; }
        public string Status { get; set; } = string.Empty;
        public int? BranchId { get; set; }
        public string? BranchName { get; set; }
        public bool IsCrossBranch { get; set; }
        public int? HomeBranchId { get; set; }
        public string? FullVoucherNo { get; set; }
        public string? DisplayCustomerNo { get; set; }
        public string? DisplayAccountNo { get; set; }
        public bool IsLegacyCustomerNo { get; set; }
        public bool IsLegacyAccountNo { get; set; }
    }

    public class DaybookBatchResponseDto
    {
        public List<DaybookDayDto> Days { get; set; } = new();
    }

    public class DaybookDayDto
    {
        public string Date { get; set; } = string.Empty;
        public DaybookResponseDto Data { get; set; } = new();
    }

    public class CashBookResponseDto
    {
        public decimal OpeningBalance { get; set; }
        public string OpeningType { get; set; } = string.Empty;
        public decimal ClosingBalance { get; set; }
        public string ClosingType { get; set; } = string.Empty;
        public List<CashBookGroupDto> Receipts { get; set; } = new();
        public List<CashBookGroupDto> Payments { get; set; } = new();
        public decimal TotalReceipts { get; set; }
        public decimal TotalPayments { get; set; }
    }

    public class CashBookGroupDto
    {
        public int LedgerId { get; set; }
        public string LedgerName { get; set; } = string.Empty;
        public decimal TotalAmount { get; set; }
        public List<CashBookEntryDto> Entries { get; set; } = new();
    }

    public class CashBookEntryDto
    {
        public string VoucherNo { get; set; } = string.Empty;
        public string Details { get; set; } = string.Empty;
        public decimal Amount { get; set; }
    }

    public class CashBookBatchResponseDto
    {
        public List<CashBookDayDto> Days { get; set; } = new();
    }

    public class CashBookDayDto
    {
        public string Date { get; set; } = string.Empty;
        public CashBookResponseDto Data { get; set; } = new();
    }

    public class LoanDisbursementRegisterDto
    {
        public int LoanDisbursementID { get; set; }
        public DateTime DisbursementDate { get; set; }
        public string LoanAccountNo { get; set; } = string.Empty;
        public string? LegacyAccountNumber { get; set; }
        public string CifNo { get; set; } = string.Empty;
        public string MemberCode { get; set; } = string.Empty;
        public string BorrowerName { get; set; } = string.Empty;
        public string LoanType { get; set; } = string.Empty;
        public decimal SanctionedAmount { get; set; }
        public decimal ShareDeduction { get; set; }
        public decimal DepositDeduction { get; set; }
        public decimal OtherDeductions { get; set; }
        public decimal NetAmountPaid { get; set; }
        public string Guarantor1Name { get; set; } = string.Empty;
        public string Guarantor2Name { get; set; } = string.Empty;
        public string? VoucherNo { get; set; }
        public string? PassingStatus { get; set; }
    }

    public class LoanCollectionRegisterDto
    {
        public int LoanCollectionID { get; set; }
        public DateTime CollectionDate { get; set; }
        public string ReceiptNo { get; set; } = string.Empty;
        public string LoanAccountNo { get; set; } = string.Empty;
        public string? LegacyAccountNumber { get; set; }
        public string CifNo { get; set; } = string.Empty;
        public string MemberCode { get; set; } = string.Empty;
        public string MemberName { get; set; } = string.Empty;
        public string LoanType { get; set; } = string.Empty;
        public decimal PrincipalCollected { get; set; }
        public decimal ReceivableInterestCollected { get; set; }
        public decimal InterestCollected { get; set; }
        public decimal PenaltyInterestCollected { get; set; }
        public decimal SurchargeCollected { get; set; }
        public decimal FeesCollected { get; set; }
        public decimal TotalAmountReceived { get; set; }
        public decimal GrandTotalReceived { get; set; }
        public string? FeesSummary { get; set; }
        public string PaymentMode { get; set; } = string.Empty;
        public int BranchID { get; set; }
        public string BranchName { get; set; } = string.Empty;
        public int? HomeBranchID { get; set; }
        public string HomeBranchName { get; set; } = string.Empty;
        public bool IsCrossBranch { get; set; }
        public int? VoucherID { get; set; }
        public int? HomeBranchVoucherID { get; set; }
        public string? VoucherNo { get; set; }
        public string? PassingStatus { get; set; }
    }

    public class LoanTrancheDetailDto
    {
        public int DisbursementID { get; set; }
        public DateTime DisbursementDate { get; set; }
        public decimal DisbursementAmount { get; set; }
        public string PaymentMode { get; set; } = string.Empty;
        public decimal NetAmountPaid { get; set; }
    }

    public class LoanRecoveryExpenseBreakdownDto
    {
        public int ExpenseId { get; set; }
        public string ExpenseType { get; set; } = string.Empty;
        public string ExpenseTypeLabel { get; set; } = string.Empty;
        public decimal Amount { get; set; }
        public DateTime ExpenseDate { get; set; }
        public bool CapitalizeToLoanPrincipal { get; set; }
        public bool IsPrincipalApplied { get; set; }
        public int? VoucherId { get; set; }
        public string VoucherNo { get; set; } = string.Empty;
        public string VoucherStatus { get; set; } = string.Empty;
        public string? Remarks { get; set; }
    }

    public class AccountDetailsAndScheduleDto
    {
        public decimal SanctionedAmount { get; set; }
        public DateTime? DisbursementDate { get; set; }
        public decimal March31Balance { get; set; }
        public bool IsOpeningBalance { get; set; }
        public decimal CurrentPrincipalBalance { get; set; }
        public decimal PurePrincipalBalance { get; set; }
        public decimal CapitalizedInterestAmount { get; set; }
        public decimal CapitalizedRecoveryCharges { get; set; }
        public decimal PendingPrincipalCharges { get; set; }
        public decimal UnpaidRecoveryExpenses { get; set; }
        public decimal PendingRecoveryExpenses { get; set; }
        public decimal CurrentInterestBalance { get; set; }
        public decimal CurrentOverdueInterestBalance { get; set; }
        public decimal TotalDisbursedAmount { get; set; }
        public int DisbursementCount { get; set; }
        public decimal PendingSanctionedAmount { get; set; }
        public DateTime? LastInstallmentPaidDate { get; set; }
        public DateTime? LastInterestPostingDate { get; set; }
        public DateTime? LastPenalPostingDate { get; set; }
        public decimal AccruedPenalInterest { get; set; }
        public decimal EffectivePenalInterestDue { get; set; }
        public decimal PenalInterestRate { get; set; }
        public int PenalOverdueDays { get; set; }
        public int PenalGraceDays { get; set; }
        public string PenalInterestBasis { get; set; } = "OverduePrincipal";
        public bool AllowManualPenalInRecovery { get; set; } = true;
        public bool IsGoldLoanScheme { get; set; } = false;
        public bool IsPenalInterestApplicable { get; set; } = true;
        public List<GoldLoanAutoChargeDto> AutoSchemeCharges { get; set; } = new();
        public List<LoanRecoveryExpenseBreakdownDto> RecoveryExpenseBreakdown { get; set; } = new();
        public List<LoanTrancheDetailDto> Tranches { get; set; } = new();
        public List<LoanInstallmentScheduleDto> Schedule { get; set; } = new();
    }

    public class GoldLoanAutoChargeDto
    {
        public string FeeType { get; set; } = string.Empty; // LockerRent | NoticeFee | OtherIncome
        public string LabelMarathi { get; set; } = string.Empty;
        public decimal RatePercent { get; set; }
        public string Basis { get; set; } = "AnnualDays"; // AnnualDays | FlatPrincipal
        public int Days { get; set; }
        public decimal BasePrincipal { get; set; }
        public decimal GrossCalculatedAmount { get; set; }
        public decimal AlreadyPaidAmount { get; set; }
        public decimal NetDueAmount { get; set; }
        public int LedgerID { get; set; }
        public string LedgerName { get; set; } = string.Empty;
    }

    public class LoanInstallmentScheduleDto
    {
        public int InstallmentNo { get; set; }
        public DateTime DueDate { get; set; }
        public decimal PrincipalAmount { get; set; }
        public decimal InterestAmount { get; set; }
        public decimal TotalAmount { get; set; }
        public string Status { get; set; } = string.Empty;
        public DateTime? PaidDate { get; set; }
        public decimal OpeningBalance { get; set; }
        public decimal ClosingBalance { get; set; }
        public int Days { get; set; }
        public decimal InterestRate { get; set; }
        public decimal PaidPrincipal { get; set; }
        public decimal PaidInterest { get; set; }
        public decimal RemainingPrincipal { get; set; }
        public int OverdueDays { get; set; }
        public string? ReceiptNo { get; set; }
    }

    public class LoanOpeningBalanceDto
    {
        public int LoanOpeningBalanceID { get; set; } = 0;
        public int BranchID { get; set; } = 1;
        public string? BranchCodeOrName { get; set; }
        public int? CustomerID { get; set; }
        public int? MemberID { get; set; }
        public int LoanRateID { get; set; }
        public string LoanAccountNo { get; set; } = string.Empty;
        public string? LegacyAccountNumber { get; set; }
        public decimal PrincipalBalance { get; set; }
        public decimal PurePrincipalBalance { get; set; } = 0;
        public decimal CapitalizedInterestAmount { get; set; } = 0;
        public decimal InterestBalance { get; set; }
        public decimal OverdueInterestBalance { get; set; }
        public decimal InterestProvisionBalance { get; set; } = 0;
        public string InitialNpaClassification { get; set; } = "Standard";
        public bool ChargeInterestOnCapitalizedAmount { get; set; } = true;
        public DateTime OpeningDate { get; set; }
        public DateTime? LoanDisbursementDate { get; set; }
        public decimal SanctionedAmount { get; set; }
        public decimal? DisbursedAmount { get; set; }
        public decimal InterestRate { get; set; }
        public int DurationMonths { get; set; }
        public decimal InstallmentAmount { get; set; }
        public DateTime? FirstInstallmentDate { get; set; }
        public DateTime? MaturityDate { get; set; }
        public string InstallmentFrequency { get; set; } = "à¤®à¤¾à¤¸à¤¿à¤• (Monthly)";
        public DateTime? LastInstallmentPaidDate { get; set; }
        public string Guarantor1 { get; set; } = string.Empty;
        public string Guarantor2 { get; set; } = string.Empty;
        public int? Guarantor1CustomerID { get; set; }
        public int? Guarantor2CustomerID { get; set; }
        public int? CoCustomerID { get; set; }
        public int? CoCustomer2ID { get; set; }
        public string SecurityDetails { get; set; } = string.Empty;
        public decimal SecurityValue { get; set; }
        public int NoOfInstallments { get; set; }
        public List<OpeningBalanceScheduleDto> Schedule { get; set; } = new();
        public List<GoldLoanDetailItemDto> GoldItems { get; set; } = new();
        public List<LoanDepositCollateralDto> DepositCollaterals { get; set; } = new();
    }

    public class LoanDepositCollateralDto
    {
        public int CollateralID { get; set; }
        public int? LoanApplicationID { get; set; }
        public int? LoanAccountID { get; set; }
        public int CustomerID { get; set; }
        public string CollateralType { get; set; } = "FixedDeposit"; // FixedDeposit, PigmyDeposit, RecurringDeposit, SavingDeposit
        public int DepositAccountID { get; set; }
        public string DepositAccountNo { get; set; } = string.Empty;
        public decimal DepositAmount { get; set; }
        public decimal CurrentDepositBalance { get; set; }
        public DateTime? MaturityDate { get; set; }
        public decimal LienAmount { get; set; }
        public string LienStatus { get; set; } = "Pledged"; // Pledged, LienMarked, Released, Invoked
        public string? Remarks { get; set; }
    }

    public class GoldLoanDetailItemDto
    {
        public long? GoldLoanDetailID { get; set; }
        public string OrnamentName { get; set; } = string.Empty;
        public int Quantity { get; set; } = 1;
        public decimal GrossWeight { get; set; }
        public decimal NetWeight { get; set; }
        public decimal Purity { get; set; }
        public decimal GoldRatePerGram { get; set; }
        public decimal EstimatedValue { get; set; }
        public string? Remarks { get; set; }
        public string? ImagePath { get; set; }
        public string? ValuerName { get; set; }
        public decimal ValuerValuation { get; set; }
        public string? ValuationReceiptNo { get; set; }
        public DateTime? ValuationDate { get; set; }
    }

    public class OpeningBalanceScheduleDto
    {
        public int No { get; set; }
        public DateTime Date { get; set; }
        public decimal Principal { get; set; }
        public decimal Interest { get; set; }
        public decimal Total { get; set; }
        public decimal Balance { get; set; }
        public decimal OpeningBalance { get; set; }
        public decimal ClosingBalance { get; set; }
        public int Days { get; set; }
        public decimal InterestRate { get; set; }
    }
    public class LoanLedgerReportDto
    {
        public SansthaDetail? SansthaInfo { get; set; }
        public string LoanType { get; set; } = string.Empty;
        public string LoanAccountNo { get; set; } = string.Empty;
        public string? LegacyAccountNumber { get; set; }
        public string Status { get; set; } = string.Empty;
        public decimal SanctionedAmount { get; set; }
        public string MemberName { get; set; } = string.Empty;
        public decimal InterestRate { get; set; }
        public DateTime? DisbursementDate { get; set; }
        public decimal InstallmentAmount { get; set; }
        public string AadhaarNo { get; set; } = string.Empty;
        public string PanNo { get; set; } = string.Empty;
        public string CifNo { get; set; } = string.Empty;
        public DateTime? MaturityDate { get; set; }
        public int DurationMonths { get; set; }
        public int OverdueInstallmentCount { get; set; }
        public decimal OverduePrincipal { get; set; }
        public DateTime? OverdueSinceDate { get; set; }
        public decimal OverdueAmount { get; set; }
        public decimal OpeningPrincipalBalance { get; set; }
        
        public string BranchName { get; set; } = string.Empty;
        public decimal PrincipalBalance { get; set; }
        public decimal PurePrincipalBalance { get; set; }
        public decimal CapitalizedInterestAmount { get; set; }
        public decimal CapitalizedRecoveryCharges { get; set; }
        public decimal UnpaidRecoveryExpenses { get; set; }
        public decimal ReceivableInterestBalance { get; set; }
        public DateTime? OpeningBalanceDate { get; set; }
        public DateTime? InterestFromDate { get; set; }
        public DateTime? InterestToDate { get; set; }
        public int InterestDaysToDate { get; set; }
        public decimal CalculatedInterestToDate { get; set; }
        public decimal TotalPayableAsOfToDate { get; set; }
        public string MobileNo { get; set; } = string.Empty;
        public string? LegacyCustomerNo { get; set; }
        public string InstallmentFrequency { get; set; } = string.Empty;
        public string? InterestCalculationMethod { get; set; }
        public string? LoanInstallmentType { get; set; }
        public string? CollateralCategory { get; set; }
        public string? SecurityDetails { get; set; }
        public decimal SecurityValue { get; set; }
        public bool IsDepositBackedLoan { get; set; }
        public List<LoanLedgerGuarantorDto> Guarantors { get; set; } = new();
        public List<LoanLedgerDepositCollateralDto> DepositCollaterals { get; set; } = new();
        public List<LoanLedgerTransactionDto> Transactions { get; set; } = new();
        public List<OpeningBalanceScheduleDto> InstallmentChart { get; set; } = new();
    }

    public class LoanLedgerGuarantorDto
    {
        public string Name { get; set; } = string.Empty;
    }

    public class LoanLedgerDepositCollateralDto
    {
        public int CollateralID { get; set; }
        public string CollateralType { get; set; } = string.Empty;
        public string DepositTypeLabel { get; set; } = string.Empty;
        public string SchemeName { get; set; } = string.Empty;
        public int DepositAccountID { get; set; }
        public string DepositAccountNo { get; set; } = string.Empty;
        public string? LegacyDepositAccountNo { get; set; }
        public string HolderName { get; set; } = string.Empty;
        public DateTime? OpeningDate { get; set; }
        public DateTime? MaturityDate { get; set; }
        public decimal InterestRate { get; set; }
        public decimal DepositAmount { get; set; }
        public decimal CurrentBalance { get; set; }
        public decimal? MaturityAmount { get; set; }
        public decimal LienAmount { get; set; }
        public string LienStatus { get; set; } = string.Empty;
        public string DepositStatus { get; set; } = string.Empty;
    }

    public class LoanLedgerTransactionDto
    {
        public DateTime Date { get; set; }
        public string ReceiptNo { get; set; } = string.Empty;
        public string Particulars { get; set; } = string.Empty;
        public bool IsOpeningRow { get; set; }
        public string? PassingStatus { get; set; }
        public string? VoucherNo { get; set; }
        public decimal LoanDisbursement { get; set; }
        public decimal PrincipalDeposit { get; set; }
        public decimal Interest { get; set; }
        public decimal PenalInterest { get; set; }
        public decimal ReceivableInterest { get; set; }
        public decimal RecoveryCharges { get; set; }
        public decimal OtherFees { get; set; }
        public string? OtherFeesDetails { get; set; }
        public decimal Total { get; set; }
        public int Days { get; set; }
        public decimal Balance { get; set; }
    }

    public class OverdueLoanReportDto
    {
        public SansthaDetail? SansthaInfo { get; set; }
        public List<OverdueLoanRowDto> Rows { get; set; } = new();
    }

    public class OverdueLoanRowDto
    {
        public int LoanAccountID { get; set; }
        public string LoanAccountNo { get; set; } = string.Empty;
        public string? LegacyAccountNumber { get; set; }
        public string LoanType { get; set; } = string.Empty;
        public int? CustomerID { get; set; }
        public string CifNo { get; set; } = string.Empty;
        public int MemberID { get; set; }
        public string MemberCode { get; set; } = string.Empty;
        public string MemberName { get; set; } = string.Empty;
        public string MobileNo { get; set; } = string.Empty;
        public DateTime LoanDate { get; set; }
        public decimal SanctionedAmount { get; set; }
        public decimal PrincipalBalance { get; set; }
        public decimal OverduePrincipal { get; set; }
        public decimal CapitalizedRecoveryCharges { get; set; }
        public decimal RecoveryExpensesDue { get; set; }
        public DateTime? OverdueSinceDate { get; set; }
        public int OverdueInstallmentsCount { get; set; }
        public decimal InstallmentAmount { get; set; }
        public decimal OutstandingInterest { get; set; }
        public string GuarantorDetails { get; set; } = string.Empty;
        public DateTime? MaturityDate { get; set; }
        public string Remarks { get; set; } = string.Empty;
    }

    public class LoanSchedulePreviewRequest
    {
        public int LoanRateID { get; set; }
        public decimal LoanAmount { get; set; }
        public decimal InterestRate { get; set; }
        public int NoOfInstallments { get; set; }
        public int DurationMonths { get; set; }
        public string InstallmentFrequency { get; set; } = "à¤®à¤¾à¤¸à¤¿à¤• (Monthly)";
        public DateTime LoanDisbursementDate { get; set; }
        public DateTime? FirstInstallmentDate { get; set; }
        public decimal? CustomInstallmentAmount { get; set; }
    }

    public class DaybookSummaryResponseDto
    {
        public decimal OpeningBalance { get; set; }
        public decimal ClosingBalance { get; set; }
        public List<DaybookSummaryGroupDto> Groups { get; set; } = new();
        public decimal TotalReceiptsCash { get; set; }
        public decimal TotalReceiptsTransfer { get; set; }
        public decimal TotalPaymentsCash { get; set; }
        public decimal TotalPaymentsTransfer { get; set; }
        public string VoucherStatus { get; set; } = "approved";
        public bool IsDraft { get; set; } = false;
    }

    public class DaybookSummaryBatchResponseDto
    {
        public List<DaybookSummaryDayDto> Days { get; set; } = new();
    }

    public class DaybookSummaryDayDto
    {
        public string Date { get; set; } = string.Empty;
        public DaybookSummaryResponseDto Data { get; set; } = new();
    }

    public class DaybookSummaryGroupDto
    {
        public int GroupId { get; set; }
        public string GroupName { get; set; } = string.Empty;
        public List<DaybookSummaryLedgerDto> Ledgers { get; set; } = new();
    }

    public class DaybookSummaryLedgerDto
    {
        public int LedgerId { get; set; }
        public string LedgerName { get; set; } = string.Empty;
        public string VoucherNo { get; set; } = string.Empty;
        public string MemberDetails { get; set; } = string.Empty;
        public string Narration { get; set; } = string.Empty;
        public decimal ReceiptCash { get; set; }
        public decimal ReceiptTransfer { get; set; }
        public decimal ReceiptTotal => ReceiptCash + ReceiptTransfer;
        public decimal PaymentCash { get; set; }
        public decimal PaymentTransfer { get; set; }
        public decimal PaymentTotal => PaymentCash + PaymentTransfer;
    }

    public class SavingKhatavaniReportDto
    {
        public SansthaDetail? SansthaDetail { get; set; }
        public string AccountNo { get; set; } = string.Empty;
        public string? OldAccountNo { get; set; }
        public string MemberCode { get; set; } = string.Empty;
        public string CIFNo { get; set; } = string.Empty;
        public string CustomerName { get; set; } = string.Empty;
        public string MemberName { get; set; } = string.Empty;
        public string AccountType { get; set; } = string.Empty;
        public string LedgerName { get; set; } = string.Empty;
        public string SchemeName { get; set; } = string.Empty;
        public DateTime OpeningDate { get; set; }
        public decimal OpeningBalance { get; set; }
        public decimal CurrentBalance { get; set; }
        public decimal MinimumBalance { get; set; }
        public decimal LienAmount { get; set; }
        public decimal AvailableBalance { get; set; }
        public decimal InterestRate { get; set; }
        public decimal PeriodOpeningBalance { get; set; }
        public decimal PeriodTotalDebit { get; set; }
        public decimal PeriodTotalCredit { get; set; }
        public decimal ClosingBalance { get; set; }
        public List<SavingKhatavaniTransactionDto> Transactions { get; set; } = new();
    }

    public class SavingKhatavaniTransactionDto
    {
        public int? TransactionID { get; set; }
        public DateTime Date { get; set; }
        public string Particulars { get; set; } = string.Empty;
        public string? VoucherNo { get; set; }
        public string? PassingStatus { get; set; }
        public bool IsOrphanEntry { get; set; }
        public bool HasLiveLinkedFd { get; set; }
        public string? LinkedFdAccountNo { get; set; }
        public decimal Debit { get; set; }
        public decimal Credit { get; set; }
        public decimal Balance { get; set; }
    }

    public class RdKhatavaniReportDto
    {
        public SansthaDetail? SansthaDetail { get; set; }
        public int RdAccountID { get; set; }
        public string AccountNo { get; set; } = string.Empty;
        public string? OldAccountNo { get; set; }
        public string? LegacyAccountNumber { get; set; }
        public bool IsLegacyAccount { get; set; }
        public string MemberCode { get; set; } = string.Empty;
        public string CIFNo { get; set; } = string.Empty;
        public string CustomerName { get; set; } = string.Empty;
        public string? MobileNo { get; set; }
        public string? JointCustomerName { get; set; }
        public string? NomineeName { get; set; }
        public string? NomineeRelation { get; set; }
        public string? PassbookNo { get; set; }
        public string AccountType { get; set; } = string.Empty;
        public string SchemeName { get; set; } = string.Empty;
        public string SchemeCode { get; set; } = string.Empty;
        public decimal InterestRate { get; set; }
        public string InterestMethod { get; set; } = string.Empty;
        public int DurationMonths { get; set; }
        public decimal InstallmentAmount { get; set; }
        public DateTime OpeningDate { get; set; }
        public DateTime MaturityDate { get; set; }
        public decimal MaturityAmount { get; set; }
        public string Status { get; set; } = string.Empty;
        public int TotalPaidInstallments { get; set; }
        public decimal TotalDepositedAmount { get; set; }
        public decimal CumulativeInterestAccrued { get; set; }
        public decimal LegacyAccruedInt { get; set; }
        public string InterestPostingMethod { get; set; } = "ProvisionToPayable";
        public decimal TotalCapitalizedInterest { get; set; }
        public decimal TotalProvisionedInterest { get; set; }
        public decimal CurrentTotalBalance { get; set; }

        public decimal PeriodOpeningBalance { get; set; }
        public decimal PeriodTotalDebit { get; set; }
        public decimal PeriodTotalCredit { get; set; }
        public decimal PeriodTotalInterest { get; set; }
        public decimal PeriodTotalPenalty { get; set; }
        public decimal ClosingBalance { get; set; }

        public List<RdKhatavaniTransactionDto> Transactions { get; set; } = new();
        public List<RdKhatavaniScheduleDto> Schedules { get; set; } = new();
    }

    public class RdKhatavaniTransactionDto
    {
        public int SrNo { get; set; }
        public DateTime Date { get; set; }
        public string VoucherNo { get; set; } = string.Empty;
        public int? InstallmentNo { get; set; }
        public string TransactionType { get; set; } = string.Empty;
        public string Particulars { get; set; } = string.Empty;
        public string? PassingStatus { get; set; }
        public string PaymentMode { get; set; } = string.Empty;
        public string CollectionSource { get; set; } = string.Empty;
        public string? AgentName { get; set; }
        public decimal Debit { get; set; }
        public decimal Credit { get; set; }
        public decimal InterestAmount { get; set; }
        public decimal PenaltyAmount { get; set; }
        public decimal Balance { get; set; }
    }

    public class RdKhatavaniScheduleDto
    {
        public int InstallmentNo { get; set; }
        public DateTime DueDate { get; set; }
        public decimal ExpectedAmount { get; set; }
        public DateTime? PaidDate { get; set; }
        public decimal PaidAmount { get; set; }
        public int OverdueDays { get; set; }
        public decimal PenaltyCharged { get; set; }
        public decimal PenaltyWaived { get; set; }
        public string Status { get; set; } = string.Empty;
        public string? VoucherNo { get; set; }
        public string? PassingStatus { get; set; }
    }

    public class PigmyKhatavaniReportDto
    {
        public SansthaDetail? SansthaDetail { get; set; }
        public int PigmyAccountID { get; set; }
        public string AccountNo { get; set; } = string.Empty;
        public string? OldAccountNo { get; set; }
        public string? LegacyAccountNumber { get; set; }
        public string MemberCode { get; set; } = string.Empty;
        public string CIFNo { get; set; } = string.Empty;
        public string CustomerName { get; set; } = string.Empty;
        public string? MobileNo { get; set; }
        public string BranchName { get; set; } = string.Empty;
        public int? PigmyAgentID { get; set; }
        public string AgentName { get; set; } = string.Empty;
        public string AgentCode { get; set; } = string.Empty;
        public string SchemeName { get; set; } = string.Empty;
        public decimal InterestRate { get; set; }
        public decimal DailyDepositAmount { get; set; }
        public DateTime OpeningDate { get; set; }
        public DateTime MaturityDate { get; set; }
        public decimal TotalDepositedAmount { get; set; }
        public decimal TotalWithdrawnAmount { get; set; }
        public decimal CurrentBalance { get; set; }
        public string Status { get; set; } = string.Empty;

        public decimal TotalPostedInterest { get; set; }
        public decimal PeriodPostedInterest { get; set; }
        public string InterestPostingMethod { get; set; } = "CapitalizeToPrincipal";
        public decimal TotalProvisionedInterest { get; set; }
        public decimal PeriodProvisionedInterest { get; set; }
        public int DelayedTransactionsCount { get; set; }
        public int MaxDelayDays { get; set; }

        public decimal PeriodOpeningBalance { get; set; }
        public decimal PeriodTotalDebit { get; set; }
        public decimal PeriodTotalCredit { get; set; }
        public decimal ClosingBalance { get; set; }

        public List<PigmyKhatavaniTransactionDto> Transactions { get; set; } = new();
    }

    public class PigmyKhatavaniTransactionDto
    {
        public int SrNo { get; set; }
        public DateTime Date { get; set; }
        public DateTime TransactionDate { get; set; }
        public DateTime ValueDate { get; set; }
        public DateTime? SystemPostedOn { get; set; }
        public int DelayDays { get; set; }
        public bool IsDelayedPosting { get; set; }
        public string ReferenceId { get; set; } = string.Empty;
        public string TransactionType { get; set; } = string.Empty;
        public string Particulars { get; set; } = string.Empty;
        public string? PassingStatus { get; set; }
        public decimal Debit { get; set; }
        public decimal Credit { get; set; }
        public decimal InterestAmount { get; set; }
        public bool IsInterest { get; set; }
        public decimal Balance { get; set; }
    }

    public class GoldJewelryReportItemDto
    {
        public int SrNo { get; set; }
        public long? GoldLoanDetailID { get; set; }
        public int LoanAccountID { get; set; }
        public string LoanAccountNo { get; set; } = string.Empty;
        public int? LoanApplicationID { get; set; }
        public int? CustomerID { get; set; }
        public string CifNo { get; set; } = string.Empty;
        public int MemberID { get; set; }
        public string MemberCode { get; set; } = string.Empty;
        public string BorrowerName { get; set; } = string.Empty;
        public string CustomerMobile { get; set; } = string.Empty;
        public string CustomerAddress { get; set; } = string.Empty;
        public string LoanRateName { get; set; } = string.Empty;
        public decimal InterestRate { get; set; }
        public int DurationMonths { get; set; }
        public string OrnamentName { get; set; } = string.Empty;
        public decimal EstimatedValue { get; set; }
        public decimal NetWeight { get; set; }
        public decimal GrossWeight { get; set; }
        public int Quantity { get; set; }
        public decimal Purity { get; set; }
        public decimal GoldRatePerGram { get; set; }
        public string? ValuerName { get; set; }
        public decimal ValuerValuation { get; set; }
        public string? ValuationReceiptNo { get; set; }
        public DateTime? ValuationDate { get; set; }
        public string? ImagePath { get; set; }
        public string? Remarks { get; set; }
        public string LoanStatus { get; set; } = "Active";
        public decimal SanctionedAmount { get; set; }
        public decimal PrincipalBalance { get; set; }
        public DateTime? LoanDisbursementDate { get; set; }
        public string? LegacyAccountNumber { get; set; }
        public string? ApplicationNo { get; set; }
        public string? SecurityDetails { get; set; }
        public decimal SecurityValue { get; set; }
        public bool IsCollateralDetailPending { get; set; }
        public string? VoucherStatus { get; set; }
        public string? BranchName { get; set; }
        public string? PacketNumber { get; set; }
        public string? CustodyStatus { get; set; }
        public string? CustodyLocationDisplay { get; set; }
        public bool IsRepledged { get; set; }
    }

    public class GoldJewelryReportResponseDto
    {
        public SansthaDetail? SansthaInfo { get; set; }
        public string ReportDate { get; set; } = string.Empty;
        public string BranchName { get; set; } = "à¤¸à¤°à¥à¤µ à¤¶à¤¾à¤–à¤¾";
        public List<GoldJewelryReportItemDto> Items { get; set; } = new();
        public decimal TotalEstimatedValue { get; set; }
        public decimal TotalValuerValuation { get; set; }
        public decimal TotalNetWeight { get; set; }
        public decimal TotalGrossWeight { get; set; }
        public int TotalQuantity { get; set; }
        public int TotalAccountsCount { get; set; }
        public int PendingCollateralAccountsCount { get; set; }
        public decimal TotalSanctionedAmount { get; set; }
        public decimal TotalPrincipalBalance { get; set; }
    }

    public class AlphanumericComparer : IComparer<string?>
    {
        public int Compare(string? x, string? y)
        {
            if (x == null && y == null) return 0;
            if (x == null) return -1;
            if (y == null) return 1;

            string[] xParts = System.Text.RegularExpressions.Regex.Split(x.Trim(), "([0-9]+)");
            string[] yParts = System.Text.RegularExpressions.Regex.Split(y.Trim(), "([0-9]+)");

            for (int i = 0; i < Math.Min(xParts.Length, yParts.Length); i++)
            {
                if (xParts[i] != yParts[i])
                {
                    if (int.TryParse(xParts[i], out int xNum) && int.TryParse(yParts[i], out int yNum))
                    {
                        return xNum.CompareTo(yNum);
                    }
                    return string.Compare(xParts[i], yParts[i], StringComparison.OrdinalIgnoreCase);
                }
            }

            return xParts.Length.CompareTo(yParts.Length);
        }
    }

    public class CustomerReportRowDto
    {
        public int SrNo { get; set; }
        public int CustomerID { get; set; }
        public string CIFNo { get; set; } = string.Empty;
        public string? LegacyCustomerNo { get; set; }
        public string FullName { get; set; } = string.Empty;
        public string? FullNameEng { get; set; }
        public string? MobileNo { get; set; }
        public string? Email { get; set; }
        public string? Address { get; set; }
        public string? Village { get; set; }
        public string? Taluka { get; set; }
        public string? District { get; set; }
        public string CustomerType { get; set; } = "Individual";
        public string KYCStatus { get; set; } = "Verified";
        public string? AadhaarNoMasked { get; set; }
        public string? PANNo { get; set; }
        public string? Gender { get; set; }
        public DateTime? BirthDate { get; set; }
        public DateTime RegistrationDate { get; set; }
        public int BranchID { get; set; }
        public string BranchName { get; set; } = string.Empty;
        public string Status { get; set; } = "Active";
        public string? RiskCategory { get; set; }
        public int LinkedAccountsCount { get; set; }
    }

    public class CustomerReportResponseDto
    {
        public int TotalCustomers { get; set; }
        public int ActiveCustomers { get; set; }
        public int InactiveCustomers { get; set; }
        public int KycVerifiedCount { get; set; }
        public int KycPendingCount { get; set; }
        public int IndividualCount { get; set; }
        public int CommercialCount { get; set; }
        public List<CustomerReportRowDto> Rows { get; set; } = new();
    }

    public class LedgerOptionWithEntryDto
    {
        public int LedgerID { get; set; }
        public string LedgerName { get; set; } = string.Empty;
        public string AccountType { get; set; } = string.Empty;
        public int EntryCount { get; set; }
        public decimal TotalDebit { get; set; }
        public decimal TotalCredit { get; set; }
        public decimal NetBalance { get; set; }
        public string NetBalanceType { get; set; } = "Dr";
    }

    public class CustomerOpeningBalanceRowDto
    {
        public int SrNo { get; set; }
        public int CustomerOpeningBalanceID { get; set; }
        public int CustomerID { get; set; }
        public string CIFNo { get; set; } = string.Empty;
        public string? LegacyCustomerNo { get; set; }
        public string? MemberNo { get; set; }
        public string CustomerName { get; set; } = string.Empty;
        public string? MobileNo { get; set; }
        public string? Village { get; set; }
        public string? Address { get; set; }
        public int LedgerID { get; set; }
        public string LedgerName { get; set; } = string.Empty;
        public decimal Amount { get; set; }
        public string BalanceType { get; set; } = "Dr";
        public decimal DebitAmount => BalanceType == "Dr" ? Amount : 0;
        public decimal CreditAmount => BalanceType == "Cr" ? Amount : 0;
        public DateTime CreatedOn { get; set; }
    }

    public class CustomerOpeningBalanceReportDto
    {
        public int? SelectedLedgerId { get; set; }
        public string SelectedLedgerName { get; set; } = string.Empty;
        public int TotalCustomers { get; set; }
        public decimal TotalDebit { get; set; }
        public decimal TotalCredit { get; set; }
        public decimal NetBalance { get; set; }
        public string NetBalanceType { get; set; } = "Dr";
        public List<CustomerOpeningBalanceRowDto> Rows { get; set; } = new();
    }

    public class FdLedgerCustomerOptionDto
    {
        public int CustomerID { get; set; }
        public string CIFNo { get; set; } = string.Empty;
        public string? LegacyCustomerNo { get; set; }
        public string CustomerName { get; set; } = string.Empty;
        public string CustomerNameEng { get; set; } = string.Empty;
        public string? NickName { get; set; }
        public string MobileNo { get; set; } = string.Empty;
        public int FdCount { get; set; }
        public decimal TotalDepositAmount { get; set; }
        public List<string> AccountNumbers { get; set; } = new();
        public List<string> SchemeNames { get; set; } = new();
    }

    public class FdLedgerAccountOptionDto
    {
        public int FdAccountID { get; set; }
        public int CustomerID { get; set; }
        public int FdSchemeID { get; set; }
        public string SchemeName { get; set; } = string.Empty;
        public string AccountNo { get; set; } = string.Empty;
        public string? LegacyAccountNumber { get; set; }
        public string? ReceiptNo { get; set; }
        public decimal DepositAmount { get; set; }
        public decimal MaturityAmount { get; set; }
        public string Status { get; set; } = string.Empty;
        public string OpeningDate { get; set; } = string.Empty;
        public string CustomerName { get; set; } = string.Empty;
        public string CustomerNameEng { get; set; } = string.Empty;
        public string? NickName { get; set; }
        public string CIFNo { get; set; } = string.Empty;
        public string? LegacyCustomerNo { get; set; }
        public string MobileNo { get; set; } = string.Empty;
    }

    public class FdLedgerOptionsResponseDto
    {
        public int? BranchID { get; set; }
        public int? FdSchemeID { get; set; }
        public int TotalAccountsCount { get; set; }
        public decimal TotalDepositAmount { get; set; }
        public List<FdLedgerCustomerOptionDto> Customers { get; set; } = new();
        public List<FdLedgerAccountOptionDto> Accounts { get; set; } = new();
    }

    public class FdLedgerTxDto
    {
        public int FdTransactionID { get; set; }
        public int FdAccountID { get; set; }
        public string AccountNo { get; set; } = string.Empty;
        public string? LegacyAccountNumber { get; set; }
        public string CustomerName { get; set; } = string.Empty;
        public string CIFNo { get; set; } = string.Empty;
        public string TransactionDate { get; set; } = string.Empty;
        public string? TransactionType { get; set; }
        public string DebitCredit { get; set; } = "Cr";
        public decimal Debit { get; set; }
        public decimal Credit { get; set; }
        public decimal Balance { get; set; }
        public decimal Amount { get; set; }
        public string? VoucherNo { get; set; }
        public string? PassingStatus { get; set; }
        public string Narration { get; set; } = string.Empty;
        public bool IsInterestPosting { get; set; }
        public bool IsCapitalizedInterest { get; set; }
        public decimal InterestCredit { get; set; }
        public decimal InterestDebit { get; set; }
        public decimal PrincipalBalance { get; set; }
        public decimal InterestBalance { get; set; }
    }

    public class FdLedgerAccountDto
    {
        public int FdAccountID { get; set; }
        public int FdSchemeID { get; set; }
        public string SchemeCode { get; set; } = string.Empty;
        public string SchemeName { get; set; } = string.Empty;
        public string InterestPostingMethod { get; set; } = "On Principal";
        public string InterestType { get; set; } = "Maturity";
        public int CustomerID { get; set; }
        public string CustomerName { get; set; } = string.Empty;
        public string CIFNo { get; set; } = string.Empty;
        public string? LegacyCustomerNo { get; set; }
        public string AccountNo { get; set; } = string.Empty;
        public string? LegacyAccountNumber { get; set; }
        public string OpeningDate { get; set; } = string.Empty;
        public string MaturityDate { get; set; } = string.Empty;
        public decimal DepositAmount { get; set; }
        public decimal InterestRate { get; set; }
        public decimal MaturityAmount { get; set; }
        public string Status { get; set; } = string.Empty;
        public string? PaymentMode { get; set; }
        public string? NomineeName { get; set; }
        public string? NomineeRelation { get; set; }
        public string DurationType { get; set; } = "Months";
        public int DurationValue { get; set; }
        public int DurationInDays { get; set; }
        public bool IsLienMarked { get; set; }
        public string LienLoanAccountNo { get; set; } = string.Empty;
        public decimal LienAmount { get; set; }
        public string? Remarks { get; set; }
        public int DurationMonths { get; set; }
        public decimal TotalAccruedInterest { get; set; }
        public decimal OpeningBalance { get; set; }
        public decimal OpeningPrincipalBalance { get; set; }
        public decimal OpeningInterestBalance { get; set; }
        public decimal PeriodTotalDebit { get; set; }
        public decimal PeriodTotalCredit { get; set; }
        public decimal ClosingBalance { get; set; }
        public int RenewalCount { get; set; }
        public string? OriginalOpeningDate { get; set; }
        public List<FdLedgerTxDto> Transactions { get; set; } = new();
    }

    public class FdConsolidatedLedgerDto
    {
        public int AccountsCount { get; set; }
        public decimal TotalDepositAmount { get; set; }
        public decimal TotalMaturityAmount { get; set; }
        public decimal OpeningBalance { get; set; }
        public decimal OpeningPrincipalBalance { get; set; }
        public decimal OpeningInterestBalance { get; set; }
        public decimal PeriodTotalDebit { get; set; }
        public decimal PeriodTotalCredit { get; set; }
        public decimal ClosingBalance { get; set; }
        public int RenewalCount { get; set; }
        public string? OriginalOpeningDate { get; set; }
        public List<FdLedgerTxDto> Transactions { get; set; } = new();
    }

    public class FdSchemeLedgerGroupDto
    {
        public int FdSchemeID { get; set; }
        public string SchemeName { get; set; } = string.Empty;
        public string SchemeCode { get; set; } = string.Empty;
        public int AccountsCount { get; set; }
        public decimal TotalDepositAmount { get; set; }
        public decimal TotalMaturityAmount { get; set; }
        public decimal OpeningBalance { get; set; }
        public decimal OpeningPrincipalBalance { get; set; }
        public decimal OpeningInterestBalance { get; set; }
        public decimal PeriodTotalDebit { get; set; }
        public decimal PeriodTotalCredit { get; set; }
        public decimal ClosingBalance { get; set; }
        public List<FdLedgerAccountDto> Accounts { get; set; } = new();
        public FdConsolidatedLedgerDto Consolidated { get; set; } = new();
    }

    public class FdLedgerStatementResponseDto
    {
        public int CustomerID { get; set; }
        public string CustomerName { get; set; } = string.Empty;
        public int MemberID { get; set; }
        public string MemberCode { get; set; } = string.Empty;
        public string CIFNo { get; set; } = string.Empty;
        public string? LegacyCustomerNo { get; set; }
        public string MemberName { get; set; } = string.Empty;
        public string MobileNo { get; set; } = string.Empty;
        public string Address { get; set; } = string.Empty;
        public string BranchName { get; set; } = string.Empty;
        public bool IsAllCustomers { get; set; }
        public int SelectedSchemeId { get; set; }
        public string SelectedSchemeName { get; set; } = string.Empty;
        public int TotalFDAccountsCount { get; set; }
        public decimal TotalPrincipalInvested { get; set; }
        public decimal TotalMaturityValue { get; set; }
        public decimal TotalOpeningBalance { get; set; }
        public decimal TotalOpeningPrincipalBalance { get; set; }
        public decimal TotalOpeningInterestBalance { get; set; }
        public decimal TotalPeriodDebit { get; set; }
        public decimal TotalPeriodCredit { get; set; }
        public decimal TotalClosingBalance { get; set; }
        public string? FromDate { get; set; }
        public string? ToDate { get; set; }
        public List<FdLedgerAccountDto> Accounts { get; set; } = new();
        public List<FdSchemeLedgerGroupDto> SchemeGroups { get; set; } = new();
    }
}

