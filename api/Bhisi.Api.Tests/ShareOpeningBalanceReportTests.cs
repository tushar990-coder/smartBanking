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
using Xunit;

namespace Bhisi.Api.Tests
{
    public class ShareOpeningBalanceReportTests
    {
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
                new Claim(ClaimTypes.Name, "admin"),
                new Claim("UserID", "1"),
                new Claim(ClaimTypes.Role, "Admin"),
                new Claim("BranchID", "1"),
                new Claim("DefaultBranchID", "1"),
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

        private static async Task SeedBaseAsync(AppDbContext db)
        {
            db.Branches.AddRange(
                new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा" },
                new Branch { BranchID = 2, BranchCode = "002", BranchName = "शाखा २" }
            );
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-2027",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true
            });
            db.AccountGroups.Add(new AccountGroup { GroupID = 1, GroupName = "भाग भांडवल", NatureOfGroup = "Liabilities" });
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 601, LedgerCode = "601", LedgerName = "सभासद भाग भांडवल", AccountType = "Share Capital", GroupID = 1, IsActive = true },
                new Ledger { LedgerID = 602, LedgerCode = "602", LedgerName = "देणे लाभांश", AccountType = "Dividend Payable", GroupID = 1, IsActive = true }
            );
            await db.SaveChangesAsync();
        }

        [Fact]
        public async Task ShareObReport_InitialCutoff_ExcludesPostAprilNewMembers_AndIgnoresPostAprilAllotments()
        {
            using var db = CreateDbContext(nameof(ShareObReport_InitialCutoff_ExcludesPostAprilNewMembers_AndIgnoresPostAprilAllotments));
            await SeedBaseAsync(db);

            db.Customers.AddRange(
                new Customer { CustomerID = 1, BranchID = 1, FirstName = "जुना", LastName = "सभासद" },
                new Customer { CustomerID = 2, BranchID = 1, FirstName = "नवीन", LastName = "सभासद" }
            );
            db.Members.AddRange(
                new Member { MemberID = 1, CustomerID = 1, BranchID = 1, MemberCode = "M001", LegacyMemberNo = "10", MembershipType = "Regular" },
                new Member { MemberID = 2, CustomerID = 2, BranchID = 1, MemberCode = "M002", MembershipType = "Regular" }
            );

            // Legacy member: ₹1,000 (10 shares) on 31/03 + ₹500 (5 shares) bought on 10/05 -> live TotalShareAmount = ₹1,500
            // New member: joined on 01/05 with ₹2,000 (20 shares) -> MUST be excluded from 31/03 Opening Balance Report!
            db.ShareAccounts.AddRange(
                new ShareAccount
                {
                    ShareAccountId = 1, AccountNo = "SA-1", MemberId = 1, CustomerID = 1,
                    OpeningDate = new DateTime(2026, 3, 31), TotalShareCount = 15, TotalShareAmount = 1500m,
                    DividendPayableBalance = 120m, OpeningDividendPayable = 120m, Status = "Active",
                    Transactions = new List<ShareTransaction>
                    {
                        new ShareTransaction { CustomerID = 1, TransactionDate = new DateTime(2026, 3, 31), TransactionType = "OpeningBalance", NumberOfShares = 10, Amount = 1000m },
                        new ShareTransaction { CustomerID = 1, TransactionDate = new DateTime(2026, 5, 10), TransactionType = "Allotment", NumberOfShares = 5, Amount = 500m }
                    }
                },
                new ShareAccount
                {
                    ShareAccountId = 2, AccountNo = "SA-2", MemberId = 2, CustomerID = 2,
                    OpeningDate = new DateTime(2026, 5, 1), TotalShareCount = 20, TotalShareAmount = 2000m,
                    Status = "Active",
                    Transactions = new List<ShareTransaction>
                    {
                        new ShareTransaction { CustomerID = 2, TransactionDate = new DateTime(2026, 5, 1), TransactionType = "Allotment", NumberOfShares = 20, Amount = 2000m }
                    }
                }
            );
            db.BranchLedgerOpeningBalances.Add(new BranchLedgerOpeningBalance
            {
                BranchID = 1, LedgerID = 601, FinancialYearID = 1, OpeningBalance = 1000m, OpeningBalanceType = "Cr"
            });
            await db.SaveChangesAsync();

            var ctrl = CreateController(db);
            var modOk = Assert.IsType<OkObjectResult>(await ctrl.GetModuleReport("share", branchId: 1, financialYearId: 1));
            using var modDoc = JsonDocument.Parse(JsonSerializer.Serialize(modOk.Value));
            var rows = modDoc.RootElement.GetProperty("rows");
            Assert.Equal(1, rows.GetArrayLength());
            Assert.Equal(10, rows[0].GetProperty("shareCount").GetInt32());
            Assert.Equal(1000m, rows[0].GetProperty("shareAmount").GetDecimal());
            Assert.Equal(1500m, rows[0].GetProperty("currentShareAmount").GetDecimal());

            var sumOk = Assert.IsType<OkObjectResult>(await ctrl.GetSummary(branchId: 1, financialYearId: 1));
            using var sumDoc = JsonDocument.Parse(JsonSerializer.Serialize(sumOk.Value));
            var shareCard = sumDoc.RootElement.GetProperty("modules").EnumerateArray()
                .First(m => m.GetProperty("moduleKey").GetString() == "share");
            Assert.Equal(1, shareCard.GetProperty("accountCount").GetInt32());
            Assert.Equal(1000m, shareCard.GetProperty("principalTotal").GetDecimal());
            Assert.Equal(1000m, shareCard.GetProperty("glOpeningTotal").GetDecimal());
            Assert.True(shareCard.GetProperty("isMatched").GetBoolean());
        }

        [Fact]
        public async Task ShareObReport_PreservesFullyWithdrawnLegacyMember_AndImmutableOpeningDividend()
        {
            using var db = CreateDbContext(nameof(ShareObReport_PreservesFullyWithdrawnLegacyMember_AndImmutableOpeningDividend));
            await SeedBaseAsync(db);

            db.Customers.Add(new Customer { CustomerID = 1, BranchID = 1, FirstName = "बंद", LastName = "खातेदार" });
            db.Members.Add(new Member { MemberID = 1, CustomerID = 1, BranchID = 1, MemberCode = "M005", LegacyMemberNo = "5" });

            // Member had ₹1,000 opening shares & ₹250 opening dividend on 31/03,
            // then withdrew ALL shares (TotalShareCount = 0) and collected dividend (DividendPayableBalance = 0) on 15/06!
            db.ShareAccounts.Add(new ShareAccount
            {
                ShareAccountId = 1, AccountNo = "SA-5", MemberId = 1, CustomerID = 1,
                OpeningDate = new DateTime(2026, 3, 31),
                TotalShareCount = 0, TotalShareAmount = 0m,
                DividendPayableBalance = 0m, OpeningDividendPayable = 250m,
                Status = "Closed",
                Transactions = new List<ShareTransaction>
                {
                    new ShareTransaction { CustomerID = 1, TransactionDate = new DateTime(2026, 3, 31), TransactionType = "OpeningBalance", NumberOfShares = 10, Amount = 1000m },
                    new ShareTransaction { CustomerID = 1, TransactionDate = new DateTime(2026, 6, 15), TransactionType = "Withdrawal", NumberOfShares = 10, Amount = 1000m }
                }
            });
            await db.SaveChangesAsync();

            var ctrl = CreateController(db);
            var ok = Assert.IsType<OkObjectResult>(await ctrl.GetModuleReport("share", branchId: 1, financialYearId: 1));
            using var doc = JsonDocument.Parse(JsonSerializer.Serialize(ok.Value));
            var rows = doc.RootElement.GetProperty("rows");

            Assert.Equal(1, rows.GetArrayLength());
            Assert.Equal(10, rows[0].GetProperty("shareCount").GetInt32());
            Assert.Equal(1000m, rows[0].GetProperty("shareAmount").GetDecimal());
            Assert.Equal(250m, rows[0].GetProperty("dividendPayable").GetDecimal());
            Assert.Equal(0m, rows[0].GetProperty("currentShareAmount").GetDecimal());
            Assert.Equal("Active", rows[0].GetProperty("status").GetString());
            Assert.Equal("Closed", rows[0].GetProperty("currentStatus").GetString());
        }

        [Fact]
        public async Task ShareObReport_CustomMidYearAsOfDate_ReflectsAllotmentsWithdrawalsAndTransfers()
        {
            using var db = CreateDbContext(nameof(ShareObReport_CustomMidYearAsOfDate_ReflectsAllotmentsWithdrawalsAndTransfers));
            await SeedBaseAsync(db);

            db.Customers.Add(new Customer { CustomerID = 1, BranchID = 1, FirstName = "संतोष", LastName = "पवार" });
            db.Members.Add(new Member { MemberID = 1, CustomerID = 1, BranchID = 1, MemberCode = "M010" });

            // 31/03: +10 (1000), 10/05: +5 (500), 15/06: -3 (300) => as of 30/06: 12 shares (₹1,200)
            // 10/07: +8 (800) => post-cutoff, MUST be excluded for 30/06 snapshot!
            db.ShareAccounts.Add(new ShareAccount
            {
                ShareAccountId = 1, AccountNo = "SA-10", MemberId = 1, CustomerID = 1,
                OpeningDate = new DateTime(2026, 3, 31),
                TotalShareCount = 20, TotalShareAmount = 2000m, Status = "Active",
                Transactions = new List<ShareTransaction>
                {
                    new ShareTransaction { CustomerID = 1, TransactionDate = new DateTime(2026, 3, 31), TransactionType = "OpeningBalance", NumberOfShares = 10, Amount = 1000m },
                    new ShareTransaction { CustomerID = 1, TransactionDate = new DateTime(2026, 5, 10), TransactionType = "Allotment", NumberOfShares = 5, Amount = 500m },
                    new ShareTransaction { CustomerID = 1, TransactionDate = new DateTime(2026, 6, 15), TransactionType = "Withdrawal", NumberOfShares = 3, Amount = 300m },
                    new ShareTransaction { CustomerID = 1, TransactionDate = new DateTime(2026, 7, 10), TransactionType = "Allotment", NumberOfShares = 8, Amount = 800m }
                }
            });
            await db.SaveChangesAsync();

            var ctrl = CreateController(db);
            var ok = Assert.IsType<OkObjectResult>(await ctrl.GetModuleReport("share", branchId: 1, financialYearId: 1, asOfDate: new DateTime(2026, 6, 30)));
            using var doc = JsonDocument.Parse(JsonSerializer.Serialize(ok.Value));
            var rows = doc.RootElement.GetProperty("rows");

            Assert.Equal(1, rows.GetArrayLength());
            Assert.Equal(12, rows[0].GetProperty("shareCount").GetInt32());
            Assert.Equal(1200m, rows[0].GetProperty("shareAmount").GetDecimal());
            Assert.Equal(2000m, rows[0].GetProperty("currentShareAmount").GetDecimal());
        }

        [Fact]
        public async Task ShareObReport_DisjointCertificates_FormatsExactRanges_AndExcludesPostCutoffCerts()
        {
            using var db = CreateDbContext(nameof(ShareObReport_DisjointCertificates_FormatsExactRanges_AndExcludesPostCutoffCerts));
            await SeedBaseAsync(db);

            db.Customers.Add(new Customer { CustomerID = 1, BranchID = 1, FirstName = "गणेश", LastName = "शिंदे" });
            db.Members.Add(new Member { MemberID = 1, CustomerID = 1, BranchID = 1, MemberCode = "M020" });

            db.ShareAccounts.Add(new ShareAccount
            {
                ShareAccountId = 1, AccountNo = "SA-20", MemberId = 1, CustomerID = 1,
                OpeningDate = new DateTime(2026, 3, 31),
                TotalShareCount = 25, TotalShareAmount = 2500m, Status = "Active",
                Transactions = new List<ShareTransaction>
                {
                    new ShareTransaction { CustomerID = 1, TransactionDate = new DateTime(2026, 3, 31), TransactionType = "OpeningBalance", NumberOfShares = 15, Amount = 1500m },
                    new ShareTransaction { CustomerID = 1, TransactionDate = new DateTime(2026, 5, 20), TransactionType = "Allotment", NumberOfShares = 10, Amount = 1000m }
                },
                Certificates = new List<ShareCertificate>
                {
                    new ShareCertificate { CustomerID = 1, CertificateNo = "C-01", IssueDate = new DateTime(2024, 1, 1), FromShareNo = 101, ToShareNo = 110, NumberOfShares = 10, FaceValue = 100m, Status = "OpeningBalance" },
                    new ShareCertificate { CustomerID = 1, CertificateNo = "C-02", IssueDate = new DateTime(2025, 6, 1), FromShareNo = 501, ToShareNo = 505, NumberOfShares = 5, FaceValue = 100m, Status = "OpeningBalance" },
                    new ShareCertificate { CustomerID = 1, CertificateNo = "C-NEW", IssueDate = new DateTime(2026, 5, 20), FromShareNo = 901, ToShareNo = 910, NumberOfShares = 10, FaceValue = 100m, Status = "Active" }
                }
            });
            await db.SaveChangesAsync();

            var ctrl = CreateController(db);
            var ok = Assert.IsType<OkObjectResult>(await ctrl.GetModuleReport("share", branchId: 1, financialYearId: 1));
            using var doc = JsonDocument.Parse(JsonSerializer.Serialize(ok.Value));
            var row = doc.RootElement.GetProperty("rows")[0];

            // Must show exact disjoint ranges "101-110, 501-505" (NOT "101 - 505") and MUST exclude post-01/04 cert "C-NEW"!
            Assert.Equal("C-01, C-02", row.GetProperty("certificateNo").GetString());
            Assert.Equal("101-110, 501-505", row.GetProperty("shareRange").GetString());
            Assert.Equal(15, row.GetProperty("shareCount").GetInt32());
        }

        [Fact]
        public async Task ShareObSummary_ResolvesFallbackGlLedger_AndRespectsMemberBranchPriority()
        {
            using var db = CreateDbContext(nameof(ShareObSummary_ResolvesFallbackGlLedger_AndRespectsMemberBranchPriority));
            await SeedBaseAsync(db);

            // Notice: ZERO ShareSchemes seeded! Fallback MUST resolve Ledger 601 (Share Capital) and Ledger 602 (Dividend Payable).
            // Customer is in Branch 1, but Member belongs to Branch 2 -> must show under Branch 2 (matching MemberOpeningBalances GL)!
            db.Customers.Add(new Customer { CustomerID = 1, BranchID = 1, FirstName = "विजय", LastName = "कुलकर्णी" });
            db.Members.Add(new Member { MemberID = 1, CustomerID = 1, BranchID = 2, MemberCode = "M099", MembershipType = "Nominal" });

            db.ShareAccounts.Add(new ShareAccount
            {
                ShareAccountId = 1, AccountNo = "SA-99", MemberId = 1, CustomerID = 1,
                OpeningDate = new DateTime(2026, 3, 31),
                TotalShareCount = 10, TotalShareAmount = 1000m,
                DividendPayableBalance = 150m, OpeningDividendPayable = 150m,
                Status = "Active",
                Transactions = new List<ShareTransaction>
                {
                    new ShareTransaction { CustomerID = 1, TransactionDate = new DateTime(2026, 3, 31), TransactionType = "OpeningBalance", NumberOfShares = 10, Amount = 1000m }
                }
            });
            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchID = 2, LedgerID = 601, FinancialYearID = 1, OpeningBalance = 1000m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchID = 2, LedgerID = 602, FinancialYearID = 1, OpeningBalance = 150m, OpeningBalanceType = "Cr" }
            );
            await db.SaveChangesAsync();

            var ctrl = CreateController(db);

            // Branch 1 must have 0 share accounts
            var b1ModOk = Assert.IsType<OkObjectResult>(await ctrl.GetModuleReport("share", branchId: 1, financialYearId: 1));
            using var b1Doc = JsonDocument.Parse(JsonSerializer.Serialize(b1ModOk.Value));
            Assert.Equal(0, b1Doc.RootElement.GetProperty("rows").GetArrayLength());

            // Branch 2 must match GL ₹1,000 via fallback ledger 601 and include dividend GL note for ₹150!
            var b2SumOk = Assert.IsType<OkObjectResult>(await ctrl.GetSummary(branchId: 2, financialYearId: 1));
            using var b2Doc = JsonDocument.Parse(JsonSerializer.Serialize(b2SumOk.Value));
            var shareCard = b2Doc.RootElement.GetProperty("modules").EnumerateArray()
                .First(m => m.GetProperty("moduleKey").GetString() == "share");

            Assert.Equal(1, shareCard.GetProperty("accountCount").GetInt32());
            Assert.Equal(1000m, shareCard.GetProperty("principalTotal").GetDecimal());
            Assert.Equal(1000m, shareCard.GetProperty("glOpeningTotal").GetDecimal());
            Assert.True(shareCard.GetProperty("isMatched").GetBoolean());
            Assert.Contains("150.00", shareCard.GetProperty("secondaryLabel").GetString());
        }
    }
}
