using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Bhisi.Api.Helpers;

namespace Bhisi.Api.Controllers
{
    [Route("api/[controller]")]
    [ApiController]
    public class LoanApplicationsController : ControllerBase
    {
        private readonly AppDbContext _context;

        public LoanApplicationsController(AppDbContext context)
        {
            _context = context;
        }

        private (int userId, string username, int branchId, string role) GetCurrentUserContext()
        {
            int userId = 1;
            string username = "System";
            int branchId = 1;
            string role = "User";

            var userClaim = User.FindFirst(ClaimTypes.NameIdentifier) ?? User.FindFirst("UserID") ?? User.FindFirst("sub");
            if (userClaim != null && int.TryParse(userClaim.Value, out int uid)) userId = uid;

            var nameClaim = User.FindFirst(ClaimTypes.Name) ?? User.FindFirst("Username");
            if (nameClaim != null && !string.IsNullOrWhiteSpace(nameClaim.Value)) username = nameClaim.Value;

            var branchClaim = User.FindFirst("BranchID") ?? User.FindFirst("branchID");
            if (branchClaim != null && int.TryParse(branchClaim.Value, out int bid)) branchId = bid;

            var roleClaim = User.FindFirst(ClaimTypes.Role) ?? User.FindFirst("role") ?? User.FindFirst("Role");
            if (roleClaim != null && !string.IsNullOrWhiteSpace(roleClaim.Value)) role = roleClaim.Value;

            return (userId, username, branchId, role);
        }

        public static decimal ResolveEffectiveSanctionedAmount(LoanApplication? app)
        {
            if (app == null) return 0m;
            if (app.SanctionedAmount.HasValue && app.SanctionedAmount.Value > 0m)
                return app.SanctionedAmount.Value;
            return app.RequestedAmount;
        }

        private async Task<string> BuildNextSanctionNoAsync(int targetBranchId, DateTime refDate)
        {
            var branch = await _context.Branches.FindAsync(targetBranchId);
            string branchCode = !string.IsNullOrWhiteSpace(branch?.BranchCode) ? branch.BranchCode.Trim().ToUpper() : "HQ";
            var year = refDate.Year.ToString().Substring(2, 2);
            var month = refDate.Month.ToString("D2");
            var prefix = $"SANC-{branchCode}-{year}{month}-";

            var lastSanc = await _context.LoanApplications
                .AsNoTracking()
                .Where(a => a.BranchID == targetBranchId && a.SanctionNo != null && a.SanctionNo.StartsWith(prefix))
                .OrderByDescending(a => a.SanctionNo)
                .Select(a => a.SanctionNo)
                .FirstOrDefaultAsync();

            int nextNo = 1;
            if (!string.IsNullOrWhiteSpace(lastSanc))
            {
                var parts = lastSanc.Split('-');
                if (parts.Length >= 4 && int.TryParse(parts[3], out int lastNo))
                {
                    nextNo = lastNo + 1;
                }
            }

            return $"{prefix}{nextNo:D3}";
        }

        // GET: api/LoanApplications/next-number?branchId=1
        [HttpGet("next-number")]
        public async Task<ActionResult<string>> GetNextApplicationNo([FromQuery] int? branchId = null)
        {
            var userContext = GetCurrentUserContext();
            int targetBranchId = branchId.HasValue && branchId.Value > 0 ? branchId.Value : userContext.branchId;

            var branch = await _context.Branches.FindAsync(targetBranchId);
            string branchCode = !string.IsNullOrWhiteSpace(branch?.BranchCode) ? branch.BranchCode.Trim().ToUpper() : "HQ";

            var today = User.GetSessionBusinessDate(Request) ?? DateTime.Today;
            var year = today.Year.ToString().Substring(2, 2);
            var month = today.Month.ToString("D2");
            var branchPrefix = $"APP-{branchCode}-{year}{month}-";
            var legacyPrefix = $"APP-{year}{month}-";
            
            var lastBranchApp = await _context.LoanApplications
                .Where(a => a.BranchID == targetBranchId && a.ApplicationNo != null && a.ApplicationNo.StartsWith(branchPrefix))
                .OrderByDescending(a => a.ApplicationNo)
                .FirstOrDefaultAsync();

            int nextNo = 1;
            if (lastBranchApp?.ApplicationNo != null)
            {
                var parts = lastBranchApp.ApplicationNo.Split('-');
                if (parts.Length >= 4 && int.TryParse(parts[3], out int lastNo))
                {
                    nextNo = lastNo + 1;
                }
            }
            else if (targetBranchId == 1)
            {
                // Fallback for Main / HQ branch if legacy un-prefixed applications exist
                var lastLegacyApp = await _context.LoanApplications
                    .Where(a => a.ApplicationNo != null && a.ApplicationNo.StartsWith(legacyPrefix))
                    .OrderByDescending(a => a.ApplicationNo)
                    .FirstOrDefaultAsync();

                if (lastLegacyApp?.ApplicationNo != null)
                {
                    var parts = lastLegacyApp.ApplicationNo.Split('-');
                    if (parts.Length == 3 && int.TryParse(parts[2], out int lastNo))
                    {
                        nextNo = lastNo + 1;
                    }
                }
            }

            return Content($"{branchPrefix}{nextNo:D3}", "text/plain");
        }

        // GET: api/LoanApplications/next-sanction-number?branchId=1
        [HttpGet("next-sanction-number")]
        public async Task<ActionResult<string>> GetNextSanctionNo([FromQuery] int? branchId = null)
        {
            var userContext = GetCurrentUserContext();
            int targetBranchId = branchId.HasValue && branchId.Value > 0 ? branchId.Value : userContext.branchId;
            var refDate = User.GetSessionBusinessDate(Request) ?? DateTime.Today;
            string nextNo = await BuildNextSanctionNoAsync(targetBranchId, refDate);
            return Content(nextNo, "text/plain");
        }

        // GET: api/LoanApplications/pending-sanctions?branchId=1&status=Pending
        [HttpGet("pending-sanctions")]
        public async Task<ActionResult<IEnumerable<LoanApplication>>> GetPendingSanctions(
            [FromQuery] int? branchId = null,
            [FromQuery] string? status = "Pending")
        {
            try
            {
                int? effectiveBranchId = User.ResolveOptionalBranchId(branchId);
                var sessionCutoffEnd = User.ResolveSessionCutoffEnd(Request);

                var query = _context.LoanApplications.AsNoTracking()
                    .AsSplitQuery()
                    .Include(a => a.Branch)
                    .Include(a => a.Customer)
                    .Include(a => a.CoCustomer)
                    .Include(a => a.CoCustomer2)
                    .Include(a => a.LoanRate)
                    .Include(a => a.Guarantor1Customer)
                    .Include(a => a.Guarantor2Customer)
                    .Include(a => a.RecommendedByDirector)
                    .AsQueryable();

                if (effectiveBranchId.HasValue && effectiveBranchId.Value > 0)
                {
                    query = query.Where(a => a.BranchID == effectiveBranchId.Value);
                }

                if (sessionCutoffEnd.HasValue)
                {
                    var cutoff = sessionCutoffEnd.Value;
                    query = query.Where(a => a.ApplicationDate <= cutoff);
                }

                var list = await query
                    .OrderByDescending(a => a.ApplicationDate)
                    .ThenByDescending(a => a.LoanApplicationID)
                    .ToListAsync();

                await EnrichApplicationDisbursementStatus(list, sessionCutoffEnd);

                string cleanStatus = string.IsNullOrWhiteSpace(status) ? "Pending" : status.Trim();
                if (!string.Equals(cleanStatus, "All", StringComparison.OrdinalIgnoreCase))
                {
                    if (string.Equals(cleanStatus, "Pending", StringComparison.OrdinalIgnoreCase))
                    {
                        list = list.Where(a =>
                            !a.LinkedLoanAccountID.HasValue &&
                            (string.IsNullOrWhiteSpace(a.SanctionStatus) ||
                             string.Equals(a.SanctionStatus, "Pending", StringComparison.OrdinalIgnoreCase) ||
                             string.Equals(a.SanctionStatus, "OnHold", StringComparison.OrdinalIgnoreCase) ||
                             (sessionCutoffEnd.HasValue && a.SanctionDate.HasValue && a.SanctionDate.Value > sessionCutoffEnd.Value))
                        ).ToList();
                    }
                    else
                    {
                        list = list.Where(a =>
                            string.Equals(a.SanctionStatus ?? "Pending", cleanStatus, StringComparison.OrdinalIgnoreCase)
                        ).ToList();
                    }
                }

                return Ok(list);
            }
            catch (Exception ex)
            {
                return BadRequest(new { message = ex.Message });
            }
        }

        // GET: api/LoanApplications?branchId=1
        [HttpGet]
        public async Task<ActionResult<IEnumerable<LoanApplication>>> GetLoanApplications([FromQuery] int? branchId = null)
        {
            try
            {
                var userContext = GetCurrentUserContext();
                bool isHoOrAdmin = Bhisi.Api.Helpers.UserContextExtensions.IsHeadOfficeRole(userContext.role);

                var query = _context.LoanApplications.AsNoTracking()
                    .AsSplitQuery()
                    .Include(a => a.Branch)
                    .Include(a => a.Customer)
                    .Include(a => a.CoCustomer)
                    .Include(a => a.CoCustomer2)
                    .Include(a => a.LoanRate)
                    .Include(a => a.Guarantor1Customer)
                    .Include(a => a.Guarantor2Customer)
                    .Include(a => a.RecommendedByDirector)
                    .AsQueryable();

                int? effectiveBranchId = User.ResolveOptionalBranchId(branchId);
                if (effectiveBranchId.HasValue && effectiveBranchId.Value > 0)
                {
                    query = query.Where(a => a.BranchID == effectiveBranchId.Value);
                }

                var sessionCutoffEnd = User.ResolveSessionCutoffEnd(Request);
                if (sessionCutoffEnd.HasValue)
                {
                    var cutoff = sessionCutoffEnd.Value;
                    query = query.Where(a => a.ApplicationDate <= cutoff);
                }

                var list = await query
                    .OrderByDescending(a => a.ApplicationDate)
                    .ThenByDescending(a => a.LoanApplicationID)
                    .ToListAsync();

                await EnrichApplicationDisbursementStatus(list, sessionCutoffEnd);

                return Ok(list);
            }
            catch (Exception ex)
            {
                return BadRequest(new { message = ex.Message });
            }
        }

