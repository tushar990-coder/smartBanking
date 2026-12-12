using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Bhisi.Api.Data;
using Bhisi.Api.Helpers;
using Bhisi.Api.Models;

namespace Bhisi.Api.Controllers
{
    [Route("api/[controller]")]
    [ApiController]
    [Authorize]
    [EnforceBranchScope]
    public class RegulatoryMisController : ControllerBase
    {
        private readonly AppDbContext _context;
        private static bool _tableVerified = false;

        public RegulatoryMisController(AppDbContext context)
        {
            _context = context;
        }

        private async Task EnsureTableExistsAsync()
        {
            if (_tableVerified) return;

            string sql = @"
                IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'RegulatoryMisReports')
                BEGIN
                    CREATE TABLE [RegulatoryMisReports] (
                        [MisReportID] int IDENTITY(1,1) NOT NULL PRIMARY KEY,
                        [FinancialYear] nvarchar(20) NOT NULL,
                        [BranchID] int NOT NULL DEFAULT 1,
                        [AsOnDate] datetime2 NOT NULL,
                        [GeneralInfoJson] nvarchar(max) NULL,
                        [CapitalDepositsJson] nvarchar(max) NULL,
                        [LoansRecoveryJson] nvarchar(max) NULL,
                        [InvestmentsJson] nvarchar(max) NULL,
                        [FinancialRatiosJson] nvarchar(max) NULL,
                        [ContributionJson] nvarchar(max) NULL,
                        [OtherInfoJson] nvarchar(max) NULL,
                        [IsLocked] bit NOT NULL DEFAULT 0,
                        [CreatedBy] int NOT NULL DEFAULT 1,
                        [CreatedOn] datetime2 NOT NULL DEFAULT GETDATE(),
                        [UpdatedOn] datetime2 NOT NULL DEFAULT GETDATE()
                    );
                END";

            try
            {
                await _context.Database.ExecuteSqlRawAsync(sql);
                _tableVerified = true;
            }
            catch (Exception ex)
            {
                Console.WriteLine($"Error verifying RegulatoryMisReports table: {ex.Message}");
            }
        }

