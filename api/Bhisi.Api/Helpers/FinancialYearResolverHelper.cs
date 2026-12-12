using System;
using System.Linq;
using System.Security.Claims;
using System.Threading.Tasks;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace Bhisi.Api.Helpers
{
    /// <summary>
    /// Deterministic resolver for FinancialYear when multiple open Financial Years
    /// can remain active simultaneously (until manually closed/locked).
    /// </summary>
    public static class FinancialYearResolverHelper
    {
        public static async Task<FinancialYear?> ResolveActiveFinancialYearAsync(
            AppDbContext context,
            DateTime? referenceDate = null,
            int? preferredFinancialYearId = null,
            ClaimsPrincipal? user = null)
        {
            if (context == null) throw new ArgumentNullException(nameof(context));

            var allYears = await context.FinancialYears
                .AsNoTracking()
                .OrderByDescending(f => f.StartDate)
                .ThenByDescending(f => f.FinancialYearID)
                .ToListAsync();

            if (allYears.Count == 0)
            {
                return null;
            }

            // 1. Explicit FinancialYearID (if open)
            if (preferredFinancialYearId.HasValue && preferredFinancialYearId.Value > 0)
            {
                var explicitFy = allYears.FirstOrDefault(f => f.FinancialYearID == preferredFinancialYearId.Value && !f.IsClosed)
                                 ?? allYears.FirstOrDefault(f => f.FinancialYearID == preferredFinancialYearId.Value);
                if (explicitFy != null)
                {
                    return explicitFy;
                }
            }

            // 2. Match by transaction / business referenceDate if provided
            if (referenceDate.HasValue && referenceDate.Value.Year >= 2000)
            {
                DateTime refDay = referenceDate.Value.Date;
                var byDate = allYears
                    .Where(f => refDay >= f.StartDate.Date && refDay <= f.EndDate.Date)
                    .OrderByDescending(f => !f.IsClosed)
                    .ThenByDescending(f => f.IsActive)
                    .ThenByDescending(f => f.StartDate)
                    .FirstOrDefault();

                if (byDate != null)
                {
                    return byDate;
                }
            }

            // 3. Respect logged-in user's JWT FinancialYearID claim if that FY is open & active
            int? claimFyId = user?.GetFinancialYearId();
            if (claimFyId.HasValue && claimFyId.Value > 0)
            {
                var claimFy = allYears.FirstOrDefault(f => f.FinancialYearID == claimFyId.Value && !f.IsClosed && f.IsActive)
                              ?? allYears.FirstOrDefault(f => f.FinancialYearID == claimFyId.Value && !f.IsClosed);
                if (claimFy != null)
                {
                    return claimFy;
                }
            }

            // 4. Latest Active & Open FY -> Latest Open FY -> Latest FY overall
            return allYears.FirstOrDefault(f => f.IsActive && !f.IsClosed)
                   ?? allYears.FirstOrDefault(f => f.IsActive)
                   ?? allYears.FirstOrDefault(f => !f.IsClosed)
                   ?? allYears.First();
        }

        public static string FormatShortFyCode(FinancialYear? fy, string defaultCode = "26-27")
        {
            if (fy == null || string.IsNullOrWhiteSpace(fy.YearCode))
            {
                return defaultCode;
            }

            var parts = fy.YearCode.Split('-');
            if (parts.Length == 2)
            {
                string p1 = parts[0].Trim();
                string p2 = parts[1].Trim();
                string y1 = p1.Length >= 2 ? p1.Substring(p1.Length - 2) : p1.PadLeft(2, '0');
                string y2 = p2.Length >= 2 ? p2.Substring(p2.Length - 2) : p2.PadLeft(2, '0');
                return $"{y1}-{y2}";
            }

            return fy.YearCode.Replace(" ", "");
        }
    }
}
