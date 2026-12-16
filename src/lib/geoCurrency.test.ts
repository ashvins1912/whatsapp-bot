import test from 'node:test';
import assert from 'node:assert/strict';
import {
  convertUsdAmount,
  formatUsdPriceInCurrency,
  resolveCountryFromCoordinates,
  resolveGeoCurrencyContext,
} from './geoCurrency';

test('resolveCountryFromCoordinates maps coordinates deterministically to regions', () => {
  assert.equal(resolveCountryFromCoordinates(19.076, 72.8777), 'IN'); // Mumbai
  assert.equal(resolveCountryFromCoordinates(51.5072, -0.1276), 'GB'); // London
  assert.equal(resolveCountryFromCoordinates(35.6762, 139.6503), 'JP'); // Tokyo
  assert.equal(resolveCountryFromCoordinates(37.7749, -122.4194), 'US'); // San Francisco
  assert.equal(resolveCountryFromCoordinates(25.2048, 55.2708), 'AE'); // Dubai
});

test('resolveGeoCurrencyContext prioritizes GPS -> header -> timezone -> accept-language', () => {
  const gps = resolveGeoCurrencyContext({
    lat: 28.6139,
    lon: 77.209,
    headerCountry: 'US',
    timeZone: 'America/New_York',
  });
  assert.equal(gps.countryCode, 'IN');
  assert.equal(gps.currencyCode, 'INR');
  assert.equal(gps.detectionSource, 'gps');

  const tz = resolveGeoCurrencyContext({ timeZone: 'Europe/London' });
  assert.equal(tz.countryCode, 'GB');
  assert.equal(tz.currencyCode, 'GBP');
  assert.equal(tz.detectionSource, 'timezone');

  const lang = resolveGeoCurrencyContext({ acceptLanguage: 'es-MX,es;q=0.9' });
  assert.equal(lang.countryCode, 'MX');
  assert.equal(lang.currencyCode, 'MXN');
  assert.equal(lang.suggestedLanguage, 'es');
});

test('convertUsdAmount and formatUsdPriceInCurrency format localized currencies accurately', () => {
  assert.equal(convertUsdAmount(0, 'INR'), 0);
  assert.ok(convertUsdAmount(29, 'INR') > 2000);
  const formattedInr = formatUsdPriceInCurrency(29, 'INR', 'en');
  assert.ok(formattedInr.includes('₹'));
});
