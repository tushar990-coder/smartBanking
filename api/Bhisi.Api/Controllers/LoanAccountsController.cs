using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using System.Security.Claims;
using Bhisi.Api.Helpers;

namespace Bhisi.Api.Controllers
{
    [Route("api/[controller]")]
    [ApiController]
    public class LoanAccountsController : ControllerBase
    {
        private readonly AppDbContext _context;

        public LoanAccountsController(AppDbContext context)
        {
            _context = context;
        }

        // GET: api/LoanAccounts/next-account-no?branchId=1&loanRateId=1&excludeApplicationId=5
        [HttpGet("next-account-no")]
        public async Task<ActionResult<object>> GetNextAccountNo(
            [FromQuery] int? branchId = null,
            [FromQuery] int? loanRateId = null,
            [FromQuery] int? excludeApplicationId = null)
        {
            int targetBranchId = branchId ?? 1;
            int schemeCodeNum = 201;
            if (loanRateId.HasValue && loanRateId.Value > 0)
            {
                var lr = await _context.LoanRates.FindAsync(loanRateId.Value);
                if (lr != null && !string.IsNullOrWhiteSpace(lr.LoanCode))
                {
                    var sDigits = new string(lr.LoanCode.Where(char.IsDigit).ToArray());
                    if (!string.IsNullOrEmpty(sDigits) && int.TryParse(sDigits, out int parsed) && parsed > 0)
                    {
                        schemeCodeNum = parsed < 100 ? 200 + parsed : parsed;
                    }
                    else
                    {
                        schemeCodeNum = 200 + lr.LoanRateID;
                    }
                }
                else if (lr != null)
                {
                    schemeCodeNum = 200 + lr.LoanRateID;
                }
            }

            var existingLoanAccs = await _context.LoanAccounts
                .Where(a => a.BranchID == targetBranchId && a.LoanAccountNo != null)
                .Select(l => l.LoanAccountNo!)
                .ToListAsync();

            int maxSeq = 0;
            foreach (var accNo in existingLoanAccs)
            {
                var digitsOnly = new string(accNo.Where(char.IsDigit).ToArray());
                if (digitsOnly.Length == 14)
                {
                    string seqPart = digitsOnly.Substring(6, 7);
                    if (int.TryParse(seqPart, out int sVal) && sVal > maxSeq)
                    {
                        maxSeq = sVal;
                    }
                }
                else
                {
                    maxSeq = Math.Max(maxSeq, existingLoanAccs.Count);
                }
            }

            int nextSeq = maxSeq + 1;
            string nextAccNo = Helpers.AccountNumberHelper.Generate14DigitAccountNo(targetBranchId, schemeCodeNum, nextSeq);
            while (existingLoanAccs.Contains(nextAccNo))
            {
                nextSeq++;
                nextAccNo = Helpers.AccountNumberHelper.Generate14DigitAccountNo(targetBranchId, schemeCodeNum, nextSeq);
            }

            // 2. Determine Next Legacy (Old) Account Number for the selected Loan Scheme
            // Considers BOTH LoanAccounts (including 31/03 Opening Balance & disbursed loans) AND active LoanApplications
            string nextLegacyAccountNo = "1";
            var existingLegacyAccounts = new List<object>();
            if (loanRateId.HasValue && loanRateId.Value > 0)
            {
                var rawLegacyRows = await _context.LoanAccounts
                    .AsNoTracking()
                    .Where(a => a.BranchID == targetBranchId &&
                                a.LoanRateID == loanRateId.Value &&
                                a.LegacyAccountNumber != null &&
                                a.LegacyAccountNumber != "")
                    .Select(a => new
                    {
                        loanAccountID = a.LoanAccountID,
                        loanApplicationID = a.LoanApplicationID,
                        loanAccountNo = a.LoanAccountNo ?? "",
                        legacyAccountNumber = a.LegacyAccountNumber!,
                        firstName = a.Customer != null ? a.Customer.FirstName : null,
                        middleName = a.Customer != null ? a.Customer.MiddleName : null,
                        lastName = a.Customer != null ? a.Customer.LastName : null
                    })
                    .ToListAsync();

                var rawAppLegacyRows = await _context.LoanApplications
                    .AsNoTracking()
                    .Where(a => a.BranchID == targetBranchId &&
                                a.LoanRateID == loanRateId.Value &&
                                a.LegacyAccountNumber != null &&
                                a.LegacyAccountNumber != "" &&
                                a.SanctionStatus != "Rejected" &&
                                a.SanctionStatus != "Cancelled" &&
                                (!excludeApplicationId.HasValue || a.LoanApplicationID != excludeApplicationId.Value))
                    .Select(a => new
                    {
                        loanApplicationID = a.LoanApplicationID,
                        applicationNo = a.ApplicationNo ?? "",
                        legacyAccountNumber = a.LegacyAccountNumber!,
                        firstName = a.Customer != null ? a.Customer.FirstName : null,
                        middleName = a.Customer != null ? a.Customer.MiddleName : null,
                        lastName = a.Customer != null ? a.Customer.LastName : null
                    })
                    .ToListAsync();

                int maxLegacySeq = 0;
                var seenLegacyKeys = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

                void TrackLegacySeq(string trimmedVal)
                {
                    if (int.TryParse(trimmedVal, out int numVal))
                    {
                        if (numVal > maxLegacySeq) maxLegacySeq = numVal;
                    }
                    else
                    {
                        var match = System.Text.RegularExpressions.Regex.Match(trimmedVal, @"\d+$");
                        if (match.Success && int.TryParse(match.Value, out int extractedVal))
                        {
                            if (extractedVal > maxLegacySeq) maxLegacySeq = extractedVal;
                        }
                    }
                }

                foreach (var row in rawLegacyRows)
                {
                    var trimmed = row.legacyAccountNumber.Trim();
                    if (string.IsNullOrEmpty(trimmed)) continue;
                    TrackLegacySeq(trimmed);
                    seenLegacyKeys.Add(trimmed);

                    string custName = string.Join(" ", new[] { row.firstName, row.middleName, row.lastName }
                        .Where(s => !string.IsNullOrWhiteSpace(s))).Trim();
                    existingLegacyAccounts.Add(new
                    {
                        row.loanAccountID,
                        row.loanApplicationID,
                        row.loanAccountNo,
                        legacyAccountNumber = trimmed,
                        customerName = custName,
                        source = "LoanAccount"
                    });
                }

                foreach (var appRow in rawAppLegacyRows)
                {
                    var trimmed = appRow.legacyAccountNumber.Trim();
                    if (string.IsNullOrEmpty(trimmed)) continue;
                    TrackLegacySeq(trimmed);
                    if (seenLegacyKeys.Contains(trimmed)) continue;
                    seenLegacyKeys.Add(trimmed);

                    string custName = string.Join(" ", new[] { appRow.firstName, appRow.middleName, appRow.lastName }
                        .Where(s => !string.IsNullOrWhiteSpace(s))).Trim();
                    existingLegacyAccounts.Add(new
                    {
                        loanAccountID = 0,
                        loanApplicationID = (int?)appRow.loanApplicationID,
                        loanAccountNo = appRow.applicationNo,
                        legacyAccountNumber = trimmed,
                        customerName = custName,
                        source = "LoanApplication"
                    });
                }

                if (maxLegacySeq > 0)
                {
                    nextLegacyAccountNo = (maxLegacySeq + 1).ToString();
                }
                else
                {
                    nextLegacyAccountNo = "1";
                }
            }

            string lastLegacyAccountNo = (long.TryParse(nextLegacyAccountNo, out long nextLoanLeg) && nextLoanLeg > 1)
                ? (nextLoanLeg - 1).ToString()
                : "0";

            string formattedNo = Helpers.AccountNumberHelper.Format14Digit(nextAccNo);
            return Ok(new {
                nextAccountNo = nextAccNo,
                accountNo = nextAccNo,
                formattedAccountNo = formattedNo,
                displayAccountNo = formattedNo,
                lastLegacyAccountNo = lastLegacyAccountNo,
                nextLegacyAccountNo = nextLegacyAccountNo,
                existingLegacyAccounts = existingLegacyAccounts
            });
        }

        public static (decimal AlreadyDisbursed, decimal PendingLimit, int ExistingTrancheCount) ComputeAccountTrancheProgress(
            bool isOpeningBalance,
            decimal sanctionedAmount,
            decimal? openingPurePrincipalBalance,
            decimal? openingPrincipalBalance,
            decimal currentPrincipalBalance,
            IEnumerable<(decimal Amount, bool IsObRow)> validDisbursements)
        {
            var list = validDisbursements?.ToList() ?? new List<(decimal Amount, bool IsObRow)>();
            decimal disbTableSum = list.Sum(d => d.Amount);
            int trancheCount = list.Count;
            bool hasObRow = list.Any(d => d.IsObRow);

            decimal alreadyDisbursed = disbTableSum;
            if (isOpeningBalance && !hasObRow)
            {
                decimal fallbackObDisbursed = openingPurePrincipalBalance
                    ?? openingPrincipalBalance
                    ?? Math.Max(0m, currentPrincipalBalance - disbTableSum);
                alreadyDisbursed = Math.Max(0m, fallbackObDisbursed) + disbTableSum;
                trancheCount += 1;
            }

            decimal pendingLimit = Math.Max(0m, Math.Round(sanctionedAmount - alreadyDisbursed, 2, MidpointRounding.AwayFromZero));
            return (
                Math.Round(alreadyDisbursed, 2, MidpointRounding.AwayFromZero),
                pendingLimit,
                Math.Max(1, trancheCount)
            );
        }

        // GET: api/LoanAccounts/pending-tranches?branchId=1
        [HttpGet("pending-tranches")]
        public async Task<ActionResult<IEnumerable<object>>> GetPendingTrancheAccounts([FromQuery] int? branchId = null)
        {
            string? branchClaim = User?.FindFirst("BranchID")?.Value ?? User?.FindFirst("branchId")?.Value;
            int.TryParse(branchClaim, out int userBranchId);
            bool isHO = User.IsHeadOfficeAdmin();

            int? effectiveBranchId = User != null ? User.ResolveOptionalBranchId(branchId) : branchId;
            if (!isHO && User?.Identity?.IsAuthenticated == true)
            {
                effectiveBranchId = userBranchId > 0 ? userBranchId : User.GetOperatingBranchId();
            }

            var sessionDate = User.GetSessionBusinessDate(Request);
            var sessionCutoffEnd = User.ResolveSessionCutoffEnd(Request);
            bool hasPostCutoff = sessionCutoffEnd.HasValue && await HasPostCutoffLoanActivityAsync(sessionCutoffEnd.Value);

            // Step 1: Ultra-fast numeric scan without heavy Customer/Guarantor joins
            var baseQuery = _context.LoanAccounts
                .AsNoTracking()
                .Where(l => l.SanctionedAmount > 0);

            if (sessionCutoffEnd.HasValue)
            {
                var cutoffEnd = sessionCutoffEnd.Value;
                baseQuery = baseQuery.Where(l => (l.LoanDisbursementDate ?? l.OpeningDate) <= cutoffEnd);
                if (hasPostCutoff)
                {
                    baseQuery = baseQuery.Where(l =>
                        l.Status == "Active" ||
                        _context.LoanCollections.Any(c => c.LoanAccountID == l.LoanAccountID && c.CollectionDate > cutoffEnd));
                }
                else
                {
                    baseQuery = baseQuery.Where(l => l.Status == "Active");
                }
            }
            else
            {
                baseQuery = baseQuery.Where(l => l.Status == "Active");
            }

            if (effectiveBranchId.HasValue && effectiveBranchId.Value > 0)
            {
                baseQuery = baseQuery.Where(l => l.BranchID == effectiveBranchId.Value);
            }

            var candidateRows = await baseQuery
                .Select(l => new
                {
                    l.LoanAccountID,
                    l.SanctionedAmount,
                    l.IsOpeningBalance,
                    l.OpeningPurePrincipalBalance,
                    l.OpeningPrincipalBalance,
                    l.PrincipalBalance,
                    l.Status,
                    l.MaturityDate,
                    l.InitialNpaClassification,
                    IsRevolvingLimit = l.LoanRate != null && l.LoanRate.IsRevolvingLimit
                })
                .ToListAsync();

            if (candidateRows.Count == 0)
            {
                return Ok(Array.Empty<object>());
            }

            DateTime effectiveToday = (sessionDate ?? DateTime.Today).Date;

            // Step 1B: Aggregate disbursements in SQL (GroupBy) instead of transferring all individual disbursement rows into C# memory
            var candidateIds = candidateRows.Select(c => c.LoanAccountID).ToList();
            var disbAggMap = new Dictionary<int, (decimal TotalDisbursed, int Count, bool HasObRow)>();
            for (int i = 0; i < candidateIds.Count; i += 1000)
            {
                var chunk = candidateIds.Skip(i).Take(1000).ToList();
                var disbsQ = _context.LoanDisbursements
                    .AsNoTracking()
                    .Where(d => chunk.Contains(d.LoanAccountID) &&
                                (d.Voucher == null || (d.Voucher.Status != "Rejected" && d.Voucher.Status != "Cancelled")));
                if (sessionCutoffEnd.HasValue)
                {
                    var cutoffEnd = sessionCutoffEnd.Value;
                    disbsQ = disbsQ.Where(d => d.DisbursementDate <= cutoffEnd);
                }
                var chunkAgg = await disbsQ
                    .GroupBy(d => d.LoanAccountID)
                    .Select(g => new
                    {
                        LoanAccountID = g.Key,
                        TotalDisbursed = g.Sum(d => d.DisbursementAmount),
                        Count = g.Count(),
                        ObCount = g.Count(d => d.PaymentMode == "Opening Balance" || (d.Remarks != null && d.Remarks.Contains("Opening Balance")))
                    })
                    .ToListAsync();

                foreach (var a in chunkAgg)
                {
                    disbAggMap[a.LoanAccountID] = (a.TotalDisbursed, a.Count, a.ObCount > 0);
                }
            }

            // Pre-filter candidates using SQL aggregates BEFORE any heavy backdated snapshot query
            var preProgressByAccountId = new Dictionary<int, (decimal AlreadyDisbursed, decimal PendingLimit, int ExistingTrancheCount)>();
            bool needsBackdatedFallback = false;
            foreach (var c in candidateRows)
            {
                disbAggMap.TryGetValue(c.LoanAccountID, out var agg);
                decimal disbTableSum = agg.TotalDisbursed;
                int trancheCount = agg.Count;
                bool hasObRow = agg.HasObRow;

                decimal alreadyDisbursed = disbTableSum;
                if (c.IsOpeningBalance && !hasObRow)
                {
                    if (!c.OpeningPurePrincipalBalance.HasValue && !c.OpeningPrincipalBalance.HasValue && hasPostCutoff)
                    {
                        needsBackdatedFallback = true;
                    }
                    decimal fallbackObDisbursed = c.OpeningPurePrincipalBalance
                        ?? c.OpeningPrincipalBalance
                        ?? Math.Max(0m, c.PrincipalBalance - disbTableSum);
                    alreadyDisbursed = Math.Max(0m, fallbackObDisbursed) + disbTableSum;
                    trancheCount += 1;
                }

                if (c.IsRevolvingLimit)
                {
                    // Revolving safety guards: must not be past maturity date and must be Standard asset
                    if (c.MaturityDate.HasValue && c.MaturityDate.Value.Date < effectiveToday)
                    {
                        continue;
                    }
                    if (!string.IsNullOrWhiteSpace(c.InitialNpaClassification) &&
                        !string.Equals(c.InitialNpaClassification, "Standard", StringComparison.OrdinalIgnoreCase))
                    {
                        continue;
                    }
                    if (hasPostCutoff)
                    {
                        needsBackdatedFallback = true;
                    }
                    decimal revPending = Math.Max(0m, Math.Round(c.SanctionedAmount - Math.Max(0m, c.PrincipalBalance), 2, MidpointRounding.AwayFromZero));
                    if (revPending > 0.01m || hasPostCutoff)
                    {
                        preProgressByAccountId[c.LoanAccountID] = (
                            Math.Round(alreadyDisbursed, 2, MidpointRounding.AwayFromZero),
                            revPending,
                            Math.Max(1, trancheCount)
                        );
                    }
                    continue;
                }

                decimal pendingLimit = Math.Max(0m, Math.Round(c.SanctionedAmount - alreadyDisbursed, 2, MidpointRounding.AwayFromZero));
                if (pendingLimit > 0.01m || needsBackdatedFallback)
                {
                    preProgressByAccountId[c.LoanAccountID] = (
                        Math.Round(alreadyDisbursed, 2, MidpointRounding.AwayFromZero),
                        pendingLimit,
                        Math.Max(1, trancheCount)
                    );
                }
            }

            if (preProgressByAccountId.Count == 0)
            {
                return Ok(Array.Empty<object>());
            }

            Dictionary<int, LoanOpeningSnapshotRow>? asOfSnapMap = null;
            if (hasPostCutoff && sessionDate.HasValue)
            {
                var snaps = await LoanOpeningQueryHelper.GetLoanSnapshotsAsync(_context, effectiveBranchId, sessionDate.Value, useAsOfSnapshot: true);
                asOfSnapMap = snaps.ToDictionary(s => s.LoanAccountID);
            }

            var progressByAccountId = new Dictionary<int, (decimal AlreadyDisbursed, decimal PendingLimit, int ExistingTrancheCount)>();
            foreach (var c in candidateRows)
            {
                if (!preProgressByAccountId.TryGetValue(c.LoanAccountID, out var preProg))
                {
                    continue;
                }
                if (asOfSnapMap != null && !asOfSnapMap.ContainsKey(c.LoanAccountID))
                {
                    // Closed / zero balance already on or before sessionDate
                    continue;
                }

                if (c.IsRevolvingLimit)
                {
                    decimal effectivePrin = asOfSnapMap != null && asOfSnapMap.TryGetValue(c.LoanAccountID, out var revSnap)
                        ? Math.Max(0m, revSnap.OpeningPrincipalBalance)
                        : Math.Max(0m, c.PrincipalBalance);
                    decimal revPending = Math.Max(0m, Math.Round(c.SanctionedAmount - effectivePrin, 2, MidpointRounding.AwayFromZero));
                    if (revPending > 0.01m)
                    {
                        progressByAccountId[c.LoanAccountID] = (
                            preProg.AlreadyDisbursed,
                            revPending,
                            preProg.ExistingTrancheCount
                        );
                    }
                    continue;
                }

                if (needsBackdatedFallback && c.IsOpeningBalance && !c.OpeningPurePrincipalBalance.HasValue && !c.OpeningPrincipalBalance.HasValue && asOfSnapMap != null && asOfSnapMap.TryGetValue(c.LoanAccountID, out var snapRow))
                {
                    disbAggMap.TryGetValue(c.LoanAccountID, out var agg);
                    decimal disbTableSum = agg.TotalDisbursed;
                    decimal fallbackObDisbursed = Math.Max(0m, snapRow.OpeningPrincipalBalance - disbTableSum);
                    decimal alreadyDisbursed = Math.Max(0m, fallbackObDisbursed) + disbTableSum;
                    decimal pendingLimit = Math.Max(0m, Math.Round(c.SanctionedAmount - alreadyDisbursed, 2, MidpointRounding.AwayFromZero));
                    if (pendingLimit > 0.01m)
                    {
                        progressByAccountId[c.LoanAccountID] = (
                            Math.Round(alreadyDisbursed, 2, MidpointRounding.AwayFromZero),
                            pendingLimit,
                            Math.Max(1, agg.Count + 1)
                        );
                    }
                }
                else if (preProg.PendingLimit > 0.01m)
                {
                    progressByAccountId[c.LoanAccountID] = preProg;
                }
            }

            if (progressByAccountId.Count == 0)
            {
                return Ok(Array.Empty<object>());
            }

            // Step 2: Fetch rich display details ONLY for the 1..N accounts that actually have pending tranche limit > 0
            var eligibleIds = progressByAccountId.Keys.ToList();
            var details = await _context.LoanAccounts
                .AsNoTracking()
                .Where(l => eligibleIds.Contains(l.LoanAccountID))
                .Select(l => new
                {
                    l.LoanAccountID,
                    l.LoanAccountNo,
                    l.LegacyAccountNumber,
                    l.BranchID,
                    l.IsOpeningBalance,
                    l.OpeningDate,
                    l.FirstInstallmentDate,
                    l.MaturityDate,
                    l.CustomerID,
                    l.MemberID,
                    l.CoCustomerID,
                    l.CoCustomer2ID,
                    l.Guarantor1CustomerID,
                    l.Guarantor2CustomerID,
                    l.SecurityDetails,
                    l.SecurityValue,
                    l.SanctionedAmount,
                    l.PrincipalBalance,
                    l.InterestRate,
                    l.DurationMonths,
                    l.NoOfInstallments,
                    l.InstallmentAmount,
                    l.InstallmentFrequency,
                    l.LoanRateID,
                    l.Status,
                    CustFirst = l.Customer != null ? l.Customer.FirstName : null,
                    CustMiddle = l.Customer != null ? l.Customer.MiddleName : null,
                    CustLast = l.Customer != null ? l.Customer.LastName : null,
                    CustCif = l.Customer != null ? l.Customer.CIFNo : null,
                    G1First = l.Guarantor1Customer != null ? l.Guarantor1Customer.FirstName : null,
                    G1Last = l.Guarantor1Customer != null ? l.Guarantor1Customer.LastName : null,
                    G2First = l.Guarantor2Customer != null ? l.Guarantor2Customer.FirstName : null,
                    G2Last = l.Guarantor2Customer != null ? l.Guarantor2Customer.LastName : null,
                    RateLoanType = l.LoanRate != null ? l.LoanRate.LoanType : null,
                    RateShortName = l.LoanRate != null ? l.LoanRate.ShortName : null,
                    RateMethod = l.LoanRate != null ? l.LoanRate.InterestCalculationMethod : null,
                    RateInstType = l.LoanRate != null ? l.LoanRate.LoanInstallmentType : null,
                    RateIsRevolving = l.LoanRate != null && l.LoanRate.IsRevolvingLimit
                })
                .OrderByDescending(l => l.OpeningDate)
                .ThenByDescending(l => l.LoanAccountID)
                .ToListAsync();

            // Step 2B: Batch-fetch customer share capital balances in 1 SQL query so UI never calls heavy Customer360
            var eligibleCustIds = details
                .Where(d => d.CustomerID.HasValue && d.CustomerID.Value > 0)
                .Select(d => d.CustomerID!.Value)
                .Distinct()
                .ToList();
            var shareBalanceMap = eligibleCustIds.Count > 0
                ? await _context.ShareAccounts
                    .AsNoTracking()
                    .Where(sa => eligibleCustIds.Contains(sa.CustomerID))
                    .GroupBy(sa => sa.CustomerID)
                    .Select(g => new { CustomerID = g.Key, Total = g.Sum(x => x.TotalShareAmount) })
                    .ToDictionaryAsync(x => x.CustomerID, x => x.Total)
                : new Dictionary<int, decimal>();

            var response = details.Select(l =>
            {
                var prog = progressByAccountId[l.LoanAccountID];
                decimal effectiveBal = asOfSnapMap != null && asOfSnapMap.TryGetValue(l.LoanAccountID, out var snapRow)
                    ? snapRow.OpeningPrincipalBalance
                    : l.PrincipalBalance;
                string effectiveStatus = asOfSnapMap != null && asOfSnapMap.ContainsKey(l.LoanAccountID)
                    ? "Active"
                    : l.Status;
                decimal custShareBal = (l.CustomerID.HasValue && shareBalanceMap.TryGetValue(l.CustomerID.Value, out var sb)) ? sb : 0m;
                string custName = string.Join(" ", new[] { l.CustFirst, l.CustMiddle, l.CustLast }
                    .Where(s => !string.IsNullOrWhiteSpace(s))).Trim();
                string g1Name = string.Join(" ", new[] { l.G1First, l.G1Last }
                    .Where(s => !string.IsNullOrWhiteSpace(s))).Trim();
                string g2Name = string.Join(" ", new[] { l.G2First, l.G2Last }
                    .Where(s => !string.IsNullOrWhiteSpace(s))).Trim();

                return (object)new
                {
                    loanAccountID = l.LoanAccountID,
                    loanAccountNo = l.LoanAccountNo ?? "",
                    legacyAccountNumber = l.LegacyAccountNumber ?? "",
                    branchID = l.BranchID,
                    isOpeningBalance = l.IsOpeningBalance,
                    openingDate = l.OpeningDate,
                    firstInstallmentDate = l.FirstInstallmentDate,
                    maturityDate = l.MaturityDate,
                    customerID = l.CustomerID,
                    memberID = l.MemberID,
                    memberShareBalance = custShareBal,
                    coCustomerID = l.CoCustomerID,
                    coCustomer2ID = l.CoCustomer2ID,
                    guarantor1CustomerID = l.Guarantor1CustomerID,
                    guarantor2CustomerID = l.Guarantor2CustomerID,
                    securityDetails = l.SecurityDetails,
                    securityValue = l.SecurityValue,
                    sanctionedAmount = l.SanctionedAmount,
                    principalBalance = effectiveBal,
                    isRevolvingLimit = l.RateIsRevolving,
                    cumulativeDisbursedAmount = prog.AlreadyDisbursed,
                    alreadyDisbursedAmount = l.RateIsRevolving ? Math.Max(0m, effectiveBal) : prog.AlreadyDisbursed,
                    pendingSanctionedAmount = prog.PendingLimit,
                    existingTrancheCount = prog.ExistingTrancheCount,
                    nextTrancheNo = prog.ExistingTrancheCount + 1,
                    interestRate = l.InterestRate,
                    durationMonths = l.DurationMonths,
                    noOfInstallments = l.NoOfInstallments,
                    installmentAmount = l.InstallmentAmount,
                    installmentFrequency = l.InstallmentFrequency,
                    loanRateID = l.LoanRateID,
                    status = effectiveStatus,
                    customerName = custName,
                    cifNo = l.CustCif ?? "",
                    customer = new
                    {
                        customerID = l.CustomerID,
                        firstName = l.CustFirst ?? "",
                        middleName = l.CustMiddle ?? "",
                        lastName = l.CustLast ?? "",
                        cifNo = l.CustCif ?? ""
                    },
                    guarantor1Customer = string.IsNullOrEmpty(g1Name) ? null : new { firstName = l.G1First ?? "", lastName = l.G1Last ?? "" },
                    guarantor2Customer = string.IsNullOrEmpty(g2Name) ? null : new { firstName = l.G2First ?? "", lastName = l.G2Last ?? "" },
                    loanRate = new
                    {
                        loanRateID = l.LoanRateID,
                        loanType = l.RateLoanType ?? "",
                        shortName = l.RateShortName ?? "",
                        interestCalculationMethod = l.RateMethod ?? "",
                        loanInstallmentType = l.RateInstType ?? ""
                    }
                };
            }).ToList();

            return Ok(response);
        }

        private Task<bool> HasPostCutoffLoanActivityAsync(DateTime cutoffEnd)
            => LoanOpeningQueryHelper.HasPostCutoffLoanActivityAsync(_context, cutoffEnd);

        private async Task<List<LoanAccount>> ApplySessionBusinessDateToAccountsAsync(
            List<LoanAccount> accounts,
            int? branchId,
            DateTime sessionDate,
            DateTime sessionCutoffEnd,
            string? requestedStatus = null)
        {
            if (accounts.Count == 0) return accounts;

            foreach (var acc in accounts)
            {
                if (acc.LoanDisbursements != null)
                {
                    acc.LoanDisbursements = acc.LoanDisbursements
                        .Where(d => d.DisbursementDate <= sessionCutoffEnd)
                        .ToList();
                }
            }

            if (await HasPostCutoffLoanActivityAsync(sessionCutoffEnd))
            {
                var snapshots = await LoanOpeningQueryHelper.GetLoanSnapshotsAsync(_context, branchId, sessionDate, useAsOfSnapshot: true);
                var snapMap = snapshots.ToDictionary(s => s.LoanAccountID);

                foreach (var acc in accounts)
                {
                    if (snapMap.TryGetValue(acc.LoanAccountID, out var snap))
                    {
                        acc.Status = "Active";
                        acc.PrincipalBalance = snap.OpeningPrincipalBalance;
                        acc.PurePrincipalBalance = snap.OpeningPurePrincipalBalance;
                        acc.CapitalizedInterestAmount = snap.OpeningCapitalizedInterestAmount;
                        acc.InterestBalance = snap.OpeningInterestBalance;
                        acc.OverdueInterestBalance = snap.OpeningOverdueInterestBalance;
                    }
                    else if (!snapMap.ContainsKey(acc.LoanAccountID) &&
                             acc.PrincipalBalance <= 0.01m && acc.InterestBalance <= 0.01m && acc.OverdueInterestBalance <= 0.01m)
                    {
                        // Already closed on or before sessionDate
                    }
                }
            }

            if (!string.IsNullOrWhiteSpace(requestedStatus) && !requestedStatus.Equals("all", StringComparison.OrdinalIgnoreCase))
            {
                accounts = accounts
                    .Where(l => string.Equals(l.Status, requestedStatus, StringComparison.OrdinalIgnoreCase))
                    .ToList();
            }

            return accounts;
        }

