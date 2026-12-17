using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Bhisi.Api.Data;
using Bhisi.Api.Models;

namespace Bhisi.Api.Services
{
    public interface INotificationEngineService
    {
        Task<int> GenerateAutoNotificationsAsync(int branchId = 1, bool force = false);
        Task<List<SystemNotification>> GetNotificationsAsync(int branchId, string? module = null, string? priority = null, string? status = "Active", string? role = null);
        Task<Dictionary<string, int>> GetModuleCountsAsync(int branchId);
        Task<Dictionary<string, object>> GetTaskStatsAsync(int branchId);
        Task<bool> CompleteNotificationAsync(long notificationId, int? userId = null);
    }

    public class NotificationEngineService : INotificationEngineService
    {
        private readonly AppDbContext _db;
        private static bool _tableVerified = false;
        private static readonly ConcurrentDictionary<int, DateTime> _lastGenPerBranchUtc = new();
        private static readonly TimeSpan GenCooldown = TimeSpan.FromSeconds(120);

        public NotificationEngineService(AppDbContext db)
        {
            _db = db;
        }

        public static void InvalidateBranchCooldown(int branchId)
        {
            _lastGenPerBranchUtc.TryRemove(branchId, out _);
            _lastGenPerBranchUtc.TryRemove(0, out _);
        }

