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
    public class CustomerOpeningBalancesController : ControllerBase
    {
        private readonly AppDbContext _context;

        public CustomerOpeningBalancesController(AppDbContext context)
        {
            _context = context;
        }

        // GET: api/CustomerOpeningBalances
        [HttpGet]
        public async Task<ActionResult<IEnumerable<CustomerOpeningBalance>>> GetCustomerOpeningBalances([FromQuery] string? sourceModule = "CustomerOpeningBalance")
        {
            var query = _context.CustomerOpeningBalances
                                 .Include(c => c.Customer)
                                 .Include(c => c.Ledger)
                                 .AsQueryable();

            var targetModule = string.IsNullOrWhiteSpace(sourceModule) ? "CustomerOpeningBalance" : sourceModule.Trim();
            if (targetModule != "all")
            {
                query = query.Where(c => c.SourceModule == targetModule);
            }

            if (User?.Identity?.IsAuthenticated == true && !User.IsHeadOfficeAdmin())
            {
                int callerBranchId = User.GetOperatingBranchId();
                query = query.Where(c => (c.BranchID.HasValue && c.BranchID.Value > 0 ? c.BranchID.Value : (c.Customer != null ? c.Customer.BranchID : 0)) == callerBranchId);
            }

            return await query.ToListAsync();
        }

        // GET: api/CustomerOpeningBalances/5
        [HttpGet("{id}")]
        public async Task<ActionResult<CustomerOpeningBalance>> GetCustomerOpeningBalance(int id)
        {
            var customerOpeningBalance = await _context.CustomerOpeningBalances
                                                       .Include(c => c.Customer)
                                                       .Include(c => c.Ledger)
                                                       .FirstOrDefaultAsync(c => c.CustomerOpeningBalanceID == id);

            if (customerOpeningBalance == null)
            {
                return NotFound();
            }

            if (User?.Identity?.IsAuthenticated == true && !User.IsHeadOfficeAdmin())
            {
                int callerBranchId = User.GetOperatingBranchId();
                int recBranchId = customerOpeningBalance.BranchID.HasValue && customerOpeningBalance.BranchID.Value > 0
                    ? customerOpeningBalance.BranchID.Value
                    : (customerOpeningBalance.Customer?.BranchID ?? 0);
                if (recBranchId != callerBranchId)
                {
                    return Forbid();
                }
            }

            return customerOpeningBalance;
        }

        // PUT: api/CustomerOpeningBalances/5
        [HttpPut("{id}")]
        [MigrationLockFilter]
        public async Task<IActionResult> PutCustomerOpeningBalance(int id, CustomerOpeningBalance customerOpeningBalance)
        {
            string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
            if (lockError != null) return Conflict(new { message = lockError });

            if (id != customerOpeningBalance.CustomerOpeningBalanceID)
            {
                return BadRequest();
            }

            var existingRecord = await _context.CustomerOpeningBalances.FindAsync(id);
            if (existingRecord == null)
            {
                return NotFound();
            }

            int oldLedgerId = existingRecord.LedgerID;
            int resolvedCustomerBranchId = await ResolveCustomerBranchIdAsync(customerOpeningBalance.CustomerID);
            int existingBranchId = existingRecord.BranchID.HasValue && existingRecord.BranchID.Value > 0
                ? existingRecord.BranchID.Value
                : await ResolveCustomerBranchIdAsync(existingRecord.CustomerID);

            int resolvedBranchId = customerOpeningBalance.BranchID.HasValue && customerOpeningBalance.BranchID.Value > 0
                ? customerOpeningBalance.BranchID.Value
                : (existingBranchId > 0 ? existingBranchId : resolvedCustomerBranchId);

            if (User?.Identity?.IsAuthenticated == true && !User.IsHeadOfficeAdmin())
            {
                int callerBranchId = User.GetOperatingBranchId();
                if (existingBranchId != callerBranchId ||
                    (customerOpeningBalance.BranchID.HasValue && customerOpeningBalance.BranchID.Value > 0 && customerOpeningBalance.BranchID.Value != callerBranchId) ||
                    (resolvedCustomerBranchId > 0 && resolvedCustomerBranchId != callerBranchId))
                {
                    return StatusCode(403, new { message = "दुसऱ्या शाखेची खातेदार आरंभिक शिल्लक बदलता येत नाही." });
                }
                resolvedBranchId = callerBranchId;
            }

            existingRecord.CustomerID = customerOpeningBalance.CustomerID;
            existingRecord.BranchID = resolvedBranchId;
            existingRecord.LedgerID = customerOpeningBalance.LedgerID;
            existingRecord.Amount = customerOpeningBalance.Amount;
            existingRecord.BalanceType = customerOpeningBalance.BalanceType;
            existingRecord.UpdatedBy = customerOpeningBalance.UpdatedBy ?? 1;
            existingRecord.UpdatedOn = DateTime.Now;

            try
            {
                await _context.SaveChangesAsync();
                var affectedLedgers = oldLedgerId != customerOpeningBalance.LedgerID
                    ? new[] { oldLedgerId, customerOpeningBalance.LedgerID }
                    : new[] { customerOpeningBalance.LedgerID };
                await UpdateLedgerOpeningBalances(affectedLedgers);
            }
            catch (DbUpdateConcurrencyException)
            {
                if (!CustomerOpeningBalanceExists(id))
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

        // POST: api/CustomerOpeningBalances
        [HttpPost]
        [MigrationLockFilter]
        public async Task<ActionResult<CustomerOpeningBalance>> PostCustomerOpeningBalance(CustomerOpeningBalance customerOpeningBalance)
        {
            string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
            if (lockError != null) return Conflict(new { message = lockError });

            customerOpeningBalance.CreatedOn = DateTime.Now;
            int resolvedCustomerBranchId = await ResolveCustomerBranchIdAsync(customerOpeningBalance.CustomerID);
            if (User?.Identity?.IsAuthenticated == true && !User.IsHeadOfficeAdmin())
            {
                int callerBranchId = User.GetOperatingBranchId();
                if ((customerOpeningBalance.BranchID.HasValue && customerOpeningBalance.BranchID.Value > 0 && customerOpeningBalance.BranchID.Value != callerBranchId) ||
                    (resolvedCustomerBranchId > 0 && resolvedCustomerBranchId != callerBranchId))
                {
                    return StatusCode(403, new { message = "तुम्ही फक्त स्वतःच्याच शाखेतील खातेदाराची आरंभिक शिल्लक नोंदवू शकता." });
                }
                customerOpeningBalance.BranchID = callerBranchId;
            }
            else if (!customerOpeningBalance.BranchID.HasValue || customerOpeningBalance.BranchID.Value <= 0)
            {
                customerOpeningBalance.BranchID = resolvedCustomerBranchId;
            }
            if (string.IsNullOrWhiteSpace(customerOpeningBalance.SourceModule))
            {
                customerOpeningBalance.SourceModule = "CustomerOpeningBalance";
            }
            _context.CustomerOpeningBalances.Add(customerOpeningBalance);
            await _context.SaveChangesAsync();

            await UpdateLedgerOpeningBalances(new[] { customerOpeningBalance.LedgerID });

            return CreatedAtAction("GetCustomerOpeningBalance", new { id = customerOpeningBalance.CustomerOpeningBalanceID }, customerOpeningBalance);
        }

        // DELETE: api/CustomerOpeningBalances/5
        [HttpDelete("{id}")]
        [MigrationLockFilter]
        public async Task<IActionResult> DeleteCustomerOpeningBalance(int id)
        {
            string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
            if (lockError != null) return Conflict(new { message = lockError });

            var customerOpeningBalance = await _context.CustomerOpeningBalances.FindAsync(id);
            if (customerOpeningBalance == null)
            {
                return NotFound();
            }

            if (User?.Identity?.IsAuthenticated == true && !User.IsHeadOfficeAdmin())
            {
                int callerBranchId = User.GetOperatingBranchId();
                int existingBranchId = customerOpeningBalance.BranchID.HasValue && customerOpeningBalance.BranchID.Value > 0
                    ? customerOpeningBalance.BranchID.Value
                    : await ResolveCustomerBranchIdAsync(customerOpeningBalance.CustomerID);
                if (existingBranchId != callerBranchId)
                {
                    return StatusCode(403, new { message = "दुसऱ्या शाखेची खातेदार आरंभिक शिल्लक डिलीट करता येत नाही." });
                }
            }

            int ledgerId = customerOpeningBalance.LedgerID;

            _context.CustomerOpeningBalances.Remove(customerOpeningBalance);
            await _context.SaveChangesAsync();

            await UpdateLedgerOpeningBalances(new[] { ledgerId });

            return NoContent();
        }

        private bool CustomerOpeningBalanceExists(int id)
        {
            return _context.CustomerOpeningBalances.Any(e => e.CustomerOpeningBalanceID == id);
        }

        private async Task<int> ResolveCustomerBranchIdAsync(int customerId)
        {
            if (customerId > 0)
            {
                int? custBranch = await _context.Customers
                    .AsNoTracking()
                    .Where(c => c.CustomerID == customerId)
                    .Select(c => (int?)c.BranchID)
                    .FirstOrDefaultAsync();
                if (custBranch.HasValue && custBranch.Value > 0)
                    return custBranch.Value;
            }
            return 1;
        }

        private async Task UpdateLedgerOpeningBalances(IEnumerable<int> ledgerIds)
        {
            await Helpers.BranchLedgerBalanceHelper.SyncCustomerOpeningBalancesToBranchAsync(
                _context, ledgerIds, "खातेदार सुरुवातीची शिल्लक सिंक");
            await _context.SaveChangesAsync();
        }
    }
}