        // GET: api/LoanApplications/pending-disbursements?branchId=1
        [HttpGet("pending-disbursements")]
        public async Task<ActionResult<IEnumerable<LoanApplication>>> GetPendingDisbursements([FromQuery] int? branchId = null)
        {
            try
            {
                int? effectiveBranchId = User.ResolveOptionalBranchId(branchId);
                var sessionCutoffEnd = User.ResolveSessionCutoffEnd(Request);

                // Pre-compute completed & linked loan account keys cleanly in SQL (avoids 4 nested correlated subqueries inside AsSplitQuery!)
                var loanSummaryQ = _context.LoanAccounts
                    .AsNoTracking()
                    .Where(l => l.LoanApplicationID.HasValue || !string.IsNullOrEmpty(l.LoanAccountNo));
                if (effectiveBranchId.HasValue && effectiveBranchId.Value > 0)
                {
                    loanSummaryQ = loanSummaryQ.Where(l => l.BranchID == effectiveBranchId.Value);
                }

                var loanSummaryRows = await loanSummaryQ
                    .Select(l => new
                    {
                        l.LoanAccountID,
                        l.LoanApplicationID,
                        l.LoanAccountNo,
                        l.Status,
                        l.SanctionedAmount,
                        EffectiveDate = l.LoanDisbursementDate ?? l.OpeningDate
                    })
                    .ToListAsync();

                var summaryAccIds = loanSummaryRows.Select(r => r.LoanAccountID).Distinct().ToList();
                var disbursedByAccId = new Dictionary<int, decimal>();
                for (int i = 0; i < summaryAccIds.Count; i += 1000)
                {
                    var chunk = summaryAccIds.Skip(i).Take(1000).ToList();
                    var disbQ = _context.LoanDisbursements
                        .AsNoTracking()
                        .Where(d => chunk.Contains(d.LoanAccountID) &&
                                    (d.Voucher == null || (d.Voucher.Status != "Rejected" && d.Voucher.Status != "Cancelled")));
                    if (sessionCutoffEnd.HasValue)
                    {
                        var cutoff = sessionCutoffEnd.Value;
                        disbQ = disbQ.Where(d => d.DisbursementDate <= cutoff);
                    }
                    var chunkTotals = await disbQ
                        .GroupBy(d => d.LoanAccountID)
                        .Select(g => new { LoanAccountID = g.Key, Total = g.Sum(x => x.DisbursementAmount) })
                        .ToListAsync();
                    foreach (var ct in chunkTotals)
                    {
                        disbursedByAccId[ct.LoanAccountID] = ct.Total;
                    }
                }

                var completedAppIdSet = new HashSet<int>();
                var completedAccNoSet = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                var linkedAppIdSet = new HashSet<int>();
                var linkedAccNoSet = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

                foreach (var row in loanSummaryRows)
                {
                    decimal totalDisb = disbursedByAccId.TryGetValue(row.LoanAccountID, out var td) ? td : 0m;
                    bool isCompleted = (!sessionCutoffEnd.HasValue && string.Equals(row.Status, "Closed", StringComparison.OrdinalIgnoreCase))
                        || (row.SanctionedAmount > 0m && totalDisb >= row.SanctionedAmount);
                    bool isLinkedUpToCutoff = !sessionCutoffEnd.HasValue || row.EffectiveDate <= sessionCutoffEnd.Value;

                    if (row.LoanApplicationID.HasValue)
                    {
                        if (isCompleted) completedAppIdSet.Add(row.LoanApplicationID.Value);
                        if (isLinkedUpToCutoff) linkedAppIdSet.Add(row.LoanApplicationID.Value);
                    }
                    if (!string.IsNullOrWhiteSpace(row.LoanAccountNo))
                    {
                        string trimmedNo = row.LoanAccountNo.Trim();
                        if (isCompleted) completedAccNoSet.Add(trimmedNo);
                        if (isLinkedUpToCutoff) linkedAccNoSet.Add(trimmedNo);
                    }
                }

                // Step 1: Ultra-lightweight projection to identify ONLY eligible pending LoanApplicationIDs before heavy Includes!
                var appMetaQ = _context.LoanApplications.AsNoTracking().AsQueryable();
                if (effectiveBranchId.HasValue && effectiveBranchId.Value > 0)
                {
                    appMetaQ = appMetaQ.Where(a => a.BranchID == effectiveBranchId.Value);
                }
                if (sessionCutoffEnd.HasValue)
                {
                    var cutoff = sessionCutoffEnd.Value;
                    appMetaQ = appMetaQ.Where(a => a.ApplicationDate <= cutoff);
                }

                var appMetas = await appMetaQ
                    .Select(a => new
                    {
                        a.LoanApplicationID,
                        a.LoanAccountNo,
                        a.SanctionStatus,
                        a.SanctionDate
                    })
                    .ToListAsync();

                var eligibleAppIds = appMetas
                    .Where(a =>
                    {
                        if (completedAppIdSet.Contains(a.LoanApplicationID)) return false;
                        if (!string.IsNullOrWhiteSpace(a.LoanAccountNo) && completedAccNoSet.Contains(a.LoanAccountNo.Trim())) return false;

                        bool hasLinkedAccount = linkedAppIdSet.Contains(a.LoanApplicationID)
                            || (!string.IsNullOrWhiteSpace(a.LoanAccountNo) && linkedAccNoSet.Contains(a.LoanAccountNo.Trim()));

                        bool isEligibleStatus = string.Equals(a.SanctionStatus, "Sanctioned", StringComparison.OrdinalIgnoreCase) || hasLinkedAccount;
                        if (!isEligibleStatus) return false;

                        if (sessionCutoffEnd.HasValue && a.SanctionDate.HasValue && a.SanctionDate.Value > sessionCutoffEnd.Value && !hasLinkedAccount)
                        {
                            return false;
                        }
                        return true;
                    })
                    .Select(a => a.LoanApplicationID)
                    .ToList();

                if (eligibleAppIds.Count == 0)
                {
                    return Ok(Array.Empty<LoanApplication>());
                }

                // Step 2: Hydrate ONLY eligible pending applications (chunked safely for SQL Server 2100 param limit)
                var list = new List<LoanApplication>();
                for (int i = 0; i < eligibleAppIds.Count; i += 1000)
                {
                    var idChunk = eligibleAppIds.Skip(i).Take(1000).ToList();
                    var chunkApps = await _context.LoanApplications.AsNoTracking()
                        .AsSplitQuery()
                        .Include(a => a.Branch)
                        .Include(a => a.Customer)
                        .Include(a => a.CoCustomer)
                        .Include(a => a.CoCustomer2)
                        .Include(a => a.LoanRate)
                        .Include(a => a.Guarantor1Customer)
                        .Include(a => a.Guarantor2Customer)
                        .Include(a => a.RecommendedByDirector)
                        .Where(a => idChunk.Contains(a.LoanApplicationID))
                        .ToListAsync();
                    list.AddRange(chunkApps);
                }

                list = list
                    .OrderByDescending(a => a.ApplicationDate)
                    .ThenByDescending(a => a.LoanApplicationID)
                    .ToList();

                await EnrichApplicationDisbursementStatus(list, sessionCutoffEnd);

                var pendingList = list.Where(a => a.PendingSanctionedAmount > 0).ToList();

                // Batch-fetch customer share balances in 1 lightweight SQL query so frontend avoids heavy Customer360 call
                var pendingCustIds = pendingList
                    .Where(a => a.CustomerID.HasValue && a.CustomerID.Value > 0)
                    .Select(a => a.CustomerID!.Value)
                    .Distinct()
                    .ToList();
                if (pendingCustIds.Count > 0)
                {
                    var shareMap = await _context.ShareAccounts
                        .AsNoTracking()
                        .Where(sa => pendingCustIds.Contains(sa.CustomerID))
                        .GroupBy(sa => sa.CustomerID)
                        .Select(g => new { CustomerID = g.Key, Total = g.Sum(x => x.TotalShareAmount) })
                        .ToDictionaryAsync(x => x.CustomerID, x => x.Total);

                    foreach (var app in pendingList)
                    {
                        if (app.CustomerID.HasValue && shareMap.TryGetValue(app.CustomerID.Value, out var bal))
                        {
                            app.MemberShareBalance = bal;
                        }
                        else
                        {
                            app.MemberShareBalance = 0m;
                        }
                    }
                }

                return Ok(pendingList);
            }
            catch (Exception ex)
            {
                return BadRequest(new { message = ex.Message });
            }
        }

        // GET: api/LoanApplications/5
        [HttpGet("{id}")]
        public async Task<ActionResult<LoanApplication>> GetLoanApplication(int id)
        {
            var sessionCutoffEnd = User.ResolveSessionCutoffEnd(Request);
            var loanApplication = await _context.LoanApplications
                .AsNoTracking()
                .AsSplitQuery()
                .Include(a => a.Branch)
                .Include(a => a.Customer)
                .Include(a => a.CoCustomer)
                .Include(a => a.CoCustomer2)
                .Include(a => a.LoanRate)
                .Include(a => a.Guarantor1Customer)
                .Include(a => a.Guarantor2Customer)
                .Include(a => a.RecommendedByDirector)
                .FirstOrDefaultAsync(m => m.LoanApplicationID == id);

            if (loanApplication == null || (sessionCutoffEnd.HasValue && loanApplication.ApplicationDate > sessionCutoffEnd.Value))
            {
                return NotFound();
            }

            var singleList = new List<LoanApplication> { loanApplication };
            await EnrichApplicationDisbursementStatus(singleList, sessionCutoffEnd);

            return loanApplication;
        }

