using System;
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
using Bhisi.Api.Filters;

namespace Bhisi.Api.Controllers
{
    [Route("api/[controller]")]
    [ApiController]
    [Authorize]
    [EnforceBranchScope]
    public class MemberOpeningBalancesController : ControllerBase
    {
        private readonly AppDbContext _context;

        public MemberOpeningBalancesController(AppDbContext context)
        {
            _context = context;
        }

        // GET: api/MemberOpeningBalances
        [HttpGet]
        public async Task<ActionResult<IEnumerable<MemberOpeningBalance>>> GetMemberOpeningBalances([FromQuery] int? branchId = null)
        {
            int? effBranch = User.ResolveOptionalBranchId(branchId > 0 ? branchId : null);
            var query = _context.MemberOpeningBalances
                                 .Include(m => m.Member)
                                 .Include(m => m.Customer)
                                 .Include(m => m.Ledger)
                                 .AsQueryable();

            if (effBranch.HasValue && effBranch.Value > 0)
            {
                query = query.Where(m =>
                    (m.Member != null && m.Member.BranchID == effBranch.Value) ||
                    (m.Customer != null && m.Customer.BranchID == effBranch.Value));
            }

            return await query.ToListAsync();
        }

        // GET: api/MemberOpeningBalances/5
        [HttpGet("{id}")]
        public async Task<ActionResult<MemberOpeningBalance>> GetMemberOpeningBalance(int id)
        {
            var memberOpeningBalance = await _context.MemberOpeningBalances
                                                     .Include(m => m.Member)
                                                     .Include(m => m.Customer)
                                                     .Include(m => m.Ledger)
                                                     .FirstOrDefaultAsync(m => m.MemberOpeningBalanceID == id);

            if (memberOpeningBalance == null)
            {
                return NotFound();
            }

            int recordBranch = memberOpeningBalance.Member?.BranchID ?? memberOpeningBalance.Customer?.BranchID ?? 0;
            if (recordBranch > 0 && !User.CanAccessBranch(recordBranch)) return Forbid();

            return memberOpeningBalance;
        }

        // PUT: api/MemberOpeningBalances/5
        [HttpPut("{id}")]
        [MigrationLockFilter]
        public async Task<IActionResult> PutMemberOpeningBalance(int id, MemberOpeningBalance memberOpeningBalance)
        {
            string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
            if (lockError != null) return Conflict(new { message = lockError });

            if (id != memberOpeningBalance.MemberOpeningBalanceID)
            {
                return BadRequest();
            }

            var existingRecord = await _context.MemberOpeningBalances
                .Include(m => m.Member)
                .Include(m => m.Customer)
                .FirstOrDefaultAsync(m => m.MemberOpeningBalanceID == id);
            if (existingRecord == null)
            {
                return NotFound();
            }
            int existingBranch = existingRecord.Member?.BranchID ?? existingRecord.Customer?.BranchID ?? 0;
            if (existingBranch > 0 && !User.CanAccessBranch(existingBranch)) return Forbid();

            Member? mem = null;
            if (memberOpeningBalance.CustomerID.HasValue && memberOpeningBalance.CustomerID.Value > 0)
            {
                existingRecord.CustomerID = memberOpeningBalance.CustomerID.Value;
                mem = await _context.Members.FirstOrDefaultAsync(m => m.CustomerID == memberOpeningBalance.CustomerID.Value);
            }
            
            if (mem == null && memberOpeningBalance.MemberID > 0)
            {
                mem = await _context.Members.Include(m => m.Customer).FirstOrDefaultAsync(m => m.MemberID == memberOpeningBalance.MemberID);
                if (mem != null && mem.CustomerID.HasValue)
                {
                    existingRecord.CustomerID = mem.CustomerID.Value;
                }
                else
                {
                    // Check if MemberID was passed as CustomerID
                    var cust = await _context.Customers.FindAsync(memberOpeningBalance.MemberID);
                    if (cust != null)
                    {
                        existingRecord.CustomerID = cust.CustomerID;
                        mem = await _context.Members.FirstOrDefaultAsync(m => m.CustomerID == cust.CustomerID);
                    }
                }
            }
            if (mem != null) existingRecord.MemberID = mem.MemberID;

            existingRecord.LedgerID = memberOpeningBalance.LedgerID;
            existingRecord.Amount = memberOpeningBalance.Amount;
            existingRecord.BalanceType = memberOpeningBalance.BalanceType;
            existingRecord.UpdatedBy = memberOpeningBalance.UpdatedBy ?? 1;
            existingRecord.UpdatedOn = DateTime.Now;

            try
            {
                await _context.SaveChangesAsync();
                await UpdateLedgerOpeningBalance(memberOpeningBalance.LedgerID);
            }
            catch (DbUpdateConcurrencyException)
            {
                if (!MemberOpeningBalanceExists(id))
                {
                    return NotFound();
                }
                else
                {
                    throw;
                }
            }

            return NoContent();
        }

