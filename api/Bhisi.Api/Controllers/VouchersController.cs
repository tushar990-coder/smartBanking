using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ModelBinding;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Bhisi.Api.Helpers;
using Bhisi.Api.Services;
using Microsoft.AspNetCore.Authorization;

namespace Bhisi.Api.Controllers
{
    [Route("api/[controller]")]
    [ApiController]
    [EnforceBranchScope]
    [Authorize]
    public class VouchersController : ControllerBase
    {
        private readonly AppDbContext _context;
        private readonly VoucherRollbackAndDeleteService _rollbackService;
        private readonly IMemoryCache? _cache;

        public VouchersController(
            AppDbContext context,
            VoucherRollbackAndDeleteService rollbackService,
            IMemoryCache? cache = null)
        {
            _context = context;
            _rollbackService = rollbackService;
            _cache = cache;
        }

        private DateTime? ResolveActiveLoginDate(DateTime? explicitDate = null)
        {
            var sessionDate = User.GetSessionBusinessDate(Request);
            if (explicitDate.HasValue)
            {
                return sessionDate.HasValue && explicitDate.Value.Date > sessionDate.Value
                    ? sessionDate.Value
                    : explicitDate.Value.Date;
            }
            return sessionDate;
        }

        // GET: api/Vouchers
        [HttpGet]
        public async Task<ActionResult<IEnumerable<Voucher>>> GetVouchers(
            [FromQuery] string? status,
            [FromQuery] int? branchId = null,
            [FromQuery] int? page = null,
            [FromQuery] int? pageSize = null,
            [FromQuery] DateTime? voucherDate = null,
            [FromQuery] string? voucherType = null,
            [FromQuery] string? search = null)
        {
            var query = _context.Vouchers.AsNoTracking().AsQueryable();

            var sessionCutoffEnd = User.ResolveSessionCutoffEnd(Request);
            if (sessionCutoffEnd.HasValue)
            {
                var cutoff = sessionCutoffEnd.Value;
                query = query.Where(v => v.VoucherDate <= cutoff);
            }

            int? effectiveBranch = User.ResolveOptionalBranchId(branchId);
            if (effectiveBranch.HasValue && effectiveBranch.Value > 0)
            {
                query = query.Where(v => v.BranchID == effectiveBranch.Value);
            }
            if (!string.IsNullOrEmpty(status))
            {
                query = query.Where(v => v.Status == status);
                if (status == "Pending")
                {
                    var targetLoginDate = ResolveActiveLoginDate(voucherDate);
                    if (targetLoginDate.HasValue)
                    {
                        query = query.Where(v => v.VoucherDate.Date == targetLoginDate.Value);
                    }
                    query = query.Where(v => (!v.VoucherNo.Contains("-OP-") || v.VoucherNo.StartsWith("PAY-INV-OP-")) &&
                                             !v.VoucherNo.StartsWith("JV-FD-OP-") &&
                                             !v.VoucherNo.StartsWith("REC-FD-OP-") &&
                                             !v.VoucherNo.StartsWith("JV-RD-OP-") &&
                                             !v.VoucherNo.StartsWith("REC-RD-OP-") &&
                                             !v.VoucherNo.StartsWith("JV-SH-OP-") &&
                                             !v.VoucherNo.StartsWith("JV-INV-OP-") &&
                                             v.VoucherType != "Opening" &&
                                             !(v.Narration != null && (v.Narration.Contains("आरंभिक शिल्लक") || v.Narration.Contains("Opening Balance Migration"))));
                }
            }

            if (!string.IsNullOrWhiteSpace(voucherType) && !voucherType.Equals("All", StringComparison.OrdinalIgnoreCase))
            {
                query = query.Where(v => v.VoucherType == voucherType);
            }

            if (!string.IsNullOrWhiteSpace(search))
            {
                string s = search.Trim();
                query = query.Where(v =>
                    v.VoucherNo.Contains(s) ||
                    v.VoucherType.Contains(s) ||
                    (v.Narration != null && v.Narration.Contains(s)) ||
                    v.TotalAmount.ToString().Contains(s) ||
                    (v.Branch != null && v.Branch.BranchName.Contains(s)) ||
                    v.VoucherDetails.Any(vd =>
                        (vd.Ledger != null && vd.Ledger.LedgerName.Contains(s)) ||
                        (vd.Customer != null && (vd.Customer.FirstName.Contains(s) || vd.Customer.LastName.Contains(s) || (vd.Customer.CIFNo != null && vd.Customer.CIFNo.Contains(s)))) ||
                        (vd.SavingAccount != null && vd.SavingAccount.AccountNo.Contains(s))));
            }

            int totalCount = await query.CountAsync();
            Response.Headers["X-Total-Count"] = totalCount.ToString();

            var orderedQuery = query
                                  .AsSplitQuery()
                                  .Include(v => v.Branch)
                                  .Include(v => v.VoucherDetails)
                                  .ThenInclude(d => d.Ledger)
                                  .Include(v => v.VoucherDetails)
                                  .ThenInclude(d => d.Customer)
                                  .Include(v => v.VoucherDetails)
                                  .ThenInclude(d => d.Member)
                                      .ThenInclude(m => m!.Customer)
                                  .Include(v => v.VoucherDetails)
                                  .ThenInclude(d => d.SavingAccount)
                                  .Include(v => v.VoucherDetails)
                                  .ThenInclude(d => d.ChargeLoanAccount)
                                  .OrderByDescending(v => v.VoucherDate)
                                  .ThenByDescending(v => v.VoucherID);

            if (pageSize.HasValue && (pageSize.Value <= 0 || pageSize.Value >= 10000))
            {
                return await orderedQuery.ToListAsync();
            }

            int p = page ?? 1;
            int ps = pageSize ?? 50;
            if (p < 1) p = 1;
            if (ps < 1 || ps > 5000) ps = 50;

            return await orderedQuery.Skip((p - 1) * ps).Take(ps).ToListAsync();
        }

        // GET: api/Vouchers/5
        [HttpGet("{id}")]
        public async Task<ActionResult<Voucher>> GetVoucher(int id)
        {
            var voucher = await _context.Vouchers
                                        .AsNoTracking()
                                        .AsSplitQuery()
                                        .Include(v => v.Branch)
                                        .Include(v => v.VoucherDetails)
                                        .ThenInclude(d => d.Ledger)
                                        .Include(v => v.VoucherDetails)
                                        .ThenInclude(d => d.Customer)
                                        .Include(v => v.VoucherDetails)
                                        .ThenInclude(d => d.Member)
                                            .ThenInclude(m => m!.Customer)
                                        .Include(v => v.VoucherDetails)
                                        .ThenInclude(d => d.SavingAccount)
                                        .Include(v => v.VoucherDetails)
                                        .ThenInclude(d => d.ChargeLoanAccount)
                                        .FirstOrDefaultAsync(v => v.VoucherID == id);

            var sessionCutoffEnd = User.ResolveSessionCutoffEnd(Request);
            if (voucher == null || (sessionCutoffEnd.HasValue && voucher.VoucherDate > sessionCutoffEnd.Value))
            {
                return NotFound();
            }

            if (!User.CanAccessBranch(voucher.BranchID))
            {
                return StatusCode(403, new { message = "आपल्याला इतर शाखेतील व्हाउचर पाहण्याची परवानगी नाही." });
            }

            return voucher;
        }

