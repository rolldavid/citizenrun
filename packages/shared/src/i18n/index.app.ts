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
import { post } from './en/post.ts';
import { safety } from './en/safety.ts';
import { messages } from './en/messages.ts';
import { nudges } from './en/nudges.ts';
import { initI18n } from './create.ts';
import type { I18nOptions } from './create.ts';
import type * as RecordCatalogs from './record-catalogs.ts';

// The app's i18n (the app entry, index.app.ts of the package). It holds every catalog but the
// record, funding and method ones, which only the money screens, the office page's funding lines and
// the About screen's two rows read: those three load on demand through loadRecordCatalogs(), so no
// route that draws none of them carries them (D-448). The full root (index.ts) holds all of them
// from the start, for the API, the worker and the tests, and joins the words only the server writes
// (`en/server/`: emails, pushes, alerts and its own pages), which the app never holds.

export * from './format/index.ts';
export { pluralCategory } from './format/plural-category.ts';
export type { Namespace } from './index.ts';

export const RECORD_NAMESPACES = ['record', 'funding', 'method'] as const;

const CORE = {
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
  desks,
  feed,
  explore,
  cards,
  share,
  calendar,
  run,
  forms,
  activity,
  post,
  safety,
  messages,
  nudges,
};

/** The catalogs the app holds from the start, as the app reads them (`common`'s state names). */
export const RESOURCES = { en: CORE } as const;

type Records = Pick<typeof RecordCatalogs, (typeof RECORD_NAMESPACES)[number]>;

/** The three catalogs once loaded; null before. */
let records: Records | null = null;
let loading: Promise<void> | null = null;
/** The instances made before the three loaded, which are given them when they do. */
const waiting = new Set<i18n>();

/**
 * A new i18next instance, initialised synchronously, with every catalog the app holds from the
 * start and the record, funding and method catalogs once loadRecordCatalogs() has loaded them; an
 * instance made before then is given them as they load.
 */
export function createI18n(options?: I18nOptions): i18n {
  const resources = records === null ? CORE : { ...CORE, ...records };
  const instance = initI18n({ en: resources }, Object.keys(resources), options);
  if (records === null) {
    waiting.add(instance);
  }
  return instance;
}

/**
 * Loads the record, funding and method catalogs once, and adds them to every instance made so far.
 * A try that fails is forgotten, so the next one asks again.
 */
export function loadRecordCatalogs(): Promise<void> {
  loading ??= import('./record-catalogs.ts')
    .then((loaded) => {
      const catalogs: Records = {
        record: loaded.record,
        funding: loaded.funding,
        method: loaded.method,
      };
      records = catalogs;
      for (const instance of waiting) {
        for (const [namespace, catalog] of Object.entries(catalogs)) {
          instance.addResourceBundle('en', namespace, catalog, true, true);
        }
      }
      waiting.clear();
    })
    .catch((error: unknown) => {
      loading = null;
      throw error;
    });
  return loading;
}

/** Whether the record, funding and method catalogs have loaded. */
export function recordCatalogsLoaded(): boolean {
  return records !== null;
}
