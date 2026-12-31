import { createI18n } from '@citizenrun/shared';
import type { CorrectionItem, MeasureDetail } from '@citizenrun/shared';
import { line } from '@citizenrun/shared/record';
import type { RenderedLine } from '@citizenrun/shared/record';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';

import { presentMeasure } from './present-measure';
import type { MeasureRollCallPresentation } from './present-measure';

const { t } = createI18n();

// Every measure, body, party and program here is invented.
type Label = MeasureDetail['labels'][number];
type RollCall = MeasureDetail['rollCalls'][number];
type Version = MeasureDetail['versions'][number];

function version(over: Partial<Version> = {}): Version {
  return {
    code: 'introduced',
    date: '2025-01-14',
    textBasis: 'whole',
    sourceUrl: 'https://legislature.example.org/bills/zz-101/introduced',
    ...over,
  };
}

function label(over: Partial<Label> = {}): Label {
  return {
    versionCode: 'enrolled',
    issueId: 'fixture-topic-a',
    topicName: 'Fixture topic A',
    familyId: 'fixture-family-a',
    country: null,
    clean: 'clean',
    cleanQuote: 'An act concerning fixture program A.',
    quote: 'This act extends fixture program A to every county of State ZZ.',
    quoteSource: 'ZZ 101, section 2',
    method: 'two_pass',
    status: 'tagged',
    rubricVersion: 'fixture-rubric-1',
    model: 'fixture-model-1',
    checkedAt: '2026-11-27T15:04:05.000Z',
    effect: line('record.effect', { phrase: 'expand fixture program A' }),
    underReview: false,
    reportTarget: { targetType: 'measure_label', targetKey: 'fixture-label-key' },
    ...over,
  };
}

function rollCall(over: Partial<RollCall> = {}): RollCall {
  return {
    key: 'openstates:zz:2025:senate:101',
    date: '2026-03-03',
    motion: 'On passage',
    kind: 'passage',
    plainWords: null,
    contest: 'contested',
    tallyBasis: 'named',
    tallies: { yes: 31, no: 18, present: 2, notVoting: 3 },
    partyTallies: [
      { party: 'Fixture Party A', yes: 12, no: 14 },
      { party: 'Fixture Party B', yes: 19, no: 4 },
    ],
    result: 'Passed',
    versionCode: 'enrolled',
    counted: true,
    notCountedReason: null,
    textChanged: false,
    links: [
      {
        kind: 'roll_call',
        url: 'https://clerk.example.org/votes/2026/101',
        host: 'clerk.example.org',
      },
    ],
    readFrom: 'structured',
    sourceQuote: null,
    ...over,
  };
}

const CHANGE: CorrectionItem = {
  id: '01890000-0000-7000-8000-0000000000f1',
  kind: 'correction',
  date: '2026-12-01',
  targetType: 'measure_label',
  subject: {
    kind: 'measure',
    key: 'openstates:zz:2025:zz-101',
    name: 'ZZ 101',
    href: '/measures/zz-2025-zz-101-0a1b2c3d',
  },
  line: line('record.correction_in_force', { date: '2026-12-01' }),
};

function measure(over: Partial<MeasureDetail> = {}): MeasureDetail {
  return {
    key: 'openstates:zz:2025:zz-101',
    slug: 'zz-2025-zz-101-0a1b2c3d',
    identifier: 'ZZ 101',
    title: 'Fixture Roads Act',
    bodyKey: 'zz-senate',
    bodyName: 'Fixture Senate',
    session: '2025-2026 regular session',
    sourceUrl: 'https://www.example.org/bill/1',
    stage: 'directed',
    versions: [version(), version({ code: 'enrolled', date: '2026-03-10' })],
    labels: [label()],
    rollCalls: [rollCall()],
    changes: [CHANGE],
    itemUrl: 'https://app.example.org/measures/zz-2025-zz-101-0a1b2c3d',
    ...over,
  };
}

/** A line as a newer server may send it: a template this build has no words for. */
function unworded(template: string): RenderedLine {
  return { template, values: {} } as RenderedLine;
}

/** Every key anywhere in a value. */
function keysOf(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.flatMap(keysOf);
  }
  return typeof value !== 'object' || value === null
    ? []
    : Object.entries(value).flatMap(([key, inner]) => [key, ...keysOf(inner)]);
}

