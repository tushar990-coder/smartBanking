using System;
using System.IO;
using System.Text;
using Bhisi.Api.Controllers;
using Bhisi.Api.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace Bhisi.Api.Tests
{
    public class QuestPdfRdTests
    {
        private const string ScratchDir = @"C:\Users\Tushar\.gemini\antigravity\brain\661e0c8b-e122-482b-a8ac-74940b4d4f2d\scratch";

        private static ReportPdfController CreateController() =>
            new(NullLogger<ReportPdfController>.Instance);

        private static void AssertValidPdf(IActionResult result, string previewFileName)
        {
            var fileResult = Assert.IsType<FileContentResult>(result);
            Assert.Equal("application/pdf", fileResult.ContentType);
            Assert.NotNull(fileResult.FileContents);
            Assert.True(fileResult.FileContents.Length > 1000, "Generated PDF should be non-trivial.");
            string header = Encoding.ASCII.GetString(fileResult.FileContents, 0, Math.Min(5, fileResult.FileContents.Length));
            Assert.Equal("%PDF-", header);

            Directory.CreateDirectory(ScratchDir);
            File.WriteAllBytes(Path.Combine(ScratchDir, previewFileName), fileResult.FileContents);
        }

        [Fact]
        public void RdKhatavani_EmptyAccountNo_ReturnsBadRequest()
        {
            var res = CreateController().GenerateRdKhatavaniPdf(new RdKhatavaniPdfRequestDto());
            Assert.IsType<BadRequestObjectResult>(res);
        }

        [Fact]
        public void RdReport_Outstanding_Tabular_ReturnsValidPdf()
        {
            var req = new TabularReportPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                ReportTitle = "आवर्ती ठेव बाकी (RD OUTSTANDING)",
                LeftMetaLabel = "योजना",
                LeftMetaValue = "सर्व योजना",
                RightMetaLabel = "अखेर दिनांक",
                RightMetaValue = "24/12/2026 पर्यंत",
                Kpis = new()
                {
                    new() { Label = "एकूण खाती", Value = "4" },
                    new() { Label = "एकूण ठेव जमा", Value = "₹ 72,000.00" },
                    new() { Label = "एकूण मुदतपूर्ती रक्कम", Value = "₹ 1,04,800.00" }
                },
                Columns = new()
                {
                    new() { Header = "#", WidthWeight = 0.50f, Align = "center", IsNumeric = true },
                    new() { Header = "खाते क्र.", WidthWeight = 1.50f, Align = "center", IsNumeric = true },
                    new() { Header = "खातेदाराचे नाव", WidthWeight = 2.65f, Align = "left", IsNumeric = false },
                    new() { Header = "चालू दि.", WidthWeight = 1.05f, Align = "center", IsNumeric = true },
                    new() { Header = "मासिक हप्ता", WidthWeight = 1.05f, Align = "right", IsNumeric = true },
                    new() { Header = "व्याज %", WidthWeight = 0.65f, Align = "center", IsNumeric = true },
                    new() { Header = "मुदतपूर्ती दि.", WidthWeight = 1.05f, Align = "center", IsNumeric = true },
                    new() { Header = "एकूण ठेव बाकी (₹)", WidthWeight = 1.55f, Align = "right", IsNumeric = true }
                },
                Rows = new()
                {
                    new() { RowKind = "data", Cells = new() { "1", "001-301-0000012-4", "सीमा रमेश जाधव (मासिक आरडी १२ महिने)", "01/04/2026", "2,000.00", "8.5%", "01/04/2027", "18,000.00" } },
                    new() { RowKind = "data", Cells = new() { "2", "001-301-0000015-9", "अमृता जितेंद्र संकपाळ (मासिक आरडी २४ महिने)", "15/01/2026", "3,000.00", "9%", "15/01/2028", "36,000.00" } },
                    new() { RowKind = "data", Cells = new() { "3", "001-301-0000018-3", "राजेश निवृत्ती कांबळे (बाल बचत आरडी)", "10/06/2026", "1,000.00", "8%", "10/06/2027", "7,000.00" } },
                    new() { RowKind = "data", Cells = new() { "4", "001-301-0000021-7", "शामराव आनंदराव सुर्वे (ज्येष्ठ नागरिक आरडी)", "05/02/2026", "1,000.00", "9.5%", "05/02/2027", "11,000.00" } },
                    new() { RowKind = "grand-total", Cells = new() { "", "", "एकूण आवर्ती ठेव बाकी बेरीज :", "", "", "", "", "₹ 72,000.00" } }
                },
                ClosingBannerText = "एकूण खाती : 4  |  एकूण ठेव जमा : ₹ 72,000.00  |  एकूण मुदतपूर्ती रक्कम : ₹ 1,04,800.00",
                ShowTally = false,
                SignatureMode = "3-tier",
                FooterLeftText = "आवर्ती ठेव बाकी अहवाल (RD OUTSTANDING) | 24/12/2026 पर्यंत",
                FilePrefix = "RdReport_outstanding",
                Format = "A4",
                Orientation = "portrait"
            };

            AssertValidPdf(CreateController().GenerateTabularReportPdf(req), "questpdf_rd_outstanding_preview.pdf");
        }

        [Fact]
        public void RdReport_MaturityDue_Tabular_ReturnsValidPdf()
        {
            var req = new TabularReportPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                ReportTitle = "मुदतपूर्ती देय आवर्ती ठेवी (MATURITY DUE)",
                LeftMetaLabel = "योजना",
                LeftMetaValue = "मासिक आरडी १२ महिने (RD12)",
                RightMetaLabel = "अखेर दिनांक",
                RightMetaValue = "31/03/2027 पर्यंत",
                Kpis = new()
                {
                    new() { Label = "एकूण खाती", Value = "2" },
                    new() { Label = "एकूण ठेव जमा", Value = "₹ 36,000.00" },
                    new() { Label = "एकूण मुदतपूर्ती रक्कम", Value = "₹ 39,240.00" }
                },
                Columns = new()
                {
                    new() { Header = "#", WidthWeight = 0.50f, Align = "center", IsNumeric = true },
                    new() { Header = "खाते क्र.", WidthWeight = 1.50f, Align = "center", IsNumeric = true },
                    new() { Header = "खातेदाराचे नाव", WidthWeight = 2.65f, Align = "left", IsNumeric = false },
                    new() { Header = "चालू दि.", WidthWeight = 1.05f, Align = "center", IsNumeric = true },
                    new() { Header = "मासिक हप्ता", WidthWeight = 1.05f, Align = "right", IsNumeric = true },
                    new() { Header = "व्याज %", WidthWeight = 0.65f, Align = "center", IsNumeric = true },
                    new() { Header = "मुदतपूर्ती दि.", WidthWeight = 1.05f, Align = "center", IsNumeric = true },
                    new() { Header = "एकूण ठेव बाकी (₹)", WidthWeight = 1.55f, Align = "right", IsNumeric = true }
                },
                Rows = new()
                {
                    new() { RowKind = "data", Cells = new() { "1", "001-301-0000004-2", "महेश बबनराव निकम", "01/02/2026", "2,000.00", "8.5%", "01/02/2027", "24,000.00" } },
                    new() { RowKind = "data", Cells = new() { "2", "001-301-0000008-6", "चेतन उत्तम जाधव", "15/03/2026", "1,000.00", "8.5%", "15/03/2027", "12,000.00" } },
                    new() { RowKind = "grand-total", Cells = new() { "", "", "एकूण आवर्ती ठेव बाकी बेरीज :", "", "", "", "", "₹ 36,000.00" } }
                },
                ClosingBannerText = "एकूण खाती : 2  |  एकूण ठेव जमा : ₹ 36,000.00  |  एकूण मुदतपूर्ती रक्कम : ₹ 39,240.00",
                ShowTally = false,
                SignatureMode = "3-tier",
                FooterLeftText = "मुदतपूर्ती देय आवर्ती ठेवी (MATURITY DUE) | 31/03/2027 पर्यंत",
                FilePrefix = "RdReport_maturity",
                Format = "A4",
                Orientation = "portrait"
            };

            AssertValidPdf(CreateController().GenerateTabularReportPdf(req), "questpdf_rd_maturity_preview.pdf");
        }

        [Fact]
        public void RdKhatavani_LedgerView_ReturnsValidPdf()
        {
            var req = new RdKhatavaniPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                FromDate = "2026-04-01",
                ToDate = "2026-12-24",
                ReportView = "ledger",
                Format = "A4",
                Orientation = "portrait",
                AccountNo = "001-301-0000012-4",
                OldAccountNo = "12",
                CustomerName = "सीमा रमेश जाधव",
                CifNo = "CIF00224",
                SchemeName = "मासिक आरडी १२ महिने",
                InterestRate = 8.5m,
                InterestMethod = "Compound",
                InterestPostingMethod = "CapitalizeToPrincipal",
                InstallmentAmount = 2000m,
                DurationMonths = 12,
                MaturityDateText = "01/04/2027",
                MaturityAmount = 25150m,
                TotalPaidInstallments = 9,
                StatusText = "सुरू",
                TotalProvisionedInterest = 320m,
                TotalCapitalizedInterest = 450m,
                ClosingBalance = 18450m,
                TotalDebit = 0m,
                TotalCredit = 12450m,
                Transactions = new()
                {
                    new() { SrNoText = "-", DateText = "01/04/2026", VoucherNo = "-", InstallmentNoText = "-", TransactionType = "Opening", Particulars = "आरंभीची शिल्लक (Opening Balance)", Balance = 6000m },
                    new() { SrNoText = "1", DateText = "05/04/2026", VoucherNo = "REC-RD-101", PassingStatus = "Approved", InstallmentNoText = "हप्ता 4", Particulars = "मासिक आरडी हप्ता जमा (रोख)", Credit = 2000m, Balance = 8000m },
                    new() { SrNoText = "2", DateText = "05/05/2026", VoucherNo = "REC-RD-145", PassingStatus = "Approved", InstallmentNoText = "हप्ता 5", Particulars = "मासिक आरडी हप्ता जमा (रोख)", Credit = 2000m, Balance = 10000m },
                    new() { SrNoText = "3", DateText = "30/06/2026", VoucherNo = "JV-INT-022", PassingStatus = "Approved", InstallmentNoText = "-", TransactionType = "InterestCapitalized", Particulars = "तिमाही व्याज मुद्दलात जमा (Q1)", Credit = 450m, Balance = 10450m },
                    new() { SrNoText = "4", DateText = "30/09/2026", VoucherNo = "JV-PRV-088", PassingStatus = "Approved", InstallmentNoText = "-", TransactionType = "Accrual", Particulars = "तिमाही देणे व्याज तरतूद (₹ 320.00)", Balance = 10450m },
                    new() { SrNoText = "5", DateText = "05/12/2026", VoucherNo = "REC-RD-289", PassingStatus = "Pending", InstallmentNoText = "हप्ता 9", Particulars = "मासिक आरडी हप्ता जमा (वर्ग)", Credit = 8000m, Balance = 18450m }
                },
                ClosingBannerText = "एकूण नावे : ₹ 0.00  |  एकूण जमा : ₹ 12,450.00  |  अखेर शिल्लक : ₹ 18,450.00"
            };

            AssertValidPdf(CreateController().GenerateRdKhatavaniPdf(req), "questpdf_rd_khatavani_ledger_preview.pdf");
        }

        [Fact]
        public void RdKhatavani_ScheduleView_ReturnsValidPdf()
        {
            var req = new RdKhatavaniPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                FromDate = "2026-04-01",
                ToDate = "2026-12-24",
                ReportView = "schedule",
                Format = "A4",
                Orientation = "portrait",
                AccountNo = "001-301-0000012-4",
                OldAccountNo = "12",
                CustomerName = "सीमा रमेश जाधव",
                CifNo = "CIF00224",
                SchemeName = "मासिक आरडी १२ महिने",
                InterestRate = 8.5m,
                InterestMethod = "Compound",
                InterestPostingMethod = "Accrual",
                InstallmentAmount = 2000m,
                DurationMonths = 12,
                MaturityDateText = "01/04/2027",
                MaturityAmount = 25150m,
                TotalPaidInstallments = 3,
                StatusText = "सुरू",
                ClosingBalance = 6000m,
                TotalExpected = 12000m,
                TotalPaid = 6000m,
                TotalPenalty = 60m,
                Schedules = new()
                {
                    new() { InstallmentNo = 1, DueDateText = "05/04/2026", ExpectedAmount = 2000m, PaidDateText = "05/04/2026", PaidAmount = 2000m, VoucherNo = "REC-RD-101", PassingStatus = "Approved", Status = "Paid" },
                    new() { InstallmentNo = 2, DueDateText = "05/05/2026", ExpectedAmount = 2000m, PaidDateText = "04/05/2026", PaidAmount = 2000m, VoucherNo = "REC-RD-145", PassingStatus = "Approved", Status = "Paid" },
                    new() { InstallmentNo = 3, DueDateText = "05/06/2026", ExpectedAmount = 2000m, PaidDateText = "15/06/2026", PaidAmount = 2000m, OverdueDays = 10, PenaltyCharged = 20m, VoucherNo = "REC-RD-182", PassingStatus = "Pending", Status = "Paid" },
                    new() { InstallmentNo = 4, DueDateText = "05/07/2026", ExpectedAmount = 2000m, PaidDateText = "-", OverdueDays = 40, PenaltyCharged = 40m, VoucherNo = "-", Status = "Overdue" },
                    new() { InstallmentNo = 5, DueDateText = "05/01/2027", ExpectedAmount = 2000m, PaidDateText = "-", VoucherNo = "-", Status = "Pending" },
                    new() { InstallmentNo = 6, DueDateText = "05/02/2027", ExpectedAmount = 2000m, PaidDateText = "-", VoucherNo = "-", Status = "Pending" }
                },
                ClosingBannerText = "एकूण अपेक्षित : ₹ 12,000.00  |  एकूण जमा : ₹ 6,000.00  |  एकूण दंड : ₹ 60.00"
            };

            AssertValidPdf(CreateController().GenerateRdKhatavaniPdf(req), "questpdf_rd_khatavani_schedule_preview.pdf");
        }
    }
}
