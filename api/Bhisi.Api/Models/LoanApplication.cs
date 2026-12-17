using System;
using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace Bhisi.Api.Models
{
    public class LoanApplication
    {
        [Key]
        public int LoanApplicationID { get; set; }

        [StringLength(50)]
        public string? ApplicationNo { get; set; } = string.Empty; // Auto-generated e.g. APP-HQ-2425-001

        [Required]
        public int BranchID { get; set; } = 1;

        [ForeignKey("BranchID")]
        public Branch? Branch { get; set; }

        [Required]
        public DateTime ApplicationDate { get; set; } = DateTime.Today;

        public int? CustomerID { get; set; }

        [ForeignKey("CustomerID")]
        public Customer? Customer { get; set; }

        public int? CoCustomerID { get; set; }

        [ForeignKey("CoCustomerID")]
        public Customer? CoCustomer { get; set; }

        public int? CoCustomer2ID { get; set; }

        [ForeignKey("CoCustomer2ID")]
        public Customer? CoCustomer2 { get; set; }

        [Required]
        public int LoanRateID { get; set; }

        [ForeignKey("LoanRateID")]
        public LoanRate? LoanRate { get; set; }

        [Required]
        [Column(TypeName = "decimal(18,2)")]
        public decimal RequestedAmount { get; set; }

        [Required]
        [Column(TypeName = "decimal(18,2)")]
        public decimal InterestRate { get; set; } // Editable

        [Required]
        public int DurationMonths { get; set; }

        [Required]
        [StringLength(50)]
        public string InstallmentFrequency { get; set; } = "मासिक (Monthly)";

        [Column(TypeName = "decimal(18,2)")]
        public decimal InstallmentAmount { get; set; }

        public int NoOfInstallments { get; set; }

        public DateTime? FirstInstallmentDate { get; set; }

        public DateTime? MaturityDate { get; set; }

        public int? RecommendedByDirectorID { get; set; }

        [ForeignKey("RecommendedByDirectorID")]
        public Customer? RecommendedByDirector { get; set; }

        [StringLength(200)]
        public string? Purpose { get; set; }

        public int? Guarantor1CustomerID { get; set; }

        [ForeignKey("Guarantor1CustomerID")]
        public Customer? Guarantor1Customer { get; set; }

        public int? Guarantor2CustomerID { get; set; }

        [ForeignKey("Guarantor2CustomerID")]
        public Customer? Guarantor2Customer { get; set; }

        [StringLength(500)]
        public string? SecurityDetails { get; set; }

        [Column(TypeName = "decimal(18,2)")]
        public decimal SecurityValue { get; set; }

        [StringLength(50)]
        public string? LoanAccountNo { get; set; } // Generated upon creation

        [StringLength(50)]
        public string? LegacyAccountNumber { get; set; } // जुना कर्ज खाते क्र. (Auto-next from Opening Balance / Scheme max, editable)

        // =========================================================================
        // STAGE 2: LOAN SANCTION & APPRAISAL WORKFLOW FIELDS (कर्ज मंजुरी व छाननी)
        // =========================================================================
        [StringLength(30)]
        public string SanctionStatus { get; set; } = "Pending"; // Pending, OnHold, Sanctioned, Rejected, Cancelled

        [StringLength(50)]
        public string? SanctionNo { get; set; } // Auto-generated e.g. SANC-001-2612-001

        public DateTime? SanctionDate { get; set; }

        [StringLength(100)]
        public string? SanctionAuthority { get; set; }

        [StringLength(100)]
        public string? ResolutionNo { get; set; }

        public DateTime? BoardMeetingDate { get; set; }

        public bool IsRatificationPending { get; set; } = false;

        [Column(TypeName = "decimal(18,2)")]
        public decimal? RecommendedAmount { get; set; }

        [Column(TypeName = "decimal(18,2)")]
        public decimal? SanctionedAmount { get; set; }

        [Column(TypeName = "decimal(18,2)")]
        public decimal? SanctionedInterestRate { get; set; }

        public int? SanctionedDurationMonths { get; set; }

        public int? SanctionedNoOfInstallments { get; set; }

        [Column(TypeName = "decimal(18,2)")]
        public decimal? SanctionedInstallmentAmount { get; set; }

        public int MoratoriumMonths { get; set; } = 0;

        [StringLength(40)]
        public string? DisbursementModeAllowed { get; set; } = "Single";

        public int? SanctionValidityDays { get; set; } = 30;

        public DateTime? SanctionExpiryDate { get; set; }

        [Column(TypeName = "decimal(18,2)")]
        public decimal? MonthlyIncome { get; set; }

        [Column(TypeName = "decimal(18,2)")]
        public decimal? ExistingMonthlyObligations { get; set; }

        [StringLength(1000)]
        public string? SanctionConditions { get; set; }

        [StringLength(500)]
        public string? ScrutinyRemarks { get; set; }

        [StringLength(500)]
        public string? RejectionReason { get; set; }

        public int? SanctionedByUserID { get; set; }

        [StringLength(100)]
        public string? SanctionedByName { get; set; }

        // Multi-Tranche Disbursement Tracking Properties (Not Mapped to DB table directly)
        [NotMapped]
        public decimal TotalDisbursedAmount { get; set; }

        [NotMapped]
        public decimal PendingSanctionedAmount { get; set; }

        [NotMapped]
        public int DisbursementCount { get; set; }

        [NotMapped]
        public string DisbursementStatus { get; set; } = "Pending";

        [NotMapped]
        public int? LinkedLoanAccountID { get; set; }

        [NotMapped]
        public string? LegacyLoanAccountNo { get; set; }

        [NotMapped]
        public decimal? MemberShareBalance { get; set; }
    }
}
