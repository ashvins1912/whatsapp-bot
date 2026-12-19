import { Globe, LocateFixed } from 'lucide-react';
import { CURRENCY_CATALOG, UI_LANGUAGES, useLocale } from '../lib/LocaleContext';
import type { SupportedCurrencyCode, UiLanguageCode } from '../lib/geoCurrency';

interface LocaleCurrencyBarProps {
  variant?: 'auth' | 'sidebar' | 'compact';
}

export function LocaleCurrencyBar({ variant = 'auth' }: LocaleCurrencyBarProps) {
  const {
    language,
    setLanguage,
    currency,
    setCurrency,
    countryCode,
    detectingGeo,
    detectPreciseGeolocation,
    t,
  } = useLocale();

  const currencies = Object.values(CURRENCY_CATALOG);

  if (variant === 'sidebar') {
    return (
      <div className="space-y-2.5 pb-3 mb-3 border-b border-slate-200">
        <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500">
          <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
            <Globe className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{t('geo_detected_from', { country: countryCode, currency })}</span>
          </span>
          <button
            type="button"
            disabled={detectingGeo}
            onClick={() => void detectPreciseGeolocation()}
            className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0 min-h-[36px] lg:min-h-0 px-1"
          >
            <LocateFixed className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{detectingGeo ? t('detecting_location') : t('detect_location')}</span>
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <select
            aria-label={t('language_label')}
            value={language}
            onChange={(e) => setLanguage(e.target.value as UiLanguageCode)}
            className="w-full min-h-[44px] lg:min-h-0 rounded-lg border border-slate-300 bg-white px-2.5 py-2 lg:py-1.5 text-base sm:text-xs font-medium text-slate-800 focus:border-emerald-600 focus:outline-none"
          >
            {UI_LANGUAGES.map((opt) => (
              <option key={opt.code} value={opt.code}>
                {opt.nativeLabel}
              </option>
            ))}
          </select>

          <select
            aria-label={t('currency_label')}
            value={currency}
            onChange={(e) => setCurrency(e.target.value as SupportedCurrencyCode)}
            className="w-full min-h-[44px] lg:min-h-0 rounded-lg border border-slate-300 bg-white px-2.5 py-2 lg:py-1.5 font-mono text-base sm:text-xs font-medium text-slate-800 focus:border-emerald-600 focus:outline-none"
          >
            {currencies.map((c) => (
              <option key={c.code} value={c.code}>
                {c.code} ({c.symbol})
              </option>
            ))}
          </select>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-nowrap sm:flex-wrap items-center gap-2 w-full sm:w-auto">
      <div className="flex items-center gap-1.5 min-w-0 flex-1 sm:flex-initial">
        <Globe className="h-3.5 w-3.5 text-slate-500 shrink-0 hidden sm:block" aria-hidden="true" />
        <select
          aria-label={t('language_label')}
          value={language}
          onChange={(e) => setLanguage(e.target.value as UiLanguageCode)}
          className="w-full sm:w-auto min-w-0 min-h-[40px] sm:min-h-0 rounded-lg border border-slate-300 bg-white px-2 sm:px-2.5 py-1.5 text-sm sm:text-xs font-medium text-slate-800 focus:border-emerald-600 focus:outline-none cursor-pointer"
        >
          {UI_LANGUAGES.map((opt) => (
            <option key={opt.code} value={opt.code}>
              {opt.nativeLabel}
            </option>
          ))}
        </select>
      </div>

      <select
        aria-label={t('currency_label')}
        value={currency}
        onChange={(e) => setCurrency(e.target.value as SupportedCurrencyCode)}
        className="min-w-0 flex-1 sm:flex-initial min-h-[40px] sm:min-h-0 rounded-lg border border-slate-300 bg-white px-2 sm:px-2.5 py-1.5 font-mono text-sm sm:text-xs font-medium text-slate-800 focus:border-emerald-600 focus:outline-none cursor-pointer"
      >
        {currencies.map((c) => (
          <option key={c.code} value={c.code}>
            {c.code} ({c.symbol})
          </option>
        ))}
      </select>

      <button
        type="button"
        disabled={detectingGeo}
        aria-label={t('detect_location')}
        title={t('detect_location')}
        onClick={() => void detectPreciseGeolocation()}
        className="inline-flex items-center justify-center gap-1.5 min-h-[40px] min-w-[40px] sm:min-h-0 sm:min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
      >
        <LocateFixed className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
        <span className="hidden sm:inline">
          {detectingGeo ? t('detecting_location') : t('detect_location')}
        </span>
      </button>

      {variant === 'auth' && (
        <span className="hidden sm:inline text-xs text-slate-500 font-mono tabular-nums">
          {t('geo_detected_from', { country: countryCode, currency })}
        </span>
      )}
    </div>
  );
}
