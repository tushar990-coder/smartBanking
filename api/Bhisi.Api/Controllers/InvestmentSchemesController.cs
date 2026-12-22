using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Bhisi.Api.Data;
using Bhisi.Api.Helpers;
using Bhisi.Api.Models;

namespace Bhisi.Api.Controllers
{
    [Route("api/[controller]")]
    [ApiController]
    public class InvestmentSchemesController : ControllerBase
    {
        private readonly AppDbContext _context;

        public InvestmentSchemesController(AppDbContext context)
        {
            _context = context;
        }

        private async Task EnsureInvestmentSchemeBranchNullableAsync()
        {
            if (!_context.Database.IsRelational()) return;
            try
            {
                await _context.Database.ExecuteSqlRawAsync(@"
                    IF OBJECT_ID('InvestmentSchemes', 'U') IS NOT NULL AND COLUMNPROPERTY(OBJECT_ID('InvestmentSchemes'), 'BranchID', 'AllowsNull') = 0
                    BEGIN
                        DECLARE @dfInv nvarchar(200);
                        SELECT @dfInv = dc.name FROM sys.default_constraints dc
                            INNER JOIN sys.columns c ON dc.parent_object_id = c.object_id AND dc.parent_column_id = c.column_id
                            WHERE dc.parent_object_id = OBJECT_ID('InvestmentSchemes') AND c.name = 'BranchID';
                        IF @dfInv IS NOT NULL EXEC('ALTER TABLE [dbo].[InvestmentSchemes] DROP CONSTRAINT [' + @dfInv + ']');
                        ALTER TABLE [dbo].[InvestmentSchemes] ALTER COLUMN [BranchID] int NULL;
                        UPDATE [dbo].[InvestmentSchemes] SET [BranchID] = NULL;
                    END");
            }
            catch { }
        }

        // GET: api/InvestmentSchemes
        [HttpGet]
        public async Task<ActionResult<IEnumerable<object>>> GetInvestmentSchemes([FromQuery] int? branchId = null, [FromQuery] int? institutionId = null, [FromQuery] bool includeAll = false)
        {
            await InvestmentOpeningQueryHelper.EnsureFundPurposeColumnsAsync(_context);
            await EnsureInvestmentSchemeBranchNullableAsync();

            var query = _context.InvestmentSchemes
                .Include(s => s.InvestmentInstitution)
                .Include(s => s.Branch)
                .Include(s => s.InvestmentAssetLedger)
                .Include(s => s.InterestIncomeLedger)
                .Include(s => s.InterestReceivableLedger)
                .Include(s => s.TdsLedger)
                .AsQueryable();

            bool isAuthenticated = User?.Identity?.IsAuthenticated == true;
            bool isHo = !isAuthenticated || User.IsHeadOfficeAdmin();
            if (!isHo)
            {
                int lockedBranchId = User.ResolveRequiredBranchId(branchId);
                query = query.Where(s => s.BranchID == null || s.BranchID == lockedBranchId);
            }
            else if (!(includeAll && (!branchId.HasValue || branchId.Value <= 0)))
            {
                int? effectiveBranchId = (branchId.HasValue && branchId.Value > 0)
                    ? branchId.Value
                    : (isAuthenticated ? User.GetOperatingBranchId() : (int?)null);
                if (effectiveBranchId.HasValue && effectiveBranchId.Value > 0)
                {
                    query = query.Where(s => s.BranchID == null || s.BranchID == effectiveBranchId.Value);
                }
            }

            if (institutionId.HasValue && institutionId.Value > 0)
            {
                query = query.Where(s => s.InvestmentInstitutionID == institutionId.Value);
            }

            var schemes = await query
                .OrderBy(s => s.SchemeName)
                .Select(s => new {
                    s.SchemeID,
                    s.BranchID,
                    BranchName = s.Branch != null ? s.Branch.BranchName : null,
                    s.InvestmentInstitutionID,
                    InstitutionName = s.InvestmentInstitution != null ? s.InvestmentInstitution.InstitutionName : "",
                    s.SchemeCode,
                    s.SchemeName,
                    s.InvestmentType,
                    FundPurpose = !string.IsNullOrWhiteSpace(s.FundPurpose) ? s.FundPurpose : "GENERAL",
                    s.InterestRate,
                    s.DurationMonths,
                    DurationType = !string.IsNullOrWhiteSpace(s.DurationType) ? s.DurationType : "Months",
                    s.DurationDays,
                    s.InterestCalculationMethod,
                    s.PrematureWithdrawalRate,
                    s.IsActive,
                    s.InvestmentAssetLedgerID,
                    s.InterestIncomeLedgerID,
                    s.InterestReceivableLedgerID,
                    s.TdsLedgerID,
                    InvestmentAssetLedger = s.InvestmentAssetLedger != null ? new { s.InvestmentAssetLedger.LedgerID, s.InvestmentAssetLedger.LedgerName } : null,
                    InterestIncomeLedger = s.InterestIncomeLedger != null ? new { s.InterestIncomeLedger.LedgerID, s.InterestIncomeLedger.LedgerName } : null,
                    InterestReceivableLedger = s.InterestReceivableLedger != null ? new { s.InterestReceivableLedger.LedgerID, s.InterestReceivableLedger.LedgerName } : null,
                    TdsLedger = s.TdsLedger != null ? new { s.TdsLedger.LedgerID, s.TdsLedger.LedgerName } : null
                })
                .ToListAsync();

            return Ok(schemes);
        }

        // GET: api/InvestmentSchemes/5
        [HttpGet("{id}")]
        public async Task<ActionResult<InvestmentScheme>> GetInvestmentScheme(int id)
        {
            await InvestmentOpeningQueryHelper.EnsureFundPurposeColumnsAsync(_context);
            var scheme = await _context.InvestmentSchemes
                .Include(s => s.InvestmentInstitution)
                .Include(s => s.Branch)
                .Include(s => s.InvestmentAssetLedger)
                .Include(s => s.InterestIncomeLedger)
                .Include(s => s.InterestReceivableLedger)
                .Include(s => s.TdsLedger)
                .FirstOrDefaultAsync(s => s.SchemeID == id);

            if (scheme == null)
            {
                return NotFound();
            }
            return scheme;
        }

        // GET: api/InvestmentSchemes/NextCode
        [HttpGet("NextCode")]
        public async Task<ActionResult<object>> GetNextSchemeCode([FromQuery] string? investmentType)
        {
            var schemes = await _context.InvestmentSchemes.AsNoTracking().ToListAsync();
            var existingNumbers = new HashSet<int>();
            foreach (var s in schemes)
            {
                if (!string.IsNullOrWhiteSpace(s.SchemeCode))
                {
                    var digits = new string(s.SchemeCode.Where(char.IsDigit).ToArray());
                    if (int.TryParse(digits, out int num) && num > 0)
                    {
                        existingNumbers.Add(num);
                    }
                }
            }

            int nextNum = 1;
            while (existingNumbers.Contains(nextNum))
            {
                nextNum++;
            }

            string nextCode = $"INV{nextNum:D3}";
            return Ok(new { nextCode });
        }

        // POST: api/InvestmentSchemes
        [HttpPost]
        public async Task<ActionResult> PostInvestmentScheme([FromBody] InvestmentScheme scheme)
        {
            await EnsureInvestmentSchemeBranchNullableAsync();
            scheme.BranchID = (scheme.BranchID.HasValue && scheme.BranchID.Value > 0) ? scheme.BranchID.Value : null;
            scheme.Branch = null;

            if (User?.Identity?.IsAuthenticated == true && !User.IsHeadOfficeAdmin())
            {
                int callerBranchId = User.GetOperatingBranchId();
                if (!scheme.BranchID.HasValue || scheme.BranchID.Value != callerBranchId)
                {
                    return Forbid();
                }
            }
            if (scheme.BranchID.HasValue && !await _context.Branches.AnyAsync(b => b.BranchID == scheme.BranchID.Value))
            {
                return BadRequest("निवडलेली शाखा अस्तित्वात नाही.");
            }

            if (scheme.InvestmentInstitutionID <= 0)
            {
                return BadRequest("कृपया बँक / वित्तीय संस्था निवडा.");
            }
            if (string.IsNullOrWhiteSpace(scheme.SchemeName))
            {
                return BadRequest("योजना नाव आवश्यक आहे.");
            }

            if (string.IsNullOrWhiteSpace(scheme.SchemeCode))
            {
                var schemes = await _context.InvestmentSchemes.AsNoTracking().ToListAsync();
                var existingNumbers = new HashSet<int>();
                foreach (var s in schemes)
                {
                    if (!string.IsNullOrWhiteSpace(s.SchemeCode))
                    {
                        var digits = new string(s.SchemeCode.Where(char.IsDigit).ToArray());
                        if (int.TryParse(digits, out int num) && num > 0)
                        {
                            existingNumbers.Add(num);
                        }
                    }
                }

                int nextNum = 1;
                while (existingNumbers.Contains(nextNum))
                {
                    nextNum++;
                }

                scheme.SchemeCode = $"INV{nextNum:D3}";
            }
            else
            {
                scheme.SchemeCode = scheme.SchemeCode.Trim();
            }

            if (string.IsNullOrWhiteSpace(scheme.DurationType))
            {
                scheme.DurationType = "Months";
            }
            scheme.FundPurpose = InvestmentOpeningQueryHelper.NormalizeFundPurposeCode(scheme.FundPurpose);
            await InvestmentOpeningQueryHelper.EnsureFundPurposeColumnsAsync(_context);
            scheme.CreatedDate = DateTime.Now;
            _context.InvestmentSchemes.Add(scheme);
            await _context.SaveChangesAsync();
            return Ok(scheme);
        }

        // PUT: api/InvestmentSchemes/5
        [HttpPut("{id}")]
        public async Task<IActionResult> PutInvestmentScheme(int id, [FromBody] InvestmentScheme scheme)
        {
            await InvestmentOpeningQueryHelper.EnsureFundPurposeColumnsAsync(_context);
            var existingScheme = await _context.InvestmentSchemes.FindAsync(id);
            if (existingScheme == null)
            {
                return NotFound("योजना सापडली नाही.");
            }

            if (scheme.InvestmentInstitutionID <= 0)
            {
                return BadRequest("कृपया बँक / वित्तीय संस्था निवडा.");
            }
            if (string.IsNullOrWhiteSpace(scheme.SchemeCode) || string.IsNullOrWhiteSpace(scheme.SchemeName))
            {
                return BadRequest("योजना कोड आणि नाव आवश्यक आहे.");
            }

            await EnsureInvestmentSchemeBranchNullableAsync();
            int? normalizedBranchId = (scheme.BranchID.HasValue && scheme.BranchID.Value > 0) ? scheme.BranchID.Value : null;
            if (User?.Identity?.IsAuthenticated == true && !User.IsHeadOfficeAdmin())
            {
                int callerBranchId = User.GetOperatingBranchId();
                if (existingScheme.BranchID != callerBranchId || normalizedBranchId != callerBranchId)
                {
                    return Forbid();
                }
            }
            if (normalizedBranchId.HasValue && !await _context.Branches.AnyAsync(b => b.BranchID == normalizedBranchId.Value))
            {
                return BadRequest("निवडलेली शाखा अस्तित्वात नाही.");
            }

            existingScheme.BranchID = normalizedBranchId;
            existingScheme.InvestmentInstitutionID = scheme.InvestmentInstitutionID;
            existingScheme.SchemeCode = scheme.SchemeCode;
            existingScheme.SchemeName = scheme.SchemeName;
            existingScheme.InvestmentType = !string.IsNullOrWhiteSpace(scheme.InvestmentType) ? scheme.InvestmentType : existingScheme.InvestmentType;
            existingScheme.FundPurpose = InvestmentOpeningQueryHelper.NormalizeFundPurposeCode(scheme.FundPurpose);
            existingScheme.InterestRate = scheme.InterestRate;
            existingScheme.DurationMonths = scheme.DurationMonths;
            existingScheme.DurationType = !string.IsNullOrWhiteSpace(scheme.DurationType) ? scheme.DurationType : "Months";
            existingScheme.DurationDays = scheme.DurationDays;
            existingScheme.InterestCalculationMethod = !string.IsNullOrWhiteSpace(scheme.InterestCalculationMethod) ? scheme.InterestCalculationMethod : existingScheme.InterestCalculationMethod;
            existingScheme.PrematureWithdrawalRate = scheme.PrematureWithdrawalRate;
            existingScheme.IsActive = scheme.IsActive;
            existingScheme.InvestmentAssetLedgerID = scheme.InvestmentAssetLedgerID;
            existingScheme.InterestIncomeLedgerID = scheme.InterestIncomeLedgerID;
            existingScheme.InterestReceivableLedgerID = scheme.InterestReceivableLedgerID;
            existingScheme.TdsLedgerID = scheme.TdsLedgerID;
            existingScheme.ModifiedDate = DateTime.Now;

            await _context.SaveChangesAsync();
            return Ok(existingScheme);
        }

        // DELETE: api/InvestmentSchemes/5
        [HttpDelete("{id}")]
        public async Task<IActionResult> DeleteInvestmentScheme(int id)
        {
            var scheme = await _context.InvestmentSchemes.FindAsync(id);
            if (scheme == null)
            {
                return NotFound();
            }

            var hasAccounts = await _context.InvestmentAccounts.AnyAsync(a => a.SchemeID == id);
            if (hasAccounts)
            {
                return BadRequest("या योजनेवर गुंतवणूक खाती आहेत. प्रथम ती काढा.");
            }

            _context.InvestmentSchemes.Remove(scheme);
            await _context.SaveChangesAsync();

            return NoContent();
        }
    }
}
