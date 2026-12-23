using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using Bhisi.Api.Controllers;
using Bhisi.Api.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace Bhisi.Api.Tests
{
    public class QuestPdfDaybookTests
    {
        private static DaybookPdfRequestDto BuildSampleRequest(string format, string orientation, int entryCount = 5)
        {
            var receiptEntries = new List<DaybookPdfEntryDto>();
            var paymentEntries = new List<DaybookPdfEntryDto>();
            decimal rCash = 0m, rTransfer = 0m, pCash = 0m, pTransfer = 0m;

            for (int i = 1; i <= entryCount; i++)
            {
                decimal rc = i % 2 == 0 ? 1500m : 0m;
                decimal rt = i % 2 == 1 ? 3500m : 0m;
                decimal pc = i % 2 == 1 ? 500m : 0m;
                decimal pt = i % 2 == 0 ? 2000m : 0m;

                receiptEntries.Add(new DaybookPdfEntryDto
                {
                    VoucherNo = $"001-REC-25-26-{i:D5}",
                    Narration = $"CIF002224 - सीमा रमेश जाधव बचत ठेव जमा क्र. {i}",
                    CashAmount = rc,
                    TransferAmount = rt,
                    Status = i % 3 == 0 ? "Pending" : "Approved",
                    IsCrossBranch = i == 2
                });
                paymentEntries.Add(new DaybookPdfEntryDto
                {
                    VoucherNo = $"001-PAY-25-26-{i:D5}",
                    Narration = $"बबन शंकर शिंदे बचत नावे व्यवहार क्र. {i}",
                    CashAmount = pc,
                    TransferAmount = pt,
                    Status = "Approved",
                    IsCrossBranch = false
                });

                rCash += rc;
                rTransfer += rt;
                pCash += pc;
                pTransfer += pt;
            }

            decimal opening = 25000m;
            decimal closing = opening + rCash - pCash;

            return new DaybookPdfRequestDto
            {
                Format = format,
                Orientation = orientation,
                VoucherStatus = "approved",
                ReportViewType = "detailed",
                SansthaName = "संदीप पाटोळे नागरी सहकारी पतसंस्था मर्या.",
                AddressLine = "मु. पो. उरुण ईश्वरपूर, ता. वाळवा, जि. सांगली",
                RegistrationNo = "SAG/BNK/1234",
                RegistrationDate = "01/04/2010",
                BranchName = "मुख्य शाखा (Main Branch)",
                Pages = new List<DaybookPdfPageDto>
                {
                    new DaybookPdfPageDto
                    {
                        Date = "2026-03-13",
                        OpeningBalance = opening,
                        ClosingBalance = closing,
                        TotalReceiptsCash = rCash,
                        TotalReceiptsTransfer = rTransfer,
                        TotalPaymentsCash = pCash,
                        TotalPaymentsTransfer = pTransfer,
                        Receipts = new List<DaybookPdfGroupDto>
                        {
                            new DaybookPdfGroupDto
                            {
                                LedgerId = 46,
                                LedgerName = "सेव्हिंग ठेव (Saving Deposit)",
                                TotalCash = rCash,
                                TotalTransfer = rTransfer,
                                Entries = receiptEntries
                            }
                        },
                        Payments = new List<DaybookPdfGroupDto>
                        {
                            new DaybookPdfGroupDto
                            {
                                LedgerId = 46,
                                LedgerName = "सेव्हिंग ठेव (Saving Deposit)",
                                TotalCash = pCash,
                                TotalTransfer = pTransfer,
                                Entries = paymentEntries
                            }
                        }
                    }
                }
            };
        }

        [Fact]
        public void GenerateDaybookPdf_EmptyPages_ReturnsBadRequest()
        {
            var controller = new ReportPdfController(NullLogger<ReportPdfController>.Instance);
            var res = controller.GenerateDaybookPdf(new DaybookPdfRequestDto { Pages = new() });
            Assert.IsType<BadRequestObjectResult>(res);
        }

        [Theory]
        [InlineData("A4", "landscape", 5)]
        [InlineData("Legal", "landscape", 5)]
        [InlineData("A4", "portrait", 5)]
        [InlineData("Legal", "portrait", 5)]
        [InlineData("A4", "landscape", 60)]
        public void GenerateDaybookPdf_QuestPdf_ProducesValidMarathiVectorPdf(
            string format,
            string orientation,
            int entryCount)
        {
            var controller = new ReportPdfController(NullLogger<ReportPdfController>.Instance);
            var req = BuildSampleRequest(format, orientation, entryCount);

            var res = controller.GenerateDaybookPdf(req);
            var fileResult = Assert.IsType<FileContentResult>(res);

            Assert.Equal("application/pdf", fileResult.ContentType);
            Assert.NotNull(fileResult.FileContents);
            Assert.True(fileResult.FileContents.Length > 8000, $"Expected PDF > 8000 bytes, got {fileResult.FileContents.Length}");

            string header = Encoding.ASCII.GetString(fileResult.FileContents.Take(5).ToArray());
            Assert.Equal("%PDF-", header);

            if (format == "A4" && orientation == "landscape" && entryCount == 5)
            {
                string scratchPath = @"C:\Users\Tushar\.gemini\antigravity\brain\661e0c8b-e122-482b-a8ac-74940b4d4f2d\scratch\questpdf_daybook_sample.pdf";
                Directory.CreateDirectory(Path.GetDirectoryName(scratchPath)!);
                File.WriteAllBytes(scratchPath, fileResult.FileContents);
            }
        }
    }
}
