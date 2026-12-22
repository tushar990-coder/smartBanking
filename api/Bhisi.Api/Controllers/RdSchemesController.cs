using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Bhisi.Api.Data;
using Bhisi.Api.Helpers;
using Bhisi.Api.Models;

namespace Bhisi.Api.Controllers
{
    [Route("api/[controller]")]
    [ApiController]
    [Authorize]
    public class RdSchemesController : ControllerBase
    {
        private readonly AppDbContext _context;

        public RdSchemesController(AppDbContext context)
        {
            _context = context;
        }

        // GET: api/RdSchemes
        [HttpGet]
        public async Task<ActionResult<IEnumerable<RdScheme>>> GetRdSchemes([FromQuery] int? branchId, [FromQuery] bool includeAll = false)
        {
            var query = _context.RdSchemes
                .AsNoTracking()
                .Include(s => s.Branch)
                .Include(s => s.RdLiabilityLedger)
                .Include(s => s.InterestExpenseLedger)
                .Include(s => s.InterestPayableLedger)
                .Include(s => s.PenaltyIncomeLedger)
                .AsQueryable();

            bool isAuthenticated = User?.Identity?.IsAuthenticated == true;
            bool isHo = !isAuthenticated || User.IsHeadOfficeAdmin();

            if (!isHo)
            {
                // Branch users are strictly locked to their own branch (even if includeAll=true or another branchId is sent)
                int lockedBranchId = User.ResolveRequiredBranchId(branchId);
                query = query.Where(s => s.BranchID == null || s.BranchID == lockedBranchId);
            }
            else if (!(includeAll && (!branchId.HasValue || branchId.Value <= 0)))
            {
                int? effectiveBranchId = (branchId.HasValue && branchId.Value > 0)
                    ? branchId.Value
                    : User.ResolveOptionalBranchId(null);
                if (effectiveBranchId.HasValue && effectiveBranchId.Value > 0)
                {
                    // Applicable schemes: Bank-wide Global (BranchID == null) OR Specific to this branch
                    query = query.Where(s => s.BranchID == null || s.BranchID == effectiveBranchId.Value);
                }
            }

            return await query
                .OrderByDescending(s => s.EffectiveDate)
                .ToListAsync();
        }

        // GET: api/RdSchemes/5
        [HttpGet("{id}")]
        public async Task<ActionResult<RdScheme>> GetRdScheme(int id)
        {
            var rdScheme = await _context.RdSchemes
                .AsNoTracking()
                .Include(s => s.Branch)
                .Include(s => s.RdLiabilityLedger)
                .Include(s => s.InterestExpenseLedger)
                .Include(s => s.InterestPayableLedger)
                .Include(s => s.PenaltyIncomeLedger)
                .FirstOrDefaultAsync(s => s.RdSchemeID == id);

            if (rdScheme == null)
            {
                return NotFound();
            }
            return rdScheme;
        }

        // GET: api/RdSchemes/NextCode
        [HttpGet("NextCode")]
        public async Task<ActionResult<object>> GetNextSchemeCode()
        {
            var schemes = await _context.RdSchemes
                .AsNoTracking()
                .Select(s => new { s.SchemeCodeNumeric, s.SchemeCode })
                .ToListAsync();
            int maxNum = 500;
            foreach (var s in schemes)
            {
                if (s.SchemeCodeNumeric > maxNum)
                {
                    maxNum = s.SchemeCodeNumeric;
                }
                else if (!string.IsNullOrWhiteSpace(s.SchemeCode))
                {
                    var digits = new string(s.SchemeCode.Where(char.IsDigit).ToArray());
                    if (int.TryParse(digits, out int num) && num > maxNum)
                    {
                        maxNum = num;
                    }
                }
            }
            int nextNum = maxNum < 501 ? 501 : maxNum + 1;
            return Ok(new { nextCode = $"{nextNum}", nextNumeric = nextNum });
        }

        private static string NormalizeInterestPostingMethod(string? method)
        {
            return string.Equals(method?.Trim(), "CapitalizeToPrincipal", StringComparison.OrdinalIgnoreCase)
                ? "CapitalizeToPrincipal"
                : "ProvisionToPayable";
        }