        // GET: api/Vouchers/saving-control-ledgers
        [HttpGet("saving-control-ledgers")]
        public async Task<ActionResult<object>> GetSavingControlLedgers()
        {
            var ids = await VoucherSavingTransferHelper.GetConfiguredSavingControlLedgerIdsAsync(_context);
            return Ok(new { ledgerIds = ids.OrderBy(id => id).ToList() });
        }

        // GET: api/Vouchers/loan-charge-ledgers
        [HttpGet("loan-charge-ledgers")]
        public async Task<ActionResult<object>> GetLoanChargeLedgers()
        {
            var loanLedgerIds = await VoucherLoanChargeHelper.GetConfiguredLoanPrincipalLedgerIdsAsync(_context);
            var loanPrincipalLedgers = loanLedgerIds.Count > 0
                ? (await _context.Ledgers
                    .AsNoTracking()
                    .Where(l => l.IsActive && loanLedgerIds.Contains(l.LedgerID))
                    .OrderBy(l => l.LedgerID)
                    .Select(l => new
                    {
                        l.LedgerID,
                        l.LedgerName,
                        l.LedgerCode
                    })
                    .ToListAsync())
                : new();

            var incomeLedgers = (await VoucherLoanChargeHelper.GetDynamicIncomeLedgersAsync(_context))
                .Select(l => new
                {
                    l.LedgerID,
                    l.LedgerName,
                    l.LedgerCode,
                    GroupName = l.AccountGroup != null ? l.AccountGroup.GroupName : string.Empty
                })
                .ToList();
            return Ok(new
            {
                loanLedgerIds = loanLedgerIds.OrderBy(id => id).ToList(),
                loanPrincipalLedgers,
                incomeLedgers
            });
        }

        // GET: api/Vouchers/next-number
        [HttpGet("next-number")]
        public async Task<ActionResult<object>> GetNextVoucherNo([FromQuery] string type, [FromQuery] int branchId = 1)
        {
            int effectiveBranchId = User.ResolveRequiredBranchId(branchId);
            string voucherNo = await GenerateVoucherNo(effectiveBranchId, type);
            return Ok(new { nextNumber = voucherNo });
        }

        private async Task<string> GenerateVoucherNo(int branchId, string voucherType)
        {
            var branch = await _context.Branches.FindAsync(branchId);
            string branchCode = branch?.BranchCode ?? "B01";

            string typeCode = "V";
            if (voucherType == "Receipt") typeCode = "REC";
            else if (voucherType == "Payment") typeCode = "PAY";
            else if (voucherType == "Contra") typeCode = "CTR";
            else if (voucherType == "Journal") typeCode = "JNL";

            var activeYear = await Helpers.FinancialYearResolverHelper.ResolveActiveFinancialYearAsync(_context, null, null, User);
            string fy = Helpers.FinancialYearResolverHelper.FormatShortFyCode(activeYear, "25-26");

            // Standard Core Banking Format: BR01/25-26/REC/000001
            string prefix = $"{branchCode}/{fy}/{typeCode}/";
            string altPrefix = $"{branchCode}-{typeCode}-{fy}-";

            var existingNos = await _context.Vouchers
                .Where(v => v.BranchID == branchId && v.VoucherType == voucherType && v.VoucherNo != null)
                .Select(v => v.VoucherNo)
                .ToListAsync();

            int maxNum = 0;
            foreach (var no in existingNos)
            {
                if (string.IsNullOrWhiteSpace(no)) continue;

                string numStr = "";
                if (no.StartsWith(prefix))
                {
                    numStr = no.Substring(prefix.Length);
                }
                else if (no.StartsWith(altPrefix))
                {
                    numStr = no.Substring(altPrefix.Length);
                }
                else
                {
                    // Fallback numeric extraction from last part after '/' or '-'
                    var parts = no.Split('/', '-');
                    if (parts.Length > 0)
                    {
                        numStr = parts[^1];
                    }
                }

                if (int.TryParse(numStr, out int num))
                {
                    if (num > maxNum) maxNum = num;
                }
            }

            return $"{prefix}{(maxNum + 1):D6}";
        }

