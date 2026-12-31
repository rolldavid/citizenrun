import type { BJurisdiction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { putRawSnapshot } from '../../filings/raw-snapshot.ts';
import {
  OK_FILINGS_EXTRACT_URL,
  OK_FILINGS_SOURCE_ID,
  OK_FILINGS_STATE,
} from '../../filings/adapters/ok-filings/adapter.ts';
import type { FetchRequest, StreamResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  OK_SCHOOL_BOARDS,
  SOURCE_IDS,
  extractOkSchoolBoardPage,
  guardOkUnopposedWithBoardPages,
  isBotChallengeHtml,
  isStaleSchoolBoardPage,
  joinOkSchoolBoardWithFilings,
  okBoardPersonMatches,
  okDistrictCountyKey,
  okSchoolBoardTargetsFromUnits,
  readOkSchoolBoards,
  readOkSchoolBoardsForState,
  trimSmartSitesMenu,
  verifyOkSoleFilersWithBoardRoster,
} from './ok-school-boards.ts';
import { rowCarriesContact } from './types.ts';

function csvLine(cells: readonly string[]): string {
  return cells.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(',');
}

const HEADER = [
  'filing_county',
  'office_code',
  'filing_date',
  'type_description',
  'office_type',
  'polit_aff_desc',
  'office_description',
  'entity_name',
  'removal_date',
  'removal_reason',
  'first_name',
  'middle_name',
  'last_name',
  'suffix',
  'phone',
  'email',
  'address',
];

function makeCsvBytes(rows: readonly (readonly string[])[]): Uint8Array {
  const text = [csvLine(HEADER), ...rows.map(csvLine)].join('\r\n') + '\r\n';
  return new TextEncoder().encode(text);
}

function makeFakeRunContext(
  responses: ReadonlyMap<string, { readonly status: number; readonly body: string }>,
  today = '2027-01-15',
): RunContext {
  return {
    today,
    now: new Date(`${today}T12:00:00.000Z`),
    fetcher: {
      async stream(
        req: FetchRequest,
        consume: (body: AsyncIterable<Uint8Array>) => Promise<'done' | 'abort'>,
      ): Promise<StreamResult> {
        const entry = responses.get(req.url);
        if (entry === undefined) {
          return { kind: 'error', status: 404, reason: 'http_status' };
        }
        if (entry.status === 403) {
          return { kind: 'challenge', status: 403 };
        }
        const bytes = new TextEncoder().encode(entry.body);
        const iterable: AsyncIterable<Uint8Array> = {
          [Symbol.asyncIterator]() {
            let done = false;
            return {
              next() {
                if (done) {
                  return Promise.resolve({ value: undefined, done: true });
                }
                done = true;
                return Promise.resolve({ value: bytes, done: false });
              },
            };
          },
        };
        await consume(iterable);
        return {
          kind: 'streamed',
          status: entry.status,
          finalUrl: req.url,
          aborted: false,
          bytes: bytes.byteLength,
        };
      },
    },
  } as unknown as RunContext;
}

describe('ok-school-boards', () => {
  it('declares its registered source metadata and county-disambiguated join keys', () => {
    expect(SOURCE_IDS).toEqual(['ok-school-boards']);
    expect(OK_SCHOOL_BOARDS.key).toBe('ok-school-boards');
    expect(OK_SCHOOL_BOARDS.state).toBe('OK');

    expect(okDistrictCountyKey('Carter County', 'Wilson Public Schools I-43')).toBe(
      'carter|wilson',
    );
    expect(okDistrictCountyKey('Okmulgee', 'WILSON PUBLIC SCHOOLS')).toBe('okmulgee|wilson');
    expect(okDistrictCountyKey('Carter', 'Wilson Public Schools')).not.toBe(
      okDistrictCountyKey('Okmulgee', 'Wilson Public Schools'),
    );
  });

  it('matches nicknames carefully while refusing conflicting first names or bare words', () => {
    expect(okBoardPersonMatches('Brooks, William A', 'Bill Brooks')).toBe(true);
    expect(okBoardPersonMatches('Lane, Robert Jr.', 'Bob Lane')).toBe(true);
    expect(okBoardPersonMatches('Miller, James', 'Jim Miller')).toBe(true);
    expect(okBoardPersonMatches('Henderson, Thomas', 'Thomas Hendrson')).toBe(true);
    expect(okBoardPersonMatches('Brooks, William', 'Thomas Brooks')).toBe(false);
    expect(okBoardPersonMatches('Carter, Daniel', 'Dana Carter')).toBe(false);
    expect(okBoardPersonMatches('Brooks, William', 'Bill')).toBe(false);
  });

  it('trims Smart Sites menus at skiptocontent, rejects bot checks and stale school-year pages, and accepts current 2026-27 headings', () => {
    const smartSitesHtml = `
      <html>
        <head><title>Lone Grove Public Schools — Board of Education</title></head>
        <body>
          <div class="mega-menu">
            <p>Board President</p><p>Menu Decoy</p>
            <p>District News</p><p>Athletic Calendar</p>
          </div>
          <a id="skiptocontent"></a>
          <h1>2026-27 Board of Education</h1>
          <div class="member"><p>Bill Brooks</p><p>Board President</p><p>bill@school.test</p><p>(580) 555-0101</p><p>123 Private Oak St</p></div>
          <div class="member"><p>Elena Vargas</p><p>Board Vice President</p></div>
          <div class="member"><p>Marcus Patel</p><p>Board Clerk</p></div>
          <div class="member"><p>Clara Foster</p><p>Board Member</p></div>
          <div class="member"><p>Owen Dawson</p><p>Board Member</p></div>
        </body>
      </html>
    `;
    const trimmed = trimSmartSitesMenu(smartSitesHtml);
    expect(trimmed.trimmedAtSkipToContent).toBe(true);
    expect(trimmed.html).not.toContain('Menu Decoy');

    // On 2027-01-15, "2026-27" is the current school year and MUST be accepted.
    expect(isStaleSchoolBoardPage(trimmed.html, '2027-01-15')).toBe(false);
    const extracted = extractOkSchoolBoardPage({
      districtName: 'Lone Grove Public Schools',
      county: 'Carter',
      expectedSeats: 5,
      html: smartSitesHtml,
      sourceUrl: 'https://www.lonegrove.k12.ok.us/board',
      readOn: '2027-01-15',
    });
    expect(extracted.status).toBe('ok');
    expect(extracted.isFullBoard).toBe(true);
    expect(extracted.members.map((m) => m.name)).toEqual([
      'Bill Brooks',
      'Elena Vargas',
      'Marcus Patel',
      'Clara Foster',
      'Owen Dawson',
    ]);
    // Zero personal contact data survives in scrubbed lines.
    expect(extracted.scrubbedLines.join(' ')).not.toMatch(/bill@school\.test|580|123 Private Oak/u);

    // Past school year heading is rejected as stale.
    const staleHtml = smartSitesHtml.replace('2026-27', '2025-26');
    expect(isStaleSchoolBoardPage(staleHtml, '2027-01-15')).toBe(true);
    expect(
      extractOkSchoolBoardPage({
        districtName: 'Lone Grove Public Schools',
        county: 'Carter',
        html: staleHtml,
        sourceUrl: 'https://www.lonegrove.k12.ok.us/board',
        readOn: '2027-01-15',
      }).status,
    ).toBe('stale_page');

    // Cloudflare / bot-check page is refused cleanly without attempting bypass.
    const botHtml =
      '<html><head><title>Just a moment...</title></head><body><div id="cf-browser-verification">Verify you are human</div></body></html>';
    expect(isBotChallengeHtml(botHtml)).toBe(true);
    expect(
      extractOkSchoolBoardPage({
        districtName: 'Lone Grove Public Schools',
        county: 'Carter',
        html: botHtml,
        sourceUrl: 'https://www.lonegrove.k12.ok.us/board',
        readOn: '2027-01-15',
      }).status,
    ).toBe('bot_challenge');
  });

  it('settles exact-1 contested chairs, rejects ambiguous 2+ matches, holds missing sole filers on full boards, and enforces replaced-member unexpired-term guards', () => {
    const filings = makeCsvBytes([
      // Seat 1: Contested 2025 race (William Brooks vs Paul Grant) -> board page shows "Bill Brooks" only -> SETTLED!
      [
        'Carter',
        '01',
        '12/02/2024',
        'Regular',
        'SBI',
        'REP',
        'Office No. 1',
        'Lone Grove Public Schools',
        '',
        '',
        'William',
        '',
        'Brooks',
        '',
        '580-555-0101',
        'william@example.test',
        '10 Elm Rd',
      ],
      [
        'Carter',
        '01',
        '12/03/2024',
        'Regular',
        'SBI',
        'DEM',
        'Office No. 1',
        'Lone Grove Public Schools',
        '',
        '',
        'Paul',
        '',
        'Grant',
        '',
        '',
        '',
        '',
      ],
      // Seat 2: Sole filer 2024 (Elena Vargas) -> confirmed on board page -> CONFIRMED!
      [
        'Carter',
        '02',
        '12/04/2023',
        'Regular',
        'SBI',
        'IND',
        'Office No. 2',
        'Lone Grove Public Schools',
        '',
        '',
        'Elena',
        '',
        'Vargas',
        '',
        '',
        '',
        '',
      ],
      // Seat 3: Sole filer 2025 (Arthur Cole) -> MISSING from full 5-member board page -> HELD (missing_from_full_board_page)!
      [
        'Carter',
        '03',
        '12/02/2024',
        'Regular',
        'SBI',
        'REP',
        'Office No. 3',
        'Lone Grove Public Schools',
        '',
        '',
        'Arthur',
        '',
        'Cole',
        '',
        '',
        '',
        '',
      ],
      // Seat 4: Replaced member! Sole filer 2024 (Jordan Hale), Dec 2026 unexpired filing by Dana Mercer.
      //         Board page shows Dana Mercer (and not Jordan Hale) -> Hale HELD, Mercer CONFIRMED as appointed replacement!
      [
        'Carter',
        '04',
        '12/04/2023',
        'Regular',
        'SBI',
        'REP',
        'Office No. 4',
        'Lone Grove Public Schools',
        '',
        '',
        'Jordan',
        '',
        'Hale',
        '',
        '',
        '',
        '',
      ],
      [
        'Carter',
        '04',
        '12/07/2026',
        'Regular',
        'SBI',
        'DEM',
        'Office No. 4 (Unexpired)',
        'Lone Grove Public Schools',
        '',
        '',
        'Dana',
        '',
        'Mercer',
        '',
        '',
        '',
        '',
      ],
      // Seat 5: Ambiguous contested 2023 race where BOTH candidates (Clara Foster & Owen Dawson)
      //         somehow appear on the board page -> MUST NOT guess; mark ambiguous!
      [
        'Carter',
        '05',
        '12/05/2022',
        'Regular',
        'SBI',
        'REP',
        'Office No. 5',
        'Lone Grove Public Schools',
        '',
        '',
        'Clara',
        '',
        'Foster',
        '',
        '',
        '',
        '',
      ],
      [
        'Carter',
        '05',
        '12/06/2022',
        'Regular',
        'SBI',
        'DEM',
        'Office No. 5',
        'Lone Grove Public Schools',
        '',
        '',
        'Owen',
        '',
        'Dawson',
        '',
        '',
        '',
        '',
      ],
      // Separate county with same district name ("Wilson Public Schools" in Carter vs Okmulgee)
      [
        'Okmulgee',
        '01',
        '12/02/2024',
        'Regular',
        'SBI',
        'REP',
        'Office No. 1',
        'Lone Grove Public Schools',
        '',
        '',
        'Other',
        '',
        'County',
        '',
        '',
        '',
        '',
      ],
    ]);

    const boardHtml = `
      <html><head><title>Lone Grove Public Schools Board of Education</title></head><body><main>
        <h1>2026-27 Board of Education</h1>
        <p>Bill Brooks</p><p>Board President</p><p>bill@lonegrove.test</p><p>580-555-0199</p>
        <p>Elena Vargas</p><p>Board Vice President</p>
        <p>Dana Mercer</p><p>Board Clerk</p>
        <p>Clara Foster</p><p>Board Member</p>
        <p>Owen Dawson</p><p>Board Member</p>
      </main></body></html>
    `;

    const joined = joinOkSchoolBoardWithFilings(
      {
        districtName: 'Lone Grove Public Schools',
        county: 'Carter',
        expectedSeats: 5,
        html: boardHtml,
        sourceUrl: 'https://www.lonegrove.k12.ok.us/board',
        readOn: '2027-01-15',
      },
      filings,
      {
        asOf: '2027-01-15',
        existingPresidentNames: ['William Brooks'],
      },
    );

    expect(joined.pageStatus).toBe('ok');
    expect(joined.isFullBoard).toBe(true);
    expect(joined.droppedContact).toBe(0);
    expect(joined.rows.every((r) => !rowCarriesContact(r))).toBe(true);

    // Seat 1 settled via nickname "Bill Brooks" <-> "Brooks, William", flagged as already shown president.
    expect(joined.settledContests).toEqual([
      expect.objectContaining({
        seatLabel: 'Office No. 1',
        seatNumber: 1,
        candidateName: 'Brooks, William',
        matchedBoardName: 'Bill Brooks',
        electionYear: 2025,
        termEndDate: '2030-04-02',
        alreadyShownAsPresident: true,
      }),
    ]);

    // Seat 2 sole filer confirmed on board page.
    expect(joined.confirmedSoleFilers).toEqual([
      expect.objectContaining({
        seatLabel: 'Office No. 2',
        seatNumber: 2,
        candidateName: 'Vargas, Elena',
        termEndDate: '2029-04-03',
        alreadyShownAsPresident: false,
      }),
    ]);

    // Seat 3 held (missing from full board) & Seat 4 held (unexpired replacement filed).
    expect(joined.heldSoleFilers).toEqual([
      expect.objectContaining({
        seatLabel: 'Office No. 3',
        candidateName: 'Cole, Arthur',
        reason: 'missing_from_full_board_page',
      }),
      expect.objectContaining({
        seatLabel: 'Office No. 4',
        candidateName: 'Hale, Jordan',
        reason: 'unexpired_term_replacement_filed',
      }),
    ]);

    // Seat 4 new unexpired replacement confirmed on current board page without fabricating April date.
    expect(joined.confirmedUnexpiredReplacements).toEqual([
      expect.objectContaining({
        seatLabel: 'Office No. 4',
        candidateName: 'Mercer, Dana',
        matchedBoardName: 'Dana Mercer',
        unexpiredElectionDate: null,
        priorDepartedName: 'Hale, Jordan',
      }),
    ]);

    // Seat 5 ambiguous (both filers matched on page) -> refused rather than guessed.
    expect(joined.ambiguousContests).toEqual([
      expect.objectContaining({
        seatLabel: 'Office No. 5',
        matchedCandidates: ['Foster, Clara', 'Dawson, Owen'],
      }),
    ]);

    // Okmulgee county filing did NOT leak into Carter County district.
    expect(joined.heldSoleFilers.some((h) => h.candidateName.includes('County'))).toBe(false);
    expect(joined.confirmedSoleFilers.some((c) => c.candidateName.includes('County'))).toBe(false);
  });

  it('holds the departed sole filer even when an outdated board page still shows them, and preserves sole filers when a site returns a bot check', () => {
    const filings = makeCsvBytes([
      // District A: Replaced member, but outdated board page still prints old member Jordan Hale.
      [
        'Grady',
        '04',
        '12/04/2023',
        'Regular',
        'SBI',
        'REP',
        'Office No. 4',
        'Amber-Pocasset Public Schools',
        '',
        '',
        'Jordan',
        '',
        'Hale',
        '',
        '',
        '',
        '',
      ],
      [
        'Grady',
        '04',
        '12/07/2026',
        'Regular',
        'SBI',
        'DEM',
        'Office No. 4 (Unexpired)',
        'Amber-Pocasset Public Schools',
        '',
        '',
        'Dana',
        '',
        'Mercer',
        '',
        '',
        '',
        '',
      ],
      // District B: Sole filer on a district whose site answers with a bot challenge -> MUST keep sole filer!
      [
        'Payne',
        '02',
        '12/02/2024',
        'Regular',
        'SBI',
        'IND',
        'Office No. 2',
        'Cushing Public Schools',
        '',
        '',
        'Nadia',
        '',
        'Kim',
        '',
        '',
        '',
        '',
      ],
    ]);

    const outdatedPageHtml = `
      <html><head><title>Amber-Pocasset Public Schools Board of Education</title></head><body><main>
        <p>Jordan Hale</p><p>Board President</p>
        <p>Alice Morgan</p><p>Board Vice President</p>
        <p>Marcus Patel</p><p>Board Clerk</p>
        <p>Clara Foster</p><p>Board Member</p>
        <p>Owen Dawson</p><p>Board Member</p>
      </main></body></html>
    `;
    const botHtml =
      '<html><head><title>Just a moment...</title></head><body>Verify you are human</body></html>';

    const batch = guardOkUnopposedWithBoardPages(
      filings,
      [
        {
          districtName: 'Amber-Pocasset Public Schools',
          county: 'Grady',
          expectedSeats: 5,
          html: outdatedPageHtml,
          sourceUrl: 'https://www.amberpocasset.k12.ok.us/board',
          readOn: '2027-01-20',
        },
        {
          districtName: 'Cushing Public Schools',
          county: 'Payne',
          expectedSeats: 5,
          html: botHtml,
          sourceUrl: 'https://www.cushingtigers.com/board',
          readOn: '2027-01-20',
        },
      ],
      { asOf: '2027-01-20' },
    );

    // Jordan Hale is HELD and NOT retained even though the outdated page still names them;
    // Dana Mercer is NOT seated because the board page does not confirm them.
    expect(batch.retainedSoleFilers.map((o) => o.candidateName)).toEqual(['Kim, Nadia']);
    expect(batch.heldSoleFilers).toEqual([
      expect.objectContaining({
        entityName: 'Amber-Pocasset Public Schools',
        candidateName: 'Hale, Jordan',
        reason: 'unexpired_term_replacement_filed',
      }),
    ]);
    expect(batch.confirmedUnexpiredReplacements).toEqual([]);
    // Outdated page must NOT re-emit Jordan Hale in unmatchedPageMembers rows either.
    expect(batch.rows.some((r) => r.holder?.full === 'Jordan Hale')).toBe(false);
  });

  it('reads public district pages via RunContext, recording bot challenges in refused without bypassing them', async () => {
    const filings = makeCsvBytes([
      [
        'Carter',
        '01',
        '12/02/2024',
        'Regular',
        'SBI',
        'REP',
        'Office No. 1',
        'Wilson Public Schools',
        '',
        '',
        'William',
        '',
        'Brooks',
        '',
        '',
        '',
        '',
      ],
      [
        'Carter',
        '01',
        '12/03/2024',
        'Regular',
        'SBI',
        'DEM',
        'Office No. 1',
        'Wilson Public Schools',
        '',
        '',
        'Paul',
        '',
        'Grant',
        '',
        '',
        '',
        '',
      ],
    ]);

    const okUrl = 'https://www.wilson.k12.ok.us/board';
    const botUrl = 'https://www.blocked.k12.ok.us/board';
    const ctx = makeFakeRunContext(
      new Map([
        [
          okUrl,
          {
            status: 200,
            body: `
              <html><head><title>Wilson Public Schools Board of Education</title></head><body><main>
                <p>Bill Brooks</p><p>Board President</p><p>bill@wilson.test</p>
                <p>Elena Vargas</p><p>Board Vice President</p>
                <p>Marcus Patel</p><p>Board Clerk</p>
              </main></body></html>
            `,
          },
        ],
        [
          botUrl,
          {
            status: 200,
            body: '<html><head><title>Just a moment...</title></head><body>Verify you are human</body></html>',
          },
        ],
      ]),
    );

    const read = await readOkSchoolBoards(
      ctx,
      [
        { districtName: 'Wilson Public Schools', county: 'Carter', url: okUrl },
        { districtName: 'Blocked Public Schools', county: 'Tulsa', url: botUrl },
      ],
      filings,
    );

    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') throw new Error('expected ok');
    expect(read.refused).toEqual([botUrl]);
    expect(read.rows).toHaveLength(3);
    expect(read.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    const settled = read.rows.find((r) => r.holder?.full === 'Bill Brooks');
    expect(settled?.seat).toBe('Office No. 1');
    expect(settled?.termEnd).toBe('2030-04-02');
  });

  it('falls back to board-guard DOM extraction for plain board tables and handles 3-member elementary districts', () => {
    const filings = makeCsvBytes([
      [
        'Lincoln',
        '01',
        '12/02/2024',
        'Regular',
        'SBD',
        'REP',
        'Office No. 1',
        'White Rock Public School',
        '',
        '',
        'Nora',
        '',
        'Keller',
        '',
        '',
        '',
        '',
      ],
      [
        'Lincoln',
        '01',
        '12/03/2024',
        'Regular',
        'SBD',
        'DEM',
        'Office No. 1',
        'White Rock Public School',
        '',
        '',
        'Grant',
        '',
        'Hollis',
        '',
        '',
        '',
        '',
      ],
      [
        'Lincoln',
        '02',
        '12/01/2025',
        'Regular',
        'SBD',
        'IND',
        'Office No. 2',
        'White Rock Public School',
        '',
        '',
        'Victor',
        '',
        'Shaw',
        '',
        '',
        '',
        '',
      ],
    ]);

    // Plain narrative list without uniform role-line offsets (handled by guardBoardPage path).
    const plainBoardHtml = `
      <html>
        <head><title>White Rock Public School — Board of Education</title></head>
        <body>
          <main>
            <h1>White Rock Public School Board of Education</h1>
            <table>
              <tr><td>Nora Keller</td><td>Office No. 1</td><td>2025-2028</td></tr>
              <tr><td>Clara Foster</td><td>Office No. 2</td><td>2026-2029</td></tr>
              <tr><td>Owen Dawson</td><td>Office No. 3</td><td>2024-2027</td></tr>
            </table>
          </main>
        </body>
      </html>
    `;

    const joined = joinOkSchoolBoardWithFilings(
      {
        districtName: 'White Rock Public School',
        county: 'Lincoln',
        officeType: 'SBD',
        expectedSeats: 3,
        html: plainBoardHtml,
        sourceUrl: 'https://www.whiterock.k12.ok.us/board-of-education',
        readOn: '2027-01-15',
      },
      filings,
      { asOf: '2027-01-15' },
    );

    expect(joined.pageStatus).toBe('ok');
    expect(joined.isFullBoard).toBe(true);
    // Elementary 3-year term elected 2025 -> ends 2028-04-04.
    expect(joined.settledContests).toEqual([
      expect.objectContaining({
        seatLabel: 'Office No. 1',
        candidateName: 'Keller, Nora',
        termEndDate: '2028-04-04',
      }),
    ]);
    // Office No. 2 sole filer Victor Shaw is absent from the full 3-member elementary board -> held!
    expect(joined.heldSoleFilers).toEqual([
      expect.objectContaining({
        seatLabel: 'Office No. 2',
        candidateName: 'Shaw, Victor',
        reason: 'missing_from_full_board_page',
        note: 'elected in 2026, no longer on the board page',
      }),
    ]);
  });

  it('handles a replaced member filing again under a new surname, emits Feb 9 / Apr 6 notes, and runs live via readOkSchoolBoardsForState', async () => {
    const filings = makeCsvBytes([
      // Member originally filed as Jane Smith, then filed for unexpired remainder as Jane Johnson.
      [
        'Carter',
        '01',
        '12/01/2025',
        'Regular',
        'SBI',
        'REP',
        'Office No. 1',
        'Lone Grove Public Schools',
        '',
        '',
        'Jane',
        '',
        'Smith',
        '',
        '',
        '',
        '',
      ],
      [
        'Carter',
        '01',
        '12/07/2026',
        'Regular',
        'SBI',
        'REP',
        'Office No. 1 (Unexpired)',
        'Lone Grove Public Schools',
        '',
        '',
        'Jane',
        '',
        'Johnson',
        '',
        '',
        '',
        '',
      ],
    ]);

    // Case A: Board page prints hyphenated new surname "Jane Smith-Johnson" -> old filer held, new surname seated!
    const hyphenPage = `
      <html><head><title>Lone Grove Public Schools Board of Education</title></head><body><main>
        <h1>2026-27 Board of Education</h1>
        <p>Jane Smith-Johnson</p><p>Board President</p>
        <p>Elena Vargas</p><p>Board Vice President</p>
        <p>Marcus Patel</p><p>Board Clerk</p>
        <p>Clara Foster</p><p>Board Member</p>
        <p>Owen Dawson</p><p>Board Member</p>
      </main></body></html>
    `;
    const joinedHyphen = joinOkSchoolBoardWithFilings(
      {
        districtName: 'Lone Grove Public Schools',
        county: 'Carter',
        expectedSeats: 5,
        html: hyphenPage,
        sourceUrl: 'https://www.lonegrove.k12.ok.us/board-of-education',
        readOn: '2027-01-07',
      },
      filings,
      { asOf: '2027-01-07' },
    );
    expect(joinedHyphen.heldSoleFilers).toEqual([
      expect.objectContaining({
        candidateName: 'Smith, Jane',
        reason: 'unexpired_term_replacement_filed',
        primaryElectionDate: '2027-02-09',
        note: 'filled by appointment, primary scheduled 9 February 2027',
      }),
    ]);
    expect(joinedHyphen.confirmedUnexpiredReplacements).toEqual([
      expect.objectContaining({
        candidateName: 'Johnson, Jane',
        matchedBoardName: 'Jane Smith-Johnson',
        unexpiredElectionDate: null,
      }),
    ]);

    // Case B: Board roster verification without page printing new name -> neither old nor new seated!
    const rosterCheck = verifyOkSoleFilersWithBoardRoster(
      filings,
      new Map([
        [
          okDistrictCountyKey('Carter', 'Lone Grove Public Schools'),
          {
            members: ['Elena Vargas', 'Marcus Patel', 'Clara Foster', 'Owen Dawson', 'Paul Grant'],
            isFullBoard: true,
          },
        ],
      ]),
      { asOf: '2027-01-07' },
    );
    expect(rosterCheck.retainedOfficials).toEqual([]);
    expect(rosterCheck.confirmedUnexpiredReplacements).toEqual([]);
    expect(rosterCheck.heldSoleFilers[0]?.note).toBe(
      'filled by appointment, primary scheduled 9 February 2027',
    );

    // Live reader wiring: derives targets from Stage 1 OK school units and reads snapshot from bucket.
    const boardUrl = 'https://www.lonegrove.k12.ok.us/board-of-education';
    const units: readonly BJurisdiction[] = [
      {
        source_key: 'county:40019',
        state: 'OK',
        name: 'Carter County',
        kind: 'county',
        parent_key: 'state:OK',
        website: null,
        population: null,
        census_active: true,
      } as unknown as BJurisdiction,
      {
        source_key: 'school:4018000',
        state: 'OK',
        name: 'Lone Grove Public Schools',
        kind: 'school_district',
        parent_key: 'county:40019',
        website: boardUrl,
        population: null,
        census_active: true,
      } as unknown as BJurisdiction,
    ];
    expect(okSchoolBoardTargetsFromUnits(units)).toEqual([
      { districtName: 'Lone Grove Public Schools', county: 'Carter County', url: boardUrl },
    ]);

    const bucket = createMemoryBucket();
    await putRawSnapshot(bucket, {
      state: OK_FILINGS_STATE,
      source: OK_FILINGS_SOURCE_ID,
      now: new Date('2027-01-07T12:00:00.000Z'),
      ext: 'csv',
      body: filings,
      url: OK_FILINGS_EXTRACT_URL,
      status: 200,
    });
    const baseCtx = makeFakeRunContext(
      new Map([[boardUrl, { status: 200, body: hyphenPage }]]),
      '2027-01-07',
    );
    const liveCtx = { ...baseCtx, bucket } as unknown as RunContext;
    const liveRead = await readOkSchoolBoardsForState(liveCtx, units);
    expect(liveRead.kind).toBe('ok');
    if (liveRead.kind !== 'ok') throw new Error('expected ok');
    expect(liveRead.rows.some((r) => r.holder?.full === 'Jane Smith-Johnson')).toBe(true);
    expect(liveRead.rows.some((r) => r.holder?.full === 'Jane Smith')).toBe(false);
  });

  it('fails closed in verifyOkSoleFilersWithBoardRoster when board roster is missing, partial, stale, or contradictory (CR-83)', () => {
    const filings = makeCsvBytes([
      // District 1: missing roster -> MUST hold (missing_board_roster)
      [
        'Carter',
        '01',
        '12/04/2023',
        'Regular',
        'SBI',
        'REP',
        'Office No. 1',
        'Maple Ridge Public Schools',
        '',
        '',
        'Avery',
        '',
        'Quinn',
        '',
        '',
        '',
        '',
      ],
      // District 2: partial roster (isFullBoard: false) -> MUST hold (partial_board_roster)
      [
        'Carter',
        '02',
        '12/04/2023',
        'Regular',
        'SBI',
        'DEM',
        'Office No. 2',
        'Cedar Creek Public Schools',
        '',
        '',
        'Morgan',
        '',
        'Ellis',
        '',
        '',
        '',
        '',
      ],
      // District 3: stale roster (isStale: true) -> MUST hold (stale_board_roster)
      [
        'Carter',
        '03',
        '12/04/2023',
        'Regular',
        'SBI',
        'IND',
        'Office No. 3',
        'Pine Valley Public Schools',
        '',
        '',
        'Jordan',
        '',
        'Reeves',
        '',
        '',
        '',
        '',
      ],
      // District 4: contradictory full roster (filer absent) -> MUST hold (missing_from_full_board_page)
      [
        'Carter',
        '04',
        '12/04/2023',
        'Regular',
        'SBI',
        'REP',
        'Office No. 4',
        'Birch Hollow Public Schools',
        '',
        '',
        'Taylor',
        '',
        'Vance',
        '',
        '',
        '',
        '',
      ],
      // District 5: confirmed on full non-stale roster -> RETAINED
      [
        'Carter',
        '05',
        '12/04/2023',
        'Regular',
        'SBI',
        'DEM',
        'Office No. 5',
        'Oak Grove Public Schools',
        '',
        '',
        'Casey',
        '',
        'Sutton',
        '',
        '',
        '',
        '',
      ],
    ]);

    const verified = verifyOkSoleFilersWithBoardRoster(
      filings,
      new Map([
        [
          okDistrictCountyKey('Carter', 'Cedar Creek Public Schools'),
          { members: ['Morgan Ellis', 'Robin Park'], isFullBoard: false },
        ],
        [
          okDistrictCountyKey('Carter', 'Pine Valley Public Schools'),
          {
            members: ['Jordan Reeves', 'Robin Park', 'Dana Lin', 'Pat Cole', 'Sam Ortiz'],
            isFullBoard: true,
            isStale: true,
          },
        ],
        [
          okDistrictCountyKey('Carter', 'Birch Hollow Public Schools'),
          {
            members: ['Robin Park', 'Dana Lin', 'Pat Cole', 'Sam Ortiz', 'Alex Grant'],
            isFullBoard: true,
          },
        ],
        [
          okDistrictCountyKey('Carter', 'Oak Grove Public Schools'),
          {
            members: ['Casey Sutton', 'Robin Park', 'Dana Lin', 'Pat Cole', 'Sam Ortiz'],
            isFullBoard: true,
          },
        ],
      ]),
      { asOf: '2027-01-15' },
    );

    expect(verified.retainedOfficials.map((o) => o.candidateName)).toEqual(['Sutton, Casey']);
    expect(verified.heldSoleFilers.map((h) => [h.entityName, h.reason])).toEqual([
      ['Birch Hollow Public Schools', 'missing_from_full_board_page'],
      ['Cedar Creek Public Schools', 'partial_board_roster'],
      ['Maple Ridge Public Schools', 'missing_board_roster'],
      ['Pine Valley Public Schools', 'stale_board_roster'],
    ]);
  });
});
