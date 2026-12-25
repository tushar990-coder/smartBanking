using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Bhisi.Api.Data;
using Bhisi.Api.Helpers;
using Bhisi.Api.Models;

namespace Bhisi.Api.Services
{
    public class YearEndService : IYearEndService
    {
        private readonly AppDbContext _context;

        public YearEndService(AppDbContext context)
        {
            _context = context;
        }

        private static string NormalizeGroupNature(string? raw)
        {
            if (string.IsNullOrWhiteSpace(raw)) return string.Empty;
            string s = raw.Trim().ToLowerInvariant();
            if (s.Contains("asset") || s.Contains("मालमत्ता") || s.Contains("येणे") || s.Contains("संपत्ती")) return "Assets";
            if (s.Contains("liabilit") || s.Contains("देयता") || s.Contains("देणे") || s.Contains("भांडवल") || s.Contains("capital") || s.Contains("निधी")) return "Liabilities";
            if (s.Contains("income") || s.Contains("revenue") || s.Contains("उत्पन्न") || s.Contains("जमा")) return "Income";
            if (s.Contains("expense") || s.Contains("expenditure") || s.Contains("खर्च") || s.Contains("नावे")) return "Expenses";
            return string.Empty;
        }

        private static string ResolveGroupRootNature(int groupId, List<AccountGroup> allGroups)
        {
            var currentGroup = allGroups.FirstOrDefault(g => g.GroupID == groupId);
            int guard = 0;
            while (currentGroup != null && guard++ < 25)
            {
                string n = NormalizeGroupNature(currentGroup.NatureOfGroup);
                if (!string.IsNullOrEmpty(n))
                {
                    return n;
                }
                if (currentGroup.ParentGroupID.HasValue)
                {
                    currentGroup = allGroups.FirstOrDefault(g => g.GroupID == currentGroup.ParentGroupID.Value);
                }
                else
                {
                    break;
                }
            }
            return "Assets";
        }