        private async Task<string?> ValidateVoucherTypeAndLedgersAsync(Voucher voucher, int branchId, int? excludeVoucherId = null)
        {
            if (voucher.VoucherDetails == null || !voucher.VoucherDetails.Any())
            {
                return "कृपया किमान एक व्हाउचर ओळ जोडा.";
            }

            string vType = (voucher.VoucherType ?? string.Empty).Trim();
            if (vType != "Receipt" && vType != "Payment" && vType != "Journal" && vType != "Contra" && vType != "Opening")
            {
                return $"अवैध व्हाउचर प्रकार: '{vType}'. कृपया Receipt, Payment, Journal किंवा Contra निवडा.";
            }

            var ledgerIds = voucher.VoucherDetails.Select(d => d.LedgerID).Distinct().ToList();
            if (ledgerIds.Any(id => id <= 0))
            {
                return "कृपया सर्व ओळींसाठी वैध खाते (Ledger) निवडा.";
            }

            var ledgersMap = await _context.Ledgers
                .AsNoTracking()
                .Include(l => l.AccountGroup)
                .Where(l => ledgerIds.Contains(l.LedgerID))
                .ToDictionaryAsync(l => l.LedgerID);

            foreach (var d in voucher.VoucherDetails)
            {
                if (!ledgersMap.ContainsKey(d.LedgerID))
                {
                    return $"निवडलेले खाते (ID: {d.LedgerID}) सिस्टीममध्ये सापडले नाही.";
                }
            }

            var savingLinkError = await VoucherSavingTransferHelper.ValidateAndNormalizeVoucherSavingLinksAsync(_context, voucher, branchId);
            if (!string.IsNullOrEmpty(savingLinkError))
            {
                return savingLinkError;
            }

            var loanChargeError = await VoucherLoanChargeHelper.ValidateAndNormalizeVoucherLoanChargeLinksAsync(_context, voucher, branchId);
            if (!string.IsNullOrEmpty(loanChargeError))
            {
                return loanChargeError;
            }

            // Prevent duplicate customer under the exact same ledger and same Dr/Cr side in one voucher
            var seenSameSideCustomers = new HashSet<string>();
            foreach (var d in voucher.VoucherDetails)
            {
                if (d.CustomerID.HasValue && d.CustomerID.Value > 0 &&
                    (!d.SavingAccountID.HasValue || d.SavingAccountID.Value <= 0) &&
                    (!d.ChargeLoanAccountID.HasValue || d.ChargeLoanAccountID.Value <= 0))
                {
                    string sameSideKey = $"{d.LedgerID}_{d.DrCr}_{d.CustomerID.Value}";
                    if (!seenSameSideCustomers.Add(sameSideKey))
                    {
                        string lName = ledgersMap.TryGetValue(d.LedgerID, out var sameLedger) ? sameLedger.LedgerName : $"#{d.LedgerID}";
                        return $"'{lName}' ({d.DrCr}) खात्याखाली तोच खातेदार दोनदा निवडला गेला आहे. कृपया एकाच खातेदाराची रक्कम एकत्र प्रविष्ट करा किंवा वेगळा खातेदार निवडा.";
                    }
                }
            }

            // Prevent debiting and crediting the exact same ledger (with same saving/loan-charge/customer sub-ledger) in one voucher
            var drKeys = voucher.VoucherDetails
                .Where(d => d.DrCr == "Dr")
                .Select(d => $"{d.LedgerID}_{d.SavingAccountID ?? 0}_{d.ChargeLoanAccountID ?? 0}_{d.CustomerID ?? 0}_{d.MemberID ?? 0}")
                .ToHashSet();

            var dupCr = voucher.VoucherDetails
                .FirstOrDefault(d => d.DrCr == "Cr" && drKeys.Contains($"{d.LedgerID}_{d.SavingAccountID ?? 0}_{d.ChargeLoanAccountID ?? 0}_{d.CustomerID ?? 0}_{d.MemberID ?? 0}"));
            if (dupCr != null && ledgersMap.TryGetValue(dupCr.LedgerID, out var dupLedger))
            {
                return $"एकाच व्हाउचरमध्ये एकाच खात्याला ('{dupLedger.LedgerName}') एकाच वेळी नावे (Dr) आणि जमा (Cr) करता येत नाही.";
            }

            if (vType == "Journal")
            {
                foreach (var d in voucher.VoucherDetails)
                {
                    var ledger = ledgersMap[d.LedgerID];
                    if (BankLedgerHelper.IsCashLedger(ledger))
                    {
                        return $"जर्नल (Journal) व्हाउचरमध्ये रोख खाते ('{ledger.LedgerName}') वापरता येत नाही. रोख व्यवहारासाठी कृपया रिसिप्ट (रोख जमा) किंवा पेमेंट (रोख नावे) व्हाउचर वापरा.";
                    }
                }
            }
            else if (vType == "Contra" && false)
            {
                foreach (var d in voucher.VoucherDetails)
                {
                    var ledger = ledgersMap[d.LedgerID];
                    if (BankLedgerHelper.IsCashLedger(ledger) || BankLedgerHelper.IsBankLedger(ledger))
                    {
                        return $"कॉन्ट्रा (Contra) व्हाउचरमध्ये रोख किंवा बँक खाते ('{ledger.LedgerName}') वापरता येत नाही.";
                    }
                }
            }
            else if (vType == "Receipt")
            {
                bool hasDrCash = voucher.VoucherDetails
                    .Where(d => d.DrCr == "Dr")
                    .Any(d => BankLedgerHelper.IsCashLedger(ledgersMap[d.LedgerID]));
                if (!hasDrCash)
                {
                    return "रिसिप्ट (रोख जमा) व्हाउचरमध्ये नावे (Dr) बाजूला वैध रोख (Cash) खाते असणे आवश्यक आहे.";
                }

                var invalidCr = voucher.VoucherDetails
                    .Where(d => d.DrCr == "Cr")
                    .FirstOrDefault(d => BankLedgerHelper.IsCashLedger(ledgersMap[d.LedgerID]));
                if (invalidCr != null)
                {
                    var lName = ledgersMap[invalidCr.LedgerID].LedgerName;
                    return $"रिसिप्ट (रोख जमा) व्हाउचरमध्ये जमा (Cr) ओळीवर पुन्हा रोख खाते ('{lName}') निवडता येत नाही.";
                }
            }
            else if (vType == "Payment")
            {
                bool hasCrCash = voucher.VoucherDetails
                    .Where(d => d.DrCr == "Cr")
                    .Any(d => BankLedgerHelper.IsCashLedger(ledgersMap[d.LedgerID]));
                if (!hasCrCash)
                {
                    return "पेमेंट (रोख नावे) व्हाउचरमध्ये जमा (Cr) बाजूला वैध रोख (Cash) खाते असणे आवश्यक आहे.";
                }

                var invalidDr = voucher.VoucherDetails
                    .Where(d => d.DrCr == "Dr")
                    .FirstOrDefault(d => BankLedgerHelper.IsCashLedger(ledgersMap[d.LedgerID]));
                if (invalidDr != null)
                {
                    var lName = ledgersMap[invalidDr.LedgerID].LedgerName;
                    return $"पेमेंट (रोख नावे) व्हाउचरमध्ये नावे (Dr) ओळीवर पुन्हा रोख खाते ('{lName}') निवडता येत नाही.";
                }
            }

            return null;
        }