        // GET: api/LoanAccounts
        [HttpGet]
        public async Task<ActionResult<IEnumerable<LoanAccount>>> GetLoanAccounts(
            [FromQuery] int? branchId = null,
            [FromQuery] int? customerId = null,
            [FromQuery] int? memberId = null,
            [FromQuery] string? status = null,
            [FromQuery] bool lightweight = false,
            [FromQuery] bool? isOpeningBalance = null,
            [FromQuery] bool ignoreSessionCutoff = false)
        {
            var sessionDate = ignoreSessionCutoff ? null : User.GetSessionBusinessDate(Request);
            var sessionCutoffEnd = ignoreSessionCutoff ? (DateTime?)Helpers.UserContextExtensions.ResolveRealTodayCutoffEnd() : User.ResolveSessionCutoffEnd(Request);

            string? branchClaim = User.FindFirst("BranchID")?.Value ?? User.FindFirst("branchId")?.Value;
            int.TryParse(branchClaim, out int userBranchId);
            bool isHO = User.IsHeadOfficeAdmin();

            int? effectiveBranchId = User.ResolveOptionalBranchId(branchId);
            if (!isHO && !customerId.HasValue && !memberId.HasValue)
            {
                // Non-HO branch users are strictly locked to their operating branch
                effectiveBranchId = userBranchId > 0 ? userBranchId : User.GetOperatingBranchId();
            }

            IQueryable<LoanAccount> baseQuery = _context.LoanAccounts.AsNoTracking();

            if (effectiveBranchId.HasValue && effectiveBranchId.Value > 0)
            {
                baseQuery = baseQuery.Where(l => l.BranchID == effectiveBranchId.Value);
            }
            if (isOpeningBalance.HasValue)
            {
                bool obFlag = isOpeningBalance.Value;
                baseQuery = baseQuery.Where(l => l.IsOpeningBalance == obFlag);
            }
            if (sessionCutoffEnd.HasValue)
            {
                var cutoffEnd = sessionCutoffEnd.Value;
                baseQuery = baseQuery.Where(l => (l.LoanDisbursementDate ?? l.OpeningDate) <= cutoffEnd);
            }
            if (!sessionDate.HasValue && !string.IsNullOrWhiteSpace(status) && !status.Equals("all", StringComparison.OrdinalIgnoreCase))
            {
                baseQuery = baseQuery.Where(l => l.Status == status);
            }
            if (customerId.HasValue && customerId.Value > 0)
            {
                baseQuery = baseQuery.Where(l => l.CustomerID == customerId.Value);
            }
            else if (memberId.HasValue && memberId.Value > 0)
            {
                baseQuery = baseQuery.Where(l => l.MemberID == memberId.Value);
            }

            List<LoanAccount> accounts;
            if (lightweight)
            {
                // Ultra-fast single SQL query projection (skips LoanDisbursements, Member, CoCustomer & Guarantor split queries!)
                accounts = await baseQuery
                    .OrderByDescending(l => l.OpeningDate)
                    .Select(l => new LoanAccount
                    {
                        LoanAccountID = l.LoanAccountID,
                        BranchID = l.BranchID,
                        CustomerID = l.CustomerID,
                        MemberID = l.MemberID,
                        LoanRateID = l.LoanRateID,
                        LoanApplicationID = l.LoanApplicationID,
                        LoanAccountNo = l.LoanAccountNo,
                        LegacyAccountNumber = l.LegacyAccountNumber,
                        OpeningDate = l.OpeningDate,
                        LoanDisbursementDate = l.LoanDisbursementDate,
                        MaturityDate = l.MaturityDate,
                        FirstInstallmentDate = l.FirstInstallmentDate,
                        LastInstallmentPaidDate = l.LastInstallmentPaidDate,
                        SanctionedAmount = l.SanctionedAmount,
                        PrincipalBalance = l.PrincipalBalance,
                        PurePrincipalBalance = l.PurePrincipalBalance,
                        CapitalizedInterestAmount = l.CapitalizedInterestAmount,
                        InterestBalance = l.InterestBalance,
                        OverdueInterestBalance = l.OverdueInterestBalance,
                        InterestProvisionBalance = l.InterestProvisionBalance,
                        OpeningPrincipalBalance = l.OpeningPrincipalBalance,
                        OpeningPurePrincipalBalance = l.OpeningPurePrincipalBalance,
                        OpeningCapitalizedInterestAmount = l.OpeningCapitalizedInterestAmount,
                        OpeningInterestBalance = l.OpeningInterestBalance,
                        OpeningOverdueInterestBalance = l.OpeningOverdueInterestBalance,
                        OpeningInterestProvisionBalance = l.OpeningInterestProvisionBalance,
                        InterestRate = l.InterestRate,
                        DurationMonths = l.DurationMonths,
                        NoOfInstallments = l.NoOfInstallments,
                        InstallmentAmount = l.InstallmentAmount,
                        InstallmentFrequency = l.InstallmentFrequency,
                        InitialNpaClassification = l.InitialNpaClassification,
                        ChargeInterestOnCapitalizedAmount = l.ChargeInterestOnCapitalizedAmount,
                        Status = l.Status,
                        IsOpeningBalance = l.IsOpeningBalance,
                        SecurityDetails = l.SecurityDetails,
                        SecurityValue = l.SecurityValue,
                        Guarantor1CustomerID = l.Guarantor1CustomerID,
                        Guarantor2CustomerID = l.Guarantor2CustomerID,
                        Customer = l.Customer == null ? null : new Customer
                        {
                            CustomerID = l.Customer.CustomerID,
                            BranchID = l.Customer.BranchID,
                            CIFNo = l.Customer.CIFNo,
                            LegacyCustomerNo = l.Customer.LegacyCustomerNo,
                            FirstName = l.Customer.FirstName,
                            MiddleName = l.Customer.MiddleName,
                            LastName = l.Customer.LastName,
                            MobileNo = l.Customer.MobileNo,
                            Village = l.Customer.Village,
                            Address = l.Customer.Address,
                            Status = l.Customer.Status
                        },
                        LoanRate = l.LoanRate == null ? null : new LoanRate
                        {
                            LoanRateID = l.LoanRate.LoanRateID,
                            LoanCode = l.LoanRate.LoanCode,
                            LoanType = l.LoanRate.LoanType,
                            ShortName = l.LoanRate.ShortName,
                            InterestRate = l.LoanRate.InterestRate,
                            InterestCalculationMethod = l.LoanRate.InterestCalculationMethod,
                            LoanInstallmentType = l.LoanRate.LoanInstallmentType,
                            LoanLedgerID = l.LoanRate.LoanLedgerID,
                            CollateralCategory = l.LoanRate.CollateralCategory
                        },
                        Branch = l.Branch == null ? null : new Branch
                        {
                            BranchID = l.Branch.BranchID,
                            BranchCode = l.Branch.BranchCode,
                            BranchName = l.Branch.BranchName
                        }
                    })
                    .ToListAsync();

                // Populate scalar DisbursedAmount cleanly in 1000-ID chunks (no heavy split query!)
                if (accounts.Count > 0)
                {
                    var accIds = accounts.Select(a => a.LoanAccountID).Distinct().ToList();
                    var obDisbMap = new Dictionary<int, decimal>();
                    var totalDisbMap = new Dictionary<int, decimal>();

                    for (int i = 0; i < accIds.Count; i += 1000)
                    {
                        var chunk = accIds.Skip(i).Take(1000).ToList();
                        var dq = _context.LoanDisbursements
                            .AsNoTracking()
                            .Where(d => chunk.Contains(d.LoanAccountID) &&
                                        (d.Voucher == null || (d.Voucher.Status != "Rejected" && d.Voucher.Status != "Cancelled")));
                        if (sessionCutoffEnd.HasValue)
                        {
                            var cutoff = sessionCutoffEnd.Value;
                            dq = dq.Where(d => d.DisbursementDate <= cutoff);
                        }
                        var rows = await dq
                            .Select(d => new
                            {
                                d.LoanAccountID,
                                d.DisbursementAmount,
                                IsOb = d.PaymentMode == "Opening Balance" || (d.Remarks != null && d.Remarks.Contains("Opening Balance"))
                            })
                            .ToListAsync();

                        foreach (var r in rows)
                        {
                            if (r.DisbursementAmount <= 0m) continue;
                            if (r.IsOb && !obDisbMap.ContainsKey(r.LoanAccountID))
                            {
                                obDisbMap[r.LoanAccountID] = r.DisbursementAmount;
                            }
                            totalDisbMap[r.LoanAccountID] = (totalDisbMap.TryGetValue(r.LoanAccountID, out var prev) ? prev : 0m) + r.DisbursementAmount;
                        }
                    }

                    foreach (var acc in accounts)
                    {
                        if (acc.IsOpeningBalance && obDisbMap.TryGetValue(acc.LoanAccountID, out var obAmt) && obAmt > 0m)
                        {
                            acc.DisbursedAmount = obAmt;
                        }
                        else if (totalDisbMap.TryGetValue(acc.LoanAccountID, out var sumAmt) && sumAmt > 0m)
                        {
                            acc.DisbursedAmount = sumAmt;
                        }
                        else
                        {
                            acc.DisbursedAmount = acc.SanctionedAmount;
                        }
                    }
                }
            }
            else
            {
                accounts = await baseQuery
                    .AsSplitQuery()
                    .Include(l => l.Customer)
                    .Include(l => l.Member)
                    .Include(l => l.LoanRate)
                    .Include(l => l.Branch)
                    .Include(l => l.LoanDisbursements)
                    .Include(l => l.CoCustomer)
                    .Include(l => l.CoCustomer2)
                    .Include(l => l.Guarantor1Customer)
                    .Include(l => l.Guarantor2Customer)
                    .OrderByDescending(l => l.OpeningDate)
                    .ToListAsync();
            }

            if (sessionDate.HasValue && sessionCutoffEnd.HasValue)
            {
                accounts = await ApplySessionBusinessDateToAccountsAsync(
                    accounts,
                    effectiveBranchId,
                    sessionDate.Value,
                    sessionCutoffEnd.Value,
                    status);
            }

            return accounts;
        }

        // GET: api/LoanAccounts/Customer/5
        [HttpGet("Customer/{customerId}")]
        public async Task<ActionResult<IEnumerable<LoanAccount>>> GetLoanAccountsByCustomer(int customerId)
        {
            var sessionDate = User.GetSessionBusinessDate(Request);
            var sessionCutoffEnd = User.ResolveSessionCutoffEnd(Request);

            var query = _context.LoanAccounts
                .AsNoTracking()
                .AsSplitQuery()
                .Include(l => l.Customer)
                .Include(l => l.Member)
                .Include(l => l.LoanRate)
                .Include(l => l.Branch)
                .Where(l => l.CustomerID == customerId);

            if (sessionCutoffEnd.HasValue)
            {
                var cutoffEnd = sessionCutoffEnd.Value;
                query = query.Where(l => (l.LoanDisbursementDate ?? l.OpeningDate) <= cutoffEnd);
            }
            else
            {
                query = query.Where(l => l.Status == "Active");
            }

            var list = await query
                .OrderByDescending(l => l.OpeningDate)
                .ToListAsync();

            if (sessionDate.HasValue && sessionCutoffEnd.HasValue)
            {
                list = await ApplySessionBusinessDateToAccountsAsync(
                    list,
                    null,
                    sessionDate.Value,
                    sessionCutoffEnd.Value,
                    "Active");
            }

            return list;
        }

        // GET: api/LoanAccounts/Member/5
        [HttpGet("Member/{memberId}")]
        public async Task<ActionResult<IEnumerable<LoanAccount>>> GetLoanAccountsByMember(int memberId)
        {
            var sessionDate = User.GetSessionBusinessDate(Request);
            var sessionCutoffEnd = User.ResolveSessionCutoffEnd(Request);

            var query = _context.LoanAccounts
                .AsNoTracking()
                .AsSplitQuery()
                .Include(l => l.Customer)
                .Include(l => l.Member)
                .Include(l => l.LoanRate)
                .Include(l => l.Branch)
                .Where(l => l.MemberID == memberId);

            if (sessionCutoffEnd.HasValue)
            {
                var cutoffEnd = sessionCutoffEnd.Value;
                query = query.Where(l => (l.LoanDisbursementDate ?? l.OpeningDate) <= cutoffEnd);
            }
            else
            {
                query = query.Where(l => l.Status == "Active");
            }

            var list = await query
                .OrderByDescending(l => l.OpeningDate)
                .ToListAsync();

            if (sessionDate.HasValue && sessionCutoffEnd.HasValue)
            {
                list = await ApplySessionBusinessDateToAccountsAsync(
                    list,
                    null,
                    sessionDate.Value,
                    sessionCutoffEnd.Value,
                    "Active");
            }

            return list;
        }

        // GET: api/LoanAccounts/5
        [HttpGet("{id:int}")]
        public async Task<ActionResult<LoanAccount>> GetLoanAccount(int id)
        {
            var sessionDate = User.GetSessionBusinessDate(Request);
            var sessionCutoffEnd = User.ResolveSessionCutoffEnd(Request);

            var loanAccount = await _context.LoanAccounts
                .AsNoTracking()
                .AsSplitQuery()
                .Include(l => l.Customer)
                .Include(l => l.Member)
                .Include(l => l.CoCustomer)
                .Include(l => l.CoCustomer2)
                .Include(l => l.LoanRate)
                .Include(l => l.Guarantor1Customer)
                .Include(l => l.Guarantor2Customer)
                .Include(l => l.Branch)
                .FirstOrDefaultAsync(l => l.LoanAccountID == id);

            if (loanAccount == null ||
                (sessionCutoffEnd.HasValue && (loanAccount.LoanDisbursementDate ?? loanAccount.OpeningDate) > sessionCutoffEnd.Value))
            {
                return NotFound();
            }

            if (sessionDate.HasValue && sessionCutoffEnd.HasValue)
            {
                var adjusted = await ApplySessionBusinessDateToAccountsAsync(
                    new List<LoanAccount> { loanAccount },
                    loanAccount.BranchID,
                    sessionDate.Value,
                    sessionCutoffEnd.Value);
                return adjusted.First();
            }

            return loanAccount;
        }

        // GET: api/LoanAccounts/5/AccountDetailsAndSchedule
        [HttpGet("{id:int}/AccountDetailsAndSchedule")]
        public async Task<ActionResult<AccountDetailsAndScheduleDto>> GetAccountDetailsAndSchedule(int id, [FromQuery] DateTime? asOfDate = null)
        {
            var account = await _context.LoanAccounts
                .AsNoTracking()
                .Include(a => a.LoanRate)
                .FirstOrDefaultAsync(a => a.LoanAccountID == id);

            if (account == null)
            {
                return NotFound();
            }

            DateTime effectiveAsOfDate = User.ResolveReportDateOrDefault(asOfDate, Request, asOfDate).Date;
            DateTime effectiveCutoffEnd = DateTime.SpecifyKind(effectiveAsOfDate.AddDays(1).AddTicks(-1), DateTimeKind.Unspecified);
            DateTime? sessionCutoffEnd = User.ResolveReportCutoffEnd(asOfDate, Request);

            var scheduleRecords = await _context.LoanInstallmentSchedules
                .AsNoTracking()
                .Where(s => s.LoanAccountID == id)
                .OrderBy(s => s.InstallmentNo)
                .ToListAsync();

            if (!scheduleRecords.Any())
            {
                scheduleRecords = Services.LoanScheduleGenerator.GenerateSchedules(account, account.LoanRate);
            }

            // Calculate 31/3 Balance relative to effectiveAsOfDate (capped at sessionDate)
            var today = effectiveAsOfDate;
            var march31Year = today.Month >= 4 ? today.Year : today.Year - 1;
            var march31Date = new DateTime(march31Year, 3, 31);

            var allDisbursementsQ = _context.LoanDisbursements
                .AsNoTracking()
                .Include(d => d.Voucher)
                .Where(d => d.LoanAccountID == id);
            if (sessionCutoffEnd.HasValue)
            {
                allDisbursementsQ = allDisbursementsQ.Where(d => d.DisbursementDate <= effectiveCutoffEnd);
            }
            var allDisbursements = await allDisbursementsQ
                .OrderBy(d => d.DisbursementDate)
                .ThenBy(d => d.LoanDisbursementID)
                .ToListAsync();

            var totalDisbursed = allDisbursements.Sum(d => d.DisbursementAmount);
            var pendingLimit = Math.Max(0, account.SanctionedAmount - totalDisbursed);

            // Retrieve collections for this loan account up to cutoff
            var collectionsQ = _context.LoanCollections
                .AsNoTracking()
                .Include(c => c.Voucher)
                .Where(c => c.LoanAccountID == id);
            if (sessionCutoffEnd.HasValue)
            {
                collectionsQ = collectionsQ.Where(c => c.CollectionDate <= effectiveCutoffEnd);
            }
            var collections = await collectionsQ
                .OrderBy(c => c.CollectionDate)
                .ThenBy(c => c.LoanCollectionID)
                .ToListAsync();

            var loanBearingCollections = collections
                .Where(c => c.TotalAmountReceived > 0m &&
                            (c.Voucher == null || (c.Voucher.Status != "Rejected" && c.Voucher.Status != "Cancelled")))
                .ToList();

            DateTime? effectiveLastInstallmentPaidDate = account.LastInstallmentPaidDate;
            if (sessionCutoffEnd.HasValue)
            {
                effectiveLastInstallmentPaidDate = loanBearingCollections.Any()
                    ? loanBearingCollections.Last().CollectionDate
                    : (account.IsOpeningBalance && account.LastInstallmentPaidDate.HasValue && account.LastInstallmentPaidDate.Value.Date <= account.OpeningDate.Date
                        ? account.LastInstallmentPaidDate
                        : null);
            }
            else if (!loanBearingCollections.Any() && account.LastInstallmentPaidDate.HasValue &&
                !(account.IsOpeningBalance && account.LastInstallmentPaidDate.Value.Date <= account.OpeningDate.Date))
            {
                // Pure read-only calculation on GET (never acquire DB write locks during read!)
                effectiveLastInstallmentPaidDate = null;
            }
            else if (loanBearingCollections.Any() && account.LastInstallmentPaidDate != loanBearingCollections.Last().CollectionDate)
            {
                effectiveLastInstallmentPaidDate = loanBearingCollections.Last().CollectionDate;
            }

            // Determine As-Of principal/interest balances when post-cutoff transactions exist
            decimal effPrincipalBalance = account.PrincipalBalance;
            decimal effPurePrincipalBalance = account.PurePrincipalBalance;
            decimal effCapInterest = account.CapitalizedInterestAmount;
            decimal effInterestBalance = account.InterestBalance;
            decimal effOverdueInterestBalance = account.OverdueInterestBalance;
            decimal effCapRecoveryCharges = account.CapitalizedRecoveryCharges;
            DateTime? effLastInterestPostingDate = account.LastInterestPostingDate;
            DateTime? effLastPenalPostingDate = account.LastPenalPostingDate;

            if (sessionCutoffEnd.HasValue && await HasPostCutoffLoanActivityAsync(effectiveCutoffEnd))
            {
                var snaps = await LoanOpeningQueryHelper.GetLoanSnapshotsAsync(_context, account.BranchID, effectiveAsOfDate, useAsOfSnapshot: true);
                var snap = snaps.FirstOrDefault(s => s.LoanAccountID == id);
                if (snap != null)
                {
                    effPrincipalBalance = snap.OpeningPrincipalBalance;
                    effPurePrincipalBalance = snap.OpeningPurePrincipalBalance;
                    effCapInterest = snap.OpeningCapitalizedInterestAmount;
                    effInterestBalance = snap.OpeningInterestBalance;
                    effOverdueInterestBalance = snap.OpeningOverdueInterestBalance;
                }
                else
                {
                    // Closed / zero balance already on or before effectiveAsOfDate
                    effPrincipalBalance = 0m;
                    effPurePrincipalBalance = 0m;
                    effCapInterest = 0m;
                    effInterestBalance = 0m;
                    effOverdueInterestBalance = 0m;
                }

                if ((effLastInterestPostingDate.HasValue && effLastInterestPostingDate.Value.Date > effectiveAsOfDate) ||
                    (effLastPenalPostingDate.HasValue && effLastPenalPostingDate.Value.Date > effectiveAsOfDate))
                {
                    var (lastIntDt, lastPenalDt) = await LoanOpeningQueryHelper.GetLatestPostedInterestDatesAsync(_context, id, effectiveCutoffEnd);
                    if (effLastInterestPostingDate.HasValue && effLastInterestPostingDate.Value.Date > effectiveAsOfDate)
                    {
                        effLastInterestPostingDate = lastIntDt;
                    }
                    if (effLastPenalPostingDate.HasValue && effLastPenalPostingDate.Value.Date > effectiveAsOfDate)
                    {
                        effLastPenalPostingDate = lastPenalDt;
                    }
                }
            }

            var disbursementsAfterMarch31 = allDisbursements
                .Where(d => d.DisbursementDate > march31Date)
                .Sum(d => d.DisbursementAmount);

            var principalCollectedAfterMarch31 = collections
                .Where(c => c.CollectionDate > march31Date)
                .Sum(c => c.PrincipalCollected);

            var march31Balance = effPrincipalBalance - disbursementsAfterMarch31 + principalCollectedAfterMarch31;

            decimal totalPrincipalCollected = collections.Sum(c => Math.Max(0m, c.PrincipalCollected - c.ChargesPrincipalCollected));
            decimal totalInterestCollected = collections.Sum(c => c.InterestCollected);

            var allRecoveryExpensesQ = _context.Sec101LegalExpenses
                .AsNoTracking()
                .Include(e => e.Voucher)
                .Where(e => e.LoanAccountId == id && e.IsDebitedToLoan);
            if (sessionCutoffEnd.HasValue)
            {
                allRecoveryExpensesQ = allRecoveryExpensesQ.Where(e => e.ExpenseDate <= effectiveCutoffEnd);
            }
            var allRecoveryExpenses = await allRecoveryExpensesQ
                .OrderByDescending(e => e.ExpenseDate)
                .ThenByDescending(e => e.ExpenseId)
                .ToListAsync();

            var overdueRecQ = _context.OverdueRecoveryLedgers
                .AsNoTracking()
                .Where(o => o.LoanAccountID == id);
            if (sessionCutoffEnd.HasValue)
            {
                overdueRecQ = overdueRecQ.Where(o => o.TransactionDate <= effectiveCutoffEnd);
            }
            decimal unpaidRecoveryExpenses = await overdueRecQ
                .SumAsync(o => (decimal?)(o.DebitAmount - o.CreditAmount)) ?? 0m;
            if (unpaidRecoveryExpenses < 0m) unpaidRecoveryExpenses = 0m;

            decimal pendingPrincipalCharges = allRecoveryExpenses
                .Where(e => e.CapitalizeToLoanPrincipal && !e.IsPrincipalApplied && e.Voucher != null && e.Voucher.Status == "Pending")
                .Sum(e => e.Amount);
            decimal pendingRecoveryExpenses = allRecoveryExpenses
                .Where(e => !e.CapitalizeToLoanPrincipal && e.Voucher != null && e.Voucher.Status == "Pending")
                .Sum(e => e.Amount);

            decimal totalDisbursedOrSanctioned = totalDisbursed > 0 ? totalDisbursed : account.SanctionedAmount;
            decimal netPrincipalExcludingRecoveryCharges = Math.Max(0m, effPrincipalBalance - effCapRecoveryCharges);
            decimal principalPaidFromBalance = Math.Max(0, totalDisbursedOrSanctioned - netPrincipalExcludingRecoveryCharges);
            decimal availablePrincipal = Math.Max(totalPrincipalCollected, principalPaidFromBalance);
            if (effPrincipalBalance <= 0)
            {
                // Account fully closed / Nil
                availablePrincipal = decimal.MaxValue;
            }

            decimal availableInterest = totalInterestCollected;

            var scheduleDtos = new List<LoanInstallmentScheduleDto>();
            decimal runningPrincipalCovered = 0;

            foreach (var s in scheduleRecords)
            {
                decimal instPrincipal = s.PrincipalAmount;
                decimal instInterest = s.InterestAmount;

                decimal paidP = 0;
                decimal paidI = 0;
                decimal remainingP = instPrincipal;
                string status = "Pending";
                DateTime? paidDate = s.PaidDate;
                string? receiptNo = null;
                int overdueDays = 0;

                if (availablePrincipal >= instPrincipal)
                {
                    paidP = instPrincipal;
                    remainingP = 0;
                    availablePrincipal -= instPrincipal;
                    paidI = Math.Min(availableInterest, instInterest);
                    availableInterest = Math.Max(0, availableInterest - paidI);
                    status = "Paid"; // Nil / पूर्ण भरला

                    runningPrincipalCovered += instPrincipal;
                    decimal colAcc = 0;
                    foreach (var col in collections)
                    {
                        colAcc += col.PrincipalCollected;
                        if (colAcc >= runningPrincipalCovered)
                        {
                            paidDate = col.CollectionDate;
                            receiptNo = col.ReceiptNo;
                            break;
                        }
                    }
                    if (!paidDate.HasValue && collections.Any())
                    {
                        paidDate = collections.Last().CollectionDate;
                        receiptNo = collections.Last().ReceiptNo;
                    }
                }
                else if (availablePrincipal > 0)
                {
                    paidP = availablePrincipal;
                    remainingP = instPrincipal - availablePrincipal;
                    availablePrincipal = 0;
                    paidI = Math.Min(availableInterest, instInterest);
                    availableInterest = Math.Max(0, availableInterest - paidI);
                    status = "Partially Paid"; // अंशतः भरला

                    if (collections.Any())
                    {
                        paidDate = collections.Last().CollectionDate;
                        receiptNo = collections.Last().ReceiptNo;
                    }
                }
                else
                {
                    paidP = 0;
                    remainingP = instPrincipal;
                    paidI = 0;
                    if (s.DueDate.Date < today.Date)
                    {
                        status = "Overdue"; // थकीत
                        overdueDays = (today.Date - s.DueDate.Date).Days;
                    }
                    else
                    {
                        status = "Pending"; // आगामी देय
                    }
                }

                scheduleDtos.Add(new LoanInstallmentScheduleDto
                {
                    InstallmentNo = s.InstallmentNo,
                    DueDate = s.DueDate,
                    PrincipalAmount = s.PrincipalAmount,
                    InterestAmount = s.InterestAmount,
                    TotalAmount = s.TotalAmount,
                    Status = status,
                    PaidDate = paidDate,
                    OpeningBalance = s.OpeningBalance,
                    ClosingBalance = s.ClosingBalance,
                    Days = s.Days,
                    InterestRate = s.InterestRate,
                    PaidPrincipal = paidP,
                    PaidInterest = paidI,
                    RemainingPrincipal = remainingP,
                    OverdueDays = overdueDays,
                    ReceiptNo = receiptNo
                });
            }

            decimal baseDisbursedOrSanctioned = totalDisbursed > 0 ? totalDisbursed : account.SanctionedAmount;
            decimal resolvedRecoveryCharges = Math.Max(0m, effCapRecoveryCharges);
            decimal resolvedCapInterest = effCapInterest;
            decimal resolvedPurePrincipal = effPurePrincipalBalance;
            decimal maxNonRecoveryPrincipal = Math.Max(0m, effPrincipalBalance - resolvedRecoveryCharges);
            if (resolvedCapInterest <= 0 && baseDisbursedOrSanctioned > 0 && maxNonRecoveryPrincipal > baseDisbursedOrSanctioned)
            {
                resolvedPurePrincipal = resolvedPurePrincipal > 0 && resolvedPurePrincipal < maxNonRecoveryPrincipal
                    ? resolvedPurePrincipal
                    : baseDisbursedOrSanctioned;
                resolvedCapInterest = Math.Max(0m, maxNonRecoveryPrincipal - resolvedPurePrincipal);
            }
            else if (resolvedPurePrincipal <= 0 && effPrincipalBalance > 0)
            {
                resolvedPurePrincipal = Math.Max(0m, effPrincipalBalance - resolvedCapInterest - resolvedRecoveryCharges);
            }

            var accountForPenal = new LoanAccount
            {
                LoanAccountID = account.LoanAccountID,
                BranchID = account.BranchID,
                LoanRateID = account.LoanRateID,
                PrincipalBalance = effPrincipalBalance,
                PurePrincipalBalance = resolvedPurePrincipal,
                CapitalizedInterestAmount = resolvedCapInterest,
                CapitalizedRecoveryCharges = resolvedRecoveryCharges,
                InterestBalance = effInterestBalance,
                OverdueInterestBalance = effOverdueInterestBalance,
                OpeningDate = account.OpeningDate,
                LoanDisbursementDate = account.LoanDisbursementDate,
                SanctionedAmount = account.SanctionedAmount,
                InterestRate = account.InterestRate,
                MaturityDate = account.MaturityDate,
                FirstInstallmentDate = account.FirstInstallmentDate,
                LastInstallmentPaidDate = effectiveLastInstallmentPaidDate,
                LastInterestPostingDate = effLastInterestPostingDate,
                LastPenalPostingDate = effLastPenalPostingDate,
                InstallmentFrequency = account.InstallmentFrequency,
                IsOpeningBalance = account.IsOpeningBalance,
                LoanRate = account.LoanRate,
                Status = effPrincipalBalance > 0.01m || effInterestBalance > 0.01m || effOverdueInterestBalance > 0.01m ? "Active" : account.Status
            };

            var effectiveSchedules = scheduleDtos.Select(dto => new LoanInstallmentSchedule
            {
                LoanAccountID = account.LoanAccountID,
                InstallmentNo = dto.InstallmentNo,
                DueDate = dto.DueDate,
                PrincipalAmount = string.Equals(dto.Status, "Paid", StringComparison.OrdinalIgnoreCase) ? 0m : dto.RemainingPrincipal,
                InterestAmount = string.Equals(dto.Status, "Paid", StringComparison.OrdinalIgnoreCase) ? 0m : Math.Max(0m, dto.InterestAmount - dto.PaidInterest),
                TotalAmount = dto.TotalAmount,
                Status = dto.Status
            }).ToList();

            var penalSnapshot = Helpers.LoanPenalInterestHelper.ComputePenalSnapshot(
                accountForPenal,
                account.LoanRate,
                effectiveSchedules,
                effectiveAsOfDate);

            bool isGoldScheme = Helpers.GoldLoanChargeHelper.IsGoldLoanScheme(account.LoanRate);
            var autoSchemeCharges = isGoldScheme
                ? await Helpers.GoldLoanChargeHelper.ComputeAutoSchemeChargesAsync(
                    _context,
                    accountForPenal,
                    account.LoanRate,
                    penalSnapshot,
                    allDisbursements,
                    collections,
                    effectiveAsOfDate)
                : new List<GoldLoanAutoChargeDto>();

            var dto = new AccountDetailsAndScheduleDto
            {
                SanctionedAmount = account.SanctionedAmount,
                DisbursementDate = account.LoanDisbursementDate ?? account.OpeningDate,
                March31Balance = march31Balance,
                IsOpeningBalance = account.IsOpeningBalance,
                CurrentPrincipalBalance = effPrincipalBalance,
                PurePrincipalBalance = resolvedPurePrincipal,
                CapitalizedInterestAmount = resolvedCapInterest,
                CapitalizedRecoveryCharges = resolvedRecoveryCharges,
                PendingPrincipalCharges = pendingPrincipalCharges,
                UnpaidRecoveryExpenses = unpaidRecoveryExpenses,
                PendingRecoveryExpenses = pendingRecoveryExpenses,
                CurrentInterestBalance = effInterestBalance,
                CurrentOverdueInterestBalance = effOverdueInterestBalance,
                TotalDisbursedAmount = totalDisbursed > 0 ? totalDisbursed : effPrincipalBalance,
                DisbursementCount = allDisbursements.Count,
                PendingSanctionedAmount = pendingLimit,
                LastInstallmentPaidDate = effectiveLastInstallmentPaidDate,
                LastInterestPostingDate = effLastInterestPostingDate,
                LastPenalPostingDate = effLastPenalPostingDate,
                AccruedPenalInterest = penalSnapshot.EstimatedAccruedPenalInterest,
                EffectivePenalInterestDue = Math.Round(Math.Max(0m, effOverdueInterestBalance) + penalSnapshot.EstimatedAccruedPenalInterest, 2, MidpointRounding.AwayFromZero),
                PenalInterestRate = penalSnapshot.PenalRate,
                PenalOverdueDays = penalSnapshot.EffectivePenalDays,
                PenalGraceDays = penalSnapshot.GraceDays,
                PenalInterestBasis = penalSnapshot.PenalBasis,
                AllowManualPenalInRecovery = account.LoanRate?.AllowManualPenalInRecovery ?? true,
                IsGoldLoanScheme = isGoldScheme,
                IsPenalInterestApplicable = account.LoanRate?.IsPenalInterestApplicable ?? true,
                AutoSchemeCharges = autoSchemeCharges,
                RecoveryExpenseBreakdown = allRecoveryExpenses
                    .Where(e => e.Voucher == null || (e.Voucher.Status != "Rejected" && e.Voucher.Status != "Cancelled"))
                    .Select(e => new LoanRecoveryExpenseBreakdownDto
                    {
                        ExpenseId = e.ExpenseId,
                        ExpenseType = e.ExpenseType,
                        ExpenseTypeLabel = Helpers.VoucherLoanChargeHelper.GetExpenseTypeMarathiLabel(e.ExpenseType),
                        Amount = e.Amount,
                        ExpenseDate = e.ExpenseDate,
                        CapitalizeToLoanPrincipal = e.CapitalizeToLoanPrincipal,
                        IsPrincipalApplied = e.IsPrincipalApplied,
                        VoucherId = e.VoucherId,
                        VoucherNo = e.Voucher?.VoucherNo ?? "",
                        VoucherStatus = e.Voucher?.Status ?? "Approved",
                        Remarks = e.Remarks
                    }).ToList(),
                Tranches = allDisbursements.Select(d => new LoanTrancheDetailDto
                {
                    DisbursementID = d.LoanDisbursementID,
                    DisbursementDate = d.DisbursementDate,
                    DisbursementAmount = d.DisbursementAmount,
                    PaymentMode = d.PaymentMode,
                    NetAmountPaid = d.NetAmountPaid
                }).ToList(),
                Schedule = scheduleDtos
            };

            return dto;
        }

