using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Bhisi.Api.Data;
using Bhisi.Api.Helpers;
using Bhisi.Api.Models;
using System.Security.Claims;

namespace Bhisi.Api.Controllers
{
    [Route("api/[controller]")]
    [ApiController]
    [Authorize]
    [EnforceBranchScope]
    public class ShareCertificatesController : ControllerBase
    {
        private readonly AppDbContext _context;

        public ShareCertificatesController(AppDbContext context)
        {
            _context = context;
        }

        private (int userId, string username, int branchId) GetCurrentUserContext()
        {
            int userId = 1;
            string username = "System";
            int branchId = 1;

            var userClaim = User.FindFirst(ClaimTypes.NameIdentifier) ?? User.FindFirst("UserID") ?? User.FindFirst("sub");
            if (userClaim != null && int.TryParse(userClaim.Value, out int uid)) userId = uid;

            var nameClaim = User.FindFirst(ClaimTypes.Name) ?? User.FindFirst("Username");
            if (nameClaim != null && !string.IsNullOrWhiteSpace(nameClaim.Value)) username = nameClaim.Value;

            var branchClaim = User.FindFirst("BranchID") ?? User.FindFirst("branchID");
            if (branchClaim != null && int.TryParse(branchClaim.Value, out int bid)) branchId = bid;

            return (userId, username, branchId);
        }

