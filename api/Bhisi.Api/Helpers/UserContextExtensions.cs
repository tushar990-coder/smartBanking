using System;
using System.Globalization;
using System.Linq;
using System.Security.Claims;
using Microsoft.AspNetCore.Http;

namespace Bhisi.Api.Helpers
{
    public static class UserContextExtensions
    {
        /// <summary>
        /// Returns true if the role represents the highest-authority Super Administrator role.
        /// </summary>
        public static bool IsSuperAdminRole(string? roleName)
        {
            if (string.IsNullOrWhiteSpace(roleName)) return false;
            string trimmed = roleName.Trim();
            return trimmed.Equals("SuperAdmin", StringComparison.OrdinalIgnoreCase) ||
                   trimmed.Equals("Super Admin", StringComparison.OrdinalIgnoreCase) ||
                   trimmed.Equals("Super_Admin", StringComparison.OrdinalIgnoreCase);
        }

        /// <summary>
        /// Returns true if the role represents an Administrator role (Admin / SystemAdmin).
        /// </summary>
        public static bool IsAdminRole(string? roleName)
        {
            if (string.IsNullOrWhiteSpace(roleName)) return false;
            string trimmed = roleName.Trim();
            return trimmed.Equals("Admin", StringComparison.OrdinalIgnoreCase) ||
                   trimmed.Equals("SystemAdmin", StringComparison.OrdinalIgnoreCase);
        }

        /// <summary>
        /// Normalizes Super Admin variants to canonical "SuperAdmin" for [Authorize(Roles = ...)] compatibility.
        /// </summary>
        public static string NormalizeRoleClaim(string? roleName)
        {
            if (string.IsNullOrWhiteSpace(roleName)) return "User";
            if (IsSuperAdminRole(roleName)) return "SuperAdmin";
            return roleName.Trim();
        }

        /// <summary>
        /// Determines whether the authenticated user holds the SuperAdmin role.
        /// </summary>
        public static bool IsSuperAdmin(this ClaimsPrincipal? user)
        {
            if (user == null) return false;
            return IsSuperAdminRole(user.GetUserRole());
        }

        /// <summary>
        /// Single Source of Truth for Head Office / Multi-Branch roles.
        /// Non-HO roles (Manager, BranchManager, Cashier, Clerk, Accountant, User, AGENT) are strictly locked to DefaultBranchID.
        /// </summary>
        public static bool IsHeadOfficeRole(string? roleName)
        {
            if (string.IsNullOrWhiteSpace(roleName)) return false;

            string trimmed = roleName.Trim();
            return trimmed.Equals("Admin", StringComparison.OrdinalIgnoreCase) ||
                   trimmed.Equals("SuperAdmin", StringComparison.OrdinalIgnoreCase) ||
                   trimmed.Equals("Super Admin", StringComparison.OrdinalIgnoreCase) ||
                   trimmed.Equals("HeadOffice", StringComparison.OrdinalIgnoreCase) ||
                   trimmed.Equals("HO_Manager", StringComparison.OrdinalIgnoreCase) ||
                   trimmed.Equals("HO Manager", StringComparison.OrdinalIgnoreCase) ||
                   trimmed.Equals("Auditor", StringComparison.OrdinalIgnoreCase) ||
                   trimmed.Equals("GeneralManager", StringComparison.OrdinalIgnoreCase) ||
                   trimmed.Equals("CEO", StringComparison.OrdinalIgnoreCase) ||
                   trimmed.Equals("SystemAdmin", StringComparison.OrdinalIgnoreCase) ||
                   trimmed.Equals("Chairman", StringComparison.OrdinalIgnoreCase);
        }

        /// <summary>
        /// Determines whether the authenticated user has Head Office or Administrative privileges across branches.
        /// STRICT CBS RULE: Privilege is based on user ROLE, NEVER on operating BranchID == 1.
        /// </summary>
        public static bool IsHeadOfficeAdmin(this ClaimsPrincipal? user)
        {
            if (user == null) return false;

            var roleClaim = user.FindFirst(ClaimTypes.Role)?.Value 
                            ?? user.FindFirst("Role")?.Value 
                            ?? user.FindFirst("role")?.Value;

            return IsHeadOfficeRole(roleClaim);
        }

        /// <summary>
        /// Returns true if the authenticated user is a branch-level operator locked to their DefaultBranchID.
        /// </summary>
        public static bool IsBranchLockedUser(this ClaimsPrincipal? user)
        {
            return user != null && !user.IsHeadOfficeAdmin();
        }

