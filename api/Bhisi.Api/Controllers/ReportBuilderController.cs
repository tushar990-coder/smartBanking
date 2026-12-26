using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading.Tasks;
using Bhisi.Api.Data;
using Bhisi.Api.Helpers;
using Bhisi.Api.Models;
using Bhisi.Api.Services;
using Bhisi.Api.Services.ReportBuilder;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using QuestPDF.Fluent;

namespace Bhisi.Api.Controllers
{
    [Route("api/[controller]")]
    [ApiController]
    [Authorize]
    public class ReportBuilderController : ControllerBase
    {
        private readonly AppDbContext _db;
        private readonly ReportBuilderQueryService _queryService;

        private static readonly JsonSerializerOptions _jsonOptions = new()
        {
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
            PropertyNameCaseInsensitive = true
        };

        public ReportBuilderController(AppDbContext db, ReportBuilderQueryService queryService)
        {
            _db = db;
            _queryService = queryService;
        }

        // GET: api/ReportBuilder/Catalog
        [HttpGet("Catalog")]
        public IActionResult GetCatalog()
        {
            return Ok(ReportBuilderCatalog.GetAllModules());
        }

        // GET: api/ReportBuilder/Templates?moduleKey=&branchId=
        [HttpGet("Templates")]
        public async Task<IActionResult> GetTemplates([FromQuery] string? moduleKey = null, [FromQuery] int? branchId = null)
        {
            await ReportBuilderQueryService.EnsureSchemaAsync(_db);
            await ReportBuilderStarterTemplates.SeedIfEmptyAsync(_db);

            int currentUserId = User.GetUserId();
            bool isHoAdmin = User.IsHeadOfficeAdmin();
            int? effectiveBranchId = User.ResolveOptionalBranchId(branchId);

            var query = _db.CustomReportTemplates.AsNoTracking()
                .Where(t => t.IsActive);

            if (!string.IsNullOrWhiteSpace(moduleKey))
            {
                string mk = moduleKey.Trim();
                query = query.Where(t => t.ModuleKey == mk);
            }

            // Branch visibility: Global (null) or matching branch (HO can see all if branchId is null)
            if (effectiveBranchId.HasValue)
            {
                query = query.Where(t => t.BranchID == null || t.BranchID == effectiveBranchId.Value);
            }

            // Sharing visibility: Shared or owned by current user (HO Admin sees all)
            if (!isHoAdmin)
            {
                query = query.Where(t => t.Visibility == "Shared" || t.CreatedByUserID == currentUserId);
            }

            var items = await query
                .OrderByDescending(t => t.UpdatedAt ?? t.CreatedAt)
                .ThenBy(t => t.ReportNameMr)
                .ToListAsync();

            var result = items.Select(t => MapToDto(t, currentUserId, isHoAdmin)).ToList();
            return Ok(result);
        }

        // GET: api/ReportBuilder/Templates/{id}
        [HttpGet("Templates/{id:int}")]
        public async Task<IActionResult> GetTemplateById(int id)
        {
            await ReportBuilderQueryService.EnsureSchemaAsync(_db);

            var entity = await _db.CustomReportTemplates.AsNoTracking()
                .FirstOrDefaultAsync(t => t.TemplateID == id && t.IsActive);

            if (entity == null) return NotFound(new { message = "रिपोर्ट टेम्पलेट सापडले नाही." });

            int currentUserId = User.GetUserId();
            bool isHoAdmin = User.IsHeadOfficeAdmin();
            int operatingBranch = User.GetOperatingBranchId();

            if (!isHoAdmin)
            {
                bool branchAllowed = entity.BranchID == null || entity.BranchID == operatingBranch;
                bool shareAllowed = entity.Visibility == "Shared" || entity.CreatedByUserID == currentUserId;
                if (!branchAllowed || !shareAllowed) return Forbid();
            }

            return Ok(MapToDto(entity, currentUserId, isHoAdmin));
        }