        // GET: api/ShareCertificates
        [HttpGet]
        public async Task<IActionResult> GetAllCertificates(
            [FromQuery] int? memberId,
            [FromQuery] int? branchId,
            [FromQuery] string? status,
            [FromQuery] DateTime? fromDate,
            [FromQuery] DateTime? toDate,
            [FromQuery] string? search)
        {
            bool hasExplicitToDate = toDate.HasValue && toDate.Value.Year >= 1900;
            toDate = Helpers.UserContextExtensions.ResolveReportUpperBoundToday(toDate);
            DateTime? sessionCutoffEnd = DateTime.SpecifyKind(toDate.Value.Date.AddDays(1).AddTicks(-1), DateTimeKind.Unspecified);

            // Auto-sync: Ensure every active ShareAccount with TotalShareCount > 0 has at least one ShareCertificate record
            if (!hasExplicitToDate)
            {
                var accountsWithoutCerts = await _context.ShareAccounts
                .Include(sa => sa.Member)
                .Where(sa => sa.TotalShareCount > 0 && sa.Status != "Closed"
                    && !_context.ShareCertificates.Any(c => c.ShareAccountId == sa.ShareAccountId))
                .OrderBy(sa => sa.MemberId)
                .ThenBy(sa => sa.ShareAccountId)
                .ToListAsync();

            if (accountsWithoutCerts.Count > 0)
            {
                long maxToShareNo = await _context.ShareCertificates.MaxAsync(c => (long?)c.ToShareNo) ?? 0;
                int certSeq = await _context.ShareCertificates.CountAsync();
                var (userId, _, _) = GetCurrentUserContext();

                foreach (var sa in accountsWithoutCerts)
                {
                    int shares = sa.TotalShareCount;
                    if (shares <= 0) continue;

                    decimal faceVal = sa.TotalShareAmount > 0 ? Math.Round(sa.TotalShareAmount / shares, 2) : 100m;
                    if (faceVal <= 0) faceVal = 100m;

                    long fromNo = maxToShareNo + 1;
                    long toNo = fromNo + shares - 1;
                    maxToShareNo = toNo;
                    certSeq++;

                    DateTime issueDt = sa.OpeningDate != default
                        ? sa.OpeningDate
                        : (sa.Member != null && sa.Member.JoiningDate != default ? sa.Member.JoiningDate : DateTime.Today);

                    string certNo = !string.IsNullOrWhiteSpace(sa.LegacyAccountNumber)
                        ? $"CERT-{sa.LegacyAccountNumber.Trim()}"
                        : $"CERT-{issueDt.Year}-{certSeq:D5}";

                    while (await _context.ShareCertificates.AnyAsync(c => c.CertificateNo == certNo))
                    {
                        certSeq++;
                        certNo = $"CERT-{issueDt.Year}-{certSeq:D5}";
                    }

                    int custId = sa.CustomerID > 0
                        ? sa.CustomerID
                        : (sa.Member?.CustomerID ?? 1);

                    _context.ShareCertificates.Add(new ShareCertificate
                    {
                        ShareAccountId = sa.ShareAccountId,
                        CustomerID = custId,
                        CertificateNo = certNo,
                        IssueDate = issueDt,
                        FromShareNo = fromNo,
                        ToShareNo = toNo,
                        NumberOfShares = shares,
                        FaceValue = faceVal,
                        Status = "Active",
                        PrintCount = 0,
                        CreatedBy = userId,
                        CreatedDate = DateTime.UtcNow
                    });
                }

                await _context.SaveChangesAsync();
                }
            }

            var query = _context.ShareCertificates
                .AsNoTracking()
                .AsSplitQuery()
                .Include(c => c.Customer)
                    .ThenInclude(cust => cust!.Branch)
                .Include(c => c.ShareAccount)
                    .ThenInclude(sa => sa!.Customer)
                        .ThenInclude(cust => cust!.Branch)
                .Include(c => c.ShareAccount)
                    .ThenInclude(sa => sa!.Member)
                        .ThenInclude(m => m!.Customer)
                .Include(c => c.ShareAccount)
                    .ThenInclude(sa => sa!.Member)
                        .ThenInclude(m => m!.Branch)
                .AsQueryable();

            if (memberId.HasValue && memberId.Value > 0)
            {
                query = query.Where(c => c.ShareAccount != null && c.ShareAccount.MemberId == memberId.Value);
            }

            int? effBranch = User.ResolveOptionalBranchId(branchId > 0 ? branchId : null);
            if (effBranch.HasValue && effBranch.Value > 0)
            {
                query = query.Where(c =>
                    (c.ShareAccount != null && c.ShareAccount.Member != null && c.ShareAccount.Member.BranchID == effBranch.Value) ||
                    (c.Customer != null && c.Customer.BranchID == effBranch.Value));
            }

            if (!string.IsNullOrWhiteSpace(status) && !status.Equals("ALL", StringComparison.OrdinalIgnoreCase))
            {
                if (status.Equals("Active", StringComparison.OrdinalIgnoreCase))
                {
                    query = query.Where(c => c.Status == "Active" || c.Status == "Issued" || c.Status == "OpeningBalance");
                }
                else
                {
                    query = query.Where(c => c.Status == status);
                }
            }

            if (fromDate.HasValue)
            {
                query = query.Where(c => c.IssueDate.Date >= fromDate.Value.Date);
            }

            if (toDate.HasValue)
            {
                query = query.Where(c => c.IssueDate.Date <= toDate.Value.Date);
            }

            var list = await query
                .OrderBy(c => c.CertificateId)
                .ToListAsync();

            // Fetch Joint Members for all related members in one query
            var memberIds = list
                .Where(c => c.ShareAccount != null && c.ShareAccount.MemberId > 0)
                .Select(c => c.ShareAccount!.MemberId)
                .Distinct()
                .ToList();

            var jointMembersDict = await _context.JointMembers
                .AsNoTracking()
                .Where(j => memberIds.Contains(j.PrimaryMemberID) && j.Status == "Active")
                .GroupBy(j => j.PrimaryMemberID)
                .ToDictionaryAsync(
                    g => g.Key,
                    g => string.Join(", ", g.Select(j => $"{j.FirstName} {j.MiddleName} {j.LastName}".Trim().Replace("  ", " ") + (string.IsNullOrWhiteSpace(j.RelationWithPrimary) ? "" : $" ({j.RelationWithPrimary})")))
                );

            var today = DateTime.Today;

            var result = list.Select(c =>
            {
                var member = c.ShareAccount?.Member;
                var customer = member?.Customer ?? c.ShareAccount?.Customer ?? c.Customer;
                int mId = member?.MemberID ?? 0;
                string joint = jointMembersDict.ContainsKey(mId) ? jointMembersDict[mId] : "";

                string firstName = customer?.FirstName ?? "";
                string middleName = customer?.MiddleName ?? "";
                string lastName = customer?.LastName ?? "";
                string fullName = string.Join(" ", new[] { firstName, middleName, lastName }.Where(x => !string.IsNullOrWhiteSpace(x))).Trim();

                string firstNameEng = customer?.FirstNameEng ?? "";
                string middleNameEng = customer?.MiddleNameEng ?? "";
                string lastNameEng = customer?.LastNameEng ?? "";
                string fullNameEng = string.Join(" ", new[] { firstNameEng, middleNameEng, lastNameEng }.Where(x => !string.IsNullOrWhiteSpace(x))).Trim();

                int? age = null;
                if (customer?.BirthDate != null)
                {
                    int calcAge = today.Year - customer.BirthDate.Value.Year;
                    if (customer.BirthDate.Value.Date > today.AddYears(-calcAge)) calcAge--;
                    if (calcAge > 0 && calcAge < 130) age = calcAge;
                }

                string normalizedStatus = (c.Status == "Issued" || c.Status == "OpeningBalance") ? "Active" : c.Status;
                int resolvedBranchId = member?.BranchID ?? customer?.BranchID ?? 1;
                string resolvedBranchName = member?.Branch?.BranchName ?? customer?.Branch?.BranchName ?? "मुख्य शाखा (Main Branch)";

                return new
                {
                    c.CertificateId,
                    c.CertificateNo,
                    IssueDate = c.IssueDate.ToString("yyyy-MM-dd"),
                    MemberId = mId,
                    BranchId = resolvedBranchId,
                    BranchName = resolvedBranchName,
                    MemberName = fullName,
                    MemberNameEng = fullNameEng,
                    MemberNo = member?.MemberCode ?? (mId > 0 ? $"MEM{mId:D4}" : ""),
                    AccountNo = c.ShareAccount?.AccountNo ?? "",
                    CIFNo = customer?.CIFNo ?? "",
                    LegacyMemberNo = member?.LegacyMemberNo ?? c.ShareAccount?.LegacyAccountNumber ?? customer?.LegacyCustomerNo ?? "",
                    c.FromShareNo,
                    c.ToShareNo,
                    c.NumberOfShares,
                    c.FaceValue,
                    TotalAmount = c.NumberOfShares * c.FaceValue,
                    Status = normalizedStatus,
                    RawStatus = c.Status,
                    c.PrintCount,
                    c.CancellationReason,
                    MemberAddress = customer?.Address ?? customer?.Village ?? "",
                    Village = customer?.Village ?? "",
                    Taluka = customer?.Taluka ?? "",
                    District = customer?.District ?? "",
                    MobileNo = customer?.MobileNo ?? "",
                    FatherHusbandName = middleName,
                    Occupation = customer?.Occupation ?? "",
                    Age = age,
                    NomineeName = customer?.NomineeName ?? "",
                    NomineeRelation = customer?.NomineeRelation ?? "",
                    JointMemberNames = joint,
                    MembershipType = member?.MembershipType ?? "Regular"
                };
            });

            if (!string.IsNullOrWhiteSpace(search))
            {
                string s = search.Trim().ToLower();
                result = result.Where(c =>
                    c.CertificateNo.ToLower().Contains(s) ||
                    c.MemberNo.ToLower().Contains(s) ||
                    c.LegacyMemberNo.ToLower().Contains(s) ||
                    c.CIFNo.ToLower().Contains(s) ||
                    c.MemberName.ToLower().Contains(s) ||
                    c.MemberNameEng.ToLower().Contains(s) ||
                    c.AccountNo.ToLower().Contains(s) ||
                    c.MobileNo.Contains(s) ||
                    c.Village.ToLower().Contains(s)
                );
            }

            return Ok(result.ToList());
        }

