import { describe, expect, it } from 'vitest';
import { storedZip } from '../../lib/zip.fixtures.ts';
import {
  NC_VIP_FEED_YEARS,
  SOURCE_IDS,
  buildNcStreetRangeIndex,
  isNcMunicipalDistrict,
  isRefusedNcVoterFilePath,
  joinNcVipElectorate,
  lookupNcAddressDistricts,
  parseNcVipFeed,
  parseNcVipZip,
  parseNcVoterStats,
} from './nc-vip.ts';

const SAMPLE_VOTER_STATS = [
  'county_desc\telection_dt\tprecinct_abbrv\tparty_cd\ttotal_voters',
  'MAPLE\t11/03/2026\tP01\tDEM\t400',
  'MAPLE\t11/03/2026\tP01\tREP\t300',
  'MAPLE\t11/03/2026\tP02\tDEM\t500',
  'MAPLE\t11/03/2026\tP02\tUNA\t500',
  'MAPLE\t11/03/2026\tP03\tREP\t600',
  'CEDAR\t11/03/2026\tC01\tDEM\t900',
].join('\n');

const SAMPLE_LOCALITY_TXT = [
  'id,name',
  'loc1,MAPLE COUNTY BOARD OF ELECTIONS',
  'loc2,CEDAR COUNTY BOARD OF ELECTIONS',
].join('\n');

const SAMPLE_ED_TXT = [
  'id,name,type,other_type',
  'ed_state,NORTH CAROLINA,state,',
  'ed_sen1,NC STATE SENATE DISTRICT 01,state_senate,',
  'ed_house1,NC HOUSE OF REPRESENTATIVES DISTRICT 001,state_house,',
  'ed_comm_whole,MAPLE COUNTY BOARD OF COMMISSIONERS DISTRICT 1,county_council,commissioner',
  'ed_school_split,MAPLE COUNTY BOARD OF EDUCATION DISTRICT 2,school,',
  'ed_sanitary,MAPLE SANITARY DISTRICT,special,sanitary',
  'ed_town,TOWN OF PINEBROOK,municipality,town',
  'ed_city_mayor,CITY OF OAKRIDGE MAYOR,city,',
  'ed_ward,OAKRIDGE CITY COUNCIL WARD 3,ward,',
].join('\n');

const SAMPLE_PRECINCT_TXT = [
  'id,locality_id,number,electoral_district_ids',
  // P01 is unsplit (1 row): whole for sen1, comm_whole, sanitary, and town.
  'pr_p01_a,loc1,P01,ed_state ed_sen1 ed_house1 ed_comm_whole ed_sanitary ed_town',
  // P02 has TWO split rows: sen1 and comm_whole appear on BOTH splits (whole!),
  // while ed_school_split and ed_city_mayor appear on only ONE split (split!).
  'pr_p02_a,loc1,P02,ed_state ed_sen1 ed_comm_whole ed_school_split ed_city_mayor ed_ward',
  'pr_p02_b,loc1,P02,ed_state ed_sen1 ed_comm_whole',
  // P03 is unsplit: only in house1.
  'pr_p03_a,loc1,P03,ed_state ed_house1',
  // C01 is unsplit in Cedar County: in sen1.
  'pr_c01_a,loc2,C01,ed_state ed_sen1',
].join('\n');

const SAMPLE_CONTEST_TXT = [
  'id,name,electoral_district_id',
  'c_sen1,NC State Senate District 01,ed_sen1',
  'c_comm1,Maple County Commissioner District 1,ed_comm_whole',
  'c_san1,Maple Sanitary District Board,ed_sanitary',
  'c_town,Town of Pinebrook Mayor,ed_town',
].join('\n');

const SAMPLE_STREET_SEGMENT_2026 = [
  'start_house_number,end_house_number,odd_even_both,street_direction,street_name,street_suffix,city,zip,precinct_id',
  '100,199,odd,N,SAMPLE,ST,PINEBROOK,27501,pr_p01_a',
  '100,198,even,N,SAMPLE,ST,PINEBROOK,27501,pr_p02_a',
].join('\n');

