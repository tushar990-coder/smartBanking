import ExcelJS from 'exceljs';
import { saveAs } from 'file-saver';
import {
  ReportDefinitionDto,
  ReportExecuteColumnDto,
  ReportExecuteResponseDto
} from './reportBuilderTypes';

export interface CustomReportExcelOptions {
  data: ReportExecuteResponseDto;
  definition: ReportDefinitionDto;
  reportTitleMr: string;
  reportSubtitle?: string | null;
  sansthaName?: string;
  branchName?: string;
  periodText?: string;
}

function formatDateCell(val: unknown): string {
  if (!val) return '-';
  const clean = String(val).split('T')[0].trim();
  const parts = clean.split('-');
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : clean;
}

function toExcelValue(raw: unknown, dataType: ReportExecuteColumnDto['dataType']): string | number {
  if (raw === null || raw === undefined || raw === '') {
    return dataType === 'currency' || dataType === 'number' ? 0 : '-';
  }
  if (dataType === 'currency' || dataType === 'number') {
    const n = Number(raw);
    return Number.isFinite(n) ? n : 0;
  }
  if (dataType === 'date') {
    return formatDateCell(raw);
  }
  if (dataType === 'boolean') {
    const flag = raw === true || String(raw).toLowerCase() === 'true';
    return flag ? 'होय' : 'नाही';
  }
  return String(raw);
}

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  right: { style: 'thin', color: { argb: 'FFCBD5E1' } }
};

