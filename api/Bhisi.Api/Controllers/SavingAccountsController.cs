using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Bhisi.Api.Filters;
using Bhisi.Api.Helpers;

namespace Bhisi.Api.Controllers
{
    [Route("api/[controller]")]
    [Route("api/SavingAccountMasters")]
    [ApiController]
    [EnforceBranchScope]
    public class SavingAccountsController : ControllerBase
    {
        private readonly AppDbContext _context;
        private static DateTime _lastSavingLedgerAutoRepairUtc = DateTime.MinValue;

        public SavingAccountsController(AppDbContext context)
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
        private async Task<string> GenerateNextSavingAccountNo(int branchId, int? schemeId = null, bool incrementSequence = false)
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

            // 2. Scheme Code: 3 numeric digits (e.g. 101, 102)
            int schemeCodeNum = 101;
            if (schemeId.HasValue && schemeId.Value > 0)
            {
                var scheme = await _context.SavingInterestSettings.FindAsync(schemeId.Value);
                if (scheme != null && !string.IsNullOrWhiteSpace(scheme.SchemeCode))
                {
                    var sDigits = new string(scheme.SchemeCode.Where(char.IsDigit).ToArray());
                    if (!string.IsNullOrEmpty(sDigits) && int.TryParse(sDigits, out int parsedScheme) && parsedScheme > 0)
                    {
                        schemeCodeNum = parsedScheme;
                    }
                }
            }
            string schemeCode3 = schemeCodeNum.ToString("D3");

            // 3. Sequence: Scan all existing saving accounts to find the maximum existing sequence number
            var existingAccNos = await _context.SavingAccountMasters
                .AsNoTracking()
                .Where(s => s.BranchID == branchId && !string.IsNullOrWhiteSpace(s.AccountNo))
                .Select(s => s.AccountNo)
                .ToListAsync();

            var existingAccNoSet = new HashSet<string>(existingAccNos, StringComparer.OrdinalIgnoreCase);

            int maxExistingSeq = 0;
            foreach (var accNo in existingAccNos)
            {
                var digits = new string(accNo.Where(char.IsDigit).ToArray());
                if (digits.Length == 14)
                {
                    // Format: [3-digit Branch][3-digit Scheme][7-digit Seq][1-digit Luhn]
                    if (int.TryParse(digits.Substring(6, 7), out int parsedSeq) && parsedSeq > maxExistingSeq)
                    {
                        maxExistingSeq = parsedSeq;
                    }
                }
            }

            var seq = await _context.SavingAccountSequences
                .FirstOrDefaultAsync(s => s.BranchID == branchId && s.SchemeCodeNumeric == schemeCodeNum);

            if (seq == null)
            {
                int initialVal = Math.Max(existingAccNos.Count, maxExistingSeq);
                seq = new SavingAccountSequence
                {
                    BranchID = branchId,
                    SchemeCodeNumeric = schemeCodeNum,
                    LastSequenceNumber = initialVal,
                    UpdatedOn = DateTime.UtcNow
                };
                _context.SavingAccountSequences.Add(seq);
                await _context.SaveChangesAsync();
            }
            else
            {
                if (maxExistingSeq > seq.LastSequenceNumber)
                {
                    seq.LastSequenceNumber = maxExistingSeq;
                    seq.UpdatedOn = DateTime.UtcNow;
                    await _context.SaveChangesAsync();
                }
            }

            int currentVal = Math.Max(seq.LastSequenceNumber, maxExistingSeq);
            int nextSeqNumber = currentVal + 1;

            string thirteenDigits = $"{branchCode3}{schemeCode3}{nextSeqNumber:D7}";
            int checkDigit = LuhnHelper.CalculateCheckDigit(thirteenDigits);
            string candidate = $"{thirteenDigits}{checkDigit}";

            while (existingAccNoSet.Contains(candidate))
            {
                nextSeqNumber++;
                thirteenDigits = $"{branchCode3}{schemeCode3}{nextSeqNumber:D7}";
                checkDigit = LuhnHelper.CalculateCheckDigit(thirteenDigits);
                candidate = $"{thirteenDigits}{checkDigit}";
            }

            if (incrementSequence)
            {
                seq.LastSequenceNumber = nextSeqNumber;
                seq.UpdatedOn = DateTime.UtcNow;
                await _context.SaveChangesAsync();
            }

            return candidate;
        }

        // GET: api/SavingAccounts/next-account-no?branchId=1&schemeId=1
        [HttpGet("next-account-no")]
        [HttpGet("next-account-no/{branchId:int?}")]
        public async Task<ActionResult<object>> GetNextAccountNo(
            int? branchId = null, 
            [FromQuery(Name = "branchId")] int? queryBranchId = null,
            [FromQuery(Name = "schemeId")] int? schemeId = null,
            [FromQuery(Name = "settingId")] int? settingId = null)
        {
            int targetBranchId = branchId ?? queryBranchId ?? 1;
            int? targetSchemeId = schemeId ?? settingId;
            string nextNo = await GenerateNextSavingAccountNo(targetBranchId, targetSchemeId, incrementSequence: false);
            string formattedNo = LuhnHelper.Format14Digit(nextNo);

            // Calculate Next Legacy (Old) Account Number for the selected Saving Scheme & Branch
            string nextLegacyAccountNo = "1";
            var legacyQuery = _context.SavingAccountMasters
                .AsNoTracking()
                .Where(s => s.BranchID == targetBranchId &&
                            ((s.LegacyAccountNumber != null && s.LegacyAccountNumber != "") ||
                             (s.OldAccountNo != null && s.OldAccountNo != "")));

            if (targetSchemeId.HasValue && targetSchemeId.Value > 0)
            {
                var targetSchemeObj = await _context.SavingInterestSettings
                    .AsNoTracking()
                    .FirstOrDefaultAsync(x => x.SettingID == targetSchemeId.Value);
                int targetSchemeLedgerId = targetSchemeObj?.SavingLiabilityLedgerID ?? targetSchemeObj?.LedgerID ?? 0;

                legacyQuery = legacyQuery.Where(s =>
                    s.SavingSchemeID == targetSchemeId.Value ||
                    (s.SavingSchemeID == null && targetSchemeLedgerId > 0 && s.LedgerID == targetSchemeLedgerId));
            }

            var legacyList = await legacyQuery
                .Select(s => new { s.LegacyAccountNumber, s.OldAccountNo })
                .ToListAsync();

            long maxLegacySeq = 0;
            foreach (var item in legacyList)
            {
                foreach (var raw in new[] { item.LegacyAccountNumber, item.OldAccountNo })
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
            }

            string lastLegacyAccountNo = maxLegacySeq > 0 ? maxLegacySeq.ToString() : "0";
            if (maxLegacySeq > 0)
            {
                nextLegacyAccountNo = (maxLegacySeq + 1).ToString();
            }

            return Ok(new { 
                nextAccountNo = nextNo, 
                accountNo = nextNo,
                formattedAccountNo = formattedNo,
                displayAccountNo = formattedNo,
                lastLegacyAccountNo = lastLegacyAccountNo,
                nextLegacyAccountNo = nextLegacyAccountNo
            });
        }

        private static (int Empty, long Num, string Raw) BuildNaturalCifSortKey(string? cifNo)
        {
            if (string.IsNullOrWhiteSpace(cifNo))
                return (1, long.MaxValue, string.Empty);

            string trimmed = cifNo.Trim();
            string digits = new string(trimmed.Where(char.IsDigit).ToArray());
            if (!string.IsNullOrEmpty(digits) && long.TryParse(digits, out long parsed))
                return (0, parsed, trimmed);

            return (0, long.MaxValue - 1, trimmed);
        }

        private static string NormalizeSavingStatus(string? status)
        {
            if (string.IsNullOrWhiteSpace(status)) return "Active";
            string s = status.Trim();
            if (string.Equals(s, "active", StringComparison.OrdinalIgnoreCase)) return "Active";
            if (string.Equals(s, "closed", StringComparison.OrdinalIgnoreCase)) return "Closed";
            if (string.Equals(s, "dormant", StringComparison.OrdinalIgnoreCase)) return "Dormant";
            if (string.Equals(s, "frozen", StringComparison.OrdinalIgnoreCase)) return "Frozen";
            return s;
        }

