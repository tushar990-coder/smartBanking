using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Bhisi.Api.Filters;
using Bhisi.Api.Helpers;

namespace Bhisi.Api.Controllers
{
    public class PigmyOpenAccountDto
    {
        public string? AccountNo { get; set; }
        public string? LegacyAccountNumber { get; set; }
        public int CustomerID { get; set; }
        public int BranchID { get; set; }
        public int PigmySchemeID { get; set; }
        public int PigmyAgentID { get; set; }
        public DateTime OpeningDate { get; set; }
        public decimal OpeningBalance { get; set; }
        public decimal OpeningPayableInterest { get; set; } = 0m;
        public string? PaymentMode { get; set; } = "Cash";
        public int? BankLedgerId { get; set; }
        
        // For migration 
        public string? FinancialYear { get; set; }
        public DateTime? AsOfDate { get; set; }
    }

    public class PigmyOpeningImportRowDto
    {
        public int RowNumber { get; set; }
        public int? BranchID { get; set; }
        public string? BranchCodeOrName { get; set; }
        public int? CustomerID { get; set; }
        public string? CustomerCif { get; set; }
        public int? PigmySchemeID { get; set; }
        public string? SchemeCodeOrName { get; set; }
        public int? PigmyAgentID { get; set; }
        public string? AgentCodeOrName { get; set; }
        public string? AccountNo { get; set; }
        public string? LegacyAccountNumber { get; set; }
        public DateTime? OpeningDate { get; set; }
        public decimal OpeningBalance { get; set; }
        public decimal OpeningPayableInterest { get; set; } = 0m;
        public decimal DailyDepositAmount { get; set; } = 100m;
        public string? FinancialYear { get; set; }
        public DateTime? AsOfDate { get; set; }
    }

    public class PigmyOpeningImportRequestDto
    {
        public int BranchID { get; set; } = 0;
        public string? FinancialYear { get; set; }
        public DateTime? AsOfDate { get; set; }
        public List<PigmyOpeningImportRowDto> Rows { get; set; } = new List<PigmyOpeningImportRowDto>();
    }

    public class PigmyBulkReassignBranchRequestDto
    {
        public int TargetBranchID { get; set; }
        public List<int> AccountIds { get; set; } = new List<int>();
        public bool RegenerateAccountNo { get; set; } = true;
    }

    [Route("api/[controller]")]
    [ApiController]
    [Microsoft.AspNetCore.Authorization.Authorize]
    public class PigmyAccountsController : ControllerBase
    {
        private readonly AppDbContext _context;

        public PigmyAccountsController(AppDbContext context)
        {
            _context = context;
        }

        // Helper class for Modulo-10 Luhn Check Digit calculation and validation
        public static class LuhnHelper
        {
            public static int CalculateCheckDigit(string digits)
            {
                int sum = 0;
                bool alternate = true;
                for (int i = digits.Length - 1; i >= 0; i--)
                {
                    int d = digits[i] - '0';
                    if (alternate)
                    {
                        d *= 2;
                        if (d > 9) d -= 9;
                    }
                    sum += d;
                    alternate = !alternate;
                }
                int mod = sum % 10;
                return (mod == 0) ? 0 : 10 - mod;
            }

            public static bool ValidateAccountNo(string fullAccountNo)
            {
                if (string.IsNullOrWhiteSpace(fullAccountNo)) return false;
                var digitsOnly = new string(fullAccountNo.Where(char.IsDigit).ToArray());
                if (digitsOnly.Length != 14) return false;
                string prefix13 = digitsOnly.Substring(0, 13);
                int expectedCheck = CalculateCheckDigit(prefix13);
                return (digitsOnly[13] - '0') == expectedCheck;
            }

            public static string Format14Digit(string accountNo)
            {
                if (string.IsNullOrWhiteSpace(accountNo)) return "";
                var d = new string(accountNo.Where(char.IsDigit).ToArray());
                if (d.Length == 14)
                {
                    return $"{d.Substring(0, 3)}-{d.Substring(3, 3)}-{d.Substring(6, 7)}-{d.Substring(13, 1)}";
                }
                return accountNo;
            }
        }

        private async Task SyncSequenceWithAccountNoAsync(int branchId, int schemeCodeNum, string accountNo)
        {
            if (string.IsNullOrWhiteSpace(accountNo)) return;
            var digitsOnly = new string(accountNo.Where(char.IsDigit).ToArray());
            if (digitsOnly.Length == 14)
            {
                string seqPart = digitsOnly.Substring(6, 7);
                if (int.TryParse(seqPart, out int sVal) && sVal > 0)
                {
                    var seq = await _context.PigmyAccountSequences
                        .FirstOrDefaultAsync(s => s.BranchID == branchId && s.SchemeCodeNumeric == schemeCodeNum);
                    if (seq != null)
                    {
                        if (sVal > seq.LastSequenceNumber)
                        {
                            seq.LastSequenceNumber = sVal;
                            seq.UpdatedOn = DateTime.UtcNow;
                            await _context.SaveChangesAsync();
                        }
                    }
                    else
                    {
                        _context.PigmyAccountSequences.Add(new PigmyAccountSequence
                        {
                            BranchID = branchId,
                            SchemeCodeNumeric = schemeCodeNum,
                            LastSequenceNumber = sVal,
                            UpdatedOn = DateTime.UtcNow
                        });
                        await _context.SaveChangesAsync();
                    }
                }
            }
        }

        // CBS Standard 14-digit Account Generator: [3-digit Branch] + [3-digit Scheme (301, 302...)] + [7-digit Sequence] + [1-digit Checksum]
        private async Task<string> GenerateNextPigmyAccountNo(int branchId, int? schemeId = null, bool incrementSequence = false)
        {
            return await Bhisi.Api.Helpers.AccountNumberHelper.GenerateNextPigmyAccountNo(_context, branchId, schemeId, incrementSequence);
        }

        // GET: api/PigmyAccounts/next-account-no?branchId=1&schemeId=1
        [HttpGet("next-account-no")]
        public async Task<ActionResult<object>> GetNextAccountNo([FromQuery] int branchId = 1, [FromQuery] int schemeId = 1)
        {
            string nextNo = await GenerateNextPigmyAccountNo(branchId, schemeId, incrementSequence: false);
            string formattedNo = LuhnHelper.Format14Digit(nextNo);

            var existingLegacyRows = await _context.PigmyAccounts
                .AsNoTracking()
                .Where(p => p.BranchID == branchId &&
                            p.PigmySchemeID == schemeId &&
                            ((p.LegacyAccountNumber != null && p.LegacyAccountNumber != "") ||
                             (p.OldAccountNo != null && p.OldAccountNo != "")))
                .Select(p => new { p.LegacyAccountNumber, p.OldAccountNo })
                .ToListAsync();

            long maxLegacySeq = 0;
            foreach (var row in existingLegacyRows)
            {
                foreach (var rawVal in new[] { row.LegacyAccountNumber, row.OldAccountNo })
                {
                    if (string.IsNullOrWhiteSpace(rawVal)) continue;
                    var trimmed = rawVal.Trim();
                    if (long.TryParse(trimmed, out long numVal))
                    {
                        if (numVal > maxLegacySeq) maxLegacySeq = numVal;
                    }
                    else
                    {
                        var match = System.Text.RegularExpressions.Regex.Match(trimmed, @"(\d+)$");
                        if (match.Success && long.TryParse(match.Groups[1].Value, out long extractedVal))
                        {
                            if (extractedVal > maxLegacySeq) maxLegacySeq = extractedVal;
                        }
                    }
                }
            }

            string lastLegacyAccountNo = maxLegacySeq > 0 ? maxLegacySeq.ToString() : "0";
            string nextLegacyAccountNo = maxLegacySeq > 0 ? (maxLegacySeq + 1).ToString() : "1";

            return Ok(new
            {
                accountNo = nextNo,
                nextAccountNo = nextNo,
                formattedAccountNo = formattedNo,
                displayAccountNo = formattedNo,
                lastLegacyAccountNo = lastLegacyAccountNo,
                nextLegacyAccountNo = nextLegacyAccountNo,
                branchID = branchId,
                schemeId = schemeId
            });
        }

        // GET: api/PigmyAccounts
        private async Task<DateTime> ResolveOpeningCutoffDateAsync()
        {
            int initialFyId = await Helpers.BranchLedgerBalanceHelper.GetInitialFinancialYearIdAsync(_context);
            DateTime initialFyStart = initialFyId > 0
                ? await _context.FinancialYears.AsNoTracking()
                    .Where(fy => fy.FinancialYearID == initialFyId)
                    .Select(fy => fy.StartDate.Date)
                    .FirstOrDefaultAsync()
                : default;
            return initialFyStart != default ? initialFyStart.AddDays(-1) : new DateTime(2026, 3, 31);
        }

        private Task<Dictionary<int, DateTime>> GetLatestPigmyClosureDateMapAsync()
        {
            return Helpers.PigmyOpeningQueryHelper.GetApprovedClosureDateMapAsync(_context);
        }

        private Task<decimal> SumLatestPigmyOpeningBalancesAsync(
            List<int> accountIds,
            DateTime initialCutoffDate,
            Dictionary<int, DateTime> closureMap)
        {
            return Helpers.PigmyOpeningQueryHelper.SumLatestPigmyOpeningBalancesAsync(
                _context, accountIds, initialCutoffDate, closureMap);
        }

        private async Task<HashSet<int>> PopulatePigmyOpeningBalancesAsync(List<PigmyAccount> accounts)
        {
            var migratedIds = new HashSet<int>();
            if (accounts.Count == 0) return migratedIds;

            var accountIds = accounts.Select(a => a.PigmyAccountID).ToList();
            var opBalMap = new Dictionary<int, PigmyOpeningBalance>();
            for (int i = 0; i < accountIds.Count; i += 1000)
            {
                var chunk = accountIds.Skip(i).Take(1000).ToList();
                var chunkObs = await _context.PigmyOpeningBalances
                    .AsNoTracking()
                    .Where(o => chunk.Contains(o.PigmyAccountID))
                    .ToListAsync();
                foreach (var grp in chunkObs.GroupBy(o => o.PigmyAccountID))
                {
                    opBalMap[grp.Key] = grp.OrderByDescending(x => x.PigmyOpeningBalanceID).First();
                }
            }

            var missingObIds = accountIds.Where(id => !opBalMap.ContainsKey(id)).ToList();
            var preCutoffTxMap = new Dictionary<int, decimal>();
            DateTime cutoffDate = new DateTime(2026, 3, 31);
            if (missingObIds.Count > 0)
            {
                cutoffDate = await ResolveOpeningCutoffDateAsync();
                DateTime cutoffEnd = cutoffDate.AddDays(1);
                for (int i = 0; i < missingObIds.Count; i += 1000)
                {
                    var chunk = missingObIds.Skip(i).Take(1000).ToList();
                    var preRows = await _context.PigmyTransactions
                        .AsNoTracking()
                        .Where(t => chunk.Contains(t.PigmyAccountID) && t.TransactionDate < cutoffEnd)
                        .GroupBy(t => t.PigmyAccountID)
                        .Select(g => new { PigmyAccountID = g.Key, Net = g.Sum(t => t.CrAmount - t.DrAmount) })
                        .ToListAsync();
                    foreach (var pr in preRows)
                    {
                        if (pr.Net > 0m)
                        {
                            preCutoffTxMap[pr.PigmyAccountID] = Math.Round(pr.Net, 2, MidpointRounding.AwayFromZero);
                        }
                    }
                }
            }

            foreach (var acc in accounts)
            {
                acc.FormattedAccountNo = LuhnHelper.Format14Digit(acc.AccountNo);
                if (opBalMap.TryGetValue(acc.PigmyAccountID, out var ob))
                {
                    acc.OpeningBalance = ob.MigratedBalanceAmount;
                    acc.OpeningPayableInterest = ob.OpeningPayableInterest;
                    acc.FinancialYear = ob.FinancialYear;
                    acc.AsOfDate = ob.AsOfDate;
                    migratedIds.Add(acc.PigmyAccountID);
                }
                else if (preCutoffTxMap.TryGetValue(acc.PigmyAccountID, out var preNet))
                {
                    acc.OpeningBalance = preNet;
                    acc.OpeningPayableInterest = 0m;
                    acc.AsOfDate = cutoffDate;
                    migratedIds.Add(acc.PigmyAccountID);
                }
                else
                {
                    // Never fall back to live TotalDepositedAmount so post-FY collections never inflate Opening Balance
                    acc.OpeningBalance = 0m;
                    acc.OpeningPayableInterest = 0m;
                }
            }

            return migratedIds;
        }

