using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Bhisi.Api.Data;
using Bhisi.Api.Helpers;
using Bhisi.Api.Models;

namespace Bhisi.Api.Controllers
{
    [Route("api/[controller]")]
    [ApiController]
    [Authorize]
    public class ShareSchemesController : ControllerBase
    {
        private readonly AppDbContext _context;
        private readonly IMemoryCache? _cache;

        public ShareSchemesController(AppDbContext context, IMemoryCache? cache = null)
        {
            _context = context;
            _cache = cache;
        }

        private async Task EnsureShareSchemeBranchNullableAsync()
        {
            if (!_context.Database.IsRelational()) return;
            try
            {
                await _context.Database.ExecuteSqlRawAsync(@"
                    IF OBJECT_ID('ShareSchemes', 'U') IS NOT NULL AND COLUMNPROPERTY(OBJECT_ID('ShareSchemes'), 'BranchID', 'AllowsNull') = 0
                    BEGIN
                        DECLARE @dfShr nvarchar(200);
                        SELECT @dfShr = dc.name FROM sys.default_constraints dc
                            INNER JOIN sys.columns c ON dc.parent_object_id = c.object_id AND dc.parent_column_id = c.column_id
                            WHERE dc.parent_object_id = OBJECT_ID('ShareSchemes') AND c.name = 'BranchID';
                        IF @dfShr IS NOT NULL EXEC('ALTER TABLE [dbo].[ShareSchemes] DROP CONSTRAINT [' + @dfShr + ']');
                        ALTER TABLE [dbo].[ShareSchemes] ALTER COLUMN [BranchID] int NULL;
                        UPDATE [dbo].[ShareSchemes] SET [BranchID] = NULL;
                    END");
            }
            catch { }
        }

        // GET: api/ShareSchemes
        [HttpGet]
        public async Task<ActionResult<IEnumerable<ShareScheme>>> GetShareSchemes([FromQuery] int? branchId = null, [FromQuery] bool includeAll = false)
        {
            await EnsureShareSchemeBranchNullableAsync();

            var query = _context.ShareSchemes
                .Include(s => s.Branch)
                .Include(s => s.ShareCapitalLedger)
                .Include(s => s.EntranceFeeLedger)
                .Include(s => s.ShareTransferFeeLedger)
                .Include(s => s.BuildingFundLedger)
                .Include(s => s.DividendPayableLedger)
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

            var schemes = await query
                .OrderByDescending(s => s.EffectiveDate)
                .ThenBy(s => s.ShareSchemeId)
                .ToListAsync();

            bool hasChanges = false;
            foreach (var s in schemes)
            {
                if (!s.ShareCapitalLedgerID.HasValue || s.ShareCapitalLedgerID.Value <= 0 || s.ShareCapitalLedger == null)
                {
                    var capitalLedger = await Helpers.ShareLedgerHelper.GetShareCapitalLedgerAsync(_context, s.ShareSchemeId);
                    if (capitalLedger != null)
                    {
                        s.ShareCapitalLedgerID = capitalLedger.LedgerID;
                        s.ShareCapitalLedger = capitalLedger;
                        hasChanges = true;
                    }
                }
            }
            if (hasChanges)
            {
                try { await _context.SaveChangesAsync(); } catch { }
            }

            return schemes;
        }

        // GET: api/ShareSchemes/5
        [HttpGet("{id}")]
        public async Task<ActionResult<ShareScheme>> GetShareScheme(int id)
        {
            var scheme = await _context.ShareSchemes
                .Include(s => s.ShareCapitalLedger)
                .Include(s => s.EntranceFeeLedger)
                .Include(s => s.ShareTransferFeeLedger)
                .Include(s => s.BuildingFundLedger)
                .Include(s => s.DividendPayableLedger)
                .FirstOrDefaultAsync(s => s.ShareSchemeId == id);

            if (scheme == null)
            {
                return NotFound();
            }

            return scheme;
        }

        // GET: api/ShareSchemes/NextCode or NextSchemeCode
        [HttpGet("NextCode")]
        [HttpGet("NextSchemeCode")]
        public async Task<ActionResult<object>> GetNextSchemeCode([FromQuery] string? memberType)
        {
            var schemes = await _context.ShareSchemes.AsNoTracking().ToListAsync();
            string prefix = "SHR";
            if (!string.IsNullOrWhiteSpace(memberType))
            {
                if (memberType.Equals("Nominal", StringComparison.OrdinalIgnoreCase)) prefix = "SHR-NOM";
                else if (memberType.Equals("Associate", StringComparison.OrdinalIgnoreCase)) prefix = "SHR-ASC";
                else if (memberType.Equals("Institutional", StringComparison.OrdinalIgnoreCase)) prefix = "SHR-INS";
                else prefix = "SHR-REG";
            }

            var existingNumbers = new HashSet<int>();
            foreach (var s in schemes)
            {
                if (!string.IsNullOrWhiteSpace(s.SchemeCode) && s.SchemeCode.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                {
                    var suffix = s.SchemeCode.Substring(prefix.Length).TrimStart('-', '_');
                    if (int.TryParse(suffix, out int parsedNum))
                    {
                        existingNumbers.Add(parsedNum);
                    }
                }
            }

            int nextNum = 1;
            while (existingNumbers.Contains(nextNum))
            {
                nextNum++;
            }

            string nextCode = $"{prefix}-{nextNum:D2}";
            return Ok(new { nextCode, schemeCode = nextCode });
        }

        // POST: api/ShareSchemes
        [HttpPost]
        [Authorize(Roles = "Admin,Manager,SuperAdmin,HeadOffice")]
        public async Task<ActionResult<ShareScheme>> PostShareScheme(ShareScheme scheme)
        {
            try
            {
                if (string.IsNullOrWhiteSpace(scheme.SchemeCode))
                {
                    string prefix = "SHR";
                    if (!string.IsNullOrWhiteSpace(scheme.MemberType))
                    {
                        if (scheme.MemberType.Equals("Nominal", StringComparison.OrdinalIgnoreCase)) prefix = "SHR-NOM";
                        else if (scheme.MemberType.Equals("Associate", StringComparison.OrdinalIgnoreCase)) prefix = "SHR-ASC";
                        else if (scheme.MemberType.Equals("Institutional", StringComparison.OrdinalIgnoreCase)) prefix = "SHR-INS";
                        else prefix = "SHR-REG";
                    }

                    var schemes = await _context.ShareSchemes.AsNoTracking().ToListAsync();
                    var existingNumbers = new HashSet<int>();
                    foreach (var s in schemes)
                    {
                        if (!string.IsNullOrWhiteSpace(s.SchemeCode) && s.SchemeCode.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                        {
                            var suffix = s.SchemeCode.Substring(prefix.Length).TrimStart('-', '_');
                            if (int.TryParse(suffix, out int parsedNum))
                            {
                                existingNumbers.Add(parsedNum);
                            }
                        }
                    }

                    int nextNum = 1;
                    while (existingNumbers.Contains(nextNum))
                    {
                        nextNum++;
                    }

                    scheme.SchemeCode = $"{prefix}-{nextNum:D2}";
                }

                await EnsureShareSchemeBranchNullableAsync();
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
                    return BadRequest(new { message = "निवडलेली शाखा अस्तित्वात नाही." });
                }

                _context.ShareSchemes.Add(scheme);
                await _context.SaveChangesAsync();
                LoanCollectionsController.InvalidateFeeLedgerCache(_cache);

                // Core Banking Real-time Sync: Sync selected scheme ledgers to Voucher Mappings table
                await Helpers.ShareLedgerHelper.SyncSchemeToVoucherMappingsAsync(_context, scheme);

                return CreatedAtAction(nameof(GetShareScheme), new { id = scheme.ShareSchemeId }, scheme);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = $"भागभांडवल योजना सेव्ह करताना त्रुटी: {ex.Message} {(ex.InnerException != null ? ex.InnerException.Message : "")}" });
            }
        }