        // GET: api/ShareCertificates/Member/5 or api/ShareCertificates/ByMember/5 or api/ShareCertificates/Customer/5
        [HttpGet("Member/{memberId}")]
        [HttpGet("ByMember/{memberId}")]
        [HttpGet("Customer/{customerId}")]
        [HttpGet("ByCustomer/{customerId}")]
        public async Task<IActionResult> GetMemberCertificates(int memberId, [FromRoute] int? customerId = null)
        {
            int targetId = customerId.HasValue && customerId.Value > 0 ? customerId.Value : memberId;
            var account = await _context.ShareAccounts
                .Include(s => s.Member)
                .FirstOrDefaultAsync(s => s.CustomerID == targetId || s.MemberId == targetId || (s.Member != null && s.Member.CustomerID == targetId));

            if (account == null)
            {
                return Ok(new List<object>()); // Empty list if no account
            }

            int resolvedMemId = account.MemberId;
            var jointMembers = await _context.JointMembers
                .Where(j => j.PrimaryMemberID == resolvedMemId && j.Status == "Active")
                .ToListAsync();

            string jointMemberNames = jointMembers.Any()
                ? string.Join(", ", jointMembers.Select(j => $"{j.FirstName} {j.MiddleName} {j.LastName}".Trim().Replace("  ", " ") + (string.IsNullOrWhiteSpace(j.RelationWithPrimary) ? "" : $" ({j.RelationWithPrimary})")))
                : "";

            var list = await _context.ShareCertificates
                .AsNoTracking()
                .Include(c => c.Customer)
                .Include(c => c.ShareAccount)
                    .ThenInclude(sa => sa!.Customer)
                .Include(c => c.ShareAccount)
                    .ThenInclude(sa => sa!.Member)
                        .ThenInclude(m => m!.Customer)
                .Where(c => c.ShareAccountId == account.ShareAccountId)
                .OrderByDescending(c => c.IssueDate)
                .ToListAsync();

            var certificates = list.Select(c =>
            {
                var member = c.ShareAccount?.Member;
                var customer = member?.Customer ?? c.ShareAccount?.Customer ?? c.Customer;
                string firstName = customer?.FirstName ?? "";
                string middleName = customer?.MiddleName ?? "";
                string lastName = customer?.LastName ?? "";
                string fullName = string.Join(" ", new[] { firstName, middleName, lastName }.Where(x => !string.IsNullOrWhiteSpace(x))).Trim();
                string normalizedStatus = (c.Status == "Issued" || c.Status == "OpeningBalance") ? "Active" : c.Status;

                return new
                {
                    c.CertificateId,
                    c.CertificateNo,
                    IssueDate = c.IssueDate.ToString("yyyy-MM-dd"),
                    MemberName = fullName,
                    MemberNameEng = $"{customer?.FirstNameEng ?? ""} {customer?.LastNameEng ?? ""}".Trim(),
                    MemberNo = member?.MemberCode ?? "",
                    AccountNo = c.ShareAccount?.AccountNo ?? "",
                    CIFNo = customer?.CIFNo ?? "",
                    LegacyMemberNo = member?.LegacyMemberNo ?? c.ShareAccount?.LegacyAccountNumber ?? "",
                    c.FromShareNo,
                    c.ToShareNo,
                    c.NumberOfShares,
                    c.FaceValue,
                    TotalAmount = c.NumberOfShares * c.FaceValue,
                    Status = normalizedStatus,
                    RawStatus = c.Status,
                    c.PrintCount,
                    MemberAddress = customer?.Address ?? customer?.Village ?? "",
                    Village = customer?.Village ?? "",
                    MobileNo = customer?.MobileNo ?? "",
                    FatherHusbandName = middleName,
                    Occupation = customer?.Occupation ?? "",
                    NomineeName = customer?.NomineeName ?? "",
                    NomineeRelation = customer?.NomineeRelation ?? "",
                    JointMemberNames = jointMemberNames,
                    MembershipType = member?.MembershipType ?? "Regular"
                };
            }).ToList();

            return Ok(certificates);
        }

