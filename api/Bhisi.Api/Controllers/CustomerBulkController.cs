using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Net.Mail;
using System.Security.Claims;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Bhisi.Api.Helpers;

namespace Bhisi.Api.Controllers
{
    [Route("api/[controller]")]
    [ApiController]
    [Authorize(Roles = "Admin,SuperAdmin,HeadOffice,HO_Manager,BranchManager")]
    public class CustomerBulkController : ControllerBase
    {
        private readonly AppDbContext _context;
        private readonly IMemoryCache? _cache;

        private static readonly int[][] VerhoeffD =
        {
            new[] {0, 1, 2, 3, 4, 5, 6, 7, 8, 9},
            new[] {1, 2, 3, 4, 0, 6, 7, 8, 9, 5},
            new[] {2, 3, 4, 0, 1, 7, 8, 9, 5, 6},
            new[] {3, 4, 0, 1, 2, 8, 9, 5, 6, 7},
            new[] {4, 0, 1, 2, 3, 9, 5, 6, 7, 8},
            new[] {5, 9, 8, 7, 6, 0, 4, 3, 2, 1},
            new[] {6, 5, 9, 8, 7, 1, 0, 4, 3, 2},
            new[] {7, 6, 5, 9, 8, 2, 1, 0, 4, 3},
            new[] {8, 7, 6, 5, 9, 3, 2, 1, 0, 4},
            new[] {9, 8, 7, 6, 5, 4, 3, 2, 1, 0}
        };

        private static readonly int[][] VerhoeffP =
        {
            new[] {0, 1, 2, 3, 4, 5, 6, 7, 8, 9},
            new[] {1, 5, 7, 6, 2, 8, 3, 0, 9, 4},
            new[] {5, 8, 0, 3, 7, 9, 6, 1, 4, 2},
            new[] {8, 9, 1, 6, 0, 4, 3, 5, 2, 7},
            new[] {9, 4, 5, 3, 1, 2, 6, 8, 7, 0},
            new[] {4, 2, 8, 6, 5, 7, 3, 9, 0, 1},
            new[] {2, 7, 9, 3, 8, 0, 6, 4, 1, 5},
            new[] {7, 0, 4, 6, 9, 1, 3, 2, 5, 8}
        };

        private static readonly HashSet<string> AllowedCustomerTypes = new(StringComparer.OrdinalIgnoreCase)
        {
            "Individual", "Joint", "Proprietorship", "Firm", "Partnership", "PvtLtd", "PublicLtd", "Trust", "Society", "SHG", "HUF"
        };

        private static readonly HashSet<string> AllowedKycStatuses = new(StringComparer.OrdinalIgnoreCase)
        {
            "Verified", "Pending", "ReKYCDue", "Simplified", "Exempted"
        };

        private static readonly HashSet<string> AllowedRiskCategories = new(StringComparer.OrdinalIgnoreCase)
        {
            "Low", "Medium", "High"
        };

        public CustomerBulkController(AppDbContext context, IMemoryCache? cache = null)
        {
            _context = context;
            _cache = cache;
        }

        private (int userId, string username, int branchId, string role) GetCurrentUserContext()
        {
            if (User?.Identity == null || !User.Identity.IsAuthenticated)
            {
                throw new UnauthorizedAccessException("अनाधिकृत विनंती: कृपया प्रथम सिस्टीममध्ये लॉगिन करा (User is not authenticated).");
            }

            int userId = User.GetUserId();
            string username = User.GetUsername();
            int branchId = User.GetOperatingBranchId();
            string role = User.FindFirst(ClaimTypes.Role)?.Value ?? User.FindFirst("Role")?.Value ?? "Staff";

            return (userId, username, branchId, role);
        }

        private static bool IsValidVerhoeff(string digits)
        {
            if (string.IsNullOrEmpty(digits) || digits.Length != 12) return false;
            int c = 0;
            for (int i = 0; i < digits.Length; i++)
            {
                int digit = digits[digits.Length - 1 - i] - '0';
                if (digit < 0 || digit > 9) return false;
                c = VerhoeffD[c][VerhoeffP[i % 8][digit]];
            }
            return c == 0;
        }

        private static string NormalizeGender(string? raw)
        {
            var g = (raw ?? string.Empty).Trim();
            if (string.IsNullOrEmpty(g)) return "Male";
            if (g.Equals("Female", StringComparison.OrdinalIgnoreCase) || g.Equals("F", StringComparison.OrdinalIgnoreCase) || g.Contains("स्त्री"))
                return "Female";
            if (g.Equals("Other", StringComparison.OrdinalIgnoreCase) || g.Equals("O", StringComparison.OrdinalIgnoreCase) || g.Contains("इतर"))
                return "Other";
            if (g.Equals("Male", StringComparison.OrdinalIgnoreCase) || g.Equals("M", StringComparison.OrdinalIgnoreCase) || g.Contains("पुरुष"))
                return "Male";
            return g;
        }

        private static void CheckMaxLength(string? val, int maxLen, string fieldLabel, List<string> errors)
        {
            if (!string.IsNullOrEmpty(val) && val.Trim().Length > maxLen)
            {
                errors.Add($"{fieldLabel} कमाल {maxLen} अक्षरांपर्यंत असावा (सध्या {val.Trim().Length}).");
            }
        }

        public class BulkCustomerRowDto
        {
            public int RowIndex { get; set; }
            public string? ClientRowId { get; set; }
            public int CustomerID { get; set; } = 0; // 0 = New Insert, > 0 = Existing Update
            public string? CIFNo { get; set; }
            public string FirstName { get; set; } = string.Empty;
            public string? MiddleName { get; set; }
            public string LastName { get; set; } = string.Empty;
            public string? FirstNameEng { get; set; }
            public string? MiddleNameEng { get; set; }
            public string? LastNameEng { get; set; }
            public string? MobileNo { get; set; }
            public string? AadhaarNo { get; set; }
            public string? PANNo { get; set; }
            public string? Gender { get; set; } = "Male";
            public DateTime? BirthDate { get; set; }
            public string? Address { get; set; }
            public string? Village { get; set; }
            public string? Taluka { get; set; }
            public string? District { get; set; }
            public string? Occupation { get; set; }
            public string? CustomerType { get; set; } = "Individual";
            public string? KYCStatus { get; set; } = "Verified";
            public string? CKYCNo { get; set; }
            public string? RiskCategory { get; set; } = "Low";
            public string? Email { get; set; }
            public string? NomineeName { get; set; }
            public string? NomineeRelation { get; set; }
            public string? LegacyCustomerNo { get; set; }
            public int? BranchID { get; set; }
            public DateTime? RegistrationDate { get; set; }
        }

        public class RowValidationItem
        {
            public int RowIndex { get; set; }
            public string? ClientRowId { get; set; }
            public bool IsValid { get; set; }
            public List<string> Errors { get; set; } = new List<string>();
            public List<string> Warnings { get; set; } = new List<string>();
        }

        public class BulkValidationResult
        {
            public int TotalRows { get; set; }
            public int ValidCount { get; set; }
            public int InvalidCount { get; set; }
            public List<RowValidationItem> Results { get; set; } = new List<RowValidationItem>();
        }

        public class BulkSaveRequest
        {
            public string BatchName { get; set; } = "DirectGridEntry";
            public int? BranchID { get; set; }
            public DateTime? DefaultRegistrationDate { get; set; }
            public bool SaveValidOnly { get; set; } = true;
            public List<BulkCustomerRowDto> Customers { get; set; } = new List<BulkCustomerRowDto>();
        }

        public class BulkAddressUpdateRequest
        {
            public int? BranchID { get; set; }
            public string? Search { get; set; }
            public bool OnlyIncomplete { get; set; } = false;
            public bool OnlyNonOpeningDate { get; set; } = false;
            public string? Address { get; set; }
            public string? Village { get; set; }
            public string? Taluka { get; set; }
            public string? District { get; set; }
            /// <summary>
            /// "OnlyBlank" (default, safe — fills only empty fields) or "OverwriteAll" (overwrites all matching customers).
            /// </summary>
            public string? UpdateMode { get; set; } = "OnlyBlank";
        }

        private static async Task<List<TResult>> FetchInChunksAsync<TKey, TResult>(
            List<TKey> keys,
            Func<List<TKey>, Task<List<TResult>>> fetcher,
            int chunkSize = 500)
        {
            var combined = new List<TResult>();
            if (keys == null || keys.Count == 0) return combined;
            for (int offset = 0; offset < keys.Count; offset += chunkSize)
            {
                var chunk = keys.GetRange(offset, Math.Min(chunkSize, keys.Count - offset));
                var part = await fetcher(chunk);
                if (part != null && part.Count > 0) combined.AddRange(part);
            }
            return combined;
        }

