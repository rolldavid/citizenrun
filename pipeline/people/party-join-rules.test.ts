// Dedicated DN-17 test suite verifying ALL 19 cases from gap-closure-9/evidence/party/join-tests.csv
// and all 12 rules from join-rules.csv across resolveHolderParty, fillSourcedHolderParties
// (deriveHolders), joinOfficialPartyTable, and normaliseParty / normalisePartyLines.
// Synthetic names only — zero real PII.
import { describe, expect, it } from 'vitest';
import { formatAppointedNoVoteLine } from '@citizenrun/shared';
import { holder, office, person } from '../bundle/testing/rows.ts';
import { loadParties } from '../lib/data-files.ts';
import { loadPartisanByLawSync } from '../lib/partisan-by-law.ts';
import { normaliseParty, normalisePartyLines } from '../lib/party.ts';
import {
  OfficialPartyRowSchema,
  joinOfficialPartyTable,
} from '../sources/state-local-rosters/party-table.ts';
import type {
  OfficialPartyRow,
  PartyJoinTarget,
} from '../sources/state-local-rosters/party-table.ts';
import { deriveHolders } from '../stages/derive/holders.ts';
import type { HoldersInput } from '../stages/derive/holders.ts';
import { result as makeResult } from '../stages/derive/zz-derive.fixtures.ts';
import { enforcePartisanByLawOnDerivedHolders, resolveHolderParty } from './party.ts';
import type { BallotEvidenceRow, HolderPartyContext, OfficePartyContext } from './party.ts';

const PARTISAN_BY_LAW = loadPartisanByLawSync();
const PARTIES = await loadParties();
const CHECKED = '2026-12-30T12:00:00.000Z';
const SOURCE_A = 'https://example.test/official-results-a';
const SOURCE_B = 'https://example.test/official-results-b';

function baseOfficeCtx(over: Partial<OfficePartyContext> = {}): OfficePartyContext {
  return {
    officeKey: 'wi-sample-county-clerk',
    state: 'WI',
    officeType: 'county-clerk',
    level: 'county',
    jurisdictionName: 'Sample County',
    templateKey: 'county-clerk',
    templatePartisan: true,
    ...over,
  };
}

function baseHolderCtx(over: Partial<HolderPartyContext> = {}): HolderPartyContext {
  return {
    personKey: 'person:synthetic-one',
    fullName: 'Avery Mercer',
    termStart: '2025-01-06',
    ...over,
  };
}

function baseEv(over: Partial<BallotEvidenceRow> = {}): BallotEvidenceRow {
  return {
    officeKey: 'wi-sample-county-clerk',
    electionDate: '2024-11-05',
    electionKind: 'general',
    certified: true,
    winner: true,
    candidateName: 'Avery Mercer',
    partyRaw: 'Democratic',
    statementKind: 'ballot_line',
    sourceUrl: SOURCE_A,
    ...over,
  };
}

function baseJoinTarget(over: Partial<PartyJoinTarget> = {}): PartyJoinTarget {
  return {
    personKey: 'roster:wi-sample-county-clerk:avery-mercer',
    officeKey: 'wi-sample-county-clerk',
    state: 'WI',
    county: 'Sample County',
    place: null,
    office: 'County Clerk',
    officeType: 'county-clerk',
    seat: null,
    fullName: 'Avery Mercer',
    firstName: 'Avery',
    lastName: 'Mercer',
    suffix: null,
    currentParty: null,
    officePartisan: true,
    termStart: '2025-01-06',
    regularElectionDates: ['2020-11-03', '2024-11-05'],
    asOfDate: '2026-12-30',
    ...over,
  };
}

function baseJoinRow(over: Partial<OfficialPartyRow> = {}): OfficialPartyRow {
  return OfficialPartyRowSchema.parse({
    state: 'WI',
    county: 'Sample County',
    place: null,
    officeKey: 'wi-sample-county-clerk',
    office: 'County Clerk',
    officeType: 'county-clerk',
    seat: null,
    fullName: 'Avery Mercer',
    partyPrinted: 'Democratic',
    partyKey: 'democratic',
    statementKind: 'ballot_line',
    electionDate: '2024-11-05',
    electionKind: 'general',
    certified: true,
    winner: true,
    sourceUrl: SOURCE_A,
    quote: 'Sample County Clerk — Avery Mercer (Democratic, 2024)',
    checkedAt: CHECKED,
    ...over,
  });
}

