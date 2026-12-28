import { itemUrl } from '@citizenrun/shared/record';
import {
  act,
  cleanup,
  configure,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { NowOverrideContext } from '@/lib/now';
import {
  apiError,
  configureTestApiClient,
  installApiStub,
  json,
  TEST_API_ORIGIN,
} from '@/test/api-stub';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { renderHookWithClient } from '@/test/render-hook';
import { openSharing, takeShared } from '@/test/shares';
import { Text } from '@/ui/components/text';
import { radius, size, space } from '@/ui/tokens';

import { publicPageVisitor } from '../view-models/public-page-states';
import {
  DANA,
  HOUSE,
  LEE,
  NEWER_LINE,
  SENATE,
  TOPIC_A,
  body,
  personDetail,
  quote,
  record,
  topic,
} from '../view-models/record-fixture-builders';
import { recordIssueParams } from '../view-models/record-issue.build';
import * as fixtures from '../view-models/record-issue.fixtures';
import type {
  RecordIssueBody,
  RecordIssueReadyData,
  RecordIssueViewModel,
} from '../view-models/record-issue.types';
import { reportIdleSignedIn } from '../view-models/report-flow-states';
import { useRecordIssueViewModel } from '../view-models/use-record-issue-view-model';
import { voteRow } from '../view-models/vote-fixture-builders';

import { RecordIssueScreenView, useRecordIssueScreenModel } from './record-issue-screen';
import { loadRecordIssuePage } from '../components/record-issue-page-loader';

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

function frame(
  vm: RecordIssueViewModel,
  requestedGroup: RecordIssueReadyData['group'] | null = null,
  requestedBody: string | null = null,
): JSX.Element {
  return (
    <NowOverrideContext.Provider value={NOW}>
      <RecordIssueScreenView
        vm={vm}
        requestedBody={requestedBody}
        requestedGroup={requestedGroup}
      />
    </NowOverrideContext.Provider>
  );
}

/** Run the live view-model with the test client and draw each answer with the screen providers. */
function drawLinkedIssue(input: Parameters<typeof useRecordIssueScreenModel>[0]) {
  let show: (vm: RecordIssueViewModel) => void;
  function Screen(): JSX.Element {
    const [vm, setVm] = useState<RecordIssueViewModel>({ status: 'loading' });
    useEffect(() => {
      show = setVm;
    }, []);
    return frame(vm, input.group, input.body);
  }
  renderWithProviders(<Screen />);
  return renderHookWithClient(
    (slug: string) => {
      const vm = useRecordIssueScreenModel({ ...input, slug });
      useEffect(() => {
        show(vm);
      }, [vm]);
      return vm;
    },
    { initialProps: input.slug },
  );
}

function delayReply(path: string, bodyKey: string | null = null): () => void {
  const stubbed = globalThis.fetch;
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.stubGlobal('fetch', async (request: RequestInfo | URL, init?: RequestInit) => {
    const response = await stubbed(request, init);
    const url = new URL(request instanceof Request ? request.url : request, TEST_API_ORIGIN);
    if (url.pathname === path && url.searchParams.get('bodyKey') === bodyKey) await gate;
    return response;
  });
  return release;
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

beforeEach(() => {
  setViewport(...COMPACT);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  setViewport(...COMPACT);
});

// What draws the loaded screen arrives on demand: loaded first, every case draws it at once.
beforeAll(async () => {
  await loadRecordIssuePage();
}, 60_000);

// These cases follow several pages of a list, which a busy machine does not do in a second.
configure({ asyncUtilTimeout: 5_000 });

/** The group of votes on show: the marked tab, or the ordinary votes where there is no choice. */
function groupShown(): string {
  if (screen.queryByTestId('record.issue-tabs') === null) return 'votes';
  const larger = screen.getByTestId('record.issue-tabs-larger');
  return larger.getAttribute('aria-selected') === 'true' ? 'larger' : 'votes';
}

describe('RecordIssueScreenView', () => {
  it('renders every fixture', { timeout: 30_000 }, () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    expect(Object.keys(FIXTURES)).toEqual([
      'recordIssueLoading',
      'recordIssueDirected',
      'recordIssueListed',
      'recordIssueProcedural',
      'recordIssueLopsided',
      'recordIssueLarger',
      'recordIssueNotVoting',
      'recordIssueTextChanged',
      'recordIssueVoteUnderReview',
      'recordIssueMeasureUnderReview',
      'recordIssueNoPartyTallies',
      'recordIssueAllUnknown',
      'recordIssueEmptyGroup',
      'recordIssueMoreFailed',
      'recordIssueNotFound',
      'recordIssueLoggedOut',
      'recordIssueError',
      'recordIssueOffline',
      'recordIssueStale',
      'recordIssueVoteFocused',
      'recordIssueReportLabel',
      'recordIssueRecentlyReviewed',
      'recordIssueTwoBodies',
      'recordIssueLocal',
      'recordLegistarVotes',
      'recordMinutesVotes',
    ]);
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
          // One group of votes needs no choice of groups.
          expect(screen.queryByTestId('record.issue-tabs') !== null, at).toBe(
            vm.data.topic.largerCount >= 1 || vm.data.group === 'larger',
          );
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('directed rows count and family lines stand above the votes', () => {
    draw(fixtures.recordIssueDirected);
    const family = screen.getByTestId('record.issue-family-0');
    expect(screen.queryByTestId('record.issue-tabs')).toBeNull();
    const row0 = screen.getByTestId('record.vote-0');
    expect(follows(family, row0)).toBe(true);
    expect(row0.textContent).toContain('A measure that would');
    expect(row0.textContent).toContain('Counted under our rules.');
  });

  it('step one shows no direction', () => {
    for (const vm of [fixtures.recordIssueListed, fixtures.recordIssueLocal]) {
      const root = draw(vm);
      expect(root.textContent).not.toContain('A measure that would');
      expect(root.textContent).not.toContain('Counted under our rules.');
      expect(root.textContent).not.toContain('Listed, not counted');
      expect(screen.queryByTestId(/^record\.issue-family-\d+$/u)).toBeNull();
    }
  });

  it('local rows', () => {
    setViewport(360, 740);
    const vm = readyOf(fixtures.recordIssueLocal);
    draw(vm, { textScale: 1.3, theme: 'dark' });
    const expected = [
      [
        'Tuesday, September 15, 2026',
        'Voted yes',
        '7 yes, 0 no. Result: Adopted.',
        'Approved 7-0.',
      ],
      ['Tuesday, August 4, 2026', 'Voted no', '5 yes, 2 no. Result: Adopted.'],
      ['Wednesday, June 17, 2026', 'Voted yes', '6 yes, 0 no. Result: Adopted.', 'Approved 6-0.'],
    ] as const;
    expect(screen.getAllByTestId(/^record\.vote-\d+$/u)).toHaveLength(expected.length);
    expected.forEach(([date, vote, tally, ...markers], index) => {
      const row = screen.getByTestId(`record.vote-${String(index)}`);
      const measure = vm.data.votes.items[index]?.measure;
      if (!measure) throw new Error('expected a council measure');
      const lines = [
        `${measure.identifier} "${measure.title}"`,
        `${date} · Fixture City Council`,
        'Motion: Adopt',
        vote,
        tally,
        ...markers,
      ];
      expect(nameOf(row)).toBe(lines.join(' '));
      expect([...row.querySelectorAll('[dir="auto"]')].map((node) => node.textContent)).toEqual([
        ...lines,
        'Official record · fixturecity.example.org',
      ]);
    });
  });

  it('an unknown local line leaves the vote and a single note at the foot', () => {
    const vm = readyOf(fixtures.recordIssueLocal);
    const votes = vm.data.votes;
    const items = votes.items.map((row) =>
      row.localLine === null ? row : { ...row, localLine: NEWER_LINE },
    );
    const root = draw(withData(vm, { votes: { ...votes, items } }));
    expect(root.textContent).not.toContain('Approved ');
    expect(screen.getByTestId('record.vote-0').textContent).toContain('Voted yes');
    expect(
      within(screen.getByTestId('record.footers')).getByText(
        'Some lines need a newer version of the app.',
      ),
    ).toBeDefined();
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

  it('vote after motion', () => {
    for (const vm of [fixtures.recordIssueDirected, fixtures.recordIssueLocal]) {
      draw(vm);
      readyOf(vm).data.votes.items.forEach((_row, index) => {
        const node = screen.getByTestId(`record.vote-${String(index)}`);
        for (const text of [node.textContent, nameOf(node)]) {
          expect(text.indexOf('Motion:')).toBeGreaterThanOrEqual(0);
          expect(text.indexOf('Voted')).toBeGreaterThan(text.indexOf('Motion:'));
        }
      });
    }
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
      if (/^[\d,]+ of [\d,]+$/u.test(node.textContent)) {
        // The topic's counts are the one figure set in number type.
        expect(stylesOf(['numeralHeading']), node.textContent).toContain(s);
        continue;
      }
      expect(allowed, node.textContent).toContain(s);
      expect(numerals, node.textContent).not.toContain(s);
    }
  });

  it("order is the server's", () => {
    for (const vm of [fixtures.recordIssueDirected, fixtures.recordIssueLocal]) {
      const ready = readyOf(vm);
      const reversed = [...ready.data.votes.items].reverse();
      draw(withData(ready, { votes: { ...ready.data.votes, items: reversed } }));
      const rows = screen.getAllByTestId(/^record\.vote-\d+$/u);
      expect(rows).toHaveLength(reversed.length);
      reversed.forEach((row, index) => {
        expect(rows[index]).toBe(screen.getByTestId(`record.vote-${String(index)}`));
        expect(rows[index]?.textContent).toContain(row.measure.identifier);
      });
    }
  });

  it('each vote stands on a card of its own, apart from the next', () => {
    draw(fixtures.recordIssueDirected);
    const rows = screen.getAllByTestId(/^record\.vote-\d+$/u);
    expect(rows.length).toBeGreaterThan(1);
    for (const row of rows) {
      const card = row.firstElementChild;
      if (!(card instanceof HTMLElement)) throw new Error('a vote row draws nothing');
      expect(card.style.borderTopLeftRadius).toBe(`${String(radius.row)}px`);
      expect(row.parentElement?.style.paddingBottom).toBe(`${String(space.x3)}px`);
    }
  });

  it("the list stands a step wider than the column, so a vote's receipt row is drawn whole", () => {
    draw(fixtures.recordIssueDirected);
    const step = `${String(space.x2)}px`;
    // The receipt row's fill reaches a step past its words at each side.
    const receipt = screen.getByTestId('record.vote-0-receipt');
    expect(receipt.style.marginLeft).toBe(`-${step}`);
    expect(receipt.style.marginRight).toBe(`-${step}`);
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

  it('a vote that has no card keeps the link to it while sharing is open', () => {
    vi.useFakeTimers();
    openSharing();
    const vm = readyOf(fixtures.recordIssueVoteUnderReview);
    const onShare = vi.fn<(url: string) => void>();
    const { section } = vm.data;
    draw({
      ...vm,
      data: { ...vm.data, section: { ...section, share: { ...section.share, onShare } } },
    });
    const at = vm.data.votes.items.findIndex((row) => row.option === null);
    fireEvent.click(screen.getByTestId(`record.vote-${String(at)}-receipt`));
    settle();
    fireEvent.click(screen.getByTestId('record.vote-detail-share'));
    expect(takeShared()).toBeNull();
    expect(onShare).toHaveBeenCalledWith(vm.data.votes.items[at]?.itemUrl);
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

  it('two bodies', () => {
    setViewport(360, 740);
    const onSelectBody = vi.fn<(key: string) => void>();
    draw(withData(fixtures.recordIssueTwoBodies, { onSelectBody }), { textScale: 1.3 });
    const control = screen.getByRole('radiogroup', { name: 'Record' });
    expect(control).toBe(screen.getByTestId('record.issue-body'));
    expect(
      within(control)
        .getAllByRole('radio')
        .map((cell) => [
          nameOf(cell),
          cell.getAttribute('aria-checked'),
          cell.getAttribute('data-testid'),
        ]),
    ).toEqual([
      ['Fixture Senate', 'true', 'record.issue-body-zz-senate'],
      ['Fixture House', 'false', 'record.issue-body-zz-house'],
    ]);
    const senate = screen.getByTestId('record.issue-family-0-body');
    const house = screen.getByTestId('record.issue-family-1-body');
    expect(senate.textContent).toBe('Fixture Senate');
    expect(house.textContent).toBe('Fixture House');
    expect(follows(screen.getByTestId('record.issue-person'), senate)).toBe(true);
    expect(follows(senate, house)).toBe(true);
    expect(follows(house, control)).toBe(true);
    const rows = screen.getAllByTestId(/^record\.vote-\d+$/u);
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(follows(control, row)).toBe(true);
      expect(row.textContent).toContain('Fixture Senate');
      expect(row.textContent).not.toContain('Fixture House');
    }
    fireEvent.click(screen.getByTestId('record.issue-body-zz-house'));
    expect(onSelectBody).toHaveBeenCalledTimes(1);
    expect(onSelectBody).toHaveBeenCalledWith('zz-house');
  });

  it('removes the quote and its source link from both places when history returns a hold', async () => {
    const issue = { ...TOPIC_A, issueId: 'climate' };
    const words = quote({ topic: issue });
    const held = quote({ topic: issue, quote: '', underReview: true });
    const path = `/v1/people/${DANA.id}`;
    configureTestApiClient();
    installApiStub([
      { method: 'GET', path: `/v1/people/${DANA.slug}`, reply: json(200, personDetail()) },
      {
        method: 'GET',
        path: `${path}/record`,
        reply: json(200, record({ topics: [topic({ topic: issue, ownWords: words })] })),
      },
      {
        method: 'GET',
        path: `${path}/record/climate/votes`,
        reply: json(200, { items: [], nextCursor: null }),
      },
      {
        method: 'GET',
        path: `${path}/quotes`,
        reply: json(200, { items: [held], nextCursor: null }),
      },
    ]);
    drawLinkedIssue({
      slug: DANA.slug,
      issueId: issue.issueId,
      body: null,
      group: null,
      focus: null,
    });
    await waitFor(() => {
      expect(screen.getByTestId('record.issue-quote').textContent).toContain(words.quote);
      expect(screen.getByTestId('record.issue-quote-source').getAttribute('href')).toBe(
        words.sourceUrl,
      );
    });
    fireEvent.click(screen.getByTestId('record.issue-quote-history'));
    await waitFor(() => {
      for (const id of ['record.issue-quote', 'record.quote-history-0']) {
        expect(screen.getByTestId(id).textContent).toContain('Under review');
        expect(screen.getByTestId(id).textContent).not.toContain(words.quote);
        expect(screen.queryByTestId(`${id}-source`)).toBeNull();
      }
    });
  });

  it('draws the requested Senate votes after changing people from the House', async () => {
    const issue = { ...TOPIC_A, issueId: 'climate' };
    configureTestApiClient();
    const api = installApiStub(
      [DANA, LEE].flatMap((person) => {
        const path = `/v1/people/${person.id}/record`;
        return [
          {
            method: 'GET',
            path: `/v1/people/${person.slug}`,
            reply: json(200, personDetail({ person })),
          },
          {
            method: 'GET',
            path,
            reply: json(
              200,
              record({
                person,
                bodies: [body({ body: SENATE }), body({ body: HOUSE })],
                topics: [topic({ person, topic: issue, listedCount: 2 })],
              }),
            ),
          },
          {
            method: 'GET',
            path: `${path}/climate/votes`,
            reply: ({ query }) =>
              json(200, {
                items: [
                  voteRow({
                    person,
                    topic: issue,
                    body: query.bodyKey === HOUSE.key ? HOUSE : SENATE,
                  }),
                ],
                nextCursor: null,
              }),
          },
        ];
      }),
    );
    const page = drawLinkedIssue({
      slug: DANA.slug,
      issueId: issue.issueId,
      body: SENATE.key,
      group: 'votes',
      focus: null,
    });
    await waitFor(() => {
      expect(screen.getByTestId('record.vote-0').textContent).toContain(SENATE.name);
    });
    fireEvent.click(screen.getByTestId('record.issue-body-zz-house'));
    await waitFor(() => {
      expect(screen.getByTestId('record.vote-0').textContent).toContain(HOUSE.name);
    });
    page.rerender(LEE.slug);
    await waitFor(() => {
      expect(screen.getByTestId('record.issue-person').textContent).toContain(LEE.name);
      expect(screen.getByTestId('record.vote-0').textContent).toContain(SENATE.name);
      expect(screen.getByTestId('record.issue-body-zz-senate').getAttribute('aria-checked')).toBe(
        'true',
      );
    });
    expect(
      api.requests
        .filter(({ path }) => path === `/v1/people/${LEE.id}/record/climate/votes`)
        .map(({ query }) => query.bodyKey),
    ).toEqual([SENATE.key]);
  });

  it.each(['votes', 'larger'] as const)(
    'opens a shared vote from an earlier office in %s after paging through the current body',
    async (group) => {
      const issue = { ...TOPIC_A, issueId: 'climate' };
      const target = voteRow({ n: 110, topic: issue, body: HOUSE, group, date: '2022-04-14' });
      const link = itemUrl({
        targetType: 'member_vote',
        targetKey: `${target.rollCallKey}|${DANA.key}`,
        personSlug: DANA.slug,
        committeeFecId: null,
        issueId: issue.issueId,
      });
      expect(link).toBe(target.itemUrl);
      const params = recordIssueParams(
        Object.fromEntries(new URL(link, TEST_API_ORIGIN).searchParams),
      );
      expect(params).toEqual({
        focus: { param: 'vote', value: target.rollCallKey },
        body: null,
        group: null,
      });
      const data = record({
        bodies: [
          body({ body: SENATE }),
          body({ body: HOUSE, relation: 'prior_office', years: { from: 2019, to: 2022 } }),
        ],
        topics: [topic({ topic: issue, listedCount: 5, largerCount: group === 'larger' ? 3 : 1 })],
      });
      const path = `/v1/people/${DANA.id}/record`;
      const votesPath = `${path}/${issue.issueId}/votes`;
      configureTestApiClient();
      const api = installApiStub([
        { method: 'GET', path: `/v1/people/${DANA.slug}`, reply: json(200, personDetail()) },
        { method: 'GET', path, reply: json(200, data) },
        {
          method: 'GET',
          path: votesPath,
          reply: ({ query }) => {
            if (query.bodyKey === HOUSE.key) {
              if (query.group !== group) return json(200, { items: [], nextCursor: null });
              if (query.cursor === undefined) {
                return json(200, {
                  items: [
                    voteRow({ n: 109, topic: issue, body: HOUSE, group, date: '2022-05-18' }),
                  ],
                  nextCursor: 'house-next',
                });
              }
              return json(200, { items: [target], nextCursor: null });
            }
            if (query.group === 'larger') {
              return json(200, {
                items: [voteRow({ n: 103, topic: issue, group: 'larger' })],
                nextCursor: null,
              });
            }
            const first = query.cursor === undefined;
            return json(200, {
              items: [voteRow({ n: first ? 101 : 102, topic: issue })],
              nextCursor: first ? 'second' : null,
            });
          },
        },
      ]);
      drawLinkedIssue({ slug: DANA.slug, issueId: issue.issueId, ...params });
      await waitFor(() => {
        const row = screen.getByTestId('record.vote-1');
        expect(row.textContent).toContain(target.measure.identifier);
        expect(row.getAttribute('tabindex')).toBe('-1');
        expect(document.activeElement).toBe(row);
      });
      expect(screen.getByTestId('record.issue-body-zz-house').getAttribute('aria-checked')).toBe(
        'true',
      );
      expect(screen.getByTestId(`record.issue-tabs-${group}`).getAttribute('aria-selected')).toBe(
        'true',
      );
      expect(
        api.requests
          .filter((request) => request.path === votesPath)
          .map(({ query }) => [query.bodyKey, query.group, query.cursor]),
      ).toEqual([
        [SENATE.key, 'votes', undefined],
        [SENATE.key, 'votes', 'second'],
        [SENATE.key, 'larger', undefined],
        [HOUSE.key, 'votes', undefined],
        ...(group === 'larger' ? [[HOUSE.key, 'larger', undefined]] : []),
        [HOUSE.key, group, 'house-next'],
      ]);
    },
  );

  it.each([
    { name: 'no larger bills', largerCount: 0, group: null },
    { name: 'a larger bill', largerCount: 1, group: null },
    { name: 'a votes-only link', largerCount: 1, group: 'votes' },
  ] as const)(
    'resumes a shared House vote lookup after retrying the first Senate page with $name',
    async ({ largerCount, group }) => {
      const issue = { ...TOPIC_A, issueId: 'climate' };
      const target = voteRow({ n: 110, topic: issue, body: HOUSE, date: '2022-04-14' });
      const data = record({
        bodies: [body({ body: SENATE }), body({ body: HOUSE, relation: 'prior_office' })],
        topics: [topic({ topic: issue, listedCount: 22 + largerCount, largerCount })],
      });
      const path = `/v1/people/${DANA.id}/record`;
      const votesPath = `${path}/${issue.issueId}/votes`;
      configureTestApiClient();
      const api = installApiStub([
        { method: 'GET', path: `/v1/people/${DANA.slug}`, reply: json(200, personDetail()) },
        { method: 'GET', path, reply: json(200, data) },
        {
          method: 'GET',
          path: votesPath,
          reply: ({ query }, call) => {
            if (call === 0) return apiError(500, 'internal');
            if (query.bodyKey === HOUSE.key) {
              return json(200, { items: [target], nextCursor: null });
            }
            if (query.group === 'larger') {
              return json(200, {
                items: [voteRow({ n: 132, topic: issue, group: 'larger' })],
                nextCursor: null,
              });
            }
            if (query.cursor === 'senate-next') {
              return json(200, { items: [voteRow({ n: 131, topic: issue })], nextCursor: null });
            }
            return json(200, {
              items: Array.from({ length: 20 }, (_, i) => voteRow({ n: 111 + i, topic: issue })),
              nextCursor: 'senate-next',
            });
          },
        },
      ]);
      const requests = () =>
        api.requests
          .filter((request) => request.path === votesPath)
          .map(({ query }) => [query.bodyKey, query.group, query.cursor]);
      drawLinkedIssue({
        slug: DANA.slug,
        issueId: issue.issueId,
        body: null,
        group,
        focus: { param: 'vote', value: target.rollCallKey },
      });
      const retry = await screen.findByTestId('record.issue-list-retry-more');
      expect(requests()).toEqual([[SENATE.key, 'votes', undefined]]);
      fireEvent.click(retry);
      await waitFor(() => {
        expect(screen.getByTestId('record.issue-body-zz-house').getAttribute('aria-checked')).toBe(
          'true',
        );
        const row = screen.getByTestId('record.vote-0');
        expect(row.textContent).toContain(target.measure.identifier);
        expect(document.activeElement).toBe(row);
      });
      expect(requests()).toEqual([
        [SENATE.key, 'votes', undefined],
        [SENATE.key, 'votes', undefined],
        [SENATE.key, 'votes', 'senate-next'],
        ...(largerCount > 0 && group === null ? [[SENATE.key, 'larger', undefined]] : []),
        [HOUSE.key, 'votes', undefined],
      ]);
    },
  );

  it('retries a failed refresh of cached empty House votes before trying larger bills', async () => {
    const issue = { ...TOPIC_A, issueId: 'climate' };
    const target = voteRow({ n: 110, topic: issue, body: HOUSE });
    const data = record({
      bodies: [body({ body: SENATE }), body({ body: HOUSE, relation: 'prior_office' })],
      topics: [topic({ topic: issue, listedCount: 2, largerCount: 1 })],
    });
    const path = `/v1/people/${DANA.id}/record`;
    const votesPath = `${path}/${issue.issueId}/votes`;
    const houseGroups: string[] = [];
    configureTestApiClient();
    installApiStub([
      { method: 'GET', path: `/v1/people/${DANA.slug}`, reply: json(200, personDetail()) },
      { method: 'GET', path, reply: json(200, data) },
      {
        method: 'GET',
        path: votesPath,
        reply: ({ query }) => {
          if (query.bodyKey === HOUSE.key) {
            houseGroups.push(query.group ?? '');
            if (houseGroups.length === 2) return apiError(500, 'internal');
            if (houseGroups.length === 3 && query.group === 'votes') {
              return json(200, { items: [target], nextCursor: null });
            }
          }
          return json(200, { items: [], nextCursor: null });
        },
      },
    ]);
    const input = { slug: DANA.slug, issueId: issue.issueId, group: null };
    const first = renderHookWithClient(() =>
      useRecordIssueViewModel({ ...input, body: HOUSE.key, focus: null }),
    );
    await waitFor(() => {
      expect(readyOf(first.result.current).data.votes.status).toBe('end');
      expect(first.client.isFetching()).toBe(0);
    });
    first.unmount();
    const hook = drawLinkedIssue({
      ...input,
      body: null,
      focus: { param: 'vote', value: target.rollCallKey },
    });
    // The hook and screen use separate roots. The first error notice can be
    // replaced while the background refresh settles. Press the live control
    // only once both roots agree on the failed group.
    await waitFor(() => {
      expect(hook.client.isFetching()).toBe(0);
      expect(readyOf(hook.result.current).data.votes.status).toBe('moreFailed');
      expect(screen.getByTestId('record.issue-list-retry-more').isConnected).toBe(true);
      expect(screen.getByTestId('record.issue-tabs-votes').getAttribute('aria-selected')).toBe(
        'true',
      );
    });
    expect(houseGroups).toEqual(['votes', 'votes']);
    // Keep the retry in flight until its group has been observed. The stub can
    // otherwise resolve in the same batch as the cached-error transition.
    const release = delayReply(votesPath, HOUSE.key);
    fireEvent.click(screen.getByTestId('record.issue-list-retry-more'));
    try {
      await waitFor(() => {
        expect(houseGroups).toEqual(['votes', 'votes', 'votes']);
        expect(screen.getByTestId('record.issue-tabs-votes').getAttribute('aria-selected')).toBe(
          'true',
        );
      });
    } finally {
      release();
    }
    await waitFor(() => {
      const row = screen.getByTestId('record.vote-0');
      expect(row.textContent).toContain(target.measure.identifier);
      expect(document.activeElement).toBe(row);
    });
    expect(houseGroups).toEqual(['votes', 'votes', 'votes']);
  });

  it.each([2, 3])(
    'waits for cached House votes to refresh before looking elsewhere with %i bodies',
    async (count) => {
      const issue = { ...TOPIC_A, issueId: 'climate' };
      const bodies = [body({ body: SENATE }), body({ body: HOUSE, relation: 'prior_office' })];
      if (count === 3) {
        bodies.push(body({ body: { key: 'zz-assembly', name: 'Assembly', scope: 'ZZ' } }));
      }
      const largerCount = count === 2 ? 1 : 0;
      const data = record({
        bodies,
        topics: [topic({ topic: issue, listedCount: 2, largerCount })],
      });
      const cached = voteRow({ n: 109, topic: issue, body: HOUSE });
      const target = voteRow({ n: 110, topic: issue, body: HOUSE });
      const houseRows = [cached];
      const path = `/v1/people/${DANA.id}/record`;
      const votesPath = `${path}/${issue.issueId}/votes`;
      configureTestApiClient();
      const api = installApiStub([
        { method: 'GET', path: `/v1/people/${DANA.slug}`, reply: json(200, personDetail()) },
        { method: 'GET', path, reply: json(200, data) },
        {
          method: 'GET',
          path: votesPath,
          reply: ({ query }) => {
            const items = query.bodyKey === HOUSE.key && query.group === 'votes' ? houseRows : [];
            return json(200, { items, nextCursor: null });
          },
        },
      ]);
      const input = { slug: DANA.slug, issueId: issue.issueId, group: null };
      const first = renderHookWithClient(() =>
        useRecordIssueViewModel({ ...input, body: HOUSE.key, focus: null }),
      );
      await waitFor(() => {
        expect(readyOf(first.result.current).data.votes.items).toEqual([cached]);
      });
      first.unmount();

      houseRows.push(target);
      const focus = vi.spyOn(HTMLElement.prototype, 'focus');
      drawLinkedIssue({
        ...input,
        body: null,
        focus: { param: 'vote', value: target.rollCallKey },
      });
      // A refresh may draw the row again after it first appears: the one on the screen now counts.
      await waitFor(() => {
        const row = screen.getByTestId('record.vote-1');
        expect(row.textContent).toContain(target.measure.identifier);
        expect(document.activeElement).toBe(row);
      });
      const row = screen.getByTestId('record.vote-1');
      expect(focus.mock.contexts.filter((node) => node === row)).toHaveLength(1);
      expect(
        api.requests
          .filter((request) => request.path === votesPath)
          .map(({ query }) => [query.bodyKey, query.group]),
      ).toEqual([
        [HOUSE.key, 'votes'],
        [SENATE.key, 'votes'],
        ...(largerCount > 0 ? [[SENATE.key, 'larger']] : []),
        [HOUSE.key, 'votes'],
      ]);
    },
  );

  it.each([HOUSE, SENATE])(
    'finds a $name larger bill when the record refresh finishes after both ordinary vote pages',
    async (office) => {
      const issue = { ...TOPIC_A, issueId: 'climate' };
      const target = voteRow({ n: 110, topic: issue, body: office, group: 'larger' });
      const path = `/v1/people/${DANA.id}/record`;
      const votesPath = `${path}/${issue.issueId}/votes`;
      const bodies = [body({ body: SENATE }), body({ body: HOUSE, relation: 'prior_office' })];
      const input = { slug: DANA.slug, issueId: issue.issueId, body: null, group: null };
      const cached = record({ bodies, topics: [topic({ topic: issue, largerCount: 0 })] });
      const updated = record({
        bodies,
        topics: [topic({ topic: issue, listedCount: 1, largerCount: 1 })],
      });
      configureTestApiClient();
      const api = installApiStub([
        { method: 'GET', path: `/v1/people/${DANA.slug}`, reply: json(200, personDetail()) },
        { method: 'GET', path, reply: (_, call) => json(200, call === 0 ? cached : updated) },
        {
          method: 'GET',
          path: votesPath,
          reply: ({ query }) => {
            const matches = query.group === 'larger' && query.bodyKey === office.key;
            return json(200, { items: matches ? [target] : [], nextCursor: null });
          },
        },
      ]);
      const first = renderHookWithClient(() => useRecordIssueViewModel({ ...input, focus: null }));
      await waitFor(() => {
        expect(readyOf(first.result.current).data.votes.status).toBe('end');
      });
      first.unmount();

      const release = delayReply(path);
      const focus = vi.spyOn(HTMLElement.prototype, 'focus');
      drawLinkedIssue({ ...input, focus: { param: 'vote', value: target.rollCallKey } });
      await waitFor(() => {
        expect(screen.getByTestId('record.issue-body-zz-house').getAttribute('aria-checked')).toBe(
          'true',
        );
        expect(screen.getByTestId('record.issue-none')).toBeTruthy();
      });
      expect(screen.queryByTestId('record.issue-tabs-larger')).toBeNull();
      expect(
        api.requests.filter(({ path }) => path === votesPath).map(({ query }) => query.bodyKey),
      ).toEqual([SENATE.key, SENATE.key, HOUSE.key]);

      release();
      // A refresh may draw the row again after it first appears: the one on the screen now counts.
      await waitFor(() => {
        const row = screen.getByTestId('record.vote-0');
        expect(row.textContent).toContain(target.measure.identifier);
        expect(document.activeElement).toBe(row);
      });
      const row = screen.getByTestId('record.vote-0');
      expect(focus.mock.contexts.filter((node) => node === row)).toHaveLength(1);
      expect(screen.getByTestId('record.issue-tabs-larger').getAttribute('aria-selected')).toBe(
        'true',
      );
      expect(
        screen.getByTestId(`record.issue-body-${office.key}`).getAttribute('aria-checked'),
      ).toBe('true');
    },
  );

  it.each(['first', 'second'])(
    'finds the linked vote on the %s House page when unscoped votes arrive before the new office',
    async (page) => {
      const issue = { ...TOPIC_A, issueId: 'climate' };
      const paged = page === 'second';
      const senate = voteRow({ n: 101, topic: issue });
      const target = voteRow({ n: 110, topic: issue, body: HOUSE });
      const cached = record({
        bodies: [body({ body: SENATE })],
        topics: [topic({ topic: issue, listedCount: 1 })],
      });
      const updated = record({
        bodies: [...cached.bodies, body({ body: HOUSE, relation: 'prior_office' })],
        topics: [topic({ topic: issue, listedCount: paged ? 3 : 2 })],
      });
      const input = { slug: DANA.slug, issueId: issue.issueId, body: null, group: null };
      const path = `/v1/people/${DANA.id}/record`;
      const votesPath = `${path}/${issue.issueId}/votes`;
      configureTestApiClient();
      const api = installApiStub([
        { method: 'GET', path: `/v1/people/${DANA.slug}`, reply: json(200, personDetail()) },
        { method: 'GET', path, reply: (_, call) => json(200, call === 0 ? cached : updated) },
        {
          method: 'GET',
          path: votesPath,
          reply: ({ query }, call) => {
            if (call === 0 || query.bodyKey === SENATE.key) {
              return json(200, { items: [senate], nextCursor: null });
            }
            if (query.bodyKey === undefined) {
              return json(200, { items: [senate, target], nextCursor: null });
            }
            if (paged && query.cursor === undefined) {
              return json(200, {
                items: [voteRow({ n: 109, topic: issue, body: HOUSE })],
                nextCursor: 'house-next',
              });
            }
            return json(200, { items: [target], nextCursor: null });
          },
        },
      ]);
      const first = renderHookWithClient(() => useRecordIssueViewModel({ ...input, focus: null }));
      await waitFor(() => {
        expect(readyOf(first.result.current).data.votes.items).toEqual([senate]);
      });
      first.unmount();

      const releaseRecord = delayReply(path);
      const focus = vi.spyOn(HTMLElement.prototype, 'focus');
      drawLinkedIssue({ ...input, focus: { param: 'vote', value: target.rollCallKey } });
      const provisional = await screen.findByTestId('record.vote-1');
      expect(provisional.textContent).toContain(target.measure.identifier);
      expect(document.activeElement).not.toBe(provisional);
      expect(screen.queryByTestId('record.issue-body')).toBeNull();
      releaseRecord();
      const targetId = paged ? 'record.vote-1' : 'record.vote-0';
      await waitFor(() => {
        expect(screen.getByTestId('record.issue-body-zz-house').getAttribute('aria-checked')).toBe(
          'true',
        );
        expect(screen.getByTestId(targetId).textContent).toContain(target.measure.identifier);
      });
      const row = screen.getByTestId(targetId);
      expect(document.activeElement).toBe(row);
      expect(focus.mock.contexts.filter((node) => node === provisional || node === row)).toEqual([
        row,
      ]);
      const rows = screen.getAllByTestId(/^record\.vote-\d+$/u);
      expect(rows).toHaveLength(paged ? 2 : 1);
      for (const item of rows) expect(item.textContent).toContain(HOUSE.name);
      expect(
        api.requests
          .filter((request) => request.path === votesPath)
          .map(({ query }) => [query.bodyKey, query.cursor]),
      ).toEqual([
        [undefined, undefined],
        [undefined, undefined],
        [HOUSE.key, undefined],
        ...(paged ? [[HOUSE.key, 'house-next']] : []),
      ]);
    },
  );

  it.each(['cached House vote', 'delayed roster'])(
    'focuses the live House row past a full refreshed page with a %s',
    async (scenario) => {
      const delayed = scenario === 'delayed roster';
      const issue = { ...TOPIC_A, issueId: 'climate' };
      const senate = voteRow({ n: 101, topic: issue });
      const target = voteRow({ n: 110, topic: issue, body: HOUSE });
      const newer = Array.from({ length: 20 }, (_, i) =>
        voteRow({ n: 111 + i, topic: issue, body: HOUSE }),
      );
      const bodies = [body({ body: SENATE }), body({ body: HOUSE, relation: 'prior_office' })];
      const input = { slug: DANA.slug, issueId: issue.issueId, body: null, group: null };
      const path = `/v1/people/${DANA.id}/record`;
      const votesPath = `${path}/${issue.issueId}/votes`;
      configureTestApiClient();
      const api = installApiStub([
        { method: 'GET', path: `/v1/people/${DANA.slug}`, reply: json(200, personDetail()) },
        {
          method: 'GET',
          path,
          reply: (_, call) =>
            json(
              200,
              record({
                bodies: delayed && call === 0 ? bodies.slice(0, 1) : bodies,
                topics: [topic({ topic: issue, listedCount: call === 0 ? 1 : 22 })],
              }),
            ),
        },
        {
          method: 'GET',
          path: votesPath,
          reply: ({ query }, call) => {
            if (query.bodyKey === SENATE.key || (delayed && call === 0)) {
              return json(200, { items: [senate], nextCursor: null });
            }
            if (query.bodyKey === undefined) {
              return json(200, { items: [senate, target], nextCursor: null });
            }
            if (call > 0 && query.bodyKey === HOUSE.key && query.cursor === undefined) {
              return json(200, { items: newer, nextCursor: 'house-next' });
            }
            return json(200, { items: [target], nextCursor: null });
          },
        },
      ]);
      const first = renderHookWithClient(() =>
        useRecordIssueViewModel({ ...input, body: delayed ? null : HOUSE.key, focus: null }),
      );
      await waitFor(() => {
        expect(readyOf(first.result.current).data.votes.status).toBe('end');
      });
      first.unmount();

      const release = delayed ? delayReply(path) : delayReply(votesPath, HOUSE.key);
      drawLinkedIssue({ ...input, focus: { param: 'vote', value: target.rollCallKey } });
      await waitFor(() => {
        const provisional = screen.getByTestId(delayed ? 'record.vote-1' : 'record.vote-0');
        expect(provisional.textContent).toContain(target.measure.identifier);
        expect(document.activeElement).not.toBe(provisional);
      });
      release();
      await screen.findByTestId('record.vote-20');
      await act(async () => {
        await new Promise<number>((resolve) => requestAnimationFrame(resolve));
      });
      expect(screen.getByTestId('record.vote-20').textContent).toContain(target.measure.identifier);
      expect(screen.getAllByTestId(/^record\.vote-\d+$/u)).toHaveLength(21);
      expect(
        api.requests
          .filter(({ query }) => query.bodyKey === HOUSE.key)
          .map(({ query }) => query.cursor),
      ).toEqual([...(delayed ? [] : [undefined]), undefined, 'house-next']);
      expect(document.activeElement).toBe(screen.getByTestId('record.vote-20'));
    },
  );

  it.each([
    { retiredGroup: 'votes', missing: false },
    { retiredGroup: 'larger', missing: false },
    { retiredGroup: 'larger', missing: true },
  ])(
    'finishes the House lookup after a retired Senate 404 in $retiredGroup (missing=$missing)',
    async ({ retiredGroup, missing }) => {
      const issue = { ...TOPIC_A, issueId: 'climate' };
      const pagedGroup = missing ? 'larger' : 'votes';
      const input = { slug: DANA.slug, issueId: issue.issueId, body: null, group: null };
      const path = `/v1/people/${DANA.id}/record`;
      const votesPath = `${path}/${issue.issueId}/votes`;
      const ordinary = voteRow({ n: 110, topic: issue, body: HOUSE });
      const target = voteRow({ n: 111, topic: issue, body: HOUSE });
      const larger = voteRow({ n: 112, topic: issue, body: HOUSE, group: 'larger' });
      const live = record({
        bodies: [body({ body: HOUSE })],
        topics: [topic({ topic: issue, listedCount: 3, largerCount: 1 })],
      });
      const cached = { ...live, bodies: [body({ body: SENATE }), ...live.bodies] };
      configureTestApiClient();
      const api = installApiStub([
        { method: 'GET', path: `/v1/people/${DANA.slug}`, reply: json(200, personDetail()) },
        { method: 'GET', path, reply: (_, call) => json(200, call === 0 ? cached : live) },
        {
          method: 'GET',
          path: votesPath,
          reply: ({ query }, call) => {
            if (query.bodyKey === SENATE.key) {
              if (call > 0 && query.group === retiredGroup) return apiError(404, 'not_found');
              return json(200, { items: [], nextCursor: null });
            }
            if (query.cursor === 'house-next') {
              return json(200, { items: missing ? [] : [target], nextCursor: null });
            }
            return json(200, {
              items: [query.group === 'larger' ? larger : ordinary],
              nextCursor: query.group === pagedGroup ? 'house-next' : null,
            });
          },
        },
      ]);
      const first = renderHookWithClient(() => useRecordIssueViewModel({ ...input, focus: null }));
      await waitFor(() => {
        expect(readyOf(first.result.current).data.votes.status).toBe('end');
      });
      first.unmount();
      const release = delayReply(path);
      drawLinkedIssue({ ...input, focus: { param: 'vote', value: target.rollCallKey } });
      await screen.findByTestId('record.not-found');
      expect(first.client.isFetching()).toBe(1);
      release();
      const cursors = () =>
        api.requests.filter(
          ({ path, query }) => path === votesPath && query.cursor === 'house-next',
        );
      await waitFor(() => {
        expect(cursors()).toHaveLength(1);
        expect(first.client.isFetching()).toBe(0);
        expect(screen.getByTestId('record.issue-tabs-votes').getAttribute('aria-selected')).toBe(
          'true',
        );
        expect(screen.getByTestId('record.vote-0').textContent).toContain(
          ordinary.measure.identifier,
        );
      });
      expect(screen.queryByTestId('record.issue-body')).toBeNull();
      expect(cursors()[0]?.query).toEqual({
        group: missing ? 'larger' : 'votes',
        limit: '20',
        cursor: 'house-next',
      });
      if (missing) {
        expect(screen.queryByTestId('record.vote-1')).toBeNull();
      } else {
        const row = await screen.findByTestId('record.vote-1');
        expect(row.textContent).toContain(target.measure.identifier);
        expect(document.activeElement).toBe(row);
      }
    },
  );

  it.each([false, true])(
    'waits for a retry on a failed linked vote cursor (refresh=%s)',
    async (refresh) => {
      const issue = { ...TOPIC_A, issueId: 'climate' };
      const target = voteRow({ n: 110, topic: issue });
      const updated = voteRow({ n: 109, topic: issue });
      const path = `/v1/people/${DANA.id}/record`;
      const votesPath = `${path}/${issue.issueId}/votes`;
      const data = record({
        bodies: [body({ body: SENATE })],
        topics: [topic({ topic: issue, listedCount: 3, largerCount: 1 })],
      });
      configureTestApiClient();
      const api = installApiStub([
        { method: 'GET', path: `/v1/people/${DANA.slug}`, reply: json(200, personDetail()) },
        { method: 'GET', path, reply: json(200, data) },
        {
          method: 'GET',
          path: votesPath,
          reply: ({ query }, call) => {
            if (query.cursor === undefined) {
              return json(200, {
                items: [call === 0 ? voteRow({ topic: issue }) : updated],
                nextCursor: 'next',
              });
            }
            if (call === 1) return apiError(429, 'rate_limited');
            return json(200, { items: [target], nextCursor: null });
          },
        },
      ]);
      const hook = drawLinkedIssue({
        slug: DANA.slug,
        issueId: issue.issueId,
        body: null,
        group: null,
        focus: { param: 'vote', value: target.rollCallKey },
      });
      const requests = () =>
        api.requests
          .filter(({ path }) => path === votesPath)
          .map(({ query }) => [query.group, query.cursor]);
      await screen.findByTestId('record.issue-list-retry-more');
      expect(requests()).toEqual([
        ['votes', undefined],
        ['votes', 'next'],
      ]);
      if (refresh) {
        await act(async () => {
          await hook.client.refetchQueries({ type: 'active' });
        });
        await waitFor(() => {
          expect(screen.getByTestId('record.vote-0').textContent).toContain(
            updated.measure.identifier,
          );
          expect(readyOf(hook.result.current).data.votes.status).toBe('moreFailed');
          expect(requests()).toEqual([
            ['votes', undefined],
            ['votes', 'next'],
            ['votes', undefined],
          ]);
        });
      }
      fireEvent.click(screen.getByTestId('record.issue-list-retry-more'));
      const row = await screen.findByTestId('record.vote-1');
      expect(row.textContent).toContain(target.measure.identifier);
      expect(document.activeElement).toBe(row);
      expect(requests()).toEqual([
        ['votes', undefined],
        ['votes', 'next'],
        ...(refresh ? [['votes', undefined]] : []),
        ['votes', 'next'],
      ]);
    },
  );

  it('keeps House votes selected when the reader switches before the linked Senate vote arrives', async () => {
    const issue = { ...TOPIC_A, issueId: 'climate' };
    const target = voteRow({ n: 101, topic: issue });
    const house = voteRow({ n: 110, topic: issue, body: HOUSE });
    const data = record({
      bodies: [body({ body: SENATE }), body({ body: HOUSE, relation: 'prior_office' })],
      topics: [topic({ topic: issue, listedCount: 3, largerCount: 1 })],
    });
    const path = `/v1/people/${DANA.id}/record`;
    const votesPath = `${path}/${issue.issueId}/votes`;
    configureTestApiClient();
    const api = installApiStub([
      { method: 'GET', path: `/v1/people/${DANA.slug}`, reply: json(200, personDetail()) },
      { method: 'GET', path, reply: json(200, data) },
      {
        method: 'GET',
        path: votesPath,
        reply: ({ query }) => {
          const items =
            query.group === 'larger' ? [] : [query.bodyKey === HOUSE.key ? house : target];
          return json(200, { items, nextCursor: null });
        },
      },
    ]);
    const releaseSenate = delayReply(votesPath, SENATE.key);
    drawLinkedIssue({
      slug: DANA.slug,
      issueId: issue.issueId,
      body: null,
      group: null,
      focus: { param: 'vote', value: target.rollCallKey },
    });
    const office = await screen.findByTestId('record.issue-body-zz-house');
    expect(screen.queryByTestId('record.vote-0')).toBeNull();
    expect(api.requests.some(({ query }) => query.bodyKey === SENATE.key)).toBe(true);
    fireEvent.click(office);
    await waitFor(() => {
      expect(api.requests.some(({ query }) => query.bodyKey === HOUSE.key)).toBe(true);
    });
    releaseSenate();
    const row = await screen.findByTestId('record.vote-0');
    expect(row.textContent).toContain(house.measure.identifier);
    expect(office.getAttribute('aria-checked')).toBe('true');
    expect(screen.getByTestId('record.issue-tabs-votes').getAttribute('aria-selected')).toBe(
      'true',
    );
    expect(screen.queryByTestId('record.issue-none')).toBeNull();
    expect(
      api.requests
        .filter((request) => request.path === votesPath)
        .map(({ query }) => [query.bodyKey, query.group]),
    ).toEqual([
      [SENATE.key, 'votes'],
      [HOUSE.key, 'votes'],
    ]);
  });

  it('keeps a manual body choice when a pending record refresh adds larger bills', () => {
    const initial = readyOf(fixtures.recordIssueTwoBodies);
    const onSelectBody = vi.fn<(key: string) => void>();
    const onSelectGroup = vi.fn<(group: 'votes' | 'larger') => void>();
    const senate = withData(initial, {
      focus: {
        param: 'vote',
        value: voteRow({ n: 110, body: HOUSE, group: 'larger' }).rollCallKey,
      },
      topic: { ...initial.data.topic, largerCount: 0 },
      onSelectBody,
      onSelectGroup,
    });
    const view = renderWithProviders(frame({ ...senate, refreshing: true }));
    expect(onSelectBody.mock.calls).toEqual([[HOUSE.key]]);
    const house = withData(senate, {
      bodyKey: HOUSE.key,
      votes: { ...senate.data.votes, items: [] },
    });
    view.rerender(frame({ ...house, refreshing: true }));
    fireEvent.click(screen.getByTestId('record.issue-body-zz-senate'));
    view.rerender(frame({ ...senate, refreshing: true }));
    view.rerender(frame(withData(senate, { topic: { ...senate.data.topic, largerCount: 1 } })));
    expect(screen.getByTestId('record.issue-tabs-larger').getAttribute('aria-selected')).toBe(
      'false',
    );
    expect(screen.getByTestId('record.vote-0').textContent).toContain(SENATE.name);
    expect(onSelectBody.mock.calls).toEqual([[HOUSE.key], [SENATE.key]]);
    expect(onSelectGroup.mock.calls).not.toContainEqual(['larger']);
  });

  it('does not switch back to larger bills after the reader chooses ordinary votes', () => {
    const initial = readyOf(fixtures.recordIssueTwoBodies);
    const onSelectGroup = vi.fn<(group: 'votes' | 'larger') => void>();
    const ordinary = withData(initial, {
      focus: { param: 'vote', value: voteRow({ n: 110 }).rollCallKey },
      topic: { ...initial.data.topic, largerCount: 1 },
      onSelectGroup,
    });
    const loading = withData(ordinary, {
      group: 'larger',
      votes: { ...ordinary.data.votes, status: 'loading', items: [] },
    });
    const view = renderWithProviders(frame({ ...loading, refreshing: true }));
    fireEvent.click(screen.getByTestId('record.issue-tabs-votes'));
    view.rerender(frame(ordinary));
    expect(screen.getByTestId('record.vote-0').textContent).toContain(SENATE.name);
    expect(onSelectGroup.mock.calls).toEqual([['votes']]);
  });

  it.each([
    { name: 'current votes', start: SENATE, group: null, largerCount: 0 },
    {
      name: 'current votes after checking larger bills',
      start: SENATE,
      group: null,
      largerCount: 1,
    },
    { name: 'the requested earlier office and tab', start: HOUSE, group: 'larger', largerCount: 1 },
  ] as const)(
    'returns to $name after a withdrawn vote link',
    async ({ start, group, largerCount }) => {
      const issue = { ...TOPIC_A, issueId: 'climate' };
      const other = start === SENATE ? HOUSE : SENATE;
      const rows = [voteRow({ n: 101, topic: issue, body: start })];
      if (largerCount > 0) {
        rows.push(voteRow({ n: 102, topic: issue, body: start, group: 'larger', counted: false }));
      }
      const withdrawn = voteRow({ n: 110, topic: issue, body: other });
      const data = record({
        bodies: [body({ body: SENATE }), body({ body: HOUSE, relation: 'prior_office' })],
        topics: [topic({ topic: issue, listedCount: rows.length, largerCount })],
      });
      const path = `/v1/people/${DANA.id}/record`;
      const votesPath = `${path}/${issue.issueId}/votes`;
      configureTestApiClient();
      const api = installApiStub([
        { method: 'GET', path: `/v1/people/${DANA.slug}`, reply: json(200, personDetail()) },
        { method: 'GET', path, reply: json(200, data) },
        {
          method: 'GET',
          path: votesPath,
          reply: ({ query }) =>
            json(200, {
              items: rows.filter(
                (row) => row.bodyKey === query.bodyKey && row.group === query.group,
              ),
              nextCursor: null,
            }),
        },
      ]);
      const release = delayReply(votesPath, other.key);
      drawLinkedIssue({
        slug: DANA.slug,
        issueId: issue.issueId,
        body: start === SENATE ? null : start.key,
        group,
        focus: { param: 'vote', value: withdrawn.rollCallKey },
      });
      await waitFor(() => {
        expect(
          screen.getByTestId(`record.issue-body-${other.key}`).getAttribute('aria-checked'),
        ).toBe('true');
      });
      release();
      const tab = group ?? 'votes';
      await waitFor(() => {
        expect(
          screen.getByTestId(`record.issue-body-${start.key}`).getAttribute('aria-checked'),
        ).toBe('true');
        expect(groupShown()).toBe(tab);
        expect(screen.getByTestId('record.vote-0').textContent).toContain(
          rows.find((row) => row.group === tab)?.measure.identifier,
        );
        expect(screen.queryByTestId('record.issue-none')).toBeNull();
      });
      expect(
        api.requests
          .filter(({ query }) => query.bodyKey === other.key)
          .map(({ query }) => query.group),
      ).toEqual(group === null && largerCount > 0 ? ['votes', 'larger'] : [tab]);
    },
  );

  it.each([
    { name: 'requested House', cached: SENATE, requested: HOUSE.key, group: null },
    { name: 'requested larger bills', cached: SENATE, requested: null, group: 'larger' },
    { name: 'new current Senate', cached: HOUSE, requested: null, group: null },
  ] as const)(
    'uses the $name after a withdrawn vote and a delayed roster refresh',
    async ({ cached, requested, group }) => {
      const issue = { ...TOPIC_A, issueId: 'climate' };
      const input = { slug: DANA.slug, issueId: issue.issueId, body: requested, group };
      const office = requested === HOUSE.key ? HOUSE : SENATE;
      const row = voteRow({ n: 101, topic: issue, body: office, group: group ?? 'votes' });
      const path = `/v1/people/${DANA.id}/record`;
      const votesPath = `${path}/${issue.issueId}/votes`;
      const old = record({
        bodies: [body({ body: cached })],
        topics: [topic({ topic: issue, listedCount: 0, largerCount: 0 })],
      });
      const live = record({
        bodies: [body({ body: SENATE }), body({ body: HOUSE, relation: 'prior_office' })],
        topics: [topic({ topic: issue, listedCount: 1, largerCount: group === 'larger' ? 1 : 0 })],
      });
      configureTestApiClient();
      const api = installApiStub([
        { method: 'GET', path: `/v1/people/${DANA.slug}`, reply: json(200, personDetail()) },
        { method: 'GET', path, reply: (_, call) => json(200, call === 0 ? old : live) },
        {
          method: 'GET',
          path: votesPath,
          reply: ({ query }) =>
            json(200, {
              items: query.bodyKey === office.key && query.group === row.group ? [row] : [],
              nextCursor: null,
            }),
        },
      ]);
      const first = renderHookWithClient(() => useRecordIssueViewModel({ ...input, focus: null }));
      await waitFor(() => {
        expect(readyOf(first.result.current).data.votes.status).toBe('end');
      });
      first.unmount();
      const release = delayReply(path);
      drawLinkedIssue({
        ...input,
        focus: { param: 'vote', value: voteRow({ n: 110 }).rollCallKey },
      });
      await screen.findByTestId('record.issue-none');
      release();
      // The unscoped page already covered the cached office's ordinary votes.
      await waitFor(() => {
        expect(
          api.requests.some(
            ({ query }) => query.bodyKey === office.key && query.group === row.group,
          ),
        ).toBe(true);
        expect(first.client.isFetching()).toBe(0);
      });
      await waitFor(() => {
        expect(
          screen.getByTestId(`record.issue-body-${office.key}`).getAttribute('aria-checked'),
        ).toBe('true');
        expect(groupShown()).toBe(row.group);
        expect(screen.getByTestId('record.vote-0').textContent).toContain(row.measure.identifier);
        expect(screen.queryByTestId('record.issue-none')).toBeNull();
      });
    },
  );

  it('stops after checking every body for a missing vote and respects the requested group', () => {
    const onSelectBody = vi.fn<(key: string) => void>();
    const onSelectGroup = vi.fn<(group: 'votes' | 'larger') => void>();
    const ready = readyOf(fixtures.recordIssueTwoBodies);
    const missing = withData(ready, {
      focus: { param: 'vote', value: voteRow({ n: 199 }).rollCallKey },
      topic: { ...ready.data.topic, largerCount: 1 },
      onSelectBody,
      onSelectGroup,
    });
    const view = renderWithProviders(frame(missing, 'votes'));
    expect(onSelectBody.mock.calls).toEqual([[HOUSE.key]]);
    const house = withData(missing, {
      bodyKey: HOUSE.key,
      votes: { ...missing.data.votes, items: [] },
    });
    view.rerender(frame(house, 'votes'));
    expect(screen.getByTestId('record.issue-none').textContent).toBe(
      'No listed votes on this topic.',
    );
    expect(onSelectGroup.mock.calls).toEqual([['votes']]);
    expect(onSelectBody.mock.calls).toEqual([[HOUSE.key], [SENATE.key]]);
    view.rerender(frame(missing, 'votes'));
    expect(screen.getByTestId('record.vote-0').textContent).toContain(SENATE.name);
    expect(onSelectBody.mock.calls).toEqual([[HOUSE.key], [SENATE.key]]);

    fireEvent.click(screen.getByTestId('record.issue-body-zz-house'));
    view.rerender(frame(house, 'votes'));
    expect(onSelectBody.mock.calls).toEqual([[HOUSE.key], [SENATE.key], [HOUSE.key]]);
    fireEvent.click(screen.getByTestId('record.issue-body-zz-senate'));
    expect(onSelectBody.mock.calls).toEqual([[HOUSE.key], [SENATE.key], [HOUSE.key], [SENATE.key]]);
    expect(onSelectGroup.mock.calls).toEqual([['votes']]);
  });

  it('keeps a pending vote link when the reader selects its body before the row arrives', () => {
    const target = voteRow({ n: 110, body: HOUSE });
    const initial = readyOf(fixtures.recordIssueTwoBodies);
    const onSelectBody = vi.fn<(key: string) => void>();
    const onSelectGroup = vi.fn<(group: 'votes' | 'larger') => void>();
    const ready = withData(initial, {
      focus: { param: 'vote', value: target.rollCallKey },
      topic: { ...initial.data.topic, largerCount: 1 },
      group: 'larger',
      votes: { ...initial.data.votes, items: [], status: 'loading' },
      onSelectBody,
      onSelectGroup,
    });
    const view = renderWithProviders(frame(ready));
    fireEvent.click(screen.getByTestId('record.issue-body-zz-house'));
    expect(onSelectBody.mock.calls).toEqual([[HOUSE.key]]);
    view.rerender(frame(withData(ready, { bodyKey: HOUSE.key })));
    expect(onSelectGroup.mock.calls).toEqual([['votes']]);
    view.rerender(
      frame(
        withData(ready, {
          bodyKey: target.bodyKey,
          group: 'votes',
          votes: { ...ready.data.votes, items: [target], status: 'end' },
        }),
      ),
    );
    const row = screen.getByTestId('record.vote-0');
    expect(row.textContent).toContain(target.measure.identifier);
    expect(document.activeElement).toBe(row);
  });

  it('keeps keyboard focus on the body control when returning to a linked vote', () => {
    setViewport(...EXPANDED);
    const onSelectBody = vi.fn<(key: string) => void>();
    const twoBodies = readyOf(fixtures.recordIssueTwoBodies);
    const [vote, nextVote] = twoBodies.data.votes.items;
    if (vote === undefined || nextVote === undefined) throw new Error('missing Senate votes');
    const ready = withData(twoBodies, {
      onSelectBody,
      focus: { param: 'vote', value: vote.rollCallKey },
    });
    const view = renderWithProviders(frame(ready));
    expect(document.activeElement).toBe(screen.getByTestId('record.vote-0'));
    const family = screen.getByTestId('record.issue-family-1');
    const senate = screen.getByTestId('record.issue-body-zz-senate');
    const house = screen.getByTestId('record.issue-body-zz-house');
    expect(senate.tabIndex).toBe(0);
    expect(house.tabIndex).toBe(-1);
    const stops = [
      screen.getByTestId('record.issue-person'),
      screen.getByTestId('record.issue-family-0-side-rule'),
      screen.getByTestId('record.issue-family-0-report'),
      screen.getByTestId('record.issue-family-1-report'),
      senate,
      ...screen.getAllByTestId(/^record\.vote-\d+-receipt$/u),
    ];
    expect(stops).toHaveLength(8);
    for (const [index, stop] of stops.entries()) {
      expect(stop.tabIndex, stop.getAttribute('data-testid') ?? '').toBe(0);
      const previous = stops[index - 1];
      if (previous) expect(follows(previous, stop)).toBe(true);
    }
    act(() => {
      senate.focus();
    });
    fireEvent.keyDown(senate, { key: 'ArrowRight' });
    expect(onSelectBody).toHaveBeenLastCalledWith('zz-house');
    expect(document.activeElement).toBe(house);
    view.rerender(
      frame(
        withData(ready, {
          bodyKey: 'zz-house',
          votes: { ...ready.data.votes, status: 'loading', items: [] },
        }),
      ),
    );
    expect(screen.getByTestId('record.issue-family-1')).toBe(family);
    expect(document.activeElement).toBe(house);
    expect(house.getAttribute('aria-checked')).toBe('true');
    expect(senate.tabIndex).toBe(-1);
    expect(house.tabIndex).toBe(0);
    expect(screen.queryByTestId(/^record\.vote-\d+$/u)).toBeNull();
    expect(screen.queryByTestId('record.issue-none')).toBeNull();
    for (const skeleton of screen.getAllByRole('progressbar')) {
      expect(skeleton.getAttribute('aria-busy')).toBe('true');
      expect(follows(house, skeleton)).toBe(true);
    }
    fireEvent.keyDown(house, { key: 'ArrowLeft' });
    expect(onSelectBody).toHaveBeenLastCalledWith('zz-senate');
    expect(document.activeElement).toBe(senate);
    view.rerender(frame(ready));
    expect(screen.getByTestId('record.issue-family-1')).toBe(family);
    expect(senate.getAttribute('aria-checked')).toBe('true');
    expect(screen.getByTestId('record.vote-0').textContent).toContain(vote.measure.identifier);
    expect(document.activeElement).toBe(senate);

    view.rerender(
      frame(withData(ready, { focus: { param: 'vote', value: nextVote.rollCallKey } })),
    );
    expect(document.activeElement).toBe(screen.getByTestId('record.vote-1'));
  });

  it('long body names use a select', () => {
    setViewport(360, 740);
    vi.useFakeTimers();
    const ready = readyOf(fixtures.recordIssueTwoBodies);
    const onSelectBody = vi.fn<(key: string) => void>();
    const name = 'Fixture County Board of Supervisors';
    const bodies = ready.data.bodies.map((body) =>
      body.bodyKey === 'zz-senate' ? { ...body, name } : body,
    );
    draw(withData(ready, { bodies, onSelectBody }), { textScale: 1.3 });
    const select = screen.getByRole('combobox', { name: 'Record' });
    expect(select).toBe(screen.getByTestId('record.issue-body'));
    expect(select.textContent).toBe(name);
    expect(screen.queryByRole('radiogroup')).toBeNull();
    fireEvent.click(select);
    const options = screen.getByTestId('record.issue-body-options');
    expect(within(options).getAllByRole('radio').map(nameOf)).toEqual([name, 'Fixture House']);
    fireEvent.click(within(options).getByRole('radio', { name: 'Fixture House' }));
    expect(onSelectBody.mock.calls).toEqual([['zz-house']]);
    settle();
    expect(select.getAttribute('aria-expanded')).toBe('false');
  });

  it('one body, no control', () => {
    for (const vm of [fixtures.recordIssueLocal, fixtures.recordIssueDirected]) {
      draw(vm);
      expect(screen.queryByTestId('record.issue-body')).toBeNull();
      expect(screen.queryByTestId('record.issue-family-0-body')).toBeNull();
    }
    const ready = readyOf(fixtures.recordIssueTwoBodies);
    const { bodies, topic, votes } = ready.data;
    draw(
      withData(ready, {
        bodyKey: null,
        bodies: bodies.filter((body) => body.bodyKey === 'zz-house'),
        topic: {
          ...topic,
          families: topic.families.filter((claim) => claim.bodyKey === 'zz-house'),
        },
        votes: { ...votes, items: [], status: 'end' },
      }),
    );
    expect(screen.queryByTestId('record.issue-body')).toBeNull();
    expect(screen.getByTestId('record.issue-family-0-body').textContent).toBe('Fixture House');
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

  it('minutes marker and quote', () => {
    setViewport(...COMPACT);
    vi.useFakeTimers();
    const vm = readyOf(fixtures.recordMinutesVotes);
    const [first] = vm.data.votes.items;
    if (first === undefined || first.sourceQuote === null) {
      throw new Error('the fixture holds a vote read from the minutes');
    }
    draw(vm);
    // Each row says where it was read, as its own line under its own id.
    const marker = screen.getByTestId('record.vote-source-0');
    expect(marker.textContent).toBe('From the published minutes of Wednesday, March 4, 2026.');
    expect(screen.getByTestId('record.vote-0').contains(marker)).toBe(true);
    expect(screen.getByTestId('record.vote-source-1').textContent).toBe(
      'From the published minutes of Wednesday, February 18, 2026.',
    );
    // The minutes' own words are one tap behind the row, above the link to the minutes.
    expect(document.body.textContent).not.toContain(first.sourceQuote);
    fireEvent.click(screen.getByTestId('record.vote-0-receipt'));
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    const detail = screen.getByTestId('record.vote-detail');
    const minutes = within(detail).getByTestId('record.vote-detail-minutes');
    expect(minutes.textContent).toBe(`In the minutes"${first.sourceQuote}"`);
    const source = within(detail).getByTestId('record.vote-detail-source');
    expect(source.getAttribute('href')).toBe(
      first.links.find((link) => link.kind === 'roll_call')?.url,
    );
    expect(minutes.compareDocumentPosition(source) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    vi.useRealTimers();
  });

  it('a Legistar row names the record it was read from, and quotes no minutes', () => {
    setViewport(...COMPACT);
    vi.useFakeTimers();
    const vm = readyOf(fixtures.recordLegistarVotes);
    draw(vm);
    vm.data.votes.items.forEach((_row, index) => {
      expect(screen.getByTestId(`record.vote-source-${String(index)}`).textContent).toBe(
        'From the Fixture City Council voting record.',
      );
    });
    fireEvent.click(screen.getByTestId('record.vote-0-receipt'));
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(screen.getByTestId('record.vote-detail')).toBeTruthy();
    expect(screen.queryByTestId('record.vote-detail-minutes')).toBeNull();
    // A row from a vote source carries no such line.
    draw(fixtures.recordIssueDirected);
    expect(screen.queryByTestId('record.vote-source-0')).toBeNull();
    vi.useRealTimers();
  });
});
