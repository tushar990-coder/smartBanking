import React, { useState, useEffect, useRef, forwardRef, useImperativeHandle, useCallback } from 'react';
import ReactDOM from 'react-dom';
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react';
import { getStoredAuthUser } from '../../utils/authStorage';

export interface CbsDateInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'defaultValue'> {
  value?: string | number | readonly string[];
  defaultValue?: string | number | readonly string[];
  /** When true, manually typed dates outside min/max still propagate via onChange so parent forms can display explicit validation errors instead of retaining a stale date. */
  emitOutOfBounds?: boolean;
  /** When true (used across Reports), caps selectable & visible calendar dates at real current calendar Today (blocks tomorrow & future dates while allowing any date after a back-dated Login Date up to Today). */
  maxToday?: boolean;
}

const MARATHI_DIGIT_REGEX = /[०-९]/g;
const toEnglishDigits = (val: string): string =>
  val.replace(MARATHI_DIGIT_REGEX, (d) => String.fromCharCode(d.charCodeAt(0) - 0x0966 + 48));

export const getLocalTodayIso = (): string => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const MONTH_OPTIONS = [
  { index: 0, label: 'जानेवारी (Jan)' },
  { index: 1, label: 'फेब्रुवारी (Feb)' },
  { index: 2, label: 'मार्च (Mar)' },
  { index: 3, label: 'एप्रिल (Apr)' },
  { index: 4, label: 'मे (May)' },
  { index: 5, label: 'जून (Jun)' },
  { index: 6, label: 'जुलै (Jul)' },
  { index: 7, label: 'ऑगस्ट (Aug)' },
  { index: 8, label: 'सप्टेंबर (Sep)' },
  { index: 9, label: 'ऑक्टोबर (Oct)' },
  { index: 10, label: 'नोव्हेंबर (Nov)' },
  { index: 11, label: 'डिसेंबर (Dec)' }
];

const WEEKDAY_HEADERS = ['रवि', 'सोम', 'मंगळ', 'बुध', 'गुरु', 'शुक्र', 'शनि'];

/** Convert ISO YYYY-MM-DD (or ISO timestamp) -> DD/MM/YYYY display string */
export const isoToDdMmYyyy = (raw?: string | number | readonly string[] | null): string => {
  if (raw === null || raw === undefined) return '';
  const str = String(raw).trim();
  if (!str) return '';

  const isoMatch = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    return `${d.padStart(2, '0')}/${m.padStart(2, '0')}/${y}`;
  }

  const dmyMatch = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (dmyMatch) {
    const [, d, m, y] = dmyMatch;
    return `${d.padStart(2, '0')}/${m.padStart(2, '0')}/${y}`;
  }

  return '';
};

/** Extract strict YYYY-MM-DD */
const normalizeIsoDate = (raw?: string | number | readonly string[] | null): string => {
  if (raw === null || raw === undefined) return '';
  const str = String(raw).trim();
  if (!str) return '';

  const isoMatch = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
  }

  const dmyMatch = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (dmyMatch) {
    return `${dmyMatch[3]}-${dmyMatch[2].padStart(2, '0')}-${dmyMatch[1].padStart(2, '0')}`;
  }

  return '';
};

/** Validate DD/MM/YYYY and return YYYY-MM-DD if real calendar date, else null */
export const parseDdMmYyyyToIso = (input: string): string | null => {
  const clean = toEnglishDigits(input).trim();
  const match = clean.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})$/);
  if (!match) return null;

  const day = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const year = parseInt(match[3], 10);

  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  // Verify actual calendar validity (e.g., reject 31/02/2026)
  const dt = new Date(year, month - 1, day);
  if (dt.getFullYear() !== year || dt.getMonth() !== month - 1 || dt.getDate() !== day) {
    return null;
  }

  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
};