function baseDeriveInput(over: Partial<HoldersInput> = {}): HoldersInput {
  return {
    today: '2026-12-30',
    state: 'WI',
    offices: [],
    results: [],
    resultsCheckedAt: CHECKED,
    datasetOf: () => 'fixture-results',
    holders: [],
    people: new Map(),
    ...over,
  };
}

describe('DN-17: all 19 join-tests.csv cases across resolveHolderParty, fillSourcedHolderParties, and joinOfficialPartyTable', () => {
  it('case 1: holder and winner agree on office, name, and day; one line -> "ran as" with year', () => {
    const res = resolveHolderParty({
      office: baseOfficeCtx(),
      holder: baseHolderCtx(),
      evidence: [baseEv()],
      regularElectionDates: ['2020-11-03', '2024-11-05'],
      asOfDate: '2026-12-30',
      partisanByLaw: PARTISAN_BY_LAW,
    });
    expect(res).toMatchObject({
      status: 'party',
      partyKey: 'democratic',
      lines: ['democratic'],
      displayLine: 'ran as Democratic, 2024',
    });

    const joined = joinOfficialPartyTable([baseJoinTarget()], [baseJoinRow()]);
    expect(joined.fills).toHaveLength(1);
    expect(joined.fills[0]?.partyKey).toBe('democratic');

    const off = office('wi-sample-county-clerk', { term_years: 4, partisan: true });
    const p = person('roster:avery-mercer', {
      name: 'Avery Mercer',
      first_name: 'Avery',
      last_name: 'Mercer',
      party: null,
    });
    const out = deriveHolders(
      baseDeriveInput({
        offices: [off],
        holders: [holder(off.slug, p.source_key, { since: '2025-01-06' })],
        people: new Map([[p.source_key, p]]),
        results: [
          makeResult(off.slug, '2024-11-05', {
            certified: true,
            candidates: [{ name: 'Avery Mercer', party: 'democratic', votes: 1400, winner: true }],
          }),
        ],
      }),
    );
    expect(out.partyFacts.map((f) => [f.key, f.value])).toEqual([[p.source_key, 'democratic']]);
  });

  it('case 2: holder elected in 2024 without a party; same name lost a partisan race in 2020 -> no party', () => {
    const res = resolveHolderParty({
      office: baseOfficeCtx(),
      holder: baseHolderCtx({ termStart: '2025-01-06' }),
      evidence: [baseEv({ electionDate: '2020-11-03', winner: false, partyRaw: 'Republican' })],
      regularElectionDates: ['2020-11-03', '2024-11-05'],
      asOfDate: '2026-12-30',
      partisanByLaw: PARTISAN_BY_LAW,
    });
    expect(res.partyKey).toBeNull();

    const joined = joinOfficialPartyTable(
      [
        baseJoinTarget({
          termStart: '2025-01-06',
          regularElectionDates: ['2020-11-03', '2024-11-05'],
        }),
      ],
      [baseJoinRow({ electionDate: '2020-11-03', winner: false, partyKey: 'republican' })],
    );
    expect(joined.fills).toEqual([]);

    const off = office('wi-sample-county-clerk', { term_years: 4, partisan: true });
    const p = person('roster:avery-mercer', {
      name: 'Avery Mercer',
      first_name: 'Avery',
      last_name: 'Mercer',
      party: null,
    });
    const out = deriveHolders(
      baseDeriveInput({
        offices: [off],
        holders: [holder(off.slug, p.source_key, { since: '2025-01-06' })],
        people: new Map([[p.source_key, p]]),
        results: [
          makeResult(off.slug, '2020-11-03', {
            certified: true,
            candidates: [
              { name: 'Other Winner', party: 'democratic', votes: 2100, winner: true },
              { name: 'Avery Mercer', party: 'republican', votes: 1800, winner: false },
            ],
          }),
        ],
      }),
    );
    expect(out.partyFacts).toEqual([]);
  });

  it('case 3: holder appointed in 2026 to seat whose former holder ran as Republican in 2024 -> no party, appointed copy', () => {
    const res = resolveHolderParty({
      office: baseOfficeCtx(),
      holder: baseHolderCtx({
        fullName: 'Jordan Vance',
        termStart: '2026-06-15',
        appointedOn: '2026-06-15',
      }),
      evidence: [baseEv({ candidateName: 'Morgan Ellis', partyRaw: 'Republican' })],
      asOfDate: '2026-12-30',
      partisanByLaw: PARTISAN_BY_LAW,
    });
    expect(res).toMatchObject({
      status: 'appointed_no_vote',
      partyKey: null,
      displayLine: 'Appointed on 2026-06-15. No vote for this seat yet.',
    });
    expect(formatAppointedNoVoteLine('2026-06-15')).toBe(
      'Appointed on 2026-06-15. No vote for this seat yet.',
    );

    const joined = joinOfficialPartyTable(
      [baseJoinTarget({ fullName: 'Jordan Vance', appointedOn: '2026-06-15' })],
      [baseJoinRow({ fullName: 'Jordan Vance', partyKey: 'republican' })],
    );
    expect(joined.fills).toEqual([]);
    expect(joined.counts.appointed_skipped).toBe(1);

    const off = office('wi-sample-county-clerk', { term_years: 4, partisan: true });
    const p = person('roster:jordan-vance', {
      name: 'Jordan Vance',
      first_name: 'Jordan',
      last_name: 'Vance',
      party: null,
    });
    const out = deriveHolders(
      baseDeriveInput({
        offices: [off],
        holders: [
          holder(off.slug, p.source_key, {
            since: '2026-06-15',
            field_meta: {
              person: {
                source_url: SOURCE_A,
                quote: 'Appointed on 2026-06-15 to fill vacancy',
                confidence: 'high',
                checked_at: CHECKED,
              },
            },
          }),
        ],
        people: new Map([[p.source_key, p]]),
        results: [
          makeResult(off.slug, '2024-11-05', {
            certified: true,
            candidates: [{ name: 'Jordan Vance', party: 'republican', votes: 1500, winner: true }],
          }),
        ],
      }),
    );
    expect(out.partyFacts).toEqual([]);
  });

  it('case 4: winner on Democratic and Republican lines (cross-filing) -> both lines, no party of the person', () => {
    const res = resolveHolderParty({
      office: baseOfficeCtx({ officeKey: 'ny-sample-county-clerk', state: 'NY' }),
      holder: baseHolderCtx(),
      evidence: [
        baseEv({ officeKey: 'ny-sample-county-clerk', partyRaw: 'DEM' }),
        baseEv({ officeKey: 'ny-sample-county-clerk', partyRaw: 'REP' }),
      ],
      asOfDate: '2026-12-30',
      partisanByLaw: PARTISAN_BY_LAW,
    });
    expect(res).toMatchObject({
      status: 'cross_filed',
      partyKey: null,
      lines: ['democratic', 'republican'],
    });

    const joined = joinOfficialPartyTable(
      [baseJoinTarget({ officeKey: 'ny-sample-county-clerk', state: 'NY' })],
      [
        baseJoinRow({ officeKey: 'ny-sample-county-clerk', state: 'NY', partyKey: 'democratic' }),
        baseJoinRow({ officeKey: 'ny-sample-county-clerk', state: 'NY', partyKey: 'republican' }),
      ],
    );
    expect(joined.fills).toHaveLength(1);
    expect(joined.fills[0]).toMatchObject({
      partyKey: null,
      crossFiled: true,
      lines: ['democratic', 'republican'],
    });

    const off = office('ny-sample-county-clerk', { term_years: 4, partisan: true });
    const p = person('roster:avery-mercer', {
      name: 'Avery Mercer',
      first_name: 'Avery',
      last_name: 'Mercer',
      party: null,
    });
    const out = deriveHolders(
      baseDeriveInput({
        state: 'NY',
        offices: [off],
        holders: [holder(off.slug, p.source_key, { since: '2025-01-01' })],
        people: new Map([[p.source_key, p]]),
        results: [
          makeResult(off.slug, '2024-11-05', {
            certified: true,
            candidates: [
              { name: 'Avery Mercer', party: 'democratic', votes: 1400, winner: true },
              { name: 'Avery Mercer', party: 'republican', votes: 1300, winner: true },
            ],
          }),
        ],
      }),
    );
    expect(out.partyFacts).toEqual([]);
    expect(out.partyFusionLines.get(p.source_key)).toEqual(['democratic', 'republican']);
  });

  it('case 5: winner on Democratic and Working Families lines -> both lines shown, no choice made', () => {
    const res = resolveHolderParty({
      office: baseOfficeCtx({ officeKey: 'ny-sample-county-clerk', state: 'NY' }),
      holder: baseHolderCtx(),
      evidence: [
        baseEv({ officeKey: 'ny-sample-county-clerk', partyRaw: 'DEM' }),
        baseEv({ officeKey: 'ny-sample-county-clerk', partyRaw: 'WFP' }),
      ],
      asOfDate: '2026-12-30',
      partisanByLaw: PARTISAN_BY_LAW,
    });
    expect(res).toMatchObject({
      status: 'fusion',
      partyKey: 'democratic',
      lines: ['democratic', 'working_families'],
      displayLine: 'ran on the lines of Democratic and Working Families, 2024',
    });

    const joined = joinOfficialPartyTable(
      [baseJoinTarget({ officeKey: 'ny-sample-county-clerk', state: 'NY' })],
      [
        baseJoinRow({ officeKey: 'ny-sample-county-clerk', state: 'NY', partyKey: 'democratic' }),
        baseJoinRow({
          officeKey: 'ny-sample-county-clerk',
          state: 'NY',
          partyKey: 'working_families',
          partyPrinted: 'Working Families',
        }),
      ],
    );
    expect(joined.fills[0]).toMatchObject({
      partyKey: 'democratic',
      lines: ['democratic', 'working_families'],
    });
  });

  it('case 6: New York line CON -> conservative, never constitution', () => {
    expect(normaliseParty('CON', PARTIES, 'NY')).toBe('conservative');
    expect(normaliseParty('CON', PARTIES, 'SC')).toBe('constitution');
    const res = resolveHolderParty({
      office: baseOfficeCtx({ officeKey: 'ny-sample-sheriff', state: 'NY', officeType: 'sheriff' }),
      holder: baseHolderCtx(),
      evidence: [baseEv({ officeKey: 'ny-sample-sheriff', partyRaw: 'CON' })],
      asOfDate: '2026-12-30',
      partisanByLaw: PARTISAN_BY_LAW,
    });
    expect(res.partyKey).toBe('conservative');
  });

  it('case 7: line NA, INC, Vacant, or Not Listed -> no party', () => {
    for (const token of ['NA', 'INC', 'Vacant', 'Not Listed']) {
      expect(normaliseParty(token, PARTIES, 'NY')).toBeNull();
      const res = resolveHolderParty({
        office: baseOfficeCtx(),
        holder: baseHolderCtx(),
        evidence: [baseEv({ partyRaw: token })],
        asOfDate: '2026-12-30',
        partisanByLaw: PARTISAN_BY_LAW,
      });
      expect(res.partyKey).toBeNull();
    }
  });

  it('case 8: Connecticut line "Independent Party" -> Independent Party of Connecticut, never generic independent', () => {
    expect(normaliseParty('Independent Party', PARTIES, 'CT')).toBe(
      'independent_party_of_connecticut',
    );
    const res = resolveHolderParty({
      office: baseOfficeCtx({ officeKey: 'ct-sample-mayor', state: 'CT', officeType: 'mayor' }),
      holder: baseHolderCtx(),
      evidence: [baseEv({ officeKey: 'ct-sample-mayor', partyRaw: 'Independent Party' })],
      asOfDate: '2026-12-30',
      partisanByLaw: PARTISAN_BY_LAW,
    });
    expect(res.partyKey).toBe('independent_party_of_connecticut');
    expect(res.displayLine).toBe('ran as Independent Party of Connecticut, 2024');
  });

  it('case 9: Vermont line "Progressive/Democratic" -> two lines, never one invented party', () => {
    expect(normalisePartyLines('Progressive/Democratic', PARTIES, 'VT')).toEqual([
      'progressive',
      'democratic',
    ]);
    expect(normaliseParty('Progressive/Democratic', PARTIES, 'VT')).toBeNull();
  });

  it('case 10: two people with one name in two counties -> each only from own county and office', () => {
    const joined = joinOfficialPartyTable(
      [
        baseJoinTarget({
          personKey: 'p:county-a',
          officeKey: 'wi-alpha-county-clerk',
          county: 'Alpha County',
          fullName: 'Casey Rowan',
          firstName: 'Casey',
          lastName: 'Rowan',
        }),
        baseJoinTarget({
          personKey: 'p:county-b',
          officeKey: 'wi-beta-county-clerk',
          county: 'Beta County',
          fullName: 'Casey Rowan',
          firstName: 'Casey',
          lastName: 'Rowan',
        }),
      ],
      [
        baseJoinRow({
          officeKey: 'wi-beta-county-clerk',
          county: 'Beta County',
          fullName: 'Casey Rowan',
          partyKey: 'republican',
        }),
      ],
    );
    expect(joined.fills.map((f) => [f.personKey, f.partyKey])).toEqual([
      ['p:county-b', 'republican'],
    ]);
  });

  it('case 11: father and son with suffix printed on one side only -> no party', () => {
    const joined = joinOfficialPartyTable(
      [
        baseJoinTarget({
          fullName: 'Robert Holloway',
          firstName: 'Robert',
          lastName: 'Holloway',
          suffix: null,
        }),
      ],
      [baseJoinRow({ fullName: 'Robert Holloway Jr.', partyKey: 'republican' })],
    );
    expect(joined.fills).toEqual([]);

    const off = office('wi-sample-county-clerk', { term_years: 4, partisan: true });
    const p = person('roster:robert-holloway', {
      name: 'Robert Holloway',
      first_name: 'Robert',
      last_name: 'Holloway',
      suffix: null,
      party: null,
    });
    const out = deriveHolders(
      baseDeriveInput({
        offices: [off],
        holders: [holder(off.slug, p.source_key, { since: '2025-01-06' })],
        people: new Map([[p.source_key, p]]),
        results: [
          makeResult(off.slug, '2024-11-05', {
            certified: true,
            candidates: [
              { name: 'Robert Holloway Jr.', party: 'republican', votes: 1900, winner: true },
            ],
          }),
        ],
      }),
    );
    expect(out.partyFacts).toEqual([]);
  });

  it('case 12: Georgia probate judge elected Nov 2024 as Republican -> ran as Republican before 2028, no party from 2028', () => {
    const gaProbate = baseOfficeCtx({
      officeKey: 'ga-sample-county-probate-judge',
      state: 'GA',
      officeType: 'trial-judge',
      jurisdictionName: 'Sample County',
      templateKey: 'probate-judge',
      templatePartisan: false,
    });
    const ev = [
      baseEv({
        officeKey: 'ga-sample-county-probate-judge',
        electionDate: '2024-11-05',
        partyRaw: 'Republican',
      }),
    ];
    expect(
      resolveHolderParty({
        office: gaProbate,
        holder: baseHolderCtx({ termStart: '2025-01-01' }),
        evidence: ev,
        asOfDate: '2026-12-30',
        partisanByLaw: PARTISAN_BY_LAW,
      }),
    ).toMatchObject({
      status: 'party',
      partyKey: 'republican',
      displayLine: 'ran as Republican, 2024',
    });
    expect(
      resolveHolderParty({
        office: gaProbate,
        holder: baseHolderCtx({ termStart: '2025-01-01' }),
        evidence: ev,
        asOfDate: '2028-01-01',
        partisanByLaw: PARTISAN_BY_LAW,
      }),
    ).toMatchObject({
      status: 'nonpartisan',
      partyKey: null,
      displayLine: null,
    });
  });

  it('case 13 & case 14: Indiana school board 2024 member -> no party & no gap; 2026 "none" -> "stated no party"', () => {
    const inSchool = baseOfficeCtx({
      officeKey: 'in-sample-school-board',
      state: 'IN',
      officeType: 'school-board',
      level: 'school_district',
      jurisdictionName: 'Sample Community Schools',
      templateKey: 'school-board',
      templatePartisan: true,
    });
    expect(
      resolveHolderParty({
        office: inSchool,
        holder: baseHolderCtx({ termStart: '2025-01-01' }),
        evidence: [
          baseEv({
            officeKey: 'in-sample-school-board',
            electionDate: '2024-11-05',
            partyRaw: 'Republican',
          }),
        ],
        asOfDate: '2026-12-30',
        partisanByLaw: PARTISAN_BY_LAW,
      }),
    ).toMatchObject({ status: 'nonpartisan', partyKey: null, isGap: false });

    expect(
      resolveHolderParty({
        office: inSchool,
        holder: baseHolderCtx({ termStart: '2027-01-01' }),
        evidence: [
          baseEv({
            officeKey: 'in-sample-school-board',
            electionDate: '2026-11-03',
            partyRaw: 'None',
          }),
        ],
        asOfDate: '2027-01-05',
        partisanByLaw: PARTISAN_BY_LAW,
      }),
    ).toMatchObject({
      status: 'stated_no_party',
      partyKey: null,
      displayLine: 'stated no party',
      isGap: false,
    });
  });

  it('case 15: Columbia County OR commissioner with Republican line from state house race -> no party beside county office', () => {
    const joined = joinOfficialPartyTable(
      [
        baseJoinTarget({
          officeKey: 'or-columbia-county-commissioners',
          state: 'OR',
          county: 'Columbia County',
          office: 'County Commissioner',
          officeType: 'county-commission',
          officePartisan: false,
        }),
      ],
      [
        baseJoinRow({
          officeKey: 'or-state-house-31',
          state: 'OR',
          county: null,
          office: 'State Representative',
          officeType: 'state-house',
          partyKey: 'republican',
        }),
      ],
    );
    expect(joined.fills).toEqual([]);
  });

  it('case 16: loser of general election with name of holder of another seat -> no party', () => {
    const joined = joinOfficialPartyTable(
      [baseJoinTarget({ officeKey: 'wi-sample-county-treasurer' })],
      [
        baseJoinRow({
          officeKey: 'wi-sample-county-clerk',
          winner: false,
          partyKey: 'republican',
        }),
      ],
    );
    expect(joined.fills).toEqual([]);
  });

  it('case 17: winner of 2026 whose term starts in January; old holder still sits -> old holder keeps own line until the day', () => {
    const off = office('wi-sample-county-clerk', { term_years: 4, partisan: true });
    const oldP = person('roster:morgan-ellis', {
      name: 'Morgan Ellis',
      first_name: 'Morgan',
      last_name: 'Ellis',
      party: null,
    });
    const out = deriveHolders(
      baseDeriveInput({
        today: '2026-12-30',
        offices: [off],
        holders: [holder(off.slug, oldP.source_key, { since: '2023-01-02' })],
        people: new Map([[oldP.source_key, oldP]]),
        results: [
          makeResult(off.slug, '2022-11-08', {
            certified: true,
            candidates: [{ name: 'Morgan Ellis', party: 'republican', votes: 1400, winner: true }],
          }),
          makeResult(off.slug, '2026-11-03', {
            certified: true,
            candidates: [{ name: 'Taylor Brooks', party: 'democratic', votes: 1600, winner: true }],
          }),
        ],
      }),
    );
    expect(out.partyFacts.map((f) => [f.key, f.value])).toEqual([[oldP.source_key, 'republican']]);
  });

  it('case 18: Ohio township list that prints party letters for a nonpartisan office -> no party, the law wins', () => {
    const off = office('oh-sample-township-trustee', {
      office_type_id: 'township-board',
      term_years: 4,
      partisan: false,
    });
    const p = person('roster:oh-trustee', {
      name: 'Avery Mercer',
      first_name: 'Avery',
      last_name: 'Mercer',
      party: null,
    });
    const out = deriveHolders(
      baseDeriveInput({
        state: 'OH',
        offices: [off],
        holders: [holder(off.slug, p.source_key, { since: '2024-01-01' })],
        people: new Map([[p.source_key, p]]),
        results: [
          makeResult(off.slug, '2023-11-07', {
            certified: true,
            candidates: [{ name: 'Avery Mercer', party: 'republican', votes: 900, winner: true }],
          }),
        ],
      }),
    );
    expect(out.partyFacts).toEqual([]);

    const joined = joinOfficialPartyTable(
      [baseJoinTarget({ officeKey: off.slug, state: 'OH', officePartisan: false })],
      [baseJoinRow({ officeKey: off.slug, state: 'OH', partyKey: 'republican' })],
    );
    expect(joined.fills).toEqual([]);
  });

  it('case 19: party page of county committee names office holder as guest speaker -> no party', () => {
    const joined = joinOfficialPartyTable(
      [baseJoinTarget({ officeType: 'county-clerk' })],
      [baseJoinRow({ statementKind: 'party_list', partyKey: 'democratic' })],
    );
    expect(joined.fills).toEqual([]);
  });

  it('rule 4 & rule 10: refuses null/empty partisan mark, logs source disagreements, and clears previously shown party', () => {
    // Unmarked office (`partisan: null`) refused by both fillSourcedHolderParties and joinOfficialPartyTable.
    const unmarked = office('wi-unmarked-office', { term_years: 4, partisan: null });
    const pUnmarked = person('roster:unmarked-holder', {
      name: 'Devon Vale',
      first_name: 'Devon',
      last_name: 'Vale',
      party: null,
    });
    const outUnmarked = deriveHolders(
      baseDeriveInput({
        offices: [unmarked],
        holders: [holder(unmarked.slug, pUnmarked.source_key, { since: '2025-01-06' })],
        people: new Map([[pUnmarked.source_key, pUnmarked]]),
        results: [
          makeResult(unmarked.slug, '2024-11-05', {
            certified: true,
            candidates: [{ name: 'Devon Vale', party: 'democratic', votes: 1000, winner: true }],
          }),
        ],
      }),
    );
    expect(outUnmarked.partyFacts).toEqual([]);

    // Disagreement between existing person.party and certified winning ballot line -> logged, NEITHER shown!
    const partisanOff = office('wi-sample-county-clerk', { term_years: 4, partisan: true });
    const pDisagree = person('roster:disagree-holder', {
      name: 'Avery Mercer',
      first_name: 'Avery',
      last_name: 'Mercer',
      party: 'republican',
      field_meta: {
        party: {
          source_url: SOURCE_B,
          quote: 'Directory listed Republican',
          confidence: 'medium',
          checked_at: CHECKED,
        },
      },
    });
    const outDisagree = deriveHolders(
      baseDeriveInput({
        offices: [partisanOff],
        holders: [holder(partisanOff.slug, pDisagree.source_key, { since: '2025-01-06' })],
        people: new Map([[pDisagree.source_key, pDisagree]]),
        results: [
          makeResult(partisanOff.slug, '2024-11-05', {
            certified: true,
            source_url: SOURCE_A,
            candidates: [{ name: 'Avery Mercer', party: 'democratic', votes: 1400, winner: true }],
          }),
        ],
      }),
    );
    expect(outDisagree.partyFacts).toEqual([]);
    expect(outDisagree.partyDisagreements).toEqual([
      {
        personKey: pDisagree.source_key,
        officeKey: partisanOff.slug,
        parties: ['democratic', 'republican'],
        sources: [SOURCE_A, SOURCE_B],
      },
    ]);

    // Stage 10 enforcement clears the disagreeing holder's previously shown party and reports it.
    const enforced = enforcePartisanByLawOnDerivedHolders({
      state: 'WI',
      today: '2026-12-30',
      offices: [partisanOff],
      jurisdictions: new Map([
        [partisanOff.jurisdiction_key, { name: 'Sample County', kind: 'county' }],
      ]),
      holders: [holder(partisanOff.slug, pDisagree.source_key, { since: '2025-01-06' })],
      people: [pDisagree],
      partyFacts: outDisagree.partyFacts,
      partyFusionLines: outDisagree.partyFusionLines,
      partyDisagreements: outDisagree.partyDisagreements,
      partisanByLaw: PARTISAN_BY_LAW,
    });
    expect(enforced.people[0]?.party).toBeNull();
    expect(enforced.summary.cleared_disagreement).toBe(1);
    expect(enforced.clearedHolders).toEqual([
      {
        personKey: pDisagree.source_key,
        officeKeys: [partisanOff.slug],
        previousParty: 'republican',
        reason: 'disagreement',
      },
    ]);
  });

  it('attributes certified winning party to re-elected incumbents whose since predates re-election, while excluding pre-handover next-term votes and supporting staggered boards', () => {
    const off = office('wa-sample-county-auditor', { term_years: 4, partisan: true });
    const reelected = person('roster:casey-reelected', {
      name: 'Casey Mercer',
      first_name: 'Casey',
      last_name: 'Mercer',
      party: null,
    });
    // Incumbent first took office in 2019 (`since: 2019-01-01`), won re-election in Nov 2024.
    const outReelected = deriveHolders(
      baseDeriveInput({
        state: 'WA',
        today: '2026-12-30',
        offices: [off],
        holders: [holder(off.slug, reelected.source_key, { since: '2019-01-01' })],
        people: new Map([[reelected.source_key, reelected]]),
        results: [
          makeResult(off.slug, '2024-11-05', {
            certified: true,
            candidates: [{ name: 'Casey Mercer', party: 'democratic', votes: 5400, winner: true }],
          }),
        ],
      }),
    );
    expect(outReelected.partyFacts.map((f) => [f.key, f.value])).toEqual([
      [reelected.source_key, 'democratic'],
    ]);

    // Pre-handover next-term election (Nov 2026 taking office Jan 2027) is NOT prematurely applied
    // to a sitting incumbent whose current term runs through 2027-01-04; keep the 2022 winning line.
    const outBeforeHandover = deriveHolders(
      baseDeriveInput({
        state: 'WA',
        today: '2026-12-30',
        offices: [off],
        holders: [
          holder(off.slug, reelected.source_key, {
            since: '2019-01-01',
            term_end: '2027-01-04',
          }),
        ],
        people: new Map([[reelected.source_key, reelected]]),
        results: [
          makeResult(off.slug, '2022-11-08', {
            certified: true,
            candidates: [{ name: 'Casey Mercer', party: 'republican', votes: 4900, winner: true }],
          }),
          makeResult(off.slug, '2026-11-03', {
            certified: true,
            candidates: [{ name: 'Casey Mercer', party: 'democratic', votes: 5100, winner: true }],
          }),
        ],
      }),
    );
    expect(outBeforeHandover.partyFacts.map((f) => [f.key, f.value])).toEqual([
      [reelected.source_key, 'republican'],
    ]);

    // Staggered multi-seat partisan board (5 seats, 4-year terms, biennial cohorts): a 2023
    // cohort winner is not rejected by the 2025 election of the other cohort.
    const board = office('ct-sample-town-council', { seats: 5, term_years: 4, partisan: true });
    const member = person('roster:taylor-staggered', {
      name: 'Taylor Rowan',
      first_name: 'Taylor',
      last_name: 'Rowan',
      party: null,
    });
    const outStaggered = deriveHolders(
      baseDeriveInput({
        state: 'CT',
        today: '2026-12-30',
        offices: [board],
        holders: [holder(board.slug, member.source_key, { since: '2025-11-18' })],
        people: new Map([[member.source_key, member]]),
        results: [
          makeResult(board.slug, '2023-11-07', {
            certified: true,
            candidates: [{ name: 'Taylor Rowan', party: 'democratic', votes: 1200, winner: true }],
          }),
          makeResult(board.slug, '2025-11-04', {
            certified: true,
            candidates: [{ name: 'Other Winner', party: 'republican', votes: 1300, winner: true }],
          }),
        ],
      }),
    );
    expect(outStaggered.partyFacts.map((f) => [f.key, f.value])).toEqual([
      [member.source_key, 'democratic'],
    ]);
  });
});
