using System;
using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace Bhisi.Api.Models
{
    [Table("CustomReportTemplates")]
    public class CustomReportTemplate
    {
        [Key]
        public int TemplateID { get; set; }

        [Required]
        [MaxLength(200)]
        public string ReportNameMr { get; set; } = string.Empty;

        [MaxLength(250)]
        public string? ReportSubtitle { get; set; }

        [Required]
        [MaxLength(50)]
        public string ModuleKey { get; set; } = string.Empty;

        [Required]
        public string DefinitionJson { get; set; } = "{}";

        [Required]
        [MaxLength(20)]
        public string Visibility { get; set; } = "Shared"; // Shared | Private

        public int? BranchID { get; set; } // null = Global / HO Template

        public int CreatedByUserID { get; set; }

        [MaxLength(100)]
        public string? CreatedByName { get; set; }

        public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

        public DateTime? UpdatedAt { get; set; }

        public bool IsSystemStarter { get; set; } = false;

        public bool IsActive { get; set; } = true;
    }
}
