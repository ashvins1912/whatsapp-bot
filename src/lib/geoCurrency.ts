export type SupportedCurrencyCode =
  | 'USD'
  | 'INR'
  | 'EUR'
  | 'GBP'
  | 'AED'
  | 'SGD'
  | 'JPY'
  | 'BRL'
  | 'MXN'
  | 'IDR'
  | 'CAD'
  | 'AUD'
  | 'SAR';

export type UiLanguageCode = 'en' | 'hi' | 'hi-Latn' | 'es' | 'fr' | 'ar' | 'pt' | 'id';

export interface CurrencyMeta {
  code: SupportedCurrencyCode;
  symbol: string;
  label: string;
  fxRateFromUsd: number;
  decimals: number;
}

export const CURRENCY_CATALOG: Record<SupportedCurrencyCode, CurrencyMeta> = {
  USD: { code: 'USD', symbol: '$', label: 'USD ($)', fxRateFromUsd: 1, decimals: 0 },
  INR: { code: 'INR', symbol: '₹', label: 'INR (₹)', fxRateFromUsd: 86, decimals: 0 },
  EUR: { code: 'EUR', symbol: '€', label: 'EUR (€)', fxRateFromUsd: 0.93, decimals: 0 },
  GBP: { code: 'GBP', symbol: '£', label: 'GBP (£)', fxRateFromUsd: 0.79, decimals: 0 },
  AED: { code: 'AED', symbol: 'AED', label: 'AED (د.إ)', fxRateFromUsd: 3.67, decimals: 0 },
  SAR: { code: 'SAR', symbol: 'SAR', label: 'SAR (﷼)', fxRateFromUsd: 3.75, decimals: 0 },
  SGD: { code: 'SGD', symbol: 'S$', label: 'SGD (S$)', fxRateFromUsd: 1.35, decimals: 0 },
  JPY: { code: 'JPY', symbol: '¥', label: 'JPY (¥)', fxRateFromUsd: 153, decimals: 0 },
  BRL: { code: 'BRL', symbol: 'R$', label: 'BRL (R$)', fxRateFromUsd: 5.8, decimals: 0 },
  MXN: { code: 'MXN', symbol: 'MX$', label: 'MXN ($)', fxRateFromUsd: 20.2, decimals: 0 },
  IDR: { code: 'IDR', symbol: 'Rp', label: 'IDR (Rp)', fxRateFromUsd: 15900, decimals: 0 },
  CAD: { code: 'CAD', symbol: 'C$', label: 'CAD (C$)', fxRateFromUsd: 1.41, decimals: 0 },
  AUD: { code: 'AUD', symbol: 'A$', label: 'AUD (A$)', fxRateFromUsd: 1.56, decimals: 0 },
};

export interface CountryGeoProfile {
  countryCode: string;
  countryName: string;
  currencyCode: SupportedCurrencyCode;
  defaultLanguage: UiLanguageCode;
}

export const COUNTRY_PROFILES: Record<string, CountryGeoProfile> = {
  US: { countryCode: 'US', countryName: 'United States', currencyCode: 'USD', defaultLanguage: 'en' },
  IN: { countryCode: 'IN', countryName: 'India', currencyCode: 'INR', defaultLanguage: 'hi' },
  GB: { countryCode: 'GB', countryName: 'United Kingdom', currencyCode: 'GBP', defaultLanguage: 'en' },
  DE: { countryCode: 'DE', countryName: 'Germany', currencyCode: 'EUR', defaultLanguage: 'en' },
  FR: { countryCode: 'FR', countryName: 'France', currencyCode: 'EUR', defaultLanguage: 'fr' },
  ES: { countryCode: 'ES', countryName: 'Spain', currencyCode: 'EUR', defaultLanguage: 'es' },
  IT: { countryCode: 'IT', countryName: 'Italy', currencyCode: 'EUR', defaultLanguage: 'en' },
  NL: { countryCode: 'NL', countryName: 'Netherlands', currencyCode: 'EUR', defaultLanguage: 'en' },
  EU: { countryCode: 'EU', countryName: 'Europe', currencyCode: 'EUR', defaultLanguage: 'en' },
  AE: { countryCode: 'AE', countryName: 'United Arab Emirates', currencyCode: 'AED', defaultLanguage: 'ar' },
  SA: { countryCode: 'SA', countryName: 'Saudi Arabia', currencyCode: 'SAR', defaultLanguage: 'ar' },
  SG: { countryCode: 'SG', countryName: 'Singapore', currencyCode: 'SGD', defaultLanguage: 'en' },
  JP: { countryCode: 'JP', countryName: 'Japan', currencyCode: 'JPY', defaultLanguage: 'en' },
  ID: { countryCode: 'ID', countryName: 'Indonesia', currencyCode: 'IDR', defaultLanguage: 'id' },
  BR: { countryCode: 'BR', countryName: 'Brazil', currencyCode: 'BRL', defaultLanguage: 'pt' },
  MX: { countryCode: 'MX', countryName: 'Mexico', currencyCode: 'MXN', defaultLanguage: 'es' },
  CA: { countryCode: 'CA', countryName: 'Canada', currencyCode: 'CAD', defaultLanguage: 'en' },
  AU: { countryCode: 'AU', countryName: 'Australia', currencyCode: 'AUD', defaultLanguage: 'en' },
};

