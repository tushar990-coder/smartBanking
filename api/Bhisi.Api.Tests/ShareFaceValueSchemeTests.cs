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
    }
}