        private async Task EnrichApplicationDisbursementStatus(List<LoanApplication> applications, DateTime? sessionCutoffEnd = null)
        {
            if (applications == null || !applications.Any()) return;

            var appIds = applications.Select(a => a.LoanApplicationID).ToList();
            var appAccountNos = applications
                .Where(a => !string.IsNullOrWhiteSpace(a.LoanAccountNo))
                .Select(a => a.LoanAccountNo!.Trim())
                .ToList();

            // Find all linked loan accounts (both by LoanApplicationID AND by LoanAccountNo) up to cutoff
            var linkedAccQ = _context.LoanAccounts
                .AsNoTracking()
                .Where(l => (l.LoanApplicationID.HasValue && appIds.Contains(l.LoanApplicationID.Value))
                         || (!string.IsNullOrEmpty(l.LoanAccountNo) && appAccountNos.Contains(l.LoanAccountNo)));
            if (sessionCutoffEnd.HasValue)
            {
                var cutoff = sessionCutoffEnd.Value;
                linkedAccQ = linkedAccQ.Where(l => (l.LoanDisbursementDate ?? l.OpeningDate) <= cutoff);
            }
            var linkedAccounts = await linkedAccQ.ToListAsync();

            var accountIds = linkedAccounts.Select(l => l.LoanAccountID).ToList();

            // Find all valid disbursements for these accounts up to cutoff (chunked safely for SQL Server 2100 param limit)
            var disbursements = new List<LoanDisbursement>();
            var distinctAccountIds = accountIds.Distinct().ToList();
            for (int i = 0; i < distinctAccountIds.Count; i += 1000)
            {
                var chunk = distinctAccountIds.Skip(i).Take(1000).ToList();
                var disbQ = _context.LoanDisbursements
                    .AsNoTracking()
                    .Where(d => chunk.Contains(d.LoanAccountID) &&
                                (d.Voucher == null || (d.Voucher.Status != "Rejected" && d.Voucher.Status != "Cancelled")));
                if (sessionCutoffEnd.HasValue)
                {
                    var cutoff = sessionCutoffEnd.Value;
                    disbQ = disbQ.Where(d => d.DisbursementDate <= cutoff);
                }
                disbursements.AddRange(await disbQ.ToListAsync());
            }

            HashSet<int> closedAfterCutoffIds = new HashSet<int>();
            if (sessionCutoffEnd.HasValue && accountIds.Count > 0)
            {
                var cutoff = sessionCutoffEnd.Value;
                var postCutoffClosedCols = await _context.LoanCollections
                    .AsNoTracking()
                    .Where(c => accountIds.Contains(c.LoanAccountID) && c.CollectionDate > cutoff)
                    .Select(c => c.LoanAccountID)
                    .Distinct()
                    .ToListAsync();
                closedAfterCutoffIds = postCutoffClosedCols.ToHashSet();
            }

            // Lookup existing legacy loan numbers per customer (for display in pending sanction queue)
            var custIdsForLegacy = applications
                .Where(a => a.CustomerID.HasValue && a.CustomerID.Value > 0)
                .Select(a => a.CustomerID!.Value)
                .Distinct()
                .ToList();
            var legacyLoanLookup = new Dictionary<(int CustomerID, int LoanRateID), string>();
            var legacyLoanAnyLookup = new Dictionary<int, string>();
            if (custIdsForLegacy.Count > 0)
            {
                for (int i = 0; i < custIdsForLegacy.Count; i += 1000)
                {
                    var chunk = custIdsForLegacy.Skip(i).Take(1000).ToList();
                    var legacyRows = await _context.LoanAccounts
                        .AsNoTracking()
                        .Where(l => l.CustomerID.HasValue && chunk.Contains(l.CustomerID.Value) && l.LegacyAccountNumber != null && l.LegacyAccountNumber != "")
                        .OrderByDescending(l => l.LoanAccountID)
                        .Select(l => new { CustomerID = l.CustomerID!.Value, l.LoanRateID, l.LegacyAccountNumber })
                        .ToListAsync();
                    foreach (var lr in legacyRows)
                    {
                        var trimmedLegacy = lr.LegacyAccountNumber?.Trim();
                        if (string.IsNullOrEmpty(trimmedLegacy)) continue;
                        var key = (lr.CustomerID, lr.LoanRateID);
                        if (!legacyLoanLookup.ContainsKey(key))
                            legacyLoanLookup[key] = trimmedLegacy;
                        if (!legacyLoanAnyLookup.ContainsKey(lr.CustomerID))
                            legacyLoanAnyLookup[lr.CustomerID] = trimmedLegacy;
                    }
                }
            }

            foreach (var app in applications)
            {
                var linkedAcc = linkedAccounts.FirstOrDefault(l => 
                    (l.LoanApplicationID.HasValue && l.LoanApplicationID.Value == app.LoanApplicationID)
                    || (!string.IsNullOrEmpty(app.LoanAccountNo) && !string.IsNullOrEmpty(l.LoanAccountNo) && l.LoanAccountNo.Trim() == app.LoanAccountNo.Trim()));

                if (linkedAcc != null)
                {
                    app.LinkedLoanAccountID = linkedAcc.LoanAccountID;
                    app.LoanAccountNo = linkedAcc.LoanAccountNo;
                    if (!string.IsNullOrWhiteSpace(linkedAcc.LegacyAccountNumber))
                    {
                        app.LegacyLoanAccountNo = linkedAcc.LegacyAccountNumber.Trim();
                    }
                    else if (!string.IsNullOrWhiteSpace(app.LegacyAccountNumber))
                    {
                        app.LegacyLoanAccountNo = app.LegacyAccountNumber.Trim();
                    }

                    var appDisbursements = disbursements.Where(d => d.LoanAccountID == linkedAcc.LoanAccountID).ToList();
                    app.TotalDisbursedAmount = appDisbursements.Sum(d => d.DisbursementAmount);
                    app.DisbursementCount = appDisbursements.Count;
                }
                else
                {
                    app.TotalDisbursedAmount = 0;
                    app.DisbursementCount = 0;
                    if (!string.IsNullOrWhiteSpace(app.LegacyAccountNumber))
                    {
                        app.LegacyLoanAccountNo = app.LegacyAccountNumber.Trim();
                    }
                    else if (app.CustomerID.HasValue && app.CustomerID.Value > 0)
                    {
                        if (legacyLoanLookup.TryGetValue((app.CustomerID.Value, app.LoanRateID), out var sameSchemeLegacy))
                            app.LegacyLoanAccountNo = sameSchemeLegacy;
                        else if (legacyLoanAnyLookup.TryGetValue(app.CustomerID.Value, out var anyLegacy))
                            app.LegacyLoanAccountNo = anyLegacy;
                    }
                }

                var totalDisb = app.TotalDisbursedAmount;
                bool isLegacyLinked = linkedAcc != null;
                if (isLegacyLinked && (string.IsNullOrWhiteSpace(app.SanctionStatus) || string.Equals(app.SanctionStatus, "Pending", StringComparison.OrdinalIgnoreCase)))
                {
                    app.SanctionStatus = "Sanctioned";
                    if (!app.SanctionedAmount.HasValue || app.SanctionedAmount.Value <= 0m)
                    {
                        app.SanctionedAmount = linkedAcc!.SanctionedAmount > 0m ? linkedAcc.SanctionedAmount : app.RequestedAmount;
                    }
                }

                string effSanctionStatus = string.IsNullOrWhiteSpace(app.SanctionStatus) ? "Pending" : app.SanctionStatus.Trim();
                if (sessionCutoffEnd.HasValue && !isLegacyLinked && app.SanctionDate.HasValue && app.SanctionDate.Value > sessionCutoffEnd.Value)
                {
                    effSanctionStatus = "Pending";
                }

                if (!string.Equals(effSanctionStatus, "Sanctioned", StringComparison.OrdinalIgnoreCase) && !isLegacyLinked)
                {
                    app.PendingSanctionedAmount = 0m;
                    app.DisbursementStatus = string.Equals(effSanctionStatus, "Rejected", StringComparison.OrdinalIgnoreCase)
                        ? "Rejected"
                        : string.Equals(effSanctionStatus, "OnHold", StringComparison.OrdinalIgnoreCase)
                            ? "OnHold"
                            : string.Equals(effSanctionStatus, "Cancelled", StringComparison.OrdinalIgnoreCase)
                                ? "Cancelled"
                                : "Pending Sanction";
                    continue;
                }

                var sancAmt = ResolveEffectiveSanctionedAmount(app);
                if (linkedAcc != null && linkedAcc.SanctionedAmount > 0m && (!app.SanctionedAmount.HasValue || app.SanctionedAmount.Value <= 0m))
                {
                    sancAmt = linkedAcc.SanctionedAmount;
                }

                if (totalDisb <= 0)
                {
                    app.PendingSanctionedAmount = sancAmt;
                    app.DisbursementStatus = "Pending";
                }
                else if (totalDisb < sancAmt)
                {
                    app.PendingSanctionedAmount = sancAmt - totalDisb;
                    app.DisbursementStatus = "Partially Disbursed";
                }
                else
                {
                    app.PendingSanctionedAmount = 0;
                    app.DisbursementStatus = "Fully Disbursed";
                }

                if (linkedAcc != null && linkedAcc.Status == "Closed" && !closedAfterCutoffIds.Contains(linkedAcc.LoanAccountID))
                {
                    app.PendingSanctionedAmount = 0;
                    app.DisbursementStatus = "Closed";
                }
            }
        }

