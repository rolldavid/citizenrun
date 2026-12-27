import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  VT_TOWN_MEETINGS,
  VT_TOWN_MEETINGS_BASE_URL,
  VT_TOWN_MEETINGS_INDEX_URL,
  classifyVtTownContest,
  formatVtCandidateName,
  normalizeVtTownUnit,
  parseVtContestTermYears,
  parseVtTownMeetingResults,
  parseVtTownMeetingsIndex,
  readVtTownMeetings,
  vtTownMeetingTermEnd,
} from './vt-town-meetings-2026.ts';
import { rowCarriesContact } from './types.ts';

function mockContext(
  responses: Readonly<Record<string, { readonly status?: number; readonly body?: unknown }>>,
  today = '2026-12-27',
): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today,
    now: new Date(`${today}T12:00:00.000Z`),
    bucket: {
      getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
    },
    fetcher: {
      fetch: (req: { url: string }) => {
        const entry = responses[req.url];
        if (entry === undefined) {
          return Promise.resolve({ kind: 'error', status: 404, reason: 'http_status' });
        }
        if (entry.status !== undefined && entry.status >= 400) {
          return Promise.resolve({ kind: 'error', status: entry.status, reason: 'http_status' });
        }
        const key = `mock:${req.url}`;
        const raw =
          typeof entry.body === 'string' ? entry.body : JSON.stringify(entry.body ?? null);
        bytesByKey.set(key, new Uint8Array(Buffer.from(raw, 'utf8')));
        return Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          cacheKey: key,
          contentType: 'application/json',
        });
      },
    },
  } as unknown as RunContext;
}

