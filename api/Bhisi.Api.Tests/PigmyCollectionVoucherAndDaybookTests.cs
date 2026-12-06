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
using Bhisi.Api.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Caching.Memory;
using Xunit;

namespace Bhisi.Api.Tests
{
    public class PigmyCollectionVoucherAndDaybookTests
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

        private static ControllerContext CreateHoControllerContext(int userId = 1)
        {
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.NameIdentifier, userId.ToString()),
                new Claim("UserID", userId.ToString()),
                new Claim(ClaimTypes.Name, "admin"),
                new Claim(ClaimTypes.Role, "Admin"),
                new Claim("BranchID", "1"),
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

        private static JsonElement ParseJson(IActionResult result)
        {
            var ok = Assert.IsType<OkObjectResult>(result);
            var json = JsonSerializer.Serialize(ok.Value, JsonOpts);
            using var doc = JsonDocument.Parse(json);
            return doc.RootElement.Clone();
        }

        private static T UnwrapActionResult<T>(ActionResult<T> actionResult)
        {
            if (actionResult.Value != null) return actionResult.Value;
            var ok = Assert.IsType<OkObjectResult>(actionResult.Result);
            return Assert.IsType<T>(ok.Value);
        }

        private static void SeedPigmyEnvironment(AppDbContext db)
        {
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-27",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true
            });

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
                new AccountGroup { GroupID = 14, GroupName = "इतर ठेवी", NatureOfGroup = "Liabilities", ParentGroupID = null },
                new AccountGroup { GroupID = 31, GroupName = "हातावरील रोख शिल्लक", NatureOfGroup = "Assets", ParentGroupID = null },
                new AccountGroup { GroupID = 33, GroupName = "करंट खाते", NatureOfGroup = "Assets", ParentGroupID = null }
            );

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 158, LedgerName = "हाता. रोख शिल्लक मेन शाखा", GroupID = 31, AccountType = "Cash In Hand", IsActive = true },
                new Ledger { LedgerID = 168, LedgerName = "जिल्हा मध्यवर्ती चालू खाते", GroupID = 33, AccountType = "Bank Account", IsActive = true },
                new Ledger { LedgerID = 47, LedgerName = "पिग्मी ठेव योजना १", GroupID = 14, AccountType = "GL", IsActive = true },
                new Ledger { LedgerID = 65, LedgerName = "पिग्मी ठेव योजना २", GroupID = 14, AccountType = "GL", IsActive = true }
            );

            db.PigmySchemes.AddRange(
                new PigmyScheme { PigmySchemeID = 1, SchemeCode = "301", SchemeName = "पिग्मी जोतिर्लिंग ठेव", PigmyLiabilityLedgerID = 47, Status = "Active" },
                new PigmyScheme { PigmySchemeID = 2, SchemeCode = "302", SchemeName = "विशेष पिग्मी ठेव", PigmyLiabilityLedgerID = 65, Status = "Active" }
            );

            db.PigmyAgents.Add(new PigmyAgent
            {
                PigmyAgentID = 1,
                AgentName = "आदित्य दिनकर खोत",
                BranchID = 1,
                MaxCashLimit = 20000m,
                Status = "Active"
            });

            db.Customers.AddRange(
                new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF001", FirstName = "विनायक", MiddleName = "महादेव", LastName = "पाटील", Status = "Active" },
                new Customer { CustomerID = 2, BranchID = 1, CIFNo = "CIF002", FirstName = "सागर", MiddleName = "मारुती", LastName = "खोत", Status = "Active" },
                new Customer { CustomerID = 3, BranchID = 1, CIFNo = "CIF003", FirstName = "किसन", MiddleName = "शंकर", LastName = "माळी", Status = "Active" }
            );

            db.PigmyAccounts.AddRange(
                new PigmyAccount
                {
                    PigmyAccountID = 1,
                    BranchID = 1,
                    CustomerID = 1,
                    PigmySchemeID = 1,
                    PigmyAgentID = 1,
                    AccountNo = "00130100000608",
                    LegacyAccountNumber = "134",
                    OpeningDate = new DateTime(2026, 4, 1),
                    MaturityDate = new DateTime(2027, 4, 1),
                    TotalDepositedAmount = 2000m,
                    Status = "Active"
                },
                new PigmyAccount
                {
                    PigmyAccountID = 2,
                    BranchID = 1,
                    CustomerID = 2,
                    PigmySchemeID = 1,
                    PigmyAgentID = 1,
                    AccountNo = "00130100000590",
                    LegacyAccountNumber = "133",
                    OpeningDate = new DateTime(2026, 4, 1),
                    MaturityDate = new DateTime(2027, 4, 1),
                    TotalDepositedAmount = 5000m,
                    Status = "Active"
                },
                new PigmyAccount
                {
                    PigmyAccountID = 3,
                    BranchID = 1,
                    CustomerID = 3,
                    PigmySchemeID = 2,
                    PigmyAgentID = 1,
                    AccountNo = "00130200000569",
                    LegacyAccountNumber = "126",
                    OpeningDate = new DateTime(2026, 4, 1),
                    MaturityDate = new DateTime(2027, 4, 1),
                    TotalDepositedAmount = 1000m,
                    Status = "Active"
                }
            );

            db.PigmyTransactions.AddRange(
                new PigmyTransaction { PigmyAccountID = 1, TransactionDate = new DateTime(2026, 4, 1), ValueDate = new DateTime(2026, 4, 1), TransactionType = "OPENING_BALANCE", CrAmount = 2000m, BalanceAmount = 2000m, Narration = "Opening" },
                new PigmyTransaction { PigmyAccountID = 2, TransactionDate = new DateTime(2026, 4, 1), ValueDate = new DateTime(2026, 4, 1), TransactionType = "OPENING_BALANCE", CrAmount = 5000m, BalanceAmount = 5000m, Narration = "Opening" },
                new PigmyTransaction { PigmyAccountID = 3, TransactionDate = new DateTime(2026, 4, 1), ValueDate = new DateTime(2026, 4, 1), TransactionType = "OPENING_BALANCE", CrAmount = 1000m, BalanceAmount = 1000m, Narration = "Opening" }
            );
        }

        [Fact]
        public async Task SingleManualCollection_CashAndBank_AppearInPendingVouchers_AndInDaybookUponApproval()
        {
            using var db = CreateDbContext(nameof(SingleManualCollection_CashAndBank_AppearInPendingVouchers_AndInDaybookUponApproval));
            SeedPigmyEnvironment(db);
            await db.SaveChangesAsync();

            var colCtrl = new PigmyCollectionsController(db) { ControllerContext = CreateHoControllerContext() };
            var postCtrl = new VoucherPostingController(db, new VoucherRollbackAndDeleteService(db)) { ControllerContext = CreateHoControllerContext() };
            var repCtrl = new ReportsController(db, new MemoryCache(new MemoryCacheOptions())) { ControllerContext = CreateHoControllerContext() };

            DateTime colDate = new DateTime(2026, 6, 30);

            // 1. Single Manual Cash Collection ₹500 on Account 1
            var cashRes = ParseJson(await colCtrl.ProcessManualCollection(new PigmyCollectionsController.ManualCollectionDto
            {
                PigmyAccountId = 1,
                AgentId = 1,
                CollectionDate = colDate,
                CollectionAmount = 500m,
                PaymentMode = "Cash"
            }));
            int cashVoucherId = cashRes.GetProperty("voucherId").GetInt32();
            string cashVoucherNo = cashRes.GetProperty("voucherNo").GetString()!;
            Assert.StartsWith("REC-PG-MAN-", cashVoucherNo);

            // 2. Single Manual Bank Collection ₹750 on Account 2
            var bankRes = ParseJson(await colCtrl.ProcessManualCollection(new PigmyCollectionsController.ManualCollectionDto
            {
                PigmyAccountId = 2,
                AgentId = 1,
                CollectionDate = colDate,
                CollectionAmount = 750m,
                PaymentMode = "Bank",
                BankLedgerId = 168
            }));
            int bankVoucherId = bankRes.GetProperty("voucherId").GetInt32();
            string bankVoucherNo = bankRes.GetProperty("voucherNo").GetString()!;
            Assert.StartsWith("REC-PG-MAN-", bankVoucherNo);

            // 3. Both MUST appear in VoucherPosting/Unposted (Pass Voucher queue!)
            var pendingRes = await postCtrl.GetUnpostedVouchers(branchId: 1, voucherDate: colDate, allDates: false);
            var pendingList = Assert.IsAssignableFrom<IEnumerable<Voucher>>(pendingRes.Value).ToList();
            Assert.Equal(2, pendingList.Count);
            Assert.Contains(pendingList, v => v.VoucherID == cashVoucherId && v.TotalAmount == 500m);
            Assert.Contains(pendingList, v => v.VoucherID == bankVoucherId && v.TotalAmount == 750m);

            // Before passing, Approved Daybook has 0 receipt entries
            var daybookBefore = UnwrapActionResult(await repCtrl.GetDaybook(colDate, colDate, 1, "approved"));
            Assert.Empty(daybookBefore.Receipts);

            // 4. Pass both vouchers via VoucherPosting/Post
            var passOk = ParseJson(await postCtrl.PostVouchers(new VoucherPostingController.PostVouchersRequest
            {
                VoucherIds = new List<int> { cashVoucherId, bankVoucherId },
                BusinessDate = colDate
            }));
            Assert.Equal(2, passOk.GetProperty("postedCount").GetInt32());

            // 5. Approved Daybook now shows ₹500 Cash Receipt and ₹750 Transfer/Bank Receipt under Ledger 47!
            var daybookAfter = UnwrapActionResult(await repCtrl.GetDaybook(colDate, colDate, 1, "approved"));
            var pigmyGroup = Assert.Single(daybookAfter.Receipts, g => g.LedgerId == 47);
            Assert.Equal(500m, pigmyGroup.TotalCash);
            Assert.Equal(750m, pigmyGroup.TotalTransfer);
            Assert.Equal(2, pigmyGroup.Entries.Count);
        }

        [Fact]
        public async Task BulkManualCollection_MultiSchemeSheet_GeneratesSingleConsolidatedBulkVoucher_AppearsInPassVoucherAndDaybook()
        {
            using var db = CreateDbContext(nameof(BulkManualCollection_MultiSchemeSheet_GeneratesSingleConsolidatedBulkVoucher_AppearsInPassVoucherAndDaybook));
            SeedPigmyEnvironment(db);
            await db.SaveChangesAsync();

            var colCtrl = new PigmyCollectionsController(db) { ControllerContext = CreateHoControllerContext() };
            var postCtrl = new VoucherPostingController(db, new VoucherRollbackAndDeleteService(db)) { ControllerContext = CreateHoControllerContext() };
            var repCtrl = new ReportsController(db, new MemoryCache(new MemoryCacheOptions())) { ControllerContext = CreateHoControllerContext() };

            DateTime colDate = new DateTime(2026, 6, 30);

            // Submit Daily Bulk Sheet across 3 accounts (2 schemes: Ledger 47 = 400 + 600 = 1000, Ledger 65 = 500 -> Total 1500)
            var bulkRes = ParseJson(await colCtrl.ProcessBulkManualCollection(new PigmyCollectionsController.BulkManualCollectionRequestDto
            {
                AgentId = 1,
                CollectionDate = colDate,
                PaymentMode = "Cash",
                Items = new List<PigmyCollectionsController.BulkManualItemDto>
                {
                    new() { PigmyAccountId = 1, CollectionAmount = 400m },
                    new() { PigmyAccountId = 2, CollectionAmount = 600m },
                    new() { PigmyAccountId = 3, CollectionAmount = 500m }
                }
            }));

            Assert.Equal(3, bulkRes.GetProperty("processedCount").GetInt32());
            Assert.Equal(1500m, bulkRes.GetProperty("totalAmount").GetDecimal());
            string bulkVoucherNo = bulkRes.GetProperty("voucherNo").GetString()!;
            Assert.StartsWith("REC-PG-BULK-", bulkVoucherNo);
            int bulkVoucherId = bulkRes.GetProperty("voucherIds")[0].GetInt32();

            // 1. Appears as ONE consolidated Pending voucher in Pass Voucher queue!
            var pendingRes = await postCtrl.GetUnpostedVouchers(branchId: 1, voucherDate: colDate, allDates: false);
            var pendingVoucher = Assert.Single(Assert.IsAssignableFrom<IEnumerable<Voucher>>(pendingRes.Value));
            Assert.Equal(bulkVoucherId, pendingVoucher.VoucherID);
            Assert.Equal(1500m, pendingVoucher.TotalAmount);

            // 2. GetCollectionByVoucher returns isBulkVoucher == true with all 3 accounts for Checker Inspection
            var inspectJson = ParseJson(await colCtrl.GetCollectionByVoucher(bulkVoucherId));
            Assert.True(inspectJson.GetProperty("isBulkVoucher").GetBoolean());
            Assert.Equal(3, inspectJson.GetProperty("collections").GetArrayLength());

            // 3. Pass the bulk voucher -> appears in Daybook under Ledger 47 (₹1,000) and Ledger 65 (₹500)!
            await postCtrl.PostVouchers(new VoucherPostingController.PostVouchersRequest
            {
                VoucherIds = new List<int> { bulkVoucherId },
                BusinessDate = colDate
            });

            var daybook = UnwrapActionResult(await repCtrl.GetDaybook(colDate, colDate, 1, "approved"));
            var g47 = Assert.Single(daybook.Receipts, g => g.LedgerId == 47);
            var g65 = Assert.Single(daybook.Receipts, g => g.LedgerId == 65);
            Assert.Equal(1000m, g47.TotalCash);
            Assert.Equal(500m, g65.TotalCash);
            Assert.Single(g47.Entries); // 1 consolidated entry per scheme ledger!
            Assert.Single(g65.Entries);
        }

        [Fact]
        public async Task DirectManualAndBulkVouchers_DoNotInflateAgentDayBookUnremittedCash_OrLockAgent()
        {
            using var db = CreateDbContext(nameof(DirectManualAndBulkVouchers_DoNotInflateAgentDayBookUnremittedCash_OrLockAgent));
            SeedPigmyEnvironment(db);
            await db.SaveChangesAsync();

            var colCtrl = new PigmyCollectionsController(db) { ControllerContext = CreateHoControllerContext() };
            var dayBookCtrl = new AgentDayBookController(db) { ControllerContext = CreateHoControllerContext() };
            var lockService = new AgentLockService(db);

            DateTime colDate = new DateTime(2026, 6, 30);

            // Submit ₹25,000 (> ₹20,000 agent cash limit!) directly via BulkManual at branch counter
            await colCtrl.ProcessBulkManualCollection(new PigmyCollectionsController.BulkManualCollectionRequestDto
            {
                AgentId = 1,
                CollectionDate = colDate,
                PaymentMode = "Cash",
                Items = new List<PigmyCollectionsController.BulkManualItemDto>
                {
                    new() { PigmyAccountId = 1, CollectionAmount = 15000m },
                    new() { PigmyAccountId = 2, CollectionAmount = 10000m }
                }
            });

            // 1. AgentDayBook Summary shows ₹0 unremitted pending cash (prevents double voucher!)
            var summaryAction = await dayBookCtrl.GetSummary(1, colDate, colDate, colDate, colDate);
            var okRes = Assert.IsType<OkObjectResult>(summaryAction.Result);
            var summary = Assert.IsType<AgentDayBookController.DayBookSummary>(okRes.Value);
            Assert.Equal(0m, summary.TotalPendingCash);
            Assert.Equal(0m, summary.RangeCollectionAmount);

            // 2. AgentLockService keeps agent ACTIVE with ₹0 pending cash!
            var lockStatus = await lockService.GetLockStatusAsync(1);
            Assert.Equal(0m, lockStatus.PendingCash);
            Assert.NotEqual("LOCKED", lockStatus.Status);
        }

        [Fact]
        public async Task RejectingPendingBulkPigmyVoucher_RollsBackCollectionsTransactionsAndAccountBalances()
        {
            using var db = CreateDbContext(nameof(RejectingPendingBulkPigmyVoucher_RollsBackCollectionsTransactionsAndAccountBalances));
            SeedPigmyEnvironment(db);
            await db.SaveChangesAsync();

            var colCtrl = new PigmyCollectionsController(db) { ControllerContext = CreateHoControllerContext() };
            var postCtrl = new VoucherPostingController(db, new VoucherRollbackAndDeleteService(db)) { ControllerContext = CreateHoControllerContext() };

            DateTime colDate = new DateTime(2026, 6, 30);

            var bulkRes = ParseJson(await colCtrl.ProcessBulkManualCollection(new PigmyCollectionsController.BulkManualCollectionRequestDto
            {
                AgentId = 1,
                CollectionDate = colDate,
                PaymentMode = "Cash",
                Items = new List<PigmyCollectionsController.BulkManualItemDto>
                {
                    new() { PigmyAccountId = 1, CollectionAmount = 500m },
                    new() { PigmyAccountId = 2, CollectionAmount = 1000m }
                }
            }));
            int bulkVoucherId = bulkRes.GetProperty("voucherIds")[0].GetInt32();

            Assert.Equal(2500m, (await db.PigmyAccounts.FindAsync(1))!.TotalDepositedAmount);
            Assert.Equal(6000m, (await db.PigmyAccounts.FindAsync(2))!.TotalDepositedAmount);

            // Reject / Delete the Pending bulk voucher from VoucherPosting
            var rejectRes = await postCtrl.RejectVoucher(bulkVoucherId, reason: "चुकीची बल्क रक्कम प्रविष्ट झाली");
            Assert.IsType<OkObjectResult>(rejectRes);

            // Voucher, PigmyCollections, and DEPOSIT PigmyTransactions removed; account balances restored to 2000 & 5000!
            Assert.False(await db.Vouchers.AnyAsync(v => v.VoucherID == bulkVoucherId));
            Assert.Empty(await db.PigmyCollections.ToListAsync());
            Assert.Equal(2000m, (await db.PigmyAccounts.FindAsync(1))!.TotalDepositedAmount);
            Assert.Equal(5000m, (await db.PigmyAccounts.FindAsync(2))!.TotalDepositedAmount);
        }
    }
}
