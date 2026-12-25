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

/** One change as the diff gives it, with its first place and any others. */
function changed(
  field: string,
  at: string,
  old: string | number | null,
  next: string | number | null,
  more: unknown[] = [],
) {
  return { field, old, new: next, formId: null, places: [{ at, old, new: next }, ...more] };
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
        changed('election_date', 'election', '2027-11-02', '2027-11-09'),
      ],
      [
        side({ tracks: [['nonpartisan', track({ opens_on: '2027-03-02' })]] }),
        changed('opens_on', 'nonpartisan', '2027-03-01', '2027-03-02'),
      ],
      [
        side({ tracks: [['nonpartisan', track({ closes_on: '2027-03-22' })]] }),
        changed('closes_on', 'nonpartisan', '2027-03-15', '2027-03-22'),
      ],
      [
        side({ tracks: [['nonpartisan', track({ closes_time: '17:00' })]] }),
        changed('closes_time', 'nonpartisan', '12:00', '17:00'),
      ],
      [
        side({ tracks: [['nonpartisan', track({ petition_opens: '2027-01-05' })]] }),
        changed('petition_opens', 'nonpartisan', '2027-01-01', '2027-01-05'),
      ],
      [
        side({ tracks: [['nonpartisan', track({ petition_due: '2027-02-08' })]] }),
        changed('petition_due', 'nonpartisan', '2027-02-01', '2027-02-08'),
      ],
      [
        side({ tracks: [['nonpartisan', track({ fee_cents: 7500 })]] }),
        changed('fee_cents', 'nonpartisan', 5000, 7500),
      ],
      [
        side({ tracks: [['nonpartisan', track({ signatures: 150 })]] }),
        changed('signatures', 'nonpartisan', 100, 150),
      ],
      [
        side({ tracks: [['nonpartisan', track({ where_to_file: 'Fixture Annex' })]] }),
        { field: 'where_to_file', old: null, new: null, formId: null },
      ],
      [
        side({ office: office({ filing_fee_cents: 3000 }) }),
        changed('fee_cents', 'office', 2500, 3000),
      ],
      [
        side({ office: office({ signatures_required: 75 }) }),
        changed('signatures', 'office', 50, 75),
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
      changed('closes_time', 'nonpartisan', null, '17:00'),
    ]);
    const due = side({ tracks: [['nonpartisan', track({ petition_due: '2027-06-01' })]] });
    const gone = side({ tracks: [['nonpartisan', track({ petition_due: null })]] });
    expect(diffDeclaration(due, gone, PLAIN)).toEqual([
      changed('petition_due', 'nonpartisan', '2027-06-01', null),
    ]);
  });

  it('a track missing on one side', () => {
    const live = side({ tracks: [['nonpartisan', track({ petition_opens: null })]] });
    const staged = side({ tracks: [] });
    expect(diffDeclaration(live, staged, PLAIN)).toEqual([
      changed('opens_on', 'nonpartisan', '2027-03-01', null),
      changed('closes_on', 'nonpartisan', '2027-03-15', null),
      changed('closes_time', 'nonpartisan', '12:00', null),
      changed('petition_due', 'nonpartisan', '2027-02-01', null),
      changed('fee_cents', 'nonpartisan', 5000, null),
      changed('signatures', 'nonpartisan', 100, null),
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

  it('one change per field, with every place it changed in', () => {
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
      changed('closes_on', 'party_primary', '2027-03-15', '2027-03-22', [
        { at: 'independent', old: '2027-06-01', new: '2027-06-08' },
      ]),
    ]);
    const fees = side({
      tracks: [['nonpartisan', track({ fee_cents: 6000 })]],
      office: office({ filing_fee_cents: 9000 }),
    });
    expect(diffDeclaration(side(), fees, PLAIN)).toEqual([
      changed('fee_cents', 'nonpartisan', 5000, 6000, [{ at: 'office', old: 2500, new: 9000 }]),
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
