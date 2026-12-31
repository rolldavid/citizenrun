import { describe, expect, it } from 'vitest';
import type { BOffice, BOfficeholder, BPerson } from '@citizenrun/shared';
import { loadPartisanByLawSync } from '../lib/partisan-by-law.ts';
import type { DerivedFact } from '../stages/derive/output.ts';
import {
  checkUnknownPartyRate,
  enforcePartisanByLawOnDerivedHolders,
  parseBallotPartyLines,
  resolveHolderParty,
} from './party.ts';
import type { BallotEvidenceRow, HolderPartyContext, OfficePartyContext } from './party.ts';

const PARTISAN_BY_LAW = loadPartisanByLawSync();
const SOURCE = 'https://example.test/official-results';
const CHECKED = '2026-12-30T12:00:00.000Z';

function officeCtx(over: Partial<OfficePartyContext> = {}): OfficePartyContext {
  return {
    officeKey: 'wi-dane-county-clerk',
    state: 'WI',
    officeType: 'county-clerk',
    level: 'county',
    jurisdictionName: 'Dane County',
    templateKey: 'county-clerk',
    templatePartisan: true,
    ...over,
  };
}

function holderCtx(over: Partial<HolderPartyContext> = {}): HolderPartyContext {
  return {
    personKey: 'person:alex-mercer',
    fullName: 'Alex Mercer',
    termStart: '2025-01-06',
    ...over,
  };
}

function evRow(over: Partial<BallotEvidenceRow> = {}): BallotEvidenceRow {
  return {
    officeKey: 'wi-dane-county-clerk',
    electionDate: '2024-11-05',
    electionKind: 'general',
    certified: true,
    winner: true,
    candidateName: 'Alex Mercer',
    partyRaw: 'Democratic',
    statementKind: 'ballot_line',
    sourceUrl: SOURCE,
    ...over,
  };
}

describe('parseBallotPartyLines', () => {
  it('handles state-specific codes, fusion lines, placeholders, and candidate-choice answers', () => {
    // Case 6: NY CON is Conservative, never Constitution; SC/KY CON is Constitution.
    expect(parseBallotPartyLines('CON', 'NY')).toEqual({
      kind: 'party',
      lines: ['conservative'],
      unknownTokens: [],
    });
    expect(parseBallotPartyLines('CON', 'SC')).toEqual({
      kind: 'party',
      lines: ['constitution'],
      unknownTokens: [],
    });

    // Case 7: Non-party placeholders produce no party.
    for (const blank of ['NA', 'N/A', 'INC', 'Incumbent', 'Vacant', 'Not Listed', 'NOPTY', 'TX']) {
      expect(parseBallotPartyLines(blank, 'NY').lines).toEqual([]);
      expect(parseBallotPartyLines(blank, 'NY').kind).toBe('none');
    }

    // Case 8: Connecticut "Independent Party" is the named party, never generic "independent".
    expect(parseBallotPartyLines('Independent Party', 'CT')).toEqual({
      kind: 'party',
      lines: ['independent_party_of_connecticut'],
      unknownTokens: [],
    });

    // Case 9: Vermont "Progressive/Democratic" splits into two lines, never one invented party.
    expect(parseBallotPartyLines('Progressive/Democratic', 'VT')).toEqual({
      kind: 'party',
      lines: ['progressive', 'democratic'],
      unknownTokens: [],
    });
    expect(parseBallotPartyLines('P/D', 'VT')).toEqual({
      kind: 'party',
      lines: ['progressive', 'democratic'],
      unknownTokens: [],
    });

    // Candidate-choice explicit answers.
    expect(parseBallotPartyLines('None stated', 'IN').kind).toBe('none_stated');
    expect(parseBallotPartyLines('Write-In', 'IN').kind).toBe('write_in');

    // Unknown party codes are counted without inventing parties.
    expect(parseBallotPartyLines('COM', 'NY')).toEqual({
      kind: 'unknown',
      lines: [],
      unknownTokens: ['COM'],
    });
    expect(checkUnknownPartyRate(2, 100)).toEqual({ exceeded: false, rate: 0.02 });
    expect(checkUnknownPartyRate(3, 100)).toEqual({ exceeded: true, rate: 0.03 });
  });
});

