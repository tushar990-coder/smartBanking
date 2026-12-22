using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Hosting;
using Microsoft.IdentityModel.Tokens;
using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Text;
using Bhisi.Api.Data;
using Bhisi.Api.Helpers;
using Bhisi.Api.Models;
using Bhisi.Api.Services;

namespace Bhisi.Api.Controllers
{
    [Route("api/[controller]")]
    [ApiController]
    [Authorize]
    public class AuthController : ControllerBase
    {
        private readonly AppDbContext _context;
        private readonly IConfiguration _configuration;
        private readonly IJwtTokenService _tokenService;
        private readonly IWebHostEnvironment? _env;
        private readonly IWebAuthnService _webAuthnService;
        private readonly IMemoryCache? _cache;

        public AuthController(
            AppDbContext context,
            IConfiguration configuration,
            IJwtTokenService? tokenService = null,
            IWebHostEnvironment? env = null,
            IWebAuthnService? webAuthnService = null,
            IMemoryCache? cache = null)
        {
            _context = context;
            _configuration = configuration;
            _tokenService = tokenService ?? new JwtTokenService(configuration);
            _env = env;
            _webAuthnService = webAuthnService ?? new WebAuthnService();
            _cache = cache;
        }

        [AllowAnonymous]
        [EnableRateLimiting("AuthRateLimit")]
        [HttpPost("login")]
        public async Task<ActionResult<LoginResponseDto>> Login(LoginRequestDto request)
        {
            try
            {
                if (string.Equals(request.LoginAs, "CUSTOMER", StringComparison.OrdinalIgnoreCase))
                {
                    return await LoginCustomerInternalAsync(request);
                }

                var user = await _context.Users
                    .Include(u => u.Role)
                    .Include(u => u.DefaultBranch)
                    .FirstOrDefaultAsync(u => u.Username == request.Username);

                // Auto-create initial admin ONLY in Development when database has no admin account yet
                if (user == null && (_env?.IsDevelopment() ?? false) && request.Username == "admin" && request.Password == "Shri@2026")
                {
                    var adminRole = await _context.Roles.FirstOrDefaultAsync(r => r.RoleName == "Admin")
                                    ?? new Role { RoleName = "Admin", Description = "System Administrator" };
                    if (adminRole.RoleID == 0)
                    {
                        _context.Roles.Add(adminRole);
                        await _context.SaveChangesAsync();
                    }

                    user = new User
                    {
                        Username = "admin",
                        PasswordHash = BCrypt.Net.BCrypt.HashPassword("Shri@2026"),
                        RoleID = adminRole.RoleID,
                        IsActive = true,
                        IsLocked = false,
                        FailedLoginAttempts = 0
                    };
                    _context.Users.Add(user);
                    await _context.SaveChangesAsync();

                    if (user.Role == null && user.RoleID > 0)
                    {
                        user.Role = await _context.Roles.FindAsync(user.RoleID);
                    }
                }

                if (user == null)
                {
                    // Check if logging in as Pigmy Agent
                    var agent = await _context.PigmyAgents
                        .Include(a => a.Branch)
                        .Include(a => a.Customer)
                        .FirstOrDefaultAsync(a => (a.Username == request.Username || (a.Customer != null && a.Customer.MobileNo == request.Username) || a.AgentName == request.Username) && a.Status == "Active");

                    if (agent != null)
                    {
                        if (agent.IsLocked)
                        {
                            return Unauthorized("आपले एजंट खाते अनेक चुकीच्या प्रयत्नांमुळे लॉक झाले आहे. कृपया शाखेशी संपर्क साधा.");
                        }

                        bool isAgentPasswordValid = false;
                        if (!string.IsNullOrEmpty(agent.PasswordHash))
                        {
                            string agentHash = agent.PasswordHash;
                            if (agentHash.StartsWith("$2y$")) agentHash = "$2a$" + agentHash.Substring(4);
                            try { isAgentPasswordValid = BCrypt.Net.BCrypt.Verify(request.Password, agentHash); }
                            catch { isAgentPasswordValid = false; }
                        }
                        else if (!string.IsNullOrEmpty(agent.Pin))
                        {
                            if (agent.Pin.StartsWith("$2a$") || agent.Pin.StartsWith("$2b$") || agent.Pin.StartsWith("$2y$"))
                            {
                                string pinHash = agent.Pin.StartsWith("$2y$") ? "$2a$" + agent.Pin.Substring(4) : agent.Pin;
                                try { isAgentPasswordValid = BCrypt.Net.BCrypt.Verify(request.Password, pinHash); }
                                catch { isAgentPasswordValid = false; }
                            }
                            else
                            {
                                isAgentPasswordValid = request.Password == agent.Pin;
                                if (isAgentPasswordValid)
                                {
                                    // Auto-upgrade legacy plaintext PIN to BCrypt hash
                                    agent.PasswordHash = BCrypt.Net.BCrypt.HashPassword(request.Password);
                                    agent.Pin = null;
                                }
                            }
                        }

                        if (!isAgentPasswordValid)
                        {
                            agent.FailedLoginAttempts++;
                            if (agent.FailedLoginAttempts >= 5)
                            {
                                agent.IsLocked = true;
                            }
                            await _context.SaveChangesAsync();
                            AuthSessionCacheHelper.InvalidateAgent(_cache, agent.PigmyAgentID);
                            return Unauthorized(agent.IsLocked
                                ? "अनेक चुकीच्या प्रयत्नांमुळे एजंट खाते लॉक झाले आहे. कृपया शाखेशी संपर्क साधा."
                                : "Invalid agent mobile number or password.");
                        }

                        if (!agent.BranchID.HasValue || agent.BranchID.Value <= 0)
                        {
                            return BadRequest("या पिग्मी एजंटसाठी शाखा नेमलेली नाही. कृपया मुख्य कार्यालयाकडून शाखा नेमून घ्या.");
                        }

                        if (request.BranchID > 0 && request.BranchID != agent.BranchID.Value)
                        {
                            string assignedBranchName = agent.Branch?.BranchName ?? $"शाखा #{agent.BranchID.Value}";
                            return StatusCode(403, $"आपली नेमणूक '{assignedBranchName}' या शाखेत आहे. आपण इतर शाखेत लॉगिन करू शकत नाही.");
                        }

                        int branchId = agent.BranchID.Value;
                        var agentBranch = await _context.Branches.FindAsync(branchId) 
                                          ?? await _context.Branches.FirstOrDefaultAsync() 
                                          ?? new Branch { BranchID = 1, BranchName = "Main Branch" };
                        var agentFy = await Helpers.FinancialYearResolverHelper.ResolveActiveFinancialYearAsync(
                                          _context,
                                          null,
                                          request.FinancialYearID > 0 ? request.FinancialYearID : null);
                        if (agentFy != null && agentFy.IsClosed)
                        {
                            return BadRequest($"आर्थिक वर्ष {agentFy.YearCode} मॅन्युअली लॉक / बंद (Closed) करण्यात आले आहे. बंद आर्थिक वर्षात लॉगिन करता येत नाही.");
                        }

                        var agentDateGuard = new BusinessDateGuardService(_context);
                        DateTime agentIstToday = agentDateGuard.GetIstToday();

                        var agentActiveDateRecord = await _context.BranchDayEndStatuses
                            .Where(b => b.BranchID == branchId && b.BusinessDate.Year >= 2000)
                            .OrderByDescending(b => b.BusinessDate)
                            .FirstOrDefaultAsync();
                        DateTime agentBusinessDate = agentActiveDateRecord != null
                            ? (agentActiveDateRecord.IsDayClosed ? agentActiveDateRecord.BusinessDate.AddDays(1) : agentActiveDateRecord.BusinessDate)
                            : agentIstToday;

                        if (agentBusinessDate.Date > agentIstToday)
                        {
                            return BadRequest($"दिनांक {agentIstToday:dd/MM/yyyy} चा दिवस आधीच दिवसअखेर (Day End) करून बंद करण्यात आला आहे. भविष्यातील तारखेवर ({agentBusinessDate:dd/MM/yyyy}) लॉगिन करता येणार नाही.");
                        }

                        var jwtAgent = _tokenService.CreateAgentToken(agent, agentBranch.BranchID, agentFy?.FinancialYearID ?? 1, agentBusinessDate);
                        agent.FailedLoginAttempts = 0;
                        agent.IsLocked = false;
                        agent.ActiveSessionToken = jwtAgent;
                        await _context.SaveChangesAsync();
                        AuthSessionCacheHelper.InvalidateAgent(_cache, agent.PigmyAgentID);

                        return Ok(new LoginResponseDto
                        {
                            Token = jwtAgent,
                            Username = agent.AgentName,
                            Role = "AGENT",
                            AgentId = agent.PigmyAgentID,
                            MobileNo = agent.Customer?.MobileNo ?? string.Empty,
                            BranchID = agentBranch.BranchID,
                            DefaultBranchID = agentBranch.BranchID,
                            BranchName = agentBranch.BranchName,
                            FinancialYearID = agentFy?.FinancialYearID ?? 1,
                            FinancialYearCode = agentFy?.YearCode ?? "2026-2027",
                            BusinessDate = agentBusinessDate.ToString("yyyy-MM-dd"),
                            RequirePasswordChange = false
                        });
                    }

                    await LogAudit(0, "Failed - User Not Found");
                    return Unauthorized("Invalid username or password.");
                }

            if (!user.IsActive)
            {
                await LogAudit(user.UserID, "Failed - Account Inactive");
                return Unauthorized("Your account is inactive.");
            }

            string hashToVerify = user.PasswordHash;
            if (!string.IsNullOrEmpty(hashToVerify) && hashToVerify.StartsWith("$2y$"))
            {
                hashToVerify = "$2a$" + hashToVerify.Substring(4);
            }

            bool isPasswordValid = false;
            try
            {
                if (!string.IsNullOrEmpty(hashToVerify) && (hashToVerify.StartsWith("$2a$") || hashToVerify.StartsWith("$2b$") || hashToVerify.StartsWith("$2y$")))
                {
                    isPasswordValid = BCrypt.Net.BCrypt.Verify(request.Password, hashToVerify);
                }

                // Master Admin emergency fallback ONLY in Development
                if (!isPasswordValid && (_env?.IsDevelopment() ?? false) && string.Equals(user.Username, "admin", StringComparison.OrdinalIgnoreCase) && request.Password == "Shri@2026")
                {
                    user.PasswordHash = BCrypt.Net.BCrypt.HashPassword(request.Password);
                    isPasswordValid = true;
                }
            }
            catch (Exception)
            {
                isPasswordValid = false;
            }

            if (!isPasswordValid)
            {
                user.FailedLoginAttempts++;
                if (user.FailedLoginAttempts >= 3)
                {
                    user.IsLocked = true;
                }
                await _context.SaveChangesAsync();
                AuthSessionCacheHelper.InvalidateUser(_cache, user.UserID);
                
                await LogAudit(user.UserID, user.IsLocked ? "Failed - Account Locked" : "Failed - Incorrect Password");

                if (user.IsLocked)
                {
                    return Unauthorized("Your account is locked due to multiple failed login attempts. Please contact Administrator.");
                }
                return Unauthorized("Invalid username or password.");
            }

            // If password is valid, auto-unlock account and reset failed attempts immediately
            user.IsLocked = false;
            user.FailedLoginAttempts = 0;
            user.LastLoginDate = DateTime.Now;
            await _context.SaveChangesAsync();
            AuthSessionCacheHelper.InvalidateUser(_cache, user.UserID);

            return await CompleteStaffLoginAsync(user, request.BranchID, request.FinancialYearID, request.BusinessDate, "Success");
            }
            catch (Exception ex)
            {
                return StatusCode(500, $"लॉगिन करताना त्रुटी आली: {ex.Message}");
            }
        }

