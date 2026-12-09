import { describe, expect, it } from 'vitest';
import { fixtureFilingRow } from '../../../testing/filings.ts';
import type { ParseContext } from '../../types.ts';
import {
  mdContestTexts,
  mdCountyOfContest,
  mdElectionOfListUrl,
  mdIsoDate,
  mdLabelAndDate,
  resolveMdElection,
  standing,
} from './layout.ts';
import type { MdList } from './layout.ts';
import { MD_SBE_STATUS, mdParty } from './status-map.ts';

const STATEWIDE: MdList = {
  source: 'md-sbe-statewide',
  part: 'statewide',
  csvUrl:
    'https://elections.maryland.gov/elections/2026/general_candidates/2026_GG_statewide_candidatelist.csv',
  pageUrl:
    'https://elections.maryland.gov/elections/2026/general_candidates/2026_GG_statewide_candidatelist.html',
};
const LOCAL: MdList = { ...STATEWIDE, source: 'md-sbe-local', part: 'local' };

function election(date: string, kind: 'primary' | 'general', party: string | null = null) {
  return {
    key: `fixture|${date}|${kind}|${party ?? ''}`,
    officeSlug: 'fixture',
    date,
    kind,
    party,
  };
}

const CONTEXT: ParseContext = {
  state: 'MD',
  today: '2026-11-29',
  checkedAt: '2026-11-29T00:00:00.000Z',
  jurisdictions: [],
  districts: [],
  offices: [],
  elections: [
    election('2026-05-04', 'general'),
    election('2026-06-23', 'primary', 'democratic'),
    election('2026-06-23', 'primary', 'republican'),
    election('2026-11-03', 'general'),
    election('2028-04-25', 'primary', 'democratic'),
  ],
  tracks: [],
  officeholders: [],
};

describe("the Maryland list's shared reading", () => {
  it('reads the dates and labels of the status and filing cells', () => {
    expect(mdIsoDate('02/23/2026')).toBe('2026-02-23');
    expect(mdIsoDate('02/30/2026')).toBeNull();
    expect(mdIsoDate('2026-02-23')).toBeNull();
    expect(mdLabelAndDate('Withdrawn - 02/19/2026')).toEqual({
      label: 'Withdrawn',
      date: '2026-02-19',
    });
    expect(mdLabelAndDate('Active')).toEqual({ label: 'Active', date: null });
    expect(mdLabelAndDate('Designated by Central Committee - 07/31/2026')).toEqual({
      label: 'Designated by Central Committee',
      date: '2026-07-31',
    });
    expect(
      mdLabelAndDate('Failed to Submit Required Number of Signatures - 08/11/2026').label,
    ).toBe('Failed to Submit Required Number of Signatures');
  });

  it('the election is the one the file name names', () => {
    expect(mdElectionOfListUrl(STATEWIDE.csvUrl)).toEqual({ year: '2026', kind: 'general' });
    expect(
      mdElectionOfListUrl(
        'https://elections.maryland.gov/elections/2026/Primary_candidates/2026_GP_all_counties_candidatelist.csv',
      ),
    ).toEqual({ year: '2026', kind: 'primary' });
    expect(
      mdElectionOfListUrl('https://elections.maryland.gov/elections/2026/candidates.csv'),
    ).toBeNull();
    expect(resolveMdElection({ year: '2026', kind: 'general' }, CONTEXT)).toBe('2026-11-03');
    expect(resolveMdElection({ year: '2026', kind: 'primary' }, CONTEXT)).toBe('2026-06-23');
    expect(resolveMdElection({ year: '2030', kind: 'general' }, CONTEXT)).toBeNull();
    // Two primary dates in one year name no one date.
    const twoPrimaries = {
      ...CONTEXT,
      elections: [...CONTEXT.elections, election('2026-09-08', 'primary')],
    };
    expect(resolveMdElection({ year: '2026', kind: 'primary' }, twoPrimaries)).toBeNull();
  });

  it('writes the office, district and county texts of a row', () => {
    expect(mdCountyOfContest('Allegany')).toBe('Allegany County');
    expect(mdCountyOfContest('Baltimore City')).toBe('Baltimore City');
    expect(mdCountyOfContest('Baltimore County')).toBe('Baltimore County');
    expect(mdCountyOfContest("Saint Mary's")).toBe("Saint Mary's County");
    expect(mdCountyOfContest('Councilmanic District 2')).toBeNull();
    expect(
      mdContestTexts(STATEWIDE, 'Governor / Lt. Governor', 'State Of Maryland', 'Frederick County'),
    ).toEqual({
      office_text: 'Governor / Lt. Governor',
      district_text: null,
      jurisdiction_text: null,
    });
    expect(mdContestTexts(LOCAL, 'Sheriff', 'Kent', 'Kent County')).toEqual({
      office_text: 'Sheriff, Kent County',
      district_text: null,
      jurisdiction_text: 'Kent County',
    });
    expect(
      mdContestTexts(LOCAL, 'County Council', 'Councilmanic District 5', 'Howard County'),
    ).toEqual({
      office_text: 'County Council, Councilmanic District 5, Howard County',
      district_text: 'Councilmanic District 5',
      jurisdiction_text: 'Howard County',
    });
    expect(mdContestTexts(LOCAL, 'County Council', 'Councilmanic District 5', '')).toEqual({
      office_text: 'County Council, Councilmanic District 5',
      district_text: 'Councilmanic District 5',
      jurisdiction_text: null,
    });
  });

  it('keeps the standing one of two rows of one filing key', () => {
    const filed = fixtureFilingRow({ status: 'filed', filed_on: '2026-08-20' });
    const failed = fixtureFilingRow({ status: 'disqualified', filed_on: '2026-06-01' });
    const withdrawn = fixtureFilingRow({ status: 'withdrawn', filed_on: '2026-02-19' });
    expect(standing(filed, failed)).toBe(filed);
    expect(standing(failed, filed)).toBe(filed);
    expect(standing(withdrawn, failed)).toBe(failed);
    expect(standing(failed, { ...failed })).toBe(failed);
    expect(standing(filed, { ...filed, filed_on: '2026-08-21' })).toBeNull();
    expect(standing(failed, { ...withdrawn, filed_on: '2026-06-01' })).toBeNull();
    expect(standing(failed, { ...withdrawn, filed_on: null })).toBeNull();
  });

  it('maps every status label by meaning and reads the party cells', () => {
    expect([...MD_SBE_STATUS.keys()].sort()).toEqual([
      'active',
      'deceased',
      'declined',
      'disqualified',
      'failed to submit required number of signatures',
      'withdrawn',
    ]);
    expect(mdParty('Unaffiliated')).toBe('independent');
    expect(mdParty('Judicial')).toBeNull();
    expect(mdParty(' Other Candidates ')).toBeNull();
    expect(mdParty('Non-Partisan')).toBeNull();
    expect(mdParty('')).toBeNull();
    expect(mdParty('Libertarian')).toBe('libertarian');
  });
});