        // POST: api/LoanAccounts
        [HttpPost]
        public async Task<ActionResult<LoanAccount>> PostLoanAccount(LoanAccount loanAccount)
        {
            // Sanitize 0 values for nullable FKs
            if (loanAccount.CoCustomerID.HasValue && loanAccount.CoCustomerID.Value <= 0) loanAccount.CoCustomerID = null;
            if (loanAccount.CoCustomer2ID.HasValue && loanAccount.CoCustomer2ID.Value <= 0) loanAccount.CoCustomer2ID = null;
            if (loanAccount.Guarantor1CustomerID.HasValue && loanAccount.Guarantor1CustomerID.Value <= 0) loanAccount.Guarantor1CustomerID = null;
            if (loanAccount.Guarantor2CustomerID.HasValue && loanAccount.Guarantor2CustomerID.Value <= 0) loanAccount.Guarantor2CustomerID = null;

            // Resolve Customer & Member
            Customer? customer = null;
            Member? borrower = null;

            if (loanAccount.CustomerID.HasValue && loanAccount.CustomerID.Value > 0)
            {
                customer = await _context.Customers.FindAsync(loanAccount.CustomerID.Value);
                if (customer != null && customer.CustomerID > 0)
                {
                    borrower = await _context.Members.FirstOrDefaultAsync(m => m.CustomerID == customer.CustomerID);
                }
            }
            else if (loanAccount.MemberID.HasValue && loanAccount.MemberID.Value > 0)
            {
                borrower = await _context.Members.Include(m => m.Customer).FirstOrDefaultAsync(m => m.MemberID == loanAccount.MemberID.Value);
                if (borrower != null && borrower.CustomerID > 0)
                {
                    customer = await _context.Customers.FindAsync(borrower.CustomerID);
                }
            }

            loanAccount.CustomerID = customer?.CustomerID ?? (borrower?.CustomerID > 0 ? borrower.CustomerID : null);
            loanAccount.MemberID = borrower?.MemberID;

            // Auto-generate LoanAccountNo if empty
            if (string.IsNullOrWhiteSpace(loanAccount.LoanAccountNo))
            {
                int targetBranchId = loanAccount.BranchID > 0 ? loanAccount.BranchID : 1;
                int schemeCodeNum = 201;
                if (loanAccount.LoanRateID > 0)
                {
                    var lr = await _context.LoanRates.FindAsync(loanAccount.LoanRateID);
                    if (lr != null && !string.IsNullOrWhiteSpace(lr.LoanCode))
                    {
                        var sDigits = new string(lr.LoanCode.Where(char.IsDigit).ToArray());
                        if (!string.IsNullOrEmpty(sDigits) && int.TryParse(sDigits, out int parsed) && parsed > 0)
                        {
                            schemeCodeNum = parsed < 100 ? 200 + parsed : parsed;
                        }
                        else
                        {
                            schemeCodeNum = 200 + lr.LoanRateID;
                        }
                    }
                    else if (lr != null)
                    {
                        schemeCodeNum = 200 + lr.LoanRateID;
                    }
                }

                var existingLoanAccs = await _context.LoanAccounts
                    .Where(a => a.BranchID == targetBranchId && a.LoanAccountNo != null)
                    .Select(l => l.LoanAccountNo!)
                    .ToListAsync();

                int maxSeq = 0;
                foreach (var accNo in existingLoanAccs)
                {
                    var digitsOnly = new string(accNo.Where(char.IsDigit).ToArray());
                    if (digitsOnly.Length == 14)
                    {
                        string seqPart = digitsOnly.Substring(6, 7);
                        if (int.TryParse(seqPart, out int sVal) && sVal > maxSeq)
                        {
                            maxSeq = sVal;
                        }
                    }
                    else
                    {
                        maxSeq = Math.Max(maxSeq, existingLoanAccs.Count);
                    }
                }

                int nextSeq = maxSeq + 1;
                string nextAccNo = Helpers.AccountNumberHelper.Generate14DigitAccountNo(targetBranchId, schemeCodeNum, nextSeq);
                while (existingLoanAccs.Contains(nextAccNo) || await _context.LoanAccounts.AnyAsync(l => l.BranchID == targetBranchId && l.LoanAccountNo == nextAccNo))
                {
                    nextSeq++;
                    nextAccNo = Helpers.AccountNumberHelper.Generate14DigitAccountNo(targetBranchId, schemeCodeNum, nextSeq);
                }

                loanAccount.LoanAccountNo = nextAccNo;
            }
            else
            {
                if (await IsLoanAccountNoDuplicateAsync(loanAccount.BranchID, loanAccount.LoanAccountNo))
                {
                    return BadRequest(new { message = $"कर्ज खाते क्रमांक '{loanAccount.LoanAccountNo}' आधीपासून शाखा क्र. {loanAccount.BranchID} मध्ये अस्तित्वात आहे." });
                }
            }

            if (!string.IsNullOrWhiteSpace(loanAccount.LegacyAccountNumber))
            {
                string cleanLegacy = loanAccount.LegacyAccountNumber.Trim();
                var dup = await _context.LoanAccounts.AsNoTracking().FirstOrDefaultAsync(l => 
                    l.BranchID == loanAccount.BranchID &&
                    l.LoanRateID == loanAccount.LoanRateID && 
                    l.LegacyAccountNumber != null && 
                    l.LegacyAccountNumber.Trim() == cleanLegacy);
                if (dup != null)
                {
                    var scheme = await _context.LoanRates.FindAsync(loanAccount.LoanRateID);
                    string schemeName = scheme != null ? $"{scheme.LoanType} ({scheme.ShortName ?? scheme.LoanCode})" : $"योजना क्र. {loanAccount.LoanRateID}";
                    return BadRequest(new { message = $"जुना कर्ज खाते क्र. '{cleanLegacy}' हा '{schemeName}' या कर्ज योजनेमध्ये आधीच खाते क्र. {dup.LoanAccountNo} साठी नोंदवलेला आहे! एकाच कर्ज योजनेमध्ये जुना खाते क्र. डबल घेता येत नाही." });
                }
            }

            try
            {
                _context.LoanAccounts.Add(loanAccount);
                await _context.SaveChangesAsync();
            }
            catch (DbUpdateException ex) when (ex.InnerException is Microsoft.Data.SqlClient.SqlException sqlEx && (sqlEx.Number == 2601 || sqlEx.Number == 2627))
            {
                return Conflict(new { message = $"कर्ज खाते क्रमांक '{loanAccount.LoanAccountNo}' आधीपासून अस्तित्वात आहे. कृपया नवीन खाते क्रमांक वापरा." });
            }

            return CreatedAtAction("GetLoanAccount", new { id = loanAccount.LoanAccountID }, loanAccount);
        }

        // POST: api/LoanAccounts/OpeningBalance
        [HttpPost("OpeningBalance")]
        public async Task<ActionResult<LoanAccount>> PostOpeningBalance(LoanOpeningBalanceDto dto)
        {
            string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
            if (lockError != null) return Conflict(new { message = lockError });

            if (User?.Identity?.IsAuthenticated == true)
            {
                if (!User.IsHeadOfficeAdmin())
                {
                    int callerBranchId = User.GetOperatingBranchId();
                    if (dto.BranchID > 0 && dto.BranchID != callerBranchId)
                    {
                        return StatusCode(403, new { message = "तुम्ही फक्त स्वतःच्याच शाखेची कर्ज आरंभिक शिल्लक भरू शकता." });
                    }
                    dto.BranchID = callerBranchId;
                }
                else
                {
                    dto.BranchID = User.ResolveRequiredBranchId(dto.BranchID > 0 ? dto.BranchID : null);
                }
            }

            // Server-Side Guard Clause: Validate negative values, date cut-offs, and financial sanity
            var validationError = await ValidateOpeningBalanceDtoAsync(dto);
            if (!string.IsNullOrEmpty(validationError))
            {
                var (vUserId, vUsername, vIp) = GetAuditContext();
                _context.AuditLogs.Add(new AuditLog
                {
                    UserID = vUserId,
                    Username = vUsername,
                    Action = "LOAN_OPENING_VALIDATION_FAILED",
                    EntityName = "LoanAccount",
                    Status = "Failed",
                    Timestamp = DateTime.Now,
                    IPAddress = vIp,
                    Details = $"Validation failed in PostOpeningBalance: {validationError}. Sanctioned: ₹{dto.SanctionedAmount:N2}, Principal: ₹{dto.PrincipalBalance:N2}, Date: {dto.OpeningDate:yyyy-MM-dd}"
                });
                await _context.SaveChangesAsync();
                return BadRequest(new { message = validationError });
            }

            if (dto.LoanOpeningBalanceID > 0)
            {
                var existingAccount = await _context.LoanAccounts.FindAsync(dto.LoanOpeningBalanceID);
                if (existingAccount != null)
                {
                    // Defensive guard: Redirect to PutOpeningBalance to prevent duplicate account creation
                    var putResult = await PutOpeningBalance(dto.LoanOpeningBalanceID, dto);
                    if (putResult is NoContentResult || putResult is OkResult || putResult is OkObjectResult)
                    {
                        var reloaded = await _context.LoanAccounts.FindAsync(dto.LoanOpeningBalanceID);
                        return Ok(reloaded ?? existingAccount);
                    }
                    return StatusCode(500, "Failed to update existing opening balance");
                }
            }

            string resolvedAccountNo = dto.LoanAccountNo ?? "";
            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var loanRate = await _context.LoanRates.FindAsync(dto.LoanRateID);
                if (loanRate != null && loanRate.BranchID.HasValue && loanRate.BranchID.Value > 0 && loanRate.BranchID.Value != dto.BranchID)
                {
                    await transaction.RollbackAsync();
                    return BadRequest(new { message = $"निवडलेली कर्ज योजना '{loanRate.ShortName ?? loanRate.LoanType}' फक्त विशिष्ट शाखेसाठी (शाखा क्र. {loanRate.BranchID.Value}) मर्यादित आहे — शाखा क्र. {dto.BranchID} साठी वापरता येत नाही." });
                }

                // Resolve Customer & Member
                Customer? customer = null;
                Member? borrower = null;

                if (dto.CustomerID.HasValue && dto.CustomerID.Value > 0)
                {
                    customer = await _context.Customers.FindAsync(dto.CustomerID.Value);
                    if (customer != null) borrower = await _context.Members.FirstOrDefaultAsync(m => m.CustomerID == customer.CustomerID);
                }
                else if (dto.MemberID.HasValue && dto.MemberID.Value > 0)
                {
                    borrower = await _context.Members.Include(m => m.Customer).FirstOrDefaultAsync(m => m.MemberID == dto.MemberID.Value);
                    if (borrower != null && borrower.CustomerID > 0) customer = await _context.Customers.FindAsync(borrower.CustomerID);
                }

                if (User?.Identity?.IsAuthenticated == true && !User.IsHeadOfficeAdmin())
                {
                    int callerBranchId = User.GetOperatingBranchId();
                    if ((customer != null && customer.BranchID > 0 && customer.BranchID != callerBranchId) ||
                        (borrower != null && borrower.BranchID > 0 && borrower.BranchID != callerBranchId))
                    {
                        await transaction.RollbackAsync();
                        return StatusCode(403, new { message = "निवडलेला खातेदार / सभासद दुसऱ्या शाखेचा आहे. फक्त स्वतःच्या शाखेतील खात्याची कर्ज आरंभिक शिल्लक भरा." });
                    }
                }

                resolvedAccountNo = await ResolveValidLoanAccountNo(dto.BranchID, dto.LoanRateID, dto.LoanAccountNo);

                decimal normPure = Math.Round(dto.PurePrincipalBalance, 2, MidpointRounding.AwayFromZero);
                decimal normCap = Math.Round(dto.CapitalizedInterestAmount, 2, MidpointRounding.AwayFromZero);
                decimal normPrin = Math.Round(dto.PrincipalBalance, 2, MidpointRounding.AwayFromZero);
                decimal resolvedObPrincipal = (normPure > 0 || normCap > 0)
                    ? Math.Round(normPure + normCap, 2, MidpointRounding.AwayFromZero)
                    : normPrin;
                decimal resolvedObPure = (normPure > 0 || normCap > 0) ? normPure : normPrin;

                var loanAccount = new LoanAccount
                {
                    BranchID = dto.BranchID,
                    CustomerID = customer?.CustomerID ?? (borrower?.CustomerID > 0 ? borrower.CustomerID : null),
                    MemberID = borrower?.MemberID,
                    LoanRateID = dto.LoanRateID,
                    LoanAccountNo = resolvedAccountNo,
                    LegacyAccountNumber = dto.LegacyAccountNumber,
                    PrincipalBalance = resolvedObPrincipal,
                    PurePrincipalBalance = resolvedObPure,
                    CapitalizedInterestAmount = dto.CapitalizedInterestAmount,
                    InterestBalance = dto.InterestBalance,
                    OverdueInterestBalance = dto.OverdueInterestBalance,
                    InterestProvisionBalance = dto.InterestProvisionBalance,
                    OpeningPrincipalBalance = resolvedObPrincipal,
                    OpeningPurePrincipalBalance = resolvedObPure,
                    OpeningCapitalizedInterestAmount = dto.CapitalizedInterestAmount,
                    OpeningInterestBalance = dto.InterestBalance,
                    OpeningOverdueInterestBalance = dto.OverdueInterestBalance,
                    OpeningInterestProvisionBalance = dto.InterestProvisionBalance,
                    InitialNpaClassification = string.IsNullOrWhiteSpace(dto.InitialNpaClassification) ? "Standard" : dto.InitialNpaClassification,
                    ChargeInterestOnCapitalizedAmount = dto.ChargeInterestOnCapitalizedAmount,
                    OpeningDate = dto.OpeningDate,
                    LoanDisbursementDate = dto.LoanDisbursementDate ?? dto.OpeningDate,
                    SanctionedAmount = dto.SanctionedAmount,
                    InterestRate = dto.InterestRate,
                    DurationMonths = dto.DurationMonths,
                    InstallmentAmount = dto.InstallmentAmount,
                    FirstInstallmentDate = dto.FirstInstallmentDate,
                    MaturityDate = dto.MaturityDate,
                    InstallmentFrequency = dto.InstallmentFrequency,
                    LastInstallmentPaidDate = dto.LastInstallmentPaidDate,
                    Guarantor1CustomerID = dto.Guarantor1CustomerID > 0 ? dto.Guarantor1CustomerID : null,
                    Guarantor2CustomerID = dto.Guarantor2CustomerID > 0 ? dto.Guarantor2CustomerID : null,
                    CoCustomerID = dto.CoCustomerID > 0 ? dto.CoCustomerID : null,
                    CoCustomer2ID = dto.CoCustomer2ID > 0 ? dto.CoCustomer2ID : null,
                    SecurityDetails = dto.SecurityDetails,
                    SecurityValue = dto.SecurityValue,
                    NoOfInstallments = dto.NoOfInstallments,
                    IsOpeningBalance = true,
                    Status = "Active"
                };

                _context.LoanAccounts.Add(loanAccount);
                await _context.SaveChangesAsync();

                decimal actualDisbursementAmount = (dto.DisbursedAmount.HasValue && dto.DisbursedAmount.Value > 0)
                    ? dto.DisbursedAmount.Value
                    : dto.SanctionedAmount;

                var disbursement = new LoanDisbursement
                {
                    LoanAccountID = loanAccount.LoanAccountID,
                    DisbursementDate = dto.LoanDisbursementDate ?? dto.OpeningDate,
                    SanctionedAmount = dto.SanctionedAmount,
                    DisbursementAmount = actualDisbursementAmount,
                    ProcessingFee = 0,
                    ShareDeduction = 0,
                    InsuranceDeduction = 0,
                    StationeryCharges = 0,
                    OtherDeductions = 0,
                    NetAmountPaid = actualDisbursementAmount,
                    PaymentMode = "Opening Balance",
                    Remarks = "Opening Balance (मागील येणे कर्ज)",
                    LoanInstallmentType = loanRate?.LoanInstallmentType
                };
                _context.LoanDisbursements.Add(disbursement);
                await _context.SaveChangesAsync();

                var effectiveSchedule = dto.Schedule;
                if ((effectiveSchedule == null || !effectiveSchedule.Any()) && loanRate != null && actualDisbursementAmount > 0)
                {
                    effectiveSchedule = Services.LoanScheduleGenerator.GeneratePreviewSchedule(new LoanSchedulePreviewRequest
                    {
                        LoanRateID = dto.LoanRateID,
                        LoanAmount = actualDisbursementAmount,
                        InterestRate = dto.InterestRate,
                        NoOfInstallments = dto.NoOfInstallments,
                        DurationMonths = dto.DurationMonths,
                        InstallmentFrequency = dto.InstallmentFrequency ?? "मासिक",
                        LoanDisbursementDate = dto.LoanDisbursementDate ?? dto.OpeningDate,
                        FirstInstallmentDate = dto.FirstInstallmentDate,
                        CustomInstallmentAmount = dto.InstallmentAmount > 0 ? dto.InstallmentAmount : null
                    }, loanRate);
                }

                if (effectiveSchedule != null && effectiveSchedule.Any())
                {
                    decimal pureBal = dto.PurePrincipalBalance > 0 
                        ? dto.PurePrincipalBalance 
                        : (dto.CapitalizedInterestAmount > 0 ? (dto.PrincipalBalance - dto.CapitalizedInterestAmount) : dto.PrincipalBalance);
                    decimal totalPrincipalPaid = Math.Max(0, actualDisbursementAmount - pureBal);
                    foreach (var s in effectiveSchedule)
                    {
                        string status = "Pending";
                        DateTime? paidDate = null;
                        
                        if (totalPrincipalPaid >= s.Principal)
                        {
                            status = "Paid";
                            paidDate = loanAccount.OpeningDate;
                            totalPrincipalPaid -= s.Principal;
                        }
                        else if (s.Date < DateTime.Today)
                        {
                            status = "Overdue";
                            totalPrincipalPaid = 0;
                        }
                        
                        var schedule = new LoanInstallmentSchedule
                        {
                            LoanAccountID = loanAccount.LoanAccountID,
                            InstallmentNo = s.No,
                            DueDate = s.Date,
                            PrincipalAmount = s.Principal,
                            InterestAmount = s.Interest,
                            TotalAmount = s.Total,
                            BalanceAmount = s.Balance,
                            Status = status,
                            PaidDate = paidDate,
                            OpeningBalance = s.OpeningBalance,
                            ClosingBalance = s.ClosingBalance,
                            Days = s.Days,
                            InterestRate = s.InterestRate
                        };
                        _context.LoanInstallmentSchedules.Add(schedule);
                    }
                    await _context.SaveChangesAsync();
                }

                // NPA Integration: Add initial CollateralComplianceLog for secured loans
                if (loanAccount.SecurityValue > 0)
                {
                    var collateralLog = new CollateralComplianceLog
                    {
                        LoanAccountID = loanAccount.LoanAccountID,
                        ValuationDate = loanAccount.LoanDisbursementDate ?? loanAccount.OpeningDate,
                        CollateralValue = loanAccount.SecurityValue,
                        CollateralDescription = loanAccount.SecurityDetails,
                        MarginPercent = 0, // Default or fetch from config
                        IsMarginMaintained = true,
                        InspectorName = "System (Opening Balance)",
                        Remarks = "Initial valuation from Opening Balance"
                    };
                    _context.CollateralComplianceLogs.Add(collateralLog);
                    await _context.SaveChangesAsync();
                }

                // Save Gold Loan Collateral Details if provided
                if (dto.GoldItems != null && dto.GoldItems.Any())
                {
                    foreach (var item in dto.GoldItems)
                    {
                        decimal purityFactor = 22m / 24m;
                        if (item.Purity > 0 && item.Purity <= 24) purityFactor = item.Purity / 24m;
                        else if (item.Purity > 24 && item.Purity <= 100) purityFactor = item.Purity / 100m;

                        var goldDetail = new GoldLoanDetail
                        {
                            LoanAccountID = loanAccount.LoanAccountID,
                            OrnamentName = string.IsNullOrWhiteSpace(item.OrnamentName) ? "दागिने" : item.OrnamentName.Trim(),
                            Quantity = item.Quantity > 0 ? item.Quantity : 1,
                            GrossWeight = item.GrossWeight,
                            NetWeight = item.NetWeight,
                            Purity = item.Purity > 0 ? item.Purity : 22,
                            GoldRatePerGram = item.GoldRatePerGram,
                            EstimatedValue = item.EstimatedValue > 0 ? item.EstimatedValue : Math.Round(item.NetWeight * purityFactor * item.GoldRatePerGram, 2),
                            ImagePath = string.IsNullOrWhiteSpace(item.ImagePath) ? null : item.ImagePath,
                            Remarks = string.IsNullOrWhiteSpace(item.Remarks) ? null : item.Remarks,
                            ValuerName = item.ValuerName,
                            ValuerValuation = item.ValuerValuation > 0 ? item.ValuerValuation : (item.EstimatedValue > 0 ? item.EstimatedValue : Math.Round(item.NetWeight * purityFactor * item.GoldRatePerGram, 2)),
                            ValuationReceiptNo = item.ValuationReceiptNo,
                            ValuationDate = item.ValuationDate ?? DateTime.Today
                        };
                        _context.GoldLoanDetails.Add(goldDetail);
                    }
                    await _context.SaveChangesAsync();
                }

                // Save Deposit Collaterals & Mark Lien for Opening Balance
                if (dto.DepositCollaterals != null && dto.DepositCollaterals.Any())
                {
                    var (auditUid, _, _) = GetAuditContext();
                    foreach (var c in dto.DepositCollaterals)
                    {
                        var colRecord = new LoanDepositCollateral
                        {
                            LoanAccountID = loanAccount.LoanAccountID,
                            CustomerID = loanAccount.CustomerID ?? (loanAccount.Member?.CustomerID ?? 0),
                            CollateralType = c.CollateralType,
                            DepositAccountID = c.DepositAccountID,
                            DepositAccountNo = c.DepositAccountNo,
                            DepositAmount = c.DepositAmount,
                            CurrentDepositBalance = c.CurrentDepositBalance,
                            MaturityDate = c.MaturityDate,
                            LienAmount = c.LienAmount > 0 ? c.LienAmount : c.DepositAmount,
                            LienStatus = "LienMarked",
                            LienMarkedDate = DateTime.Now,
                            Remarks = c.Remarks,
                            CreatedBy = auditUid,
                            CreatedDate = DateTime.Now
                        };
                        _context.LoanDepositCollaterals.Add(colRecord);

                        if (c.CollateralType == "FixedDeposit")
                        {
                            var fd = await _context.FdAccounts.FindAsync(c.DepositAccountID);
                            if (fd != null)
                            {
                                fd.IsLienMarked = true;
                                fd.LienLoanAccountNo = loanAccount.LoanAccountNo;
                                fd.LienAmount = colRecord.LienAmount;
                            }
                        }
                        else if (c.CollateralType == "PigmyDeposit")
                        {
                            var pg = await _context.PigmyAccounts.FindAsync(c.DepositAccountID);
                            if (pg != null)
                            {
                                pg.IsLienMarked = true;
                                pg.LienLoanAccountNo = loanAccount.LoanAccountNo;
                                pg.LienAmount = colRecord.LienAmount;
                            }
                        }
                        else if (c.CollateralType == "RecurringDeposit")
                        {
                            var rd = await _context.RdAccounts.FindAsync(c.DepositAccountID);
                            if (rd != null)
                            {
                                rd.IsLienMarked = true;
                                rd.LienLoanAccountNo = loanAccount.LoanAccountNo;
                                rd.LienAmount = colRecord.LienAmount;
                            }
                        }
                        else if (c.CollateralType == "SavingDeposit")
                        {
                            var sav = await _context.SavingAccountMasters.FindAsync(c.DepositAccountID);
                            if (sav != null)
                            {
                                sav.LienAmount = colRecord.LienAmount;
                                sav.LienReason = $"Loan A/c: {loanAccount.LoanAccountNo}";
                            }
                        }
                    }
                    await _context.SaveChangesAsync();
                }

                // Forensic Audit Log for Opening Balance Creation
                var (auditUserId, auditUsername, auditIp) = GetAuditContext();
                string borrowerTitle = customer != null 
                    ? $"{customer.FirstName} {customer.LastName}".Trim() 
                    : (borrower?.Customer != null ? $"{borrower.Customer.FirstName} {borrower.Customer.LastName}".Trim() : "Borrower");

                var postAuditDetails = new
                {
                    Event = "LOAN_OPENING_BALANCE_CREATED",
                    LoanAccountID = loanAccount.LoanAccountID,
                    LoanAccountNo = loanAccount.LoanAccountNo,
                    Borrower = borrowerTitle,
                    BranchID = loanAccount.BranchID,
                    SanctionedAmount = loanAccount.SanctionedAmount,
                    PrincipalBalance = loanAccount.PrincipalBalance,
                    PurePrincipalBalance = loanAccount.PurePrincipalBalance,
                    CapitalizedInterestAmount = loanAccount.CapitalizedInterestAmount,
                    InterestBalance = loanAccount.InterestBalance,
                    OverdueInterestBalance = loanAccount.OverdueInterestBalance,
                    InterestProvisionBalance = loanAccount.InterestProvisionBalance,
                    InitialNpaClassification = loanAccount.InitialNpaClassification,
                    OpeningDate = loanAccount.OpeningDate.ToString("yyyy-MM-dd"),
                    Operator = auditUsername,
                    IPAddress = auditIp,
                    Timestamp = DateTime.Now
                };

                _context.AuditLogs.Add(new AuditLog
                {
                    UserID = auditUserId,
                    Username = auditUsername,
                    Action = "LOAN_OPENING_BALANCE_CREATED",
                    EntityName = "LoanAccount",
                    EntityID = loanAccount.LoanAccountID.ToString(),
                    Timestamp = DateTime.Now,
                    IPAddress = auditIp,
                    Details = $"Loan Opening Balance Created: A/C {loanAccount.LoanAccountNo} ({borrowerTitle}). Principal: ₹{loanAccount.PrincipalBalance:N2} (Pure: ₹{loanAccount.PurePrincipalBalance:N2}, CapInt: ₹{loanAccount.CapitalizedInterestAmount:N2}), Int: ₹{loanAccount.InterestBalance:N2}, Prov: ₹{loanAccount.InterestProvisionBalance:N2}, NPA: {loanAccount.InitialNpaClassification}. Operator: {auditUsername} (IP: {auditIp}) | Payload: {System.Text.Json.JsonSerializer.Serialize(postAuditDetails)}"
                });
                await _context.SaveChangesAsync();

                // Synchronize Initial NPA Classification with LoanAccountNpaStatuses
                await EnsureInitialNpaStatusAsync(loanAccount, dto);

                // Auto-Sync Scheme General Ledger (GL) Opening Balance with Sub-Ledger for Trial Balance and Balance Sheet
                await SyncLoanSchemeGlOpeningBalanceAsync(loanAccount.LoanRateID);

                await transaction.CommitAsync();
                return Ok(loanAccount);
            }
            catch (DbUpdateException ex) when (ex.InnerException is Microsoft.Data.SqlClient.SqlException sqlEx && (sqlEx.Number == 2601 || sqlEx.Number == 2627))
            {
                await transaction.RollbackAsync();
                var (vUserId, vUsername, vIp) = GetAuditContext();
                _context.AuditLogs.Add(new AuditLog
                {
                    UserID = vUserId,
                    Username = vUsername,
                    Action = "LOAN_ACCOUNT_DUPLICATE_COLLISION",
                    EntityName = "LoanAccount",
                    Status = "Conflict",
                    Timestamp = DateTime.Now,
                    IPAddress = vIp,
                    Details = $"Concurrency collision in PostOpeningBalance: LoanAccountNo '{resolvedAccountNo}' already exists in Branch {dto.BranchID}."
                });
                await _context.SaveChangesAsync();
                return Conflict(new { message = $"कर्ज खाते क्रमांक '{resolvedAccountNo}' आधीपासून शाखा क्र. {dto.BranchID} मध्ये अस्तित्वात आहे. कृपया नवीन खाते क्रमांक जनरेट करा." });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                if (ex is InvalidOperationException) return BadRequest(new { message = ex.Message });
                return StatusCode(500, "Internal server error: " + ex.Message);
            }
        }