        public async Task<int> GenerateAutoNotificationsAsync(int branchId = 1, bool force = false)
        {
            int createdCount = 0;
            DateTime today = DateTime.Today;
            DateTime bizToday = today;
            try
            {
                var dateGuard = new BusinessDateGuardService(_db);
                if (branchId > 0)
                {
                    var (activeBizDate, _) = await dateGuard.GetBranchBusinessDateAsync(branchId);
                    bizToday = activeBizDate.Date;
                }
                else
                {
                    bizToday = dateGuard.GetIstToday();
                }
            }
            catch
            {
                bizToday = today;
            }

            if (!force && _lastGenPerBranchUtc.TryGetValue(branchId, out var lastRun) && DateTime.UtcNow - lastRun < GenCooldown)
            {
                return 0;
            }
            _lastGenPerBranchUtc[branchId] = DateTime.UtcNow;

            if (!_tableVerified)
            try
            {
                _tableVerified = true;
                await _db.Database.ExecuteSqlRawAsync(@"
                    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'SystemNotifications')
                    BEGIN
                        CREATE TABLE [SystemNotifications] (
                            [NotificationID] bigint IDENTITY(1,1) NOT NULL PRIMARY KEY,
                            [BranchID] int NOT NULL DEFAULT 1,
                            [UserID] int NULL,
                            [RoleName] nvarchar(50) NULL,
                            [ModuleName] nvarchar(50) NOT NULL,
                            [NotificationType] nvarchar(50) NOT NULL,
                            [Title] nvarchar(250) NOT NULL,
                            [Description] nvarchar(500) NOT NULL,
                            [Priority] nvarchar(20) NOT NULL DEFAULT 'MEDIUM',
                            [TargetTab] nvarchar(100) NOT NULL,
                            [EntityName] nvarchar(50) NULL,
                            [EntityID] nvarchar(50) NULL,
                            [Amount] decimal(18,2) NULL,
                            [DueDate] datetime2 NULL,
                            [Status] nvarchar(20) NOT NULL DEFAULT 'Active',
                            [CreatedOn] datetime2 NOT NULL DEFAULT GETDATE(),
                            [CompletedOn] datetime2 NULL,
                            [CompletedBy] int NULL
                        );
                        CREATE INDEX [IX_SystemNotifications_Branch_Status_Priority] ON [SystemNotifications] ([BranchID], [Status], [Priority]);
                        CREATE INDEX [IX_SystemNotifications_ModuleName_Status] ON [SystemNotifications] ([ModuleName], [Status]);
                    END
                ");
            }
            catch (Exception ex)
            {
                Serilog.Log.Warning(ex, "Failed to verify or create SystemNotifications table");
            }

            // 2. LIVE AUTO-RESOLUTION: Mark tasks Completed if underlying CBS record was resolved/approved
            try
            {
                var activeNotifications = await _db.SystemNotifications
                    .Where(n => n.BranchID == branchId && n.Status == "Active")
                    .ToListAsync();

                foreach (var notif in activeNotifications)
                {
                    bool shouldComplete = false;

                    if (notif.ModuleName == "Vouchers" && notif.EntityName == "Voucher" && int.TryParse(notif.EntityID, out int vId))
                    {
                        var v = await _db.Vouchers.FindAsync(vId);
                        if (v == null || v.Status == "Approved" || v.Status == "Passed") shouldComplete = true;
                    }
                    else if (notif.ModuleName == "Shares" && notif.EntityName == "Member" && int.TryParse(notif.EntityID, out int mId))
                    {
                        bool hasShares = await _db.ShareAccounts.AnyAsync(s => s.MemberId == mId && s.TotalShareCount > 0);
                        if (hasShares) shouldComplete = true;
                    }
                    else if (notif.ModuleName == "LoanApplications" && notif.EntityName == "LoanApplication" && int.TryParse(notif.EntityID, out int laId))
                    {
                        var app = await _db.LoanApplications.FindAsync(laId);
                        if (app == null ||
                            string.Equals(app.SanctionStatus, "Rejected", StringComparison.OrdinalIgnoreCase) ||
                            string.Equals(app.SanctionStatus, "Cancelled", StringComparison.OrdinalIgnoreCase))
                        {
                            shouldComplete = true;
                        }
                        else
                        {
                            decimal effLimit = (app.SanctionedAmount.HasValue && app.SanctionedAmount.Value > 0m)
                                ? app.SanctionedAmount.Value
                                : app.RequestedAmount;
                            var linkedAcc = await _db.LoanAccounts.FirstOrDefaultAsync(l => l.LoanApplicationID == laId);
                            if (linkedAcc != null)
                            {
                                var totalDisb = await _db.LoanDisbursements
                                    .Where(d => d.LoanAccountID == linkedAcc.LoanAccountID)
                                    .SumAsync(d => (decimal?)d.DisbursementAmount) ?? 0;
                                if (totalDisb >= effLimit && effLimit > 0)
                                {
                                    shouldComplete = true;
                                }
                            }
                        }
                    }
                    else if (notif.ModuleName == "FD" && notif.EntityName == "FdAccount" && int.TryParse(notif.EntityID, out int fdId))
                    {
                        var fd = await _db.FdAccounts.FindAsync(fdId);
                        if (fd == null || fd.Status == "Closed" || fd.Status == "Renewed" || fd.Status == "Matured_Withdrawn") shouldComplete = true;
                    }
                    else if (notif.ModuleName == "RD" && notif.EntityName == "RdAccount" && int.TryParse(notif.EntityID, out int rdId))
                    {
                        var rd = await _db.RdAccounts.FindAsync(rdId);
                        if (rd == null || rd.Status == "Closed") shouldComplete = true;
                    }
                    else if (notif.ModuleName == "Locker" && notif.EntityName == "LockerAllotment" && int.TryParse(notif.EntityID, out int lkrId))
                    {
                        var lkr = await _db.LockerAllotments.FindAsync(lkrId);
                        if (lkr == null || lkr.Status != "Active" || lkr.ExpiryDate.Date > today.AddDays(15)) shouldComplete = true;
                    }
                    else if (notif.ModuleName == "Loans" && notif.EntityName == "LoanAccount" && int.TryParse(notif.EntityID, out int lnId))
                    {
                        var ln = await _db.LoanAccounts.FindAsync(lnId);
                        if (ln == null || ln.Status != "Active" || (ln.OverdueInterestBalance <= 0 && (!ln.MaturityDate.HasValue || ln.MaturityDate.Value.Date > today || ln.PrincipalBalance <= 0)))
                            shouldComplete = true;
                    }
                    else if (notif.ModuleName == "Pigmy" && notif.EntityName == "PigmyAgent" && int.TryParse(notif.EntityID, out int agId))
                    {
                        bool hasPending = await _db.PigmyCollections.AnyAsync(p => p.AgentId == agId && !p.IsVoucherGenerated);
                        if (!hasPending) shouldComplete = true;
                    }
                    else if (notif.ModuleName == "NPA" && notif.EntityName == "LoanAccount" && int.TryParse(notif.EntityID, out int npaLnId))
                    {
                        var ln = await _db.LoanAccounts.FindAsync(npaLnId);
                        if (ln == null || ln.Status != "Active" || (ln.InitialNpaClassification == "Standard" && ln.OverdueInterestBalance <= 25000))
                            shouldComplete = true;
                    }
                    else if (notif.ModuleName == "System" && notif.NotificationType == "DayEndPending")
                    {
                        bool isClosed = await _db.BranchDayEndStatuses.AnyAsync(b => b.BranchID == branchId && b.BusinessDate.Date == today && b.IsDayClosed);
                        if (isClosed) shouldComplete = true;
                    }
                    else if (notif.ModuleName == "Investments" && notif.EntityName == "InvestmentAccount" && int.TryParse(notif.EntityID, out int invId))
                    {
                        var inv = await _db.InvestmentAccounts
                            .AsNoTracking()
                            .Include(a => a.InvestmentInstitution)
                            .Include(a => a.InvestmentScheme)
                            .FirstOrDefaultAsync(a => a.InvestmentAccountID == invId);
                        if (inv == null ||
                            !string.Equals(inv.Status, "Active", StringComparison.OrdinalIgnoreCase) ||
                            string.Equals(inv.InvestmentScheme?.InvestmentType, "Share", StringComparison.OrdinalIgnoreCase) ||
                            inv.MaturityDate.Date > bizToday.AddDays(15))
                        {
                            shouldComplete = true;
                        }
                        else
                        {
                            int daysDiff = (inv.MaturityDate.Date - bizToday).Days;
                            notif.Priority = daysDiff <= 0 ? "URGENT" : (daysDiff <= 7 ? "HIGH" : "MEDIUM");
                            notif.DueDate = inv.MaturityDate;
                            notif.Amount = inv.ExpectedMaturityAmount > 0m ? inv.ExpectedMaturityAmount : inv.PrincipalAmount;
                        }
                    }
                    else if (notif.ModuleName == "Investments" && notif.EntityName == "InvestmentInterestDue" && int.TryParse(notif.EntityID, out int invAccrId))
                    {
                        var inv = await _db.InvestmentAccounts
                            .AsNoTracking()
                            .Include(a => a.InvestmentScheme)
                            .FirstOrDefaultAsync(a => a.InvestmentAccountID == invAccrId);
                        if (inv == null ||
                            !string.Equals(inv.Status, "Active", StringComparison.OrdinalIgnoreCase) ||
                            string.Equals(inv.InvestmentScheme?.InvestmentType, "Share", StringComparison.OrdinalIgnoreCase) ||
                            inv.MaturityDate.Date <= bizToday)
                        {
                            shouldComplete = true;
                        }
                        else
                        {
                            DateTime cutoff = bizToday.AddDays(-28);
                            bool recentlyAccrued = await _db.InvestmentInterestAccruals.AsNoTracking()
                                .AnyAsync(a => a.InvestmentAccountID == invAccrId && a.IsPosted && a.AccrualDate.Date >= cutoff);
                            bool recentlyReceived = await _db.InvestmentInterestReceipts.AsNoTracking()
                                .AnyAsync(r => r.InvestmentAccountID == invAccrId && r.ReceiptDate.Date >= cutoff);
                            if (recentlyAccrued || recentlyReceived)
                            {
                                shouldComplete = true;
                            }
                        }
                    }

                    if (shouldComplete)
                    {
                        notif.Status = "Completed";
                        notif.CompletedOn = DateTime.Now;
                    }
                }

                await _db.SaveChangesAsync();
            }
            catch (Exception ex)
            {
                Serilog.Log.Warning(ex, "Failed during live task auto-resolution");
            }

            // =========================================================================
            // 3. GENERATION PHASE - 10 ACCURATE CBS CATEGORIES
            // =========================================================================

            // --- 1. Vouchers (मेकर-चेकर व्हाउचर मंजुरी प्रलंबित) ---
            var unpostedVouchers = await _db.Vouchers
                .Where(v => v.BranchID == branchId && (v.Status == "Pending" || v.Status == "Unposted"))
                .Take(25)
                .ToListAsync();

            foreach (var v in unpostedVouchers)
            {
                bool exists = await _db.SystemNotifications.AnyAsync(n =>
                    n.BranchID == branchId &&
                    n.ModuleName == "Vouchers" &&
                    n.EntityName == "Voucher" &&
                    n.EntityID == v.VoucherID.ToString() &&
                    n.Status == "Active");

                if (!exists)
                {
                    _db.SystemNotifications.Add(new SystemNotification
                    {
                        BranchID = branchId,
                        ModuleName = "Vouchers",
                        NotificationType = "VoucherPendingApproval",
                        Title = $"१. व्हाउचर मंजुरी - क्र. {v.VoucherNo}",
                        Description = $"प्रकार: {v.VoucherType} | व्हाउचर क्र: {v.VoucherNo} | रक्कम: ₹ {v.TotalAmount:N2} | मेकर-चेकर पडताळणी प्रलंबित.",
                        Priority = "URGENT",
                        TargetTab = "voucher-posting",
                        EntityName = "Voucher",
                        EntityID = v.VoucherID.ToString(),
                        Amount = v.TotalAmount,
                        DueDate = v.VoucherDate,
                        Status = "Active",
                        RoleName = "Manager",
                        CreatedOn = DateTime.Now
                    });
                    createdCount++;
                }
            }

            // --- 2. Loans (थकीत कर्ज हप्ता वसुली) ---
            // Check loans that actually have Overdue Interest or Matured Principal
            var overdueLoans = await _db.LoanAccounts
                .Include(l => l.Customer)
                .Include(l => l.Member)
                    .ThenInclude(m => m!.Customer)
                .Where(l => l.BranchID == branchId && l.Status == "Active" &&
                           (l.OverdueInterestBalance > 0 || (l.MaturityDate.HasValue && l.MaturityDate.Value.Date <= today && l.PrincipalBalance > 0)))
                .Take(25)
                .ToListAsync();

            foreach (var loan in overdueLoans)
            {
                bool exists = await _db.SystemNotifications.AnyAsync(n =>
                    n.BranchID == branchId &&
                    n.ModuleName == "Loans" &&
                    n.EntityName == "LoanAccount" &&
                    n.EntityID == loan.LoanAccountID.ToString() &&
                    n.Status == "Active");

                if (!exists)
                {
                    var cust = loan.Customer ?? loan.Member?.Customer;
                    string memberName = cust != null
                        ? $"{cust.FirstName} {cust.MiddleName} {cust.LastName}".Replace("  ", " ").Trim()
                        : "कर्जदार सभासद";
                    string mobileNo = cust?.MobileNo ?? "N/A";
                    decimal pendingAmount = loan.OverdueInterestBalance > 0 ? loan.OverdueInterestBalance : loan.InstallmentAmount;
                    if (pendingAmount <= 0) pendingAmount = loan.PrincipalBalance;

                    _db.SystemNotifications.Add(new SystemNotification
                    {
                        BranchID = branchId,
                        ModuleName = "Loans",
                        NotificationType = "LoanRecoveryDue",
                        Title = $"२. कर्ज हप्ता वसुली - {memberName}",
                        Description = $"सभासद: {memberName} | मोबाईल: {mobileNo} | कर्ज खाते: {loan.LoanAccountNo} | थकीत रक्कम ₹ {pendingAmount:N2}.",
                        Priority = pendingAmount > 50000 ? "URGENT" : "HIGH",
                        TargetTab = "loan-collection",
                        EntityName = "LoanAccount",
                        EntityID = loan.LoanAccountID.ToString(),
                        Amount = pendingAmount,
                        DueDate = today,
                        Status = "Active",
                        RoleName = "LoanOfficer",
                        CreatedOn = DateTime.Now
                    });
                    createdCount++;
                }
            }

            // --- 3. Loan Applications (नवीन कर्ज मागणी अर्ज मंजुरी / वाटप प्रलंबित) ---
            var recentLoanApps = await _db.LoanApplications
                .Include(a => a.Customer)
                .Where(a => a.BranchID == branchId && a.SanctionStatus != "Rejected" && a.SanctionStatus != "Cancelled")
                .OrderByDescending(a => a.ApplicationDate)
                .Take(40)
                .ToListAsync();

            var recentAppIds = recentLoanApps.Select(a => a.LoanApplicationID).ToList();
            var linkedLoanAccounts = await _db.LoanAccounts
                .Where(l => l.LoanApplicationID.HasValue && recentAppIds.Contains(l.LoanApplicationID.Value))
                .ToListAsync();
            var linkedAccIds = linkedLoanAccounts.Select(l => l.LoanAccountID).ToList();
            var allDisb = await _db.LoanDisbursements
                .Where(d => linkedAccIds.Contains(d.LoanAccountID))
                .ToListAsync();

            var pendingLoanApps = new List<LoanApplication>();
            foreach (var app in recentLoanApps)
            {
                var linkedAcc = linkedLoanAccounts.FirstOrDefault(l => l.LoanApplicationID == app.LoanApplicationID);
                decimal disbursed = linkedAcc != null
                    ? allDisb.Where(d => d.LoanAccountID == linkedAcc.LoanAccountID).Sum(d => d.DisbursementAmount)
                    : 0;
                decimal effLimit = (app.SanctionedAmount.HasValue && app.SanctionedAmount.Value > 0m)
                    ? app.SanctionedAmount.Value
                    : app.RequestedAmount;

                if (disbursed < effLimit)
                {
                    pendingLoanApps.Add(app);
                }
            }

            foreach (var app in pendingLoanApps)
            {
                string applicantName = app.Customer != null
                    ? $"{app.Customer.FirstName} {app.Customer.MiddleName} {app.Customer.LastName}".Replace("  ", " ").Trim()
                    : "अर्जदार";

                bool isSanctionedStage = string.Equals(app.SanctionStatus, "Sanctioned", StringComparison.OrdinalIgnoreCase);
                decimal effAmount = (app.SanctionedAmount.HasValue && app.SanctionedAmount.Value > 0m)
                    ? app.SanctionedAmount.Value
                    : app.RequestedAmount;
                string notifType = isSanctionedStage ? "LoanDisbursementPending" : "LoanSanctionPending";
                string titleText = isSanctionedStage
                    ? $"३. मंजूर कर्ज वाटप प्रलंबित - {applicantName}"
                    : $"३. नवीन कर्ज मागणी अर्ज (मंजुरी बाकी) - {applicantName}";
                string descText = isSanctionedStage
                    ? $"अर्ज क्र.: {app.ApplicationNo} | अर्जदार: {applicantName} | मंजूर रक्कम: ₹ {effAmount:N2} | कर्ज वितरण (Disbursement) बाकी."
                    : $"अर्ज क्र.: {app.ApplicationNo} | अर्जदार: {applicantName} | मागणी रक्कम: ₹ {app.RequestedAmount:N2} | कर्ज मंजुरी प्रलंबित.";

                var existingNotif = await _db.SystemNotifications.FirstOrDefaultAsync(n =>
                    n.BranchID == branchId &&
                    n.ModuleName == "LoanApplications" &&
                    n.EntityName == "LoanApplication" &&
                    n.EntityID == app.LoanApplicationID.ToString() &&
                    n.Status == "Active");

                if (existingNotif == null)
                {
                    _db.SystemNotifications.Add(new SystemNotification
                    {
                        BranchID = branchId,
                        ModuleName = "LoanApplications",
                        NotificationType = notifType,
                        Title = titleText,
                        Description = descText,
                        Priority = "HIGH",
                        TargetTab = "loan-process",
                        EntityName = "LoanApplication",
                        EntityID = app.LoanApplicationID.ToString(),
                        Amount = effAmount,
                        DueDate = app.SanctionDate ?? app.ApplicationDate,
                        Status = "Active",
                        RoleName = "Manager",
                        CreatedOn = DateTime.Now
                    });
                    createdCount++;
                }
                else if (existingNotif.NotificationType != notifType || existingNotif.Amount != effAmount)
                {
                    existingNotif.NotificationType = notifType;
                    existingNotif.Title = titleText;
                    existingNotif.Description = descText;
                    existingNotif.Amount = effAmount;
                    _db.Entry(existingNotif).State = EntityState.Modified;
                }
            }

            // --- 4. FD Maturity (मुदत ठेव मुदतपूर्ती - ७ दिवसांत किंवा आधीच परिपक्व) ---
            var fdMaturities = await _db.FdAccounts
                .Include(f => f.Customer)
                .Where(f => f.BranchID == branchId &&
                            (f.Status == "Active" || f.Status == "Matured") &&
                            f.MaturityDate.Date <= bizToday.AddDays(7))
                .OrderBy(f => f.MaturityDate)
                .Take(25)
                .ToListAsync();

            foreach (var fd in fdMaturities)
            {
                bool exists = await _db.SystemNotifications.AnyAsync(n =>
                    n.BranchID == branchId &&
                    n.ModuleName == "FD" &&
                    n.EntityName == "FdAccount" &&
                    n.EntityID == fd.FdAccountID.ToString() &&
                    n.Status == "Active");

                if (!exists)
                {
                    string memberName = fd.Customer != null 
                        ? $"{fd.Customer.FirstName} {fd.Customer.MiddleName} {fd.Customer.LastName}".Replace("  ", " ").Trim()
                        : "ठेवीदार";
                    string mobileNo = fd.Customer?.MobileNo ?? "N/A";

                    _db.SystemNotifications.Add(new SystemNotification
                    {
                        BranchID = branchId,
                        ModuleName = "FD",
                        NotificationType = "FdMaturity",
                        Title = $"४. एफ.डी. मुदतपूर्ती - {memberName}",
                        Description = $"ठेवीदार: {memberName} | मोबाईल: {mobileNo} | पावती: {fd.AccountNo} | मुदत रक्कम ₹ {fd.MaturityAmount:N2} | मुदत तारीख: {fd.MaturityDate:dd/MM/yyyy}.",
                        Priority = "HIGH",
                        TargetTab = "fd-withdrawal",
                        EntityName = "FdAccount",
                        EntityID = fd.FdAccountID.ToString(),
                        Amount = fd.MaturityAmount,
                        DueDate = fd.MaturityDate,
                        Status = "Active",
                        RoleName = "DepositOfficer",
                        CreatedOn = DateTime.Now
                    });
                    createdCount++;
                }
            }

            // --- 5. RD Dues (आवर्ती ठेव हप्ता थकबाकी व मुदतपूर्ती) ---
            var rdAccounts = await _db.RdAccounts
                .Include(r => r.Customer)
                .Where(r => r.BranchID == branchId && r.Status == "Active" &&
                           (r.MaturityDate.Date <= today || r.OpeningDate.Day <= today.Day))
                .Take(25)
                .ToListAsync();

            foreach (var rd in rdAccounts)
            {
                bool exists = await _db.SystemNotifications.AnyAsync(n =>
                    n.BranchID == branchId &&
                    n.ModuleName == "RD" &&
                    n.EntityName == "RdAccount" &&
                    n.EntityID == rd.RdAccountID.ToString() &&
                    n.Status == "Active");

                if (!exists)
                {
                    string customerName = rd.Customer != null 
                        ? $"{rd.Customer.FirstName} {rd.Customer.MiddleName} {rd.Customer.LastName}".Replace("  ", " ").Trim()
                        : "ग्राहक";
                    string mobileNo = rd.Customer?.MobileNo ?? "N/A";
                    bool isMatured = rd.MaturityDate.Date <= today;

                    _db.SystemNotifications.Add(new SystemNotification
                    {
                        BranchID = branchId,
                        ModuleName = "RD",
                        NotificationType = isMatured ? "RdMaturity" : "RdInstallmentDue",
                        Title = isMatured ? $"५. आर.डी. मुदतपूर्ती - {customerName}" : $"५. आर.डी. हप्ता बाकी - {customerName}",
                        Description = $"ग्राहक: {customerName} | मोबाईल: {mobileNo} | आर.डी. खाते: {rd.AccountNo} | रक्कम ₹ {(isMatured ? rd.MaturityAmount : rd.InstallmentAmount):N2}.",
                        Priority = isMatured ? "HIGH" : "MEDIUM",
                        TargetTab = isMatured ? "rd-withdrawal" : "rd-collection",
                        EntityName = "RdAccount",
                        EntityID = rd.RdAccountID.ToString(),
                        Amount = isMatured ? rd.MaturityAmount : rd.InstallmentAmount,
                        DueDate = isMatured ? rd.MaturityDate : today,
                        Status = "Active",
                        RoleName = "DepositOfficer",
                        CreatedOn = DateTime.Now
                    });
                    createdCount++;
                }
            }

            // --- 6. Shares (नवीन सभासद शेअर्स वाटप व प्रमाणपत्र प्रलंबित) ---
            var pendingShareMembers = await _db.Members
                .Include(m => m.Customer)
                .Where(m => m.BranchID == branchId && !m.IsDeleted &&
                           !_db.ShareAccounts.Any(s => s.MemberId == m.MemberID && s.TotalShareCount > 0))
                .Take(25)
                .ToListAsync();

            foreach (var mem in pendingShareMembers)
            {
                bool exists = await _db.SystemNotifications.AnyAsync(n =>
                    n.BranchID == branchId &&
                    n.ModuleName == "Shares" &&
                    n.EntityName == "Member" &&
                    n.EntityID == mem.MemberID.ToString() &&
                    n.Status == "Active");

                if (!exists)
                {
                    string memberName = mem.Customer != null
                        ? $"{mem.Customer.FirstName} {mem.Customer.MiddleName} {mem.Customer.LastName}".Replace("  ", " ").Trim()
                        : "सभासद";

                    _db.SystemNotifications.Add(new SystemNotification
                    {
                        BranchID = branchId,
                        ModuleName = "Shares",
                        NotificationType = "ShareAllotmentPending",
                        Title = $"६. शेअर्स वाटप प्रलंबित - {memberName}",
                        Description = $"सभासद कोड: {mem.MemberCode ?? mem.MemberID.ToString()} | नाव: {memberName} | सभासद नोंदणी झाली असून शेअर्स प्रमाणपत्र वाटप बाकी आहे.",
                        Priority = "HIGH",
                        TargetTab = "share-master",
                        EntityName = "Member",
                        EntityID = mem.MemberID.ToString(),
                        DueDate = mem.JoiningDate,
                        Status = "Active",
                        RoleName = "Manager",
                        CreatedOn = DateTime.Now
                    });
                    createdCount++;
                }
            }

            // --- 7. Pigmy (पिग्मी संकलन व्हाउचर व एजंट डिपॉझिट प्रलंबित) ---
            var unpostedPigmyCollections = await _db.PigmyCollections
                .Include(p => p.Agent)
                .Where(p => p.Agent != null && p.Agent.BranchID == branchId && !p.IsVoucherGenerated)
                .GroupBy(p => p.AgentId)
                .Select(g => new { AgentId = g.Key, TotalAmount = g.Sum(x => x.CollectionAmount), Count = g.Count() })
                .Take(15)
                .ToListAsync();

            foreach (var pigmyGroup in unpostedPigmyCollections)
            {
                bool exists = await _db.SystemNotifications.AnyAsync(n =>
                    n.BranchID == branchId &&
                    n.ModuleName == "Pigmy" &&
                    n.EntityName == "PigmyAgent" &&
                    n.EntityID == pigmyGroup.AgentId.ToString() &&
                    n.Status == "Active");

                if (!exists)
                {
                    var agent = await _db.PigmyAgents.FindAsync(pigmyGroup.AgentId);
                    string agentName = agent != null ? agent.AgentName : $"एजंट #{pigmyGroup.AgentId}";

                    _db.SystemNotifications.Add(new SystemNotification
                    {
                        BranchID = branchId,
                        ModuleName = "Pigmy",
                        NotificationType = "PigmyVoucherPending",
                        Title = $"७. पिग्मी जमा व्हाउचर - {agentName}",
                        Description = $"पिग्मी एजंट: {agentName} | संकलित पावती संख्या: {pigmyGroup.Count} | एकूण रक्कम ₹ {pigmyGroup.TotalAmount:N2}. लेजर व्हाउचर पोस्टिंग प्रलंबित.",
                        Priority = "HIGH",
                        TargetTab = "pigmy-collection",
                        EntityName = "PigmyAgent",
                        EntityID = pigmyGroup.AgentId.ToString(),
                        Amount = pigmyGroup.TotalAmount,
                        DueDate = today,
                        Status = "Active",
                        RoleName = "Cashier",
                        CreatedOn = DateTime.Now
                    });
                    createdCount++;
                }
            }

            // --- 8. NPA (एन.पी.ए. चेतावणी व थकीत वसुली नोटिसा) ---
            var npaLoans = await _db.LoanAccounts
                .Include(l => l.Customer)
                .Include(l => l.Member)
                    .ThenInclude(m => m!.Customer)
                .Where(l => l.BranchID == branchId && l.Status == "Active" &&
                           (l.InitialNpaClassification != "Standard" || l.OverdueInterestBalance > 25000))
                .Take(20)
                .ToListAsync();

            foreach (var npa in npaLoans)
            {
                bool exists = await _db.SystemNotifications.AnyAsync(n =>
                    n.BranchID == branchId &&
                    n.ModuleName == "NPA" &&
                    n.EntityName == "LoanAccount" &&
                    n.EntityID == npa.LoanAccountID.ToString() &&
                    n.Status == "Active");

                if (!exists)
                {
                    var cust = npa.Customer ?? npa.Member?.Customer;
                    string memberName = cust != null
                        ? $"{cust.FirstName} {cust.MiddleName} {cust.LastName}".Replace("  ", " ").Trim()
                        : "कर्जदार";

                    _db.SystemNotifications.Add(new SystemNotification
                    {
                        BranchID = branchId,
                        ModuleName = "NPA",
                        NotificationType = "NpaAlert",
                        Title = $"८. एन.पी.ए. चेतावणी - {memberName}",
                        Description = $"खाते क्र: {npa.LoanAccountNo} | श्रेणी: {npa.InitialNpaClassification} | थकीत व्याज: ₹ {npa.OverdueInterestBalance:N2} | कलम १०१ नोटीस/वसुली कारवाई प्रलंबित.",
                        Priority = "URGENT",
                        TargetTab = "npa-dashboard",
                        EntityName = "LoanAccount",
                        EntityID = npa.LoanAccountID.ToString(),
                        Amount = npa.OverdueInterestBalance,
                        DueDate = today,
                        Status = "Active",
                        RoleName = "LoanOfficer",
                        CreatedOn = DateTime.Now
                    });
                    createdCount++;
                }
            }

            // --- 9. Locker (लॉकर भाडे नूतनीकरण थकीत) ---
            var dueLockers = await _db.LockerAllotments
                .Include(a => a.Customer)
                .Where(a => a.BranchID == branchId && a.Status == "Active" && a.ExpiryDate.Date <= today.AddDays(15))
                .Take(20)
                .ToListAsync();

            foreach (var lkr in dueLockers)
            {
                bool exists = await _db.SystemNotifications.AnyAsync(n =>
                    n.BranchID == branchId &&
                    n.ModuleName == "Locker" &&
                    n.EntityName == "LockerAllotment" &&
                    n.EntityID == lkr.AllotmentID.ToString() &&
                    n.Status == "Active");

                if (!exists)
                {
                    string custName = lkr.Customer != null
                        ? $"{lkr.Customer.FirstName} {lkr.Customer.MiddleName} {lkr.Customer.LastName}".Replace("  ", " ").Trim()
                        : "लॉकर धारक";

                    _db.SystemNotifications.Add(new SystemNotification
                    {
                        BranchID = branchId,
                        ModuleName = "Locker",
                        NotificationType = "LockerRentDue",
                        Title = $"९. लॉकर भाडे नूतनीकरण - {custName}",
                        Description = $"लॉकर खाते: {lkr.LockerAccountNo} | ग्राहक: {custName} | वार्षिक भाडे: ₹ {lkr.AnnualRent:N2} | मुदत तारीख: {lkr.ExpiryDate:dd/MM/yyyy}.",
                        Priority = "MEDIUM",
                        TargetTab = "locker-rent-renewal",
                        EntityName = "LockerAllotment",
                        EntityID = lkr.AllotmentID.ToString(),
                        Amount = lkr.AnnualRent,
                        DueDate = lkr.ExpiryDate,
                        Status = "Active",
                        RoleName = "DepositOfficer",
                        CreatedOn = DateTime.Now
                    });
                    createdCount++;
                }
            }

            // --- 10. System (दिवस अखेर व तिजोरी शिल्लक इशारा) ---
            var dayEndStatus = await _db.BranchDayEndStatuses
                .FirstOrDefaultAsync(b => b.BranchID == branchId && b.BusinessDate.Date == today);

            if (dayEndStatus == null || !dayEndStatus.IsDayClosed)
            {
                bool exists = await _db.SystemNotifications.AnyAsync(n =>
                    n.BranchID == branchId &&
                    n.ModuleName == "System" &&
                    n.NotificationType == "DayEndPending" &&
                    n.Status == "Active");

                if (!exists)
                {
                    _db.SystemNotifications.Add(new SystemNotification
                    {
                        BranchID = branchId,
                        ModuleName = "System",
                        NotificationType = "DayEndPending",
                        Title = "१०. दिवस अखेर इशारा (Day End Alert)",
                        Description = "शाखा: मुख्य कार्यालय | आजची दिवस अखेर (EOD) प्रक्रिया अद्याप पूर्ण झालेली नाही. दैनंदिन व्यवहार तपासून EOD पूर्ण करा.",
                        Priority = "HIGH",
                        TargetTab = "day-end",
                        EntityName = "BranchDayEndStatus",
                        EntityID = branchId.ToString(),
                        DueDate = today,
                        Status = "Active",
                        RoleName = "Manager",
                        CreatedOn = DateTime.Now
                    });
                    createdCount++;
                }
            }

            // --- 11. Investments (गुंतवणूक मुदतपूर्ती / नूतनीकरण व व्याज आकारणी देय) ---
            try
            {
                DateTime invMaturityHorizon = bizToday.AddDays(15);

                // 11A. Maturing or Overdue Active Deposit Investments (next 15 days + already matured)
                var invMatQuery = _db.InvestmentAccounts
                    .AsNoTracking()
                    .Include(a => a.InvestmentInstitution)
                    .Include(a => a.InvestmentScheme)
                    .Where(a => a.Status == "Active" &&
                                a.MaturityDate.Year >= 2000 &&
                                a.MaturityDate.Date > a.InvestmentDate.Date &&
                                a.MaturityDate.Date <= invMaturityHorizon &&
                                (a.InvestmentScheme == null || a.InvestmentScheme.InvestmentType != "Share"));

                if (branchId > 0)
                {
                    invMatQuery = invMatQuery.Where(a => a.BranchID == branchId);
                }

                var dueInvestments = await invMatQuery
                    .OrderBy(a => a.MaturityDate)
                    .Take(50)
                    .ToListAsync();

                var existingInvMatIds = new HashSet<string>(
                    await _db.SystemNotifications
                        .AsNoTracking()
                        .Where(n => n.BranchID == branchId &&
                                    n.ModuleName == "Investments" &&
                                    n.EntityName == "InvestmentAccount" &&
                                    n.Status == "Active" &&
                                    n.EntityID != null)
                        .Select(n => n.EntityID!)
                        .ToListAsync()
                );

                foreach (var inv in dueInvestments)
                {
                    string invIdStr = inv.InvestmentAccountID.ToString();
                    if (existingInvMatIds.Contains(invIdStr)) continue;

                    int daysDiff = (inv.MaturityDate.Date - bizToday).Days;
                    string priority = daysDiff <= 0 ? "URGENT" : (daysDiff <= 7 ? "HIGH" : "MEDIUM");
                    string statusText = daysDiff < 0
                        ? $"{Math.Abs(daysDiff)} दिवस मुदतपूर्ती थकीत!"
                        : (daysDiff == 0 ? "आज मुदतपूर्ती आहे!" : $"{daysDiff} दिवसांत मुदतपूर्ती");

                    string instName = !string.IsNullOrWhiteSpace(inv.InvestmentInstitution?.InstitutionName)
                        ? inv.InvestmentInstitution!.InstitutionName
                        : "गुंतवणूक संस्था";
                    string schemeName = !string.IsNullOrWhiteSpace(inv.InvestmentScheme?.SchemeName)
                        ? inv.InvestmentScheme!.SchemeName
                        : "गुंतवणूक ठेव";
                    string refNo = !string.IsNullOrWhiteSpace(inv.DepositReceiptNo)
                        ? inv.DepositReceiptNo!
                        : (!string.IsNullOrWhiteSpace(inv.OldInvestmentNo)
                            ? inv.OldInvestmentNo!
                            : (!string.IsNullOrWhiteSpace(inv.InvestmentNo) ? inv.InvestmentNo! : $"INV #{inv.InvestmentAccountID}"));
                    decimal maturityAmt = inv.ExpectedMaturityAmount > 0m ? inv.ExpectedMaturityAmount : inv.PrincipalAmount;

                    string titlePrefix = daysDiff < 0
                        ? "१२. गुंतवणूक मुदतपूर्ती थकीत"
                        : (daysDiff == 0 ? "१२. आज गुंतवणूक मुदतपूर्ती" : "१२. गुंतवणूक मुदतपूर्ती आगामी");

                    _db.SystemNotifications.Add(new SystemNotification
                    {
                        BranchID = branchId > 0 ? branchId : inv.BranchID,
                        ModuleName = "Investments",
                        NotificationType = "InvestmentMaturity",
                        Title = $"{titlePrefix} - {instName}",
                        Description = $"संस्था: {instName} | योजना: {schemeName} | खाते/पावती: {refNo} | मुद्दल: ₹ {inv.PrincipalAmount:N2} | अपेक्षित मुदतपूर्ती: ₹ {maturityAmt:N2} | मुदत तारीख: {inv.MaturityDate:dd/MM/yyyy} ({statusText})",
                        Priority = priority,
                        TargetTab = "inv-claim",
                        EntityName = "InvestmentAccount",
                        EntityID = invIdStr,
                        Amount = maturityAmt,
                        DueDate = inv.MaturityDate,
                        Status = "Active",
                        RoleName = "Manager",
                        CreatedOn = DateTime.Now
                    });
                    existingInvMatIds.Add(invIdStr);
                    createdCount++;
                }

                // 11B. Active Deposit Investments with Periodic Interest Receipt (MIS >= 30d) or Interest Accrual Overdue (>= 90d)
                var activeInvQuery = _db.InvestmentAccounts
                    .AsNoTracking()
                    .Include(a => a.InvestmentInstitution)
                    .Include(a => a.InvestmentScheme)
                    .Where(a => a.Status == "Active" &&
                                a.InterestRate > 0m &&
                                a.PrincipalAmount > 0m &&
                                a.MaturityDate.Date > bizToday &&
                                a.InvestmentDate.Date <= bizToday.AddDays(-28) &&
                                (a.InvestmentScheme == null || a.InvestmentScheme.InvestmentType != "Share"));

                if (branchId > 0)
                {
                    activeInvQuery = activeInvQuery.Where(a => a.BranchID == branchId);
                }

                var activeDepositInvs = await activeInvQuery.ToListAsync();
                if (activeDepositInvs.Count > 0)
                {
                    var activeInvIds = activeDepositInvs.Select(a => a.InvestmentAccountID).ToList();

                    var lastAccrualByInv = await _db.InvestmentInterestAccruals
                        .AsNoTracking()
                        .Where(a => activeInvIds.Contains(a.InvestmentAccountID) && a.IsPosted)
                        .GroupBy(a => a.InvestmentAccountID)
                        .Select(g => new { AccountId = g.Key, LastDate = g.Max(x => x.AccrualDate) })
                        .ToDictionaryAsync(x => x.AccountId, x => x.LastDate.Date);

                    var lastReceiptByInv = await _db.InvestmentInterestReceipts
                        .AsNoTracking()
                        .Where(r => activeInvIds.Contains(r.InvestmentAccountID))
                        .GroupBy(r => r.InvestmentAccountID)
                        .Select(g => new { AccountId = g.Key, LastDate = g.Max(x => x.ReceiptDate) })
                        .ToDictionaryAsync(x => x.AccountId, x => x.LastDate.Date);

                    var existingInvIntIds = new HashSet<string>(
                        await _db.SystemNotifications
                            .AsNoTracking()
                            .Where(n => n.BranchID == branchId &&
                                        n.ModuleName == "Investments" &&
                                        n.EntityName == "InvestmentInterestDue" &&
                                        n.Status == "Active" &&
                                        n.EntityID != null)
                            .Select(n => n.EntityID!)
                            .ToListAsync()
                    );

                    int interestNotifsAdded = 0;
                    foreach (var inv in activeDepositInvs.OrderBy(a => a.InvestmentDate))
                    {
                        if (interestNotifsAdded >= 30) break;

                        string invIdStr = inv.InvestmentAccountID.ToString();
                        if (existingInvIntIds.Contains(invIdStr) || existingInvMatIds.Contains(invIdStr)) continue;

                        string calcMethod = inv.InvestmentScheme?.InterestCalculationMethod ?? "Simple";
                        bool isMis = string.Equals(calcMethod, "MonthlyMIS", StringComparison.OrdinalIgnoreCase);

                        DateTime lastActivity = inv.InvestmentDate.Date;
                        if (lastAccrualByInv.TryGetValue(inv.InvestmentAccountID, out var lastAccr) && lastAccr > lastActivity)
                        {
                            lastActivity = lastAccr;
                        }
                        if (lastReceiptByInv.TryGetValue(inv.InvestmentAccountID, out var lastRec) && lastRec > lastActivity)
                        {
                            lastActivity = lastRec;
                        }

                        int daysSinceLast = (bizToday - lastActivity).Days;
                        int thresholdDays = isMis ? 30 : 90;
                        if (daysSinceLast < thresholdDays) continue;

                        decimal estInterest = Math.Round(inv.PrincipalAmount * inv.InterestRate * daysSinceLast / 36500m, 2, MidpointRounding.AwayFromZero);
                        string instName = !string.IsNullOrWhiteSpace(inv.InvestmentInstitution?.InstitutionName)
                            ? inv.InvestmentInstitution!.InstitutionName
                            : "गुंतवणूक संस्था";
                        string refNo = !string.IsNullOrWhiteSpace(inv.DepositReceiptNo)
                            ? inv.DepositReceiptNo!
                            : (!string.IsNullOrWhiteSpace(inv.OldInvestmentNo)
                                ? inv.OldInvestmentNo!
                                : (!string.IsNullOrWhiteSpace(inv.InvestmentNo) ? inv.InvestmentNo! : $"INV #{inv.InvestmentAccountID}"));

                        _db.SystemNotifications.Add(new SystemNotification
                        {
                            BranchID = branchId > 0 ? branchId : inv.BranchID,
                            ModuleName = "Investments",
                            NotificationType = isMis ? "InvestmentMisInterestDue" : "InvestmentAccrualDue",
                            Title = isMis
                                ? $"१२. गुंतवणूक मासिक व्याज प्राप्ती - {instName}"
                                : $"१२. गुंतवणूक व्याज आकारणी प्रलंबित - {instName}",
                            Description = isMis
                                ? $"संस्था: {instName} | खाते/पावती: {refNo} | {daysSinceLast} दिवसांचे मासिक (MIS) व्याज प्राप्ती बाकी (अंदाजे ₹ {estInterest:N2})."
                                : $"संस्था: {instName} | खाते/पावती: {refNo} | शेवटची आकारणी: {lastActivity:dd/MM/yyyy} ({daysSinceLast} दिवसांचे अंदाजे व्याज ₹ {estInterest:N2} पोस्टिंग प्रलंबित).",
                            Priority = isMis ? "HIGH" : "MEDIUM",
                            TargetTab = "inv-accrual",
                            EntityName = "InvestmentInterestDue",
                            EntityID = invIdStr,
                            Amount = estInterest,
                            DueDate = bizToday,
                            Status = "Active",
                            RoleName = "Manager",
                            CreatedOn = DateTime.Now
                        });
                        existingInvIntIds.Add(invIdStr);
                        interestNotifsAdded++;
                        createdCount++;
                    }
                }
            }
            catch (Exception ex)
            {
                Serilog.Log.Warning(ex, "Failed generating Investment notifications for branch {BranchId}", branchId);
            }

            if (createdCount > 0)
            {
                await _db.SaveChangesAsync();
            }

            return createdCount;
        }