        // POST: api/Vouchers
        [HttpPost]
        public async Task<ActionResult<Voucher>> PostVoucher(Voucher voucher)
        {
            voucher.BranchID = User.ResolveRequiredBranchId(voucher.BranchID);

            // 0. Closed Financial Year Check
            var closedFyOnPost = await _context.FinancialYears
                .AsNoTracking()
                .FirstOrDefaultAsync(fy => fy.IsClosed &&
                                           voucher.VoucherDate.Date >= fy.StartDate.Date &&
                                           voucher.VoucherDate.Date <= fy.EndDate.Date);
            if (closedFyOnPost != null)
            {
                return BadRequest($"दिनांक {voucher.VoucherDate:dd/MM/yyyy} ही तारीख बंद केलेल्या आर्थिक वर्षात ({closedFyOnPost.YearCode}) येते. बंद आर्थिक वर्षात नवीन व्हाउचर तयार करता येणार नाही.");
            }

            // 1. Day-End Closed Check
            var dayStatus = await _context.BranchDayEndStatuses
                .Where(b => b.BranchID == voucher.BranchID && b.BusinessDate.Date == voucher.VoucherDate.Date)
                .FirstOrDefaultAsync();

            if (dayStatus != null && dayStatus.IsDayClosed)
            {
                return BadRequest($"तारीख {voucher.VoucherDate:dd/MM/yyyy} साठी दिवस अखेर (EOD) पूर्ण झाली आहे. बंद झालेल्या तारखेमध्ये नवीन वॉउचर तयार करता येणार नाही.");
            }

            var lastClosedVoucherCheck = await _context.BranchDayEndStatuses
                .Where(b => b.BranchID == voucher.BranchID && b.IsDayClosed)
                .OrderByDescending(b => b.BusinessDate)
                .FirstOrDefaultAsync();

            if (lastClosedVoucherCheck != null && voucher.VoucherDate.Date <= lastClosedVoucherCheck.BusinessDate.Date)
            {
                return BadRequest($"तारीख {voucher.VoucherDate:dd/MM/yyyy} ही शेवटच्या बंद झालेल्या दिवसापेक्षा ({lastClosedVoucherCheck.BusinessDate:dd/MM/yyyy}) जुनी किंवा बंद असलेली तारीख आहे. बंद तारखेत नवीन व्हाउचर तयार करता येणार नाही.");
            }

            // 1.1 Cashier Role Restrictions (Cashiers only allowed Cash Receipt & Cash Payment)
            var userRole = User.GetUserRole();
            if (userRole.Equals("Cashier", StringComparison.OrdinalIgnoreCase) &&
                !User.IsManagerOrAdmin() &&
                !userRole.Equals("Accountant", StringComparison.OrdinalIgnoreCase))
            {
                if (voucher.VoucherType != "Receipt" && voucher.VoucherType != "Payment")
                {
                    return BadRequest("कॅशियर फक्त 'Receipt' (जमा) किंवा 'Payment' (नावे) व्हाऊचर तयार करू शकतात. Journal किंवा Contra व्हाऊचरची परवानगी नाही.");
                }
            }

            int currentUserId = User.GetUserId();
            if (currentUserId > 0)
            {
                voucher.CreatedBy = currentUserId;
            }

            if (string.IsNullOrWhiteSpace(voucher.VoucherNo) || voucher.VoucherNo == "AUTO")
            {
                voucher.VoucherNo = await GenerateVoucherNo(voucher.BranchID, voucher.VoucherType);
            }

            // 2. Validate totals
            var totalDr = voucher.VoucherDetails.Where(d => d.DrCr == "Dr").Sum(d => d.Amount);
            var totalCr = voucher.VoucherDetails.Where(d => d.DrCr == "Cr").Sum(d => d.Amount);

            if (totalDr != totalCr)
            {
                return BadRequest("Total Debit must equal Total Credit.");
            }

            if (voucher.TotalAmount != totalDr)
            {
                return BadRequest("Voucher TotalAmount does not match line totals.");
            }

            var typeRuleError = await ValidateVoucherTypeAndLedgersAsync(voucher, voucher.BranchID);
            if (!string.IsNullOrEmpty(typeRuleError))
            {
                return BadRequest(typeRuleError);
            }

            // 2.5 Batched Cross-Branch Customer / Member Isolation Validation Check
            var linkedCustIds = voucher.VoucherDetails
                .Where(d => d.CustomerID.HasValue && d.CustomerID.Value > 0)
                .Select(d => d.CustomerID!.Value)
                .Distinct()
                .ToList();
            if (linkedCustIds.Count > 0)
            {
                bool hasCrossBranchCustomer = await _context.Customers
                    .AsNoTracking()
                    .AnyAsync(c => linkedCustIds.Contains(c.CustomerID) && c.BranchID > 0 && c.BranchID != voucher.BranchID);
                if (hasCrossBranchCustomer)
                {
                    return BadRequest("क्रॉस-ब्रांच व्यवहार बंदी! निवडलेला खातेदार वेगळ्या शाखेचा असल्यामुळे व्हाऊचर सेव्ह करता येणार नाही.");
                }
            }

            var linkedMemberIds = voucher.VoucherDetails
                .Where(d => d.MemberID.HasValue && d.MemberID.Value > 0)
                .Select(d => d.MemberID!.Value)
                .Distinct()
                .ToList();
            if (linkedMemberIds.Count > 0)
            {
                bool hasCrossBranchMember = await _context.Members
                    .AsNoTracking()
                    .AnyAsync(m => linkedMemberIds.Contains(m.MemberID) && m.BranchID > 0 && m.BranchID != voucher.BranchID);
                if (hasCrossBranchMember)
                {
                    return BadRequest("क्रॉस-ब्रांच व्यवहार बंदी! निवडलेला सभासद वेगळ्या शाखेचा असल्यामुळे व्हाऊचर सेव्ह करता येणार नाही.");
                }
            }

            // 3. Negative Cash Balance Check
            int branchCashLedgerId = await CashLedgerHelper.GetCashLedgerIdAsync(_context, voucher.BranchID);
            var cashLedger = await _context.Ledgers.FindAsync(branchCashLedgerId);
            if (cashLedger != null)
            {
                var cashOutflow = voucher.VoucherDetails.Where(d => d.LedgerID == branchCashLedgerId && d.DrCr == "Cr").Sum(d => d.Amount);

                if (cashOutflow > 0)
                {
                    decimal currentCash = 0;
                    var fyBaseline = await FinancialYearBaselineHelper.ResolveBaselineAsync(_context, voucher.VoucherDate, branchId: voucher.BranchID);
                    int activeFyId = fyBaseline.BaselineFinancialYearId;

                    var branchOb = await _context.BranchLedgerOpeningBalances
                        .FirstOrDefaultAsync(b => b.BranchID == voucher.BranchID && b.LedgerID == branchCashLedgerId && (activeFyId == 0 || b.FinancialYearID == activeFyId));
                    if (branchOb != null)
                    {
                        currentCash = branchOb.OpeningBalanceType == "Dr" ? branchOb.OpeningBalance : -branchOb.OpeningBalance;
                    }
                    var approvedCashQuery = _context.VoucherDetails
                        .Include(vd => vd.Voucher)
                        .Where(vd => vd.LedgerID == branchCashLedgerId
                            && vd.Voucher != null
                            && vd.Voucher.Status == "Approved"
                            && vd.Voucher.BranchID == voucher.BranchID
                            && vd.Voucher.VoucherDate.Date <= voucher.VoucherDate.Date);
                    if (fyBaseline.BaselineStartDate.HasValue)
                    {
                        approvedCashQuery = approvedCashQuery.Where(vd => vd.Voucher != null && vd.Voucher.VoucherDate >= fyBaseline.BaselineStartDate.Value);
                    }
                    var approvedCashVds = await approvedCashQuery.ToListAsync();

                    currentCash += approvedCashVds.Where(vd => vd.DrCr == "Dr").Sum(vd => vd.Amount);
                    currentCash -= approvedCashVds.Where(vd => vd.DrCr == "Cr").Sum(vd => vd.Amount);

                    if (currentCash < cashOutflow)
                    {
                        return BadRequest(new
                        {
                            message = $"दिनांक {voucher.VoucherDate:dd/MM/yyyy} अखेर शाखेत पुरेशी रोख शिल्लक उपलब्ध नाही. उपलब्ध रोख: ₹ {currentCash:N2}, आवश्यक रोख: ₹ {cashOutflow:N2}"
                        });
                    }
                }
            }

            // 4. Maker-Checker Approval Policy (100% Pending — zero auto-post)
            voucher.Status = "Pending";
            voucher.ApprovedBy = null;
            voucher.ApprovedOn = null;
            voucher.RejectionReason = null;

            _context.Vouchers.Add(voucher);
            await _context.SaveChangesAsync();

            await VoucherLoanChargeHelper.SyncManualVoucherLoanChargeExpensesAsync(_context, voucher, voucher.CreatedBy);

            _context.AuditLogs.Add(new AuditLog
            {
                UserID = voucher.CreatedBy > 0 ? voucher.CreatedBy : null,
                Username = "User-" + voucher.CreatedBy,
                Action = "CREATE_VOUCHER",
                EntityName = "Voucher",
                EntityID = voucher.VoucherNo,
                Details = $"Created {voucher.VoucherType} voucher #{voucher.VoucherNo} for amount ₹{voucher.TotalAmount:N2} with status {voucher.Status}",
                Timestamp = DateTime.Now
            });
            await _context.SaveChangesAsync();

            return CreatedAtAction("GetVoucher", new { id = voucher.VoucherID }, voucher);
        }

