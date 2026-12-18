import { COUNTRY_PROFILES, type SupportedCurrencyCode } from './geoCurrency';

export interface CountryDialMeta {
  countryCode: string;
  countryName: string;
  dialCode: string; // digits without '+', e.g. '91', '1', '44'
  flag: string;
  minNationalDigits: number;
  maxNationalDigits: number;
  exampleNational: string;
  sampleE164: string;
}

export const COUNTRY_DIAL_CATALOG: Record<string, CountryDialMeta> = {
  IN: {
    countryCode: 'IN',
    countryName: 'India',
    dialCode: '91',
    flag: '🇮🇳',
    minNationalDigits: 10,
    maxNationalDigits: 10,
    exampleNational: '98765 43210',
    sampleE164: '+919876543210',
  },
  US: {
    countryCode: 'US',
    countryName: 'United States',
    dialCode: '1',
    flag: '🇺🇸',
    minNationalDigits: 10,
    maxNationalDigits: 10,
    exampleNational: '415 555 0133',
    sampleE164: '+14155550133',
  },
  CA: {
    countryCode: 'CA',
    countryName: 'Canada',
    dialCode: '1',
    flag: '🇨🇦',
    minNationalDigits: 10,
    maxNationalDigits: 10,
    exampleNational: '416 555 0198',
    sampleE164: '+14165550198',
  },
  GB: {
    countryCode: 'GB',
    countryName: 'United Kingdom',
    dialCode: '44',
    flag: '🇬🇧',
    minNationalDigits: 10,
    maxNationalDigits: 10,
    exampleNational: '7700 900123',
    sampleE164: '+447700900123',
  },
  AE: {
    countryCode: 'AE',
    countryName: 'UAE',
    dialCode: '971',
    flag: '🇦🇪',
    minNationalDigits: 9,
    maxNationalDigits: 9,
    exampleNational: '50 123 4567',
    sampleE164: '+971501234567',
  },
  SA: {
    countryCode: 'SA',
    countryName: 'Saudi Arabia',
    dialCode: '966',
    flag: '🇸🇦',
    minNationalDigits: 9,
    maxNationalDigits: 9,
    exampleNational: '50 123 4567',
    sampleE164: '+966501234567',
  },
  SG: {
    countryCode: 'SG',
    countryName: 'Singapore',
    dialCode: '65',
    flag: '🇸🇬',
    minNationalDigits: 8,
    maxNationalDigits: 8,
    exampleNational: '8123 4567',
    sampleE164: '+6581234567',
  },
  AU: {
    countryCode: 'AU',
    countryName: 'Australia',
    dialCode: '61',
    flag: '🇦🇺',
    minNationalDigits: 9,
    maxNationalDigits: 9,
    exampleNational: '412 345 678',
    sampleE164: '+61412345678',
  },
  DE: {
    countryCode: 'DE',
    countryName: 'Germany',
    dialCode: '49',
    flag: '🇩🇪',
    minNationalDigits: 10,
    maxNationalDigits: 11,
    exampleNational: '151 23456789',
    sampleE164: '+4915123456789',
  },
  FR: {
    countryCode: 'FR',
    countryName: 'France',
    dialCode: '33',
    flag: '🇫🇷',
    minNationalDigits: 9,
    maxNationalDigits: 9,
    exampleNational: '6 12 34 56 78',
    sampleE164: '+33612345678',
  },
  ES: {
    countryCode: 'ES',
    countryName: 'Spain',
    dialCode: '34',
    flag: '🇪🇸',
    minNationalDigits: 9,
    maxNationalDigits: 9,
    exampleNational: '612 34 56 78',
    sampleE164: '+34612345678',
  },
  IT: {
    countryCode: 'IT',
    countryName: 'Italy',
    dialCode: '39',
    flag: '🇮🇹',
    minNationalDigits: 9,
    maxNationalDigits: 10,
    exampleNational: '312 345 6789',
    sampleE164: '+393123456789',
  },
  NL: {
    countryCode: 'NL',
    countryName: 'Netherlands',
    dialCode: '31',
    flag: '🇳🇱',
    minNationalDigits: 9,
    maxNationalDigits: 9,
    exampleNational: '6 12345678',
    sampleE164: '+31612345678',
  },
  JP: {
    countryCode: 'JP',
    countryName: 'Japan',
    dialCode: '81',
    flag: '🇯🇵',
    minNationalDigits: 10,
    maxNationalDigits: 10,
    exampleNational: '90 1234 5678',
    sampleE164: '+819012345678',
  },
  ID: {
    countryCode: 'ID',
    countryName: 'Indonesia',
    dialCode: '62',
    flag: '🇮🇩',
    minNationalDigits: 9,
    maxNationalDigits: 12,
    exampleNational: '812 3456 7890',
    sampleE164: '+6281234567890',
  },
  BR: {
    countryCode: 'BR',
    countryName: 'Brazil',
    dialCode: '55',
    flag: '🇧🇷',
    minNationalDigits: 10,
    maxNationalDigits: 11,
    exampleNational: '11 91234 5678',
    sampleE164: '+5511912345678',
  },
  MX: {
    countryCode: 'MX',
    countryName: 'Mexico',
    dialCode: '52',
    flag: '🇲🇽',
    minNationalDigits: 10,
    maxNationalDigits: 10,
    exampleNational: '55 1234 5678',
    sampleE164: '+525512345678',
  },
};

