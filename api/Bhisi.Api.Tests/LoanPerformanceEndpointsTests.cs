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
    public class LoanPerformanceEndpointsTests
    {
        private static AppDbContext CreateDbContext(string dbName)
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase(databaseName: dbName)
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static ControllerContext CreateAuthContext(int branchId = 1, bool isHeadOffice = true)
        {
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.NameIdentifier, "1"),
                new Claim(ClaimTypes.Name, "admin"),
                new Claim("UserID", "1"),
                new Claim(ClaimTypes.Role, isHeadOffice ? "Admin" : "BranchManager"),
                new Claim("BranchID", branchId.ToString()),
                new Claim("DefaultBranchID", branchId.ToString()),
                new Claim("IsHeadOffice", isHeadOffice ? "true" : "false")
            };
            return new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"))
                }
            };
        }

        private static JsonElement ToJson(object value)
        {
            var json = JsonSerializer.Serialize(value, new JsonSerializerOptions
            {
                PropertyNamingPolicy = JsonNamingPolicy.CamelCase
            });
            return JsonDocument.Parse(json).RootElement;
        }

        [Fact]
        public async Task LoanCollections_TodaySummary_AggregatesCashBankFeesAndBranchIsolation()
        {
            using var db = CreateDbContext(nameof(LoanCollections_TodaySummary_AggregatesCashBankFeesAndBranchIsolation));
            using var cache = new MemoryCache(new MemoryCacheOptions());

            db.Branches.AddRange(
                new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा" },
                new Branch { BranchID = 2, BranchCode = "002", BranchName = "शाखा २" }
            );
            db.LoanRates.Add(new LoanRate { LoanRateID = 1, LoanCode = "LN01", LoanType = "वैयक्तिक कर्ज", InterestRate = 12m, IsActive = true });
            db.Customers.Add(new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF001", FirstName = "अमित", LastName = "पाटील", Status = "Active" });
            db.LoanAccounts.Add(new LoanAccount
            {
                LoanAccountID = 10,
                BranchID = 1,
                CustomerID = 1,
                LoanRateID = 1,
                LoanAccountNo = "00120100000010",
                OpeningDate = new DateTime(2026, 4, 1),
                PrincipalBalance = 50000m,
                SanctionedAmount = 50000m,
                Status = "Active"
            });

            var targetDate = new DateTime(2026, 6, 15);
            db.LoanCollections.AddRange(
                new LoanCollection
                {
                    LoanCollectionID = 1,
                    BranchID = 1,
                    LoanAccountID = 10,
                    CollectionDate = targetDate,
                    ReceiptNo = "REC-001",
                    TotalAmountReceived = 1000m,
                    PaymentMode = "Cash",
                    Fees = new List<LoanCollectionFee>
                    {
                        new LoanCollectionFee { LoanCollectionFeeID = 1, LoanCollectionID = 1, LedgerID = 501, Amount = 50m }
                    }
                },
                new LoanCollection
                {
                    LoanCollectionID = 2,
                    BranchID = 1,
                    LoanAccountID = 10,
                    CollectionDate = targetDate,
                    ReceiptNo = "REC-002",
                    TotalAmountReceived = 2500m,
                    PaymentMode = "Bank",
                    Fees = new List<LoanCollectionFee>
                    {
                        new LoanCollectionFee { LoanCollectionFeeID = 2, LoanCollectionID = 2, LedgerID = 501, Amount = 100m }
                    }
                },
                new LoanCollection
                {
                    LoanCollectionID = 3,
                    BranchID = 1,
                    LoanAccountID = 10,
                    CollectionDate = targetDate.AddDays(-1),
                    ReceiptNo = "REC-003",
                    TotalAmountReceived = 500m,
                    PaymentMode = "Cash"
                },
                new LoanCollection
                {
                    LoanCollectionID = 4,
                    BranchID = 2,
                    LoanAccountID = 10,
                    CollectionDate = targetDate,
                    ReceiptNo = "REC-004",
                    TotalAmountReceived = 9000m,
                    PaymentMode = "Cash"
                }
            );
            await db.SaveChangesAsync();

            var controller = new LoanCollectionsController(db, new VoucherRollbackAndDeleteService(db), cache)
            {
                ControllerContext = CreateAuthContext(branchId: 1, isHeadOffice: true)
            };

            var result = await controller.GetTodaySummary(branchId: 1, date: targetDate);
            var ok = Assert.IsType<OkObjectResult>(result.Result);
            var json = ToJson(ok.Value!);

            Assert.Equal(1050m, json.GetProperty("todayCash").GetDecimal());
            Assert.Equal(2600m, json.GetProperty("todayBank").GetDecimal());
            Assert.Equal(2, json.GetProperty("todayCount").GetInt32());
            Assert.Equal(3, json.GetProperty("totalCount").GetInt32());
        }

        [Fact]
        public async Task LoanCollections_GetLoanCollections_SupportsServerSearchAndPagination()
        {
            using var db = CreateDbContext(nameof(LoanCollections_GetLoanCollections_SupportsServerSearchAndPagination));
            using var cache = new MemoryCache(new MemoryCacheOptions());

            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा" });
            db.LoanRates.Add(new LoanRate { LoanRateID = 1, LoanCode = "LN01", LoanType = "वैयक्तिक कर्ज", InterestRate = 12m, IsActive = true });
            db.Customers.AddRange(
                new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF001", FirstName = "संतोष", LastName = "कुलकर्णी", Status = "Active" },
                new Customer { CustomerID = 2, BranchID = 1, CIFNo = "CIF002", FirstName = "महेश", LastName = "जाधव", Status = "Active" }
            );
            db.LoanAccounts.AddRange(
                new LoanAccount { LoanAccountID = 10, BranchID = 1, CustomerID = 1, LoanRateID = 1, LoanAccountNo = "00120100000010", OpeningDate = new DateTime(2026, 4, 1), Status = "Active" },
                new LoanAccount { LoanAccountID = 11, BranchID = 1, CustomerID = 2, LoanRateID = 1, LoanAccountNo = "00120100000011", OpeningDate = new DateTime(2026, 4, 1), Status = "Active" }
            );
            db.LoanCollections.AddRange(
                new LoanCollection { LoanCollectionID = 1, BranchID = 1, LoanAccountID = 10, CollectionDate = new DateTime(2026, 6, 10), ReceiptNo = "REC-101", TotalAmountReceived = 500m, PaymentMode = "Cash" },
                new LoanCollection { LoanCollectionID = 2, BranchID = 1, LoanAccountID = 10, CollectionDate = new DateTime(2026, 6, 11), ReceiptNo = "REC-102", TotalAmountReceived = 600m, PaymentMode = "Cash" },
                new LoanCollection { LoanCollectionID = 3, BranchID = 1, LoanAccountID = 11, CollectionDate = new DateTime(2026, 6, 12), ReceiptNo = "REC-201", TotalAmountReceived = 700m, PaymentMode = "Bank" }
            );
            await db.SaveChangesAsync();

            var controller = new LoanCollectionsController(db, new VoucherRollbackAndDeleteService(db), cache)
            {
                ControllerContext = CreateAuthContext(branchId: 1, isHeadOffice: true)
            };

            // Search for customer 1 ("संतोष") with pageSize = 1
            var res = await controller.GetLoanCollections(branchId: 1, page: 1, pageSize: 1, search: "संतोष");
            var list = Assert.IsAssignableFrom<IEnumerable<LoanCollection>>(res.Value);
            Assert.Single(list);
            Assert.Equal("REC-102", list.First().ReceiptNo);
            Assert.Equal("2", controller.Response.Headers["X-Total-Count"].ToString());
        }

        [Fact]
        public async Task LoanCollections_FeeLedgers_ExcludesPersonalControlLedgersAndCaches()
        {
            using var db = CreateDbContext(nameof(LoanCollections_FeeLedgers_ExcludesPersonalControlLedgersAndCaches));
            using var cache = new MemoryCache(new MemoryCacheOptions());

            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "इतर उत्पन्न", NatureOfGroup = "Income" },
                new AccountGroup { GroupID = 2, GroupName = "कर्ज खाती", NatureOfGroup = "Assets" }
            );
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 501, LedgerCode = "501", LedgerName = "नोटीस फी उत्पन्न", AccountType = "Income", GroupID = 1, IsActive = true },
                new Ledger { LedgerID = 502, LedgerCode = "502", LedgerName = "पोस्टेज खर्च वसुली", AccountType = "Income", GroupID = 1, IsActive = true },
                new Ledger { LedgerID = 503, LedgerCode = "503", LedgerName = "सभासद नियंत्रण खाते", AccountType = "Income", GroupID = 1, IsActive = true },
                new Ledger { LedgerID = 504, LedgerCode = "504", LedgerName = "वैयक्तिक कर्ज खाते", AccountType = "Loan", GroupID = 2, IsActive = true }
            );
            // Mark 503 as a ShareCapitalLedgerID control ledger & 504 as LoanLedgerID so both must be excluded from fee-ledgers!
            db.ShareSchemes.Add(new ShareScheme
            {
                ShareSchemeId = 1,
                BranchID = 1,
                SchemeCode = "SH01",
                SchemeName = "भाग भांडवल",
                ShareCapitalLedgerID = 503,
                IsActive = true
            });
            db.LoanRates.Add(new LoanRate
            {
                LoanRateID = 1,
                LoanCode = "LN01",
                LoanType = "वैयक्तिक कर्ज",
                LoanLedgerID = 504,
                InterestRate = 12m,
                IsActive = true
            });
            await db.SaveChangesAsync();

            var controller = new LoanCollectionsController(db, new VoucherRollbackAndDeleteService(db), cache)
            {
                ControllerContext = CreateAuthContext()
            };

            var firstRes = await controller.GetFeeIncomeLedgers();
            var ledgers1 = Assert.IsAssignableFrom<IEnumerable<Ledger>>(firstRes.Value ?? (firstRes.Result as OkObjectResult)?.Value).ToList();
            var ids1 = ledgers1.Select(l => l.LedgerID).ToList();

            Assert.Contains(501, ids1);
            Assert.Contains(502, ids1);
            Assert.DoesNotContain(503, ids1);
            Assert.DoesNotContain(504, ids1);

            // Second call returns cached value
            var secondRes = await controller.GetFeeIncomeLedgers();
            var ledgers2 = Assert.IsAssignableFrom<IEnumerable<Ledger>>(secondRes.Value ?? (secondRes.Result as OkObjectResult)?.Value).ToList();
            Assert.Equal(ids1.Count, ledgers2.Count);
        }

        [Fact]
        public async Task Customers_LightweightActive_ReturnsCompactProjectionWithMemberCodeAndCaches()
        {
            using var db = CreateDbContext(nameof(Customers_LightweightActive_ReturnsCompactProjectionWithMemberCodeAndCaches));
            using var cache = new MemoryCache(new MemoryCacheOptions());

            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा" });
            db.Customers.AddRange(
                new Customer
                {
                    CustomerID = 1,
                    BranchID = 1,
                    CIFNo = "CIF001",
                    LegacyCustomerNo = "101",
                    FirstName = "राजेश",
                    LastName = "देशमुख",
                    MobileNo = "9876543210",
                    Village = "पुणे",
                    Status = "Active",
                    IsDeleted = false
                },
                new Customer
                {
                    CustomerID = 2,
                    BranchID = 1,
                    CIFNo = "CIF002",
                    FirstName = "बंद",
                    LastName = "खातेदार",
                    Status = "Closed",
                    IsDeleted = false
                },
                new Customer
                {
                    CustomerID = 3,
                    BranchID = 1,
                    CIFNo = "CIF003",
                    FirstName = "मायग्रेटेड",
                    LastName = "खातेदार",
                    Status = "",
                    IsDeleted = false
                },
                new Customer
                {
                    CustomerID = 4,
                    BranchID = 1,
                    CIFNo = "CIF004",
                    FirstName = "मराठी",
                    LastName = "सक्रिय",
                    Status = "सक्रिय",
                    IsDeleted = false
                }
            );
            db.Members.Add(new Member
            {
                MemberID = 10,
                CustomerID = 1,
                BranchID = 1,
                MemberCode = "MEM-001",
                Status = "Active"
            });
            await db.SaveChangesAsync();

            var controller = new CustomersController(db, cache)
            {
                ControllerContext = CreateAuthContext(branchId: 1, isHeadOffice: true)
            };

            var res = await controller.GetCustomers(status: "Active", lightweight: true);
            var ok = Assert.IsType<OkObjectResult>(res.Result);
            var arr = ToJson(ok.Value!);

            Assert.Equal(3, arr.GetArrayLength());
            var item = arr[0];
            Assert.Equal("CIF001", item.GetProperty("cifNo").GetString());
            Assert.Equal("MEM-001", item.GetProperty("memberCode").GetString());
            Assert.Equal("3", controller.Response.Headers["X-Total-Count"].ToString());
        }

        [Fact]
        public async Task LoanAccounts_LightweightAndOpeningBalanceFilter_ReturnsProjectedGraphWithCollateralCategory()
        {
            using var db = CreateDbContext(nameof(LoanAccounts_LightweightAndOpeningBalanceFilter_ReturnsProjectedGraphWithCollateralCategory));

            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा" });
            db.LoanRates.Add(new LoanRate
            {
                LoanRateID = 1,
                LoanCode = "GL01",
                LoanType = "सोने तारण कर्ज",
                ShortName = "Gold Loan",
                InterestRate = 10m,
                CollateralCategory = "Gold",
                IsActive = true
            });
            db.Customers.Add(new Customer
            {
                CustomerID = 1,
                BranchID = 1,
                CIFNo = "CIF010",
                FirstName = "सुनील",
                LastName = "कदम",
                Status = "Active"
            });
            db.LoanAccounts.AddRange(
                new LoanAccount
                {
                    LoanAccountID = 1,
                    BranchID = 1,
                    CustomerID = 1,
                    LoanRateID = 1,
                    LoanAccountNo = "00120100000001",
                    OpeningDate = new DateTime(2026, 4, 1),
                    PrincipalBalance = 75000m,
                    SanctionedAmount = 75000m,
                    IsOpeningBalance = true,
                    Status = "Active"
                },
                new LoanAccount
                {
                    LoanAccountID = 2,
                    BranchID = 1,
                    CustomerID = 1,
                    LoanRateID = 1,
                    LoanAccountNo = "00120100000002",
                    OpeningDate = new DateTime(2026, 5, 1),
                    PrincipalBalance = 25000m,
                    SanctionedAmount = 25000m,
                    IsOpeningBalance = false,
                    Status = "Active"
                }
            );
            await db.SaveChangesAsync();

            var controller = new LoanAccountsController(db)
            {
                ControllerContext = CreateAuthContext(branchId: 1, isHeadOffice: true)
            };

            var res = await controller.GetLoanAccounts(branchId: 1, status: "Active", lightweight: true, isOpeningBalance: true);
            var accounts = Assert.IsAssignableFrom<IEnumerable<LoanAccount>>(res.Value).ToList();

            Assert.Single(accounts);
            Assert.Equal("00120100000001", accounts[0].LoanAccountNo);
            Assert.NotNull(accounts[0].Customer);
            Assert.Equal("सुनील", accounts[0].Customer!.FirstName);
            Assert.NotNull(accounts[0].LoanRate);
            Assert.Equal("Gold", accounts[0].LoanRate!.CollateralCategory);
            Assert.NotNull(accounts[0].Branch);
        }

        [Fact]
        public async Task LoanDisbursements_SupportsPaginationSearchAndXTotalCountHeader()
        {
            using var db = CreateDbContext(nameof(LoanDisbursements_SupportsPaginationSearchAndXTotalCountHeader));

            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा" });
            db.LoanRates.Add(new LoanRate { LoanRateID = 1, LoanCode = "LN01", LoanType = "वैयक्तिक कर्ज", ShortName = "Personal", InterestRate = 12m, IsActive = true });
            db.Customers.AddRange(
                new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF001", FirstName = "प्रदीप", LastName = "पवार", Status = "Active" },
                new Customer { CustomerID = 2, BranchID = 1, CIFNo = "CIF002", FirstName = "निलेश", LastName = "शिंदे", Status = "Active" }
            );
            db.LoanAccounts.AddRange(
                new LoanAccount { LoanAccountID = 1, BranchID = 1, CustomerID = 1, LoanRateID = 1, LoanAccountNo = "00120100000001", OpeningDate = new DateTime(2026, 4, 1), Status = "Active" },
                new LoanAccount { LoanAccountID = 2, BranchID = 1, CustomerID = 2, LoanRateID = 1, LoanAccountNo = "00120100000002", OpeningDate = new DateTime(2026, 4, 1), Status = "Active" }
            );
            db.LoanDisbursements.AddRange(
                new LoanDisbursement { LoanDisbursementID = 1, BranchID = 1, LoanAccountID = 1, DisbursementDate = new DateTime(2026, 5, 1), SanctionedAmount = 50000m, DisbursementAmount = 50000m, NetAmountPaid = 48000m, PaymentMode = "Cash" },
                new LoanDisbursement { LoanDisbursementID = 2, BranchID = 1, LoanAccountID = 1, DisbursementDate = new DateTime(2026, 5, 10), SanctionedAmount = 50000m, DisbursementAmount = 10000m, NetAmountPaid = 10000m, PaymentMode = "Bank" },
                new LoanDisbursement { LoanDisbursementID = 3, BranchID = 1, LoanAccountID = 2, DisbursementDate = new DateTime(2026, 5, 15), SanctionedAmount = 30000m, DisbursementAmount = 30000m, NetAmountPaid = 29000m, PaymentMode = "Cash" }
            );
            await db.SaveChangesAsync();

            var controller = new LoanDisbursementsController(db)
            {
                ControllerContext = CreateAuthContext(branchId: 1, isHeadOffice: true)
            };

            // Paginated fetch (page=1, pageSize=2)
            var pagedRes = await controller.GetLoanDisbursements(branchId: 1, page: 1, pageSize: 2);
            var pagedList = Assert.IsAssignableFrom<IEnumerable<LoanDisbursement>>(pagedRes.Value).ToList();
            Assert.Equal(2, pagedList.Count);
            Assert.Equal("3", controller.Response.Headers["X-Total-Count"].ToString());
            Assert.Equal(3, pagedList[0].LoanDisbursementID);

            // Search filter ("प्रदीप")
            var searchRes = await controller.GetLoanDisbursements(branchId: 1, page: 1, pageSize: 10, search: "प्रदीप");
            var searchList = Assert.IsAssignableFrom<IEnumerable<LoanDisbursement>>(searchRes.Value).ToList();
            Assert.Equal(2, searchList.Count);
            Assert.Equal("2", controller.Response.Headers["X-Total-Count"].ToString());
        }

        [Fact]
        public async Task LoanDisbursements_PartialLoanType_FullName_AndGuarantorSearch_WorkAccurately()
        {
            using var db = CreateDbContext(nameof(LoanDisbursements_PartialLoanType_FullName_AndGuarantorSearch_WorkAccurately));

            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा" });
            db.LoanRates.AddRange(
                new LoanRate { LoanRateID = 1, LoanCode = "GL01", LoanType = "सोने तारण कर्ज", ShortName = "Gold", InterestRate = 10m, IsActive = true },
                new LoanRate { LoanRateID = 2, LoanCode = "PL01", LoanType = "वैयक्तिक कर्ज", ShortName = "Personal", InterestRate = 13m, IsActive = true }
            );
            db.Customers.AddRange(
                new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF101", FirstName = "अमित", LastName = "पाटील", Status = "Active" },
                new Customer { CustomerID = 2, BranchID = 1, CIFNo = "CIF102", FirstName = "रोहित", LastName = "जोशी", Status = "Active" },
                new Customer { CustomerID = 3, BranchID = 1, CIFNo = "CIF103", FirstName = "लक्ष्मण", LastName = "अनुसे", Status = "Active" }
            );
            db.LoanAccounts.AddRange(
                new LoanAccount { LoanAccountID = 1, BranchID = 1, CustomerID = 1, Guarantor1CustomerID = 3, LoanRateID = 1, LoanAccountNo = "00120100000001", OpeningDate = new DateTime(2026, 4, 1), Status = "Active" },
                new LoanAccount { LoanAccountID = 2, BranchID = 1, CustomerID = 2, LoanRateID = 2, LoanAccountNo = "00120100000002", OpeningDate = new DateTime(2026, 4, 1), Status = "Active" }
            );
            db.LoanDisbursements.AddRange(
                new LoanDisbursement { LoanDisbursementID = 1, BranchID = 1, LoanAccountID = 1, DisbursementDate = new DateTime(2026, 5, 1), SanctionedAmount = 50000m, DisbursementAmount = 50000m, NetAmountPaid = 49000m, PaymentMode = "Cash" },
                new LoanDisbursement { LoanDisbursementID = 2, BranchID = 1, LoanAccountID = 2, DisbursementDate = new DateTime(2026, 5, 2), SanctionedAmount = 25000m, DisbursementAmount = 25000m, NetAmountPaid = 24000m, PaymentMode = "Bank" }
            );
            await db.SaveChangesAsync();

            var controller = new LoanDisbursementsController(db)
            {
                ControllerContext = CreateAuthContext(branchId: 1, isHeadOffice: true)
            };

            // Partial loanType ("सोने" -> matches "सोने तारण कर्ज")
            var goldRes = await controller.GetLoanDisbursements(branchId: 1, page: 1, pageSize: 50, loanType: "सोने");
            var goldList = Assert.IsAssignableFrom<IEnumerable<LoanDisbursement>>(goldRes.Value).ToList();
            Assert.Single(goldList);
            Assert.Equal(1, goldList[0].LoanDisbursementID);

            // Full name ("अमित पाटील")
            var fullNameRes = await controller.GetLoanDisbursements(branchId: 1, page: 1, pageSize: 50, search: "अमित पाटील");
            var fullNameList = Assert.IsAssignableFrom<IEnumerable<LoanDisbursement>>(fullNameRes.Value).ToList();
            Assert.Single(fullNameList);
            Assert.Equal(1, fullNameList[0].LoanDisbursementID);

            // Guarantor search ("लक्ष्मण अनुसे")
            var guarantorRes = await controller.GetLoanDisbursements(branchId: 1, page: 1, pageSize: 50, search: "लक्ष्मण अनुसे");
            var guarantorList = Assert.IsAssignableFrom<IEnumerable<LoanDisbursement>>(guarantorRes.Value).ToList();
            Assert.Single(guarantorList);
            Assert.Equal(1, guarantorList[0].LoanDisbursementID);
        }

        [Fact]
        public async Task LoanCollections_OnlyWaiversAndFullNameSearch_ReturnsAllWaiversBeyondDefault50()
        {
            using var db = CreateDbContext(nameof(LoanCollections_OnlyWaiversAndFullNameSearch_ReturnsAllWaiversBeyondDefault50));
            using var cache = new MemoryCache(new MemoryCacheOptions());

            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा" });
            db.LoanRates.Add(new LoanRate { LoanRateID = 1, LoanCode = "LN01", LoanType = "वैयक्तिक कर्ज", InterestRate = 12m, IsActive = true });
            db.Customers.Add(new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF001", FirstName = "संतोष", LastName = "कुलकर्णी", Status = "Active" });
            db.LoanAccounts.Add(new LoanAccount { LoanAccountID = 10, BranchID = 1, CustomerID = 1, LoanRateID = 1, LoanAccountNo = "00120100000010", OpeningDate = new DateTime(2026, 4, 1), Status = "Active" });

            // Seed 1 old OTS waiver followed by 55 newer regular receipts
            db.LoanCollections.Add(new LoanCollection
            {
                LoanCollectionID = 1,
                BranchID = 1,
                LoanAccountID = 10,
                CollectionDate = new DateTime(2026, 4, 10),
                ReceiptNo = "REC-OTS-1",
                TotalAmountReceived = 1000m,
                InterestWaived = 250m,
                IsOTS = true,
                PaymentMode = "Cash"
            });
            for (int i = 2; i <= 56; i++)
            {
                db.LoanCollections.Add(new LoanCollection
                {
                    LoanCollectionID = i,
                    BranchID = 1,
                    LoanAccountID = 10,
                    CollectionDate = new DateTime(2026, 5, 1).AddDays(i % 20),
                    ReceiptNo = $"REC-{i:D3}",
                    TotalAmountReceived = 500m,
                    PaymentMode = "Cash"
                });
            }
            await db.SaveChangesAsync();

            var controller = new LoanCollectionsController(db, new VoucherRollbackAndDeleteService(db), cache)
            {
                ControllerContext = CreateAuthContext(branchId: 1, isHeadOffice: true)
            };

            // onlyWaivers=true&pageSize=0 must find the old waiver beyond the latest 50 receipts!
            var waiverRes = await controller.GetLoanCollections(branchId: 1, pageSize: 0, onlyWaivers: true);
            var waiverList = Assert.IsAssignableFrom<IEnumerable<LoanCollection>>(waiverRes.Value).ToList();
            Assert.Single(waiverList);
            Assert.Equal("REC-OTS-1", waiverList[0].ReceiptNo);

            // Full name search ("संतोष कुलकर्णी")
            var nameRes = await controller.GetLoanCollections(branchId: 1, page: 1, pageSize: 5, search: "संतोष कुलकर्णी");
            var nameList = Assert.IsAssignableFrom<IEnumerable<LoanCollection>>(nameRes.Value).ToList();
            Assert.Equal(5, nameList.Count);
            Assert.Equal("56", controller.Response.Headers["X-Total-Count"].ToString());
        }

        [Fact]
        public async Task LoanAccounts_Lightweight_PopulatesExactOpeningDisbursedAmount_NotSanctionedFallback()
        {
            using var db = CreateDbContext(nameof(LoanAccounts_Lightweight_PopulatesExactOpeningDisbursedAmount_NotSanctionedFallback));

            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा" });
            db.LoanRates.Add(new LoanRate { LoanRateID = 1, LoanCode = "LN01", LoanType = "वैयक्तिक कर्ज", InterestRate = 12m, IsActive = true });
            db.Customers.Add(new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF001", FirstName = "अजय", LastName = "माने", Status = "Active" });
            db.LoanAccounts.Add(new LoanAccount
            {
                LoanAccountID = 1,
                BranchID = 1,
                CustomerID = 1,
                LoanRateID = 1,
                LoanAccountNo = "00120100000001",
                OpeningDate = new DateTime(2026, 3, 31),
                SanctionedAmount = 100000m,
                PrincipalBalance = 65000m,
                IsOpeningBalance = true,
                Status = "Active"
            });
            db.LoanDisbursements.Add(new LoanDisbursement
            {
                LoanDisbursementID = 1,
                BranchID = 1,
                LoanAccountID = 1,
                DisbursementDate = new DateTime(2025, 10, 1),
                SanctionedAmount = 100000m,
                DisbursementAmount = 80000m,
                NetAmountPaid = 80000m,
                PaymentMode = "Opening Balance",
                Remarks = "Opening Balance Entry"
            });
            await db.SaveChangesAsync();

            var controller = new LoanAccountsController(db)
            {
                ControllerContext = CreateAuthContext(branchId: 1, isHeadOffice: true)
            };

            var res = await controller.GetLoanAccounts(branchId: 1, lightweight: true, isOpeningBalance: true);
            var accounts = Assert.IsAssignableFrom<IEnumerable<LoanAccount>>(res.Value).ToList();
            Assert.Single(accounts);
            Assert.Equal(80000m, accounts[0].DisbursedAmount);
        }

        [Fact]
        public async Task LoanApplications_PendingDisbursements_ExcludesRejectedVouchersAndCompletedApps()
        {
            using var db = CreateDbContext(nameof(LoanApplications_PendingDisbursements_ExcludesRejectedVouchersAndCompletedApps));

            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा" });
            db.LoanRates.Add(new LoanRate { LoanRateID = 1, LoanCode = "LN01", LoanType = "वैयक्तिक कर्ज", InterestRate = 12m, IsActive = true });
            db.Customers.Add(new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF001", FirstName = "विजय", LastName = "सावंत", Status = "Active" });

            db.LoanApplications.AddRange(
                new LoanApplication
                {
                    LoanApplicationID = 1,
                    BranchID = 1,
                    CustomerID = 1,
                    LoanRateID = 1,
                    ApplicationNo = "APP-1",
                    ApplicationDate = new DateTime(2026, 5, 1),
                    RequestedAmount = 50000m,
                    SanctionedAmount = 50000m,
                    SanctionStatus = "Sanctioned",
                    SanctionDate = new DateTime(2026, 5, 2)
                },
                new LoanApplication
                {
                    LoanApplicationID = 2,
                    BranchID = 1,
                    CustomerID = 1,
                    LoanRateID = 1,
                    ApplicationNo = "APP-2",
                    ApplicationDate = new DateTime(2026, 5, 1),
                    RequestedAmount = 40000m,
                    SanctionedAmount = 40000m,
                    SanctionStatus = "Sanctioned",
                    SanctionDate = new DateTime(2026, 5, 2)
                }
            );
            db.Vouchers.AddRange(
                new Voucher { VoucherID = 10, BranchID = 1, VoucherNo = "V-10", VoucherDate = new DateTime(2026, 5, 3), VoucherType = "Payment", Status = "Rejected" },
                new Voucher { VoucherID = 11, BranchID = 1, VoucherNo = "V-11", VoucherDate = new DateTime(2026, 5, 3), VoucherType = "Payment", Status = "Approved" }
            );
            db.LoanAccounts.AddRange(
                new LoanAccount { LoanAccountID = 10, BranchID = 1, LoanApplicationID = 1, CustomerID = 1, LoanRateID = 1, LoanAccountNo = "00120100000010", OpeningDate = new DateTime(2026, 5, 3), SanctionedAmount = 50000m, PrincipalBalance = 0m, Status = "Active" },
                new LoanAccount { LoanAccountID = 11, BranchID = 1, LoanApplicationID = 2, CustomerID = 1, LoanRateID = 1, LoanAccountNo = "00120100000011", OpeningDate = new DateTime(2026, 5, 3), SanctionedAmount = 40000m, PrincipalBalance = 40000m, Status = "Active" }
            );
            db.LoanDisbursements.AddRange(
                // App 1 has only a REJECTED voucher disbursement -> must STILL be pending!
                new LoanDisbursement { LoanDisbursementID = 10, BranchID = 1, LoanAccountID = 10, VoucherID = 10, DisbursementDate = new DateTime(2026, 5, 3), SanctionedAmount = 50000m, DisbursementAmount = 50000m, NetAmountPaid = 50000m, PaymentMode = "Cash" },
                // App 2 is fully disbursed with Approved voucher -> must be excluded!
                new LoanDisbursement { LoanDisbursementID = 11, BranchID = 1, LoanAccountID = 11, VoucherID = 11, DisbursementDate = new DateTime(2026, 5, 3), SanctionedAmount = 40000m, DisbursementAmount = 40000m, NetAmountPaid = 40000m, PaymentMode = "Cash" }
            );
            await db.SaveChangesAsync();

            var controller = new LoanApplicationsController(db)
            {
                ControllerContext = CreateAuthContext(branchId: 1, isHeadOffice: true)
            };

            var res = await controller.GetPendingDisbursements(branchId: 1);
            var ok = Assert.IsType<OkObjectResult>(res.Result);
            var pending = Assert.IsAssignableFrom<IEnumerable<LoanApplication>>(ok.Value).ToList();

            Assert.Single(pending);
            Assert.Equal(1, pending[0].LoanApplicationID);
        }

        [Fact]
        public async Task Customers_LightweightPaged_PreservesFullXTotalCountOnCacheHit()
        {
            using var db = CreateDbContext(nameof(Customers_LightweightPaged_PreservesFullXTotalCountOnCacheHit));
            using var cache = new MemoryCache(new MemoryCacheOptions());

            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा" });
            db.Customers.AddRange(
                new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF001", FirstName = "ग्राहक१", LastName = "अ", Status = "Active", IsDeleted = false },
                new Customer { CustomerID = 2, BranchID = 1, CIFNo = "CIF002", FirstName = "ग्राहक२", LastName = "ब", Status = "Active", IsDeleted = false },
                new Customer { CustomerID = 3, BranchID = 1, CIFNo = "CIF003", FirstName = "ग्राहक३", LastName = "क", Status = "Active", IsDeleted = false }
            );
            await db.SaveChangesAsync();

            var controller = new CustomersController(db, cache)
            {
                ControllerContext = CreateAuthContext(branchId: 1, isHeadOffice: true)
            };

            // First call (Cache MISS)
            var res1 = await controller.GetCustomers(status: "Active", page: 1, pageSize: 1, lightweight: true);
            var ok1 = Assert.IsType<OkObjectResult>(res1.Result);
            Assert.Equal(1, ToJson(ok1.Value!).GetArrayLength());
            Assert.Equal("3", controller.Response.Headers["X-Total-Count"].ToString());

            // Second call (Cache HIT) - X-Total-Count must STILL be 3 (not 1)!
            controller.Response.Headers.Remove("X-Total-Count");
            var res2 = await controller.GetCustomers(status: "Active", page: 1, pageSize: 1, lightweight: true);
            var ok2 = Assert.IsType<OkObjectResult>(res2.Result);
            Assert.Equal(1, ToJson(ok2.Value!).GetArrayLength());
            Assert.Equal("3", controller.Response.Headers["X-Total-Count"].ToString());
        }

        [Fact]
        public async Task LedgersController_PostLedger_ImmediatelyInvalidatesFeeLedgersCache()
        {
            using var db = CreateDbContext(nameof(LedgersController_PostLedger_ImmediatelyInvalidatesFeeLedgersCache));
            using var cache = new MemoryCache(new MemoryCacheOptions());

            db.AccountGroups.Add(new AccountGroup { GroupID = 1, GroupName = "इतर उत्पन्न", NatureOfGroup = "Income" });
            db.Ledgers.Add(new Ledger { LedgerID = 501, LedgerCode = "501", LedgerName = "नोटीस फी", AccountType = "Income", GroupID = 1, IsActive = true });
            await db.SaveChangesAsync();

            var loanColCtrl = new LoanCollectionsController(db, new VoucherRollbackAndDeleteService(db), cache)
            {
                ControllerContext = CreateAuthContext()
            };

            // Warm cache (1 ledger)
            var res1 = await loanColCtrl.GetFeeIncomeLedgers();
            var list1 = Assert.IsAssignableFrom<IEnumerable<Ledger>>(res1.Value ?? (res1.Result as OkObjectResult)?.Value).ToList();
            Assert.Single(list1);

            // Create new income ledger via LedgersController with same IMemoryCache -> must invalidate cache!
            var ledgersCtrl = new LedgersController(db, cache)
            {
                ControllerContext = CreateAuthContext()
            };
            await ledgersCtrl.PostLedger(new Ledger
            {
                LedgerID = 502,
                LedgerCode = "502",
                LedgerName = "कायदेशीर नोटीस शुल्क",
                AccountType = "Income",
                GroupID = 1,
                IsActive = true
            });

            // Immediately re-query fee-ledgers -> must see 2 ledgers!
            var res2 = await loanColCtrl.GetFeeIncomeLedgers();
            var list2 = Assert.IsAssignableFrom<IEnumerable<Ledger>>(res2.Value ?? (res2.Result as OkObjectResult)?.Value).ToList();
            Assert.Equal(2, list2.Count);
            Assert.Contains(list2, l => l.LedgerID == 502);
        }
    }
}
