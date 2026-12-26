using System;
using System.Collections.Generic;
using System.Linq;

namespace Bhisi.Api.Services.ReportBuilder
{
    public static class ReportBuilderCatalog
    {
        private static readonly IReadOnlyList<ReportModuleMetadata> _modules = BuildCatalog();
        private static readonly Dictionary<string, ReportModuleMetadata> _moduleMap =
            _modules.ToDictionary(m => m.ModuleKey, m => m, StringComparer.OrdinalIgnoreCase);

        public static IReadOnlyList<ReportModuleMetadata> GetAllModules() => _modules;

        public static ReportModuleMetadata? GetModule(string? moduleKey)
        {
            if (string.IsNullOrWhiteSpace(moduleKey)) return null;
            return _moduleMap.TryGetValue(moduleKey.Trim(), out var meta) ? meta : null;
        }

        public static ReportFieldMetadata? GetField(string? moduleKey, string? fieldKey)
        {
            var module = GetModule(moduleKey);
            if (module == null || string.IsNullOrWhiteSpace(fieldKey)) return null;
            return module.Fields.FirstOrDefault(f =>
                string.Equals(f.Key, fieldKey.Trim(), StringComparison.OrdinalIgnoreCase));
        }

        private static ReportFieldMetadata F(
            string key,
            string labelMr,
            string labelEn,
            string categoryMr,
            string dataType = "text",
            string? align = null,
            bool allowSum = false,
            bool allowGroupBy = false,
            bool defaultSelected = false,
            List<string>? filterOptions = null)
        {
            return new ReportFieldMetadata
            {
                Key = key,
                LabelMr = labelMr,
                LabelEn = labelEn,
                CategoryMr = categoryMr,
                DataType = dataType,
                DefaultAlign = align ?? (dataType is "currency" or "number" ? "right" : dataType is "date" or "status" or "boolean" ? "center" : "left"),
                AllowSum = allowSum,
                AllowGroupBy = allowGroupBy,
                AllowFilter = true,
                AllowSort = true,
                DefaultSelected = defaultSelected,
                FilterOptions = filterOptions
            };
        }

