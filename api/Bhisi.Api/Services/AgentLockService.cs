using System;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Bhisi.Api.Data;
using Bhisi.Api.Models;

namespace Bhisi.Api.Services
{
    public class AgentLockService : IAgentLockService
    {
        private readonly AppDbContext _context;

        public AgentLockService(AppDbContext context)
        {
            _context = context;
        }

        public async Task<AgentLockStatusResult> GetLockStatusAsync(int agentId)
        {
            var agent = await _context.PigmyAgents.FirstOrDefaultAsync(a => a.PigmyAgentID == agentId);
            if (agent == null)
            {
                return new AgentLockStatusResult
                {
                    AgentId = agentId,
                    Status = "LOCKED",
                    PendingCash = 0,
                    MaxCashLimit = 20000m,
                    Message = "एजंट सापडला नाही (Agent not found)."
                };
            }

            if (agent.Status != "Active")
            {
                return new AgentLockStatusResult
                {
                    AgentId = agentId,
                    Status = "LOCKED",
                    PendingCash = 0,
                    MaxCashLimit = agent.MaxCashLimit > 0 ? agent.MaxCashLimit : 20000m,
                    Message = "एजंट खाते निष्क्रिय किंवा निलंबित आहे (Agent account is inactive/suspended)."
                };
            }

            decimal maxLimit = agent.MaxCashLimit > 0 ? agent.MaxCashLimit : 20000.00m;

            // 1. Total CASH collections by Agent across ALL doorstep products (excluding direct branch counter/bulk vouchered rows & opening imports)
            var depositVoucherIdsQuery = _context.PigmyAgentCashDeposits
                .Where(d => d.AgentId == agentId && d.VoucherId.HasValue)
                .Select(d => d.VoucherId!.Value);

            var totalPigmyCash = await _context.PigmyCollections
                .Where(c => c.AgentId == agentId &&
                            c.CollectionSource != "OPENING_IMPORT" &&
                            (c.PaymentMode == null || c.PaymentMode == "" || c.PaymentMode.ToUpper() == "CASH") &&
                            (c.RemittanceDepositId != null ||
                             !c.IsVoucherGenerated ||
                             c.VoucherId == null ||
                             depositVoucherIdsQuery.Contains(c.VoucherId.Value)))
                .SumAsync(c => (decimal?)c.CollectionAmount) ?? 0m;

            var totalLoanCash = await _context.LoanCollections
                .Where(c => c.AgentID == agentId && c.CollectionSource == "AGENT_MOBILE" && (c.PaymentMode == null || c.PaymentMode == "" || c.PaymentMode.ToUpper() == "CASH"))
                .SumAsync(c => (decimal?)c.TotalAmountReceived) ?? 0m;

            var totalSavingCash = await _context.SavingTransactions
                .Where(t => t.AgentID == agentId && t.CollectionSource == "AGENT_MOBILE" && t.TransactionType == "Deposit" &&
                            (t.PaymentMode == null || t.PaymentMode == "" || t.PaymentMode.ToUpper() == "CASH"))
                .SumAsync(t => (decimal?)t.Amount) ?? 0m;

            var totalRdCash = await _context.RdTransactions
                .Where(t => t.AgentID == agentId && t.CollectionSource == "AGENT_MOBILE" && t.TransactionType == "Installment")
                .SumAsync(t => (decimal?)t.PrincipalAmount) ?? 0m;

            decimal totalCashCollected = totalPigmyCash + totalLoanCash + totalSavingCash + totalRdCash;

            // 2. Total Cash remitted to branch by Agent
            var totalCashRemitted = await _context.PigmyAgentCashDeposits
                .Where(d => d.AgentId == agentId)
                .SumAsync(d => (decimal?)d.Amount) ?? 0m;

            decimal pendingCash = totalCashCollected - totalCashRemitted;
            if (pendingCash < 0) pendingCash = 0m;

            bool isLocked = pendingCash > maxLimit;
            string message = isLocked
                ? $"Agent locked. Pending cash (₹{pendingCash:N2}) exceeds ₹{maxLimit:N2} limit. Please remit cash to branch."
                : "Agent active and allowed to collect.";

            // 3. Time Rule: Lock if there are pending cash collections older than MaxLockDays (IST date-based across all products)
            if (!isLocked && pendingCash > 0)
            {
                var lastDepositDate = await _context.PigmyAgentCashDeposits
                    .Where(d => d.AgentId == agentId)
                    .OrderByDescending(d => d.DepositDate)
                    .Select(d => (DateTime?)d.DepositDate)
                    .FirstOrDefaultAsync();

                var pigmyOldestQuery = _context.PigmyCollections
                    .Where(c => c.AgentId == agentId && !c.IsVoucherGenerated && (c.PaymentMode == null || c.PaymentMode == "" || c.PaymentMode.ToUpper() == "CASH"));
                var loanOldestQuery = _context.LoanCollections
                    .Where(c => c.AgentID == agentId && c.CollectionSource == "AGENT_MOBILE" && c.RemittanceDepositId == null && (c.PaymentMode == null || c.PaymentMode == "" || c.PaymentMode.ToUpper() == "CASH"));
                var savingOldestQuery = _context.SavingTransactions
                    .Where(t => t.AgentID == agentId && t.CollectionSource == "AGENT_MOBILE" && t.TransactionType == "Deposit" && t.RemittanceDepositId == null && (t.PaymentMode == null || t.PaymentMode == "" || t.PaymentMode.ToUpper() == "CASH"));
                var rdOldestQuery = _context.RdTransactions
                    .Where(t => t.AgentID == agentId && t.CollectionSource == "AGENT_MOBILE" && t.TransactionType == "Installment" && t.RemittanceDepositId == null);

                if (lastDepositDate.HasValue)
                {
                    var cutoff = lastDepositDate.Value.Date;
                    pigmyOldestQuery = pigmyOldestQuery.Where(c => c.CollectionDate.Date > cutoff);
                    loanOldestQuery = loanOldestQuery.Where(c => c.CollectionDate.Date > cutoff);
                    savingOldestQuery = savingOldestQuery.Where(t => t.TransactionDate.Date > cutoff);
                    rdOldestQuery = rdOldestQuery.Where(t => t.TransactionDate.Date > cutoff);
                }

                var candidateDates = new[]
                {
                    await pigmyOldestQuery.OrderBy(c => c.CollectionDate).Select(c => (DateTime?)c.CollectionDate).FirstOrDefaultAsync(),
                    await loanOldestQuery.OrderBy(c => c.CollectionDate).Select(c => (DateTime?)c.CollectionDate).FirstOrDefaultAsync(),
                    await savingOldestQuery.OrderBy(t => t.TransactionDate).Select(t => (DateTime?)t.TransactionDate).FirstOrDefaultAsync(),
                    await rdOldestQuery.OrderBy(t => t.TransactionDate).Select(t => (DateTime?)t.TransactionDate).FirstOrDefaultAsync()
                }
                .Where(d => d.HasValue)
                .Select(d => d!.Value.Date)
                .ToList();

                if (candidateDates.Any())
                {
                    var oldestDate = candidateDates.Min();
                    DateTime istToday;
                    try
                    {
                        var istZone = TimeZoneInfo.FindSystemTimeZoneById("India Standard Time");
                        istToday = TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, istZone).Date;
                    }
                    catch
                    {
                        istToday = DateTime.UtcNow.AddHours(5.5).Date;
                    }

                    if ((istToday - oldestDate).TotalDays >= agent.MaxLockDays)
                    {
                        isLocked = true;
                        message = $"Agent locked. You have pending cash collections older than {agent.MaxLockDays} days. Please remit pending cash (₹{pendingCash:N2}) to branch.";
                    }
                }
            }

            return new AgentLockStatusResult
            {
                AgentId = agentId,
                Status = isLocked ? "LOCKED" : "ALLOWED",
                PendingCash = pendingCash,
                MaxCashLimit = maxLimit,
                Message = message
            };
        }

        public async Task<(bool IsAllowed, string? ErrorMessage)> ValidateCollectionAllowedAsync(int agentId, decimal incomingAmount, string paymentMode)
        {
            // UPI collections bypass physical cash risk lock
            if (!string.IsNullOrWhiteSpace(paymentMode) && paymentMode.ToUpper() == "UPI")
            {
                return (true, null);
            }

            var lockStatus = await GetLockStatusAsync(agentId);
            if (lockStatus.IsLocked)
            {
                return (false, lockStatus.Message);
            }

            return (true, null);
        }
    }
}