        /// <summary>
        /// Extracts the authenticated user's operating BranchID from the JWT token claims.
        /// </summary>
        public static int GetOperatingBranchId(this ClaimsPrincipal? user)
        {
            if (user == null) return 1;

            var branchClaim = user.FindFirst("BranchID")?.Value 
                              ?? user.FindFirst("branchId")?.Value 
                              ?? user.FindFirst("DefaultBranchID")?.Value
                              ?? user.FindFirst("branch")?.Value;

            if (!string.IsNullOrEmpty(branchClaim) && int.TryParse(branchClaim, out int bid) && bid > 0)
            {
                return bid;
            }

            return 1;
        }

        /// <summary>
        /// Resolves the effective BranchID for a request.
        /// If user is Head Office Admin and requests a specific branch, that branch is permitted.
        /// Otherwise, branch operator is strictly locked to their operating BranchID.
        /// </summary>
        public static int ResolveBranchId(this ClaimsPrincipal? user, int? requestedBranchId)
        {
            return user.ResolveRequiredBranchId(requestedBranchId);
        }

        /// <summary>
        /// Resolves optional BranchID for filtering reports/queries.
        /// If user is Head Office Admin: allows null (Consolidated / All Branches) or a specific branch.
        /// If user is a branch operator: strictly forces their operating BranchID, preventing data leaks.
        /// </summary>
        public static int? ResolveOptionalBranchId(this ClaimsPrincipal? user, int? requestedBranchId)
        {
            if (user == null) return requestedBranchId;

            if (user.IsHeadOfficeAdmin())
            {
                // Head Office / Admin is allowed to view Consolidated (null) or a specific branch
                return requestedBranchId;
            }

            // Branch users are strictly locked to their assigned operating branch
            return user.GetOperatingBranchId();
        }

        /// <summary>
        /// Resolves required BranchID for transactional writes (e.g. creating vouchers, loans, accounts).
        /// If user is Head Office Admin and requests a specific valid branch, it is permitted.
        /// Otherwise, branch operator is strictly locked to their operating BranchID.
        /// </summary>
        public static int ResolveRequiredBranchId(this ClaimsPrincipal? user, int? requestedBranchId)
        {
            int operatingBranch = user.GetOperatingBranchId();

            if (user != null && user.IsHeadOfficeAdmin() && requestedBranchId.HasValue && requestedBranchId.Value > 0)
            {
                return requestedBranchId.Value;
            }

            return operatingBranch;
        }

        /// <summary>
        /// Validates whether the authenticated user has permission to read or modify a specific branch.
        /// </summary>
        public static bool CanAccessBranch(this ClaimsPrincipal? user, int targetBranchId)
        {
            if (user == null) return false;
            if (user.IsHeadOfficeAdmin()) return true;
            if (targetBranchId <= 0) return false;

            return user.GetOperatingBranchId() == targetBranchId;
        }

        /// <summary>
        /// Extracts the authenticated user's FinancialYearID from the JWT token claims.
        /// </summary>
        public static int? GetFinancialYearId(this ClaimsPrincipal? user)
        {
            if (user == null) return null;

            var fyClaim = user.FindFirst("FinancialYearID")?.Value
                          ?? user.FindFirst("financialYearId")?.Value
                          ?? user.FindFirst("FinancialYearId")?.Value;

            if (!string.IsNullOrEmpty(fyClaim) && int.TryParse(fyClaim, out int fyId) && fyId > 0)
            {
                return fyId;
            }

            return null;
        }

        /// <summary>
        /// Extracts UserID from Claims.
        /// </summary>
        public static int GetUserId(this ClaimsPrincipal? user)
        {
            if (user == null) return 1;

            var idClaim = user.FindFirst(ClaimTypes.NameIdentifier)?.Value 
                          ?? user.FindFirst("UserID")?.Value 
                          ?? user.FindFirst("sub")?.Value 
                          ?? user.FindFirst("id")?.Value;

            if (!string.IsNullOrEmpty(idClaim) && int.TryParse(idClaim, out int uid) && uid > 0)
            {
                return uid;
            }

            return 1;
        }

        /// <summary>
        /// Extracts Username from Claims.
        /// </summary>
        public static string GetUsername(this ClaimsPrincipal? user)
        {
            if (user == null) return "System";

            return user.FindFirst(ClaimTypes.Name)?.Value 
                   ?? user.FindFirst("Username")?.Value 
                   ?? "System";
        }