        private static bool IsOperationalVoucher(Voucher v)
        {
            if (string.Equals(v.VoucherType, "Opening", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(v.VoucherType, "Opening Balance", StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }

            string vNo = v.VoucherNo ?? string.Empty;
            if (vNo.StartsWith("OB-", StringComparison.OrdinalIgnoreCase) ||
                vNo.StartsWith("JV-OP-", StringComparison.OrdinalIgnoreCase) ||
                vNo.StartsWith("JV-FD-OP-", StringComparison.OrdinalIgnoreCase) ||
                vNo.StartsWith("JV-RD-OP-", StringComparison.OrdinalIgnoreCase) ||
                vNo.StartsWith("JV-LN-OP-", StringComparison.OrdinalIgnoreCase) ||
                vNo.StartsWith("JV-SAV-OP-", StringComparison.OrdinalIgnoreCase) ||
                vNo.StartsWith("JV-PIG-OP-", StringComparison.OrdinalIgnoreCase) ||
                vNo.StartsWith("JV-SHR-OP-", StringComparison.OrdinalIgnoreCase) ||
                vNo.StartsWith("JV-SH-OP-", StringComparison.OrdinalIgnoreCase) ||
                vNo.StartsWith("REC-FD-OP-", StringComparison.OrdinalIgnoreCase) ||
                vNo.StartsWith("REC-RD-OP-", StringComparison.OrdinalIgnoreCase) ||
                vNo.StartsWith("JV-INV-OP-", StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }

            return true;
        }

        public async Task<YearEndPreCloseCheckResult> EvaluatePreCloseChecksAsync(int? financialYearId = null)
        {
            var result = new YearEndPreCloseCheckResult();

            FinancialYear? targetFy;
            if (financialYearId.HasValue && financialYearId.Value > 0)
            {
                targetFy = await _context.FinancialYears
                    .AsNoTracking()
                    .FirstOrDefaultAsync(f => f.FinancialYearID == financialYearId.Value);
            }
            else
            {
                targetFy = await _context.FinancialYears
                    .AsNoTracking()
                    .Where(f => f.IsActive && !f.IsClosed)
                    .OrderBy(f => f.StartDate)
                    .ThenBy(f => f.FinancialYearID)
                    .FirstOrDefaultAsync();
            }

            if (targetFy == null)
            {
                result.CanClose = false;
                result.BlockingReasons.Add("बंद करण्यासाठी कोणतेही सक्रिय आर्थिक वर्ष सापडले नाही.");
                return result;
            }

            DateTime fyStart = targetFy.StartDate.Date;
            DateTime fyEnd = targetFy.EndDate.Date;
            DateTime fyEndExclusive = fyEnd.AddDays(1);

            result.FinancialYearID = targetFy.FinancialYearID;
            result.YearCode = targetFy.YearCode ?? string.Empty;
            result.StartDate = fyStart;
            result.EndDate = fyEnd;

            // Load active branches (fallback to all branches if none marked active)
            var branches = await _context.Branches
                .AsNoTracking()
                .Where(b => b.IsActive)
                .OrderBy(b => b.BranchID)
                .ToListAsync();
            if (branches.Count == 0)
            {
                branches = await _context.Branches
                    .AsNoTracking()
                    .OrderBy(b => b.BranchID)
                    .ToListAsync();
            }
            var branchMap = branches.ToDictionary(b => b.BranchID);

            result.TotalActiveBranches = branches.Count;

            // Check 1: All Active Branches EOD Closed on or after FY EndDate
            var closedByBranch = await _context.BranchDayEndStatuses
                .AsNoTracking()
                .Where(d => d.IsDayClosed && d.BusinessDate.Year >= 2000)
                .GroupBy(d => d.BranchID)
                .Select(g => new
                {
                    BranchID = g.Key,
                    LastClosedDate = g.Max(x => x.BusinessDate)
                })
                .ToDictionaryAsync(x => x.BranchID, x => (DateTime?)x.LastClosedDate.Date);

            int closedCount = 0;
            foreach (var b in branches)
            {
                closedByBranch.TryGetValue(b.BranchID, out var lastClosed);
                bool isClosedForEnd = lastClosed.HasValue && lastClosed.Value.Date >= fyEnd;
                if (isClosedForEnd)
                {
                    closedCount++;
                }
                else
                {
                    result.UnclosedBranches.Add(new YearEndBranchEodCheckDto
                    {
                        BranchID = b.BranchID,
                        BranchCode = b.BranchCode ?? b.BranchID.ToString(),
                        BranchName = b.BranchName ?? $"शाखा #{b.BranchID}",
                        LastClosedDate = lastClosed,
                        IsEodClosedForFyEnd = false
                    });
                }
            }
            result.ClosedEodBranchCount = closedCount;

            if (result.UnclosedBranches.Count > 0)
            {
                string names = string.Join(", ", result.UnclosedBranches.Select(u => u.BranchName));
                result.BlockingReasons.Add(
                    $"खालील {result.UnclosedBranches.Count} शाखांची दिनांक {fyEnd:dd/MM/yyyy} पर्यंतची दिवसअखेर (EOD) बंद नाही: {names}.");
            }

            // Check 2: Zero Pending operational vouchers across ALL branches inside FY
            var pendingVouchers = await _context.Vouchers
                .AsNoTracking()
                .Where(v => v.Status == "Pending" && v.VoucherDate >= fyStart && v.VoucherDate < fyEndExclusive)
                .ToListAsync();

            var pendingOperational = pendingVouchers.Where(IsOperationalVoucher).ToList();
            result.PendingVoucherCount = pendingOperational.Count;

            if (pendingOperational.Count > 0)
            {
                var groupedPending = pendingOperational
                    .GroupBy(v => v.BranchID)
                    .OrderBy(g => g.Key)
                    .ToList();

                foreach (var grp in groupedPending)
                {
                    branchMap.TryGetValue(grp.Key, out var bObj);
                    result.PendingByBranch.Add(new YearEndBranchPendingDto
                    {
                        BranchID = grp.Key,
                        BranchCode = bObj?.BranchCode ?? grp.Key.ToString(),
                        BranchName = bObj?.BranchName ?? $"शाखा #{grp.Key}",
                        PendingCount = grp.Count()
                    });
                }

                string branchSummary = string.Join(", ", result.PendingByBranch.Select(p => $"{p.BranchName}: {p.PendingCount}"));
                result.BlockingReasons.Add(
                    $"आर्थिक वर्ष {targetFy.YearCode} मध्ये एकूण {pendingOperational.Count} प्रलंबित (Pending) व्हाउचर्स आहेत ({branchSummary}). कृपया प्रथम सर्व व्हाउचर्स पास किंवा रद्द करा.");
            }

            // Check 3: Consolidated Inter-Branch Transfer (IBT) Net Balance == ₹0.00 (±0.01)
            var branchDefaultIbtIds = await _context.Branches
                .AsNoTracking()
                .Where(b => b.DefaultIbtLedgerID.HasValue && b.DefaultIbtLedgerID.Value > 0)
                .Select(b => b.DefaultIbtLedgerID!.Value)
                .Distinct()
                .ToListAsync();

            var namedIbtLedgerIds = await _context.Ledgers
                .AsNoTracking()
                .Where(l => l.LedgerCode == IbtLedgerHelper.StandardIbtLedgerCode ||
                            (l.LedgerName != null &&
                             (l.LedgerName.Contains("आंतर-शाखा") ||
                              l.LedgerName.Contains("Inter-Branch") ||
                              l.LedgerName.Contains("IBT"))))
                .Select(l => l.LedgerID)
                .Distinct()
                .ToListAsync();

            var ibtLedgerIds = branchDefaultIbtIds.Union(namedIbtLedgerIds).Distinct().ToList();
            decimal ibtNet = 0m;

            if (ibtLedgerIds.Count > 0)
            {
                var ibtLines = await _context.VoucherDetails
                    .AsNoTracking()
                    .Include(vd => vd.Voucher)
                    .Where(vd => ibtLedgerIds.Contains(vd.LedgerID) &&
                                 vd.Voucher != null &&
                                 vd.Voucher.VoucherDate >= fyStart &&
                                 vd.Voucher.VoucherDate < fyEndExclusive &&
                                 (vd.Voucher.Status == "Approved" || vd.Voucher.Status == "Posted" || string.IsNullOrEmpty(vd.Voucher.Status)) &&
                                 vd.Voucher.Status != "Rejected" &&
                                 vd.Voucher.Status != "Cancelled")
                    .Select(vd => new { vd.DrCr, vd.Amount })
                    .ToListAsync();

                decimal totalDr = ibtLines.Where(x => x.DrCr == "Dr").Sum(x => x.Amount);
                decimal totalCr = ibtLines.Where(x => x.DrCr == "Cr").Sum(x => x.Amount);
                ibtNet = totalDr - totalCr;
            }

            result.IbtNetBalance = Math.Round(ibtNet, 2);
            result.IsIbtBalanced = Math.Abs(ibtNet) <= 0.01m;

            if (!result.IsIbtBalanced)
            {
                string side = ibtNet > 0 ? "Dr" : "Cr";
                result.BlockingReasons.Add(
                    $"एकत्रित आंतर-शाखा हस्तांतरण (IBT) शिल्लक ₹{Math.Abs(result.IbtNetBalance):N2} {side} आहे (₹0.00 असणे आवश्यक). कृपया प्रथम सर्व आंतर-शाखा व्यवहार जुळवून (Reconcile) घ्या.");
            }

            result.CanClose = result.BlockingReasons.Count == 0 && !targetFy.IsClosed;
            return result;
        }

        public async Task<object> GetYearEndStatusAsync(int branchId)
        {
            var preClose = await EvaluatePreCloseChecksAsync();

            return new
            {
                CurrentFinancialYear = string.IsNullOrEmpty(preClose.YearCode) ? "Not Set" : preClose.YearCode,
                IsReadyForClosure = preClose.CanClose,
                LastClosedDate = preClose.EndDate,
                PreCloseChecklist = new
                {
                    preClose.CanClose,
                    preClose.FinancialYearID,
                    preClose.YearCode,
                    preClose.StartDate,
                    preClose.EndDate,
                    preClose.TotalActiveBranches,
                    preClose.ClosedEodBranchCount,
                    preClose.UnclosedBranches,
                    preClose.PendingVoucherCount,
                    preClose.PendingByBranch,
                    preClose.IbtNetBalance,
                    preClose.IsIbtBalanced,
                    preClose.BlockingReasons
                }
            };
        }

        public async Task<YearEndCloseResult> CloseFinancialYearWithChecksAsync(int closedByUserId, int? financialYearId = null)
        {
            var checks = await EvaluatePreCloseChecksAsync(financialYearId);
            if (!checks.CanClose || !checks.FinancialYearID.HasValue)
            {
                return new YearEndCloseResult
                {
                    Success = false,
                    Message = checks.BlockingReasons.Count > 0
                        ? string.Join(" ", checks.BlockingReasons)
                        : "आर्थिक वर्ष बंद करण्यासाठी पूर्व-तपासणी पूर्ण झाली नाही.",
                    BlockingReasons = checks.BlockingReasons
                };
            }

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var activeYear = await _context.FinancialYears
                    .FirstOrDefaultAsync(f => f.FinancialYearID == checks.FinancialYearID.Value);
                if (activeYear == null || activeYear.IsClosed)
                {
                    await transaction.RollbackAsync();
                    return new YearEndCloseResult
                    {
                        Success = false,
                        Message = "आर्थिक वर्ष सापडले नाही किंवा आधीच बंद केलेले आहे.",
                        BlockingReasons = new List<string> { "आर्थिक वर्ष सापडले नाही किंवा आधीच बंद केलेले आहे." }
                    };
                }

                DateTime fyStart = activeYear.StartDate.Date;
                DateTime fyEnd = activeYear.EndDate.Date;
                DateTime fyEndExclusive = fyEnd.AddDays(1);

                var allGroups = await _context.AccountGroups.AsNoTracking().ToListAsync();
                var allLedgers = await _context.Ledgers.Where(l => l.IsActive).ToListAsync();

                var ledgerNatureMap = allLedgers.ToDictionary(
                    l => l.LedgerID,
                    l => ResolveGroupRootNature(l.GroupID, allGroups));

                // Resolve or auto-create P&L Appropriation Ledger under Liabilities
                var plLedger = allLedgers.FirstOrDefault(l =>
                    l.LedgerName.Contains("संचित नफा") ||
                    l.LedgerName.Contains("चालू नफा") ||
                    l.LedgerName.Contains("नफा-तोटा") ||
                    l.LedgerName.Contains("नफा तोटा") ||
                    l.LedgerName.Contains("Profit & Loss", StringComparison.OrdinalIgnoreCase) ||
                    l.LedgerName.Contains("Profit and Loss", StringComparison.OrdinalIgnoreCase));

                if (plLedger == null)
                {
                    var liabilityGroup = allGroups.FirstOrDefault(g =>
                        NormalizeGroupNature(g.NatureOfGroup) == "Liabilities" &&
                        (g.GroupName.Contains("नफा") || g.GroupName.Contains("राखीव") || g.GroupName.Contains("निधी") || g.GroupName.Contains("Reserve", StringComparison.OrdinalIgnoreCase)))
                        ?? allGroups.FirstOrDefault(g => NormalizeGroupNature(g.NatureOfGroup) == "Liabilities")
                        ?? allGroups.First();

                    plLedger = new Ledger
                    {
                        LedgerName = "संचित नफा-तोटा खाते (Profit & Loss A/c)",
                        LedgerCode = "PL-RESERVE",
                        GroupID = liabilityGroup.GroupID,
                        OpeningBalance = 0m,
                        OpeningBalanceType = "Cr",
                        IsActive = true
                    };
                    _context.Ledgers.Add(plLedger);
                    await _context.SaveChangesAsync();
                    allLedgers.Add(plLedger);
                }

                var branches = await _context.Branches.AsNoTracking().Where(b => b.IsActive).OrderBy(b => b.BranchID).ToListAsync();
                if (branches.Count == 0)
                {
                    branches = await _context.Branches.AsNoTracking().OrderBy(b => b.BranchID).ToListAsync();
                }

                // Load approved/posted voucher lines inside this FY
                var periodLines = await _context.VoucherDetails
                    .AsNoTracking()
                    .Include(vd => vd.Voucher)
                    .Where(vd => vd.Voucher != null &&
                                 vd.Voucher.VoucherDate >= fyStart &&
                                 vd.Voucher.VoucherDate < fyEndExclusive &&
                                 (vd.Voucher.Status == "Approved" || vd.Voucher.Status == "Posted" || string.IsNullOrEmpty(vd.Voucher.Status)) &&
                                 vd.Voucher.Status != "Rejected" &&
                                 vd.Voucher.Status != "Cancelled")
                    .Select(vd => new
                    {
                        BranchID = vd.Voucher!.BranchID,
                        vd.LedgerID,
                        vd.DrCr,
                        vd.Amount
                    })
                    .ToListAsync();

                var pnlLedgerIds = allLedgers
                    .Where(l => ledgerNatureMap.TryGetValue(l.LedgerID, out var nat) && (nat == "Income" || nat == "Expenses"))
                    .Select(l => l.LedgerID)
                    .ToHashSet();

                var closingVoucherNos = new List<string>();
                int effUserId = closedByUserId > 0 ? closedByUserId : 1;

                // Post branch-wise P&L closing Journal vouchers (idempotent by VoucherNo)
                foreach (var branch in branches)
                {
                    string branchCode = string.IsNullOrWhiteSpace(branch.BranchCode) ? branch.BranchID.ToString() : branch.BranchCode.Trim();
                    string closingVchNo = $"JV-YE-{branchCode}-{activeYear.YearCode}";

                    bool alreadyExists = await _context.Vouchers.AnyAsync(v => v.VoucherNo == closingVchNo);
                    if (alreadyExists)
                    {
                        continue;
                    }

                    var branchPnlLines = periodLines
                        .Where(x => x.BranchID == branch.BranchID && pnlLedgerIds.Contains(x.LedgerID))
                        .GroupBy(x => x.LedgerID)
                        .Select(g => new
                        {
                            LedgerID = g.Key,
                            NetDr = Math.Round(g.Where(x => x.DrCr == "Dr").Sum(x => x.Amount) - g.Where(x => x.DrCr == "Cr").Sum(x => x.Amount), 2)
                        })
                        .Where(x => Math.Abs(x.NetDr) >= 0.01m)
                        .ToList();

                    if (branchPnlLines.Count == 0)
                    {
                        continue;
                    }

                    var details = new List<VoucherDetail>();
                    decimal runningDr = 0m;
                    decimal runningCr = 0m;

                    foreach (var line in branchPnlLines)
                    {
                        if (line.NetDr > 0m)
                        {
                            // Ledger has debit balance (typical Expense) -> Credit to close
                            details.Add(new VoucherDetail
                            {
                                LedgerID = line.LedgerID,
                                DrCr = "Cr",
                                Amount = line.NetDr
                            });
                            runningCr += line.NetDr;
                        }
                        else
                        {
                            // Ledger has credit balance (typical Income) -> Debit to close
                            decimal absAmt = Math.Abs(line.NetDr);
                            details.Add(new VoucherDetail
                            {
                                LedgerID = line.LedgerID,
                                DrCr = "Dr",
                                Amount = absAmt
                            });
                            runningDr += absAmt;
                        }
                    }

                    decimal netProfit = Math.Round(runningDr - runningCr, 2);
                    if (Math.Abs(netProfit) >= 0.01m)
                    {
                        if (netProfit > 0m)
                        {
                            // Profit -> Credit P&L Appropriation
                            details.Add(new VoucherDetail
                            {
                                LedgerID = plLedger.LedgerID,
                                DrCr = "Cr",
                                Amount = netProfit
                            });
                            runningCr += netProfit;
                        }
                        else
                        {
                            // Loss -> Debit P&L Appropriation
                            decimal absLoss = Math.Abs(netProfit);
                            details.Add(new VoucherDetail
                            {
                                LedgerID = plLedger.LedgerID,
                                DrCr = "Dr",
                                Amount = absLoss
                            });
                            runningDr += absLoss;
                        }
                    }

                    var closingVoucher = new Voucher
                    {
                        BranchID = branch.BranchID,
                        VoucherNo = closingVchNo,
                        VoucherDate = fyEnd,
                        VoucherType = "Journal",
                        TotalAmount = Math.Round(Math.Max(runningDr, runningCr), 2),
                        Narration = $"वर्षअखेर नफा-तोटा बंद नोंद (Year-End P&L Closing) — आर्थिक वर्ष {activeYear.YearCode}, शाखा: {branch.BranchName}",
                        Status = "Approved",
                        CreatedBy = effUserId,
                        CreatedOn = DateTime.Now,
                        ApprovedBy = effUserId,
                        ApprovedOn = DateTime.Now,
                        VoucherDetails = details
                    };

                    VoucherBalanceHelper.EnsureBalanced(closingVoucher);
                    _context.Vouchers.Add(closingVoucher);
                    closingVoucherNos.Add(closingVchNo);
                }

                // Close requested financial year
                activeYear.IsActive = false;
                activeYear.IsClosed = true;
                _context.FinancialYears.Update(activeYear);

                // Ensure next financial year exists and is active
                DateTime nextStart = fyEnd.AddDays(1);
                DateTime nextEnd = nextStart.AddYears(1).AddDays(-1);
                string nextYearCode = $"{nextStart.Year}-{nextEnd.Year}";

                var existingNext = await _context.FinancialYears
                    .FirstOrDefaultAsync(f => f.YearCode == nextYearCode || (f.StartDate.Date == nextStart && f.EndDate.Date == nextEnd));

                if (existingNext != null)
                {
                    if (!existingNext.IsClosed)
                    {
                        existingNext.IsActive = true;
                    }
                    nextYearCode = existingNext.YearCode ?? nextYearCode;
                }
                else
                {
                    var nextYear = new FinancialYear
                    {
                        YearCode = nextYearCode,
                        StartDate = nextStart,
                        EndDate = nextEnd,
                        IsActive = true,
                        IsClosed = false
                    };
                    await _context.FinancialYears.AddAsync(nextYear);
                }

                _context.AuditLogs.Add(new AuditLog
                {
                    UserID = effUserId,
                    Action = "YEAR_END_CLOSED",
                    EntityName = "FinancialYear",
                    EntityID = activeYear.FinancialYearID.ToString(),
                    Details = $"Closed FY {activeYear.YearCode} and opened FY {nextYearCode}. Branches verified: {checks.TotalActiveBranches}. Closing Vouchers: {(closingVoucherNos.Count > 0 ? string.Join(", ", closingVoucherNos) : "None")}",
                    Timestamp = DateTime.Now,
                    Status = "Success"
                });

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                return new YearEndCloseResult
                {
                    Success = true,
                    Message = $"आर्थिक वर्ष {activeYear.YearCode} यशस्वीरीत्या बंद केले असून नवीन आर्थिक वर्ष {nextYearCode} सुरू केले आहे.",
                    ClosedYearCode = activeYear.YearCode,
                    NextYearCode = nextYearCode,
                    ClosingVoucherNos = closingVoucherNos
                };
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return new YearEndCloseResult
                {
                    Success = false,
                    Message = $"आर्थिक वर्ष बंद करताना त्रुटी आली: {ex.Message}",
                    BlockingReasons = new List<string> { ex.Message }
                };
            }
        }

        public async Task<bool> CloseFinancialYearAsync(int branchId, int closedByUserId)
        {
            var result = await CloseFinancialYearWithChecksAsync(closedByUserId);
            return result.Success;
        }
    }
}