        // POST: api/MemberOpeningBalances
        [HttpPost]
        [MigrationLockFilter]
        public async Task<ActionResult<MemberOpeningBalance>> PostMemberOpeningBalance(MemberOpeningBalance memberOpeningBalance)
        {
            string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
            if (lockError != null) return Conflict(new { message = lockError });

            Member? mem = null;
            if (memberOpeningBalance.CustomerID.HasValue && memberOpeningBalance.CustomerID.Value > 0)
            {
                mem = await _context.Members.FirstOrDefaultAsync(m => m.CustomerID == memberOpeningBalance.CustomerID.Value);
            }

            if (mem == null && memberOpeningBalance.MemberID > 0)
            {
                mem = await _context.Members.Include(m => m.Customer).FirstOrDefaultAsync(m => m.MemberID == memberOpeningBalance.MemberID);
                if (mem != null && mem.CustomerID.HasValue)
                {
                    memberOpeningBalance.CustomerID = mem.CustomerID.Value;
                }
                else
                {
                    // Check if passed MemberID is actually CustomerID
                    var cust = await _context.Customers.FindAsync(memberOpeningBalance.MemberID);
                    if (cust != null)
                    {
                        memberOpeningBalance.CustomerID = cust.CustomerID;
                        mem = await _context.Members.FirstOrDefaultAsync(m => m.CustomerID == cust.CustomerID);
                    }
                }
            }
            if (mem != null) memberOpeningBalance.MemberID = mem.MemberID;
            int targetBranch = mem?.BranchID ?? 0;
            if (targetBranch == 0 && memberOpeningBalance.CustomerID.HasValue && memberOpeningBalance.CustomerID.Value > 0)
            {
                targetBranch = await _context.Customers
                    .Where(c => c.CustomerID == memberOpeningBalance.CustomerID.Value)
                    .Select(c => c.BranchID)
                    .FirstOrDefaultAsync();
            }
            if (targetBranch > 0 && !User.CanAccessBranch(targetBranch)) return Forbid();

            memberOpeningBalance.CreatedOn = DateTime.Now;
            _context.MemberOpeningBalances.Add(memberOpeningBalance);
            await _context.SaveChangesAsync();

            await UpdateLedgerOpeningBalance(memberOpeningBalance.LedgerID);

            return CreatedAtAction("GetMemberOpeningBalance", new { id = memberOpeningBalance.MemberOpeningBalanceID }, memberOpeningBalance);
        }

        // DELETE: api/MemberOpeningBalances/5
        [HttpDelete("{id}")]
        [MigrationLockFilter]
        public async Task<IActionResult> DeleteMemberOpeningBalance(int id)
        {
            string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
            if (lockError != null) return Conflict(new { message = lockError });

            var memberOpeningBalance = await _context.MemberOpeningBalances
                .Include(m => m.Member)
                .Include(m => m.Customer)
                .FirstOrDefaultAsync(m => m.MemberOpeningBalanceID == id);
            if (memberOpeningBalance == null)
            {
                return NotFound();
            }
            int recordBranch = memberOpeningBalance.Member?.BranchID ?? memberOpeningBalance.Customer?.BranchID ?? 0;
            if (recordBranch > 0 && !User.CanAccessBranch(recordBranch)) return Forbid();

            int ledgerId = memberOpeningBalance.LedgerID;
            _context.MemberOpeningBalances.Remove(memberOpeningBalance);
            await _context.SaveChangesAsync();

            await UpdateLedgerOpeningBalance(ledgerId);

            return NoContent();
        }

        private bool MemberOpeningBalanceExists(int id)
        {
            return _context.MemberOpeningBalances.Any(e => e.MemberOpeningBalanceID == id);
        }

        private async Task UpdateLedgerOpeningBalance(int ledgerId)
        {
            await Helpers.BranchLedgerBalanceHelper.SyncMemberOpeningBalancesToBranchAsync(
                _context, new[] { ledgerId }, "सभासद सुरुवातीची शिल्लक सिंक");
            await _context.SaveChangesAsync();
        }

        [HttpGet("SyncAllLedgers")]
        public async Task<IActionResult> SyncAllLedgers()
        {
            if (!User.IsHeadOfficeAdmin()) return Forbid();
            string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
            if (lockError != null) return Conflict(new { message = lockError });

            var distinctLedgerIds = await _context.MemberOpeningBalances
                .AsNoTracking()
                .Select(m => m.LedgerID)
                .Distinct()
                .ToListAsync();

            await Helpers.BranchLedgerBalanceHelper.SyncMemberOpeningBalancesToBranchAsync(
                _context, distinctLedgerIds, "सभासद सुरुवातीची शिल्लक एकत्रित सिंक");
            await _context.SaveChangesAsync();
            return Ok(new { message = "All branch ledger opening balances synced with member opening balances." });
        }
    }
}
