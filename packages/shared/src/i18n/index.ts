import { createInstance } from 'i18next';
import type { i18n } from 'i18next';
import { BRAND } from '../brand.ts';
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

/**
 * A new i18next instance, initialised synchronously with the catalogs, so `t` works on the next
 * line. `appName` defaults to the brand's display name; the app passes its variant's name.
 */
export function createI18n(options?: { lng?: 'en'; appName?: string }): i18n {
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
  return instance;
}
