using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Authorization;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Bhisi.Api.Helpers;

namespace Bhisi.Api.Controllers
{
    [Route("api/[controller]")]
    [ApiController]
    public class RdAccountsController : ControllerBase
    {
        private readonly AppDbContext _context;

        public RdAccountsController(AppDbContext context)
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

        // CBS Standard 14-digit Account Generator: [3-digit Branch] + [3-digit Scheme] + [7-digit Sequence] + [1-digit Checksum]
        private async Task<string> GenerateNextRdAccountNo(int branchId, int? schemeId = null, bool incrementSequence = false)
        {
            var branch = await _context.Branches.FindAsync(branchId);

            // 1. Branch Code: 3 numeric digits (e.g. 001, 002)
            string branchCode3 = branchId.ToString("D3");
            if (branch != null && !string.IsNullOrWhiteSpace(branch.BranchCode))
            {
                var digitsOnly = new string(branch.BranchCode.Where(char.IsDigit).ToArray());
                if (!string.IsNullOrEmpty(digitsOnly) && int.TryParse(digitsOnly, out int parsed) && parsed > 0)
                {
                    branchCode3 = parsed.ToString("D3");
                }
            }

            // 2. Scheme Code: 3 numeric digits (default 501 for RD)
            int schemeCodeNum = 501;
            if (schemeId.HasValue && schemeId.Value > 0)
            {
                var scheme = await _context.RdSchemes.FindAsync(schemeId.Value);
                if (scheme != null)
                {
                    if (scheme.SchemeCodeNumeric > 0)
                    {
                        schemeCodeNum = scheme.SchemeCodeNumeric;
                    }
                    else if (!string.IsNullOrWhiteSpace(scheme.SchemeCode))
                    {
                        var sDigits = new string(scheme.SchemeCode.Where(char.IsDigit).ToArray());
                        if (!string.IsNullOrEmpty(sDigits) && int.TryParse(sDigits, out int parsedScheme) && parsedScheme > 0)
                        {
                            schemeCodeNum = parsedScheme;
                        }
                    }
                }
            }
            string schemeCode3 = schemeCodeNum.ToString("D3");

            // 3. Sequence: Atomic sequence per (BranchID, SchemeCodeNumeric / ProductType)
            // Inspect existing accounts to find the maximum assigned sequence number in this branch
            int maxExistingSeq = 0;
            var existingAccNos = await _context.RdAccounts
                .AsNoTracking()
                .Where(s => s.BranchID == branchId)
                .Select(s => s.AccountNo)
                .ToListAsync();

            foreach (var accNo in existingAccNos)
            {
                if (string.IsNullOrWhiteSpace(accNo)) continue;
                var digits = new string(accNo.Where(char.IsDigit).ToArray());
                if (digits.Length == 14)
                {
                    // [Branch:3][Scheme:3][Seq:7][Luhn:1]
                    if (int.TryParse(digits.Substring(6, 7), out int parsedSeq) && parsedSeq > maxExistingSeq)
                    {
                        maxExistingSeq = parsedSeq;
                    }
                }
            }

            var seq = await _context.RdAccountSequences
                .FirstOrDefaultAsync(s => s.BranchID == branchId && (s.SchemeCodeNumeric == schemeCodeNum || s.ProductType == "RD"));

            if (seq == null)
            {
                int initialVal = Math.Max(existingAccNos.Count, maxExistingSeq);
                seq = new RdAccountSequence
                {
                    BranchID = branchId,
                    ProductType = "RD",
                    CurrentValue = initialVal,
                    SchemeCodeNumeric = schemeCodeNum,
                    LastSequenceNumber = initialVal,
                    UpdatedOn = DateTime.UtcNow
                };
                _context.RdAccountSequences.Add(seq);
                await _context.SaveChangesAsync();
            }
            else
            {
                // Self-healing / Auto-sync with actual remaining accounts in database:
                if (seq.CurrentValue != maxExistingSeq || seq.LastSequenceNumber != maxExistingSeq)
                {
                    seq.CurrentValue = maxExistingSeq;
                    seq.LastSequenceNumber = maxExistingSeq;
                    seq.UpdatedOn = DateTime.UtcNow;
                    await _context.SaveChangesAsync();
                }
                if (seq.SchemeCodeNumeric == 0)
                {
                    seq.SchemeCodeNumeric = schemeCodeNum;
                }
            }

            int currentVal = Math.Max(seq.CurrentValue, seq.LastSequenceNumber);
            int nextSeqNumber = currentVal + 1;
            if (incrementSequence)
            {
                seq.CurrentValue = nextSeqNumber;
                seq.LastSequenceNumber = nextSeqNumber;
                seq.UpdatedOn = DateTime.UtcNow;
                await _context.SaveChangesAsync();
            }

            string thirteenDigits = $"{branchCode3}{schemeCode3}{nextSeqNumber:D7}";
            int checkDigit = LuhnHelper.CalculateCheckDigit(thirteenDigits);
            return $"{thirteenDigits}{checkDigit}";
        }

        // GET: api/RdAccounts/next-account-no?branchId=1&schemeId=1
        [HttpGet("next-account-no")]
        [HttpGet("next-account-no/{branchId:int?}")]
        public async Task<ActionResult<object>> GetNextAccountNo(
            int? branchId = null,
            [FromQuery(Name = "branchId")] int? queryBranchId = null,
            [FromQuery(Name = "schemeId")] int? schemeId = null)
        {
            int targetBranchId = User.ResolveRequiredBranchId(branchId ?? queryBranchId);
            string nextNo = await GenerateNextRdAccountNo(targetBranchId, schemeId, incrementSequence: false);
            string formattedNo = LuhnHelper.Format14Digit(nextNo);

            // Calculate Next Legacy (Old) Account Number for the selected RD Scheme & Branch
            var legacyQuery = _context.RdAccounts
                .AsNoTracking()
                .Where(r => r.BranchID == targetBranchId && r.LegacyAccountNumber != null && r.LegacyAccountNumber != "");

            if (schemeId.HasValue && schemeId.Value > 0)
            {
                legacyQuery = legacyQuery.Where(r => r.RdSchemeID == schemeId.Value);
            }

            var legacyList = await legacyQuery.Select(r => r.LegacyAccountNumber!).ToListAsync();
            long maxLegacySeq = 0;
            foreach (var raw in legacyList)
            {
                if (string.IsNullOrWhiteSpace(raw)) continue;
                string trimmed = raw.Trim();
                if (long.TryParse(trimmed, out long exactNum) && exactNum > 0 && exactNum < 1000000000L)
                {
                    if (exactNum > maxLegacySeq) maxLegacySeq = exactNum;
                }
                else
                {
                    var match = System.Text.RegularExpressions.Regex.Match(trimmed, @"(\d+)$");
                    if (match.Success && long.TryParse(match.Groups[1].Value, out long suffixNum) && suffixNum > 0 && suffixNum < 1000000000L)
                    {
                        if (suffixNum > maxLegacySeq) maxLegacySeq = suffixNum;
                    }
                }
            }
            string lastLegacyAccountNo = maxLegacySeq > 0 ? maxLegacySeq.ToString() : "0";
            string nextLegacyAccountNo = maxLegacySeq > 0 ? (maxLegacySeq + 1).ToString() : "1";

            return Ok(new
            {
                nextAccountNo = nextNo,
                accountNo = nextNo,
                formattedAccountNo = formattedNo,
                displayAccountNo = formattedNo,
                lastLegacyAccountNo = lastLegacyAccountNo,
                nextLegacyAccountNo = nextLegacyAccountNo,
                debugDb = _context.Database.GetDbConnection().Database,
                debugServer = _context.Database.GetDbConnection().DataSource
            });
        }

        // GET: api/RdAccounts
        [HttpGet]
        public async Task<ActionResult<IEnumerable<object>>> GetRdAccounts([FromQuery] int? branchId, [FromQuery] int? customerId = null, [FromQuery] int? memberId = null, [FromQuery] int? schemeId = null, [FromQuery] bool ignoreSessionCutoff = false, [FromQuery] bool lightweight = false)
        {
            var sessionDate = ignoreSessionCutoff ? null : User.GetSessionBusinessDate(Request);
            var sessionCutoffEnd = ignoreSessionCutoff ? (DateTime?)Helpers.UserContextExtensions.ResolveRealTodayCutoffEnd() : User.ResolveSessionCutoffEnd(Request);

            var query = _context.RdAccounts
                .AsNoTracking()
                .AsSplitQuery()
                .Include(r => r.Customer)
                    .ThenInclude(c => c!.MemberProfile)
                .Include(r => r.RdScheme)
                .Include(r => r.Branch)
                .AsQueryable();

            if (branchId.HasValue)
            {
                query = query.Where(r => r.BranchID == branchId.Value);
            }
            if (sessionCutoffEnd.HasValue)
            {
                var cutoff = sessionCutoffEnd.Value;
                query = query.Where(r => r.OpeningDate <= cutoff);
            }
            if (schemeId.HasValue && schemeId.Value > 0)
            {
                query = query.Where(r => r.RdSchemeID == schemeId.Value);
            }
            if (customerId.HasValue && customerId.Value > 0)
            {
                query = query.Where(r => r.CustomerID == customerId.Value);
            }
            else if (memberId.HasValue && memberId.Value > 0)
            {
                query = query.Where(r => r.Customer != null && r.Customer.MemberProfile != null && r.Customer.MemberProfile.MemberID == memberId.Value);
            }

            // Read endpoint (GET /api/RdAccounts) must remain side-effect-free so viewing historical reports
            // never overwrites FY GL Opening Balances with post-FY installments.
            // Baseline opening balance syncing is handled exclusively during Migrate / Put / Delete / SyncOpeningBalances.

            var accounts = await query
                .OrderByDescending(r => r.OpeningDate)
                .Select(r => new {
                    r.RdAccountID,
                    r.BranchID,
                    BranchName = r.Branch != null ? r.Branch.BranchName : "",
                    r.CustomerID,
                    MemberID = r.Customer != null && r.Customer.MemberProfile != null ? (int?)r.Customer.MemberProfile.MemberID : null,
                    CIFNo = r.Customer != null ? r.Customer.CIFNo : "",
                    CustomerName = r.Customer != null 
                        ? $"{r.Customer.FirstName} {r.Customer.MiddleName} {r.Customer.LastName}".Replace("  ", " ").Trim() 
                        : "",
                    MemberName = r.Customer != null 
                        ? $"{r.Customer.FirstName} {r.Customer.MiddleName} {r.Customer.LastName}".Replace("  ", " ").Trim() 
                        : "",
                    MemberCode = r.Customer != null && r.Customer.MemberProfile != null ? r.Customer.MemberProfile.MemberCode : "",
                    r.RdSchemeID,
                    SchemeName = r.RdScheme != null ? r.RdScheme.SchemeName : "",
                    SchemeCode = r.RdScheme != null ? r.RdScheme.SchemeCode : "",
                    SchemePenaltyAmount = r.RdScheme != null ? r.RdScheme.PenaltyAmount : 0m,
                    PenaltyAmount = r.RdScheme != null ? r.RdScheme.PenaltyAmount : 0m,
                    GracePeriodDays = r.RdScheme != null ? r.RdScheme.GracePeriodDays : 5,
                    r.AccountNo,
                    FormattedAccountNo = LuhnHelper.Format14Digit(r.AccountNo),
                    r.LegacyAccountNumber,
                    r.OpeningDate,
                    r.InstallmentAmount,
                    r.DurationMonths,
                    r.InterestRate,
                    r.MaturityDate,
                    r.MaturityAmount,
                    r.TotalPaidInstallments,
                    r.TotalDepositedAmount,
                    r.IsLegacyAccount,
                    r.LegacyAccruedInt,
                    r.Status,
                    r.AccountType,
                    r.JointCustomerID,
                    r.GuardianName,
                    r.GuardianRelation,
                    r.PaymentMode,
                    r.SavingAccountID,
                    r.MaturityInstruction,
                    r.AgentID,
                    r.PassbookNo,
                    r.NomineeName,
                    r.NomineeRelation,
                    r.Remarks
                })
                .ToListAsync();

            // Reconstruct immutable baseline OpeningBalance (supports mid-year e.g. 30/06/2025, 31/03/2026, 31/03/2027)
            // for legacy RD accounts so post-opening installments never mutate displayed Opening Balances.
            var legacyIds = accounts.Where(a => a.IsLegacyAccount).Select(a => a.RdAccountID).ToList();
            var legacyOpeningMap = !lightweight && legacyIds.Count > 0
                ? await Helpers.RdDepositQueryHelper.GetLegacyMigrationOpeningMapAsync(_context, branchId, legacyIds)
                : new Dictionary<int, Helpers.RdLegacyOpeningItem>();

            Dictionary<int, Helpers.RdSnapshotItem>? rdAsOfMap = null;
            if (sessionDate.HasValue && sessionCutoffEnd.HasValue && accounts.Count > 0)
            {
                var cutoff = sessionCutoffEnd.Value;
                bool hasPostCutoffRd = await _context.RdTransactions.AsNoTracking().AnyAsync(t => t.TransactionDate > cutoff);
                if (hasPostCutoffRd)
                {
                    var snaps = await Helpers.RdDepositQueryHelper.GetLiveRdSnapshotsAsOfAsync(_context, sessionDate.Value, branchId, schemeId);
                    rdAsOfMap = snaps.ToDictionary(x => x.RdAccountID);
                }
            }

            var enriched = accounts.Select(r =>
            {
                Helpers.RdLegacyOpeningItem? obInfo = null;
                bool hasOb = r.IsLegacyAccount && legacyOpeningMap.TryGetValue(r.RdAccountID, out obInfo);
                decimal openingBalance = hasOb ? obInfo!.OpeningBalance : (r.IsLegacyAccount ? r.TotalDepositedAmount : 0m);
                int openingPaidInstallments = hasOb ? obInfo!.OpeningPaidInstallments : (r.IsLegacyAccount ? r.TotalPaidInstallments : 0);

                Helpers.RdSnapshotItem? rdSnap = null;
                bool hasAsOfSnap = rdAsOfMap != null && rdAsOfMap.TryGetValue(r.RdAccountID, out rdSnap);
                int effPaidInstallments = hasAsOfSnap ? rdSnap!.PaidInstallmentsAsOf : r.TotalPaidInstallments;
                decimal effDepositedAmount = hasAsOfSnap ? rdSnap!.DepositedAmountAsOf : r.TotalDepositedAmount;
                string effStatus = hasAsOfSnap ? rdSnap!.StatusAsOf : r.Status;

                return new
                {
                    r.RdAccountID,
                    r.BranchID,
                    r.BranchName,
                    r.CustomerID,
                    r.MemberID,
                    r.CIFNo,
                    r.CustomerName,
                    r.MemberName,
                    r.MemberCode,
                    r.RdSchemeID,
                    r.SchemeName,
                    r.SchemeCode,
                    r.SchemePenaltyAmount,
                    r.PenaltyAmount,
                    r.GracePeriodDays,
                    r.AccountNo,
                    r.FormattedAccountNo,
                    r.LegacyAccountNumber,
                    r.OpeningDate,
                    r.InstallmentAmount,
                    r.DurationMonths,
                    r.InterestRate,
                    r.MaturityDate,
                    r.MaturityAmount,
                    TotalPaidInstallments = effPaidInstallments,
                    TotalDepositedAmount = effDepositedAmount,
                    OpeningBalance = openingBalance,
                    OpeningPaidInstallments = openingPaidInstallments,
                    OpeningAsOfDate = hasOb ? (DateTime?)obInfo!.OpeningAsOfDate : null,
                    r.IsLegacyAccount,
                    r.LegacyAccruedInt,
                    Status = effStatus,
                    r.AccountType,
                    r.JointCustomerID,
                    r.GuardianName,
                    r.GuardianRelation,
                    r.PaymentMode,
                    r.SavingAccountID,
                    r.MaturityInstruction,
                    r.AgentID,
                    r.PassbookNo,
                    r.NomineeName,
                    r.NomineeRelation,
                    r.Remarks
                };
            }).ToList();

            return Ok(enriched);
        }

        // GET: api/RdAccounts/5
        [HttpGet("{id}")]
        public async Task<ActionResult<object>> GetRdAccount(int id)
        {
            var sessionCutoffEnd = User.ResolveSessionCutoffEnd(Request);
            var r = await _context.RdAccounts
                .AsNoTracking()
                .AsSplitQuery()
                .Include(x => x.Customer)
                    .ThenInclude(c => c!.MemberProfile)
                .Include(x => x.RdScheme)
                    .ThenInclude(s => s!.RdLiabilityLedger)
                .Include(x => x.RdScheme)
                    .ThenInclude(s => s!.InterestPayableLedger)
                .Include(x => x.RdScheme)
                    .ThenInclude(s => s!.InterestExpenseLedger)
                .Include(x => x.RdScheme)
                    .ThenInclude(s => s!.PenaltyIncomeLedger)
                .Include(x => x.Branch)
                .FirstOrDefaultAsync(x => x.RdAccountID == id);

            if (r == null || (sessionCutoffEnd.HasValue && r.OpeningDate > sessionCutoffEnd.Value))
            {
                return NotFound();
            }

            var (effectiveAccruedInt, _) = await Helpers.RdClosureSettlementHelper.ComputeRdAccrualStateAsync(_context, r);

            // Live lien check: do not report stale IsLienMarked = true if pledged loan is already Closed/zero
            bool effectiveIsLienMarked = r.IsLienMarked;
            string? effectiveLienLoanAccountNo = r.LienLoanAccountNo;
            if (r.IsLienMarked)
            {
                var trackedRd = await _context.RdAccounts.FirstOrDefaultAsync(x => x.RdAccountID == id);
                if (trackedRd != null)
                {
                    var (hasLiveLien, liveLienNo) = await Helpers.DepositLienHelper.CheckAndSelfHealRdLienAsync(_context, trackedRd);
                    effectiveIsLienMarked = hasLiveLien;
                    effectiveLienLoanAccountNo = hasLiveLien ? liveLienNo : null;
                }
            }

            // Get payment history details
            var histQ = _context.RdTransactions
                .AsNoTracking()
                .Where(t => t.RdAccountID == id);
            if (sessionCutoffEnd.HasValue)
            {
                var cutoff = sessionCutoffEnd.Value;
                histQ = histQ.Where(t => t.TransactionDate <= cutoff);
            }
            var history = await histQ
                .OrderBy(t => t.TransactionDate)
                .ThenBy(t => t.RdTransactionID)
                .Select(t => new {
                    t.RdTransactionID,
                    t.VoucherID,
                    t.TransactionDate,
                    t.TransactionType,
                    t.InstallmentNo,
                    t.DebitCredit,
                    t.PrincipalAmount,
                    t.PenaltyAmount,
                    t.InterestAmount,
                    t.BalanceAfterTxn,
                    t.Narration
                })
                .ToListAsync();

            return Ok(new {
                AccountDetails = new {
                    EffectiveAccruedInt = effectiveAccruedInt,
                    PrematurePenaltyRate = r.RdScheme != null ? r.RdScheme.PrematurePenaltyRate : 1.00m,
                    RdLiabilityLedgerName = r.RdScheme?.RdLiabilityLedger?.LedgerName ?? "१३ मेंबर आरडी ठेव",
                    InterestPayableLedgerName = r.RdScheme?.InterestPayableLedger?.LedgerName ?? "२३ देणे सभासद ठेव व्याज",
                    InterestExpenseLedgerName = r.RdScheme?.InterestExpenseLedger?.LedgerName ?? "१३४ आरडी ठेवीवरील व्याज",
                    PenaltyIncomeLedgerName = r.RdScheme?.PenaltyIncomeLedger?.LedgerName ?? "४६ आरडी दंड आकारणी",
                    r.ClosureDate,
                    r.ClosureType,
                    r.ClosedPayoutAmount,
                    IsLienMarked = effectiveIsLienMarked,
                    LienLoanAccountNo = effectiveLienLoanAccountNo,
                    r.RdAccountID,
                    r.BranchID,
                    BranchName = r.Branch != null ? r.Branch.BranchName : "",
                    r.CustomerID,
                    CIFNo = r.Customer != null ? r.Customer.CIFNo : "",
                    CustomerName = r.Customer != null ? $"{r.Customer.FirstName} {r.Customer.MiddleName} {r.Customer.LastName}".Replace("  ", " ").Trim() : "",
                    MemberID = r.Customer != null && r.Customer.MemberProfile != null ? (int?)r.Customer.MemberProfile.MemberID : null,
                    MemberName = r.Customer != null ? $"{r.Customer.FirstName} {r.Customer.MiddleName} {r.Customer.LastName}".Replace("  ", " ").Trim() : "",
                    MemberCode = r.Customer != null && r.Customer.MemberProfile != null ? r.Customer.MemberProfile.MemberCode : "",
                    r.RdSchemeID,
                    SchemeName = r.RdScheme != null ? r.RdScheme.SchemeName : "",
                    SchemeCode = r.RdScheme != null ? r.RdScheme.SchemeCode : "",
                    SchemePenaltyAmount = r.RdScheme != null ? r.RdScheme.PenaltyAmount : 0m,
                    PenaltyAmount = r.RdScheme != null ? r.RdScheme.PenaltyAmount : 0m,
                    GracePeriodDays = r.RdScheme != null ? r.RdScheme.GracePeriodDays : 5,
                    r.AccountNo,
                    FormattedAccountNo = LuhnHelper.Format14Digit(r.AccountNo),
                    r.LegacyAccountNumber,
                    r.OpeningDate,
                    r.InstallmentAmount,
                    r.DurationMonths,
                    r.InterestRate,
                    r.MaturityDate,
                    r.MaturityAmount,
                    r.TotalPaidInstallments,
                    r.TotalDepositedAmount,
                    r.IsLegacyAccount,
                    r.LegacyAccruedInt,
                    r.Status,
                    r.AccountType,
                    r.JointCustomerID,
                    r.GuardianName,
                    r.GuardianRelation,
                    r.PaymentMode,
                    r.SavingAccountID,
                    r.MaturityInstruction,
                    r.AgentID,
                    r.PassbookNo,
                    r.NomineeName,
                    r.NomineeRelation,
                    r.Remarks
                },
                History = history
            });
        }

        // Helper to resolve/create Ledgers dynamically
        private async Task<Ledger> GetOrCreateLedgerAsync(string ledgerName, string groupName, string type)
        {
            var ledger = await _context.Ledgers.FirstOrDefaultAsync(l => l.LedgerName == ledgerName);
            if (ledger == null)
            {
                var group = await _context.AccountGroups.FirstOrDefaultAsync(g => g.GroupName == groupName);
                int gId = group?.GroupID ?? 1;

                ledger = new Ledger
                {
                    LedgerName = ledgerName,
                    GroupID = gId,
                    OpeningBalance = 0,
                    OpeningBalanceType = type,
                    IsActive = true
                };
                _context.Ledgers.Add(ledger);
                await _context.SaveChangesAsync();
            }
            return ledger;
        }

        private async Task<Ledger> GetLiabilityLedgerAsync(RdScheme? scheme)
        {
            if (scheme?.RdLiabilityLedgerID.HasValue == true)
            {
                var l = await _context.Ledgers.FindAsync(scheme.RdLiabilityLedgerID.Value);
                if (l != null) return l;
            }
            return await GetOrCreateLedgerAsync("१३ मेंबर आरडी ठेव", "ठेवी", "Cr");
        }

        private async Task<Ledger> GetExpenseLedgerAsync(RdScheme? scheme)
        {
            if (scheme?.InterestExpenseLedgerID.HasValue == true)
            {
                var l = await _context.Ledgers.FindAsync(scheme.InterestExpenseLedgerID.Value);
                if (l != null) return l;
            }
            return await GetOrCreateLedgerAsync("१३४ आरडी ठेवीवरील व्याज", "ठेवीवरील व्याज", "Dr");
        }

        private async Task<Ledger> GetPayableLedgerAsync(RdScheme? scheme)
        {
            if (scheme?.InterestPayableLedgerID.HasValue == true)
            {
                var l = await _context.Ledgers.FindAsync(scheme.InterestPayableLedgerID.Value);
                if (l != null) return l;
            }
            return await _context.Ledgers.FirstOrDefaultAsync(l => l.LedgerName.Contains("२३ देणे सभासद ठेव व्याज") || l.LedgerName.ToLower().Contains("interest payable"))
                   ?? await GetOrCreateLedgerAsync("२३ देणे सभासद ठेव व्याज", "देणे व्याज", "Cr");
        }

        private async Task<Ledger> GetPenaltyLedgerAsync(RdScheme? scheme)
        {
            if (scheme?.PenaltyIncomeLedgerID.HasValue == true)
            {
                var l = await _context.Ledgers.FindAsync(scheme.PenaltyIncomeLedgerID.Value);
                if (l != null) return l;
            }
            return await GetOrCreateLedgerAsync("४६ आरडी दंड आकारणी", "इतर किरकोळ खर्च", "Cr");
        }

