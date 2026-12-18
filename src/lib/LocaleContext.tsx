import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { api, setActiveApiCurrency } from './api';
import {
  CURRENCY_CATALOG,
  formatUsdPriceInCurrency,
  isValidCurrencyCode,
  isValidUiLanguage,
  resolveGeoCurrencyContext,
  type SupportedCurrencyCode,
  type UiLanguageCode,
} from './geoCurrency';
import { UI_LANGUAGES, translateText, type TranslationKey } from './i18n';
import { resolveDefaultDialCountry, type CountryDialMeta } from './phoneNumber';

interface LocaleContextValue {
  language: UiLanguageCode;
  setLanguage: (lang: UiLanguageCode) => void;
  currency: SupportedCurrencyCode;
  setCurrency: (code: SupportedCurrencyCode) => void;
  countryCode: string;
  countryName: string;
  dialCountry: CountryDialMeta;
  detectionSource: string;
  detectingGeo: boolean;
  detectPreciseGeolocation: () => Promise<void>;
  formatPrice: (usdAmount: number) => string;
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
}

const LocaleContext = createContext<LocaleContextValue | null>(null);

const LANG_STORAGE_KEY = 'relaywa_ui_lang';
const CURRENCY_STORAGE_KEY = 'relaywa_ui_currency';

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<UiLanguageCode>(() => {
    try {
      const saved = window.localStorage.getItem(LANG_STORAGE_KEY);
      if (isValidUiLanguage(saved)) return saved;
    } catch {
      // Ignore storage errors
    }
    if (typeof navigator !== 'undefined') {
      const nav = navigator.language?.toLowerCase() || 'en';
      const prefix = nav.split('-')[0];
      if (isValidUiLanguage(prefix)) return prefix;
    }
    return 'en';
  });

  const [geoMeta, setGeoMeta] = useState(() => {
    const tz =
      typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : undefined;
    const navLang = typeof navigator !== 'undefined' ? navigator.language : undefined;
    return resolveGeoCurrencyContext({ timeZone: tz, acceptLanguage: navLang });
  });

  const [currency, setCurrencyState] = useState<SupportedCurrencyCode>(() => {
    try {
      const saved = window.localStorage.getItem(CURRENCY_STORAGE_KEY);
      if (isValidCurrencyCode(saved)) return saved;
    } catch {
      // Ignore storage errors
    }
    const tz =
      typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : undefined;
    const navLang = typeof navigator !== 'undefined' ? navigator.language : undefined;
    return resolveGeoCurrencyContext({ timeZone: tz, acceptLanguage: navLang }).currencyCode;
  });

  const [detectingGeo, setDetectingGeo] = useState(false);

  // Apply RTL/LTR and <html lang> automatically
  useEffect(() => {
    const opt = UI_LANGUAGES.find((l) => l.code === language) || UI_LANGUAGES[0];
    document.documentElement.dir = opt.dir;
    document.documentElement.lang = language === 'hi-Latn' ? 'en-IN' : language;
  }, [language]);

  useEffect(() => {
    setActiveApiCurrency(currency);
  }, [currency]);

  // Fetch server-side geo context (CDN headers + timezone) on boot
  useEffect(() => {
    let active = true;
    const tz =
      typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : '';
    api
      .getLocaleContext({ timeZone: tz })
      .then((res) => {
        if (!active) return;
        setGeoMeta(res);
        try {
          const savedCurr = window.localStorage.getItem(CURRENCY_STORAGE_KEY);
          if (!isValidCurrencyCode(savedCurr)) {
            setCurrencyState(res.currencyCode);
          }
        } catch {
          setCurrencyState(res.currencyCode);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const setLanguage = useCallback((lang: UiLanguageCode) => {
    setLanguageState(lang);
    try {
      window.localStorage.setItem(LANG_STORAGE_KEY, lang);
    } catch {
      // Ignore
    }
  }, []);

  const setCurrency = useCallback((code: SupportedCurrencyCode) => {
    setCurrencyState(code);
    try {
      window.localStorage.setItem(CURRENCY_STORAGE_KEY, code);
    } catch {
      // Ignore
    }
  }, []);

  const detectPreciseGeolocation = useCallback(async () => {
    setDetectingGeo(true);
    try {
      const tz =
        typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : '';
      let coords: { lat: number; lon: number } | null = null;
      if (typeof navigator !== 'undefined' && navigator.geolocation) {
        coords = await new Promise<{ lat: number; lon: number } | null>((resolve) => {
          navigator.geolocation.getCurrentPosition(
            (pos) => resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
            () => resolve(null),
            { timeout: 5000, maximumAge: 60000 }
          );
        });
      }
      const res = await api.getLocaleContext({
        lat: coords?.lat,
        lon: coords?.lon,
        timeZone: tz,
      });
      setGeoMeta(res);
      setCurrency(res.currencyCode);
    } catch {
      // Fallback safely to timezone resolution
      const tz =
        typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : '';
      const fallback = resolveGeoCurrencyContext({ timeZone: tz });
      setGeoMeta(fallback);
      setCurrency(fallback.currencyCode);
    } finally {
      setDetectingGeo(false);
    }
  }, [setCurrency]);

  const formatPrice = useCallback(
    (usdAmount: number) => formatUsdPriceInCurrency(usdAmount, currency, language),
    [currency, language]
  );

  const t = useCallback(
    (key: TranslationKey, vars?: Record<string, string | number>) =>
      translateText(language, key, vars),
    [language]
  );

  const dialCountry = useMemo(
    () => resolveDefaultDialCountry(geoMeta.countryCode, currency),
    [geoMeta.countryCode, currency]
  );

  const value = useMemo<LocaleContextValue>(
    () => ({
      language,
      setLanguage,
      currency,
      setCurrency,
      countryCode: geoMeta.countryCode,
      countryName: geoMeta.countryName,
      dialCountry,
      detectionSource: geoMeta.detectionSource,
      detectingGeo,
      detectPreciseGeolocation,
      formatPrice,
      t,
    }),
    [
      language,
      setLanguage,
      currency,
      setCurrency,
      geoMeta,
      dialCountry,
      detectingGeo,
      detectPreciseGeolocation,
      formatPrice,
      t,
    ]
  );

  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useLocale(): LocaleContextValue {
  const ctx = useContext(LocaleContext);
  if (!ctx) {
    throw new Error('useLocale must be used inside LocaleProvider');
  }
  return ctx;
}

export { CURRENCY_CATALOG, UI_LANGUAGES };
