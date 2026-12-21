import { cleanup, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { SCREEN_FIXTURES } from '@/features/dev';
import { loadExploreMapParts } from '@/features/explore';
import { loadOfficeFundingPointer } from '@/features/office';
import { loadPostReady } from '@/features/post';
import { loadPersonFunding, loadPersonPage, loadPersonRecord } from '@/features/profile';
import { renderWithProviders, setViewport } from '@/test/render';
import { loadGestureParts } from '@/ui/components/gesture-parts-loader';
import type { MapSheetProps } from '@/ui/components/map-sheet';
import type { NotificationRowProps } from '@/ui/components/notification-row';
import type { OfficeCardProps } from '@/ui/components/office-card';
import type { OfficeRowProps } from '@/ui/components/office-row';
import type { PersonRowProps } from '@/ui/components/person-row';
import type { SharedItemCardProps } from '@/ui/components/shared-item-card';

// react-native-safe-area-context 5.11.1 names its CommonJS build as `main`. The test resolver picks
// that build, and it loads the phone's React Native; the module build is the one that runs on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// A drawing of the app loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

// Funding, the Record, committees, measures and the method pages stay on their own screens: nothing
// of them reaches a card, a row, the map's sheet or a notification, and no other screen draws a part
// of them, but for the person's page (its Record and Funding sections or their entry rows) and the
// office page (its pointer lines).

/** True when two sets of names are the same set. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

/** The props a component takes, by name, checked against the names written here. */
function keysAre<Props>() {
  return <const Keys extends readonly string[]>(
    ...keys: Same<keyof Props, Keys[number]> extends true ? Keys : readonly ['the props changed']
  ): readonly string[] => keys;
}

/** A props type with a key that carries money, a committee or a record. */
const RECORD_KEY = /funding|money|committee|donor|record|vote|measure/iu;

const SURFACES: Readonly<Record<string, readonly string[]>> = {
  'C-OfficeCard': keysAre<OfficeCardProps>()(
    'header',
    'canvas',
    'altText',
    'href',
    'onOpen',
    'actions',
    'ease',
    'impact',
    'closingLine',
    'resultLine',
    'costLine',
    'source',
    'repost',
    'note',
    'onOpenMenu',
    'itemKey',
    'testID',
  ),
  'C-OfficeRow': keysAre<OfficeRowProps>()(
    'illustration',
    'title',
    'line',
    'result',
    'deadline',
    'flag',
    'tag',
    'action',
    'href',
    'testID',
  ),
  'C-PersonRow': keysAre<PersonRowProps>()(
    'image',
    'name',
    'handle',
    'stackHandle',
    'line',
    'tag',
    'action',
    'href',
    'testID',
  ),
  'C-SharedItemCard': keysAre<SharedItemCardProps>()(
    'kind',
    'leading',
    'title',
    'lines',
    'href',
    'unavailableText',
    'testID',
  ),
  'C-MapSheet': keysAre<MapSheetProps>()(
    'place',
    'offices',
    'status',
    'emptyText',
    'caution',
    'onSwipePlace',
    'onHoverOffice',
    'onCoveredHeightChange',
    'closeLabel',
    'onClose',
    'initialDetent',
    'testID',
  ),
  'C-NotificationRow': keysAre<NotificationRowProps>()(
    'leading',
    'text',
    'accessibleText',
    'ageLabel',
    'unread',
    'pinned',
    'action',
    'href',
    'onPress',
    'testID',
  ),
};

/** One office of the map's sheet, by key: a row of values, never a component of these screens. */
const MAP_OFFICE = keysAre<MapSheetProps['offices'][number]>()(
  'id',
  'illustration',
  'issueId',
  'issueName',
  'title',
  'line',
  'result',
  'deadline',
  'href',
);

/** The screens whose own job is to show these things. */
const OWN_SCREENS: ReadonlySet<string> = new Set([
  'c-slug-funding',
  'committees-id',
  'funding-section',
  'how-we-count',
  'corrections',
  'c-slug-record',
  'record-section',
  'c-slug-record-issue',
  'measures-slug',
]);

/** The ids of the records screens: what no other screen draws. */
const RECORD_ID = /^(?:funding|record|committee|measure|method|corrections)\./u;

const COMPACT = [390, 844] as const;

const OTHER_SCREENS = Object.entries(SCREEN_FIXTURES).filter(
  ([screen]) => !OWN_SCREENS.has(screen),
);

/**
 * The ids one fixture draws, in the whole document: a sheet stands outside the screen's own view.
 * A fixture that cannot be drawn shows nothing here; the registry's own test is where that fails.
 */
function idsOf(screen: string, fixture: string): string[] {
  const entry = SCREEN_FIXTURES[screen];
  const drawn = entry?.render(fixture) ?? null;
  if (drawn === null) {
    throw new Error(`${screen} has no fixture ${fixture}`);
  }
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  try {
    renderWithProviders(drawn);
  } catch {
    return [];
  } finally {
    quiet.mockRestore();
  }
  return [...document.body.querySelectorAll('[data-testid]')].map(
    (part) => part.getAttribute('data-testid') ?? '',
  );
}

/** How long the first load of the office page may take before the cases start. */
const WARM_UP_MS = 8_000;

beforeAll(async () => {
  // The map and the parts drawn with the gesture library are chunks of their own: loaded before the
  // first screen asks for them, so no load is still running when the file ends.
  await loadGestureParts();
  await loadExploreMapParts();
  // The person page's Funding and Record blocks and the office page's funding lines load on demand
  // too.
  await loadPersonFunding();
  await loadPersonRecord();
  await loadOfficeFundingPointer();
  // What draws a loaded post and a loaded person loads on demand as well.
  await loadPostReady();
  await loadPersonPage();
  // What draws a loaded office loads on demand as well. Its loader is not in the office feature's
  // index, which other routes import, so the page is drawn once here and every case draws it at once.
  renderWithProviders(<>{SCREEN_FIXTURES['office-slug']?.render('officeReady')}</>);
  await waitFor(
    () => {
      expect(document.querySelector('[data-testid="office.hero"]')).not.toBeNull();
    },
    { timeout: WARM_UP_MS },
  );
  cleanup();
});

afterEach(() => {
  cleanup();
});

describe('nothing leaks to other surfaces', () => {
  it('the cards, the rows, the map sheet and the notification row take what they took', () => {
    expect(Object.keys(SURFACES)).toHaveLength(6);
    for (const [component, keys] of Object.entries(SURFACES)) {
      expect(new Set(keys).size, component).toBe(keys.length);
      for (const key of keys) {
        expect(key, `${component}: ${key}`).not.toMatch(RECORD_KEY);
      }
    }
    for (const key of MAP_OFFICE) {
      expect(key).not.toMatch(RECORD_KEY);
    }
  });

  it('the registry lists the screens this is about', () => {
    for (const screen of [...OWN_SCREENS, 'c-slug', 'office-slug', 'home', 'explore', 'activity']) {
      expect(Object.keys(SCREEN_FIXTURES), screen).toContain(screen);
    }
    expect(OTHER_SCREENS.length).toBeGreaterThan(20);
  });

  for (const [screen, entry] of OTHER_SCREENS) {
    it(`${screen} draws no part of the records screens`, { timeout: 60_000 }, () => {
      setViewport(...COMPACT);
      /** The fixtures that draw the section, the entry row and a pointer line. */
      const withSection: string[] = [];
      const withEntry: string[] = [];
      const withPointer: string[] = [];
      for (const fixture of entry.fixtures) {
        const ids = idsOf(screen, fixture);
        cleanup();
        const records = ids.filter((id) => RECORD_ID.test(id));
        const name = `${screen} ${fixture}`;
        if (screen === 'c-slug') {
          // A person's page may hold the Funding and Record sections themselves, and nothing else
          // of these screens.
          for (const id of records) {
            expect(id, name).toMatch(/^(?:funding|record)\./u);
          }
          // A section and the entry rows never stand on one page.
          if (ids.includes('person.funding-entry') || ids.includes('person.record-entry')) {
            expect(records, name).toEqual([]);
          }
        } else {
          expect(records, name).toEqual([]);
          expect(ids, name).not.toContain('person.funding-entry');
          expect(ids, name).not.toContain('person.record-entry');
        }
        // The record pointer stands on the office page only.
        if (screen !== 'office-slug') {
          expect(ids, name).not.toContain('office.record-pointer');
        }
        if (ids.includes('funding.section')) withSection.push(fixture);
        if (ids.includes('person.funding-entry')) withEntry.push(fixture);
        if (ids.includes('office.funding-pointer')) withPointer.push(fixture);
      }
      // The person's page and the office's page draw their parts where their fixtures say, and
      // no other screen draws one.
      expect(withSection).toEqual(
        screen === 'c-slug'
          ? [
              'personFundingInline',
              'personFundingDonate',
              'personFundingNotCovered',
              'personSectionsInline',
            ]
          : [],
      );
      expect(withEntry).toEqual(
        screen === 'c-slug' ? ['personFundingEntry', 'personSectionsEntry'] : [],
      );
      expect(withPointer).toEqual(
        screen === 'office-slug'
          ? ['officeFundingPointers', 'officeRecordPointer', 'officeRecordPointerNoIssues']
          : [],
      );
    });
  }
});