        // GET: api/ShareCertificates/ByDisbursement/5
        [HttpGet("ByDisbursement/{disbursementId}")]
        public async Task<IActionResult> GetCertificateByDisbursement(int disbursementId)
        {
            var disbursement = await _context.LoanDisbursements
                .Include(d => d.LoanAccount)
                    .ThenInclude(l => l!.Member)
                .Include(d => d.Voucher)
                .FirstOrDefaultAsync(d => d.LoanDisbursementID == disbursementId);

            if (disbursement == null)
            {
                return NotFound(new { message = "कर्ज वाटप नोंद सापडली नाही." });
            }

            int memberId = disbursement.LoanAccount?.MemberID ?? 0;
            if (memberId <= 0)
            {
                return BadRequest(new { message = "या कर्ज खात्याशी संबंधित सभासद आढळला नाही." });
            }

            // Check if share deduction occurred
            decimal shareDed = disbursement.ShareDeduction;
            if (shareDed <= 0)
            {
                return BadRequest(new { message = "या कर्ज वितरणावर शेअर्स कपात (Share Deduction) झालेली नाही." });
            }

            int numShares = (int)(shareDed / 100m);
            if (numShares <= 0) numShares = 1;

            var shareAcc = await _context.ShareAccounts
                .Include(sa => sa.Member)
                    .ThenInclude(m => m!.Customer)
                .FirstOrDefaultAsync(sa => sa.MemberId == memberId);

            if (shareAcc == null)
            {
                return NotFound(new { message = "सभासदाचे शेअर्स खाते सापडले नाही." });
            }

            // Find matching ShareCertificate
            ShareCertificate? cert = null;

            // Strategy 1: Find by voucher link via ShareTransactions
            if (disbursement.VoucherID.HasValue)
            {
                var shareTx = await _context.ShareTransactions
                    .FirstOrDefaultAsync(st => st.VoucherId == disbursement.VoucherID.Value);

                if (shareTx != null)
                {
                    cert = await _context.ShareCertificates
                        .Where(c => c.ShareAccountId == shareAcc.ShareAccountId && c.NumberOfShares == shareTx.NumberOfShares)
                        .OrderByDescending(c => c.CertificateId)
                        .FirstOrDefaultAsync();
                }
            }

            // Strategy 2: Fallback to most recent certificate for this account matching shares
            if (cert == null)
            {
                cert = await _context.ShareCertificates
                    .Where(c => c.ShareAccountId == shareAcc.ShareAccountId && c.NumberOfShares == numShares)
                    .OrderByDescending(c => c.CertificateId)
                    .FirstOrDefaultAsync();
            }

            // Strategy 3: Fallback to any latest active certificate for this account
            if (cert == null)
            {
                cert = await _context.ShareCertificates
                    .Where(c => c.ShareAccountId == shareAcc.ShareAccountId && c.Status != "Cancelled")
                    .OrderByDescending(c => c.CertificateId)
                    .FirstOrDefaultAsync();
            }

            // Strategy 4: If still no certificate found (e.g. legacy data or missed cert creation), auto-generate it now!
            if (cert == null)
            {
                int nextCertCount = await _context.ShareCertificates.CountAsync() + 1;
                int maxToShareNo = await _context.ShareCertificates.MaxAsync(c => (int?)c.ToShareNo) ?? 0;
                int nextFromShareNo = maxToShareNo + 1;
                int nextToShareNo = nextFromShareNo + numShares - 1;
                string certNo = $"CERT-{disbursement.DisbursementDate.Year}-{nextCertCount:D5}";

                cert = new ShareCertificate
                {
                    ShareAccountId = shareAcc.ShareAccountId,
                    CustomerID = shareAcc.Member?.CustomerID ?? disbursement.LoanAccount?.Member?.CustomerID ?? 1,
                    CertificateNo = certNo,
                    FromShareNo = nextFromShareNo,
                    ToShareNo = nextToShareNo,
                    NumberOfShares = numShares,
                    FaceValue = 100m,
                    IssueDate = disbursement.DisbursementDate,
                    Status = "Issued",
                    PrintCount = 0
                };
                _context.ShareCertificates.Add(cert);
                await _context.SaveChangesAsync();
            }

            var member = shareAcc.Member ?? disbursement.LoanAccount?.Member;

            var jointMembers = await _context.JointMembers
                .Where(j => j.PrimaryMemberID == memberId && j.Status == "Active")
                .ToListAsync();

            string jointMemberNames = jointMembers.Any()
                ? string.Join(", ", jointMembers.Select(j => $"{j.FirstName} {j.MiddleName} {j.LastName}".Trim().Replace("  ", " ") + (string.IsNullOrWhiteSpace(j.RelationWithPrimary) ? "" : $" ({j.RelationWithPrimary})")))
                : "";

            var result = new
            {
                cert.CertificateId,
                cert.CertificateNo,
                IssueDate = cert.IssueDate.ToString("yyyy-MM-dd"),
                MemberName = $"{member?.Customer?.FirstName ?? ""} {(member?.Customer?.MiddleName != null ? member.Customer.MiddleName + " " : "")}{member?.Customer?.LastName ?? ""}".Trim(),
                MemberNameEng = $"{member?.Customer?.FirstNameEng ?? ""} {member?.Customer?.LastNameEng ?? ""}".Trim(),
                MemberNo = member?.MemberCode ?? "",
                AccountNo = shareAcc.AccountNo,
                CIFNo = member?.Customer?.CIFNo ?? "",
                LegacyMemberNo = member?.LegacyMemberNo ?? "",
                cert.FromShareNo,
                cert.ToShareNo,
                cert.NumberOfShares,
                cert.FaceValue,
                TotalAmount = cert.NumberOfShares * cert.FaceValue,
                cert.Status,
                cert.PrintCount,
                MemberAddress = member?.Customer?.Address ?? member?.Customer?.Village ?? "",
                Village = member?.Customer?.Village ?? "",
                MobileNo = member?.Customer?.MobileNo ?? "",
                FatherHusbandName = member?.Customer?.MiddleName ?? "",
                JointMemberNames = jointMemberNames,
                MembershipType = member?.MembershipType ?? "Regular"
            };

            return Ok(result);
        }

