using System;
using Bhisi.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Hosting;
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
        private readonly IWebHostEnvironment? _env;

        public ReportPdfController(ILogger<ReportPdfController> logger, IWebHostEnvironment? env = null)
        {
            _logger = logger;
            _env = env;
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

        // POST: api/ReportPdf/DaybookClassic
        [HttpPost("DaybookClassic")]
        public IActionResult GenerateClassicDaybookPdf([FromBody] ClassicDaybookPdfRequestDto request)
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

                var document = new ClassicDaybookQuestPdfDocument(request);
                byte[] pdfBytes = document.GeneratePdf();

                string firstDate = request.Pages[0].Date?.Split('T')[0] ?? DateTime.Today.ToString("yyyy-MM-dd");
                string lastDate = request.Pages[^1].Date?.Split('T')[0] ?? firstDate;
                string prefix = (request.VoucherStatus ?? "approved").Trim().ToLowerInvariant() switch
                {
                    "pending" => "Classic_Draft_Daybook",
                    "all" => "Classic_Combined_Daybook",
                    _ => "Classic_Daybook"
                };
                string orientTag = isPortrait ? "Portrait" : "Landscape";
                string fileName = $"{prefix}_{format}_{orientTag}_{firstDate}_to_{lastDate}.pdf";

                return File(pdfBytes, "application/pdf", fileName);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "QuestPDF Classic Daybook generation failed.");
                return StatusCode(
                    StatusCodes.Status500InternalServerError,
                    new { message = "QuestPDF दैनिक रोजकीर्द अहवाल तयार करताना त्रुटी आली: " + ex.Message });
            }
        }

        // POST: api/ReportPdf/DaybookSummary
        [HttpPost("DaybookSummary")]
        public IActionResult GenerateDaybookSummaryPdf([FromBody] DaybookSummaryPdfRequestDto request)
        {
            if (request == null || request.Pages == null || request.Pages.Count == 0)
            {
                return BadRequest("PDF तयार करण्यासाठी रोजकीर्द सारांश डेटा उपलब्ध नाही.");
            }

            try
            {
                QuestPdfFontHelper.EnsureInitialized();

                string format = string.Equals(request.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase)
                    ? "Legal"
                    : "A4";
                bool isPortrait = string.Equals(request.Orientation?.Trim(), "portrait", StringComparison.OrdinalIgnoreCase);

                var document = new DaybookSummaryQuestPdfDocument(request);
                byte[] pdfBytes = document.GeneratePdf();

                string firstDate = request.Pages[0].Date?.Split('T')[0] ?? DateTime.Today.ToString("yyyy-MM-dd");
                string lastDate = request.Pages[^1].Date?.Split('T')[0] ?? firstDate;
                string orientTag = isPortrait ? "Portrait" : "Landscape";
                string fileName = $"DaybookSummary_{format}_{orientTag}_{firstDate}_to_{lastDate}.pdf";

                return File(pdfBytes, "application/pdf", fileName);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "QuestPDF Daybook Summary generation failed.");
                return StatusCode(
                    StatusCodes.Status500InternalServerError,
                    new { message = "QuestPDF रोजकीर्द सारांश तयार करताना त्रुटी आली: " + ex.Message });
            }
        }

        // POST: api/ReportPdf/CashBook
        [HttpPost("CashBook")]
        public IActionResult GenerateCashBookPdf([FromBody] CashBookPdfRequestDto request)
        {
            if (request == null || request.Pages == null || request.Pages.Count == 0)
            {
                return BadRequest("PDF तयार करण्यासाठी रोख पुस्तक डेटा उपलब्ध नाही.");
            }

            try
            {
                QuestPdfFontHelper.EnsureInitialized();

                string format = string.Equals(request.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase)
                    ? "Legal"
                    : "A4";
                bool isPortrait = string.Equals(request.Orientation?.Trim(), "portrait", StringComparison.OrdinalIgnoreCase);
                string prefix = string.Equals(request.BookMode?.Trim(), "Bank", StringComparison.OrdinalIgnoreCase)
                    ? "BankBook"
                    : "CashBook";

                var document = new CashBookQuestPdfDocument(request);
                byte[] pdfBytes = document.GeneratePdf();

                string firstDate = request.Pages[0].Date?.Split('T')[0] ?? DateTime.Today.ToString("yyyy-MM-dd");
                string lastDate = request.Pages[^1].Date?.Split('T')[0] ?? firstDate;
                string orientTag = isPortrait ? "Portrait" : "Landscape";
                string fileName = $"{prefix}_{format}_{orientTag}_{firstDate}_to_{lastDate}.pdf";

                return File(pdfBytes, "application/pdf", fileName);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "QuestPDF CashBook generation failed.");
                return StatusCode(
                    StatusCodes.Status500InternalServerError,
                    new { message = "QuestPDF रोख/बँक पुस्तक तयार करताना त्रुटी आली: " + ex.Message });
            }
        }

        // POST: api/ReportPdf/GeneralLedger
        [HttpPost("GeneralLedger")]
        public IActionResult GenerateGeneralLedgerPdf([FromBody] GeneralLedgerPdfRequestDto request)
        {
            if (request == null || string.IsNullOrWhiteSpace(request.LedgerName))
            {
                return BadRequest("PDF तयार करण्यासाठी सामान्य खतावणी (General Ledger) डेटा उपलब्ध नाही.");
            }

            try
            {
                QuestPdfFontHelper.EnsureInitialized();

                string format = string.Equals(request.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase)
                    ? "Legal"
                    : "A4";
                bool isPortrait = string.Equals(request.Orientation?.Trim(), "portrait", StringComparison.OrdinalIgnoreCase);

                var document = new GeneralLedgerQuestPdfDocument(request);
                byte[] pdfBytes = document.GeneratePdf();

                string fromDate = request.FromDate?.Split('T')[0] ?? DateTime.Today.ToString("yyyy-MM-dd");
                string toDate = request.ToDate?.Split('T')[0] ?? fromDate;
                string orientTag = isPortrait ? "Portrait" : "Landscape";
                string fileName = $"GeneralLedger_{format}_{orientTag}_{fromDate}_to_{toDate}.pdf";

                return File(pdfBytes, "application/pdf", fileName);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "QuestPDF GeneralLedger generation failed.");
                return StatusCode(
                    StatusCodes.Status500InternalServerError,
                    new { message = "QuestPDF सामान्य खतावणी तयार करताना त्रुटी आली: " + ex.Message });
            }
        }

        // POST: api/ReportPdf/TrialBalance
        [HttpPost("TrialBalance")]
        public IActionResult GenerateTrialBalancePdf([FromBody] TrialBalancePdfRequestDto request)
        {
            bool hasData = request != null && (
                (request.Section1Groups?.Count ?? 0) > 0 ||
                (request.Section2Groups?.Count ?? 0) > 0 ||
                (request.FlatRows?.Count ?? 0) > 0
            );
            if (!hasData)
            {
                return BadRequest("PDF तयार करण्यासाठी तेरीज पत्रक (Trial Balance) डेटा उपलब्ध नाही.");
            }

            try
            {
                QuestPdfFontHelper.EnsureInitialized();

                string format = string.Equals(request!.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase)
                    ? "Legal"
                    : "A4";
                bool isPortrait = string.Equals(request.Orientation?.Trim(), "portrait", StringComparison.OrdinalIgnoreCase);
                string prefix = string.Equals(request.Variant?.Trim(), "namuna-n", StringComparison.OrdinalIgnoreCase)
                    ? "TrialBalance_NamunaN"
                    : "TrialBalance";

                var document = new TrialBalanceQuestPdfDocument(request);
                byte[] pdfBytes = document.GeneratePdf();

                string toDate = request.ToDate?.Split('T')[0] ?? DateTime.Today.ToString("yyyy-MM-dd");
                string orientTag = isPortrait ? "Portrait" : "Landscape";
                string fileName = $"{prefix}_{format}_{orientTag}_{toDate}.pdf";

                return File(pdfBytes, "application/pdf", fileName);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "QuestPDF TrialBalance generation failed.");
                return StatusCode(
                    StatusCodes.Status500InternalServerError,
                    new { message = "QuestPDF तेरीज पत्रक तयार करताना त्रुटी आली: " + ex.Message });
            }
        }

        // POST: api/ReportPdf/ProfitAndLoss
        [HttpPost("ProfitAndLoss")]
        public IActionResult GenerateProfitAndLossPdf([FromBody] ProfitAndLossPdfRequestDto request)
        {
            bool hasData = request != null && (
                (request.ExpenseRows?.Count ?? 0) > 0 ||
                (request.IncomeRows?.Count ?? 0) > 0
            );
            if (!hasData)
            {
                return BadRequest("PDF तयार करण्यासाठी नफा-तोटा पत्रक (Profit & Loss) डेटा उपलब्ध नाही.");
            }

            try
            {
                QuestPdfFontHelper.EnsureInitialized();

                string format = string.Equals(request!.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase)
                    ? "Legal"
                    : "A4";
                bool isPortrait = string.Equals(request.Orientation?.Trim(), "portrait", StringComparison.OrdinalIgnoreCase);

                var document = new ProfitAndLossQuestPdfDocument(request);
                byte[] pdfBytes = document.GeneratePdf();

                string toDate = request.ToDate?.Split('T')[0] ?? DateTime.Today.ToString("yyyy-MM-dd");
                string orientTag = isPortrait ? "Portrait" : "Landscape";
                string fileName = $"ProfitAndLoss_{format}_{orientTag}_{toDate}.pdf";

                return File(pdfBytes, "application/pdf", fileName);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "QuestPDF ProfitAndLoss generation failed.");
                return StatusCode(
                    StatusCodes.Status500InternalServerError,
                    new { message = "QuestPDF नफा-तोटा पत्रक तयार करताना त्रुटी आली: " + ex.Message });
            }
        }

        // POST: api/ReportPdf/BalanceSheet
        [HttpPost("BalanceSheet")]
        public IActionResult GenerateBalanceSheetPdf([FromBody] BalanceSheetPdfRequestDto request)
        {
            bool hasData = request != null && (
                (request.LiabilityRows?.Count ?? 0) > 0 ||
                (request.AssetRows?.Count ?? 0) > 0
            );
            if (!hasData)
            {
                return BadRequest("PDF तयार करण्यासाठी ताळेबंद पत्रक (Balance Sheet) डेटा उपलब्ध नाही.");
            }

            try
            {
                QuestPdfFontHelper.EnsureInitialized();

                string format = string.Equals(request!.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase)
                    ? "Legal"
                    : "A4";
                bool isPortrait = string.Equals(request.Orientation?.Trim(), "portrait", StringComparison.OrdinalIgnoreCase);
                string prefix = string.Equals(request.Variant?.Trim(), "form-n", StringComparison.OrdinalIgnoreCase)
                    ? "BalanceSheet_FormN"
                    : "BalanceSheet";

                var document = new BalanceSheetQuestPdfDocument(request);
                byte[] pdfBytes = document.GeneratePdf();

                string toDate = request.ToDate?.Split('T')[0] ?? DateTime.Today.ToString("yyyy-MM-dd");
                string orientTag = isPortrait ? "Portrait" : "Landscape";
                string fileName = $"{prefix}_{format}_{orientTag}_{toDate}.pdf";

                return File(pdfBytes, "application/pdf", fileName);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "QuestPDF BalanceSheet generation failed.");
                return StatusCode(
                    StatusCodes.Status500InternalServerError,
                    new { message = "QuestPDF ताळेबंद पत्रक तयार करताना त्रुटी आली: " + ex.Message });
            }
        }

        // POST: api/ReportPdf/IbtReconciliation
        [HttpPost("IbtReconciliation")]
        public IActionResult GenerateIbtReconciliationPdf([FromBody] IbtReconciliationPdfRequestDto request)
        {
            bool hasData = request != null && (
                (request.Pairs?.Count ?? 0) > 0 ||
                (request.Vouchers?.Count ?? 0) > 0 ||
                (request.UnreconciledItems?.Count ?? 0) > 0 ||
                !string.IsNullOrWhiteSpace(request.FromDate)
            );
            if (!hasData)
            {
                return BadRequest("PDF तयार करण्यासाठी आंतर-शाखा ताळमेळ (IBT) डेटा उपलब्ध नाही.");
            }

            try
            {
                QuestPdfFontHelper.EnsureInitialized();

                string format = string.Equals(request!.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase)
                    ? "Legal"
                    : "A4";
                bool isPortrait = string.Equals(request.Orientation?.Trim(), "portrait", StringComparison.OrdinalIgnoreCase);

                var document = new IbtReconciliationQuestPdfDocument(request);
                byte[] pdfBytes = document.GeneratePdf();

                string fromDate = request.FromDate?.Split('T')[0] ?? DateTime.Today.ToString("yyyy-MM-dd");
                string toDate = request.ToDate?.Split('T')[0] ?? fromDate;
                string orientTag = isPortrait ? "Portrait" : "Landscape";
                return File(pdfBytes, "application/pdf", $"IBT_Reconciliation_{format}_{orientTag}_{fromDate}_to_{toDate}.pdf");
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "QuestPDF IBT Reconciliation generation failed.");
                return StatusCode(
                    StatusCodes.Status500InternalServerError,
                    new { message = "QuestPDF IBT ताळमेळ अहवाल तयार करताना त्रुटी आली: " + ex.Message });
            }
        }

        // POST: api/ReportPdf/Swanidhi
        [HttpPost("Swanidhi")]
        public IActionResult GenerateSwanidhiPdf([FromBody] SwanidhiPdfRequestDto request)
        {
            bool hasData = request != null && (
                (request.InclusionRows?.Count ?? 0) > 0 ||
                (request.DeductionRows?.Count ?? 0) > 0 ||
                request.NetSwanidhiRupees != 0m ||
                request.ActualOutsideLiabilities != 0m
            );
            if (!hasData)
            {
                return BadRequest("PDF तयार करण्यासाठी नियम ३५ स्वनिधी डेटा उपलब्ध नाही.");
            }

            try
            {
                QuestPdfFontHelper.EnsureInitialized();

                string format = string.Equals(request!.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase)
                    ? "Legal"
                    : "A4";
                bool isPortrait = string.Equals(request.Orientation?.Trim(), "portrait", StringComparison.OrdinalIgnoreCase);

                var document = new SwanidhiQuestPdfDocument(request);
                byte[] pdfBytes = document.GeneratePdf();

                string asOn = request.AsOnDate?.Split('T')[0] ?? DateTime.Today.ToString("yyyy-MM-dd");
                string orientTag = isPortrait ? "Portrait" : "Landscape";
                return File(pdfBytes, "application/pdf", $"Swanidhi_Rule35_{format}_{orientTag}_{asOn}.pdf");
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "QuestPDF Swanidhi generation failed.");
                return StatusCode(
                    StatusCodes.Status500InternalServerError,
                    new { message = "QuestPDF स्वनिधी अहवाल तयार करताना त्रुटी आली: " + ex.Message });
            }
        }

        // POST: api/ReportPdf/CrrReport
        [HttpPost("CrrReport")]
        public IActionResult GenerateCrrReportPdf([FromBody] CrrPdfRequestDto request)
        {
            if (request == null || string.IsNullOrWhiteSpace(request.AsOnDate))
            {
                return BadRequest("PDF तयार करण्यासाठी CRR अहवाल डेटा उपलब्ध नाही.");
            }

            try
            {
                QuestPdfFontHelper.EnsureInitialized();

                string format = string.Equals(request.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase)
                    ? "Legal"
                    : "A4";
                bool isPortrait = string.Equals(request.Orientation?.Trim(), "portrait", StringComparison.OrdinalIgnoreCase);

                var document = new CrrQuestPdfDocument(request);
                byte[] pdfBytes = document.GeneratePdf();

                string asOn = request.AsOnDate.Split('T')[0];
                string orientTag = isPortrait ? "Portrait" : "Landscape";
                return File(pdfBytes, "application/pdf", $"CRR_Report_{format}_{orientTag}_{asOn}.pdf");
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "QuestPDF CRR Report generation failed.");
                return StatusCode(
                    StatusCodes.Status500InternalServerError,
                    new { message = "QuestPDF CRR अहवाल तयार करताना त्रुटी आली: " + ex.Message });
            }
        }

        // POST: api/ReportPdf/RegulatoryMis
        [HttpPost("RegulatoryMis")]
        public IActionResult GenerateRegulatoryMisPdf([FromBody] RegulatoryMisPdfRequestDto request)
        {
            if (request == null || request.Sections == null || request.Sections.Count == 0)
            {
                return BadRequest("PDF तयार करण्यासाठी वैधानिक एम.आय.एस. (Regulatory MIS) डेटा उपलब्ध नाही.");
            }

            try
            {
                QuestPdfFontHelper.EnsureInitialized();

                string format = string.Equals(request.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase)
                    ? "Legal"
                    : "A4";
                bool isPortrait = string.Equals(request.Orientation?.Trim(), "portrait", StringComparison.OrdinalIgnoreCase);

                var document = new RegulatoryMisQuestPdfDocument(request);
                byte[] pdfBytes = document.GeneratePdf();

                string asOn = request.AsOnDate?.Split('T')[0] ?? DateTime.Today.ToString("yyyy-MM-dd");
                string orientTag = isPortrait ? "Portrait" : "Landscape";
                return File(pdfBytes, "application/pdf", $"Regulatory_MIS_{format}_{orientTag}_{asOn}.pdf");
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "QuestPDF Regulatory MIS generation failed.");
                return StatusCode(
                    StatusCodes.Status500InternalServerError,
                    new { message = "QuestPDF वैधानिक एम.आय.एस. अहवाल तयार करताना त्रुटी आली: " + ex.Message });
            }
        }

        // POST: api/ReportPdf/VoucherBatch
        [HttpPost("VoucherBatch")]
        public IActionResult GenerateVoucherBatchPdf([FromBody] VoucherBatchPdfRequestDto request)
        {
            if (request == null || request.Vouchers == null || request.Vouchers.Count == 0)
            {
                return BadRequest("PDF तयार करण्यासाठी व्हाउचर डेटा उपलब्ध नाही.");
            }

            try
            {
                QuestPdfFontHelper.EnsureInitialized();

                string format = string.Equals(request.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase)
                    ? "Legal"
                    : "A4";
                bool isPortrait = string.Equals(request.Orientation?.Trim(), "portrait", StringComparison.OrdinalIgnoreCase);
                string modeTag = string.Equals(request.ViewMode?.Trim(), "voucher-slips", StringComparison.OrdinalIgnoreCase)
                    ? "Slips"
                    : "Register";

                var document = new VoucherBatchQuestPdfDocument(request);
                byte[] pdfBytes = document.GeneratePdf();

                string startDate = request.StartDate?.Split('T')[0] ?? DateTime.Today.ToString("yyyy-MM-dd");
                string endDate = request.EndDate?.Split('T')[0] ?? startDate;
                string orientTag = isPortrait ? "Portrait" : "Landscape";
                return File(pdfBytes, "application/pdf", $"VoucherBatch_{modeTag}_{format}_{orientTag}_{startDate}_to_{endDate}.pdf");
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "QuestPDF VoucherBatch generation failed.");
                return StatusCode(
                    StatusCodes.Status500InternalServerError,
                    new { message = "QuestPDF व्हाउचर बॅच अहवाल तयार करताना त्रुटी आली: " + ex.Message });
            }
        }

        // POST: api/ReportPdf/TabularReport
        [HttpPost("TabularReport")]
        public IActionResult GenerateTabularReportPdf([FromBody] TabularReportPdfRequestDto request)
        {
            if (request == null || request.Columns == null || request.Columns.Count == 0)
            {
                return BadRequest("PDF तयार करण्यासाठी अहवाल कॉलम्स उपलब्ध नाहीत.");
            }

            try
            {
                QuestPdfFontHelper.EnsureInitialized();

                string format = string.Equals(request.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase)
                    ? "Legal"
                    : "A4";
                bool isPortrait = string.Equals(request.Orientation?.Trim(), "portrait", StringComparison.OrdinalIgnoreCase);
                string prefix = string.IsNullOrWhiteSpace(request.FilePrefix) ? "Report" : request.FilePrefix.Trim();
                foreach (char bad in System.IO.Path.GetInvalidFileNameChars())
                    prefix = prefix.Replace(bad, '_');

                var document = new CbsTabularReportQuestPdfDocument(request);
                byte[] pdfBytes = document.GeneratePdf();

                string orientTag = isPortrait ? "Portrait" : "Landscape";
                return File(pdfBytes, "application/pdf", $"{prefix}_{format}_{orientTag}_{DateTime.Today:yyyy-MM-dd}.pdf");
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "QuestPDF TabularReport generation failed.");
                return StatusCode(
                    StatusCodes.Status500InternalServerError,
                    new { message = "QuestPDF अहवाल तयार करताना त्रुटी आली: " + ex.Message });
            }
        }

        // POST: api/ReportPdf/LoanLedger
        [HttpPost("LoanLedger")]
        public IActionResult GenerateLoanLedgerPdf([FromBody] LoanLedgerPdfRequestDto request)
        {
            if (request == null || request.Loans == null || request.Loans.Count == 0)
            {
                return BadRequest("PDF तयार करण्यासाठी कर्ज खतावणी डेटा उपलब्ध नाही.");
            }

            try
            {
                QuestPdfFontHelper.EnsureInitialized();

                string format = string.Equals(request.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase)
                    ? "Legal"
                    : "A4";
                bool isPortrait = string.Equals(request.Orientation?.Trim(), "portrait", StringComparison.OrdinalIgnoreCase);

                var document = new LoanLedgerQuestPdfDocument(request);
                byte[] pdfBytes = document.GeneratePdf();

                string fromDate = request.FromDate?.Split('T')[0] ?? DateTime.Today.ToString("yyyy-MM-dd");
                string toDate = request.ToDate?.Split('T')[0] ?? fromDate;
                string rawAcc = request.Loans[0].LoanAccountNo?.Trim() ?? "Account";
                foreach (char bad in System.IO.Path.GetInvalidFileNameChars())
                    rawAcc = rawAcc.Replace(bad, '_');
                string prefix = (request.IsConsolidated || request.Loans.Count > 1)
                    ? "LoanLedger_Consolidated"
                    : $"LoanLedger_{rawAcc}";
                string orientTag = isPortrait ? "Portrait" : "Landscape";

                return File(pdfBytes, "application/pdf", $"{prefix}_{format}_{orientTag}_{fromDate}_to_{toDate}.pdf");
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "QuestPDF LoanLedger generation failed.");
                return StatusCode(
                    StatusCodes.Status500InternalServerError,
                    new { message = "QuestPDF कर्ज खतावणी तयार करताना त्रुटी आली: " + ex.Message });
            }
        }

        // POST: api/ReportPdf/GoldPledgeReceipt
        [HttpPost("GoldPledgeReceipt")]
        public IActionResult GenerateGoldPledgeReceiptPdf([FromBody] GoldPledgeReceiptPdfRequestDto request)
        {
            if (request == null || string.IsNullOrWhiteSpace(request.BorrowerName))
            {
                return BadRequest("PDF तयार करण्यासाठी सुवर्ण तारण पावती डेटा उपलब्ध नाही.");
            }

            try
            {
                QuestPdfFontHelper.EnsureInitialized();

                string format = string.Equals(request.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase)
                    ? "Legal"
                    : "A4";
                string copyTag = string.Equals(request.CopyMode?.Trim(), "dual", StringComparison.OrdinalIgnoreCase)
                    ? "DualCopy"
                    : "SingleCopy";
                string rawAcc = string.IsNullOrWhiteSpace(request.LoanAccountNo) ? (request.ReceiptNo ?? "Receipt") : request.LoanAccountNo.Trim();
                foreach (char bad in System.IO.Path.GetInvalidFileNameChars())
                    rawAcc = rawAcc.Replace(bad, '_');

                var document = new GoldPledgeReceiptQuestPdfDocument(request, _env?.WebRootPath);
                byte[] pdfBytes = document.GeneratePdf();

                return File(pdfBytes, "application/pdf", $"GoldPledgeReceipt_{rawAcc}_{copyTag}_{format}.pdf");
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "QuestPDF GoldPledgeReceipt generation failed.");
                return StatusCode(
                    StatusCodes.Status500InternalServerError,
                    new { message = "QuestPDF सुवर्ण तारण पावती तयार करताना त्रुटी आली: " + ex.Message });
            }
        }

        // POST: api/ReportPdf/LoanRecoveryNotice
        [HttpPost("LoanRecoveryNotice")]
        public IActionResult GenerateLoanRecoveryNoticePdf([FromBody] LoanRecoveryNoticePdfRequestDto request)
        {
            if (request == null || string.IsNullOrWhiteSpace(request.LoanAccountNo))
            {
                return BadRequest("PDF तयार करण्यासाठी कर्ज वसुली नोटीस डेटा उपलब्ध नाही.");
            }

            try
            {
                QuestPdfFontHelper.EnsureInitialized();

                string format = string.Equals(request.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase)
                    ? "Legal"
                    : "A4";
                string rawAcc = request.LoanAccountNo.Trim();
                foreach (char bad in System.IO.Path.GetInvalidFileNameChars())
                    rawAcc = rawAcc.Replace(bad, '_');

                var document = new LoanRecoveryNoticeQuestPdfDocument(request);
                byte[] pdfBytes = document.GeneratePdf();

                return File(pdfBytes, "application/pdf", $"LoanRecoveryNotice_{rawAcc}_{format}.pdf");
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "QuestPDF LoanRecoveryNotice generation failed.");
                return StatusCode(
                    StatusCodes.Status500InternalServerError,
                    new { message = "QuestPDF कर्ज वसुली नोटीस तयार करताना त्रुटी आली: " + ex.Message });
            }
        }

        // POST: api/ReportPdf/FdCustomerSummary
        [HttpPost("FdCustomerSummary")]
        public IActionResult GenerateFdCustomerSummaryPdf([FromBody] FdCustomerSummaryPdfRequestDto request)
        {
            if (request == null)
            {
                return BadRequest("PDF तयार करण्यासाठी मुदतबंद ठेव यादी डेटा उपलब्ध नाही.");
            }

            try
            {
                QuestPdfFontHelper.EnsureInitialized();

                string format = string.Equals(request.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase)
                    ? "Legal"
                    : "A4";
                bool isLandscape = string.Equals(request.Orientation?.Trim(), "landscape", StringComparison.OrdinalIgnoreCase);
                string modeTag = string.Equals(request.ViewMode?.Trim(), "Detailed", StringComparison.OrdinalIgnoreCase)
                    ? "Detailed"
                    : "DualColumn";
                string asOf = request.AsOfDate?.Split('T')[0] ?? DateTime.Today.ToString("yyyy-MM-dd");
                string orientTag = isLandscape ? "Landscape" : "Portrait";

                var document = new FdCustomerSummaryQuestPdfDocument(request);
                byte[] pdfBytes = document.GeneratePdf();

                return File(pdfBytes, "application/pdf", $"FdCustomerSummary_{modeTag}_{format}_{orientTag}_{asOf}.pdf");
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "QuestPDF FdCustomerSummary generation failed.");
                return StatusCode(
                    StatusCodes.Status500InternalServerError,
                    new { message = "QuestPDF मुदतबंद ठेव यादी तयार करताना त्रुटी आली: " + ex.Message });
            }
        }

        // POST: api/ReportPdf/FdLedger
        [HttpPost("FdLedger")]
        public IActionResult GenerateFdLedgerPdf([FromBody] FdLedgerPdfRequestDto request)
        {
            if (request == null || request.SchemeGroups == null || request.SchemeGroups.Count == 0)
            {
                return BadRequest("PDF तयार करण्यासाठी मुदत ठेव खातावणी डेटा उपलब्ध नाही.");
            }

            try
            {
                QuestPdfFontHelper.EnsureInitialized();

                string format = string.Equals(request.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase)
                    ? "Legal"
                    : "A4";
                bool isPortrait = string.Equals(request.Orientation?.Trim(), "portrait", StringComparison.OrdinalIgnoreCase);
                string modeTag = string.Equals(request.LedgerViewMode?.Trim(), "consolidated", StringComparison.OrdinalIgnoreCase)
                    ? "Consolidated"
                    : "Single";
                string orientTag = isPortrait ? "Portrait" : "Landscape";

                var document = new FdLedgerQuestPdfDocument(request);
                byte[] pdfBytes = document.GeneratePdf();

                return File(pdfBytes, "application/pdf", $"FdLedger_{modeTag}_{format}_{orientTag}_{DateTime.Today:yyyy-MM-dd}.pdf");
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "QuestPDF FdLedger generation failed.");
                return StatusCode(
                    StatusCodes.Status500InternalServerError,
                    new { message = "QuestPDF मुदत ठेव खातावणी तयार करताना त्रुटी आली: " + ex.Message });
            }
        }

        // POST: api/ReportPdf/SavingKhatavani
        [HttpPost("SavingKhatavani")]
        public IActionResult GenerateSavingKhatavaniPdf([FromBody] SavingKhatavaniPdfRequestDto request)
        {
            if (request == null || string.IsNullOrWhiteSpace(request.AccountNo))
            {
                return BadRequest("PDF तयार करण्यासाठी बचत ठेव खतावणी डेटा उपलब्ध नाही.");
            }

            try
            {
                QuestPdfFontHelper.EnsureInitialized();

                string format = string.Equals(request.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase)
                    ? "Legal"
                    : "A4";
                bool isLandscape = string.Equals(request.Orientation?.Trim(), "landscape", StringComparison.OrdinalIgnoreCase);
                string orientTag = isLandscape ? "Landscape" : "Portrait";
                string safeAcc = request.AccountNo.Replace("/", "-").Replace(" ", "_");
                string fileName = $"SavingKhatavani_{safeAcc}_{format}_{orientTag}_{DateTime.Today:yyyy-MM-dd}.pdf";

                var document = new SavingKhatavaniQuestPdfDocument(request);
                byte[] pdfBytes = document.GeneratePdf();

                return File(pdfBytes, "application/pdf", fileName);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "QuestPDF SavingKhatavani generation failed.");
                return StatusCode(
                    StatusCodes.Status500InternalServerError,
                    new { message = "QuestPDF बचत ठेव खतावणी तयार करताना त्रुटी आली: " + ex.Message });
            }
        }

        // POST: api/ReportPdf/SavingPassbook
        [HttpPost("SavingPassbook")]
        public IActionResult GenerateSavingPassbookPdf([FromBody] SavingPassbookPdfRequestDto request)
        {
            if (request == null || string.IsNullOrWhiteSpace(request.AccountNo))
            {
                return BadRequest("PDF तयार करण्यासाठी बचत पासबुक डेटा उपलब्ध नाही.");
            }

            try
            {
                QuestPdfFontHelper.EnsureInitialized();

                string fmtRaw = (request.Format ?? "A4").Trim();
                string format = string.Equals(fmtRaw, "A5", StringComparison.OrdinalIgnoreCase)
                    ? "A5"
                    : string.Equals(fmtRaw, "Legal", StringComparison.OrdinalIgnoreCase)
                        ? "Legal"
                        : "A4";
                bool isLandscape = string.Equals(request.Orientation?.Trim(), "landscape", StringComparison.OrdinalIgnoreCase);
                string orientTag = isLandscape ? "Landscape" : "Portrait";
                string modeTag = string.Equals(request.PrintMode?.Trim(), "cover", StringComparison.OrdinalIgnoreCase)
                    ? "Cover"
                    : string.Equals(request.StatementPrintType?.Trim(), "passbook-booklet", StringComparison.OrdinalIgnoreCase)
                        ? "Booklet"
                        : "Statement";
                string safeAcc = request.AccountNo.Replace("/", "-").Replace(" ", "_");
                string fileName = $"SavingPassbook_{modeTag}_{safeAcc}_{format}_{orientTag}.pdf";

                var document = new SavingPassbookQuestPdfDocument(request);
                byte[] pdfBytes = document.GeneratePdf();

                return File(pdfBytes, "application/pdf", fileName);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "QuestPDF SavingPassbook generation failed.");
                return StatusCode(
                    StatusCodes.Status500InternalServerError,
                    new { message = "QuestPDF बचत पासबुक तयार करताना त्रुटी आली: " + ex.Message });
            }
        }

        // POST: api/ReportPdf/RdKhatavani
        [HttpPost("RdKhatavani")]
        public IActionResult GenerateRdKhatavaniPdf([FromBody] RdKhatavaniPdfRequestDto request)
        {
            if (request == null || string.IsNullOrWhiteSpace(request.AccountNo))
            {
                return BadRequest("PDF तयार करण्यासाठी आवर्ती ठेव खतावणी डेटा उपलब्ध नाही.");
            }

            try
            {
                QuestPdfFontHelper.EnsureInitialized();

                string format = string.Equals(request.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase)
                    ? "Legal"
                    : "A4";
                bool isLandscape = string.Equals(request.Orientation?.Trim(), "landscape", StringComparison.OrdinalIgnoreCase);
                string orientTag = isLandscape ? "Landscape" : "Portrait";
                string viewTag = string.Equals(request.ReportView?.Trim(), "schedule", StringComparison.OrdinalIgnoreCase)
                    ? "Schedule"
                    : "Ledger";
                string safeAcc = request.AccountNo.Replace("/", "-").Replace(" ", "_");
                string fileName = $"RdKhatavani_{viewTag}_{safeAcc}_{format}_{orientTag}_{DateTime.Today:yyyy-MM-dd}.pdf";

                var document = new RdKhatavaniQuestPdfDocument(request);
                byte[] pdfBytes = document.GeneratePdf();

                return File(pdfBytes, "application/pdf", fileName);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "QuestPDF RdKhatavani generation failed.");
                return StatusCode(
                    StatusCodes.Status500InternalServerError,
                    new { message = "QuestPDF आवर्ती ठेव खतावणी तयार करताना त्रुटी आली: " + ex.Message });
            }
        }

        // POST: api/ReportPdf/PigmyKhatavani
        [HttpPost("PigmyKhatavani")]
        public IActionResult GeneratePigmyKhatavaniPdf([FromBody] PigmyKhatavaniPdfRequestDto request)
        {
            if (request == null || string.IsNullOrWhiteSpace(request.AccountNo))
            {
                return BadRequest("PDF तयार करण्यासाठी पिग्मी ठेव खतावणी डेटा उपलब्ध नाही.");
            }

            try
            {
                QuestPdfFontHelper.EnsureInitialized();

                string format = string.Equals(request.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase)
                    ? "Legal"
                    : "A4";
                bool isLandscape = string.Equals(request.Orientation?.Trim(), "landscape", StringComparison.OrdinalIgnoreCase);
                string orientTag = isLandscape ? "Landscape" : "Portrait";
                string safeAcc = request.AccountNo.Replace("/", "-").Replace(" ", "_");
                string fileName = $"PigmyKhatavani_{safeAcc}_{format}_{orientTag}_{DateTime.Today:yyyy-MM-dd}.pdf";

                var document = new PigmyKhatavaniQuestPdfDocument(request);
                byte[] pdfBytes = document.GeneratePdf();

                return File(pdfBytes, "application/pdf", fileName);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "QuestPDF PigmyKhatavani generation failed.");
                return StatusCode(
                    StatusCodes.Status500InternalServerError,
                    new { message = "QuestPDF पिग्मी ठेव खतावणी तयार करताना त्रुटी आली: " + ex.Message });
            }
        }

        // POST: api/ReportPdf/PigmyDayWiseSummary
        [HttpPost("PigmyDayWiseSummary")]
        public IActionResult GeneratePigmyDayWiseSummaryPdf([FromBody] PigmyDayWiseSummaryPdfRequestDto request)
        {
            if (request == null)
            {
                return BadRequest("PDF तयार करण्यासाठी पिग्मी दिवसवार सारांश डेटा उपलब्ध नाही.");
            }

            try
            {
                QuestPdfFontHelper.EnsureInitialized();

                string format = string.Equals(request.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase)
                    ? "Legal"
                    : "A4";
                bool isLandscape = string.Equals(request.Orientation?.Trim(), "landscape", StringComparison.OrdinalIgnoreCase);
                string orientTag = isLandscape ? "Landscape" : "Portrait";
                string fileName = $"PigmyDayWiseSummary_{format}_{orientTag}_{DateTime.Today:yyyy-MM-dd}.pdf";

                var document = new PigmyDayWiseSummaryQuestPdfDocument(request);
                byte[] pdfBytes = document.GeneratePdf();

                return File(pdfBytes, "application/pdf", fileName);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "QuestPDF PigmyDayWiseSummary generation failed.");
                return StatusCode(
                    StatusCodes.Status500InternalServerError,
                    new { message = "QuestPDF पिग्मी दिवसवार सारांश तयार करताना त्रुटी आली: " + ex.Message });
            }
        }

        // POST: api/ReportPdf/SharesKhatavani
        [HttpPost("SharesKhatavani")]
        public IActionResult GenerateSharesKhatavaniPdf([FromBody] SharesKhatavaniPdfRequestDto request)
        {
            if (request == null || string.IsNullOrWhiteSpace(request.MemberName))
            {
                return BadRequest("PDF तयार करण्यासाठी शेअर्स खतावणी डेटा उपलब्ध नाही.");
            }

            try
            {
                QuestPdfFontHelper.EnsureInitialized();

                string format = string.Equals(request.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase)
                    ? "Legal"
                    : "A4";
                bool isLandscape = string.Equals(request.Orientation?.Trim(), "landscape", StringComparison.OrdinalIgnoreCase);
                string orientTag = isLandscape ? "Landscape" : "Portrait";
                string safeMember = (request.MemberNo ?? "Member").Replace("/", "-").Replace(" ", "_");
                string fileName = $"SharesKhatavani_{safeMember}_{format}_{orientTag}_{DateTime.Today:yyyy-MM-dd}.pdf";

                var document = new SharesKhatavaniQuestPdfDocument(request);
                byte[] pdfBytes = document.GeneratePdf();

                return File(pdfBytes, "application/pdf", fileName);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "QuestPDF SharesKhatavani generation failed.");
                return StatusCode(
                    StatusCodes.Status500InternalServerError,
                    new { message = "QuestPDF शेअर्स खतावणी तयार करताना त्रुटी आली: " + ex.Message });
            }
        }

        // POST: api/ReportPdf/LabhanshKhatavani
        [HttpPost("LabhanshKhatavani")]
        public IActionResult GenerateLabhanshKhatavaniPdf([FromBody] LabhanshKhatavaniPdfRequestDto request)
        {
            if (request == null || string.IsNullOrWhiteSpace(request.MemberName))
            {
                return BadRequest("PDF तयार करण्यासाठी सभासद लाभांश खतावणी डेटा उपलब्ध नाही.");
            }

            try
            {
                QuestPdfFontHelper.EnsureInitialized();

                string format = string.Equals(request.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase)
                    ? "Legal"
                    : "A4";
                bool isLandscape = string.Equals(request.Orientation?.Trim(), "landscape", StringComparison.OrdinalIgnoreCase);
                string orientTag = isLandscape ? "Landscape" : "Portrait";
                string safeMember = (request.MemberNo ?? "Member").Replace("/", "-").Replace(" ", "_");
                string fileName = $"LabhanshKhatavani_{safeMember}_{format}_{orientTag}_{DateTime.Today:yyyy-MM-dd}.pdf";

                var document = new LabhanshKhatavaniQuestPdfDocument(request);
                byte[] pdfBytes = document.GeneratePdf();

                return File(pdfBytes, "application/pdf", fileName);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "QuestPDF LabhanshKhatavani generation failed.");
                return StatusCode(
                    StatusCodes.Status500InternalServerError,
                    new { message = "QuestPDF लाभांश खतावणी तयार करताना त्रुटी आली: " + ex.Message });
            }
        }

        // POST: api/ReportPdf/BranchComparativeMis
        [HttpPost("BranchComparativeMis")]
        public IActionResult GenerateBranchComparativeMisPdf([FromBody] BranchComparativeMisPdfRequestDto request)
        {
            if (request == null || request.Rows == null || request.Rows.Count == 0)
            {
                return BadRequest("PDF तयार करण्यासाठी शाखानिहाय तुलनात्मक MIS डेटा उपलब्ध नाही.");
            }

            try
            {
                QuestPdfFontHelper.EnsureInitialized();

                string format = string.Equals(request.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase)
                    ? "Legal"
                    : "A4";
                bool isPortrait = string.Equals(request.Orientation?.Trim(), "portrait", StringComparison.OrdinalIgnoreCase);
                string orientTag = isPortrait ? "Portrait" : "Landscape";
                string asOnTag = (request.AsOnDate ?? DateTime.Today.ToString("yyyy-MM-dd")).Split('T')[0];
                string fileName = $"BranchComparativeMIS_{format}_{orientTag}_{asOnTag}.pdf";

                var document = new BranchComparativeMisQuestPdfDocument(request);
                byte[] pdfBytes = document.GeneratePdf();

                return File(pdfBytes, "application/pdf", fileName);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "QuestPDF BranchComparativeMis generation failed.");
                return StatusCode(
                    StatusCodes.Status500InternalServerError,
                    new { message = "QuestPDF शाखानिहाय तुलनात्मक MIS अहवाल तयार करताना त्रुटी आली: " + ex.Message });
            }
        }

        // POST: api/ReportPdf/ShareCertificate
        [HttpPost("ShareCertificate")]
        public IActionResult GenerateShareCertificatePdf([FromBody] ShareCertificatePdfRequestDto request)
        {
            if (request == null || string.IsNullOrWhiteSpace(request.CertificateNo))
            {
                return BadRequest("PDF तयार करण्यासाठी शेअर प्रमाणपत्र डेटा उपलब्ध नाही.");
            }

            try
            {
                QuestPdfFontHelper.EnsureInitialized();

                string safeCert = request.CertificateNo.Replace("/", "-").Replace(" ", "_");
                string fileName = $"ShareCertificate_{safeCert}_{DateTime.Today:yyyy-MM-dd}.pdf";

                var document = new ShareCertificateQuestPdfDocument(request);
                byte[] pdfBytes = document.GeneratePdf();

                return File(pdfBytes, "application/pdf", fileName);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "QuestPDF ShareCertificate generation failed.");
                return StatusCode(
                    StatusCodes.Status500InternalServerError,
                    new { message = "QuestPDF शेअर प्रमाणपत्र तयार करताना त्रुटी आली: " + ex.Message });
            }
        }
    }
}
