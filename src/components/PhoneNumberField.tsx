import { useEffect, useId, useState } from 'react';
import { AlertCircle, CheckCircle2 } from 'lucide-react';
import { useLocale } from '../lib/LocaleContext';
import {
  DIAL_COUNTRY_OPTIONS,
  detectCountryFromInternationalInput,
  getCountryDialMeta,
  validatePhoneInput,
  type PhoneValidationResult,
} from '../lib/phoneNumber';

interface PhoneNumberFieldProps {
  id?: string;
  label: string;
  value: string;
  onChange: (rawValue: string, validation: PhoneValidationResult) => void;
  allowHandle?: boolean;
  required?: boolean;
  disabled?: boolean;
  forceShowValidation?: boolean;
  hint?: string;
  compact?: boolean;
}

/**
 * Region-aware mobile input:
 * - Automatically defaults country calling code (+91, +1, +44, etc.) from user's region/currency.
 * - Auto-detects pasted full international numbers (+44...) and switches dial code cleanly.
 * - Displays live field-level validation feedback so users enter guaranteed-valid numbers first try.
 */
export function PhoneNumberField({
  id,
  label,
  value,
  onChange,
  allowHandle = false,
  required = false,
  disabled = false,
  forceShowValidation = false,
  hint,
  compact = false,
}: PhoneNumberFieldProps) {
  const autoId = useId();
  const inputId = id || autoId;
  const countrySelectId = `${inputId}-country`;
  const errorId = `${inputId}-validation`;

  const { dialCountry } = useLocale();
  const [selectedCountry, setSelectedCountry] = useState<string>(dialCountry.countryCode);
  const [countryLockedByUser, setCountryLockedByUser] = useState(false);
  const [touched, setTouched] = useState(false);

  // Clear blur-touched error immediately when a parent form resets the field to empty
  useEffect(() => {
    if (value === '' && !forceShowValidation) {
      setTouched(false);
    }
  }, [value, forceShowValidation]);

  // Sync country dial code smoothly whenever the user changes region/currency unless explicitly overridden
  useEffect(() => {
    if (!countryLockedByUser) {
      setSelectedCountry(dialCountry.countryCode);
      const nextValidation = validatePhoneInput(value, dialCountry.countryCode, {
        allowHandle,
        required,
      });
      if (value.trim()) {
        onChange(value, nextValidation);
      }
    }
  }, [dialCountry.countryCode, countryLockedByUser]); // eslint-disable-line react-hooks/exhaustive-deps

  const activeMeta = getCountryDialMeta(selectedCountry);
  const validation = validatePhoneInput(value, activeMeta.countryCode, {
    allowHandle,
    required,
  });

  const showError = Boolean((touched || forceShowValidation) && validation.error);
  const showValid = Boolean(!validation.isEmpty && validation.valid);

  function handleCountryChange(nextCode: string) {
    setCountryLockedByUser(true);
    setSelectedCountry(nextCode);
    const nextVal = validatePhoneInput(value, nextCode, { allowHandle, required });
    onChange(value, nextVal);
  }

  function handleInputChange(raw: string) {
    const detected = detectCountryFromInternationalInput(raw, activeMeta.countryCode);
    let nextCountry = activeMeta.countryCode;
    let cleanedInput = raw;
    if (detected) {
      nextCountry = detected.country.countryCode;
      cleanedInput = detected.nationalInput;
      if (nextCountry !== activeMeta.countryCode) {
        setCountryLockedByUser(true);
        setSelectedCountry(nextCountry);
      }
    }
    const nextVal = validatePhoneInput(cleanedInput, nextCountry, { allowHandle, required });
    onChange(cleanedInput, nextVal);
  }

  const pyClass = compact ? 'py-1.5' : 'py-2';

  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={inputId} className="block text-xs font-medium text-slate-700">
          {label}
        </label>
        <span className="text-[11px] font-medium text-slate-500 whitespace-nowrap">
          {activeMeta.flag} +{activeMeta.dialCode} default
        </span>
      </div>

      <div
        className={`mt-1 flex items-stretch rounded-lg border bg-white transition-colors focus-within:ring-2 ${
          showError
            ? 'border-red-400 focus-within:border-red-600 focus-within:ring-red-500/15'
            : showValid
              ? 'border-emerald-500 focus-within:border-emerald-600 focus-within:ring-emerald-600/15'
              : 'border-slate-300 focus-within:border-emerald-600 focus-within:ring-emerald-600/15'
        } ${disabled ? 'bg-slate-100 opacity-75' : ''}`}
      >
        <label htmlFor={countrySelectId} className="sr-only">
          Country calling code
        </label>
        <select
          id={countrySelectId}
          disabled={disabled}
          value={activeMeta.countryCode}
          onChange={(e) => handleCountryChange(e.target.value)}
          className={`min-h-[44px] sm:min-h-0 rounded-l-lg border-r border-slate-200 bg-slate-50 px-2 sm:px-2.5 ${pyClass} font-mono text-base sm:text-xs font-semibold text-slate-800 focus:outline-none cursor-pointer shrink-0 max-w-[122px] sm:max-w-none`}
        >
          {DIAL_COUNTRY_OPTIONS.map((opt) => (
            <option key={opt.countryCode} value={opt.countryCode}>
              {opt.flag} +{opt.dialCode} ({opt.countryCode})
            </option>
          ))}
        </select>

        <input
          id={inputId}
          type={allowHandle ? 'text' : 'tel'}
          inputMode={allowHandle ? 'text' : 'tel'}
          autoComplete="tel-national"
          disabled={disabled}
          required={required}
          aria-invalid={showError}
          aria-describedby={errorId}
          value={value}
          onChange={(e) => handleInputChange(e.target.value)}
          onBlur={() => setTouched(true)}
          placeholder={
            allowHandle
              ? `${activeMeta.exampleNational} or @handle`
              : activeMeta.exampleNational
          }
          className={`w-full min-w-0 min-h-[44px] sm:min-h-0 rounded-r-lg bg-transparent px-3 ${pyClass} font-mono text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none`}
        />
      </div>

      <div id={errorId} className="mt-1 flex items-center gap-1.5 text-[11px] leading-snug">
        {showError ? (
          <span className="inline-flex items-center gap-1 font-medium text-red-700" role="alert">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{validation.error}</span>
          </span>
        ) : showValid ? (
          <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              {validation.isHandle
                ? `Valid chat handle · ${validation.e164}`
                : `Valid WhatsApp number · ${validation.e164}`}
            </span>
          </span>
        ) : (
          <span className="text-slate-500">
            {hint || validation.helperText}
          </span>
        )}
      </div>
    </div>
  );
}