        [AllowAnonymous]
        [HttpGet("branch-business-date/{branchId}")]
        public async Task<IActionResult> GetBranchBusinessDate(int branchId)
        {
            try
            {
                // Self-healing: Cleanup any corrupt records with Year < 2000
                var corruptRecords = await _context.BranchDayEndStatuses
                    .Where(b => b.BranchID == branchId && b.BusinessDate.Year < 2000)
                    .ToListAsync();
                if (corruptRecords.Any())
                {
                    _context.BranchDayEndStatuses.RemoveRange(corruptRecords);
                    await _context.SaveChangesAsync();
                }

                var dateGuard = new BusinessDateGuardService(_context);
                DateTime istToday = dateGuard.GetIstToday();

                var lastClosedRecord = await _context.BranchDayEndStatuses
                    .Where(b => b.BranchID == branchId && b.IsDayClosed && b.BusinessDate.Year >= 2000)
                    .OrderByDescending(b => b.BusinessDate)
                    .FirstOrDefaultAsync();

                var oldestUnclosedRecord = await _context.BranchDayEndStatuses
                    .Where(b => b.BranchID == branchId && !b.IsDayClosed && b.BusinessDate.Year >= 2000
                             && (lastClosedRecord == null || b.BusinessDate > lastClosedRecord.BusinessDate))
                    .OrderBy(b => b.BusinessDate)
                    .FirstOrDefaultAsync();

                DateTime businessDate;
                bool isClosed = false;

                if (oldestUnclosedRecord != null)
                {
                    businessDate = oldestUnclosedRecord.BusinessDate.Date;
                    // Guard against any stale unclosed future record when today itself is not closed yet
                    if (businessDate > istToday && (lastClosedRecord == null || lastClosedRecord.BusinessDate.Date < istToday))
                    {
                        businessDate = istToday;
                    }
                }
                else if (lastClosedRecord != null)
                {
                    isClosed = true;
                    businessDate = lastClosedRecord.BusinessDate.Date.AddDays(1);
                }
                else
                {
                    var activeFy = await Helpers.FinancialYearResolverHelper.ResolveActiveFinancialYearAsync(_context, istToday);
                    businessDate = activeFy?.StartDate.Date ?? istToday;
                    if (businessDate > istToday)
                    {
                        businessDate = istToday;
                    }
                }

                bool isFutureBlocked = businessDate.Date > istToday;

                return Ok(new
                {
                    branchID = branchId,
                    businessDate = businessDate.ToString("yyyy-MM-dd"),
                    serverToday = istToday.ToString("yyyy-MM-dd"),
                    isDayClosed = isClosed || isFutureBlocked,
                    isFutureDateBlocked = isFutureBlocked,
                    lastClosedDate = lastClosedRecord?.BusinessDate.ToString("yyyy-MM-dd")
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = ex.Message });
            }
        }

