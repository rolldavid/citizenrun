import { RECORD_TEMPLATE_IDS, countClaim, familyLines } from '@citizenrun/shared/record';
import type { CountedVote, FamilyLinesInput, YesMeans } from '@citizenrun/shared/record';
import { describe, expect, it } from 'vitest';
import {
  ENGLISH_RECORD_LINES,
  SPIKE_BODY_NAMES,
  SPIKE_TEMPLATE_IDS,
  renderEnglish,
} from './english.ts';

/** The English column, written out. */
const OTHER: Record<string, string> = {
  'record.direction_line':
    'Voted for {{x}} of {{count}} contested measures that would {{phrase}}. ({{firstYear}} to {{lastYear}}, {{body}})',
  'record.all_for':
    'Voted for all {{count}} contested measures that would {{phrase}}. ({{firstYear}} to {{lastYear}}, {{body}})',
  'record.all_against':
    'Voted against all {{count}} contested measures that would {{phrase}}. ({{firstYear}} to {{lastYear}}, {{body}})',
  'record.fast_track_note':
    '{{count}} of these were decided on a motion to bring the measure to a vote. A yes on that motion is counted as a vote for the measure.',
  'record.body_line': 'The {{body}} passed {{j}} of these {{count}}.',
  'record.side_line': 'Taken together: {{k}} of {{count}} votes on the side of {{outcome}}.',
  'record.side_rule':
    'A vote is on this side when it is for a measure that would {{effect}} or against a measure that would {{reverse}}.',
  'record.category_for': 'Votes: mostly for {{outcome}}.',
  'record.category_against': 'Votes: mostly against {{outcome}}.',
  'record.too_few': 'Too few counted votes for a category.',
  'record.one_or_two': 'Counted votes: {{count}}. They are listed below.',
  'record.listed_only':
    'No votes counted under our rules. {{count}} related votes are listed below.',
  'record.absences': 'Did not vote on {{count}} more.',
  'record.composition':
    'Of the {{count}} measures counted in the {{body}} since {{sinceYear}}, {{a}} were backed by most Republicans and opposed by most Democrats, {{b}} the reverse, and {{c}} had majorities of both.',
  'record.composition_procedural':
    '{{count}} measures decided only on procedural votes are listed, not counted.',
  'record.yes_stopped_measure': 'A yes vote stopped this measure.',
  'record.procedural_vote': 'A vote on procedure, not on the measure itself.',
  'record.effect': 'A measure that would {{phrase}}.',
  'record.sponsored': 'Sponsored {{count}} measures that would {{phrase}}.',
};

const ISRAEL = {
  effect: 'provide weapons or military aid to Israel',
  reverse: 'block or cut weapons or military aid to Israel',
  outcome: 'weapons or military aid to Israel',
};
const IRAN = {
  effect: 'direct the President to remove US forces from hostilities with Iran',
  reverse: 'authorize the use of US military force against or in Iran',
  outcome: 'removal of US forces from hostilities with Iran',
};
const CLIMATE = {
  effect: 'fixture effect phrase',
  reverse: 'remove a limit on greenhouse-gas emissions',
  outcome: 'fixture outcome',
};

type Spec = { yesMeans: YesMeans; vote: 'yes' | 'no'; fastTrack?: boolean; bodyPassed?: boolean };

function member(
  specs: readonly Spec[],
  phrases: FamilyLinesInput['phrases'],
  body: 'us-house' | 'us-senate',
): string {
  const votes: CountedVote[] = specs.map((spec, i) => ({
    rollCallKey: `senate:119:${i % 2 === 0 ? '1' : '2'}:${String(i + 1)}`,
    measureKey: `congress:119:sjres:${String(i + 1)}`,
    date: i % 2 === 0 ? '2025-03-04' : '2026-05-06',
    vote: spec.vote,
    yesMeans: spec.yesMeans,
    fastTrack: spec.fastTrack ?? false,
    bodyPassed: spec.bodyPassed ?? false,
  }));
  const lines = familyLines({
    kind: 'votes',
    counts: countClaim(votes, 'votes'),
    notVoting: 0,
    relatedRows: 0,
    phrases,
    bodyName: SPIKE_BODY_NAMES[body] ?? '',
    priorOffice: null,
  });
  return lines.map(renderEnglish).join(' ');
}

const repeat = (n: number, spec: Spec): Spec[] => Array.from({ length: n }, () => spec);