        // GET: api/SavingAccounts
        [HttpGet]
        public async Task<ActionResult<IEnumerable<object>>> GetSavingAccountMasters(
            [FromQuery] int? branchId = null, 
            [FromQuery] int? customerId = null,
            [FromQuery] string? search = null,
            [FromQuery] bool ignoreSessionCutoff = false,
            [FromQuery] string? sortBy = null,
            [FromQuery] bool lightweight = false,
            [FromQuery] DateTime? asOfDate = null)
        {
            branchId = User.ResolveOptionalBranchId(branchId);
            DateTime? explicitAsOfDate = asOfDate.HasValue ? asOfDate.Value.Date : (DateTime?)null;
            DateTime? sessionDate = explicitAsOfDate ?? (ignoreSessionCutoff ? null : User.GetSessionBusinessDate(Request));
            DateTime? sessionCutoffEnd = explicitAsOfDate.HasValue
                ? explicitAsOfDate.Value.AddDays(1).AddTicks(-1)
                : (ignoreSessionCutoff ? (DateTime?)null : User.ResolveSessionCutoffEnd(Request));
            var query = _context.SavingAccountMasters.AsNoTracking().AsQueryable();
            if (branchId.HasValue && branchId.Value > 0)
            {
                int targetBranch = branchId.Value;
                query = targetBranch == 1
                    ? query.Where(s => s.BranchID == 1 || s.BranchID == 0)
                    : query.Where(s => s.BranchID == targetBranch);
            }
            if (sessionCutoffEnd.HasValue)
            {
                var cutoff = sessionCutoffEnd.Value;
                query = query.Where(s => s.OpeningDate <= cutoff);
            }
            if (customerId.HasValue && customerId.Value > 0)
            {
                query = query.Where(s => s.CustomerID == customerId.Value || s.JointHolders.Any(jh => jh.CustomerID == customerId.Value));
            }

            if (!string.IsNullOrWhiteSpace(search))
            {
                string sTerm = search.Trim();
                // Clean formatted number digits if searching with dashes
                string digitsOnly = new string(sTerm.Where(char.IsDigit).ToArray());

                query = query.Where(s => 
                    s.AccountNo.Contains(sTerm) ||
                    (digitsOnly.Length >= 4 && s.AccountNo.Contains(digitsOnly)) ||
                    (s.OldAccountNo != null && s.OldAccountNo.Contains(sTerm)) ||
                    (s.LegacyAccountNumber != null && s.LegacyAccountNumber.Contains(sTerm)) ||
                    (s.Customer != null && (
                        s.Customer.FirstName.Contains(sTerm) || 
                        s.Customer.LastName.Contains(sTerm) || 
                        (s.Customer.MobileNo != null && s.Customer.MobileNo.Contains(sTerm)) || 
                        (s.Customer.CIFNo != null && s.Customer.CIFNo.Contains(sTerm))
                    ))
                );
            }

            query = query.OrderBy(s => s.AccountNo);

            var today = DateTime.Today;
            var allSchemes = await _context.SavingInterestSettings.Include(s => s.SavingLiabilityLedger).Include(s => s.Ledger)
                .AsNoTracking()
                .OrderByDescending(s => s.EffectiveDate <= today)
                .ThenByDescending(s => s.EffectiveDate)
                .ThenByDescending(s => s.SettingID)
                .ToListAsync();

            // Load SavingAccountMasters without required-FK INNER JOIN Includes so legacy rows
            // (e.g. BranchID = 0 or missing Customer/Ledger navigation rows) are never silently dropped.
            var rawAccounts = lightweight
                ? await query.ToListAsync()
                : await query
                    .AsSplitQuery()
                    .Include(s => s.JointHolders)
                    .ToListAsync();

            var branchIds = rawAccounts.Select(a => a.BranchID).Where(id => id > 0).Distinct().ToList();
            var branchMap = branchIds.Count > 0
                ? await _context.Branches.AsNoTracking()
                    .Where(b => branchIds.Contains(b.BranchID))
                    .ToDictionaryAsync(b => b.BranchID)
                : new Dictionary<int, Branch>();

            var customerIds = rawAccounts.Select(a => a.CustomerID)
                .Concat(lightweight ? Enumerable.Empty<int>() : rawAccounts.SelectMany(a => a.JointHolders.Where(jh => jh.CustomerID.HasValue).Select(jh => jh.CustomerID!.Value)))
                .Where(id => id > 0)
                .Distinct()
                .ToList();
            var customerMap = customerIds.Count > 0
                ? await _context.Customers.AsNoTracking()
                    .Where(c => customerIds.Contains(c.CustomerID))
                    .Select(c => new Customer
                    {
                        CustomerID = c.CustomerID,
                        BranchID = c.BranchID,
                        CIFNo = c.CIFNo,
                        FirstName = c.FirstName,
                        MiddleName = c.MiddleName,
                        LastName = c.LastName,
                        FirstNameEng = c.FirstNameEng,
                        MiddleNameEng = c.MiddleNameEng,
                        LastNameEng = c.LastNameEng,
                        MobileNo = c.MobileNo,
                        AadhaarNo = c.AadhaarNo,
                        PANNo = c.PANNo
                    })
                    .ToDictionaryAsync(c => c.CustomerID)
                : new Dictionary<int, Customer>();

            var ledgerIds = rawAccounts.Select(a => a.LedgerID).Where(id => id > 0).Distinct().ToList();
            var ledgerMap = ledgerIds.Count > 0
                ? await _context.Ledgers.AsNoTracking()
                    .Where(l => ledgerIds.Contains(l.LedgerID))
                    .ToDictionaryAsync(l => l.LedgerID)
                : new Dictionary<int, Ledger>();

            var schemeMap = allSchemes.ToDictionary(sc => sc.SettingID);

            foreach (var acc in rawAccounts)
            {
                if (branchMap.TryGetValue(acc.BranchID, out var br)) acc.Branch = br;
                if (customerMap.TryGetValue(acc.CustomerID, out var cust)) acc.Customer = cust;
                if (ledgerMap.TryGetValue(acc.LedgerID, out var ldg)) acc.Ledger = ldg;
                if (acc.SavingSchemeID.HasValue && schemeMap.TryGetValue(acc.SavingSchemeID.Value, out var sc)) acc.SavingScheme = sc;
                foreach (var jh in acc.JointHolders)
                {
                    if (jh.CustomerID.HasValue && customerMap.TryGetValue(jh.CustomerID.Value, out var jhCust)) jh.Customer = jhCust;
                }
            }

            var configuredSchemeLedgerIds = allSchemes
                .SelectMany(x => new[] { x.SavingLiabilityLedgerID ?? 0, x.LedgerID ?? 0 })
                .Where(id => id > 0)
                .ToHashSet();

            if (!lightweight &&
                !sessionCutoffEnd.HasValue &&
                configuredSchemeLedgerIds.Count > 0 &&
                (DateTime.UtcNow - _lastSavingLedgerAutoRepairUtc).TotalMinutes >= 15 &&
                rawAccounts.Any(a => !configuredSchemeLedgerIds.Contains(a.LedgerID)))
            {
                _lastSavingLedgerAutoRepairUtc = DateTime.UtcNow;
                var defaultScheme = allSchemes.FirstOrDefault(x => (x.SavingLiabilityLedgerID ?? x.LedgerID ?? 0) > 0);
                int defaultSchemeLedgerId = defaultScheme?.SavingLiabilityLedgerID ?? defaultScheme?.LedgerID ?? 0;
                int? defaultSchemeId = defaultScheme?.SettingID;

                if (defaultSchemeLedgerId > 0)
                {
                    var invalidAccountIds = rawAccounts
                        .Where(a => !configuredSchemeLedgerIds.Contains(a.LedgerID))
                        .Select(a => a.SavingAccountID)
                        .ToList();

                    var accountsToFix = await _context.SavingAccountMasters
                        .Where(a => invalidAccountIds.Contains(a.SavingAccountID))
                        .ToListAsync();

                    foreach (var accToFix in accountsToFix)
                    {
                        var schemeForFix = (accToFix.SavingSchemeID.HasValue && accToFix.SavingSchemeID.Value > 0
                                ? allSchemes.FirstOrDefault(x => x.SettingID == accToFix.SavingSchemeID.Value)
                                : null)
                            ?? allSchemes.FirstOrDefault(x => x.InterestRate == accToFix.InterestRate)
                            ?? defaultScheme;

                        int fixedLedgerId = schemeForFix?.SavingLiabilityLedgerID ?? schemeForFix?.LedgerID ?? defaultSchemeLedgerId;
                        if (fixedLedgerId > 0)
                        {
                            accToFix.LedgerID = fixedLedgerId;
                            if (!accToFix.SavingSchemeID.HasValue || accToFix.SavingSchemeID.Value <= 0)
                            {
                                accToFix.SavingSchemeID = schemeForFix?.SettingID ?? defaultSchemeId;
                            }
                        }
                    }

                    var savingCobToFix = await _context.CustomerOpeningBalances
                        .Where(c => c.SourceModule == "Saving" && !configuredSchemeLedgerIds.Contains(c.LedgerID))
                        .ToListAsync();
                    foreach (var cob in savingCobToFix)
                    {
                        cob.LedgerID = defaultSchemeLedgerId;
                    }

                    await _context.SaveChangesAsync();
                }
            }

            Dictionary<int, SavingOpeningSnapshotRow>? savAsOfMap = null;
            if (explicitAsOfDate.HasValue && rawAccounts.Count > 0)
            {
                var snaps = await SavingOpeningQueryHelper.GetSnapshotsAsync(
                    _context, branchId, explicitAsOfDate.Value, new DateTime(2026, 3, 31), useAsOfSnapshot: true, includeClosedZeroBalance: true);
                savAsOfMap = snaps.ToDictionary(x => x.SavingAccountID);
                rawAccounts = rawAccounts.Where(a => savAsOfMap.ContainsKey(a.SavingAccountID)).ToList();
            }
            else if (sessionDate.HasValue && sessionCutoffEnd.HasValue && rawAccounts.Count > 0)
            {
                var cutoff = sessionCutoffEnd.Value;
                bool hasPostCutoffSav =
                    await _context.SavingTransactions.AsNoTracking().AnyAsync(t => t.TransactionDate > cutoff) ||
                    await _context.SavingAccountClosings.AsNoTracking().AnyAsync(c => c.ClosureDate > cutoff);
                if (hasPostCutoffSav)
                {
                    var snaps = await SavingOpeningQueryHelper.GetSnapshotsAsync(
                        _context, branchId, sessionDate.Value, new DateTime(2026, 3, 31), useAsOfSnapshot: true);
                    savAsOfMap = snaps.ToDictionary(x => x.SavingAccountID);
                }
            }

            var accounts = rawAccounts.Select(s => {
                if (savAsOfMap != null && savAsOfMap.TryGetValue(s.SavingAccountID, out var savSnap))
                {
                    s.CurrentBalance = savSnap.OpeningBalance;
                    s.Status = savSnap.StatusAsOf;
                }
                var matchedScheme = s.SavingScheme
                    ?? (s.SavingSchemeID.HasValue && s.SavingSchemeID.Value > 0
                        ? allSchemes.FirstOrDefault(x => x.SettingID == s.SavingSchemeID.Value)
                        : null)
                    ?? (s.LedgerID > 0
                        ? allSchemes.FirstOrDefault(x => x.SavingLiabilityLedgerID == s.LedgerID || x.LedgerID == s.LedgerID)
                        : null)
                    ?? allSchemes.FirstOrDefault(x => x.InterestRate == s.InterestRate)
                    ?? (allSchemes.Count == 1 ? allSchemes[0] : null);

                int? matchedSchemeLedgerId = matchedScheme?.SavingLiabilityLedgerID ?? matchedScheme?.LedgerID;
                string? matchedSchemeLedgerName = matchedScheme?.SavingLiabilityLedger?.LedgerName ?? matchedScheme?.Ledger?.LedgerName;
                bool isAccountLedgerInSchemes = s.LedgerID > 0 && (configuredSchemeLedgerIds.Count == 0 || configuredSchemeLedgerIds.Contains(s.LedgerID));
                int effectiveLedgerId = isAccountLedgerInSchemes ? s.LedgerID : (matchedSchemeLedgerId ?? s.LedgerID);
                s.LedgerID = effectiveLedgerId;
                string effectiveLedgerName = isAccountLedgerInSchemes
                    ? (s.Ledger != null ? s.Ledger.LedgerName : "बचत ठेव")
                    : (!string.IsNullOrWhiteSpace(matchedSchemeLedgerName)
                        ? matchedSchemeLedgerName
                        : (matchedScheme != null && !string.IsNullOrWhiteSpace(matchedScheme.SchemeName) ? matchedScheme.SchemeName : (s.Ledger != null ? s.Ledger.LedgerName : "बचत ठेव")));

                decimal effectiveMinBal = Helpers.SavingLedgerHelper.ResolveEffectiveMinimumBalance(s, matchedScheme);
                decimal availableBal = Math.Max(0m, s.CurrentBalance - s.LienAmount - effectiveMinBal);

                return new {
                    s.SavingAccountID,
                    s.BranchID,
                    BranchName = s.Branch != null ? s.Branch.BranchName : "",
                    BranchCode = s.Branch != null ? s.Branch.BranchCode : "",
                    s.AccountNo,
                    FormattedAccountNo = LuhnHelper.Format14Digit(s.AccountNo),
                    PreviousAccountNo = s.OldAccountNo,
                    SavingSchemeID = matchedScheme != null ? (int?)matchedScheme.SettingID : s.SavingSchemeID,
                    SchemeName = matchedScheme != null && !string.IsNullOrWhiteSpace(matchedScheme.SchemeName)
                        ? matchedScheme.SchemeName
                        : "सर्वसाधारण बचत ठेव",
                    s.CustomerID,
                    CIFNo = s.Customer != null ? s.Customer.CIFNo : "",
                    CustomerName = s.Customer != null 
                        ? (s.Customer.FirstName + (string.IsNullOrWhiteSpace(s.Customer.MiddleName) ? "" : " " + s.Customer.MiddleName) + " " + s.Customer.LastName).Trim()
                        : "",
                    CustomerNameEng = s.Customer != null 
                        ? (s.Customer.FirstNameEng + (string.IsNullOrWhiteSpace(s.Customer.MiddleNameEng) ? "" : " " + s.Customer.MiddleNameEng) + " " + s.Customer.LastNameEng).Trim()
                        : "",
                    MobileNo = s.Customer != null ? (s.Customer.MobileNo ?? "") : "",
                    AadhaarNo = s.Customer != null ? (s.Customer.AadhaarNo ?? "") : "",
                    PANNo = s.Customer != null ? (s.Customer.PANNo ?? "") : "",
                    s.AccountType,
                    s.OpeningDate,
                    s.IsLegacyAccount,
                    s.OldAccountNo,
                    s.LegacyAccountNumber,
                    s.LedgerID,
                    LedgerName = effectiveLedgerName,
                    s.OpeningBalance,
                    s.CurrentBalance,
                    s.InterestRate,
                    MinimumBalance = effectiveMinBal,
                    AvailableBalance = availableBal,
                    s.LienAmount,
                    s.LienReason,
                    Status = NormalizeSavingStatus(s.Status),
                    s.NomineeName,
                    s.NomineeRelation,
                    s.NomineeAddress,
                    s.LastInterestPostingDate,
                    s.LastInterestAmount,
                    JointHolders = s.JointHolders.Select(jh => new {
                        jh.JointHolderID,
                        jh.CustomerID,
                        CIFNo = jh.Customer != null ? (jh.Customer.CIFNo ?? "") : "",
                        CustomerName = jh.Customer != null 
                            ? (jh.Customer.FirstName + (string.IsNullOrWhiteSpace(jh.Customer.MiddleName) ? "" : " " + jh.Customer.MiddleName) + " " + jh.Customer.LastName).Trim()
                            : "",
                        MobileNo = jh.Customer != null ? (jh.Customer.MobileNo ?? "") : ""
                    }).ToList()
                };
            }).ToList();

            string effectiveSortBy = string.IsNullOrWhiteSpace(sortBy)
                ? (ignoreSessionCutoff ? "cif" : "accountNo")
                : sortBy.Trim();

            if (string.Equals(effectiveSortBy, "cif", StringComparison.OrdinalIgnoreCase))
            {
                accounts = accounts
                    .OrderBy(a => BuildNaturalCifSortKey(a.CIFNo).Empty)
                    .ThenBy(a => BuildNaturalCifSortKey(a.CIFNo).Num)
                    .ThenBy(a => BuildNaturalCifSortKey(a.CIFNo).Raw, StringComparer.OrdinalIgnoreCase)
                    .ThenBy(a => a.AccountNo, StringComparer.OrdinalIgnoreCase)
                    .ToList();
            }

            return Ok(accounts);
        }

