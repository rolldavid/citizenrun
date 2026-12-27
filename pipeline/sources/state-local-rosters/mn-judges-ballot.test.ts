import { describe, expect, it } from 'vitest';
import type { BOffice } from '@citizenrun/shared';
import type { OfficeRefRow } from '../../stages/shared/office-ref.ts';
import { stateJudgeSeatsBatch2 } from '../../stages/local/state-judges-batch2.ts';
import type { RosterRead, StoredDirectories } from '../../stages/local/state.ts';
import { parseMnElectionFolder } from '../state-results/mn.ts';
import {
  MN_CFB_OFFICIALS,
  MN_CFB_VIEWER_URL,
  parseMnCfbOfficialsJson,
} from './mn-cfb-officials.ts';
import {
  assertSingleMnJudicialSource,
  joinMnJudgesWithBallots,
  mnJoinedJudgesToDirectoryRows,
  mnJudicialTermDates,
  parseMnJudicialBallotFile,
  parseMnJudicialContestTitle,
} from './mn-judges-ballot.ts';

function mediaLine(
  officeId: string,
  officeName: string,
  candidate: string,
  votes: number,
  total: number,
): string {
  // 16-column MN SOS semicolon media row (col 7 = candidate name, col 8 = suffix).
  return [
    'MN',
    '27',
    '',
    officeId,
    officeName,
    '',
    '',
    candidate,
    '',
    '',
    'NP',
    '10',
    '10',
    String(votes),
    '100.00',
    String(total),
  ].join(';');
}