/** Auto-format raw typing into DD/MM/YYYY mask */
const formatTypingMask = (raw: string, prevDisplay: string): string => {
  const clean = toEnglishDigits(raw);

  // Allow user to backspace over slashes naturally
  if (clean.length < prevDisplay.length) {
    return clean.replace(/[^0-9/]/g, '').slice(0, 10);
  }

  // If user typed a slash manually after 1 digit (e.g. "5/" -> "05/")
  if (/^\d\/$/.test(clean)) {
    return `0${clean}`;
  }
  if (/^\d{2}\/\d\/$/.test(clean)) {
    return `${clean.slice(0, 3)}0${clean.slice(3)}`;
  }

  const digits = clean.replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 2) {
    return digits.length === 2 && !prevDisplay.endsWith('/') ? `${digits}/` : digits;
  }
  if (digits.length <= 4) {
    const mm = digits.slice(2);
    return mm.length === 2 ? `${digits.slice(0, 2)}/${mm}/` : `${digits.slice(0, 2)}/${mm}`;
  }
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
};

/** Partition Tailwind classes so layout/width applies to wrapper and visuals apply to inner input */
const WRAPPER_CLASS_PATTERN =
  /^(?:(?:sm|md|lg|xl|2xl):)?(?:w-|min-w-|max-w-|flex-1|flex-auto|flex-none|grow|shrink|basis-|col-span-|self-|m-|mt-|mb-|ml-|mr-|mx-|my-)/;

const splitLayoutAndInputClasses = (className?: string): { wrapperCls: string; inputCls: string } => {
  if (!className) {
    return {
      wrapperCls: 'w-full',
      inputCls:
        'w-full border border-gray-300 rounded-sm px-2 py-1 text-xs bg-white text-gray-900 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary'
    };
  }

  const tokens = className.trim().split(/\s+/).filter(Boolean);
  const wrapperTokens: string[] = [];
  const inputTokens: string[] = [];
  let hasWidthToken = false;

  for (const token of tokens) {
    if (WRAPPER_CLASS_PATTERN.test(token)) {
      wrapperTokens.push(token);
      if (/^(?:(?:sm|md|lg|xl|2xl):)?(?:w-|flex-1)/.test(token)) {
        hasWidthToken = true;
      }
    } else {
      inputTokens.push(token);
    }
  }

  if (!hasWidthToken) {
    wrapperTokens.push('w-auto min-w-[126px]');
  }

  return {
    wrapperCls: wrapperTokens.join(' '),
    inputCls: inputTokens.join(' ')
  };
};

