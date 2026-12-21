import { cleanup } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  loadPersonFunding,
  loadPersonPage,
  loadPersonRecord,
  showsSolicitingControl,
} from '@/features/profile';
import type { PersonViewModel } from '@/features/profile';
import * as buttonModule from '@/ui/components/button';
import { loadGestureParts } from '@/ui/components/gesture-parts-loader';

import { byTestIdPattern, registeredFixtures } from './testing/render-registry';
import type { RegisteredFixture } from './testing/render-registry';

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

// TEST-no-donate-beside-funding, its screen half (D-948): Funding and a Record topic's money line
// never stand beside the app's own "I'll help" control, and the person's Funding and Record screens
// carry no call to act. The campaign's own Donate and Volunteer links may stand beside them, as plain
// links to the campaign's https pages. Every fixture the screen registry holds for these screens is
// drawn, so a fixture added later falls under these cases without a change here.

const PERSON_SCREEN = 'c-slug';

/** Every screen that can draw Funding or a topic's money line. */
const BESIDE_FUNDING_SCREENS = [
  PERSON_SCREEN,
  'c-slug-funding',
  'c-slug-record',
  'c-slug-record-issue',
  'funding-section',
  'record-section',
] as const;

/** The person-scoped screens of the feature, and the two sections drawn alone. */
const OWN_SCREENS = [
  'c-slug-funding',
  'c-slug-record',
  'c-slug-record-issue',
  'funding-section',
  'record-section',
] as const;

const ID = {
  section: 'funding.section',
  entry: 'person.funding-entry',
  recordSection: 'record.section',
  recordEntry: 'person.record-entry',
  issueMoneyLine: 'record.issue-money-line',
  help: 'person.help-button',
  donate: 'person.donate',
  volunteer: 'person.volunteer',
} as const;

/** A Record topic's money line, by the topic's position. */
const TOPIC_MONEY_LINE = /^record\.topic-\d+-money-line$/u;

/** The controls that ask the reader to act for or with a person; none stands on these screens. */
const CALLS_TO_ACT: readonly string[] = [
  ID.help,
  'person.claim',
  'profile.message-button',
  'office.run-button',
];

/** One screen drawn from its fixture, on a runner much slower than a laptop. */
const DRAW_TIMEOUT_MS = 20_000;

type PersonData = Extract<PersonViewModel, { status: 'ready' }>['data'];

/** Draws one registered fixture as the registry draws it, and answers the document it is in. */
function draw(fixture: RegisteredFixture): Document {
  fixture.render();
  // A sheet stands outside the screen's own view, so the whole document is read.
  return document;
}

/** The ids drawn, in the whole document. */
function idsIn(drawn: Document): string[] {
  return [...drawn.querySelectorAll('[data-testid]')].map(
    (element) => element.getAttribute('data-testid') ?? '',
  );
}

/** True when the tree holds Funding or a Record topic's money line. */
function holdsMoney(drawn: Document, ids: readonly string[]): boolean {
  return (
    ids.includes(ID.section) ||
    ids.includes(ID.issueMoneyLine) ||
    byTestIdPattern(drawn, TOPIC_MONEY_LINE).length > 0
  );
}

/** The web address a drawn control opens, from the link it is or the link around it. */
function hrefOf(element: Element): string | null {
  const link = element.closest('a');
  return link === null ? null : link.getAttribute('href');
}

/**
 * Every campaign link drawn is a plain link to an https page, and, where the fixture says which,
 * that very page: never an in-app payment, a form or a route of the app.
 */
function expectCampaignLinks(
  drawn: Document,
  sent: { donate: string | null; volunteer: string | null } | null,
  name: string,
): void {
  for (const [id, key] of [
    [ID.donate, 'donate'],
    [ID.volunteer, 'volunteer'],
  ] as const) {
    for (const element of drawn.querySelectorAll(`[data-testid="${id}"]`)) {
      const href = hrefOf(element);
      expect(href, `${name}: ${id} is a link`).not.toBeNull();
      expect(href ?? '', `${name}: ${id} opens an https page`).toMatch(/^https:\/\/[^/]/u);
      if (sent !== null) {
        expect(href, `${name}: ${id} opens the campaign's own page as sent`).toBe(sent[key]);
      }
    }
  }
}

/** The person page's ready data, or null for a state that draws no person. */
function readyPerson(fixture: RegisteredFixture): PersonData | null {
  if (fixture.screenId !== PERSON_SCREEN) {
    return null;
  }
  const vm = fixture.vm as PersonViewModel | undefined;
  if (vm === undefined) {
    throw new Error(`${PERSON_SCREEN} ${fixture.name} is drawn from no view-model`);
  }
  return vm.status === 'ready' ? vm.data : null;
}

/** The pages the campaign sent, for a person page; null where the screen holds no person. */
function sentLinks(
  fixture: RegisteredFixture,
): { donate: string | null; volunteer: string | null } | null {
  const data = readyPerson(fixture);
  return data === null
    ? null
    : { donate: data.person.donateUrl, volunteer: data.person.volunteerUrl };
}