        // GET: api/PigmyAccounts?agentId=2&branchId=1&status=Active&excludeClosed=true&sortOrder=asc&migratedOnly=true
        [HttpGet]
        public async Task<ActionResult<IEnumerable<PigmyAccount>>> GetPigmyAccounts(
            [FromQuery] int? agentId,
            [FromQuery] int? branchId,
            [FromQuery] int? customerId,
            [FromQuery] string? status,
            [FromQuery] string? search = null,
            [FromQuery] string? sortOrder = null,
            [FromQuery] bool excludeClosed = false,
            [FromQuery] bool migratedOnly = false,
            [FromQuery] bool ignoreSessionCutoff = false,
            [FromQuery] bool lightweight = false)
        {
            var sessionDate = ignoreSessionCutoff ? null : User.GetSessionBusinessDate(Request);
            var sessionCutoffEnd = ignoreSessionCutoff ? (DateTime?)Helpers.UserContextExtensions.ResolveRealTodayCutoffEnd() : User.ResolveSessionCutoffEnd(Request);

            var query = _context.PigmyAccounts
                .AsNoTracking()
                .AsQueryable();

            if (!lightweight)
            {
                query = query
                    .AsSplitQuery()
                    .Include(p => p.Branch)
                    .Include(p => p.Customer)
                    .Include(p => p.PigmyScheme)
                    .Include(p => p.PigmyAgent);
            }

            if (sessionCutoffEnd.HasValue)
            {
                var cutoff = sessionCutoffEnd.Value;
                query = query.Where(p => p.OpeningDate <= cutoff);
            }

            if (agentId.HasValue && agentId.Value > 0)
            {
                query = query.Where(p => p.PigmyAgentID == agentId.Value);
            }

            int? effectiveBranchId = User?.Identity?.IsAuthenticated == true
                ? User.ResolveOptionalBranchId(branchId.HasValue && branchId.Value > 0 ? branchId : null)
                : (branchId.HasValue && branchId.Value > 0 ? branchId : null);

            if (effectiveBranchId.HasValue && effectiveBranchId.Value > 0)
            {
                query = query.Where(p => p.BranchID == effectiveBranchId.Value);
            }

            if (customerId.HasValue && customerId.Value > 0)
            {
                query = query.Where(p => p.CustomerID == customerId.Value);
            }

            if (!sessionDate.HasValue)
            {
                if (!string.IsNullOrWhiteSpace(status))
                {
                    query = query.Where(p => p.Status == status);
                }
                else if (excludeClosed)
                {
                    query = query.Where(p => p.Status != "Closed");
                }
            }

            if (!string.IsNullOrWhiteSpace(search))
            {
                string sTerm = search.Trim();
                string digitsOnly = new string(sTerm.Where(char.IsDigit).ToArray());
                query = query.Where(p => 
                    p.AccountNo.Contains(sTerm) ||
                    (digitsOnly.Length >= 2 && p.AccountNo.Contains(digitsOnly)) ||
                    (p.OldAccountNo != null && p.OldAccountNo.Contains(sTerm)) ||
                    (p.LegacyAccountNumber != null && p.LegacyAccountNumber.Contains(sTerm)) ||
                    (p.PreviousAccountNo != null && p.PreviousAccountNo.Contains(sTerm)) ||
                    (p.Customer != null && (
                        p.Customer.FirstName.Contains(sTerm) ||
                        (p.Customer.MiddleName != null && p.Customer.MiddleName.Contains(sTerm)) ||
                        p.Customer.LastName.Contains(sTerm) ||
                        (p.Customer.FirstNameEng != null && p.Customer.FirstNameEng.Contains(sTerm)) ||
                        (p.Customer.MiddleNameEng != null && p.Customer.MiddleNameEng.Contains(sTerm)) ||
                        (p.Customer.LastNameEng != null && p.Customer.LastNameEng.Contains(sTerm)) ||
                        (p.Customer.LegacyCustomerNo != null && p.Customer.LegacyCustomerNo.Contains(sTerm)) ||
                        (p.Customer.MobileNo != null && p.Customer.MobileNo.Contains(sTerm)) ||
                        (p.Customer.CIFNo != null && p.Customer.CIFNo.Contains(sTerm))
                    ))
                );
            }

            var orderedQuery = string.Equals(sortOrder, "asc", StringComparison.OrdinalIgnoreCase)
                ? query.OrderBy(p => p.AccountNo).ThenBy(p => p.PigmyAccountID)
                : query.OrderByDescending(p => p.PigmyAccountID);

            List<PigmyAccount> accounts;
            if (lightweight)
            {
                accounts = await orderedQuery
                    .Select(p => new PigmyAccount
                    {
                        PigmyAccountID = p.PigmyAccountID,
                        AccountNo = p.AccountNo,
                        CustomerID = p.CustomerID,
                        BranchID = p.BranchID,
                        PigmySchemeID = p.PigmySchemeID,
                        PigmyAgentID = p.PigmyAgentID,
                        OpeningDate = p.OpeningDate,
                        InterestRate = p.InterestRate,
                        MaturityDate = p.MaturityDate,
                        TotalDepositedAmount = p.TotalDepositedAmount,
                        Status = p.Status,
                        IsLienMarked = p.IsLienMarked,
                        LienLoanAccountNo = p.LienLoanAccountNo,
                        LienAmount = p.LienAmount,
                        EffectiveStartDate = p.EffectiveStartDate,
                        CurrentCycleNumber = p.CurrentCycleNumber,
                        LastWithdrawalDate = p.LastWithdrawalDate,
                        TotalWithdrawnAmount = p.TotalWithdrawnAmount,
                        LegacyAccountId = p.LegacyAccountId,
                        LegacyAccountNumber = p.LegacyAccountNumber,
                        PreviousAccountNo = p.PreviousAccountNo,
                        OldAccountNo = p.OldAccountNo,
                        DailyDepositAmount = p.DailyDepositAmount,
                        Customer = p.Customer == null ? null! : new Customer
                        {
                            CustomerID = p.Customer.CustomerID,
                            BranchID = p.Customer.BranchID,
                            CIFNo = p.Customer.CIFNo,
                            LegacyCustomerNo = p.Customer.LegacyCustomerNo,
                            FirstName = p.Customer.FirstName,
                            MiddleName = p.Customer.MiddleName,
                            LastName = p.Customer.LastName,
                            FirstNameEng = p.Customer.FirstNameEng,
                            MiddleNameEng = p.Customer.MiddleNameEng,
                            LastNameEng = p.Customer.LastNameEng,
                            MobileNo = p.Customer.MobileNo,
                            Status = p.Customer.Status
                        },
                        Branch = p.Branch == null ? null : new Branch
                        {
                            BranchID = p.Branch.BranchID,
                            BranchCode = p.Branch.BranchCode,
                            BranchName = p.Branch.BranchName
                        },
                        PigmyScheme = p.PigmyScheme == null ? null : new PigmyScheme
                        {
                            PigmySchemeID = p.PigmyScheme.PigmySchemeID,
                            BranchID = p.PigmyScheme.BranchID,
                            SchemeCode = p.PigmyScheme.SchemeCode,
                            SchemeName = p.PigmyScheme.SchemeName,
                            InterestRate = p.PigmyScheme.InterestRate,
                            DurationMonths = p.PigmyScheme.DurationMonths,
                            TenureDays = p.PigmyScheme.TenureDays,
                            InterestDaysInYear = p.PigmyScheme.InterestDaysInYear,
                            PrematureInterestRate = p.PigmyScheme.PrematureInterestRate,
                            MinDurationMonths = p.PigmyScheme.MinDurationMonths,
                            PenaltyInterestRate = p.PigmyScheme.PenaltyInterestRate,
                            InterestCalculationMethod = p.PigmyScheme.InterestCalculationMethod,
                            InterestPostingFrequency = p.PigmyScheme.InterestPostingFrequency,
                            InterestPostingMethod = p.PigmyScheme.InterestPostingMethod
                        },
                        PigmyAgent = p.PigmyAgent == null ? null : new PigmyAgent
                        {
                            PigmyAgentID = p.PigmyAgent.PigmyAgentID,
                            AgentName = p.PigmyAgent.AgentName,
                            BranchID = p.PigmyAgent.BranchID,
                            Status = p.PigmyAgent.Status
                        }
                    })
                    .ToListAsync();
            }
            else
            {
                accounts = await orderedQuery.ToListAsync();
            }

            if (lightweight && !migratedOnly)
            {
                foreach (var acc in accounts)
                {
                    acc.FormattedAccountNo = LuhnHelper.Format14Digit(acc.AccountNo);
                }
            }
            else
            {
                var migratedIds = await PopulatePigmyOpeningBalancesAsync(accounts);
                if (migratedOnly)
                {
                    accounts = accounts.Where(a => migratedIds.Contains(a.PigmyAccountID)).ToList();
                }
            }

            if (sessionDate.HasValue && sessionCutoffEnd.HasValue && accounts.Count > 0)
            {
                var cutoff = sessionCutoffEnd.Value;
                bool hasPostCutoffPigmy =
                    await _context.PigmyCollections.AsNoTracking().AnyAsync(c => c.CollectionDate > cutoff) ||
                    await _context.PigmyWithdrawals.AsNoTracking().AnyAsync(w => w.WithdrawalDate > cutoff);
                if (hasPostCutoffPigmy)
                {
                    var snaps = await PigmyOpeningQueryHelper.GetAsOfSnapshotsAsync(_context, effectiveBranchId, sessionDate.Value);
                    var snapMap = snaps.ToDictionary(s => s.PigmyAccountID);
                    foreach (var a in accounts)
                    {
                        if (snapMap.TryGetValue(a.PigmyAccountID, out var snap))
                        {
                            a.TotalDepositedAmount = snap.OpeningBalance;
                            a.Status = snap.StatusAsOf;
                        }
                    }
                }
                if (!string.IsNullOrWhiteSpace(status))
                {
                    accounts = accounts.Where(a => string.Equals(a.Status, status, StringComparison.OrdinalIgnoreCase)).ToList();
                }
                else if (excludeClosed)
                {
                    accounts = accounts.Where(a => !string.Equals(a.Status, "Closed", StringComparison.OrdinalIgnoreCase)).ToList();
                }
            }

            return accounts;
        }

        // GET: api/PigmyAccounts/AccountRegister?asOfDate=2026-03-31&branchId=1&agentId=2&schemeId=1&status=Active&sortOrder=asc
        [HttpGet("AccountRegister")]
        public async Task<IActionResult> GetAccountRegister(
            [FromQuery] DateTime? asOfDate = null,
            [FromQuery] int? branchId = null,
            [FromQuery] int? agentId = null,
            [FromQuery] int? schemeId = null,
            [FromQuery] string? status = "Active",
            [FromQuery] string? sortOrder = "asc")
        {
            DateTime targetAsOfDate = User.ResolveReportDateOrDefault(asOfDate, Request, asOfDate).Date;
            DateTime cutoffEnd = targetAsOfDate.AddDays(1);

            var query = _context.PigmyAccounts
                .AsNoTracking()
                .AsSplitQuery()
                .Include(p => p.Customer)
                .Include(p => p.PigmyScheme)
                .Include(p => p.PigmyAgent)
                .Where(p => p.OpeningDate < cutoffEnd);

            int? effectiveBranchId = User?.Identity?.IsAuthenticated == true
                ? User.ResolveOptionalBranchId(branchId.HasValue && branchId.Value > 0 ? branchId : null)
                : (branchId.HasValue && branchId.Value > 0 ? branchId : null);

            if (effectiveBranchId.HasValue && effectiveBranchId.Value > 0)
            {
                query = query.Where(p => p.BranchID == effectiveBranchId.Value);
            }

            if (agentId.HasValue && agentId.Value > 0)
            {
                query = query.Where(p => p.PigmyAgentID == agentId.Value);
            }

            if (schemeId.HasValue && schemeId.Value > 0)
            {
                query = query.Where(p => p.PigmySchemeID == schemeId.Value);
            }

            var accounts = string.Equals(sortOrder, "desc", StringComparison.OrdinalIgnoreCase)
                ? await query.OrderByDescending(p => p.AccountNo).ThenByDescending(p => p.PigmyAccountID).ToListAsync()
                : await query.OrderBy(p => p.AccountNo).ThenBy(p => p.PigmyAccountID).ToListAsync();
            if (!accounts.Any())
            {
                return Ok(new List<object>());
            }

            var accountIds = accounts.Select(a => a.PigmyAccountID).ToList();

            // Single-shot SQL aggregation of PigmyTransactions up to targetAsOfDate
            var txStats = await _context.PigmyTransactions
                .AsNoTracking()
                .Where(t => accountIds.Contains(t.PigmyAccountID) && t.TransactionDate < cutoffEnd)
                .GroupBy(t => t.PigmyAccountID)
                .Select(g => new
                {
                    PigmyAccountID = g.Key,
                    TxCount = g.Count(),
                    NetBalance = g.Sum(t => t.CrAmount - t.DrAmount),
                    LastTxDate = g.Max(t => t.TransactionDate)
                })
                .ToDictionaryAsync(x => x.PigmyAccountID);

            // Fallback opening balances for legacy accounts without PigmyTransactions entries
            var openingBals = await _context.PigmyOpeningBalances
                .AsNoTracking()
                .Where(o => accountIds.Contains(o.PigmyAccountID) && o.AsOfDate < cutoffEnd)
                .GroupBy(o => o.PigmyAccountID)
                .Select(g => new
                {
                    PigmyAccountID = g.Key,
                    Amount = g.OrderByDescending(x => x.PigmyOpeningBalanceID).Select(x => x.MigratedBalanceAmount).FirstOrDefault(),
                    AsOfDate = g.OrderByDescending(x => x.PigmyOpeningBalanceID).Select(x => x.AsOfDate).FirstOrDefault()
                })
                .ToDictionaryAsync(x => x.PigmyAccountID);

            // Historical closure dates so accounts closed AFTER targetAsOfDate appear as Active on targetAsOfDate
            var closureDates = await _context.PigmyAccountClosures
                .AsNoTracking()
                .Where(c => accountIds.Contains(c.PigmyAccountID))
                .GroupBy(c => c.PigmyAccountID)
                .Select(g => new
                {
                    PigmyAccountID = g.Key,
                    ClosureDate = g.Max(c => c.ClosureDate)
                })
                .ToDictionaryAsync(x => x.PigmyAccountID, x => x.ClosureDate);

            string normalizedStatusFilter = string.IsNullOrWhiteSpace(status) ? "Active" : status.Trim();

            var result = new List<object>();

            foreach (var acc in accounts)
            {
                decimal asOfBalance;
                DateTime? lastTxDate = null;

                if (txStats.TryGetValue(acc.PigmyAccountID, out var stat) && stat.TxCount > 0)
                {
                    asOfBalance = stat.NetBalance;
                    lastTxDate = stat.LastTxDate;
                }
                else if (openingBals.TryGetValue(acc.PigmyAccountID, out var ob))
                {
                    asOfBalance = ob.Amount;
                    lastTxDate = ob.AsOfDate;
                }
                else
                {
                    // Account opened on/before targetAsOfDate with no transactions yet on or before targetAsOfDate
                    asOfBalance = 0m;
                }

                // Determine historical status as of targetAsOfDate
                string asOfStatus = acc.Status;
                DateTime? closureDate = closureDates.TryGetValue(acc.PigmyAccountID, out var cDate) ? cDate : null;
                if (string.Equals(acc.Status, "Closed", StringComparison.OrdinalIgnoreCase))
                {
                    if (closureDate.HasValue && closureDate.Value.Date > targetAsOfDate)
                    {
                        asOfStatus = "Active";
                    }
                    else if (!closureDate.HasValue && asOfBalance > 0.01m)
                    {
                        asOfStatus = "Active";
                    }
                }

                // Filter by requested historical status
                if (!string.Equals(normalizedStatusFilter, "All", StringComparison.OrdinalIgnoreCase))
                {
                    if (string.Equals(normalizedStatusFilter, "Active", StringComparison.OrdinalIgnoreCase))
                    {
                        if (string.Equals(asOfStatus, "Closed", StringComparison.OrdinalIgnoreCase))
                        {
                            continue;
                        }
                    }
                    else if (!string.Equals(asOfStatus, normalizedStatusFilter, StringComparison.OrdinalIgnoreCase))
                    {
                        continue;
                    }
                }

                string fullName = acc.Customer != null
                    ? string.Join(" ", new[] { acc.Customer.FirstName, acc.Customer.MiddleName, acc.Customer.LastName }
                        .Where(s => !string.IsNullOrWhiteSpace(s))).Trim()
                    : "-";

                result.Add(new
                {
                    pigmyAccountID = acc.PigmyAccountID,
                    accountNo = acc.AccountNo,
                    formattedAccountNo = LuhnHelper.Format14Digit(acc.AccountNo),
                    oldAccountNo = !string.IsNullOrWhiteSpace(acc.OldAccountNo) ? acc.OldAccountNo : acc.LegacyAccountNumber,
                    legacyAccountNumber = acc.LegacyAccountNumber,
                    customerID = acc.CustomerID,
                    cifNo = acc.Customer?.CIFNo ?? "",
                    customerName = fullName,
                    fullName = fullName,
                    customer = acc.Customer == null ? null : new
                    {
                        cifNo = acc.Customer.CIFNo,
                        firstName = acc.Customer.FirstName,
                        middleName = acc.Customer.MiddleName,
                        lastName = acc.Customer.LastName,
                        mobileNo = acc.Customer.MobileNo
                    },
                    pigmySchemeID = acc.PigmySchemeID,
                    schemeName = acc.PigmyScheme?.SchemeName ?? "",
                    pigmyScheme = acc.PigmyScheme == null ? null : new { schemeName = acc.PigmyScheme.SchemeName },
                    pigmyAgentID = acc.PigmyAgentID,
                    pigmyAgent = acc.PigmyAgent == null ? null : new
                    {
                        agentName = acc.PigmyAgent.AgentName,
                        agentCode = acc.PigmyAgent.Username
                    },
                    branchID = acc.BranchID,
                    openingDate = acc.OpeningDate,
                    lastTransactionDate = lastTxDate,
                    closureDate = closureDate,
                    asOfDate = targetAsOfDate.ToString("yyyy-MM-dd"),
                    openingBalance = openingBals.TryGetValue(acc.PigmyAccountID, out var obRow) ? obRow.Amount : 0m,
                    totalDepositedAmount = asOfBalance,
                    asOfBalance = asOfBalance,
                    status = asOfStatus,
                    currentStatus = acc.Status
                });
            }

            return Ok(result);
        }