describe('resolveHolderParty — 19 partisan-by-law join cases', () => {
  it('case 1: holder and winner agree on office, name, and day -> ran as party with year', () => {
    const res = resolveHolderParty({
      office: officeCtx(),
      holder: holderCtx(),
      evidence: [evRow()],
      regularElectionDates: ['2020-11-03', '2024-11-05'],
      asOfDate: '2026-12-30',
      partisanByLaw: PARTISAN_BY_LAW,
    });
    expect(res).toMatchObject({
      status: 'party',
      partyKey: 'democratic',
      lines: ['democratic'],
      displayLine: 'ran as Democratic, 2024',
      isGap: false,
      voteDate: '2024-11-05',
    });
  });

  it('case 2: holder elected in 2024 without a party; same name lost partisan race in 2020 -> no party', () => {
    const res = resolveHolderParty({
      office: officeCtx(),
      holder: holderCtx({ termStart: '2025-01-06' }),
      evidence: [evRow({ electionDate: '2020-11-03', winner: false, partyRaw: 'Republican' })],
      regularElectionDates: ['2020-11-03', '2024-11-05'],
      asOfDate: '2026-12-30',
      partisanByLaw: PARTISAN_BY_LAW,
    });
    expect(res.partyKey).toBeNull();
    expect(res.lines).toEqual([]);
  });

  it('case 3: holder appointed in 2026 to seat whose former holder ran as Republican in 2024 -> no party, appointed wording', () => {
    const res = resolveHolderParty({
      office: officeCtx(),
      holder: holderCtx({
        fullName: 'Jordan Vance',
        termStart: '2026-06-15',
        appointedOn: '2026-06-15',
      }),
      evidence: [evRow({ candidateName: 'Morgan Ellis', partyRaw: 'Republican' })],
      asOfDate: '2026-12-30',
      partisanByLaw: PARTISAN_BY_LAW,
    });
    expect(res).toMatchObject({
      status: 'appointed_no_vote',
      partyKey: null,
      lines: [],
      displayLine: 'Appointed on 2026-06-15. No vote for this seat yet.',
    });
  });

  it('preserves party when an official appointment record explicitly states a party or statutory same-party succession applies', () => {
    const res = resolveHolderParty({
      office: officeCtx(),
      holder: holderCtx({
        fullName: 'Jordan Vance',
        termStart: '2026-06-15',
        appointedOn: '2026-06-15',
        officialAppointmentParty: 'republican',
        officialAppointmentQuote: 'Appointed Republican successor under Wis. Stat. § 17.21',
        statutorySamePartySuccession: true,
      }),
      evidence: [],
      asOfDate: '2026-12-30',
      partisanByLaw: PARTISAN_BY_LAW,
    });
    expect(res).toMatchObject({
      status: 'official_appointment',
      partyKey: 'republican',
      lines: ['republican'],
      displayLine: 'Appointed Republican successor under Wis. Stat. § 17.21',
    });
  });

  it('case 4: winner on both Democratic and Republican lines -> both lines, no single person party', () => {
    const res = resolveHolderParty({
      office: officeCtx({ officeKey: 'ny-albany-county-clerk', state: 'NY' }),
      holder: holderCtx(),
      evidence: [
        evRow({ officeKey: 'ny-albany-county-clerk', partyRaw: 'DEM' }),
        evRow({ officeKey: 'ny-albany-county-clerk', partyRaw: 'REP' }),
      ],
      asOfDate: '2026-12-30',
      partisanByLaw: PARTISAN_BY_LAW,
    });
    expect(res).toMatchObject({
      status: 'cross_filed',
      partyKey: null,
      lines: ['democratic', 'republican'],
      displayLine: 'ran on the lines of Democratic and Republican, 2024',
    });
  });

  it('case 5: winner on Democratic and Working Families lines -> both lines preserved without dropping minor party', () => {
    const res = resolveHolderParty({
      office: officeCtx({ officeKey: 'ny-albany-county-clerk', state: 'NY' }),
      holder: holderCtx(),
      evidence: [
        evRow({ officeKey: 'ny-albany-county-clerk', partyRaw: 'DEM' }),
        evRow({ officeKey: 'ny-albany-county-clerk', partyRaw: 'WFP' }),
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
  });

  it('cases 6-9 in join context: NY CON, CT Independent Party, VT Progressive/Democratic', () => {
    const nyCon = resolveHolderParty({
      office: officeCtx({ officeKey: 'ny-albany-sheriff', state: 'NY', officeType: 'sheriff' }),
      holder: holderCtx(),
      evidence: [evRow({ officeKey: 'ny-albany-sheriff', partyRaw: 'CON' })],
      asOfDate: '2026-12-30',
      partisanByLaw: PARTISAN_BY_LAW,
    });
    expect(nyCon.partyKey).toBe('conservative');

    const ctInd = resolveHolderParty({
      office: officeCtx({ officeKey: 'ct-hartford-mayor', state: 'CT', officeType: 'mayor' }),
      holder: holderCtx(),
      evidence: [evRow({ officeKey: 'ct-hartford-mayor', partyRaw: 'Independent Party' })],
      asOfDate: '2026-12-30',
      partisanByLaw: PARTISAN_BY_LAW,
    });
    expect(ctInd.partyKey).toBe('independent_party_of_connecticut');
    expect(ctInd.displayLine).toBe('ran as Independent Party of Connecticut, 2024');

    const vtProgDem = resolveHolderParty({
      office: officeCtx({
        officeKey: 'vt-chittenden-state-senate',
        state: 'VT',
        officeType: 'state-senate',
        level: 'legislature',
      }),
      holder: holderCtx(),
      evidence: [
        evRow({ officeKey: 'vt-chittenden-state-senate', partyRaw: 'Progressive/Democratic' }),
      ],
      asOfDate: '2026-12-30',
      partisanByLaw: PARTISAN_BY_LAW,
    });
    expect(vtProgDem.lines).toEqual(['progressive', 'democratic']);
  });

  it('case 10: two people with same name in two counties only match their own office key', () => {
    const dane = resolveHolderParty({
      office: officeCtx({ officeKey: 'wi-dane-county-clerk', jurisdictionName: 'Dane County' }),
      holder: holderCtx({ fullName: 'Casey Morgan' }),
      evidence: [
        evRow({
          officeKey: 'wi-brown-county-clerk',
          candidateName: 'Casey Morgan',
          partyRaw: 'Republican',
        }),
      ],
      asOfDate: '2026-12-30',
      partisanByLaw: PARTISAN_BY_LAW,
    });
    expect(dane.partyKey).toBeNull();
  });

  it('case 11: father and son with suffix printed on one side only -> refused (no party)', () => {
    const res = resolveHolderParty({
      office: officeCtx(),
      holder: holderCtx({ fullName: 'Robert Holloway', suffix: null }),
      evidence: [evRow({ candidateName: 'Robert Holloway Jr.', candidateSuffix: 'jr' })],
      asOfDate: '2026-12-30',
      partisanByLaw: PARTISAN_BY_LAW,
    });
    expect(res.partyKey).toBeNull();
  });

  it('case 12: GA probate judge elected Nov 2024 as Republican -> ran as Republican before 2028, no party from 2028', () => {
    const gaProbate = officeCtx({
      officeKey: 'ga-upson-county-probate-judge',
      state: 'GA',
      officeType: 'trial-judge',
      jurisdictionName: 'Upson County',
      templateKey: 'probate-judge',
      templatePartisan: false,
    });
    const evidence = [
      evRow({
        officeKey: 'ga-upson-county-probate-judge',
        electionDate: '2024-11-05',
        partyRaw: 'Republican',
      }),
    ];

    const in2026 = resolveHolderParty({
      office: gaProbate,
      holder: holderCtx({ termStart: '2025-01-01' }),
      evidence,
      asOfDate: '2026-12-30',
      partisanByLaw: PARTISAN_BY_LAW,
    });
    expect(in2026).toMatchObject({
      status: 'party',
      partyKey: 'republican',
      displayLine: 'ran as Republican, 2024',
    });

    const in2028 = resolveHolderParty({
      office: gaProbate,
      holder: holderCtx({ termStart: '2025-01-01' }),
      evidence,
      asOfDate: '2028-01-01',
      partisanByLaw: PARTISAN_BY_LAW,
    });
    expect(in2028).toMatchObject({
      status: 'nonpartisan',
      partyKey: null,
      displayLine: null,
    });
  });

  it('cases 13 & 14: IN school board 2024 holder has no party and no gap; 2026 "none" winner shows "stated no party"', () => {
    const inSchool = officeCtx({
      officeKey: 'in-sample-school-board',
      state: 'IN',
      officeType: 'school-board',
      level: 'school_district',
      jurisdictionName: 'Sample Community Schools',
      templateKey: 'school-board',
      templatePartisan: true,
    });

    const holder2024 = resolveHolderParty({
      office: inSchool,
      holder: holderCtx({ termStart: '2025-01-01' }),
      evidence: [
        evRow({
          officeKey: 'in-sample-school-board',
          electionDate: '2024-11-05',
          partyRaw: 'Republican',
        }),
      ],
      asOfDate: '2026-12-30',
      partisanByLaw: PARTISAN_BY_LAW,
    });
    expect(holder2024).toMatchObject({ status: 'nonpartisan', partyKey: null, isGap: false });

    const winner2026None = resolveHolderParty({
      office: inSchool,
      holder: holderCtx({ termStart: '2027-01-01' }),
      evidence: [
        evRow({
          officeKey: 'in-sample-school-board',
          electionDate: '2026-11-03',
          partyRaw: 'None',
        }),
      ],
      asOfDate: '2027-01-05',
      partisanByLaw: PARTISAN_BY_LAW,
    });
    expect(winner2026None).toMatchObject({
      status: 'stated_no_party',
      partyKey: null,
      displayLine: 'stated no party',
      isGap: false,
    });
  });

  it('cases 15, 16, 17, 18, 19: cross-office isolation, losers, pre-handover sitting holder, nonpartisan override, and party guest pages', () => {
    // Case 15: Columbia County OR commissioner with a Republican line from a state house race -> no party.
    const columbiaOr = resolveHolderParty({
      office: officeCtx({
        officeKey: 'or-columbia-county-commissioners',
        state: 'OR',
        officeType: 'county-commission',
        jurisdictionName: 'Columbia County',
        templatePartisan: false,
      }),
      holder: holderCtx(),
      evidence: [evRow({ officeKey: 'or-state-house-31', partyRaw: 'Republican' })],
      asOfDate: '2026-12-30',
      partisanByLaw: PARTISAN_BY_LAW,
    });
    expect(columbiaOr).toMatchObject({ status: 'nonpartisan', partyKey: null });

    // Case 16: Loser of general election -> no party.
    const loser = resolveHolderParty({
      office: officeCtx(),
      holder: holderCtx(),
      evidence: [evRow({ winner: false, partyRaw: 'Republican' })],
      asOfDate: '2026-12-30',
      partisanByLaw: PARTISAN_BY_LAW,
    });
    expect(loser.partyKey).toBeNull();

    // Case 17: Old holder sitting in Dec 2026 keeps their 2022 line until the Jan 2027 handover.
    const oldHolder = resolveHolderParty({
      office: officeCtx(),
      holder: holderCtx({ fullName: 'Morgan Ellis', termStart: '2023-01-02' }),
      evidence: [
        evRow({
          electionDate: '2022-11-08',
          candidateName: 'Morgan Ellis',
          partyRaw: 'Republican',
        }),
        evRow({
          electionDate: '2026-11-03',
          candidateName: 'Taylor Brooks',
          partyRaw: 'Democratic',
        }),
      ],
      regularElectionDates: ['2022-11-08', '2026-11-03'],
      asOfDate: '2026-12-30',
      partisanByLaw: PARTISAN_BY_LAW,
    });
    expect(oldHolder).toMatchObject({
      status: 'party',
      partyKey: 'republican',
      displayLine: 'ran as Republican, 2022',
    });

    // Case 18: Ohio township nonpartisan office -> law wins even if list prints party letters.
    const ohTownship = resolveHolderParty({
      office: officeCtx({
        officeKey: 'oh-sample-township-trustee',
        state: 'OH',
        officeType: 'township-board',
        level: 'township',
        jurisdictionName: 'Sample Township',
        templatePartisan: false,
      }),
      holder: holderCtx(),
      evidence: [evRow({ officeKey: 'oh-sample-township-trustee', partyRaw: 'R' })],
      asOfDate: '2026-12-30',
      partisanByLaw: PARTISAN_BY_LAW,
    });
    expect(ohTownship).toMatchObject({ status: 'nonpartisan', partyKey: null });

    // Case 19: County party guest speaker page -> ignored, no party.
    const guestSpeaker = resolveHolderParty({
      office: officeCtx(),
      holder: holderCtx(),
      evidence: [evRow({ statementKind: 'party_page', partyRaw: 'Democratic' })],
      asOfDate: '2026-12-30',
      partisanByLaw: PARTISAN_BY_LAW,
    });
    expect(guestSpeaker.partyKey).toBeNull();
  });

  it('rule 10: two distinct official sources disagree -> conflict and neither shown', () => {
    const res = resolveHolderParty({
      office: officeCtx(),
      holder: holderCtx(),
      evidence: [
        evRow({ partyRaw: 'Democratic', sourceUrl: 'https://example.test/source-a' }),
        evRow({ partyRaw: 'Republican', sourceUrl: 'https://example.test/source-b' }),
      ],
      asOfDate: '2026-12-30',
      partisanByLaw: PARTISAN_BY_LAW,
    });
    expect(res).toMatchObject({
      status: 'conflict',
      partyKey: null,
      conflict: true,
      disagreeingParties: ['democratic', 'republican'],
    });
  });
});

describe('enforcePartisanByLawOnDerivedHolders', () => {
  const makeOffice = (
    slug: string,
    jurisdictionKey: string,
    officeTypeId: string,
    partisan: boolean | null,
  ): BOffice => ({
    source_key: slug,
    slug,
    jurisdiction_key: jurisdictionKey,
    district_key: jurisdictionKey,
    office_type_id: officeTypeId,
    title: slug,
    placeholder: false,
    seats: 1,
    body_size: 1,
    seats_up_next: null,
    vacant_seats_up_next: null,
    term_years: 4,
    term_limit_terms: null,
    partisan,
    party_selection: null,
    electorate: null,
    pay_kind: null,
    pay_amount_cents: null,
    pay_period: null,
    pay_annual_cents: null,
    pay_change_note: null,
    pay_max_cents: null,
    pay_max_period: null,
    pay_max_annual_cents: null,
    benefits: null,
    hours_per_week: null,
    full_time: null,
    meeting_times: null,
    fits_day_job: null,
    filing_fee_cents: null,
    signatures_required: null,
    where_to_file: null,
    eligibility: null,
    field_meta: {},
  });

  const makeHolder = (officeKey: string, personKey: string): BOfficeholder => ({
    source_key: `${officeKey}|${personKey}|`,
    office_key: officeKey,
    person_key: personKey,
    seat_label: null,
    since: '2025-01-01',
    until: null,
    term_end: '2029-01-01',
    seat_up_next: null,
    term_limited: null,
    not_running: null,
    cash_on_hand_cents: null,
    cash_as_of: null,
    cash_source_url: null,
    field_meta: {},
  });

  const makePerson = (sourceKey: string, party: string | null, quote?: string): BPerson =>
    ({
      source_key: sourceKey,
      slug: sourceKey,
      name: sourceKey,
      first_name: 'Alex',
      middle_name: null,
      last_name: 'Fixture',
      suffix: null,
      party,
      photo: null,
      website: null,
      roster_only: false,
      field_meta:
        party !== null
          ? {
              party: {
                source_url: SOURCE,
                quote: quote ?? `${sourceKey} (${party})`,
                confidence: 'low',
                checked_at: CHECKED,
              },
            }
          : {},
    }) as BPerson;

  const makePartyFact = (
    personKey: string,
    party: string,
    rule?: 'result_winner',
    quote?: string,
  ): DerivedFact => ({
    table: 'people',
    key: personKey,
    field: 'party',
    value: party,
    evidence: {
      kind: 'dataset',
      value: party,
      source_url: SOURCE,
      quote: quote ?? `${personKey} (${party})`,
      rule_citation: null,
      checked_at: CHECKED,
    },
    origin: 's10-derive',
    meta: {
      source_url: SOURCE,
      quote: quote ?? `${personKey} (${party})`,
      confidence: 'low',
      checked_at: CHECKED,
      ...(rule !== undefined ? { derived: { rule, inputs: ['r1'] } } : {}),
    },
  });

  it('strips stray parties on nonpartisan and unmarked offices while preserving partisan and official-appointment parties', () => {
    const offices = [
      makeOffice('or-columbia-commission', 'j:columbia', 'county-commission', false),
      makeOffice('or-marion-commission', 'j:marion', 'county-commission', true),
      makeOffice('or-baker-commission', 'j:baker', 'county-commission', null),
      makeOffice('or-clackamas-commission', 'j:clackamas', 'county-commission', null),
    ];
    const jurisdictions = new Map([
      ['j:columbia', { name: 'Columbia County', kind: 'county' }],
      ['j:marion', { name: 'Marion County', kind: 'county' }],
      ['j:baker', { name: 'Baker County', kind: 'county' }],
      ['j:clackamas', { name: 'Clackamas County', kind: 'county' }],
    ]);
    const holders = [
      makeHolder('or-columbia-commission', 'p:nonpartisan'),
      makeHolder('or-marion-commission', 'p:partisan'),
      makeHolder('or-baker-commission', 'p:unmarked'),
      makeHolder('or-clackamas-commission', 'p:appointed'),
    ];
    const people = [
      makePerson('p:nonpartisan', 'republican'),
      makePerson('p:partisan', 'republican'),
      makePerson('p:unmarked', 'democratic'),
      makePerson(
        'p:appointed',
        'democratic',
        'Official vacancy appointment order naming Democratic appointee',
      ),
    ];
    const partyFacts = [
      makePartyFact('p:nonpartisan', 'republican', 'result_winner'),
      makePartyFact('p:partisan', 'republican', 'result_winner'),
      makePartyFact('p:unmarked', 'democratic', 'result_winner'),
      makePartyFact(
        'p:appointed',
        'democratic',
        undefined,
        'Official vacancy appointment order naming Democratic appointee',
      ),
    ];

    const res = enforcePartisanByLawOnDerivedHolders({
      state: 'OR',
      today: '2026-12-30',
      offices,
      jurisdictions,
      holders,
      people,
      partyFacts,
      partyFusionLines: new Map([
        ['p:nonpartisan', ['republican', 'independent']],
        ['p:partisan', ['republican', 'independent']],
      ]),
      partisanByLaw: PARTISAN_BY_LAW,
    });

    expect(res.people.find((p) => p.source_key === 'p:nonpartisan')?.party).toBeNull();
    expect(res.people.find((p) => p.source_key === 'p:unmarked')?.party).toBeNull();
    expect(res.people.find((p) => p.source_key === 'p:partisan')?.party).toBe('republican');
    expect(res.people.find((p) => p.source_key === 'p:appointed')?.party).toBe('democratic');
    expect(res.partyFacts.map((f) => f.key)).toEqual(['p:partisan', 'p:appointed']);
    expect(res.partyFusionLines.has('p:nonpartisan')).toBe(false);
    expect(res.partyFusionLines.has('p:partisan')).toBe(true);
    expect(res.summary).toEqual({
      cleared_nonpartisan: 1,
      cleared_unmarked: 1,
      cleared_transitioned_nonpartisan: 0,
      cleared_disagreement: 0,
      preserved_partisan: 1,
      preserved_official_appointment: 1,
      total_cleared: 2,
    });
    expect(res.clearedHolders).toEqual([
      {
        personKey: 'p:nonpartisan',
        officeKeys: ['or-columbia-commission'],
        previousParty: 'republican',
        reason: 'nonpartisan',
      },
      {
        personKey: 'p:unmarked',
        officeKeys: ['or-baker-commission'],
        previousParty: 'democratic',
        reason: 'unmarked',
      },
    ]);
  });
});
