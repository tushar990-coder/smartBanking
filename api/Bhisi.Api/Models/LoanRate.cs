using System;
using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace Bhisi.Api.Models
{
    public class LoanRate
    {
        [Key]
        public int LoanRateID { get; set; }

        public int? BranchID { get; set; } = null; // NULL = सर्व शाखा (Global), Value = फक्त तीच शाखा
        [ForeignKey("BranchID")]
        public Branch? Branch { get; set; }

        [Required]
        [StringLength(100)]
        public string LoanType { get; set; } = string.Empty; // कर्ज प्रकार

        [StringLength(50)]
        public string LoanCode { get; set; } = string.Empty; // कोड

        public int? LoanLedgerID { get; set; } // कर्ज खाते (मुद्दल लेजर)
        public int? InterestLedgerID { get; set; } // व्याज खाते (उत्पन्न लेजर)

        public int? OverdueInterestLedgerID { get; set; } // थकीत व्याज खाते
        public int? ReceivableInterestLedgerID { get; set; } // येणे व्याज खाते
        public int? SurchargeLedgerID { get; set; } // सरचार्ज खाते
        public int? RecoveryFeeLedgerID { get; set; } // वसुली फी खाते
        public int? ProcessingFeeLedgerID { get; set; } // प्रोसेसिंग फी खाते

        [Column(TypeName = "decimal(18, 2)")]
        public decimal InterestRate { get; set; } // व्याजदर

        [Column(TypeName = "decimal(18, 2)")]
        public decimal OverdueInterestRate { get; set; } // थकीत / दंड व्याजदर

        public int PenalInterestGraceDays { get; set; } = 0; // दंड व्याज सवलत दिवस (Grace Days)

        [StringLength(40)]
        public string PenalInterestBasis { get; set; } = "OverduePrincipal"; // OverduePrincipal, TotalPrincipal, OverdueEmi

        public bool AllowManualPenalInRecovery { get; set; } = true; // वसुली वेळी मॅन्युअल / जादा दंड व्याज परवानगी

        [StringLength(100)]
        public string? InterestPostingType { get; set; } = string.Empty; // व्याज पोस्टींग प्रकार

        [StringLength(100)]
        public string? InterestPostingFrequency { get; set; } = "मासिक"; // व्याज पोस्टींग वारंवारता (Monthly, Quarterly, Half-Yearly, Yearly, Along with Installment, Daily)

        [StringLength(100)]
        public string? InterestCalculationMethod { get; set; } = "Reducing (घटती पद्धत)"; // व्याज आकारणी पद्धत (Reducing, Daily Reducing, Flat)

        [StringLength(100)]
        public string? ShortName { get; set; } = string.Empty; // संक्षिप्त

        public int? DurationMonths { get; set; } = 12; // मुदत (महिने)

        [StringLength(100)]
        public string? InstallmentType { get; set; } = string.Empty; // हप्ता प्रकार

        public int? InstallmentCount { get; set; } = 12; // हप्ता संख्या

        [StringLength(100)]
        public string? LoanInstallmentType { get; set; } = string.Empty; // कर्ज हप्ता प्रकार

        [StringLength(100)]
        public string? SecurityType { get; set; } = string.Empty; // तारणी (Security Type)

        [StringLength(50)]
        public string CollateralCategory { get; set; } = "None"; // None, FixedDeposit, PigmyDeposit, RecurringDeposit, SavingDeposit, Gold, Salary, Property, Other

        [Column(TypeName = "decimal(5, 2)")]
        public decimal MaxLtvPercentage { get; set; } = 85.00m; // कमाल LTV %

        public bool IsLienRequired { get; set; } = false; // ठेव असल्यास बोजा अनिवार्य आहे का

        public bool IsCollateralMandatoryForOpeningBalance { get; set; } = false; // आरंभिक शिल्लक नोंदणीत तारण अनिवार्य आहे का (Default: false - ऐच्छिक)

        public bool IsRevolvingLimit { get; set; } = false; // रिव्हॉल्व्हिंग मर्यादा / पुन्हा उचल परवानगी (Sanctioned - CurrentPrincipalBalance)

        // Gold Loan (सोने तारण) Specific Percentage Charges Configuration
        public bool IsLockerRentApplicable { get; set; } = false; // लॉकर भाडे लागू आहे का?
        [Column(TypeName = "decimal(9, 4)")]
        public decimal LockerRentRate { get; set; } = 0m; // लॉकर भाडे दर (%)
        [StringLength(30)]
        public string LockerRentBasis { get; set; } = "AnnualDays"; // AnnualDays (% p.a. * days / 365) | FlatPrincipal (Flat %)
        public int? LockerRentLedgerID { get; set; } // लॉकर भाडे उत्पन्न खाते

        public bool IsPenalInterestApplicable { get; set; } = true; // दंड व्याज लागू आहे का?

        public bool IsNoticeFeeApplicable { get; set; } = false; // नोटीस फी लागू आहे का?
        [Column(TypeName = "decimal(9, 4)")]
        public decimal NoticeFeeRate { get; set; } = 0m; // नोटीस फी दर (%)
        [StringLength(30)]
        public string NoticeFeeBasis { get; set; } = "FlatPrincipal"; // FlatPrincipal | AnnualDays
        public int? NoticeFeeLedgerID { get; set; } // नोटीस फी उत्पन्न खाते (फॉलबॅक: RecoveryFeeLedgerID)

        public bool IsOtherIncomeApplicable { get; set; } = false; // इतर उत्पन्न लागू आहे का?
        [Column(TypeName = "decimal(9, 4)")]
        public decimal OtherIncomeRate { get; set; } = 0m; // इतर उत्पन्न दर (%)
        [StringLength(30)]
        public string OtherIncomeBasis { get; set; } = "AnnualDays"; // AnnualDays | FlatPrincipal
        public int? OtherIncomeLedgerID { get; set; } // इतर उत्पन्न खाते

        // 4 Uniform Ledger-Driven Gold Loan Percentage Charge Slots (सोने तारण इतर आकारणी १ ते ४)
        public bool IsGoldCharge1Applicable { get; set; } = false;
        public int? GoldCharge1LedgerID { get; set; }
        [Column(TypeName = "decimal(9, 4)")]
        public decimal GoldCharge1Rate { get; set; } = 0m;
        [StringLength(30)]
        public string GoldCharge1Basis { get; set; } = "AnnualDays"; // AnnualDays | FlatPrincipal | OverdueAnnualDays | OverdueFlatPrincipal

        public bool IsGoldCharge2Applicable { get; set; } = false;
        public int? GoldCharge2LedgerID { get; set; }
        [Column(TypeName = "decimal(9, 4)")]
        public decimal GoldCharge2Rate { get; set; } = 0m;
        [StringLength(30)]
        public string GoldCharge2Basis { get; set; } = "AnnualDays";

        public bool IsGoldCharge3Applicable { get; set; } = false;
        public int? GoldCharge3LedgerID { get; set; }
        [Column(TypeName = "decimal(9, 4)")]
        public decimal GoldCharge3Rate { get; set; } = 0m;
        [StringLength(30)]
        public string GoldCharge3Basis { get; set; } = "AnnualDays";

        public bool IsGoldCharge4Applicable { get; set; } = false;
        public int? GoldCharge4LedgerID { get; set; }
        [Column(TypeName = "decimal(9, 4)")]
        public decimal GoldCharge4Rate { get; set; } = 0m;
        [StringLength(30)]
        public string GoldCharge4Basis { get; set; } = "AnnualDays";

        public bool IsCcOrOd { get; set; } = false;

        public bool IsActive { get; set; } = true;

        // Board Resolution & Rate Revision Audit Metadata (Used during update)
        [NotMapped]
        public string? ResolutionNo { get; set; } // ठराव क्र. (उदा. ठराव क्र. १२)

        [NotMapped]
        public DateTime? ResolutionDate { get; set; } // ठराव दिनांक

        [NotMapped]
        public DateTime? EffectiveDate { get; set; } // लागू / अंमलबजावणी दिनांक

        [NotMapped]
        public string? RevisionReason { get; set; } // दर बदल करण्याचे कारण
    }
}
