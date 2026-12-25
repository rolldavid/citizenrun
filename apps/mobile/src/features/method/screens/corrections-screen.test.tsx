import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement, useImperativeHandle } from 'react';
import type { JSX, ReactElement, ReactNode, Ref } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { publicPageVisitor } from '@/features/record/fixtures';
import { NowOverrideContext } from '@/lib/now';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { size } from '@/ui/tokens';

import * as fixtures from '../view-models/corrections.fixtures';
import type { CorrectionsViewModel } from '../view-models/corrections.types';

import { CorrectionsScreenView } from './corrections-screen';

/** What the list hands the list library, as far as the stand-in reads it. */
type Handed = {
  ref?: Ref<unknown>;
  data?: readonly unknown[] | null;
  renderItem?: (info: { item: unknown; index: number; target: 'Cell' }) => ReactNode;
  keyExtractor?: (item: unknown, index: number) => string;
  ListHeaderComponent?: ReactNode;
  ListFooterComponent?: ReactNode;
};

// jsdom lays nothing out, so the library draws a header and a footer and no item there. A stand-in
// that draws every item takes its place: the cases below read the rows.
vi.mock('@shopify/flash-list', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  function StandIn(props: Handed): ReactElement {
    const { ref, data, renderItem, keyExtractor } = props;
    // The stand-in draws no scroll element, so there is nothing to scroll and no node to give.
    useImperativeHandle(
      ref,
      () => ({ scrollToOffset: () => undefined, getScrollableNode: () => null }),
      [],
    );
    const items = data ?? [];
    return createElement(
      'div',
      { 'data-stand-in': 'list' },
      createElement('div', { 'data-part': 'header' }, props.ListHeaderComponent),
      items.map((item, index) =>
        createElement(
          'div',
          { key: keyExtractor?.(item, index) ?? String(index), 'data-cell': index },
          renderItem?.({ item, index, target: 'Cell' }),
        ),
      ),
      createElement('div', { 'data-part': 'footer' }, props.ListFooterComponent),
    );
  }
  return { ...actual, FlashList: StandIn };
});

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

const FIXTURES: Readonly<Record<string, CorrectionsViewModel>> = fixtures;
const NOW = new Date('2026-11-20T17:00:00.000Z');
const COMPACT = [390, 844] as const;
const EXPANDED = [1440, 900] as const;

const LEAD = 'Changes to labels and corrections in force, newest first.';
const NONE = 'No changes recorded yet.';

type ReadyModel = Extract<CorrectionsViewModel, { status: 'ready' }>;
type Entry = ReadyModel['data']['items']['items'][number];

function frame(vm: CorrectionsViewModel): JSX.Element {
  return (
    <NowOverrideContext.Provider value={NOW}>
      <CorrectionsScreenView vm={vm} />
    </NowOverrideContext.Provider>
  );
}

/** Renders the screen from one view-model, in place of whatever was drawn before. */
function draw(vm: CorrectionsViewModel, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(frame(vm), options);
  return screen.getByTestId('corrections.screen');
}

/** The same log around other entries. */
function withItems(
  vm: ReadyModel,
  items: readonly Entry[],
  over: Partial<ReadyModel['data']['items']> = {},
): ReadyModel {
  return { ...vm, data: { ...vm.data, items: { ...vm.data.items, items, ...over } } };
}

/** The rows of the log, in the order drawn. */
function rows(): HTMLElement[] {
  return screen.queryAllByTestId(/^corrections\.item-\d+$/u);
}

