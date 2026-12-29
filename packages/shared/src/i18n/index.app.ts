import type { i18n } from 'i18next';
import { CORE } from './app-catalogs.ts';
import { initI18n } from './create.ts';
import type { I18nOptions } from './create.ts';
import { heldWords, onWords } from './held-words.ts';

// The app's i18n (the app entry, index.app.ts of the package). It holds every catalog but the
// record, funding and method ones, which only the money screens, the office page's funding lines and
// the About screen's two rows read: those three load on demand through loadRecordCatalogs(), so no
// route that draws none of them carries them (D-448). The words of the share window and of shared
// cards (`en/on-demand/`) load through loadShareCatalogs(), those of the phone's calendar through
// loadCalendarWords(), those of the office page's parts through loadOfficePageWords(), those of an
// open chat through loadMessageCatalogs(). The full root (index.ts) holds all of them from the start,
// for the API, the worker and the tests, and joins the words only the server writes (`en/server/`:
// emails, pushes, alerts and its own pages), which the app never holds.
//
// The web app holds fewer from the start: its Metro configuration puts first-catalogs.ts in the place
// of app-catalogs.ts, and its Babel configuration has every module that writes a key of another
// catalog import that catalog's file under `words/`, so the words arrive with the code that draws them.

export * from './format/index.ts';
export { pluralCategory } from './format/plural-category.ts';
export type { Namespace } from './index.ts';

export const RECORD_NAMESPACES = ['record', 'funding', 'method'] as const;

/** The catalogs the app holds from the start, as the app reads them (`common`'s state names). */
export const RESOURCES = { en: CORE } as const;

/** Words by namespace, to join to an instance. */
type Group = Readonly<Record<string, object>>;

/** The instances made so far, which are given each group as it loads. */
const made = new Set<i18n>();

function join(instance: i18n, group: Group): void {
  for (const [namespace, words] of Object.entries(group)) {
    instance.addResourceBundle('en', namespace, words, true, true);
  }
}

onWords((namespace, words) => {
  for (const instance of made) join(instance, { [namespace]: words });
});

/** A group of words the app loads once. A try that fails is forgotten, so the next one asks again. */
function onDemand(fetchGroup: () => Promise<Group>): {
  held: () => Group | null;
  load: () => Promise<void>;
} {
  let held: Group | null = null;
  let loading: Promise<void> | null = null;
  return {
    held: () => held,
    load: () => {
      loading ??= fetchGroup()
        .then((group) => {
          held = group;
          for (const instance of made) join(instance, group);
        })
        .catch((error: unknown) => {
          loading = null;
          throw error;
        });
      return loading;
    },
  };
}

const records = onDemand(async () => {
  const { record, funding, method } = await import('./record-catalogs.ts');
  return { record, funding, method };
});

const shares = onDemand(async () => {
  const { cards: sharedCards, share: shareWindow } = await import('./share-catalogs.ts');
  return { cards: sharedCards, share: shareWindow };
});

const calendarWords = onDemand(() => import('./device-calendar-catalog.ts'));

const officePageWords = onDemand(() => import('./office-page-catalog.ts'));

const threads = onDemand(() => import('./message-catalogs.ts'));

/**
 * A new i18next instance, initialised synchronously, with every catalog the app holds from the
 * start and the words that have loaded since; an instance made before they do is given them as
 * they load.
 */
export function createI18n(options?: I18nOptions): i18n {
  const start: Group = { ...CORE, ...heldWords() };
  const instance = initI18n({ en: { ...start } }, Object.keys(start), options);
  for (const group of [
    records.held(),
    shares.held(),
    calendarWords.held(),
    officePageWords.held(),
    threads.held(),
  ]) {
    if (group !== null) join(instance, group);
  }
  made.add(instance);
  return instance;
}

/** Loads the record, funding and method catalogs once, and adds them to every instance. */
export function loadRecordCatalogs(): Promise<void> {
  return records.load();
}

/** Whether the record, funding and method catalogs have loaded. */
export function recordCatalogsLoaded(): boolean {
  return records.held() !== null;
}

/**
 * Loads the words of the share window and of shared cards once, and adds them to every instance.
 * What draws them waits for this beside its own code, so no key is ever drawn in their place.
 */
export function loadShareCatalogs(): Promise<void> {
  return shares.load();
}

/** Loads the words of the phone's calendar once, for the run plan's content and the dates that stay. */
export function loadCalendarWords(): Promise<void> {
  return calendarWords.load();
}

/** Loads the words of the office page's parts once; what draws a loaded office waits for them. */
export function loadOfficePageWords(): Promise<void> {
  return officePageWords.load();
}

/** Loads the words of an open thread once, as loadShareCatalogs does those of the share window. */
export function loadMessageCatalogs(): Promise<void> {
  return threads.load();
}