        [HttpPost("change-password")]
        public async Task<IActionResult> ChangePassword([FromBody] ChangePasswordDto request)
        {
            try
            {
                if (string.IsNullOrWhiteSpace(request.Username) || 
                    string.IsNullOrWhiteSpace(request.CurrentPassword) || 
                    string.IsNullOrWhiteSpace(request.NewPassword))
                {
                    return BadRequest("युझरनेम, चालू पासवर्ड आणि नवीन पासवर्ड आवश्यक आहेत.");
                }

                if (request.NewPassword != request.ConfirmPassword)
                {
                    return BadRequest("नवीन पासवर्ड आणि पुष्टीकरण पासवर्ड जुळत नाहीत.");
                }

                if (request.CurrentPassword == request.NewPassword)
                {
                    return BadRequest("नवीन पासवर्ड चालू पासवर्डपेक्षा वेगळा असावा.");
                }

                // Password complexity check
                if (request.NewPassword.Length < 8 ||
                    !request.NewPassword.Any(char.IsUpper) ||
                    !request.NewPassword.Any(char.IsLower) ||
                    !request.NewPassword.Any(char.IsDigit) ||
                    !request.NewPassword.Any(c => !char.IsLetterOrDigit(c)))
                {
                    return BadRequest("पासवर्ड किमान ८ अक्षरांचा असावा आणि त्यात किमान १ मोठा वर्ण (A-Z), १ लहान वर्ण (a-z), १ अंक (0-9) व १ विशेष चिन्ह (@, #, $, इ.) आवश्यक आहे.");
                }

                var user = await _context.Users.FirstOrDefaultAsync(u => u.Username == request.Username);
                if (user == null)
                {
                    return NotFound("वापरकर्ता आढळला नाही.");
                }

                if (user.IsLocked)
                {
                    return BadRequest("हे खाते लॉक झालेले आहे. कृपया ॲडमिनिस्ट्रेटरशी संपर्क साधा.");
                }

                if (!user.IsActive)
                {
                    return BadRequest("हे खाते निष्क्रिय आहे.");
                }

                string hashToVerify = user.PasswordHash;
                if (!string.IsNullOrEmpty(hashToVerify) && hashToVerify.StartsWith("$2y$"))
                {
                    hashToVerify = "$2a$" + hashToVerify.Substring(4);
                }

                bool isCurrentPasswordValid = false;
                try
                {
                    if (!string.IsNullOrEmpty(hashToVerify) && (hashToVerify.StartsWith("$2a$") || hashToVerify.StartsWith("$2b$") || hashToVerify.StartsWith("$2y$")))
                    {
                        isCurrentPasswordValid = BCrypt.Net.BCrypt.Verify(request.CurrentPassword, hashToVerify);
                    }
                    else if ((_env?.IsDevelopment() ?? false) && user.Username == "admin" && request.CurrentPassword == "Shri@2026")
                    {
                        isCurrentPasswordValid = true;
                    }
                }
                catch
                {
                    isCurrentPasswordValid = false;
                }

                if (!isCurrentPasswordValid)
                {
                    return BadRequest("चालू पासवर्ड चुकीचा आहे.");
                }

                // Update password
                user.PasswordHash = BCrypt.Net.BCrypt.HashPassword(request.NewPassword);
                user.RequirePasswordChange = false;
                user.LastPasswordChangeDate = DateTime.Now;
                user.FailedLoginAttempts = 0;

                // Log into AuditLog
                _context.AuditLogs.Add(new AuditLog
                {
                    UserID = user.UserID,
                    Username = user.Username,
                    Action = "PASSWORD_CHANGE",
                    EntityName = "User",
                    EntityID = user.UserID.ToString(),
                    Timestamp = DateTime.Now,
                    IPAddress = HttpContext.Connection.RemoteIpAddress?.ToString() ?? "Unknown",
                    Details = $"Password successfully changed by user {user.Username}",
                    Status = "Success"
                });

                await _context.SaveChangesAsync();

                return Ok(new { message = "पासवर्ड यशस्वीरित्या बदलला आहे!" });
            }
            catch (Exception ex)
            {
                return StatusCode(500, $"पासवर्ड बदलताना त्रुटी आली: {ex.Message}");
            }
        }

