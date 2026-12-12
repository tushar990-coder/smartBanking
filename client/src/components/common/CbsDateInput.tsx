import React, { useState, useEffect, useRef, forwardRef, useImperativeHandle } from 'react';
import { Calendar } from 'lucide-react';

export interface CbsDateInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'defaultValue'> {
  value?: string | number | readonly string[];
  defaultValue?: string | number | readonly string[];
  /** When true, manually typed dates outside min/max still propagate via onChange so parent forms can display explicit validation errors instead of retaining a stale date. */
  emitOutOfBounds?: boolean;
}

const MARATHI_DIGIT_REGEX = /[०-९]/g;
const toEnglishDigits = (val: string): string =>
  val.replace(MARATHI_DIGIT_REGEX, (d) => String.fromCharCode(d.charCodeAt(0) - 0x0966 + 48));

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

/** Extract strict YYYY-MM-DD for the hidden native picker */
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

/**
 * SmartBanking ERP Standard Date Input (Strictly DD/MM/YYYY)
 * - Displays & accepts keyboard input in DD/MM/YYYY regardless of Windows/Browser locale
 * - Provides integrated native calendar picker popup (📅 button or Alt+Down / F4)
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
    ...rest
  },
  forwardedRef
) {
  const isControlled = value !== undefined;
  const initialIso = normalizeIsoDate(isControlled ? value : defaultValue);

  const [displayText, setDisplayText] = useState<string>(() => isoToDdMmYyyy(initialIso));
  const [internalIso, setInternalIso] = useState<string>(initialIso);
  const [isInvalid, setIsInvalid] = useState<boolean>(false);

  const textInputRef = useRef<HTMLInputElement>(null);
  const nativePickerRef = useRef<HTMLInputElement>(null);
  const isFocusedRef = useRef<boolean>(false);

  useImperativeHandle(forwardedRef, () => textInputRef.current as HTMLInputElement);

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

  const emitChange = (nextIso: string, sourceEvent?: React.SyntheticEvent<HTMLInputElement>) => {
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
    const minIso = min ? normalizeIsoDate(String(min)) : '';
    const maxIso = max ? normalizeIsoDate(String(max)) : '';
    if (minIso && iso < minIso) return false;
    if (maxIso && iso > maxIso) return false;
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
        // Revert invalid/partial input cleanly to the last valid date
        setDisplayText(isoToDdMmYyyy(currentIso));
        setIsInvalid(false);
      }
    }

    onBlur?.(e);
  };

  const openNativePicker = () => {
    if (disabled || readOnly) return;
    const picker = nativePickerRef.current;
    if (!picker) return;
    try {
      if (typeof (picker as any).showPicker === 'function') {
        (picker as any).showPicker();
      } else {
        picker.focus();
        picker.click();
      }
    } catch {
      picker.focus();
      picker.click();
    }
  };

  const handleTextKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if ((e.altKey && e.key === 'ArrowDown') || e.key === 'F4') {
      e.preventDefault();
      openNativePicker();
      return;
    }
    onKeyDown?.(e);
  };

  const handleNativePickerChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (disabled || readOnly) return;
    const pickedIso = normalizeIsoDate(e.target.value);
    setDisplayText(isoToDdMmYyyy(pickedIso));
    setIsInvalid(false);
    emitChange(pickedIso, e);
  };

  const { wrapperCls, inputCls } = splitLayoutAndInputClasses(className);
  const isLocked = Boolean(disabled || readOnly);

  return (
    <div className={`relative inline-flex items-center ${wrapperCls}`} style={style}>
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
        title={title || 'तारीख फॉरमॅट: DD/MM/YYYY (उदा. 02/12/2026)'}
        className={`${inputCls} w-full pr-7 font-mono tracking-tight ${
          isInvalid ? '!border-rose-500 !ring-1 !ring-rose-400 !bg-rose-50/40' : ''
        }`}
      />

      {/* Hidden native date picker anchored inside wrapper for seamless calendar popup */}
      {!isLocked && (
        <input
          ref={nativePickerRef}
          type="date"
          tabIndex={-1}
          aria-hidden="true"
          value={currentIso}
          min={min}
          max={max}
          onChange={handleNativePickerChange}
          className="absolute right-0 top-0 bottom-0 w-7 opacity-0 pointer-events-none"
        />
      )}

      {/* Calendar Picker Trigger Button */}
      <button
        type="button"
        tabIndex={-1}
        disabled={isLocked}
        onClick={openNativePicker}
        title={isLocked ? undefined : 'कॅलेंडरमधून तारीख निवडा (DD/MM/YYYY)'}
        className={`absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 rounded transition-colors ${
          isLocked
            ? 'text-slate-400 cursor-not-allowed opacity-50'
            : 'text-[#9A3412]/80 hover:text-[#5A1A14] hover:bg-amber-100/80 cursor-pointer'
        }`}
      >
        <Calendar className="w-3.5 h-3.5" />
      </button>
    </div>
  );
});

export default CbsDateInput;
