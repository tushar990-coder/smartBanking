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
using Xunit;

namespace Bhisi.Api.Tests
{
    public class FdSavingTransferNomineeTests
    {
        private static AppDbContext CreateDbContext(string dbName)
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase(databaseName: dbName)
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

        private static async Task SeedBaseEnvironmentAsync(AppDbContext db, DateTime bizDate)
        {
            db.Branches.AddRange(
                new Branch
                {
                    BranchID = 1,
                    BranchCode = "001",
                    BranchName = "मुख्य शाखा",
                    BranchType = "HeadOffice",
                    DefaultCashLedgerID = 158,
                    DefaultIbtLedgerID = 501,
                    IsActive = true
                },
                new Branch
                {
                    BranchID = 2,
                    BranchCode = "002",
                    BranchName = "शाखा क्र. २",
                    BranchType = "Branch",
                    DefaultCashLedgerID = 158,
                    DefaultIbtLedgerID = 502,
                    IsActive = true
                }
            );

            db.BranchDayEndStatuses.AddRange(
                new BranchDayEndStatus { BranchID = 1, BusinessDate = bizDate, IsDayClosed = false },
                new BranchDayEndStatus { BranchID = 2, BusinessDate = bizDate, IsDayClosed = false }
            );

            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-2027",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true,
                IsClosed = false
            });

            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "मालमत्ता", NatureOfGroup = "Assets" },
                new AccountGroup { GroupID = 2, GroupName = "देयता", NatureOfGroup = "Liabilities" },
                new AccountGroup { GroupID = 3, GroupName = "खर्च", NatureOfGroup = "Expenses" }
            );

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 7, LedgerCode = "7", LedgerName = "सेव्हिंग ठेव", AccountType = "Saving", GroupID = 2, IsActive = true },
                new Ledger { LedgerID = 48, LedgerCode = "48", LedgerName = "मुदत बंद ठेव", AccountType = "FD", GroupID = 2, IsActive = true },
                new Ledger { LedgerID = 114, LedgerCode = "114", LedgerName = "देणे मुदत बंद ठेव व्याज", AccountType = "Interest Payable", GroupID = 2, IsActive = true },
                new Ledger { LedgerID = 158, LedgerCode = "158", LedgerName = "रोख शिल्लक", AccountType = "Cash", GroupID = 1, IsActive = true },
                new Ledger { LedgerID = 333, LedgerCode = "333", LedgerName = "मुदत ठेवीवरील व्याज", AccountType = "Expenses", GroupID = 3, IsActive = true },
                new Ledger { LedgerID = 501, LedgerCode = "501", LedgerName = "आंतर-शाखा मुख्य शाखा", AccountType = "IBT", GroupID = 1, IsActive = true },
                new Ledger { LedgerID = 502, LedgerCode = "502", LedgerName = "आंतर-शाखा शाखा क्र. २", AccountType = "IBT", GroupID = 1, IsActive = true }
            );

            db.SavingInterestSettings.Add(new SavingInterestSetting
            {
                SettingID = 1,
                SchemeCode = "101",
                SchemeName = "सर्वसाधारण बचत ठेव",
                InterestRate = 3m,
                MinimumBalance = 250m,
                SavingLiabilityLedgerID = 7,
                LedgerID = 7,
                EffectiveDate = new DateTime(2020, 4, 1)
            });

            db.FdSchemes.Add(new FdScheme
            {
                FdSchemeID = 1,
                SchemeCode = "401",
                SchemeName = "मुदतबंद ठेव",
                DurationMonths = 13,
                DurationType = "Months",
                SchemeDurationModel = "Fixed",
                InterestRate = 9m,
                PrematureInterestRate = 7m,
                InterestType = "Simple",
                InterestPostingMethod = "On Principal",
                MinimumAmount = 1000m,
                MaximumAmount = 5000000m,
                EffectiveDate = new DateTime(2020, 4, 1),
                IsActive = true,
                FdLiabilityLedgerID = 48,
                InterestPayableLedgerID = 114,
                InterestExpenseLedgerID = 333,
                PrematurePenaltyLedgerID = 333
            });

            db.Customers.AddRange(
                new Customer
                {
                    CustomerID = 101,
                    BranchID = 1,
                    CIFNo = "CIF001134",
                    FirstName = "अभिजीत",
                    LastName = "कोकाटे",
                    MobileNo = "9822001134",
                    Status = "Active"
                },
                new Customer
                {
                    CustomerID = 202,
                    BranchID = 1,
                    CIFNo = "CIF002024",
                    FirstName = "सुनीता",
                    MiddleName = "अभिजीत",
                    LastName = "कोकाटे",
                    MobileNo = "9822002024",
                    Status = "Active"
                }
            );

            db.Members.AddRange(
                new Member { MemberID = 11, CustomerID = 101, BranchID = 1, MemberCode = "M0101", Status = "Active" },
                new Member { MemberID = 22, CustomerID = 202, BranchID = 1, MemberCode = "M0202", Status = "Active" }
            );

            db.SavingAccountMasters.AddRange(
                new SavingAccountMaster
                {
                    SavingAccountID = 1,
                    BranchID = 1,
                    CustomerID = 101,
                    AccountNo = "00110100000881",
                    OldAccountNo = "881",
                    LegacyAccountNumber = "881",
                    SavingSchemeID = 1,
                    LedgerID = 7,
                    AccountType = "Regular",
                    InterestRate = 3m,
                    CurrentBalance = 5229m,
                    Status = "Active",
                    OpeningDate = new DateTime(2021, 4, 1)
                },
                new SavingAccountMaster
                {
                    SavingAccountID = 2,
                    BranchID = 1,
                    CustomerID = 202,
                    AccountNo = "00110100001024",
                    OldAccountNo = "1024",
                    LegacyAccountNumber = "1024",
                    SavingSchemeID = 1,
                    LedgerID = 7,
                    AccountType = "Regular",
                    InterestRate = 3m,
                    CurrentBalance = 1200m,
                    Status = "Active",
                    OpeningDate = new DateTime(2022, 1, 10)
                },
                new SavingAccountMaster
                {
                    SavingAccountID = 3,
                    BranchID = 2,
                    CustomerID = 202,
                    AccountNo = "00210100000055",
                    OldAccountNo = "55",
                    LegacyAccountNumber = "55",
                    SavingSchemeID = 1,
                    LedgerID = 7,
                    AccountType = "Regular",
                    InterestRate = 3m,
                    CurrentBalance = 3500m,
                    Status = "Active",
                    OpeningDate = new DateTime(2023, 5, 1)
                }
            );

            db.FdAccounts.Add(new FdAccount
            {
                FdAccountID = 50,
                BranchID = 1,
                CustomerID = 101,
                FdSchemeID = 1,
                AccountNo = "00140100000268",
                ReceiptNo = "890",
                LegacyAccountNumber = "890",
                DepositAmount = 100000m,
                InterestRate = 9m,
                OpeningDate = new DateTime(2021, 12, 23),
                MaturityDate = new DateTime(2023, 1, 23),
                MaturityAmount = 109764m,
                Status = "Matured",
                NomineeName = "सुनीता अभिजीत कोकाटे",
                NomineeRelation = "पत्नी"
            });

            await db.SaveChangesAsync();
        }

        [Fact]
        public async Task LookupSavingAccounts_MultiTokenFullName_And_LegacyNo_ReturnsRichDetails()
        {
            var bizDate = new DateTime(2026, 9, 30);
            using var db = CreateDbContext(nameof(LookupSavingAccounts_MultiTokenFullName_And_LegacyNo_ReturnsRichDetails));
            await SeedBaseEnvironmentAsync(db, bizDate);

            var savController = new SavingAccountsController(db);
            AttachAdmin(savController, bizDate);

            // 1. Multi-word full name search ("सुनीता कोकाटे")
            var resName = await savController.LookupSavingAccounts(branchId: 1, search: "सुनीता कोकाटे");
            var okName = Assert.IsType<OkObjectResult>(resName.Result);
            var jsonName = JsonSerializer.Serialize(okName.Value);
            using var docName = JsonDocument.Parse(jsonName);
            Assert.Equal(1, docName.RootElement.GetArrayLength());
            var item = docName.RootElement[0];
            Assert.Equal(2, item.GetProperty("SavingAccountID").GetInt32());
            Assert.Equal("1024", item.GetProperty("DisplayLegacyNo").GetString());
            Assert.Equal("CIF002024", item.GetProperty("CIFNo").GetString());
            Assert.Contains("सुनीता", item.GetProperty("CustomerName").GetString());
            Assert.Equal("सर्वसाधारण बचत ठेव", item.GetProperty("SchemeName").GetString());
            Assert.Equal("सेव्हिंग ठेव", item.GetProperty("LedgerName").GetString());

            // 2. Legacy account number search ("881")
            var resLegacy = await savController.LookupSavingAccounts(branchId: 1, search: "881");
            var okLegacy = Assert.IsType<OkObjectResult>(resLegacy.Result);
            var jsonLegacy = JsonSerializer.Serialize(okLegacy.Value);
            using var docLegacy = JsonDocument.Parse(jsonLegacy);
            Assert.Equal(1, docLegacy.RootElement.GetArrayLength());
            Assert.Equal(1, docLegacy.RootElement[0].GetProperty("SavingAccountID").GetInt32());
        }

        [Fact]
        public async Task MaturedClose_ToNomineeSavingAccount_StampsNomineeCustomerIdOnCreditLine_And_RollbackRestoresBalance()
        {
            var bizDate = new DateTime(2026, 9, 30);
            using var db = CreateDbContext(nameof(MaturedClose_ToNomineeSavingAccount_StampsNomineeCustomerIdOnCreditLine_And_RollbackRestoresBalance));
            await SeedBaseEnvironmentAsync(db, bizDate);

            var controller = new FdAccountsController(db);
            AttachAdmin(controller, bizDate);

            var closeRes = await controller.MaturedClose(50, new FdClosureRequest
            {
                ClosureDate = bizDate,
                PaymentMode = "Transfer",
                SavingAccountID = 2, // Nominee Sunita Kokate's Saving Account
                ThirdPartyTransferReason = "वारसदार / मयत दावा परतावा (Nominee / Legal Heir Claim)",
                ApplyOverdueInterest = false,
                InterestDebitMode = "Split",
                PostedInterestDebitAmount = 0m,
                ExpenseInterestDebitAmount = 9764m
            });

            Assert.IsType<OkObjectResult>(closeRes);

            // 1. Verify balances: Nominee credited (+109,764 -> 110,964), Depositor's own Saving Account untouched (5,229)
            var ownSav = await db.SavingAccountMasters.FindAsync(1);
            var nomineeSav = await db.SavingAccountMasters.FindAsync(2);
            Assert.Equal(5229m, ownSav!.CurrentBalance);
            Assert.Equal(110964m, nomineeSav!.CurrentBalance);

            // 2. Verify VoucherDetail CustomerID & MemberID sub-ledger attribution
            var voucher = await db.Vouchers
                .Include(v => v.VoucherDetails)
                .FirstOrDefaultAsync(v => v.VoucherNo == "JV-FD-CLOSE-00140100000268");
            Assert.NotNull(voucher);
            Assert.Contains("सुनीता", voucher!.Narration);
            Assert.Contains("वारसदार", voucher.Narration);

            var fdDrLine = voucher.VoucherDetails.Single(d => d.DrCr == "Dr" && d.LedgerID == 48);
            var expDrLine = voucher.VoucherDetails.Single(d => d.DrCr == "Dr" && d.LedgerID == 333);
            var savCrLine = voucher.VoucherDetails.Single(d => d.DrCr == "Cr" && d.LedgerID == 7);

            Assert.Equal(101, fdDrLine.CustomerID);
            Assert.Equal(11, fdDrLine.MemberID);
            Assert.Equal(101, expDrLine.CustomerID);
            Assert.Equal(202, savCrLine.CustomerID); // Beneficiary Nominee CustomerID!
            Assert.Equal(22, savCrLine.MemberID);   // Beneficiary Nominee MemberID!
            Assert.Equal(109764m, savCrLine.Amount);

            // 3. Verify closure-by-voucher returns CreditedSavingAccount with IsThirdPartyTransfer = true
            var passViewRes = await controller.GetFdClosureByVoucher(voucher.VoucherID);
            var okPass = Assert.IsType<OkObjectResult>(passViewRes);
            using var passDoc = JsonDocument.Parse(JsonSerializer.Serialize(okPass.Value));
            var credSav = passDoc.RootElement.GetProperty("closureDetails").GetProperty("CreditedSavingAccount");
            Assert.True(credSav.GetProperty("IsThirdPartyTransfer").GetBoolean());
            Assert.Equal(2, credSav.GetProperty("SavingAccountID").GetInt32());
            Assert.Contains("सुनीता", credSav.GetProperty("CustomerName").GetString());

            // 4. Verify Rollback / Reject cleanly reverses Nominee's Saving Account balance back to 1,200
            var rollbackSvc = new VoucherRollbackAndDeleteService(db);
            var rbResult = await rollbackSvc.DeleteVoucherWithRollbackAsync(
                voucher.VoucherID,
                new VoucherDeleteRequestContext
                {
                    UserId = 1,
                    Username = "admin",
                    UserRole = "Admin",
                    UserBranchId = 1,
                    IsHeadOfficeAdmin = true,
                    Reason = "Test rollback of nominee saving transfer"
                });
            Assert.True(rbResult.Success);

            var nomineeSavAfterRb = await db.SavingAccountMasters.FindAsync(2);
            var fdAfterRb = await db.FdAccounts.FindAsync(50);
            Assert.Equal(1200m, nomineeSavAfterRb!.CurrentBalance);
            Assert.Equal("Matured", fdAfterRb!.Status);
        }

        [Fact]
        public async Task PrincipalOnlyRenewal_InterestToNomineeSavingAccount_StampsNomineeCustomerIdOnInterestVoucher()
        {
            var bizDate = new DateTime(2026, 9, 30);
            using var db = CreateDbContext(nameof(PrincipalOnlyRenewal_InterestToNomineeSavingAccount_StampsNomineeCustomerIdOnInterestVoucher));
            await SeedBaseEnvironmentAsync(db, bizDate);

            db.SansthaDetails.Add(new SansthaDetail
            {
                SansthaID = 1,
                SansthaName = "टेस्ट पतसंस्था",
                FdRenewalReceiptPolicy = "NEW_RECEIPT"
            });
            await db.SaveChangesAsync();

            var controller = new FdAccountsController(db);
            AttachAdmin(controller, bizDate);

            var renRes = await controller.Renew(50, new FdRenewalRequest
            {
                TargetSchemeID = 1,
                RenewalType = "PrincipalOnly",
                ClosureDate = bizDate,
                DurationType = "Months",
                DurationValue = 13,
                PaymentMode = "Transfer",
                SavingAccountID = 2, // Nominee Saving Account
                ThirdPartyTransferReason = "कुटुंब सदस्य / अधिकृत संमती (Family / Authorized Consent)",
                ApplyOverdueInterest = false,
                InterestDebitMode = "Split",
                PostedInterestDebitAmount = 0m,
                ExpenseInterestDebitAmount = 9764m
            });

            Assert.IsType<OkObjectResult>(renRes);

            var nomineeSav = await db.SavingAccountMasters.FindAsync(2);
            Assert.Equal(1200m + 9764m, nomineeSav!.CurrentBalance);

            var intVoucher = await db.Vouchers
                .Include(v => v.VoucherDetails)
                .FirstOrDefaultAsync(v => v.VoucherNo != null && v.VoucherNo.StartsWith("JV-FD-INT-"));
            Assert.NotNull(intVoucher);
            Assert.Contains("सुनीता", intVoucher!.Narration);

            var intSavCrLine = intVoucher.VoucherDetails.Single(d => d.DrCr == "Cr" && d.LedgerID == 7);
            Assert.Equal(202, intSavCrLine.CustomerID);
            Assert.Equal(22, intSavCrLine.MemberID);
            Assert.Equal(9764m, intSavCrLine.Amount);
        }

        [Fact]
        public async Task PrematureClose_CrossBranchNomineeSavingAccount_GeneratesBalancedDualIbtVouchers()
        {
            var bizDate = new DateTime(2026, 9, 30);
            using var db = CreateDbContext(nameof(PrematureClose_CrossBranchNomineeSavingAccount_GeneratesBalancedDualIbtVouchers));
            await SeedBaseEnvironmentAsync(db, bizDate);

            // Create an active (unmatured) FD in Branch 1
            db.FdAccounts.Add(new FdAccount
            {
                FdAccountID = 60,
                BranchID = 1,
                CustomerID = 101,
                FdSchemeID = 1,
                AccountNo = "00140100000300",
                ReceiptNo = "900",
                DepositAmount = 50000m,
                InterestRate = 9m,
                OpeningDate = new DateTime(2026, 4, 1),
                MaturityDate = new DateTime(2027, 5, 1),
                MaturityAmount = 54875m,
                Status = "Active",
                NomineeName = "सुनीता अभिजीत कोकाटे",
                NomineeRelation = "पत्नी"
            });
            await db.SaveChangesAsync();

            var controller = new FdAccountsController(db);
            AttachAdmin(controller, bizDate, branchId: 1);

            var preRes = await controller.PrematureClose(60, req: new FdClosureRequest
            {
                ClosureDate = bizDate,
                PaymentMode = "Transfer",
                SavingAccountID = 3, // Nominee's Saving Account in Branch 2!
                ThirdPartyTransferReason = "वारसदार / मयत दावा परतावा (Nominee / Legal Heir Claim)",
                IsManualAmountOverride = true,
                CustomAccruedInterest = 1500m,
                ManualOverrideReason = "मयत दावा सेटलमेंट",
                InterestDebitMode = "Split",
                PostedInterestDebitAmount = 0m,
                ExpenseInterestDebitAmount = 1500m
            });

            Assert.IsType<OkObjectResult>(preRes);

            var crossBranchSav = await db.SavingAccountMasters.FindAsync(3);
            Assert.Equal(3500m + 51500m, crossBranchSav!.CurrentBalance);

            // Verify Dual-Voucher IBT pair across Branch 1 (FD Home) & Branch 2 (Nominee Saving Branch)
            var vouchers = await db.Vouchers.Include(v => v.VoucherDetails).ToListAsync();
            Assert.Equal(2, vouchers.Count);

            var homeVch = vouchers.Single(v => v.BranchID == 1);
            var counterVch = vouchers.Single(v => v.BranchID == 2);
            Assert.True(homeVch.IsIbtVoucher);
            Assert.True(counterVch.IsIbtVoucher);

            Assert.Equal(
                homeVch.VoucherDetails.Where(d => d.DrCr == "Dr").Sum(d => d.Amount),
                homeVch.VoucherDetails.Where(d => d.DrCr == "Cr").Sum(d => d.Amount));
            Assert.Equal(
                counterVch.VoucherDetails.Where(d => d.DrCr == "Dr").Sum(d => d.Amount),
                counterVch.VoucherDetails.Where(d => d.DrCr == "Cr").Sum(d => d.Amount));

            var savCrLine = counterVch.VoucherDetails.Single(d => d.DrCr == "Cr" && d.LedgerID == 7);
            Assert.Equal(202, savCrLine.CustomerID);
            Assert.Equal(51500m, savCrLine.Amount);

            var savTx = await db.SavingTransactions.SingleAsync(t => t.SavingAccountID == 3);
            Assert.Equal(2, savTx.BranchID);
            Assert.Equal(counterVch.VoucherNo, savTx.VoucherNo);
        }
    }
}