        private static List<ReportModuleMetadata> BuildCatalog()
        {
            return new List<ReportModuleMetadata>
            {
                // 1. Customers / CIF
                new ReportModuleMetadata
                {
                    ModuleKey = "Customers",
                    LabelMr = "खातेदार व CIF यादी",
                    LabelEn = "Customers / CIF",
                    DescriptionMr = "सर्व खातेदारांची ओळख, मोबाईल, आधार, पत्ता, नियोक्ता व KYC माहिती.",
                    Category = "Master",
                    DefaultDateFieldKey = "registrationDate",
                    DefaultSortFieldKey = "cifNo",
                    DefaultSortDirection = "asc",
                    Fields = new List<ReportFieldMetadata>
                    {
                        F("branchName", "शाखा", "Branch", "शाखा व ओळख", allowGroupBy: true, defaultSelected: true),
                        F("cifNo", "CIF क्र.", "CIF No", "शाखा व ओळख", defaultSelected: true),
                        F("legacyCustomerNo", "जुना CIF क्र.", "Legacy CIF No", "शाखा व ओळख"),
                        F("fullName", "खातेदाराचे पूर्ण नाव", "Full Name", "ग्राहक माहिती", defaultSelected: true),
                        F("mobileNo", "मोबाईल क्र.", "Mobile No", "ग्राहक माहिती", defaultSelected: true),
                        F("aadhaarNo", "आधार क्र.", "Aadhaar No", "ग्राहक माहिती"),
                        F("panNo", "पॅन क्र.", "PAN No", "ग्राहक माहिती"),
                        F("village", "गाव / शहर", "Village", "पत्ता", allowGroupBy: true, defaultSelected: true),
                        F("taluka", "तालुका", "Taluka", "पत्ता", allowGroupBy: true),
                        F("district", "जिल्हा", "District", "पत्ता", allowGroupBy: true),
                        F("address", "संपूर्ण पत्ता", "Address", "पत्ता"),
                        F("gender", "लिंग", "Gender", "ग्राहक माहिती", allowGroupBy: true, filterOptions: new List<string> { "Male", "Female", "Other" }),
                        F("birthDate", "जन्मतारीख", "Birth Date", "ग्राहक माहिती", dataType: "date"),
                        F("occupation", "व्यवसाय", "Occupation", "ग्राहक माहिती", allowGroupBy: true),
                        F("casteCategory", "प्रवर्ग", "Category", "ग्राहक माहिती", allowGroupBy: true),
                        F("employerName", "पगारदार विभाग / नियोक्ता", "Employer / Department", "पगारदार माहिती", allowGroupBy: true),
                        F("employeeCode", "कर्मचारी क्र.", "Employee Code", "पगारदार माहिती"),
                        F("nomineeName", "वारसदार नाव", "Nominee Name", "वारसदार माहिती"),
                        F("nomineeRelation", "वारसदार नाते", "Nominee Relation", "वारसदार माहिती"),
                        F("kycStatus", "KYC स्थिती", "KYC Status", "दिनांक व स्थिती", dataType: "status", allowGroupBy: true, filterOptions: new List<string> { "Verified", "Pending", "Rejected" }),
                        F("customerType", "ग्राहक प्रकार", "Customer Type", "दिनांक व स्थिती", allowGroupBy: true, filterOptions: new List<string> { "Individual", "Joint", "Institution", "Minor" }),
                        F("registrationDate", "नोंदणी दिनांक", "Registration Date", "दिनांक व स्थिती", dataType: "date", defaultSelected: true),
                        F("status", "स्थिती", "Status", "दिनांक व स्थिती", dataType: "status", allowGroupBy: true, defaultSelected: true, filterOptions: new List<string> { "Active", "Inactive", "Closed" })
                    }
                },

                // 2. Shares / Members
                new ReportModuleMetadata
                {
                    ModuleKey = "Shares",
                    LabelMr = "सभासद व भागभांडवल",
                    LabelEn = "Members & Shares",
                    DescriptionMr = "सभासद क्र., शेअर संख्या, भागभांडवल रक्कम, लाभांश आणि विभागनिहाय यादी.",
                    Category = "Account",
                    DefaultDateFieldKey = "openingDate",
                    DefaultSortFieldKey = "accountNo",
                    DefaultSortDirection = "asc",
                    Fields = new List<ReportFieldMetadata>
                    {
                        F("branchName", "शाखा", "Branch", "शाखा व खाते", allowGroupBy: true, defaultSelected: true),
                        F("accountNo", "शेअर खाते क्र.", "Share A/c No", "शाखा व खाते", defaultSelected: true),
                        F("legacyAccountNo", "जुना खाते क्र.", "Legacy A/c No", "शाखा व खाते"),
                        F("memberCode", "सभासद क्र.", "Member Code", "शाखा व खाते", defaultSelected: true),
                        F("legacyMemberNo", "जुना सभासद क्र.", "Legacy Member No", "शाखा व खाते"),
                        F("membershipType", "सभासद प्रकार", "Membership Type", "शाखा व खाते", allowGroupBy: true, filterOptions: new List<string> { "Regular", "Associate", "Nominal", "Sympathizer" }),
                        F("cifNo", "CIF क्र.", "CIF No", "ग्राहक माहिती"),
                        F("customerName", "सभासदाचे नाव", "Member Name", "ग्राहक माहिती", defaultSelected: true),
                        F("mobileNo", "मोबाईल क्र.", "Mobile No", "ग्राहक माहिती", defaultSelected: true),
                        F("village", "गाव / शहर", "Village", "ग्राहक माहिती", allowGroupBy: true),
                        F("employerName", "पगारदार विभाग / नियोक्ता", "Employer / Department", "पगारदार माहिती", allowGroupBy: true),
                        F("employeeCode", "कर्मचारी क्र.", "Employee Code", "पगारदार माहिती"),
                        F("totalShareCount", "एकूण शेअर संख्या", "Share Count", "रक्कम व शिल्लक", dataType: "number", allowSum: true, defaultSelected: true),
                        F("totalShareAmount", "भागभांडवल रक्कम (₹)", "Share Capital", "रक्कम व शिल्लक", dataType: "currency", allowSum: true, defaultSelected: true),
                        F("dividendPayableBalance", "देय लाभांश (₹)", "Dividend Payable", "रक्कम व शिल्लक", dataType: "currency", allowSum: true),
                        F("joiningDate", "सभासद प्रवेश दिनांक", "Joining Date", "दिनांक व स्थिती", dataType: "date"),
                        F("openingDate", "खाते सुरू दिनांक", "Opening Date", "दिनांक व स्थिती", dataType: "date"),
                        F("status", "स्थिती", "Status", "दिनांक व स्थिती", dataType: "status", allowGroupBy: true, defaultSelected: true, filterOptions: new List<string> { "Active", "Closed" })
                    }
                },

                // 3. Saving Deposits
                new ReportModuleMetadata
                {
                    ModuleKey = "Saving",
                    LabelMr = "बचत ठेव खाती",
                    LabelEn = "Saving Accounts",
                    DescriptionMr = "योजनानिहाय बचत खाती, चालू शिल्लक, तारण बोजा, मोबाईल व वारसदार माहिती.",
                    Category = "Account",
                    DefaultDateFieldKey = "openingDate",
                    DefaultSortFieldKey = "accountNo",
                    DefaultSortDirection = "asc",
                    Fields = new List<ReportFieldMetadata>
                    {
                        F("branchName", "शाखा", "Branch", "शाखा व योजना", allowGroupBy: true, defaultSelected: true),
                        F("accountNo", "बचत खाते क्र.", "Account No", "खाते तपशील", defaultSelected: true),
                        F("oldAccountNo", "जुना खाते क्र.", "Old A/c No", "खाते तपशील"),
                        F("cifNo", "CIF क्र.", "CIF No", "ग्राहक माहिती"),
                        F("customerName", "खातेदाराचे नाव", "Customer Name", "ग्राहक माहिती", defaultSelected: true),
                        F("mobileNo", "मोबाईल क्र.", "Mobile No", "ग्राहक माहिती", defaultSelected: true),
                        F("aadhaarNo", "आधार क्र.", "Aadhaar No", "ग्राहक माहिती"),
                        F("village", "गाव / शहर", "Village", "ग्राहक माहिती", allowGroupBy: true),
                        F("employerName", "पगारदार विभाग / नियोक्ता", "Employer / Department", "पगारदार माहिती", allowGroupBy: true),
                        F("employeeCode", "कर्मचारी क्र.", "Employee Code", "पगारदार माहिती"),
                        F("schemeName", "बचत योजना", "Scheme Name", "शाखा व योजना", allowGroupBy: true, defaultSelected: true),
                        F("accountType", "खाते प्रकार", "Account Type", "खाते तपशील", allowGroupBy: true, filterOptions: new List<string> { "Personal", "Joint" }),
                        F("openingDate", "खाते दिनांक", "Opening Date", "दिनांक व स्थिती", dataType: "date", defaultSelected: true),
                        F("interestRate", "व्याज दर (%)", "Interest Rate", "रक्कम व शिल्लक", dataType: "number"),
                        F("openingBalance", "प्रारंभिक शिल्लक (₹)", "Opening Balance", "रक्कम व शिल्लक", dataType: "currency", allowSum: true),
                        F("currentBalance", "चालू शिल्लक (₹)", "Current Balance", "रक्कम व शिल्लक", dataType: "currency", allowSum: true, defaultSelected: true),
                        F("lienAmount", "तारण बोजा रक्कम (₹)", "Lien Amount", "रक्कम व शिल्लक", dataType: "currency", allowSum: true),
                        F("nomineeName", "वारसदार नाव", "Nominee Name", "वारसदार माहिती"),
                        F("nomineeRelation", "वारसदार नाते", "Nominee Relation", "वारसदार माहिती"),
                        F("status", "स्थिती", "Status", "दिनांक व स्थिती", dataType: "status", allowGroupBy: true, defaultSelected: true, filterOptions: new List<string> { "Active", "Closed", "Dormant" }),
                        F("closingDate", "बंद दिनांक", "Closing Date", "दिनांक व स्थिती", dataType: "date")
                    }
                },

                // 4. Fixed Deposits (FD)
                new ReportModuleMetadata
                {
                    ModuleKey = "FD",
                    LabelMr = "मुदत ठेव खाती (FD)",
                    LabelEn = "Fixed Deposits",
                    DescriptionMr = "पावती क्र., मुद्दल, दर, मुदतपूर्ती दिनांक व रक्कम, तारण बोजा व वारसदार यादी.",
                    Category = "Account",
                    DefaultDateFieldKey = "maturityDate",
                    DefaultSortFieldKey = "maturityDate",
                    DefaultSortDirection = "asc",
                    Fields = new List<ReportFieldMetadata>
                    {
                        F("branchName", "शाखा", "Branch", "शाखा व योजना", allowGroupBy: true, defaultSelected: true),
                        F("accountNo", "ठेव खाते क्र.", "FD Account No", "खाते तपशील", defaultSelected: true),
                        F("receiptNo", "पावती क्र.", "Receipt No", "खाते तपशील", defaultSelected: true),
                        F("legacyAccountNo", "जुना पावती / खाते क्र.", "Legacy A/c No", "खाते तपशील"),
                        F("cifNo", "CIF क्र.", "CIF No", "ग्राहक माहिती"),
                        F("customerName", "ठेवीदाराचे नाव", "Customer Name", "ग्राहक माहिती", defaultSelected: true),
                        F("mobileNo", "मोबाईल क्र.", "Mobile No", "ग्राहक माहिती", defaultSelected: true),
                        F("aadhaarNo", "आधार क्र.", "Aadhaar No", "ग्राहक माहिती"),
                        F("village", "गाव / शहर", "Village", "ग्राहक माहिती", allowGroupBy: true),
                        F("employerName", "पगारदार विभाग / नियोक्ता", "Employer / Department", "पगारदार माहिती", allowGroupBy: true),
                        F("schemeName", "ठेव योजना", "Scheme Name", "शाखा व योजना", allowGroupBy: true, defaultSelected: true),
                        F("openingDate", "ठेव दिनांक", "Opening Date", "दिनांक व स्थिती", dataType: "date"),
                        F("depositAmount", "ठेव मुद्दल (₹)", "Deposit Amount", "रक्कम व शिल्लक", dataType: "currency", allowSum: true, defaultSelected: true),
                        F("interestRate", "व्याज दर (%)", "Interest Rate", "रक्कम व शिल्लक", dataType: "number"),
                        F("durationLabel", "मुदत", "Duration", "खाते तपशील"),
                        F("maturityDate", "मुदतपूर्ती दिनांक", "Maturity Date", "दिनांक व स्थिती", dataType: "date", defaultSelected: true),
                        F("maturityAmount", "मुदतपूर्ती रक्कम (₹)", "Maturity Amount", "रक्कम व शिल्लक", dataType: "currency", allowSum: true, defaultSelected: true),
                        F("isLienMarked", "तारण बोजा आहे का?", "Lien Marked", "तारण माहिती", dataType: "boolean", allowGroupBy: true),
                        F("lienLoanAccountNo", "तारण कर्ज खाते क्र.", "Lien Loan A/c", "तारण माहिती"),
                        F("lienAmount", "तारण रक्कम (₹)", "Lien Amount", "तारण माहिती", dataType: "currency", allowSum: true),
                        F("paymentMode", "जमा प्रकार", "Payment Mode", "खाते तपशील", allowGroupBy: true, filterOptions: new List<string> { "Cash", "Bank", "Transfer" }),
                        F("nomineeName", "वारसदार नाव", "Nominee Name", "वारसदार माहिती"),
                        F("nomineeRelation", "वारसदार नाते", "Nominee Relation", "वारसदार माहिती"),
                        F("status", "स्थिती", "Status", "दिनांक व स्थिती", dataType: "status", allowGroupBy: true, defaultSelected: true, filterOptions: new List<string> { "Active", "Matured", "Closed" })
                    }
                },

                // 5. Recurring Deposits (RD)
                new ReportModuleMetadata
                {
                    ModuleKey = "RD",
                    LabelMr = "आवर्ती ठेव खाती (RD)",
                    LabelEn = "Recurring Deposits",
                    DescriptionMr = "मासिक हप्ता, भरलेले हप्ते, जमा मुद्दल, एजंट व मुदतपूर्ती यादी.",
                    Category = "Account",
                    DefaultDateFieldKey = "maturityDate",
                    DefaultSortFieldKey = "accountNo",
                    DefaultSortDirection = "asc",
                    Fields = new List<ReportFieldMetadata>
                    {
                        F("branchName", "शाखा", "Branch", "शाखा व योजना", allowGroupBy: true, defaultSelected: true),
                        F("accountNo", "आरडी खाते क्र.", "RD Account No", "खाते तपशील", defaultSelected: true),
                        F("legacyAccountNo", "जुना खाते क्र.", "Legacy A/c No", "खाते तपशील"),
                        F("passbookNo", "पासबुक क्र.", "Passbook No", "खाते तपशील"),
                        F("cifNo", "CIF क्र.", "CIF No", "ग्राहक माहिती"),
                        F("customerName", "खातेदाराचे नाव", "Customer Name", "ग्राहक माहिती", defaultSelected: true),
                        F("mobileNo", "मोबाईल क्र.", "Mobile No", "ग्राहक माहिती", defaultSelected: true),
                        F("village", "गाव / शहर", "Village", "ग्राहक माहिती", allowGroupBy: true),
                        F("employerName", "पगारदार विभाग / नियोक्ता", "Employer / Department", "पगारदार माहिती", allowGroupBy: true),
                        F("schemeName", "आरडी योजना", "Scheme Name", "शाखा व योजना", allowGroupBy: true, defaultSelected: true),
                        F("agentName", "एजंट नाव", "Agent Name", "शाखा व योजना", allowGroupBy: true),
                        F("openingDate", "खाते दिनांक", "Opening Date", "दिनांक व स्थिती", dataType: "date"),
                        F("installmentAmount", "मासिक हप्ता (₹)", "Monthly Installment", "रक्कम व शिल्लक", dataType: "currency", allowSum: true, defaultSelected: true),
                        F("durationMonths", "मुदत (महिने)", "Duration Months", "खाते तपशील", dataType: "number"),
                        F("totalPaidInstallments", "भरलेले हप्ते", "Paid Installments", "रक्कम व शिल्लक", dataType: "number", allowSum: true),
                        F("totalDepositedAmount", "जमा मुद्दल (₹)", "Total Deposited", "रक्कम व शिल्लक", dataType: "currency", allowSum: true, defaultSelected: true),
                        F("interestRate", "व्याज दर (%)", "Interest Rate", "रक्कम व शिल्लक", dataType: "number"),
                        F("maturityDate", "मुदतपूर्ती दिनांक", "Maturity Date", "दिनांक व स्थिती", dataType: "date", defaultSelected: true),
                        F("maturityAmount", "अपेक्षित मुदतपूर्ती (₹)", "Maturity Amount", "रक्कम व शिल्लक", dataType: "currency", allowSum: true),
                        F("nomineeName", "वारसदार नाव", "Nominee Name", "वारसदार माहिती"),
                        F("status", "स्थिती", "Status", "दिनांक व स्थिती", dataType: "status", allowGroupBy: true, defaultSelected: true, filterOptions: new List<string> { "Active", "Matured", "Closed" })
                    }
                },

                // 6. Pigmy Deposits
                new ReportModuleMetadata
                {
                    ModuleKey = "Pigmy",
                    LabelMr = "पिग्मी ठेव खाती",
                    LabelEn = "Pigmy Accounts",
                    DescriptionMr = "एजंटनिहाय पिग्मी खाती, दैनिक हप्ता, जमा/काढलेली रक्कम आणि तारण स्थिती.",
                    Category = "Account",
                    DefaultDateFieldKey = "openingDate",
                    DefaultSortFieldKey = "accountNo",
                    DefaultSortDirection = "asc",
                    Fields = new List<ReportFieldMetadata>
                    {
                        F("branchName", "शाखा", "Branch", "शाखा व एजंट", allowGroupBy: true, defaultSelected: true),
                        F("accountNo", "पिग्मी खाते क्र.", "Pigmy A/c No", "खाते तपशील", defaultSelected: true),
                        F("oldAccountNo", "जुना खाते क्र.", "Old A/c No", "खाते तपशील"),
                        F("cifNo", "CIF क्र.", "CIF No", "ग्राहक माहिती"),
                        F("customerName", "खातेदाराचे नाव", "Customer Name", "ग्राहक माहिती", defaultSelected: true),
                        F("mobileNo", "मोबाईल क्र.", "Mobile No", "ग्राहक माहिती", defaultSelected: true),
                        F("village", "गाव / शहर", "Village", "ग्राहक माहिती", allowGroupBy: true),
                        F("schemeName", "पिग्मी योजना", "Scheme Name", "शाखा व एजंट", allowGroupBy: true),
                        F("agentName", "एजंट नाव", "Agent Name", "शाखा व एजंट", allowGroupBy: true, defaultSelected: true),
                        F("openingDate", "खाते दिनांक", "Opening Date", "दिनांक व स्थिती", dataType: "date"),
                        F("dailyDepositAmount", "दैनिक रक्कम (₹)", "Daily Deposit", "रक्कम व शिल्लक", dataType: "currency", allowSum: true, defaultSelected: true),
                        F("totalDepositedAmount", "एकूण जमा शिल्लक (₹)", "Total Deposited", "रक्कम व शिल्लक", dataType: "currency", allowSum: true, defaultSelected: true),
                        F("totalWithdrawnAmount", "काढलेली रक्कम (₹)", "Total Withdrawn", "रक्कम व शिल्लक", dataType: "currency", allowSum: true),
                        F("interestRate", "व्याज दर (%)", "Interest Rate", "रक्कम व शिल्लक", dataType: "number"),
                        F("maturityDate", "मुदतपूर्ती दिनांक", "Maturity Date", "दिनांक व स्थिती", dataType: "date"),
                        F("isLienMarked", "तारण बोजा?", "Lien Marked", "तारण माहिती", dataType: "boolean", allowGroupBy: true),
                        F("lienLoanAccountNo", "तारण कर्ज खाते क्र.", "Lien Loan A/c", "तारण माहिती"),
                        F("status", "स्थिती", "Status", "दिनांक व स्थिती", dataType: "status", allowGroupBy: true, defaultSelected: true, filterOptions: new List<string> { "Active", "Matured", "Closed" })
                    }
                },

                // 7. Loan Accounts
                new ReportModuleMetadata
                {
                    ModuleKey = "Loans",
                    LabelMr = "कर्ज खाती व बाकी",
                    LabelEn = "Loan Accounts & Balance",
                    DescriptionMr = "कर्ज प्रकार, मुद्दल/व्याज/दंड बाकी, जामीनदार १-२, पगारदार विभाग, सोने वजन व ठेव तारण यादी.",
                    Category = "Account",
                    DefaultDateFieldKey = "openingDate",
                    DefaultSortFieldKey = "loanAccountNo",
                    DefaultSortDirection = "asc",
                    Fields = new List<ReportFieldMetadata>
                    {
                        F("branchName", "शाखा", "Branch", "शाखा व योजना", allowGroupBy: true, defaultSelected: true),
                        F("loanAccountNo", "कर्ज खाते क्र.", "Loan A/c No", "खाते तपशील", defaultSelected: true),
                        F("legacyAccountNo", "जुना कर्ज खाते क्र.", "Legacy A/c No", "खाते तपशील"),
                        F("cifNo", "CIF क्र.", "CIF No", "ग्राहक माहिती"),
                        F("customerName", "कर्जदाराचे नाव", "Borrower Name", "ग्राहक माहिती", defaultSelected: true),
                        F("mobileNo", "मोबाईल क्र.", "Mobile No", "ग्राहक माहिती", defaultSelected: true),
                        F("aadhaarNo", "आधार क्र.", "Aadhaar No", "ग्राहक माहिती"),
                        F("village", "गाव / शहर", "Village", "ग्राहक माहिती", allowGroupBy: true),
                        F("taluka", "तालुका", "Taluka", "ग्राहक माहिती", allowGroupBy: true),
                        F("employerName", "पगारदार विभाग / नियोक्ता", "Employer / Department", "पगारदार माहिती", allowGroupBy: true),
                        F("employeeCode", "कर्मचारी क्र.", "Employee Code", "पगारदार माहिती"),
                        F("loanType", "कर्ज प्रकार / योजना", "Loan Type", "शाखा व योजना", allowGroupBy: true, defaultSelected: true),
                        F("loanCode", "योजना कोड", "Loan Code", "शाखा व योजना"),
                        F("openingDate", "खाते दिनांक", "Opening Date", "दिनांक व स्थिती", dataType: "date"),
                        F("disbursementDate", "वाटप दिनांक", "Disbursement Date", "दिनांक व स्थिती", dataType: "date"),
                        F("sanctionedAmount", "मंजूर रक्कम (₹)", "Sanctioned Amount", "रक्कम व शिल्लक", dataType: "currency", allowSum: true, defaultSelected: true),
                        F("interestRate", "व्याज दर (%)", "Interest Rate", "रक्कम व शिल्लक", dataType: "number"),
                        F("durationMonths", "मुदत (महिने)", "Duration Months", "खाते तपशील", dataType: "number"),
                        F("installmentAmount", "मासिक हप्ता (₹)", "Installment Amount", "रक्कम व शिल्लक", dataType: "currency", allowSum: true),
                        F("principalBalance", "मुद्दल बाकी (₹)", "Principal Balance", "रक्कम व शिल्लक", dataType: "currency", allowSum: true, defaultSelected: true),
                        F("interestBalance", "व्याज बाकी (₹)", "Interest Balance", "रक्कम व शिल्लक", dataType: "currency", allowSum: true, defaultSelected: true),
                        F("overdueInterestBalance", "थकीत/दंड व्याज (₹)", "Overdue Interest", "रक्कम व शिल्लक", dataType: "currency", allowSum: true),
                        F("totalDueBalance", "एकूण येणे बाकी (₹)", "Total Due Balance", "रक्कम व शिल्लक", dataType: "currency", allowSum: true, defaultSelected: true),
                        F("maturityDate", "अखेर दिनांक", "Maturity Date", "दिनांक व स्थिती", dataType: "date"),
                        F("lastInstallmentPaidDate", "शेवटची वसुली दिनांक", "Last Paid Date", "दिनांक व स्थिती", dataType: "date"),
                        F("npaClass", "NPA वर्ग", "NPA Class", "दिनांक व स्थिती", dataType: "status", allowGroupBy: true, filterOptions: new List<string> { "Standard", "SubStandard", "Doubtful", "Loss" }),
                        F("guarantor1Name", "जामीनदार १ नाव", "Guarantor 1 Name", "जामीनदार व तारण"),
                        F("guarantor1Mobile", "जामीनदार १ मोबाईल", "Guarantor 1 Mobile", "जामीनदार व तारण"),
                        F("guarantor2Name", "जामीनदार २ नाव", "Guarantor 2 Name", "जामीनदार व तारण"),
                        F("guarantor2Mobile", "जामीनदार २ मोबाईल", "Guarantor 2 Mobile", "जामीनदार व तारण"),
                        F("securityDetails", "तारण तपशील", "Security Details", "जामीनदार व तारण"),
                        F("goldItemsCount", "सोने दागिने नग", "Gold Items Count", "जामीनदार व तारण", dataType: "number", allowSum: true),
                        F("goldGrossWeight", "सोने ग्रॉस वजन (g)", "Gold Gross Wt", "जामीनदार व तारण", dataType: "number", allowSum: true),
                        F("goldNetWeight", "सोने शुद्ध वजन (g)", "Gold Net Wt", "जामीनदार व तारण", dataType: "number", allowSum: true),
                        F("pledgedDepositNo", "तारण ठेव पावती क्र.", "Pledged Deposit No", "जामीनदार व तारण"),
                        F("status", "स्थिती", "Status", "दिनांक व स्थिती", dataType: "status", allowGroupBy: true, defaultSelected: true, filterOptions: new List<string> { "Active", "Closed" })
                    }
                },

                // 8. Loan Collections (Transactions)
                new ReportModuleMetadata
                {
                    ModuleKey = "LoanCollections",
                    LabelMr = "कर्ज वसुली व्यवहार",
                    LabelEn = "Loan Collections",
                    DescriptionMr = "तारीखनिहाय कर्ज वसुली पावत्या, मुद्दल/व्याज/दंड/खर्च विभागणी व पगारदार विभागानुसार संकलन.",
                    Category = "Transaction",
                    DefaultDateFieldKey = "collectionDate",
                    DefaultSortFieldKey = "collectionDate",
                    DefaultSortDirection = "desc",
                    Fields = new List<ReportFieldMetadata>
                    {
                        F("branchName", "शाखा", "Branch", "शाखा व योजना", allowGroupBy: true, defaultSelected: true),
                        F("collectionDate", "वसुली दिनांक", "Collection Date", "दिनांक व पावती", dataType: "date", allowGroupBy: true, defaultSelected: true),
                        F("receiptNo", "पावती क्र.", "Receipt No", "दिनांक व पावती", defaultSelected: true),
                        F("loanAccountNo", "कर्ज खाते क्र.", "Loan A/c No", "खाते तपशील", defaultSelected: true),
                        F("legacyAccountNo", "जुना कर्ज खाते क्र.", "Legacy A/c No", "खाते तपशील"),
                        F("loanType", "कर्ज प्रकार", "Loan Type", "शाखा व योजना", allowGroupBy: true, defaultSelected: true),
                        F("cifNo", "CIF क्र.", "CIF No", "ग्राहक माहिती"),
                        F("customerName", "कर्जदाराचे नाव", "Borrower Name", "ग्राहक माहिती", defaultSelected: true),
                        F("mobileNo", "मोबाईल क्र.", "Mobile No", "ग्राहक माहिती"),
                        F("village", "गाव / शहर", "Village", "ग्राहक माहिती", allowGroupBy: true),
                        F("employerName", "पगारदार विभाग / नियोक्ता", "Employer / Department", "पगारदार माहिती", allowGroupBy: true),
                        F("employeeCode", "कर्मचारी क्र.", "Employee Code", "पगारदार माहिती"),
                        F("paymentMode", "पेमेंट प्रकार", "Payment Mode", "दिनांक व पावती", allowGroupBy: true, filterOptions: new List<string> { "Cash", "Bank", "Cheque", "Saving Transfer", "Pigmy Transfer" }),
                        F("principalCollected", "मुद्दल जमा (₹)", "Principal Collected", "रक्कम विभागणी", dataType: "currency", allowSum: true, defaultSelected: true),
                        F("interestCollected", "चालू व्याज जमा (₹)", "Interest Collected", "रक्कम विभागणी", dataType: "currency", allowSum: true, defaultSelected: true),
                        F("receivableInterestCollected", "येणे व्याज जमा (₹)", "Receivable Int.", "रक्कम विभागणी", dataType: "currency", allowSum: true),
                        F("penaltyInterestCollected", "दंड व्याज जमा (₹)", "Penalty Collected", "रक्कम विभागणी", dataType: "currency", allowSum: true),
                        F("surchargeCollected", "सरचार्ज जमा (₹)", "Surcharge", "रक्कम विभागणी", dataType: "currency", allowSum: true),
                        F("expensesCollected", "खर्च वसुली (₹)", "Expenses Collected", "रक्कम विभागणी", dataType: "currency", allowSum: true),
                        F("totalAmountReceived", "एकूण जमा रक्कम (₹)", "Total Received", "रक्कम विभागणी", dataType: "currency", allowSum: true, defaultSelected: true),
                        F("interestWaived", "व्याज सूट (₹)", "Interest Waived", "रक्कम विभागणी", dataType: "currency", allowSum: true),
                        F("isOts", "OTS आहे का?", "Is OTS", "दिनांक व पावती", dataType: "boolean", allowGroupBy: true)
                    }
                },

                // 9. Vouchers / Ledger Entries (Transactions)
                new ReportModuleMetadata
                {
                    ModuleKey = "Vouchers",
                    LabelMr = "व्हाउचर व लेजर व्यवहार",
                    LabelEn = "Vouchers & Ledger Entries",
                    DescriptionMr = "तारीखनिहाय सर्व व्हाउचर नोंदी, लेजर/ग्रुपनिहाय नावे-जमा रक्कम व तपशील (Narration).",
                    Category = "Transaction",
                    DefaultDateFieldKey = "voucherDate",
                    DefaultSortFieldKey = "voucherDate",
                    DefaultSortDirection = "desc",
                    Fields = new List<ReportFieldMetadata>
                    {
                        F("branchName", "शाखा", "Branch", "शाखा व व्हाउचर", allowGroupBy: true, defaultSelected: true),
                        F("voucherDate", "व्हाउचर दिनांक", "Voucher Date", "शाखा व व्हाउचर", dataType: "date", allowGroupBy: true, defaultSelected: true),
                        F("voucherNo", "व्हाउचर क्र.", "Voucher No", "शाखा व व्हाउचर", defaultSelected: true),
                        F("voucherType", "व्हाउचर प्रकार", "Voucher Type", "शाखा व व्हाउचर", allowGroupBy: true, defaultSelected: true, filterOptions: new List<string> { "Receipt", "Payment", "Journal", "Contra" }),
                        F("scrollNo", "स्क्रॉल क्र.", "Scroll No", "शाखा व व्हाउचर", dataType: "number"),
                        F("status", "मंजुरी स्थिती", "Status", "दिनांक व स्थिती", dataType: "status", allowGroupBy: true, filterOptions: new List<string> { "Approved", "Pending", "Rejected" }),
                        F("ledgerCode", "लेजर कोड", "Ledger Code", "लेजर तपशील"),
                        F("ledgerName", "लेजर खाते नाव", "Ledger Name", "लेजर तपशील", allowGroupBy: true, defaultSelected: true),
                        F("accountGroupName", "अकाउंट ग्रुप", "Account Group", "लेजर तपशील", allowGroupBy: true),
                        F("cifNo", "CIF क्र.", "CIF No", "ग्राहक माहिती"),
                        F("customerName", "ग्राहक नाव", "Customer Name", "ग्राहक माहिती"),
                        F("drCr", "नावे / जमा", "Dr / Cr", "रक्कम विभागणी", dataType: "status", allowGroupBy: true, defaultSelected: true, filterOptions: new List<string> { "Dr", "Cr" }),
                        F("debitAmount", "नावे रक्कम (Dr ₹)", "Debit Amount", "रक्कम विभागणी", dataType: "currency", allowSum: true, defaultSelected: true),
                        F("creditAmount", "जमा रक्कम (Cr ₹)", "Credit Amount", "रक्कम विभागणी", dataType: "currency", allowSum: true, defaultSelected: true),
                        F("amount", "एकूण रक्कम (₹)", "Amount", "रक्कम विभागणी", dataType: "currency", allowSum: true),
                        F("narration", "तपशील (Narration)", "Narration", "शाखा व व्हाउचर", defaultSelected: true)
                    }
                },

                // 10. Lockers
                new ReportModuleMetadata
                {
                    ModuleKey = "Lockers",
                    LabelMr = "लॉकर वाटप व भाडे",
                    LabelEn = "Safe Deposit Lockers",
                    DescriptionMr = "कपाटनिहाय लॉकर वाटप, खातेदार, वार्षिक भाडे, अनामत रक्कम व नूतनीकरण दिनांक यादी.",
                    Category = "Account",
                    DefaultDateFieldKey = "expiryDate",
                    DefaultSortFieldKey = "lockerAccountNo",
                    DefaultSortDirection = "asc",
                    Fields = new List<ReportFieldMetadata>
                    {
                        F("branchName", "शाखा", "Branch", "शाखा व लॉकर", allowGroupBy: true, defaultSelected: true),
                        F("lockerAccountNo", "लॉकर खाते क्र.", "Locker A/c No", "शाखा व लॉकर", defaultSelected: true),
                        F("cabinetNo", "कपाट क्र.", "Cabinet No", "शाखा व लॉकर", allowGroupBy: true),
                        F("lockerNo", "लॉकर क्र.", "Locker No", "शाखा व लॉकर", defaultSelected: true),
                        F("keyNo", "चावी क्र.", "Key No", "शाखा व लॉकर"),
                        F("lockerTypeName", "लॉकर प्रकार", "Locker Type", "शाखा व लॉकर", allowGroupBy: true, defaultSelected: true),
                        F("cifNo", "CIF क्र.", "CIF No", "ग्राहक माहिती"),
                        F("customerName", "लॉकरधारकाचे नाव", "Customer Name", "ग्राहक माहिती", defaultSelected: true),
                        F("mobileNo", "मोबाईल क्र.", "Mobile No", "ग्राहक माहिती", defaultSelected: true),
                        F("village", "गाव / शहर", "Village", "ग्राहक माहिती", allowGroupBy: true),
                        F("operatingInstruction", "वापर सूचना", "Operating Instruction", "शाखा व लॉकर", allowGroupBy: true),
                        F("allotmentDate", "वाटप दिनांक", "Allotment Date", "दिनांक व स्थिती", dataType: "date"),
                        F("expiryDate", "नूतनीकरण दिनांक", "Expiry Date", "दिनांक व स्थिती", dataType: "date", defaultSelected: true),
                        F("annualRent", "वार्षिक भाडे (₹)", "Annual Rent", "रक्कम व भाडे", dataType: "currency", allowSum: true, defaultSelected: true),
                        F("securityDepositAmount", "अनामत रक्कम (₹)", "Security Deposit", "रक्कम व भाडे", dataType: "currency", allowSum: true),
                        F("advanceRentPaid", "आगाऊ भाडे जमा (₹)", "Advance Rent Paid", "रक्कम व भाडे", dataType: "currency", allowSum: true),
                        F("isAutoDebitEnabled", "ऑटो-डेबिट चालू?", "Auto Debit", "दिनांक व स्थिती", dataType: "boolean", allowGroupBy: true),
                        F("nomineeName", "वारसदार नाव", "Nominee Name", "वारसदार माहिती"),
                        F("nomineeRelation", "वारसदार नाते", "Nominee Relation", "वारसदार माहिती"),
                        F("status", "स्थिती", "Status", "दिनांक व स्थिती", dataType: "status", allowGroupBy: true, defaultSelected: true, filterOptions: new List<string> { "Active", "Surrendered", "BreakOpen" })
                    }
                },

                // 11. Investments
                new ReportModuleMetadata
                {
                    ModuleKey = "Investments",
                    LabelMr = "संस्था गुंतवणूक खाती",
                    LabelEn = "Institutional Investments",
                    DescriptionMr = "बँक व इतर संस्थांमधील गुंतवणूक, पावती क्र., मुद्दल, व्याजदर व मुदतपूर्ती यादी.",
                    Category = "Account",
                    DefaultDateFieldKey = "maturityDate",
                    DefaultSortFieldKey = "maturityDate",
                    DefaultSortDirection = "asc",
                    Fields = new List<ReportFieldMetadata>
                    {
                        F("branchName", "शाखा", "Branch", "शाखा व संस्था", allowGroupBy: true, defaultSelected: true),
                        F("investmentNo", "गुंतवणूक क्र.", "Investment No", "खाते तपशील", defaultSelected: true),
                        F("oldInvestmentNo", "जुना गुंतवणूक क्र.", "Old Inv. No", "खाते तपशील"),
                        F("depositReceiptNo", "पावती क्र.", "Receipt No", "खाते तपशील", defaultSelected: true),
                        F("institutionName", "बँक / संस्थेचे नाव", "Institution Name", "शाखा व संस्था", allowGroupBy: true, defaultSelected: true),
                        F("institutionType", "संस्था प्रकार", "Institution Type", "शाखा व संस्था", allowGroupBy: true),
                        F("schemeName", "गुंतवणूक योजना", "Scheme Name", "शाखा व संस्था", allowGroupBy: true, defaultSelected: true),
                        F("fundPurpose", "निधी उद्देश", "Fund Purpose", "खाते तपशील", allowGroupBy: true),
                        F("investmentDate", "गुंतवणूक दिनांक", "Investment Date", "दिनांक व स्थिती", dataType: "date"),
                        F("principalAmount", "मुद्दल रक्कम (₹)", "Principal Amount", "रक्कम व मुदतपूर्ती", dataType: "currency", allowSum: true, defaultSelected: true),
                        F("interestRate", "व्याज दर (%)", "Interest Rate", "रक्कम व मुदतपूर्ती", dataType: "number"),
                        F("maturityDate", "मुदतपूर्ती दिनांक", "Maturity Date", "दिनांक व स्थिती", dataType: "date", defaultSelected: true),
                        F("expectedMaturityAmount", "अपेक्षित मुदतपूर्ती (₹)", "Expected Maturity", "रक्कम व मुदतपूर्ती", dataType: "currency", allowSum: true, defaultSelected: true),
                        F("bookValue", "पुस्तकी मूल्य (₹)", "Book Value", "रक्कम व मुदतपूर्ती", dataType: "currency", allowSum: true),
                        F("nomineeName", "वारसदार नाव", "Nominee Name", "खाते तपशील"),
                        F("status", "स्थिती", "Status", "दिनांक व स्थिती", dataType: "status", allowGroupBy: true, defaultSelected: true, filterOptions: new List<string> { "Active", "Matured", "Closed", "Renewed" })
                    }
                },

                // 12. Assets / Deadstock
                new ReportModuleMetadata
                {
                    ModuleKey = "Assets",
                    LabelMr = "मालमत्ता व डेडस्टॉक",
                    LabelEn = "Assets & Deadstock",
                    DescriptionMr = "मालमत्ता वर्गवारी, खरेदी किंमत, घसारा, पुस्तकी मूल्य, ठिकाण व जबाबदार व्यक्ती.",
                    Category = "Master",
                    DefaultDateFieldKey = "purchaseDate",
                    DefaultSortFieldKey = "assetCode",
                    DefaultSortDirection = "asc",
                    Fields = new List<ReportFieldMetadata>
                    {
                        F("branchName", "शाखा", "Branch", "शाखा व ओळख", allowGroupBy: true, defaultSelected: true),
                        F("assetCode", "मालमत्ता कोड", "Asset Code", "शाखा व ओळख", defaultSelected: true),
                        F("assetName", "मालमत्तेचे नाव", "Asset Name", "शाखा व ओळख", defaultSelected: true),
                        F("categoryName", "वर्ग / प्रकार", "Category", "शाखा व ओळख", allowGroupBy: true, defaultSelected: true),
                        F("quantity", "नग / संख्या", "Quantity", "रक्कम व मूल्य", dataType: "number", allowSum: true, defaultSelected: true),
                        F("purchaseDate", "खरेदी दिनांक", "Purchase Date", "दिनांक व स्थिती", dataType: "date", defaultSelected: true),
                        F("originalCost", "मूळ खरेदी किंमत (₹)", "Original Cost", "रक्कम व मूल्य", dataType: "currency", allowSum: true, defaultSelected: true),
                        F("accumulatedDepreciation", "संचित घसारा (₹)", "Accumulated Dep.", "रक्कम व मूल्य", dataType: "currency", allowSum: true),
                        F("currentBookValue", "चालू पुस्तकी मूल्य (₹)", "Current Book Value", "रक्कम व मूल्य", dataType: "currency", allowSum: true, defaultSelected: true),
                        F("location", "ठिकाण", "Location", "वापर तपशील", allowGroupBy: true),
                        F("custodian", "जबाबदार व्यक्ती", "Custodian", "वापर तपशील"),
                        F("status", "स्थिती", "Status", "दिनांक व स्थिती", dataType: "status", allowGroupBy: true, defaultSelected: true, filterOptions: new List<string> { "Active", "Suspended", "Disposed", "Damaged" })
                    }
                },

                // 13. Sanstha Borrowings
                new ReportModuleMetadata
                {
                    ModuleKey = "Borrowings",
                    LabelMr = "संस्था बँक कर्जे",
                    LabelEn = "Sanstha Borrowings",
                    DescriptionMr = "इतर बँक/संस्थांकडून घेतलेली कर्जे, सोने पुनर्गहाण, मंजूर व शिल्लक मुद्दल यादी.",
                    Category = "Account",
                    DefaultDateFieldKey = "disbursementDate",
                    DefaultSortFieldKey = "borrowingNo",
                    DefaultSortDirection = "asc",
                    Fields = new List<ReportFieldMetadata>
                    {
                        F("branchName", "शाखा", "Branch", "शाखा व कर्जदाता", allowGroupBy: true, defaultSelected: true),
                        F("borrowingNo", "कर्ज क्र.", "Borrowing No", "खाते तपशील", defaultSelected: true),
                        F("externalLoanAccountNo", "बँक कर्ज खाते क्र.", "External A/c No", "खाते तपशील"),
                        F("lenderName", "कर्जदाता बँक / संस्था", "Lender Name", "शाखा व कर्जदाता", allowGroupBy: true, defaultSelected: true),
                        F("lenderBranchName", "कर्जदाता शाखा", "Lender Branch", "शाखा व कर्जदाता"),
                        F("borrowingType", "कर्ज प्रकार", "Borrowing Type", "खाते तपशील", allowGroupBy: true, defaultSelected: true, filterOptions: new List<string> { "GOLD_REPLEDGE", "TERM_LOAN", "CASH_CREDIT_OD", "FD_AGAINST_LOAN" }),
                        F("sanctionDate", "मंजुरी दिनांक", "Sanction Date", "दिनांक व स्थिती", dataType: "date"),
                        F("disbursementDate", "वाटप दिनांक", "Disbursement Date", "दिनांक व स्थिती", dataType: "date", defaultSelected: true),
                        F("maturityDate", "मुदतपूर्ती दिनांक", "Maturity Date", "दिनांक व स्थिती", dataType: "date"),
                        F("sanctionedAmount", "मंजूर रक्कम (₹)", "Sanctioned Amount", "रक्कम व शिल्लक", dataType: "currency", allowSum: true, defaultSelected: true),
                        F("disbursedAmount", "उचल रक्कम (₹)", "Disbursed Amount", "रक्कम व शिल्लक", dataType: "currency", allowSum: true),
                        F("outstandingPrincipal", "येणे बाकी मुद्दल (₹)", "Outstanding Principal", "रक्कम व शिल्लक", dataType: "currency", allowSum: true, defaultSelected: true),
                        F("totalInterestPaid", "भरलेले व्याज (₹)", "Interest Paid", "रक्कम व शिल्लक", dataType: "currency", allowSum: true),
                        F("borrowingInterestRate", "व्याज दर (%)", "Interest Rate", "रक्कम व शिल्लक", dataType: "number"),
                        F("installmentAmount", "हप्ता रक्कम (₹)", "Installment Amount", "रक्कम व शिल्लक", dataType: "currency", allowSum: true),
                        F("status", "स्थिती", "Status", "दिनांक व स्थिती", dataType: "status", allowGroupBy: true, defaultSelected: true, filterOptions: new List<string> { "Sanctioned", "Active", "Closed" })
                    }
                }
            };
        }
    }
}
