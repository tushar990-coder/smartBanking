using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using Bhisi.Api.Controllers;
using Bhisi.Api.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace Bhisi.Api.Tests
{
    public class QuestPdfPhase4ReportsTests
    {
        private const string ScratchDir = @"C:\Users\Tushar\.gemini\antigravity\brain\661e0c8b-e122-482b-a8ac-74940b4d4f2d\scratch";

        private static ReportPdfController CreateController() =>
            new(NullLogger<ReportPdfController>.Instance);

        private static void AssertValidPdf(IActionResult result, string? previewFileName = null)
        {
            var fileResult = Assert.IsType<FileContentResult>(result);
            Assert.Equal("application/pdf", fileResult.ContentType);
            Assert.NotNull(fileResult.FileContents);
            Assert.True(fileResult.FileContents.Length > 1500, "Generated PDF should be non-trivial.");
            string header = Encoding.ASCII.GetString(fileResult.FileContents, 0, Math.Min(5, fileResult.FileContents.Length));
            Assert.Equal("%PDF-", header);

            if (!string.IsNullOrEmpty(previewFileName))
            {
                Directory.CreateDirectory(ScratchDir);
                File.WriteAllBytes(Path.Combine(ScratchDir, previewFileName), fileResult.FileContents);
            }
        }

        private static VoucherBatchPdfRequestDto BuildSampleRequest(string viewMode, bool marathiDigits = false) =>
            new()
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                StartDate = "2026-04-01",
                EndDate = "2026-04-01",
                VoucherTypeFilter = "All",
                ViewMode = viewMode,
                SignatureMode = "voucher-3-tier",
                IsMarathiDigits = marathiDigits,
                PreparedBy = "admin (Admin)",
                Format = "A4",
                Orientation = "portrait",
                TotalDr = 73500m,
                TotalCr = 73500m,
                Vouchers = new List<VoucherBatchItemPdfDto>
                {
                    new()
                    {
                        VoucherDate = "2026-04-01",
                        VoucherNo = "001-REC-26-27-00005",
                        VoucherType = "Receipt",
                        VoucherTypeLabel = "जमा पावती (Receipt)",
                        BranchName = "मुख्य शाखा",
                        PartySummary = "CIF001447 - रोहण शिवाजी खोत",
                        Narration = "रोख बचत ठेव जमा ✍️ ✅",
                        TotalDr = 12500m,
                        TotalCr = 12500m,
                        Lines = new()
                        {
                            new() { LedgerName = "101 - रोख शिल्लक", DrCr = "Dr", Amount = 12500m },
                            new() { LedgerName = "46 - सेव्हिंग ठेव", DrCr = "Cr", Amount = 12500m }
                        }
                    },
                    new()
                    {
                        VoucherDate = "2026-04-01",
                        VoucherNo = "001-PAY-26-27-00010",
                        VoucherType = "Payment",
                        VoucherTypeLabel = "नावे पावती (Payment)",
                        BranchName = "मुख्य शाखा",
                        PartySummary = "CIF002224 - सीमा रमेश जाधव",
                        Narration = "रोख बचत रक्कम काढणे (स्वतः)",
                        TotalDr = 41000m,
                        TotalCr = 41000m,
                        Lines = new()
                        {
                            new() { LedgerName = "46 - सेव्हिंग ठेव", DrCr = "Dr", Amount = 41000m },
                            new() { LedgerName = "101 - रोख शिल्लक", DrCr = "Cr", Amount = 41000m }
                        }
                    },
                    new()
                    {
                        VoucherDate = "2026-04-01",
                        VoucherNo = "001-JV-26-27-00021",
                        VoucherType = "Journal",
                        VoucherTypeLabel = "जर्नल (Journal)",
                        BranchName = "मुख्य शाखा",
                        PartySummary = "CIF000692 - भिमराव अण्णा खोत",
                        Narration = "मुदत ठेव व्याज कर्ज खात्यात वर्ग ⚠️",
                        TotalDr = 20000m,
                        TotalCr = 20000m,
                        Lines = new()
                        {
                            new() { LedgerName = "333 - मुदतठेवीवरील व्याज", DrCr = "Dr", Amount = 20000m },
                            new() { LedgerName = "216 - मेंबर कर्जे", DrCr = "Cr", Amount = 20000m }
                        }
                    }
                }
            };

        [Fact]
        public void VoucherBatch_EmptyRequest_ReturnsBadRequest()
        {
            var res = CreateController().GenerateVoucherBatchPdf(new VoucherBatchPdfRequestDto());
            Assert.IsType<BadRequestObjectResult>(res);
        }

        [Fact]
        public void VoucherBatch_ReportTable_ReturnsValidPdf()
        {
            AssertValidPdf(
                CreateController().GenerateVoucherBatchPdf(BuildSampleRequest("report-table", false)),
                "questpdf_voucher_register_preview.pdf");
        }

        [Fact]
        public void VoucherBatch_VoucherSlips_ReturnsValidPdf()
        {
            AssertValidPdf(
                CreateController().GenerateVoucherBatchPdf(BuildSampleRequest("voucher-slips", true)),
                "questpdf_voucher_slips_preview.pdf");
        }
    }
}