const TIMEZONE_TO_COUNTRY: Record<string, string> = {
  'Asia/Kolkata': 'IN',
  'Asia/Calcutta': 'IN',
  'Europe/London': 'GB',
  'Europe/Paris': 'FR',
  'Europe/Berlin': 'DE',
  'Europe/Madrid': 'ES',
  'Europe/Rome': 'IT',
  'Europe/Amsterdam': 'NL',
  'Asia/Dubai': 'AE',
  'Asia/Riyadh': 'SA',
  'Asia/Singapore': 'SG',
  'Asia/Tokyo': 'JP',
  'Asia/Jakarta': 'ID',
  'Asia/Makassar': 'ID',
  'Asia/Jayapura': 'ID',
  'America/Sao_Paulo': 'BR',
  'America/Mexico_City': 'MX',
  'America/Monterrey': 'MX',
  'America/Toronto': 'CA',
  'America/Vancouver': 'CA',
  'Australia/Sydney': 'AU',
  'Australia/Melbourne': 'AU',
  'America/New_York': 'US',
  'America/Chicago': 'US',
  'America/Denver': 'US',
  'America/Los_Angeles': 'US',
};

export function isValidCurrencyCode(value: unknown): value is SupportedCurrencyCode {
  return typeof value === 'string' && value in CURRENCY_CATALOG;
}

export function isValidUiLanguage(value: unknown): value is UiLanguageCode {
  return (
    value === 'en' ||
    value === 'hi' ||
    value === 'hi-Latn' ||
    value === 'es' ||
    value === 'fr' ||
    value === 'ar' ||
    value === 'pt' ||
    value === 'id'
  );
}

export function resolveCountryFromCoordinates(lat: number, lon: number): string | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;

  // Singapore
  if (lat >= 1.15 && lat <= 1.48 && lon >= 103.6 && lon <= 104.1) return 'SG';
  // India
  if (lat >= 6.5 && lat <= 35.7 && lon >= 68.1 && lon <= 97.4) return 'IN';
  // UAE
  if (lat >= 22.6 && lat <= 26.2 && lon >= 51.5 && lon <= 56.4) return 'AE';
  // Saudi Arabia
  if (lat >= 16.3 && lat <= 32.2 && lon >= 34.5 && lon <= 55.7) return 'SA';
  // Japan
  if (lat >= 24.0 && lat <= 45.6 && lon >= 122.9 && lon <= 146.0) return 'JP';
  // Indonesia
  if (lat >= -11.0 && lat <= 6.1 && lon >= 95.0 && lon <= 141.0) return 'ID';
  // United Kingdom
  if (lat >= 49.9 && lat <= 60.9 && lon >= -8.6 && lon <= 1.8) return 'GB';
  // Spain
  if (lat >= 36.0 && lat <= 43.8 && lon >= -9.3 && lon <= 3.4) return 'ES';
  // France
  if (lat >= 41.3 && lat <= 51.1 && lon >= -5.2 && lon <= 9.6) return 'FR';
  // Germany
  if (lat >= 47.2 && lat <= 55.1 && lon >= 5.8 && lon <= 15.1) return 'DE';
  // Brazil
  if (lat >= -33.8 && lat <= 5.3 && lon >= -74.0 && lon <= -34.7) return 'BR';
  // Mexico
  if (lat >= 14.5 && lat <= 32.7 && lon >= -118.4 && lon <= -86.7) return 'MX';
  // Australia
  if (lat >= -43.7 && lat <= -10.5 && lon >= 112.9 && lon <= 153.7) return 'AU';
  // United States
  if (lat >= 24.4 && lat <= 49.4 && lon >= -125.0 && lon <= -66.9) return 'US';
  // Canada
  if (lat >= 42.0 && lat <= 72.0 && lon >= -141.0 && lon <= -52.6) return 'CA';

  return null;
}