describe('Minnesota judicial ballot join and single-file guard', () => {
  it('computes exact statutory six-year term boundaries for 2022, 2024, and 2026', () => {
    expect(mnJudicialTermDates(2022)).toEqual({ termStart: '2023-01-02', termEnd: '2029-01-01' });
    expect(mnJudicialTermDates(2024)).toEqual({ termStart: '2025-01-06', termEnd: '2031-01-06' });
    expect(mnJudicialTermDates(2026)).toEqual({ termStart: '2027-01-04', termEnd: '2033-01-03' });
  });

  it('refuses reading both allracesbycounty.txt and cntyRaces.txt or judicialdst.txt for the same election date', () => {
    expect(() => {
      assertSingleMnJudicialSource(['judicialdst']);
    }).not.toThrow();
    expect(() => {
      assertSingleMnJudicialSource(['allracesbycounty']);
    }).not.toThrow();
    expect(() => {
      assertSingleMnJudicialSource(['allracesbycounty', 'judicialdst']);
    }).toThrow(/never read both/i);
    expect(() => {
      assertSingleMnJudicialSource(['allracesbycounty', 'cntyRaces']);
    }).toThrow(/never read both/i);

    expect(() =>
      parseMnElectionFolder({
        date: '2026-11-03',
        allRacesByCounty: mediaLine('0401', 'County Commissioner District 1', 'Alex Doe', 100, 100),
        cntyRaces: mediaLine('0401', 'County Commissioner District 1', 'Alex Doe', 100, 100),
      }),
    ).toThrow(/never read both/i);
  });

  it('parses judicialdst titles and joins CFB official list with 2022/2024/2026 ballots cleanly', () => {
    expect(parseMnJudicialContestTitle('Judge - 4th District Court 35')).toEqual({
      officeTitle: 'Judge of the District Court, Fourth Judicial District',
      seatNumber: 35,
    });
    expect(parseMnJudicialContestTitle('Associate Justice - Supreme Court 2')).toEqual({
      officeTitle: 'Associate Justice of the Minnesota Supreme Court',
      seatNumber: 2,
    });

    const cfb = parseMnCfbOfficialsJson(
      {
        data: [
          {
            agency_name: '4th Judicial District',
            office_title: 'District Court Judge',
            official_name: 'Miller, Elena',
          },
          {
            agency_name: '4th Judicial District',
            office_title: 'District Court Judge',
            official_name: 'Appointed Never Ballot',
          },
          {
            agency_name: '4th Judicial District',
            office_title: 'District Court Judge',
            official_name: 'Outgoing Judge',
          },
        ],
      },
      { sourceUrl: MN_CFB_VIEWER_URL, readOn: '2026-12-26' },
    );
    expect(cfb).not.toBeNull();
    if (!cfb) return;

    const ballot2022 = parseMnJudicialBallotFile({
      content: mediaLine('0701', 'Judge - 4th District Court 12', 'Elena Miller', 240100, 242000),
      electionDate: '2022-11-08',
      fileKind: 'judicialdst',
    });
    const ballot2024 = parseMnJudicialBallotFile({
      content: mediaLine('0702', 'Judge - 4th District Court 35', 'Outgoing Judge', 210000, 212000),
      electionDate: '2024-11-05',
      fileKind: 'judicialdst',
    });
    const ballot2026 = parseMnJudicialBallotFile({
      content: mediaLine('0702', 'Judge - 4th District Court 35', 'New Winner', 225500, 390000),
      electionDate: '2026-11-03',
      fileKind: 'judicialdst',
    });

    // Before 2027-01-04: 2026 winner is incoming `elect`; Outgoing Judge still sits.
    const beforeTermStart = joinMnJudgesWithBallots({
      cfbRows: cfb.rows,
      ballotFiles: [
        { electionDate: '2022-11-08', fileKind: 'judicialdst', winners: ballot2022 },
        { electionDate: '2024-11-05', fileKind: 'judicialdst', winners: ballot2024 },
        { electionDate: '2026-11-03', fileKind: 'judicialdst', winners: ballot2026 },
      ],
      today: '2027-01-03',
    });
    expect(beforeTermStart.find((j) => j.holderName === 'Elena Miller')).toMatchObject({
      seatNumber: 12,
      seatLabel: 'Seat 12',
      votes: 240100,
      termEnd: '2029-01-01',
      status: 'seated',
    });
    expect(beforeTermStart.find((j) => j.holderName === 'Appointed Never Ballot')).toMatchObject({
      seatNumber: null,
      termEnd: null,
      status: 'seated',
      basis: 'cfb_appointed_only',
    });
    expect(beforeTermStart.find((j) => j.holderName === 'New Winner')).toMatchObject({
      seatNumber: 35,
      status: 'elect',
      takesOfficeOn: '2027-01-04',
      termEnd: '2033-01-03',
    });

    // On 2027-01-04: 2026 winner replaces Outgoing Judge in Seat 35 even while CFB lags.
    const onTermStart = joinMnJudgesWithBallots({
      cfbRows: cfb.rows,
      ballotFiles: [
        { electionDate: '2022-11-08', fileKind: 'judicialdst', winners: ballot2022 },
        { electionDate: '2024-11-05', fileKind: 'judicialdst', winners: ballot2024 },
        { electionDate: '2026-11-03', fileKind: 'judicialdst', winners: ballot2026 },
      ],
      today: '2027-01-04',
    });
    expect(onTermStart.find((j) => j.holderName === 'Outgoing Judge')).toBeUndefined();
    expect(onTermStart.find((j) => j.holderName === 'New Winner')).toMatchObject({
      seatNumber: 35,
      status: 'seated',
      takesOfficeOn: null,
      termEnd: '2033-01-03',
    });

    // Directory rows place cleanly via stateJudgeSeatsBatch2 preserving seat labels and termEnd.
    const dirRows = mnJoinedJudgesToDirectoryRows(onTermStart, MN_CFB_OFFICIALS.key, '2027-01-04');
    const office = {
      slug: 'mn-4th-judicial-district-court-judge',
      source_key: 'mn-4th-judicial-district-court-judge',
      jurisdiction_key: 'state:MN',
      district_key: 'county_union:MN:court-judicial-district-4',
      office_type_id: 'trial-judge',
      title: 'Judge of the District Court, Fourth Judicial District',
      seats: 60,
      body_size: 60,
      term_years: 6,
      partisan: false,
      placeholder: false,
    } as BOffice;
    const ref = {
      slug: office.slug,
      jurisdiction_key: 'state:MN',
      jurisdiction_kind: 'state',
      district_key: office.district_key,
      county_geoid: null,
      office_type_id: 'trial-judge',
      template_key: 'district-court-judge-4',
      origin: 's04-expand',
      seats: 60,
      body_size: 60,
      template_seats: 60,
      term_years: 6,
      partisan: false,
      party: null,
      stagger_group: null,
      schedule: 'mn_court_state',
      track_set: 'mn_court_district',
    } as OfficeRefRow;

    const read: RosterRead<StoredDirectories> = {
      state: 'MN',
      source: 'directories',
      read_on: '2027-01-04',
      read_at: '2027-01-04T12:00:00.000Z',
      payload: {
        outcomes: { [MN_CFB_OFFICIALS.key]: 'ok' },
        rows: dirRows.map((r) => ({
          directory: r.directory,
          unit_name: r.unit.name,
          unit_kind: r.unit.kind,
          office_title: r.officeTitle,
          body_name: r.bodyName,
          seat: r.seat,
          name: r.holder?.full ?? null,
          first: r.holder?.first ?? null,
          middle: r.holder?.middle ?? null,
          last: r.holder?.last ?? null,
          suffix: r.holder?.suffix ?? null,
          role: r.role,
          term_start: r.termStart,
          term_end: r.termEnd,
          term_years: r.termYears,
          body_size: r.bodySize,
          meeting_schedule: r.meetingSchedule,
          unit_site: r.unitSite,
          body_page: r.bodyPage,
          source_url: r.sourceUrl,
          quote: r.quote,
          read_on: r.readOn,
        })),
      },
    };

    const placed = stateJudgeSeatsBatch2({
      read,
      now: new Date('2027-01-04T18:00:00.000Z'),
      refs: [ref],
      records: new Map([[office.slug, office]]),
      units: [],
      blocked: new Set(),
    });
    expect(placed).toHaveLength(3);
    expect(placed.find((h) => h.name === 'Elena Miller')).toMatchObject({
      officeKey: office.slug,
      seatLabel: 'Seat 12',
      termEnd: '2029-01-01',
    });
    expect(placed.find((h) => h.name === 'New Winner')).toMatchObject({
      officeKey: office.slug,
      seatLabel: 'Seat 35',
      termEnd: '2033-01-03',
    });
  });
});