beforeAll(async () => {
  // The sheets drawn with the gesture library are a chunk of their own: loaded before the first
  // screen asks for them, so no load is still running when the file ends.
  await loadGestureParts();
  // The person page's Funding and Record blocks load on demand; loaded here, they are drawn on the
  // first render.
  await loadPersonFunding();
  await loadPersonRecord();
  // What draws a loaded person loads on demand as well.
  await loadPersonPage();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('no soliciting control beside funding', () => {
  it('the registry holds a person page with the section inline and one with "I\'ll help"', () => {
    // Without both, the cases below would hold for no fixture at all.
    const people = registeredFixtures([PERSON_SCREEN]).map(readyPerson);
    expect(people.filter((data) => data?.funding?.section != null)).not.toEqual([]);
    expect(people.filter((data) => data?.record?.section != null)).not.toEqual([]);
    expect(
      people.filter((data) => data !== null && data.funding !== null && data.soliciting),
    ).not.toEqual([]);
    expect(
      people.filter((data) => data !== null && data.record !== null && data.soliciting),
    ).not.toEqual([]);
  });

  for (const fixture of registeredFixtures(BESIDE_FUNDING_SCREENS)) {
    it(`${fixture.screenId} ${fixture.name}`, { timeout: DRAW_TIMEOUT_MS }, () => {
      const name = `${fixture.screenId} ${fixture.name}`;
      const drawn = draw(fixture);
      const ids = idsIn(drawn);
      if (holdsMoney(drawn, ids)) {
        expect(ids, name).not.toContain(ID.help);
      }
      expectCampaignLinks(drawn, sentLinks(fixture), name);
    });
  }
});

describe('the entry row stands where help is', () => {
  for (const fixture of registeredFixtures([PERSON_SCREEN])) {
    it(`${fixture.screenId} ${fixture.name}`, { timeout: DRAW_TIMEOUT_MS }, () => {
      const name = `${fixture.screenId} ${fixture.name}`;
      const data = readyPerson(fixture);
      const ids = idsIn(draw(fixture));
      if (data === null) {
        expect(ids, name).not.toContain(ID.entry);
        expect(ids, name).not.toContain(ID.recordEntry);
        return;
      }
      // "I'll help" is on the page when it is drawn, or when the view-model says the page draws it
      // (showsSolicitingControl), whichever comes first.
      const help = ids.includes(ID.help) || data.soliciting;
      for (const [block, entry, section] of [
        [data.funding, ID.entry, ID.section],
        [data.record, ID.recordEntry, ID.recordSection],
      ] as const) {
        if (block === null) {
          expect(ids, name).not.toContain(entry);
        } else if (help) {
          expect(ids, name).toContain(entry);
          expect(ids, name).not.toContain(section);
        } else {
          // With no "I'll help", the section is inline, beside Donate and Volunteer too (D-948).
          expect(ids, name).not.toContain(entry);
        }
      }
    });
  }
});

// The view-model's soliciting checks, on the registry's view-models: they load the screens with the
// Record and Funding blocks' states, so they run here, beside the unit cases of the view-model's own
// file.
describe('entry rows when soliciting', () => {
  it('the person fixtures agree', () => {
    const people = registeredFixtures([PERSON_SCREEN]).flatMap((fixture) => {
      const data = readyPerson(fixture);
      return data === null ? [] : [{ name: fixture.name, data }];
    });
    // Both answers are among them, or the case would prove nothing.
    expect(people.map(({ data }) => data.soliciting)).toContain(true);
    expect(people.map(({ data }) => data.soliciting)).toContain(false);
    for (const { name, data } of people) {
      expect(data.soliciting, name).toBe(
        showsSolicitingControl({ links: data.links, help: data.person.help }),
      );
    }
  });

  it('soliciting empties both sections', () => {
    const [entry] = registeredFixtures([PERSON_SCREEN]).filter(
      (fixture) => fixture.name === 'personSectionsEntry',
    );
    const data = entry === undefined ? null : readyPerson(entry);
    if (data === null) {
      throw new Error('the registry has no ready personSectionsEntry');
    }
    expect(data.soliciting).toBe(true);
    expect(data.record).toEqual({ href: `/c/${data.person.slug}/record`, section: null });
    expect(data.funding).toEqual({ href: `/c/${data.person.slug}/funding`, section: null });
  });
});

describe('own screens carry no call to act', () => {
  it("the design system's buttons are seen as they are drawn", { timeout: DRAW_TIMEOUT_MS }, () => {
    // Without this, a spy that saw nothing would let a Run button through.
    const [ready] = registeredFixtures(['c-slug-funding']).filter(
      (fixture) => fixture.name === 'personFundingReady',
    );
    if (ready === undefined) {
      throw new Error('the registry has no personFundingReady');
    }
    const button = vi.spyOn(buttonModule, 'Button');
    const ids = idsIn(draw(ready));
    expect(ids).toContain(ID.section);
    expect(button).toHaveBeenCalled();
  });

  for (const fixture of registeredFixtures(OWN_SCREENS)) {
    it(`${fixture.screenId} ${fixture.name}`, { timeout: DRAW_TIMEOUT_MS }, () => {
      const name = `${fixture.screenId} ${fixture.name}`;
      const button = vi.spyOn(buttonModule, 'Button');
      const drawn = draw(fixture);
      const variants = button.mock.calls.map(([props]) => props.variant);
      expect(variants, name).not.toContain('run');
      const ids = idsIn(drawn);
      for (const id of CALLS_TO_ACT) {
        expect(ids, name).not.toContain(id);
      }
      // The campaign's own Donate and Volunteer may stand under the section, as plain links.
      expectCampaignLinks(drawn, null, name);
    });
  }
});