export function resolveCountryFromAcceptLanguage(acceptLanguage?: string): string | null {
  if (!acceptLanguage) return null;
  const firstTag = acceptLanguage.split(',')[0]?.trim() || '';
  const parts = firstTag.split(/[-_]/);
  if (parts.length >= 2) {
    const region = parts[1].toUpperCase();
    if (COUNTRY_PROFILES[region]) return region;
  }
  const lang = parts[0]?.toLowerCase();
  if (lang === 'hi') return 'IN';
  if (lang === 'id') return 'ID';
  if (lang === 'ja') return 'JP';
  if (lang === 'ar') return 'AE';
  if (lang === 'pt') return 'BR';
  if (lang === 'fr') return 'FR';
  if (lang === 'es') return 'ES';
  return null;
}

export interface GeoCurrencyResolution {
  countryCode: string;
  countryName: string;
  currencyCode: SupportedCurrencyCode;
  currencySymbol: string;
  fxRateFromUsd: number;
  suggestedLanguage: UiLanguageCode;
  detectionSource: 'gps' | 'geo_header' | 'timezone' | 'accept_language' | 'default';
}

export function resolveGeoCurrencyContext(input: {
  lat?: number | null;
  lon?: number | null;
  headerCountry?: string | null;
  timeZone?: string | null;
  acceptLanguage?: string | null;
}): GeoCurrencyResolution {
  let countryCode: string | null = null;
  let detectionSource: GeoCurrencyResolution['detectionSource'] = 'default';

  if (typeof input.lat === 'number' && typeof input.lon === 'number') {
    const fromCoords = resolveCountryFromCoordinates(input.lat, input.lon);
    if (fromCoords) {
      countryCode = fromCoords;
      detectionSource = 'gps';
    }
  }

  if (!countryCode && input.headerCountry) {
    const upper = input.headerCountry.trim().toUpperCase();
    if (upper && upper !== 'XX' && upper !== 'ZZ' && COUNTRY_PROFILES[upper]) {
      countryCode = upper;
      detectionSource = 'geo_header';
    }
  }

  if (!countryCode && input.timeZone) {
    const tzCountry = TIMEZONE_TO_COUNTRY[input.timeZone.trim()];
    if (tzCountry && COUNTRY_PROFILES[tzCountry]) {
      countryCode = tzCountry;
      detectionSource = 'timezone';
    }
  }

  if (!countryCode && input.acceptLanguage) {
    const langCountry = resolveCountryFromAcceptLanguage(input.acceptLanguage);
    if (langCountry && COUNTRY_PROFILES[langCountry]) {
      countryCode = langCountry;
      detectionSource = 'accept_language';
    }
  }

  const profile = COUNTRY_PROFILES[countryCode || 'US'] || COUNTRY_PROFILES.US;
  const currency = CURRENCY_CATALOG[profile.currencyCode];

  return {
    countryCode: profile.countryCode,
    countryName: profile.countryName,
    currencyCode: currency.code,
    currencySymbol: currency.symbol,
    fxRateFromUsd: currency.fxRateFromUsd,
    suggestedLanguage: profile.defaultLanguage,
    detectionSource,
  };
}