        // PUT: api/Vouchers/5
        [HttpPut("{id}")]
        [Authorize(Roles = "SuperAdmin,Admin,SystemAdmin,HeadOffice,HO_Manager,Manager,BranchManager,Accountant")]
        public async Task<IActionResult> PutVoucher(int id, Voucher voucher)
        {
            if (id != voucher.VoucherID)
            {
                return BadRequest();
            }

            var totalDr = voucher.VoucherDetails.Where(d => d.DrCr == "Dr").Sum(d => d.Amount);
            var totalCr = voucher.VoucherDetails.Where(d => d.DrCr == "Cr").Sum(d => d.Amount);

            if (totalDr != totalCr) return BadRequest("Total Debit must equal Total Credit.");
            if (voucher.TotalAmount != totalDr) return BadRequest("Voucher TotalAmount does not match line totals.");

            var existingVoucher = await _context.Vouchers.Include(v => v.VoucherDetails).FirstOrDefaultAsync(v => v.VoucherID == id);
            if (existingVoucher == null) return NotFound();

            if (!User.CanAccessBranch(existingVoucher.BranchID))
            {
                return StatusCode(403, new { message = "आपल्याला इतर शाखेतील व्हाउचर बदलण्याची परवानगी नाही." });
            }

            if (existingVoucher.Status == "Approved" && !User.IsHeadOfficeAdmin())
            {
                return BadRequest("पोस्ट झालेले (Approved) व्हाउचर थेट बदलता येत नाही. आवश्यक असल्यास रिव्हर्सल किंवा कॅन्सलेशन करावे.");
            }

            if (existingVoucher.Status == "Approved" &&
                (existingVoucher.VoucherDetails.Any(d => d.SavingAccountID.HasValue && d.SavingAccountID.Value > 0) ||
                 voucher.VoucherDetails.Any(d => d.SavingAccountID.HasValue && d.SavingAccountID.Value > 0)))
            {
                return BadRequest("या मंजूर व्हाउचरशी बचत खात्याचे व्यवहार संलग्न आहेत; कृपया प्रथम व्हाउचर अन-पास (Unpass) करून नंतरच बदल करा.");
            }

            if (existingVoucher.Status == "Approved" &&
                (existingVoucher.VoucherDetails.Any(d => d.ChargeLoanAccountID.HasValue && d.ChargeLoanAccountID.Value > 0) ||
                 voucher.VoucherDetails.Any(d => d.ChargeLoanAccountID.HasValue && d.ChargeLoanAccountID.Value > 0)))
            {
                return BadRequest("या मंजूर व्हाउचरशी कर्जाच्या वसूली/पोसटेज खर्चाचे व्यवहार संलग्न आहेत; कृपया प्रथम व्हाउचर अन-पास (Unpass) करून नंतरच बदल करा.");
            }

            // Closed Financial Year check
            var closedFyOnPut = await _context.FinancialYears
                .AsNoTracking()
                .FirstOrDefaultAsync(fy => fy.IsClosed &&
                                           ((existingVoucher.VoucherDate.Date >= fy.StartDate.Date && existingVoucher.VoucherDate.Date <= fy.EndDate.Date) ||
                                            (voucher.VoucherDate.Date >= fy.StartDate.Date && voucher.VoucherDate.Date <= fy.EndDate.Date)));
            if (closedFyOnPut != null)
            {
                return BadRequest($"दिनांक {existingVoucher.VoucherDate:dd/MM/yyyy} ही तारीख बंद केलेल्या आर्थिक वर्षात ({closedFyOnPut.YearCode}) येते. बंद आर्थिक वर्षातील व्हाउचर बदलता येणार नाही.");
            }

            // Day-End check
            var dayStatus = await _context.BranchDayEndStatuses
                .Where(b => b.BranchID == existingVoucher.BranchID && b.BusinessDate.Date == existingVoucher.VoucherDate.Date)
                .FirstOrDefaultAsync();

            if (dayStatus != null && dayStatus.IsDayClosed && !User.IsHeadOfficeAdmin())
            {
                return BadRequest($"तारीख {existingVoucher.VoucherDate:dd/MM/yyyy} साठी दिवस अखेर (EOD) पूर्ण झाली आहे. बंद झालेल्या तारखेचे वॉउचर बदलता येणार नाही.");
            }

            var putTypeRuleError = await ValidateVoucherTypeAndLedgersAsync(voucher, existingVoucher.BranchID, id);
            if (!string.IsNullOrEmpty(putTypeRuleError))
            {
                return BadRequest(putTypeRuleError);
            }

            // Batched Cross-Branch Customer & Member Isolation Check on Update
            var putCustIds = voucher.VoucherDetails
                .Where(d => d.CustomerID.HasValue && d.CustomerID.Value > 0)
                .Select(d => d.CustomerID!.Value)
                .Distinct()
                .ToList();
            if (putCustIds.Count > 0)
            {
                bool hasCrossBranchCust = await _context.Customers
                    .AsNoTracking()
                    .AnyAsync(c => putCustIds.Contains(c.CustomerID) && c.BranchID > 0 && c.BranchID != existingVoucher.BranchID);
                if (hasCrossBranchCust)
                {
                    return BadRequest("क्रॉस-ब्रांच व्यवहार बंदी! निवडलेला खातेदार वेगळ्या शाखेचा असल्यामुळे व्हाऊचर अपडेट करता येणार नाही.");
                }
            }

            var putMemberIds = voucher.VoucherDetails
                .Where(d => d.MemberID.HasValue && d.MemberID.Value > 0)
                .Select(d => d.MemberID!.Value)
                .Distinct()
                .ToList();
            if (putMemberIds.Count > 0)
            {
                bool hasCrossBranchMem = await _context.Members
                    .AsNoTracking()
                    .AnyAsync(m => putMemberIds.Contains(m.MemberID) && m.BranchID > 0 && m.BranchID != existingVoucher.BranchID);
                if (hasCrossBranchMem)
                {
                    return BadRequest("क्रॉस-ब्रांच व्यवहार बंदी! निवडलेला सभासद वेगळ्या शाखेचा असल्यामुळे व्हाऊचर अपडेट करता येणार नाही.");
                }
            }

            // Negative Cash Balance Check on Update
            int branchCashLedgerId = await CashLedgerHelper.GetCashLedgerIdAsync(_context, existingVoucher.BranchID);
            var cashLedger = await _context.Ledgers.FindAsync(branchCashLedgerId);
            if (cashLedger != null)
            {
                var cashOutflow = voucher.VoucherDetails.Where(d => d.LedgerID == branchCashLedgerId && d.DrCr == "Cr").Sum(d => d.Amount);
                if (cashOutflow > 0)
                {
                    decimal currentCash = 0;
                    var fyBaseline = await FinancialYearBaselineHelper.ResolveBaselineAsync(_context, voucher.VoucherDate, branchId: existingVoucher.BranchID);
                    int activeFyId = fyBaseline.BaselineFinancialYearId;

                    var branchOb = await _context.BranchLedgerOpeningBalances
                        .FirstOrDefaultAsync(b => b.BranchID == existingVoucher.BranchID && b.LedgerID == branchCashLedgerId && (activeFyId == 0 || b.FinancialYearID == activeFyId));
                    if (branchOb != null)
                    {
                        currentCash = branchOb.OpeningBalanceType == "Dr" ? branchOb.OpeningBalance : -branchOb.OpeningBalance;
                    }
                    var approvedCashQuery = _context.VoucherDetails
                        .Include(vd => vd.Voucher)
                        .Where(vd => vd.LedgerID == branchCashLedgerId
                            && vd.VoucherID != id
                            && vd.Voucher != null
                            && vd.Voucher.Status == "Approved"
                            && vd.Voucher.BranchID == existingVoucher.BranchID
                            && vd.Voucher.VoucherDate.Date <= voucher.VoucherDate.Date);
                    if (fyBaseline.BaselineStartDate.HasValue)
                    {
                        approvedCashQuery = approvedCashQuery.Where(vd => vd.Voucher != null && vd.Voucher.VoucherDate >= fyBaseline.BaselineStartDate.Value);
                    }
                    var approvedCashVds = await approvedCashQuery.ToListAsync();

                    currentCash += approvedCashVds.Where(vd => vd.DrCr == "Dr").Sum(vd => vd.Amount);
                    currentCash -= approvedCashVds.Where(vd => vd.DrCr == "Cr").Sum(vd => vd.Amount);

                    if (currentCash < cashOutflow)
                    {
                        return BadRequest(new
                        {
                            message = $"दिनांक {voucher.VoucherDate:dd/MM/yyyy} अखेर शाखेत पुरेशी रोख शिल्लक उपलब्ध नाही. उपलब्ध रोख: ₹ {currentCash:N2}, आवश्यक रोख: ₹ {cashOutflow:N2}"
                        });
                    }
                }
            }

            // Update scalar properties
            existingVoucher.VoucherDate = voucher.VoucherDate;
            existingVoucher.VoucherType = voucher.VoucherType;
            existingVoucher.Narration = voucher.Narration;
            existingVoucher.TotalAmount = voucher.TotalAmount;

            // Update Details
            _context.VoucherDetails.RemoveRange(existingVoucher.VoucherDetails);

            foreach (var d in voucher.VoucherDetails)
            {
                d.VoucherDetailID = 0; // reset
                existingVoucher.VoucherDetails.Add(d);
            }

            try
            {
                await _context.SaveChangesAsync();
                if (!string.Equals(existingVoucher.Status, "Approved", StringComparison.OrdinalIgnoreCase))
                {
                    await VoucherLoanChargeHelper.SyncManualVoucherLoanChargeExpensesAsync(_context, existingVoucher, existingVoucher.CreatedBy);
                }
            }
            catch (DbUpdateConcurrencyException)
            {
                if (!VoucherExists(id)) return NotFound();
                else throw;
            }

            return NoContent();
        }