        // POST: api/RdSchemes
        [HttpPost]
        [Authorize(Roles = "Admin,Manager,SuperAdmin,HeadOffice")]
        public async Task<ActionResult<RdScheme>> PostRdScheme(RdScheme rdScheme)
        {
            if (rdScheme.InstitutionID <= 0) rdScheme.InstitutionID = 1;
            if (rdScheme.BranchID.HasValue && rdScheme.BranchID.Value <= 0) rdScheme.BranchID = null;
            if (rdScheme.BranchID.HasValue)
            {
                bool branchExists = await _context.Branches.AnyAsync(b => b.BranchID == rdScheme.BranchID.Value);
                if (!branchExists)
                {
                    return BadRequest(new { message = "निवडलेली शाखा अस्तित्वात नाही." });
                }
            }
            if (User?.Identity?.IsAuthenticated == true && !User.IsHeadOfficeAdmin())
            {
                int lockedBranchId = User.ResolveRequiredBranchId(null);
                if (rdScheme.BranchID.HasValue && rdScheme.BranchID.Value != lockedBranchId)
                {
                    return StatusCode(StatusCodes.Status403Forbidden, new { message = "तुम्हाला फक्त तुमच्या स्वतःच्या शाखेसाठीच आरडी योजना तयार करण्याची परवानगी आहे." });
                }
            }
            rdScheme.Branch = null;
            if (string.IsNullOrWhiteSpace(rdScheme.InterestMethod)) rdScheme.InterestMethod = "Quarterly";
            if (string.IsNullOrWhiteSpace(rdScheme.CompoundingFrequency)) rdScheme.CompoundingFrequency = "Quarterly";
            rdScheme.InterestPostingMethod = NormalizeInterestPostingMethod(rdScheme.InterestPostingMethod);

            if (rdScheme.InterestPostingMethod == "ProvisionToPayable" &&
                (!rdScheme.InterestPayableLedgerID.HasValue || rdScheme.InterestPayableLedgerID.Value <= 0))
            {
                return BadRequest(new { message = "व्याज पोस्टिंग पद्धत 'देणे व्याज तरतूद (Provision / Interest Payable)' निवडल्यास कृपया '२. आरडी देणे व्याज खाते (Interest Payable GL)' मॅप करा." });
            }

            if (rdScheme.InterestPostingMethod == "CapitalizeToPrincipal" &&
                (!rdScheme.RdLiabilityLedgerID.HasValue || rdScheme.RdLiabilityLedgerID.Value <= 0 ||
                 !rdScheme.InterestExpenseLedgerID.HasValue || rdScheme.InterestExpenseLedgerID.Value <= 0))
            {
                return BadRequest(new { message = "व्याज पोस्टिंग पद्धत 'मुद्दलात जमा (Capitalize)' निवडल्यास कृपया 'आरडी ठेव देयता खाते' व 'आरडी व्याज खर्च खाते' मॅप करा." });
            }
            if (rdScheme.GracePeriodDays <= 0) rdScheme.GracePeriodDays = 5;
            rdScheme.PenaltyAmount = Math.Max(0m, rdScheme.PenaltyAmount);
            rdScheme.PrematurePenaltyRate = Math.Max(0m, rdScheme.PrematurePenaltyRate);

            int numericCode = rdScheme.SchemeCodeNumeric;
            if (numericCode <= 0 && !string.IsNullOrWhiteSpace(rdScheme.SchemeCode))
            {
                var digits = new string(rdScheme.SchemeCode.Where(char.IsDigit).ToArray());
                int.TryParse(digits, out numericCode);
            }

            if (numericCode <= 0)
            {
                int maxNumeric = await _context.RdSchemes.MaxAsync(s => (int?)s.SchemeCodeNumeric) ?? 500;
                if (maxNumeric < 500) maxNumeric = 500;
                numericCode = maxNumeric + 1;
            }

            rdScheme.SchemeCodeNumeric = numericCode;
            rdScheme.SchemeCode = $"{numericCode}";

            rdScheme.CreatedDate = DateTime.Now;
            _context.RdSchemes.Add(rdScheme);
            await _context.SaveChangesAsync();
            return CreatedAtAction("GetRdScheme", new { id = rdScheme.RdSchemeID }, rdScheme);
        }

