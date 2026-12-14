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
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Caching.Memory;
using Xunit;

namespace Bhisi.Api.Tests
{
    public class ShareFaceValueSchemeTests
    {
        private static AppDbContext CreateDbContext(string dbName)
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase(databaseName: dbName)
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static ControllerContext CreateAuthContext()
        {
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.NameIdentifier, "1"),
                new Claim(ClaimTypes.Name, "admin"),
                new Claim("UserID", "1"),
                new Claim(ClaimTypes.Role, "Admin"),
                new Claim("BranchID", "1"),
                new Claim("DefaultBranchID", "1"),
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

        private static async Task SeedBaseAsync(AppDbContext db)
        {
            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा" });
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-2027",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true
            });
            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "भाग भांडवल", NatureOfGroup = "Liabilities" },
                new AccountGroup { GroupID = 2, GroupName = "रोख व बँक", NatureOfGroup = "Assets" },
                new AccountGroup { GroupID = 3, GroupName = "उत्पन्न", NatureOfGroup = "Income" },
                new AccountGroup { GroupID = 4, GroupName = "कर्ज खाती", NatureOfGroup = "Assets" }
            );
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 47, LedgerCode = "47", LedgerName = "रोख खाते (Cash)", AccountType = "Cash", GroupID = 2, IsActive = true },
                new Ledger { LedgerID = 601, LedgerCode = "601", LedgerName = "सभासद भाग भांडवल", AccountType = "Share Capital", GroupID = 1, IsActive = true },
                new Ledger { LedgerID = 602, LedgerCode = "602", LedgerName = "सभासद प्रवेश फी", AccountType = "Income", GroupID = 3, IsActive = true },
                new Ledger { LedgerID = 603, LedgerCode = "603", LedgerName = "इमारत निधी", AccountType = "Liabilities", GroupID = 1, IsActive = true },
                new Ledger { LedgerID = 604, LedgerCode = "604", LedgerName = "शेअर हस्तांतरण फी", AccountType = "Income", GroupID = 3, IsActive = true },
                new Ledger { LedgerID = 701, LedgerCode = "701", LedgerName = "वैयक्तिक कर्ज खाते", AccountType = "Loan", GroupID = 4, IsActive = true }
            );
            await db.SaveChangesAsync();
        }

        [Fact]
        public async Task NextShareConfig_ReturnsLatestActiveSchemeRateAndFees_NotHardcoded100()
        {
            using var db = CreateDbContext(nameof(NextShareConfig_ReturnsLatestActiveSchemeRateAndFees_NotHardcoded100));
            await SeedBaseAsync(db);

            db.ShareSchemes.AddRange(
                new ShareScheme
                {
                    ShareSchemeId = 1,
                    BranchID = 1,
                    SchemeCode = "SH-REG-500",
                    SchemeName = "नियमित भाग भांडवल (₹500)",
                    MemberType = "Regular",
                    ShareFaceValue = 500m,
                    MinSharesCount = 2,
                    MaxSharesCount = 200,
                    EntranceFee = 50m,
                    BuildingFund = 100m,
                    ShareTransferFee = 35m,
                    ShareCapitalLedgerID = 601,
                    EntranceFeeLedgerID = 602,
                    BuildingFundLedgerID = 603,
                    ShareTransferFeeLedgerID = 604,
                    IsActive = true
                },
                new ShareScheme
                {
                    ShareSchemeId = 2,
                    BranchID = 1,
                    SchemeCode = "SH-ASSOC-250",
                    SchemeName = "सह-सभासद भाग भांडवल (₹250)",
                    MemberType = "Associate",
                    ShareFaceValue = 250m,
                    MinSharesCount = 1,
                    MaxSharesCount = 50,
                    EntranceFee = 20m,
                    BuildingFund = 0m,
                    ShareTransferFee = 15m,
                    ShareCapitalLedgerID = 601,
                    IsActive = true
                }
            );
            await db.SaveChangesAsync();

            var ctrl = new ShareAccountsController(db, null!) { ControllerContext = CreateAuthContext() };

            // 1. Default query for Regular scheme returns ₹500 + all scheme rules
            var regularRes = await ctrl.GetNextShareConfig(shareSchemeId: null, memberType: "Regular");
            var okRegular = Assert.IsType<OkObjectResult>(regularRes);
            using var docReg = JsonDocument.Parse(JsonSerializer.Serialize(okRegular.Value));
            Assert.Equal(500m, docReg.RootElement.GetProperty("faceValue").GetDecimal());
            Assert.Equal(50m, docReg.RootElement.GetProperty("entranceFee").GetDecimal());
            Assert.Equal(100m, docReg.RootElement.GetProperty("buildingFund").GetDecimal());
            Assert.Equal(35m, docReg.RootElement.GetProperty("shareTransferFee").GetDecimal());
            Assert.Equal(2, docReg.RootElement.GetProperty("minSharesCount").GetInt32());
            Assert.Equal(200, docReg.RootElement.GetProperty("maxSharesCount").GetInt32());

            // 2. Query for Associate scheme returns ₹250
            var assocRes = await ctrl.GetNextShareConfig(shareSchemeId: null, memberType: "Associate");
            var okAssoc = Assert.IsType<OkObjectResult>(assocRes);
            using var docAssoc = JsonDocument.Parse(JsonSerializer.Serialize(okAssoc.Value));
            Assert.Equal(250m, docAssoc.RootElement.GetProperty("faceValue").GetDecimal());
            Assert.Equal(20m, docAssoc.RootElement.GetProperty("entranceFee").GetDecimal());
            Assert.Equal("SH-ASSOC-250", docAssoc.RootElement.GetProperty("schemeCode").GetString());
        }

        [Fact]
        public async Task PostMember_UsesSelectedShareSchemeFaceValue_WhenNotProvided()
        {
            using var db = CreateDbContext(nameof(PostMember_UsesSelectedShareSchemeFaceValue_WhenNotProvided));
            await SeedBaseAsync(db);

            db.ShareSchemes.Add(new ShareScheme
            {
                ShareSchemeId = 10,
                BranchID = 1,
                SchemeCode = "SH-500",
                SchemeName = "भाग भांडवल ₹500",
                MemberType = "Regular",
                ShareFaceValue = 500m,
                MinSharesCount = 1,
                MaxSharesCount = 500,
                EntranceFee = 25m,
                BuildingFund = 50m,
                ShareCapitalLedgerID = 601,
                EntranceFeeLedgerID = 602,
                BuildingFundLedgerID = 603,
                IsActive = true
            });
            db.Customers.Add(new Customer
            {
                CustomerID = 1,
                BranchID = 1,
                CIFNo = "CIF0001",
                FirstName = "राजेश",
                LastName = "पाटील",
                MobileNo = "9876543210"
            });
            await db.SaveChangesAsync();

            var ctrl = new MembersController(db) { ControllerContext = CreateAuthContext() };
            var dto = new MemberRequestDto
            {
                BranchID = 1,
                CustomerID = 1,
                MemberCode = "MEM0001",
                MembershipType = "Regular",
                FirstName = "राजेश",
                LastName = "पाटील",
                MobileNo = "9876543210",
                ShareSchemeId = 10,
                NumberOfShares = 5,
                ShareFaceValue = 0m, // Intentionally omitted / 0 -> backend must resolve ₹500 from ShareScheme!
                AdmissionFee = 25m,
                BuildingFund = 50m,
                PaymentMode = "Cash",
                JoiningDate = new DateTime(2026, 4, 10),
                AllotmentDate = new DateTime(2026, 4, 10)
            };

            var actionRes = await ctrl.PostMember(dto);
            Assert.IsType<CreatedAtActionResult>(actionRes.Result);

            var shareAcc = await db.ShareAccounts.Include(s => s.Certificates).FirstOrDefaultAsync();
            Assert.NotNull(shareAcc);
            Assert.Equal(5, shareAcc!.TotalShareCount);
            Assert.Equal(2500m, shareAcc.TotalShareAmount);

            var cert = shareAcc.Certificates!.Single();
            Assert.Equal(500m, cert.FaceValue);
            Assert.Equal(5, cert.NumberOfShares);
        }

        [Fact]
        public async Task LoanDisbursement_ShareDeduction_ComputesSharesUsingActiveSchemeFaceValue()
        {
            using var db = CreateDbContext(nameof(LoanDisbursement_ShareDeduction_ComputesSharesUsingActiveSchemeFaceValue));
            await SeedBaseAsync(db);

            db.ShareSchemes.Add(new ShareScheme
            {
                ShareSchemeId = 1,
                BranchID = 1,
                SchemeCode = "SH-500",
                SchemeName = "नियमित शेअर्स ₹500",
                MemberType = "Regular",
                ShareFaceValue = 500m,
                ShareCapitalLedgerID = 601,
                IsActive = true
            });
            db.Customers.Add(new Customer
            {
                CustomerID = 1,
                BranchID = 1,
                CIFNo = "CIF0010",
                FirstName = "सुनील",
                LastName = "जाधव",
                MobileNo = "9822001122"
            });
            db.Members.Add(new Member
            {
                MemberID = 1,
                CustomerID = 1,
                BranchID = 1,
                MemberCode = "MEM0010",
                MembershipType = "Regular",
                Status = "Active"
            });
            db.LoanRates.Add(new LoanRate
            {
                LoanRateID = 1,
                LoanType = "वैयक्तिक कर्ज",
                InterestRate = 12m,
                DurationMonths = 60,
                LoanLedgerID = 701,
                IsActive = true
            });
            db.LoanAccounts.Add(new LoanAccount
            {
                LoanAccountID = 1,
                BranchID = 1,
                CustomerID = 1,
                MemberID = 1,
                LoanRateID = 1,
                LoanAccountNo = "LN-0001",
                SanctionedAmount = 50000m,
                PrincipalBalance = 0m,
                InterestRate = 12m,
                Status = "Active"
            });
            await db.SaveChangesAsync();

            var ctrl = new LoanDisbursementsController(db) { ControllerContext = CreateAuthContext() };
            var disbursement = new LoanDisbursement
            {
                BranchID = 1,
                LoanAccountID = 1,
                DisbursementDate = new DateTime(2026, 4, 15),
                SanctionedAmount = 50000m,
                DisbursementAmount = 50000m,
                ShareDeduction = 2500m,
                NetAmountPaid = 47500m,
                PaymentMode = "Cash",
                Deductions = new List<LoanDisbursementDeduction>
                {
                    new LoanDisbursementDeduction
                    {
                        LedgerID = 601,
                        Amount = 2500m
                    }
                }
            };

            var res = await ctrl.PostLoanDisbursement(disbursement);
            Assert.IsType<OkObjectResult>(res.Result);

            var shareAcc = await db.ShareAccounts.Include(s => s.Certificates).FirstOrDefaultAsync(s => s.MemberId == 1);
            Assert.NotNull(shareAcc);
            // ₹2,500 / ₹500 = 5 shares (NOT 25 shares from hardcoded ₹100!)
            Assert.Equal(5, shareAcc!.TotalShareCount);
            Assert.Equal(2500m, shareAcc.TotalShareAmount);

            var cert = shareAcc.Certificates!.Single();
            Assert.Equal(5, cert.NumberOfShares);
            Assert.Equal(500m, cert.FaceValue);
        }

        [Fact]
        public async Task TransferShares_UsesMemberOrSchemeFaceValue_InsteadOfHardcoded100()
        {
            using var db = CreateDbContext(nameof(TransferShares_UsesMemberOrSchemeFaceValue_InsteadOfHardcoded100));
            await SeedBaseAsync(db);

            db.ShareSchemes.Add(new ShareScheme
            {
                ShareSchemeId = 1,
                BranchID = 1,
                SchemeCode = "SH-500",
                SchemeName = "भाग भांडवल ₹500",
                MemberType = "Regular",
                ShareFaceValue = 500m,
                ShareCapitalLedgerID = 601,
                ShareTransferFeeLedgerID = 604,
                ShareTransferFee = 25m,
                IsActive = true
            });
            db.Customers.AddRange(
                new Customer { CustomerID = 1, BranchID = 1, FirstName = "देणारा", LastName = "सभासद" },
                new Customer { CustomerID = 2, BranchID = 1, FirstName = "घेणारा", LastName = "सभासद" }
            );
            db.Members.AddRange(
                new Member { MemberID = 1, CustomerID = 1, BranchID = 1, MemberCode = "MEM001", MembershipType = "Regular", Status = "Active" },
                new Member { MemberID = 2, CustomerID = 2, BranchID = 1, MemberCode = "MEM002", MembershipType = "Regular", Status = "Active" }
            );
            db.ShareAccounts.Add(new ShareAccount
            {
                ShareAccountId = 1,
                AccountNo = "SA-1",
                MemberId = 1,
                CustomerID = 1,
                OpeningDate = new DateTime(2026, 4, 1),
                TotalShareCount = 10,
                TotalShareAmount = 5000m,
                Status = "Active",
                Certificates = new List<ShareCertificate>
                {
                    new ShareCertificate
                    {
                        CertificateId = 1,
                        CertificateNo = "CERT-001",
                        IssueDate = new DateTime(2026, 4, 1),
                        FromShareNo = 1,
                        ToShareNo = 10,
                        NumberOfShares = 10,
                        FaceValue = 500m,
                        Status = "Active"
                    }
                }
            });
            await db.SaveChangesAsync();

            var ctrl = new ShareAccountsController(db, null!) { ControllerContext = CreateAuthContext() };
            var transferRes = await ctrl.TransferShares(new ShareAccountsController.ShareTransferRequest
            {
                FromMemberId = 1,
                FromCustomerId = 1,
                ToMemberId = 2,
                ToCustomerId = 2,
                NumberOfShares = 3,
                FaceValue = null, // Backend must resolve ₹500 from member's certificate / ShareScheme
                BranchId = 1,
                TransferDate = new DateTime(2026, 4, 20),
                FeePaymentMode = "None",
                TransferFee = 0m
            });

            var ok = Assert.IsType<OkObjectResult>(transferRes);
            using var doc = JsonDocument.Parse(JsonSerializer.Serialize(ok.Value));
            Assert.Equal(1500m, doc.RootElement.GetProperty("totalAmount").GetDecimal());

            var fromAcc = await db.ShareAccounts.FirstAsync(a => a.MemberId == 1);
            var toAcc = await db.ShareAccounts.Include(a => a.Certificates).FirstAsync(a => a.MemberId == 2);
            Assert.Equal(7, fromAcc.TotalShareCount);
            Assert.Equal(3500m, fromAcc.TotalShareAmount);
            Assert.Equal(3, toAcc.TotalShareCount);
            Assert.Equal(1500m, toAcc.TotalShareAmount);

            var toCert = toAcc.Certificates!.Single();
            Assert.Equal(500m, toCert.FaceValue);
            Assert.Equal(3, toCert.NumberOfShares);
        }

        [Fact]
        public async Task SharesKhatavani_ComputesShareQuantityUsingEffectiveFaceValue()
        {
            using var db = CreateDbContext(nameof(SharesKhatavani_ComputesShareQuantityUsingEffectiveFaceValue));
            await SeedBaseAsync(db);

            db.ShareSchemes.Add(new ShareScheme
            {
                ShareSchemeId = 1,
                BranchID = 1,
                SchemeCode = "SH-500",
                SchemeName = "भाग भांडवल ₹500",
                MemberType = "Regular",
                ShareFaceValue = 500m,
                ShareCapitalLedgerID = 601,
                IsActive = true
            });
            db.Customers.Add(new Customer { CustomerID = 1, BranchID = 1, FirstName = "अमित", LastName = "कुलकर्णी" });
            db.Members.Add(new Member { MemberID = 1, CustomerID = 1, BranchID = 1, MemberCode = "MEM101", MembershipType = "Regular", Status = "Active" });
            db.ShareAccounts.Add(new ShareAccount
            {
                ShareAccountId = 1,
                AccountNo = "SA-101",
                MemberId = 1,
                CustomerID = 1,
                OpeningDate = new DateTime(2026, 4, 1),
                TotalShareCount = 5,
                TotalShareAmount = 2500m,
                Status = "Active",
                Certificates = new List<ShareCertificate>
                {
                    new ShareCertificate
                    {
                        CertificateId = 1,
                        CertificateNo = "CERT-101",
                        IssueDate = new DateTime(2026, 4, 5),
                        FromShareNo = 1,
                        ToShareNo = 5,
                        NumberOfShares = 5,
                        FaceValue = 500m,
                        Status = "Active"
                    }
                }
            });
            db.Vouchers.Add(new Voucher
            {
                VoucherID = 1,
                BranchID = 1,
                VoucherNo = "RV-001",
                VoucherType = "Receipt",
                VoucherDate = new DateTime(2026, 4, 5),
                TotalAmount = 2500m,
                Narration = "भाग भांडवल जमा",
                Status = "Approved",
                VoucherDetails = new List<VoucherDetail>
                {
                    new VoucherDetail { LedgerID = 47, DrCr = "Dr", Amount = 2500m },
                    new VoucherDetail { LedgerID = 601, DrCr = "Cr", Amount = 2500m, MemberID = 1, CustomerID = 1 }
                }
            });
            await db.SaveChangesAsync();

            using var cache = new MemoryCache(new MemoryCacheOptions());
            var ctrl = new ReportsController(db, cache) { ControllerContext = CreateAuthContext() };
            var res = await ctrl.GetMemberLedgerStatement(
                memberId: 1,
                ledgerId: 601,
                fromDate: new DateTime(2026, 4, 1),
                toDate: new DateTime(2026, 4, 30),
                customerId: 1);

            var ok = Assert.IsType<OkObjectResult>(res);
            using var doc = JsonDocument.Parse(JsonSerializer.Serialize(ok.Value));
            var txns = doc.RootElement.GetProperty("Transactions");
            Assert.Equal(1, txns.GetArrayLength());

            var row = txns[0];
            // ₹2,500 at ₹500 face value => 5 shares credited, balance 5 shares (NOT 25!)
            Assert.Equal(5, row.GetProperty("SharesQuantity").GetInt32());
            Assert.Equal(5, row.GetProperty("BalanceShares").GetInt32());
            Assert.Equal(5, doc.RootElement.GetProperty("TotalCreditShares").GetInt32());
            Assert.Equal(5, doc.RootElement.GetProperty("ClosingShares").GetInt32());
        }

        [Fact]
        public async Task LoanDisbursement_FlexibleMode_FractionalShareDeduction_ZeroGlDrift_AutoSyncProtected_AndReversesCleanly()
        {
            using var db = CreateDbContext(nameof(LoanDisbursement_FlexibleMode_FractionalShareDeduction_ZeroGlDrift_AutoSyncProtected_AndReversesCleanly));
            await SeedBaseAsync(db);

            db.ShareSchemes.Add(new ShareScheme
            {
                ShareSchemeId = 1,
                BranchID = 1,
                SchemeCode = "SH-500-FLEX",
                SchemeName = "नियमित शेअर्स ₹500 (लवचिक)",
                MemberType = "Regular",
                ShareFaceValue = 500m,
                RequireMultipleOfFaceValue = false,
                ShareCapitalLedgerID = 601,
                IsActive = true
            });
            db.Customers.Add(new Customer
            {
                CustomerID = 1,
                BranchID = 1,
                CIFNo = "CIF0100",
                FirstName = "विजय",
                LastName = "देशमुख",
                MobileNo = "9822112233"
            });
            db.Members.Add(new Member
            {
                MemberID = 1,
                CustomerID = 1,
                BranchID = 1,
                MemberCode = "MEM0100",
                MembershipType = "Regular",
                Status = "Active"
            });
            db.LoanRates.Add(new LoanRate
            {
                LoanRateID = 1,
                LoanType = "वैयक्तिक कर्ज",
                InterestRate = 12m,
                DurationMonths = 60,
                LoanLedgerID = 701,
                IsActive = true
            });
            db.LoanAccounts.Add(new LoanAccount
            {
                LoanAccountID = 1,
                BranchID = 1,
                CustomerID = 1,
                MemberID = 1,
                LoanRateID = 1,
                LoanAccountNo = "LN-9900",
                SanctionedAmount = 200000m,
                PrincipalBalance = 0m,
                InterestRate = 12m,
                Status = "Active"
            });
            await db.SaveChangesAsync();

            var loanCtrl = new LoanDisbursementsController(db) { ControllerContext = CreateAuthContext() };
            var disb = new LoanDisbursement
            {
                BranchID = 1,
                LoanAccountID = 1,
                DisbursementDate = new DateTime(2026, 4, 15),
                SanctionedAmount = 200000m,
                DisbursementAmount = 198000m,
                ShareDeduction = 9900m, // 5% of ₹1,98,000 = 19 shares (₹9,500) + ₹400 fractional
                NetAmountPaid = 188100m,
                PaymentMode = "Cash",
                Deductions = new List<LoanDisbursementDeduction>
                {
                    new LoanDisbursementDeduction { LedgerID = 601, Amount = 9900m }
                }
            };

            var postRes = await loanCtrl.PostLoanDisbursement(disb);
            Assert.IsType<OkObjectResult>(postRes.Result);

            // 1. GL Voucher Share Credit == ₹9,900
            var shareGlCredit = await db.VoucherDetails
                .Where(vd => vd.LedgerID == 601 && vd.DrCr == "Cr")
                .SumAsync(vd => vd.Amount);
            Assert.Equal(9900m, shareGlCredit);

            // 2. ShareAccount & ShareTransaction == ₹9,900 (Zero GL Drift), 19 whole shares + 1 certificate
            var shareAcc = await db.ShareAccounts
                .Include(s => s.Certificates)
                .Include(s => s.Transactions)
                .SingleAsync(s => s.MemberId == 1);
            Assert.Equal(19, shareAcc.TotalShareCount);
            Assert.Equal(9900m, shareAcc.TotalShareAmount);
            var cert = Assert.Single(shareAcc.Certificates!);
            Assert.Equal(19, cert.NumberOfShares);
            Assert.Equal(500m, cert.FaceValue);
            var tx = Assert.Single(shareAcc.Transactions!);
            Assert.Equal(19, tx.NumberOfShares);
            Assert.Equal(9900m, tx.Amount);
            Assert.Contains("अपूर्णांक", tx.Narration);

            // 3. GetShareAccount Auto-Sync must NOT overwrite ₹9,900 down to ₹9,500
            var shareCtrl = new ShareAccountsController(db, null!) { ControllerContext = CreateAuthContext() };
            var getRes = await shareCtrl.GetMemberShareAccount(1);
            var okGet = Assert.IsType<OkObjectResult>(getRes);
            using var getDoc = JsonDocument.Parse(JsonSerializer.Serialize(okGet.Value));
            Assert.Equal(19, getDoc.RootElement.GetProperty("TotalShareCount").GetInt32());
            Assert.Equal(9900m, getDoc.RootElement.GetProperty("TotalShareAmount").GetDecimal());

            var reloadedAcc = await db.ShareAccounts.AsNoTracking().SingleAsync(s => s.MemberId == 1);
            Assert.Equal(9900m, reloadedAcc.TotalShareAmount);

            // 4. DELETE reverses exact ₹9,900 and 19 shares cleanly back to 0
            var savedDisb = await db.LoanDisbursements.SingleAsync();
            var delRes = await loanCtrl.DeleteLoanDisbursement(savedDisb.LoanDisbursementID);
            Assert.IsType<NoContentResult>(delRes);

            var afterDelAcc = await db.ShareAccounts.AsNoTracking().SingleAsync(s => s.MemberId == 1);
            Assert.Equal(0, afterDelAcc.TotalShareCount);
            Assert.Equal(0m, afterDelAcc.TotalShareAmount);
            Assert.Empty(await db.ShareCertificates.AsNoTracking().ToListAsync());
            Assert.Empty(await db.ShareTransactions.AsNoTracking().ToListAsync());
        }

        [Fact]
        public async Task LoanDisbursement_FlexibleMode_SubFaceValueShareDeduction_ZeroGlDrift_VisibleInShareholders_AndProtectedFromOrphanCleanup()
        {
            using var db = CreateDbContext(nameof(LoanDisbursement_FlexibleMode_SubFaceValueShareDeduction_ZeroGlDrift_VisibleInShareholders_AndProtectedFromOrphanCleanup));
            await SeedBaseAsync(db);

            db.ShareSchemes.Add(new ShareScheme
            {
                ShareSchemeId = 1,
                BranchID = 1,
                SchemeCode = "SH-500-FLEX",
                SchemeName = "नियमित शेअर्स ₹500",
                MemberType = "Regular",
                ShareFaceValue = 500m,
                RequireMultipleOfFaceValue = false,
                ShareCapitalLedgerID = 601,
                IsActive = true
            });
            db.Customers.Add(new Customer
            {
                CustomerID = 2,
                BranchID = 1,
                CIFNo = "CIF0200",
                FirstName = "गणेश",
                LastName = "शिंदे",
                MobileNo = "9822334455"
            });
            db.LoanRates.Add(new LoanRate
            {
                LoanRateID = 1,
                LoanType = "वैयक्तिक कर्ज",
                InterestRate = 12m,
                DurationMonths = 24,
                LoanLedgerID = 701,
                IsActive = true
            });
            db.LoanAccounts.Add(new LoanAccount
            {
                LoanAccountID = 2,
                BranchID = 1,
                CustomerID = 2,
                MemberID = null,
                LoanRateID = 1,
                LoanAccountNo = "LN-0400",
                SanctionedAmount = 8000m,
                PrincipalBalance = 0m,
                InterestRate = 12m,
                Status = "Active"
            });
            await db.SaveChangesAsync();

            var loanCtrl = new LoanDisbursementsController(db) { ControllerContext = CreateAuthContext() };
            var postRes = await loanCtrl.PostLoanDisbursement(new LoanDisbursement
            {
                BranchID = 1,
                LoanAccountID = 2,
                DisbursementDate = new DateTime(2026, 4, 16),
                SanctionedAmount = 8000m,
                DisbursementAmount = 8000m,
                ShareDeduction = 400m, // < ₹500 face value => 0 whole shares, ₹400 fractional capital
                NetAmountPaid = 7600m,
                PaymentMode = "Cash",
                Deductions = new List<LoanDisbursementDeduction>
                {
                    new LoanDisbursementDeduction { LedgerID = 601, Amount = 400m }
                }
            });
            Assert.IsType<OkObjectResult>(postRes.Result);

            var shareAcc = await db.ShareAccounts.AsNoTracking().SingleAsync();
            Assert.Equal(0, shareAcc.TotalShareCount);
            Assert.Equal(400m, shareAcc.TotalShareAmount);
            Assert.Empty(await db.ShareCertificates.AsNoTracking().ToListAsync());

            // 1. Orphan cleanup must NOT delete the account or wipe MemberCode
            int cleaned = await Helpers.ShareCleanupHelper.PurgeAllOrphanZeroShareRecordsAsync(db);
            Assert.Equal(0, cleaned);
            var memberAfterCleanup = await db.Members.AsNoTracking().SingleAsync();
            Assert.False(string.IsNullOrWhiteSpace(memberAfterCleanup.MemberCode));

            // 2. GetShareAccount & GetShareholders both preserve & list ₹400 fractional member
            var shareCtrl = new ShareAccountsController(db, null!) { ControllerContext = CreateAuthContext() };
            var getAccRes = Assert.IsType<OkObjectResult>(await shareCtrl.GetMemberShareAccount(memberAfterCleanup.MemberID));
            using var accDoc = JsonDocument.Parse(JsonSerializer.Serialize(getAccRes.Value));
            Assert.Equal(400m, accDoc.RootElement.GetProperty("TotalShareAmount").GetDecimal());

            var listRes = Assert.IsType<OkObjectResult>(await shareCtrl.GetShareholders(branchId: 1));
            using var listDoc = JsonDocument.Parse(JsonSerializer.Serialize(listRes.Value));
            Assert.Equal(1, listDoc.RootElement.GetArrayLength());
            Assert.Equal(400m, listDoc.RootElement[0].GetProperty("TotalShareAmount").GetDecimal());

            // 3. Delete disbursement cleanly reverses ₹400 back to 0 without crashing on 0-share cert lookup
            var savedDisb = await db.LoanDisbursements.SingleAsync();
            Assert.IsType<NoContentResult>(await loanCtrl.DeleteLoanDisbursement(savedDisb.LoanDisbursementID));
            var accAfterDel = await db.ShareAccounts.AsNoTracking().SingleAsync();
            Assert.Equal(0m, accAfterDel.TotalShareAmount);
            Assert.Equal(0, accAfterDel.TotalShareCount);
        }

        [Fact]
        public async Task LoanDisbursement_StrictMode_PolicyPersistsViaPut_BlocksNonMultiple_AndAcceptsExactMultiple()
        {
            using var db = CreateDbContext(nameof(LoanDisbursement_StrictMode_PolicyPersistsViaPut_BlocksNonMultiple_AndAcceptsExactMultiple));
            await SeedBaseAsync(db);

            db.ShareSchemes.Add(new ShareScheme
            {
                ShareSchemeId = 1,
                BranchID = 1,
                SchemeCode = "SH-500-STRICT",
                SchemeName = "नियमित शेअर्स ₹500",
                MemberType = "Regular",
                ShareFaceValue = 500m,
                RequireMultipleOfFaceValue = false,
                ShareCapitalLedgerID = 601,
                IsActive = true
            });
            db.Customers.Add(new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF0300", FirstName = "संतोष", LastName = "काळे" });
            db.Members.Add(new Member { MemberID = 1, CustomerID = 1, BranchID = 1, MemberCode = "MEM0300", MembershipType = "Regular", Status = "Active" });
            db.LoanRates.Add(new LoanRate { LoanRateID = 1, LoanType = "वैयक्तिक कर्ज", InterestRate = 12m, DurationMonths = 60, LoanLedgerID = 701, IsActive = true });
            db.LoanAccounts.Add(new LoanAccount
            {
                LoanAccountID = 1,
                BranchID = 1,
                CustomerID = 1,
                MemberID = 1,
                LoanRateID = 1,
                LoanAccountNo = "LN-STRICT-1",
                SanctionedAmount = 200000m,
                PrincipalBalance = 0m,
                InterestRate = 12m,
                Status = "Active"
            });
            await db.SaveChangesAsync();

            // 1. Toggle RequireMultipleOfFaceValue = true via ShareSchemesController.PutShareScheme
            var schemeCtrl = new ShareSchemesController(db) { ControllerContext = CreateAuthContext() };
            var putRes = await schemeCtrl.PutShareScheme(1, new ShareScheme
            {
                ShareSchemeId = 1,
                BranchID = 1,
                SchemeCode = "SH-500-STRICT",
                SchemeName = "नियमित शेअर्स ₹500",
                MemberType = "Regular",
                ShareFaceValue = 500m,
                RequireMultipleOfFaceValue = true,
                ShareCapitalLedgerID = 601,
                IsActive = true
            });
            Assert.IsType<OkObjectResult>(putRes);

            // 2. Verify NextShareConfig exposes requireMultipleOfFaceValue == true
            var shareCtrl = new ShareAccountsController(db, null!) { ControllerContext = CreateAuthContext() };
            var cfgRes = Assert.IsType<OkObjectResult>(await shareCtrl.GetNextShareConfig(memberType: "Regular"));
            using var cfgDoc = JsonDocument.Parse(JsonSerializer.Serialize(cfgRes.Value));
            Assert.True(cfgDoc.RootElement.GetProperty("requireMultipleOfFaceValue").GetBoolean());

            // 3. Non-multiple ₹9,900 MUST return BadRequest
            var loanCtrl = new LoanDisbursementsController(db) { ControllerContext = CreateAuthContext() };
            var badRes = await loanCtrl.PostLoanDisbursement(new LoanDisbursement
            {
                BranchID = 1,
                LoanAccountID = 1,
                DisbursementDate = new DateTime(2026, 4, 18),
                SanctionedAmount = 200000m,
                DisbursementAmount = 198000m,
                ShareDeduction = 9900m,
                NetAmountPaid = 188100m,
                PaymentMode = "Cash",
                Deductions = new List<LoanDisbursementDeduction>
                {
                    new LoanDisbursementDeduction { LedgerID = 601, Amount = 9900m }
                }
            });
            var badReq = Assert.IsType<BadRequestObjectResult>(badRes.Result);
            Assert.Contains("पूर्ण पटीत", badReq.Value?.ToString() ?? string.Empty);

            // 4. Exact multiple ₹10,000 MUST succeed (20 shares, ₹10,000)
            var okRes = await loanCtrl.PostLoanDisbursement(new LoanDisbursement
            {
                BranchID = 1,
                LoanAccountID = 1,
                DisbursementDate = new DateTime(2026, 4, 18),
                SanctionedAmount = 200000m,
                DisbursementAmount = 200000m,
                ShareDeduction = 10000m,
                NetAmountPaid = 190000m,
                PaymentMode = "Cash",
                Deductions = new List<LoanDisbursementDeduction>
                {
                    new LoanDisbursementDeduction { LedgerID = 601, Amount = 10000m }
                }
            });
            Assert.IsType<OkObjectResult>(okRes.Result);

            var shareAcc = await db.ShareAccounts.SingleAsync(s => s.MemberId == 1);
            Assert.Equal(20, shareAcc.TotalShareCount);
            Assert.Equal(10000m, shareAcc.TotalShareAmount);
        }

        [Fact]
        public async Task LoanDisbursement_ExistingMemberAbove10kShares_AcceptsManualShareDeduction_AndUpdatesShareCapitalZeroDrift()
        {
            using var db = CreateDbContext(nameof(LoanDisbursement_ExistingMemberAbove10kShares_AcceptsManualShareDeduction_AndUpdatesShareCapitalZeroDrift));
            await SeedBaseAsync(db);

            db.ShareSchemes.Add(new ShareScheme
            {
                ShareSchemeId = 1,
                BranchID = 1,
                SchemeCode = "SH-REG-500",
                SchemeName = "नियमित भाग भांडवल (₹500)",
                MemberType = "Regular",
                ShareFaceValue = 500m,
                RequireMultipleOfFaceValue = false,
                ShareCapitalLedgerID = 601,
                IsActive = true
            });
            db.LoanRates.Add(new LoanRate
            {
                LoanRateID = 1,
                LoanCode = "LN01",
                LoanType = "वैयक्तिक कर्ज",
                InterestRate = 12m,
                LoanLedgerID = 701,
                IsActive = true
            });
            db.Customers.Add(new Customer
            {
                CustomerID = 1,
                BranchID = 1,
                CIFNo = "CIF001",
                FirstName = "सुनील",
                LastName = "पाटील",
                Status = "Active"
            });
            db.Members.Add(new Member
            {
                MemberID = 1,
                CustomerID = 1,
                BranchID = 1,
                MemberCode = "MEM001",
                MembershipType = "Regular",
                Status = "Active"
            });
            // Member ALREADY has ₹12,000 share capital (24 shares @ ₹500 — above ₹10,000 auto cap)
            db.ShareAccounts.Add(new ShareAccount
            {
                ShareAccountId = 1,
                CustomerID = 1,
                MemberId = 1,
                TotalShareCount = 24,
                TotalShareAmount = 12000m,
                Status = "Active"
            });
            db.LoanAccounts.Add(new LoanAccount
            {
                LoanAccountID = 1,
                BranchID = 1,
                CustomerID = 1,
                MemberID = 1,
                LoanRateID = 1,
                LoanAccountNo = "00120100000001",
                OpeningDate = new DateTime(2026, 4, 18),
                SanctionedAmount = 100000m,
                PrincipalBalance = 0m,
                Status = "Active"
            });
            await db.SaveChangesAsync();

            // 1. Verify NextShareConfig exposes shareCapitalLedgerID == 601
            var shareCtrl = new ShareAccountsController(db, null!) { ControllerContext = CreateAuthContext() };
            var cfgRes = Assert.IsType<OkObjectResult>(await shareCtrl.GetNextShareConfig(memberType: "Regular"));
            using var cfgDoc = JsonDocument.Parse(JsonSerializer.Serialize(cfgRes.Value));
            Assert.Equal(601, cfgDoc.RootElement.GetProperty("shareCapitalLedgerID").GetInt32());

            // 2. Post LoanDisbursement with manual ₹5,000 share deduction on top of existing ₹12,000
            var loanCtrl = new LoanDisbursementsController(db) { ControllerContext = CreateAuthContext() };
            var postRes = await loanCtrl.PostLoanDisbursement(new LoanDisbursement
            {
                BranchID = 1,
                LoanAccountID = 1,
                DisbursementDate = new DateTime(2026, 4, 18),
                SanctionedAmount = 100000m,
                DisbursementAmount = 100000m,
                ShareDeduction = 0m, // Deliberately 0 to verify backend derives ShareDeduction from Deductions list!
                NetAmountPaid = 95000m,
                PaymentMode = "Cash",
                Deductions = new List<LoanDisbursementDeduction>
                {
                    new LoanDisbursementDeduction { LedgerID = 601, Amount = 5000m }
                }
            });
            Assert.IsType<OkObjectResult>(postRes.Result);
            var savedDisb = await db.LoanDisbursements.SingleAsync();
            Assert.Equal(5000m, savedDisb.ShareDeduction);
            Assert.Equal(95000m, savedDisb.NetAmountPaid);

            // 3. Verify ShareAccount updated to ₹17,000 (34 shares) and Voucher credited Share Capital by ₹5,000
            var updatedShareAcc = await db.ShareAccounts.SingleAsync(s => s.MemberId == 1);
            Assert.Equal(34, updatedShareAcc.TotalShareCount);
            Assert.Equal(17000m, updatedShareAcc.TotalShareAmount);

            var shareCredit = await db.VoucherDetails
                .Where(vd => vd.VoucherID == savedDisb.VoucherID && vd.LedgerID == 601 && vd.DrCr == "Cr")
                .SumAsync(vd => vd.Amount);
            Assert.Equal(5000m, shareCredit);
        }
    }
}