describe('CorrectionsScreenView', () => {
  it('renders every fixture', { timeout: 30_000 }, () => {
    expect(Object.keys(FIXTURES).sort()).toEqual([
      'correctionsEmpty',
      'correctionsError',
      'correctionsList',
      'correctionsLoading',
      'correctionsLoggedOut',
      'correctionsMoreFailed',
      'correctionsNotFound',
      'correctionsOffline',
      'correctionsRecord',
      'correctionsRecordOnly',
      'correctionsStale',
    ]);
    for (const [viewport, theme] of [
      [COMPACT, 'light'],
      [EXPANDED, 'dark'],
    ] as const) {
      setViewport(viewport[0], viewport[1]);
      for (const [name, vm] of Object.entries(FIXTURES)) {
        const root = draw(vm, { theme });
        for (const leak of [
          '{{',
          'method:',
          'funding:',
          'record:',
          'errors:',
          'common:',
          'record.',
        ]) {
          expect(document.body.textContent, `${name}: ${leak}`).not.toContain(leak);
        }
        // One level 1 heading in every state: the bar's title.
        expect(
          within(root)
            .getAllByRole('heading', { level: 1 })
            .map((heading) => heading.textContent),
          name,
        ).toEqual(['Corrections']);
        // The typed shell is gone.
        expect(document.querySelector('[data-testid$="typed-shell"]'), name).toBeNull();
        if (vm.status !== 'ready') {
          expect(root.textContent, name).not.toContain(LEAD);
          expect(rows(), name).toHaveLength(0);
          continue;
        }
        // The lead and the way to the method page stand over the log in every ready state.
        expect(root.textContent, name).toContain(LEAD);
        const how = within(root).getByTestId('corrections.how');
        expect(how.textContent, name).toBe('How we count');
        expect(how.getAttribute('href'), name).toBe(vm.data.howHref);
        const row = how.querySelector<HTMLElement>('[style*="min-height"]');
        expect(row?.style.minHeight, name).toBe('44px');
        expect(rows(), name).toHaveLength(vm.data.items.items.length);
      }
    }
  });

  it('loading, not found, error and offline', () => {
    setViewport(...COMPACT);
    const loading = draw(fixtures.correctionsLoading);
    expect(loading.querySelector('[aria-busy="true"]')).not.toBeNull();

    const missing = draw(fixtures.correctionsNotFound);
    expect(within(missing).getByTestId('corrections.not-found').textContent).toContain(
      'That page is not available.',
    );
    expect(within(missing).getByTestId('corrections.not-found-action').getAttribute('href')).toBe(
      '/explore',
    );

    const onRetry = vi.fn<() => void>();
    const failed = draw({ ...fixtures.correctionsError, onRetry });
    expect(failed.textContent).toContain("This didn't load.");
    fireEvent.click(within(failed).getByTestId('corrections.screen-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    const offline = draw({ ...fixtures.correctionsOffline, onRetry });
    expect(offline.textContent).toContain('No connection.');
    fireEvent.click(within(offline).getByTestId('corrections.screen-retry'));
    expect(onRetry).toHaveBeenCalledTimes(2);

    // Shown from the cache with no connection: the offline line stands under the bar.
    const stale = 'No connection. This may be out of date.';
    expect(draw(fixtures.correctionsStale).textContent).toContain(stale);
    expect(draw(fixtures.correctionsList).textContent).not.toContain(stale);
  });

  it('order kept', () => {
    setViewport(...COMPACT);
    const sent = fixtures.correctionsList.data.items.items;
    draw(fixtures.correctionsList);
    const drawn = rows();
    expect(drawn.map((row) => row.getAttribute('data-testid'))).toEqual(
      sent.map((_entry, index) => `corrections.item-${String(index)}`),
    );
    // Each row names what changed and leads to its page, in the order the entries were sent.
    const subjects = drawn.map((row, index) =>
      within(row).getByTestId(`corrections.item-${String(index)}-subject`),
    );
    expect(subjects.map((subject) => subject.textContent)).toEqual(
      sent.map((entry) => entry.item.subject.name),
    );
    expect(subjects.map((subject) => subject.getAttribute('href'))).toEqual(
      sent.map((entry) => entry.href),
    );
    expect(drawn.map((row) => /[A-Z][a-z]+ \d{1,2}, 2026/u.exec(row.textContent)?.[0])).toEqual([
      'November 18, 2026',
      'November 12, 2026',
      'November 4, 2026',
      'October 28, 2026',
    ]);
    // Each row opens with its day in words, ahead of what changed.
    const days = [
      'Wednesday, November 18, 2026',
      'Thursday, November 12, 2026',
      'Wednesday, November 4, 2026',
      'Wednesday, October 28, 2026',
    ];
    drawn.forEach((row, index) => {
      const day = days[index] ?? '';
      const subject = subjects[index];
      const opening = within(row).getAllByText(day)[0];
      expect(opening?.textContent, String(index)).toBe(day);
      expect(
        opening !== undefined && subject !== undefined
          ? opening.compareDocumentPosition(subject) & Node.DOCUMENT_POSITION_FOLLOWING
          : 0,
        String(index),
      ).not.toBe(0);
    });
    // The two kinds read their own sentences.
    expect(drawn[0]?.textContent).toContain('Label changed on');
    expect(drawn[1]?.textContent).toContain(
      'after a report. The next data update will carry the correction.',
    );

    // Sent in another order, drawn in that order: the screen sorts nothing.
    draw(withItems(fixtures.correctionsList, [...sent].reverse()));
    expect(
      rows().map(
        (row, index) =>
          within(row).getByTestId(`corrections.item-${String(index)}-subject`).textContent,
      ),
    ).toEqual([...sent].reverse().map((entry) => entry.item.subject.name));

    // An entry with no sentence, or one this build has no words for, is left out; the rest keep
    // their order.
    const [first, second, third] = sent;
    if (first === undefined || second === undefined || third === undefined) {
      throw new Error('the fixture has fewer than three entries');
    }
    const unworded = {
      ...second,
      item: {
        ...second.item,
        // A sentence a later release sends, which this build cannot word.
        line: { ...third.item.line, template: 'record.not_in_this_build' },
      },
    } as unknown as Entry;
    const unsent = { ...third, item: { ...third.item, line: null } } as unknown as Entry;
    draw(withItems(fixtures.correctionsList, [first, unworded, unsent, third]));
    expect(
      rows().map(
        (row, index) =>
          within(row).getByTestId(`corrections.item-${String(index)}-subject`).textContent,
      ),
    ).toEqual([first.item.subject.name, third.item.subject.name]);
  });

  it('record changes join the list', () => {
    setViewport(...COMPACT);
    const sent = fixtures.correctionsRecord.data.items.items;
    draw(fixtures.correctionsRecord);
    const drawn = rows();
    // Measure label changes and record corrections among the committee entries, in the order sent.
    expect(drawn).toHaveLength(6);
    const subjects = drawn.map((row, index) =>
      within(row).getByTestId(`corrections.item-${String(index)}-subject`),
    );
    expect(subjects.map((subject) => subject.textContent)).toEqual(
      sent.map((entry) => entry.item.subject.name),
    );
    // Each subject leads to its own page: a measure's, or a committee's.
    expect(subjects.map((subject) => subject.getAttribute('href'))).toEqual(
      sent.map((entry) => entry.item.subject.href),
    );
    expect(subjects.map((subject) => subject.getAttribute('href'))).toEqual([
      '/measures/us-2027-hr-9901-0a1b2c3d',
      '/committees/C99999901',
      '/measures/us-2027-hr-9901-0a1b2c3d',
      '/committees/C99999902',
      '/committees/C99999903',
      '/committees/C99999904',
    ]);
    expect(drawn.map((row) => /[A-Z][a-z]+ \d{1,2}, 2027/u.exec(row.textContent)?.[0])).toEqual([
      'March 14, 2027',
      'March 12, 2027',
      'March 10, 2027',
      'March 8, 2027',
      'March 5, 2027',
      'March 2, 2027',
    ]);
    // A measure's label change reads what the label was and what it is, with the reason.
    expect(drawn[0]?.textContent).toContain(
      'Fixture Topic A to Fixture Topic A, counted as a measure that would expand fixture program A, reason: an edit to the published rubric.',
    );
    // A record correction reads the same sentence a money correction does.
    expect(drawn[2]?.textContent).toContain(
      'after a report. The next data update will carry the correction.',
    );
    // The change of a topic placement reads its two phrases.
    expect(drawn[3]?.textContent).toContain(
      'on the list for Fixture Topic A to not on the list for Fixture Topic A, reason: an upheld report.',
    );
    // A person's page is led to the same way: the row follows the address it was sent.
    const [first] = sent;
    if (first === undefined) {
      throw new Error('the fixture has no entry');
    }
    const person: Entry = {
      ...first,
      href: '/c/fixture-person',
      item: {
        ...first.item,
        subject: { ...first.item.subject, name: 'Fixture Person', href: '/c/fixture-person' },
      },
    };
    draw(withItems(fixtures.correctionsRecord, [person]));
    const led = screen.getByTestId('corrections.item-0-subject');
    expect(led.textContent).toBe('Fixture Person');
    expect(led.getAttribute('href')).toBe('/c/fixture-person');
  });

  it('funding off', () => {
    setViewport(...COMPACT);
    const sent = fixtures.correctionsRecordOnly.data.items.items;
    const root = draw(fixtures.correctionsRecordOnly);
    // The measure entries alone: the same list, with no committee in it.
    const drawn = rows();
    expect(drawn).toHaveLength(sent.length);
    expect(sent).toHaveLength(3);
    for (const [index, row] of drawn.entries()) {
      const subject = within(row).getByTestId(`corrections.item-${String(index)}-subject`);
      expect(subject.getAttribute('href')).toMatch(/^\/measures\//u);
    }
    expect(root.querySelector('a[href^="/committees/"]')).toBeNull();
    expect(drawn[2]?.textContent).toContain(
      "no label to Fixture Topic A, reason: a new version of the measure's text.",
    );
  });

  it('nothing about the reporter', () => {
    setViewport(...COMPACT);
    const sent = fixtures.correctionsList.data.items.items;
    // Fields no entry carries, as a careless server might add them: none is read.
    const private_ = {
      reporter: 'Fixture Reporter Name',
      reporterHandle: 'fixture_reporter_handle',
      requester: 'Fixture Requester Name',
      note: 'Fixture private note of the reviewer',
      reportId: '01890000-0000-7000-8000-00000000beef',
    };
    const marked = sent.map((entry) => ({
      ...entry,
      item: Object.assign({}, entry.item, private_),
    }));
    const root = draw(withItems(fixtures.correctionsList, marked));
    expect(rows()).toHaveLength(sent.length);
    for (const value of Object.values(private_)) {
      expect(document.body.innerHTML).not.toContain(value);
    }
    // No row offers a report, an avatar or a person's page.
    expect(root.querySelector('img')).toBeNull();
    expect(root.querySelector('a[href^="/u/"], a[href^="/users/"]')).toBeNull();
    for (const row of rows()) {
      expect(within(row).queryAllByRole('button')).toHaveLength(0);
      expect(within(row).getAllByRole('link')).toHaveLength(1);
    }
  });

  it('empty sentence', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      const root = draw(fixtures.correctionsEmpty);
      const none = within(root).getByTestId('corrections.none');
      expect(none.textContent).toBe(NONE);
      // Under the lead, and with no drawing: nothing on the screen is larger than an interface
      // icon (the bar's arrow, and the mark the list keeps for a pull to refresh).
      const lead = within(root).getByText(LEAD);
      expect(lead.compareDocumentPosition(none)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(root.querySelector('img')).toBeNull();
      for (const drawing of root.querySelectorAll('svg')) {
        expect(Number(drawing.getAttribute('width'))).toBeLessThanOrEqual(size.icon.standard);
      }
      // The state that draws a chair has a title of its own; this one has none.
      expect(within(root).queryAllByRole('heading')).toHaveLength(1);
      expect(rows()).toHaveLength(0);
    }
    // A log with entries never says it has none.
    draw(fixtures.correctionsList);
    expect(screen.queryByTestId('corrections.none')).toBeNull();
    expect(document.body.textContent).not.toContain(NONE);
  });

  it('more failed', () => {
    setViewport(...COMPACT);
    const onRetryMore = vi.fn<() => void>();
    const root = draw(
      withItems(fixtures.correctionsMoreFailed, fixtures.correctionsMoreFailed.data.items.items, {
        onRetryMore,
      }),
    );
    // The entries that loaded stay, and the notice under them offers another try.
    expect(rows()).toHaveLength(fixtures.correctionsMoreFailed.data.items.items.length);
    const retry = within(root).getByTestId('corrections.list-retry-more');
    expect(retry.textContent).toBe('Try again');
    const notice = retry.closest('[role="alert"], [role="status"]');
    expect(notice).not.toBeNull();
    const last = rows().at(-1);
    if (last === undefined) {
      throw new Error('the log has no row');
    }
    expect(last.compareDocumentPosition(retry)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    fireEvent.click(retry);
    expect(onRetryMore).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('corrections.none')).toBeNull();
  });

  it('logged out', () => {
    setViewport(...COMPACT);
    const onReady = vi.fn<() => void>();
    const vm: ReadyModel = {
      ...fixtures.correctionsLoggedOut,
      data: {
        ...fixtures.correctionsLoggedOut.data,
        publicPage: { ...publicPageVisitor, onReady },
      },
    };
    cleanup();
    const view = renderWithProviders(frame(vm));
    expect(onReady).toHaveBeenCalledTimes(1);
    view.rerender(frame({ ...vm, refreshing: true }));
    expect(onReady).toHaveBeenCalledTimes(1);
    // A visitor reads the same log, and nothing on it prompts for the app.
    const visitor = screen.getByTestId('corrections.screen').textContent;
    expect(document.querySelector('[data-testid^="nudge"]')).toBeNull();
    expect(draw(fixtures.correctionsList).textContent).toBe(visitor);
  });
});
