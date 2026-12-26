using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading.Tasks;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace Bhisi.Api.Services.ReportBuilder
{
    public static class ReportBuilderStarterTemplates
    {
        private static readonly JsonSerializerOptions _jsonOptions = new()
        {
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase
        };

        private static List<(string NameMr, string Subtitle, string ModuleKey, ReportDefinitionDto Def)> BuildStarters()
        {
            return new List<(string, string, string, ReportDefinitionDto)>
            {
                (
                    "मोबाईल व जामीनदारसह चालू कर्ज यादी",
                    "कर्ज प्रकारानुसार गटवारी, येणे बाकी व जामीनदार संपर्क",
                    "Loans",
                    new ReportDefinitionDto
                    {
                        ModuleKey = "Loans",
                        Columns = new List<ReportColumnConfig>
                        {
                            new() { FieldKey = "loanAccountNo", Align = "left", ShowTotal = false },
                            new() { FieldKey = "customerName", Align = "left", ShowTotal = false },
                            new() { FieldKey = "mobileNo", Align = "center", ShowTotal = false },
                            new() { FieldKey = "principalBalance", Align = "right", ShowTotal = true },
                            new() { FieldKey = "interestBalance", Align = "right", ShowTotal = true },
                            new() { FieldKey = "totalDueBalance", Align = "right", ShowTotal = true },
                            new() { FieldKey = "guarantor1Name", Align = "left", ShowTotal = false },
                            new() { FieldKey = "guarantor1Mobile", Align = "center", ShowTotal = false }
                        },
                        Filters = new List<ReportFilterCondition>
                        {
                            new() { FieldKey = "status", Operator = "eq", Value = "Active" }
                        },
                        GroupByFieldKey = "loanType",
                        SortByFieldKey = "totalDueBalance",
                        SortDirection = "desc",
                        PaperSize = "a4-landscape",
                        SignatureTier = "3-tier",
                        MarathiDigits = true,
                        ShowRowNumbers = true,
                        ShowGrandTotal = true,
                        DateFieldKey = "openingDate"
                    }
                ),
                (
                    "पगारदार विभागनिहाय कर्ज वसुली यादी",
                    "नियोक्ता / विभागनिहाय मुद्दल, व्याज व एकूण वसुली संकलन",
                    "LoanCollections",
                    new ReportDefinitionDto
                    {
                        ModuleKey = "LoanCollections",
                        Columns = new List<ReportColumnConfig>
                        {
                            new() { FieldKey = "collectionDate", Align = "center", ShowTotal = false },
                            new() { FieldKey = "receiptNo", Align = "center", ShowTotal = false },
                            new() { FieldKey = "loanAccountNo", Align = "left", ShowTotal = false },
                            new() { FieldKey = "customerName", Align = "left", ShowTotal = false },
                            new() { FieldKey = "employeeCode", Align = "center", ShowTotal = false },
                            new() { FieldKey = "principalCollected", Align = "right", ShowTotal = true },
                            new() { FieldKey = "interestCollected", Align = "right", ShowTotal = true },
                            new() { FieldKey = "totalAmountReceived", Align = "right", ShowTotal = true }
                        },
                        Filters = new List<ReportFilterCondition>(),
                        GroupByFieldKey = "employerName",
                        SortByFieldKey = "collectionDate",
                        SortDirection = "desc",
                        PaperSize = "a4-landscape",
                        SignatureTier = "3-tier",
                        MarathiDigits = true,
                        ShowRowNumbers = true,
                        ShowGrandTotal = true,
                        DateFieldKey = "collectionDate"
                    }
                ),
                (
                    "मुदतपूर्ती होणाऱ्या मुदत ठेवी (FD) यादी",
                    "चालू मुदत ठेवी — मुदतपूर्ती दिनांकाच्या चढत्या क्रमाने",
                    "FD",
                    new ReportDefinitionDto
                    {
                        ModuleKey = "FD",
                        Columns = new List<ReportColumnConfig>
                        {
                            new() { FieldKey = "receiptNo", Align = "center", ShowTotal = false },
                            new() { FieldKey = "accountNo", Align = "left", ShowTotal = false },
                            new() { FieldKey = "customerName", Align = "left", ShowTotal = false },
                            new() { FieldKey = "mobileNo", Align = "center", ShowTotal = false },
                            new() { FieldKey = "schemeName", Align = "left", ShowTotal = false },
                            new() { FieldKey = "depositAmount", Align = "right", ShowTotal = true },
                            new() { FieldKey = "interestRate", Align = "right", ShowTotal = false },
                            new() { FieldKey = "maturityDate", Align = "center", ShowTotal = false },
                            new() { FieldKey = "maturityAmount", Align = "right", ShowTotal = true }
                        },
                        Filters = new List<ReportFilterCondition>
                        {
                            new() { FieldKey = "status", Operator = "eq", Value = "Active" }
                        },
                        GroupByFieldKey = null,
                        SortByFieldKey = "maturityDate",
                        SortDirection = "asc",
                        PaperSize = "a4-landscape",
                        SignatureTier = "3-tier",
                        MarathiDigits = true,
                        ShowRowNumbers = true,
                        ShowGrandTotal = true,
                        DateFieldKey = "maturityDate"
                    }
                ),
                (
                    "एजंटनिहाय पिग्मी खाते व शिल्लक यादी",
                    "पिग्मी एजंटनुसार चालू खाती व एकूण जमा शिल्लक",
                    "Pigmy",
                    new ReportDefinitionDto
                    {
                        ModuleKey = "Pigmy",
                        Columns = new List<ReportColumnConfig>
                        {
                            new() { FieldKey = "accountNo", Align = "left", ShowTotal = false },
                            new() { FieldKey = "oldAccountNo", Align = "center", ShowTotal = false },
                            new() { FieldKey = "customerName", Align = "left", ShowTotal = false },
                            new() { FieldKey = "mobileNo", Align = "center", ShowTotal = false },
                            new() { FieldKey = "village", Align = "left", ShowTotal = false },
                            new() { FieldKey = "dailyDepositAmount", Align = "right", ShowTotal = true },
                            new() { FieldKey = "totalDepositedAmount", Align = "right", ShowTotal = true }
                        },
                        Filters = new List<ReportFilterCondition>
                        {
                            new() { FieldKey = "status", Operator = "eq", Value = "Active" }
                        },
                        GroupByFieldKey = "agentName",
                        SortByFieldKey = "accountNo",
                        SortDirection = "asc",
                        PaperSize = "a4-portrait",
                        SignatureTier = "3-tier",
                        MarathiDigits = true,
                        ShowRowNumbers = true,
                        ShowGrandTotal = true,
                        DateFieldKey = "openingDate"
                    }
                ),
                (
                    "योजनानिहाय बचत ठेव शिल्लक यादी",
                    "बचत योजनेनुसार सर्व चालू खाती व शिल्लक",
                    "Saving",
                    new ReportDefinitionDto
                    {
                        ModuleKey = "Saving",
                        Columns = new List<ReportColumnConfig>
                        {
                            new() { FieldKey = "accountNo", Align = "left", ShowTotal = false },
                            new() { FieldKey = "oldAccountNo", Align = "center", ShowTotal = false },
                            new() { FieldKey = "customerName", Align = "left", ShowTotal = false },
                            new() { FieldKey = "mobileNo", Align = "center", ShowTotal = false },
                            new() { FieldKey = "village", Align = "left", ShowTotal = false },
                            new() { FieldKey = "currentBalance", Align = "right", ShowTotal = true },
                            new() { FieldKey = "lienAmount", Align = "right", ShowTotal = true }
                        },
                        Filters = new List<ReportFilterCondition>
                        {
                            new() { FieldKey = "status", Operator = "eq", Value = "Active" }
                        },
                        GroupByFieldKey = "schemeName",
                        SortByFieldKey = "accountNo",
                        SortDirection = "asc",
                        PaperSize = "a4-portrait",
                        SignatureTier = "3-tier",
                        MarathiDigits = true,
                        ShowRowNumbers = true,
                        ShowGrandTotal = true,
                        DateFieldKey = "openingDate"
                    }
                ),
                (
                    "संस्था गुंतवणूक व मुदतपूर्ती यादी",
                    "बँक / संस्थेनुसार चालू गुंतवणूक व अपेक्षित मुदतपूर्ती रक्कम",
                    "Investments",
                    new ReportDefinitionDto
                    {
                        ModuleKey = "Investments",
                        Columns = new List<ReportColumnConfig>
                        {
                            new() { FieldKey = "depositReceiptNo", Align = "center", ShowTotal = false },
                            new() { FieldKey = "investmentNo", Align = "left", ShowTotal = false },
                            new() { FieldKey = "schemeName", Align = "left", ShowTotal = false },
                            new() { FieldKey = "investmentDate", Align = "center", ShowTotal = false },
                            new() { FieldKey = "principalAmount", Align = "right", ShowTotal = true },
                            new() { FieldKey = "interestRate", Align = "right", ShowTotal = false },
                            new() { FieldKey = "maturityDate", Align = "center", ShowTotal = false },
                            new() { FieldKey = "expectedMaturityAmount", Align = "right", ShowTotal = true }
                        },
                        Filters = new List<ReportFilterCondition>
                        {
                            new() { FieldKey = "status", Operator = "eq", Value = "Active" }
                        },
                        GroupByFieldKey = "institutionName",
                        SortByFieldKey = "maturityDate",
                        SortDirection = "asc",
                        PaperSize = "a4-landscape",
                        SignatureTier = "3-tier",
                        MarathiDigits = true,
                        ShowRowNumbers = true,
                        ShowGrandTotal = true,
                        DateFieldKey = "maturityDate"
                    }
                )
            };
        }

        public static async Task SeedIfEmptyAsync(AppDbContext db)
        {
            if (await db.CustomReportTemplates.AnyAsync()) return;
            await RestoreMissingStartersAsync(db);
        }

        public static async Task<int> RestoreMissingStartersAsync(AppDbContext db)
        {
            var existingNames = await db.CustomReportTemplates
                .Where(t => t.IsActive)
                .Select(t => t.ReportNameMr)
                .ToListAsync();
            var nameSet = new HashSet<string>(existingNames, StringComparer.OrdinalIgnoreCase);

            int added = 0;
            foreach (var starter in BuildStarters())
            {
                if (nameSet.Contains(starter.NameMr)) continue;
                db.CustomReportTemplates.Add(new CustomReportTemplate
                {
                    ReportNameMr = starter.NameMr,
                    ReportSubtitle = starter.Subtitle,
                    ModuleKey = starter.ModuleKey,
                    DefinitionJson = JsonSerializer.Serialize(starter.Def, _jsonOptions),
                    Visibility = "Shared",
                    BranchID = null,
                    CreatedByUserID = 1,
                    CreatedByName = "System",
                    CreatedAt = DateTime.UtcNow,
                    IsSystemStarter = true,
                    IsActive = true
                });
                added++;
            }

            if (added > 0)
            {
                await db.SaveChangesAsync();
            }

            return added;
        }
    }
}