        public async Task<List<SystemNotification>> GetNotificationsAsync(int branchId, string? module = null, string? priority = null, string? status = "Active", string? role = null)
        {
            var query = _db.SystemNotifications.AsNoTracking().AsQueryable();
            if (branchId > 0)
            {
                query = query.Where(n => n.BranchID == branchId);
            }

            if (!string.IsNullOrEmpty(status) && status != "ALL")
            {
                query = query.Where(n => n.Status == status);
            }

            if (!string.IsNullOrEmpty(module) && module != "ALL")
            {
                query = query.Where(n => n.ModuleName == module);
            }

            if (!string.IsNullOrEmpty(priority) && priority != "ALL")
            {
                query = query.Where(n => n.Priority == priority);
            }

            if (!string.IsNullOrEmpty(role) && role != "ALL")
            {
                query = query.Where(n => n.RoleName == role || string.IsNullOrEmpty(n.RoleName));
            }

            return await query
                .OrderByDescending(n => n.Priority == "URGENT")
                .ThenByDescending(n => n.Priority == "HIGH")
                .ThenByDescending(n => n.CreatedOn)
                .ToListAsync();
        }

        public async Task<Dictionary<string, int>> GetModuleCountsAsync(int branchId)
        {
            var baseQuery = _db.SystemNotifications.AsNoTracking().Where(n => n.Status == "Active");
            if (branchId > 0)
            {
                baseQuery = baseQuery.Where(n => n.BranchID == branchId);
            }

            var counts = await baseQuery
                .GroupBy(n => n.ModuleName)
                .Select(g => new { Module = g.Key, Count = g.Count() })
                .ToDictionaryAsync(x => x.Module, x => x.Count);

            var result = new Dictionary<string, int>
            {
                { "ALL", counts.Values.Sum() },
                { "Vouchers", counts.GetValueOrDefault("Vouchers", 0) },
                { "Loans", counts.GetValueOrDefault("Loans", 0) },
                { "LoanApplications", counts.GetValueOrDefault("LoanApplications", 0) },
                { "FD", counts.GetValueOrDefault("FD", 0) },
                { "RD", counts.GetValueOrDefault("RD", 0) },
                { "Shares", counts.GetValueOrDefault("Shares", 0) },
                { "Pigmy", counts.GetValueOrDefault("Pigmy", 0) },
                { "NPA", counts.GetValueOrDefault("NPA", 0) },
                { "Locker", counts.GetValueOrDefault("Locker", 0) },
                { "Investments", counts.GetValueOrDefault("Investments", 0) },
                { "System", counts.GetValueOrDefault("System", 0) }
            };

            return result;
        }

