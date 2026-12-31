import { describe, expect, it } from 'vitest';
import {
  OfficialPartyRowSchema,
  canonicalOfficeTypeForParty,
  joinOfficialPartyTable,
  normalizeOfficialPartyKey,
} from './party-table.ts';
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

  it('keeps agreeing existing party, flags disagreements so neither is shown, never assigns on nonpartisan or unmarked offices, and drops conflicts', () => {
    const res = joinOfficialPartyTable(
      [
        target({ personKey: 'p-known-agree', currentParty: 'democratic' }),
        target({
          personKey: 'p-known-disagree',
          officeKey: 'wi-dane-treasurer',
          office: 'County Treasurer',
          fullName: 'Morgan Vale',
          firstName: 'Morgan',
          lastName: 'Vale',
          currentParty: 'republican',
        }),
        target({ personKey: 'p-nonpartisan', officePartisan: false }),
        target({ personKey: 'p-unmarked', officePartisan: null }),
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
          office: 'County Treasurer',
          fullName: 'Morgan Vale',
          partyPrinted: 'D',
          partyKey: 'democratic',
        }),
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
    expect(res.disagreements).toHaveLength(2);
    expect(res.disagreements.find((d) => d.personKey === 'p-known-disagree')).toMatchObject({
      parties: ['democratic', 'republican'],
      clearsExistingParty: true,
    });
    expect(res.counts).toMatchObject({
      matched: 5,
      filled: 0,
      already_known: 1,
      nonpartisan_skipped: 2,
      ambiguous: 2,
      disagreements: 2,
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

  it('joins municipal directories and ballots on canonical office type rather than raw title wording', () => {
    const res = joinOfficialPartyTable(
      [
        target({
          personKey: 'roster:in-carmel-council:jordan-hayes',
          officeKey: 'in-carmel-common-council',
          state: 'IN',
          county: 'Hamilton County',
          place: 'City of Carmel',
          office: 'Carmel Common Council',
          officeType: 'city-council',
          seat: 'District 2',
          fullName: 'Jordan Hayes',
          firstName: 'Jordan',
          lastName: 'Hayes',
        }),
        target({
          personKey: 'roster:in-fishers-clerk:elena-park',
          officeKey: 'in-fishers-city-clerk',
          state: 'IN',
          county: 'Hamilton County',
          place: 'Fishers',
          office: 'Clerk',
          officeType: 'city-officer',
          seat: null,
          fullName: 'Elena Park',
          firstName: 'Elena',
          lastName: 'Park',
        }),
      ],
      [
        row({
          state: 'IN',
          county: null,
          place: 'Carmel',
          office: 'City Council Member',
          seat: 'Dist 2',
          fullName: 'Jordan Hayes',
          partyPrinted: 'Republican',
          partyKey: 'republican',
          statementKind: 'ballot_line',
          electionDate: '2023-11-07',
          sourceUrl:
            'https://enr.indianavoters.in.gov/archive/2023General/download/AllOfficeResults.csv',
          quote: 'Carmel City Council Member, District 2 — Jordan Hayes (Republican)',
        }),
        row({
          state: 'IN',
          county: 'Hamilton',
          place: 'City of Fishers',
          office: 'City Clerk',
          seat: null,
          fullName: 'Elena Park',
          partyPrinted: 'Democratic',
          partyKey: 'democratic',
          statementKind: 'ballot_line',
          electionDate: '2023-11-07',
          sourceUrl:
            'https://enr.indianavoters.in.gov/archive/2023General/download/AllOfficeResults.csv',
          quote: 'Fishers City Clerk — Elena Park (Democratic)',
        }),
      ],
    );
    expect(res.counts).toMatchObject({ matched: 2, filled: 2, ambiguous: 0 });
    expect(res.fills.map((f) => [f.personKey, f.partyKey])).toEqual([
      ['roster:in-carmel-council:jordan-hayes', 'republican'],
      ['roster:in-fishers-clerk:elena-park', 'democratic'],
    ]);
  });

  it('matches unique nickname or first-initial pairs in an office and refuses suffix or multi-surname collisions', () => {
    const res = joinOfficialPartyTable(
      [
        // Unique nickname pair ("Bill" <-> "William")
        target({
          personKey: 'p-nick',
          officeKey: 'in-noblesville-mayor',
          state: 'IN',
          county: null,
          place: 'Noblesville',
          office: 'Mayor',
          seat: null,
          fullName: 'Bill Mercer',
          firstName: 'Bill',
          lastName: 'Mercer',
        }),
        // Unique first initial + middle name ("J. Michael" <-> "Michael")
        target({
          personKey: 'p-init',
          officeKey: 'in-kokomo-mayor',
          state: 'IN',
          county: null,
          place: 'Kokomo',
          office: 'Mayor',
          seat: null,
          fullName: 'J. Michael Alvarez',
          firstName: 'J.',
          middleName: 'Michael',
          lastName: 'Alvarez',
        }),
        // Father vs son suffix conflict (Jr. vs Sr.) -> must refuse
        target({
          personKey: 'p-suffix',
          officeKey: 'in-muncie-mayor',
          state: 'IN',
          county: null,
          place: 'Muncie',
          office: 'Mayor',
          seat: null,
          fullName: 'Robert Holloway, Jr.',
          firstName: 'Robert',
          lastName: 'Holloway',
          suffix: 'jr',
        }),
        // Two candidates share surname on ballot -> must refuse
        target({
          personKey: 'p-two-ballot',
          officeKey: 'in-anderson-council',
          state: 'IN',
          county: null,
          place: 'Anderson',
          office: 'Common Council',
          seat: null,
          fullName: 'Tom Dawson',
          firstName: 'Tom',
          lastName: 'Dawson',
        }),
        // Surname only with different unrelated first names -> must refuse
        target({
          personKey: 'p-diff-first',
          officeKey: 'in-marion-mayor',
          state: 'IN',
          county: null,
          place: 'Marion',
          office: 'Mayor',
          seat: null,
          fullName: 'Rachel Bennett',
          firstName: 'Rachel',
          lastName: 'Bennett',
        }),
      ],
      [
        row({
          state: 'IN',
          county: null,
          place: 'Noblesville',
          office: 'Mayor',
          seat: null,
          fullName: 'William Mercer',
          partyPrinted: 'R',
          partyKey: 'republican',
        }),
        row({
          state: 'IN',
          county: null,
          place: 'Kokomo',
          office: 'Mayor',
          seat: null,
          fullName: 'Michael Alvarez',
          partyPrinted: 'D',
          partyKey: 'democratic',
        }),
        row({
          state: 'IN',
          county: null,
          place: 'Muncie',
          office: 'Mayor',
          seat: null,
          fullName: 'Bob Holloway, Sr.',
          partyPrinted: 'D',
          partyKey: 'democratic',
        }),
        row({
          state: 'IN',
          county: null,
          place: 'Anderson',
          office: 'City Council Member',
          seat: null,
          fullName: 'Thomas Dawson',
          partyPrinted: 'R',
          partyKey: 'republican',
        }),
        row({
          state: 'IN',
          county: null,
          place: 'Anderson',
          office: 'City Council Member',
          seat: null,
          fullName: 'Timothy Dawson',
          partyPrinted: 'D',
          partyKey: 'democratic',
        }),
        row({
          state: 'IN',
          county: null,
          place: 'Marion',
          office: 'Mayor',
          seat: null,
          fullName: 'Claire Bennett',
          partyPrinted: 'R',
          partyKey: 'republican',
        }),
      ],
    );
    expect(res.fills.map((f) => [f.personKey, f.partyKey])).toEqual([
      ['p-nick', 'republican'],
      ['p-init', 'democratic'],
    ]);
  });

  it('normalizes official party keys and maps Non Partisan labels to null', () => {
    expect(normalizeOfficialPartyKey('Democrat')).toBe('democratic');
    expect(normalizeOfficialPartyKey('(R)')).toBe('republican');
    expect(normalizeOfficialPartyKey('Working Families')).toBe('working_families');
    expect(normalizeOfficialPartyKey('Non Partisan')).toBeNull();
    expect(normalizeOfficialPartyKey('Nonpartisan')).toBeNull();
    expect(normalizeOfficialPartyKey('NP')).toBeNull();
    expect(canonicalOfficeTypeForParty('Clerk-Treasurer')).toBe('city-officer');
    expect(canonicalOfficeTypeForParty('Board of County Commissioners')).toBe('county-commission');
  });
});
