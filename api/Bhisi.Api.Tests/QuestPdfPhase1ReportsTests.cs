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
    public class QuestPdfPhase1ReportsTests
    {
        private static DaybookSummaryPdfRequestDto BuildSummaryRequest(string format, string orientation)
        {
            return new DaybookSummaryPdfRequestDto
            {
                Format = format,
                Orientation = orientation,
                VoucherStatus = "approved",
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, जि. सांगली, ता. कडेगाव",
                RegistrationNo = "SAG/BNK/1234",
                RegistrationDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                Pages = new List<DaybookSummaryPdfPageDto>
                {
                    new()
                    {
                        Date = "2026-04-01",
                        OpeningBalance = 500000m,
                        ClosingBalance = 475620m,
                        TotalReceiptsCash = 22520m,
                        TotalReceiptsTransfer = 346100m,
                        TotalPaymentsCash = 46900m,
                        TotalPaymentsTransfer = 346100m,
                        Groups = new List<DaybookSummaryPdfGroupDto>
                        {
                            new()
                            {
                                GroupId = 1, GroupName = "भाग भांडवल व निधी (Share Capital & Funds)",
                                Ledgers = new()
                                {
                                    new() { LedgerId = 1, LedgerName = "सभासद भाग", ReceiptCash = 10000m, ReceiptTransfer = 2500m, ReceiptTotal = 12500m },
                                    new() { LedgerId = 6, LedgerName = "इमारत निधी", ReceiptCash = 0m, ReceiptTransfer = 600m, ReceiptTotal = 600m },
                                    new() { LedgerId = 315, LedgerName = "प्रवेश फी", ReceiptCash = 20m, ReceiptTransfer = 0m, ReceiptTotal = 20m }
                                }
                            },
                            new()
                            {
                                GroupId = 2, GroupName = "ठेवी (Deposits)",
                                Ledgers = new()
                                {
                                    new() { LedgerId = 46, LedgerName = "सेव्हिंग ठेव", ReceiptCash = 12500m, ReceiptTransfer = 103000m, ReceiptTotal = 115500m, PaymentTransfer = 150000m, PaymentTotal = 150000m },
                                    new() { LedgerId = 48, LedgerName = "मुदत बंद ठेव", ReceiptTransfer = 240000m, ReceiptTotal = 240000m, PaymentTransfer = 90000m, PaymentTotal = 90000m }
                                }
                            },
                            new()
                            {
                                GroupId = 3, GroupName = "कर्ज व बँक खाती (Loans & Banks)",
                                Ledgers = new()
                                {
                                    new() { LedgerId = 170, LedgerName = "हुतात्मा बँक करंट", PaymentTransfer = 3000m, PaymentTotal = 3000m },
                                    new() { LedgerId = 216, LedgerName = "मेंबर कर्जे", PaymentCash = 18900m, PaymentTransfer = 1100m, PaymentTotal = 20000m },
                                    new() { LedgerId = 217, LedgerName = "मेंबर मध्यम मुदत कर्जे", PaymentCash = 28000m, PaymentTransfer = 2000m, PaymentTotal = 30000m },
                                    new() { LedgerId = 220, LedgerName = "सोनेतारण कर्जे", PaymentTransfer = 100000m, PaymentTotal = 100000m }
                                }
                            }
                        }
                    }
                }
            };
        }

        private static CashBookPdfRequestDto BuildCashBookRequest(string mode, string format, string orientation, string sideFilter = "both")
        {
            return new CashBookPdfRequestDto
            {
                Format = format,
                Orientation = orientation,
                BookMode = mode,
                BankLedgerLabel = mode == "Bank" ? "170 - हुतात्मा बँक करंट" : null,
                ReportViewType = "detailed",
                SideFilter = sideFilter,
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, जि. सांगली, ता. कडेगाव",
                RegistrationNo = "SAG/BNK/1234",
                RegistrationDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                Pages = new List<CashBookPdfPageDto>
                {
                    new()
                    {
                        Date = "2026-04-01",
                        OpeningBalance = 500000m,
                        OpeningType = "Dr",
                        ClosingBalance = 475620m,
                        ClosingType = "Dr",
                        TotalReceipts = 22520m,
                        TotalPayments = 46900m,
                        Receipts = new List<CashBookPdfGroupDto>
                        {
                            new()
                            {
                                LedgerId = 1, LedgerName = "सभासद भाग", TotalAmount = 10000m,
                                Entries = new()
                                {
                                    new() { VoucherNo = "SHR-0001", Details = "CIF001736 - अमृता जितेंद्र संकपाळ", Amount = 2500m },
                                    new() { VoucherNo = "SHR-0002", Details = "CIF001738 - राजेश निवृत्ती कांबळे", Amount = 5000m },
                                    new() { VoucherNo = "SHR-0003", Details = "CIF001738 - राजेश निवृत्ती कांबळे", Amount = 2500m }
                                }
                            },
                            new()
                            {
                                LedgerId = 46, LedgerName = "सेव्हिंग ठेव", TotalAmount = 12500m,
                                Entries = new()
                                {
                                    new() { VoucherNo = "REC-0005", Details = "CIF001447 - रोहण शिवाजी खोत", Amount = 12500m }
                                }
                            },
                            new()
                            {
                                LedgerId = 315, LedgerName = "प्रवेश फी", TotalAmount = 20m,
                                Entries = new()
                                {
                                    new() { VoucherNo = "SHR-0001", Details = "सभासद नोंदणी फी - अमृता संकपाळ", Amount = 10m },
                                    new() { VoucherNo = "SHR-0002", Details = "सभासद नोंदणी फी - राजेश कांबळे", Amount = 10m }
                                }
                            }
                        },
                        Payments = new List<CashBookPdfGroupDto>
                        {
                            new()
                            {
                                LedgerId = 216, LedgerName = "मेंबर कर्जे", TotalAmount = 18900m,
                                Entries = new()
                                {
                                    new() { VoucherNo = "PAY-0237", Details = "CIF001736 - अमृता जितेंद्र संकपाळ", Amount = 18900m }
                                }
                            },
                            new()
                            {
                                LedgerId = 217, LedgerName = "मेंबर मध्यम मुदत कर्जे", TotalAmount = 28000m,
                                Entries = new()
                                {
                                    new() { VoucherNo = "PAY-0236", Details = "CIF001734 - राजेश निवृत्ती कांबळे", Amount = 28000m }
                                }
                            }
                        }
                    }
                }
            };
        }

        [Fact]
        public void GenerateDaybookSummaryPdf_EmptyPages_ReturnsBadRequest()
        {
            var ctrl = new ReportPdfController(NullLogger<ReportPdfController>.Instance);
            Assert.IsType<BadRequestObjectResult>(ctrl.GenerateDaybookSummaryPdf(new DaybookSummaryPdfRequestDto()));
        }

        [Theory]
        [InlineData("A4", "landscape")]
        [InlineData("Legal", "portrait")]
        public void GenerateDaybookSummaryPdf_ProducesValidPdf(string format, string orientation)
        {
            var ctrl = new ReportPdfController(NullLogger<ReportPdfController>.Instance);
            var res = ctrl.GenerateDaybookSummaryPdf(BuildSummaryRequest(format, orientation));
            var file = Assert.IsType<FileContentResult>(res);

            Assert.Equal("application/pdf", file.ContentType);
            Assert.Equal("%PDF-", Encoding.ASCII.GetString(file.FileContents.Take(5).ToArray()));

            if (format == "A4" && orientation == "landscape")
            {
                string path = @"C:\Users\Tushar\.gemini\antigravity\brain\661e0c8b-e122-482b-a8ac-74940b4d4f2d\scratch\questpdf_daybook_summary_preview.pdf";
                Directory.CreateDirectory(Path.GetDirectoryName(path)!);
                File.WriteAllBytes(path, file.FileContents);
            }
        }

        [Fact]
        public void GenerateCashBookPdf_EmptyPages_ReturnsBadRequest()
        {
            var ctrl = new ReportPdfController(NullLogger<ReportPdfController>.Instance);
            Assert.IsType<BadRequestObjectResult>(ctrl.GenerateCashBookPdf(new CashBookPdfRequestDto()));
        }

        [Theory]
        [InlineData("Cash", "A4", "landscape", "both")]
        [InlineData("Bank", "A4", "landscape", "both")]
        [InlineData("Cash", "A4", "portrait", "both")]
        [InlineData("Cash", "Legal", "landscape", "receipt")]
        public void GenerateCashBookPdf_ProducesValidPdf(string mode, string format, string orientation, string sideFilter)
        {
            var ctrl = new ReportPdfController(NullLogger<ReportPdfController>.Instance);
            var res = ctrl.GenerateCashBookPdf(BuildCashBookRequest(mode, format, orientation, sideFilter));
            var file = Assert.IsType<FileContentResult>(res);

            Assert.Equal("application/pdf", file.ContentType);
            Assert.Equal("%PDF-", Encoding.ASCII.GetString(file.FileContents.Take(5).ToArray()));

            if (mode == "Cash" && format == "A4" && orientation == "landscape" && sideFilter == "both")
            {
                string path = @"C:\Users\Tushar\.gemini\antigravity\brain\661e0c8b-e122-482b-a8ac-74940b4d4f2d\scratch\questpdf_cashbook_preview.pdf";
                Directory.CreateDirectory(Path.GetDirectoryName(path)!);
                File.WriteAllBytes(path, file.FileContents);
            }
        }
    }
}
