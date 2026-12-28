import { createI18n } from '@citizenrun/shared';
import type { CorrectionItem, MeasureDetail } from '@citizenrun/shared';
import { line } from '@citizenrun/shared/record';
import type { RenderedLine } from '@citizenrun/shared/record';
import { FakeClock } from '@citizenrun/shared/testing';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';

import { presentCorrection } from './present-corrections';
import { presentMeasure } from './present-measure';
import type { MeasureRollCallPresentation } from './present-measure';

const { t } = createI18n();
const ctx = { locale: 'en', now: new FakeClock('2026-11-15T17:00:00.000Z').now() };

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
    const made = presentMeasure(measure(), t, ctx);
    expect(made.header).toEqual({
      identifier: 'ZZ 101',
      title: '"Fixture Roads Act"',
      body: 'Fixture Senate',
      session: '2025-2026 regular session',
      source: { label: 'example.org', url: 'https://www.example.org/bill/1' },
    });
    expect(made.dropped).toBe(0);
    expect(presentMeasure(measure({ session: null }), t, ctx).header.session).toBeNull();
  });

  it('versions keep the order sent and a null date is unknown', () => {
    // Sent out of date order, and one with no date at all.
    const made = presentMeasure(
      measure({
        versions: [
          version({ code: 'enrolled', date: '2026-03-10', textBasis: 'capped' }),
          version({ code: 'draft', date: null, textBasis: 'title' }),
          version({ code: 'introduced', date: '2025-01-14', textBasis: 'abstract' }),
        ],
      }),
      t,
      ctx,
    );
    expect(made.versions.caption).toBe('Text versions');
    expect(made.versions.columns).toEqual([
      { id: 'version', header: 'Version' },
      { id: 'date', header: 'Date' },
      { id: 'basis', header: 'Read from' },
      { id: 'text', header: 'Text' },
    ]);
    expect(made.versions.rows).toEqual([
      {
        id: 'enrolled',
        code: 'enrolled',
        date: { text: 'Tuesday, March 10, 2026', about: false },
        basis: 'The first part of a long text',
        text: {
          label: 'legislature.example.org',
          url: 'https://legislature.example.org/bills/zz-101/introduced',
        },
      },
      {
        id: 'draft',
        code: 'draft',
        // No date is invented: the table draws its "not known yet" for a null text.
        date: { text: null, about: false },
        basis: 'The title only',
        text: {
          label: 'legislature.example.org',
          url: 'https://legislature.example.org/bills/zz-101/introduced',
        },
      },
      {
        id: 'introduced',
        code: 'introduced',
        date: { text: 'Tuesday, January 14, 2025', about: false },
        basis: 'The official abstract',
        text: {
          label: 'legislature.example.org',
          url: 'https://legislature.example.org/bills/zz-101/introduced',
        },
      },
    ]);
    expect(presentMeasure(measure({ versions: [version()] }), t, ctx).versions.rows[0]?.basis).toBe(
      'The whole text',
    );
    // A version whose address is not acceptable has no link, and still has its row.
    const unlinked = presentMeasure(
      measure({ versions: [version({ sourceUrl: 'http://legislature.example.org/plain' })] }),
      t,
      ctx,
    );
    expect(unlinked.versions.rows[0]?.text).toBeNull();
    expect(unlinked.versions.rows[0]?.code).toBe('introduced');
  });

  it('a label says what it rests on', () => {
    const made = presentMeasure(measure(), t, ctx);
    expect(made.labels).toEqual([
      {
        id: '0',
        topic: 'Fixture topic A',
        fromVersion: 'From version enrolled',
        effect: 'A measure that would expand fixture program A.',
        clean: 'Single subject',
        cleanQuote: '"An act concerning fixture program A."',
        quote: '"This act extends fixture program A to every county of State ZZ."',
        quoteSource: 'ZZ 101, section 2',
        confidenceLine: "Tagged by an AI model from the measure's own text. Check the source.",
        status: 'Not yet checked by a person',
        made: 'Rubric fixture-rubric-1 · fixture-model-1 · checked Friday, November 27, 2026',
        underReview: null,
      },
    ]);
    // A label carries no key of its own: its id is its place among the labels sent.
    const several = presentMeasure(
      measure({
        labels: [
          label({ topicName: 'Fixture topic B', clean: 'mixed', status: 'audited' }),
          label({ topicName: 'Fixture topic A', clean: null, cleanQuote: null, effect: null }),
        ],
      }),
      t,
      ctx,
    );
    expect(several.labels.map((each) => [each.id, each.topic])).toEqual([
      ['0', 'Fixture topic B'],
      ['1', 'Fixture topic A'],
    ]);
    expect(several.labels[0]?.clean).toBe('Carries other provisions');
    expect(several.labels[0]?.status).toBe("Checked in this body's audit");
    expect(several.labels[1]?.clean).toBeNull();
    expect(several.labels[1]?.cleanQuote).toBeNull();
    expect(several.labels[1]?.effect).toBeNull();
  });

  it('a held label shows only its topic and the notice', () => {
    // Sent with everything a label may carry, as an older server might.
    const made = presentMeasure(measure({ labels: [label({ underReview: true })] }), t, ctx);
    expect(made.labels).toEqual([
      {
        id: '0',
        topic: 'Fixture topic A',
        fromVersion: null,
        effect: null,
        clean: null,
        cleanQuote: null,
        quote: null,
        quoteSource: null,
        confidenceLine: null,
        status: null,
        made: null,
        underReview: 'Under review',
      },
    ]);
    expect(made.dropped).toBe(0);
    // And as the server sends a held label: its stored values already null.
    const sent = presentMeasure(
      measure({
        labels: [
          label({
            underReview: true,
            clean: null,
            cleanQuote: null,
            quote: null,
            quoteSource: null,
            rubricVersion: null,
            model: null,
            effect: null,
          }),
        ],
      }),
      t,
      ctx,
    );
    expect(sent.labels).toEqual(made.labels);
    expect(JSON.stringify(made.labels)).not.toContain('fixture program A');
  });

  it('made line only with rubric and model', () => {
    const made = (over: Partial<Label>): string | null | undefined =>
      presentMeasure(measure({ labels: [label(over)] }), t, ctx).labels[0]?.made;
    expect(made({})).toBe(
      'Rubric fixture-rubric-1 · fixture-model-1 · checked Friday, November 27, 2026',
    );
    // A title-only label stores neither: nothing is said rather than half a line.
    expect(made({ rubricVersion: null, model: null })).toBeNull();
    expect(made({ rubricVersion: null })).toBeNull();
    expect(made({ model: null })).toBeNull();
    // A title-only label's quote is null too, and stays so.
    const titleOnly = presentMeasure(
      measure({
        labels: [
          label({ method: 'title_only', quote: null, quoteSource: null, rubricVersion: null }),
        ],
      }),
      t,
      ctx,
    ).labels[0];
    expect(titleOnly?.quote).toBeNull();
    expect(titleOnly?.quoteSource).toBeNull();
    expect(titleOnly?.status).toBe('Not yet checked by a person');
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
      ctx,
    );
    // In the order sent, each as the roll call says it of itself.
    expect(made.rollCalls).toEqual([
      {
        id: 'openstates:zz:2025:senate:101',
        meta: 'Tuesday, March 3, 2026 · Fixture Senate',
        motion: 'Motion: On passage',
        plainWords: null,
        tally: '31 yes, 18 no. Result: Passed.',
        resultUnknown: null,
        partyTallies: { text: 'Fixture Party A 12 yes, 14 no; Fixture Party B 19 yes, 4 no' },
        markers: [],
        onVersion: 'On version enrolled',
        counted: 'Counted under our rules.',
        link: {
          label: 'Official record · clerk.example.org',
          url: 'https://clerk.example.org/votes/2026/101',
        },
      },
      {
        id: 'openstates:zz:2025:senate:099',
        meta: 'Tuesday, February 24, 2026 · Fixture Senate',
        motion: 'Motion: On the point of order',
        plainWords: 'A yes vote stopped this measure.',
        tally: null,
        resultUnknown: 'not known yet',
        partyTallies: null,
        markers: ['Lopsided vote', 'The text changed after this vote.'],
        onVersion: null,
        counted: 'Listed, not counted: this kind of motion is never counted.',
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
      ctx,
    ).rollCalls;
    expect(made).toMatchObject({ tally: 'Result: Adopted.', partyTallies: null, markers: [] });
    expect(JSON.stringify(made)).not.toMatch(/\d+ yes|\d+ no/u);
  });

  it('changes go through presentCorrection', () => {
    const second: CorrectionItem = {
      ...CHANGE,
      id: '01890000-0000-7000-8000-0000000000f2',
      date: '2026-11-18',
      line: line('record.correction_in_force', { date: '2026-11-18' }),
    };
    const made = presentMeasure(measure({ changes: [CHANGE, second] }), t, ctx);
    // Each row is what the change log's own presenter makes, in the order sent, with no link to the
    // page it stands on.
    expect(made.changes).toEqual(
      [CHANGE, second].map((change) => ({ ...presentCorrection(change, t, ctx), subject: null })),
    );
    expect(made.changes.map((row) => row.date)).toEqual([
      'Tuesday, December 1, 2026',
      'Wednesday, November 18, 2026',
    ]);
    expect(made.changes[0]?.line).toBe(
      'Corrected on Tuesday, December 1, 2026 after a report. The next data update will carry the correction.',
    );
    expect(made.dropped).toBe(0);
    // A change this build has no words for is left out and counted.
    const newer = presentMeasure(
      measure({ changes: [{ ...CHANGE, line: unworded('record.newer_change') }, second] }),
      t,
      ctx,
    );
    expect(newer.changes).toEqual([{ ...presentCorrection(second, t, ctx), subject: null }]);
    expect(newer.dropped).toBe(1);
    expect(presentMeasure(measure({ changes: [] }), t, ctx).changes).toEqual([]);
  });

  it('source domain without new URL', () => {
    // The phone's `URL` is incomplete: the domain is read without it.
    const built = vi.spyOn(globalThis, 'URL');
    const made = presentMeasure(measure({ sourceUrl: 'https://www.example.org/bill/1' }), t, ctx);
    expect(made.header.source).toEqual({
      label: 'example.org',
      url: 'https://www.example.org/bill/1',
    });
    expect(made.versions.rows[0]?.text?.label).toBe('legislature.example.org');
    // An address that is not acceptable gives no link and no guessed domain.
    for (const sourceUrl of ['http://www.example.org/bill/1', 'not an address', '']) {
      expect(presentMeasure(measure({ sourceUrl }), t, ctx).header.source, sourceUrl).toBeNull();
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
      ctx,
    );
    expect(made.labels[0]?.effect).toBeNull();
    expect(made.rollCalls[0]?.plainWords).toBeNull();
    expect(made.dropped).toBe(2);
  });
});