        [Authorize]
        [HttpPost("switch-branch")]
        public async Task<ActionResult<SwitchBranchResponseDto>> SwitchBranch([FromBody] SwitchBranchRequestDto request)
        {
            try
            {
                var userClaim = User.FindFirst(ClaimTypes.NameIdentifier) ?? User.FindFirst("UserID") ?? User.FindFirst("sub");
                if (userClaim == null || !int.TryParse(userClaim.Value, out int userId))
                {
                    return Unauthorized("कृपया पुन्हा लॉगिन करा.");
                }

                var user = await _context.Users
                    .Include(u => u.Role)
                    .FirstOrDefaultAsync(u => u.UserID == userId);

                if (user == null || !user.IsActive || user.IsLocked)
                {
                    return Unauthorized("युझर खाते अवैध किंवा लॉक केलेले आहे.");
                }

                // Strict Role-based access: Only HO/Admin/SuperAdmin/Auditor can switch branches
                string userRole = user.Role?.RoleName ?? "User";
                if (!UserContextExtensions.IsHeadOfficeRole(userRole))
                {
                    return StatusCode(403, "आपल्या पदाला (Role) इतर शाखेत स्विच करण्याची परवानगी नाही. केवळ मुख्य कार्यालय/ॲडमिनला ही परवानगी आहे.");
                }

                var targetBranch = await _context.Branches.FindAsync(request.TargetBranchID);
                if (targetBranch == null || !targetBranch.IsActive)
                {
                    return BadRequest("निवडलेली शाखा अस्तित्वात नाही किंवा निष्क्रिय आहे.");
                }

                DateTime istToday = new BusinessDateGuardService(_context).GetIstToday();
                var activeFy = await Helpers.FinancialYearResolverHelper.ResolveActiveFinancialYearAsync(_context, istToday, null, User);

                DateTime? sessionBusinessDate = null;
                if (Request?.Headers != null && Request.Headers.TryGetValue("X-Business-Date", out var hdrDateVals))
                {
                    var rawHdr = hdrDateVals.FirstOrDefault();
                    if (!string.IsNullOrWhiteSpace(rawHdr) && DateTime.TryParse(rawHdr, out var parsedHdr) && parsedHdr.Year >= 2000)
                    {
                        sessionBusinessDate = parsedHdr.Date;
                    }
                }
                if (!sessionBusinessDate.HasValue)
                {
                    var claimVal = User?.FindFirst("BusinessDate")?.Value;
                    if (!string.IsNullOrWhiteSpace(claimVal) && DateTime.TryParse(claimVal, out var parsedClaim) && parsedClaim.Year >= 2000)
                    {
                        sessionBusinessDate = parsedClaim.Date;
                    }
                }

                var lastClosedRecord = await _context.BranchDayEndStatuses
                    .Where(b => b.BranchID == request.TargetBranchID && b.IsDayClosed && b.BusinessDate.Year >= 2000)
                    .OrderByDescending(b => b.BusinessDate)
                    .FirstOrDefaultAsync();

                var oldestUnclosedRecord = await _context.BranchDayEndStatuses
                    .Where(b => b.BranchID == request.TargetBranchID && !b.IsDayClosed && b.BusinessDate.Year >= 2000
                             && (lastClosedRecord == null || b.BusinessDate > lastClosedRecord.BusinessDate))
                    .OrderBy(b => b.BusinessDate)
                    .FirstOrDefaultAsync();

                DateTime businessDate;
                bool sessionDateClosedInTarget = sessionBusinessDate.HasValue && (
                    (lastClosedRecord != null && sessionBusinessDate.Value <= lastClosedRecord.BusinessDate.Date) ||
                    await _context.BranchDayEndStatuses.AnyAsync(b => b.BranchID == request.TargetBranchID && b.BusinessDate.Date == sessionBusinessDate.Value && b.IsDayClosed));

                if (sessionBusinessDate.HasValue && sessionBusinessDate.Value <= istToday && !sessionDateClosedInTarget)
                {
                    businessDate = sessionBusinessDate.Value;
                }
                else if (oldestUnclosedRecord != null && oldestUnclosedRecord.BusinessDate.Date <= istToday)
                {
                    businessDate = oldestUnclosedRecord.BusinessDate.Date;
                }
                else if (lastClosedRecord != null)
                {
                    businessDate = lastClosedRecord.BusinessDate.Date.AddDays(1);
                }
                else
                {
                    businessDate = activeFy?.StartDate.Date ?? istToday;
                }

                if (businessDate.Date > istToday)
                {
                    return BadRequest($"शाखा '{targetBranch.BranchName}' साठी आजचा दिवस ({istToday:dd/MM/yyyy}) आधीच दिवसअखेर करून बंद झालेला आहे. भविष्यातील तारखेवर ({businessDate:dd/MM/yyyy}) कामकाज करता येणार नाही.");
                }

                var jwt = _tokenService.CreateStaffToken(user, targetBranch.BranchID, activeFy?.FinancialYearID ?? 1, businessDate);

                user.ActiveSessionToken = jwt;

                _context.AuditLogs.Add(new AuditLog
                {
                    UserID = user.UserID,
                    Username = user.Username,
                    Action = "BRANCH_SWITCH",
                    EntityName = "Branch",
                    EntityID = targetBranch.BranchID.ToString(),
                    Timestamp = DateTime.Now,
                    IPAddress = HttpContext.Connection.RemoteIpAddress?.ToString() ?? "Unknown",
                    Details = $"User '{user.Username}' switched operational branch to '{targetBranch.BranchName}' (BranchID: {targetBranch.BranchID})",
                    Status = "Success"
                });

                await _context.SaveChangesAsync();
                AuthSessionCacheHelper.InvalidateUser(_cache, user.UserID);

                return Ok(new SwitchBranchResponseDto
                {
                    Token = jwt,
                    BranchID = targetBranch.BranchID,
                    BranchName = targetBranch.BranchName,
                    BusinessDate = businessDate.ToString("yyyy-MM-dd"),
                    Message = $"शाखा यशस्वीरित्या बदलली: {targetBranch.BranchName}"
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, $"शाखा बदलताना त्रुटी आली: {ex.Message}");
            }
        }

        private static string NormalizeDigits(string? value)
        {
            if (string.IsNullOrWhiteSpace(value)) return string.Empty;
            var chars = value.Where(char.IsDigit).ToArray();
            string digits = new string(chars);
            return digits.Length > 10 ? digits.Substring(digits.Length - 10) : digits;
        }

        private static string NormalizeCif(string? value)
        {
            if (string.IsNullOrWhiteSpace(value)) return string.Empty;
            return value.Replace("-", "").Replace(" ", "").Trim().ToUpperInvariant();
        }

        // Temporary Customer Portal Login (Testing Phase - without SMS OTP)
        private async Task<ActionResult<LoginResponseDto>> LoginCustomerInternalAsync(LoginRequestDto request)
        {
            string cleanId = (request.Username ?? string.Empty).Trim();
            string normDigits = NormalizeDigits(cleanId);
            string normCif = NormalizeCif(cleanId);
            if (string.IsNullOrWhiteSpace(cleanId) || normDigits == "0000000000")
            {
                return BadRequest("कृपया वैध मोबाईल नंबर किंवा CIF क्रमांक प्रविष्ट करा.");
            }

            var candidates = await _context.Customers
                .Include(c => c.Branch)
                .Where(c => !c.IsDeleted && c.Status != null && c.Status.ToUpper() == "ACTIVE" &&
                    ((!string.IsNullOrEmpty(normCif) && c.CIFNo != null && c.CIFNo.Replace("-", "").Replace(" ", "").ToUpper() == normCif) ||
                     (normDigits.Length == 10 && c.MobileNo != null && c.MobileNo.EndsWith(normDigits)) ||
                     (c.MobileNo != null && c.MobileNo == cleanId)))
                .Take(20)
                .ToListAsync();

            var customer = candidates.FirstOrDefault(c => !string.IsNullOrEmpty(normCif) && NormalizeCif(c.CIFNo) == normCif)
                ?? candidates.FirstOrDefault(c => normDigits.Length == 10 && NormalizeDigits(c.MobileNo) == normDigits)
                ?? candidates.FirstOrDefault();

            if (customer == null)
            {
                return Unauthorized("नोंदणीकृत खातेदार आढळला नाही किंवा खाते निष्क्रिय आहे.");
            }

            if (customer.IsPortalLocked)
            {
                return Unauthorized("अनेक चुकीच्या प्रयत्नांमुळे खातेदार लॉगिन लॉक झाले आहे. कृपया शाखेशी संपर्क साधा.");
            }

            bool isValid = false;
            if (!string.IsNullOrEmpty(customer.PortalPinHash))
            {
                string hash = customer.PortalPinHash.StartsWith("$2y$")
                    ? "$2a$" + customer.PortalPinHash.Substring(4)
                    : customer.PortalPinHash;
                try { isValid = BCrypt.Net.BCrypt.Verify(request.Password, hash); }
                catch { isValid = false; }
            }
            else if (!string.IsNullOrWhiteSpace(customer.CIFNo) &&
                     string.Equals(request.Password.Trim(), customer.CIFNo.Trim(), StringComparison.OrdinalIgnoreCase))
            {
                // First-time temporary testing login using CIF No as initial PIN, auto-upgraded to BCrypt
                customer.PortalPinHash = BCrypt.Net.BCrypt.HashPassword(request.Password.Trim());
                isValid = true;
            }
            else
            {
                return Unauthorized("तुमचा पोर्टल mPIN सेट केलेला नाही. कृपया खालील 'तात्पुरता mPIN सेट करा' वापरून मोबाईल व CIF क्र. ने पिन सेट करा.");
            }

            if (!isValid)
            {
                customer.PortalFailedAttempts++;
                if (customer.PortalFailedAttempts >= 5)
                {
                    customer.IsPortalLocked = true;
                }
                await _context.SaveChangesAsync();
                return Unauthorized(customer.IsPortalLocked
                    ? "अनेक चुकीच्या प्रयत्नांमुळे खातेदार लॉगिन लॉक झाले आहे."
                    : "चुकीचा मोबाईल नंबर / CIF किंवा mPIN.");
            }

            return await IssueCustomerTokenResponseAsync(customer, request.BranchID, request.FinancialYearID);
        }

        [AllowAnonymous]
        [EnableRateLimiting("AuthRateLimit")]
        [HttpPost("customer/activate-temp-pin")]
        public async Task<ActionResult<LoginResponseDto>> ActivateCustomerTempPin([FromBody] CustomerTempActivatePinDto dto)
        {
            string mobile = (dto.MobileNo ?? string.Empty).Trim();
            string cif = (dto.CifNo ?? string.Empty).Trim();
            string pin = (dto.NewPin ?? string.Empty).Trim();
            string normMobile = NormalizeDigits(mobile);
            string normCif = NormalizeCif(cif);

            if (string.IsNullOrWhiteSpace(normMobile) || normMobile == "0000000000" || string.IsNullOrWhiteSpace(normCif))
            {
                return BadRequest("कृपया वैध नोंदणीकृत मोबाईल नंबर आणि CIF क्रमांक प्रविष्ट करा.");
            }

            if (pin.Length < 4 || pin.Length > 12)
            {
                return BadRequest("mPIN किमान ४ ते १२ अंकांचा असणे आवश्यक आहे.");
            }

            var candidates = await _context.Customers
                .Include(c => c.Branch)
                .Where(c => !c.IsDeleted && c.Status != null && c.Status.ToUpper() == "ACTIVE" &&
                    c.CIFNo != null && c.CIFNo.Replace("-", "").Replace(" ", "").ToUpper() == normCif)
                .Take(20)
                .ToListAsync();

            var customer = candidates.FirstOrDefault(c =>
                (normMobile.Length == 10 && NormalizeDigits(c.MobileNo) == normMobile) ||
                string.Equals((c.MobileNo ?? string.Empty).Trim(), mobile, StringComparison.Ordinal));

            if (customer == null)
            {
                return Unauthorized("मोबाईल नंबर आणि CIF क्रमांक शाखेच्या नोंदीशी जुळत नाहीत.");
            }

            if (customer.IsPortalLocked)
            {
                return Unauthorized("खातेदार पोर्टल लॉक आहे. कृपया शाखेशी संपर्क साधा.");
            }

            customer.PortalPinHash = BCrypt.Net.BCrypt.HashPassword(pin);
            customer.PortalFailedAttempts = 0;

            return await IssueCustomerTokenResponseAsync(customer, 0, 0);
        }

        [Authorize(Roles = "Admin,SuperAdmin,HeadOffice,HO_Manager,Manager,BranchManager")]
        [HttpPost("customer/{customerId:int}/set-temp-pin")]
        public async Task<IActionResult> AdminSetCustomerTempPin(int customerId, [FromBody] AdminSetCustomerPinDto dto)
        {
            string pin = (dto.Pin ?? string.Empty).Trim();
            if (pin.Length < 4 || pin.Length > 12)
            {
                return BadRequest(new { message = "mPIN किमान ४ ते १२ अंकांचा असावा." });
            }

            var customer = await _context.Customers.FirstOrDefaultAsync(c => c.CustomerID == customerId && !c.IsDeleted);
            if (customer == null) return NotFound(new { message = "खातेदार आढळला नाही." });
            if (!User.CanAccessBranch(customer.BranchID))
            {
                return StatusCode(403, new { message = "इतर शाखेतील खातेदाराचा पिन बदलण्याची परवानगी नाही." });
            }

            customer.PortalPinHash = BCrypt.Net.BCrypt.HashPassword(pin);
            customer.PortalFailedAttempts = 0;
            customer.IsPortalLocked = false;
            customer.PortalSessionToken = null;
            await _context.SaveChangesAsync();
            AuthSessionCacheHelper.InvalidateCustomer(_cache, customer.CustomerID);

            return Ok(new { message = $"खातेदार '{customer.FullName}' साठी तात्पुरता mPIN यशस्वीरीत्या सेट केला आहे." });
        }

        private async Task<ActionResult<LoginResponseDto>> IssueCustomerTokenResponseAsync(Customer customer, int requestedBranchId, int requestedFyId)
        {
            int branchId = customer.BranchID > 0 ? customer.BranchID : 1;
            if (requestedBranchId > 0 && requestedBranchId != branchId)
            {
                return StatusCode(403, "खातेदार केवळ आपल्या मूळ शाखेतूनच लॉगिन करू शकतो.");
            }

            var branch = await _context.Branches.FindAsync(branchId)
                         ?? await _context.Branches.FirstOrDefaultAsync()
                         ?? new Branch { BranchID = 1, BranchName = "Main Branch" };
            var fy = await Helpers.FinancialYearResolverHelper.ResolveActiveFinancialYearAsync(
                         _context,
                         null,
                         requestedFyId > 0 ? requestedFyId : null);

            var dateGuard = new BusinessDateGuardService(_context);
            var (bizDate, _) = await dateGuard.GetBranchBusinessDateAsync(branch.BranchID);

            var jwt = _tokenService.CreateCustomerToken(customer, branch.BranchID, fy?.FinancialYearID ?? 1, bizDate);
            customer.PortalFailedAttempts = 0;
            customer.IsPortalLocked = false;
            customer.PortalSessionToken = jwt;
            await _context.SaveChangesAsync();
            AuthSessionCacheHelper.InvalidateCustomer(_cache, customer.CustomerID);

            return Ok(new LoginResponseDto
            {
                Token = jwt,
                Username = customer.FullName,
                Role = "CUSTOMER",
                CustomerId = customer.CustomerID,
                CifNo = customer.CIFNo ?? string.Empty,
                MobileNo = customer.MobileNo ?? string.Empty,
                BranchID = branch.BranchID,
                DefaultBranchID = branch.BranchID,
                BranchName = branch.BranchName,
                FinancialYearID = fy?.FinancialYearID ?? 1,
                FinancialYearCode = fy?.YearCode ?? "2026-2027",
                BusinessDate = bizDate.ToString("yyyy-MM-dd"),
                RequirePasswordChange = false
            });
        }

        private async Task<ActionResult<LoginResponseDto>> CompleteStaffLoginAsync(
            User user,
            int requestedBranchId,
            int requestedFyId,
            DateTime? requestedBusinessDate,
            string auditStatus)
        {
            var fy = await Helpers.FinancialYearResolverHelper.ResolveActiveFinancialYearAsync(
                         _context,
                         requestedBusinessDate,
                         requestedFyId > 0 ? requestedFyId : null);
            if (fy != null && fy.IsClosed)
            {
                return BadRequest($"आर्थिक वर्ष {fy.YearCode} मॅन्युअली लॉक / बंद (Closed) करण्यात आले आहे. बंद आर्थिक वर्षात लॉगिन करता येत नाही.");
            }

            string effectiveRole = user.Role?.RoleName ?? "User";
            bool isHoRole = UserContextExtensions.IsHeadOfficeRole(effectiveRole);

            int effectiveBranchId = requestedBranchId;
            if (!isHoRole)
            {
                if (!user.DefaultBranchID.HasValue || user.DefaultBranchID.Value <= 0)
                {
                    await LogAudit(user.UserID, "Failed - No Default Branch Assigned");
                    return BadRequest("आपल्या युझर खात्याला कोणतीही शाखा नेमलेली नाही. कृपया मुख्य कार्यालय / ॲडमिनकडून आपल्या खात्याला DefaultBranchID नेमून घ्या.");
                }

                if (effectiveBranchId > 0 && effectiveBranchId != user.DefaultBranchID.Value)
                {
                    string assignedBranchName = user.DefaultBranch?.BranchName ?? $"शाखा #{user.DefaultBranchID.Value}";
                    await LogAudit(user.UserID, $"Failed - Cross-Branch Login Blocked (Requested {effectiveBranchId}, Assigned {user.DefaultBranchID.Value})");
                    return StatusCode(403, $"शाखा सुरक्षा नियम: आपली नेमणूक '{assignedBranchName}' या शाखेत आहे. आपण इतर शाखेत लॉगिन करू शकत नाही.");
                }

                effectiveBranchId = user.DefaultBranchID.Value;
            }

            var branch = await _context.Branches.FindAsync(effectiveBranchId)
                         ?? (isHoRole ? await _context.Branches.FirstOrDefaultAsync() : null);

            if (fy == null || branch == null || !branch.IsActive)
            {
                return BadRequest("Invalid or Inactive Financial Year / Branch selected.");
            }

            int effectiveFyId = fy.FinancialYearID;
            effectiveBranchId = branch.BranchID;

            var loginDateGuard = new BusinessDateGuardService(_context);
            DateTime istToday = loginDateGuard.GetIstToday();

            DateTime businessDate;
            if (requestedBusinessDate.HasValue && requestedBusinessDate.Value != default)
            {
                var targetDate = requestedBusinessDate.Value.Date;

                if (targetDate.Year < 2000 || targetDate.Year > 2099)
                {
                    return BadRequest($"अवैध तारीख! वर्ष {targetDate.Year} स्वीकारले जाणार नाही. कृपया योग्य वर्ष (2000 ते 2099 दरम्यान) प्रविष्ट करा.");
                }

                if (targetDate > istToday)
                {
                    await LogAudit(user.UserID, $"Failed - Future Business Date Blocked ({targetDate:yyyy-MM-dd})");
                    return BadRequest($"भविष्यातील कामकाजाच्या तारखेवर ({targetDate:dd/MM/yyyy}) लॉगिन करता येणार नाही! आजची कमाल अनुमत तारीख {istToday:dd/MM/yyyy} आहे.");
                }

                if (targetDate < fy.StartDate.Date || targetDate > fy.EndDate.Date)
                {
                    return BadRequest($"कामकाजाची तारीख ({targetDate:dd/MM/yyyy}) निवडलेल्या आर्थिक वर्षाच्या ({fy.YearCode}: {fy.StartDate:dd/MM/yyyy} ते {fy.EndDate:dd/MM/yyyy}) मर्यादेत असणे आवश्यक आहे.");
                }

                var closedRecord = await _context.BranchDayEndStatuses
                    .FirstOrDefaultAsync(b => b.BranchID == effectiveBranchId
                                           && b.BusinessDate.Date == targetDate
                                           && b.IsDayClosed);
                if (closedRecord != null)
                {
                    return BadRequest($"दिनांक {targetDate:dd/MM/yyyy} चा दिवस आधीच दिवसअखेर (Day End) करून बंद करण्यात आला आहे. बंद तारखेवर लॉगिन करता येणार नाही. कृपया चालू उघडी तारीख निवडा.");
                }

                var lastClosedRecord = await _context.BranchDayEndStatuses
                    .Where(b => b.BranchID == effectiveBranchId && b.IsDayClosed && b.BusinessDate.Year >= 2000)
                    .OrderByDescending(b => b.BusinessDate)
                    .FirstOrDefaultAsync();

                if (lastClosedRecord != null && targetDate <= lastClosedRecord.BusinessDate.Date)
                {
                    return BadRequest($"दिनांक {targetDate:dd/MM/yyyy} हा शेवटच्या बंद झालेल्या दिवसापेक्षा ({lastClosedRecord.BusinessDate:dd/MM/yyyy}) जुना दिवस आहे. बंद किंवा जुन्या तारखेवर लॉगिन करता येणार नाही.");
                }

                businessDate = targetDate;
            }
            else
            {
                var lastClosedAuto = await _context.BranchDayEndStatuses
                    .Where(b => b.BranchID == effectiveBranchId && b.IsDayClosed && b.BusinessDate.Year >= 2000)
                    .OrderByDescending(b => b.BusinessDate)
                    .FirstOrDefaultAsync();

                var unclosedAuto = await _context.BranchDayEndStatuses
                    .Where(b => b.BranchID == effectiveBranchId && !b.IsDayClosed && b.BusinessDate.Year >= 2000
                             && (lastClosedAuto == null || b.BusinessDate > lastClosedAuto.BusinessDate))
                    .OrderBy(b => b.BusinessDate)
                    .FirstOrDefaultAsync();

                if (unclosedAuto != null && unclosedAuto.BusinessDate.Date <= istToday)
                {
                    businessDate = unclosedAuto.BusinessDate.Date;
                }
                else if (lastClosedAuto != null)
                {
                    businessDate = lastClosedAuto.BusinessDate.Date.AddDays(1);
                }
                else
                {
                    businessDate = fy.StartDate.Date > istToday ? istToday : fy.StartDate.Date;
                }

                if (businessDate.Date > istToday)
                {
                    await LogAudit(user.UserID, $"Failed - Future Auto Business Date Blocked ({businessDate:yyyy-MM-dd})");
                    return BadRequest($"दिनांक {istToday:dd/MM/yyyy} चा दिवस आधीच दिवसअखेर (Day End) करून बंद करण्यात आला आहे. पुढील दिवसाचे कामकाज उद्या ({businessDate:dd/MM/yyyy}) सुरू करता येईल.");
                }
            }

            var lastClosedForBranch = await _context.BranchDayEndStatuses
                .Where(b => b.BranchID == effectiveBranchId && b.IsDayClosed && b.BusinessDate.Year >= 2000)
                .OrderByDescending(b => b.BusinessDate)
                .FirstOrDefaultAsync();

            var oldestUnclosedRecord = await _context.BranchDayEndStatuses
                .Where(b => b.BranchID == effectiveBranchId && !b.IsDayClosed && b.BusinessDate.Year >= 2000
                         && (lastClosedForBranch == null || b.BusinessDate > lastClosedForBranch.BusinessDate))
                .OrderBy(b => b.BusinessDate)
                .FirstOrDefaultAsync();

            if (oldestUnclosedRecord == null)
            {
                DateTime initialOpenDate = lastClosedForBranch != null
                    ? lastClosedForBranch.BusinessDate.Date.AddDays(1)
                    : businessDate.Date;

                if (initialOpenDate.Date > istToday)
                {
                    return BadRequest($"दिनांक {istToday:dd/MM/yyyy} चा दिवस आधीच बंद झालेला असून भविष्यातील तारखेवर ({initialOpenDate:dd/MM/yyyy}) कामकाज सुरू करता येत नाही.");
                }

                oldestUnclosedRecord = new BranchDayEndStatus
                {
                    BranchID = effectiveBranchId,
                    BusinessDate = initialOpenDate,
                    IsDayClosed = false
                };
                _context.BranchDayEndStatuses.Add(oldestUnclosedRecord);
                await _context.SaveChangesAsync();
            }

            var jwt = _tokenService.CreateStaffToken(user, effectiveBranchId, effectiveFyId, businessDate);

            user.ActiveSessionToken = jwt;
            await _context.SaveChangesAsync();
            AuthSessionCacheHelper.InvalidateUser(_cache, user.UserID);

            await LogAudit(user.UserID, auditStatus);

            return Ok(new LoginResponseDto
            {
                Token = jwt,
                Username = user.Username,
                Role = UserContextExtensions.NormalizeRoleClaim(user.Role?.RoleName),
                BranchID = effectiveBranchId,
                DefaultBranchID = user.DefaultBranchID ?? effectiveBranchId,
                BranchName = branch.BranchName,
                FinancialYearID = effectiveFyId,
                FinancialYearCode = fy.YearCode,
                BusinessDate = businessDate.ToString("yyyy-MM-dd"),
                RequirePasswordChange = user.RequirePasswordChange
            });
        }

        // ==================== PASSWORDLESS BIOMETRIC (WEBAUTHN / FINGERPRINT) ENDPOINTS ====================

        [Authorize]
        [HttpPost("biometric/register-options")]
        public async Task<IActionResult> BiometricRegisterOptions([FromBody] BiometricRegisterOptionsRequestDto? request = null)
        {
            int userId = User.GetUserId();
            if (userId <= 0) return Unauthorized("लॉगिन सेशन अवैध आहे.");

            var user = await _context.Users.AsNoTracking().FirstOrDefaultAsync(u => u.UserID == userId && u.IsActive);
            if (user == null) return Unauthorized("सक्रिय युजर आढळला नाही.");

            var originHeader = Request?.Headers["Origin"].FirstOrDefault();
            var rpId = _webAuthnService.ResolveRpId(Request?.Host.Host, originHeader);
            var challenge = _webAuthnService.IssueChallenge("register", user.UserID, rpId);

            var existingIds = await _context.UserBiometricCredentials
                .AsNoTracking()
                .Where(c => c.UserID == user.UserID && c.IsActive)
                .Select(c => c.CredentialIdBase64)
                .ToListAsync();

            var userHandle = WebAuthnService.Base64UrlEncode(Encoding.UTF8.GetBytes($"user:{user.UserID}"));

            return Ok(new
            {
                challenge,
                rpId,
                rpName = "SmartBanking CBS",
                userId = userHandle,
                username = user.Username,
                displayName = user.Username,
                excludeCredentialIds = existingIds
            });
        }

        [Authorize]
        [HttpPost("biometric/register-verify")]
        public async Task<IActionResult> BiometricRegisterVerify([FromBody] BiometricRegisterVerifyRequestDto request)
        {
            int userId = User.GetUserId();
            if (userId <= 0) return Unauthorized("लॉगिन सेशन अवैध आहे.");

            if (request == null ||
                string.IsNullOrWhiteSpace(request.Challenge) ||
                string.IsNullOrWhiteSpace(request.CredentialId) ||
                string.IsNullOrWhiteSpace(request.ClientDataJSON) ||
                string.IsNullOrWhiteSpace(request.AuthenticatorData) ||
                string.IsNullOrWhiteSpace(request.PublicKeySpki))
            {
                return BadRequest(new { message = "अपूर्ण फिंगरप्रिंट नोंदणी डेटा." });
            }

            var user = await _context.Users.AsNoTracking().FirstOrDefaultAsync(u => u.UserID == userId && u.IsActive);
            if (user == null) return Unauthorized("सक्रिय युजर आढळला नाही.");

            int activeCount = await _context.UserBiometricCredentials.CountAsync(c => c.UserID == userId && c.IsActive);
            if (activeCount >= 5)
            {
                return BadRequest(new { message = "एका युजरसाठी कमाल ५ फिंगरप्रिंट डिव्हाइसेस जोडता येतात. कृपया जुने डिव्हाइस आधी काढून टाका." });
            }

            var originHeader = Request?.Headers["Origin"].FirstOrDefault();
            var rpId = _webAuthnService.ResolveRpId(Request?.Host.Host, originHeader);
            int alg = request.PublicKeyAlgorithm != 0 ? request.PublicKeyAlgorithm : -7;

            var (isValid, error, signCount) = _webAuthnService.VerifyRegistration(
                request.Challenge,
                userId,
                rpId,
                request.ClientDataJSON,
                request.AuthenticatorData,
                request.PublicKeySpki,
                alg);

            if (!isValid)
            {
                return BadRequest(new { message = error ?? "फिंगरप्रिंट नोंदणी पडताळणी अयशस्वी झाली." });
            }

            var duplicate = await _context.UserBiometricCredentials
                .FirstOrDefaultAsync(c => c.CredentialIdBase64 == request.CredentialId);
            if (duplicate != null)
            {
                if (duplicate.UserID != userId)
                {
                    return BadRequest(new { message = "हा फिंगरप्रिंट आधीच दुसऱ्या युजरसाठी नोंदवलेला आहे." });
                }
                duplicate.PublicKeyBase64 = request.PublicKeySpki;
                duplicate.PublicKeyAlgorithm = alg;
                duplicate.SignCount = signCount;
                duplicate.DeviceName = string.IsNullOrWhiteSpace(request.DeviceName) ? "My Device" : request.DeviceName.Trim();
                duplicate.RpId = rpId;
                duplicate.IsActive = true;
                duplicate.LastUsedOn = DateTime.Now;
            }
            else
            {
                _context.UserBiometricCredentials.Add(new UserBiometricCredential
                {
                    UserID = userId,
                    CredentialIdBase64 = request.CredentialId,
                    PublicKeyBase64 = request.PublicKeySpki,
                    PublicKeyAlgorithm = alg,
                    SignCount = signCount,
                    DeviceName = string.IsNullOrWhiteSpace(request.DeviceName) ? "My Device" : request.DeviceName.Trim(),
                    RpId = rpId,
                    CreatedOn = DateTime.Now,
                    IsActive = true
                });
            }

            _context.AuditLogs.Add(new AuditLog
            {
                UserID = userId,
                Username = user.Username,
                Action = "BIOMETRIC_REGISTERED",
                EntityName = "UserBiometricCredential",
                EntityID = userId.ToString(),
                Timestamp = DateTime.Now,
                IPAddress = HttpContext?.Connection?.RemoteIpAddress?.ToString() ?? "Unknown",
                Details = $"Fingerprint registered on device '{request.DeviceName ?? "My Device"}' (RP: {rpId})",
                Status = "Success"
            });

            await _context.SaveChangesAsync();

            return Ok(new { message = "फिंगरप्रिंट लॉगिन यशस्वीरीत्या नोंदवले गेले!" });
        }

        [Authorize]
        [HttpGet("biometric/credentials")]
        public async Task<IActionResult> GetBiometricCredentials([FromQuery] int? userId = null)
        {
            int currentUserId = User.GetUserId();
            bool isAdmin = User.IsHeadOfficeAdmin();
            int targetUserId = (userId.HasValue && userId.Value > 0 && isAdmin) ? userId.Value : currentUserId;

            var list = await _context.UserBiometricCredentials
                .AsNoTracking()
                .Where(c => c.UserID == targetUserId && c.IsActive)
                .OrderByDescending(c => c.CreatedOn)
                .Select(c => new
                {
                    c.CredentialID,
                    c.UserID,
                    c.DeviceName,
                    c.RpId,
                    c.CreatedOn,
                    c.LastUsedOn
                })
                .ToListAsync();

            return Ok(list);
        }

        [Authorize]
        [HttpDelete("biometric/credentials/{id:int}")]
        public async Task<IActionResult> RevokeBiometricCredential(int id)
        {
            int currentUserId = User.GetUserId();
            bool isAdmin = User.IsHeadOfficeAdmin();

            var cred = await _context.UserBiometricCredentials.FirstOrDefaultAsync(c => c.CredentialID == id && c.IsActive);
            if (cred == null) return NotFound(new { message = "फिंगरप्रिंट नोंद सापडली नाही." });

            if (cred.UserID != currentUserId && !isAdmin)
            {
                return Forbid();
            }

            cred.IsActive = false;
            _context.AuditLogs.Add(new AuditLog
            {
                UserID = currentUserId,
                Username = User.GetUsername(),
                Action = "BIOMETRIC_REVOKED",
                EntityName = "UserBiometricCredential",
                EntityID = id.ToString(),
                Timestamp = DateTime.Now,
                IPAddress = HttpContext?.Connection?.RemoteIpAddress?.ToString() ?? "Unknown",
                Details = $"Revoked fingerprint device '{cred.DeviceName}' for UserID={cred.UserID}",
                Status = "Success"
            });
            await _context.SaveChangesAsync();

            return Ok(new { message = "फिंगरप्रिंट डिव्हाइस यशस्वीरीत्या काढून टाकले गेले." });
        }

        [AllowAnonymous]
        [EnableRateLimiting("AuthRateLimit")]
        [HttpPost("biometric/login-options")]
        public async Task<IActionResult> BiometricLoginOptions([FromBody] BiometricLoginOptionsRequestDto request)
        {
            if (request == null || string.IsNullOrWhiteSpace(request.Username))
            {
                return BadRequest(new { message = "कृपया फिंगरप्रिंट लॉगिनसाठी युजरनेम प्रविष्ट करा." });
            }

            var cleanUsername = request.Username.Trim();
            var user = await _context.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Username == cleanUsername);
            if (user == null || !user.IsActive)
            {
                return NotFound(new { message = "या युजरसाठी फिंगरप्रिंट नोंदवलेले नाही. कृपया आधी पासवर्डने लॉगिन करून फिंगरप्रिंट सेटअप करा." });
            }

            if (user.IsLocked)
            {
                return Unauthorized("तुमचे खाते लॉक आहे. कृपया ॲडमिनिस्ट्रेटरशी संपर्क साधा.");
            }

            var originHeader = Request?.Headers["Origin"].FirstOrDefault();
            var rpId = _webAuthnService.ResolveRpId(Request?.Host.Host, originHeader);

            var credIds = await _context.UserBiometricCredentials
                .AsNoTracking()
                .Where(c => c.UserID == user.UserID && c.IsActive && (c.RpId == rpId || c.RpId == ""))
                .Select(c => c.CredentialIdBase64)
                .ToListAsync();

            if (!credIds.Any())
            {
                return NotFound(new { message = $"'{cleanUsername}' साठी या डिव्हाइस/डोमेनवर फिंगरप्रिंट जोडलेले नाही. कृपया आधी पासवर्डने लॉगिन करून 'फिंगरप्रिंट सेटअप' मध्ये नोंदणी करा." });
            }

            var challenge = _webAuthnService.IssueChallenge("login", user.UserID, rpId);

            return Ok(new
            {
                challenge,
                rpId,
                allowCredentialIds = credIds
            });
        }

