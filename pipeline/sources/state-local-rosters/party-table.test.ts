import { describe, expect, it } from 'vitest';
import { OfficialPartyRowSchema, joinOfficialPartyTable } from './party-table.ts';
import type { OfficialPartyRow, PartyJoinTarget } from './party-table.ts';

const CHECKED = '2026-12-20T12:00:00.000Z';

function row(overrides: Partial<OfficialPartyRow> = {}): OfficialPartyRow {
  return OfficialPartyRowSchema.parse({
    state: 'WI',
    county: 'Dane County',
    place: null,
    office: 'County Clerk',
    seat: null,
    fullName: 'Scott McDonell',
    partyPrinted: 'D',
    partyKey: 'democratic',
    statementKind: 'official_directory',
    electionDate: '2024-11-05',
    sourceUrl: 'https://legis.wisconsin.gov/lrb/media/ew3pg5v4/2025210-officials-and-employees.pdf',
    quote: 'Dane County, Clerk, Scott McDonell (D)',
    checkedAt: CHECKED,
    ...overrides,
  });
}

function target(overrides: Partial<PartyJoinTarget> = {}): PartyJoinTarget {
  return {
    personKey: 'roster:wi-dane-county-clerk:scott-mcdonell',
    officeKey: 'wi-dane-county-clerk',
    state: 'WI',
    county: 'Dane',
    place: null,
    office: 'County Clerk',
    seat: null,
    fullName: 'Scott McDonell',
    firstName: 'Scott',
    lastName: 'McDonell',
    currentParty: null,
    officePartisan: true,
    ...overrides,
  };
}

describe('joinOfficialPartyTable', () => {
  it('fills an empty party on one exact state/county/office/seat/name match', () => {
    const res = joinOfficialPartyTable([target()], [row()]);
    expect(res.counts).toMatchObject({ matched: 1, filled: 1, ambiguous: 0 });
    expect(res.fills).toHaveLength(1);
    expect(res.fills[0]).toMatchObject({
      personKey: 'roster:wi-dane-county-clerk:scott-mcdonell',
      partyKey: 'democratic',
      partyPrinted: 'D',
      statementKind: 'official_directory',
      proof: { confidence: 'medium' },
    });
  });

  it('never overwrites an existing party, never assigns on nonpartisan offices, and drops conflicts', () => {
    const res = joinOfficialPartyTable(
      [
        target({ personKey: 'p-known', currentParty: 'republican' }),
        target({ personKey: 'p-nonpartisan', officePartisan: false }),
        target({
          personKey: 'p-conflict',
          officeKey: 'wi-dane-sheriff',
          office: 'Sheriff',
          fullName: 'Alex Example',
          firstName: 'Alex',
          lastName: 'Example',
        }),
      ],
      [
        row(),
        row({
          office: 'Sheriff',
          fullName: 'Alex Example',
          partyPrinted: 'D',
          partyKey: 'democratic',
        }),
        row({
          office: 'Sheriff',
          fullName: 'Alex Example',
          partyPrinted: 'R',
          partyKey: 'republican',
          sourceUrl: 'https://example.wi.gov/other',
        }),
      ],
    );
    expect(res.fills).toEqual([]);
    expect(res.counts).toMatchObject({
      matched: 3,
      filled: 0,
      already_known: 1,
      nonpartisan_skipped: 1,
      ambiguous: 1,
    });
  });

  it('rejects near-name or wrong-seat matches and upgrades confidence on two agreeing sources', () => {
    const res = joinOfficialPartyTable(
      [
        target({ seat: 'District 2' }),
        target({ personKey: 'p-wrong-seat', seat: 'District 3' }),
        target({
          personKey: 'p-near-name',
          fullName: 'Scot McDonell',
          firstName: 'Scot',
          seat: 'District 2',
        }),
      ],
      [
        row({ seat: '2' }),
        row({ seat: 'District 2', sourceUrl: 'https://example.wi.gov/second-book' }),
      ],
    );
    expect(res.fills).toHaveLength(1);
    expect(res.fills[0]?.proof.confidence).toBe('high');
    expect(res.fills[0]?.proof.second_source_url).toBe('https://example.wi.gov/second-book');
  });
});
