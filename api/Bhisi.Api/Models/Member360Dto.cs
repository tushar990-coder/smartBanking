using System;
using System.Collections.Generic;

namespace Bhisi.Api.Models
{
    public class Member360Dto
    {
        public MemberInfoDto MemberInfo { get; set; } = new();
        public BalanceSummaryDto Balances { get; set; } = new();
        public PortfolioSummaryDto Portfolio { get; set; } = new();
        public Member360AccountDetailsDto AccountDetails { get; set; } = new();
        public List<Member360GuarantorLoanDto> GuarantorLoans { get; set; } = new();
        public List<Member360LockerDto> Lockers { get; set; } = new();
        public List<Member360AlertDto> SmartAlerts { get; set; } = new();
        public List<RecentTransactionDto> RecentTransactions { get; set; } = new();
    }

    public class MemberInfoDto
    {
        public int? CustomerID { get; set; }
        public int MemberID { get; set; }
        public bool HasValidMemberRecord { get; set; }
        public int BranchID { get; set; }
        public string MemberCode { get; set; } = string.Empty;
        public string? OldMemberCode { get; set; }
        public string? LegacyCustomerNo { get; set; }
        public string? CustomerType { get; set; }
        public string? CIFNo { get; set; }
        public string FirstName { get; set; } = string.Empty;
        public string? MiddleName { get; set; }
        public string LastName { get; set; } = string.Empty;
        public string? NickName { get; set; }
        public string MobileNo { get; set; } = string.Empty;
        public string AadhaarNo { get; set; } = string.Empty;
        public bool HasAadhaar { get; set; }
        public string? PANNo { get; set; }
        public string? Address { get; set; }
        public string? Village { get; set; }
        public string? Taluka { get; set; }
        public string? District { get; set; }
        public string? NomineeName { get; set; }
        public string? NomineeRelation { get; set; }
        public string? KYCStatus { get; set; }
        public bool HasBankDetails { get; set; }
        public string? BankSummary { get; set; }
        public string BranchName { get; set; } = string.Empty;
        public DateTime JoiningDate { get; set; }
        public string Status { get; set; } = "Active";
        public string? MembershipType { get; set; }
        public string? PhotoPath { get; set; }
        public string? SignaturePath { get; set; }
        public string? AadhaarDocPath { get; set; }
        public string? PanDocPath { get; set; }
    }

    public class BalanceSummaryDto
    {
        public decimal TotalDeposits { get; set; }
        public decimal TotalLoansOutstanding { get; set; }
        public decimal ShareCapital { get; set; }
        public decimal DividendPayable { get; set; }
        public decimal LienLockedDeposits { get; set; }
        public decimal GuarantorExposure { get; set; }
        public decimal OverdueLoanAmount { get; set; }
    }

    public class PortfolioSummaryDto
    {
        public ProductSummaryDto Savings { get; set; } = new();
        public ProductSummaryDto FixedDeposits { get; set; } = new();
        public ProductSummaryDto RecurringDeposits { get; set; } = new();
        public ProductSummaryDto Pigmy { get; set; } = new();
        public ProductSummaryDto Loans { get; set; } = new();
        public ProductSummaryDto Shares { get; set; } = new();
    }

    public class ProductSummaryDto
    {
        public int Accounts { get; set; }
        public int ClosedAccounts { get; set; }
        public decimal Balance { get; set; }
        public string StatusColor { get; set; } = "Gray"; // Green, Yellow, Red, Gray
        public string? LastTxDate { get; set; }
        public string? FolioNo { get; set; } // Only for shares
        public int ShareCount { get; set; } // Actual TotalShareCount (replaces hardcoded /100)
        public decimal DividendPayable { get; set; } // Only for shares
        public int LienAccounts { get; set; }
        public int DormantAccounts { get; set; }
        public int NpaAccounts { get; set; }
        public int UpcomingMaturityCount { get; set; }
    }

    public class Member360AccountDetailsDto
    {
        public List<Member360AccountRowDto> Savings { get; set; } = new();
        public List<Member360AccountRowDto> FixedDeposits { get; set; } = new();
        public List<Member360AccountRowDto> RecurringDeposits { get; set; } = new();
        public List<Member360AccountRowDto> Pigmy { get; set; } = new();
        public List<Member360AccountRowDto> Loans { get; set; } = new();
        public List<Member360AccountRowDto> Shares { get; set; } = new();
    }

    public class Member360AccountRowDto
    {
        public int AccountId { get; set; }
        public string AccountNo { get; set; } = string.Empty;
        public string? LegacyNo { get; set; }
        public string? SchemeOrType { get; set; }
        public decimal Balance { get; set; }
        public decimal? SecondaryAmount { get; set; } // MaturityAmount / Sanctioned / Installment / Dividend
        public decimal? InterestRate { get; set; }
        public string? OpeningDate { get; set; }
        public string? MaturityDate { get; set; }
        public string Status { get; set; } = "Active";
        public bool IsActive { get; set; } = true;
        public bool IsLienMarked { get; set; }
        public string? LienRefNo { get; set; }
        public string? NpaClass { get; set; }
        public bool IsOverdue { get; set; }
        public decimal OverdueAmount { get; set; }
        public string? ExtraInfo { get; set; }
    }

    public class Member360GuarantorLoanDto
    {
        public int LoanAccountId { get; set; }
        public string LoanAccountNo { get; set; } = string.Empty;
        public string? LegacyAccountNo { get; set; }
        public int? BorrowerCustomerId { get; set; }
        public string BorrowerName { get; set; } = string.Empty;
        public string? BorrowerMobile { get; set; }
        public string? LoanType { get; set; }
        public decimal OutstandingAmount { get; set; }
        public decimal OverdueAmount { get; set; }
        public string Status { get; set; } = "Active";
        public string? NpaClass { get; set; }
        public bool IsOverdue { get; set; }
        public string GuarantorRole { get; set; } = "जामीनदार १";
    }

    public class Member360LockerDto
    {
        public int AllotmentId { get; set; }
        public string LockerAccountNo { get; set; } = string.Empty;
        public string? LockerNo { get; set; }
        public string? ExpiryDate { get; set; }
        public decimal AnnualRent { get; set; }
        public string Status { get; set; } = "Active";
        public bool IsRentDue { get; set; }
    }

    public class Member360AlertDto
    {
        public string Code { get; set; } = string.Empty;
        public string Severity { get; set; } = "info"; // danger, warning, success, info
        public string Label { get; set; } = string.Empty;
        public string? TargetTab { get; set; }
    }

    public class RecentTransactionDto
    {
        public string Date { get; set; } = string.Empty;
        public string Module { get; set; } = string.Empty;
        public string ModuleKey { get; set; } = string.Empty; // savings, fd, rd, pigmy, loans, shares
        public string TransactionType { get; set; } = string.Empty;
        public bool IsCredit { get; set; }
        public decimal Amount { get; set; }
        public string Branch { get; set; } = string.Empty;
        public string VoucherNo { get; set; } = string.Empty;
        public string? AccountNo { get; set; }
    }
}