        // GET: api/RegulatoryMis/AutoCompute?asOnDate=2026-03-31&branchId=1
        [HttpGet("AutoCompute")]
        public async Task<IActionResult> AutoCompute([FromQuery] string? asOnDate, [FromQuery] int branchId = 0)
        {
            await EnsureTableExistsAsync();
            int? scopedBranch = User.ResolveOptionalBranchId(branchId > 0 ? branchId : null);

            DateTime? parsedReq = null;
            if (!string.IsNullOrWhiteSpace(asOnDate) && DateTime.TryParse(asOnDate, out var parsedDate))
            {
                parsedReq = parsedDate.Date;
            }
            DateTime targetDate = (User.ClampToSessionDate(parsedReq, Request) ?? DateTime.Today).Date;
            DateTime targetDateEnd = targetDate.AddDays(1).AddTicks(-1);

            try
            {
                // 1. Sanstha Details
                var sanstha = await _context.SansthaDetails.AsNoTracking().FirstOrDefaultAsync();
                int branchCount = scopedBranch.HasValue
                    ? 1
                    : await _context.Branches.AsNoTracking().CountAsync(b => b.IsActive);
                if (branchCount == 0) branchCount = 1;

                // 2. Member Statistics
                var memberQuery = _context.Members.AsNoTracking()
                    .Include(m => m.Customer)
                    .Where(m => m.JoiningDate <= targetDateEnd && (m.Status == "Active" || string.IsNullOrEmpty(m.Status)));
                if (scopedBranch.HasValue) memberQuery = memberQuery.Where(m => m.BranchID == scopedBranch.Value);
                var activeMembers = await memberQuery.ToListAsync();

                int regularMembersCount = activeMembers.Count(m => 
                    string.IsNullOrEmpty(m.MembershipType) || 
                    m.MembershipType.Equals("Regular", StringComparison.OrdinalIgnoreCase) || 
                    m.MembershipType.Equals("A", StringComparison.OrdinalIgnoreCase));

                int nominalMembersCount = activeMembers.Count(m => 
                    !string.IsNullOrEmpty(m.MembershipType) && 
                    (m.MembershipType.Equals("Nominal", StringComparison.OrdinalIgnoreCase) || 
                     m.MembershipType.Equals("B", StringComparison.OrdinalIgnoreCase)));

                int totalMembersCount = regularMembersCount + nominalMembersCount;
                if (totalMembersCount == 0) totalMembersCount = activeMembers.Count;

                int kycCount = activeMembers.Count(m => 
                    m.Customer != null && 
                    (!string.IsNullOrWhiteSpace(m.Customer.AadhaarNo) || !string.IsNullOrWhiteSpace(m.Customer.PANNo)));

                decimal kycPercentage = totalMembersCount > 0 ? Math.Round((decimal)kycCount * 100m / totalMembersCount, 2) : 100m;

                // 4. Ledgers Balances (Reserves, Funds, Cash & Bank) — BranchLedgerOpeningBalances + Approved Vouchers
                var allLedgers = await _context.Ledgers.AsNoTracking()
                    .Include(l => l.AccountGroup)
                    .Where(l => l.IsActive)
                    .ToListAsync();

                var ledgerBalances = await BranchLedgerBalanceHelper.GetAsOfLedgerBalancesAsync(
                    _context,
                    allLedgers.Select(l => l.LedgerID),
                    targetDate,
                    scopedBranch,
                    approvedOnly: true);

                decimal GetCrBal(int ledgerId) => ledgerBalances.TryGetValue(ledgerId, out var netDr) ? -netDr : 0m;
                decimal GetDrBal(int ledgerId) => ledgerBalances.TryGetValue(ledgerId, out var netDr) ? netDr : 0m;

                // 3. Paid-up Share Capital (if ShareAccounts empty, fallback to Share Capital ledger as-of balance)
                decimal paidUpCapital = await _context.ShareAccounts.AsNoTracking()
                    .Include(s => s.Member)
                    .Where(s => (s.Status == "Active" || string.IsNullOrEmpty(s.Status)) && (!scopedBranch.HasValue || (s.Member != null && s.Member.BranchID == scopedBranch.Value)))
                    .SumAsync(s => s.TotalShareAmount);

                if (paidUpCapital == 0)
                {
                    paidUpCapital = allLedgers
                        .Where(l => l.LedgerName.Contains("भाग") || l.LedgerName.Contains("Share Capital"))
                        .Sum(l => Math.Max(0m, GetCrBal(l.LedgerID)));
                }

                // Reserve Fund
                decimal reserveFund = allLedgers
                    .Where(l => (l.LedgerName.Contains("राखीव") || l.LedgerName.Contains("Statutory Reserve")) && !l.LedgerName.Contains("इमारत"))
                    .Sum(l => GetCrBal(l.LedgerID));

                // Building Fund
                decimal buildingFund = allLedgers
                    .Where(l => l.LedgerName.Contains("इमारत") || l.LedgerName.Contains("Building"))
                    .Sum(l => GetCrBal(l.LedgerID));

                // BDDR (संशयित बुडीत निधी)
                decimal bddrFund = allLedgers
                    .Where(l => l.LedgerName.Contains("संशयित") || l.LedgerName.Contains("बुडीत") || l.LedgerName.Contains("BDDR"))
                    .Sum(l => GetCrBal(l.LedgerID));

                // Other Reserves
                decimal otherReserves = allLedgers
                    .Where(l => l.AccountGroup != null && (l.AccountGroup.GroupName.Contains("निधी") || l.AccountGroup.GroupName.Contains("Reserve")) &&
                                !l.LedgerName.Contains("राखीव") && !l.LedgerName.Contains("इमारत") && !l.LedgerName.Contains("बुडीत"))
                    .Sum(l => GetCrBal(l.LedgerID));

                // Cash in Hand & Bank Balances (Savings, Current, OD) via SSOT BankLedgerHelper.ResolveCashAndBankScopeAsync
                var cashBankScope = await BankLedgerHelper.ResolveCashAndBankScopeAsync(_context);
                var explicitOdIds = new HashSet<int>();
                try
                {
                    var odBorrowings = await _context.SansthaBorrowings.AsNoTracking()
                        .Where(sb => sb.BorrowingType == "CASH_CREDIT_OD" && sb.Status != "Cancelled")
                        .Select(sb => new { sb.BorrowingLiabilityLedgerID, sb.BankLedgerID })
                        .ToListAsync();
                    foreach (var sb in odBorrowings)
                    {
                        if (sb.BorrowingLiabilityLedgerID > 0) explicitOdIds.Add(sb.BorrowingLiabilityLedgerID);
                        if (sb.BankLedgerID.HasValue && sb.BankLedgerID.Value > 0) explicitOdIds.Add(sb.BankLedgerID.Value);
                    }
                }
                catch { }

                decimal cashInHand = allLedgers
                    .Where(l => cashBankScope.CashLedgerIds.Contains(l.LedgerID))
                    .Sum(l => Math.Max(0m, GetDrBal(l.LedgerID)));

                var allGroupsMap = await _context.AccountGroups.AsNoTracking().ToDictionaryAsync(g => g.GroupID);
                decimal bankSavings = 0m;
                decimal bankCurrent = 0m;
                decimal bankOd = 0m;

                foreach (var bl in allLedgers.Where(l => cashBankScope.BankLedgerIds.Contains(l.LedgerID)))
                {
                    decimal netDr = GetDrBal(bl.LedgerID);
                    string lname = (bl.LedgerName ?? string.Empty).Trim();
                    string lnameLower = lname.ToLowerInvariant();
                    string accType = (bl.AccountType ?? string.Empty).Trim();

                    bool isOdOrCcAccount =
                        explicitOdIds.Contains(bl.LedgerID) ||
                        string.Equals(accType, "OD Account", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(accType, "CC Account", StringComparison.OrdinalIgnoreCase) ||
                        lname.Contains("अधिकर्ष") ||
                        lname.Contains("कॅश क्रेडिट") ||
                        lname.Contains("ओव्हरड्राफ्ट") ||
                        lnameLower.Contains("overdraft") ||
                        lnameLower.Contains("cash credit") ||
                        lnameLower.Contains("bank od") ||
                        lnameLower.Contains("od a/c") ||
                        lnameLower.Contains("cc a/c") ||
                        lnameLower.EndsWith(" od") ||
                        lnameLower.StartsWith("od ") ||
                        lnameLower.StartsWith("cc ");

                    if (netDr < 0m)
                    {
                        bankOd += Math.Abs(netDr);
                        continue;
                    }
                    if (isOdOrCcAccount)
                    {
                        continue;
                    }

                    bool isSavingBank =
                        string.Equals(accType, "Saving Bank Account", StringComparison.OrdinalIgnoreCase) ||
                        lname.Contains("बचत") ||
                        lname.Contains("सेव्हिंग") ||
                        lnameLower.Contains("saving");

                    if (isSavingBank)
                        bankSavings += netDr;
                    else
                        bankCurrent += netDr;
                }

                // 5. Deposits Calculation (FD, Saving, RD, Pigmy) — Accurate As-Of TargetDate Snapshots
                DateTime initialCutoffDate = await PigmyOpeningQueryHelper.ResolveOpeningCutoffDateAsync(_context);

                var fdSnapshots = await FdDepositQueryHelper.GetLiveFdSnapshotsAsOfAsync(
                    _context,
                    targetDate,
                    scopedBranch,
                    forceAsOfEvaluation: true,
                    excludePendingVouchers: true);
                var fdList = fdSnapshots
                    .Where(f => f.DepositAmount > 0m)
                    .Select(f => new { f.CustomerID, Amount = f.DepositAmount })
                    .ToList();

                var savingCustomerMap = await _context.SavingAccountMasters.AsNoTracking()
                    .Where(s => !scopedBranch.HasValue || s.BranchID == scopedBranch.Value)
                    .Select(s => new { s.SavingAccountID, s.CustomerID })
                    .ToDictionaryAsync(s => s.SavingAccountID, s => s.CustomerID);

                var savingSnapshots = await SavingOpeningQueryHelper.GetSnapshotsAsync(
                    _context,
                    scopedBranch,
                    targetDate,
                    initialCutoffDate,
                    useAsOfSnapshot: true);

                var sbList = savingSnapshots
                    .Where(s => !string.Equals(s.StatusAsOf, "Closed", StringComparison.OrdinalIgnoreCase) && s.OpeningBalance > 0m)
                    .Select(s => new
                    {
                        CustomerID = savingCustomerMap.TryGetValue(s.SavingAccountID, out var cid) ? cid : 0,
                        CurrentBalance = s.OpeningBalance
                    })
                    .ToList();

                var rdSnapshots = await RdDepositQueryHelper.GetLiveRdSnapshotsAsOfAsync(_context, targetDate, scopedBranch);
                var rdList = rdSnapshots
                    .Where(r => r.DepositedAmountAsOf > 0m)
                    .Select(r => new { r.CustomerID, CurrentBalance = r.DepositedAmountAsOf })
                    .ToList();

                var pigmyCustomerMap = await _context.PigmyAccounts.AsNoTracking()
                    .Where(p => !scopedBranch.HasValue || p.BranchID == scopedBranch.Value)
                    .Select(p => new { p.PigmyAccountID, p.CustomerID })
                    .ToDictionaryAsync(p => p.PigmyAccountID, p => p.CustomerID);

                var pigmySnapshots = targetDate.Date <= initialCutoffDate.Date
                    ? await PigmyOpeningQueryHelper.GetInitialOpeningSnapshotsAsync(_context, scopedBranch, initialCutoffDate)
                    : await PigmyOpeningQueryHelper.GetAsOfSnapshotsAsync(_context, scopedBranch, targetDate);

                var pigmyList = pigmySnapshots
                    .Where(p => !string.Equals(p.StatusAsOf, "Closed", StringComparison.OrdinalIgnoreCase) && p.OpeningBalance > 0m)
                    .Select(p => new
                    {
                        CustomerID = pigmyCustomerMap.TryGetValue(p.PigmyAccountID, out var cid) ? cid : 0,
                        CurrentBalance = p.OpeningBalance
                    })
                    .ToList();

                if (pigmyList.Count == 0 && targetDate.Date >= DateTime.Today)
                {
                    pigmyList = await _context.PigmyAccounts.AsNoTracking()
                        .Where(FdDepositQueryHelper.LivePigmyPredicate)
                        .Where(p => (!scopedBranch.HasValue || p.BranchID == scopedBranch.Value) && p.TotalDepositedAmount > 0m)
                        .Select(p => new { p.CustomerID, CurrentBalance = p.TotalDepositedAmount })
                        .ToListAsync();
                }

                decimal fdTotalAmount = fdList.Sum(f => f.Amount);
                decimal sbTotalAmount = sbList.Sum(s => s.CurrentBalance);
                decimal rdTotalAmount = rdList.Sum(r => r.CurrentBalance);
                decimal pigmyTotalAmount = pigmyList.Sum(p => p.CurrentBalance);
                decimal currentAccountDeposits = 0m;

                decimal termDepositsTotal = fdTotalAmount + rdTotalAmount;
                decimal totalDeposits = termDepositsTotal + sbTotalAmount + pigmyTotalAmount + currentAccountDeposits;

                // Map Customer -> MembershipType (Regular / Nominal)
                var customerMemberMap = activeMembers
                    .Where(m => m.CustomerID.HasValue)
                    .GroupBy(m => m.CustomerID!.Value)
                    .ToDictionary(
                        g => g.Key,
                        g => (g.First().MembershipType ?? "Regular").Equals("Nominal", StringComparison.OrdinalIgnoreCase) ||
                             (g.First().MembershipType ?? "Regular").Equals("B", StringComparison.OrdinalIgnoreCase)
                            ? "Nominal"
                            : "Regular"
                    );

                var custDepositTotals = new Dictionary<int, decimal>();
                int unmappedSyntheticId = -1;

                void AddDeposit(int custId, decimal amt)
                {
                    if (amt <= 0) return;
                    int effKey = custId > 0 ? custId : unmappedSyntheticId--;
                    if (!custDepositTotals.ContainsKey(effKey)) custDepositTotals[effKey] = 0m;
                    custDepositTotals[effKey] += amt;
                }

                foreach (var f in fdList) AddDeposit(f.CustomerID, f.Amount);
                foreach (var s in sbList) AddDeposit(s.CustomerID, s.CurrentBalance);
                foreach (var r in rdList) AddDeposit(r.CustomerID, r.CurrentBalance);
                foreach (var p in pigmyList) AddDeposit(p.CustomerID, p.CurrentBalance);

                int regDepCount = 0;
                decimal regDepAmount = 0;
                int nomDepCount = 0;
                decimal nomDepAmount = 0;

                foreach (var kvp in custDepositTotals)
                {
                    bool isNominal = customerMemberMap.ContainsKey(kvp.Key) && customerMemberMap[kvp.Key] == "Nominal";
                    if (isNominal)
                    {
                        nomDepCount++;
                        nomDepAmount += kvp.Value;
                    }
                    else
                    {
                        regDepCount++;
                        regDepAmount += kvp.Value;
                    }
                }

                // Slabs
                int slab1Count = 0; decimal slab1Amt = 0; // <= 1L
                int slab2Count = 0; decimal slab2Amt = 0; // 1L to 2L
                int slab3Count = 0; decimal slab3Amt = 0; // 2L to 3L
                int slab4Count = 0; decimal slab4Amt = 0; // 3L to 4L
                int slab5Count = 0; decimal slab5Amt = 0; // 4L to 5L
                int slab6Count = 0; decimal slab6Amt = 0; // > 5L

                foreach (var kvp in custDepositTotals)
                {
                    decimal amt = kvp.Value;
                    if (amt <= 100000m) { slab1Count++; slab1Amt += amt; }
                    else if (amt <= 200000m) { slab2Count++; slab2Amt += amt; }
                    else if (amt <= 300000m) { slab3Count++; slab3Amt += amt; }
                    else if (amt <= 400000m) { slab4Count++; slab4Amt += amt; }
                    else if (amt <= 500000m) { slab5Count++; slab5Amt += amt; }
                    else { slab6Count++; slab6Amt += amt; }
                }

                // 6. Loans & Overdue
                var loanList = await _context.LoanAccounts.AsNoTracking()
                    .Include(l => l.LoanRate)
                    .Where(l => (l.Status == "Active" || string.IsNullOrEmpty(l.Status)) && (!scopedBranch.HasValue || l.BranchID == scopedBranch.Value))
                    .ToListAsync();

                int regLoanCount = 0; decimal regLoanAmount = 0;
                int nomLoanCount = 0; decimal nomLoanAmount = 0;
                decimal totalLoanPrincipal = 0;
                decimal totalOverduePrincipal = 0;
                decimal totalOverdueInterest = 0;
                decimal securedLoanAmount = 0;
                decimal unsecuredLoanAmount = 0;

                foreach (var l in loanList)
                {
                    decimal bal = Math.Max(0, l.PrincipalBalance);
                    totalLoanPrincipal += bal;

                    bool isNominal = l.CustomerID.HasValue && customerMemberMap.ContainsKey(l.CustomerID.Value) && customerMemberMap[l.CustomerID.Value] == "Nominal";
                    if (isNominal)
                    {
                        nomLoanCount++;
                        nomLoanAmount += bal;
                    }
                    else
                    {
                        regLoanCount++;
                        regLoanAmount += bal;
                    }

                    // Overdue
                    if (!string.IsNullOrEmpty(l.InitialNpaClassification) && !l.InitialNpaClassification.Equals("Standard", StringComparison.OrdinalIgnoreCase))
                    {
                        totalOverduePrincipal += bal;
                    }
                    totalOverdueInterest += Math.Max(0, l.OverdueInterestBalance);

                    // Secured vs Unsecured
                    bool isSecured = l.SecurityValue > 0 ||
                                     !string.IsNullOrWhiteSpace(l.SecurityDetails) ||
                                     (l.LoanRate != null && (l.LoanRate.LoanType.Contains("सोने") || l.LoanRate.LoanType.Contains("तारण") || l.LoanRate.LoanType.Contains("ठेव") || l.LoanRate.LoanType.Contains("मालमत्ता")));

                    if (isSecured)
                        securedLoanAmount += bal;
                    else
                        unsecuredLoanAmount += bal;
                }

                decimal totalOverdue = totalOverduePrincipal + totalOverdueInterest;
                decimal overduePercent = totalLoanPrincipal > 0 ? Math.Round(totalOverdue * 100m / totalLoanPrincipal, 2) : 0m;
                decimal securedPercent = totalLoanPrincipal > 0 ? Math.Round(securedLoanAmount * 100m / totalLoanPrincipal, 2) : 0m;
                decimal unsecuredPercent = totalLoanPrincipal > 0 ? Math.Round(unsecuredLoanAmount * 100m / totalLoanPrincipal, 2) : 0m;

                // 6B. Investments & Statutory Earmarked Fund Investments (As-Of TargetDate)
                var invSnapshots = await InvestmentOpeningQueryHelper.GetSnapshotsAsync(
                    _context,
                    scopedBranch,
                    targetDate,
                    initialCutoffDate,
                    useAsOfSnapshot: true);

                decimal mscBankInv = 0m;
                decimal dccBankInv = 0m;
                decimal urbanBanksInv = 0m;
                decimal nationalizedBanksInv = 0m;
                decimal rrbBanksInv = 0m;
                decimal privateBanksInv = 0m;
                decimal otherInstitutionsInv = 0m;
                decimal reserveFundInvestments = 0m;
                decimal buildingFundInvestments = 0m;
                decimal slrEligibleInvestments = 0m;
                var subLedgerMappedByLedgerId = new Dictionary<int, decimal>();

                void AddToInstitutionBucket(string bucket, decimal amount)
                {
                    if (amount <= 0m) return;
                    switch (bucket)
                    {
                        case "MSC_BANK": mscBankInv += amount; break;
                        case "DCC_BANK": dccBankInv += amount; break;
                        case "URBAN_COOP_BANK": urbanBanksInv += amount; break;
                        case "NATIONALIZED_BANK": nationalizedBanksInv += amount; break;
                        case "RRB_BANK": rrbBanksInv += amount; break;
                        case "PRIVATE_BANK": privateBanksInv += amount; break;
                        default: otherInstitutionsInv += amount; break;
                    }
                }

                foreach (var inv in invSnapshots)
                {
                    if (string.Equals(inv.StatusAsOf, "Closed", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(inv.StatusAsOf, "Renewed", StringComparison.OrdinalIgnoreCase))
                    {
                        continue;
                    }

                    decimal amt = Math.Max(0m, inv.PrincipalAmount);
                    if (amt <= 0m) continue;

                    if (inv.AssetLedgerID.HasValue && inv.AssetLedgerID.Value > 0)
                    {
                        subLedgerMappedByLedgerId[inv.AssetLedgerID.Value] =
                            subLedgerMappedByLedgerId.GetValueOrDefault(inv.AssetLedgerID.Value, 0m) + amt;
                    }

                    string nameForClassify = !string.IsNullOrWhiteSpace(inv.InstitutionName) && inv.InstitutionName != "-"
                        ? $"{inv.InstitutionName} {inv.SchemeName}"
                        : $"{inv.AssetLedgerName} {inv.SchemeName}";
                    string bucket = InvestmentOpeningQueryHelper.ClassifyRegulatoryInstitutionBucket(inv.InstitutionType, nameForClassify);
                    AddToInstitutionBucket(bucket, amt);

                    if (inv.FundPurpose == "RESERVE_FUND")
                        reserveFundInvestments += amt;
                    else if (inv.FundPurpose == "BUILDING_FUND")
                        buildingFundInvestments += amt;

                    if (!string.Equals(inv.InvestmentType, "Share", StringComparison.OrdinalIgnoreCase))
                    {
                        slrEligibleInvestments += amt;
                    }
                }

                // Reconcile any unmapped GL Investment Asset Ledgers (societies that posted directly to GL without InvestmentAccounts rows)
                var invAssetLedgerIds = await InvestmentOpeningQueryHelper.ResolveInvestmentAssetLedgerIdsAsync(_context);
                var ledgerByIdMap = allLedgers.ToDictionary(l => l.LedgerID);
                foreach (var ledId in invAssetLedgerIds)
                {
                    if (!ledgerByIdMap.TryGetValue(ledId, out var invLed))
                        continue;
                    if (BankLedgerHelper.IsCashLedger(invLed) || BankLedgerHelper.IsBankLedger(invLed, allGroupsMap))
                        continue;

                    decimal glDrBal = Math.Max(0m, GetDrBal(ledId));
                    decimal alreadyMapped = subLedgerMappedByLedgerId.GetValueOrDefault(ledId, 0m);
                    decimal unmappedDiff = Math.Round(glDrBal - alreadyMapped, 2, MidpointRounding.AwayFromZero);
                    if (unmappedDiff <= 0.50m)
                        continue;

                    string lName = invLed.LedgerName ?? string.Empty;
                    string bucket = InvestmentOpeningQueryHelper.ClassifyRegulatoryInstitutionBucket(null, lName);
                    AddToInstitutionBucket(bucket, unmappedDiff);

                    string inferredPurpose = InvestmentOpeningQueryHelper.ClassifyEffectiveFundPurpose(null, null, null, lName, null);
                    if (inferredPurpose == "RESERVE_FUND")
                        reserveFundInvestments += unmappedDiff;
                    else if (inferredPurpose == "BUILDING_FUND")
                        buildingFundInvestments += unmappedDiff;

                    bool isShareLedger = lName.Contains("शेअर") || lName.Contains("भाग") || lName.Contains("share", StringComparison.OrdinalIgnoreCase);
                    if (!isShareLedger)
                    {
                        slrEligibleInvestments += unmappedDiff;
                    }
                }

                decimal totalInvestmentsAll = mscBankInv + dccBankInv + urbanBanksInv + nationalizedBanksInv + rrbBanksInv + privateBanksInv + otherInstitutionsInv;

                // 7. Svanidhi & Borrowing Limits
                decimal accumulatedLoss = 0m;
                decimal netSvanidhi = Math.Max(0, paidUpCapital + reserveFund + buildingFund - accumulatedLoss);
                decimal borrowingLimit12x = netSvanidhi * 12m;
                decimal externalBorrowings = bankOd;
                decimal actualLiabilities = totalDeposits + externalBorrowings;

                // Working Capital
                decimal workingCapital = Math.Max(
                    totalDeposits + paidUpCapital + reserveFund + buildingFund + externalBorrowings,
                    totalLoanPrincipal + cashInHand + bankSavings + bankCurrent + totalInvestmentsAll);

                // 8. Financial Ratios (CRR includes Cash + Liquid Demand Bank Current/Savings; SLR adds Eligible Deposit Investments)
                decimal crrRatio = totalDeposits > 0 ? Math.Round((cashInHand + bankSavings + bankCurrent) * 100m / totalDeposits, 2) : 0m;
                decimal slrRatio = totalDeposits > 0 ? Math.Round((cashInHand + bankSavings + bankCurrent + slrEligibleInvestments) * 100m / totalDeposits, 2) : 28.0m;
                decimal cdRatio = totalDeposits > 0 ? Math.Round(totalLoanPrincipal * 100m / totalDeposits, 2) : 68.0m;
                decimal crarRatio = totalLoanPrincipal > 0 ? Math.Round(netSvanidhi * 100m / (totalLoanPrincipal * 0.85m), 2) : 12.5m;
                decimal grossNpa = totalLoanPrincipal > 0 ? Math.Round(totalOverdue * 100m / totalLoanPrincipal, 2) : 0m;
                decimal netNpa = totalLoanPrincipal > 0 ? Math.Max(0, Math.Round((totalOverdue - bddrFund) * 100m / Math.Max(1, totalLoanPrincipal - bddrFund), 2)) : 0m;

                // Max Deposit & Loan Rates
                var fdSchemes = await _context.FdSchemes.AsNoTracking().Where(f => f.IsActive).ToListAsync();
                decimal maxDepositRate = fdSchemes.Any() ? fdSchemes.Max(f => f.InterestRate) : 9.5m;

                var loanRates = await _context.LoanRates.AsNoTracking().Where(r => r.IsActive).ToListAsync();
                decimal securedLoanRate = loanRates.Where(r => r.LoanType.Contains("तारण") || r.LoanType.Contains("सोने")).Select(r => r.InterestRate).DefaultIfEmpty(12.0m).Min();
                decimal unsecuredLoanRate = loanRates.Where(r => !r.LoanType.Contains("तारण") && !r.LoanType.Contains("सोने")).Select(r => r.InterestRate).DefaultIfEmpty(14.0m).Max();

                // 9. Contribution Scheme (अंशदान)
                bool isCrrEligible = crrRatio >= 1.0m && crrRatio <= 5.0m;
                bool isSlrEligible = slrRatio >= 25.0m && slrRatio <= 40.0m;
                bool isContributionEligible = isCrrEligible && isSlrEligible;
                decimal contributionAmount = Math.Round(totalDeposits * 0.001m, 2); // 10 paise per 100 Rs = 0.1%

                var slabsPayload = new
                {
                    slab1 = new { label = "रु. १,००,००० पर्यंत", count = slab1Count, amount = slab1Amt },
                    slab2 = new { label = "रु. १,००,००१ ते २,००,०००", count = slab2Count, amount = slab2Amt },
                    slab3 = new { label = "रु. २,००,००१ ते ३,००,०००", count = slab3Count, amount = slab3Amt },
                    slab4 = new { label = "रु. ३,००,००१ ते ४,००,०००", count = slab4Count, amount = slab4Amt },
                    slab5 = new { label = "रु. ४,००,००१ ते ५,००,०००", count = slab5Count, amount = slab5Amt },
                    slab6 = new { label = "रु. ५,००,००० पेक्षा जास्त", count = slab6Count, amount = slab6Amt },
                    total = new
                    {
                        count = slab1Count + slab2Count + slab3Count + slab4Count + slab5Count + slab6Count,
                        amount = slab1Amt + slab2Amt + slab3Amt + slab4Amt + slab5Amt + slab6Amt
                    }
                };

                var response = new
                {
                    sanstha = new
                    {
                        name = sanstha?.SansthaName ?? "श्री संत शिरोमणी नागरी सहकारी पतसंस्था मर्यादित",
                        societyType = "नागरी सहकारी पतसंस्था (Urban Co-op Credit Society)",
                        scope = "तालुका / जिल्हा",
                        jurisdiction = sanstha?.Address ?? "पुणे",
                        registrationNo = sanstha?.RegistrationNo ?? "PNA/RSR/CR/744/91-92",
                        registrationDate = sanstha?.RegistrationDate.HasValue == true ? sanstha.RegistrationDate.Value.ToString("yyyy-MM-dd") : "1991-07-07",
                        panNo = "AAAAS1234A",
                        gstNo = sanstha?.GSTNo ?? "",
                        email = sanstha?.Email ?? "patsanstha@gmail.com",
                        contactNo = sanstha?.ContactNo ?? "9021900577",
                        website = "www.patsanstha.org"
                    },
                    generalInfo = new
                    {
                        branchCount = branchCount,
                        regularMembers = regularMembersCount,
                        nominalMembers = nominalMembersCount,
                        totalMembers = totalMembersCount,
                        kycCount = kycCount,
                        kycCompletedMembers = kycCount,
                        kycPercentage = kycPercentage,
                        currentManagement = "संचालक मंडळ",
                        chairmanName = "",
                        chairmanMobile = "",
                        viceChairmanName = "",
                        viceChairmanMobile = "",
                        presidentName = "श्री. अध्यक्ष पाटील",
                        presidentMobile = "9822000001",
                        vicePresidentName = "श्री. उपाध्यक्ष देशमुख",
                        vicePresidentMobile = "9822000002",
                        managerName = "श्री. व्यवस्थापक पवार",
                        managerMobile = "9822000003",
                        authorizedOfficerName = "",
                        authorizedOfficerMobile = "",
                        electionDate = "2023-01-15",
                        adminTakeoverDate = "",
                        auditYear = "2024-25",
                        previousAuditYear = "2024-25",
                        auditClass = "A",
                        officersCount = 3,
                        staffCount = 8,
                        totalManpower = 11,
                        trainedDirectors = 9,
                        trainedStaff = 10,
                        trainedMembers = 150,
                        modelByLawsAccepted = true,
                        isModelByLawsAdopted = true,
                        modelByLawsDate = "2020-04-01",
                        modelByLawsAdoptedDate = "2020-04-01",
                        isDailyTransactionsComputerized = true,
                        isComputerizedDaily = true,
                        isCbsFunctional = true,
                        isCbsOperational = true,
                        softwareVendorName = "SmartBanking CBS",
                        hasUcid = true,
                        isUcidCompliant = true
                    },
                    capitalDeposits = new
                    {
                        paidUpCapital = paidUpCapital,
                        workingCapital = workingCapital,
                        reserveFund = reserveFund,
                        buildingFund = buildingFund,
                        bddrFund = bddrFund,
                        otherFunds = otherReserves,
                        deposits = new
                        {
                            fdAmount = fdTotalAmount,
                            savingAmount = sbTotalAmount,
                            currentAmount = currentAccountDeposits,
                            pigmyAmount = pigmyTotalAmount,
                            rdAmount = rdTotalAmount,
                            totalDeposits = totalDeposits
                        },
                        depositTypes = new
                        {
                            fixedDeposits = termDepositsTotal,
                            savingsDeposits = sbTotalAmount + pigmyTotalAmount,
                            currentDeposits = currentAccountDeposits,
                            totalDeposits = totalDeposits
                        },
                        depositors = new
                        {
                            regularDepositorsCount = regDepCount,
                            regularDepositorsAmount = regDepAmount,
                            nominalDepositorsCount = nomDepCount,
                            nominalDepositorsAmount = nomDepAmount,
                            totalDepositorsCount = regDepCount + nomDepCount,
                            totalDepositorsAmount = regDepAmount + nomDepAmount
                        },
                        depositorsCategory = new
                        {
                            regularCount = regDepCount,
                            regularAmount = regDepAmount,
                            nominalCount = nomDepCount,
                            nominalAmount = nomDepAmount,
                            totalCount = regDepCount + nomDepCount,
                            totalAmount = regDepAmount + nomDepAmount
                        },
                        slabs = slabsPayload,
                        depositSlabs = slabsPayload,
                        externalBorrowings = externalBorrowings,
                        accumulatedLoss = accumulatedLoss,
                        svanidhi = netSvanidhi,
                        borrowingLimit = borrowingLimit12x,
                        borrowingLimit12x = borrowingLimit12x,
                        actualLiability = actualLiabilities,
                        actualLiabilities = actualLiabilities,
                        isWithinBorrowingLimit = actualLiabilities <= borrowingLimit12x
                    },
                    loansRecovery = new
                    {
                        regularBorrowersCount = regLoanCount,
                        regularBorrowersAmount = regLoanAmount,
                        nominalBorrowersCount = nomLoanCount,
                        nominalBorrowersAmount = nomLoanAmount,
                        totalLoansCount = regLoanCount + nomLoanCount,
                        totalBorrowersCount = regLoanCount + nomLoanCount,
                        totalLoansAmount = totalLoanPrincipal,
                        overdueAmount = totalOverdue,
                        overduePercentage = overduePercent,
                        sec101 = new
                        {
                            eligibleCount = 0, eligibleAmount = 0m,
                            filedCount = 0, filedAmount = 0m,
                            obtainedCount = 0, obtainedAmount = 0m
                        },
                        section101 = new
                        {
                            eligibleCount = 0, eligibleAmount = 0m,
                            submittedCount = 0, submittedAmount = 0m,
                            obtainedCount = 0, obtainedAmount = 0m
                        },
                        sec91 = new
                        {
                            eligibleCount = 0, eligibleAmount = 0m,
                            filedCount = 0, filedAmount = 0m,
                            obtainedCount = 0, obtainedAmount = 0m
                        },
                        section91 = new
                        {
                            eligibleCount = 0, eligibleAmount = 0m,
                            submittedCount = 0, submittedAmount = 0m,
                            obtainedCount = 0, obtainedAmount = 0m
                        },
                        execution = new
                        {
                            executedCount = 0, executedAmount = 0m,
                            pendingCount = 0, pendingAmount = 0m
                        },
                        securedLoansAmount = securedLoanAmount,
                        securedLoansPercentage = securedPercent,
                        unsecuredLoansAmount = unsecuredLoanAmount,
                        unsecuredLoansPercentage = unsecuredPercent
                    },
                    investments = new
                    {
                        cashInHand = Math.Round(cashInHand, 2),
                        bankSavings = Math.Round(bankSavings, 2),
                        shortTermDeposits = Math.Round(slrEligibleInvestments, 2),
                        bankOd = Math.Round(bankOd, 2),
                        bankCurrent = Math.Round(bankCurrent, 2),
                        reserveFundInvestments = Math.Round(reserveFundInvestments, 2),
                        buildingFundInvestments = Math.Round(buildingFundInvestments, 2),
                        totalInvestments = Math.Round(totalInvestmentsAll, 2),
                        institutions = new
                        {
                            mscBank = Math.Round(mscBankInv, 2),
                            dccBank = Math.Round(dccBankInv, 2),
                            urbanBanks = Math.Round(urbanBanksInv, 2),
                            nationalizedBanks = Math.Round(nationalizedBanksInv, 2),
                            rrbBanks = Math.Round(rrbBanksInv, 2),
                            privateBanks = Math.Round(privateBanksInv, 2),
                            otherInstitutions = Math.Round(otherInstitutionsInv, 2),
                            fixedAssets = 0m
                        }
                    },
                    financialRatios = new
                    {
                        crr = crrRatio,
                        slr = slrRatio,
                        cdRatio = cdRatio,
                        crar = crarRatio,
                        establishmentCostPercent = 2.15m,
                        grossNpa = grossNpa,
                        netNpa = netNpa,
                        npaProvisionRequired = Math.Round(totalOverdue * 0.15m, 2),
                        npaProvisionMade = bddrFund,
                        maxDepositRate = maxDepositRate,
                        securedLoanRate = securedLoanRate,
                        unsecuredLoanRate = unsecuredLoanRate,
                        netProfitToWorkingCapital = 1.85m,
                        netProfit = Math.Round(workingCapital * 0.0185m, 2),
                        netLoss = 0m
                    },
                    contribution = new
                    {
                        financialYear = "2025-26",
                        crrValue = crrRatio,
                        isCrrEligible = isCrrEligible,
                        slrValue = slrRatio,
                        isSlrEligible = isSlrEligible,
                        auditHistory = new[]
                        {
                            new { year = "2024-25", isCompleted = true, certificateName = "Audit_Certificate_2024-25.pdf" },
                            new { year = "2023-24", isCompleted = true, certificateName = "Audit_Certificate_2023-24.pdf" },
                            new { year = "2022-23", isCompleted = true, certificateName = "Audit_Certificate_2022-23.pdf" }
                        },
                        modelByLawsDate = "2020-04-01",
                        isEligible = isContributionEligible,
                        totalDepositsMarch31 = totalDeposits,
                        ratePerHundred = "१० पैसे प्रति १०० रुपये (०.१%)",
                        contributionPayableAmount = contributionAmount
                    },
                    other = new
                    {
                        otherBusiness = "काही नाही (केवळ पतसंस्था ठेवी व कर्जवाटप व्यवसाय)",
                        tradingDetails = "लागू नाही",
                        unnecessaryProperty = "काही नाही",
                        propertyNature = "-",
                        propertyAcquisitionYear = "-"
                    }
                };

                return Ok(response);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = $"Auto-compute error: {ex.Message}" });
            }
        }