        // POST: api/ReportBuilder/Templates
        [HttpPost("Templates")]
        public async Task<IActionResult> CreateTemplate([FromBody] SaveReportTemplateRequestDto request)
        {
            await ReportBuilderQueryService.EnsureSchemaAsync(_db);

            if (request == null || string.IsNullOrWhiteSpace(request.ReportNameMr))
                return BadRequest(new { message = "कृपया रिपोर्टचे नाव प्रविष्ट करा." });

            var moduleMeta = ReportBuilderCatalog.GetModule(request.ModuleKey);
            if (moduleMeta == null)
                return BadRequest(new { message = $"अवैध मॉड्यूल: '{request.ModuleKey}'." });

            int currentUserId = User.GetUserId();
            string currentUsername = User.GetUsername();
            bool isHoAdmin = User.IsHeadOfficeAdmin();

            int? targetBranchId = isHoAdmin
                ? (request.BranchID.HasValue && request.BranchID.Value > 0 ? request.BranchID.Value : null)
                : User.GetOperatingBranchId();

            var definition = request.Definition ?? new ReportDefinitionDto();
            definition.ModuleKey = moduleMeta.ModuleKey;

            var entity = new CustomReportTemplate
            {
                ReportNameMr = request.ReportNameMr.Trim(),
                ReportSubtitle = string.IsNullOrWhiteSpace(request.ReportSubtitle) ? null : request.ReportSubtitle.Trim(),
                ModuleKey = moduleMeta.ModuleKey,
                DefinitionJson = JsonSerializer.Serialize(definition, _jsonOptions),
                Visibility = string.Equals(request.Visibility, "Private", StringComparison.OrdinalIgnoreCase) ? "Private" : "Shared",
                BranchID = targetBranchId,
                CreatedByUserID = currentUserId,
                CreatedByName = currentUsername,
                CreatedAt = DateTime.UtcNow,
                IsSystemStarter = false,
                IsActive = true
            };

            _db.CustomReportTemplates.Add(entity);
            await _db.SaveChangesAsync();

            return Ok(MapToDto(entity, currentUserId, isHoAdmin));
        }

        // PUT: api/ReportBuilder/Templates/{id}
        [HttpPut("Templates/{id:int}")]
        public async Task<IActionResult> UpdateTemplate(int id, [FromBody] SaveReportTemplateRequestDto request)
        {
            await ReportBuilderQueryService.EnsureSchemaAsync(_db);

            var entity = await _db.CustomReportTemplates
                .FirstOrDefaultAsync(t => t.TemplateID == id && t.IsActive);

            if (entity == null) return NotFound(new { message = "रिपोर्ट टेम्पलेट सापडले नाही." });

            int currentUserId = User.GetUserId();
            bool isHoAdmin = User.IsHeadOfficeAdmin();

            if (!isHoAdmin && entity.CreatedByUserID != currentUserId)
                return StatusCode(403, new { message = "तुम्हाला फक्त स्वतः बनवलेले रिपोर्ट्स बदलण्याचा अधिकार आहे." });

            if (string.IsNullOrWhiteSpace(request.ReportNameMr))
                return BadRequest(new { message = "कृपया रिपोर्टचे नाव प्रविष्ट करा." });

            var moduleMeta = ReportBuilderCatalog.GetModule(request.ModuleKey);
            if (moduleMeta == null)
                return BadRequest(new { message = $"अवैध मॉड्यूल: '{request.ModuleKey}'." });

            var definition = request.Definition ?? new ReportDefinitionDto();
            definition.ModuleKey = moduleMeta.ModuleKey;

            entity.ReportNameMr = request.ReportNameMr.Trim();
            entity.ReportSubtitle = string.IsNullOrWhiteSpace(request.ReportSubtitle) ? null : request.ReportSubtitle.Trim();
            entity.ModuleKey = moduleMeta.ModuleKey;
            entity.DefinitionJson = JsonSerializer.Serialize(definition, _jsonOptions);
            entity.Visibility = string.Equals(request.Visibility, "Private", StringComparison.OrdinalIgnoreCase) ? "Private" : "Shared";
            if (isHoAdmin)
            {
                entity.BranchID = request.BranchID.HasValue && request.BranchID.Value > 0 ? request.BranchID.Value : null;
            }
            entity.UpdatedAt = DateTime.UtcNow;

            await _db.SaveChangesAsync();
            return Ok(MapToDto(entity, currentUserId, isHoAdmin));
        }

