import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { JSX } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { publicPageVisitor } from '@/features/record/fixtures';
import { NowOverrideContext } from '@/lib/now';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';

import * as fixtures from '../view-models/committee.fixtures';
import type { CommitteeReadyData, CommitteeViewModel } from '../view-models/committee.types';

import { CommitteeScreenView } from './committee-screen';
import { loadCommitteePage } from '../components/committee-page-loader';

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

const FIXTURES: Readonly<Record<string, CommitteeViewModel>> = fixtures;
const NOW = new Date('2026-11-02T17:00:00.000Z');
const COMPACT = [390, 844] as const;
const EXPANDED = [1440, 900] as const;

type ReadyModel = Extract<CommitteeViewModel, { status: 'ready' }>;

function frame(vm: CommitteeViewModel): JSX.Element {
  return (
    <NowOverrideContext.Provider value={NOW}>
      <CommitteeScreenView vm={vm} />
    </NowOverrideContext.Provider>
  );
}

/** Renders the screen from one view-model, in place of whatever was drawn before. */
function draw(vm: CommitteeViewModel, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(frame(vm), options);
  return screen.getByTestId('committee.screen');
}

function readyOf(vm: CommitteeViewModel): ReadyModel {
  if (vm.status !== 'ready') {
    throw new Error('the fixture is not a ready state');
  }
  return vm;
}

function withData(vm: CommitteeViewModel, over: Partial<CommitteeReadyData>): ReadyModel {
  const ready = readyOf(vm);
  return { ...ready, data: { ...ready.data, ...over } };
}

/** What a screen reader calls an element: its label, or the words in it. */
function nameOf(element: Element): string {
  return (element.getAttribute('aria-label') ?? element.textContent).trim();
}

function controls(): HTMLElement[] {
  return [...screen.queryAllByRole('button'), ...screen.queryAllByRole('link')];
}

/** The ids inside `root`, in the order drawn. */
function idsIn(root: HTMLElement): string[] {
  return [...root.querySelectorAll('[data-testid]')].map(
    (part) => part.getAttribute('data-testid') ?? '',
  );
}

/** The blocks of the page, in the order the page draws them. */
const BLOCKS = [
  'committee.header',
  'committee.kind',
  'committee.topics',
  'committee.facts',
  'committee.totals',
  'committee.transfers',
  'committee.registrant',
  'committee.links',
  'committee.links-0',
] as const;

// What draws the loaded screen arrives on demand: loaded first, every case draws it at once.
beforeAll(async () => {
  await loadCommitteePage();
}, 60_000);

