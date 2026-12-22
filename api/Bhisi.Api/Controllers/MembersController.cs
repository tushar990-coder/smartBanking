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
using Bhisi.Api.Services;

namespace Bhisi.Api.Controllers
{
    [Route("api/[controller]")]
    [ApiController]
    [Authorize]
    public class MembersController : ControllerBase
    {
        private readonly AppDbContext _context;
        private readonly IMemoryCache? _cache;
        private readonly VoucherRollbackAndDeleteService _rollbackService;

        public MembersController(
            AppDbContext context,
            IMemoryCache? cache = null,
            VoucherRollbackAndDeleteService? rollbackService = null)
        {
            _context = context;
            _cache = cache;
            _rollbackService = rollbackService ?? new VoucherRollbackAndDeleteService(context);
        }

        private void InvalidateCustomerCache()
        {
            ShareCleanupHelper.InvalidateCustomerListCache(_cache, HttpContext);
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
            string role = User.FindFirst(ClaimTypes.Role)?.Value ?? User.FindFirst("Role")?.Value ?? "Member";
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
                    EntityName = "Member",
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

        // GET: api/Members
        [HttpGet]
        public async Task<ActionResult<IEnumerable<MemberResponseDto>>> GetMembers(
            [FromQuery] int? branchId = null,
            [FromQuery] string? status = null,
            [FromQuery] bool? hasSharesOnly = null,
            [FromQuery] bool? membersOnly = null,
            [FromQuery] int? page = null,
            [FromQuery] int? pageSize = null,
            [FromQuery] bool ignoreSessionCutoff = false,
            [FromQuery] bool lightweight = false)
        {
            try
            {
                var (_, _, userBranchId, _, isHeadOfficeAdmin) = GetCurrentUserContext();
                int effectiveBranchId = isHeadOfficeAdmin ? (branchId ?? 0) : userBranchId;
                var sessionCutoffEnd = ignoreSessionCutoff ? (DateTime?)Helpers.UserContextExtensions.ResolveRealTodayCutoffEnd() : User.ResolveSessionCutoffEnd(Request);

                int ver = _cache != null ? _cache.GetOrCreate("members_cache_ver", _ => 1) : 1;
                string cacheKey = $"members_list_v{ver}_b{effectiveBranchId}_s{status ?? "all"}_hs{(hasSharesOnly == true ? 1 : 0)}_mo{(membersOnly == true ? 1 : 0)}_p{page ?? 0}_ps{pageSize ?? 0}_co{sessionCutoffEnd?.ToString("yyyyMMdd") ?? "live"}_lw{(lightweight ? 1 : 0)}";

                if (_cache != null && _cache.TryGetValue(cacheKey, out List<MemberResponseDto>? cachedMembers) && cachedMembers != null)
                {
                    if (_cache.TryGetValue(cacheKey + "_total", out int cachedTotal))
                    {
                        Response.Headers["X-Total-Count"] = cachedTotal.ToString();
                    }
                    else
                    {
                        Response.Headers["X-Total-Count"] = cachedMembers.Count.ToString();
                    }
                    return Ok(cachedMembers);
                }

                var query = _context.Members
                    .AsNoTracking()
                    .Where(m => !m.IsDeleted && m.Customer != null && !m.Customer.IsDeleted)
                    .OrderBy(m => m.MemberID)
                    .AsQueryable();

                if (!lightweight)
                {
                    query = query
                        .AsSplitQuery()
                        .Include(m => m.Customer)
                        .Include(m => m.Branch);
                }

                // Multi-Branch Isolation Barrier: Non-admin users are strictly forced to their assigned branch
                if (!isHeadOfficeAdmin)
                {
                    query = query.Where(m => m.BranchID == userBranchId);
                }
                else if (branchId.HasValue && branchId.Value > 0)
                {
                    query = query.Where(m => m.BranchID == branchId.Value);
                }

                if (sessionCutoffEnd.HasValue)
                {
                    var cutoff = sessionCutoffEnd.Value;
                    query = query.Where(m => m.JoiningDate <= cutoff);
                }

                if (!string.IsNullOrWhiteSpace(status) && status != "सर्व" && status != "All")
                {
                    query = query.Where(m => m.Status == status);
                }

                if (hasSharesOnly == true)
                {
                    if (sessionCutoffEnd.HasValue)
                    {
                        var cutoff = sessionCutoffEnd.Value;
                        query = query.Where(m => _context.ShareAccounts.Any(s => s.MemberId == m.MemberID && s.TotalShareCount > 0 && s.OpeningDate <= cutoff));
                    }
                    else
                    {
                        query = query.Where(m => _context.ShareAccounts.Any(s => s.MemberId == m.MemberID && s.TotalShareCount > 0));
                    }
                }

                if (membersOnly == true)
                {
                    query = query.Where(m => !string.IsNullOrEmpty(m.MemberCode) && !m.MemberCode.StartsWith("TEMP"));
                }

                int? totalCount = null;
                if (page.HasValue || pageSize.HasValue)
                {
                    totalCount = await query.CountAsync();
                    Response.Headers["X-Total-Count"] = totalCount.Value.ToString();
                    if (!pageSize.HasValue || (pageSize.Value > 0 && pageSize.Value < 10000))
                    {
                        int p = page ?? 1;
                        int ps = pageSize ?? 50;
                        if (p < 1) p = 1;
                        if (ps < 1 || ps > 5000) ps = 50;
                        query = query.Skip((p - 1) * ps).Take(ps);
                    }
                }

                List<MemberResponseDto> result;
                if (lightweight)
                {
                    var lwMembers = await query
                        .Select(m => new MemberResponseDto
                        {
                            MemberID = m.MemberID,
                            CustomerID = m.CustomerID,
                            BranchID = m.BranchID,
                            BranchName = m.Branch != null ? m.Branch.BranchName : null,
                            MemberCode = m.MemberCode ?? string.Empty,
                            JoiningDate = m.JoiningDate,
                            Status = m.Status ?? "Active",
                            MembershipType = m.MembershipType ?? "Regular",
                            LegacyMemberNo = m.LegacyMemberNo ?? string.Empty,
                            IsDeleted = m.IsDeleted,
                            CIFNo = m.Customer != null ? (m.Customer.CIFNo ?? string.Empty) : string.Empty,
                            FirstName = m.Customer != null ? (m.Customer.FirstName ?? string.Empty) : string.Empty,
                            MiddleName = m.Customer != null ? (m.Customer.MiddleName ?? string.Empty) : string.Empty,
                            LastName = m.Customer != null ? (m.Customer.LastName ?? string.Empty) : string.Empty,
                            FirstNameEng = m.Customer != null ? (m.Customer.FirstNameEng ?? string.Empty) : string.Empty,
                            MiddleNameEng = m.Customer != null ? (m.Customer.MiddleNameEng ?? string.Empty) : string.Empty,
                            LastNameEng = m.Customer != null ? (m.Customer.LastNameEng ?? string.Empty) : string.Empty,
                            MobileNo = m.Customer != null ? (m.Customer.MobileNo ?? string.Empty) : string.Empty,
                            AadhaarNo = m.Customer != null ? (m.Customer.AadhaarNo ?? string.Empty) : string.Empty,
                            PANNo = m.Customer != null ? (m.Customer.PANNo ?? string.Empty) : string.Empty,
                            Village = m.Customer != null ? (m.Customer.Village ?? string.Empty) : string.Empty,
                            Address = m.Customer != null ? (m.Customer.Address ?? string.Empty) : string.Empty
                        })
                        .ToListAsync();

                    foreach (var dto in lwMembers)
                    {
                        dto.FullName = string.Join(" ", new[] { dto.FirstName, dto.MiddleName, dto.LastName }.Where(x => !string.IsNullOrWhiteSpace(x))).Trim();
                    }

                    result = lwMembers
                        .OrderBy(m => {
                            if (!string.IsNullOrWhiteSpace(m.MemberCode))
                            {
                                var digits = new string(m.MemberCode.Where(char.IsDigit).ToArray());
                                if (int.TryParse(digits, out int num) && num > 0) return num;
                            }
                            return m.MemberID;
                        })
                        .ThenBy(m => m.MemberID)
                        .ToList();
                }
                else
                {
                    var members = await query.ToListAsync();
                    result = members
                        .OrderBy(m => {
                            if (!string.IsNullOrWhiteSpace(m.MemberCode))
                            {
                                var digits = new string(m.MemberCode.Where(char.IsDigit).ToArray());
                                if (int.TryParse(digits, out int num) && num > 0) return num;
                            }
                            return m.MemberID;
                        })
                        .ThenBy(m => m.MemberID)
                        .Select(MemberResponseDto.FromMember)
                        .ToList();
                }

                int resolvedTotal = totalCount ?? result.Count;
                Response.Headers["X-Total-Count"] = resolvedTotal.ToString();
                if (_cache != null)
                {
                    _cache.Set(cacheKey, result, TimeSpan.FromMinutes(2));
                    _cache.Set(cacheKey + "_total", resolvedTotal, TimeSpan.FromMinutes(2));
                }
                return Ok(result);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new
                {
                    message = "सभासद माहिती लोड करताना त्रुटी आली (Error loading members)",
                    detail = ex.Message,
                    innerDetail = ex.InnerException?.Message
                });
            }
        }

        public static string GenerateCifNo(Member member)
        {
            if (member.Customer != null && !string.IsNullOrWhiteSpace(member.Customer.CIFNo))
            {
                return member.Customer.CIFNo;
            }

            if (!string.IsNullOrWhiteSpace(member.LegacyMemberNo) && int.TryParse(member.LegacyMemberNo.Trim(), out int legacyNum))
            {
                return "CIF" + legacyNum.ToString("D6");
            }

            if (!string.IsNullOrWhiteSpace(member.MemberCode))
            {
                var digits = new string(member.MemberCode.Where(char.IsDigit).ToArray());
                if (!string.IsNullOrEmpty(digits) && int.TryParse(digits, out int codeNum))
                {
                    return "CIF" + codeNum.ToString("D6");
                }
            }

            return "CIF" + member.MemberID.ToString("D6");
        }

        [HttpPost("fix-cifs")]
        public async Task<IActionResult> FixCifNumbers()
        {
            var members = await _context.Members.Include(m => m.Customer).ToListAsync();
            int updatedCount = 0;
            foreach (var member in members)
            {
                if (member.Customer != null)
                {
                    var correctCif = GenerateCifNo(member);
                    if (member.Customer.CIFNo != correctCif)
                    {
                        member.Customer.CIFNo = correctCif;
                        updatedCount++;
                    }
                }
            }
            if (updatedCount > 0)
            {
                await _context.SaveChangesAsync();
                await LogAuditAsync("FIX_CIFS", "BULK", $"{updatedCount} सभासदांचे CIF क्रमांक सिंक केले.");
            }
            return Ok(new { message = $"Updated CIF numbers for {updatedCount} members out of {members.Count}." });
        }

        // GET: api/Members/5
        [HttpGet("{id:int}")]
        public async Task<ActionResult<MemberResponseDto>> GetMember(int id)
        {
            var (_, _, userBranchId, _, isHeadOfficeAdmin) = GetCurrentUserContext();
            var sessionCutoffEnd = User.ResolveSessionCutoffEnd(Request);
            var member = await _context.Members.AsNoTracking().AsSplitQuery().Include(m => m.Customer).Include(m => m.Branch).FirstOrDefaultAsync(m => m.MemberID == id);

            if (member == null || (sessionCutoffEnd.HasValue && member.JoiningDate > sessionCutoffEnd.Value))
            {
                return NotFound();
            }

            if (!isHeadOfficeAdmin && member.BranchID != userBranchId)
            {
                return StatusCode(403, new { message = "आपल्याला इतर शाखेतील सभासदांची माहिती पाहण्याची परवानगी नाही (Access Denied: Cross-Branch Isolation Barrier Violation)." });
            }

            return Ok(MemberResponseDto.FromMember(member));
        }

        // GET: api/Members/next-code
        [HttpGet("next-code")]
        public async Task<IActionResult> GetNextMemberCode([FromQuery] bool includeLegacy = false, [FromQuery] int? branchId = null)
        {
            try
            {
                int effectiveBranchId = User.ResolveRequiredBranchId(branchId > 0 ? branchId : null);
                string candidate = await ShareCleanupHelper.GenerateSafeNextMemberCodeAsync(_context, autoHealOrphanConflicts: false);

                var existingLegacyList = await _context.Members
                    .AsNoTracking()
                    .Where(m => !m.IsDeleted &&
                                m.BranchID == effectiveBranchId &&
                                m.LegacyMemberNo != null &&
                                m.LegacyMemberNo != "" &&
                                _context.ShareAccounts.Any(sa => sa.MemberId == m.MemberID && sa.TotalShareCount > 0))
                    .Select(m => m.LegacyMemberNo!)
                    .ToListAsync();

                long maxLegacySeq = 0;
                foreach (var legacyStr in existingLegacyList)
                {
                    if (string.IsNullOrWhiteSpace(legacyStr)) continue;
                    var trimmed = legacyStr.Trim();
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

                string lastLegacyMemberNo = maxLegacySeq > 0 ? maxLegacySeq.ToString() : "0";
                string nextLegacyMemberNo = maxLegacySeq > 0 ? (maxLegacySeq + 1).ToString() : "1";
                Response.Headers["X-Next-Legacy-Member-No"] = nextLegacyMemberNo;

                if (includeLegacy)
                {
                    return Ok(new { memberCode = candidate, lastLegacyMemberNo = lastLegacyMemberNo, nextLegacyMemberNo = nextLegacyMemberNo });
                }

                return Content(candidate, "text/plain");
            }
            catch (Exception)
            {
                if (includeLegacy)
                {
                    return Ok(new { memberCode = "MEM0001", lastLegacyMemberNo = "0", nextLegacyMemberNo = "1" });
                }
                return Content("MEM0001", "text/plain");
            }
        }

        [NonAction]
        public async Task<string> GenerateUniqueCifAsync()
        {
            try
            {
                var maxMemberId = await _context.Members
                    .IgnoreQueryFilters()
                    .AsNoTracking()
                    .MaxAsync(m => (int?)m.MemberID) ?? 0;

                var maxCustomerId = await _context.Customers
                    .IgnoreQueryFilters()
                    .AsNoTracking()
                    .MaxAsync(c => (int?)c.CustomerID) ?? 0;

                int candidateNum = Math.Max(maxMemberId, maxCustomerId) + 1;
                string candidateCif = $"CIF{candidateNum:D6}";

                var allCifsInDb = await _context.Customers
                    .IgnoreQueryFilters()
                    .AsNoTracking()
                    .Where(c => c.CIFNo != null && c.CIFNo != "")
                    .Select(c => c.CIFNo!)
                    .ToListAsync();

                var cifSet = new HashSet<string>(allCifsInDb, StringComparer.OrdinalIgnoreCase);
                while (cifSet.Contains(candidateCif))
                {
                    candidateNum++;
                    candidateCif = $"CIF{candidateNum:D6}";
                }

                return candidateCif;
            }
            catch
            {
                return $"CIF{DateTime.Now.Ticks % 1000000:D6}";
            }
        }

        // GET: api/Members/next-cif
        [HttpGet("next-cif")]
        public async Task<ActionResult<string>> GetNextCifNo()
        {
            string candidateCif = await GenerateUniqueCifAsync();
            return Content(candidateCif, "text/plain");
        }

        // GET: api/Members/pending-allotment
        [HttpGet("pending-allotment")]
        public async Task<IActionResult> GetPendingAllotmentMembers([FromQuery] int? branchId = null)
        {
            try
            {
                var sessionCutoffEnd = User.ResolveSessionCutoffEnd(Request);
                var query = _context.Members
                    .AsNoTracking()
                    .AsSplitQuery()
                    .Include(m => m.Customer)
                    .Include(m => m.Branch)
                    .Where(m => !m.IsDeleted);

                if (sessionCutoffEnd.HasValue)
                {
                    var cutoff = sessionCutoffEnd.Value;
                    query = query.Where(m =>
                        m.JoiningDate <= cutoff &&
                        !_context.ShareAccounts.Any(s => s.MemberId == m.MemberID && s.TotalShareCount > 0 && s.OpeningDate <= cutoff));
                }
                else
                {
                    query = query.Where(m =>
                        !_context.ShareAccounts.Any(s => s.MemberId == m.MemberID && s.TotalShareCount > 0));
                }

                if (branchId.HasValue && branchId.Value > 0)
                {
                    query = query.Where(m => m.BranchID == branchId.Value);
                }

                var list = await query
                    .OrderByDescending(m => m.MemberID)
                    .Select(m => new
                    {
                        m.MemberID,
                        m.MemberCode,
                        m.CustomerID,
                        CIFNo = m.Customer != null ? m.Customer.CIFNo : "",
                        FullName = m.Customer != null
                            ? $"{m.Customer.FirstName} {m.Customer.MiddleName} {m.Customer.LastName}".Replace("  ", " ").Trim()
                            : "",
                        FirstName = m.Customer != null ? m.Customer.FirstName : "",
                        MiddleName = m.Customer != null ? m.Customer.MiddleName : "",
                        LastName = m.Customer != null ? m.Customer.LastName : "",
                        MobileNo = m.Customer != null ? m.Customer.MobileNo : "",
                        Village = m.Customer != null ? m.Customer.Village : "",
                        m.JoiningDate,
                        m.MembershipType,
                        m.LegacyMemberNo,
                        BranchName = m.Branch != null ? m.Branch.BranchName : ""
                    })
                    .ToListAsync();

                return Ok(list);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "प्रलंबित अर्ज आणताना एरर आली.", error = ex.Message });
            }
        }