        // GET: api/SavingAccounts/lookup
        // Lightweight read-only multi-token lookup for Saving Account Transfer (supports self, nominee/legal heir & optional cross-branch IBT lookup)
        [HttpGet("lookup")]
        [SkipBranchScope]
        public async Task<ActionResult<IEnumerable<object>>> LookupSavingAccounts(
            [FromQuery] int? branchId = null,
            [FromQuery] bool allBranches = false,
            [FromQuery] int? customerId = null,
            [FromQuery] int? savingAccountId = null,
            [FromQuery] string? search = null,
            [FromQuery] bool onlyActive = true,
            [FromQuery] int limit = 35)
        {
            int safeLimit = Math.Clamp(limit, 1, 100);
            var sessionDate = User.GetSessionBusinessDate(Request);
            var sessionCutoffEnd = User.ResolveSessionCutoffEnd(Request);
            var query = _context.SavingAccountMasters.AsNoTracking().AsQueryable();

            if (sessionCutoffEnd.HasValue)
            {
                var cutoff = sessionCutoffEnd.Value;
                query = query.Where(s => s.OpeningDate <= cutoff);
            }

            if (savingAccountId.HasValue && savingAccountId.Value > 0)
            {
                query = query.Where(s => s.SavingAccountID == savingAccountId.Value);
            }
            else
            {
                if (onlyActive && !sessionCutoffEnd.HasValue)
                {
                    query = query.Where(s => s.Status == null || s.Status == "" || s.Status == "Active");
                }

                if (customerId.HasValue && customerId.Value > 0)
                {
                    query = query.Where(s => s.CustomerID == customerId.Value || s.JointHolders.Any(jh => jh.CustomerID == customerId.Value));
                }
                else if (!allBranches)
                {
                    int effectiveBranch = (branchId.HasValue && branchId.Value > 0)
                        ? branchId.Value
                        : User.GetOperatingBranchId();
                    if (effectiveBranch > 0)
                    {
                        query = query.Where(s => s.BranchID == effectiveBranch);
                    }
                }

                if (!string.IsNullOrWhiteSpace(search))
                {
                    var tokens = search.Trim()
                        .Split(new[] { ' ', '\t' }, StringSplitOptions.RemoveEmptyEntries)
                        .Take(5)
                        .ToArray();

                    foreach (var tok in tokens)
                    {
                        string t = tok;
                        string tokDigits = new string(t.Where(char.IsDigit).ToArray());
                        bool hasMinDigits = tokDigits.Length >= 3;

                        query = query.Where(s =>
                            s.AccountNo.Contains(t) ||
                            (hasMinDigits && s.AccountNo.Contains(tokDigits)) ||
                            (s.OldAccountNo != null && s.OldAccountNo.Contains(t)) ||
                            (s.LegacyAccountNumber != null && s.LegacyAccountNumber.Contains(t)) ||
                            (s.Customer != null && (
                                s.Customer.FirstName.Contains(t) ||
                                (s.Customer.MiddleName != null && s.Customer.MiddleName.Contains(t)) ||
                                s.Customer.LastName.Contains(t) ||
                                (s.Customer.FirstNameEng != null && s.Customer.FirstNameEng.Contains(t)) ||
                                (s.Customer.MiddleNameEng != null && s.Customer.MiddleNameEng.Contains(t)) ||
                                (s.Customer.LastNameEng != null && s.Customer.LastNameEng.Contains(t)) ||
                                (s.Customer.MobileNo != null && s.Customer.MobileNo.Contains(t)) ||
                                (s.Customer.CIFNo != null && s.Customer.CIFNo.Contains(t))
                            )) ||
                            s.JointHolders.Any(jh => jh.Customer != null && (
                                jh.Customer.FirstName.Contains(t) ||
                                jh.Customer.LastName.Contains(t) ||
                                (jh.Customer.CIFNo != null && jh.Customer.CIFNo.Contains(t))
                            ))
                        );
                    }
                }
            }

            string exactSearch = (search ?? string.Empty).Trim();
            if (!string.IsNullOrEmpty(exactSearch))
            {
                query = query
                    .OrderByDescending(s =>
                        s.AccountNo == exactSearch ||
                        s.LegacyAccountNumber == exactSearch ||
                        s.OldAccountNo == exactSearch ||
                        (s.Customer != null && s.Customer.CIFNo == exactSearch))
                    .ThenBy(s => s.AccountNo);
            }
            else
            {
                query = query.OrderBy(s => s.AccountNo);
            }

            var today = DateTime.Today;
            var allSchemes = await _context.SavingInterestSettings
                .AsNoTracking()
                .Include(s => s.SavingLiabilityLedger)
                .Include(s => s.Ledger)
                .OrderByDescending(s => s.EffectiveDate <= today)
                .ThenByDescending(s => s.EffectiveDate)
                .ThenByDescending(s => s.SettingID)
                .ToListAsync();

            var configuredSchemeLedgerIds = allSchemes
                .SelectMany(x => new[] { x.SavingLiabilityLedgerID ?? 0, x.LedgerID ?? 0 })
                .Where(id => id > 0)
                .ToHashSet();

            var rawAccounts = await query
                .Take(safeLimit)
                .AsSplitQuery()
                .Include(s => s.Customer)
                .Include(s => s.Branch)
                .Include(s => s.Ledger)
                .Include(s => s.SavingScheme)
                .Include(s => s.JointHolders)
                    .ThenInclude(jh => jh.Customer)
                .ToListAsync();

            Dictionary<int, SavingOpeningSnapshotRow>? lookupAsOfMap = null;
            if (sessionDate.HasValue && sessionCutoffEnd.HasValue && rawAccounts.Count > 0)
            {
                var cutoff = sessionCutoffEnd.Value;
                bool hasPostCutoffSav =
                    await _context.SavingTransactions.AsNoTracking().AnyAsync(t => t.TransactionDate > cutoff) ||
                    await _context.SavingAccountClosings.AsNoTracking().AnyAsync(c => c.ClosureDate > cutoff);
                if (hasPostCutoffSav)
                {
                    int? effBr = (!allBranches && branchId.HasValue && branchId.Value > 0) ? branchId.Value : (int?)null;
                    var snaps = await SavingOpeningQueryHelper.GetSnapshotsAsync(
                        _context, effBr, sessionDate.Value, new DateTime(2026, 3, 31), useAsOfSnapshot: true);
                    lookupAsOfMap = snaps.ToDictionary(x => x.SavingAccountID);
                }
            }

            var items = rawAccounts
                .Select(s =>
                {
                    if (lookupAsOfMap != null && lookupAsOfMap.TryGetValue(s.SavingAccountID, out var savSnap))
                    {
                        s.CurrentBalance = savSnap.OpeningBalance;
                        s.Status = savSnap.StatusAsOf;
                    }
                    return s;
                })
                .Where(s => !onlyActive || string.IsNullOrEmpty(s.Status) || s.Status == "Active")
                .Select(s =>
                {
                var matchedScheme = s.SavingScheme
                    ?? (s.SavingSchemeID.HasValue && s.SavingSchemeID.Value > 0
                        ? allSchemes.FirstOrDefault(x => x.SettingID == s.SavingSchemeID.Value)
                        : null)
                    ?? (s.LedgerID > 0
                        ? allSchemes.FirstOrDefault(x => x.SavingLiabilityLedgerID == s.LedgerID || x.LedgerID == s.LedgerID)
                        : null)
                    ?? allSchemes.FirstOrDefault(x => x.InterestRate == s.InterestRate)
                    ?? (allSchemes.Count == 1 ? allSchemes[0] : null);

                int? matchedSchemeLedgerId = matchedScheme?.SavingLiabilityLedgerID ?? matchedScheme?.LedgerID;
                string? matchedSchemeLedgerName = matchedScheme?.SavingLiabilityLedger?.LedgerName ?? matchedScheme?.Ledger?.LedgerName;
                bool isAccountLedgerInSchemes = s.LedgerID > 0 && (configuredSchemeLedgerIds.Count == 0 || configuredSchemeLedgerIds.Contains(s.LedgerID));
                int effectiveLedgerId = isAccountLedgerInSchemes ? s.LedgerID : (matchedSchemeLedgerId ?? s.LedgerID);
                string effectiveLedgerName = isAccountLedgerInSchemes
                    ? (s.Ledger != null ? s.Ledger.LedgerName : "बचत ठेव")
                    : (!string.IsNullOrWhiteSpace(matchedSchemeLedgerName)
                        ? matchedSchemeLedgerName
                        : (matchedScheme != null && !string.IsNullOrWhiteSpace(matchedScheme.SchemeName) ? matchedScheme.SchemeName : (s.Ledger != null ? s.Ledger.LedgerName : "बचत ठेव")));

                decimal effectiveMinBal = Helpers.SavingLedgerHelper.ResolveEffectiveMinimumBalance(s, matchedScheme);
                decimal availableBal = Math.Max(0m, s.CurrentBalance - s.LienAmount - effectiveMinBal);
                string displayLegacyNo = !string.IsNullOrWhiteSpace(s.LegacyAccountNumber)
                    ? s.LegacyAccountNumber.Trim()
                    : (!string.IsNullOrWhiteSpace(s.OldAccountNo) ? s.OldAccountNo.Trim() : "");

                return new
                {
                    s.SavingAccountID,
                    s.BranchID,
                    BranchName = s.Branch != null ? s.Branch.BranchName : "",
                    BranchCode = s.Branch != null ? s.Branch.BranchCode : "",
                    s.AccountNo,
                    FormattedAccountNo = LuhnHelper.Format14Digit(s.AccountNo),
                    s.OldAccountNo,
                    s.LegacyAccountNumber,
                    DisplayLegacyNo = displayLegacyNo,
                    SavingSchemeID = matchedScheme != null ? (int?)matchedScheme.SettingID : s.SavingSchemeID,
                    SchemeName = matchedScheme != null && !string.IsNullOrWhiteSpace(matchedScheme.SchemeName)
                        ? matchedScheme.SchemeName
                        : "सर्वसाधारण बचत ठेव",
                    s.AccountType,
                    s.CustomerID,
                    CIFNo = s.Customer != null ? (s.Customer.CIFNo ?? "") : "",
                    CustomerName = s.Customer != null
                        ? (s.Customer.FirstName + (string.IsNullOrWhiteSpace(s.Customer.MiddleName) ? "" : " " + s.Customer.MiddleName) + " " + s.Customer.LastName).Trim()
                        : "",
                    CustomerNameEng = s.Customer != null
                        ? (s.Customer.FirstNameEng + (string.IsNullOrWhiteSpace(s.Customer.MiddleNameEng) ? "" : " " + s.Customer.MiddleNameEng) + " " + s.Customer.LastNameEng).Trim()
                        : "",
                    MobileNo = s.Customer != null ? (s.Customer.MobileNo ?? "") : "",
                    LedgerID = effectiveLedgerId,
                    LedgerName = effectiveLedgerName,
                    s.CurrentBalance,
                    MinimumBalance = effectiveMinBal,
                    AvailableBalance = availableBal,
                    s.LienAmount,
                    s.InterestRate,
                    Status = string.IsNullOrWhiteSpace(s.Status) ? "Active" : s.Status,
                    JointHolders = s.JointHolders.Select(jh => new
                    {
                        jh.JointHolderID,
                        jh.CustomerID,
                        CIFNo = jh.Customer != null ? (jh.Customer.CIFNo ?? "") : "",
                        CustomerName = jh.Customer != null
                            ? (jh.Customer.FirstName + (string.IsNullOrWhiteSpace(jh.Customer.MiddleName) ? "" : " " + jh.Customer.MiddleName) + " " + jh.Customer.LastName).Trim()
                            : "",
                        MobileNo = jh.Customer != null ? (jh.Customer.MobileNo ?? "") : ""
                    }).ToList()
                };
            }).ToList();

            return Ok(items);
        }

        // GET: api/SavingAccounts/ByCustomer/5
        [HttpGet("ByCustomer/{customerId}")]
        public async Task<ActionResult<IEnumerable<object>>> GetSavingAccountsByCustomer(int customerId)
        {
            return await GetSavingAccountMasters(branchId: null, customerId: customerId);
        }