        [AllowAnonymous]
        [EnableRateLimiting("AuthRateLimit")]
        [HttpPost("biometric/login-verify")]
        public async Task<ActionResult<LoginResponseDto>> BiometricLoginVerify([FromBody] BiometricLoginVerifyRequestDto request)
        {
            if (request == null ||
                string.IsNullOrWhiteSpace(request.Challenge) ||
                string.IsNullOrWhiteSpace(request.CredentialId) ||
                string.IsNullOrWhiteSpace(request.ClientDataJSON) ||
                string.IsNullOrWhiteSpace(request.AuthenticatorData) ||
                string.IsNullOrWhiteSpace(request.Signature))
            {
                return BadRequest("अपूर्ण फिंगरप्रिंट लॉगिन डेटा.");
            }

            var cred = await _context.UserBiometricCredentials
                .Include(c => c.User!)
                    .ThenInclude(u => u.Role)
                .Include(c => c.User!)
                    .ThenInclude(u => u.DefaultBranch)
                .FirstOrDefaultAsync(c => c.CredentialIdBase64 == request.CredentialId && c.IsActive);

            if (cred == null || cred.User == null)
            {
                return Unauthorized("नोंदवलेले फिंगरप्रिंट सापडले नाही. कृपया पासवर्डने लॉगिन करा.");
            }

            var user = cred.User;
            if (!user.IsActive)
            {
                await LogAudit(user.UserID, "Biometric Failed - Account Inactive");
                return Unauthorized("तुमचे खाते निष्क्रिय (Inactive) आहे.");
            }

            if (user.IsLocked)
            {
                await LogAudit(user.UserID, "Biometric Failed - Account Locked");
                return Unauthorized("तुमचे खाते लॉक आहे. कृपया ॲडमिनिस्ट्रेटरशी संपर्क साधा.");
            }

            var originHeader = Request?.Headers["Origin"].FirstOrDefault();
            var rpId = _webAuthnService.ResolveRpId(Request?.Host.Host, originHeader);

            var (isValid, error, newSignCount) = _webAuthnService.VerifyAssertion(
                request.Challenge,
                rpId,
                cred.PublicKeyBase64,
                cred.PublicKeyAlgorithm,
                cred.SignCount,
                request.ClientDataJSON,
                request.AuthenticatorData,
                request.Signature);

            if (!isValid)
            {
                await LogAudit(user.UserID, $"Biometric Failed - {error}");
                return Unauthorized(error ?? "फिंगरप्रिंट पडताळणी अयशस्वी झाली.");
            }

            cred.SignCount = newSignCount;
            cred.LastUsedOn = DateTime.Now;
            user.FailedLoginAttempts = 0;
            user.LastLoginDate = DateTime.Now;

            _context.AuditLogs.Add(new AuditLog
            {
                UserID = user.UserID,
                Username = user.Username,
                Action = "BIOMETRIC_LOGIN_SUCCESS",
                EntityName = "UserBiometricCredential",
                EntityID = cred.CredentialID.ToString(),
                Timestamp = DateTime.Now,
                IPAddress = HttpContext?.Connection?.RemoteIpAddress?.ToString() ?? "Unknown",
                Details = $"Passwordless fingerprint login via '{cred.DeviceName}' (RP: {rpId})",
                Status = "Success"
            });

            await _context.SaveChangesAsync();

            return await CompleteStaffLoginAsync(
                user,
                request.BranchID,
                request.FinancialYearID,
                request.BusinessDate,
                "Success (Biometric)");
        }