        // POST: api/LoanAccounts/OpeningBalance/BulkImport
        [HttpPost("OpeningBalance/BulkImport")]
        public async Task<IActionResult> BulkImportOpeningBalances([FromBody] LoanOpeningBalanceBulkImportRequestDto request)
        {
            string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
            if (lockError != null) return Conflict(new { message = lockError });

            if (request == null || request.Items == null || request.Items.Count == 0)
            {
                return BadRequest(new { message = "इम्पोर्ट करण्यासाठी किमान १ कर्ज आरंभिक शिल्लक नोंद आवश्यक आहे." });
            }

            if (request.Items.Count > 1000)
            {
                return BadRequest(new { message = "एका वेळी कमाल १,००० कर्ज खाती इम्पोर्ट करता येतात. कृपया फाईल दोन भागांत विभाजित करा." });
            }

            bool isAuthenticated = User?.Identity?.IsAuthenticated == true;
            bool isHo = !isAuthenticated || User.IsHeadOfficeAdmin();
            int callerBranchId = isAuthenticated
                ? User.ResolveRequiredBranchId(request.BranchID > 0 ? request.BranchID : null)
                : (request.BranchID > 0 ? request.BranchID : 1);

            var allBranches = await _context.Branches.AsNoTracking().Where(b => b.IsActive).ToListAsync();
            var branchNameMap = allBranches.ToDictionary(b => b.BranchID, b => b.BranchName);

            int? ResolveBranchId(LoanOpeningBalanceDto item)
            {
                if (!string.IsNullOrWhiteSpace(item.BranchCodeOrName))
                {
                    string key = item.BranchCodeOrName.Trim();
                    string prefix = key.Split(new[] { '-', '–', '|', ':' }, StringSplitOptions.RemoveEmptyEntries).FirstOrDefault()?.Trim() ?? "";
                    var matched = allBranches.FirstOrDefault(b =>
                        (!string.IsNullOrWhiteSpace(b.BranchCode) && b.BranchCode.Trim().Equals(key, StringComparison.OrdinalIgnoreCase)) ||
                        (!string.IsNullOrWhiteSpace(b.BranchName) && b.BranchName.Trim().Equals(key, StringComparison.OrdinalIgnoreCase)) ||
                        b.BranchID.ToString() == key ||
                        $"{b.BranchCode} - {b.BranchName}".Trim().Equals(key, StringComparison.OrdinalIgnoreCase) ||
                        (!string.IsNullOrWhiteSpace(b.BranchCode) && b.BranchCode.Trim().Equals(prefix, StringComparison.OrdinalIgnoreCase)) ||
                        (!string.IsNullOrWhiteSpace(b.BranchName) && key.Contains(b.BranchName.Trim(), StringComparison.OrdinalIgnoreCase)));
                    return matched?.BranchID;
                }
                if (item.BranchID > 0)
                {
                    if (allBranches.Count == 0) return item.BranchID;
                    return allBranches.Any(b => b.BranchID == item.BranchID) ? item.BranchID : null;
                }
                return callerBranchId;
            }

            // Pre-load existing legacy account keys for duplicate protection
            var existingLegacyKeys = new HashSet<string>(
                (await _context.LoanAccounts
                    .AsNoTracking()
                    .Where(l => l.LegacyAccountNumber != null && l.LegacyAccountNumber != "")
                    .Select(l => new { l.BranchID, l.LoanRateID, l.LegacyAccountNumber })
                    .ToListAsync())
                .Select(x => $"{x.BranchID}|{x.LoanRateID}|{x.LegacyAccountNumber!.Trim().ToLowerInvariant()}"),
                StringComparer.Ordinal);

            var batchLegacyKeys = new HashSet<string>(StringComparer.Ordinal);
            var rowErrors = new List<object>();

            for (int i = 0; i < request.Items.Count; i++)
            {
                var item = request.Items[i];
                int rowNum = i + 1;
                int? resolvedBranchId = ResolveBranchId(item);
                if (!resolvedBranchId.HasValue || resolvedBranchId.Value <= 0)
                {
                    rowErrors.Add(new
                    {
                        rowNumber = rowNum,
                        legacyAccountNumber = item.LegacyAccountNumber ?? "",
                        error = $"शाखा सापडली नाही ('{item.BranchCodeOrName ?? item.BranchID.ToString()}')."
                    });
                    continue;
                }
                if (isAuthenticated && !isHo && resolvedBranchId.Value != callerBranchId)
                {
                    rowErrors.Add(new
                    {
                        rowNumber = rowNum,
                        legacyAccountNumber = item.LegacyAccountNumber ?? "",
                        error = "शाखा युजर फक्त आपल्याच शाखेची कर्ज नोंद इम्पोर्ट करू शकतो."
                    });
                    continue;
                }
                item.BranchID = resolvedBranchId.Value;
                item.LoanOpeningBalanceID = 0;

                item.PurePrincipalBalance = Math.Round(item.PurePrincipalBalance, 2, MidpointRounding.AwayFromZero);
                item.CapitalizedInterestAmount = Math.Round(item.CapitalizedInterestAmount, 2, MidpointRounding.AwayFromZero);
                item.PrincipalBalance = Math.Round(item.PrincipalBalance, 2, MidpointRounding.AwayFromZero);
                if (item.InstallmentAmount > 0)
                {
                    item.InstallmentAmount = Math.Round(item.InstallmentAmount, 0, MidpointRounding.AwayFromZero);
                }

                if (item.PurePrincipalBalance <= 0 && item.PrincipalBalance > 0 && item.CapitalizedInterestAmount <= 0)
                {
                    item.PurePrincipalBalance = item.PrincipalBalance;
                }
                if (item.PrincipalBalance <= 0 && (item.PurePrincipalBalance > 0 || item.CapitalizedInterestAmount > 0))
                {
                    item.PrincipalBalance = Math.Round(item.PurePrincipalBalance + item.CapitalizedInterestAmount, 2, MidpointRounding.AwayFromZero);
                }
                if (!item.DisbursedAmount.HasValue || item.DisbursedAmount.Value <= 0)
                {
                    item.DisbursedAmount = item.SanctionedAmount;
                }

                string? valErr = await ValidateOpeningBalanceDtoAsync(item);
                if (!string.IsNullOrEmpty(valErr))
                {
                    rowErrors.Add(new { rowNumber = rowNum, legacyAccountNumber = item.LegacyAccountNumber ?? "", error = valErr });
                    continue;
                }

                string cleanLegacy = (item.LegacyAccountNumber ?? string.Empty).Trim();
                if (!string.IsNullOrEmpty(cleanLegacy))
                {
                    string key = $"{item.BranchID}|{item.LoanRateID}|{cleanLegacy.ToLowerInvariant()}";
                    if (existingLegacyKeys.Contains(key))
                    {
                        rowErrors.Add(new
                        {
                            rowNumber = rowNum,
                            legacyAccountNumber = cleanLegacy,
                            error = $"जुना कर्ज खाते क्र. '{cleanLegacy}' या शाखेत व कर्ज योजनेत आधीपासून अस्तित्वात आहे."
                        });
                        continue;
                    }
                    if (!batchLegacyKeys.Add(key))
                    {
                        rowErrors.Add(new
                        {
                            rowNumber = rowNum,
                            legacyAccountNumber = cleanLegacy,
                            error = $"जुना कर्ज खाते क्र. '{cleanLegacy}' एक्सेल फाईलमध्ये एकापेक्षा जास्त वेळा आला आहे."
                        });
                        continue;
                    }
                }
            }

            if (rowErrors.Count > 0)
            {
                return BadRequest(new
                {
                    message = $"एक्सेलमधील {rowErrors.Count} ओळींमध्ये त्रुटी आढळल्या. कोणतेही खाते सेव्ह केलेले नाही — कृपया त्रुटी दुरुस्त करून पुन्हा प्रयत्न करा.",
                    rowErrors
                });
            }

            var rateIds = request.Items.Select(x => x.LoanRateID).Distinct().ToList();
            var loanRateMap = await _context.LoanRates
                .Where(r => rateIds.Contains(r.LoanRateID))
                .ToDictionaryAsync(r => r.LoanRateID);

            foreach (var chkItem in request.Items)
            {
                if (loanRateMap.TryGetValue(chkItem.LoanRateID, out var chkRate) &&
                    chkRate.BranchID.HasValue && chkRate.BranchID.Value > 0 && chkRate.BranchID.Value != chkItem.BranchID)
                {
                    return BadRequest(new
                    {
                        message = $"कर्ज योजना '{chkRate.ShortName ?? chkRate.LoanType}' फक्त विशिष्ट शाखेसाठी (शाखा क्र. {chkRate.BranchID.Value}) मर्यादित आहे — शाखा क्र. {chkItem.BranchID} साठी इम्पोर्ट करता येत नाही."
                    });
                }
            }

            var customerIds = request.Items.Where(x => x.CustomerID.HasValue && x.CustomerID.Value > 0).Select(x => x.CustomerID!.Value).Distinct().ToList();
            var customerMap = customerIds.Count > 0
                ? await _context.Customers.Where(c => customerIds.Contains(c.CustomerID)).ToDictionaryAsync(c => c.CustomerID)
                : new Dictionary<int, Customer>();
            var memberByCustomerMap = customerIds.Count > 0
                ? (await _context.Members.Where(m => m.CustomerID.HasValue && customerIds.Contains(m.CustomerID.Value)).ToListAsync())
                    .GroupBy(m => m.CustomerID!.Value)
                    .ToDictionary(g => g.Key, g => g.First())
                : new Dictionary<int, Member>();

            int currentRowIndex = 0;
            string currentLegacyNo = "";
            IDbContextTransaction? transaction = _context.Database.IsRelational()
                ? await _context.Database.BeginTransactionAsync()
                : null;
            try
            {
                var createdSummaries = new List<object>();
                var impactedRateIds = new HashSet<int>();
                var importedByBranch = new Dictionary<int, (string BranchName, int Count, decimal Sanctioned, decimal Principal, decimal Interest)>();
                decimal totalSanctioned = 0m;
                decimal totalPrincipalBalance = 0m;
                decimal totalInterestBalance = 0m;

                foreach (var dto in request.Items)
                {
                    currentRowIndex++;
                    currentLegacyNo = (dto.LegacyAccountNumber ?? "").Trim();
                    loanRateMap.TryGetValue(dto.LoanRateID, out var loanRate);

                    Customer? customer = null;
                    Member? borrower = null;
                    if (dto.CustomerID.HasValue && dto.CustomerID.Value > 0)
                    {
                        customerMap.TryGetValue(dto.CustomerID.Value, out customer);
                        memberByCustomerMap.TryGetValue(dto.CustomerID.Value, out borrower);
                    }
                    else if (dto.MemberID.HasValue && dto.MemberID.Value > 0)
                    {
                        borrower = await _context.Members.Include(m => m.Customer).FirstOrDefaultAsync(m => m.MemberID == dto.MemberID.Value);
                        if (borrower != null && borrower.CustomerID > 0)
                        {
                            customer = borrower.Customer ?? await _context.Customers.FindAsync(borrower.CustomerID);
                        }
                    }

                    string resolvedAccountNo = await ResolveValidLoanAccountNo(dto.BranchID, dto.LoanRateID, dto.LoanAccountNo);
                    decimal resolvedObPrincipal = (dto.PurePrincipalBalance > 0 || dto.CapitalizedInterestAmount > 0)
                        ? Math.Round(dto.PurePrincipalBalance + dto.CapitalizedInterestAmount, 2, MidpointRounding.AwayFromZero)
                        : Math.Round(dto.PrincipalBalance, 2, MidpointRounding.AwayFromZero);
                    decimal resolvedObPure = (dto.PurePrincipalBalance > 0 || dto.CapitalizedInterestAmount > 0)
                        ? Math.Round(dto.PurePrincipalBalance, 2, MidpointRounding.AwayFromZero)
                        : Math.Round(dto.PrincipalBalance, 2, MidpointRounding.AwayFromZero);
                    DateTime effectiveDisbDate = (dto.LoanDisbursementDate ?? dto.OpeningDate).Date;
                    DateTime? effectiveMaturityDate = dto.MaturityDate ?? (dto.DurationMonths > 0 ? SafeAddMonths(effectiveDisbDate, dto.DurationMonths) : null);

                    var loanAccount = new LoanAccount
                    {
                        BranchID = dto.BranchID,
                        CustomerID = customer?.CustomerID ?? (borrower?.CustomerID > 0 ? borrower.CustomerID : null),
                        MemberID = borrower?.MemberID,
                        LoanRateID = dto.LoanRateID,
                        LoanAccountNo = resolvedAccountNo,
                        LegacyAccountNumber = string.IsNullOrWhiteSpace(dto.LegacyAccountNumber) ? null : dto.LegacyAccountNumber.Trim(),
                        PrincipalBalance = resolvedObPrincipal,
                        PurePrincipalBalance = resolvedObPure,
                        CapitalizedInterestAmount = dto.CapitalizedInterestAmount,
                        InterestBalance = dto.InterestBalance,
                        OverdueInterestBalance = dto.OverdueInterestBalance,
                        InterestProvisionBalance = dto.InterestProvisionBalance,
                        OpeningPrincipalBalance = resolvedObPrincipal,
                        OpeningPurePrincipalBalance = resolvedObPure,
                        OpeningCapitalizedInterestAmount = dto.CapitalizedInterestAmount,
                        OpeningInterestBalance = dto.InterestBalance,
                        OpeningOverdueInterestBalance = dto.OverdueInterestBalance,
                        OpeningInterestProvisionBalance = dto.InterestProvisionBalance,
                        InitialNpaClassification = string.IsNullOrWhiteSpace(dto.InitialNpaClassification) ? "Standard" : dto.InitialNpaClassification.Trim(),
                        ChargeInterestOnCapitalizedAmount = dto.ChargeInterestOnCapitalizedAmount,
                        OpeningDate = dto.OpeningDate.Date,
                        LoanDisbursementDate = effectiveDisbDate,
                        SanctionedAmount = dto.SanctionedAmount,
                        InterestRate = dto.InterestRate,
                        DurationMonths = dto.DurationMonths,
                        InstallmentAmount = dto.InstallmentAmount,
                        FirstInstallmentDate = dto.FirstInstallmentDate?.Date,
                        MaturityDate = effectiveMaturityDate?.Date,
                        InstallmentFrequency = string.IsNullOrWhiteSpace(dto.InstallmentFrequency) ? "मासिक" : dto.InstallmentFrequency.Trim(),
                        LastInstallmentPaidDate = dto.LastInstallmentPaidDate?.Date,
                        Guarantor1CustomerID = dto.Guarantor1CustomerID > 0 ? dto.Guarantor1CustomerID : null,
                        Guarantor2CustomerID = dto.Guarantor2CustomerID > 0 ? dto.Guarantor2CustomerID : null,
                        CoCustomerID = dto.CoCustomerID > 0 ? dto.CoCustomerID : null,
                        CoCustomer2ID = dto.CoCustomer2ID > 0 ? dto.CoCustomer2ID : null,
                        SecurityDetails = string.IsNullOrWhiteSpace(dto.SecurityDetails) ? null : dto.SecurityDetails.Trim(),
                        SecurityValue = dto.SecurityValue,
                        NoOfInstallments = dto.NoOfInstallments > 0 ? dto.NoOfInstallments : dto.DurationMonths,
                        IsOpeningBalance = true,
                        Status = "Active"
                    };

                    _context.LoanAccounts.Add(loanAccount);
                    await _context.SaveChangesAsync();

                    decimal actualDisbursementAmount = (dto.DisbursedAmount.HasValue && dto.DisbursedAmount.Value > 0)
                        ? dto.DisbursedAmount.Value
                        : dto.SanctionedAmount;

                    _context.LoanDisbursements.Add(new LoanDisbursement
                    {
                        LoanAccountID = loanAccount.LoanAccountID,
                        DisbursementDate = effectiveDisbDate,
                        SanctionedAmount = dto.SanctionedAmount,
                        DisbursementAmount = actualDisbursementAmount,
                        ProcessingFee = 0,
                        ShareDeduction = 0,
                        InsuranceDeduction = 0,
                        StationeryCharges = 0,
                        OtherDeductions = 0,
                        NetAmountPaid = actualDisbursementAmount,
                        PaymentMode = "Opening Balance",
                        Remarks = "Opening Balance (एक्सेल बल्क इम्पोर्ट)",
                        LoanInstallmentType = loanRate?.LoanInstallmentType
                    });

                    if (loanRate != null && actualDisbursementAmount > 0)
                    {
                        var effectiveSchedule = Services.LoanScheduleGenerator.GeneratePreviewSchedule(new LoanSchedulePreviewRequest
                        {
                            LoanRateID = dto.LoanRateID,
                            LoanAmount = actualDisbursementAmount,
                            InterestRate = dto.InterestRate,
                            NoOfInstallments = loanAccount.NoOfInstallments,
                            DurationMonths = dto.DurationMonths,
                            InstallmentFrequency = loanAccount.InstallmentFrequency ?? "मासिक",
                            LoanDisbursementDate = effectiveDisbDate,
                            FirstInstallmentDate = dto.FirstInstallmentDate,
                            CustomInstallmentAmount = dto.InstallmentAmount > 0 ? dto.InstallmentAmount : null
                        }, loanRate);

                        if (effectiveSchedule != null && effectiveSchedule.Any())
                        {
                            if (loanAccount.InstallmentAmount <= 0)
                            {
                                loanAccount.InstallmentAmount = effectiveSchedule[0].Total;
                            }
                            if (loanAccount.NoOfInstallments <= 0)
                            {
                                loanAccount.NoOfInstallments = effectiveSchedule.Count;
                            }

                            decimal totalPrincipalPaid = Math.Max(0, actualDisbursementAmount - resolvedObPure);
                            foreach (var s in effectiveSchedule)
                            {
                                string st = "Pending";
                                DateTime? paidDate = null;
                                if (totalPrincipalPaid >= s.Principal)
                                {
                                    st = "Paid";
                                    paidDate = loanAccount.OpeningDate;
                                    totalPrincipalPaid -= s.Principal;
                                }
                                else if (s.Date < DateTime.Today)
                                {
                                    st = "Overdue";
                                    totalPrincipalPaid = 0;
                                }

                                _context.LoanInstallmentSchedules.Add(new LoanInstallmentSchedule
                                {
                                    LoanAccountID = loanAccount.LoanAccountID,
                                    InstallmentNo = s.No,
                                    DueDate = s.Date,
                                    PrincipalAmount = s.Principal,
                                    InterestAmount = s.Interest,
                                    TotalAmount = s.Total,
                                    BalanceAmount = s.Balance,
                                    Status = st,
                                    PaidDate = paidDate,
                                    OpeningBalance = s.OpeningBalance,
                                    ClosingBalance = s.ClosingBalance,
                                    Days = s.Days,
                                    InterestRate = s.InterestRate
                                });
                            }
                        }
                    }

                    if (loanAccount.SecurityValue > 0)
                    {
                        _context.CollateralComplianceLogs.Add(new CollateralComplianceLog
                        {
                            LoanAccountID = loanAccount.LoanAccountID,
                            ValuationDate = effectiveDisbDate,
                            CollateralValue = loanAccount.SecurityValue,
                            CollateralDescription = loanAccount.SecurityDetails,
                            MarginPercent = 0,
                            IsMarginMaintained = true,
                            InspectorName = "System (Excel Opening Balance)",
                            Remarks = "Initial valuation from Excel Opening Balance Import"
                        });
                    }

                    await _context.SaveChangesAsync();
                    await EnsureInitialNpaStatusAsync(loanAccount, dto);

                    impactedRateIds.Add(loanAccount.LoanRateID);
                    totalSanctioned += loanAccount.SanctionedAmount;
                    totalPrincipalBalance += loanAccount.PrincipalBalance;
                    totalInterestBalance += loanAccount.InterestBalance;

                    string bName = branchNameMap.TryGetValue(loanAccount.BranchID, out var bn) ? bn : $"शाखा #{loanAccount.BranchID}";
                    if (!importedByBranch.TryGetValue(loanAccount.BranchID, out var bAgg))
                    {
                        importedByBranch[loanAccount.BranchID] = (bName, 1, loanAccount.SanctionedAmount, loanAccount.PrincipalBalance, loanAccount.InterestBalance);
                    }
                    else
                    {
                        importedByBranch[loanAccount.BranchID] = (
                            bAgg.BranchName,
                            bAgg.Count + 1,
                            bAgg.Sanctioned + loanAccount.SanctionedAmount,
                            bAgg.Principal + loanAccount.PrincipalBalance,
                            bAgg.Interest + loanAccount.InterestBalance);
                    }

                    createdSummaries.Add(new
                    {
                        loanAccount.LoanAccountID,
                        loanAccount.BranchID,
                        branchName = bName,
                        loanAccount.LoanAccountNo,
                        loanAccount.LegacyAccountNumber,
                        loanAccount.CustomerID,
                        loanAccount.LoanRateID,
                        loanAccount.PrincipalBalance,
                        loanAccount.InterestBalance
                    });
                }

                string branchSummaryText = string.Join(", ", importedByBranch.Select(kv => $"{kv.Value.BranchName}: {kv.Value.Count} (₹{kv.Value.Principal:N2})"));
                var (auditUserId, auditUsername, auditIp) = GetAuditContext();
                _context.AuditLogs.Add(new AuditLog
                {
                    UserID = auditUserId,
                    Username = auditUsername,
                    Action = "LOAN_OPENING_BALANCE_BULK_IMPORT",
                    EntityName = "LoanAccount",
                    Timestamp = DateTime.Now,
                    IPAddress = auditIp,
                    Details = $"Loan Opening Balance Excel Bulk Import: {createdSummaries.Count} accounts across {importedByBranch.Count} branch(es) [{branchSummaryText}]. Total Sanctioned: ₹{totalSanctioned:N2}, Total Principal: ₹{totalPrincipalBalance:N2}, Total Interest: ₹{totalInterestBalance:N2}. Operator: {auditUsername} (IP: {auditIp})"
                });
                await _context.SaveChangesAsync();

                foreach (int rId in impactedRateIds)
                {
                    await SyncLoanSchemeGlOpeningBalanceAsync(rId);
                }

                if (transaction != null) await transaction.CommitAsync();

                return Ok(new
                {
                    message = $"✅ एकूण {createdSummaries.Count} कर्ज आरंभिक शिल्लक खाती ({importedByBranch.Count} शाखा) यशस्वीरित्या इम्पोर्ट व GL ताळेबंदाशी सिंक झाली!",
                    importedCount = createdSummaries.Count,
                    totalSanctioned,
                    totalPrincipalBalance,
                    totalInterestBalance,
                    branches = importedByBranch.Select(kv => new
                    {
                        branchID = kv.Key,
                        branchName = kv.Value.BranchName,
                        count = kv.Value.Count,
                        totalSanctioned = kv.Value.Sanctioned,
                        totalPrincipalBalance = kv.Value.Principal,
                        totalInterestBalance = kv.Value.Interest
                    }).ToList(),
                    accounts = createdSummaries
                });
            }
            catch (DbUpdateException ex) when (ex.InnerException is Microsoft.Data.SqlClient.SqlException sqlEx && (sqlEx.Number == 2601 || sqlEx.Number == 2627))
            {
                if (transaction != null) await transaction.RollbackAsync();
                return Conflict(new { message = "बल्क इम्पोर्टमध्ये डुप्लिकेट कर्ज खाते क्रमांक आढळला. कृपया पुन्हा प्रयत्न करा." });
            }
            catch (Exception ex)
            {
                if (transaction != null) await transaction.RollbackAsync();
                string rowCtx = currentRowIndex > 0
                    ? $" (ओळ क्र. {currentRowIndex}{(string.IsNullOrEmpty(currentLegacyNo) ? "" : $", जुना क्र.: {currentLegacyNo}")})"
                    : "";
                return StatusCode(500, new { message = $"एक्सेल बल्क इम्पोर्ट सेव्ह करताना त्रुटी आली{rowCtx}: {ex.Message}" });
            }
            finally
            {
                if (transaction != null) await transaction.DisposeAsync();
            }
        }

