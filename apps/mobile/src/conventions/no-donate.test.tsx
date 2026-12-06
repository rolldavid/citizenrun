import { cleanup } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { SCREEN_FIXTURES } from '@/features/dev';
import { personSectionFixtures } from '@/features/funding';
import { loadPersonFunding, personFixtures } from '@/features/profile';
import type { PersonViewModel } from '@/features/profile';
import { renderWithProviders, setViewport } from '@/test/render';
import * as buttonModule from '@/ui/components/button';
import { loadGestureParts } from '@/ui/components/gesture-parts-loader';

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

// TEST-no-donate-beside-funding, its screen half (D-948): Funding never stands beside the app's own
// "I'll help" control, and the person's Funding screen carries no call to act. The campaign's own
// Donate and Volunteer links may stand beside Funding, as plain links to the campaign's https pages.
// Every fixture the screen registry holds for the person's page and the person's Funding screen is
// drawn, so a fixture added later falls under these cases without a change here.

const PERSON_SCREEN = 'c-slug';
const FUNDING_SCREEN = 'c-slug-funding';

const ID = {
  section: 'funding.section',
  entry: 'person.funding-entry',
  help: 'person.help-button',
  donate: 'person.donate',
  volunteer: 'person.volunteer',
} as const;

/** The controls that ask the reader to act for or with a person; none stands on the Funding screen. */
const CALLS_TO_ACT: readonly string[] = [
  ID.help,
  'person.claim',
  'profile.message-button',
  'office.run-button',
];

const COMPACT = [390, 844] as const;
/** One screen drawn from its fixture, on a runner much slower than a laptop. */
const DRAW_TIMEOUT_MS = 20_000;

// The page's own states, then its Funding block's, which the funding feature holds.
const PERSON_VMS: Readonly<Record<string, PersonViewModel>> = {
  ...personFixtures,
  ...personSectionFixtures,
};

/** The fixtures the registry holds for a screen; a screen missing from it fails here. */
function fixturesOf(screen: string): readonly string[] {
  const entry = SCREEN_FIXTURES[screen];
  if (entry === undefined) {
    throw new Error(`the screen registry has no ${screen}`);
  }
  return entry.fixtures;
}

/** Draws one registered fixture as the registry draws it, and answers the document it is in. */
function draw(screen: string, fixture: string): Document {
  const drawn = SCREEN_FIXTURES[screen]?.render(fixture) ?? null;
  if (drawn === null) {
    throw new Error(`${screen} draws nothing for ${fixture}`);
  }
  setViewport(...COMPACT);
  renderWithProviders(drawn);
  // A sheet stands outside the screen's own view, so the whole document is read.
  return document;
}

/** The ids drawn, in the whole document. */
function idsIn(drawn: Document): string[] {
  return [...drawn.querySelectorAll('[data-testid]')].map(
    (element) => element.getAttribute('data-testid') ?? '',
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
function readyPerson(
  fixture: string,
): Extract<PersonViewModel, { status: 'ready' }>['data'] | null {
  const vm = PERSON_VMS[fixture];
  if (vm === undefined) {
    throw new Error(
      `${PERSON_SCREEN} registers ${fixture}, which the profile fixtures do not hold`,
    );
  }
  return vm.status === 'ready' ? vm.data : null;
}

beforeAll(async () => {
  // The sheets drawn with the gesture library are a chunk of their own: loaded before the first
  // screen asks for them, so no load is still running when the file ends.
  await loadGestureParts();
  // The person page's Funding block loads on demand; loaded here, it is drawn on the first render.
  await loadPersonFunding();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('no soliciting control beside funding', () => {
  it('the registry holds a person page with the section inline and one with "I\'ll help"', () => {
    // Without both, the cases below would hold for no fixture at all.
    const names = fixturesOf(PERSON_SCREEN);
    expect(names.filter((name) => readyPerson(name)?.funding?.section != null)).not.toEqual([]);
    expect(
      names.filter((name) => {
        const data = readyPerson(name);
        return data !== null && data.funding !== null && data.soliciting;
      }),
    ).not.toEqual([]);
  });

  for (const fixture of fixturesOf(PERSON_SCREEN)) {
    it(`${PERSON_SCREEN} ${fixture}`, { timeout: DRAW_TIMEOUT_MS }, () => {
      const name = `${PERSON_SCREEN} ${fixture}`;
      const data = readyPerson(fixture);
      const drawn = draw(PERSON_SCREEN, fixture);
      const ids = idsIn(drawn);
      if (ids.includes(ID.section)) {
        expect(ids, name).not.toContain(ID.help);
      }
      expectCampaignLinks(
        drawn,
        data === null
          ? null
          : { donate: data.person.donateUrl, volunteer: data.person.volunteerUrl },
        name,
      );
    });
  }

  for (const fixture of fixturesOf(FUNDING_SCREEN)) {
    it(`${FUNDING_SCREEN} ${fixture}`, { timeout: DRAW_TIMEOUT_MS }, () => {
      const name = `${FUNDING_SCREEN} ${fixture}`;
      const ids = idsIn(draw(FUNDING_SCREEN, fixture));
      if (ids.includes(ID.section)) {
        expect(ids, name).not.toContain(ID.help);
      }
    });
  }
});

describe('the entry row stands where help is', () => {
  for (const fixture of fixturesOf(PERSON_SCREEN)) {
    it(`${PERSON_SCREEN} ${fixture}`, { timeout: DRAW_TIMEOUT_MS }, () => {
      const name = `${PERSON_SCREEN} ${fixture}`;
      const data = readyPerson(fixture);
      const ids = idsIn(draw(PERSON_SCREEN, fixture));
      if (data === null || data.funding === null) {
        expect(ids, name).not.toContain(ID.entry);
        return;
      }
      // "I'll help" is on the page when it is drawn, or when the view-model says the page draws it
      // (showsSolicitingControl), whichever comes first.
      const help = ids.includes(ID.help) || data.soliciting;
      if (help) {
        expect(ids, name).toContain(ID.entry);
        expect(ids, name).not.toContain(ID.section);
      } else {
        // With no "I'll help", Funding is inline, beside Donate and Volunteer too (D-948).
        expect(ids, name).not.toContain(ID.entry);
      }
    });
  }
});

describe('own screens carry no call to act', () => {
  it("the design system's buttons are seen as they are drawn", { timeout: DRAW_TIMEOUT_MS }, () => {
    // Without this, a spy that saw nothing would let a Run button through.
    const button = vi.spyOn(buttonModule, 'Button');
    const ids = idsIn(draw(FUNDING_SCREEN, 'personFundingReady'));
    expect(ids).toContain(ID.section);
    expect(button).toHaveBeenCalled();
  });

  for (const fixture of fixturesOf(FUNDING_SCREEN)) {
    it(`${FUNDING_SCREEN} ${fixture}`, { timeout: DRAW_TIMEOUT_MS }, () => {
      const name = `${FUNDING_SCREEN} ${fixture}`;
      const button = vi.spyOn(buttonModule, 'Button');
      const drawn = draw(FUNDING_SCREEN, fixture);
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