describe('presentMeasure', () => {
  it('the header quotes the title and names the body and the session', () => {
    const made = presentMeasure(measure(), t);
    expect(made.header).toEqual({
      identifier: 'ZZ 101',
      title: '"Fixture Roads Act"',
      body: 'Fixture Senate',
      session: '2025-2026 regular session',
      source: { label: 'Official record', url: 'https://www.example.org/bill/1' },
    });
    expect(made.dropped).toBe(0);
    expect(presentMeasure(measure({ session: null }), t).header.session).toBeNull();
  });

  it('the texts keep the order sent, each as the link that opens it', () => {
    const made = presentMeasure(
      measure({
        versions: [
          version({ code: 'enrolled', date: '2026-03-10', textBasis: 'capped' }),
          version({ code: 'draft', date: null, textBasis: 'title' }),
        ],
      }),
      t,
    );
    const url = 'https://legislature.example.org/bills/zz-101/introduced';
    expect(made.versions).toEqual([
      { id: 'enrolled', label: 'Version enrolled, Tuesday, March 10, 2026', url },
      // No date is invented: the text is named by its version alone.
      { id: 'draft', label: 'Version draft', url },
    ]);
    // How much of a text was read is not told.
    expect(JSON.stringify(made)).not.toMatch(/first part|title only|read from/i);
    // A text whose address is not acceptable cannot be opened, and is not listed.
    expect(
      presentMeasure(
        measure({ versions: [version({ sourceUrl: 'http://legislature.example.org/plain' })] }),
        t,
      ).versions,
    ).toEqual([]);
  });

  it('a topic says what the measure would do and nothing of how it was placed there', () => {
    const made = presentMeasure(
      measure({
        labels: [
          label({ topicName: 'Fixture topic B', clean: 'mixed', status: 'audited' }),
          label({ topicName: 'Fixture topic C', underReview: true }),
          label({ topicName: 'Fixture topic A', clean: null, cleanQuote: null, effect: null }),
        ],
      }),
      t,
    );
    // A held topic is left out, and each other keeps the id of its place.
    expect(made.topics).toEqual([
      {
        id: '0',
        topic: 'Fixture topic B',
        effect: 'A measure that would expand fixture program A.',
        mixed: 'Carries other provisions',
      },
      { id: '2', topic: 'Fixture topic A', effect: null, mixed: null },
    ]);
    expect(made.dropped).toBe(0);
    expect(JSON.stringify(made)).not.toMatch(/rubric|model|\bAI\b|checked|under review|correct/);
  });

  it('roll calls carry no person', () => {
    const made = presentMeasure(
      measure({
        rollCalls: [
          rollCall(),
          rollCall({
            key: 'openstates:zz:2025:senate:099',
            date: '2026-02-24',
            motion: 'On the point of order',
            kind: 'killing',
            plainWords: line('record.yes_stopped_measure', {}),
            contest: 'lopsided',
            result: null,
            partyTallies: null,
            versionCode: null,
            counted: false,
            notCountedReason: 'motion_kind',
            textChanged: true,
            links: [],
          }),
        ],
      }),
      t,
    );
    // In the order sent, each as the roll call says it of itself.
    expect(made.rollCalls).toEqual([
      {
        id: 'openstates:zz:2025:senate:101',
        meta: 'Tuesday, March 3, 2026 · Fixture Senate',
        motion: 'Motion: On passage',
        plainWords: null,
        tally: '31 yes, 18 no. Result: Passed.',
        partyTallies: { text: 'Fixture Party A 12 yes, 14 no; Fixture Party B 19 yes, 4 no' },
        tags: [],
        markers: [],
        onVersion: 'On version enrolled',
        link: {
          label: 'Official record',
          url: 'https://clerk.example.org/votes/2026/101',
        },
      },
      {
        id: 'openstates:zz:2025:senate:099',
        meta: 'Tuesday, February 24, 2026 · Fixture Senate',
        motion: 'Motion: On the point of order',
        plainWords: 'A yes vote stopped this measure.',
        tally: null,
        partyTallies: null,
        tags: [
          {
            label: 'Lopsided vote',
            spoken: 'Lopsided vote: fewer than 10% voted on the losing side.',
          },
        ],
        markers: ['The text changed after this vote.'],
        onVersion: null,
        link: null,
      },
    ]);
    // No member and no vote: the type has no place for one, and nothing made holds one.
    type PersonKey = 'vote' | 'option' | 'person' | 'member' | 'personId' | 'name';
    expectTypeOf<Extract<keyof MeasureRollCallPresentation, PersonKey>>().toEqualTypeOf<never>();
    for (const key of keysOf(made)) {
      expect(['vote', 'option', 'person', 'member', 'personId']).not.toContain(key);
    }
    expect(JSON.stringify(made)).not.toMatch(/Voted|Did not vote|Absent/);
  });

  it('a roll call worked out from its result gives the result alone', () => {
    const [made] = presentMeasure(
      measure({
        rollCalls: [
          rollCall({ tallyBasis: 'tally_derived', contest: 'lopsided', result: 'Adopted' }),
        ],
      }),
      t,
    ).rollCalls;
    expect(made).toMatchObject({ tally: 'Result: Adopted.', partyTallies: null, markers: [] });
    expect(JSON.stringify(made)).not.toMatch(/\d+ yes|\d+ no/u);
  });

  it('the addresses are read without new URL', () => {
    // The phone's `URL` is incomplete: an address is judged without it.
    const built = vi.spyOn(globalThis, 'URL');
    const made = presentMeasure(measure({ sourceUrl: 'https://www.example.org/bill/1' }), t);
    expect(made.header.source).toEqual({
      label: 'Official record',
      url: 'https://www.example.org/bill/1',
    });
    expect(made.versions).toHaveLength(2);
    // An address that is not acceptable gives no link.
    for (const sourceUrl of ['http://www.example.org/bill/1', 'not an address', '']) {
      expect(presentMeasure(measure({ sourceUrl }), t).header.source, sourceUrl).toBeNull();
    }
    expect(built).not.toHaveBeenCalled();
    built.mockRestore();
  });

  it('unknown lines are dropped and counted, block by block', () => {
    const made = presentMeasure(
      measure({
        labels: [label({ effect: unworded('record.newer_effect') })],
        rollCalls: [rollCall({ plainWords: unworded('record.newer_plain_words') })],
      }),
      t,
    );
    expect(made.topics[0]?.effect).toBeNull();
    expect(made.rollCalls[0]?.plainWords).toBeNull();
    expect(made.dropped).toBe(2);
  });
});
