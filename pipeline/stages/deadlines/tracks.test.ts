import {
  FRIDAY,
  daysBefore,
  federalHolidays,
  openingNotSet,
  rulesFor,
  weekdayOf,
} from '@citizenrun/rules';
import type { BElection } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  COMMISSION,
  COMMISSION_REF,
  COUNCIL_1,
  COUNCIL_1_REF,
  ZZ_ELECTIONS,
  ZZ_NOW,
} from '../../__fixtures__/s05/zz-elections.ts';
import { ZZ_RULES_IMPLAUSIBLE } from '../../__fixtures__/s05/zz-rules-implausible.ts';
import { ZZ_RULES } from '../../templates/__fixtures__/zz-rules.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { tracksFor } from './tracks.ts';

const CODE_URL = 'https://example.test/zz/code';
const NOW_ISO = '2026-11-16T12:00:00.000Z';

function electionOf(key: string): BElection {
  const found = ZZ_ELECTIONS.find((e) => e.source_key === key);
  if (found === undefined) {
    throw new Error(`no fixture election ${key}`);
  }
  return found;
}

function run(
  election: BElection,
  ref: OfficeRefRow = COMMISSION_REF,
  newestRetrievedOn: string | null = null,
) {
  return tracksFor({ election, ref, state: 'ZZ', rules: ZZ_RULES, now: ZZ_NOW, newestRetrievedOn });
}

function meta(code: number, quote: string, checkedAt = NOW_ISO) {
  return {
    source_url: CODE_URL,
    quote: `Fixture text: ${quote}`,
    confidence: 'medium',
    checked_at: checkedAt,
    rule_citation: `ZZ Fixture Code ${String(code)}`,
  };
}

const PRIMARY_2028 = `${COMMISSION}|2028-05-02|primary|democratic`;
const GENERAL_2028 = `${COMMISSION}|2028-11-07|general|`;

