import type { i18n } from 'i18next';
import { auth } from './en/auth.ts';
import { cards } from './en/cards.ts';
import { common } from './en/common.ts';
import { desks } from './en/desks.ts';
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
import { share } from './en/share.ts';
import { calendar } from './en/calendar.ts';
import { run } from './en/run.ts';
import { forms } from './en/forms.ts';
import { activity } from './en/activity.ts';
import { campaigns } from './en/campaigns.ts';
import { post } from './en/post.ts';
import { safety } from './en/safety.ts';
import { messages } from './en/messages.ts';
import { sealed } from './en/sealed.ts';
import { places } from './en/places.ts';
import { question } from './en/question.ts';
import { unlock } from './en/unlock.ts';
import { nudges } from './en/nudges.ts';
import { record } from './en/record.ts';
import { funding } from './en/funding.ts';
import { landing } from './en/landing.ts';
import { method } from './en/method.ts';
import { common as serverCommon } from './en/server/common.ts';
import { messages as serverMessages } from './en/server/messages.ts';
import { notifications as serverNotifications } from './en/server/notifications.ts';
import { office as serverOffice } from './en/server/office.ts';
import { profile as serverProfile } from './en/server/profile.ts';
import { messages as threadWords } from './message-catalogs.ts';
import * as onDemand from './share-catalogs.ts';
import { common as calendarCommon } from './device-calendar-catalog.ts';
import { office as officePage } from './office-page-catalog.ts';
import { joinWords } from './join-words.ts';
import { initI18n } from './create.ts';
import type { I18nOptions } from './create.ts';

export * from './format/index.ts';
export { pluralCategory } from './format/plural-category.ts';

export const RESOURCES = {
  en: {
    common: joinWords(joinWords(common, serverCommon), calendarCommon),
    errors,
    native,
    notifications: joinWords(notifications, serverNotifications),
    system,
    auth,
    onboarding,
    settings,
    profile: joinWords(profile, serverProfile),
    office: joinWords(joinWords(office, serverOffice), officePage),
    desks,
    feed,
    explore,
    landing,
    cards: joinWords(cards, onDemand.cards),
    share: joinWords(share, onDemand.share),
    calendar,
    run,
    forms,
    activity,
    campaigns,
    post,
    safety,
    messages: joinWords(joinWords(messages, serverMessages), threadWords),
    sealed,
    unlock,
    places,
    question,
    nudges,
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
  'desks',
  'feed',
  'explore',
  'landing',
  'cards',
  'share',
  'calendar',
  'run',
  'forms',
  'activity',
  'campaigns',
  'post',
  'safety',
  'messages',
  'sealed',
  'unlock',
  'places',
  'question',
  'nudges',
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

/** The catalogs the app loads on demand, where a screen uses them (see index.app.ts). */
export const RECORD_NAMESPACES = ['record', 'funding', 'method'] as const;

/**
 * A new i18next instance with every catalog, initialised synchronously, so `t` works on the next
 * line. `appName` defaults to the brand's display name; the app passes its variant's name. A
 * language with no catalogs of its own reads English (`fallbackLng`).
 */
export function createI18n(options?: I18nOptions): i18n {
  return initI18n(RESOURCES, NAMESPACES, options);
}

/** Every catalog is already here, so there is nothing to load; the app's entry loads three. */
export function loadRecordCatalogs(): Promise<void> {
  return Promise.resolve();
}

/** True: every catalog is here from the start. */
export function recordCatalogsLoaded(): boolean {
  return true;
}

/** The words of shared things are here from the start too; the app's entry loads them. */
export function loadShareCatalogs(): Promise<void> {
  return Promise.resolve();
}

/** The words of the phone's calendar are here from the start too; the app's entry loads them. */
export function loadCalendarWords(): Promise<void> {
  return Promise.resolve();
}

/** The words of the office page's parts are here from the start too; the app's entry loads them. */
export function loadOfficePageWords(): Promise<void> {
  return Promise.resolve();
}

/** The words of an open thread are here from the start too; the app's entry loads them. */
export function loadMessageCatalogs(): Promise<void> {
  return Promise.resolve();
}
