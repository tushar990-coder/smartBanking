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

        [Fact]
        public void GenerateClassicDaybookPdf_EmptyPages_ReturnsBadRequest()
        {
            var controller = new ReportPdfController(NullLogger<ReportPdfController>.Instance);
            var res = controller.GenerateClassicDaybookPdf(new ClassicDaybookPdfRequestDto { Pages = new() });
            Assert.IsType<BadRequestObjectResult>(res);
        }

        [Fact]
        public void GenerateClassicDaybookPdf_ZeroTransactions_WritesSamplePdf()
        {
            var controller = new ReportPdfController(NullLogger<ReportPdfController>.Instance);
            var req = new ClassicDaybookPdfRequestDto
            {
                Format = "A4",
                Orientation = "landscape",
                ScopeLabel = "एकत्रित",
                ReportMode = "summary",
                SideFilter = "both",
                VoucherStatus = "approved",
                SansthaName = "श्री जवाहर वि.का.स (विकास) सेवा संस्था मर्या. कौलव",
                AddressLine = "ता - राधानगरी जि - कोल्हापूर",
                RegistrationNo = "१४२७८",
                RegistrationDate = "१६/१०/१९४९",
                AccentColorHex = "#9A3412",
                Pages = new List<DaybookPdfPageDto>
                {
                    new DaybookPdfPageDto
                    {
                        Date = "2026-12-23",
                        OpeningBalance = 68241m,
                        ClosingBalance = 68241m,
                        TotalReceiptsCash = 0m,
                        TotalReceiptsTransfer = 0m,
                        TotalPaymentsCash = 0m,
                        TotalPaymentsTransfer = 0m,
                        Receipts = new List<DaybookPdfGroupDto>(),
                        Payments = new List<DaybookPdfGroupDto>()
                    }
                }
            };

            var res = controller.GenerateClassicDaybookPdf(req);
            var fileResult = Assert.IsType<FileContentResult>(res);
            Assert.Equal("application/pdf", fileResult.ContentType);
            Assert.Equal("%PDF-", Encoding.ASCII.GetString(fileResult.FileContents.Take(5).ToArray()));

            string scratchPath = @"C:\Users\Tushar\.gemini\antigravity\brain\661e0c8b-e122-482b-a8ac-74940b4d4f2d\scratch\questpdf_classic_daybook_sample.pdf";
            Directory.CreateDirectory(Path.GetDirectoryName(scratchPath)!);
            File.WriteAllBytes(scratchPath, fileResult.FileContents);
        }

        [Theory]
        [InlineData("summary", "both", "A4", "landscape")]
        [InlineData("detailed", "both", "A4", "landscape")]
        [InlineData("summary", "receipt", "A4", "landscape")]
        [InlineData("detailed", "payment", "Legal", "landscape")]
        [InlineData("summary", "both", "A4", "portrait")]
        public void GenerateClassicDaybookPdf_WithTransactions_SupportsModesAndSides(
            string reportMode,
            string sideFilter,
            string format,
            string orientation)
        {
            var controller = new ReportPdfController(NullLogger<ReportPdfController>.Instance);
            var baseReq = BuildSampleRequest(format, orientation, entryCount: 4);

            var req = new ClassicDaybookPdfRequestDto
            {
                Format = format,
                Orientation = orientation,
                ScopeLabel = "एकत्रित",
                ReportMode = reportMode,
                SideFilter = sideFilter,
                VoucherStatus = "approved",
                SansthaName = baseReq.SansthaName,
                AddressLine = baseReq.AddressLine,
                RegistrationNo = baseReq.RegistrationNo,
                RegistrationDate = baseReq.RegistrationDate,
                AccentColorHex = "#9A3412",
                Pages = baseReq.Pages
            };

            var res = controller.GenerateClassicDaybookPdf(req);
            var fileResult = Assert.IsType<FileContentResult>(res);
            Assert.Equal("application/pdf", fileResult.ContentType);
            Assert.Equal("%PDF-", Encoding.ASCII.GetString(fileResult.FileContents.Take(5).ToArray()));

            if (reportMode == "detailed" && sideFilter == "both" && format == "A4" && orientation == "landscape")
            {
                string scratchPath = @"C:\Users\Tushar\.gemini\antigravity\brain\661e0c8b-e122-482b-a8ac-74940b4d4f2d\scratch\questpdf_classic_daybook_txns_sample.pdf";
                Directory.CreateDirectory(Path.GetDirectoryName(scratchPath)!);
                File.WriteAllBytes(scratchPath, fileResult.FileContents);
            }
        }

        [Theory]
        [InlineData("both", "A4", "landscape")]
        [InlineData("receipt", "A4", "landscape")]
        [InlineData("payment", "A4", "landscape")]
        [InlineData("receipt", "Legal", "portrait")]
        public void GenerateDaybookPdf_SideFilter_ProducesValidPdf(
            string sideFilter,
            string format,
            string orientation)
        {
            var controller = new ReportPdfController(NullLogger<ReportPdfController>.Instance);
            var req = BuildSampleRequest(format, orientation, entryCount: 4);
            req.SideFilter = sideFilter;

            var res = controller.GenerateDaybookPdf(req);
            var fileResult = Assert.IsType<FileContentResult>(res);

            Assert.Equal("application/pdf", fileResult.ContentType);
            Assert.Equal("%PDF-", Encoding.ASCII.GetString(fileResult.FileContents.Take(5).ToArray()));

            if (sideFilter == "receipt" && format == "A4" && orientation == "landscape")
            {
                string scratchPath = @"C:\Users\Tushar\.gemini\antigravity\brain\661e0c8b-e122-482b-a8ac-74940b4d4f2d\scratch\questpdf_daybook_receipt_only.pdf";
                Directory.CreateDirectory(Path.GetDirectoryName(scratchPath)!);
                File.WriteAllBytes(scratchPath, fileResult.FileContents);
            }
        }

        [Fact]
        public void GenerateDaybookPdf_RealisticMultiLedger_WritesCleanSamplePdf()
        {
            var controller = new ReportPdfController(NullLogger<ReportPdfController>.Instance);

            var receipts = new List<DaybookPdfGroupDto>
            {
                new()
                {
                    LedgerId = 1, LedgerName = "सभासद भाग", TotalCash = 10000m, TotalTransfer = 2500m,
                    Entries = new()
                    {
                        new() { VoucherNo = "001-PAY-26-27-00236", Narration = "CIF001734 - राजेश निवृत्ती कांबळे", TransferAmount = 1500m },
                        new() { VoucherNo = "VCH-SHR-20260401-0001", Narration = "CIF001736 - अमृता जितेंद्र संकपाळ", CashAmount = 2500m },
                        new() { VoucherNo = "001-PAY-26-27-00237", Narration = "CIF001736 - अमृता जितेंद्र संकपाळ", TransferAmount = 1000m },
                        new() { VoucherNo = "VCH-SHR-20260401-0002", Narration = "CIF001738 - राजेश निवृत्ती कांबळे", CashAmount = 5000m },
                        new() { VoucherNo = "VCH-SHR-20260401-0003", Narration = "CIF001738 - राजेश निवृत्ती कांबळे", CashAmount = 2500m }
                    }
                },
                new()
                {
                    LedgerId = 6, LedgerName = "इमारत निधी", TotalCash = 0m, TotalTransfer = 600m,
                    Entries = new()
                    {
                        new() { VoucherNo = "001-PAY-26-27-00236", Narration = "CIF001734 - राजेश निवृत्ती कांबळे", TransferAmount = 500m },
                        new() { VoucherNo = "001-PAY-26-27-00237", Narration = "CIF001736 - अमृता जितेंद्र संकपाळ", TransferAmount = 100m }
                    }
                },
                new()
                {
                    LedgerId = 46, LedgerName = "सेव्हिंग ठेव", TotalCash = 12500m, TotalTransfer = 103000m,
                    Entries = new()
                    {
                        new() { VoucherNo = "001-REC-26-27-00005", Narration = "CIF001447 - रोहण शिवाजी खोत", CashAmount = 12500m },
                        new() { VoucherNo = "001-REC-26-27-00318", Narration = "CIF001341 - योगेश आत्माराम माने", TransferAmount = 3000m },
                        new() { VoucherNo = "001-JV-26-27-00105", Narration = "CIF000001 - शामराव आनंदराव सुर्वे", TransferAmount = 100000m }
                    }
                },
                new()
                {
                    LedgerId = 48, LedgerName = "मुदत बंद ठेव", TotalCash = 0m, TotalTransfer = 243896m,
                    Entries = new()
                    {
                        new() { VoucherNo = "JV-FD-REN-001-401-0000891-5", Narration = "CIF000692 - भिमराव अण्णा खोत", TransferAmount = 43896m },
                        new() { VoucherNo = "JV-FD-REN-001-401-0000895-6", Narration = "CIF000170 - नारायण सखाराम गुरव", TransferAmount = 50000m },
                        new() { VoucherNo = "JV-FD-00140200010613", Narration = "CIF000053 - सागर रघुनाथ फाळके", TransferAmount = 150000m }
                    }
                },
                new()
                {
                    LedgerId = 315, LedgerName = "प्रवेश फी", TotalCash = 20m, TotalTransfer = 0m,
                    Entries = new()
                    {
                        new() { VoucherNo = "VCH-SHR-20260401-0001", Narration = "सभासद नोंदणी व भाग वाटप (5 शेअर्स) - अमृता संकपाळ (MEM1354). Cash", CashAmount = 10m },
                        new() { VoucherNo = "VCH-SHR-20260401-0002", Narration = "सभासद नोंदणी व भाग वाटप (5 शेअर्स) - राजेश कांबळे (MEM1355). Cash", CashAmount = 10m }
                    }
                }
            };

            var payments = new List<DaybookPdfGroupDto>
            {
                new()
                {
                    LedgerId = 46, LedgerName = "सेव्हिंग ठेव", TotalCash = 0m, TotalTransfer = 150000m,
                    Entries = new()
                    {
                        new() { VoucherNo = "JV-FD-00140200010613", Narration = "CIF000053 - सागर रघुनाथ फाळके", TransferAmount = 150000m }
                    }
                },
                new()
                {
                    LedgerId = 48, LedgerName = "मुदत बंद ठेव", TotalCash = 0m, TotalTransfer = 90000m,
                    Entries = new()
                    {
                        new() { VoucherNo = "JV-FD-REN-001-401-0000891-5", Narration = "CIF000692 - भिमराव अण्णा खोत", TransferAmount = 40000m },
                        new() { VoucherNo = "JV-FD-REN-001-401-0000895-6", Narration = "CIF000170 - नारायण सखाराम गुरव", TransferAmount = 50000m }
                    }
                },
                new()
                {
                    LedgerId = 170, LedgerName = "हुतात्मा बँक करंट", TotalCash = 0m, TotalTransfer = 3000m,
                    Entries = new()
                    {
                        new() { VoucherNo = "001-REC-26-27-00318", Narration = "CIF001341 - योगेश आत्माराम माने", TransferAmount = 3000m }
                    }
                },
                new()
                {
                    LedgerId = 216, LedgerName = "मेंबर कर्जे", TotalCash = 18900m, TotalTransfer = 1100m,
                    Entries = new()
                    {
                        new() { VoucherNo = "001-PAY-26-27-00237", Narration = "CIF001736 - अमृता जितेंद्र संकपाळ", CashAmount = 18900m, TransferAmount = 1100m }
                    }
                },
                new()
                {
                    LedgerId = 217, LedgerName = "मेंबर मध्यम मुदत कर्जे", TotalCash = 28000m, TotalTransfer = 2000m,
                    Entries = new()
                    {
                        new() { VoucherNo = "001-PAY-26-27-00236", Narration = "CIF001734 - राजेश निवृत्ती कांबळे", CashAmount = 28000m, TransferAmount = 2000m }
                    }
                },
                new()
                {
                    LedgerId = 220, LedgerName = "सोनेतारण कर्जे", TotalCash = 0m, TotalTransfer = 100000m,
                    Entries = new()
                    {
                        new() { VoucherNo = "001-JV-26-27-00105", Narration = "CIF000001 - शामराव आनंदराव सुर्वे", TransferAmount = 100000m }
                    }
                }
            };

            decimal rCash = 22520m, rTr = 349996m, pCash = 46900m, pTr = 346100m;
            decimal op = 500000m, cl = op + rCash - pCash;

            var req = new DaybookPdfRequestDto
            {
                Format = "A4",
                Orientation = "landscape",
                VoucherStatus = "approved",
                ReportViewType = "detailed",
                SideFilter = "both",
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, जि. सांगली, ता. कडेगाव",
                RegistrationNo = "",
                RegistrationDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                Pages = new List<DaybookPdfPageDto>
                {
                    new()
                    {
                        Date = "2026-04-01",
                        OpeningBalance = op,
                        ClosingBalance = cl,
                        TotalReceiptsCash = rCash,
                        TotalReceiptsTransfer = rTr,
                        TotalPaymentsCash = pCash,
                        TotalPaymentsTransfer = pTr,
                        Receipts = receipts,
                        Payments = payments
                    }
                }
            };

            var res = controller.GenerateDaybookPdf(req);
            var fileResult = Assert.IsType<FileContentResult>(res);
            Assert.Equal("application/pdf", fileResult.ContentType);
            Assert.Equal("%PDF-", Encoding.ASCII.GetString(fileResult.FileContents.Take(5).ToArray()));

            string scratchPath = @"C:\Users\Tushar\.gemini\antigravity\brain\661e0c8b-e122-482b-a8ac-74940b4d4f2d\scratch\questpdf_daybook_clean_preview.pdf";
            Directory.CreateDirectory(Path.GetDirectoryName(scratchPath)!);
            File.WriteAllBytes(scratchPath, fileResult.FileContents);
        }
    }
}