        /// <summary>
        /// Extracts User Role from Claims.
        /// </summary>
        public static string GetUserRole(this ClaimsPrincipal? user)
        {
            if (user == null) return string.Empty;

            return user.FindFirst(ClaimTypes.Role)?.Value 
                   ?? user.FindFirst("Role")?.Value 
                   ?? user.FindFirst("role")?.Value 
                   ?? string.Empty;
        }

        /// <summary>
        /// Checks whether the user has Manager, HeadOffice, or Admin authority.
        /// </summary>
        public static bool IsManagerOrAdmin(this ClaimsPrincipal? user)
        {
            if (user == null) return false;
            if (user.IsHeadOfficeAdmin()) return true;

            var role = user.GetUserRole();
            return role.Equals("Manager", StringComparison.OrdinalIgnoreCase) ||
                   role.Equals("BranchManager", StringComparison.OrdinalIgnoreCase) ||
                   role.Equals("Branch_Manager", StringComparison.OrdinalIgnoreCase);
        }

        private static bool TryParseBusinessDate(string? rawDate, out DateTime parsedDate)
        {
            parsedDate = default;
            if (string.IsNullOrWhiteSpace(rawDate)) return false;

            string trimmed = rawDate.Trim();
            if (DateTime.TryParseExact(
                    trimmed,
                    new[] { "yyyy-MM-dd", "yyyy-MM-ddTHH:mm:ss", "yyyy-MM-ddTHH:mm:ss.fffZ", "dd/MM/yyyy", "dd-MM-yyyy" },
                    CultureInfo.InvariantCulture,
                    DateTimeStyles.AllowWhiteSpaces,
                    out var exact) && exact.Year >= 2000)
            {
                parsedDate = exact.Date;
                return true;
            }

            if (DateTime.TryParse(trimmed, CultureInfo.InvariantCulture, DateTimeStyles.AllowWhiteSpaces, out var general) &&
                general.Year >= 2000)
            {
                parsedDate = general.Date;
                return true;
            }

            return false;
        }

        /// <summary>
        /// Resolves the active Session Business Date from X-Business-Date header (updated on EOD / branch switch)
        /// or falls back to the JWT "BusinessDate" claim. Returns null if neither is present.
        /// </summary>
        public static DateTime? GetSessionBusinessDate(this ClaimsPrincipal? user, HttpRequest? request = null)
        {
            if (request?.Headers != null && request.Headers.TryGetValue("X-Business-Date", out var hdrVals))
            {
                if (TryParseBusinessDate(hdrVals.FirstOrDefault(), out var hdrDate))
                {
                    return hdrDate;
                }
            }

            if (user != null)
            {
                var claimVal = user.FindFirst("BusinessDate")?.Value
                               ?? user.FindFirst("businessDate")?.Value;
                if (TryParseBusinessDate(claimVal, out var claimDate))
                {
                    return claimDate;
                }
            }

            return null;
        }

        /// <summary>
        /// Returns inclusive end-of-day timestamp (23:59:59.9999999) for the active Session Business Date,
        /// or null when no Session Business Date is present on the request/token.
        /// </summary>
        public static DateTime? ResolveSessionCutoffEnd(this ClaimsPrincipal? user, HttpRequest? request = null)
        {
            var sessionDate = user.GetSessionBusinessDate(request);
            return sessionDate.HasValue
                ? DateTime.SpecifyKind(sessionDate.Value.Date.AddDays(1).AddTicks(-1), DateTimeKind.Unspecified)
                : null;
        }

        /// <summary>
        /// Clamps a requested date to the active Session Business Date (min(requestedDate, sessionDate)).
        /// If requestedDate is null and a Session Business Date exists, returns sessionDate.
        /// </summary>
        public static DateTime? ClampToSessionDate(this ClaimsPrincipal? user, DateTime? requestedDate, HttpRequest? request = null)
        {
            var sessionDate = user.GetSessionBusinessDate(request);
            if (!sessionDate.HasValue)
            {
                return requestedDate?.Date;
            }

            if (!requestedDate.HasValue || requestedDate.Value.Year < 2000)
            {
                return sessionDate.Value;
            }

            return requestedDate.Value.Date > sessionDate.Value
                ? sessionDate.Value
                : requestedDate.Value.Date;
        }

