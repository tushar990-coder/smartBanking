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
    public class BranchesController : ControllerBase
    {
        private const string AllBranchesCacheKey = "master:branches:all";
        private const string HoAdminRoles = "SuperAdmin,Admin,Super Admin,SystemAdmin,HeadOffice,HO_Manager,HO Manager";
        private readonly AppDbContext _context;
        private readonly IMemoryCache? _cache;

        public BranchesController(AppDbContext context, IMemoryCache? cache = null)
        {
            _context = context;
            _cache = cache;
        }

        private void InvalidateBranchCache() => _cache?.Remove(AllBranchesCacheKey);

        private sealed class OnboardingResult
        {
            public bool CashLedgerCreated { get; set; }
            public bool IbtLedgerCreated { get; set; }
            public bool DayEndInitialized { get; set; }
            public DateTime? InitialBusinessDate { get; set; }
        }

        private async Task<OnboardingResult> EnsureBranchOnboardingAssetsAsync(Branch branch)
        {
            var result = new OnboardingResult();
            string cleanName = (branch.BranchName ?? string.Empty)
                .Replace("शाखा", "")
                .Replace("ब्रांच", "")
                .Replace("कार्यालय", "")
                .Trim();
            string branchCode = (branch.BranchCode ?? branch.BranchID.ToString()).Trim().ToUpperInvariant();

            // 1. Ensure Dedicated Cash-on-Hand Ledger (strictly excluding Bank ledgers)
            bool hasValidCashLedger = false;
            if (branch.DefaultCashLedgerID.HasValue && branch.DefaultCashLedgerID.Value > 0)
            {
                var currentCash = await _context.Ledgers
                    .AsNoTracking()
                    .Include(l => l.AccountGroup)
                    .FirstOrDefaultAsync(l => l.LedgerID == branch.DefaultCashLedgerID.Value && l.IsActive);
                hasValidCashLedger = currentCash != null && !BankLedgerHelper.IsBankLedger(currentCash);
            }

            if (!hasValidCashLedger)
            {
                var allActiveLedgers = await _context.Ledgers
                    .Include(l => l.AccountGroup)
                    .Where(l => l.IsActive)
                    .ToListAsync();

                var existingCash = allActiveLedgers.FirstOrDefault(l =>
                    !BankLedgerHelper.IsBankLedger(l) &&
                    ((!string.IsNullOrEmpty(cleanName) && l.LedgerName.Contains(cleanName)) ||
                     (!string.IsNullOrEmpty(branchCode) && (l.LedgerName.Contains(branchCode) || string.Equals(l.LedgerCode, $"CASH-{branchCode}", StringComparison.OrdinalIgnoreCase)))) &&
                    (l.LedgerName.Contains("रोख") || l.LedgerName.Contains("हात") || l.LedgerName.ToLowerInvariant().Contains("cash") || l.AccountType == "Cash In Hand"));

                if (existingCash != null)
                {
                    branch.DefaultCashLedgerID = existingCash.LedgerID;
                }
                else
                {
                    var allGroups = await _context.AccountGroups.AsNoTracking().ToListAsync();
                    var cashGroup = allGroups.FirstOrDefault(g =>
                        (g.GroupName.Contains("हातावरील") || g.GroupName.Contains("रोख") || (g.GroupNameEnglish ?? string.Empty).ToLowerInvariant().Contains("cash")) &&
                        !g.GroupName.Contains("बँक") &&
                        !(g.GroupNameEnglish ?? string.Empty).ToLowerInvariant().Contains("bank"))
                        ?? allGroups.FirstOrDefault(g => string.Equals(g.NatureOfGroup, "Assets", StringComparison.OrdinalIgnoreCase));

                    int cashGroupId = cashGroup?.GroupID ?? 31;
                    string cashLedgerName = branch.BranchName.Contains("शाखा")
                        ? $"हात शिल्लक {branch.BranchName}"
                        : $"हात शिल्लक {branch.BranchName} शाखा";

                    var newCashLedger = new Ledger
                    {
                        LedgerName = cashLedgerName,
                        LedgerNameEnglish = $"Cash In Hand - {branch.BranchName}",
                        LedgerCode = $"CASH-{branchCode}",
                        GroupID = cashGroupId,
                        OpeningBalance = 0m,
                        OpeningBalanceType = "Dr",
                        ReportType = "ताळेबंद",
                        AccountType = "Cash In Hand",
                        IsActive = true
                    };
                    _context.Ledgers.Add(newCashLedger);
                    await _context.SaveChangesAsync();
                    branch.DefaultCashLedgerID = newCashLedger.LedgerID;
                    result.CashLedgerCreated = true;
                }
            }

            // 2. Ensure Dedicated Inter-Branch Transfer (IBT) Ledger
            bool hasValidIbtLedger = false;
            if (branch.DefaultIbtLedgerID.HasValue && branch.DefaultIbtLedgerID.Value > 0)
            {
                hasValidIbtLedger = await _context.Ledgers
                    .AsNoTracking()
                    .AnyAsync(l => l.LedgerID == branch.DefaultIbtLedgerID.Value && l.IsActive);
            }

            if (!hasValidIbtLedger)
            {
                // Ensure Standard IBT Account Group & fallback ledger exist
                await IbtLedgerHelper.EnsureIbtLedgerProvisionedAsync(_context);

                var ibtGroup = await _context.AccountGroups
                    .AsNoTracking()
                    .FirstOrDefaultAsync(g => g.GroupCode == IbtLedgerHelper.StandardIbtGroupCode ||
                                              g.GroupName.Contains("आंतर-शाखा") ||
                                              (g.GroupNameEnglish ?? string.Empty).Contains("Inter-Branch"));

                string targetIbtCode = $"IBT-{branchCode}";
                var existingIbt = await _context.Ledgers
                    .FirstOrDefaultAsync(l => l.IsActive &&
                        (l.LedgerCode == targetIbtCode ||
                         ((l.LedgerName.Contains("आंतर-शाखा") || l.LedgerName.Contains("IBT") || l.LedgerName.Contains("Inter-Branch")) &&
                          ((!string.IsNullOrEmpty(cleanName) && l.LedgerName.Contains(cleanName)) ||
                           (!string.IsNullOrEmpty(branchCode) && l.LedgerName.Contains(branchCode))))));

                if (existingIbt != null)
                {
                    branch.DefaultIbtLedgerID = existingIbt.LedgerID;
                }
                else
                {
                    var fallbackGroupId = ibtGroup?.GroupID
                        ?? await _context.AccountGroups
                            .AsNoTracking()
                            .Where(g => g.NatureOfGroup == "Liabilities")
                            .Select(g => g.GroupID)
                            .FirstOrDefaultAsync();

                    var newIbtLedger = new Ledger
                    {
                        GroupID = fallbackGroupId > 0 ? fallbackGroupId : 1,
                        LedgerName = $"आंतर-शाखा खाते - {branch.BranchName}",
                        LedgerNameEnglish = $"Inter-Branch Transfer - {branch.BranchName}",
                        LedgerCode = targetIbtCode,
                        AccountType = "Nominal",
                        ReportType = "BalanceSheet",
                        OpeningBalance = 0m,
                        OpeningBalanceType = "Dr",
                        IsActive = true
                    };
                    _context.Ledgers.Add(newIbtLedger);
                    await _context.SaveChangesAsync();
                    branch.DefaultIbtLedgerID = newIbtLedger.LedgerID;
                    result.IbtLedgerCreated = true;
                }
            }

            // 3. Initialize open BranchDayEndStatus row so EOD/BOD works from Day 1
            bool hasAnyDayEndRow = await _context.BranchDayEndStatuses
                .AsNoTracking()
                .AnyAsync(d => d.BranchID == branch.BranchID);

            if (!hasAnyDayEndRow)
            {
                int hoBranchId = await _context.Branches
                    .AsNoTracking()
                    .Where(b => b.BranchType != null && b.BranchType.ToLower() == "headoffice")
                    .Select(b => b.BranchID)
                    .FirstOrDefaultAsync();
                if (hoBranchId <= 0) hoBranchId = 1;

                DateTime initialDate;
                var hoLastClosed = await _context.BranchDayEndStatuses
                    .AsNoTracking()
                    .Where(d => d.BranchID == hoBranchId && d.IsDayClosed && d.BusinessDate.Year >= 2000)
                    .OrderByDescending(d => d.BusinessDate)
                    .Select(d => (DateTime?)d.BusinessDate.Date)
                    .FirstOrDefaultAsync();

                var hoOldestOpen = await _context.BranchDayEndStatuses
                    .AsNoTracking()
                    .Where(d => d.BranchID == hoBranchId && !d.IsDayClosed && d.BusinessDate.Year >= 2000 &&
                                (!hoLastClosed.HasValue || d.BusinessDate.Date > hoLastClosed.Value))
                    .OrderBy(d => d.BusinessDate)
                    .Select(d => (DateTime?)d.BusinessDate.Date)
                    .FirstOrDefaultAsync();

                if (hoOldestOpen.HasValue)
                {
                    initialDate = hoOldestOpen.Value;
                }
                else if (hoLastClosed.HasValue)
                {
                    initialDate = hoLastClosed.Value.AddDays(1);
                }
                else
                {
                    var activeFy = await FinancialYearResolverHelper.ResolveActiveFinancialYearAsync(_context, DateTime.Today);
                    initialDate = activeFy != null && DateTime.Today < activeFy.StartDate.Date
                        ? activeFy.StartDate.Date
                        : DateTime.Today;
                }

                _context.BranchDayEndStatuses.Add(new BranchDayEndStatus
                {
                    BranchID = branch.BranchID,
                    BusinessDate = initialDate.Date,
                    IsDayClosed = false
                });
                result.DayEndInitialized = true;
                result.InitialBusinessDate = initialDate.Date;
            }

            await _context.SaveChangesAsync();
            return result;
        }

        private void LogBranchAudit(string action, Branch branch, string details)
        {
            int actorUserId = User?.GetUserId() ?? 0;
            string actorUsername = User?.GetUsername() ?? "Admin";

            _context.AuditLogs.Add(new AuditLog
            {
                UserID = actorUserId > 0 ? actorUserId : null,
                BranchID = branch.BranchID > 0 ? branch.BranchID : null,
                Username = actorUsername,
                Action = action,
                EntityName = "Branch",
                EntityID = branch.BranchID.ToString(),
                Details = details,
                Timestamp = DateTime.Now,
                Status = "Success"
            });
        }

        [HttpGet]
        [AllowAnonymous]
        public async Task<ActionResult<IEnumerable<Branch>>> GetBranches()
        {
            if (_cache != null && _cache.TryGetValue(AllBranchesCacheKey, out List<Branch>? cached) && cached != null)
            {
                return cached;
            }

            try
            {
                var branches = await _context.Branches
                    .AsNoTracking()
                    .Include(b => b.DefaultCashLedger)
                    .Include(b => b.DefaultIbtLedger)
                    .ToListAsync();

                if (branches.Count == 0)
                {
                    var defaultBranch = new Branch
                    {
                        BranchCode = "MAIN",
                        BranchName = "मुख्य शाखा (Main Branch)",
                        Address = "मुख्य कार्यालय",
                        IsActive = true
                    };
                    _context.Branches.Add(defaultBranch);
                    await _context.SaveChangesAsync();
                    branches.Add(defaultBranch);
                }

                _cache?.Set(AllBranchesCacheKey, branches, TimeSpan.FromMinutes(5));
                return branches;
            }
            catch
            {
                return Ok(new List<Branch>
                {
                    new Branch
                    {
                        BranchID = 1,
                        BranchCode = "MAIN",
                        BranchName = "मुख्य शाखा (Main Branch)",
                        Address = "मुख्य कार्यालय",
                        IsActive = true
                    }
                });
            }
        }

        [HttpGet("{id}")]
        public async Task<ActionResult<Branch>> GetBranch(int id)
        {
            var branch = await _context.Branches
                .AsNoTracking()
                .Include(b => b.DefaultCashLedger)
                .Include(b => b.DefaultIbtLedger)
                .FirstOrDefaultAsync(b => b.BranchID == id);

            if (branch == null)
            {
                return NotFound();
            }

            return branch;
        }

        [HttpPost]
        [Authorize(Roles = HoAdminRoles)]
        public async Task<ActionResult<Branch>> PostBranch(Branch branch)
        {
            if (string.IsNullOrWhiteSpace(branch.BranchCode))
            {
                return BadRequest("शाखा कोड प्रविष्ट करणे अनिवार्य आहे.");
            }

            if (string.IsNullOrWhiteSpace(branch.BranchName))
            {
                return BadRequest("शाखेचे नाव प्रविष्ट करणे अनिवार्य आहे.");
            }

            // Check duplicate branch code
            var codeExists = await _context.Branches.AnyAsync(b => b.BranchCode.ToLower() == branch.BranchCode.Trim().ToLower());
            if (codeExists)
            {
                return BadRequest($"'{branch.BranchCode}' हा शाखा कोड आधीच वापरलेला आहे. कृपया दुसरा नवीन कोड प्रविष्ट करा.");
            }

            // Check single Head Office constraint
            if (string.Equals(branch.BranchType, "HeadOffice", StringComparison.OrdinalIgnoreCase))
            {
                var existingHo = await _context.Branches.AnyAsync(b => b.IsActive && b.BranchType != null && b.BranchType.ToLower() == "headoffice");
                if (existingHo)
                {
                    return BadRequest("सिस्टीममध्ये फक्त एकच मुख्य कार्यालय (Head Office) असू शकते.");
                }
            }

            branch.BranchCode = branch.BranchCode.Trim().ToUpper();
            branch.BranchName = branch.BranchName.Trim();

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                _context.Branches.Add(branch);
                await _context.SaveChangesAsync();

                var onboarding = await EnsureBranchOnboardingAssetsAsync(branch);
                LogBranchAudit(
                    "BRANCH_CREATE",
                    branch,
                    $"Created branch '{branch.BranchName}' ({branch.BranchCode}). CashLedgerID={branch.DefaultCashLedgerID} (new={onboarding.CashLedgerCreated}), IbtLedgerID={branch.DefaultIbtLedgerID} (new={onboarding.IbtLedgerCreated}), DayEndInit={onboarding.DayEndInitialized} ({onboarding.InitialBusinessDate:yyyy-MM-dd})");
                await _context.SaveChangesAsync();

                await transaction.CommitAsync();
                InvalidateBranchCache();

                return Ok(branch);
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, $"नवीन शाखा तयार करताना तांत्रिक त्रुटी आली: {ex.Message}");
            }
        }

        [HttpPost("{id}/ensure-onboarding")]
        [Authorize(Roles = HoAdminRoles)]
        public async Task<IActionResult> EnsureBranchOnboarding(int id)
        {
            var branch = await _context.Branches.FirstOrDefaultAsync(b => b.BranchID == id);
            if (branch == null)
            {
                return NotFound(new { message = "शाखा सापडली नाही." });
            }

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var onboarding = await EnsureBranchOnboardingAssetsAsync(branch);
                LogBranchAudit(
                    "BRANCH_ONBOARDING_SYNC",
                    branch,
                    $"Ensured onboarding for '{branch.BranchName}' ({branch.BranchCode}). CashCreated={onboarding.CashLedgerCreated}, IbtCreated={onboarding.IbtLedgerCreated}, DayEndInit={onboarding.DayEndInitialized}");
                await _context.SaveChangesAsync();
                await transaction.CommitAsync();
                InvalidateBranchCache();

                return Ok(new
                {
                    branchId = branch.BranchID,
                    branchName = branch.BranchName,
                    defaultCashLedgerId = branch.DefaultCashLedgerID,
                    defaultIbtLedgerId = branch.DefaultIbtLedgerID,
                    cashLedgerCreated = onboarding.CashLedgerCreated,
                    ibtLedgerCreated = onboarding.IbtLedgerCreated,
                    dayEndInitialized = onboarding.DayEndInitialized,
                    initialBusinessDate = onboarding.InitialBusinessDate,
                    message = $"शाखा '{branch.BranchName}' चे ऑनबोर्डिंग (Cash Ledger, IBT Ledger, EOD Status) यशस्वीरीत्या अद्ययावत केले."
                });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, new { message = $"शाखा ऑनबोर्डिंग पूर्ण करताना त्रुटी आली: {ex.Message}" });
            }
        }

        [HttpPut("{id}")]
        [Authorize(Roles = HoAdminRoles)]
        public async Task<IActionResult> PutBranch(int id, Branch branch)
        {
            if (id != branch.BranchID)
            {
                return BadRequest("अवैध शाखा ID.");
            }

            if (string.IsNullOrWhiteSpace(branch.BranchCode))
            {
                return BadRequest("शाखा कोड प्रविष्ट करणे अनिवार्य आहे.");
            }

            if (string.IsNullOrWhiteSpace(branch.BranchName))
            {
                return BadRequest("शाखेचे नाव प्रविष्ट करणे अनिवार्य आहे.");
            }

            // Check duplicate branch code for other branches
            var codeExists = await _context.Branches.AnyAsync(b => b.BranchID != id && b.BranchCode.ToLower() == branch.BranchCode.Trim().ToLower());
            if (codeExists)
            {
                return BadRequest($"'{branch.BranchCode}' हा शाखा कोड आधीच वापरलेला आहे. कृपया दुसरा नवीन कोड प्रविष्ट करा.");
            }

            // Check single Head Office constraint
            if (string.Equals(branch.BranchType, "HeadOffice", StringComparison.OrdinalIgnoreCase))
            {
                var existingHo = await _context.Branches.AnyAsync(b => b.BranchID != id && b.IsActive && b.BranchType != null && b.BranchType.ToLower() == "headoffice");
                if (existingHo)
                {
                    return BadRequest("सिस्टीममध्ये फक्त एकच मुख्य कार्यालय (Head Office) असू शकते.");
                }
            }

            branch.BranchCode = branch.BranchCode.Trim().ToUpper();
            branch.BranchName = branch.BranchName.Trim();

            _context.Entry(branch).State = EntityState.Modified;

            try
            {
                LogBranchAudit("BRANCH_UPDATE", branch, $"Updated branch '{branch.BranchName}' ({branch.BranchCode}), Active={branch.IsActive}, CashLedgerID={branch.DefaultCashLedgerID}, IbtLedgerID={branch.DefaultIbtLedgerID}");
                await _context.SaveChangesAsync();
            }
            catch (DbUpdateConcurrencyException)
            {
                if (!BranchExists(id))
                {
                    return NotFound();
                }
                else
                {
                    throw;
                }
            }

            InvalidateBranchCache();
            return Ok(branch);
        }

        [HttpDelete("{id}")]
        [Authorize(Roles = HoAdminRoles)]
        public async Task<IActionResult> DeleteBranch(int id)
        {
            var branch = await _context.Branches.FindAsync(id);
            if (branch == null)
            {
                return NotFound();
            }

            if (string.Equals(branch.BranchType, "HeadOffice", StringComparison.OrdinalIgnoreCase) || branch.BranchID == 1)
            {
                return BadRequest("मुख्य कार्यालय (Head Office) डिलीट करता येणार नाही. ही सिस्टीमची मुख्य शाखा आहे.");
            }

            // Core Banking Rule: Do not delete branch with mapped data
            var hasCustomers = await _context.Customers.AnyAsync(c => c.BranchID == id);
            var hasMembers = await _context.Members.AnyAsync(m => m.BranchID == id);
            var hasSavings = await _context.SavingAccountMasters.AnyAsync(s => s.BranchID == id);
            var hasLoans = await _context.LoanAccounts.AnyAsync(l => l.BranchID == id);
            var hasFds = await _context.FdAccounts.AnyAsync(f => f.BranchID == id);
            var hasRds = await _context.RdAccounts.AnyAsync(r => r.BranchID == id);
            var hasPigmy = await _context.PigmyAccounts.AnyAsync(p => p.BranchID == id);
            var hasVouchers = await _context.Vouchers.AnyAsync(v => v.BranchID == id);
            var hasUsers = await _context.Users.AnyAsync(u => u.DefaultBranchID == id);

            if (hasCustomers || hasMembers || hasSavings || hasLoans || hasFds || hasRds || hasPigmy || hasVouchers || hasUsers)
            {
                return BadRequest("या शाखेमध्ये ग्राहक, सभासद, ठेवी, कर्जे, व्हाउचर्स किंवा वापरकर्ते उपलब्ध असल्यामुळे ही शाखा डिलीट करता येणार नाही.");
            }

            string deletedName = branch.BranchName;
            string deletedCode = branch.BranchCode;
            _context.Branches.Remove(branch);
            LogBranchAudit("BRANCH_DELETE", branch, $"Deleted empty branch '{deletedName}' ({deletedCode}).");
            await _context.SaveChangesAsync();
            InvalidateBranchCache();

            return NoContent();
        }

        private bool BranchExists(int id)
        {
            return _context.Branches.Any(e => e.BranchID == id);
        }
    }
}