        // GET: api/SavingAccounts/5
        [HttpGet("{id}")]
        public async Task<ActionResult<object>> GetSavingAccountMaster(int id, [FromQuery] bool ignoreSessionCutoff = false)
        {
            var sessionDate = ignoreSessionCutoff ? (DateTime?)DateTime.Today : User.GetSessionBusinessDate(Request);
            var sessionCutoffEnd = ignoreSessionCutoff ? (DateTime?)Helpers.UserContextExtensions.ResolveRealTodayCutoffEnd() : User.ResolveSessionCutoffEnd(Request);

            var s = await _context.SavingAccountMasters
                .AsNoTracking()
                .Include(sa => sa.Customer)
                .Include(sa => sa.Branch)
                .Include(sa => sa.Ledger)
                .Include(sa => sa.SavingScheme)
                .Include(sa => sa.JointHolders)
                    .ThenInclude(jh => jh.Customer)
                .FirstOrDefaultAsync(m => m.SavingAccountID == id);

            if (s == null || (sessionCutoffEnd.HasValue && s.OpeningDate > sessionCutoffEnd.Value))
            {
                return NotFound();
            }

            if (sessionDate.HasValue && sessionCutoffEnd.HasValue)
            {
                var cutoff = sessionCutoffEnd.Value;
                bool hasPostCutoffSav =
                    await _context.SavingTransactions.AsNoTracking().AnyAsync(t => t.SavingAccountID == id && t.TransactionDate > cutoff) ||
                    await _context.SavingAccountClosings.AsNoTracking().AnyAsync(c => c.SavingAccountID == id && c.ClosureDate > cutoff);
                if (hasPostCutoffSav)
                {
                    var snaps = await SavingOpeningQueryHelper.GetSnapshotsAsync(
                        _context, s.BranchID, sessionDate.Value, new DateTime(2026, 3, 31), useAsOfSnapshot: true);
                    var savSnap = snaps.FirstOrDefault(x => x.SavingAccountID == id);
                    if (savSnap != null)
                    {
                        s.CurrentBalance = savSnap.OpeningBalance;
                        s.Status = savSnap.StatusAsOf;
                    }
                }
            }

            var matchedScheme = await Helpers.SavingLedgerHelper.ResolveSavingSchemeAsync(_context, s);
            await Helpers.SavingLedgerHelper.TryResolveSavingLiabilityLedgerIdAsync(_context, s);
            decimal effectiveMinBal = Helpers.SavingLedgerHelper.ResolveEffectiveMinimumBalance(s, matchedScheme);
            decimal availableBal = Math.Max(0m, s.CurrentBalance - s.LienAmount - effectiveMinBal);

            return new {
                s.SavingAccountID,
                s.BranchID,
                BranchName = s.Branch != null ? s.Branch.BranchName : "",
                BranchCode = s.Branch != null ? s.Branch.BranchCode : "",
                s.AccountNo,
                FormattedAccountNo = LuhnHelper.Format14Digit(s.AccountNo),
                PreviousAccountNo = s.OldAccountNo,
                SavingSchemeID = matchedScheme != null ? (int?)matchedScheme.SettingID : s.SavingSchemeID,
                SchemeName = matchedScheme != null && !string.IsNullOrWhiteSpace(matchedScheme.SchemeName)
                    ? matchedScheme.SchemeName
                    : "सर्वसाधारण बचत ठेव",
                s.CustomerID,
                CIFNo = s.Customer != null ? s.Customer.CIFNo : "",
                CustomerName = s.Customer != null 
                    ? $"{s.Customer.FirstName} {s.Customer.LastName}".Trim()
                    : "",
                CustomerNameEng = s.Customer != null 
                    ? $"{s.Customer.FirstNameEng} {s.Customer.LastNameEng}".Trim()
                    : "",
                MobileNo = s.Customer != null ? (s.Customer.MobileNo ?? "") : "",
                AadhaarNo = s.Customer != null ? (s.Customer.AadhaarNo ?? "") : "",
                PANNo = s.Customer != null ? (s.Customer.PANNo ?? "") : "",
                s.AccountType,
                s.OpeningDate,
                s.IsLegacyAccount,
                s.OldAccountNo,
                s.LegacyAccountNumber,
                s.LedgerID,
                LedgerName = s.Ledger?.LedgerName ?? "बचत ठेव",
                s.OpeningBalance,
                s.CurrentBalance,
                s.InterestRate,
                MinimumBalance = effectiveMinBal,
                AvailableBalance = availableBal,
                s.LienAmount,
                s.LienReason,
                s.Status,
                s.NomineeName,
                s.NomineeRelation,
                s.NomineeAddress,
                s.LastInterestPostingDate,
                s.LastInterestAmount,
                JointHolders = s.JointHolders.Select(jh => new {
                    jh.JointHolderID,
                    jh.CustomerID,
                    CIFNo = jh.Customer != null ? (jh.Customer.CIFNo ?? "") : "",
                    CustomerName = jh.Customer != null 
                        ? $"{jh.Customer.FirstName} {jh.Customer.LastName}".Trim() 
                        : "",
                    MobileNo = jh.Customer != null ? (jh.Customer.MobileNo ?? "") : ""
                }).ToList()
            };
        }

        // DTO for creating saving account with joint holders
        public class CreateSavingAccountDto
        {
            public int BranchID { get; set; } = 1;
            public string? AccountNo { get; set; }
            public int? CustomerID { get; set; }
            public string AccountType { get; set; } = "Personal";
            public DateTime OpeningDate { get; set; } = DateTime.Today;
            public bool IsLegacyAccount { get; set; } = false;
            public string? PreviousAccountNo { get; set; }
            public string? OldAccountNo { get; set; }
            public string? LegacyAccountNumber { get; set; }
            public int LedgerID { get; set; }
            public decimal OpeningBalance { get; set; } = 0;
            public string? InitialPaymentMode { get; set; } = "Cash";
            public int? BankLedgerID { get; set; }
            public decimal InterestRate { get; set; } = 0;
            public decimal? MinimumBalance { get; set; }
            public decimal LienAmount { get; set; } = 0;
            public string? LienReason { get; set; }
            public string Status { get; set; } = "Active";
            public string? NomineeName { get; set; }
            public string? NomineeRelation { get; set; }
            public string? NomineeAddress { get; set; }
            public int? SettingID { get; set; }
            public int? SavingSchemeID { get; set; }
            public DateTime? LastInterestPostingDate { get; set; }
            public decimal? LastInterestAmount { get; set; }
            public List<int>? JointHolderCustomerIDs { get; set; }
        }

        private async Task<(Customer? customer, string? errorMessage)> ResolveEntityAsync(int? customerId, int branchId)
        {
            if (!customerId.HasValue || customerId.Value <= 0)
            {
                return (null, "कृपया खातेदाराची (Customer) निवड करा.");
            }

            var customer = await _context.Customers.FindAsync(customerId.Value);
            if (customer == null)
            {
                return (null, "निवडलेला ग्राहक अस्तित्वात नाही.");
            }

            return (customer, null);
        }

        // POST: api/SavingAccounts
        [HttpPost]
        public async Task<ActionResult<object>> PostSavingAccountMaster([FromBody] CreateSavingAccountDto dto)
        {
            // Multi-branch Security: Enforce branch lock for non-HO users
            int userBranchId = User.GetOperatingBranchId();
            bool isHO = User.IsHeadOfficeAdmin();

            if (!isHO && userBranchId > 0)
            {
                dto.BranchID = userBranchId;
            }

            var branch = await _context.Branches.FindAsync(dto.BranchID);
            if (branch == null) return BadRequest("निवडलेली शाखा सापडली नाही.");

            int? targetSchemeId = dto.SavingSchemeID ?? dto.SettingID;
            int targetLedgerId = await Helpers.SavingLedgerHelper.TryResolveSavingLiabilityLedgerIdAsync(
                _context,
                explicitLedgerId: dto.LedgerID > 0 ? dto.LedgerID : null,
                explicitSchemeId: targetSchemeId);
            if (targetLedgerId <= 0)
            {
                return BadRequest(Helpers.SavingLedgerHelper.GetMissingMappingErrorMessage());
            }

            var matchedScheme = await Helpers.SavingLedgerHelper.ResolveSavingSchemeAsync(
                _context,
                explicitSchemeId: targetSchemeId,
                explicitLedgerId: targetLedgerId);

            if ((!targetSchemeId.HasValue || targetSchemeId.Value <= 0) && matchedScheme != null)
            {
                targetSchemeId = matchedScheme.SettingID;
            }

            if (matchedScheme != null && matchedScheme.BranchID.HasValue && matchedScheme.BranchID.Value > 0 && matchedScheme.BranchID.Value != dto.BranchID)
            {
                return BadRequest(new { message = $"निवडलेली बचत योजना '{matchedScheme.SchemeName}' फक्त विशिष्ट शाखेसाठी (शाखा क्र. {matchedScheme.BranchID.Value}) मर्यादित आहे — शाखा क्र. {dto.BranchID} साठी वापरता येत नाही." });
            }

            // Auto-sync interest rate from active SavingInterestSetting if interest rate is not provided
            if (dto.InterestRate <= 0)
            {
                if (matchedScheme != null && matchedScheme.InterestRate > 0)
                {
                    dto.InterestRate = matchedScheme.InterestRate;
                }
                else
                {
                    dto.InterestRate = 4.0m;
                }
            }

            decimal resolvedMinBalance = dto.MinimumBalance.HasValue
                ? Math.Max(0m, dto.MinimumBalance.Value)
                : Math.Max(0m, matchedScheme?.MinimumBalance ?? 0m);

            var (customer, errorMsg) = await ResolveEntityAsync(dto.CustomerID, dto.BranchID);
            if (!string.IsNullOrEmpty(errorMsg) || customer == null)
            {
                return BadRequest(errorMsg ?? "कृपया खातेदाराची (Customer) निवड करा.");
            }

            if (customer.Status != "Active")
            {
                return BadRequest($"या खातेदाराचे स्टेटस '{customer.Status}' असल्यामुळे नवीन बचत खाते उघडता येत नाही. केवळ सक्रिय (Active) खातेदारांचेच खाते उघडता येते.");
            }

            int schemeCodeNum = 101;
            if (targetSchemeId.HasValue && targetSchemeId.Value > 0)
            {
                var scheme = await _context.SavingInterestSettings.FindAsync(targetSchemeId.Value);
                if (scheme != null && !string.IsNullOrWhiteSpace(scheme.SchemeCode))
                {
                    var sDigits = new string(scheme.SchemeCode.Where(char.IsDigit).ToArray());
                    if (!string.IsNullOrEmpty(sDigits) && int.TryParse(sDigits, out int parsedScheme) && parsedScheme > 0)
                    {
                        schemeCodeNum = parsedScheme;
                    }
                }
            }

            string? previewLegacyNo = !string.IsNullOrWhiteSpace(dto.LegacyAccountNumber)
                ? dto.LegacyAccountNumber.Trim()
                : (!string.IsNullOrWhiteSpace(dto.OldAccountNo) ? dto.OldAccountNo.Trim() : dto.PreviousAccountNo?.Trim());
            bool willBeLegacyAccount = dto.IsLegacyAccount || !string.IsNullOrWhiteSpace(previewLegacyNo);

            int validatedInitialBankLedgerId = 0;
            if (dto.OpeningBalance > 0 && !willBeLegacyAccount && !string.IsNullOrWhiteSpace(dto.InitialPaymentMode) && !string.Equals(dto.InitialPaymentMode.Trim(), "Cash", StringComparison.OrdinalIgnoreCase) && !BankLedgerHelper.IsBankPaymentMode(dto.InitialPaymentMode))
            {
                return BadRequest($"अवैध आरंभिक पेमेंट पद्धत '{dto.InitialPaymentMode}'. कृपया रोख (Cash) किंवा बँक (Bank) निवडा.");
            }
            if (dto.OpeningBalance > 0 && !willBeLegacyAccount && BankLedgerHelper.IsBankPaymentMode(dto.InitialPaymentMode))
            {
                var bankCheck = await BankLedgerHelper.ValidateBankLedgerAsync(_context, dto.BankLedgerID);
                if (!bankCheck.IsValid)
                {
                    return BadRequest(bankCheck.ErrorMessage);
                }
                validatedInitialBankLedgerId = bankCheck.LedgerId;
            }

            // Determine account number: Custom (editable) or auto-generated CBS
            string finalAccountNo;
            if (!string.IsNullOrWhiteSpace(dto.AccountNo) && dto.AccountNo != "AUTO")
            {
                finalAccountNo = dto.AccountNo.Trim();
                bool exists = await _context.SavingAccountMasters.AnyAsync(s => s.AccountNo == finalAccountNo);
                if (exists)
                {
                    return BadRequest($"बचत खाते क्रमांक '{finalAccountNo}' आधीच अस्तित्वात आहे. कृपया दुसरा खाते क्रमांक निवडा.");
                }

                // Sync sequence tracking if 14-digit CBS format
                var digitsOnly = new string(finalAccountNo.Where(char.IsDigit).ToArray());
                if (digitsOnly.Length == 14)
                {
                    string seqPart = digitsOnly.Substring(6, 7);
                    if (int.TryParse(seqPart, out int sVal) && sVal > 0)
                    {
                        var seq = await _context.SavingAccountSequences
                            .FirstOrDefaultAsync(s => s.BranchID == dto.BranchID && s.SchemeCodeNumeric == schemeCodeNum);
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
                            _context.SavingAccountSequences.Add(new SavingAccountSequence
                            {
                                BranchID = dto.BranchID,
                                SchemeCodeNumeric = schemeCodeNum,
                                LastSequenceNumber = sVal,
                                UpdatedOn = DateTime.UtcNow
                            });
                            await _context.SaveChangesAsync();
                        }
                    }
                }
            }
            else
            {
                finalAccountNo = await GenerateNextSavingAccountNo(dto.BranchID, targetSchemeId, incrementSequence: true);
            }

            string? legacyNo = !string.IsNullOrWhiteSpace(dto.LegacyAccountNumber) 
                ? dto.LegacyAccountNumber.Trim() 
                : (!string.IsNullOrWhiteSpace(dto.OldAccountNo) ? dto.OldAccountNo.Trim() : dto.PreviousAccountNo?.Trim());

            int? resolvedSavingSchemeId = matchedScheme?.SettingID ?? targetSchemeId;

            if (!string.IsNullOrWhiteSpace(legacyNo))
            {
                bool legacyExists = await _context.SavingAccountMasters.AnyAsync(s =>
                    s.BranchID == dto.BranchID &&
                    (resolvedSavingSchemeId.HasValue
                        ? (s.SavingSchemeID == resolvedSavingSchemeId.Value || (s.SavingSchemeID == null && s.LedgerID == targetLedgerId))
                        : s.LedgerID == targetLedgerId) &&
                    ((s.LegacyAccountNumber != null && s.LegacyAccountNumber.Trim() == legacyNo) ||
                     (s.OldAccountNo != null && s.OldAccountNo.Trim() == legacyNo)));
                if (legacyExists)
                {
                    return BadRequest($"जुना बचत खाते क्रमांक '{legacyNo}' या बचत योजनेत आधीच अस्तित्वात आहे.");
                }
            }

