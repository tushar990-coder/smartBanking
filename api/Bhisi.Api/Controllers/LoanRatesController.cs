using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Bhisi.Api.Helpers;

namespace Bhisi.Api.Controllers
{
    [Route("api/[controller]")]
    [ApiController]
    [Authorize]
    public class LoanRatesController : ControllerBase
    {
        private readonly AppDbContext _context;
        private readonly IMemoryCache? _cache;

        public LoanRatesController(AppDbContext context, IMemoryCache? cache = null)
        {
            _context = context;
            _cache = cache;
        }

        private (int userId, string username, int branchId, string role, bool isHeadOfficeAdmin) GetCurrentUserContext()
        {
            if (User?.Identity == null || !User.Identity.IsAuthenticated)
            {
                throw new UnauthorizedAccessException("अनाधिकृत विनंती: कृपया प्रथम सिस्टीममध्ये लॉगिन करा (User is not authenticated).");
            }

            int userId = User.GetUserId();
            string username = User.GetUsername();
            int branchId = User.GetOperatingBranchId();
            string role = User.FindFirst(ClaimTypes.Role)?.Value ?? User.FindFirst("Role")?.Value ?? "Staff";
            bool isHeadOfficeAdmin = User.IsHeadOfficeAdmin();

            return (userId, username, branchId, role, isHeadOfficeAdmin);
        }

        private async Task LogAuditAsync(string action, string entityId, string details, string status = "Success")
        {
            try
            {
                var (userId, username, _, _, _) = GetCurrentUserContext();
                var log = new AuditLog
                {
                    UserID = userId,
                    Username = username,
                    Action = action,
                    EntityName = "LoanRate",
                    EntityID = entityId,
                    Timestamp = DateTime.Now,
                    IPAddress = HttpContext.Connection.RemoteIpAddress?.ToString() ?? "127.0.0.1",
                    Details = details,
                    Status = status
                };
                _context.AuditLogs.Add(log);
                await _context.SaveChangesAsync();
            }
            catch (Exception ex)
            {
                Console.WriteLine($"[WARNING] Audit logging failed for LoanRates: {ex.Message}");
            }
        }