        public class CancelCertificateRequest
        {
            public string Reason { get; set; } = string.Empty;
            public string PaymentMode { get; set; } = "Cash"; // "Cash", "Transfer", "Bank"
            public int? SavingAccountId { get; set; }
            public int? BankLedgerId { get; set; }
            public int? CashLedgerId { get; set; }
            public int BranchId { get; set; } = 1;
            public DateTime? CancellationDate { get; set; }
        }

        // POST: api/ShareCertificates/5/cancel
        [HttpPost("{id}/cancel")]
        public async Task<IActionResult> CancelCertificate(int id, [FromBody] CancelCertificateRequest request)
        {
            using var dbTransaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var certificate = await _context.ShareCertificates
                    .Include(c => c.ShareAccount)
                        .ThenInclude(sa => sa!.Member)
                            .ThenInclude(m => m!.Customer)
                    .FirstOrDefaultAsync(c => c.CertificateId == id);

                if (certificate == null) return NotFound("शेअर प्रमाणपत्र सापडले नाही.");

                if (certificate.Status == "Cancelled") return BadRequest("हे प्रमाणपत्र आधीच रद्द केलेले आहे.");

                var account = certificate.ShareAccount;
                if (account == null)
                {
                    account = await _context.ShareAccounts.FindAsync(certificate.ShareAccountId);
                }

                if (account == null) return BadRequest("संबंधित शेअर खाते सापडले नाही.");

                var member = account.Member;
                if (member == null)
                {
                    member = await _context.Members.Include(m => m.Customer).FirstOrDefaultAsync(m => m.MemberID == account.MemberId);
                }

                int certBranch = member?.BranchID ?? member?.Customer?.BranchID ?? 0;
                if (certBranch > 0 && !User.CanAccessBranch(certBranch))
                {
                    await dbTransaction.RollbackAsync();
                    return Forbid();
                }
                request.BranchId = User.ResolveRequiredBranchId(request.BranchId > 0 ? request.BranchId : (certBranch > 0 ? certBranch : (int?)null));

                decimal totalAmount = certificate.NumberOfShares * certificate.FaceValue;

                // 1. Mark Certificate as Cancelled
                certificate.Status = "Cancelled";
                certificate.CancellationReason = request.Reason;
                certificate.ModifiedDate = DateTime.UtcNow;
                _context.Entry(certificate).State = EntityState.Modified;

                // 2. Rollback Share Account Balances
                account.TotalShareCount = Math.Max(0, account.TotalShareCount - certificate.NumberOfShares);
                account.TotalShareAmount = Math.Max(0, account.TotalShareAmount - totalAmount);
                _context.Entry(account).State = EntityState.Modified;

                // 3. Resolve Share Capital Ledger
                var shareCapitalLedger = await Helpers.ShareLedgerHelper.GetShareCapitalLedgerAsync(_context);

                // 4. Determine Credit Ledger (Refund Source / Destination)
                int creditLedgerId;
                SavingAccountMaster? savingAccount = null;

                if (request.PaymentMode == "Transfer" && request.SavingAccountId.HasValue)
                {
                    savingAccount = await _context.SavingAccountMasters.FindAsync(request.SavingAccountId.Value);
                    if (savingAccount != null)
                    {
                        var (userId, _, _) = GetCurrentUserContext();
                        savingAccount.CurrentBalance += totalAmount;
                        _context.Entry(savingAccount).State = EntityState.Modified;

                        DateTime effDate = request.CancellationDate?.Date ?? DateTime.Today;
                        _context.SavingTransactions.Add(new SavingTransaction
                        {
                            SavingAccountID = savingAccount.SavingAccountID,
                            CustomerID = savingAccount.CustomerID,
                            BranchID = request.BranchId > 0 ? request.BranchId : savingAccount.BranchID,
                            TransactionDate = effDate,
                            TransactionType = "Deposit",
                            PaymentMode = "Transfer",
                            Amount = totalAmount,
                            BalanceAfterTxn = savingAccount.CurrentBalance,
                            Narration = $"शेअर प्रमाणपत्र रद्दीकरण परतावा जमा (Share Certificate Cancellation Reversal: {certificate.CertificateNo})",
                            CreatedBy = userId,
                            CreatedOn = DateTime.Now
                        });

                        creditLedgerId = await Helpers.SavingLedgerHelper.ResolveSavingLiabilityLedgerIdAsync(_context, savingAccount);
                    }
                    else
                    {
                        creditLedgerId = await Helpers.CashLedgerHelper.GetCashLedgerIdAsync(_context, request.BranchId, "SHARE");
                    }
                }
                else if (Helpers.BankLedgerHelper.IsBankPaymentMode(request.PaymentMode))
                {
                    var bankCheck = await Helpers.BankLedgerHelper.ValidateBankLedgerAsync(_context, request.BankLedgerId);
                    if (!bankCheck.IsValid)
                    {
                        await dbTransaction.RollbackAsync();
                        return BadRequest(new { message = bankCheck.ErrorMessage });
                    }
                    creditLedgerId = bankCheck.LedgerId;
                }
                else if (request.CashLedgerId.HasValue && request.CashLedgerId.Value > 0)
                {
                    creditLedgerId = request.CashLedgerId.Value;
                }
                else
                {
                    creditLedgerId = await Helpers.CashLedgerHelper.GetCashLedgerIdAsync(_context, request.BranchId, "SHARE");
                }

                // 5. Generate Accounting Voucher in Day Book (Payment / Journal Voucher)
                DateTime effCertDate = request.CancellationDate?.Date ?? DateTime.Today;
                var voucherDate = effCertDate;
                int vchCount = await _context.Vouchers.CountAsync() + 1;
                string memberNameStr = member?.Customer != null ? $"{member.Customer.FirstName} {member.Customer.LastName}".Trim() : "सभासद";

                var (actionUserId, _, _) = GetCurrentUserContext();
                var voucher = new Voucher
                {
                    BranchID = request.BranchId,
                    VoucherNo = await Helpers.VoucherNumberHelper.NextVoucherNoAsync(_context, $"VCH-SHR-CNL-{voucherDate:yyyyMMdd}-", 4),
                    VoucherDate = voucherDate,
                    VoucherType = request.PaymentMode == "Transfer" ? "Journal" : "Payment",
                    TotalAmount = totalAmount,
                    Narration = $"शेअर प्रमाणपत्र रद्दीकरण (Share Certificate Cancellation: {certificate.CertificateNo}) - {memberNameStr} ({certificate.NumberOfShares} शेअर्स). कारण: {request.Reason}",
                    Status = "Pending", // 🌟 CBS Maker-Checker: Pending Passing
                    CreatedBy = actionUserId,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        // Share Capital Decreases -> Debit
                        new VoucherDetail { LedgerID = shareCapitalLedger.LedgerID, DrCr = "Dr", Amount = totalAmount },
                        // Cash / Bank / Saving -> Credit
                        new VoucherDetail { LedgerID = creditLedgerId, DrCr = "Cr", Amount = totalAmount }
                    }
                };
                _context.Vouchers.Add(voucher);
                await _context.SaveChangesAsync();

