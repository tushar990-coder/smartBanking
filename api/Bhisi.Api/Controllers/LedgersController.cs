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
    [Microsoft.AspNetCore.Authorization.Authorize]
    public class LedgersController : ControllerBase
    {
        private const string AllLedgersCacheKey = "master:ledgers:all";
        private readonly AppDbContext _context;
        private readonly IMemoryCache? _cache;

        public LedgersController(AppDbContext context, IMemoryCache? cache = null)
        {
            _context = context;
            _cache = cache;
        }

        private void InvalidateLedgerListCache() => _cache?.Remove(AllLedgersCacheKey);

        // GET: api/Ledgers/NextId
        [HttpGet("NextId")]
        public async Task<ActionResult<object>> GetNextLedgerId()
        {
            var maxId = await _context.Ledgers.MaxAsync(l => (int?)l.LedgerID) ?? 0;

            if (_context.Database.IsSqlServer())
            {
                try
                {
                    await _context.Database.ExecuteSqlInterpolatedAsync($"DBCC CHECKIDENT ('[dbo].[Ledgers]', RESEED, {maxId})");
                }
                catch { }
            }

            return Ok(new { nextLedgerId = maxId + 1 });
        }

        // GET: api/Ledgers
        [HttpGet]
        public async Task<ActionResult<IEnumerable<Ledger>>> GetLedgers()
        {
            if (_cache != null && _cache.TryGetValue(AllLedgersCacheKey, out List<Ledger>? cached) && cached != null)
            {
                return cached;
            }

            var ledgers = await _context.Ledgers
                .AsNoTracking()
                .Include(l => l.AccountGroup)
                .ToListAsync();

            _cache?.Set(AllLedgersCacheKey, ledgers, TimeSpan.FromMinutes(5));
            return ledgers;
        }

        // GET: api/Ledgers/5
        [HttpGet("{id}")]
        public async Task<ActionResult<Ledger>> GetLedger(int id)
        {
            var ledger = await _context.Ledgers
                .AsNoTracking()
                .Include(l => l.AccountGroup)
                .FirstOrDefaultAsync(l => l.LedgerID == id);

            if (ledger == null)
            {
                return NotFound();
            }

            return ledger;
        }

        // GET: api/Ledgers/5/info
        [HttpGet("{id}/info")]
        public async Task<ActionResult<object>> GetLedgerInfo(
            int id,
            [FromQuery] int? branchId = null,
            [FromQuery] DateTime? asOfDate = null)
        {
            var ledger = await _context.Ledgers.FindAsync(id);
            if (ledger == null) return NotFound();

            int? requestedBranch = branchId.HasValue && branchId.Value > 0 ? branchId : null;
            int? scopedBranch = User?.Identity?.IsAuthenticated == true
                ? User.ResolveOptionalBranchId(requestedBranch)
                : requestedBranch;

            DateTime effectiveAsOfDate = (asOfDate ?? DateTime.Today).Date;
            // IMPORTANT: pass branchId as named argument (3rd positional param is explicitFinancialYearId!)
            var baseline = await FinancialYearBaselineHelper.ResolveBaselineAsync(
                _context,
                effectiveAsOfDate,
                branchId: scopedBranch);
            var obMap = await BranchLedgerBalanceHelper.GetOpeningBalanceMapAsync(
                _context,
                scopedBranch,
                baseline.BaselineFinancialYearId > 0 ? baseline.BaselineFinancialYearId : null,
                effectiveAsOfDate,
                baseline);

            // 1. Calculate Balance using BranchLedgerOpeningBalances + FY baseline + Approved vouchers
            //    Compute both as-of effectiveAsOfDate (matching Daybook/GL) and latest overall balance in one query.
            var vdQuery = _context.VoucherDetails
                .AsNoTracking()
                .Where(vd => vd.LedgerID == id
                    && vd.Voucher != null
                    && vd.Voucher.Status == "Approved");

            if (baseline.BaselineStartDate.HasValue)
            {
                DateTime startDate = baseline.BaselineStartDate.Value.Date;
                vdQuery = vdQuery.Where(vd => vd.Voucher!.VoucherDate.Date >= startDate);
            }

            if (scopedBranch.HasValue)
            {
                int bId = scopedBranch.Value;
                vdQuery = vdQuery.Where(vd => vd.Voucher!.BranchID == bId);
            }

            var allVds = await vdQuery
                .Select(vd => new
                {
                    vd.DrCr,
                    vd.Amount,
                    VoucherDate = vd.Voucher!.VoucherDate.Date
                })
                .ToListAsync();

            var obEntry = obMap.TryGetValue(id, out var ob) ? ob : (Dr: 0m, Cr: 0m);

            var asOfVds = allVds.Where(vd => vd.VoucherDate <= effectiveAsOfDate).ToList();
            decimal totalDr = asOfVds.Where(vd => vd.DrCr == "Dr").Sum(vd => vd.Amount);
            decimal totalCr = asOfVds.Where(vd => vd.DrCr == "Cr").Sum(vd => vd.Amount);
            decimal drBal = obEntry.Dr + totalDr;
            decimal crBal = obEntry.Cr + totalCr;

            decimal netBalance = 0;
            string balType = "";
            if (drBal > crBal) { netBalance = drBal - crBal; balType = "Dr"; }
            else if (crBal > drBal) { netBalance = crBal - drBal; balType = "Cr"; }

            bool hasFutureVouchers = allVds.Any(vd => vd.VoucherDate > effectiveAsOfDate);
            decimal latestDr = allVds.Where(vd => vd.DrCr == "Dr").Sum(vd => vd.Amount);
            decimal latestCr = allVds.Where(vd => vd.DrCr == "Cr").Sum(vd => vd.Amount);
            decimal latestDrBal = obEntry.Dr + latestDr;
            decimal latestCrBal = obEntry.Cr + latestCr;

            decimal latestNetBalance = 0;
            string latestBalType = "";
            if (latestDrBal > latestCrBal) { latestNetBalance = latestDrBal - latestCrBal; latestBalType = "Dr"; }
            else if (latestCrBal > latestDrBal) { latestNetBalance = latestCrBal - latestDrBal; latestBalType = "Cr"; }

            // 2. Compute Path (Flow)
            var groups = await _context.AccountGroups.ToListAsync();
            var currentGroup = groups.FirstOrDefault(g => g.GroupID == ledger.GroupID);
            
            var path = new List<string>();
            path.Add(ledger.LedgerName);

            string nature = currentGroup?.NatureOfGroup ?? "";
            string primaryReport = (nature == "Assets" || nature == "Liabilities") ? "ताळेबंद" : "नफातोटा पत्रक";
            string side = "";
            if (nature == "Assets") side = "Dr";
            else if (nature == "Liabilities") side = "Cr";
            else if (nature == "Expenses") side = "Dr";
            else if (nature == "Income") side = "Cr";

            while (currentGroup != null)
            {
                path.Insert(0, currentGroup.GroupName);
                if (currentGroup.ParentGroupID.HasValue)
                    currentGroup = groups.FirstOrDefault(g => g.GroupID == currentGroup.ParentGroupID.Value);
                else
                    break;
            }
            
            if (!string.IsNullOrEmpty(side)) path.Insert(0, side);
            if (!string.IsNullOrEmpty(primaryReport)) path.Insert(0, primaryReport);

            string flowPath = string.Join(" ➔ ", path);

            return new {
                Balance = netBalance,
                BalanceType = balType,
                AsOfDate = effectiveAsOfDate.ToString("yyyy-MM-dd"),
                LatestBalance = latestNetBalance,
                LatestBalanceType = latestBalType,
                HasFutureVouchers = hasFutureVouchers,
                Path = flowPath
            };
        }

        // POST: api/Ledgers
        [HttpPost]
        [Microsoft.AspNetCore.Authorization.Authorize(Roles = "SuperAdmin,Admin,Super Admin,SystemAdmin,HeadOffice,HO_Manager,HO Manager")]
        public async Task<ActionResult<Ledger>> PostLedger(Ledger ledger)
        {
            ledger.AccountGroup = null; // Prevent creating new group
            ledger.OpeningBalance = 0m; // Global OB deprecated; use BranchLedgerOpeningBalances
            if (string.IsNullOrEmpty(ledger.OpeningBalanceType))
            {
                ledger.OpeningBalanceType = "Dr";
            }

            if (string.IsNullOrWhiteSpace(ledger.LedgerName))
            {
                return BadRequest("खात्याचे नाव प्रविष्ट करणे अनिवार्य आहे.");
            }

            ledger.LedgerName = ledger.LedgerName.Trim();
            if (!string.IsNullOrWhiteSpace(ledger.LedgerNameEnglish))
            {
                ledger.LedgerNameEnglish = ledger.LedgerNameEnglish.Trim();
            }

            // Verify GroupID exists, or auto-recover if AccountGroups is empty
            var groupExists = await _context.AccountGroups.AnyAsync(g => g.GroupID == ledger.GroupID);
            if (!groupExists)
            {
                var firstGroup = await _context.AccountGroups.FirstOrDefaultAsync();
                if (firstGroup != null)
                {
                    ledger.GroupID = firstGroup.GroupID;
                }
                else
                {
                    var newGroup = new AccountGroup
                    {
                        GroupName = "सामान्य खाते गट (General Group)",
                        NatureOfGroup = "Assets",
                        IsActive = true
                    };
                    _context.AccountGroups.Add(newGroup);
                    await _context.SaveChangesAsync();
                    ledger.GroupID = newGroup.GroupID;
                }
            }

            try
            {
                if (_context.Database.IsSqlServer())
                {
                    try
                    {
                        var maxId = await _context.Ledgers.MaxAsync(l => (int?)l.LedgerID) ?? 0;
                        await _context.Database.ExecuteSqlInterpolatedAsync($"DBCC CHECKIDENT ('[dbo].[Ledgers]', RESEED, {maxId})");
                    }
                    catch { }
                }

                if (ledger.LedgerID <= 0)
                {
                    _context.Ledgers.Add(ledger);
                    await _context.SaveChangesAsync();
                }
                else
                {
                    if (await _context.Ledgers.AnyAsync(l => l.LedgerID == ledger.LedgerID))
                    {
                        return BadRequest($"खाते क्रमांक {ledger.LedgerID} आधीपासून अस्तित्वात आहे.");
                    }

                    if (_context.Database.IsSqlServer())
                    {
                        using var transaction = await _context.Database.BeginTransactionAsync();
                        try
                        {
                            await _context.Database.ExecuteSqlRawAsync("SET IDENTITY_INSERT [dbo].[Ledgers] ON");
                            await _context.Database.ExecuteSqlRawAsync(
                                @"INSERT INTO [dbo].[Ledgers] ([LedgerID], [LedgerName], [LedgerNameEnglish], [GroupID], [OpeningBalance], [OpeningBalanceType], [ReportType], [AccountType], [ExcludeFromRule35Swanidhi], [IsActive])
                                  VALUES ({0}, {1}, {2}, {3}, {4}, {5}, {6}, {7}, {8}, {9})",
                                ledger.LedgerID,
                                ledger.LedgerName,
                                ledger.LedgerNameEnglish ?? (object)DBNull.Value,
                                ledger.GroupID,
                                ledger.OpeningBalance,
                                ledger.OpeningBalanceType ?? "Dr",
                                ledger.ReportType ?? (object)DBNull.Value,
                                ledger.AccountType ?? (object)DBNull.Value,
                                ledger.ExcludeFromRule35Swanidhi,
                                ledger.IsActive
                            );
                            await _context.Database.ExecuteSqlRawAsync("SET IDENTITY_INSERT [dbo].[Ledgers] OFF");
                            await transaction.CommitAsync();
                        }
                        catch (Exception)
                        {
                            await transaction.RollbackAsync();
                            ledger.LedgerID = 0;
                            _context.Ledgers.Add(ledger);
                            await _context.SaveChangesAsync();
                        }
                    }
                    else
                    {
                        _context.Ledgers.Add(ledger);
                        await _context.SaveChangesAsync();
                    }
                }

                if (_context.Database.IsSqlServer())
                {
                    try
                    {
                        var curMax = await _context.Ledgers.MaxAsync(l => (int?)l.LedgerID) ?? 0;
                        await _context.Database.ExecuteSqlInterpolatedAsync($"DBCC CHECKIDENT ('[dbo].[Ledgers]', RESEED, {curMax})");
                    }
                    catch { }
                }

                InvalidateLedgerListCache();
                LoanCollectionsController.InvalidateFeeLedgerCache(_cache);
                return CreatedAtAction(nameof(GetLedger), new { id = ledger.LedgerID }, ledger);
            }
            catch (Exception ex)
            {
                return BadRequest($"खाते माहिती जतन करताना त्रुटी आली: {ex.InnerException?.Message ?? ex.Message}");
            }
        }

        // PUT: api/Ledgers/5
        [HttpPut("{id}")]
        [Microsoft.AspNetCore.Authorization.Authorize(Roles = "SuperAdmin,Admin,Super Admin,SystemAdmin,HeadOffice,HO_Manager,HO Manager")]
        public async Task<IActionResult> PutLedger(int id, Ledger ledger)
        {
            if (id != ledger.LedgerID)
            {
                return BadRequest("अवैध खाते क्रमांक.");
            }

            if (string.IsNullOrWhiteSpace(ledger.LedgerName))
            {
                return BadRequest("खात्याचे नाव प्रविष्ट करणे अनिवार्य आहे.");
            }

            ledger.LedgerName = ledger.LedgerName.Trim();
            if (!string.IsNullOrWhiteSpace(ledger.LedgerNameEnglish))
            {
                ledger.LedgerNameEnglish = ledger.LedgerNameEnglish.Trim();
            }

            ledger.AccountGroup = null;
            var existing = await _context.Ledgers.FirstOrDefaultAsync(l => l.LedgerID == id);
            if (existing == null)
            {
                return NotFound();
            }

            existing.LedgerName = ledger.LedgerName;
            existing.LedgerNameEnglish = ledger.LedgerNameEnglish;
            existing.GroupID = ledger.GroupID;
            existing.ReportType = ledger.ReportType;
            existing.AccountType = ledger.AccountType;
            existing.IsActive = ledger.IsActive;
            if (!string.IsNullOrWhiteSpace(ledger.LedgerCode))
            {
                existing.LedgerCode = ledger.LedgerCode;
            }
            if (ledger.LegacyLedgerId.HasValue)
            {
                existing.LegacyLedgerId = ledger.LegacyLedgerId;
            }

            try
            {
                await _context.SaveChangesAsync();
            }
            catch (DbUpdateConcurrencyException)
            {
                if (!LedgerExists(id))
                {
                    return NotFound();
                }
                else
                {
                    throw;
                }
            }

            InvalidateLedgerListCache();
            LoanCollectionsController.InvalidateFeeLedgerCache(_cache);
            return NoContent();
        }

        // DELETE: api/Ledgers/5
        [HttpDelete("{id}")]
        [Microsoft.AspNetCore.Authorization.Authorize(Roles = "SuperAdmin,Admin,Super Admin,SystemAdmin,HeadOffice,HO_Manager,HO Manager")]
        public async Task<IActionResult> DeleteLedger(int id)
        {
            var ledger = await _context.Ledgers.FindAsync(id);
            if (ledger == null)
            {
                return NotFound();
            }

            // 1. Check if it has any vouchers created under it
            var hasVouchers = await _context.VoucherDetails.AnyAsync(v => v.LedgerID == id);
            if (hasVouchers)
            {
                return BadRequest("या खात्यावर व्हाउचर्स (Voucher नोंदी / व्यवहार) नोंदवलेले असल्यामुळे हे खाते डिलीट करता येत नाही. खात्याचा वापर थांबवण्यासाठी तुम्ही हे खाते 'निष्क्रिय (Inactive)' करू शकता किंवा संबंधित व्हाउचर्स हटवा.");
            }

            try
            {
                _context.Ledgers.Remove(ledger);
                await _context.SaveChangesAsync();
                InvalidateLedgerListCache();
                LoanCollectionsController.InvalidateFeeLedgerCache(_cache);

                if (_context.Database.IsSqlServer())
                {
                    try
                    {
                        var newMaxId = await _context.Ledgers.MaxAsync(l => (int?)l.LedgerID) ?? 0;
                        await _context.Database.ExecuteSqlInterpolatedAsync($"DBCC CHECKIDENT ('[dbo].[Ledgers]', RESEED, {newMaxId})");
                    }
                    catch { }
                }

                InvalidateLedgerListCache();
                LoanCollectionsController.InvalidateFeeLedgerCache(_cache);
                return NoContent();
            }
            catch (DbUpdateException)
            {
                return BadRequest("या खात्याशी संबंधित व्हाउचर्स, योजना किंवा इतर नोंदी जोडलेल्या असल्यामुळे हे खाते डिलीट करता येत नाही. खात्याचा वापर थांबवण्यासाठी हे खाते 'निष्क्रिय (Inactive)' करा.");
            }
            catch (Exception ex)
            {
                return BadRequest("खाते डिलीट करताना त्रुटी आली: " + ex.Message);
            }
        }

        private bool LedgerExists(int id)
        {
            return _context.Ledgers.Any(e => e.LedgerID == id);
        }
    }
}
