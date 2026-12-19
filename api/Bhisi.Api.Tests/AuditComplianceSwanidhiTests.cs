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
    public class AuditComplianceSwanidhiTests
    {
        private static AppDbContext CreateContext()
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase(databaseName: $"BhisiAuditSwanidhi_{Guid.NewGuid()}")
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static AuditComplianceController CreateController(AppDbContext db)
        {
            var ctrl = new AuditComplianceController(db);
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

        private static async Task SeedLedgersAsync(AppDbContext db)
        {
            db.SansthaDetails.Add(new SansthaDetail
            {
                SansthaID = 1,
                SansthaName = "शामराव पाटील यड्रावकर पतसंस्था",
                Address = "यड्राव, जि. कोल्हापूर",
                RegistrationNo = "KOP/1234"
            });

            db.Branches.Add(new Branch
            {
                BranchID = 1,
                BranchCode = "001",
                BranchName = "मुख्य शाखा",
                BranchType = "HeadOffice",
                IsActive = true
            });

            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-2027",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true
            });

            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "भाग भांडवल व निधी", NatureOfGroup = "Liabilities", IsActive = true },
                new AccountGroup { GroupID = 2, GroupName = "तोटा व तरतुदी", NatureOfGroup = "Assets", IsActive = true }
            );

            // Seed 13 ledgers (2 for Part A, 7 for Part B incl. 2 multi-ledgers for OTHER_FREE_RESERVES, 4 for Part C)
            var ledgers = new List<Ledger>
            {
                new Ledger { LedgerID = 101, GroupID = 1, LedgerCode = "L101", LedgerName = "वसुल भाग भांडवल", AccountType = "Liability", OpeningBalance = 1000000m, OpeningBalanceType = "Cr", IsActive = true },
                new Ledger { LedgerID = 102, GroupID = 1, LedgerCode = "L102", LedgerName = "शेअर्स अनामत खाते", AccountType = "Liability", OpeningBalance = 50000m, OpeningBalanceType = "Cr", IsActive = true },
                new Ledger { LedgerID = 201, GroupID = 1, LedgerCode = "L201", LedgerName = "राखीव निधी", AccountType = "Liability", OpeningBalance = 400000m, OpeningBalanceType = "Cr", IsActive = true },
                new Ledger { LedgerID = 202, GroupID = 1, LedgerCode = "L202", LedgerName = "इमारत निधी", AccountType = "Liability", OpeningBalance = 200000m, OpeningBalanceType = "Cr", IsActive = true },
                new Ledger { LedgerID = 203, GroupID = 1, LedgerCode = "L203", LedgerName = "लाभांश समिकरण निधी", AccountType = "Liability", OpeningBalance = 80000m, OpeningBalanceType = "Cr", IsActive = true },
                new Ledger { LedgerID = 204, GroupID = 1, LedgerCode = "L204", LedgerName = "गुंतवणुक अवमुल्यन निधी", AccountType = "Liability", OpeningBalance = 60000m, OpeningBalanceType = "Cr", IsActive = true },
                new Ledger { LedgerID = 205, GroupID = 1, LedgerCode = "L205", LedgerName = "उत्तम जिंदगी तरतुद", AccountType = "Liability", OpeningBalance = 40000m, OpeningBalanceType = "Cr", IsActive = true },
                new Ledger { LedgerID = 206, GroupID = 1, LedgerCode = "L206", LedgerName = "विकास निधी", AccountType = "Liability", OpeningBalance = 30000m, OpeningBalanceType = "Cr", IsActive = true },
                new Ledger { LedgerID = 207, GroupID = 1, LedgerCode = "L207", LedgerName = "विशेष राखीव निधी", AccountType = "Liability", OpeningBalance = 20000m, OpeningBalanceType = "Cr", IsActive = true },
                new Ledger { LedgerID = 301, GroupID = 2, LedgerCode = "L301", LedgerName = "संचित तोटा", AccountType = "Asset", OpeningBalance = 70000m, OpeningBalanceType = "Dr", IsActive = true },
                new Ledger { LedgerID = 302, GroupID = 1, LedgerCode = "L302", LedgerName = "कमी केलेली अनुत्पादक जिंदगी तरतुद", AccountType = "Liability", OpeningBalance = 15000m, OpeningBalanceType = "Cr", IsActive = true },
                new Ledger { LedgerID = 303, GroupID = 2, LedgerCode = "L303", LedgerName = "कमी केलेली थकव्याज तरतुद", AccountType = "Asset", OpeningBalance = 10000m, OpeningBalanceType = "Dr", IsActive = true },
                new Ledger { LedgerID = 304, GroupID = 2, LedgerCode = "L304", LedgerName = "न केलेल्या खर्चाच्या तरतुदी", AccountType = "Asset", OpeningBalance = 5000m, OpeningBalanceType = "Dr", IsActive = true }
            };
            db.Ledgers.AddRange(ledgers);

            foreach (var l in ledgers)
            {
                db.BranchLedgerOpeningBalances.Add(new BranchLedgerOpeningBalance
                {
                    BranchID = 1,
                    FinancialYearID = 1,
                    LedgerID = l.LedgerID,
                    OpeningBalance = l.OpeningBalance,
                    OpeningBalanceType = l.OpeningBalanceType
                });
            }

            await db.SaveChangesAsync();
        }

        [Fact]
        public async Task GetOwnedFunds_All12StatutoryHeadsWithMultiLedger_ComputesExactAPlusBMinusC()
        {
            using var db = CreateContext();
            await SeedLedgersAsync(db);
            var ctrl = CreateController(db);

            // Save mappings including 2 ledgers under OTHER_FREE_RESERVES + a duplicate pair to test dedupe
            var saveRes = await ctrl.SaveMappings(new List<SaveMappingInputDto>
            {
                new("SHARE_CAPITAL", "वसुल भाग भांडवल", 101),
                new("SHARE_RESERVE", "+ शेअर्स अनामत खाती असणारी रक्कम", 102),
                new("STATUTORY_RESERVE", "+ राखीव निधी", 201),
                new("BUILDING_FUND", "+ इमारत निधी", 202),
                new("DIVIDEND_EQ_FUND", "+ लाभांश समिकरण निधी", 203),
                new("INVESTMENT_DEPR_FUND", "+ गुंतवणुक अवमुल्यन निधी", 204),
                new("STANDARD_ASSET_PROVISION", "+ उत्तम जिंदगीवर केलेली तरतुद", 205),
                new("OTHER_FREE_RESERVES", "+ इतर निधी", 206),
                new("OTHER_FREE_RESERVES", "+ इतर निधी", 207),
                new("OTHER_FREE_RESERVES", "+ इतर निधी", 207), // duplicate should be ignored
                new("ACCUMULATED_LOSS", "- संचित तोटे", 301),
                new("NPA_PROV_SHORTFALL", "- कमी केलेली अनुत्पादक जिंदगींची तरतुद", 302),
                new("OVERDUE_INT_PROV_SHORTFALL", "- कमी केलेली थकव्याज तरतुद", 303),
                new("UNMADE_EXPENSE_PROVISIONS", "- कराव्या लागलेल्या मात्र न केलेल्या खर्चाच्या तरतुदी व इतर तरतुदी", 304)
            });
            Assert.IsType<OkObjectResult>(saveRes);
            Assert.Equal(13, await db.AuditLedgerMappings.CountAsync());

            var res = await ctrl.GetOwnedFunds(branchId: null, asOnDate: new DateTime(2026, 12, 19));
            var ok = Assert.IsType<OkObjectResult>(res);
            using var doc = JsonDocument.Parse(JsonSerializer.Serialize(ok.Value));
            var root = doc.RootElement;

            // Part A: 10,00,000 + 50,000 = 10,50,000
            Assert.Equal(1000000m, root.GetProperty("PaidUpCapital").GetDecimal());
            Assert.Equal(50000m, root.GetProperty("ShareReserve").GetDecimal());
            Assert.Equal(1050000m, root.GetProperty("TotalPartA").GetDecimal());

            // Part B: 4,00,000 + 2,00,000 + 80,000 + 60,000 + 40,000 + (30,000 + 20,000) = 8,30,000
            Assert.Equal(50000m, root.GetProperty("OtherFreeReserves").GetDecimal());
            Assert.Equal(60000m, root.GetProperty("InvDeprFund").GetDecimal());
            Assert.Equal(830000m, root.GetProperty("TotalPartB").GetDecimal());

            // Part C: 70,000 + 15,000 + 10,000 + 5,000 = 1,00,000
            Assert.Equal(100000m, root.GetProperty("TotalPartC").GetDecimal());

            // Net Swanidhi = A + B - C = 10,50,000 + 8,30,000 - 1,00,000 = 17,80,000
            Assert.Equal(1780000m, root.GetProperty("NetOwnedFunds").GetDecimal());
        }

        [Fact]
        public async Task GetOwnedFunds_RespectsAsOnDateForApprovedVouchers()
        {
            using var db = CreateContext();
            await SeedLedgersAsync(db);

            // Add an approved voucher on 2026-06-15 increasing Paid-up Share Capital by ₹2,00,000
            db.Vouchers.Add(new Voucher
            {
                VoucherID = 500,
                BranchID = 1,
                VoucherNo = "JV-SC-500",
                VoucherType = "Journal",
                VoucherDate = new DateTime(2026, 6, 15),
                TotalAmount = 200000m,
                Status = "Approved",
                VoucherDetails = new List<VoucherDetail>
                {
                    new VoucherDetail { VoucherDetailID = 5001, LedgerID = 101, DrCr = "Cr", Amount = 200000m }
                }
            });
            await db.SaveChangesAsync();

            var ctrl = CreateController(db);
            await ctrl.SaveMappings(new List<SaveMappingInputDto>
            {
                new("SHARE_CAPITAL", "वसुल भाग भांडवल", 101)
            });

            // Before voucher date (2026-05-31): should only have opening ₹10,00,000
            var beforeRes = Assert.IsType<OkObjectResult>(await ctrl.GetOwnedFunds(null, new DateTime(2026, 5, 31)));
            using var beforeDoc = JsonDocument.Parse(JsonSerializer.Serialize(beforeRes.Value));
            Assert.Equal(1000000m, beforeDoc.RootElement.GetProperty("PaidUpCapital").GetDecimal());

            // On/after voucher date (2026-06-30): should include ₹12,00,000
            var afterRes = Assert.IsType<OkObjectResult>(await ctrl.GetOwnedFunds(null, new DateTime(2026, 6, 30)));
            using var afterDoc = JsonDocument.Parse(JsonSerializer.Serialize(afterRes.Value));
            Assert.Equal(1200000m, afterDoc.RootElement.GetProperty("PaidUpCapital").GetDecimal());
        }

        [Fact]
        public async Task GetCdRatio_Circular2010_SharesSwanidhiAddsCurrentYearProfitAndComputesAvailableFunds()
        {
            using var db = CreateContext();
            await SeedLedgersAsync(db);

            // Seed Current Year Profit (208: Cr ₹1,20,000), Other Society Shares (306: Dr ₹25,000), Fixed Assets (305: Dr ₹50,000), Reserve Fund Inv (307: Dr ₹25,000)
            // Saving Deposits (₹20,00,000) + Active Loans (₹31,00,000)
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 208, GroupID = 1, LedgerCode = "L208", LedgerName = "चालू वर्षातील नफा", AccountType = "Liability", OpeningBalance = 120000m, OpeningBalanceType = "Cr", IsActive = true },
                new Ledger { LedgerID = 305, GroupID = 2, LedgerCode = "L305", LedgerName = "स्थावर व जंगम जिंदगी", AccountType = "Asset", OpeningBalance = 50000m, OpeningBalanceType = "Dr", IsActive = true },
                new Ledger { LedgerID = 306, GroupID = 2, LedgerCode = "L306", LedgerName = "इतर संस्थांचे शेअर्समधील गुंतवणूक", AccountType = "Asset", OpeningBalance = 25000m, OpeningBalanceType = "Dr", IsActive = true },
                new Ledger { LedgerID = 307, GroupID = 2, LedgerCode = "L307", LedgerName = "राखीव निधी गुंतवणूक", AccountType = "Asset", OpeningBalance = 25000m, OpeningBalanceType = "Dr", IsActive = true }
            );
            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 208, OpeningBalance = 120000m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 305, OpeningBalance = 50000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 306, OpeningBalance = 25000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 307, OpeningBalance = 25000m, OpeningBalanceType = "Dr" }
            );

            db.Customers.Add(new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF001", FirstName = "राम", LastName = "पाटील", Status = "Active" });
            db.SavingAccountMasters.Add(new SavingAccountMaster
            {
                SavingAccountID = 1,
                BranchID = 1,
                CustomerID = 1,
                AccountNo = "00110100000001",
                LedgerID = 101,
                CurrentBalance = 2000000m,
                Status = "Active",
                OpeningDate = new DateTime(2026, 4, 1)
            });
            db.LoanAccounts.Add(new LoanAccount
            {
                LoanAccountID = 1,
                BranchID = 1,
                CustomerID = 1,
                LoanRateID = 1,
                LoanAccountNo = "00120100000001",
                SanctionedAmount = 3100000m,
                PrincipalBalance = 3100000m,
                Status = "Active",
                OpeningDate = new DateTime(2026, 4, 10)
            });
            await db.SaveChangesAsync();

            var ctrl = CreateController(db);
            await ctrl.SaveMappings(new List<SaveMappingInputDto>
            {
                new("SHARE_CAPITAL", "वसुल भाग भांडवल", 101),
                new("SHARE_RESERVE", "+ शेअर्स अनामत खाती असणारी रक्कम", 102),
                new("STATUTORY_RESERVE", "+ राखीव निधी", 201),
                new("BUILDING_FUND", "+ इमारत निधी", 202),
                new("DIVIDEND_EQ_FUND", "+ लाभांश समिकरण निधी", 203),
                new("INVESTMENT_DEPR_FUND", "+ गुंतवणुक अवमुल्यन निधी", 204),
                new("STANDARD_ASSET_PROVISION", "+ उत्तम जिंदगीवर केलेली तरतुद", 205),
                new("OTHER_FREE_RESERVES", "+ इतर निधी", 206),
                new("OTHER_FREE_RESERVES", "+ इतर निधी", 207),
                new("CURRENT_YEAR_PROFIT", "+ चालू वर्षातील नफा", 208),
                new("ACCUMULATED_LOSS", "- संचित तोटे", 301),
                new("NPA_PROV_SHORTFALL", "- कमी केलेली अनुत्पादक जिंदगींची तरतुद", 302),
                new("OVERDUE_INT_PROV_SHORTFALL", "- कमी केलेली थकव्याज तरतुद", 303),
                new("UNMADE_EXPENSE_PROVISIONS", "- कराव्या लागलेल्या मात्र न केलेल्या खर्चाच्या तरतुदी व इतर तरतुदी", 304),
                new("OTHER_SOCIETY_SHARES_INV", "- इतर संस्थांचे शेअर्समधील गुंतवणूक", 306),
                new("FIXED_ASSETS", "- स्थावर व जंगम जिंदगी", 305),
                new("RESERVE_FUND_INVESTMENTS", "- निधींची केलेली गुंतवणूक", 307)
            });

            var res = Assert.IsType<OkObjectResult>(await ctrl.GetCdRatio(null, new DateTime(2026, 12, 19)));
            using var doc = JsonDocument.Parse(JsonSerializer.Serialize(res.Value));
            var root = doc.RootElement;

            // Part A = 10,50,000; Part B = 8,30,000 + 1,20,000 (CurrentYearProfit) = 9,50,000
            // Part C = 1,00,000 + 25,000 (OtherShares) + 50,000 (FixedAssets) + 25,000 (ReserveInv) = 2,00,000
            // AvailableSwanidhi = 10,50,000 + 9,50,000 - 2,00,000 = 18,00,000
            // TotalLoans = 31,00,000; NetLoans = 31,00,000 - 18,00,000 = 13,00,000
            // TotalDeposits = 20,00,000; C.D. Ratio = (13,00,000 / 20,00,000) * 100 = 65.00%
            Assert.Equal(1050000m, root.GetProperty("TotalPartA").GetDecimal());
            Assert.Equal(120000m, root.GetProperty("CurrentYearProfit").GetDecimal());
            Assert.Equal(950000m, root.GetProperty("TotalPartB").GetDecimal());
            Assert.Equal(200000m, root.GetProperty("TotalPartC").GetDecimal());
            Assert.Equal(1800000m, root.GetProperty("AvailableSwanidhi").GetDecimal());
            Assert.Equal(3100000m, root.GetProperty("TotalLoans").GetDecimal());
            Assert.Equal(1300000m, root.GetProperty("EffectiveNetLoans").GetDecimal());
            Assert.Equal(65.00m, root.GetProperty("CdRatioPercent").GetDecimal());
            Assert.True(root.GetProperty("IsSwanidhiReady").GetBoolean());
        }

        [Fact]
        public async Task SaveMappings_RejectsProhibitedNonFreeReserves_DepreciationBddrAndShareRedemption()
        {
            using var db = CreateContext();
            await SeedLedgersAsync(db);

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 901, GroupID = 1, LedgerCode = "L901", LedgerName = "झीज निधी (Depreciation Fund)", AccountType = "Liability", IsActive = true },
                new Ledger { LedgerID = 902, GroupID = 1, LedgerCode = "L902", LedgerName = "संशयीत व बुडीत निधी (Bad & Doubtful Debt Reserve)", AccountType = "Liability", IsActive = true },
                new Ledger { LedgerID = 903, GroupID = 1, LedgerCode = "L903", LedgerName = "भाग भांडवल परतफेड निधी (Share Redemption Fund)", AccountType = "Liability", IsActive = true }
            );
            await db.SaveChangesAsync();

            var ctrl = CreateController(db);

            Assert.IsType<BadRequestObjectResult>(await ctrl.SaveMappings(new List<SaveMappingInputDto>
            {
                new("OTHER_FREE_RESERVES", "इतर निधी", 901)
            }));
            Assert.IsType<BadRequestObjectResult>(await ctrl.SaveMappings(new List<SaveMappingInputDto>
            {
                new("STANDARD_ASSET_PROVISION", "उत्तम जिंदगी तरतुद", 902)
            }));
            Assert.IsType<BadRequestObjectResult>(await ctrl.SaveMappings(new List<SaveMappingInputDto>
            {
                new("OTHER_FREE_RESERVES", "इतर निधी", 903)
            }));
        }

        [Fact]
        public async Task GetOwnedFunds_ComputesIntrinsicShareValueAndCapsRefundAtFaceValueOrLower()
        {
            using var db = CreateContext();
            await SeedLedgersAsync(db);

            db.ShareSchemes.Add(new ShareScheme
            {
                ShareSchemeId = 1,
                SchemeCode = "SH01",
                SchemeName = "नियमित शेअर्स",
                ShareFaceValue = 100m,
                IsActive = true
            });
            await db.SaveChangesAsync();

            var ctrl = CreateController(db);
            // Case 1: Intrinsic > FaceValue (PaidUp = 10,00,000 => 10,000 shares; NetOwnedFunds = 14,00,000 => Intrinsic = ₹140 -> Refund capped at ₹100)
            await ctrl.SaveMappings(new List<SaveMappingInputDto>
            {
                new("SHARE_CAPITAL", "वसुल भाग भांडवल", 101),
                new("STATUTORY_RESERVE", "+ राखीव निधी", 201)
            });

            var ok1 = Assert.IsType<OkObjectResult>(await ctrl.GetOwnedFunds(null, new DateTime(2026, 12, 19)));
            using var doc1 = JsonDocument.Parse(JsonSerializer.Serialize(ok1.Value));
            Assert.Equal(100m, doc1.RootElement.GetProperty("ShareFaceValue").GetDecimal());
            Assert.Equal(10000m, doc1.RootElement.GetProperty("TotalShareCount").GetDecimal());
            Assert.True(doc1.RootElement.GetProperty("IntrinsicShareValue").GetDecimal() > 100m);
            Assert.Equal(100m, doc1.RootElement.GetProperty("RefundableShareValue").GetDecimal());
            Assert.False(doc1.RootElement.GetProperty("IsShareValueBelowFaceValue").GetBoolean());

            // Case 2: Fresh society with ONLY Share Capital (10,00,000) & Accumulated Loss (70,000) => NetOwnedFunds = 9,30,000 => Intrinsic = ₹93 -> Refund = ₹93
            using var db2 = CreateContext();
            db2.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true });
            db2.FinancialYears.Add(new FinancialYear { FinancialYearID = 1, YearCode = "2026-2027", StartDate = new DateTime(2026, 4, 1), EndDate = new DateTime(2027, 3, 31), IsActive = true });
            db2.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "भाग भांडवल", NatureOfGroup = "Liabilities", IsActive = true },
                new AccountGroup { GroupID = 2, GroupName = "तोटा", NatureOfGroup = "Assets", IsActive = true }
            );
            db2.ShareSchemes.Add(new ShareScheme { ShareSchemeId = 1, SchemeCode = "SH01", SchemeName = "नियमित शेअर्स", ShareFaceValue = 100m, IsActive = true });
            db2.Ledgers.AddRange(
                new Ledger { LedgerID = 101, GroupID = 1, LedgerCode = "L101", LedgerName = "वसुल भाग भांडवल", AccountType = "Liability", OpeningBalance = 1000000m, OpeningBalanceType = "Cr", IsActive = true },
                new Ledger { LedgerID = 301, GroupID = 2, LedgerCode = "L301", LedgerName = "संचित तोटा", AccountType = "Asset", OpeningBalance = 70000m, OpeningBalanceType = "Dr", IsActive = true }
            );
            db2.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 101, OpeningBalance = 1000000m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 301, OpeningBalance = 70000m, OpeningBalanceType = "Dr" }
            );
            await db2.SaveChangesAsync();

            var ctrl2 = CreateController(db2);
            await ctrl2.SaveMappings(new List<SaveMappingInputDto>
            {
                new("SHARE_CAPITAL", "वसुल भाग भांडवल", 101),
                new("ACCUMULATED_LOSS", "- संचित तोटे", 301)
            });

            var ok2 = Assert.IsType<OkObjectResult>(await ctrl2.GetOwnedFunds(null, new DateTime(2026, 12, 19)));
            using var doc2 = JsonDocument.Parse(JsonSerializer.Serialize(ok2.Value));
            Assert.Equal(93m, doc2.RootElement.GetProperty("IntrinsicShareValue").GetDecimal());
            Assert.Equal(93m, doc2.RootElement.GetProperty("RefundableShareValue").GetDecimal());
            Assert.True(doc2.RootElement.GetProperty("IsShareValueBelowFaceValue").GetBoolean());
        }
    }
}