describe('CommitteeScreenView', () => {
  it('renders every fixture', { timeout: 30_000 }, () => {
    const errors = vi.spyOn(console, 'error');
    expect(Object.keys(FIXTURES)).toHaveLength(19);
    for (const [viewport, theme] of [
      [COMPACT, 'light'],
      [EXPANDED, 'dark'],
    ] as const) {
      setViewport(viewport[0], viewport[1]);
      for (const [name, vm] of Object.entries(FIXTURES)) {
        const root = draw(vm, { theme });
        for (const leak of ['{{', 'funding:', 'record:', 'errors:', 'common:', 'money.']) {
          expect(document.body.textContent, `${name}: ${leak}`).not.toContain(leak);
        }
        for (const control of controls()) {
          expect(nameOf(control), name).not.toBe('');
          expect(control.getAttribute('data-testid') ?? '', `${name}: ${nameOf(control)}`).toMatch(
            /^[a-z0-9-]+\.[a-z0-9-]+$/u,
          );
        }
        // One level 1 heading: the committee's name once it is known, the bar's words before.
        const headings = screen.getAllByRole('heading', { level: 1 });
        expect(headings, name).toHaveLength(1);
        if (vm.status === 'ready') {
          const { committee } = vm.data;
          expect(headings[0]?.textContent, name).toBe(committee.name);
          expect(
            within(screen.getByTestId('committee.header')).getByText(committee.fecId),
            name,
          ).toBeTruthy();
          // The bar still says what kind of page this is, as plain words.
          expect(screen.getAllByText('Committee').length, name).toBeGreaterThanOrEqual(1);
          // The blocks stand in one order, and a block with nothing to show is not drawn.
          const ids = idsIn(root);
          const drawn = BLOCKS.filter((id) => ids.includes(id));
          expect(
            drawn.map((id) => ids.indexOf(id)),
            name,
          ).toEqual(drawn.map((id) => ids.indexOf(id)).sort((a, b) => a - b));
          expect(ids.includes('committee.registrant'), name).toBe(committee.registrant !== null);
          expect(ids.includes('committee.topics'), name).toBe(
            committee.topics.some((topic) => !topic.underReview),
          );
          expect(ids.includes('committee.facts'), name).toBe(committee.facts.length > 0);
          expect(ids.includes('committee.transfers'), name).toBe(committee.transfers.length > 0);
          // Nothing says how the page was made, how much of a filing was read or whom to tell.
          expect(root.textContent, name).not.toMatch(
            /report a|under review|our reading|shown here|changes|not shown|read from|bulk/i,
          );
          expect(root.querySelector('a[href^="/how-we-count"]'), name).toBeNull();
        } else {
          expect(headings[0]?.textContent, name).toBe('Committee');
          expect(screen.queryByTestId('committee.header'), name).toBeNull();
        }
      }
    }
    setViewport(...COMPACT);
    expect(errors).not.toHaveBeenCalled();
  });

  it('loading, not found, error and offline', () => {
    setViewport(...COMPACT);
    const loading = draw(fixtures.committeeLoading);
    expect(loading.querySelectorAll('[role="progressbar"]').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByTestId('committee.header')).toBeNull();

    draw(fixtures.committeeNotFound);
    const missing = screen.getByTestId('committee.not-found');
    expect(within(missing).getByText('That page is not available.')).toBeTruthy();
    expect(screen.getByTestId('committee.not-found-action').getAttribute('href')).toBe('/explore');

    const onRetry = vi.fn<() => void>();
    draw({ status: 'error', code: 'internal', onRetry });
    expect(screen.getByText("This didn't load.")).toBeTruthy();
    fireEvent.click(screen.getByTestId('committee.screen-retry'));
    draw({ status: 'offline', onRetry });
    expect(screen.getByText('No connection.')).toBeTruthy();
    fireEvent.click(screen.getByTestId('committee.screen-retry'));
    expect(onRetry).toHaveBeenCalledTimes(2);

    draw(fixtures.committeeStale);
    expect(screen.getByText('No connection.')).toBeTruthy();
    expect(screen.getByTestId('committee.header')).toBeTruthy();
  });

  it('the committee page names no person', { timeout: 30_000 }, () => {
    setViewport(...COMPACT);
    for (const [name, vm] of Object.entries(FIXTURES)) {
      const root = draw(vm);
      // No person row and no avatar.
      expect(root.querySelector('[role="img"]'), name).toBeNull();
      expect(root.querySelector('img'), name).toBeNull();
      for (const id of idsIn(root)) {
        expect(id, name).not.toMatch(/^(?:person|profile|office)\./u);
      }
      // No way from here to a person's or a user's page, but the one a campaign committee is of.
      const own =
        vm.status === 'ready' && vm.data.committee.campaignOf
          ? `/c/${vm.data.committee.campaignOf.slug}/funding`
          : null;
      for (const link of root.querySelectorAll('a[href]')) {
        const href = link.getAttribute('href') ?? '';
        if (href === own) {
          continue;
        }
        expect(href, name).not.toMatch(/^\/(?:c|u)\//u);
      }
      if (vm.status === 'ready') {
        // The counts of officeholders are counts: the note says so, and no name stands by them.
        expect(screen.queryByTestId('committee.reach')?.textContent ?? '', name).not.toMatch(
          /Dana Fixture|Carol Wynn/u,
        );
      }
    }
  });

  it('says where the money comes from, one period at a time', () => {
    draw(fixtures.committeeSources);
    const block = screen.getByTestId('committee.sources');
    expect(within(block).getByRole('heading', { name: 'Where money comes from' })).toBeTruthy();
    expect(block.textContent).toContain('Named gifts to this committee: $4,150,000.');
    fireEvent.click(within(block).getByRole('radio', { name: '2023-24' }));
    const older = screen.getByTestId('committee.sources');
    expect(older.textContent).toContain('Named gifts to this committee: $3,880,000.');
    expect(older.textContent).not.toContain('$4,150,000');
  });

  it('gives the reason and no table where too few donors can be grouped, and no block without any', () => {
    draw(fixtures.committeeFewDonors);
    const block = screen.getByTestId('committee.sources');
    expect(block.textContent).toContain('Too few donors in any one industry to show this.');
    expect(screen.queryByTestId('committee.sources-table')).toBeNull();
    expect(screen.queryByTestId('committee.sources-period')).toBeNull();
    draw(fixtures.committeeReady);
    expect(screen.queryByTestId('committee.sources')).toBeNull();
    expect(screen.queryByTestId('committee.lobbying')).toBeNull();
  });

  it("says whose campaign committee it is in the place of the sources, and leads to that person's page", () => {
    draw(fixtures.committeeOwnCampaign);
    const block = screen.getByTestId('committee.campaign');
    expect(block.textContent).toBe(
      "Where money comes fromThis is a campaign committee of Dana Fixture. The whole campaign's money is shown together on their page.Dana Fixture's funding",
    );
    const link = within(block).getByRole('link', { name: "Dana Fixture's funding" });
    expect(link.getAttribute('href')).toBe('/c/dana-fixture/funding');
    expect(screen.queryByTestId('committee.sources')).toBeNull();
    // With a period that has sources the block is theirs.
    const sources = readyOf(fixtures.committeeSources);
    draw(
      withData(sources, {
        committee: {
          ...sources.data.committee,
          campaignOf: { name: 'Dana Fixture', slug: 'dana-fixture' },
        },
      }),
    );
    expect(screen.getByTestId('committee.sources')).toBeTruthy();
    expect(screen.queryByTestId('committee.campaign')).toBeNull();
  });

  it('shows pay and expenses to a state in two columns', () => {
    draw(fixtures.committeeSources);
    const table = screen.getByTestId('committee.lobbying-0-table');
    for (const name of ['Year', 'Pay to lobbyists', 'Expenses']) {
      expect(within(table).getByRole('columnheader', { name })).toBeTruthy();
    }
    expect(table.textContent).toContain('$182,500');
    expect(table.textContent).toContain('Not known yet');
  });

  it('opens with 20 transfers and brings more when asked, the first new one with the focus', () => {
    draw(fixtures.committeeSources);
    const rows = () => screen.getAllByText(/^Fixture Transfer Committee \d+$/u);
    expect(rows()).toHaveLength(20);
    const more = screen.getByRole('button', { name: 'Show more: Transfers to other committees' });
    fireEvent.click(more);
    expect(rows()).toHaveLength(40);
    expect(document.activeElement?.textContent).toBe('Fixture Transfer Committee 21 2025-26');
    fireEvent.click(screen.getByTestId('committee.transfers-more'));
    expect(rows()).toHaveLength(45);
    expect(screen.queryByTestId('committee.transfers-more')).toBeNull();
    draw(fixtures.committeeSuperPac);
    expect(screen.queryByTestId('committee.transfers-more')).toBeNull();
  });

  it('the registration stands before the links', () => {
    const ids = idsIn(draw(fixtures.committeeRegistrant));
    expect(ids.indexOf('committee.links')).toBeGreaterThan(ids.indexOf('committee.registrant'));
    const block = screen.getByTestId('committee.registrant');
    expect(within(block).getByRole('heading', { name: 'Lobbying registration' })).toBeTruthy();
    const name = within(block).getByTestId('committee.registrant-name');
    const codes = within(block).getByTestId('committee.registrant-codes');
    expect(name.textContent).toBe('Registrant Fixture Advocacy Group LLC');
    expect(codes.textContent).toBe('Issue codes it reported BUD, HCR, and TAX');
    expect(block.querySelector('a, svg, img')).toBeNull();
  });

  it('no block without a registrant', () => {
    draw(fixtures.committeeReady);
    expect(screen.queryByTestId('committee.registrant')).toBeNull();
    expect(screen.queryByText('Lobbying registration')).toBeNull();
  });

  it('issue codes nobody read have no row', () => {
    const vm = readyOf(fixtures.committeeRegistrant);
    const { committee } = vm.data;
    if (committee.registrant === null) throw new Error('missing registrant');
    for (const issueCodes of [null, []]) {
      draw(
        withData(vm, {
          committee: { ...committee, registrant: { ...committee.registrant, issueCodes } },
        }),
      );
      expect(screen.getByTestId('committee.registrant-name')).toBeTruthy();
      expect(screen.queryByTestId('committee.registrant-codes')).toBeNull();
    }
  });

  it('transfers lead to committees that have a page', () => {
    setViewport(...COMPACT);
    draw(fixtures.committeeSuperPac);
    const table = screen.getByTestId('committee.transfers');
    const transfers = readyOf(fixtures.committeeSuperPac).data.committee.transfers;
    const paged = transfers[0];
    const plain = transfers[1];
    const link = within(table).getByTestId('committee.transfers-to-0');
    expect(link.textContent).toBe(paged?.to.name);
    expect(link.getAttribute('href')).toBe(`/committees/${paged?.to.fecId ?? ''}`);
    // A committee with no page is plain words.
    expect(
      within(table)
        .getByText(plain?.to.name ?? '')
        .closest('a'),
    ).toBeNull();
    expect(within(table).queryByTestId('committee.transfers-to-1')).toBeNull();
    // In the order sent.
    expect(table.textContent.indexOf(paged?.to.name ?? '')).toBeLessThan(
      table.textContent.indexOf(plain?.to.name ?? ''),
    );
  });

  it('all unknown: nothing is put in the place of what nobody knows, and no block says so', () => {
    setViewport(...COMPACT);
    const root = draw(fixtures.committeeAllUnknown);
    expect(screen.queryByTestId('committee.kind')).toBeNull();
    expect(screen.queryByTestId('committee.totals-reported')).toBeNull();
    expect(root.textContent).not.toMatch(/not known yet|\$0/u);
    expect(screen.queryByTestId('committee.facts')).toBeNull();
    expect(screen.queryByTestId('committee.transfers')).toBeNull();
    // What is known still stands: its name and its official page.
    expect(screen.getByTestId('committee.header')).toBeTruthy();
    expect(screen.getByTestId('committee.links-0')).toBeTruthy();
  });

  it('reported totals stand in blocks on a wide window, each unknown value a whole tag', () => {
    setViewport(...EXPANDED);
    const ready = readyOf(fixtures.committeeReady);
    const [first, ...rest] = ready.data.committee.reported;
    if (first === undefined) throw new Error('the fixture has no period');
    draw(
      withData(ready, {
        committee: {
          ...ready.data.committee,
          reported: [{ ...first, ieCents: 1_250_000, ieThrough: null }, ...rest],
        },
      }),
    );
    // Five columns have no room for the unknown tag in each: the rows are blocks, as on a phone.
    const reported = screen.getByTestId('committee.totals-reported');
    expect(reported.getAttribute('role')).toBe('list');
    expect(within(reported).queryAllByRole('columnheader')).toHaveLength(0);
    const periods = readyOf(fixtures.committeeReady).data.committee.reported.length;
    expect(within(reported).getAllByRole('listitem')).toHaveLength(periods);
    expect(within(reported).getAllByText('not known yet').length).toBeGreaterThanOrEqual(1);
    // The table of four columns stays a table.
    expect(screen.getByTestId('committee.reach').getAttribute('role')).toBe('table');
    setViewport(...COMPACT);
  });

  it('a line this build has no words for leaves one plain note', () => {
    setViewport(...COMPACT);
    const ready = readyOf(fixtures.committeeSuperPac);
    const [first, ...rest] = ready.data.committee.facts;
    if (first === undefined) {
      throw new Error('the fixture has no fact');
    }
    const newer = { ...first, line: { ...first.line, template: 'money.not_in_this_build' } };
    const note = 'Some lines need a newer version of the app.';
    draw(
      withData(ready, {
        committee: {
          ...ready.data.committee,
          facts: [newer, ...rest],
        } as typeof ready.data.committee,
      }),
    );
    // The fact is left out, and the note is a caption line in the secondary color: no notice box.
    expect(screen.getByTestId('committee.facts').textContent).not.toContain('not_in_this_build');
    const lines = screen.getAllByText(note);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.style.fontSize).toBe('13px');
    expect(lines[0]?.closest('[role="status"], [role="alert"], [role="note"]')).toBeNull();
    // A page with nothing left out carries no note.
    draw(fixtures.committeeSuperPac);
    expect(screen.queryByText(note)).toBeNull();
  });

  it('logged out', () => {
    setViewport(...COMPACT);
    const onReady = vi.fn<() => void>();
    const vm = withData(fixtures.committeeLoggedOut, {
      publicPage: { ...publicPageVisitor, onReady },
    });
    cleanup();
    const view = renderWithProviders(frame(vm));
    expect(onReady).toHaveBeenCalledTimes(1);
    view.rerender(frame({ ...vm, refreshing: true }));
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).not.toMatch(/correction form|report a/i);
  });

  it('a link into the page lands once', () => {
    setViewport(...COMPACT);
    const base = readyOf(fixtures.committeeSuperPac);
    const target = base.data.committee.facts[1]?.reportTarget;
    if (target === null || target === undefined) {
      throw new Error('the fixture has no fact that can be reported');
    }
    cleanup();
    const view = renderWithProviders(
      frame(withData(base, { focus: { param: 'fact', value: target.targetKey } })),
    );
    const facts = screen.getByTestId('committee.facts');
    expect(document.activeElement?.contains(facts)).toBe(true);
    expect(document.activeElement).not.toBe(document.body);
    // A later answer does not move the reader back.
    screen.getByTestId('committee.links-0').focus();
    view.rerender(
      frame(
        withData(base, {
          focus: { param: 'fact', value: target.targetKey },
          committee: { ...base.data.committee },
        }),
      ),
    );
    expect(document.activeElement).toBe(screen.getByTestId('committee.links-0'));

    // A link that names the committee itself opens its page at the top.
    draw(withData(base, { focus: { param: 'platform', value: '' } }));
    expect(document.activeElement).toBe(document.body);

    // An item the page does not have is ignored.
    draw(withData(base, { focus: { param: 'fact', value: 'entity_link:none' } }));
    expect(screen.getByTestId('committee.facts')).toBeTruthy();
    expect(document.activeElement).toBe(document.body);
  });

  it('its topics by name, in the order sent, and a held one left out', () => {
    setViewport(...COMPACT);
    const listed = readyOf(fixtures.committeeListed);
    const [first, second, third] = listed.data.committee.topics;
    if (first === undefined || second === undefined || third === undefined) {
      throw new Error('the fixture has fewer than three topics');
    }
    draw(listed);
    const names = () =>
      screen.getAllByTestId(/^committee\.topic-\d+$/u).map((entry) => entry.textContent);
    expect(names()).toEqual([first, second, third].map((topic) => topic.topicName));
    // Why it is there is not said, and nothing is drawn or pressed for a topic.
    const block = screen.getByTestId('committee.topics');
    expect(block.textContent).not.toMatch(/because|on this topic's list/i);
    expect(block.querySelectorAll('svg, img, a, [role="button"]')).toHaveLength(0);
    draw(
      withData(listed, {
        committee: {
          ...listed.data.committee,
          topics: [first, { ...second, underReview: true }, third],
        },
      }),
    );
    expect(names()).toEqual([first.topicName, third.topicName]);
    expect(screen.queryByTestId('committee.topic-1')).toBeNull();
    // The one placement of the fixture, held: no block at all.
    draw(fixtures.committeeTopicUnderReview);
    expect(screen.queryByTestId('committee.topics')).toBeNull();
  });

  it('no list, no block', () => {
    setViewport(...COMPACT);
    draw(fixtures.committeeReady);
    expect(screen.queryByTestId('committee.topics')).toBeNull();
    expect(screen.queryByText('Topics')).toBeNull();
    expect(screen.queryAllByTestId(/^committee\.topic-/u)).toHaveLength(0);
  });

  it('focus a topic', () => {
    setViewport(...COMPACT);
    cleanup();
    const view = renderWithProviders(frame(fixtures.committeeTopicFocus));
    // The reader lands on the second topic.
    expect(document.activeElement).toBe(screen.getByTestId('committee.topic-1'));
    expect(document.activeElement?.textContent).toBe('Fixture Topic B');
    // A later answer does not move the reader back.
    screen.getByTestId('committee.links-0').focus();
    const focused = readyOf(fixtures.committeeTopicFocus);
    view.rerender(frame(withData(focused, { committee: { ...focused.data.committee } })));
    expect(document.activeElement).toBe(screen.getByTestId('committee.links-0'));

    // A topic the committee is not on is ignored.
    draw(withData(focused, { focus: { param: 'topic', value: 'transit' } }));
    expect(screen.getByTestId('committee.topics')).toBeTruthy();
    expect(document.activeElement).toBe(document.body);
  });
});