                // 6. Create ShareTransaction Record
                foreach (var st in _context.SavingTransactions.Local.Where(x => string.IsNullOrEmpty(x.VoucherNo)))
                {
                    st.VoucherNo = voucher.VoucherNo;
                }
                var shareTxn = new ShareTransaction
                {
                    ShareAccountId = account.ShareAccountId,
                    CustomerID = member?.CustomerID ?? (account.CustomerID > 0 ? account.CustomerID : (account.Member?.CustomerID ?? 1)),
                    TransactionDate = effCertDate,
                    TransactionType = "Withdrawal",
                    NumberOfShares = certificate.NumberOfShares,
                    Amount = totalAmount,
                    Narration = $"प्रमाणपत्र रद्दीकरण ({certificate.CertificateNo}): {request.Reason}",
                    VoucherId = voucher.VoucherID
                };
                _context.ShareTransactions.Add(shareTxn);

                await _context.SaveChangesAsync();
                await dbTransaction.CommitAsync();

                return Ok(new 
                { 
                    message = $"शेअर प्रमाणपत्र ({certificate.CertificateNo}) यशस्वीरित्या रद्द केले. रोजकीर्द व्हाउचर तयार झाले: {voucher.VoucherNo}",
                    voucherNo = voucher.VoucherNo,
                    amount = totalAmount
                });
            }
            catch (Exception ex)
            {
                await dbTransaction.RollbackAsync();
                return StatusCode(500, $"रद्दीकरण करताना त्रुटी आली: {ex.Message}");
            }
        }

        // POST: api/ShareCertificates/5/print
        [HttpPost("{id}/print")]
        public async Task<IActionResult> LogPrint(int id)
        {
            var certificate = await _context.ShareCertificates
                .Include(c => c.ShareAccount).ThenInclude(sa => sa!.Member)
                .Include(c => c.Customer)
                .FirstOrDefaultAsync(c => c.CertificateId == id);
            if (certificate == null) return NotFound("Certificate not found.");
            int certBranch = certificate.ShareAccount?.Member?.BranchID ?? certificate.Customer?.BranchID ?? 0;
            if (certBranch > 0 && !User.CanAccessBranch(certBranch)) return Forbid();

            certificate.PrintCount += 1;
            
            var (userId, _, _) = GetCurrentUserContext();
            var printLog = new ShareCertificatePrintHistory
            {
                CertificateId = id,
                ActionType = "Print",
                PrintedBy = userId,
                PrintedOn = DateTime.Now
            };

            _context.ShareCertificatePrintHistories.Add(printLog);
            _context.ShareCertificates.Update(certificate);
            
            await _context.SaveChangesAsync();

            return Ok(new { message = "Print logged successfully.", printCount = certificate.PrintCount });
        }

        public class UpdateCertificateRequest
        {
            public DateTime? IssueDate { get; set; }
            public string? CancellationReason { get; set; }
        }

        // PUT: api/ShareCertificates/5
        [HttpPut("{id}")]
        public async Task<IActionResult> UpdateCertificate(int id, [FromBody] UpdateCertificateRequest request)
        {
            var certificate = await _context.ShareCertificates
                .Include(c => c.ShareAccount).ThenInclude(sa => sa!.Member)
                .Include(c => c.Customer)
                .FirstOrDefaultAsync(c => c.CertificateId == id);
            if (certificate == null) return NotFound("Certificate not found.");
            int certBranch = certificate.ShareAccount?.Member?.BranchID ?? certificate.Customer?.BranchID ?? 0;
            if (certBranch > 0 && !User.CanAccessBranch(certBranch)) return Forbid();

            if (request.IssueDate.HasValue)
            {
                certificate.IssueDate = request.IssueDate.Value.Date;
            }
            if (request.CancellationReason != null)
            {
                certificate.CancellationReason = request.CancellationReason.Trim();
            }
            certificate.ModifiedDate = DateTime.UtcNow;

            _context.Entry(certificate).State = EntityState.Modified;
            await _context.SaveChangesAsync();

            return Ok(new { message = "प्रमाणपत्र तपशील यशस्वीरित्या अद्ययावत केला." });
        }
    }
}