        // POST: api/LoanApplications
        [HttpPost]
        public async Task<ActionResult<LoanApplication>> PostLoanApplication(LoanApplication loanApplication)
        {
            try
            {
                // Sanitize 0 values to null for nullable foreign keys
                if (loanApplication.CoCustomerID.HasValue && loanApplication.CoCustomerID.Value <= 0) loanApplication.CoCustomerID = null;
                if (loanApplication.CoCustomer2ID.HasValue && loanApplication.CoCustomer2ID.Value <= 0) loanApplication.CoCustomer2ID = null;
                if (loanApplication.RecommendedByDirectorID.HasValue && loanApplication.RecommendedByDirectorID.Value <= 0) loanApplication.RecommendedByDirectorID = null;
                if (loanApplication.Guarantor1CustomerID.HasValue && loanApplication.Guarantor1CustomerID.Value <= 0) loanApplication.Guarantor1CustomerID = null;
                if (loanApplication.Guarantor2CustomerID.HasValue && loanApplication.Guarantor2CustomerID.Value <= 0) loanApplication.Guarantor2CustomerID = null;

                // 1. Verify Primary Borrower Customer Status
                if (!loanApplication.CustomerID.HasValue || loanApplication.CustomerID.Value <= 0)
                {
                    return BadRequest(new { message = "कृपया कर्जदाराची (Customer / CIF) निवड करा." });
                }

                if (loanApplication.LoanRateID > 0)
                {
                    var appRate = await _context.LoanRates.AsNoTracking().FirstOrDefaultAsync(r => r.LoanRateID == loanApplication.LoanRateID);
                    if (appRate != null && appRate.BranchID.HasValue && appRate.BranchID.Value > 0 && appRate.BranchID.Value != loanApplication.BranchID)
                    {
                        return BadRequest(new { message = $"निवडलेली कर्ज योजना '{appRate.ShortName ?? appRate.LoanType}' फक्त विशिष्ट शाखेसाठी (शाखा क्र. {appRate.BranchID.Value}) मर्यादित आहे — शाखा क्र. {loanApplication.BranchID} साठी वापरता येत नाही." });
                    }
                }

                var customer = await _context.Customers.FindAsync(loanApplication.CustomerID.Value);
                if (customer == null) return BadRequest(new { message = "निवडलेला कर्जदार ग्राहक सिस्टीममध्ये अस्तित्वात नाही." });
                if (customer.Status != "Active") return BadRequest(new { message = $"कर्जदार ग्राहकाचे स्टेटस '{customer.Status}' असल्यामुळे नवीन कर्ज अर्ज करता येत नाही. केवळ सक्रिय (Active) ग्राहकांनाच कर्ज अर्ज करता येतो." });

                int targetBorrowerCustId = customer.CustomerID;

                // 2. Validate Co-Borrowers
                if (loanApplication.CoCustomerID.HasValue && loanApplication.CoCustomerID.Value > 0)
                {
                    if (loanApplication.CoCustomerID.Value == targetBorrowerCustId)
                    {
                        return BadRequest(new { message = "कर्जदार स्वतःच स्वतःचा सह-कर्जदार (Co-Borrower 1) असू शकत नाही." });
                    }
                    var coCust1 = await _context.Customers.FindAsync(loanApplication.CoCustomerID.Value);
                    if (coCust1 == null || coCust1.Status != "Active")
                    {
                        return BadRequest(new { message = "सह-कर्जदार १ हा सक्रिय ग्राहक असणे आवश्यक आहे." });
                    }
                }

                if (loanApplication.CoCustomer2ID.HasValue && loanApplication.CoCustomer2ID.Value > 0)
                {
                    if (loanApplication.CoCustomer2ID.Value == targetBorrowerCustId)
                    {
                        return BadRequest(new { message = "कर्जदार स्वतःच स्वतःचा सह-कर्जदार २ असू शकत नाही." });
                    }
                    if (loanApplication.CoCustomerID.HasValue && loanApplication.CoCustomer2ID.Value == loanApplication.CoCustomerID.Value)
                    {
                        return BadRequest(new { message = "सह-कर्जदार १ आणि सह-कर्जदार २ एकच व्यक्ती असू शकत नाहीत." });
                    }
                    var coCust2 = await _context.Customers.FindAsync(loanApplication.CoCustomer2ID.Value);
                    if (coCust2 == null || coCust2.Status != "Active")
                    {
                        return BadRequest(new { message = "सह-कर्जदार २ हा सक्रिय ग्राहक असणे आवश्यक आहे." });
                    }
                }

                // 3. Prevent Self-Guarantee & Duplicate Guarantors
                // Check Guarantor 1
                if (loanApplication.Guarantor1CustomerID.HasValue && loanApplication.Guarantor1CustomerID.Value > 0)
                {
                    if (loanApplication.Guarantor1CustomerID.Value == targetBorrowerCustId)
                    {
                        return BadRequest(new { message = "कर्जदार स्वतःच स्वतःचा जामीनदार (Guarantor 1) असू शकत नाही." });
                    }
                    var gCust1 = await _context.Customers.FindAsync(loanApplication.Guarantor1CustomerID.Value);
                    if (gCust1 == null || gCust1.Status != "Active")
                    {
                        return BadRequest(new { message = "जामीनदार १ हा सक्रिय ग्राहक असणे आवश्यक आहे." });
                    }
                }

                // Check Guarantor 2
                if (loanApplication.Guarantor2CustomerID.HasValue && loanApplication.Guarantor2CustomerID.Value > 0)
                {
                    if (loanApplication.Guarantor2CustomerID.Value == targetBorrowerCustId)
                    {
                        return BadRequest(new { message = "कर्जदार स्वतःच स्वतःचा जामीनदार (Guarantor 2) असू शकत नाही." });
                    }
                    if (loanApplication.Guarantor1CustomerID.HasValue && loanApplication.Guarantor2CustomerID.Value == loanApplication.Guarantor1CustomerID.Value)
                    {
                        return BadRequest(new { message = "जामीनदार १ आणि जामीनदार २ एकच व्यक्ती असू शकत नाहीत." });
                    }
                    var gCust2 = await _context.Customers.FindAsync(loanApplication.Guarantor2CustomerID.Value);
                    if (gCust2 == null || gCust2.Status != "Active")
                    {
                        return BadRequest(new { message = "जामीनदार २ हा सक्रिय ग्राहक असणे आवश्यक आहे." });
                    }
                }

                // 4. Validate Recommended Director if provided
                if (loanApplication.RecommendedByDirectorID.HasValue && loanApplication.RecommendedByDirectorID.Value > 0)
                {
                    var dirCust = await _context.Customers.FindAsync(loanApplication.RecommendedByDirectorID.Value);
                    if (dirCust == null)
                    {
                        return BadRequest(new { message = "शिफारस केलेले संचालक ग्राहक सिस्टीममध्ये अस्तित्वात नाहीत." });
                    }
                }

                // Branch resolution and branch code with multi-branch security check
                var userContext = GetCurrentUserContext();
                bool isHoOrAdmin = Bhisi.Api.Helpers.UserContextExtensions.IsHeadOfficeRole(userContext.role);

                if (!isHoOrAdmin)
                {
                    // Non-HO branch operators are strictly locked to their own branch
                    loanApplication.BranchID = userContext.branchId;
                }
                else if (loanApplication.BranchID <= 0)
                {
                    loanApplication.BranchID = userContext.branchId;
                }

                var branch = await _context.Branches.FindAsync(loanApplication.BranchID);
                string branchCode = !string.IsNullOrWhiteSpace(branch?.BranchCode) ? branch.BranchCode.Trim().ToUpper() : "HQ";

                // Auto-generate ApplicationNo
                var today = User.GetSessionBusinessDate(Request) ?? DateTime.Today;
                var year = today.Year.ToString().Substring(2, 2);
                var month = today.Month.ToString("D2");
                var branchPrefix = $"APP-{branchCode}-{year}{month}-";
                var legacyPrefix = $"APP-{year}{month}-";
                
                var lastBranchApp = await _context.LoanApplications
                    .Where(a => a.BranchID == loanApplication.BranchID && a.ApplicationNo != null && a.ApplicationNo.StartsWith(branchPrefix))
                    .OrderByDescending(a => a.ApplicationNo)
                    .FirstOrDefaultAsync();

                int nextNo = 1;
                if (lastBranchApp?.ApplicationNo != null)
                {
                    var parts = lastBranchApp.ApplicationNo.Split('-');
                    if (parts.Length >= 4 && int.TryParse(parts[3], out int lastNo))
                    {
                        nextNo = lastNo + 1;
                    }
                }
                else if (loanApplication.BranchID == 1)
                {
                    var lastLegacyApp = await _context.LoanApplications
                        .Where(a => a.ApplicationNo != null && a.ApplicationNo.StartsWith(legacyPrefix))
                        .OrderByDescending(a => a.ApplicationNo)
                        .FirstOrDefaultAsync();

                    if (lastLegacyApp?.ApplicationNo != null)
                    {
                        var parts = lastLegacyApp.ApplicationNo.Split('-');
                        if (parts.Length == 3 && int.TryParse(parts[2], out int lastNo))
                        {
                            nextNo = lastNo + 1;
                        }
                    }
                }

                // Normalize & validate LegacyAccountNumber uniqueness within same Branch + Loan Scheme
                loanApplication.LegacyAccountNumber = string.IsNullOrWhiteSpace(loanApplication.LegacyAccountNumber)
                    ? null
                    : loanApplication.LegacyAccountNumber.Trim();
                if (!string.IsNullOrEmpty(loanApplication.LegacyAccountNumber))
                {
                    var dupMsg = await ValidateLegacyAccountNumberUniqueAsync(
                        loanApplication.BranchID,
                        loanApplication.LoanRateID,
                        loanApplication.LegacyAccountNumber,
                        excludeApplicationId: null);
                    if (dupMsg != null)
                    {
                        return BadRequest(new { message = dupMsg });
                    }
                }

                loanApplication.ApplicationNo = $"{branchPrefix}{nextNo:D3}";
                if (string.IsNullOrWhiteSpace(loanApplication.SanctionStatus))
                {
                    loanApplication.SanctionStatus = "Pending";
                }

                _context.LoanApplications.Add(loanApplication);
                await _context.SaveChangesAsync();

                // Reload branch navigation for return
                await _context.Entry(loanApplication).Reference(a => a.Branch).LoadAsync();

                return Ok(loanApplication);
            }
            catch (Exception ex)
            {
                var msg = ex.InnerException != null ? ex.InnerException.Message : ex.Message;
                return BadRequest(new { message = $"कर्ज अर्ज जतन करताना त्रुटी आली: {msg}" });
            }
        }