        public async Task<Dictionary<string, object>> GetTaskStatsAsync(int branchId)
        {
            DateTime today = DateTime.Today;
            var activeQuery = _db.SystemNotifications.AsNoTracking().Where(n => n.Status == "Active");
            var completedQuery = _db.SystemNotifications.AsNoTracking().Where(n => n.Status == "Completed" && n.CompletedOn.HasValue && n.CompletedOn.Value.Date == today);

            if (branchId > 0)
            {
                activeQuery = activeQuery.Where(n => n.BranchID == branchId);
                completedQuery = completedQuery.Where(n => n.BranchID == branchId);
            }

            int totalPending = await activeQuery.CountAsync();
            int urgentCount = await activeQuery.CountAsync(n => n.Priority == "URGENT");
            int highCount = await activeQuery.CountAsync(n => n.Priority == "HIGH");
            decimal totalAmount = await activeQuery.SumAsync(n => (decimal?)n.Amount) ?? 0m;
            int completedToday = await completedQuery.CountAsync();
            
            int totalToday = totalPending + completedToday;
            int progressPercentage = totalToday > 0 ? (int)Math.Round((double)completedToday / totalToday * 100) : 100;

            var moduleCounts = await GetModuleCountsAsync(branchId);

            return new Dictionary<string, object>
            {
                { "totalPending", totalPending },
                { "urgentCount", urgentCount },
                { "urgentTasks", urgentCount },
                { "highCount", highCount },
                { "highPriorityTasks", highCount },
                { "totalAmount", totalAmount },
                { "completedToday", completedToday },
                { "progressPercentage", progressPercentage },
                { "completionRate", progressPercentage },
                { "moduleCounts", moduleCounts }
            };
        }

        public async Task<bool> CompleteNotificationAsync(long notificationId, int? userId = null)
        {
            var notification = await _db.SystemNotifications.FindAsync(notificationId);
            if (notification == null) return false;

            notification.Status = "Completed";
            notification.CompletedOn = DateTime.Now;
            notification.CompletedBy = userId;

            await _db.SaveChangesAsync();
            _lastGenPerBranchUtc.TryRemove(notification.BranchID, out _);
            return true;
        }
    }
}