const formatYmd = (year: number, monthIndex: number, day: number): string =>
  `${String(year).padStart(4, '0')}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

const parseYearMonthDay = (iso: string): { year: number; month: number; day: number } | null => {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  return {
    year: parseInt(m[1], 10),
    month: parseInt(m[2], 10) - 1,
    day: parseInt(m[3], 10)
  };
};

/**
 * SmartBanking ERP Standard Date Input (Strictly DD/MM/YYYY)
 * - Displays & accepts keyboard input in DD/MM/YYYY regardless of Windows/Browser locale
 * - Provides custom Portal-mounted CBS Calendar Popover (📅 button or Alt+Down / F4)
 * - Supports maxToday to allow selecting any date up to current Today even when logged in at an earlier Business Date, while hiding/blocking tomorrow & future dates
 * - Emits standard ISO YYYY-MM-DD string in onChange(e) so 100% of existing forms & APIs work seamlessly
 */
const CbsDateInput = forwardRef<HTMLInputElement, CbsDateInputProps>(function CbsDateInput(
  {
    value,
    defaultValue,
    onChange,
    onBlur,
    onFocus,
    onKeyDown,
    name,
    id,
    className,
    disabled,
    readOnly,
    required,
    min,
    max,
    placeholder,
    style,
    title,
    tabIndex,
    emitOutOfBounds = false,
    maxToday = false,
    ...rest
  },
  forwardedRef
) {
  const isControlled = value !== undefined;
  const initialIso = normalizeIsoDate(isControlled ? value : defaultValue);

  const [displayText, setDisplayText] = useState<string>(() => isoToDdMmYyyy(initialIso));
  const [internalIso, setInternalIso] = useState<string>(initialIso);
  const [isInvalid, setIsInvalid] = useState<boolean>(false);
  const [isOpen, setIsOpen] = useState<boolean>(false);

  const wrapperRef = useRef<HTMLDivElement>(null);
  const textInputRef = useRef<HTMLInputElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const isFocusedRef = useRef<boolean>(false);

  useImperativeHandle(forwardedRef, () => textInputRef.current as HTMLInputElement);

  const todayIso = getLocalTodayIso();
  const explicitMinIso = min ? normalizeIsoDate(String(min)) : '';
  const explicitMaxIso = max ? normalizeIsoDate(String(max)) : '';
  const effectiveMinIso = explicitMinIso;
  const effectiveMaxIso = maxToday
    ? (explicitMaxIso && explicitMaxIso < todayIso ? explicitMaxIso : todayIso)
    : explicitMaxIso;

  const storedBizIso = normalizeIsoDate(getStoredAuthUser()?.businessDate);

  // Sync display when controlled value changes from outside
  useEffect(() => {
    if (isControlled) {
      const nextIso = normalizeIsoDate(value);
      setInternalIso(nextIso);
      if (!isFocusedRef.current || nextIso !== internalIso) {
        setDisplayText(isoToDdMmYyyy(nextIso));
        setIsInvalid(false);
      }
    }
  }, [value, isControlled]);

  const currentIso = isControlled ? normalizeIsoDate(value) : internalIso;

  const resolveInitialViewYearMonth = useCallback((): { year: number; month: number } => {
    let seedIso = currentIso || storedBizIso || todayIso;
    if (effectiveMaxIso && seedIso > effectiveMaxIso) seedIso = effectiveMaxIso;
    if (effectiveMinIso && seedIso < effectiveMinIso) seedIso = effectiveMinIso;
    const parsed = parseYearMonthDay(seedIso) || parseYearMonthDay(todayIso)!;
    return { year: parsed.year, month: parsed.month };
  }, [currentIso, storedBizIso, todayIso, effectiveMaxIso, effectiveMinIso]);

  const [viewYear, setViewYear] = useState<number>(() => resolveInitialViewYearMonth().year);
  const [viewMonth, setViewMonth] = useState<number>(() => resolveInitialViewYearMonth().month);
  const [popoverPos, setPopoverPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });

  const updatePopoverPosition = useCallback(() => {
    const el = wrapperRef.current;
    if (!el || typeof window === 'undefined') return;
    const rect = el.getBoundingClientRect();
    const popWidth = 252;
    const popHeight = 286;
    const spaceBelow = window.innerHeight - rect.bottom;
    const placeAbove = spaceBelow < popHeight && rect.top > popHeight;
    const top = placeAbove ? Math.max(8, rect.top - popHeight - 4) : rect.bottom + 4;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - popWidth - 8));
    setPopoverPos({ top, left });
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    updatePopoverPosition();

    const handleOutsideMouseDown = (evt: MouseEvent) => {
      const target = evt.target as Node | null;
      if (!target) return;
      if (wrapperRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      setIsOpen(false);
    };

    const handleKeyDownGlobal = (evt: KeyboardEvent) => {
      if (evt.key === 'Escape') {
        setIsOpen(false);
        textInputRef.current?.focus();
      }
    };

    const handleScrollOrResize = (evt: Event) => {
      if (popoverRef.current && evt.target instanceof Node && popoverRef.current.contains(evt.target)) {
        return;
      }
      updatePopoverPosition();
    };

    document.addEventListener('mousedown', handleOutsideMouseDown, true);
    document.addEventListener('keydown', handleKeyDownGlobal, true);
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);
    return () => {
      document.removeEventListener('mousedown', handleOutsideMouseDown, true);
      document.removeEventListener('keydown', handleKeyDownGlobal, true);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
    };
  }, [isOpen, updatePopoverPosition]);

  const emitChange = (nextIso: string, sourceEvent?: React.SyntheticEvent<HTMLElement>) => {
    if (!isControlled) {
      setInternalIso(nextIso);
    }
    if (!onChange) return;

    const baseEl = textInputRef.current;
    const proxyTarget = baseEl
      ? new Proxy(baseEl, {
          get(target, prop) {
            if (prop === 'value') return nextIso;
            if (prop === 'name') return name ?? target.name;
            if (prop === 'id') return id ?? target.id;
            if (prop === 'type') return 'date';
            const val = Reflect.get(target, prop, target);
            return typeof val === 'function' ? val.bind(target) : val;
          }
        })
      : ({
          value: nextIso,
          name: name ?? '',
          id: id ?? '',
          type: 'date'
        } as unknown as HTMLInputElement);

    const syntheticEvent = {
      ...(sourceEvent || {}),
      target: proxyTarget,
      currentTarget: proxyTarget,
      type: 'change',
      bubbles: true,
      preventDefault: () => sourceEvent?.preventDefault?.(),
      stopPropagation: () => sourceEvent?.stopPropagation?.(),
      persist: () => {}
    } as unknown as React.ChangeEvent<HTMLInputElement>;

    onChange(syntheticEvent);
  };

  const isWithinBounds = (iso: string): boolean => {
    if (effectiveMinIso && iso < effectiveMinIso) return false;
    if (effectiveMaxIso && iso > effectiveMaxIso) return false;
    return true;
  };

  const handleTextChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (disabled || readOnly) return;

    const raw = e.target.value;
    const masked = formatTypingMask(raw, displayText);
    setDisplayText(masked);

    if (!masked.trim()) {
      setIsInvalid(false);
      emitChange('', e);
      return;
    }

    if (masked.length === 10) {
      const parsedIso = parseDdMmYyyyToIso(masked);
      if (parsedIso) {
        const within = isWithinBounds(parsedIso);
        setIsInvalid(!within);
        if (within || emitOutOfBounds) {
          emitChange(parsedIso, e);
        }
      } else {
        setIsInvalid(true);
      }
    } else {
      setIsInvalid(false);
    }
  };

  const handleTextFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    isFocusedRef.current = true;
    onFocus?.(e);
  };

  const handleTextBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    isFocusedRef.current = false;
    const trimmed = displayText.trim();

    if (!trimmed) {
      setIsInvalid(false);
      if (currentIso) {
        emitChange('', e);
      }
    } else {
      const parsedIso = parseDdMmYyyyToIso(trimmed);
      if (parsedIso && (emitOutOfBounds || isWithinBounds(parsedIso))) {
        const within = isWithinBounds(parsedIso);
        setDisplayText(isoToDdMmYyyy(parsedIso));
        setIsInvalid(!within);
        if (parsedIso !== currentIso) {
          emitChange(parsedIso, e);
        }
      } else {
        // Revert invalid or out-of-bounds future input cleanly to the last valid date
        setDisplayText(isoToDdMmYyyy(currentIso));
        setIsInvalid(false);
      }
    }

    onBlur?.(e);
  };

  const toggleCalendarPopover = () => {
    if (disabled || readOnly) return;
    if (!isOpen) {
      const init = resolveInitialViewYearMonth();
      setViewYear(init.year);
      setViewMonth(init.month);
      updatePopoverPosition();
      setIsOpen(true);
    } else {
      setIsOpen(false);
    }
  };

  const handleTextKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if ((e.altKey && e.key === 'ArrowDown') || e.key === 'F4') {
      e.preventDefault();
      if (!isOpen) toggleCalendarPopover();
      return;
    }
    if (e.key === 'Escape' && isOpen) {
      e.preventDefault();
      setIsOpen(false);
      return;
    }
    onKeyDown?.(e);
  };

  const handleSelectIsoDate = (pickedIso: string, e: React.MouseEvent<HTMLButtonElement>) => {
    if (disabled || readOnly) return;
    if (pickedIso && !isWithinBounds(pickedIso)) return;
    setDisplayText(isoToDdMmYyyy(pickedIso));
    setIsInvalid(false);
    setIsOpen(false);
    emitChange(pickedIso, e);
  };

  const minParsed = effectiveMinIso ? parseYearMonthDay(effectiveMinIso) : null;
  const maxParsed = effectiveMaxIso ? parseYearMonthDay(effectiveMaxIso) : null;

  const minAllowedYear = minParsed ? minParsed.year : 1940;
  const maxAllowedYear = maxParsed ? maxParsed.year : 2099;

  const yearList: number[] = [];
  const startYr = Math.min(minAllowedYear, viewYear);
  const endYr = maxParsed ? maxAllowedYear : Math.max(maxAllowedYear, viewYear);
  for (let y = startYr; y <= endYr; y++) {
    if (minParsed && y < minParsed.year) continue;
    if (maxParsed && y > maxParsed.year) continue;
    yearList.push(y);
  }

  const visibleMonths = MONTH_OPTIONS.filter((m) => {
    if (minParsed && viewYear === minParsed.year && m.index < minParsed.month) return false;
    if (maxParsed && viewYear === maxParsed.year && m.index > maxParsed.month) return false;
    return true;
  });

  const canGoPrevMonth =
    !minParsed || viewYear > minParsed.year || (viewYear === minParsed.year && viewMonth > minParsed.month);
  const canGoNextMonth =
    !maxParsed || viewYear < maxParsed.year || (viewYear === maxParsed.year && viewMonth < maxParsed.month);

  const stepMonth = (delta: number) => {
    let nextM = viewMonth + delta;
    let nextY = viewYear;
    if (nextM < 0) {
      nextM = 11;
      nextY -= 1;
    } else if (nextM > 11) {
      nextM = 0;
      nextY += 1;
    }
    if (minParsed && (nextY < minParsed.year || (nextY === minParsed.year && nextM < minParsed.month))) return;
    if (maxParsed && (nextY > maxParsed.year || (nextY === maxParsed.year && nextM > maxParsed.month))) return;
    setViewYear(nextY);
    setViewMonth(nextM);
  };

  const handleYearSelect = (nextYear: number) => {
    let nextMonth = viewMonth;
    if (minParsed && nextYear === minParsed.year && nextMonth < minParsed.month) {
      nextMonth = minParsed.month;
    }
    if (maxParsed && nextYear === maxParsed.year && nextMonth > maxParsed.month) {
      nextMonth = maxParsed.month;
    }
    setViewYear(nextYear);
    setViewMonth(nextMonth);
  };

  const renderCalendarCells = () => {
    const firstWeekday = new Date(viewYear, viewMonth, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const prevMonthDays = new Date(viewYear, viewMonth, 0).getDate();

    const cells: React.ReactNode[] = [];

    // Leading days from previous month
    const prevY = viewMonth === 0 ? viewYear - 1 : viewYear;
    const prevM = viewMonth === 0 ? 11 : viewMonth - 1;
    for (let i = firstWeekday - 1; i >= 0; i--) {
      const d = prevMonthDays - i;
      const cellIso = formatYmd(prevY, prevM, d);
      const outOfBounds = !isWithinBounds(cellIso);
      if (outOfBounds) {
        cells.push(<div key={`prev-${d}`} className="h-7 w-8" aria-hidden="true" />);
      } else {
        cells.push(
          <button
            key={`prev-${d}`}
            type="button"
            onClick={(e) => handleSelectIsoDate(cellIso, e)}
            className="h-7 w-8 rounded text-[11px] font-mono text-slate-400 hover:bg-amber-100/80 hover:text-[#5A1A14] transition-colors cursor-pointer"
            title={isoToDdMmYyyy(cellIso)}
          >
            {d}
          </button>
        );
      }
    }

    // Current month days (strictly hide dates > effectiveMaxIso when maxToday or max is active so tomorrow/future dates never appear!)
    for (let d = 1; d <= daysInMonth; d++) {
      const cellIso = formatYmd(viewYear, viewMonth, d);
      const isAfterMax = Boolean(effectiveMaxIso && cellIso > effectiveMaxIso);
      const isBeforeMin = Boolean(effectiveMinIso && cellIso < effectiveMinIso);

      if (isAfterMax) {
        cells.push(<div key={`cur-${d}`} className="h-7 w-8" aria-hidden="true" />);
        continue;
      }

      if (isBeforeMin) {
        cells.push(
          <span
            key={`cur-${d}`}
            aria-disabled="true"
            className="h-7 w-8 flex items-center justify-center rounded text-[11px] font-mono text-slate-300 cursor-not-allowed select-none"
          >
            {d}
          </span>
        );
        continue;
      }

      const isSelected = cellIso === currentIso;
      const isToday = cellIso === todayIso;
      const isLoginBizDate = Boolean(storedBizIso && cellIso === storedBizIso);

      let btnCls =
        'h-7 w-8 rounded text-[11px] font-mono font-semibold transition-colors cursor-pointer flex items-center justify-center ';
      if (isSelected) {
        btnCls += 'bg-[#7C2418] text-white font-bold shadow-xs ring-1 ring-[#D97706]';
      } else if (isToday) {
        btnCls += 'bg-emerald-50 text-emerald-800 border border-emerald-400 font-bold hover:bg-emerald-100';
      } else if (isLoginBizDate) {
        btnCls += 'bg-amber-50 text-[#9A3412] border border-amber-300 font-bold hover:bg-amber-100';
      } else {
        btnCls += 'text-slate-800 hover:bg-amber-100/90 hover:text-[#5A1A14]';
      }

      cells.push(
        <button
          key={`cur-${d}`}
          type="button"
          onClick={(e) => handleSelectIsoDate(cellIso, e)}
          className={btnCls}
          title={
            isToday
              ? `आजची तारीख: ${isoToDdMmYyyy(cellIso)}`
              : isLoginBizDate
              ? `लॉगिन तारीख: ${isoToDdMmYyyy(cellIso)}`
              : isoToDdMmYyyy(cellIso)
          }
        >
          {d}
        </button>
      );
    }

    // Trailing days from next month (ONLY shown & clickable if <= effectiveMaxIso)
    const remainder = cells.length % 7;
    if (remainder !== 0) {
      const trailingCount = 7 - remainder;
      const nextY = viewMonth === 11 ? viewYear + 1 : viewYear;
      const nextM = viewMonth === 11 ? 0 : viewMonth + 1;
      for (let d = 1; d <= trailingCount; d++) {
        const cellIso = formatYmd(nextY, nextM, d);
        if (!isWithinBounds(cellIso)) {
          cells.push(<div key={`next-${d}`} className="h-7 w-8" aria-hidden="true" />);
        } else {
          cells.push(
            <button
              key={`next-${d}`}
              type="button"
              onClick={(e) => handleSelectIsoDate(cellIso, e)}
              className="h-7 w-8 rounded text-[11px] font-mono text-slate-400 hover:bg-amber-100/80 hover:text-[#5A1A14] transition-colors cursor-pointer"
              title={isoToDdMmYyyy(cellIso)}
            >
              {d}
            </button>
          );
        }
      }
    }

    return cells;
  };

  const { wrapperCls, inputCls } = splitLayoutAndInputClasses(className);
  const isLocked = Boolean(disabled || readOnly);
  const canPickToday = isWithinBounds(todayIso);
  const canPickLoginBizDate = Boolean(storedBizIso && storedBizIso !== todayIso && isWithinBounds(storedBizIso));

  const calendarPopover =
    isOpen && !isLocked && typeof document !== 'undefined'
      ? ReactDOM.createPortal(
          <div
            ref={popoverRef}
            style={{ top: `${popoverPos.top}px`, left: `${popoverPos.left}px`, width: '252px' }}
            className="fixed z-[9999] bg-[#FFFDF9] border border-amber-300/90 rounded-lg shadow-[0_14px_34px_rgba(74,20,16,0.22)] p-2 select-none font-sans no-print"
            onMouseDown={(e) => e.stopPropagation()}
          >
            {/* Header: Prev Month + Month Dropdown + Year Dropdown + Next Month */}
            <div className="flex items-center justify-between gap-1 pb-1.5 mb-1.5 border-b border-amber-200/80">
              <button
                type="button"
                disabled={!canGoPrevMonth}
                onClick={() => stepMonth(-1)}
                title="मागील महिना"
                className={`p-1 rounded border border-amber-200/80 transition-colors ${
                  canGoPrevMonth
                    ? 'bg-white text-[#5A1A14] hover:bg-amber-100 cursor-pointer'
                    : 'bg-slate-100 text-slate-300 cursor-not-allowed'
                }`}
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>

              <select
                value={viewMonth}
                onChange={(e) => setViewMonth(Number(e.target.value))}
                className="h-6 px-1 text-[11px] font-bold text-[#4A1410] bg-white border border-amber-200 rounded focus:outline-none focus:border-[#9A3412] flex-1 min-w-0 cursor-pointer"
              >
                {visibleMonths.map((m) => (
                  <option key={m.index} value={m.index}>
                    {m.label}
                  </option>
                ))}
              </select>

              <select
                value={viewYear}
                onChange={(e) => handleYearSelect(Number(e.target.value))}
                className="h-6 px-1 text-[11px] font-mono font-bold text-[#4A1410] bg-white border border-amber-200 rounded focus:outline-none focus:border-[#9A3412] w-[62px] cursor-pointer"
              >
                {yearList.map((yr) => (
                  <option key={yr} value={yr}>
                    {yr}
                  </option>
                ))}
              </select>

              <button
                type="button"
                disabled={!canGoNextMonth}
                onClick={() => stepMonth(1)}
                title="पुढील महिना"
                className={`p-1 rounded border border-amber-200/80 transition-colors ${
                  canGoNextMonth
                    ? 'bg-white text-[#5A1A14] hover:bg-amber-100 cursor-pointer'
                    : 'bg-slate-100 text-slate-300 cursor-not-allowed'
                }`}
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Weekday Header */}
            <div className="grid grid-cols-7 gap-0.5 mb-1 text-center">
              {WEEKDAY_HEADERS.map((wd, idx) => (
                <div
                  key={wd}
                  className={`text-[10px] font-bold ${idx === 0 ? 'text-rose-600' : 'text-[#6E493C]'}`}
                >
                  {wd}
                </div>
              ))}
            </div>

            {/* 7-Column Days Grid */}
            <div className="grid grid-cols-7 gap-0.5 justify-items-center">{renderCalendarCells()}</div>

            {/* Quick Action Footer */}
            <div className="flex items-center justify-between gap-1 pt-1.5 mt-1.5 border-t border-amber-200/80 text-[10.5px]">
              {!required ? (
                <button
                  type="button"
                  onClick={(e) => handleSelectIsoDate('', e)}
                  className="px-1.5 py-0.5 rounded text-slate-600 hover:text-rose-700 hover:bg-rose-50 font-semibold cursor-pointer transition-colors"
                >
                  साफ करा
                </button>
              ) : (
                <span />
              )}

              <div className="flex items-center gap-1">
                {canPickLoginBizDate && (
                  <button
                    type="button"
                    onClick={(e) => handleSelectIsoDate(storedBizIso, e)}
                    title={`लॉगिन कामकाज तारीख: ${isoToDdMmYyyy(storedBizIso)}`}
                    className="px-1.5 py-0.5 rounded bg-amber-50 hover:bg-amber-100 text-[#9A3412] border border-amber-300 font-bold cursor-pointer transition-colors"
                  >
                    लॉगिन ({isoToDdMmYyyy(storedBizIso).slice(0, 5)})
                  </button>
                )}
                {canPickToday && (
                  <button
                    type="button"
                    onClick={(e) => handleSelectIsoDate(todayIso, e)}
                    title={`आजची तारीख: ${isoToDdMmYyyy(todayIso)}`}
                    className="px-1.5 py-0.5 rounded bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold cursor-pointer transition-colors"
                  >
                    आज ({isoToDdMmYyyy(todayIso).slice(0, 5)})
                  </button>
                )}
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <div ref={wrapperRef} className={`relative inline-flex items-center ${wrapperCls}`} style={style}>
      <input
        {...rest}
        ref={textInputRef}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        name={name}
        id={id}
        value={displayText}
        onChange={handleTextChange}
        onFocus={handleTextFocus}
        onBlur={handleTextBlur}
        onKeyDown={handleTextKeyDown}
        placeholder={placeholder || 'dd/mm/yyyy'}
        disabled={disabled}
        readOnly={readOnly}
        required={required}
        maxLength={10}
        tabIndex={tabIndex}
        title={
          isInvalid && effectiveMaxIso
            ? `कमाल वैध तारीख: ${isoToDdMmYyyy(effectiveMaxIso)}`
            : title || 'तारीख फॉरमॅट: DD/MM/YYYY (उदा. 16/12/2026)'
        }
        className={`${inputCls} w-full pr-7 font-mono tracking-tight ${
          isInvalid ? '!border-rose-500 !ring-1 !ring-rose-400 !bg-rose-50/40' : ''
        }`}
      />

      {/* Calendar Picker Trigger Button */}
      <button
        type="button"
        tabIndex={-1}
        disabled={isLocked}
        onClick={toggleCalendarPopover}
        title={isLocked ? undefined : 'कॅलेंडरमधून तारीख निवडा (DD/MM/YYYY)'}
        className={`absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 rounded transition-colors ${
          isLocked
            ? 'text-slate-400 cursor-not-allowed opacity-50'
            : isOpen
            ? 'text-[#5A1A14] bg-amber-200/80 cursor-pointer'
            : 'text-[#9A3412]/80 hover:text-[#5A1A14] hover:bg-amber-100/80 cursor-pointer'
        }`}
      >
        <Calendar className="w-3.5 h-3.5" />
      </button>

      {calendarPopover}
    </div>
  );
});

export default CbsDateInput;
