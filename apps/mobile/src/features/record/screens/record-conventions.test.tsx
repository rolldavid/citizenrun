import type {
  CommitteeDetail,
  MeasureDetail,
  RecordTopic,
  RecordVoteRow,
} from '@citizenrun/shared';
import { ROW_FLOOR_CENTS } from '@citizenrun/shared/funding';
import { renderLine } from '@citizenrun/shared/record';
import type { RenderedLine } from '@citizenrun/shared/record';
import { cleanup } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  byTestIdPattern,
  loadOnDemandPages,
  registeredFixtures,
} from '@/conventions/testing/render-registry';
import type { RegisteredFixture } from '@/conventions/testing/render-registry';
import { textNodes } from '@/conventions/testing/ui-probe';
import type { CommitteeViewModel } from '@/features/funding';
import type { HowWeCountViewModel } from '@/features/method';
import { loadPersonFunding, loadPersonRecord } from '@/features/profile';
import type { PersonViewModel } from '@/features/profile';
import { getI18n } from '@/lib/i18n';
import { loadGestureParts } from '@/ui/components/gesture-parts-loader';

import type { MeasureViewModel } from '../view-models/measure.types';
import type { PersonRecordViewModel } from '../view-models/person-record.types';
import type { RecordIssueBody, RecordIssueViewModel } from '../view-models/record-issue.types';
import type { RecordSectionModel } from '../view-models/record-section.types';

// The probes are loaded before any module draws text, so the mocks below can hand them out.
const probe = await vi.hoisted(async () => import('@/conventions/testing/ui-probe'));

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
// C-Text writes its role and tone into the page; the components that stand for a figure with a
// picture mark themselves. Each mock replaces the defining module, so nested imports see it too.
vi.mock('@/ui/components/text', probe.probeText);
vi.mock('@/ui/components/meter', probe.probeForbidden('Meter'));
vi.mock('@/ui/components/big-number', probe.probeForbidden('BigNumber'));
vi.mock('@/ui/components/lean-bar', probe.probeForbidden('LeanBar'));
vi.mock('@/ui/components/deadline-ring', probe.probeForbidden('DeadlineRing'));
vi.mock('@/ui/components/flag', probe.probeForbidden('Flag'));
vi.mock('@/ui/components/issue-tile', probe.probeForbidden('IssueTile'));
vi.mock('@/ui/components/issue-chip', probe.probeForbidden('IssueChip'));

// TEST-screens-record, the cases every registered fixture of the record screens is held to: plain
// type, the server's order, no direction at step one, the topic line all or nothing and carrying only
// sent values, votes and money in their own families, a category as a sentence and the vote after
// the motion. Each case draws every fixture the screen registry holds for its screens, so a fixture
// added later falls under it without a change here. A fixture that is not ready is drawn, and only
// the comparisons with its data are skipped.

/** One screen drawn from its fixture, on a runner much slower than a laptop. */
const DRAW_TIMEOUT_MS = 20_000;

const ALLOWED_ROLES: readonly string[] = [
  'heading',
  'title',
  'body',
  'bodyStrong',
  'label',
  'caption',
  'captionStrong',
  'meta',
  'eyebrow',
];

/** What a topic's counts read: "7 of 9". */
const COUNTS = /^[\d,]+ of [\d,]+$/u;

/** The blocks whose text is plain type. */
const PLAIN_BLOCKS = [
  'record.section',
  'record.issue-screen',
  'measure.screen',
  'committee.screen',
  'method.screen',
] as const;

const CATEGORY_TEMPLATES: readonly string[] = ['record.category_for', 'record.category_against'];

const t = getI18n().t;

/** A line as the app writes it, in English. */
function sentence(line: RenderedLine): string | null {
  return renderLine(line, t);
}

const LIMITS_TOPIC = sentence({ template: 'money.limits_topic', values: {} });
const COUNTED_YES = t('record:ui.counted.yes');
/**
 * The floor a "none" line states (`money.pointer_none`, whose `floorCents` 12c sends): the one sum a
 * topic line holds, and no contribution. It is taken out before the line is read for an amount.
 */
const FLOOR = `${getI18n().services.formatter?.format(ROW_FLOOR_CENTS, 'money', 'en', {}) ?? ''} or more`;