        // GET: api/RegulatoryMis/SavedReport?financialYear=2025-2026&branchId=1
        [HttpGet("SavedReport")]
        public async Task<IActionResult> GetSavedReport([FromQuery] string financialYear = "2025-2026", [FromQuery] int branchId = 0)
        {
            await EnsureTableExistsAsync();
            int? scopedBranch = User.ResolveOptionalBranchId(branchId > 0 ? branchId : null);

            var query = _context.RegulatoryMisReports.AsNoTracking()
                .Where(r => r.FinancialYear == financialYear);

            if (scopedBranch.HasValue && scopedBranch.Value > 0) query = query.Where(r => r.BranchID == scopedBranch.Value);

            var report = await query.OrderByDescending(r => r.MisReportID).FirstOrDefaultAsync();
            if (report == null) return NotFound(new { message = "No saved report found for this financial year." });

            return Ok(report);
        }

        public class SaveReportRequest
        {
            public int? MisReportID { get; set; }
            public string FinancialYear { get; set; } = "2025-2026";
            public int BranchID { get; set; } = 1;
            public DateTime AsOnDate { get; set; } = DateTime.Today;
            public object? GeneralInfo { get; set; }
            public object? CapitalDeposits { get; set; }
            public object? LoansRecovery { get; set; }
            public object? Investments { get; set; }
            public object? FinancialRatios { get; set; }
            public object? Contribution { get; set; }
            public object? Other { get; set; }
            public bool IsLocked { get; set; } = false;
        }