        /// <summary>
        /// Resolves an inclusive range end timestamp (end-of-day), clamped to Session Business Date when present.
        /// </summary>
        public static DateTime ResolveSessionRangeEnd(
            this ClaimsPrincipal? user,
            DateTime? requestedToDate,
            DateTime fallbackDate,
            HttpRequest? request = null)
        {
            DateTime baseDate = (requestedToDate.HasValue && requestedToDate.Value.Year >= 2000)
                ? requestedToDate.Value.Date
                : fallbackDate.Date;

            var sessionDate = user.GetSessionBusinessDate(request);
            if (sessionDate.HasValue && baseDate > sessionDate.Value)
            {
                baseDate = sessionDate.Value;
            }

            return DateTime.SpecifyKind(baseDate.AddDays(1).AddTicks(-1), DateTimeKind.Unspecified);
        }

        /// <summary>
        /// Clamps a date to real calendar Today (DateTime.Today) so future/tomorrow dates (&gt; Today) are never exposed in reports.
        /// </summary>
        public static DateTime CapAtRealToday(DateTime date)
        {
            var d = date.Date;
            var today = DateTime.Today;
            return d > today ? today : d;
        }

        /// <summary>
        /// Resolves an optional report upper-bound date capped at DateTime.Today (even when requestedDate is null, returns DateTime.Today so tomorrow's data never appears).
        /// </summary>
        public static DateTime ResolveReportUpperBoundToday(DateTime? requestedDate)
        {
            if (requestedDate.HasValue && requestedDate.Value.Year >= 1900)
            {
                return CapAtRealToday(requestedDate.Value);
            }

            return DateTime.Today;
        }

        /// <summary>
        /// Returns inclusive end-of-day timestamp (23:59:59.9999999) for DateTime.Today.
        /// </summary>
        public static DateTime ResolveRealTodayCutoffEnd()
        {
            return DateTime.SpecifyKind(DateTime.Today.AddDays(1).AddTicks(-1), DateTimeKind.Unspecified);
        }

        /// <summary>
        /// Resolves a report date without clamping an explicit user-selected date to Session Business Date,
        /// while strictly capping at DateTime.Today so tomorrow/future dates are never returned.
        /// Uses Session Business Date ONLY as the default when requestedDate is null or default/invalid (&lt; year 1900).
        /// </summary>
        public static DateTime? ResolveReportDate(
            this ClaimsPrincipal? user,
            DateTime? requestedDate,
            HttpRequest? request = null)
        {
            if (requestedDate.HasValue && requestedDate.Value.Year >= 1900)
            {
                return CapAtRealToday(requestedDate.Value);
            }

            var sessionDate = user.GetSessionBusinessDate(request);
            return sessionDate.HasValue ? CapAtRealToday(sessionDate.Value) : null;
        }

        /// <summary>
        /// Resolves a non-null report date capped at DateTime.Today: explicit requestedDate if valid (&gt;= year 1900),
        /// otherwise active Session Business Date, otherwise fallback (or DateTime.Today).
        /// </summary>
        public static DateTime ResolveReportDateOrDefault(
            this ClaimsPrincipal? user,
            DateTime? requestedDate,
            HttpRequest? request = null,
            DateTime? fallback = null)
        {
            var resolved = user.ResolveReportDate(requestedDate, request)
                ?? (fallback.HasValue && fallback.Value.Year >= 1900 ? fallback.Value.Date : DateTime.Today);
            return CapAtRealToday(resolved);
        }

        /// <summary>
        /// Resolves an inclusive end-of-day cutoff (23:59:59.9999999) for a report query,
        /// always capped at DateTime.Today end-of-day so tomorrow/future rows never appear.
        /// </summary>
        public static DateTime? ResolveReportCutoffEnd(
            this ClaimsPrincipal? user,
            DateTime? requestedDate,
            HttpRequest? request = null)
        {
            var effectiveDate = user.ResolveReportDate(requestedDate, request) ?? DateTime.Today;
            return DateTime.SpecifyKind(CapAtRealToday(effectiveDate).AddDays(1).AddTicks(-1), DateTimeKind.Unspecified);
        }

        /// <summary>
        /// Resolves an inclusive range end timestamp (end-of-day) for report date ranges,
        /// honoring explicit requestedToDate without clamping to Session Business Date, while capping at DateTime.Today.
        /// </summary>
        public static DateTime ResolveReportRangeEnd(
            this ClaimsPrincipal? user,
            DateTime? requestedToDate,
            DateTime fallbackDate,
            HttpRequest? request = null)
        {
            DateTime baseDate = (requestedToDate.HasValue && requestedToDate.Value.Year >= 1900)
                ? requestedToDate.Value.Date
                : fallbackDate.Date;

            baseDate = CapAtRealToday(baseDate);
            return DateTime.SpecifyKind(baseDate.AddDays(1).AddTicks(-1), DateTimeKind.Unspecified);
        }
    }
}
