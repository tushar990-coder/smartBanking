using System;
using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace Bhisi.Api.Models
{
    public class LoanAccount
    {
        [Key]
        public int LoanAccountID { get; set; }

        [Required]
        public int BranchID { get; set; } = 1;

        [ForeignKey("BranchID")]
        public virtual Branch? Branch { get; set; }

        public int? LoanApplicationID { get; set; }
        [ForeignKey("LoanApplicationID")]
        public LoanApplication? LoanApplication { get; set; }

        public int? CustomerID { get; set; }
        [ForeignKey("CustomerID")]
        [InverseProperty("LoanAccounts")]
        public Customer? Customer { get; set; }

        public int? MemberID { get; set; }
        [ForeignKey("MemberID")]
        public Member? Member { get; set; }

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

        [StringLength(50)]
        public string? LoanAccountNo { get; set; } = string.Empty;

        [Required]
        [Column(TypeName = "decimal(18,2)")]
        public decimal PrincipalBalance { get; set; }

        [Column(TypeName = "decimal(18,2)")]
        public decimal PurePrincipalBalance { get; set; } = 0; // मूळ शुद्ध मुद्दल बाकी

        [Column(TypeName = "decimal(18,2)")]
        public decimal CapitalizedInterestAmount { get; set; } = 0; // मुद्दलात समाविष्ट झालेले व्याज

        [Column(TypeName = "decimal(18,2)")]
        public decimal CapitalizedRecoveryCharges { get; set; } = 0; // मुद्दलात समाविष्ट वसूली व पोसटेज खर्च

        [Required]
        [Column(TypeName = "decimal(18,2)")]
        public decimal InterestBalance { get; set; }

        [Required]
        [Column(TypeName = "decimal(18,2)")]
        public decimal OverdueInterestBalance { get; set; }

        [Column(TypeName = "decimal(18,2)")]
        public decimal InterestProvisionBalance { get; set; } = 0; // थकीत व्याज तरतूद / अनामत

        // Immutable Opening Balance Snapshot Columns (never mutated by post-opening collections, interest runs, charges, or closures)
        [Column(TypeName = "decimal(18,2)")]
        public decimal? OpeningPrincipalBalance { get; set; }

        [Column(TypeName = "decimal(18,2)")]
        public decimal? OpeningPurePrincipalBalance { get; set; }

        [Column(TypeName = "decimal(18,2)")]
        public decimal? OpeningCapitalizedInterestAmount { get; set; }

        [Column(TypeName = "decimal(18,2)")]
        public decimal? OpeningInterestBalance { get; set; }

        [Column(TypeName = "decimal(18,2)")]
        public decimal? OpeningOverdueInterestBalance { get; set; }

        [Column(TypeName = "decimal(18,2)")]
        public decimal? OpeningInterestProvisionBalance { get; set; }

        [StringLength(20)]
        public string InitialNpaClassification { get; set; } = "Standard"; // Standard, SubStandard, Doubtful, Loss

        public bool ChargeInterestOnCapitalizedAmount { get; set; } = true; // समाविष्ट व्याजावर पुढील व्याज आकारायचे का?

        [Required]
        public DateTime OpeningDate { get; set; }

        public DateTime? LoanDisbursementDate { get; set; }

        public DateTime? SanctionDate { get; set; }

        [StringLength(100)]
        public string? ResolutionNo { get; set; }

        [Column(TypeName = "decimal(18,2)")]
        public decimal SanctionedAmount { get; set; }

        [Column(TypeName = "decimal(18,2)")]
        public decimal InterestRate { get; set; }

        public int DurationMonths { get; set; }

        [Column(TypeName = "decimal(18,2)")]
        public decimal InstallmentAmount { get; set; }

        public DateTime? FirstInstallmentDate { get; set; }
        public DateTime? MaturityDate { get; set; }
        
        [StringLength(50)]
        public string InstallmentFrequency { get; set; } = "मासिक (Monthly)";

        public DateTime? LastInstallmentPaidDate { get; set; }
        public DateTime? LastInterestPostingDate { get; set; }
        public DateTime? LastPenalPostingDate { get; set; }

        public int NoOfInstallments { get; set; }

        public int? RecommendedByDirectorID { get; set; }
        [ForeignKey("RecommendedByDirectorID")]
        public Member? RecommendedByDirector { get; set; }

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

        public bool IsOpeningBalance { get; set; } = false;

        // Legacy Mapping Fields for Migration
        public int? LegacyAccountId { get; set; }

        [MaxLength(50)]
        public string? LegacyAccountNumber { get; set; }

        [StringLength(20)]
        public string Status { get; set; } = "Active"; // Active, Closed

        public virtual ICollection<LoanInstallmentSchedule> LoanInstallmentSchedules { get; set; } = new List<LoanInstallmentSchedule>();
        public virtual ICollection<LoanDisbursement> LoanDisbursements { get; set; } = new List<LoanDisbursement>();

        [NotMapped]
        public decimal? DisbursedAmount { get; set; }

        // Agent Doorstep Collection Provisioning
        public bool IsAgentCollectionAllowed { get; set; } = false;

        public int? AssignedAgentID { get; set; }

        [ForeignKey("AssignedAgentID")]
        public virtual PigmyAgent? AssignedAgent { get; set; }

        [Timestamp]
        public byte[]? RowVersion { get; set; }
    }
}
