using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Threading.Tasks;
using Bhisi.Api.Controllers;
using Bhisi.Api.Data;
using Bhisi.Api.Helpers;
using Bhisi.Api.Models;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Caching.Memory;
using Xunit;

namespace Bhisi.Api.Tests
{
    public class ObLoanModuleParityTests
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

        private static ControllerContext CreateHoControllerContext()
        {
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.NameIdentifier, "1"),
                new Claim("UserID", "1"),
                new Claim(ClaimTypes.Role, "Admin"),
                new Claim("BranchID", "1"),
                new Claim("IsHeadOffice", "true")
            };
            return new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"))
                }
            };
        }

        private static OpeningBalanceReportsController CreateObController(AppDbContext db)
            => new OpeningBalanceReportsController(db) { ControllerContext = CreateHoControllerContext() };

        private static LoanAccountsController CreateLoanController(AppDbContext db)
            => new LoanAccountsController(db) { ControllerContext = CreateHoControllerContext() };

        private static ReportsController CreateReportsController(AppDbContext db)
            => new ReportsController(db, new MemoryCache(new MemoryCacheOptions())) { ControllerContext = CreateHoControllerContext() };

        private static JsonElement ParseJson(IActionResult result)
        {
            var ok = Assert.IsType<OkObjectResult>(result);
            var json = JsonSerializer.Serialize(ok.Value, JsonOpts);
            using var doc = JsonDocument.Parse(json);
            return doc.RootElement.Clone();
        }

        private static void SeedBaseEnvironment(AppDbContext db)
        {
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-27",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true
            });

            db.Branches.Add(new Branch
            {
                BranchID = 1,
                BranchCode = "001",
                BranchName = "मुख्य शाखा",
                BranchType = "HeadOffice",
                IsActive = true
            });

            db.Customers.AddRange(
                new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF0001", FirstName = "विक्रम", LastName = "मोहिते", Status = "Active" },
                new Customer { CustomerID = 2, BranchID = 1, CIFNo = "CIF0002", FirstName = "प्रणाली", LastName = "देसाई", Status = "Active" }
            );
        }

        [Fact]
        public async Task Kavathesar_UnmappedOverdueReceivable247_And_Oir135_DetectedAcrossSummary_Module_AndMasterReconciliation()
        {
            using var db = CreateDbContext(nameof(Kavathesar_UnmappedOverdueReceivable247_And_Oir135_DetectedAcrossSummary_Module_AndMasterReconciliation));
            SeedBaseEnvironment(db);

            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupCode = "A1", GroupName = "विनातारणी कर्जे", NatureOfGroup = "Assets", DisplayOrder = 1 },
                new AccountGroup { GroupID = 2, GroupCode = "A2", GroupName = "ठेव तारणी कर्जे", NatureOfGroup = "Assets", DisplayOrder = 2 },
                new AccountGroup { GroupID = 3, GroupCode = "A3", GroupName = "येणे थकव्याज", NatureOfGroup = "Assets", DisplayOrder = 3 },
                new AccountGroup { GroupID = 4, GroupCode = "A4", GroupName = "येणे व्याज गुंतवणुकीवरील", NatureOfGroup = "Assets", DisplayOrder = 4 },
                new AccountGroup { GroupID = 5, GroupCode = "L1", GroupName = "थकव्याज तरतूद", NatureOfGroup = "Liabilities", DisplayOrder = 5 },
                new AccountGroup { GroupID = 6, GroupCode = "L2", GroupName = "नफ्यातून काढलेले निधी", NatureOfGroup = "Liabilities", DisplayOrder = 6 }
            );

            // Live SQL Server uses AccountType = "Loan Account" (and "Investment Account" on 248)
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 219, LedgerCode = "219", LedgerName = "मेंबर जामीनकी कर्जे", GroupID = 1, AccountType = "Loan Account", IsActive = true },
                // Unmapped Loan Principal ledger (no LoanRate row yet) -> MUST still be caught in loanPrincipalGl!
                new Ledger { LedgerID = 235, LedgerCode = "235", LedgerName = "पिग्मी तारण कर्जे", GroupID = 2, AccountType = "Loan Account", IsActive = true },
                new Ledger { LedgerID = 246, LedgerCode = "246", LedgerName = "येणे व्याज कर्जावरील", GroupID = 3, AccountType = "Loan Account", IsActive = true },
                // Kavathesar hidden mismatch: ₹2,32,766 Dr on unmapped Ledger 247 ('येणे थकीत व्याज')!
                new Ledger { LedgerID = 247, LedgerCode = "247", LedgerName = "येणे थकीत व्याज", GroupID = 3, AccountType = "Loan Account", IsActive = true },
                // Investment receivable interest MUST NOT leak into Loan Receivable Interest!
                new Ledger { LedgerID = 248, LedgerCode = "248", LedgerName = "येणे गुंतवणूकिवरील व्याज", GroupID = 4, AccountType = "Investment Account", IsActive = true },
                // OIR Liability (Ledger 135) vs Statutory Reserve Fund (Ledger 12)
                new Ledger { LedgerID = 135, LedgerCode = "135", LedgerName = "थकीत कर्ज व्याज तरतूद", GroupID = 5, AccountType = "GL", IsActive = true },
                new Ledger { LedgerID = 12, LedgerCode = "12", LedgerName = "थकव्याज कर्ज निधी", GroupID = 6, AccountType = "GL", IsActive = true }
            );

            db.LoanRates.Add(new LoanRate
            {
                LoanRateID = 1,
                LoanCode = "LN01",
                LoanType = "तारणी",
                ShortName = "जामीनकी कर्ज",
                LoanLedgerID = 219,
                ReceivableInterestLedgerID = 246, // Mapped to 246 (₹0), while 247 holds ₹2,32,766 Dr!
                InterestRate = 12m,
                IsActive = true
            });

            db.LoanAccounts.Add(new LoanAccount
            {
                LoanAccountID = 101,
                BranchID = 1,
                CustomerID = 1,
                LoanRateID = 1,
                LoanAccountNo = "00120400000101",
                OpeningDate = new DateTime(2026, 3, 31),
                LoanDisbursementDate = new DateTime(2025, 1, 10),
                SanctionedAmount = 6000000m,
                OpeningPrincipalBalance = 5472861m,
                PrincipalBalance = 5472861m,
                OpeningInterestBalance = 0m,
                OpeningOverdueInterestBalance = 0m,
                IsOpeningBalance = true,
                Status = "Active"
            });

            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 1, BranchID = 1, FinancialYearID = 1, LedgerID = 219, OpeningBalance = 5472861m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 2, BranchID = 1, FinancialYearID = 1, LedgerID = 235, OpeningBalance = 85244m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 3, BranchID = 1, FinancialYearID = 1, LedgerID = 247, OpeningBalance = 232766m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 4, BranchID = 1, FinancialYearID = 1, LedgerID = 248, OpeningBalance = 33142m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 5, BranchID = 1, FinancialYearID = 1, LedgerID = 135, OpeningBalance = 232766m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 6, BranchID = 1, FinancialYearID = 1, LedgerID = 12, OpeningBalance = 1656980m, OpeningBalanceType = "Cr" }
            );
            await db.SaveChangesAsync();

            var obCtrl = CreateObController(db);

            // 1. Summary MUST detect BOTH unmapped Principal (235: ₹85,244 Dr) AND unmapped Overdue Interest (247: ₹2,32,766 Dr), ignoring 248, 135 & 12!
            var sumJson = ParseJson(await obCtrl.GetSummary(branchId: 1, financialYearId: 1));
            var lnCard = sumJson.GetProperty("modules").EnumerateArray().Single(m => m.GetProperty("moduleKey").GetString() == "loan");
            Assert.Equal(5472861m, lnCard.GetProperty("principalTotal").GetDecimal());
            Assert.Equal(5558105m, lnCard.GetProperty("glOpeningTotal").GetDecimal());
            Assert.Equal(-85244m, lnCard.GetProperty("difference").GetDecimal());
            Assert.False(lnCard.GetProperty("isMatched").GetBoolean());
            Assert.Equal(232766m, lnCard.GetProperty("interestGlTotal").GetDecimal());
            Assert.Equal(-232766m, lnCard.GetProperty("interestDifference").GetDecimal());
            Assert.False(lnCard.GetProperty("isInterestMatched").GetBoolean());

            // 2. Loan OB Module report MUST expose loanInterestGl = 232,766, loanInterestDiff = -232,766, and loanOirGl = 232,766 (excluding Ledger 12)!
            var modJson = ParseJson(await obCtrl.GetModuleReport("loan", branchId: 1, financialYearId: 1));
            var totals = modJson.GetProperty("totals");
            Assert.Equal(5558105m, totals.GetProperty("loanPrincipalGl").GetDecimal());
            Assert.Equal(-85244m, totals.GetProperty("loanPrincipalDiff").GetDecimal());
            Assert.Equal(232766m, totals.GetProperty("loanInterestGl").GetDecimal());
            Assert.Equal(-232766m, totals.GetProperty("loanInterestDiff").GetDecimal());
            Assert.Equal(232766m, totals.GetProperty("loanOirGl").GetDecimal());

            // 3. LoanAccountsController.GetGlReconciliationSummary(branchId: 0) MUST support HO all-branches and surface 235 + 247 too!
            var loanCtrl = CreateLoanController(db);
            var reconAction = await loanCtrl.GetGlReconciliationSummary(branchId: 0, loanRateId: 0);
            var reconOk = Assert.IsType<OkObjectResult>(reconAction.Result);
            var reconDto = Assert.IsType<LoanGlReconciliationResponseDto>(reconOk.Value);
            Assert.Equal(1, reconDto.Summary.TotalAccountsCount);
            Assert.Equal(5472861m, reconDto.Summary.SlTotalPrincipalBalance);
            Assert.Equal(5558105m, reconDto.Summary.GlPrincipalOpeningBalance);
            Assert.Equal(85244m, reconDto.Summary.PrincipalDifference);
            Assert.Equal(232766m, reconDto.Summary.GlInterestOpeningBalance);
            Assert.Equal(232766m, reconDto.Summary.InterestDifference);
            Assert.Equal("Pending", reconDto.Summary.InterestStatus);
        }

        [Fact]
        public async Task AutoBackfillOnReportRead_RestoresNullOpeningSnapshot_IncludesOverdue10_AndPopulatesPostCutoffExitDate()
        {
            using var db = CreateDbContext(nameof(AutoBackfillOnReportRead_RestoresNullOpeningSnapshot_IncludesOverdue10_AndPopulatesPostCutoffExitDate));
            SeedBaseEnvironment(db);

            db.AccountGroups.Add(new AccountGroup { GroupID = 1, GroupCode = "A1", GroupName = "कर्जे", NatureOfGroup = "Assets", DisplayOrder = 1 });
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 216, LedgerCode = "216", LedgerName = "मेंबर कर्जे", GroupID = 1, AccountType = "Loan Account", IsActive = true },
                new Ledger { LedgerID = 246, LedgerCode = "246", LedgerName = "येणे व्याज कर्जावरील", GroupID = 1, AccountType = "Loan Account", IsActive = true }
            );
            db.LoanRates.Add(new LoanRate
            {
                LoanRateID = 1,
                LoanCode = "LN01",
                LoanType = "तारणी",
                ShortName = "मेंबर कर्जे",
                LoanLedgerID = 216,
                ReceivableInterestLedgerID = 246,
                InterestRate = 12m,
                IsActive = true
            });

            // Loan 201: OpeningPrincipalBalance == NULL (never synced since upgrade!), closed on 22/06/2026 after ₹50,000 collection!
            //           AuditLog holds original 31/03 snapshot: Principal ₹50,000, Interest ₹3,013, Overdue ₹10 (Padvalwadi ₹3,023!)
            db.LoanAccounts.Add(new LoanAccount
            {
                LoanAccountID = 201,
                BranchID = 1,
                CustomerID = 1,
                LoanRateID = 1,
                LoanAccountNo = "00120100000201",
                LegacyAccountNumber = "88",
                OpeningDate = new DateTime(2026, 3, 31),
                LoanDisbursementDate = new DateTime(2024, 10, 1),
                SanctionedAmount = 50000m,
                PrincipalBalance = 0m,
                InterestBalance = 0m,
                OverdueInterestBalance = 0m,
                OpeningPrincipalBalance = null,
                IsOpeningBalance = true,
                Status = "Closed"
            });
            db.AuditLogs.Add(new AuditLog
            {
                UserID = 1,
                Username = "admin",
                Action = "LOAN_OPENING_BALANCE_CREATED",
                EntityName = "LoanAccount",
                EntityID = "201",
                Timestamp = new DateTime(2026, 3, 31, 11, 0, 0),
                Details = "Created | Payload: {\"PrincipalBalance\":50000.00,\"PurePrincipalBalance\":50000.00,\"CapitalizedInterestAmount\":0.00,\"InterestBalance\":3013.00,\"OverdueInterestBalance\":10.00,\"InterestProvisionBalance\":0.00}"
            });
            db.Vouchers.Add(new Voucher
            {
                VoucherID = 701,
                BranchID = 1,
                VoucherNo = "REC-LN-201",
                VoucherType = "Receipt",
                VoucherDate = new DateTime(2026, 6, 22),
                TotalAmount = 53023m,
                Status = "Approved"
            });
            db.LoanCollections.Add(new LoanCollection
            {
                LoanCollectionID = 701,
                LoanAccountID = 201,
                BranchID = 1,
                CollectionDate = new DateTime(2026, 6, 22),
                PrincipalCollected = 50000m,
                ReceivableInterestCollected = 3013m,
                BookedPenaltySettled = 10m,
                TotalAmountReceived = 53023m,
                VoucherID = 701
            });
            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 1, BranchID = 1, FinancialYearID = 1, LedgerID = 216, OpeningBalance = 50000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 2, BranchID = 1, FinancialYearID = 1, LedgerID = 246, OpeningBalance = 3023m, OpeningBalanceType = "Dr" }
            );
            await db.SaveChangesAsync();

            var obCtrl = CreateObController(db);

            // Reading Loan OB report directly (without running SyncAllGlOpeningBalances) MUST auto-backfill ₹50,000 + ₹3,013 + ₹10!
            var modJson = ParseJson(await obCtrl.GetModuleReport("loan", branchId: 1, financialYearId: 1));
            var totals = modJson.GetProperty("totals");
            Assert.Equal(50000m, totals.GetProperty("principalBalance").GetDecimal());
            Assert.Equal(0m, totals.GetProperty("loanPrincipalDiff").GetDecimal());
            Assert.Equal(3013m, totals.GetProperty("interestBalance").GetDecimal());
            Assert.Equal(10m, totals.GetProperty("overdueBalance").GetDecimal());
            Assert.Equal(3023m, totals.GetProperty("totalInterestAndOverdue").GetDecimal());
            Assert.Equal(3023m, totals.GetProperty("loanInterestGl").GetDecimal());
            Assert.Equal(0m, totals.GetProperty("loanInterestDiff").GetDecimal());

            var row = Assert.Single(modJson.GetProperty("rows").EnumerateArray());
            Assert.Equal("Active", row.GetProperty("status").GetString());
            Assert.Equal("Closed", row.GetProperty("currentStatus").GetString());
            Assert.Equal("2026-06-22", row.GetProperty("exitDate").GetString());
        }

        [Fact]
        public async Task LoanOutstandingReport_AsOn31March_MatchesLoanObAndGl_DespiteSec101BulkChargesAndHistoricalMutations()
        {
            using var db = CreateDbContext(nameof(LoanOutstandingReport_AsOn31March_MatchesLoanObAndGl_DespiteSec101BulkChargesAndHistoricalMutations));
            SeedBaseEnvironment(db);

            db.AccountGroups.Add(new AccountGroup { GroupID = 1, GroupCode = "A1", GroupName = "कर्जे", NatureOfGroup = "Assets", DisplayOrder = 1 });
            db.Ledgers.Add(new Ledger { LedgerID = 216, LedgerCode = "216", LedgerName = "मेंबर कर्जे", GroupID = 1, AccountType = "Loan Account", IsActive = true });
            db.LoanRates.Add(new LoanRate
            {
                LoanRateID = 1,
                LoanCode = "LN01",
                LoanType = "विनातारणी",
                ShortName = "मेंबर कर्जे",
                LoanLedgerID = 216,
                InterestRate = 12m,
                IsActive = true
            });

            // Loan 301 (Yadrav pattern): 31/03 OB = ₹35,128, then Sec101 bulk charge of +₹757 added on 15/08/2026 -> live PrincipalBalance = ₹35,885
            // Loan 302 (Bambavade #70 pattern): 31/03 OB = ₹69,215, live PrincipalBalance = ₹58,255, approved post-31/03 collection = ₹7,530, plus a Pending ₹5,000 collection on 10/05/2026
            db.LoanAccounts.AddRange(
                new LoanAccount
                {
                    LoanAccountID = 301,
                    BranchID = 1,
                    CustomerID = 1,
                    LoanRateID = 1,
                    LoanAccountNo = "00120100000001",
                    OpeningDate = new DateTime(2026, 3, 31),
                    LoanDisbursementDate = new DateTime(2021, 12, 20),
                    SanctionedAmount = 50000m,
                    OpeningPrincipalBalance = 35128m,
                    OpeningPurePrincipalBalance = 35128m,
                    PrincipalBalance = 35885m,
                    IsOpeningBalance = true,
                    Status = "Active"
                },
                new LoanAccount
                {
                    LoanAccountID = 302,
                    BranchID = 1,
                    CustomerID = 2,
                    LoanRateID = 1,
                    LoanAccountNo = "00120200000070",
                    OpeningDate = new DateTime(2026, 3, 31),
                    LoanDisbursementDate = new DateTime(2025, 10, 1),
                    SanctionedAmount = 75000m,
                    OpeningPrincipalBalance = 69215m,
                    OpeningPurePrincipalBalance = 69215m,
                    PrincipalBalance = 58255m,
                    IsOpeningBalance = true,
                    Status = "Active"
                }
            );
            db.Vouchers.AddRange(
                new Voucher { VoucherID = 801, BranchID = 1, VoucherNo = "JV-BULK-301", VoucherType = "Journal", VoucherDate = new DateTime(2026, 8, 15), TotalAmount = 757m, Status = "Approved" },
                new Voucher { VoucherID = 802, BranchID = 1, VoucherNo = "REC-302-APR", VoucherType = "Receipt", VoucherDate = new DateTime(2026, 4, 12), TotalAmount = 7530m, Status = "Approved" },
                new Voucher { VoucherID = 803, BranchID = 1, VoucherNo = "REC-302-PEND", VoucherType = "Receipt", VoucherDate = new DateTime(2026, 5, 10), TotalAmount = 5000m, Status = "Pending" }
            );
            db.Sec101LegalExpenses.Add(new Sec101LegalExpense
            {
                ExpenseId = 1,
                BranchId = 1,
                LoanAccountId = 301,
                ExpenseDate = new DateTime(2026, 8, 15),
                ExpenseType = "NoticeFee",
                Amount = 757m,
                IsDebitedToLoan = true,
                CapitalizeToLoanPrincipal = true,
                IsPrincipalApplied = true,
                VoucherId = 801
            });
            db.LoanCollections.AddRange(
                new LoanCollection { LoanCollectionID = 1, LoanAccountID = 302, BranchID = 1, CollectionDate = new DateTime(2026, 4, 12), PrincipalCollected = 7530m, TotalAmountReceived = 7530m, VoucherID = 802 },
                new LoanCollection { LoanCollectionID = 2, LoanAccountID = 302, BranchID = 1, CollectionDate = new DateTime(2026, 5, 10), PrincipalCollected = 5000m, TotalAmountReceived = 5000m, VoucherID = 803 }
            );
            db.BranchLedgerOpeningBalances.Add(new BranchLedgerOpeningBalance
            {
                BranchLedgerOpeningBalanceID = 1, BranchID = 1, FinancialYearID = 1, LedgerID = 216, OpeningBalance = 104343m, OpeningBalanceType = "Dr"
            });
            await db.SaveChangesAsync();

            var obCtrl = CreateObController(db);
            var repCtrl = CreateReportsController(db);

            // 1. 31/03/2026: Loan OB == Loan Outstanding Report == GL ₹1,04,343.00 (35,128 + 69,215)!
            var obJson = ParseJson(await obCtrl.GetModuleReport("loan", branchId: 1, financialYearId: 1));
            Assert.Equal(104343m, obJson.GetProperty("totals").GetProperty("principalBalance").GetDecimal());
            Assert.Equal(0m, obJson.GetProperty("totals").GetProperty("loanPrincipalDiff").GetDecimal());

            var out31MarRes = await repCtrl.GetLoanOutstandingReport(asOnDate: new DateTime(2026, 3, 31), loanRateId: null, branchId: 1);
            var out31MarOk = Assert.IsType<OkObjectResult>(out31MarRes.Result);
            var out31MarDto = Assert.IsType<LoanOutstandingReportResponseDto>(out31MarOk.Value);
            Assert.Equal(2, out31MarDto.TotalAccounts);
            Assert.Equal(104343m, out31MarDto.GrandTotalOutstandingAmount);

            // 2. Mid-year 01/07/2026 (before 15/08 Sec101 charge, after 12/04 ₹7,530 approved collection, ignoring 10/05 ₹5,000 Pending collection):
            //    Loan 301 = ₹35,128, Loan 302 = ₹69,215 - ₹7,530 = ₹61,685 -> Total ₹96,813.00 in BOTH Loan OB As-Of AND Loan Outstanding!
            var obJul1Json = ParseJson(await obCtrl.GetModuleReport("loan", branchId: 1, financialYearId: 1, asOfDate: new DateTime(2026, 7, 1)));
            Assert.Equal(96813m, obJul1Json.GetProperty("totals").GetProperty("principalBalance").GetDecimal());

            var outJul1Res = await repCtrl.GetLoanOutstandingReport(asOnDate: new DateTime(2026, 7, 1), loanRateId: null, branchId: 1);
            var outJul1Ok = Assert.IsType<OkObjectResult>(outJul1Res.Result);
            var outJul1Dto = Assert.IsType<LoanOutstandingReportResponseDto>(outJul1Ok.Value);
            Assert.Equal(96813m, outJul1Dto.GrandTotalOutstandingAmount);
        }
    }
}
