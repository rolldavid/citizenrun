import { describe, expect, it } from 'vitest';
import {
  NO_WINNER_SEAT_TEXT,
  PartyLabelSchema,
  STATED_NO_PARTY_TEXT,
  formatAppointedNoVoteLine,
  formatNoWinnerSeatLine,
  formatRanAsLine,
  toPartyLabel,
} from './label.ts';
import type { PartyLabelInput, PartyProof } from './label.ts';

// Fixture values only: made-up sources on example.test.

const NOW = new Date('2027-01-15T12:00:00.000Z');
const NAMES: ReadonlyMap<string, string> = new Map([
  ['democratic', 'Fixture Democratic Party'],
  ['working_families', 'Fixture Working Families Party'],
  ['conservative', 'Fixture Conservative Party'],
]);
const PROOF: PartyProof = {
  sourceUrl: 'https://example.test/fixture-roster',
  checkedAt: '2027-01-15T06:00:00.000Z',
  conflict: false,
};
const OFFICE_PROOF: PartyProof = {
  sourceUrl: 'https://example.test/fixture-charter',
  checkedAt: '2027-01-14T20:00:00.000Z',
  conflict: false,
};

function input(over: Partial<PartyLabelInput>): PartyLabelInput {
  return {
    partyKey: 'democratic',
    officePartisan: true,
    names: NAMES,
    proof: PROOF,
    now: NOW,
    ...over,
  };
}

