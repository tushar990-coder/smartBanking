using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Claims;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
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
    [Authorize]
    public class CustomersController : ControllerBase
    {
        private readonly AppDbContext _context;
        private readonly IMemoryCache _cache;

        public CustomersController(AppDbContext context, IMemoryCache cache)
        {
            _context = context;
            _cache = cache;
        }

        private void InvalidateCustomersCache()
        {
            try
            {
                int current = _cache.GetOrCreate("customers_cache_ver", e => 1);
                _cache.Set("customers_cache_ver", current + 1);
            }
            catch { }
        }

        private (int userId, string username, int branchId, string role, bool isHeadOfficeAdmin) GetCurrentUserContext()
        {
            if (User?.Identity == null || !User.Identity.IsAuthenticated)
            {
                throw new UnauthorizedAccessException("अनाधिकृत विनंती: कृपया प्रथम सिस्टीममध्ये लॉगिन करा (User is not authenticated).");
            }

            int userId = User.GetUserId();
            string username = User.GetUsername();
            int branchId = User.GetOperatingBranchId();
            string role = User.FindFirst(ClaimTypes.Role)?.Value ?? User.FindFirst("Role")?.Value ?? "Customer";
            bool isHeadOfficeAdmin = User.IsHeadOfficeAdmin();

            return (userId, username, branchId, role, isHeadOfficeAdmin);
        }

        private async Task LogAuditAsync(string action, string entityId, string details, string status = "Success")
        {
            try
            {
                var (userId, username, _, _, _) = GetCurrentUserContext();
                var log = new AuditLog
                {
                    UserID = userId,
                    Username = username,
                    Action = action,
                    EntityName = "Customer",
                    EntityID = entityId,
                    Timestamp = DateTime.Now,
                    IPAddress = HttpContext.Connection.RemoteIpAddress?.ToString() ?? "127.0.0.1",
                    Details = details,
                    Status = status
                };
                _context.AuditLogs.Add(log);
                await _context.SaveChangesAsync();
            }
            catch (Exception ex)
            {
                Console.WriteLine($"[WARNING] Audit logging failed: {ex.Message}");
            }
        }

        // GET: api/Customers
        [HttpGet]
        public async Task<ActionResult<IEnumerable<Customer>>> GetCustomers(
            [FromQuery] int? branchId = null,
            [FromQuery] int? agentId = null,
            [FromQuery] string? status = null,
            [FromQuery] string? search = null,
            [FromQuery] int? page = null,
            [FromQuery] int? pageSize = null,
            [FromQuery] string? sortDir = null,
            [FromQuery] bool lightweight = false)
        {
            try
            {
                var (_, _, userBranchId, _, isHeadOfficeAdmin) = GetCurrentUserContext();
                int effectiveBranchId = isHeadOfficeAdmin ? (branchId ?? 0) : userBranchId;
                var sessionDate = User.GetSessionBusinessDate(Request);
                var sessionCutoffEnd = User.ResolveSessionCutoffEnd(Request);
                bool isDesc = string.Equals(sortDir?.Trim(), "desc", StringComparison.OrdinalIgnoreCase);
                int ver = _cache.GetOrCreate("customers_cache_ver", e => 1);
                string cacheKey = $"customers_list_v{ver}_b{effectiveBranchId}_a{agentId ?? 0}_s{status ?? "all"}_srch{search ?? ""}_p{page ?? 0}_ps{pageSize ?? 0}_sd{(isDesc ? "desc" : "asc")}_dt{sessionDate?.ToString("yyyyMMdd") ?? "live"}_lw{(lightweight ? 1 : 0)}";

                if (lightweight)
                {
                    if (_cache.TryGetValue(cacheKey, out List<object>? cachedLw) && cachedLw != null)
                    {
                        if (_cache.TryGetValue(cacheKey + "_total", out int cachedLwTotal))
                        {
                            Response.Headers["X-Total-Count"] = cachedLwTotal.ToString();
                        }
                        else
                        {
                            Response.Headers["X-Total-Count"] = cachedLw.Count.ToString();
                        }
                        return Ok(cachedLw);
                    }
                }
                else if (_cache.TryGetValue(cacheKey, out List<Customer>? cached) && cached != null)
                {
                    if (_cache.TryGetValue(cacheKey + "_total", out int cachedTotal))
                    {
                        Response.Headers["X-Total-Count"] = cachedTotal.ToString();
                    }
                    else
                    {
                        Response.Headers["X-Total-Count"] = cached.Count.ToString();
                    }
                    return cached;
                }

                var baseQuery = _context.Customers
                    .AsNoTracking()
                    .Where(c => !c.IsDeleted)
                    .AsQueryable();

                if (!lightweight)
                {
                    baseQuery = baseQuery.Include(c => c.Branch);
                }

                if (sessionCutoffEnd.HasValue)
                {
                    var cutoff = sessionCutoffEnd.Value;
                    baseQuery = baseQuery.Where(c => c.RegistrationDate <= cutoff);
                }

                var query = isDesc
                    ? baseQuery.OrderByDescending(c => c.CustomerID).AsQueryable()
                    : baseQuery.OrderBy(c => c.CustomerID).AsQueryable();

                if (agentId.HasValue && agentId.Value > 0)
                {
                    var agentCustIds = _context.PigmyAccounts
                        .AsNoTracking()
                        .Where(a => a.PigmyAgentID == agentId.Value)
                        .Select(a => a.CustomerID);
                    query = query.Where(c => agentCustIds.Contains(c.CustomerID));
                }

                if (!isHeadOfficeAdmin)
                {
                    query = query.Where(c => c.BranchID == userBranchId);
                }
                else if (branchId.HasValue && branchId.Value > 0)
                {
                    query = query.Where(c => c.BranchID == branchId.Value);
                }

                if (!string.IsNullOrWhiteSpace(status) && status != "सर्व" && status != "All")
                {
                    string stTrim = status.Trim();
                    if (string.Equals(stTrim, "Active", StringComparison.OrdinalIgnoreCase) || stTrim == "सक्रिय")
                    {
                        query = query.Where(c => string.IsNullOrEmpty(c.Status) || c.Status == "Active" || c.Status == "सक्रिय");
                    }
                    else
                    {
                        query = query.Where(c => c.Status == stTrim);
                    }
                }

                if (!string.IsNullOrWhiteSpace(search))
                {
                    string rawSearch = search.Trim();
                    if (_context.Database.IsSqlServer())
                    {
                        // SQL Server uses case-insensitive collation by default; avoid LOWER() wrapper to cut CPU and help index plans
                        query = query.Where(c => (c.FirstName != null && c.FirstName.Contains(rawSearch)) ||
                                                 (c.MiddleName != null && c.MiddleName.Contains(rawSearch)) ||
                                                 (c.LastName != null && c.LastName.Contains(rawSearch)) ||
                                                 ((c.FirstName + " " + (c.MiddleName ?? "") + " " + c.LastName).Contains(rawSearch)) ||
                                                 ((c.FirstName + " " + c.LastName).Contains(rawSearch)) ||
                                                 (c.FirstNameEng != null && c.FirstNameEng.Contains(rawSearch)) ||
                                                 (c.MiddleNameEng != null && c.MiddleNameEng.Contains(rawSearch)) ||
                                                 (c.LastNameEng != null && c.LastNameEng.Contains(rawSearch)) ||
                                                 (c.CIFNo != null && c.CIFNo.Contains(rawSearch)) ||
                                                 (c.LegacyCustomerNo != null && c.LegacyCustomerNo.Contains(rawSearch)) ||
                                                 (c.MobileNo != null && c.MobileNo.Contains(rawSearch)) ||
                                                 (c.AadhaarNo != null && c.AadhaarNo.Contains(rawSearch)) ||
                                                 (c.PANNo != null && c.PANNo.Contains(rawSearch)) ||
                                                 (c.Village != null && c.Village.Contains(rawSearch)));
                    }
                    else
                    {
                        string s = rawSearch.ToLower();
                        query = query.Where(c => (c.FirstName != null && c.FirstName.ToLower().Contains(s)) ||
                                                 (c.MiddleName != null && c.MiddleName.ToLower().Contains(s)) ||
                                                 (c.LastName != null && c.LastName.ToLower().Contains(s)) ||
                                                 ((c.FirstName + " " + (c.MiddleName ?? "") + " " + c.LastName).ToLower().Contains(s)) ||
                                                 ((c.FirstName + " " + c.LastName).ToLower().Contains(s)) ||
                                                 (c.FirstNameEng != null && c.FirstNameEng.ToLower().Contains(s)) ||
                                                 (c.MiddleNameEng != null && c.MiddleNameEng.ToLower().Contains(s)) ||
                                                 (c.LastNameEng != null && c.LastNameEng.ToLower().Contains(s)) ||
                                                 (c.CIFNo != null && c.CIFNo.ToLower().Contains(s)) ||
                                                 (c.LegacyCustomerNo != null && c.LegacyCustomerNo.ToLower().Contains(s)) ||
                                                 (c.MobileNo != null && c.MobileNo.Contains(s)) ||
                                                 (c.AadhaarNo != null && c.AadhaarNo.Contains(s)) ||
                                                 (c.PANNo != null && c.PANNo.ToLower().Contains(s)) ||
                                                 (c.Village != null && c.Village.ToLower().Contains(s)));
                    }
                }

                int? totalMatchingCount = null;
                if (page.HasValue || pageSize.HasValue)
                {
                    totalMatchingCount = await query.CountAsync();
                    Response.Headers["X-Total-Count"] = totalMatchingCount.Value.ToString();
                    int p = page ?? 1;
                    int ps = pageSize ?? 50;
                    if (p < 1) p = 1;
                    if (ps > 0 && ps < 10000)
                    {
                        if (ps > 5000) ps = 5000;
                        query = query.Skip((p - 1) * ps).Take(ps);
                    }
                }

                if (lightweight)
                {
                    var lwCustomers = await query
                        .Select(c => (object)new
                        {
                            customerID = c.CustomerID,
                            branchID = c.BranchID,
                            cifNo = c.CIFNo ?? string.Empty,
                            legacyCustomerNo = c.LegacyCustomerNo ?? string.Empty,
                            firstName = c.FirstName ?? string.Empty,
                            middleName = c.MiddleName ?? string.Empty,
                            lastName = c.LastName ?? string.Empty,
                            firstNameEng = c.FirstNameEng ?? string.Empty,
                            lastNameEng = c.LastNameEng ?? string.Empty,
                            mobileNo = c.MobileNo ?? string.Empty,
                            village = c.Village ?? string.Empty,
                            address = c.Address ?? string.Empty,
                            occupation = c.Occupation ?? string.Empty,
                            aadhaarNo = c.AadhaarNo ?? string.Empty,
                            panNo = c.PANNo ?? string.Empty,
                            status = string.IsNullOrWhiteSpace(c.Status) ? "Active" : c.Status,
                            birthDate = c.BirthDate,
                            dateOfBirth = c.BirthDate,
                            memberID = c.MemberProfile != null ? (int?)c.MemberProfile.MemberID : null,
                            legacyMemberNo = c.MemberProfile != null ? (c.MemberProfile.LegacyMemberNo ?? string.Empty) : string.Empty,
                            memberCode = c.MemberProfile != null ? (c.MemberProfile.MemberCode ?? string.Empty) : string.Empty,
                            memberProfile = c.MemberProfile != null ? new
                            {
                                memberID = c.MemberProfile.MemberID,
                                memberCode = c.MemberProfile.MemberCode ?? string.Empty,
                                legacyMemberNo = c.MemberProfile.LegacyMemberNo ?? string.Empty
                            } : null
                        })
                        .ToListAsync();

                    int resolvedLwTotal = totalMatchingCount ?? lwCustomers.Count;
                    Response.Headers["X-Total-Count"] = resolvedLwTotal.ToString();
                    _cache.Set(cacheKey, lwCustomers, TimeSpan.FromMinutes(2));
                    _cache.Set(cacheKey + "_total", resolvedLwTotal, TimeSpan.FromMinutes(2));
                    return Ok(lwCustomers);
                }

                var rawCustomers = await query
                    .Select(c => new
                    {
                        c.CustomerID,
                        c.BranchID,
                        Branch = c.Branch != null ? new Branch
                        {
                            BranchID = c.Branch.BranchID,
                            BranchCode = c.Branch.BranchCode,
                            BranchName = c.Branch.BranchName,
                            BranchType = c.Branch.BranchType,
                            Address = c.Branch.Address,
                            MobileNo = c.Branch.MobileNo,
                            Email = c.Branch.Email,
                            IsActive = c.Branch.IsActive
                        } : null,
                        CIFNo = c.CIFNo ?? string.Empty,
                        FirstName = c.FirstName ?? string.Empty,
                        MiddleName = c.MiddleName ?? string.Empty,
                        LastName = c.LastName ?? string.Empty,
                        NickName = c.NickName ?? string.Empty,
                        FirstNameEng = c.FirstNameEng ?? string.Empty,
                        MiddleNameEng = c.MiddleNameEng ?? string.Empty,
                        LastNameEng = c.LastNameEng ?? string.Empty,
                        Address = c.Address ?? string.Empty,
                        AddressEng = c.AddressEng ?? string.Empty,
                        Village = c.Village ?? string.Empty,
                        Taluka = c.Taluka ?? string.Empty,
                        District = c.District ?? string.Empty,
                        MobileNo = c.MobileNo ?? string.Empty,
                        AadhaarNo = c.AadhaarNo ?? string.Empty,
                        PANNo = c.PANNo ?? string.Empty,
                        c.RegistrationDate,
                        NomineeName = c.NomineeName ?? string.Empty,
                        NomineeNameEng = c.NomineeNameEng ?? string.Empty,
                        NomineeRelation = c.NomineeRelation ?? string.Empty,
                        NomineeAddress = c.NomineeAddress ?? string.Empty,
                        c.NomineeBirthDate,
                        c.NomineeIsMinor,
                        NomineeGuardianName = c.NomineeGuardianName ?? string.Empty,
                        Status = c.Status ?? "Active",
                        Gender = c.Gender ?? string.Empty,
                        c.BirthDate,
                        Occupation = c.Occupation ?? string.Empty,
                        CasteCategory = c.CasteCategory ?? string.Empty,
                        Caste = c.Caste ?? string.Empty,
                        Email = c.Email ?? string.Empty,
                        c.IsMinor,
                        GuardianName = c.GuardianName ?? string.Empty,
                        GuardianNameEng = c.GuardianNameEng ?? string.Empty,
                        GuardianRelation = c.GuardianRelation ?? string.Empty,
                        GuardianAadhaarNo = c.GuardianAadhaarNo ?? string.Empty,
                        GuardianMobileNo = c.GuardianMobileNo ?? string.Empty,
                        GuardianAddress = c.GuardianAddress ?? string.Empty,
                        PhotoPath = c.PhotoPath ?? string.Empty,
                        SignaturePath = c.SignaturePath ?? string.Empty,
                        AadhaarDocPath = c.AadhaarDocPath ?? string.Empty,
                        PanDocPath = c.PanDocPath ?? string.Empty,
                        CustomerType = c.CustomerType ?? "Individual",
                        KYCStatus = c.KYCStatus ?? "Verified",
                        CKYCNo = c.CKYCNo ?? string.Empty,
                        RiskCategory = c.RiskCategory ?? "Low",
                        LegacyCustomerNo = c.LegacyCustomerNo ?? string.Empty,
                        c.EmployerId,
                        EmployeeCode = c.EmployeeCode ?? string.Empty,
                        c.IsDeleted,
                        c.CreatedBy,
                        c.CreatedOn,
                        c.UpdatedBy,
                        c.UpdatedOn,
                        MemberProfile = c.MemberProfile != null ? new
                        {
                            c.MemberProfile.MemberID,
                            c.MemberProfile.MemberCode,
                            c.MemberProfile.LegacyMemberNo,
                            c.MemberProfile.MembershipType
                        } : null
                    })
                    .ToListAsync();

                // Pre-fetch active share accounts into two fast hashsets (scoped to page IDs when paginated)
                HashSet<int> activeShareCustSet;
                HashSet<int> activeShareMemSet;
                if (rawCustomers.Count <= 200)
                {
                    var pageCustIds = rawCustomers.Select(c => c.CustomerID).ToList();
                    var pageMemIds = rawCustomers.Where(c => c.MemberProfile != null).Select(c => c.MemberProfile!.MemberID).ToList();
                    var activeShareCustomerIds = pageCustIds.Count > 0
                        ? await _context.ShareAccounts
                            .AsNoTracking()
                            .Where(sa => sa.TotalShareCount > 0 && pageCustIds.Contains(sa.CustomerID))
                            .Select(sa => sa.CustomerID)
                            .Distinct()
                            .ToListAsync()
                        : new List<int>();
                    var activeShareMemberIds = pageMemIds.Count > 0
                        ? await _context.ShareAccounts
                            .AsNoTracking()
                            .Where(sa => sa.TotalShareCount > 0 && pageMemIds.Contains(sa.MemberId))
                            .Select(sa => sa.MemberId)
                            .Distinct()
                            .ToListAsync()
                        : new List<int>();
                    activeShareCustSet = new HashSet<int>(activeShareCustomerIds);
                    activeShareMemSet = new HashSet<int>(activeShareMemberIds);
                }
                else
                {
                    var activeShareCustomerIds = await _context.ShareAccounts
                        .AsNoTracking()
                        .Where(sa => sa.TotalShareCount > 0 && sa.CustomerID > 0)
                        .Select(sa => sa.CustomerID)
                        .Distinct()
                        .ToListAsync();
                    var activeShareMemberIds = await _context.ShareAccounts
                        .AsNoTracking()
                        .Where(sa => sa.TotalShareCount > 0 && sa.MemberId > 0)
                        .Select(sa => sa.MemberId)
                        .Distinct()
                        .ToListAsync();
                    activeShareCustSet = new HashSet<int>(activeShareCustomerIds);
                    activeShareMemSet = new HashSet<int>(activeShareMemberIds);
                }

                var customers = rawCustomers.Select(c => new Customer
                {
                    CustomerID = c.CustomerID,
                    BranchID = c.BranchID,
                    Branch = c.Branch,
                    CIFNo = c.CIFNo,
                    FirstName = c.FirstName,
                    MiddleName = c.MiddleName,
                    LastName = c.LastName,
                    NickName = c.NickName,
                    FirstNameEng = c.FirstNameEng,
                    MiddleNameEng = c.MiddleNameEng,
                    LastNameEng = c.LastNameEng,
                    Address = c.Address,
                    AddressEng = c.AddressEng,
                    Village = c.Village,
                    Taluka = c.Taluka,
                    District = c.District,
                    MobileNo = c.MobileNo,
                    AadhaarNo = c.AadhaarNo,
                    PANNo = c.PANNo,
                    RegistrationDate = c.RegistrationDate,
                    NomineeName = c.NomineeName,
                    NomineeNameEng = c.NomineeNameEng,
                    NomineeRelation = c.NomineeRelation,
                    NomineeAddress = c.NomineeAddress,
                    NomineeBirthDate = c.NomineeBirthDate,
                    NomineeIsMinor = c.NomineeIsMinor,
                    NomineeGuardianName = c.NomineeGuardianName,
                    Status = c.Status,
                    Gender = c.Gender,
                    BirthDate = c.BirthDate,
                    Occupation = c.Occupation,
                    CasteCategory = c.CasteCategory,
                    Caste = c.Caste,
                    Email = c.Email,
                    IsMinor = c.IsMinor,
                    GuardianName = c.GuardianName,
                    GuardianNameEng = c.GuardianNameEng,
                    GuardianRelation = c.GuardianRelation,
                    GuardianAadhaarNo = c.GuardianAadhaarNo,
                    GuardianMobileNo = c.GuardianMobileNo,
                    GuardianAddress = c.GuardianAddress,
                    PhotoPath = c.PhotoPath,
                    SignaturePath = c.SignaturePath,
                    AadhaarDocPath = c.AadhaarDocPath,
                    PanDocPath = c.PanDocPath,
                    CustomerType = c.CustomerType,
                    KYCStatus = c.KYCStatus,
                    CKYCNo = c.CKYCNo,
                    RiskCategory = c.RiskCategory,
                    LegacyCustomerNo = c.LegacyCustomerNo,
                    EmployerId = c.EmployerId,
                    EmployeeCode = c.EmployeeCode,
                    IsDeleted = c.IsDeleted,
                    CreatedBy = c.CreatedBy,
                    CreatedOn = c.CreatedOn,
                    UpdatedBy = c.UpdatedBy,
                    UpdatedOn = c.UpdatedOn,
                    MemberProfile = c.MemberProfile != null ? new Member
                    {
                        MemberID = c.MemberProfile.MemberID,
                        MemberCode = !string.IsNullOrWhiteSpace(c.MemberProfile.MemberCode) &&
                                     (activeShareCustSet.Contains(c.CustomerID) || activeShareMemSet.Contains(c.MemberProfile.MemberID))
                            ? c.MemberProfile.MemberCode
                            : null,
                        LegacyMemberNo = (activeShareCustSet.Contains(c.CustomerID) || activeShareMemSet.Contains(c.MemberProfile.MemberID))
                            ? c.MemberProfile.LegacyMemberNo
                            : null,
                        MembershipType = c.MemberProfile.MembershipType
                    } : null
                }).ToList();

                // Cache for 2 minutes
                _cache.Set(cacheKey, customers, TimeSpan.FromMinutes(2));
                if (totalMatchingCount.HasValue)
                {
                    _cache.Set(cacheKey + "_total", totalMatchingCount.Value, TimeSpan.FromMinutes(2));
                }

                return customers;
            }
            catch (Exception ex)
            {
                return StatusCode(500, new
                {
                    message = "ग्राहक माहिती लोड करताना त्रुटी आली (Error loading customers)",
                    detail = ex.Message
                });
            }
        }

        // GET: api/Customers/5
        [HttpGet("{id}")]
        public async Task<ActionResult<Customer>> GetCustomer(int id)
        {
            var (_, _, userBranchId, _, isHeadOfficeAdmin) = GetCurrentUserContext();
            var sessionCutoffEnd = User.ResolveSessionCutoffEnd(Request);
            var customer = await _context.Customers.Include(c => c.Branch).Include(c => c.MemberProfile).FirstOrDefaultAsync(c => c.CustomerID == id);

            if (customer == null || (sessionCutoffEnd.HasValue && customer.RegistrationDate > sessionCutoffEnd.Value))
            {
                return NotFound();
            }

            if (!isHeadOfficeAdmin && customer.BranchID != userBranchId)
            {
                return StatusCode(403, new { message = "आपल्याला इतर शाखेतील ग्राहकांची माहिती पाहण्याची परवानगी नाही." });
            }

            if (customer.MemberProfile != null)
            {
                if (sessionCutoffEnd.HasValue && customer.MemberProfile.JoiningDate > sessionCutoffEnd.Value)
                {
                    customer.MemberProfile = null;
                }
                else
                {
                    var shareCheckQ = _context.ShareAccounts
                        .Where(sa => (sa.CustomerID == id || sa.MemberId == customer.MemberProfile.MemberID) && sa.TotalShareCount > 0);
                    if (sessionCutoffEnd.HasValue)
                    {
                        var cutoff = sessionCutoffEnd.Value;
                        shareCheckQ = shareCheckQ.Where(sa => sa.OpeningDate <= cutoff);
                    }
                    bool hasActiveShares = await shareCheckQ.AnyAsync();
                    if (!hasActiveShares)
                    {
                        customer.MemberProfile.MemberCode = null;
                        customer.MemberProfile.LegacyMemberNo = null;
                    }
                }
            }

            return customer;
        }

        [NonAction]
        public async Task<string> GenerateUniqueCifAsync()
        {
            return await Bhisi.Api.Helpers.AccountNumberHelper.GenerateUniqueCifAsync(_context);
        }

        // GET: api/Customers/next-cif
        [HttpGet("next-cif")]
        public async Task<IActionResult> GetNextCifNo([FromQuery] int? branchId = null)
        {
            var (_, _, userBranchId, _, isHeadOfficeAdmin) = GetCurrentUserContext();
            var statsQuery = _context.Customers
                .AsNoTracking()
                .Where(c => !c.IsDeleted)
                .AsQueryable();
            int effectiveBranchId = isHeadOfficeAdmin ? (branchId.HasValue && branchId.Value > 0 ? branchId.Value : 0) : userBranchId;
            if (!isHeadOfficeAdmin)
            {
                statsQuery = statsQuery.Where(c => c.BranchID == userBranchId);
            }
            else if (branchId.HasValue && branchId.Value > 0)
            {
                statsQuery = statsQuery.Where(c => c.BranchID == branchId.Value);
            }

            var totalCustomers = await statsQuery.CountAsync();
            var activeCustomers = await statsQuery.CountAsync(c => c.Status == "Active");
            var kycCompleteCustomers = await statsQuery.CountAsync(c =>
                c.AadhaarNo != null && c.AadhaarNo != "" &&
                c.PANNo != null && c.PANNo != "");

            var legacyNumbers = await statsQuery
                .Where(c => c.LegacyCustomerNo != null && c.LegacyCustomerNo != "")
                .Select(c => c.LegacyCustomerNo!)
                .ToListAsync();

            long maxLegacySeq = 0;
            foreach (var rawLegacy in legacyNumbers)
            {
                if (string.IsNullOrWhiteSpace(rawLegacy)) continue;
                var trimmed = rawLegacy.Trim();
                if (long.TryParse(trimmed, out long parsedNum))
                {
                    if (parsedNum > maxLegacySeq) maxLegacySeq = parsedNum;
                }
                else
                {
                    var match = System.Text.RegularExpressions.Regex.Match(trimmed, @"(\d+)$");
                    if (match.Success && long.TryParse(match.Groups[1].Value, out long extractedNum))
                    {
                        if (extractedNum > maxLegacySeq) maxLegacySeq = extractedNum;
                    }
                }
            }

            if (maxLegacySeq == 0 && totalCustomers > 0)
            {
                maxLegacySeq = totalCustomers;
            }

            string lastLegacyCustomerNo = maxLegacySeq > 0 ? maxLegacySeq.ToString() : "0";
            string nextLegacyCustomerNo = (maxLegacySeq + 1).ToString();

            string candidateCif = await GenerateUniqueCifAsync();
            return Ok(new { 
                nextCifNo = candidateCif, 
                cifNo = candidateCif,
                branchId = effectiveBranchId,
                totalActiveCustomers = activeCustomers,
                totalCustomers = totalCustomers,
                activeCustomers = activeCustomers,
                kycCompleteCustomers = kycCompleteCustomers,
                lastLegacyCustomerNo = lastLegacyCustomerNo,
                nextLegacyCustomerNo = nextLegacyCustomerNo
            });
        }

        // GET: api/Customers/check-legacy
        [HttpGet("check-legacy")]
        public async Task<IActionResult> CheckLegacyCustomerNo(
            [FromQuery] string? legacyNo = null,
            [FromQuery] int? excludeId = null,
            [FromQuery] int? branchId = null)
        {
            if (string.IsNullOrWhiteSpace(legacyNo))
            {
                return Ok(new { exists = false });
            }

            int effectiveBranchId = User.ResolveRequiredBranchId(branchId > 0 ? branchId : null);
            string trimmed = legacyNo.Trim();
            var existing = await _context.Customers
                .AsNoTracking()
                .Where(c => !c.IsDeleted
                    && c.BranchID == effectiveBranchId
                    && c.LegacyCustomerNo != null
                    && c.LegacyCustomerNo == trimmed
                    && (!excludeId.HasValue || c.CustomerID != excludeId.Value))
                .Select(c => new
                {
                    customerID = c.CustomerID,
                    cifNo = c.CIFNo,
                    firstName = c.FirstName,
                    lastName = c.LastName,
                    legacyCustomerNo = c.LegacyCustomerNo
                })
                .FirstOrDefaultAsync();

            return Ok(new
            {
                exists = existing != null,
                customer = existing
            });
        }

        // GET: api/Customers/harmonize-cifs/preview
        [HttpGet("harmonize-cifs/preview")]
        public async Task<IActionResult> PreviewHarmonizeCifs()
        {
            try
            {
                var activeCustomers = await _context.Customers
                    .AsNoTracking()
                    .Where(c => !c.IsDeleted)
                    .OrderBy(c => c.CustomerID)
                    .Select(c => new
                    {
                        c.CustomerID,
                        c.CIFNo,
                        c.LegacyCustomerNo,
                        c.FirstName,
                        c.LastName
                    })
                    .ToListAsync();

                int affectedCount = 0;
                int gapCount = 0;
                long prevNumericCif = 0;
                var sampleChanges = new List<object>();

                for (int i = 0; i < activeCustomers.Count; i++)
                {
                    var cust = activeCustomers[i];
                    long expectedSeq = i + 1;
                    string expectedCif = Bhisi.Api.Helpers.AccountNumberHelper.FormatCif(expectedSeq);
                    string currentCif = (cust.CIFNo ?? string.Empty).Trim();

                    if (currentCif.StartsWith("CIF", StringComparison.OrdinalIgnoreCase)
                        && long.TryParse(currentCif.Substring(3).Trim(), out long currNum))
                    {
                        if (currNum - prevNumericCif > 1)
                        {
                            gapCount++;
                        }
                        prevNumericCif = currNum;
                    }

                    if (!string.Equals(currentCif, expectedCif, StringComparison.OrdinalIgnoreCase))
                    {
                        affectedCount++;
                        if (sampleChanges.Count < 5)
                        {
                            sampleChanges.Add(new
                            {
                                customerID = cust.CustomerID,
                                name = $"{cust.FirstName} {cust.LastName}".Trim(),
                                legacyCustomerNo = cust.LegacyCustomerNo ?? "",
                                currentCif = string.IsNullOrEmpty(currentCif) ? "-" : currentCif,
                                newCif = expectedCif
                            });
                        }
                    }
                }

                int linkedEmployeeBankCount = 0;
                int linkedDemandDetailCount = 0;
                try
                {
                    linkedEmployeeBankCount = await _context.EmployeeBankDetails.AsNoTracking().CountAsync();
                }
                catch { }
                try
                {
                    linkedDemandDetailCount = await _context.DemandMemberDetails
                        .AsNoTracking()
                        .CountAsync(d => d.CustomerId.HasValue);
                }
                catch { }

                string nextCifAfter = Bhisi.Api.Helpers.AccountNumberHelper.FormatCif(activeCustomers.Count + 1);
                return Ok(new
                {
                    totalActiveCustomers = activeCustomers.Count,
                    affectedCount,
                    gapCount,
                    hasChanges = affectedCount > 0,
                    nextCifAfter,
                    linkedEmployeeBankCount,
                    linkedDemandDetailCount,
                    sampleChanges
                });
            }
            catch (Exception ex)
            {
                string detailed = ex.InnerException?.Message ?? ex.Message;
                return StatusCode(500, new { message = "CIF पूर्वावलोकन तपासताना त्रुटी आली: " + detailed });
            }
        }

        // POST: api/Customers/harmonize-cifs
        [HttpPost("harmonize-cifs")]
        public async Task<IActionResult> HarmonizeCifs()
        {
            Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction? transaction = null;
            try
            {
                if (_context.Database.IsRelational())
                {
                    transaction = await _context.Database.BeginTransactionAsync();
                }

                int updatedCount = 0;

                if (_context.Database.IsSqlServer())
                {
                    // Execute atomic SQL re-sequencing for active customers ordered by CustomerID ASC.
                    // CustomerID (PK & Foreign Keys across all account tables) is NEVER altered for valid (>0) customers.
                    string sql = @"
                        IF EXISTS (SELECT 1 FROM [Customers] WHERE [CustomerID] = 0)
                        BEGIN
                            DECLARE @TargetCustId INT = 1;
                            IF EXISTS (SELECT 1 FROM [Customers] WHERE [CustomerID] = 1)
                                SET @TargetCustId = (SELECT ISNULL(MAX([CustomerID]), 1) + 1 FROM [Customers]);

                            DECLARE @CorrectedCif NVARCHAR(20) = 'CIF' + RIGHT('000000' + CAST(@TargetCustId AS VARCHAR(10)), 6);

                            SET IDENTITY_INSERT [Customers] ON;
                            INSERT INTO [Customers] (
                                [CustomerID], [BranchID], [CIFNo], [LegacyCustomerNo], [FirstName], [MiddleName], [LastName],
                                [NickName], [FirstNameEng], [MiddleNameEng], [LastNameEng], [Address], [AddressEng], [Village],
                                [Taluka], [District], [MobileNo], [AadhaarNo], [PANNo], [RegistrationDate], [NomineeName],
                                [NomineeNameEng], [NomineeRelation], [NomineeAddress], [NomineeBirthDate], [NomineeIsMinor],
                                [NomineeGuardianName], [PhotoPath], [SignaturePath], [AadhaarDocPath], [PanDocPath], [Gender],
                                [BirthDate], [Occupation], [CasteCategory], [Caste], [Email], [IsMinor], [GuardianName],
                                [GuardianNameEng], [GuardianRelation], [GuardianAadhaarNo], [GuardianMobileNo], [GuardianAddress],
                                [Status], [EmployerId], [EmployeeCode], [IsDeleted], [CreatedBy], [CreatedOn], [UpdatedBy], [UpdatedOn]
                            )
                            SELECT 
                                @TargetCustId, [BranchID], @CorrectedCif, [LegacyCustomerNo],
                                [FirstName], [MiddleName], [LastName], [NickName], [FirstNameEng], [MiddleNameEng], [LastNameEng],
                                [Address], [AddressEng], [Village], [Taluka], [District], [MobileNo], [AadhaarNo], [PANNo],
                                [RegistrationDate], [NomineeName], [NomineeNameEng], [NomineeRelation], [NomineeAddress],
                                [NomineeBirthDate], [NomineeIsMinor], [NomineeGuardianName], [PhotoPath], [SignaturePath],
                                [AadhaarDocPath], [PanDocPath], [Gender], [BirthDate], [Occupation], [CasteCategory], [Caste],
                                [Email], [IsMinor], [GuardianName], [GuardianNameEng], [GuardianRelation], [GuardianAadhaarNo],
                                [GuardianMobileNo], [GuardianAddress], [Status], [EmployerId], [EmployeeCode], [IsDeleted], [CreatedBy],
                                [CreatedOn], [UpdatedBy], [UpdatedOn]
                            FROM [Customers]
                            WHERE [CustomerID] = 0;
                            SET IDENTITY_INSERT [Customers] OFF;

                            IF OBJECT_ID(N'[Members]', N'U') IS NOT NULL
                                UPDATE [Members] SET [CustomerID] = @TargetCustId, [CIFNo] = @CorrectedCif WHERE [CustomerID] = 0 OR [CIFNo] = 'CIF000000';
                            IF OBJECT_ID(N'[SavingAccountMasters]', N'U') IS NOT NULL
                                UPDATE [SavingAccountMasters] SET [CustomerID] = @TargetCustId WHERE [CustomerID] = 0;
                            IF OBJECT_ID(N'[LoanAccounts]', N'U') IS NOT NULL
                                UPDATE [LoanAccounts] SET [CustomerID] = @TargetCustId WHERE [CustomerID] = 0;
                            IF OBJECT_ID(N'[FdAccounts]', N'U') IS NOT NULL
                                UPDATE [FdAccounts] SET [CustomerID] = @TargetCustId WHERE [CustomerID] = 0;
                            IF OBJECT_ID(N'[RdAccounts]', N'U') IS NOT NULL
                                UPDATE [RdAccounts] SET [CustomerID] = @TargetCustId WHERE [CustomerID] = 0;
                            IF OBJECT_ID(N'[PigmyAccounts]', N'U') IS NOT NULL
                                UPDATE [PigmyAccounts] SET [CustomerID] = @TargetCustId WHERE [CustomerID] = 0;
                            IF OBJECT_ID(N'[CustomerOpeningBalances]', N'U') IS NOT NULL
                                UPDATE [CustomerOpeningBalances] SET [CustomerID] = @TargetCustId WHERE [CustomerID] = 0;
                            IF OBJECT_ID(N'[LockerAllotments]', N'U') IS NOT NULL
                                UPDATE [LockerAllotments] SET [CustomerID] = @TargetCustId WHERE [CustomerID] = 0;
                            IF OBJECT_ID(N'[ShareAccounts]', N'U') IS NOT NULL
                                UPDATE [ShareAccounts] SET [CustomerID] = @TargetCustId WHERE [CustomerID] = 0;

                            DELETE FROM [Customers] WHERE [CustomerID] = 0;

                            DECLARE @MaxIdNow INT = (SELECT ISNULL(MAX([CustomerID]), 0) FROM [Customers]);
                            DBCC CHECKIDENT ('Customers', RESEED, @MaxIdNow);
                        END;

                        -- 0. Ensure every EmployeeBankDetails row has CustomerID linked BEFORE Customers.CIFNo changes
                        IF OBJECT_ID(N'[EmployeeBankDetails]', N'U') IS NOT NULL AND COL_LENGTH('EmployeeBankDetails', 'CustomerID') IS NOT NULL
                        BEGIN
                            EXEC(N'
                                UPDATE e
                                SET e.[CustomerID] = c.[CustomerID]
                                FROM [EmployeeBankDetails] e
                                INNER JOIN [Customers] c
                                    ON LTRIM(RTRIM(e.[CIFNo])) = LTRIM(RTRIM(c.[CIFNo]))
                                WHERE e.[CustomerID] IS NULL
                                  AND c.[CIFNo] IS NOT NULL AND LTRIM(RTRIM(c.[CIFNo])) <> ''''
                                  AND NOT EXISTS (
                                      SELECT 1 FROM [EmployeeBankDetails] existing
                                      WHERE existing.[CustomerID] = c.[CustomerID]
                                  );
                            ');
                        END;

                        -- 1. Move any soft-deleted rows off the active 'CIF' namespace so they never collide
                        UPDATE [Customers]
                        SET [CIFNo] = 'DEL' + CAST([CustomerID] AS VARCHAR(15))
                        WHERE [IsDeleted] = 1 AND ([CIFNo] LIKE 'CIF%' OR [CIFNo] IS NULL);

                        -- 2. Two-phase gap-free sequential CIF assignment for active customers (avoids unique-index collision)
                        UPDATE [Customers]
                        SET [CIFNo] = 'TMP_' + CAST([CustomerID] AS VARCHAR(15))
                        WHERE [IsDeleted] = 0;

                        ;WITH OrderedCustomers AS (
                            SELECT [CustomerID], ROW_NUMBER() OVER (ORDER BY [CustomerID] ASC) AS SeqNo
                            FROM [Customers]
                            WHERE [IsDeleted] = 0
                        )
                        UPDATE c
                        SET c.[CIFNo] = CASE
                            WHEN o.SeqNo >= 1000000 THEN 'CIF' + CAST(o.SeqNo AS VARCHAR(15))
                            ELSE 'CIF' + RIGHT('000000' + CAST(o.SeqNo AS VARCHAR(10)), 6)
                        END
                        FROM [Customers] c
                        INNER JOIN OrderedCustomers o ON c.[CustomerID] = o.[CustomerID];

                        -- 3. Keep legacy Members.CIFNo column synced if present on this schema
                        IF EXISTS (SELECT * FROM sys.tables WHERE name = 'Members') AND COL_LENGTH('Members', 'CIFNo') IS NOT NULL
                        BEGIN
                            EXEC(N'
                                UPDATE m
                                SET m.[CIFNo] = c.[CIFNo]
                                FROM [Members] m
                                INNER JOIN [Customers] c ON m.[CustomerID] = c.[CustomerID];
                            ');
                        END;

                        -- 4. Two-phase atomic sync of EmployeeBankDetails.CIFNo via immutable CustomerID (zero cross-customer swap, zero unique-index collision)
                        IF OBJECT_ID(N'[EmployeeBankDetails]', N'U') IS NOT NULL AND COL_LENGTH('EmployeeBankDetails', 'CustomerID') IS NOT NULL
                        BEGIN
                            EXEC(N'
                                UPDATE e
                                SET e.[CIFNo] = ''DEL'' + CAST(e.[EmployeeBankDetailID] AS VARCHAR(15))
                                FROM [EmployeeBankDetails] e
                                INNER JOIN [Customers] c ON e.[CustomerID] = c.[CustomerID]
                                WHERE c.[IsDeleted] = 1 AND e.[CIFNo] LIKE ''CIF%'';

                                UPDATE e
                                SET e.[CIFNo] = ''TMP_'' + CAST(e.[EmployeeBankDetailID] AS VARCHAR(15))
                                FROM [EmployeeBankDetails] e
                                INNER JOIN [Customers] c ON e.[CustomerID] = c.[CustomerID]
                                WHERE c.[IsDeleted] = 0;

                                UPDATE e
                                SET e.[CIFNo] = c.[CIFNo]
                                FROM [EmployeeBankDetails] e
                                INNER JOIN [Customers] c ON e.[CustomerID] = c.[CustomerID]
                                WHERE c.[IsDeleted] = 0 AND c.[CIFNo] IS NOT NULL;
                            ');
                        END;

                        -- 5. Sync DemandMemberDetails.CIFNo snapshots via immutable CustomerId
                        IF OBJECT_ID(N'[DemandMemberDetails]', N'U') IS NOT NULL
                        BEGIN
                            EXEC(N'
                                UPDATE d
                                SET d.[CIFNo] = c.[CIFNo]
                                FROM [DemandMemberDetails] d
                                INNER JOIN [Customers] c ON d.[CustomerId] = c.[CustomerID]
                                WHERE c.[IsDeleted] = 0 AND c.[CIFNo] IS NOT NULL;
                            ');
                        END;

                        -- 6. Keep CifSequences synced with the new sequential active max
                        IF EXISTS (SELECT * FROM sys.tables WHERE name = 'CifSequences')
                        BEGIN
                            DECLARE @ActiveMax BIGINT = (SELECT COUNT_BIG(*) FROM [Customers] WHERE [IsDeleted] = 0);
                            IF EXISTS (SELECT 1 FROM [CifSequences] WHERE [SequenceCode] = 'CORE_CIF_SEQ')
                                UPDATE [CifSequences] SET [CurrentValue] = @ActiveMax, [LastUpdated] = GETUTCDATE() WHERE [SequenceCode] = 'CORE_CIF_SEQ';
                            ELSE
                                INSERT INTO [CifSequences] ([SequenceCode], [Prefix], [CurrentValue], [PaddingLength], [LastUpdated])
                                VALUES ('CORE_CIF_SEQ', 'CIF', @ActiveMax, 6, GETUTCDATE());
                        END;
                    ";

                    await _context.Database.ExecuteSqlRawAsync(sql);
                    updatedCount = await _context.Customers.CountAsync(c => !c.IsDeleted);
                }
                else
                {
                    // EF Core fallback path (SQLite / InMemory unit tests)
                    var allCustomers = await _context.Customers.ToListAsync();
                    var oldCifToCustomerId = allCustomers
                        .Where(c => !string.IsNullOrWhiteSpace(c.CIFNo))
                        .GroupBy(c => c.CIFNo!.Trim(), StringComparer.OrdinalIgnoreCase)
                        .ToDictionary(g => g.Key, g => g.First().CustomerID, StringComparer.OrdinalIgnoreCase);

                    // 0. Backfill CustomerID on any unlinked EmployeeBankDetails BEFORE mutating Customers.CIFNo
                    var bankDetails = await _context.EmployeeBankDetails.ToListAsync();
                    var usedBankCustIds = bankDetails
                        .Where(b => b.CustomerID.HasValue)
                        .Select(b => b.CustomerID!.Value)
                        .ToHashSet();
                    foreach (var bd in bankDetails)
                    {
                        if (!bd.CustomerID.HasValue && !string.IsNullOrWhiteSpace(bd.CIFNo)
                            && oldCifToCustomerId.TryGetValue(bd.CIFNo.Trim(), out int matchedCustId)
                            && usedBankCustIds.Add(matchedCustId))
                        {
                            bd.CustomerID = matchedCustId;
                        }
                    }

                    // 1. Move soft-deleted customers off CIF namespace
                    var deletedCustomers = allCustomers.Where(c => c.IsDeleted).ToList();
                    var deletedCustomerIds = deletedCustomers.Select(c => c.CustomerID).ToHashSet();
                    foreach (var del in deletedCustomers)
                    {
                        if (string.IsNullOrEmpty(del.CIFNo) || del.CIFNo.StartsWith("CIF", StringComparison.OrdinalIgnoreCase))
                        {
                            del.CIFNo = $"DEL{del.CustomerID}";
                        }
                    }

                    // 2. Assign gap-free sequential CIFs to active customers ordered by CustomerID ASC
                    var activeCustomers = allCustomers
                        .Where(c => !c.IsDeleted)
                        .OrderBy(c => c.CustomerID)
                        .ToList();

                    for (int i = 0; i < activeCustomers.Count; i++)
                    {
                        string targetCif = Bhisi.Api.Helpers.AccountNumberHelper.FormatCif(i + 1);
                        if (!string.Equals(activeCustomers[i].CIFNo, targetCif, StringComparison.OrdinalIgnoreCase))
                        {
                            activeCustomers[i].CIFNo = targetCif;
                            updatedCount++;
                        }
                    }

                    var newCifByCustId = activeCustomers.ToDictionary(c => c.CustomerID, c => c.CIFNo ?? string.Empty);

                    // 4. Sync EmployeeBankDetails.CIFNo via immutable CustomerID
                    foreach (var bd in bankDetails)
                    {
                        if (bd.CustomerID.HasValue && deletedCustomerIds.Contains(bd.CustomerID.Value))
                        {
                            if (bd.CIFNo.StartsWith("CIF", StringComparison.OrdinalIgnoreCase))
                                bd.CIFNo = $"DEL{bd.EmployeeBankDetailID}";
                        }
                        else if (bd.CustomerID.HasValue && newCifByCustId.TryGetValue(bd.CustomerID.Value, out string? syncedCif) && !string.IsNullOrEmpty(syncedCif))
                        {
                            bd.CIFNo = syncedCif;
                        }
                    }

                    // 5. Sync DemandMemberDetails.CIFNo via immutable CustomerId
                    var demandDetails = await _context.DemandMemberDetails
                        .Where(d => d.CustomerId.HasValue)
                        .ToListAsync();
                    foreach (var d in demandDetails)
                    {
                        if (d.CustomerId.HasValue && newCifByCustId.TryGetValue(d.CustomerId.Value, out string? syncedCif) && !string.IsNullOrEmpty(syncedCif))
                        {
                            d.CIFNo = syncedCif;
                        }
                    }

                    await _context.SaveChangesAsync();
                    await Bhisi.Api.Helpers.AccountNumberHelper.SyncCifSequenceToMaxAsync(_context);
                }

                if (transaction != null)
                {
                    await transaction.CommitAsync();
                }

                var totalCount = await _context.Customers.CountAsync(c => !c.IsDeleted);
                string nextCif = await GenerateUniqueCifAsync();
                await LogAuditAsync("HARMONIZE_CIFS", "ALL", $"Sequentially harmonized {totalCount} active customer CIF numbers without changing CustomerID.");
                InvalidateCustomersCache();

                return Ok(new
                {
                    message = $"एकूण {totalCount} खातेदारांचे CIF क्रमांक CustomerID व खाती सुरक्षित ठेवून सलग (CIF000001 ते {Bhisi.Api.Helpers.AccountNumberHelper.FormatCif(Math.Max(1, totalCount))}) करण्यात आले.",
                    totalCustomers = totalCount,
                    updatedCount,
                    nextCifNo = nextCif
                });
            }
            catch (Exception ex)
            {
                if (transaction != null) await transaction.RollbackAsync();
                string detailed = ex.InnerException?.Message ?? ex.Message;
                return StatusCode(500, new { message = "CIF सिंक्रोनायझेशन करताना त्रुटी आली: " + detailed });
            }
            finally
            {
                if (transaction != null) await transaction.DisposeAsync();
            }
        }

        // POST: api/Customers
        [HttpPost]
        public async Task<ActionResult<Customer>> PostCustomer(Customer customer)
        {
            var (userId, username, userBranchId, _, isHeadOfficeAdmin) = GetCurrentUserContext();

            if (!isHeadOfficeAdmin)
            {
                customer.BranchID = userBranchId;
            }

            if (string.IsNullOrWhiteSpace(customer.FirstName) || string.IsNullOrWhiteSpace(customer.LastName))
            {
                return BadRequest(new { message = "पहिले नाव आणि आडनाव आवश्यक आहे." });
            }

            // Sanitize optional fields
            customer.MobileNo = string.IsNullOrWhiteSpace(customer.MobileNo) ? null : customer.MobileNo.Trim();
            customer.AadhaarNo = string.IsNullOrWhiteSpace(customer.AadhaarNo) ? null : customer.AadhaarNo.Trim();
            customer.PANNo = string.IsNullOrWhiteSpace(customer.PANNo) ? null : customer.PANNo.Trim().ToUpper();
            customer.LegacyCustomerNo = string.IsNullOrWhiteSpace(customer.LegacyCustomerNo) ? null : customer.LegacyCustomerNo.Trim();
            customer.BranchID = customer.BranchID > 0 ? customer.BranchID : (userBranchId > 0 ? userBranchId : 1);

            // Validate active BranchID (when Branches table is populated)
            if (await _context.Branches.AsNoTracking().AnyAsync())
            {
                bool validBranch = await _context.Branches
                    .AsNoTracking()
                    .AnyAsync(b => b.BranchID == customer.BranchID && b.IsActive);
                if (!validBranch)
                {
                    return BadRequest(new { message = $"निवडलेली शाखा (Branch ID: {customer.BranchID}) वैध किंवा सक्रिय नाही." });
                }
            }

            if (!string.IsNullOrWhiteSpace(customer.AadhaarNo) && !KycValidationHelper.IsValidAadhaar(customer.AadhaarNo, out var aadhaarErr))
            {
                return BadRequest(new { message = $"आधार क्रमांक अमान्य: {aadhaarErr}" });
            }

            if (!string.IsNullOrWhiteSpace(customer.PANNo) && !KycValidationHelper.IsValidPan(customer.PANNo, out var panErr))
            {
                return BadRequest(new { message = $"पॅन क्रमांक अमान्य: {panErr}" });
            }

            Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction? transaction = null;
            if (_context.Database.IsRelational())
            {
                transaction = await _context.Database.BeginTransactionAsync();
            }

            try
            {
                // Lock CORE_CIF_SEQ row early (on SQL Server) to serialize concurrent customer creations
                // BEFORE running duplicate checks so double-submits never race or burn SQL IDENTITY.
                await Bhisi.Api.Helpers.AccountNumberHelper.AcquireCifSequenceLockAsync(_context);

                // Duplicate checks (Branch-wise unique LegacyCustomerNo)
                if (!string.IsNullOrWhiteSpace(customer.LegacyCustomerNo))
                {
                    var existingLegacyCust = await _context.Customers
                        .AsNoTracking()
                        .FirstOrDefaultAsync(c => !c.IsDeleted && c.BranchID == customer.BranchID && c.LegacyCustomerNo != null && c.LegacyCustomerNo == customer.LegacyCustomerNo);
                    if (existingLegacyCust != null)
                    {
                        if (transaction != null) await transaction.RollbackAsync();
                        return BadRequest(new { message = $"हा जुना ग्राहक आयडी ({customer.LegacyCustomerNo}) या शाखेत आधीच ग्राहक '{existingLegacyCust.FirstName} {existingLegacyCust.LastName}' (CIF: {existingLegacyCust.CIFNo}) साठी नोंदवला आहे." });
                    }
                }

                if (!string.IsNullOrWhiteSpace(customer.AadhaarNo))
                {
                    var dupAadhaar = await _context.Customers
                        .AsNoTracking()
                        .Include(c => c.Branch)
                        .FirstOrDefaultAsync(c => !c.IsDeleted && c.AadhaarNo == customer.AadhaarNo);
                    if (dupAadhaar != null)
                    {
                        if (transaction != null) await transaction.RollbackAsync();
                        string brName = dupAadhaar.Branch?.BranchName ?? $"Branch #{dupAadhaar.BranchID}";
                        return BadRequest(new { message = $"हा आधार नंबर ({customer.AadhaarNo}) आधीच शाखा '{brName}' मधील खातेदार '{dupAadhaar.FirstName} {dupAadhaar.LastName}' (CIF: {dupAadhaar.CIFNo}) यांच्याकडे नोंदवला आहे." });
                    }
                }

                if (!string.IsNullOrWhiteSpace(customer.PANNo))
                {
                    var dupPan = await _context.Customers
                        .AsNoTracking()
                        .Include(c => c.Branch)
                        .FirstOrDefaultAsync(c => !c.IsDeleted && c.PANNo == customer.PANNo);
                    if (dupPan != null)
                    {
                        if (transaction != null) await transaction.RollbackAsync();
                        string brName = dupPan.Branch?.BranchName ?? $"Branch #{dupPan.BranchID}";
                        return BadRequest(new { message = $"हा पॅन नंबर ({customer.PANNo}) आधीच शाखा '{brName}' मधील खातेदार '{dupPan.FirstName} {dupPan.LastName}' (CIF: {dupPan.CIFNo}) यांच्याकडे नोंदवला आहे." });
                    }
                }

                if (!string.IsNullOrWhiteSpace(customer.MobileNo))
                {
                    var dupMobile = await _context.Customers
                        .AsNoTracking()
                        .Include(c => c.Branch)
                        .FirstOrDefaultAsync(c => !c.IsDeleted && c.MobileNo == customer.MobileNo);
                    if (dupMobile != null)
                    {
                        if (transaction != null) await transaction.RollbackAsync();
                        string brName = dupMobile.Branch?.BranchName ?? $"Branch #{dupMobile.BranchID}";
                        return BadRequest(new { message = $"हा मोबाईल नंबर ({customer.MobileNo}) आधीच शाखा '{brName}' मधील खातेदार '{dupMobile.FirstName} {dupMobile.LastName}' (CIF: {dupMobile.CIFNo}) यांच्याकडे नोंदवला आहे." });
                    }
                }

                // Assign strictly sequential CIF decoupled from SQL Server CustomerID IDENTITY gaps
                customer.CIFNo = await Bhisi.Api.Helpers.AccountNumberHelper.ReserveNextCifAsync(_context);
                customer.HomeBranchID = customer.BranchID;
                customer.Branch = null;
                customer.Employer = null;
                customer.MemberProfile = null;
                customer.CreatedBy = userId;
                customer.CreatedOn = DateTime.Now;
                customer.IsDeleted = false;

                _context.Customers.Add(customer);
                await _context.SaveChangesAsync();

                if (transaction != null)
                {
                    await transaction.CommitAsync();
                }

                await LogAuditAsync("CUSTOMER_CREATE", customer.CustomerID.ToString(), $"नवीन ग्राहक नोंदणी: {customer.FirstName} {customer.LastName}, CIF: {customer.CIFNo}");
                InvalidateCustomersCache();
            }
            catch (DbUpdateException ex)
            {
                if (transaction != null) await transaction.RollbackAsync();
                string detailedError = ex.InnerException?.Message ?? ex.Message;
                return BadRequest(new { message = "ग्राहक सेव्ह करताना डेटाबेस त्रुटी आली: " + detailedError });
            }
            catch (Exception ex)
            {
                if (transaction != null) await transaction.RollbackAsync();
                string detailedError = ex.InnerException?.Message ?? ex.Message;
                return BadRequest(new { message = "ग्राहक सेव्ह करताना त्रुटी आली: " + detailedError });
            }
            finally
            {
                if (transaction != null) await transaction.DisposeAsync();
            }

            return CreatedAtAction("GetCustomer", new { id = customer.CustomerID }, customer);
        }

        // PUT: api/Customers/5
        [HttpPut("{id}")]
        public async Task<IActionResult> PutCustomer(int id, Customer customer)
        {
            if (customer.CustomerID > 0 && id != customer.CustomerID)
            {
                return BadRequest(new { message = "Customer ID mismatch." });
            }
            customer.CustomerID = id;

            var (userId, username, userBranchId, _, isHeadOfficeAdmin) = GetCurrentUserContext();

            var existingCustomer = await _context.Customers.FindAsync(id);
            if (existingCustomer == null)
            {
                return NotFound(new { message = "खातेदार (Customer) सापडला नाही." });
            }

            if (!isHeadOfficeAdmin && existingCustomer.BranchID != userBranchId)
            {
                return StatusCode(403, new { message = "आपण केवळ आपल्या शाखेतील ग्राहकांची माहिती अद्ययावत करू शकता." });
            }

            // HO Admin safe branch transfer (allowed ONLY if customer has zero linked accounts/transactions)
            int targetBranchId = existingCustomer.BranchID;
            int previousBranchId = existingCustomer.BranchID;
            if (isHeadOfficeAdmin && customer.BranchID > 0 && customer.BranchID != existingCustomer.BranchID)
            {
                if (await _context.Branches.AsNoTracking().AnyAsync())
                {
                    bool validTargetBranch = await _context.Branches
                        .AsNoTracking()
                        .AnyAsync(b => b.BranchID == customer.BranchID && b.IsActive);
                    if (!validTargetBranch)
                    {
                        return BadRequest(new { message = $"निवडलेली नवीन शाखा (Branch ID: {customer.BranchID}) वैध किंवा सक्रिय नाही." });
                    }
                }

                var transferMember = await _context.Members.AsNoTracking().FirstOrDefaultAsync(m => m.CustomerID == id);
                int transferMemberId = transferMember?.MemberID ?? 0;

                bool hasLinkedActivity =
                    await _context.SavingAccountMasters.AnyAsync(s => s.CustomerID == id) ||
                    await _context.LoanAccounts.AnyAsync(l => l.CustomerID == id || l.CoCustomerID == id || l.CoCustomer2ID == id || l.Guarantor1CustomerID == id || l.Guarantor2CustomerID == id || (transferMemberId > 0 && l.MemberID == transferMemberId)) ||
                    await _context.FdAccounts.AnyAsync(f => f.CustomerID == id) ||
                    await _context.RdAccounts.AnyAsync(r => r.CustomerID == id) ||
                    await _context.PigmyAccounts.AnyAsync(p => p.CustomerID == id) ||
                    await _context.ShareAccounts.AnyAsync(s => (s.CustomerID == id || (transferMemberId > 0 && s.MemberId == transferMemberId)) && s.TotalShareCount > 0) ||
                    await _context.LockerAllotments.AnyAsync(l => l.CustomerID == id || (transferMemberId > 0 && l.MemberID == transferMemberId)) ||
                    await _context.CustomerOpeningBalances.AnyAsync(o => o.CustomerID == id) ||
                    (transferMemberId > 0 && await _context.MemberOpeningBalances.AnyAsync(o => o.MemberID == transferMemberId)) ||
                    await _context.DemandMemberDetails.AnyAsync(d => d.CustomerId == id);

                if (hasLinkedActivity)
                {
                    return BadRequest(new { message = "या खातेदारावर खाती, ठेवी, शेअर्स किंवा व्यवहार नोंद असल्यामुळे खातेदाराची शाखा बदलता येत नाही." });
                }

                targetBranchId = customer.BranchID;
            }

            // Duplicate checks for update (Branch-wise unique LegacyCustomerNo against targetBranchId)
            customer.LegacyCustomerNo = string.IsNullOrWhiteSpace(customer.LegacyCustomerNo) ? null : customer.LegacyCustomerNo.Trim();
            if (!string.IsNullOrWhiteSpace(customer.LegacyCustomerNo))
            {
                var existingLegacyCust = await _context.Customers
                    .AsNoTracking()
                    .FirstOrDefaultAsync(c => c.CustomerID != id && !c.IsDeleted && c.BranchID == targetBranchId && c.LegacyCustomerNo != null && c.LegacyCustomerNo == customer.LegacyCustomerNo);
                if (existingLegacyCust != null)
                {
                    return BadRequest(new { message = $"हा जुना ग्राहक आयडी ({customer.LegacyCustomerNo}) या शाखेत आधीच ग्राहक '{existingLegacyCust.FirstName} {existingLegacyCust.LastName}' (CIF: {existingLegacyCust.CIFNo}) साठी नोंदवला आहे." });
                }
            }

            string? cleanMobile = string.IsNullOrWhiteSpace(customer.MobileNo) ? null : customer.MobileNo.Trim();
            customer.AadhaarNo = string.IsNullOrWhiteSpace(customer.AadhaarNo) ? null : customer.AadhaarNo.Trim();
            customer.PANNo = string.IsNullOrWhiteSpace(customer.PANNo) ? null : customer.PANNo.Trim().ToUpper();

            if (!string.IsNullOrWhiteSpace(cleanMobile))
            {
                var dupMobile = await _context.Customers
                    .AsNoTracking()
                    .Include(c => c.Branch)
                    .FirstOrDefaultAsync(c => c.CustomerID != id && !c.IsDeleted && c.MobileNo == cleanMobile);
                if (dupMobile != null)
                {
                    string brName = dupMobile.Branch?.BranchName ?? $"Branch #{dupMobile.BranchID}";
                    return BadRequest(new { message = $"हा मोबाईल नंबर ({cleanMobile}) आधीच शाखा '{brName}' मधील खातेदार '{dupMobile.FirstName} {dupMobile.LastName}' (CIF: {dupMobile.CIFNo}) यांच्याकडे नोंदवला आहे." });
                }
            }

            if (!string.IsNullOrWhiteSpace(customer.AadhaarNo))
            {
                if (!KycValidationHelper.IsValidAadhaar(customer.AadhaarNo, out var aadhaarErr))
                {
                    return BadRequest(new { message = $"आधार क्रमांक अमान्य: {aadhaarErr}" });
                }
                var dupAadhaar = await _context.Customers
                    .AsNoTracking()
                    .Include(c => c.Branch)
                    .FirstOrDefaultAsync(c => c.CustomerID != id && !c.IsDeleted && c.AadhaarNo == customer.AadhaarNo);
                if (dupAadhaar != null)
                {
                    string brName = dupAadhaar.Branch?.BranchName ?? $"Branch #{dupAadhaar.BranchID}";
                    return BadRequest(new { message = $"हा आधार नंबर ({customer.AadhaarNo}) आधीच शाखा '{brName}' मधील खातेदार '{dupAadhaar.FirstName} {dupAadhaar.LastName}' (CIF: {dupAadhaar.CIFNo}) यांच्याकडे नोंदवला आहे." });
                }
            }

            if (!string.IsNullOrWhiteSpace(customer.PANNo))
            {
                if (!KycValidationHelper.IsValidPan(customer.PANNo, out var panErr))
                {
                    return BadRequest(new { message = $"पॅन क्रमांक अमान्य: {panErr}" });
                }
                var dupPan = await _context.Customers
                    .AsNoTracking()
                    .Include(c => c.Branch)
                    .FirstOrDefaultAsync(c => c.CustomerID != id && !c.IsDeleted && c.PANNo == customer.PANNo);
                if (dupPan != null)
                {
                    string brName = dupPan.Branch?.BranchName ?? $"Branch #{dupPan.BranchID}";
                    return BadRequest(new { message = $"हा पॅन नंबर ({customer.PANNo}) आधीच शाखा '{brName}' मधील खातेदार '{dupPan.FirstName} {dupPan.LastName}' (CIF: {dupPan.CIFNo}) यांच्याकडे नोंदवला आहे." });
                }
            }

            existingCustomer.BranchID = targetBranchId;
            existingCustomer.HomeBranchID = targetBranchId;
            existingCustomer.LegacyCustomerNo = customer.LegacyCustomerNo;
            existingCustomer.RegistrationDate = customer.RegistrationDate;
            existingCustomer.FirstName = customer.FirstName;
            existingCustomer.MiddleName = customer.MiddleName;
            existingCustomer.LastName = customer.LastName;
            existingCustomer.NickName = customer.NickName;
            existingCustomer.FirstNameEng = customer.FirstNameEng;
            existingCustomer.MiddleNameEng = customer.MiddleNameEng;
            existingCustomer.LastNameEng = customer.LastNameEng;
            existingCustomer.Address = customer.Address;
            existingCustomer.AddressEng = customer.AddressEng;
            existingCustomer.Village = customer.Village;
            existingCustomer.Taluka = customer.Taluka;
            existingCustomer.District = customer.District;
            existingCustomer.MobileNo = cleanMobile;
            existingCustomer.AadhaarNo = customer.AadhaarNo;
            existingCustomer.PANNo = customer.PANNo;
            existingCustomer.PhotoPath = customer.PhotoPath;
            existingCustomer.SignaturePath = customer.SignaturePath;
            existingCustomer.AadhaarDocPath = customer.AadhaarDocPath;
            existingCustomer.PanDocPath = customer.PanDocPath;
            existingCustomer.Gender = customer.Gender;
            existingCustomer.BirthDate = customer.BirthDate;
            existingCustomer.Occupation = customer.Occupation;
            existingCustomer.CasteCategory = customer.CasteCategory;
            existingCustomer.Caste = customer.Caste;
            existingCustomer.Email = customer.Email;
            existingCustomer.IsMinor = customer.IsMinor;
            existingCustomer.GuardianName = customer.GuardianName;
            existingCustomer.GuardianNameEng = customer.GuardianNameEng;
            existingCustomer.GuardianRelation = customer.GuardianRelation;
            existingCustomer.GuardianAadhaarNo = customer.GuardianAadhaarNo;
            existingCustomer.GuardianMobileNo = customer.GuardianMobileNo;
            existingCustomer.GuardianAddress = customer.GuardianAddress;
            existingCustomer.NomineeName = customer.NomineeName;
            existingCustomer.NomineeNameEng = customer.NomineeNameEng;
            existingCustomer.NomineeRelation = customer.NomineeRelation;
            existingCustomer.NomineeAddress = customer.NomineeAddress;
            existingCustomer.NomineeBirthDate = customer.NomineeBirthDate;
            existingCustomer.NomineeIsMinor = customer.NomineeIsMinor;
            existingCustomer.NomineeGuardianName = customer.NomineeGuardianName;
            existingCustomer.Status = customer.Status;
            existingCustomer.EmployerId = customer.EmployerId;
            existingCustomer.EmployeeCode = !string.IsNullOrWhiteSpace(customer.EmployeeCode) ? customer.EmployeeCode.Trim() : null;
            if (!string.IsNullOrWhiteSpace(customer.KYCStatus))
                existingCustomer.KYCStatus = customer.KYCStatus.Trim();
            if (!string.IsNullOrWhiteSpace(customer.CustomerType))
                existingCustomer.CustomerType = customer.CustomerType.Trim();
            if (!string.IsNullOrWhiteSpace(customer.RiskCategory))
                existingCustomer.RiskCategory = customer.RiskCategory.Trim();
            if (!string.IsNullOrWhiteSpace(customer.CKYCNo))
                existingCustomer.CKYCNo = customer.CKYCNo.Trim();
            existingCustomer.UpdatedBy = userId;
            existingCustomer.UpdatedOn = DateTime.Now;

            // Sync with linked Member record if exists — only membership-specific fields need updating
            // since demographic data now lives exclusively on the Customer record
            var linkedMember = await _context.Members.FirstOrDefaultAsync(m => m.CustomerID == id);
            if (linkedMember != null)
            {
                if (linkedMember.CustomerID != id) linkedMember.CustomerID = id;
                linkedMember.BranchID = targetBranchId;
                linkedMember.Status = customer.Status;
                linkedMember.UpdatedBy = userId;
                linkedMember.UpdatedOn = DateTime.Now;
            }

            try
            {
                await _context.SaveChangesAsync();
                string branchTransferNote = targetBranchId != previousBranchId ? $" (शाखा बदल: #{previousBranchId} → #{targetBranchId})" : "";
                await LogAuditAsync("CUSTOMER_UPDATE", id.ToString(), $"ग्राहक माहिती अद्ययावत केली: {existingCustomer.FirstName} {existingCustomer.LastName}, CIF: {existingCustomer.CIFNo}{branchTransferNote}");
                InvalidateCustomersCache();
            }
            catch (DbUpdateException ex)
            {
                string detailedError = ex.InnerException?.Message ?? ex.Message;
                return BadRequest(new { message = "ग्राहक अपडेट करताना डेटाबेस त्रुटी आली: " + detailedError });
            }

            return Ok(existingCustomer);
        }

        // DELETE: api/Customers/5
        [HttpDelete("{id}")]
        public async Task<IActionResult> DeleteCustomer(int id)
        {
            var (userId, username, userBranchId, _, isHeadOfficeAdmin) = GetCurrentUserContext();

            var customer = await _context.Customers.FindAsync(id);
            if (customer == null)
            {
                return NotFound(new { message = "खातेदार (Customer) सापडला नाही." });
            }

            if (!isHeadOfficeAdmin && customer.BranchID != userBranchId)
            {
                return StatusCode(403, new { message = "आपण केवळ आपल्या शाखेतील खातेदारांची माहिती डिलीट करू शकता." });
            }

            // Find ALL linked member records (handles any legacy duplicate/orphan rows cleanly)
            var linkedMembers = await _context.Members.Where(m => m.CustomerID == id).ToListAsync();
            var linkedMemberIds = linkedMembers.Select(m => m.MemberID).ToList();

            // Check if there are active loans, savings, FDs, RDs, Pigmies, Shares, Lockers, Opening Balances
            bool hasSavings = await _context.SavingAccountMasters.AnyAsync(s => s.CustomerID == id);
            bool hasLoans = await _context.LoanAccounts.AnyAsync(l => (l.CustomerID == id || l.CoCustomerID == id || l.CoCustomer2ID == id || l.Guarantor1CustomerID == id || l.Guarantor2CustomerID == id || (linkedMemberIds.Count > 0 && l.MemberID.HasValue && linkedMemberIds.Contains(l.MemberID.Value))));
            bool hasFds = await _context.FdAccounts.AnyAsync(f => f.CustomerID == id);
            bool hasRds = await _context.RdAccounts.AnyAsync(r => r.CustomerID == id);
            bool hasPigmies = await _context.PigmyAccounts.AnyAsync(p => p.CustomerID == id);
            bool hasShares = await _context.ShareAccounts.AnyAsync(s => (s.CustomerID == id || (linkedMemberIds.Count > 0 && linkedMemberIds.Contains(s.MemberId))) && s.TotalShareCount > 0);
            bool hasLockers = await _context.LockerAllotments.AnyAsync(l => (l.CustomerID == id || (linkedMemberIds.Count > 0 && l.MemberID.HasValue && linkedMemberIds.Contains(l.MemberID.Value))));
            bool hasCustomerOpeningBalances = await _context.CustomerOpeningBalances.AnyAsync(o => o.CustomerID == id);
            bool hasMemberOpeningBalances = linkedMemberIds.Count > 0 && await _context.MemberOpeningBalances.AnyAsync(o => linkedMemberIds.Contains(o.MemberID));
            bool hasSec101Records = await _context.Sec101CaseMasters.AnyAsync(c => c.CustomerId == id) ||
                                    await _context.Sec101NoticeHistories.AnyAsync(n => n.CustomerId == id || n.RecipientCustomerId == id) ||
                                    await _context.Sec101LegalExpenses.AnyAsync(e => e.CustomerId == id);
            bool hasDeceasedClaims = linkedMemberIds.Count > 0 && await _context.DeceasedClaimSettlements.AnyAsync(d => linkedMemberIds.Contains(d.MemberID));
            bool hasActiveCommittee = linkedMemberIds.Count > 0 && await _context.CommitteeMembers.AnyAsync(c => linkedMemberIds.Contains(c.MemberID) && c.Status == "Active");
            bool hasHistoricalShareTxns = linkedMemberIds.Count > 0 && await _context.ShareAccounts
                .AnyAsync(sa => linkedMemberIds.Contains(sa.MemberId) && _context.ShareTransactions.Any(st => st.ShareAccountId == sa.ShareAccountId));

            if (hasSavings || hasLoans || hasFds || hasRds || hasPigmies || hasShares || hasLockers || hasCustomerOpeningBalances || hasMemberOpeningBalances || hasSec101Records || hasDeceasedClaims || hasActiveCommittee || hasHistoricalShareTxns)
            {
                return BadRequest(new
                {
                    message = "या खातेदारावर खाती, ठेवी, शेअर्स किंवा व्यवहार नोंद असल्यामुळे खातेदार डिलीट करता येत नाही."
                });
            }

            Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction? transaction = null;
            if (_context.Database.IsRelational())
            {
                transaction = await _context.Database.BeginTransactionAsync();
            }

            try
            {
                // Atomically purge every linked 0-share Member & 0-share ShareAccount (prevents ghost MemberID/MemberCode rows!)
                foreach (var lmId in linkedMemberIds)
                {
                    await ShareCleanupHelper.PurgeZeroShareAccountAndOrphanMemberAsync(
                        _context,
                        shareAccountId: null,
                        memberId: lmId,
                        reseedIdentities: false);

                    var remainingMem = await _context.Members.FindAsync(lmId);
                    if (remainingMem != null)
                    {
                        await ShareCleanupHelper.TryUnlinkLegacySqlMemberReferencesAsync(_context, lmId);
                        _context.Members.Remove(remainingMem);
                        await _context.SaveChangesAsync();
                    }
                }

                // Also clean any dangling 0-share ShareAccounts linked only by CustomerID
                var orphanCustShares = await _context.ShareAccounts
                    .Where(s => s.CustomerID == id && s.TotalShareCount <= 0)
                    .ToListAsync();
                foreach (var osh in orphanCustShares)
                {
                    await ShareCleanupHelper.PurgeZeroShareAccountAndOrphanMemberAsync(
                        _context,
                        shareAccountId: osh.ShareAccountId,
                        memberId: osh.MemberId > 0 ? osh.MemberId : (int?)null,
                        reseedIdentities: false);
                }

                // Unlink any AgentCustomerRequests referencing this customer to avoid FK constraint error
                var linkedRequests = await _context.AgentCustomerRequests.Where(r => r.CreatedCustomerID == id).ToListAsync();
                foreach (var req in linkedRequests)
                {
                    req.CreatedCustomerID = null;
                }

                _context.Customers.Remove(customer);
                await _context.SaveChangesAsync();

                if (transaction != null)
                {
                    await transaction.CommitAsync();
                }

                // Reseed Customers, Members & Share identities cleanly and keep CIF sequence synced
                try
                {
                    if (_context.Database.IsSqlServer())
                    {
                        var maxRemainingId = await _context.Customers.MaxAsync(c => (int?)c.CustomerID) ?? 0;
                        if (id >= maxRemainingId)
                        {
                            int reseedVal = maxRemainingId;
                            await _context.Database.ExecuteSqlInterpolatedAsync($"DBCC CHECKIDENT ('Customers', RESEED, {reseedVal});");
                        }
                    }

                    await ShareCleanupHelper.TryReseedShareAndMemberIdentitiesAsync(_context);

                    // Keep independent CIF sequence synced to remaining max CIF so deleting the latest customer never leaves a CIF gap
                    await Bhisi.Api.Helpers.AccountNumberHelper.SyncCifSequenceToMaxAsync(_context);
                }
                catch (Exception reseedEx)
                {
                    Console.WriteLine($"[WARNING] Customer reseed error: {reseedEx.Message}");
                }

                await LogAuditAsync("CUSTOMER_DELETE", id.ToString(), $"खातेदार कायमचा डिलीट केला: {customer.FirstName} {customer.LastName}, CIF: {customer.CIFNo}");
                InvalidateCustomersCache();

                return Ok(new { message = "खातेदार यशस्वीरित्या डिलीट केला." });
            }
            catch (Exception ex)
            {
                if (transaction != null) await transaction.RollbackAsync();
                string detailedError = ex.InnerException?.Message ?? ex.Message;
                return BadRequest(new { message = "खातेदार डिलीट करताना त्रुटी आली: " + detailedError });
            }
            finally
            {
                if (transaction != null) await transaction.DisposeAsync();
            }
        }

        // GET: api/Customers/5/360
        [HttpGet("{id}/360")]
        public async Task<IActionResult> GetCustomer360(int id)
        {
            var sessionCutoffEnd = User.ResolveSessionCutoffEnd(Request);
            var customer = await _context.Customers
                .Include(c => c.Branch)
                .Include(c => c.MemberProfile)
                .FirstOrDefaultAsync(c => c.CustomerID == id);

            if (customer == null || (sessionCutoffEnd.HasValue && customer.RegistrationDate > sessionCutoffEnd.Value))
                return NotFound("ग्राहक सापडला नाही.");

            int? linkedMemberId = customer.MemberProfile != null && (!sessionCutoffEnd.HasValue || customer.MemberProfile.JoiningDate <= sessionCutoffEnd.Value)
                ? customer.MemberProfile.MemberID
                : (int?)null;

            var savQ = _context.SavingAccountMasters.AsNoTracking().Where(s => s.CustomerID == id);
            var pigQ = _context.PigmyAccounts.AsNoTracking().Where(p => p.CustomerID == id);
            var fdQ = _context.FdAccounts.AsNoTracking().Where(f => f.CustomerID == id);
            var rdQ = _context.RdAccounts.AsNoTracking().Where(r => r.CustomerID == id);
            var loanQ = _context.LoanAccounts.AsNoTracking()
                .Where(l => l.CustomerID == id || l.CoCustomerID == id || l.CoCustomer2ID == id || (linkedMemberId != null && l.MemberID == linkedMemberId));
            var shareQ = linkedMemberId != null
                ? _context.ShareAccounts.AsNoTracking().Where(s => s.MemberId == linkedMemberId)
                : null;

            if (sessionCutoffEnd.HasValue)
            {
                var cutoff = sessionCutoffEnd.Value;
                savQ = savQ.Where(s => s.OpeningDate <= cutoff);
                pigQ = pigQ.Where(p => p.OpeningDate <= cutoff);
                fdQ = fdQ.Where(f => f.OpeningDate <= cutoff);
                rdQ = rdQ.Where(r => r.OpeningDate <= cutoff);
                loanQ = loanQ.Where(l => (l.LoanDisbursementDate ?? l.OpeningDate) <= cutoff);
                if (shareQ != null) shareQ = shareQ.Where(s => s.OpeningDate <= cutoff);
            }

            var savings = await savQ
                .Select(s => new { s.SavingAccountID, s.AccountNo, s.CurrentBalance, s.Status, s.OpeningDate })
                .ToListAsync();

            var pigmy = await pigQ
                .Select(p => new { p.PigmyAccountID, p.AccountNo, p.TotalDepositedAmount, p.Status, p.OpeningDate })
                .ToListAsync();

            var fds = await fdQ
                .Select(f => new { f.FdAccountID, f.AccountNo, f.DepositAmount, f.MaturityAmount, f.MaturityDate, f.Status })
                .ToListAsync();

            var rds = await rdQ
                .Select(r => new { r.RdAccountID, r.AccountNo, r.InstallmentAmount, r.TotalDepositedAmount, r.Status })
                .ToListAsync();

            var loans = await loanQ
                .Select(l => new { l.LoanAccountID, l.LoanAccountNo, l.SanctionedAmount, l.PrincipalBalance, l.InterestBalance, l.Status })
                .ToListAsync();

            var shares = shareQ != null
                ? await shareQ
                    .Select(s => new { s.ShareAccountId, s.AccountNo, s.TotalShareCount, s.TotalShareAmount, s.Status })
                    .FirstOrDefaultAsync()
                : null;

            return Ok(new
            {
                Customer = customer,
                Member = customer.MemberProfile,
                Savings = savings,
                Pigmy = pigmy,
                FixedDeposits = fds,
                RecurringDeposits = rds,
                Loans = loans,
                Shares = shares
            });
        }

        // POST: api/Customers/upload
        [HttpPost("upload")]
        public async Task<IActionResult> UploadFile(IFormFile file)
        {
            if (file == null || file.Length == 0)
            {
                return BadRequest("कोणतीही फाईल अपलोड केलेली नाही.");
            }

            if (file.Length > 10 * 1024 * 1024)
            {
                return BadRequest("फाईलची साईझ १० MB पेक्षा जास्त नसावी.");
            }

            var allowedExtensions = new[] { ".jpg", ".jpeg", ".png", ".webp", ".pdf" };
            var fileExt = Path.GetExtension(file.FileName).ToLowerInvariant();
            if (!allowedExtensions.Contains(fileExt))
            {
                return BadRequest("केवळ .jpg, .jpeg, .png, .webp किंवा .pdf फाईल्स अपलोड करता येतील.");
            }

            var uploadsFolder = Path.Combine(Directory.GetCurrentDirectory(), "wwwroot", "uploads");
            if (!Directory.Exists(uploadsFolder))
            {
                Directory.CreateDirectory(uploadsFolder);
            }

            var uniqueFileName = Guid.NewGuid().ToString("N") + fileExt;
            var filePath = Path.Combine(uploadsFolder, uniqueFileName);

            using (var fileStream = new FileStream(filePath, FileMode.Create))
            {
                await file.CopyToAsync(fileStream);
            }

            var fileUrl = $"/uploads/{uniqueFileName}";
            return Ok(new
            {
                url = fileUrl,
                filePath = fileUrl,
                path = fileUrl
            });
        }

        // =========================================================================
        // DOORSTEP BANKING AGENT COLLECTION & PRIVACY PERMISSIONS
        // =========================================================================

        public class CustomerDoorstepPermissionsDto
        {
            public int CustomerID { get; set; }
            public string CustomerName { get; set; } = string.Empty;
            public string CIFNo { get; set; } = string.Empty;
            public string MobileNo { get; set; } = string.Empty;
            public List<DoorstepAccountItemDto> PigmyAccounts { get; set; } = new();
            public List<DoorstepAccountItemDto> LoanAccounts { get; set; } = new();
            public List<DoorstepAccountItemDto> SavingAccounts { get; set; } = new();
            public List<DoorstepAccountItemDto> RdAccounts { get; set; } = new();
            public List<DoorstepAgentOptionDto> AvailableAgents { get; set; } = new();
        }

        public class DoorstepAccountItemDto
        {
            public int AccountID { get; set; }
            public string AccountNo { get; set; } = string.Empty;
            public string SchemeOrType { get; set; } = string.Empty;
            public decimal CurrentBalance { get; set; }
            public decimal? TargetOrEmiAmount { get; set; }
            public bool IsAgentCollectionAllowed { get; set; }
            public int? AssignedAgentID { get; set; }
            public string? AssignedAgentName { get; set; }
            public string Status { get; set; } = "Active";
        }

        public class DoorstepAgentOptionDto
        {
            public int AgentID { get; set; }
            public string AgentName { get; set; } = string.Empty;
            public string? AgentCode { get; set; }
            public string? MobileNo { get; set; }
        }

        public class UpdateDoorstepPermissionsRequest
        {
            public List<UpdateAccountPermissionItem> LoanAccounts { get; set; } = new();
            public List<UpdateAccountPermissionItem> SavingAccounts { get; set; } = new();
            public List<UpdateAccountPermissionItem> RdAccounts { get; set; } = new();
            public List<UpdateAccountPermissionItem> PigmyAccounts { get; set; } = new();
        }

        public class UpdateAccountPermissionItem
        {
            public int AccountID { get; set; }
            public bool IsAgentCollectionAllowed { get; set; }
            public int? AssignedAgentID { get; set; }
        }

        // GET: api/Customers/{id}/doorstep-permissions
        [HttpGet("{id}/doorstep-permissions")]
        public async Task<ActionResult<CustomerDoorstepPermissionsDto>> GetCustomerDoorstepPermissions(int id)
        {
            var customer = await _context.Customers.FindAsync(id);
            if (customer == null)
            {
                return NotFound("ग्राहक सापडला नाही (Customer not found).");
            }

            var branchId = customer.BranchID;

            // 1. Available active agents in this branch
            var agents = await _context.PigmyAgents
                .Where(a => a.Status == "Active" && (a.BranchID == null || a.BranchID == branchId || a.BranchID == 1))
                .OrderBy(a => a.AgentName)
                .Select(a => new DoorstepAgentOptionDto
                {
                    AgentID = a.PigmyAgentID,
                    AgentName = a.AgentName,
                    AgentCode = a.Username,
                    MobileNo = a.Customer != null ? a.Customer.MobileNo : ""
                })
                .ToListAsync();

            // 2. Pigmy Accounts
            var pigmyList = await _context.PigmyAccounts
                .Include(p => p.PigmyScheme)
                .Include(p => p.PigmyAgent)
                .Where(p => p.CustomerID == id && p.Status == "Active")
                .Select(p => new DoorstepAccountItemDto
                {
                    AccountID = p.PigmyAccountID,
                    AccountNo = p.AccountNo,
                    SchemeOrType = p.PigmyScheme != null ? p.PigmyScheme.SchemeName : "दैनिक ठेव",
                    CurrentBalance = p.TotalDepositedAmount,
                    TargetOrEmiAmount = p.DailyDepositAmount,
                    IsAgentCollectionAllowed = true,
                    AssignedAgentID = p.PigmyAgentID > 0 ? p.PigmyAgentID : (int?)null,
                    AssignedAgentName = p.PigmyAgent != null ? p.PigmyAgent.AgentName : null,
                    Status = p.Status
                })
                .ToListAsync();

            // 3. Loan Accounts
            var loanList = await _context.LoanAccounts
                .Include(l => l.LoanRate)
                .Include(l => l.AssignedAgent)
                .Where(l => l.CustomerID == id && l.Status == "Active")
                .Select(l => new DoorstepAccountItemDto
                {
                    AccountID = l.LoanAccountID,
                    AccountNo = l.LoanAccountNo ?? $"LN-{l.LoanAccountID}",
                    SchemeOrType = l.LoanRate != null ? l.LoanRate.LoanType : "कर्ज खाते",
                    CurrentBalance = l.PrincipalBalance,
                    TargetOrEmiAmount = l.InstallmentAmount,
                    IsAgentCollectionAllowed = l.IsAgentCollectionAllowed,
                    AssignedAgentID = l.AssignedAgentID,
                    AssignedAgentName = l.AssignedAgent != null ? l.AssignedAgent.AgentName : null,
                    Status = l.Status
                })
                .ToListAsync();

            // 4. Saving Accounts
            var savingList = await _context.SavingAccountMasters
                .Include(s => s.AssignedAgent)
                .Where(s => s.CustomerID == id && s.Status == "Active")
                .Select(s => new DoorstepAccountItemDto
                {
                    AccountID = s.SavingAccountID,
                    AccountNo = s.AccountNo,
                    SchemeOrType = "बचत ठेव",
                    CurrentBalance = s.CurrentBalance,
                    TargetOrEmiAmount = 0m,
                    IsAgentCollectionAllowed = s.IsAgentCollectionAllowed,
                    AssignedAgentID = s.AssignedAgentID,
                    AssignedAgentName = s.AssignedAgent != null ? s.AssignedAgent.AgentName : null,
                    Status = s.Status
                })
                .ToListAsync();

            // 5. RD Accounts
            var rdList = await _context.RdAccounts
                .Include(r => r.AssignedAgent)
                .Include(r => r.RdScheme)
                .Where(r => r.CustomerID == id && r.Status == "Active")
                .Select(r => new DoorstepAccountItemDto
                {
                    AccountID = r.RdAccountID,
                    AccountNo = r.AccountNo,
                    SchemeOrType = r.RdScheme != null ? r.RdScheme.SchemeName : "आवर्ती ठेव (RD)",
                    CurrentBalance = r.TotalDepositedAmount,
                    TargetOrEmiAmount = r.InstallmentAmount,
                    IsAgentCollectionAllowed = r.IsAgentCollectionAllowed,
                    AssignedAgentID = r.AssignedAgentID,
                    AssignedAgentName = r.AssignedAgent != null ? r.AssignedAgent.AgentName : null,
                    Status = r.Status
                })
                .ToListAsync();

            var fullName = $"{customer.FirstName} {customer.MiddleName} {customer.LastName}".Replace("  ", " ").Trim();

            return Ok(new CustomerDoorstepPermissionsDto
            {
                CustomerID = customer.CustomerID,
                CustomerName = fullName,
                CIFNo = customer.CIFNo ?? "",
                MobileNo = customer.MobileNo ?? "",
                PigmyAccounts = pigmyList,
                LoanAccounts = loanList,
                SavingAccounts = savingList,
                RdAccounts = rdList,
                AvailableAgents = agents
            });
        }

        // PUT: api/Customers/{id}/doorstep-permissions
        [HttpPut("{id}/doorstep-permissions")]
        public async Task<IActionResult> UpdateCustomerDoorstepPermissions(int id, [FromBody] UpdateDoorstepPermissionsRequest request)
        {
            var customer = await _context.Customers.FindAsync(id);
            if (customer == null)
            {
                return NotFound("ग्राहक सापडला नाही.");
            }

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                // 1. Update Loan Accounts
                if (request.LoanAccounts != null)
                {
                    foreach (var item in request.LoanAccounts)
                    {
                        var loan = await _context.LoanAccounts.FirstOrDefaultAsync(l => l.LoanAccountID == item.AccountID && l.CustomerID == id);
                        if (loan != null)
                        {
                            loan.IsAgentCollectionAllowed = item.IsAgentCollectionAllowed;
                            loan.AssignedAgentID = item.IsAgentCollectionAllowed ? item.AssignedAgentID : null;
                        }
                    }
                }

                // 2. Update Saving Accounts
                if (request.SavingAccounts != null)
                {
                    foreach (var item in request.SavingAccounts)
                    {
                        var saving = await _context.SavingAccountMasters.FirstOrDefaultAsync(s => s.SavingAccountID == item.AccountID && s.CustomerID == id);
                        if (saving != null)
                        {
                            saving.IsAgentCollectionAllowed = item.IsAgentCollectionAllowed;
                            saving.AssignedAgentID = item.IsAgentCollectionAllowed ? item.AssignedAgentID : null;
                        }
                    }
                }

                // 3. Update RD Accounts
                if (request.RdAccounts != null)
                {
                    foreach (var item in request.RdAccounts)
                    {
                        var rd = await _context.RdAccounts.FirstOrDefaultAsync(r => r.RdAccountID == item.AccountID && r.CustomerID == id);
                        if (rd != null)
                        {
                            rd.IsAgentCollectionAllowed = item.IsAgentCollectionAllowed;
                            rd.AssignedAgentID = item.IsAgentCollectionAllowed ? item.AssignedAgentID : null;
                        }
                    }
                }

                // 4. Update Pigmy Accounts
                if (request.PigmyAccounts != null)
                {
                    foreach (var item in request.PigmyAccounts)
                    {
                        var pigmy = await _context.PigmyAccounts.FirstOrDefaultAsync(p => p.PigmyAccountID == item.AccountID && p.CustomerID == id);
                        if (pigmy != null)
                        {
                            if (item.IsAgentCollectionAllowed && item.AssignedAgentID.HasValue && item.AssignedAgentID.Value > 0)
                            {
                                pigmy.PigmyAgentID = item.AssignedAgentID.Value;
                            }
                        }
                    }
                }

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                await LogAuditAsync("UPDATE_DOORSTEP_PERMISSIONS", id.ToString(), $"Customer {customer.CIFNo} Doorstep permissions updated.");

                return Ok(new { success = true, message = "ग्राहकाच्या डोअरस्टेप वसुली परवानग्या यशस्वीरीत्या अद्ययावत झाल्या!" });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, $"परवानग्या जतन करताना त्रुटी आली: {ex.Message}");
            }
        }

        // =========================================================================
        // BULK COMMON CUSTOMER REGISTRATION DATE UTILITY (Admin / HO Only)
        // Solves: Customers entered on today's login date hidden during past-date entry
        // =========================================================================

        [HttpGet("bulk-registration-date/preview")]
        public async Task<IActionResult> PreviewBulkRegistrationDate(
            [FromQuery] DateTime targetDate,
            [FromQuery] int? branchId = null,
            [FromQuery] string mode = "onlyAfterTarget")
        {
            var (_, _, _, _, isHoAdmin) = GetCurrentUserContext();
            if (User?.Identity?.IsAuthenticated == true && !isHoAdmin)
            {
                return StatusCode(403, new { message = "हा पर्याय फक्त Admin / HeadOffice युजरसाठीच उपलब्ध आहे." });
            }

            var cleanTarget = targetDate.Date;
            if (cleanTarget.Year < 2000 || cleanTarget.Year > 2099)
            {
                return BadRequest(new { message = "कृपया वैध दिनांक (वर्ष 2000 ते 2099) निवडा." });
            }

            var baseQuery = _context.Customers.AsNoTracking().Where(c => !c.IsDeleted);
            if (branchId.HasValue && branchId.Value > 0)
            {
                baseQuery = baseQuery.Where(c => c.BranchID == branchId.Value);
            }

            int totalCustomers = await baseQuery.CountAsync();

            bool isAllMode = string.Equals(mode?.Trim(), "all", StringComparison.OrdinalIgnoreCase);
            var targetEnd = cleanTarget.AddDays(1).AddTicks(-1);
            var affectedQuery = isAllMode
                ? baseQuery.Where(c => c.RegistrationDate.Date != cleanTarget)
                : baseQuery.Where(c => c.RegistrationDate > targetEnd);

            int affectedCount = await affectedQuery.CountAsync();

            DateTime? minAffectedDate = null;
            DateTime? maxAffectedDate = null;
            if (affectedCount > 0)
            {
                minAffectedDate = await affectedQuery.MinAsync(c => (DateTime?)c.RegistrationDate);
                maxAffectedDate = await affectedQuery.MaxAsync(c => (DateTime?)c.RegistrationDate);
            }

            var sampleCustomers = await affectedQuery
                .OrderByDescending(c => c.RegistrationDate)
                .ThenByDescending(c => c.CustomerID)
                .Take(5)
                .Select(c => new
                {
                    c.CustomerID,
                    c.CIFNo,
                    FullName = (c.FirstName + " " + (c.MiddleName ?? "") + " " + c.LastName).Trim(),
                    c.RegistrationDate
                })
                .ToListAsync();

            return Ok(new
            {
                targetDate = cleanTarget.ToString("yyyy-MM-dd"),
                branchId = branchId ?? 0,
                mode = isAllMode ? "all" : "onlyAfterTarget",
                totalCustomers,
                affectedCount,
                minAffectedDate,
                maxAffectedDate,
                sampleCustomers
            });
        }

        [HttpPost("bulk-registration-date/apply")]
        public async Task<IActionResult> ApplyBulkRegistrationDate([FromBody] BulkCustomerDateRequestDto request)
        {
            var (_, username, _, _, isHoAdmin) = GetCurrentUserContext();
            if (User?.Identity?.IsAuthenticated == true && !isHoAdmin)
            {
                return StatusCode(403, new { message = "हा पर्याय फक्त Admin / HeadOffice युजरसाठीच उपलब्ध आहे." });
            }

            if (request == null || request.TargetDate == default)
            {
                return BadRequest(new { message = "कृपया नवीन कॉमन नोंदणी दिनांक निवडा." });
            }

            var cleanTarget = request.TargetDate.Date;
            if (cleanTarget.Year < 2000 || cleanTarget.Year > 2099)
            {
                return BadRequest(new { message = "अवैध दिनांक! वर्ष 2000 ते 2099 दरम्यान असावे." });
            }

            if (cleanTarget > DateTime.Today)
            {
                return BadRequest(new { message = $"भविष्यातील दिनांक ({cleanTarget:dd/MM/yyyy}) सेट करता येणार नाही." });
            }

            bool isAllMode = string.Equals(request.Mode?.Trim(), "all", StringComparison.OrdinalIgnoreCase);
            var targetEnd = cleanTarget.AddDays(1).AddTicks(-1);

            var query = _context.Customers.Where(c => !c.IsDeleted);
            if (request.BranchID.HasValue && request.BranchID.Value > 0)
            {
                query = query.Where(c => c.BranchID == request.BranchID.Value);
            }

            query = isAllMode
                ? query.Where(c => c.RegistrationDate.Date != cleanTarget)
                : query.Where(c => c.RegistrationDate > targetEnd);

            int updatedCount;
            if (_context.Database.IsRelational())
            {
                updatedCount = await query.ExecuteUpdateAsync(setters =>
                    setters.SetProperty(c => c.RegistrationDate, cleanTarget));
            }
            else
            {
                var rowsToUpdate = await query.ToListAsync();
                foreach (var c in rowsToUpdate)
                {
                    c.RegistrationDate = cleanTarget;
                }
                await _context.SaveChangesAsync();
                updatedCount = rowsToUpdate.Count;
            }

            InvalidateCustomersCache();
            ShareCleanupHelper.InvalidateCustomerListCache(_cache, HttpContext);

            string branchLabel = request.BranchID.HasValue && request.BranchID.Value > 0
                ? $"Branch #{request.BranchID.Value}"
                : "All Branches";

            await LogAuditAsync(
                "BULK_CUSTOMER_REGISTRATION_DATE_UPDATE",
                request.BranchID?.ToString() ?? "ALL",
                $"Updated {updatedCount} customers' RegistrationDate to {cleanTarget:yyyy-MM-dd} (Mode: {(isAllMode ? "all" : "onlyAfterTarget")}, Scope: {branchLabel}, By: {username})");

            return Ok(new
            {
                message = updatedCount > 0
                    ? $"यशस्वी! एकूण {updatedCount} खातेदारांची नोंदणी दिनांक {cleanTarget:dd/MM/yyyy} सेट केली गेली. आता मागील तारखेच्या सर्व फॉर्ममध्ये हे खातेदार दिसतील."
                    : "निवडलेल्या निकषानुसार बदलण्याजोगा कोणताही खातेदार आढळला नाही.",
                updatedCount,
                targetDate = cleanTarget.ToString("yyyy-MM-dd"),
                mode = isAllMode ? "all" : "onlyAfterTarget"
            });
        }
    }

    public class BulkCustomerDateRequestDto
    {
        public DateTime TargetDate { get; set; }
        public int? BranchID { get; set; }
        public string Mode { get; set; } = "onlyAfterTarget"; // "onlyAfterTarget" | "all"
    }
}