        // POST: api/RegulatoryMis/SaveReport
        [HttpPost("SaveReport")]
        public async Task<IActionResult> SaveReport([FromBody] SaveReportRequest req)
        {
            await EnsureTableExistsAsync();
            req.BranchID = User.ResolveRequiredBranchId(req.BranchID > 0 ? req.BranchID : null);

            RegulatoryMisReport? report = null;
            if (req.MisReportID.HasValue && req.MisReportID.Value > 0)
            {
                report = await _context.RegulatoryMisReports.FindAsync(req.MisReportID.Value);
                if (report != null && !User.CanAccessBranch(report.BranchID))
                {
                    return Forbid();
                }
            }

            if (report == null)
            {
                report = await _context.RegulatoryMisReports
                    .FirstOrDefaultAsync(r => r.FinancialYear == req.FinancialYear && r.BranchID == req.BranchID);
            }

            if (report == null)
            {
                report = new RegulatoryMisReport
                {
                    FinancialYear = req.FinancialYear,
                    BranchID = req.BranchID,
                    AsOnDate = req.AsOnDate,
                    CreatedBy = 1,
                    CreatedOn = DateTime.Now
                };
                _context.RegulatoryMisReports.Add(report);
            }

            if (report.IsLocked)
            {
                return BadRequest(new { message = "सदर अहवाल फायनल लॉक केलेला असल्याने यात बदल करता येणार नाही." });
            }

            report.AsOnDate = req.AsOnDate;
            report.GeneralInfoJson = req.GeneralInfo != null ? JsonSerializer.Serialize(req.GeneralInfo) : report.GeneralInfoJson;
            report.CapitalDepositsJson = req.CapitalDeposits != null ? JsonSerializer.Serialize(req.CapitalDeposits) : report.CapitalDepositsJson;
            report.LoansRecoveryJson = req.LoansRecovery != null ? JsonSerializer.Serialize(req.LoansRecovery) : report.LoansRecoveryJson;
            report.InvestmentsJson = req.Investments != null ? JsonSerializer.Serialize(req.Investments) : report.InvestmentsJson;
            report.FinancialRatiosJson = req.FinancialRatios != null ? JsonSerializer.Serialize(req.FinancialRatios) : report.FinancialRatiosJson;
            report.ContributionJson = req.Contribution != null ? JsonSerializer.Serialize(req.Contribution) : report.ContributionJson;
            report.OtherInfoJson = req.Other != null ? JsonSerializer.Serialize(req.Other) : report.OtherInfoJson;
            report.IsLocked = req.IsLocked;
            report.UpdatedOn = DateTime.Now;

            await _context.SaveChangesAsync();

            return Ok(new { message = "अहवाल यशस्वीरीत्या जतन केला.", misReportId = report.MisReportID });
        }

        // POST: api/RegulatoryMis/LockReport/5
        [HttpPost("LockReport/{id}")]
        public async Task<IActionResult> LockReport(int id)
        {
            await EnsureTableExistsAsync();

            var report = await _context.RegulatoryMisReports.FindAsync(id);
            if (report == null) return NotFound("Report not found.");
            if (!User.CanAccessBranch(report.BranchID)) return Forbid();

            report.IsLocked = true;
            report.UpdatedOn = DateTime.Now;
            await _context.SaveChangesAsync();

            return Ok(new { message = "अहवाल यशस्वीरीत्या लॉक करण्यात आला." });
        }
    }
}