        // POST: api/ReportBuilder/Templates/{id}/Clone
        [HttpPost("Templates/{id:int}/Clone")]
        public async Task<IActionResult> CloneTemplate(int id)
        {
            await ReportBuilderQueryService.EnsureSchemaAsync(_db);

            var source = await _db.CustomReportTemplates.AsNoTracking()
                .FirstOrDefaultAsync(t => t.TemplateID == id && t.IsActive);

            if (source == null) return NotFound(new { message = "मूळ रिपोर्ट टेम्पलेट सापडले नाही." });

            int currentUserId = User.GetUserId();
            bool isHoAdmin = User.IsHeadOfficeAdmin();
            int operatingBranch = User.GetOperatingBranchId();

            if (!isHoAdmin)
            {
                bool branchAllowed = source.BranchID == null || source.BranchID == operatingBranch;
                bool shareAllowed = source.Visibility == "Shared" || source.CreatedByUserID == currentUserId;
                if (!branchAllowed || !shareAllowed) return Forbid();
            }

            var clone = new CustomReportTemplate
            {
                ReportNameMr = $"{source.ReportNameMr} (प्रत)",
                ReportSubtitle = source.ReportSubtitle,
                ModuleKey = source.ModuleKey,
                DefinitionJson = source.DefinitionJson,
                Visibility = "Private",
                BranchID = isHoAdmin ? source.BranchID : operatingBranch,
                CreatedByUserID = currentUserId,
                CreatedByName = User.GetUsername(),
                CreatedAt = DateTime.UtcNow,
                IsSystemStarter = false,
                IsActive = true
            };

            _db.CustomReportTemplates.Add(clone);
            await _db.SaveChangesAsync();

            return Ok(MapToDto(clone, currentUserId, isHoAdmin));
        }

        // DELETE: api/ReportBuilder/Templates/{id}
        [HttpDelete("Templates/{id:int}")]
        public async Task<IActionResult> DeleteTemplate(int id)
        {
            await ReportBuilderQueryService.EnsureSchemaAsync(_db);

            var entity = await _db.CustomReportTemplates
                .FirstOrDefaultAsync(t => t.TemplateID == id && t.IsActive);

            if (entity == null) return NotFound(new { message = "रिपोर्ट टेम्पलेट सापडले नाही." });

            int currentUserId = User.GetUserId();
            bool isHoAdmin = User.IsHeadOfficeAdmin();

            if (!isHoAdmin && entity.CreatedByUserID != currentUserId)
                return StatusCode(403, new { message = "तुम्हाला फक्त स्वतः बनवलेले रिपोर्ट्स काढण्याचा अधिकार आहे." });

            entity.IsActive = false;
            entity.UpdatedAt = DateTime.UtcNow;
            await _db.SaveChangesAsync();

            return Ok(new { message = "रिपोर्ट टेम्पलेट यशस्वीरित्या हटवले गेले." });
        }

        // POST: api/ReportBuilder/SeedStarters
        [HttpPost("SeedStarters")]
        public async Task<IActionResult> SeedStarters()
        {
            if (!User.IsHeadOfficeAdmin())
                return Forbid();

            await ReportBuilderQueryService.EnsureSchemaAsync(_db);
            int added = await ReportBuilderStarterTemplates.RestoreMissingStartersAsync(_db);
            return Ok(new
            {
                addedCount = added,
                message = added > 0
                    ? $"{added} रेडीमेड स्टार्टर रिपोर्ट टेम्पलेट्स जोडली गेली."
                    : "सर्व स्टार्टर टेम्पलेट्स आधीपासून उपलब्ध आहेत."
            });
        }

