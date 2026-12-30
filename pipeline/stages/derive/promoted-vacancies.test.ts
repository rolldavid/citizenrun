import { BOfficeholderSchema, BResultSchema } from '@citizenrun/shared';
import type { BOffice, BOfficeholder, BPerson, BResult } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { holder, office, person, proof } from '../../bundle/testing/rows.ts';
import type { TermStartRule } from '../../templates/schema.ts';
import { deriveHolders } from './holders.ts';
import {
  VERIFIED_INCOMPATIBILITY_RULES,
  areGeographicallyCorroborated,
  detectPromotedVacancies,
  evaluateOfficeIncompatibility,
  matchPromotedPerson,
  parsePromotedName,
} from './promoted-vacancies.ts';
import type { IncumbentSeat, OfficeGeo, SeatedWinClaim } from './promoted-vacancies.ts';
import { applyWinnerHolds } from './winner-holds.ts';
import { result } from './zz-derive.fixtures.ts';

const CHECKED = '2026-12-01T00:00:00.000Z';
const JAN_4_RULE: TermStartRule = {
  month: 1,
  day: 4,
  nth_weekday: null,
  year_offset: 1,
};
const FIRST_MON_JAN: TermStartRule = {
  month: 1,
  day: null,
  nth_weekday: { n: 1, weekday: 'mon' },
  year_offset: 1,
};
const CONGRESS_RULE: TermStartRule = {
  month: 1,
  day: 3,
  nth_weekday: null,
  year_offset: 1,
};

function winResult(
  officeKey: string,
  electionDate: string,
  winners: readonly { name: string; party?: string | null; votes?: number }[],
  extra: Partial<BResult> = {},
): BResult {
  return result(officeKey, electionDate, {
    candidates: [
      ...winners.map((w, idx) => ({
        name: w.name,
        party: w.party ?? null,
        votes: w.votes ?? 1500 - idx * 50,
        winner: true,
      })),
      { name: 'Challenger Z. Runnerup', party: null, votes: 400, winner: false },
    ],
    source_url: `https://results.example.test/${officeKey}/${electionDate}`,
    checked_at: CHECKED,
    ...extra,
  });
}

describe('evaluateOfficeIncompatibility', () => {
  it('marks clear universal pairs and verified state/federal rules as incompatible with citations', () => {
    const council1 = office('oh-columbus-city-council-1', {
      office_type_id: 'city-council',
      jurisdiction_key: 'place:3918000',
    });
    const council2 = office('oh-columbus-city-council-2', {
      office_type_id: 'city-council',
      jurisdiction_key: 'place:3918000',
    });
    const mayor = office('oh-columbus-mayor', {
      office_type_id: 'mayor',
      jurisdiction_key: 'place:3918000',
    });
    const ohHouse = office('oh-state-house-10', { office_type_id: 'state-house' });
    const ohSenate = office('oh-state-senate-3', { office_type_id: 'state-senate' });
    const mnRep = office('mn-state-house-10a', { office_type_id: 'state-house' });
    const mnSen = office('mn-state-senate-10', { office_type_id: 'state-senate' });
    const mnGov = office('mn-governor', { office_type_id: 'governor' });
    const mnSheriff = office('mn-norman-county-sheriff', {
      office_type_id: 'sheriff',
      jurisdiction_key: 'county:27107',
    });
    const usHouse = office('mn-us-house-district-7', { office_type_id: 'us-house' });
    const usSenate = office('mn-us-senate-class-2', { office_type_id: 'us-senate' });
    const usVp = office('us-vice-president', {
      office_type_id: 'us-vice-president',
      jurisdiction_key: 'country:US',
    });

    // Clear universal pairs in any state:
    expect(evaluateOfficeIncompatibility(council1, council2, 'OH')).toMatchObject({
      incompatible: true,
      citation: expect.stringContaining('same board'),
    });
    expect(evaluateOfficeIncompatibility(council1, mayor, 'OH')).toMatchObject({
      incompatible: true,
      citation: expect.stringContaining('same city'),
    });
    expect(evaluateOfficeIncompatibility(ohHouse, ohSenate, 'OH')).toMatchObject({
      incompatible: true,
      citation: expect.stringContaining('same legislature'),
    });
    expect(evaluateOfficeIncompatibility(usHouse, usSenate, 'MN')).toMatchObject({
      incompatible: true,
      citation: expect.stringContaining('U.S. Const.'),
    });
    // U.S. Const. art. I, § 6, cl. 2 applies to federal offices under the United States:
    expect(evaluateOfficeIncompatibility(usHouse, usVp, 'MN')).toMatchObject({
      incompatible: true,
      citation: 'U.S. Const. art. I, § 6, cl. 2',
      sourceUrl: expect.stringContaining('constitution.congress.gov'),
    });

    // Verified state constitutional rule (MN art. IV, § 5) with link and quote:
    expect(evaluateOfficeIncompatibility(mnRep, usHouse, 'MN')).toMatchObject({
      incompatible: true,
      citation: 'Minn. Const. art. IV, § 5',
      sourceUrl: 'https://www.revisor.mn.gov/constitution/',
    });
    expect(evaluateOfficeIncompatibility(mnSen, mnGov, 'MN')).toMatchObject({
      incompatible: true,
      citation: 'Minn. Const. art. IV, § 5',
    });
    expect(evaluateOfficeIncompatibility(mnRep, mnSheriff, 'MN')).toMatchObject({
      incompatible: true,
      citation: 'Minn. Const. art. IV, § 5',
    });

    // Every verified rule in the table carries an official link and quote.
    for (const rule of VERIFIED_INCOMPATIBILITY_RULES) {
      expect(rule.sourceUrl.startsWith('https://')).toBe(true);
      expect(rule.quote.length).toBeGreaterThan(20);
    }
  });

  it('keeps both seats and requests review for unverified pairs including MA/ME/NH select board + moderator, county + city, and state/local + Congress', () => {
    const maSelect = office('ma-amherst-select-board', {
      office_type_id: 'township-board',
      jurisdiction_key: 'township:25015',
    });
    const maModerator = office('ma-amherst-town-moderator', {
      office_type_id: 'township-officer',
      jurisdiction_key: 'township:25015',
    });
    const meSelect = office('me-camden-select-board', {
      office_type_id: 'township-board',
      jurisdiction_key: 'township:23013',
    });
    const meModerator = office('me-camden-town-moderator', {
      office_type_id: 'township-officer',
      jurisdiction_key: 'township:23013',
    });
    const nhSelect = office('nh-exeter-select-board', {
      office_type_id: 'township-board',
      jurisdiction_key: 'township:33015',
    });
    const nhModerator = office('nh-exeter-town-moderator', {
      office_type_id: 'township-officer',
      jurisdiction_key: 'township:33015',
    });
    const txCouncil = office('tx-austin-city-council-1', {
      office_type_id: 'city-council',
      jurisdiction_key: 'place:4805000',
    });
    const txCounty = office('tx-travis-county-commissioner-1', {
      office_type_id: 'county-commission',
      jurisdiction_key: 'county:48453',
    });
    const txHouse = office('tx-state-house-49', { office_type_id: 'state-house' });
    const txUsHouse = office('tx-us-house-37', { office_type_id: 'us-house' });
    const wiCouncil = office('wi-madison-city-council-1', {
      office_type_id: 'city-council',
      jurisdiction_key: 'place:5548000',
    });
    const partyPost = office('mn-ada-precinct-committee', {
      office_type_id: 'party-precinct-committee',
      jurisdiction_key: 'place:2700298',
    });

    // Same office and nonpublic posts are neither incompatible nor review-flagged.
    expect(evaluateOfficeIncompatibility(wiCouncil, wiCouncil, 'WI')).toEqual({
      incompatible: false,
      review: false,
      reason: 'same_office',
    });
    expect(evaluateOfficeIncompatibility(wiCouncil, partyPost, 'WI')).toEqual({
      incompatible: false,
      review: false,
      reason: 'nonpublic_or_party_office',
    });

    // Select board + town moderator in MA/ME/NH must NOT end the select board seat.
    expect(evaluateOfficeIncompatibility(maSelect, maModerator, 'MA')).toEqual({
      incompatible: false,
      review: true,
      reason: 'unverified_pair_review',
    });
    expect(evaluateOfficeIncompatibility(meSelect, meModerator, 'ME')).toEqual({
      incompatible: false,
      review: true,
      reason: 'unverified_pair_review',
    });
    expect(evaluateOfficeIncompatibility(nhSelect, nhModerator, 'NH')).toEqual({
      incompatible: false,
      review: true,
      reason: 'unverified_pair_review',
    });

    // County + city, legislator + city, and state/local + Congress without a verified state
    // statute must NOT vacate and must NOT mis-cite U.S. Const. art. I, § 6, cl. 2.
    expect(evaluateOfficeIncompatibility(txCouncil, txCounty, 'TX')).toEqual({
      incompatible: false,
      review: true,
      reason: 'unverified_pair_review',
    });
    expect(evaluateOfficeIncompatibility(txHouse, txCouncil, 'TX')).toEqual({
      incompatible: false,
      review: true,
      reason: 'unverified_pair_review',
    });
    expect(evaluateOfficeIncompatibility(txHouse, txUsHouse, 'TX')).toEqual({
      incompatible: false,
      review: true,
      reason: 'unverified_pair_review',
    });
    expect(evaluateOfficeIncompatibility(txCouncil, txUsHouse, 'TX')).toEqual({
      incompatible: false,
      review: true,
      reason: 'unverified_pair_review',
    });
  });
});

