import { describe, expect, it } from 'vitest';
import { holderSignals, flag, signals } from './holder-signals.ts';
import type { HolderSignals, Signal } from './holder-signals.ts';

const day = '2026-12-20';
const person = { source_key: 'fixture:a', website: null, party: null, photo: null };
const seat = {
  person_key: person.source_key,
  office_key: 'fixture-council',
  since: '2026-01-01',
  until: null,
};
const chamber = {
  person_key: seat.person_key,
  office_key: seat.office_key,
  first_day: '2025-01-01',
  last_day: null,
  is_current: true,
  body_key: 'ky-house',
};
const motion = {
  source_key: 'fixture:one',
  vote_date: '2026-03-11',
  body_key: chamber.body_key,
  measure_key: 'bill',
  version_key: 'bill@a',
  kind: 'passage' as const,
  not_counted_reason: null,
};
const issue = {
  measure_key: 'bill',
  version_key: 'bill@a',
  issue_id: 'economy',
  method: 'two_pass' as const,
  status: 'tagged' as const,
  audited_on: null,
};
const yes = {
  roll_call_key: motion.source_key,
  person_key: seat.person_key,
  option: 'yes' as const,
};
const proof = { source_url: 'https://state.example.test/roll', checked_at: '2026-12-01T12:00:00Z' };
const current = { ...seat, field_meta: { person: proof } };
const has = (data: HolderSignals, name: Signal, office = seat.office_key) =>
  Boolean((data.rows().find((r) => r.office === office)?.hits ?? 0) & flag(name));