        // GET: api/PigmyAccounts/Agent/{agentId}
        [HttpGet("Agent/{agentId}")]
        public async Task<ActionResult<IEnumerable<object>>> GetAccountsByAgent(int agentId, [FromQuery] string status = "Active")
        {
            if (User.IsInRole("CUSTOMER"))
            {
                return Forbid();
            }
            if (User.IsInRole("AGENT"))
            {
                var claim = User.FindFirst("agentId")?.Value
                    ?? User.FindFirst("AgentId")?.Value
                    ?? User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value;
                if (!int.TryParse(claim, out int tokenAgentId) || tokenAgentId != agentId)
                {
                    return Forbid();
                }
            }

            // 1. Fetch records into memory first (avoids EF Core SQL translation issues with LuhnHelper and ToString)
            var sessionCutoffEnd = User.ResolveSessionCutoffEnd(Request);
            var dbQ = _context.PigmyAccounts
                .AsNoTracking()
                .Include(p => p.Customer)
                .Include(p => p.PigmyScheme)
                .Where(p => p.PigmyAgentID == agentId && (string.IsNullOrEmpty(status) || p.Status == status));
            if (sessionCutoffEnd.HasValue)
            {
                var cutoff = sessionCutoffEnd.Value;
                dbQ = dbQ.Where(p => p.OpeningDate <= cutoff);
            }
            var dbAccounts = await dbQ
                .OrderBy(p => p.AccountNo)
                .ToListAsync();

            // 2. Perform in-memory projection with full formatting and dual-casing compatibility
            var accounts = dbAccounts.Select(p => new
            {
                pigmyAccountId = p.PigmyAccountID,
                accountId = p.PigmyAccountID,
                PigmyAccountID = p.PigmyAccountID,
                accountNo = p.AccountNo,
                AccountNo = p.AccountNo,
                oldAccountNo = p.OldAccountNo ?? p.LegacyAccountNumber ?? p.PreviousAccountNo ?? "",
                OldAccountNo = p.OldAccountNo ?? p.LegacyAccountNumber ?? p.PreviousAccountNo ?? "",
                formattedAccountNo = LuhnHelper.Format14Digit(p.AccountNo),
                FormattedAccountNo = LuhnHelper.Format14Digit(p.AccountNo),
                previousAccountNo = p.PreviousAccountNo,
                PreviousAccountNo = p.PreviousAccountNo,
                legacyAccountNumber = p.LegacyAccountNumber,
                LegacyAccountNumber = p.LegacyAccountNumber,
                customerId = p.CustomerID,
                CustomerID = p.CustomerID,
                cifNo = p.Customer != null ? (p.Customer.CIFNo ?? "") : "",
                CIFNo = p.Customer != null ? (p.Customer.CIFNo ?? "") : "",
                customerName = p.Customer != null 
                    ? (p.Customer.FirstName + (string.IsNullOrWhiteSpace(p.Customer.MiddleName) ? "" : " " + p.Customer.MiddleName) + (string.IsNullOrWhiteSpace(p.Customer.LastName) ? "" : " " + p.Customer.LastName)).Trim()
                    : "",
                CustomerName = p.Customer != null 
                    ? (p.Customer.FirstName + (string.IsNullOrWhiteSpace(p.Customer.MiddleName) ? "" : " " + p.Customer.MiddleName) + (string.IsNullOrWhiteSpace(p.Customer.LastName) ? "" : " " + p.Customer.LastName)).Trim()
                    : "",
                MemberName = p.Customer != null 
                    ? (p.Customer.FirstName + (string.IsNullOrWhiteSpace(p.Customer.MiddleName) ? "" : " " + p.Customer.MiddleName) + (string.IsNullOrWhiteSpace(p.Customer.LastName) ? "" : " " + p.Customer.LastName)).Trim()
                    : "",
                CustomerNo = p.Customer != null ? (p.Customer.CIFNo ?? p.Customer.LegacyCustomerNo ?? "") : "",
                mobileNo = p.Customer != null ? (p.Customer.MobileNo ?? "") : "",
                MobileNo = p.Customer != null ? (p.Customer.MobileNo ?? "") : "",
                address = p.Customer != null ? (p.Customer.Address ?? "") : "",
                Address = p.Customer != null ? (p.Customer.Address ?? "") : "",
                schemeName = p.PigmyScheme != null ? p.PigmyScheme.SchemeName : "",
                SchemeName = p.PigmyScheme != null ? p.PigmyScheme.SchemeName : "",
                dailyDepositAmount = p.DailyDepositAmount > 0 ? p.DailyDepositAmount : 100m,
                DailyDepositAmount = p.DailyDepositAmount > 0 ? p.DailyDepositAmount : 100m,
                dailyTargetAmount = p.DailyDepositAmount > 0 ? p.DailyDepositAmount : 100m,
                DailyTargetAmount = p.DailyDepositAmount > 0 ? p.DailyDepositAmount : 100m,
                interestRate = p.InterestRate,
                InterestRate = p.InterestRate,
                currentBalance = p.TotalDepositedAmount,
                CurrentBalance = p.TotalDepositedAmount,
                totalDepositedAmount = p.TotalDepositedAmount,
                TotalDepositedAmount = p.TotalDepositedAmount,
                openingDate = p.OpeningDate.ToString("yyyy-MM-dd"),
                OpeningDate = p.OpeningDate.ToString("yyyy-MM-dd"),
                maturityDate = p.MaturityDate.ToString("yyyy-MM-dd"),
                MaturityDate = p.MaturityDate.ToString("yyyy-MM-dd"),
                status = p.Status,
                Status = p.Status
            }).ToList();

            return Ok(accounts);
        }

        // GET: api/PigmyAccounts/Customer/{customerId}
        [HttpGet("Customer/{customerId}")]
        public async Task<ActionResult<IEnumerable<PigmyAccount>>> GetAccountsByCustomer(int customerId)
        {
            var sessionCutoffEnd = User.ResolveSessionCutoffEnd(Request);
            var q = _context.PigmyAccounts
                .AsNoTracking()
                .AsSplitQuery()
                .Include(p => p.Customer)
                .Include(p => p.PigmyScheme)
                .Include(p => p.PigmyAgent)
                .Where(p => p.CustomerID == customerId);
            if (sessionCutoffEnd.HasValue)
            {
                var cutoff = sessionCutoffEnd.Value;
                q = q.Where(p => p.OpeningDate <= cutoff);
            }
            var accounts = await q
                .OrderByDescending(p => p.PigmyAccountID)
                .ToListAsync();

            await PopulatePigmyOpeningBalancesAsync(accounts);
            return accounts;
        }

        // GET: api/PigmyAccounts/5
        [HttpGet("{id}")]
        public async Task<ActionResult<PigmyAccount>> GetPigmyAccount(int id)
        {
            var sessionCutoffEnd = User.ResolveSessionCutoffEnd(Request);
            var pigmyAccount = await _context.PigmyAccounts
                .AsNoTracking()
                .AsSplitQuery()
                .Include(p => p.Customer)
                .Include(p => p.PigmyScheme)
                .Include(p => p.PigmyAgent)
                .FirstOrDefaultAsync(p => p.PigmyAccountID == id);

            if (pigmyAccount == null || (sessionCutoffEnd.HasValue && pigmyAccount.OpeningDate > sessionCutoffEnd.Value))
            {
                return NotFound();
            }

            await PopulatePigmyOpeningBalancesAsync(new List<PigmyAccount> { pigmyAccount });
            return pigmyAccount;
        }

