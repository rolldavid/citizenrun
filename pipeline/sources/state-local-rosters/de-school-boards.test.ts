import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  DE_SCHOOL_BOARDS,
  DE_SCHOOL_BOARDS_URL,
  DE_SCHOOL_DISTRICT_COUNT,
  DE_SCHOOL_SEAT_COUNT,
  canonicalDeSchoolDistrict,
  discoverDeSchoolCertificateLinks,
  extractDePdfPages,
  mergeDeSchoolBoardsWithCertificates,
  parseDeSchoolBoardsJson,
  parseDeSchoolBoardsMeta,
  parseDeSchoolCertificatePages,
  parseDeSchoolScheduleHtml,
  readDeSchoolBoards,
  sameDePersonName,
} from './de-school-boards.ts';
import type { DePdfPage, DeSchoolCertificateContest } from './de-school-boards.ts';

const FIXTURES = join(import.meta.dirname, '..', '__fixtures__', 'state-local-rosters', 'de');

function mockContext(
  responses: Readonly<Record<string, { status: number; body: string }>>,
): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-27',
    now: new Date('2026-12-27T12:00:00.000Z'),
    bucket: {
      getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
    },
    fetcher: {
      fetch: (req: { url: string }) => {
        const match = responses[req.url];
        if (match === undefined) return Promise.resolve({ kind: 'error', status: 404 });
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(match.body));
        return Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: key,
          contentType: 'application/json',
        });
      },
    },
  } as unknown as RunContext;
}

