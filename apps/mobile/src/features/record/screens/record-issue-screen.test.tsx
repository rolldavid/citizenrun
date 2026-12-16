import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { JSX } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { NowOverrideContext } from '@/lib/now';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { Text } from '@/ui/components/text';
import { rule, size, space } from '@/ui/tokens';

import { publicPageVisitor } from '../view-models/public-page-states';
import * as fixtures from '../view-models/record-issue.fixtures';
import type {
  RecordIssueBody,
  RecordIssueReadyData,
  RecordIssueViewModel,
} from '../view-models/record-issue.types';
import { reportIdleSignedIn } from '../view-models/report-flow-states';

import { RecordIssueScreenView } from './record-issue-screen';

vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const FIXTURES: Readonly<Record<string, RecordIssueViewModel>> = fixtures;
const NOW = new Date('2026-11-15T17:00:00.000Z');
const COMPACT = [390, 844] as const;
const EXPANDED = [1440, 900] as const;

type ReadyModel = Extract<RecordIssueViewModel, { status: 'ready' }>;

function frame(vm: RecordIssueViewModel): JSX.Element {
  return (
    <NowOverrideContext.Provider value={NOW}>
      <RecordIssueScreenView vm={vm} />
    </NowOverrideContext.Provider>
  );
}

function draw(vm: RecordIssueViewModel, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(frame(vm), options);
  return screen.getByTestId('record.issue-screen');
}

function readyOf(vm: RecordIssueViewModel): ReadyModel {
  if (vm.status !== 'ready') {
    throw new Error('the fixture is not a ready state');
  }
  return vm;
}

function withData(vm: RecordIssueViewModel, over: Partial<RecordIssueReadyData>): ReadyModel {
  const ready = readyOf(vm);
  return { ...ready, data: { ...ready.data, ...over } };
}

function settle(): void {
  act(() => {
    vi.advanceTimersByTime(2_000);
  });
}

function nameOf(element: Element): string {
  return (element.getAttribute('aria-label') ?? element.textContent).trim();
}

function controls(): HTMLElement[] {
  return [...screen.queryAllByRole('button'), ...screen.queryAllByRole('link')];
}

function idsIn(root: HTMLElement): string[] {
  return [...root.querySelectorAll('[data-testid]')].map(
    (part) => part.getAttribute('data-testid') ?? '',
  );
}