        // DELETE: api/Vouchers/5
        [HttpDelete("{id}")]
        [Authorize(Roles = "SuperAdmin,Admin,SystemAdmin,HeadOffice,HO_Manager,Manager,BranchManager")]
        public async Task<IActionResult> DeleteVoucher(
            int id,
            [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] VoucherDeleteDto? dto = null,
            [FromQuery] string? reason = null)
        {
            string effectiveReason = !string.IsNullOrWhiteSpace(dto?.Reason)
                ? dto!.Reason.Trim()
                : (reason?.Trim() ?? string.Empty);

            int userId = User.GetUserId();
            if (userId <= 0 && dto != null && dto.UserID > 0) userId = dto.UserID;

            string username = User.GetUsername();
            if (string.IsNullOrWhiteSpace(username))
            {
                username = !string.IsNullOrWhiteSpace(dto?.Username) ? dto!.Username.Trim() : $"User-{userId}";
            }

            string userRole = User.GetUserRole();
            if (string.IsNullOrWhiteSpace(userRole) && !string.IsNullOrWhiteSpace(dto?.UserRole))
            {
                userRole = dto!.UserRole.Trim();
            }

            var activeLoginDate = ResolveActiveLoginDate(null);
            var result = await _rollbackService.DeleteVoucherWithRollbackAsync(
                id,
                new VoucherDeleteRequestContext
                {
                    UserId = userId,
                    Username = username,
                    UserRole = userRole,
                    UserBranchId = User.GetOperatingBranchId(),
                    IsHeadOfficeAdmin = User.IsHeadOfficeAdmin(),
                    Reason = effectiveReason,
                    ActionSource = "VOUCHER_DELETED",
                    EnforceSameBusinessDateForBranchUser = true,
                    SessionBusinessDate = activeLoginDate,
                    RequireMinTenCharReason = true,
                    ClientIpAddress = HttpContext?.Connection?.RemoteIpAddress?.ToString()
                });

            if (!result.Success)
            {
                return StatusCode(result.HttpStatusCode, new { message = result.Message });
            }

            ShareCleanupHelper.InvalidateCustomerListCache(_cache, HttpContext);

            return Ok(new
            {
                message = result.Message,
                voucherNo = result.DeletedPrimaryVoucherNo,
                voucherNumbers = result.DeletedVoucherNos
            });
        }