describe('toPartyLabel', () => {
  it('a nonpartisan office gives nonpartisan whatever the key, with the office proof', () => {
    for (const partyKey of ['democratic', 'independent', null]) {
      const label = toPartyLabel(
        input({
          partyKey,
          officePartisan: false,
          officeProof: OFFICE_PROOF,
          lines: ['democratic', 'working_families'],
        }),
      );
      expect(label).toEqual({
        kind: 'nonpartisan',
        key: null,
        name: null,
        lines: [],
        sourceUrl: 'https://example.test/fixture-charter',
        asOf: '2027-01-14',
        stale: false,
        conflict: false,
      });
      expect(PartyLabelSchema.safeParse(label).success).toBe(true);
    }
  });

  it('a nonpartisan office with no proof of partisan has no source', () => {
    const label = toPartyLabel(input({ officePartisan: false }));
    expect(label).toMatchObject({ kind: 'nonpartisan', sourceUrl: null, asOf: null, stale: false });
  });

  it('the independent key gives independent with its source and no key', () => {
    const label = toPartyLabel(input({ partyKey: 'independent' }));
    expect(label).toEqual({
      kind: 'independent',
      key: null,
      name: null,
      lines: [],
      sourceUrl: 'https://example.test/fixture-roster',
      asOf: '2027-01-15',
      stale: false,
      conflict: false,
    });
  });

  it('a party key gives party with its name and source', () => {
    const label = toPartyLabel(input({}));
    expect(label).toEqual({
      kind: 'party',
      key: 'democratic',
      name: 'Fixture Democratic Party',
      lines: [],
      sourceUrl: 'https://example.test/fixture-roster',
      asOf: '2027-01-15',
      stale: false,
      conflict: false,
    });
    expect(PartyLabelSchema.safeParse(label).success).toBe(true);
  });

  it('a party key no list names keeps its key with a null name', () => {
    const label = toPartyLabel(input({ partyKey: 'constitution' }));
    expect(label).toMatchObject({ kind: 'party', key: 'constitution', name: null });
  });

  it('a null key gives unknown', () => {
    expect(toPartyLabel(input({ partyKey: null }))).toEqual({
      kind: 'unknown',
      key: null,
      name: null,
      lines: [],
      sourceUrl: null,
      asOf: null,
      stale: false,
      conflict: false,
    });
  });

  it('without an office never gives nonpartisan', () => {
    expect(toPartyLabel(input({ officePartisan: undefined })).kind).toBe('party');
    expect(toPartyLabel(input({ officePartisan: undefined, partyKey: null })).kind).toBe('unknown');
    expect(toPartyLabel(input({ officePartisan: null, partyKey: 'independent' })).kind).toBe(
      'independent',
    );
  });

  it('two lines keep their order', () => {
    const label = toPartyLabel(
      input({ partyKey: 'working_families', lines: ['working_families', 'democratic'] }),
    );
    expect(label.lines).toEqual([
      { key: 'working_families', name: 'Fixture Working Families Party' },
      { key: 'democratic', name: 'Fixture Democratic Party' },
    ]);
    const other = toPartyLabel(input({ lines: ['democratic', 'working_families', 'democratic'] }));
    expect(other.lines.map((line) => line.key)).toEqual(['democratic', 'working_families']);
  });

  it('one line, or lines no list names, give no lines', () => {
    expect(toPartyLabel(input({ lines: ['democratic'] })).lines).toEqual([]);
    expect(toPartyLabel(input({ lines: ['democratic', 'fixture_unnamed'] })).lines).toEqual([]);
    expect(
      toPartyLabel(input({ partyKey: 'independent', lines: ['democratic', 'conservative'] })).lines,
    ).toEqual([]);
  });

  it('a proof is stale past its 24 hours and the 96 a stored check may lag', () => {
    const old = { ...PROOF, checkedAt: '2027-01-10T11:00:00.000Z' };
    expect(toPartyLabel(input({ proof: old })).stale).toBe(true);
    const day = { ...PROOF, checkedAt: '2027-01-10T12:00:00.000Z' };
    expect(toPartyLabel(input({ proof: day })).stale).toBe(false);
    const oldOffice = { ...OFFICE_PROOF, checkedAt: '2027-01-10T11:00:00.000Z' };
    expect(toPartyLabel(input({ officePartisan: false, officeProof: oldOffice })).stale).toBe(true);
  });

  it('a proof that is always the last check is stale past its 24 hours', () => {
    const old = { ...PROOF, checkedAt: '2027-01-14T11:00:00.000Z', lastChecked: true };
    expect(toPartyLabel(input({ proof: old })).stale).toBe(true);
    const day = { ...old, checkedAt: '2027-01-14T12:00:00.000Z' };
    expect(toPartyLabel(input({ proof: day })).stale).toBe(false);
  });

  it('a conflict sets the flag', () => {
    const label = toPartyLabel(input({ proof: { ...PROOF, conflict: true } }));
    expect(label.conflict).toBe(true);
    expect(
      toPartyLabel(input({ partyKey: 'independent', proof: { ...PROOF, conflict: true } }))
        .conflict,
    ).toBe(true);
  });

  it('the schema refuses a key or a name on any label but party', () => {
    const nonpartisan = toPartyLabel(input({ officePartisan: false }));
    expect(PartyLabelSchema.safeParse({ ...nonpartisan, key: 'democratic' }).success).toBe(false);
    expect(PartyLabelSchema.safeParse({ ...nonpartisan, name: 'Fixture Party' }).success).toBe(
      false,
    );
    const party = toPartyLabel(input({}));
    expect(PartyLabelSchema.safeParse({ ...party, key: null }).success).toBe(false);
    expect(PartyLabelSchema.safeParse({ ...party, kind: 'unknown' }).success).toBe(false);
  });

  it('enforces partisan-by-law when requested, preserving explicit official appointment parties', () => {
    const unmarked = toPartyLabel(
      input({ officePartisan: null, requirePartisanByLaw: true, partyKey: 'democratic' }),
    );
    expect(unmarked.kind).toBe('unknown');

    const appointedNoParty = toPartyLabel(
      input({ officePartisan: true, appointedWithoutParty: true, partyKey: 'democratic' }),
    );
    expect(appointedNoParty.kind).toBe('unknown');

    const officialAppt = toPartyLabel(
      input({
        officePartisan: null,
        requirePartisanByLaw: true,
        officialAppointmentParty: true,
        partyKey: 'democratic',
      }),
    );
    expect(officialAppt.kind).toBe('party');
    expect(officialAppt.key).toBe('democratic');
  });

  it('formats appointed, ran-as, stated-no-party, and no-winner lines cleanly', () => {
    expect(formatAppointedNoVoteLine('2026-06-15')).toBe(
      'Appointed on 2026-06-15. No vote for this seat yet.',
    );
    expect(formatRanAsLine(['Republican'], 2024)).toBe('ran as Republican, 2024');
    expect(formatRanAsLine(['Democratic', 'Working Families'], 2024)).toBe(
      'ran on the lines of Democratic and Working Families, 2024',
    );
    expect(STATED_NO_PARTY_TEXT).toBe('stated no party');
    expect(NO_WINNER_SEAT_TEXT).toBe('No one won this seat');
    expect(formatNoWinnerSeatLine('2026-05-19')).toBe('No one won this seat (2026-05-19)');
  });
});
