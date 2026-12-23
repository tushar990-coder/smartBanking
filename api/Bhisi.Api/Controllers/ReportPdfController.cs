using System;
using Bhisi.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging;
using QuestPDF.Fluent;

namespace Bhisi.Api.Controllers
{
    [Route("api/[controller]")]
    [ApiController]
    [Authorize]
    public class ReportPdfController : ControllerBase
    {
        private readonly ILogger<ReportPdfController> _logger;

        public ReportPdfController(ILogger<ReportPdfController> logger)
        {
            _logger = logger;
        }

        // POST: api/ReportPdf/Daybook
        [HttpPost("Daybook")]
        public IActionResult GenerateDaybookPdf([FromBody] DaybookPdfRequestDto request)
        {
            if (request == null || request.Pages == null || request.Pages.Count == 0)
            {
                return BadRequest("PDF तयार करण्यासाठी रोजकीर्द डेटा उपलब्ध नाही.");
            }

            try
            {
                QuestPdfFontHelper.EnsureInitialized();

                string format = string.Equals(request.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase)
                    ? "Legal"
                    : "A4";
                bool isPortrait = string.Equals(request.Orientation?.Trim(), "portrait", StringComparison.OrdinalIgnoreCase);

                var document = new DaybookQuestPdfDocument(request);
                byte[] pdfBytes = document.GeneratePdf();

                string firstDate = request.Pages[0].Date?.Split('T')[0] ?? DateTime.Today.ToString("yyyy-MM-dd");
                string lastDate = request.Pages[^1].Date?.Split('T')[0] ?? firstDate;
                string prefix = (request.VoucherStatus ?? "approved").Trim().ToLowerInvariant() switch
                {
                    "pending" => "Draft_Daybook",
                    "all" => "Combined_Daybook",
                    _ => "Daybook"
                };
                string orientTag = isPortrait ? "Portrait" : "Landscape";
                string fileName = $"{prefix}_{format}_{orientTag}_{firstDate}_to_{lastDate}.pdf";

                return File(pdfBytes, "application/pdf", fileName);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "QuestPDF Daybook generation failed.");
                return StatusCode(
                    StatusCodes.Status500InternalServerError,
                    new { message = "QuestPDF रोजकीर्द अहवाल तयार करताना त्रुटी आली: " + ex.Message });
            }
        }
    }
}