export const CURRENCY_PRIMARY_COUNTRY: Record<SupportedCurrencyCode, string> = {
  USD: 'US',
  INR: 'IN',
  EUR: 'DE',
  GBP: 'GB',
  AED: 'AE',
  SAR: 'SA',
  SGD: 'SG',
  JPY: 'JP',
  BRL: 'BR',
  MXN: 'MX',
  IDR: 'ID',
  CAD: 'CA',
  AUD: 'AU',
};

export const DIAL_COUNTRY_OPTIONS: CountryDialMeta[] = Object.values(COUNTRY_DIAL_CATALOG);

/**
 * Resolves the best default dialing country from the user's detected geo country and active currency.
 * If the user manually switches currency (e.g. USD -> INR), the phone dial code automatically
 * adapts to India (+91) without requiring an extra country picker click.
 */
export function resolveDefaultDialCountry(
  countryCode: string | null | undefined,
  currency: SupportedCurrencyCode
): CountryDialMeta {
  const upper = (countryCode || '').trim().toUpperCase();
  const profile = COUNTRY_PROFILES[upper];
  if (profile && profile.currencyCode === currency && COUNTRY_DIAL_CATALOG[upper]) {
    return COUNTRY_DIAL_CATALOG[upper];
  }
  const byCurrency = CURRENCY_PRIMARY_COUNTRY[currency] || 'US';
  return COUNTRY_DIAL_CATALOG[byCurrency] || COUNTRY_DIAL_CATALOG.US;
}

export function getCountryDialMeta(countryCode: string | null | undefined): CountryDialMeta {
  const upper = (countryCode || '').trim().toUpperCase();
  return COUNTRY_DIAL_CATALOG[upper] || COUNTRY_DIAL_CATALOG.US;
}

/**
 * Detects whether a pasted full international string starts with a known calling code.
 * Matches longest calling codes first (+971, +966 before +91, etc.).
 */
export function detectCountryFromInternationalInput(
  rawInput: string,
  preferredCountryCode: string
): { country: CountryDialMeta; nationalInput: string } | null {
  const trimmed = rawInput.trim();
  if (!trimmed.startsWith('+') && !trimmed.startsWith('00')) return null;

  const digits = trimmed.replace(/[^\d]/g, '').replace(/^00/, '');
  if (!digits) return null;

  const preferred = getCountryDialMeta(preferredCountryCode);
  if (digits.startsWith(preferred.dialCode) && digits.length > preferred.dialCode.length) {
    return {
      country: preferred,
      nationalInput: digits.slice(preferred.dialCode.length),
    };
  }

  const sorted = [...DIAL_COUNTRY_OPTIONS].sort(
    (a, b) => b.dialCode.length - a.dialCode.length
  );
  for (const candidate of sorted) {
    if (digits.startsWith(candidate.dialCode) && digits.length > candidate.dialCode.length) {
      return {
        country: candidate,
        nationalInput: digits.slice(candidate.dialCode.length),
      };
    }
  }
  return null;
}

export interface PhoneValidationResult {
  valid: boolean;
  isEmpty: boolean;
  isHandle: boolean;
  countryCode: string;
  dialCode: string;
  nationalDigits: string;
  e164: string;
  gowaDigits: string;
  formattedNational: string;
  error: string | null;
  helperText: string;
}

export function formatNationalDigitsPreview(digits: string, countryCode: string): string {
  if (!digits) return '';
  if (countryCode === 'IN' && digits.length > 5) {
    return `${digits.slice(0, 5)} ${digits.slice(5)}`;
  }
  if ((countryCode === 'US' || countryCode === 'CA') && digits.length > 6) {
    return `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`;
  }
  if (countryCode === 'GB' && digits.length > 4) {
    return `${digits.slice(0, 4)} ${digits.slice(4)}`;
  }
  return digits;
}

/**
 * Validates either:
 * - a national mobile number (paired with `selectedCountryCode`), e.g. "9876543210" + "IN" -> "+919876543210"
 * - a full international number pasted directly, e.g. "+91 98765 43210" or "919876543210"
 * - optional Telegram chat handle (@username) when `allowHandle: true`
 */