        // PUT: api/ShareSchemes/5
        [HttpPut("{id}")]
        [Authorize(Roles = "Admin,Manager,SuperAdmin,HeadOffice")]
        public async Task<IActionResult> PutShareScheme(int id, ShareScheme scheme)
        {
            if (id != scheme.ShareSchemeId)
            {
                return BadRequest(new { message = "योजना आयडी जुळत नाही (Scheme ID mismatch)." });
            }

            var existing = await _context.ShareSchemes.FindAsync(id);
            if (existing == null)
            {
                return NotFound(new { message = "दिलेली भागभांडवल योजना सापडली नाही (Scheme not found)." });
            }

            await EnsureShareSchemeBranchNullableAsync();
            int? normalizedBranchId = (scheme.BranchID.HasValue && scheme.BranchID.Value > 0) ? scheme.BranchID.Value : null;
            if (User?.Identity?.IsAuthenticated == true && !User.IsHeadOfficeAdmin())
            {
                int callerBranchId = User.GetOperatingBranchId();
                if (existing.BranchID != callerBranchId || normalizedBranchId != callerBranchId)
                {
                    return Forbid();
                }
            }
            if (normalizedBranchId.HasValue && !await _context.Branches.AnyAsync(b => b.BranchID == normalizedBranchId.Value))
            {
                return BadRequest(new { message = "निवडलेली शाखा अस्तित्वात नाही." });
            }

            existing.BranchID = normalizedBranchId;
            existing.SchemeCode = scheme.SchemeCode?.Trim() ?? existing.SchemeCode;
            existing.SchemeName = scheme.SchemeName?.Trim() ?? existing.SchemeName;
            existing.MemberType = scheme.MemberType ?? existing.MemberType;
            existing.ShareFaceValue = scheme.ShareFaceValue;
            existing.MinSharesCount = scheme.MinSharesCount;
            existing.MaxSharesCount = scheme.MaxSharesCount;
            existing.EntranceFee = scheme.EntranceFee;
            existing.BuildingFund = scheme.BuildingFund;
            existing.ShareTransferFee = scheme.ShareTransferFee;
            existing.DividendRate = scheme.DividendRate;
            existing.HasVotingRights = scheme.HasVotingRights;
            existing.IsMobileCompulsory = scheme.IsMobileCompulsory;
            existing.IsAadhaarCompulsory = scheme.IsAadhaarCompulsory;
            existing.IsPanCompulsory = scheme.IsPanCompulsory;
            existing.RequireMultipleOfFaceValue = scheme.RequireMultipleOfFaceValue;
            existing.LoanEligibilityMultiplier = scheme.LoanEligibilityMultiplier;
            existing.EffectiveDate = scheme.EffectiveDate;
            existing.IsActive = scheme.IsActive;
            existing.ShareCapitalLedgerID = scheme.ShareCapitalLedgerID;
            existing.EntranceFeeLedgerID = scheme.EntranceFeeLedgerID;
            existing.ShareTransferFeeLedgerID = scheme.ShareTransferFeeLedgerID;
            existing.BuildingFundLedgerID = scheme.BuildingFundLedgerID;
            existing.DividendPayableLedgerID = scheme.DividendPayableLedgerID;

            try
            {
                await _context.SaveChangesAsync();
                LoanCollectionsController.InvalidateFeeLedgerCache(_cache);

                // Core Banking Real-time Sync: Sync selected scheme ledgers to Voucher Mappings table
                await Helpers.ShareLedgerHelper.SyncSchemeToVoucherMappingsAsync(_context, existing);

                return Ok(existing);
            }
            catch (DbUpdateConcurrencyException)
            {
                if (!ShareSchemeExists(id))
                {
                    return NotFound(new { message = "दिलेली योजना अस्तित्वात नाही." });
                }
                else
                {
                    throw;
                }
            }
            catch (Exception ex)
            {
                string errorMsg = ex.InnerException?.Message ?? ex.Message;
                return StatusCode(500, new { message = $"भागभांडवल योजना अपडेट करताना त्रुटी: {errorMsg}" });
            }
        }