describe('North Carolina VIP electorate join and street-range lookup', () => {
  it('registers source ids, supports 2023-2026 feeds, and refuses individual voter files', () => {
    expect(SOURCE_IDS).toEqual(['nc-vip-feed', 'nc-voter-stats-files']);
    expect(NC_VIP_FEED_YEARS).toEqual([2023, 2024, 2025, 2026]);
    expect(
      isRefusedNcVoterFilePath('https://s3.amazonaws.com/dl.ncsbe.gov/data/ncvoter_Statewide.zip'),
    ).toBe(true);
    expect(
      isRefusedNcVoterFilePath('https://s3.amazonaws.com/dl.ncsbe.gov/data/ncvhis_Statewide.zip'),
    ).toBe(true);
    expect(
      isRefusedNcVoterFilePath(
        'https://s3.amazonaws.com/dl.ncsbe.gov/data/vipFeed/vipFeed-37-2026-11-03.zip',
      ),
    ).toBe(false);
    expect(() =>
      parseNcVoterStats('ncid\tvoter_reg_num\tres_street_address\n1\t2\t100 Main St'),
    ).toThrow(/forbidden/iu);
  });

  it('emits ONLY whole-precinct non-municipal districts and strictly refuses towns and split districts', () => {
    const stats = parseNcVoterStats(SAMPLE_VOTER_STATS);
    expect(stats.totalVoters).toBe(3200);
    expect(stats.byPrecinct.get('MAPLE|P01')).toBe(700);
    expect(stats.byPrecinct.get('MAPLE|P02')).toBe(1000);

    const feed = parseNcVipFeed({
      year: 2026,
      asOf: '2026-11-03',
      sourceUrl: 'https://s3.amazonaws.com/dl.ncsbe.gov/data/vipFeed/vipFeed-37-2026-11-03.zip',
      localityTxt: SAMPLE_LOCALITY_TXT,
      electoralDistrictTxt: SAMPLE_ED_TXT,
      precinctTxt: SAMPLE_PRECINCT_TXT,
      contestTxt: SAMPLE_CONTEST_TXT,
    });

    const joined = joinNcVipElectorate(feed, stats);
    expect(joined.unmatchedPrecincts).toBe(0);
    expect(joined.splitPrecincts).toBe(1);
    // Refuses all 3 municipal districts (even when unsplit like ed_town!).
    expect(joined.skippedMunicipal).toBe(3);
    // Refuses split school board district (ed_school_split).
    expect(joined.skippedSplitDistricts).toBe(1);
    // Refuses statewide aggregate (ed_state).
    expect(joined.skippedStatewideAggregates).toBe(1);

    expect(
      joined.districts.map((d) => [
        d.districtId,
        d.registered,
        d.precinctCount,
        d.wholePrecinctsOnly,
      ]),
    ).toEqual([
      ['ed_comm_whole', 1700, 2, true],
      ['ed_sanitary', 700, 1, true],
      ['ed_house1', 1300, 2, true],
      ['ed_sen1', 2600, 3, true],
    ]);

    // Confirm zero town/city/municipal/ward/statewide/split districts leaked into output.
    for (const row of joined.districts) {
      expect(
        isNcMunicipalDistrict({
          name: row.districtName,
          type: row.districtType,
          otherType: row.otherType,
        }),
      ).toBe(false);
      expect(row.districtId).not.toBe('ed_town');
      expect(row.districtId).not.toBe('ed_city_mayor');
      expect(row.districtId).not.toBe('ed_ward');
      expect(row.districtId).not.toBe('ed_school_split');
      expect(row.districtId).not.toBe('ed_state');
    }
  });

  it('joins 2023-2026 VIP feeds, resolves street ranges to precinct parts and contests, and retains zero lookup address data', async () => {
    const zip2026 = storedZip([
      { name: 'locality.txt', data: Buffer.from(SAMPLE_LOCALITY_TXT, 'utf8') },
      { name: 'electoral_district.txt', data: Buffer.from(SAMPLE_ED_TXT, 'utf8') },
      { name: 'precinct.txt', data: Buffer.from(SAMPLE_PRECINCT_TXT, 'utf8') },
      { name: 'contest.txt', data: Buffer.from(SAMPLE_CONTEST_TXT, 'utf8') },
      { name: 'street_segment.txt', data: Buffer.from(SAMPLE_STREET_SEGMENT_2026, 'utf8') },
    ]);
    const feed2026 = await parseNcVipZip(new Uint8Array(zip2026), {
      year: 2026,
      asOf: '2026-11-03',
      sourceUrl: 'https://s3.amazonaws.com/dl.ncsbe.gov/data/vipFeed/vipFeed-37-2026-11-03.zip',
    });

    // Odd-year 2023 feed carries a local board contest absent from the 2026 ballot.
    const feed2023 = parseNcVipFeed({
      year: 2023,
      asOf: '2023-11-07',
      sourceUrl: 'https://s3.amazonaws.com/dl.ncsbe.gov/data/vipFeed/vipFeed-37-2023-11-07.zip',
      localityTxt: SAMPLE_LOCALITY_TXT,
      electoralDistrictTxt: [
        'id,name,type,other_type',
        'ed_soil_2023,MAPLE SOIL AND WATER CONSERVATION DISTRICT,special,soil',
      ].join('\n'),
      precinctTxt: [
        'id,locality_id,number,electoral_district_ids',
        'pr_p01_23,loc1,P01,ed_soil_2023',
      ].join('\n'),
      contestTxt: [
        'id,name,electoral_district_id',
        'c_soil_23,Maple Soil and Water Supervisor,ed_soil_2023',
      ].join('\n'),
      streetSegmentTxt: [
        'start_house_number,end_house_number,odd_even_both,street_direction,street_name,street_suffix,city,zip,precinct_id',
        '100,199,odd,N,SAMPLE,ST,PINEBROOK,27501,pr_p01_23',
      ].join('\n'),
    });

    const index = buildNcStreetRangeIndex([feed2023, feed2026]);
    expect(index.years).toEqual([2023, 2026]);
    expect(index.segmentCount).toBe(3);

    const typedAddress = '123 North Sample Street, Pinebrook, NC 27501';
    const oddLookup = lookupNcAddressDistricts(index, typedAddress);
    expect(oddLookup.matched).toBe(true);
    expect(oddLookup.precinctKeys).toEqual(['MAPLE|P01']);
    expect(oddLookup.contestIds).toEqual(['c_comm1', 'c_san1', 'c_sen1', 'c_soil_23', 'c_town']);
    expect(oddLookup.districts.some((d) => d.id === 'ed_soil_2023')).toBe(true);
    expect(oddLookup.districts.some((d) => d.id === 'ed_comm_whole')).toBe(true);

    // Even house number maps to the split precinct part pr_p02_a instead of pr_p01_a.
    const evenLookup = lookupNcAddressDistricts(index, '100 N Sample St, Pinebrook, NC 27501');
    expect(evenLookup.matched).toBe(true);
    expect(evenLookup.precinctKeys).toEqual(['MAPLE|P02']);
    expect(evenLookup.districts.some((d) => d.id === 'ed_school_split')).toBe(true);

    // Zero retention of the typed lookup address in the returned result.
    const resultJson = JSON.stringify(oddLookup);
    expect(resultJson).not.toContain('123');
    expect(resultJson).not.toContain('North Sample');
    expect(resultJson).not.toContain('27501');
  });
});