            var savingAccount = new SavingAccountMaster
            {
                BranchID = dto.BranchID,
                AccountNo = finalAccountNo,
                SavingSchemeID = resolvedSavingSchemeId,
                CustomerID = customer.CustomerID,
                AccountType = dto.AccountType,
                OpeningDate = dto.OpeningDate,
                IsLegacyAccount = dto.IsLegacyAccount,
                OldAccountNo = legacyNo,
                LegacyAccountNumber = legacyNo,
                LedgerID = targetLedgerId,
                OpeningBalance = dto.OpeningBalance,
                CurrentBalance = dto.OpeningBalance,
                InterestRate = dto.InterestRate,
                MinimumBalance = resolvedMinBalance,
                LienAmount = dto.LienAmount,
                LienReason = dto.LienReason,
                Status = dto.Status,
                NomineeName = dto.NomineeName,
                NomineeRelation = dto.NomineeRelation,
                NomineeAddress = dto.NomineeAddress,
                LastInterestPostingDate = dto.LastInterestPostingDate,
                LastInterestAmount = dto.LastInterestAmount,
                CreatedOn = DateTime.Now
            };

            _context.SavingAccountMasters.Add(savingAccount);
            await _context.SaveChangesAsync();

            // Add Joint Holders with Customer
            if (dto.AccountType == "Joint" && dto.JointHolderCustomerIDs != null && dto.JointHolderCustomerIDs.Count > 0)
            {
                var rawIds = dto.JointHolderCustomerIDs
                    .Where(id => id > 0 && id != customer.CustomerID)
                    .Distinct()
                    .ToList();

                if (rawIds.Count > 0)
                {
                    foreach (var id in rawIds)
                    {
                        var jhCust = await _context.Customers.FindAsync(id);
                        if (jhCust != null)
                        {
                            var jointHolder = new SavingAccountJointHolder
                            {
                                SavingAccountID = savingAccount.SavingAccountID,
                                CustomerID = jhCust.CustomerID,
                                CreatedOn = DateTime.Now
                            };
                            _context.SavingAccountJointHolders.Add(jointHolder);
                        }
                    }
                    await _context.SaveChangesAsync();
                }
            }

