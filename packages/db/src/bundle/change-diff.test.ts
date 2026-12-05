import { BALLOT_TRACK_CASES } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { diffDeclaration, selectedTrackKinds } from './change-diff.ts';
import type {
  DeclarationSide,
  FormState,
  OfficeRequirements,
  TrackKind,
  TrackValues,
} from './change-diff.ts';

// PIPE-loader-change-events rule 1 on hand-written sides; every expected value is worked by hand.

const FORM_A = '00000000-0000-4000-8000-00000000000a';
const FORM_B = '00000000-0000-4000-8000-00000000000b';
const FORM_C = '00000000-0000-4000-8000-00000000000c';
const FORM_D = '00000000-0000-4000-8000-00000000000d';
const SHA_1 = '1'.repeat(64);
const SHA_2 = '2'.repeat(64);

function track(overrides: Partial<TrackValues> = {}): TrackValues {
  return {
    opens_on: '2027-03-01',
    closes_on: '2027-03-15',
    closes_time: '12:00',
    petition_opens: '2027-01-01',
    petition_due: '2027-02-01',
    fee_cents: 5000,
    signatures: 100,
    where_to_file: 'Fixture County Board of Elections',
    ...overrides,
  };
}

function office(overrides: Partial<OfficeRequirements> = {}): OfficeRequirements {
  return {
    filing_fee_cents: 2500,
    signatures_required: 50,
    where_to_file: 'Fixture Office',
    eligibility: { age: 18, items: [{ key: 'resident', years: 1 }] },
    ...overrides,
  };
}

function side(
  overrides: Partial<{
    electionDate: string | null;
    tracks: [TrackKind, TrackValues][];
    office: OfficeRequirements;
    forms: [string, FormState][];
  }> = {},
): DeclarationSide {
  return {
    electionDate: overrides.electionDate === undefined ? '2027-11-02' : overrides.electionDate,
    tracks: new Map(overrides.tracks ?? [['nonpartisan', track()]]),
    office: overrides.office ?? office(),
    forms: new Map(overrides.forms ?? []),
  };
}

const PLAIN = { overridden: new Set<never>(), compareForms: true };

/** An election with every track kind, where the ballot line keeps its own track. */
const MIXED = ['party_primary', 'independent', 'write_in', 'nonpartisan', 'incumbent'];