        // GET: api/Vouchers/batch
        [HttpGet("batch")]
        public async Task<ActionResult<IEnumerable<Voucher>>> GetVouchersBatch(
            [FromQuery] DateTime startDate,
            [FromQuery] DateTime endDate,
            [FromQuery] string? type = "All",
            [FromQuery] int? branchId = null,
            [FromQuery] string? status = null)
        {
            var sDate = startDate.Date;
            var eDate = User.ResolveReportDateOrDefault(endDate, Request, endDate).Date;
            var pigmyCutoff = new DateTime(2026, 3, 31);

            var query = _context.Vouchers
                                .AsNoTracking()
                                .AsSplitQuery()
                                .Include(v => v.Branch)
                                .Include(v => v.VoucherDetails)
                                .ThenInclude(d => d.Ledger)
                                .Include(v => v.VoucherDetails)
                                .ThenInclude(d => d.Member)
                                    .ThenInclude(m => m!.Customer)
                                .Include(v => v.VoucherDetails)
                                .ThenInclude(d => d.Customer)
                                .Include(v => v.VoucherDetails)
                                .ThenInclude(d => d.SavingAccount)
                                .Include(v => v.VoucherDetails)
                                .ThenInclude(d => d.ChargeLoanAccount)
                                .Where(v => v.VoucherDate.Date >= sDate && v.VoucherDate.Date <= eDate)
                                .Where(v => v.Status != "Rejected" && v.Status != "Cancelled")
                                .Where(v => (!v.VoucherNo.Contains("-OP-") || v.VoucherNo.StartsWith("PAY-INV-OP-")) &&
                                            !v.VoucherNo.StartsWith("JV-FD-OP-") &&
                                            !v.VoucherNo.StartsWith("REC-FD-OP-") &&
                                            !v.VoucherNo.StartsWith("JV-RD-OP-") &&
                                            !v.VoucherNo.StartsWith("REC-RD-OP-") &&
                                            !v.VoucherNo.StartsWith("JV-SH-OP-") &&
                                            !v.VoucherNo.StartsWith("JV-INV-OP-") &&
                                            v.VoucherType != "Opening" &&
                                            !(v.VoucherDate.Date > pigmyCutoff &&
                                              v.VoucherNo.StartsWith("PV-") &&
                                              (v.VoucherNo.Contains("-IMP-") || v.VoucherNo.Contains("-BLK-"))));

            int? effectiveBranch = User.ResolveOptionalBranchId(branchId);
            if (effectiveBranch.HasValue && effectiveBranch.Value > 0)
            {
                query = query.Where(v => v.BranchID == effectiveBranch.Value);
            }

            if (!string.IsNullOrEmpty(type) && type != "All")
            {
                query = query.Where(v => v.VoucherType == type);
            }

            if (!string.IsNullOrEmpty(status) && status != "All")
            {
                query = query.Where(v => v.Status == status);
            }

            return await query.OrderBy(v => v.VoucherDate)
                              .ThenBy(v => v.VoucherID)
                              .ToListAsync();
        }

        private bool VoucherExists(int id)
        {
            return _context.Vouchers.Any(e => e.VoucherID == id);
        }

        public class ApprovalDto
        {
            public int ApprovedBy { get; set; }
            public DateTime? BusinessDate { get; set; }
        }

        public class RejectionDto
        {
            public int RejectedBy { get; set; }
            public string Reason { get; set; } = string.Empty;
        }

        // POST: api/Vouchers/5/Approve
        [HttpPost("{id}/Approve")]
        [Authorize(Roles = "SuperAdmin,Admin,SystemAdmin,HeadOffice,HO_Manager,Manager,BranchManager")]
        public async Task<IActionResult> ApproveVoucher(int id, [FromBody] ApprovalDto dto)
        {
            var voucher = await _context.Vouchers
                .Include(v => v.VoucherDetails)
                .FirstOrDefaultAsync(v => v.VoucherID == id);
            if (voucher == null) return NotFound();

            if (!User.CanAccessBranch(voucher.BranchID))
            {
                return StatusCode(403, new { message = "आपल्याला इतर शाखेतील व्हाउचर मंजूर करण्याची परवानगी नाही." });
            }

            if (voucher.Status == "Approved") return BadRequest("Voucher is already approved.");

            var targetLoginDate = ResolveActiveLoginDate(dto?.BusinessDate);
            if (targetLoginDate.HasValue && voucher.VoucherDate.Date != targetLoginDate.Value)
            {
                return BadRequest($"सुरक्षा नियम: फक्त चालू लॉगिन तारखेचेच ({targetLoginDate.Value:dd/MM/yyyy}) व्हाउचर मंजूर करता येतात. व्हाउचर क्र. {voucher.VoucherNo} ची तारीख ({voucher.VoucherDate:dd/MM/yyyy}) वेगळी आहे.");
            }

            int approverId = User.GetUserId();
            if (approverId <= 0 && dto != null && dto.ApprovedBy > 0)
            {
                approverId = dto.ApprovedBy;
            }

            bool isHoAdmin = User.IsHeadOfficeAdmin();
            if (voucher.CreatedBy > 0 && approverId > 0 && voucher.CreatedBy == approverId && !isHoAdmin)
            {
                return BadRequest("व्हाऊचर तयार करणारा वापरकर्ता स्वतःचा व्हाऊचर स्वतः अ‍ॅप्रुव्ह करू शकत नाही (Maker-Checker Rule).");
            }

            using var dbTransaction = await _context.Database.BeginTransactionAsync();
            try
            {
                // Atomically include any linked bidirectional IBT sibling so pairs never stay half-approved
                var expandedIds = await Helpers.IbtLedgerHelper.ExpandIbtSiblingIdsAsync(_context, new[] { id });
                var pairVouchers = await _context.Vouchers
                    .Include(v => v.VoucherDetails)
                    .Where(v => expandedIds.Contains(v.VoucherID) && v.Status == "Pending")
                    .ToListAsync();

                if (!pairVouchers.Any())
                {
                    pairVouchers.Add(voucher);
                }

                // Validate Closed Financial Year, Branch Day-End lock, Maker-Checker, and Dr == Cr across ALL vouchers in the pair BEFORE mutating
                foreach (var pv in pairVouchers)
                {
                    if (pv.CreatedBy > 0 && approverId > 0 && pv.CreatedBy == approverId && !isHoAdmin)
                    {
                        await dbTransaction.RollbackAsync();
                        return BadRequest("व्हाऊचर तयार करणारा वापरकर्ता स्वतःचा व्हाऊचर स्वतः अ‍ॅप्रुव्ह करू शकत नाही (Maker-Checker Rule).");
                    }

                    var closedFyOnApprove = await _context.FinancialYears
                        .AsNoTracking()
                        .FirstOrDefaultAsync(fy => fy.IsClosed &&
                                                   pv.VoucherDate.Date >= fy.StartDate.Date &&
                                                   pv.VoucherDate.Date <= fy.EndDate.Date);
                    if (closedFyOnApprove != null)
                    {
                        await dbTransaction.RollbackAsync();
                        return BadRequest($"दिनांक {pv.VoucherDate:dd/MM/yyyy} ही तारीख बंद केलेल्या आर्थिक वर्षात ({closedFyOnApprove.YearCode}) येते. बंद आर्थिक वर्षातील व्हाउचर मंजूर करता येणार नाही.");
                    }

                    var dayStatus = await _context.BranchDayEndStatuses
                        .AsNoTracking()
                        .Where(b => b.BranchID == pv.BranchID && b.BusinessDate.Date == pv.VoucherDate.Date)
                        .FirstOrDefaultAsync();
                    if (dayStatus != null && dayStatus.IsDayClosed)
                    {
                        await dbTransaction.RollbackAsync();
                        return BadRequest($"दिनांक {pv.VoucherDate:dd/MM/yyyy} (शाखा #{pv.BranchID}) ची दिवसअखेर (Day-End) पूर्ण झाली आहे. बंद झालेल्या तारखेचा व्हाउचर मंजूर करता येणार नाही.");
                    }

                    decimal totalDr = pv.VoucherDetails?.Where(d => d.DrCr == "Dr").Sum(d => d.Amount) ?? 0;
                    decimal totalCr = pv.VoucherDetails?.Where(d => d.DrCr == "Cr").Sum(d => d.Amount) ?? 0;
                    if (Math.Abs(totalDr - totalCr) > 0.01m)
                    {
                        await dbTransaction.RollbackAsync();
                        return BadRequest($"व्हाउचर तफावत त्रुटी: व्हाउचर क्र. {pv.VoucherNo} मध्ये नावे (Dr: ₹{totalDr:N2}) व जमा (Cr: ₹{totalCr:N2}) रक्कमेत तफावत आहे.");
                    }
                }

                // Assign per-branch, per-date sequential ScrollNo & mark all linked vouchers Approved
                var nextScrollByBranchDate = new Dictionary<(int BranchID, DateTime Date), int>();
                foreach (var pv in pairVouchers.OrderBy(v => v.BranchID).ThenBy(v => v.VoucherID))
                {
                    if (!pv.ScrollNo.HasValue || pv.ScrollNo.Value <= 0)
                    {
                        var key = (pv.BranchID, pv.VoucherDate.Date);
                        if (!nextScrollByBranchDate.TryGetValue(key, out int curMax))
                        {
                            curMax = await _context.Vouchers
                                .Where(v => v.BranchID == pv.BranchID && v.VoucherDate.Date == pv.VoucherDate.Date && v.ScrollNo != null)
                                .Select(v => (int?)v.ScrollNo)
                                .MaxAsync() ?? 0;
                        }
                        curMax++;
                        nextScrollByBranchDate[key] = curMax;
                        pv.ScrollNo = curMax;
                    }

                    pv.Status = "Approved";
                    pv.ApprovedBy = approverId > 0 ? approverId : (int?)null;
                    pv.ApprovedOn = DateTime.Now;

                    await VoucherSavingTransferHelper.ApplyApprovedVoucherSavingTransfersAsync(_context, pv, approverId);
                    await VoucherLoanChargeHelper.ApplyApprovedVoucherLoanChargesAsync(_context, pv);
                }

                await _context.SaveChangesAsync();
                await dbTransaction.CommitAsync();
                return Ok(new { message = pairVouchers.Count > 1 ? $"Voucher pair ({pairVouchers.Count}) approved successfully." : "Voucher approved successfully." });
            }
            catch (InvalidOperationException valEx)
            {
                await dbTransaction.RollbackAsync();
                return BadRequest(valEx.Message);
            }
            catch (Exception ex)
            {
                await dbTransaction.RollbackAsync();
                return StatusCode(500, new { message = "Error approving voucher.", error = ex.Message });
            }
        }

