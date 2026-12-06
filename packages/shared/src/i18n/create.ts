import { createInstance } from 'i18next';
import type { i18n, Resource } from 'i18next';
import { BRAND } from '../brand.ts';
import { cycleLabel } from '../funding/window.ts';
import { roundHalfAwayFromZero } from '../num/rounding.ts';
import { formatDate } from './format/date.ts';
import { formatMoney } from './format/money.ts';

// The one place an i18next instance is made: the full root's createI18n (the API, the worker and
// the tests) and the app entry's (whose record, funding and method catalogs load on demand) both
// call it, so the formatters are registered once for all of them.

const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

// The formatters below take a value of the right type and give "" for anything else, a null
// included; they log nothing.

/** Integer cents through formatMoney. */
function moneyFormat(value: unknown, lng: string | undefined): string {
  return typeof value === 'number' && Number.isSafeInteger(value)
    ? formatMoney(value, lng ?? 'en')
    : '';
}

/** A YYYY-MM-DD calendar date through formatDate, with its weekday ("Friday, March 5, 2027"). */
function dateFormat(value: unknown, lng: string | undefined): string {
  if (typeof value !== 'string' || !CALENDAR_DATE.test(value)) {
    return '';
  }
  try {
    return formatDate(value, lng ?? 'en', 'weekday');
  } catch {
    return ''; // a string of the right shape that is not a real date
  }
}

/** The two-year period ending in an even year: "2025-26" for 2026 (L-money-window). */
function cycleFormat(value: unknown): string {
  return typeof value === 'number' && Number.isSafeInteger(value) && value % 2 === 0
    ? cycleLabel(value)
    : '';
}

/** Basis points as a percentage with one decimal place, rounded half away from zero (L-rounding). */
function percentFormat(value: unknown, lng: string | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return '';
  }
  // Basis points / 10 are tenths of a percent; rounding those whole keeps 2665 from 26.649999.
  const percent = roundHalfAwayFromZero(value / 10) / 10;
  const number = new Intl.NumberFormat(lng ?? 'en', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
    useGrouping: true,
  }).format(percent);
  return `${number}%`;
}

/** What a caller may set on a new instance. */
export type I18nOptions = { lng?: 'en' | 'es'; appName?: string };

/**
 * A new i18next instance over `resources`, initialised synchronously, so `t` works on the next
 * line. `appName` defaults to the brand's display name; the app passes its variant's name. A
 * language with no catalogs of its own reads English (`fallbackLng`).
 */
export function initI18n(
  resources: Resource,
  namespaces: readonly string[],
  options?: I18nOptions,
): i18n {
  const instance = createInstance();
  void instance.init({
    resources,
    lng: options?.lng ?? 'en',
    fallbackLng: 'en',
    ns: namespaces,
    defaultNS: 'common',
    initAsync: false,
    interpolation: {
      escapeValue: false,
      defaultVariables: { appName: options?.appName ?? BRAND.displayName },
    },
    returnNull: false,
  });
  // One registration for the app, the API and the worker.
  const formatter = instance.services.formatter;
  if (formatter === undefined) {
    throw new Error('i18next has no formatter service after init');
  }
  formatter.add('money', moneyFormat);
  formatter.add('date', dateFormat);
  formatter.add('cycle', cycleFormat);
  formatter.add('percent', percentFormat);
  return instance;
}