type Ready<T> = Extract<T, { status: 'ready' }> extends { data: infer D } ? D : never;
type SectionData = Ready<NonNullable<RecordSectionModel>>;

/** The Record section's data a fixture draws, where it draws a ready one. */
function sectionData(fixture: RegisteredFixture): SectionData | null {
  switch (fixture.screenId) {
    case 'record-section': {
      const vm = fixture.vm as RecordSectionModel;
      return vm?.status === 'ready' ? vm.data : null;
    }
    case 'c-slug-record': {
      const vm = fixture.vm as PersonRecordViewModel;
      return vm.status === 'ready' && vm.data.section.status === 'ready'
        ? vm.data.section.data
        : null;
    }
    case 'c-slug': {
      const vm = fixture.vm as PersonViewModel;
      const section = vm.status === 'ready' ? (vm.data.record?.section ?? null) : null;
      if (section === null || !('model' in section)) {
        return null;
      }
      return section.model?.status === 'ready' ? section.model.data : null;
    }
    default:
      return null;
  }
}

/** The votes screen's data a fixture draws, where it draws a ready one. */
function issueData(fixture: RegisteredFixture): Ready<RecordIssueViewModel> | null {
  if (fixture.screenId !== 'c-slug-record-issue') {
    return null;
  }
  const vm = fixture.vm as RecordIssueViewModel;
  return vm.status === 'ready' ? vm.data : null;
}

/** The measure a fixture draws, where it draws a ready one. */
function measureData(fixture: RegisteredFixture): MeasureDetail | null {
  if (fixture.screenId !== 'measures-slug') {
    return null;
  }
  const vm = fixture.vm as MeasureViewModel;
  return vm.status === 'ready' ? vm.data.measure : null;
}

/** The committee a fixture draws, where it draws a ready one. */
function committeeData(fixture: RegisteredFixture): CommitteeDetail | null {
  if (fixture.screenId !== 'committees-id') {
    return null;
  }
  const vm = fixture.vm as CommitteeViewModel;
  return vm.status === 'ready' ? vm.data.committee : null;
}

/** The method page's data a fixture draws, where it draws a ready one. */
function methodData(fixture: RegisteredFixture): Ready<HowWeCountViewModel> | null {
  if (fixture.screenId !== 'how-we-count') {
    return null;
  }
  const vm = fixture.vm as HowWeCountViewModel;
  return vm.status === 'ready' ? vm.data : null;
}

/** One topic as a screen draws it: where its parts are, by their ids. */
type TopicView = {
  topic: RecordTopic;
  /** The topic's own block; null on the votes screen, which is one topic. */
  block: string | null;
  moneyLine: string;
  family: (m: number) => string;
};

/** The topics a fixture draws, with their ids; empty where it draws no ready data. */
function topicViews(fixture: RegisteredFixture): TopicView[] {
  const issue = issueData(fixture);
  if (issue !== null) {
    return [
      {
        topic: issue.topic,
        block: null,
        moneyLine: 'record.issue-money-line',
        family: (m) => `record.issue-family-${String(m)}`,
      },
    ];
  }
  const section = sectionData(fixture);
  if (section === null) {
    return [];
  }
  return section.record.topics.map((topic, n) => ({
    topic,
    block: `record.topic-${String(n)}`,
    moneyLine: `record.topic-${String(n)}-money-line`,
    family: (m) => `record.topic-${String(n)}-family-${String(m)}`,
  }));
}

/** The vote rows a fixture draws, by position; empty where it draws none. */
function voteRows(fixture: RegisteredFixture): readonly RecordVoteRow[] {
  return issueData(fixture)?.votes.items ?? [];
}

function byId(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
}

/** The deepest C-Text under `root` whose whole text is `text`. */
function textsEqual(root: ParentNode, text: string): ReturnType<typeof textNodes> {
  const nodes = textNodes(root).filter((node) => node.text === text);
  return nodes.filter(
    (node) => !nodes.some((other) => other !== node && node.el.contains(other.el)),
  );
}

/** The page's own text nodes under `root`, in document order. */
function domTexts(root: Node): Text[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const found: Text[] = [];
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (node instanceof Text && node.data.trim() !== '') {
      found.push(node);
    }
  }
  return found;
}