            // Generate Cash Receipt Voucher and Transaction for standard new Account opening
            if (savingAccount.OpeningBalance > 0 && !savingAccount.IsLegacyAccount)
            {
                // 1. Resolve Branch-Specific Cash Ledger
                bool isBankInitialDeposit = BankLedgerHelper.IsBankPaymentMode(dto.InitialPaymentMode);
                int cashLedgerId = isBankInitialDeposit
                    ? validatedInitialBankLedgerId
                    : await Helpers.CashLedgerHelper.GetCashLedgerIdAsync(_context, savingAccount.BranchID, "SAVINGS");

                // 2. Generate Receipt Voucher
                var todayStr = DateTime.Now.ToString("yyyyMMdd");
                var lastVoucher = await _context.Vouchers.OrderByDescending(v => v.VoucherID).FirstOrDefaultAsync();
                int nextVchSeq = (lastVoucher?.VoucherID ?? 0) + 1;

                var voucher = new Voucher
                {
                    BranchID = savingAccount.BranchID,
                    VoucherNo = $"VCH-SAV-OPN-{todayStr}-{nextVchSeq:D4}",
                    VoucherDate = savingAccount.OpeningDate,
                    VoucherType = "Receipt",
                    TotalAmount = savingAccount.OpeningBalance,
                    Narration = $"नवीन बचत खाते उघडणे - आरंभिक {(isBankInitialDeposit ? "बँक ट्रान्सफर" : "रोख")} ठेव जमा (खाते क्र.: {savingAccount.AccountNo})",
                    CreatedBy = savingAccount.CreatedBy,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = cashLedgerId, DrCr = "Dr", Amount = savingAccount.OpeningBalance, CustomerID = savingAccount.CustomerID },
                        new VoucherDetail { LedgerID = savingAccount.LedgerID, DrCr = "Cr", Amount = savingAccount.OpeningBalance, CustomerID = savingAccount.CustomerID }
                    }
                };
                _context.Vouchers.Add(voucher);
                await _context.SaveChangesAsync();

                // 3. Add Saving Transaction linked to Voucher
                var txn = new SavingTransaction
                {
                    SavingAccountID = savingAccount.SavingAccountID,
                    CustomerID = savingAccount.CustomerID,
                    BranchID = savingAccount.BranchID,
                    TransactionDate = savingAccount.OpeningDate,
                    TransactionType = "Deposit",
                    PaymentMode = (!savingAccount.IsLegacyAccount && BankLedgerHelper.IsBankPaymentMode(dto.InitialPaymentMode)) ? "Bank" : "Cash",
                    Amount = savingAccount.OpeningBalance,
                    BalanceAfterTxn = savingAccount.OpeningBalance,
                    Narration = $"Opening Balance (Voucher: {voucher.VoucherNo})",
                    VoucherNo = voucher.VoucherNo,
                    CreatedBy = savingAccount.CreatedBy,
                    CreatedOn = DateTime.Now
                };
                _context.SavingTransactions.Add(txn);
                await _context.SaveChangesAsync();
            }

            return CreatedAtAction("GetSavingAccountMaster", new { id = savingAccount.SavingAccountID }, new { savingAccount.SavingAccountID, savingAccount.AccountNo });
        }

        // POST: api/SavingAccounts/Migrate
        [HttpPost("Migrate")]
        [MigrationLockFilter]
        public async Task<ActionResult<object>> MigrateSavingAccountMaster([FromBody] CreateSavingAccountDto dto)
        {
            string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
            if (lockError != null) return Conflict(new { message = lockError });

            if (User?.Identity?.IsAuthenticated == true && !User.IsHeadOfficeAdmin())
            {
                int callerBranchId = User.GetOperatingBranchId();
                if (dto.BranchID > 0 && dto.BranchID != callerBranchId)
                {
                    return StatusCode(403, new { message = "तुम्ही फक्त स्वतःच्याच शाखेची बचत आरंभिक शिल्लक भरू शकता." });
                }
                dto.BranchID = callerBranchId;
            }

            var branch = await _context.Branches.FindAsync(dto.BranchID);
            if (branch == null) return BadRequest(new { message = "निवडलेली शाखा सापडली नाही." });

            var (customer, errorMsg) = await ResolveEntityAsync(dto.CustomerID, dto.BranchID);
            if (!string.IsNullOrEmpty(errorMsg) || customer == null)
            {
                return BadRequest(new { message = errorMsg ?? "कृपया वैध खातेदाराची निवड करा." });
            }

            if (User?.Identity?.IsAuthenticated == true && !User.IsHeadOfficeAdmin())
            {
                int callerBranchId = User.GetOperatingBranchId();
                if (customer.BranchID > 0 && customer.BranchID != callerBranchId)
                {
                    return StatusCode(403, new { message = "निवडलेला खातेदार दुसऱ्या शाखेचा आहे. फक्त स्वतःच्या शाखेतील खातेदाराची शिल्लक भरा." });
                }
            }

            int? targetSchemeId = dto.SavingSchemeID ?? dto.SettingID;
            int targetLedgerId = await Helpers.SavingLedgerHelper.TryResolveSavingLiabilityLedgerIdAsync(
                _context,
                explicitLedgerId: dto.LedgerID > 0 ? dto.LedgerID : null,
                explicitSchemeId: targetSchemeId);
            if (targetLedgerId <= 0)
            {
                return BadRequest(new { message = Helpers.SavingLedgerHelper.GetMissingMappingErrorMessage() });
            }

            var matchedMigrateScheme = await Helpers.SavingLedgerHelper.ResolveSavingSchemeAsync(
                _context,
                explicitSchemeId: targetSchemeId,
                explicitLedgerId: targetLedgerId);

            if (matchedMigrateScheme != null && matchedMigrateScheme.BranchID.HasValue && matchedMigrateScheme.BranchID.Value > 0 && matchedMigrateScheme.BranchID.Value != dto.BranchID)
            {
                return BadRequest(new { message = $"निवडलेली बचत योजना '{matchedMigrateScheme.SchemeName}' फक्त विशिष्ट शाखेसाठी (शाखा क्र. {matchedMigrateScheme.BranchID.Value}) मर्यादित आहे — शाखा क्र. {dto.BranchID} साठी वापरता येत नाही." });
            }

            if ((!targetSchemeId.HasValue || targetSchemeId.Value <= 0) && matchedMigrateScheme != null)
            {
                targetSchemeId = matchedMigrateScheme.SettingID;
            }

            if (dto.InterestRate <= 0 && matchedMigrateScheme != null && matchedMigrateScheme.InterestRate > 0)
            {
                dto.InterestRate = matchedMigrateScheme.InterestRate;
            }

            decimal resolvedMigrateMinBal = dto.MinimumBalance.HasValue
                ? Math.Max(0m, dto.MinimumBalance.Value)
                : Math.Max(0m, matchedMigrateScheme?.MinimumBalance ?? 0m);

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                string generatedAccountNo = await GenerateNextSavingAccountNo(dto.BranchID, targetSchemeId, incrementSequence: true);

                var savingAccount = new SavingAccountMaster
                {
                    BranchID = dto.BranchID,
                    AccountNo = generatedAccountNo,
                    SavingSchemeID = matchedMigrateScheme?.SettingID ?? targetSchemeId,
                    CustomerID = customer.CustomerID,
                    AccountType = string.IsNullOrWhiteSpace(dto.AccountType) ? "Personal" : dto.AccountType,
                    OpeningDate = dto.OpeningDate != default ? dto.OpeningDate : DateTime.Today,
                    IsLegacyAccount = true,
                    OldAccountNo = dto.OldAccountNo ?? dto.PreviousAccountNo ?? dto.LegacyAccountNumber,
                    LegacyAccountNumber = dto.OldAccountNo ?? dto.PreviousAccountNo ?? dto.LegacyAccountNumber,
                    LedgerID = targetLedgerId,
                    OpeningBalance = dto.OpeningBalance,
                    CurrentBalance = dto.OpeningBalance,
                    InterestRate = dto.InterestRate,
                    MinimumBalance = resolvedMigrateMinBal,
                    LienAmount = dto.LienAmount,
                    LienReason = dto.LienReason,
                    Status = string.IsNullOrWhiteSpace(dto.Status) ? "Active" : dto.Status,
                    NomineeName = dto.NomineeName,
                    NomineeRelation = dto.NomineeRelation,
                    NomineeAddress = dto.NomineeAddress,
                    LastInterestPostingDate = dto.LastInterestPostingDate,
                    LastInterestAmount = dto.LastInterestAmount,
                    CreatedOn = DateTime.Now
                };

                _context.SavingAccountMasters.Add(savingAccount);
                await _context.SaveChangesAsync();

                // Add Joint Holders for Migrated Joint Saving Account
                if (dto.AccountType == "Joint" && dto.JointHolderCustomerIDs != null && dto.JointHolderCustomerIDs.Count > 0)
                {
                    var rawIds = dto.JointHolderCustomerIDs
                        .Where(id => id > 0 && id != customer.CustomerID)
                        .Distinct()
                        .ToList();

                    if (rawIds.Count > 0)
                    {
                        foreach (var id in rawIds)
                        {
                            var jhCust = await _context.Customers.FindAsync(id);
                            if (jhCust != null)
                            {
                                var jointHolder = new SavingAccountJointHolder
                                {
                                    SavingAccountID = savingAccount.SavingAccountID,
                                    CustomerID = jhCust.CustomerID,
                                    CreatedOn = DateTime.Now
                                };
                                _context.SavingAccountJointHolders.Add(jointHolder);
                            }
                        }
                        await _context.SaveChangesAsync();
                    }
                }

                // Update Branch Ledger Opening Balance
                await Helpers.BranchLedgerBalanceHelper.AdjustBranchLedgerOpeningDeltaAsync(
                    _context,
                    savingAccount.BranchID > 0 ? savingAccount.BranchID : 1,
                    savingAccount.LedgerID,
                    savingAccount.OpeningBalance,
                    "Cr",
                    "बचत ठेव सुरुवातीची शिल्लक");
                await _context.SaveChangesAsync();

                // Audit in CustomerOpeningBalances
                var custOb = new CustomerOpeningBalance
                {
                    CustomerID = customer.CustomerID,
                    LedgerID = savingAccount.LedgerID,
                    Amount = savingAccount.OpeningBalance,
                    BalanceType = "Cr",
                    SourceModule = "Saving",
                    CreatedBy = savingAccount.CreatedBy,
                    CreatedOn = DateTime.Now
                };
                _context.CustomerOpeningBalances.Add(custOb);

                // Initial Saving Transaction (Deposit)
                var txn = new SavingTransaction
                {
                    SavingAccountID = savingAccount.SavingAccountID,
                    CustomerID = customer.CustomerID,
                    BranchID = savingAccount.BranchID,
                    TransactionDate = savingAccount.OpeningDate,
                    TransactionType = "Deposit",
                    PaymentMode = (!savingAccount.IsLegacyAccount && BankLedgerHelper.IsBankPaymentMode(dto.InitialPaymentMode)) ? "Bank" : "Cash",
                    Amount = savingAccount.OpeningBalance,
                    BalanceAfterTxn = savingAccount.OpeningBalance,
                    Narration = "Opening Balance",
                    CreatedBy = savingAccount.CreatedBy,
                    CreatedOn = DateTime.Now
                };
                _context.SavingTransactions.Add(txn);
                await _context.SaveChangesAsync();

                await transaction.CommitAsync();

                return Ok(new 
                { 
                    savingAccountID = savingAccount.SavingAccountID, 
                    accountNo = savingAccount.AccountNo,
                    customerID = savingAccount.CustomerID,
                    message = "बचत खाते स्थलांतर यशस्वी झाले!" 
                });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, new 
                { 
                    message = "बचत खाते सुरुवातीची शिल्लक सेव्ह करताना तांत्रिक त्रुटी आली.",
                    detail = ex.Message,
                    innerDetail = ex.InnerException?.Message
                });
            }
        }

        public class BulkSavingOpeningRowDto
        {
            public int RowIndex { get; set; }
            public int BranchID { get; set; }
            public int CustomerID { get; set; }
            public int? SavingSchemeID { get; set; }
            public int? SettingID { get; set; }
            public int LedgerID { get; set; }
            public string? OldAccountNo { get; set; }
            public string AccountType { get; set; } = "Personal";
            public DateTime OpeningDate { get; set; } = DateTime.Today;
            public decimal OpeningBalance { get; set; } = 0;
            public decimal InterestRate { get; set; } = 0;
            public decimal? MinimumBalance { get; set; }
            public DateTime? LastInterestPostingDate { get; set; }
            public string Status { get; set; } = "Active";
            public string? NomineeName { get; set; }
            public string? NomineeRelation { get; set; }
            public string? NomineeAddress { get; set; }
        }

        public class BulkSavingOpeningRequest
        {
            public int? DefaultBranchID { get; set; }
            public bool SaveValidOnly { get; set; } = false;
            public List<BulkSavingOpeningRowDto> Items { get; set; } = new();
        }

        // POST: api/SavingAccounts/BulkMigrate
        [HttpPost("BulkMigrate")]
        [MigrationLockFilter]
        public async Task<ActionResult<object>> BulkMigrateSavingAccounts([FromBody] BulkSavingOpeningRequest request)
        {
            string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
            if (lockError != null) return Conflict(new { message = lockError });

            if (request == null || request.Items == null || request.Items.Count == 0)
            {
                return BadRequest(new { message = "इम्पोर्ट करण्यासाठी एकही बचत खाते नोंद प्राप्त झाली नाही." });
            }

            bool isHoAdmin = User?.Identity?.IsAuthenticated == true ? User.IsHeadOfficeAdmin() : true;
            int operatingBranchId = User?.Identity?.IsAuthenticated == true
                ? User.ResolveBranchId(request.DefaultBranchID)
                : (request.DefaultBranchID.HasValue && request.DefaultBranchID.Value > 0 ? request.DefaultBranchID.Value : 1);

            var activeBranches = await _context.Branches.AsNoTracking()
                .Where(b => b.IsActive)
                .ToDictionaryAsync(b => b.BranchID, b => b);

            var customerIds = request.Items.Where(x => x.CustomerID > 0).Select(x => x.CustomerID).Distinct().ToList();
            var existingCustomers = await _context.Customers.AsNoTracking()
                .Where(c => customerIds.Contains(c.CustomerID) && !c.IsDeleted)
                .ToDictionaryAsync(c => c.CustomerID, c => c);

            var existingOldAccountPairs = await _context.SavingAccountMasters.AsNoTracking()
                .Where(s => s.OldAccountNo != null && s.OldAccountNo != "")
                .Select(s => new { s.BranchID, OldNo = s.OldAccountNo! })
                .ToListAsync();
            var existingOldKeySet = existingOldAccountPairs
                .Select(x => $"{x.BranchID}::{x.OldNo.Trim().ToUpperInvariant()}")
                .ToHashSet(StringComparer.OrdinalIgnoreCase);

            var batchOldKeySet = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var rowErrors = new List<object>();
            var validRows = new List<(BulkSavingOpeningRowDto Dto, int BranchId, int? SchemeId, int LedgerId, decimal Rate, decimal MinBal)>();

            for (int i = 0; i < request.Items.Count; i++)
            {
                var item = request.Items[i];
                int rowNo = item.RowIndex > 0 ? item.RowIndex : (i + 1);
                var errs = new List<string>();

                int rowBranchId = isHoAdmin && item.BranchID > 0 ? item.BranchID : operatingBranchId;
                if (!isHoAdmin && item.BranchID > 0 && item.BranchID != operatingBranchId)
                {
                    errs.Add($"दुसऱ्या शाखेचा (BranchID: {item.BranchID}) डेटा अपलोड करण्याची परवानगी नाही.");
                }
                else if (activeBranches.Count > 0 && !activeBranches.ContainsKey(rowBranchId))
                {
                    errs.Add($"अवैध किंवा निष्क्रिय शाखा क्र. ({rowBranchId}).");
                }

                if (item.CustomerID <= 0 || !existingCustomers.ContainsKey(item.CustomerID))
                {
                    errs.Add("वैध खातेदार (Customer / CIF) सापडला नाही.");
                }

                if (item.OpeningBalance < 0)
                {
                    errs.Add("सुरुवातीची शिल्लक ऋणात्मक (Negative) असू शकत नाही.");
                }

                string? cleanOldNo = string.IsNullOrWhiteSpace(item.OldAccountNo) ? null : item.OldAccountNo.Trim();
                if (cleanOldNo != null)
                {
                    string oldKey = $"{rowBranchId}::{cleanOldNo.ToUpperInvariant()}";
                    if (existingOldKeySet.Contains(oldKey))
                    {
                        errs.Add($"जुने बचत खाते क्र. '{cleanOldNo}' या शाखेत आधीच नोंदवलेले आहे.");
                    }
                    else if (!batchOldKeySet.Add(oldKey))
                    {
                        errs.Add($"जुने बचत खाते क्र. '{cleanOldNo}' या एक्सेल फाइलमध्ये एकापेक्षा जास्त वेळा आले आहे.");
                    }
                }

                int? targetSchemeId = item.SavingSchemeID ?? item.SettingID;
                int targetLedgerId = await Helpers.SavingLedgerHelper.TryResolveSavingLiabilityLedgerIdAsync(
                    _context,
                    explicitLedgerId: item.LedgerID > 0 ? item.LedgerID : null,
                    explicitSchemeId: targetSchemeId);
                if (targetSchemeId.HasValue && targetSchemeId.Value > 0)
                {
                    var rowSchemeObj = await _context.SavingInterestSettings.AsNoTracking().FirstOrDefaultAsync(s => s.SettingID == targetSchemeId.Value);
                    if (rowSchemeObj != null && rowSchemeObj.BranchID.HasValue && rowSchemeObj.BranchID.Value > 0 && rowSchemeObj.BranchID.Value != rowBranchId)
                    {
                        errs.Add($"निवडलेली बचत योजना '{rowSchemeObj.SchemeName}' फक्त विशिष्ट शाखेसाठी मर्यादित आहे — शाखा क्र. {rowBranchId} साठी वापरता येत नाही.");
                    }
                }
                if (targetLedgerId <= 0)
                {
                    errs.Add(Helpers.SavingLedgerHelper.GetMissingMappingErrorMessage());
                }

                var matchedScheme = targetLedgerId > 0
                    ? await Helpers.SavingLedgerHelper.ResolveSavingSchemeAsync(
                        _context,
                        explicitSchemeId: targetSchemeId,
                        explicitLedgerId: targetLedgerId)
                    : null;

                if ((!targetSchemeId.HasValue || targetSchemeId.Value <= 0) && matchedScheme != null)
                {
                    targetSchemeId = matchedScheme.SettingID;
                }

                decimal effRate = item.InterestRate > 0
                    ? item.InterestRate
                    : (matchedScheme?.InterestRate ?? 0m);
                decimal effMinBal = item.MinimumBalance.HasValue
                    ? Math.Max(0m, item.MinimumBalance.Value)
                    : Math.Max(0m, matchedScheme?.MinimumBalance ?? 0m);

                if (errs.Count > 0)
                {
                    rowErrors.Add(new { rowIndex = rowNo, errors = errs });
                }
                else
                {
                    validRows.Add((item, rowBranchId, matchedScheme?.SettingID ?? targetSchemeId, targetLedgerId, effRate, effMinBal));
                }
            }

            if (rowErrors.Count > 0 && !request.SaveValidOnly)
            {
                return BadRequest(new
                {
                    message = $"एकूण {rowErrors.Count} ओळींमध्ये त्रुटी आहेत. कृपया त्या दुरुस्त करून पुन्हा प्रयत्न करा.",
                    rowErrors
                });
            }

            if (validRows.Count == 0)
            {
                return BadRequest(new
                {
                    message = "इम्पोर्ट करण्यासाठी एकही वैध बचत खाते नोंद सापडली नाही.",
                    rowErrors
                });
            }

            Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction? transaction = null;
            if (_context.Database.IsRelational())
            {
                transaction = await _context.Database.BeginTransactionAsync();
            }

            try
            {
                var createdAccounts = new List<object>(validRows.Count);
                var ledgerDeltas = new Dictionary<(int BranchId, int LedgerId), decimal>();
                var branchSummary = new Dictionary<int, (int Count, decimal TotalBalance)>();
                int userId = User?.Identity?.IsAuthenticated == true ? User.GetUserId() : 1;
                string username = User?.Identity?.IsAuthenticated == true ? User.GetUsername() : "System";

                foreach (var entry in validRows)
                {
                    var dto = entry.Dto;
                    string generatedAccountNo = await GenerateNextSavingAccountNo(entry.BranchId, entry.SchemeId, incrementSequence: true);
                    string? cleanOldNo = string.IsNullOrWhiteSpace(dto.OldAccountNo) ? null : dto.OldAccountNo.Trim();
                    string normType = string.IsNullOrWhiteSpace(dto.AccountType) ? "Personal" : dto.AccountType.Trim();
                    string normStatus = string.IsNullOrWhiteSpace(dto.Status) ? "Active" : dto.Status.Trim();
                    DateTime effOpenDate = dto.OpeningDate != default ? dto.OpeningDate : DateTime.Today;

                    var savingAccount = new SavingAccountMaster
                    {
                        BranchID = entry.BranchId,
                        AccountNo = generatedAccountNo,
                        SavingSchemeID = entry.SchemeId,
                        CustomerID = dto.CustomerID,
                        AccountType = normType,
                        OpeningDate = effOpenDate,
                        IsLegacyAccount = true,
                        OldAccountNo = cleanOldNo,
                        LegacyAccountNumber = cleanOldNo,
                        LedgerID = entry.LedgerId,
                        OpeningBalance = dto.OpeningBalance,
                        CurrentBalance = dto.OpeningBalance,
                        InterestRate = entry.Rate,
                        MinimumBalance = entry.MinBal,
                        Status = normStatus,
                        NomineeName = string.IsNullOrWhiteSpace(dto.NomineeName) ? null : dto.NomineeName.Trim(),
                        NomineeRelation = string.IsNullOrWhiteSpace(dto.NomineeRelation) ? null : dto.NomineeRelation.Trim(),
                        NomineeAddress = string.IsNullOrWhiteSpace(dto.NomineeAddress) ? null : dto.NomineeAddress.Trim(),
                        LastInterestPostingDate = dto.LastInterestPostingDate,
                        CreatedBy = userId,
                        CreatedOn = DateTime.Now
                    };

                    _context.SavingAccountMasters.Add(savingAccount);
                    await _context.SaveChangesAsync();

                    _context.CustomerOpeningBalances.Add(new CustomerOpeningBalance
                    {
                        CustomerID = dto.CustomerID,
                        LedgerID = entry.LedgerId,
                        Amount = dto.OpeningBalance,
                        BalanceType = "Cr",
                        SourceModule = "Saving",
                        CreatedBy = userId,
                        CreatedOn = DateTime.Now
                    });

                    _context.SavingTransactions.Add(new SavingTransaction
                    {
                        SavingAccountID = savingAccount.SavingAccountID,
                        CustomerID = dto.CustomerID,
                        BranchID = entry.BranchId,
                        TransactionDate = effOpenDate,
                        TransactionType = "Deposit",
                        PaymentMode = "Cash",
                        Amount = dto.OpeningBalance,
                        BalanceAfterTxn = dto.OpeningBalance,
                        Narration = "Opening Balance",
                        CreatedBy = userId,
                        CreatedOn = DateTime.Now
                    });

                    var deltaKey = (entry.BranchId, entry.LedgerId);
                    ledgerDeltas[deltaKey] = ledgerDeltas.TryGetValue(deltaKey, out var prevAmt)
                        ? prevAmt + dto.OpeningBalance
                        : dto.OpeningBalance;

                    if (branchSummary.TryGetValue(entry.BranchId, out var bs))
                        branchSummary[entry.BranchId] = (bs.Count + 1, bs.TotalBalance + dto.OpeningBalance);
                    else
                        branchSummary[entry.BranchId] = (1, dto.OpeningBalance);

                    createdAccounts.Add(new
                    {
                        savingAccountID = savingAccount.SavingAccountID,
                        accountNo = savingAccount.AccountNo,
                        branchID = savingAccount.BranchID,
                        customerID = savingAccount.CustomerID,
                        openingBalance = savingAccount.OpeningBalance
                    });
                }

                await _context.SaveChangesAsync();

                // Update Branch Ledger Opening Balances per (BranchID, LedgerID)
                foreach (var kv in ledgerDeltas)
                {
                    if (kv.Value > 0)
                    {
                        await Helpers.BranchLedgerBalanceHelper.AdjustBranchLedgerOpeningDeltaAsync(
                            _context,
                            kv.Key.BranchId > 0 ? kv.Key.BranchId : 1,
                            kv.Key.LedgerId,
                            kv.Value,
                            "Cr",
                            "बचत ठेव सुरुवातीची शिल्लक (बल्क एक्सेल इम्पोर्ट)");
                    }
                }

                string branchSummaryText = string.Join(", ", branchSummary
                    .OrderBy(kv => kv.Key)
                    .Select(kv =>
                    {
                        string bName = activeBranches.TryGetValue(kv.Key, out var b) ? b.BranchName : $"शाखा #{kv.Key}";
                        return $"{bName}: {kv.Value.Count} खाती (₹{kv.Value.TotalBalance:N2})";
                    }));

                _context.AuditLogs.Add(new AuditLog
                {
                    UserID = userId,
                    Username = username,
                    Action = "SAVING_OPENING_BULK_MIGRATE",
                    EntityName = "SavingAccountMaster",
                    EntityID = $"BATCH-{DateTime.Now:yyyyMMddHHmmss}",
                    Timestamp = DateTime.Now,
                    IPAddress = HttpContext?.Connection?.RemoteIpAddress?.ToString() ?? "127.0.0.1",
                    Details = $"बचत खाते सुरुवातीची शिल्लक एक्सेल इम्पोर्ट: {validRows.Count} खाती जतन | {branchSummaryText}",
                    Status = "SUCCESS"
                });

                await _context.SaveChangesAsync();

                if (transaction != null) await transaction.CommitAsync();

                return Ok(new
                {
                    success = true,
                    importedCount = validRows.Count,
                    skippedCount = rowErrors.Count,
                    totalOpeningBalance = validRows.Sum(v => v.Dto.OpeningBalance),
                    branchSummary = branchSummaryText,
                    rowErrors,
                    accounts = createdAccounts,
                    message = $"एकूण {validRows.Count} बचत खाती यशस्वीरित्या स्थलांतरित झाली! ({branchSummaryText})"
                });
            }
            catch (Exception ex)
            {
                if (transaction != null) await transaction.RollbackAsync();
                return StatusCode(500, new
                {
                    message = "बचत खाते बल्क एक्सेल इम्पोर्ट करताना तांत्रिक त्रुटी आली.",
                    detail = ex.Message,
                    innerDetail = ex.InnerException?.Message
                });
            }
            finally
            {
                if (transaction != null) await transaction.DisposeAsync();
            }
        }

        // DTO for updating saving account
        public class UpdateSavingAccountDto
        {
            public int SavingAccountID { get; set; }
            public int BranchID { get; set; } = 1;
            public int CustomerID { get; set; }
            public string AccountType { get; set; } = "Personal";
            public DateTime OpeningDate { get; set; } = DateTime.Today;
            public decimal OpeningBalance { get; set; } = 0;
            public string? InitialPaymentMode { get; set; } = "Cash";
            public int? BankLedgerID { get; set; }
            public string? OldAccountNo { get; set; }
            public string? LegacyAccountNumber { get; set; }
            public int LedgerID { get; set; }
            public decimal InterestRate { get; set; } = 0;
            public decimal? MinimumBalance { get; set; }
            public decimal LienAmount { get; set; } = 0;
            public string? LienReason { get; set; }
            public string Status { get; set; } = "Active";
            public string? NomineeName { get; set; }
            public string? NomineeRelation { get; set; }
            public string? NomineeAddress { get; set; }
            public int? SettingID { get; set; }
            public int? SavingSchemeID { get; set; }
            public DateTime? LastInterestPostingDate { get; set; }
            public decimal? LastInterestAmount { get; set; }
            public List<int>? JointHolderCustomerIDs { get; set; }
        }

        // PUT: api/SavingAccounts/5
        [HttpPut("{id:int}")]
        public async Task<IActionResult> PutSavingAccountMaster(int id, [FromBody] UpdateSavingAccountDto dto)
        {
            if (dto.SavingAccountID <= 0)
            {
                dto.SavingAccountID = id;
            }
            else if (id != dto.SavingAccountID)
            {
                return BadRequest(new { message = "Account ID mismatch" });
            }

            var existing = await _context.SavingAccountMasters
                .Include(s => s.JointHolders)
                .FirstOrDefaultAsync(s => s.SavingAccountID == id);

            if (existing == null)
            {
                return NotFound(new { message = "बचत खाते सापडले नाही." });
            }

            // Multi-branch Security: Non-HO users can only update accounts belonging to their branch
            int userBranchId = User.GetOperatingBranchId();
            bool isHO = User.IsHeadOfficeAdmin();

            if (!isHO && userBranchId > 0 && existing.BranchID != userBranchId)
            {
                return StatusCode(StatusCodes.Status403Forbidden, new { message = "तुम्हाला फक्त तुमच्या स्वतःच्या शाखेच्या खात्यात बदल करण्याची परवानगी आहे." });
            }

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                // 1. Resolve Customer if provided
                int oldCustomerId = existing.CustomerID;
                int resolvedCustomerId = oldCustomerId;

                if (dto.CustomerID > 0)
                {
                    var (customer, errorMsg) = await ResolveEntityAsync(dto.CustomerID, existing.BranchID);
                    if (!string.IsNullOrEmpty(errorMsg) || customer == null)
                    {
                        return BadRequest(new { message = errorMsg ?? "कृपया वैध खातेदाराची निवड करा." });
                    }
                    resolvedCustomerId = customer.CustomerID;
                }

                // 2. Handle Opening Balance & Ledger changes for Legacy Accounts
                if (existing.IsLegacyAccount && dto.OpeningBalance >= 0)
                {
                    decimal oldBalance = existing.OpeningBalance;
                    decimal newBalance = dto.OpeningBalance;
                    int oldLedgerId = existing.LedgerID;
                    int newLedgerId = await Helpers.SavingLedgerHelper.TryResolveSavingLiabilityLedgerIdAsync(
                        _context,
                        existing,
                        explicitLedgerId: dto.LedgerID > 0 ? dto.LedgerID : null,
                        explicitSchemeId: dto.SettingID);
                    if (newLedgerId <= 0)
                    {
                        await transaction.RollbackAsync();
                        return BadRequest(new { message = Helpers.SavingLedgerHelper.GetMissingMappingErrorMessage(existing.AccountNo) });
                    }

                    // Adjust Branch Ledger Opening Balances
                    int accBranchId = existing.BranchID > 0 ? existing.BranchID : 1;
                    bool obChanged = oldLedgerId != newLedgerId || Math.Abs(newBalance - oldBalance) > 0.01m;
                    if (obChanged)
                    {
                        string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
                        if (lockError != null)
                        {
                            await transaction.RollbackAsync();
                            return Conflict(new { message = lockError });
                        }
                    }

                    if (oldLedgerId == newLedgerId)
                    {
                        decimal balanceDiff = newBalance - oldBalance;
                        if (balanceDiff != 0)
                        {
                            await Helpers.BranchLedgerBalanceHelper.AdjustBranchLedgerOpeningDeltaAsync(
                                _context, accBranchId, newLedgerId, balanceDiff, "Cr", "बचत ठेव सुरुवातीची शिल्लक सुधारणा");
                        }
                    }
                    else
                    {
                        if (oldBalance > 0)
                        {
                            await Helpers.BranchLedgerBalanceHelper.AdjustBranchLedgerOpeningDeltaAsync(
                                _context, accBranchId, oldLedgerId, -oldBalance, "Cr", "बचत ठेव सुरुवातीची शिल्लक वर्ग");
                        }
                        if (newBalance > 0)
                        {
                            await Helpers.BranchLedgerBalanceHelper.AdjustBranchLedgerOpeningDeltaAsync(
                                _context, accBranchId, newLedgerId, newBalance, "Cr", "बचत ठेव सुरुवातीची शिल्लक वर्ग");
                        }
                    }

                    // Adjust CustomerOpeningBalances
                    if (oldCustomerId == resolvedCustomerId && oldLedgerId == newLedgerId)
                    {
                        var custOb = await _context.CustomerOpeningBalances.FirstOrDefaultAsync(c => 
                            c.CustomerID == resolvedCustomerId && c.LedgerID == newLedgerId);
                        if (custOb != null)
                        {
                            var otherCustAccounts = await _context.SavingAccountMasters
                                .Where(a => a.SavingAccountID != id && a.CustomerID == resolvedCustomerId && a.LedgerID == newLedgerId && a.IsLegacyAccount)
                                .ToListAsync();
                            custOb.Amount = otherCustAccounts.Sum(a => a.OpeningBalance) + newBalance;
                            _context.Entry(custOb).State = EntityState.Modified;
                        }
                        else if (newBalance > 0)
                        {
                            _context.CustomerOpeningBalances.Add(new CustomerOpeningBalance
                            {
                                CustomerID = resolvedCustomerId,
                                LedgerID = newLedgerId,
                                Amount = newBalance,
                                BalanceType = "Cr",
                                SourceModule = "Saving",
                                CreatedBy = existing.CreatedBy,
                                CreatedOn = DateTime.Now
                            });
                        }
                    }
                    else
                    {
                        // Reconcile old customer/ledger
                        var oldCustAccounts = await _context.SavingAccountMasters
                            .Where(a => a.SavingAccountID != id && a.CustomerID == oldCustomerId && a.LedgerID == oldLedgerId && a.IsLegacyAccount)
                            .ToListAsync();
                        decimal remOldCustAmount = oldCustAccounts.Sum(a => a.OpeningBalance);
                        var oldCustObs = await _context.CustomerOpeningBalances
                            .Where(c => c.CustomerID == oldCustomerId && c.LedgerID == oldLedgerId)
                            .ToListAsync();

                        if (remOldCustAmount <= 0)
                        {
                            _context.CustomerOpeningBalances.RemoveRange(oldCustObs);
                        }
                        else if (oldCustObs.Any())
                        {
                            var firstOld = oldCustObs.First();
                            firstOld.Amount = remOldCustAmount;
                            _context.Entry(firstOld).State = EntityState.Modified;
                            if (oldCustObs.Count > 1) _context.CustomerOpeningBalances.RemoveRange(oldCustObs.Skip(1));
                        }

                        // Add or update new customer/ledger
                        if (newBalance > 0)
                        {
                            var newCustAccounts = await _context.SavingAccountMasters
                                .Where(a => a.SavingAccountID != id && a.CustomerID == resolvedCustomerId && a.LedgerID == newLedgerId && a.IsLegacyAccount)
                                .ToListAsync();
                            decimal totalNewCustAmount = newCustAccounts.Sum(a => a.OpeningBalance) + newBalance;
                            var newCustObs = await _context.CustomerOpeningBalances
                                .Where(c => c.CustomerID == resolvedCustomerId && c.LedgerID == newLedgerId)
                                .ToListAsync();

                            if (newCustObs.Any())
                            {
                                var firstNew = newCustObs.First();
                                firstNew.Amount = totalNewCustAmount;
                                _context.Entry(firstNew).State = EntityState.Modified;
                                if (newCustObs.Count > 1) _context.CustomerOpeningBalances.RemoveRange(newCustObs.Skip(1));
                            }
                            else
                            {
                                _context.CustomerOpeningBalances.Add(new CustomerOpeningBalance
                                {
                                    CustomerID = resolvedCustomerId,
                                    LedgerID = newLedgerId,
                                    Amount = totalNewCustAmount,
                                    BalanceType = "Cr",
                                    SourceModule = "Saving",
                                    CreatedBy = existing.CreatedBy,
                                    CreatedOn = DateTime.Now
                                });
                            }
                        }
                    }

                    // Update opening balance baseline transaction
                    var obTxn = await _context.SavingTransactions.FirstOrDefaultAsync(t => t.SavingAccountID == id && t.Narration == "Opening Balance");
                    if (obTxn != null)
                    {
                        obTxn.CustomerID = resolvedCustomerId;
                        obTxn.Amount = newBalance;
                        obTxn.BalanceAfterTxn = newBalance;
                        obTxn.TransactionDate = dto.OpeningDate != default ? dto.OpeningDate : existing.OpeningDate;
                        _context.Entry(obTxn).State = EntityState.Modified;
                    }

                    existing.LedgerID = newLedgerId;
                    existing.OpeningBalance = newBalance;
                    existing.CurrentBalance = (existing.CurrentBalance - oldBalance) + newBalance;
                    existing.OpeningDate = dto.OpeningDate != default ? dto.OpeningDate : existing.OpeningDate;
                }

                int? requestedSchemeId = dto.SavingSchemeID ?? dto.SettingID;
                if (!existing.IsLegacyAccount && (dto.LedgerID > 0 || requestedSchemeId.HasValue))
                {
                    int resolvedLedgerId = await Helpers.SavingLedgerHelper.TryResolveSavingLiabilityLedgerIdAsync(
                        _context,
                        existing,
                        explicitLedgerId: dto.LedgerID > 0 ? dto.LedgerID : null,
                        explicitSchemeId: requestedSchemeId);
                    if (resolvedLedgerId > 0)
                    {
                        existing.LedgerID = resolvedLedgerId;
                    }
                }

                var updatedScheme = await Helpers.SavingLedgerHelper.ResolveSavingSchemeAsync(
                    _context,
                    existing,
                    explicitSchemeId: requestedSchemeId,
                    explicitLedgerId: existing.LedgerID);
                if (updatedScheme != null)
                {
                    existing.SavingSchemeID = updatedScheme.SettingID;
                }
                else if (requestedSchemeId.HasValue && requestedSchemeId.Value > 0)
                {
                    existing.SavingSchemeID = requestedSchemeId.Value;
                }

                existing.CustomerID = resolvedCustomerId;
                existing.MinimumBalance = dto.MinimumBalance.HasValue
                    ? Math.Max(0m, dto.MinimumBalance.Value)
                    : existing.MinimumBalance;
                existing.InterestRate = dto.InterestRate;
                existing.LienAmount = dto.LienAmount;
                existing.LienReason = dto.LienReason;
                existing.Status = string.IsNullOrWhiteSpace(dto.Status) ? existing.Status : dto.Status;
                existing.NomineeName = dto.NomineeName;
                existing.NomineeRelation = dto.NomineeRelation;
                existing.NomineeAddress = dto.NomineeAddress;
                string? updatedLegacyNo = !string.IsNullOrWhiteSpace(dto.LegacyAccountNumber)
                    ? dto.LegacyAccountNumber.Trim()
                    : (!string.IsNullOrWhiteSpace(dto.OldAccountNo) ? dto.OldAccountNo.Trim() : existing.LegacyAccountNumber);
                if (!string.IsNullOrWhiteSpace(updatedLegacyNo))
                {
                    bool dupLegacy = await _context.SavingAccountMasters.AnyAsync(s =>
                        s.SavingAccountID != existing.SavingAccountID &&
                        s.BranchID == existing.BranchID &&
                        (!existing.SavingSchemeID.HasValue || s.SavingSchemeID == existing.SavingSchemeID.Value) &&
                        ((s.LegacyAccountNumber != null && s.LegacyAccountNumber.Trim() == updatedLegacyNo) ||
                         (s.OldAccountNo != null && s.OldAccountNo.Trim() == updatedLegacyNo)));
                    if (dupLegacy)
                    {
                        return BadRequest(new { message = $"जुना बचत खाते क्रमांक '{updatedLegacyNo}' या बचत योजनेत आधीच अस्तित्वात आहे." });
                    }
                }
                existing.OldAccountNo = updatedLegacyNo;
                existing.LegacyAccountNumber = updatedLegacyNo;
                existing.LastInterestPostingDate = dto.LastInterestPostingDate;
                existing.LastInterestAmount = dto.LastInterestAmount;
                existing.UpdatedOn = DateTime.Now;

                // Joint Holders update
                if (dto.AccountType == "Joint" && dto.JointHolderCustomerIDs != null)
                {
                    existing.AccountType = "Joint";
                    existing.JointHolders ??= new List<SavingAccountJointHolder>();
                    if (existing.JointHolders.Any())
                    {
                        _context.SavingAccountJointHolders.RemoveRange(existing.JointHolders);
                    }
                    foreach (var jhCustId in dto.JointHolderCustomerIDs)
                    {
                        if (jhCustId > 0 && jhCustId != existing.CustomerID)
                        {
                            var jhCust = await _context.Customers.FindAsync(jhCustId);
                            if (jhCust != null)
                            {
                                existing.JointHolders.Add(new SavingAccountJointHolder
                                {
                                    SavingAccountID = id,
                                    CustomerID = jhCust.CustomerID,
                                    CreatedOn = DateTime.Now
                                });
                            }
                        }
                    }
                }
                else
                {
                    existing.AccountType = "Personal";
                    if (existing.JointHolders != null && existing.JointHolders.Any())
                    {
                        _context.SavingAccountJointHolders.RemoveRange(existing.JointHolders);
                    }
                }

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                return Ok(new { message = "बचत खाते यशस्वीरित्या अपडेट केले!" });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, new 
                { 
                    message = "बचत खाते अपडेट करताना तांत्रिक त्रुटी आली.",
                    detail = ex.Message,
                    innerDetail = ex.InnerException?.Message
                });
            }
        }

        // DELETE: api/SavingAccounts/5
        [HttpDelete("{id:int}")]
        public async Task<IActionResult> DeleteSavingAccountMaster(int id)
        {
            var savingAccount = await _context.SavingAccountMasters
                .Include(s => s.JointHolders)
                .FirstOrDefaultAsync(m => m.SavingAccountID == id);

            if (savingAccount == null)
            {
                return NotFound(new { message = "खाते सापडले नाही." });
            }

            if (User?.Identity?.IsAuthenticated == true && !User.IsHeadOfficeAdmin())
            {
                int callerBranchId = User.GetOperatingBranchId();
                if (callerBranchId > 0 && savingAccount.BranchID != callerBranchId)
                {
                    return Forbid();
                }
            }

            if (savingAccount.IsLegacyAccount)
            {
                string? lockError = await Helpers.BranchLedgerBalanceHelper.CheckOpeningBalanceLockedErrorAsync(_context);
                if (lockError != null) return Conflict(new { message = lockError });
            }

            // Check if there are transactions other than "Opening Balance"
            var transactions = await _context.SavingTransactions
                .Where(t => t.SavingAccountID == id)
                .ToListAsync();

            if (transactions.Count > 1 || (transactions.Count == 1 && !(transactions[0].Narration ?? string.Empty).StartsWith("Opening Balance", StringComparison.OrdinalIgnoreCase)))
            {
                return BadRequest(new { message = "या खात्यावर व्यवहार झालेले आहेत. त्यामुळे खाते डिलीट करता येणार नाही." });
            }

            var openingVoucherNos = transactions
                .Where(t => !string.IsNullOrWhiteSpace(t.VoucherNo))
                .Select(t => t.VoucherNo!.Trim())
                .Distinct()
                .ToList();

            var linkedOpeningVouchers = await _context.Vouchers
                .Include(v => v.VoucherDetails)
                .Where(v => (openingVoucherNos.Contains(v.VoucherNo)) ||
                            (!string.IsNullOrEmpty(savingAccount.AccountNo) &&
                             v.BranchID == savingAccount.BranchID &&
                             v.VoucherNo.StartsWith("VCH-SAV-OPN-") &&
                             v.Narration != null &&
                             v.Narration.Contains(savingAccount.AccountNo)))
                .ToListAsync();

            if (!savingAccount.IsLegacyAccount && linkedOpeningVouchers.Any(v => v.Status == "Approved"))
            {
                return BadRequest(new { message = "या बचत खात्याचे ओपनिंग व्हाउचर मंजूर (Approved) झालेले आहे. खाते डिलीट करण्यापूर्वी व्हाउचर पासिंगमधून संबंधित व्हाउचर अन-पास (Unpass) करा." });
            }
            if (false)
            {
                return BadRequest(new { message = "या खात्यावर व्यवहार झालेले आहेत. त्यामुळे खाते डिलीट करता येणार नाही." });
            }

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                // If it's a legacy account, reverse the Branch Ledger Opening Balance and reconcile CustomerOpeningBalances safely
                if (savingAccount.IsLegacyAccount && savingAccount.OpeningBalance > 0)
                {
                    // 1. Adjust Branch Ledger Opening Balance
                    await Helpers.BranchLedgerBalanceHelper.AdjustBranchLedgerOpeningDeltaAsync(
                        _context,
                        savingAccount.BranchID > 0 ? savingAccount.BranchID : 1,
                        savingAccount.LedgerID,
                        -savingAccount.OpeningBalance,
                        "Cr",
                        "बचत ठेव सुरुवातीची शिल्लक रद्द");

                    // 2. Safe CustomerOpeningBalances Reconciliation
                    var otherCustomerLegacyAccounts = await _context.SavingAccountMasters
                        .Where(a => a.SavingAccountID != id && a.CustomerID == savingAccount.CustomerID && a.LedgerID == savingAccount.LedgerID && a.IsLegacyAccount)
                        .ToListAsync();

                    decimal requiredRemainingCustomerAmount = otherCustomerLegacyAccounts.Sum(a => a.OpeningBalance);

                    var custObs = await _context.CustomerOpeningBalances
                        .Where(c => c.CustomerID == savingAccount.CustomerID && c.LedgerID == savingAccount.LedgerID)
                        .ToListAsync();

                    if (requiredRemainingCustomerAmount <= 0)
                    {
                        if (custObs.Any())
                        {
                            _context.CustomerOpeningBalances.RemoveRange(custObs);
                        }
                    }
                    else
                    {
                        if (custObs.Any())
                        {
                            var primaryCob = custObs.First();
                            primaryCob.Amount = requiredRemainingCustomerAmount;
                            _context.Entry(primaryCob).State = EntityState.Modified;

                            if (custObs.Count > 1)
                            {
                                _context.CustomerOpeningBalances.RemoveRange(custObs.Skip(1));
                            }
                        }
                    }
                }

                // Delete Transactions
                if (transactions.Any())
                {
                    var passbooks = await _context.SavingPassbooks.Where(p => p.SavingAccountID == id).ToListAsync();
                    if (passbooks.Any())
                    {
                        _context.SavingPassbooks.RemoveRange(passbooks);
                    }
                    _context.SavingTransactions.RemoveRange(transactions);
                }

                // Delete Joint Holders
                if (savingAccount.JointHolders != null && savingAccount.JointHolders.Any())
                {
                    _context.SavingAccountJointHolders.RemoveRange(savingAccount.JointHolders);
                }

                // Delete the account
                var orphanPassbooks = await _context.SavingPassbooks.Where(p => p.SavingAccountID == id).ToListAsync();
                if (orphanPassbooks.Any())
                {
                    _context.SavingPassbooks.RemoveRange(orphanPassbooks);
                }

                string accDigits = new string((savingAccount.AccountNo ?? string.Empty).Where(char.IsDigit).ToArray());
                int schemeCodeNum = 101;
                if (accDigits.Length == 14 && int.TryParse(accDigits.Substring(3, 3), out int parsedScheme))
                {
                    schemeCodeNum = parsedScheme;
                }

                _context.SavingAccountMasters.Remove(savingAccount);
                await _context.SaveChangesAsync();

                // Resync SavingAccountSequences for this branch & scheme
                var savSeq = await _context.SavingAccountSequences
                    .FirstOrDefaultAsync(s => s.BranchID == savingAccount.BranchID && s.SchemeCodeNumeric == schemeCodeNum);
                if (savSeq != null)
                {
                    var remainingAccNos = await _context.SavingAccountMasters
                        .Where(s => s.BranchID == savingAccount.BranchID && s.AccountNo != null)
                        .Select(s => s.AccountNo)
                        .ToListAsync();
                    int maxSeq = 0;
                    foreach (var remNo in remainingAccNos)
                    {
                        string d = new string((remNo ?? string.Empty).Where(char.IsDigit).ToArray());
                        if (d.Length == 14 &&
                            int.TryParse(d.Substring(3, 3), out int remScheme) &&
                            remScheme == schemeCodeNum &&
                            int.TryParse(d.Substring(6, 7), out int remSeq) &&
                            remSeq > maxSeq)
                        {
                            maxSeq = remSeq;
                        }
                    }
                    savSeq.LastSequenceNumber = maxSeq;
                    savSeq.UpdatedOn = DateTime.UtcNow;
                    _context.SavingAccountSequences.Update(savSeq);
                }

                // Physically Hard Delete linked Pending/Unapproved opening vouchers
                if (!savingAccount.IsLegacyAccount && linkedOpeningVouchers.Any())
                {
                    var vIds = linkedOpeningVouchers.Select(v => v.VoucherID).ToList();
                    var reverseRefs = await _context.Vouchers
                        .Where(v => v.RelatedVoucherID.HasValue && vIds.Contains(v.RelatedVoucherID.Value))
                        .ToListAsync();
                    foreach (var rv in reverseRefs) rv.RelatedVoucherID = null;
                    foreach (var ov in linkedOpeningVouchers) ov.RelatedVoucherID = null;
                    await _context.SaveChangesAsync();

                    foreach (var ov in linkedOpeningVouchers)
                    {
                        if (ov.VoucherDetails != null && ov.VoucherDetails.Any())
                        {
                            _context.VoucherDetails.RemoveRange(ov.VoucherDetails);
                        }
                        _context.Vouchers.Remove(ov);
                    }
                }
                await _context.SaveChangesAsync();

                // If the deleted record was the highest/only SavingAccountID, automatically decrement/reseed identity counter
                try
                {
                    var maxRemainingId = await _context.SavingAccountMasters.MaxAsync(s => (int?)s.SavingAccountID) ?? 0;
                    if (id >= maxRemainingId)
                    {
                        int reseedVal = maxRemainingId;
                        await _context.Database.ExecuteSqlInterpolatedAsync($"DBCC CHECKIDENT ('SavingAccountMasters', RESEED, {reseedVal});");
                    }
                }
                catch (Exception reseedEx)
                {
                    Console.WriteLine($"[WARNING] SavingAccount reseed error: {reseedEx.Message}");
                }

                await transaction.CommitAsync();

                return Ok(new { message = "खाते यशस्वीरित्या डिलीट केले." });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, new 
                { 
                    message = "खाते डिलीट करताना तांत्रिक त्रुटी आली.", 
                    detail = ex.Message,
                    innerDetail = ex.InnerException?.Message
                });
            }
        }

        private bool SavingAccountMasterExists(int id)
        {
            return _context.SavingAccountMasters.Any(e => e.SavingAccountID == id);
        }
    }
}