        // POST: api/Vouchers/5/Reject (100% Physical Hard Delete + State Rollback — zero soft-delete Status = "Rejected")
        [HttpPost("{id}/Reject")]
        [Authorize(Roles = "SuperAdmin,Admin,SystemAdmin,HeadOffice,HO_Manager,Manager,BranchManager")]
        public async Task<IActionResult> RejectVoucher(
            int id,
            [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] RejectionDto? dto = null,
            [FromQuery] string? reason = null)
        {
            string effectiveReason = !string.IsNullOrWhiteSpace(dto?.Reason)
                ? dto!.Reason.Trim()
                : (!string.IsNullOrWhiteSpace(reason) ? reason.Trim() : "व्हाउचर नाकारले व डेटाबेसमधून डिलीट केले");

            int rejecterId = User.GetUserId();
            if (rejecterId <= 0 && dto != null && dto.RejectedBy > 0) rejecterId = dto.RejectedBy;

            var rejectLoginDate = ResolveActiveLoginDate(null);
            var result = await _rollbackService.DeleteVoucherWithRollbackAsync(
                id,
                new VoucherDeleteRequestContext
                {
                    UserId = rejecterId,
                    Username = User.GetUsername() ?? $"User-{rejecterId}",
                    UserRole = User.GetUserRole(),
                    UserBranchId = User.GetOperatingBranchId(),
                    IsHeadOfficeAdmin = User.IsHeadOfficeAdmin(),
                    Reason = effectiveReason,
                    ActionSource = "VOUCHER_REJECTED_HARD_DELETE",
                    EnforceSameBusinessDateForBranchUser = true,
                    SessionBusinessDate = rejectLoginDate,
                    RequireMinTenCharReason = false,
                    ClientIpAddress = HttpContext?.Connection?.RemoteIpAddress?.ToString()
                });

            if (!result.Success)
            {
                return StatusCode(result.HttpStatusCode, new { message = result.Message });
            }

            ShareCleanupHelper.InvalidateCustomerListCache(_cache, HttpContext);

            return Ok(new
            {
                message = result.Message,
                voucherNo = result.DeletedPrimaryVoucherNo,
                voucherNumbers = result.DeletedVoucherNos
            });
        }

        // POST: api/Vouchers/5/Cancel (100% Physical Hard Delete + State Rollback — blocks Approved vouchers until Unpassed)
        [HttpPost("{id}/Cancel")]
        [Authorize(Roles = "SuperAdmin,Admin,SystemAdmin,HeadOffice,HO_Manager,Manager,BranchManager")]
        public async Task<IActionResult> CancelVoucher(
            int id,
            [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] RejectionDto? dto = null,
            [FromQuery] string? reason = null)
        {
            string effectiveReason = !string.IsNullOrWhiteSpace(dto?.Reason)
                ? dto!.Reason.Trim()
                : (!string.IsNullOrWhiteSpace(reason) ? reason.Trim() : "व्हाउचर रद्द व डेटाबेसमधून डिलीट केले");

            int cancelUserId = User.GetUserId();
            if (cancelUserId <= 0 && dto != null && dto.RejectedBy > 0) cancelUserId = dto.RejectedBy;

            var cancelLoginDate = ResolveActiveLoginDate(null);
            var result = await _rollbackService.DeleteVoucherWithRollbackAsync(
                id,
                new VoucherDeleteRequestContext
                {
                    UserId = cancelUserId,
                    Username = User.GetUsername() ?? $"User-{cancelUserId}",
                    UserRole = User.GetUserRole(),
                    UserBranchId = User.GetOperatingBranchId(),
                    IsHeadOfficeAdmin = User.IsHeadOfficeAdmin(),
                    Reason = effectiveReason,
                    ActionSource = "VOUCHER_CANCELLED_HARD_DELETE",
                    EnforceSameBusinessDateForBranchUser = true,
                    SessionBusinessDate = cancelLoginDate,
                    RequireMinTenCharReason = false,
                    ClientIpAddress = HttpContext?.Connection?.RemoteIpAddress?.ToString()
                });

            if (!result.Success)
            {
                return StatusCode(result.HttpStatusCode, new { message = result.Message });
            }

            ShareCleanupHelper.InvalidateCustomerListCache(_cache, HttpContext);

            return Ok(new
            {
                message = result.Message,
                voucherNo = result.DeletedPrimaryVoucherNo,
                voucherNumbers = result.DeletedVoucherNos
            });
        }
    }

    public class VoucherDeleteDto
    {
        public string Reason { get; set; } = string.Empty;
        public int UserID { get; set; }
        public string UserRole { get; set; } = string.Empty;
        public string Username { get; set; } = string.Empty;
    }
}
