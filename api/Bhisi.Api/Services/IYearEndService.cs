using System;
using System.Collections.Generic;
using System.Threading.Tasks;

namespace Bhisi.Api.Services
{
    public class YearEndBranchEodCheckDto
    {
        public int BranchID { get; set; }
        public string BranchCode { get; set; } = string.Empty;
        public string BranchName { get; set; } = string.Empty;
        public DateTime? LastClosedDate { get; set; }
        public bool IsEodClosedForFyEnd { get; set; }
    }

    public class YearEndBranchPendingDto
    {
        public int BranchID { get; set; }
        public string BranchCode { get; set; } = string.Empty;
        public string BranchName { get; set; } = string.Empty;
        public int PendingCount { get; set; }
    }

    public class YearEndPreCloseCheckResult
    {
        public bool CanClose { get; set; }
        public int? FinancialYearID { get; set; }
        public string YearCode { get; set; } = string.Empty;
        public DateTime? StartDate { get; set; }
        public DateTime? EndDate { get; set; }
        public int TotalActiveBranches { get; set; }
        public int ClosedEodBranchCount { get; set; }
        public List<YearEndBranchEodCheckDto> UnclosedBranches { get; set; } = new();
        public int PendingVoucherCount { get; set; }
        public List<YearEndBranchPendingDto> PendingByBranch { get; set; } = new();
        public decimal IbtNetBalance { get; set; }
        public bool IsIbtBalanced { get; set; }
        public List<string> BlockingReasons { get; set; } = new();
    }

    public class YearEndCloseResult
    {
        public bool Success { get; set; }
        public string Message { get; set; } = string.Empty;
        public string? ClosedYearCode { get; set; }
        public string? NextYearCode { get; set; }
        public List<string> ClosingVoucherNos { get; set; } = new();
        public List<string> BlockingReasons { get; set; } = new();
    }

    public interface IYearEndService
    {
        Task<bool> CloseFinancialYearAsync(int branchId, int closedByUserId);
        Task<object> GetYearEndStatusAsync(int branchId);
        Task<YearEndPreCloseCheckResult> EvaluatePreCloseChecksAsync(int? financialYearId = null);
        Task<YearEndCloseResult> CloseFinancialYearWithChecksAsync(int closedByUserId, int? financialYearId = null);
    }
}