        // POST: api/Members/clean-unallotted-codes
        [HttpPost("clean-unallotted-codes")]
        public async Task<IActionResult> CleanUnallottedMemberCodes()
        {
            try
            {
                int rowsUpdated = await _context.Database.ExecuteSqlRawAsync(@"
                    UPDATE [Members]
                    SET [MemberCode] = NULL
                    WHERE [MemberID] NOT IN (
                        SELECT DISTINCT [MemberId] FROM [ShareAccounts] WHERE [TotalShareCount] > 0
                    )
                    AND [MemberID] NOT IN (
                        SELECT DISTINCT [MemberID] FROM [MemberOpeningBalances] WHERE [MemberID] IS NOT NULL
                    );
                ");

                await LogAuditAsync("CLEAN_MEMBER_CODES", "BULK", $"{rowsUpdated} सभासदांचे न दिलेले आयडी (MemberCode) रिसेट केले.");

                return Ok(new
                {
                    message = $"{rowsUpdated} सभासदांचे न दिलेले आयडी (MemberCode) यशस्वीरित्या रिसेट केले.",
                    resetCount = rowsUpdated
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = ex.Message });
            }
        }

        private List<string> ValidateCustomerLengths(MemberRequestDto member)
        {
            var errors = new List<string>();

            if (member.FirstName != null && member.FirstName.Length > 50)
                errors.Add("पहिले नाव (FirstName) ५० अक्षरांपेक्षा जास्त नसावे.");
            if (member.LastName != null && member.LastName.Length > 50)
                errors.Add("आडनाव (LastName) ५० अक्षरांपेक्षा जास्त नसावे.");
            if (member.MiddleName != null && member.MiddleName.Length > 50)
                errors.Add("वडिलांचे/पतीचे नाव (MiddleName) ५० अक्षरांपेक्षा जास्त नसावे.");
            if (member.FirstNameEng != null && member.FirstNameEng.Length > 50)
                errors.Add("First Name Eng ५० अक्षरांपेक्षा जास्त नसावे.");
            if (member.LastNameEng != null && member.LastNameEng.Length > 50)
                errors.Add("Last Name Eng ५० अक्षरांपेक्षा जास्त नसावे.");
            if (member.MiddleNameEng != null && member.MiddleNameEng.Length > 50)
                errors.Add("Middle Name Eng ५० अक्षरांपेक्षा जास्त नसावे.");
            if (member.NickName != null && member.NickName.Length > 100)
                errors.Add("उर्फ नाव (NickName) १०० अक्षरांपेक्षा जास्त नसावे.");
            if (member.Address != null && member.Address.Length > 500)
                errors.Add("पत्ता (Address) ५०० अक्षरांपेक्षा जास्त नसावा.");
            if (member.AddressEng != null && member.AddressEng.Length > 500)
                errors.Add("Address Eng ५०० अक्षरांपेक्षा जास्त नसावा.");
            if (member.Village != null && member.Village.Length > 100)
                errors.Add("गाव (Village) १०० अक्षरांपेक्षा जास्त नसावे.");
            if (member.Taluka != null && member.Taluka.Length > 100)
                errors.Add("तालुका (Taluka) १०० अक्षरांपेक्षा जास्त नसावा.");
            if (member.District != null && member.District.Length > 100)
                errors.Add("जिल्हा (District) १०० अक्षरांपेक्षा जास्त नसावा.");
            if (member.MobileNo != null && member.MobileNo.Length > 15)
                errors.Add("मोबाईल नंबर (MobileNo) १५ अक्षरांपेक्षा जास्त नसावा.");
            if (member.AadhaarNo != null && member.AadhaarNo.Length > 12)
                errors.Add("आधार नंबर (AadhaarNo) १२ अंकांपेक्षा जास्त नसावा.");
            if (member.PANNo != null && member.PANNo.Length > 10)
                errors.Add("पॅन नंबर (PANNo) १० अक्षरांपेक्षा जास्त नसावा.");
            if (member.NomineeName != null && member.NomineeName.Length > 150)
                errors.Add("वारसदाराचे नाव (NomineeName) १५० अक्षरांपेक्षा जास्त नसावे.");
            if (member.NomineeNameEng != null && member.NomineeNameEng.Length > 150)
                errors.Add("Nominee Name Eng १५० अक्षरांपेक्षा जास्त नसावे.");
            if (member.NomineeRelation != null && member.NomineeRelation.Length > 50)
                errors.Add("वारसदाराचे नाते (NomineeRelation) ५० अक्षरांपेक्षा जास्त नसावे.");
            if (member.NomineeAddress != null && member.NomineeAddress.Length > 500)
                errors.Add("वारसदाराचा पत्ता (NomineeAddress) ५०० अक्षरांपेक्षा जास्त नसावा.");
            if (member.NomineeGuardianName != null && member.NomineeGuardianName.Length > 150)
                errors.Add("वारसदाराच्या पालकाचे नाव १५० अक्षरांपेक्षा जास्त नसावे.");
            if (member.Occupation != null && member.Occupation.Length > 100)
                errors.Add("व्यवसाय (Occupation) १०० अक्षरांपेक्षा जास्त नसावा.");
            if (member.CasteCategory != null && member.CasteCategory.Length > 50)
                errors.Add("प्रवर्ग (CasteCategory) ५० अक्षरांपेक्षा जास्त नसावा.");
            if (member.Caste != null && member.Caste.Length > 100)
                errors.Add("जात (Caste) १०० अक्षरांपेक्षा जास्त नसावी.");
            if (member.Email != null && member.Email.Length > 150)
                errors.Add("ईमेल (Email) १५० अक्षरांपेक्षा जास्त नसावा.");
            if (member.GuardianName != null && member.GuardianName.Length > 150)
                errors.Add("पालकाचे नाव (GuardianName) १५० अक्षरांपेक्षा जास्त नसावे.");
            if (member.GuardianNameEng != null && member.GuardianNameEng.Length > 150)
                errors.Add("Guardian Name Eng १५० अक्षरांपेक्षा जास्त नसावे.");
            if (member.GuardianRelation != null && member.GuardianRelation.Length > 50)
                errors.Add("पालकाचे नाते (GuardianRelation) ५० अक्षरांपेक्षा जास्त नसावे.");
            if (member.GuardianAadhaarNo != null && member.GuardianAadhaarNo.Length > 12)
                errors.Add("पालकांचा आधार (GuardianAadhaarNo) १२ अंकांपेक्षा जास्त नसावा.");
            if (member.GuardianMobileNo != null && member.GuardianMobileNo.Length > 15)
                errors.Add("पालकांचा मोबाईल (GuardianMobileNo) १५ अक्षरांपेक्षा जास्त नसावा.");
            if (member.GuardianAddress != null && member.GuardianAddress.Length > 500)
                errors.Add("पालकांचा पत्ता (GuardianAddress) ५०० अक्षरांपेक्षा जास्त नसावा.");

            return errors;
        }

        // PUT: api/Members/5
        [HttpPut("{id}")]
        public async Task<IActionResult> PutMember(int id, [FromBody] MemberRequestDto req)
        {
            if (req.MemberID > 0 && id != req.MemberID)
            {
                return BadRequest(new { message = "Member ID mismatch." });
            }
            req.MemberID = id;

            var (userId, username, userBranchId, _, isHeadOfficeAdmin) = GetCurrentUserContext();

            var existingMember = await _context.Members.Include(m => m.Customer).FirstOrDefaultAsync(m => m.MemberID == id);
            if (existingMember == null)
            {
                return NotFound();
            }

            if (existingMember.Customer == null)
            {
                if (existingMember.CustomerID.HasValue && existingMember.CustomerID.Value > 0)
                {
                    existingMember.Customer = await _context.Customers.FirstOrDefaultAsync(c => c.CustomerID == existingMember.CustomerID.Value);
                }
                if (existingMember.Customer == null)
                {
                    return BadRequest(new { message = "या सभासदासाठी लिंक केलेला खातेदार (Customer) सिस्टीममध्ये आढळला नाही. कृपया प्रथम ग्राहक नोंदणी करा." });
                }
            }

            var customer = existingMember.Customer;

            if (!isHeadOfficeAdmin)
            {
                if (existingMember.BranchID != userBranchId || req.BranchID != userBranchId)
                {
                    return StatusCode(403, new { message = "आपण केवळ आपल्या शाखेतील सभासदांची माहिती अद्ययावत करू शकता (Cross-Branch Edit Denied)." });
                }
                req.BranchID = userBranchId;
            }

            // Fill any missing KYC fields from existing customer
            if (string.IsNullOrWhiteSpace(req.FirstName)) req.FirstName = customer.FirstName;
            if (string.IsNullOrWhiteSpace(req.LastName)) req.LastName = customer.LastName;
            if (string.IsNullOrWhiteSpace(req.MobileNo)) req.MobileNo = customer.MobileNo;
            if (string.IsNullOrWhiteSpace(req.AadhaarNo)) req.AadhaarNo = customer.AadhaarNo;
            if (string.IsNullOrWhiteSpace(req.PANNo)) req.PANNo = customer.PANNo;
            if (string.IsNullOrWhiteSpace(req.CIFNo)) req.CIFNo = customer.CIFNo;

            // Validate required fields before saving
            var validationErrors = new List<string>();
            if (string.IsNullOrWhiteSpace(req.FirstName))
                validationErrors.Add("पहिले नाव (FirstName) आवश्यक आहे.");
            if (string.IsNullOrWhiteSpace(req.LastName))
                validationErrors.Add("आडनाव (LastName) आवश्यक आहे.");

            // Sanitize optional fields to null if empty
            req.MobileNo = string.IsNullOrWhiteSpace(req.MobileNo) ? null : req.MobileNo.Trim();
            req.AadhaarNo = string.IsNullOrWhiteSpace(req.AadhaarNo) ? null : req.AadhaarNo.Trim();
            req.PANNo = string.IsNullOrWhiteSpace(req.PANNo) ? null : req.PANNo.Trim().ToUpper();
            req.MemberCode = string.IsNullOrWhiteSpace(req.MemberCode) ? null : req.MemberCode.Trim();

            if (validationErrors.Count > 0)
                return BadRequest(new { message = "आवश्यक माहिती भरा (Required fields missing)", errors = validationErrors });

            var lengthErrors = ValidateCustomerLengths(req);
            if (lengthErrors.Count > 0)
                return BadRequest(new { message = "माहितीची लांबी डेटाबेसच्या मर्यादेपेक्षा जास्त आहे (Field length limit exceeded)", errors = lengthErrors });

            // Duplicate checks for other members
            req.LegacyMemberNo = string.IsNullOrWhiteSpace(req.LegacyMemberNo) ? null : req.LegacyMemberNo.Trim();

            if (!string.IsNullOrWhiteSpace(req.MemberCode))
            {
                bool codeExists = await ShareCleanupHelper.ResolveOrphanMemberCodeConflictAsync(_context, req.MemberCode, excludeMemberId: id);
                if (codeExists)
                {
                    return BadRequest(new { message = $"हा सभासद क्रमांक ({req.MemberCode}) आधीच दुसऱ्या सभासदाकडे नोंदवला आहे." });
                }
            }

            if (!string.IsNullOrWhiteSpace(req.LegacyMemberNo))
            {
                var conflictingMembers = await _context.Members
                    .Include(m => m.Customer)
                    .Where(m => m.MemberID != id && !m.IsDeleted && m.BranchID == existingMember.BranchID && m.LegacyMemberNo == req.LegacyMemberNo)
                    .ToListAsync();

                foreach (var exMem in conflictingMembers)
                {
                    bool hasAnyShareRow = await _context.ShareAccounts.AnyAsync(sa => sa.MemberId == exMem.MemberID);
                    bool exHasActiveShares = hasAnyShareRow && await _context.ShareAccounts.AnyAsync(sa => sa.MemberId == exMem.MemberID && sa.TotalShareCount > 0);
                    bool isOrphanOrClosed = string.Equals(exMem.Status, "Closed", StringComparison.OrdinalIgnoreCase) ||
                                            string.IsNullOrWhiteSpace(exMem.MemberCode) ||
                                            exMem.MemberCode.StartsWith("TEMP", StringComparison.OrdinalIgnoreCase) ||
                                            (hasAnyShareRow && !exHasActiveShares);

                    if (isOrphanOrClosed)
                    {
                        exMem.LegacyMemberNo = null;
                        _context.Members.Update(exMem);
                        await _context.SaveChangesAsync();
                    }
                    else
                    {
                        string legacyName = exMem.Customer != null ? $"{exMem.Customer.FirstName} {exMem.Customer.LastName}".Trim() : "Member";
                        return BadRequest(new { message = $"हा जुना सभासद आयडी ({req.LegacyMemberNo}) आधीच सभासद '{legacyName}' (कोड: {exMem.MemberCode ?? exMem.MemberID.ToString()}) साठी नोंदवला आहे." });
                    }
                }
            }

            // Exclude current customer from duplicate checks
            int curCustId = customer.CustomerID;

            if (!string.IsNullOrWhiteSpace(req.AadhaarNo))
            {
                bool aadhaarExists = await _context.Customers.AnyAsync(c => c.CustomerID != curCustId && c.AadhaarNo == req.AadhaarNo);
                if (aadhaarExists)
                {
                    return BadRequest(new { message = $"हा आधार नंबर ({req.AadhaarNo}) आधीच दुसऱ्या सभासदाकडे नोंदवला आहे." });
                }
            }

            if (!string.IsNullOrWhiteSpace(req.PANNo))
            {
                bool panExists = await _context.Customers.AnyAsync(c => c.CustomerID != curCustId && c.PANNo == req.PANNo);
                if (panExists)
                {
                    return BadRequest(new { message = $"हा पॅन नंबर ({req.PANNo}) आधीच दुसऱ्या सभासदाकडे नोंदवला आहे." });
                }
            }

            if (!string.IsNullOrWhiteSpace(req.MobileNo))
            {
                bool mobileExists = await _context.Customers.AnyAsync(c => c.CustomerID != curCustId && c.MobileNo == req.MobileNo);
                if (mobileExists)
                {
                    return BadRequest(new { message = $"हा मोबाईल नंबर ({req.MobileNo}) आधीच दुसऱ्या सभासदाकडे नोंदवला आहे." });
                }
            }

            // Minor Age Validation
            if (req.BirthDate.HasValue)
            {
                var today = DateTime.Today;
                int age = today.Year - req.BirthDate.Value.Year;
                if (req.BirthDate.Value.Date > today.AddYears(-age)) age--;

                if (age < 18)
                {
                    req.IsMinor = true;
                    if (string.IsNullOrWhiteSpace(req.GuardianName))
                    {
                        return BadRequest(new { message = "सभासदाचे वय १८ वर्षांपेक्षा कमी (अज्ञान) असल्याने पालकाचे नाव (Guardian Name) आवश्यक आहे." });
                    }
                    if (string.IsNullOrWhiteSpace(req.GuardianRelation))
                    {
                        return BadRequest(new { message = "अज्ञान सभासदासाठी पालकाचे नाते (Guardian Relation) निवडणे आवश्यक आहे." });
                    }
                }
                else
                {
                    req.IsMinor = false;
                }
            }

            // Update linked Customer entity
            customer.FirstName = req.FirstName ?? customer.FirstName;
            customer.MiddleName = req.MiddleName ?? customer.MiddleName;
            customer.LastName = req.LastName ?? customer.LastName;
            customer.NickName = req.NickName ?? customer.NickName;
            customer.FirstNameEng = req.FirstNameEng ?? customer.FirstNameEng;
            customer.MiddleNameEng = req.MiddleNameEng ?? customer.MiddleNameEng;
            customer.LastNameEng = req.LastNameEng ?? customer.LastNameEng;
            customer.Address = req.Address ?? customer.Address;
            customer.AddressEng = req.AddressEng ?? customer.AddressEng;
            customer.Village = req.Village ?? customer.Village;
            customer.Taluka = req.Taluka ?? customer.Taluka;
            customer.District = req.District ?? customer.District;
            customer.MobileNo = req.MobileNo;
            customer.AadhaarNo = req.AadhaarNo;
            customer.PANNo = req.PANNo;
            customer.NomineeName = req.NomineeName ?? customer.NomineeName;
            customer.NomineeNameEng = req.NomineeNameEng ?? customer.NomineeNameEng;
            customer.NomineeRelation = req.NomineeRelation ?? customer.NomineeRelation;
            customer.NomineeAddress = req.NomineeAddress ?? customer.NomineeAddress;
            customer.NomineeBirthDate = req.NomineeBirthDate ?? customer.NomineeBirthDate;
            customer.NomineeIsMinor = req.NomineeIsMinor;
            customer.NomineeGuardianName = req.NomineeGuardianName ?? customer.NomineeGuardianName;
            customer.PhotoPath = req.PhotoPath ?? customer.PhotoPath;
            customer.SignaturePath = req.SignaturePath ?? customer.SignaturePath;
            customer.AadhaarDocPath = req.AadhaarDocPath ?? customer.AadhaarDocPath;
            customer.PanDocPath = req.PanDocPath ?? customer.PanDocPath;
            customer.Gender = req.Gender ?? customer.Gender;
            customer.BirthDate = req.BirthDate ?? customer.BirthDate;
            customer.Occupation = req.Occupation ?? customer.Occupation;
            customer.CasteCategory = req.CasteCategory ?? customer.CasteCategory;
            customer.Caste = req.Caste ?? customer.Caste;
            customer.Email = req.Email ?? customer.Email;
            customer.IsMinor = req.IsMinor;
            customer.GuardianName = req.GuardianName ?? customer.GuardianName;
            customer.GuardianNameEng = req.GuardianNameEng ?? customer.GuardianNameEng;
            customer.GuardianRelation = req.GuardianRelation ?? customer.GuardianRelation;
            customer.GuardianAadhaarNo = req.GuardianAadhaarNo ?? customer.GuardianAadhaarNo;
            customer.GuardianMobileNo = req.GuardianMobileNo ?? customer.GuardianMobileNo;
            customer.GuardianAddress = req.GuardianAddress ?? customer.GuardianAddress;
            customer.EmployerId = req.EmployerId ?? customer.EmployerId;
            customer.UpdatedBy = userId;
            customer.UpdatedOn = DateTime.Now;

            if (!string.IsNullOrWhiteSpace(req.CIFNo) && req.CIFNo != customer.CIFNo)
            {
                bool cifExists = await _context.Customers.IgnoreQueryFilters().AnyAsync(c => c.CustomerID != curCustId && c.CIFNo == req.CIFNo);
                if (cifExists)
                {
                    return BadRequest(new { message = $"हा CIF क्रमांक ({req.CIFNo}) आधीच दुसऱ्या सभासदाकडे नोंदवला आहे." });
                }
                customer.CIFNo = req.CIFNo.Trim();
            }

            // Update Member database entity
            existingMember.BranchID = req.BranchID;
            existingMember.LegacyMemberNo = req.LegacyMemberNo;
            existingMember.JoiningDate = req.JoiningDate;
            existingMember.Status = req.Status;
            existingMember.MembershipType = string.IsNullOrWhiteSpace(req.MembershipType) ? "Regular" : req.MembershipType.Trim();
            existingMember.UpdatedBy = userId;
            existingMember.UpdatedOn = DateTime.Now;

            try
            {
                await _context.SaveChangesAsync();
                InvalidateCustomerCache();
                await LogAuditAsync("MEMBER_UPDATE", id.ToString(), $"सभासद माहिती अद्ययावत केली: {customer.FirstName} {customer.LastName}, CIF: {customer.CIFNo}");
            }
            catch (DbUpdateConcurrencyException)
            {
                if (!MemberExists(id))
                {
                    return NotFound();
                }
                else
                {
                    throw;
                }
            }
            catch (DbUpdateException ex)
            {
                string detailedError = ex.InnerException?.Message ?? ex.Message;
                if (detailedError.Contains("IX_Customers_AadhaarNo") || detailedError.Contains("AadhaarNo"))
                {
                    return BadRequest(new { message = "हा आधार नंबर आधीच दुसऱ्या सभासदाकडे नोंदवला आहे." });
                }
                if (detailedError.Contains("IX_Customers_PANNo") || detailedError.Contains("PANNo"))
                {
                    return BadRequest(new { message = "हा पॅन नंबर आधीच दुसऱ्या सभासदाकडे नोंदवला आहे." });
                }
                if (detailedError.Contains("IX_Customers_CIFNo") || detailedError.Contains("CIFNo"))
                {
                    return BadRequest(new { message = "हा CIF क्रमांक आधीच दुसऱ्या सभासदाकडे नोंदवला आहे." });
                }
                if (detailedError.Contains("truncated") || detailedError.Contains("String or binary data"))
                {
                    return BadRequest(new { message = "माहितीची लांबी डेटाबेसच्या मर्यादेपेक्षा जास्त आहे (Data truncation error).", error = "कृपया प्रविष्ट केलेल्या मजकुराची लांबी तपासा." });
                }
                return BadRequest(new { message = "खातेदार अपडेट करताना त्रुटी आली: " + detailedError });
            }

            return Ok(MemberResponseDto.FromMember(existingMember));
        }

        // POST: api/Members
        [HttpPost]
        public async Task<ActionResult<MemberResponseDto>> PostMember([FromBody] MemberRequestDto req)
        {
            var (userId, username, userBranchId, _, isHeadOfficeAdmin) = GetCurrentUserContext();

            if (!isHeadOfficeAdmin)
            {
                req.BranchID = userBranchId;
            }

            req.BranchID = req.BranchID > 0 ? req.BranchID : (userBranchId > 0 ? userBranchId : 1);

            Customer? customer = null;
            if (req.CustomerID.HasValue && req.CustomerID.Value > 0)
            {
                customer = await _context.Customers.FirstOrDefaultAsync(c => c.CustomerID == req.CustomerID.Value);
                if (customer == null)
                {
                    return BadRequest(new { message = $"दिलेला खातेदार आयडी ({req.CustomerID}) आढळला नाही." });
                }

                var existingMembersForCust = await _context.Members
                    .Where(m => m.CustomerID == customer.CustomerID)
                    .ToListAsync();
                foreach (var exMem in existingMembersForCust)
                {
                    bool existingHasActiveShares = await _context.ShareAccounts
                        .AnyAsync(sa => sa.MemberId == exMem.MemberID && sa.TotalShareCount > 0);
                    if (!exMem.IsDeleted && existingHasActiveShares)
                    {
                        return BadRequest(new { message = $"हा खातेदार ({customer.FirstName} {customer.LastName}) आधीच सभासद कोड '{exMem.MemberCode ?? exMem.MemberID.ToString()}' ला जोडलेला आहे." });
                    }

                    // Self-heal stale 0-share or soft-deleted orphan Member row so genuine member registration is never blocked
                    await ShareCleanupHelper.PurgeZeroShareAccountAndOrphanMemberAsync(
                        _context,
                        shareAccountId: null,
                        memberId: exMem.MemberID,
                        reseedIdentities: false);
                }

                // Auto-fill KYC fields from customer if omitted in member payload
                if (string.IsNullOrWhiteSpace(req.FirstName)) req.FirstName = customer.FirstName;
                if (string.IsNullOrWhiteSpace(req.LastName)) req.LastName = customer.LastName;
                if (string.IsNullOrWhiteSpace(req.MiddleName)) req.MiddleName = customer.MiddleName;
                if (string.IsNullOrWhiteSpace(req.MobileNo)) req.MobileNo = customer.MobileNo;
                if (string.IsNullOrWhiteSpace(req.AadhaarNo)) req.AadhaarNo = customer.AadhaarNo;
                if (string.IsNullOrWhiteSpace(req.PANNo)) req.PANNo = customer.PANNo;
                if (string.IsNullOrWhiteSpace(req.CIFNo)) req.CIFNo = customer.CIFNo;
                if (string.IsNullOrWhiteSpace(req.Address)) req.Address = customer.Address;
                if (string.IsNullOrWhiteSpace(req.Village)) req.Village = customer.Village;
            }

            // Validate required fields before saving
            var validationErrors = new List<string>();
            if (string.IsNullOrWhiteSpace(req.FirstName))
                validationErrors.Add("पहिले नाव (FirstName) आवश्यक आहे.");
            if (string.IsNullOrWhiteSpace(req.LastName))
                validationErrors.Add("आडनाव (LastName) आवश्यक आहे.");

            // Sanitize optional fields to null if empty
            req.MobileNo = string.IsNullOrWhiteSpace(req.MobileNo) ? null : req.MobileNo.Trim();
            req.AadhaarNo = string.IsNullOrWhiteSpace(req.AadhaarNo) ? null : req.AadhaarNo.Trim();
            req.PANNo = string.IsNullOrWhiteSpace(req.PANNo) ? null : req.PANNo.Trim().ToUpper();
            req.MemberCode = string.IsNullOrWhiteSpace(req.MemberCode) ? null : req.MemberCode.Trim();

            if (validationErrors.Count > 0)
                return BadRequest(new { message = "आवश्यक माहिती भरा (Required fields missing)", errors = validationErrors });

            var lengthErrors = ValidateCustomerLengths(req);
            if (lengthErrors.Count > 0)
                return BadRequest(new { message = "माहितीची लांबी डेटाबेसच्या मर्यादेपेक्षा जास्त आहे (Field length limit exceeded)", errors = lengthErrors });

            // Duplicate checks for Member
            req.LegacyMemberNo = string.IsNullOrWhiteSpace(req.LegacyMemberNo) ? null : req.LegacyMemberNo.Trim();

            if (!string.IsNullOrWhiteSpace(req.MemberCode))
            {
                bool codeExists = await ShareCleanupHelper.ResolveOrphanMemberCodeConflictAsync(_context, req.MemberCode, excludeMemberId: 0);
                if (codeExists)
                {
                    return BadRequest(new { message = $"हा सभासद क्रमांक ({req.MemberCode}) आधीच दुसऱ्या सभासदाकडे नोंदवला आहे." });
                }
            }

            if (!string.IsNullOrWhiteSpace(req.LegacyMemberNo))
            {
                int effectiveReqBranchId = isHeadOfficeAdmin ? (req.BranchID > 0 ? req.BranchID : userBranchId) : userBranchId;
                var conflictingMembers = await _context.Members
                    .Include(m => m.Customer)
                    .Where(m => !m.IsDeleted && m.BranchID == effectiveReqBranchId && m.LegacyMemberNo == req.LegacyMemberNo && (customer == null || m.CustomerID != customer.CustomerID))
                    .ToListAsync();

                foreach (var exMem in conflictingMembers)
                {
                    bool hasAnyShareRow = await _context.ShareAccounts.AnyAsync(sa => sa.MemberId == exMem.MemberID);
                    bool exHasActiveShares = hasAnyShareRow && await _context.ShareAccounts.AnyAsync(sa => sa.MemberId == exMem.MemberID && sa.TotalShareCount > 0);
                    bool isOrphanOrClosed = string.Equals(exMem.Status, "Closed", StringComparison.OrdinalIgnoreCase) ||
                                            string.IsNullOrWhiteSpace(exMem.MemberCode) ||
                                            exMem.MemberCode.StartsWith("TEMP", StringComparison.OrdinalIgnoreCase) ||
                                            (hasAnyShareRow && !exHasActiveShares);

                    if (isOrphanOrClosed)
                    {
                        exMem.LegacyMemberNo = null;
                        _context.Members.Update(exMem);
                        await _context.SaveChangesAsync();
                    }
                    else
                    {
                        string legacyName = exMem.Customer != null ? $"{exMem.Customer.FirstName} {exMem.Customer.LastName}".Trim() : "Member";
                        return BadRequest(new { message = $"हा जुना सभासद आयडी ({req.LegacyMemberNo}) आधीच सभासद '{legacyName}' (कोड: {exMem.MemberCode ?? exMem.MemberID.ToString()}) साठी नोंदवला आहे." });
                    }
                }
            }

            int currentCustId = customer?.CustomerID ?? 0;

            if (!string.IsNullOrWhiteSpace(req.AadhaarNo))
            {
                bool aadhaarExists = await _context.Customers.AnyAsync(c => c.CustomerID != currentCustId && c.AadhaarNo == req.AadhaarNo);
                if (aadhaarExists)
                {
                    return BadRequest(new { message = $"हा आधार नंबर ({req.AadhaarNo}) आधीच दुसऱ्या सभासदाकडे नोंदवला आहे." });
                }
            }

            if (!string.IsNullOrWhiteSpace(req.PANNo))
            {
                bool panExists = await _context.Customers.AnyAsync(c => c.CustomerID != currentCustId && c.PANNo == req.PANNo);
                if (panExists)
                {
                    return BadRequest(new { message = $"हा पॅन नंबर ({req.PANNo}) आधीच दुसऱ्या सभासदाकडे नोंदवला आहे." });
                }
            }

            if (!string.IsNullOrWhiteSpace(req.MobileNo))
            {
                bool mobileExists = await _context.Customers.AnyAsync(c => c.CustomerID != currentCustId && c.MobileNo == req.MobileNo);
                if (mobileExists)
                {
                    return BadRequest(new { message = $"हा मोबाईल नंबर ({req.MobileNo}) आधीच दुसऱ्या सभासदाकडे नोंदवला आहे." });
                }
            }

            // Minor Age Validation
            if (req.BirthDate.HasValue)
            {
                var today = DateTime.Today;
                int age = today.Year - req.BirthDate.Value.Year;
                if (req.BirthDate.Value.Date > today.AddYears(-age)) age--;

                if (age < 18)
                {
                    req.IsMinor = true;
                    if (string.IsNullOrWhiteSpace(req.GuardianName))
                    {
                        return BadRequest(new { message = "सभासदाचे वय १८ वर्षांपेक्षा कमी (अज्ञान) असल्याने पालकाचे नाव (Guardian Name) आवश्यक आहे." });
                    }
                    if (string.IsNullOrWhiteSpace(req.GuardianRelation))
                    {
                        return BadRequest(new { message = "अज्ञान सभासदासाठी पालकाचे नाते (Guardian Relation) निवडणे आवश्यक आहे." });
                    }
                }
                else
                {
                    req.IsMinor = false;
                }
            }

            if (customer == null)
            {
                return BadRequest(new { message = "सभासद नोंदणीसाठी प्रथम खातेदार निवडणे बंधनकारक आहे. नवीन खातेदार फक्त 'ग्राहक / खातेदार नोंदणी मास्टर' फॉर्ममधूनच नोंदवता येतो." });
            }

            var resolvedShareScheme = await Helpers.ShareLedgerHelper.GetActiveShareSchemeAsync(_context, req.ShareSchemeId, req.MembershipType);
            string resolvedMembershipType = !string.IsNullOrWhiteSpace(req.MembershipType)
                ? req.MembershipType.Trim()
                : (!string.IsNullOrWhiteSpace(resolvedShareScheme?.MemberType) ? resolvedShareScheme!.MemberType.Trim() : "Regular");

            int numShares = req.NumberOfShares.HasValue && req.NumberOfShares.Value > 0 ? req.NumberOfShares.Value : 0;

            // Strictly enforce: Official MemberCode (MEMxxxx) is assigned ONLY when actual shares are being allotted (numShares > 0)
            string? resolvedMemberCode = null;
            if (numShares > 0)
            {
                resolvedMemberCode = !string.IsNullOrWhiteSpace(req.MemberCode)
                    ? req.MemberCode.Trim()
                    : await ShareCleanupHelper.GenerateSafeNextMemberCodeAsync(_context, autoHealOrphanConflicts: true);
            }

            var member = new Member
            {
                CustomerID = customer.CustomerID,
                BranchID = req.BranchID,
                MemberCode = resolvedMemberCode,
                JoiningDate = req.JoiningDate == default ? DateTime.Today : req.JoiningDate,
                Status = string.IsNullOrWhiteSpace(req.Status) ? "Active" : req.Status.Trim(),
                MembershipType = resolvedMembershipType,
                LegacyMemberNo = numShares > 0 ? req.LegacyMemberNo : null,
                CreatedBy = userId,
                CreatedOn = DateTime.Now,
                IsDeleted = false
            };

            string? generatedVoucherNo = null;
            int savedNumShares = 0;
            decimal savedTotalAmount = 0;
            string? savedCertNo = null;
            int? savedVoucherId = null;

            Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction? dbTransaction = _context.Database.IsRelational()
                ? await _context.Database.BeginTransactionAsync()
                : null;
            try
            {
                _context.Members.Add(member);
                await _context.SaveChangesAsync();

                // --- Integrated Share Allotment + Fee Posting (Dynamic ShareScheme SSOT) ---
                decimal defaultSchemeFaceVal = (resolvedShareScheme != null && resolvedShareScheme.ShareFaceValue > 0m)
                    ? resolvedShareScheme.ShareFaceValue
                    : 100M;
                decimal faceVal = req.ShareFaceValue.HasValue && req.ShareFaceValue.Value > 0
                    ? req.ShareFaceValue.Value
                    : defaultSchemeFaceVal;
                decimal shareCapitalAmount = numShares * faceVal;
                decimal admissionFee = req.AdmissionFee.HasValue && req.AdmissionFee.Value > 0 ? req.AdmissionFee.Value : 0;
                decimal buildingFund = req.BuildingFund.HasValue && req.BuildingFund.Value > 0 ? req.BuildingFund.Value : 0;
                decimal totalAmount = shareCapitalAmount + admissionFee + buildingFund;

                savedNumShares = numShares;
                savedTotalAmount = totalAmount;

                DateTime allotDate = req.AllotmentDate?.Date ?? member.JoiningDate.Date;
                if (allotDate == default) allotDate = DateTime.Today;

                ShareAccount? shareAccount = null;
                ShareCertificate? shareCert = null;
                ShareTransaction? shareTxn = null;

                if (numShares > 0)
                {
                    // 1. Create ShareAccount using standardized SA-{MemberCode} format
                    string uniqueShareAccNo = await ShareCleanupHelper.GenerateUniqueShareAccountNoAsync(_context, member.MemberCode, member.MemberID);
                    shareAccount = new ShareAccount
                    {
                        MemberId = member.MemberID,
                        CustomerID = member.CustomerID ?? customer.CustomerID,
                        AccountNo = uniqueShareAccNo,
                        TotalShareCount = numShares,
                        TotalShareAmount = shareCapitalAmount,
                        Status = "Active"
                    };
                    _context.ShareAccounts.Add(shareAccount);
                    await _context.SaveChangesAsync();

                    // 2. Create ShareCertificate
                    int maxShareNo = await _context.ShareCertificates.MaxAsync(c => (int?)c.ToShareNo) ?? 0;
                    long startShareNo = maxShareNo + 1;
                    long endShareNo = startShareNo + numShares - 1;
                    int certCount = await _context.ShareCertificates.CountAsync() + 1;
                    string certNo = $"CERT-{DateTime.Today.Year}-{certCount:D5}";

                    shareCert = new ShareCertificate
                    {
                        ShareAccountId = shareAccount.ShareAccountId,
                        CustomerID = member.CustomerID ?? customer.CustomerID,
                        CertificateNo = certNo,
                        FromShareNo = startShareNo,
                        ToShareNo = endShareNo,
                        NumberOfShares = numShares,
                        FaceValue = faceVal,
                        Status = "PendingApproval", // 🌟 CBS Maker-Checker: Becomes Active on Voucher Passing!
                        IssueDate = allotDate,
                        CreatedDate = DateTime.Now
                    };
                    _context.ShareCertificates.Add(shareCert);
                    await _context.SaveChangesAsync();
                    savedCertNo = certNo;

                    // 3. Create ShareTransaction
                    shareTxn = new ShareTransaction
                    {
                        ShareAccountId = shareAccount.ShareAccountId,
                        TransactionDate = allotDate,
                        TransactionType = "Allotment",
                        NumberOfShares = numShares,
                        Amount = shareCapitalAmount,
                        Narration = $"भाग भांडवल वाटप : {numShares} शेअर्स. {member.MemberCode} (Cert: {certNo})",
                        CustomerID = member.CustomerID ?? customer.CustomerID
                    };
                    _context.ShareTransactions.Add(shareTxn);
                    await _context.SaveChangesAsync();
                }

                if (totalAmount > 0)
                {
                    int debitLedgerId;
                    string pMode = string.IsNullOrWhiteSpace(req.PaymentMode) ? "Cash" : req.PaymentMode.Trim();

                    if (Helpers.BankLedgerHelper.IsBankPaymentMode(pMode))
                    {
                        var bankCheck = await Helpers.BankLedgerHelper.ValidateBankLedgerAsync(_context, req.BankLedgerId);
                        if (!bankCheck.IsValid)
                        {
                            if (dbTransaction != null) await dbTransaction.RollbackAsync();
                            return BadRequest(new { message = bankCheck.ErrorMessage });
                        }
                        debitLedgerId = bankCheck.LedgerId;
                    }
                    else if (pMode.Equals("Transfer", StringComparison.OrdinalIgnoreCase))
                    {
                        if (!req.SavingAccountId.HasValue || req.SavingAccountId.Value <= 0)
                        {
                            if (dbTransaction != null) await dbTransaction.RollbackAsync();
                            return BadRequest(new { message = "बचत खात्यातून वर्ग करण्यासाठी बचत खाते निवडणे आवश्यक आहे." });
                        }

                        var savingAcc = await _context.SavingAccountMasters.FirstOrDefaultAsync(s => s.SavingAccountID == req.SavingAccountId.Value);
                        if (savingAcc == null || savingAcc.CustomerID != customer.CustomerID)
                        {
                            if (dbTransaction != null) await dbTransaction.RollbackAsync();
                            return BadRequest(new { message = "निवडलेले बचत खाते अमान्य आहे किंवा या खातेदाराचे नाही." });
                        }

                        if (savingAcc.Status == "Closed" || savingAcc.Status == "Frozen")
                        {
                            if (dbTransaction != null) await dbTransaction.RollbackAsync();
                            return BadRequest(new { message = $"बचत खाते {savingAcc.Status} असल्याने यातून हस्तांतरण करता येणार नाही." });
                        }

                        var (availBal, effectiveMinBal) = await Helpers.SavingLedgerHelper.ResolveAvailableBalanceAsync(_context, savingAcc);
                        if (availBal < totalAmount)
                        {
                            if (dbTransaction != null) await dbTransaction.RollbackAsync();
                            return BadRequest(new { message = $"बचत खात्यामध्ये अपुरी शिल्लक आहे. (किमान शिल्लक ₹{effectiveMinBal:N2} वगळता उपलब्ध: ₹{availBal:N2}, आवश्यक: ₹{totalAmount:N2})" });
                        }

                        // Deduct from saving account
                        savingAcc.CurrentBalance -= totalAmount;
                        _context.Entry(savingAcc).State = EntityState.Modified;

                        // Add SavingTransaction
                        string savingNarr = numShares > 0
                            ? $"सभासद नोंदणी व भाग वाटप ({numShares} शेअर्स) - {member.MemberCode ?? ("M-" + member.MemberID)}"
                            : $"सभासद प्रवेश शुल्क (Admission Fee) - {member.MemberCode ?? ("M-" + member.MemberID)}";

                        var savingTxn = new SavingTransaction
                        {
                            SavingAccountID = savingAcc.SavingAccountID,
                            CustomerID = savingAcc.CustomerID,
                            BranchID = member.BranchID > 0 ? member.BranchID : savingAcc.BranchID,
                            TransactionDate = allotDate,
                            TransactionType = "Withdrawal",
                            PaymentMode = "Transfer",
                            Amount = totalAmount,
                            BalanceAfterTxn = savingAcc.CurrentBalance,
                            Narration = savingNarr,
                            CreatedBy = userId,
                            CreatedOn = DateTime.Now
                        };
                        _context.SavingTransactions.Add(savingTxn);

                        debitLedgerId = await Helpers.SavingLedgerHelper.ResolveSavingLiabilityLedgerIdAsync(_context, savingAcc);
                    }
                    else
                    {
                        // Cash
                        debitLedgerId = await Helpers.CashLedgerHelper.GetCashLedgerIdAsync(_context, member.BranchID, "SHARE");
                    }

                    int custId = customer.CustomerID;
                    var voucherDetailsList = new List<VoucherDetail>
                    {
                        new VoucherDetail
                        {
                            LedgerID = debitLedgerId,
                            DrCr = "Dr",
                            Amount = totalAmount,
                            MemberID = member.MemberID,
                            CustomerID = custId
                        }
                    };

                    if (shareCapitalAmount > 0)
                    {
                        var shareCapitalLedger = await Helpers.ShareLedgerHelper.GetShareCapitalLedgerAsync(_context, resolvedShareScheme?.ShareSchemeId);
                        voucherDetailsList.Add(new VoucherDetail
                        {
                            LedgerID = shareCapitalLedger.LedgerID,
                            DrCr = "Cr",
                            Amount = shareCapitalAmount,
                            MemberID = member.MemberID,
                            CustomerID = custId
                        });
                    }

                    if (admissionFee > 0)
                    {
                        var entranceFeeLedger = await Helpers.ShareLedgerHelper.GetEntranceFeeLedgerAsync(_context, resolvedShareScheme?.ShareSchemeId);
                        voucherDetailsList.Add(new VoucherDetail
                        {
                            LedgerID = entranceFeeLedger.LedgerID,
                            DrCr = "Cr",
                            Amount = admissionFee,
                            MemberID = member.MemberID,
                            CustomerID = custId
                        });
                    }

                    if (buildingFund > 0)
                    {
                        var buildingFundLedger = await Helpers.ShareLedgerHelper.GetBuildingFundLedgerAsync(_context, resolvedShareScheme?.ShareSchemeId);
                        voucherDetailsList.Add(new VoucherDetail
                        {
                            LedgerID = buildingFundLedger.LedgerID,
                            DrCr = "Cr",
                            Amount = buildingFund,
                            MemberID = member.MemberID,
                            CustomerID = custId
                        });
                    }

                    // VoucherNo sequence generated via VoucherNumberHelper

                    string vchPrefix = numShares > 0 ? "VCH-SHR" : "VCH-ADM";
                    string vchNarration = numShares > 0
                        ? $"सभासद नोंदणी व भाग वाटप ({numShares} शेअर्स) - {customer.FirstName} {customer.LastName} ({member.MemberCode ?? ("M-" + member.MemberID)}). {pMode}"
                        : $"सभासद प्रवेश शुल्क पावती (Admission Fee) - {customer.FirstName} {customer.LastName} ({member.MemberCode ?? ("M-" + member.MemberID)}). {pMode}";

                    var voucher = new Voucher
                    {
                        BranchID = member.BranchID,
                        VoucherNo = await Helpers.VoucherNumberHelper.NextVoucherNoAsync(_context, $"{vchPrefix}-{allotDate:yyyyMMdd}-", 4),
                        VoucherDate = allotDate,
                        ScrollNo = null, // 🌟 CBS Maker-Checker: Scroll is only assigned upon Checker passing!
                        VoucherType = pMode.Equals("Transfer", StringComparison.OrdinalIgnoreCase) ? "Journal" : "Receipt",
                        TotalAmount = totalAmount,
                        Narration = vchNarration,
                        Status = "Pending", // 🌟 CBS Maker-Checker: Pending Voucher Passing Queue
                        CreatedBy = userId,
                        ApprovedBy = null,
                        ApprovedOn = null,
                        VoucherDetails = voucherDetailsList.Select((d, idx) => {
                            d.MemberID = null;
                            bool keepCustomer = (idx == 0 && pMode.Equals("Transfer", StringComparison.OrdinalIgnoreCase)) ||
                                                (idx == 1 && (shareCapitalAmount > 0 || admissionFee > 0));
                            d.CustomerID = keepCustomer ? custId : null;
                            return d;
                        }).ToList()
                    };
                    _context.Vouchers.Add(voucher);
                    await _context.SaveChangesAsync();

                    if (shareTxn != null)
                    {
                        shareTxn.VoucherId = voucher.VoucherID;
                    }

                    generatedVoucherNo = voucher.VoucherNo;
                    foreach (var st in _context.SavingTransactions.Local.Where(x => string.IsNullOrEmpty(x.VoucherNo)))
                    {
                        st.VoucherNo = voucher.VoucherNo;
                    }
                    await _context.SaveChangesAsync();
                    savedVoucherId = voucher.VoucherID;
                }

                if (dbTransaction != null) await dbTransaction.CommitAsync();

                member.Customer = customer;
                await LogAuditAsync("MEMBER_CREATE", member.MemberID.ToString(), $"नवीन सभासद नोंदणी: {customer.FirstName} {customer.LastName}, CIF: {customer.CIFNo}" + (!string.IsNullOrEmpty(generatedVoucherNo) ? $", पावती व्हाऊचर (Pending): {generatedVoucherNo}" : ""));
            }
            catch (DbUpdateException ex)
            {
                if (dbTransaction != null) await dbTransaction.RollbackAsync();
                string detailedError = ex.InnerException?.Message ?? ex.Message;
                if (detailedError.Contains("IX_Members_MemberCode"))
                {
                    return BadRequest(new { message = "हा सभासद नंबर (MemberCode) आधीच दुसऱ्या सभासदाकडे नोंदवला आहे." });
                }
                if (detailedError.Contains("truncated") || detailedError.Contains("String or binary data"))
                {
                    return BadRequest(new { message = "माहितीची लांबी डेटाबेसच्या मर्यादेपेक्षा जास्त आहे (Data truncation error).", error = detailedError });
                }
                return BadRequest(new { message = "सभासद सेव्ह करताना त्रुटी आली: " + detailedError });
            }
            catch (Exception ex)
            {
                if (dbTransaction != null) await dbTransaction.RollbackAsync();
                return StatusCode(500, new { message = "सभासद नोंदणी करताना अनपेक्षित त्रुटी आली: " + (ex.InnerException?.Message ?? ex.Message) });
            }
            finally
            {
                if (dbTransaction != null) await dbTransaction.DisposeAsync();
            }

            InvalidateCustomerCache();
            var responseDto = MemberResponseDto.FromMember(member);
            responseDto.GeneratedVoucherNo = generatedVoucherNo;
            responseDto.GeneratedVoucherId = savedVoucherId;
            responseDto.VoucherStatus = "Pending";
            responseDto.TotalAmountPaid = savedTotalAmount;
            responseDto.NumberOfSharesAllotted = savedNumShares;
            responseDto.CertificateNo = savedCertNo;

            return CreatedAtAction("GetMember", new { id = member.MemberID }, responseDto);
        }

        // DELETE: api/Members/5
        [HttpDelete("{id}")]
        public async Task<IActionResult> DeleteMember(int id)
        {
            var (userId, username, userBranchId, userRole, isHeadOfficeAdmin) = GetCurrentUserContext();
            var member = await _context.Members.Include(m => m.Customer).FirstOrDefaultAsync(m => m.MemberID == id);
            if (member == null)
            {
                return NotFound();
            }

            if (!isHeadOfficeAdmin && member.BranchID != userBranchId)
            {
                return StatusCode(403, new { message = "आपण केवळ आपल्या शाखेतील सभासद बंद किंवा डिलीट करू शकता (Cross-Branch Deletion Denied)." });
            }

            int? mCustId = member.CustomerID;
            string memberCode = member.MemberCode ?? $"M-{id}";
            string memberName = member.Customer != null ? $"{member.Customer.FirstName} {member.Customer.LastName}".Trim() : "Member";
            string cifNo = member.Customer?.CIFNo ?? "";

            // 1. Discover ShareAccounts, ShareTransactions & linked Member Registration / Share / Admission Vouchers
            var shareAccounts = await _context.ShareAccounts
                .Where(s => s.MemberId == id)
                .ToListAsync();
            var shareAccountIds = shareAccounts.Select(s => s.ShareAccountId).ToList();

            var shareTxns = shareAccountIds.Count > 0
                ? await _context.ShareTransactions
                    .Where(st => shareAccountIds.Contains(st.ShareAccountId))
                    .ToListAsync()
                : new List<ShareTransaction>();

            var shareTxnVoucherIds = shareTxns
                .Where(st => st.VoucherId.HasValue && st.VoucherId.Value > 0)
                .Select(st => st.VoucherId!.Value)
                .Distinct()
                .ToList();

            string? memberCodeToken = !string.IsNullOrWhiteSpace(member.MemberCode) ? $"({member.MemberCode.Trim()})" : null;
            string memberIdToken = $"(M-{id})";

            var candidateShareOrAdmVouchers = await _context.Vouchers
                .Include(v => v.VoucherDetails)
                .Where(v =>
                    (shareTxnVoucherIds.Contains(v.VoucherID)) ||
                    (v.VoucherNo != null &&
                     (v.VoucherNo.StartsWith("VCH-SHR-") || v.VoucherNo.StartsWith("VCH-ADM-")) &&
                     ((v.Narration != null && ((memberCodeToken != null && v.Narration.Contains(memberCodeToken)) || v.Narration.Contains(memberIdToken))) ||
                      (v.VoucherNo.StartsWith("VCH-ADM-") && mCustId != null && v.VoucherDetails.Any(d => d.CustomerID == mCustId)))))
                .ToListAsync();

            var linkedMemberVouchers = candidateShareOrAdmVouchers
                .GroupBy(v => v.VoucherID)
                .Select(g => g.First())
                .ToList();

            // 2. CBS Maker-Checker / Day-End safety: NEVER silently delete Approved/Passed vouchers
            var approvedMemberVouchers = linkedMemberVouchers
                .Where(v => string.Equals(v.Status, "Approved", StringComparison.OrdinalIgnoreCase))
                .ToList();

            if (approvedMemberVouchers.Any())
            {
                string approvedVoucherNos = string.Join(", ", approvedMemberVouchers
                    .Select(v => string.IsNullOrWhiteSpace(v.VoucherNo) ? $"ID-{v.VoucherID}" : v.VoucherNo!.Trim())
                    .Distinct());

                return BadRequest(new
                {
                    message = $"या सभासदाचे व्हाउचर ({approvedVoucherNos}) आधीच मंजूर (Approved) आहे. कृपया प्रथम 'व्हाउचर पासिंग' मधून ते व्हाउचर 'अन-पास (Unpass)' करा, त्यानंतरच सभासद डिलीट करा."
                });
            }

            var pendingMemberVouchers = linkedMemberVouchers
                .Where(v => !string.Equals(v.Status, "Approved", StringComparison.OrdinalIgnoreCase))
                .ToList();
            var pendingVoucherIdSet = pendingMemberVouchers.Select(v => v.VoucherID).ToHashSet();

            bool IsCoveredByPendingVoucher(ShareTransaction st)
            {
                if (st.VoucherId.HasValue && pendingVoucherIdSet.Contains(st.VoucherId.Value))
                {
                    return true;
                }

                // Legacy unlinked VCH-SHR-* allotment fallback (where ShareTransaction.VoucherId was null)
                if (!st.VoucherId.HasValue &&
                    string.Equals(st.TransactionType, "Allotment", StringComparison.OrdinalIgnoreCase) &&
                    pendingMemberVouchers.Any(v =>
                        !string.IsNullOrWhiteSpace(v.VoucherNo) &&
                        v.VoucherNo!.StartsWith("VCH-SHR-", StringComparison.OrdinalIgnoreCase) &&
                        v.VoucherDate.Date == st.TransactionDate.Date))
                {
                    return true;
                }

                return false;
            }

            bool hasNonPendingShareTxns = shareTxns.Any(st => !IsCoveredByPendingVoucher(st));
            bool hasUnexplainedActiveShares = false;
            foreach (var sa in shareAccounts)
            {
                int coveredAddedShares = shareTxns
                    .Where(st => st.ShareAccountId == sa.ShareAccountId &&
                                 IsCoveredByPendingVoucher(st) &&
                                 (string.Equals(st.TransactionType, "Allotment", StringComparison.OrdinalIgnoreCase) ||
                                  string.Equals(st.TransactionType, "Purchase", StringComparison.OrdinalIgnoreCase)))
                    .Sum(st => st.NumberOfShares);

                if (sa.TotalShareCount > coveredAddedShares ||
                    (sa.TotalShareCount == 0 && sa.TotalShareAmount > 0 && coveredAddedShares == 0))
                {
                    hasUnexplainedActiveShares = true;
                    break;
                }
            }

            bool hasShareDividends = shareAccountIds.Count > 0 &&
                await _context.DividendDistributions.AnyAsync(d => shareAccountIds.Contains(d.ShareAccountId));

            // 3. Member-bound & Loan/Legal dependency checks (Customer-First safe: Customer's independent Saving/FD/RD/Pigmy deposits stay intact!)
            bool hasActiveLoans = await _context.LoanAccounts.AnyAsync(l => (l.MemberID == id || (mCustId != null && (l.CustomerID == mCustId || l.CoCustomerID == mCustId || l.CoCustomer2ID == mCustId || l.Guarantor1CustomerID == mCustId || l.Guarantor2CustomerID == mCustId))) && l.Status != "Closed");
            bool hasActiveLockers = await _context.LockerAllotments.AnyAsync(l => l.MemberID == id && l.Status == "Allotted");
            bool isCommitteeMember = await _context.CommitteeMembers.AnyAsync(c => c.MemberID == id && c.Status == "Active");
            bool hasActiveLegalCases = await _context.Sec101CaseMasters.AnyAsync(c =>
                (c.MemberId == id || (mCustId != null && c.CustomerId == mCustId)) &&
                c.Status != "CLOSED_RECOVERED" && c.Status != "DISMISSED" && c.Status != "WITHDRAWN");
            bool hasPendingLoanApps = await _context.LoanApplications.AnyAsync(a => mCustId != null && (a.CustomerID == mCustId || a.CoCustomerID == mCustId || a.CoCustomer2ID == mCustId || a.Guarantor1CustomerID == mCustId || a.Guarantor2CustomerID == mCustId) && !_context.LoanAccounts.Any(l => l.LoanAccountNo == a.LoanAccountNo));
            bool hasActiveJointMembers = await _context.JointMembers.AnyAsync(j => j.PrimaryMemberID == id && j.Status == "Active");
            bool hasDeceasedClaims = await _context.DeceasedClaimSettlements.AnyAsync(d => d.MemberID == id);

            if (hasActiveLoans || hasUnexplainedActiveShares || hasNonPendingShareTxns || hasShareDividends || hasActiveLockers || isCommitteeMember || hasActiveLegalCases || hasPendingLoanApps || hasActiveJointMembers || hasDeceasedClaims)
            {
                return BadRequest(new
                {
                    message = "या सभासदाची चालू कर्जे, मंजूर/ऐतिहासिक शेअर्स, लाभांश, जामीनकी, प्रलंबित कर्ज अर्ज, सह-सभासद, लॉकर किंवा कायदेशीर प्रकरणे जोडलेली असल्याने सभासद डिलीट करता येत नाही."
                });
            }

            Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction? transaction = null;
            if (_context.Database.IsRelational())
            {
                transaction = await _context.Database.BeginTransactionAsync();
            }

            var deletedVoucherNos = new List<string>();
            try
            {
                // 4. Atomically rollback & hard-delete all Pending registration / share / admission vouchers
                //    (removes them from Voucher Passing, restores Saving balance if Transfer, purges ShareTransactions/Certificates/Account/Member)
                foreach (var pv in pendingMemberVouchers.OrderByDescending(v => v.VoucherID))
                {
                    if (!await _context.Vouchers.AnyAsync(v => v.VoucherID == pv.VoucherID))
                    {
                        continue;
                    }

                    var vchDelRes = await _rollbackService.DeleteVoucherWithRollbackAsync(
                        pv.VoucherID,
                        new VoucherDeleteRequestContext
                        {
                            UserId = userId,
                            Username = username,
                            UserRole = userRole,
                            UserBranchId = userBranchId,
                            IsHeadOfficeAdmin = isHeadOfficeAdmin,
                            Reason = $"नोंदणीकृत सभासद यादीतून कायमचा हार्ड-डिलीट ({memberCode})",
                            ActionSource = "MEMBER_HARD_DELETE_WITH_VOUCHER",
                            EnforceSameBusinessDateForBranchUser = false,
                            RequireMinTenCharReason = false,
                            ClientIpAddress = HttpContext?.Connection?.RemoteIpAddress?.ToString() ?? "127.0.0.1"
                        });

                    if (!vchDelRes.Success)
                    {
                        if (transaction != null) await transaction.RollbackAsync();
                        return StatusCode(vchDelRes.HttpStatusCode, new { message = vchDelRes.Message });
                    }

                    if (vchDelRes.DeletedVoucherNos.Any())
                    {
                        deletedVoucherNos.AddRange(vchDelRes.DeletedVoucherNos);
                    }
                    else if (!string.IsNullOrWhiteSpace(pv.VoucherNo))
                    {
                        deletedVoucherNos.Add(pv.VoucherNo!.Trim());
                    }
                }

                // 5. Purge any remaining 0-share ShareAccount / orphan Member row cleanly
                await ShareCleanupHelper.PurgeZeroShareAccountAndOrphanMemberAsync(
                    _context,
                    shareAccountId: null,
                    memberId: id,
                    reseedIdentities: false);

                // Ensure Member row is physically removed atomically — NEVER leave a ghost MemberID/MemberCode row!
                var stillExists = await _context.Members.FindAsync(id);
                if (stillExists != null)
                {
                    await ShareCleanupHelper.TryUnlinkLegacySqlMemberReferencesAsync(_context, id);
                    _context.Members.Remove(stillExists);
                    await _context.SaveChangesAsync();
                }

                if (transaction != null)
                {
                    await transaction.CommitAsync();
                }

                await ShareCleanupHelper.TryReseedShareAndMemberIdentitiesAsync(_context);
                InvalidateCustomerCache();

                var distinctDeletedVouchers = deletedVoucherNos.Distinct(StringComparer.OrdinalIgnoreCase).ToList();
                string auditAction = distinctDeletedVouchers.Count > 0 ? "MEMBER_HARD_DELETE_WITH_VOUCHER" : "MEMBER_DELETE";
                string voucherInfo = distinctDeletedVouchers.Count > 0
                    ? $", संलग्न प्रलंबित व्हाउचर डिलीट: {string.Join(", ", distinctDeletedVouchers)}"
                    : "";

                await LogAuditAsync(auditAction, id.ToString(), $"सभासद कायमचा डिलीट केला: {memberName}, CIF: {cifNo}, Code: {memberCode}{voucherInfo}");

                string successMsg = distinctDeletedVouchers.Count > 0
                    ? $"सभासद ({memberCode}) व संलग्न प्रलंबित व्हाउचर ({string.Join(", ", distinctDeletedVouchers)}) यशस्वीरित्या कायमचे हार्ड-डिलीट केले."
                    : $"सभासद ({memberCode}) यशस्वीरित्या कायमचा डिलीट केला.";

                return Ok(new
                {
                    message = successMsg,
                    deletedVoucherNos = distinctDeletedVouchers,
                    memberCode
                });
            }
            catch (Exception ex)
            {
                if (transaction != null) await transaction.RollbackAsync();
                string detailedError = ex.InnerException?.Message ?? ex.Message;
                return BadRequest(new { message = "सभासद डिलीट करताना त्रुटी आली: " + detailedError });
            }
            finally
            {
                if (transaction != null) await transaction.DisposeAsync();
            }
        }

        private bool MemberExists(int id)
        {
            return _context.Members.Any(e => e.MemberID == id);
        }

        // POST: api/Members/upload
        [HttpPost("upload")]
        public async Task<IActionResult> UploadFile(IFormFile file)
        {
            var (isValid, error, _, apiUrl) = await FileUploadSecurityHelper.SaveValidatedKycFileAsync(file);
            if (!isValid)
            {
                return BadRequest(error);
            }

            return Ok(new { url = apiUrl });
        }

        // GET: api/Members/{id}/ClosureInfo
        [HttpGet("{id}/ClosureInfo")]
        public async Task<IActionResult> GetClosureInfo(int id)
        {
            var member = await _context.Members.AsNoTracking().Include(m => m.Customer).FirstOrDefaultAsync(m => m.MemberID == id);
            if (member == null) return NotFound("Member not found.");

            var loanBalance = await _context.LoanAccounts
                .Where(l => l.MemberID == id && l.Status != "Closed")
                .SumAsync(l => l.PrincipalBalance + l.InterestBalance + l.OverdueInterestBalance);

            var savingBalance = member.CustomerID != null
                ? await _context.SavingAccountMasters.Where(s => s.CustomerID == member.CustomerID && s.Status != "Closed").SumAsync(s => (decimal?)s.CurrentBalance) ?? 0
                : 0;

            var fdBalance = member.CustomerID != null
                ? await _context.FdAccounts.Where(FdDepositQueryHelper.LiveFdPredicate).Where(f => f.CustomerID == member.CustomerID).SumAsync(f => f.DepositAmount)
                : 0m;

            var rdBalance = member.CustomerID != null
                ? await _context.RdAccounts.Where(FdDepositQueryHelper.LiveRdPredicate).Where(r => r.CustomerID == member.CustomerID).SumAsync(r => r.TotalDepositedAmount)
                : 0m;

            var pigmyBalance = member.CustomerID != null
                ? await _context.PigmyAccounts
                    .Where(FdDepositQueryHelper.LivePigmyPredicate)
                    .Where(p => p.CustomerID == member.CustomerID)
                    .SumAsync(p => p.TotalDepositedAmount)
                : 0m;

            var shareAccount = await _context.ShareAccounts.FirstOrDefaultAsync(s => s.MemberId == id);
            var shareBalance = shareAccount?.TotalShareAmount ?? 0;
            var shareCount = shareAccount?.TotalShareCount ?? 0;

            // Check if member is a Guarantor on any active loans
            int? mCustId = member.CustomerID;
            var guarantorLoansRaw = await _context.LoanAccounts
                .AsNoTracking()
                .Include(l => l.Member).ThenInclude(m => m!.Customer)
                .Where(l => mCustId != null && (l.Guarantor1CustomerID == mCustId || l.Guarantor2CustomerID == mCustId) && l.Status != "Closed")
                .ToListAsync();

            var guaranteedLoans = guarantorLoansRaw.Select(l => new
            {
                LoanAccountID = l.LoanAccountID,
                LoanAccountNo = l.LoanAccountNo,
                BorrowerName = l.Member?.Customer != null ? $"{l.Member.Customer.FirstName} {(string.IsNullOrWhiteSpace(l.Member.Customer.MiddleName) ? "" : l.Member.Customer.MiddleName + " ")}{l.Member.Customer.LastName}".Trim() : "Unknown",
                BorrowerCode = l.Member != null ? l.Member.MemberCode : "",
                BorrowerCif = l.Member?.Customer != null ? l.Member.Customer.CIFNo : "",
                SanctionedAmount = l.SanctionedAmount,
                PrincipalBalance = l.PrincipalBalance,
                InterestBalance = l.InterestBalance,
                TotalOutstanding = l.PrincipalBalance + l.InterestBalance + l.OverdueInterestBalance,
                GuarantorType = (mCustId != null && l.Guarantor1CustomerID == mCustId) ? "जामीनदार १ (Guarantor 1)" : "जामीनदार २ (Guarantor 2)",
                Status = l.Status
            }).ToList();

            var activeGuaranteedLoans = guaranteedLoans.Where(l => l.TotalOutstanding > 0).ToList();
            bool hasGuarantorLiability = activeGuaranteedLoans.Count > 0;
            decimal totalGuaranteedOutstanding = activeGuaranteedLoans.Sum(l => l.TotalOutstanding);

            bool canClose = loanBalance <= 0 && savingBalance <= 0 && fdBalance <= 0 && rdBalance <= 0 && pigmyBalance <= 0 && !hasGuarantorLiability;

            string memberName = member.Customer != null ? $"{member.Customer.FirstName} {member.Customer.LastName}".Trim() : "Member";

            return Ok(new
            {
                MemberId = id,
                MemberName = memberName,
                Status = member.Status,
                LoanBalance = loanBalance,
                SavingBalance = savingBalance,
                FdBalance = fdBalance,
                RdBalance = rdBalance,
                PigmyBalance = pigmyBalance,
                ShareBalance = shareBalance,
                ShareCount = shareCount,
                GuaranteedLoans = guaranteedLoans,
                HasGuarantorLiability = hasGuarantorLiability,
                TotalGuaranteedOutstanding = totalGuaranteedOutstanding,
                CanClose = canClose
            });
        }

        public class CloseMemberRequest
        {
            public int BranchId { get; set; } = 1;
            public DateTime? ClosureDate { get; set; }
            public string Narration { get; set; } = "Member Closure";
            public string PaymentMode { get; set; } = "Cash";
            public int? BankLedgerId { get; set; }
        }

        // POST: api/Members/{id}/Close
        [HttpPost("{id}/Close")]
        public async Task<IActionResult> CloseMember(int id, [FromBody] CloseMemberRequest request)
        {
            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var (userId, username, userBranchId, _, isHeadOfficeAdmin) = GetCurrentUserContext();
                var member = await _context.Members.Include(m => m.Customer).FirstOrDefaultAsync(m => m.MemberID == id);
                if (member == null) return NotFound("Member not found.");
                if (member.Status == "Closed") return BadRequest("Member is already closed.");

                if (!isHeadOfficeAdmin && member.BranchID != userBranchId)
                {
                    return StatusCode(403, new { message = "आपण केवळ आपल्या शाखेतील सभासदाचे खाते बंद करू शकता (Cross-Branch Closure Denied)." });
                }

                // Re-verify balances
                var hasActiveLoans = await _context.LoanAccounts.AnyAsync(l => l.MemberID == id && l.Status != "Closed" && (l.PrincipalBalance + l.InterestBalance + l.OverdueInterestBalance) > 0);
                var hasActiveSavings = await _context.SavingAccountMasters.AnyAsync(s => member.CustomerID != null && s.CustomerID == member.CustomerID && s.Status != "Closed" && s.CurrentBalance > 0);
                var hasActiveFds = member.CustomerID != null && await _context.FdAccounts.Where(FdDepositQueryHelper.LiveFdPredicate).AnyAsync(f => f.CustomerID == member.CustomerID);
                var hasActiveRds = member.CustomerID != null && await _context.RdAccounts.Where(FdDepositQueryHelper.LiveRdPredicate).AnyAsync(r => r.CustomerID == member.CustomerID);
                var hasActivePigmies = member.CustomerID != null && await _context.PigmyAccounts.Where(FdDepositQueryHelper.LivePigmyPredicate).AnyAsync(p => p.CustomerID == member.CustomerID);

                // Check Guarantor Liability
                int? memCustId = member.CustomerID;
                var hasGuarantorLiability = await _context.LoanAccounts
                    .AnyAsync(l => memCustId != null && (l.Guarantor1CustomerID == memCustId || l.Guarantor2CustomerID == memCustId)
                                && l.Status != "Closed"
                                && (l.PrincipalBalance + l.InterestBalance + l.OverdueInterestBalance) > 0);

                if (hasGuarantorLiability)
                {
                    return BadRequest("हा सभासद इतर चालू कर्जासाठी जामीनदार (Guarantor) असल्याने सभासदत्व रद्द करता येणार नाही. प्रथम संबंधित कर्जाची परतफेड किंवा जामीनदार बदल करणे आवश्यक आहे.");
                }

                if (hasActiveLoans || hasActiveSavings || hasActiveFds || hasActiveRds || hasActivePigmies)
                {
                    return BadRequest("Cannot close member. Active accounts or outstanding balances exist.");
                }

                string memberName = member.Customer != null ? $"{member.Customer.FirstName} {member.Customer.LastName}".Trim() : "Member";
                string cifNo = member.Customer?.CIFNo ?? "";

                // Handle Share Closure if any
                var shareAccount = await _context.ShareAccounts.FirstOrDefaultAsync(s => s.MemberId == id);
                if (shareAccount != null && shareAccount.TotalShareCount > 0)
                {
                    decimal totalShareAmount = shareAccount.TotalShareAmount;

                    var shareCapitalLedger = await Helpers.ShareLedgerHelper.GetShareCapitalLedgerAsync(_context);
                    bool isCloseBankMode = Helpers.BankLedgerHelper.IsBankPaymentMode(request.PaymentMode);
                    int validatedCloseBankLedgerId = 0;
                    if (isCloseBankMode)
                    {
                        var bankCheck = await Helpers.BankLedgerHelper.ValidateBankLedgerAsync(_context, request.BankLedgerId);
                        if (!bankCheck.IsValid)
                        {
                            await transaction.RollbackAsync();
                            return BadRequest(new { message = bankCheck.ErrorMessage });
                        }
                        validatedCloseBankLedgerId = bankCheck.LedgerId;
                    }
                    int branchCashId = isCloseBankMode ? validatedCloseBankLedgerId : await Helpers.CashLedgerHelper.GetCashLedgerIdAsync(_context, request.BranchId, "SHARE");
                    var cashLedger = await _context.Ledgers.FindAsync(branchCashId) ?? await _context.Ledgers.FirstOrDefaultAsync(l => l.AccountType == "Assets") ?? await _context.Ledgers.FirstAsync();

                    // VoucherNo sequence generated via VoucherNumberHelper
                    DateTime effCloseDate = request.ClosureDate?.Date ?? DateTime.Today;
                    var voucher = new Voucher
                    {
                        BranchID = request.BranchId,
                        VoucherNo = await Helpers.VoucherNumberHelper.NextVoucherNoAsync(_context, $"VCH-SHR-WD-{effCloseDate:yyyyMMdd}-", 4),
                        VoucherDate = effCloseDate,
                        VoucherType = "Payment",
                        TotalAmount = totalShareAmount,
                        Narration = $"Share Withdrawal on Member Closure ({(isCloseBankMode ? "Bank" : "Cash")}) for {memberName}. {request.Narration}",
                        CreatedBy = userId,
                        VoucherDetails = new List<VoucherDetail>
                        {
                            new VoucherDetail { LedgerID = shareCapitalLedger.LedgerID, DrCr = "Dr", Amount = totalShareAmount, CustomerID = member.CustomerID ?? member.Customer?.CustomerID },
                            new VoucherDetail { LedgerID = isCloseBankMode ? validatedCloseBankLedgerId : cashLedger.LedgerID, DrCr = "Cr", Amount = totalShareAmount }
                        }
                    };
                    _context.Vouchers.Add(voucher);
                    await _context.SaveChangesAsync();

                    var shareTxn = new ShareTransaction
                    {
                        ShareAccountId = shareAccount.ShareAccountId,
                        CustomerID = member.CustomerID ?? (member.Customer?.CustomerID ?? 1),
                        TransactionDate = effCloseDate,
                        TransactionType = "Withdrawal",
                        NumberOfShares = shareAccount.TotalShareCount,
                        Amount = totalShareAmount,
                        Narration = "Member Closure",
                        VoucherId = voucher.VoucherID
                    };
                    _context.ShareTransactions.Add(shareTxn);

                    shareAccount.TotalShareCount = 0;
                    shareAccount.TotalShareAmount = 0;
                }

                member.Status = "Closed";
                member.UpdatedBy = userId;
                member.UpdatedOn = DateTime.Now;

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                await LogAuditAsync("MEMBER_CLOSE", id.ToString(), $"सभासदत्व यशस्वीरित्या रद्द केले: {memberName}, CIF: {cifNo}");

                return Ok(new { message = "Member successfully closed." });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, $"Internal server error: {ex.Message}");
            }
        }

        // GET: api/Members/5/DeceasedClaimInfo
        [HttpGet("{id}/DeceasedClaimInfo")]
        public async Task<IActionResult> GetDeceasedClaimInfo(int id)
        {
            var (_, _, userBranchId, _, isHeadOfficeAdmin) = GetCurrentUserContext();
            var member = await _context.Members.AsNoTracking().Include(m => m.Customer)
                .FirstOrDefaultAsync(m => !m.IsDeleted && m.MemberID == id)
                ?? await _context.Members.AsNoTracking().Include(m => m.Customer)
                    .FirstOrDefaultAsync(m => !m.IsDeleted && m.CustomerID == id);
            if (member == null) return NotFound("Member not found.");
            int resolvedMemberId = member.MemberID;

            if (!isHeadOfficeAdmin && member.BranchID != userBranchId)
            {
                return StatusCode(403, new { message = "आपल्याला इतर शाखेतील मयत सभासदाची माहिती पाहण्याची परवानगी नाही." });
            }

            var savingsBalance = member.CustomerID != null
                ? await _context.SavingAccountMasters.Where(s => s.CustomerID == member.CustomerID && s.Status != "Closed").SumAsync(s => (decimal?)s.CurrentBalance) ?? 0
                : 0;

            var fdBalance = member.CustomerID != null
                ? await _context.FdAccounts.Where(FdDepositQueryHelper.LiveFdPredicate).Where(f => f.CustomerID == member.CustomerID).SumAsync(f => f.DepositAmount)
                : 0m;

            var rdBalance = member.CustomerID != null
                ? await _context.RdAccounts.Where(FdDepositQueryHelper.LiveRdPredicate).Where(r => r.CustomerID == member.CustomerID).SumAsync(r => r.TotalDepositedAmount)
                : 0m;

            var pigmyBalance = member.CustomerID != null
                ? await _context.PigmyAccounts
                    .Where(FdDepositQueryHelper.LivePigmyPredicate)
                    .Where(p => p.CustomerID == member.CustomerID)
                    .SumAsync(p => p.TotalDepositedAmount)
                : 0m;

            var shareAccount = await _context.ShareAccounts.FirstOrDefaultAsync(s => s.MemberId == resolvedMemberId);
            var shareAmount = shareAccount?.TotalShareAmount ?? 0;
            var shareCount = shareAccount?.TotalShareCount ?? 0;

            var totalGrossAssets = savingsBalance + fdBalance + rdBalance + pigmyBalance + shareAmount;

            var loanLiability = await _context.LoanAccounts
                .Where(l => (l.MemberID == resolvedMemberId || (member.CustomerID != null && l.CustomerID == member.CustomerID)) && l.Status != "Closed")
                .SumAsync(l => l.PrincipalBalance + l.InterestBalance + l.OverdueInterestBalance);

            int? memCustId = member.CustomerID;
            var guarantorLoansRaw = await _context.LoanAccounts
                .Include(l => l.Member)
                .Where(l => memCustId != null && (l.Guarantor1CustomerID == memCustId || l.Guarantor2CustomerID == memCustId) && l.Status != "Closed")
                .ToListAsync();

            decimal totalGuarantorLiability = guarantorLoansRaw.Sum(l => l.PrincipalBalance + l.InterestBalance + l.OverdueInterestBalance);

            decimal netPayable = totalGrossAssets - loanLiability;

            var cust = member.Customer;
            string memberName = cust != null ? $"{cust.FirstName} {cust.MiddleName} {cust.LastName}".Replace("  ", " ").Trim() : "Member";

            return Ok(new
            {
                memberID = id,
                memberName = memberName,
                memberCode = member.MemberCode,
                cifNo = cust?.CIFNo ?? "",
                status = member.Status,
                nomineeName = cust?.NomineeName ?? "-",
                nomineeRelation = cust?.NomineeRelation ?? "-",
                nomineeAddress = cust?.NomineeAddress ?? "-",
                savingsBalance,
                fdBalance,
                rdBalance,
                pigmyBalance,
                shareAmount,
                shareCount,
                totalGrossAssets,
                loanLiability,
                totalGuarantorLiability,
                hasGuarantorLiability = totalGuarantorLiability > 0,
                netPayable = netPayable > 0 ? netPayable : 0,
                netRecoverable = netPayable < 0 ? Math.Abs(netPayable) : 0
            });
        }

        public class DeceasedClaimRequest
        {
            public int BranchId { get; set; } = 1;
            public DateTime DeathDate { get; set; } = DateTime.Today;
            public DateTime? SettlementDate { get; set; }
            public string? DeathCertificateNo { get; set; }
            public string NomineeName { get; set; } = string.Empty;
            public string? NomineeRelation { get; set; }
            public string? NomineeAadhaarNo { get; set; }
            public string? NomineeMobileNo { get; set; }
            public string? NomineeBankAccount { get; set; }
            public string? ResolutionNo { get; set; }
            public DateTime? ResolutionDate { get; set; }
            public string? Remarks { get; set; }
            public string PaymentMode { get; set; } = "Cash";
            public int? BankLedgerId { get; set; }
        }

        // POST: api/Members/5/DeceasedClaimSettlement
        [HttpPost("{id}/DeceasedClaimSettlement")]
        public async Task<IActionResult> SettleDeceasedClaim(int id, [FromBody] DeceasedClaimRequest req)
        {
            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var (userId, username, userBranchId, _, isHeadOfficeAdmin) = GetCurrentUserContext();
                var member = await _context.Members.Include(m => m.Customer).FirstOrDefaultAsync(m => m.MemberID == id);
                if (member == null) return NotFound("Member not found.");

                if (!isHeadOfficeAdmin && member.BranchID != userBranchId)
                {
                    return StatusCode(403, new { message = "आपण केवळ आपल्या शाखेतील मयत सभासदाचा क्लेम सेटल करू शकता (Cross-Branch Claim Settlement Denied)." });
                }

                // Check active loan balance (Executed via Step4AccountingHelper Compound Double-Entry Claim Engine)
                if (req != null)
                {
                    try
                    {
                        var (step4Settlement, step4VoucherId, step4NetAmount) = await Step4AccountingHelper.ExecuteDeceasedClaimSettlementAsync(_context, member, req, userId);
                        await transaction.CommitAsync();
                        string mFullName = member.Customer != null ? $"{member.Customer.FirstName} {member.Customer.LastName}".Trim() : "Member";
                        await LogAuditAsync("DECEASED_CLAIM_SETTLED", step4Settlement.ClaimID.ToString(), $"मयत खातेदार क्लेम सेटलमेंट पूर्ण: {mFullName}, वारसदार: {step4Settlement.NomineeName}, निव्वळ रक्कम: ₹{step4NetAmount}");
                        return Ok(new { message = "मयत सभासद क्लेम सेटलमेंट यशस्वीरित्या पूर्ण झाले.", claimID = step4Settlement.ClaimID, voucherID = step4VoucherId, netPayableAmount = step4NetAmount });
                    }
                    catch (InvalidOperationException valEx)
                    {
                        await transaction.RollbackAsync();
                        return BadRequest(new { message = valEx.Message });
                    }
                }
                var loanBalance = await _context.LoanAccounts
                    .Where(l => l.MemberID == id && l.Status != "Closed")
                    .SumAsync(l => l.PrincipalBalance + l.InterestBalance + l.OverdueInterestBalance);

                var savingsBalance = member.CustomerID != null
                    ? await _context.SavingAccountMasters.Where(s => s.CustomerID == member.CustomerID && s.Status != "Closed").SumAsync(s => (decimal?)s.CurrentBalance) ?? 0
                    : 0;

                var fdBalance = member.CustomerID != null
                    ? await _context.FdAccounts.Where(FdDepositQueryHelper.LiveFdPredicate).Where(f => f.CustomerID == member.CustomerID).SumAsync(f => f.DepositAmount)
                    : 0m;

                var rdBalance = member.CustomerID != null
                    ? await _context.RdAccounts.Where(FdDepositQueryHelper.LiveRdPredicate).Where(r => r.CustomerID == member.CustomerID).SumAsync(r => r.TotalDepositedAmount)
                    : 0m;

                var pigmyBalance = member.CustomerID != null
                    ? await _context.PigmyAccounts
                        .Where(FdDepositQueryHelper.LivePigmyPredicate)
                        .Where(p => p.CustomerID == member.CustomerID)
                        .SumAsync(p => p.TotalDepositedAmount)
                    : 0m;

                var shareAccount = await _context.ShareAccounts.FirstOrDefaultAsync(s => s.MemberId == id);
                decimal shareAmount = shareAccount?.TotalShareAmount ?? 0;

                decimal grossAmount = savingsBalance + fdBalance + rdBalance + pigmyBalance + shareAmount;
                decimal netAmount = grossAmount - loanBalance;

                // Close deposit accounts
                var savings = member.CustomerID != null 
                    ? await _context.SavingAccountMasters.Where(s => s.CustomerID == member.CustomerID && s.Status != "Closed").ToListAsync()
                    : new List<SavingAccountMaster>();
                foreach (var s in savings)
                {
                    s.Status = "Closed";
                    s.CurrentBalance = 0;
                }

                var fds = member.CustomerID != null
                    ? await _context.FdAccounts.Where(FdDepositQueryHelper.LiveFdPredicate).Where(f => f.CustomerID == member.CustomerID).ToListAsync()
                    : new List<FdAccount>();
                foreach (var f in fds) f.Status = "Closed";

                var rds = member.CustomerID != null
                    ? await _context.RdAccounts.Where(FdDepositQueryHelper.LiveRdPredicate).Where(r => r.CustomerID == member.CustomerID).ToListAsync()
                    : new List<RdAccount>();
                foreach (var r in rds) r.Status = "Closed";

                var pigmies = member.CustomerID != null
                    ? await _context.PigmyAccounts.Where(FdDepositQueryHelper.LivePigmyPredicate).Where(p => p.CustomerID == member.CustomerID).ToListAsync()
                    : new List<PigmyAccount>();
                foreach (var p in pigmies) p.Status = "Closed";

                // Close Share account
                if (shareAccount != null)
                {
                    shareAccount.TotalShareCount = 0;
                    shareAccount.TotalShareAmount = 0;
                }

                // Generate Settlement Voucher if netAmount > 0
                int? voucherId = null;
                if (netAmount > 0)
                {
                    bool isClaimBankMode = Helpers.BankLedgerHelper.IsBankPaymentMode(req.PaymentMode);
                    int validatedClaimBankLedgerId = 0;
                    if (isClaimBankMode)
                    {
                        var bankCheck = await Helpers.BankLedgerHelper.ValidateBankLedgerAsync(_context, req.BankLedgerId);
                        if (!bankCheck.IsValid)
                        {
                            await transaction.RollbackAsync();
                            return BadRequest(new { message = bankCheck.ErrorMessage });
                        }
                        validatedClaimBankLedgerId = bankCheck.LedgerId;
                    }
                    int branchCashId = isClaimBankMode ? validatedClaimBankLedgerId : await Helpers.CashLedgerHelper.GetCashLedgerIdAsync(_context, req.BranchId, "CLAIM");
                    var cashLedger = await _context.Ledgers.FindAsync(branchCashId) ?? await _context.Ledgers.FirstOrDefaultAsync(l => l.AccountType == "Assets") ?? await _context.Ledgers.FirstAsync();
                    var claimLedger = await _context.Ledgers.FirstOrDefaultAsync(l => l.LedgerName.Contains("दावा") || l.LedgerName.Contains("Claim") || l.LedgerName.Contains("वारस")) ?? cashLedger;

                    // VoucherNo sequence generated via VoucherNumberHelper
                    string memberCustName = member.Customer != null ? $"{member.Customer.FirstName} {member.Customer.LastName}".Trim() : "Member";
                    DateTime effClaimDate = req.SettlementDate?.Date ?? (req.ResolutionDate?.Date ?? DateTime.Today);

                    var voucher = new Voucher
                    {
                        BranchID = req.BranchId,
                        VoucherNo = await Helpers.VoucherNumberHelper.NextVoucherNoAsync(_context, $"VCH-CLM-{effClaimDate:yyyyMMdd}-", 4),
                        VoucherDate = effClaimDate,
                        VoucherType = "Payment",
                        TotalAmount = netAmount,
                        Narration = $"मयत सभासद वारसदार क्लेम सेटलमेंट ({(isClaimBankMode ? "Bank" : "Cash")}): {memberCustName} (वारसदार: {req.NomineeName}{(string.IsNullOrWhiteSpace(req.NomineeBankAccount) ? "" : $", बँक तपशील: {req.NomineeBankAccount}")}, मयत दाखला: {req.DeathCertificateNo}, ठराव: {req.ResolutionNo})",
                        CreatedBy = userId,
                        VoucherDetails = new List<VoucherDetail>
                        {
                            new VoucherDetail { LedgerID = claimLedger.LedgerID, DrCr = "Dr", Amount = netAmount, CustomerID = member.CustomerID ?? member.Customer?.CustomerID },
                            new VoucherDetail { LedgerID = isClaimBankMode ? validatedClaimBankLedgerId : cashLedger.LedgerID, DrCr = "Cr", Amount = netAmount }
                        }
                    };
                    _context.Vouchers.Add(voucher);
                    await _context.SaveChangesAsync();
                    voucherId = voucher.VoucherID;
                }

                // Create DeceasedClaimSettlement Record
                DateTime effSettlementDate = req.SettlementDate?.Date ?? (req.ResolutionDate?.Date ?? DateTime.Today);
                var settlement = new DeceasedClaimSettlement
                {
                    MemberID = id,
                    BranchID = req.BranchId,
                    DeathDate = req.DeathDate,
                    DeathCertificateNo = req.DeathCertificateNo,
                    NomineeName = string.IsNullOrWhiteSpace(req.NomineeName) ? (member.Customer?.NomineeName ?? "Legal Heir") : req.NomineeName,
                    NomineeRelation = req.NomineeRelation ?? member.Customer?.NomineeRelation,
                    NomineeAadhaarNo = req.NomineeAadhaarNo,
                    NomineeMobileNo = req.NomineeMobileNo,
                    NomineeBankAccount = req.NomineeBankAccount,
                    TotalSavingsBalance = savingsBalance,
                    TotalFdBalance = fdBalance,
                    TotalRdBalance = rdBalance,
                    TotalPigmyBalance = pigmyBalance,
                    TotalShareAmount = shareAmount,
                    TotalLoanLiability = loanBalance,
                    NetPayableAmount = netAmount,
                    ResolutionNo = req.ResolutionNo,
                    ResolutionDate = req.ResolutionDate,
                    VoucherID = voucherId,
                    Status = "Settled",
                    SettlementDate = effSettlementDate,
                    Remarks = req.Remarks,
                    CreatedBy = userId,
                    CreatedOn = DateTime.Now
                };
                _context.DeceasedClaimSettlements.Add(settlement);

                // Update Member Status
                member.Status = "Mayat";
                member.UpdatedBy = userId;
                member.UpdatedOn = DateTime.Now;

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                string memberFullName = member.Customer != null ? $"{member.Customer.FirstName} {member.Customer.LastName}".Trim() : "Member";
                await LogAuditAsync("DECEASED_CLAIM_SETTLED", settlement.ClaimID.ToString(), $"मयत खातेदार क्लेम सेटलमेंट पूर्ण: {memberFullName}, वारसदार: {settlement.NomineeName}, निव्वळ रक्कम: ₹{netAmount}");

                return Ok(new
                {
                    message = "मयत सभासद क्लेम सेटलमेंट यशस्वीरित्या पूर्ण झाले.",
                    claimID = settlement.ClaimID,
                    voucherID = voucherId,
                    netPayableAmount = netAmount
                });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, $"Internal server error: {ex.Message}");
            }
        }

        // GET: api/Members/5/guarantor-summary
        [HttpGet("{id}/guarantor-summary")]
        [HttpGet("{id}/summary")]
        public async Task<IActionResult> GetGuarantorSummary(int id)
        {
            var customer = await _context.Customers.FirstOrDefaultAsync(c => c.CustomerID == id);
            var member = await _context.Members.Include(m => m.Customer).FirstOrDefaultAsync(m => m.CustomerID == id || m.MemberID == id);
            if (customer == null && member?.Customer != null)
            {
                customer = member.Customer;
            }

            if (customer == null && member == null)
            {
                return NotFound();
            }

            int targetCustId = customer?.CustomerID ?? member?.CustomerID ?? id;
            int? targetMemberId = member?.MemberID;
            var sessionDate = User.GetSessionBusinessDate(Request);
            var sessionCutoffEnd = User.ResolveSessionCutoffEnd(Request);

            var shareQ = targetMemberId.HasValue
                ? _context.ShareAccounts.AsNoTracking().Where(s => s.MemberId == targetMemberId.Value)
                : null;
            var savQ = _context.SavingAccountMasters.AsNoTracking().Where(s => s.CustomerID == targetCustId && s.Status == "Active");
            var ownLoansQ = _context.LoanAccounts
                .AsNoTracking()
                .AsSplitQuery()
                .Include(l => l.Customer)
                .Include(l => l.Member).ThenInclude(m => m!.Customer)
                .Include(l => l.LoanRate)
                .Where(l => l.CustomerID == targetCustId || l.CoCustomerID == targetCustId || l.CoCustomer2ID == targetCustId || (targetMemberId.HasValue && l.MemberID == targetMemberId));
            var guaranteedLoansQ = _context.LoanAccounts
                .AsNoTracking()
                .AsSplitQuery()
                .Include(l => l.Customer)
                .Include(l => l.Member).ThenInclude(m => m!.Customer)
                .Include(l => l.LoanRate)
                .Include(l => l.LoanApplication)
                .Where(l =>
                    l.Guarantor1CustomerID == targetCustId ||
                    l.Guarantor2CustomerID == targetCustId ||
                    (l.LoanApplication != null && (l.LoanApplication.Guarantor1CustomerID == targetCustId || l.LoanApplication.Guarantor2CustomerID == targetCustId)));

            if (sessionCutoffEnd.HasValue)
            {
                var cutoff = sessionCutoffEnd.Value;
                if (shareQ != null) shareQ = shareQ.Where(s => s.OpeningDate <= cutoff);
                savQ = savQ.Where(s => s.OpeningDate <= cutoff);
                ownLoansQ = ownLoansQ.Where(l => (l.LoanDisbursementDate ?? l.OpeningDate) <= cutoff);
                guaranteedLoansQ = guaranteedLoansQ.Where(l => (l.LoanDisbursementDate ?? l.OpeningDate) <= cutoff);
            }
            else
            {
                ownLoansQ = ownLoansQ.Where(l => l.Status == "Active");
                guaranteedLoansQ = guaranteedLoansQ.Where(l => l.Status == "Active");
            }

            var sharesCount = shareQ != null ? (await shareQ.SumAsync(s => (int?)s.TotalShareCount) ?? 0) : 0;
            var sharesBalance = shareQ != null ? (await shareQ.SumAsync(s => (decimal?)s.TotalShareAmount) ?? 0) : 0;
            var savingsBalance = await savQ.SumAsync(s => (decimal?)s.CurrentBalance) ?? 0;

            var ownActiveLoans = await ownLoansQ.ToListAsync();
            var activeGuaranteedLoans = await guaranteedLoansQ.ToListAsync();

            if (sessionDate.HasValue && sessionCutoffEnd.HasValue && (ownActiveLoans.Count > 0 || activeGuaranteedLoans.Count > 0))
            {
                var snaps = await LoanOpeningQueryHelper.GetLoanSnapshotsAsync(_context, null, sessionDate.Value, useAsOfSnapshot: true);
                var snapMap = snaps.ToDictionary(s => s.LoanAccountID);
                List<LoanAccount> FilterAndPatch(List<LoanAccount> src)
                {
                    var outList = new List<LoanAccount>();
                    foreach (var l in src)
                    {
                        if (snapMap.TryGetValue(l.LoanAccountID, out var snap))
                        {
                            l.PrincipalBalance = snap.OpeningPrincipalBalance;
                            l.InterestBalance = snap.OpeningInterestBalance;
                            l.OverdueInterestBalance = snap.OpeningOverdueInterestBalance;
                            l.Status = "Active";
                            outList.Add(l);
                        }
                    }
                    return outList;
                }
                ownActiveLoans = FilterAndPatch(ownActiveLoans);
                activeGuaranteedLoans = FilterAndPatch(activeGuaranteedLoans);
            }

            var disbursedLoanAppQ = _context.LoanAccounts.AsNoTracking().Where(l => l.LoanApplicationID.HasValue);
            if (sessionCutoffEnd.HasValue)
            {
                var cutoff = sessionCutoffEnd.Value;
                disbursedLoanAppQ = disbursedLoanAppQ.Where(l => (l.LoanDisbursementDate ?? l.OpeningDate) <= cutoff);
            }
            var disbursedLoanAppIds = await disbursedLoanAppQ
                .Select(l => l.LoanApplicationID!.Value)
                .ToListAsync();

            var ownPendingAppsQ = _context.LoanApplications
                .AsNoTracking()
                .Include(a => a.Customer)
                .Include(a => a.LoanRate)
                .Where(a => (a.CustomerID == targetCustId || a.CoCustomerID == targetCustId || a.CoCustomer2ID == targetCustId) &&
                            a.SanctionStatus != "Rejected" && a.SanctionStatus != "Cancelled" &&
                            !disbursedLoanAppIds.Contains(a.LoanApplicationID));

            var pendingGuaranteedAppsQ = _context.LoanApplications
                .AsNoTracking()
                .Include(a => a.Customer)
                .Include(a => a.LoanRate)
                .Where(a => (a.Guarantor1CustomerID == targetCustId || a.Guarantor2CustomerID == targetCustId) &&
                            a.SanctionStatus != "Rejected" && a.SanctionStatus != "Cancelled" &&
                            !disbursedLoanAppIds.Contains(a.LoanApplicationID));

            if (sessionCutoffEnd.HasValue)
            {
                var cutoff = sessionCutoffEnd.Value;
                ownPendingAppsQ = ownPendingAppsQ.Where(a => a.ApplicationDate <= cutoff);
                pendingGuaranteedAppsQ = pendingGuaranteedAppsQ.Where(a => a.ApplicationDate <= cutoff);
            }

            var ownPendingApps = await ownPendingAppsQ.ToListAsync();
            var pendingGuaranteedApps = await pendingGuaranteedAppsQ.ToListAsync();

            var ownLoansList = ownActiveLoans.Select(l => new
            {
                loanAccountID = l.LoanAccountID,
                loanAccountNo = l.LoanAccountNo,
                borrowerName = l.Customer != null 
                    ? $"{l.Customer.FirstName} {l.Customer.MiddleName} {l.Customer.LastName}".Replace("  ", " ").Trim()
                    : (l.Member?.Customer != null ? $"{l.Member.Customer.FirstName} {l.Member.Customer.MiddleName} {l.Member.Customer.LastName}".Replace("  ", " ").Trim() : ""),
                borrowerCode = l.Customer?.CIFNo ?? l.Member?.MemberCode,
                loanType = l.LoanRate?.ShortName ?? l.LoanRate?.LoanType ?? "",
                sanctionedAmount = l.SanctionedAmount,
                currentBalance = l.PrincipalBalance + l.InterestBalance + l.OverdueInterestBalance,
                status = l.Status
            }).ToList();

            var ownAppsList = ownPendingApps.Select(a => new
            {
                loanApplicationID = a.LoanApplicationID,
                applicationNo = a.ApplicationNo,
                borrowerName = a.Customer != null ? $"{a.Customer.FirstName} {a.Customer.MiddleName} {a.Customer.LastName}".Replace("  ", " ").Trim() : "",
                borrowerCode = a.Customer?.CIFNo ?? "",
                loanType = a.LoanRate?.ShortName ?? a.LoanRate?.LoanType ?? "",
                requestedAmount = (a.SanctionedAmount.HasValue && a.SanctionedAmount.Value > 0) ? a.SanctionedAmount.Value : a.RequestedAmount,
                status = string.Equals(a.SanctionStatus, "Sanctioned", StringComparison.OrdinalIgnoreCase) ? "Sanctioned" : (a.SanctionStatus ?? "Pending")
            }).ToList();

            var guaranteedLoansList = activeGuaranteedLoans.Select(l => new
            {
                loanAccountID = l.LoanAccountID,
                loanAccountNo = l.LoanAccountNo,
                borrowerName = l.Customer != null 
                    ? $"{l.Customer.FirstName} {l.Customer.MiddleName} {l.Customer.LastName}".Replace("  ", " ").Trim()
                    : (l.Member?.Customer != null ? $"{l.Member.Customer.FirstName} {l.Member.Customer.MiddleName} {l.Member.Customer.LastName}".Replace("  ", " ").Trim() : ""),
                borrowerCode = l.Customer?.CIFNo ?? l.Member?.MemberCode,
                loanType = l.LoanRate?.ShortName ?? l.LoanRate?.LoanType ?? "",
                sanctionedAmount = l.SanctionedAmount,
                currentBalance = l.PrincipalBalance + l.InterestBalance + l.OverdueInterestBalance,
                status = l.Status
            }).ToList();

            var guaranteedAppsList = pendingGuaranteedApps.Select(a => new
            {
                loanApplicationID = a.LoanApplicationID,
                applicationNo = a.ApplicationNo,
                borrowerName = a.Customer != null ? $"{a.Customer.FirstName} {a.Customer.MiddleName} {a.Customer.LastName}".Replace("  ", " ").Trim() : "",
                borrowerCode = a.Customer?.CIFNo ?? "",
                loanType = a.LoanRate?.ShortName ?? a.LoanRate?.LoanType ?? "",
                requestedAmount = (a.SanctionedAmount.HasValue && a.SanctionedAmount.Value > 0) ? a.SanctionedAmount.Value : a.RequestedAmount,
                status = string.Equals(a.SanctionStatus, "Sanctioned", StringComparison.OrdinalIgnoreCase) ? "Sanctioned" : (a.SanctionStatus ?? "Pending")
            }).ToList();

            var cust = customer ?? member?.Customer;
            string memberName = cust != null ? $"{cust.FirstName} {cust.MiddleName} {cust.LastName}".Replace("  ", " ").Trim() : "Customer";

            var summary = new
            {
                memberID = id,
                customerID = targetCustId,
                memberName = memberName,
                memberCode = member?.MemberCode ?? "",
                cifNo = cust?.CIFNo ?? (member != null ? GenerateCifNo(member) : ""),
                mobileNo = string.IsNullOrWhiteSpace(cust?.MobileNo) || cust.MobileNo == "0000000000" ? "-" : cust.MobileNo,
                address = cust?.Address ?? "",
                village = cust?.Village ?? "",
                occupation = cust?.Occupation ?? "",
                sharesCount = sharesCount,
                sharesBalance = sharesBalance,
                savingsBalance = savingsBalance,

                ownActiveLoansCount = ownActiveLoans.Count,
                ownPendingAppsCount = ownPendingApps.Count,
                ownTotalBalance = ownActiveLoans.Sum(l => l.PrincipalBalance + l.InterestBalance + l.OverdueInterestBalance),
                ownLoans = ownLoansList,
                ownApplications = ownAppsList,

                activeGuaranteedLoansCount = activeGuaranteedLoans.Count,
                pendingGuaranteedAppsCount = pendingGuaranteedApps.Count,
                totalGuaranteedAmount = activeGuaranteedLoans.Sum(l => l.SanctionedAmount) + pendingGuaranteedApps.Sum(a => a.RequestedAmount),
                totalCurrentBalance = activeGuaranteedLoans.Sum(l => l.PrincipalBalance + l.InterestBalance + l.OverdueInterestBalance),
                guaranteedLoans = guaranteedLoansList,
                guaranteedApplications = guaranteedAppsList
            };

            return Ok(summary);
        }

        // GET: api/Members/5/director-recommendation-summary
        [HttpGet("{id}/director-recommendation-summary")]
        public async Task<IActionResult> GetDirectorRecommendationSummary(int id)
        {
            var customer = await _context.Customers.FirstOrDefaultAsync(c => c.CustomerID == id);
            var director = await _context.Members.Include(m => m.Customer).FirstOrDefaultAsync(m => m.CustomerID == id || m.MemberID == id);
            if (customer == null && director?.Customer != null)
            {
                customer = director.Customer;
            }

            if (customer == null && director == null)
            {
                return NotFound();
            }

            int targetCustId = customer?.CustomerID ?? director?.CustomerID ?? id;
            int? targetMemberId = director?.MemberID;
            var sessionDate = User.GetSessionBusinessDate(Request);
            var sessionCutoffEnd = User.ResolveSessionCutoffEnd(Request);

            var activeRecQ = _context.LoanAccounts
                .AsNoTracking()
                .AsSplitQuery()
                .Include(l => l.Customer)
                .Include(l => l.Member).ThenInclude(m => m!.Customer)
                .Include(l => l.LoanRate)
                .Include(l => l.LoanApplication)
                .Where(l =>
                    l.RecommendedByDirectorID == targetCustId ||
                    (targetMemberId.HasValue && l.RecommendedByDirectorID == targetMemberId.Value) ||
                    (l.LoanApplication != null && (l.LoanApplication.RecommendedByDirectorID == targetCustId || (targetMemberId.HasValue && l.LoanApplication.RecommendedByDirectorID == targetMemberId.Value))));

            if (sessionCutoffEnd.HasValue)
            {
                var cutoff = sessionCutoffEnd.Value;
                activeRecQ = activeRecQ.Where(l => (l.LoanDisbursementDate ?? l.OpeningDate) <= cutoff);
            }
            else
            {
                activeRecQ = activeRecQ.Where(l => l.Status == "Active");
            }

            var activeRecommendedLoans = await activeRecQ.ToListAsync();
            if (sessionDate.HasValue && activeRecommendedLoans.Count > 0)
            {
                var snaps = await LoanOpeningQueryHelper.GetLoanSnapshotsAsync(_context, null, sessionDate.Value, useAsOfSnapshot: true);
                var snapMap = snaps.ToDictionary(s => s.LoanAccountID);
                var filtered = new List<LoanAccount>();
                foreach (var l in activeRecommendedLoans)
                {
                    if (snapMap.TryGetValue(l.LoanAccountID, out var snap))
                    {
                        l.PrincipalBalance = snap.OpeningPrincipalBalance;
                        l.InterestBalance = snap.OpeningInterestBalance;
                        l.OverdueInterestBalance = snap.OpeningOverdueInterestBalance;
                        l.Status = "Active";
                        filtered.Add(l);
                    }
                }
                activeRecommendedLoans = filtered;
            }

            var disbDirQ = _context.LoanAccounts.AsNoTracking().Where(l => l.LoanApplicationID.HasValue);
            if (sessionCutoffEnd.HasValue)
            {
                var cutoff = sessionCutoffEnd.Value;
                disbDirQ = disbDirQ.Where(l => (l.LoanDisbursementDate ?? l.OpeningDate) <= cutoff);
            }
            var disbursedLoanAppIds = await disbDirQ
                .Select(l => l.LoanApplicationID!.Value)
                .ToListAsync();

            var pendingRecQ = _context.LoanApplications
                .AsNoTracking()
                .Include(a => a.Customer)
                .Include(a => a.LoanRate)
                .Where(a => (a.RecommendedByDirectorID == targetCustId || (targetMemberId.HasValue && a.RecommendedByDirectorID == targetMemberId.Value)) &&
                            a.SanctionStatus != "Rejected" && a.SanctionStatus != "Cancelled" &&
                            !disbursedLoanAppIds.Contains(a.LoanApplicationID));
            if (sessionCutoffEnd.HasValue)
            {
                var cutoff = sessionCutoffEnd.Value;
                pendingRecQ = pendingRecQ.Where(a => a.ApplicationDate <= cutoff);
            }
            var pendingRecommendedApps = await pendingRecQ.ToListAsync();

            var recommendedLoansList = activeRecommendedLoans.Select(l => new
            {
                loanAccountID = l.LoanAccountID,
                loanAccountNo = l.LoanAccountNo,
                borrowerName = l.Customer != null
                    ? $"{l.Customer.FirstName} {l.Customer.MiddleName} {l.Customer.LastName}".Replace("  ", " ").Trim()
                    : (l.Member?.Customer != null ? $"{l.Member.Customer.FirstName} {l.Member.Customer.MiddleName} {l.Member.Customer.LastName}".Replace("  ", " ").Trim() : ""),
                borrowerCode = l.Customer?.CIFNo ?? l.Member?.MemberCode,
                loanType = l.LoanRate?.ShortName ?? l.LoanRate?.LoanType ?? "",
                sanctionedAmount = l.SanctionedAmount,
                currentBalance = l.PrincipalBalance + l.InterestBalance + l.OverdueInterestBalance,
                status = l.Status
            }).ToList();

            var recommendedAppsList = pendingRecommendedApps.Select(a => new
            {
                loanApplicationID = a.LoanApplicationID,
                applicationNo = a.ApplicationNo,
                borrowerName = a.Customer != null ? $"{a.Customer.FirstName} {a.Customer.MiddleName} {a.Customer.LastName}".Replace("  ", " ").Trim() : "",
                borrowerCode = a.Customer?.CIFNo ?? "",
                loanType = a.LoanRate?.ShortName ?? a.LoanRate?.LoanType ?? "",
                requestedAmount = (a.SanctionedAmount.HasValue && a.SanctionedAmount.Value > 0) ? a.SanctionedAmount.Value : a.RequestedAmount,
                status = string.Equals(a.SanctionStatus, "Sanctioned", StringComparison.OrdinalIgnoreCase) ? "Sanctioned" : (a.SanctionStatus ?? "Pending")
            }).ToList();

            var dCust = customer ?? director?.Customer;
            string directorName = dCust != null ? $"{dCust.FirstName} {dCust.MiddleName} {dCust.LastName}".Replace("  ", " ").Trim() : "Director";

            var summary = new
            {
                memberID = id,
                customerID = targetCustId,
                directorName = directorName,
                directorCode = director?.MemberCode ?? "",
                cifNo = dCust?.CIFNo ?? (director != null ? GenerateCifNo(director) : ""),
                mobileNo = string.IsNullOrWhiteSpace(dCust?.MobileNo) || dCust.MobileNo == "0000000000" ? "-" : dCust.MobileNo,
                activeRecommendedLoansCount = activeRecommendedLoans.Count,
                pendingRecommendedAppsCount = pendingRecommendedApps.Count,
                totalRecommendedSanctionedAmount = activeRecommendedLoans.Sum(l => l.SanctionedAmount) +
                    pendingRecommendedApps.Sum(a => (a.SanctionedAmount.HasValue && a.SanctionedAmount.Value > 0) ? a.SanctionedAmount.Value : a.RequestedAmount),
                totalRecommendedCurrentBalance = activeRecommendedLoans.Sum(l => l.PrincipalBalance + l.InterestBalance + l.OverdueInterestBalance),
                recommendedLoans = recommendedLoansList,
                recommendedApplications = recommendedAppsList
            };

            return Ok(summary);
        }
    }
}
