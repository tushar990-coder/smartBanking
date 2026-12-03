using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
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
    public class ShareOpeningBalanceHardeningTests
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
            db.AccountGroups.Add(new AccountGroup { GroupID = 1, GroupName = "भाग भांडवल", NatureOfGroup = "Liabilities" });
            db.Ledgers.Add(new Ledger
            {
                LedgerID = 601,
                LedgerCode = "601",
                LedgerName = "सभासद भाग भांडवल",
                AccountType = "Share Capital",
                GroupID = 1,
                IsActive = true
            });
            db.ShareSchemes.Add(new ShareScheme
            {
                ShareSchemeId = 1,
                BranchID = 1,
                SchemeCode = "SH-25",
                SchemeName = "नियमित भाग भांडवल (₹25)",
                MemberType = "Regular",
                ShareFaceValue = 25m,
                ShareCapitalLedgerID = 601,
                IsActive = true
            });
            await db.SaveChangesAsync();
        }

        [Fact]
        public async Task GetOpeningBalances_ExcludesPostCutoffActiveCertificates_ReturnsOnlyTrueOpeningBalance()
        {
            using var db = CreateDbContext(nameof(GetOpeningBalances_ExcludesPostCutoffActiveCertificates_ReturnsOnlyTrueOpeningBalance));
            await SeedBaseAsync(db);

            // Replicate Bambavade Urban MEM0054: ₹6,700 (268 shares @ ₹25) on 31/03 + ₹2,500 (100 shares @ ₹25) bought on 10/04
            db.Customers.Add(new Customer { CustomerID = 43, BranchID = 1, CIFNo = "CIF000043", FirstName = "सविता", LastName = "उगळे" });
            db.Members.Add(new Member { MemberID = 54, CustomerID = 43, BranchID = 1, MemberCode = "MEM0054", LegacyMemberNo = "43", MembershipType = "Regular", Status = "Active" });
            db.ShareAccounts.Add(new ShareAccount
            {
                ShareAccountId = 1,
                AccountNo = "SA-0054",
                MemberId = 54,
                CustomerID = 43,
                OpeningDate = new DateTime(2026, 3, 31),
                TotalShareCount = 368,
                TotalShareAmount = 9200m,
                Status = "Active",
                Certificates = new List<ShareCertificate>
                {
                    new ShareCertificate
                    {
                        CertificateId = 1, CertificateNo = "OB-0054", IssueDate = new DateTime(2026, 3, 31),
                        FromShareNo = 1, ToShareNo = 268, NumberOfShares = 268, FaceValue = 25m, Status = "OpeningBalance", CustomerID = 43
                    },
                    new ShareCertificate
                    {
                        CertificateId = 2, CertificateNo = "CERT-2026-00010", IssueDate = new DateTime(2026, 4, 10),
                        FromShareNo = 5001, ToShareNo = 5100, NumberOfShares = 100, FaceValue = 25m, Status = "Active", CustomerID = 43
                    }
                },
                Transactions = new List<ShareTransaction>
                {
                    new ShareTransaction { CustomerID = 43, TransactionDate = new DateTime(2026, 3, 31), TransactionType = "OpeningBalance", NumberOfShares = 268, Amount = 6700m },
                    new ShareTransaction { CustomerID = 43, TransactionDate = new DateTime(2026, 4, 10), TransactionType = "Allotment", NumberOfShares = 100, Amount = 2500m }
                }
            });
            await db.SaveChangesAsync();

            var ctrl = new ShareAccountsController(db, null!) { ControllerContext = CreateAuthContext() };
            var res = await ctrl.GetOpeningBalances();
            var ok = Assert.IsType<OkObjectResult>(res);
            using var doc = JsonDocument.Parse(JsonSerializer.Serialize(ok.Value));

            // RC-4: Must return ONLY the 31/03 OpeningBalance row (₹6,700) — NEVER the 10/04 Active certificate (₹2,500)!
            Assert.Equal(1, doc.RootElement.GetArrayLength());
            Assert.Equal("OB-0054", doc.RootElement[0].GetProperty("CertificateNo").GetString());
            Assert.Equal(6700m, doc.RootElement[0].GetProperty("ShareAmount").GetDecimal());
        }

        [Fact]
        public async Task UpdateOpeningBalance_RejectsPostCutoffActiveCertificate_AndNeverCorruptsMemberOb()
        {
            using var db = CreateDbContext(nameof(UpdateOpeningBalance_RejectsPostCutoffActiveCertificate_AndNeverCorruptsMemberOb));
            await SeedBaseAsync(db);

            db.Customers.Add(new Customer { CustomerID = 43, BranchID = 1, CIFNo = "CIF000043", FirstName = "सविता", LastName = "उगळे" });
            db.Members.Add(new Member { MemberID = 54, CustomerID = 43, BranchID = 1, MemberCode = "MEM0054", LegacyMemberNo = "43", MembershipType = "Regular", Status = "Active" });
            db.ShareAccounts.Add(new ShareAccount
            {
                ShareAccountId = 1,
                AccountNo = "SA-0054",
                MemberId = 54,
                CustomerID = 43,
                OpeningDate = new DateTime(2026, 3, 31),
                TotalShareCount = 368,
                TotalShareAmount = 9200m,
                Status = "Active",
                Certificates = new List<ShareCertificate>
                {
                    new ShareCertificate
                    {
                        CertificateId = 1, CertificateNo = "OB-0054", IssueDate = new DateTime(2026, 3, 31),
                        FromShareNo = 1, ToShareNo = 268, NumberOfShares = 268, FaceValue = 25m, Status = "OpeningBalance", CustomerID = 43
                    },
                    new ShareCertificate
                    {
                        CertificateId = 2, CertificateNo = "CERT-POST-01", IssueDate = new DateTime(2026, 4, 15),
                        FromShareNo = 5001, ToShareNo = 5100, NumberOfShares = 100, FaceValue = 25m, Status = "Active", CustomerID = 43
                    }
                },
                Transactions = new List<ShareTransaction>
                {
                    new ShareTransaction { CustomerID = 43, TransactionDate = new DateTime(2026, 3, 31), TransactionType = "OpeningBalance", NumberOfShares = 268, Amount = 6700m },
                    new ShareTransaction { CustomerID = 43, TransactionDate = new DateTime(2026, 4, 15), TransactionType = "Allotment", NumberOfShares = 100, Amount = 2500m }
                }
            });
            await db.SaveChangesAsync();

            var ctrl = new ShareAccountsController(db, null!) { ControllerContext = CreateAuthContext() };
            var res = await ctrl.UpdateOpeningBalance(1, new ShareAccountsController.ShareOpeningBalanceRequest
            {
                CertificateId = 2, // Post-cutoff Active certificate!
                MemberId = 54,
                CustomerId = 43,
                OpeningDate = new DateTime(2026, 3, 31),
                ShareQuantity = 100,
                FaceValue = 25m,
                LedgerId = 601
            });

            // RC-6: Must reject editing a post-cutoff Active cert via OpeningBalance endpoint!
            Assert.IsType<BadRequestObjectResult>(res);

            var postCert = await db.ShareCertificates.FindAsync(2);
            Assert.Equal("Active", postCert!.Status);
        }

        [Fact]
        public async Task BulkOpeningBalance_PreservesPostCutoffShares_AndNeverOverwritesActiveCert()
        {
            using var db = CreateDbContext(nameof(BulkOpeningBalance_PreservesPostCutoffShares_AndNeverOverwritesActiveCert));
            await SeedBaseAsync(db);

            // Legacy imported account (NO OpeningBalance txn/cert yet) + post-01/04 Active Allotment of ₹2,500
            db.Customers.Add(new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF000001", FirstName = "अल्फाज", LastName = "मुल्ला" });
            db.Members.Add(new Member { MemberID = 1, CustomerID = 1, BranchID = 1, MemberCode = "MEM0118", LegacyMemberNo = "107", MembershipType = "Regular", Status = "Active" });
            db.ShareAccounts.Add(new ShareAccount
            {
                ShareAccountId = 1,
                AccountNo = "SA-107",
                MemberId = 1,
                CustomerID = 1,
                OpeningDate = new DateTime(2026, 3, 31),
                TotalShareCount = 548,
                TotalShareAmount = 13700m,
                Status = "Active",
                Certificates = new List<ShareCertificate>
                {
                    new ShareCertificate
                    {
                        CertificateId = 10, CertificateNo = "CERT-POST-107", IssueDate = new DateTime(2026, 4, 20),
                        FromShareNo = 9001, ToShareNo = 9180, NumberOfShares = 180, FaceValue = 25m, Status = "Active", CustomerID = 1
                    }
                },
                Transactions = new List<ShareTransaction>
                {
                    new ShareTransaction { CustomerID = 1, TransactionDate = new DateTime(2026, 4, 20), TransactionType = "Allotment", NumberOfShares = 180, Amount = 4500m }
                }
            });
            await db.SaveChangesAsync();

            var ctrl = new ShareAccountsController(db, null!) { ControllerContext = CreateAuthContext() };
            var res = await ctrl.CreateBulkOpeningBalance(new ShareAccountsController.BulkShareOpeningBalanceRequest
            {
                DefaultLedgerId = 601,
                Records = new List<ShareAccountsController.ShareOpeningBalanceRequest>
                {
                    new ShareAccountsController.ShareOpeningBalanceRequest
                    {
                        MemberId = 1,
                        CustomerId = 1,
                        OpeningDate = new DateTime(2026, 3, 31),
                        ShareQuantity = 368, // ₹9,200 true 31/03 OB
                        FaceValue = 25m,
                        CertificateNo = "OB-107",
                        LedgerId = 601
                    }
                }
            });
            Assert.IsType<OkObjectResult>(res);

            var acc = await db.ShareAccounts.Include(a => a.Certificates).FirstAsync(a => a.ShareAccountId == 1);
            // RC-5: Live total preserves OB (368) + post-01/04 (180) = 548 shares / ₹13,700
            Assert.Equal(548, acc.TotalShareCount);
            Assert.Equal(13700m, acc.TotalShareAmount);

            // Post-01/04 Active cert was NOT hijacked into OpeningBalance; new OB cert was created cleanly!
            var postCert = acc.Certificates!.Single(c => c.CertificateId == 10);
            Assert.Equal("Active", postCert.Status);
            Assert.Equal(180, postCert.NumberOfShares);

            var obCert = acc.Certificates!.Single(c => c.Status == "OpeningBalance");
            Assert.Equal(368, obCert.NumberOfShares);

            // MemberOpeningBalances strictly reflects ₹9,200 (NEVER ₹13,700!)
            var mob = await db.MemberOpeningBalances.SingleAsync(m => m.MemberID == 1 && m.LedgerID == 601);
            Assert.Equal(9200m, mob.Amount);
        }

        [Fact]
        public async Task LegacyDataImportAccount_WithPostCutoffAllotment_Preserves31MarObInQueryHelperAndSync()
        {
            using var db = CreateDbContext(nameof(LegacyDataImportAccount_WithPostCutoffAllotment_Preserves31MarObInQueryHelperAndSync));
            await SeedBaseAsync(db);

            // Member 1: Legacy DataImportController account WITHOUT OpeningBalance txn/cert, opened 31/03 (₹6,700),
            // then got post-01/04 Allotment (+₹2,500) => live TotalShareAmount = ₹9,200, and corrupted MOB = ₹9,200
            db.Customers.Add(new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF000043", FirstName = "सविता", LastName = "उगळे" });
            db.Members.Add(new Member { MemberID = 1, CustomerID = 1, BranchID = 1, MemberCode = "MEM0054", LegacyMemberNo = "43", MembershipType = "Regular", Status = "Active" });
            db.ShareAccounts.Add(new ShareAccount
            {
                ShareAccountId = 1,
                AccountNo = "SHR-0054",
                MemberId = 1,
                CustomerID = 1,
                OpeningDate = new DateTime(2026, 3, 31),
                TotalShareCount = 368,
                TotalShareAmount = 9200m,
                Status = "Active",
                Transactions = new List<ShareTransaction>
                {
                    new ShareTransaction { CustomerID = 1, TransactionDate = new DateTime(2026, 4, 12), TransactionType = "Allotment", NumberOfShares = 100, Amount = 2500m }
                }
            });
            db.MemberOpeningBalances.Add(new MemberOpeningBalance
            {
                MemberID = 1, CustomerID = 1, BranchID = 1, LedgerID = 601, Amount = 9200m, BalanceType = "Cr"
            });
            await db.SaveChangesAsync();

            // 1. ShareOpeningQueryHelper must reconstruct ₹6,700 (NOT drop to ₹0!)
            var snaps = await ShareOpeningQueryHelper.GetSnapshotsAsync(
                db, branchId: 1,
                effectiveCutoffDate: new DateTime(2026, 3, 31),
                initialCutoffDate: new DateTime(2026, 3, 31),
                useAsOfSnapshot: false);
            var snap = Assert.Single(snaps);
            Assert.Equal(268, snap.OpeningShareCount);
            Assert.Equal(6700m, snap.OpeningShareAmount);

            // 2. SyncImportedBalances must heal MOB from ₹9,200 -> ₹6,700 (NOT delete MOB!) while keeping live ShareAccount at ₹9,200!
            var ctrl = new ShareAccountsController(db, null!) { ControllerContext = CreateAuthContext() };
            var syncRes = await ctrl.SyncImportedBalances(new ShareAccountsController.SyncShareBalancesRequest { LedgerId = 601 });
            Assert.IsType<OkObjectResult>(syncRes);

            var healedMob = await db.MemberOpeningBalances.SingleAsync(m => m.MemberID == 1 && m.LedgerID == 601);
            Assert.Equal(6700m, healedMob.Amount);

            var liveAcc = await db.ShareAccounts.SingleAsync(a => a.ShareAccountId == 1);
            Assert.Equal(9200m, liveAcc.TotalShareAmount);
            Assert.Equal(368, liveAcc.TotalShareCount);

            // 3. DataImportController now creates OpeningBalance ShareCertificate & ShareTransaction on import
            db.Customers.Add(new Customer { CustomerID = 2, BranchID = 1, CIFNo = "CIF000099", FirstName = "नवीन", LastName = "इम्पोर्ट" });
            db.Members.Add(new Member { MemberID = 2, CustomerID = 2, BranchID = 1, MemberCode = "MEM0099", LegacyMemberNo = "99", MembershipType = "Regular", Status = "Active" });
            await db.SaveChangesAsync();

            var importCtrl = new DataImportController(db) { ControllerContext = CreateAuthContext() };
            var importRes = await importCtrl.ImportShareAccounts(new List<DataImportController.ShareAccountImportDto>
            {
                new DataImportController.ShareAccountImportDto
                {
                    MemberCode = "MEM0099",
                    TotalShareCount = 40,
                    TotalShareAmount = 1000m,
                    OpeningDate = new DateTime(2026, 3, 31)
                }
            }, branchId: 1, ledgerId: 601);
            Assert.IsType<OkObjectResult>(importRes);

            var importedAcc = await db.ShareAccounts
                .Include(a => a.Certificates)
                .Include(a => a.Transactions)
                .SingleAsync(a => a.MemberId == 2);
            Assert.Contains(importedAcc.Certificates!, c => c.Status == "OpeningBalance" && c.NumberOfShares == 40);
            Assert.Contains(importedAcc.Transactions!, t => t.TransactionType == "OpeningBalance" && t.Amount == 1000m);
        }

        [Fact]
        public async Task GetMemberBalances_AsOf31Mar_NeverDeletesMemberOb_WhenSharesWithdrawnAfterCutoff()
        {
            using var db = CreateDbContext(nameof(GetMemberBalances_AsOf31Mar_NeverDeletesMemberOb_WhenSharesWithdrawnAfterCutoff));
            await SeedBaseAsync(db);

            // Member had ₹5,000 on 31/03/2026, later withdrew all shares on 15/05/2026 (live TotalShareCount == 0)
            db.Customers.Add(new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF000010", FirstName = "माजी", LastName = "सभासद" });
            db.Members.Add(new Member { MemberID = 1, CustomerID = 1, BranchID = 1, MemberCode = "MEM0010", LegacyMemberNo = "10", MembershipType = "Regular", Status = "Inactive" });
            db.ShareAccounts.Add(new ShareAccount
            {
                ShareAccountId = 1,
                AccountNo = "SA-10",
                MemberId = 1,
                CustomerID = 1,
                OpeningDate = new DateTime(2026, 3, 31),
                TotalShareCount = 0,
                TotalShareAmount = 0m,
                Status = "Closed"
            });
            db.MemberOpeningBalances.Add(new MemberOpeningBalance
            {
                MemberID = 1, CustomerID = 1, BranchID = 1, LedgerID = 601, Amount = 5000m, BalanceType = "Cr"
            });
            await db.SaveChangesAsync();

            using var cache = new MemoryCache(new MemoryCacheOptions());
            var ctrl = new ReportsController(db, cache) { ControllerContext = CreateAuthContext() };
            var res = await ctrl.GetMemberBalances(ledgerId: 601, asOfDate: new DateTime(2026, 3, 31), branchId: 1);
            var ok = Assert.IsType<OkObjectResult>(res.Result);
            var list = Assert.IsAssignableFrom<IEnumerable<MemberBalanceReportDto>>(ok.Value).ToList();

            // RC-8: Must still show ₹5,000 as of 31/03/2026 AND must NEVER delete the MemberOpeningBalance row!
            var row = Assert.Single(list);
            Assert.Equal(5000m, row.Balance);
            Assert.Equal(1, await db.MemberOpeningBalances.CountAsync(m => m.MemberID == 1 && m.LedgerID == 601));
        }

        [Fact]
        public async Task GetOpeningBalances_PreservesOriginalOpeningAmount_WhenPostCutoffWithdrawalReducedCertShares()
        {
            using var db = CreateDbContext(nameof(GetOpeningBalances_PreservesOriginalOpeningAmount_WhenPostCutoffWithdrawalReducedCertShares));
            await SeedBaseAsync(db);

            // Exact Bambavade Urban MEM0138 state after v2.6.66 heal:
            // CERT-0127 originally had 2325 shares @ ₹1, reduced to 500 by 13/04 Share Withdrawal of 1825,
            // while OpeningBalance ShareTransaction holds original 2325 shares / ₹2325.
            db.Customers.Add(new Customer { CustomerID = 127, BranchID = 1, CIFNo = "CIF000127", FirstName = "निर्मला", LastName = "सुतार" });
            db.Members.Add(new Member { MemberID = 138, CustomerID = 127, BranchID = 1, MemberCode = "MEM0138", LegacyMemberNo = "127", MembershipType = "Regular", Status = "Active" });
            db.ShareAccounts.Add(new ShareAccount
            {
                ShareAccountId = 127,
                AccountNo = "SA-0127",
                MemberId = 138,
                CustomerID = 127,
                OpeningDate = new DateTime(2026, 3, 31),
                TotalShareCount = 500,
                TotalShareAmount = 500m,
                Status = "Active",
                Certificates = new List<ShareCertificate>
                {
                    new ShareCertificate
                    {
                        CertificateId = 127, CertificateNo = "CERT-0127", IssueDate = DateTime.MinValue,
                        FromShareNo = 893266, ToShareNo = 895590, NumberOfShares = 500, FaceValue = 1m, Status = "OpeningBalance", CustomerID = 127
                    },
                    new ShareCertificate
                    {
                        CertificateId = 678, CertificateNo = "CERT-2026-00678", IssueDate = new DateTime(2026, 4, 13),
                        FromShareNo = 2016539, ToShareNo = 2018363, NumberOfShares = 1825, FaceValue = 1m, Status = "Cancelled", CustomerID = 127
                    }
                },
                Transactions = new List<ShareTransaction>
                {
                    new ShareTransaction { CustomerID = 127, TransactionDate = new DateTime(2026, 3, 31), TransactionType = "OpeningBalance", NumberOfShares = 2325, Amount = 2325m },
                    new ShareTransaction { CustomerID = 127, TransactionDate = new DateTime(2026, 4, 13), TransactionType = "Withdrawal", NumberOfShares = 1825, Amount = 1825m }
                }
            });
            await db.SaveChangesAsync();

            var ctrl = new ShareAccountsController(db, null!) { ControllerContext = CreateAuthContext() };
            var res = await ctrl.GetOpeningBalances();
            var ok = Assert.IsType<OkObjectResult>(res);
            using var doc = JsonDocument.Parse(JsonSerializer.Serialize(ok.Value));

            Assert.Equal(1, doc.RootElement.GetArrayLength());
            Assert.Equal(2325, doc.RootElement[0].GetProperty("ShareQuantity").GetInt32());
            Assert.Equal(2325m, doc.RootElement[0].GetProperty("ShareAmount").GetDecimal());
        }
    }
}