function body() {
  const data = holderSignals(day);
  data.holder(current, 'KY');
  data.person(person);
  data.member(chamber);
  return data;
}
describe('current assignment evidence', () => {
  it('keeps identifiers out of reports, deduplicates overlapping terms and preserves known false and zero values', () => {
    expect(signals.length).toBeLessThan(31);
    const data = holderSignals(day);
    data.holder(
      {
        ...current,
        term_limited: false,
        not_running: false,
        seat_up_next: false,
        cash_on_hand_cents: 0,
        cash_as_of: day,
        cash_source_url: proof.source_url,
      },
      'KY',
    );
    data.holder(current, 'KY');
    data.holder({ ...seat, office_key: 'later', since: '2027-01-01' }, 'KY');
    data.holder({ ...seat, office_key: 'former', until: '2026-12-19' }, 'KY');
    expect(() => data.rows()).toThrow('Unresolved assigned person');
    data.person(person);
    expect(() => {
      data.person(person);
    }).toThrow('Duplicate');
    expect(data.rows()).toHaveLength(1);
    for (const f of [
      'currentProof',
      'recentSource',
      'termLimited',
      'seatUpNext',
      'notRunning',
      'citedCash',
      'startDate',
    ] as const)
      expect(has(data, f)).toBe(true);
    expect(JSON.stringify(data.rows())).not.toContain(person.source_key);
    expect(JSON.stringify(data.rows())).not.toContain('https://');
  });
  it('keeps expired incumbencies visible without using a future or inferred citation', () => {
    for (const row of [
      { ...current, term_end: '2026-12-19' },
      { ...seat, field_meta: { person: { ...proof, derived: { rule: 'result_winner' } } } },
      { ...seat, field_meta: { person: { ...proof, checked_at: '2027-01-01' } } },
    ]) {
      const data = holderSignals(day);
      data.holder(row, 'KY');
      data.person(person);
      expect(data.rows()).toHaveLength(1);
      expect(has(data, 'currentProof')).toBe(false);
      expect(has(data, 'recentSource')).toBe(false);
    }
  });
  it('selects the exact current office, body, term, measure and version without sharing votes between roles', () => {
    const data = holderSignals(day);
    data.holder(current, 'KY');
    data.holder({ ...current, office_key: 'fixture-school' }, 'KY');
    data.person({ ...person, website: proof.source_url });
    data.member(chamber);
    data.label({ ...issue, version_key: 'bill@old', status: 'audited', audited_on: day });
    data.label(issue);
    data.call({ ...motion, vote_date: '2025-12-31', source_key: 'past' });
    data.call({ ...motion, vote_date: '2026-12-21', source_key: 'future' });
    data.call({ ...motion, source_key: 'wrong', body_key: 'ky-senate' });
    for (const id of ['past', 'future', 'wrong']) data.vote({ ...yes, roll_call_key: id });
    expect(has(data, 'voteLinked')).toBe(false);
    data.call(motion);
    data.vote(yes);
    expect(has(data, 'voteLinked')).toBe(true);
    expect(has(data, 'issueLinked')).toBe(true);
    expect(has(data, 'reviewedIssue')).toBe(false);
    expect(has(data, 'voteLinked', 'fixture-school')).toBe(false);
    expect(has(data, 'website', 'fixture-school')).toBe(true);
    expect(() => {
      data.member({ ...chamber, office_key: 'fixture-school' });
    }).toThrow('Ambiguous');
    expect(() => {
      data.vote(yes);
    }).toThrow('Duplicate');
    expect(() => {
      data.call(motion);
    }).toThrow('Duplicate');
  });
  it('requires a nonempty current-term denominator, and distinguishes a member record from a position', () => {
    const data = body();
    expect(has(data, 'publishedCalls95')).toBe(false);
    data.label({ ...issue, status: 'audited', audited_on: day });
    for (let i = 0; i < 20; i++) {
      const k = 'roll-' + String(i);
      data.call({ ...motion, source_key: k });
      if (i < 18) data.vote({ ...yes, roll_call_key: k, option: 'absent' });
    }
    expect(has(data, 'publishedCalls95')).toBe(false);
    expect(has(data, 'voteLinked')).toBe(true);
    expect(has(data, 'yesNo')).toBe(false);
    expect(has(data, 'reviewedIssue')).toBe(false);
    data.vote({ ...yes, roll_call_key: 'roll-18' });
    expect(has(data, 'reviewedIssue')).toBe(true);
    expect(has(data, 'publishedCalls95')).toBe(true);
    expect(data.rows()[0]).toMatchObject({ linked: 19, expected: 20 });
  });
  it('withholds conflicting term histories and never treats undated service as complete', () => {
    const d = holderSignals(day);
    d.holder({ ...seat, since: null }, 'KY');
    d.person(person);
    d.member(chamber);
    d.call(motion);
    d.vote(yes);
    expect(has(d, 'publishedCalls95')).toBe(false);
    const other = holderSignals(day);
    other.holder(current, 'KY');
    other.holder({ ...current, since: '2026-09-01' }, 'KY');
    other.person(person);
    other.member(chamber);
    expect(has(other, 'memberLink')).toBe(false);
    expect(has(other, 'startDate')).toBe(false);
  });
  it('accepts only successful financing windows tied to a matching officeholder and jurisdiction', () => {
    const data = body();
    const cycle = {
      office_key: seat.office_key,
      person_key: seat.person_key,
      role: 'officeholder',
      scope: 'KY',
      cycle: 2026,
      window_from: '2026-01-01',
      window_to: '2026-12-31',
      checked_at: proof.checked_at,
      through: '2026-12-01',
      coverage: 'covered',
      linked_committees: [],
      total_receipts_cents: 0,
      type_breakdown: null,
    } satisfies Parameters<HolderSignals['money']>[0];
    data.money({ ...cycle, role: 'candidate' });
    data.money({ ...cycle, window_to: '2026-11-29' });
    data.money({ ...cycle, scope: 'federal' });
    data.money({ ...cycle, coverage: 'window_gap' });
    data.money({ ...cycle, office_key: 'fixture-other' });
    expect(has(data, 'fundingCycle')).toBe(false);
    data.money(cycle);
    expect(has(data, 'fundingCycle')).toBe(true);
    expect(has(data, 'reportedReceipts')).toBe(true);
    expect(has(data, 'financingMix')).toBe(false);
  });

  it('matches federal money cycles with null office_key to a senator holding a single federal seat', () => {
    const data = holderSignals(day);
    data.holder({ ...current, office_key: 'us-senate-ky-class-2' }, 'federal');
    data.person(person);
    data.money({
      office_key: null,
      person_key: seat.person_key,
      role: 'officeholder',
      scope: 'federal',
      cycle: 2026,
      window_from: null,
      window_to: null,
      checked_at: proof.checked_at,
      through: '2026-12-01',
      coverage: 'covered',
      linked_committees: [{ committee_id: 'C99999001', designation: 'P', link_kind: 'campaign' }],
      total_receipts_cents: 250_000,
      type_breakdown: [{ fec_kind: 'party', cents: 10_000 }],
    });
    expect(has(data, 'fundingCycle', 'us-senate-ky-class-2')).toBe(true);
    expect(has(data, 'linkedCommittee', 'us-senate-ky-class-2')).toBe(true);
    expect(has(data, 'reportedReceipts', 'us-senate-ky-class-2')).toBe(true);
    expect(has(data, 'financingMix', 'us-senate-ky-class-2')).toBe(true);
  });
});