        private async Task<IQueryable<Customer>> BuildFilteredExistingCustomersQueryAsync(
            string? search,
            int? branchId,
            bool onlyIncomplete,
            bool onlyNonOpeningDate,
            bool asNoTracking = true)
        {
            int? effectiveBranchId = User.ResolveOptionalBranchId(branchId);

            var query = asNoTracking
                ? _context.Customers.AsNoTracking().Where(c => !c.IsDeleted).AsQueryable()
                : _context.Customers.Where(c => !c.IsDeleted).AsQueryable();

            if (effectiveBranchId.HasValue && effectiveBranchId.Value > 0)
            {
                query = query.Where(c => c.BranchID == effectiveBranchId.Value);
            }

            if (!string.IsNullOrWhiteSpace(search))
            {
                string s = search.Trim().ToLower();
                query = query.Where(c =>
                    c.FirstName.ToLower().Contains(s) ||
                    (c.MiddleName != null && c.MiddleName.ToLower().Contains(s)) ||
                    c.LastName.ToLower().Contains(s) ||
                    (c.CIFNo != null && c.CIFNo.ToLower().Contains(s)) ||
                    (c.LegacyCustomerNo != null && c.LegacyCustomerNo.ToLower().Contains(s)) ||
                    (c.MobileNo != null && c.MobileNo.Contains(s)) ||
                    (c.AadhaarNo != null && c.AadhaarNo.Contains(s)) ||
                    (c.PANNo != null && c.PANNo.ToLower().Contains(s))
                );
            }

            if (onlyIncomplete)
            {
                query = query.Where(c =>
                    string.IsNullOrEmpty(c.MobileNo) ||
                    string.IsNullOrEmpty(c.AadhaarNo) ||
                    string.IsNullOrEmpty(c.PANNo) ||
                    string.IsNullOrEmpty(c.Address) ||
                    string.IsNullOrEmpty(c.Village) ||
                    c.BirthDate == null
                );
            }

            if (onlyNonOpeningDate)
            {
                var defaultOpDate = await ResolveDefaultOpeningRegistrationDateAsync();
                DateTime opStart = defaultOpDate.Date;
                DateTime opEnd = opStart.AddDays(1);
                query = query.Where(c => c.RegistrationDate < opStart || c.RegistrationDate >= opEnd);
            }

            return query;
        }

        private async Task<DateTime> ResolveDefaultOpeningRegistrationDateAsync()
        {
            var initialFy = await _context.FinancialYears.AsNoTracking()
                .OrderBy(fy => fy.StartDate)
                .ThenBy(fy => fy.FinancialYearID)
                .FirstOrDefaultAsync();
            if (initialFy != null && initialFy.StartDate != default)
            {
                return initialFy.StartDate.Date.AddDays(-1);
            }
            int fyStartYear = DateTime.Today.Month >= 4 ? DateTime.Today.Year : DateTime.Today.Year - 1;
            return new DateTime(fyStartYear, 3, 31);
        }

        // GET: api/CustomerBulk/meta
        [HttpGet("meta")]
        public async Task<IActionResult> GetMetadata()
        {
            bool isHoAdmin = User.IsHeadOfficeAdmin();
            int operatingBranchId = User.GetOperatingBranchId();

            var branchQuery = _context.Branches.AsNoTracking().Where(b => b.IsActive);
            if (!isHoAdmin)
            {
                branchQuery = branchQuery.Where(b => b.BranchID == operatingBranchId);
            }

            var branches = await branchQuery
                .Select(b => new { b.BranchID, b.BranchCode, b.BranchName, b.Address, b.BranchType })
                .ToListAsync();

            var nextCifSeq = await GetNextCifPreviewAsync();
            var defaultOpeningRegDate = await ResolveDefaultOpeningRegistrationDateAsync();

            var sanstha = await _context.SansthaDetails.AsNoTracking().FirstOrDefaultAsync();
            var sansthaDefaults = new
            {
                address = sanstha?.Address ?? "",
                village = sanstha?.Village ?? "",
                taluka = sanstha?.Taluka ?? "",
                district = sanstha?.District ?? "",
                state = sanstha?.State ?? "Maharashtra",
                pinCode = sanstha?.PinCode ?? ""
            };

            return Ok(new
            {
                branches,
                isHoAdmin,
                operatingBranchId,
                nextCif = nextCifSeq,
                sansthaDefaults,
                defaultBirthDate = "1990-01-01",
                defaultOpeningRegistrationDate = defaultOpeningRegDate.ToString("yyyy-MM-dd"),
                customerTypes = new[] { "Individual", "Joint", "Proprietorship", "Firm", "Partnership", "PvtLtd", "PublicLtd", "Trust", "Society", "SHG", "HUF" },
                kycStatuses = new[] { "Verified", "Pending", "ReKYCDue", "Simplified", "Exempted" },
                riskCategories = new[] { "Low", "Medium", "High" },
                genders = new[] { "Male", "Female", "Other" }
            });
        }

        private Task<string> GetNextCifPreviewAsync()
        {
            return Bhisi.Api.Helpers.AccountNumberHelper.GenerateUniqueCifAsync(_context);
        }

        // GET: api/CustomerBulk/existing-customers
        [HttpGet("existing-customers")]
        public async Task<IActionResult> GetExistingCustomers(
            [FromQuery] string? search = null,
            [FromQuery] int? branchId = null,
            [FromQuery] bool onlyIncomplete = false,
            [FromQuery] bool onlyNonOpeningDate = false,
            [FromQuery] int page = 1,
            [FromQuery] int limit = 100,
            [FromQuery] bool loadAll = false)
        {
            var query = await BuildFilteredExistingCustomersQueryAsync(
                search,
                branchId,
                onlyIncomplete,
                onlyNonOpeningDate,
                asNoTracking: true);

            bool effectiveLoadAll = loadAll || limit == 0;
            const int maxLoadAllRows = 25000;
            int safeLimit = effectiveLoadAll ? maxLoadAllRows : (limit > 0 && limit <= 500 ? limit : 100);
            int safePage = effectiveLoadAll ? 1 : (page > 0 ? page : 1);

            if (effectiveLoadAll && _context.Database.IsRelational())
            {
                _context.Database.SetCommandTimeout(120);
            }

            int totalMatching = await query.CountAsync();

            var orderedQuery = query.OrderBy(c => c.CustomerID);
            var pagedQuery = effectiveLoadAll
                ? orderedQuery.Take(maxLoadAllRows)
                : orderedQuery.Skip((safePage - 1) * safeLimit).Take(safeLimit);

            var list = await pagedQuery
                .Select(c => new BulkCustomerRowDto
                {
                    CustomerID = c.CustomerID,
                    CIFNo = c.CIFNo ?? string.Empty,
                    BranchID = c.BranchID,
                    RegistrationDate = c.RegistrationDate,
                    FirstName = c.FirstName,
                    MiddleName = c.MiddleName,
                    LastName = c.LastName,
                    FirstNameEng = c.FirstNameEng,
                    MiddleNameEng = c.MiddleNameEng,
                    LastNameEng = c.LastNameEng,
                    MobileNo = c.MobileNo,
                    AadhaarNo = c.AadhaarNo,
                    PANNo = c.PANNo,
                    Gender = c.Gender ?? "Male",
                    BirthDate = c.BirthDate,
                    Address = c.Address,
                    Village = c.Village,
                    Taluka = c.Taluka,
                    District = c.District,
                    Occupation = c.Occupation,
                    CustomerType = c.CustomerType ?? "Individual",
                    KYCStatus = c.KYCStatus ?? "Verified",
                    CKYCNo = c.CKYCNo,
                    RiskCategory = c.RiskCategory ?? "Low",
                    Email = c.Email,
                    NomineeName = c.NomineeName,
                    NomineeRelation = c.NomineeRelation,
                    LegacyCustomerNo = c.LegacyCustomerNo
                })
                .ToListAsync();

            return Ok(new
            {
                totalLoaded = list.Count,
                totalMatching,
                page = safePage,
                limit = effectiveLoadAll ? list.Count : safeLimit,
                loadedAll = effectiveLoadAll,
                customers = list
            });
        }

        // POST: api/CustomerBulk/validate-live
        [HttpPost("validate-live")]
        public async Task<IActionResult> ValidateLive([FromBody] List<BulkCustomerRowDto> rows, [FromQuery] int? branchId = null)
        {
            var valResult = await RunInternalValidationAsync(rows ?? new List<BulkCustomerRowDto>(), branchId);
            return Ok(new
            {
                totalRows = valResult.TotalRows,
                validCount = valResult.ValidCount,
                invalidCount = valResult.InvalidCount,
                results = valResult.Results
            });
        }

