using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Threading.Tasks;
using Bhisi.Api.Controllers;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Xunit;

namespace Bhisi.Api.Tests
{
    public class LoanSanctionWorkflowTests
    {
        private static readonly JsonSerializerOptions JsonOpts = new()
        {
            PropertyNameCaseInsensitive = true,
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
            Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
        };

        private static AppDbContext CreateDbContext(string dbName)
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase(databaseName: dbName)
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static ControllerContext CreateControllerContext(int userId = 1, string role = "Admin", int branchId = 1, bool isHo = true)
        {
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.NameIdentifier, userId.ToString()),
                new Claim("UserID", userId.ToString()),
                new Claim(ClaimTypes.Name, $"user{userId}"),
                new Claim(ClaimTypes.Role, role),
                new Claim("BranchID", branchId.ToString()),
                new Claim("IsHeadOffice", isHo ? "true" : "false")
            };
            return new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"))
                }
            };
        }

        private static JsonElement ParseIActionResult(IActionResult result)
        {
            var objRes = Assert.IsAssignableFrom<ObjectResult>(result);
            var json = JsonSerializer.Serialize(objRes.Value, JsonOpts);
            using var doc = JsonDocument.Parse(json);
            return doc.RootElement.Clone();
        }

        private static void SeedEnvironment(AppDbContext db)
        {
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-27",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true,
                IsClosed = false
            });

            db.Branches.Add(new Branch
            {
                BranchID = 1,
                BranchCode = "001",
                BranchName = "मुख्य शाखा",
                BranchType = "HeadOffice",
                DefaultCashLedgerID = 158,
                IsActive = true
            });

            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupCode = "A1", GroupName = "तारणी कर्जे", NatureOfGroup = "Assets", DisplayOrder = 1 },
                new AccountGroup { GroupID = 2, GroupCode = "I1", GroupName = "कर्ज व्याज", NatureOfGroup = "Income", DisplayOrder = 2 },
                new AccountGroup { GroupID = 3, GroupCode = "A2", GroupName = "येणे कर्ज व्याज", NatureOfGroup = "Assets", DisplayOrder = 3 },
                new AccountGroup { GroupID = 4, GroupCode = "C1", GroupName = "रोख शिल्लक", NatureOfGroup = "Assets", DisplayOrder = 4 },
                new AccountGroup { GroupID = 5, GroupCode = "L1", GroupName = "भाग भांडवल", NatureOfGroup = "Liabilities", DisplayOrder = 5 }
            );

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 158, LedgerName = "हाता. रोख शिल्लक मेन शाखा", GroupID = 4, AccountType = "Cash In Hand", IsActive = true },
                new Ledger { LedgerID = 201, LedgerName = "वैयक्तिक कर्ज", GroupID = 1, AccountType = "General", IsActive = true },
                new Ledger { LedgerID = 301, LedgerName = "कर्ज व्याज जमा", GroupID = 2, AccountType = "General", IsActive = true },
                new Ledger { LedgerID = 401, LedgerName = "येणे कर्ज व्याज", GroupID = 3, AccountType = "General", IsActive = true },
                new Ledger { LedgerID = 501, LedgerName = "सभासद भाग भांडवल", GroupID = 5, AccountType = "Share Capital", IsActive = true }
            );

            db.LoanRates.Add(new LoanRate
            {
                LoanRateID = 1,
                LoanCode = "LN01",
                LoanType = "वैयक्तिक कर्ज",
                ShortName = "वैयक्तिक कर्ज १२%",
                InterestRate = 12m,
                OverdueInterestRate = 2m,
                DurationMonths = 12,
                InstallmentCount = 12,
                InstallmentType = "मासिक",
                LoanInstallmentType = "समान हप्ता",
                InterestCalculationMethod = "Reducing (घटती पद्धत)",
                LoanLedgerID = 201,
                InterestLedgerID = 301,
                ReceivableInterestLedgerID = 401,
                IsActive = true
            });

            db.Customers.AddRange(
                new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF0001", FirstName = "रमेश", LastName = "जाधव", Status = "Active" },
                new Customer { CustomerID = 2, BranchID = 1, CIFNo = "CIF0002", FirstName = "सुनील", LastName = "पाटील", Status = "Active" }
            );

            db.Members.AddRange(
                new Member { MemberID = 1, CustomerID = 1, MemberCode = "MEM0001", MembershipType = "Regular", Status = "Active" },
                new Member { MemberID = 2, CustomerID = 2, MemberCode = "MEM0002", MembershipType = "Regular", Status = "Active" }
            );
        }

        [Fact]
        public async Task UnsanctionedApplication_ExcludedFromPendingDisbursements_AndBlockedAtDisbursement()
        {
            using var db = CreateDbContext(nameof(UnsanctionedApplication_ExcludedFromPendingDisbursements_AndBlockedAtDisbursement));
            SeedEnvironment(db);
            await db.SaveChangesAsync();

            var appCtrl = new LoanApplicationsController(db) { ControllerContext = CreateControllerContext() };
            var disbCtrl = new LoanDisbursementsController(db) { ControllerContext = CreateControllerContext() };

            var postRes = await appCtrl.PostLoanApplication(new LoanApplication
            {
                BranchID = 1,
                ApplicationDate = new DateTime(2026, 6, 1),
                CustomerID = 1,
                Guarantor1CustomerID = 2,
                LoanRateID = 1,
                RequestedAmount = 100000m,
                InterestRate = 12m,
                DurationMonths = 12,
                NoOfInstallments = 12,
                InstallmentFrequency = "मासिक",
                InstallmentAmount = 8885m
            });

            var okCreated = Assert.IsType<OkObjectResult>(postRes.Result);
            var savedApp = Assert.IsType<LoanApplication>(okCreated.Value);
            Assert.Equal("Pending", savedApp.SanctionStatus);

            // Should appear in pending-sanctions, NOT in pending-disbursements
            var pendingSancRes = await appCtrl.GetPendingSanctions(branchId: 1, status: "Pending");
            var pendingSancList = Assert.IsAssignableFrom<IEnumerable<LoanApplication>>(Assert.IsType<OkObjectResult>(pendingSancRes.Result).Value);
            Assert.Contains(pendingSancList, a => a.LoanApplicationID == savedApp.LoanApplicationID);

            var pendingDisbRes = await appCtrl.GetPendingDisbursements(branchId: 1);
            var pendingDisbList = Assert.IsAssignableFrom<IEnumerable<LoanApplication>>(Assert.IsType<OkObjectResult>(pendingDisbRes.Result).Value);
            Assert.Empty(pendingDisbList);

            // Direct disbursement without sanction must fail
            var blockedDisb = await disbCtrl.PostLoanDisbursement(new LoanDisbursement
            {
                BranchID = 1,
                DisbursementDate = new DateTime(2026, 6, 2),
                SanctionedAmount = 100000m,
                DisbursementAmount = 100000m,
                NetAmountPaid = 100000m,
                PaymentMode = "Cash",
                LoanAccount = new LoanAccount
                {
                    BranchID = 1,
                    LoanApplicationID = savedApp.LoanApplicationID,
                    CustomerID = 1,
                    LoanRateID = 1,
                    OpeningDate = new DateTime(2026, 6, 2)
                }
            });
            Assert.IsType<BadRequestObjectResult>(blockedDisb.Result);
        }

        [Fact]
        public async Task PartialSanction_EnforcesSanctionedLimit_AndStampsResolutionAndSanctionDateOnLoanAccount()
        {
            using var db = CreateDbContext(nameof(PartialSanction_EnforcesSanctionedLimit_AndStampsResolutionAndSanctionDateOnLoanAccount));
            SeedEnvironment(db);
            db.LoanApplications.Add(new LoanApplication
            {
                LoanApplicationID = 10,
                ApplicationNo = "APP-001-2606-001",
                BranchID = 1,
                ApplicationDate = new DateTime(2026, 6, 1),
                CustomerID = 1,
                Guarantor1CustomerID = 2,
                LoanRateID = 1,
                RequestedAmount = 100000m,
                InterestRate = 12m,
                DurationMonths = 12,
                NoOfInstallments = 12,
                InstallmentFrequency = "मासिक",
                InstallmentAmount = 8885m,
                SanctionStatus = "Pending"
            });
            await db.SaveChangesAsync();

            var appCtrl = new LoanApplicationsController(db) { ControllerContext = CreateControllerContext() };
            var disbCtrl = new LoanDisbursementsController(db) { ControllerContext = CreateControllerContext() };

            // Sanction ₹80,000 against ₹1,00,000 requested
            var sancRes = await appCtrl.SanctionLoanApplication(10, new LoanApplicationsController.LoanSanctionRequestDto
            {
                SanctionStatus = "Sanctioned",
                SanctionDate = new DateTime(2026, 6, 3),
                SanctionAuthority = "संचालक मंडळ सभा",
                ResolutionNo = "ठराव क्र. १५/२",
                BoardMeetingDate = new DateTime(2026, 6, 3),
                SanctionedAmount = 80000m,
                SanctionedInterestRate = 11.5m,
                SanctionedDurationMonths = 12,
                SanctionedNoOfInstallments = 12,
                SanctionedInstallmentAmount = 7090m,
                SanctionValidityDays = 30
            });

            var okSanc = Assert.IsType<OkObjectResult>(sancRes);
            var sancApp = Assert.IsType<LoanApplication>(okSanc.Value);
            Assert.Equal("Sanctioned", sancApp.SanctionStatus);
            Assert.Equal(80000m, sancApp.SanctionedAmount);
            Assert.StartsWith("SANC-001-", sancApp.SanctionNo);

            // Disbursing ₹90,000 (> ₹80,000 sanctioned) must fail
            var overDisb = await disbCtrl.PostLoanDisbursement(new LoanDisbursement
            {
                BranchID = 1,
                DisbursementDate = new DateTime(2026, 6, 4),
                SanctionedAmount = 90000m,
                DisbursementAmount = 90000m,
                NetAmountPaid = 90000m,
                PaymentMode = "Cash",
                LoanAccount = new LoanAccount
                {
                    BranchID = 1,
                    LoanApplicationID = 10,
                    CustomerID = 1,
                    LoanRateID = 1,
                    OpeningDate = new DateTime(2026, 6, 4)
                }
            });
            Assert.IsType<BadRequestObjectResult>(overDisb.Result);

            // Disbursing ₹80,000 succeeds and stamps SanctionedAmount, SanctionDate & ResolutionNo on LoanAccount
            var okDisb = await disbCtrl.PostLoanDisbursement(new LoanDisbursement
            {
                BranchID = 1,
                DisbursementDate = new DateTime(2026, 6, 4),
                SanctionedAmount = 80000m,
                DisbursementAmount = 80000m,
                NetAmountPaid = 80000m,
                PaymentMode = "Cash",
                LoanAccount = new LoanAccount
                {
                    BranchID = 1,
                    LoanApplicationID = 10,
                    CustomerID = 1,
                    LoanRateID = 1,
                    OpeningDate = new DateTime(2026, 6, 4)
                }
            });
            Assert.IsType<OkObjectResult>(okDisb.Result);

            var createdAcc = await db.LoanAccounts.FirstOrDefaultAsync(l => l.LoanApplicationID == 10);
            Assert.NotNull(createdAcc);
            Assert.Equal(80000m, createdAcc!.SanctionedAmount);
            Assert.Equal("ठराव क्र. १५/२", createdAcc.ResolutionNo);
            Assert.Equal(new DateTime(2026, 6, 3), createdAcc.SanctionDate);
        }

        [Fact]
        public async Task RejectedApplication_ExcludedFromDisbursementsAndGuarantorSummary()
        {
            using var db = CreateDbContext(nameof(RejectedApplication_ExcludedFromDisbursementsAndGuarantorSummary));
            SeedEnvironment(db);
            db.LoanApplications.Add(new LoanApplication
            {
                LoanApplicationID = 25,
                ApplicationNo = "APP-001-2606-025",
                BranchID = 1,
                ApplicationDate = new DateTime(2026, 6, 1),
                CustomerID = 1,
                Guarantor1CustomerID = 2,
                LoanRateID = 1,
                RequestedAmount = 50000m,
                InterestRate = 12m,
                DurationMonths = 12,
                NoOfInstallments = 12,
                SanctionStatus = "Pending"
            });
            await db.SaveChangesAsync();

            var appCtrl = new LoanApplicationsController(db) { ControllerContext = CreateControllerContext() };
            var memCtrl = new MembersController(db) { ControllerContext = CreateControllerContext() };

            var rejRes = await appCtrl.SanctionLoanApplication(25, new LoanApplicationsController.LoanSanctionRequestDto
            {
                SanctionStatus = "Rejected",
                RejectionReason = "थकीत परतफेड इतिहास असल्यामुळे नामंजूर"
            });
            Assert.IsType<OkObjectResult>(rejRes);

            var pendingDisbRes = await appCtrl.GetPendingDisbursements(branchId: 1);
            var pendingDisbList = Assert.IsAssignableFrom<IEnumerable<LoanApplication>>(Assert.IsType<OkObjectResult>(pendingDisbRes.Result).Value);
            Assert.DoesNotContain(pendingDisbList, a => a.LoanApplicationID == 25);

            var guarRes = await memCtrl.GetGuarantorSummary(2);
            var guarJson = ParseIActionResult(guarRes);
            Assert.Equal(0, guarJson.GetProperty("pendingGuaranteedAppsCount").GetInt32());
        }

        [Fact]
        public async Task LegacyAlreadyLinkedMultiTrancheApplication_RemainsEligibleForSubsequentDisbursement()
        {
            using var db = CreateDbContext(nameof(LegacyAlreadyLinkedMultiTrancheApplication_RemainsEligibleForSubsequentDisbursement));
            SeedEnvironment(db);

            // Simulate pre-patch legacy application where SanctionStatus was default "Pending" & SanctionedAmount null,
            // but Tranche 1 (₹1,00,000 of ₹2,00,000) was already disbursed on a linked LoanAccount.
            db.LoanApplications.Add(new LoanApplication
            {
                LoanApplicationID = 50,
                ApplicationNo = "APP-001-2605-050",
                BranchID = 1,
                ApplicationDate = new DateTime(2026, 5, 1),
                CustomerID = 1,
                Guarantor1CustomerID = 2,
                LoanRateID = 1,
                RequestedAmount = 200000m,
                InterestRate = 12m,
                DurationMonths = 24,
                NoOfInstallments = 24,
                SanctionStatus = "Pending",
                SanctionedAmount = null
            });

            db.LoanAccounts.Add(new LoanAccount
            {
                LoanAccountID = 500,
                LoanAccountNo = "00120100005001",
                BranchID = 1,
                LoanApplicationID = 50,
                CustomerID = 1,
                MemberID = 1,
                LoanRateID = 1,
                OpeningDate = new DateTime(2026, 5, 2),
                LoanDisbursementDate = new DateTime(2026, 5, 2),
                SanctionedAmount = 200000m,
                PrincipalBalance = 100000m,
                PurePrincipalBalance = 100000m,
                InterestRate = 12m,
                DurationMonths = 24,
                NoOfInstallments = 24,
                Status = "Active"
            });

            db.LoanDisbursements.Add(new LoanDisbursement
            {
                LoanDisbursementID = 5001,
                LoanAccountID = 500,
                BranchID = 1,
                DisbursementDate = new DateTime(2026, 5, 2),
                SanctionedAmount = 200000m,
                DisbursementAmount = 100000m,
                NetAmountPaid = 100000m,
                PaymentMode = "Cash"
            });
            await db.SaveChangesAsync();

            var appCtrl = new LoanApplicationsController(db) { ControllerContext = CreateControllerContext() };
            var pendingDisbRes = await appCtrl.GetPendingDisbursements(branchId: 1);
            var pendingDisbList = Assert.IsAssignableFrom<IEnumerable<LoanApplication>>(Assert.IsType<OkObjectResult>(pendingDisbRes.Result).Value).ToList();

            var legacyApp = Assert.Single(pendingDisbList);
            Assert.Equal(50, legacyApp.LoanApplicationID);
            Assert.Equal("Sanctioned", legacyApp.SanctionStatus);
            Assert.Equal(100000m, legacyApp.PendingSanctionedAmount);
        }
    }
}