        // PUT: api/LoanApplications/5
        [HttpPut("{id}")]
        public async Task<IActionResult> PutLoanApplication(int id, LoanApplication loanApplication)
        {
            if (id != loanApplication.LoanApplicationID)
            {
                return BadRequest(new { message = "अवैध कर्ज अर्ज आयडी (Invalid Application ID)." });
            }

            try
            {
                var userContext = GetCurrentUserContext();
                bool isHoOrAdmin = Bhisi.Api.Helpers.UserContextExtensions.IsHeadOfficeRole(userContext.role);

                var existing = await _context.LoanApplications.AsNoTracking().FirstOrDefaultAsync(a => a.LoanApplicationID == id);
                if (existing != null)
                {
                    if (!isHoOrAdmin && existing.BranchID != userContext.branchId)
                    {
                        return BadRequest(new { message = $"सुरक्षा उल्लंघन: तुम्ही शाखा क्र. {userContext.branchId} चे ऑपरेटर आहात. तुम्हाला शाखा क्र. {existing.BranchID} च्या अर्जात बदल करण्याचा अधिकार नाही." });
                    }

                    if (loanApplication.BranchID <= 0 || !isHoOrAdmin)
                    {
                        loanApplication.BranchID = existing.BranchID;
                    }

                    bool hasLinkedDisbursedAccount = await _context.LoanAccounts
                        .AnyAsync(l => l.LoanApplicationID == id &&
                                       _context.LoanDisbursements.Any(d => d.LoanAccountID == l.LoanAccountID));

                    if (hasLinkedDisbursedAccount &&
                        (existing.CustomerID != loanApplication.CustomerID ||
                         existing.LoanRateID != loanApplication.LoanRateID ||
                         existing.RequestedAmount != loanApplication.RequestedAmount))
                    {
                        return BadRequest(new { message = "या अर्जावर कर्ज मंजूर होऊन वाटप सुरू झालेले असल्यामुळे मूळ अर्जातील कर्जदार, कर्ज योजना किंवा मागणी रक्कम बदलता येत नाही." });
                    }

                    // Preserve Stage 2 Sanction metadata during Stage 1 application edits
                    loanApplication.SanctionStatus = string.IsNullOrWhiteSpace(existing.SanctionStatus) ? "Pending" : existing.SanctionStatus;
                    loanApplication.SanctionNo = existing.SanctionNo;
                    loanApplication.SanctionDate = existing.SanctionDate;
                    loanApplication.SanctionAuthority = existing.SanctionAuthority;
                    loanApplication.ResolutionNo = existing.ResolutionNo;
                    loanApplication.BoardMeetingDate = existing.BoardMeetingDate;
                    loanApplication.IsRatificationPending = existing.IsRatificationPending;
                    loanApplication.RecommendedAmount = existing.RecommendedAmount;
                    loanApplication.SanctionedAmount = existing.SanctionedAmount;
                    loanApplication.SanctionedInterestRate = existing.SanctionedInterestRate;
                    loanApplication.SanctionedDurationMonths = existing.SanctionedDurationMonths;
                    loanApplication.SanctionedNoOfInstallments = existing.SanctionedNoOfInstallments;
                    loanApplication.SanctionedInstallmentAmount = existing.SanctionedInstallmentAmount;
                    loanApplication.MoratoriumMonths = existing.MoratoriumMonths;
                    loanApplication.DisbursementModeAllowed = existing.DisbursementModeAllowed;
                    loanApplication.SanctionValidityDays = existing.SanctionValidityDays;
                    loanApplication.SanctionExpiryDate = existing.SanctionExpiryDate;
                    loanApplication.MonthlyIncome = existing.MonthlyIncome;
                    loanApplication.ExistingMonthlyObligations = existing.ExistingMonthlyObligations;
                    loanApplication.SanctionConditions = existing.SanctionConditions;
                    loanApplication.ScrutinyRemarks = existing.ScrutinyRemarks;
                    loanApplication.RejectionReason = existing.RejectionReason;
                    loanApplication.SanctionedByUserID = existing.SanctionedByUserID;
                    loanApplication.SanctionedByName = existing.SanctionedByName;
                    if (!loanApplication.RecommendedByDirectorID.HasValue && existing.RecommendedByDirectorID.HasValue)
                    {
                        loanApplication.RecommendedByDirectorID = existing.RecommendedByDirectorID;
                    }
                    if (string.IsNullOrWhiteSpace(loanApplication.LoanAccountNo) && !string.IsNullOrWhiteSpace(existing.LoanAccountNo))
                    {
                        loanApplication.LoanAccountNo = existing.LoanAccountNo;
                    }
                }

                // Normalize & validate LegacyAccountNumber uniqueness within same Branch + Loan Scheme
                loanApplication.LegacyAccountNumber = string.IsNullOrWhiteSpace(loanApplication.LegacyAccountNumber)
                    ? null
                    : loanApplication.LegacyAccountNumber.Trim();
                if (!string.IsNullOrEmpty(loanApplication.LegacyAccountNumber))
                {
                    var dupMsg = await ValidateLegacyAccountNumberUniqueAsync(
                        loanApplication.BranchID,
                        loanApplication.LoanRateID,
                        loanApplication.LegacyAccountNumber,
                        excludeApplicationId: id);
                    if (dupMsg != null)
                    {
                        return BadRequest(new { message = dupMsg });
                    }
                }

                // Sanitize 0 values to null for nullable foreign keys
                if (loanApplication.CoCustomerID.HasValue && loanApplication.CoCustomerID.Value <= 0) loanApplication.CoCustomerID = null;
                if (loanApplication.CoCustomer2ID.HasValue && loanApplication.CoCustomer2ID.Value <= 0) loanApplication.CoCustomer2ID = null;
                if (loanApplication.RecommendedByDirectorID.HasValue && loanApplication.RecommendedByDirectorID.Value <= 0) loanApplication.RecommendedByDirectorID = null;
                if (loanApplication.Guarantor1CustomerID.HasValue && loanApplication.Guarantor1CustomerID.Value <= 0) loanApplication.Guarantor1CustomerID = null;
                if (loanApplication.Guarantor2CustomerID.HasValue && loanApplication.Guarantor2CustomerID.Value <= 0) loanApplication.Guarantor2CustomerID = null;

                _context.Entry(loanApplication).State = EntityState.Modified;
                await _context.SaveChangesAsync();
                return NoContent();
            }
            catch (DbUpdateConcurrencyException)
            {
                if (!LoanApplicationExists(id))
                {
                    return NotFound();
                }
                else
                {
                    throw;
                }
            }
            catch (Exception ex)
            {
                var msg = ex.InnerException != null ? ex.InnerException.Message : ex.Message;
                return BadRequest(new { message = $"कर्ज अर्ज अद्यतनित करताना त्रुटी आली: {msg}" });
            }
        }

