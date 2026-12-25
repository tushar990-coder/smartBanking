using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Bhisi.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace Bhisi.Api.Helpers
{
    /// <summary>
    /// Centralized Core Banking guard that blocks live operational transactions
    /// on dates belonging to a closed Financial Year or a closed Branch Day-End (EOD).
    /// Historical opening-balance / migration endpoints must NOT invoke this guard.
    /// </summary>
    public static class TransactionDateGuardHelper
    {
        public static async Task<string?> ValidateOpenBranchDateAsync(
            AppDbContext context,
            int branchId,
            DateTime transactionDate,
            string operationLabel = "व्यवहार")
        {
            DateTime dateOnly = transactionDate.Date;
            int targetBranchId = branchId > 0 ? branchId : 1;

            // 1. Check Closed Financial Year
            var closedFy = await context.FinancialYears
                .AsNoTracking()
                .FirstOrDefaultAsync(fy => fy.IsClosed && dateOnly >= fy.StartDate.Date && dateOnly <= fy.EndDate.Date);
            if (closedFy != null)
            {
                return $"दिनांक {dateOnly:dd/MM/yyyy} ही बंद झालेल्या आर्थिक वर्षात ({closedFy.YearCode}) मोडते. बंद आर्थिक वर्षात {operationLabel} करता येत नाही.";
            }

            // 2. Check Closed Branch Day-End (matching BusinessDateGuardService.IsDateClosedAsync)
            var lastClosed = await context.BranchDayEndStatuses
                .AsNoTracking()
                .Where(b => b.BranchID == targetBranchId && b.IsDayClosed && b.BusinessDate.Year >= 2000)
                .OrderByDescending(b => b.BusinessDate)
                .Select(b => (DateTime?)b.BusinessDate.Date)
                .FirstOrDefaultAsync();

            bool isDayClosed = (lastClosed.HasValue && dateOnly <= lastClosed.Value) ||
                await context.BranchDayEndStatuses
                    .AsNoTracking()
                    .AnyAsync(b => b.BranchID == targetBranchId && b.BusinessDate.Date == dateOnly && b.IsDayClosed);

            if (isDayClosed)
            {
                var branchName = await context.Branches
                    .AsNoTracking()
                    .Where(b => b.BranchID == targetBranchId)
                    .Select(b => b.BranchName)
                    .FirstOrDefaultAsync();
                string branchLabel = string.IsNullOrWhiteSpace(branchName) ? $"शाखा #{targetBranchId}" : branchName;
                return $"शाखा '{branchLabel}' साठी दिनांक {dateOnly:dd/MM/yyyy} ची दिवसअखेर (Day-End) पूर्ण झाली आहे. बंद तारखेवर {operationLabel} करता येत नाही.";
            }

            return null;
        }

        public static async Task<string?> ValidateOpenBranchesDateAsync(
            AppDbContext context,
            IEnumerable<int> branchIds,
            DateTime transactionDate,
            string operationLabel = "व्यवहार")
        {
            var distinctBranches = (branchIds ?? Array.Empty<int>())
                .Where(id => id > 0)
                .Distinct()
                .ToList();

            if (distinctBranches.Count == 0)
            {
                distinctBranches.Add(1);
            }

            foreach (var bid in distinctBranches)
            {
                var err = await ValidateOpenBranchDateAsync(context, bid, transactionDate, operationLabel);
                if (err != null)
                {
                    return err;
                }
            }

            return null;
        }
    }
}
