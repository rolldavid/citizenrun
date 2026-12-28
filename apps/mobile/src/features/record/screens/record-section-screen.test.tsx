import { createI18n } from '@citizenrun/shared';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { NowOverrideContext } from '@/lib/now';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { Text } from '@/ui/components/text';
import { RECORD_SECTION_TEST_IDS } from '@/ui/present/record-section-ids';
import { color } from '@/ui/tokens';

import { FOOTERS, TOPIC_A, TOPIC_B, family, line } from '../view-models/record-fixture-builders';
import * as fixtures from '../view-models/record-section.fixtures';
import type { RecordSectionData, RecordSectionModel } from '../view-models/record-section.types';
import * as reportFlowStates from '../view-models/report-flow-states';

import { RecordSectionBlock, RecordSectionScreenView } from './record-section-screen';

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

const FIXTURES: Readonly<Record<string, RecordSectionModel>> = fixtures;
const NOW = new Date('2026-11-15T17:00:00.000Z');
const COMPACT = [390, 844] as const;
const SMALL = [360, 740] as const;
const EXPANDED = [1440, 900] as const;

const SCREEN = 'record.section-screen';
const SECTION = 'record.section';
const COVERAGE_AND_PRIOR_OFFICE = [
  'recordDocumentsOnly',
  'recordNoRecordedVotes',
  'recordPriorOffice',
  'recordPriorOfficeOnly',
] as const;
const SHEET = 'record.report-sheet';
const EDITOR = 'record.reply-editor';
const HISTORY = 'record.quote-history';
const REPORT = 'Report a problem';
const REPORT_FORM = 'Report a problem with the correction form';
const OFFLINE = 'Needs a connection';
const NEWER = 'Some lines need a newer version of the app.';
const UNDER_REVIEW = 'Under review';
const LIMITS =
  'This line names committees that gave or passed on money. Committees often give to people who already share their views. It does not show why anyone voted as they did.';
const CONTROL = 'a, [role="button"], [role="link"], [role="radio"], [role="combobox"]';

type ReadyModel = Extract<RecordSectionModel, { status: 'ready' }>;
type TypeRoleName = Parameters<typeof Text>[0]['role'];

/** Renders the section's screen from one model, in place of whatever was drawn before. */
function draw(vm: RecordSectionModel, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(
    <NowOverrideContext.Provider value={NOW}>
      <RecordSectionScreenView vm={vm} />
    </NowOverrideContext.Provider>,
    options,
  );
  return screen.getByTestId(SCREEN);
}

function section(): HTMLElement {
  return screen.getByTestId(SECTION);
}

function fixture(name: keyof typeof fixtures): RecordSectionModel {
  return FIXTURES[name] ?? null;
}

function readyOf(vm: RecordSectionModel): ReadyModel {
  if (vm?.status !== 'ready') {
    throw new Error('the fixture is not a ready state');
  }
  return vm;
}

/** The same section with other data around the same answer. */
function withData(vm: RecordSectionModel, over: Partial<RecordSectionData>): ReadyModel {
  const ready = readyOf(vm);
  return { ...ready, data: { ...ready.data, ...over } };
}

/** The same section with another answer. */
function withRecord(
  vm: RecordSectionModel,
  change: (record: RecordSectionData['record']) => RecordSectionData['record'],
): ReadyModel {
  const ready = readyOf(vm);
  return withData(ready, { record: change(ready.data.record) });
}

/** Lets a sheet finish opening or closing. */
function settle(): void {
  act(() => {
    vi.advanceTimersByTime(2_000);
  });
}

beforeEach(() => {
  setViewport(...COMPACT);
});
afterEach(() => {
  vi.useRealTimers();
  setViewport(...COMPACT);
});

/** True for words inside something that can be pressed: a label, never a sentence of the section. */
function inControl(node: HTMLElement): boolean {
  return node.closest(CONTROL) !== null;
}

/** Every element that draws words. */
function words(root: HTMLElement): HTMLElement[] {
  // The space that keeps two boxes' words apart in the page's text draws nothing.
  return [...root.querySelectorAll<HTMLElement>('[dir="auto"]')].filter(
    (node) => node.textContent.trim() !== '',
  );
}

/** What a topic's counts read: "7 of 9". */
const COUNTS = /^[\d,]+ of [\d,]+$/u;

/** A text's style as family and size. */
function styleOf(node: HTMLElement): string {
  return `${node.style.fontFamily} ${node.style.fontSize}`;
}

/** The ids inside `root`, in the order drawn. */
function idsIn(root: HTMLElement): string[] {
  return [...root.querySelectorAll('[data-testid]')].map(
    (part) => part.getAttribute('data-testid') ?? '',
  );
}