        private async Task<BulkValidationResult> RunInternalValidationAsync(List<BulkCustomerRowDto> rows, int? fallbackBranchId = null)
        {
            if (rows == null || rows.Count == 0)
            {
                return new BulkValidationResult
                {
                    TotalRows = 0,
                    ValidCount = 0,
                    InvalidCount = 0,
                    Results = new List<RowValidationItem>()
                };
            }

            bool isHoAdmin = User.IsHeadOfficeAdmin();
            int operatingBranchId = User.ResolveBranchId(fallbackBranchId);

            // Load active branches map for validating per-row BranchID and displaying branch names in duplicate messages
            var activeBranchesMap = await _context.Branches.AsNoTracking()
                .Where(b => b.IsActive)
                .ToDictionaryAsync(b => b.BranchID, b => b.BranchName);

            // Resolve true DB BranchID for existing customers (chunked so 2000+ rows never hit SQL parameter limit!)
            var existingRowIds = rows.Where(r => r.CustomerID > 0).Select(r => r.CustomerID).Distinct().ToList();
            var existingBranchPairs = await FetchInChunksAsync(existingRowIds, chunk =>
                _context.Customers.AsNoTracking()
                    .Where(c => chunk.Contains(c.CustomerID))
                    .Select(c => new { c.CustomerID, c.BranchID })
                    .ToListAsync());
            var existingBranchMap = existingBranchPairs.ToDictionary(x => x.CustomerID, x => x.BranchID);

            int ResolveRowBranchId(BulkCustomerRowDto row)
            {
                if (row.CustomerID > 0 && existingBranchMap.TryGetValue(row.CustomerID, out int dbBranchId) && dbBranchId > 0)
                    return dbBranchId;
                return isHoAdmin && row.BranchID.HasValue && row.BranchID.Value > 0
                    ? row.BranchID.Value
                    : operatingBranchId;
            }

            var results = new List<RowValidationItem>(rows.Count);

            var inputMobiles = rows
                .Where(r => !string.IsNullOrWhiteSpace(r.MobileNo))
                .Select(r => r.MobileNo!.Trim())
                .Distinct()
                .ToList();

            var inputAadhaars = rows
                .Where(r => !string.IsNullOrWhiteSpace(r.AadhaarNo))
                .Select(r => r.AadhaarNo!.Trim())
                .Distinct()
                .ToList();

            var inputPans = rows
                .Where(r => !string.IsNullOrWhiteSpace(r.PANNo))
                .Select(r => r.PANNo!.Trim().ToUpperInvariant())
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToList();

            var inputCkycs = rows
                .Where(r => !string.IsNullOrWhiteSpace(r.CKYCNo))
                .Select(r => r.CKYCNo!.Trim())
                .Distinct()
                .ToList();

            var inputLegacys = rows
                .Where(r => !string.IsNullOrWhiteSpace(r.LegacyCustomerNo))
                .Select(r => r.LegacyCustomerNo!.Trim())
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToList();

            // 1. In-Grid duplicate frequency maps
            var existingCustIdFreq = rows
                .Where(r => r.CustomerID > 0)
                .GroupBy(r => r.CustomerID)
                .ToDictionary(g => g.Key, g => g.Count());

            var mobileFreq = rows.Where(r => !string.IsNullOrWhiteSpace(r.MobileNo))
                .GroupBy(r => r.MobileNo!.Trim()).ToDictionary(g => g.Key, g => g.Count());
            var aadhaarFreq = rows.Where(r => !string.IsNullOrWhiteSpace(r.AadhaarNo))
                .GroupBy(r => r.AadhaarNo!.Trim()).ToDictionary(g => g.Key, g => g.Count());
            var panFreq = rows.Where(r => !string.IsNullOrWhiteSpace(r.PANNo))
                .GroupBy(r => r.PANNo!.Trim().ToUpperInvariant(), StringComparer.OrdinalIgnoreCase)
                .ToDictionary(g => g.Key, g => g.Count(), StringComparer.OrdinalIgnoreCase);
            var ckycFreq = rows.Where(r => !string.IsNullOrWhiteSpace(r.CKYCNo))
                .GroupBy(r => r.CKYCNo!.Trim()).ToDictionary(g => g.Key, g => g.Count());
            var legacyFreq = rows.Where(r => !string.IsNullOrWhiteSpace(r.LegacyCustomerNo))
                .GroupBy(r => $"{ResolveRowBranchId(r)}::{r.LegacyCustomerNo!.Trim().ToUpperInvariant()}")
                .ToDictionary(g => g.Key, g => g.Count());

            // 2. Fetch existing DB records in 500-item chunks so SQL Server 2100 parameter limit is never exceeded
            var dbMobileRecords = await FetchInChunksAsync(inputMobiles, chunk =>
                _context.Customers.AsNoTracking()
                    .Where(c => !c.IsDeleted && c.MobileNo != null && chunk.Contains(c.MobileNo))
                    .Select(c => new { c.CustomerID, c.MobileNo, c.CIFNo, c.FirstName, c.LastName, c.BranchID })
                    .ToListAsync());

            var dbAadhaarRecords = await FetchInChunksAsync(inputAadhaars, chunk =>
                _context.Customers.AsNoTracking()
                    .Where(c => c.AadhaarNo != null && chunk.Contains(c.AadhaarNo))
                    .Select(c => new { c.CustomerID, c.AadhaarNo, c.IsDeleted, c.CIFNo, c.FirstName, c.LastName, c.BranchID })
                    .ToListAsync());

            var dbPanRecords = await FetchInChunksAsync(inputPans, chunk =>
                _context.Customers.AsNoTracking()
                    .Where(c => c.PANNo != null && chunk.Contains(c.PANNo))
                    .Select(c => new { c.CustomerID, c.PANNo, c.IsDeleted, c.CIFNo, c.FirstName, c.LastName, c.BranchID })
                    .ToListAsync());

            var dbCkycRecords = await FetchInChunksAsync(inputCkycs, chunk =>
                _context.Customers.AsNoTracking()
                    .Where(c => c.CKYCNo != null && chunk.Contains(c.CKYCNo))
                    .Select(c => new { c.CustomerID, c.CKYCNo, c.IsDeleted, c.CIFNo, c.FirstName, c.LastName, c.BranchID })
                    .ToListAsync());

            var dbLegacyRecords = await FetchInChunksAsync(inputLegacys, chunk =>
                _context.Customers.AsNoTracking()
                    .Where(c => !c.IsDeleted && c.LegacyCustomerNo != null && chunk.Contains(c.LegacyCustomerNo))
                    .Select(c => new { c.CustomerID, c.BranchID, c.LegacyCustomerNo })
                    .ToListAsync());

            var mobileRegex = new Regex(@"^[6-9]\d{9}$", RegexOptions.Compiled);
            var aadhaarRegex = new Regex(@"^[2-9]\d{11}$", RegexOptions.Compiled);
            var repeatAadhaarRegex = new Regex(@"^(\d)\1{11}$", RegexOptions.Compiled);
            var panRegex = new Regex(@"^[A-Z]{5}\d{4}[A-Z]$", RegexOptions.Compiled);
            var ckycRegex = new Regex(@"^\d{14}$", RegexOptions.Compiled);

            for (int i = 0; i < rows.Count; i++)
            {
                var r = rows[i];
                var item = new RowValidationItem
                {
                    RowIndex = r.RowIndex > 0 ? r.RowIndex : (i + 1),
                    ClientRowId = r.ClientRowId,
                    IsValid = true
                };

                if (r.CustomerID > 0 && existingCustIdFreq.TryGetValue(r.CustomerID, out int custFreq) && custFreq > 1)
                {
                    item.Errors.Add("हा विद्यमान खातेदार ग्रिडमध्ये एकापेक्षा जास्त वेळा लोड झाला आहे.");
                }

                // Validate explicit per-row BranchID for HO multi-branch bulk imports
                if (r.CustomerID <= 0 && isHoAdmin && r.BranchID.HasValue && r.BranchID.Value > 0 &&
                    activeBranchesMap.Count > 0 && !activeBranchesMap.ContainsKey(r.BranchID.Value))
                {
                    item.Errors.Add($"अवैध किंवा निष्क्रिय शाखा क्रमांक (BranchID: {r.BranchID.Value}).");
                }

                // Mandatory fields
                if (string.IsNullOrWhiteSpace(r.FirstName))
                    item.Errors.Add("पहिले नाव आवश्यक आहे (First name is required).");
                if (string.IsNullOrWhiteSpace(r.LastName))
                    item.Errors.Add("आडनाव आवश्यक आहे (Last name is required).");

                // MaxLength parity checks with Customer model
                CheckMaxLength(r.FirstName, 50, "पहिले नाव", item.Errors);
                CheckMaxLength(r.MiddleName, 50, "मधले नाव", item.Errors);
                CheckMaxLength(r.LastName, 50, "आडनाव", item.Errors);
                CheckMaxLength(r.FirstNameEng, 50, "First Name (Eng)", item.Errors);
                CheckMaxLength(r.MiddleNameEng, 50, "Middle Name (Eng)", item.Errors);
                CheckMaxLength(r.LastNameEng, 50, "Last Name (Eng)", item.Errors);
                CheckMaxLength(r.LegacyCustomerNo, 50, "जुना खातेदार क्र.", item.Errors);
                CheckMaxLength(r.Village, 100, "गाव / शहर", item.Errors);
                CheckMaxLength(r.Taluka, 100, "तालुका", item.Errors);
                CheckMaxLength(r.District, 100, "जिल्हा", item.Errors);
                CheckMaxLength(r.Address, 500, "पत्ता", item.Errors);
                CheckMaxLength(r.Occupation, 100, "व्यवसाय", item.Errors);
                CheckMaxLength(r.NomineeName, 150, "वारसदार नाव", item.Errors);
                CheckMaxLength(r.NomineeRelation, 50, "वारसदार नाते", item.Errors);
                CheckMaxLength(r.Email, 150, "ईमेल", item.Errors);

                string normGender = NormalizeGender(r.Gender);
                if (normGender.Length > 10 || (normGender != "Male" && normGender != "Female" && normGender != "Other"))
                {
                    item.Errors.Add("लिंग मूल्य अवैध आहे (Male / Female / Other असावे).");
                }

                if (!string.IsNullOrWhiteSpace(r.CustomerType) && !AllowedCustomerTypes.Contains(r.CustomerType.Trim()))
                    item.Errors.Add($"खातेदार प्रकार '{r.CustomerType}' अवैध आहे.");

                if (!string.IsNullOrWhiteSpace(r.KYCStatus) && !AllowedKycStatuses.Contains(r.KYCStatus.Trim()))
                    item.Errors.Add($"केवायसी स्थिती '{r.KYCStatus}' अवैध आहे.");

                if (!string.IsNullOrWhiteSpace(r.RiskCategory) && !AllowedRiskCategories.Contains(r.RiskCategory.Trim()))
                    item.Errors.Add($"जोखीम वर्ग '{r.RiskCategory}' अवैध आहे.");

                if (!string.IsNullOrWhiteSpace(r.Email))
                {
                    try
                    {
                        var mail = new MailAddress(r.Email.Trim());
                        if (!mail.Address.Contains('.'))
                            item.Errors.Add("ईमेल फॉरमॅट अवैध आहे.");
                    }
                    catch
                    {
                        item.Errors.Add("ईमेल फॉरमॅट अवैध आहे.");
                    }
                }

                // Mobile validation (format is strict error; duplicates are Warnings so family members sharing a mobile can be migrated)
                if (!string.IsNullOrWhiteSpace(r.MobileNo))
                {
                    var mob = r.MobileNo.Trim();
                    if (!mobileRegex.IsMatch(mob))
                    {
                        item.Errors.Add("मोबाईल नंबर १० अंकी वैध असावा (१० अंक, ६-९ ने सुरू).");
                    }
                    else if (mobileFreq.TryGetValue(mob, out int mCount) && mCount > 1)
                    {
                        item.Warnings.Add($"या ग्रिडमध्ये मोबाईल नंबर '{mob}' {mCount} खातेदारांकडे आला आहे (कुटुंबातील सदस्य असल्यास पुढे सुरू ठेवता येईल).");
                    }
                    else
                    {
                        var mobMatch = dbMobileRecords.FirstOrDefault(c => c.MobileNo == mob && c.CustomerID != r.CustomerID);
                        if (mobMatch != null)
                        {
                            string mobBranch = activeBranchesMap.TryGetValue(mobMatch.BranchID, out var bn) ? bn : $"शाखा #{mobMatch.BranchID}";
                            string mobName = $"{mobMatch.FirstName} {mobMatch.LastName}".Trim();
                            item.Warnings.Add($"हा मोबाईल नंबर '{mob}' आधीच '{mobName}' (CIF: {mobMatch.CIFNo ?? "-"}, {mobBranch}) यांच्याकडे आहे (कुटुंबातील सदस्य असल्यास पुढे सुरू ठेवता येईल).");
                        }
                    }
                }

                // Aadhaar validation (Format + Repeating Digits + Verhoeff Checksum)
                if (!string.IsNullOrWhiteSpace(r.AadhaarNo))
                {
                    var aadh = r.AadhaarNo.Trim();
                    if (!aadhaarRegex.IsMatch(aadh))
                    {
                        item.Errors.Add("आधार क्रमांक १२ अंकी वैध असावा (२-९ ने सुरू).");
                    }
                    else if (repeatAadhaarRegex.IsMatch(aadh) || !IsValidVerhoeff(aadh))
                    {
                        item.Errors.Add("आधार क्रमांक अमान्य आहे (Verhoeff चेकसम जुळत नाही).");
                    }
                    else if (aadhaarFreq.TryGetValue(aadh, out int aCount) && aCount > 1)
                    {
                        item.Errors.Add($"या ग्रिडमध्ये आधार क्रमांक '{aadh}' एकापेक्षा जास्त वेळा आला आहे.");
                    }
                    else
                    {
                        var match = dbAadhaarRecords.FirstOrDefault(c => c.AadhaarNo == aadh && c.CustomerID != r.CustomerID);
                        if (match != null)
                        {
                            string matchBranch = activeBranchesMap.TryGetValue(match.BranchID, out var bn) ? bn : $"शाखा #{match.BranchID}";
                            string matchName = $"{match.FirstName} {match.LastName}".Trim();
                            string matchMeta = $"'{matchName}' (CIF: {match.CIFNo ?? "-"}, शाखा: {matchBranch})";
                            item.Errors.Add(match.IsDeleted
                                ? $"हा आधार क्रमांक '{aadh}' पूर्वी डिलीट केलेल्या नोंदीत {matchMeta} वापरलेला आहे."
                                : $"हा आधार क्रमांक '{aadh}' आधीच {matchMeta} यांच्या नावे नोंदवला आहे.");
                        }
                    }
                }

                // PAN validation
                if (!string.IsNullOrWhiteSpace(r.PANNo))
                {
                    var pan = r.PANNo.Trim().ToUpperInvariant();
                    if (!panRegex.IsMatch(pan))
                    {
                        item.Errors.Add("पॅन नंबर वैध स्वरूपात असावा (उदा. ABCDE1234F).");
                    }
                    else if (panFreq.TryGetValue(pan, out int pCount) && pCount > 1)
                    {
                        item.Errors.Add($"या ग्रिडमध्ये पॅन नंबर '{pan}' एकापेक्षा जास्त वेळा आला आहे.");
                    }
                    else
                    {
                        var match = dbPanRecords.FirstOrDefault(c => c.PANNo != null && c.PANNo.Equals(pan, StringComparison.OrdinalIgnoreCase) && c.CustomerID != r.CustomerID);
                        if (match != null)
                        {
                            string matchBranch = activeBranchesMap.TryGetValue(match.BranchID, out var bn) ? bn : $"शाखा #{match.BranchID}";
                            string matchName = $"{match.FirstName} {match.LastName}".Trim();
                            string matchMeta = $"'{matchName}' (CIF: {match.CIFNo ?? "-"}, शाखा: {matchBranch})";
                            item.Errors.Add(match.IsDeleted
                                ? $"हा पॅन नंबर '{pan}' पूर्वी डिलीट केलेल्या नोंदीत {matchMeta} वापरलेला आहे."
                                : $"हा पॅन नंबर '{pan}' आधीच {matchMeta} यांच्या नावे नोंदवला आहे.");
                        }
                    }
                }

                // CKYC validation
                if (!string.IsNullOrWhiteSpace(r.CKYCNo))
                {
                    var ckyc = r.CKYCNo.Trim();
                    if (!ckycRegex.IsMatch(ckyc))
                    {
                        item.Errors.Add("सी-केवायसी (CKYC) क्रमांक १४ अंकी असावा.");
                    }
                    else if (ckycFreq.TryGetValue(ckyc, out int cCount) && cCount > 1)
                    {
                        item.Errors.Add($"या ग्रिडमध्ये CKYC क्रमांक '{ckyc}' पुनरावृत्ती झाला आहे.");
                    }
                    else
                    {
                        var match = dbCkycRecords.FirstOrDefault(c => c.CKYCNo == ckyc && c.CustomerID != r.CustomerID);
                        if (match != null)
                        {
                            string matchBranch = activeBranchesMap.TryGetValue(match.BranchID, out var bn) ? bn : $"शाखा #{match.BranchID}";
                            string matchName = $"{match.FirstName} {match.LastName}".Trim();
                            string matchMeta = $"'{matchName}' (CIF: {match.CIFNo ?? "-"}, शाखा: {matchBranch})";
                            item.Errors.Add(match.IsDeleted
                                ? $"हा CKYC क्रमांक '{ckyc}' पूर्वी डिलीट केलेल्या नोंदीत {matchMeta} वापरलेला आहे."
                                : $"हा CKYC क्रमांक '{ckyc}' आधीच {matchMeta} यांच्या नावे नोंदवला आहे.");
                        }
                    }
                }

                // LegacyCustomerNo validation (Branch-wise unique)
                if (!string.IsNullOrWhiteSpace(r.LegacyCustomerNo))
                {
                    var leg = r.LegacyCustomerNo.Trim();
                    int rowBranchId = ResolveRowBranchId(r);
                    string legKey = $"{rowBranchId}::{leg.ToUpperInvariant()}";
                    if (legacyFreq.TryGetValue(legKey, out int lCount) && lCount > 1)
                    {
                        item.Errors.Add($"या शाखेतील ग्रिडमध्ये जुना ग्राहक क्र. '{leg}' एकापेक्षा जास्त वेळा आला आहे.");
                    }
                    else if (dbLegacyRecords.Any(c => c.BranchID == rowBranchId && c.LegacyCustomerNo != null && c.LegacyCustomerNo.Equals(leg, StringComparison.OrdinalIgnoreCase) && c.CustomerID != r.CustomerID))
                    {
                        item.Errors.Add($"हा जुना ग्राहक क्र. '{leg}' या शाखेत आधीच नोंदवला आहे.");
                    }
                }

                // Registration Date check (cannot be in future)
                if (r.RegistrationDate.HasValue && r.RegistrationDate.Value.Date > DateTime.Today)
                {
                    item.Errors.Add("नोंदणी दिनांक भविष्यातील असू शकत नाही.");
                }

                // Birth Date check & Minor warning
                if (r.BirthDate.HasValue)
                {
                    if (r.BirthDate.Value.Date > DateTime.Today)
                    {
                        item.Errors.Add("जन्मतारीख भविष्यातील असू शकत नाही.");
                    }
                    else if (r.BirthDate.Value.Date > DateTime.Today.AddYears(-18))
                    {
                        item.Warnings.Add("ग्राहक अल्पवयीन (वय १८ पेक्षा कमी - Minor) आहे.");
                    }
                }

                if (!string.IsNullOrWhiteSpace(r.NomineeName) && string.IsNullOrWhiteSpace(r.NomineeRelation))
                {
                    item.Warnings.Add("वारसदाराचे नाव भरले आहे, नाते (Relation) देखील भरणे उचित ठरेल.");
                }

                item.IsValid = item.Errors.Count == 0;
                results.Add(item);
            }

            int validCount = results.Count(x => x.IsValid);
            int invalidCount = results.Count(x => !x.IsValid);

            return new BulkValidationResult
            {
                TotalRows = rows.Count,
                ValidCount = validCount,
                InvalidCount = invalidCount,
                Results = results
            };
        }

