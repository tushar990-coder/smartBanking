using System.Text.RegularExpressions;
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
    public class EmployeeBankDetailsController : ControllerBase
    {
        private readonly AppDbContext _context;
        private static readonly Regex IfscRegex = new(@"^[A-Z]{4}0[A-Z0-9]{6}$", RegexOptions.Compiled);
        private static readonly Regex AccountNoRegex = new(@"^[A-Za-z0-9]{6,24}$", RegexOptions.Compiled);
        private static readonly Regex AutoEmpIdRegex = new(@"^EMP\d{6}$", RegexOptions.Compiled | RegexOptions.IgnoreCase);

        public EmployeeBankDetailsController(AppDbContext context)
        {
            _context = context;
        }

        public class EmployeeBankDetailDto
        {
            public int? EmployeeBankDetailID { get; set; }
            public int CustomerID { get; set; }
            public string CIFNo { get; set; } = string.Empty;
            public string? LegacyCustomerNo { get; set; }
            public string? EmployerName { get; set; }
            public string CustomerName { get; set; } = string.Empty;
            public string EmployeeID { get; set; } = string.Empty;
            public int? DepartmentID { get; set; }
            public DateTime? JoiningDate { get; set; }
            public string EmployeeStatus { get; set; } = "Active";
            public string? MobileNumber { get; set; }
            public string BankName { get; set; } = string.Empty;
            public string IFSCCode { get; set; } = string.Empty;
            public string AccountNumber { get; set; } = string.Empty;
            public string AccountType { get; set; } = "Savings";
            public int? BranchID { get; set; }
            public int? CustomerBranchID { get; set; }
        }

        public class ExcelImportRowDto
        {
            public int RowNumber { get; set; }
            public int? CustomerID { get; set; }
            public string? CIFNo { get; set; }
            public string? LegacyCustomerNo { get; set; }
            public string? CustomerName { get; set; }
            public string? MobileNumber { get; set; }
            public string? EmployeeID { get; set; }
            public string? DepartmentName { get; set; }
            public DateTime? JoiningDate { get; set; }
            public string? EmployeeStatus { get; set; }
            public string? BankName { get; set; }
            public string? IFSCCode { get; set; }
            public string? AccountNumber { get; set; }
            public string? AccountType { get; set; }
            public string? BranchName { get; set; }
        }

        public class ExcelImportRequestDto
        {
            public List<ExcelImportRowDto> Rows { get; set; } = new();
            public bool MergeOnlyNonEmpty { get; set; } = true;
            public bool AutoCreateMasters { get; set; } = true;
        }

        private static string NormalizeAccountType(string? raw)
        {
            string val = (raw ?? string.Empty).Trim();
            if (string.IsNullOrEmpty(val)) return "Savings";
            if (val.Equals("Current", StringComparison.OrdinalIgnoreCase) || val.Contains("चालू")) return "Current";
            if (val.Equals("Salary", StringComparison.OrdinalIgnoreCase) || val.Contains("पगार")) return "Salary";
            return "Savings";
        }

        private static string NormalizeEmployeeStatus(string? raw)
        {
            string val = (raw ?? string.Empty).Trim();
            if (string.IsNullOrEmpty(val)) return "Active";
            if (val.Equals("Retired", StringComparison.OrdinalIgnoreCase) || val.Contains("निवृत्त")) return "Retired";
            if (val.Equals("Resigned", StringComparison.OrdinalIgnoreCase) || val.Contains("राजीनामा")) return "Resigned";
            if (val.Equals("Transferred", StringComparison.OrdinalIgnoreCase) || val.Contains("बदली")) return "Transferred";
            if (val.Equals("Suspended", StringComparison.OrdinalIgnoreCase) || val.Contains("निलंबित")) return "Suspended";
            return "Active";
        }

        // GET: api/EmployeeBankDetails
        [HttpGet]
        public async Task<ActionResult<IEnumerable<EmployeeBankDetailDto>>> GetEmployeeBankDetails([FromQuery] int? branchId = null)
        {
            int? effectiveBranchId = User.ResolveOptionalBranchId(branchId);

            var query = _context.Customers
                .AsNoTracking()
                .Where(c => !c.IsDeleted && c.Status == "Active");

            if (effectiveBranchId.HasValue && effectiveBranchId.Value > 0)
            {
                query = query.Where(c => c.BranchID == effectiveBranchId.Value);
            }

            var customers = await query
                .OrderBy(c => c.CustomerID)
                .Select(c => new
                {
                    c.CustomerID,
                    c.CIFNo,
                    c.LegacyCustomerNo,
                    c.EmployeeCode,
                    c.EmployerId,
                    c.FirstName,
                    c.MiddleName,
                    c.LastName,
                    c.MobileNo,
                    c.BranchID
                })
                .ToListAsync();

            var employersMap = await _context.EmployerMasters
                .AsNoTracking()
                .ToDictionaryAsync(e => e.Id, e => e.Name);

            var bankDetails = await _context.EmployeeBankDetails.AsNoTracking().ToListAsync();

            // Primary lookup by immutable CustomerID; exact CIFNo fallback ONLY for un-backfilled legacy rows (CustomerID == null)
            var bankByCustomerId = bankDetails
                .Where(b => b.CustomerID.HasValue)
                .GroupBy(b => b.CustomerID!.Value)
                .ToDictionary(g => g.Key, g => g.First());

            var legacyBankByCif = bankDetails
                .Where(b => !b.CustomerID.HasValue && !string.IsNullOrWhiteSpace(b.CIFNo))
                .GroupBy(b => b.CIFNo.Trim(), StringComparer.OrdinalIgnoreCase)
                .ToDictionary(g => g.Key, g => g.First(), StringComparer.OrdinalIgnoreCase);

            var result = customers.Select(c =>
            {
                string rawCif = c.CIFNo?.Trim() ?? string.Empty;
                string displayCif = string.IsNullOrEmpty(rawCif) ? $"CIF{c.CustomerID:D6}" : rawCif;

                EmployeeBankDetail? detail = null;
                if (!bankByCustomerId.TryGetValue(c.CustomerID, out detail) && !string.IsNullOrEmpty(rawCif))
                {
                    legacyBankByCif.TryGetValue(rawCif, out detail);
                }

                string fullName = string.Join(" ",
                    new[] { c.FirstName, c.MiddleName, c.LastName }
                        .Where(s => !string.IsNullOrWhiteSpace(s))
                        .Select(s => s!.Trim()));

                string? employerName = null;
                if (c.EmployerId.HasValue && employersMap.TryGetValue(c.EmployerId.Value, out var empNm))
                {
                    employerName = empNm;
                }

                // Hide auto-generated placeholder EMP000123 if customer never had a real EmployeeCode
                string displayEmpId = detail?.EmployeeID ?? string.Empty;
                if (AutoEmpIdRegex.IsMatch(displayEmpId) && string.IsNullOrWhiteSpace(c.EmployeeCode))
                {
                    displayEmpId = string.Empty;
                }
                else if (string.IsNullOrWhiteSpace(displayEmpId) && !string.IsNullOrWhiteSpace(c.EmployeeCode))
                {
                    displayEmpId = c.EmployeeCode.Trim();
                }

                return new EmployeeBankDetailDto
                {
                    EmployeeBankDetailID = detail?.EmployeeBankDetailID,
                    CustomerID = c.CustomerID,
                    CIFNo = displayCif,
                    LegacyCustomerNo = c.LegacyCustomerNo,
                    EmployerName = employerName,
                    CustomerName = fullName,
                    EmployeeID = displayEmpId,
                    DepartmentID = detail?.DepartmentID,
                    JoiningDate = detail?.JoiningDate,
                    EmployeeStatus = detail?.EmployeeStatus ?? "Active",
                    MobileNumber = !string.IsNullOrWhiteSpace(detail?.MobileNumber) ? detail!.MobileNumber : c.MobileNo,
                    BankName = detail?.BankName ?? string.Empty,
                    IFSCCode = detail?.IFSCCode ?? string.Empty,
                    AccountNumber = detail?.AccountNumber ?? string.Empty,
                    AccountType = detail?.AccountType ?? "Savings",
                    BranchID = detail?.BranchID,
                    CustomerBranchID = c.BranchID
                };
            }).ToList();

            return Ok(result);
        }

        // POST: api/EmployeeBankDetails/bulk-upsert
        [HttpPost("bulk-upsert")]
        public async Task<IActionResult> BulkUpsert([FromBody] List<EmployeeBankDetailDto> data)
        {
            if (data == null || data.Count == 0)
            {
                return BadRequest(new { message = "सेव्ह करण्यासाठी कोणताही डेटा प्राप्त झाला नाही." });
            }

            int currentUserId = User.GetUserId();
            string currentUsername = User?.Identity?.Name ?? "SystemAdmin";
            string? ipAddress = HttpContext.Connection.RemoteIpAddress?.ToString();
            bool isHoAdmin = User.IsHeadOfficeAdmin();
            int operatingBranchId = User.GetOperatingBranchId();

            var customerIds = data.Select(d => d.CustomerID).Distinct().ToList();
            var customersById = await _context.Customers
                .Where(c => customerIds.Contains(c.CustomerID))
                .ToDictionaryAsync(c => c.CustomerID);

            foreach (var item in data)
            {
                if (!customersById.TryGetValue(item.CustomerID, out var cust))
                {
                    return BadRequest(new { message = $"खातेदार क्रमांक {item.CustomerID} सिस्टममध्ये आढळला नाही." });
                }

                if (!isHoAdmin && cust.BranchID != operatingBranchId)
                {
                    return StatusCode(403, new { message = $"खातेदार '{item.CustomerName}' आपल्या शाखेतील नसल्यामुळे माहिती अद्यतनित करण्याची परवानगी नाही." });
                }
            }

            var validDeptIds = await _context.DepartmentMasters.Select(d => d.DepartmentID).ToHashSetAsync();
            var validBranchIds = await _context.BranchMasters.Select(b => b.BranchID).ToHashSetAsync();

            // Validate fields (Partial Bank Entry fully allowed — validate format only when filled)
            var payloadEmpIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var payloadBankAccounts = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            foreach (var item in data)
            {
                string empIdInput = item.EmployeeID?.Trim() ?? string.Empty;
                string bankName = item.BankName?.Trim() ?? string.Empty;
                string ifsc = item.IFSCCode?.Trim().ToUpperInvariant() ?? string.Empty;
                string accNo = item.AccountNumber?.Trim().Replace(" ", "") ?? string.Empty;
                string mobile = item.MobileNumber?.Trim() ?? string.Empty;
                string custLabel = string.IsNullOrWhiteSpace(item.CustomerName) ? $"CIF {item.CIFNo}" : item.CustomerName;

                if (empIdInput.Length > 50)
                    return BadRequest(new { message = $"{custLabel}: कर्मचारी आयडी कमाल ५० अक्षरांपर्यंत असावा." });
                if (bankName.Length > 100)
                    return BadRequest(new { message = $"{custLabel}: बँकेचे नाव कमाल १०० अक्षरांपर्यंत असावे." });
                if (ifsc.Length > 20)
                    return BadRequest(new { message = $"{custLabel}: IFSC कोड कमाल २० अक्षरांपर्यंत असावा." });
                if (accNo.Length > 50)
                    return BadRequest(new { message = $"{custLabel}: खाते क्रमांक कमाल ५० अक्षरांपर्यंत असावा." });
                if (mobile.Length > 15)
                    return BadRequest(new { message = $"{custLabel}: मोबाईल क्रमांक कमाल १५ अंकांपर्यंत असावा." });

                if (!string.IsNullOrEmpty(empIdInput) && !payloadEmpIds.Add(empIdInput))
                {
                    return BadRequest(new { message = $"ड्युप्लिकेट कर्मचारी आयडी '{empIdInput}' आढळला आहे! कृपया प्रत्येक कर्मचाऱ्यासाठी एकमेव आयडी टाका." });
                }

                // Partial entry allowed: validate IFSC only if provided
                if (!string.IsNullOrEmpty(ifsc) && !IfscRegex.IsMatch(ifsc))
                {
                    return BadRequest(new { message = $"{custLabel}: IFSC कोड '{ifsc}' अवैध आहे. मानक ११-अक्षरी फॉरमॅट (उदा. SBIN0001234) वापरा किंवा रिकामा ठेवा." });
                }

                // Partial entry allowed: validate AccountNumber only if provided (6-24 chars supports cooperative/DCC banks)
                if (!string.IsNullOrEmpty(accNo) && !AccountNoRegex.IsMatch(accNo))
                {
                    return BadRequest(new { message = $"{custLabel}: खाते क्रमांक '{accNo}' अवैध आहे (६ ते २४ अंक/अक्षरे असावीत, स्पेस नको)." });
                }

                if (!string.IsNullOrEmpty(bankName) && !string.IsNullOrEmpty(accNo))
                {
                    string bankAccKey = $"{bankName.ToUpperInvariant()}::{accNo.ToUpperInvariant()}";
                    if (!payloadBankAccounts.Add(bankAccKey))
                    {
                        return BadRequest(new { message = $"बँक '{bankName}' चा खाते क्रमांक '{accNo}' एकापेक्षा जास्त खातेदारांसाठी वापरला गेला आहे." });
                    }
                }

                if (item.DepartmentID.HasValue && !validDeptIds.Contains(item.DepartmentID.Value))
                {
                    return BadRequest(new { message = $"{custLabel}: निवडलेला विभाग वैध नाही. कृपया पृष्ठ रीफ्रेश करून पुन्हा निवडा." });
                }

                if (item.BranchID.HasValue && !validBranchIds.Contains(item.BranchID.Value))
                {
                    return BadRequest(new { message = $"{custLabel}: निवडलेली कंपनी शाखा वैध नाही. कृपया पृष्ठ रीफ्रेश करून पुन्हा निवडा." });
                }
            }

            // Load existing rows once for fast, conflict-safe DB validation
            var allExistingDetails = await _context.EmployeeBankDetails.ToListAsync();
            var batchCifSet = data
                .Select(item =>
                {
                    var cust = customersById[item.CustomerID];
                    return !string.IsNullOrWhiteSpace(cust.CIFNo)
                        ? cust.CIFNo.Trim()
                        : (!string.IsNullOrWhiteSpace(item.CIFNo) ? item.CIFNo.Trim() : $"CIF{item.CustomerID:D6}");
                })
                .ToHashSet(StringComparer.OrdinalIgnoreCase);

            Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction? transaction = null;
            if (_context.Database.IsRelational())
            {
                transaction = await _context.Database.BeginTransactionAsync();
            }
            try
            {
                int savedCount = 0;
                foreach (var item in data)
                {
                    string bankName = item.BankName?.Trim() ?? string.Empty;
                    string ifsc = item.IFSCCode?.Trim().ToUpperInvariant() ?? string.Empty;
                    string accNo = item.AccountNumber?.Trim().Replace(" ", "") ?? string.Empty;
                    string empIdInput = item.EmployeeID?.Trim() ?? string.Empty;
                    string? nextMobile = string.IsNullOrWhiteSpace(item.MobileNumber) ? null : item.MobileNumber.Trim();

                    var cust = customersById[item.CustomerID];
                    string resolvedCif = !string.IsNullOrWhiteSpace(cust.CIFNo)
                        ? cust.CIFNo.Trim()
                        : (!string.IsNullOrWhiteSpace(item.CIFNo) ? item.CIFNo.Trim() : $"CIF{item.CustomerID:D6}");
                    string custLabel = string.IsNullOrWhiteSpace(item.CustomerName) ? resolvedCif : item.CustomerName;

                    var existing = allExistingDetails.FirstOrDefault(e =>
                        (e.CustomerID.HasValue && e.CustomerID.Value == cust.CustomerID) ||
                        (item.EmployeeBankDetailID.HasValue && e.EmployeeBankDetailID == item.EmployeeBankDetailID.Value) ||
                        (!e.CustomerID.HasValue && e.CIFNo.Equals(resolvedCif, StringComparison.OrdinalIgnoreCase)));

                    bool mobileDiffersFromCustomer = !string.IsNullOrWhiteSpace(nextMobile) &&
                        !string.Equals(nextMobile, cust.MobileNo?.Trim() ?? string.Empty, StringComparison.Ordinal);

                    bool hasInfo = !string.IsNullOrEmpty(empIdInput) ||
                                   !string.IsNullOrEmpty(bankName) ||
                                   !string.IsNullOrEmpty(ifsc) ||
                                   !string.IsNullOrEmpty(accNo) ||
                                   item.DepartmentID.HasValue ||
                                   item.BranchID.HasValue ||
                                   item.JoiningDate.HasValue ||
                                   mobileDiffersFromCustomer ||
                                   !string.Equals(NormalizeEmployeeStatus(item.EmployeeStatus), "Active", StringComparison.OrdinalIgnoreCase);

                    // Only skip brand-new blank customers; existing rows CAN be edited/cleared!
                    if (!hasInfo && existing == null)
                    {
                        continue;
                    }

                    // Determine final EmployeeID (UNIQUE in DB schema)
                    string empId = !string.IsNullOrEmpty(empIdInput)
                        ? empIdInput
                        : $"EMP{item.CustomerID:D6}";

                    // Check EmployeeID uniqueness across DB (excluding self & other rows being updated in same batch)
                    var empIdConflict = allExistingDetails.FirstOrDefault(e =>
                        e.EmployeeID.Equals(empId, StringComparison.OrdinalIgnoreCase) &&
                        (existing == null || e.EmployeeBankDetailID != existing.EmployeeBankDetailID) &&
                        !batchCifSet.Contains(e.CIFNo.Trim()));

                    if (empIdConflict != null)
                    {
                        await transaction.RollbackAsync();
                        return BadRequest(new
                        {
                            message = $"{custLabel}: कर्मचारी आयडी '{empId}' आधीच दुसऱ्या खातेदारासाठी ({empIdConflict.CIFNo}) नोंदवलेला आहे. कृपया वेगळा आयडी द्या."
                        });
                    }

                    // Check Bank + AccountNumber uniqueness across DB when both are filled
                    if (!string.IsNullOrEmpty(bankName) && !string.IsNullOrEmpty(accNo))
                    {
                        var accConflict = allExistingDetails.FirstOrDefault(e =>
                            !string.IsNullOrWhiteSpace(e.AccountNumber) &&
                            !string.IsNullOrWhiteSpace(e.BankName) &&
                            e.AccountNumber.Trim().Equals(accNo, StringComparison.OrdinalIgnoreCase) &&
                            e.BankName.Trim().Equals(bankName, StringComparison.OrdinalIgnoreCase) &&
                            (existing == null || e.EmployeeBankDetailID != existing.EmployeeBankDetailID) &&
                            !batchCifSet.Contains(e.CIFNo.Trim()));

                        if (accConflict != null)
                        {
                            await transaction.RollbackAsync();
                            return BadRequest(new
                            {
                                message = $"{custLabel}: बँक '{bankName}' चा खाते क्रमांक '{accNo}' आधीच दुसऱ्या खातेदाराकडे ({accConflict.CIFNo}) नोंदवलेला आहे."
                            });
                        }
                    }

                    string nextStatus = NormalizeEmployeeStatus(item.EmployeeStatus);
                    string nextAccountType = NormalizeAccountType(item.AccountType);

                    // Sync explicit EmployeeCode back to Customers table
                    string? nextCustEmpCode = !string.IsNullOrEmpty(empIdInput) ? empIdInput : null;
                    if (!string.Equals(cust.EmployeeCode ?? string.Empty, nextCustEmpCode ?? string.Empty, StringComparison.Ordinal))
                    {
                        cust.EmployeeCode = nextCustEmpCode;
                        _context.Customers.Update(cust);
                    }

                    if (existing != null)
                    {
                        bool changed =
                            existing.CustomerID != cust.CustomerID ||
                            !string.Equals(existing.CIFNo, resolvedCif, StringComparison.OrdinalIgnoreCase) ||
                            !string.Equals(existing.EmployeeID, empId, StringComparison.Ordinal) ||
                            existing.DepartmentID != item.DepartmentID ||
                            existing.JoiningDate != item.JoiningDate ||
                            !string.Equals(existing.EmployeeStatus, nextStatus, StringComparison.Ordinal) ||
                            !string.Equals(existing.MobileNumber ?? "", nextMobile ?? "", StringComparison.Ordinal) ||
                            !string.Equals(existing.BankName, bankName, StringComparison.Ordinal) ||
                            !string.Equals(existing.IFSCCode, ifsc, StringComparison.Ordinal) ||
                            !string.Equals(existing.AccountNumber, accNo, StringComparison.Ordinal) ||
                            !string.Equals(existing.AccountType, nextAccountType, StringComparison.Ordinal) ||
                            existing.BranchID != item.BranchID;

                        if (!changed)
                        {
                            continue;
                        }

                        existing.CustomerID = cust.CustomerID;
                        existing.CIFNo = resolvedCif;
                        existing.EmployeeID = empId;
                        existing.DepartmentID = item.DepartmentID;
                        existing.JoiningDate = item.JoiningDate;
                        existing.EmployeeStatus = nextStatus;
                        existing.MobileNumber = nextMobile;
                        existing.BankName = bankName;
                        existing.IFSCCode = ifsc;
                        existing.AccountNumber = accNo;
                        existing.AccountType = nextAccountType;
                        existing.BranchID = item.BranchID;
                        existing.ModifiedBy = currentUserId > 0 ? currentUserId : existing.ModifiedBy;
                        existing.ModifiedDate = DateTime.Now;
                        _context.EmployeeBankDetails.Update(existing);
                    }
                    else
                    {
                        var newDetail = new EmployeeBankDetail
                        {
                            CustomerID = cust.CustomerID,
                            CIFNo = resolvedCif,
                            EmployeeID = empId,
                            DepartmentID = item.DepartmentID,
                            JoiningDate = item.JoiningDate,
                            EmployeeStatus = nextStatus,
                            MobileNumber = nextMobile,
                            BankName = bankName,
                            IFSCCode = ifsc,
                            AccountNumber = accNo,
                            AccountType = nextAccountType,
                            BranchID = item.BranchID,
                            CreatedBy = currentUserId > 0 ? currentUserId : null,
                            CreatedDate = DateTime.Now
                        };
                        _context.EmployeeBankDetails.Add(newDetail);
                        allExistingDetails.Add(newDetail);
                    }

                    savedCount++;
                }

                if (savedCount == 0)
                {
                    if (transaction != null) await transaction.RollbackAsync();
                    return Ok(new { message = "कोणताही नवीन बदल आढळला नाही.", savedCount = 0 });
                }

                await _context.SaveChangesAsync();

                var auditLog = new AuditLog
                {
                    UserID = currentUserId > 0 ? currentUserId : null,
                    Username = currentUsername,
                    IPAddress = ipAddress,
                    Action = "UPDATE_EMPLOYEE_BANK_DETAILS",
                    EntityName = "EmployeeBankDetail",
                    EntityID = "BULK_UPSERT",
                    Status = "Success",
                    Timestamp = DateTime.Now,
                    Details = $"Updated bank & employee details for {savedCount} customers/employees (खातेदार/कर्मचारी बँक तपशील)."
                };
                _context.AuditLogs.Add(auditLog);
                await _context.SaveChangesAsync();

                if (transaction != null) await transaction.CommitAsync();

                return Ok(new { message = $"{savedCount} खातेदार/कर्मचाऱ्यांची बँक व विभाग माहिती यशस्वीरित्या सेव्ह झाली!", savedCount });
            }
            catch (Exception ex)
            {
                if (transaction != null) await transaction.RollbackAsync();
                return StatusCode(500, new { message = "माहिती सेव्ह करताना त्रुटी आली. कृपया सर्व्हर कनेक्शन तपासा.", error = ex.Message });
            }
            finally
            {
                if (transaction != null) await transaction.DisposeAsync();
            }
        }

        // POST: api/EmployeeBankDetails/excel-import
        [HttpPost("excel-import")]
        public async Task<IActionResult> ExcelImport([FromBody] ExcelImportRequestDto request)
        {
            if (request == null || request.Rows == null || request.Rows.Count == 0)
            {
                return BadRequest(new { message = "इम्पोर्ट करण्यासाठी Excel मध्ये एकही नोंद नाही." });
            }

            int currentUserId = User.GetUserId();
            string currentUsername = User?.Identity?.Name ?? "SystemAdmin";
            string? ipAddress = HttpContext.Connection.RemoteIpAddress?.ToString();
            bool isHoAdmin = User.IsHeadOfficeAdmin();
            int operatingBranchId = User.GetOperatingBranchId();

            var customersQuery = _context.Customers.Where(c => !c.IsDeleted && c.Status == "Active");
            if (!isHoAdmin)
            {
                customersQuery = customersQuery.Where(c => c.BranchID == operatingBranchId);
            }
            var customers = await customersQuery.ToListAsync();

            var custById = customers.ToDictionary(c => c.CustomerID);
            var custByCif = customers
                .Where(c => !string.IsNullOrWhiteSpace(c.CIFNo))
                .GroupBy(c => c.CIFNo!.Trim(), StringComparer.OrdinalIgnoreCase)
                .ToDictionary(g => g.Key, g => g.First(), StringComparer.OrdinalIgnoreCase);
            var custByLegacy = customers
                .Where(c => !string.IsNullOrWhiteSpace(c.LegacyCustomerNo))
                .GroupBy(c => c.LegacyCustomerNo!.Trim(), StringComparer.OrdinalIgnoreCase)
                .ToDictionary(g => g.Key, g => g.First(), StringComparer.OrdinalIgnoreCase);
            var custByMobile = customers
                .Where(c => !string.IsNullOrWhiteSpace(c.MobileNo))
                .GroupBy(c => c.MobileNo!.Trim())
                .ToDictionary(g => g.Key, g => g.ToList());
            var custByName = customers
                .GroupBy(c => string.Join(" ", new[] { c.FirstName, c.MiddleName, c.LastName }.Where(s => !string.IsNullOrWhiteSpace(s)).Select(s => s!.Trim())), StringComparer.OrdinalIgnoreCase)
                .Where(g => !string.IsNullOrWhiteSpace(g.Key))
                .ToDictionary(g => g.Key, g => g.ToList(), StringComparer.OrdinalIgnoreCase);

            var allBanks = await _context.BankMasters.ToListAsync();
            var bankNameSet = allBanks.Select(b => b.BankName.Trim()).ToHashSet(StringComparer.OrdinalIgnoreCase);

            var allDepts = await _context.DepartmentMasters.ToListAsync();
            var deptByName = allDepts
                .GroupBy(d => d.DepartmentName.Trim(), StringComparer.OrdinalIgnoreCase)
                .ToDictionary(g => g.Key, g => g.First(), StringComparer.OrdinalIgnoreCase);

            var allBranches = await _context.BranchMasters.ToListAsync();
            var branchByName = allBranches
                .GroupBy(b => b.BranchName.Trim(), StringComparer.OrdinalIgnoreCase)
                .ToDictionary(g => g.Key, g => g.First(), StringComparer.OrdinalIgnoreCase);

            var allExistingDetails = await _context.EmployeeBankDetails.ToListAsync();

            var rowErrors = new List<object>();
            var createdBanks = new List<string>();
            var createdDepts = new List<string>();
            var createdBranches = new List<string>();

            int insertedCount = 0;
            int updatedCount = 0;
            int skippedCount = 0;

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                foreach (var row in request.Rows)
                {
                    int rowNo = row.RowNumber > 0 ? row.RowNumber : 0;

                    // 1. Resolve Customer
                    Customer? cust = null;
                    string rawCif = (row.CIFNo ?? string.Empty).Trim();
                    string rawLegacy = (row.LegacyCustomerNo ?? string.Empty).Trim();
                    string rawMobile = (row.MobileNumber ?? string.Empty).Trim();
                    string rawName = (row.CustomerName ?? string.Empty).Trim();

                    if (row.CustomerID.HasValue && custById.TryGetValue(row.CustomerID.Value, out var cById))
                    {
                        cust = cById;
                    }
                    if (cust == null && !string.IsNullOrEmpty(rawCif) && custByCif.TryGetValue(rawCif, out var cByCif))
                    {
                        cust = cByCif;
                    }
                    if (cust == null && !string.IsNullOrEmpty(rawLegacy) && custByLegacy.TryGetValue(rawLegacy, out var cByLeg))
                    {
                        cust = cByLeg;
                    }
                    if (cust == null && !string.IsNullOrEmpty(rawMobile) && custByMobile.TryGetValue(rawMobile, out var cMobList) && cMobList.Count == 1)
                    {
                        cust = cMobList[0];
                    }
                    if (cust == null && !string.IsNullOrEmpty(rawName) && custByName.TryGetValue(rawName, out var cNmList) && cNmList.Count == 1)
                    {
                        cust = cNmList[0];
                    }

                    if (cust == null)
                    {
                        skippedCount++;
                        rowErrors.Add(new
                        {
                            rowNumber = rowNo,
                            cifNo = rawCif,
                            customerName = rawName,
                            error = "खातेदार सापडला नाही (वैध CIF क्र. किंवा युनिक मोबाईल/नाव द्या)."
                        });
                        continue;
                    }

                    string resolvedCif = !string.IsNullOrWhiteSpace(cust.CIFNo) ? cust.CIFNo.Trim() : $"CIF{cust.CustomerID:D6}";
                    string custDisplayName = string.Join(" ", new[] { cust.FirstName, cust.MiddleName, cust.LastName }.Where(s => !string.IsNullOrWhiteSpace(s)).Select(s => s!.Trim()));

                    // Clean inputs
                    string inEmpId = (row.EmployeeID ?? string.Empty).Trim();
                    string inBank = (row.BankName ?? string.Empty).Trim();
                    string inIfsc = (row.IFSCCode ?? string.Empty).Trim().ToUpperInvariant();
                    string inAcc = (row.AccountNumber ?? string.Empty).Trim().Replace(" ", "");
                    string inMobile = (row.MobileNumber ?? string.Empty).Trim();
                    string inDept = (row.DepartmentName ?? string.Empty).Trim();
                    string inBranch = (row.BranchName ?? string.Empty).Trim();
                    string inAccType = (row.AccountType ?? string.Empty).Trim();
                    string inStatus = (row.EmployeeStatus ?? string.Empty).Trim();

                    if (inEmpId == "-") inEmpId = string.Empty;
                    if (inBank == "-") inBank = string.Empty;
                    if (inIfsc == "-") inIfsc = string.Empty;
                    if (inAcc == "-") inAcc = string.Empty;
                    if (inMobile == "-") inMobile = string.Empty;
                    if (inDept == "-") inDept = string.Empty;
                    if (inBranch == "-") inBranch = string.Empty;

                    bool hasAnyPayload = !string.IsNullOrEmpty(inEmpId) || !string.IsNullOrEmpty(inBank) ||
                                         !string.IsNullOrEmpty(inIfsc) || !string.IsNullOrEmpty(inAcc) ||
                                         !string.IsNullOrEmpty(inDept) || !string.IsNullOrEmpty(inBranch) ||
                                         row.JoiningDate.HasValue || !string.IsNullOrEmpty(inMobile) ||
                                         !string.IsNullOrEmpty(inAccType) || !string.IsNullOrEmpty(inStatus);

                    if (!hasAnyPayload)
                    {
                        skippedCount++;
                        continue;
                    }

                    // Validate formats only when filled
                    if (!string.IsNullOrEmpty(inIfsc) && !IfscRegex.IsMatch(inIfsc))
                    {
                        skippedCount++;
                        rowErrors.Add(new { rowNumber = rowNo, cifNo = resolvedCif, customerName = custDisplayName, error = $"IFSC कोड '{inIfsc}' अवैध आहे (मानक ११ अक्षरे उदा. SBIN0001234)." });
                        continue;
                    }
                    if (!string.IsNullOrEmpty(inAcc) && !AccountNoRegex.IsMatch(inAcc))
                    {
                        skippedCount++;
                        rowErrors.Add(new { rowNumber = rowNo, cifNo = resolvedCif, customerName = custDisplayName, error = $"खाते क्रमांक '{inAcc}' अवैध आहे (६ ते २४ अंक/अक्षरे असावीत)." });
                        continue;
                    }
                    if (inEmpId.Length > 50 || inBank.Length > 100 || inAcc.Length > 50 || inMobile.Length > 15)
                    {
                        skippedCount++;
                        rowErrors.Add(new { rowNumber = rowNo, cifNo = resolvedCif, customerName = custDisplayName, error = "फील्डची लांबी कमाल मर्यादेपेक्षा जास्त आहे." });
                        continue;
                    }

                    // Auto-create or resolve masters
                    if (!string.IsNullOrEmpty(inBank) && !bankNameSet.Contains(inBank) && request.AutoCreateMasters)
                    {
                        var newBank = new BankMaster { BankName = inBank };
                        _context.BankMasters.Add(newBank);
                        await _context.SaveChangesAsync();
                        bankNameSet.Add(inBank);
                        createdBanks.Add(inBank);
                    }

                    int? resolvedDeptId = null;
                    if (!string.IsNullOrEmpty(inDept))
                    {
                        if (deptByName.TryGetValue(inDept, out var existingDept))
                        {
                            resolvedDeptId = existingDept.DepartmentID;
                        }
                        else if (request.AutoCreateMasters)
                        {
                            var newDept = new DepartmentMaster
                            {
                                DepartmentName = inDept,
                                DepartmentCode = $"D{allDepts.Count + 1:D3}",
                                Status = true,
                                CreatedBy = currentUserId > 0 ? currentUserId : null,
                                CreatedDate = DateTime.Now
                            };
                            _context.DepartmentMasters.Add(newDept);
                            await _context.SaveChangesAsync();
                            allDepts.Add(newDept);
                            deptByName[inDept] = newDept;
                            createdDepts.Add(inDept);
                            resolvedDeptId = newDept.DepartmentID;
                        }
                    }

                    int? resolvedBranchId = null;
                    if (!string.IsNullOrEmpty(inBranch))
                    {
                        if (branchByName.TryGetValue(inBranch, out var existingBr))
                        {
                            resolvedBranchId = existingBr.BranchID;
                        }
                        else if (request.AutoCreateMasters)
                        {
                            var newBr = new BranchMaster
                            {
                                BranchName = inBranch,
                                BranchCode = $"BR{allBranches.Count + 1:D3}",
                                BranchType = "Branch",
                                Status = true,
                                CreatedBy = currentUserId > 0 ? currentUserId : null,
                                CreatedDate = DateTime.Now
                            };
                            _context.BranchMasters.Add(newBr);
                            await _context.SaveChangesAsync();
                            allBranches.Add(newBr);
                            branchByName[inBranch] = newBr;
                            createdBranches.Add(inBranch);
                            resolvedBranchId = newBr.BranchID;
                        }
                    }

                    var existing = allExistingDetails.FirstOrDefault(e =>
                        (e.CustomerID.HasValue && e.CustomerID.Value == cust.CustomerID) ||
                        (!e.CustomerID.HasValue && e.CIFNo.Equals(resolvedCif, StringComparison.OrdinalIgnoreCase)));

                    // Safe Merge vs Full Replace
                    string finalBank = request.MergeOnlyNonEmpty && string.IsNullOrEmpty(inBank) ? (existing?.BankName ?? string.Empty) : inBank;
                    string finalIfsc = request.MergeOnlyNonEmpty && string.IsNullOrEmpty(inIfsc) ? (existing?.IFSCCode ?? string.Empty) : inIfsc;
                    string finalAcc = request.MergeOnlyNonEmpty && string.IsNullOrEmpty(inAcc) ? (existing?.AccountNumber ?? string.Empty) : inAcc;
                    string? finalMobile = request.MergeOnlyNonEmpty && string.IsNullOrEmpty(inMobile) ? (existing?.MobileNumber ?? cust.MobileNo) : (string.IsNullOrEmpty(inMobile) ? null : inMobile);
                    int? finalDeptId = request.MergeOnlyNonEmpty && !resolvedDeptId.HasValue ? existing?.DepartmentID : resolvedDeptId;
                    int? finalBranchId = request.MergeOnlyNonEmpty && !resolvedBranchId.HasValue ? existing?.BranchID : resolvedBranchId;
                    DateTime? finalJoinDate = request.MergeOnlyNonEmpty && !row.JoiningDate.HasValue ? existing?.JoiningDate : row.JoiningDate;
                    string finalAccType = request.MergeOnlyNonEmpty && string.IsNullOrEmpty(inAccType) ? (existing?.AccountType ?? "Savings") : NormalizeAccountType(inAccType);
                    string finalStatus = request.MergeOnlyNonEmpty && string.IsNullOrEmpty(inStatus) ? (existing?.EmployeeStatus ?? "Active") : NormalizeEmployeeStatus(inStatus);

                    string finalEmpId;
                    if (!string.IsNullOrEmpty(inEmpId))
                    {
                        finalEmpId = inEmpId;
                    }
                    else if (existing != null && !string.IsNullOrWhiteSpace(existing.EmployeeID))
                    {
                        finalEmpId = existing.EmployeeID;
                    }
                    else
                    {
                        finalEmpId = $"EMP{cust.CustomerID:D6}";
                    }

                    // Conflict checks
                    var empConflict = allExistingDetails.FirstOrDefault(e =>
                        e.EmployeeID.Equals(finalEmpId, StringComparison.OrdinalIgnoreCase) &&
                        (existing == null || e.EmployeeBankDetailID != existing.EmployeeBankDetailID));
                    if (empConflict != null)
                    {
                        skippedCount++;
                        rowErrors.Add(new { rowNumber = rowNo, cifNo = resolvedCif, customerName = custDisplayName, error = $"कर्मचारी आयडी '{finalEmpId}' आधीच ({empConflict.CIFNo}) कडे वापरलेला आहे." });
                        continue;
                    }

                    if (!string.IsNullOrEmpty(finalBank) && !string.IsNullOrEmpty(finalAcc))
                    {
                        var accConflict = allExistingDetails.FirstOrDefault(e =>
                            !string.IsNullOrWhiteSpace(e.BankName) &&
                            !string.IsNullOrWhiteSpace(e.AccountNumber) &&
                            e.BankName.Trim().Equals(finalBank, StringComparison.OrdinalIgnoreCase) &&
                            e.AccountNumber.Trim().Equals(finalAcc, StringComparison.OrdinalIgnoreCase) &&
                            (existing == null || e.EmployeeBankDetailID != existing.EmployeeBankDetailID));
                        if (accConflict != null)
                        {
                            skippedCount++;
                            rowErrors.Add(new { rowNumber = rowNo, cifNo = resolvedCif, customerName = custDisplayName, error = $"बँक '{finalBank}' खाते क्र. '{finalAcc}' आधीच ({accConflict.CIFNo}) कडे नोंदवलेला आहे." });
                            continue;
                        }
                    }

                    if (!string.IsNullOrEmpty(inEmpId) && !string.Equals(cust.EmployeeCode ?? string.Empty, inEmpId, StringComparison.Ordinal))
                    {
                        cust.EmployeeCode = inEmpId;
                        _context.Customers.Update(cust);
                    }

                    if (existing != null)
                    {
                        existing.CustomerID = cust.CustomerID;
                        existing.CIFNo = resolvedCif;
                        existing.EmployeeID = finalEmpId;
                        existing.DepartmentID = finalDeptId;
                        existing.JoiningDate = finalJoinDate;
                        existing.EmployeeStatus = finalStatus;
                        existing.MobileNumber = finalMobile;
                        existing.BankName = finalBank;
                        existing.IFSCCode = finalIfsc;
                        existing.AccountNumber = finalAcc;
                        existing.AccountType = finalAccType;
                        existing.BranchID = finalBranchId;
                        existing.ModifiedBy = currentUserId > 0 ? currentUserId : existing.ModifiedBy;
                        existing.ModifiedDate = DateTime.Now;
                        _context.EmployeeBankDetails.Update(existing);
                        updatedCount++;
                    }
                    else
                    {
                        var created = new EmployeeBankDetail
                        {
                            CustomerID = cust.CustomerID,
                            CIFNo = resolvedCif,
                            EmployeeID = finalEmpId,
                            DepartmentID = finalDeptId,
                            JoiningDate = finalJoinDate,
                            EmployeeStatus = finalStatus,
                            MobileNumber = finalMobile,
                            BankName = finalBank,
                            IFSCCode = finalIfsc,
                            AccountNumber = finalAcc,
                            AccountType = finalAccType,
                            BranchID = finalBranchId,
                            CreatedBy = currentUserId > 0 ? currentUserId : null,
                            CreatedDate = DateTime.Now
                        };
                        _context.EmployeeBankDetails.Add(created);
                        allExistingDetails.Add(created);
                        insertedCount++;
                    }
                }

                await _context.SaveChangesAsync();

                int totalSaved = insertedCount + updatedCount;
                if (totalSaved > 0)
                {
                    _context.AuditLogs.Add(new AuditLog
                    {
                        UserID = currentUserId > 0 ? currentUserId : null,
                        Username = currentUsername,
                        IPAddress = ipAddress,
                        Action = "EXCEL_IMPORT_EMPLOYEE_BANK_DETAILS",
                        EntityName = "EmployeeBankDetail",
                        EntityID = "EXCEL_IMPORT",
                        Status = "Success",
                        Timestamp = DateTime.Now,
                        Details = $"Excel Import: {insertedCount} inserted, {updatedCount} updated, {skippedCount} skipped. Auto-created masters: Banks={createdBanks.Count}, Depts={createdDepts.Count}, Branches={createdBranches.Count}."
                    });
                    await _context.SaveChangesAsync();
                }

                await transaction.CommitAsync();

                return Ok(new
                {
                    message = totalSaved > 0
                        ? $"Excel इम्पोर्ट पूर्ण: {insertedCount} नवीन, {updatedCount} अपडेट, {skippedCount} वगळले."
                        : "एकही वैध नोंद इम्पोर्ट झाली नाही.",
                    insertedCount,
                    updatedCount,
                    skippedCount,
                    createdMasters = new
                    {
                        banks = createdBanks,
                        departments = createdDepts,
                        branches = createdBranches
                    },
                    rowErrors
                });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, new { message = "Excel इम्पोर्ट करताना सर्व्हर त्रुटी आली.", error = ex.Message });
            }
        }
    }
}
