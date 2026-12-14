using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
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
    public class PigmyUnvoucheredCollectionDeleteTests
    {
        private static AppDbContext CreateContext()
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase($"PigmyUnvoucheredDelete_{Guid.NewGuid():N}")
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static void AttachAdmin(ControllerBase controller, int branchId = 1)
        {
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.NameIdentifier, "1"),
                new Claim(ClaimTypes.Name, "ho_admin"),
                new Claim(ClaimTypes.Role, "Admin"),
                new Claim("BranchID", branchId.ToString()),
                new Claim("IsHeadOffice", "true")
            };
            var principal = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestJwt"));
            controller.ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext { User = principal }
            };
        }

        private static async Task SeedBasicPigmyAccountAsync(AppDbContext db)
        {
            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा", IsActive = true });
            db.Customers.Add(new Customer { CustomerID = 10, BranchID = 1, CIFNo = "CIF0010", FirstName = "राणबा", LastName = "शेफ" });
            db.PigmyAgents.Add(new PigmyAgent { PigmyAgentID = 2, BranchID = 1, AgentName = "बाजीराव पवार" });
            db.PigmySchemes.Add(new PigmyScheme { PigmySchemeID = 1, SchemeName = "पिग्मी ठेव", InterestRate = 4m, DurationMonths = 12 });
            db.PigmyAccounts.Add(new PigmyAccount
            {
                PigmyAccountID = 853,
                AccountNo = "00130100008536",
                CustomerID = 10,
                BranchID = 1,
                PigmySchemeID = 1,
                PigmyAgentID = 2,
                OpeningDate = new DateTime(2026, 4, 1),
                MaturityDate = new DateTime(2027, 4, 1),
                InterestRate = 4m,
                TotalDepositedAmount = 6200m,
                Status = "Active"
            });
            await db.SaveChangesAsync();
        }

        [Fact]
        public async Task DeleteUnvoucheredCollection_DeletesReceiptAndTransaction_RecalculatesAccountAndSubsequentRunningChain_LogsAudit()
        {
            using var db = CreateContext();
            await SeedBasicPigmyAccountAsync(db);

            // Opening balance 5700 + unvouchered 300 (6358) + vouchered 200 (6363) = 6200
            db.PigmyTransactions.AddRange(
                new PigmyTransaction
                {
                    PigmyTransactionID = 1,
                    PigmyAccountID = 853,
                    TransactionDate = new DateTime(2026, 4, 1),
                    TransactionType = "OPENING_BALANCE",
                    CrAmount = 5700m,
                    DrAmount = 0m,
                    BalanceAmount = 5700m,
                    Narration = "Opening Balance"
                },
                new PigmyTransaction
                {
                    PigmyTransactionID = 2,
                    PigmyAccountID = 853,
                    TransactionDate = new DateTime(2026, 5, 1),
                    TransactionType = "DEPOSIT",
                    CrAmount = 300m,
                    DrAmount = 0m,
                    BalanceAmount = 6000m,
                    Narration = "पिग्मी जमा पावती क्र. MAN-2-20260501-0001"
                },
                new PigmyTransaction
                {
                    PigmyTransactionID = 3,
                    PigmyAccountID = 853,
                    TransactionDate = new DateTime(2026, 5, 6),
                    TransactionType = "DEPOSIT",
                    CrAmount = 200m,
                    DrAmount = 0m,
                    BalanceAmount = 6200m,
                    Narration = "पिग्मी जमा पावती क्र. MAN-2-20260506-0001"
                }
            );

            db.PigmyCollections.AddRange(
                new PigmyCollection
                {
                    CollectionId = 6358,
                    PigmyAccountId = 853,
                    AgentId = 2,
                    CollectionDate = new DateTime(2026, 5, 1),
                    OpeningBalance = 5700m,
                    CollectionAmount = 300m,
                    ClosingBalance = 6000m,
                    ReceiptNo = "MAN-2-20260501-0001",
                    CollectionSource = "MANUAL",
                    IsVoucherGenerated = false,
                    VoucherId = null,
                    RemittanceDepositId = null
                },
                new PigmyCollection
                {
                    CollectionId = 6363,
                    PigmyAccountId = 853,
                    AgentId = 2,
                    CollectionDate = new DateTime(2026, 5, 6),
                    OpeningBalance = 6000m,
                    CollectionAmount = 200m,
                    ClosingBalance = 6200m,
                    ReceiptNo = "MAN-2-20260506-0001",
                    CollectionSource = "MANUAL",
                    IsVoucherGenerated = true,
                    VoucherId = 1279
                }
            );
            await db.SaveChangesAsync();

            var controller = new PigmyCollectionsController(db);
            AttachAdmin(controller);

            var result = await controller.DeleteUnvoucheredCollection(6358, "चुकीची बिना-व्हाउचर पावती रद्द केली");

            var ok = Assert.IsType<OkObjectResult>(result);
            Assert.NotNull(ok.Value);

            // 6358 deleted; 6363 preserved with recalculated Opening=5700, Closing=5900
            Assert.False(await db.PigmyCollections.AnyAsync(c => c.CollectionId == 6358));
            var remaining = await db.PigmyCollections.SingleAsync(c => c.CollectionId == 6363);
            Assert.Equal(5700m, remaining.OpeningBalance);
            Assert.Equal(5900m, remaining.ClosingBalance);

            // Account TotalDepositedAmount updated to 5900 and PigmyTransactions chain recalculated
            var acc = await db.PigmyAccounts.SingleAsync(a => a.PigmyAccountID == 853);
            Assert.Equal(5900m, acc.TotalDepositedAmount);
            var tx3 = await db.PigmyTransactions.SingleAsync(t => t.PigmyTransactionID == 3);
            Assert.Equal(5900m, tx3.BalanceAmount);
            Assert.False(await db.PigmyTransactions.AnyAsync(t => t.PigmyTransactionID == 2));

            // AuditLog recorded
            var audit = await db.AuditLogs.SingleAsync(a => a.Action == "PIGMY_UNVOUCHERED_COLLECTION_DELETE");
            Assert.Equal("6358", audit.EntityID);
        }

        [Fact]
        public async Task DeleteUnvoucheredCollection_BlocksWhenAlreadyVouchered()
        {
            using var db = CreateContext();
            await SeedBasicPigmyAccountAsync(db);

            db.PigmyCollections.Add(new PigmyCollection
            {
                CollectionId = 6363,
                PigmyAccountId = 853,
                AgentId = 2,
                CollectionDate = new DateTime(2026, 5, 6),
                OpeningBalance = 6000m,
                CollectionAmount = 200m,
                ClosingBalance = 6200m,
                ReceiptNo = "MAN-2-20260506-0001",
                CollectionSource = "MANUAL",
                IsVoucherGenerated = true,
                VoucherId = 1279
            });
            await db.SaveChangesAsync();

            var controller = new PigmyCollectionsController(db);
            AttachAdmin(controller);

            var result = await controller.DeleteUnvoucheredCollection(6363, "डिलीट करण्याचा प्रयत्न");

            Assert.IsType<BadRequestObjectResult>(result);
            Assert.True(await db.PigmyCollections.AnyAsync(c => c.CollectionId == 6363));
        }

        [Fact]
        public async Task DeleteUnvoucheredCollection_BlocksWhenPostDeleteBalanceWouldBeNegative()
        {
            using var db = CreateContext();
            await SeedBasicPigmyAccountAsync(db);

            // Account has 300 deposit and 250 withdrawal -> net 50; deleting 300 would make it -250!
            db.PigmyTransactions.AddRange(
                new PigmyTransaction
                {
                    PigmyTransactionID = 10,
                    PigmyAccountID = 853,
                    TransactionDate = new DateTime(2026, 5, 1),
                    TransactionType = "DEPOSIT",
                    CrAmount = 300m,
                    DrAmount = 0m,
                    BalanceAmount = 300m,
                    Narration = "MAN-2-20260501-0001"
                },
                new PigmyTransaction
                {
                    PigmyTransactionID = 11,
                    PigmyAccountID = 853,
                    TransactionDate = new DateTime(2026, 5, 2),
                    TransactionType = "WITHDRAWAL",
                    CrAmount = 0m,
                    DrAmount = 250m,
                    BalanceAmount = 50m,
                    Narration = "Partial Withdrawal"
                }
            );
            db.PigmyCollections.Add(new PigmyCollection
            {
                CollectionId = 6358,
                PigmyAccountId = 853,
                AgentId = 2,
                CollectionDate = new DateTime(2026, 5, 1),
                OpeningBalance = 0m,
                CollectionAmount = 300m,
                ClosingBalance = 300m,
                ReceiptNo = "MAN-2-20260501-0001",
                CollectionSource = "MANUAL",
                IsVoucherGenerated = false,
                VoucherId = null
            });
            await db.SaveChangesAsync();

            var controller = new PigmyCollectionsController(db);
            AttachAdmin(controller);

            var result = await controller.DeleteUnvoucheredCollection(6358, "डिलीट करण्याचा प्रयत्न");

            Assert.IsType<BadRequestObjectResult>(result);
            Assert.True(await db.PigmyCollections.AnyAsync(c => c.CollectionId == 6358));
        }
    }
}