        // POST: api/ReportBuilder/Execute
        [HttpPost("Execute")]
        public async Task<IActionResult> ExecuteReport([FromBody] ReportExecuteRequestDto request)
        {
            if (request == null)
                return BadRequest(new { message = "रिपोर्ट विनंती रिकामी आहे." });

            try
            {
                int? effectiveBranchId = User.ResolveOptionalBranchId(request.BranchID);
                var result = await _queryService.ExecuteAsync(request, effectiveBranchId);
                return Ok(result);
            }
            catch (ArgumentException ex)
            {
                return BadRequest(new { message = ex.Message });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "कस्टम रिपोर्ट तयार करताना त्रुटी आली: " + ex.Message });
            }
        }

        // POST: api/ReportBuilder/ExportPdf
        [HttpPost("ExportPdf")]
        public async Task<IActionResult> ExportPdf([FromBody] ReportExportPdfRequestDto request)
        {
            if (request == null)
                return BadRequest(new { message = "PDF विनंती रिकामी आहे." });

            try
            {
                int? effectiveBranchId = User.ResolveOptionalBranchId(request.BranchID);
                var def = request.Definition ?? new ReportDefinitionDto { ModuleKey = request.ModuleKey };

                var execReq = new ReportExecuteRequestDto
                {
                    ModuleKey = !string.IsNullOrWhiteSpace(request.ModuleKey) ? request.ModuleKey : def.ModuleKey,
                    BranchID = effectiveBranchId,
                    IsPreview = false,
                    Definition = def
                };

                var data = await _queryService.ExecuteAsync(execReq, effectiveBranchId);

                var sanstha = await _db.SansthaDetails.AsNoTracking().FirstOrDefaultAsync();
                string sansthaName = sanstha?.SansthaName ?? "सहकारी पतसंस्था मर्या.";
                string sansthaAddress = string.Join(", ", new[]
                {
                    sanstha?.Address,
                    sanstha?.Village,
                    sanstha?.Taluka,
                    sanstha?.District
                }.Where(s => !string.IsNullOrWhiteSpace(s)).Select(s => s!.Trim()));
                string regNo = sanstha?.RegistrationNo ?? "-";
                string regDate = sanstha?.RegistrationDate.HasValue == true
                    ? sanstha.RegistrationDate.Value.ToString("dd/MM/yyyy")
                    : "-";

                string branchName = effectiveBranchId.HasValue
                    ? (await _db.Branches.AsNoTracking()
                        .Where(b => b.BranchID == effectiveBranchId.Value)
                        .Select(b => b.BranchName)
                        .FirstOrDefaultAsync()) ?? "मुख्य शाखा"
                    : "सर्व शाखा (एकत्रित)";

                string periodText = !string.IsNullOrWhiteSpace(request.PeriodText)
                    ? request.PeriodText.Trim()
                    : (!string.IsNullOrWhiteSpace(def.DateFrom) || !string.IsNullOrWhiteSpace(def.DateTo))
                        ? $"{CbsQuestPdfComponents.FmtDate(def.DateFrom)} ते {CbsQuestPdfComponents.FmtDate(def.DateTo)}"
                        : $"दिनांक {DateTime.Today:dd/MM/yyyy} अखेर";

                string reportTitle = !string.IsNullOrWhiteSpace(request.ReportTitleMr)
                    ? request.ReportTitleMr.Trim()
                    : data.ModuleLabelMr;

                QuestPdfFontHelper.EnsureInitialized();
                var doc = new DynamicReportQuestPdfDocument(
                    data,
                    def,
                    reportTitle,
                    request.ReportSubtitle,
                    branchName,
                    periodText,
                    sansthaName,
                    sansthaAddress,
                    regNo,
                    regDate);

                byte[] pdfBytes = doc.GeneratePdf();
                string safeModule = string.IsNullOrWhiteSpace(data.ModuleKey) ? "CustomReport" : data.ModuleKey;
                string fileName = $"{safeModule}_{DateTime.Now:yyyyMMdd_HHmm}.pdf";

                return File(pdfBytes, "application/pdf", fileName);
            }
            catch (ArgumentException ex)
            {
                return BadRequest(new { message = ex.Message });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "कस्टम रिपोर्ट PDF तयार करताना त्रुटी आली: " + ex.Message });
            }
        }

        private static CustomReportTemplateDto MapToDto(CustomReportTemplate entity, int currentUserId, bool isHoAdmin)
        {
            ReportDefinitionDto def;
            try
            {
                def = JsonSerializer.Deserialize<ReportDefinitionDto>(entity.DefinitionJson, _jsonOptions)
                      ?? new ReportDefinitionDto { ModuleKey = entity.ModuleKey };
            }
            catch
            {
                def = new ReportDefinitionDto { ModuleKey = entity.ModuleKey };
            }

            if (string.IsNullOrWhiteSpace(def.ModuleKey))
                def.ModuleKey = entity.ModuleKey;

            var meta = ReportBuilderCatalog.GetModule(entity.ModuleKey);

            return new CustomReportTemplateDto
            {
                TemplateID = entity.TemplateID,
                ReportNameMr = entity.ReportNameMr,
                ReportSubtitle = entity.ReportSubtitle,
                ModuleKey = entity.ModuleKey,
                ModuleLabelMr = meta?.LabelMr ?? entity.ModuleKey,
                Visibility = entity.Visibility,
                BranchID = entity.BranchID,
                CreatedByUserID = entity.CreatedByUserID,
                CreatedByName = entity.CreatedByName,
                CreatedAt = entity.CreatedAt,
                UpdatedAt = entity.UpdatedAt,
                IsSystemStarter = entity.IsSystemStarter,
                CanEdit = isHoAdmin || entity.CreatedByUserID == currentUserId,
                Definition = def
            };
        }
    }
}
