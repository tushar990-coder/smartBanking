using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Text.Json;
using System.Threading.Tasks;
using Bhisi.Api.Controllers;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Bhisi.Api.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Caching.Memory;
using Xunit;

namespace Bhisi.Api.Tests
{
    public class FdMisKhatavaniAndPreviewTests
    {
        private static AppDbContext CreateContext()
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase(databaseName: $"BhisiFdMisKhatavani_{Guid.NewGuid()}")
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static void AttachAdmin(ControllerBase controller, DateTime businessDate, int branchId = 1)
        {
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.NameIdentifier, "1"),
                new Claim(ClaimTypes.Name, "admin"),
                new Claim("UserID", "1"),
                new Claim(ClaimTypes.Role, "Admin"),
                new Claim("BranchID", branchId.ToString()),
                new Claim("DefaultBranchID", branchId.ToString()),
                new Claim("IsHeadOffice", "true")
            };
            var httpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"))
            };
            httpContext.Request.Headers["X-Business-Date"] = businessDate.ToString("yyyy-MM-dd");
            controller.ControllerContext = new ControllerContext { HttpContext = httpContext };
        }

        private static async Task SeedMisEnvironmentAsync(AppDbContext db)
        {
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
                new AccountGroup { GroupID = 1, GroupName = "ठेवी", NatureOfGroup = "Liabilities", IsActive = true },
                new AccountGroup { GroupID = 2, GroupName = "व्याज खर्च", NatureOfGroup = "Expenses", IsActive = true },
                new AccountGroup { GroupID = 3, GroupName = "रोख", NatureOfGroup = "Assets", IsActive = true }
            );

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 46, GroupID = 1, LedgerCode = "SAV-46", LedgerName = "सेव्हिंग ठेव", AccountType = "Savings", IsActive = true },
                new Ledger { LedgerID = 101, GroupID = 1, LedgerCode = "FD-101", LedgerName = "मासिक ठेव मुद्दल", AccountType = "Fixed Deposit", IsActive = true },
                new Ledger { LedgerID = 102, GroupID = 1, LedgerCode = "FD-PAY-102", LedgerName = "देणे मासिक ठेव व्याज", AccountType = "Liability", IsActive = true },
                new Ledger { LedgerID = 158, GroupID = 3, LedgerCode = "CASH-158", LedgerName = "हाता. रोख शिल्लक मेन शाखा", AccountType = "Cash", IsActive = true },
                new Ledger { LedgerID = 301, GroupID = 2, LedgerCode = "EXP-301", LedgerName = "मुदत ठेवीवरील व्याज", AccountType = "Expense", IsActive = true }
            );

            db.SavingInterestSettings.Add(new SavingInterestSetting
            {
                SettingID = 1,
                SchemeCode = "101",
                SchemeName = "सेव्हिंग ठेव",
                InterestRate = 4m,
                MinimumBalance = 0m,
                LedgerID = 46,
                SavingLiabilityLedgerID = 46,
                EffectiveDate = new DateTime(2020, 1, 1)
            });

            db.FdSchemes.Add(new FdScheme
            {
                FdSchemeID = 6,
                SchemeCode = "FD006",
                SchemeName = "मासिक ठेव व्याज योजना",
                InterestType = "MIS",
                InterestPayoutFrequency = "Monthly",
                InterestCalculationMethod = "Daily",
                DurationMonths = 60,
                InterestRate = 8.5m,
                FdLiabilityLedgerID = 101,
                InterestPayableLedgerID = 102,
                InterestExpenseLedgerID = 301,
                IsActive = true
            });

            db.Customers.Add(new Customer
            {
                CustomerID = 817,
                BranchID = 1,
                CIFNo = "CIF000817",
                LegacyCustomerNo = "817",
                FirstName = "पुष्पा",
                MiddleName = "बाळकृष्णा",
                LastName = "कुलकर्णी",
                Status = "Active"
            });

            db.SavingAccountMasters.Add(new SavingAccountMaster
            {
                SavingAccountID = 50,
                BranchID = 1,
                CustomerID = 817,
                AccountNo = "00110100000817",
                OldAccountNo = "817",
                SavingSchemeID = 1,
                LedgerID = 46,
                InterestRate = 4m,
                CurrentBalance = 5000m,
                Status = "Active",
                OpeningDate = new DateTime(2021, 1, 2)
            });

            db.FdAccounts.Add(new FdAccount
            {
                FdAccountID = 2,
                BranchID = 1,
                CustomerID = 817,
                FdSchemeID = 6,
                SavingAccountID = 50,
                AccountNo = "001-406-0000163-4",
                LegacyAccountNumber = "14",
                OpeningDate = new DateTime(2021, 1, 2),
                MaturityDate = new DateTime(2026, 1, 3),
                DepositAmount = 200000m,
                InterestRate = 8.5m,
                MaturityAmount = 285093m,
                Status = "Matured",
                IsLegacyAccount = true
            });

            db.Vouchers.AddRange(
                new Voucher
                {
                    VoucherID = 4,
                    BranchID = 1,
                    VoucherNo = "JV-FD-OP-001-403-0000005-0",
                    VoucherDate = new DateTime(2021, 1, 2),
                    VoucherType = "Journal",
                    TotalAmount = 200000m,
                    Status = "Approved",
                    Narration = "मुदत ठेव आरंभिक शिल्लक स्थलांतर (FD Opening Balance Migration): 001-403-0000005-0 (जुना पावती क्र. 14)"
                },
                new Voucher
                {
                    VoucherID = 900,
                    BranchID = 1,
                    VoucherNo = "JV-MIS-BR1-202504-120617",
                    VoucherDate = new DateTime(2026, 4, 4),
                    VoucherType = "Journal",
                    TotalAmount = 1400m,
                    Status = "Approved",
                    Narration = "मुदत ठेव मासिक व्याज ट्रान्सफर (FD MIS Interest Payout [DirectExpense]): 04/2025"
                }
            );

            db.FdTransactions.AddRange(
                new FdTransaction
                {
                    FdTransactionID = 3,
                    BranchID = 1,
                    FdAccountID = 2,
                    VoucherID = 4,
                    TransactionDate = new DateTime(2021, 1, 2),
                    TransactionType = "Opening",
                    DebitCredit = "Cr",
                    Amount = 200000m
                },
                new FdTransaction
                {
                    FdTransactionID = 350,
                    BranchID = 1,
                    FdAccountID = 2,
                    VoucherID = 900,
                    TransactionDate = new DateTime(2026, 4, 4),
                    TransactionType = "MIS_Payout",
                    DebitCredit = "Dr",
                    Amount = 1400m
                }
            );

            await db.SaveChangesAsync();
        }

        [Fact]
        public async Task DirectExpense_MisPayout_ShowsOnlyDebitRowWithoutCreditRow_AndPreservesFullPrincipalInBothEndpoints()
        {
            await using var db = CreateContext();
            await SeedMisEnvironmentAsync(db);

            // 1. Verify ReportsController (/api/Reports/fd-ledger-statement)
            var reportsCtrl = new ReportsController(db, new MemoryCache(new MemoryCacheOptions()));
            AttachAdmin(reportsCtrl, new DateTime(2026, 6, 5));

            var repRes = Assert.IsType<OkObjectResult>(await reportsCtrl.GetFdLedgerStatement(branchID: 1, customerID: 817, fdAccountId: 2));
            var repDto = Assert.IsType<FdLedgerStatementResponseDto>(repRes.Value);
            var accLedger = Assert.Single(repDto.Accounts);

            Assert.Equal(200000m, accLedger.DepositAmount);
            Assert.Equal(200000m, accLedger.ClosingBalance);
            Assert.Equal(200000m, accLedger.PeriodTotalCredit);
            Assert.Equal(1400m, accLedger.PeriodTotalDebit);
            Assert.Equal(2, accLedger.Transactions.Count);
            Assert.DoesNotContain(accLedger.Transactions, t => t.TransactionType == "MIS_Interest" || (t.TransactionType == "MIS_Payout" && t.Credit > 0));

            Assert.Equal("Opening", accLedger.Transactions[0].TransactionType);
            Assert.Equal(200000m, accLedger.Transactions[0].Credit);
            Assert.Equal(200000m, accLedger.Transactions[0].Balance);

            Assert.Equal("MIS_Payout", accLedger.Transactions[1].TransactionType);
            Assert.Equal("Dr", accLedger.Transactions[1].DebitCredit);
            Assert.Equal(1400m, accLedger.Transactions[1].Debit);
            Assert.Equal(0m, accLedger.Transactions[1].Credit);
            Assert.Equal(200000m, accLedger.Transactions[1].Balance);
            Assert.Equal("मुदत ठेव मासिक व्याज ट्रान्सफर (04/2025)", accLedger.Transactions[1].Narration);

            var schemeGrp = Assert.Single(repDto.SchemeGroups);
            Assert.Equal(200000m, schemeGrp.Consolidated.ClosingBalance);
            Assert.Equal(200000m, schemeGrp.Consolidated.PeriodTotalCredit);
            Assert.Equal(1400m, schemeGrp.Consolidated.PeriodTotalDebit);

            // Filtered fromDate after MIS payout also preserves pure ₹2,00,000 opening principal
            var filteredRes = Assert.IsType<OkObjectResult>(await reportsCtrl.GetFdLedgerStatement(
                branchID: 1,
                customerID: 817,
                fdAccountId: 2,
                fromDate: new DateTime(2026, 5, 1),
                toDate: new DateTime(2026, 6, 5)));
            var filteredDto = Assert.IsType<FdLedgerStatementResponseDto>(filteredRes.Value);
            var filteredAcc = Assert.Single(filteredDto.Accounts);
            Assert.Equal(200000m, filteredAcc.OpeningBalance);
            Assert.Equal(200000m, filteredAcc.OpeningPrincipalBalance);
            Assert.Equal(0m, filteredAcc.OpeningInterestBalance);
            Assert.Equal(200000m, filteredAcc.ClosingBalance);

            // 2. Verify FdAccountsController (/api/FdAccounts/MemberLedger)
            var fdCtrl = new FdAccountsController(db);
            AttachAdmin(fdCtrl, new DateTime(2026, 6, 5));
            var memRes = Assert.IsType<OkObjectResult>(await fdCtrl.GetMemberFdLedger(null, 817, null, null, 2));
            using var doc = JsonDocument.Parse(JsonSerializer.Serialize(memRes.Value));
            var memAcc = doc.RootElement.GetProperty("Accounts")[0];
            Assert.Equal(200000m, memAcc.GetProperty("ClosingBalance").GetDecimal());
            Assert.Equal(200000m, memAcc.GetProperty("PeriodTotalCredit").GetDecimal());
            Assert.Equal(1400m, memAcc.GetProperty("PeriodTotalDebit").GetDecimal());
            Assert.Equal(2, memAcc.GetProperty("Transactions").GetArrayLength());

            // 3. Verify closing/renewing the MIS FD for ₹2,00,000 does NOT synthesize bogus ₹1,400 Closure_Interest and lands at ₹0.00
            db.Vouchers.Add(new Voucher
            {
                VoucherID = 905,
                BranchID = 1,
                VoucherNo = "JV-FD-REN-001-406-0000163-4",
                VoucherDate = new DateTime(2026, 6, 5),
                VoucherType = "Journal",
                TotalAmount = 200000m,
                Status = "Approved",
                Narration = "मुदत ठेव नूतनीकरण"
            });
            db.FdTransactions.Add(new FdTransaction
            {
                FdTransactionID = 360,
                BranchID = 1,
                FdAccountID = 2,
                VoucherID = 905,
                TransactionDate = new DateTime(2026, 6, 5),
                TransactionType = "Renewal",
                DebitCredit = "Dr",
                Amount = 200000m
            });
            var fdRow = await db.FdAccounts.FindAsync(2);
            fdRow!.Status = "Renewed";
            await db.SaveChangesAsync();

            var closedRepRes = Assert.IsType<OkObjectResult>(await reportsCtrl.GetFdLedgerStatement(branchID: 1, customerID: 817, fdAccountId: 2));
            var closedRepDto = Assert.IsType<FdLedgerStatementResponseDto>(closedRepRes.Value);
            var closedAcc = Assert.Single(closedRepDto.Accounts);
            Assert.DoesNotContain(closedAcc.Transactions, t => t.TransactionType == "Closure_Interest");
            Assert.Equal(0m, closedAcc.ClosingBalance);
        }

        [Fact]
        public async Task ClearPayable_MisPayout_WithPriorAccrualCr_DoesNotDoubleSynthesizeMisInterest()
        {
            await using var db = CreateContext();
            await SeedMisEnvironmentAsync(db);

            db.Vouchers.Add(new Voucher
            {
                VoucherID = 899,
                BranchID = 1,
                VoucherNo = "JV-FD-ACC-202504",
                VoucherDate = new DateTime(2026, 3, 31),
                VoucherType = "Journal",
                TotalAmount = 1400m,
                Status = "Approved",
                Narration = "मासिक व्याज तरतूद"
            });
            db.FdTransactions.Add(new FdTransaction
            {
                FdTransactionID = 349,
                BranchID = 1,
                FdAccountID = 2,
                VoucherID = 899,
                TransactionDate = new DateTime(2026, 3, 31),
                TransactionType = "Accrual",
                DebitCredit = "Cr",
                Amount = 1400m
            });
            await db.SaveChangesAsync();

            var reportsCtrl = new ReportsController(db, new MemoryCache(new MemoryCacheOptions()));
            AttachAdmin(reportsCtrl, new DateTime(2026, 6, 5));

            var repRes = Assert.IsType<OkObjectResult>(await reportsCtrl.GetFdLedgerStatement(branchID: 1, customerID: 817, fdAccountId: 2));
            var repDto = Assert.IsType<FdLedgerStatementResponseDto>(repRes.Value);
            var accLedger = Assert.Single(repDto.Accounts);

            // Prior Accrual Cr (1,400) already covers MIS_Payout Dr (1,400) -> no duplicate MIS_Interest synthesized
            Assert.Equal(3, accLedger.Transactions.Count);
            Assert.DoesNotContain(accLedger.Transactions, t => t.TransactionType == "MIS_Interest");
            Assert.Equal(201400m, accLedger.PeriodTotalCredit);
            Assert.Equal(1400m, accLedger.PeriodTotalDebit);
            Assert.Equal(200000m, accLedger.ClosingBalance);
        }

        [Fact]
        public async Task MisPreview_IncludesUnclosedMaturedAccounts_DirectlyForPreMaturityMonths_AndWithToggleForPostMaturityMonths()
        {
            await using var db = CreateContext();
            await SeedMisEnvironmentAsync(db);

            // Simulate state after deleting JV-MIS-BR1-202504-120617: no FdMisPayouts exist, account is Status="Matured" (MaturityDate = 2026-01-03)
            var misCtrl = new FdMisPayoutController(db);
            AttachAdmin(misCtrl, new DateTime(2026, 4, 4));

            // 1. Pre-maturity month (April 2025) -> account MUST appear automatically & selected!
            var apr2025Res = Assert.IsType<OkObjectResult>(await misCtrl.Preview(new FdMisPreviewRequestDto
            {
                BranchID = 1,
                FdSchemeID = 6,
                PayoutYear = 2025,
                PayoutMonth = 4,
                PayoutDate = new DateTime(2026, 4, 4),
                CalculationMethod = "Daily",
                IncludePostMaturity = false
            }));
            using (var doc1 = JsonDocument.Parse(JsonSerializer.Serialize(apr2025Res.Value)))
            {
                var items1 = doc1.RootElement.GetProperty("Items");
                Assert.Equal(1, items1.GetArrayLength());
                Assert.Equal("001-406-0000163-4", items1[0].GetProperty("AccountNo").GetString());
                Assert.False(items1[0].GetProperty("IsPostMaturityPeriod").GetBoolean());
                Assert.True(items1[0].GetProperty("IsSelected").GetBoolean());
            }

            // 2. Maturity month (January 2026, broken period 01/01/2026..03/01/2026 = 3 days) -> MUST appear automatically!
            var jan2026Res = Assert.IsType<OkObjectResult>(await misCtrl.Preview(new FdMisPreviewRequestDto
            {
                BranchID = 1,
                FdSchemeID = 6,
                PayoutYear = 2026,
                PayoutMonth = 1,
                PayoutDate = new DateTime(2026, 4, 4),
                CalculationMethod = "Daily",
                IncludePostMaturity = false
            }));
            using (var doc2 = JsonDocument.Parse(JsonSerializer.Serialize(jan2026Res.Value)))
            {
                var items2 = doc2.RootElement.GetProperty("Items");
                Assert.Equal(1, items2.GetArrayLength());
                Assert.Equal(3, items2[0].GetProperty("ElapsedDays").GetInt32());
                Assert.True(items2[0].GetProperty("IsBrokenPeriod").GetBoolean());
            }

            // 3. Post-maturity month (March 2026) with IncludePostMaturity=false -> excluded with PostMaturityExcludedCount=1
            var marExcludedRes = Assert.IsType<OkObjectResult>(await misCtrl.Preview(new FdMisPreviewRequestDto
            {
                BranchID = 1,
                FdSchemeID = 6,
                PayoutYear = 2026,
                PayoutMonth = 3,
                PayoutDate = new DateTime(2026, 4, 4),
                CalculationMethod = "Daily",
                IncludePostMaturity = false
            }));
            using (var doc3 = JsonDocument.Parse(JsonSerializer.Serialize(marExcludedRes.Value)))
            {
                Assert.Equal(0, doc3.RootElement.GetProperty("Items").GetArrayLength());
                Assert.Equal(1, doc3.RootElement.GetProperty("PostMaturityExcludedCount").GetInt32());
            }

            // 4. Post-maturity month (March 2026) with IncludePostMaturity=true -> included, flagged IsPostMaturityPeriod=true, default unchecked!
            var marIncludedRes = Assert.IsType<OkObjectResult>(await misCtrl.Preview(new FdMisPreviewRequestDto
            {
                BranchID = 1,
                FdSchemeID = 6,
                PayoutYear = 2026,
                PayoutMonth = 3,
                PayoutDate = new DateTime(2026, 4, 4),
                CalculationMethod = "Daily",
                IncludePostMaturity = true
            }));
            using (var doc4 = JsonDocument.Parse(JsonSerializer.Serialize(marIncludedRes.Value)))
            {
                var items4 = doc4.RootElement.GetProperty("Items");
                Assert.Equal(1, items4.GetArrayLength());
                Assert.Equal("001-406-0000163-4", items4[0].GetProperty("AccountNo").GetString());
                Assert.True(items4[0].GetProperty("IsPostMaturityPeriod").GetBoolean());
                Assert.False(items4[0].GetProperty("IsSelected").GetBoolean());
                Assert.Equal("Matured", items4[0].GetProperty("AccountStatus").GetString());
            }
        }

        [Fact]
        public async Task MaturedNonAutoRenewableFd_AppearsInRenewalCandidates_MaturityDue_AndNotifications()
        {
            await using var db = CreateContext();
            await SeedMisEnvironmentAsync(db);

            // 1. AutoRenewalCandidates: strict batch mode excludes IsAutoRenewable=false, while includeManualMatured=true includes 001-406-0000163-4
            var fdCtrl = new FdAccountsController(db);
            AttachAdmin(fdCtrl, new DateTime(2026, 4, 4));

            var strictBatchRes = Assert.IsType<OkObjectResult>(await fdCtrl.GetAutoRenewalCandidates(branchId: 1, asOfDate: new DateTime(2026, 4, 4), includeManualMatured: false));
            var strictList = Assert.IsAssignableFrom<IEnumerable<AutoRenewalCandidateDto>>(strictBatchRes.Value);
            Assert.Empty(strictList);

            var manualIncludedRes = Assert.IsType<OkObjectResult>(await fdCtrl.GetAutoRenewalCandidates(branchId: 1, asOfDate: new DateTime(2026, 4, 4), includeManualMatured: true));
            var manualList = Assert.IsAssignableFrom<IEnumerable<AutoRenewalCandidateDto>>(manualIncludedRes.Value).ToList();
            var cand = Assert.Single(manualList);
            Assert.Equal("001-406-0000163-4", cand.AccountNo);
            Assert.False(cand.IsAutoRenewable);

            // 2. ReportsController.GetFdMaturityDue with includeOverdueMatured=true includes prior-matured 03/01/2026 FD even when fromDate=01/04/2026
            var reportsCtrl = new ReportsController(db, new MemoryCache(new MemoryCacheOptions()));
            AttachAdmin(reportsCtrl, new DateTime(2026, 4, 4));

            var matDueRes = Assert.IsType<OkObjectResult>(await reportsCtrl.GetFdMaturityDue(
                branchID: 1,
                fromDate: new DateTime(2026, 4, 1),
                toDate: new DateTime(2026, 4, 4),
                fdSchemeID: 6,
                includeOverdueMatured: true));
            using (var matDoc = JsonDocument.Parse(JsonSerializer.Serialize(matDueRes.Value)))
            {
                Assert.Equal(1, matDoc.RootElement.GetArrayLength());
                Assert.Equal("001-406-0000163-4", matDoc.RootElement[0].GetProperty("AccountNo").GetString());
            }

            // 3. NotificationEngineService generates FdMaturity task for Status == "Matured"
            var notifSvc = new NotificationEngineService(db);
            await notifSvc.GenerateAutoNotificationsAsync(branchId: 1, force: true);
            var fdNotifs = await db.SystemNotifications
                .Where(n => n.ModuleName == "FD" && n.EntityID == "2" && n.Status == "Active")
                .ToListAsync();
            Assert.Single(fdNotifs);
        }
    }
}