        // POST: api/CustomerBulk/save
        [HttpPost("save")]
        public async Task<IActionResult> BulkSaveCustomers([FromBody] BulkSaveRequest request)
        {
            if (request == null || request.Customers == null || request.Customers.Count == 0)
            {
                return BadRequest(new { message = "कोणतीही ग्राहक माहिती मिळालेली नाही (No data provided)." });
            }

            var sw = Stopwatch.StartNew();
            var (userId, username, _, _) = GetCurrentUserContext();
            bool isHoAdmin = User.IsHeadOfficeAdmin();
            int targetBranchId = User.ResolveBranchId(request.BranchID);
            DateTime defaultOpeningDate = await ResolveDefaultOpeningRegistrationDateAsync();

            if (request.DefaultRegistrationDate.HasValue && request.DefaultRegistrationDate.Value.Date > DateTime.Today)
            {
                return BadRequest(new { message = "डीफॉल्ट नोंदणी दिनांक भविष्यातील असू शकत नाही." });
            }

            var valResult = await RunInternalValidationAsync(request.Customers, targetBranchId);

            var validCandidates = new List<BulkCustomerRowDto>();
            var skippedCandidates = new List<BulkCustomerRowDto>();
            var validationErrors = new List<RowValidationItem>();
            var savedClientRowIds = new List<string>();
            var skippedClientRowIds = new List<string>();

            for (int i = 0; i < request.Customers.Count; i++)
            {
                var row = request.Customers[i];
                var vItem = valResult.Results[i];

                if (vItem.IsValid)
                {
                    validCandidates.Add(row);
                }
                else
                {
                    validationErrors.Add(vItem);
                    if (!string.IsNullOrWhiteSpace(row.ClientRowId))
                    {
                        skippedClientRowIds.Add(row.ClientRowId);
                    }
                    if (!request.SaveValidOnly)
                    {
                        return BadRequest(new
                        {
                            message = $"ओळ क्र. {vItem.RowIndex} मध्ये त्रुटी आहेत. कृपया त्रुटी दुरुस्त करा किंवा 'केवळ वैध नोंदी जतन करा' निवडा.",
                            errorRow = vItem.RowIndex,
                            errors = vItem.Errors,
                            validationErrors
                        });
                    }
                    skippedCandidates.Add(row);
                }
            }

            if (validCandidates.Count == 0)
            {
                return BadRequest(new
                {
                    message = "जतन करण्यासाठी एकही वैध ग्राहक सापडला नाही. कृपया सर्व त्रुटी तपासा.",
                    validationErrors
                });
            }

            var toInsert = validCandidates.Where(c => c.CustomerID <= 0).ToList();
            var toUpdate = validCandidates.Where(c => c.CustomerID > 0).ToList();

            Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction? transaction = null;
            if (_context.Database.IsRelational())
            {
                transaction = await _context.Database.BeginTransactionAsync();
            }
            try
            {
                int actualUpdatedCount = 0;

                // Validate existing customers & branch isolation before making writes (chunked for 2000+ rows)
                Dictionary<int, Customer> existingMap = new();
                if (toUpdate.Count > 0)
                {
                    if (_context.Database.IsRelational() && toUpdate.Count > 400)
                    {
                        _context.Database.SetCommandTimeout(120);
                    }

                    var updateIds = toUpdate.Select(u => u.CustomerID).Distinct().ToList();
                    var existingCustomers = await FetchInChunksAsync(updateIds, chunk =>
                        _context.Customers
                            .Where(c => chunk.Contains(c.CustomerID) && !c.IsDeleted)
                            .ToListAsync());

                    existingMap = existingCustomers.ToDictionary(c => c.CustomerID);

                    foreach (var dto in toUpdate)
                    {
                        if (!existingMap.TryGetValue(dto.CustomerID, out var existing))
                        {
                            if (transaction != null) await transaction.RollbackAsync();
                            return BadRequest(new { message = $"खातेदार क्रमांक {dto.CustomerID} सक्रिय स्थितीत सापडला नाही (किंवा डिलीट झाला आहे)." });
                        }

                        if (!isHoAdmin && existing.BranchID != targetBranchId)
                        {
                            if (transaction != null) await transaction.RollbackAsync();
                            return StatusCode(403, new { message = $"खातेदार '{existing.FirstName} {existing.LastName}' आपल्या शाखेतील नसल्यामुळे अद्यतनित करण्याची परवानगी नाही." });
                        }
                    }
                }

                // 1. Reserve CIF block ONLY for NEW customers
                string startCif = string.Empty;
                string endCif = string.Empty;
                var newCifList = new List<string>();

                if (toInsert.Count > 0)
                {
                    var cifRes = await ReserveCifBlockAsync(toInsert.Count);
                    startCif = cifRes.startCif;
                    endCif = cifRes.endCif;
                    newCifList = cifRes.cifList;
                }

                // 2. Generate Unique Batch Reference
                string batchNumber = $"CUST-BLK-{DateTime.UtcNow:yyyyMMddHHmmss}-{Guid.NewGuid().ToString("N")[..4].ToUpperInvariant()}";

                var batchRecord = new CustomerImportBatch
                {
                    BatchNumber = batchNumber,
                    FileName = string.IsNullOrWhiteSpace(request.BatchName) ? "DirectGridEntry" : request.BatchName,
                    InputMode = "DirectGrid",
                    InstitutionID = 1,
                    HomeBranchID = targetBranchId,
                    TotalRecords = request.Customers.Count,
                    ValidRecords = validCandidates.Count,
                    InvalidRecords = skippedCandidates.Count,
                    ImportedRecords = toInsert.Count,
                    MergedRecords = 0,
                    SkippedRecords = skippedCandidates.Count,
                    Status = "Completed",
                    MakerUserID = userId,
                    MakerUsername = username,
                    SubmittedOn = DateTime.UtcNow,
                    CheckerUserID = userId,
                    CheckerUsername = username,
                    ApprovedOn = DateTime.UtcNow,
                    StartCif = startCif,
                    EndCif = endCif,
                    CreatedOn = DateTime.UtcNow
                };

                _context.CustomerImportBatches.Add(batchRecord);
                await _context.SaveChangesAsync();

                // 3. INSERT New Customers
                var branchInsertCounts = new Dictionary<int, int>();
                for (int i = 0; i < toInsert.Count; i++)
                {
                    var dto = toInsert[i];
                    string assignedCif = newCifList[i];
                    int rowBranchId = isHoAdmin && dto.BranchID.HasValue && dto.BranchID.Value > 0
                        ? dto.BranchID.Value
                        : targetBranchId;
                    branchInsertCounts[rowBranchId] = branchInsertCounts.TryGetValue(rowBranchId, out int bc) ? bc + 1 : 1;

                    DateTime effectiveRegDate = (dto.RegistrationDate ?? request.DefaultRegistrationDate ?? defaultOpeningDate).Date;

                    var cust = new Customer
                    {
                        BranchID = rowBranchId,
                        CIFNo = assignedCif,
                        FirstName = dto.FirstName.Trim(),
                        MiddleName = string.IsNullOrWhiteSpace(dto.MiddleName) ? null : dto.MiddleName.Trim(),
                        LastName = dto.LastName.Trim(),
                        FirstNameEng = string.IsNullOrWhiteSpace(dto.FirstNameEng) ? null : dto.FirstNameEng.Trim(),
                        MiddleNameEng = string.IsNullOrWhiteSpace(dto.MiddleNameEng) ? null : dto.MiddleNameEng.Trim(),
                        LastNameEng = string.IsNullOrWhiteSpace(dto.LastNameEng) ? null : dto.LastNameEng.Trim(),
                        MobileNo = string.IsNullOrWhiteSpace(dto.MobileNo) ? null : dto.MobileNo.Trim(),
                        AadhaarNo = string.IsNullOrWhiteSpace(dto.AadhaarNo) ? null : dto.AadhaarNo.Trim(),
                        PANNo = string.IsNullOrWhiteSpace(dto.PANNo) ? null : dto.PANNo.Trim().ToUpperInvariant(),
                        Gender = NormalizeGender(dto.Gender),
                        BirthDate = dto.BirthDate,
                        Address = string.IsNullOrWhiteSpace(dto.Address) ? null : dto.Address.Trim(),
                        Village = string.IsNullOrWhiteSpace(dto.Village) ? null : dto.Village.Trim(),
                        Taluka = string.IsNullOrWhiteSpace(dto.Taluka) ? null : dto.Taluka.Trim(),
                        District = string.IsNullOrWhiteSpace(dto.District) ? null : dto.District.Trim(),
                        Occupation = string.IsNullOrWhiteSpace(dto.Occupation) ? "शेती" : dto.Occupation.Trim(),
                        CustomerType = string.IsNullOrWhiteSpace(dto.CustomerType) ? "Individual" : dto.CustomerType.Trim(),
                        KYCStatus = string.IsNullOrWhiteSpace(dto.KYCStatus) ? "Verified" : dto.KYCStatus.Trim(),
                        CKYCNo = string.IsNullOrWhiteSpace(dto.CKYCNo) ? null : dto.CKYCNo.Trim(),
                        RiskCategory = string.IsNullOrWhiteSpace(dto.RiskCategory) ? "Low" : dto.RiskCategory.Trim(),
                        Email = string.IsNullOrWhiteSpace(dto.Email) ? null : dto.Email.Trim(),
                        NomineeName = string.IsNullOrWhiteSpace(dto.NomineeName) ? null : dto.NomineeName.Trim(),
                        NomineeRelation = string.IsNullOrWhiteSpace(dto.NomineeRelation) ? null : dto.NomineeRelation.Trim(),
                        LegacyCustomerNo = string.IsNullOrWhiteSpace(dto.LegacyCustomerNo) ? null : dto.LegacyCustomerNo.Trim(),
                        HomeBranchID = rowBranchId,
                        ImportBatchID = batchRecord.BatchID,
                        Status = "Active",
                        IsDeleted = false,
                        IsMinor = dto.BirthDate.HasValue && dto.BirthDate.Value.Date > DateTime.Today.AddYears(-18),
                        CreatedBy = userId,
                        CreatedOn = DateTime.UtcNow,
                        RegistrationDate = effectiveRegDate
                    };

                    _context.Customers.Add(cust);
                    if (!string.IsNullOrWhiteSpace(dto.ClientRowId))
                    {
                        savedClientRowIds.Add(dto.ClientRowId);
                    }
                }

                // 4. UPDATE Existing Customers ONLY if any value actually changed
                foreach (var dto in toUpdate)
                {
                    if (!existingMap.TryGetValue(dto.CustomerID, out var existing))
                        continue;

                    string nextFirstName = dto.FirstName.Trim();
                    string? nextMiddleName = string.IsNullOrWhiteSpace(dto.MiddleName) ? null : dto.MiddleName.Trim();
                    string nextLastName = dto.LastName.Trim();
                    string? nextFirstEng = string.IsNullOrWhiteSpace(dto.FirstNameEng) ? null : dto.FirstNameEng.Trim();
                    string? nextMidEng = string.IsNullOrWhiteSpace(dto.MiddleNameEng) ? null : dto.MiddleNameEng.Trim();
                    string? nextLastEng = string.IsNullOrWhiteSpace(dto.LastNameEng) ? null : dto.LastNameEng.Trim();
                    string? nextMobile = string.IsNullOrWhiteSpace(dto.MobileNo) ? null : dto.MobileNo.Trim();
                    string? nextAadhaar = string.IsNullOrWhiteSpace(dto.AadhaarNo) ? null : dto.AadhaarNo.Trim();
                    string? nextPan = string.IsNullOrWhiteSpace(dto.PANNo) ? null : dto.PANNo.Trim().ToUpperInvariant();
                    string nextGender = NormalizeGender(dto.Gender);
                    DateTime? nextBirthDate = dto.BirthDate;
                    DateTime nextRegDate = dto.RegistrationDate.HasValue ? dto.RegistrationDate.Value.Date : existing.RegistrationDate.Date;
                    string? nextAddress = string.IsNullOrWhiteSpace(dto.Address) ? null : dto.Address.Trim();
                    string? nextVillage = string.IsNullOrWhiteSpace(dto.Village) ? null : dto.Village.Trim();
                    string? nextTaluka = string.IsNullOrWhiteSpace(dto.Taluka) ? null : dto.Taluka.Trim();
                    string? nextDistrict = string.IsNullOrWhiteSpace(dto.District) ? null : dto.District.Trim();
                    string? nextOccupation = string.IsNullOrWhiteSpace(dto.Occupation) ? existing.Occupation : dto.Occupation.Trim();
                    string nextCustType = string.IsNullOrWhiteSpace(dto.CustomerType) ? "Individual" : dto.CustomerType.Trim();
                    string nextKyc = string.IsNullOrWhiteSpace(dto.KYCStatus) ? "Verified" : dto.KYCStatus.Trim();
                    string? nextCkyc = string.IsNullOrWhiteSpace(dto.CKYCNo) ? null : dto.CKYCNo.Trim();
                    string nextRisk = string.IsNullOrWhiteSpace(dto.RiskCategory) ? "Low" : dto.RiskCategory.Trim();
                    string? nextEmail = string.IsNullOrWhiteSpace(dto.Email) ? null : dto.Email.Trim();
                    string? nextNomName = string.IsNullOrWhiteSpace(dto.NomineeName) ? null : dto.NomineeName.Trim();
                    string? nextNomRel = string.IsNullOrWhiteSpace(dto.NomineeRelation) ? null : dto.NomineeRelation.Trim();
                    string? nextLegacy = string.IsNullOrWhiteSpace(dto.LegacyCustomerNo) ? null : dto.LegacyCustomerNo.Trim();

                    bool changed =
                        !string.Equals(existing.FirstName, nextFirstName, StringComparison.Ordinal) ||
                        !string.Equals(existing.MiddleName, nextMiddleName, StringComparison.Ordinal) ||
                        !string.Equals(existing.LastName, nextLastName, StringComparison.Ordinal) ||
                        !string.Equals(existing.FirstNameEng, nextFirstEng, StringComparison.Ordinal) ||
                        !string.Equals(existing.MiddleNameEng, nextMidEng, StringComparison.Ordinal) ||
                        !string.Equals(existing.LastNameEng, nextLastEng, StringComparison.Ordinal) ||
                        !string.Equals(existing.MobileNo, nextMobile, StringComparison.Ordinal) ||
                        !string.Equals(existing.AadhaarNo, nextAadhaar, StringComparison.Ordinal) ||
                        !string.Equals(existing.PANNo, nextPan, StringComparison.Ordinal) ||
                        !string.Equals(existing.Gender ?? "Male", nextGender, StringComparison.Ordinal) ||
                        existing.BirthDate?.Date != nextBirthDate?.Date ||
                        existing.RegistrationDate.Date != nextRegDate ||
                        !string.Equals(existing.Address, nextAddress, StringComparison.Ordinal) ||
                        !string.Equals(existing.Village, nextVillage, StringComparison.Ordinal) ||
                        !string.Equals(existing.Taluka, nextTaluka, StringComparison.Ordinal) ||
                        !string.Equals(existing.District, nextDistrict, StringComparison.Ordinal) ||
                        !string.Equals(existing.Occupation, nextOccupation, StringComparison.Ordinal) ||
                        !string.Equals(existing.CustomerType, nextCustType, StringComparison.Ordinal) ||
                        !string.Equals(existing.KYCStatus, nextKyc, StringComparison.Ordinal) ||
                        !string.Equals(existing.CKYCNo, nextCkyc, StringComparison.Ordinal) ||
                        !string.Equals(existing.RiskCategory, nextRisk, StringComparison.Ordinal) ||
                        !string.Equals(existing.Email, nextEmail, StringComparison.Ordinal) ||
                        !string.Equals(existing.NomineeName, nextNomName, StringComparison.Ordinal) ||
                        !string.Equals(existing.NomineeRelation, nextNomRel, StringComparison.Ordinal) ||
                        !string.Equals(existing.LegacyCustomerNo, nextLegacy, StringComparison.Ordinal);

                    if (!string.IsNullOrWhiteSpace(dto.ClientRowId))
                    {
                        savedClientRowIds.Add(dto.ClientRowId);
                    }

                    if (!changed)
                    {
                        continue;
                    }

                    existing.FirstName = nextFirstName;
                    existing.MiddleName = nextMiddleName;
                    existing.LastName = nextLastName;
                    existing.FirstNameEng = nextFirstEng;
                    existing.MiddleNameEng = nextMidEng;
                    existing.LastNameEng = nextLastEng;
                    existing.MobileNo = nextMobile;
                    existing.AadhaarNo = nextAadhaar;
                    existing.PANNo = nextPan;
                    existing.Gender = nextGender;
                    existing.BirthDate = nextBirthDate;
                    existing.RegistrationDate = nextRegDate;
                    existing.IsMinor = nextBirthDate.HasValue && nextBirthDate.Value.Date > DateTime.Today.AddYears(-18);
                    existing.Address = nextAddress;
                    existing.Village = nextVillage;
                    existing.Taluka = nextTaluka;
                    existing.District = nextDistrict;
                    existing.Occupation = nextOccupation;
                    existing.CustomerType = nextCustType;
                    existing.KYCStatus = nextKyc;
                    existing.CKYCNo = nextCkyc;
                    existing.RiskCategory = nextRisk;
                    existing.Email = nextEmail;
                    existing.NomineeName = nextNomName;
                    existing.NomineeRelation = nextNomRel;
                    existing.LegacyCustomerNo = nextLegacy;
                    existing.UpdatedBy = userId;
                    existing.UpdatedOn = DateTime.UtcNow;

                    actualUpdatedCount++;
                }

                batchRecord.MergedRecords = actualUpdatedCount;
                await _context.SaveChangesAsync();

                sw.Stop();
                batchRecord.ExecutionTimeMs = sw.ElapsedMilliseconds;
                await _context.SaveChangesAsync();

                string branchBreakdownSummary = string.Empty;
                if (branchInsertCounts.Count > 0)
                {
                    var bNames = await _context.Branches.AsNoTracking()
                        .Where(b => branchInsertCounts.Keys.Contains(b.BranchID))
                        .ToDictionaryAsync(b => b.BranchID, b => b.BranchName);
                    branchBreakdownSummary = string.Join(", ", branchInsertCounts
                        .OrderBy(kv => kv.Key)
                        .Select(kv => $"{(bNames.TryGetValue(kv.Key, out var nm) ? nm : $"शाखा #{kv.Key}")}: {kv.Value}"));
                }

                _context.AuditLogs.Add(new AuditLog
                {
                    UserID = userId,
                    Username = username,
                    Action = "BULK_CUSTOMER_UPSERT",
                    EntityName = "Customer",
                    EntityID = batchRecord.BatchNumber,
                    Timestamp = DateTime.Now,
                    IPAddress = HttpContext.Connection.RemoteIpAddress?.ToString() ?? "127.0.0.1",
                    Details = $"बल्क ग्राहक: नवीन नोंदवले: {toInsert.Count}, अद्ययावत केले: {actualUpdatedCount}. CIF Range: {startCif} ते {endCif}" +
                              (string.IsNullOrEmpty(branchBreakdownSummary) ? string.Empty : $" | शाखानिहाय: {branchBreakdownSummary}"),
                    Status = "SUCCESS"
                });
                await _context.SaveChangesAsync();

                if (transaction != null) await transaction.CommitAsync();
                ShareCleanupHelper.InvalidateCustomerListCache(_cache, HttpContext);

                string msg;
                if (toInsert.Count > 0 && actualUpdatedCount > 0)
                {
                    msg = $"{toInsert.Count} नवीन ग्राहक नोंदवले व {actualUpdatedCount} ग्राहक अद्ययावत केले (नवीन CIF: {startCif} ते {endCif}).";
                }
                else if (toInsert.Count > 0)
                {
                    msg = $"{toInsert.Count} नवीन ग्राहक यशस्वीरित्या जतन झाले (नवीन CIF: {startCif} ते {endCif}).";
                }
                else if (actualUpdatedCount > 0)
                {
                    msg = $"{actualUpdatedCount} ग्राहक यशस्वीरित्या अद्ययावत (Update) झाले.";
                }
                else
                {
                    msg = "विद्यमान खातेदारांच्या माहितीत कोणताही नवीन बदल आढळला नाही.";
                }

                return Ok(new
                {
                    success = true,
                    batchNumber = batchRecord.BatchNumber,
                    totalProcessed = request.Customers.Count,
                    insertedCount = toInsert.Count,
                    updatedCount = actualUpdatedCount,
                    importedCount = toInsert.Count + actualUpdatedCount,
                    skippedCount = skippedCandidates.Count,
                    savedClientRowIds,
                    skippedClientRowIds,
                    validationErrors,
                    startCif,
                    endCif,
                    executionTimeMs = sw.ElapsedMilliseconds,
                    message = msg
                });
            }
            catch (Exception ex)
            {
                if (transaction != null) await transaction.RollbackAsync();
                string details = ex.InnerException?.Message ?? ex.Message;
                return StatusCode(500, new
                {
                    success = false,
                    message = "बल्क ग्राहक जतन करताना त्रुटी आली: " + details
                });
            }
            finally
            {
                if (transaction != null) await transaction.DisposeAsync();
            }
        }

        private Task<(string startCif, string endCif, List<string> cifList)> ReserveCifBlockAsync(int count)
        {
            return Bhisi.Api.Helpers.AccountNumberHelper.ReserveNextCifBlockAsync(_context, count);
        }

        private static (bool IsValid, string? ErrorMessage, string? Address, string? Village, string? Taluka, string? District, bool OverwriteAll)
            ValidateAddressUpdateRequest(BulkAddressUpdateRequest? request)
        {
            if (request == null)
            {
                return (false, "कृपया पत्ता अद्ययावत करण्यासाठी माहिती पाठवा.", null, null, null, null, false);
            }

            string? addr = string.IsNullOrWhiteSpace(request.Address) ? null : request.Address.Trim();
            string? vill = string.IsNullOrWhiteSpace(request.Village) ? null : request.Village.Trim();
            string? tal = string.IsNullOrWhiteSpace(request.Taluka) ? null : request.Taluka.Trim();
            string? dist = string.IsNullOrWhiteSpace(request.District) ? null : request.District.Trim();

            if (addr == null && vill == null && tal == null && dist == null)
            {
                return (false, "कृपया पत्ता, गाव, तालुका किंवा जिल्हा यापैकी किमान एक फील्ड भरा.", null, null, null, null, false);
            }

            var errors = new List<string>();
            CheckMaxLength(addr, 500, "पत्ता", errors);
            CheckMaxLength(vill, 100, "गाव / शहर", errors);
            CheckMaxLength(tal, 100, "तालुका", errors);
            CheckMaxLength(dist, 100, "जिल्हा", errors);

            if (errors.Count > 0)
            {
                return (false, string.Join(" ", errors), null, null, null, null, false);
            }

            bool overwriteAll = string.Equals(request.UpdateMode?.Trim(), "OverwriteAll", StringComparison.OrdinalIgnoreCase);
            return (true, null, addr, vill, tal, dist, overwriteAll);
        }

        private static bool EvaluateAddressChange(
            string? curAddr, string? curVill, string? curTal, string? curDist,
            string? reqAddr, string? reqVill, string? reqTal, string? reqDist,
            bool overwriteAll,
            out string? nextAddr, out string? nextVill, out string? nextTal, out string? nextDist)
        {
            nextAddr = curAddr;
            nextVill = curVill;
            nextTal = curTal;
            nextDist = curDist;

            bool changed = false;

            if (reqAddr != null && (overwriteAll || string.IsNullOrWhiteSpace(curAddr)) && !string.Equals(curAddr?.Trim(), reqAddr, StringComparison.Ordinal))
            {
                nextAddr = reqAddr;
                changed = true;
            }
            if (reqVill != null && (overwriteAll || string.IsNullOrWhiteSpace(curVill)) && !string.Equals(curVill?.Trim(), reqVill, StringComparison.Ordinal))
            {
                nextVill = reqVill;
                changed = true;
            }
            if (reqTal != null && (overwriteAll || string.IsNullOrWhiteSpace(curTal)) && !string.Equals(curTal?.Trim(), reqTal, StringComparison.Ordinal))
            {
                nextTal = reqTal;
                changed = true;
            }
            if (reqDist != null && (overwriteAll || string.IsNullOrWhiteSpace(curDist)) && !string.Equals(curDist?.Trim(), reqDist, StringComparison.Ordinal))
            {
                nextDist = reqDist;
                changed = true;
            }

            return changed;
        }

        // POST: api/CustomerBulk/bulk-update-address/preview
        [HttpPost("bulk-update-address/preview")]
        public async Task<IActionResult> PreviewBulkUpdateAddress([FromBody] BulkAddressUpdateRequest request)
        {
            var validation = ValidateAddressUpdateRequest(request);
            if (!validation.IsValid)
            {
                return BadRequest(new { message = validation.ErrorMessage });
            }

            var query = await BuildFilteredExistingCustomersQueryAsync(
                request.Search,
                request.BranchID,
                request.OnlyIncomplete,
                request.OnlyNonOpeningDate,
                asNoTracking: true);

            var candidates = await query
                .OrderBy(c => c.CustomerID)
                .Select(c => new
                {
                    c.CustomerID,
                    c.CIFNo,
                    c.FirstName,
                    c.MiddleName,
                    c.LastName,
                    c.Address,
                    c.Village,
                    c.Taluka,
                    c.District
                })
                .ToListAsync();

            int willUpdateCount = 0;
            var sampleCustomers = new List<object>(5);

            foreach (var c in candidates)
            {
                if (EvaluateAddressChange(
                        c.Address, c.Village, c.Taluka, c.District,
                        validation.Address, validation.Village, validation.Taluka, validation.District,
                        validation.OverwriteAll,
                        out var nextAddr, out var nextVill, out var nextTal, out var nextDist))
                {
                    willUpdateCount++;
                    if (sampleCustomers.Count < 5)
                    {
                        sampleCustomers.Add(new
                        {
                            customerID = c.CustomerID,
                            cifNo = c.CIFNo ?? string.Empty,
                            fullName = string.Join(" ", new[] { c.FirstName, c.MiddleName, c.LastName }.Where(s => !string.IsNullOrWhiteSpace(s))),
                            currentAddress = c.Address ?? string.Empty,
                            currentVillage = c.Village ?? string.Empty,
                            currentTaluka = c.Taluka ?? string.Empty,
                            currentDistrict = c.District ?? string.Empty,
                            newAddress = nextAddr ?? string.Empty,
                            newVillage = nextVill ?? string.Empty,
                            newTaluka = nextTal ?? string.Empty,
                            newDistrict = nextDist ?? string.Empty
                        });
                    }
                }
            }

            return Ok(new
            {
                totalMatchingCustomers = candidates.Count,
                willUpdateCount,
                unchangedCount = candidates.Count - willUpdateCount,
                updateMode = validation.OverwriteAll ? "OverwriteAll" : "OnlyBlank",
                sampleCustomers
            });
        }

        // POST: api/CustomerBulk/bulk-update-address
        [HttpPost("bulk-update-address")]
        public async Task<IActionResult> BulkUpdateAddress([FromBody] BulkAddressUpdateRequest request)
        {
            var validation = ValidateAddressUpdateRequest(request);
            if (!validation.IsValid)
            {
                return BadRequest(new { message = validation.ErrorMessage });
            }

            var (userId, username, _, _) = GetCurrentUserContext();
            int? effectiveBranchId = User.ResolveOptionalBranchId(request.BranchID);

            if (_context.Database.IsRelational())
            {
                _context.Database.SetCommandTimeout(120);
            }

            Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction? transaction = null;
            if (_context.Database.IsRelational())
            {
                transaction = await _context.Database.BeginTransactionAsync();
            }

            try
            {
                var query = await BuildFilteredExistingCustomersQueryAsync(
                    request.Search,
                    request.BranchID,
                    request.OnlyIncomplete,
                    request.OnlyNonOpeningDate,
                    asNoTracking: false);

                var customers = await query.OrderBy(c => c.CustomerID).ToListAsync();
                int updatedCount = 0;
                DateTime utcNow = DateTime.UtcNow;

                foreach (var cust in customers)
                {
                    if (EvaluateAddressChange(
                            cust.Address, cust.Village, cust.Taluka, cust.District,
                            validation.Address, validation.Village, validation.Taluka, validation.District,
                            validation.OverwriteAll,
                            out var nextAddr, out var nextVill, out var nextTal, out var nextDist))
                    {
                        cust.Address = nextAddr;
                        cust.Village = nextVill;
                        cust.Taluka = nextTal;
                        cust.District = nextDist;
                        cust.UpdatedBy = userId;
                        cust.UpdatedOn = utcNow;
                        updatedCount++;
                    }
                }

                if (updatedCount > 0)
                {
                    string modeLabel = validation.OverwriteAll ? "OverwriteAll (सर्व ओव्हरराईट)" : "OnlyBlank (फक्त रिकामे भरा)";
                    string branchLabel = effectiveBranchId.HasValue ? $"Branch #{effectiveBranchId.Value}" : "सर्व शाखा";
                    _context.AuditLogs.Add(new AuditLog
                    {
                        UserID = userId,
                        Username = username,
                        Action = "BULK_CUSTOMER_ADDRESS_UPDATE",
                        EntityName = "Customer",
                        EntityID = effectiveBranchId.HasValue ? $"BRANCH-{effectiveBranchId.Value}" : "ALL-BRANCHES",
                        Timestamp = DateTime.Now,
                        IPAddress = HttpContext.Connection.RemoteIpAddress?.ToString() ?? "127.0.0.1",
                        Details = $"बल्क पत्ता अद्ययावत ({branchLabel}, {modeLabel}): {updatedCount}/{customers.Count} खातेदार अपडेट. पत्ता: '{validation.Address ?? "-"}', गाव: '{validation.Village ?? "-"}', तालुका: '{validation.Taluka ?? "-"}', जिल्हा: '{validation.District ?? "-"}'",
                        Status = "SUCCESS"
                    });
                    await _context.SaveChangesAsync();
                }

                if (transaction != null) await transaction.CommitAsync();
                ShareCleanupHelper.InvalidateCustomerListCache(_cache, HttpContext);

                string message = updatedCount > 0
                    ? $"एकूण {updatedCount} खातेदारांचा पत्ता यशस्वीरित्या अद्ययावत झाला (एकूण तपासलेले: {customers.Count})."
                    : $"कोणत्याही खातेदारात बदल आवश्यक नव्हता (एकूण तपासलेले: {customers.Count}).";

                return Ok(new
                {
                    success = true,
                    totalMatching = customers.Count,
                    updatedCount,
                    skippedCount = customers.Count - updatedCount,
                    updateMode = validation.OverwriteAll ? "OverwriteAll" : "OnlyBlank",
                    message
                });
            }
            catch (Exception ex)
            {
                if (transaction != null) await transaction.RollbackAsync();
                return StatusCode(500, new
                {
                    success = false,
                    message = "सर्व खातेदारांचा पत्ता अपडेट करताना त्रुटी आली: " + (ex.InnerException?.Message ?? ex.Message)
                });
            }
            finally
            {
                if (transaction != null) await transaction.DisposeAsync();
            }
        }

        // GET: api/CustomerBulk/batches
        [HttpGet("batches")]
        public async Task<IActionResult> GetBatches([FromQuery] int limit = 20)
        {
            int? effectiveBranchId = User.ResolveOptionalBranchId(null);

            var query = _context.CustomerImportBatches.AsNoTracking().AsQueryable();
            if (effectiveBranchId.HasValue && effectiveBranchId.Value > 0)
            {
                query = query.Where(b => b.HomeBranchID == effectiveBranchId.Value);
            }

            var batches = await query
                .OrderByDescending(b => b.BatchID)
                .Take(limit > 0 && limit <= 100 ? limit : 20)
                .ToListAsync();

            return Ok(batches);
        }
    }
}