export function convertUsdAmount(usdAmount: number, currencyCode: SupportedCurrencyCode): number {
  if (usdAmount <= 0) return 0;
  const meta = CURRENCY_CATALOG[currencyCode] || CURRENCY_CATALOG.USD;
  const raw = usdAmount * meta.fxRateFromUsd;
  if (raw >= 1000) {
    return Math.round(raw / 10) * 10;
  }
  return Math.round(raw);
}

export function formatCurrencyAmount(
  amount: number,
  currencyCode: SupportedCurrencyCode,
  uiLang: UiLanguageCode = 'en'
): string {
  const meta = CURRENCY_CATALOG[currencyCode] || CURRENCY_CATALOG.USD;
  const intlLocale =
    uiLang === 'hi-Latn'
      ? 'en-IN'
      : uiLang === 'hi'
        ? 'hi-IN'
        : uiLang === 'ar'
          ? 'ar-AE'
          : uiLang === 'es'
            ? 'es-ES'
            : uiLang === 'fr'
              ? 'fr-FR'
              : uiLang === 'pt'
                ? 'pt-BR'
                : uiLang === 'id'
                  ? 'id-ID'
                  : currencyCode === 'INR'
                    ? 'en-IN'
                    : 'en-US';
  try {
    return new Intl.NumberFormat(intlLocale, {
      style: 'currency',
      currency: meta.code,
      maximumFractionDigits: meta.decimals,
      minimumFractionDigits: meta.decimals,
    }).format(amount);
  } catch {
    return `${meta.symbol}${Math.round(amount).toLocaleString()}`;
  }
}

export function formatUsdPriceInCurrency(
  usdAmount: number,
  currencyCode: SupportedCurrencyCode,
  uiLang: UiLanguageCode = 'en'
): string {
  return formatCurrencyAmount(convertUsdAmount(usdAmount, currencyCode), currencyCode, uiLang);
}

const DIAL_PREFIX_TO_CURRENCY: Array<{ dialPrefix: string; currency: SupportedCurrencyCode }> = [
  { dialPrefix: '971', currency: 'AED' },
  { dialPrefix: '966', currency: 'SAR' },
  { dialPrefix: '91', currency: 'INR' },
  { dialPrefix: '81', currency: 'JPY' },
  { dialPrefix: '65', currency: 'SGD' },
  { dialPrefix: '62', currency: 'IDR' },
  { dialPrefix: '61', currency: 'AUD' },
  { dialPrefix: '55', currency: 'BRL' },
  { dialPrefix: '52', currency: 'MXN' },
  { dialPrefix: '49', currency: 'EUR' },
  { dialPrefix: '44', currency: 'GBP' },
  { dialPrefix: '39', currency: 'EUR' },
  { dialPrefix: '34', currency: 'EUR' },
  { dialPrefix: '33', currency: 'EUR' },
  { dialPrefix: '31', currency: 'EUR' },
  { dialPrefix: '1', currency: 'USD' },
];

export function inferCurrencyFromPhoneDigits(phone?: string | null): SupportedCurrencyCode | null {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits || digits.length < 10) return null;
  for (const entry of DIAL_PREFIX_TO_CURRENCY) {
    if (digits.startsWith(entry.dialPrefix)) {
      return entry.currency;
    }
  }
  return null;
}

export function resolveLocalCurrencyCode(input: {
  explicitCurrency?: string | null;
  requestCurrency?: string | null;
  profileCurrency?: string | null;
  phoneDigits?: string | null;
}): SupportedCurrencyCode {
  const explicit = String(input.explicitCurrency || '').trim().toUpperCase();
  if (isValidCurrencyCode(explicit)) return explicit;

  const profile = String(input.profileCurrency || '').trim().toUpperCase();
  const req = String(input.requestCurrency || '').trim().toUpperCase();
  const inferred = inferCurrencyFromPhoneDigits(input.phoneDigits);

  // Respect explicit non-USD store profile currency first; if profile is still default USD,
  // prefer the non-USD request locale or phone-country currency (e.g. +91 -> INR).
  if (isValidCurrencyCode(profile) && profile !== 'USD') return profile;
  if (isValidCurrencyCode(req) && req !== 'USD') return req;
  if (inferred) return inferred;
  if (isValidCurrencyCode(profile)) return profile;
  if (isValidCurrencyCode(req)) return req;
  return 'USD';
}

