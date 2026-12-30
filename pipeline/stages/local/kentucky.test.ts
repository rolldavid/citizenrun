import { describe, expect, it } from 'vitest';
import {
  KY_KACO_OFFICIALS,
  KY_KACO_PAGE_URL,
  parseKyKacoWinnersCsv,
} from '../../sources/state-local-rosters/ky-kaco-officials.ts';
import { directoryRow, holderName } from '../../sources/state-local-rosters/types.ts';
import {
  KY_COUNTY_NEW_TERM_START,
  KY_NOV_2026_ELECTION_DATE,
  KY_PVA_NEW_TERM_START,
  kyCertifiedNov2026WinnersByOffice,
  kyKacoRowAcceptedAfterTurnover,
  kyKacoWinnerAgrees,
  reconcileKyKacoWinners,
} from './kentucky.ts';

describe('Kentucky KACo post-turnover seat-by-seat certified winner gate', () => {
  const certifiedWinners = kyCertifiedNov2026WinnersByOffice([
    {
      office_key: 'ky-adair-county-sheriff',
      election_date: KY_NOV_2026_ELECTION_DATE,
      kind: 'general',
      certified: true,
      candidates: [
        { name: 'Larry Russell Bryant', party: 'republican', votes: 5400, winner: true },
        { name: 'Outgoing Sheriff', party: 'democratic', votes: 2100, winner: false },
      ],
    },
    {
      office_key: 'ky-adair-county-judge-executive',
      election_date: KY_NOV_2026_ELECTION_DATE,
      kind: 'general',
      certified: true,
      candidates: [
        { name: 'John Smith Jr.', party: 'republican', votes: 4900, winner: true },
        { name: 'James Smith', party: 'democratic', votes: 3100, winner: false },
      ],
    },
    {
      office_key: 'ky-adair-county-pva',
      election_date: KY_NOV_2026_ELECTION_DATE,
      kind: 'general',
      certified: true,
      candidates: [
        { name: 'New Assessor', party: 'republican', votes: 4500, winner: true },
        { name: 'Old Assessor', party: 'democratic', votes: 2800, winner: false },
      ],
    },
    {
      office_key: 'ky-boone-county-coroner',
      election_date: KY_NOV_2026_ELECTION_DATE,
      kind: 'general',
      certified: false,
      candidates: [{ name: 'Uncertified Leader', party: 'republican', votes: 9000, winner: true }],
    },
    {
      office_key: 'ky-adair-county-magistrate-district-1',
      election_date: KY_NOV_2026_ELECTION_DATE,
      kind: 'general',
      certified: true,
      candidates: [
        { name: 'Winner One', party: 'republican', votes: 900, winner: true },
        { name: 'Defeated Magistrate', party: 'democratic', votes: 400, winner: false },
      ],
    },
  ]);

  it('indexes only certified November 3, 2026 general/special winners', () => {
    expect([...certifiedWinners.keys()].sort()).toEqual([
      'ky-adair-county-judge-executive',
      'ky-adair-county-magistrate-district-1',
      'ky-adair-county-pva',
      'ky-adair-county-sheriff',
    ]);
    expect(certifiedWinners.has('ky-boone-county-coroner')).toBe(false);
  });

  it('requires both first and last name agreement and rejects same-surname relatives and conflicting suffixes', () => {
    const winner = { first: 'John', middle: 'Thomas', last: 'Smith', suffix: 'Jr.' };
    expect(
      kyKacoWinnerAgrees({ first: 'John', middle: null, last: 'Smith', suffix: null }, winner),
    ).toBe(true);
    expect(
      kyKacoWinnerAgrees({ first: 'John', middle: 'T.', last: 'Smith', suffix: 'Jr' }, winner),
    ).toBe(true);
    expect(
      kyKacoWinnerAgrees({ first: 'James', middle: null, last: 'Smith', suffix: null }, winner),
    ).toBe(false);
    expect(
      kyKacoWinnerAgrees({ first: 'John', middle: 'Edward', last: 'Smith', suffix: 'Jr.' }, winner),
    ).toBe(false);
    expect(
      kyKacoWinnerAgrees({ first: 'John', middle: 'Thomas', last: 'Smith', suffix: 'Sr.' }, winner),
    ).toBe(false);
  });

  it('allows sitting KACo rows before January 4, 2027 and filters seat-by-seat from January 4 onward', () => {
    // Before 2027-01-04, outgoing sheriff is still seated.
    expect(
      kyKacoRowAcceptedAfterTurnover({
        today: '2027-01-03',
        officeSlug: 'ky-adair-county-sheriff',
        officeTitle: 'Sheriff',
        holder: { first: 'Outgoing', middle: null, last: 'Sheriff', suffix: null },
        certifiedNov2026Winners: certifiedWinners,
      }),
    ).toBe(true);

    // From 2027-01-04, certified winner is accepted (even with middle initial) while defeated
    // incumbent and same-last-name relative are rejected seat-by-seat.
    expect(
      kyKacoRowAcceptedAfterTurnover({
        today: KY_COUNTY_NEW_TERM_START,
        officeSlug: 'ky-adair-county-sheriff',
        officeTitle: 'Sheriff',
        holder: { first: 'Larry', middle: 'R.', last: 'Bryant', suffix: null },
        certifiedNov2026Winners: certifiedWinners,
      }),
    ).toBe(true);
    expect(
      kyKacoRowAcceptedAfterTurnover({
        today: KY_COUNTY_NEW_TERM_START,
        officeSlug: 'ky-adair-county-sheriff',
        officeTitle: 'Sheriff',
        holder: { first: 'Outgoing', middle: null, last: 'Sheriff', suffix: null },
        certifiedNov2026Winners: certifiedWinners,
      }),
    ).toBe(false);
    expect(
      kyKacoRowAcceptedAfterTurnover({
        today: '2027-01-15',
        officeSlug: 'ky-adair-county-judge-executive',
        officeTitle: 'Judge/Executive',
        holder: { first: 'James', middle: null, last: 'Smith', suffix: null },
        certifiedNov2026Winners: certifiedWinners,
      }),
    ).toBe(false);

    // Seat with no certified November 2026 winner (e.g. off-cycle Commonwealth's Attorney or
    // uncertified Boone County Coroner) passes through.
    expect(
      kyKacoRowAcceptedAfterTurnover({
        today: '2027-01-15',
        officeSlug: 'ky-boone-county-coroner',
        officeTitle: 'Coroner',
        holder: { first: 'Sitting', middle: null, last: 'Coroner', suffix: null },
        certifiedNov2026Winners: certifiedWinners,
      }),
    ).toBe(true);

    // Property Valuation Administrator terms turn over on December 7, 2026.
    expect(
      kyKacoRowAcceptedAfterTurnover({
        today: '2026-12-06',
        officeSlug: 'ky-adair-county-pva',
        officeTitle: 'Property Valuation Administrator',
        holder: { first: 'Old', middle: null, last: 'Assessor', suffix: null },
        certifiedNov2026Winners: certifiedWinners,
      }),
    ).toBe(true);
    expect(
      kyKacoRowAcceptedAfterTurnover({
        today: KY_PVA_NEW_TERM_START,
        officeSlug: 'ky-adair-county-pva',
        officeTitle: 'Property Valuation Administrator',
        holder: { first: 'Old', middle: null, last: 'Assessor', suffix: null },
        certifiedNov2026Winners: certifiedWinners,
      }),
    ).toBe(false);
    expect(
      kyKacoRowAcceptedAfterTurnover({
        today: KY_PVA_NEW_TERM_START,
        officeSlug: 'ky-adair-county-pva',
        officeTitle: 'Property Valuation Administrator',
        holder: { first: 'New', middle: null, last: 'Assessor', suffix: null },
        certifiedNov2026Winners: certifiedWinners,
      }),
    ).toBe(true);

    // County-commission placeholder checks against certified county-commission district winners.
    expect(
      kyKacoRowAcceptedAfterTurnover({
        today: KY_COUNTY_NEW_TERM_START,
        officeSlug: 'ky-adair-county-magistrate',
        officeTitle: 'Magistrate',
        holder: { first: 'Defeated', middle: null, last: 'Magistrate', suffix: null },
        certifiedNov2026Winners: certifiedWinners,
        fallbackOfficeSlugs: ['ky-adair-county-magistrate-district-1'],
      }),
    ).toBe(false);
    expect(
      kyKacoRowAcceptedAfterTurnover({
        today: KY_COUNTY_NEW_TERM_START,
        officeSlug: 'ky-adair-county-magistrate',
        officeTitle: 'Magistrate',
        holder: { first: 'Winner', middle: null, last: 'One', suffix: null },
        certifiedNov2026Winners: certifiedWinners,
        fallbackOfficeSlugs: ['ky-adair-county-magistrate-district-1'],
      }),
    ).toBe(true);
  });

  it('preserves re-elected magistrates with nickname/initial variations and holds unproven Bourbon County same-surname pairs', () => {
    expect(
      kyKacoWinnerAgrees(
        { first: 'Greg', middle: null, last: 'Caldwell', suffix: null, full: 'Greg Caldwell' },
        {
          first: 'Gregory',
          middle: null,
          last: 'Caldwell',
          suffix: null,
          full: 'Gregory Caldwell',
        },
      ),
    ).toBe(true);
    expect(
      kyKacoWinnerAgrees(
        { first: 'Jimmy', middle: null, last: 'Sloan', suffix: null, full: 'Jimmy Sloan' },
        {
          first: 'James',
          middle: null,
          last: 'Sloan',
          suffix: null,
          full: 'James "Jimmy" Sloan',
          nickname: 'Jimmy',
        },
      ),
    ).toBe(true);
    expect(
      kyKacoWinnerAgrees(
        { first: 'Todd', middle: null, last: 'Earlywine', suffix: null, full: 'Todd Earlywine' },
        {
          first: 'Travis',
          middle: null,
          last: 'Earlywine',
          suffix: null,
          full: 'Travis Earlywine',
        },
      ),
    ).toBe(false);

    const winnersCsv = [
      'county,office,district,name,party,marked_incumbent',
      'Adair,Magistrate,Dist. 1,Gregory Mercer,Republican,True',
      'Adair,Magistrate,Dist. 2,"James ""Jimmy"" Sloan",Republican,True',
      'Adair,Magistrate,Dist. 3,Casey Quinn,Republican,False',
      'Bourbon,Magistrate,Dist. 1,Travis Earlywine,Republican,False',
      'Kenton,Commissioner,Dist. 1,Morgan Vance,Republican,True',
    ].join('\n');
    const parsedWinners = parseKyKacoWinnersCsv(
      winnersCsv,
      { readOn: '2026-12-26' },
      { minCounties: 3 },
    );
    expect(parsedWinners).not.toBeNull();

    const makeDirRow = (county: string, officeTitle: string, name: string) =>
      directoryRow({
        directory: KY_KACO_OFFICIALS.key,
        unit: { state: 'KY', name: county, kind: 'county', county: null },
        officeTitle,
        bodyName: 'Fiscal Court',
        holder: holderName(name),
        selection: 'elected',
        sourceUrl: KY_KACO_PAGE_URL,
        quote: `${county} | ${officeTitle} | ${name}`,
        readOn: '2026-12-26',
      });

    const directoryRows = [
      makeDirRow('Adair County', 'Magistrate', 'Greg Mercer'),
      makeDirRow('Adair County', 'Magistrate', 'Jimmy Sloan'),
      makeDirRow('Adair County', 'Magistrate', 'Outgoing Former'),
      makeDirRow('Bourbon County', 'Magistrate', 'Todd Earlywine'),
    ];

    const pre = reconcileKyKacoWinners({
      today: '2027-01-03',
      directoryRows,
      winners: parsedWinners?.winners ?? [],
    });
    expect(pre.keptDirectoryRows).toHaveLength(4);
    expect(pre.activeDatedWinnerRows).toHaveLength(0);
    expect(pre.ambiguousHolds).toEqual([]);

    const post = reconcileKyKacoWinners({
      today: '2027-01-05',
      directoryRows,
      winners: parsedWinners?.winners ?? [],
    });
    expect(post.reelectedCount).toBe(2);
    expect(post.replacedCount).toBe(1);
    expect(post.keptDirectoryRows.map((r) => r.holder?.full)).toEqual([
      'Greg Mercer',
      'Jimmy Sloan',
    ]);
    expect(post.ambiguousHolds).toEqual([
      {
        county: 'Bourbon County',
        officeTitle: 'Magistrate',
        directoryName: 'Todd Earlywine',
        winnerName: 'Travis Earlywine',
      },
    ]);
    expect(
      post.activeDatedWinnerRows.map((r) => [
        r.unit.name,
        r.officeTitle,
        r.seat,
        r.holder?.full,
        r.termStart,
      ]),
    ).toEqual([
      ['Adair County', 'Magistrate', 'District 1', 'Gregory Mercer', '2027-01-04'],
      ['Adair County', 'Magistrate', 'District 2', 'James "Jimmy" Sloan', '2027-01-04'],
      ['Adair County', 'Magistrate', 'District 3', 'Casey Quinn', '2027-01-04'],
      ['Kenton County', 'Commissioner', 'District 1', 'Morgan Vance', '2027-01-04'],
    ]);
  });
});