        // POST: api/RdAccounts (New Account Opening)
        [HttpPost]
        public async Task<ActionResult<RdAccount>> PostRdAccount(RdAccount account)
        {
            // Resolve Customer & Member
            if (account.CustomerID <= 0)
            {
                return BadRequest("कृपया खातेदाराची (CustomerID) निवड करा.");
            }

            var customer = await _context.Customers.FindAsync(account.CustomerID);
            if (customer == null) return BadRequest("निवडलेला ग्राहक सिस्टीममध्ये अस्तित्वात नाही.");
            if (customer.Status != "Active") return BadRequest($"या ग्राहकाचे स्टेटस '{customer.Status}' असल्यामुळे नवीन आवर्ती ठेव (RD) खाते उघडता येत नाही. केवळ सक्रिय (Active) ग्राहकांचीच ठेव स्वीकारली जाऊ शकते.");

            var member = await _context.Members.FirstOrDefaultAsync(m => m.CustomerID == customer.CustomerID);
            int? linkedMemberId = member?.MemberID;

            var scheme = await _context.RdSchemes.FindAsync(account.RdSchemeID);
            if (scheme == null)
            {
                return BadRequest("Invalid RD Scheme.");
            }

            if (scheme.BranchID.HasValue && scheme.BranchID.Value != account.BranchID)
            {
                return BadRequest($"निवडलेली आवर्ती ठेव योजना फक्त विशिष्ट शाखेसाठी (शाखा क्र. {scheme.BranchID.Value}) मर्यादित आहे. चालू शाखेतून ({account.BranchID}) या योजनेखाली खाते उघडता येत नाही.");
            }

            if (!account.IsLegacyAccount)
            {
                string? dateGuardErr = await Helpers.TransactionDateGuardHelper.ValidateOpenBranchDateAsync(
                    _context,
                    account.BranchID > 0 ? account.BranchID : 1,
                    account.OpeningDate,
                    "नवीन आरडी खाते उघडणे");
                if (dateGuardErr != null)
                {
                    return BadRequest(dateGuardErr);
                }
            }

            using (var transaction = await _context.Database.BeginTransactionAsync())
            {
                try
                {
                    int? validatedOpeningBankLedgerId = null;
                    string? validatedOpeningBankName = null;
                    if (BankLedgerHelper.IsBankPaymentMode(account.PaymentMode))
                    {
                        var bankCheck = await BankLedgerHelper.ValidateBankLedgerAsync(_context, account.BankLedgerID);
                        if (!bankCheck.IsValid)
                        {
                            await transaction.RollbackAsync();
                            return BadRequest(bankCheck.ErrorMessage);
                        }
                        validatedOpeningBankLedgerId = bankCheck.LedgerId;
                        validatedOpeningBankName = bankCheck.Ledger?.LedgerName;
                        account.PaymentMode = "Bank";
                    }

                    // Generate Standard 14-Digit CBS Account Number or accept Custom Number
                    if (string.IsNullOrWhiteSpace(account.AccountNo) || account.AccountNo == "AUTO")
                    {
                        account.AccountNo = await GenerateNextRdAccountNo(account.BranchID, account.RdSchemeID, incrementSequence: true);
                    }
                    else
                    {
                        account.AccountNo = account.AccountNo.Trim();
                        bool exists = await _context.RdAccounts.AnyAsync(r => r.AccountNo == account.AccountNo);
                        if (exists)
                        {
                            return BadRequest($"आवर्ती ठेव (RD) खाते क्रमांक '{account.AccountNo}' आधीच अस्तित्वात आहे. कृपया दुसरा खाते क्रमांक निवडा.");
                        }

                        // Sync sequence if 14-digit CBS format
                        var digitsOnly = new string(account.AccountNo.Where(char.IsDigit).ToArray());
                        if (digitsOnly.Length == 14)
                        {
                            string seqPart = digitsOnly.Substring(6, 7);
                            if (int.TryParse(seqPart, out int sVal) && sVal > 0)
                            {
                                int sNum = scheme.SchemeCodeNumeric > 0 ? scheme.SchemeCodeNumeric : 501;
                                var seq = await _context.RdAccountSequences
                                    .FirstOrDefaultAsync(s => s.BranchID == account.BranchID && (s.SchemeCodeNumeric == sNum || s.ProductType == "RD"));
                                if (seq != null)
                                {
                                    if (sVal > seq.LastSequenceNumber)
                                    {
                                        seq.LastSequenceNumber = sVal;
                                        seq.CurrentValue = sVal;
                                        seq.UpdatedOn = DateTime.UtcNow;
                                        await _context.SaveChangesAsync();
                                    }
                                }
                            }
                        }
                    }

                    // Validate LegacyAccountNumber duplicate within the same branch & scheme
                    if (!string.IsNullOrWhiteSpace(account.LegacyAccountNumber))
                    {
                        account.LegacyAccountNumber = account.LegacyAccountNumber.Trim();
                        bool legacyExists = await _context.RdAccounts.AnyAsync(r => 
                            r.BranchID == account.BranchID &&
                            r.RdSchemeID == account.RdSchemeID && 
                            r.LegacyAccountNumber != null && 
                            r.LegacyAccountNumber.Trim() == account.LegacyAccountNumber);
                        if (legacyExists)
                        {
                            return BadRequest($"जुना आरडी खाते / पावती क्रमांक '{account.LegacyAccountNumber}' या योजनेखाली आधीच नोंदवला आहे.");
                        }
                    }

                    // Calculations
                    account.DurationMonths = scheme.DurationMonths;
                    account.InterestRate = scheme.InterestRate;
                    account.MaturityDate = account.OpeningDate.AddMonths(scheme.DurationMonths);

                    // IBA Quarterly Compounding Formula for RD Maturity Amount
                    double p = (double)account.InstallmentAmount;
                    double r = (double)scheme.InterestRate;
                    int n = scheme.DurationMonths;

                    double totalMaturity = 0;
                    for (int k = 1; k <= n; k++)
                    {
                        int monthsInBank = n - k + 1;
                        double factor = Math.Pow(1.0 + (r / 400.0), monthsInBank / 3.0);
                        totalMaturity += p * factor;
                    }

                    account.MaturityAmount = Math.Round((decimal)totalMaturity);

                    account.TotalPaidInstallments = 1; // Pay first installment on open
                    account.TotalDepositedAmount = account.InstallmentAmount;
                    account.Status = "Active";
                    account.IsLegacyAccount = false;
                    account.LegacyAccruedInt = 0;
                    account.FinancialYearID = (await Helpers.FinancialYearResolverHelper.ResolveActiveFinancialYearAsync(_context, account.OpeningDate, null, User))?.FinancialYearID ?? 1;

                    _context.RdAccounts.Add(account);
                    await _context.SaveChangesAsync();

                    // Auto-debit from Saving Account if PaymentMode == AutoDebit_Saving
                    int? autoDebitSavingLedgerId = null;
                    int? autoDebitSavingCustomerId = null;
                    if (account.PaymentMode == "AutoDebit_Saving")
                    {
                        if (!account.SavingAccountID.HasValue || account.SavingAccountID.Value <= 0)
                        {
                            return BadRequest("बचत खात्यातून ऑटो-डेबिटसाठी वैध बचत खाते निवडणे बंधनकारक आहे.");
                        }

                        var sbAcc = await _context.SavingAccountMasters.FindAsync(account.SavingAccountID.Value);
                        if (sbAcc == null || sbAcc.Status == "Closed" || sbAcc.Status == "Frozen")
                        {
                            return BadRequest("ऑटो-डेबिटसाठी निवडलेले बचत खाते सापडले नाही किंवा सक्रिय नाही.");
                        }

                        var (availableSbBal, effectiveSbMinBal) = await Helpers.SavingLedgerHelper.ResolveAvailableBalanceAsync(_context, sbAcc);
                        if (availableSbBal < account.InstallmentAmount)
                        {
                            return BadRequest($"बचत खात्यात अपुरी शिल्लक आहे! आवश्यक: ₹{account.InstallmentAmount:N2}, किमान शिल्लक (₹{effectiveSbMinBal:N2}) व तारण वगळता उपलब्ध: ₹{availableSbBal:N2}");
                        }

                        int resolvedSbLedgerId = await Helpers.SavingLedgerHelper.TryResolveSavingLiabilityLedgerIdAsync(_context, sbAcc);
                        if (resolvedSbLedgerId <= 0)
                        {
                            return BadRequest(Helpers.SavingLedgerHelper.GetMissingMappingErrorMessage(sbAcc.AccountNo));
                        }

                        autoDebitSavingLedgerId = resolvedSbLedgerId;
                        autoDebitSavingCustomerId = sbAcc.CustomerID;

                        sbAcc.CurrentBalance -= account.InstallmentAmount;
                        _context.SavingTransactions.Add(new SavingTransaction
                        {
                            SavingAccountID = sbAcc.SavingAccountID,
                            CustomerID = sbAcc.CustomerID,
                            BranchID = account.BranchID > 0 ? account.BranchID : sbAcc.BranchID,
                            TransactionDate = account.OpeningDate,
                            TransactionType = "Withdrawal",
                            PaymentMode = "Transfer",
                            Amount = account.InstallmentAmount,
                            BalanceAfterTxn = sbAcc.CurrentBalance,
                            Narration = $"आरडी खाते हप्ता क्र. १ ऑटो-डेबिट: {account.AccountNo}",
                            CreatedBy = account.CreatedBy
                        });
                    }

                    // Accounting
                    var rdLiabilityLedger = await GetLiabilityLedgerAsync(scheme);
                    int openingDebitLedgerId = autoDebitSavingLedgerId ?? validatedOpeningBankLedgerId
                        ?? await Helpers.CashLedgerHelper.GetCashLedgerIdAsync(_context, account.BranchID, "RD");
                    var debitGlLedger = await _context.Ledgers.FindAsync(openingDebitLedgerId);

                    int? generatedVoucherId = null;
                    if (rdLiabilityLedger != null && debitGlLedger != null)
                    {
                        var (vStatus, appBy, appOn) = await Helpers.ApprovalPolicyHelper.DetermineVoucherStatusAsync(_context, account.InstallmentAmount, account.CreatedBy);
                        var voucher = new Voucher
                        {
                            BranchID = account.BranchID,
                            VoucherNo = autoDebitSavingLedgerId.HasValue ? $"JV-RD-OPEN-{account.AccountNo}" : $"REC-RD-OPEN-{account.AccountNo}",
                            VoucherDate = account.OpeningDate,
                            VoucherType = autoDebitSavingLedgerId.HasValue ? "Journal" : "Receipt",
                            Status = vStatus,
                            ApprovedBy = appBy,
                            ApprovedOn = appOn,
                            TotalAmount = account.InstallmentAmount,
                            Narration = account.PaymentMode == "AutoDebit_Saving" 
                                ? $"नवीन आरडी खाते हप्ता क्र. १ (बचत खात्यातून ऑटो-डेबिट): {account.AccountNo}" 
                                : validatedOpeningBankLedgerId.HasValue
                                    ? $"नवीन आरडी खाते हप्ता क्र. १ (बँक जमा - {validatedOpeningBankName}): {account.AccountNo}"
                                    : $"नवीन आरडी खाते हप्ता क्र. १ भरून उघडले: {account.AccountNo}",
                            CreatedBy = account.CreatedBy,
                            CreatedOn = DateTime.Now
                        };
                        _context.Vouchers.Add(voucher);
                        await _context.SaveChangesAsync();
                        generatedVoucherId = voucher.VoucherID;
                        foreach (var st in _context.SavingTransactions.Local.Where(x => string.IsNullOrEmpty(x.VoucherNo)))
                        {
                            st.VoucherNo = voucher.VoucherNo;
                        }

                        // Dr Cash / Saving Liability, Cr RD Liability
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = voucher.VoucherID, LedgerID = debitGlLedger.LedgerID, DrCr = "Dr", Amount = account.InstallmentAmount, CustomerID = autoDebitSavingCustomerId });
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = voucher.VoucherID, LedgerID = rdLiabilityLedger.LedgerID, DrCr = "Cr", Amount = account.InstallmentAmount, CustomerID = account.CustomerID });
                        
                        await _context.SaveChangesAsync();

                        // Log Transaction Detail
                        var tx = new RdTransaction
                        {
                            BranchID = account.BranchID,
                            RdAccountID = account.RdAccountID,
                            VoucherID = voucher.VoucherID,
                            TransactionDate = account.OpeningDate,
                            TransactionType = "Installment",
                            InstallmentNo = 1,
                            DebitCredit = "Cr",
                            PrincipalAmount = account.InstallmentAmount,
                            PenaltyAmount = 0,
                            InterestAmount = 0,
                            BalanceAfterTxn = account.TotalDepositedAmount,
                            Narration = $"नवीन आरडी खाते उघडले - हप्ता क्र. १: {account.AccountNo}",
                            CreatedBy = account.CreatedBy
                        };
                        _context.RdTransactions.Add(tx);
                        await _context.SaveChangesAsync();
                    }

                    // Generate Full RD Installment Amortization Schedule (Installments 1 to N)
                    var schedules = new List<RdInstallmentSchedule>();
                    int gracePeriod = scheme.GracePeriodDays > 0 ? scheme.GracePeriodDays : 5;
                    for (int i = 1; i <= scheme.DurationMonths; i++)
                    {
                        DateTime dueDate = account.OpeningDate.AddMonths(i - 1);
                        var sched = new RdInstallmentSchedule
                        {
                            RdAccountID = account.RdAccountID,
                            InstallmentNo = i,
                            DueDate = dueDate,
                            GraceDate = dueDate.AddDays(gracePeriod),
                            ExpectedAmount = account.InstallmentAmount,
                            Status = i == 1 ? "Paid" : "Pending",
                            PaidDate = i == 1 ? account.OpeningDate : null,
                            PaidAmount = i == 1 ? account.InstallmentAmount : 0,
                            OverdueDays = 0,
                            PenaltyCharged = 0,
                            PenaltyWaived = 0,
                            VoucherID = i == 1 ? generatedVoucherId : null
                        };
                        schedules.Add(sched);
                    }
                    _context.RDInstallmentSchedules.AddRange(schedules);
                    await _context.SaveChangesAsync();

