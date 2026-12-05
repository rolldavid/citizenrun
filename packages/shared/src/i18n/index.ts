import { createInstance } from 'i18next';
import type { i18n } from 'i18next';
import { BRAND } from '../brand.ts';
import { cycleLabel } from '../funding/window.ts';
import { roundHalfAwayFromZero } from '../num/rounding.ts';
import { auth } from './en/auth.ts';
import { cards } from './en/cards.ts';
import { common } from './en/common.ts';
import { errors } from './en/errors.ts';
import { explore } from './en/explore.ts';
import { feed } from './en/feed.ts';
import { native } from './en/native.ts';
import { notifications } from './en/notifications.ts';
import { office } from './en/office.ts';
import { system } from './en/system.ts';
import { onboarding } from './en/onboarding.ts';
import { profile } from './en/profile.ts';
import { settings } from './en/settings.ts';
import { calendar } from './en/calendar.ts';
import { run } from './en/run.ts';
import { forms } from './en/forms.ts';
import { activity } from './en/activity.ts';
import { record } from './en/record.ts';
import { funding } from './en/funding.ts';
import { method } from './en/method.ts';
import { formatDate } from './format/date.ts';
import { formatMoney } from './format/money.ts';

export * from './format/index.ts';
export { pluralCategory } from './format/plural-category.ts';

export const RESOURCES = {
  en: {
    common,
    errors,
    native,
    notifications,
    system,
    auth,
    onboarding,
    settings,
    profile,
    office,
    feed,
    explore,
    cards,
    calendar,
    run,
    forms,
    activity,
    // English only: these three fall back to English in every other locale (fallbackLng).
    record,
    funding,
    method,
  },
} as const;

export const NAMESPACES = [
  'common',
  'errors',
  'native',
  'notifications',
  'system',
  'auth',
  'onboarding',
  'settings',
  'profile',
  'office',
  'feed',
  'explore',
  'cards',
  'calendar',
  'run',
  'forms',
  'activity',
  'record',
  'funding',
  'method',
] as const;

export type Namespace = (typeof NAMESPACES)[number];

declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'common';
    resources: (typeof RESOURCES)['en'];
    // createI18n fills this one in, so a call may leave it out.
    defaultVariables: { appName: string };
  }
}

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

/**
 * A new i18next instance, initialised synchronously with the catalogs, so `t` works on the next
 * line. `appName` defaults to the brand's display name; the app passes its variant's name. A
 * language with no catalogs of its own reads English (`fallbackLng`).
 */
export function createI18n(options?: { lng?: 'en' | 'es'; appName?: string }): i18n {
  const instance = createInstance();
  void instance.init({
    resources: RESOURCES,
    lng: options?.lng ?? 'en',
    fallbackLng: 'en',
    ns: NAMESPACES,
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