/** True when `later` comes after `earlier` on the page. */
function follows(earlier: Element, later: Element): boolean {
  return (earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** The styles of the type roles named, as the page writes them. */
function stylesOf(roles: readonly TypeRoleName[]): string[] {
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

/** Every string of a catalog branch, replaced by `marker`. */
function marked(branch: unknown, marker: string): unknown {
  if (typeof branch === 'string') {
    return marker;
  }
  if (typeof branch !== 'object' || branch === null) {
    return branch;
  }
  return Object.fromEntries(
    Object.entries(branch).map(([key, value]) => [key, marked(value, marker)]),
  );
}

/** Every string under a catalog branch. */
function stringsOf(branch: unknown): string[] {
  if (typeof branch === 'string') {
    return [branch];
  }
  if (typeof branch !== 'object' || branch === null) {
    return [];
  }
  return Object.values(branch).flatMap(stringsOf);
}

/** The branch of a catalog that holds the lines the server sends by template. */
function linesOf(catalog: unknown, branch: string): unknown {
  if (typeof catalog !== 'object' || catalog === null || !(branch in catalog)) {
    throw new Error(`the catalog has no ${branch} lines`);
  }
  return (catalog as Record<string, unknown>)[branch];
}

describe('RecordSectionScreenView', () => {
  it('renders every fixture', () => {
    setViewport(...COMPACT);
    vi.useFakeTimers();
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    const names = Object.keys(fixtures);
    expect(names).toHaveLength(59);
    expect(names).toEqual(expect.arrayContaining([...COVERAGE_AND_PRIOR_OFFICE]));
    for (const name of names) {
      const vm = FIXTURES[name] ?? null;
      const root = draw(vm);
      settle();
      // In every state the section is a region under its heading, "Record".
      const region = within(root).getByRole('region', { name: 'Record' });
      expect(region, name).toBe(section());
      expect(within(region).getByRole('heading', { level: 2, name: 'Record' }), name).toBeDefined();
      if (vm?.status === 'loading') {
        expect(region.getAttribute('aria-busy'), name).toBe('true');
        expect(
          words(region).map((node) => node.textContent),
          name,
        ).toEqual(['Record']);
      } else if (vm?.status === 'error') {
        expect(within(region).getByRole('button', { name: 'Try again' }), name).toBeDefined();
      } else if (vm?.status === 'ready') {
        const { record } = vm.data;
        // Each topic that holds something has its heading, in the order sent.
        const drawn = within(region)
          .getAllByRole('heading')
          .slice(1)
          .map((node) => node.textContent);
        const sent = record.topics.map((topic) => topic.topicName);
        expect(
          sent.filter((topic) => drawn.includes(topic)),
          name,
        ).toEqual(drawn);
        // The way to how the section is counted is always there, and the two links at its foot.
        expect(screen.getByTestId('record.method-link').getAttribute('href'), name).toBe(
          '/how-we-count#record',
        );
        // The foot comes with the votes, so they never push it down.
        const votesComing = vm.data.votes?.status === 'loading';
        expect(screen.queryByTestId('record.footers') === null, name).toBe(votesComing);
        if (votesComing) continue;
        expect(screen.getByTestId('record.footers-link-0').getAttribute('href'), name).toBe(
          '/how-we-count#record',
        );
        expect(screen.getByTestId('record.footers-link-1').getAttribute('href'), name).toBe(
          '/how-we-count#coverage',
        );
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('renders every new fixture', () => {
    for (const name of COVERAGE_AND_PRIOR_OFFICE) {
      draw(FIXTURES[name] ?? null);
      const region = screen.getByRole('region', { name: 'Record' });
      expect(within(region).getByTestId('record.method-link').getAttribute('href'), name).toBe(
        '/how-we-count#record',
      );
      expect(within(region).getByTestId('record.footers-link-1').getAttribute('href'), name).toBe(
        '/how-we-count#coverage',
      );
    }
  });

  it('documents only', () => {
    draw(fixtures.recordDocumentsOnly);
    const root = section();
    expect(words(root).map((node) => node.textContent)).toEqual([
      'Record',
      'How this is counted',
      'This body publishes votes only as documents.',
      "The body's minutes and votes page",
      'How votes are selected and counted',
      'Which bodies are covered',
    ]);
    const link = within(screen.getByTestId('record.coverage')).getByRole('link');
    expect(link).toBe(screen.getByTestId(RECORD_SECTION_TEST_IDS.coverageLink));
    expect(link.getAttribute('href')).toBe('https://fixturecounty.example.org/meetings/minutes');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toContain('nofollow');
    expect(within(root).queryByRole('heading', { level: 3 })).toBeNull();
    expect(within(screen.getByTestId('record.footers')).getAllByRole('link')).toHaveLength(2);
  });

  it('no recorded votes', () => {
    draw(fixtures.recordNoRecordedVotes);
    const root = section();
    expect(words(root).map((node) => node.textContent)).toEqual([
      'Record',
      'How this is counted',
      'This office does not cast recorded votes.',
      'How votes are selected and counted',
      'Which bodies are covered',
    ]);
    expect(within(screen.getByTestId('record.coverage')).queryByRole('link')).toBeNull();
    expect(screen.queryByTestId(RECORD_SECTION_TEST_IDS.coverageLink)).toBeNull();
    expect(within(root).queryByRole('heading', { level: 3 })).toBeNull();
  });

  it('an earlier office is never merged', () => {
    draw(fixtures.recordPriorOffice);
    const root = section();
    const [senate, house] = screen.getAllByTestId('record.composition');
    if (!senate || !house) throw new Error('expected both compositions');
    expect(screen.getAllByTestId('record.composition')).toHaveLength(2);
    expect(senate.textContent).toContain('40 measures counted in the Fixture Senate since 2023');
    expect(house.textContent).toContain('31 measures counted in the Fixture House since 2019');
    const blocks = [
      within(root).getAllByText('Fixture Senate')[0],
      within(root).getByText('Votes as of Sunday, November 1, 2026 (Fixture Senate).'),
      screen.getByTestId('record.summary'),
      senate,
      within(root).getAllByText('Earlier office: Fixture House')[0],
      within(root).getByText('Votes as of Sunday, November 1, 2026 (Fixture House).'),
      house,
      screen.getByTestId('record.topic-0'),
    ];
    for (const [index, block] of blocks.entries()) {
      const previous = blocks[index - 1];
      if (index > 0) expect(previous && block && follows(previous, block)).toBe(true);
    }
    const current = screen.getByTestId('record.topic-0-family-0');
    const prior = screen.getByTestId('record.topic-0-family-1');
    expect(follows(current, prior)).toBe(true);
    expect(words(current)[0]?.textContent).toBe('Fixture Senate');
    expect(current.textContent).toContain(
      'Voted for all 9 contested measures that would end fixture program A. (2023 to 2025, Fixture Senate)',
    );
    expect(current.textContent).not.toContain('Fixture House');
    expect(
      words(prior)
        .slice(0, 3)
        .map((node) => node.textContent),
    ).toEqual([
      'Fixture House',
      '4 of 5',
      'As a Fixture House member (2019 to 2022): voted for 4 of 5 contested measures that would expand fixture program A.',
    ]);
    expect(prior.textContent).not.toContain('Fixture Senate');
  });

  it('a switched-off section leaves nothing', () => {
    cleanup();
    const { container } = renderWithProviders(<RecordSectionBlock model={null} />);
    expect(container.textContent).toBe('');
    expect(screen.queryByTestId(SECTION)).toBeNull();
    // The failed state offers another try, and it reaches its caller.
    const onRetry = vi.fn();
    draw({ status: 'error', code: 'internal', onRetry });
    fireEvent.click(screen.getByTestId('record.section-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('plain type only', () => {
    setViewport(...COMPACT);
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
    const [bodyStrong] = stylesOf(['bodyStrong']);
    const numerals = stylesOf(['display']);
    const counts = stylesOf(['numeralHeading']);
    for (const name of [
      'recordDirected',
      'recordListed',
      'recordOwnWords',
      'recordReplyOwner',
      'recordTopicLineNames',
      'recordTopicLineNoneUnchecked',
      'recordCandidateTopicLines',
      'recordFamilyUnderReview',
      'recordNoCoveredOffice',
      ...COVERAGE_AND_PRIOR_OFFICE,
    ] as const) {
      draw(fixture(name));
      const root = section();
      for (const node of words(root)) {
        if (COUNTS.test(node.textContent)) {
          // Number type stands on a topic's counts alone, in the text's own ink.
          expect(counts, `${name}: ${node.textContent}`).toContain(styleOf(node));
          expect(node.style.color, name).toBe(written(color.light.text));
          continue;
        }
        expect(allowed, `${name}: ${node.textContent}`).toContain(styleOf(node));
        expect(numerals, `${name}: ${node.textContent}`).not.toContain(styleOf(node));
        // No other figure is set in tabular numerals.
        expect(node.style.fontVariant, name).toBe('');
      }
      expect(
        words(root)
          .filter((node) => styleOf(node) === bodyStrong)
          .map((node) => node.textContent),
        name,
      ).toEqual(
        name === 'recordPriorOffice'
          ? ['Fixture Senate', 'Earlier office: Fixture House']
          : name === 'recordPriorOfficeOnly'
            ? ['Earlier office: Fixture House']
            : [],
      );
      // No meter, bar, ring, flag, tile or chip, and no picture.
      expect(
        root.querySelectorAll('[role="progressbar"], [role="meter"], [role="img"], img'),
        name,
      ).toHaveLength(0);
      for (const id of idsIn(root)) {
        expect(id, name).toMatch(/^record\./u);
      }
    }
    // With two bodies each body's name is the strong body role, and nothing else is.
    const [first] = readyOf(fixture('recordDirected')).data.record.bodies;
    if (first === undefined) {
      throw new Error('the directed fixture has no body');
    }
    draw(
      withRecord(fixture('recordDirected'), (record) => ({
        ...record,
        bodies: [first, { ...first, bodyKey: 'zz-house', name: 'Fixture House', summary: null }],
      })),
    );
    expect(
      words(section())
        .filter((node) => styleOf(node) === bodyStrong)
        .map((node) => node.textContent),
    ).toEqual(['Fixture Senate', 'Fixture House']);
  });

  it("order is the server's", () => {
    setViewport(...COMPACT);
    // Topics out of their usual order, and two families out of alphabetical order.
    const zebra = family({
      topic: { ...TOPIC_B, familyId: 'topic-b.zebra' },
      lines: [line('record.one_or_two', { count: 2 })],
    });
    const apple = family({
      topic: { ...TOPIC_B, familyId: 'topic-b.apple' },
      lines: [line('record.listed_only', { count: 3 })],
    });
    const vm = withRecord(fixture('recordDirected'), (record) => {
      const [a, b] = record.topics;
      if (a === undefined || b === undefined) {
        throw new Error('the directed fixture has two topics');
      }
      return { ...record, topics: [{ ...b, families: [zebra, apple] }, a] };
    });
    draw(vm);
    expect(
      within(section())
        .getAllByRole('heading', { level: 3 })
        .map((node) => node.textContent),
    ).toEqual([TOPIC_B.name, TOPIC_A.name]);
    // Each family where it was sent: the first one sent is drawn first.
    const first = screen.getByTestId('record.topic-0-family-0');
    const second = screen.getByTestId('record.topic-0-family-1');
    expect(first.textContent).toContain('Counted votes: 2.');
    expect(second.textContent).toContain('3 related votes are listed below.');
    expect(follows(first, second)).toBe(true);
    // The summary's topic lines keep the order they were sent in too.
    const summary = words(screen.getByTestId('record.summary')).map((node) => node.textContent);
    expect(summary).toHaveLength(3);
    expect(summary[1]).toContain(TOPIC_A.name);
  });

  it('a line is never built here', () => {
    setViewport(...COMPACT);
    const MARKER = '‹line›';
    const i18n = createI18n();
    const record: unknown = i18n.getResourceBundle('en', 'record');
    const funding: unknown = i18n.getResourceBundle('en', 'funding');
    const labels = new Set([
      ...stringsOf(linesOf(record, 'ui')),
      ...stringsOf(linesOf(funding, 'ui')),
      ...stringsOf(i18n.getResourceBundle('en', 'common')),
    ]);
    // The catalogs are one object for every instance, so the lines are put back afterwards.
    const recordLines: unknown = structuredClone(linesOf(record, 'record'));
    const moneyLines: unknown = structuredClone(linesOf(funding, 'money'));
    i18n.addResourceBundle('en', 'record', { record: marked(recordLines, MARKER) }, true, true);
    i18n.addResourceBundle('en', 'funding', { money: marked(moneyLines, MARKER) }, true, true);
    try {
      for (const name of [
        'recordDirected',
        'recordBothDirections',
        'recordLargerBills',
        'recordOwnWords',
        'recordReply',
        'recordTopicLineNames',
        'recordTopicLineNone',
        'recordTopicLineUnderReview',
        'recordMemberIncomplete',
        'recordNoCoveredOffice',
        ...COVERAGE_AND_PRIOR_OFFICE,
      ] as const) {
        const vm = readyOf(fixture(name));
        draw(vm, { i18n });
        // What the section holds that is neither a line nor a fixed label: names, the site a
        // statement is from and the owner's own words, as data, and the captions built round a date.
        const data = new Set(
          vm.data.record.topics.flatMap((topic) => [
            topic.topicName,
            topic.ownWords?.sourceDomain ?? '',
            ...(topic.reply?.text.split('\n') ?? []),
            topic.reply?.text ?? '',
          ]),
        );
        if (name === 'recordPriorOffice' || name === 'recordPriorOfficeOnly') {
          for (const body of vm.data.record.bodies) {
            data.add(body.name);
            data.add(`Earlier office: ${body.name}`);
          }
        }
        let lines = 0;
        for (const node of words(section())) {
          const text = node.textContent;
          if (text === MARKER) {
            lines += 1;
            continue;
          }
          if (node.children.length > 0 && data.has(text)) {
            continue;
          }
          expect(
            labels.has(text) ||
              data.has(text) ||
              COUNTS.test(text) ||
              inControl(node) ||
              /^(Reply from|Updated|Checked) /u.test(text),
            `${name}: ${text}`,
          ).toBe(true);
        }
        expect(lines, name).toBeGreaterThan(0);
        // No sentence is finished here: a marker never stands inside a longer one.
        for (const node of words(section())) {
          if (node.children.length === 0 && node.textContent.includes(MARKER)) {
            expect(node.textContent, name).toBe(MARKER);
          }
        }
      }
    } finally {
      i18n.addResourceBundle('en', 'record', { record: recordLines }, true, true);
      i18n.addResourceBundle('en', 'funding', { money: moneyLines }, true, true);
    }
    draw(fixture('recordDirected'));
    expect(section().textContent).not.toContain(MARKER);
  });

  it('unknown template', () => {
    setViewport(...COMPACT);
    draw(fixture('recordNewerLines'));
    // The line this build has no words for is left out; the family's other lines stay.
    const sent = readyOf(fixture('recordNewerLines')).data.record.topics[0]?.families[0]?.lines;
    const drawn = words(screen.getByTestId('record.topic-0-family-0')).filter(
      (node) => !inControl(node) || node.closest('[role="button"]')?.getAttribute('aria-expanded'),
    );
    expect(sent).toHaveLength(6);
    expect(drawn).toHaveLength(5);
    expect(section().textContent).not.toContain('not_in_this_build');
    // The note stands once, in the footers.
    expect(within(section()).getAllByText(NEWER)).toHaveLength(1);
    expect(within(screen.getByTestId('record.footers')).getByText(NEWER)).toBeDefined();
    // A section with every line known has no note.
    draw(fixture('recordDirected'));
    expect(screen.queryByText(NEWER)).toBeNull();
  });

  it('under review hides the value', () => {
    setViewport(...COMPACT);
    // A held family: the notice where its lines stood, and the parts after it where they were.
    draw(fixture('recordDirected'));
    const before = idsIn(screen.getByTestId('record.topic-0')).filter(
      (id) => id === 'record.topic-0-family-0' || id === 'record.topic-0-votes',
    );
    draw(fixture('recordFamilyUnderReview'));
    const held = screen.getByTestId('record.topic-0-family-0');
    expect(within(held).getByRole('status').textContent).toBe(UNDER_REVIEW);
    expect(held.textContent).toBe(UNDER_REVIEW);
    expect(held.textContent).not.toMatch(/\d/u);
    expect(held.querySelectorAll(CONTROL)).toHaveLength(0);
    expect(
      idsIn(screen.getByTestId('record.topic-0')).filter(
        (id) => id === 'record.topic-0-family-0' || id === 'record.topic-0-votes',
      ),
    ).toEqual(before);
    // The topic after it is untouched.
    expect(screen.getByTestId('record.topic-1-family-0').textContent).toContain('Voted for 2 of 3');

    // A held quote: neither its words nor its source, in the place the quote has.
    draw(fixture('recordOwnWords'));
    const order = idsIn(screen.getByTestId('record.topic-0')).filter((id) =>
      ['record.topic-0-family-0', 'record.topic-0-votes', 'record.topic-0-quote'].includes(id),
    );
    expect(screen.getByTestId('record.topic-0-quote').textContent).toContain('We will keep');
    draw(fixture('recordQuoteUnderReview'));
    const quote = screen.getByTestId('record.topic-0-quote');
    expect(within(quote).getByRole('status').textContent).toBe(UNDER_REVIEW);
    expect(quote.textContent).not.toContain('We will keep');
    expect(quote.textContent).not.toContain('example.org');
    expect(screen.queryByTestId('record.topic-0-quote-source')).toBeNull();
    expect(quote.querySelectorAll('a[href^="http"]')).toHaveLength(0);
    expect(
      idsIn(screen.getByTestId('record.topic-0')).filter((id) =>
        ['record.topic-0-family-0', 'record.topic-0-votes', 'record.topic-0-quote'].includes(id),
      ),
    ).toEqual(order);
  });

  it('same section for everyone', () => {
    setViewport(...COMPACT);
    // Two people with the same answer: the trees differ in the name and in nothing else.
    const base = withRecord(fixture('recordTopicLineNames'), (record) => ({
      ...record,
      topics: record.topics.map((topic) => ({
        ...topic,
        reply: { issueId: topic.issueId, text: 'A reply.', updatedAt: '2026-10-12T15:00:00.000Z' },
      })),
    }));
    const dana = draw(base).innerHTML;
    const lee = draw(withData(base, { personName: 'Lee Fixture' })).innerHTML;
    expect(dana).toContain("Dana Fixture's campaign");
    expect(dana).toContain('Reply from Dana Fixture');
    expect(lee).not.toContain('Dana Fixture');
    expect(lee.replaceAll('Lee Fixture', 'Dana Fixture')).toBe(dana);
    const prior = fixtures.recordPriorOffice;
    const original = draw(prior).innerHTML;
    const renamed = draw(withData(prior, { personName: 'Lee Fixture' })).innerHTML;
    expect(renamed.replaceAll('Lee Fixture', 'Dana Fixture')).toBe(original);
    // No party is named or colored for either: the section holds no party of the person at all.
    for (const theme of ['light', 'dark'] as const) {
      draw(base, { theme });
      const marks = [color[theme].success, color[theme].danger].map(written);
      for (const part of section().querySelectorAll<HTMLElement>('*')) {
        expect(marks, theme).not.toContain(part.style.color);
        expect(marks, theme).not.toContain(part.style.backgroundColor);
        expect(marks, theme).not.toContain(part.style.borderColor);
      }
    }
  });

  it('step one shows no direction', () => {
    setViewport(...COMPACT);
    draw(fixture('recordListed'));
    const root = section();
    // A body whose votes are listed: each topic is its name and the way to its votes.
    expect(idsIn(root).filter((id) => /-family-\d+/u.test(id))).toEqual([]);
    expect(screen.queryByTestId('record.summary')).toBeNull();
    expect(screen.queryByTestId('record.composition')).toBeNull();
    for (const said of [TOPIC_A.effect, TOPIC_A.reverse, TOPIC_B.effect, 'Voted', 'mostly']) {
      expect(root.textContent, said).not.toContain(said);
    }
    expect(screen.getByTestId('record.topic-0-votes').textContent).toBe('See 4 listed votes');
    expect(screen.getByTestId('record.topic-1-votes').textContent).toBe('See 2 listed votes');
    expect(screen.getByTestId('record.topic-0-votes').getAttribute('href')).toBe(
      '/c/dana-fixture/record/topic-a',
    );
  });

  it('topic line: all or nothing', () => {
    setViewport(...COMPACT);
    // Not live: no line, no footer of one, and no room kept for either.
    draw(fixture('recordTopicLineNotLive'));
    expect(idsIn(section()).filter((id) => id.includes('money-line'))).toEqual([]);
    expect(section().textContent).not.toContain(LIMITS);
    for (const name of ['recordTopicLineNames', 'recordTopicLineNone'] as const) {
      draw(fixture(name));
      const topic = screen.getByTestId('record.topic-0');
      const line = screen.getByTestId('record.topic-0-money-line');
      // The line is the topic's last part: everything else of the topic stands before it.
      for (const id of ['record.topic-0-family-0', 'record.topic-0-votes']) {
        expect(follows(screen.getByTestId(id), line), `${name} ${id}`).toBe(true);
      }
      // Its footer is the very next words.
      const texts = words(topic).map((node) => node.textContent);
      const at = texts.indexOf(line.textContent);
      expect(at, name).toBeGreaterThan(0);
      expect(texts[at + 1], name).toBe(LIMITS);
      // After the footer come only the line's own controls.
      expect(
        words(topic)
          .slice(at + 2)
          .every((node) => inControl(node)),
        name,
      ).toBe(true);
      expect(within(section()).getAllByText(LIMITS), name).toHaveLength(1);
    }
    // A line that names committees leads to those rows of Funding; a "none" line to the list.
    draw(fixture('recordTopicLineNames'));
    expect(screen.getByTestId('record.topic-0-money-line').getAttribute('href')).toBe(
      '/c/dana-fixture/funding?cycle=2026&committees=fec%3AC00000001%2Cfec%3AC00000002',
    );
    expect(screen.getByTestId('record.topic-0-money-line-list').getAttribute('href')).toBe(
      '/how-we-count#topic-topic-a',
    );
    draw(fixture('recordTopicLineNone'));
    expect(screen.getByTestId('record.topic-0-money-line').getAttribute('href')).toBe(
      '/how-we-count#topic-topic-a',
    );
  });

  it('the candidate gets the same line', () => {
    setViewport(...COMPACT);
    draw(fixture('recordTopicLineNames'));
    const danas = screen.getByTestId('record.topic-0-money-line').textContent;
    draw(fixture('recordCandidateTopicLines'));
    const sent = readyOf(fixture('recordCandidateTopicLines')).data.record.topics;
    expect(sent).toHaveLength(3);
    for (const [index, topic] of sent.entries()) {
      const region = screen.getByTestId(`record.topic-${String(index)}`);
      // The topic's heading, then the line: a candidate with no votes has nothing between them.
      expect(within(region).getByRole('heading', { level: 3 }).textContent).toBe(topic.topicName);
      const said = screen.getByTestId(`record.topic-${String(index)}-money-line`).textContent;
      // The sentence the senator's line is, with this person's name and these committees.
      const names = topic.moneyLine.committees.map((committee) => committee.name).join(', ');
      expect(said, topic.topicName).toBe(
        danas
          .replace('Dana Fixture', 'Lee Fixture')
          .replace('Fixture Committee A PAC, Fixture Committee B Fund', names),
      );
      expect(words(region).map((node) => node.textContent)[2], topic.topicName).toBe(LIMITS);
    }
  });

  it('money and votes never meet', () => {
    setViewport(...COMPACT);
    for (const name of [
      'recordTopicLineNames',
      'recordTopicLineNone',
      'recordTopicLineNoneUnchecked',
      'recordCandidateTopicLines',
      ...COVERAGE_AND_PRIOR_OFFICE,
    ] as const) {
      draw(fixture(name));
      // No row of Funding is drawn in the Record, and no amount beside a vote.
      expect(
        idsIn(section()).filter((id) => id.startsWith('funding.')),
        name,
      ).toEqual([]);
      // No family's lines and no vote link hold a sum of money.
      for (const id of idsIn(section()).filter((each) => /-(family-\d+|votes)$/u.test(each))) {
        expect(screen.getByTestId(id).textContent, `${name} ${id}`).not.toMatch(/\$/u);
      }
    }
  });

  it('category is a sentence', () => {
    setViewport(...COMPACT);
    for (const theme of ['light', 'dark'] as const) {
      draw(fixture('recordDirected'), { theme });
      const family = screen.getByTestId('record.topic-0-family-0');
      const category = within(family).getByText('Votes: mostly against fixture program A.');
      const first = words(family)[0];
      // The last sentence of the family, in the type and ink of its first: no tag and no color.
      expect(category.style.cssText, theme).toBe(first?.style.cssText);
      expect(category.children, theme).toHaveLength(0);
      expect(inControl(category), theme).toBe(false);
      expect(category.parentElement?.style.backgroundColor ?? '', theme).toBe('');
      expect(category.parentElement?.style.borderColor ?? '', theme).toBe('');
      // A topic with too few votes for a category reads in the same type.
      const tooFew = within(screen.getByTestId('record.topic-1-family-0')).getByText(
        'Too few counted votes for a category.',
      );
      expect(tooFew.style.cssText, theme).toBe(category.style.cssText);
    }
  });

  it('report from a family', () => {
    setViewport(...COMPACT);
    vi.useFakeTimers();
    // On a family's lines: the claim helper and its one reason, so there is nothing to choose.
    draw(fixture('recordReportClaim'));
    settle();
    const claim = screen.getByTestId(SHEET);
    expect(
      within(claim).getByText(
        'To report one vote or one measure, use Report a problem on its row.',
      ),
    ).toBeDefined();
    expect(within(claim).queryByRole('radiogroup')).toBeNull();
    expect(within(claim).queryAllByRole('radio')).toHaveLength(0);

    // On a quote: its two reasons, and none chosen.
    draw(withData(fixture('recordOwnWords'), { report: reportFlowStates.reportOpenQuote }));
    settle();
    const quote = screen.getByTestId(SHEET);
    const reasons = within(quote).getAllByRole('radio');
    expect(reasons.map((reason) => reason.getAttribute('data-testid'))).toEqual([
      `${SHEET}-reason-not_theirs`,
      `${SHEET}-reason-newer_statement`,
    ]);
    expect(reasons.filter((reason) => reason.getAttribute('aria-checked') === 'true')).toEqual([]);

    // A control opens the sheet for its own item.
    const onOpen = vi.fn();
    draw(
      withData(fixture('recordOwnWords'), {
        report: { ...reportFlowStates.reportIdleSignedIn, onOpen },
      }),
    );
    expect(screen.queryByTestId(SHEET)).toBeNull();
    fireEvent.click(screen.getByTestId('record.topic-0-family-0-report'));
    expect(onOpen).toHaveBeenLastCalledWith(
      expect.objectContaining({ targetType: 'claim', subject: TOPIC_A.name }),
    );
    fireEvent.click(screen.getByTestId('record.topic-0-quote-report'));
    expect(onOpen).toHaveBeenLastCalledWith(
      expect.objectContaining({ targetType: 'person_quote', subject: TOPIC_A.name }),
    );

    // With no session each control is a link to the correction form, and there is no sheet.
    draw(withData(fixture('recordOwnWords'), { report: reportFlowStates.reportLoggedOut }));
    settle();
    expect(screen.queryByTestId(SHEET)).toBeNull();
    const controls = idsIn(section()).filter((id) => id.endsWith('-report'));
    expect(controls.length).toBeGreaterThanOrEqual(3);
    for (const id of controls) {
      const control = screen.getByTestId(id);
      expect(control.getAttribute('role'), id).toBe('link');
      expect(control.getAttribute('href'), id).toBe(reportFlowStates.reportLoggedOut.supportHref);
      expect(control.textContent, id).toBe(REPORT_FORM);
    }
    expect(within(section()).queryByRole('button', { name: REPORT })).toBeNull();
  });

  it("owner's reply", () => {
    setViewport(...EXPANDED);
    vi.useFakeTimers();
    // The owner's view: the reply's own control, and the list of topics a reply may be started on.
    const onOpen = vi.fn();
    const owner = readyOf(fixture('recordReplyOwner'));
    if (owner.data.reply === null) {
      throw new Error('the owner fixture has no editor');
    }
    draw(withData(owner, { reply: { ...owner.data.reply, onOpen } }));
    const edit = screen.getByTestId('record.topic-0-reply-edit');
    expect(edit.textContent).toBe('Edit reply');
    fireEvent.click(edit);
    expect(onOpen).toHaveBeenLastCalledWith(TOPIC_A.issueId);
    // A topic with no reply offers one.
    expect(screen.getByTestId('record.topic-1-reply-edit').textContent).toBe('Add a reply');
    const other = screen.getByTestId('record.section-other-topic');
    expect(screen.getByRole('combobox', { name: 'Reply on another topic' })).toBe(other);
    fireEvent.click(other);
    const options = screen.getAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual([
      'Fixture topic C',
      'Fixture topic D',
    ]);
    fireEvent.click(options[1] ?? other);
    expect(onOpen).toHaveBeenLastCalledWith('topic-d');
    // Every other reader gets the reply and no control.
    draw(fixture('recordReply'));
    expect(screen.getByTestId('record.topic-0-reply').textContent).toContain(
      'The fixture reply, first line.',
    );
    expect(idsIn(section()).filter((id) => id.endsWith('-reply-edit'))).toEqual([]);
    expect(screen.queryByTestId('record.section-other-topic')).toBeNull();

    // The editor opens with the saved text, under a heading that names the topic.
    const onSave = vi.fn();
    const onRemove = vi.fn();
    const editing = readyOf(fixture('recordReplyEditing'));
    if (editing.data.reply === null) {
      throw new Error('the editing fixture has no editor');
    }
    draw(withData(editing, { reply: { ...editing.data.reply, onSave, onRemove } }));
    settle();
    const editor = screen.getByTestId(EDITOR);
    expect(screen.getByRole('dialog', { name: 'Reply on Fixture topic A' })).toBe(editor);
    const field = editor.querySelector('textarea');
    expect(field?.value).toBe('The fixture reply, first line.\nIts second line.\nIts third line.');
    fireEvent.click(screen.getByTestId(`${EDITOR}-save`));
    expect(onSave).toHaveBeenCalledWith(field?.value);
    // Remove asks first, in a dialog that takes the editor's place.
    expect(screen.queryByTestId('record.reply-remove-dialog')).toBeNull();
    fireEvent.click(screen.getByTestId(`${EDITOR}-remove`));
    settle();
    const dialog = screen.getByTestId('record.reply-remove-dialog');
    expect(within(dialog).getByText('Remove this reply?')).toBeDefined();
    expect(screen.queryByTestId(EDITOR)).toBeNull();
    expect(onRemove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('record.reply-remove-dialog-confirm'));
    expect(onRemove).toHaveBeenCalledTimes(1);

    // A refusal about the text stands under the field.
    draw(fixture('recordReplyRefused'));
    settle();
    expect(within(screen.getByTestId(EDITOR)).getByRole('alert').textContent).toContain(
      "That text can't be used. Change it and try again.",
    );
    expect(screen.queryByTestId(`${EDITOR}-error`)).toBeNull();
  });

  it('history', () => {
    setViewport(...COMPACT);
    vi.useFakeTimers();
    draw(fixture('recordQuoteHistoryOpen'));
    settle();
    const sheet = screen.getByTestId(HISTORY);
    expect(screen.getByRole('dialog', { name: 'Statements on this topic' })).toBe(sheet);
    // Two statements, the current one first.
    const first = screen.getByTestId(`${HISTORY}-0`);
    const second = screen.getByTestId(`${HISTORY}-1`);
    expect(first.textContent).toContain('We will keep fixture program A open.');
    expect(second.textContent).toContain('Fixture program A needs a second look.');
    expect(follows(first, second)).toBe(true);
    expect(screen.queryByTestId(`${HISTORY}-2`)).toBeNull();
    // Each has its own source and report control, and none opens a further history.
    for (const index of [0, 1]) {
      expect(screen.getByTestId(`${HISTORY}-${String(index)}-source`)).toBeDefined();
      expect(screen.getByTestId(`${HISTORY}-${String(index)}-report`).textContent).toBe(REPORT);
      expect(screen.queryByTestId(`${HISTORY}-${String(index)}-history`)).toBeNull();
    }
    // The topic's own quote opens the history for its topic.
    const onOpen = vi.fn();
    const closed = readyOf(fixture('recordOwnWords'));
    draw(withData(closed, { quoteHistory: { ...closed.data.quoteHistory, onOpen } }));
    settle();
    expect(screen.queryByTestId(HISTORY)).toBeNull();
    fireEvent.click(screen.getByTestId('record.topic-0-quote-history'));
    expect(onOpen).toHaveBeenCalledWith(TOPIC_A.issueId);
  });

  it('unchecked detail', () => {
    vi.useFakeTimers();
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      draw(fixture('recordTopicLineUncheckedOpen'));
      const detail = 'record.topic-0-money-line-detail';
      expect(screen.queryByTestId(detail)).toBeNull();
      expect(section().textContent).not.toContain('Fixture Committee A PAC');
      fireEvent.click(screen.getByTestId('record.topic-0-money-line'));
      settle();
      const overlay = screen.getByTestId(detail);
      expect(screen.getByRole('dialog', { name: 'Could not be checked yet' })).toBe(overlay);
      for (const committee of [
        'Fixture Committee A PAC',
        'Fixture Committee B Fund',
        'Fixture Committee C Action Fund',
        'Fixture Committee D Fund',
      ]) {
        expect(within(overlay).getByText(committee).closest(CONTROL)).toBeNull();
      }
      expect(screen.getByTestId('record.topic-0-money-line-detail-list').getAttribute('href')).toBe(
        '/how-we-count#topic-topic-a',
      );
    }
  });

  it('stale writes are disabled', () => {
    setViewport(...COMPACT);
    // Stale: every control that writes is shown and cannot be used.
    const owner = readyOf(fixture('recordReplyOwner'));
    const stale: ReadyModel = {
      ...withRecord(owner, (record) => ({
        ...record,
        topics: record.topics.map((topic, index) =>
          index === 0
            ? {
                ...topic,
                ownWords:
                  readyOf(fixture('recordOwnWords')).data.record.topics[0]?.ownWords ?? null,
              }
            : topic,
        ),
      })),
      stale: true,
    };
    const onOpen = vi.fn();
    draw(withData(stale, { report: { ...reportFlowStates.reportIdleSignedIn, onOpen } }));
    const writes = idsIn(section()).filter((id) => /-(report|reply-edit)$/u.test(id));
    expect(writes).toEqual([
      'record.topic-0-family-0-report',
      'record.topic-0-quote-report',
      'record.topic-0-reply-edit',
      'record.topic-1-family-0-report',
      'record.topic-1-reply-edit',
    ]);
    for (const id of writes) {
      const control = screen.getByTestId(id);
      expect(control.textContent, id).toBe(OFFLINE);
      expect(control.getAttribute('aria-disabled'), id).toBe('true');
      expect(control.getAttribute('href'), id).toBeNull();
      fireEvent.click(control);
    }
    expect(onOpen).not.toHaveBeenCalled();
    // Reading stays: the votes link, the method link and the quote's source still lead on.
    expect(screen.getByTestId('record.topic-0-votes').getAttribute('href')).toBe(
      '/c/dana-fixture/record/topic-a',
    );
    expect(screen.getByTestId('record.method-link').getAttribute('aria-disabled')).not.toBe('true');
    // The plain stale fixture: its report controls read the same.
    draw(fixture('recordStale'));
    const controls = idsIn(section()).filter((id) => id.endsWith('-report'));
    expect(controls.length).toBeGreaterThanOrEqual(2);
    for (const id of controls) {
      expect(screen.getByTestId(id).textContent, id).toBe(OFFLINE);
    }
    // Fresh, the same controls can be used.
    draw(fixture('recordDirected'));
    expect(screen.getByTestId('record.topic-0-family-0-report').textContent).toBe(REPORT);
  });

  it('text scale and long phrases', () => {
    setViewport(...SMALL);
    for (const name of ['recordTextScale', 'recordLongPhrases'] as const) {
      draw(fixture(name), { textScale: 1.3 });
      const root = section();
      const sentences = words(root).filter((node) => !inControl(node));
      expect(sentences.length, name).toBeGreaterThan(5);
      for (const node of sentences) {
        // Every sentence wraps and grows: nothing cuts it and nothing holds its height.
        expect(node.style.height, `${name}: ${node.textContent}`).toBe('');
        expect(node.style.maxHeight, `${name}: ${node.textContent}`).toBe('');
        expect(node.style.cssText, `${name}: ${node.textContent}`).not.toContain('line-clamp');
        expect(node.style.whiteSpace, `${name}: ${node.textContent}`).not.toBe('nowrap');
      }
      // A line that can be pressed grows with its sentence too.
      for (const id of idsIn(root).filter((each) => each.endsWith('-side-rule'))) {
        expect(screen.getByTestId(id).style.height, `${name} ${id}`).toBe('');
      }
    }
    // The long topic name is its heading in full.
    expect(within(section()).getByRole('heading', { level: 3 }).textContent).toHaveLength(120);
    // The fixed footers are part of every record that has them.
    expect(FOOTERS).toHaveLength(2);
  });

  it('the lens shows only my topics', () => {
    const vm = readyOf(fixture('recordLensMine'));
    const { record, topics } = vm.data;
    expect(topics.length).toBeGreaterThan(0);
    expect(topics.length).toBeLessThan(record.topics.length);
    draw(vm);
    // The control stands in the section, with the viewer's issues chosen.
    const lens = within(section()).getByTestId('record.lens');
    expect(lens.getAttribute('role')).toBe('radiogroup');
    expect(screen.getByTestId('record.lens-mine').getAttribute('aria-checked')).toBe('true');
    expect(screen.getByTestId('record.lens-all').getAttribute('aria-checked')).toBe('false');
    // Only the viewer's topics are drawn, each at the place it has in the record.
    const mine = new Set(topics.map((topic) => topic.issueId));
    record.topics.forEach((topic, n) => {
      const block = screen.queryByTestId(`record.topic-${String(n)}`);
      expect(block !== null, topic.topicName).toBe(mine.has(topic.issueId));
      if (block !== null) {
        expect(within(block).getByRole('heading', { level: 3 }).textContent).toBe(topic.topicName);
      }
    });
    // The lens hides topics and nothing else: the as-of line and the footers stand.
    expect(screen.getByTestId('record.as-of')).toBeDefined();
    expect(screen.getByTestId('record.footers')).toBeDefined();

    // "All topics" lists every topic of the record, in the order sent.
    const all = readyOf(fixture('recordLensAll'));
    draw(all);
    expect(screen.getByTestId('record.lens-all').getAttribute('aria-checked')).toBe('true');
    expect(
      within(section())
        .getAllByRole('heading', { level: 3 })
        .map((node) => node.textContent),
    ).toEqual(all.data.record.topics.map((topic) => topic.topicName));

    // A press passes the choice to the view-model, which holds it.
    const onChange = vi.fn<(value: 'mine' | 'all') => void>();
    draw(withData(all, { lens: { value: 'all', shown: true, onChange } }));
    fireEvent.click(screen.getByTestId('record.lens-mine'));
    expect(onChange.mock.calls).toEqual([['mine']]);
  });

  it('no lens without issues', () => {
    const vm = readyOf(fixture('recordLensNoIssues'));
    expect(vm.data.lens.shown).toBe(false);
    draw(vm);
    expect(screen.queryByTestId('record.lens')).toBeNull();
    expect(screen.queryByRole('radiogroup')).toBeNull();
    // Every topic is listed, as sent.
    expect(
      within(section())
        .getAllByRole('heading', { level: 3 })
        .map((node) => node.textContent),
    ).toEqual(vm.data.record.topics.map((topic) => topic.topicName));
    // The same holds for every fixture whose viewer has no issues.
    draw(fixture('recordDirected'));
    expect(screen.queryByTestId('record.lens')).toBeNull();
  });

  it('executive block for a governor only', () => {
    const governor = readyOf(fixture('recordExecutiveGovernor'));
    const { executive } = governor.data.record;
    if (executive === null) {
      throw new Error('the fixture holds executive actions');
    }
    draw(governor);
    const block = within(section()).getByRole('group', { name: 'Executive actions' });
    expect(block).toBe(screen.getByTestId('record.executive'));
    // The yearly sentences as sent, newest first.
    expect(within(block).getByText('In 2026: 212 signed into law, 9 vetoed.')).toBeDefined();
    expect(within(block).getByText('In 2025: 305 signed into law, 14 vetoed.')).toBeDefined();
    // The latest acts in the order sent, each with its official page.
    const rows = executive.latest.map((_row, n) =>
      screen.getByTestId(`record.executive-row-${String(n)}`),
    );
    expect(rows.map((row) => words(row)[0]?.textContent)).toEqual([
      'Signed ZZ 141, "An act concerning fixture program 141".',
      'Vetoed ZZ 139, "An act concerning fixture program 139".',
      'Issued Executive Order 2026-07, "Fixture order on the state water plan".',
    ]);
    executive.latest.forEach((row, n) => {
      const link = screen.getByTestId(`record.executive-row-${String(n)}-link-0`);
      expect(link.getAttribute('href')).toBe(row.links[0]?.url);
    });
    // A signature and a veto are drawn alike: the same type, and no mark of either.
    const [signed, vetoed] = rows.map((row) => words(row)[0]);
    expect(signed?.style.cssText).toBe(vetoed?.style.cssText);
    expect(block.querySelectorAll('svg:not([aria-hidden="true"] svg)')).toHaveLength(0);
    // Each act carries the report control on its own target.
    executive.latest.forEach((_row, n) => {
      expect(screen.getByTestId(`record.executive-row-${String(n)}-report`).textContent).toBe(
        'Report a problem',
      );
    });
    // The way to the whole list carries the count the server sent.
    const all = screen.getByTestId('record.executive-all');
    expect(all.textContent).toContain('See all 548 actions');
    expect(governor.data.actionsHref).toBe(executive.href);
    expect(all.closest('a')?.getAttribute('href') ?? all.getAttribute('href')).toBe(executive.href);

    // A sheriff's office with one agreement on the list: the agreement, and no way on.
    draw(fixture('recordExecutive287g'));
    expect(words(screen.getByTestId('record.executive-row-0'))[0]?.textContent).toBe(
      "The Fixture County Sheriff's Office has a 287(g) agreement with ICE (jail enforcement model), signed Thursday, April 17, 2025.",
    );
    expect(screen.queryByTestId('record.executive-all')).toBeNull();

    // An office that takes no executive action has no such block, and no line that says "none".
    for (const name of ['recordDirected', 'recordListed', 'recordCommittees'] as const) {
      draw(fixture(name));
      expect(screen.queryByTestId('record.executive'), name).toBeNull();
      expect(section().textContent, name).not.toContain('Executive actions');
    }
  });

  it('attendance and committees stand under their body', () => {
    const vm = readyOf(fixture('recordDepthTextScale'));
    const service = vm.data.service;
    if (service === null) {
      throw new Error('the fixture holds committee seats and attendance');
    }
    draw(vm);
    const attendance = screen.getByTestId('record.body-0-attendance');
    // Attendance is its sentences: the counts stay inside them, and nothing is drawn from them.
    expect(words(attendance).map((node) => node.textContent)).toEqual([
      'Voted on 1,182 of 1,190 roll calls held from Monday, January 13, 2025 to Friday, October 30, 2026.',
      '6 absences were excused.',
      'legislature.example.org',
      'Voted on 1,001 of 1,044 roll calls held from Monday, January 9, 2023 to Friday, December 20, 2024.',
      'legislature.example.org',
    ]);
    expect(attendance.textContent).not.toContain('%');
    expect(
      attendance.querySelectorAll('svg, canvas, [role="progressbar"], [role="meter"]'),
    ).toHaveLength(0);
    // The committees follow, one sentence per seat in the order sent.
    const committees = screen.getByTestId('record.body-0-committees');
    expect(follows(attendance, committees)).toBe(true);
    expect(
      within(committees)
        .getAllByRole('listitem')
        .map((item) => words(item)[0]?.textContent),
    ).toEqual([
      'Chair, Fixture Committee on Ways and Means.',
      'Member, Fixture Committee on Transportation.',
      'Co-chair, Fixture Subcommittee on Rail.',
    ]);
    expect(service.committees).toHaveLength(3);
    // Each seat carries the report control on its own target.
    service.committees.forEach((_seat, n) => {
      expect(
        screen.getByTestId(`record.body-0-committees-seat-${String(n)}-report`).textContent,
      ).toBe('Report a problem');
    });
    // Both stand in the body's own group, after its as-of line and before the first topic.
    expect(follows(screen.getByTestId('record.as-of'), attendance)).toBe(true);
    expect(follows(committees, screen.getByTestId('record.topic-0'))).toBe(true);

    // Each family shows alone where only it was sent.
    draw(fixture('recordAttendance'));
    expect(screen.getByTestId('record.body-0-attendance')).toBeDefined();
    expect(screen.queryByTestId('record.body-0-committees')).toBeNull();
    draw(fixture('recordCommittees'));
    expect(screen.getByTestId('record.body-0-committees')).toBeDefined();
    expect(screen.queryByTestId('record.body-0-attendance')).toBeNull();
    // A record sent with neither draws neither, and no "none".
    draw(fixture('recordDirected'));
    expect(screen.queryByTestId('record.body-0-attendance')).toBeNull();
    expect(screen.queryByTestId('record.body-0-committees')).toBeNull();
    expect(section().textContent).not.toContain('Committees');
  });

  it('documents are listed as themselves, and reported from their row', () => {
    setViewport(...COMPACT);
    vi.useFakeTimers();
    const onOpen = vi.fn<RecordSectionData['report']['onOpen']>();
    const vm = readyOf(fixture('recordDocuments'));
    const documents = vm.data.documents;
    if (documents === null) {
      throw new Error('the fixture holds documents');
    }
    draw(withData(vm, { report: { ...reportFlowStates.reportIdleSignedIn, onOpen } }));
    const block = within(section()).getByRole('group', { name: 'Disclosures and ethics records' });
    expect(block).toBe(screen.getByTestId('record.documents'));
    // The disclosures, then the ethics documents, each family in the order sent.
    const sent = [...documents.financialDisclosures, ...documents.ethics];
    sent.forEach((document, n) => {
      const row = screen.getByTestId(`record.document-${String(n)}`);
      expect(words(row)[0]?.textContent).toBe(document.title);
      expect(row.textContent).toContain(document.publisher.name);
      expect(screen.getByTestId(`record.document-${String(n)}-open`).getAttribute('href')).toBe(
        document.documentUrl,
      );
    });
    // The ethics letter carries its own words, in quotation marks; a filing carries none.
    const letter = screen.getByTestId('record.document-2');
    expect(within(letter).getByText(`"${sent[2]?.quote ?? ''}"`)).toBeDefined();
    expect(screen.getByTestId('record.document-0').textContent).not.toContain('"');
    // Nothing counts, rates or marks them.
    expect(block.textContent).not.toMatch(/\b3 (documents|records)\b|violation|cleared/i);
    expect(block.querySelectorAll('svg:not(a svg)')).toHaveLength(0);
    // Report a problem opens the sheet for that document.
    fireEvent.click(screen.getByTestId('record.document-2-report'));
    expect(onOpen.mock.calls).toEqual([[{ ...sent[2]?.reportTarget, subject: sent[2]?.title }]]);

    // A held document keeps its title and shows the notice in place of its words and its link.
    const held = readyOf(fixture('recordDocumentHeld'));
    draw(held);
    const heldRow = screen.getByTestId('record.document-2');
    expect(words(heldRow)[0]?.textContent).toBe(sent[2]?.title);
    expect(
      screen.getByTestId('record.document-2-under-review').querySelector('[role="status"]')
        ?.textContent,
    ).toBe(UNDER_REVIEW);
    expect(heldRow.textContent).not.toContain(sent[2]?.quote);
    expect(screen.queryByTestId('record.document-2-open')).toBeNull();
    expect(screen.queryByTestId('record.document-2-report')).toBeNull();
    // The documents around it stand as they were.
    expect(screen.getByTestId('record.document-0-open')).toBeDefined();

    // While the answer is stale the control is shown and cannot be used.
    draw({ ...vm, stale: true });
    const offline = screen.getByTestId('record.document-2-report');
    expect(offline.textContent).toBe(OFFLINE);
    expect(
      offline.getAttribute('aria-disabled') ?? offline.getAttribute('disabled'),
    ).not.toBeNull();
    // A reader with no session gets the correction form's link.
    draw(withData(vm, { report: reportFlowStates.reportLoggedOut }));
    expect(screen.getByTestId('record.document-2-report').textContent).toBe(REPORT_FORM);
  });

  it('a line of the depth parts this build has no words for is left out and counted', () => {
    const vm = readyOf(fixture('recordDepthTextScale'));
    draw(vm);
    expect(section().textContent).not.toContain(NEWER);
    const service = vm.data.service;
    if (service === null) {
      throw new Error('the fixture holds committee seats and attendance');
    }
    const [first, ...others] = service.committees;
    if (first === undefined) {
      throw new Error('the fixture holds a committee seat');
    }
    const newer = { ...first, line: { ...first.line, template: 'record.committee_newer' } };
    draw(
      withData(vm, {
        service: { ...service, committees: [newer as typeof first, ...others] },
      }),
    );
    // The seat is left out, the others keep their order, and the one note stands at the foot.
    expect(
      within(screen.getByTestId('record.body-0-committees'))
        .getAllByRole('listitem')
        .map((item) => words(item)[0]?.textContent),
    ).toEqual([
      'Member, Fixture Committee on Transportation.',
      'Co-chair, Fixture Subcommittee on Rail.',
    ]);
    expect(within(screen.getByTestId('record.footers')).getByText(NEWER)).toBeDefined();
  });

  it('the newest votes stand after the topics, with a rule between two and the way to all of them', () => {
    const vm = readyOf(fixture('recordVotesBoth'));
    draw(vm);
    const block = screen.getByTestId('record.all-votes');
    const { votes } = vm.data;
    if (votes?.status !== 'ready') {
      throw new Error('the fixture lists votes');
    }
    expect(within(block).getAllByTestId(/^record\.all-votes-row-\d$/u)).toHaveLength(
      votes.rows.length,
    );
    const lastTopic = screen.getByTestId(
      `record.topic-${String(vm.data.record.topics.length - 1)}`,
    );
    expect(lastTopic.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(screen.getByTestId('record.all-votes-all').getAttribute('href')).toBe(votes.href);
    votes.rows.forEach((row, n) => {
      expect(screen.queryByTestId(`record.all-votes-topic-${String(n)}`) === null).toBe(
        row.topic === null,
      );
    });
  });

  it('a person whose votes have no topic has the section, their body and the votes', () => {
    draw(fixture('recordVotesNoTopic'));
    expect(section().textContent).toContain('Fixture Town Council');
    expect(section().textContent).toContain('Approved 7-0.');
    expect(section().textContent).not.toMatch(/no votes/iu);
    expect(screen.queryByTestId('record.topic-0')).toBeNull();
    // The row's detail opens over the section.
    fireEvent.click(screen.getByTestId('record.all-votes-row-0-receipt'));
    expect(screen.getByTestId('record.all-votes-detail').textContent).toContain('2025-140');
  });

  it('the newest votes while they load, and when they fail', () => {
    draw(fixture('recordVotesLoading'));
    expect(screen.getByTestId('record.all-votes-loading').getAttribute('aria-busy')).toBe('true');
    // Nothing stands under them yet that they would push down.
    expect(screen.queryByTestId('record.footers')).toBeNull();
    const vm = readyOf(fixture('recordVotesFailed'));
    const onRetry = vi.fn<() => void>();
    draw(withData(vm, { votes: { status: 'failed', code: 'internal', onRetry } }));
    expect(screen.getByTestId('record.footers')).toBeTruthy();
    fireEvent.click(screen.getByTestId('record.all-votes-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
    draw(withData(vm, { votes: { status: 'failed', code: null, onRetry } }));
    expect(screen.getByTestId('record.all-votes').textContent).toContain('No connection.');
  });
});