                    await transaction.CommitAsync();
                    return CreatedAtAction("GetRdAccount", new { id = account.RdAccountID }, account);
                }
                catch (Exception ex)
                {
                    await transaction.RollbackAsync();
                    string msg = ex.Message + (ex.InnerException != null ? " | " + ex.InnerException.Message : "");
                    return BadRequest("नवीन आरडी खाते उघडताना त्रुटी आली: " + msg);
                }
            }
        }

        // POST: api/RdAccounts/Migrate
        [HttpPost("Migrate")]
        public async Task<ActionResult<RdAccount>> MigrateRdAccount(RdAccount account)
        {
            string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
            if (lockError != null)
            {
                return Conflict(new { message = lockError });
            }

            if (account.CustomerID <= 0)
            {
                return BadRequest("कृपया खातेदाराची (CustomerID) निवड करा.");
            }
            var customer = await _context.Customers.FindAsync(account.CustomerID);
            if (customer == null) return BadRequest("निवडलेला ग्राहक सिस्टीममध्ये अस्तित्वात नाही.");
            if (customer.Status != "Active") return BadRequest($"या ग्राहकाचे स्टेटस '{customer.Status}' असल्यामुळे जुने आवर्ती ठेव (RD) खाते मायग्रेट करता येत नाही.");

            if (User?.Identity?.IsAuthenticated == true && !User.IsHeadOfficeAdmin())
            {
                int callerBranchId = User.GetOperatingBranchId();
                if (account.BranchID > 0 && account.BranchID != callerBranchId)
                {
                    return StatusCode(403, new { message = "तुम्ही फक्त स्वतःच्याच शाखेची आवर्ती ठेव (RD) आरंभिक शिल्लक भरू शकता." });
                }
                if (customer.BranchID > 0 && customer.BranchID != callerBranchId)
                {
                    return StatusCode(403, new { message = "निवडलेला खातेदार दुसऱ्या शाखेचा आहे. फक्त स्वतःच्या शाखेतील खातेदाराची शिल्लक भरा." });
                }
                account.BranchID = callerBranchId;
            }

            if (account.InstallmentAmount <= 0)
            {
                return BadRequest("Invalid installment amount.");
            }

            var migrateScheme = await _context.RdSchemes.AsNoTracking()
                .FirstOrDefaultAsync(s => s.RdSchemeID == account.RdSchemeID);
            if (migrateScheme != null && migrateScheme.BranchID.HasValue && migrateScheme.BranchID.Value > 0 && migrateScheme.BranchID.Value != account.BranchID)
            {
                return BadRequest(new { message = $"निवडलेली आवर्ती ठेव योजना फक्त विशिष्ट शाखेसाठी (शाखा क्र. {migrateScheme.BranchID.Value}) मर्यादित आहे. या शाखेसाठी (शाखा क्र. {account.BranchID}) खाते मायग्रेट करता येत नाही." });
            }

            // Standardize and generate auto-incremented CBS 14-digit Account Number
            if (string.IsNullOrWhiteSpace(account.AccountNo) || account.AccountNo == "AUTO" || !LuhnHelper.ValidateAccountNo(account.AccountNo) || await _context.RdAccounts.AnyAsync(a => a.AccountNo == account.AccountNo))
            {
                string rawNext = await GenerateNextRdAccountNo(account.BranchID, account.RdSchemeID, incrementSequence: true);
                account.AccountNo = LuhnHelper.Format14Digit(rawNext);
            }
            else
            {
                account.AccountNo = LuhnHelper.Format14Digit(account.AccountNo);
                await GenerateNextRdAccountNo(account.BranchID, account.RdSchemeID, incrementSequence: true);
            }

            account.IsLegacyAccount = true;
            account.Status = "Active";
            account.TotalDepositedAmount = Math.Round(Math.Max(0m, account.TotalDepositedAmount), 2, MidpointRounding.AwayFromZero);
            if (account.TotalDepositedAmount > 0m && account.InstallmentAmount > 0m)
            {
                account.TotalPaidInstallments = Math.Max(0, (int)Math.Floor((double)(account.TotalDepositedAmount / account.InstallmentAmount) + 1e-6));
            }
            else if (account.TotalDepositedAmount <= 0m && account.TotalPaidInstallments > 0 && account.InstallmentAmount > 0m)
            {
                account.TotalDepositedAmount = Math.Round(account.InstallmentAmount * account.TotalPaidInstallments, 2, MidpointRounding.AwayFromZero);
            }
            account.FinancialYearID = (await Helpers.FinancialYearResolverHelper.ResolveActiveFinancialYearAsync(_context, account.OpeningDate, null, User))?.FinancialYearID ?? 1;

            _context.RdAccounts.Add(account);
            await _context.SaveChangesAsync();

            // Create or fetch real opening migration voucher for data integrity
            var openingVoucherNo = $"JV-RD-OP-{account.AccountNo}";
            var dummyVoucher = await _context.Vouchers.FirstOrDefaultAsync(v => v.VoucherNo == openingVoucherNo);
            if (dummyVoucher == null)
            {
                dummyVoucher = new Voucher
                {
                    BranchID = account.BranchID,
                    VoucherNo = openingVoucherNo,
                    VoucherDate = account.OpeningDate,
                    VoucherType = "Journal",
                    TotalAmount = account.TotalDepositedAmount,
                    Narration = $"आवर्ती ठेव आरंभिक शिल्लक स्थलांतर (RD Opening Balance Migration): {account.AccountNo}",
                    Status = "Approved",
                    ApprovedBy = account.CreatedBy > 0 ? account.CreatedBy : 1,
                    ApprovedOn = DateTime.Now,
                    CreatedBy = account.CreatedBy > 0 ? account.CreatedBy : 1,
                    CreatedOn = DateTime.Now
                };
                _context.Vouchers.Add(dummyVoucher);
                await _context.SaveChangesAsync();
            }
            else if (dummyVoucher.Status == "Pending")
            {
                dummyVoucher.Status = "Approved";
                dummyVoucher.ApprovedBy = account.CreatedBy > 0 ? account.CreatedBy : 1;
                dummyVoucher.ApprovedOn = DateTime.Now;
                await _context.SaveChangesAsync();
            }

            var tx = new RdTransaction
            {
                BranchID = account.BranchID,
                RdAccountID = account.RdAccountID,
                VoucherID = dummyVoucher.VoucherID,
                TransactionDate = account.OpeningDate,
                TransactionType = "Installment",
                InstallmentNo = account.TotalPaidInstallments,
                DebitCredit = "Cr",
                PrincipalAmount = account.TotalDepositedAmount,
                PenaltyAmount = 0,
                InterestAmount = 0,
                BalanceAfterTxn = account.TotalDepositedAmount,
                Narration = $"मायग्रेटेड आरडी खाते सुरुवाती शिल्लक: {account.AccountNo}",
                CreatedBy = account.CreatedBy
            };
            _context.RdTransactions.Add(tx);

            if (account.LegacyAccruedInt > 0)
            {
                var intTx = new RdTransaction
                {
                    BranchID = account.BranchID,
                    RdAccountID = account.RdAccountID,
                    VoucherID = dummyVoucher.VoucherID,
                    TransactionDate = account.OpeningDate,
                    TransactionType = "Accrual",
                    DebitCredit = "Cr",
                    PrincipalAmount = 0,
                    PenaltyAmount = 0,
                    InterestAmount = account.LegacyAccruedInt,
                    BalanceAfterTxn = account.TotalDepositedAmount,
                    Narration = $"मायग्रेटेड आरडी संचित व्याज: {account.AccountNo}",
                    CreatedBy = account.CreatedBy
                };
                _context.RdTransactions.Add(intTx);
            }

            await _context.SaveChangesAsync();

            // Generate / Reconcile Amortization Schedule for Migrated Account (supports > DurationMonths & partial balances)
            await Helpers.RdInstallmentCollectionRollbackHelper.ReconcileRdSchedulesWithDepositedAmountAsync(
                _context,
                account,
                deletedVoucherIds: null,
                fallbackPaidDate: account.OpeningDate);

            // Automatically sync with CustomerOpeningBalances & Ledgers (Taleband / Financial Statements)
            try
            {
                await SyncRdOpeningBalancesInternalAsync();
            }
            catch (Exception ex)
            {
                Console.WriteLine($"Error auto-syncing RD opening balances: {ex.Message}");
            }

            return Ok(account);
        }

        public class RdOpeningImportRowDto
        {
            public int RowNumber { get; set; }
            public int? BranchID { get; set; }
            public string? BranchCodeOrName { get; set; }
            public int? CustomerID { get; set; }
            public string? CustomerCif { get; set; }
            public int? RdSchemeID { get; set; }
            public string? SchemeCodeOrName { get; set; }
            public string? LegacyAccountNumber { get; set; }
            public string? PassbookNo { get; set; }
            public DateTime? OpeningDate { get; set; }
            public decimal InstallmentAmount { get; set; }
            public int? DurationMonths { get; set; }
            public decimal? InterestRate { get; set; }
            public decimal? TotalPaidInstallments { get; set; }
            public decimal? TotalDepositedAmount { get; set; }
            public decimal LegacyAccruedInt { get; set; } = 0m;
            public DateTime? MaturityDate { get; set; }
            public decimal? MaturityAmount { get; set; }
            public string? NomineeName { get; set; }
            public string? NomineeRelation { get; set; }
            public string? Remarks { get; set; }
        }

        public class RdOpeningImportRequestDto
        {
            public int BranchID { get; set; } = 1;
            public List<RdOpeningImportRowDto> Rows { get; set; } = new List<RdOpeningImportRowDto>();
        }

        // POST: api/RdAccounts/Import
        [HttpPost("Import")]
        [Authorize]
        public async Task<IActionResult> ImportRdOpeningBalances([FromBody] RdOpeningImportRequestDto request)
        {
            string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
            if (lockError != null)
            {
                return Conflict(new { message = lockError });
            }

            if (request == null || request.Rows == null || request.Rows.Count == 0)
            {
                return BadRequest(new { message = "आयात करण्यासाठी एक्सेलमध्ये किमान एक नोंद असणे आवश्यक आहे." });
            }

            bool isHo = User?.Identity?.IsAuthenticated == true && User.IsHeadOfficeAdmin();
            int callerBranchId = User?.Identity?.IsAuthenticated == true
                ? User.ResolveRequiredBranchId(request.BranchID > 0 ? request.BranchID : null)
                : (request.BranchID > 0 ? request.BranchID : 1);

            var allBranches = await _context.Branches.AsNoTracking().Where(b => b.IsActive).ToListAsync();
            var allSchemes = await _context.RdSchemes.AsNoTracking().Where(s => s.IsActive).ToListAsync();
            if (!allSchemes.Any())
            {
                return BadRequest(new { message = "सिस्टीममध्ये कोणतीही सक्रिय आरडी योजना उपलब्ध नाही." });
            }

            var allCustomers = await _context.Customers.AsNoTracking().Where(c => !c.IsDeleted).ToListAsync();
            var memberToCustomerId = await _context.Members
                .AsNoTracking()
                .Where(m => m.CustomerID.HasValue && m.CustomerID.Value > 0)
                .Select(m => new { m.MemberCode, m.LegacyMemberNo, CustomerID = m.CustomerID!.Value })
                .ToListAsync();

            var existingLegacyRows = await _context.RdAccounts
                .AsNoTracking()
                .Where(a => a.LegacyAccountNumber != null && a.LegacyAccountNumber != "")
                .Select(a => new { a.BranchID, a.RdSchemeID, a.LegacyAccountNumber })
                .ToListAsync();

            var usedLegacyByBranchScheme = new HashSet<(int BranchId, int SchemeId, string LegacyNo)>();
            foreach (var ex in existingLegacyRows)
            {
                if (!string.IsNullOrWhiteSpace(ex.LegacyAccountNumber))
                {
                    usedLegacyByBranchScheme.Add((ex.BranchID, ex.RdSchemeID, ex.LegacyAccountNumber.Trim().ToUpperInvariant()));
                }
            }

            int initialFyId = await Helpers.BranchLedgerBalanceHelper.GetInitialFinancialYearIdAsync(_context);
            DateTime initialFyStart = initialFyId > 0
                ? await _context.FinancialYears.AsNoTracking()
                    .Where(fy => fy.FinancialYearID == initialFyId)
                    .Select(fy => fy.StartDate.Date)
                    .FirstOrDefaultAsync()
                : default;
            DateTime maxOpeningDate = initialFyStart != default ? initialFyStart.AddDays(-1) : DateTime.Today;

            int? ResolveBranch(RdOpeningImportRowDto row)
            {
                if (row.BranchID.HasValue && row.BranchID.Value > 0)
                {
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
                        (!string.IsNullOrWhiteSpace(b.BranchCode) && b.BranchCode.Trim().Equals(prefix, StringComparison.OrdinalIgnoreCase)) ||
                        (!string.IsNullOrWhiteSpace(b.BranchName) && key.Contains(b.BranchName.Trim(), StringComparison.OrdinalIgnoreCase)));
                    return matched?.BranchID;
                }
                return callerBranchId;
            }

            Customer? ResolveCustomer(RdOpeningImportRowDto row)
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

            RdScheme? ResolveScheme(RdOpeningImportRowDto row)
            {
                if (row.RdSchemeID.HasValue && row.RdSchemeID.Value > 0)
                {
                    return allSchemes.FirstOrDefault(s => s.RdSchemeID == row.RdSchemeID.Value);
                }
                if (string.IsNullOrWhiteSpace(row.SchemeCodeOrName))
                {
                    return null; // NEVER default to Scheme #1 when scheme is omitted
                }
                string clean = row.SchemeCodeOrName.Trim();
                var exact = allSchemes.FirstOrDefault(s =>
                    (!string.IsNullOrWhiteSpace(s.SchemeCode) && s.SchemeCode.Trim().Equals(clean, StringComparison.OrdinalIgnoreCase)) ||
                    s.SchemeName.Trim().Equals(clean, StringComparison.OrdinalIgnoreCase) ||
                    s.RdSchemeID.ToString() == clean ||
                    s.SchemeCodeNumeric.ToString() == clean ||
                    $"{s.SchemeCode} - {s.SchemeName}".Trim().Equals(clean, StringComparison.OrdinalIgnoreCase));
                if (exact != null) return exact;

                string prefix = clean.Split(new[] { '-', '|', ':' }, StringSplitOptions.RemoveEmptyEntries).FirstOrDefault()?.Trim() ?? "";
                return allSchemes.FirstOrDefault(s =>
                    (!string.IsNullOrWhiteSpace(s.SchemeCode) && s.SchemeCode.Trim().Equals(prefix, StringComparison.OrdinalIgnoreCase)) ||
                    s.RdSchemeID.ToString() == prefix ||
                    s.SchemeCodeNumeric.ToString() == prefix ||
                    clean.Contains(s.SchemeName.Trim(), StringComparison.OrdinalIgnoreCase));
            }

            static decimal ComputeExpectedMaturity(decimal installment, int months, decimal rate, string? method)
            {
                if (installment <= 0m || months <= 0) return 0m;
                bool isSimpleOrFlat =
                    method?.Contains("Simple", StringComparison.OrdinalIgnoreCase) == true ||
                    method?.Contains("Flat", StringComparison.OrdinalIgnoreCase) == true;
                if (isSimpleOrFlat)
                {
                    decimal totalDep = installment * months;
                    decimal si = totalDep * (months + 1) / 2m * (rate / 1200m);
                    return Math.Round(totalDep + si, 0, MidpointRounding.AwayFromZero);
                }
                double r = (double)rate;
                double p = (double)installment;
                double totalMat = 0d;
                for (int k = 1; k <= months; k++)
                {
                    totalMat += p * Math.Pow(1.0 + (r / 400.0), k / 3.0);
                }
                return Math.Round((decimal)totalMat, 0, MidpointRounding.AwayFromZero);
            }

            var validationErrors = new List<string>();
            var validatedEntries = new List<(
                RdOpeningImportRowDto Row,
                int BranchId,
                Customer Cust,
                RdScheme Scheme,
                DateTime OpeningDate,
                int DurationMonths,
                decimal InterestRate,
                int PaidInstallments,
                decimal DepositedAmount,
                decimal AccruedInt,
                DateTime MaturityDate,
                decimal MaturityAmount)>();

            for (int idx = 0; idx < request.Rows.Count; idx++)
            {
                var row = request.Rows[idx];
                int rowNum = row.RowNumber > 0 ? row.RowNumber : (idx + 2);

                int? branchId = ResolveBranch(row);
                if (!branchId.HasValue || branchId.Value <= 0)
                {
                    validationErrors.Add($"ओळ {rowNum}: शाखा सापडली नाही ('{row.BranchCodeOrName ?? row.BranchID?.ToString() ?? "-"}').");
                    continue;
                }
                if (!isHo && branchId.Value != callerBranchId)
                {
                    validationErrors.Add($"ओळ {rowNum}: तुम्हाला इतर शाखेचा (शाखा #{branchId.Value}) डेटा आयात करण्याचा अधिकार नाही.");
                    continue;
                }

                var cust = ResolveCustomer(row);
                if (cust == null)
                {
                    validationErrors.Add($"ओळ {rowNum}: खातेदार सापडला नाही (CIF/ID: '{row.CustomerCif ?? row.CustomerID?.ToString() ?? "-"}').");
                    continue;
                }
                if (!isHo && cust.BranchID > 0 && cust.BranchID != callerBranchId)
                {
                    validationErrors.Add($"ओळ {rowNum}: खातेदार '{cust.CIFNo}' दुसऱ्या शाखेचा असल्यामुळे आयात करता येत नाही.");
                    continue;
                }
                if (!string.Equals(cust.Status, "Active", StringComparison.OrdinalIgnoreCase))
                {
                    validationErrors.Add($"ओळ {rowNum}: खातेदार '{cust.CIFNo}' चे स्टेटस '{cust.Status}' असल्याने RD खाते आयात करता येत नाही.");
                    continue;
                }

                var scheme = ResolveScheme(row);
                if (scheme == null)
                {
                    validationErrors.Add($"ओळ {rowNum}: आरडी योजना अनिवार्य आहे किंवा सापडली नाही ('{row.SchemeCodeOrName ?? row.RdSchemeID?.ToString() ?? "रिकामी"}').");
                    continue;
                }
                if (scheme.BranchID.HasValue && scheme.BranchID.Value > 0 && scheme.BranchID.Value != branchId.Value)
                {
                    validationErrors.Add($"ओळ {rowNum}: आरडी योजना '{scheme.SchemeName}' फक्त विशिष्ट शाखेसाठी (शाखा #{scheme.BranchID.Value}) मर्यादित आहे — शाखा #{branchId.Value} साठी वापरता येत नाही.");
                    continue;
                }
                if (!scheme.RdLiabilityLedgerID.HasValue || scheme.RdLiabilityLedgerID.Value <= 0)
                {
                    validationErrors.Add($"ओळ {rowNum}: आरडी योजना '{scheme.SchemeName}' ला ठेव देयता लेजर (RD Liability GL) मॅप केलेले नाही.");
                    continue;
                }

                bool isProvisionScheme = string.Equals(scheme.InterestPostingMethod?.Trim(), "ProvisionToPayable", StringComparison.OrdinalIgnoreCase);
                if ((row.LegacyAccruedInt > 0m || isProvisionScheme) &&
                    (!scheme.InterestPayableLedgerID.HasValue || scheme.InterestPayableLedgerID.Value <= 0))
                {
                    validationErrors.Add($"ओळ {rowNum}: आरडी योजना '{scheme.SchemeName}' ला देणे व्याज तरतूद लेजर (Interest Payable GL) मॅप केलेले नाही.");
                    continue;
                }

                if (row.InstallmentAmount <= 0m)
                {
                    validationErrors.Add($"ओळ {rowNum}: मासिक हप्ता रक्कम ₹० पेक्षा जास्त असणे आवश्यक आहे.");
                    continue;
                }
                if (row.LegacyAccruedInt < 0m)
                {
                    validationErrors.Add($"ओळ {rowNum}: साचलेले जुने व्याज (Accrued Int) शून्यापेक्षा कमी असू शकत नाही.");
                    continue;
                }
                if ((row.TotalDepositedAmount ?? 0m) < 0m || (row.TotalPaidInstallments ?? 0) < 0)
                {
                    validationErrors.Add($"ओळ {rowNum}: भरलेले हप्ते किंवा जमा रक्कम शून्यापेक्षा कमी असू शकत नाही.");
                    continue;
                }

                if (!string.IsNullOrWhiteSpace(row.LegacyAccountNumber))
                {
                    var legKey = (branchId.Value, scheme.RdSchemeID, row.LegacyAccountNumber.Trim().ToUpperInvariant());
                    if (usedLegacyByBranchScheme.Contains(legKey))
                    {
                        validationErrors.Add($"ओळ {rowNum}: जुना खाते क्र. '{row.LegacyAccountNumber}' शाखा #{branchId.Value} व योजना '{scheme.SchemeName}' मध्ये आधीच नोंदवला आहे.");
                        continue;
                    }
                    usedLegacyByBranchScheme.Add(legKey);
                }

                int durationMonths = (row.DurationMonths ?? 0) > 0
                    ? row.DurationMonths!.Value
                    : (scheme.DurationMonths > 0 ? scheme.DurationMonths : 12);
                decimal interestRate = (row.InterestRate ?? 0m) > 0m ? row.InterestRate!.Value : scheme.InterestRate;
                DateTime openingDate = row.OpeningDate?.Date ?? maxOpeningDate;

                int paidInstallments;
                decimal depositedAmount;
                if (row.TotalDepositedAmount.HasValue && row.TotalDepositedAmount.Value > 0m)
                {
                    depositedAmount = Math.Round(row.TotalDepositedAmount.Value, 2, MidpointRounding.AwayFromZero);
                    paidInstallments = Math.Max(0, (int)Math.Floor((double)(depositedAmount / row.InstallmentAmount) + 1e-6));
                }
                else
                {
                    decimal rawCount = Math.Max(0m, row.TotalPaidInstallments ?? 0m);
                    depositedAmount = Math.Round(row.InstallmentAmount * rawCount, 2, MidpointRounding.AwayFromZero);
                    paidInstallments = row.InstallmentAmount > 0m
                        ? Math.Max(0, (int)Math.Floor((double)(depositedAmount / row.InstallmentAmount) + 1e-6))
                        : (int)Math.Floor(rawCount);
                }

                decimal accruedInt = Math.Round(row.LegacyAccruedInt, 2, MidpointRounding.AwayFromZero);
                DateTime maturityDate = row.MaturityDate?.Date ?? openingDate.AddMonths(durationMonths);
                decimal maturityAmount = (row.MaturityAmount.HasValue && row.MaturityAmount.Value > 0m)
                    ? Math.Round(row.MaturityAmount.Value, 2, MidpointRounding.AwayFromZero)
                    : ComputeExpectedMaturity(row.InstallmentAmount, durationMonths, interestRate, scheme.InterestMethod);

                validatedEntries.Add((row, branchId.Value, cust, scheme, openingDate, durationMonths, interestRate, paidInstallments, depositedAmount, accruedInt, maturityDate, maturityAmount));
            }

            if (validationErrors.Any())
            {
                return BadRequest(new
                {
                    message = $"एक्सेल डेटा पडताळणीत {validationErrors.Count} त्रुटी आढळल्या; कोणतीही नोंद सेव्ह केली नाही.",
                    errors = validationErrors
                });
            }

            int userId = User?.Identity?.IsAuthenticated == true && User.GetUserId() > 0 ? User.GetUserId() : 1;
            IDbContextTransaction? transaction = _context.Database.IsRelational()
                ? await _context.Database.BeginTransactionAsync()
                : null;
            try
            {
                var summaryByScheme = new Dictionary<int, (string SchemeName, int Count, decimal Deposited, decimal Accrued)>();

                foreach (var item in validatedEntries)
                {
                    string rawNext = await GenerateNextRdAccountNo(item.BranchId, item.Scheme.RdSchemeID, incrementSequence: true);
                    string formattedAccNo = LuhnHelper.Format14Digit(rawNext);
                    int fyId = (await Helpers.FinancialYearResolverHelper.ResolveActiveFinancialYearAsync(_context, item.OpeningDate, null, User))?.FinancialYearID ?? 1;
                    string? cleanLegacy = string.IsNullOrWhiteSpace(item.Row.LegacyAccountNumber) ? null : item.Row.LegacyAccountNumber.Trim();

                    var rdAccount = new RdAccount
                    {
                        BranchID = item.BranchId,
                        FinancialYearID = fyId,
                        CustomerID = item.Cust.CustomerID,
                        RdSchemeID = item.Scheme.RdSchemeID,
                        AccountNo = formattedAccNo,
                        LegacyAccountNumber = cleanLegacy,
                        PassbookNo = string.IsNullOrWhiteSpace(item.Row.PassbookNo) ? null : item.Row.PassbookNo.Trim(),
                        AccountType = "Single",
                        OpeningDate = item.OpeningDate,
                        InstallmentAmount = item.Row.InstallmentAmount,
                        DurationMonths = item.DurationMonths,
                        InterestRate = item.InterestRate,
                        MaturityDate = item.MaturityDate,
                        MaturityAmount = item.MaturityAmount,
                        TotalPaidInstallments = item.PaidInstallments,
                        TotalDepositedAmount = item.DepositedAmount,
                        LegacyAccruedInt = item.AccruedInt,
                        CumulativeInterestAccrued = item.AccruedInt,
                        NomineeName = string.IsNullOrWhiteSpace(item.Row.NomineeName) ? null : item.Row.NomineeName.Trim(),
                        NomineeRelation = string.IsNullOrWhiteSpace(item.Row.NomineeRelation) ? null : item.Row.NomineeRelation.Trim(),
                        IsLegacyAccount = true,
                        Status = "Active",
                        CreatedBy = userId,
                        CreatedDate = DateTime.Now
                    };

                    _context.RdAccounts.Add(rdAccount);
                    await _context.SaveChangesAsync();

                    var openingVoucherNo = $"JV-RD-OP-{formattedAccNo}";
                    var opVoucher = await _context.Vouchers.FirstOrDefaultAsync(v => v.VoucherNo == openingVoucherNo);
                    if (opVoucher == null)
                    {
                        opVoucher = new Voucher
                        {
                            BranchID = item.BranchId,
                            VoucherNo = openingVoucherNo,
                            VoucherDate = item.OpeningDate,
                            VoucherType = "Journal",
                            TotalAmount = item.DepositedAmount,
                            Narration = $"आवर्ती ठेव आरंभिक शिल्लक स्थलांतर (RD Opening Excel Import): {formattedAccNo}",
                            Status = "Approved",
                            ApprovedBy = userId,
                            ApprovedOn = DateTime.Now,
                            CreatedBy = userId,
                            CreatedOn = DateTime.Now
                        };
                        _context.Vouchers.Add(opVoucher);
                        await _context.SaveChangesAsync();
                    }

                    _context.RdTransactions.Add(new RdTransaction
                    {
                        BranchID = item.BranchId,
                        RdAccountID = rdAccount.RdAccountID,
                        VoucherID = opVoucher.VoucherID,
                        TransactionDate = item.OpeningDate,
                        TransactionType = "Installment",
                        InstallmentNo = item.PaidInstallments,
                        DebitCredit = "Cr",
                        PrincipalAmount = item.DepositedAmount,
                        PenaltyAmount = 0m,
                        InterestAmount = 0m,
                        BalanceAfterTxn = item.DepositedAmount,
                        Narration = $"मायग्रेटेड आरडी खाते सुरुवाती शिल्लक (Excel Import): {formattedAccNo}",
                        CreatedBy = userId
                    });

                    if (item.AccruedInt > 0m)
                    {
                        // Keep exact phrase "मायग्रेटेड आरडी संचित व्याज" so RdClosureSettlementHelper excludes it from nonMigrationCr (no double counting!)
                        _context.RdTransactions.Add(new RdTransaction
                        {
                            BranchID = item.BranchId,
                            RdAccountID = rdAccount.RdAccountID,
                            VoucherID = opVoucher.VoucherID,
                            TransactionDate = item.OpeningDate,
                            TransactionType = "Accrual",
                            DebitCredit = "Cr",
                            PrincipalAmount = 0m,
                            PenaltyAmount = 0m,
                            InterestAmount = item.AccruedInt,
                            BalanceAfterTxn = item.DepositedAmount,
                            Narration = $"मायग्रेटेड आरडी संचित व्याज: {formattedAccNo}",
                            CreatedBy = userId
                        });
                    }

                    await _context.SaveChangesAsync();

                    await Helpers.RdInstallmentCollectionRollbackHelper.ReconcileRdSchedulesWithDepositedAmountAsync(
                        _context,
                        rdAccount,
                        deletedVoucherIds: null,
                        fallbackPaidDate: item.OpeningDate);

                    if (!summaryByScheme.TryGetValue(item.Scheme.RdSchemeID, out var agg))
                    {
                        summaryByScheme[item.Scheme.RdSchemeID] = (item.Scheme.SchemeName, 1, item.DepositedAmount, item.AccruedInt);
                    }
                    else
                    {
                        summaryByScheme[item.Scheme.RdSchemeID] = (agg.SchemeName, agg.Count + 1, agg.Deposited + item.DepositedAmount, agg.Accrued + item.AccruedInt);
                    }
                }

                if (transaction != null) await transaction.CommitAsync();

                try
                {
                    await SyncRdOpeningBalancesInternalAsync();
                }
                catch (Exception syncEx)
                {
                    Console.WriteLine($"Error auto-syncing RD opening balances after import: {syncEx.Message}");
                }

                decimal totalDeposited = summaryByScheme.Values.Sum(v => v.Deposited);
                decimal totalAccrued = summaryByScheme.Values.Sum(v => v.Accrued);

                return Ok(new
                {
                    message = $"एकूण {validatedEntries.Count} आरडी खाती ({summaryByScheme.Count} योजना) यशस्वीरीत्या आयात करून खतावणी सिंक झाली!",
                    importedCount = validatedEntries.Count,
                    totalDeposited,
                    totalAccruedInterest = totalAccrued,
                    schemes = summaryByScheme.Select(kv => new
                    {
                        rdSchemeID = kv.Key,
                        schemeName = kv.Value.SchemeName,
                        count = kv.Value.Count,
                        totalDeposited = kv.Value.Deposited,
                        totalAccruedInterest = kv.Value.Accrued
                    }).ToList()
                });
            }
            catch (Exception ex)
            {
                if (transaction != null) await transaction.RollbackAsync();
                return StatusCode(500, new { message = $"आरडी एक्सेल आयात करताना त्रुटी आली: {ex.Message}" });
            }
            finally
            {
                if (transaction != null) await transaction.DisposeAsync();
            }
        }

        // PUT: api/RdAccounts/5
        [HttpPut("{id}")]
        public async Task<IActionResult> PutRdAccount(int id, RdAccount updated)
        {
            var account = await _context.RdAccounts
                .Include(a => a.RdScheme)
                .FirstOrDefaultAsync(a => a.RdAccountID == id);
            if (account == null)
            {
                return NotFound(new { message = "आरडी खाते सापडले नाही." });
            }

            int originalRdSchemeId = account.RdSchemeID;
            int targetBranchForEdit = updated.BranchID > 0 ? updated.BranchID : account.BranchID;
            int targetSchemeForEdit = updated.RdSchemeID > 0 ? updated.RdSchemeID : account.RdSchemeID;

            if (targetSchemeForEdit > 0 && (targetSchemeForEdit != originalRdSchemeId || targetBranchForEdit != account.BranchID))
            {
                var editSchemeObj = await _context.RdSchemes.AsNoTracking()
                    .FirstOrDefaultAsync(s => s.RdSchemeID == targetSchemeForEdit);
                if (editSchemeObj != null && editSchemeObj.BranchID.HasValue && editSchemeObj.BranchID.Value > 0 && editSchemeObj.BranchID.Value != targetBranchForEdit)
                {
                    return BadRequest(new { message = $"निवडलेली आवर्ती ठेव योजना फक्त विशिष्ट शाखेसाठी (शाखा क्र. {editSchemeObj.BranchID.Value}) मर्यादित आहे. या शाखेसाठी (शाखा क्र. {targetBranchForEdit}) ती वापरता येत नाही." });
                }
            }

            // Keep the same AccountNo on edit - do not change account number!
            if (updated.CustomerID > 0) account.CustomerID = updated.CustomerID;
            if (updated.RdSchemeID > 0) account.RdSchemeID = updated.RdSchemeID;
            if (!string.IsNullOrWhiteSpace(updated.LegacyAccountNumber))
            {
                string trimmedLegacy = updated.LegacyAccountNumber.Trim();
                bool dupLegacy = await _context.RdAccounts.AnyAsync(r =>
                    r.RdAccountID != account.RdAccountID &&
                    r.BranchID == account.BranchID &&
                    r.RdSchemeID == account.RdSchemeID &&
                    r.LegacyAccountNumber != null &&
                    r.LegacyAccountNumber.Trim() == trimmedLegacy);
                if (dupLegacy)
                {
                    return BadRequest(new { message = $"जुना आरडी खाते / पावती क्रमांक '{trimmedLegacy}' या योजनेखाली आधीच नोंदवला आहे." });
                }
                account.LegacyAccountNumber = trimmedLegacy;
            }
            else
            {
                account.LegacyAccountNumber = null;
            }

            bool principalOrCountChanged = Math.Abs(account.TotalDepositedAmount - updated.TotalDepositedAmount) > 0.01m ||
                                           account.TotalPaidInstallments != updated.TotalPaidInstallments ||
                                           Math.Abs(account.LegacyAccruedInt - updated.LegacyAccruedInt) > 0.01m;

            if (account.IsLegacyAccount && (principalOrCountChanged || (updated.RdSchemeID > 0 && updated.RdSchemeID != originalRdSchemeId)))
            {
                string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
                if (lockError != null)
                {
                    return Conflict(new { message = lockError });
                }
            }

            if (!account.IsLegacyAccount)
            {
                string? dateGuardErr = await Helpers.TransactionDateGuardHelper.ValidateOpenBranchDateAsync(
                    _context,
                    account.BranchID > 0 ? account.BranchID : 1,
                    updated.OpeningDate,
                    "आरडी खाते अद्ययावत करणे");
                if (dateGuardErr == null && account.OpeningDate.Date != updated.OpeningDate.Date)
                {
                    dateGuardErr = await Helpers.TransactionDateGuardHelper.ValidateOpenBranchDateAsync(
                        _context,
                        account.BranchID > 0 ? account.BranchID : 1,
                        account.OpeningDate,
                        "आरडी खाते अद्ययावत करणे");
                }
                if (dateGuardErr != null)
                {
                    return BadRequest(new { message = dateGuardErr });
                }
            }

            bool hasPostMigrationTxns = await _context.RdTransactions
                .AsNoTracking()
                .AnyAsync(t => t.RdAccountID == account.RdAccountID &&
                               (t.TransactionType == "Installment" ||
                                t.TransactionType == "Payout" ||
                                t.TransactionType == "Premature_Close" ||
                                t.TransactionType == "Renewal" ||
                                t.TransactionType == "Close") &&
                               (t.Voucher == null || t.Voucher.VoucherNo == null || !t.Voucher.VoucherNo.StartsWith("JV-RD-OP-")));

            if (hasPostMigrationTxns && principalOrCountChanged)
            {
                return BadRequest(new
                {
                    message = "या आरडी खात्यावर मायग्रेशननंतरचे हप्ते किंवा बंद व्यवहार नोंदवलेले असल्यामुळे एकूण जमा रक्कम, हप्ते संख्या किंवा साचलेले जुने व्याज थेट बदलता येत नाही. कृपया संबंधित हप्ता व्हाउचर तपासा."
                });
            }

            account.PassbookNo = updated.PassbookNo;
            account.OpeningDate = updated.OpeningDate;
            account.InstallmentAmount = updated.InstallmentAmount;
            account.DurationMonths = updated.DurationMonths;
            account.InterestRate = updated.InterestRate;
            account.MaturityDate = updated.MaturityDate;
            account.MaturityAmount = updated.MaturityAmount;
            if (account.IsLegacyAccount && !hasPostMigrationTxns)
            {
                decimal roundedDep = Math.Round(Math.Max(0m, updated.TotalDepositedAmount), 2, MidpointRounding.AwayFromZero);
                account.TotalDepositedAmount = roundedDep;
                if (roundedDep > 0m && account.InstallmentAmount > 0m)
                {
                    account.TotalPaidInstallments = Math.Max(0, (int)Math.Floor((double)(roundedDep / account.InstallmentAmount) + 1e-6));
                }
                else
                {
                    account.TotalPaidInstallments = Math.Max(0, updated.TotalPaidInstallments);
                }
            }
            else
            {
                account.TotalPaidInstallments = updated.TotalPaidInstallments;
                account.TotalDepositedAmount = updated.TotalDepositedAmount;
            }
            account.LegacyAccruedInt = updated.LegacyAccruedInt;
            account.NomineeName = updated.NomineeName;
            account.NomineeRelation = updated.NomineeRelation;
            account.Remarks = updated.Remarks;
            account.ModifiedDate = DateTime.UtcNow;

            if (account.IsLegacyAccount && !hasPostMigrationTxns)
            {
                string openingVoucherNo = $"JV-RD-OP-{account.AccountNo}";
                var opVoucher = await _context.Vouchers.FirstOrDefaultAsync(v => v.VoucherNo == openingVoucherNo);
                if (opVoucher == null)
                {
                    opVoucher = new Voucher
                    {
                        BranchID = account.BranchID,
                        VoucherNo = openingVoucherNo,
                        VoucherDate = account.OpeningDate,
                        VoucherType = "Journal",
                        TotalAmount = account.TotalDepositedAmount,
                        Narration = $"आवर्ती ठेव आरंभिक शिल्लक स्थलांतर (RD Opening Balance Migration): {account.AccountNo}",
                        Status = "Approved",
                        ApprovedBy = account.CreatedBy > 0 ? account.CreatedBy : 1,
                        ApprovedOn = DateTime.Now,
                        CreatedBy = account.CreatedBy > 0 ? account.CreatedBy : 1,
                        CreatedOn = DateTime.Now
                    };
                    _context.Vouchers.Add(opVoucher);
                    await _context.SaveChangesAsync();
                }
                else
                {
                    opVoucher.VoucherDate = account.OpeningDate;
                    opVoucher.TotalAmount = account.TotalDepositedAmount;
                    opVoucher.Status = "Approved";
                }

                var opInstallmentTx = await _context.RdTransactions
                    .FirstOrDefaultAsync(t => t.RdAccountID == account.RdAccountID &&
                                              t.TransactionType == "Installment" &&
                                              t.DebitCredit == "Cr" &&
                                              (t.VoucherID == opVoucher.VoucherID ||
                                               (t.Narration != null && t.Narration.Contains("मायग्रेटेड आरडी खाते सुरुवाती शिल्लक"))));

                if (opInstallmentTx == null)
                {
                    _context.RdTransactions.Add(new RdTransaction
                    {
                        BranchID = account.BranchID,
                        RdAccountID = account.RdAccountID,
                        VoucherID = opVoucher.VoucherID,
                        TransactionDate = account.OpeningDate,
                        TransactionType = "Installment",
                        InstallmentNo = account.TotalPaidInstallments,
                        DebitCredit = "Cr",
                        PrincipalAmount = account.TotalDepositedAmount,
                        PenaltyAmount = 0,
                        InterestAmount = 0,
                        BalanceAfterTxn = account.TotalDepositedAmount,
                        Narration = $"मायग्रेटेड आरडी खाते सुरुवाती शिल्लक: {account.AccountNo}",
                        CreatedBy = account.CreatedBy > 0 ? account.CreatedBy : 1
                    });
                }
                else
                {
                    opInstallmentTx.VoucherID = opVoucher.VoucherID;
                    opInstallmentTx.TransactionDate = account.OpeningDate;
                    opInstallmentTx.InstallmentNo = account.TotalPaidInstallments;
                    opInstallmentTx.PrincipalAmount = account.TotalDepositedAmount;
                    opInstallmentTx.BalanceAfterTxn = account.TotalDepositedAmount;
                }
            }

            await _context.SaveChangesAsync();

            if (account.IsLegacyAccount && !hasPostMigrationTxns)
            {
                await Helpers.RdInstallmentCollectionRollbackHelper.ReconcileRdSchedulesWithDepositedAmountAsync(
                    _context,
                    account,
                    deletedVoucherIds: null,
                    fallbackPaidDate: account.OpeningDate);
            }

            if (account.IsLegacyAccount)
            {
                try
                {
                    await SyncRdOpeningBalancesInternalAsync();
                }
                catch (Exception ex)
                {
                    Console.WriteLine($"Error syncing RD opening balance on update: {ex.Message}");
                }
            }
            return Ok(account);
        }

        // DELETE: api/RdAccounts/5
        [HttpDelete("{id}")]
        public async Task<IActionResult> DeleteRdAccount(int id)
        {
            var account = await _context.RdAccounts
                .FirstOrDefaultAsync(a => a.RdAccountID == id);

            if (account == null)
            {
                return NotFound(new { message = "आरडी खाते सापडले नाही." });
            }

            if (User?.Identity?.IsAuthenticated == true && !User.IsHeadOfficeAdmin())
            {
                int callerBranchId = User.GetOperatingBranchId();
                if (callerBranchId > 0 && account.BranchID != callerBranchId)
                {
                    return Forbid();
                }
            }

            if (account.IsLegacyAccount)
            {
                string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
                if (lockError != null)
                {
                    return Conflict(new { message = lockError });
                }
            }
            else
            {
                string? dateGuardErr = await Helpers.TransactionDateGuardHelper.ValidateOpenBranchDateAsync(
                    _context,
                    account.BranchID > 0 ? account.BranchID : 1,
                    account.OpeningDate,
                    "आरडी खाते डिलीट करणे");
                if (dateGuardErr != null)
                {
                    return BadRequest(new { message = dateGuardErr });
                }
            }

            var transactions = await _context.RdTransactions.Where(t => t.RdAccountID == id).ToListAsync();
            
            // कठोर बँकिंग नियम: खात्यावर नंतरचे कोणतेही आर्थिक व्यवहार (हप्ते / दंड / व्याज / इतर व्यवहार) झालेले नसावेत
            int initialAllowedInstallments = account.IsLegacyAccount ? account.TotalPaidInstallments : 1;
            bool hasSubsequentTxns = transactions.Any(t =>
                t.InstallmentNo > initialAllowedInstallments ||
                (t.TransactionType != "Installment" && t.TransactionType != "Accrual" && t.TransactionType != "Opening") ||
                (!account.IsLegacyAccount && t.TransactionDate.Date > account.OpeningDate.Date && !(t.Narration ?? "").Contains("नवीन आरडी खाते उघडले")) ||
                (account.IsLegacyAccount && t.TransactionDate.Date > account.OpeningDate.Date && !(t.Narration ?? "").Contains("मायग्रेटेड"))
            );

            bool hasSubsequentPaidSchedules = await _context.RDInstallmentSchedules
                .AnyAsync(s => s.RdAccountID == id && s.InstallmentNo > initialAllowedInstallments && s.Status == "Paid");

            var txVoucherIds = transactions.Where(t => t.VoucherID.HasValue && t.VoucherID.Value > 0).Select(t => t.VoucherID!.Value).Distinct().ToList();
            var schedVoucherIds = await _context.RDInstallmentSchedules
                .Where(s => s.RdAccountID == id && s.VoucherID.HasValue && s.VoucherID.Value > 0)
                .Select(s => s.VoucherID!.Value)
                .Distinct()
                .ToListAsync();
            var allCandidateVIds = txVoucherIds.Union(schedVoucherIds).Distinct().ToList();

            var linkedOpeningVouchers = await _context.Vouchers
                .Include(v => v.VoucherDetails)
                .Where(v => allCandidateVIds.Contains(v.VoucherID) ||
                            (!string.IsNullOrEmpty(account.AccountNo) &&
                             (v.VoucherNo == $"REC-RD-OPEN-{account.AccountNo}" ||
                              v.VoucherNo == $"JV-RD-OPEN-{account.AccountNo}")))
                .ToListAsync();

            if (!account.IsLegacyAccount && linkedOpeningVouchers.Any(v => v.Status == "Approved"))
            {
                return BadRequest(new { message = "या आरडी खात्याचे ओपनिंग व्हाउचर मंजूर (Approved) झालेले आहे. खाते डिलीट करण्यापूर्वी व्हाउचर पासिंगमधून संबंधित व्हाउचर अन-पास (Unpass) करा." });
            }

            bool hasActiveLien = account.IsLienMarked || await _context.LoanDepositCollaterals
                .AnyAsync(c => c.DepositAccountID == id &&
                               (c.CollateralType == "RecurringDeposit" || c.CollateralType == "RD") &&
                               c.LienStatus != "Released" &&
                               c.LienStatus != "Invoked");

            if (hasActiveLien)
            {
                return BadRequest(new { message = "या आरडी खात्यावर सक्रिय कर्ज तारण बोजा (Lien) नोंदवला आहे. प्रथम कर्ज बोजा मोकळा करा आणि नंतर खाते डिलीट करा." });
            }

            if (hasSubsequentTxns || hasSubsequentPaidSchedules)
            {
                return BadRequest(new { message = "हे खाते डिलीट करता येणार नाही कारण या खात्यावर नंतरचे आर्थिक व्यवहार (Transactions / हप्ते) झालेले आहेत." });
            }

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                if (transactions.Any())
                {
                    _context.RdTransactions.RemoveRange(transactions);
                }

                var accruals = await _context.RdInterestAccruals.Where(a => a.RdAccountID == id).ToListAsync();
                if (accruals.Any())
                {
                    _context.RdInterestAccruals.RemoveRange(accruals);
                }

                var schedules = await _context.RDInstallmentSchedules.Where(s => s.RdAccountID == id).ToListAsync();
                if (schedules.Any())
                {
                    _context.RDInstallmentSchedules.RemoveRange(schedules);
                }

                // Check and rollback sequence to the highest sequence among remaining accounts
                var remainingAccounts = await _context.RdAccounts
                    .Where(a => a.BranchID == account.BranchID && a.RdAccountID != id)
                    .Select(a => a.AccountNo)
                    .ToListAsync();

                int remainingMaxSeq = 0;
                foreach (var accNo in remainingAccounts)
                {
                    string digits = new string(accNo.Where(char.IsDigit).ToArray());
                    if (digits.Length == 14)
                    {
                        if (int.TryParse(digits.Substring(6, 7), out int parsedSeq) && parsedSeq > remainingMaxSeq)
                        {
                            remainingMaxSeq = parsedSeq;
                        }
                    }
                }

                var seq = await _context.RdAccountSequences
                    .FirstOrDefaultAsync(s => s.BranchID == account.BranchID && (s.SchemeCodeNumeric == 501 || s.ProductType == "RD"));
                if (seq != null)
                {
                    seq.CurrentValue = remainingMaxSeq;
                    seq.LastSequenceNumber = remainingMaxSeq;
                    seq.UpdatedOn = DateTime.UtcNow;
                    _context.RdAccountSequences.Update(seq);
                }

                _context.RdAccounts.Remove(account);
                await _context.SaveChangesAsync();

                if (!account.IsLegacyAccount)
                {
                    var linkedVchNos = linkedOpeningVouchers
                        .Where(v => !string.IsNullOrWhiteSpace(v.VoucherNo))
                        .Select(v => v.VoucherNo)
                        .Distinct()
                        .ToList();

                    if (account.SavingAccountID.HasValue && account.SavingAccountID.Value > 0)
                    {
                        var sbAcc = await _context.SavingAccountMasters.FindAsync(account.SavingAccountID.Value);
                        if (sbAcc != null)
                        {
                            SavingTransaction? sbTx = null;
                            if (linkedVchNos.Any())
                            {
                                sbTx = await _context.SavingTransactions
                                    .FirstOrDefaultAsync(st => st.SavingAccountID == sbAcc.SavingAccountID &&
                                                               st.VoucherNo != null &&
                                                               linkedVchNos.Contains(st.VoucherNo));
                            }
                            if (sbTx == null && !string.IsNullOrEmpty(account.AccountNo))
                            {
                                sbTx = await _context.SavingTransactions
                                    .FirstOrDefaultAsync(st => st.SavingAccountID == sbAcc.SavingAccountID &&
                                                               st.TransactionType == "Withdrawal" &&
                                                               st.Narration != null &&
                                                               st.Narration.Contains(account.AccountNo));
                            }

                            if (sbTx != null)
                            {
                                sbAcc.CurrentBalance += sbTx.Amount;
                                _context.Entry(sbAcc).State = EntityState.Modified;

                                var sbPassbooks = await _context.SavingPassbooks
                                    .Where(p => p.TransactionID == sbTx.TransactionID)
                                    .ToListAsync();
                                if (sbPassbooks.Any())
                                {
                                    _context.SavingPassbooks.RemoveRange(sbPassbooks);
                                }
                                _context.SavingTransactions.Remove(sbTx);
                            }
                        }
                    }

                    if (linkedOpeningVouchers.Any())
                    {
                        var vouchersToHardDelete = new List<Voucher>();
                        foreach (var lv in linkedOpeningVouchers)
                        {
                            bool usedElsewhere = await _context.RdTransactions.AnyAsync(t => t.VoucherID == lv.VoucherID) ||
                                                 await _context.RDInstallmentSchedules.AnyAsync(s => s.VoucherID == lv.VoucherID) ||
                                                 await _context.RdInterestAccruals.AnyAsync(a => a.VoucherID == lv.VoucherID);
                            if (!usedElsewhere)
                            {
                                vouchersToHardDelete.Add(lv);
                            }
                        }

                        if (vouchersToHardDelete.Any())
                        {
                            var delIds = vouchersToHardDelete.Select(v => v.VoucherID).ToList();
                            var revRefs = await _context.Vouchers
                                .Where(v => v.RelatedVoucherID.HasValue && delIds.Contains(v.RelatedVoucherID.Value))
                                .ToListAsync();
                            foreach (var rv in revRefs) rv.RelatedVoucherID = null;
                            foreach (var dv in vouchersToHardDelete) dv.RelatedVoucherID = null;
                            await _context.SaveChangesAsync();

                            foreach (var dv in vouchersToHardDelete)
                            {
                                if (dv.VoucherDetails != null && dv.VoucherDetails.Any())
                                {
                                    _context.VoucherDetails.RemoveRange(dv.VoucherDetails);
                                }
                                _context.Vouchers.Remove(dv);
                            }
                        }
                    }

                    await _context.SaveChangesAsync();
                }
                else
                {
                    var legacyOpVouchers = await _context.Vouchers
                        .Include(v => v.VoucherDetails)
                        .Where(v => (allCandidateVIds.Contains(v.VoucherID) && v.VoucherNo != null && v.VoucherNo.StartsWith("JV-RD-OP-")) ||
                                    (!string.IsNullOrEmpty(account.AccountNo) && v.VoucherNo == $"JV-RD-OP-{account.AccountNo}"))
                        .ToListAsync();

                    if (legacyOpVouchers.Any())
                    {
                        var legacyVouchersToDelete = new List<Voucher>();
                        foreach (var lv in legacyOpVouchers)
                        {
                            bool usedElsewhere = await _context.RdTransactions.AnyAsync(t => t.VoucherID == lv.VoucherID) ||
                                                 await _context.RDInstallmentSchedules.AnyAsync(s => s.VoucherID == lv.VoucherID) ||
                                                 await _context.RdInterestAccruals.AnyAsync(a => a.VoucherID == lv.VoucherID);
                            if (!usedElsewhere)
                            {
                                legacyVouchersToDelete.Add(lv);
                            }
                        }

                        if (legacyVouchersToDelete.Any())
                        {
                            var delVoucherIds = legacyVouchersToDelete.Select(v => v.VoucherID).ToList();
                            var revRefs = await _context.Vouchers
                                .Where(v => v.RelatedVoucherID.HasValue && delVoucherIds.Contains(v.RelatedVoucherID.Value))
                                .ToListAsync();
                            foreach (var rv in revRefs) rv.RelatedVoucherID = null;
                            foreach (var dv in legacyVouchersToDelete) dv.RelatedVoucherID = null;
                            await _context.SaveChangesAsync();

                            foreach (var dv in legacyVouchersToDelete)
                            {
                                if (dv.VoucherDetails != null && dv.VoucherDetails.Any())
                                {
                                    _context.VoucherDetails.RemoveRange(dv.VoucherDetails);
                                }
                                _context.Vouchers.Remove(dv);
                            }
                        }
                    }
                }
                await _context.SaveChangesAsync();

                // If the deleted record was the highest/only RdAccountID, automatically decrement/reseed identity counter
                try
                {
                    var maxRemainingId = await _context.RdAccounts.MaxAsync(r => (int?)r.RdAccountID) ?? 0;
                    if (id >= maxRemainingId)
                    {
                        int reseedVal = maxRemainingId;
                        await _context.Database.ExecuteSqlInterpolatedAsync($"DBCC CHECKIDENT ('RdAccounts', RESEED, {reseedVal});");
                    }
                }
                catch (Exception reseedEx)
                {
                    Console.WriteLine($"[WARNING] RdAccount reseed error: {reseedEx.Message}");
                }

                await transaction.CommitAsync();

                if (account.IsLegacyAccount)
                {
                    try
                    {
                        await SyncRdOpeningBalancesInternalAsync();
                    }
                    catch (Exception ex)
                    {
                        Console.WriteLine($"Error syncing RD opening balance on delete: {ex.Message}");
                    }
                }

                return Ok(new { message = "आरडी खाते यशस्वीरीत्या डिलीट केले." });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, new { message = $"खाते डिलीट करताना त्रुटी आली: {ex.Message}" });
            }
        }

        // POST: api/RdAccounts/OpeningBalance/BulkDelete
        [HttpPost("OpeningBalance/BulkDelete")]
        [Authorize]
        public async Task<IActionResult> BulkDeleteOpeningBalances([FromBody] BulkDeleteRdOpeningBalancesRequest request)
        {
            string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
            if (lockError != null) return Conflict(new { message = lockError });

            var distinctIds = (request?.RdAccountIds ?? new List<int>())
                .Where(id => id > 0)
                .Distinct()
                .ToList();
            if (!distinctIds.Any())
            {
                return BadRequest(new { message = "डिलीट करण्यासाठी किमान एक आरडी खाते निवडा." });
            }

            var accounts = await _context.RdAccounts
                .Where(a => distinctIds.Contains(a.RdAccountID))
                .ToListAsync();
            if (!accounts.Any())
            {
                return NotFound(new { message = "निवडलेली आरडी खाती डेटाबेसमध्ये सापडली नाहीत." });
            }

            if (User?.Identity?.IsAuthenticated == true && !User.IsHeadOfficeAdmin())
            {
                int callerBranchId = User.GetOperatingBranchId();
                if (callerBranchId > 0 && accounts.Any(a => a.BranchID != callerBranchId))
                {
                    return StatusCode(403, new { message = "तुम्ही फक्त तुमच्या स्वतःच्या शाखेची आरडी आरंभिक शिल्लक खाती डिलीट करू शकता." });
                }
            }

            var candidateIds = accounts.Select(a => a.RdAccountID).ToList();

            var allTxns = await _context.RdTransactions
                .Where(t => candidateIds.Contains(t.RdAccountID))
                .ToListAsync();
            var txnsByAccount = allTxns
                .GroupBy(t => t.RdAccountID)
                .ToDictionary(g => g.Key, g => g.ToList());

            var allSchedules = await _context.RDInstallmentSchedules
                .Where(s => candidateIds.Contains(s.RdAccountID))
                .ToListAsync();
            var schedulesByAccount = allSchedules
                .GroupBy(s => s.RdAccountID)
                .ToDictionary(g => g.Key, g => g.ToList());

            var activeLienRdIds = new HashSet<int>(await _context.LoanDepositCollaterals
                .Where(c => candidateIds.Contains(c.DepositAccountID) &&
                            (c.CollateralType == "RecurringDeposit" || c.CollateralType == "RD") &&
                            c.LienStatus != "Released" &&
                            c.LienStatus != "Invoked")
                .Select(c => c.DepositAccountID)
                .Distinct()
                .ToListAsync());

            var deletableAccounts = new List<RdAccount>();
            var skippedItems = new List<object>();

            foreach (var acc in accounts)
            {
                string st = (acc.Status ?? string.Empty).Trim();
                txnsByAccount.TryGetValue(acc.RdAccountID, out var accTxns);
                accTxns ??= new List<RdTransaction>();
                schedulesByAccount.TryGetValue(acc.RdAccountID, out var accScheds);
                accScheds ??= new List<RdInstallmentSchedule>();

                int initialAllowedInstallments = acc.TotalPaidInstallments;
                bool hasSubsequentTxns = accTxns.Any(t =>
                    t.InstallmentNo > initialAllowedInstallments ||
                    (t.TransactionType != "Installment" && t.TransactionType != "Accrual" && t.TransactionType != "Opening") ||
                    (t.TransactionDate.Date > acc.OpeningDate.Date && !(t.Narration ?? "").Contains("मायग्रेटेड"))
                );
                bool hasSubsequentPaidSchedules = accScheds.Any(s =>
                    s.InstallmentNo > initialAllowedInstallments && s.Status == "Paid");

                if (!acc.IsLegacyAccount)
                {
                    skippedItems.Add(new
                    {
                        rdAccountID = acc.RdAccountID,
                        accountNo = acc.AccountNo,
                        reason = "हे नियमित आरडी खाते आहे (आरंभिक स्थलांतर नाही) — एकत्र डिलीटमधून वगळले."
                    });
                }
                else if (st.Equals("Closed", StringComparison.OrdinalIgnoreCase) ||
                         st.Equals("Matured", StringComparison.OrdinalIgnoreCase) ||
                         st.Equals("PrematureClosed", StringComparison.OrdinalIgnoreCase))
                {
                    skippedItems.Add(new
                    {
                        rdAccountID = acc.RdAccountID,
                        accountNo = acc.AccountNo,
                        reason = "हे आरडी खाते आधीच बंद (Closed/Matured) झाले आहे."
                    });
                }
                else if (acc.IsLienMarked || activeLienRdIds.Contains(acc.RdAccountID))
                {
                    skippedItems.Add(new
                    {
                        rdAccountID = acc.RdAccountID,
                        accountNo = acc.AccountNo,
                        reason = "या आरडी खात्यावर सक्रिय कर्ज तारण बोजा (Lien) नोंदवला आहे — सुरक्षिततेसाठी वगळले."
                    });
                }
                else if (hasSubsequentTxns || hasSubsequentPaidSchedules)
                {
                    skippedItems.Add(new
                    {
                        rdAccountID = acc.RdAccountID,
                        accountNo = acc.AccountNo,
                        reason = "या खात्यावर स्थलांतरानंतरचे हप्ते/आर्थिक व्यवहार नोंदवलेले आहेत — सुरक्षिततेसाठी वगळले."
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
                    deletedTotalDeposited = 0m,
                    skippedCount = skippedItems.Count,
                    skippedItems,
                    message = "निवडलेल्या कोणत्याही खात्यावर एकत्र डिलीट करता आले नाही. कृपया वगळलेल्या खात्यांची कारणे तपासा."
                });
            }

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var delIds = deletableAccounts.Select(a => a.RdAccountID).ToList();
                var delIdSet = new HashSet<int>(delIds);
                var delAccNos = deletableAccounts
                    .Where(a => !string.IsNullOrWhiteSpace(a.AccountNo))
                    .Select(a => a.AccountNo)
                    .Distinct()
                    .ToList();
                var delOpVoucherNos = delAccNos.Select(n => $"JV-RD-OP-{n}").ToList();
                var affectedBranchIds = deletableAccounts.Select(a => a.BranchID).Distinct().ToList();
                decimal deletedTotalDeposited = deletableAccounts.Sum(a => a.TotalDepositedAmount);
                int maxDeletedId = deletableAccounts.Max(a => a.RdAccountID);

                var txnsToDelete = allTxns.Where(t => delIdSet.Contains(t.RdAccountID)).ToList();
                var schedulesToDelete = allSchedules.Where(s => delIdSet.Contains(s.RdAccountID)).ToList();
                var accrualsToDelete = await _context.RdInterestAccruals
                    .Where(a => delIds.Contains(a.RdAccountID))
                    .ToListAsync();

                var candidateVIds = txnsToDelete
                    .Where(t => t.VoucherID.HasValue && t.VoucherID.Value > 0)
                    .Select(t => t.VoucherID!.Value)
                    .Union(schedulesToDelete
                        .Where(s => s.VoucherID.HasValue && s.VoucherID.Value > 0)
                        .Select(s => s.VoucherID!.Value))
                    .Union(accrualsToDelete
                        .Where(a => a.VoucherID > 0)
                        .Select(a => a.VoucherID))
                    .Distinct()
                    .ToList();

                if (txnsToDelete.Any()) _context.RdTransactions.RemoveRange(txnsToDelete);
                if (accrualsToDelete.Any()) _context.RdInterestAccruals.RemoveRange(accrualsToDelete);
                if (schedulesToDelete.Any()) _context.RDInstallmentSchedules.RemoveRange(schedulesToDelete);
                _context.RdAccounts.RemoveRange(deletableAccounts);
                await _context.SaveChangesAsync();

                // Clean up orphan JV-RD-OP-* migration vouchers
                var opVouchers = await _context.Vouchers
                    .Include(v => v.VoucherDetails)
                    .Where(v => (delOpVoucherNos.Any() && v.VoucherNo != null && delOpVoucherNos.Contains(v.VoucherNo)) ||
                                (candidateVIds.Any() && candidateVIds.Contains(v.VoucherID) && v.VoucherNo != null && v.VoucherNo.StartsWith("JV-RD-OP-")))
                    .ToListAsync();

                if (opVouchers.Any())
                {
                    var opVIds = opVouchers.Select(v => v.VoucherID).ToList();
                    var usedInTx = new HashSet<int>(await _context.RdTransactions
                        .Where(t => t.VoucherID.HasValue && opVIds.Contains(t.VoucherID.Value))
                        .Select(t => t.VoucherID!.Value)
                        .Distinct()
                        .ToListAsync());
                    var usedInSched = new HashSet<int>(await _context.RDInstallmentSchedules
                        .Where(s => s.VoucherID.HasValue && opVIds.Contains(s.VoucherID.Value))
                        .Select(s => s.VoucherID!.Value)
                        .Distinct()
                        .ToListAsync());
                    var usedInAccrual = new HashSet<int>(await _context.RdInterestAccruals
                        .Where(a => opVIds.Contains(a.VoucherID))
                        .Select(a => a.VoucherID)
                        .Distinct()
                        .ToListAsync());

                    var vouchersToDelete = opVouchers
                        .Where(v => !usedInTx.Contains(v.VoucherID) && !usedInSched.Contains(v.VoucherID) && !usedInAccrual.Contains(v.VoucherID))
                        .ToList();

                    if (vouchersToDelete.Any())
                    {
                        var delVIds = vouchersToDelete.Select(v => v.VoucherID).ToList();
                        var revRefs = await _context.Vouchers
                            .Where(v => v.RelatedVoucherID.HasValue && delVIds.Contains(v.RelatedVoucherID.Value))
                            .ToListAsync();
                        foreach (var rv in revRefs) rv.RelatedVoucherID = null;
                        foreach (var dv in vouchersToDelete) dv.RelatedVoucherID = null;
                        await _context.SaveChangesAsync();

                        foreach (var dv in vouchersToDelete)
                        {
                            if (dv.VoucherDetails != null && dv.VoucherDetails.Any())
                            {
                                _context.VoucherDetails.RemoveRange(dv.VoucherDetails);
                            }
                            _context.Vouchers.Remove(dv);
                        }
                    }
                }

                // Rollback RD account sequence once per affected branch
                foreach (var branchId in affectedBranchIds)
                {
                    var remainingAccounts = await _context.RdAccounts
                        .Where(a => a.BranchID == branchId)
                        .Select(a => a.AccountNo)
                        .ToListAsync();

                    int remainingMaxSeq = 0;
                    foreach (var accNo in remainingAccounts)
                    {
                        if (string.IsNullOrEmpty(accNo)) continue;
                        string digits = new string(accNo.Where(char.IsDigit).ToArray());
                        if (digits.Length == 14 && int.TryParse(digits.Substring(6, 7), out int parsedSeq) && parsedSeq > remainingMaxSeq)
                        {
                            remainingMaxSeq = parsedSeq;
                        }
                    }

                    var seq = await _context.RdAccountSequences
                        .FirstOrDefaultAsync(s => s.BranchID == branchId && (s.SchemeCodeNumeric == 501 || s.ProductType == "RD"));
                    if (seq != null)
                    {
                        seq.CurrentValue = remainingMaxSeq;
                        seq.LastSequenceNumber = remainingMaxSeq;
                        seq.UpdatedOn = DateTime.UtcNow;
                        _context.RdAccountSequences.Update(seq);
                    }
                }

                int auditUserId = User?.Identity?.IsAuthenticated == true && User.GetUserId() > 0 ? User.GetUserId() : 1;
                string auditUsername = User?.Identity?.Name ?? "system";
                string auditIp = HttpContext.Connection.RemoteIpAddress?.ToString() ?? "";
                var sampleNos = delAccNos.Count > 0
                    ? delAccNos
                    : deletableAccounts.Select(a => a.RdAccountID.ToString()).ToList();

                _context.AuditLogs.Add(new AuditLog
                {
                    UserID = auditUserId,
                    Username = auditUsername,
                    Action = "RD_OB_BULK_DELETED",
                    EntityName = "RdAccount",
                    EntityID = $"BULK({deletableAccounts.Count})",
                    Timestamp = DateTime.Now,
                    IPAddress = auditIp,
                    Status = "Success",
                    Details = $"RD OB BULK DELETED: {deletableAccounts.Count} account(s), Total Deposited: ₹{deletedTotalDeposited:N2}, Skipped: {skippedItems.Count}. Sample A/Cs: {string.Join(", ", sampleNos.Take(20))}{(sampleNos.Count > 20 ? " ..." : "")}"
                });
                await _context.SaveChangesAsync();

                try
                {
                    var maxRemainingId = await _context.RdAccounts.MaxAsync(r => (int?)r.RdAccountID) ?? 0;
                    if (maxDeletedId >= maxRemainingId)
                    {
                        await _context.Database.ExecuteSqlInterpolatedAsync($"DBCC CHECKIDENT ('RdAccounts', RESEED, {maxRemainingId});");
                    }
                }
                catch (Exception reseedEx)
                {
                    Console.WriteLine($"[WARNING] RdAccount bulk reseed error: {reseedEx.Message}");
                }

                await transaction.CommitAsync();

                try
                {
                    await SyncRdOpeningBalancesInternalAsync();
                }
                catch (Exception syncEx)
                {
                    Console.WriteLine($"Error syncing RD opening balance on bulk delete: {syncEx.Message}");
                }

                string summaryMsg = skippedItems.Count > 0
                    ? $"✅ {deletableAccounts.Count} आरडी आरंभिक शिल्लक खाती (एकूण जमा मुद्दल: ₹{deletedTotalDeposited:N2}) यशस्वीरित्या डिलीट झाली व मुख्य खतावणी (GL) सिंक करण्यात आली! ({skippedItems.Count} खाती सुरक्षिततेसाठी वगळली गेली.)"
                    : $"✅ {deletableAccounts.Count} आरडी आरंभिक शिल्लक खाती (एकूण जमा मुद्दल: ₹{deletedTotalDeposited:N2}) यशस्वीरित्या डिलीट झाली व मुख्य खतावणी (GL) सिंक करण्यात आली!";

                return Ok(new
                {
                    success = true,
                    deletedCount = deletableAccounts.Count,
                    deletedTotalDeposited,
                    skippedCount = skippedItems.Count,
                    skippedItems,
                    message = summaryMsg
                });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, new { message = "एकत्र डिलीट करताना त्रुटी आली: " + ex.Message });
            }
        }

        // POST: api/RdAccounts/5/CollectInstallment
        [HttpPost("{id}/CollectInstallment")]
        public async Task<IActionResult> CollectInstallment(
            int id, 
            [FromQuery] int count = 1, 
            [FromQuery] decimal penaltyAmount = 0, 
            [FromQuery] string payMode = "Cash", 
            [FromQuery] int? branchId = null, 
            [FromQuery] DateTime? collectionDate = null,
            [FromQuery] int? bankLedgerId = null,
            [FromQuery] int? sourceSavingAccountId = null,
            [FromQuery] int? sourcePigmyAccountId = null,
            [FromQuery] string? chequeNo = null,
            [FromQuery] decimal? depositAmount = null,
            [FromQuery] bool allowPostMaturity = false)
        {
            var account = await _context.RdAccounts
                .Include(a => a.RdScheme)
                .FirstOrDefaultAsync(a => a.RdAccountID == id);

            if (account == null || account.Status == "Closed")
            {
                return BadRequest("Account is closed or invalid.");
            }

            int totalDuration = account.DurationMonths > 0 ? account.DurationMonths : 12;
            DateTime effDate = collectionDate?.Date ?? DateTime.Today;

            decimal totalContractTarget = totalDuration * account.InstallmentAmount;
            decimal totalMaxRemaining = Math.Max(0m, totalContractTarget - account.TotalDepositedAmount);
            decimal totalInstallmentPrincipal = (depositAmount.HasValue && depositAmount.Value > 0)
                ? Math.Round(depositAmount.Value, 2, MidpointRounding.AwayFromZero)
                : Math.Round(account.InstallmentAmount * (count > 0 ? count : 1), 2, MidpointRounding.AwayFromZero);

            if (totalInstallmentPrincipal <= 0)
            {
                return BadRequest("हप्ता मुद्दल रक्कम शून्य किंवा उणे असू शकत नाही.");
            }

            bool isTenureCompleted = string.Equals(account.Status, "Matured", StringComparison.OrdinalIgnoreCase)
                || account.TotalPaidInstallments >= totalDuration
                || account.TotalDepositedAmount >= totalContractTarget - 0.01m
                || (account.MaturityDate != default && effDate.Date >= account.MaturityDate.Date);
            bool exceedsContractLimit = totalInstallmentPrincipal > totalMaxRemaining + 0.01m;

            if ((isTenureCompleted || exceedsContractLimit) && !allowPostMaturity)
            {
                return BadRequest(new
                {
                    code = "POST_MATURITY_CONFIRMATION_REQUIRED",
                    message = "ठेव कालावधी पूर्ण झाला आहे, तरीही पुढील हप्ता घ्यायचा आहे का?"
                });
            }

            // Core Banking Date Safeguards: Prevent future dating and transactions in closed financial years
            if (effDate.Date > DateTime.Today)
            {
                return BadRequest("आरडी हप्ता भरण्याची दिनांक भविष्यातील (Future Date) असू शकत नाही.");
            }

            var closedFy = await _context.FinancialYears
                .FirstOrDefaultAsync(fy => fy.IsClosed && effDate.Date >= fy.StartDate.Date && effDate.Date <= fy.EndDate.Date);
            if (closedFy != null)
            {
                return BadRequest($"निवडलेली तारीख बंद झालेल्या आर्थिक वर्षात ({closedFy.YearCode}) मोडत असल्याने या तारखेवर हप्ता भरता येत नाही.");
            }

            int operatingBranchIdForGuard = branchId.HasValue && branchId.Value > 0
                ? branchId.Value
                : (User.GetOperatingBranchId() > 0 ? User.GetOperatingBranchId() : account.BranchID);
            string? rdCollGuardErr = await Helpers.TransactionDateGuardHelper.ValidateOpenBranchesDateAsync(
                _context,
                new[] { operatingBranchIdForGuard, account.BranchID },
                effDate,
                "आरडी हप्ता संकलन");
            if (rdCollGuardErr != null)
            {
                return BadRequest(rdCollGuardErr);
            }

            using (var transaction = await _context.Database.BeginTransactionAsync())
            {
                try
                {
                    decimal totalReceived = Math.Round(totalInstallmentPrincipal + penaltyAmount, 2, MidpointRounding.AwayFromZero);

                    // Pre-sync / self-heal existing schedule rows against pre-transaction TotalDepositedAmount
                    // (ensures legacy migrated accounts e.g. 30/24 installments or partial balances are aligned before new waterfall allocation)
                    await Helpers.RdInstallmentCollectionRollbackHelper.ReconcileRdSchedulesWithDepositedAmountAsync(
                        _context,
                        account);

                    int currentPaid = account.TotalPaidInstallments;

                    var currentUser = HttpContext.User;
                    int makerUserId = currentUser.GetUserId();
                    if (makerUserId <= 0) makerUserId = 1;
                    int userBranchId = currentUser.GetOperatingBranchId();
                    bool isHO = currentUser.IsHeadOfficeAdmin();

                    int collectingBranchId = (isHO && branchId.HasValue && branchId.Value > 0)
                        ? branchId.Value
                        : (userBranchId > 0 ? userBranchId : (account.BranchID > 0 ? account.BranchID : 1));

                    // Accounting Vouchers & Payment Mode Resolution
                    var rdLiabilityLedger = await GetLiabilityLedgerAsync(account.RdScheme);
                    int branchCashId = await Helpers.CashLedgerHelper.GetCashLedgerIdAsync(_context, collectingBranchId, "RD");
                    var cashLedger = await _context.Ledgers.FindAsync(branchCashId);
                    var penaltyLedger = await GetPenaltyLedgerAsync(account.RdScheme);

                    int debitLedgerId = branchCashId;
                    string finalVoucherType = "Receipt";
                    string modeNarration = "रोख";

                    SavingAccountMaster? sourceSavingAcc = null;
                    PigmyAccount? sourcePigmyAcc = null;

                    string normalizedMode = (payMode ?? "Cash").Trim();

                    if (BankLedgerHelper.IsBankPaymentMode(normalizedMode))
                    {
                        finalVoucherType = "Journal";
                        var bankCheck = await BankLedgerHelper.ValidateBankLedgerAsync(_context, bankLedgerId);
                        if (bankCheck.IsValid)
                        {
                            var bLedger = bankCheck.Ledger;
                            if (bLedger != null)
                            {
                                debitLedgerId = bLedger.LedgerID;
                                finalVoucherType = "Receipt"; modeNarration = $"बँक ट्रान्सफर ({bLedger.LedgerName})";
                                if (!string.IsNullOrWhiteSpace(chequeNo)) modeNarration += $", Ref/Cheque: {chequeNo.Trim()}";
                            }
                            else
                            {
                                await transaction.RollbackAsync();
                                return BadRequest(bankCheck.ErrorMessage ?? "निवडलेले बँक खाते/लेजर सापडले नाही.");
                            }
                        }
                        else
                        {
                            await transaction.RollbackAsync();
                            return BadRequest(bankCheck.ErrorMessage ?? "बँक ट्रान्सफरसाठी कृपया बँक खाते निवडा.");
                        }
                    }
                    else if (normalizedMode.Equals("Saving", StringComparison.OrdinalIgnoreCase) || normalizedMode.Equals("Saving Transfer", StringComparison.OrdinalIgnoreCase))
                    {
                        finalVoucherType = "Journal";
                        if (sourceSavingAccountId.HasValue && sourceSavingAccountId.Value > 0)
                        {
                            sourceSavingAcc = await _context.SavingAccountMasters
                                .Include(s => s.SavingScheme)
                                .Include(s => s.JointHolders)
                                .FirstOrDefaultAsync(s => s.SavingAccountID == sourceSavingAccountId.Value);
                        }
                        else
                        {
                            sourceSavingAcc = await _context.SavingAccountMasters
                                .Include(s => s.SavingScheme)
                                .Include(s => s.JointHolders)
                                .FirstOrDefaultAsync(s => (s.CustomerID == account.CustomerID || s.JointHolders.Any(jh => jh.CustomerID == account.CustomerID)) &&
                                                          s.BranchID == collectingBranchId &&
                                                          s.Status == "Active");
                        }

                        if (sourceSavingAcc == null)
                        {
                            await transaction.RollbackAsync();
                            return BadRequest("वर्ग करण्यासाठी सभासदाचे बचत खाते सापडले नाही.");
                        }
                        if (string.Equals(sourceSavingAcc.Status, "Closed", StringComparison.OrdinalIgnoreCase))
                        {
                            await transaction.RollbackAsync();
                            return BadRequest($"बचत खाते (#{sourceSavingAcc.AccountNo}) बंद झालेले आहे.");
                        }

                        bool isSameOrJointOwner = sourceSavingAcc.CustomerID == account.CustomerID ||
                                                  (sourceSavingAcc.JointHolders != null && sourceSavingAcc.JointHolders.Any(jh => jh.CustomerID == account.CustomerID));
                        if (!isSameOrJointOwner)
                        {
                            await transaction.RollbackAsync();
                            return BadRequest($"निवडलेले बचत खाते (#{sourceSavingAcc.AccountNo}) या आरडी खातेदाराशी संलग्न नाही.");
                        }

                        if (sourceSavingAcc.BranchID > 0 && sourceSavingAcc.BranchID != collectingBranchId)
                        {
                            await transaction.RollbackAsync();
                            return BadRequest($"निवडलेले बचत खाते (#{sourceSavingAcc.AccountNo}) वेगळ्या शाखेचे आहे. कृपया सध्याच्या शाखेतील बचत खाते निवडा.");
                        }

                        var (availableSavingBal, effectiveSavingMinBal) = await Helpers.SavingLedgerHelper.ResolveAvailableBalanceAsync(_context, sourceSavingAcc);
                        if (totalReceived > availableSavingBal + 0.01m)
                        {
                            await transaction.RollbackAsync();
                            return BadRequest($"बचत खात्यात अपुरी शिल्लक आहे! आवश्यक: ₹{totalReceived:N2}, किमान शिल्लक (₹{effectiveSavingMinBal:N2}) व तारण वगळता उपलब्ध: ₹{availableSavingBal:N2}");
                        }

                        int savingLedgerId = await Helpers.SavingLedgerHelper.TryResolveSavingLiabilityLedgerIdAsync(_context, sourceSavingAcc);
                        if (savingLedgerId <= 0)
                        {
                            await transaction.RollbackAsync();
                            return BadRequest(Helpers.SavingLedgerHelper.GetMissingMappingErrorMessage(sourceSavingAcc.AccountNo));
                        }

                        debitLedgerId = savingLedgerId;
                        modeNarration = $"बचत खात्यातून वर्ग ({sourceSavingAcc.AccountNo})";
                        normalizedMode = "Saving";
                    }
                    else if (normalizedMode.Equals("Pigmy", StringComparison.OrdinalIgnoreCase) || normalizedMode.Equals("Pigmy Transfer", StringComparison.OrdinalIgnoreCase))
                    {
                        finalVoucherType = "Journal";
                        if (sourcePigmyAccountId.HasValue && sourcePigmyAccountId.Value > 0)
                        {
                            sourcePigmyAcc = await _context.PigmyAccounts
                                .Include(p => p.PigmyScheme)
                                .FirstOrDefaultAsync(p => p.PigmyAccountID == sourcePigmyAccountId.Value);
                        }
                        else
                        {
                            sourcePigmyAcc = await _context.PigmyAccounts
                                .Include(p => p.PigmyScheme)
                                .FirstOrDefaultAsync(p => p.CustomerID == account.CustomerID && p.Status == "Active");
                        }

                        if (sourcePigmyAcc == null)
                        {
                            await transaction.RollbackAsync();
                            return BadRequest("वर्ग करण्यासाठी सभासदाचे पिग्मी खाते सापडले नाही.");
                        }
                        if (string.Equals(sourcePigmyAcc.Status, "Closed", StringComparison.OrdinalIgnoreCase))
                        {
                            await transaction.RollbackAsync();
                            return BadRequest($"पिग्मी खाते (#{sourcePigmyAcc.AccountNo}) बंद झालेले आहे.");
                        }

                        decimal pigmyBal = Math.Max(0, sourcePigmyAcc.TotalDepositedAmount - sourcePigmyAcc.TotalWithdrawnAmount);
                        decimal availablePigmyBal = Math.Max(0, pigmyBal - (sourcePigmyAcc.LienAmount ?? 0m));
                        if (totalReceived > availablePigmyBal + 0.01m)
                        {
                            await transaction.RollbackAsync();
                            return BadRequest($"पिग्मी खात्यात अपुरी शिल्लक आहे! आवश्यक: ₹{totalReceived:N2}, उपलब्ध: ₹{availablePigmyBal:N2}");
                        }

                        int pigmyLedgerId = sourcePigmyAcc.PigmyScheme?.PigmyLiabilityLedgerID ?? 0;
                        if (pigmyLedgerId == 0)
                        {
                            var pigmyLedger = await _context.Ledgers.FirstOrDefaultAsync(l => 
                                l.LedgerName.Contains("पिग्मी ठेवा") || 
                                l.LedgerName.Contains("पिग्मी ठेव") || 
                                l.LedgerName.Contains("दैनिक ठेव") || 
                                l.LedgerName.Contains("Pigmy Deposit") || 
                                l.LedgerName.Contains("Pigmy Account")
                            ) ?? await _context.Ledgers.FirstOrDefaultAsync(l => l.LedgerName.Contains("पिग्मी") || l.LedgerName.Contains("Pigmy"));
                            if (pigmyLedger != null) pigmyLedgerId = pigmyLedger.LedgerID;
                        }

                        if (pigmyLedgerId <= 0)
                        {
                            await transaction.RollbackAsync();
                            return BadRequest("पिग्मी ठेव योजनेसाठी Liability GL खाते मॅप केलेले नाही. कृपया पिग्मी योजना सेटिंग तपासा.");
                        }
                        debitLedgerId = pigmyLedgerId;
                        modeNarration = $"पिग्मी खात्यातून वर्ग ({sourcePigmyAcc.AccountNo})";
                        normalizedMode = "Pigmy";
                    }
                    else if (!string.Equals(normalizedMode, "Cash", StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(normalizedMode))
                    {
                        await transaction.RollbackAsync();
                        return BadRequest($"आरडी हप्ता भरण्यासाठी अवैध पेमेंट पद्धत '{payMode}'. कृपया रोख, बँक, बचत किंवा पिग्मी निवडा.");
                    }
                    else
                    {
                        finalVoucherType = "Receipt";
                        debitLedgerId = branchCashId;
                        modeNarration = "रोख";
                        normalizedMode = "Cash";
                    }

                    // Update account principal after all mode validations succeed
                    account.TotalDepositedAmount = Math.Round(account.TotalDepositedAmount + totalInstallmentPrincipal, 2, MidpointRounding.AwayFromZero);
                    await _context.SaveChangesAsync();

                    string narration = $"आरडी हप्ता भरणा ({modeNarration}) - रक्कम: ₹{totalInstallmentPrincipal:N2}, दंड: ₹{penaltyAmount}";
                    if (account.BranchID > 0 && account.BranchID != collectingBranchId)
                    {
                        narration += $" [आंतर-शाखा / Cross-Branch: खाते मूळ शाखा #{account.BranchID}]";
                    }

                    int homeBranchId = account.BranchID > 0 ? account.BranchID : 1;
                    bool isCrossBranchTxn = (collectingBranchId != homeBranchId);

                    int finalVoucherId;
                    string primaryDebitVoucherNo;

                    if (!isCrossBranchTxn)
                    {
                        primaryDebitVoucherNo = await Helpers.RdInstallmentCollectionRollbackHelper.GenerateUniqueRdCollVoucherNoAsync(
                            _context,
                            $"JV-RD-COLL-{account.AccountNo}-{currentPaid + 1}");

                        var (vStatusColl, appByColl, appOnColl) = await Helpers.ApprovalPolicyHelper.DetermineVoucherStatusAsync(_context, totalReceived, makerUserId);
                        var voucher = new Voucher
                        {
                            BranchID = collectingBranchId,
                            VoucherNo = primaryDebitVoucherNo,
                            VoucherDate = effDate,
                            VoucherType = finalVoucherType,
                            Status = vStatusColl,
                            ApprovedBy = appByColl,
                            ApprovedOn = appOnColl,
                            TotalAmount = totalReceived,
                            Narration = narration,
                            CreatedBy = makerUserId,
                            CreatedOn = DateTime.Now
                        };
                        _context.Vouchers.Add(voucher);
                        await _context.SaveChangesAsync();

                        var linkedMember = await _context.Members.FirstOrDefaultAsync(m => m.CustomerID == account.CustomerID);
                        int? linkedMemberId = linkedMember?.MemberID;

                        // Dr Cash / Bank / Saving / Pigmy
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = voucher.VoucherID, LedgerID = debitLedgerId, DrCr = "Dr", Amount = totalReceived, CustomerID = sourceSavingAcc != null ? sourceSavingAcc.CustomerID : (sourcePigmyAcc != null ? sourcePigmyAcc.CustomerID : null) });

                        // Cr RD Liability
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = voucher.VoucherID, LedgerID = rdLiabilityLedger.LedgerID, DrCr = "Cr", Amount = totalInstallmentPrincipal, CustomerID = account.CustomerID });

                        // Cr Penalty Income
                        if (penaltyAmount > 0 && penaltyLedger != null)
                        {
                            _context.VoucherDetails.Add(new VoucherDetail { VoucherID = voucher.VoucherID, LedgerID = penaltyLedger.LedgerID, DrCr = "Cr", Amount = penaltyAmount });
                        }
                        await _context.SaveChangesAsync();
                        finalVoucherId = voucher.VoucherID;
                    }
                    else
                    {
                        // CBS Dual-Voucher IBT Engine for Cross-Branch RD Collection
                        var (counterIbtLedgerId, homeIbtLedgerId) = await Helpers.IbtLedgerHelper.GetDirectionalPairIbtLedgerIdsAsync(_context, collectingBranchId, homeBranchId);
                        var (vStatusColl, appByColl, appOnColl) = await Helpers.ApprovalPolicyHelper.DetermineVoucherStatusAsync(_context, totalReceived, makerUserId);

                        var linkedMember = await _context.Members.FirstOrDefaultAsync(m => m.CustomerID == account.CustomerID);
                        int? linkedMemberId = linkedMember?.MemberID;

                        primaryDebitVoucherNo = await Helpers.RdInstallmentCollectionRollbackHelper.GenerateUniqueRdCollVoucherNoAsync(
                            _context,
                            $"RV-{collectingBranchId}-{effDate:yyMMdd}-RD-COLL-{account.AccountNo}-{currentPaid + 1}");

                        string homeVoucherNo = await Helpers.RdInstallmentCollectionRollbackHelper.GenerateUniqueRdCollVoucherNoAsync(
                            _context,
                            $"JV-RD-COLL-{account.AccountNo}-{currentPaid + 1}");

                        // 1. Counter Voucher (Branch A): Dr Cash/Bank/Saving/Pigmy, Cr IBT
                        var counterVoucher = new Voucher
                        {
                            BranchID = collectingBranchId,
                            VoucherNo = primaryDebitVoucherNo,
                            VoucherDate = effDate,
                            VoucherType = finalVoucherType,
                            Status = vStatusColl,
                            ApprovedBy = appByColl,
                            ApprovedOn = appOnColl,
                            TotalAmount = totalReceived,
                            Narration = $"[आंतर-शाखा आरडी हप्ता भरणा] खाते: {account.AccountNo} (मूळ शाखा #{homeBranchId}) - रक्कम: ₹{totalInstallmentPrincipal:N2}, दंड: ₹{penaltyAmount} ({modeNarration})",
                            CreatedBy = makerUserId,
                            CreatedOn = DateTime.Now,
                            IsIbtVoucher = true,
                            TargetBranchID = homeBranchId
                        };
                        _context.Vouchers.Add(counterVoucher);
                        await _context.SaveChangesAsync();

                        // Dr Cash/Bank/Saving/Pigmy
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = counterVoucher.VoucherID, LedgerID = debitLedgerId, DrCr = "Dr", Amount = totalReceived, CustomerID = sourceSavingAcc != null ? sourceSavingAcc.CustomerID : (sourcePigmyAcc != null ? sourcePigmyAcc.CustomerID : null) });
                        // Cr IBT
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = counterVoucher.VoucherID, LedgerID = counterIbtLedgerId, DrCr = "Cr", Amount = totalReceived });

                        // 2. Home Branch Voucher (Branch B, Journal): Dr IBT, Cr RD Liability, Cr Penalty Income
                        var homeVoucher = new Voucher
                        {
                            BranchID = homeBranchId,
                            VoucherNo = homeVoucherNo,
                            VoucherDate = effDate,
                            VoucherType = "Journal",
                            Status = vStatusColl,
                            ApprovedBy = appByColl,
                            ApprovedOn = appOnColl,
                            TotalAmount = totalReceived,
                            Narration = $"[आंतर-शाखा आरडी हप्ता जमा] काऊंटर शाखा #{collectingBranchId} वरून हप्ता भरणा प्राप्त (खाते: {account.AccountNo}, रक्कम: ₹{totalInstallmentPrincipal:N2}, दंड: ₹{penaltyAmount}, {modeNarration})",
                            CreatedBy = makerUserId,
                            CreatedOn = DateTime.Now,
                            IsIbtVoucher = true,
                            TargetBranchID = collectingBranchId,
                            RelatedVoucherID = counterVoucher.VoucherID
                        };
                        _context.Vouchers.Add(homeVoucher);
                        await _context.SaveChangesAsync();

                        counterVoucher.RelatedVoucherID = homeVoucher.VoucherID;

                        // Dr IBT
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = homeVoucher.VoucherID, LedgerID = homeIbtLedgerId, DrCr = "Dr", Amount = totalReceived });
                        // Cr RD Liability
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = homeVoucher.VoucherID, LedgerID = rdLiabilityLedger.LedgerID, DrCr = "Cr", Amount = totalInstallmentPrincipal, CustomerID = account.CustomerID });
                        // Cr Penalty Income
                        if (penaltyAmount > 0 && penaltyLedger != null)
                        {
                            _context.VoucherDetails.Add(new VoucherDetail { VoucherID = homeVoucher.VoucherID, LedgerID = penaltyLedger.LedgerID, DrCr = "Cr", Amount = penaltyAmount });
                        }
                        await _context.SaveChangesAsync();

                        finalVoucherId = counterVoucher.VoucherID;
                    }

                    // Auto-debit member's Saving Account if Saving Transfer (maintains chronological BalanceAfterTxn & exact VoucherNo link)
                    if (sourceSavingAcc != null)
                    {
                        string savingNarration = $"आरडी हप्ता भरणा वर्ग (RD A/C: {account.AccountNo}, रक्कम: ₹{totalInstallmentPrincipal:N2}{(penaltyAmount > 0 ? $", दंड: ₹{penaltyAmount:N2}" : "")})";
                        await Helpers.RdInstallmentCollectionRollbackHelper.InsertSavingTransferDebitWithPassbookSyncAsync(
                            _context,
                            sourceSavingAcc,
                            collectingBranchId,
                            effDate,
                            totalReceived,
                            primaryDebitVoucherNo,
                            savingNarration,
                            makerUserId);
                    }

                    // Auto-debit member's Pigmy Account if Pigmy Transfer
                    if (sourcePigmyAcc != null)
                    {
                        sourcePigmyAcc.TotalWithdrawnAmount += totalReceived;
                        sourcePigmyAcc.LastWithdrawalDate = effDate;
                        _context.Entry(sourcePigmyAcc).State = EntityState.Modified;

                        decimal remainingPigmyBal = Math.Max(0, sourcePigmyAcc.TotalDepositedAmount - sourcePigmyAcc.TotalWithdrawnAmount);
                        var pigmyTxn = new PigmyTransaction
                        {
                            PigmyAccountID = sourcePigmyAcc.PigmyAccountID,
                            TransactionDate = effDate,
                            ValueDate = effDate,
                            TransactionType = "RD_TRANSFER",
                            DrAmount = totalReceived,
                            CrAmount = 0,
                            BalanceAmount = remainingPigmyBal,
                            Narration = $"आरडी हप्ता भरणा वर्ग ₹{totalReceived:N2} (RD A/C: {account.AccountNo})",
                            ReferenceId = primaryDebitVoucherNo,
                            MakerId = makerUserId,
                            PostedOn = DateTime.Now
                        };
                        _context.PigmyTransactions.Add(pigmyTxn);
                    }

                    // Update RD Amortization Installment Schedules with FIFO Waterfall Allocation
                    // Priority rule: Settle previous unpaid / partial installments first, then allocate to subsequent ones (and dynamically extend beyond DurationMonths when allowPostMaturity == true)
                    var pendingSchedules = await _context.RDInstallmentSchedules
                        .Where(s => s.RdAccountID == id && s.Status != "Paid")
                        .OrderBy(s => s.InstallmentNo)
                        .ToListAsync();

                    decimal remainingToAllocate = totalInstallmentPrincipal;
                    int coveredScheduleCount = 0;
                    var impactedScheduleDetails = new List<string>();

                    for (int idx = 0; idx < pendingSchedules.Count; idx++)
                    {
                        if (remainingToAllocate <= 0.009m) break;

                        var s = pendingSchedules[idx];
                        decimal needed = Math.Round(Math.Max(0m, s.ExpectedAmount - s.PaidAmount), 2, MidpointRounding.AwayFromZero);
                        if (needed <= 0.009m) continue;

                        coveredScheduleCount++;
                        s.PaidDate = effDate;
                        s.PaymentMode = normalizedMode;
                        s.VoucherID = finalVoucherId;
                        s.OverdueDays = (effDate > s.GraceDate) 
                            ? (int)(effDate - s.DueDate).TotalDays 
                            : 0;

                        if (remainingToAllocate >= needed - 0.01m)
                        {
                            s.PaidAmount = s.ExpectedAmount;
                            s.Status = "Paid";
                            remainingToAllocate = Math.Round(Math.Max(0m, remainingToAllocate - needed), 2, MidpointRounding.AwayFromZero);
                            impactedScheduleDetails.Add($"हप्ता क्र. {s.InstallmentNo} (पूर्ण ₹{s.ExpectedAmount:N2})");
                        }
                        else
                        {
                            s.PaidAmount = Math.Round(s.PaidAmount + remainingToAllocate, 2, MidpointRounding.AwayFromZero);
                            s.Status = "Partial";
                            decimal remainingPending = Math.Round(Math.Max(0m, s.ExpectedAmount - s.PaidAmount), 2, MidpointRounding.AwayFromZero);
                            impactedScheduleDetails.Add($"हप्ता क्र. {s.InstallmentNo} (अंशतः जमा: ₹{s.PaidAmount:N2}/{s.ExpectedAmount:N2}, बाकी: ₹{remainingPending:N2})");
                            remainingToAllocate = 0m;
                        }
                    }

                    // Dynamically append post-maturity / over-duration installment rows (#25, #26...) if remainingToAllocate > 0
                    if (remainingToAllocate > 0.009m && account.InstallmentAmount > 0)
                    {
                        int maxInstNo = await _context.RDInstallmentSchedules
                            .Where(s => s.RdAccountID == id)
                            .Select(s => (int?)s.InstallmentNo)
                            .MaxAsync() ?? 0;

                        if (pendingSchedules.Any())
                        {
                            maxInstNo = Math.Max(maxInstNo, pendingSchedules.Max(s => s.InstallmentNo));
                        }

                        int graceDays = account.RdScheme?.GracePeriodDays ?? 5;

                        while (remainingToAllocate > 0.009m)
                        {
                            maxInstNo++;
                            DateTime dueDate = account.OpeningDate.AddMonths(maxInstNo - 1);
                            DateTime graceDate = dueDate.AddDays(graceDays);
                            decimal exp = account.InstallmentAmount;
                            decimal alloc = Math.Round(Math.Min(exp, remainingToAllocate), 2, MidpointRounding.AwayFromZero);
                            remainingToAllocate = Math.Round(Math.Max(0m, remainingToAllocate - alloc), 2, MidpointRounding.AwayFromZero);
                            bool isFull = alloc >= exp - 0.01m;

                            var extendedSched = new RdInstallmentSchedule
                            {
                                RdAccountID = id,
                                InstallmentNo = maxInstNo,
                                DueDate = dueDate,
                                GraceDate = graceDate,
                                ExpectedAmount = exp,
                                PaidDate = effDate,
                                PaidAmount = isFull ? exp : alloc,
                                Status = isFull ? "Paid" : "Partial",
                                PaymentMode = normalizedMode,
                                VoucherID = finalVoucherId,
                                OverdueDays = (effDate > graceDate) ? (int)(effDate - dueDate).TotalDays : 0,
                                PenaltyCharged = 0m,
                                PenaltyWaived = 0m
                            };

                            _context.RDInstallmentSchedules.Add(extendedSched);
                            pendingSchedules.Add(extendedSched);
                            coveredScheduleCount++;

                            if (isFull)
                            {
                                impactedScheduleDetails.Add($"हप्ता क्र. {maxInstNo} (वाढीव हप्ता पूर्ण ₹{exp:N2})");
                            }
                            else
                            {
                                decimal remPending = Math.Round(Math.Max(0m, exp - alloc), 2, MidpointRounding.AwayFromZero);
                                impactedScheduleDetails.Add($"हप्ता क्र. {maxInstNo} (वाढीव हप्ता अंशतः: ₹{alloc:N2}/₹{exp:N2}, बाकी: ₹{remPending:N2})");
                            }
                        }
                    }

                    // Attach penalty to the last touched schedule or first unpaid
                    if (penaltyAmount > 0 && pendingSchedules.Any())
                    {
                        var targetPenaltySchedule = pendingSchedules.Take(coveredScheduleCount).LastOrDefault() ?? pendingSchedules.First();
                        targetPenaltySchedule.PenaltyCharged += penaltyAmount;
                    }

                    await _context.SaveChangesAsync();

                    // Update fully paid installment count and account maturity
                    int fullyPaidCount = await _context.RDInstallmentSchedules
                        .CountAsync(s => s.RdAccountID == id && s.Status == "Paid");

                    account.TotalPaidInstallments = fullyPaidCount;
                    if (account.TotalPaidInstallments >= totalDuration && !account.IsLegacyAccount)
                    {
                        account.Status = "Matured";
                    }

                    // Log transactions
                    decimal runningBal = account.TotalDepositedAmount;
                    var tx = new RdTransaction
                    {
                        BranchID = collectingBranchId,
                        RdAccountID = account.RdAccountID,
                        VoucherID = finalVoucherId,
                        TransactionDate = effDate,
                        TransactionType = "Installment",
                        InstallmentNo = account.TotalPaidInstallments,
                        DebitCredit = "Cr",
                        PrincipalAmount = totalInstallmentPrincipal,
                        PenaltyAmount = penaltyAmount,
                        InterestAmount = 0,
                        BalanceAfterTxn = runningBal,
                        Narration = $"आरडी हप्ता भरणा ({modeNarration}) - जमा ₹{totalInstallmentPrincipal:N2} [{string.Join(", ", impactedScheduleDetails)}]: {account.AccountNo}",
                        CreatedBy = makerUserId
                    };
                    _context.RdTransactions.Add(tx);

                    await _context.SaveChangesAsync();
                    await transaction.CommitAsync();

                    return Ok(new { 
                        Message = "हप्ते यशस्वीरित्या जमा झाले!", 
                        NewTotalPaid = account.TotalPaidInstallments, 
                        TotalDeposited = account.TotalDepositedAmount,
                        Status = account.Status,
                        VoucherNo = primaryDebitVoucherNo,
                        Allocation = impactedScheduleDetails
                    });
                }
                catch (Exception ex)
                {
                    await transaction.RollbackAsync();
                    return BadRequest("हप्ते भरताना त्रुटी आली: " + ex.Message);
                }
            }
        }

        // GET: api/RdAccounts/5/schedule
        [HttpGet("{id}/schedule")]
        public async Task<ActionResult<IEnumerable<object>>> GetRdSchedule(int id)
        {
            var account = await _context.RdAccounts
                .Include(r => r.RdScheme)
                .FirstOrDefaultAsync(r => r.RdAccountID == id);

            List<RdInstallmentSchedule> schedules;
            if (account != null)
            {
                schedules = await Helpers.RdInstallmentCollectionRollbackHelper.ReconcileRdSchedulesWithDepositedAmountAsync(
                    _context,
                    account);
            }
            else
            {
                schedules = await _context.RDInstallmentSchedules
                    .Include(s => s.Voucher)
                    .Where(s => s.RdAccountID == id)
                    .OrderBy(s => s.InstallmentNo)
                    .ToListAsync();
            }

            int baseDuration = account?.DurationMonths ?? 0;
            var result = (schedules ?? new List<RdInstallmentSchedule>()).Select(s => new
            {
                s.ScheduleID,
                s.RdAccountID,
                s.InstallmentNo,
                s.DueDate,
                s.GraceDate,
                s.ExpectedAmount,
                PendingAmount = Math.Max(0, s.ExpectedAmount - s.PaidAmount),
                IsExtended = baseDuration > 0 && s.InstallmentNo > baseDuration,
                s.Status,
                s.PaidDate,
                s.PaidAmount,
                s.OverdueDays,
                s.PenaltyCharged,
                s.PenaltyWaived,
                s.PaymentMode,
                s.VoucherID,
                VoucherNo = s.Voucher != null ? s.Voucher.VoucherNo : ""
            });

            return Ok(result);
        }

        public class RdInterestPreviewResult
        {
            public int RdAccountId { get; set; }
            public int RdSchemeId { get; set; }
            public string AccountNo { get; set; } = string.Empty;
            public string CustomerName { get; set; } = string.Empty;
            public string SchemeName { get; set; } = string.Empty;
            public string PostingMethod { get; set; } = "ProvisionToPayable";
            public decimal InterestRate { get; set; }
            public decimal PrincipalBase { get; set; }
            public DateTime FromDate { get; set; }
            public int Days { get; set; }
            public decimal CalculatedInterest { get; set; }
        }

        private async Task<List<RdInterestPreviewResult>> ComputeRdAccrualPreviewRowsAsync(
            int branchId,
            DateTime accrualDate,
            int? rdSchemeId = null)
        {
            var q = _context.RdAccounts
                .AsNoTracking()
                .Include(r => r.RdScheme)
                .Include(r => r.Customer)
                .Where(r => r.BranchID == branchId && (r.Status == "Active" || r.Status == "Matured"));

            if (rdSchemeId.HasValue && rdSchemeId.Value > 0)
            {
                q = q.Where(r => r.RdSchemeID == rdSchemeId.Value);
            }

            var activeAccounts = await q.ToListAsync();
            if (!activeAccounts.Any()) return new List<RdInterestPreviewResult>();

            var accIds = activeAccounts.Select(a => a.RdAccountID).ToList();
            var allAccruals = await _context.RdInterestAccruals
                .AsNoTracking()
                .Where(a => accIds.Contains(a.RdAccountID))
                .ToListAsync();
            var accrualMap = allAccruals.GroupBy(a => a.RdAccountID).ToDictionary(g => g.Key, g => g.ToList());

            var results = new List<RdInterestPreviewResult>();
            foreach (var acc in activeAccounts)
            {
                accrualMap.TryGetValue(acc.RdAccountID, out var accLogs);
                var lastAccrual = accLogs?.OrderByDescending(a => a.AccrualDate).FirstOrDefault();
                if (lastAccrual != null && lastAccrual.AccrualDate.Date >= accrualDate.Date)
                {
                    continue;
                }

                DateTime fromDate = lastAccrual?.AccrualDate.Date ?? acc.OpeningDate.Date;
                int days = (accrualDate.Date - fromDate.Date).Days;
                if (days <= 0) continue;

                decimal alreadyCapitalized = accLogs?
                    .Where(a => string.Equals(a.PostingTarget?.Trim(), "Principal", StringComparison.OrdinalIgnoreCase))
                    .Sum(a => a.InterestAmount) ?? 0m;

                bool isSimpleOrFlat =
                    acc.RdScheme?.InterestMethod?.Contains("Simple", StringComparison.OrdinalIgnoreCase) == true ||
                    acc.RdScheme?.InterestMethod?.Contains("Flat", StringComparison.OrdinalIgnoreCase) == true;

                decimal principalBase = isSimpleOrFlat
                    ? Math.Max(0m, acc.TotalDepositedAmount - alreadyCapitalized)
                    : acc.TotalDepositedAmount;

                decimal calculatedInt = Math.Round((principalBase * acc.InterestRate * days) / 36500.0m, 0, MidpointRounding.AwayFromZero);
                if (calculatedInt <= 0m) continue;

                string postingMethod = string.Equals(acc.RdScheme?.InterestPostingMethod?.Trim(), "CapitalizeToPrincipal", StringComparison.OrdinalIgnoreCase)
                    ? "CapitalizeToPrincipal"
                    : "ProvisionToPayable";

                string custName = acc.Customer != null
                    ? string.Join(" ", new[] { acc.Customer.FirstName, acc.Customer.MiddleName, acc.Customer.LastName }
                        .Where(s => !string.IsNullOrWhiteSpace(s))).Trim()
                    : string.Empty;

                results.Add(new RdInterestPreviewResult
                {
                    RdAccountId = acc.RdAccountID,
                    RdSchemeId = acc.RdSchemeID,
                    AccountNo = acc.AccountNo,
                    CustomerName = custName,
                    SchemeName = acc.RdScheme?.SchemeName ?? "आवर्ती ठेव (RD)",
                    PostingMethod = postingMethod,
                    InterestRate = acc.InterestRate,
                    PrincipalBase = principalBase,
                    FromDate = fromDate,
                    Days = days,
                    CalculatedInterest = calculatedInt
                });
            }

            return results;
        }

        // GET: api/RdAccounts/PreviewInterestAccrual
        [HttpGet("PreviewInterestAccrual")]
        public async Task<ActionResult<IEnumerable<RdInterestPreviewResult>>> PreviewInterestAccrual(
            [FromQuery] int branchId,
            [FromQuery] DateTime accrualDate,
            [FromQuery] int? rdSchemeId = null)
        {
            var rows = await ComputeRdAccrualPreviewRowsAsync(branchId, accrualDate, rdSchemeId);
            return Ok(rows);
        }

        // POST: api/RdAccounts/AccrueInterest
        [HttpPost("AccrueInterest")]
        public async Task<IActionResult> AccrueInterest(
            [FromQuery] int branchId,
            [FromQuery] DateTime accrualDate,
            [FromQuery] int? rdSchemeId = null)
        {
            string? accrualGuardErr = await Helpers.TransactionDateGuardHelper.ValidateOpenBranchDateAsync(
                _context,
                branchId > 0 ? branchId : 1,
                accrualDate,
                "आरडी व्याज तरतूद");
            if (accrualGuardErr != null)
            {
                return BadRequest(new { message = accrualGuardErr });
            }

            var previewRows = await ComputeRdAccrualPreviewRowsAsync(branchId, accrualDate, rdSchemeId);
            if (!previewRows.Any())
            {
                return Ok(new
                {
                    message = "या तारखेसाठी पोस्ट करण्यासाठी कोणतेही RD व्याज शिल्लक नाही.",
                    count = 0,
                    totalAmount = 0m
                });
            }

            var previewIds = previewRows.Select(p => p.RdAccountId).ToList();
            var trackedAccounts = await _context.RdAccounts
                .Include(r => r.RdScheme)
                .Where(r => previewIds.Contains(r.RdAccountID))
                .ToListAsync();
            var accountById = trackedAccounts.ToDictionary(a => a.RdAccountID);

            var schemeGroups = previewRows
                .GroupBy(p => p.RdSchemeId)
                .ToList();

            var schemeLedgers = new Dictionary<int, (Ledger Expense, Ledger? Payable, Ledger? Liability, bool IsCapitalize)>();
            foreach (var grp in schemeGroups)
            {
                var sampleAcc = accountById[grp.First().RdAccountId];
                var scheme = sampleAcc.RdScheme;
                bool isCapitalize = string.Equals(scheme?.InterestPostingMethod?.Trim(), "CapitalizeToPrincipal", StringComparison.OrdinalIgnoreCase);

                var expenseLedger = await GetExpenseLedgerAsync(scheme);
                if (expenseLedger == null)
                {
                    return BadRequest(new { message = $"RD योजना '{scheme?.SchemeName ?? grp.Key.ToString()}' साठी 'व्याज खर्च खाते' मॅप केलेले नाही." });
                }

                Ledger? payableLedger = null;
                Ledger? liabilityLedger = null;
                if (isCapitalize)
                {
                    liabilityLedger = await GetLiabilityLedgerAsync(scheme);
                    if (liabilityLedger == null)
                    {
                        return BadRequest(new { message = $"RD योजना '{scheme?.SchemeName ?? grp.Key.ToString()}' साठी 'आरडी ठेव देयता खाते' मॅप केलेले नाही." });
                    }
                }
                else
                {
                    payableLedger = await GetPayableLedgerAsync(scheme);
                    if (payableLedger == null)
                    {
                        return BadRequest(new { message = $"RD योजना '{scheme?.SchemeName ?? grp.Key.ToString()}' साठी 'आरडी देणे व्याज तरतूद खाते' मॅप केलेले नाही." });
                    }
                }

                schemeLedgers[grp.Key] = (expenseLedger, payableLedger, liabilityLedger, isCapitalize);
            }

            int userId = User?.Identity?.IsAuthenticated == true && User.GetUserId() > 0 ? User.GetUserId() : 1;
            int activeFyId = (await Helpers.FinancialYearResolverHelper.ResolveActiveFinancialYearAsync(_context, accrualDate, null, User))?.FinancialYearID ?? 1;

            IDbContextTransaction? transaction = _context.Database.IsRelational()
                ? await _context.Database.BeginTransactionAsync()
                : null;
            try
            {
                var lastVoucher = await _context.Vouchers.OrderByDescending(v => v.VoucherID).FirstOrDefaultAsync();
                int nextSeq = (lastVoucher?.VoucherID ?? 0) + 1;
                decimal totalAmount = previewRows.Sum(r => r.CalculatedInterest);

                bool hasCap = schemeLedgers.Values.Any(v => v.IsCapitalize);
                bool hasProv = schemeLedgers.Values.Any(v => !v.IsCapitalize);
                string narrationPrefix = hasCap && !hasProv
                    ? "आरडी मुद्दलात व्याज जमा (RD Interest Capitalization)"
                    : (hasCap && hasProv ? "आरडी व्याज पोस्टिंग व तरतूद" : "आरडी देणे व्याज तरतूद (RD Interest Provision)");

                var voucher = new Voucher
                {
                    BranchID = branchId,
                    VoucherNo = $"JV-RD-INT-{accrualDate:yyyyMMdd}-{nextSeq:D4}",
                    VoucherDate = accrualDate,
                    VoucherType = "Journal",
                    Status = "Pending",
                    TotalAmount = totalAmount,
                    Narration = $"{narrationPrefix}: {accrualDate:dd/MM/yyyy}",
                    CreatedBy = userId,
                    CreatedOn = DateTime.Now
                };
                _context.Vouchers.Add(voucher);
                await _context.SaveChangesAsync();

                foreach (var grp in schemeGroups)
                {
                    var (expenseLedger, payableLedger, liabilityLedger, isCapitalize) = schemeLedgers[grp.Key];
                    decimal schemeTotal = grp.Sum(x => x.CalculatedInterest);
                    if (schemeTotal <= 0m) continue;

                    _context.VoucherDetails.Add(new VoucherDetail
                    {
                        VoucherID = voucher.VoucherID,
                        LedgerID = expenseLedger.LedgerID,
                        DrCr = "Dr",
                        Amount = schemeTotal
                    });

                    if (isCapitalize)
                    {
                        _context.VoucherDetails.Add(new VoucherDetail
                        {
                            VoucherID = voucher.VoucherID,
                            LedgerID = liabilityLedger!.LedgerID,
                            DrCr = "Cr",
                            Amount = schemeTotal
                        });
                    }
                    else
                    {
                        foreach (var item in grp)
                        {
                            var acc = accountById[item.RdAccountId];
                            _context.VoucherDetails.Add(new VoucherDetail
                            {
                                VoucherID = voucher.VoucherID,
                                LedgerID = payableLedger!.LedgerID,
                                CustomerID = acc.CustomerID > 0 ? acc.CustomerID : null,
                                DrCr = "Cr",
                                Amount = item.CalculatedInterest
                            });
                        }
                    }
                }

                await _context.SaveChangesAsync();
                await VoucherBalanceHelper.EnsureBalancedInContextAsync(_context, voucher.VoucherID, voucher.VoucherNo);

                foreach (var item in previewRows)
                {
                    var acc = accountById[item.RdAccountId];
                    bool isCapitalize = schemeLedgers[item.RdSchemeId].IsCapitalize;

                    acc.CumulativeInterestAccrued = Math.Round(acc.CumulativeInterestAccrued + item.CalculatedInterest, 2, MidpointRounding.AwayFromZero);

                    if (isCapitalize)
                    {
                        acc.TotalDepositedAmount = Math.Round(acc.TotalDepositedAmount + item.CalculatedInterest, 2, MidpointRounding.AwayFromZero);

                        _context.RdInterestAccruals.Add(new RdInterestAccrual
                        {
                            BranchID = branchId,
                            FinancialYearID = activeFyId,
                            RdAccountID = acc.RdAccountID,
                            VoucherID = voucher.VoucherID,
                            AccrualDate = accrualDate,
                            InterestAmount = item.CalculatedInterest,
                            IsPosted = true,
                            PostingTarget = "Principal",
                            CreatedBy = userId
                        });

                        _context.RdTransactions.Add(new RdTransaction
                        {
                            BranchID = branchId,
                            RdAccountID = acc.RdAccountID,
                            VoucherID = voucher.VoucherID,
                            TransactionDate = accrualDate,
                            TransactionType = "InterestCapitalized",
                            DebitCredit = "Cr",
                            PrincipalAmount = item.CalculatedInterest,
                            PenaltyAmount = 0,
                            InterestAmount = item.CalculatedInterest,
                            BalanceAfterTxn = acc.TotalDepositedAmount,
                            Narration = $"आरडी मुद्दलात व्याज जमा ({item.FromDate:dd/MM/yyyy} ते {accrualDate:dd/MM/yyyy}) - {voucher.VoucherNo}",
                            CreatedBy = userId
                        });
                    }
                    else
                    {
                        _context.RdInterestAccruals.Add(new RdInterestAccrual
                        {
                            BranchID = branchId,
                            FinancialYearID = activeFyId,
                            RdAccountID = acc.RdAccountID,
                            VoucherID = voucher.VoucherID,
                            AccrualDate = accrualDate,
                            InterestAmount = item.CalculatedInterest,
                            IsPosted = true,
                            PostingTarget = "Payable",
                            CreatedBy = userId
                        });

                        _context.RdTransactions.Add(new RdTransaction
                        {
                            BranchID = branchId,
                            RdAccountID = acc.RdAccountID,
                            VoucherID = voucher.VoucherID,
                            TransactionDate = accrualDate,
                            TransactionType = "Accrual",
                            DebitCredit = "Cr",
                            PrincipalAmount = 0,
                            PenaltyAmount = 0,
                            InterestAmount = item.CalculatedInterest,
                            BalanceAfterTxn = acc.TotalDepositedAmount,
                            Narration = $"आरडी देणे व्याज तरतूद ({item.FromDate:dd/MM/yyyy} ते {accrualDate:dd/MM/yyyy}) - {voucher.VoucherNo}",
                            CreatedBy = userId
                        });
                    }
                }

                await _context.SaveChangesAsync();
                if (transaction != null) await transaction.CommitAsync();

                return Ok(new
                {
                    message = $"एकूण {previewRows.Count} RD खात्यांवर ₹{totalAmount:N2} व्याज पोस्ट करून व्हाउचर क्र. {voucher.VoucherNo} तयार केले.",
                    voucherId = voucher.VoucherID,
                    voucherNo = voucher.VoucherNo,
                    count = previewRows.Count,
                    totalAmount = totalAmount
                });
            }
            catch (Exception ex)
            {
                if (transaction != null) await transaction.RollbackAsync();
                return BadRequest(new { message = "व्याज तरतूद / पोस्टिंग करताना त्रुटी आली: " + ex.Message });
            }
            finally
            {
                if (transaction != null) await transaction.DisposeAsync();
            }
        }

        private async Task<(bool IsValid, string? ErrorMessage, Ledger? PayoutLedger, string VoucherType, string ModeLabel, SavingAccountMaster? TargetSavingAccount)> ResolveRdClosurePayoutAsync(
            RdAccount account,
            int operatingBranchId,
            string? paymentMode,
            int? bankLedgerId,
            int? savingAccountId)
        {
            string mode = (paymentMode ?? "Cash").Trim();
            if (BankLedgerHelper.IsBankPaymentMode(mode))
            {
                var bankCheck = await BankLedgerHelper.ValidateBankLedgerAsync(_context, bankLedgerId);
                if (!bankCheck.IsValid)
                {
                    return (false, bankCheck.ErrorMessage, null, "Payment", "बँक", null);
                }
                var bLedger = await _context.Ledgers.FindAsync(bankCheck.LedgerId);
                if (bLedger == null)
                {
                    return (false, "निवडलेले बँक जी.एल. खाते प्रणालीत आढळले नाही.", null, "Payment", "बँक", null);
                }
                return (true, null, bLedger, "Payment", $"बँक ({bLedger.LedgerName})", null);
            }

            if (mode.Equals("Transfer", StringComparison.OrdinalIgnoreCase) ||
                mode.Equals("Saving", StringComparison.OrdinalIgnoreCase) ||
                mode.Equals("SavingTransfer", StringComparison.OrdinalIgnoreCase))
            {
                if (!savingAccountId.HasValue || savingAccountId.Value <= 0)
                {
                    return (false, "बचत खात्यात वर्ग करण्यासाठी कृपया खातेदाराचे सक्रिय बचत खाते निवडा.", null, "Journal", "बचत वर्ग", null);
                }
                var sbAcc = await _context.SavingAccountMasters
                    .Include(s => s.SavingScheme)
                    .FirstOrDefaultAsync(s => s.SavingAccountID == savingAccountId.Value);
                if (sbAcc == null || sbAcc.Status == "Closed" || sbAcc.Status == "Frozen")
                {
                    return (false, "निवडलेले बचत खाते सापडले नाही किंवा सक्रिय (Active) नाही.", null, "Journal", "बचत वर्ग", null);
                }
                int sbLedgerId = await Helpers.SavingLedgerHelper.TryResolveSavingLiabilityLedgerIdAsync(_context, sbAcc);
                if (sbLedgerId <= 0)
                {
                    return (false, Helpers.SavingLedgerHelper.GetMissingMappingErrorMessage(sbAcc.AccountNo), null, "Journal", "बचत वर्ग", null);
                }
                var sbLedger = await _context.Ledgers.FindAsync(sbLedgerId);
                if (sbLedger == null)
                {
                    return (false, Helpers.SavingLedgerHelper.GetMissingMappingErrorMessage(sbAcc.AccountNo), null, "Journal", "बचत वर्ग", null);
                }
                return (true, null, sbLedger, "Journal", $"बचत खात्यात वर्ग ({sbAcc.AccountNo})", sbAcc);
            }

            int branchCashId = await Helpers.CashLedgerHelper.GetCashLedgerIdAsync(_context, operatingBranchId, "RD");
            var cLedger = await _context.Ledgers.FindAsync(branchCashId);
            if (cLedger == null)
            {
                return (false, "शाखेचे रोख जी.एल. खाते (Cash Ledger) सापडले नाही.", null, "Payment", "रोख", null);
            }
            return (true, null, cLedger, "Payment", "रोख", null);
        }

        private void ApplyRdClosureSavingCredit(
            SavingAccountMaster? targetSavingAcc,
            decimal payoutAmount,
            DateTime txnDate,
            int fallbackBranchId,
            string voucherNo,
            string narration)
        {
            if (targetSavingAcc == null || payoutAmount <= 0) return;
            targetSavingAcc.CurrentBalance += payoutAmount;
            _context.Entry(targetSavingAcc).State = EntityState.Modified;
            _context.SavingTransactions.Add(new SavingTransaction
            {
                SavingAccountID = targetSavingAcc.SavingAccountID,
                CustomerID = targetSavingAcc.CustomerID,
                BranchID = targetSavingAcc.BranchID > 0 ? targetSavingAcc.BranchID : fallbackBranchId,
                TransactionDate = txnDate,
                TransactionType = "Deposit",
                PaymentMode = "Transfer",
                Amount = payoutAmount,
                BalanceAfterTxn = targetSavingAcc.CurrentBalance,
                VoucherNo = voucherNo,
                Narration = narration,
                CreatedBy = 1
            });
        }

        // POST: api/RdAccounts/5/MaturedClose
        [HttpPost("{id}/MaturedClose")]
        public Task<IActionResult> MaturedClose(
            int id,
            [FromQuery] DateTime? closureDate = null,
            [FromQuery] string paymentMode = "Cash",
            [FromQuery] int? bankLedgerId = null,
            [FromQuery] int? savingAccountId = null,
            [FromQuery] decimal? customPayoutAmount = null,
            [FromQuery] string? remarks = null)
            => Helpers.RdClosureSettlementHelper.ExecuteMaturedCloseAsync(_context, HttpContext.User, id, closureDate, paymentMode, bankLedgerId, savingAccountId, customPayoutAmount, remarks);

        private async Task<IActionResult> MaturedCloseLegacyUnused(
            int id,
            [FromQuery] DateTime? closureDate = null,
            [FromQuery] string paymentMode = "Cash",
            [FromQuery] int? bankLedgerId = null,
            [FromQuery] int? savingAccountId = null)
        {
            var account = await _context.RdAccounts
                .Include(a => a.RdScheme)
                .FirstOrDefaultAsync(a => a.RdAccountID == id);

            if (account == null || account.Status == "Closed")
            {
                return BadRequest("Account is closed or invalid.");
            }

            DateTime effClosureDate = closureDate?.Date ?? DateTime.Today;

            // Sum accrued interest
            var accruedInt = await _context.RdTransactions
                .Where(t => t.RdAccountID == id && t.TransactionType == "Accrual")
                .SumAsync(t => t.InterestAmount) + account.LegacyAccruedInt;

            decimal totalPayout = account.TotalDepositedAmount + accruedInt;

            int preCheckUserBranchId = HttpContext.User.GetOperatingBranchId();
            int preCheckOperatingBranchId = preCheckUserBranchId > 0 ? preCheckUserBranchId : (account.BranchID > 0 ? account.BranchID : 1);
            var payoutCheck = await ResolveRdClosurePayoutAsync(account, preCheckOperatingBranchId, paymentMode, bankLedgerId, savingAccountId);
            if (!payoutCheck.IsValid || payoutCheck.PayoutLedger == null)
            {
                return BadRequest(payoutCheck.ErrorMessage ?? "पेमेंट लेजर सापडले नाही.");
            }

            using (var transaction = await _context.Database.BeginTransactionAsync())
            {
                try
                {
                    account.Status = "Closed";
                    await _context.SaveChangesAsync();

                    var currentUser = HttpContext.User;
                    int userBranchId = currentUser.GetOperatingBranchId();
                    int operatingBranchId = userBranchId > 0 ? userBranchId : (account.BranchID > 0 ? account.BranchID : 1);
                    int homeBranchId = account.BranchID > 0 ? account.BranchID : 1;
                    bool isCrossBranchTxn = (operatingBranchId != homeBranchId);

                    var rdLiabilityLedger = await GetLiabilityLedgerAsync(account.RdScheme);
                    var payableLedger = await GetPayableLedgerAsync(account.RdScheme);
                    int branchCashId = await Helpers.CashLedgerHelper.GetCashLedgerIdAsync(_context, operatingBranchId, "RD");
                    var cashLedger = await _context.Ledgers.FindAsync(branchCashId);

                    if (rdLiabilityLedger == null || payoutCheck.PayoutLedger == null)
                    {
                        return BadRequest("Required ledgers not found.");
                    }

                    var linkedMember = await _context.Members.FirstOrDefaultAsync(m => m.CustomerID == account.CustomerID);
                    int? linkedMemberId = linkedMember?.MemberID;
                    int finalVoucherId;

                    if (!isCrossBranchTxn)
                    {
                        // Standard Single-Branch Voucher
                        var voucher = new Voucher
                        {
                            BranchID = homeBranchId,
                            VoucherNo = $"JV-RD-CLOSE-{account.AccountNo}",
                            VoucherDate = effClosureDate,
                            VoucherType = "Payment",
                            TotalAmount = totalPayout,
                            Narration = $"आरडी मुदतपूर्ती पेआउट ({payoutCheck.ModeLabel}): {account.AccountNo}",
                            CreatedBy = 1,
                            CreatedOn = DateTime.Now
                        };
                        _context.Vouchers.Add(voucher);
                        await _context.SaveChangesAsync();

                        // Dr RD Liability
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = voucher.VoucherID, LedgerID = rdLiabilityLedger.LedgerID, DrCr = "Dr", Amount = account.TotalDepositedAmount, CustomerID = account.CustomerID, MemberID = linkedMemberId });
                        
                        // Dr Interest Payable
                        if (payableLedger != null && accruedInt > 0)
                        {
                            _context.VoucherDetails.Add(new VoucherDetail { VoucherID = voucher.VoucherID, LedgerID = payableLedger.LedgerID, DrCr = "Dr", Amount = accruedInt, CustomerID = account.CustomerID, MemberID = linkedMemberId });
                        }

                        // Cr Cash
                        voucher.VoucherType = payoutCheck.VoucherType;
                        ApplyRdClosureSavingCredit(payoutCheck.TargetSavingAccount, totalPayout, effClosureDate, homeBranchId, $"JV-RD-CLOSE-{account.AccountNo}", $"आरडी मुदतपूर्ती परतावा जमा (RD A/C: {account.AccountNo})");
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = voucher.VoucherID, LedgerID = payoutCheck.PayoutLedger.LedgerID, DrCr = "Cr", Amount = totalPayout, CustomerID = account.CustomerID, MemberID = linkedMemberId });
                        await _context.SaveChangesAsync();
                        finalVoucherId = voucher.VoucherID;
                    }
                    else
                    {
                        // CBS Dual-Voucher IBT Engine for Cross-Branch RD Maturity Payout
                        var (counterIbtLedgerId, homeIbtLedgerId) = await Helpers.IbtLedgerHelper.GetDirectionalPairIbtLedgerIdsAsync(_context, operatingBranchId, homeBranchId);

                        // 1. Counter Voucher (Branch A, Payment): Dr IBT, Cr Cash
                        var counterVoucher = new Voucher
                        {
                            BranchID = operatingBranchId,
                            VoucherNo = $"PV-{operatingBranchId}-{effClosureDate:yyyyMMdd}-RD-CLOSE-{account.AccountNo}",
                            VoucherDate = effClosureDate,
                            VoucherType = "Payment",
                            TotalAmount = totalPayout,
                            Narration = $"[आंतर-शाखा आरडी मुदतपूर्ती परतावा] खाते: {account.AccountNo} (मूळ शाखा #{homeBranchId}) साठी परतावा अदा ({payoutCheck.ModeLabel})",
                            CreatedBy = 1,
                            CreatedOn = DateTime.Now,
                            IsIbtVoucher = true,
                            TargetBranchID = homeBranchId
                        };
                        _context.Vouchers.Add(counterVoucher);
                        await _context.SaveChangesAsync();

                        // Dr IBT
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = counterVoucher.VoucherID, LedgerID = counterIbtLedgerId, DrCr = "Dr", Amount = totalPayout, CustomerID = account.CustomerID, MemberID = linkedMemberId });
                        // Cr Cash
                        counterVoucher.VoucherType = payoutCheck.VoucherType;
                        ApplyRdClosureSavingCredit(payoutCheck.TargetSavingAccount, totalPayout, effClosureDate, operatingBranchId, $"JV-RD-CLOSE-{account.AccountNo}", $"आरडी मुदतपूर्ती परतावा जमा (RD A/C: {account.AccountNo})");
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = counterVoucher.VoucherID, LedgerID = payoutCheck.PayoutLedger.LedgerID, DrCr = "Cr", Amount = totalPayout, CustomerID = account.CustomerID, MemberID = linkedMemberId });

                        // 2. Home Branch Voucher (Branch B, Journal): Dr RD Liability, Dr Interest Payable, Cr IBT
                        var homeVoucher = new Voucher
                        {
                            BranchID = homeBranchId,
                            VoucherNo = $"JV-RD-CLOSE-{account.AccountNo}",
                            VoucherDate = effClosureDate,
                            VoucherType = "Journal",
                            TotalAmount = totalPayout,
                            Narration = $"[आंतर-शाखा आरडी मुदतपूर्ती क्लोजर] काऊंटर शाखा #{operatingBranchId} वरून परतावा अदा (खाते: {account.AccountNo})",
                            CreatedBy = 1,
                            CreatedOn = DateTime.Now,
                            IsIbtVoucher = true,
                            TargetBranchID = operatingBranchId,
                            RelatedVoucherID = counterVoucher.VoucherID
                        };
                        _context.Vouchers.Add(homeVoucher);
                        await _context.SaveChangesAsync();

                        counterVoucher.RelatedVoucherID = homeVoucher.VoucherID;

                        // Dr RD Liability
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = homeVoucher.VoucherID, LedgerID = rdLiabilityLedger.LedgerID, DrCr = "Dr", Amount = account.TotalDepositedAmount, CustomerID = account.CustomerID, MemberID = linkedMemberId });

                        // Dr Interest Payable
                        if (payableLedger != null && accruedInt > 0)
                        {
                            _context.VoucherDetails.Add(new VoucherDetail { VoucherID = homeVoucher.VoucherID, LedgerID = payableLedger.LedgerID, DrCr = "Dr", Amount = accruedInt, CustomerID = account.CustomerID, MemberID = linkedMemberId });
                        }

                        // Cr IBT
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = homeVoucher.VoucherID, LedgerID = homeIbtLedgerId, DrCr = "Cr", Amount = totalPayout, CustomerID = account.CustomerID, MemberID = linkedMemberId });

                        await _context.SaveChangesAsync();
                        finalVoucherId = counterVoucher.VoucherID;
                    }

                    // Log closed transaction details
                    _context.RdTransactions.Add(new RdTransaction
                    {
                        BranchID = isCrossBranchTxn ? operatingBranchId : account.BranchID,
                        RdAccountID = account.RdAccountID,
                        VoucherID = finalVoucherId,
                        TransactionDate = effClosureDate,
                        TransactionType = "Payout",
                        DebitCredit = "Dr",
                        PrincipalAmount = account.TotalDepositedAmount,
                        PenaltyAmount = 0,
                        InterestAmount = accruedInt
                    });

                    await _context.SaveChangesAsync();
                    await transaction.CommitAsync();

                    return Ok($"Maturity process completed. Total payout: ₹{totalPayout:F2}");
                }
                catch (Exception ex)
                {
                    await transaction.RollbackAsync();
                    return BadRequest("Failed to mature close: " + ex.Message);
                }
            }
        }

        // POST: api/RdAccounts/5/PrematureClose
        [HttpPost("{id}/PrematureClose")]
        public Task<IActionResult> PrematureClose(
            int id,
            [FromQuery] DateTime closureDate,
            [FromQuery] decimal? customPrematureRate = null,
            [FromQuery] string paymentMode = "Cash",
            [FromQuery] int? bankLedgerId = null,
            [FromQuery] int? savingAccountId = null,
            [FromQuery] decimal? customPayoutAmount = null,
            [FromQuery] string? remarks = null)
            => Helpers.RdClosureSettlementHelper.ExecutePrematureCloseAsync(_context, HttpContext.User, id, closureDate, customPrematureRate, paymentMode, bankLedgerId, savingAccountId, customPayoutAmount, remarks);

        private async Task<IActionResult> PrematureCloseLegacyUnused(
            int id,
            [FromQuery] DateTime closureDate,
            [FromQuery] decimal? customPrematureRate = null,
            [FromQuery] string paymentMode = "Cash",
            [FromQuery] int? bankLedgerId = null,
            [FromQuery] int? savingAccountId = null)
        {
            var account = await _context.RdAccounts
                .Include(a => a.RdScheme)
                .FirstOrDefaultAsync(a => a.RdAccountID == id);

            if (account == null || account.Status == "Closed")
            {
                return BadRequest("Account is closed or invalid.");
            }

            using (var transaction = await _context.Database.BeginTransactionAsync())
            {
                try
                {
                    // 1. Calculate actual months held
                    int actualMonths = ((closureDate.Year - account.OpeningDate.Year) * 12) + closureDate.Month - account.OpeningDate.Month;
                    if (actualMonths <= 0) actualMonths = 1;

                    // 2. Revised Interest Rate (Scheme Premature Penalty Rate or Custom Rate override)
                    decimal penaltyRate = account.RdScheme?.PrematurePenaltyRate ?? 1.00m;
                    decimal prematureRate = customPrematureRate ?? (account.InterestRate - penaltyRate);
                    if (prematureRate < 0) prematureRate = 0;

                    // 3. Recalculate interest
                    double r = (double)prematureRate;
                    double p = (double)account.InstallmentAmount;
                    int n = actualMonths;
                    double totalPrematureMat = 0;
                    for (int k = 1; k <= n; k++)
                    {
                        int monthsInBank = n - k + 1;
                        double factor = Math.Pow(1.0 + (r / 400.0), monthsInBank / 3.0);
                        totalPrematureMat += p * factor;
                    }
                    decimal totalDepositSoFar = account.InstallmentAmount * actualMonths;
                    decimal recalculatedInterest = Math.Max(0, Math.Round((decimal)totalPrematureMat - totalDepositSoFar));

                        var alreadyAccruedInt = await _context.RdTransactions
                            .Where(t => t.RdAccountID == id && t.TransactionType == "Accrual")
                            .SumAsync(t => t.InterestAmount) + account.LegacyAccruedInt;

                    // 5. Final payout & Accounting calculation
                    decimal extraInterest = 0;
                    decimal clawbackAmount = 0;
                    decimal netPayout = account.TotalDepositedAmount + recalculatedInterest;

                    int preCheckUserBranchId = HttpContext.User.GetOperatingBranchId();
                    int preCheckOperatingBranchId = preCheckUserBranchId > 0 ? preCheckUserBranchId : (account.BranchID > 0 ? account.BranchID : 1);
                    var payoutCheck = await ResolveRdClosurePayoutAsync(account, preCheckOperatingBranchId, paymentMode, bankLedgerId, savingAccountId);
                    if (!payoutCheck.IsValid || payoutCheck.PayoutLedger == null)
                    {
                        await transaction.RollbackAsync();
                        return BadRequest(payoutCheck.ErrorMessage ?? "पेमेंट लेजर सापडले नाही.");
                    }

                    if (alreadyAccruedInt > recalculatedInterest)
                    {
                        clawbackAmount = alreadyAccruedInt - recalculatedInterest;
                    }
                    else
                    {
                        extraInterest = recalculatedInterest - alreadyAccruedInt;
                    }

                    account.Status = "Closed";
                    await _context.SaveChangesAsync();

                    var currentUser = HttpContext.User;
                    int userBranchId = currentUser.GetOperatingBranchId();
                    int operatingBranchId = userBranchId > 0 ? userBranchId : (account.BranchID > 0 ? account.BranchID : 1);
                    int homeBranchId = account.BranchID > 0 ? account.BranchID : 1;
                    bool isCrossBranchTxn = (operatingBranchId != homeBranchId);

                    var rdLiabilityLedger = await GetLiabilityLedgerAsync(account.RdScheme);
                    var payableLedger = await GetPayableLedgerAsync(account.RdScheme);
                    int branchCashId = await Helpers.CashLedgerHelper.GetCashLedgerIdAsync(_context, operatingBranchId, "RD");
                    var cashLedger = await _context.Ledgers.FindAsync(branchCashId)
                        ?? await _context.Ledgers.FirstOrDefaultAsync(l => l.AccountType == "Cash In Hand")
                        ?? await GetOrCreateLedgerAsync("५१ हातातील रोख शिल्लक", "रोख व बँक शिल्लक", "Dr");

                    if (rdLiabilityLedger == null || payoutCheck.PayoutLedger == null)
                    {
                        return BadRequest("Required ledgers not found.");
                    }

                    var linkedMember = await _context.Members.FirstOrDefaultAsync(m => m.CustomerID == account.CustomerID);
                    int? linkedMemberId = linkedMember?.MemberID;
                    int finalVoucherId;

                    if (!isCrossBranchTxn)
                    {
                        // Standard Single-Branch Voucher
                        var voucher = new Voucher
                        {
                            BranchID = homeBranchId,
                            VoucherNo = $"JV-RD-PRECLOSE-{account.AccountNo}",
                            VoucherDate = closureDate,
                            VoucherType = "Payment",
                            TotalAmount = netPayout,
                            Narration = $"आरडी मुदतपूर्व बंद ({payoutCheck.ModeLabel}) - Rate: {prematureRate}%, Recalc Int: ₹{recalculatedInterest}, Clawback: ₹{clawbackAmount}",
                            CreatedBy = 1,
                            CreatedOn = DateTime.Now
                        };
                        _context.Vouchers.Add(voucher);
                        await _context.SaveChangesAsync();

                        // Dr RD Liability
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = voucher.VoucherID, LedgerID = rdLiabilityLedger.LedgerID, DrCr = "Dr", Amount = account.TotalDepositedAmount, CustomerID = account.CustomerID, MemberID = linkedMemberId });

                        // Dr Interest Payable (Clearing previously accrued interest)
                        if (payableLedger != null && alreadyAccruedInt > 0)
                        {
                            _context.VoucherDetails.Add(new VoucherDetail { VoucherID = voucher.VoucherID, LedgerID = payableLedger.LedgerID, DrCr = "Dr", Amount = alreadyAccruedInt, CustomerID = account.CustomerID, MemberID = linkedMemberId });
                        }

                        // Dr Interest Expense (For any new unaccrued interest paid out)
                        if (extraInterest > 0)
                        {
                            var expenseLedger = await GetExpenseLedgerAsync(account.RdScheme);
                            if (expenseLedger != null)
                            {
                                _context.VoucherDetails.Add(new VoucherDetail { VoucherID = voucher.VoucherID, LedgerID = expenseLedger.LedgerID, DrCr = "Dr", Amount = extraInterest, CustomerID = account.CustomerID, MemberID = linkedMemberId });
                            }
                        }

                        // Cr Cash
                        voucher.VoucherType = payoutCheck.VoucherType;
                        ApplyRdClosureSavingCredit(payoutCheck.TargetSavingAccount, netPayout, closureDate, homeBranchId, $"JV-RD-PRECLOSE-{account.AccountNo}", $"आरडी मुदतपूर्व बंद परतावा जमा (RD A/C: {account.AccountNo})");
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = voucher.VoucherID, LedgerID = payoutCheck.PayoutLedger.LedgerID, DrCr = "Cr", Amount = netPayout, CustomerID = account.CustomerID, MemberID = linkedMemberId });

                        // Cr Interest Expense / Clawback Income (If accrued was higher than recalculated)
                        if (clawbackAmount > 0)
                        {
                            var clawbackLedger = await GetExpenseLedgerAsync(account.RdScheme);
                            if (clawbackLedger != null)
                            {
                                _context.VoucherDetails.Add(new VoucherDetail { VoucherID = voucher.VoucherID, LedgerID = clawbackLedger.LedgerID, DrCr = "Cr", Amount = clawbackAmount, CustomerID = account.CustomerID, MemberID = linkedMemberId });
                            }
                        }
                        await _context.SaveChangesAsync();
                        finalVoucherId = voucher.VoucherID;
                    }
                    else
                    {
                        // CBS Dual-Voucher IBT Engine for Cross-Branch RD Premature Payout
                        var (counterIbtLedgerId, homeIbtLedgerId) = await Helpers.IbtLedgerHelper.GetDirectionalPairIbtLedgerIdsAsync(_context, operatingBranchId, homeBranchId);

                        // 1. Counter Voucher (Branch A, Payment): Dr IBT, Cr Cash
                        var counterVoucher = new Voucher
                        {
                            BranchID = operatingBranchId,
                            VoucherNo = $"PV-{operatingBranchId}-{DateTime.Today:yyyyMMdd}-RD-PRECLOSE-{account.AccountNo}",
                            VoucherDate = closureDate,
                            VoucherType = "Payment",
                            TotalAmount = netPayout,
                            Narration = $"[आंतर-शाखा आरडी मुदतपूर्व परतावा] खाते: {account.AccountNo} (मूळ शाखा #{homeBranchId}) साठी परतावा अदा ({payoutCheck.ModeLabel}) - Rate: {prematureRate}%, Recalc Int: ₹{recalculatedInterest}, Clawback: ₹{clawbackAmount}",
                            CreatedBy = 1,
                            CreatedOn = DateTime.Now,
                            IsIbtVoucher = true,
                            TargetBranchID = homeBranchId
                        };
                        _context.Vouchers.Add(counterVoucher);
                        await _context.SaveChangesAsync();

                        // Dr IBT
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = counterVoucher.VoucherID, LedgerID = counterIbtLedgerId, DrCr = "Dr", Amount = netPayout, CustomerID = account.CustomerID, MemberID = linkedMemberId });
                        // Cr Cash
                        counterVoucher.VoucherType = payoutCheck.VoucherType;
                        ApplyRdClosureSavingCredit(payoutCheck.TargetSavingAccount, netPayout, closureDate, operatingBranchId, $"JV-RD-PRECLOSE-{account.AccountNo}", $"आरडी मुदतपूर्व बंद परतावा जमा (RD A/C: {account.AccountNo})");
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = counterVoucher.VoucherID, LedgerID = payoutCheck.PayoutLedger.LedgerID, DrCr = "Cr", Amount = netPayout, CustomerID = account.CustomerID, MemberID = linkedMemberId });

                        // 2. Home Branch Voucher (Branch B, Journal): Dr RD Liability, Dr Interest Payable, Dr Interest Expense, Cr Clawback, Cr IBT
                        var homeVoucher = new Voucher
                        {
                            BranchID = homeBranchId,
                            VoucherNo = $"JV-RD-PRECLOSE-{account.AccountNo}",
                            VoucherDate = closureDate,
                            VoucherType = "Journal",
                            TotalAmount = account.TotalDepositedAmount + alreadyAccruedInt + extraInterest,
                            Narration = $"[आंतर-शाखा आरडी मुदतपूर्व क्लोजर] काऊंटर शाखा #{operatingBranchId} वरून परतावा अदा (खाते: {account.AccountNo}) - Rate: {prematureRate}%, Recalc Int: ₹{recalculatedInterest}, Clawback: ₹{clawbackAmount}",
                            CreatedBy = 1,
                            CreatedOn = DateTime.Now,
                            IsIbtVoucher = true,
                            TargetBranchID = operatingBranchId,
                            RelatedVoucherID = counterVoucher.VoucherID
                        };
                        _context.Vouchers.Add(homeVoucher);
                        await _context.SaveChangesAsync();

                        counterVoucher.RelatedVoucherID = homeVoucher.VoucherID;

                        // Dr RD Liability
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = homeVoucher.VoucherID, LedgerID = rdLiabilityLedger.LedgerID, DrCr = "Dr", Amount = account.TotalDepositedAmount, CustomerID = account.CustomerID, MemberID = linkedMemberId });

                        // Dr Interest Payable (Clearing previously accrued interest)
                        if (payableLedger != null && alreadyAccruedInt > 0)
                        {
                            _context.VoucherDetails.Add(new VoucherDetail { VoucherID = homeVoucher.VoucherID, LedgerID = payableLedger.LedgerID, DrCr = "Dr", Amount = alreadyAccruedInt, CustomerID = account.CustomerID, MemberID = linkedMemberId });
                        }

                        // Dr Interest Expense (For any new unaccrued interest paid out)
                        if (extraInterest > 0)
                        {
                            var expenseLedger = await GetExpenseLedgerAsync(account.RdScheme);
                            if (expenseLedger != null)
                            {
                                _context.VoucherDetails.Add(new VoucherDetail { VoucherID = homeVoucher.VoucherID, LedgerID = expenseLedger.LedgerID, DrCr = "Dr", Amount = extraInterest, CustomerID = account.CustomerID, MemberID = linkedMemberId });
                            }
                        }

                        // Cr Clawback Income (If accrued was higher than recalculated)
                        if (clawbackAmount > 0)
                        {
                            var clawbackLedger = await GetExpenseLedgerAsync(account.RdScheme);
                            if (clawbackLedger != null)
                            {
                                _context.VoucherDetails.Add(new VoucherDetail { VoucherID = homeVoucher.VoucherID, LedgerID = clawbackLedger.LedgerID, DrCr = "Cr", Amount = clawbackAmount, CustomerID = account.CustomerID, MemberID = linkedMemberId });
                            }
                        }

                        // Cr IBT
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = homeVoucher.VoucherID, LedgerID = homeIbtLedgerId, DrCr = "Cr", Amount = netPayout, CustomerID = account.CustomerID, MemberID = linkedMemberId });

                        await _context.SaveChangesAsync();
                        finalVoucherId = counterVoucher.VoucherID;
                    }

                    // Log closed transaction details
                    _context.RdTransactions.Add(new RdTransaction
                    {
                        BranchID = isCrossBranchTxn ? operatingBranchId : account.BranchID,
                        RdAccountID = account.RdAccountID,
                        VoucherID = finalVoucherId,
                        TransactionDate = closureDate,
                        TransactionType = "Premature_Close",
                        DebitCredit = "Dr",
                        PrincipalAmount = account.TotalDepositedAmount,
                        PenaltyAmount = 0,
                        InterestAmount = recalculatedInterest
                    });

                    await _context.SaveChangesAsync();
                    await transaction.CommitAsync();

                    return Ok(new { Message = "RD Prematurely Closed", RecalcInt = recalculatedInterest, Clawback = clawbackAmount, NetPayout = netPayout });
                }
                catch (Exception ex)
                {
                    await transaction.RollbackAsync();
                    return BadRequest("Failed to premature close: " + ex.Message);
                }
            }
        }

        // POST: api/RdAccounts/5/Renew
        [HttpPost("{id}/Renew")]
        public Task<IActionResult> Renew(
            int id,
            [FromQuery] int targetSchemeId,
            [FromQuery] DateTime? closureDate = null,
            [FromQuery] decimal? customPayoutAmount = null,
            [FromQuery] string? remarks = null)
            => Helpers.RdClosureSettlementHelper.ExecuteRenewAsync(_context, HttpContext.User, id, targetSchemeId, closureDate, customPayoutAmount, remarks);

        private async Task<IActionResult> RenewLegacyUnused(int id, int targetSchemeId, DateTime? closureDate = null)
        {
            var oldAccount = await _context.RdAccounts
                .Include(a => a.RdScheme)
                .FirstOrDefaultAsync(a => a.RdAccountID == id);

            if (oldAccount == null || oldAccount.Status == "Closed")
            {
                return BadRequest("Legacy account is closed or invalid.");
            }

            var fdScheme = await _context.FdSchemes.FindAsync(targetSchemeId);
            if (fdScheme == null)
            {
                return BadRequest("Invalid target FD scheme.");
            }

            decimal accruedInt = await _context.RdTransactions
                .Where(t => t.RdAccountID == id && t.TransactionType == "Accrual")
                .SumAsync(t => t.InterestAmount) + oldAccount.LegacyAccruedInt;

            decimal totalMaturityAmount = oldAccount.TotalDepositedAmount + accruedInt;
            DateTime effClosureDate = closureDate?.Date ?? DateTime.Today;

            using (var transaction = await _context.Database.BeginTransactionAsync())
            {
                try
                {
                    int resolvedCustId = oldAccount.CustomerID;
                    if (resolvedCustId <= 0)
                    {
                        return BadRequest("आरडी खातेदाराचा वैध ग्राहक (Customer / CIF) सापडला नाही.");
                    }

                    var linkedMember = await _context.Members.FirstOrDefaultAsync(m => m.CustomerID == resolvedCustId);
                    int? linkedMemberId = linkedMember?.MemberID;

                    // 1. Close old account
                    oldAccount.Status = "Matured";
                    await _context.SaveChangesAsync();

                    var rdLiabilityLedger = await GetLiabilityLedgerAsync(oldAccount.RdScheme);
                    Ledger? fdLiabilityLedger = null;
                    if (fdScheme.FdLiabilityLedgerID.HasValue)
                    {
                        fdLiabilityLedger = await _context.Ledgers.FindAsync(fdScheme.FdLiabilityLedgerID.Value);
                    }
                    if (fdLiabilityLedger == null)
                    {
                        fdLiabilityLedger = await _context.Ledgers.FirstOrDefaultAsync(l => l.LedgerName.Contains("मुदत ठेव") || l.LedgerName.ToLower().Contains("fixed deposit"))
                            ?? await GetOrCreateLedgerAsync("१२ मुदत ठेव", "ठेवी", "Cr");
                    }
                    var payableLedger = await GetPayableLedgerAsync(oldAccount.RdScheme);

                    if (rdLiabilityLedger == null || fdLiabilityLedger == null)
                    {
                        return BadRequest("Required ledgers not found.");
                    }

                    // 2. Generate new FD account sequence
                    var branch = await _context.Branches.FindAsync(oldAccount.BranchID);
                    string branchPrefix = branch != null ? branch.BranchCode : "BR";

                    var seq = await _context.FdAccountSequences
                        .FirstOrDefaultAsync(s => s.BranchID == oldAccount.BranchID && s.ProductType == "FD");
                    
                    if (seq == null)
                    {
                        seq = new FdAccountSequence { BranchID = oldAccount.BranchID, ProductType = "FD", CurrentValue = 0 };
                        _context.FdAccountSequences.Add(seq);
                    }
                    seq.CurrentValue += 1;
                    await _context.SaveChangesAsync();

                    DateTime newOpeningDate = effClosureDate;
                    var resolvedFy = await Helpers.FinancialYearResolverHelper.ResolveActiveFinancialYearAsync(_context, newOpeningDate, null, User);
                    int targetFinancialYearId = resolvedFy?.FinancialYearID
                        ?? (oldAccount.FinancialYearID > 0 ? oldAccount.FinancialYearID : 1);

                    var newFd = new FdAccount
                    {
                        InstitutionID = oldAccount.InstitutionID,
                        BranchID = oldAccount.BranchID,
                        FinancialYearID = targetFinancialYearId,
                        CustomerID = resolvedCustId,
                        FdSchemeID = targetSchemeId,
                        AccountNo = $"{branchPrefix}-{oldAccount.BranchID:D3}-FD-{seq.CurrentValue:D6}",
                        OpeningDate = newOpeningDate,
                        DepositAmount = totalMaturityAmount,
                        InterestRate = fdScheme.InterestRate,
                        MaturityDate = DateTime.Today.AddMonths(fdScheme.DurationMonths),
                        Status = "Active",
                        NomineeName = oldAccount.NomineeName,
                        NomineeRelation = oldAccount.NomineeRelation,
                        Remarks = $"आरडी नूतनीकरण (Renewed from RD): {oldAccount.AccountNo}"
                    };

                    // Maturity Calculations
                    decimal p = totalMaturityAmount;
                    decimal r = fdScheme.InterestRate;
                    decimal t = (decimal)fdScheme.DurationMonths / 12.0m;

                    if (fdScheme.InterestType == "Cumulative")
                    {
                        newFd.MaturityAmount = Math.Round(p * (decimal)Math.Pow((double)(1 + (r / 400m)), (double)(t * 4)), 2);
                    }
                    else
                    {
                        newFd.MaturityAmount = Math.Round(p + (p * r * t / 100m), 2);
                    }

                    _context.FdAccounts.Add(newFd);
                    await _context.SaveChangesAsync();

                    // Voucher
                    var voucher = new Voucher
                    {
                        BranchID = oldAccount.BranchID,
                        VoucherNo = $"JV-RD-REN-{newFd.AccountNo}",
                        VoucherDate = effClosureDate,
                        VoucherType = "Journal",
                        TotalAmount = totalMaturityAmount,
                        Narration = $"आरडी मुदतपूर्ती रक्कम एफडी खात्यावर नूतनीकरण केली: {oldAccount.AccountNo} -> {newFd.AccountNo}",
                        CreatedBy = 1,
                        CreatedOn = DateTime.Now
                    };
                    _context.Vouchers.Add(voucher);
                    await _context.SaveChangesAsync();

                    // Dr RD Liability
                    _context.VoucherDetails.Add(new VoucherDetail { VoucherID = voucher.VoucherID, LedgerID = rdLiabilityLedger.LedgerID, DrCr = "Dr", Amount = oldAccount.TotalDepositedAmount, CustomerID = resolvedCustId, MemberID = linkedMemberId });
                    
                    // Dr Interest Payable
                    if (payableLedger != null && accruedInt > 0)
                    {
                        _context.VoucherDetails.Add(new VoucherDetail { VoucherID = voucher.VoucherID, LedgerID = payableLedger.LedgerID, DrCr = "Dr", Amount = accruedInt, CustomerID = resolvedCustId, MemberID = linkedMemberId });
                    }

                    // Cr FD Liability
                    _context.VoucherDetails.Add(new VoucherDetail { VoucherID = voucher.VoucherID, LedgerID = fdLiabilityLedger.LedgerID, DrCr = "Cr", Amount = totalMaturityAmount, CustomerID = resolvedCustId, MemberID = linkedMemberId });

                    // Log transactions
                    _context.RdTransactions.Add(new RdTransaction
                    {
                        BranchID = oldAccount.BranchID,
                        RdAccountID = oldAccount.RdAccountID,
                        VoucherID = voucher.VoucherID,
                        TransactionDate = effClosureDate,
                        TransactionType = "Renewal",
                        DebitCredit = "Dr",
                        PrincipalAmount = oldAccount.TotalDepositedAmount,
                        PenaltyAmount = 0,
                        InterestAmount = accruedInt
                    });

                    _context.FdTransactions.Add(new FdTransaction
                    {
                        BranchID = newFd.BranchID,
                        FdAccountID = newFd.FdAccountID,
                        VoucherID = voucher.VoucherID,
                        TransactionDate = DateTime.Now,
                        TransactionType = "Opening",
                        DebitCredit = "Cr",
                        Amount = totalMaturityAmount
                    });

                    await _context.SaveChangesAsync();
                    await transaction.CommitAsync();

                    return Ok(new { Message = "RD renewed to FD successfully", FdAccountNo = newFd.AccountNo });
                }
                catch (Exception ex)
                {
                    await transaction.RollbackAsync();
                    return BadRequest("Failed to process renewal: " + ex.Message);
                }
            }
        }

        // POST: api/RdAccounts/SyncOpeningBalances
        [HttpPost("SyncOpeningBalances")]
        public async Task<IActionResult> SyncRdOpeningBalances()
        {
            string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
            if (lockError != null)
            {
                return Conflict(new { success = false, message = lockError });
            }

            var result = await SyncRdOpeningBalancesInternalAsync();
            return Ok(result);
        }

        private async Task<object> SyncRdOpeningBalancesInternalAsync()
        {
            // 1. Resolve exact per-account legacy migration Opening Balance (works for 31/03 as well as mid-year e.g. 30/06/2025 or 2027)
            // so post-migration installments never leak into Opening Balances and later-closed accounts stay preserved.
            var legacyOpeningMap = await Helpers.RdDepositQueryHelper.GetLegacyMigrationOpeningMapAsync(_context);

            var legacyAccountsRaw = await _context.RdAccounts
                .AsNoTracking()
                .Include(a => a.RdScheme)
                .Where(a => a.IsLegacyAccount)
                .ToListAsync();

            var legacyEntries = legacyAccountsRaw
                .Where(a => legacyOpeningMap.ContainsKey(a.RdAccountID))
                .Select(a => new
                {
                    Account = a,
                    PreFyDeposit = legacyOpeningMap[a.RdAccountID].OpeningBalance
                })
                .ToList();

            var schemes = await _context.RdSchemes.ToListAsync();
            var allLedgers = await _context.Ledgers.ToListAsync();
            var allCustObs = await _context.CustomerOpeningBalances.ToListAsync();
            var allMemObs = await _context.MemberOpeningBalances.ToListAsync();
            var allMembers = await _context.Members.Where(m => m.CustomerID.HasValue).ToListAsync();
            var memberByCustId = allMembers.GroupBy(m => m.CustomerID!.Value).ToDictionary(g => g.Key, g => g.First());

            var affectedLedgerIds = new HashSet<int>();
            decimal totalDepositsSynced = 0;
            decimal totalAccruedSynced = 0;

            // Map each scheme to its Liability and Payable Ledgers
            var schemeLiabilityMap = new Dictionary<int, Ledger>();
            var schemePayableMap = new Dictionary<int, Ledger>();

            foreach (var scheme in schemes)
            {
                // Resolve Liability Ledger (आवर्ती ठेव मुख्य खाते)
                Ledger? liabilityLedger = null;
                if (scheme.RdLiabilityLedgerID.HasValue && scheme.RdLiabilityLedgerID.Value > 0)
                {
                    liabilityLedger = allLedgers.FirstOrDefault(l => l.LedgerID == scheme.RdLiabilityLedgerID.Value);
                }
                if (liabilityLedger == null)
                {
                    liabilityLedger = allLedgers.FirstOrDefault(l =>
                        (l.LedgerName != null && l.LedgerName.Trim() == scheme.SchemeName.Trim()) ||
                        Helpers.RdDepositQueryHelper.IsPureRdLiabilityFallbackLedger(l.AccountType, l.LedgerName));

                    if (liabilityLedger != null && (!scheme.RdLiabilityLedgerID.HasValue || scheme.RdLiabilityLedgerID == 0))
                    {
                        scheme.RdLiabilityLedgerID = liabilityLedger.LedgerID;
                        _context.Entry(scheme).State = EntityState.Modified;
                    }
                }
                if (liabilityLedger != null)
                {
                    schemeLiabilityMap[scheme.RdSchemeID] = liabilityLedger;
                    affectedLedgerIds.Add(liabilityLedger.LedgerID);
                }

                // Resolve Payable Ledger (आवर्ती ठेव देणे व्याज खाते)
                Ledger? payableLedger = null;
                if (scheme.InterestPayableLedgerID.HasValue && scheme.InterestPayableLedgerID.Value > 0)
                {
                    payableLedger = allLedgers.FirstOrDefault(l => l.LedgerID == scheme.InterestPayableLedgerID.Value);
                }
                if (payableLedger == null)
                {
                    payableLedger = allLedgers.FirstOrDefault(l =>
                        l.LedgerName != null && (
                            l.LedgerName.Contains("देणे आवर्ती") ||
                            l.LedgerName.Contains("देणे रिकरींग") ||
                            (l.LedgerName.Contains("देणे") && (l.LedgerName.Contains("आवर्ती") || l.LedgerName.Contains("रिकरींग")) && l.LedgerName.Contains("व्याज")) ||
                            l.LedgerName.Contains("देय व्याज") ||
                            l.LedgerName.ToLower().Contains("rd interest payable")));

                    if (payableLedger != null && (!scheme.InterestPayableLedgerID.HasValue || scheme.InterestPayableLedgerID == 0))
                    {
                        scheme.InterestPayableLedgerID = payableLedger.LedgerID;
                        _context.Entry(scheme).State = EntityState.Modified;
                    }
                }
                if (payableLedger != null)
                {
                    schemePayableMap[scheme.RdSchemeID] = payableLedger;
                    affectedLedgerIds.Add(payableLedger.LedgerID);
                }
            }

            // Identify non-RD deposit ledgers & customers so dedicated RD ledgers safely claim & deduplicate
            // legacy pre-v2.6 'CustomerOpeningBalance' default-tagged rows without touching FD/Saving/Pigmy rows.
            var nonRdMappedLedgerIds = new HashSet<int>();
            var savingSettingLedgers = await _context.SavingInterestSettings.AsNoTracking()
                .Select(s => s.SavingLiabilityLedgerID ?? s.LedgerID ?? 0)
                .Where(id => id > 0)
                .Distinct()
                .ToListAsync();
            foreach (var id in savingSettingLedgers) nonRdMappedLedgerIds.Add(id);

            var savingAccountLedgers = await _context.SavingAccountMasters.AsNoTracking()
                .Where(s => s.IsLegacyAccount && s.LedgerID > 0)
                .Select(s => s.LedgerID)
                .Distinct()
                .ToListAsync();
            foreach (var id in savingAccountLedgers) nonRdMappedLedgerIds.Add(id);

            var fdSchemeLedgers = await _context.FdSchemes.AsNoTracking()
                .Select(f => new { f.FdLiabilityLedgerID, f.InterestPayableLedgerID })
                .ToListAsync();
            foreach (var f in fdSchemeLedgers)
            {
                if (f.FdLiabilityLedgerID.HasValue && f.FdLiabilityLedgerID.Value > 0) nonRdMappedLedgerIds.Add(f.FdLiabilityLedgerID.Value);
                if (f.InterestPayableLedgerID.HasValue && f.InterestPayableLedgerID.Value > 0) nonRdMappedLedgerIds.Add(f.InterestPayableLedgerID.Value);
            }

            var pigmySchemeLedgers = await _context.PigmySchemes.AsNoTracking()
                .Select(p => new { p.PigmyLiabilityLedgerID, p.InterestPayableLedgerID })
                .ToListAsync();
            foreach (var p in pigmySchemeLedgers)
            {
                if (p.PigmyLiabilityLedgerID.HasValue && p.PigmyLiabilityLedgerID.Value > 0) nonRdMappedLedgerIds.Add(p.PigmyLiabilityLedgerID.Value);
                if (p.InterestPayableLedgerID.HasValue && p.InterestPayableLedgerID.Value > 0) nonRdMappedLedgerIds.Add(p.InterestPayableLedgerID.Value);
            }

            var allRdCustomerIds = legacyEntries.Select(x => x.Account.CustomerID).ToHashSet();
            var nonRdLegacyCustomerIds = new HashSet<int>();
            var fdCustIds = await _context.FdAccounts.AsNoTracking().Where(f => f.IsLegacyAccount).Select(f => f.CustomerID).Distinct().ToListAsync();
            foreach (var cid in fdCustIds) nonRdLegacyCustomerIds.Add(cid);
            var savCustIds = await _context.SavingAccountMasters.AsNoTracking().Where(s => s.IsLegacyAccount).Select(s => s.CustomerID).Distinct().ToListAsync();
            foreach (var cid in savCustIds) nonRdLegacyCustomerIds.Add(cid);

            bool IsClaimableByRd(CustomerOpeningBalance c, int lId)
            {
                if (string.IsNullOrWhiteSpace(c.SourceModule) ||
                    string.Equals(c.SourceModule, "RD", StringComparison.OrdinalIgnoreCase))
                {
                    return true;
                }

                if (string.Equals(c.SourceModule, "CustomerOpeningBalance", StringComparison.OrdinalIgnoreCase))
                {
                    if (!nonRdMappedLedgerIds.Contains(lId))
                    {
                        return true;
                    }

                    if (allRdCustomerIds.Contains(c.CustomerID) && !nonRdLegacyCustomerIds.Contains(c.CustomerID))
                    {
                        return true;
                    }
                }

                return false;
            }

            // Group legacy accounts by resolved Liability Ledger and Customer
            var accountsWithLiabilityLedger = legacyEntries
                .Where(x => schemeLiabilityMap.ContainsKey(x.Account.RdSchemeID))
                .Select(x => new { x.Account, x.PreFyDeposit, Ledger = schemeLiabilityMap[x.Account.RdSchemeID] })
                .ToList();

            var allMappedLiabilityLedgerIds = schemeLiabilityMap.Values.Select(l => l.LedgerID).Distinct().ToList();

            foreach (int ledgerId in allMappedLiabilityLedgerIds)
            {
                var lGrp = accountsWithLiabilityLedger.Where(x => x.Ledger.LedgerID == ledgerId).ToList();
                var custBranchGroups = lGrp
                    .GroupBy(x => (CustomerId: x.Account.CustomerID, BranchId: x.Account.BranchID > 0 ? x.Account.BranchID : 1))
                    .ToList();
                var activeCustBranchKeys = custBranchGroups.Select(g => g.Key).ToHashSet();
                var activeCustIds = custBranchGroups.Select(g => g.Key.CustomerId).ToHashSet();

                // 1. Purge orphan RD (and legacy default-tagged RD) CustomerOpeningBalances for this Liability Ledger
                var orphanCustObs = allCustObs
                    .Where(c => c.LedgerID == ledgerId &&
                                IsClaimableByRd(c, ledgerId) &&
                                !activeCustBranchKeys.Contains((c.CustomerID, c.BranchID ?? 1)))
                    .ToList();
                if (orphanCustObs.Any())
                {
                    _context.CustomerOpeningBalances.RemoveRange(orphanCustObs);
                    foreach (var o in orphanCustObs) allCustObs.Remove(o);
                }

                // 2. Purge orphan MemberOpeningBalances for this Liability Ledger (only when no non-RD CustomerOpeningBalance remains)
                var remainingNonRdCustIds = allCustObs
                    .Where(c => c.LedgerID == ledgerId && !IsClaimableByRd(c, ledgerId))
                    .Select(c => c.CustomerID)
                    .ToHashSet();
                var orphanMemObs = allMemObs
                    .Where(m => m.LedgerID == ledgerId &&
                                (m.CustomerID == null ||
                                 (!activeCustIds.Contains(m.CustomerID.Value) && !remainingNonRdCustIds.Contains(m.CustomerID.Value))))
                    .ToList();
                if (orphanMemObs.Any())
                {
                    _context.MemberOpeningBalances.RemoveRange(orphanMemObs);
                    foreach (var o in orphanMemObs) allMemObs.Remove(o);
                }

                foreach (var cbGrp in custBranchGroups)
                {
                    int custId = cbGrp.Key.CustomerId;
                    int branchId = cbGrp.Key.BranchId;
                    decimal custDepositTotal = Math.Round(cbGrp.Sum(x => x.PreFyDeposit), 2, MidpointRounding.AwayFromZero);
                    totalDepositsSynced += custDepositTotal;

                    // Sync CustomerOpeningBalances strictly scoped to SourceModule == "RD" & deduplicate legacy 'CustomerOpeningBalance' rows
                    var matchingCustObs = allCustObs
                        .Where(c => c.CustomerID == custId &&
                                    c.LedgerID == ledgerId &&
                                    IsClaimableByRd(c, ledgerId) &&
                                    (!c.BranchID.HasValue || c.BranchID.Value == branchId))
                        .OrderByDescending(c => string.Equals(c.SourceModule, "RD", StringComparison.OrdinalIgnoreCase))
                        .ThenBy(c => c.CustomerOpeningBalanceID)
                        .ToList();

                    if (matchingCustObs.Count > 0)
                    {
                        var custOb = matchingCustObs[0];
                        custOb.Amount = custDepositTotal;
                        custOb.BalanceType = "Cr";
                        custOb.SourceModule = "RD";
                        custOb.BranchID = branchId;
                        custOb.UpdatedOn = DateTime.Now;
                        _context.Entry(custOb).State = EntityState.Modified;

                        if (matchingCustObs.Count > 1)
                        {
                            var duplicates = matchingCustObs.Skip(1).ToList();
                            _context.CustomerOpeningBalances.RemoveRange(duplicates);
                            foreach (var dup in duplicates) allCustObs.Remove(dup);
                        }
                    }
                    else if (custDepositTotal > 0)
                    {
                        var newOb = new CustomerOpeningBalance
                        {
                            CustomerID = custId,
                            LedgerID = ledgerId,
                            BranchID = branchId,
                            Amount = custDepositTotal,
                            BalanceType = "Cr",
                            SourceModule = "RD",
                            CreatedBy = 1,
                            CreatedOn = DateTime.Now
                        };
                        _context.CustomerOpeningBalances.Add(newOb);
                        allCustObs.Add(newOb);
                    }
                }

                // Sync MemberOpeningBalances per customer (aggregated across customer's RD accounts on this ledger)
                foreach (var cGrp in lGrp.GroupBy(x => x.Account.CustomerID))
                {
                    int custId = cGrp.Key;
                    decimal custDepositTotal = Math.Round(cGrp.Sum(x => x.PreFyDeposit), 2, MidpointRounding.AwayFromZero);
                    int primaryBranchId = cGrp.Select(x => x.Account.BranchID > 0 ? x.Account.BranchID : 1).FirstOrDefault();
                    if (primaryBranchId <= 0) primaryBranchId = 1;

                    if (memberByCustId.TryGetValue(custId, out var mem))
                    {
                        var memOb = allMemObs.FirstOrDefault(m => m.MemberID == mem.MemberID && m.LedgerID == ledgerId);
                        if (memOb != null)
                        {
                            memOb.Amount = custDepositTotal;
                            memOb.BalanceType = "Cr";
                            memOb.BranchID = primaryBranchId;
                            memOb.UpdatedOn = DateTime.Now;
                            _context.Entry(memOb).State = EntityState.Modified;
                        }
                        else if (custDepositTotal > 0)
                        {
                            var newMemOb = new MemberOpeningBalance
                            {
                                MemberID = mem.MemberID,
                                CustomerID = custId,
                                LedgerID = ledgerId,
                                BranchID = primaryBranchId,
                                Amount = custDepositTotal,
                                BalanceType = "Cr",
                                CreatedBy = 1,
                                CreatedOn = DateTime.Now
                            };
                            _context.MemberOpeningBalances.Add(newMemOb);
                            allMemObs.Add(newMemOb);
                        }
                    }
                }
            }

            // Group legacy accounts with Accrued Interest by resolved Payable Ledger, Customer, and Account Branch
            var accountsWithPayableLedger = legacyEntries
                .Where(x => x.Account.LegacyAccruedInt > 0 && schemePayableMap.ContainsKey(x.Account.RdSchemeID))
                .Select(x => new { x.Account, Ledger = schemePayableMap[x.Account.RdSchemeID] })
                .ToList();

            var allMappedPayableLedgerIds = schemePayableMap.Values.Select(l => l.LedgerID).Distinct().ToList();

            foreach (int ledgerId in allMappedPayableLedgerIds)
            {
                var pGrp = accountsWithPayableLedger.Where(x => x.Ledger.LedgerID == ledgerId).ToList();
                var custBranchGroups = pGrp
                    .GroupBy(x => (CustomerId: x.Account.CustomerID, BranchId: x.Account.BranchID > 0 ? x.Account.BranchID : 1))
                    .ToList();
                var activeCustBranchKeys = custBranchGroups.Select(g => g.Key).ToHashSet();

                // Only remove orphan RD (and dedicated RD default-tagged) rows; NEVER touch FD/Saving/Pigmy rows sharing the same Interest Payable ledger!
                var orphanCustObs = allCustObs
                    .Where(c => c.LedgerID == ledgerId &&
                                IsClaimableByRd(c, ledgerId) &&
                                !activeCustBranchKeys.Contains((c.CustomerID, c.BranchID ?? 1)))
                    .ToList();
                if (orphanCustObs.Any())
                {
                    _context.CustomerOpeningBalances.RemoveRange(orphanCustObs);
                    foreach (var o in orphanCustObs) allCustObs.Remove(o);
                }

                foreach (var cbGrp in custBranchGroups)
                {
                    int custId = cbGrp.Key.CustomerId;
                    int branchId = cbGrp.Key.BranchId;
                    decimal custAccruedTotal = Math.Round(cbGrp.Sum(x => x.Account.LegacyAccruedInt), 2, MidpointRounding.AwayFromZero);
                    totalAccruedSynced += custAccruedTotal;

                    var matchingCustObs = allCustObs
                        .Where(c => c.CustomerID == custId &&
                                    c.LedgerID == ledgerId &&
                                    IsClaimableByRd(c, ledgerId) &&
                                    (!c.BranchID.HasValue || c.BranchID.Value == branchId))
                        .OrderByDescending(c => string.Equals(c.SourceModule, "RD", StringComparison.OrdinalIgnoreCase))
                        .ThenBy(c => c.CustomerOpeningBalanceID)
                        .ToList();

                    if (matchingCustObs.Count > 0)
                    {
                        var custOb = matchingCustObs[0];
                        custOb.Amount = custAccruedTotal;
                        custOb.BalanceType = "Cr";
                        custOb.SourceModule = "RD";
                        custOb.BranchID = branchId;
                        custOb.UpdatedOn = DateTime.Now;
                        _context.Entry(custOb).State = EntityState.Modified;

                        if (matchingCustObs.Count > 1)
                        {
                            var duplicates = matchingCustObs.Skip(1).ToList();
                            _context.CustomerOpeningBalances.RemoveRange(duplicates);
                            foreach (var dup in duplicates) allCustObs.Remove(dup);
                        }
                    }
                    else if (custAccruedTotal > 0)
                    {
                        var newOb = new CustomerOpeningBalance
                        {
                            CustomerID = custId,
                            LedgerID = ledgerId,
                            BranchID = branchId,
                            Amount = custAccruedTotal,
                            BalanceType = "Cr",
                            SourceModule = "RD",
                            CreatedBy = 1,
                            CreatedOn = DateTime.Now
                        };
                        _context.CustomerOpeningBalances.Add(newOb);
                        allCustObs.Add(newOb);
                    }
                }
            }

            // Save Customer/Member Opening Balances changes
            await _context.SaveChangesAsync();

            // Update BranchLedgerOpeningBalances per branch
            await Helpers.BranchLedgerBalanceHelper.SyncCustomerOpeningBalancesToBranchAsync(
                _context, affectedLedgerIds, "आवर्ती ठेव सुरुवातीची शिल्लक सिंक");

            await _context.SaveChangesAsync();
            return new { TotalDepositsSynced = totalDepositsSynced, TotalAccruedSynced = totalAccruedSynced };
        }

        // GET: api/RdAccounts/by-voucher/{voucherId}
        [HttpGet("by-voucher/{voucherId}")]
        public async Task<IActionResult> GetRdAccountByVoucher(int voucherId)
        {
            var voucher = await _context.Vouchers
                .AsNoTracking()
                .Include(v => v.VoucherDetails)
                    .ThenInclude(vd => vd.Ledger)
                .FirstOrDefaultAsync(v => v.VoucherID == voucherId);

            if (voucher == null)
            {
                return NotFound(new { message = $"व्हाउचर क्र. {voucherId} सिस्टीममध्ये सापडले नाही." });
            }

            RdAccount? account = null;
            string vNo = voucher.VoucherNo ?? "";

            // 1. Try parsing AccountNo from VoucherNo (e.g. JV-RD-OP-00150100000001)
            string? matchedRdOpenPfx = new[] { "REC-RD-OPEN-", "JV-RD-OPEN-", "REC-RD-OP-", "JV-RD-OP-" }.FirstOrDefault(p => vNo.StartsWith(p, StringComparison.OrdinalIgnoreCase)); if (matchedRdOpenPfx != null)
            {
                string accNoCandidate = vNo.Substring(matchedRdOpenPfx.Length).Trim();
                account = await _context.RdAccounts
                    .AsNoTracking()
                    .AsSplitQuery()
                    .Include(a => a.Customer)
                    .Include(a => a.RdScheme)
                    .Include(a => a.Branch)
                    .FirstOrDefaultAsync(a => a.AccountNo == accNoCandidate);
            }

            // 2. Try CustomerID in VoucherDetails
            if (account == null)
            {
                var custId = voucher.VoucherDetails.FirstOrDefault(vd => vd.CustomerID.HasValue && vd.CustomerID.Value > 0)?.CustomerID;
                if (custId.HasValue)
                {
                    account = await _context.RdAccounts
                        .AsNoTracking()
                        .AsSplitQuery()
                        .Include(a => a.Customer)
                        .Include(a => a.RdScheme)
                        .Include(a => a.Branch)
                        .Where(a => a.CustomerID == custId.Value)
                        .OrderByDescending(a => a.RdAccountID)
                        .FirstOrDefaultAsync();
                }
            }

            if (account == null)
            {
                return NotFound(new { message = $"सदर व्हाउचरशी (ID: {voucherId}) संबंधित आरडी खाते सापडले नाही." });
            }

            // Determine payment mode
            string paymentMode = "Cash";
            int? bankLedgerId = null;
            int? savingAccountId = null;

            var debitDetail = voucher.VoucherDetails.FirstOrDefault(vd => vd.DrCr == "Dr");
            if (debitDetail?.Ledger != null)
            {
                if (BankLedgerHelper.IsBankAccountType(debitDetail.Ledger.AccountType) || BankLedgerHelper.IsBankLedger(debitDetail.Ledger))
                {
                    paymentMode = "Bank";
                    bankLedgerId = debitDetail.LedgerID;
                }
                else if (await Helpers.SavingLedgerHelper.IsConfiguredSavingLiabilityLedgerAsync(_context, debitDetail.LedgerID))
                {
                    paymentMode = account.PaymentMode == "AutoDebit_Saving" ? "AutoDebit_Saving" : "Transfer";
                    var sb = await _context.SavingAccountMasters.FirstOrDefaultAsync(s => s.CustomerID == account.CustomerID);
                    savingAccountId = sb?.SavingAccountID;
                }
            }

            var seniorCutoffDate = DateTime.Today.AddYears(-60);
            var isSenior = account.Customer != null && account.Customer.BirthDate.HasValue && (account.Customer.BirthDate.Value.Date <= seniorCutoffDate);

            return Ok(new
            {
                rdAccount = new
                {
                    account.RdAccountID,
                    account.BranchID,
                    BranchName = account.Branch?.BranchName ?? "",
                    account.CustomerID,
                    CustomerName = account.Customer != null ? $"{account.Customer.FirstName} {account.Customer.MiddleName} {account.Customer.LastName}".Replace("  ", " ").Trim() : "",
                    CIFNo = account.Customer?.CIFNo ?? "",
                    account.RdSchemeID,
                    SchemeName = account.RdScheme?.SchemeName ?? "",
                    account.AccountNo,
                    account.OpeningDate,
                    account.InstallmentAmount,
                    account.DurationMonths,
                    account.InterestRate,
                    account.MaturityDate,
                    account.MaturityAmount,
                    account.Status,
                    account.NomineeName,
                    account.NomineeRelation,
                    account.Remarks,
                    PaymentMode = paymentMode,
                    BankAccountLedgerID = bankLedgerId,
                    BankLedgerID = bankLedgerId,
                    SavingAccountID = savingAccountId,
                    IsSeniorCitizen = isSenior
                },
                voucher = new
                {
                    voucher.VoucherID,
                    voucher.VoucherNo,
                    voucher.VoucherDate,
                    voucher.VoucherType,
                    voucher.TotalAmount,
                    voucher.Status,
                    voucher.Narration,
                    voucher.ApprovedBy,
                    voucher.ApprovedOn,
                    CanPass = voucher.Status == "Unapproved" || voucher.Status == "Draft" || voucher.Status == "Pending"
                }
            });
        }

        // GET: api/RdAccounts/installment-by-voucher/{voucherId}
        [HttpGet("installment-by-voucher/{voucherId}")]
        public async Task<IActionResult> GetRdInstallmentByVoucher(int voucherId)
        {
            var voucher = await _context.Vouchers
                .AsNoTracking()
                .Include(v => v.VoucherDetails)
                    .ThenInclude(vd => vd.Ledger)
                .FirstOrDefaultAsync(v => v.VoucherID == voucherId);

            if (voucher == null)
            {
                return NotFound(new { message = $"व्हाउचर क्र. {voucherId} सिस्टीममध्ये सापडले नाही." });
            }

            // 1. Try finding RdTransaction with this VoucherID (or cross-branch sibling RelatedVoucherID)
            var tx = await _context.RdTransactions
                .AsNoTracking()
                .AsSplitQuery()
                .Include(t => t.RdAccount)
                    .ThenInclude(a => a!.Customer)
                .Include(t => t.RdAccount)
                    .ThenInclude(a => a!.RdScheme)
                .Include(t => t.RdAccount)
                    .ThenInclude(a => a!.Branch)
                .FirstOrDefaultAsync(t => (t.VoucherID == voucherId || (voucher.RelatedVoucherID.HasValue && t.VoucherID == voucher.RelatedVoucherID.Value)) &&
                                          t.TransactionType == "Installment");

            RdAccount? account = tx?.RdAccount;

            // 2. Try parsing AccountNo from VoucherNo (supports formatted 14-digit CBS e.g. JV-RD-COLL-001-502-0000003-5-31 or -P2)
            if (account == null)
            {
                string vNo = voucher.VoucherNo ?? "";
                int markerIdx = vNo.IndexOf("RD-COLL-", StringComparison.OrdinalIgnoreCase);
                if (markerIdx >= 0)
                {
                    string afterMarker = vNo.Substring(markerIdx + "RD-COLL-".Length).Trim();
                    // Strip optional -P2 suffix and trailing -installmentSeq
                    afterMarker = System.Text.RegularExpressions.Regex.Replace(afterMarker, @"-P\d+$", "", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
                    int lastDash = afterMarker.LastIndexOf('-');
                    if (lastDash > 0)
                    {
                        string accNo = afterMarker.Substring(0, lastDash).Trim();
                        account = await _context.RdAccounts
                            .AsNoTracking()
                            .AsSplitQuery()
                            .Include(a => a.Customer)
                            .Include(a => a.RdScheme)
                            .Include(a => a.Branch)
                            .FirstOrDefaultAsync(a => a.AccountNo == accNo);
                    }
                }
            }

            // 3. Fallback: Search by Customer
            if (account == null)
            {
                var custId = voucher.VoucherDetails.FirstOrDefault(vd => vd.CustomerID.HasValue && vd.CustomerID.Value > 0)?.CustomerID;
                if (custId.HasValue)
                {
                    account = await _context.RdAccounts
                        .AsNoTracking()
                        .AsSplitQuery()
                        .Include(a => a.Customer)
                        .Include(a => a.RdScheme)
                        .Include(a => a.Branch)
                        .Where(a => a.CustomerID == custId.Value)
                        .OrderByDescending(a => a.RdAccountID)
                        .FirstOrDefaultAsync();
                }
            }

            if (account == null)
            {
                return NotFound(new { message = $"सदर आरडी हप्ता भरणा व्हाउचरशी (ID: {voucherId}) संबंधित खाते सापडले नाही." });
            }

            var lookupVoucherIds = new List<int> { voucherId };
            if (voucher.RelatedVoucherID.HasValue && voucher.RelatedVoucherID.Value > 0)
            {
                lookupVoucherIds.Add(voucher.RelatedVoucherID.Value);
            }

            var schedules = await _context.RDInstallmentSchedules
                .Where(s => s.VoucherID.HasValue && lookupVoucherIds.Contains(s.VoucherID.Value))
                .OrderBy(s => s.InstallmentNo)
                .ToListAsync();

            int installmentCount = schedules.Count > 0 ? schedules.Count : 1;
            decimal penalty = tx != null ? tx.PenaltyAmount : schedules.Sum(s => s.PenaltyCharged);
            decimal principalDeposit = tx != null && tx.PrincipalAmount > 0
                ? tx.PrincipalAmount
                : Math.Max(0m, voucher.TotalAmount - penalty);

            var lookupVoucherNos = new List<string>();
            if (!string.IsNullOrWhiteSpace(voucher.VoucherNo)) lookupVoucherNos.Add(voucher.VoucherNo);
            if (voucher.RelatedVoucherID.HasValue)
            {
                string? sibNo = await _context.Vouchers
                    .Where(v => v.VoucherID == voucher.RelatedVoucherID.Value)
                    .Select(v => v.VoucherNo)
                    .FirstOrDefaultAsync();
                if (!string.IsNullOrWhiteSpace(sibNo)) lookupVoucherNos.Add(sibNo);
            }

            var linkedSavingTx = lookupVoucherNos.Any()
                ? await _context.SavingTransactions
                    .AsNoTracking()
                    .Include(st => st.SavingAccount)
                    .FirstOrDefaultAsync(st => st.VoucherNo != null && lookupVoucherNos.Contains(st.VoucherNo))
                : null;

            string instPayMode = "Cash";
            int? instBankLedgerId = null;
            int? sourceSavingAccountId = linkedSavingTx?.SavingAccountID;
            string? sourceSavingAccountNo = linkedSavingTx?.SavingAccount?.AccountNo;
            int? sourcePigmyAccountId = null;

            var instDebitDetail = voucher.VoucherDetails.FirstOrDefault(vd => vd.DrCr == "Dr");
            if (linkedSavingTx != null)
            {
                instPayMode = "Saving";
            }
            else if (instDebitDetail?.Ledger != null && BankLedgerHelper.IsBankAccountType(instDebitDetail.Ledger.AccountType))
            {
                instPayMode = "Bank";
                instBankLedgerId = instDebitDetail.LedgerID;
            }
            else if (instDebitDetail != null && await Helpers.SavingLedgerHelper.IsConfiguredSavingLiabilityLedgerAsync(_context, instDebitDetail.LedgerID))
            {
                instPayMode = "Saving";
            }
            else if ((voucher.Narration != null && (voucher.Narration.Contains("पिग्मी") || voucher.Narration.Contains("Pigmy"))) ||
                     (instDebitDetail?.Ledger?.LedgerName != null && (instDebitDetail.Ledger.LedgerName.Contains("पिग्मी") || instDebitDetail.Ledger.LedgerName.Contains("Pigmy"))))
            {
                instPayMode = "Pigmy";
                var pigmyRefCandidates = lookupVoucherNos
                    .SelectMany(n => new[] { n, n.StartsWith("JV-") ? n.Substring(3) : n })
                    .Distinct()
                    .ToList();
                var linkedPigmyTx = await _context.PigmyTransactions
                    .AsNoTracking()
                    .FirstOrDefaultAsync(pt => pt.TransactionType == "RD_TRANSFER" && pt.ReferenceId != null && pigmyRefCandidates.Contains(pt.ReferenceId));
                sourcePigmyAccountId = linkedPigmyTx?.PigmyAccountID;
            }

            return Ok(new
            {
                rdAccount = new
                {
                    account.RdAccountID,
                    account.BranchID,
                    BranchName = account.Branch?.BranchName ?? "",
                    account.CustomerID,
                    CustomerName = account.Customer != null ? $"{account.Customer.FirstName} {account.Customer.MiddleName} {account.Customer.LastName}".Replace("  ", " ").Trim() : "",
                    CIFNo = account.Customer?.CIFNo ?? "",
                    account.RdSchemeID,
                    SchemeName = account.RdScheme?.SchemeName ?? "",
                    account.AccountNo,
                    account.LegacyAccountNumber,
                    account.InstallmentAmount,
                    account.DurationMonths,
                    account.TotalPaidInstallments,
                    account.TotalDepositedAmount,
                    account.InterestRate,
                    account.Status
                },
                installmentDetails = new
                {
                    InstallmentCount = installmentCount,
                    DepositAmount = principalDeposit,
                    PenaltyAmount = penalty,
                    TotalAmount = voucher.TotalAmount,
                    CollectionDate = voucher.VoucherDate,
                    PaymentMode = instPayMode,
                    BankLedgerID = instBankLedgerId,
                    SourceSavingAccountID = sourceSavingAccountId,
                    SourceSavingAccountNo = sourceSavingAccountNo,
                    SourcePigmyAccountID = sourcePigmyAccountId,
                    Narration = voucher.Narration
                },
                voucher = new
                {
                    voucher.VoucherID,
                    voucher.VoucherNo,
                    voucher.VoucherDate,
                    voucher.VoucherType,
                    voucher.TotalAmount,
                    voucher.Status,
                    voucher.Narration,
                    voucher.ApprovedBy,
                    voucher.ApprovedOn,
                    CanPass = voucher.Status == "Unapproved" || voucher.Status == "Draft" || voucher.Status == "Pending"
                }
            });
        }

        // GET: api/RdAccounts/closure-by-voucher/{voucherId}
        [HttpGet("closure-by-voucher/{voucherId}")]
        public Task<IActionResult> GetRdClosureByVoucher(int voucherId)
            => Helpers.RdClosureSettlementHelper.GetClosureByVoucherAsync(_context, voucherId);

        private async Task<IActionResult> GetRdClosureByVoucherLegacyUnused(int voucherId)
        {
            var voucher = await _context.Vouchers
                .Include(v => v.VoucherDetails)
                    .ThenInclude(vd => vd.Ledger)
                .FirstOrDefaultAsync(v => v.VoucherID == voucherId);

            if (voucher == null)
            {
                return NotFound(new { message = $"व्हाउचर क्र. {voucherId} सिस्टीममध्ये सापडले नाही." });
            }

            // 1. Try finding RdTransaction
            var tx = await _context.RdTransactions
                .Include(t => t.RdAccount)
                    .ThenInclude(a => a!.Customer)
                .Include(t => t.RdAccount)
                    .ThenInclude(a => a!.RdScheme)
                .Include(t => t.RdAccount)
                    .ThenInclude(a => a!.Branch)
                .FirstOrDefaultAsync(t => t.VoucherID == voucherId && (t.TransactionType == "Payout" || t.TransactionType == "Premature_Close" || t.TransactionType == "Renewal"));

            RdAccount? account = tx?.RdAccount;

            // 2. Parse from VoucherNo (e.g. JV-RD-CLOSE-..., JV-RD-PRECLOSE-...)
            if (account == null)
            {
                string vNo = voucher.VoucherNo ?? "";
                string accNoCandidate = "";
                if (vNo.StartsWith("JV-RD-CLOSE-")) accNoCandidate = vNo.Substring("JV-RD-CLOSE-".Length).Trim();
                else if (vNo.StartsWith("JV-RD-PRECLOSE-")) accNoCandidate = vNo.Substring("JV-RD-PRECLOSE-".Length).Trim();

                if (!string.IsNullOrEmpty(accNoCandidate))
                {
                    account = await _context.RdAccounts
                        .Include(a => a.Customer)
                        .Include(a => a.RdScheme)
                        .Include(a => a.Branch)
                        .FirstOrDefaultAsync(a => a.AccountNo == accNoCandidate);
                }
            }

            // 3. Fallback: Search by Customer
            if (account == null)
            {
                var custId = voucher.VoucherDetails.FirstOrDefault(vd => vd.CustomerID.HasValue && vd.CustomerID.Value > 0)?.CustomerID;
                if (custId.HasValue)
                {
                    account = await _context.RdAccounts
                        .Include(a => a.Customer)
                        .Include(a => a.RdScheme)
                        .Include(a => a.Branch)
                        .Where(a => a.CustomerID == custId.Value)
                        .OrderByDescending(a => a.RdAccountID)
                        .FirstOrDefaultAsync();
                }
            }

            if (account == null)
            {
                return NotFound(new { message = $"सदर आरडी क्लोजरशी (ID: {voucherId}) संबंधित खाते सापडले नाही." });
            }

            string closureType = (voucher.VoucherNo?.Contains("PRECLOSE") == true) ? "PrematureClose" : "MaturityClose";
            string closurePaymentMode = "Cash";
            int? closureBankLedgerId = null;
            int? closureSavingAccountId = null;
            var closureCreditDetail = voucher.VoucherDetails.FirstOrDefault(vd => vd.DrCr == "Cr" && vd.Ledger != null && BankLedgerHelper.IsBankAccountType(vd.Ledger.AccountType));
            if (closureCreditDetail != null)
            {
                closurePaymentMode = "Bank";
                closureBankLedgerId = closureCreditDetail.LedgerID;
            }
            else
            {
                foreach (var crLine in voucher.VoucherDetails.Where(vd => vd.DrCr == "Cr"))
                {
                    if (await Helpers.SavingLedgerHelper.IsConfiguredSavingLiabilityLedgerAsync(_context, crLine.LedgerID))
                    {
                        closurePaymentMode = "Transfer";
                        var sb = await _context.SavingAccountMasters.FirstOrDefaultAsync(s => s.CustomerID == account.CustomerID && s.Status == "Active");
                        closureSavingAccountId = sb?.SavingAccountID;
                        break;
                    }
                }
            }

            return Ok(new
            {
                rdAccount = new
                {
                    account.RdAccountID,
                    account.BranchID,
                    BranchName = account.Branch?.BranchName ?? "",
                    account.CustomerID,
                    CustomerName = account.Customer != null ? $"{account.Customer.FirstName} {account.Customer.MiddleName} {account.Customer.LastName}".Replace("  ", " ").Trim() : "",
                    CIFNo = account.Customer?.CIFNo ?? "",
                    account.RdSchemeID,
                    SchemeName = account.RdScheme?.SchemeName ?? "",
                    account.AccountNo,
                    account.LegacyAccountNumber,
                    account.InstallmentAmount,
                    account.DurationMonths,
                    account.TotalPaidInstallments,
                    account.TotalDepositedAmount,
                    account.OpeningDate,
                    account.MaturityDate,
                    account.MaturityAmount,
                    account.Status
                },
                closureDetails = new
                {
                    ClosureDate = tx?.TransactionDate ?? voucher.VoucherDate,
                    ClosureType = closureType,
                    TotalPayoutAmount = voucher.TotalAmount,
                    PaymentMode = closurePaymentMode,
                    BankLedgerID = closureBankLedgerId,
                    SavingAccountID = closureSavingAccountId,
                    Narration = voucher.Narration
                },
                voucher = new
                {
                    voucher.VoucherID,
                    voucher.VoucherNo,
                    voucher.VoucherDate,
                    voucher.VoucherType,
                    voucher.TotalAmount,
                    voucher.Status,
                    voucher.Narration,
                    voucher.ApprovedBy,
                    voucher.ApprovedOn,
                    CanPass = voucher.Status == "Unapproved" || voucher.Status == "Draft" || voucher.Status == "Pending"
                }
            });
        }
    }

    public class BulkDeleteRdOpeningBalancesRequest
    {
        public List<int> RdAccountIds { get; set; } = new();
    }
}
