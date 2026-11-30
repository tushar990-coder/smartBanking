import * as XLSX from 'xlsx';

export interface ParsedDayColumn {
  colIdx: number;
  day: number;
  dateStr: string; // YYYY-MM-DD
  label: string;   // DD/MM
  wasSwapCorrected: boolean;
}

export interface ParsedMonthlyExcelHeaders {
  cbsAccColIdx: number;
  accColIdx: number;
  schemeColIdx: number;
  nameColIdx: number;
  agentColIdx: number;
  totalColIdx: number;
  detectedMonth: number | null;
  detectedYear: number | null;
  effectiveMonth: number;
  effectiveYear: number;
  dayColMap: ParsedDayColumn[];
  swapCorrectedCount: number;
  missingStartDays1To12: boolean;
  daysInEffectiveMonth: number;
}

const MONTH_NAME_MAP: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12
};

function getDaysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

function normalizeYear(y: number): number {
  if (y < 100) return 2000 + y;
  return y;
}

function detectMonthYearFromFileName(fileName: string): { month: number | null; year: number | null } {
  let month: number | null = null;
  let year: number | null = null;

  const isoMatch = fileName.match(/(20\d{2})[-_\s](\d{1,2})/);
  if (isoMatch) {
    year = parseInt(isoMatch[1], 10);
    const m = parseInt(isoMatch[2], 10);
    if (m >= 1 && m <= 12) month = m;
  }

  if (!month) {
    const revMatch = fileName.match(/(?:^|[^0-9])(\d{1,2})[-_](20\d{2})(?:[^0-9]|$)/);
    if (revMatch) {
      const m = parseInt(revMatch[1], 10);
      if (m >= 1 && m <= 12) month = m;
      year = parseInt(revMatch[2], 10);
    }
  }

  if (!month) {
    const nameMatch = fileName.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b[\s\-_]*(\d{2,4})?/i);
    if (nameMatch) {
      month = MONTH_NAME_MAP[nameMatch[1].toLowerCase()] || null;
      if (nameMatch[2]) {
        const parsedY = normalizeYear(parseInt(nameMatch[2], 10));
        if (parsedY >= 2000 && parsedY <= 2100) year = parsedY;
      }
    }
  }

  return { month, year };
}

interface RawHeaderCandidate {
  colIdx: number;
  rawVal: any;
  formattedText: string;
  cellType?: string;
  ssf?: { y: number; m: number; d: number } | null;
}

/**
 * Parses monthly Pigmy Excel column headers reliably across:
 * - Excel Date serial numbers (including US-locale MM/DD swapped 01..12 dates like 2026-01-04..2026-12-04)
 * - JS Date objects (if sheet was read with cellDates: true)
 * - ISO date strings (YYYY-MM-DD)
 * - Indian DD/MM, DD-MM, DD/MM/YYYY strings
 * - Month-name headers (01-Apr, Apr-01)
 * - Plain day numbers (1..31)
 */