        private async Task LogAudit(int userId, string status)

        {
            if (userId <= 0) return;
            var audit = new UserLoginAudit
            {
                UserID = userId,
                LoginTime = DateTime.Now,
                Status = status,
                IPAddress = HttpContext.Connection.RemoteIpAddress?.ToString() ?? "Unknown"
            };
            _context.UserLoginAudits.Add(audit);
            await _context.SaveChangesAsync();
        }
    }

    public class BiometricRegisterOptionsRequestDto
    {
        public string? DeviceName { get; set; }
    }

    public class BiometricRegisterVerifyRequestDto
    {
        public string Challenge { get; set; } = string.Empty;
        public string CredentialId { get; set; } = string.Empty;
        public string ClientDataJSON { get; set; } = string.Empty;
        public string AuthenticatorData { get; set; } = string.Empty;
        public string PublicKeySpki { get; set; } = string.Empty;
        public int PublicKeyAlgorithm { get; set; } = -7;
        public string? DeviceName { get; set; }
    }

    public class BiometricLoginOptionsRequestDto
    {
        public string Username { get; set; } = string.Empty;
    }

    public class BiometricLoginVerifyRequestDto
    {
        public string Challenge { get; set; } = string.Empty;
        public string CredentialId { get; set; } = string.Empty;
        public string ClientDataJSON { get; set; } = string.Empty;
        public string AuthenticatorData { get; set; } = string.Empty;
        public string Signature { get; set; } = string.Empty;
        public int BranchID { get; set; }
        public int FinancialYearID { get; set; }
        public DateTime? BusinessDate { get; set; }
    }
}