        // PUT: api/RdSchemes/5
        [HttpPut("{id}")]
        [Authorize(Roles = "Admin,Manager,SuperAdmin,HeadOffice")]
        public async Task<IActionResult> PutRdScheme(int id, RdScheme rdScheme)
        {
            if (id != rdScheme.RdSchemeID)
            {
                return BadRequest(new { message = "योजना आयडी मॅच होत नाही." });
            }

            var existing = await _context.RdSchemes.FindAsync(id);
            if (existing == null)
            {
                return NotFound(new { message = "योजना सापडली नाही." });
            }

            if (rdScheme.SchemeCodeNumeric > 0)
            {
                existing.SchemeCodeNumeric = rdScheme.SchemeCodeNumeric;
                existing.SchemeCode = $"{rdScheme.SchemeCodeNumeric}";
            }
            else if (!string.IsNullOrWhiteSpace(rdScheme.SchemeCode) && int.TryParse(new string(rdScheme.SchemeCode.Where(char.IsDigit).ToArray()), out int parsedNum) && parsedNum > 0)
            {
                existing.SchemeCodeNumeric = parsedNum;
                existing.SchemeCode = $"{parsedNum}";
            }

            int? normalizedBranchId = (rdScheme.BranchID.HasValue && rdScheme.BranchID.Value > 0) ? rdScheme.BranchID : null;
            if (normalizedBranchId.HasValue)
            {
                bool branchExists = await _context.Branches.AnyAsync(b => b.BranchID == normalizedBranchId.Value);
                if (!branchExists)
                {
                    return BadRequest(new { message = "निवडलेली शाखा अस्तित्वात नाही." });
                }
            }
            if (User?.Identity?.IsAuthenticated == true && !User.IsHeadOfficeAdmin())
            {
                int lockedBranchId = User.ResolveRequiredBranchId(null);
                if ((existing.BranchID.HasValue && existing.BranchID.Value != lockedBranchId) ||
                    (normalizedBranchId.HasValue && normalizedBranchId.Value != lockedBranchId))
                {
                    return StatusCode(StatusCodes.Status403Forbidden, new { message = "तुम्हाला फक्त तुमच्या स्वतःच्या शाखेची आरडी योजना बदलण्याची परवानगी आहे." });
                }
            }

            existing.BranchID = normalizedBranchId;
            existing.SchemeName = rdScheme.SchemeName;
            existing.DurationMonths = rdScheme.DurationMonths;
            existing.MinimumInstallment = rdScheme.MinimumInstallment;
            existing.MaximumInstallment = rdScheme.MaximumInstallment;
            existing.InterestRate = rdScheme.InterestRate;
            existing.InterestMethod = string.IsNullOrWhiteSpace(rdScheme.InterestMethod) ? existing.InterestMethod : rdScheme.InterestMethod;
            existing.PenaltyAmount = Math.Max(0m, rdScheme.PenaltyAmount);
            existing.PrematurePenaltyRate = Math.Max(0m, rdScheme.PrematurePenaltyRate);
            existing.EffectiveDate = rdScheme.EffectiveDate;
            existing.IsActive = rdScheme.IsActive;
            if (!string.IsNullOrWhiteSpace(rdScheme.CompoundingFrequency)) existing.CompoundingFrequency = rdScheme.CompoundingFrequency;
            if (rdScheme.GracePeriodDays > 0) existing.GracePeriodDays = rdScheme.GracePeriodDays;

            string normalizedPostingMethod = NormalizeInterestPostingMethod(rdScheme.InterestPostingMethod);
            if (normalizedPostingMethod == "ProvisionToPayable" &&
                (!rdScheme.InterestPayableLedgerID.HasValue || rdScheme.InterestPayableLedgerID.Value <= 0))
            {
                return BadRequest(new { message = "व्याज पोस्टिंग पद्धत 'देणे व्याज तरतूद (Provision / Interest Payable)' निवडल्यास कृपया '२. आरडी देणे व्याज खाते (Interest Payable GL)' मॅप करा." });
            }
            if (normalizedPostingMethod == "CapitalizeToPrincipal" &&
                (!rdScheme.RdLiabilityLedgerID.HasValue || rdScheme.RdLiabilityLedgerID.Value <= 0 ||
                 !rdScheme.InterestExpenseLedgerID.HasValue || rdScheme.InterestExpenseLedgerID.Value <= 0))
            {
                return BadRequest(new { message = "व्याज पोस्टिंग पद्धत 'मुद्दलात जमा (Capitalize)' निवडल्यास कृपया 'आरडी ठेव देयता खाते' व 'आरडी व्याज खर्च खाते' मॅप करा." });
            }
            existing.InterestPostingMethod = normalizedPostingMethod;
            
            existing.AllowOverdueInterest = rdScheme.AllowOverdueInterest;
            existing.OverdueInterestRate = rdScheme.OverdueInterestRate;
            existing.RdLiabilityLedgerID = rdScheme.RdLiabilityLedgerID;
            existing.InterestExpenseLedgerID = rdScheme.InterestExpenseLedgerID;
            existing.InterestPayableLedgerID = rdScheme.InterestPayableLedgerID;
            existing.PenaltyIncomeLedgerID = rdScheme.PenaltyIncomeLedgerID;
            existing.ModifiedDate = DateTime.Now;

            await _context.SaveChangesAsync();
            return NoContent();
        }

        // DELETE: api/RdSchemes/5
        [HttpDelete("{id}")]
        [Authorize(Roles = "Admin,Manager,SuperAdmin,HeadOffice")]
        public async Task<IActionResult> DeleteRdScheme(int id)
        {
            var rdScheme = await _context.RdSchemes.FindAsync(id);
            if (rdScheme == null)
            {
                return NotFound(new { message = "योजना सापडली नाही." });
            }

            var hasAccounts = await _context.RdAccounts.AnyAsync(a => a.RdSchemeID == id);
            if (hasAccounts)
            {
                return BadRequest("या योजनेच्या अंतर्गत RD खाती नोंदवलेली असल्यामुळे ही योजना डिलीट करता येत नाही.");
            }

            try
            {
                _context.RdSchemes.Remove(rdScheme);
                await _context.SaveChangesAsync();
                return Ok(new { message = "योजना यशस्वीरित्या हटवण्यात आली." });
            }
            catch (Exception ex)
            {
                return StatusCode(500, "योजना हटवताना त्रुटी आली: " + ex.Message);
            }
        }

        private bool RdSchemeExists(int id)
        {
            return _context.RdSchemes.Any(e => e.RdSchemeID == id);
        }
    }
}
