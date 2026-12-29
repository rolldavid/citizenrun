import { describe, expect, it } from 'vitest';
import {
  CA_CIVERA_PARTY_SOURCES,
  CA_CIVERA_PARTY_SPECS,
  SOURCE_IDS,
  parseCaCiveraCentralCommitteeCsv,
} from './ca-civera-party.ts';
import { isPublicPartyReader } from './official-affiliation.ts';
import { rowCarriesContact } from './types.ts';

const TODAY = '2026-12-27';

const CSV_HEADER =
  'contest_id,election_date,election_type,primary_party,question_text,office_name,office_modifier,district_type,district_name,candidate_id,candidate_name,candidate_party_id,candidate_party_name,division_id,division_type,division_name,vote_channel,is_winner,number_seats,votes';

describe('California county central committee Civera readers', () => {
  it('registers all five counties and excludes all five from isPublicPartyReader', () => {
    expect(SOURCE_IDS).toEqual([
      'ca-contra-costa-civera-central-committee',
      'ca-san-joaquin-civera-central-committee',
      'ca-sonoma-civera-central-committee',
      'ca-marin-civera-central-committee',
      'ca-yolo-civera-central-committee',
    ]);
    expect(CA_CIVERA_PARTY_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    for (const key of SOURCE_IDS) {
      expect(isPublicPartyReader(key)).toBe(false);
    }
  });

  it('ignores per-channel is_winner flags and ranks strictly by summed totals and number_seats', () => {
    const ccSpec = CA_CIVERA_PARTY_SPECS[0];
    if (!ccSpec) throw new Error('missing Contra Costa spec');
    // Candidate C has is_winner=true in In-Person channel (100 votes) but finishes 3rd overall
    // (110 total) behind Candidate A (510) and Candidate B (410) for a 2-seat contest!
    const csv = [
      CSV_HEADER,
      '593,2024-03-05,Primary,Democratic,,County Central Committee,,Supervisorial,1,1,Alex Winner,1,Democratic,10,Precinct,P1,In-Person,false,2,10',
      '593,2024-03-05,Primary,Democratic,,County Central Committee,,Supervisorial,1,1,Alex Winner,1,Democratic,10,Precinct,P1,Vote By Mail,true,2,500',
      '593,2024-03-05,Primary,Democratic,,County Central Committee,,Supervisorial,1,2,Morgan Second,1,Democratic,10,Precinct,P1,In-Person,false,2,10',
      '593,2024-03-05,Primary,Democratic,,County Central Committee,,Supervisorial,1,2,Morgan Second,1,Democratic,10,Precinct,P1,Vote By Mail,true,2,400',
      '593,2024-03-05,Primary,Democratic,,County Central Committee,,Supervisorial,1,3,Taylor Loser,1,Democratic,10,Precinct,P1,In-Person,true,2,100',
      '593,2024-03-05,Primary,Democratic,,County Central Committee,,Supervisorial,1,3,Taylor Loser,1,Democratic,10,Precinct,P1,Vote By Mail,false,2,10',
    ].join('\n');

    const read = parseCaCiveraCentralCommitteeCsv(
      ccSpec,
      csv,
      'https://pastresults.contracostavote.gov/api/download_search.csv',
      TODAY,
    );
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows.map((r) => r.holder?.full)).toEqual(['Alex Winner', 'Morgan Second']);
    expect(read.rows.map((r) => r.holder?.full)).not.toContain('Taylor Loser');
    expect(read.rows[0]).toMatchObject({
      party: 'democratic',
      officeTitle: 'County Central Committee Member',
      seat: 'Supervisorial District 1',
      termStart: '2024-03-05',
      termEnd: '2028-03-07',
    });
    for (const r of read.rows) expect(rowCarriesContact(r)).toBe(false);
  });

  it('deduplicates Sonoma Electionwide - Total vs component channels and holds cutoff ties', () => {
    const sonomaSpec = CA_CIVERA_PARTY_SPECS[2];
    if (!sonomaSpec) throw new Error('missing Sonoma spec');
    const csv = [
      CSV_HEADER,
      // Contest 381: 1 seat, clear winner Carol Taylor with Electionwide - Total + component channels
      '381,2024-03-05,Presidential Primary,Democratic,,Democratic Party County Central Committee,,Supervisorial,1st,1,Carol Taylor,1,Democratic,10,Precinct,100002,Cumulative - Total,false,1,0',
      '381,2024-03-05,Presidential Primary,Democratic,,Democratic Party County Central Committee,,Supervisorial,1st,1,Carol Taylor,1,Democratic,10,Precinct,100002,Electionwide - Total,true,1,10396',
      '381,2024-03-05,Presidential Primary,Democratic,,Democratic Party County Central Committee,,Supervisorial,1st,1,Carol Taylor,1,Democratic,10,Precinct,100002,Vote by Mail,true,1,10095',
      '381,2024-03-05,Presidential Primary,Democratic,,Democratic Party County Central Committee,,Supervisorial,1st,1,Carol Taylor,1,Democratic,10,Precinct,100002,Vote Center,false,1,222',
      '381,2024-03-05,Presidential Primary,Democratic,,Democratic Party County Central Committee,,Supervisorial,1st,2,Jordan Runnerup,1,Democratic,10,Precinct,100002,Electionwide - Total,false,1,8000',
      '381,2024-03-05,Presidential Primary,Democratic,,Democratic Party County Central Committee,,Supervisorial,1st,2,Jordan Runnerup,1,Democratic,10,Precinct,100002,Vote by Mail,false,1,7800',
      // Contest 382: 1 seat, exact tie -> both held
      '382,2024-03-05,Presidential Primary,Republican,,Republican Party County Central Committee,,Supervisorial,3rd,3,Casey Tiedone,2,Republican,10,Precinct,100002,Electionwide - Total,false,1,500',
      '382,2024-03-05,Presidential Primary,Republican,,Republican Party County Central Committee,,Supervisorial,3rd,4,Riley Tiedtwo,2,Republican,10,Precinct,100002,Electionwide - Total,false,1,500',
    ].join('\n');

    const read = parseCaCiveraCentralCommitteeCsv(
      sonomaSpec,
      csv,
      'https://electionstats.sonomacounty.ca.gov/api/download_search.csv',
      TODAY,
    );
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(1);
    expect(read.rows[0]?.holder?.full).toBe('Carol Taylor');
    expect(read.rows[0]?.quote).toContain('(10396 votes)');
    expect(read.rows[0]?.quote).not.toContain('20713');
  });
});