export function validatePhoneInput(
  rawValue: string,
  selectedCountryCode: string,
  options: { allowHandle?: boolean; required?: boolean } = {}
): PhoneValidationResult {
  const meta = getCountryDialMeta(selectedCountryCode);
  const trimmed = rawValue.trim();

  if (!trimmed) {
    return {
      valid: !options.required,
      isEmpty: true,
      isHandle: false,
      countryCode: meta.countryCode,
      dialCode: meta.dialCode,
      nationalDigits: '',
      e164: '',
      gowaDigits: '',
      formattedNational: '',
      error: options.required ? `Enter a valid ${meta.countryName} mobile number.` : null,
      helperText: `Format: +${meta.dialCode} ${meta.exampleNational}`,
    };
  }

  if (options.allowHandle && trimmed.startsWith('@')) {
    const handleValid = /^@[a-zA-Z0-9_]{4,32}$/.test(trimmed);
    return {
      valid: handleValid,
      isEmpty: false,
      isHandle: true,
      countryCode: meta.countryCode,
      dialCode: meta.dialCode,
      nationalDigits: '',
      e164: trimmed,
      gowaDigits: trimmed,
      formattedNational: trimmed,
      error: handleValid ? null : 'Telegram handles must be 4–32 letters, numbers, or underscores.',
      helperText: handleValid ? `Valid chat handle · ${trimmed}` : 'Example: @customer_handle',
    };
  }

  if (/[a-zA-Z]/.test(trimmed)) {
    return {
      valid: false,
      isEmpty: false,
      isHandle: false,
      countryCode: meta.countryCode,
      dialCode: meta.dialCode,
      nationalDigits: '',
      e164: '',
      gowaDigits: '',
      formattedNational: '',
      error: options.allowHandle
        ? 'Enter digits only, or start with @ for a chat handle.'
        : 'Mobile numbers can only contain digits.',
      helperText: `Format: +${meta.dialCode} ${meta.exampleNational}`,
    };
  }

  let effectiveMeta = meta;
  let digits = trimmed.replace(/[^\d]/g, '');

  const intlDetected = detectCountryFromInternationalInput(trimmed, meta.countryCode);
  if (intlDetected) {
    effectiveMeta = intlDetected.country;
    digits = intlDetected.nationalInput;
  } else if (
    digits.startsWith(meta.dialCode) &&
    digits.length >= meta.dialCode.length + meta.minNationalDigits
  ) {
    // User typed country code without '+', e.g. 919876543210 when India (+91) is active
    digits = digits.slice(meta.dialCode.length);
  }

  // Strip optional trunk prefix '0' (e.g. 09876543210 in IN/GB/DE/ID)
  if (digits.startsWith('0') && digits.length > effectiveMeta.minNationalDigits) {
    digits = digits.replace(/^0+/, '');
  }

  if (digits.length < effectiveMeta.minNationalDigits) {
    const remaining = effectiveMeta.minNationalDigits - digits.length;
    return {
      valid: false,
      isEmpty: false,
      isHandle: false,
      countryCode: effectiveMeta.countryCode,
      dialCode: effectiveMeta.dialCode,
      nationalDigits: digits,
      e164: `+${effectiveMeta.dialCode}${digits}`,
      gowaDigits: `${effectiveMeta.dialCode}${digits}`,
      formattedNational: formatNationalDigitsPreview(digits, effectiveMeta.countryCode),
      error: `Enter ${remaining} more digit${remaining === 1 ? '' : 's'} for ${effectiveMeta.countryName} (+${effectiveMeta.dialCode}).`,
      helperText: `Format: +${effectiveMeta.dialCode} ${effectiveMeta.exampleNational}`,
    };
  }

  if (digits.length > effectiveMeta.maxNationalDigits) {
    return {
      valid: false,
      isEmpty: false,
      isHandle: false,
      countryCode: effectiveMeta.countryCode,
      dialCode: effectiveMeta.dialCode,
      nationalDigits: digits,
      e164: `+${effectiveMeta.dialCode}${digits}`,
      gowaDigits: `${effectiveMeta.dialCode}${digits}`,
      formattedNational: formatNationalDigitsPreview(digits, effectiveMeta.countryCode),
      error: `Too many digits for ${effectiveMeta.countryName} (+${effectiveMeta.dialCode}) — expected up to ${effectiveMeta.maxNationalDigits} digits.`,
      helperText: `Format: +${effectiveMeta.dialCode} ${effectiveMeta.exampleNational}`,
    };
  }

  const gowaDigits = `${effectiveMeta.dialCode}${digits}`;
  if (!/^[1-9]\d{7,14}$/.test(gowaDigits)) {
    return {
      valid: false,
      isEmpty: false,
      isHandle: false,
      countryCode: effectiveMeta.countryCode,
      dialCode: effectiveMeta.dialCode,
      nationalDigits: digits,
      e164: `+${gowaDigits}`,
      gowaDigits,
      formattedNational: formatNationalDigitsPreview(digits, effectiveMeta.countryCode),
      error: `Check the mobile number digits for ${effectiveMeta.countryName} (+${effectiveMeta.dialCode}).`,
      helperText: `Format: +${effectiveMeta.dialCode} ${effectiveMeta.exampleNational}`,
    };
  }

  const e164 = `+${gowaDigits}`;
  return {
    valid: true,
    isEmpty: false,
    isHandle: false,
    countryCode: effectiveMeta.countryCode,
    dialCode: effectiveMeta.dialCode,
    nationalDigits: digits,
    e164,
    gowaDigits,
    formattedNational: formatNationalDigitsPreview(digits, effectiveMeta.countryCode),
    error: null,
    helperText: `Ready · ${e164}`,
  };
}