        private async Task EnsureLoanRateBranchColumnAsync()
        {
            if (!_context.Database.IsRelational()) return;
            try
            {
                await _context.Database.ExecuteSqlRawAsync(@"
                    IF OBJECT_ID('LoanRates', 'U') IS NOT NULL AND COL_LENGTH('LoanRates', 'BranchID') IS NULL
                        ALTER TABLE [dbo].[LoanRates] ADD [BranchID] int NULL;");
            }
            catch { }
        }

        // GET: api/LoanRates
        [HttpGet]
        public async Task<ActionResult<IEnumerable<LoanRate>>> GetLoanRates([FromQuery] int? branchId = null, [FromQuery] bool includeAll = false)
        {
            await EnsureLoanRateBranchColumnAsync();

            var query = _context.LoanRates
                .Include(r => r.Branch)
                .AsNoTracking()
                .AsQueryable();

            bool isAuthenticated = User?.Identity?.IsAuthenticated == true;
            bool isHo = !isAuthenticated || User.IsHeadOfficeAdmin();
            if (!isHo)
            {
                int lockedBranchId = User.ResolveRequiredBranchId(branchId);
                query = query.Where(r => r.BranchID == null || r.BranchID == lockedBranchId);
            }
            else if (!(includeAll && (!branchId.HasValue || branchId.Value <= 0)))
            {
                int? effectiveBranchId = (branchId.HasValue && branchId.Value > 0)
                    ? branchId.Value
                    : (isAuthenticated ? User.GetOperatingBranchId() : (int?)null);
                if (effectiveBranchId.HasValue && effectiveBranchId.Value > 0)
                {
                    query = query.Where(r => r.BranchID == null || r.BranchID == effectiveBranchId.Value);
                }
            }

            return await query
                .OrderBy(r => r.LoanCode)
                .ToListAsync();
        }

        // GET: api/LoanRates/5
        [HttpGet("{id:int}")]
        public async Task<ActionResult<LoanRate>> GetLoanRate(int id)
        {
            var loanRate = await _context.LoanRates.FindAsync(id);

            if (loanRate == null)
            {
                return NotFound(new { message = "कर्ज योजना सापडली नाही." });
            }

            return loanRate;
        }

        // GET: api/LoanRates/NextCode
        [HttpGet("NextCode")]
        public async Task<ActionResult<object>> GetNextLoanCode([FromQuery] string? loanType)
        {
            var rates = await _context.LoanRates.AsNoTracking().ToListAsync();
            var existingNumbers = new HashSet<int>();
            foreach (var r in rates)
            {
                if (!string.IsNullOrWhiteSpace(r.LoanCode))
                {
                    var digits = new string(r.LoanCode.Where(char.IsDigit).ToArray());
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

            string nextCode = $"LN{nextNum:D2}";
            return Ok(new { nextCode });
        }

        // POST: api/LoanRates
        [HttpPost]
        [Authorize(Roles = "Admin,Manager,SuperAdmin,HeadOffice")]
        public async Task<ActionResult<LoanRate>> PostLoanRate(LoanRate loanRate)
        {
            if (loanRate == null)
            {
                return BadRequest(new { message = "अवैध कर्ज योजना डेटा." });
            }

            if (string.IsNullOrWhiteSpace(loanRate.LoanType))
            {
                return BadRequest(new { message = "कर्ज प्रकार निवडणे अनिवार्य आहे." });
            }

            loanRate.LoanType = loanRate.LoanType.Trim();
            loanRate.LoanCode = loanRate.LoanCode?.Trim() ?? string.Empty;
            loanRate.ShortName = loanRate.ShortName?.Trim();

            // 1. Case-insensitive ShortName check (ensures unique scheme display title while allowing multiple schemes under same LoanType category)
            if (!string.IsNullOrWhiteSpace(loanRate.ShortName))
            {
                bool shortNameExists = await _context.LoanRates.AnyAsync(r => r.ShortName != null && r.ShortName.ToLower() == loanRate.ShortName.ToLower());
                if (shortNameExists)
                {
                    return BadRequest(new { message = $"कर्जाचे नाव '{loanRate.ShortName}' आधीपासून अस्तित्वात आहे. कृपया वेगळे नाव द्या." });
                }
            }

            if (loanRate.InterestRate < 0)
            {
                return BadRequest(new { message = "व्याजदर ऋण (Negative) असू शकत नाही." });
            }

            if (loanRate.OverdueInterestRate < 0)
            {
                return BadRequest(new { message = "दंड व्याजदर ऋण (Negative) असू शकत नाही." });
            }

            if (loanRate.PenalInterestGraceDays < 0)
            {
                return BadRequest(new { message = "दंड व्याज सवलत दिवस ऋण (Negative) असू शकत नाहीत." });
            }

            loanRate.PenalInterestBasis = Helpers.LoanPenalInterestHelper.NormalizePenalInterestBasis(loanRate.PenalInterestBasis);

            if (loanRate.DurationMonths < 0)
            {
                return BadRequest(new { message = "कर्ज मुदत (महिने) अवैध आहे." });
            }

            if (!loanRate.LoanLedgerID.HasValue || loanRate.LoanLedgerID.Value <= 0)
            {
                return BadRequest(new { message = "कर्ज मुद्दल खाते (Loan Ledger) निवडणे अनिवार्य आहे." });
            }

            if (!loanRate.InterestLedgerID.HasValue || loanRate.InterestLedgerID.Value <= 0)
            {
                return BadRequest(new { message = "कर्ज व्याज खाते (Interest Ledger) निवडणे अनिवार्य आहे." });
            }

            bool loanLedgerExists = await _context.Ledgers.AnyAsync(l => l.LedgerID == loanRate.LoanLedgerID.Value);
            if (!loanLedgerExists)
            {
                return BadRequest(new { message = "निवडलेले कर्ज मुद्दल खाते (Loan Ledger) अस्तित्वात नाही." });
            }

            bool interestLedgerExists = await _context.Ledgers.AnyAsync(l => l.LedgerID == loanRate.InterestLedgerID.Value);
            if (!interestLedgerExists)
            {
                return BadRequest(new { message = "निवडलेले कर्ज व्याज खाते (Interest Ledger) अस्तित्वात नाही." });
            }

            if (loanRate.OverdueInterestLedgerID.HasValue && loanRate.OverdueInterestLedgerID.Value > 0)
            {
                bool overdueLedgerExists = await _context.Ledgers.AnyAsync(l => l.LedgerID == loanRate.OverdueInterestLedgerID.Value);
                if (!overdueLedgerExists)
                {
                    return BadRequest(new { message = "निवडलेले थकीत / दंड व्याज खाते (Overdue Interest Ledger) अस्तित्वात नाही." });
                }
            }

            if (loanRate.SurchargeLedgerID.HasValue && loanRate.SurchargeLedgerID.Value > 0)
            {
                bool surchargeLedgerExists = await _context.Ledgers.AnyAsync(l => l.LedgerID == loanRate.SurchargeLedgerID.Value);
                if (!surchargeLedgerExists)
                {
                    return BadRequest(new { message = "निवडलेले सरचार्ज खाते (Surcharge Ledger) अस्तित्वात नाही." });
                }
            }

            bool isAccrueToReceivable = (loanRate.InterestPostingType?.Trim() == "येणे व्याजावर") 
                || (loanRate.InterestPostingType?.Contains("येणे") == true)
                || (loanRate.InterestPostingType?.ToLower().Contains("receivable") == true);

            if (isAccrueToReceivable)
            {
                if (!loanRate.ReceivableInterestLedgerID.HasValue || loanRate.ReceivableInterestLedgerID.Value <= 0)
                {
                    return BadRequest(new { message = "व्याज पोस्टींग प्रकार 'येणे व्याजावर' असताना 'येणे व्याज खाते (Receivable Interest Ledger)' निवडणे अनिवार्य आहे." });
                }

                bool recLedgerExists = await _context.Ledgers.AnyAsync(l => l.LedgerID == loanRate.ReceivableInterestLedgerID.Value);
                if (!recLedgerExists)
                {
                    return BadRequest(new { message = "निवडलेले येणे व्याज खाते (Receivable Interest Ledger) अस्तित्वात नाही." });
                }
            }

            var goldChargeError = await ValidateAndNormalizeGoldLoanChargesAsync(loanRate);
            if (!string.IsNullOrEmpty(goldChargeError))
            {
                return BadRequest(new { message = goldChargeError });
            }

            if (string.IsNullOrWhiteSpace(loanRate.LoanCode))
            {
                var rates = await _context.LoanRates.AsNoTracking().ToListAsync();
                var existingNumbers = new HashSet<int>();
                foreach (var r in rates)
                {
                    if (!string.IsNullOrWhiteSpace(r.LoanCode))
                    {
                        var digits = new string(r.LoanCode.Where(char.IsDigit).ToArray());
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
                loanRate.LoanCode = $"LN{nextNum:D2}";
            }
            else
            {
                loanRate.LoanCode = loanRate.LoanCode.Trim();
            }

            // 2. Case-insensitive LoanCode check
            bool codeExists = await _context.LoanRates.AnyAsync(r => r.LoanCode.ToLower() == loanRate.LoanCode.ToLower());
            if (codeExists)
            {
                return BadRequest(new { message = $"कर्ज योजना कोड '{loanRate.LoanCode}' आधीपासून अस्तित्वात आहे. कृपया दुसरा कोड वापरा." });
            }

            try
            {
                await EnsureLoanRateBranchColumnAsync();
                loanRate.BranchID = (loanRate.BranchID.HasValue && loanRate.BranchID.Value > 0) ? loanRate.BranchID.Value : null;
                loanRate.Branch = null;
                if (User?.Identity?.IsAuthenticated == true && !User.IsHeadOfficeAdmin())
                {
                    int callerBranchId = User.GetOperatingBranchId();
                    if (!loanRate.BranchID.HasValue || loanRate.BranchID.Value != callerBranchId)
                    {
                        return Forbid();
                    }
                }
                if (loanRate.BranchID.HasValue && !await _context.Branches.AnyAsync(b => b.BranchID == loanRate.BranchID.Value))
                {
                    return BadRequest(new { message = "निवडलेली शाखा अस्तित्वात नाही." });
                }

                _context.LoanRates.Add(loanRate);
                await _context.SaveChangesAsync();
                LoanCollectionsController.InvalidateFeeLedgerCache(_cache);
            }
            catch (DbUpdateException ex)
            {
                if (ex.InnerException?.Message?.Contains("IX_LoanRates_LoanCode") == true)
                {
                    return BadRequest(new { message = $"कर्ज योजना कोड '{loanRate.LoanCode}' आधीपासून अस्तित्वात आहे (Duplicate Key)." });
                }
                throw;
            }

            // Audit Trail for Loan Scheme Creation
            await LogAuditAsync(
                "CREATE_LOAN_SCHEME",
                loanRate.LoanRateID.ToString(),
                $"नवीन कर्ज योजना तयार केली: {loanRate.LoanType} (Code: {loanRate.LoanCode}), व्याजदर: {loanRate.InterestRate}%, दंड व्याजदर: {loanRate.OverdueInterestRate}%, मुदत: {loanRate.DurationMonths} महिने, हप्ता प्रकार: {loanRate.InstallmentType}, गणना: {loanRate.InterestCalculationMethod}"
            );

            return CreatedAtAction(nameof(GetLoanRate), new { id = loanRate.LoanRateID }, loanRate);
        }

        // PUT: api/LoanRates/5
        [HttpPut("{id}")]
        [Authorize(Roles = "Admin,Manager,SuperAdmin,HeadOffice")]
        public async Task<IActionResult> PutLoanRate(int id, LoanRate loanRate)
        {
            if (id != loanRate.LoanRateID)
            {
                return BadRequest(new { message = "अवैध कर्ज योजना आयडी." });
            }

            if (string.IsNullOrWhiteSpace(loanRate.LoanType))
            {
                return BadRequest(new { message = "कर्ज प्रकार निवडणे अनिवार्य आहे." });
            }

            loanRate.LoanType = loanRate.LoanType.Trim();
            loanRate.LoanCode = loanRate.LoanCode?.Trim() ?? string.Empty;

            // Multiple schemes under the same LoanType category are supported (uniqueness enforced on LoanCode & ShortName)
            // 1. Case-insensitive LoanCode conflict check
            if (!string.IsNullOrWhiteSpace(loanRate.LoanCode))
            {
                bool codeConflict = await _context.LoanRates.AnyAsync(r => r.LoanRateID != id && r.LoanCode.ToLower() == loanRate.LoanCode.ToLower());
                if (codeConflict)
                {
                    return BadRequest(new { message = $"कर्ज योजना कोड '{loanRate.LoanCode}' इतर कर्ज योजनेसाठी आधीपासून वापरला गेला आहे." });
                }
            }

            loanRate.ShortName = loanRate.ShortName?.Trim();
            if (!string.IsNullOrWhiteSpace(loanRate.ShortName))
            {
                bool shortConflict = await _context.LoanRates.AnyAsync(r => r.LoanRateID != id && r.ShortName != null && r.ShortName.ToLower() == loanRate.ShortName.ToLower());
                if (shortConflict)
                {
                    return BadRequest(new { message = $"कर्जाचे नाव '{loanRate.ShortName}' इतर कर्ज योजनेसाठी आधीपासून वापरले गेले आहे." });
                }
            }

            if (loanRate.InterestRate < 0)
            {
                return BadRequest(new { message = "व्याजदर ऋण (Negative) असू शकत नाही." });
            }

            if (loanRate.OverdueInterestRate < 0)
            {
                return BadRequest(new { message = "दंड व्याजदर ऋण (Negative) असू शकत नाही." });
            }

            if (loanRate.PenalInterestGraceDays < 0)
            {
                return BadRequest(new { message = "दंड व्याज सवलत दिवस ऋण (Negative) असू शकत नाहीत." });
            }

            loanRate.PenalInterestBasis = Helpers.LoanPenalInterestHelper.NormalizePenalInterestBasis(loanRate.PenalInterestBasis);

            if (loanRate.DurationMonths < 0)
            {
                return BadRequest(new { message = "कर्ज मुदत (महिने) अवैध आहे." });
            }

            if (!loanRate.LoanLedgerID.HasValue || loanRate.LoanLedgerID.Value <= 0)
            {
                return BadRequest(new { message = "कर्ज मुद्दल खाते (Loan Ledger) निवडणे अनिवार्य आहे." });
            }

            if (!loanRate.InterestLedgerID.HasValue || loanRate.InterestLedgerID.Value <= 0)
            {
                return BadRequest(new { message = "कर्ज व्याज खाते (Interest Ledger) निवडणे अनिवार्य आहे." });
            }

            bool loanLedgerExists = await _context.Ledgers.AnyAsync(l => l.LedgerID == loanRate.LoanLedgerID.Value);
            if (!loanLedgerExists)
            {
                return BadRequest(new { message = "निवडलेले कर्ज मुद्दल खाते (Loan Ledger) अस्तित्वात नाही." });
            }

            bool interestLedgerExists = await _context.Ledgers.AnyAsync(l => l.LedgerID == loanRate.InterestLedgerID.Value);
            if (!interestLedgerExists)
            {
                return BadRequest(new { message = "निवडलेले कर्ज व्याज खाते (Interest Ledger) अस्तित्वात नाही." });
            }

            if (loanRate.OverdueInterestLedgerID.HasValue && loanRate.OverdueInterestLedgerID.Value > 0)
            {
                bool overdueLedgerExists = await _context.Ledgers.AnyAsync(l => l.LedgerID == loanRate.OverdueInterestLedgerID.Value);
                if (!overdueLedgerExists)
                {
                    return BadRequest(new { message = "निवडलेले थकीत / दंड व्याज खाते (Overdue Interest Ledger) अस्तित्वात नाही." });
                }
            }

            if (loanRate.SurchargeLedgerID.HasValue && loanRate.SurchargeLedgerID.Value > 0)
            {
                bool surchargeLedgerExists = await _context.Ledgers.AnyAsync(l => l.LedgerID == loanRate.SurchargeLedgerID.Value);
                if (!surchargeLedgerExists)
                {
                    return BadRequest(new { message = "निवडलेले सरचार्ज खाते (Surcharge Ledger) अस्तित्वात नाही." });
                }
            }

            bool isAccrueToReceivable = (loanRate.InterestPostingType?.Trim() == "येणे व्याजावर") 
                || (loanRate.InterestPostingType?.Contains("येणे") == true)
                || (loanRate.InterestPostingType?.ToLower().Contains("receivable") == true);

            if (isAccrueToReceivable)
            {
                if (!loanRate.ReceivableInterestLedgerID.HasValue || loanRate.ReceivableInterestLedgerID.Value <= 0)
                {
                    return BadRequest(new { message = "व्याज पोस्टींग प्रकार 'येणे व्याजावर' असताना 'येणे व्याज खाते (Receivable Interest Ledger)' निवडणे अनिवार्य आहे." });
                }

                bool recLedgerExists = await _context.Ledgers.AnyAsync(l => l.LedgerID == loanRate.ReceivableInterestLedgerID.Value);
                if (!recLedgerExists)
                {
                    return BadRequest(new { message = "निवडलेले येणे व्याज खाते (Receivable Interest Ledger) अस्तित्वात नाही." });
                }
            }

            var goldChargeError = await ValidateAndNormalizeGoldLoanChargesAsync(loanRate);
            if (!string.IsNullOrEmpty(goldChargeError))
            {
                return BadRequest(new { message = goldChargeError });
            }

            // Fetch existing to compute change audit diff
            var existing = await _context.LoanRates.AsNoTracking().FirstOrDefaultAsync(r => r.LoanRateID == id);
            if (existing == null)
            {
                return NotFound(new { message = "कर्ज योजना सापडली नाही." });
            }

            await EnsureLoanRateBranchColumnAsync();
            loanRate.BranchID = (loanRate.BranchID.HasValue && loanRate.BranchID.Value > 0) ? loanRate.BranchID.Value : null;
            loanRate.Branch = null;
            if (User?.Identity?.IsAuthenticated == true && !User.IsHeadOfficeAdmin())
            {
                int callerBranchId = User.GetOperatingBranchId();
                if (existing.BranchID != callerBranchId || loanRate.BranchID != callerBranchId)
                {
                    return Forbid();
                }
            }
            if (loanRate.BranchID.HasValue && !await _context.Branches.AnyAsync(b => b.BranchID == loanRate.BranchID.Value))
            {
                return BadRequest(new { message = "निवडलेली शाखा अस्तित्वात नाही." });
            }

            var changes = new List<string>();
            if (existing.LoanType != loanRate.LoanType) changes.Add($"प्रकार: '{existing.LoanType}' -> '{loanRate.LoanType}'");
            if (existing.LoanCode != loanRate.LoanCode) changes.Add($"कोड: '{existing.LoanCode}' -> '{loanRate.LoanCode}'");
            if (existing.InterestRate != loanRate.InterestRate) changes.Add($"व्याजदर: {existing.InterestRate}% -> {loanRate.InterestRate}%");
            if (existing.OverdueInterestRate != loanRate.OverdueInterestRate) changes.Add($"दंड व्याज: {existing.OverdueInterestRate}% -> {loanRate.OverdueInterestRate}%");
            if (existing.DurationMonths != loanRate.DurationMonths) changes.Add($"मुदत: {existing.DurationMonths} -> {loanRate.DurationMonths} महिने");
            if (existing.InstallmentType != loanRate.InstallmentType) changes.Add($"हप्ता प्रकार: '{existing.InstallmentType}' -> '{loanRate.InstallmentType}'");
            if (existing.InterestCalculationMethod != loanRate.InterestCalculationMethod) changes.Add($"गणना: '{existing.InterestCalculationMethod}' -> '{loanRate.InterestCalculationMethod}'");
            if (existing.LoanLedgerID != loanRate.LoanLedgerID) changes.Add($"मुद्दल खाते ID: {existing.LoanLedgerID} -> {loanRate.LoanLedgerID}");
            if (existing.InterestLedgerID != loanRate.InterestLedgerID) changes.Add($"व्याज खाते ID: {existing.InterestLedgerID} -> {loanRate.InterestLedgerID}");
            if (existing.OverdueInterestLedgerID != loanRate.OverdueInterestLedgerID) changes.Add($"थकीत/दंड व्याज खाते ID: {existing.OverdueInterestLedgerID} -> {loanRate.OverdueInterestLedgerID}");
            if (existing.SurchargeLedgerID != loanRate.SurchargeLedgerID) changes.Add($"सरचार्ज खाते ID: {existing.SurchargeLedgerID} -> {loanRate.SurchargeLedgerID}");
            if (existing.PenalInterestGraceDays != loanRate.PenalInterestGraceDays) changes.Add($"दंड व्याज सवलत दिवस: {existing.PenalInterestGraceDays} -> {loanRate.PenalInterestGraceDays}");
            if (existing.PenalInterestBasis != loanRate.PenalInterestBasis) changes.Add($"दंड व्याज आधार: '{existing.PenalInterestBasis}' -> '{loanRate.PenalInterestBasis}'");
            if (existing.AllowManualPenalInRecovery != loanRate.AllowManualPenalInRecovery) changes.Add($"वसुली मॅन्युअल दंड परवानगी: {existing.AllowManualPenalInRecovery} -> {loanRate.AllowManualPenalInRecovery}");
            if (existing.IsPenalInterestApplicable != loanRate.IsPenalInterestApplicable) changes.Add($"दंड व्याज लागू: {existing.IsPenalInterestApplicable} -> {loanRate.IsPenalInterestApplicable}");
            if (existing.IsGoldCharge1Applicable != loanRate.IsGoldCharge1Applicable || existing.GoldCharge1Rate != loanRate.GoldCharge1Rate || existing.GoldCharge1LedgerID != loanRate.GoldCharge1LedgerID)
                changes.Add($"सोने तारण आकारणी #1: ({existing.IsGoldCharge1Applicable}, Ledger:{existing.GoldCharge1LedgerID}, {existing.GoldCharge1Rate}%) -> ({loanRate.IsGoldCharge1Applicable}, Ledger:{loanRate.GoldCharge1LedgerID}, {loanRate.GoldCharge1Rate}%)");
            if (existing.IsGoldCharge2Applicable != loanRate.IsGoldCharge2Applicable || existing.GoldCharge2Rate != loanRate.GoldCharge2Rate || existing.GoldCharge2LedgerID != loanRate.GoldCharge2LedgerID)
                changes.Add($"सोने तारण आकारणी #2: ({existing.IsGoldCharge2Applicable}, Ledger:{existing.GoldCharge2LedgerID}, {existing.GoldCharge2Rate}%) -> ({loanRate.IsGoldCharge2Applicable}, Ledger:{loanRate.GoldCharge2LedgerID}, {loanRate.GoldCharge2Rate}%)");
            if (existing.IsGoldCharge3Applicable != loanRate.IsGoldCharge3Applicable || existing.GoldCharge3Rate != loanRate.GoldCharge3Rate || existing.GoldCharge3LedgerID != loanRate.GoldCharge3LedgerID)
                changes.Add($"सोने तारण आकारणी #3: ({existing.IsGoldCharge3Applicable}, Ledger:{existing.GoldCharge3LedgerID}, {existing.GoldCharge3Rate}%) -> ({loanRate.IsGoldCharge3Applicable}, Ledger:{loanRate.GoldCharge3LedgerID}, {loanRate.GoldCharge3Rate}%)");
            if (existing.IsGoldCharge4Applicable != loanRate.IsGoldCharge4Applicable || existing.GoldCharge4Rate != loanRate.GoldCharge4Rate || existing.GoldCharge4LedgerID != loanRate.GoldCharge4LedgerID)
                changes.Add($"सोने तारण आकारणी #4: ({existing.IsGoldCharge4Applicable}, Ledger:{existing.GoldCharge4LedgerID}, {existing.GoldCharge4Rate}%) -> ({loanRate.IsGoldCharge4Applicable}, Ledger:{loanRate.GoldCharge4LedgerID}, {loanRate.GoldCharge4Rate}%)");
            if (existing.IsActive != loanRate.IsActive) changes.Add($"स्थिती (Active): {existing.IsActive} -> {loanRate.IsActive}");
            if (existing.IsRevolvingLimit != loanRate.IsRevolvingLimit) changes.Add($"रिव्हॉल्व्हिंग मर्यादा (Revolving Limit): {existing.IsRevolvingLimit} -> {loanRate.IsRevolvingLimit}");

            // Track Interest Rate and/or Overdue Interest Rate Revisions into LoanRateHistories
            bool isInterestRateChanged = existing.InterestRate != loanRate.InterestRate;
            bool isOverdueRateChanged = existing.OverdueInterestRate != loanRate.OverdueInterestRate;

            if (isInterestRateChanged || isOverdueRateChanged)
            {
                var (userId, username, _, _, _) = GetCurrentUserContext();
                string resolutionNo = !string.IsNullOrWhiteSpace(loanRate.ResolutionNo)
                    ? loanRate.ResolutionNo.Trim()
                    : "नियमित पुनरावलोकन / ठराव नोंद";

                DateTime resolutionDate = loanRate.ResolutionDate ?? DateTime.Today;
                DateTime effectiveDate = loanRate.EffectiveDate ?? DateTime.Today;
                string reason = !string.IsNullOrWhiteSpace(loanRate.RevisionReason)
                    ? loanRate.RevisionReason.Trim()
                    : (isInterestRateChanged && isOverdueRateChanged
                        ? $"व्याजदर {existing.InterestRate}% -> {loanRate.InterestRate}% व दंड दर {existing.OverdueInterestRate}% -> {loanRate.OverdueInterestRate}% मध्ये बदल"
                        : isInterestRateChanged
                            ? $"व्याजदर {existing.InterestRate}% -> {loanRate.InterestRate}% मध्ये बदल"
                            : $"थकीत/दंड व्याजदर {existing.OverdueInterestRate}% -> {loanRate.OverdueInterestRate}% मध्ये बदल");

                var history = new LoanRateHistory
                {
                    LoanRateID = id,
                    OldInterestRate = existing.InterestRate,
                    NewInterestRate = loanRate.InterestRate,
                    OldOverdueInterestRate = existing.OverdueInterestRate,
                    NewOverdueInterestRate = loanRate.OverdueInterestRate,
                    ResolutionNo = resolutionNo,
                    ResolutionDate = resolutionDate,
                    EffectiveDate = effectiveDate,
                    Reason = reason,
                    ChangedByUserID = userId,
                    ChangedByUsername = username,
                    ChangedAt = DateTime.Now,
                    IPAddress = HttpContext.Connection.RemoteIpAddress?.ToString() ?? "127.0.0.1"
                };

                _context.LoanRateHistories.Add(history);
            }

            var trackedEntry = _context.ChangeTracker.Entries<LoanRate>().FirstOrDefault(e => e.Entity.LoanRateID == id);
            if (trackedEntry != null && !ReferenceEquals(trackedEntry.Entity, loanRate))
            {
                trackedEntry.State = EntityState.Detached;
            }
            _context.Entry(loanRate).State = EntityState.Modified;

            try
            {
                await _context.SaveChangesAsync();
                LoanCollectionsController.InvalidateFeeLedgerCache(_cache);
            }
            catch (DbUpdateConcurrencyException)
            {
                if (!LoanRateExists(id))
                {
                    return NotFound(new { message = "कर्ज योजना सापडली नाही." });
                }
                else
                {
                    throw;
                }
            }
            catch (DbUpdateException ex)
            {
                if (ex.InnerException?.Message?.Contains("IX_LoanRates_LoanCode") == true)
                {
                    return BadRequest(new { message = $"कर्ज योजना कोड '{loanRate.LoanCode}' इतर योजनेशी जुळत आहे (Duplicate Key)." });
                }
                throw;
            }

            // Audit Trail for Loan Scheme Update
            string changeSummary = changes.Count > 0 ? string.Join("; ", changes) : "कोणतेही महत्त्वपूर्ण बदल नाहीत";
            await LogAuditAsync(
                "UPDATE_LOAN_SCHEME",
                loanRate.LoanRateID.ToString(),
                $"कर्ज योजना अद्ययावत केली: {loanRate.LoanType} (Code: {loanRate.LoanCode}). बदल: {changeSummary}"
            );

            return NoContent();
        }

        // GET: api/LoanRates/{id}/History
        [HttpGet("{id:int}/History")]
        public async Task<ActionResult<IEnumerable<object>>> GetLoanRateHistory(int id)
        {
            var loanRate = await _context.LoanRates.AsNoTracking().FirstOrDefaultAsync(r => r.LoanRateID == id);
            if (loanRate == null)
            {
                return NotFound(new { message = "कर्ज योजना सापडली नाही." });
            }

            var histories = await _context.LoanRateHistories
                .AsNoTracking()
                .Where(h => h.LoanRateID == id)
                .OrderByDescending(h => h.EffectiveDate)
                .ThenByDescending(h => h.HistoryID)
                .Select(h => new
                {
                    h.HistoryID,
                    h.LoanRateID,
                    LoanType = loanRate.LoanType,
                    LoanCode = loanRate.LoanCode,
                    h.OldInterestRate,
                    h.NewInterestRate,
                    OldOverdueRate = h.OldOverdueInterestRate,
                    NewOverdueRate = h.NewOverdueInterestRate,
                    h.OldOverdueInterestRate,
                    h.NewOverdueInterestRate,
                    h.ResolutionNo,
                    h.ResolutionDate,
                    h.EffectiveDate,
                    Reason = h.Reason,
                    ChangedBy = h.ChangedByUsername,
                    h.ChangedByUserID,
                    h.ChangedByUsername,
                    h.ChangedAt,
                    h.IPAddress
                })
                .ToListAsync();

            var sanitized = histories.Select(h => new
            {
                h.HistoryID,
                h.LoanRateID,
                h.LoanType,
                h.LoanCode,
                h.OldInterestRate,
                h.NewInterestRate,
                h.OldOverdueRate,
                h.NewOverdueRate,
                h.OldOverdueInterestRate,
                h.NewOverdueInterestRate,
                ResolutionNo = SanitizeMojibake(h.ResolutionNo),
                h.ResolutionDate,
                h.EffectiveDate,
                RevisionReason = SanitizeMojibake(h.Reason),
                Reason = SanitizeMojibake(h.Reason),
                h.ChangedBy,
                h.ChangedByUserID,
                h.ChangedByUsername,
                h.ChangedAt,
                h.IPAddress
            });

            return Ok(sanitized);
        }

        // GET: api/LoanRates/AllHistory
        [HttpGet("AllHistory")]
        public async Task<ActionResult<IEnumerable<object>>> GetAllLoanRateHistories()
        {
            var histories = await _context.LoanRateHistories
                .AsNoTracking()
                .Include(h => h.LoanRate)
                .OrderByDescending(h => h.EffectiveDate)
                .ThenByDescending(h => h.HistoryID)
                .Select(h => new
                {
                    h.HistoryID,
                    h.LoanRateID,
                    LoanType = h.LoanRate != null ? h.LoanRate.LoanType : "-",
                    LoanCode = h.LoanRate != null ? h.LoanRate.LoanCode : "-",
                    h.OldInterestRate,
                    h.NewInterestRate,
                    OldOverdueRate = h.OldOverdueInterestRate,
                    NewOverdueRate = h.NewOverdueInterestRate,
                    h.OldOverdueInterestRate,
                    h.NewOverdueInterestRate,
                    h.ResolutionNo,
                    h.ResolutionDate,
                    h.EffectiveDate,
                    Reason = h.Reason,
                    ChangedBy = h.ChangedByUsername,
                    h.ChangedByUserID,
                    h.ChangedByUsername,
                    h.ChangedAt,
                    h.IPAddress
                })
                .ToListAsync();

            var sanitized = histories.Select(h => new
            {
                h.HistoryID,
                h.LoanRateID,
                h.LoanType,
                h.LoanCode,
                h.OldInterestRate,
                h.NewInterestRate,
                h.OldOverdueRate,
                h.NewOverdueRate,
                h.OldOverdueInterestRate,
                h.NewOverdueInterestRate,
                ResolutionNo = SanitizeMojibake(h.ResolutionNo),
                h.ResolutionDate,
                h.EffectiveDate,
                RevisionReason = SanitizeMojibake(h.Reason),
                Reason = SanitizeMojibake(h.Reason),
                h.ChangedBy,
                h.ChangedByUserID,
                h.ChangedByUsername,
                h.ChangedAt,
                h.IPAddress
            });

            return Ok(sanitized);
        }

        // GET: api/LoanRates/{id}/RegenerateSchedulesPreview
        [HttpGet("{id:int}/RegenerateSchedulesPreview")]
        [Authorize(Roles = "Admin,Manager,SuperAdmin,HeadOffice")]
        public async Task<IActionResult> PreviewRegenerateSchedules(int id)
        {
            var loanRate = await _context.LoanRates.AsNoTracking().FirstOrDefaultAsync(r => r.LoanRateID == id);
            if (loanRate == null)
            {
                return NotFound(new { message = "कर्ज योजना सापडली नाही." });
            }

            var activeLoans = await _context.LoanAccounts
                .AsNoTracking()
                .Where(a => a.LoanRateID == id && a.Status != "Closed")
                .ToListAsync();

            var activeIds = activeLoans.Select(a => a.LoanAccountID).ToList();
            decimal currentTotalScheduledInterest = activeIds.Count > 0
                ? await _context.LoanInstallmentSchedules
                    .AsNoTracking()
                    .Where(s => activeIds.Contains(s.LoanAccountID))
                    .SumAsync(s => (decimal?)s.InterestAmount) ?? 0m
                : 0m;

            decimal projectedTotalScheduledInterest = 0m;
            foreach (var loan in activeLoans)
            {
                var projected = Services.LoanScheduleGenerator.GenerateSchedules(loan, loanRate, ignoreCustomInstallment: true);
                projectedTotalScheduledInterest += projected.Sum(s => s.InterestAmount);
            }

            return Ok(new
            {
                loanRateID = loanRate.LoanRateID,
                loanType = loanRate.LoanType,
                interestCalculationMethod = loanRate.InterestCalculationMethod,
                loanInstallmentType = loanRate.LoanInstallmentType,
                activeLoanCount = activeLoans.Count,
                currentTotalScheduledInterest = Math.Round(currentTotalScheduledInterest, 2),
                projectedTotalScheduledInterest = Math.Round(projectedTotalScheduledInterest, 2),
                interestDifference = Math.Round(projectedTotalScheduledInterest - currentTotalScheduledInterest, 2)
            });
        }

        // POST: api/LoanRates/{id}/RegenerateSchedules
        [HttpPost("{id:int}/RegenerateSchedules")]
        [Authorize(Roles = "Admin,Manager,SuperAdmin,HeadOffice")]
        public async Task<IActionResult> RegenerateSchedulesForScheme(int id)
        {
            var loanRate = await _context.LoanRates.AsNoTracking().FirstOrDefaultAsync(r => r.LoanRateID == id);
            if (loanRate == null)
            {
                return NotFound(new { message = "कर्ज योजना सापडली नाही." });
            }

            var activeLoans = await _context.LoanAccounts
                .Where(a => a.LoanRateID == id && a.Status != "Closed")
                .ToListAsync();

            if (activeLoans.Count == 0)
            {
                return Ok(new
                {
                    message = "या योजनेअंतर्गत कोणतेही सक्रिय कर्ज खाते आढळले नाही.",
                    updatedAccounts = 0,
                    totalSchedulesCreated = 0
                });
            }

            var activeIds = activeLoans.Select(a => a.LoanAccountID).ToList();

            var existingSchedules = await _context.LoanInstallmentSchedules
                .Where(s => activeIds.Contains(s.LoanAccountID))
                .ToListAsync();

            var allCollections = await _context.LoanCollections
                .AsNoTracking()
                .Include(c => c.Voucher)
                .Where(c => activeIds.Contains(c.LoanAccountID) &&
                            (c.Voucher == null || c.Voucher.Status != "Rejected"))
                .ToListAsync();

            var collectionsByLoan = allCollections
                .GroupBy(c => c.LoanAccountID)
                .ToDictionary(g => g.Key, g => g.ToList());

            int updatedAccounts = 0;
            int totalSchedulesCreated = 0;

            using var tx = await _context.Database.BeginTransactionAsync();
            try
            {
                if (existingSchedules.Count > 0)
                {
                    _context.LoanInstallmentSchedules.RemoveRange(existingSchedules);
                }

                foreach (var loan in activeLoans)
                {
                    var newSchedules = Services.LoanScheduleGenerator.GenerateSchedules(loan, loanRate, ignoreCustomInstallment: true);
                    if (newSchedules.Count == 0) continue;

                    decimal newInstAmt = Services.LoanScheduleGenerator.ResolveDefaultInstallmentAmount(newSchedules, loanRate);
                    if (newInstAmt > 0m)
                    {
                        loan.InstallmentAmount = newInstAmt;
                    }

                    var loanCols = collectionsByLoan.TryGetValue(loan.LoanAccountID, out var colList)
                        ? colList
                        : new List<LoanCollection>();

                    Services.LoanScheduleGenerator.SynchronizeSchedules(loan, newSchedules, loanCols);

                    _context.LoanInstallmentSchedules.AddRange(newSchedules);
                    updatedAccounts++;
                    totalSchedulesCreated += newSchedules.Count;
                }

                await _context.SaveChangesAsync();
                await tx.CommitAsync();
            }
            catch
            {
                await tx.RollbackAsync();
                throw;
            }

            await LogAuditAsync(
                "REGENERATE_LOAN_SCHEDULES",
                id.ToString(),
                $"योजना '{loanRate.LoanType}' ({loanRate.InterestCalculationMethod} / {loanRate.LoanInstallmentType}) साठी {updatedAccounts} सक्रिय कर्ज खात्यांचे {totalSchedulesCreated} हप्ते वेळापत्रक पुनर्गणना केले."
            );

            return Ok(new
            {
                message = $"{updatedAccounts} सक्रिय कर्ज खात्यांचे वेळापत्रक योजनेनुसार अचूक अपडेट केले आहे!",
                updatedAccounts,
                totalSchedulesCreated,
                interestCalculationMethod = loanRate.InterestCalculationMethod,
                loanInstallmentType = loanRate.LoanInstallmentType
            });
        }

        private static string SanitizeMojibake(string? input)
        {
            if (string.IsNullOrEmpty(input)) return string.Empty;
            if (!input.Contains("\u00E0\u00A4") && !input.Contains("\u00E0\u00A5")) return input;

            try
            {
                byte[] bytes = System.Text.Encoding.Latin1.GetBytes(input);
                string decoded = System.Text.Encoding.UTF8.GetString(bytes);
                return string.IsNullOrWhiteSpace(decoded) ? input : decoded;
            }
            catch
            {
                return input;
            }
        }

        // DELETE: api/LoanRates/5
        [HttpDelete("{id}")]
        [Authorize(Roles = "Admin,Manager,SuperAdmin,HeadOffice")]
        public async Task<IActionResult> DeleteLoanRate(int id)
        {
            var loanRate = await _context.LoanRates.FindAsync(id);
            if (loanRate == null)
            {
                return NotFound(new { message = "कर्ज योजना सापडली नाही." });
            }

            // Dependency check: If any loan accounts exist for this loan rate, prevent deletion
            var hasAccounts = await _context.LoanAccounts.AnyAsync(a => a.LoanRateID == id);
            if (hasAccounts)
            {
                return BadRequest(new { message = "या कर्ज योजनेवर खाती उपलब्ध आहेत. त्यामुळे ही योजना डिलीट करता येणार नाही." });
            }

            // Also check if any pending loan applications exist for this loan rate
            var hasApplications = await _context.LoanApplications.AnyAsync(a => a.LoanRateID == id);
            if (hasApplications)
            {
                return BadRequest(new { message = "या कर्ज योजनेवर कर्ज अर्ज उपलब्ध आहेत. त्यामुळे ही योजना डिलीट करता येणार नाही." });
            }

            string deletedInfo = $"कर्ज योजना डिलीट केली: {loanRate.LoanType} (Code: {loanRate.LoanCode}), व्याजदर: {loanRate.InterestRate}%, मुदत: {loanRate.DurationMonths} महिने";

            _context.LoanRates.Remove(loanRate);
            await _context.SaveChangesAsync();
            LoanCollectionsController.InvalidateFeeLedgerCache(_cache);

            // Audit Trail for Loan Scheme Deletion
            await LogAuditAsync(
                "DELETE_LOAN_SCHEME",
                id.ToString(),
                deletedInfo
            );

            return NoContent();
        }

        private async Task<HashSet<int>> GetBlockedControlLedgerIdsAsync()
        {
            var blocked = new HashSet<int>();

            void AddIds(IEnumerable<int?> ids)
            {
                foreach (var id in ids)
                {
                    if (id.HasValue && id.Value > 0) blocked.Add(id.Value);
                }
            }

            AddIds(await _context.LoanRates.AsNoTracking().Select(r => r.LoanLedgerID).ToListAsync());
            AddIds(await _context.LoanRates.AsNoTracking().Select(r => r.ReceivableInterestLedgerID).ToListAsync());
            AddIds(await _context.FdSchemes.AsNoTracking().Select(f => f.FdLiabilityLedgerID).ToListAsync());
            AddIds(await _context.FdSchemes.AsNoTracking().Select(f => f.InterestPayableLedgerID).ToListAsync());
            AddIds(await _context.RdSchemes.AsNoTracking().Select(r => r.RdLiabilityLedgerID).ToListAsync());
            AddIds(await _context.RdSchemes.AsNoTracking().Select(r => r.InterestPayableLedgerID).ToListAsync());
            AddIds(await _context.PigmySchemes.AsNoTracking().Select(p => p.PigmyLiabilityLedgerID).ToListAsync());
            AddIds(await _context.PigmySchemes.AsNoTracking().Select(p => p.InterestPayableLedgerID).ToListAsync());
            AddIds(await _context.SavingInterestSettings.AsNoTracking().Select(s => s.LedgerID).ToListAsync());
            AddIds(await _context.SavingInterestSettings.AsNoTracking().Select(s => s.SavingLiabilityLedgerID).ToListAsync());
            AddIds(await _context.SavingInterestSettings.AsNoTracking().Select(s => s.InterestPayableLedgerID).ToListAsync());
            AddIds(await _context.ShareSchemes.AsNoTracking().Select(s => s.ShareCapitalLedgerID).ToListAsync());
            AddIds(await _context.ShareSchemes.AsNoTracking().Select(s => s.DividendPayableLedgerID).ToListAsync());
            AddIds(await _context.LockerTypes.AsNoTracking().Select(l => l.DepositLiabilityLedgerID).ToListAsync());
            AddIds(await _context.InvestmentSchemes.AsNoTracking().Select(i => i.InvestmentAssetLedgerID).ToListAsync());
            AddIds(await _context.InvestmentSchemes.AsNoTracking().Select(i => i.InterestReceivableLedgerID).ToListAsync());

            if (loanRateBeingValidatedLoanLedgerId > 0) blocked.Add(loanRateBeingValidatedLoanLedgerId);
            if (loanRateBeingValidatedReceivableId > 0) blocked.Add(loanRateBeingValidatedReceivableId);

            return blocked;
        }

        private int loanRateBeingValidatedLoanLedgerId = 0;
        private int loanRateBeingValidatedReceivableId = 0;

        private async Task<string?> ValidateAndNormalizeGoldLoanChargesAsync(LoanRate loanRate)
        {
            bool isGold = Helpers.GoldLoanChargeHelper.IsGoldLoanScheme(loanRate);

            void ClearLegacyGoldFields()
            {
                loanRate.IsLockerRentApplicable = false;
                loanRate.LockerRentRate = 0m;
                loanRate.LockerRentBasis = Helpers.GoldLoanChargeHelper.BasisAnnualDays;
                loanRate.LockerRentLedgerID = null;

                loanRate.IsNoticeFeeApplicable = false;
                loanRate.NoticeFeeRate = 0m;
                loanRate.NoticeFeeBasis = Helpers.GoldLoanChargeHelper.BasisFlatPrincipal;
                loanRate.NoticeFeeLedgerID = null;

                loanRate.IsOtherIncomeApplicable = false;
                loanRate.OtherIncomeRate = 0m;
                loanRate.OtherIncomeBasis = Helpers.GoldLoanChargeHelper.BasisAnnualDays;
                loanRate.OtherIncomeLedgerID = null;
            }

            // Strict Double-Guard 1: Non-Gold schemes can NEVER carry Gold percentage charges
            if (!isGold)
            {
                ClearLegacyGoldFields();
                loanRate.IsGoldCharge1Applicable = false;
                loanRate.GoldCharge1LedgerID = null;
                loanRate.GoldCharge1Rate = 0m;
                loanRate.GoldCharge1Basis = Helpers.GoldLoanChargeHelper.BasisAnnualDays;

                loanRate.IsGoldCharge2Applicable = false;
                loanRate.GoldCharge2LedgerID = null;
                loanRate.GoldCharge2Rate = 0m;
                loanRate.GoldCharge2Basis = Helpers.GoldLoanChargeHelper.BasisAnnualDays;

                loanRate.IsGoldCharge3Applicable = false;
                loanRate.GoldCharge3LedgerID = null;
                loanRate.GoldCharge3Rate = 0m;
                loanRate.GoldCharge3Basis = Helpers.GoldLoanChargeHelper.BasisAnnualDays;

                loanRate.IsGoldCharge4Applicable = false;
                loanRate.GoldCharge4LedgerID = null;
                loanRate.GoldCharge4Rate = 0m;
                loanRate.GoldCharge4Basis = Helpers.GoldLoanChargeHelper.BasisAnnualDays;

                loanRate.IsPenalInterestApplicable = true;
                return null;
            }

            if (string.IsNullOrWhiteSpace(loanRate.CollateralCategory) ||
                string.Equals(loanRate.CollateralCategory, "None", StringComparison.OrdinalIgnoreCase))
            {
                loanRate.CollateralCategory = "Gold";
            }

            // Auto-promote legacy v2.6.79 fields if caller sent them without GoldCharge1..4
            bool anyNewSlotSet =
                loanRate.IsGoldCharge1Applicable || loanRate.IsGoldCharge2Applicable ||
                loanRate.IsGoldCharge3Applicable || loanRate.IsGoldCharge4Applicable ||
                (loanRate.GoldCharge1LedgerID ?? 0) > 0 || (loanRate.GoldCharge2LedgerID ?? 0) > 0 ||
                (loanRate.GoldCharge3LedgerID ?? 0) > 0 || (loanRate.GoldCharge4LedgerID ?? 0) > 0 ||
                loanRate.GoldCharge1Rate > 0m || loanRate.GoldCharge2Rate > 0m ||
                loanRate.GoldCharge3Rate > 0m || loanRate.GoldCharge4Rate > 0m;

            if (!anyNewSlotSet && (loanRate.IsLockerRentApplicable || loanRate.IsNoticeFeeApplicable || loanRate.IsOtherIncomeApplicable))
            {
                loanRate.IsGoldCharge1Applicable = loanRate.IsLockerRentApplicable;
                loanRate.GoldCharge1LedgerID = loanRate.LockerRentLedgerID;
                loanRate.GoldCharge1Rate = loanRate.LockerRentRate;
                loanRate.GoldCharge1Basis = loanRate.LockerRentBasis;

                loanRate.IsGoldCharge3Applicable = loanRate.IsNoticeFeeApplicable;
                loanRate.GoldCharge3LedgerID = (loanRate.NoticeFeeLedgerID.HasValue && loanRate.NoticeFeeLedgerID.Value > 0)
                    ? loanRate.NoticeFeeLedgerID
                    : loanRate.RecoveryFeeLedgerID;
                loanRate.GoldCharge3Rate = loanRate.NoticeFeeRate;
                loanRate.GoldCharge3Basis = string.Equals(loanRate.NoticeFeeBasis?.Trim(), Helpers.GoldLoanChargeHelper.BasisAnnualDays, StringComparison.OrdinalIgnoreCase)
                    ? Helpers.GoldLoanChargeHelper.BasisOverdueAnnualDays
                    : Helpers.GoldLoanChargeHelper.BasisOverdueFlatPrincipal;

                loanRate.IsGoldCharge4Applicable = loanRate.IsOtherIncomeApplicable;
                loanRate.GoldCharge4LedgerID = loanRate.OtherIncomeLedgerID;
                loanRate.GoldCharge4Rate = loanRate.OtherIncomeRate;
                loanRate.GoldCharge4Basis = loanRate.OtherIncomeBasis;
            }

            ClearLegacyGoldFields();

            if (loanRate.GoldCharge1LedgerID.HasValue && loanRate.GoldCharge1LedgerID.Value <= 0) loanRate.GoldCharge1LedgerID = null;
            if (loanRate.GoldCharge2LedgerID.HasValue && loanRate.GoldCharge2LedgerID.Value <= 0) loanRate.GoldCharge2LedgerID = null;
            if (loanRate.GoldCharge3LedgerID.HasValue && loanRate.GoldCharge3LedgerID.Value <= 0) loanRate.GoldCharge3LedgerID = null;
            if (loanRate.GoldCharge4LedgerID.HasValue && loanRate.GoldCharge4LedgerID.Value <= 0) loanRate.GoldCharge4LedgerID = null;

            loanRate.GoldCharge1Basis = Helpers.GoldLoanChargeHelper.NormalizeChargeBasis(loanRate.GoldCharge1Basis, Helpers.GoldLoanChargeHelper.BasisAnnualDays);
            loanRate.GoldCharge2Basis = Helpers.GoldLoanChargeHelper.NormalizeChargeBasis(loanRate.GoldCharge2Basis, Helpers.GoldLoanChargeHelper.BasisAnnualDays);
            loanRate.GoldCharge3Basis = Helpers.GoldLoanChargeHelper.NormalizeChargeBasis(loanRate.GoldCharge3Basis, Helpers.GoldLoanChargeHelper.BasisAnnualDays);
            loanRate.GoldCharge4Basis = Helpers.GoldLoanChargeHelper.NormalizeChargeBasis(loanRate.GoldCharge4Basis, Helpers.GoldLoanChargeHelper.BasisAnnualDays);

            if (loanRate.GoldCharge1Rate < 0m || loanRate.GoldCharge2Rate < 0m || loanRate.GoldCharge3Rate < 0m || loanRate.GoldCharge4Rate < 0m)
            {
                return "सोने तारण इतर आकारणीचा दर (%) ऋण (Negative) असू शकत नाही.";
            }

            if (!loanRate.IsPenalInterestApplicable)
            {
                loanRate.OverdueInterestRate = 0m;
            }

            if (!loanRate.IsGoldCharge1Applicable) loanRate.GoldCharge1Rate = 0m;
            if (!loanRate.IsGoldCharge2Applicable) loanRate.GoldCharge2Rate = 0m;
            if (!loanRate.IsGoldCharge3Applicable) loanRate.GoldCharge3Rate = 0m;
            if (!loanRate.IsGoldCharge4Applicable) loanRate.GoldCharge4Rate = 0m;

            var slotsToCheck = new (int SlotNo, bool IsApplicable, int? LedgerId, decimal Rate)[]
            {
                (1, loanRate.IsGoldCharge1Applicable, loanRate.GoldCharge1LedgerID, loanRate.GoldCharge1Rate),
                (2, loanRate.IsGoldCharge2Applicable, loanRate.GoldCharge2LedgerID, loanRate.GoldCharge2Rate),
                (3, loanRate.IsGoldCharge3Applicable, loanRate.GoldCharge3LedgerID, loanRate.GoldCharge3Rate),
                (4, loanRate.IsGoldCharge4Applicable, loanRate.GoldCharge4LedgerID, loanRate.GoldCharge4Rate)
            };

            var ledgersToValidate = new List<(int ledgerId, string label)>();
            var usedActiveSlotLedgers = new HashSet<int>();

            foreach (var slot in slotsToCheck)
            {
                if (!slot.IsApplicable) continue;
                string label = $"सोने तारण इतर आकारणी क्र. {slot.SlotNo}";

                if (!slot.LedgerId.HasValue || slot.LedgerId.Value <= 0)
                {
                    return $"{label} लागू (☑️) केली असल्यास कृपया उत्पन्न लेजर खाते निवडणे अनिवार्य आहे.";
                }

                if (slot.Rate <= 0m || slot.Rate > 100m)
                {
                    return $"{label} लागू (☑️) केली असल्यास दर (%) ०.०१ ते १००% दरम्यान असणे अनिवार्य आहे.";
                }

                if (!usedActiveSlotLedgers.Add(slot.LedgerId.Value))
                {
                    return "सोने तारण इतर आकारणीमध्ये एकाच उत्पन्न लेजर खात्याची निवड दोन ओळींत करता येणार नाही. कृपया प्रत्येक आकारणीसाठी वेगळे उत्पन्न खाते निवडा.";
                }

                ledgersToValidate.Add((slot.LedgerId.Value, label));
            }

            if (loanRate.IsPenalInterestApplicable && loanRate.OverdueInterestRate > 0m &&
                loanRate.OverdueInterestLedgerID.HasValue && loanRate.OverdueInterestLedgerID.Value > 0)
            {
                ledgersToValidate.Add((loanRate.OverdueInterestLedgerID.Value, "थकीत / दंड व्याज"));
            }

            if (ledgersToValidate.Count > 0)
            {
                loanRateBeingValidatedLoanLedgerId = loanRate.LoanLedgerID ?? 0;
                loanRateBeingValidatedReceivableId = loanRate.ReceivableInterestLedgerID ?? 0;
                var blockedIds = await GetBlockedControlLedgerIdsAsync();
                var distinctIds = ledgersToValidate.Select(x => x.ledgerId).Distinct().ToList();
                var ledgerMap = await _context.Ledgers
                    .AsNoTracking()
                    .Include(l => l.AccountGroup)
                    .Where(l => distinctIds.Contains(l.LedgerID))
                    .ToDictionaryAsync(l => l.LedgerID);

                foreach (var (lid, label) in ledgersToValidate)
                {
                    ledgerMap.TryGetValue(lid, out var ledger);
                    if (!Helpers.GoldLoanChargeHelper.IsValidIncomeFeeLedger(ledger, blockedIds, label, out string err))
                    {
                        return err;
                    }
                }
            }

            return null;
        }

        private bool LoanRateExists(int id)
        {
            return _context.LoanRates.Any(e => e.LoanRateID == id);
        }
    }
}