export function parseMonthlyExcelHeaders(
  ws: XLSX.WorkSheet | undefined,
  headerRow: any[],
  fileName: string,
  selectedMonth?: string
): ParsedMonthlyExcelHeaders {
  let cbsAccColIdx = -1;
  let accColIdx = 0;
  let schemeColIdx = -1;
  let nameColIdx = 1;
  let agentColIdx = -1;
  let totalColIdx = -1;

  const dateCandidates: RawHeaderCandidate[] = [];

  for (let cIdx = 0; cIdx < headerRow.length; cIdx++) {
    const rawVal = headerRow[cIdx];
    const cellAddr = XLSX.utils.encode_cell({ r: 0, c: cIdx });
    const cell = ws ? ws[cellAddr] : undefined;
    const formattedText = (cell && cell.w !== undefined && cell.w !== null)
      ? String(cell.w).trim()
      : (rawVal instanceof Date ? '' : String(rawVal ?? '').trim());

    const checkStr = formattedText || String(rawVal ?? '').trim();

    if (/total|एकूण/i.test(checkStr)) {
      totalColIdx = cIdx;
      continue;
    }
    if (/^(खाते क्र|account\s*no)/i.test(checkStr)) {
      cbsAccColIdx = cIdx;
      if (accColIdx === 0 && cIdx !== 0) accColIdx = cIdx;
      continue;
    }
    if (/(योजना|scheme)/i.test(checkStr)) {
      schemeColIdx = cIdx;
      continue;
    }
    if (/^(एजंट|agent)/i.test(checkStr)) {
      agentColIdx = cIdx;
      continue;
    }
    if (/(जुना|old|legacy|acc|खाते)/i.test(checkStr) && !/नाव|name|खातेदार/i.test(checkStr)) {
      accColIdx = cIdx;
      continue;
    }
    if (/नाव|name|खातेदार/i.test(checkStr)) {
      nameColIdx = cIdx;
      continue;
    }
    if (cIdx === 0 && !checkStr) {
      accColIdx = cIdx;
      continue;
    }
    if (cIdx === 1 && !checkStr && nameColIdx === 1) {
      continue;
    }

    let ssf: { y: number; m: number; d: number } | null = null;
    if (typeof rawVal === 'number' && rawVal > 25000 && rawVal < 80000) {
      const parsed = XLSX.SSF.parse_date_code(rawVal);
      if (parsed && parsed.y >= 1990 && parsed.y <= 2100 && parsed.m >= 1 && parsed.m <= 12 && parsed.d >= 1 && parsed.d <= 31) {
        ssf = { y: parsed.y, m: parsed.m, d: parsed.d };
      }
    } else if (rawVal instanceof Date && !isNaN(rawVal.getTime())) {
      // Add 12 hours to avoid SheetJS IST LMT -10s midnight rollback bug
      const safeDate = new Date(rawVal.getTime() + 12 * 60 * 60 * 1000);
      ssf = { y: safeDate.getUTCFullYear(), m: safeDate.getUTCMonth() + 1, d: safeDate.getUTCDate() };
    }

    dateCandidates.push({
      colIdx: cIdx,
      rawVal,
      formattedText,
      cellType: cell?.t,
      ssf
    });
  }

  // PASS 1: Determine true Month & Year from unambiguous evidence
  let detectedMonth: number | null = null;
  let detectedYear: number | null = null;

  // 1a. Unambiguous DD/MM strings where first part > 12 (e.g. "13/04".."30/04") -> second part MUST be the true month!
  const unambiguousMonthVotes = new Map<number, number>();
  for (const cand of dateCandidates) {
    if (!cand.ssf) {
      const m = cand.formattedText.match(/^(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?$/);
      if (m) {
        const p1 = parseInt(m[1], 10);
        const p2 = parseInt(m[2], 10);
        if (p1 > 12 && p1 <= 31 && p2 >= 1 && p2 <= 12) {
          unambiguousMonthVotes.set(p2, (unambiguousMonthVotes.get(p2) || 0) + 1);
        }
        if (m[3] && !detectedYear) {
          const y = normalizeYear(parseInt(m[3], 10));
          if (y >= 2000 && y <= 2100) detectedYear = y;
        }
      }
    }
  }

  if (unambiguousMonthVotes.size > 0) {
    detectedMonth = Array.from(unambiguousMonthVotes.entries()).sort((a, b) => b[1] - a[1])[0][0];
  }

  // 1b. Grab year from Excel serial SSF or ISO strings if not yet detected
  const isoAndSsfDates: { y: number; m: number; d: number }[] = [];
  for (const cand of dateCandidates) {
    if (cand.ssf) {
      isoAndSsfDates.push(cand.ssf);
      if (!detectedYear && cand.ssf.y >= 2000 && cand.ssf.y <= 2100) {
        detectedYear = cand.ssf.y;
      }
    } else {
      const iso = cand.formattedText.match(/^(20\d{2})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
      if (iso) {
        const y = parseInt(iso[1], 10);
        const m = parseInt(iso[2], 10);
        const d = parseInt(iso[3], 10);
        if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
          isoAndSsfDates.push({ y, m, d });
          if (!detectedYear) detectedYear = y;
        }
      }
    }
  }

  // 1c. If month not yet detected from 13..31 text, check DD-MMM / MMM-DD headers
  if (!detectedMonth) {
    for (const cand of dateCandidates) {
      const mName = cand.formattedText.match(/^(\d{1,2})[\s\-\/]([A-Za-z]{3,9})(?:[\s\-\/](\d{2,4}))?$/)
        || cand.formattedText.match(/^([A-Za-z]{3,9})[\s\-\/](\d{1,2})(?:[\s\-\/](\d{2,4}))?$/);
      if (mName) {
        const monthCandidate = MONTH_NAME_MAP[mName[2]?.toLowerCase()] || MONTH_NAME_MAP[mName[1]?.toLowerCase()];
        if (monthCandidate) {
          detectedMonth = monthCandidate;
          if (mName[3] && !detectedYear) {
            detectedYear = normalizeYear(parseInt(mName[3], 10));
          }
          break;
        }
      }
    }
  }

  // 1d. If still no detectedMonth, inspect SSF/ISO pattern:
  // If 4+ headers share the same `d` (1..12) across distinct `m` values, it's a US-locale swapped sheet -> true month is `d`!
  // Otherwise if 2+ headers share the same `m` across distinct `d` values, true month is `m`.
  if (!detectedMonth && isoAndSsfDates.length >= 2) {
    const distinctM = new Set(isoAndSsfDates.map(x => x.m));
    const distinctD = new Set(isoAndSsfDates.map(x => x.d));
    if (distinctD.size === 1 && distinctM.size >= 2) {
      const constantD = isoAndSsfDates[0].d;
      if (constantD >= 1 && constantD <= 12) detectedMonth = constantD;
    } else if (distinctM.size === 1 && distinctD.size >= 2) {
      detectedMonth = isoAndSsfDates[0].m;
    }
  }

  // 1e. Fallback to any DD/MM text header (e.g. sheet only has days 01..10 as text)
  if (!detectedMonth) {
    for (const cand of dateCandidates) {
      const m = cand.formattedText.match(/^(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?$/);
      if (m) {
        const p2 = parseInt(m[2], 10);
        if (p2 >= 1 && p2 <= 12) {
          detectedMonth = p2;
          if (m[3] && !detectedYear) detectedYear = normalizeYear(parseInt(m[3], 10));
          break;
        }
      }
    }
  }

  // 1f. Fallback to file name (e.g. "April 26.xlsx", "2026-04.xlsx")
  if (!detectedMonth || !detectedYear) {
    const fnInfo = detectMonthYearFromFileName(fileName);
    if (!detectedMonth && fnInfo.month) detectedMonth = fnInfo.month;
    if (!detectedYear && fnInfo.year) detectedYear = fnInfo.year;
  }

  const selParts = selectedMonth ? selectedMonth.split('-') : [];
  const selYear = selParts.length === 2 ? parseInt(selParts[0], 10) : NaN;
  const selMonth = selParts.length === 2 ? parseInt(selParts[1], 10) : NaN;

  const effectiveYear = detectedYear || (!isNaN(selYear) ? selYear : new Date().getFullYear());
  const effectiveMonth = detectedMonth || (!isNaN(selMonth) ? selMonth : (new Date().getMonth() + 1));
  const daysInEffectiveMonth = getDaysInMonth(effectiveYear, effectiveMonth);

  // PASS 2: Resolve every candidate column into an exact day of effectiveMonth
  const dayColMap: ParsedDayColumn[] = [];
  const seenDays = new Set<number>();
  let swapCorrectedCount = 0;

  const pushDay = (colIdx: number, day: number, colMonth: number, wasSwapCorrected: boolean) => {
    const maxDays = getDaysInMonth(effectiveYear, colMonth);
    if (day < 1 || day > maxDays) return;
    if (colMonth === effectiveMonth && seenDays.has(day)) return;
    if (colMonth === effectiveMonth) seenDays.add(day);
    if (wasSwapCorrected) swapCorrectedCount++;

    const dateStr = `${effectiveYear}-${String(colMonth).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const label = `${String(day).padStart(2, '0')}/${String(colMonth).padStart(2, '0')}`;
    dayColMap.push({ colIdx, day, dateStr, label, wasSwapCorrected });
  };

  for (const cand of dateCandidates) {
    // Case A: Excel Date Serial or JS Date (via SSF)
    if (cand.ssf) {
      const { m, d } = cand.ssf;
      if (m !== effectiveMonth && d === effectiveMonth && m >= 1 && m <= 12) {
        // Classic US-locale MM/DD swap (e.g. 01/04 stored as Jan 4 -> m=1, d=4 when month=4)
        pushDay(cand.colIdx, m, effectiveMonth, true);
        continue;
      }
      if (m === effectiveMonth && d >= 1 && d <= daysInEffectiveMonth) {
        // Special check: for day == effectiveMonth (e.g. 04/04 -> m=4, d=4), both m and d equal 4!
        pushDay(cand.colIdx, d, effectiveMonth, false);
        continue;
      }
      // Fallback: check formatted cell.w text (e.g. "01/04")
      const fmtMatch = cand.formattedText.match(/^(\d{1,2})[\/\-](\d{1,2})/);
      if (fmtMatch) {
        const p1 = parseInt(fmtMatch[1], 10);
        const p2 = parseInt(fmtMatch[2], 10);
        if (p2 === effectiveMonth && p1 >= 1 && p1 <= daysInEffectiveMonth) {
          pushDay(cand.colIdx, p1, effectiveMonth, true);
          continue;
        }
        if (p1 === effectiveMonth && p2 >= 1 && p2 <= daysInEffectiveMonth) {
          pushDay(cand.colIdx, p2, effectiveMonth, true);
          continue;
        }
      }
      continue;
    }

    const str = cand.formattedText;
    if (!str) continue;

    // Case B: ISO YYYY-MM-DD or YYYY/MM/DD string
    const isoMatch = str.match(/^(20\d{2})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
    if (isoMatch) {
      const m = parseInt(isoMatch[2], 10);
      const d = parseInt(isoMatch[3], 10);
      if (m !== effectiveMonth && d === effectiveMonth && m >= 1 && m <= 12) {
        pushDay(cand.colIdx, m, effectiveMonth, true);
        continue;
      }
      if (m === effectiveMonth && d >= 1 && d <= daysInEffectiveMonth) {
        pushDay(cand.colIdx, d, effectiveMonth, false);
        continue;
      }
      continue;
    }

    // Case C: DD/MM or DD-MM or DD/MM/YYYY string
    const dmMatch = str.match(/^(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?$/);
    if (dmMatch) {
      const p1 = parseInt(dmMatch[1], 10);
      const p2 = parseInt(dmMatch[2], 10);
      if (p2 === effectiveMonth && p1 >= 1 && p1 <= daysInEffectiveMonth) {
        pushDay(cand.colIdx, p1, effectiveMonth, false);
        continue;
      }
      if (p1 === effectiveMonth && p2 >= 1 && p2 <= daysInEffectiveMonth) {
        pushDay(cand.colIdx, p2, effectiveMonth, true);
        continue;
      }
      if (p1 >= 1 && p1 <= 31 && p2 >= 1 && p2 <= 12) {
        pushDay(cand.colIdx, p1, p2, false);
        continue;
      }
      continue;
    }

    // Case D: DD-MMM or MMM-DD string (e.g. "01-Apr", "Apr 01")
    const dMonMatch = str.match(/^(\d{1,2})[\s\-\/]([A-Za-z]{3,9})(?:[\s\-\/]\d{2,4})?$/);
    if (dMonMatch) {
      const d = parseInt(dMonMatch[1], 10);
      const m = MONTH_NAME_MAP[dMonMatch[2].toLowerCase()];
      if (m && d >= 1 && d <= 31) {
        pushDay(cand.colIdx, d, m, false);
        continue;
      }
    }
    const monDMatch = str.match(/^([A-Za-z]{3,9})[\s\-\/](\d{1,2})(?:[\s\-\/]\d{2,4})?$/);
    if (monDMatch) {
      const m = MONTH_NAME_MAP[monDMatch[1].toLowerCase()];
      const d = parseInt(monDMatch[2], 10);
      if (m && d >= 1 && d <= 31) {
        pushDay(cand.colIdx, d, m, false);
        continue;
      }
    }

    // Case E: Plain day integer 1..31 (only after account/name columns)
    if (cand.colIdx > 1 && /^\d{1,2}$/.test(str)) {
      const num = parseInt(str, 10);
      if (num >= 1 && num <= daysInEffectiveMonth) {
        pushDay(cand.colIdx, num, effectiveMonth, false);
      }
    }
  }

  dayColMap.sort((a, b) => a.dateStr.localeCompare(b.dateStr));

  const hasDays1To12 = dayColMap.some(c => c.day >= 1 && c.day <= 12);
  const hasDays13Plus = dayColMap.some(c => c.day >= 13);
  const missingStartDays1To12 = !hasDays1To12 && hasDays13Plus;

  return {
    cbsAccColIdx,
    accColIdx,
    schemeColIdx,
    nameColIdx,
    agentColIdx,
    totalColIdx,
    detectedMonth,
    detectedYear,
    effectiveMonth,
    effectiveYear,
    dayColMap,
    swapCorrectedCount,
    missingStartDays1To12,
    daysInEffectiveMonth
  };
}
