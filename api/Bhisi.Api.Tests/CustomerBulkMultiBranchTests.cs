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
using Xunit;

namespace Bhisi.Api.Tests
{
    public class CustomerBulkMultiBranchTests
    {
        private static AppDbContext CreateContext()
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase($"CustomerBulkMultiBranch_{Guid.NewGuid()}")
                .Options;
            return new AppDbContext(options);
        }

        private static async Task SeedBranchesAsync(AppDbContext db)
        {
            db.Branches.AddRange(
                new Branch
                {
                    BranchID = 1,
                    BranchCode = "001",
                    BranchName = "मुख्य शाखा",
                    BranchType = "HeadOffice",
                    Address = "सांगली मुख्य शाखा",
                    IsActive = true
                },
                new Branch
                {
                    BranchID = 2,
                    BranchCode = "002",
                    BranchName = "मिरज शाखा",
                    BranchType = "Branch",
                    Address = "मिरज स्टेशन रोड",
                    IsActive = true
                }
            );

            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-27",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true
            });

            await db.SaveChangesAsync();
        }

        private static CustomerBulkController CreateHoController(AppDbContext db)
        {
            var ctrl = new CustomerBulkController(db);
            var claims = new[]
            {
                new Claim(ClaimTypes.NameIdentifier, "1"),
                new Claim("UserId", "1"),
                new Claim(ClaimTypes.Name, "admin"),
                new Claim(ClaimTypes.Role, "Admin"),
                new Claim("BranchID", "1")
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

        [Fact]
        public async Task BulkSave_MultiBranchSingleRequest_AssignsSequentialCifsAndDistinctBranchesAndAllowsSameLegacyPerBranch()
        {
            using var db = CreateContext();
            await SeedBranchesAsync(db);

            var ctrl = CreateHoController(db);
            var res = await ctrl.BulkSaveCustomers(new CustomerBulkController.BulkSaveRequest
            {
                BatchName = "MultiBranchTest",
                BranchID = 1,
                DefaultRegistrationDate = new DateTime(2026, 3, 31),
                SaveValidOnly = true,
                Customers = new List<CustomerBulkController.BulkCustomerRowDto>
                {
                    new()
                    {
                        RowIndex = 1,
                        ClientRowId = "r1",
                        BranchID = 1,
                        FirstName = "राम",
                        LastName = "पाटील",
                        LegacyCustomerNo = "101",
                        MobileNo = "9822000001"
                    },
                    new()
                    {
                        RowIndex = 2,
                        ClientRowId = "r2",
                        BranchID = 2,
                        FirstName = "शाम",
                        LastName = "देशमुख",
                        LegacyCustomerNo = "101", // Same LegacyCustomerNo in Branch 2 is allowed
                        MobileNo = "9822000002"
                    }
                }
            });

            var ok = Assert.IsType<OkObjectResult>(res);
            var json = JsonSerializer.Serialize(ok.Value);
            using var doc = JsonDocument.Parse(json);
            Assert.Equal(2, doc.RootElement.GetProperty("insertedCount").GetInt32());
            Assert.Equal("CIF000001", doc.RootElement.GetProperty("startCif").GetString());
            Assert.Equal("CIF000002", doc.RootElement.GetProperty("endCif").GetString());

            var saved = await db.Customers.OrderBy(c => c.CIFNo).ToListAsync();
            Assert.Equal(2, saved.Count);
            Assert.Equal(1, saved[0].BranchID);
            Assert.Equal(1, saved[0].HomeBranchID);
            Assert.Equal("CIF000001", saved[0].CIFNo);
            Assert.Equal(2, saved[1].BranchID);
            Assert.Equal(2, saved[1].HomeBranchID);
            Assert.Equal("CIF000002", saved[1].CIFNo);
        }

        [Fact]
        public async Task BulkSave_SequentialHoThenBranch2_ContinuesFromLastCifWithoutGap()
        {
            using var db = CreateContext();
            await SeedBranchesAsync(db);

            var ctrl = CreateHoController(db);

            // Step 1: Upload 2 HO customers -> CIF000001..CIF000002
            var hoRes = await ctrl.BulkSaveCustomers(new CustomerBulkController.BulkSaveRequest
            {
                BatchName = "HO_Batch",
                BranchID = 1,
                Customers = new List<CustomerBulkController.BulkCustomerRowDto>
                {
                    new() { RowIndex = 1, ClientRowId = "h1", FirstName = "अजय", LastName = "कुलकर्णी" },
                    new() { RowIndex = 2, ClientRowId = "h2", FirstName = "विजय", LastName = "जोशी" }
                }
            });
            Assert.IsType<OkObjectResult>(hoRes);

            // Step 2: Upload 2 Branch 2 customers -> must start at CIF000003..CIF000004
            var b2Res = await ctrl.BulkSaveCustomers(new CustomerBulkController.BulkSaveRequest
            {
                BatchName = "Branch2_Batch",
                BranchID = 2,
                Customers = new List<CustomerBulkController.BulkCustomerRowDto>
                {
                    new() { RowIndex = 1, ClientRowId = "b1", FirstName = "संजय", LastName = "जाधव" },
                    new() { RowIndex = 2, ClientRowId = "b2", FirstName = "महेश", LastName = "शिंदे" }
                }
            });
            var ok2 = Assert.IsType<OkObjectResult>(b2Res);
            var json = JsonSerializer.Serialize(ok2.Value);
            using var doc = JsonDocument.Parse(json);
            Assert.Equal("CIF000003", doc.RootElement.GetProperty("startCif").GetString());
            Assert.Equal("CIF000004", doc.RootElement.GetProperty("endCif").GetString());

            var b2Custs = await db.Customers.Where(c => c.BranchID == 2).OrderBy(c => c.CIFNo).ToListAsync();
            Assert.Equal(2, b2Custs.Count);
            Assert.Equal("CIF000003", b2Custs[0].CIFNo);
            Assert.Equal("CIF000004", b2Custs[1].CIFNo);
        }

        [Fact]
        public async Task BulkValidation_DuplicateMobileIsWarningWhileDuplicateAadhaarIncludesCifAndBranchName()
        {
            using var db = CreateContext();
            await SeedBranchesAsync(db);

            db.Customers.Add(new Customer
            {
                CustomerID = 10,
                BranchID = 1,
                HomeBranchID = 1,
                CIFNo = "CIF000100",
                FirstName = "रमेश",
                LastName = "पाटील",
                MobileNo = "9822012345",
                AadhaarNo = "234567890124",
                Status = "Active",
                IsDeleted = false
            });
            await db.SaveChangesAsync();

            var ctrl = CreateHoController(db);
            var valRes = await ctrl.ValidateLive(new List<CustomerBulkController.BulkCustomerRowDto>
            {
                // Family member sharing mobile number -> valid with warning!
                new()
                {
                    RowIndex = 1,
                    ClientRowId = "fam1",
                    BranchID = 2,
                    FirstName = "सुनिता",
                    LastName = "पाटील",
                    MobileNo = "9822012345"
                },
                // Duplicate Aadhaar across branches -> blocked with CIF & Branch Name!
                new()
                {
                    RowIndex = 2,
                    ClientRowId = "dup1",
                    BranchID = 2,
                    FirstName = "रमेश",
                    LastName = "पाटील",
                    AadhaarNo = "234567890124"
                }
            }, branchId: 2);

            var ok = Assert.IsType<OkObjectResult>(valRes);
            var json = JsonSerializer.Serialize(ok.Value);
            using var doc = JsonDocument.Parse(json);

            Assert.Equal(1, doc.RootElement.GetProperty("validCount").GetInt32());
            Assert.Equal(1, doc.RootElement.GetProperty("invalidCount").GetInt32());

            var results = doc.RootElement.GetProperty("results");
            // Row 1: valid + has warning mentioning CIF000100
            Assert.True(results[0].GetProperty("IsValid").GetBoolean());
            var warnText = results[0].GetProperty("Warnings")[0].GetString() ?? "";
            Assert.Contains("CIF000100", warnText);

            // Row 2: invalid + error mentions CIF000100 and मुख्य शाखा
            Assert.False(results[1].GetProperty("IsValid").GetBoolean());
            var errText = results[1].GetProperty("Errors")[0].GetString() ?? "";
            Assert.Contains("CIF000100", errText);
            Assert.Contains("मुख्य शाखा", errText);
        }
    }
}
