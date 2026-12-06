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
    public class ObSystemWideAsOfAndModuleGlTests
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

        private static OpeningBalanceReportsController CreateController(AppDbContext db)
        {
            var ctrl = new OpeningBalanceReportsController(db);
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.NameIdentifier, "1"),
                new Claim("UserID", "1"),
                new Claim(ClaimTypes.Role, "Admin"),
                new Claim("BranchID", "1"),
                new Claim("IsHeadOffice", "true")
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

        private static JsonElement ParseJson(IActionResult result)
        {
            var ok = Assert.IsType<OkObjectResult>(result);
            var json = JsonSerializer.Serialize(ok.Value, JsonOpts);
            using var doc = JsonDocument.Parse(json);
            return doc.RootElement.Clone();
        }

        private static void SeedBalancedBase(AppDbContext db)
        {
            db.FinancialYears.AddRange(
                new FinancialYear
                {
                    FinancialYearID = 1,
                    YearCode = "2026-27",
                    StartDate = new DateTime(2026, 4, 1),
                    EndDate = new DateTime(2027, 3, 31),
                    IsActive = true
                },
                new FinancialYear
                {
                    FinancialYearID = 2,
                    YearCode = "2027-28",
                    StartDate = new DateTime(2027, 4, 1),
                    EndDate = new DateTime(2028, 3, 31),
                    IsActive = false
                }
            );

            db.Branches.Add(new Branch
            {
                BranchID = 1,
                BranchCode = "001",
                BranchName = "मुख्य शाखा",
                BranchType = "HeadOffice",
                IsActive = true
            });

            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "रोकड शिल्लक", NatureOfGroup = "Assets" },
                new AccountGroup { GroupID = 2, GroupName = "बँक खाते", NatureOfGroup = "Assets" },
                new AccountGroup { GroupID = 3, GroupName = "कर्जे व येणी", NatureOfGroup = "Assets" },
                new AccountGroup { GroupID = 4, GroupName = "ठेवी व भाग भांडवल", NatureOfGroup = "Liabilities" }
            );

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 101, LedgerName = "हातावरील रोकड", GroupID = 1, AccountType = "Cash" },
                new Ledger { LedgerID = 102, LedgerName = "जिल्हा मध्यवर्ती बँक", GroupID = 2, AccountType = "Bank" },
                new Ledger { LedgerID = 216, LedgerName = "मेंबर कर्जे", GroupID = 3, AccountType = "Loan" },
                new Ledger { LedgerID = 46, LedgerName = "बचत ठेव", GroupID = 4, AccountType = "Saving" },
                new Ledger { LedgerID = 49, LedgerName = "आवर्ती ठेव", GroupID = 4, AccountType = "RD" }
            );

            db.Customers.Add(new Customer
            {
                CustomerID = 1,
                BranchID = 1,
                CIFNo = "CIF000001",
                FirstName = "राजेश",
                LastName = "पाटील",
                Status = "Active"
            });

            // Balanced 31/03/2026 Opening Trial Balance:
            // Dr: Cash 10,000 + Bank 15,000 + Loan 50,000 = 75,000
            // Cr: Saving 55,000 + RD 20,000 = 75,000
            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 101, FinancialYearID = 1, OpeningBalance = 10000m, OpeningBalanceType = "Dr", Remarks = "रोख ओपनिंग" },
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 102, FinancialYearID = 1, OpeningBalance = 15000m, OpeningBalanceType = "Dr", Remarks = "बँक ओपनिंग" },
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 216, FinancialYearID = 1, OpeningBalance = 50000m, OpeningBalanceType = "Dr", Remarks = "कर्ज सुरुवातीची शिल्लक सिंक" },
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 46, FinancialYearID = 1, OpeningBalance = 55000m, OpeningBalanceType = "Cr", Remarks = "बचत सुरुवातीची शिल्लक सिंक" },
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 49, FinancialYearID = 1, OpeningBalance = 20000m, OpeningBalanceType = "Cr", Remarks = "आवर्ती ठेव सुरुवातीची शिल्लक सिंक" }
            );

            db.SavingInterestSettings.Add(new SavingInterestSetting
            {
                SettingID = 1,
                SchemeName = "नियमित बचत योजना",
                SavingLiabilityLedgerID = 46
            });

            db.SavingAccountMasters.Add(new SavingAccountMaster
            {
                SavingAccountID = 1,
                BranchID = 1,
                CustomerID = 1,
                SavingSchemeID = 1,
                LedgerID = 46,
                AccountNo = "001-101-0000001-5",
                OpeningDate = new DateTime(2025, 1, 1),
                OpeningBalance = 55000m,
                CurrentBalance = 61000m,
                IsLegacyAccount = true,
                Status = "Active"
            });

            db.RdSchemes.Add(new RdScheme
            {
                RdSchemeID = 1,
                SchemeCode = "RD01",
                SchemeName = "मासिक आवर्ती ठेव",
                RdLiabilityLedgerID = 49
            });

            db.RdAccounts.Add(new RdAccount
            {
                RdAccountID = 1,
                BranchID = 1,
                CustomerID = 1,
                RdSchemeID = 1,
                AccountNo = "001-301-0000001-2",
                OpeningDate = new DateTime(2025, 4, 1),
                MaturityDate = new DateTime(2027, 4, 1),
                InstallmentAmount = 1000m,
                DurationMonths = 24,
                InterestRate = 8m,
                MaturityAmount = 26000m,
                TotalPaidInstallments = 20,
                TotalDepositedAmount = 20000m,
                IsLegacyAccount = true,
                Status = "Active"
            });

            db.LoanRates.Add(new LoanRate
            {
                LoanRateID = 1,
                LoanCode = "LN01",
                LoanType = "वैयक्तिक कर्ज",
                InterestRate = 12m,
                LoanLedgerID = 216
            });

            db.LoanAccounts.Add(new LoanAccount
            {
                LoanAccountID = 1,
                BranchID = 1,
                CustomerID = 1,
                LoanRateID = 1,
                LoanAccountNo = "001-201-0000001-1",
                SanctionedAmount = 60000m,
                OpeningDate = new DateTime(2025, 6, 1),
                MaturityDate = new DateTime(2027, 6, 1),
                IsOpeningBalance = true,
                OpeningPrincipalBalance = 50000m,
                PrincipalBalance = 37000m,
                Status = "Active"
            });

            db.CustomerOpeningBalances.Add(new CustomerOpeningBalance
            {
                CustomerOpeningBalanceID = 1,
                CustomerID = 1,
                BranchID = 1,
                LedgerID = 46,
                Amount = 55000m,
                BalanceType = "Cr",
                SourceModule = "Saving"
            });
        }

        [Fact]
        public async Task AsOfSnapshot_Excludes_Pending_Vouchers_Across_GL_Loan_Saving_And_RD_And_Aligns_Inner_Reports()
        {
            using var db = CreateDbContext(nameof(AsOfSnapshot_Excludes_Pending_Vouchers_Across_GL_Loan_Saving_And_RD_And_Aligns_Inner_Reports));
            SeedBalancedBase(db);

            // 1. Approved Saving Deposit on 10/05/2026: ₹10,000 into Bank (Dr 102 / Cr 46)
            var vSavApp = new Voucher
            {
                VoucherID = 10,
                BranchID = 1,
                VoucherNo = "REC-SB-10",
                VoucherDate = new DateTime(2026, 5, 10),
                VoucherType = "Receipt",
                Status = "Approved",
                TotalAmount = 10000m,
                VoucherDetails = new List<VoucherDetail>
                {
                    new() { LedgerID = 102, DrCr = "Dr", Amount = 10000m },
                    new() { LedgerID = 46, DrCr = "Cr", Amount = 10000m }
                }
            };
            db.Vouchers.Add(vSavApp);
            db.SavingTransactions.Add(new SavingTransaction
            {
                TransactionID = 10,
                SavingAccountID = 1,
                CustomerID = 1,
                BranchID = 1,
                TransactionDate = new DateTime(2026, 5, 10),
                TransactionType = "Deposit",
                PaymentMode = "Bank",
                Amount = 10000m,
                VoucherNo = "REC-SB-10"
            });

            // 2. Approved Loan Principal Recovery on 15/05/2026: ₹5,000 in Cash (Dr 101 / Cr 216)
            var vLoanApp = new Voucher
            {
                VoucherID = 11,
                BranchID = 1,
                VoucherNo = "REC-LN-11",
                VoucherDate = new DateTime(2026, 5, 15),
                VoucherType = "Receipt",
                Status = "Approved",
                TotalAmount = 5000m,
                VoucherDetails = new List<VoucherDetail>
                {
                    new() { LedgerID = 101, DrCr = "Dr", Amount = 5000m },
                    new() { LedgerID = 216, DrCr = "Cr", Amount = 5000m }
                }
            };
            db.Vouchers.Add(vLoanApp);
            db.LoanCollections.Add(new LoanCollection
            {
                LoanCollectionID = 11,
                LoanAccountID = 1,
                CollectionDate = new DateTime(2026, 5, 15),
                PrincipalCollected = 5000m,
                VoucherID = 11,
                PaymentMode = "Cash"
            });

            // 3. PENDING (Unpassed!) Vouchers on 20/05/2026 — MUST BE EXCLUDED from BOTH GL and Sub-Ledgers!
            // 3a. Pending Saving Withdrawal ₹4,000
            db.Vouchers.Add(new Voucher
            {
                VoucherID = 20,
                BranchID = 1,
                VoucherNo = "PAY-SB-PEND-20",
                VoucherDate = new DateTime(2026, 5, 20),
                VoucherType = "Payment",
                Status = "Pending",
                TotalAmount = 4000m,
                VoucherDetails = new List<VoucherDetail>
                {
                    new() { LedgerID = 46, DrCr = "Dr", Amount = 4000m },
                    new() { LedgerID = 101, DrCr = "Cr", Amount = 4000m }
                }
            });
            db.SavingTransactions.Add(new SavingTransaction
            {
                TransactionID = 20,
                SavingAccountID = 1,
                CustomerID = 1,
                BranchID = 1,
                TransactionDate = new DateTime(2026, 5, 20),
                TransactionType = "Withdrawal",
                PaymentMode = "Cash",
                Amount = 4000m,
                VoucherNo = "PAY-SB-PEND-20"
            });

            // 3b. Pending Loan Recovery ₹8,000 + Pending New Loan Disbursement ₹25,000
            db.Vouchers.Add(new Voucher
            {
                VoucherID = 21,
                BranchID = 1,
                VoucherNo = "REC-LN-PEND-21",
                VoucherDate = new DateTime(2026, 5, 20),
                VoucherType = "Receipt",
                Status = "Pending",
                TotalAmount = 8000m,
                VoucherDetails = new List<VoucherDetail>
                {
                    new() { LedgerID = 101, DrCr = "Dr", Amount = 8000m },
                    new() { LedgerID = 216, DrCr = "Cr", Amount = 8000m }
                }
            });
            db.LoanCollections.Add(new LoanCollection
            {
                LoanCollectionID = 21,
                LoanAccountID = 1,
                CollectionDate = new DateTime(2026, 5, 20),
                PrincipalCollected = 8000m,
                VoucherID = 21,
                PaymentMode = "Cash"
            });

            db.Vouchers.Add(new Voucher
            {
                VoucherID = 22,
                BranchID = 1,
                VoucherNo = "PAY-LN-PEND-22",
                VoucherDate = new DateTime(2026, 5, 21),
                VoucherType = "Payment",
                Status = "Pending",
                TotalAmount = 25000m,
                VoucherDetails = new List<VoucherDetail>
                {
                    new() { LedgerID = 216, DrCr = "Dr", Amount = 25000m },
                    new() { LedgerID = 101, DrCr = "Cr", Amount = 25000m }
                }
            });
            db.LoanAccounts.Add(new LoanAccount
            {
                LoanAccountID = 2,
                BranchID = 1,
                CustomerID = 1,
                LoanRateID = 1,
                LoanAccountNo = "001-201-0000002-9",
                SanctionedAmount = 25000m,
                OpeningDate = new DateTime(2026, 5, 21),
                LoanDisbursementDate = new DateTime(2026, 5, 21),
                IsOpeningBalance = false,
                PrincipalBalance = 25000m,
                Status = "Active"
            });
            db.LoanDisbursements.Add(new LoanDisbursement
            {
                LoanDisbursementID = 22,
                LoanAccountID = 2,
                DisbursementDate = new DateTime(2026, 5, 21),
                DisbursementAmount = 25000m,
                PaymentMode = "Cash",
                VoucherID = 22
            });

            // 3c. Pending New RD Account ₹2,000
            db.Vouchers.Add(new Voucher
            {
                VoucherID = 23,
                BranchID = 1,
                VoucherNo = "REC-RD-PEND-23",
                VoucherDate = new DateTime(2026, 5, 22),
                VoucherType = "Receipt",
                Status = "Pending",
                TotalAmount = 2000m,
                VoucherDetails = new List<VoucherDetail>
                {
                    new() { LedgerID = 101, DrCr = "Dr", Amount = 2000m },
                    new() { LedgerID = 49, DrCr = "Cr", Amount = 2000m }
                }
            });
            db.RdAccounts.Add(new RdAccount
            {
                RdAccountID = 2,
                BranchID = 1,
                CustomerID = 1,
                RdSchemeID = 1,
                AccountNo = "001-301-0000002-0",
                OpeningDate = new DateTime(2026, 5, 22),
                MaturityDate = new DateTime(2027, 5, 22),
                InstallmentAmount = 2000m,
                DurationMonths = 12,
                InterestRate = 8m,
                MaturityAmount = 25000m,
                TotalPaidInstallments = 1,
                TotalDepositedAmount = 2000m,
                IsLegacyAccount = false,
                Status = "Active"
            });
            db.RdTransactions.Add(new RdTransaction
            {
                RdTransactionID = 23,
                RdAccountID = 2,
                TransactionDate = new DateTime(2026, 5, 22),
                TransactionType = "Opening",
                DebitCredit = "Cr",
                PrincipalAmount = 2000m,
                VoucherID = 23
            });

            await db.SaveChangesAsync();

            var ctrl = CreateController(db);
            DateTime asOf = new DateTime(2026, 6, 30);

            // A. Verify Summary as of 30/06/2026
            var summary = ParseJson(await ctrl.GetSummary(1, 1, asOf));
            Assert.True(summary.GetProperty("trialBalanceCheck").GetProperty("isBalanced").GetBoolean());

            var mods = summary.GetProperty("modules").EnumerateArray().ToDictionary(m => m.GetProperty("moduleKey").GetString()!);

            // Saving: 55,000 + 10,000 approved = 65,000 (Pending 4,000 excluded!)
            Assert.Equal(65000m, mods["saving"].GetProperty("principalTotal").GetDecimal());
            Assert.Equal(65000m, mods["saving"].GetProperty("glOpeningTotal").GetDecimal());
            Assert.Equal(0m, mods["saving"].GetProperty("difference").GetDecimal());

            // Loan: 50,000 - 5,000 approved = 45,000 (Pending 8,000 recovery & Pending 25,000 new loan excluded!)
            Assert.Equal(45000m, mods["loan"].GetProperty("principalTotal").GetDecimal());
            Assert.Equal(45000m, mods["loan"].GetProperty("glOpeningTotal").GetDecimal());
            Assert.Equal(0m, mods["loan"].GetProperty("difference").GetDecimal());

            // RD: 20,000 (Pending 2,000 new RD excluded!)
            Assert.Equal(20000m, mods["rd"].GetProperty("principalTotal").GetDecimal());
            Assert.Equal(20000m, mods["rd"].GetProperty("glOpeningTotal").GetDecimal());
            Assert.Equal(0m, mods["rd"].GetProperty("difference").GetDecimal());

            // Cash: 10,000 + 5,000 = 15,000; Bank: 15,000 + 10,000 = 25,000
            Assert.Equal(15000m, mods["cash"].GetProperty("principalTotal").GetDecimal());
            Assert.Equal(25000m, mods["bank"].GetProperty("principalTotal").GetDecimal());

            // B. Verify Inner Module Reports match Summary 100% in As-Of Mode AND return GL reconciliation totals!
            var savMod = ParseJson(await ctrl.GetModuleReport("saving", 1, 1, asOf, schemeId: 1));
            Assert.Equal(65000m, savMod.GetProperty("totals").GetProperty("openingBalance").GetDecimal());
            Assert.Equal(65000m, savMod.GetProperty("totals").GetProperty("savingLiabilityGl").GetDecimal());
            Assert.Equal(0m, savMod.GetProperty("totals").GetProperty("savingLiabilityDiff").GetDecimal());
            Assert.Equal(65000m, savMod.GetProperty("totals").GetProperty("schemeSavingGl").GetDecimal());

            var rdMod = ParseJson(await ctrl.GetModuleReport("rd", 1, 1, asOf, schemeId: 1));
            Assert.Equal(20000m, rdMod.GetProperty("totals").GetProperty("depositAmount").GetDecimal());
            Assert.Equal(20000m, rdMod.GetProperty("totals").GetProperty("rdLiabilityGl").GetDecimal());
            Assert.Equal(0m, rdMod.GetProperty("totals").GetProperty("rdLiabilityDiff").GetDecimal());
            Assert.Equal(20000m, rdMod.GetProperty("totals").GetProperty("schemeRdGl").GetDecimal());

            var cashMod = ParseJson(await ctrl.GetModuleReport("cash", 1, 1, asOf));
            Assert.Equal(15000m, cashMod.GetProperty("totals").GetProperty("totalDebit").GetDecimal());

            var bankMod = ParseJson(await ctrl.GetModuleReport("bank", 1, 1, asOf));
            Assert.Equal(25000m, bankMod.GetProperty("totals").GetProperty("totalDebit").GetDecimal());

            var blMod = ParseJson(await ctrl.GetModuleReport("branch-ledger", 1, 1, asOf));
            Assert.Equal(85000m, blMod.GetProperty("totals").GetProperty("totalDebit").GetDecimal());
            Assert.Equal(85000m, blMod.GetProperty("totals").GetProperty("totalCredit").GetDecimal());
            Assert.True(blMod.GetProperty("totals").GetProperty("isBalanced").GetBoolean());

            // C. Verify Multi-Year FY 2027-28 (financialYearId = 2, no explicit asOfDate -> effectiveCutoff = 31/03/2027)
            var fy2SavMod = ParseJson(await ctrl.GetModuleReport("saving", 1, 2, null));
            Assert.True(fy2SavMod.GetProperty("isAsOfMode").GetBoolean());
            Assert.Equal(65000m, fy2SavMod.GetProperty("totals").GetProperty("openingBalance").GetDecimal());

            // D. Verify Customer OB inner report excludes auto-synced Saving rows by default and reconciles 31/03 baseline GL when INCLUDE_SYNCED is selected
            var custStandaloneMod = ParseJson(await ctrl.GetModuleReport("customer", 1, 1, asOf));
            Assert.True(custStandaloneMod.GetProperty("isHistoricalBaselineOnly").GetBoolean());
            Assert.Equal(0, custStandaloneMod.GetProperty("totals").GetProperty("count").GetInt32());

            var custMod = ParseJson(await ctrl.GetModuleReport("customer", 1, 1, asOf, schemeId: 46, status: "INCLUDE_SYNCED"));
            Assert.True(custMod.GetProperty("isHistoricalBaselineOnly").GetBoolean());
            Assert.Equal(55000m, custMod.GetProperty("totals").GetProperty("customerGl").GetDecimal());
            Assert.Equal(0m, custMod.GetProperty("totals").GetProperty("customerGlDiff").GetDecimal());
        }
    }
}