function follows(before: Element, after: Element): boolean {
  return (before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

function styleOf(node: HTMLElement): string {
  return `${node.style.fontFamily} ${node.style.fontSize}`;
}

function stylesOf(roles: readonly Parameters<typeof Text>[0]['role'][]): string[] {
  cleanup();
  function Sample(): JSX.Element {
    return (
      <>
        {roles.map((role) => (
          <Text key={role} role={role} testID={`sample.${role}`}>
            {role}
          </Text>
        ))}
      </>
    );
  }
  renderWithProviders(<Sample />);
  return roles.map((role) => styleOf(screen.getByTestId(`sample.${role}`)));
}

afterEach(() => {
  vi.useRealTimers();
  setViewport(...COMPACT);
});

describe('RecordIssueScreenView', () => {
  it('renders every fixture', { timeout: 30_000 }, () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    expect(Object.keys(FIXTURES)).toHaveLength(22);
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      for (const [name, vm] of Object.entries(FIXTURES)) {
        const root = draw(vm);
        const at = `${name} ${String(viewport[0])}`;
        for (const leak of ['{{', 'record:', 'funding:', 'errors:', 'common:', 'profile:']) {
          expect(document.body.textContent, `${at}: ${leak}`).not.toContain(leak);
        }
        expect(screen.getByTestId('shell.app-bar-back'), at).toBeTruthy();
        if (vm.status === 'ready') {
          const headings = within(root).getAllByRole('heading', { level: 1 });
          expect(
            headings.map((h) => h.textContent),
            at,
          ).toEqual([vm.data.topic.topicName]);
          expect(screen.getByTestId('record.issue-share'), at).toBeTruthy();
          expect(screen.getByTestId('record.issue-tabs'), at).toBeTruthy();
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('directed rows count and family lines stand above the tabs', () => {
    draw(fixtures.recordIssueDirected);
    const family = screen.getByTestId('record.issue-family-0');
    const tabs = screen.getByTestId('record.issue-tabs');
    expect(follows(family, tabs)).toBe(true);
    const row0 = screen.getByTestId('record.vote-0');
    expect(row0.textContent).toContain('A measure that would');
    expect(row0.textContent).toContain('Counted under our rules.');
  });

  it('step one shows no direction', () => {
    draw(fixtures.recordIssueListed);
    const root = screen.getByTestId('record.issue-screen');
    expect(root.textContent).not.toContain('A measure that would');
    expect(root.textContent).not.toContain('Counted under our rules.');
  });

  it('a procedural row says so and a fast-track row is counted', () => {
    draw(fixtures.recordIssueProcedural);
    const row0 = screen.getByTestId('record.vote-0');
    expect(row0.textContent).toContain('A yes vote stopped this measure.');
    const row1 = screen.getByTestId('record.vote-1');
    expect(row1.textContent).toContain('Counted under our rules.');
  });

  it('lopsided', () => {
    draw(fixtures.recordIssueLopsided);
    const row1 = screen.getByTestId('record.vote-1');
    expect(row1.textContent).toContain('Lopsided vote');
    expect(row1.textContent).toContain(
      'Listed, not counted: fewer than 10% voted on the losing side.',
    );
  });

  it('larger tab', () => {
    draw(fixtures.recordIssueLarger);
    const largerTab = screen.getByTestId('record.issue-tabs-larger');
    expect(largerTab.getAttribute('aria-selected')).toBe('true');
    const row0 = screen.getByTestId('record.vote-0');
    expect(row0.textContent).toContain('"The department shall end fixture program A');
  });

  it('not voting is shown as recorded', () => {
    draw(fixtures.recordIssueNotVoting);
    expect(screen.getByTestId('record.vote-0').textContent).toContain('Absent');
    expect(screen.getByTestId('record.vote-1').textContent).toContain('Excused');
    expect(screen.getByTestId('record.vote-2').textContent).toContain('Did not vote');
  });

  it('under review hides the value for a held vote and keeps the vote for a held measure', () => {
    draw(fixtures.recordIssueVoteUnderReview);
    const heldVote = screen.getByTestId('record.vote-2');
    expect(heldVote.textContent).toContain('Under review');
    expect(heldVote.textContent).toContain('ZZ 103');
    expect(heldVote.textContent).not.toContain('Voted yes');
    expect(heldVote.textContent).not.toContain('Result:');

    draw(fixtures.recordIssueMeasureUnderReview);
    const heldMeasure = screen.getByTestId('record.vote-1');
    expect(heldMeasure.textContent).toContain('Voted yes');
    expect(heldMeasure.textContent).toContain('Under review');
    expect(heldMeasure.textContent).not.toContain('A measure that would');
  });

  it('no party line and unknown result', () => {
    draw(fixtures.recordIssueNoPartyTallies);
    expect(screen.getByTestId('record.vote-0').textContent).not.toContain('Democratic');

    draw(fixtures.recordIssueAllUnknown);
    expect(screen.getByTestId('record.vote-0').textContent).toContain('not known yet');
  });

  it('empty group and more failed', () => {
    draw(fixtures.recordIssueEmptyGroup);
    expect(screen.getByTestId('record.issue-none').textContent).toBe(
      'No listed votes on this topic.',
    );

    const onRetryMore = vi.fn<() => void>();
    const failed = readyOf(fixtures.recordIssueMoreFailed);
    draw(withData(failed, { votes: { ...failed.data.votes, onRetryMore } }));
    fireEvent.click(screen.getByTestId('record.issue-list-retry-more'));
    expect(onRetryMore).toHaveBeenCalledTimes(1);
  });

  it('vote after motion on every row', () => {
    draw(fixtures.recordIssueDirected);
    const data = readyOf(fixtures.recordIssueDirected).data;
    data.votes.items.forEach((_row, index) => {
      const node = screen.getByTestId(`record.vote-${String(index)}`);
      const text = node.textContent;
      expect(text.indexOf('Motion:')).toBeGreaterThanOrEqual(0);
      expect(text.indexOf('Voted')).toBeGreaterThan(text.indexOf('Motion:'));
    });
  });

  it('plain type only', () => {
    const allowed = stylesOf([
      'heading',
      'title',
      'body',
      'bodyStrong',
      'label',
      'caption',
      'captionStrong',
      'meta',
      'eyebrow',
    ]);
    const numerals = stylesOf([
      'numeralHero',
      'numeralDisplay',
      'numeralTitle',
      'numeralHeading',
      'display',
    ]).filter((s) => !allowed.includes(s));
    const root = draw(fixtures.recordIssueDirected);
    for (const node of root.querySelectorAll<HTMLElement>('[dir="auto"]')) {
      if (node.style.fontFamily === '') continue;
      const s = styleOf(node);
      expect(allowed, node.textContent).toContain(s);
      expect(numerals, node.textContent).not.toContain(s);
    }
  });

  it("order is the server's", () => {
    const ready = readyOf(fixtures.recordIssueDirected);
    const reversed = [...ready.data.votes.items].reverse();
    draw(withData(ready, { votes: { ...ready.data.votes, items: reversed } }));
    const first = screen.getByTestId('record.vote-0');
    const last = screen.getByTestId(`record.vote-${String(reversed.length - 1)}`);
    expect(first.textContent).toContain(reversed[0]?.measure.identifier ?? '');
    expect(last.textContent).toContain(reversed[reversed.length - 1]?.measure.identifier ?? '');
  });

  it('a soft rule splits each row from the one before it', () => {
    draw(fixtures.recordIssueDirected);
    const rows = screen.getAllByTestId(/^record\.vote-\d+$/u);
    expect(rows.length).toBeGreaterThan(1);
    rows.forEach((row, index) => {
      const cell = row.parentElement;
      if (cell === null) {
        throw new Error('a vote row stands in no cell');
      }
      const rules = [...cell.querySelectorAll<HTMLElement>('[aria-hidden="true"]')].filter(
        (node) => node.style.height === `${String(rule.hairline)}px` && !row.contains(node),
      );
      // The first row follows the header with no rule; every later row has one above it.
      expect(rules, `row ${String(index)}`).toHaveLength(index === 0 ? 0 : 1);
      const above = rules[0];
      if (above !== undefined) {
        expect(follows(above, row)).toBe(true);
      }
    });
  });

  it("the list stands a step wider than the column, so a vote's receipt row is drawn whole", () => {
    draw(fixtures.recordIssueDirected);
    const step = `${String(space.x2)}px`;
    // The receipt row's fill reaches a step past its words at each side.
    const receipt = screen.getByTestId('record.vote-0-receipt');
    const fill = receipt.parentElement;
    expect(fill?.style.marginLeft).toBe(`-${step}`);
    expect(fill?.style.marginRight).toBe(`-${step}`);
    // The list, which clips at its own edge, reaches as far past the column.
    const reach = screen.getByTestId('record.issue-list').parentElement;
    expect(reach?.style.marginLeft).toBe(`-${step}`);
    expect(reach?.style.marginRight).toBe(`-${step}`);
    // Each part of the list keeps the column's edge: the same step inside, and the column's width.
    const cell = screen.getByTestId('record.vote-0').parentElement;
    const footers = screen.getByTestId('record.footers').parentElement;
    for (const part of [cell, footers]) {
      expect(part?.style.paddingLeft).toBe(step);
      expect(part?.style.paddingRight).toBe(step);
      expect(part?.style.maxWidth).toBe(`${String(size.officeContent + 2 * space.x2)}px`);
    }
  });

  it('the detail sheet opens on receipt press and shows links, reports and share', () => {
    vi.useFakeTimers();
    draw(fixtures.recordIssueDirected);
    fireEvent.click(screen.getByTestId('record.vote-0-receipt'));
    settle();
    const detail = screen.getByTestId('record.vote-detail');
    expect(detail.textContent).toContain('Medium confidence');
    expect(detail.textContent).toContain('Tagged by an AI model');
    expect(within(detail).getByTestId('record.vote-detail-source').getAttribute('href')).toContain(
      'legislature.example.org',
    );
    expect(within(detail).getByTestId('record.vote-detail-measure').getAttribute('href')).toMatch(
      /^\/measures\//u,
    );
    expect(within(detail).getByTestId('record.vote-detail-report-vote')).toBeTruthy();
    expect(within(detail).getByTestId('record.vote-detail-report-label')).toBeTruthy();
    expect(within(detail).getByTestId('record.vote-detail-share')).toBeTruthy();

    // Logged out: one correction form link.
    draw(fixtures.recordIssueLoggedOut);
    fireEvent.click(screen.getByTestId('record.vote-0-receipt'));
    settle();
    const outDetail = screen.getByTestId('record.vote-detail');
    const form = within(outDetail).getByTestId('record.vote-detail-report-vote');
    expect(nameOf(form)).toBe('Report a problem with the correction form');
    expect(form.getAttribute('href')).toMatch(/\/support$/u);
    expect(within(outDetail).queryByTestId('record.vote-detail-report-label')).toBeNull();
  });

  it('report a label and recently reviewed error notice', () => {
    draw(fixtures.recordIssueReportLabel);
    const sheet = screen.getByTestId('record.report-sheet');
    expect(within(sheet).getByTestId('record.report-sheet-reason-wrong_value')).toBeTruthy();
    expect(within(sheet).getByTestId('record.report-sheet-reason-wrong_placement')).toBeTruthy();

    draw(fixtures.recordIssueRecentlyReviewed);
    const reviewed = screen.getByTestId('record.report-sheet');
    expect(within(reviewed).getByTestId('record.report-sheet-error').textContent).toContain(
      'This measure was reviewed in the last 30 days. A new report needs a different official page.',
    );
  });

  it('own screen carries no call to act', () => {
    for (const [name, vm] of Object.entries(FIXTURES)) {
      const root = draw(vm);
      const ids = idsIn(root);
      for (const id of [
        'person.donate',
        'person.volunteer',
        'person.help-button',
        'person.claim',
        'profile.message-button',
        'office.run-button',
      ]) {
        expect(ids, `${name}: ${id}`).not.toContain(id);
      }
      for (const control of controls()) {
        expect(nameOf(control), name).not.toMatch(
          /^(?:I'll help|Message|Claim|Run|Donate|Volunteer|Follow)\b/iu,
        );
      }
    }
  });

  it('focus lands on the fourth vote row', () => {
    draw(fixtures.recordIssueVoteFocused);
    expect(document.activeElement).toBe(screen.getByTestId('record.vote-3'));
  });

  it('body control draws a segmented control for short names and a select for long or many bodies', () => {
    const ready = readyOf(fixtures.recordIssueDirected);
    const onSelectBody = vi.fn<(key: string) => void>();
    const twoShort: readonly RecordIssueBody[] = [
      { bodyKey: 'zz-senate', name: 'Fixture Senate', stage: 'directed', asOf: '2026-11-01' },
      { bodyKey: 'zz-house', name: 'Fixture House', stage: 'directed', asOf: '2026-11-01' },
    ];
    draw(withData(ready, { bodies: twoShort, bodyKey: 'zz-senate', onSelectBody }));
    const seg = screen.getByTestId('record.issue-body');
    expect(within(seg).getAllByRole('radio')).toHaveLength(2);
    fireEvent.click(within(seg).getByRole('radio', { name: 'Fixture House' }));
    expect(onSelectBody).toHaveBeenCalledWith('zz-house');

    const longName: readonly RecordIssueBody[] = [
      { bodyKey: 'zz-senate', name: 'State Upper Chamber', stage: 'directed', asOf: '2026-11-01' },
      { bodyKey: 'zz-house', name: 'Fixture House', stage: 'directed', asOf: '2026-11-01' },
    ];
    draw(withData(ready, { bodies: longName, bodyKey: 'zz-senate', onSelectBody }));
    const select = screen.getByTestId('record.issue-body');
    expect(select.getAttribute('role')).toBe('combobox');

    // Five bodies are a select however short their names are.
    const five: readonly RecordIssueBody[] = ['A', 'B', 'C', 'D', 'E'].map((letter) => ({
      bodyKey: `zz-body-${letter.toLowerCase()}`,
      name: `Body ${letter}`,
      stage: 'directed',
      asOf: '2026-11-01',
    }));
    draw(withData(ready, { bodies: five, bodyKey: 'zz-body-a', onSelectBody }));
    expect(screen.getByTestId('record.issue-body').getAttribute('role')).toBe('combobox');
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
  });

  it('logged out, not found, stale and 130% text scale', () => {
    const onReady = vi.fn<() => void>();
    draw(
      withData(fixtures.recordIssueLoggedOut, {
        publicPage: { ...publicPageVisitor, onReady },
      }),
    );
    expect(onReady).toHaveBeenCalledTimes(1);

    draw(fixtures.recordIssueNotFound);
    expect(screen.getByTestId('record.not-found').textContent).toContain(
      'That page is not available.',
    );

    vi.useFakeTimers();
    draw(fixtures.recordIssueStale);
    expect(screen.getByTestId('record.issue-family-0-report').textContent).toBe(
      'Needs a connection',
    );
    expect(screen.getByTestId('record.issue-family-0-report').getAttribute('aria-disabled')).toBe(
      'true',
    );
    fireEvent.click(screen.getByTestId('record.vote-0-receipt'));
    settle();
    const staleDetail = screen.getByTestId('record.vote-detail');
    expect(within(staleDetail).getByTestId('record.vote-detail-report-vote').textContent).toBe(
      'Needs a connection',
    );

    vi.useRealTimers();
    const scaled = draw(fixtures.recordIssueDirected, { textScale: 1.3 });
    for (const node of scaled.querySelectorAll<HTMLElement>('[dir="auto"]')) {
      expect(node.style.height).toBe('');
      expect(node.style.maxHeight).toBe('');
    }
  });

  it('owner reply controls and error/offline states', () => {
    const onOpen = vi.fn<(id: string) => void>();
    const ready = readyOf(fixtures.recordIssueDirected);
    draw(
      withData(ready, {
        section: {
          ...ready.data.section,
          reply: {
            issueId: null,
            text: '',
            status: 'idle',
            errorCode: null,
            otherTopics: [],
            onOpen,
            onSave: () => undefined,
            onRemove: () => undefined,
            onClose: () => undefined,
          },
          report: reportIdleSignedIn,
        },
      }),
    );
    fireEvent.click(screen.getByTestId('record.issue-reply-edit'));
    expect(onOpen).toHaveBeenCalledWith(ready.data.topic.issueId);

    const onRetry = vi.fn<() => void>();
    draw({ status: 'error', code: 'internal', onRetry });
    fireEvent.click(screen.getByTestId('record.issue-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    draw({ status: 'offline', onRetry });
    fireEvent.click(screen.getByTestId('record.issue-retry'));
    expect(onRetry).toHaveBeenCalledTimes(2);
  });
});
