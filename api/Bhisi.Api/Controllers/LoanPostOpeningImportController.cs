using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Bhisi.Api.Data;
using Bhisi.Api.Helpers;
using Bhisi.Api.Models;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Bhisi.Api.Controllers
{
    [Route("api/[controller]")]
    [ApiController]
    [Authorize]
    public class LoanPostOpeningImportController : ControllerBase
    {
        private readonly AppDbContext _context;

        private static readonly Dictionary<int, string> MarathiMonthNames = new()
        {
            { 1, "जानेवारी" },
            { 2, "फेब्रुवारी" },
            { 3, "मार्च" },
            { 4, "एप्रिल" },
            { 5, "मे" },
            { 6, "जून" },
            { 7, "जुलै" },
            { 8, "ऑगस्ट" },
            { 9, "सप्टेंबर" },
            { 10, "ऑक्टोबर" },
            { 11, "नोव्हेंबर" },
            { 12, "डिसेंबर" }
        };

        public LoanPostOpeningImportController(AppDbContext context)
        {
            _context = context;
        }

        public class PostOpeningDisbursementRowDto
        {
            public int RowIndex { get; set; }
            public int BranchID { get; set; }
            public int CustomerID { get; set; }
            public int LoanRateID { get; set; }
            public string? LegacyLoanAccountNo { get; set; }
            public DateTime? SanctionDate { get; set; }
            public string? ResolutionNo { get; set; }
            public DateTime DisbursementDate { get; set; }
            public decimal SanctionedAmount { get; set; }
            public decimal DisbursementAmount { get; set; }
            public decimal InterestRate { get; set; }
            public int DurationMonths { get; set; } = 12;
            public string? InstallmentFrequency { get; set; } = "Monthly";
            public string? LoanInstallmentType { get; set; } = "कर्जावरती";
            public decimal InstallmentAmount { get; set; }
            public DateTime? FirstInstallmentDate { get; set; }
            public DateTime? MaturityDate { get; set; }
            public decimal ShareDeduction { get; set; }
            public decimal ProcessingFee { get; set; }
            public decimal InsuranceDeduction { get; set; }
            public decimal StationeryCharges { get; set; }
            public decimal OtherDeductions { get; set; }
            public decimal NetAmountPaid { get; set; }
            public string PaymentMode { get; set; } = "Cash"; // Cash, Bank, Saving Transfer
            public int? BankAccountLedgerID { get; set; }
            public string? ChequeNo { get; set; }
            public int? SavingAccountID { get; set; }
            public string? TransferToSavingAccountNo { get; set; }
            public int? Guarantor1CustomerID { get; set; }
            public int? Guarantor2CustomerID { get; set; }
            public decimal SecurityValue { get; set; }
            public string? Remarks { get; set; }
        }

        public class PostOpeningDisbursementImportRequest
        {
            public int? FinancialYearID { get; set; }
            public int Year { get; set; }
            public int Month { get; set; }
            public int? DefaultBranchID { get; set; }
            public bool SaveValidOnly { get; set; } = false;
            public List<PostOpeningDisbursementRowDto> Items { get; set; } = new();
        }

        public class PostOpeningCollectionRowDto
        {
            public int RowIndex { get; set; }
            public int BranchID { get; set; }
            public int? LoanAccountID { get; set; }
            public string? LoanAccountOrLegacyNo { get; set; }
            public DateTime CollectionDate { get; set; }
            public string ReceiptNo { get; set; } = string.Empty;
            public decimal TotalAmountReceived { get; set; }
            public decimal PrincipalCollected { get; set; }
            public decimal InterestCollected { get; set; }
            public decimal ReceivableInterestCollected { get; set; }
            public decimal PenaltyInterestCollected { get; set; }
            public decimal SurchargeCollected { get; set; }
            public decimal ExpensesCollected { get; set; }
            public decimal InterestWaived { get; set; }
            public decimal PenaltyWaived { get; set; }
            public string PaymentMode { get; set; } = "Cash"; // Cash, Bank, Saving Transfer
            public int? BankAccountLedgerID { get; set; }
            public string? ChequeNo { get; set; }
            public int? SavingAccountID { get; set; }
            public string? TransferFromSavingAccountNo { get; set; }
            public string? Remarks { get; set; }
        }

        public class PostOpeningCollectionImportRequest
        {
            public int? FinancialYearID { get; set; }
            public int Year { get; set; }
            public int Month { get; set; }
            public int? DefaultBranchID { get; set; }
            public bool SaveValidOnly { get; set; } = false;
            public List<PostOpeningCollectionRowDto> Items { get; set; } = new();
        }

        private async Task<FinancialYear?> ResolveTargetFinancialYearAsync(int? financialYearId)
        {
            if (financialYearId.HasValue && financialYearId.Value > 0)
            {
                return await _context.FinancialYears.AsNoTracking()
                    .FirstOrDefaultAsync(f => f.FinancialYearID == financialYearId.Value);
            }

            return await _context.FinancialYears.AsNoTracking()
                .Where(f => f.IsActive && !f.IsClosed)
                .OrderByDescending(f => f.StartDate)
                .FirstOrDefaultAsync()
                ?? await _context.FinancialYears.AsNoTracking()
                    .OrderByDescending(f => f.StartDate)
                    .FirstOrDefaultAsync();
        }

        // GET: api/LoanPostOpeningImport/month-summary
        [HttpGet("month-summary")]
        public async Task<IActionResult> GetMonthSummary([FromQuery] int? financialYearId = null, [FromQuery] int? branchId = null)
        {
            var fy = await ResolveTargetFinancialYearAsync(financialYearId);
            if (fy == null)
            {
                return BadRequest(new { message = "सक्रिय आर्थिक वर्ष सापडले नाही." });
            }

            bool isHo = User?.Identity?.IsAuthenticated == true ? User.IsHeadOfficeAdmin() : true;
            int? effectiveBranchId = isHo
                ? (branchId.HasValue && branchId.Value > 0 ? branchId.Value : null)
                : User.GetOperatingBranchId();

            DateTime fyStart = fy.StartDate.Date;
            DateTime fyEnd = fy.EndDate.Date;

            var disbQuery = _context.LoanDisbursements.AsNoTracking()
                .Where(d => d.DisbursementDate >= fyStart && d.DisbursementDate <= fyEnd);
            var collQuery = _context.LoanCollections.AsNoTracking()
                .Where(c => c.CollectionDate >= fyStart && c.CollectionDate <= fyEnd);

            if (effectiveBranchId.HasValue && effectiveBranchId.Value > 0)
            {
                int bId = effectiveBranchId.Value;
                disbQuery = disbQuery.Where(d => d.BranchID == bId);
                collQuery = collQuery.Where(c => c.BranchID == bId);
            }

            var disbRows = await disbQuery
                .Select(d => new { d.DisbursementDate, d.DisbursementAmount })
                .ToListAsync();
            var collRows = await collQuery
                .Select(c => new { c.CollectionDate, c.TotalAmountReceived })
                .ToListAsync();

            var months = new List<object>(12);
            DateTime cursor = new DateTime(fyStart.Year, fyStart.Month, 1);
            for (int i = 0; i < 12; i++)
            {
                DateTime mStart = cursor.AddMonths(i);
                DateTime mEnd = mStart.AddMonths(1).AddDays(-1);
                if (mStart > fyEnd) break;
                if (mEnd > fyEnd) mEnd = fyEnd;

                var mDisb = disbRows.Where(x => x.DisbursementDate.Date >= mStart && x.DisbursementDate.Date <= mEnd).ToList();
                var mColl = collRows.Where(x => x.CollectionDate.Date >= mStart && x.CollectionDate.Date <= mEnd).ToList();
                string mName = MarathiMonthNames.TryGetValue(mStart.Month, out var mn) ? mn : mStart.ToString("MMM");

                months.Add(new
                {
                    year = mStart.Year,
                    month = mStart.Month,
                    label = $"{mName} {mStart.Year}",
                    shortLabel = mName,
                    startDate = mStart.ToString("yyyy-MM-dd"),
                    endDate = mEnd.ToString("yyyy-MM-dd"),
                    disbursementCount = mDisb.Count,
                    disbursementTotal = mDisb.Sum(x => x.DisbursementAmount),
                    collectionCount = mColl.Count,
                    collectionTotal = mColl.Sum(x => x.TotalAmountReceived)
                });
            }

            return Ok(new
            {
                financialYearID = fy.FinancialYearID,
                yearCode = fy.YearCode,
                startDate = fyStart.ToString("yyyy-MM-dd"),
                endDate = fyEnd.ToString("yyyy-MM-dd"),
                isClosed = fy.IsClosed,
                months
            });
        }

        private async Task<int> ResolveCashLedgerIdAsync(int branchId, Dictionary<int, Branch> branches, List<Ledger> allLedgers)
        {
            if (branches.TryGetValue(branchId, out var br) && br.DefaultCashLedgerID.HasValue && br.DefaultCashLedgerID.Value > 0)
            {
                return br.DefaultCashLedgerID.Value;
            }
            var cashLedger = allLedgers.FirstOrDefault(l =>
                string.Equals(l.AccountType, "Cash", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(l.AccountType, "Cash In Hand", StringComparison.OrdinalIgnoreCase) ||
                (l.LedgerName != null && (l.LedgerName.Contains("रोख") || l.LedgerName.Contains("Cash", StringComparison.OrdinalIgnoreCase))));
            if (cashLedger != null) return cashLedger.LedgerID;
            return await Task.FromResult(0);
        }

        private static int ResolveDeductionLedgerId(string kind, LoanRate scheme, List<Ledger> allLedgers, Ledger? shareLedger)
        {
            if (kind == "Share" && shareLedger != null) return shareLedger.LedgerID;
            if (kind == "Processing" && scheme.ProcessingFeeLedgerID.HasValue && scheme.ProcessingFeeLedgerID.Value > 0)
                return scheme.ProcessingFeeLedgerID.Value;

            Ledger? match = kind switch
            {
                "Share" => allLedgers.FirstOrDefault(l =>
                    string.Equals(l.AccountType, "Share Capital", StringComparison.OrdinalIgnoreCase) ||
                    (l.LedgerName != null && (l.LedgerName.Contains("भाग") || l.LedgerName.Contains("शेअर") || l.LedgerName.Contains("Share", StringComparison.OrdinalIgnoreCase)))),
                "Processing" => allLedgers.FirstOrDefault(l =>
                    l.LedgerName != null && (l.LedgerName.Contains("प्रोसेसिंग") || l.LedgerName.Contains("Processing", StringComparison.OrdinalIgnoreCase))),
                "Insurance" => allLedgers.FirstOrDefault(l =>
                    l.LedgerName != null && (l.LedgerName.Contains("विमा") || l.LedgerName.Contains("Insurance", StringComparison.OrdinalIgnoreCase))),
                "Stationery" => allLedgers.FirstOrDefault(l =>
                    l.LedgerName != null && (l.LedgerName.Contains("स्टेशनरी") || l.LedgerName.Contains("फॉर्म") || l.LedgerName.Contains("Stationery", StringComparison.OrdinalIgnoreCase))),
                _ => allLedgers.FirstOrDefault(l =>
                    string.Equals(l.AccountType, "Income", StringComparison.OrdinalIgnoreCase) ||
                    (l.AccountGroup != null && string.Equals(l.AccountGroup.NatureOfGroup, "Income", StringComparison.OrdinalIgnoreCase)))
            };

            if (match != null) return match.LedgerID;
            return scheme.InterestLedgerID ?? 0;
        }

        private static int ResolveSchemeCodeNum(LoanRate lr)
        {
            if (!string.IsNullOrWhiteSpace(lr.LoanCode))
            {
                var sDigits = new string(lr.LoanCode.Where(char.IsDigit).ToArray());
                if (!string.IsNullOrEmpty(sDigits) && int.TryParse(sDigits, out int parsed) && parsed > 0)
                {
                    return parsed < 100 ? 200 + parsed : parsed;
                }
            }
            return 200 + lr.LoanRateID;
        }

        // POST: api/LoanPostOpeningImport/disbursements
        [HttpPost("disbursements")]
        public async Task<IActionResult> ImportMonthlyDisbursements([FromBody] PostOpeningDisbursementImportRequest request)
        {
            if (request == null || request.Items == null || request.Items.Count == 0)
            {
                return BadRequest(new { message = "इम्पोर्ट करण्यासाठी एकही कर्ज वाटप नोंद प्राप्त झाली नाही." });
            }

            if (request.Month < 1 || request.Month > 12 || request.Year < 2000 || request.Year > 2100)
            {
                return BadRequest(new { message = "कृपया वैध महिना आणि वर्ष निवडा." });
            }

            var fy = await ResolveTargetFinancialYearAsync(request.FinancialYearID);
            if (fy == null) return BadRequest(new { message = "सक्रिय आर्थिक वर्ष सापडले नाही." });
            if (fy.IsClosed) return BadRequest(new { message = $"आर्थिक वर्ष ({fy.YearCode}) बंद झालेले असल्याने इम्पोर्ट करता येत नाही." });

            DateTime monthStart = new DateTime(request.Year, request.Month, 1);
            DateTime monthEnd = monthStart.AddMonths(1).AddDays(-1);
            string monthLabel = $"{(MarathiMonthNames.TryGetValue(request.Month, out var mLbl) ? mLbl : monthStart.ToString("MMM"))} {request.Year}";

            if (monthEnd < fy.StartDate.Date || monthStart > fy.EndDate.Date)
            {
                return BadRequest(new { message = $"निवडलेला महिना ({monthLabel}) चालू आर्थिक वर्षात ({fy.StartDate:dd/MM/yyyy} ते {fy.EndDate:dd/MM/yyyy}) नाही. ३१/०३ पूर्वीच्या नोंदीसाठी ओपनिंग बॅलन्स फॉर्म वापरा." });
            }

            DateTime effectiveMinDate = monthStart < fy.StartDate.Date ? fy.StartDate.Date : monthStart;
            DateTime effectiveMaxDate = monthEnd > fy.EndDate.Date ? fy.EndDate.Date : monthEnd;

            bool isHo = User?.Identity?.IsAuthenticated == true ? User.IsHeadOfficeAdmin() : true;
            int operatingBranchId = User?.Identity?.IsAuthenticated == true
                ? User.ResolveBranchId(request.DefaultBranchID)
                : (request.DefaultBranchID.HasValue && request.DefaultBranchID.Value > 0 ? request.DefaultBranchID.Value : 1);

            var activeBranches = await _context.Branches.AsNoTracking()
                .Where(b => b.IsActive)
                .ToDictionaryAsync(b => b.BranchID, b => b);
            var allLedgers = await _context.Ledgers.Include(l => l.AccountGroup).AsNoTracking().ToListAsync();
            var ledgerMap = allLedgers.ToDictionary(l => l.LedgerID, l => l);
            var shareLedger = await ShareLedgerHelper.GetShareCapitalLedgerAsync(_context);
            var loanRates = await _context.LoanRates.AsNoTracking().ToDictionaryAsync(r => r.LoanRateID, r => r);

            var customerIds = request.Items
                .SelectMany(x => new[] { x.CustomerID, x.Guarantor1CustomerID ?? 0, x.Guarantor2CustomerID ?? 0 })
                .Where(id => id > 0)
                .Distinct()
                .ToList();
            var customersMap = await _context.Customers.AsNoTracking()
                .Where(c => customerIds.Contains(c.CustomerID) && !c.IsDeleted)
                .ToDictionaryAsync(c => c.CustomerID, c => c);

            var existingLegacyLoans = await _context.LoanAccounts.AsNoTracking()
                .Where(a => a.LegacyAccountNumber != null && a.LegacyAccountNumber != "")
                .Select(a => new { a.BranchID, Leg = a.LegacyAccountNumber! })
                .ToListAsync();
            var existingLegacySet = existingLegacyLoans
                .Select(x => $"{x.BranchID}::{x.Leg.Trim().ToUpperInvariant()}")
                .ToHashSet(StringComparer.OrdinalIgnoreCase);

            var savingAccounts = await _context.SavingAccountMasters
                .Where(s => s.Status == "Active")
                .ToListAsync();

            var batchLegacySet = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var rowErrors = new List<object>();
            var validRows = new List<(PostOpeningDisbursementRowDto Dto, int BranchId, LoanRate Scheme, int PaymentLedgerId, SavingAccountMaster? TargetSaving, string NormMode)>();

            for (int i = 0; i < request.Items.Count; i++)
            {
                var item = request.Items[i];
                int rowNo = item.RowIndex > 0 ? item.RowIndex : (i + 1);
                var errs = new List<string>();

                int rowBranchId = isHo && item.BranchID > 0 ? item.BranchID : operatingBranchId;
                if (!isHo && item.BranchID > 0 && item.BranchID != operatingBranchId)
                {
                    errs.Add($"दुसऱ्या शाखेचा (BranchID: {item.BranchID}) डेटा अपलोड करण्याची परवानगी नाही.");
                }
                else if (activeBranches.Count > 0 && !activeBranches.ContainsKey(rowBranchId))
                {
                    errs.Add($"अवैध किंवा निष्क्रिय शाखा क्र. ({rowBranchId}).");
                }

                DateTime dDate = item.DisbursementDate.Date;
                if (dDate < effectiveMinDate || dDate > effectiveMaxDate)
                {
                    errs.Add($"वाटप दिनांक ({dDate:dd/MM/yyyy}) निवडलेल्या महिन्यात ({monthLabel}: {effectiveMinDate:dd/MM/yyyy} ते {effectiveMaxDate:dd/MM/yyyy}) नाही.");
                }

                if (item.CustomerID <= 0 || !customersMap.ContainsKey(item.CustomerID))
                {
                    errs.Add("वैध कर्जदार खातेदार (Customer / CIF) सापडला नाही.");
                }

                if (!loanRates.TryGetValue(item.LoanRateID, out var scheme))
                {
                    errs.Add("वैध कर्ज योजना (Loan Scheme) सापडली नाही.");
                }
                else if (!scheme.LoanLedgerID.HasValue || scheme.LoanLedgerID.Value <= 0 || !ledgerMap.ContainsKey(scheme.LoanLedgerID.Value))
                {
                    errs.Add($"कर्ज योजना '{scheme.LoanType}' ला मुद्दल लेजर (LoanLedgerID) जोडलेले नाही.");
                }

                if (item.DisbursementAmount <= 0)
                {
                    errs.Add("वाटप रक्कम ० पेक्षा जास्त असणे आवश्यक आहे.");
                }

                decimal totalDed = item.ShareDeduction + item.ProcessingFee + item.InsuranceDeduction + item.StationeryCharges + item.OtherDeductions;
                decimal expectedNet = item.DisbursementAmount - totalDed;
                if (item.NetAmountPaid <= 0)
                {
                    errs.Add("प्रत्यक्ष अदा रक्कम (NetAmountPaid) ० पेक्षा जास्त असणे आवश्यक आहे.");
                }
                else if (Math.Abs(expectedNet - item.NetAmountPaid) > 0.05m)
                {
                    errs.Add($"प्रत्यक्ष अदा रक्कम (₹{item.NetAmountPaid:N2}) आणि (वाटप ₹{item.DisbursementAmount:N2} − कपात ₹{totalDed:N2} = ₹{expectedNet:N2}) जुळत नाही.");
                }

                string? cleanLegacy = string.IsNullOrWhiteSpace(item.LegacyLoanAccountNo) ? null : item.LegacyLoanAccountNo.Trim();
                if (cleanLegacy != null)
                {
                    string legKey = $"{rowBranchId}::{cleanLegacy.ToUpperInvariant()}";
                    if (existingLegacySet.Contains(legKey))
                    {
                        errs.Add($"जुने कर्ज खाते क्र. '{cleanLegacy}' या शाखेत आधीच नोंदवलेले आहे.");
                    }
                    else if (!batchLegacySet.Add(legKey))
                    {
                        errs.Add($"जुने कर्ज खाते क्र. '{cleanLegacy}' या फाइलमध्ये पुनरावृत्ती झाले आहे.");
                    }
                }

                string rawMode = (item.PaymentMode ?? "Cash").Trim();
                string normMode = rawMode.Contains("Saving", StringComparison.OrdinalIgnoreCase) || rawMode.Contains("बचत")
                    ? "Saving Transfer"
                    : (rawMode.Contains("Bank", StringComparison.OrdinalIgnoreCase) || rawMode.Contains("बँक") ? "Bank" : "Cash");

                int payLedgerId = 0;
                SavingAccountMaster? targetSav = null;
                if (normMode == "Cash")
                {
                    payLedgerId = await ResolveCashLedgerIdAsync(rowBranchId, activeBranches, allLedgers);
                    if (payLedgerId <= 0) errs.Add("शाखेसाठी रोख लेजर (Cash Ledger) सापडले नाही.");
                }
                else if (normMode == "Bank")
                {
                    if (!item.BankAccountLedgerID.HasValue || item.BankAccountLedgerID.Value <= 0 || !ledgerMap.ContainsKey(item.BankAccountLedgerID.Value))
                    {
                        errs.Add("बँक पेमेंट मोडसाठी वैध बँक लेजर निवडणे आवश्यक आहे.");
                    }
                    else
                    {
                        payLedgerId = item.BankAccountLedgerID.Value;
                    }
                }
                else
                {
                    string savNo = (item.TransferToSavingAccountNo ?? "").Trim();
                    targetSav = item.SavingAccountID.HasValue && item.SavingAccountID.Value > 0
                        ? savingAccounts.FirstOrDefault(s => s.SavingAccountID == item.SavingAccountID.Value)
                        : (!string.IsNullOrEmpty(savNo)
                            ? savingAccounts.FirstOrDefault(s =>
                                string.Equals(s.AccountNo, savNo, StringComparison.OrdinalIgnoreCase) ||
                                string.Equals(s.AccountNo?.Replace("-", ""), savNo.Replace("-", ""), StringComparison.OrdinalIgnoreCase) ||
                                (s.BranchID == rowBranchId && string.Equals(s.OldAccountNo, savNo, StringComparison.OrdinalIgnoreCase)))
                            : savingAccounts.FirstOrDefault(s => s.CustomerID == item.CustomerID && s.BranchID == rowBranchId));

                    if (targetSav == null || targetSav.LedgerID <= 0)
                    {
                        errs.Add("बचत खाते ट्रान्सफरसाठी वैध सक्रिय बचत खाते सापडले नाही.");
                    }
                    else
                    {
                        payLedgerId = targetSav.LedgerID;
                    }
                }

                if (errs.Count > 0 || scheme == null)
                {
                    rowErrors.Add(new { rowIndex = rowNo, errors = errs });
                }
                else
                {
                    validRows.Add((item, rowBranchId, scheme, payLedgerId, targetSav, normMode));
                }
            }

            if (rowErrors.Count > 0 && !request.SaveValidOnly)
            {
                return BadRequest(new
                {
                    message = $"{monthLabel} फाइलमध्ये {rowErrors.Count} ओळींमध्ये त्रुटी आहेत. कृपया दुरुस्त करा.",
                    rowErrors
                });
            }

            if (validRows.Count == 0)
            {
                return BadRequest(new { message = "इम्पोर्ट करण्यासाठी एकही वैध कर्ज वाटप नोंद सापडली नाही.", rowErrors });
            }

            // Preload existing 14-digit sequences per branch
            var existingBranchAccNos = await _context.LoanAccounts.AsNoTracking()
                .Where(a => a.LoanAccountNo != null)
                .Select(a => new { a.BranchID, No = a.LoanAccountNo! })
                .ToListAsync();
            var branchMaxSeq = new Dictionary<int, int>();
            var usedAccNoSet = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var x in existingBranchAccNos)
            {
                var digits = new string(x.No.Where(char.IsDigit).ToArray());
                usedAccNoSet.Add(digits);
                usedAccNoSet.Add(x.No);
                int curMax = branchMaxSeq.TryGetValue(x.BranchID, out int m) ? m : 0;
                if (digits.Length == 14 && int.TryParse(digits.Substring(6, 7), out int seqVal) && seqVal > curMax)
                {
                    branchMaxSeq[x.BranchID] = seqVal;
                }
            }

            Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction? transaction = null;
            if (_context.Database.IsRelational())
            {
                transaction = await _context.Database.BeginTransactionAsync();
            }

            try
            {
                int userId = User?.Identity?.IsAuthenticated == true ? User.GetUserId() : 1;
                string username = User?.Identity?.IsAuthenticated == true ? User.GetUsername() : "System";
                var ordered = validRows
                    .OrderBy(v => v.Dto.DisbursementDate.Date)
                    .ThenBy(v => v.Dto.RowIndex)
                    .ToList();

                var createdList = new List<object>(ordered.Count);

                foreach (var entry in ordered)
                {
                    var dto = entry.Dto;
                    DateTime disbDate = DateTime.SpecifyKind(dto.DisbursementDate.Date, DateTimeKind.Unspecified);
                    DateTime sancDate = dto.SanctionDate.HasValue ? DateTime.SpecifyKind(dto.SanctionDate.Value.Date, DateTimeKind.Unspecified) : disbDate;
                    decimal sancAmt = dto.SanctionedAmount > 0 ? dto.SanctionedAmount : dto.DisbursementAmount;
                    decimal effRate = dto.InterestRate > 0 ? dto.InterestRate : entry.Scheme.InterestRate;
                    int effDur = dto.DurationMonths > 0 ? dto.DurationMonths : (entry.Scheme.DurationMonths ?? 12);
                    DateTime firstInst = dto.FirstInstallmentDate ?? disbDate.AddMonths(1);
                    DateTime matDate = dto.MaturityDate ?? disbDate.AddMonths(effDur);
                    string? cleanLeg = string.IsNullOrWhiteSpace(dto.LegacyLoanAccountNo) ? null : dto.LegacyLoanAccountNo.Trim();

                    int nextSeq = (branchMaxSeq.TryGetValue(entry.BranchId, out int curS) ? curS : 0) + 1;
                    int schemeNum = ResolveSchemeCodeNum(entry.Scheme);
                    string raw14 = AccountNumberHelper.Generate14DigitAccountNo(entry.BranchId, schemeNum, nextSeq);
                    while (!usedAccNoSet.Add(raw14))
                    {
                        nextSeq++;
                        raw14 = AccountNumberHelper.Generate14DigitAccountNo(entry.BranchId, schemeNum, nextSeq);
                    }
                    branchMaxSeq[entry.BranchId] = nextSeq;
                    string formattedAccNo = AccountNumberHelper.Format14Digit(raw14);

                    var app = new LoanApplication
                    {
                        BranchID = entry.BranchId,
                        ApplicationNo = $"IMP-APP-{raw14}",
                        ApplicationDate = sancDate,
                        CustomerID = dto.CustomerID,
                        LoanRateID = entry.Scheme.LoanRateID,
                        RequestedAmount = sancAmt,
                        InterestRate = effRate,
                        DurationMonths = effDur,
                        InstallmentFrequency = string.IsNullOrWhiteSpace(dto.InstallmentFrequency) ? "Monthly" : dto.InstallmentFrequency.Trim(),
                        InstallmentAmount = dto.InstallmentAmount,
                        NoOfInstallments = effDur,
                        FirstInstallmentDate = firstInst,
                        MaturityDate = matDate,
                        Guarantor1CustomerID = dto.Guarantor1CustomerID > 0 ? dto.Guarantor1CustomerID : null,
                        Guarantor2CustomerID = dto.Guarantor2CustomerID > 0 ? dto.Guarantor2CustomerID : null,
                        SecurityValue = dto.SecurityValue,
                        LoanAccountNo = formattedAccNo,
                        LegacyAccountNumber = cleanLeg,
                        SanctionStatus = "Sanctioned",
                        SanctionNo = $"IMP-SANC-{raw14}",
                        SanctionDate = sancDate,
                        ResolutionNo = string.IsNullOrWhiteSpace(dto.ResolutionNo) ? null : dto.ResolutionNo.Trim(),
                        SanctionedAmount = sancAmt,
                        SanctionedInterestRate = effRate,
                        SanctionedDurationMonths = effDur,
                        SanctionedInstallmentAmount = dto.InstallmentAmount,
                        SanctionedByUserID = userId,
                        SanctionedByName = username
                    };
                    _context.LoanApplications.Add(app);
                    await _context.SaveChangesAsync();

                    var loanAcc = new LoanAccount
                    {
                        BranchID = entry.BranchId,
                        LoanApplicationID = app.LoanApplicationID,
                        CustomerID = dto.CustomerID,
                        LoanRateID = entry.Scheme.LoanRateID,
                        LoanAccountNo = formattedAccNo,
                        LegacyAccountNumber = cleanLeg,
                        PrincipalBalance = dto.DisbursementAmount,
                        PurePrincipalBalance = dto.DisbursementAmount,
                        InterestBalance = 0m,
                        OverdueInterestBalance = 0m,
                        OpeningDate = disbDate,
                        LoanDisbursementDate = disbDate,
                        SanctionDate = sancDate,
                        ResolutionNo = app.ResolutionNo,
                        SanctionedAmount = sancAmt,
                        InterestRate = effRate,
                        DurationMonths = effDur,
                        InstallmentAmount = dto.InstallmentAmount,
                        NoOfInstallments = effDur,
                        FirstInstallmentDate = firstInst,
                        MaturityDate = matDate,
                        InstallmentFrequency = app.InstallmentFrequency,
                        LastInterestPostingDate = disbDate,
                        Guarantor1CustomerID = app.Guarantor1CustomerID,
                        Guarantor2CustomerID = app.Guarantor2CustomerID,
                        SecurityValue = dto.SecurityValue,
                        IsOpeningBalance = false,
                        Status = "Active"
                    };
                    _context.LoanAccounts.Add(loanAcc);
                    await _context.SaveChangesAsync();

                    string vchType = entry.NormMode == "Saving Transfer" ? "Journal" : "Payment";
                    string vchNo = $"IMP-LDISB-{disbDate:yyyyMMdd}-{loanAcc.LoanAccountID}";
                    var vch = new Voucher
                    {
                        BranchID = entry.BranchId,
                        VoucherNo = vchNo,
                        VoucherDate = disbDate,
                        VoucherType = vchType,
                        TotalAmount = dto.DisbursementAmount,
                        Narration = string.IsNullOrWhiteSpace(dto.Remarks)
                            ? $"कर्ज वाटप इम्पोर्ट ({monthLabel}) - खाते: {formattedAccNo}" + (cleanLeg != null ? $" (जुने: {cleanLeg})" : "")
                            : dto.Remarks.Trim(),
                        Status = "Approved",
                        CreatedBy = userId,
                        CreatedOn = DateTime.UtcNow,
                        ApprovedBy = userId,
                        ApprovedOn = DateTime.UtcNow
                    };
                    _context.Vouchers.Add(vch);
                    await _context.SaveChangesAsync();

                    var details = new List<VoucherDetail>
                    {
                        new()
                        {
                            VoucherID = vch.VoucherID,
                            LedgerID = entry.Scheme.LoanLedgerID!.Value,
                            DrCr = "Dr",
                            Amount = dto.DisbursementAmount,
                            CustomerID = dto.CustomerID
                        },
                        new()
                        {
                            VoucherID = vch.VoucherID,
                            LedgerID = entry.PaymentLedgerId,
                            DrCr = "Cr",
                            Amount = dto.NetAmountPaid,
                            CustomerID = dto.CustomerID
                        }
                    };

                    var dedPairs = new (string Kind, decimal Amt)[]
                    {
                        ("Share", dto.ShareDeduction),
                        ("Processing", dto.ProcessingFee),
                        ("Insurance", dto.InsuranceDeduction),
                        ("Stationery", dto.StationeryCharges),
                        ("Other", dto.OtherDeductions)
                    };
                    var disbDedRows = new List<LoanDisbursementDeduction>();
                    foreach (var dp in dedPairs)
                    {
                        if (dp.Amt > 0m)
                        {
                            int dedLedgerId = ResolveDeductionLedgerId(dp.Kind, entry.Scheme, allLedgers, shareLedger);
                            if (dedLedgerId <= 0)
                            {
                                throw new InvalidOperationException($"कपात '{dp.Kind}' (₹{dp.Amt:N2}) साठी वैध लेजर खाते सापडले नाही.");
                            }
                            details.Add(new VoucherDetail
                            {
                                VoucherID = vch.VoucherID,
                                LedgerID = dedLedgerId,
                                DrCr = "Cr",
                                Amount = dp.Amt,
                                CustomerID = dto.CustomerID
                            });
                            disbDedRows.Add(new LoanDisbursementDeduction
                            {
                                LedgerID = dedLedgerId,
                                Amount = dp.Amt
                            });
                        }
                    }

                    decimal sumDr = details.Where(d => d.DrCr == "Dr").Sum(d => d.Amount);
                    decimal sumCr = details.Where(d => d.DrCr == "Cr").Sum(d => d.Amount);
                    if (Math.Abs(sumDr - sumCr) > 0.01m)
                    {
                        throw new InvalidOperationException($"व्हाउचर असंतुलित (Dr: {sumDr:N2} != Cr: {sumCr:N2}).");
                    }

                    _context.VoucherDetails.AddRange(details);

                    if (entry.NormMode == "Saving Transfer" && entry.TargetSaving != null)
                    {
                        entry.TargetSaving.CurrentBalance += dto.NetAmountPaid;
                        _context.SavingTransactions.Add(new SavingTransaction
                        {
                            SavingAccountID = entry.TargetSaving.SavingAccountID,
                            CustomerID = entry.TargetSaving.CustomerID,
                            BranchID = entry.BranchId,
                            VoucherID = vch.VoucherID,
                            TransactionDate = disbDate,
                            TransactionType = "Deposit",
                            PaymentMode = "Transfer",
                            Amount = dto.NetAmountPaid,
                            BalanceAfterTxn = entry.TargetSaving.CurrentBalance,
                            Narration = $"कर्ज वाटप जमा ({formattedAccNo})",
                            CreatedBy = userId,
                            CreatedOn = DateTime.Now
                        });
                    }

                    var disb = new LoanDisbursement
                    {
                        BranchID = entry.BranchId,
                        LoanAccountID = loanAcc.LoanAccountID,
                        DisbursementDate = disbDate,
                        SanctionedAmount = sancAmt,
                        DisbursementAmount = dto.DisbursementAmount,
                        ShareDeduction = dto.ShareDeduction,
                        ProcessingFee = dto.ProcessingFee,
                        InsuranceDeduction = dto.InsuranceDeduction,
                        StationeryCharges = dto.StationeryCharges,
                        OtherDeductions = dto.OtherDeductions,
                        NetAmountPaid = dto.NetAmountPaid,
                        PaymentMode = entry.NormMode,
                        BankAccountLedgerID = entry.NormMode == "Bank" ? entry.PaymentLedgerId : null,
                        ChequeNo = string.IsNullOrWhiteSpace(dto.ChequeNo) ? null : dto.ChequeNo.Trim(),
                        TransferToSavingAccountNo = entry.TargetSaving?.AccountNo,
                        VoucherID = vch.VoucherID,
                        LoanInstallmentType = string.IsNullOrWhiteSpace(dto.LoanInstallmentType) ? "कर्जावरती" : dto.LoanInstallmentType.Trim(),
                        Remarks = vch.Narration,
                        Deductions = disbDedRows
                    };
                    _context.LoanDisbursements.Add(disb);
                    await _context.SaveChangesAsync();

                    createdList.Add(new
                    {
                        loanAccountID = loanAcc.LoanAccountID,
                        loanAccountNo = formattedAccNo,
                        legacyAccountNumber = cleanLeg,
                        branchID = entry.BranchId,
                        disbursementAmount = dto.DisbursementAmount,
                        voucherNo = vchNo
                    });
                }

                _context.AuditLogs.Add(new AuditLog
                {
                    UserID = userId,
                    Username = username,
                    Action = "LOAN_MONTHLY_DISBURSEMENT_IMPORT",
                    EntityName = "LoanDisbursement",
                    EntityID = $"{request.Year}-{request.Month:D2}",
                    Timestamp = DateTime.Now,
                    IPAddress = HttpContext?.Connection?.RemoteIpAddress?.ToString() ?? "127.0.0.1",
                    Details = $"{monthLabel} कर्ज वाटप एक्सेल इम्पोर्ट: {createdList.Count} कर्जे, एकूण ₹{ordered.Sum(x => x.Dto.DisbursementAmount):N2}",
                    Status = "SUCCESS"
                });
                await _context.SaveChangesAsync();

                if (transaction != null) await transaction.CommitAsync();

                return Ok(new
                {
                    success = true,
                    monthLabel,
                    importedCount = createdList.Count,
                    skippedCount = rowErrors.Count,
                    totalDisbursed = ordered.Sum(x => x.Dto.DisbursementAmount),
                    accounts = createdList,
                    rowErrors,
                    message = $"{monthLabel} मधील {createdList.Count} नवीन कर्ज वाटप नोंदी व लेखा व्हाउचर्स यशस्वीरित्या जतन झाले!"
                });
            }
            catch (Exception ex)
            {
                if (transaction != null) await transaction.RollbackAsync();
                return StatusCode(500, new
                {
                    message = "कर्ज वाटप बल्क इम्पोर्ट करताना तांत्रिक त्रुटी आली: " + (ex.InnerException?.Message ?? ex.Message)
                });
            }
            finally
            {
                if (transaction != null) await transaction.DisposeAsync();
            }
        }

        // POST: api/LoanPostOpeningImport/collections
        [HttpPost("collections")]
        public async Task<IActionResult> ImportMonthlyCollections([FromBody] PostOpeningCollectionImportRequest request)
        {
            if (request == null || request.Items == null || request.Items.Count == 0)
            {
                return BadRequest(new { message = "इम्पोर्ट करण्यासाठी एकही कर्ज वसुली पावती प्राप्त झाली नाही." });
            }

            if (request.Month < 1 || request.Month > 12 || request.Year < 2000 || request.Year > 2100)
            {
                return BadRequest(new { message = "कृपया वैध महिना आणि वर्ष निवडा." });
            }

            var fy = await ResolveTargetFinancialYearAsync(request.FinancialYearID);
            if (fy == null) return BadRequest(new { message = "सक्रिय आर्थिक वर्ष सापडले नाही." });
            if (fy.IsClosed) return BadRequest(new { message = $"आर्थिक वर्ष ({fy.YearCode}) बंद झालेले असल्याने इम्पोर्ट करता येत नाही." });

            DateTime monthStart = new DateTime(request.Year, request.Month, 1);
            DateTime monthEnd = monthStart.AddMonths(1).AddDays(-1);
            string monthLabel = $"{(MarathiMonthNames.TryGetValue(request.Month, out var mLbl) ? mLbl : monthStart.ToString("MMM"))} {request.Year}";

            if (monthEnd < fy.StartDate.Date || monthStart > fy.EndDate.Date)
            {
                return BadRequest(new { message = $"निवडलेला महिना ({monthLabel}) चालू आर्थिक वर्षात ({fy.StartDate:dd/MM/yyyy} ते {fy.EndDate:dd/MM/yyyy}) नाही." });
            }

            DateTime effectiveMinDate = monthStart < fy.StartDate.Date ? fy.StartDate.Date : monthStart;
            DateTime effectiveMaxDate = monthEnd > fy.EndDate.Date ? fy.EndDate.Date : monthEnd;

            bool isHo = User?.Identity?.IsAuthenticated == true ? User.IsHeadOfficeAdmin() : true;
            int operatingBranchId = User?.Identity?.IsAuthenticated == true
                ? User.ResolveBranchId(request.DefaultBranchID)
                : (request.DefaultBranchID.HasValue && request.DefaultBranchID.Value > 0 ? request.DefaultBranchID.Value : 1);

            var activeBranches = await _context.Branches.AsNoTracking()
                .Where(b => b.IsActive)
                .ToDictionaryAsync(b => b.BranchID, b => b);
            var allLedgers = await _context.Ledgers.Include(l => l.AccountGroup).AsNoTracking().ToListAsync();
            var ledgerMap = allLedgers.ToDictionary(l => l.LedgerID, l => l);

            var allLoanAccounts = await _context.LoanAccounts
                .Include(a => a.LoanRate)
                .ToListAsync();
            var loanById = allLoanAccounts.ToDictionary(a => a.LoanAccountID, a => a);

            var existingReceipts = await _context.LoanCollections.AsNoTracking()
                .Where(c => c.CollectionDate >= effectiveMinDate && c.CollectionDate <= effectiveMaxDate && c.ReceiptNo != null && c.ReceiptNo != "")
                .Select(c => new { c.LoanAccountID, c.CollectionDate, Rec = c.ReceiptNo! })
                .ToListAsync();
            var existingRecSet = existingReceipts
                .Select(x => $"{x.LoanAccountID}::{x.CollectionDate:yyyyMMdd}::{x.Rec.Trim().ToUpperInvariant()}")
                .ToHashSet(StringComparer.OrdinalIgnoreCase);

            var savingAccounts = await _context.SavingAccountMasters
                .Where(s => s.Status == "Active")
                .ToListAsync();

            // Sort chronologically BEFORE running cumulative principal & saving balance validation!
            var indexedItems = request.Items
                .Select((dto, idx) => (Dto: dto, RowNo: dto.RowIndex > 0 ? dto.RowIndex : (idx + 1)))
                .OrderBy(x => x.Dto.CollectionDate.Date)
                .ThenBy(x => x.RowNo)
                .ToList();

            var simLoanPrincipal = allLoanAccounts.ToDictionary(a => a.LoanAccountID, a => a.PrincipalBalance);
            var simSavingBalance = savingAccounts.ToDictionary(s => s.SavingAccountID, s => s.CurrentBalance);
            var batchRecSet = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            var rowErrors = new List<object>();
            var validRows = new List<(PostOpeningCollectionRowDto Dto, int RowNo, int BranchId, LoanAccount Loan, int PaymentLedgerId, SavingAccountMaster? SourceSaving, string NormMode)>();

            foreach (var entry in indexedItems)
            {
                var item = entry.Dto;
                int rowNo = entry.RowNo;
                var errs = new List<string>();

                int rowBranchId = isHo && item.BranchID > 0 ? item.BranchID : operatingBranchId;
                if (!isHo && item.BranchID > 0 && item.BranchID != operatingBranchId)
                {
                    errs.Add($"दुसऱ्या शाखेचा (BranchID: {item.BranchID}) डेटा अपलोड करण्याची परवानगी नाही.");
                }
                else if (activeBranches.Count > 0 && !activeBranches.ContainsKey(rowBranchId))
                {
                    errs.Add($"अवैध किंवा निष्क्रिय शाखा क्र. ({rowBranchId}).");
                }

                DateTime cDate = item.CollectionDate.Date;
                if (cDate < effectiveMinDate || cDate > effectiveMaxDate)
                {
                    errs.Add($"वसुली दिनांक ({cDate:dd/MM/yyyy}) निवडलेल्या महिन्यात ({monthLabel}: {effectiveMinDate:dd/MM/yyyy} ते {effectiveMaxDate:dd/MM/yyyy}) नाही.");
                }

                LoanAccount? matchedLoan = null;
                if (item.LoanAccountID.HasValue && item.LoanAccountID.Value > 0)
                {
                    loanById.TryGetValue(item.LoanAccountID.Value, out matchedLoan);
                }
                if (matchedLoan == null && !string.IsNullOrWhiteSpace(item.LoanAccountOrLegacyNo))
                {
                    string q = item.LoanAccountOrLegacyNo.Trim();
                    string qDigits = new string(q.Where(char.IsDigit).ToArray());
                    matchedLoan = allLoanAccounts.FirstOrDefault(a =>
                        string.Equals(a.LoanAccountNo, q, StringComparison.OrdinalIgnoreCase) ||
                        (qDigits.Length == 14 && new string((a.LoanAccountNo ?? "").Where(char.IsDigit).ToArray()) == qDigits) ||
                        (a.BranchID == rowBranchId && string.Equals(a.LegacyAccountNumber, q, StringComparison.OrdinalIgnoreCase)))
                        ?? allLoanAccounts.FirstOrDefault(a => string.Equals(a.LegacyAccountNumber, q, StringComparison.OrdinalIgnoreCase));
                }

                if (matchedLoan == null)
                {
                    errs.Add($"कर्ज खाते सापडले नाही ('{item.LoanAccountOrLegacyNo ?? "-"}').");
                }
                else if (matchedLoan.LoanRate == null || !matchedLoan.LoanRate.LoanLedgerID.HasValue || matchedLoan.LoanRate.LoanLedgerID.Value <= 0)
                {
                    errs.Add($"कर्ज खात्याच्या योजनेला मुद्दल लेजर जोडलेले नाही.");
                }
                else if (cDate < matchedLoan.OpeningDate.Date)
                {
                    errs.Add($"वसुली दिनांक ({cDate:dd/MM/yyyy}) कर्ज सुरू होण्याच्या तारखेपूर्वीचा ({matchedLoan.OpeningDate:dd/MM/yyyy}) असू शकत नाही.");
                }

                decimal splitSum = item.PrincipalCollected + item.InterestCollected + item.ReceivableInterestCollected +
                                   item.PenaltyInterestCollected + item.SurchargeCollected + item.ExpensesCollected;
                if (item.TotalAmountReceived <= 0m)
                {
                    errs.Add("एकूण वसूल रक्कम ० पेक्षा जास्त असावी.");
                }
                else if (Math.Abs(item.TotalAmountReceived - splitSum) > 0.05m)
                {
                    errs.Add($"एकूण रक्कम (₹{item.TotalAmountReceived:N2}) आणि विभागणी बेरीज (₹{splitSum:N2}) जुळत नाही.");
                }

                if ((item.InterestCollected > 0m || item.ReceivableInterestCollected > 0m || item.PenaltyInterestCollected > 0m) &&
                    matchedLoan?.LoanRate != null && (!matchedLoan.LoanRate.InterestLedgerID.HasValue || matchedLoan.LoanRate.InterestLedgerID.Value <= 0))
                {
                    errs.Add($"कर्ज योजना '{matchedLoan.LoanRate.LoanType}' ला व्याज उत्पन्न लेजर जोडलेले नाही.");
                }

                string cleanRec = (item.ReceiptNo ?? "").Trim();
                if (string.IsNullOrEmpty(cleanRec))
                {
                    errs.Add("जुना पावती क्र. (ReceiptNo) आवश्यक आहे.");
                }
                else if (matchedLoan != null)
                {
                    string recKey = $"{matchedLoan.LoanAccountID}::{cDate:yyyyMMdd}::{cleanRec.ToUpperInvariant()}";
                    if (existingRecSet.Contains(recKey))
                    {
                        errs.Add($"पावती क्र. '{cleanRec}' ({cDate:dd/MM/yyyy}) या कर्जावर आधीच नोंदवलेली आहे.");
                    }
                    else if (!batchRecSet.Add(recKey))
                    {
                        errs.Add($"पावती क्र. '{cleanRec}' या फाइलमध्ये पुनरावृत्ती झाली आहे.");
                    }
                }

                if (matchedLoan != null && errs.Count == 0)
                {
                    decimal remPrin = simLoanPrincipal[matchedLoan.LoanAccountID];
                    if (item.PrincipalCollected > remPrin + 0.01m)
                    {
                        errs.Add($"जमा मुद्दल (₹{item.PrincipalCollected:N2}) शिल्लक मुद्दलापेक्षा (₹{remPrin:N2}) जास्त आहे.");
                    }
                }

                string rawMode = (item.PaymentMode ?? "Cash").Trim();
                string normMode = rawMode.Contains("Saving", StringComparison.OrdinalIgnoreCase) || rawMode.Contains("बचत")
                    ? "Saving Transfer"
                    : (rawMode.Contains("Bank", StringComparison.OrdinalIgnoreCase) || rawMode.Contains("बँक") ? "Bank" : "Cash");

                int payLedgerId = 0;
                SavingAccountMaster? srcSaving = null;
                if (normMode == "Cash")
                {
                    payLedgerId = await ResolveCashLedgerIdAsync(rowBranchId, activeBranches, allLedgers);
                    if (payLedgerId <= 0) errs.Add("शाखेसाठी रोख लेजर सापडले नाही.");
                }
                else if (normMode == "Bank")
                {
                    if (!item.BankAccountLedgerID.HasValue || item.BankAccountLedgerID.Value <= 0 || !ledgerMap.ContainsKey(item.BankAccountLedgerID.Value))
                    {
                        errs.Add("बँक मोडसाठी वैध बँक लेजर निवडणे आवश्यक आहे.");
                    }
                    else
                    {
                        payLedgerId = item.BankAccountLedgerID.Value;
                    }
                }
                else
                {
                    string savNo = (item.TransferFromSavingAccountNo ?? "").Trim();
                    srcSaving = item.SavingAccountID.HasValue && item.SavingAccountID.Value > 0
                        ? savingAccounts.FirstOrDefault(s => s.SavingAccountID == item.SavingAccountID.Value)
                        : (!string.IsNullOrEmpty(savNo)
                            ? savingAccounts.FirstOrDefault(s =>
                                string.Equals(s.AccountNo, savNo, StringComparison.OrdinalIgnoreCase) ||
                                string.Equals(s.AccountNo?.Replace("-", ""), savNo.Replace("-", ""), StringComparison.OrdinalIgnoreCase) ||
                                (s.BranchID == rowBranchId && string.Equals(s.OldAccountNo, savNo, StringComparison.OrdinalIgnoreCase)))
                            : (matchedLoan?.CustomerID.HasValue == true
                                ? savingAccounts.FirstOrDefault(s => s.CustomerID == matchedLoan.CustomerID && s.BranchID == rowBranchId)
                                : null));

                    if (srcSaving == null || srcSaving.LedgerID <= 0)
                    {
                        errs.Add("बचत खाते ट्रान्सफरसाठी वैध बचत खाते सापडले नाही.");
                    }
                    else
                    {
                        decimal availSav = simSavingBalance[srcSaving.SavingAccountID];
                        if (availSav + 0.01m < item.TotalAmountReceived)
                        {
                            errs.Add($"बचत खात्यात पुरेशी शिल्लक नाही (उपलब्ध: ₹{availSav:N2}, आवश्यक: ₹{item.TotalAmountReceived:N2}).");
                        }
                        payLedgerId = srcSaving.LedgerID;
                    }
                }

                if (errs.Count > 0 || matchedLoan == null)
                {
                    rowErrors.Add(new { rowIndex = rowNo, errors = errs });
                }
                else
                {
                    simLoanPrincipal[matchedLoan.LoanAccountID] = Math.Max(0m, simLoanPrincipal[matchedLoan.LoanAccountID] - item.PrincipalCollected);
                    if (srcSaving != null)
                    {
                        simSavingBalance[srcSaving.SavingAccountID] -= item.TotalAmountReceived;
                    }
                    validRows.Add((item, rowNo, rowBranchId, matchedLoan, payLedgerId, srcSaving, normMode));
                }
            }

            if (rowErrors.Count > 0 && !request.SaveValidOnly)
            {
                return BadRequest(new
                {
                    message = $"{monthLabel} वसुली फाइलमध्ये {rowErrors.Count} ओळींमध्ये त्रुटी आहेत. कृपया दुरुस्त करा.",
                    rowErrors
                });
            }

            if (validRows.Count == 0)
            {
                return BadRequest(new { message = "इम्पोर्ट करण्यासाठी एकही वैध कर्ज वसुली पावती सापडली नाही.", rowErrors });
            }

            Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction? transaction = null;
            if (_context.Database.IsRelational())
            {
                transaction = await _context.Database.BeginTransactionAsync();
            }

            try
            {
                int userId = User?.Identity?.IsAuthenticated == true ? User.GetUserId() : 1;
                string username = User?.Identity?.IsAuthenticated == true ? User.GetUsername() : "System";

                foreach (var entry in validRows)
                {
                    var dto = entry.Dto;
                    var loan = entry.Loan;
                    var scheme = loan.LoanRate!;
                    DateTime collDate = DateTime.SpecifyKind(dto.CollectionDate.Date, DateTimeKind.Unspecified);
                    string cleanRec = dto.ReceiptNo.Trim();

                    string vchType = entry.NormMode == "Saving Transfer" ? "Journal" : "Receipt";
                    string vchNo = $"IMP-LCOLL-{collDate:yyyyMMdd}-{loan.LoanAccountID}-{cleanRec}";
                    var vch = new Voucher
                    {
                        BranchID = entry.BranchId,
                        VoucherNo = vchNo,
                        VoucherDate = collDate,
                        VoucherType = vchType,
                        TotalAmount = dto.TotalAmountReceived,
                        Narration = string.IsNullOrWhiteSpace(dto.Remarks)
                            ? $"कर्ज वसुली इम्पोर्ट ({monthLabel}) - पावती: {cleanRec}, खाते: {loan.LoanAccountNo}"
                            : dto.Remarks.Trim(),
                        Status = "Approved",
                        CreatedBy = userId,
                        CreatedOn = DateTime.UtcNow,
                        ApprovedBy = userId,
                        ApprovedOn = DateTime.UtcNow
                    };
                    _context.Vouchers.Add(vch);
                    await _context.SaveChangesAsync();

                    var details = new List<VoucherDetail>
                    {
                        new()
                        {
                            VoucherID = vch.VoucherID,
                            LedgerID = entry.PaymentLedgerId,
                            DrCr = "Dr",
                            Amount = dto.TotalAmountReceived,
                            CustomerID = loan.CustomerID
                        }
                    };

                    int prinLedger = scheme.LoanLedgerID!.Value;
                    int intLedger = scheme.InterestLedgerID ?? prinLedger;
                    int recIntLedger = scheme.ReceivableInterestLedgerID ?? intLedger;
                    int penalLedger = scheme.OverdueInterestLedgerID ?? intLedger;
                    int surLedger = scheme.SurchargeLedgerID ?? scheme.RecoveryFeeLedgerID ?? intLedger;
                    int expLedger = scheme.RecoveryFeeLedgerID ?? scheme.NoticeFeeLedgerID ?? surLedger;

                    void AddCreditIfPositive(int lId, decimal amt)
                    {
                        if (amt > 0m)
                        {
                            details.Add(new VoucherDetail
                            {
                                VoucherID = vch.VoucherID,
                                LedgerID = lId,
                                DrCr = "Cr",
                                Amount = amt,
                                CustomerID = loan.CustomerID
                            });
                        }
                    }

                    AddCreditIfPositive(prinLedger, dto.PrincipalCollected);
                    AddCreditIfPositive(intLedger, dto.InterestCollected);
                    AddCreditIfPositive(recIntLedger, dto.ReceivableInterestCollected);
                    AddCreditIfPositive(penalLedger, dto.PenaltyInterestCollected);
                    AddCreditIfPositive(surLedger, dto.SurchargeCollected);
                    AddCreditIfPositive(expLedger, dto.ExpensesCollected);

                    decimal sumDr = details.Where(d => d.DrCr == "Dr").Sum(d => d.Amount);
                    decimal sumCr = details.Where(d => d.DrCr == "Cr").Sum(d => d.Amount);
                    if (Math.Abs(sumDr - sumCr) > 0.01m)
                    {
                        throw new InvalidOperationException($"वसुली व्हाउचर असंतुलित (Dr: {sumDr:N2} != Cr: {sumCr:N2}).");
                    }
                    _context.VoucherDetails.AddRange(details);

                    if (entry.NormMode == "Saving Transfer" && entry.SourceSaving != null)
                    {
                        entry.SourceSaving.CurrentBalance -= dto.TotalAmountReceived;
                        _context.SavingTransactions.Add(new SavingTransaction
                        {
                            SavingAccountID = entry.SourceSaving.SavingAccountID,
                            CustomerID = entry.SourceSaving.CustomerID,
                            BranchID = entry.BranchId,
                            VoucherID = vch.VoucherID,
                            TransactionDate = collDate,
                            TransactionType = "Withdrawal",
                            PaymentMode = "Transfer",
                            Amount = dto.TotalAmountReceived,
                            BalanceAfterTxn = entry.SourceSaving.CurrentBalance,
                            Narration = $"कर्ज हप्ता वसुली वर्ग ({loan.LoanAccountNo}, पावती: {cleanRec})",
                            CreatedBy = userId,
                            CreatedOn = DateTime.Now
                        });
                    }

                    loan.PrincipalBalance = Math.Max(0m, loan.PrincipalBalance - dto.PrincipalCollected);
                    loan.PurePrincipalBalance = Math.Max(0m, loan.PurePrincipalBalance - dto.PrincipalCollected);
                    if (dto.ReceivableInterestCollected > 0m)
                    {
                        loan.InterestBalance = Math.Max(0m, loan.InterestBalance - dto.ReceivableInterestCollected);
                    }
                    if (dto.PenaltyInterestCollected > 0m && loan.OverdueInterestBalance > 0m)
                    {
                        loan.OverdueInterestBalance = Math.Max(0m, loan.OverdueInterestBalance - dto.PenaltyInterestCollected);
                    }
                    if (!loan.LastInstallmentPaidDate.HasValue || collDate >= loan.LastInstallmentPaidDate.Value.Date)
                    {
                        loan.LastInstallmentPaidDate = collDate;
                    }
                    if (dto.InterestCollected > 0m && (!loan.LastInterestPostingDate.HasValue || collDate > loan.LastInterestPostingDate.Value.Date))
                    {
                        loan.LastInterestPostingDate = collDate;
                    }
                    if (loan.PrincipalBalance <= 0.01m && loan.InterestBalance <= 0.01m)
                    {
                        loan.PrincipalBalance = 0m;
                        loan.PurePrincipalBalance = 0m;
                        loan.Status = "Closed";
                    }

                    var coll = new LoanCollection
                    {
                        LoanAccountID = loan.LoanAccountID,
                        BranchID = entry.BranchId,
                        HomeBranchID = loan.BranchID,
                        IsCrossBranch = entry.BranchId != loan.BranchID,
                        CreatedByUserID = userId,
                        CollectingCashierID = userId,
                        CollectionDate = collDate,
                        ReceiptNo = cleanRec,
                        TotalAmountReceived = dto.TotalAmountReceived,
                        PrincipalCollected = dto.PrincipalCollected,
                        InterestCollected = dto.InterestCollected,
                        ReceivableInterestCollected = dto.ReceivableInterestCollected,
                        PenaltyInterestCollected = dto.PenaltyInterestCollected,
                        SurchargeCollected = dto.SurchargeCollected,
                        ExpensesCollected = dto.ExpensesCollected,
                        InterestWaived = dto.InterestWaived,
                        PenaltyWaived = dto.PenaltyWaived,
                        PaymentMode = entry.NormMode,
                        BankAccountLedgerID = entry.NormMode == "Bank" ? entry.PaymentLedgerId : null,
                        ChequeNo = string.IsNullOrWhiteSpace(dto.ChequeNo) ? null : dto.ChequeNo.Trim(),
                        SourceSavingAccountID = entry.SourceSaving?.SavingAccountID,
                        TransferFromSavingAccountNo = entry.SourceSaving?.AccountNo,
                        VoucherID = vch.VoucherID,
                        Remarks = vch.Narration
                    };
                    _context.LoanCollections.Add(coll);
                    await _context.SaveChangesAsync();
                }

                _context.AuditLogs.Add(new AuditLog
                {
                    UserID = userId,
                    Username = username,
                    Action = "LOAN_MONTHLY_COLLECTION_IMPORT",
                    EntityName = "LoanCollection",
                    EntityID = $"{request.Year}-{request.Month:D2}",
                    Timestamp = DateTime.Now,
                    IPAddress = HttpContext?.Connection?.RemoteIpAddress?.ToString() ?? "127.0.0.1",
                    Details = $"{monthLabel} कर्ज वसुली एक्सेल इम्पोर्ट: {validRows.Count} पावत्या, एकूण ₹{validRows.Sum(x => x.Dto.TotalAmountReceived):N2}",
                    Status = "SUCCESS"
                });
                await _context.SaveChangesAsync();

                if (transaction != null) await transaction.CommitAsync();

                return Ok(new
                {
                    success = true,
                    monthLabel,
                    importedCount = validRows.Count,
                    skippedCount = rowErrors.Count,
                    totalCollected = validRows.Sum(x => x.Dto.TotalAmountReceived),
                    totalPrincipalCollected = validRows.Sum(x => x.Dto.PrincipalCollected),
                    rowErrors,
                    message = $"{monthLabel} मधील {validRows.Count} कर्ज वसुली पावत्या व लेखा व्हाउचर्स यशस्वीरित्या जतन झाले!"
                });
            }
            catch (Exception ex)
            {
                if (transaction != null) await transaction.RollbackAsync();
                return StatusCode(500, new
                {
                    message = "कर्ज वसुली बल्क इम्पोर्ट करताना तांत्रिक त्रुटी आली: " + (ex.InnerException?.Message ?? ex.Message)
                });
            }
            finally
            {
                if (transaction != null) await transaction.DisposeAsync();
            }
        }
    }
}