describe('the English line table', () => {
  it('every spike id has an English line', () => {
    expect(Object.keys(ENGLISH_RECORD_LINES).sort()).toEqual([...SPIKE_TEMPLATE_IDS].sort());
    expect(SPIKE_TEMPLATE_IDS).toHaveLength(19);
  });

  it('the spike ids are the first 19 record ids', () => {
    expect(RECORD_TEMPLATE_IDS.slice(0, 19)).toEqual([...SPIKE_TEMPLATE_IDS]);
  });

  it("the lines equal the contract's English", () => {
    for (const id of SPIKE_TEMPLATE_IDS) {
      expect(ENGLISH_RECORD_LINES[id].other, id).toBe(OTHER[id]);
    }
  });

  it('count 1 takes the one form', () => {
    expect(renderEnglish({ template: 'record.one_or_two', values: { count: 1 } })).toBe(
      'Counted votes: 1. It is listed below.',
    );
    expect(renderEnglish({ template: 'record.one_or_two', values: { count: 2 } })).toBe(
      'Counted votes: 2. They are listed below.',
    );
    // A line without a one form keeps its other form at count 1.
    expect(renderEnglish({ template: 'record.absences', values: { count: 1 } })).toBe(
      'Did not vote on 1 more.',
    );
  });

  it('a missing value throws', () => {
    expect(() =>
      renderEnglish({ template: 'record.body_line', values: { body: 'House', j: 1 } }),
    ).toThrow(RangeError);
    expect(() => renderEnglish({ template: 'record.effect', values: { phrase: null } })).toThrow(
      RangeError,
    );
  });

  it('a line the spike does not draw is refused', () => {
    expect(() =>
      renderEnglish({ template: 'record.correction_in_force', values: { date: '2026-11-16' } }),
    ).toThrow(RangeError);
  });

  it('the six appendix members render to their English', () => {
    expect(
      member(
        repeat(9, { yesMeans: 'reverses', vote: 'yes', fastTrack: true }),
        ISRAEL,
        'us-senate',
      ),
    ).toBe(
      'Voted for all 9 contested measures that would block or cut weapons or military aid to Israel. (2025 to 2026, Senate) ' +
        '9 of these were decided on a motion to bring the measure to a vote. A yes on that motion is counted as a vote for the measure. ' +
        'The Senate passed 0 of these 9. ' +
        'Taken together: 0 of 9 votes on the side of weapons or military aid to Israel. ' +
        'Votes: mostly against weapons or military aid to Israel.',
    );
    expect(
      member(repeat(9, { yesMeans: 'reverses', vote: 'no', fastTrack: true }), ISRAEL, 'us-senate'),
    ).toBe(
      'Voted against all 9 contested measures that would block or cut weapons or military aid to Israel. (2025 to 2026, Senate) ' +
        '9 of these were decided on a motion to bring the measure to a vote. A yes on that motion is counted as a vote for the measure. ' +
        'The Senate passed 0 of these 9. ' +
        'Taken together: 9 of 9 votes on the side of weapons or military aid to Israel. ' +
        'Votes: mostly for weapons or military aid to Israel.',
    );
    expect(member(repeat(6, { yesMeans: 'advances', vote: 'yes' }), IRAN, 'us-house')).toBe(
      'Voted for all 6 contested measures that would direct the President to remove US forces from hostilities with Iran. (2025 to 2026, House) ' +
        'The House passed 0 of these 6. ' +
        'Taken together: 6 of 6 votes on the side of removal of US forces from hostilities with Iran. ' +
        'Votes: mostly for removal of US forces from hostilities with Iran.',
    );
    expect(
      member(
        [
          ...repeat(4, { yesMeans: 'advances', vote: 'yes' }),
          ...repeat(2, { yesMeans: 'advances', vote: 'no' }),
        ],
        IRAN,
        'us-house',
      ),
    ).toBe(
      'Voted for 4 of 6 contested measures that would direct the President to remove US forces from hostilities with Iran. (2025 to 2026, House) ' +
        'The House passed 0 of these 6.',
    );
    expect(member(repeat(4, { yesMeans: 'reverses', vote: 'yes' }), CLIMATE, 'us-house')).toBe(
      'Voted for all 4 contested measures that would remove a limit on greenhouse-gas emissions. (2025 to 2026, House) ' +
        'The House passed 0 of these 4. Too few counted votes for a category.',
    );
    expect(
      member(
        [
          { yesMeans: 'advances', vote: 'yes', bodyPassed: true },
          { yesMeans: 'advances', vote: 'no', bodyPassed: true },
          { yesMeans: 'advances', vote: 'no' },
        ],
        ISRAEL,
        'us-house',
      ),
    ).toBe(
      'Voted for 1 of 3 contested measures that would provide weapons or military aid to Israel. (2025 to 2026, House) ' +
        'The House passed 2 of these 3. Too few counted votes for a category.',
    );
  });

  it('the body names are data', () => {
    expect(SPIKE_BODY_NAMES).toEqual({ 'us-house': 'House', 'us-senate': 'Senate' });
  });
});