describe('tracksFor', () => {
  it('a partisan primary gets one party-primary track with its fee and proof', () => {
    // 2028-05-02 minus 90 days is 2028-02-02; minus 60 days is 2028-03-03, a Friday, so no roll.
    expect(weekdayOf('2028-03-03')).toBe(FRIDAY);
    const result = run(electionOf(PRIMARY_2028));
    expect(result.implausible).toEqual([]);
    expect(result.kept).toEqual([
      {
        source_key: `${PRIMARY_2028}|party_primary`,
        election_key: PRIMARY_2028,
        track: 'party_primary',
        opens_on: '2028-02-02',
        closes_on: '2028-03-03',
        closes_time: null,
        petition_opens: null,
        petition_due: null,
        fee_cents: 45_000, // 1% of 4,500,000
        signatures: 0, // `none` is a real zero
        where_to_file: 'Fixture County Board of Elections',
        basis: 'computed',
        source_url: CODE_URL,
        quote:
          'Fixture text: a party candidate files from the 90th day to the 60th day before the primary.',
        rule_citation: 'ZZ Fixture Code 105',
        confidence: 'medium',
        checked_at: NOW_ISO,
        field_meta: {
          fee_cents: meta(
            106,
            'a party candidate pays a filing fee of one percent of the annual salary of the office.',
          ),
          signatures: meta(112, 'a party or nonpartisan candidate files no petition.'),
          where_to_file: meta(107, 'candidates file with the county board of elections.'),
        },
      },
    ]);
  });

  it('an independent track keeps its stated closing hour', () => {
    // 2028-11-07 minus 120 days is 2028-07-10; minus 75 days is 2028-08-24, a Thursday.
    const result = run(electionOf(GENERAL_2028));
    expect(result.kept).toHaveLength(1);
    const track = result.kept[0];
    expect(track).toMatchObject({
      source_key: `${GENERAL_2028}|independent`,
      track: 'independent',
      opens_on: '2028-07-10',
      closes_on: '2028-08-24',
      closes_time: '12:00',
      fee_cents: 10_000,
      signatures: 200,
      where_to_file: null,
      rule_citation: 'ZZ Fixture Code 108',
      confidence: 'medium',
    });
    // opens_on shares the closing date's citation and takes no entry of its own.
    expect(track?.field_meta).toEqual({
      closes_time: meta(109, 'an independent candidate files by noon on the last day of filing.'),
      fee_cents: meta(110, 'an independent candidate pays a filing fee of 100 dollars.'),
      signatures: meta(111, 'an independent candidate files a petition of 200 voters.'),
    });
  });

  it('a fee percent of unknown pay is null', () => {
    const result = run(electionOf(PRIMARY_2028), { ...COMMISSION_REF, pay_annual_cents: null });
    const track = result.kept[0];
    expect(track?.fee_cents).toBeNull();
    expect(track?.signatures).toBe(0);
    expect(track?.field_meta).not.toHaveProperty('fee_cents');
    expect(Object.keys(track?.field_meta ?? {}).sort()).toEqual(['signatures', 'where_to_file']);
  });

  it('a closing date that falls on a holiday rolls', () => {
    // Independence Day 2028 is a Tuesday, observed on the day; 60 days before 2028-09-02.
    expect(federalHolidays(2028).map((h) => h.date)).toContain('2028-07-04');
    expect(daysBefore('2028-09-02', 60)).toBe('2028-07-04');
    const contest: BElection = {
      ...electionOf(PRIMARY_2028),
      source_key: `${COMMISSION}|2028-09-02|primary|democratic`,
      election_date: '2028-09-02',
    };
    const result = run(contest);
    expect(result.kept.map((t) => [t.opens_on, t.closes_on])).toEqual([
      ['2028-06-04', '2028-07-05'],
    ]);
  });

  it('checked_at is the newest fixture retrieval', () => {
    const result = run(electionOf(PRIMARY_2028), COMMISSION_REF, '2026-11-15');
    const track = result.kept[0];
    expect(track?.checked_at).toBe('2026-11-15T00:00:00.000Z');
    expect(track?.confidence).toBe('medium');
    expect(Object.values(track?.field_meta ?? {}).map((m) => m.checked_at)).toEqual([
      '2026-11-15T00:00:00.000Z',
      '2026-11-15T00:00:00.000Z',
      '2026-11-15T00:00:00.000Z',
    ]);
  });

  it('a fixture retrieval older than 180 days lowers the track to low', () => {
    const result = run(electionOf(PRIMARY_2028), COMMISSION_REF, '2026-05-01');
    expect(result.kept[0]?.confidence).toBe('low');
    expect(result.kept[0]?.source_url).toBe(CODE_URL);
  });

  it('a closing date after the election is dropped with its rule', () => {
    const election = electionOf(`${COUNCIL_1}|2027-11-02|general|`);
    expect(run(election, COUNCIL_1_REF).kept).toHaveLength(1);
    const result = tracksFor({
      election,
      ref: COUNCIL_1_REF,
      state: 'ZZ',
      rules: ZZ_RULES_IMPLAUSIBLE,
      now: ZZ_NOW,
      newestRetrievedOn: null,
    });
    expect(result.kept).toEqual([]);
    expect(result.implausible).toEqual([
      { sourceKey: `${COUNCIL_1}|2027-11-02|general||nonpartisan`, rule: 'closes_after_election' },
    ]);
  });

  it('a contest with no filing gets no track', () => {
    // The commission's party track set files nothing for a general under zz_party.
    const result = run(electionOf(GENERAL_2028), { ...COMMISSION_REF, track_set: 'zz_party' });
    expect(result).toEqual({ kept: [], implausible: [] });
  });

  it('hides statutory petition caps as null signatures in ND, SD, SC, and MD while preserving true fixed minima', () => {
    const check = (
      state: string,
      trackSet: string,
      schedule: string,
      officeTypeId: string,
      contest: { date: string; kind: BElection['kind']; party: string | null },
      trackKind: string,
    ) => {
      const ref: OfficeRefRow = {
        ...COMMISSION_REF,
        slug: `${state.toLowerCase()}-fixture-${trackSet}`,
        office_type_id: officeTypeId,
        schedule,
        track_set: trackSet,
        template_key: trackSet,
      };
      const election: BElection = {
        ...electionOf(PRIMARY_2028),
        source_key: `${ref.slug}|${contest.date}|${contest.kind}|${contest.party ?? ''}`,
        office_key: ref.slug,
        election_date: contest.date,
        kind: contest.kind,
        party: contest.party,
      };
      const rules = rulesFor(state);
      if (rules === null) throw new Error(`missing rules for ${state}`);
      const result = tracksFor({
        election,
        ref,
        state,
        rules,
        now: ZZ_NOW,
        newestRetrievedOn: null,
      });
      return result.kept.find((t) => t.track === trackKind);
    };

    // ND cities (40-21-07), ND counties (16.1-11-11), ND water/park by city (40-21-07), and ND water by county (61-24.5-06).
    expect(
      check(
        'ND',
        'nd_muni_nonpartisan',
        'nd_muni_city',
        'city-council',
        { date: '2028-06-13', kind: 'general', party: null },
        'nonpartisan',
      )?.signatures,
    ).toBeNull();
    expect(
      check(
        'ND',
        'nd_county_nonpartisan',
        'nd_county_nonpartisan',
        'county-commission',
        { date: '2028-06-13', kind: 'primary', party: null },
        'nonpartisan',
      )?.signatures,
    ).toBeNull();
    expect(
      check(
        'ND',
        'nd_district_city_petition',
        'nd_district_city',
        'special-district',
        { date: '2028-06-13', kind: 'general', party: null },
        'nonpartisan',
      )?.signatures,
    ).toBeNull();
    expect(
      check(
        'ND',
        'nd_district_county_petition',
        'nd_district_primary',
        'special-district',
        { date: '2028-06-13', kind: 'primary', party: null },
        'nonpartisan',
      )?.signatures,
    ).toBeNull();
    // ND court (16.1-11-06(1)(b)(3)(c)) requires "at least three hundred signatures": stays 300.
    expect(
      check(
        'ND',
        'nd_court_judicial',
        'nd_court_district',
        'trial-judge',
        { date: '2028-06-13', kind: 'primary', party: null },
        'nonpartisan',
      )?.signatures,
    ).toBe(300);

    // SD counties (SDCL 12-6-7) and SD party convention delegates (SDCL 12-6-4 / 12-6-7): capped at 50 -> null.
    expect(
      check(
        'SD',
        'sd_county_partisan',
        'sd_county_partisan',
        'sheriff',
        { date: '2028-06-06', kind: 'primary', party: 'democratic' },
        'party_primary',
      )?.signatures,
    ).toBeNull();
    expect(
      check(
        'SD',
        'sd_party_convention_delegate',
        'sd_party_primary',
        'party-county-committee',
        { date: '2028-06-06', kind: 'primary', party: 'democratic' },
        'party_primary',
      )?.signatures,
    ).toBeNull();
    // SD circuit court (SDCL 12-9-4) requires "not less than fifty registered voters": stays 50.
    expect(
      check(
        'SD',
        'sd_court_circuit',
        'sd_court_circuit',
        'trial-judge',
        { date: '2028-06-06', kind: 'primary', party: null },
        'nonpartisan',
      )?.signatures,
    ).toBe(50);

    // SC counties petition route (7-11-70) and SC soil boards (48-9-1220): capped -> null.
    expect(
      check(
        'SC',
        'sc_county_partisan',
        'sc_county_partisan',
        'sheriff',
        { date: '2028-11-07', kind: 'general', party: null },
        'independent',
      )?.signatures,
    ).toBeNull();
    expect(
      check(
        'SC',
        'sc_district_nonpartisan',
        'sc_district_swcd',
        'special-district',
        { date: '2028-11-07', kind: 'general', party: null },
        'nonpartisan',
      )?.signatures,
    ).toBeNull();

    // MD petition route (§ 5-703(e)(1): lesser of 10,000 or 1%): capped -> null.
    expect(
      check(
        'MD',
        'md_county_partisan',
        'md_county_gubernatorial',
        'sheriff',
        { date: '2026-11-03', kind: 'general', party: null },
        'independent',
      )?.signatures,
    ).toBeNull();
  });

  it('hides statutory petition caps as null signatures in NY 6-142(2)(a), TX 142.007, CO 1-4-802, and UT 20A-9-502 while preserving true fixed minima', () => {
    const check = (
      state: string,
      refOverrides: Partial<OfficeRefRow>,
      contest: { date: string; kind: BElection['kind']; party: string | null },
      trackKind: string,
    ) => {
      const ref: OfficeRefRow = {
        ...COMMISSION_REF,
        slug: `${state.toLowerCase()}-fixture-${refOverrides.track_set ?? 'track'}`,
        ...refOverrides,
      };
      const election: BElection = {
        ...electionOf(PRIMARY_2028),
        source_key: `${ref.slug}|${contest.date}|${contest.kind}|${contest.party ?? ''}`,
        office_key: ref.slug,
        election_date: contest.date,
        kind: contest.kind,
        party: contest.party,
      };
      const rules = rulesFor(state);
      if (rules === null) throw new Error(`missing rules for ${state}`);
      const result = tracksFor({
        election,
        ref,
        state,
        rules,
        now: ZZ_NOW,
        newestRetrievedOn: null,
      });
      return result.kept.find((t) => t.track === trackKind);
    };

    // NY Election Law § 6-142(2)(a): lesser of 5% of gubernatorial vote or 1,500 outside NYC -> null.
    expect(
      check(
        'NY',
        {
          jurisdiction_kind: 'county',
          office_type_id: 'sheriff',
          template_key: 'sheriff',
          schedule: 'ny_county_even_year',
          track_set: 'ny_county_partisan',
          population: 10_000,
        },
        { date: '2026-11-03', kind: 'general', party: null },
        'independent',
      )?.signatures,
    ).toBeNull();
    expect(
      check(
        'NY',
        {
          jurisdiction_kind: 'city',
          office_type_id: 'mayor',
          template_key: 'mayor',
          schedule: 'ny_muni_city',
          track_set: 'ny_muni_partisan',
          population: 10_000,
        },
        { date: '2027-11-02', kind: 'general', party: null },
        'independent',
      )?.signatures,
    ).toBeNull();

    // TX Elec. Code § 142.007 / § 142.007(2): lesser of 500 or 5% of gubernatorial vote -> null.
    expect(
      check(
        'TX',
        {
          jurisdiction_kind: 'county',
          office_type_id: 'sheriff',
          template_key: 'sheriff',
          schedule: 'tx_county_general',
          track_set: 'tx_partisan',
        },
        { date: '2028-11-07', kind: 'general', party: null },
        'independent',
      )?.signatures,
    ).toBeNull();
    expect(
      check(
        'TX',
        {
          jurisdiction_kind: 'state',
          office_type_id: 'state-appellate-judge',
          template_key: 'court-of-appeals-3-justice-place-2',
          schedule: 'tx_court_partisan',
          track_set: 'tx_court_partisan',
        },
        { date: '2028-11-07', kind: 'general', party: null },
        'independent',
      )?.signatures,
    ).toBeNull();
    // TX appellate primary petition-with-fee (§ 172.021(e): 250 fixed minimum) stays 250.
    expect(
      check(
        'TX',
        {
          jurisdiction_kind: 'state',
          office_type_id: 'state-appellate-judge',
          template_key: 'court-of-appeals-3-justice-place-2',
          schedule: 'tx_court_partisan',
          track_set: 'tx_court_partisan',
        },
        { date: '2028-03-07', kind: 'primary', party: 'democratic' },
        'party_primary',
      )?.signatures,
    ).toBe(250);

    // CO C.R.S. § 1-4-802: lesser of 1,000 or 2% of last general vote -> null.
    expect(
      check(
        'CO',
        {
          jurisdiction_kind: 'county',
          office_type_id: 'sheriff',
          template_key: 'sheriff',
          schedule: 'co_county_partisan',
          track_set: 'co_county_partisan',
        },
        { date: '2028-11-07', kind: 'general', party: null },
        'independent',
      )?.signatures,
    ).toBeNull();
    // CO Denver charter minimum (300 registered voters) stays 300.
    expect(
      check(
        'CO',
        {
          jurisdiction_kind: 'county',
          office_type_id: 'mayor',
          template_key: 'denver-mayor',
          schedule: 'co_county_denver',
          track_set: 'co_county_denver',
        },
        { date: '2027-04-06', kind: 'general', party: null },
        'nonpartisan',
      )?.signatures,
    ).toBe(300);

    // UT Code § 20A-9-502: lesser of 300 or 5% of registered voters -> null (both unrolled 2028
    // and weekend/holiday-rolled 2026 and 2030 deadlines).
    for (const date of ['2026-11-03', '2028-11-07', '2030-11-05']) {
      expect(
        check(
          'UT',
          {
            jurisdiction_kind: 'county',
            office_type_id: 'sheriff',
            template_key: 'sheriff',
            schedule: 'ut_county_partisan',
            track_set: 'ut_county_partisan',
          },
          { date, kind: 'general', party: null },
          'independent',
        )?.signatures,
      ).toBeNull();
    }
    // UT statewide unaffiliated minimum ("at least 1,000 registered voters") stays 1,000.
    expect(
      check(
        'UT',
        {
          jurisdiction_kind: 'state',
          office_type_id: 'governor',
          template_key: 'governor',
          schedule: 'ut_state_executive',
          track_set: 'ut_qpp',
        },
        { date: '2028-11-07', kind: 'general', party: null },
        'independent',
      )?.signatures,
    ).toBe(1000);
  });

  it('emits opening_basis not_set_by_law with opens_on null and field_meta.opens_on proof', () => {
    const election = electionOf(`${COUNCIL_1}|2027-11-02|general|`);
    const rulesWithNotSet = {
      ...ZZ_RULES,
      filingTracks: (input: Parameters<typeof ZZ_RULES.filingTracks>[0]) =>
        ZZ_RULES.filingTracks(input).map((track) => ({
          ...track,
          opensOn: openingNotSet(track.closesOn.citation, '2026-12-23', [
            track.closesOn.citation.citation,
          ]),
        })),
    };
    const result = tracksFor({
      election,
      ref: COUNCIL_1_REF,
      state: 'ZZ',
      rules: rulesWithNotSet,
      now: ZZ_NOW,
      newestRetrievedOn: null,
    });
    expect(result.kept).toHaveLength(1);
    const [track] = result.kept;
    expect(track?.opens_on).toBeNull();
    expect(track?.opening_basis).toBe('not_set_by_law');
    expect(track?.field_meta['opens_on']).toMatchObject({
      source_url: CODE_URL,
      confidence: 'medium',
    });
  });

  it('computes Missouri charter city deadlines, fire district fees, and null unsourced city fees end to end', () => {
    const mo = rulesFor('MO');
    if (mo === null) throw new Error('missing MO rules');
    const baseElection = electionOf(`${COUNCIL_1}|2027-11-02|general|`);
    const aprilGeneral: BElection = {
      ...baseElection,
      source_key: 'mo-city|2027-04-06|general|',
      election_date: '2027-04-06',
      kind: 'general',
      party: null,
    };
    const aprilPrimary: BElection = {
      ...aprilGeneral,
      source_key: 'mo-kc|2027-04-06|primary|',
      kind: 'primary',
    };
    const cityRef = (
      jurisdictionKey: string,
      officeTypeId: 'mayor' | 'city-council',
    ): OfficeRefRow => ({
      ...COUNCIL_1_REF,
      slug: `mo-${jurisdictionKey.replace(':', '-')}-${officeTypeId}`,
      identity: `${jurisdictionKey}|${officeTypeId}|tiger:place:2900000`,
      template_key: officeTypeId === 'mayor' ? 'city-mayor-1' : 'city-council-1',
      office_type_id: officeTypeId,
      jurisdiction_key: jurisdictionKey,
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:2900000',
      county_geoid: '29037',
      partisan: null,
      schedule: 'mo_muni_april',
      track_set: 'mo_muni_nonpartisan',
    });
    const nonpartisan = (election: BElection, ref: OfficeRefRow) => {
      const res = tracksFor({
        election,
        ref,
        state: 'MO',
        rules: mo,
        now: ZZ_NOW,
        newestRetrievedOn: null,
      });
      expect(res.implausible).toEqual([]);
      return res.kept.find((t) => t.track === 'nonpartisan');
    };

    const raymore = nonpartisan(aprilGeneral, cityRef('census:168838', 'city-council'));
    expect([
      raymore?.opens_on,
      raymore?.closes_on,
      raymore?.closes_time,
      raymore?.fee_cents,
      raymore?.signatures,
    ]).toEqual(['2026-12-08', '2026-12-29', '17:00', 2_000, null]);

    const kcMayor = nonpartisan(aprilPrimary, cityRef('census:186236', 'mayor'));
    expect([
      kcMayor?.opens_on,
      kcMayor?.closes_on,
      kcMayor?.closes_time,
      kcMayor?.petition_due,
      kcMayor?.fee_cents,
      kcMayor?.signatures,
    ]).toEqual(['2026-12-08', '2027-01-12', '17:00', '2027-01-12', null, 1_000]);

    const springfield = nonpartisan(aprilGeneral, cityRef('census:168896', 'city-council'));
    expect([
      springfield?.opens_on,
      springfield?.closes_on,
      springfield?.closes_time,
      springfield?.petition_due,
      springfield?.fee_cents,
      springfield?.signatures,
    ]).toEqual([null, '2027-01-19', '17:00', '2027-01-19', null, null]);

    const unsourcedCity = nonpartisan(aprilGeneral, cityRef('census:208658', 'city-council'));
    expect([
      unsourcedCity?.opens_on,
      unsourcedCity?.closes_on,
      unsourcedCity?.fee_cents,
      unsourcedCity?.signatures,
    ]).toEqual(['2026-12-15', '2027-01-05', null, null]);
    expect(unsourcedCity?.where_to_file).toContain('ask the city clerk');

    const fireBoard = nonpartisan(aprilGeneral, {
      ...COUNCIL_1_REF,
      slug: 'mo-pacific-fire-protection-district-board',
      identity: 'census:129759|fire-district-board|county_approx:census:129759',
      template_key: 'fire-protection-district-board',
      office_type_id: 'fire-district-board',
      jurisdiction_key: 'census:129759',
      jurisdiction_kind: 'special_district',
      district_key: 'county_approx:census:129759',
      county_geoid: '29047',
      partisan: null,
      schedule: 'mo_district_april',
      track_set: 'mo_district_nonpartisan',
    });
    expect([
      fireBoard?.opens_on,
      fireBoard?.closes_on,
      fireBoard?.closes_time,
      fireBoard?.fee_cents,
    ]).toEqual(['2026-12-15', '2027-01-05', '17:00', 10_000]);
  });
});
