using System;
using System.ComponentModel.DataAnnotations;

namespace Bhisi.Api.Models
{
    public class FinancialYear
    {
        [Key]
        public int FinancialYearID { get; set; }
        
        [Required]
        [StringLength(50)]
        public required string YearCode { get; set; } // e.g., "2024-2025"
        
        [Required]
        public DateTime StartDate { get; set; }
        
        [Required]
        public DateTime EndDate { get; set; }
        
        [Required]
        public bool IsActive { get; set; } = false;
        
        [Required]
        public bool IsClosed { get; set; } = false;

        /// <summary>
        /// When true, freezes all 31/03 BranchLedgerOpeningBalances for this FY against both manual edits and module auto-syncs.
        /// </summary>
        [Required]
        public bool IsOpeningBalanceLocked { get; set; } = false;

        public DateTime? OpeningBalanceLockedOn { get; set; }

        public int? OpeningBalanceLockedBy { get; set; }
    }
}