        // POST: api/PigmyAccounts OR api/PigmyAccounts/OpenAccount
        [HttpPost]
        [HttpPost("OpenAccount")]
        public async Task<ActionResult<PigmyAccount>> OpenAccount(PigmyOpenAccountDto request)
        {
            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                // 1. Resolve Customer
                if (request.CustomerID <= 0)
                {
                    return BadRequest("कृपया ग्राहकाची (Customer) निवड करा.");
                }

                var customer = await _context.Customers.FindAsync(request.CustomerID);
                if (customer == null) return BadRequest("निवडलेला ग्राहक सिस्टीममध्ये अस्तित्वात नाही.");
                if (customer.Status != "Active") return BadRequest($"या ग्राहकाचे स्टेटस '{customer.Status}' असल्यामुळे नवीन पिग्मी खाते उघडता येत नाही. केवळ सक्रिय (Active) ग्राहकांचीच ठेव स्वीकारली जाऊ शकते.");

                string accountHolderName = $"{customer.FirstName} {customer.LastName}".Trim();

                var scheme = await _context.PigmySchemes
                    .Include(s => s.Slabs)
                    .FirstOrDefaultAsync(s => s.PigmySchemeID == request.PigmySchemeID);
                if (scheme == null || scheme.Status != "Active") return BadRequest("Invalid or inactive Scheme.");
                if (scheme.BranchID.HasValue && scheme.BranchID.Value > 0 && scheme.BranchID.Value != request.BranchID)
                {
                    return BadRequest(new { message = $"निवडलेली पिग्मी योजना '{scheme.SchemeName}' फक्त विशिष्ट शाखेसाठी (शाखा क्र. {scheme.BranchID.Value}) मर्यादित आहे — शाखा क्र. {request.BranchID} साठी वापरता येत नाही." });
                }

                var agent = await _context.PigmyAgents.FindAsync(request.PigmyAgentID);
                if (agent == null || agent.Status != "Active") return BadRequest("Invalid or inactive Agent.");

                if (request.OpeningDate.Date > DateTime.Now.Date)
                    return BadRequest("Opening date cannot be in the future.");

                // 2. Determine & Validate Account Number
                int schemeCodeNum = 301;
                if (scheme != null && !string.IsNullOrWhiteSpace(scheme.SchemeCode))
                {
                    var sDigits = new string(scheme.SchemeCode.Where(char.IsDigit).ToArray());
                    if (!string.IsNullOrEmpty(sDigits) && int.TryParse(sDigits, out int parsedScheme) && parsedScheme > 0)
                    {
                        schemeCodeNum = parsedScheme;
                    }
                }

                string accountNo;
                if (!string.IsNullOrWhiteSpace(request.AccountNo))
                {
                    accountNo = request.AccountNo.Trim();
                    bool exists = await _context.PigmyAccounts.AnyAsync(p => p.AccountNo == accountNo || p.PreviousAccountNo == accountNo);
                    if (exists)
                    {
                        return BadRequest($"पिग्मी खाते क्रमांक '{accountNo}' आधीच अस्तित्वात आहे. कृपया दुसरा क्रमांक निवडा.");
                    }

                    await SyncSequenceWithAccountNoAsync(request.BranchID, schemeCodeNum, accountNo);
                }
                else
                {
                    accountNo = await GenerateNextPigmyAccountNo(request.BranchID, request.PigmySchemeID, incrementSequence: true);
                }

                // Validate LegacyAccountNumber duplicate within the same scheme
                string? cleanLegacy = string.IsNullOrWhiteSpace(request.LegacyAccountNumber) ? null : request.LegacyAccountNumber.Trim();
                if (!string.IsNullOrWhiteSpace(cleanLegacy))
                {
                    bool legacyExists = await _context.PigmyAccounts.AnyAsync(p => 
                        p.BranchID == request.BranchID &&
                        p.PigmySchemeID == request.PigmySchemeID && 
                        ((p.LegacyAccountNumber != null && p.LegacyAccountNumber.Trim() == cleanLegacy) ||
                         (p.OldAccountNo != null && p.OldAccountNo.Trim() == cleanLegacy)));
                    if (legacyExists)
                    {
                        return BadRequest($"जुना पिग्मी खाते क्रमांक '{cleanLegacy}' या योजनेखाली आधीच नोंदवला आहे.");
                    }
                }

                // 3. Create Account
                int openTenureDays = Services.PigmyInterestCalculationService.ResolveSchemeTenureDays(scheme);
                var pigmyAccount = new PigmyAccount
                {
                    AccountNo = accountNo,
                    LegacyAccountNumber = cleanLegacy,
                    OldAccountNo = cleanLegacy,
                    CustomerID = customer.CustomerID,
                    BranchID = request.BranchID,
                    PigmySchemeID = request.PigmySchemeID,
                    PigmyAgentID = request.PigmyAgentID,
                    OpeningDate = request.OpeningDate,
                    InterestRate = scheme!.InterestRate,
                    MaturityDate = request.OpeningDate.Date.AddDays(openTenureDays),
                    TotalDepositedAmount = request.OpeningBalance,
                    Status = "Active",
                    CreatedDate = DateTime.Now,
                    CreatedBy = 1 // Default
                };

                _context.PigmyAccounts.Add(pigmyAccount);
                await _context.SaveChangesAsync();

                if (request.OpeningBalance > 0)
                {
                    var initialTx = new PigmyTransaction
                    {
                        PigmyAccountID = pigmyAccount.PigmyAccountID,
                        TransactionDate = request.OpeningDate,
                        ValueDate = request.OpeningDate,
                        TransactionType = "DEPOSIT",
                        DrAmount = 0,
                        CrAmount = request.OpeningBalance,
                        BalanceAmount = request.OpeningBalance,
                        Narration = $"Initial Opening Deposit for A/C {pigmyAccount.AccountNo} (प्रारंभिक जमा रक्कम)",
                        MakerId = 1,
                        PostedOn = DateTime.Now
                    };
                    _context.PigmyTransactions.Add(initialTx);

                    // Create GL Accounting Voucher for Opening Deposit
                    int cashLedgerId;
                    bool isBankOpening = Helpers.BankLedgerHelper.IsBankPaymentMode(request.PaymentMode);
                    if (isBankOpening)
                    {
                        var bankCheck = await Helpers.BankLedgerHelper.ValidateBankLedgerAsync(_context, request.BankLedgerId);
                        if (!bankCheck.IsValid)
                        {
                            await transaction.RollbackAsync();
                            return BadRequest(bankCheck.ErrorMessage);
                        }
                        cashLedgerId = bankCheck.LedgerId;
                    }
                    else
                    {
                        cashLedgerId = await Helpers.CashLedgerHelper.GetCashLedgerIdAsync(_context, request.BranchID, "PIGMY");
                    }
                    int liabilityLedgerId = (scheme.PigmyLiabilityLedgerID.HasValue && scheme.PigmyLiabilityLedgerID > 0)
                        ? scheme.PigmyLiabilityLedgerID.Value
                        : (await _context.Ledgers.FirstOrDefaultAsync(l => l.LedgerName.Contains("पिग्मी") || l.LedgerName.Contains("Pigmy")))?.LedgerID ?? 2;

                    string uniqueVoucherNo = $"PV-{request.BranchID}-{request.OpeningDate:yyyyMMdd}-OPN-{Guid.NewGuid().ToString("N").Substring(0, 4)}";
                    var voucher = new Voucher
                    {
                        BranchID = request.BranchID,
                        VoucherNo = uniqueVoucherNo,
                        VoucherDate = request.OpeningDate,
                        VoucherType = "Receipt",
                        Status = "Pending",
                        Narration = $"Pigmy Initial Opening Deposit for A/C {pigmyAccount.AccountNo} - {accountHolderName}",
                        TotalAmount = request.OpeningBalance
                    };

                    voucher.VoucherDetails.Add(new VoucherDetail
                    {
                        LedgerID = cashLedgerId,
                        CustomerID = customer.CustomerID,
                        DrCr = "Dr",
                        Amount = request.OpeningBalance
                    });

                    voucher.VoucherDetails.Add(new VoucherDetail
                    {
                        LedgerID = liabilityLedgerId,
                        CustomerID = customer.CustomerID,
                        DrCr = "Cr",
                        Amount = request.OpeningBalance
                    });

                    _context.Vouchers.Add(voucher);
                    await _context.SaveChangesAsync();
                }

                await transaction.CommitAsync();

                pigmyAccount.FormattedAccountNo = LuhnHelper.Format14Digit(pigmyAccount.AccountNo);
                return CreatedAtAction("GetPigmyAccount", new { id = pigmyAccount.PigmyAccountID }, pigmyAccount);
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, $"Internal server error: {ex.Message}");
            }
        }

        private static int ResolveSchemeCodeNumeric(PigmyScheme scheme)
        {
            if (!string.IsNullOrWhiteSpace(scheme.SchemeCode))
            {
                var sDigits = new string(scheme.SchemeCode.Where(char.IsDigit).ToArray());
                if (!string.IsNullOrEmpty(sDigits) && int.TryParse(sDigits, out int parsedScheme) && parsedScheme > 0)
                {
                    return parsedScheme;
                }
            }
            return scheme.PigmySchemeID > 0 ? 300 + (scheme.PigmySchemeID % 100) : 301;
        }

        // POST: api/PigmyAccounts/Migrate
        [HttpPost("Migrate")]
        [MigrationLockFilter]
        public async Task<ActionResult<PigmyAccount>> MigrateAccount(PigmyOpenAccountDto request)
        {
            string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
            if (lockError != null) return Conflict(new { message = lockError });

            if (request.OpeningPayableInterest < 0m)
            {
                return BadRequest(new { message = "आरंभीचे देणे व्याज तरतूद रक्कम शून्यापेक्षा कमी असू शकत नाही." });
            }

            IDbContextTransaction? transaction = _context.Database.IsRelational()
                ? await _context.Database.BeginTransactionAsync()
                : null;
            try
            {
                if (request.CustomerID <= 0)
                {
                    return BadRequest("कृपया ग्राहकाची (Customer) निवड करा.");
                }

                var customer = await _context.Customers.FindAsync(request.CustomerID);
                if (customer == null) return BadRequest("निवडलेला ग्राहक सिस्टीममध्ये अस्तित्वात नाही.");

                var scheme = await _context.PigmySchemes
                    .Include(s => s.Slabs)
                    .FirstOrDefaultAsync(s => s.PigmySchemeID == request.PigmySchemeID);
                if (scheme == null || scheme.Status != "Active") return BadRequest("Invalid or inactive Scheme.");

                int targetBranchId = User?.Identity?.IsAuthenticated == true
                    ? User.ResolveRequiredBranchId(request.BranchID > 0 ? request.BranchID : null)
                    : (request.BranchID > 0 ? request.BranchID : 1);

                if (scheme.BranchID.HasValue && scheme.BranchID.Value > 0 && scheme.BranchID.Value != targetBranchId)
                {
                    return BadRequest(new { message = $"निवडलेली पिग्मी योजना '{scheme.SchemeName}' फक्त विशिष्ट शाखेसाठी (शाखा क्र. {scheme.BranchID.Value}) मर्यादित आहे — शाखा क्र. {targetBranchId} साठी वापरता येत नाही." });
                }

                if (request.OpeningPayableInterest > 0m &&
                    (!scheme.InterestPayableLedgerID.HasValue || scheme.InterestPayableLedgerID.Value <= 0))
                {
                    return BadRequest(new
                    {
                        message = $"पिग्मी योजना '{scheme.SchemeName}' साठी देणे व्याज तरतूद लेजर (Interest Payable GL) मॅप केलेले नाही. कृपया प्रथम पिग्मी योजना मास्टरमध्ये लेजर मॅप करा."
                    });
                }

                var agent = await _context.PigmyAgents.FindAsync(request.PigmyAgentID);
                if (agent == null || agent.Status != "Active") return BadRequest("Invalid or inactive Agent.");

                int schemeCodeNum = ResolveSchemeCodeNumeric(scheme);

                string accountNo;
                if (!string.IsNullOrWhiteSpace(request.AccountNo))
                {
                    accountNo = request.AccountNo.Trim();
                    bool exists = await _context.PigmyAccounts.AnyAsync(p => p.AccountNo == accountNo || p.PreviousAccountNo == accountNo);
                    if (exists)
                    {
                        return BadRequest($"पिग्मी खाते क्रमांक '{accountNo}' आधीच अस्तित्वात आहे. कृपया दुसरा क्रमांक निवडा.");
                    }

                    // Gap Prevention: Disallow skipping sequence numbers ahead of current sequence
                    var digitsOnly = new string(accountNo.Where(char.IsDigit).ToArray());
                    if (digitsOnly.Length == 14)
                    {
                        string seqPart = digitsOnly.Substring(6, 7);
                        if (int.TryParse(seqPart, out int sVal) && sVal > 0)
                        {
                            var currentSeq = await _context.PigmyAccountSequences
                                .FirstOrDefaultAsync(s => s.BranchID == targetBranchId && s.SchemeCodeNumeric == schemeCodeNum);
                            int lastSeq = currentSeq?.LastSequenceNumber ?? 0;
                            if (sVal > lastSeq + 1)
                            {
                                return BadRequest($"अवैध खाते क्रमांक! अनुक्रमांकामध्ये अंतर (Gap) सोडता येत नाही. पुढील अपेक्षित क्रमांक {lastSeq + 1} असायला हवा.");
                            }
                        }
                    }

                    await SyncSequenceWithAccountNoAsync(targetBranchId, schemeCodeNum, accountNo);
                }
                else
                {
                    accountNo = await GenerateNextPigmyAccountNo(targetBranchId, request.PigmySchemeID, incrementSequence: true);
                }

                int migTenureDays = Services.PigmyInterestCalculationService.ResolveSchemeTenureDays(scheme);
                var pigmyAccount = new PigmyAccount
                {
                    AccountNo = accountNo,
                    LegacyAccountNumber = string.IsNullOrWhiteSpace(request.LegacyAccountNumber) ? null : request.LegacyAccountNumber.Trim(),
                    OldAccountNo = string.IsNullOrWhiteSpace(request.LegacyAccountNumber) ? null : request.LegacyAccountNumber.Trim(),
                    CustomerID = customer.CustomerID,
                    BranchID = targetBranchId,
                    PigmySchemeID = request.PigmySchemeID,
                    PigmyAgentID = request.PigmyAgentID,
                    OpeningDate = request.OpeningDate,
                    InterestRate = scheme!.InterestRate,
                    MaturityDate = request.OpeningDate.Date.AddDays(migTenureDays),
                    TotalDepositedAmount = request.OpeningBalance,
                    Status = "Active",
                    CreatedDate = DateTime.Now,
                    CreatedBy = 1 // Default
                };

                _context.PigmyAccounts.Add(pigmyAccount);
                await _context.SaveChangesAsync();

                decimal cleanOpeningPayable = Math.Round(request.OpeningPayableInterest, 2, MidpointRounding.AwayFromZero);
                if (request.OpeningBalance > 0 || cleanOpeningPayable > 0)
                {
                    DateTime asOfDate = request.AsOfDate ?? request.OpeningDate;

                    var openingBalanceRecord = new PigmyOpeningBalance
                    {
                        PigmyAccountID = pigmyAccount.PigmyAccountID,
                        FinancialYear = request.FinancialYear ?? "Legacy",
                        AsOfDate = asOfDate,
                        MigratedBalanceAmount = request.OpeningBalance,
                        OpeningPayableInterest = cleanOpeningPayable,
                        MigrationRemarks = "Migrated from previous software/year",
                        IsPostedToLedger = true,
                        MigratedOn = DateTime.Now,
                        MigratedBy = 1
                    };
                    _context.PigmyOpeningBalances.Add(openingBalanceRecord);

                    if (request.OpeningBalance > 0)
                    {
                        var ledgerEntry = new PigmyTransaction
                        {
                            PigmyAccountID = pigmyAccount.PigmyAccountID,
                            TransactionDate = asOfDate,
                            ValueDate = asOfDate,
                            TransactionType = "OPENING_BALANCE",
                            CrAmount = request.OpeningBalance,
                            DrAmount = 0,
                            BalanceAmount = request.OpeningBalance,
                            Narration = $"Account Opening Deposit / Migration (As Of {asOfDate:dd/MM/yyyy})",
                            ReferenceId = "SYS-OP-BAL",
                            PostedOn = DateTime.Now,
                            MakerId = 1
                        };
                        _context.PigmyTransactions.Add(ledgerEntry);
                    }
                    await _context.SaveChangesAsync();
                }

                if (transaction != null) await transaction.CommitAsync();

                // Auto-sync Pigmy Scheme GL Liability Opening Balance with sub-ledger
                await SyncPigmyGlOpeningBalanceAsync(pigmyAccount.PigmySchemeID, syncPayableLedger: cleanOpeningPayable > 0m);

                pigmyAccount.OpeningBalance = request.OpeningBalance;
                pigmyAccount.OpeningPayableInterest = cleanOpeningPayable;
                pigmyAccount.FormattedAccountNo = LuhnHelper.Format14Digit(pigmyAccount.AccountNo);
                return CreatedAtAction("GetPigmyAccount", new { id = pigmyAccount.PigmyAccountID }, pigmyAccount);
            }
            catch (Exception ex)
            {
                if (transaction != null) await transaction.RollbackAsync();
                return StatusCode(500, $"Internal server error: {ex.Message}");
            }
            finally
            {
                if (transaction != null) await transaction.DisposeAsync();
            }
        }

        // POST: api/PigmyAccounts/Import
        [HttpPost("Import")]
        [MigrationLockFilter]
        public async Task<IActionResult> ImportPigmyOpeningBalances([FromBody] PigmyOpeningImportRequestDto request)
        {
            string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
            if (lockError != null) return Conflict(new { message = lockError });

            if (request == null || request.Rows == null || request.Rows.Count == 0)
            {
                return BadRequest(new { message = "आयात करण्यासाठी एक्सेलमध्ये किमान एक नोंद असणे आवश्यक आहे." });
            }

            bool isAuthenticated = User?.Identity?.IsAuthenticated == true;
            bool isHo = !isAuthenticated || User.IsHeadOfficeAdmin();
            int callerBranchId = isAuthenticated
                ? User.ResolveRequiredBranchId(request.BranchID > 0 ? request.BranchID : null)
                : (request.BranchID > 0 ? request.BranchID : 1);

            var allBranches = await _context.Branches.AsNoTracking().Where(b => b.IsActive).ToListAsync();
            var branchNameMap = allBranches.ToDictionary(b => b.BranchID, b => b.BranchName);

            var allSchemes = await _context.PigmySchemes
                .Include(s => s.Slabs)
                .Where(s => s.Status == "Active")
                .ToListAsync();

            if (!allSchemes.Any())
            {
                return BadRequest(new { message = "सिस्टीममध्ये कोणतीही सक्रिय पिग्मी योजना उपलब्ध नाही." });
            }

            var allAgents = await _context.PigmyAgents
                .Where(a => a.Status == "Active")
                .ToListAsync();

            var allCustomers = await _context.Customers
                .Where(c => !c.IsDeleted)
                .ToListAsync();

            var memberToCustomerId = await _context.Members
                .AsNoTracking()
                .Where(m => m.CustomerID.HasValue && m.CustomerID.Value > 0)
                .Select(m => new { m.MemberCode, m.LegacyMemberNo, CustomerID = m.CustomerID!.Value })
                .ToListAsync();

            var existingAccounts = await _context.PigmyAccounts
                .AsNoTracking()
                .Select(a => new { a.BranchID, a.AccountNo, a.PreviousAccountNo, a.PigmySchemeID, a.LegacyAccountNumber, a.OldAccountNo })
                .ToListAsync();

            var usedAccountNos = new HashSet<string>(
                existingAccounts.SelectMany(a => new[] { a.AccountNo, a.PreviousAccountNo }).Where(x => !string.IsNullOrWhiteSpace(x))!,
                StringComparer.OrdinalIgnoreCase);

            var usedLegacyByBranchScheme = new HashSet<(int BranchId, int SchemeId, string LegacyNo)>();
            foreach (var exAcc in existingAccounts)
            {
                if (!string.IsNullOrWhiteSpace(exAcc.LegacyAccountNumber))
                    usedLegacyByBranchScheme.Add((exAcc.BranchID, exAcc.PigmySchemeID, exAcc.LegacyAccountNumber.Trim().ToUpperInvariant()));
                if (!string.IsNullOrWhiteSpace(exAcc.OldAccountNo))
                    usedLegacyByBranchScheme.Add((exAcc.BranchID, exAcc.PigmySchemeID, exAcc.OldAccountNo.Trim().ToUpperInvariant()));
            }

            int? ResolveBranch(PigmyOpeningImportRowDto row)
            {
                if (row.BranchID.HasValue && row.BranchID.Value > 0)
                {
                    if (allBranches.Count == 0) return row.BranchID.Value;
                    return allBranches.Any(b => b.BranchID == row.BranchID.Value) ? row.BranchID.Value : null;
                }
                if (!string.IsNullOrWhiteSpace(row.BranchCodeOrName))
                {
                    string key = row.BranchCodeOrName.Trim();
                    string prefix = key.Split(new[] { '-', '|', ':' }, StringSplitOptions.RemoveEmptyEntries).FirstOrDefault()?.Trim() ?? "";
                    var matched = allBranches.FirstOrDefault(b =>
                        (!string.IsNullOrWhiteSpace(b.BranchCode) && b.BranchCode.Trim().Equals(key, StringComparison.OrdinalIgnoreCase)) ||
                        (!string.IsNullOrWhiteSpace(b.BranchName) && b.BranchName.Trim().Equals(key, StringComparison.OrdinalIgnoreCase)) ||
                        b.BranchID.ToString() == key ||
                        $"{b.BranchCode} - {b.BranchName}".Trim().Equals(key, StringComparison.OrdinalIgnoreCase) ||
                        (!string.IsNullOrWhiteSpace(b.BranchCode) && b.BranchCode.Trim().Equals(prefix, StringComparison.OrdinalIgnoreCase)) ||
                        (!string.IsNullOrWhiteSpace(b.BranchName) && key.Contains(b.BranchName.Trim(), StringComparison.OrdinalIgnoreCase)));
                    return matched?.BranchID;
                }
                return callerBranchId;
            }

            PigmyScheme? ResolveScheme(PigmyOpeningImportRowDto row)
            {
                if (row.PigmySchemeID.HasValue && row.PigmySchemeID.Value > 0)
                {
                    return allSchemes.FirstOrDefault(s => s.PigmySchemeID == row.PigmySchemeID.Value);
                }
                if (string.IsNullOrWhiteSpace(row.SchemeCodeOrName))
                {
                    return null; // NEVER default to Scheme #1 when scheme is omitted
                }
                string clean = row.SchemeCodeOrName.Trim();
                var exact = allSchemes.FirstOrDefault(s =>
                    (!string.IsNullOrWhiteSpace(s.SchemeCode) && s.SchemeCode.Trim().Equals(clean, StringComparison.OrdinalIgnoreCase)) ||
                    s.SchemeName.Trim().Equals(clean, StringComparison.OrdinalIgnoreCase) ||
                    s.PigmySchemeID.ToString() == clean ||
                    $"{s.SchemeCode ?? ""} - {s.SchemeName}".Trim().Equals(clean, StringComparison.OrdinalIgnoreCase));
                if (exact != null) return exact;

                string prefix = clean.Split(new[] { '-', '|', ':' }, StringSplitOptions.RemoveEmptyEntries).FirstOrDefault()?.Trim() ?? "";
                return allSchemes.FirstOrDefault(s =>
                    (!string.IsNullOrWhiteSpace(s.SchemeCode) && s.SchemeCode.Trim().Equals(prefix, StringComparison.OrdinalIgnoreCase)) ||
                    s.PigmySchemeID.ToString() == prefix ||
                    clean.Contains(s.SchemeName.Trim(), StringComparison.OrdinalIgnoreCase));
            }

            Customer? ResolveCustomer(PigmyOpeningImportRowDto row)
            {
                if (row.CustomerID.HasValue && row.CustomerID.Value > 0)
                {
                    return allCustomers.FirstOrDefault(c => c.CustomerID == row.CustomerID.Value);
                }
                if (string.IsNullOrWhiteSpace(row.CustomerCif)) return null;
                string key = row.CustomerCif.Trim();
                var cust = allCustomers.FirstOrDefault(c =>
                    (!string.IsNullOrWhiteSpace(c.CIFNo) && c.CIFNo.Trim().Equals(key, StringComparison.OrdinalIgnoreCase)) ||
                    (!string.IsNullOrWhiteSpace(c.LegacyCustomerNo) && c.LegacyCustomerNo.Trim().Equals(key, StringComparison.OrdinalIgnoreCase)));
                if (cust != null) return cust;

                var mLink = memberToCustomerId.FirstOrDefault(m =>
                    (!string.IsNullOrWhiteSpace(m.MemberCode) && m.MemberCode.Trim().Equals(key, StringComparison.OrdinalIgnoreCase)) ||
                    (!string.IsNullOrWhiteSpace(m.LegacyMemberNo) && m.LegacyMemberNo.Trim().Equals(key, StringComparison.OrdinalIgnoreCase)));
                return mLink != null ? allCustomers.FirstOrDefault(c => c.CustomerID == mLink.CustomerID) : null;
            }

            PigmyAgent? ResolveAgent(PigmyOpeningImportRowDto row)
            {
                if (row.PigmyAgentID.HasValue && row.PigmyAgentID.Value > 0)
                {
                    return allAgents.FirstOrDefault(a => a.PigmyAgentID == row.PigmyAgentID.Value);
                }
                if (string.IsNullOrWhiteSpace(row.AgentCodeOrName)) return null;
                string clean = row.AgentCodeOrName.Trim();
                return allAgents.FirstOrDefault(a =>
                    (a.AgentName != null && a.AgentName.Trim().Equals(clean, StringComparison.OrdinalIgnoreCase)) ||
                    (!string.IsNullOrWhiteSpace(a.Username) && a.Username.Trim().Equals(clean, StringComparison.OrdinalIgnoreCase)) ||
                    a.PigmyAgentID.ToString() == clean ||
                    $"AGT-{a.PigmyAgentID}".Equals(clean, StringComparison.OrdinalIgnoreCase));
            }

            var validationErrors = new List<string>();
            var validatedEntries = new List<(PigmyOpeningImportRowDto Row, int BranchId, Customer Cust, PigmyScheme Scheme, PigmyAgent Agent, DateTime OpeningDate, DateTime AsOfDate, string FinYear)>();

            for (int idx = 0; idx < request.Rows.Count; idx++)
            {
                var row = request.Rows[idx];
                int rowNum = row.RowNumber > 0 ? row.RowNumber : (idx + 2);

                int? rowBranchId = ResolveBranch(row);
                if (!rowBranchId.HasValue || rowBranchId.Value <= 0)
                {
                    validationErrors.Add($"ओळ {rowNum}: शाखा सापडली नाही ('{row.BranchCodeOrName ?? row.BranchID?.ToString() ?? "-"}').");
                    continue;
                }

                if (isAuthenticated && !isHo && rowBranchId.Value != callerBranchId)
                {
                    validationErrors.Add($"ओळ {rowNum}: शाखा युजर दुसऱ्या शाखेची नोंद आयात करू शकत नाही.");
                    continue;
                }

                var cust = ResolveCustomer(row);
                if (cust == null)
                {
                    validationErrors.Add($"ओळ {rowNum}: खातेदार सापडला नाही (CIF/ID: '{row.CustomerCif ?? row.CustomerID?.ToString() ?? "-"}').");
                    continue;
                }

                var scheme = ResolveScheme(row);
                if (scheme == null)
                {
                    validationErrors.Add($"ओळ {rowNum}: पिग्मी योजना अनिवार्य आहे किंवा सापडली नाही ('{row.SchemeCodeOrName ?? row.PigmySchemeID?.ToString() ?? "रिकामी"}').");
                    continue;
                }
                if (scheme.BranchID.HasValue && scheme.BranchID.Value > 0 && scheme.BranchID.Value != rowBranchId.Value)
                {
                    validationErrors.Add($"ओळ {rowNum}: पिग्मी योजना '{scheme.SchemeName}' फक्त विशिष्ट शाखेसाठी (शाखा क्र. {scheme.BranchID.Value}) मर्यादित आहे — शाखा क्र. {rowBranchId.Value} साठी वापरता येत नाही.");
                    continue;
                }

                if (!scheme.PigmyLiabilityLedgerID.HasValue || scheme.PigmyLiabilityLedgerID.Value <= 0)
                {
                    validationErrors.Add($"ओळ {rowNum}: पिग्मी योजना '{scheme.SchemeName}' ला देयता लेजर (Liability Ledger) मॅप केलेले नाही.");
                    continue;
                }

                var agent = ResolveAgent(row);
                if (agent == null)
                {
                    validationErrors.Add($"ओळ {rowNum}: पिग्मी एजंट सापडला नाही ('{row.AgentCodeOrName ?? row.PigmyAgentID?.ToString() ?? "रिकामे"}').");
                    continue;
                }

                if (!string.IsNullOrWhiteSpace(row.AccountNo) && usedAccountNos.Contains(row.AccountNo.Trim()))
                {
                    validationErrors.Add($"ओळ {rowNum}: खाते क्र. '{row.AccountNo}' आधीच अस्तित्वात किंवा दुबार आहे.");
                    continue;
                }

                if (!string.IsNullOrWhiteSpace(row.LegacyAccountNumber))
                {
                    var legKey = (rowBranchId.Value, scheme.PigmySchemeID, row.LegacyAccountNumber.Trim().ToUpperInvariant());
                    if (usedLegacyByBranchScheme.Contains(legKey))
                    {
                        validationErrors.Add($"ओळ {rowNum}: जुना खाते क्र. '{row.LegacyAccountNumber}' या शाखेतील योजना '{scheme.SchemeName}' मध्ये आधीच नोंदवला आहे.");
                        continue;
                    }
                    usedLegacyByBranchScheme.Add(legKey);
                }

                if (row.OpeningBalance < 0)
                {
                    validationErrors.Add($"ओळ {rowNum}: आरंभिक शिल्लक शून्यापेक्षा कमी असू शकत नाही.");
                    continue;
                }

                if (row.OpeningPayableInterest < 0)
                {
                    validationErrors.Add($"ओळ {rowNum}: आरंभीचे देणे व्याज तरतूद रक्कम शून्यापेक्षा कमी असू शकत नाही.");
                    continue;
                }

                bool isProvisionScheme = string.Equals(scheme.InterestPostingMethod?.Trim(), "ProvisionToPayable", StringComparison.OrdinalIgnoreCase);
                if ((row.OpeningPayableInterest > 0m || isProvisionScheme) &&
                    (!scheme.InterestPayableLedgerID.HasValue || scheme.InterestPayableLedgerID.Value <= 0))
                {
                    validationErrors.Add($"ओळ {rowNum}: पिग्मी योजना '{scheme.SchemeName}' ला देणे व्याज तरतूद लेजर (Interest Payable GL) मॅप केलेले नाही.");
                    continue;
                }

                DateTime opDate = row.OpeningDate?.Date ?? (request.AsOfDate?.Date ?? new DateTime(2026, 3, 31));
                DateTime asOfDate = row.AsOfDate?.Date ?? request.AsOfDate?.Date ?? opDate;
                string finYear = !string.IsNullOrWhiteSpace(row.FinancialYear) ? row.FinancialYear.Trim() : (request.FinancialYear ?? "Legacy");

                if (!string.IsNullOrWhiteSpace(row.AccountNo))
                {
                    usedAccountNos.Add(row.AccountNo.Trim());
                }

                validatedEntries.Add((row, rowBranchId.Value, cust, scheme, agent, opDate, asOfDate, finYear));
            }

            if (validationErrors.Any())
            {
                return BadRequest(new
                {
                    message = $"एक्सेल डेटा पडताळणीत {validationErrors.Count} त्रुटी आढळल्या; कोणतीही नोंद सेव्ह केली नाही.",
                    errors = validationErrors
                });
            }

            IDbContextTransaction? transaction = _context.Database.IsRelational()
                ? await _context.Database.BeginTransactionAsync()
                : null;
            try
            {
                var importedByScheme = new Dictionary<int, (string SchemeName, int Count, decimal Balance, decimal PayableInterest)>();
                var importedByBranch = new Dictionary<int, (string BranchName, int Count, decimal Balance, decimal PayableInterest)>();
                var affectedSchemeIds = new HashSet<int>();
                var payableSyncSchemeIds = new HashSet<int>();

                foreach (var item in validatedEntries)
                {
                    int schemeCodeNum = ResolveSchemeCodeNumeric(item.Scheme);
                    string accountNo;
                    if (!string.IsNullOrWhiteSpace(item.Row.AccountNo))
                    {
                        accountNo = item.Row.AccountNo.Trim();
                        await SyncSequenceWithAccountNoAsync(item.BranchId, schemeCodeNum, accountNo);
                    }
                    else
                    {
                        accountNo = await GenerateNextPigmyAccountNo(item.BranchId, item.Scheme.PigmySchemeID, incrementSequence: true);
                    }

                    int tenureDays = Services.PigmyInterestCalculationService.ResolveSchemeTenureDays(item.Scheme);
                    string? cleanLegacy = string.IsNullOrWhiteSpace(item.Row.LegacyAccountNumber) ? null : item.Row.LegacyAccountNumber.Trim();

                    var pigmyAccount = new PigmyAccount
                    {
                        AccountNo = accountNo,
                        LegacyAccountNumber = cleanLegacy,
                        OldAccountNo = cleanLegacy,
                        CustomerID = item.Cust.CustomerID,
                        BranchID = item.BranchId,
                        PigmySchemeID = item.Scheme.PigmySchemeID,
                        PigmyAgentID = item.Agent.PigmyAgentID,
                        OpeningDate = item.OpeningDate,
                        InterestRate = item.Scheme.InterestRate,
                        MaturityDate = item.OpeningDate.AddDays(tenureDays),
                        TotalDepositedAmount = item.Row.OpeningBalance,
                        DailyDepositAmount = item.Row.DailyDepositAmount > 0 ? item.Row.DailyDepositAmount : 100m,
                        Status = "Active",
                        CreatedDate = DateTime.Now,
                        CreatedBy = 1
                    };

                    _context.PigmyAccounts.Add(pigmyAccount);
                    await _context.SaveChangesAsync();

                    decimal cleanRowPayable = Math.Round(item.Row.OpeningPayableInterest, 2, MidpointRounding.AwayFromZero);
                    if (item.Row.OpeningBalance > 0 || cleanRowPayable > 0)
                    {
                        _context.PigmyOpeningBalances.Add(new PigmyOpeningBalance
                        {
                            PigmyAccountID = pigmyAccount.PigmyAccountID,
                            FinancialYear = item.FinYear,
                            AsOfDate = item.AsOfDate,
                            MigratedBalanceAmount = item.Row.OpeningBalance,
                            OpeningPayableInterest = cleanRowPayable,
                            MigrationRemarks = "Multi-Scheme Excel Opening Balance Import",
                            IsPostedToLedger = true,
                            MigratedOn = DateTime.Now,
                            MigratedBy = 1
                        });

                        if (item.Row.OpeningBalance > 0)
                        {
                            _context.PigmyTransactions.Add(new PigmyTransaction
                            {
                                PigmyAccountID = pigmyAccount.PigmyAccountID,
                                TransactionDate = item.AsOfDate,
                                ValueDate = item.AsOfDate,
                                TransactionType = "OPENING_BALANCE",
                                CrAmount = item.Row.OpeningBalance,
                                DrAmount = 0,
                                BalanceAmount = item.Row.OpeningBalance,
                                Narration = $"Account Opening Deposit / Excel Import (As Of {item.AsOfDate:dd/MM/yyyy})",
                                ReferenceId = "SYS-OP-BAL",
                                PostedOn = DateTime.Now,
                                MakerId = 1
                            });
                        }

                        await _context.SaveChangesAsync();
                    }

                    affectedSchemeIds.Add(item.Scheme.PigmySchemeID);
                    if (cleanRowPayable > 0m) payableSyncSchemeIds.Add(item.Scheme.PigmySchemeID);

                    if (!importedByScheme.TryGetValue(item.Scheme.PigmySchemeID, out var agg))
                    {
                        importedByScheme[item.Scheme.PigmySchemeID] = (item.Scheme.SchemeName, 1, item.Row.OpeningBalance, cleanRowPayable);
                    }
                    else
                    {
                        importedByScheme[item.Scheme.PigmySchemeID] = (agg.SchemeName, agg.Count + 1, agg.Balance + item.Row.OpeningBalance, agg.PayableInterest + cleanRowPayable);
                    }

                    string bName = branchNameMap.TryGetValue(item.BranchId, out var bn) ? bn : $"शाखा #{item.BranchId}";
                    if (!importedByBranch.TryGetValue(item.BranchId, out var bAgg))
                    {
                        importedByBranch[item.BranchId] = (bName, 1, item.Row.OpeningBalance, cleanRowPayable);
                    }
                    else
                    {
                        importedByBranch[item.BranchId] = (bAgg.BranchName, bAgg.Count + 1, bAgg.Balance + item.Row.OpeningBalance, bAgg.PayableInterest + cleanRowPayable);
                    }
                }

                if (transaction != null) await transaction.CommitAsync();

                foreach (int sId in affectedSchemeIds)
                {
                    await SyncPigmyGlOpeningBalanceAsync(sId, syncPayableLedger: payableSyncSchemeIds.Contains(sId));
                }

                return Ok(new
                {
                    message = $"एकूण {validatedEntries.Count} पिग्मी खाती ({importedByBranch.Count} शाखा, {affectedSchemeIds.Count} योजना) यशस्वीरीत्या आयात करून खतावणी सिंक झाली!",
                    importedCount = validatedEntries.Count,
                    totalPayableInterest = importedByScheme.Values.Sum(v => v.PayableInterest),
                    branches = importedByBranch.Select(kv => new
                    {
                        branchID = kv.Key,
                        branchName = kv.Value.BranchName,
                        count = kv.Value.Count,
                        totalBalance = kv.Value.Balance,
                        totalPayableInterest = kv.Value.PayableInterest
                    }).ToList(),
                    schemes = importedByScheme.Select(kv => new
                    {
                        pigmySchemeID = kv.Key,
                        schemeName = kv.Value.SchemeName,
                        count = kv.Value.Count,
                        totalBalance = kv.Value.Balance,
                        totalPayableInterest = kv.Value.PayableInterest
                    }).ToList()
                });
            }
            catch (Exception ex)
            {
                if (transaction != null) await transaction.RollbackAsync();
                return StatusCode(500, new { message = $"पिग्मी एक्सेल आयात करताना त्रुटी आली: {ex.Message}" });
            }
            finally
            {
                if (transaction != null) await transaction.DisposeAsync();
            }
        }

        public class PigmyAccountUpdateDto
        {
            public int PigmyAccountID { get; set; }
            public int? BranchID { get; set; }
            public bool RegenerateAccountNoOnBranchChange { get; set; } = true;
            public string? LegacyAccountNumber { get; set; }
            public int PigmyAgentID { get; set; }
            public int PigmySchemeID { get; set; }
            public decimal TotalDepositedAmount { get; set; }
            public decimal? OpeningBalance { get; set; }
            public decimal? OpeningPayableInterest { get; set; }
            public string? FinancialYear { get; set; }
            public DateTime? AsOfDate { get; set; }
            public DateTime? OpeningDate { get; set; }
            public string Status { get; set; } = "Active";
            public DateTime? MaturityDate { get; set; }
        }

        // PUT: api/PigmyAccounts/5
        [HttpPut("{id}")]
        public async Task<IActionResult> PutPigmyAccount(int id, [FromBody] PigmyAccountUpdateDto dto)
        {
            if (dto == null)
            {
                return BadRequest(new { message = "अवैध डेटा पॅरामीटर." });
            }

            var existing = await _context.PigmyAccounts
                .Include(p => p.Customer)
                .FirstOrDefaultAsync(p => p.PigmyAccountID == id);

            if (existing == null)
            {
                return NotFound(new { message = "पिग्मी खाते सापडले नाही." });
            }

            IDbContextTransaction? transaction = _context.Database.IsRelational()
                ? await _context.Database.BeginTransactionAsync()
                : null;
            try
            {
                int oldSchemeId = existing.PigmySchemeID;
                int targetSchemeId = dto.PigmySchemeID > 0 ? dto.PigmySchemeID : existing.PigmySchemeID;
                int oldBranchId = existing.BranchID;
                int targetBranchId = dto.BranchID.HasValue && dto.BranchID.Value > 0 ? dto.BranchID.Value : existing.BranchID;
                bool branchChanged = targetBranchId != oldBranchId;
                string oldAccountNo = existing.AccountNo;

                if (targetSchemeId != oldSchemeId || branchChanged)
                {
                    var editTargetScheme = await _context.PigmySchemes.AsNoTracking()
                        .FirstOrDefaultAsync(s => s.PigmySchemeID == targetSchemeId);
                    if (editTargetScheme != null && editTargetScheme.BranchID.HasValue && editTargetScheme.BranchID.Value > 0 && editTargetScheme.BranchID.Value != targetBranchId)
                    {
                        if (transaction != null) await transaction.RollbackAsync();
                        return BadRequest(new { message = $"निवडलेली पिग्मी योजना '{editTargetScheme.SchemeName}' फक्त विशिष्ट शाखेसाठी (शाखा क्र. {editTargetScheme.BranchID.Value}) मर्यादित आहे — शाखा क्र. {targetBranchId} साठी वापरता येत नाही." });
                    }
                }

                if (branchChanged)
                {
                    bool isAuthenticated = User?.Identity?.IsAuthenticated == true;
                    bool isHo = !isAuthenticated || User.IsHeadOfficeAdmin();
                    if (!isHo)
                    {
                        if (transaction != null) await transaction.RollbackAsync();
                        return StatusCode(403, new { message = "केवळ मुख्य कार्यालय (Admin/HO) खात्याची शाखा बदलू शकते." });
                    }

                    bool targetBranchExists = await _context.Branches.AsNoTracking().AnyAsync(b => b.BranchID == targetBranchId);
                    if (!targetBranchExists)
                    {
                        if (transaction != null) await transaction.RollbackAsync();
                        return BadRequest(new { message = "निवडलेली लक्ष्य शाखा अस्तित्वात नाही." });
                    }

                    string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
                    if (lockError != null)
                    {
                        if (transaction != null) await transaction.RollbackAsync();
                        return Conflict(new { message = lockError });
                    }

                    bool hasPostMigrationForBranch = await _context.PigmyTransactions.AsNoTracking()
                        .AnyAsync(t => t.PigmyAccountID == id &&
                            t.TransactionType != "OPENING_BALANCE" &&
                            t.ReferenceId != "SYS-OP-BAL" &&
                            !(t.TransactionType == "DEPOSIT" &&
                              (t.Narration.Contains("Initial Opening Deposit") ||
                               t.Narration.Contains("Pigmy Opening/Historical Balance"))))
                        || await _context.PigmyCollections.AsNoTracking()
                            .AnyAsync(c => c.PigmyAccountId == id && c.CollectionSource != "OPENING_IMPORT")
                        || await _context.PigmyWithdrawals.AsNoTracking()
                            .AnyAsync(w => w.PigmyAccountID == id)
                        || await _context.PigmyAccountClosures.AsNoTracking()
                            .AnyAsync(c => c.PigmyAccountID == id)
                        || await _context.PigmyInterestLogs.AsNoTracking()
                            .AnyAsync(l => l.PigmyAccountId == id);

                    if (hasPostMigrationForBranch)
                    {
                        if (transaction != null) await transaction.RollbackAsync();
                        return BadRequest(new
                        {
                            message = "या पिग्मी खात्यावर मायग्रेशननंतरचे कलेक्शन / विड्रॉल / व्याज / क्लोजर व्यवहार झाले आहेत. त्यामुळे शाखा बदलता येणार नाही."
                        });
                    }
                }

                string? candidateLegacy = dto.LegacyAccountNumber != null
                    ? (string.IsNullOrWhiteSpace(dto.LegacyAccountNumber) ? null : dto.LegacyAccountNumber.Trim())
                    : (string.IsNullOrWhiteSpace(existing.LegacyAccountNumber) ? existing.OldAccountNo : existing.LegacyAccountNumber);

                if (dto.LegacyAccountNumber != null || branchChanged)
                {
                    if (!string.IsNullOrWhiteSpace(candidateLegacy))
                    {
                        bool legacyExists = await _context.PigmyAccounts.AnyAsync(p =>
                            p.BranchID == targetBranchId &&
                            p.PigmySchemeID == targetSchemeId &&
                            p.PigmyAccountID != id &&
                            ((p.LegacyAccountNumber != null && p.LegacyAccountNumber == candidateLegacy) ||
                             (p.OldAccountNo != null && p.OldAccountNo == candidateLegacy)));
                        if (legacyExists)
                        {
                            if (transaction != null) await transaction.RollbackAsync();
                            return BadRequest(new { message = $"जुना पिग्मी खाते क्रमांक '{candidateLegacy}' निवडलेल्या शाखेतील या योजनेखाली आधीच नोंदवला आहे." });
                        }
                    }
                    if (dto.LegacyAccountNumber != null)
                    {
                        existing.LegacyAccountNumber = candidateLegacy;
                        existing.OldAccountNo = candidateLegacy;
                    }
                }

                if (branchChanged)
                {
                    existing.BranchID = targetBranchId;
                    if (dto.RegenerateAccountNoOnBranchChange)
                    {
                        if (string.IsNullOrWhiteSpace(existing.PreviousAccountNo))
                        {
                            existing.PreviousAccountNo = oldAccountNo;
                        }
                        existing.AccountNo = await GenerateNextPigmyAccountNo(targetBranchId, targetSchemeId, incrementSequence: true);
                    }
                    if (!string.IsNullOrWhiteSpace(oldAccountNo))
                    {
                        var opVoucherForBranch = await _context.Vouchers
                            .FirstOrDefaultAsync(v => v.Narration != null && v.Narration.Contains($"Pigmy Initial Opening Deposit for A/C {oldAccountNo}"));
                        if (opVoucherForBranch != null)
                        {
                            opVoucherForBranch.BranchID = targetBranchId;
                            if (existing.AccountNo != oldAccountNo)
                            {
                                opVoucherForBranch.Narration = opVoucherForBranch.Narration!.Replace(oldAccountNo, existing.AccountNo);
                            }
                        }
                    }
                }
                if (dto.PigmyAgentID > 0) existing.PigmyAgentID = dto.PigmyAgentID;
                if (dto.PigmySchemeID > 0) existing.PigmySchemeID = dto.PigmySchemeID;
                if (!string.IsNullOrWhiteSpace(dto.Status)) existing.Status = dto.Status;
                if (dto.OpeningDate.HasValue && dto.OpeningDate.Value != default)
                {
                    existing.OpeningDate = dto.OpeningDate.Value;
                }
                if (dto.MaturityDate.HasValue && dto.MaturityDate.Value != default)
                {
                    existing.MaturityDate = dto.MaturityDate.Value;
                }

                // Load latest PigmyOpeningBalance record (matches report & GL sync ordering)
                var opBalRecord = await _context.PigmyOpeningBalances
                    .Where(o => o.PigmyAccountID == id)
                    .OrderByDescending(o => o.PigmyOpeningBalanceID)
                    .FirstOrDefaultAsync();

                // Only modify Opening Balance when explicitly passed in dto.OpeningBalance —
                // NEVER copy live dto.TotalDepositedAmount into PigmyOpeningBalances (prevents double-counting post-opening collections!).
                decimal? targetOpeningBal = dto.OpeningBalance;
                decimal? targetOpeningPayable = dto.OpeningPayableInterest.HasValue
                    ? Math.Round(dto.OpeningPayableInterest.Value, 2, MidpointRounding.AwayFromZero)
                    : null;

                if (targetOpeningPayable.HasValue && targetOpeningPayable.Value < 0m)
                {
                    if (transaction != null) await transaction.RollbackAsync();
                    return BadRequest(new { message = "आरंभीचे देणे व्याज तरतूद रक्कम शून्यापेक्षा कमी असू शकत नाही." });
                }

                if (targetOpeningPayable.HasValue && targetOpeningPayable.Value > 0m)
                {
                    var targetSchemeEntity = await _context.PigmySchemes.AsNoTracking().FirstOrDefaultAsync(s => s.PigmySchemeID == targetSchemeId);
                    if (targetSchemeEntity == null || !targetSchemeEntity.InterestPayableLedgerID.HasValue || targetSchemeEntity.InterestPayableLedgerID.Value <= 0)
                    {
                        if (transaction != null) await transaction.RollbackAsync();
                        return BadRequest(new { message = "देणे व्याज तरतूद रक्कम जतन करण्यासाठी या पिग्मी योजनेला 'Interest Payable GL' मॅप करणे आवश्यक आहे." });
                    }
                }

                bool openingAmtChanged = targetOpeningBal.HasValue && (
                    opBalRecord == null
                        ? targetOpeningBal.Value > 0m
                        : Math.Abs(opBalRecord.MigratedBalanceAmount - targetOpeningBal.Value) > 0.01m);
                bool openingPayableChanged = targetOpeningPayable.HasValue && (
                    opBalRecord == null
                        ? targetOpeningPayable.Value > 0m
                        : Math.Abs(opBalRecord.OpeningPayableInterest - targetOpeningPayable.Value) > 0.01m);
                bool asOfDateChanged = dto.AsOfDate.HasValue && dto.AsOfDate.Value != default &&
                    opBalRecord != null && opBalRecord.AsOfDate.Date != dto.AsOfDate.Value.Date;

                if (openingAmtChanged || openingPayableChanged || asOfDateChanged || (opBalRecord != null && dto.PigmySchemeID > 0 && dto.PigmySchemeID != oldSchemeId))
                {
                    string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
                    if (lockError != null)
                    {
                        if (transaction != null) await transaction.RollbackAsync();
                        return Conflict(new { message = lockError });
                    }
                }

                if (openingAmtChanged || asOfDateChanged)
                {
                    bool hasPostMigrationTxns = await _context.PigmyTransactions.AsNoTracking()
                        .AnyAsync(t => t.PigmyAccountID == id &&
                            t.TransactionType != "OPENING_BALANCE" &&
                            t.ReferenceId != "SYS-OP-BAL" &&
                            !(t.TransactionType == "DEPOSIT" &&
                              (t.Narration.Contains("Initial Opening Deposit") ||
                               t.Narration.Contains("Pigmy Opening/Historical Balance"))))
                        || await _context.PigmyCollections.AsNoTracking()
                            .AnyAsync(c => c.PigmyAccountId == id && c.CollectionSource != "OPENING_IMPORT")
                        || await _context.PigmyWithdrawals.AsNoTracking()
                            .AnyAsync(w => w.PigmyAccountID == id)
                        || await _context.PigmyAccountClosures.AsNoTracking()
                            .AnyAsync(c => c.PigmyAccountID == id);

                    if (hasPostMigrationTxns)
                    {
                        if (transaction != null) await transaction.RollbackAsync();
                        return BadRequest(new
                        {
                            message = "या पिग्मी खात्यावर मायग्रेशननंतरचे कलेक्शन / विड्रॉल / क्लोजर व्यवहार नोंदवले गेले आहेत. त्यामुळे आरंभिक शिल्लक (Opening Balance) किंवा अखेर तारीख बदलता येणार नाही."
                        });
                    }
                }

                if (targetOpeningBal.HasValue && (openingAmtChanged || asOfDateChanged || (opBalRecord == null && targetOpeningBal.Value > 0m)))
                {
                    DateTime effectiveAsOfDate = dto.AsOfDate ?? dto.OpeningDate ?? existing.OpeningDate;
                    string effectiveFinYear = !string.IsNullOrWhiteSpace(dto.FinancialYear) ? dto.FinancialYear : "Legacy";

                    // 1. Sync latest PigmyOpeningBalances record
                    if (opBalRecord != null)
                    {
                        opBalRecord.MigratedBalanceAmount = targetOpeningBal.Value;
                        if (!string.IsNullOrWhiteSpace(dto.FinancialYear))
                        {
                            opBalRecord.FinancialYear = dto.FinancialYear;
                        }
                        if (dto.AsOfDate.HasValue && dto.AsOfDate.Value != default)
                        {
                            opBalRecord.AsOfDate = dto.AsOfDate.Value;
                        }
                        else if (dto.OpeningDate.HasValue && dto.OpeningDate.Value != default)
                        {
                            opBalRecord.AsOfDate = dto.OpeningDate.Value;
                        }
                        opBalRecord.MigratedOn = DateTime.UtcNow;
                    }
                    else
                    {
                        opBalRecord = new PigmyOpeningBalance
                        {
                            PigmyAccountID = id,
                            FinancialYear = effectiveFinYear,
                            AsOfDate = effectiveAsOfDate,
                            MigratedBalanceAmount = targetOpeningBal.Value,
                            MigrationRemarks = "Migrated from previous software/year (Updated)",
                            IsPostedToLedger = true,
                            MigratedOn = DateTime.UtcNow,
                            MigratedBy = 1
                        };
                        _context.PigmyOpeningBalances.Add(opBalRecord);
                    }

                    // 2. Sync PigmyTransactions (Passbook opening entry — include OPENING_IMPORT to prevent duplicate OB tx)
                    var opTx = await _context.PigmyTransactions
                        .Where(t => t.PigmyAccountID == id)
                        .OrderBy(t => t.TransactionDate)
                        .ThenBy(t => t.PigmyTransactionID)
                        .FirstOrDefaultAsync(t => t.TransactionType == "OPENING_BALANCE" 
                                               || t.ReferenceId == "SYS-OP-BAL"
                                               || (t.TransactionType == "DEPOSIT" &&
                                                   (t.Narration.Contains("Initial Opening Deposit") ||
                                                    t.Narration.Contains("Pigmy Opening/Historical Balance"))));

                    DateTime txDate = dto.AsOfDate ?? dto.OpeningDate ?? existing.OpeningDate;

                    if (opTx != null)
                    {
                        opTx.CrAmount = targetOpeningBal.Value;
                        opTx.DrAmount = 0;
                        if (dto.AsOfDate.HasValue && dto.AsOfDate.Value != default)
                        {
                            opTx.TransactionDate = dto.AsOfDate.Value;
                            opTx.ValueDate = dto.AsOfDate.Value;
                            opTx.Narration = $"Account Opening Deposit / Migration (As Of {dto.AsOfDate.Value:dd/MM/yyyy})";
                        }
                        else if (dto.OpeningDate.HasValue && dto.OpeningDate.Value != default)
                        {
                            opTx.TransactionDate = dto.OpeningDate.Value;
                            opTx.ValueDate = dto.OpeningDate.Value;
                        }
                    }
                    else
                    {
                        opTx = new PigmyTransaction
                        {
                            PigmyAccountID = id,
                            TransactionDate = txDate,
                            ValueDate = txDate,
                            TransactionType = "OPENING_BALANCE",
                            CrAmount = targetOpeningBal.Value,
                            DrAmount = 0,
                            BalanceAmount = targetOpeningBal.Value,
                            Narration = $"Account Opening Deposit / Migration (As Of {txDate:dd/MM/yyyy})",
                            ReferenceId = "SYS-OP-BAL",
                            PostedOn = DateTime.UtcNow,
                            MakerId = 1
                        };
                        _context.PigmyTransactions.Add(opTx);
                    }

                    // 3. Sync Opening Voucher if existed
                    if (!string.IsNullOrWhiteSpace(existing.AccountNo))
                    {
                        var opVoucher = await _context.Vouchers
                            .Include(v => v.VoucherDetails)
                            .FirstOrDefaultAsync(v => v.Narration != null && v.Narration.Contains($"Pigmy Initial Opening Deposit for A/C {existing.AccountNo}"));
                        if (opVoucher != null)
                        {
                            opVoucher.TotalAmount = targetOpeningBal.Value;
                            foreach (var vd in opVoucher.VoucherDetails)
                            {
                                vd.Amount = targetOpeningBal.Value;
                            }
                        }
                    }

                    await _context.SaveChangesAsync();

                    // 4. Recalculate running balance for all transactions and reconcile TotalDepositedAmount
                    var allTxs = await _context.PigmyTransactions
                        .Where(t => t.PigmyAccountID == id)
                        .OrderBy(t => t.TransactionDate)
                        .ThenBy(t => t.PigmyTransactionID)
                        .ToListAsync();

                    decimal runningBal = 0;
                    foreach (var tx in allTxs)
                    {
                        runningBal += (tx.CrAmount - tx.DrAmount);
                        tx.BalanceAmount = runningBal;
                    }

                    existing.TotalDepositedAmount = runningBal;
                }
                else if (opBalRecord == null && !await _context.PigmyTransactions.AsNoTracking().AnyAsync(t => t.PigmyAccountID == id))
                {
                    existing.TotalDepositedAmount = dto.TotalDepositedAmount;
                }

                if (openingPayableChanged && targetOpeningPayable.HasValue)
                {
                    if (opBalRecord != null)
                    {
                        opBalRecord.OpeningPayableInterest = targetOpeningPayable.Value;
                        opBalRecord.MigratedOn = DateTime.UtcNow;
                    }
                    else if (targetOpeningPayable.Value > 0m)
                    {
                        opBalRecord = new PigmyOpeningBalance
                        {
                            PigmyAccountID = id,
                            FinancialYear = !string.IsNullOrWhiteSpace(dto.FinancialYear) ? dto.FinancialYear : "Legacy",
                            AsOfDate = dto.AsOfDate ?? dto.OpeningDate ?? existing.OpeningDate,
                            MigratedBalanceAmount = targetOpeningBal ?? 0m,
                            OpeningPayableInterest = targetOpeningPayable.Value,
                            MigrationRemarks = "Migrated from previous software/year (Payable Updated)",
                            IsPostedToLedger = true,
                            MigratedOn = DateTime.UtcNow,
                            MigratedBy = 1
                        };
                        _context.PigmyOpeningBalances.Add(opBalRecord);
                    }
                }

                await _context.SaveChangesAsync();
                if (transaction != null) await transaction.CommitAsync();

                // Auto-sync Pigmy Scheme GL Liability (and Payable if changed or branch moved) Opening Balance with sub-ledger
                await SyncPigmyGlOpeningBalanceAsync(existing.PigmySchemeID, syncPayableLedger: openingPayableChanged || branchChanged);
                if (oldSchemeId > 0 && oldSchemeId != existing.PigmySchemeID)
                {
                    await SyncPigmyGlOpeningBalanceAsync(oldSchemeId, syncPayableLedger: openingPayableChanged || branchChanged);
                }

                return Ok(new { 
                    message = "पिग्मी खाते माहिती, सुरुवातीची शिल्लक आणि व्यवहार यशस्वीरीत्या अद्ययावत (Updated) झाले!",
                    branchID = existing.BranchID,
                    accountNo = existing.AccountNo,
                    formattedAccountNo = LuhnHelper.Format14Digit(existing.AccountNo),
                    previousAccountNo = existing.PreviousAccountNo,
                    openingBalance = opBalRecord?.MigratedBalanceAmount ?? targetOpeningBal ?? existing.TotalDepositedAmount,
                    openingPayableInterest = opBalRecord?.OpeningPayableInterest ?? targetOpeningPayable ?? 0m,
                    totalDepositedAmount = existing.TotalDepositedAmount
                });
            }
            catch (Exception ex)
            {
                if (transaction != null) await transaction.RollbackAsync();
                return StatusCode(500, new { message = "अद्ययावत करताना त्रुटी आली: " + ex.Message });
            }
            finally
            {
                if (transaction != null) await transaction.DisposeAsync();
            }
        }

        // POST: api/PigmyAccounts/BulkReassignBranch
        [HttpPost("BulkReassignBranch")]
        [MigrationLockFilter]
        public async Task<IActionResult> BulkReassignBranch([FromBody] PigmyBulkReassignBranchRequestDto request)
        {
            bool isAuthenticated = User?.Identity?.IsAuthenticated == true;
            bool isHo = !isAuthenticated || User.IsHeadOfficeAdmin();
            if (!isHo)
            {
                return StatusCode(403, new { message = "केवळ मुख्य कार्यालय (Admin/HO) खात्यांची शाखा बदलू शकते." });
            }

            string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
            if (lockError != null) return Conflict(new { message = lockError });

            if (request == null || request.TargetBranchID <= 0 || request.AccountIds == null || request.AccountIds.Count == 0)
            {
                return BadRequest(new { message = "कृपया लक्ष्य शाखा आणि किमान एक पिग्मी खाते निवडा." });
            }

            var targetBranch = await _context.Branches.AsNoTracking()
                .FirstOrDefaultAsync(b => b.BranchID == request.TargetBranchID);
            if (targetBranch == null)
            {
                return BadRequest(new { message = "निवडलेली लक्ष्य शाखा अस्तित्वात नाही." });
            }

            var distinctIds = request.AccountIds.Where(x => x > 0).Distinct().ToList();
            if (distinctIds.Count == 0)
            {
                return BadRequest(new { message = "कृपया वैध पिग्मी खाती निवडा." });
            }

            var accounts = await _context.PigmyAccounts
                .Where(a => distinctIds.Contains(a.PigmyAccountID))
                .ToListAsync();

            if (accounts.Count == 0)
            {
                return NotFound(new { message = "निवडलेली पिग्मी खाती सापडली नाहीत." });
            }

            var accountsToMove = accounts.Where(a => a.BranchID != targetBranch.BranchID).ToList();
            int skippedCount = accounts.Count - accountsToMove.Count;
            if (accountsToMove.Count == 0)
            {
                return Ok(new
                {
                    message = $"सर्व निवडलेली खाती आधीच '{targetBranch.BranchName}' शाखेत आहेत.",
                    movedCount = 0,
                    skippedCount,
                    targetBranchID = targetBranch.BranchID,
                    targetBranchName = targetBranch.BranchName
                });
            }

            var moveIds = accountsToMove.Select(a => a.PigmyAccountID).ToList();

            var moveSchemeIds = accountsToMove.Select(a => a.PigmySchemeID).Distinct().ToList();
            var restrictedSchemes = await _context.PigmySchemes.AsNoTracking()
                .Where(s => moveSchemeIds.Contains(s.PigmySchemeID) && s.BranchID.HasValue && s.BranchID.Value > 0 && s.BranchID.Value != targetBranch.BranchID)
                .ToListAsync();
            if (restrictedSchemes.Count > 0)
            {
                var restrictedNames = string.Join(", ", restrictedSchemes.Select(s => $"{s.SchemeName} (शाखा #{s.BranchID})"));
                return BadRequest(new
                {
                    message = $"खालील पिग्मी योजना फक्त त्यांच्या मूळ शाखेसाठीच मर्यादित असल्यामुळे ही खाती '{targetBranch.BranchName}' शाखेत वर्ग करता येत नाहीत: {restrictedNames}"
                });
            }

            var txBlocked = await _context.PigmyTransactions.AsNoTracking()
                .Where(t => moveIds.Contains(t.PigmyAccountID) &&
                    t.TransactionType != "OPENING_BALANCE" &&
                    t.ReferenceId != "SYS-OP-BAL" &&
                    !(t.TransactionType == "DEPOSIT" &&
                      (t.Narration.Contains("Initial Opening Deposit") ||
                       t.Narration.Contains("Pigmy Opening/Historical Balance"))))
                .Select(t => t.PigmyAccountID)
                .Distinct()
                .ToListAsync();

            var colBlocked = await _context.PigmyCollections.AsNoTracking()
                .Where(c => moveIds.Contains(c.PigmyAccountId) && c.CollectionSource != "OPENING_IMPORT")
                .Select(c => c.PigmyAccountId)
                .Distinct()
                .ToListAsync();

            var wdBlocked = await _context.PigmyWithdrawals.AsNoTracking()
                .Where(w => moveIds.Contains(w.PigmyAccountID))
                .Select(w => w.PigmyAccountID)
                .Distinct()
                .ToListAsync();

            var clBlocked = await _context.PigmyAccountClosures.AsNoTracking()
                .Where(c => moveIds.Contains(c.PigmyAccountID))
                .Select(c => c.PigmyAccountID)
                .Distinct()
                .ToListAsync();

            var intBlocked = await _context.PigmyInterestLogs.AsNoTracking()
                .Where(l => moveIds.Contains(l.PigmyAccountId))
                .Select(l => l.PigmyAccountId)
                .Distinct()
                .ToListAsync();

            var blockedIds = txBlocked.Concat(colBlocked).Concat(wdBlocked).Concat(clBlocked).Concat(intBlocked).ToHashSet();
            if (blockedIds.Count > 0)
            {
                var blockedAccNos = accountsToMove
                    .Where(a => blockedIds.Contains(a.PigmyAccountID))
                    .Select(a => a.AccountNo)
                    .Take(5)
                    .ToList();
                return BadRequest(new
                {
                    message = $"खालील {blockedIds.Count} खात्यांवर मायग्रेशननंतरचे व्यवहार (कलेक्शन/विड्रॉल/व्याज/क्लोजर) झाले असल्यामुळे शाखा बदलता येणार नाही: {string.Join(", ", blockedAccNos)}{(blockedIds.Count > 5 ? "..." : "")}"
                });
            }

            // Legacy duplicate check in target branch + scheme
            var existingTargetLegacies = await _context.PigmyAccounts.AsNoTracking()
                .Where(a => a.BranchID == targetBranch.BranchID && !moveIds.Contains(a.PigmyAccountID))
                .Select(a => new { a.PigmySchemeID, a.LegacyAccountNumber, a.OldAccountNo })
                .ToListAsync();

            var usedLegacyInTarget = new HashSet<(int SchemeId, string LegacyNo)>();
            foreach (var ex in existingTargetLegacies)
            {
                if (!string.IsNullOrWhiteSpace(ex.LegacyAccountNumber))
                    usedLegacyInTarget.Add((ex.PigmySchemeID, ex.LegacyAccountNumber.Trim().ToUpperInvariant()));
                if (!string.IsNullOrWhiteSpace(ex.OldAccountNo))
                    usedLegacyInTarget.Add((ex.PigmySchemeID, ex.OldAccountNo.Trim().ToUpperInvariant()));
            }

            var collisionErrors = new List<string>();
            foreach (var acc in accountsToMove)
            {
                string? leg = !string.IsNullOrWhiteSpace(acc.LegacyAccountNumber) ? acc.LegacyAccountNumber : acc.OldAccountNo;
                if (!string.IsNullOrWhiteSpace(leg))
                {
                    var key = (acc.PigmySchemeID, leg.Trim().ToUpperInvariant());
                    if (usedLegacyInTarget.Contains(key))
                    {
                        collisionErrors.Add($"खाते क्र. {acc.AccountNo} (जुना क्र. {leg})");
                    }
                    else
                    {
                        usedLegacyInTarget.Add(key);
                    }
                }
            }

            if (collisionErrors.Count > 0)
            {
                return BadRequest(new
                {
                    message = $"'{targetBranch.BranchName}' शाखेत खालील जुने खाते क्रमांक आधीच अस्तित्वात आहेत: {string.Join(", ", collisionErrors.Take(10))}"
                });
            }

            IDbContextTransaction? transaction = _context.Database.IsRelational()
                ? await _context.Database.BeginTransactionAsync()
                : null;
            try
            {
                var affectedSchemeIds = new HashSet<int>();
                foreach (var acc in accountsToMove)
                {
                    string oldAccNo = acc.AccountNo;
                    acc.BranchID = targetBranch.BranchID;

                    if (request.RegenerateAccountNo)
                    {
                        if (string.IsNullOrWhiteSpace(acc.PreviousAccountNo))
                        {
                            acc.PreviousAccountNo = oldAccNo;
                        }
                        acc.AccountNo = await GenerateNextPigmyAccountNo(targetBranch.BranchID, acc.PigmySchemeID, incrementSequence: true);
                    }

                    if (!string.IsNullOrWhiteSpace(oldAccNo))
                    {
                        var opVoucher = await _context.Vouchers
                            .FirstOrDefaultAsync(v => v.Narration != null && v.Narration.Contains($"Pigmy Initial Opening Deposit for A/C {oldAccNo}"));
                        if (opVoucher != null)
                        {
                            opVoucher.BranchID = targetBranch.BranchID;
                            if (acc.AccountNo != oldAccNo)
                            {
                                opVoucher.Narration = opVoucher.Narration!.Replace(oldAccNo, acc.AccountNo);
                            }
                        }
                    }

                    affectedSchemeIds.Add(acc.PigmySchemeID);
                }

                await _context.SaveChangesAsync();
                if (transaction != null) await transaction.CommitAsync();

                foreach (int sId in affectedSchemeIds)
                {
                    await SyncPigmyGlOpeningBalanceAsync(sId, syncPayableLedger: true);
                }

                return Ok(new
                {
                    message = $"{accountsToMove.Count} पिग्मी खाती यशस्वीरीत्या '{targetBranch.BranchName}' शाखेत हलवून दोन्ही शाखांची खतावणी (GL) सिंक केली आहे!",
                    movedCount = accountsToMove.Count,
                    skippedCount,
                    targetBranchID = targetBranch.BranchID,
                    targetBranchName = targetBranch.BranchName
                });
            }
            catch (Exception ex)
            {
                if (transaction != null) await transaction.RollbackAsync();
                return StatusCode(500, new { message = $"शाखा हस्तांतरण करताना त्रुटी आली: {ex.Message}" });
            }
            finally
            {
                if (transaction != null) await transaction.DisposeAsync();
            }
        }

        // DELETE: api/PigmyAccounts/5?force=false
        [HttpDelete("{id}")]
        public async Task<IActionResult> DeletePigmyAccount(int id, [FromQuery] bool force = false)
        {
            var pigmyAccount = await _context.PigmyAccounts.FindAsync(id);
            if (pigmyAccount == null)
            {
                return NotFound(new { message = "पिग्मी खाते सापडले नाही." });
            }

            if (User?.Identity?.IsAuthenticated == true && !User.IsHeadOfficeAdmin())
            {
                int callerBranchId = User.GetOperatingBranchId();
                if (callerBranchId > 0 && pigmyAccount.BranchID != callerBranchId)
                {
                    return Forbid();
                }
            }

            bool hasOpeningRecord = await _context.PigmyOpeningBalances.AsNoTracking().AnyAsync(o => o.PigmyAccountID == id);
            if (hasOpeningRecord)
            {
                string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
                if (lockError != null) return Conflict(new { message = lockError });
            }
            int schemeIdToSync = pigmyAccount.PigmySchemeID;

            var collectionsCount = await _context.PigmyCollections.CountAsync(c => c.PigmyAccountId == id);
            var transactionsCount = await _context.PigmyTransactions.CountAsync(t => t.PigmyAccountID == id);
            var totalRelated = collectionsCount + transactionsCount;

            if (totalRelated > 0 && !force)
            {
                return BadRequest(new { 
                    message = $"या खात्यावर {collectionsCount} पिग्मी कलेक्शन व {transactionsCount} व्यवहारांच्या नोंदी आहेत.",
                    canForce = true
                });
            }

            try
            {
                // Cascade delete associated records to prevent foreign key errors
                var collections = await _context.PigmyCollections.Where(c => c.PigmyAccountId == id).ToListAsync();
                if (collections.Any()) _context.PigmyCollections.RemoveRange(collections);

                var transactions = await _context.PigmyTransactions.Where(t => t.PigmyAccountID == id).ToListAsync();
                if (transactions.Any()) _context.PigmyTransactions.RemoveRange(transactions);

                var openingBalances = await _context.PigmyOpeningBalances.Where(o => o.PigmyAccountID == id).ToListAsync();
                if (openingBalances.Any()) _context.PigmyOpeningBalances.RemoveRange(openingBalances);

                var interestLogs = await _context.PigmyInterestLogs.Where(i => i.PigmyAccountId == id).ToListAsync();
                if (interestLogs.Any()) _context.PigmyInterestLogs.RemoveRange(interestLogs);

                // Cascade delete withdrawals
                var withdrawals = await _context.PigmyWithdrawals.Where(w => w.PigmyAccountID == id).ToListAsync();
                if (withdrawals.Any()) _context.PigmyWithdrawals.RemoveRange(withdrawals);

                // Cascade delete agent transfers
                var transfers = await _context.PigmyAgentAccountTransfers.Where(t => t.PigmyAccountID == id).ToListAsync();
                if (transfers.Any()) _context.PigmyAgentAccountTransfers.RemoveRange(transfers);

                // Unlink referencing AgentCustomerRequests to avoid foreign key or orphaned reference issues
                var linkedRequests = await _context.AgentCustomerRequests.Where(r => r.CreatedPigmyAccountID == id).ToListAsync();
                foreach (var r in linkedRequests)
                {
                    r.CreatedPigmyAccountID = null;
                }

                // Clean up related Opening Vouchers
                if (!string.IsNullOrWhiteSpace(pigmyAccount.AccountNo))
                {
                    var opVouchers = await _context.Vouchers
                        .Include(v => v.VoucherDetails)
                        .Where(v => v.Narration != null && v.Narration.Contains($"A/C {pigmyAccount.AccountNo}"))
                        .ToListAsync();
                    if (opVouchers.Any()) _context.Vouchers.RemoveRange(opVouchers);
                }

                var scheme = await _context.PigmySchemes.FindAsync(pigmyAccount.PigmySchemeID);
                int schemeCodeNum = 301;
                if (scheme != null && !string.IsNullOrWhiteSpace(scheme.SchemeCode))
                {
                    var sDigits = new string(scheme.SchemeCode.Where(char.IsDigit).ToArray());
                    if (int.TryParse(sDigits, out int parsedScheme) && parsedScheme > 0)
                        schemeCodeNum = parsedScheme;
                }

                var seq = await _context.PigmyAccountSequences.FirstOrDefaultAsync(s => s.BranchID == pigmyAccount.BranchID && s.SchemeCodeNumeric == schemeCodeNum);
                if (seq != null)
                {
                    // Remove the current account and save
                    _context.PigmyAccounts.Remove(pigmyAccount);
                    await _context.SaveChangesAsync();

                    // Recalculate true max sequence from remaining accounts
                    var existingAccs = await _context.PigmyAccounts
                        .Where(a => a.BranchID == pigmyAccount.BranchID && a.PigmySchemeID == pigmyAccount.PigmySchemeID && a.AccountNo != null)
                        .Select(a => a.AccountNo)
                        .ToListAsync();

                    int maxSeq = 0;
                    foreach (var accNo in existingAccs)
                    {
                        var d = new string(accNo!.Where(char.IsDigit).ToArray());
                        if (d.Length == 14)
                        {
                            string seqPart = d.Substring(6, 7);
                            if (int.TryParse(seqPart, out int sVal) && sVal > maxSeq)
                            {
                                maxSeq = sVal;
                            }
                        }
                    }

                    seq.LastSequenceNumber = maxSeq;
                    seq.UpdatedOn = DateTime.UtcNow;
                    _context.PigmyAccountSequences.Update(seq);
                    await _context.SaveChangesAsync();
                    
                    await SyncPigmyGlOpeningBalanceAsync(schemeIdToSync);
                    return Ok(new { message = "पिग्मी खाते यशस्वीरीत्या हटवले!" });
                }

                _context.PigmyAccounts.Remove(pigmyAccount);
                await _context.SaveChangesAsync();

                // If the deleted record was the highest/only PigmyAccountID, automatically decrement/reseed identity counter
                try
                {
                    var maxRemainingId = await _context.PigmyAccounts.MaxAsync(p => (int?)p.PigmyAccountID) ?? 0;
                    if (id >= maxRemainingId)
                    {
                        int reseedVal = maxRemainingId;
                        await _context.Database.ExecuteSqlInterpolatedAsync($"DBCC CHECKIDENT ('PigmyAccounts', RESEED, {reseedVal});");
                    }
                }
                catch (Exception reseedEx)
                {
                    Console.WriteLine($"[WARNING] PigmyAccount reseed error: {reseedEx.Message}");
                }
                await SyncPigmyGlOpeningBalanceAsync(schemeIdToSync);
                return Ok(new { message = "पिग्मी खाते यशस्वीरीत्या डिलीट झाले." });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "खाते डिलीट करताना त्रुटी आली: " + ex.Message });
            }
        }

        // POST: api/PigmyAccounts/ClearAllPigmyData
        [HttpPost("ClearAllPigmyData")]
        public async Task<IActionResult> ClearAllPigmyData()
        {
            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var pigmyLedgerIds = await Helpers.PigmyOpeningQueryHelper.ResolvePigmyLiabilityLedgerIdsAsync(_context);

                _context.PigmyCollections.RemoveRange(_context.PigmyCollections);
                _context.PigmyTransactions.RemoveRange(_context.PigmyTransactions);
                _context.PigmyInterestLogs.RemoveRange(_context.PigmyInterestLogs);
                _context.PigmyOpeningBalances.RemoveRange(_context.PigmyOpeningBalances);
                _context.PigmyAgentCommissions.RemoveRange(_context.PigmyAgentCommissions);
                _context.PigmyAgentCashDeposits.RemoveRange(_context.PigmyAgentCashDeposits);
                _context.PigmyAccounts.RemoveRange(_context.PigmyAccounts);
                _context.PigmyAccountSequences.RemoveRange(_context.PigmyAccountSequences);
                _context.PigmyAgents.RemoveRange(_context.PigmyAgents);
                _context.PigmySchemes.RemoveRange(_context.PigmySchemes);
                _context.PigmyCommissionSettings.RemoveRange(_context.PigmyCommissionSettings);

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                // Reset only Pigmy Deposit Liability Ledgers in BranchLedgerOpeningBalances to 0 (never touch पिग्मी तारण कर्जे!)
                if (pigmyLedgerIds.Count > 0)
                {
                    var obRowsToReset = await _context.BranchLedgerOpeningBalances
                        .Where(b => pigmyLedgerIds.Contains(b.LedgerID))
                        .ToListAsync();
                    foreach (var row in obRowsToReset)
                    {
                        row.OpeningBalance = 0m;
                        row.OpeningBalanceType = "Cr";
                        row.UpdatedOn = DateTime.UtcNow;
                    }
                    await _context.SaveChangesAsync();
                }

                return Ok(new { message = "पिग्मी मॉड्युलमधील योजना, एजंट, खाती आणि सर्व व्यवहारांचा डेटा यशस्वीरीत्या डिलीट झाला आहे!" });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, new { message = "डेटा डिलीट करताना त्रुटी आली: " + ex.Message });
            }
        }

        // ==========================================
        // PIGMY REAL-TIME GL RECONCILIATION & AUTO-SYNC
        // ==========================================

        // POST/GET: api/PigmyAccounts/SyncAllGlOpeningBalances
        [HttpPost("SyncAllGlOpeningBalances")]
        [HttpGet("SyncAllGlOpeningBalances")]
        public async Task<IActionResult> SyncAllGlOpeningBalances()
        {
            string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
            if (lockError != null) return Conflict(new { message = lockError });

            try
            {
                var schemes = await _context.PigmySchemes.ToListAsync();
                int syncedCount = 0;
                foreach (var scheme in schemes)
                {
                    await SyncPigmyGlOpeningBalanceAsync(scheme.PigmySchemeID);
                    syncedCount++;
                }
                return Ok(new { message = $"सर्व पिग्मी योजनांची मुख्य खतावणी (GL) आरंभिक शिल्लक तेरीज व ताळेबंदशी यशस्वीरित्या सिंक झाली आहे. (एकूण {syncedCount} योजना अद्यतनित)", syncedCount });
            }
            catch (Exception ex)
            {
                return StatusCode(500, "पिग्मी खतावणी सिंक करताना त्रुटी आली: " + ex.Message);
            }
        }

        // GET: api/PigmyAccounts/GlReconciliation?branchId=1
        [HttpGet("GlReconciliation")]
        public async Task<ActionResult<PigmyGlReconciliationResponseDto>> GetGlReconciliation([FromQuery] int? branchId = null)
        {
            int resolvedBranchId;
            if (User?.Identity?.IsAuthenticated == true)
            {
                if (!User.IsHeadOfficeAdmin())
                {
                    resolvedBranchId = User.GetOperatingBranchId();
                }
                else if (branchId.HasValue)
                {
                    resolvedBranchId = branchId.Value; // 0 = all branches, >0 = specific branch
                }
                else
                {
                    resolvedBranchId = User.GetOperatingBranchId();
                }
            }
            else
            {
                resolvedBranchId = branchId ?? 1;
            }

            var schemes = await _context.PigmySchemes.ToListAsync();
            var response = new PigmyGlReconciliationResponseDto();
            var obMap = await Helpers.BranchLedgerBalanceHelper.GetOpeningBalanceMapAsync(
                _context, resolvedBranchId > 0 ? resolvedBranchId : null);
            var reconAllGroups = await _context.AccountGroups.AsNoTracking().ToListAsync();
            var reconAllLedgers = await _context.Ledgers.AsNoTracking().ToListAsync();
            DateTime reconCutoffDate = await ResolveOpeningCutoffDateAsync();
            var initialSnapshots = await Helpers.PigmyOpeningQueryHelper.GetInitialOpeningSnapshotsAsync(
                _context,
                resolvedBranchId > 0 ? resolvedBranchId : null,
                reconCutoffDate);

            decimal grandTotalGl = 0;
            decimal grandTotalSl = 0;
            decimal grandTotalPayableSl = 0;
            int grandTotalAccounts = 0;

            var branchPayableAccQuery = _context.PigmyAccounts.AsNoTracking();
            if (resolvedBranchId > 0)
            {
                branchPayableAccQuery = branchPayableAccQuery.Where(a => a.BranchID == resolvedBranchId);
            }
            var branchPayableAccounts = await branchPayableAccQuery
                .Select(a => new { a.PigmyAccountID, a.PigmySchemeID })
                .ToListAsync();
            var branchPayableAccIds = branchPayableAccounts.Select(a => a.PigmyAccountID).ToList();
            var latestOpeningPayableMap = new Dictionary<int, decimal>();
            for (int i = 0; i < branchPayableAccIds.Count; i += 1000)
            {
                var chunk = branchPayableAccIds.Skip(i).Take(1000).ToList();
                var obs = await _context.PigmyOpeningBalances
                    .AsNoTracking()
                    .Where(o => chunk.Contains(o.PigmyAccountID))
                    .Select(o => new { o.PigmyOpeningBalanceID, o.PigmyAccountID, o.OpeningPayableInterest })
                    .ToListAsync();
                foreach (var grp in obs.GroupBy(o => o.PigmyAccountID))
                {
                    latestOpeningPayableMap[grp.Key] = grp.OrderByDescending(x => x.PigmyOpeningBalanceID).First().OpeningPayableInterest;
                }
            }

            foreach (var scheme in schemes)
            {
                var item = new PigmyGlReconciliationDto
                {
                    BranchID = resolvedBranchId,
                    PigmySchemeID = scheme.PigmySchemeID,
                    SchemeName = scheme.SchemeName,
                    SchemeCode = scheme.SchemeCode ?? scheme.PigmySchemeID.ToString("D3"),
                    PigmyLiabilityLedgerID = scheme.PigmyLiabilityLedgerID,
                    InterestPostingMethod = string.Equals(scheme.InterestPostingMethod?.Trim(), "ProvisionToPayable", StringComparison.OrdinalIgnoreCase)
                        ? "ProvisionToPayable"
                        : "CapitalizeToPrincipal",
                    InterestPayableLedgerID = scheme.InterestPayableLedgerID
                };

                if (scheme.InterestPayableLedgerID.HasValue && scheme.InterestPayableLedgerID.Value > 0)
                {
                    var payLedger = reconAllLedgers.FirstOrDefault(l => l.LedgerID == scheme.InterestPayableLedgerID.Value);
                    item.InterestPayableLedgerName = payLedger?.LedgerName ?? string.Empty;
                    if (obMap.TryGetValue(scheme.InterestPayableLedgerID.Value, out var payGlOb))
                    {
                        item.GlPayableOpeningBalance = Math.Max(0m, Math.Round(payGlOb.Cr - payGlOb.Dr, 2, MidpointRounding.AwayFromZero));
                    }
                }

                decimal schemePayableSl = Math.Round(
                    branchPayableAccounts
                        .Where(a => a.PigmySchemeID == scheme.PigmySchemeID)
                        .Sum(a => latestOpeningPayableMap.TryGetValue(a.PigmyAccountID, out var pv) ? pv : 0m),
                    2,
                    MidpointRounding.AwayFromZero);
                item.SlTotalOpeningPayableInterest = schemePayableSl;
                if (scheme.InterestPayableLedgerID.HasValue && scheme.InterestPayableLedgerID.Value > 0)
                {
                    var paySiblingIds = schemes
                        .Where(s => s.InterestPayableLedgerID == scheme.InterestPayableLedgerID.Value)
                        .Select(s => s.PigmySchemeID)
                        .ToHashSet();
                    decimal totalPaySlForLedger = Math.Round(
                        branchPayableAccounts
                            .Where(a => paySiblingIds.Contains(a.PigmySchemeID))
                            .Sum(a => latestOpeningPayableMap.TryGetValue(a.PigmyAccountID, out var pv) ? pv : 0m),
                        2,
                        MidpointRounding.AwayFromZero);
                    item.PayableDifference = Math.Round(item.GlPayableOpeningBalance - totalPaySlForLedger, 2, MidpointRounding.AwayFromZero);
                }
                grandTotalPayableSl += schemePayableSl;

                Ledger? ledger = null;
                if (scheme.PigmyLiabilityLedgerID.HasValue && scheme.PigmyLiabilityLedgerID.Value > 0)
                {
                    ledger = reconAllLedgers.FirstOrDefault(l => l.LedgerID == scheme.PigmyLiabilityLedgerID.Value);
                }
                else
                {
                    ledger = reconAllLedgers.FirstOrDefault(l =>
                    {
                        string? rootNat = reconAllGroups.Count > 0
                            ? Helpers.BranchLedgerBalanceHelper.ResolveGroupRootNature(l.GroupID, reconAllGroups)
                            : null;
                        return Helpers.PigmyOpeningQueryHelper.IsPigmyDepositLiabilityLedger(l.LedgerName, l.AccountType, rootNat);
                    });
                }

                var processedLedgers = new HashSet<int>();

                if (ledger != null)
                {
                    item.PigmyLiabilityLedgerID = ledger.LedgerID;
                    item.PigmyLiabilityLedgerName = ledger.LedgerName;
                    if (obMap.TryGetValue(ledger.LedgerID, out var glOb))
                    {
                        decimal netCr = glOb.Cr - glOb.Dr;
                        item.GlLiabilityOpeningBalance = Math.Abs(netCr);
                        item.GlOpeningBalanceType = netCr >= 0 ? "Cr" : "Dr";
                    }
                    else
                    {
                        item.GlLiabilityOpeningBalance = 0m;
                        item.GlOpeningBalanceType = "Cr";
                    }
                }
                else
                {
                    item.PigmyLiabilityLedgerName = "(खतावणी लिंक नाही)";
                    item.Status = "NoLedger";
                    item.StatusMessage = "योजनेला मुख्य खतावणी लिंक केलेली नाही.";
                }

                // Single Source of Truth (SSOT): use GetInitialOpeningSnapshotsAsync so transaction-backed 31/03 accounts
                // (e.g. Bambavade ₹4,000) and pre-cutoff closures match OpeningBalanceReportsController & GL Sync 100%!
                var schemeSnapshots = initialSnapshots
                    .Where(s => s.PigmySchemeID == scheme.PigmySchemeID)
                    .ToList();

                item.TotalAccountsCount = schemeSnapshots.Count;

                decimal totalSl = Math.Round(schemeSnapshots.Sum(s => s.OpeningBalance), 2, MidpointRounding.AwayFromZero);

                item.SlTotalMigratedBalance = totalSl;

                if (ledger != null)
                {
                    var mappedSchemeIds = schemes
                        .Where(s => s.PigmyLiabilityLedgerID == ledger.LedgerID)
                        .Select(s => s.PigmySchemeID)
                        .ToList();

                    if (!mappedSchemeIds.Contains(scheme.PigmySchemeID))
                    {
                        mappedSchemeIds.Add(scheme.PigmySchemeID);
                    }

                    var mappedSchemeSet = mappedSchemeIds.ToHashSet();
                    decimal totalSlForLedger = Math.Round(
                        initialSnapshots
                            .Where(s => mappedSchemeSet.Contains(s.PigmySchemeID))
                            .Sum(s => s.OpeningBalance),
                        2,
                        MidpointRounding.AwayFromZero);

                    item.Difference = item.GlLiabilityOpeningBalance - totalSlForLedger;

                    if (item.Difference == 0)
                    {
                        item.Status = "Reconciled";
                        item.StatusMessage = mappedSchemeIds.Count > 1 
                            ? $"मुख्य खतावणी आणि सर्व संलग्न उप-खाती पूर्णतः जुळली आहेत. (एकत्रित शिल्लक: ₹{totalSlForLedger:N2})"
                            : "मुख्य खतावणी व उप-खाती पूर्णतः जुळलेली आहेत.";
                    }
                    else
                    {
                        item.Status = "Difference";
                        item.StatusMessage = $"तफावत: ₹{Math.Abs(item.Difference):N2} (GL: ₹{item.GlLiabilityOpeningBalance:N2}, उप-खाते: ₹{totalSlForLedger:N2})";
                    }
                }

                response.Schemes.Add(item);
                grandTotalSl += item.SlTotalMigratedBalance;
                grandTotalAccounts += item.TotalAccountsCount;
            }

            var resolvedLiabilityIds = await Helpers.PigmyOpeningQueryHelper.ResolvePigmyLiabilityLedgerIdsAsync(_context);
            grandTotalGl = resolvedLiabilityIds.Sum(id =>
                obMap.TryGetValue(id, out var glOb) ? Math.Max(0m, glOb.Cr - glOb.Dr) : 0m);

            var payableLedgerIds = schemes
                .Where(s => s.InterestPayableLedgerID.HasValue && s.InterestPayableLedgerID.Value > 0)
                .Select(s => s.InterestPayableLedgerID!.Value)
                .Distinct()
                .ToList();
            decimal grandTotalPayableGl = Math.Round(
                payableLedgerIds.Sum(id => obMap.TryGetValue(id, out var payGlOb) ? Math.Max(0m, payGlOb.Cr - payGlOb.Dr) : 0m),
                2,
                MidpointRounding.AwayFromZero);
            grandTotalPayableSl = Math.Round(grandTotalPayableSl, 2, MidpointRounding.AwayFromZero);

            response.Summary = new PigmyGlReconciliationDto
            {
                SchemeName = "सर्व पिग्मी योजना (एकूण बेरीज)",
                GlLiabilityOpeningBalance = grandTotalGl,
                SlTotalMigratedBalance = grandTotalSl,
                TotalAccountsCount = grandTotalAccounts,
                Difference = grandTotalGl - grandTotalSl,
                GlPayableOpeningBalance = grandTotalPayableGl,
                SlTotalOpeningPayableInterest = grandTotalPayableSl,
                PayableDifference = Math.Round(grandTotalPayableGl - grandTotalPayableSl, 2, MidpointRounding.AwayFromZero),
                Status = (grandTotalGl - grandTotalSl) == 0 ? "Reconciled" : "Difference",
                StatusMessage = (grandTotalGl - grandTotalSl) == 0 
                    ? "सर्व योजनांचा मुख्य खतावणी आणि ताळेबंद ताळमेळ १००% अचूक आहे." 
                    : $"एकूण तफावत: ₹{Math.Abs(grandTotalGl - grandTotalSl):N2}"
            };

            return Ok(response);
        }

        private Task SyncPigmyGlOpeningBalanceAsync(int schemeId, bool syncPayableLedger = false)
        {
            return Helpers.PigmyOpeningQueryHelper.SyncPigmySchemeGlOpeningBalanceAsync(_context, schemeId, syncPayableLedger);
        }
    }

    public class PigmyGlReconciliationDto
    {
        public int BranchID { get; set; } = 1;
        public int PigmySchemeID { get; set; }
        public string SchemeName { get; set; } = string.Empty;
        public string SchemeCode { get; set; } = string.Empty;
        public string InterestPostingMethod { get; set; } = "CapitalizeToPrincipal";
        public int? PigmyLiabilityLedgerID { get; set; }
        public string PigmyLiabilityLedgerName { get; set; } = string.Empty;
        public decimal GlLiabilityOpeningBalance { get; set; }
        public string GlOpeningBalanceType { get; set; } = "Cr";
        public decimal SlTotalMigratedBalance { get; set; }
        public int? InterestPayableLedgerID { get; set; }
        public string InterestPayableLedgerName { get; set; } = string.Empty;
        public decimal GlPayableOpeningBalance { get; set; }
        public decimal SlTotalOpeningPayableInterest { get; set; }
        public decimal PayableDifference { get; set; }
        public int TotalAccountsCount { get; set; }
        public decimal Difference { get; set; } // GL - SL
        public string Status { get; set; } = "Pending"; // "Reconciled", "Difference", "NoLedger"
        public string StatusMessage { get; set; } = string.Empty;
    }

    public class PigmyGlReconciliationResponseDto
    {
        public PigmyGlReconciliationDto Summary { get; set; } = new();
        public List<PigmyGlReconciliationDto> Schemes { get; set; } = new();
    }
}
