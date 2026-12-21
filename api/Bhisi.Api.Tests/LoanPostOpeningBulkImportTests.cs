using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Text.Json;
using System.Threading.Tasks;
using Bhisi.Api.Controllers;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace Bhisi.Api.Tests
{
    public class LoanPostOpeningBulkImportTests
    {
        private static AppDbContext CreateContext()
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase($"LoanPostOpeningImport_{Guid.NewGuid()}")
                .Options;
            return new AppDbContext(options);
        }

        private static async Task SeedEnvironmentAsync(AppDbContext db)
        {
            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "मालमत्ता", NatureOfGroup = "Assets" },
                new AccountGroup { GroupID = 2, GroupName = "देयता", NatureOfGroup = "Liabilities" },
                new AccountGroup { GroupID = 3, GroupName = "उत्पन्न", NatureOfGroup = "Income" }
            );

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 101, LedgerName = "रोख खाते", GroupID = 1, AccountType = "Cash", IsActive = true },
                new Ledger { LedgerID = 102, LedgerName = "जिल्हा बँक चालू खाते", GroupID = 1, AccountType = "Bank", IsActive = true },
                new Ledger { LedgerID = 201, LedgerName = "बचत ठेव", GroupID = 2, AccountType = "Liability", IsActive = true },
                new Ledger { LedgerID = 202, LedgerName = "वसूल भाग भांडवल", GroupID = 2, AccountType = "Share Capital", IsActive = true },
                new Ledger { LedgerID = 301, LedgerName = "वैयक्तिक कर्ज मुद्दल", GroupID = 1, AccountType = "Asset", IsActive = true },
                new Ledger { LedgerID = 302, LedgerName = "येणे कर्ज व्याज", GroupID = 1, AccountType = "Asset", IsActive = true },
                new Ledger { LedgerID = 401, LedgerName = "कर्ज व्याज उत्पन्न", GroupID = 3, AccountType = "Income", IsActive = true },
                new Ledger { LedgerID = 402, LedgerName = "कर्ज प्रोसेसिंग फी", GroupID = 3, AccountType = "Income", IsActive = true },
                new Ledger { LedgerID = 403, LedgerName = "दंडव्याज उत्पन्न", GroupID = 3, AccountType = "Income", IsActive = true }
            );

            db.Branches.AddRange(
                new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", DefaultCashLedgerID = 101, IsActive = true },
                new Branch { BranchID = 2, BranchCode = "002", BranchName = "मिरज शाखा", BranchType = "Branch", DefaultCashLedgerID = 101, IsActive = true }
            );

            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-27",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true,
                IsClosed = false
            });

            db.LoanRates.Add(new LoanRate
            {
                LoanRateID = 1,
                LoanCode = "LN01",
                LoanType = "वैयक्तिक कर्ज",
                InterestRate = 13m,
                DurationMonths = 36,
                LoanLedgerID = 301,
                InterestLedgerID = 401,
                ReceivableInterestLedgerID = 302,
                OverdueInterestLedgerID = 403,
                ProcessingFeeLedgerID = 402
            });

            db.Customers.AddRange(
                new Customer { CustomerID = 10, BranchID = 1, HomeBranchID = 1, CIFNo = "CIF000010", FirstName = "राम", LastName = "पाटील", Status = "Active", IsDeleted = false },
                new Customer { CustomerID = 11, BranchID = 2, HomeBranchID = 2, CIFNo = "CIF000011", FirstName = "अजय", LastName = "देशमुख", Status = "Active", IsDeleted = false },
                new Customer { CustomerID = 12, BranchID = 1, HomeBranchID = 1, CIFNo = "CIF000012", FirstName = "शाम", LastName = "जोशी", Status = "Active", IsDeleted = false }
            );

            db.SavingAccountMasters.Add(new SavingAccountMaster
            {
                SavingAccountID = 50,
                BranchID = 2,
                AccountNo = "002-101-0000001-3",
                OldAccountNo = "SB-205",
                CustomerID = 11,
                LedgerID = 201,
                OpeningBalance = 10000m,
                CurrentBalance = 10000m,
                Status = "Active"
            });

            // Existing 31/03 Opening Balance Loan
            db.LoanAccounts.Add(new LoanAccount
            {
                LoanAccountID = 900,
                BranchID = 1,
                CustomerID = 12,
                LoanRateID = 1,
                LoanAccountNo = "001-201-0000900-1",
                LegacyAccountNumber = "OLD-LN-900",
                PrincipalBalance = 40000m,
                PurePrincipalBalance = 40000m,
                InterestBalance = 1500m,
                OverdueInterestBalance = 0m,
                OpeningDate = new DateTime(2026, 3, 31),
                IsOpeningBalance = true,
                Status = "Active"
            });

            await db.SaveChangesAsync();
        }

        private static LoanPostOpeningImportController CreateHoController(AppDbContext db)
        {
            var ctrl = new LoanPostOpeningImportController(db);
            var claims = new[]
            {
                new Claim(ClaimTypes.NameIdentifier, "1"),
                new Claim("UserId", "1"),
                new Claim(ClaimTypes.Name, "admin"),
                new Claim(ClaimTypes.Role, "Admin"),
                new Claim("BranchID", "1")
            };
            ctrl.ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"))
                }
            };
            return ctrl;
        }

        [Fact]
        public async Task ImportMonthlyDisbursements_RejectsDatesOutsideSelectedMonthOrBefore0104()
        {
            using var db = CreateContext();
            await SeedEnvironmentAsync(db);
            var ctrl = CreateHoController(db);

            // Selected month = May 2026, but row has April 2026 date -> must reject
            var res = await ctrl.ImportMonthlyDisbursements(new LoanPostOpeningImportController.PostOpeningDisbursementImportRequest
            {
                FinancialYearID = 1,
                Year = 2026,
                Month = 5,
                SaveValidOnly = false,
                Items = new List<LoanPostOpeningImportController.PostOpeningDisbursementRowDto>
                {
                    new()
                    {
                        RowIndex = 1,
                        BranchID = 1,
                        CustomerID = 10,
                        LoanRateID = 1,
                        LegacyLoanAccountNo = "LN-APR-01",
                        DisbursementDate = new DateTime(2026, 4, 15),
                        DisbursementAmount = 50000m,
                        NetAmountPaid = 50000m,
                        PaymentMode = "Cash"
                    }
                }
            });

            Assert.IsType<BadRequestObjectResult>(res);

            // March 2026 (31/03 before FY start) -> must reject entire month
            var resMarch = await ctrl.ImportMonthlyDisbursements(new LoanPostOpeningImportController.PostOpeningDisbursementImportRequest
            {
                FinancialYearID = 1,
                Year = 2026,
                Month = 3,
                Items = new List<LoanPostOpeningImportController.PostOpeningDisbursementRowDto>
                {
                    new() { RowIndex = 1, BranchID = 1, CustomerID = 10, LoanRateID = 1, DisbursementDate = new DateTime(2026, 3, 31), DisbursementAmount = 50000m, NetAmountPaid = 50000m }
                }
            });

            Assert.IsType<BadRequestObjectResult>(resMarch);
        }

        [Fact]
        public async Task ImportMonthlyDisbursementsAndCollections_MultiBranch_CreatesBalancedVouchersUpdatesPrincipalAndMonthSummary()
        {
            using var db = CreateContext();
            await SeedEnvironmentAsync(db);
            var ctrl = CreateHoController(db);

            // 1. Upload April 2026 Multi-Branch Disbursements (Branch 1 Bank + Deductions; Branch 2 Saving Transfer)
            var disbRes = await ctrl.ImportMonthlyDisbursements(new LoanPostOpeningImportController.PostOpeningDisbursementImportRequest
            {
                FinancialYearID = 1,
                Year = 2026,
                Month = 4,
                SaveValidOnly = false,
                Items = new List<LoanPostOpeningImportController.PostOpeningDisbursementRowDto>
                {
                    new()
                    {
                        RowIndex = 1,
                        BranchID = 1,
                        CustomerID = 10,
                        LoanRateID = 1,
                        LegacyLoanAccountNo = "LN-2026-001",
                        DisbursementDate = new DateTime(2026, 4, 5),
                        SanctionedAmount = 100000m,
                        DisbursementAmount = 100000m,
                        ShareDeduction = 2500m,
                        ProcessingFee = 500m,
                        NetAmountPaid = 97000m,
                        PaymentMode = "Bank",
                        BankAccountLedgerID = 102
                    },
                    new()
                    {
                        RowIndex = 2,
                        BranchID = 2,
                        CustomerID = 11,
                        LoanRateID = 1,
                        LegacyLoanAccountNo = "LN-BR2-009",
                        DisbursementDate = new DateTime(2026, 4, 18),
                        SanctionedAmount = 50000m,
                        DisbursementAmount = 50000m,
                        NetAmountPaid = 50000m,
                        PaymentMode = "Saving Transfer",
                        TransferToSavingAccountNo = "SB-205"
                    }
                }
            });

            Assert.IsType<OkObjectResult>(disbRes);

            // Saving Account 50 must have increased from 10,000 -> 60,000
            var savAfterDisb = await db.SavingAccountMasters.FindAsync(50);
            Assert.Equal(60000m, savAfterDisb!.CurrentBalance);

            // 2. Upload May 2026 Multi-Branch Collections (one on 31/03 Opening Loan OLD-LN-900, one on new April Loan LN-BR2-009 via Saving Transfer)
            var collRes = await ctrl.ImportMonthlyCollections(new LoanPostOpeningImportController.PostOpeningCollectionImportRequest
            {
                FinancialYearID = 1,
                Year = 2026,
                Month = 5,
                SaveValidOnly = false,
                Items = new List<LoanPostOpeningImportController.PostOpeningCollectionRowDto>
                {
                    new()
                    {
                        RowIndex = 1,
                        BranchID = 1,
                        LoanAccountOrLegacyNo = "OLD-LN-900",
                        CollectionDate = new DateTime(2026, 5, 10),
                        ReceiptNo = "REC-501",
                        TotalAmountReceived = 6200m,
                        PrincipalCollected = 5000m,
                        InterestCollected = 700m,
                        ReceivableInterestCollected = 500m,
                        PaymentMode = "Cash"
                    },
                    new()
                    {
                        RowIndex = 2,
                        BranchID = 2,
                        LoanAccountOrLegacyNo = "LN-BR2-009",
                        CollectionDate = new DateTime(2026, 5, 18),
                        ReceiptNo = "BR2-REC-01",
                        TotalAmountReceived = 5500m,
                        PrincipalCollected = 5000m,
                        InterestCollected = 500m,
                        PaymentMode = "Saving Transfer",
                        TransferFromSavingAccountNo = "SB-205"
                    }
                }
            });

            Assert.IsType<OkObjectResult>(collRes);

            // Verify Loan balances updated accurately
            var obLoan = await db.LoanAccounts.FindAsync(900);
            Assert.Equal(35000m, obLoan!.PrincipalBalance);
            Assert.Equal(1000m, obLoan.InterestBalance); // 1,500 - 500 receivable interest collected

            var br2Loan = await db.LoanAccounts.FirstAsync(a => a.LegacyAccountNumber == "LN-BR2-009");
            Assert.Equal(45000m, br2Loan.PrincipalBalance);

            // Saving Account 50 decreased from 60,000 -> 54,500
            var savAfterColl = await db.SavingAccountMasters.FindAsync(50);
            Assert.Equal(54500m, savAfterColl!.CurrentBalance);

            // Every single generated Voucher must be strictly balanced (Dr == Cr) and Approved
            var allVouchers = await db.Vouchers.Include(v => v.VoucherDetails).ToListAsync();
            Assert.Equal(4, allVouchers.Count);
            foreach (var v in allVouchers)
            {
                Assert.Equal("Approved", v.Status);
                decimal dr = v.VoucherDetails.Where(d => d.DrCr == "Dr").Sum(d => d.Amount);
                decimal cr = v.VoucherDetails.Where(d => d.DrCr == "Cr").Sum(d => d.Amount);
                Assert.Equal(dr, cr);
            }

            // 3. Verify 12-Month Summary reflects April=2 Disbursements and May=2 Collections
            var sumRes = await ctrl.GetMonthSummary(financialYearId: 1);
            var okSum = Assert.IsType<OkObjectResult>(sumRes);
            var json = JsonSerializer.Serialize(okSum.Value);
            using var doc = JsonDocument.Parse(json);
            var monthsArr = doc.RootElement.GetProperty("months");
            Assert.Equal(12, monthsArr.GetArrayLength());
            Assert.Equal(2, monthsArr[0].GetProperty("disbursementCount").GetInt32()); // April
            Assert.Equal(2, monthsArr[1].GetProperty("collectionCount").GetInt32());   // May
        }

        [Fact]
        public async Task ImportMonthlyCollections_DuplicateReceiptNoOnSameLoanAndDate_ReturnsBadRequest()
        {
            using var db = CreateContext();
            await SeedEnvironmentAsync(db);
            var ctrl = CreateHoController(db);

            var dupRes = await ctrl.ImportMonthlyCollections(new LoanPostOpeningImportController.PostOpeningCollectionImportRequest
            {
                FinancialYearID = 1,
                Year = 2026,
                Month = 5,
                SaveValidOnly = false,
                Items = new List<LoanPostOpeningImportController.PostOpeningCollectionRowDto>
                {
                    new() { RowIndex = 1, BranchID = 1, LoanAccountOrLegacyNo = "OLD-LN-900", CollectionDate = new DateTime(2026, 5, 10), ReceiptNo = "REC-1", TotalAmountReceived = 1000m, PrincipalCollected = 1000m, PaymentMode = "Cash" },
                    new() { RowIndex = 2, BranchID = 1, LoanAccountOrLegacyNo = "OLD-LN-900", CollectionDate = new DateTime(2026, 5, 10), ReceiptNo = "REC-1", TotalAmountReceived = 1000m, PrincipalCollected = 1000m, PaymentMode = "Cash" }
                }
            });

            Assert.IsType<BadRequestObjectResult>(dupRes);
        }
    }
}
