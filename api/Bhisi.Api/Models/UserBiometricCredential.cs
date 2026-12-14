using System;
using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace Bhisi.Api.Models
{
    public class UserBiometricCredential
    {
        [Key]
        [DatabaseGenerated(DatabaseGeneratedOption.Identity)]
        public int CredentialID { get; set; }

        [Required]
        public int UserID { get; set; }

        [Required]
        [StringLength(512)]
        public string CredentialIdBase64 { get; set; } = string.Empty;

        [Required]
        [StringLength(2048)]
        public string PublicKeyBase64 { get; set; } = string.Empty;

        /// <summary>
        /// COSE algorithm identifier: -7 (ES256 / ECDSA P-256) or -257 (RS256 / RSA).
        /// </summary>
        public int PublicKeyAlgorithm { get; set; } = -7;

        public uint SignCount { get; set; } = 0;

        [StringLength(120)]
        public string DeviceName { get; set; } = string.Empty;

        [StringLength(150)]
        public string RpId { get; set; } = string.Empty;

        public DateTime CreatedOn { get; set; } = DateTime.Now;

        public DateTime? LastUsedOn { get; set; }

        public bool IsActive { get; set; } = true;

        [ForeignKey("UserID")]
        public virtual User? User { get; set; }
    }
}