describe('vt-town-meetings-2026', () => {
  it('computes exact Town Meeting Day term ends from printed term lengths', () => {
    expect(vtTownMeetingTermEnd('2026-03-03', 1)).toBe('2027-03-02');
    expect(vtTownMeetingTermEnd('2026-03-03', 2)).toBe('2028-03-06');
    expect(vtTownMeetingTermEnd('2026-03-03', 3)).toBe('2029-03-05');
    expect(vtTownMeetingTermEnd('2026-03-03', 4)).toBe('2030-03-04');
    expect(vtTownMeetingTermEnd('2026-03-03', 5)).toBe('2031-03-03');
    expect(vtTownMeetingTermEnd('2026-03-03', 0)).toBeNull();
    expect(vtTownMeetingTermEnd('bad-date', 1)).toBeNull();
  });

  it('parses printed term lengths including unexpired remainder terms conservatively', () => {
    expect(parseVtContestTermYears('SELECTBOARD - 3 YEARS')).toBe(3);
    expect(parseVtContestTermYears('TOWN MODERATOR - 1 YEAR')).toBe(1);
    expect(parseVtContestTermYears('AUDITOR - SEAT 2 (1 YEAR REMAINS) - 3 YEARS')).toBe(1);
    expect(parseVtContestTermYears('SELECT BOARD 1 YEAR OF A 2 YEAR TERM - 2 YEARS')).toBe(1);
    expect(parseVtContestTermYears('LISTER - 2 YEARS REMAINING OF 3 YEAR TERM - 1 YEAR')).toBe(1);
    expect(
      parseVtContestTermYears(
        'SELECTBOARD - REMAINDER OF THREE-YEAR TERM - TWO (2) YEARS - 2 YEARS',
      ),
    ).toBe(2);
    expect(parseVtContestTermYears('LISTER 2/YR REMAINING - 2 YEARS')).toBe(2);
    expect(parseVtContestTermYears('TOWN CLERK')).toBeNull();
  });

  it('classifies the seven target Vermont town meeting offices and excludes non-target contests', () => {
    expect(classifyVtTownContest('SELECTBOARD MEMBER #2 - 2 YEARS', 'BRADFORD')).toEqual([
      {
        officeTitle: 'Selectboard',
        bodyName: 'Selectboard',
        seat: 'Seat 2',
        unitName: 'Bradford town',
        unitKind: 'township',
      },
    ]);
    expect(classifyVtTownContest('TOWN CLERK/TREASURER - 3 YEARS', 'WALLINGFORD')).toEqual([
      {
        officeTitle: 'Town Clerk',
        bodyName: null,
        seat: null,
        unitName: 'Wallingford town',
        unitKind: 'township',
      },
      {
        officeTitle: 'Town Treasurer',
        bodyName: null,
        seat: null,
        unitName: 'Wallingford town',
        unitKind: 'township',
      },
    ]);
    expect(classifyVtTownContest('LISTER - 3 YEARS', 'PLAINFIELD')).toEqual([
      {
        officeTitle: 'Lister',
        bodyName: null,
        seat: null,
        unitName: 'Plainfield town',
        unitKind: 'township',
      },
    ]);
    expect(classifyVtTownContest('AUDITOR - 3 YEARS', 'EAST MONTPELIER')).toEqual([
      {
        officeTitle: 'Town Auditor',
        bodyName: null,
        seat: null,
        unitName: 'East Montpelier town',
        unitKind: 'township',
      },
    ]);
    expect(classifyVtTownContest('TOWN MODERATOR - 1 YEAR', 'ROXBURY')).toEqual([
      {
        officeTitle: 'Town Moderator',
        bodyName: null,
        seat: null,
        unitName: 'Roxbury town',
        unitKind: 'township',
      },
    ]);
    expect(
      classifyVtTownContest(
        'MILL RIVER UNIFIED UNION SCHOOL DISTRICT DIRECTOR - 3 YEARS',
        'WALLINGFORD',
      ),
    ).toEqual([
      {
        officeTitle: 'School Director',
        bodyName: 'Board of School Directors',
        seat: null,
        unitName: 'Mill River Unified Union School District',
        unitKind: 'school_district',
      },
    ]);

    // Exclusions: school clerks/moderators, villages, development corps, delinquent tax collectors
    expect(classifyVtTownContest('SCHOOL DISTRICT CLERK - 1 YEAR', 'ROXBURY')).toEqual([]);
    expect(classifyVtTownContest('SCHOOL MODERATOR - 1 YEAR', 'ROXBURY')).toEqual([]);
    expect(
      classifyVtTownContest(
        'GEORGIA INDUSTRIAL DEVELOPMENT CORPORATION DIRECTOR - 3 YEARS',
        'GEORGIA',
      ),
    ).toEqual([]);
    expect(classifyVtTownContest('DELINQUENT TAX COLLECTOR - 1 YEAR', 'WALLINGFORD')).toEqual([]);
    expect(classifyVtTownContest('VILLAGE TRUSTEE - 3 YEARS', 'POULTNEY')).toEqual([]);
  });

  it('formats uppercase Vermont candidate names and normalizes towns vs cities', () => {
    expect(formatVtCandidateName('KATHRYN "KATHY" LUZADER')).toBe('Kathryn "Kathy" Luzader');
    expect(formatVtCandidateName('STANLEY JANOVSKY JR')).toBe('Stanley Janovsky, Jr.');
    expect(formatVtCandidateName('MICHAEL O. DUANE')).toBe('Michael O. Duane');
    expect(formatVtCandidateName('OTHER WRITEIN')).toBeNull();
    expect(formatVtCandidateName('BLANK')).toBeNull();

    expect(normalizeVtTownUnit('NEWPORT CITY')).toEqual({
      name: 'Newport city',
      baseName: 'Newport',
      kind: 'city',
    });
    expect(normalizeVtTownUnit('NEWPORT TOWN')).toEqual({
      name: 'Newport town',
      baseName: 'Newport',
      kind: 'township',
    });
  });

  it('filters elections.json to spring town meetings on or before readOn', () => {
    const entries = parseVtTownMeetingsIndex(
      [
        {
          electionGuid: '380286b9-f70c-4778-8496-95378139d57a',
          electionName: 'TOWN MEETING',
          electionDate: '2026-03-03T00:00:00',
          electionCategoryCode: 'L',
          electionTypeCode: 'L',
          isStateWideElection: false,
          isGeneralElection: false,
          electionYear: 2026,
          town: 'WALLINGFORD',
        },
        {
          electionGuid: '42183000-c509-40cc-961a-c92186f68b2e',
          electionName: '2026 JP ELECTION',
          electionDate: '2026-11-03T00:00:00',
          electionCategoryCode: 'L',
          electionTypeCode: 'PGS',
          isStateWideElection: false,
          isGeneralElection: false,
          electionYear: 2026,
          town: 'BARTON',
        },
        {
          electionGuid: '11111111-1111-4111-8111-111111111111',
          electionName: 'FUTURE TOWN MEETING',
          electionDate: '2027-03-02T00:00:00',
          electionCategoryCode: 'L',
          electionTypeCode: 'L',
          isStateWideElection: false,
          isGeneralElection: false,
          electionYear: 2027,
          town: 'WALLINGFORD',
        },
      ],
      '2026-12-27',
    );
    expect(entries).toHaveLength(1);
    expect(entries?.[0]).toMatchObject({
      town: 'WALLINGFORD',
      electionDate: '2026-03-03',
      url: `${VT_TOWN_MEETINGS_BASE_URL}380286b9-f70c-4778-8496-95378139d57a-t.json`,
    });
  });

  it('keeps only explicit isWinner candidates with positive votes, drops expired 1-year terms, and skips towns without winner marks', () => {
    const sampleTown = {
      d: [
        {
          o: [
            {
              tn: 'MAPLETON',
              on: 'TOWN MODERATOR - 1 YEAR',
              vf: 1,
              bq: null,
              cs: [
                {
                  rc: [
                    { cid: 1, cn: 'MORGAN ALDER', vc: 184, isWinner: true, isWriteIn: false },
                    { cid: 2, cn: 'MORGAN ALDER', vc: 0, isWinner: true, isWriteIn: false },
                    { cid: 3, cn: 'CASEY STONE', vc: 42, isWinner: false, isWriteIn: false },
                  ],
                  wc: [{ cid: 0, cn: 'OTHER WRITEIN', vc: 2, isWinner: false, isWriteIn: true }],
                },
              ],
            },
            {
              tn: 'MAPLETON',
              on: 'SELECTBOARD - 3 YEARS',
              vf: 1,
              bq: null,
              cs: [
                {
                  rc: [{ cid: 4, cn: 'AVERY BIRCH', vc: 210, isWinner: true, isWriteIn: false }],
                  wc: [],
                },
              ],
            },
            {
              tn: 'MAPLETON',
              on: 'SCHOOL DIRECTOR - 2 YEARS',
              vf: 1,
              bq: null,
              cs: [
                {
                  rc: [{ cid: 5, cn: 'JORDAN CEDAR', vc: 195, isWinner: true, isWriteIn: false }],
                  wc: [],
                },
              ],
            },
            {
              tn: 'MAPLETON',
              on: 'ARTICLE 1 BUDGET',
              vf: 1,
              bq: 'Shall the town approve the budget?',
              cs: [],
            },
          ],
        },
      ],
    };

    const active = parseVtTownMeetingResults(sampleTown, {
      town: 'MAPLETON',
      electionDate: '2026-03-03',
      sourceUrl: `${VT_TOWN_MEETINGS_BASE_URL}aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa-t.json`,
      readOn: '2026-12-27',
    });
    expect(active?.skippedNoWinnerMarks).toBe(false);
    expect(active?.rows).toHaveLength(3);
    expect(
      active?.rows.map((r) => [r.officeTitle, r.holder?.full, r.termYears, r.termEnd]),
    ).toEqual([
      ['Town Moderator', 'Morgan Alder', 1, '2027-03-02'],
      ['Selectboard', 'Avery Birch', 3, '2029-03-05'],
      ['School Director', 'Jordan Cedar', 2, '2028-03-06'],
    ]);
    expect(active?.rows.every((r) => !rowCarriesContact(r))).toBe(true);

    // Date guard: after 2027-03-02, the 1-year Moderator term is expired and dropped, while 2-year and 3-year remain.
    const afterNextTownMeeting = parseVtTownMeetingResults(sampleTown, {
      town: 'MAPLETON',
      electionDate: '2026-03-03',
      sourceUrl: `${VT_TOWN_MEETINGS_BASE_URL}aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa-t.json`,
      readOn: '2027-03-03',
    });
    expect(afterNextTownMeeting?.rows.map((r) => [r.officeTitle, r.termEnd])).toEqual([
      ['Selectboard', '2029-03-05'],
      ['School Director', '2028-03-06'],
    ]);

    // Town with zero isWinner marks (like Washington) is skipped cleanly without guessing from votes.
    const noWinnerMarks = parseVtTownMeetingResults(
      {
        d: [
          {
            o: [
              {
                tn: 'WASHINGTON',
                on: 'SELECTBOARD - 3 YEARS',
                vf: 1,
                bq: null,
                cs: [
                  {
                    rc: [{ cid: 10, cn: 'TAYLOR ELM', vc: 120, isWinner: false }],
                    wc: [],
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        town: 'WASHINGTON',
        electionDate: '2026-03-03',
        sourceUrl: `${VT_TOWN_MEETINGS_BASE_URL}bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb-t.json`,
        readOn: '2026-12-27',
      },
    );
    expect(noWinnerMarks?.skippedNoWinnerMarks).toBe(true);
    expect(noWinnerMarks?.rows).toEqual([]);
  });

  it('reads end-to-end through RunContext while tolerating 404 town files', async () => {
    const goodGuid = '380286b9-f70c-4778-8496-95378139d57a';
    const missingGuid = '99999999-9999-4999-8999-999999999999';
    const ctx = mockContext({
      [VT_TOWN_MEETINGS_INDEX_URL]: {
        body: [
          {
            electionGuid: goodGuid,
            electionName: 'TOWN MEETING',
            electionDate: '2026-03-03T00:00:00',
            electionCategoryCode: 'L',
            electionTypeCode: 'L',
            isStateWideElection: false,
            isGeneralElection: false,
            electionYear: 2026,
            town: 'WALLINGFORD',
          },
          {
            electionGuid: missingGuid,
            electionName: 'TOWN MEETING',
            electionDate: '2026-03-03T00:00:00',
            electionCategoryCode: 'L',
            electionTypeCode: 'L',
            isStateWideElection: false,
            isGeneralElection: false,
            electionYear: 2026,
            town: 'MISSINGTOWN',
          },
        ],
      },
      [`${VT_TOWN_MEETINGS_BASE_URL}${goodGuid}-t.json`]: {
        body: {
          d: [
            {
              o: [
                {
                  tn: 'WALLINGFORD',
                  on: 'LISTER - 3 YEARS',
                  vf: 1,
                  bq: null,
                  cs: [{ rc: [{ cid: 1, cn: 'RILEY OAK', vc: 211, isWinner: true }], wc: [] }],
                },
              ],
            },
          ],
        },
      },
      [`${VT_TOWN_MEETINGS_BASE_URL}${missingGuid}-t.json`]: { status: 404 },
    });

    const res = await readVtTownMeetings(ctx);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.directory).toBe(VT_TOWN_MEETINGS.key);
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0]).toMatchObject({
      unit: { state: 'VT', name: 'Wallingford town', kind: 'township', county: null },
      officeTitle: 'Lister',
      holder: { full: 'Riley Oak', first: 'Riley', last: 'Oak' },
      termYears: 3,
      termEnd: '2029-03-05',
    });
    expect(res.failed).toEqual([`${VT_TOWN_MEETINGS_BASE_URL}${missingGuid}-t.json`]);
    expect(res.counts.droppedContact).toBe(0);
  });
});