describe('Delaware school boards open-data & certificates adapter', () => {
  it('canonicalizes Delaware school district names including Red Clay Consolidated and cross-county markers', () => {
    expect(canonicalDeSchoolDistrict('Red Clay')).toBe('Red Clay Consolidated School District');
    expect(canonicalDeSchoolDistrict('Colonial')).toBe('Colonial School District');
    expect(canonicalDeSchoolDistrict('Indian River')).toBe('Indian River School District');
    expect(canonicalDeSchoolDistrict('Smyrna**')).toBe('Smyrna School District');
    expect(canonicalDeSchoolDistrict('Milford**')).toBe('Milford School District');
    expect(canonicalDeSchoolDistrict('Woodbridge**')).toBe('Woodbridge School District');
    expect(canonicalDeSchoolDistrict('caesarrodney')).toBe('Caesar Rodney School District');
  });

  it('matches Delaware person names across initials, suffixes, nicknames, and spelling variants', () => {
    expect(sameDePersonName('David Failing', 'Dave Failing')).toBe(true);
    expect(sameDePersonName('Mike Marasco', 'Michael A Marasco')).toBe(true);
    expect(sameDePersonName('Johnathan Snow', 'Jonathan Snow')).toBe(true);
    expect(sameDePersonName('Brent Nichols', 'D. Brent Nichols')).toBe(true);
    expect(sameDePersonName('David B. Nichols', 'D. Brent Nichols')).toBe(true);
    expect(sameDePersonName('Cynthia McKenzie', 'Cynthia “Cindy” McKenzie')).toBe(true);
    expect(sameDePersonName('John Skrobot III', 'John Skrobot')).toBe(true);
    expect(sameDePersonName('Kristen Bruce', 'Kimberly Stock')).toBe(false);
  });

  it('parses district, dual-member, and deduplicated at-large board members cleanly', () => {
    const payload = JSON.stringify([
      {
        objectid: '1',
        name: 'Red Clay',
        nom_dist: 'A',
        district_board_member_1: 'Dr. Jordan Mercer',
      },
      {
        objectid: '2',
        name: 'Milford',
        nom_dist: 'A',
        district_board_member_1: 'Casey M. Vance',
        at_large_board_member_1: 'Morgan Quinn-Reyes',
      },
      {
        objectid: '3',
        name: 'Milford',
        nom_dist: 'B',
        district_board_member_1: 'Taylor Ellis, Sr.',
        at_large_board_member_1: 'Morgan Quinn-Reyes',
      },
      {
        objectid: '4',
        name: 'Indian River',
        nom_dist: '1',
        district_board_member_1: 'Avery Parker',
        district_board_member_2: 'Riley Rowan',
      },
    ]);
    const parsed = parseDeSchoolBoardsJson(
      payload,
      { sourceUrl: DE_SCHOOL_BOARDS_URL, readOn: '2026-12-27' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.unit.name, r.seat, r.holder?.full])).toEqual([
      ['Indian River School District', 'District 1', 'Avery Parker'],
      ['Indian River School District', 'District 1', 'Riley Rowan'],
      ['Milford School District', 'At-Large', 'Morgan Quinn-Reyes'],
      ['Milford School District', 'District A', 'Casey M. Vance'],
      ['Milford School District', 'District B', 'Taylor Ellis, Sr.'],
      ['Red Clay Consolidated School District', 'District A', 'Jordan Mercer'],
    ]);
  });

  it('fails closed when fewer than all 16 Delaware school districts are returned', async () => {
    const payload = JSON.stringify([
      {
        objectid: '1',
        name: 'Colonial',
        nom_dist: 'A',
        district_board_member_1: 'Jordan Mercer',
      },
    ]);
    const ctx = mockContext({ [DE_SCHOOL_BOARDS_URL]: { status: 200, body: payload } });
    expect(await readDeSchoolBoards(ctx)).toEqual({
      kind: 'format',
      directory: DE_SCHOOL_BOARDS.key,
      url: DE_SCHOOL_BOARDS_URL,
    });
  });

  it('extracts and parses the official Laurel double-slash May 2026 certificate PDF via unpdf', async () => {
    const sample = await readSavedSample(
      join(FIXTURES, 'certs-2026', 'lr_mbr2026_results_nocontest.pdf'),
    );
    const pages = await extractDePdfPages(sample.bytes);
    const contests = parseDeSchoolCertificatePages(pages, sample.meta.url);
    expect(contests).toHaveLength(2);
    expect(contests.map((c) => [c.district, c.seat, c.termEnd, c.winners[0]?.name])).toEqual([
      ['Laurel School District', 'At-Large', '2030-06-30', 'D. Brent Nichols'],
      ['Laurel School District', 'At-Large', '2030-06-30', 'Zack Whaley'],
    ]);
  });

  it('parses all 97 seats and 26 May 2027 elections from the official Delaware schedule HTML', async () => {
    const sample = await readSavedSample(join(FIXTURES, 'schedule.html'));
    const html = new TextDecoder('utf-8').decode(sample.bytes);
    const schedule = parseDeSchoolScheduleHtml(html);
    expect(schedule).not.toBeNull();
    expect(schedule?.updatedOn).toBe('2026-11-16');
    expect(schedule?.rows).toHaveLength(DE_SCHOOL_SEAT_COUNT);

    const districts = new Set(schedule?.rows.map((r) => r.district));
    expect(districts.size).toBe(DE_SCHOOL_DISTRICT_COUNT);

    // 26 seats across all 16 districts vote on May 11, 2027.
    const voting2027 = schedule?.rows.filter((r) => r.electionYears[0] === 2027) ?? [];
    expect(voting2027).toHaveLength(26);
    expect(new Set(voting2027.map((r) => r.district)).size).toBe(DE_SCHOOL_DISTRICT_COUNT);

    // Single star marks a short-term unexpired balance (Red Clay B*, Woodbridge At-Large*),
    // whereas double star on Smyrna**, Milford**, Woodbridge** marks a two-county district.
    const redClayB = schedule?.rows.find(
      (r) => r.district === 'Red Clay Consolidated School District' && r.seat === 'District B',
    );
    expect(redClayB?.electionYears).toEqual([2027, 2029, 2033]);
    expect(redClayB?.shortTermYears).toEqual([2027]);

    const smyrnaRows = schedule?.rows.filter((r) => r.district === 'Smyrna School District') ?? [];
    expect(smyrnaRows).toHaveLength(5);
    expect(smyrnaRows.every((r) => r.shortTermYears.length === 0)).toBe(true);
  });

  it('reconciles all 19 May 2026 certificates (34 winners, 11 replacements, Red Clay B vacancy) against stale May 1 open data', async () => {
    const [openDataSample, openMetaSample, scheduleSample, resultsSample] = await Promise.all([
      readSavedSample(join(FIXTURES, 'gg3c-fpf3-data.json')),
      readSavedSample(join(FIXTURES, 'gg3c-fpf3-meta.json')),
      readSavedSample(join(FIXTURES, 'schedule.html')),
      readSavedSample(join(FIXTURES, 'results-links.html')),
    ]);

    const openUpdatedOn = parseDeSchoolBoardsMeta(
      new TextDecoder('utf-8').decode(openMetaSample.bytes),
    );
    expect(openUpdatedOn).toBe('2026-05-01');

    const openParsed = parseDeSchoolBoardsJson(
      new TextDecoder('utf-8').decode(openDataSample.bytes),
      { sourceUrl: DE_SCHOOL_BOARDS_URL, readOn: '2026-12-27', asOf: openUpdatedOn },
    );
    expect(openParsed?.rows).toHaveLength(97);

    const schedule = parseDeSchoolScheduleHtml(
      new TextDecoder('utf-8').decode(scheduleSample.bytes),
    );
    expect(schedule).not.toBeNull();

    const resultsHtml = new TextDecoder('utf-8').decode(resultsSample.bytes);
    const links2026 = discoverDeSchoolCertificateLinks(resultsHtml, 2026);
    expect(links2026).toHaveLength(19);
    expect(
      links2026.some((l) =>
        l.url.includes('/school//laurel/board/2026/lr_mbr2026_results_nocontest.pdf'),
      ),
    ).toBe(true);
    expect(links2026.every((l) => !l.url.includes('/referenda/'))).toBe(true);

    const certificates: DeSchoolCertificateContest[] = [];
    for (const link of links2026) {
      const fn = link.url.split('/').pop() ?? '';
      const itemSample = await readSavedSample(join(FIXTURES, 'certs-2026', `${fn}.items.json`));
      const pages = JSON.parse(new TextDecoder('utf-8').decode(itemSample.bytes)) as DePdfPage[];
      const parsed = parseDeSchoolCertificatePages(pages, link.url, link.district);
      expect(parsed.length, fn).toBeGreaterThan(0);
      certificates.push(...parsed);
    }

    // 34 certified winners across the 19 May 2026 certificates.
    const totalWinners = certificates.reduce((sum, c) => sum + c.winners.length, 0);
    expect(totalWinners).toBe(34);

    // Load 2021/2022 prior-cycle certificates for the 4 at-large boards with retiring incumbents.
    const priorDistricts = new Set([
      'Delmar School District',
      'Laurel School District',
      'Milford School District',
      'Smyrna School District',
    ]);
    const priorExpiringHolders = new Map<string, string[]>();
    for (const year of [2021, 2022]) {
      for (const link of discoverDeSchoolCertificateLinks(resultsHtml, year)) {
        if (!priorDistricts.has(link.district)) continue;
        const pathname = new URL(link.url).pathname;
        const fn = pathname.replace(/^\//, '').replace(/\//g, '_');
        const itemSample = await readSavedSample(join(FIXTURES, 'certs-prior', `${fn}.items.json`));
        const pages = JSON.parse(new TextDecoder('utf-8').decode(itemSample.bytes)) as DePdfPage[];
        for (const contest of parseDeSchoolCertificatePages(pages, link.url, link.district)) {
          if (contest.seat !== 'At-Large') continue;
          const expectedEnd = contest.termEnd ?? '2026-06-30';
          if (expectedEnd !== '2026-06-30') continue;
          const key = `${contest.district}|At-Large`;
          const list = priorExpiringHolders.get(key) ?? [];
          for (const w of contest.winners) list.push(w.name);
          priorExpiringHolders.set(key, list);
        }
      }
    }

    const openRows = openParsed?.rows ?? [];
    const merged = mergeDeSchoolBoardsWithCertificates({
      openDataRows: openRows,
      openDataUpdatedOn: openUpdatedOn,
      certificates,
      priorExpiringHolders,
      schedule,
      readOn: '2026-12-27',
      today: '2026-12-27',
    });

    expect(merged.stats).toEqual({
      certifiedWinnersApplied: 34,
      replacedIncumbents: 11,
      vacatedShortTermSeats: 1,
      priorCycleExpirationsDropped: 5,
      totalRows: 96,
    });
    expect(merged.unread).toEqual([
      'vacant_short_term_scheduled:Red Clay Consolidated School District | District B',
    ]);

    const holderNames = (district: string, seat?: string) =>
      merged.rows
        .filter((r) => r.unit.name === district && (seat === undefined || r.seat === seat))
        .map((r) => r.holder?.full);

    // All 11 newly elected May 2026 winners replace the 11 stale May 1 open-data members:
    expect(holderNames('Appoquinimink School District', 'At-Large')).toEqual([
      'Britney Mumford',
      'Elena Brenner',
      'Norm Abrams',
      'Tashiba Graham',
      'Tim Higgins',
    ]);
    expect(holderNames('Brandywine School District', 'District F')).toEqual(['Kristen Bruce']);
    expect(holderNames('Christina School District', 'District G')).toEqual(['Lauren Sawin']);
    expect(holderNames('Colonial School District', 'District F')).toEqual(['Dawn L. Green']);
    expect(holderNames('Delmar School District', 'At-Large')).toEqual([
      'Jordan Johnson',
      'Neil Baker',
      'Raymond T. Vincent',
      'Russell R. Smart',
      'Shane T. Bowden',
    ]);
    expect(holderNames('Laurel School District', 'At-Large')).toEqual([
      'D. Brent Nichols',
      'Jana Pugh',
      'Kim Ralph',
      'Sabrina Isler',
      'Zack Whaley',
    ]);
    expect(holderNames('Milford School District', 'At-Large')).toEqual([
      'Ashlee Connell',
      'Sara E. Hale',
      'Yanelle Powell',
    ]);
    expect(holderNames('Red Clay Consolidated School District', 'District C')).toEqual([
      'Jenny Howard',
    ]);
    expect(holderNames('Smyrna School District', 'At-Large')).toEqual([
      'Aaron Weisenberger',
      'Bobbi Jo Webber',
      'Christopher Scuse',
      'Jonathan Snow',
      'Robert Sebastiano',
    ]);

    // Red Clay Consolidated District B (Devon Hynson won County Council District 10 on Dec 8)
    // is omitted as vacant / unknown until the board appointment or May 2027 short-term election.
    expect(holderNames('Red Clay Consolidated School District', 'District B')).toEqual([]);

    // Short-term 2026 winners carry their exact scheduled term end from schedule.html:
    const christinaA = merged.rows.find(
      (r) => r.unit.name === 'Christina School District' && r.seat === 'District A',
    );
    expect(christinaA?.holder?.full).toBe('Celita Cherry');
    expect(christinaA?.termEnd).toBe('2029-06-30');
    expect(christinaA?.electionYears).toEqual([2029, 2033]);

    const colonialG = merged.rows.find(
      (r) => r.unit.name === 'Colonial School District' && r.seat === 'District G',
    );
    expect(colonialG?.holder?.full).toBe('Carlos Dipres');
    expect(colonialG?.termEnd).toBe('2028-06-30');
    expect(colonialG?.electionYears).toEqual([2028, 2032]);

    // Before July 1, 2026 term commencement, open-data incumbents remain seated (certificates do not
    // prematurely unseat incumbents whose terms run through June 30, 2026).
    const beforeJuly1 = mergeDeSchoolBoardsWithCertificates({
      openDataRows: openRows,
      openDataUpdatedOn: openUpdatedOn,
      certificates,
      priorExpiringHolders,
      schedule,
      readOn: '2026-06-15',
      today: '2026-06-15',
    });
    expect(beforeJuly1.stats.certifiedWinnersApplied).toBe(0);
    expect(
      beforeJuly1.rows.find(
        (r) => r.unit.name === 'Brandywine School District' && r.seat === 'District F',
      )?.holder?.full,
    ).toBe('Kimberly Stock');

    // If open data is updated AFTER the May 12, 2026 election, certificates do not override it.
    const freshOpenData = mergeDeSchoolBoardsWithCertificates({
      openDataRows: openRows,
      openDataUpdatedOn: '2026-07-15',
      certificates,
      priorExpiringHolders,
      schedule,
      readOn: '2026-12-27',
      today: '2026-12-27',
    });
    expect(freshOpenData.stats.certifiedWinnersApplied).toBe(0);
  });
});