        // DELETE: api/LoanApplications/5
        [HttpDelete("{id}")]
        public async Task<IActionResult> DeleteLoanApplication(int id)
        {
            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var loanApplication = await _context.LoanApplications.FindAsync(id);
                if (loanApplication == null)
                {
                    return NotFound(new { message = "कर्ज अर्ज सापडला नाही." });
                }

                // Find linked LoanAccounts
                var linkedLoanAccounts = await _context.LoanAccounts.Where(l => l.LoanApplicationID == id).ToListAsync();

                // 1. Verify if any loan collections (EMIs) exist on these accounts
                foreach (var loanAcc in linkedLoanAccounts)
                {
                    bool hasCollections = await _context.LoanCollections.AnyAsync(c => c.LoanAccountID == loanAcc.LoanAccountID);
                    if (hasCollections)
                    {
                        return BadRequest(new { message = "या कर्ज अर्जाच्या खात्यावर कर्ज वसुली (Loan Collection / EMI) झालेली असल्यामुळे हा अर्ज डिलीट करता येत नाही. आधी कर्ज वसुली डिलीट करा." });
                    }
                }

                // 2. Cascade delete all linked Disbursements, Vouchers, Shares, and Savings
                foreach (var loanAcc in linkedLoanAccounts)
                {
                    var linkedDisbursements = await _context.LoanDisbursements
                        .Include(d => d.Deductions)
                        .Include(d => d.Voucher)
                        .ThenInclude(v => v!.VoucherDetails)
                        .Where(d => d.LoanAccountID == loanAcc.LoanAccountID)
                        .ToListAsync();

                    foreach (var disb in linkedDisbursements)
                    {
                        // Remove linked Deductions
                        if (disb.Deductions != null && disb.Deductions.Any())
                        {
                            _context.LoanDisbursementDeductions.RemoveRange(disb.Deductions);
                        }

                        // Reverse and remove Voucher, Shares, and Savings
                        if (disb.VoucherID.HasValue || disb.Voucher != null)
                        {
                            int vId = disb.VoucherID ?? disb.Voucher?.VoucherID ?? 0;
                            string? voucherNo = disb.Voucher?.VoucherNo;

                            if (vId > 0)
                            {
                                var linkedShareTxns = await _context.ShareTransactions.Where(st => st.VoucherId == vId).ToListAsync();
                                foreach (var st in linkedShareTxns)
                                {
                                    var shAcc = await _context.ShareAccounts.FindAsync(st.ShareAccountId);
                                    if (shAcc != null)
                                    {
                                        shAcc.TotalShareCount = Math.Max(0, shAcc.TotalShareCount - st.NumberOfShares);
                                        shAcc.TotalShareAmount = Math.Max(0, shAcc.TotalShareAmount - st.Amount);
                                        _context.Entry(shAcc).State = EntityState.Modified;
                                    }
                                    _context.ShareTransactions.Remove(st);
                                }

                                if (!string.IsNullOrEmpty(voucherNo))
                                {
                                    var linkedSavingTxns = await _context.SavingTransactions.Where(st => st.VoucherNo == voucherNo).ToListAsync();
                                    foreach (var st in linkedSavingTxns)
                                    {
                                        var savAcc = await _context.SavingAccountMasters.FindAsync(st.SavingAccountID);
                                        if (savAcc != null)
                                        {
                                            savAcc.CurrentBalance = Math.Max(0, savAcc.CurrentBalance - st.Amount);
                                            _context.Entry(savAcc).State = EntityState.Modified;
                                        }
                                        _context.SavingTransactions.Remove(st);
                                    }
                                }

                                if (disb.Voucher?.VoucherDetails != null && disb.Voucher.VoucherDetails.Any())
                                {
                                    _context.VoucherDetails.RemoveRange(disb.Voucher.VoucherDetails);
                                }
                                else
                                {
                                    var details = await _context.VoucherDetails.Where(vd => vd.VoucherID == vId).ToListAsync();
                                    if (details.Any()) _context.VoucherDetails.RemoveRange(details);
                                }

                                var vObj = disb.Voucher ?? await _context.Vouchers.FindAsync(vId);
                                if (vObj != null) _context.Vouchers.Remove(vObj);
                            }
                        }

                        _context.LoanDisbursements.Remove(disb);
                    }

                    // Clean up Gold Loan Details
                    var goldDetails = await _context.GoldLoanDetails.Where(g => g.LoanAccountID == loanAcc.LoanAccountID).ToListAsync();
                    if (goldDetails.Any()) _context.GoldLoanDetails.RemoveRange(goldDetails);

                    // Clean up Installment Schedules
                    var schedules = await _context.LoanInstallmentSchedules.Where(s => s.LoanAccountID == loanAcc.LoanAccountID).ToListAsync();
                    if (schedules.Any()) _context.LoanInstallmentSchedules.RemoveRange(schedules);

                    // Clean up Collateral Compliance Logs
                    var collateralLogs = await _context.CollateralComplianceLogs.Where(c => c.LoanAccountID == loanAcc.LoanAccountID).ToListAsync();
                    if (collateralLogs.Any()) _context.CollateralComplianceLogs.RemoveRange(collateralLogs);
                }

                // Clean up Application-level GoldLoanDetails
                var appGold = await _context.GoldLoanDetails.Where(g => g.LoanApplicationID == id).ToListAsync();
                if (appGold.Any()) _context.GoldLoanDetails.RemoveRange(appGold);

                // 3. Remove Loan Accounts and Application
                if (linkedLoanAccounts.Any())
                {
                    _context.LoanAccounts.RemoveRange(linkedLoanAccounts);
                }

                _context.LoanApplications.Remove(loanApplication);
                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                return NoContent();
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                var msg = ex.Message + (ex.InnerException != null ? " | " + ex.InnerException.Message : "");
                return BadRequest(new { message = $"कर्ज अर्ज डिलीट करताना त्रुटी आली: {msg}" });
            }
        }

        // GET: api/LoanApplications/5/appraisal-summary
        [HttpGet("{id}/appraisal-summary")]
        public async Task<IActionResult> GetAppraisalSummary(int id)
        {
            var sessionDate = User.GetSessionBusinessDate(Request);
            var sessionCutoffEnd = User.ResolveSessionCutoffEnd(Request);
            var effectiveToday = sessionDate ?? DateTime.Today;

            var app = await _context.LoanApplications
                .AsNoTracking()
                .Include(a => a.Customer)
                .Include(a => a.LoanRate)
                .Include(a => a.Guarantor1Customer)
                .Include(a => a.Guarantor2Customer)
                .Include(a => a.RecommendedByDirector)
                .FirstOrDefaultAsync(a => a.LoanApplicationID == id);

            if (app == null) return NotFound(new { message = "कर्ज अर्ज सापडला नाही." });

            async Task<object?> BuildPersonExposureAsync(int? customerId)
            {
                if (!customerId.HasValue || customerId.Value <= 0) return null;
                int custId = customerId.Value;

                var cust = await _context.Customers.AsNoTracking().FirstOrDefaultAsync(c => c.CustomerID == custId);
                var mem = await _context.Members.AsNoTracking().FirstOrDefaultAsync(m => m.CustomerID == custId);
                int? memId = mem?.MemberID;

                var shareQ = memId.HasValue
                    ? _context.ShareAccounts.AsNoTracking().Where(s => s.MemberId == memId.Value)
                    : null;
                var savQ = _context.SavingAccountMasters.AsNoTracking().Where(s => s.CustomerID == custId && s.Status == "Active");
                var ownLoansQ = _context.LoanAccounts.AsNoTracking()
                    .Where(l => (l.CustomerID == custId || l.CoCustomerID == custId || l.CoCustomer2ID == custId || (memId.HasValue && l.MemberID == memId.Value)) && l.Status == "Active");
                var guarLoansQ = _context.LoanAccounts.AsNoTracking()
                    .Include(l => l.LoanApplication)
                    .Where(l => l.Status == "Active" &&
                                (l.Guarantor1CustomerID == custId || l.Guarantor2CustomerID == custId ||
                                 (l.LoanApplication != null && (l.LoanApplication.Guarantor1CustomerID == custId || l.LoanApplication.Guarantor2CustomerID == custId))));

                if (sessionCutoffEnd.HasValue)
                {
                    var cutoff = sessionCutoffEnd.Value;
                    if (shareQ != null) shareQ = shareQ.Where(s => s.OpeningDate <= cutoff);
                    savQ = savQ.Where(s => s.OpeningDate <= cutoff);
                    ownLoansQ = ownLoansQ.Where(l => (l.LoanDisbursementDate ?? l.OpeningDate) <= cutoff);
                    guarLoansQ = guarLoansQ.Where(l => (l.LoanDisbursementDate ?? l.OpeningDate) <= cutoff);
                }

                int sharesCount = shareQ != null ? (await shareQ.SumAsync(s => (int?)s.TotalShareCount) ?? 0) : 0;
                decimal sharesBalance = shareQ != null ? (await shareQ.SumAsync(s => (decimal?)s.TotalShareAmount) ?? 0m) : 0m;
                decimal savingsBalance = await savQ.SumAsync(s => (decimal?)s.CurrentBalance) ?? 0m;

                var ownLoans = await ownLoansQ.ToListAsync();
                var guarLoans = await guarLoansQ.ToListAsync();

                decimal ownOutstanding = ownLoans.Sum(l => l.PrincipalBalance + l.InterestBalance + l.OverdueInterestBalance);
                decimal ownOverdue = ownLoans.Where(l => l.OverdueInterestBalance > 0 || (l.MaturityDate.HasValue && l.MaturityDate.Value.Date < effectiveToday.Date))
                    .Sum(l => l.PrincipalBalance + l.InterestBalance + l.OverdueInterestBalance);
                bool hasOverdueOwnLoan = ownLoans.Any(l => l.OverdueInterestBalance > 0 || (l.MaturityDate.HasValue && l.MaturityDate.Value.Date < effectiveToday.Date));

                decimal guarOutstanding = guarLoans.Sum(l => l.PrincipalBalance + l.InterestBalance + l.OverdueInterestBalance);
                bool hasOverdueGuarLoan = guarLoans.Any(l => l.OverdueInterestBalance > 0 || (l.MaturityDate.HasValue && l.MaturityDate.Value.Date < effectiveToday.Date));

                string fullName = cust != null
                    ? string.Join(" ", new[] { cust.FirstName, cust.MiddleName, cust.LastName }.Where(x => !string.IsNullOrWhiteSpace(x))).Trim()
                    : "-";

                return new
                {
                    customerId = custId,
                    fullName,
                    cifNo = cust?.CIFNo ?? "",
                    memberCode = mem?.MemberCode ?? "",
                    membershipType = mem?.MembershipType ?? (mem != null ? "Regular" : "NonMember"),
                    isRegularMember = mem != null && !string.Equals(mem.MembershipType, "Nominal", StringComparison.OrdinalIgnoreCase),
                    sharesCount,
                    sharesBalance,
                    savingsBalance,
                    ownActiveLoansCount = ownLoans.Count,
                    ownLoanOutstanding = ownOutstanding,
                    ownOverdueAmount = ownOverdue,
                    hasOverdueOwnLoan,
                    activeGuaranteedLoansCount = guarLoans.Count,
                    totalGuaranteedOutstanding = guarOutstanding,
                    hasOverdueGuaranteedLoan = hasOverdueGuarLoan,
                    isGuarantorCapExceeded = guarLoans.Count >= 2
                };
            }

            var borrowerProfile = await BuildPersonExposureAsync(app.CustomerID);
            var guarantor1Profile = await BuildPersonExposureAsync(app.Guarantor1CustomerID);
            var guarantor2Profile = await BuildPersonExposureAsync(app.Guarantor2CustomerID);

            var goldDetails = await _context.GoldLoanDetails
                .AsNoTracking()
                .Where(g => g.LoanApplicationID == id)
                .ToListAsync();

            var depositCollaterals = await _context.LoanDepositCollaterals
                .AsNoTracking()
                .Where(c => c.LoanApplicationID == id)
                .ToListAsync();

            decimal goldVal = goldDetails.Sum(g => g.EstimatedValue > 0 ? g.EstimatedValue : (g.NetWeight * g.GoldRatePerGram));
            decimal goldNetWt = goldDetails.Sum(g => g.NetWeight);
            int goldCount = goldDetails.Sum(g => g.Quantity > 0 ? g.Quantity : 1);

            decimal depVal = depositCollaterals.Sum(c => c.LienAmount > 0 ? c.LienAmount : (c.CurrentDepositBalance > 0 ? c.CurrentDepositBalance : c.DepositAmount));
            decimal effectiveCollateralValue = Math.Max(app.SecurityValue, Math.Max(goldVal, depVal));
            decimal maxLtvPct = (app.LoanRate != null && app.LoanRate.MaxLtvPercentage > 0m) ? app.LoanRate.MaxLtvPercentage : 85m;
            bool isCollateralScheme = app.LoanRate != null &&
                                      !string.IsNullOrWhiteSpace(app.LoanRate.CollateralCategory) &&
                                      !string.Equals(app.LoanRate.CollateralCategory, "None", StringComparison.OrdinalIgnoreCase);

            decimal maxEligibleByLtv = effectiveCollateralValue > 0m
                ? Math.Round(effectiveCollateralValue * maxLtvPct / 100m, 2, MidpointRounding.AwayFromZero)
                : 0m;

            decimal shareFaceValue = await Helpers.ShareLedgerHelper.GetEffectiveShareFaceValueAsync(_context, memberType: "Regular");

            return Ok(new
            {
                loanApplicationId = app.LoanApplicationID,
                applicationNo = app.ApplicationNo,
                requestedAmount = app.RequestedAmount,
                shareFaceValue = shareFaceValue > 0 ? shareFaceValue : 100m,
                borrower = borrowerProfile,
                guarantor1 = guarantor1Profile,
                guarantor2 = guarantor2Profile,
                collateral = new
                {
                    collateralCategory = app.LoanRate?.CollateralCategory ?? "None",
                    isCollateralScheme,
                    securityDetails = app.SecurityDetails ?? "",
                    securityValue = app.SecurityValue,
                    goldItemsCount = goldCount,
                    goldNetWeight = goldNetWt,
                    goldValuation = goldVal,
                    pledgedDepositsCount = depositCollaterals.Count,
                    pledgedDepositsValue = depVal,
                    effectiveCollateralValue,
                    maxLtvPercentage = maxLtvPct,
                    maxEligibleByLtv
                }
            });
        }