        // DELETE: api/ShareSchemes/5
        [HttpDelete("{id}")]
        [Authorize(Roles = "Admin,Manager,SuperAdmin,HeadOffice")]
        public async Task<IActionResult> DeleteShareScheme(int id)
        {
            try
            {
                var scheme = await _context.ShareSchemes.FindAsync(id);
                if (scheme == null)
                {
                    return NotFound();
                }

                _context.ShareSchemes.Remove(scheme);
                await _context.SaveChangesAsync();
                LoanCollectionsController.InvalidateFeeLedgerCache(_cache);

                return Ok(new { message = "भागभांडवल योजना यशस्वीरित्या डिलीट केली." });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = $"भागभांडवल योजना डिलीट करताना त्रुटी: {ex.Message}" });
            }
        }

        // POST: api/ShareSchemes/SyncVoucherMappings
        [HttpPost("SyncVoucherMappings")]
        [Authorize(Roles = "Admin,Manager,SuperAdmin,HeadOffice")]
        public async Task<IActionResult> SyncAllSchemeMappings()
        {
            try
            {
                var activeScheme = await _context.ShareSchemes
                    .OrderByDescending(s => s.IsActive)
                    .ThenByDescending(s => s.EffectiveDate)
                    .FirstOrDefaultAsync();

                if (activeScheme != null)
                {
                    await Helpers.ShareLedgerHelper.SyncSchemeToVoucherMappingsAsync(_context, activeScheme);
                    return Ok(new { message = $"सक्रिय योजना '{activeScheme.SchemeName}' मधील लेजर्स व्हाउचर मॅपिंगशी यशस्वीरित्या सिंक करण्यात आले." });
                }
                else
                {
                    // Fallback to resolve/heal
                    var shareLedger = await Helpers.ShareLedgerHelper.GetShareCapitalLedgerAsync(_context);
                    return Ok(new { message = $"डिफॉल्ट शेअर भांडवल लेजर '{shareLedger.LedgerName}' मॅप करण्यात आले." });
                }
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = $"मॅपिंग सिंक करताना त्रुटी: {ex.Message}" });
            }
        }

        private bool ShareSchemeExists(int id)
        {
            return _context.ShareSchemes.Any(e => e.ShareSchemeId == id);
        }
    }
}