describe('strict person identity and geographic corroboration guards', () => {
  it('rejects middle-initial, suffix, and party conflicts', () => {
    const baseA = {
      personKey: 'result:a:john smith',
      ...parsePromotedName('John A. Smith'),
      party: 'democratic' as string | null,
    };
    const midConflict = {
      personKey: 'result:b:john smith',
      ...parsePromotedName('John B. Smith'),
      party: 'democratic' as string | null,
    };
    const suffixA = {
      personKey: 'result:a:john smith',
      ...parsePromotedName('John Smith Jr.'),
      party: null,
    };
    const suffixB = {
      personKey: 'result:b:john smith',
      ...parsePromotedName('John Smith Sr.'),
      party: null,
    };
    const partyConflict = {
      personKey: 'result:b:john smith',
      ...parsePromotedName('John A. Smith'),
      party: 'republican' as string | null,
    };
    const exactOk = {
      personKey: 'result:b:john smith',
      ...parsePromotedName('John Alan Smith'),
      party: null,
    };

    expect(matchPromotedPerson(baseA, midConflict)).toBeNull();
    expect(matchPromotedPerson(suffixA, suffixB)).toBeNull();
    expect(matchPromotedPerson(baseA, partyConflict)).toBeNull();
    expect(matchPromotedPerson(baseA, exactOk)).toBe('strict_name');
  });

  it('rejects namesakes across different cities or counties even within the same county or state', () => {
    const cityACouncil = office('mn-minneapolis-council-1', {
      office_type_id: 'city-council',
      jurisdiction_key: 'place:2743000',
    });
    const cityBMayor = office('mn-bloomington-mayor', {
      office_type_id: 'mayor',
      jurisdiction_key: 'place:2706616',
    });
    const geoA: OfficeGeo = {
      state: 'MN',
      jurisdictionKey: 'place:2743000',
      countyGeoid: '27053',
      parentJurisdictionKey: 'county:27053',
    };
    const geoB: OfficeGeo = {
      state: 'MN',
      jurisdictionKey: 'place:2706616',
      countyGeoid: '27053',
      parentJurisdictionKey: 'county:27053',
    };
    // Even in the same county (27053), two different cities must NEVER corroborate a namesake!
    expect(areGeographicallyCorroborated(cityACouncil, geoA, cityBMayor, geoB, 'strict_name')).toBe(
      false,
    );

    // State rep in Ramsey County (27123) vs county sheriff in Hennepin County (27053) -> false!
    const stateRep = office('mn-state-house-64a', { office_type_id: 'state-house' });
    const sheriff = office('mn-hennepin-sheriff', {
      office_type_id: 'sheriff',
      jurisdiction_key: 'county:27053',
    });
    expect(
      areGeographicallyCorroborated(
        stateRep,
        { state: 'MN', jurisdictionKey: 'state:MN', countyGeoid: '27123' },
        sheriff,
        { state: 'MN', jurisdictionKey: 'county:27053', countyGeoid: '27053' },
        'strict_name',
      ),
    ).toBe(false);

    // State rep in Hennepin County (27053) vs county sheriff in Hennepin County (27053) -> true!
    expect(
      areGeographicallyCorroborated(
        stateRep,
        { state: 'MN', jurisdictionKey: 'state:MN', countyGeoid: '27053' },
        sheriff,
        { state: 'MN', jurisdictionKey: 'county:27053', countyGeoid: '27053' },
        'strict_name',
      ),
    ).toBe(true);
  });
});