describe('the change diff', () => {
  it('selected track kinds by ballot line', () => {
    expect(selectedTrackKinds('party:zz', null, MIXED)).toEqual(['party_primary']);
    expect(selectedTrackKinds('independent', true, MIXED)).toEqual(['independent']);
    expect(selectedTrackKinds('write_in', false, MIXED)).toEqual(['write_in']);
    expect(selectedTrackKinds(null, true, MIXED)).toEqual([
      'party_primary',
      'independent',
      'write_in',
      'nonpartisan',
      'incumbent',
    ]);
    expect(selectedTrackKinds(null, false, MIXED)).toEqual(['nonpartisan']);
    expect(selectedTrackKinds(null, null, MIXED)).toEqual(['nonpartisan']);
  });

  it('an election whose only track is nonpartisan serves every line but write-in (D-959)', () => {
    const topTwo = ['incumbent', 'nonpartisan'];
    expect(selectedTrackKinds('party:zz', true, topTwo)).toEqual(['nonpartisan']);
    expect(selectedTrackKinds('independent', true, topTwo)).toEqual(['nonpartisan']);
    expect(selectedTrackKinds(null, true, topTwo)).toContain('nonpartisan');
    expect(selectedTrackKinds('write_in', true, topTwo)).toEqual(['write_in']);
    // The compared election is not yet known: the line keeps its own track.
    expect(selectedTrackKinds('independent', true, [])).toEqual(['independent']);
  });

  it('agrees with the shared ballot-track cases on a partisan office (D-959)', () => {
    for (const { name, line, trackKinds, selects } of BALLOT_TRACK_CASES) {
      if (line === null) {
        continue; // a null line on a partisan office compares every track
      }
      const kinds = selectedTrackKinds(line, true, trackKinds).filter((kind) =>
        trackKinds.includes(kind),
      );
      expect(kinds, name).toEqual(selects === null ? [] : [selects]);
    }
  });

  it('no change gives an empty list', () => {
    expect(diffDeclaration(side(), side(), PLAIN)).toEqual([]);
  });

  it('each compared field', () => {
    const cases: [DeclarationSide, unknown][] = [
      [
        side({ electionDate: '2027-11-09' }),
        { field: 'election_date', old: '2027-11-02', new: '2027-11-09', formId: null },
      ],
      [
        side({ tracks: [['nonpartisan', track({ opens_on: '2027-03-02' })]] }),
        { field: 'opens_on', old: '2027-03-01', new: '2027-03-02', formId: null },
      ],
      [
        side({ tracks: [['nonpartisan', track({ closes_on: '2027-03-22' })]] }),
        { field: 'closes_on', old: '2027-03-15', new: '2027-03-22', formId: null },
      ],
      [
        side({ tracks: [['nonpartisan', track({ closes_time: '17:00' })]] }),
        { field: 'closes_time', old: '12:00', new: '17:00', formId: null },
      ],
      [
        side({ tracks: [['nonpartisan', track({ petition_opens: '2027-01-05' })]] }),
        { field: 'petition_opens', old: '2027-01-01', new: '2027-01-05', formId: null },
      ],
      [
        side({ tracks: [['nonpartisan', track({ petition_due: '2027-02-08' })]] }),
        { field: 'petition_due', old: '2027-02-01', new: '2027-02-08', formId: null },
      ],
      [
        side({ tracks: [['nonpartisan', track({ fee_cents: 7500 })]] }),
        { field: 'fee_cents', old: 5000, new: 7500, formId: null },
      ],
      [
        side({ tracks: [['nonpartisan', track({ signatures: 150 })]] }),
        { field: 'signatures', old: 100, new: 150, formId: null },
      ],
      [
        side({ tracks: [['nonpartisan', track({ where_to_file: 'Fixture Annex' })]] }),
        { field: 'where_to_file', old: null, new: null, formId: null },
      ],
      [
        side({ office: office({ filing_fee_cents: 3000 }) }),
        { field: 'fee_cents', old: 2500, new: 3000, formId: null },
      ],
      [
        side({ office: office({ signatures_required: 75 }) }),
        { field: 'signatures', old: 50, new: 75, formId: null },
      ],
      [
        side({ office: office({ where_to_file: 'Fixture Annex' }) }),
        { field: 'where_to_file', old: null, new: null, formId: null },
      ],
      [
        side({ office: office({ eligibility: { age: 21, items: [] } }) }),
        { field: 'eligibility', old: null, new: null, formId: null },
      ],
    ];
    for (const [staged, expected] of cases) {
      expect(diffDeclaration(side(), staged, PLAIN)).toEqual([expected]);
    }
  });

  it('a value becoming known or unknown counts', () => {
    const live = side({ tracks: [['nonpartisan', track({ closes_time: null })]] });
    const staged = side({ tracks: [['nonpartisan', track({ closes_time: '17:00' })]] });
    expect(diffDeclaration(live, staged, PLAIN)).toEqual([
      { field: 'closes_time', old: null, new: '17:00', formId: null },
    ]);
    const due = side({ tracks: [['nonpartisan', track({ petition_due: '2027-06-01' })]] });
    const gone = side({ tracks: [['nonpartisan', track({ petition_due: null })]] });
    expect(diffDeclaration(due, gone, PLAIN)).toEqual([
      { field: 'petition_due', old: '2027-06-01', new: null, formId: null },
    ]);
  });

  it('a track missing on one side', () => {
    const live = side({ tracks: [['nonpartisan', track({ petition_opens: null })]] });
    const staged = side({ tracks: [] });
    expect(diffDeclaration(live, staged, PLAIN)).toEqual([
      { field: 'opens_on', old: '2027-03-01', new: null, formId: null },
      { field: 'closes_on', old: '2027-03-15', new: null, formId: null },
      { field: 'closes_time', old: '12:00', new: null, formId: null },
      { field: 'petition_due', old: '2027-02-01', new: null, formId: null },
      { field: 'fee_cents', old: 5000, new: null, formId: null },
      { field: 'signatures', old: 100, new: null, formId: null },
      { field: 'where_to_file', old: null, new: null, formId: null },
    ]);
  });

  it('eligibility in another key order is no change', () => {
    const staged = side({
      office: office({ eligibility: { items: [{ years: 1, key: 'resident' }], age: 18 } }),
    });
    expect(diffDeclaration(side(), staged, PLAIN)).toEqual([]);
    // An array's order still counts.
    const reordered = side({
      office: office({ eligibility: { age: 18, items: [{ key: 'b' }, { key: 'a' }] } }),
    });
    const ordered = side({
      office: office({ eligibility: { age: 18, items: [{ key: 'a' }, { key: 'b' }] } }),
    });
    expect(diffDeclaration(ordered, reordered, PLAIN)).toHaveLength(1);
  });

  it('overridden office columns are not compared', () => {
    const staged = side({
      office: office({
        filing_fee_cents: 1,
        signatures_required: 2,
        where_to_file: 'Fixture Elsewhere',
        eligibility: null,
      }),
    });
    const overridden = new Set([
      'filing_fee_cents',
      'signatures_required',
      'where_to_file',
      'eligibility',
    ] as const);
    expect(diffDeclaration(side(), staged, { overridden, compareForms: true })).toEqual([]);
    expect(
      diffDeclaration(side(), staged, {
        overridden: new Set(['where_to_file'] as const),
        compareForms: true,
      }).map((change) => change.field),
    ).toEqual(['fee_cents', 'signatures', 'eligibility']);
  });

  it('one change per field', () => {
    const live = side({
      tracks: [
        ['party_primary', track({ closes_on: '2027-03-15' })],
        ['independent', track({ closes_on: '2027-06-01' })],
      ],
    });
    const staged = side({
      tracks: [
        ['party_primary', track({ closes_on: '2027-03-22' })],
        ['independent', track({ closes_on: '2027-06-08' })],
      ],
    });
    expect(diffDeclaration(live, staged, PLAIN)).toEqual([
      { field: 'closes_on', old: '2027-03-15', new: '2027-03-22', formId: null },
    ]);
    const fees = side({
      tracks: [['nonpartisan', track({ fee_cents: 6000 })]],
      office: office({ filing_fee_cents: 9000 }),
    });
    expect(diffDeclaration(side(), fees, PLAIN)).toEqual([
      { field: 'fee_cents', old: 5000, new: 6000, formId: null },
    ]);
  });

  it('forms', () => {
    const live = side({
      forms: [
        [FORM_A, { status: 'fillable', sha256: SHA_1 }],
        [FORM_B, { status: 'fillable', sha256: SHA_1 }],
        [FORM_C, { status: 'link_only', sha256: SHA_1 }],
      ],
    });
    const staged = side({
      forms: [
        [FORM_D, { status: 'link_only', sha256: SHA_2 }],
        [FORM_B, { status: 'fillable', sha256: SHA_2 }],
        [FORM_A, { status: 'link_only', sha256: SHA_1 }],
      ],
    });
    expect(diffDeclaration(live, staged, PLAIN)).toEqual([
      { field: 'form_status', old: null, new: null, formId: FORM_A },
      { field: 'form_status', old: null, new: null, formId: FORM_B },
      { field: 'form_status', old: null, new: null, formId: FORM_C },
      { field: 'form_status', old: null, new: null, formId: FORM_D },
    ]);
    expect(diffDeclaration(live, staged, { overridden: new Set(), compareForms: false })).toEqual(
      [],
    );
  });

  it('at most twenty in rule order', () => {
    const forms = (sha: string): [string, FormState][] =>
      Array.from({ length: 13 }, (_, i) => [
        `00000000-0000-4000-8000-0000000000${String(i).padStart(2, '0')}`,
        { status: 'fillable', sha256: sha },
      ]);
    const live = side({ forms: forms(SHA_1) });
    const staged = side({
      electionDate: '2027-11-09',
      tracks: [
        [
          'nonpartisan',
          track({
            opens_on: '2027-03-02',
            closes_on: '2027-03-16',
            closes_time: '13:00',
            petition_opens: '2027-01-02',
            petition_due: '2027-02-02',
            fee_cents: 1,
            signatures: 2,
            where_to_file: 'Fixture Annex',
          }),
        ],
      ],
      office: office({ eligibility: null }),
      forms: forms(SHA_2),
    });
    // 1 election + 8 track fields + eligibility (the other office fields repeat a track field) + 13 forms = 23.
    const changes = diffDeclaration(live, staged, PLAIN);
    expect(changes).toHaveLength(20);
    expect(changes.slice(0, 10).map((change) => change.field)).toEqual([
      'election_date',
      'opens_on',
      'closes_on',
      'closes_time',
      'petition_opens',
      'petition_due',
      'fee_cents',
      'signatures',
      'where_to_file',
      'eligibility',
    ]);
    expect(changes.slice(10).map((change) => change.formId)).toEqual(
      forms(SHA_1)
        .slice(0, 10)
        .map(([formId]) => formId),
    );
  });
});