        // PUT: api/LoanAccounts/OpeningBalance/5
        [HttpPut("OpeningBalance/{id}")]
        public async Task<IActionResult> PutOpeningBalance(int id, LoanOpeningBalanceDto dto)
        {
            string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
            if (lockError != null) return Conflict(new { message = lockError });

            // Server-Side Guard Clause: Validate negative values, date cut-offs, and financial sanity
            var validationError = await ValidateOpeningBalanceDtoAsync(dto);
            if (!string.IsNullOrEmpty(validationError))
            {
                var (vUserId, vUsername, vIp) = GetAuditContext();
                _context.AuditLogs.Add(new AuditLog
                {
                    UserID = vUserId,
                    Username = vUsername,
                    Action = "LOAN_OPENING_VALIDATION_FAILED",
                    EntityName = "LoanAccount",
                    EntityID = id.ToString(),
                    Status = "Failed",
                    Timestamp = DateTime.Now,
                    IPAddress = vIp,
                    Details = $"Validation failed in PutOpeningBalance (A/C ID {id}): {validationError}. Sanctioned: ₹{dto.SanctionedAmount:N2}, Principal: ₹{dto.PrincipalBalance:N2}, Date: {dto.OpeningDate:yyyy-MM-dd}"
                });
                await _context.SaveChangesAsync();
                return BadRequest(new { message = validationError });
            }

            string resolvedAccountNo = dto.LoanAccountNo ?? "";
            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var loanAccount = await _context.LoanAccounts.FindAsync(id);
                if (loanAccount == null)
                {
                    return NotFound();
                }

                if (User?.Identity?.IsAuthenticated == true && !User.IsHeadOfficeAdmin())
                {
                    int callerBranchId = User.GetOperatingBranchId();
                    if (loanAccount.BranchID != callerBranchId || (dto.BranchID > 0 && dto.BranchID != callerBranchId))
                    {
                        await transaction.RollbackAsync();
                        return StatusCode(403, new { message = "तुम्ही फक्त स्वतःच्याच शाखेची कर्ज आरंभिक शिल्लक संपादित करू शकता." });
                    }
                }

                // Safety Guard: Do not allow changing Opening Balance financial figures after post-opening collections/disbursements/charges exist
                decimal nextObPrincipal = (dto.PurePrincipalBalance > 0 || dto.CapitalizedInterestAmount > 0)
                    ? (dto.PurePrincipalBalance + dto.CapitalizedInterestAmount)
                    : dto.PrincipalBalance;
                decimal nextObPure = dto.PurePrincipalBalance > 0 ? dto.PurePrincipalBalance : dto.PrincipalBalance;
                bool financialOpeningChanged =
                    Math.Abs((loanAccount.OpeningPrincipalBalance ?? loanAccount.PrincipalBalance) - nextObPrincipal) >= 0.01m ||
                    Math.Abs((loanAccount.OpeningInterestBalance ?? loanAccount.InterestBalance) - dto.InterestBalance) >= 0.01m ||
                    Math.Abs((loanAccount.OpeningOverdueInterestBalance ?? loanAccount.OverdueInterestBalance) - dto.OverdueInterestBalance) >= 0.01m;

                DateTime refObDate = loanAccount.OpeningDate.Date;
                bool hasPostOpeningActivity =
                    await _context.LoanCollections.AsNoTracking().AnyAsync(c =>
                        c.LoanAccountID == id &&
                        c.CollectionDate.Date > refObDate &&
                        (c.Voucher == null || (c.Voucher.Status != "Rejected" && c.Voucher.Status != "Cancelled"))) ||
                    await _context.LoanDisbursements.AsNoTracking().AnyAsync(d =>
                        d.LoanAccountID == id &&
                        d.DisbursementDate.Date > refObDate &&
                        d.PaymentMode != "Opening Balance" &&
                        (d.Remarks == null || !d.Remarks.Contains("Opening Balance")) &&
                        (d.Voucher == null || (d.Voucher.Status != "Rejected" && d.Voucher.Status != "Cancelled"))) ||
                    await _context.Sec101LegalExpenses.AsNoTracking().AnyAsync(e =>
                        e.LoanAccountId == id &&
                        e.ExpenseDate.Date > refObDate &&
                        e.IsDebitedToLoan &&
                        e.CapitalizeToLoanPrincipal &&
                        e.IsPrincipalApplied);

                if (hasPostOpeningActivity && financialOpeningChanged)
                {
                    await transaction.RollbackAsync();
                    return BadRequest(new { message = "या कर्ज खात्यावर आरंभिक तारखेनंतर वसुली / अतिरिक्त वाटप / खर्च व्यवहार झालेले आहेत. त्यामुळे आरंभिक शिल्लक रक्कम थेट बदलता येत नाही; कृपया प्रथम नंतरचे व्यवहार रिव्हर्स करा." });
                }

                // Capture Forensic Old Snapshot before mutating loanAccount
                var oldSnapshot = new
                {
                    LoanAccountNo = loanAccount.LoanAccountNo,
                    BranchID = loanAccount.BranchID,
                    CustomerID = loanAccount.CustomerID,
                    MemberID = loanAccount.MemberID,
                    LoanRateID = loanAccount.LoanRateID,
                    PrincipalBalance = loanAccount.PrincipalBalance,
                    PurePrincipalBalance = loanAccount.PurePrincipalBalance,
                    CapitalizedInterestAmount = loanAccount.CapitalizedInterestAmount,
                    InterestBalance = loanAccount.InterestBalance,
                    OverdueInterestBalance = loanAccount.OverdueInterestBalance,
                    InterestProvisionBalance = loanAccount.InterestProvisionBalance,
                    InitialNpaClassification = loanAccount.InitialNpaClassification,
                    OpeningDate = loanAccount.OpeningDate,
                    SanctionedAmount = loanAccount.SanctionedAmount,
                    InterestRate = loanAccount.InterestRate,
                    InstallmentAmount = loanAccount.InstallmentAmount,
                    DurationMonths = loanAccount.DurationMonths,
                    SecurityValue = loanAccount.SecurityValue
                };

                // Resolve Customer & Member
                Customer? customer = null;
                Member? borrower = null;

                if (dto.CustomerID.HasValue && dto.CustomerID.Value > 0)
                {
                    customer = await _context.Customers.FindAsync(dto.CustomerID.Value);
                    if (customer != null) borrower = await _context.Members.FirstOrDefaultAsync(m => m.CustomerID == customer.CustomerID);
                }
                else if (dto.MemberID.HasValue && dto.MemberID.Value > 0)
                {
                    borrower = await _context.Members.Include(m => m.Customer).FirstOrDefaultAsync(m => m.MemberID == dto.MemberID.Value);
                    if (borrower != null && borrower.CustomerID > 0) customer = await _context.Customers.FindAsync(borrower.CustomerID);
                }

                if (User?.Identity?.IsAuthenticated == true && !User.IsHeadOfficeAdmin())
                {
                    int callerBranchId = User.GetOperatingBranchId();
                    if ((customer != null && customer.BranchID > 0 && customer.BranchID != callerBranchId) ||
                        (borrower != null && borrower.BranchID > 0 && borrower.BranchID != callerBranchId))
                    {
                        await transaction.RollbackAsync();
                        return StatusCode(403, new { message = "निवडलेला खातेदार / सभासद दुसऱ्या शाखेचा आहे. फक्त स्वतःच्या शाखेतील खात्याची कर्ज आरंभिक शिल्लक भरा." });
                    }
                }

                loanAccount.BranchID = dto.BranchID;
                loanAccount.CustomerID = customer?.CustomerID ?? (borrower?.CustomerID > 0 ? borrower.CustomerID : loanAccount.CustomerID);
                loanAccount.MemberID = borrower?.MemberID ?? dto.MemberID;
                loanAccount.LoanRateID = dto.LoanRateID;
                resolvedAccountNo = await ResolveValidLoanAccountNo(dto.BranchID, dto.LoanRateID, dto.LoanAccountNo);
                loanAccount.LoanAccountNo = resolvedAccountNo;
                loanAccount.LegacyAccountNumber = dto.LegacyAccountNumber;
                if (!hasPostOpeningActivity)
                {
                    loanAccount.PrincipalBalance = nextObPrincipal;
                    loanAccount.PurePrincipalBalance = nextObPure;
                    loanAccount.CapitalizedInterestAmount = dto.CapitalizedInterestAmount;
                    loanAccount.InterestBalance = dto.InterestBalance;
                    loanAccount.OverdueInterestBalance = dto.OverdueInterestBalance;
                    loanAccount.InterestProvisionBalance = dto.InterestProvisionBalance;
                    loanAccount.OpeningPrincipalBalance = nextObPrincipal;
                    loanAccount.OpeningPurePrincipalBalance = nextObPure;
                    loanAccount.OpeningCapitalizedInterestAmount = dto.CapitalizedInterestAmount;
                    loanAccount.OpeningInterestBalance = dto.InterestBalance;
                    loanAccount.OpeningOverdueInterestBalance = dto.OverdueInterestBalance;
                    loanAccount.OpeningInterestProvisionBalance = dto.InterestProvisionBalance;
                }
                loanAccount.InitialNpaClassification = string.IsNullOrWhiteSpace(dto.InitialNpaClassification) ? "Standard" : dto.InitialNpaClassification;
                loanAccount.ChargeInterestOnCapitalizedAmount = dto.ChargeInterestOnCapitalizedAmount;
                loanAccount.OpeningDate = dto.OpeningDate;
                loanAccount.LoanDisbursementDate = dto.LoanDisbursementDate ?? dto.OpeningDate;
                loanAccount.SanctionedAmount = dto.SanctionedAmount;
                loanAccount.InterestRate = dto.InterestRate;
                loanAccount.DurationMonths = dto.DurationMonths;
                loanAccount.InstallmentAmount = dto.InstallmentAmount;
                loanAccount.FirstInstallmentDate = dto.FirstInstallmentDate;
                loanAccount.MaturityDate = dto.MaturityDate;
                loanAccount.InstallmentFrequency = dto.InstallmentFrequency;
                loanAccount.LastInstallmentPaidDate = dto.LastInstallmentPaidDate;
                loanAccount.Guarantor1CustomerID = dto.Guarantor1CustomerID;
                loanAccount.Guarantor2CustomerID = dto.Guarantor2CustomerID;
                loanAccount.SecurityDetails = dto.SecurityDetails;
                loanAccount.SecurityValue = dto.SecurityValue;
                loanAccount.NoOfInstallments = dto.NoOfInstallments;

                var loanRate = await _context.LoanRates.FindAsync(dto.LoanRateID);
                if (loanRate != null && loanRate.BranchID.HasValue && loanRate.BranchID.Value > 0 && loanRate.BranchID.Value != loanAccount.BranchID)
                {
                    await transaction.RollbackAsync();
                    return BadRequest(new { message = $"निवडलेली कर्ज योजना '{loanRate.ShortName ?? loanRate.LoanType}' फक्त विशिष्ट शाखेसाठी (शाखा क्र. {loanRate.BranchID.Value}) मर्यादित आहे — शाखा क्र. {loanAccount.BranchID} साठी वापरता येत नाही." });
                }

                _context.Entry(loanAccount).State = EntityState.Modified;
                await _context.SaveChangesAsync();

                var disbursement = await _context.LoanDisbursements
                    .FirstOrDefaultAsync(d => d.LoanAccountID == id && (d.PaymentMode == "Opening Balance" || (d.Remarks != null && d.Remarks.Contains("Opening Balance"))));
                if (disbursement == null)
                {
                    disbursement = new LoanDisbursement { LoanAccountID = id };
                    _context.LoanDisbursements.Add(disbursement);
                }
                decimal actualDisbursementAmount = (dto.DisbursedAmount.HasValue && dto.DisbursedAmount.Value > 0)
                    ? dto.DisbursedAmount.Value
                    : dto.SanctionedAmount;

                disbursement.DisbursementDate = dto.LoanDisbursementDate ?? dto.OpeningDate;
                disbursement.SanctionedAmount = dto.SanctionedAmount;
                disbursement.DisbursementAmount = actualDisbursementAmount;
                disbursement.NetAmountPaid = actualDisbursementAmount;
                disbursement.PaymentMode = "Opening Balance";
                disbursement.Remarks = "Opening Balance (मागील येणे कर्ज)";
                disbursement.LoanInstallmentType = loanRate?.LoanInstallmentType;
                await _context.SaveChangesAsync();

                // Delete existing schedule
                var existingSchedule = _context.LoanInstallmentSchedules.Where(s => s.LoanAccountID == id);
                _context.LoanInstallmentSchedules.RemoveRange(existingSchedule);
                await _context.SaveChangesAsync();

                // Add new schedule
                var effectiveSchedule = dto.Schedule;
                if ((effectiveSchedule == null || !effectiveSchedule.Any()) && loanRate != null && actualDisbursementAmount > 0)
                {
                    effectiveSchedule = Services.LoanScheduleGenerator.GeneratePreviewSchedule(new LoanSchedulePreviewRequest
                    {
                        LoanRateID = dto.LoanRateID,
                        LoanAmount = actualDisbursementAmount,
                        InterestRate = dto.InterestRate,
                        NoOfInstallments = dto.NoOfInstallments,
                        DurationMonths = dto.DurationMonths,
                        InstallmentFrequency = dto.InstallmentFrequency ?? "मासिक",
                        LoanDisbursementDate = dto.LoanDisbursementDate ?? dto.OpeningDate,
                        FirstInstallmentDate = dto.FirstInstallmentDate,
                        CustomInstallmentAmount = dto.InstallmentAmount > 0 ? dto.InstallmentAmount : null
                    }, loanRate);
                }

                if (effectiveSchedule != null && effectiveSchedule.Any())
                {
                    decimal pureBal = dto.PurePrincipalBalance > 0 
                        ? dto.PurePrincipalBalance 
                        : (dto.CapitalizedInterestAmount > 0 ? (dto.PrincipalBalance - dto.CapitalizedInterestAmount) : dto.PrincipalBalance);
                    decimal totalPrincipalPaid = Math.Max(0, actualDisbursementAmount - pureBal);
                    foreach (var s in effectiveSchedule)
                    {
                        string status = "Pending";
                        DateTime? paidDate = null;
                        
                        if (totalPrincipalPaid >= s.Principal)
                        {
                            status = "Paid";
                            paidDate = loanAccount.OpeningDate;
                            totalPrincipalPaid -= s.Principal;
                        }
                        else if (s.Date < DateTime.Today)
                        {
                            status = "Overdue";
                            totalPrincipalPaid = 0;
                        }

                        var schedule = new LoanInstallmentSchedule
                        {
                            LoanAccountID = loanAccount.LoanAccountID,
                            InstallmentNo = s.No,
                            DueDate = s.Date,
                            PrincipalAmount = s.Principal,
                            InterestAmount = s.Interest,
                            TotalAmount = s.Total,
                            BalanceAmount = s.Balance,
                            Status = status,
                            PaidDate = paidDate,
                            OpeningBalance = s.OpeningBalance,
                            ClosingBalance = s.ClosingBalance,
                            Days = s.Days,
                            InterestRate = s.InterestRate
                        };
                        _context.LoanInstallmentSchedules.Add(schedule);
                    }
                    await _context.SaveChangesAsync();
                }

                // Sync Gold Loan Collateral Details if provided
                if (dto.GoldItems != null)
                {
                    var existingGold = await _context.GoldLoanDetails.Where(g => g.LoanAccountID == id).ToListAsync();
                    if (existingGold.Any())
                    {
                        _context.GoldLoanDetails.RemoveRange(existingGold);
                    }

                    if (dto.GoldItems.Any())
                    {
                        foreach (var item in dto.GoldItems)
                        {
                            decimal purityFactor = 22m / 24m;
                            if (item.Purity > 0 && item.Purity <= 24) purityFactor = item.Purity / 24m;
                            else if (item.Purity > 24 && item.Purity <= 100) purityFactor = item.Purity / 100m;

                            var goldDetail = new GoldLoanDetail
                            {
                                LoanAccountID = id,
                                OrnamentName = string.IsNullOrWhiteSpace(item.OrnamentName) ? "दागिने" : item.OrnamentName.Trim(),
                                Quantity = item.Quantity > 0 ? item.Quantity : 1,
                                GrossWeight = item.GrossWeight,
                                NetWeight = item.NetWeight,
                                Purity = item.Purity > 0 ? item.Purity : 22,
                                GoldRatePerGram = item.GoldRatePerGram,
                                EstimatedValue = item.EstimatedValue > 0 ? item.EstimatedValue : Math.Round(item.NetWeight * purityFactor * item.GoldRatePerGram, 2),
                                ImagePath = string.IsNullOrWhiteSpace(item.ImagePath) ? null : item.ImagePath,
                            Remarks = string.IsNullOrWhiteSpace(item.Remarks) ? null : item.Remarks,
                                ValuerName = item.ValuerName,
                                ValuerValuation = item.ValuerValuation > 0 ? item.ValuerValuation : (item.EstimatedValue > 0 ? item.EstimatedValue : Math.Round(item.NetWeight * purityFactor * item.GoldRatePerGram, 2)),
                                ValuationReceiptNo = item.ValuationReceiptNo,
                                ValuationDate = item.ValuationDate ?? DateTime.Today
                            };
                            _context.GoldLoanDetails.Add(goldDetail);
                        }
                    }
                    await _context.SaveChangesAsync();
                }

                // Sync Deposit Collaterals & Liens for Opening Balance Update
                if (dto.DepositCollaterals != null)
                {
                    var existingCols = await _context.LoanDepositCollaterals
                        .Where(c => c.LoanAccountID == id)
                        .ToListAsync();

                    // Release liens on existing collaterals
                    foreach (var oldCol in existingCols)
                    {
                        if (oldCol.CollateralType == "FixedDeposit")
                        {
                            var fd = await _context.FdAccounts.FindAsync(oldCol.DepositAccountID);
                            if (fd != null && fd.LienLoanAccountNo == loanAccount.LoanAccountNo)
                            {
                                fd.IsLienMarked = false;
                                fd.LienLoanAccountNo = null;
                                fd.LienAmount = 0;
                            }
                        }
                        else if (oldCol.CollateralType == "PigmyDeposit")
                        {
                            var pg = await _context.PigmyAccounts.FindAsync(oldCol.DepositAccountID);
                            if (pg != null && pg.LienLoanAccountNo == loanAccount.LoanAccountNo)
                            {
                                pg.IsLienMarked = false;
                                pg.LienLoanAccountNo = null;
                                pg.LienAmount = 0;
                            }
                        }
                        else if (oldCol.CollateralType == "RecurringDeposit")
                        {
                            var rd = await _context.RdAccounts.FindAsync(oldCol.DepositAccountID);
                            if (rd != null && rd.LienLoanAccountNo == loanAccount.LoanAccountNo)
                            {
                                rd.IsLienMarked = false;
                                rd.LienLoanAccountNo = null;
                                rd.LienAmount = 0;
                            }
                        }
                        else if (oldCol.CollateralType == "SavingDeposit")
                        {
                            var sav = await _context.SavingAccountMasters.FindAsync(oldCol.DepositAccountID);
                            if (sav != null && sav.LienReason != null && sav.LienReason.Contains(loanAccount.LoanAccountNo ?? ""))
                            {
                                sav.LienAmount = 0;
                                sav.LienReason = null;
                            }
                        }
                    }

                    if (existingCols.Any())
                    {
                        _context.LoanDepositCollaterals.RemoveRange(existingCols);
                        await _context.SaveChangesAsync();
                    }

                    if (dto.DepositCollaterals.Any())
                    {
                        var (auditUid, _, _) = GetAuditContext();
                        foreach (var c in dto.DepositCollaterals)
                        {
                            var colRecord = new LoanDepositCollateral
                            {
                                LoanAccountID = id,
                                CustomerID = loanAccount.CustomerID ?? (loanAccount.Member?.CustomerID ?? 0),
                                CollateralType = c.CollateralType,
                                DepositAccountID = c.DepositAccountID,
                                DepositAccountNo = c.DepositAccountNo,
                                DepositAmount = c.DepositAmount,
                                CurrentDepositBalance = c.CurrentDepositBalance,
                                MaturityDate = c.MaturityDate,
                                LienAmount = c.LienAmount > 0 ? c.LienAmount : c.DepositAmount,
                                LienStatus = "LienMarked",
                                LienMarkedDate = DateTime.Now,
                                Remarks = c.Remarks,
                                CreatedBy = auditUid,
                                CreatedDate = DateTime.Now
                            };
                            _context.LoanDepositCollaterals.Add(colRecord);

                            if (c.CollateralType == "FixedDeposit")
                            {
                                var fd = await _context.FdAccounts.FindAsync(c.DepositAccountID);
                                if (fd != null)
                                {
                                    fd.IsLienMarked = true;
                                    fd.LienLoanAccountNo = loanAccount.LoanAccountNo;
                                    fd.LienAmount = colRecord.LienAmount;
                                }
                            }
                            else if (c.CollateralType == "PigmyDeposit")
                            {
                                var pg = await _context.PigmyAccounts.FindAsync(c.DepositAccountID);
                                if (pg != null)
                                {
                                    pg.IsLienMarked = true;
                                    pg.LienLoanAccountNo = loanAccount.LoanAccountNo;
                                    pg.LienAmount = colRecord.LienAmount;
                                }
                            }
                            else if (c.CollateralType == "RecurringDeposit")
                            {
                                var rd = await _context.RdAccounts.FindAsync(c.DepositAccountID);
                                if (rd != null)
                                {
                                    rd.IsLienMarked = true;
                                    rd.LienLoanAccountNo = loanAccount.LoanAccountNo;
                                    rd.LienAmount = colRecord.LienAmount;
                                }
                            }
                            else if (c.CollateralType == "SavingDeposit")
                            {
                                var sav = await _context.SavingAccountMasters.FindAsync(c.DepositAccountID);
                                if (sav != null)
                                {
                                    sav.LienAmount = colRecord.LienAmount;
                                    sav.LienReason = $"Loan A/c: {loanAccount.LoanAccountNo}";
                                }
                            }
                        }
                        await _context.SaveChangesAsync();
                    }
                }

                // Forensic Audit Log for Opening Balance Update (Before vs After Diff)
                var (auditUserId, auditUsername, auditIp) = GetAuditContext();

                var newSnapshot = new
                {
                    LoanAccountNo = loanAccount.LoanAccountNo,
                    BranchID = loanAccount.BranchID,
                    CustomerID = loanAccount.CustomerID,
                    MemberID = loanAccount.MemberID,
                    LoanRateID = loanAccount.LoanRateID,
                    PrincipalBalance = loanAccount.PrincipalBalance,
                    PurePrincipalBalance = loanAccount.PurePrincipalBalance,
                    CapitalizedInterestAmount = loanAccount.CapitalizedInterestAmount,
                    InterestBalance = loanAccount.InterestBalance,
                    OverdueInterestBalance = loanAccount.OverdueInterestBalance,
                    InterestProvisionBalance = loanAccount.InterestProvisionBalance,
                    InitialNpaClassification = loanAccount.InitialNpaClassification,
                    OpeningDate = loanAccount.OpeningDate,
                    SanctionedAmount = loanAccount.SanctionedAmount,
                    InterestRate = loanAccount.InterestRate,
                    InstallmentAmount = loanAccount.InstallmentAmount,
                    DurationMonths = loanAccount.DurationMonths,
                    SecurityValue = loanAccount.SecurityValue
                };

                var differences = new List<string>();
                if (oldSnapshot.PrincipalBalance != newSnapshot.PrincipalBalance)
                    differences.Add($"PrincipalBalance: ₹{oldSnapshot.PrincipalBalance:N2} -> ₹{newSnapshot.PrincipalBalance:N2}");
                if (oldSnapshot.PurePrincipalBalance != newSnapshot.PurePrincipalBalance)
                    differences.Add($"PurePrincipal: ₹{oldSnapshot.PurePrincipalBalance:N2} -> ₹{newSnapshot.PurePrincipalBalance:N2}");
                if (oldSnapshot.CapitalizedInterestAmount != newSnapshot.CapitalizedInterestAmount)
                    differences.Add($"CapInt: ₹{oldSnapshot.CapitalizedInterestAmount:N2} -> ₹{newSnapshot.CapitalizedInterestAmount:N2}");
                if (oldSnapshot.InterestBalance != newSnapshot.InterestBalance)
                    differences.Add($"InterestBalance: ₹{oldSnapshot.InterestBalance:N2} -> ₹{newSnapshot.InterestBalance:N2}");
                if (oldSnapshot.OverdueInterestBalance != newSnapshot.OverdueInterestBalance)
                    differences.Add($"OverdueInterest: ₹{oldSnapshot.OverdueInterestBalance:N2} -> ₹{newSnapshot.OverdueInterestBalance:N2}");
                if (oldSnapshot.InterestProvisionBalance != newSnapshot.InterestProvisionBalance)
                    differences.Add($"Provision: ₹{oldSnapshot.InterestProvisionBalance:N2} -> ₹{newSnapshot.InterestProvisionBalance:N2}");
                if (oldSnapshot.InitialNpaClassification != newSnapshot.InitialNpaClassification)
                    differences.Add($"NPA: '{oldSnapshot.InitialNpaClassification}' -> '{newSnapshot.InitialNpaClassification}'");
                if (oldSnapshot.OpeningDate != newSnapshot.OpeningDate)
                    differences.Add($"OpeningDate: {oldSnapshot.OpeningDate:yyyy-MM-dd} -> {newSnapshot.OpeningDate:yyyy-MM-dd}");
                if (oldSnapshot.SanctionedAmount != newSnapshot.SanctionedAmount)
                    differences.Add($"SanctionedAmount: ₹{oldSnapshot.SanctionedAmount:N2} -> ₹{newSnapshot.SanctionedAmount:N2}");
                if (oldSnapshot.InstallmentAmount != newSnapshot.InstallmentAmount)
                    differences.Add($"InstallmentAmount: ₹{oldSnapshot.InstallmentAmount:N2} -> ₹{newSnapshot.InstallmentAmount:N2}");

                string diffSummary = differences.Any() ? string.Join(", ", differences) : "No financial values changed (Re-saved)";

                var putAuditPayload = new
                {
                    Event = "LOAN_OPENING_BALANCE_UPDATED",
                    LoanAccountID = id,
                    LoanAccountNo = loanAccount.LoanAccountNo,
                    Operator = auditUsername,
                    IPAddress = auditIp,
                    Timestamp = DateTime.Now,
                    Changes = differences,
                    OldValues = oldSnapshot,
                    NewValues = newSnapshot
                };

                _context.AuditLogs.Add(new AuditLog
                {
                    UserID = auditUserId,
                    Username = auditUsername,
                    Action = "LOAN_OPENING_BALANCE_UPDATED",
                    EntityName = "LoanAccount",
                    EntityID = id.ToString(),
                    Timestamp = DateTime.Now,
                    IPAddress = auditIp,
                    Details = $"Loan Opening Balance Updated: A/C {loanAccount.LoanAccountNo}. Changes: [{diffSummary}]. Operator: {auditUsername} (IP: {auditIp}) | Payload: {System.Text.Json.JsonSerializer.Serialize(putAuditPayload)}"
                });
                await _context.SaveChangesAsync();

                // Synchronize Initial NPA Classification with LoanAccountNpaStatuses
                await EnsureInitialNpaStatusAsync(loanAccount, dto);

                // Auto-Sync Scheme General Ledger (GL) Opening Balance with Sub-Ledger for Trial Balance and Balance Sheet
                await SyncLoanSchemeGlOpeningBalanceAsync(loanAccount.LoanRateID);
                if (oldSnapshot.LoanRateID != loanAccount.LoanRateID)
                {
                    await SyncLoanSchemeGlOpeningBalanceAsync(oldSnapshot.LoanRateID);
                }

                await transaction.CommitAsync();
                return NoContent();
            }
            catch (DbUpdateException ex) when (ex.InnerException is Microsoft.Data.SqlClient.SqlException sqlEx && (sqlEx.Number == 2601 || sqlEx.Number == 2627))
            {
                await transaction.RollbackAsync();
                var (vUserId, vUsername, vIp) = GetAuditContext();
                _context.AuditLogs.Add(new AuditLog
                {
                    UserID = vUserId,
                    Username = vUsername,
                    Action = "LOAN_ACCOUNT_DUPLICATE_COLLISION",
                    EntityName = "LoanAccount",
                    Status = "Conflict",
                    Timestamp = DateTime.Now,
                    IPAddress = vIp,
                    Details = $"Concurrency collision in PutOpeningBalance: LoanAccountNo '{resolvedAccountNo}' already exists in Branch {dto.BranchID} for another account."
                });
                await _context.SaveChangesAsync();
                return Conflict(new { message = $"कर्ज खाते क्रमांक '{resolvedAccountNo}' आधीपासून अस्तित्वात आहे. कृपया वेगळा खाते क्रमांक प्रविष्ट करा." });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, "Internal server error: " + ex.Message + (ex.InnerException != null ? " | " + ex.InnerException.Message : ""));
            }
        }

        private async Task EnsureInitialNpaStatusAsync(LoanAccount loanAccount, LoanOpeningBalanceDto dto)
        {
            string rawCategory = (dto.InitialNpaClassification ?? "Standard").Trim();

            // 1. Normalize Category to standard IRAC values
            string category = rawCategory switch
            {
                "SubStandard" or "Sub-Standard" => "Sub-Standard",
                "Doubtful1" or "Doubtful-1" => "Doubtful-1",
                "Doubtful2" or "Doubtful-2" => "Doubtful-2",
                "Doubtful3" or "Doubtful-3" => "Doubtful-3",
                "Loss" => "Loss",
                _ => "Standard"
            };

            var existingStatus = await _context.LoanAccountNpaStatuses
                .FirstOrDefaultAsync(s => s.LoanAccountID == loanAccount.LoanAccountID);

            // If Category is Standard
            if (category == "Standard")
            {
                if (existingStatus != null)
                {
                    // If previously marked as NPA, revert to Standard Asset on edit
                    existingStatus.Category = "Standard";
                    existingStatus.OverdueDate = null;
                    existingStatus.OutOfOrderDate = null;
                    existingStatus.OutstandingBalance = loanAccount.PrincipalBalance + loanAccount.InterestBalance + loanAccount.OverdueInterestBalance;
                    existingStatus.ProvisionRequired = 0;
                    existingStatus.ProvisionHeld = loanAccount.InterestProvisionBalance;
                    existingStatus.AuditorRemarks = "Reverted to Standard Asset in Opening Balance Edit";
                    _context.Entry(existingStatus).State = EntityState.Modified;
                    await _context.SaveChangesAsync();

                    var (npaRevertUserId, npaRevertUsername, npaRevertIp) = GetAuditContext();
                    _context.AuditLogs.Add(new AuditLog
                    {
                        UserID = npaRevertUserId,
                        Username = npaRevertUsername,
                        Action = "NPA_STATUS_REVERTED_STANDARD",
                        EntityName = "LoanAccountNpaStatus",
                        EntityID = loanAccount.LoanAccountID.ToString(),
                        Timestamp = DateTime.Now,
                        IPAddress = npaRevertIp,
                        Details = $"Loan A/C {loanAccount.LoanAccountNo} status updated to 'Standard' in Opening Balance edit. Operator: {npaRevertUsername} (IP: {npaRevertIp})"
                    });
                    await _context.SaveChangesAsync();
                }
                return;
            }

            // 2. Ensure baseline NpaClassificationRun exists (Satisfies Foreign Key constraint FK_LoanAccountNpaStatuses_NpaClassificationRuns_LastClassificationRunId)
            var baselineRun = await _context.NpaClassificationRuns
                .FirstOrDefaultAsync(r => r.TriggeredBy == "System (Opening Balance)");

            if (baselineRun == null)
            {
                baselineRun = new NpaClassificationRun
                {
                    RunDate = dto.OpeningDate,
                    TriggeredBy = "System (Opening Balance)",
                    RecordsProcessed = 1,
                    Status = "Success",
                    Remarks = "Baseline run for Opening Balance initial asset classifications"
                };
                _context.NpaClassificationRuns.Add(baselineRun);
                await _context.SaveChangesAsync();
            }

            // 3. Compute statutory OverdueDate respecting configured ConcessionPeriodDays so subsequent NPA runs preserve classification
            DateTime asOfDate = dto.OpeningDate;
            string fy = Services.NpaEngineService.GetFinancialYearStatic(asOfDate);
            var npaConfig = await _context.NpaConfigs.AsNoTracking().FirstOrDefaultAsync(c => c.FinancialYear == fy);
            int concessionDays = npaConfig?.ConcessionPeriodDays > 0 ? npaConfig.ConcessionPeriodDays : 180;

            DateTime overdueDate = Services.NpaEngineService.DeriveStatutoryOverdueDate(asOfDate, category, concessionDays);

            // 4. Outstanding balance & Principal-only BDDR provisioning (100% OIR held separately on receivable interest)
            decimal totalOutstanding = loanAccount.PrincipalBalance + loanAccount.InterestBalance + loanAccount.OverdueInterestBalance;
            decimal principalForProvision = Math.Max(0m, loanAccount.PrincipalBalance);
            decimal compliantCollateral = loanAccount.SecurityValue;
            decimal securedPrincipal = Math.Min(principalForProvision, compliantCollateral);
            decimal unsecuredPrincipal = Math.Max(0m, principalForProvision - securedPrincipal);

            string securityType = "Unsecured";
            if (securedPrincipal > 0m && unsecuredPrincipal > 0m) securityType = "Mixed";
            else if (securedPrincipal > 0m) securityType = "Secured";

            // 5. Statutory Provision Calculation using unified FY Slabs
            var fySlabs = await _context.NpaProvisionSlabs.AsNoTracking().Where(s => s.FinancialYear == fy).ToListAsync();
            if (!fySlabs.Any())
            {
                fySlabs = Services.NpaEngineService.BuildDefaultSlabsForFy(fy);
            }
            var (securedPercent, unsecuredPercent) = Services.NpaEngineService.ResolveSlabPercentages(category, fySlabs);

            decimal provisionRequired = Math.Round((securedPrincipal * securedPercent / 100m) + (unsecuredPrincipal * unsecuredPercent / 100m), 2);
            decimal provisionHeld = loanAccount.InterestProvisionBalance;

            // 6. Insert or update LoanAccountNpaStatus record
            if (existingStatus != null)
            {
                existingStatus.AsOfDate = asOfDate;
                existingStatus.OverdueDate = overdueDate;
                existingStatus.Category = category;
                existingStatus.SecurityType = securityType;
                existingStatus.OutstandingBalance = totalOutstanding;
                existingStatus.CompliantCollateralValue = compliantCollateral;
                existingStatus.ProvisionRequired = provisionRequired;
                existingStatus.ProvisionHeld = provisionHeld;
                existingStatus.IsAutoClassified = false;
                existingStatus.LastClassificationRunId = baselineRun.NpaClassificationRunID;
                existingStatus.AuditorRemarks = $"Initial Opening Balance Classification: {category}";
                _context.Entry(existingStatus).State = EntityState.Modified;
            }
            else
            {
                var npaStatus = new LoanAccountNpaStatus
                {
                    LoanAccountID = loanAccount.LoanAccountID,
                    AsOfDate = asOfDate,
                    OverdueDate = overdueDate,
                    Category = category,
                    SecurityType = securityType,
                    OutstandingBalance = totalOutstanding,
                    CompliantCollateralValue = compliantCollateral,
                    ProvisionRequired = provisionRequired,
                    ProvisionHeld = provisionHeld,
                    IsAutoClassified = false,
                    LastClassificationRunId = baselineRun.NpaClassificationRunID,
                    AuditorRemarks = $"Initial Opening Balance Classification: {category}"
                };
                _context.LoanAccountNpaStatuses.Add(npaStatus);
            }

            await _context.SaveChangesAsync();

            // 7. Forensic Audit Logging for NPA Classification
            var (npaAuditUserId, npaAuditUsername, npaAuditIp) = GetAuditContext();
            _context.AuditLogs.Add(new AuditLog
            {
                UserID = npaAuditUserId,
                Username = npaAuditUsername,
                Action = "NPA_INITIAL_STATUS_RECORDED",
                EntityName = "LoanAccountNpaStatus",
                EntityID = loanAccount.LoanAccountID.ToString(),
                Timestamp = DateTime.Now,
                IPAddress = npaAuditIp,
                Details = $"Initial NPA Status Synchronized: A/C {loanAccount.LoanAccountNo} classified as '{category}'. OverdueDays: {(asOfDate - overdueDate).Days}, Outstanding: ₹{totalOutstanding:N2}, ProvReq: ₹{provisionRequired:N2}, ProvHeld: ₹{provisionHeld:N2}. Operator: {npaAuditUsername} (IP: {npaAuditIp})"
            });
            await _context.SaveChangesAsync();
        }

        private (int UserId, string Username, string IpAddress) GetAuditContext()
        {
            int userId = 1;
            string username = "System";

            var userClaim = User.FindFirst(ClaimTypes.NameIdentifier) ?? User.FindFirst("UserID") ?? User.FindFirst("sub");
            if (userClaim != null && int.TryParse(userClaim.Value, out int uid)) userId = uid;

            var nameClaim = User.FindFirst(ClaimTypes.Name) ?? User.FindFirst("Username");
            if (nameClaim != null && !string.IsNullOrWhiteSpace(nameClaim.Value)) username = nameClaim.Value;
            else if (!string.IsNullOrWhiteSpace(User.Identity?.Name)) username = User.Identity.Name;

            string ipAddress = HttpContext.Connection.RemoteIpAddress?.ToString() ?? "127.0.0.1";
            if (HttpContext.Request.Headers.TryGetValue("X-Forwarded-For", out var forwardedFor) && !string.IsNullOrWhiteSpace(forwardedFor))
            {
                ipAddress = forwardedFor.ToString().Split(',')[0].Trim();
            }

            return (userId, username, ipAddress);
        }

        private static DateTime SafeAddMonths(DateTime date, int months)
        {
            if (months == 0) return date;
            int maxAdd = ((DateTime.MaxValue.Year - date.Year) * 12) + (12 - date.Month);
            int minAdd = -(((date.Year - DateTime.MinValue.Year) * 12) + (date.Month - 1));
            int clamped = Math.Clamp(months, minAdd, maxAdd);
            return date.AddMonths(clamped);
        }

        private async Task<string?> ValidateOpeningBalanceDtoAsync(LoanOpeningBalanceDto dto)
        {
            // 1. Basic entity references
            if (dto.BranchID <= 0)
                return "अवैध शाखा (Invalid Branch ID).";

            if ((!dto.CustomerID.HasValue || dto.CustomerID.Value <= 0) && (!dto.MemberID.HasValue || dto.MemberID.Value <= 0))
                return "कर्जदार ग्राहक (Customer) किंवा सभासद (Member) निवडणे अनिवार्य आहे.";

            if (dto.LoanRateID <= 0)
                return "कर्ज योजना (Loan Scheme / Rate ID) निवडणे अनिवार्य आहे.";

            // 2. Numerical non-negative & strictly positive checks
            if (dto.SanctionedAmount <= 0)
                return "कर्ज मंजूर रक्कम (Sanctioned Amount) ₹ ० पेक्षा जास्त असणे बंधनकारक आहे.";

            if (dto.DisbursedAmount.HasValue && dto.DisbursedAmount.Value < 0)
                return "कर्ज वाटप रक्कम (Disbursed Amount) उणे (Negative) असू शकत नाही.";

            if (dto.DisbursedAmount.HasValue && dto.DisbursedAmount.Value > dto.SanctionedAmount)
                return $"कर्ज वाटप रक्कम (₹ {dto.DisbursedAmount.Value:N2}) मंजूर रकमेपेक्षा (₹ {dto.SanctionedAmount:N2}) जास्त असू शकत नाही.";

            if (dto.PrincipalBalance < 0)
                return "मुद्दल बाकी (Principal Balance) उणे (Negative) असू शकत नाही.";

            if (dto.PurePrincipalBalance < 0)
                return "शुद्ध मुद्दल बाकी (Pure Principal Balance) उणे (Negative) असू शकत नाही.";

            if (dto.CapitalizedInterestAmount < 0)
                return "मुद्दलात समाविष्ट व्याज (Capitalized Interest Amount) उणे (Negative) असू शकत नाही.";

            // CBS Prudential Rule: Pure principal disbursed cannot exceed actual disbursed amount
            decimal effectivePurePrincipal = dto.PurePrincipalBalance > 0 
                ? dto.PurePrincipalBalance 
                : (dto.CapitalizedInterestAmount > 0 ? (dto.PrincipalBalance - dto.CapitalizedInterestAmount) : dto.PrincipalBalance);

            decimal actualDisbursed = (dto.DisbursedAmount.HasValue && dto.DisbursedAmount.Value > 0)
                ? dto.DisbursedAmount.Value
                : dto.SanctionedAmount;

            if (effectivePurePrincipal > actualDisbursed)
            {
                return $"शुद्ध मुद्दल बाकी (₹ {effectivePurePrincipal:N2}) वाटप रकमेपेक्षा (₹ {actualDisbursed:N2}) जास्त असू शकत नाही.";
            }

            // If no capitalized interest is reported, total principal balance cannot exceed actual disbursed amount
            if (dto.CapitalizedInterestAmount <= 0 && dto.PrincipalBalance > actualDisbursed)
            {
                return $"मुद्दल बाकी (₹ {dto.PrincipalBalance:N2}) वाटप रकमेपेक्षा (₹ {actualDisbursed:N2}) जास्त असू शकत नाही. जर मुद्दलात व्याज समाविष्ट असेल तर कृपया 'मुद्दलात समाविष्ट व्याज' रकान्यात नोंद करा.";
            }

            if (dto.InterestBalance < 0)
                return "चालू येणे व्याज शिल्लक (Interest Balance) उणे (Negative) असू शकत नाही.";

            if (dto.OverdueInterestBalance < 0)
                return "थकीत व्याज शिल्लक (Overdue Interest Balance) उणे (Negative) असू शकत नाही.";

            if (dto.InterestProvisionBalance < 0)
                return "व्याज तरतूद शिल्लक (Interest Provision Balance) उणे (Negative) असू शकत नाही.";

            if (dto.InterestRate < 0 || dto.InterestRate > 100)
                return "व्याज दर (Interest Rate) ०% ते १००% दरम्यान असणे आवश्यक आहे.";

            if (dto.DurationMonths <= 0)
                return "कर्ज कालावधी (Duration Months) ० पेक्षा जास्त असणे आवश्यक आहे.";

            if (dto.DurationMonths > 600)
                return $"कर्ज कालावधी ({dto.DurationMonths} महिने) अवैध आहे. कृपया १ ते ६०० महिन्यांदरम्यान वैध कालावधी द्या.";

            if (dto.NoOfInstallments < 0 || dto.NoOfInstallments > 1200)
                return $"हप्त्यांची संख्या ({dto.NoOfInstallments}) अवैध आहे. कृपया ० ते १२०० दरम्यान वैध संख्या द्या.";

            if (dto.OpeningDate.Year < 1900 || dto.OpeningDate.Year > 2100)
                return $"आरंभिक शिल्लक दिनांक वर्ष ({dto.OpeningDate.Year}) अवैध आहे (1900–2100 दरम्यान असावे).";

            if (dto.LoanDisbursementDate.HasValue && (dto.LoanDisbursementDate.Value.Year < 1900 || dto.LoanDisbursementDate.Value.Year > 2100))
                return $"कर्ज वाटप दिनांक वर्ष ({dto.LoanDisbursementDate.Value.Year}) अवैध आहे (1900–2100 दरम्यान असावे).";

            if (dto.FirstInstallmentDate.HasValue && (dto.FirstInstallmentDate.Value.Year < 1900 || dto.FirstInstallmentDate.Value.Year > 2100))
                return $"पहिला हप्ता दिनांक वर्ष ({dto.FirstInstallmentDate.Value.Year}) अवैध आहे (1900–2100 दरम्यान असावे).";

            if (dto.MaturityDate.HasValue && (dto.MaturityDate.Value.Year < 1900 || dto.MaturityDate.Value.Year > 2100))
                return $"अंतिम मुदत दिनांक वर्ष ({dto.MaturityDate.Value.Year}) अवैध आहे (1900–2100 दरम्यान असावे).";

            if (dto.LastInstallmentPaidDate.HasValue && (dto.LastInstallmentPaidDate.Value.Year < 1900 || dto.LastInstallmentPaidDate.Value.Year > 2100))
                return $"शेवटचा हप्ता भरल्याचा दिनांक वर्ष ({dto.LastInstallmentPaidDate.Value.Year}) अवैध आहे (1900–2100 दरम्यान असावे).";

            if (dto.InstallmentAmount < 0)
                return "हप्ता रक्कम (Installment Amount) उणे (Negative) असू शकत नाही.";

            if (dto.SecurityValue < 0)
                return "तारण मूल्य (Security Value) उणे (Negative) असू शकत नाही.";

            // 3. Cut-off Date boundary enforcement
            var firstFy = await _context.FinancialYears.OrderBy(f => f.StartDate).FirstOrDefaultAsync();
            DateTime cutoffDate = firstFy != null ? firstFy.StartDate.AddDays(-1).Date : DateTime.Today;

            if (dto.OpeningDate.Date > cutoffDate.Date)
                return $"आरंभिक शिल्लक दिनांक ({dto.OpeningDate:dd/MM/yyyy}) कट-ऑफ दिनांकाच्या ({cutoffDate:dd/MM/yyyy}) नंतरचा असू शकत नाही.";

            if (dto.LoanDisbursementDate.HasValue && dto.LoanDisbursementDate.Value.Date > cutoffDate.Date)
                return $"कर्ज वाटप दिनांक ({dto.LoanDisbursementDate.Value:dd/MM/yyyy}) कट-ऑफ दिनांकाच्या ({cutoffDate:dd/MM/yyyy}) नंतरचा असू शकत नाही.";

            if (dto.LastInstallmentPaidDate.HasValue && dto.LastInstallmentPaidDate.Value.Date > cutoffDate.Date)
                return $"शेवटचा हप्ता भरल्याचा दिनांक ({dto.LastInstallmentPaidDate.Value:dd/MM/yyyy}) कट-ऑफ दिनांकाच्या ({cutoffDate:dd/MM/yyyy}) नंतरचा असू शकत नाही.";

            if (dto.LoanDisbursementDate.HasValue && dto.LoanDisbursementDate.Value.Date > dto.OpeningDate.Date)
                return $"कर्ज वाटप दिनांक ({dto.LoanDisbursementDate.Value:dd/MM/yyyy}) आरंभिक शिल्लक दिनांकाच्या ({dto.OpeningDate:dd/MM/yyyy}) नंतरचा असू शकत नाही.";

            // 4. LoanAccountNo uniqueness enforcement
            string cleanAccountNo = (dto.LoanAccountNo ?? "").Trim();
            if (cleanAccountNo.StartsWith("{") && cleanAccountNo.Contains("AccountNo"))
            {
                try
                {
                    using var doc = System.Text.Json.JsonDocument.Parse(cleanAccountNo);
                    if (doc.RootElement.TryGetProperty("accountNo", out var pAcc) && !string.IsNullOrWhiteSpace(pAcc.GetString()))
                        cleanAccountNo = pAcc.GetString()!.Trim();
                    else if (doc.RootElement.TryGetProperty("nextAccountNo", out var pNext) && !string.IsNullOrWhiteSpace(pNext.GetString()))
                        cleanAccountNo = pNext.GetString()!.Trim();
                    else if (doc.RootElement.TryGetProperty("formattedAccountNo", out var pForm) && !string.IsNullOrWhiteSpace(pForm.GetString()))
                        cleanAccountNo = pForm.GetString()!.Trim();
                }
                catch { }
            }
            cleanAccountNo = cleanAccountNo.Replace("\"", "").Replace("{", "").Replace("}", "").Trim();

            if (!string.IsNullOrWhiteSpace(cleanAccountNo))
            {
                int? excludeId = dto.LoanOpeningBalanceID > 0 ? dto.LoanOpeningBalanceID : null;
                if (await IsLoanAccountNoDuplicateAsync(dto.BranchID, cleanAccountNo, excludeId))
                {
                    return $"कर्ज खाते क्रमांक '{cleanAccountNo}' आधीपासून शाखा क्र. {dto.BranchID} मध्ये अस्तित्वात आहे. कृपया वेगळा खाते क्रमांक प्रविष्ट करा.";
                }
            }

            // 4.1 LegacyAccountNumber uniqueness per loan scheme enforcement
            string cleanLegacyAccountNo = (dto.LegacyAccountNumber ?? "").Trim();
            if (!string.IsNullOrWhiteSpace(cleanLegacyAccountNo))
            {
                int? excludeId = dto.LoanOpeningBalanceID > 0 ? dto.LoanOpeningBalanceID : null;
                var duplicateLegacyQuery = _context.LoanAccounts.AsNoTracking().Where(l => 
                    l.BranchID == dto.BranchID &&
                    l.LoanRateID == dto.LoanRateID && 
                    l.LegacyAccountNumber != null && 
                    l.LegacyAccountNumber.Trim() == cleanLegacyAccountNo);

                if (excludeId.HasValue && excludeId.Value > 0)
                {
                    duplicateLegacyQuery = duplicateLegacyQuery.Where(l => l.LoanAccountID != excludeId.Value);
                }

                var dupLoan = await duplicateLegacyQuery
                    .Select(l => new { 
                        l.LoanAccountNo, 
                        l.LegacyAccountNumber, 
                        CustomerName = l.Customer != null ? (l.Customer.FirstName + " " + (l.Customer.LastName ?? "")) : "" 
                    })
                    .FirstOrDefaultAsync();

                if (dupLoan != null)
                {
                    var scheme = await _context.LoanRates.FindAsync(dto.LoanRateID);
                    string schemeName = scheme != null ? $"{scheme.LoanType} ({scheme.ShortName ?? scheme.LoanCode})" : $"योजना क्र. {dto.LoanRateID}";
                    string custInfo = !string.IsNullOrWhiteSpace(dupLoan.CustomerName) ? $"({dupLoan.CustomerName.Trim()})" : "";
                    return $"जुना कर्ज खाते क्र. '{cleanLegacyAccountNo}' हा '{schemeName}' या कर्ज योजनेमध्ये आधीच खाते क्र. {dupLoan.LoanAccountNo} {custInfo} साठी नोंदवलेला आहे! एकाच कर्ज योजनेमध्ये जुना खाते क्र. डबल घेता येत नाही.";
                }
            }

            return null; // सर्व अटी वैध आहेत
        }

        private async Task<bool> IsLoanAccountNoDuplicateAsync(int branchId, string? accountNo, int? excludeLoanAccountId = null)
        {
            if (string.IsNullOrWhiteSpace(accountNo)) return false;
            string clean = accountNo.Trim();

            var query = _context.LoanAccounts.AsNoTracking().Where(l => l.BranchID == branchId && l.LoanAccountNo == clean);
            if (excludeLoanAccountId.HasValue && excludeLoanAccountId.Value > 0)
            {
                query = query.Where(l => l.LoanAccountID != excludeLoanAccountId.Value);
            }

            return await query.AnyAsync();
        }

        private async Task<string> ResolveValidLoanAccountNo(int branchId, int loanRateId, string? inputAccountNo)
        {
            string clean = (inputAccountNo ?? "").Trim();
            if (clean.StartsWith("{") && clean.Contains("AccountNo"))
            {
                try
                {
                    using var doc = System.Text.Json.JsonDocument.Parse(clean);
                    if (doc.RootElement.TryGetProperty("accountNo", out var pAcc) && !string.IsNullOrWhiteSpace(pAcc.GetString()))
                        clean = pAcc.GetString()!.Trim();
                    else if (doc.RootElement.TryGetProperty("nextAccountNo", out var pNext) && !string.IsNullOrWhiteSpace(pNext.GetString()))
                        clean = pNext.GetString()!.Trim();
                    else if (doc.RootElement.TryGetProperty("formattedAccountNo", out var pForm) && !string.IsNullOrWhiteSpace(pForm.GetString()))
                        clean = pForm.GetString()!.Trim();
                }
                catch { }
            }

            clean = clean.Replace("\"", "").Replace("{", "").Replace("}", "").Trim();

            if (string.IsNullOrWhiteSpace(clean))
            {
                int schemeCodeNum = 201;
                if (loanRateId > 0)
                {
                    var lr = await _context.LoanRates.FindAsync(loanRateId);
                    if (lr != null && !string.IsNullOrWhiteSpace(lr.LoanCode))
                    {
                        var sDigits = new string(lr.LoanCode.Where(char.IsDigit).ToArray());
                        if (int.TryParse(sDigits, out int parsed) && parsed > 0)
                            schemeCodeNum = parsed < 100 ? 200 + parsed : parsed;
                        else
                            schemeCodeNum = 200 + lr.LoanRateID;
                    }
                    else if (lr != null)
                    {
                        schemeCodeNum = 200 + lr.LoanRateID;
                    }
                }

                var existingLoanAccs = await _context.LoanAccounts
                    .Where(a => a.BranchID == branchId && a.LoanAccountNo != null)
                    .Select(l => l.LoanAccountNo!)
                    .ToListAsync();
                int nextSeq = existingLoanAccs.Count + 1;
                clean = Helpers.AccountNumberHelper.Generate14DigitAccountNo(branchId, schemeCodeNum, nextSeq);
                while (existingLoanAccs.Contains(clean) || await _context.LoanAccounts.AnyAsync(l => l.BranchID == branchId && l.LoanAccountNo == clean))
                {
                    nextSeq++;
                    clean = Helpers.AccountNumberHelper.Generate14DigitAccountNo(branchId, schemeCodeNum, nextSeq);
                }
            }

            return clean;
        }

        // GET: api/LoanAccounts/GlReconciliationSummary?branchId=1&loanRateId=0
        [HttpGet("GlReconciliationSummary")]
        public async Task<ActionResult<LoanGlReconciliationResponseDto>> GetGlReconciliationSummary([FromQuery] int branchId = 1, [FromQuery] int? loanRateId = 0)
        {
            try
            {
                if (await _context.LoanAccounts.AsNoTracking().AnyAsync(l => l.IsOpeningBalance && l.OpeningPrincipalBalance == null))
                {
                    await Helpers.LoanOpeningQueryHelper.BackfillMissingOpeningSnapshotsAsync(_context);
                }

                int targetLoanRateId = loanRateId ?? 0;
                int? effBranchId = branchId > 0 ? branchId : null;
                var allRates = await _context.LoanRates.AsNoTracking().ToListAsync();

                // Get all opening balance accounts for this branch (or all branches when branchId <= 0)
                IQueryable<LoanAccount> obQuery = _context.LoanAccounts.AsNoTracking().Where(l => l.IsOpeningBalance);
                if (effBranchId.HasValue)
                    obQuery = obQuery.Where(l => l.BranchID == effBranchId.Value);
                var allOpeningAccounts = await obQuery.ToListAsync();

                // Resolve all Principal & Receivable Interest ledger IDs via SSOT (including unmapped Asset Loan/Overdue-Interest ledgers)
                var allPrinLedgerIds = await Helpers.LoanOpeningQueryHelper.ResolveLoanPrincipalLedgerIdsAsync(_context);
                var allIntLedgerIds = await Helpers.LoanOpeningQueryHelper.ResolveLoanReceivableInterestLedgerIdsAsync(_context);
                var ledgerIds = allPrinLedgerIds
                    .Union(allIntLedgerIds)
                    .Union(allRates.Select(r => r.LoanLedgerID).Where(id => id.HasValue).Select(id => id!.Value))
                    .Union(allRates.Select(r => r.ReceivableInterestLedgerID).Where(id => id.HasValue).Select(id => id!.Value))
                    .Distinct()
                    .ToList();

                var ledgers = await _context.Ledgers.AsNoTracking()
                    .Where(l => ledgerIds.Contains(l.LedgerID))
                    .ToDictionaryAsync(l => l.LedgerID, l => l);

                var obMap = await Helpers.BranchLedgerBalanceHelper.GetOpeningBalanceMapAsync(_context, effBranchId);

                var schemeSummaries = new List<LoanGlReconciliationDto>();

                foreach (var rate in allRates)
                {
                    var rateAccounts = allOpeningAccounts.Where(a => a.LoanRateID == rate.LoanRateID).ToList();

                    Ledger? loanLedger = rate.LoanLedgerID.HasValue && ledgers.TryGetValue(rate.LoanLedgerID.Value, out var ll) ? ll : null;
                    Ledger? intLedger = rate.ReceivableInterestLedgerID.HasValue && ledgers.TryGetValue(rate.ReceivableInterestLedgerID.Value, out var il) ? il : null;

                    decimal loanNetDr = loanLedger != null && obMap.TryGetValue(loanLedger.LedgerID, out var lOb)
                        ? (lOb.Dr - lOb.Cr)
                        : 0m;
                    decimal glOpening = Math.Abs(loanNetDr);
                    string glBalanceType = loanNetDr >= 0m ? "Dr" : "Cr";
                    decimal slPrincipal = rateAccounts.Sum(a => Helpers.LoanOpeningQueryHelper.GetImmutableOpeningPrincipal(a));
                    decimal slPure = rateAccounts.Sum(a => Helpers.LoanOpeningQueryHelper.GetImmutableOpeningPurePrincipal(a));
                    decimal slCap = rateAccounts.Sum(a => Helpers.LoanOpeningQueryHelper.GetImmutableOpeningCapitalizedInterest(a));
                    int count = rateAccounts.Count;

                    decimal diff = loanNetDr - slPrincipal;
                    string status;
                    string msg;

                    if (loanLedger == null)
                    {
                        status = "NoLedger";
                        msg = "या कर्ज योजनेला खतावणी (GL) लेजर जोडलेले नाही!";
                    }
                    else if (Math.Abs(diff) < 0.01m)
                    {
                        status = "Reconciled";
                        msg = "खतावणी व उप-खाती तंतोतंत जुळली आहेत (100% Reconciled). तेरीज पत्रक संतुलित राहील.";
                    }
                    else if (diff > 0)
                    {
                        status = "Pending";
                        msg = $"खतावणीत शिल्लक जास्त आहे. अजून ₹ {diff:N2} मुद्दलाची उप-खाती नोंदवणे बाकी आहे.";
                    }
                    else
                    {
                        status = "Excess";
                        msg = $"अति-नोंदणी! नोंदवलेली उप-खाती बेरीज खतावणीपेक्षा ₹ {Math.Abs(diff):N2} ने जास्त झाली आहे.";
                    }

                    // Interest
                    decimal intNetDr = intLedger != null && obMap.TryGetValue(intLedger.LedgerID, out var iOb)
                        ? (iOb.Dr - iOb.Cr)
                        : 0m;
                    decimal glIntOpening = Math.Abs(intNetDr);
                    decimal slIntTotal = rateAccounts.Sum(a =>
                        Helpers.LoanOpeningQueryHelper.GetImmutableOpeningInterest(a) +
                        Helpers.LoanOpeningQueryHelper.GetImmutableOpeningOverdueInterest(a));
                    decimal intDiff = intNetDr - slIntTotal;
                    string intStatus = intLedger == null ? "NoLedger" : (Math.Abs(intDiff) < 0.01m ? "Reconciled" : (intDiff > 0 ? "Pending" : "Excess"));

                    schemeSummaries.Add(new LoanGlReconciliationDto
                    {
                        BranchID = branchId,
                        LoanRateID = rate.LoanRateID,
                        SchemeName = rate.LoanType,
                        LoanCode = rate.LoanCode,
                        LoanLedgerID = rate.LoanLedgerID,
                        LoanLedgerName = loanLedger?.LedgerName ?? "लेजर जोडलेले नाही",
                        GlPrincipalOpeningBalance = glOpening,
                        GlOpeningBalanceType = glBalanceType,
                        SlTotalPrincipalBalance = slPrincipal,
                        SlTotalPurePrincipal = slPure,
                        SlTotalCapitalizedInterest = slCap,
                        TotalAccountsCount = count,
                        PrincipalDifference = diff,
                        PrincipalStatus = status,
                        StatusMessage = msg,
                        ReceivableInterestLedgerID = rate.ReceivableInterestLedgerID,
                        ReceivableInterestLedgerName = intLedger?.LedgerName ?? "लेजर जोडलेले नाही",
                        GlInterestOpeningBalance = glIntOpening,
                        SlTotalInterestBalance = slIntTotal,
                        InterestDifference = intDiff,
                        InterestStatus = intStatus
                    });
                }

                // If specific loanRateId requested
                LoanGlReconciliationDto currentSummary;
                if (targetLoanRateId > 0)
                {
                    currentSummary = schemeSummaries.FirstOrDefault(s => s.LoanRateID == targetLoanRateId)
                        ?? new LoanGlReconciliationDto
                        {
                            BranchID = branchId,
                            LoanRateID = targetLoanRateId,
                            SchemeName = "निवडलेली योजना सापडली नाही",
                            StatusMessage = "योजना उपलब्ध नाही",
                            PrincipalStatus = "NoLedger"
                        };
                }
                else
                {
                    // Overall branch aggregate across all resolved Loan Principal & Receivable Interest ledgers (SSOT)
                    decimal totalGl = Math.Round(
                        allPrinLedgerIds.Sum(id => obMap.TryGetValue(id, out var lOb) ? (lOb.Dr - lOb.Cr) : 0m),
                        2, MidpointRounding.AwayFromZero);
                    decimal totalSl = Math.Round(
                        allOpeningAccounts.Sum(a => Helpers.LoanOpeningQueryHelper.GetImmutableOpeningPrincipal(a)),
                        2, MidpointRounding.AwayFromZero);
                    decimal totalPure = Math.Round(
                        allOpeningAccounts.Sum(a => Helpers.LoanOpeningQueryHelper.GetImmutableOpeningPurePrincipal(a)),
                        2, MidpointRounding.AwayFromZero);
                    decimal totalCap = Math.Round(
                        allOpeningAccounts.Sum(a => Helpers.LoanOpeningQueryHelper.GetImmutableOpeningCapitalizedInterest(a)),
                        2, MidpointRounding.AwayFromZero);
                    int totalCount = allOpeningAccounts.Count;
                    decimal totalDiff = Math.Round(totalGl - totalSl, 2, MidpointRounding.AwayFromZero);

                    string overallStatus = Math.Abs(totalDiff) < 0.01m ? "Reconciled" : (totalDiff > 0 ? "Pending" : "Excess");
                    string overallMsg = Math.Abs(totalDiff) < 0.01m
                        ? "संस्थेच्या सर्व कर्ज योजनांचा खतावणी व उप-खाती मेळ तंतोतंत जुळला आहे (100% Reconciled)."
                        : (totalDiff > 0
                            ? $"संस्थेच्या खतावणीनुसार एकूण ₹ {totalDiff:N2} शिल्लक अजून नोंदवणे बाकी आहे."
                            : $"संस्थेच्या उप-खात्यांची बेरीज खतावणीपेक्षा ₹ {Math.Abs(totalDiff):N2} ने जास्त झाली आहे!");

                    decimal totalGlInt = Math.Round(
                        allIntLedgerIds.Sum(id => obMap.TryGetValue(id, out var iOb) ? (iOb.Dr - iOb.Cr) : 0m),
                        2, MidpointRounding.AwayFromZero);
                    decimal totalSlInt = Math.Round(
                        allOpeningAccounts.Sum(a =>
                            Helpers.LoanOpeningQueryHelper.GetImmutableOpeningInterest(a) +
                            Helpers.LoanOpeningQueryHelper.GetImmutableOpeningOverdueInterest(a)),
                        2, MidpointRounding.AwayFromZero);
                    decimal totalIntDiff = Math.Round(totalGlInt - totalSlInt, 2, MidpointRounding.AwayFromZero);

                    currentSummary = new LoanGlReconciliationDto
                    {
                        BranchID = branchId,
                        LoanRateID = 0,
                        SchemeName = "सर्व कर्ज योजना (All Loan Schemes)",
                        LoanLedgerName = "सर्व कर्ज लेजर्स एकत्र",
                        GlPrincipalOpeningBalance = totalGl,
                        SlTotalPrincipalBalance = totalSl,
                        SlTotalPurePrincipal = totalPure,
                        SlTotalCapitalizedInterest = totalCap,
                        TotalAccountsCount = totalCount,
                        PrincipalDifference = totalDiff,
                        PrincipalStatus = overallStatus,
                        StatusMessage = overallMsg,
                        GlInterestOpeningBalance = totalGlInt,
                        SlTotalInterestBalance = totalSlInt,
                        InterestDifference = totalIntDiff,
                        InterestStatus = Math.Abs(totalIntDiff) < 0.01m ? "Reconciled" : (totalIntDiff > 0 ? "Pending" : "Excess")
                    };
                }

                return Ok(new LoanGlReconciliationResponseDto
                {
                    Summary = currentSummary,
                    Schemes = schemeSummaries.OrderBy(s => s.LoanCode).ToList()
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, "खतावणी जुळवणी माहिती मिळवताना त्रुटी आली: " + ex.Message);
            }
        }

        // POST: api/LoanAccounts/SyncAllGlOpeningBalances
        [HttpPost("SyncAllGlOpeningBalances")]
        public async Task<IActionResult> SyncAllGlOpeningBalances()
        {
            string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
            if (lockError != null) return Conflict(new { message = lockError });

            try
            {
                await Helpers.LoanOpeningQueryHelper.BackfillMissingOpeningSnapshotsAsync(_context);

                var rates = await _context.LoanRates.AsNoTracking().ToListAsync();
                int syncedCount = 0;
                foreach (var rate in rates)
                {
                    if ((rate.LoanLedgerID.HasValue && rate.LoanLedgerID.Value > 0) ||
                        (rate.ReceivableInterestLedgerID.HasValue && rate.ReceivableInterestLedgerID.Value > 0))
                    {
                        await SyncLoanSchemeGlOpeningBalanceAsync(rate.LoanRateID);
                        syncedCount++;
                    }
                }
                return Ok(new { message = $"सर्व कर्ज योजनांची मुख्य खतावणी (GL) आरंभिक शिल्लक तेरीज व ताळेबंदशी यशस्वीरित्या सिंक झाली आहे. (एकूण {syncedCount} योजना अद्यतनित)", syncedCount });
            }
            catch (Exception ex)
            {
                return StatusCode(500, "खतावणी सिंक करताना त्रुटी आली: " + ex.Message);
            }
        }

        private async Task SyncLoanSchemeGlOpeningBalanceAsync(int loanRateId)
        {
            try
            {
                var loanRate = await _context.LoanRates.FindAsync(loanRateId);
                if (loanRate == null) return;

                await Helpers.LoanOpeningQueryHelper.BackfillMissingOpeningSnapshotsAsync(_context);

                var allBranchIds = await _context.Branches.AsNoTracking().Select(b => b.BranchID).ToListAsync();
                if (allBranchIds.Count == 0) allBranchIds.Add(1);
                int initialFyId = await Helpers.BranchLedgerBalanceHelper.GetInitialFinancialYearIdAsync(_context);

                // 1. Sync Principal Loan Ledger per branch in BranchLedgerOpeningBalances
                if (loanRate.LoanLedgerID.HasValue && loanRate.LoanLedgerID.Value > 0 && initialFyId > 0)
                {
                    int loanLedgerId = loanRate.LoanLedgerID.Value;
                    var mappedRateIds = await _context.LoanRates
                        .Where(r => r.LoanLedgerID == loanLedgerId)
                        .Select(r => r.LoanRateID)
                        .ToListAsync();

                    foreach (int bId in allBranchIds)
                    {
                        decimal totalPrincipal = await _context.LoanAccounts
                            .Where(a => a.BranchID == bId && mappedRateIds.Contains(a.LoanRateID) && a.IsOpeningBalance)
                            .SumAsync(a => a.OpeningPrincipalBalance ?? a.PrincipalBalance);

                        await Helpers.BranchLedgerBalanceHelper.SetBranchLedgerOpeningBalanceAsync(
                            _context, bId, loanLedgerId, totalPrincipal, "Dr", "कर्ज सुरुवातीची शिल्लक सिंक",
                            initialFyId, preserveManualWhenZero: totalPrincipal == 0m);
                    }
                }

                // 2. Sync Receivable Interest Ledger per branch in BranchLedgerOpeningBalances
                if (loanRate.ReceivableInterestLedgerID.HasValue && loanRate.ReceivableInterestLedgerID.Value > 0 && initialFyId > 0)
                {
                    int intLedgerId = loanRate.ReceivableInterestLedgerID.Value;
                    var intMappedRateIds = await _context.LoanRates
                        .Where(r => r.ReceivableInterestLedgerID == intLedgerId)
                        .Select(r => r.LoanRateID)
                        .ToListAsync();

                    foreach (int bId in allBranchIds)
                    {
                        decimal totalInterest = await _context.LoanAccounts
                            .Where(a => a.BranchID == bId && intMappedRateIds.Contains(a.LoanRateID) && a.IsOpeningBalance)
                            .SumAsync(a => (a.OpeningInterestBalance ?? a.InterestBalance) + (a.OpeningOverdueInterestBalance ?? a.OverdueInterestBalance));

                        await Helpers.BranchLedgerBalanceHelper.SetBranchLedgerOpeningBalanceAsync(
                            _context, bId, intLedgerId, totalInterest, "Dr", "कर्ज येणे व्याज सुरुवातीची शिल्लक सिंक",
                            initialFyId, preserveManualWhenZero: totalInterest == 0m);
                    }
                }

                await _context.SaveChangesAsync();
            }
            catch (Exception ex)
            {
                Console.WriteLine($"[WARNING] SyncLoanSchemeGlOpeningBalanceAsync error for LoanRateID {loanRateId}: {ex.Message}");
            }
        }

        // PUT: api/LoanAccounts/5
        [HttpPut("{id}")]
        public async Task<IActionResult> PutLoanAccount(int id, LoanAccount loanAccount)
        {
            if (id != loanAccount.LoanAccountID)
            {
                return BadRequest();
            }

            var existing = await _context.LoanAccounts.FindAsync(id);
            if (existing == null)
            {
                return NotFound();
            }

            var preservedRowVersion = existing.RowVersion;
            _context.Entry(existing).CurrentValues.SetValues(loanAccount);
            if (loanAccount.RowVersion != null && loanAccount.RowVersion.Length > 0)
            {
                _context.Entry(existing).OriginalValues[nameof(LoanAccount.RowVersion)] = loanAccount.RowVersion;
            }
            else
            {
                existing.RowVersion = preservedRowVersion;
                _context.Entry(existing).Property(x => x.RowVersion).IsModified = false;
            }

            try
            {
                await _context.SaveChangesAsync();
            }
            catch (DbUpdateConcurrencyException)
            {
                if (!LoanAccountExists(id))
                {
                    return NotFound();
                }
                else
                {
                    return Conflict(new { message = "कर्ज खात्यात समांतर बदल झाला आहे. कृपया पान रिफ्रेश करून पुन्हा प्रयत्न करा." });
                }
            }

            return NoContent();
        }

        private async Task PerformLoanAccountCascadeDeleteAsync(LoanAccount loanAccount, bool deferPostDeleteSync = false)
        {
            int id = loanAccount.LoanAccountID;

            bool hasLegalCase = await _context.Sec101CaseMasters.AnyAsync(c => c.LoanAccountId == id) ||
                                await _context.Sec101NoticeHistories.AnyAsync(n => n.LoanAccountId == id) ||
                                await _context.Sec101LegalExpenses.AnyAsync(e => e.LoanAccountId == id);
            if (hasLegalCase)
            {
                throw new InvalidOperationException("या कर्ज खात्यावर कलम १०१/९१ कायदेशीर नोटीस, खर्च किंवा खटला नोंदवलेला आहे. खाते डिलीट करण्यापूर्वी कायदेशीर नोंदी निकाली काढा.");
            }

            var disbVIds = await _context.LoanDisbursements
                .Where(d => d.LoanAccountID == id && d.VoucherID.HasValue && d.VoucherID.Value > 0)
                .Select(d => d.VoucherID!.Value)
                .ToListAsync();
            var colVIds = await _context.LoanCollections
                .Where(c => c.LoanAccountID == id && c.VoucherID.HasValue && c.VoucherID.Value > 0)
                .Select(c => c.VoucherID!.Value)
                .ToListAsync();
            var colHomeVIds = await _context.LoanCollections
                .Where(c => c.LoanAccountID == id && c.HomeBranchVoucherID.HasValue && c.HomeBranchVoucherID.Value > 0)
                .Select(c => c.HomeBranchVoucherID!.Value)
                .ToListAsync();
            var ovIntVIds = await _context.OverdueInterestLedgers
                .Where(o => o.LoanAccountID == id && o.VoucherID.HasValue && o.VoucherID.Value > 0)
                .Select(o => o.VoucherID!.Value)
                .ToListAsync();
            var ovRecVIds = await _context.OverdueRecoveryLedgers
                .Where(o => o.LoanAccountID == id && o.VoucherID.HasValue && o.VoucherID.Value > 0)
                .Select(o => o.VoucherID!.Value)
                .ToListAsync();
            var legVIds = await _context.Sec101LegalExpenses
                .Where(e => e.LoanAccountId == id && e.VoucherId.HasValue && e.VoucherId.Value > 0)
                .Select(e => e.VoucherId!.Value)
                .ToListAsync();

            var directLoanVoucherIds = disbVIds
                .Union(colVIds)
                .Union(colHomeVIds)
                .Union(ovIntVIds)
                .Union(ovRecVIds)
                .Union(legVIds)
                .Distinct()
                .ToList();

            var linkedLoanVouchers = new List<Voucher>();
            if (directLoanVoucherIds.Any())
            {
                linkedLoanVouchers = await _context.Vouchers
                    .Include(v => v.VoucherDetails)
                    .Where(v => directLoanVoucherIds.Contains(v.VoucherID) ||
                                (v.RelatedVoucherID.HasValue && directLoanVoucherIds.Contains(v.RelatedVoucherID.Value)))
                    .ToListAsync();

                var extraRelIds = linkedLoanVouchers
                    .Where(v => v.RelatedVoucherID.HasValue && !linkedLoanVouchers.Any(x => x.VoucherID == v.RelatedVoucherID.Value))
                    .Select(v => v.RelatedVoucherID!.Value)
                    .Distinct()
                    .ToList();
                if (extraRelIds.Any())
                {
                    var extraSibs = await _context.Vouchers
                        .Include(v => v.VoucherDetails)
                        .Where(v => extraRelIds.Contains(v.VoucherID))
                        .ToListAsync();
                    linkedLoanVouchers.AddRange(extraSibs);
                }

                bool hasApprovedOperationalVoucher = linkedLoanVouchers.Any(v =>
                    v.Status == "Approved" &&
                    !(loanAccount.IsOpeningBalance && v.VoucherDate.Date <= new DateTime(2026, 3, 31)));

                if (hasApprovedOperationalVoucher)
                {
                    throw new InvalidOperationException("या कर्ज खात्याशी संबंधित मंजूर (Approved) व्हाउचर्स अस्तित्वात आहेत. खाते डिलीट करण्यापूर्वी व्हाउचर पासिंगमधून संबंधित व्हाउचर्स अन-पास (Unpass) करा.");
                }
            }

            // Reverse Saving & Pigmy side-effects on pending collections and disbursements before removing rows
            var linkedLoanVoucherNos = linkedLoanVouchers
                .Where(v => !string.IsNullOrWhiteSpace(v.VoucherNo))
                .Select(v => v.VoucherNo)
                .Distinct()
                .ToList();

            if (linkedLoanVoucherNos.Any())
            {
                var linkedSavTxns = await _context.SavingTransactions
                    .Where(st => st.VoucherNo != null && linkedLoanVoucherNos.Contains(st.VoucherNo))
                    .ToListAsync();
                foreach (var st in linkedSavTxns)
                {
                    var savAcc = await _context.SavingAccountMasters.FindAsync(st.SavingAccountID);
                    if (savAcc != null)
                    {
                        if (st.TransactionType == "Deposit" || st.TransactionType == "Interest")
                            savAcc.CurrentBalance = Math.Max(0m, savAcc.CurrentBalance - st.Amount);
                        else
                            savAcc.CurrentBalance += st.Amount;
                        _context.Entry(savAcc).State = EntityState.Modified;
                    }
                    var pbs = await _context.SavingPassbooks.Where(p => p.TransactionID == st.TransactionID).ToListAsync();
                    if (pbs.Any()) _context.SavingPassbooks.RemoveRange(pbs);
                    _context.SavingTransactions.Remove(st);
                }
            }

            var pendingCollectionsWithSubLedger = await _context.LoanCollections
                .Include(c => c.Fees)
                .Where(c => c.LoanAccountID == id)
                .ToListAsync();
            foreach (var pc in pendingCollectionsWithSubLedger)
            {
                decimal colTotalDeducted = pc.TotalAmountReceived + (pc.Fees?.Sum(f => f.Amount) ?? 0m);
                if (pc.SourcePigmyAccountID.HasValue && pc.SourcePigmyAccountID.Value > 0)
                {
                    var pgAcc = await _context.PigmyAccounts.FindAsync(pc.SourcePigmyAccountID.Value);
                    if (pgAcc != null)
                    {
                        pgAcc.TotalDepositedAmount += colTotalDeducted;
                        if (pgAcc.TotalWithdrawnAmount >= colTotalDeducted) pgAcc.TotalWithdrawnAmount -= colTotalDeducted;
                        if (pc.PigmyTransferType == "CLOSURE" && pgAcc.Status == "Closed") pgAcc.Status = "Active";
                        _context.Entry(pgAcc).State = EntityState.Modified;

                        if (!string.IsNullOrEmpty(pc.ReceiptNo))
                        {
                            var pgTxs = await _context.PigmyTransactions
                                .Where(pt => pt.PigmyAccountID == pgAcc.PigmyAccountID &&
                                             (pt.ReferenceId == pc.ReceiptNo || pt.Narration.Contains(pc.ReceiptNo)))
                                .ToListAsync();
                            if (pgTxs.Any()) _context.PigmyTransactions.RemoveRange(pgTxs);
                        }
                    }
                }
                else if ((pc.PaymentMode == "Saving Transfer" || pc.PaymentMode == "Saving") && !string.IsNullOrEmpty(pc.ReceiptNo))
                {
                    SavingAccountMaster? savAcc = pc.SourceSavingAccountID.HasValue && pc.SourceSavingAccountID.Value > 0
                        ? await _context.SavingAccountMasters.FindAsync(pc.SourceSavingAccountID.Value)
                        : (!string.IsNullOrEmpty(pc.TransferFromSavingAccountNo)
                            ? await _context.SavingAccountMasters.FirstOrDefaultAsync(s => s.AccountNo == pc.TransferFromSavingAccountNo)
                            : null);
                    if (savAcc != null)
                    {
                        var fallbackSavTxns = await _context.SavingTransactions
                            .Where(st => st.SavingAccountID == savAcc.SavingAccountID &&
                                         (st.VoucherNo == null || !linkedLoanVoucherNos.Contains(st.VoucherNo)) &&
                                         st.Narration != null && st.Narration.Contains(pc.ReceiptNo))
                            .ToListAsync();
                        foreach (var fst in fallbackSavTxns)
                        {
                            savAcc.CurrentBalance += fst.Amount;
                            _context.Entry(savAcc).State = EntityState.Modified;
                            var pbs = await _context.SavingPassbooks.Where(p => p.TransactionID == fst.TransactionID).ToListAsync();
                            if (pbs.Any()) _context.SavingPassbooks.RemoveRange(pbs);
                            _context.SavingTransactions.Remove(fst);
                        }
                    }
                }
            }

            var pendingDisbsForSideEffects = await _context.LoanDisbursements
                .Include(d => d.Deductions)
                .Where(d => d.LoanAccountID == id)
                .ToListAsync();
            foreach (var pd in pendingDisbsForSideEffects)
            {
                var pdVoucher = pd.VoucherID.HasValue
                    ? linkedLoanVouchers.FirstOrDefault(v => v.VoucherID == pd.VoucherID.Value)
                    : null;
                if (pdVoucher != null)
                {
                    await Helpers.LoanDisbursementReversalHelper.ReverseAndDeleteDisbursementAsync(
                        _context,
                        pd,
                        pdVoucher,
                        deleteVoucherRecord: false);
                }
            }

            var misTargetRefs = await _context.FdMisPayouts.Where(m => m.TargetLoanAccountID == id).ToListAsync();
            foreach (var mRef in misTargetRefs)
            {
                mRef.TargetLoanAccountID = null;
                _context.Entry(mRef).State = EntityState.Modified;
            }

            var legalExpRows = await _context.Sec101LegalExpenses.Where(e => e.LoanAccountId == id).ToListAsync();
            if (legalExpRows.Any())
            {
                _context.Sec101LegalExpenses.RemoveRange(legalExpRows);
            }

            // 1. Delete Collateral Compliance Logs
            var collateralLogs = _context.CollateralComplianceLogs.Where(c => c.LoanAccountID == id);
            _context.CollateralComplianceLogs.RemoveRange(collateralLogs);

            // 2. Delete NPA Statuses
            var npaStatuses = _context.LoanAccountNpaStatuses.Where(s => s.LoanAccountID == id);
            _context.LoanAccountNpaStatuses.RemoveRange(npaStatuses);

            // 3. Delete Overdue Ledgers
            var overdueInterest = _context.OverdueInterestLedgers.Where(o => o.LoanAccountID == id);
            _context.OverdueInterestLedgers.RemoveRange(overdueInterest);

            var overdueRecovery = _context.OverdueRecoveryLedgers.Where(o => o.LoanAccountID == id);
            _context.OverdueRecoveryLedgers.RemoveRange(overdueRecovery);

            // 4. Delete Loan Documents
            var loanDocs = _context.LoanDocuments.Where(d => d.LoanAccountID == id);
            _context.LoanDocuments.RemoveRange(loanDocs);

            // 5. Delete Gold Loan Details
            var goldLoanDetails = _context.GoldLoanDetails.Where(g => g.LoanAccountID == id);
            _context.GoldLoanDetails.RemoveRange(goldLoanDetails);

            // 6. Delete Collections & Collection Fees
            var collectionIds = await _context.LoanCollections
                .Where(c => c.LoanAccountID == id)
                .Select(c => c.LoanCollectionID)
                .ToListAsync();

            if (collectionIds.Any())
            {
                var collectionFees = _context.LoanCollectionFees
                    .Where(f => collectionIds.Contains(f.LoanCollectionID));
                _context.LoanCollectionFees.RemoveRange(collectionFees);
            }

            var collections = _context.LoanCollections.Where(c => c.LoanAccountID == id);
            _context.LoanCollections.RemoveRange(collections);

            // 8. Delete Schedules
            var schedules = _context.LoanInstallmentSchedules.Where(s => s.LoanAccountID == id);
            _context.LoanInstallmentSchedules.RemoveRange(schedules);

            // 9. Delete Disbursement Deductions & Disbursements
            var disbursementIds = await _context.LoanDisbursements
                .Where(d => d.LoanAccountID == id)
                .Select(d => d.LoanDisbursementID)
                .ToListAsync();

            if (disbursementIds.Any())
            {
                var deductions = _context.LoanDisbursementDeductions
                    .Where(dd => disbursementIds.Contains(dd.LoanDisbursementID));
                _context.LoanDisbursementDeductions.RemoveRange(deductions);
            }

            var disbursements = _context.LoanDisbursements.Where(d => d.LoanAccountID == id);
            _context.LoanDisbursements.RemoveRange(disbursements);

            // 9b. Delete associated GoldLoanDetails
            var goldDetails = await _context.GoldLoanDetails.Where(g => g.LoanAccountID == id).ToListAsync();
            if (goldDetails.Any())
            {
                _context.GoldLoanDetails.RemoveRange(goldDetails);
            }

            // 9c. Release Liens on Deposit Collaterals & Clean Up
            var linkedCollaterals = await _context.LoanDepositCollaterals
                .Where(c => c.LoanAccountID == id)
                .ToListAsync();

            if (linkedCollaterals.Any())
            {
                var (delAuditId, delAuditName, _) = GetAuditContext();
                foreach (var col in linkedCollaterals)
                {
                    if (col.CollateralType == "FixedDeposit")
                    {
                        var fd = await _context.FdAccounts.FindAsync(col.DepositAccountID);
                        if (fd != null && (fd.LienLoanAccountNo == loanAccount.LoanAccountNo || fd.IsLienMarked))
                        {
                            fd.IsLienMarked = false;
                            fd.LienLoanAccountNo = null;
                            fd.LienAmount = 0;
                            _context.Entry(fd).State = EntityState.Modified;
                        }
                    }
                    else if (col.CollateralType == "PigmyDeposit")
                    {
                        var pg = await _context.PigmyAccounts.FindAsync(col.DepositAccountID);
                        if (pg != null && (pg.LienLoanAccountNo == loanAccount.LoanAccountNo || pg.IsLienMarked))
                        {
                            pg.IsLienMarked = false;
                            pg.LienLoanAccountNo = null;
                            pg.LienAmount = 0;
                            _context.Entry(pg).State = EntityState.Modified;
                        }
                    }
                    else if (col.CollateralType == "RecurringDeposit")
                    {
                        var rd = await _context.RdAccounts.FindAsync(col.DepositAccountID);
                        if (rd != null && (rd.LienLoanAccountNo == loanAccount.LoanAccountNo || rd.IsLienMarked))
                        {
                            rd.IsLienMarked = false;
                            rd.LienLoanAccountNo = null;
                            rd.LienAmount = 0;
                            _context.Entry(rd).State = EntityState.Modified;
                        }
                    }
                    else if (col.CollateralType == "SavingDeposit")
                    {
                        var sav = await _context.SavingAccountMasters.FindAsync(col.DepositAccountID);
                        if (sav != null && sav.LienReason != null && sav.LienReason.Contains(loanAccount.LoanAccountNo ?? ""))
                        {
                            sav.LienAmount = 0;
                            sav.LienReason = null;
                            _context.Entry(sav).State = EntityState.Modified;
                        }
                    }

                    _context.AuditLogs.Add(new AuditLog
                    {
                        UserID = delAuditId,
                        Username = delAuditName,
                        Action = "COLLATERAL_LIEN_RELEASED_ON_LOAN_DELETE",
                        EntityName = "LoanDepositCollateral",
                        EntityID = col.CollateralID.ToString(),
                        Timestamp = DateTime.Now,
                        Details = $"कर्ज खाते क्र. {loanAccount.LoanAccountNo} डिलीट केल्यामुळे {col.CollateralType} ठेव खाते क्र. {col.DepositAccountNo} वरील ₹{col.LienAmount} चा तारण बोजा आपोआप मोकळा केला.",
                        Status = "Success"
                    });

                    if (col.LoanApplicationID.HasValue)
                    {
                        col.LoanAccountID = null;
                        col.LienStatus = "Pledged";
                        col.LienMarkedDate = null;
                        _context.Entry(col).State = EntityState.Modified;
                    }
                    else
                    {
                        _context.LoanDepositCollaterals.Remove(col);
                    }
                }
            }

            // 10. De-link any Loan Application
            if (!string.IsNullOrEmpty(loanAccount.LoanAccountNo))
            {
                var linkedApps = await _context.LoanApplications
                    .Where(a => a.LoanAccountNo == loanAccount.LoanAccountNo)
                    .ToListAsync();
                foreach (var app in linkedApps)
                {
                    app.LoanAccountNo = null;
                }
            }

            // Forensic Audit Log for Loan Account Deletion
            var (deleteUserId, deleteUsername, deleteIp) = GetAuditContext();
            _context.AuditLogs.Add(new AuditLog
            {
                UserID = deleteUserId,
                Username = deleteUsername,
                Action = loanAccount.IsOpeningBalance ? "LOAN_OPENING_BALANCE_DELETED" : "LOAN_ACCOUNT_DELETED",
                EntityName = "LoanAccount",
                EntityID = loanAccount.LoanAccountID.ToString(),
                Timestamp = DateTime.Now,
                IPAddress = deleteIp,
                Details = $"Loan Account DELETED: A/C {loanAccount.LoanAccountNo} (ID: {loanAccount.LoanAccountID}). Principal: ₹{loanAccount.PrincipalBalance:N2}, PurePrincipal: ₹{loanAccount.PurePrincipalBalance:N2}, Int: ₹{loanAccount.InterestBalance:N2}, NPA: {loanAccount.InitialNpaClassification}, OpeningDate: {loanAccount.OpeningDate:yyyy-MM-dd}. Operator: {deleteUsername} (IP: {deleteIp})"
            });
            int deletedLoanRateId = loanAccount.LoanRateID;
            bool wasOpeningBalance = loanAccount.IsOpeningBalance;

            // 11. Delete the Loan Account itself
            _context.LoanAccounts.Remove(loanAccount);
            await _context.SaveChangesAsync();

            // Physically Hard Delete linked Pending/Unapproved vouchers now that all Loan child rows are removed
            if (linkedLoanVouchers.Any())
            {
                var safeToDeleteVouchers = new List<Voucher>();
                foreach (var lv in linkedLoanVouchers.DistinctBy(v => v.VoucherID))
                {
                    if (lv.Status == "Approved") continue;

                    bool stillUsed = await _context.LoanDisbursements.AnyAsync(d => d.VoucherID == lv.VoucherID) ||
                                     await _context.LoanCollections.AnyAsync(c => c.VoucherID == lv.VoucherID || c.HomeBranchVoucherID == lv.VoucherID) ||
                                     await _context.OverdueInterestLedgers.AnyAsync(o => o.VoucherID == lv.VoucherID) ||
                                     await _context.OverdueRecoveryLedgers.AnyAsync(o => o.VoucherID == lv.VoucherID) ||
                                     await _context.Sec101LegalExpenses.AnyAsync(e => e.VoucherId == lv.VoucherID) ||
                                     await _context.FdTransactions.AnyAsync(f => f.VoucherID == lv.VoucherID) ||
                                     await _context.DemandRecoveries.AnyAsync(dr => dr.VoucherId == lv.VoucherID);
                    if (!stillUsed)
                    {
                        safeToDeleteVouchers.Add(lv);
                    }
                }

                if (safeToDeleteVouchers.Any())
                {
                    var delVIds = safeToDeleteVouchers.Select(v => v.VoucherID).ToList();
                    var revRefs = await _context.Vouchers
                        .Where(v => v.RelatedVoucherID.HasValue && delVIds.Contains(v.RelatedVoucherID.Value))
                        .ToListAsync();
                    foreach (var rv in revRefs) rv.RelatedVoucherID = null;
                    foreach (var sv in safeToDeleteVouchers) sv.RelatedVoucherID = null;
                    await _context.SaveChangesAsync();

                    foreach (var sv in safeToDeleteVouchers)
                    {
                        if (sv.VoucherDetails != null && sv.VoucherDetails.Any())
                        {
                            _context.VoucherDetails.RemoveRange(sv.VoucherDetails);
                        }
                        _context.Vouchers.Remove(sv);
                    }
                    await _context.SaveChangesAsync();
                }
            }
            await _context.SaveChangesAsync();

            if (!deferPostDeleteSync && wasOpeningBalance)
            {
                await SyncLoanSchemeGlOpeningBalanceAsync(deletedLoanRateId);
            }

            if (!deferPostDeleteSync)
            {
                // If the deleted record was the highest/only LoanAccountID, automatically decrement/reseed identity counter
                try
                {
                    var maxRemainingId = await _context.LoanAccounts.MaxAsync(l => (int?)l.LoanAccountID) ?? 0;
                    if (id >= maxRemainingId)
                    {
                        int reseedVal = maxRemainingId;
                        await _context.Database.ExecuteSqlInterpolatedAsync($"DBCC CHECKIDENT ('LoanAccounts', RESEED, {reseedVal});");
                    }
                }
                catch (Exception reseedEx)
                {
                    Console.WriteLine($"[WARNING] LoanAccount reseed error: {reseedEx.Message}");
                }
            }
        }

        // DELETE: api/LoanAccounts/by-no/HQ0200004
        [HttpDelete("by-no/{accountNo}")]
        public async Task<IActionResult> DeleteLoanAccountByNo(string accountNo)
        {
            var loanAccount = await _context.LoanAccounts.FirstOrDefaultAsync(l => l.LoanAccountNo == accountNo);
            if (loanAccount == null)
            {
                return NotFound($"खाते क्रमांक {accountNo} सापडले नाही.");
            }

            if (User?.Identity?.IsAuthenticated == true && !User.IsHeadOfficeAdmin())
            {
                int callerBranchId = User.GetOperatingBranchId();
                if (callerBranchId > 0 && loanAccount.BranchID != callerBranchId)
                {
                    return Forbid();
                }
            }

            if (loanAccount.IsOpeningBalance)
            {
                string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
                if (lockError != null) return Conflict(new { message = lockError });
            }

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                await PerformLoanAccountCascadeDeleteAsync(loanAccount);
                await transaction.CommitAsync();
                return Ok(new { message = $"खाते क्रमांक {accountNo} यशस्वीरित्या डिलीट करण्यात आले आहे." });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                if (ex is InvalidOperationException) return BadRequest(new { message = ex.Message });
                return StatusCode(500, "Internal server error: " + ex.Message);
            }
        }

        // DELETE: api/LoanAccounts/5
        [HttpDelete("{id}")]
        public async Task<IActionResult> DeleteLoanAccount(int id)
        {
            var loanAccount = await _context.LoanAccounts.FindAsync(id);
            if (loanAccount == null)
            {
                return NotFound();
            }

            if (User?.Identity?.IsAuthenticated == true && !User.IsHeadOfficeAdmin())
            {
                int callerBranchId = User.GetOperatingBranchId();
                if (callerBranchId > 0 && loanAccount.BranchID != callerBranchId)
                {
                    return Forbid();
                }
            }

            if (loanAccount.IsOpeningBalance)
            {
                string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
                if (lockError != null) return Conflict(new { message = lockError });
            }

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                await PerformLoanAccountCascadeDeleteAsync(loanAccount);
                await transaction.CommitAsync();
                return NoContent();
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                if (ex is InvalidOperationException) return BadRequest(new { message = ex.Message });
                return StatusCode(500, "Internal server error: " + ex.Message);
            }
        }

        // POST: api/LoanAccounts/OpeningBalance/BulkDelete
        [HttpPost("OpeningBalance/BulkDelete")]
        [Authorize]
        public async Task<IActionResult> BulkDeleteOpeningBalances([FromBody] BulkDeleteLoanOpeningBalancesRequest request)
        {
            string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
            if (lockError != null) return Conflict(new { message = lockError });

            var distinctIds = (request?.LoanAccountIds ?? new List<int>())
                .Where(id => id > 0)
                .Distinct()
                .ToList();
            if (!distinctIds.Any())
            {
                return BadRequest(new { message = "डिलीट करण्यासाठी किमान एक कर्ज खाते निवडा." });
            }

            var accounts = await _context.LoanAccounts
                .Where(l => distinctIds.Contains(l.LoanAccountID))
                .ToListAsync();
            if (!accounts.Any())
            {
                return NotFound(new { message = "निवडलेली कर्ज खाती डेटाबेसमध्ये सापडली नाहीत." });
            }

            if (User?.Identity?.IsAuthenticated == true && !User.IsHeadOfficeAdmin())
            {
                int callerBranchId = User.GetOperatingBranchId();
                if (callerBranchId > 0 && accounts.Any(a => a.BranchID != callerBranchId))
                {
                    return StatusCode(403, new { message = "तुम्ही फक्त तुमच्या स्वतःच्या शाखेची कर्ज आरंभिक शिल्लक खाती डिलीट करू शकता." });
                }
            }

            var candidateIds = accounts.Select(a => a.LoanAccountID).ToList();

            var idsWithCollections = new HashSet<int>(await _context.LoanCollections
                .Where(c => candidateIds.Contains(c.LoanAccountID))
                .Select(c => c.LoanAccountID)
                .Distinct()
                .ToListAsync());

            var legalCaseIds = await _context.Sec101CaseMasters
                .Where(c => candidateIds.Contains(c.LoanAccountId))
                .Select(c => c.LoanAccountId)
                .ToListAsync();
            var legalNoticeIds = await _context.Sec101NoticeHistories
                .Where(n => candidateIds.Contains(n.LoanAccountId))
                .Select(n => n.LoanAccountId)
                .ToListAsync();
            var legalExpIds = await _context.Sec101LegalExpenses
                .Where(e => candidateIds.Contains(e.LoanAccountId))
                .Select(e => e.LoanAccountId)
                .ToListAsync();
            var idsWithLegal = new HashSet<int>(legalCaseIds.Union(legalNoticeIds).Union(legalExpIds));

            // Pre-check for approved post-OB vouchers linked to disbursements or overdue ledgers
            var disbVoucherLinks = await _context.LoanDisbursements
                .Where(d => candidateIds.Contains(d.LoanAccountID) && d.VoucherID.HasValue && d.VoucherID.Value > 0)
                .Select(d => new { d.LoanAccountID, VoucherID = d.VoucherID!.Value })
                .ToListAsync();
            var ovIntVoucherLinks = await _context.OverdueInterestLedgers
                .Where(o => candidateIds.Contains(o.LoanAccountID) && o.VoucherID.HasValue && o.VoucherID.Value > 0)
                .Select(o => new { o.LoanAccountID, VoucherID = o.VoucherID!.Value })
                .ToListAsync();
            var ovRecVoucherLinks = await _context.OverdueRecoveryLedgers
                .Where(o => candidateIds.Contains(o.LoanAccountID) && o.VoucherID.HasValue && o.VoucherID.Value > 0)
                .Select(o => new { o.LoanAccountID, VoucherID = o.VoucherID!.Value })
                .ToListAsync();

            var allVoucherLinks = disbVoucherLinks
                .Concat(ovIntVoucherLinks)
                .Concat(ovRecVoucherLinks)
                .ToList();

            var idsWithApprovedPostObVoucher = new HashSet<int>();
            if (allVoucherLinks.Any())
            {
                var linkedVIds = allVoucherLinks.Select(x => x.VoucherID).Distinct().ToList();
                var obCutoff = new DateTime(2026, 3, 31);
                var approvedPostObVouchers = await _context.Vouchers
                    .AsNoTracking()
                    .Where(v => (linkedVIds.Contains(v.VoucherID) || (v.RelatedVoucherID.HasValue && linkedVIds.Contains(v.RelatedVoucherID.Value)))
                                && v.Status == "Approved"
                                && v.VoucherDate.Date > obCutoff)
                    .Select(v => new { v.VoucherID, v.RelatedVoucherID })
                    .ToListAsync();

                var approvedVIdSet = new HashSet<int>();
                foreach (var av in approvedPostObVouchers)
                {
                    approvedVIdSet.Add(av.VoucherID);
                    if (av.RelatedVoucherID.HasValue) approvedVIdSet.Add(av.RelatedVoucherID.Value);
                }

                foreach (var link in allVoucherLinks)
                {
                    if (approvedVIdSet.Contains(link.VoucherID))
                    {
                        idsWithApprovedPostObVoucher.Add(link.LoanAccountID);
                    }
                }
            }

            var deletableAccounts = new List<LoanAccount>();
            var skippedItems = new List<object>();

            foreach (var acc in accounts)
            {
                string st = (acc.Status ?? string.Empty).Trim();
                if (!acc.IsOpeningBalance)
                {
                    skippedItems.Add(new
                    {
                        loanAccountID = acc.LoanAccountID,
                        loanAccountNo = acc.LoanAccountNo,
                        reason = "हे नियमित कर्ज खाते आहे (आरंभिक शिल्लक नाही) — एकत्र डिलीटमधून वगळले."
                    });
                }
                else if (st.Equals("Closed", StringComparison.OrdinalIgnoreCase) ||
                         st.Equals("Settled", StringComparison.OrdinalIgnoreCase) ||
                         st.Equals("OTS", StringComparison.OrdinalIgnoreCase))
                {
                    skippedItems.Add(new
                    {
                        loanAccountID = acc.LoanAccountID,
                        loanAccountNo = acc.LoanAccountNo,
                        reason = "हे कर्ज खाते आधीच बंद (Closed/Settled) झाले आहे."
                    });
                }
                else if (idsWithCollections.Contains(acc.LoanAccountID))
                {
                    skippedItems.Add(new
                    {
                        loanAccountID = acc.LoanAccountID,
                        loanAccountNo = acc.LoanAccountNo,
                        reason = "या खात्यावर कर्ज वसुली/हप्ते नोंदवलेले आहेत — सुरक्षिततेसाठी वगळले."
                    });
                }
                else if (idsWithLegal.Contains(acc.LoanAccountID))
                {
                    skippedItems.Add(new
                    {
                        loanAccountID = acc.LoanAccountID,
                        loanAccountNo = acc.LoanAccountNo,
                        reason = "या खात्यावर कलम १०१/९१ कायदेशीर नोंदी आहेत — सुरक्षिततेसाठी वगळले."
                    });
                }
                else if (idsWithApprovedPostObVoucher.Contains(acc.LoanAccountID))
                {
                    skippedItems.Add(new
                    {
                        loanAccountID = acc.LoanAccountID,
                        loanAccountNo = acc.LoanAccountNo,
                        reason = "या खात्याशी संबंधित ३१/०३ नंतरचे मंजूर (Approved) व्हाउचर अस्तित्वात आहे — प्रथम अन-पास करा."
                    });
                }
                else
                {
                    deletableAccounts.Add(acc);
                }
            }

            if (!deletableAccounts.Any())
            {
                return Ok(new
                {
                    success = false,
                    deletedCount = 0,
                    deletedTotalPrincipal = 0m,
                    skippedCount = skippedItems.Count,
                    skippedItems,
                    message = "निवडलेल्या कोणत्याही खात्यावर एकत्र डिलीट करता आले नाही. कृपया वगळलेल्या खात्यांची कारणे तपासा."
                });
            }

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var affectedRateIds = new HashSet<int>();
                decimal deletedTotalPrincipal = 0m;
                var deletedNos = new List<string>();
                int maxDeletedId = 0;

                foreach (var acc in deletableAccounts)
                {
                    affectedRateIds.Add(acc.LoanRateID);
                    deletedTotalPrincipal += acc.PrincipalBalance;
                    deletedNos.Add(acc.LoanAccountNo ?? acc.LoanAccountID.ToString());
                    if (acc.LoanAccountID > maxDeletedId) maxDeletedId = acc.LoanAccountID;
                    await PerformLoanAccountCascadeDeleteAsync(acc, deferPostDeleteSync: true);
                }

                // Batch GL sync once per affected LoanRateID
                foreach (var rateId in affectedRateIds)
                {
                    await SyncLoanSchemeGlOpeningBalanceAsync(rateId);
                }

                var (delUserId, delUsername, delIp) = GetAuditContext();
                _context.AuditLogs.Add(new AuditLog
                {
                    UserID = delUserId,
                    Username = delUsername,
                    Action = "LOAN_OB_BULK_DELETED",
                    EntityName = "LoanAccount",
                    EntityID = $"BULK({deletableAccounts.Count})",
                    Timestamp = DateTime.Now,
                    IPAddress = delIp,
                    Status = "Success",
                    Details = $"Loan OB BULK DELETED: {deletableAccounts.Count} account(s), Total Principal: ₹{deletedTotalPrincipal:N2}, Skipped: {skippedItems.Count}. Sample A/Cs: {string.Join(", ", deletedNos.Take(20))}{(deletedNos.Count > 20 ? " ..." : "")}"
                });
                await _context.SaveChangesAsync();

                try
                {
                    var maxRemainingId = await _context.LoanAccounts.MaxAsync(l => (int?)l.LoanAccountID) ?? 0;
                    if (maxDeletedId >= maxRemainingId)
                    {
                        await _context.Database.ExecuteSqlInterpolatedAsync($"DBCC CHECKIDENT ('LoanAccounts', RESEED, {maxRemainingId});");
                    }
                }
                catch (Exception reseedEx)
                {
                    Console.WriteLine($"[WARNING] LoanAccount bulk reseed error: {reseedEx.Message}");
                }

                await transaction.CommitAsync();

                string summaryMsg = skippedItems.Count > 0
                    ? $"✅ {deletableAccounts.Count} कर्ज आरंभिक शिल्लक खाती (एकूण मुद्दल: ₹{deletedTotalPrincipal:N2}) यशस्वीरित्या डिलीट झाली व मुख्य खतावणी (GL) सिंक करण्यात आली! ({skippedItems.Count} खाती सुरक्षिततेसाठी वगळली गेली.)"
                    : $"✅ {deletableAccounts.Count} कर्ज आरंभिक शिल्लक खाती (एकूण मुद्दल: ₹{deletedTotalPrincipal:N2}) यशस्वीरित्या डिलीट झाली व मुख्य खतावणी (GL) सिंक करण्यात आली!";

                return Ok(new
                {
                    success = true,
                    deletedCount = deletableAccounts.Count,
                    deletedTotalPrincipal,
                    skippedCount = skippedItems.Count,
                    skippedItems,
                    message = summaryMsg
                });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                if (ex is InvalidOperationException) return BadRequest(new { message = ex.Message });
                return StatusCode(500, new { message = "एकत्र डिलीट करताना त्रुटी आली: " + ex.Message });
            }
        }

        [HttpPost("PreviewSchedule")]
        public async Task<ActionResult<List<OpeningBalanceScheduleDto>>> PreviewSchedule(LoanSchedulePreviewRequest request)
        {
            var loanRate = await _context.LoanRates.FindAsync(request.LoanRateID);
            if (loanRate == null)
            {
                return BadRequest("Invalid LoanRateID");
            }

            var scheduleList = Services.LoanScheduleGenerator.GeneratePreviewSchedule(request, loanRate);
            return Ok(scheduleList);
        }

        private bool LoanAccountExists(int id)
        {
            return _context.LoanAccounts.Any(e => e.LoanAccountID == id);
        }

        // POST: api/LoanAccounts/Import
        [HttpPost("Import")]
        public async Task<IActionResult> ImportLoans([FromBody] List<LoanImportRowDto> rows, [FromQuery] int? branchId = null)
        {
            string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
            if (lockError != null) return Conflict(new { message = lockError });

            if (rows == null || !rows.Any())
                return BadRequest("No rows provided for import.");

            bool isAuthenticated = User?.Identity?.IsAuthenticated == true;
            bool isHo = !isAuthenticated || User.IsHeadOfficeAdmin();
            int effectiveBranchId = isAuthenticated
                ? User.ResolveRequiredBranchId(branchId.HasValue && branchId.Value > 0 ? branchId : null)
                : (branchId.HasValue && branchId.Value > 0 ? branchId.Value : 1);

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                int successCount = 0;
                var errors = new List<string>();
                var affectedRateIds = new HashSet<int>();

                foreach (var row in rows)
                {
                    // 1. Map Member by CIFNo
                    var customer = await _context.Customers.FirstOrDefaultAsync(c => c.CIFNo == row.CIFNo);
                    if (isAuthenticated && !isHo && customer != null && customer.BranchID > 0 && customer.BranchID != effectiveBranchId)
                    {
                        errors.Add($"Row with Loan {row.LoanAccountNo}: दुसऱ्या शाखेतील खातेदाराचे कर्ज इम्पोर्ट करता येत नाही.");
                        continue;
                    }
                    var member = customer != null ? await _context.Members.Include(m => m.Customer).FirstOrDefaultAsync(m => m.CustomerID == customer.CustomerID) : null;
                    if (member == null)
                    {
                        errors.Add($"Row with Loan {row.LoanAccountNo}: Member not found for CIFNo '{row.CIFNo}'.");
                        continue;
                    }

                    // 2. Map LoanRate by SchemeName
                    var loanRate = await _context.LoanRates.FirstOrDefaultAsync(r => r.LoanType == row.SchemeName);
                    if (loanRate == null)
                    {
                        errors.Add($"Row with Loan {row.LoanAccountNo}: Scheme '{row.SchemeName}' not found.");
                        continue;
                    }

                    // 3. Check if LoanAccountNo already exists
                    if (await _context.LoanAccounts.AnyAsync(l => l.LoanAccountNo == row.LoanAccountNo))
                    {
                        errors.Add($"Row with Loan {row.LoanAccountNo}: Account number already exists.");
                        continue;
                    }

                    // 4. Create LoanAccount
                    var loanAccount = new LoanAccount
                    {
                        BranchID = effectiveBranchId,
                        CustomerID = customer?.CustomerID,
                        MemberID = member.MemberID,
                        LoanRateID = loanRate.LoanRateID,
                        LoanAccountNo = row.LoanAccountNo,
                        OpeningDate = row.OpeningDate,
                        LoanDisbursementDate = row.OpeningDate,
                        FirstInstallmentDate = row.FirstInstallmentDate,
                        SanctionedAmount = row.SanctionedAmount,
                        PrincipalBalance = row.PrincipalBalance,
                        PurePrincipalBalance = row.PrincipalBalance,
                        OpeningPrincipalBalance = row.PrincipalBalance,
                        OpeningPurePrincipalBalance = row.PrincipalBalance,
                        OpeningInterestBalance = row.InterestBalance,
                        OpeningOverdueInterestBalance = row.OverdueInterestBalance,
                        InterestBalance = row.InterestBalance,
                        OverdueInterestBalance = row.OverdueInterestBalance,
                        DurationMonths = row.DurationMonths,
                        InterestRate = row.InterestRate,
                        InstallmentAmount = row.InstallmentAmount,
                        InstallmentFrequency = row.InstallmentFrequency,
                        NoOfInstallments = row.NoOfInstallments,
                        IsOpeningBalance = true,
                        Status = "Active"
                    };

                    _context.LoanAccounts.Add(loanAccount);
                    await _context.SaveChangesAsync(); // To get the ID

                    // 5. Create Dummy Disbursement (No voucher) — preserve partial Tranche 1 DisbursedAmount if supplied
                    decimal importedDisbAmount = (row.DisbursedAmount.HasValue && row.DisbursedAmount.Value > 0)
                        ? row.DisbursedAmount.Value
                        : loanAccount.SanctionedAmount;

                    var disbursement = new LoanDisbursement
                    {
                        LoanAccountID = loanAccount.LoanAccountID,
                        DisbursementDate = loanAccount.OpeningDate,
                        SanctionedAmount = loanAccount.SanctionedAmount,
                        DisbursementAmount = importedDisbAmount,
                        NetAmountPaid = importedDisbAmount,
                        PaymentMode = "Opening Balance",
                        Remarks = "Imported Opening Balance",
                        LoanInstallmentType = loanRate.LoanInstallmentType
                    };
                    _context.LoanDisbursements.Add(disbursement);
                    await _context.SaveChangesAsync();

                    // 6. Generate Schedule
                    var schedules = Services.LoanScheduleGenerator.GenerateSchedules(loanAccount, loanRate);
                    if (schedules.Any())
                    {
                        _context.LoanInstallmentSchedules.AddRange(schedules);
                        await _context.SaveChangesAsync();
                    }

                    affectedRateIds.Add(loanRate.LoanRateID);
                    successCount++;
                }

                if (errors.Any() && successCount == 0)
                {
                    await transaction.RollbackAsync();
                    return BadRequest(new { message = "Import failed. No valid rows found.", errors });
                }

                // Auto-sync Scheme GL Opening Balances for all affected schemes
                foreach (var rateId in affectedRateIds)
                {
                    await SyncLoanSchemeGlOpeningBalanceAsync(rateId);
                }

                await transaction.CommitAsync();
                return Ok(new { message = $"Successfully imported {successCount} loans.", errors });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, $"Internal server error: {ex.Message}");
            }
        }

        public static decimal GetEffectiveInterestBearingPrincipal(LoanAccount acc)
        {
            if (!acc.ChargeInterestOnCapitalizedAmount && acc.PurePrincipalBalance > 0)
            {
                return Math.Max(0m, Math.Min(acc.PurePrincipalBalance, acc.PrincipalBalance));
            }
            return Math.Max(0m, acc.PrincipalBalance);
        }

        // POST: api/LoanAccounts/PreviewInterestPosting
        [HttpPost("PreviewInterestPosting")]
        public async Task<IActionResult> PreviewInterestPosting([FromBody] LoanInterestPostingRequestDto request)
        {
            var query = _context.LoanAccounts
                .Include(l => l.Customer)
                .Include(l => l.Member)
                .Include(l => l.LoanRate)
                .Where(l => l.BranchID == request.BranchID && l.Status == "Active" && l.PrincipalBalance > 0)
                .Where(l => (l.LoanDisbursementDate.HasValue ? l.LoanDisbursementDate.Value.Date <= request.PostingDate.Date : l.OpeningDate.Date <= request.PostingDate.Date));

            if (request.LoanRateID.HasValue && request.LoanRateID.Value > 0)
            {
                query = query.Where(l => l.LoanRateID == request.LoanRateID.Value);
            }

            if (request.LoanAccountID.HasValue && request.LoanAccountID.Value > 0)
            {
                query = query.Where(l => l.LoanAccountID == request.LoanAccountID.Value);
            }

            var activeAccounts = await query.ToListAsync();
            var items = new List<LoanInterestPostingItemDto>();

            var schemeRateIds = activeAccounts.Where(a => a.LoanRateID > 0).Select(a => a.LoanRateID).Distinct().ToList();
            var schemeRates = await _context.LoanRates
                .Where(r => schemeRateIds.Contains(r.LoanRateID))
                .ToDictionaryAsync(r => r.LoanRateID);

            var ledgerIdsToFetch = new HashSet<int>();
            foreach (var r in schemeRates.Values)
            {
                if (r.LoanLedgerID.HasValue && r.LoanLedgerID.Value > 0) ledgerIdsToFetch.Add(r.LoanLedgerID.Value);
                if (r.ReceivableInterestLedgerID.HasValue && r.ReceivableInterestLedgerID.Value > 0) ledgerIdsToFetch.Add(r.ReceivableInterestLedgerID.Value);
            }
            var ledgerDict = await _context.Ledgers
                .Where(l => ledgerIdsToFetch.Contains(l.LedgerID))
                .ToDictionaryAsync(l => l.LedgerID, l => l.LedgerName);

            Dictionary<int, List<LoanInstallmentSchedule>> schedulesByAccount = new();
            if (request.IncludePenalInterest && activeAccounts.Any())
            {
                var accIds = activeAccounts.Select(a => a.LoanAccountID).ToList();
                var dbScheds = await _context.LoanInstallmentSchedules
                    .AsNoTracking()
                    .Where(s => accIds.Contains(s.LoanAccountID))
                    .OrderBy(s => s.InstallmentNo)
                    .ToListAsync();
                schedulesByAccount = dbScheds.GroupBy(s => s.LoanAccountID).ToDictionary(g => g.Key, g => g.ToList());
            }

            foreach (var acc in activeAccounts)
            {
                DateTime lastDate = acc.LastInstallmentPaidDate ?? acc.LoanDisbursementDate ?? acc.OpeningDate;
                int daysAccrued = Math.Max(0, (request.PostingDate.Date - lastDate.Date).Days);
                decimal rate = acc.LoanRate?.InterestRate ?? acc.InterestRate;
                decimal effectivePrincipal = GetEffectiveInterestBearingPrincipal(acc);

                // Daily simple interest calculation based on accrued days
                decimal calculatedInterest = daysAccrued > 0
                    ? Math.Round((effectivePrincipal * rate * daysAccrued) / 36500m, 2, MidpointRounding.AwayFromZero)
                    : 0m;

                var currentRate = acc.LoanRate ?? (schemeRates.TryGetValue(acc.LoanRateID, out var sr) ? sr : null);
                decimal calculatedPenalInterest = 0m;
                int penalDaysAccrued = 0;
                decimal penalRate = (currentRate != null && !currentRate.IsPenalInterestApplicable)
                    ? 0m
                    : Math.Max(0m, currentRate?.OverdueInterestRate ?? 0m);
                if (request.IncludePenalInterest)
                {
                    var accScheds = schedulesByAccount.TryGetValue(acc.LoanAccountID, out var foundScheds) && foundScheds.Any()
                        ? foundScheds
                        : Services.LoanScheduleGenerator.GenerateSchedules(acc, currentRate);
                    var penalSnap = Helpers.LoanPenalInterestHelper.ComputePenalSnapshot(acc, currentRate, accScheds, request.PostingDate);
                    calculatedPenalInterest = penalSnap.EstimatedAccruedPenalInterest;
                    penalDaysAccrued = penalSnap.EffectivePenalDays;
                    penalRate = penalSnap.PenalRate;
                }

                bool isSchemeCapitalize = currentRate?.InterestPostingType == "कर्जावर" || currentRate?.InterestPostingType?.Contains("कर्ज") == true;
                bool shouldCapitalize = request.PostingMode == "ForceCapitalize" 
                    ? true 
                    : (request.PostingMode == "ForceSeparate" 
                        ? false 
                        : (request.CapitalizeToPrincipal ? true : isSchemeCapitalize));

                decimal newPrincipal = shouldCapitalize ? acc.PrincipalBalance + calculatedInterest : acc.PrincipalBalance;
                decimal newInterest = shouldCapitalize ? acc.InterestBalance : acc.InterestBalance + calculatedInterest;

                int impactedLedgerId = shouldCapitalize 
                    ? (currentRate?.LoanLedgerID ?? 0) 
                    : (currentRate?.ReceivableInterestLedgerID ?? currentRate?.LoanLedgerID ?? 0);
                string impactedLedgerName = impactedLedgerId > 0 && ledgerDict.TryGetValue(impactedLedgerId, out var lName)
                    ? lName
                    : (shouldCapitalize ? "कर्ज मुद्दल खाते" : "येणे व्याज खाते");

                string borrowerName = acc.Customer != null 
                    ? $"{acc.Customer.FirstName} {acc.Customer.LastName}".Trim() 
                    : (acc.Member?.Customer != null ? $"{acc.Member.Customer.FirstName} {acc.Member.Customer.LastName}".Trim() : "N/A");

                items.Add(new LoanInterestPostingItemDto
                {
                    LoanAccountID = acc.LoanAccountID,
                    LoanAccountNo = acc.LoanAccountNo ?? string.Empty,
                    MemberName = borrowerName,
                    LoanSchemeName = currentRate?.LoanType ?? "कर्ज",
                    PostingType = shouldCapitalize ? "कर्जावर (मुद्दल)" : "येणे व्याजावर (व्याज)",
                    ImpactedLedgerName = impactedLedgerName,
                    CurrentPrincipal = acc.PrincipalBalance,
                    InterestBearingPrincipal = effectivePrincipal,
                    CapitalizedInterestAmount = acc.CapitalizedInterestAmount,
                    ChargeInterestOnCapitalizedAmount = acc.ChargeInterestOnCapitalizedAmount,
                    CurrentInterest = acc.InterestBalance,
                    InterestRate = rate,
                    LastDate = lastDate,
                    DaysAccrued = daysAccrued,
                    CalculatedInterest = calculatedInterest,
                    OriginalCalculatedInterest = calculatedInterest,
                    NewPrincipal = newPrincipal,
                    NewInterest = newInterest,
                    PenalInterestRate = penalRate,
                    PenalDaysAccrued = penalDaysAccrued,
                    CurrentOverdueInterest = acc.OverdueInterestBalance,
                    CalculatedPenalInterest = calculatedPenalInterest,
                    OriginalCalculatedPenalInterest = calculatedPenalInterest,
                    NewOverdueInterest = acc.OverdueInterestBalance + calculatedPenalInterest
                });
            }

            decimal totalRegularInterest = items.Sum(i => i.CalculatedInterest);
            decimal totalPenalInterest = items.Sum(i => i.CalculatedPenalInterest);

            return Ok(new
            {
                postingDate = request.PostingDate,
                totalAccounts = items.Count,
                totalRegularInterest,
                totalPenalInterest,
                totalCalculatedInterest = totalRegularInterest + totalPenalInterest,
                items
            });
        }

        // POST: api/LoanAccounts/PostInterestBatch
        [HttpPost("PostInterestBatch")]
        public async Task<IActionResult> PostInterestBatch([FromBody] LoanInterestPostingRequestDto request)
        {
            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var overrideMap = new Dictionary<int, LoanInterestOverrideItemDto>();
                if (request.Items != null && request.Items.Count > 0)
                {
                    foreach (var item in request.Items)
                    {
                        if (item.CalculatedInterest < 0m || item.CalculatedPenalInterest < 0m)
                        {
                            await transaction.RollbackAsync();
                            return BadRequest("व्याज रक्कम ऋण (Negative) असू शकत नाही.");
                        }
                        if (item.LoanAccountID > 0)
                        {
                            overrideMap[item.LoanAccountID] = item;
                        }
                    }
                }

                bool isSingleAccountRequest = request.LoanAccountID.HasValue && request.LoanAccountID.Value > 0;

                var query = _context.LoanAccounts
                    .Include(l => l.Customer)
                    .Include(l => l.Member)
                        .ThenInclude(m => m!.Customer)
                    .Include(l => l.LoanRate)
                    .Where(l => l.BranchID == request.BranchID && l.Status == "Active" && l.PrincipalBalance > 0)
                    .Where(l => (l.LoanDisbursementDate.HasValue ? l.LoanDisbursementDate.Value.Date <= request.PostingDate.Date : l.OpeningDate.Date <= request.PostingDate.Date));

                if (request.LoanRateID.HasValue && request.LoanRateID.Value > 0)
                {
                    query = query.Where(l => l.LoanRateID == request.LoanRateID.Value);
                }

                if (isSingleAccountRequest)
                {
                    query = query.Where(l => l.LoanAccountID == request.LoanAccountID!.Value);
                }
                else if (overrideMap.Count > 0)
                {
                    var overrideIds = overrideMap.Keys.ToList();
                    query = query.Where(l => overrideIds.Contains(l.LoanAccountID));
                }

                var activeAccounts = await query.ToListAsync();
                if (!activeAccounts.Any())
                {
                    await transaction.RollbackAsync();
                    return BadRequest("व्याजासाठी कोणतीही सक्रिय कर्ज खाती सापडली नाहीत.");
                }

                var schemeRateIds = activeAccounts.Where(a => a.LoanRateID > 0).Select(a => a.LoanRateID).Distinct().ToList();
                var schemeRates = await _context.LoanRates
                    .Where(r => schemeRateIds.Contains(r.LoanRateID))
                    .ToDictionaryAsync(r => r.LoanRateID);

                // Pre-validate all active schemes have required dynamic ledgers configured
                foreach (var rate in schemeRates.Values)
                {
                    bool isSchemeCapitalize = rate.InterestPostingType == "कर्जावर" || rate.InterestPostingType?.Contains("कर्ज") == true;
                    bool shouldCapitalize = request.PostingMode == "ForceCapitalize" ? true : (request.PostingMode == "ForceSeparate" ? false : (request.CapitalizeToPrincipal ? true : isSchemeCapitalize));

                    int debitLedgerId = shouldCapitalize ? (rate.LoanLedgerID ?? 0) : (rate.ReceivableInterestLedgerID ?? rate.LoanLedgerID ?? 0);
                    int creditLedgerId = rate.InterestLedgerID ?? 0;

                    if (debitLedgerId <= 0)
                    {
                        string missingName = shouldCapitalize ? "कर्ज मुद्दल खाते (Loan Ledger)" : "येणे व्याज खाते (Receivable Interest Ledger)";
                        await transaction.RollbackAsync();
                        return BadRequest($"कर्ज योजना '{rate.LoanType}' ला {missingName} जोडलेले नाही. कृपया कर्ज दर पत्रकात लेजर जोडा.");
                    }
                    if (creditLedgerId <= 0)
                    {
                        await transaction.RollbackAsync();
                        return BadRequest($"कर्ज योजना '{rate.LoanType}' ला कर्ज व्याज उत्पन्न खाते (Interest Ledger) जोडलेले नाही. कृपया कर्ज दर पत्रकात लेजर जोडा.");
                    }
                }

                decimal totalBatchInterest = 0;
                decimal totalBatchPenal = 0;
                var schemeInterestTotals = new Dictionary<int, decimal>();
                var schemePenalTotals = new Dictionary<int, decimal>();
                var batchSnapshots = new List<Services.LoanInterestBatchAccountSnapshot>();
                var manualOverrides = new List<string>();
                int processedCount = 0;
                LoanAccount? lastProcessedAccount = null;

                Dictionary<int, List<LoanInstallmentSchedule>> schedulesByAccount = new();
                if (request.IncludePenalInterest)
                {
                    var accIds = activeAccounts.Select(a => a.LoanAccountID).ToList();
                    var dbScheds = await _context.LoanInstallmentSchedules
                        .AsNoTracking()
                        .Where(s => accIds.Contains(s.LoanAccountID))
                        .OrderBy(s => s.InstallmentNo)
                        .ToListAsync();
                    schedulesByAccount = dbScheds.GroupBy(s => s.LoanAccountID).ToDictionary(g => g.Key, g => g.ToList());
                }

                foreach (var acc in activeAccounts)
                {
                    DateTime lastDate = acc.LastInstallmentPaidDate ?? acc.LoanDisbursementDate ?? acc.OpeningDate;
                    int daysAccrued = Math.Max(0, (request.PostingDate.Date - lastDate.Date).Days);

                    var currentRate = acc.LoanRate ?? (schemeRates.TryGetValue(acc.LoanRateID, out var sr) ? sr : null);
                    decimal rate = currentRate?.InterestRate ?? acc.InterestRate;
                    decimal effectivePrincipal = GetEffectiveInterestBearingPrincipal(acc);
                    decimal autoCalculatedInterest = daysAccrued > 0
                        ? Math.Round((effectivePrincipal * rate * daysAccrued) / 36500m, 2, MidpointRounding.AwayFromZero)
                        : 0m;

                    decimal autoCalculatedPenal = 0m;
                    if (request.IncludePenalInterest)
                    {
                        var accScheds = schedulesByAccount.TryGetValue(acc.LoanAccountID, out var foundScheds) && foundScheds.Any()
                            ? foundScheds
                            : Services.LoanScheduleGenerator.GenerateSchedules(acc, currentRate);
                        autoCalculatedPenal = Helpers.LoanPenalInterestHelper.ComputePenalSnapshot(acc, currentRate, accScheds, request.PostingDate).EstimatedAccruedPenalInterest;
                    }

                    overrideMap.TryGetValue(acc.LoanAccountID, out var ov);
                    decimal calculatedInterest = ov != null
                        ? Math.Round(ov.CalculatedInterest, 2, MidpointRounding.AwayFromZero)
                        : autoCalculatedInterest;
                    decimal calculatedPenal = ov != null
                        ? Math.Round(ov.CalculatedPenalInterest, 2, MidpointRounding.AwayFromZero)
                        : autoCalculatedPenal;

                    if (ov != null && (calculatedInterest != autoCalculatedInterest || calculatedPenal != autoCalculatedPenal))
                    {
                        string ovDetail = $"{acc.LoanAccountNo}: Reg {autoCalculatedInterest:N2}->{calculatedInterest:N2}";
                        if (calculatedPenal != autoCalculatedPenal)
                        {
                            ovDetail += $", Penal {autoCalculatedPenal:N2}->{calculatedPenal:N2}";
                        }
                        manualOverrides.Add(ovDetail);
                    }

                    if (calculatedInterest <= 0 && calculatedPenal <= 0)
                    {
                        if (isSingleAccountRequest)
                        {
                            await transaction.RollbackAsync();
                            return BadRequest("आकारणी व्याज किंवा दंड व्याज शून्यापेक्षा जास्त असणे आवश्यक आहे.");
                        }
                        continue;
                    }

                    bool isSchemeCapitalize = currentRate?.InterestPostingType == "कर्जावर" || currentRate?.InterestPostingType?.Contains("कर्ज") == true;
                    bool shouldCapitalize = request.PostingMode == "ForceCapitalize" ? true : (request.PostingMode == "ForceSeparate" ? false : (request.CapitalizeToPrincipal ? true : isSchemeCapitalize));

                    var snap = new Services.LoanInterestBatchAccountSnapshot
                    {
                        LoanAccountID = acc.LoanAccountID,
                        Interest = calculatedInterest,
                        Capitalized = shouldCapitalize,
                        HasRegularInterest = calculatedInterest > 0m,
                        PrevLastPaidDate = acc.LastInstallmentPaidDate,
                        PenalInterest = calculatedPenal,
                        PrevLastPenalPostingDate = acc.LastPenalPostingDate
                    };

                    if (calculatedInterest > 0)
                    {
                        if (shouldCapitalize)
                        {
                            if (acc.PurePrincipalBalance <= 0 && acc.PrincipalBalance > 0)
                            {
                                acc.PurePrincipalBalance = Math.Max(0m, acc.PrincipalBalance - acc.CapitalizedInterestAmount);
                            }
                            acc.PrincipalBalance += calculatedInterest;
                            acc.CapitalizedInterestAmount += calculatedInterest;
                        }
                        else
                        {
                            acc.InterestBalance += calculatedInterest;
                        }
                        acc.LastInstallmentPaidDate = request.PostingDate;
                    }

                    if (calculatedPenal > 0)
                    {
                        acc.OverdueInterestBalance += calculatedPenal;
                        acc.LastPenalPostingDate = request.PostingDate.Date;
                    }

                    batchSnapshots.Add(snap);
                    _context.Entry(acc).State = EntityState.Modified;

                    totalBatchInterest += calculatedInterest;
                    totalBatchPenal += calculatedPenal;
                    if (acc.LoanRateID > 0)
                    {
                        if (calculatedInterest > 0)
                            schemeInterestTotals[acc.LoanRateID] = schemeInterestTotals.GetValueOrDefault(acc.LoanRateID, 0m) + calculatedInterest;
                        if (calculatedPenal > 0)
                            schemePenalTotals[acc.LoanRateID] = schemePenalTotals.GetValueOrDefault(acc.LoanRateID, 0m) + calculatedPenal;
                    }
                    processedCount++;
                    lastProcessedAccount = acc;
                }

                if (totalBatchInterest <= 0 && totalBatchPenal <= 0)
                {
                    await transaction.RollbackAsync();
                    return Ok(new { message = "नमुद केलेल्या तारखेपर्यंत नवीन व्याज आकारणी झाली नाही.", processedCount = 0, totalInterest = 0 });
                }

                await _context.SaveChangesAsync();

                // Accounting Voucher Posting (100% Dynamic Scheme-Wise Multi-Line Voucher)
                bool isSinglePosted = processedCount == 1 && lastProcessedAccount != null;
                LoanAccount? singlePostedAccount = isSinglePosted ? lastProcessedAccount : null;
                string singleBorrowerName = singlePostedAccount == null
                    ? string.Empty
                    : (singlePostedAccount.Customer != null
                        ? $"{singlePostedAccount.Customer.FirstName} {singlePostedAccount.Customer.LastName}".Trim()
                        : (singlePostedAccount.Member?.Customer != null
                            ? $"{singlePostedAccount.Member.Customer.FirstName} {singlePostedAccount.Member.Customer.LastName}".Trim()
                            : "N/A"));

                var branch = await _context.Branches.FindAsync(request.BranchID);
                string branchCode = branch?.BranchCode ?? "HQ";

                var activeYear = await Helpers.FinancialYearResolverHelper.ResolveActiveFinancialYearAsync(_context, request.PostingDate, null, User);
                string fy = "26-27";
                if (activeYear != null && !string.IsNullOrWhiteSpace(activeYear.YearCode))
                {
                    fy = activeYear.YearCode;
                }

                int count = await Helpers.VoucherNumberHelper.NextSequenceAsync(_context, $"{branchCode}-JV-{fy}-", 5);
                string voucherNo = $"{branchCode}-JV-{fy}-{count:D5}";

                string modeTag = request.PostingMode == "ForceCapitalize"
                    ? (isSinglePosted ? "[मुद्दलात]" : "[सर्व मुद्दलात]")
                    : (request.PostingMode == "ForceSeparate"
                        ? (isSinglePosted ? "[स्वतंत्र येणे व्याजात]" : "[सर्व स्वतंत्र येणे व्याजात]")
                        : (isSinglePosted ? "[योजनेनुसार]" : "[योजनेनुसार स्वयंचलित]"));

                string narration = isSinglePosted
                    ? $"एकल कर्ज व्याज आकारणी: {singlePostedAccount!.LoanAccountNo} - {singleBorrowerName} ({request.PostingDate:dd/MM/yyyy}) {modeTag}{(totalBatchPenal > 0 ? $" [दंड व्याज: ₹{totalBatchPenal:N2}]" : "")}{(manualOverrides.Count > 0 ? " [संपादित]" : "")}"
                    : $"बॅच कर्ज व्याज आकारणी (Loan Interest Run): {request.PostingDate:dd/MM/yyyy} - एकूण खाती: {processedCount} {modeTag}{(totalBatchPenal > 0 ? $" [दंड व्याज: ₹{totalBatchPenal:N2}]" : "")}{(manualOverrides.Count > 0 ? $" [{manualOverrides.Count} खाती संपादित]" : "")}";

                var voucher = new Voucher
                {
                    BranchID = request.BranchID,
                    VoucherNo = voucherNo,
                    VoucherDate = request.PostingDate,
                    VoucherType = "Journal",
                    Narration = narration,
                    TotalAmount = totalBatchInterest + totalBatchPenal,
                    Status = "Pending",
                    ApprovedBy = null,
                    ApprovedOn = null
                };
                _context.Vouchers.Add(voucher);
                await _context.SaveChangesAsync();

                // Group by scheme to create exact dynamic debit and credit lines
                var accountsByScheme = activeAccounts
                    .Where(a => a.LoanRateID > 0)
                    .GroupBy(a => a.LoanRateID)
                    .ToList();

                foreach (var group in accountsByScheme)
                {
                    if (!schemeRates.TryGetValue(group.Key, out var rate)) continue;

                    decimal schemeTotal = schemeInterestTotals.GetValueOrDefault(group.Key, 0m);
                    if (schemeTotal > 0)
                    {
                        bool isSchemeCapitalize = rate.InterestPostingType == "कर्जावर" || rate.InterestPostingType?.Contains("कर्ज") == true;
                        bool shouldCapitalize = request.PostingMode == "ForceCapitalize" ? true : (request.PostingMode == "ForceSeparate" ? false : (request.CapitalizeToPrincipal ? true : isSchemeCapitalize));

                        int debitLedgerId = shouldCapitalize
                            ? (rate.LoanLedgerID ?? 0)
                            : (rate.ReceivableInterestLedgerID ?? rate.LoanLedgerID ?? 0);
                        int creditLedgerId = rate.InterestLedgerID ?? 0;

                        if (debitLedgerId <= 0 || creditLedgerId <= 0) { await transaction.RollbackAsync(); return BadRequest($"कर्ज योजना '{rate.LoanType}' साठी मुद्दल/येणे व्याज किंवा व्याज उत्पन्न जी.एल. लेजर जोडलेले नाही."); }
                        _context.VoucherDetails.Add(new VoucherDetail
                        {
                            VoucherID = voucher.VoucherID,
                            LedgerID = debitLedgerId,
                            DrCr = "Dr",
                            Amount = schemeTotal,
                            CustomerID = isSinglePosted ? singlePostedAccount!.CustomerID : null,
                            MemberID = isSinglePosted ? singlePostedAccount!.MemberID : null
                        });
                        _context.VoucherDetails.Add(new VoucherDetail
                        {
                            VoucherID = voucher.VoucherID,
                            LedgerID = creditLedgerId,
                            DrCr = "Cr",
                            Amount = schemeTotal,
                            CustomerID = isSinglePosted ? singlePostedAccount!.CustomerID : null,
                            MemberID = isSinglePosted ? singlePostedAccount!.MemberID : null
                        });
                    }

                    decimal schemePenalTotal = schemePenalTotals.GetValueOrDefault(group.Key, 0m);
                    if (schemePenalTotal > 0)
                    {
                        int penalDebitLedgerId = rate.ReceivableInterestLedgerID ?? 0;
                        int penalCreditLedgerId = (rate.OverdueInterestLedgerID ?? 0) > 0
                            ? rate.OverdueInterestLedgerID!.Value
                            : (rate.InterestLedgerID ?? 0);

                        if (penalDebitLedgerId <= 0)
                        {
                            await transaction.RollbackAsync();
                            return BadRequest($"कर्ज योजना '{rate.LoanType}' साठी दंड व्याज बुक करण्यासाठी 'येणे व्याज खाते (Receivable Interest Ledger)' कर्ज दर पत्रकात जोडलेले नाही.");
                        }
                        if (penalCreditLedgerId <= 0)
                        {
                            await transaction.RollbackAsync();
                            return BadRequest($"कर्ज योजना '{rate.LoanType}' साठी दंड / व्याज उत्पन्न खाते जोडलेले नाही.");
                        }

                        _context.VoucherDetails.Add(new VoucherDetail
                        {
                            VoucherID = voucher.VoucherID,
                            LedgerID = penalDebitLedgerId,
                            DrCr = "Dr",
                            Amount = schemePenalTotal,
                            CustomerID = isSinglePosted ? singlePostedAccount!.CustomerID : null,
                            MemberID = isSinglePosted ? singlePostedAccount!.MemberID : null
                        });
                        _context.VoucherDetails.Add(new VoucherDetail
                        {
                            VoucherID = voucher.VoucherID,
                            LedgerID = penalCreditLedgerId,
                            DrCr = "Cr",
                            Amount = schemePenalTotal,
                            CustomerID = isSinglePosted ? singlePostedAccount!.CustomerID : null,
                            MemberID = isSinglePosted ? singlePostedAccount!.MemberID : null
                        });
                    }
                }

                await _context.SaveChangesAsync();

                string overrideSummary = manualOverrides.Count > 0
                    ? $" Overrides({manualOverrides.Count}): {string.Join("; ", manualOverrides.Take(20))}{(manualOverrides.Count > 20 ? "; ..." : "")}."
                    : string.Empty;

                // Keep Action = "LOAN_INTEREST_POSTING_BATCH" so VoucherRollbackAndDeleteService automatically rolls back both single & batch postings
                _context.AuditLogs.Add(new AuditLog
                {
                    UserID = 1,
                    Username = "Manager",
                    Action = "LOAN_INTEREST_POSTING_BATCH",
                    EntityName = "LoanAccount",
                    Timestamp = DateTime.Now,
                    EntityID = voucher.VoucherNo,
                    Details = $"{(isSinglePosted ? $"Single Loan Interest Posted ({singlePostedAccount!.LoanAccountNo})" : "Batch Loan Interest Posted")}: ₹{totalBatchInterest:N2} (Penal: ₹{totalBatchPenal:N2}) across {processedCount} account(s) on {request.PostingDate:dd/MM/yyyy}. Mode: {request.PostingMode}.{overrideSummary} {Services.VoucherRollbackAndDeleteService.BatchSnapshotPrefix}{System.Text.Json.JsonSerializer.Serialize(batchSnapshots)}]"
                });
                await Helpers.VoucherBalanceHelper.EnsureBalancedInContextAsync(_context, voucher.VoucherID, voucher.VoucherNo);
                _context.AuditLogs.Add(new AuditLog { UserID = 1, Username = "System", Action = "LOAN_INTEREST_BALANCE_VERIFIED", EntityName = "Voucher", EntityID = voucher.VoucherNo, Timestamp = DateTime.Now,
                });

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                string successMessage = isSinglePosted
                    ? $"खाते {singlePostedAccount!.LoanAccountNo} ({singleBorrowerName}) साठी ₹{(totalBatchInterest + totalBatchPenal):N2} व्याज आकारणी यशस्वीरित्या पोस्ट झाली!{(totalBatchPenal > 0 ? $" (दंड व्याज: ₹{totalBatchPenal:N2})" : "")}"
                    : $"एकूण {processedCount} कर्ज खात्यांवर ₹{(totalBatchInterest + totalBatchPenal):N2} व्याज आकारणी यशस्वीरित्या पोस्ट झाली!{(totalBatchPenal > 0 ? $" (दंड व्याज: ₹{totalBatchPenal:N2})" : "")}";

                return Ok(new
                {
                    message = successMessage,
                    processedCount,
                    totalBatchInterest,
                    totalBatchPenal,
                    voucherID = voucher.VoucherID,
                    voucherNo = voucherNo
                });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return BadRequest("व्याज आकारणी पोस्ट करताना त्रुटी आली: " + ex.Message);
            }
        }
    }

    public class LoanInterestOverrideItemDto
    {
        public int LoanAccountID { get; set; }
        public decimal CalculatedInterest { get; set; }
        public decimal CalculatedPenalInterest { get; set; }
    }

    public class LoanInterestPostingRequestDto
    {
        public int BranchID { get; set; } = 1;
        public int? LoanRateID { get; set; }
        public int? LoanAccountID { get; set; }
        public DateTime PostingDate { get; set; } = DateTime.Today;
        public bool CapitalizeToPrincipal { get; set; } = false;
        public string PostingMode { get; set; } = "SchemeDefault"; // SchemeDefault, ForceCapitalize, ForceSeparate
        public bool IncludePenalInterest { get; set; } = false;
        public string? Remarks { get; set; }
        public List<LoanInterestOverrideItemDto>? Items { get; set; }
    }

    public class LoanInterestPostingItemDto
    {
        public int LoanAccountID { get; set; }
        public string LoanAccountNo { get; set; } = string.Empty;
        public string MemberName { get; set; } = string.Empty;
        public string LoanSchemeName { get; set; } = string.Empty;
        public string PostingType { get; set; } = string.Empty; // कर्जावर (मुद्दल) किंवा येणे व्याजावर (व्याज)
        public string ImpactedLedgerName { get; set; } = string.Empty; // e.g. सोने तारण कर्ज खाते
        public decimal CurrentPrincipal { get; set; }
        public decimal InterestBearingPrincipal { get; set; }
        public decimal CapitalizedInterestAmount { get; set; }
        public bool ChargeInterestOnCapitalizedAmount { get; set; } = true;
        public decimal CurrentInterest { get; set; }
        public decimal InterestRate { get; set; }
        public DateTime LastDate { get; set; }
        public int DaysAccrued { get; set; }
        public decimal CalculatedInterest { get; set; }
        public decimal OriginalCalculatedInterest { get; set; }
        public decimal NewPrincipal { get; set; }
        public decimal NewInterest { get; set; }
        public decimal PenalInterestRate { get; set; }
        public int PenalDaysAccrued { get; set; }
        public decimal CurrentOverdueInterest { get; set; }
        public decimal CalculatedPenalInterest { get; set; }
        public decimal OriginalCalculatedPenalInterest { get; set; }
        public decimal NewOverdueInterest { get; set; }
    }

    public class LoanImportRowDto
    {
        public string CIFNo { get; set; } = string.Empty;
        public string SchemeName { get; set; } = string.Empty;
        public string LoanAccountNo { get; set; } = string.Empty;
        public DateTime OpeningDate { get; set; }
        public DateTime? FirstInstallmentDate { get; set; }
        public decimal SanctionedAmount { get; set; }
        public decimal? DisbursedAmount { get; set; }
        public decimal PrincipalBalance { get; set; }
        public decimal InterestBalance { get; set; }
        public decimal OverdueInterestBalance { get; set; }
        public int DurationMonths { get; set; }
        public decimal InterestRate { get; set; }
        public decimal InstallmentAmount { get; set; }
        public string InstallmentFrequency { get; set; } = "मासिक (Monthly)";
        public int NoOfInstallments { get; set; }
    }

    public class BulkDeleteLoanOpeningBalancesRequest
    {
        public List<int> LoanAccountIds { get; set; } = new();
    }

    public class LoanOpeningBalanceBulkImportRequestDto
    {
        public int BranchID { get; set; } = 1;
        public List<LoanOpeningBalanceDto> Items { get; set; } = new();
    }

    public class LoanGlReconciliationDto
    {
        public int BranchID { get; set; } = 1;
        public int LoanRateID { get; set; }
        public string SchemeName { get; set; } = string.Empty;
        public string LoanCode { get; set; } = string.Empty;
        public int? LoanLedgerID { get; set; }
        public string LoanLedgerName { get; set; } = string.Empty;
        public decimal GlPrincipalOpeningBalance { get; set; }
        public string GlOpeningBalanceType { get; set; } = "Dr";
        public decimal SlTotalPrincipalBalance { get; set; }
        public decimal SlTotalPurePrincipal { get; set; }
        public decimal SlTotalCapitalizedInterest { get; set; }
        public int TotalAccountsCount { get; set; }
        public decimal PrincipalDifference { get; set; } // GL - SL
        public string PrincipalStatus { get; set; } = "Pending"; // "Reconciled", "Pending", "Excess", "NoLedger"
        public string StatusMessage { get; set; } = string.Empty;

        // Interest Breakdown
        public int? ReceivableInterestLedgerID { get; set; }
        public string ReceivableInterestLedgerName { get; set; } = string.Empty;
        public decimal GlInterestOpeningBalance { get; set; }
        public decimal SlTotalInterestBalance { get; set; }
        public decimal InterestDifference { get; set; }
        public string InterestStatus { get; set; } = "Pending";
    }

    public class LoanGlReconciliationResponseDto
    {
        public LoanGlReconciliationDto Summary { get; set; } = new();
        public List<LoanGlReconciliationDto> Schemes { get; set; } = new();
    }
}