describe('deriveHolders open-old-seat on incompatible office win', () => {
  it('opens a derived council seat ONLY on/after the statutory start date when the member wins mayor', () => {
    const cityKey = 'place:2700298';
    const ward1 = office('mn-ada-city-council-ward-1', {
      title: 'Ada City Council Ward 1',
      office_type_id: 'city-council',
      jurisdiction_key: cityKey,
      seats: 1,
      term_years: 4,
    });
    const atLarge = office('mn-ada-city-council-at-large', {
      title: 'Ada City Council At-Large',
      office_type_id: 'city-council',
      jurisdiction_key: cityKey,
      seats: 4,
      term_years: 4,
    });
    const mayor = office('mn-ada-mayor', {
      title: 'Mayor of Ada',
      office_type_id: 'mayor',
      jurisdiction_key: cityKey,
      seats: 1,
      term_years: 2,
    });
    const otherCityMayor = office('mn-albany-mayor', {
      title: 'Mayor of Albany',
      office_type_id: 'mayor',
      jurisdiction_key: 'place:2700712',
      seats: 1,
      term_years: 2,
    });
    const otherCityCouncil = office('mn-albany-city-council', {
      title: 'Albany City Council',
      office_type_id: 'city-council',
      jurisdiction_key: 'place:2700712',
      seats: 1,
      term_years: 4,
    });

    const offices: BOffice[] = [ward1, atLarge, mayor, otherCityMayor, otherCityCouncil];
    const termStarts = new Map<string, TermStartRule>(offices.map((o) => [o.slug, FIRST_MON_JAN]));
    const results: BResult[] = [
      winResult(ward1.slug, '2024-11-05', [{ name: 'Jordan Lee' }]),
      winResult(atLarge.slug, '2024-11-05', [{ name: 'Alex Morgan' }, { name: 'Taylor Quinn' }]),
      winResult(atLarge.slug, '2026-11-03', [{ name: 'Casey Brooks' }, { name: 'Riley Diaz' }]),
      // Jordan Lee (Ward 1) wins Ada Mayor; Alex Morgan stays on Ada council; namesake Taylor Quinn
      // wins Albany Mayor (different city!).
      winResult(mayor.slug, '2026-11-03', [{ name: 'Jordan Lee' }]),
      winResult(otherCityCouncil.slug, '2024-11-05', [{ name: 'Devon Patel' }]),
      winResult(otherCityMayor.slug, '2026-11-03', [{ name: 'Taylor Quinn' }]),
    ];

    const runOn = (today: string) =>
      deriveHolders({
        today,
        state: 'MN',
        offices,
        termStarts,
        results,
        resultsCheckedAt: CHECKED,
        datasetOf: () => 'mn-results',
        holders: [],
        people: new Map(),
      });

    // Pre-start-date (Jan 3, 2027 — day before first Monday of Jan 2027, which is Jan 4):
    // Jordan Lee MUST stay seated in Ward 1; Mayor is still in elects.
    const beforeStart = runOn('2027-01-03');
    expect(
      beforeStart.officeholders.filter((h) => h.office_key === ward1.slug).map((h) => h.person_key),
    ).toEqual([`result:${ward1.slug}:jordan lee`]);
    expect(beforeStart.officeholders.some((h) => h.office_key === mayor.slug)).toBe(false);
    expect(beforeStart.elects.some((e) => e.office_key === mayor.slug)).toBe(true);
    expect(beforeStart.promotedVacancies).toEqual([
      expect.objectContaining({
        status: 'pending',
        oldOfficeKey: ward1.slug,
        newOfficeKey: mayor.slug,
        effectiveDate: '2027-01-04',
      }),
    ]);
    expect(beforeStart.counts['promoted_pending_start']).toBe(1);
    expect(beforeStart.counts['promoted_old_seat_opened'] ?? 0).toBe(0);

    // On start date (Jan 4, 2027):
    // Jordan Lee is seated as Ada Mayor, Ward 1 is OPEN (no old holder), and Ada at-large
    // Taylor Quinn stays seated because the Albany Mayor winner is a namesake in a different city!
    const onStart = runOn('2027-01-04');
    expect(onStart.officeholders.filter((h) => h.office_key === ward1.slug)).toEqual([]);
    expect(
      onStart.officeholders.filter((h) => h.office_key === mayor.slug).map((h) => h.person_key),
    ).toEqual([`result:${mayor.slug}:jordan lee`]);
    expect(
      onStart.officeholders
        .filter((h) => h.office_key === atLarge.slug)
        .map((h) => h.person_key)
        .sort(),
    ).toEqual([
      `result:${atLarge.slug}:alex morgan`,
      `result:${atLarge.slug}:casey brooks`,
      `result:${atLarge.slug}:riley diaz`,
      `result:${atLarge.slug}:taylor quinn`,
    ]);
    expect(onStart.promotedVacancies).toEqual([
      expect.objectContaining({
        status: 'vacated',
        oldOfficeKey: ward1.slug,
        newOfficeKey: mayor.slug,
        effectiveDate: '2027-01-04',
        ruleCitation: expect.stringContaining('same city'),
        sourceUrl: `https://results.example.test/${mayor.slug}/2026-11-03`,
      }),
    ]);
    expect(onStart.counts['promoted_old_seat_opened']).toBe(1);
  });

  it('opens only the promoted member on an at-large council and prevents false derived_over_seats when the extra seat was filled', () => {
    const cityKey = 'place:2745844';
    const council = office('mn-new-richland-city-council', {
      title: 'New Richland City Council',
      office_type_id: 'city-council',
      jurisdiction_key: cityKey,
      seats: 4,
      term_years: 4,
    });
    const mayor = office('mn-new-richland-mayor', {
      title: 'Mayor of New Richland',
      office_type_id: 'mayor',
      jurisdiction_key: cityKey,
      seats: 1,
      term_years: 2,
    });
    const termStarts = new Map<string, TermStartRule>([
      [council.slug, FIRST_MON_JAN],
      [mayor.slug, FIRST_MON_JAN],
    ]);
    // 2024 filled 2 seats (including Pat Promo); 2026 filled 3 seats (2 regular + Pat's vacated
    // seat). Without removing Pat Promo first, 5 > 4 would trip derived_over_seats.
    const out = deriveHolders({
      today: '2027-01-04',
      state: 'MN',
      offices: [council, mayor],
      termStarts,
      results: [
        winResult(council.slug, '2024-11-05', [{ name: 'Pat Promo' }, { name: 'Sam Stayer' }]),
        winResult(council.slug, '2026-11-03', [
          { name: 'Chris One' },
          { name: 'Dana Two' },
          { name: 'Morgan Three' },
        ]),
        winResult(mayor.slug, '2026-11-03', [{ name: 'Pat Promo' }]),
      ],
      resultsCheckedAt: CHECKED,
      datasetOf: () => 'mn-results',
      holders: [],
      people: new Map(),
    });

    expect(out.counts['derived_over_seats'] ?? 0).toBe(0);
    expect(out.counts['promoted_old_seat_opened']).toBe(1);
    expect(
      out.officeholders
        .filter((h) => h.office_key === council.slug)
        .map((h) => h.person_key)
        .sort(),
    ).toEqual([
      `result:${council.slug}:chris one`,
      `result:${council.slug}:dana two`,
      `result:${council.slug}:morgan three`,
      `result:${council.slug}:sam stayer`,
    ]);
    expect(out.officeholders.filter((h) => h.office_key === mayor.slug)).toHaveLength(1);
  });

  it('opens a sourced state senator seat when elected governor and a state rep seat when elected to Congress or county office', () => {
    const stateSen = office('mn-state-senate-district-12', {
      title: 'Minnesota State Senate District 12',
      office_type_id: 'state-senate',
      jurisdiction_key: 'state:MN',
      term_years: 4,
    });
    const governor = office('mn-governor', {
      title: 'Governor of Minnesota',
      office_type_id: 'governor',
      jurisdiction_key: 'state:MN',
      term_years: 4,
    });
    const stateRepA = office('mn-state-house-district-30a', {
      title: 'Minnesota House District 30A',
      office_type_id: 'state-house',
      jurisdiction_key: 'state:MN',
      term_years: 2,
    });
    const usHouse = office('mn-us-house-district-6', {
      title: 'U.S. House Minnesota District 6',
      office_type_id: 'us-house',
      jurisdiction_key: 'state:MN',
      term_years: 2,
    });
    const stateRepB = office('mn-state-house-district-45a', {
      title: 'Minnesota House District 45A',
      office_type_id: 'state-house',
      jurisdiction_key: 'state:MN',
      term_years: 2,
    });
    const countySheriff = office('mn-hennepin-county-sheriff', {
      title: 'Hennepin County Sheriff',
      office_type_id: 'sheriff',
      jurisdiction_key: 'county:27053',
      term_years: 4,
    });
    const stateRepOtherCounty = office('mn-state-house-district-65a', {
      title: 'Minnesota House District 65A',
      office_type_id: 'state-house',
      jurisdiction_key: 'state:MN',
      term_years: 2,
    });

    const people = new Map<string, BPerson>([
      [
        'openstates:ocd-person/sen-1',
        person('openstates:ocd-person/sen-1', {
          name: 'Elena Vance',
          first_name: 'Elena',
          last_name: 'Vance',
          party: 'democratic',
        }),
      ],
      [
        'openstates:ocd-person/rep-a',
        person('openstates:ocd-person/rep-a', {
          name: 'Marcus Cole',
          first_name: 'Marcus',
          last_name: 'Cole',
          party: 'republican',
        }),
      ],
      [
        'bioguide:C001999',
        person('bioguide:C001999', {
          name: 'Marcus Cole',
          first_name: 'Marcus',
          last_name: 'Cole',
          party: 'republican',
        }),
      ],
      [
        'openstates:ocd-person/rep-b',
        person('openstates:ocd-person/rep-b', {
          name: 'Hannah Park',
          first_name: 'Hannah',
          last_name: 'Park',
          party: 'democratic',
        }),
      ],
      [
        'openstates:ocd-person/rep-other',
        person('openstates:ocd-person/rep-other', {
          name: 'Hannah Park',
          first_name: 'Hannah',
          last_name: 'Park',
          party: 'democratic',
        }),
      ],
    ]);

    const sourced: BOfficeholder[] = [
      holder(stateSen.slug, 'openstates:ocd-person/sen-1', {
        since: '2025-01-07',
        term_end: '2029-01-02',
        field_meta: { person: proof() },
      }),
      holder(stateRepA.slug, 'openstates:ocd-person/rep-a', {
        since: '2025-01-07',
        field_meta: { person: proof() },
      }),
      // Congress roster already updated on Jan 3 for Marcus Cole!
      holder(usHouse.slug, 'bioguide:C001999', {
        since: '2027-01-03',
        field_meta: { person: proof({ checked_at: '2027-01-03T18:00:00.000Z' }) },
      }),
      holder(stateRepB.slug, 'openstates:ocd-person/rep-b', {
        since: '2025-01-07',
        field_meta: { person: proof() },
      }),
      holder(stateRepOtherCounty.slug, 'openstates:ocd-person/rep-other', {
        since: '2025-01-07',
        field_meta: { person: proof() },
      }),
    ];

    const officeGeo = new Map<string, OfficeGeo>([
      [stateSen.slug, { state: 'MN', jurisdictionKey: 'state:MN' }],
      [governor.slug, { state: 'MN', jurisdictionKey: 'state:MN' }],
      [stateRepA.slug, { state: 'MN', jurisdictionKey: 'state:MN', countyGeoid: '27171' }],
      [usHouse.slug, { state: 'MN', jurisdictionKey: 'state:MN' }],
      [stateRepB.slug, { state: 'MN', jurisdictionKey: 'state:MN', countyGeoid: '27053' }],
      [countySheriff.slug, { state: 'MN', jurisdictionKey: 'county:27053', countyGeoid: '27053' }],
      [
        stateRepOtherCounty.slug,
        { state: 'MN', jurisdictionKey: 'state:MN', countyGeoid: '27123' },
      ],
    ]);

    const termStarts = new Map<string, TermStartRule>([
      [governor.slug, JAN_4_RULE],
      [usHouse.slug, CONGRESS_RULE],
      [countySheriff.slug, JAN_4_RULE],
    ]);

    const results: BResult[] = [
      winResult(governor.slug, '2026-11-03', [{ name: 'Elena Vance', party: 'democratic' }]),
      winResult(usHouse.slug, '2026-11-03', [{ name: 'Marcus Cole', party: 'republican' }]),
      winResult(countySheriff.slug, '2026-11-03', [{ name: 'Hannah Park' }]),
    ];

    // On Jan 3, 2027: Congress has started (Jan 3), Governor & Sheriff have NOT started yet (Jan 4).
    const jan3 = deriveHolders({
      today: '2027-01-03',
      state: 'MN',
      offices: [
        stateSen,
        governor,
        stateRepA,
        usHouse,
        stateRepB,
        countySheriff,
        stateRepOtherCounty,
      ],
      termStarts,
      results,
      resultsCheckedAt: CHECKED,
      datasetOf: () => 'mn-results',
      holders: sourced,
      people,
      officeGeo,
    });
    expect(jan3.untilFacts.map((f) => [f.key, f.field, f.value])).toEqual([
      [`${stateRepA.slug}|openstates:ocd-person/rep-a|`, 'until', '2027-01-03'],
    ]);
    expect(jan3.counts['promoted_old_seat_opened']).toBe(1);
    expect(jan3.counts['promoted_pending_start']).toBe(2);

    // On Jan 4, 2027: Senator -> Governor, Rep A -> Congress, and Hennepin Rep B -> Hennepin Sheriff
    // all open; Ramsey County namesake Rep (`stateRepOtherCounty`) stays UNTOUCHED!
    const jan4 = deriveHolders({
      today: '2027-01-04',
      state: 'MN',
      offices: [
        stateSen,
        governor,
        stateRepA,
        usHouse,
        stateRepB,
        countySheriff,
        stateRepOtherCounty,
      ],
      termStarts,
      results,
      resultsCheckedAt: CHECKED,
      datasetOf: () => 'mn-results',
      holders: sourced,
      people,
      officeGeo,
    });
    expect(jan4.untilFacts.map((f) => [f.key, f.field, f.value])).toEqual([
      [`${stateRepA.slug}|openstates:ocd-person/rep-a|`, 'until', '2027-01-03'],
      [`${stateRepB.slug}|openstates:ocd-person/rep-b|`, 'until', '2027-01-04'],
      [`${stateSen.slug}|openstates:ocd-person/sen-1|`, 'until', '2027-01-04'],
    ]);
    expect(jan4.untilFacts.some((f) => f.key.startsWith(stateRepOtherCounty.slug))).toBe(false);
    // Verify clear provenance, legal citation, and derived inputs on the facts.
    const senFact = jan4.untilFacts.find((f) => f.key.startsWith(stateSen.slug));
    expect(senFact?.meta.rule_citation).toContain('Minn. Const. art. IV, § 5');
    expect(senFact?.meta.quote).toContain('Governor of Minnesota');
    expect(senFact?.meta.source_url).toBe(
      `https://results.example.test/${governor.slug}/2026-11-03`,
    );
    expect(senFact?.meta.derived).toEqual({
      rule: 'result_winner',
      inputs: [
        `${governor.slug}|2026-11-03|general|`,
        `${stateSen.slug}|openstates:ocd-person/sen-1|`,
      ],
    });
  });

  it('respects compatible dual offices, same-office re-election, winner holds, and unknown-start holds', () => {
    const wiCouncil = office('wi-madison-city-council-district-1', {
      title: 'Madison City Council District 1',
      office_type_id: 'city-council',
      jurisdiction_key: 'place:5548000',
      term_years: 2,
    });
    const wiCounty = office('wi-dane-county-board-district-1', {
      title: 'Dane County Board District 1',
      office_type_id: 'county-commission',
      jurisdiction_key: 'county:55025',
      term_years: 2,
    });
    const wiMayor = office('wi-madison-mayor', {
      title: 'Mayor of Madison',
      office_type_id: 'mayor',
      jurisdiction_key: 'place:5548000',
      term_years: 4,
    });
    const wiUnknownStartOfficer = office('wi-madison-city-clerk', {
      title: 'Madison City Clerk',
      office_type_id: 'city-officer',
      jurisdiction_key: 'place:5548000',
      term_years: 4,
    });

    const officeGeo = new Map<string, OfficeGeo>([
      [
        wiCouncil.slug,
        {
          state: 'WI',
          jurisdictionKey: 'place:5548000',
          countyGeoid: '55025',
          parentJurisdictionKey: 'county:55025',
        },
      ],
      [wiCounty.slug, { state: 'WI', jurisdictionKey: 'county:55025', countyGeoid: '55025' }],
      [
        wiMayor.slug,
        {
          state: 'WI',
          jurisdictionKey: 'place:5548000',
          countyGeoid: '55025',
          parentJurisdictionKey: 'county:55025',
        },
      ],
      [
        wiUnknownStartOfficer.slug,
        {
          state: 'WI',
          jurisdictionKey: 'place:5548000',
          countyGeoid: '55025',
          parentJurisdictionKey: 'county:55025',
        },
      ],
    ]);

    // 1. County + city dual office in WI (city council + county board) -> neither vacated, review emitted.
    const compatible = deriveHolders({
      today: '2027-05-01',
      state: 'WI',
      offices: [wiCouncil, wiCounty],
      termStarts: new Map([
        [wiCouncil.slug, JAN_4_RULE],
        [wiCounty.slug, JAN_4_RULE],
      ]),
      results: [
        winResult(wiCouncil.slug, '2025-04-01', [{ name: 'Nora Dual' }]),
        winResult(wiCounty.slug, '2026-11-03', [{ name: 'Nora Dual' }]),
      ],
      resultsCheckedAt: CHECKED,
      datasetOf: () => 'wi-results',
      holders: [],
      people: new Map(),
      officeGeo,
    });
    expect(compatible.officeholders.map((h) => h.office_key).sort()).toEqual([
      wiCounty.slug,
      wiCouncil.slug,
    ]);
    expect(compatible.counts['promoted_review_needed']).toBe(1);
    expect(compatible.promotedReview).toEqual([
      expect.objectContaining({
        oldOfficeKey: wiCouncil.slug,
        newOfficeKey: wiCounty.slug,
        reason: 'unverified_pair_review',
      }),
    ]);
    expect(compatible.counts['promoted_old_seat_opened'] ?? 0).toBe(0);

    // 2. Same-office re-election -> stays seated cleanly.
    const reelected = deriveHolders({
      today: '2027-05-01',
      state: 'WI',
      offices: [wiCouncil],
      termStarts: new Map([[wiCouncil.slug, JAN_4_RULE]]),
      results: [
        winResult(wiCouncil.slug, '2024-11-05', [{ name: 'Nora Dual' }]),
        winResult(wiCouncil.slug, '2026-11-03', [{ name: 'Nora Dual' }]),
      ],
      resultsCheckedAt: CHECKED,
      datasetOf: () => 'wi-results',
      holders: [],
      people: new Map(),
      officeGeo,
    });
    expect(reelected.officeholders).toHaveLength(1);
    expect(reelected.counts['promoted_old_seat_opened'] ?? 0).toBe(0);

    // 3. Winner-hold guard: declined Mayor winner must NEVER vacate their council seat.
    const heldResults = applyWinnerHolds({
      state: 'WI',
      offices: [wiCouncil, wiMayor],
      results: [
        winResult(wiCouncil.slug, '2025-04-01', [{ name: 'Nora Dual' }]),
        winResult(wiMayor.slug, '2026-11-03', [{ name: 'Nora Dual' }]),
      ],
      holds: [
        {
          id: 'wi-declined-mayor',
          state: 'WI',
          office_slug: wiMayor.slug,
          election_date: '2026-11-03',
          winner_name: 'Nora Dual',
          reason: 'declined',
          source_url: 'https://example.test/declined',
          quote: 'Nora Dual declined to take office as Mayor.',
          verified_on: '2027-01-02',
          next_look: '2027-06-01',
          notes: null,
        },
      ],
    });
    const afterHold = deriveHolders({
      today: '2027-05-01',
      state: 'WI',
      offices: [wiCouncil, wiMayor],
      termStarts: new Map([
        [wiCouncil.slug, JAN_4_RULE],
        [wiMayor.slug, JAN_4_RULE],
      ]),
      results: heldResults.results,
      resultsCheckedAt: CHECKED,
      datasetOf: () => 'wi-results',
      holders: [],
      people: new Map(),
      officeGeo,
    });
    expect(afterHold.officeholders.map((h) => h.office_key)).toEqual([wiCouncil.slug]);
    expect(afterHold.counts['promoted_old_seat_opened'] ?? 0).toBe(0);

    // 4. Unknown-start Office B (no cited term-start rule) must NEVER vacate Office A.
    const unknownStart = deriveHolders({
      today: '2027-05-01',
      state: 'WI',
      offices: [wiCouncil, wiUnknownStartOfficer],
      termStarts: new Map([[wiCouncil.slug, JAN_4_RULE]]),
      results: [
        winResult(wiCouncil.slug, '2025-04-01', [{ name: 'Nora Dual' }]),
        winResult(wiUnknownStartOfficer.slug, '2026-11-03', [{ name: 'Nora Dual' }]),
      ],
      resultsCheckedAt: CHECKED,
      datasetOf: () => 'wi-results',
      holders: [],
      people: new Map(),
      officeGeo,
    });
    expect(unknownStart.officeholders.map((h) => h.office_key).sort()).toEqual([
      wiUnknownStartOfficer.slug,
      wiCouncil.slug,
    ]);
    expect(unknownStart.counts['promoted_old_seat_opened'] ?? 0).toBe(0);
  });

  it('skips ambiguous name-only matches when multiple distinct incumbents match one win', () => {
    const rep1 = office('mn-state-house-1a', {
      title: 'MN House 1A',
      office_type_id: 'state-house',
    });
    const rep2 = office('mn-state-house-2a', {
      title: 'MN House 2A',
      office_type_id: 'state-house',
    });
    const gov = office('mn-governor', { title: 'MN Governor', office_type_id: 'governor' });
    const parsed = parsePromotedName('Chris Taylor');
    const out = detectPromotedVacancies({
      today: '2027-01-05',
      state: 'MN',
      offices: [rep1, rep2, gov],
      incumbents: [
        {
          source: 'sourced',
          holderKey: `${rep1.slug}|openstates:p1|`,
          officeKey: rep1.slug,
          personKey: 'openstates:p1',
          name: 'Chris Taylor',
          ...parsed,
          party: null,
          since: '2025-01-07',
          electionDate: null,
          checkedAt: CHECKED,
          inBaseline: false,
          hasPriorOfficeElectionWin: false,
          resultKey: null,
          sourceUrl: null,
        },
        {
          source: 'sourced',
          holderKey: `${rep2.slug}|openstates:p2|`,
          officeKey: rep2.slug,
          personKey: 'openstates:p2',
          name: 'Chris Taylor',
          ...parsed,
          party: null,
          since: '2025-01-07',
          electionDate: null,
          checkedAt: CHECKED,
          inBaseline: false,
          hasPriorOfficeElectionWin: false,
          resultKey: null,
          sourceUrl: null,
        },
      ],
      wins: [
        {
          officeKey: gov.slug,
          personKey: `result:${gov.slug}:chris taylor`,
          name: 'Chris Taylor',
          ...parsed,
          party: null,
          electionDate: '2026-11-03',
          startDate: '2027-01-04',
          startBasis: 'cited_term_start',
          status: 'seated',
          resultKey: `${gov.slug}|2026-11-03|general|`,
          sourceUrl: 'https://results.example.test/mn-gov',
          quote: 'Chris Taylor 1200000',
          checkedAt: CHECKED,
        },
      ],
    });
    expect(out.untilFacts).toEqual([]);
    expect(out.counts['promoted_ambiguous_skipped']).toBe(2);
    expect(BOfficeholderSchema.safeParse(holder(rep1.slug, 'openstates:p1')).success).toBe(true);
  });

  it('opens a council seat when the member wins state senate in the same county, and handles canonical person_key sourced moves', () => {
    const blaineWard1 = office('mn-blaine-city-council-ward-1', {
      title: 'Blaine City Council Ward 1',
      office_type_id: 'city-council',
      jurisdiction_key: 'place:2706382',
      seats: 1,
      term_years: 4,
    });
    const duluthCouncil = office('mn-duluth-city-council-ward-1', {
      title: 'Duluth City Council Ward 1',
      office_type_id: 'city-council',
      jurisdiction_key: 'place:2717000',
      seats: 1,
      term_years: 4,
    });
    const sen32 = office('mn-state-senate-district-32', {
      title: 'Minnesota State Senate District 32',
      office_type_id: 'state-senate',
      jurisdiction_key: 'state:MN',
      seats: 1,
      term_years: 4,
    });
    const sen10 = office('mn-state-senate-district-10', {
      title: 'Minnesota State Senate District 10',
      office_type_id: 'state-senate',
      jurisdiction_key: 'state:MN',
      seats: 1,
      term_years: 4,
    });
    const gov = office('mn-governor', {
      title: 'Governor of Minnesota',
      office_type_id: 'governor',
      jurisdiction_key: 'state:MN',
      seats: 1,
      term_years: 4,
    });
    const samePersonKey = 'openstates:ocd-person/canonical-gov';
    const people = new Map<string, BPerson>([
      [
        samePersonKey,
        person(samePersonKey, {
          name: 'Robin Sato',
          first_name: 'Robin',
          last_name: 'Sato',
          party: 'democratic',
        }),
      ],
    ]);
    const sourced: BOfficeholder[] = [
      holder(sen10.slug, samePersonKey, {
        since: '2025-01-07',
        term_end: '2029-01-02',
        field_meta: { person: proof() },
      }),
      holder(gov.slug, samePersonKey, {
        since: '2027-01-04',
        field_meta: { person: proof({ checked_at: '2027-01-04T18:00:00.000Z' }) },
      }),
    ];
    const officeGeo = new Map<string, OfficeGeo>([
      [
        blaineWard1.slug,
        {
          state: 'MN',
          jurisdictionKey: 'place:2706382',
          countyGeoid: '27003',
          parentJurisdictionKey: 'county:27003',
        },
      ],
      [
        duluthCouncil.slug,
        {
          state: 'MN',
          jurisdictionKey: 'place:2717000',
          countyGeoid: '27137',
          parentJurisdictionKey: 'county:27137',
        },
      ],
      [sen32.slug, { state: 'MN', jurisdictionKey: 'state:MN', countyGeoid: '27003' }],
      [sen10.slug, { state: 'MN', jurisdictionKey: 'state:MN' }],
      [gov.slug, { state: 'MN', jurisdictionKey: 'state:MN' }],
    ]);

    const out = deriveHolders({
      today: '2027-01-05',
      state: 'MN',
      offices: [blaineWard1, duluthCouncil, sen32, sen10, gov],
      termStarts: new Map([
        [blaineWard1.slug, FIRST_MON_JAN],
        [duluthCouncil.slug, FIRST_MON_JAN],
        [sen32.slug, JAN_4_RULE],
      ]),
      results: [
        winResult(blaineWard1.slug, '2024-11-05', [{ name: 'Jamie Novak' }]),
        // Namesake in St. Louis County (27137) must NOT be vacated by Anoka County (27003) senate win.
        winResult(duluthCouncil.slug, '2024-11-05', [{ name: 'Jamie Novak' }]),
        winResult(sen32.slug, '2026-11-03', [{ name: 'Jamie Novak', party: 'democratic' }]),
      ],
      resultsCheckedAt: CHECKED,
      datasetOf: () => 'mn-results',
      holders: sourced,
      people,
      officeGeo,
    });

    // Blaine Ward 1 is opened; Duluth namesake stays seated; Senate District 32 is seated.
    expect(out.officeholders.map((h) => h.office_key).sort()).toEqual([
      duluthCouncil.slug,
      sen32.slug,
    ]);
    // Canonical person_key sourced move (State Senate -> Governor) opens old Senate seat.
    expect(out.untilFacts.map((f) => [f.key, f.field, f.value])).toEqual([
      [`${sen10.slug}|${samePersonKey}|`, 'until', '2027-01-04'],
    ]);
    expect(out.counts['promoted_old_seat_opened']).toBe(2);
  });

  it('keeps both seats and emits a review entry when a New England select board member is elected town moderator', () => {
    const townKey = 'township:25015';
    const selectBoard = office('ma-amherst-select-board', {
      title: 'Amherst Select Board',
      office_type_id: 'township-board',
      jurisdiction_key: townKey,
      seats: 5,
      term_years: 3,
    });
    const townModerator = office('ma-amherst-town-moderator', {
      title: 'Amherst Town Moderator',
      office_type_id: 'township-officer',
      jurisdiction_key: townKey,
      seats: 1,
      term_years: 3,
    });

    const out = deriveHolders({
      today: '2027-05-01',
      state: 'MA',
      offices: [selectBoard, townModerator],
      termStarts: new Map([
        [selectBoard.slug, JAN_4_RULE],
        [townModerator.slug, JAN_4_RULE],
      ]),
      results: [
        winResult(selectBoard.slug, '2025-05-06', [{ name: 'Quinn Mercer' }]),
        winResult(townModerator.slug, '2026-11-03', [{ name: 'Quinn Mercer' }]),
      ],
      resultsCheckedAt: CHECKED,
      datasetOf: () => 'ma-results',
      holders: [],
      people: new Map(),
    });

    // Both seats stay filled; nothing is vacated; review entry is emitted.
    expect(out.officeholders.map((h) => h.office_key).sort()).toEqual([
      selectBoard.slug,
      townModerator.slug,
    ]);
    expect(out.untilFacts).toEqual([]);
    expect(out.promotedVacancies).toEqual([]);
    expect(out.counts['promoted_old_seat_opened'] ?? 0).toBe(0);
    expect(out.counts['promoted_review_needed']).toBe(1);
    expect(out.promotedReview).toEqual([
      expect.objectContaining({
        oldOfficeKey: selectBoard.slug,
        oldOfficeTypeId: 'township-board',
        newOfficeKey: townModerator.slug,
        newOfficeTypeId: 'township-officer',
        personName: 'Quinn Mercer',
        reason: 'unverified_pair_review',
      }),
    ]);
  });

  it('opens the old seat for universal same-board and state-house-to-state-senate moves in any state, while keeping unverified cross-level pairs for review', () => {
    const cityKey = 'place:3918000';
    const councilWard1 = office('oh-columbus-city-council-ward-1', {
      title: 'Columbus City Council Ward 1',
      office_type_id: 'city-council',
      jurisdiction_key: cityKey,
      seats: 1,
      term_years: 4,
    });
    const councilWard2 = office('oh-columbus-city-council-ward-2', {
      title: 'Columbus City Council Ward 2',
      office_type_id: 'city-council',
      jurisdiction_key: cityKey,
      seats: 1,
      term_years: 4,
    });
    const ohHouse = office('oh-state-house-10', {
      title: 'Ohio House District 10',
      office_type_id: 'state-house',
      jurisdiction_key: 'state:OH',
      seats: 1,
      term_years: 2,
    });
    const ohSenate = office('oh-state-senate-3', {
      title: 'Ohio Senate District 3',
      office_type_id: 'state-senate',
      jurisdiction_key: 'state:OH',
      seats: 1,
      term_years: 4,
    });
    const ohCountyComm = office('oh-franklin-county-commissioner-1', {
      title: 'Franklin County Commissioner 1',
      office_type_id: 'county-commission',
      jurisdiction_key: 'county:39049',
      seats: 1,
      term_years: 4,
    });
    const ohMayor = office('oh-columbus-mayor', {
      title: 'Mayor of Columbus',
      office_type_id: 'mayor',
      jurisdiction_key: cityKey,
      seats: 1,
      term_years: 4,
    });

    const officeGeo = new Map<string, OfficeGeo>([
      [
        councilWard1.slug,
        {
          state: 'OH',
          jurisdictionKey: cityKey,
          countyGeoid: '39049',
          parentJurisdictionKey: 'county:39049',
        },
      ],
      [
        councilWard2.slug,
        {
          state: 'OH',
          jurisdictionKey: cityKey,
          countyGeoid: '39049',
          parentJurisdictionKey: 'county:39049',
        },
      ],
      [
        ohMayor.slug,
        {
          state: 'OH',
          jurisdictionKey: cityKey,
          countyGeoid: '39049',
          parentJurisdictionKey: 'county:39049',
        },
      ],
      [ohCountyComm.slug, { state: 'OH', jurisdictionKey: 'county:39049', countyGeoid: '39049' }],
      [ohHouse.slug, { state: 'OH', jurisdictionKey: 'state:OH', countyGeoid: '39049' }],
      [ohSenate.slug, { state: 'OH', jurisdictionKey: 'state:OH', countyGeoid: '39049' }],
    ]);

    const out = deriveHolders({
      today: '2027-01-05',
      state: 'OH',
      offices: [councilWard1, councilWard2, ohHouse, ohSenate, ohCountyComm, ohMayor],
      termStarts: new Map(
        [councilWard1, councilWard2, ohHouse, ohSenate, ohCountyComm, ohMayor].map((o) => [
          o.slug,
          JAN_4_RULE,
        ]),
      ),
      results: [
        // Same-board move: council Ward 1 -> council Ward 2 (vacates Ward 1).
        winResult(councilWard1.slug, '2024-11-05', [{ name: 'Avery Grant' }]),
        winResult(councilWard2.slug, '2026-11-03', [{ name: 'Avery Grant' }]),
        // Same-legislature move: state house -> state senate (vacates House).
        winResult(ohHouse.slug, '2024-11-05', [{ name: 'Blair Reed' }]),
        winResult(ohSenate.slug, '2026-11-03', [{ name: 'Blair Reed' }]),
        // Unverified cross-level pair: county commissioner -> city mayor (keeps both + review).
        winResult(ohCountyComm.slug, '2024-11-05', [{ name: 'Rowan Shaw' }]),
        winResult(ohMayor.slug, '2026-11-03', [{ name: 'Rowan Shaw' }]),
      ],
      resultsCheckedAt: CHECKED,
      datasetOf: () => 'oh-results',
      holders: [],
      people: new Map(),
      officeGeo,
    });

    expect(out.officeholders.map((h) => h.office_key).sort()).toEqual([
      councilWard2.slug,
      ohMayor.slug,
      ohCountyComm.slug,
      ohSenate.slug,
    ]);
    expect(out.counts['promoted_old_seat_opened']).toBe(2);
    expect(out.counts['promoted_review_needed']).toBe(1);
    expect(out.promotedReview).toEqual([
      expect.objectContaining({
        oldOfficeKey: ohCountyComm.slug,
        newOfficeKey: ohMayor.slug,
        personName: 'Rowan Shaw',
        reason: 'unverified_pair_review',
      }),
    ]);
  });

  it('Chisholm guard: losing a mayoral race NEVER terminates an incumbent existing unexpired council seat', () => {
    const cityKey = 'census:167628';
    const council = office('mn-chisholm-city-council', {
      title: 'Chisholm City Council',
      office_type_id: 'city-council',
      jurisdiction_key: cityKey,
      seats: 5,
      term_years: 4,
    });
    const mayor = office('mn-chisholm-city-mayor', {
      title: 'Chisholm Mayor',
      office_type_id: 'mayor',
      jurisdiction_key: cityKey,
      seats: 1,
      term_years: 4,
    });

    const mayorResult: BResult = BResultSchema.parse({
      source_key: `${mayor.slug}|2026-11-03|general|`,
      office_key: mayor.slug,
      election_key: `${mayor.slug}|2026-11-03|general|`,
      election_date: '2026-11-03',
      kind: 'general',
      party: null,
      turnout_class: 'midterm_general',
      total_votes: 1871,
      winner_votes: 960,
      margin_votes: 59,
      contested: true,
      candidates: [
        { name: 'Martin Halvorsen', party: null, votes: 960, winner: true },
        { name: 'Natalie Soren', party: null, votes: 901, winner: false },
      ],
      certified: true,
      source_url: 'https://results.example.test/chisholm-mayor-2026',
      checked_at: CHECKED,
    });

    const out = deriveHolders({
      today: '2027-01-05',
      state: 'MN',
      offices: [council, mayor],
      termStarts: new Map([
        [council.slug, FIRST_MON_JAN],
        [mayor.slug, FIRST_MON_JAN],
      ]),
      results: [
        // Natalie Soren won a 4-year council term in 2024 (serving through 2028) and lost Mayor in 2026.
        winResult(council.slug, '2024-11-05', [
          { name: 'Natalie Soren' },
          { name: 'Owen Dahl' },
          { name: 'Paula Maki' },
        ]),
        winResult(council.slug, '2026-11-03', [{ name: 'Quinn Berg' }, { name: 'Rachel Lind' }]),
        mayorResult,
      ],
      resultsCheckedAt: CHECKED,
      datasetOf: () => 'mn-results',
      holders: [],
      people: new Map(),
    });

    const councilPeople = out.officeholders
      .filter((h) => h.office_key === council.slug)
      .map((h) => h.person_key)
      .sort();
    expect(councilPeople).toContain(`result:${council.slug}:natalie soren`);
    expect(councilPeople).toHaveLength(5);
    expect(
      out.officeholders.filter((h) => h.office_key === mayor.slug).map((h) => h.person_key),
    ).toEqual([`result:${mayor.slug}:martin halvorsen`]);
    expect(out.promotedVacancies).toEqual([]);
    expect(out.counts['promoted_old_seat_opened'] ?? 0).toBe(0);
  });

  it('applies baselinePeriod cutoff so a Dec 31 baseline never backdates before a prior-cycle win start', () => {
    const officeA = office('oh/state-house-district-10', {
      jurisdiction_key: 'state:OH',
      office_type_id: 'state-house',
      title: 'Ohio House District 10',
    });
    const officeB = office('oh/state-senate-district-4', {
      jurisdiction_key: 'state:OH',
      office_type_id: 'state-senate',
      title: 'Ohio Senate District 4',
    });
    const parsed = parsePromotedName('Jordan Avery');
    const incumbent: IncumbentSeat = {
      source: 'sourced',
      holderKey: `${officeA.slug}|person:jordan-avery|`,
      officeKey: officeA.slug,
      personKey: 'person:jordan-avery',
      name: 'Jordan Avery',
      parts: parsed.parts,
      readings: parsed.readings,
      party: null,
      since: null,
      electionDate: null,
      checkedAt: '2027-01-02T05:00:00.000Z',
      inBaseline: true,
      hasPriorOfficeElectionWin: false,
      resultKey: null,
      sourceUrl: 'https://example.invalid/oh/house',
    };
    const priorCycleWin: SeatedWinClaim = {
      officeKey: officeB.slug,
      personKey: 'result:oh-senate:jordan-avery',
      holderKey: null,
      name: 'Jordan Avery',
      parts: parsed.parts,
      readings: parsed.readings,
      party: null,
      electionDate: '2024-11-05',
      startDate: '2025-01-01',
      startBasis: 'cited_term_start',
      status: 'seated',
      resultKey: 'result:oh:2024:senate-4',
      sourceUrl: 'https://example.invalid/oh/results',
      quote: 'Jordan Avery',
      checkedAt: '2026-12-20T05:00:00.000Z',
    };

    const withPriorWin = detectPromotedVacancies({
      today: '2027-01-02',
      state: 'OH',
      baselinePeriod: '2026-12-31',
      offices: [officeA, officeB],
      incumbents: [incumbent],
      wins: [priorCycleWin],
    });
    expect(withPriorWin.vacatedSourcedKeys.size).toBe(0);

    const newCycleWin: SeatedWinClaim = {
      ...priorCycleWin,
      electionDate: '2026-11-03',
      startDate: '2027-01-01',
      resultKey: 'result:oh:2026:senate-4',
    };
    const withNewWin = detectPromotedVacancies({
      today: '2027-01-02',
      state: 'OH',
      baselinePeriod: '2026-12-31',
      offices: [officeA, officeB],
      incumbents: [incumbent],
      wins: [newCycleWin],
    });
    expect(withNewWin.vacatedSourcedKeys.has(incumbent.holderKey)).toBe(true);
  });
});