        public class LoanSanctionRequestDto
        {
            public string SanctionStatus { get; set; } = "Sanctioned"; // Sanctioned, OnHold, Rejected, Pending
            public string? SanctionNo { get; set; }
            public DateTime? SanctionDate { get; set; }
            public string? SanctionAuthority { get; set; }
            public string? ResolutionNo { get; set; }
            public DateTime? BoardMeetingDate { get; set; }
            public bool IsRatificationPending { get; set; }
            public int? RecommendedByDirectorID { get; set; }
            public decimal? RecommendedAmount { get; set; }
            public decimal? SanctionedAmount { get; set; }
            public decimal? SanctionedInterestRate { get; set; }
            public int? SanctionedDurationMonths { get; set; }
            public string? InstallmentFrequency { get; set; }
            public int? SanctionedNoOfInstallments { get; set; }
            public decimal? SanctionedInstallmentAmount { get; set; }
            public int MoratoriumMonths { get; set; }
            public string? DisbursementModeAllowed { get; set; }
            public int? SanctionValidityDays { get; set; }
            public decimal? MonthlyIncome { get; set; }
            public decimal? ExistingMonthlyObligations { get; set; }
            public int? Guarantor1CustomerID { get; set; }
            public int? Guarantor2CustomerID { get; set; }
            public string? SecurityDetails { get; set; }
            public decimal? SecurityValue { get; set; }
            public string? Purpose { get; set; }
            public string? SanctionConditions { get; set; }
            public string? ScrutinyRemarks { get; set; }
            public string? RejectionReason { get; set; }
        }