/** True when `later` comes after `earlier` in document order and is not inside it. */
function follows(earlier: Node, later: Node): boolean {
  return (
    !earlier.contains(later) &&
    (earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
  );
}

/** The registered fixtures of these screens, each drawn in its own case. */
function eachFixture(
  screenIds: readonly string[],
  check: (fixture: RegisteredFixture, name: string) => void,
): void {
  for (const fixture of registeredFixtures(screenIds)) {
    const name = `${fixture.screenId} ${fixture.name}`;
    it(name, { timeout: DRAW_TIMEOUT_MS }, () => {
      fixture.render();
      check(fixture, name);
    });
  }
}

/** How many comparisons each case made: a case that compared nothing proves nothing. */
const compared = new Map<string, number>();

function count(caseName: string): void {
  compared.set(caseName, (compared.get(caseName) ?? 0) + 1);
}

beforeAll(async () => {
  // The sheets drawn with the gesture library, and the person page's Record and Funding blocks,
  // load on demand: loaded here, they are drawn on the first render.
  await loadGestureParts();
  await loadPersonFunding();
  await loadPersonRecord();
  // What draws a loaded person loads on demand as well.
  await loadOnDemandPages();
});

afterEach(() => {
  cleanup();
});

afterAll(() => {
  // Every case below compared real data with what was drawn at least once.
  for (const caseName of [
    'plain type only',
    'order is the server’s',
    'step one shows no direction',
    'topic line: all or nothing',
    'topic line carries no amount',
    'votes and money never share a component',
    'category is a sentence',
    'vote after motion',
  ]) {
    expect(compared.get(caseName) ?? 0, caseName).toBeGreaterThan(0);
  }
});

describe('plain type only', () => {
  eachFixture(
    [
      'record-section',
      'c-slug-record',
      'c-slug',
      'c-slug-record-issue',
      'measures-slug',
      'committees-id',
      'how-we-count',
    ],
    (_fixture, name) => {
      for (const id of PLAIN_BLOCKS) {
        const block = byId(id);
        if (block === null) {
          continue;
        }
        count('plain type only');
        for (const node of textNodes(block)) {
          if (COUNTS.test(node.text)) {
            // A topic's counts, whichever way they fall: number type in the text's own ink.
            expect(`${node.role} ${node.tone}`, `${name}: ${id} "${node.text}"`).toBe(
              'numeralHeading primary',
            );
            continue;
          }
          expect(ALLOWED_ROLES, `${name}: ${id} "${node.text}"`).toContain(node.role);
        }
        const forbidden = [...block.querySelectorAll('[data-forbidden]')].map((element) =>
          element.getAttribute('data-forbidden'),
        );
        expect(forbidden, `${name}: ${id}`).toEqual([]);
      }
    },
  );
});

describe('order is the server’s', () => {
  /** The element at a position holds the value given for that position. */
  function expectHolds(id: string, value: string | null, name: string): void {
    const element = byId(id);
    expect(element, `${name}: ${id} is drawn`).not.toBeNull();
    if (value !== null) {
      expect(element?.textContent ?? '', `${name}: ${id}`).toContain(value);
    }
    count('order is the server’s');
  }

  eachFixture(
    ['record-section', 'c-slug-record', 'c-slug-record-issue', 'measures-slug', 'committees-id'],
    (fixture, name) => {
      const section = fixture.screenId === 'c-slug-record-issue' ? null : sectionData(fixture);
      if (section !== null) {
        const { topics } = section.record;
        // A topic that holds nothing to draw is left out; the others keep their positions.
        topics.forEach((topic, n) => {
          const id = `record.topic-${String(n)}`;
          if (byId(id) !== null) {
            expectHolds(id, topic.topicName, name);
          }
        });
        expect(byId(`record.topic-${String(topics.length)}`), name).toBeNull();
      }
      // A held item keeps its position; what it holds is not drawn.
      voteRows(fixture).forEach((row, n) => {
        expectHolds(
          `record.vote-${String(n)}`,
          row.underReview ? null : row.measure.identifier,
          name,
        );
      });
      const measure = measureData(fixture);
      if (measure !== null) {
        measure.labels.forEach((label, n) => {
          expectHolds(`measure.label-${String(n)}`, label.topicName, name);
        });
        measure.rollCalls.forEach((roll, n) => {
          expectHolds(`measure.roll-call-${String(n)}`, roll.motion, name);
        });
      }
      const committee = committeeData(fixture);
      if (committee !== null) {
        committee.topics.forEach((topic, n) => {
          expectHolds(
            `committee.topic-${String(n)}`,
            topic.underReview ? null : topic.topicName,
            name,
          );
        });
      }
    },
  );

  eachFixture(['how-we-count'], (fixture, name) => {
    const data = methodData(fixture);
    const topics = data?.money?.status === 'ready' ? data.money.data.topics : null;
    if (data === null || topics === null) {
      return;
    }
    // The topic blocks stand in the order sent.
    const blocks = topics.map((topic) => {
      const block = byId(`method.topic-${topic.issueId}`);
      expect(block, `${name}: method.topic-${topic.issueId} is drawn`).not.toBeNull();
      return block;
    });
    blocks.forEach((block, n) => {
      const next = blocks[n + 1];
      if (block !== null && next !== undefined && next !== null) {
        expect(
          follows(block, next),
          `${name}: topic ${String(n + 1)} after topic ${String(n)}`,
        ).toBe(true);
        count('order is the server’s');
      }
    });
    for (const [issueId, state] of Object.entries(data.topicLists)) {
      state.list?.items.forEach((item, n) => {
        expectHolds(
          `method.topic-${issueId}-committee-${String(n)}`,
          item.underReview ? null : item.name,
          name,
        );
      });
    }
  });
});

describe('step one shows no direction', () => {
  eachFixture(
    ['record-section', 'c-slug-record', 'c-slug-record-issue', 'measures-slug'],
    (fixture, name) => {
      const section = sectionData(fixture);
      const issue = issueData(fixture);
      const measure = measureData(fixture);
      const bodies: readonly { stage: RecordIssueBody['stage'] }[] | null =
        section?.record.bodies ?? issue?.bodies ?? null;
      const listed =
        measure !== null
          ? measure.stage === 'listed'
          : bodies !== null && bodies.length > 0 && bodies.every((body) => body.stage === 'listed');
      if (!listed) {
        return;
      }
      count('step one shows no direction');
      expect(
        byTestIdPattern(document, /-family-\d+$/u).map((element) => element.dataset.testid),
        name,
      ).toEqual([]);
      expect(byId('record.summary'), name).toBeNull();
      expect(byId('record.composition'), name).toBeNull();
      const counted = domTexts(document.body).filter((node) => node.data.trim() === COUNTED_YES);
      expect(counted, name).toEqual([]);
    },
  );
});

describe('topic line: all or nothing', () => {
  eachFixture(
    ['record-section', 'c-slug-record', 'c-slug', 'c-slug-record-issue'],
    (fixture, name) => {
      const views = topicViews(fixture);
      if (views.length === 0) {
        return;
      }
      count('topic line: all or nothing');
      if (views.every((view) => view.topic.moneyLine.status === 'not_live')) {
        const lines = byTestIdPattern(document, /money-line/u).map(
          (element) => element.dataset.testid,
        );
        expect(lines, name).toEqual([]);
        return;
      }
      for (const view of views) {
        const root = view.block === null ? byId('record.issue-screen') : byId(view.block);
        if (root === null) {
          // A topic with nothing to draw is left out whole.
          continue;
        }
        const line = byId(view.moneyLine);
        if (view.topic.moneyLine.status === 'not_live') {
          expect(line, `${name}: ${view.moneyLine}`).toBeNull();
          continue;
        }
        expect(line, `${name}: ${view.moneyLine} is drawn`).not.toBeNull();
        if (line === null) {
          continue;
        }
        expect(root.contains(line), `${name}: ${view.moneyLine} is inside its topic`).toBe(true);
        if (view.block === null) {
          continue;
        }
        // Nothing of the topic follows the line but its footer and its own controls.
        const own = `[data-testid="${view.moneyLine}-list"], [data-testid="${view.moneyLine}-report"]`;
        const after = domTexts(root).filter(
          (node) =>
            follows(line, node) &&
            node.parentElement?.closest(own) == null &&
            node.data.trim() !== LIMITS_TOPIC,
        );
        expect(
          after.map((node) => node.data),
          `${name}: ${view.moneyLine} is the last of its topic`,
        ).toEqual([]);
        const ids = byTestIdPattern(root, /./u)
          .filter((element) => follows(line, element))
          .map((element) => element.dataset.testid ?? '')
          .filter((id) => !id.startsWith(`${view.moneyLine}-`));
        expect(ids, `${name}: ${view.moneyLine} is the last of its topic`).toEqual([]);
      }
    },
  );
});

describe('topic line carries no amount', () => {
  eachFixture(
    ['record-section', 'c-slug-record', 'c-slug', 'c-slug-record-issue'],
    (_fixture, name) => {
      for (const element of byTestIdPattern(document, /money-line/u)) {
        count('topic line carries no amount');
        const text = element.textContent.replaceAll(FLOOR, '');
        const id = element.dataset.testid ?? '';
        expect(text, `${name}: ${id} names no amount`).not.toMatch(/\$\s?\d/u);
        expect(text, `${name}: ${id} counts no contributions`).not.toMatch(
          /\b\d[\d,]*\s+contributions?\b/iu,
        );
        expect(text, `${name}: ${id} quotes nothing`).not.toMatch(/["“”]/u);
      }
    },
  );
});

describe('votes and money never share a component', () => {
  eachFixture(
    ['c-slug', 'record-section', 'funding-section', 'c-slug-record', 'c-slug-funding'],
    (_fixture, name) => {
      const record = byId('record.section');
      const funding = byId('funding.section');
      if (record !== null) {
        count('votes and money never share a component');
        const rows = byTestIdPattern(record, /^funding\.(group-[a-z_]+-)?row-/u);
        expect(
          rows.map((element) => element.dataset.testid),
          name,
        ).toEqual([]);
      }
      if (funding !== null) {
        count('votes and money never share a component');
        const rows = byTestIdPattern(funding, /^record\.vote-/u);
        expect(
          rows.map((element) => element.dataset.testid),
          name,
        ).toEqual([]);
      }
    },
  );
});

describe('category is a sentence', () => {
  eachFixture(
    ['record-section', 'c-slug-record', 'c-slug', 'c-slug-record-issue'],
    (fixture, name) => {
      const drawn: ReturnType<typeof textNodes> = [];
      for (const view of topicViews(fixture)) {
        view.topic.families.forEach((family, m) => {
          const block = byId(view.family(m));
          if (block === null) {
            return;
          }
          for (const line of family.lines) {
            const text = CATEGORY_TEMPLATES.includes(line.template) ? sentence(line) : null;
            if (text === null) {
              continue;
            }
            const nodes = textsEqual(block, text);
            expect(nodes.length, `${name}: ${view.family(m)} draws "${text}"`).toBeGreaterThan(0);
            drawn.push(...nodes);
          }
        });
      }
      for (const node of drawn) {
        count('category is a sentence');
        expect(node.role, `${name}: "${node.text}"`).toBe('caption');
        expect(node.tone, `${name}: "${node.text}"`).toBe('secondary');
      }
      expect(new Set(drawn.map((node) => `${node.role} ${node.tone}`)).size, name).toBeLessThan(2);
    },
  );
});

describe('vote after motion', () => {
  eachFixture(['c-slug-record-issue', 'measures-slug', 'record-section'], (fixture, name) => {
    const rows = voteRows(fixture);
    for (const element of byTestIdPattern(document, /^record\.vote-\d+$/u)) {
      const n = Number((element.dataset.testid ?? '').slice('record.vote-'.length));
      const row = rows[n];
      if (row === undefined || row.option === null || row.motion === '' || row.underReview) {
        continue;
      }
      const [motion] = textsEqual(element, t('record:ui.vote.motion', { motion: row.motion }));
      const [option] = textsEqual(element, t(`record:ui.option.${row.option}`));
      expect(motion, `${name}: record.vote-${String(n)} draws its motion`).toBeDefined();
      expect(option, `${name}: record.vote-${String(n)} draws the vote`).toBeDefined();
      if (motion !== undefined && option !== undefined) {
        count('vote after motion');
        expect(
          motion.el.compareDocumentPosition(option.el) & Node.DOCUMENT_POSITION_FOLLOWING,
          `${name}: record.vote-${String(n)}`,
        ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      }
    }
  });
});