describe('upstream chamber reconciliation', () => {
  it('reports the wider list separately from a complete but short publication', () => {
    const data = holderSignals(day);
    data.holder(current, 'KY');
    data.person(person);
    data.member({
      ...chamber,
      first_day: '2026-01-02',
      roll_calls_in_service: 1000,
      roll_calls_linked: 810,
    });
    data.label(issue);
    data.label({ ...issue, measure_key: 'audited', status: 'audited', audited_on: '2026-04-01' });
    for (const [i, r] of [
      { version_key: null },
      { measure_key: 'unmatched' },
      {},
      { measure_key: 'audited' },
      { measure_key: 'excused' },
    ].entries()) {
      const source_key = 'm' + String(i);
      data.call({ ...motion, ...r, source_key });
      data.vote({ ...yes, roll_call_key: source_key, option: i === 4 ? 'excused' : 'yes' });
    }
    const r = data.rows()[0];
    expect(r).toMatchObject({
      expected: 5,
      linked: 5,
      votes: [
        {
          body: 'ky-house',
          window: 'aligned',
          source: { expected: 1000, linked: 810 },
          publicCalls: 5,
          linked: 5,
          choices: 4,
          missingVersion: 1,
          missingTopic: 1,
          needsReview: 1,
          reviewed: 1,
        },
      ],
    });
    expect(has(data, 'publishedCalls95')).toBe(true);
    expect(data.rows()).toEqual([r]);
    expect(JSON.stringify(r)).not.toContain(person.source_key);
  });
  it('withholds comparisons for an earlier or uncertain assignment', () => {
    for (const since of [seat.since, null]) {
      const data = holderSignals(day);
      data.holder({ ...current, since }, 'KY');
      data.person(person);
      data.member({ ...chamber, roll_calls_in_service: 100, roll_calls_linked: 77 });
      data.call(motion);
      data.vote(yes);
      expect(data.rows()[0]?.votes).toMatchObject([
        { source: null, window: since ? 'prior-service' : 'unknown-start' },
      ]);
    }
  });
});

describe('vote evidence routing', () => {
  it('accounts for all choices while preserving non-scoring votes and earlier text', () => {
    const data = body();
    data.label(issue);
    for (const [i, detail] of (
      [
        { kind: 'unknown', version_key: null, not_counted_reason: 'motion_kind' },
        { kind: 'amendment', version_key: null, not_counted_reason: 'motion_kind' },
        { kind: 'procedure', version_key: null, not_counted_reason: 'motion_kind' },
        { kind: 'killing', version_key: null, not_counted_reason: 'motion_kind' },
        { not_counted_reason: 'not_deciding' },
        { not_counted_reason: 'not_contested' },
        { not_counted_reason: 'two_deciding_kinds' },
        { not_counted_reason: 'text_changed' },
        { version_key: null, not_counted_reason: 'no_version' },
        { kind: 'fast_track', version_key: 'bill@b' },
        {},
      ] as const
    ).entries()) {
      const source_key = 'r' + String(i);
      data.call({ ...motion, ...detail, source_key });
      data.vote({ ...yes, roll_call_key: source_key });
    }
    expect(data.rows()[0]?.votes?.[0]).toMatchObject({
      choices: 11,
      missingVersion: 5,
      missingTopic: 1,
      needsReview: 5,
      reviewed: 0,
      routing: {
        unknownMotion: 1,
        otherMotion: 3,
        excludedDecision: 3,
        changedText: 1,
        needVersion: 1,
        needTopic: 1,
        needService: 0,
        needAudit: 1,
        reviewed: 0,
      },
    });
    expect(has(data, 'issueLinked')).toBe(true);
    expect(has(data, 'reviewedIssue')).toBe(false);
  });
  it('does not count a tagged vote outside a confirmed service interval', () => {
    const data = holderSignals(day);
    data.holder({ ...current, since: null }, 'KY');
    data.person(person);
    data.member(chamber);
    data.label({ ...issue, status: 'audited', audited_on: '2026-03-25' });
    data.call(motion);
    data.vote(yes);
    expect(data.rows()[0]?.votes?.[0]).toMatchObject({
      choices: 1,
      needsReview: 1,
      routing: { needService: 1, needAudit: 0, reviewed: 0 },
    });
    expect(has(data, 'reviewedIssue')).toBe(false);
  });
});