        // POST: api/LoanApplications/5/sanction
        [HttpPost("{id}/sanction")]
        public async Task<IActionResult> SanctionLoanApplication(int id, [FromBody] LoanSanctionRequestDto req)
        {
            try
            {
                var userContext = GetCurrentUserContext();
                bool isHoOrAdmin = Bhisi.Api.Helpers.UserContextExtensions.IsHeadOfficeRole(userContext.role);
                var sessionDate = User.GetSessionBusinessDate(Request);

                var app = await _context.LoanApplications
                    .Include(a => a.Branch)
                    .Include(a => a.LoanRate)
                    .FirstOrDefaultAsync(a => a.LoanApplicationID == id);

                if (app == null)
                {
                    return NotFound(new { message = "कर्ज अर्ज सापडला नाही." });
                }

                if (!isHoOrAdmin && app.BranchID != userContext.branchId)
                {
                    return BadRequest(new { message = $"सुरक्षा उल्लंघन: तुम्ही शाखा क्र. {userContext.branchId} चे ऑपरेटर आहात. शाखा क्र. {app.BranchID} च्या अर्जास मंजुरी देता येत नाही." });
                }

                var linkedAccount = await _context.LoanAccounts
                    .FirstOrDefaultAsync(l => l.LoanApplicationID == id ||
                                              (!string.IsNullOrEmpty(app.LoanAccountNo) && l.LoanAccountNo == app.LoanAccountNo));

                decimal alreadyDisbursed = 0m;
                if (linkedAccount != null)
                {
                    alreadyDisbursed = await _context.LoanDisbursements
                        .Where(d => d.LoanAccountID == linkedAccount.LoanAccountID &&
                                    (d.Voucher == null || (d.Voucher.Status != "Rejected" && d.Voucher.Status != "Cancelled")))
                        .SumAsync(d => (decimal?)d.DisbursementAmount) ?? 0m;
                }

                string targetStatus = string.IsNullOrWhiteSpace(req.SanctionStatus) ? "Sanctioned" : req.SanctionStatus.Trim();

                if (alreadyDisbursed > 0m && !string.Equals(targetStatus, "Sanctioned", StringComparison.OrdinalIgnoreCase))
                {
                    return BadRequest(new { message = $"या कर्ज अर्जावर आधीच ₹{alreadyDisbursed:N2} चे कर्ज वाटप झालेले असल्यामुळे मंजुरी रद्द, होल्ड किंवा नामंजूर करता येत नाही." });
                }

                // Validate Guarantors if updated during Sanction
                int borrowerCustId = app.CustomerID ?? 0;
                int? g1Id = (req.Guarantor1CustomerID.HasValue && req.Guarantor1CustomerID.Value > 0) ? req.Guarantor1CustomerID.Value : null;
                int? g2Id = (req.Guarantor2CustomerID.HasValue && req.Guarantor2CustomerID.Value > 0) ? req.Guarantor2CustomerID.Value : null;
                int? dirId = (req.RecommendedByDirectorID.HasValue && req.RecommendedByDirectorID.Value > 0) ? req.RecommendedByDirectorID.Value : null;

                if (g1Id.HasValue && g1Id.Value == borrowerCustId)
                {
                    return BadRequest(new { message = "कर्जदार स्वतःच स्वतःचा जामीनदार १ असू शकत नाही." });
                }
                if (g2Id.HasValue && g2Id.Value == borrowerCustId)
                {
                    return BadRequest(new { message = "कर्जदार स्वतःच स्वतःचा जामीनदार २ असू शकत नाही." });
                }
                if (g1Id.HasValue && g2Id.HasValue && g1Id.Value == g2Id.Value)
                {
                    return BadRequest(new { message = "जामीनदार १ आणि जामीनदार २ एकच व्यक्ती असू शकत नाहीत." });
                }

                if (string.Equals(targetStatus, "Rejected", StringComparison.OrdinalIgnoreCase))
                {
                    if (string.IsNullOrWhiteSpace(req.RejectionReason))
                    {
                        return BadRequest(new { message = "कर्ज अर्ज नामंजूर करताना नामंजूर करण्याचे कारण (Rejection Reason) लिहिणे अनिवार्य आहे." });
                    }
                    app.SanctionStatus = "Rejected";
                    app.RejectionReason = req.RejectionReason.Trim();
                    app.ScrutinyRemarks = req.ScrutinyRemarks?.Trim();
                    app.SanctionDate = (req.SanctionDate ?? sessionDate ?? DateTime.Today).Date;
                    app.SanctionedByUserID = userContext.userId;
                    app.SanctionedByName = userContext.username;
                }
                else if (string.Equals(targetStatus, "OnHold", StringComparison.OrdinalIgnoreCase))
                {
                    if (string.IsNullOrWhiteSpace(req.ScrutinyRemarks))
                    {
                        return BadRequest(new { message = "अर्ज होल्ड / त्रुटी पूर्ततेसाठी प्रलंबित ठेवताना छाननी अभिप्राय (Scrutiny Remarks) लिहिणे आवश्यक आहे." });
                    }
                    app.SanctionStatus = "OnHold";
                    app.ScrutinyRemarks = req.ScrutinyRemarks.Trim();
                    app.SanctionedByUserID = userContext.userId;
                    app.SanctionedByName = userContext.username;
                }
                else if (string.Equals(targetStatus, "Pending", StringComparison.OrdinalIgnoreCase))
                {
                    app.SanctionStatus = "Pending";
                    app.ScrutinyRemarks = req.ScrutinyRemarks?.Trim();
                }
                else
                {
                    // Target = Sanctioned
                    DateTime effSanctionDate = (req.SanctionDate ?? sessionDate ?? DateTime.Today).Date;
                    DateTime maxAllowedDate = (sessionDate ?? DateTime.Today).Date;
                    if (effSanctionDate > DateTime.Today || effSanctionDate > maxAllowedDate)
                    {
                        return BadRequest(new { message = "कर्ज मंजुरी दिनांक भविष्यातील (Future Date) किंवा लॉगिन कामकाज तारखेपुढील असू शकत नाही." });
                    }
                    if (effSanctionDate < app.ApplicationDate.Date)
                    {
                        return BadRequest(new { message = $"कर्ज मंजुरी दिनांक ({effSanctionDate:dd/MM/yyyy}) हा अर्ज दिनांकाच्या ({app.ApplicationDate:dd/MM/yyyy}) आधीचा असू शकत नाही." });
                    }

                    var closedFy = await _context.FinancialYears
                        .AsNoTracking()
                        .FirstOrDefaultAsync(fy => fy.IsClosed && effSanctionDate >= fy.StartDate.Date && effSanctionDate <= fy.EndDate.Date);
                    if (closedFy != null)
                    {
                        return BadRequest(new { message = $"निवडलेला मंजुरी दिनांक बंद झालेल्या आर्थिक वर्षात ({closedFy.YearCode}) मोडत असल्याने मंजुरी जतन करता येत नाही." });
                    }

                    decimal sancAmt = req.SanctionedAmount ?? 0m;
                    if (sancAmt <= 0m)
                    {
                        return BadRequest(new { message = "कृपया वैध मंजूर कर्ज रक्कम (Sanctioned Amount) प्रविष्ट करा." });
                    }
                    if (alreadyDisbursed > 0m && sancAmt < alreadyDisbursed)
                    {
                        return BadRequest(new { message = $"मंजूर रक्कम (₹{sancAmt:N2}) ही आधीच वाटप झालेल्या रकमेपेक्षा (₹{alreadyDisbursed:N2}) कमी असू शकत नाही!" });
                    }

                    decimal sancRate = req.SanctionedInterestRate ?? app.InterestRate;
                    int sancMonths = req.SanctionedDurationMonths ?? app.DurationMonths;
                    int sancInstCount = req.SanctionedNoOfInstallments ?? app.NoOfInstallments;
                    decimal sancInstAmt = req.SanctionedInstallmentAmount ?? app.InstallmentAmount;

                    if (sancRate <= 0m || sancMonths <= 0 || sancInstCount <= 0)
                    {
                        return BadRequest(new { message = "कृपया वैध मंजूर व्याजदर, मंजूर मुदत व हप्ते संख्या प्रविष्ट करा." });
                    }

                    string authority = string.IsNullOrWhiteSpace(req.SanctionAuthority) ? "संचालक मंडळ सभा" : req.SanctionAuthority.Trim();
                    bool requiresBoardRes = (authority.Contains("संचालक") || authority.Contains("समिती") || authority.Contains("Board") || authority.Contains("Committee")) && !req.IsRatificationPending;
                    if (requiresBoardRes && string.IsNullOrWhiteSpace(req.ResolutionNo))
                    {
                        return BadRequest(new { message = "संचालक मंडळ / कर्ज समिती मंजुरीसाठी ठराव क्रमांक (Resolution No.) प्रविष्ट करणे अनिवार्य आहे (किंवा 'पुढील सभेत कार्योत्तर मंजुरी बाकी' पर्याय निवडा)." });
                    }

                    if (string.IsNullOrWhiteSpace(app.SanctionNo))
                    {
                        app.SanctionNo = !string.IsNullOrWhiteSpace(req.SanctionNo) && req.SanctionNo != "AUTO"
                            ? req.SanctionNo.Trim()
                            : await BuildNextSanctionNoAsync(app.BranchID, effSanctionDate);
                    }

                    int validityDays = req.SanctionValidityDays.HasValue && req.SanctionValidityDays.Value > 0 ? req.SanctionValidityDays.Value : 30;

                    app.SanctionStatus = "Sanctioned";
                    app.SanctionDate = effSanctionDate;
                    app.SanctionAuthority = authority;
                    app.ResolutionNo = string.IsNullOrWhiteSpace(req.ResolutionNo) ? null : req.ResolutionNo.Trim();
                    app.BoardMeetingDate = req.BoardMeetingDate?.Date;
                    app.IsRatificationPending = req.IsRatificationPending;
                    app.RecommendedAmount = req.RecommendedAmount ?? sancAmt;
                    app.SanctionedAmount = sancAmt;
                    app.SanctionedInterestRate = sancRate;
                    app.SanctionedDurationMonths = sancMonths;
                    app.SanctionedNoOfInstallments = sancInstCount;
                    app.SanctionedInstallmentAmount = sancInstAmt;
                    app.MoratoriumMonths = Math.Max(0, req.MoratoriumMonths);
                    app.DisbursementModeAllowed = string.IsNullOrWhiteSpace(req.DisbursementModeAllowed) ? "Single" : req.DisbursementModeAllowed.Trim();
                    app.SanctionValidityDays = validityDays;
                    app.SanctionExpiryDate = effSanctionDate.AddDays(validityDays);
                    app.MonthlyIncome = req.MonthlyIncome;
                    app.ExistingMonthlyObligations = req.ExistingMonthlyObligations;
                    app.SanctionConditions = string.IsNullOrWhiteSpace(req.SanctionConditions) ? null : req.SanctionConditions.Trim();
                    app.ScrutinyRemarks = string.IsNullOrWhiteSpace(req.ScrutinyRemarks) ? null : req.ScrutinyRemarks.Trim();
                    app.RejectionReason = null;
                    app.SanctionedByUserID = userContext.userId;
                    app.SanctionedByName = userContext.username;

                    // Sync effective loan terms on application for seamless downstream reading
                    app.InterestRate = sancRate;
                    app.DurationMonths = sancMonths;
                    if (!string.IsNullOrWhiteSpace(req.InstallmentFrequency))
                    {
                        app.InstallmentFrequency = req.InstallmentFrequency.Trim();
                    }
                    app.NoOfInstallments = sancInstCount;
                    app.InstallmentAmount = sancInstAmt;

                    if (linkedAccount != null)
                    {
                        linkedAccount.SanctionedAmount = sancAmt;
                        linkedAccount.SanctionDate = app.SanctionDate;
                        linkedAccount.ResolutionNo = app.ResolutionNo;
                        _context.Entry(linkedAccount).State = EntityState.Modified;
                    }
                }

                // Apply verified guarantor, director, purpose & security updates from Sanction review
                if (req.Guarantor1CustomerID.HasValue) app.Guarantor1CustomerID = g1Id;
                if (req.Guarantor2CustomerID.HasValue) app.Guarantor2CustomerID = g2Id;
                if (req.RecommendedByDirectorID.HasValue) app.RecommendedByDirectorID = dirId;
                if (req.SecurityDetails != null) app.SecurityDetails = req.SecurityDetails.Trim();
                if (req.SecurityValue.HasValue && req.SecurityValue.Value >= 0m) app.SecurityValue = req.SecurityValue.Value;
                if (req.Purpose != null) app.Purpose = string.IsNullOrWhiteSpace(req.Purpose) ? null : req.Purpose.Trim();

                _context.Entry(app).State = EntityState.Modified;
                await _context.SaveChangesAsync();

                var enriched = await _context.LoanApplications
                    .AsNoTracking()
                    .AsSplitQuery()
                    .Include(a => a.Branch)
                    .Include(a => a.Customer)
                    .Include(a => a.CoCustomer)
                    .Include(a => a.CoCustomer2)
                    .Include(a => a.LoanRate)
                    .Include(a => a.Guarantor1Customer)
                    .Include(a => a.Guarantor2Customer)
                    .Include(a => a.RecommendedByDirector)
                    .FirstOrDefaultAsync(a => a.LoanApplicationID == id);

                if (enriched != null)
                {
                    await EnrichApplicationDisbursementStatus(new List<LoanApplication> { enriched }, User.ResolveSessionCutoffEnd(Request));
                }

                return Ok(enriched ?? app);
            }
            catch (Exception ex)
            {
                var msg = ex.InnerException != null ? ex.InnerException.Message : ex.Message;
                return BadRequest(new { message = $"कर्ज मंजुरी प्रक्रिया जतन करताना त्रुटी आली: {msg}" });
            }
        }

        private async Task<string?> ValidateLegacyAccountNumberUniqueAsync(
            int branchId,
            int loanRateId,
            string cleanLegacyNo,
            int? excludeApplicationId)
        {
            var dupAcc = await _context.LoanAccounts
                .AsNoTracking()
                .FirstOrDefaultAsync(l =>
                    l.BranchID == branchId &&
                    l.LoanRateID == loanRateId &&
                    l.LegacyAccountNumber != null &&
                    l.LegacyAccountNumber.Trim() == cleanLegacyNo &&
                    (!excludeApplicationId.HasValue || l.LoanApplicationID != excludeApplicationId.Value));
            if (dupAcc != null)
            {
                return $"जुना कर्ज खाते क्रमांक '{cleanLegacyNo}' हा या योजनेमध्ये आधीच कर्ज खाते क्र. '{dupAcc.LoanAccountNo}' साठी नोंदवला गेला आहे! एकाच योजनेत जुना खाते क्र. डबल घेता येत नाही.";
            }

            var dupApp = await _context.LoanApplications
                .AsNoTracking()
                .FirstOrDefaultAsync(a =>
                    a.BranchID == branchId &&
                    a.LoanRateID == loanRateId &&
                    a.LegacyAccountNumber != null &&
                    a.LegacyAccountNumber.Trim() == cleanLegacyNo &&
                    a.SanctionStatus != "Rejected" &&
                    a.SanctionStatus != "Cancelled" &&
                    (!excludeApplicationId.HasValue || a.LoanApplicationID != excludeApplicationId.Value));
            if (dupApp != null)
            {
                return $"जुना कर्ज खाते क्रमांक '{cleanLegacyNo}' हा या योजनेमध्ये आधीच कर्ज अर्ज क्र. '{dupApp.ApplicationNo}' साठी आरक्षित आहे! कृपया पुढील क्रमांक निवडा.";
            }

            return null;
        }

        private bool LoanApplicationExists(int id)
        {
            return _context.LoanApplications.Any(e => e.LoanApplicationID == id);
        }
    }
}
