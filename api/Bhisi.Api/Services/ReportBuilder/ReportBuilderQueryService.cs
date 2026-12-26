using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Bhisi.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace Bhisi.Api.Services.ReportBuilder
{
    public class ReportBuilderQueryService
    {
        private readonly AppDbContext _db;
        private static readonly SemaphoreSlim _schemaLock = new(1, 1);
        private static volatile bool _schemaEnsured;

        private const int MaxFullRows = 10000;
        private const int MaxPreviewRows = 100;

        public ReportBuilderQueryService(AppDbContext db)
        {
            _db = db;
        }

        public static async Task EnsureSchemaAsync(AppDbContext db)
        {
            if (_schemaEnsured) return;
            await _schemaLock.WaitAsync();
            try
            {
                if (_schemaEnsured) return;
                const string sql = @"
IF OBJECT_ID(N'[dbo].[CustomReportTemplates]', N'U') IS NULL
BEGIN
    CREATE TABLE [dbo].[CustomReportTemplates] (
        [TemplateID] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        [ReportNameMr] NVARCHAR(200) NOT NULL,
        [ReportSubtitle] NVARCHAR(250) NULL,
        [ModuleKey] NVARCHAR(50) NOT NULL,
        [DefinitionJson] NVARCHAR(MAX) NOT NULL,
        [Visibility] NVARCHAR(20) NOT NULL DEFAULT N'Shared',
        [BranchID] INT NULL,
        [CreatedByUserID] INT NOT NULL,
        [CreatedByName] NVARCHAR(100) NULL,
        [CreatedAt] DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        [UpdatedAt] DATETIME2 NULL,
        [IsSystemStarter] BIT NOT NULL DEFAULT 0,
        [IsActive] BIT NOT NULL DEFAULT 1
    );
    CREATE INDEX [IX_CustomReportTemplates_Lookup]
        ON [dbo].[CustomReportTemplates] ([IsActive], [ModuleKey], [BranchID]);
END";
                await db.Database.ExecuteSqlRawAsync(sql);
                _schemaEnsured = true;
            }
            finally
            {
                _schemaLock.Release();
            }
        }

        public async Task<ReportExecuteResponseDto> ExecuteAsync(ReportExecuteRequestDto request, int? effectiveBranchId)
        {
            var moduleKey = !string.IsNullOrWhiteSpace(request.ModuleKey)
                ? request.ModuleKey.Trim()
                : request.Definition?.ModuleKey?.Trim() ?? string.Empty;

            var moduleMeta = ReportBuilderCatalog.GetModule(moduleKey);
            if (moduleMeta == null)
            {
                throw new ArgumentException($"अवैध मॉड्यूल की: '{moduleKey}'.");
            }

            var def = request.Definition ?? new ReportDefinitionDto { ModuleKey = moduleMeta.ModuleKey };
            var fieldLookup = moduleMeta.Fields.ToDictionary(f => f.Key, f => f, StringComparer.OrdinalIgnoreCase);

            // Resolve safe allow-listed columns
            var resolvedColumns = new List<ReportExecuteColumnDto>();
            var usedKeys = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            if (def.Columns != null && def.Columns.Count > 0)
            {
                foreach (var col in def.Columns)
                {
                    if (string.IsNullOrWhiteSpace(col.FieldKey)) continue;
                    if (!fieldLookup.TryGetValue(col.FieldKey.Trim(), out var meta)) continue;
                    if (!usedKeys.Add(meta.Key)) continue;

                    resolvedColumns.Add(new ReportExecuteColumnDto
                    {
                        FieldKey = meta.Key,
                        LabelMr = string.IsNullOrWhiteSpace(col.CustomLabelMr) ? meta.LabelMr : col.CustomLabelMr.Trim(),
                        DataType = meta.DataType,
                        Align = IsValidAlign(col.Align) ? col.Align!.Trim().ToLowerInvariant() : meta.DefaultAlign,
                        ShowTotal = col.ShowTotal && meta.AllowSum
                    });
                }
            }

            if (resolvedColumns.Count == 0)
            {
                foreach (var meta in moduleMeta.Fields.Where(f => f.DefaultSelected))
                {
                    resolvedColumns.Add(new ReportExecuteColumnDto
                    {
                        FieldKey = meta.Key,
                        LabelMr = meta.LabelMr,
                        DataType = meta.DataType,
                        Align = meta.DefaultAlign,
                        ShowTotal = meta.AllowSum
                    });
                }
            }

            var dateFrom = TryParseDate(def.DateFrom)?.Date;
            var dateTo = TryParseDate(def.DateTo)?.Date;
            var dateFieldKey = !string.IsNullOrWhiteSpace(def.DateFieldKey) && fieldLookup.ContainsKey(def.DateFieldKey.Trim())
                ? fieldLookup[def.DateFieldKey.Trim()].Key
                : moduleMeta.DefaultDateFieldKey;

            // Load flat row dictionaries from the appropriate EF Core query
            List<Dictionary<string, object?>> allRows = moduleMeta.ModuleKey switch
            {
                "Customers" => await LoadCustomersAsync(effectiveBranchId, dateFrom, dateTo, dateFieldKey),
                "Shares" => await LoadSharesAsync(effectiveBranchId, dateFrom, dateTo, dateFieldKey),
                "Saving" => await LoadSavingAsync(effectiveBranchId, dateFrom, dateTo, dateFieldKey),
                "FD" => await LoadFdAsync(effectiveBranchId, dateFrom, dateTo, dateFieldKey),
                "RD" => await LoadRdAsync(effectiveBranchId, dateFrom, dateTo, dateFieldKey),
                "Pigmy" => await LoadPigmyAsync(effectiveBranchId, dateFrom, dateTo, dateFieldKey),
                "Loans" => await LoadLoansAsync(effectiveBranchId, dateFrom, dateTo, dateFieldKey),
                "LoanCollections" => await LoadLoanCollectionsAsync(effectiveBranchId, dateFrom, dateTo, dateFieldKey),
                "Vouchers" => await LoadVouchersAsync(effectiveBranchId, dateFrom, dateTo, dateFieldKey),
                "Lockers" => await LoadLockersAsync(effectiveBranchId, dateFrom, dateTo, dateFieldKey),
                "Investments" => await LoadInvestmentsAsync(effectiveBranchId, dateFrom, dateTo, dateFieldKey),
                "Assets" => await LoadAssetsAsync(effectiveBranchId, dateFrom, dateTo, dateFieldKey),
                "Borrowings" => await LoadBorrowingsAsync(effectiveBranchId, dateFrom, dateTo, dateFieldKey),
                _ => throw new ArgumentException($"मॉड्यूल समर्थित नाही: '{moduleMeta.ModuleKey}'.")
            };

            // Apply generic date range filter if date field wasn't already pushed to SQL (or to guarantee accuracy)
            if ((dateFrom.HasValue || dateTo.HasValue) && !string.IsNullOrWhiteSpace(dateFieldKey))
            {
                allRows = allRows.Where(row =>
                {
                    if (!row.TryGetValue(dateFieldKey, out var rawVal) || rawVal == null) return false;
                    var dt = ToDateOnly(rawVal);
                    if (!dt.HasValue) return false;
                    if (dateFrom.HasValue && dt.Value < dateFrom.Value) return false;
                    if (dateTo.HasValue && dt.Value > dateTo.Value) return false;
                    return true;
                }).ToList();
            }

            // Apply dynamic allow-listed filters
            if (def.Filters != null && def.Filters.Count > 0)
            {
                foreach (var filter in def.Filters)
                {
                    if (string.IsNullOrWhiteSpace(filter.FieldKey)) continue;
                    if (!fieldLookup.TryGetValue(filter.FieldKey.Trim(), out var meta)) continue;
                    allRows = ApplyFilter(allRows, meta, filter);
                }
            }

            // Apply dynamic sorting
            var sortMeta = !string.IsNullOrWhiteSpace(def.SortByFieldKey) && fieldLookup.TryGetValue(def.SortByFieldKey.Trim(), out var sm)
                ? sm
                : fieldLookup.TryGetValue(moduleMeta.DefaultSortFieldKey, out var dm) ? dm : null;
            bool sortDesc = string.Equals(def.SortDirection, "desc", StringComparison.OrdinalIgnoreCase);

            if (sortMeta != null)
            {
                allRows = sortDesc
                    ? allRows.OrderByDescending(r => GetSortKey(r, sortMeta)).ToList()
                    : allRows.OrderBy(r => GetSortKey(r, sortMeta)).ToList();
            }

            // Compute Grand Totals across ALL matching rows before row cap
            var summableCols = resolvedColumns.Where(c => c.ShowTotal).ToList();
            var grandTotals = new Dictionary<string, decimal>(StringComparer.OrdinalIgnoreCase);
            foreach (var col in summableCols)
            {
                decimal sum = 0m;
                foreach (var row in allRows)
                {
                    if (row.TryGetValue(col.FieldKey, out var v) && v != null)
                    {
                        sum += ToDecimal(v);
                    }
                }
                grandTotals[col.FieldKey] = Math.Round(sum, 2);
            }

            int totalRowCount = allRows.Count;
            int cap = request.IsPreview
                ? Math.Clamp(request.PreviewLimit > 0 ? request.PreviewLimit : 25, 1, MaxPreviewRows)
                : MaxFullRows;
            bool isTruncated = totalRowCount > cap;
            var cappedRows = isTruncated ? allRows.Take(cap).ToList() : allRows;

            // Optional Group By with automatic subtotals
            string? resolvedGroupKey = null;
            string? resolvedGroupLabel = null;
            var groups = new List<ReportGroupSummaryDto>();

            if (!string.IsNullOrWhiteSpace(def.GroupByFieldKey) &&
                fieldLookup.TryGetValue(def.GroupByFieldKey.Trim(), out var groupMeta) &&
                groupMeta.AllowGroupBy)
            {
                resolvedGroupKey = groupMeta.Key;
                resolvedGroupLabel = groupMeta.LabelMr;

                var grouped = cappedRows
                    .GroupBy(r => FormatGroupValue(r.TryGetValue(groupMeta.Key, out var gv) ? gv : null, groupMeta.DataType))
                    .OrderBy(g => g.Key, StringComparer.OrdinalIgnoreCase);

                foreach (var g in grouped)
                {
                    var groupRows = g.Select(r => ProjectRow(r, resolvedColumns)).ToList();
                    var subtotals = new Dictionary<string, decimal>(StringComparer.OrdinalIgnoreCase);
                    foreach (var col in summableCols)
                    {
                        decimal sub = 0m;
                        foreach (var r in g)
                        {
                            if (r.TryGetValue(col.FieldKey, out var v) && v != null)
                                sub += ToDecimal(v);
                        }
                        subtotals[col.FieldKey] = Math.Round(sub, 2);
                    }

                    groups.Add(new ReportGroupSummaryDto
                    {
                        GroupValue = g.Key,
                        RowCount = g.Count(),
                        Rows = groupRows,
                        Subtotals = subtotals
                    });
                }
            }

            var projectedRows = cappedRows.Select(r => ProjectRow(r, resolvedColumns)).ToList();

            return new ReportExecuteResponseDto
            {
                ModuleKey = moduleMeta.ModuleKey,
                ModuleLabelMr = moduleMeta.LabelMr,
                ExecutedAt = DateTime.UtcNow,
                TotalRowCount = totalRowCount,
                ReturnedRowCount = projectedRows.Count,
                IsTruncated = isTruncated,
                Columns = resolvedColumns,
                GroupByFieldKey = resolvedGroupKey,
                GroupByLabelMr = resolvedGroupLabel,
                Rows = projectedRows,
                Groups = groups,
                GrandTotals = grandTotals
            };
        }

        // -----------------------------------------------------------------
        // Module Loaders (EF Core AsNoTracking + Zero N+1)
        // -----------------------------------------------------------------

        private async Task<List<Dictionary<string, object?>>> LoadCustomersAsync(
            int? branchId, DateTime? dateFrom, DateTime? dateTo, string? dateFieldKey)
        {
            var q = _db.Customers.AsNoTracking()
                .Where(c => !c.IsDeleted);

            if (branchId.HasValue) q = q.Where(c => c.BranchID == branchId.Value);
            if (string.Equals(dateFieldKey, "registrationDate", StringComparison.OrdinalIgnoreCase))
            {
                if (dateFrom.HasValue) q = q.Where(c => c.RegistrationDate >= dateFrom.Value);
                if (dateTo.HasValue) q = q.Where(c => c.RegistrationDate < dateTo.Value.AddDays(1));
            }

            var list = await q
                .Select(c => new
                {
                    BranchName = c.Branch != null ? c.Branch.BranchName : "-",
                    c.CIFNo,
                    c.LegacyCustomerNo,
                    c.FirstName,
                    c.MiddleName,
                    c.LastName,
                    c.MobileNo,
                    c.AadhaarNo,
                    c.PANNo,
                    c.Village,
                    c.Taluka,
                    c.District,
                    c.Address,
                    c.Gender,
                    c.BirthDate,
                    c.Occupation,
                    c.CasteCategory,
                    EmployerName = c.Employer != null ? c.Employer.Name : null,
                    c.EmployeeCode,
                    c.NomineeName,
                    c.NomineeRelation,
                    c.KYCStatus,
                    c.CustomerType,
                    c.RegistrationDate,
                    c.Status
                })
                .ToListAsync();

            return list.Select(c => new Dictionary<string, object?>(StringComparer.OrdinalIgnoreCase)
            {
                ["branchName"] = c.BranchName,
                ["cifNo"] = c.CIFNo ?? "",
                ["legacyCustomerNo"] = c.LegacyCustomerNo ?? "",
                ["fullName"] = JoinName(c.FirstName, c.MiddleName, c.LastName),
                ["mobileNo"] = c.MobileNo ?? "",
                ["aadhaarNo"] = c.AadhaarNo ?? "",
                ["panNo"] = c.PANNo ?? "",
                ["village"] = c.Village ?? "",
                ["taluka"] = c.Taluka ?? "",
                ["district"] = c.District ?? "",
                ["address"] = c.Address ?? "",
                ["gender"] = c.Gender ?? "",
                ["birthDate"] = FormatIsoDate(c.BirthDate),
                ["occupation"] = c.Occupation ?? "",
                ["casteCategory"] = c.CasteCategory ?? "",
                ["employerName"] = c.EmployerName ?? "-",
                ["employeeCode"] = c.EmployeeCode ?? "",
                ["nomineeName"] = c.NomineeName ?? "",
                ["nomineeRelation"] = c.NomineeRelation ?? "",
                ["kycStatus"] = c.KYCStatus ?? "",
                ["customerType"] = c.CustomerType ?? "",
                ["registrationDate"] = FormatIsoDate(c.RegistrationDate),
                ["status"] = c.Status ?? ""
            }).ToList();
        }

        private async Task<List<Dictionary<string, object?>>> LoadSharesAsync(
            int? branchId, DateTime? dateFrom, DateTime? dateTo, string? dateFieldKey)
        {
            var q = _db.ShareAccounts.AsNoTracking()
                .Where(s => s.Member == null || !s.Member.IsDeleted);

            if (branchId.HasValue) q = q.Where(s => (s.BranchID ?? (s.Customer != null ? s.Customer.BranchID : 0)) == branchId.Value);
            if (string.Equals(dateFieldKey, "openingDate", StringComparison.OrdinalIgnoreCase))
            {
                if (dateFrom.HasValue) q = q.Where(s => s.OpeningDate >= dateFrom.Value);
                if (dateTo.HasValue) q = q.Where(s => s.OpeningDate < dateTo.Value.AddDays(1));
            }

            var list = await q
                .Select(s => new
                {
                    BranchName = s.Customer != null && s.Customer.Branch != null
                        ? s.Customer.Branch.BranchName
                        : (s.Member != null && s.Member.Branch != null ? s.Member.Branch.BranchName : "-"),
                    s.AccountNo,
                    s.LegacyAccountNumber,
                    MemberCode = s.Member != null ? s.Member.MemberCode : null,
                    LegacyMemberNo = s.Member != null ? s.Member.LegacyMemberNo : null,
                    MembershipType = s.Member != null ? s.Member.MembershipType : null,
                    JoiningDate = s.Member != null ? (DateTime?)s.Member.JoiningDate : null,
                    CIFNo = s.Customer != null ? s.Customer.CIFNo : null,
                    FirstName = s.Customer != null ? s.Customer.FirstName : "",
                    MiddleName = s.Customer != null ? s.Customer.MiddleName : null,
                    LastName = s.Customer != null ? s.Customer.LastName : "",
                    MobileNo = s.Customer != null ? s.Customer.MobileNo : null,
                    Village = s.Customer != null ? s.Customer.Village : null,
                    EmployerName = s.Customer != null && s.Customer.Employer != null ? s.Customer.Employer.Name : null,
                    EmployeeCode = s.Customer != null ? s.Customer.EmployeeCode : null,
                    s.TotalShareCount,
                    s.TotalShareAmount,
                    s.DividendPayableBalance,
                    s.OpeningDate,
                    s.Status
                })
                .ToListAsync();

            return list.Select(s => new Dictionary<string, object?>(StringComparer.OrdinalIgnoreCase)
            {
                ["branchName"] = s.BranchName,
                ["accountNo"] = s.AccountNo,
                ["legacyAccountNo"] = s.LegacyAccountNumber ?? "",
                ["memberCode"] = s.MemberCode ?? "",
                ["legacyMemberNo"] = s.LegacyMemberNo ?? "",
                ["membershipType"] = s.MembershipType ?? "",
                ["cifNo"] = s.CIFNo ?? "",
                ["customerName"] = JoinName(s.FirstName, s.MiddleName, s.LastName),
                ["mobileNo"] = s.MobileNo ?? "",
                ["village"] = s.Village ?? "",
                ["employerName"] = s.EmployerName ?? "-",
                ["employeeCode"] = s.EmployeeCode ?? "",
                ["totalShareCount"] = s.TotalShareCount,
                ["totalShareAmount"] = s.TotalShareAmount,
                ["dividendPayableBalance"] = s.DividendPayableBalance,
                ["joiningDate"] = FormatIsoDate(s.JoiningDate),
                ["openingDate"] = FormatIsoDate(s.OpeningDate),
                ["status"] = s.Status
            }).ToList();
        }

        private async Task<List<Dictionary<string, object?>>> LoadSavingAsync(
            int? branchId, DateTime? dateFrom, DateTime? dateTo, string? dateFieldKey)
        {
            var q = _db.SavingAccountMasters.AsNoTracking();
            if (branchId.HasValue) q = q.Where(s => s.BranchID == branchId.Value);
            if (string.Equals(dateFieldKey, "openingDate", StringComparison.OrdinalIgnoreCase))
            {
                if (dateFrom.HasValue) q = q.Where(s => s.OpeningDate >= dateFrom.Value);
                if (dateTo.HasValue) q = q.Where(s => s.OpeningDate < dateTo.Value.AddDays(1));
            }

            var list = await q
                .Select(s => new
                {
                    BranchName = s.Branch != null ? s.Branch.BranchName : "-",
                    s.AccountNo,
                    OldAccountNo = s.OldAccountNo ?? s.LegacyAccountNumber,
                    CIFNo = s.Customer != null ? s.Customer.CIFNo : null,
                    FirstName = s.Customer != null ? s.Customer.FirstName : "",
                    MiddleName = s.Customer != null ? s.Customer.MiddleName : null,
                    LastName = s.Customer != null ? s.Customer.LastName : "",
                    MobileNo = s.Customer != null ? s.Customer.MobileNo : null,
                    AadhaarNo = s.Customer != null ? s.Customer.AadhaarNo : null,
                    Village = s.Customer != null ? s.Customer.Village : null,
                    EmployerName = s.Customer != null && s.Customer.Employer != null ? s.Customer.Employer.Name : null,
                    EmployeeCode = s.Customer != null ? s.Customer.EmployeeCode : null,
                    SchemeName = s.SavingScheme != null ? s.SavingScheme.SchemeName : (s.Ledger != null ? s.Ledger.LedgerName : "-"),
                    s.AccountType,
                    s.OpeningDate,
                    s.InterestRate,
                    s.OpeningBalance,
                    s.CurrentBalance,
                    s.LienAmount,
                    NomineeName = !string.IsNullOrEmpty(s.NomineeName) ? s.NomineeName : (s.Customer != null ? s.Customer.NomineeName : null),
                    NomineeRelation = !string.IsNullOrEmpty(s.NomineeRelation) ? s.NomineeRelation : (s.Customer != null ? s.Customer.NomineeRelation : null),
                    s.Status,
                    s.ClosingDate
                })
                .ToListAsync();

            return list.Select(s => new Dictionary<string, object?>(StringComparer.OrdinalIgnoreCase)
            {
                ["branchName"] = s.BranchName,
                ["accountNo"] = s.AccountNo,
                ["oldAccountNo"] = s.OldAccountNo ?? "",
                ["cifNo"] = s.CIFNo ?? "",
                ["customerName"] = JoinName(s.FirstName, s.MiddleName, s.LastName),
                ["mobileNo"] = s.MobileNo ?? "",
                ["aadhaarNo"] = s.AadhaarNo ?? "",
                ["village"] = s.Village ?? "",
                ["employerName"] = s.EmployerName ?? "-",
                ["employeeCode"] = s.EmployeeCode ?? "",
                ["schemeName"] = s.SchemeName ?? "-",
                ["accountType"] = s.AccountType,
                ["openingDate"] = FormatIsoDate(s.OpeningDate),
                ["interestRate"] = s.InterestRate,
                ["openingBalance"] = s.OpeningBalance,
                ["currentBalance"] = s.CurrentBalance,
                ["lienAmount"] = s.LienAmount,
                ["nomineeName"] = s.NomineeName ?? "",
                ["nomineeRelation"] = s.NomineeRelation ?? "",
                ["status"] = s.Status,
                ["closingDate"] = FormatIsoDate(s.ClosingDate)
            }).ToList();
        }

        private async Task<List<Dictionary<string, object?>>> LoadFdAsync(
            int? branchId, DateTime? dateFrom, DateTime? dateTo, string? dateFieldKey)
        {
            var q = _db.FdAccounts.AsNoTracking();
            if (branchId.HasValue) q = q.Where(f => f.BranchID == branchId.Value);
            if (string.Equals(dateFieldKey, "maturityDate", StringComparison.OrdinalIgnoreCase))
            {
                if (dateFrom.HasValue) q = q.Where(f => f.MaturityDate >= dateFrom.Value);
                if (dateTo.HasValue) q = q.Where(f => f.MaturityDate < dateTo.Value.AddDays(1));
            }
            else if (string.Equals(dateFieldKey, "openingDate", StringComparison.OrdinalIgnoreCase))
            {
                if (dateFrom.HasValue) q = q.Where(f => f.OpeningDate >= dateFrom.Value);
                if (dateTo.HasValue) q = q.Where(f => f.OpeningDate < dateTo.Value.AddDays(1));
            }

            var list = await q
                .Select(f => new
                {
                    BranchName = f.Branch != null ? f.Branch.BranchName : "-",
                    f.AccountNo,
                    f.ReceiptNo,
                    f.LegacyAccountNumber,
                    CIFNo = f.Customer != null ? f.Customer.CIFNo : null,
                    FirstName = f.Customer != null ? f.Customer.FirstName : "",
                    MiddleName = f.Customer != null ? f.Customer.MiddleName : null,
                    LastName = f.Customer != null ? f.Customer.LastName : "",
                    MobileNo = f.Customer != null ? f.Customer.MobileNo : null,
                    AadhaarNo = f.Customer != null ? f.Customer.AadhaarNo : null,
                    Village = f.Customer != null ? f.Customer.Village : null,
                    EmployerName = f.Customer != null && f.Customer.Employer != null ? f.Customer.Employer.Name : null,
                    SchemeName = f.FdScheme != null ? f.FdScheme.SchemeName : "-",
                    f.OpeningDate,
                    f.DepositAmount,
                    f.InterestRate,
                    f.DurationValue,
                    f.DurationType,
                    f.DurationInDays,
                    f.MaturityDate,
                    f.MaturityAmount,
                    f.IsLienMarked,
                    f.LienLoanAccountNo,
                    f.LienAmount,
                    f.PaymentMode,
                    NomineeName = !string.IsNullOrEmpty(f.NomineeName) ? f.NomineeName : (f.Customer != null ? f.Customer.NomineeName : null),
                    NomineeRelation = !string.IsNullOrEmpty(f.NomineeRelation) ? f.NomineeRelation : (f.Customer != null ? f.Customer.NomineeRelation : null),
                    f.Status
                })
                .ToListAsync();

            return list.Select(f => new Dictionary<string, object?>(StringComparer.OrdinalIgnoreCase)
            {
                ["branchName"] = f.BranchName,
                ["accountNo"] = f.AccountNo,
                ["receiptNo"] = f.ReceiptNo ?? "",
                ["legacyAccountNo"] = f.LegacyAccountNumber ?? "",
                ["cifNo"] = f.CIFNo ?? "",
                ["customerName"] = JoinName(f.FirstName, f.MiddleName, f.LastName),
                ["mobileNo"] = f.MobileNo ?? "",
                ["aadhaarNo"] = f.AadhaarNo ?? "",
                ["village"] = f.Village ?? "",
                ["employerName"] = f.EmployerName ?? "-",
                ["schemeName"] = f.SchemeName,
                ["openingDate"] = FormatIsoDate(f.OpeningDate),
                ["depositAmount"] = f.DepositAmount,
                ["interestRate"] = f.InterestRate,
                ["durationLabel"] = f.DurationValue.HasValue
                    ? $"{f.DurationValue} {f.DurationType ?? "Months"}"
                    : (f.DurationInDays.HasValue ? $"{f.DurationInDays} Days" : "-"),
                ["maturityDate"] = FormatIsoDate(f.MaturityDate),
                ["maturityAmount"] = f.MaturityAmount,
                ["isLienMarked"] = f.IsLienMarked,
                ["lienLoanAccountNo"] = f.LienLoanAccountNo ?? "",
                ["lienAmount"] = f.LienAmount ?? 0m,
                ["paymentMode"] = f.PaymentMode,
                ["nomineeName"] = f.NomineeName ?? "",
                ["nomineeRelation"] = f.NomineeRelation ?? "",
                ["status"] = f.Status
            }).ToList();
        }

        private async Task<List<Dictionary<string, object?>>> LoadRdAsync(
            int? branchId, DateTime? dateFrom, DateTime? dateTo, string? dateFieldKey)
        {
            var q = _db.RdAccounts.AsNoTracking();
            if (branchId.HasValue) q = q.Where(r => r.BranchID == branchId.Value);
            if (string.Equals(dateFieldKey, "maturityDate", StringComparison.OrdinalIgnoreCase))
            {
                if (dateFrom.HasValue) q = q.Where(r => r.MaturityDate >= dateFrom.Value);
                if (dateTo.HasValue) q = q.Where(r => r.MaturityDate < dateTo.Value.AddDays(1));
            }
            else if (string.Equals(dateFieldKey, "openingDate", StringComparison.OrdinalIgnoreCase))
            {
                if (dateFrom.HasValue) q = q.Where(r => r.OpeningDate >= dateFrom.Value);
                if (dateTo.HasValue) q = q.Where(r => r.OpeningDate < dateTo.Value.AddDays(1));
            }

            var list = await q
                .Select(r => new
                {
                    BranchName = r.Branch != null ? r.Branch.BranchName : "-",
                    r.AccountNo,
                    r.LegacyAccountNumber,
                    r.PassbookNo,
                    CIFNo = r.Customer != null ? r.Customer.CIFNo : null,
                    FirstName = r.Customer != null ? r.Customer.FirstName : "",
                    MiddleName = r.Customer != null ? r.Customer.MiddleName : null,
                    LastName = r.Customer != null ? r.Customer.LastName : "",
                    MobileNo = r.Customer != null ? r.Customer.MobileNo : null,
                    Village = r.Customer != null ? r.Customer.Village : null,
                    EmployerName = r.Customer != null && r.Customer.Employer != null ? r.Customer.Employer.Name : null,
                    SchemeName = r.RdScheme != null ? r.RdScheme.SchemeName : "-",
                    AgentName = r.Agent != null ? r.Agent.AgentName : (r.AssignedAgent != null ? r.AssignedAgent.AgentName : "-"),
                    r.OpeningDate,
                    r.InstallmentAmount,
                    r.DurationMonths,
                    r.TotalPaidInstallments,
                    r.TotalDepositedAmount,
                    r.InterestRate,
                    r.MaturityDate,
                    r.MaturityAmount,
                    NomineeName = !string.IsNullOrEmpty(r.NomineeName) ? r.NomineeName : (r.Customer != null ? r.Customer.NomineeName : null),
                    r.Status
                })
                .ToListAsync();

            return list.Select(r => new Dictionary<string, object?>(StringComparer.OrdinalIgnoreCase)
            {
                ["branchName"] = r.BranchName,
                ["accountNo"] = r.AccountNo,
                ["legacyAccountNo"] = r.LegacyAccountNumber ?? "",
                ["passbookNo"] = r.PassbookNo ?? "",
                ["cifNo"] = r.CIFNo ?? "",
                ["customerName"] = JoinName(r.FirstName, r.MiddleName, r.LastName),
                ["mobileNo"] = r.MobileNo ?? "",
                ["village"] = r.Village ?? "",
                ["employerName"] = r.EmployerName ?? "-",
                ["schemeName"] = r.SchemeName,
                ["agentName"] = r.AgentName,
                ["openingDate"] = FormatIsoDate(r.OpeningDate),
                ["installmentAmount"] = r.InstallmentAmount,
                ["durationMonths"] = r.DurationMonths,
                ["totalPaidInstallments"] = r.TotalPaidInstallments,
                ["totalDepositedAmount"] = r.TotalDepositedAmount,
                ["interestRate"] = r.InterestRate,
                ["maturityDate"] = FormatIsoDate(r.MaturityDate),
                ["maturityAmount"] = r.MaturityAmount,
                ["nomineeName"] = r.NomineeName ?? "",
                ["status"] = r.Status
            }).ToList();
        }

        private async Task<List<Dictionary<string, object?>>> LoadPigmyAsync(
            int? branchId, DateTime? dateFrom, DateTime? dateTo, string? dateFieldKey)
        {
            var q = _db.PigmyAccounts.AsNoTracking();
            if (branchId.HasValue) q = q.Where(p => p.BranchID == branchId.Value);
            if (string.Equals(dateFieldKey, "openingDate", StringComparison.OrdinalIgnoreCase))
            {
                if (dateFrom.HasValue) q = q.Where(p => p.OpeningDate >= dateFrom.Value);
                if (dateTo.HasValue) q = q.Where(p => p.OpeningDate < dateTo.Value.AddDays(1));
            }
            else if (string.Equals(dateFieldKey, "maturityDate", StringComparison.OrdinalIgnoreCase))
            {
                if (dateFrom.HasValue) q = q.Where(p => p.MaturityDate >= dateFrom.Value);
                if (dateTo.HasValue) q = q.Where(p => p.MaturityDate < dateTo.Value.AddDays(1));
            }

            var list = await q
                .Select(p => new
                {
                    BranchName = p.Branch != null ? p.Branch.BranchName : "-",
                    p.AccountNo,
                    OldAccountNo = p.OldAccountNo ?? p.PreviousAccountNo ?? p.LegacyAccountNumber,
                    CIFNo = p.Customer.CIFNo,
                    p.Customer.FirstName,
                    p.Customer.MiddleName,
                    p.Customer.LastName,
                    p.Customer.MobileNo,
                    p.Customer.Village,
                    SchemeName = p.PigmyScheme != null ? p.PigmyScheme.SchemeName : "-",
                    AgentName = p.PigmyAgent != null ? p.PigmyAgent.AgentName : "-",
                    p.OpeningDate,
                    p.DailyDepositAmount,
                    p.TotalDepositedAmount,
                    p.TotalWithdrawnAmount,
                    p.InterestRate,
                    p.MaturityDate,
                    p.IsLienMarked,
                    p.LienLoanAccountNo,
                    p.Status
                })
                .ToListAsync();

            return list.Select(p => new Dictionary<string, object?>(StringComparer.OrdinalIgnoreCase)
            {
                ["branchName"] = p.BranchName,
                ["accountNo"] = p.AccountNo,
                ["oldAccountNo"] = p.OldAccountNo ?? "",
                ["cifNo"] = p.CIFNo ?? "",
                ["customerName"] = JoinName(p.FirstName, p.MiddleName, p.LastName),
                ["mobileNo"] = p.MobileNo ?? "",
                ["village"] = p.Village ?? "",
                ["schemeName"] = p.SchemeName,
                ["agentName"] = p.AgentName,
                ["openingDate"] = FormatIsoDate(p.OpeningDate),
                ["dailyDepositAmount"] = p.DailyDepositAmount,
                ["totalDepositedAmount"] = p.TotalDepositedAmount,
                ["totalWithdrawnAmount"] = p.TotalWithdrawnAmount,
                ["interestRate"] = p.InterestRate,
                ["maturityDate"] = FormatIsoDate(p.MaturityDate),
                ["isLienMarked"] = p.IsLienMarked,
                ["lienLoanAccountNo"] = p.LienLoanAccountNo ?? "",
                ["status"] = p.Status
            }).ToList();
        }

        private async Task<List<Dictionary<string, object?>>> LoadLoansAsync(
            int? branchId, DateTime? dateFrom, DateTime? dateTo, string? dateFieldKey)
        {
            var q = _db.LoanAccounts.AsNoTracking();
            if (branchId.HasValue) q = q.Where(l => l.BranchID == branchId.Value);
            if (string.Equals(dateFieldKey, "openingDate", StringComparison.OrdinalIgnoreCase))
            {
                if (dateFrom.HasValue) q = q.Where(l => l.OpeningDate >= dateFrom.Value);
                if (dateTo.HasValue) q = q.Where(l => l.OpeningDate < dateTo.Value.AddDays(1));
            }
            else if (string.Equals(dateFieldKey, "disbursementDate", StringComparison.OrdinalIgnoreCase))
            {
                if (dateFrom.HasValue) q = q.Where(l => l.LoanDisbursementDate >= dateFrom.Value);
                if (dateTo.HasValue) q = q.Where(l => l.LoanDisbursementDate < dateTo.Value.AddDays(1));
            }

            var loans = await q
                .Select(l => new
                {
                    l.LoanAccountID,
                    BranchName = l.Branch != null ? l.Branch.BranchName : "-",
                    l.LoanAccountNo,
                    l.LegacyAccountNumber,
                    CIFNo = l.Customer != null ? l.Customer.CIFNo : null,
                    FirstName = l.Customer != null ? l.Customer.FirstName : "",
                    MiddleName = l.Customer != null ? l.Customer.MiddleName : null,
                    LastName = l.Customer != null ? l.Customer.LastName : "",
                    MobileNo = l.Customer != null ? l.Customer.MobileNo : null,
                    AadhaarNo = l.Customer != null ? l.Customer.AadhaarNo : null,
                    Village = l.Customer != null ? l.Customer.Village : null,
                    Taluka = l.Customer != null ? l.Customer.Taluka : null,
                    EmployerName = l.Customer != null && l.Customer.Employer != null ? l.Customer.Employer.Name : null,
                    EmployeeCode = l.Customer != null ? l.Customer.EmployeeCode : null,
                    LoanType = l.LoanRate != null ? l.LoanRate.LoanType : "-",
                    LoanCode = l.LoanRate != null ? l.LoanRate.LoanCode : "",
                    l.OpeningDate,
                    l.LoanDisbursementDate,
                    l.SanctionedAmount,
                    l.InterestRate,
                    l.DurationMonths,
                    l.InstallmentAmount,
                    l.PrincipalBalance,
                    l.InterestBalance,
                    l.OverdueInterestBalance,
                    l.MaturityDate,
                    l.LastInstallmentPaidDate,
                    l.InitialNpaClassification,
                    G1First = l.Guarantor1Customer != null ? l.Guarantor1Customer.FirstName : null,
                    G1Middle = l.Guarantor1Customer != null ? l.Guarantor1Customer.MiddleName : null,
                    G1Last = l.Guarantor1Customer != null ? l.Guarantor1Customer.LastName : null,
                    G1Mobile = l.Guarantor1Customer != null ? l.Guarantor1Customer.MobileNo : null,
                    G2First = l.Guarantor2Customer != null ? l.Guarantor2Customer.FirstName : null,
                    G2Middle = l.Guarantor2Customer != null ? l.Guarantor2Customer.MiddleName : null,
                    G2Last = l.Guarantor2Customer != null ? l.Guarantor2Customer.LastName : null,
                    G2Mobile = l.Guarantor2Customer != null ? l.Guarantor2Customer.MobileNo : null,
                    l.SecurityDetails,
                    l.Status
                })
                .ToListAsync();

            // Batch-aggregate gold jewelry details & pledged deposit collaterals (zero N+1)
            var goldMap = await _db.GoldLoanDetails.AsNoTracking()
                .Where(g => g.LoanAccountID.HasValue)
                .GroupBy(g => g.LoanAccountID!.Value)
                .Select(g => new
                {
                    LoanAccountID = g.Key,
                    ItemsCount = g.Sum(x => x.Quantity),
                    GrossWeight = g.Sum(x => x.GrossWeight),
                    NetWeight = g.Sum(x => x.NetWeight)
                })
                .ToDictionaryAsync(x => x.LoanAccountID);

            var depositRows = await _db.LoanDepositCollaterals.AsNoTracking()
                .Where(d => d.LoanAccountID.HasValue && d.LienStatus != "Released")
                .Select(d => new { LoanAccountID = d.LoanAccountID!.Value, d.DepositAccountNo })
                .ToListAsync();
            var depositMap = depositRows
                .GroupBy(d => d.LoanAccountID)
                .ToDictionary(
                    g => g.Key,
                    g => string.Join(", ", g.Select(x => x.DepositAccountNo).Where(x => !string.IsNullOrWhiteSpace(x)).Distinct()));

            var npaMap = await _db.LoanAccountNpaStatuses.AsNoTracking()
                .GroupBy(n => n.LoanAccountID)
                .Select(g => new
                {
                    LoanAccountID = g.Key,
                    Category = g.OrderByDescending(x => x.AsOfDate).Select(x => x.Category).FirstOrDefault()
                })
                .ToDictionaryAsync(x => x.LoanAccountID, x => x.Category);

            return loans.Select(l =>
            {
                goldMap.TryGetValue(l.LoanAccountID, out var gold);
                depositMap.TryGetValue(l.LoanAccountID, out var pledgedNo);
                npaMap.TryGetValue(l.LoanAccountID, out var npaCat);
                decimal totalDue = l.PrincipalBalance + l.InterestBalance + l.OverdueInterestBalance;

                return new Dictionary<string, object?>(StringComparer.OrdinalIgnoreCase)
                {
                    ["branchName"] = l.BranchName,
                    ["loanAccountNo"] = l.LoanAccountNo ?? "",
                    ["legacyAccountNo"] = l.LegacyAccountNumber ?? "",
                    ["cifNo"] = l.CIFNo ?? "",
                    ["customerName"] = JoinName(l.FirstName, l.MiddleName, l.LastName),
                    ["mobileNo"] = l.MobileNo ?? "",
                    ["aadhaarNo"] = l.AadhaarNo ?? "",
                    ["village"] = l.Village ?? "",
                    ["taluka"] = l.Taluka ?? "",
                    ["employerName"] = l.EmployerName ?? "-",
                    ["employeeCode"] = l.EmployeeCode ?? "",
                    ["loanType"] = l.LoanType,
                    ["loanCode"] = l.LoanCode,
                    ["openingDate"] = FormatIsoDate(l.OpeningDate),
                    ["disbursementDate"] = FormatIsoDate(l.LoanDisbursementDate),
                    ["sanctionedAmount"] = l.SanctionedAmount,
                    ["interestRate"] = l.InterestRate,
                    ["durationMonths"] = l.DurationMonths,
                    ["installmentAmount"] = l.InstallmentAmount,
                    ["principalBalance"] = l.PrincipalBalance,
                    ["interestBalance"] = l.InterestBalance,
                    ["overdueInterestBalance"] = l.OverdueInterestBalance,
                    ["totalDueBalance"] = totalDue,
                    ["maturityDate"] = FormatIsoDate(l.MaturityDate),
                    ["lastInstallmentPaidDate"] = FormatIsoDate(l.LastInstallmentPaidDate),
                    ["npaClass"] = !string.IsNullOrWhiteSpace(npaCat) ? npaCat : l.InitialNpaClassification,
                    ["guarantor1Name"] = JoinName(l.G1First, l.G1Middle, l.G1Last),
                    ["guarantor1Mobile"] = l.G1Mobile ?? "",
                    ["guarantor2Name"] = JoinName(l.G2First, l.G2Middle, l.G2Last),
                    ["guarantor2Mobile"] = l.G2Mobile ?? "",
                    ["securityDetails"] = l.SecurityDetails ?? "",
                    ["goldItemsCount"] = gold?.ItemsCount ?? 0,
                    ["goldGrossWeight"] = gold?.GrossWeight ?? 0m,
                    ["goldNetWeight"] = gold?.NetWeight ?? 0m,
                    ["pledgedDepositNo"] = pledgedNo ?? "",
                    ["status"] = l.Status
                };
            }).ToList();
        }

        private async Task<List<Dictionary<string, object?>>> LoadLoanCollectionsAsync(
            int? branchId, DateTime? dateFrom, DateTime? dateTo, string? dateFieldKey)
        {
            var q = _db.LoanCollections.AsNoTracking();
            if (branchId.HasValue) q = q.Where(c => c.BranchID == branchId.Value);
            if (string.Equals(dateFieldKey, "collectionDate", StringComparison.OrdinalIgnoreCase) || string.IsNullOrWhiteSpace(dateFieldKey))
            {
                if (dateFrom.HasValue) q = q.Where(c => c.CollectionDate >= dateFrom.Value);
                if (dateTo.HasValue) q = q.Where(c => c.CollectionDate < dateTo.Value.AddDays(1));
            }

            var list = await q
                .Select(c => new
                {
                    BranchName = c.Branch != null ? c.Branch.BranchName : "-",
                    c.CollectionDate,
                    c.ReceiptNo,
                    LoanAccountNo = c.LoanAccount != null ? c.LoanAccount.LoanAccountNo : "",
                    LegacyAccountNo = c.LoanAccount != null ? c.LoanAccount.LegacyAccountNumber : null,
                    LoanType = c.LoanAccount != null && c.LoanAccount.LoanRate != null ? c.LoanAccount.LoanRate.LoanType : "-",
                    CIFNo = c.LoanAccount != null && c.LoanAccount.Customer != null ? c.LoanAccount.Customer.CIFNo : null,
                    FirstName = c.LoanAccount != null && c.LoanAccount.Customer != null ? c.LoanAccount.Customer.FirstName : "",
                    MiddleName = c.LoanAccount != null && c.LoanAccount.Customer != null ? c.LoanAccount.Customer.MiddleName : null,
                    LastName = c.LoanAccount != null && c.LoanAccount.Customer != null ? c.LoanAccount.Customer.LastName : "",
                    MobileNo = c.LoanAccount != null && c.LoanAccount.Customer != null ? c.LoanAccount.Customer.MobileNo : null,
                    Village = c.LoanAccount != null && c.LoanAccount.Customer != null ? c.LoanAccount.Customer.Village : null,
                    EmployerName = c.LoanAccount != null && c.LoanAccount.Customer != null && c.LoanAccount.Customer.Employer != null
                        ? c.LoanAccount.Customer.Employer.Name : null,
                    EmployeeCode = c.LoanAccount != null && c.LoanAccount.Customer != null ? c.LoanAccount.Customer.EmployeeCode : null,
                    c.PaymentMode,
                    c.PrincipalCollected,
                    c.InterestCollected,
                    c.ReceivableInterestCollected,
                    c.PenaltyInterestCollected,
                    c.SurchargeCollected,
                    c.ExpensesCollected,
                    c.TotalAmountReceived,
                    c.InterestWaived,
                    c.IsOTS
                })
                .ToListAsync();

            return list.Select(c => new Dictionary<string, object?>(StringComparer.OrdinalIgnoreCase)
            {
                ["branchName"] = c.BranchName,
                ["collectionDate"] = FormatIsoDate(c.CollectionDate),
                ["receiptNo"] = c.ReceiptNo ?? "",
                ["loanAccountNo"] = c.LoanAccountNo ?? "",
                ["legacyAccountNo"] = c.LegacyAccountNo ?? "",
                ["loanType"] = c.LoanType,
                ["cifNo"] = c.CIFNo ?? "",
                ["customerName"] = JoinName(c.FirstName, c.MiddleName, c.LastName),
                ["mobileNo"] = c.MobileNo ?? "",
                ["village"] = c.Village ?? "",
                ["employerName"] = c.EmployerName ?? "-",
                ["employeeCode"] = c.EmployeeCode ?? "",
                ["paymentMode"] = c.PaymentMode,
                ["principalCollected"] = c.PrincipalCollected,
                ["interestCollected"] = c.InterestCollected,
                ["receivableInterestCollected"] = c.ReceivableInterestCollected,
                ["penaltyInterestCollected"] = c.PenaltyInterestCollected,
                ["surchargeCollected"] = c.SurchargeCollected,
                ["expensesCollected"] = c.ExpensesCollected,
                ["totalAmountReceived"] = c.TotalAmountReceived,
                ["interestWaived"] = c.InterestWaived,
                ["isOts"] = c.IsOTS
            }).ToList();
        }

        private async Task<List<Dictionary<string, object?>>> LoadVouchersAsync(
            int? branchId, DateTime? dateFrom, DateTime? dateTo, string? dateFieldKey)
        {
            var q = _db.VoucherDetails.AsNoTracking()
                .Where(vd => vd.Voucher != null);

            if (branchId.HasValue) q = q.Where(vd => vd.Voucher!.BranchID == branchId.Value);
            if (string.Equals(dateFieldKey, "voucherDate", StringComparison.OrdinalIgnoreCase) || string.IsNullOrWhiteSpace(dateFieldKey))
            {
                if (dateFrom.HasValue) q = q.Where(vd => vd.Voucher!.VoucherDate >= dateFrom.Value);
                if (dateTo.HasValue) q = q.Where(vd => vd.Voucher!.VoucherDate < dateTo.Value.AddDays(1));
            }

            var list = await q
                .Select(vd => new
                {
                    BranchName = vd.Voucher!.Branch != null ? vd.Voucher.Branch.BranchName : "-",
                    vd.Voucher.VoucherDate,
                    vd.Voucher.VoucherNo,
                    vd.Voucher.VoucherType,
                    vd.Voucher.ScrollNo,
                    vd.Voucher.Status,
                    vd.Voucher.Narration,
                    LedgerCode = vd.Ledger != null ? vd.Ledger.LedgerCode : null,
                    LedgerName = vd.Ledger != null ? vd.Ledger.LedgerName : "-",
                    AccountGroupName = vd.Ledger != null && vd.Ledger.AccountGroup != null ? vd.Ledger.AccountGroup.GroupName : "-",
                    CIFNo = vd.Customer != null ? vd.Customer.CIFNo : null,
                    FirstName = vd.Customer != null ? vd.Customer.FirstName : null,
                    MiddleName = vd.Customer != null ? vd.Customer.MiddleName : null,
                    LastName = vd.Customer != null ? vd.Customer.LastName : null,
                    vd.DrCr,
                    vd.Amount
                })
                .ToListAsync();

            return list.Select(v => new Dictionary<string, object?>(StringComparer.OrdinalIgnoreCase)
            {
                ["branchName"] = v.BranchName,
                ["voucherDate"] = FormatIsoDate(v.VoucherDate),
                ["voucherNo"] = v.VoucherNo,
                ["voucherType"] = v.VoucherType,
                ["scrollNo"] = v.ScrollNo ?? 0,
                ["status"] = v.Status,
                ["ledgerCode"] = v.LedgerCode ?? "",
                ["ledgerName"] = v.LedgerName,
                ["accountGroupName"] = v.AccountGroupName,
                ["cifNo"] = v.CIFNo ?? "",
                ["customerName"] = JoinName(v.FirstName, v.MiddleName, v.LastName),
                ["drCr"] = v.DrCr,
                ["debitAmount"] = string.Equals(v.DrCr, "Dr", StringComparison.OrdinalIgnoreCase) ? v.Amount : 0m,
                ["creditAmount"] = string.Equals(v.DrCr, "Cr", StringComparison.OrdinalIgnoreCase) ? v.Amount : 0m,
                ["amount"] = v.Amount,
                ["narration"] = v.Narration ?? ""
            }).ToList();
        }

        private async Task<List<Dictionary<string, object?>>> LoadLockersAsync(
            int? branchId, DateTime? dateFrom, DateTime? dateTo, string? dateFieldKey)
        {
            var q = _db.LockerAllotments.AsNoTracking();
            if (branchId.HasValue) q = q.Where(a => a.BranchID == branchId.Value);
            if (string.Equals(dateFieldKey, "expiryDate", StringComparison.OrdinalIgnoreCase))
            {
                if (dateFrom.HasValue) q = q.Where(a => a.ExpiryDate >= dateFrom.Value);
                if (dateTo.HasValue) q = q.Where(a => a.ExpiryDate < dateTo.Value.AddDays(1));
            }
            else if (string.Equals(dateFieldKey, "allotmentDate", StringComparison.OrdinalIgnoreCase))
            {
                if (dateFrom.HasValue) q = q.Where(a => a.AllotmentDate >= dateFrom.Value);
                if (dateTo.HasValue) q = q.Where(a => a.AllotmentDate < dateTo.Value.AddDays(1));
            }

            var list = await q
                .Select(a => new
                {
                    BranchName = a.Branch != null ? a.Branch.BranchName : "-",
                    a.LockerAccountNo,
                    CabinetNo = a.Locker != null ? a.Locker.CabinetNo : "-",
                    LockerNo = a.Locker != null ? a.Locker.LockerNo : "-",
                    KeyNo = a.Locker != null ? a.Locker.KeyNo : "-",
                    LockerTypeName = a.Locker != null && a.Locker.LockerType != null ? a.Locker.LockerType.TypeName : "-",
                    CIFNo = a.Customer != null ? a.Customer.CIFNo : (a.Member != null && a.Member.Customer != null ? a.Member.Customer.CIFNo : null),
                    FirstName = a.Customer != null ? a.Customer.FirstName : (a.Member != null && a.Member.Customer != null ? a.Member.Customer.FirstName : ""),
                    MiddleName = a.Customer != null ? a.Customer.MiddleName : (a.Member != null && a.Member.Customer != null ? a.Member.Customer.MiddleName : null),
                    LastName = a.Customer != null ? a.Customer.LastName : (a.Member != null && a.Member.Customer != null ? a.Member.Customer.LastName : ""),
                    MobileNo = a.Customer != null ? a.Customer.MobileNo : (a.Member != null && a.Member.Customer != null ? a.Member.Customer.MobileNo : null),
                    Village = a.Customer != null ? a.Customer.Village : (a.Member != null && a.Member.Customer != null ? a.Member.Customer.Village : null),
                    a.OperatingInstruction,
                    a.AllotmentDate,
                    a.ExpiryDate,
                    a.AnnualRent,
                    a.SecurityDepositAmount,
                    a.AdvanceRentPaid,
                    a.IsAutoDebitEnabled,
                    a.NomineeName,
                    a.NomineeRelation,
                    a.Status
                })
                .ToListAsync();

            return list.Select(a => new Dictionary<string, object?>(StringComparer.OrdinalIgnoreCase)
            {
                ["branchName"] = a.BranchName,
                ["lockerAccountNo"] = a.LockerAccountNo,
                ["cabinetNo"] = a.CabinetNo,
                ["lockerNo"] = a.LockerNo,
                ["keyNo"] = a.KeyNo,
                ["lockerTypeName"] = a.LockerTypeName,
                ["cifNo"] = a.CIFNo ?? "",
                ["customerName"] = JoinName(a.FirstName, a.MiddleName, a.LastName),
                ["mobileNo"] = a.MobileNo ?? "",
                ["village"] = a.Village ?? "",
                ["operatingInstruction"] = a.OperatingInstruction,
                ["allotmentDate"] = FormatIsoDate(a.AllotmentDate),
                ["expiryDate"] = FormatIsoDate(a.ExpiryDate),
                ["annualRent"] = a.AnnualRent,
                ["securityDepositAmount"] = a.SecurityDepositAmount,
                ["advanceRentPaid"] = a.AdvanceRentPaid,
                ["isAutoDebitEnabled"] = a.IsAutoDebitEnabled,
                ["nomineeName"] = a.NomineeName ?? "",
                ["nomineeRelation"] = a.NomineeRelation ?? "",
                ["status"] = a.Status
            }).ToList();
        }

        private async Task<List<Dictionary<string, object?>>> LoadInvestmentsAsync(
            int? branchId, DateTime? dateFrom, DateTime? dateTo, string? dateFieldKey)
        {
            var q = _db.InvestmentAccounts.AsNoTracking();
            if (branchId.HasValue) q = q.Where(i => i.BranchID == branchId.Value);
            if (string.Equals(dateFieldKey, "maturityDate", StringComparison.OrdinalIgnoreCase))
            {
                if (dateFrom.HasValue) q = q.Where(i => i.MaturityDate >= dateFrom.Value);
                if (dateTo.HasValue) q = q.Where(i => i.MaturityDate < dateTo.Value.AddDays(1));
            }
            else if (string.Equals(dateFieldKey, "investmentDate", StringComparison.OrdinalIgnoreCase))
            {
                if (dateFrom.HasValue) q = q.Where(i => i.InvestmentDate >= dateFrom.Value);
                if (dateTo.HasValue) q = q.Where(i => i.InvestmentDate < dateTo.Value.AddDays(1));
            }

            var list = await q
                .Select(i => new
                {
                    BranchName = i.Branch != null ? i.Branch.BranchName : "-",
                    i.InvestmentNo,
                    i.OldInvestmentNo,
                    i.DepositReceiptNo,
                    InstitutionName = i.InvestmentInstitution != null ? i.InvestmentInstitution.InstitutionName : "-",
                    InstitutionType = i.InvestmentInstitution != null ? i.InvestmentInstitution.InstitutionType : "-",
                    SchemeName = i.InvestmentScheme != null ? i.InvestmentScheme.SchemeName : "-",
                    i.FundPurpose,
                    i.InvestmentDate,
                    i.PrincipalAmount,
                    i.InterestRate,
                    i.MaturityDate,
                    i.ExpectedMaturityAmount,
                    i.BookValue,
                    i.NomineeName,
                    i.Status
                })
                .ToListAsync();

            return list.Select(i => new Dictionary<string, object?>(StringComparer.OrdinalIgnoreCase)
            {
                ["branchName"] = i.BranchName,
                ["investmentNo"] = i.InvestmentNo ?? "",
                ["oldInvestmentNo"] = i.OldInvestmentNo ?? "",
                ["depositReceiptNo"] = i.DepositReceiptNo ?? "",
                ["institutionName"] = i.InstitutionName,
                ["institutionType"] = i.InstitutionType,
                ["schemeName"] = i.SchemeName,
                ["fundPurpose"] = i.FundPurpose,
                ["investmentDate"] = FormatIsoDate(i.InvestmentDate),
                ["principalAmount"] = i.PrincipalAmount,
                ["interestRate"] = i.InterestRate,
                ["maturityDate"] = FormatIsoDate(i.MaturityDate),
                ["expectedMaturityAmount"] = i.ExpectedMaturityAmount,
                ["bookValue"] = i.BookValue,
                ["nomineeName"] = i.NomineeName ?? "",
                ["status"] = i.Status
            }).ToList();
        }

        private async Task<List<Dictionary<string, object?>>> LoadAssetsAsync(
            int? branchId, DateTime? dateFrom, DateTime? dateTo, string? dateFieldKey)
        {
            var q = _db.Assets.AsNoTracking();
            if (branchId.HasValue) q = q.Where(a => a.BranchID == branchId.Value);
            if (string.Equals(dateFieldKey, "purchaseDate", StringComparison.OrdinalIgnoreCase))
            {
                if (dateFrom.HasValue) q = q.Where(a => a.PurchaseDate >= dateFrom.Value);
                if (dateTo.HasValue) q = q.Where(a => a.PurchaseDate < dateTo.Value.AddDays(1));
            }

            var list = await q
                .Select(a => new
                {
                    BranchName = a.Branch != null ? a.Branch.BranchName : "-",
                    a.AssetCode,
                    a.AssetName,
                    CategoryName = a.Category != null ? a.Category.CategoryName : "-",
                    a.Quantity,
                    a.PurchaseDate,
                    a.OriginalCost,
                    a.AccumulatedDepreciation,
                    a.CurrentBookValue,
                    a.Location,
                    a.Custodian,
                    a.Status
                })
                .ToListAsync();

            return list.Select(a => new Dictionary<string, object?>(StringComparer.OrdinalIgnoreCase)
            {
                ["branchName"] = a.BranchName,
                ["assetCode"] = a.AssetCode,
                ["assetName"] = a.AssetName,
                ["categoryName"] = a.CategoryName,
                ["quantity"] = a.Quantity,
                ["purchaseDate"] = FormatIsoDate(a.PurchaseDate),
                ["originalCost"] = a.OriginalCost,
                ["accumulatedDepreciation"] = a.AccumulatedDepreciation,
                ["currentBookValue"] = a.CurrentBookValue,
                ["location"] = a.Location ?? "-",
                ["custodian"] = a.Custodian ?? "-",
                ["status"] = a.Status
            }).ToList();
        }

        private async Task<List<Dictionary<string, object?>>> LoadBorrowingsAsync(
            int? branchId, DateTime? dateFrom, DateTime? dateTo, string? dateFieldKey)
        {
            var q = _db.SansthaBorrowings.AsNoTracking();
            if (branchId.HasValue) q = q.Where(b => b.BranchID == branchId.Value);
            if (string.Equals(dateFieldKey, "disbursementDate", StringComparison.OrdinalIgnoreCase))
            {
                if (dateFrom.HasValue) q = q.Where(b => b.DisbursementDate >= dateFrom.Value);
                if (dateTo.HasValue) q = q.Where(b => b.DisbursementDate < dateTo.Value.AddDays(1));
            }
            else if (string.Equals(dateFieldKey, "sanctionDate", StringComparison.OrdinalIgnoreCase))
            {
                if (dateFrom.HasValue) q = q.Where(b => b.SanctionDate >= dateFrom.Value);
                if (dateTo.HasValue) q = q.Where(b => b.SanctionDate < dateTo.Value.AddDays(1));
            }

            var list = await q
                .Select(b => new
                {
                    BranchName = b.Branch != null ? b.Branch.BranchName : "-",
                    b.BorrowingNo,
                    b.ExternalLoanAccountNo,
                    b.LenderName,
                    b.LenderBranchName,
                    b.BorrowingType,
                    b.SanctionDate,
                    b.DisbursementDate,
                    b.MaturityDate,
                    b.SanctionedAmount,
                    b.DisbursedAmount,
                    b.OutstandingPrincipal,
                    b.TotalInterestPaid,
                    b.BorrowingInterestRate,
                    b.InstallmentAmount,
                    b.Status
                })
                .ToListAsync();

            return list.Select(b => new Dictionary<string, object?>(StringComparer.OrdinalIgnoreCase)
            {
                ["branchName"] = b.BranchName,
                ["borrowingNo"] = b.BorrowingNo,
                ["externalLoanAccountNo"] = b.ExternalLoanAccountNo ?? "",
                ["lenderName"] = b.LenderName,
                ["lenderBranchName"] = b.LenderBranchName ?? "",
                ["borrowingType"] = b.BorrowingType,
                ["sanctionDate"] = FormatIsoDate(b.SanctionDate),
                ["disbursementDate"] = FormatIsoDate(b.DisbursementDate),
                ["maturityDate"] = FormatIsoDate(b.MaturityDate),
                ["sanctionedAmount"] = b.SanctionedAmount,
                ["disbursedAmount"] = b.DisbursedAmount,
                ["outstandingPrincipal"] = b.OutstandingPrincipal,
                ["totalInterestPaid"] = b.TotalInterestPaid,
                ["borrowingInterestRate"] = b.BorrowingInterestRate,
                ["installmentAmount"] = b.InstallmentAmount,
                ["status"] = b.Status
            }).ToList();
        }

        // -----------------------------------------------------------------
        // Filtering, Sorting & Helpers
        // -----------------------------------------------------------------

        private static List<Dictionary<string, object?>> ApplyFilter(
            List<Dictionary<string, object?>> rows,
            ReportFieldMetadata meta,
            ReportFilterCondition filter)
        {
            string op = (filter.Operator ?? "eq").Trim().ToLowerInvariant();
            string val = (filter.Value ?? string.Empty).Trim();
            string valTo = (filter.ValueTo ?? string.Empty).Trim();
            var listVals = filter.Values?.Where(v => !string.IsNullOrWhiteSpace(v)).Select(v => v.Trim()).ToList() ?? new List<string>();

            if (op == "in")
            {
                if (listVals.Count == 0 && !string.IsNullOrWhiteSpace(val))
                    listVals = val.Split(',').Select(s => s.Trim()).Where(s => s.Length > 0).ToList();
                if (listVals.Count == 0) return rows;
                var set = new HashSet<string>(listVals, StringComparer.OrdinalIgnoreCase);
                return rows.Where(r => r.TryGetValue(meta.Key, out var raw) && set.Contains(Convert.ToString(raw) ?? string.Empty)).ToList();
            }

            if (string.IsNullOrWhiteSpace(val) && op != "between") return rows;

            if (meta.DataType is "currency" or "number")
            {
                bool hasV1 = decimal.TryParse(val, NumberStyles.Any, CultureInfo.InvariantCulture, out decimal d1);
                bool hasV2 = decimal.TryParse(valTo, NumberStyles.Any, CultureInfo.InvariantCulture, out decimal d2);
                return rows.Where(r =>
                {
                    decimal rv = r.TryGetValue(meta.Key, out var raw) ? ToDecimal(raw) : 0m;
                    return op switch
                    {
                        "eq" => hasV1 && rv == d1,
                        "neq" => hasV1 && rv != d1,
                        "gt" => hasV1 && rv > d1,
                        "gte" => hasV1 && rv >= d1,
                        "lt" => hasV1 && rv < d1,
                        "lte" => hasV1 && rv <= d1,
                        "between" => (!hasV1 || rv >= d1) && (!hasV2 || rv <= d2),
                        _ => true
                    };
                }).ToList();
            }

            if (meta.DataType == "date")
            {
                var d1 = TryParseDate(val)?.Date;
                var d2 = TryParseDate(valTo)?.Date;
                return rows.Where(r =>
                {
                    var rv = r.TryGetValue(meta.Key, out var raw) ? ToDateOnly(raw) : null;
                    if (!rv.HasValue) return false;
                    return op switch
                    {
                        "eq" => d1.HasValue && rv.Value == d1.Value,
                        "neq" => d1.HasValue && rv.Value != d1.Value,
                        "gt" => d1.HasValue && rv.Value > d1.Value,
                        "gte" => d1.HasValue && rv.Value >= d1.Value,
                        "lt" => d1.HasValue && rv.Value < d1.Value,
                        "lte" => d1.HasValue && rv.Value <= d1.Value,
                        "between" => (!d1.HasValue || rv.Value >= d1.Value) && (!d2.HasValue || rv.Value <= d2.Value),
                        _ => true
                    };
                }).ToList();
            }

            if (meta.DataType == "boolean")
            {
                bool target = val.Equals("true", StringComparison.OrdinalIgnoreCase) ||
                              val.Equals("1", StringComparison.OrdinalIgnoreCase) ||
                              val.Equals("yes", StringComparison.OrdinalIgnoreCase) ||
                              val.Equals("होय", StringComparison.OrdinalIgnoreCase);
                return rows.Where(r =>
                {
                    bool rv = r.TryGetValue(meta.Key, out var raw) && raw is bool b ? b : string.Equals(Convert.ToString(raw), "true", StringComparison.OrdinalIgnoreCase);
                    return op == "neq" ? rv != target : rv == target;
                }).ToList();
            }

            // Text / Status
            return rows.Where(r =>
            {
                string rv = r.TryGetValue(meta.Key, out var raw) ? (Convert.ToString(raw) ?? string.Empty).Trim() : string.Empty;
                return op switch
                {
                    "eq" => string.Equals(rv, val, StringComparison.OrdinalIgnoreCase),
                    "neq" => !string.Equals(rv, val, StringComparison.OrdinalIgnoreCase),
                    "contains" => rv.IndexOf(val, StringComparison.OrdinalIgnoreCase) >= 0,
                    _ => rv.IndexOf(val, StringComparison.OrdinalIgnoreCase) >= 0
                };
            }).ToList();
        }

        private static object GetSortKey(Dictionary<string, object?> row, ReportFieldMetadata meta)
        {
            if (!row.TryGetValue(meta.Key, out var raw) || raw == null)
            {
                return meta.DataType is "currency" or "number" ? decimal.MinValue : string.Empty;
            }
            if (meta.DataType is "currency" or "number") return ToDecimal(raw);
            if (meta.DataType == "date") return ToDateOnly(raw) ?? DateTime.MinValue;
            if (meta.DataType == "boolean") return raw is bool b ? (b ? 1 : 0) : 0;
            return Convert.ToString(raw) ?? string.Empty;
        }

        private static Dictionary<string, object?> ProjectRow(
            Dictionary<string, object?> source,
            List<ReportExecuteColumnDto> columns)
        {
            var projected = new Dictionary<string, object?>(StringComparer.OrdinalIgnoreCase);
            foreach (var col in columns)
            {
                projected[col.FieldKey] = source.TryGetValue(col.FieldKey, out var val) ? val : null;
            }
            return projected;
        }

        private static string FormatGroupValue(object? raw, string dataType)
        {
            if (raw == null) return "(माहिती नाही)";
            if (dataType == "boolean") return (raw is bool b && b) ? "होय (Yes)" : "नाही (No)";
            var str = Convert.ToString(raw)?.Trim();
            return string.IsNullOrEmpty(str) ? "(माहिती नाही)" : str;
        }

        private static string JoinName(params string?[] parts) =>
            string.Join(" ", parts.Where(p => !string.IsNullOrWhiteSpace(p)).Select(p => p!.Trim()));

        private static string? FormatIsoDate(DateTime? dt) => dt?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

        private static DateTime? TryParseDate(string? raw)
        {
            if (string.IsNullOrWhiteSpace(raw)) return null;
            if (DateTime.TryParse(raw.Trim(), CultureInfo.InvariantCulture, DateTimeStyles.AssumeLocal, out var dt))
                return dt;
            if (DateTime.TryParseExact(raw.Trim(), new[] { "dd/MM/yyyy", "dd-MM-yyyy", "yyyy-MM-dd" },
                CultureInfo.InvariantCulture, DateTimeStyles.None, out dt))
                return dt;
            return null;
        }

        private static DateTime? ToDateOnly(object? raw)
        {
            if (raw is DateTime dt) return dt.Date;
            return TryParseDate(Convert.ToString(raw))?.Date;
        }

        private static decimal ToDecimal(object? raw)
        {
            if (raw == null) return 0m;
            if (raw is decimal d) return d;
            if (raw is int i) return i;
            if (raw is long l) return l;
            if (raw is double db) return (decimal)db;
            return decimal.TryParse(Convert.ToString(raw), NumberStyles.Any, CultureInfo.InvariantCulture, out var parsed)
                ? parsed
                : 0m;
        }

        private static bool IsValidAlign(string? align)
        {
            if (string.IsNullOrWhiteSpace(align)) return false;
            var a = align.Trim().ToLowerInvariant();
            return a is "left" or "right" or "center";
        }
    }
}