export async function exportCustomReportToExcel(options: CustomReportExcelOptions): Promise<void> {
  const {
    data,
    definition,
    reportTitleMr,
    reportSubtitle,
    sansthaName = 'सहकारी पतसंस्था मर्या.',
    branchName = 'सर्व शाखा (एकत्रित)',
    periodText = '-'
  } = options;

  const showSr = definition.showRowNumbers !== false;
  const cols = data.columns;
  const totalCols = Math.max(1, cols.length + (showSr ? 1 : 0));

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Smart Banking CBS';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Report', {
    views: [{ state: 'normal' }]
  });

  // Row 1: Sanstha Name
  const r1 = sheet.addRow([sansthaName]);
  sheet.mergeCells(1, 1, 1, totalCols);
  r1.height = 24;
  r1.getCell(1).font = { bold: true, size: 14, color: { argb: 'FF5A1A14' } };
  r1.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };

  // Row 2: Report Title
  const r2 = sheet.addRow([reportTitleMr || data.moduleLabelMr]);
  sheet.mergeCells(2, 1, 2, totalCols);
  r2.height = 20;
  r2.getCell(1).font = { bold: true, size: 12, color: { argb: 'FF1E293B' } };
  r2.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };

  // Row 3: Metadata
  const metaParts = [
    `शाखा: ${branchName}`,
    `कालावधी: ${periodText}`,
    `एकूण नोंदी: ${data.totalRowCount}`
  ];
  if (reportSubtitle) metaParts.push(reportSubtitle);
  const r3 = sheet.addRow([metaParts.join('   |   ')]);
  sheet.mergeCells(3, 1, 3, totalCols);
  r3.height = 18;
  r3.getCell(1).font = { size: 10, color: { argb: 'FF475569' }, italic: true };
  r3.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };

  sheet.addRow([]);

  // Header Row (Row 5)
  const headers: string[] = showSr ? ['अ.क्र.', ...cols.map((c) => c.labelMr)] : cols.map((c) => c.labelMr);
  const headerRow = sheet.addRow(headers);
  const headerRowNumber = headerRow.number;
  headerRow.height = 24;
  headerRow.eachCell((cell, colNumber) => {
    const colMeta = showSr ? (colNumber === 1 ? null : cols[colNumber - 2]) : cols[colNumber - 1];
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF5A1A14' } };
    cell.font = { bold: true, size: 10.5, color: { argb: 'FFFFFFFF' } };
    cell.alignment = {
      horizontal: colMeta ? colMeta.align : 'center',
      vertical: 'middle',
      wrapText: true
    };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FF3D120E' } },
      left: { style: 'thin', color: { argb: 'FF7C2418' } },
      bottom: { style: 'medium', color: { argb: 'FF3D120E' } },
      right: { style: 'thin', color: { argb: 'FF7C2418' } }
    };
  });

  // Freeze header pane
  sheet.views = [{ state: 'frozen', ySplit: headerRowNumber }];

  const appendDataRow = (rowObj: Record<string, unknown>, srNo: number, isAlt: boolean) => {
    const values: (string | number)[] = showSr
      ? [srNo, ...cols.map((c) => toExcelValue(rowObj[c.fieldKey], c.dataType))]
      : cols.map((c) => toExcelValue(rowObj[c.fieldKey], c.dataType));
    const excelRow = sheet.addRow(values);
    excelRow.eachCell((cell, colNumber) => {
      const colMeta = showSr ? (colNumber === 1 ? null : cols[colNumber - 2]) : cols[colNumber - 1];
      if (isAlt) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      }
      cell.font = { size: 10, color: { argb: 'FF0F172A' } };
      cell.border = THIN_BORDER;
      cell.alignment = { horizontal: colMeta ? colMeta.align : 'center', vertical: 'middle' };
      if (colMeta?.dataType === 'currency') {
        cell.numFmt = '#,##0.00';
      } else if (colMeta?.dataType === 'number') {
        cell.numFmt = '#,##0.##';
      }
    });
  };

  const appendSummaryRow = (label: string, totalsMap: Record<string, number>, fillArgb: string, isGrand: boolean) => {
    const firstSumIdx = cols.findIndex((c) => c.showTotal);
    if (firstSumIdx < 0) return;

    const vals: (string | number)[] = [];
    if (showSr) vals.push('');
    cols.forEach((c, idx) => {
      if (idx === firstSumIdx - 1 || (firstSumIdx === 0 && idx === 0 && !showSr)) {
        vals.push(label);
      } else if (c.showTotal && totalsMap[c.fieldKey] !== undefined) {
        vals.push(totalsMap[c.fieldKey]);
      } else {
        vals.push('');
      }
    });
    if (showSr && firstSumIdx === 0) {
      vals[0] = label;
    }

    const sumRow = sheet.addRow(vals);
    sumRow.height = isGrand ? 22 : 19;
    sumRow.eachCell((cell, colNumber) => {
      const colMeta = showSr ? (colNumber === 1 ? null : cols[colNumber - 2]) : cols[colNumber - 1];
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillArgb } };
      cell.font = { bold: true, size: isGrand ? 10.5 : 10, color: { argb: 'FF0F172A' } };
      cell.border = {
        top: { style: isGrand ? 'medium' : 'thin', color: { argb: 'FF334155' } },
        bottom: { style: isGrand ? 'double' : 'thin', color: { argb: 'FF334155' } },
        left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        right: { style: 'thin', color: { argb: 'FFCBD5E1' } }
      };
      if (colMeta?.showTotal && typeof cell.value === 'number') {
        cell.alignment = { horizontal: 'right', vertical: 'middle' };
        cell.numFmt = colMeta.dataType === 'currency' ? '#,##0.00' : '#,##0.##';
      } else {
        cell.alignment = { horizontal: 'right', vertical: 'middle' };
      }
    });
  };

  // Populate Rows (Grouped vs Flat)
  if (data.groups && data.groups.length > 0) {
    let runningSr = 1;
    for (const grp of data.groups) {
      const gRow = sheet.addRow([
        `${data.groupByLabelMr || 'गट'} : ${grp.groupValue}  (${grp.rowCount} नोंदी)`
      ]);
      sheet.mergeCells(gRow.number, 1, gRow.number, totalCols);
      gRow.height = 20;
      gRow.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
      gRow.getCell(1).font = { bold: true, size: 10.5, color: { argb: 'FF1E293B' } };
      gRow.getCell(1).alignment = { horizontal: 'left', vertical: 'middle' };
      gRow.getCell(1).border = THIN_BORDER;

      grp.rows.forEach((r, idx) => appendDataRow(r, runningSr++, idx % 2 === 1));
      if (Object.keys(grp.subtotals || {}).length > 0) {
        appendSummaryRow('उपबेरीज (Subtotal)', grp.subtotals, 'FFF1F5F9', false);
      }
    }
  } else {
    data.rows.forEach((r, idx) => appendDataRow(r, idx + 1, idx % 2 === 1));
  }

  // Grand Total Row
  if (definition.showGrandTotal && Object.keys(data.grandTotals || {}).length > 0 && data.returnedRowCount > 0) {
    appendSummaryRow('एकूण (Grand Total)', data.grandTotals, 'FFFEF3C7', true);
  }

  // Auto-fit column widths
  for (let i = 1; i <= totalCols; i++) {
    let maxLen = 10;
    if (showSr && i === 1) {
      sheet.getColumn(i).width = 8;
      continue;
    }
    const headerVal = String(headers[i - 1] || '');
    maxLen = Math.max(maxLen, headerVal.length + 4);
    for (let rIdx = headerRowNumber + 1; rIdx <= Math.min(sheet.rowCount, headerRowNumber + 150); rIdx++) {
      const cellVal = sheet.getRow(rIdx).getCell(i).value;
      if (cellVal !== null && cellVal !== undefined) {
        const len = String(cellVal).length + 3;
        if (len > maxLen) maxLen = len;
      }
    }
    sheet.getColumn(i).width = Math.min(42, Math.max(12, maxLen));
  }

  const buffer = await workbook.xlsx.writeBuffer();
  const safeBase = (data.moduleKey || 'CustomReport').replace(/[^a-zA-Z0-9_-]/g, '_');
  const fileName = `${safeBase}_${new Date().toISOString().slice(0, 10)}.xlsx`;
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });
  saveAs(blob, fileName);
}
