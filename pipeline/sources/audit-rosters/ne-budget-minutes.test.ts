import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { NE_AUDITOR_INDEX_URL } from './ne-auditor-reports.ts';
import {
  DEFAULT_NE_BUDGET_MAX_REPORTS,
  NE_BUDGET_MINUTES,
  NE_BUDGET_MINUTES_KEY,
  NE_BUDGET_SUBTYPE_AIRPORT,
  NE_BUDGET_SUBTYPE_CEMETERY,
  NE_BUDGET_SUBTYPE_CITIES_AND_VILLAGES,
  NE_BUDGET_SUBTYPE_FIRE,
  NE_BUDGET_SUBTYPE_HEALTH_CARE,
  NE_BUDGET_SUBTYPE_ROAD,
  SOURCE_IDS,
  activeNeBudgetYear,
  applyPostRollFireMeetingVote,
  buildNeBudgetIndexBody,
  classifyNeBudgetEntity,
  corroborateNeVillageBudgetRows,
  extractNeBudgetBoardFromPages,
  extractNeBudgetPdfPages,
  hasMinutesVoteLineAgreement,
  mergeNeBudgetMinutesRows,
  parseNeBudgetIndexHtml,
  priorNeBudgetYears,
  readNeBudgetMinutes,
  resolveFireBoardAcrossBudgetYears,
  type BrokenNeBudgetLink,
} from './ne-budget-minutes.ts';
import { directoryRow } from '../state-local-rosters/types.ts';

const TEST_TODAY = '2026-12-28';

function makeBudgetIndexHtml(
  rows: readonly {
    county: string;
    type: string;
    name: string;
    year: string;
    url: string;
  }[],
): string {
  const trs = rows
    .map(
      (r) =>
        `<tr><td>${r.county}</td><td>${r.type}</td><td>${r.name}</td><td>${r.year}</td><td><a href="${r.url}">PDF</a></td></tr>`,
    )
    .join('\n');
  return `<html><body><table>
    <thead><tr>
      <th>County Name</th><th>Type of Subdivision</th><th>Name of Subdivision</th><th>Year</th><th>Link to Report if Available</th>
    </tr></thead>
    <tbody>${trs}</tbody>
  </table></body></html>`;
}

function makeStreamingFetcher(
  bucket: ReturnType<typeof createMemoryBucket>,
  handler: (req: Parameters<Fetcher['stream']>[0]) => {
    readonly status?: number;
    readonly contentType?: string;
    readonly body: Uint8Array | string;
    readonly finalUrl?: string;
  },
): { readonly fetcher: Fetcher; readonly calls: Parameters<Fetcher['stream']>[0][] } {
  const calls: Parameters<Fetcher['stream']>[0][] = [];
  const base = fakeFetcher(bucket, {});
  const fetcher: Fetcher = {
    ...base,
    async stream(req, consume) {
      calls.push(req);
      const ans = handler(req);
      const bytes =
        typeof ans.body === 'string' ? Buffer.from(ans.body, 'utf8') : Buffer.from(ans.body);
      const status = ans.status ?? 200;
      const contentType = ans.contentType ?? 'application/pdf';
      const outcome = await consume(Readable.from([bytes]), {
        status,
        contentType,
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes.byteLength,
      });
      return {
        kind: 'streamed',
        finalUrl: ans.finalUrl ?? req.url,
        status,
        contentType: ans.contentType ?? 'application/pdf',
        bytes: bytes.byteLength,
        aborted: outcome === 'abort',
      };
    },
  };
  return { fetcher, calls };
}

describe('ne-budget-minutes', () => {
  it('computes active Nebraska budget year, builds POST payloads, and parses index HTML', () => {
    expect(SOURCE_IDS).toEqual(['ne-budget-minutes']);
    expect(NE_BUDGET_MINUTES.key).toBe(NE_BUDGET_MINUTES_KEY);
    expect(activeNeBudgetYear('2026-10-15')).toBe('2026-2027');
    expect(activeNeBudgetYear('2027-02-01')).toBe('2026-2027');

    const bodyText = new TextDecoder().decode(
      buildNeBudgetIndexBody({ year: '2026-2027', subtype: NE_BUDGET_SUBTYPE_FIRE, csv: 0 }),
    );
    expect(bodyText).toContain('type=budget');
    expect(bodyText).toContain('year=2026-2027');
    expect(bodyText).toContain('subtype=Fire+Districts');
    expect(bodyText).toContain('csv=0');

    const html = makeBudgetIndexHtml([
      {
        county: 'Saunders County',
        type: NE_BUDGET_SUBTYPE_FIRE,
        name: 'Cedar Creek Rural Fire District',
        year: '2026-2027',
        url: 'https://auditors.nebraska.gov/Budgets_Filed/2027/Cedar_Creek_Fire_B2627.pdf',
      },
      {
        county: 'Garden County',
        type: NE_BUDGET_SUBTYPE_CEMETERY,
        name: 'Meadowbrook Cemetery District',
        year: '2026-2027',
        url: 'https://auditors.nebraska.gov/Budgets_Filed/2027/Meadowbrook_Cemetery_B2627.pdf',
      },
    ]);
    const parsed = parseNeBudgetIndexHtml(html);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({
      county: 'Saunders',
      subdivisionType: NE_BUDGET_SUBTYPE_FIRE,
      entityName: 'Cedar Creek Rural Fire District',
      budgetYear: '2026-2027',
    });
  });

  it('classifies elected districts and excludes appointed health departments, Warren Memorial city hospital, and Omaha Airport Authority', () => {
    expect(classifyNeBudgetEntity(NE_BUDGET_SUBTYPE_FIRE, 'Pine Valley Fire District')).toBe(
      'fire',
    );
    expect(classifyNeBudgetEntity(NE_BUDGET_SUBTYPE_CEMETERY, 'Oak Hill Cemetery District')).toBe(
      'cemetery',
    );
    expect(classifyNeBudgetEntity(NE_BUDGET_SUBTYPE_AIRPORT, 'Platte Airport Authority')).toBe(
      'airport',
    );
    expect(classifyNeBudgetEntity(NE_BUDGET_SUBTYPE_AIRPORT, 'Omaha Airport Authority')).toBeNull();
    expect(
      classifyNeBudgetEntity(NE_BUDGET_SUBTYPE_HEALTH_CARE, 'Prairie Local Hospital District'),
    ).toBe('hospital');
    expect(
      classifyNeBudgetEntity(NE_BUDGET_SUBTYPE_HEALTH_CARE, 'Warren Memorial Hospital'),
    ).toBeNull();
    expect(
      classifyNeBudgetEntity(NE_BUDGET_SUBTYPE_HEALTH_CARE, 'Central District Health Department'),
    ).toBeNull();
    expect(
      classifyNeBudgetEntity(NE_BUDGET_SUBTYPE_ROAD, 'Valley County Road Improvement District 3'),
    ).toBe('road');
  });

  it('extracts rural fire boards with annual-meeting election replacements and strips all private contacts', () => {
    const entry = {
      county: 'Howard',
      subdivisionType: NE_BUDGET_SUBTYPE_FIRE,
      entityName: 'Riverbend Rural Fire District',
      budgetYear: '2026-2027',
      reportUrl: 'https://auditors.nebraska.gov/Budgets_Filed/2027/Riverbend_Fire_B2627.pdf',
    };
    const pages = [
      'Budget Form Cover Sheet 2026-2027',
      `ANNUAL MEETING MINUTES - September 14, 2026
       Board Members Present: President Morgan Reed (402-555-0111), Vice President Taylor Brooks, Casey Palmer, Jamie Vargas
       Absent: Riley Grant (riley@example.invalid, 123 Main St, Anytown, NE 68001)
       Also present: Pat Clerk (Clerk), Sam Preparer (CPA), Chris Guest (Guest)
       Election of Directors: Avery Foster was elected to replace Jamie Vargas for a four-year term.`,
    ];

    const res = extractNeBudgetBoardFromPages(pages, { entry, today: TEST_TODAY });
    expect(res.status).toBe('seated');
    expect(res.minutesDate).toBe('2026-09-14');
    expect(res.replacementsApplied).toEqual([
      { outgoing: 'Jamie Vargas', incoming: 'Avery Foster' },
    ]);
    expect(res.piiTokensStripped).toBeGreaterThanOrEqual(3);
    expect(res.rows).toHaveLength(5);
    expect(res.rows.map((r) => r.holder?.full)).toEqual([
      'Morgan Reed',
      'Taylor Brooks',
      'Casey Palmer',
      'Avery Foster',
      'Riley Grant',
    ]);
    // Zero private contacts, zero clerks/guests/preparers
    for (const row of res.rows) {
      expect(row.quote).not.toMatch(/555-0111|example\.invalid|123 Main St/i);
      expect(row.holder?.full).not.toMatch(/Pat Clerk|Sam Preparer|Chris Guest|Jamie Vargas/);
    }
  });

  it('sets cemetery bodySize for 3 or 5 trustees, holds >5 township cemeteries and 4-name boards, and blocks neighbours/clerks/handwriting/surname-only', () => {
    const baseCemetery = {
      county: 'Garden',
      subdivisionType: NE_BUDGET_SUBTYPE_CEMETERY,
      entityName: 'West Prairie Cemetery District',
      budgetYear: '2026-2027',
      reportUrl: 'https://auditors.nebraska.gov/Budgets_Filed/2027/West_Prairie_Cemetery_B2627.pdf',
    };

    // Valid 3-member cemetery board sets bodySize=3 and drops inline clerk
    const threeBoard = extractNeBudgetBoardFromPages(
      [
        `Budget Hearing Minutes - September 8, 2026
         Trustees Present: Jordan Ellis, Skyler Cruz, Clerk Dana Stone
         Trustees Absent: Harper Diaz`,
      ],
      { entry: baseCemetery, today: TEST_TODAY },
    );
    expect(threeBoard.status).toBe('seated');
    expect(threeBoard.boardSize).toBe(3);
    expect(threeBoard.rows).toHaveLength(3);
    expect(threeBoard.rows.every((r) => r.bodySize === 3)).toBe(true);
    expect(threeBoard.rows.map((r) => r.holder?.full)).toEqual([
      'Jordan Ellis',
      'Skyler Cruz',
      'Harper Diaz',
    ]);

    // Multi-township cemetery with 8 trustees (West Garden rule): HOLD, never drop or seat overflow
    const eightBoard = extractNeBudgetBoardFromPages(
      [
        `Minutes - September 10, 2026
         Present: Alex One, Blair Two, Casey Three, Devon Four, Evan Five, Fran Six, Glen Seven, Holly Eight`,
      ],
      { entry: baseCemetery, today: TEST_TODAY },
    );
    expect(eightBoard.status).toBe('held_oversized_cemetery');
    expect(eightBoard.rows).toHaveLength(0);

    // Cemetery with 4 names (statutory sizes are 3 or 5): HOLD
    const fourBoard = extractNeBudgetBoardFromPages(
      [
        `Minutes - September 10, 2026
         Present: Alex One, Blair Two, Casey Three, Devon Four`,
      ],
      { entry: baseCemetery, today: TEST_TODAY },
    );
    expect(fourBoard.status).toBe('held_invalid_board_size');
    expect(fourBoard.rows).toHaveLength(0);

    // Yearly meeting listing neighbours/residents (Hackberry trap): HOLD
    const neighbours = extractNeBudgetBoardFromPages(
      [
        `Annual Meeting Minutes - September 10, 2026
         Residents present: Alex One, Blair Two, Casey Three, Devon Four, Evan Five`,
      ],
      { entry: baseCemetery, today: TEST_TODAY },
    );
    expect(neighbours.status).toBe('held_general_attendance');
    expect(neighbours.rows).toHaveLength(0);

    // Surname-only minutes: HOLD
    const surnameOnly = extractNeBudgetBoardFromPages(
      [
        `Minutes - September 10, 2026
         Present: Reed, Brooks, Palmer, Vargas, Grant`,
      ],
      { entry: baseCemetery, today: TEST_TODAY },
    );
    expect(surnameOnly.status).toBe('held_surname_only');
    expect(surnameOnly.rows).toHaveLength(0);

    // Handwritten / garbled OCR: take nothing
    const handwritten = extractNeBudgetBoardFromPages(
      [`Minutes ~~##@@ ||| x y z ### ^^^ [handwritten]`],
      { entry: baseCemetery, today: TEST_TODAY },
    );
    expect(handwritten.status).toBe('rejected_handwriting');
    expect(handwritten.rows).toHaveLength(0);
  });

  it('enforces road district size 3 (holds 4) and leaves out airport members on the November ballot', () => {
    const roadEntry = {
      county: 'Sheridan',
      subdivisionType: NE_BUDGET_SUBTYPE_ROAD,
      entityName: 'Sheridan Road Improvement District 31',
      budgetYear: '2026-2027',
      reportUrl: 'https://auditors.nebraska.gov/Budgets_Filed/2027/Sheridan_Road_31_B2627.pdf',
    };

    const roadFour = extractNeBudgetBoardFromPages(
      [
        `Minutes - September 12, 2026
         Present: Alex One, Blair Two, Casey Three, Devon Four`,
      ],
      { entry: roadEntry, today: TEST_TODAY },
    );
    expect(roadFour.status).toBe('held_board_overflow');
    expect(roadFour.rows).toHaveLength(0);

    const roadThree = extractNeBudgetBoardFromPages(
      [
        `Minutes - September 12, 2026
         Present: Alex One, Blair Two
         Absent: Casey Three`,
      ],
      { entry: roadEntry, today: TEST_TODAY },
    );
    expect(roadThree.status).toBe('seated');
    expect(roadThree.rows).toHaveLength(3);

    const airportEntry = {
      county: 'Platte',
      subdivisionType: NE_BUDGET_SUBTYPE_AIRPORT,
      entityName: 'Platte Airport Authority',
      budgetYear: '2026-2027',
      reportUrl: 'https://auditors.nebraska.gov/Budgets_Filed/2027/Platte_Airport_B2627.pdf',
    };
    const airportRes = extractNeBudgetBoardFromPages(
      [
        `Minutes - September 9, 2026
         Members Present: Alex One, Blair Two, Casey Three, Devon Four, Evan Five`,
      ],
      {
        entry: airportEntry,
        today: TEST_TODAY,
        wasOnNovemberBallot: (_entity, name) => name === 'Devon Four' || name === 'Evan Five',
      },
    );
    expect(airportRes.status).toBe('seated');
    expect(airportRes.droppedBallotMembers).toEqual(['Devon Four', 'Evan Five']);
    expect(airportRes.rows.map((r) => r.holder?.full)).toEqual([
      'Alex One',
      'Blair Two',
      'Casey Three',
    ]);
  });

  it('forces OCR even on PDFs that have an embedded text layer and handles HTTP 200 HTML dead links via county fallback strictly via transientStream', async () => {
    let ocrCalled = false;
    const pages = await extractNeBudgetPdfPages(Buffer.from('%PDF-1.4 dummy'), {
      forceOcr: true,
      ocrPages: () => {
        ocrCalled = true;
        return Promise.resolve([
          'Minutes - September 12, 2026\nPresent: Alex One, Blair Two, Casey Three',
        ]);
      },
    });
    expect(ocrCalled).toBe(true);
    expect(pages.join('\n')).toContain('Alex One');

    const brokenUrl = 'https://auditors.nebraska.gov/Budgets_Filed/2027/Broken_Fire_B2627.pdf';
    const workingUrl = 'https://auditors.nebraska.gov/Budgets_Filed/2027/Working_Fire_B2627.pdf';

    const bucket = createMemoryBucket();
    const { fetcher, calls } = makeStreamingFetcher(bucket, (req) => {
      if (req.url === NE_AUDITOR_INDEX_URL) {
        const body = req.body ? new TextDecoder().decode(req.body) : '';
        if (body.includes('countyselect=Phelps')) {
          return {
            contentType: 'text/html',
            body: makeBudgetIndexHtml([
              {
                county: 'Phelps County',
                type: NE_BUDGET_SUBTYPE_FIRE,
                name: 'Phelps Rural Fire District 2',
                year: '2026-2027',
                url: workingUrl,
              },
            ]),
          };
        }
        return {
          contentType: 'text/html',
          body: makeBudgetIndexHtml([
            {
              county: 'Phelps County',
              type: NE_BUDGET_SUBTYPE_FIRE,
              name: 'Phelps Rural Fire District 2',
              year: '2026-2027',
              url: brokenUrl,
            },
          ]),
        };
      }
      if (req.url === brokenUrl) {
        // HTTP 200 HTML shell at a `.pdf` URL
        return {
          contentType: 'text/html',
          body: '<!doctype html><html><body>File not found</body></html>',
        };
      }
      return {
        contentType: 'application/pdf',
        body: Buffer.from('%PDF-1.4 valid'),
      };
    });

    const brokenLinks: BrokenNeBudgetLink[] = [];
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(`${TEST_TODAY}T12:00:00Z`) });
    const result = await readNeBudgetMinutes(ctx, {
      subtypes: [NE_BUDGET_SUBTYPE_FIRE],
      budgetYear: '2026-2027',
      onBrokenLink: (b) => brokenLinks.push(b),
      extractPages: () =>
        Promise.resolve([
          `Annual Budget Hearing Minutes - September 15, 2026
         Present: Alex One, Blair Two, Casey Three, Devon Four, Evan Five`,
        ]),
    });

    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.rows).toHaveLength(5);
    expect(result.rows[0]?.sourceUrl).toBe(workingUrl);
    expect(brokenLinks).toEqual([
      {
        county: 'Phelps',
        subdivisionType: NE_BUDGET_SUBTYPE_FIRE,
        entityName: 'Phelps Rural Fire District 2',
        brokenUrl,
        resolvedCountyUrl: workingUrl,
      },
    ]);
    // Every single request used transientStream: true
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((c) => c.transientStream === true)).toBe(true);
  });

  it('joins multi-year fire budget papers to resolve surnames, corroborate across years/vote lines, apply post-roll votes, and send only no-roll pages to handwriting', async () => {
    expect(priorNeBudgetYears('2026-2027', 4)).toEqual([
      '2026-2027',
      '2025-2026',
      '2024-2025',
      '2023-2024',
    ]);

    const mkEntry = (budgetYear: string) => ({
      county: 'Saunders',
      subdivisionType: NE_BUDGET_SUBTYPE_FIRE,
      entityName: 'Sample Creek Rural Fire District',
      budgetYear,
      reportUrl: `https://auditors.nebraska.gov/Budgets_Filed/${budgetYear}/Sample_Creek_Fire.pdf`,
    });

    // This year's paper has a surname-only roll call + a post-roll election replacing Devon Caldwell with Samira Patel.
    // Last year's paper has full names so unique surnames resolve cleanly and corroborate across both years!
    const paper2026 = {
      entry: mkEntry('2026-2027'),
      pages: [
        [
          'Annual Budget Hearing Minutes — September 10, 2026',
          'Roll Call Present: Vance, Mercer, Brooks, Caldwell, Okafor',
          'Annual election: Samira Patel was nominated and elected to replace Devon Caldwell for a new term. Votes: 12-0.',
          'Motion moved by Vance, seconded by Mercer to adopt the budget.',
        ].join('\n'),
      ],
    };
    const paper2025 = {
      entry: mkEntry('2025-2026'),
      pages: [
        [
          'Annual Budget Hearing Minutes — September 11, 2025',
          'Members Present: Avery Vance, Jordan Mercer, Elena Brooks, Devon Caldwell, Nadia Okafor',
        ].join('\n'),
      ],
    };

    const resolved = await resolveFireBoardAcrossBudgetYears([paper2026, paper2025], {
      today: '2026-12-30',
    });
    expect(resolved.status).toBe('seated');
    expect(resolved.resolvedYear).toBe('2026-2027');
    expect([...resolved.resolvedFromPriorSurnames].sort()).toEqual([
      'Avery Vance',
      'Devon Caldwell',
      'Elena Brooks',
      'Jordan Mercer',
      'Nadia Okafor',
    ]);
    expect(resolved.replacementsApplied).toEqual([
      { outgoing: 'Devon Caldwell', incoming: 'Samira Patel' },
    ]);
    expect(resolved.rows.map((r) => r.holder?.full).sort()).toEqual([
      'Avery Vance',
      'Elena Brooks',
      'Jordan Mercer',
      'Nadia Okafor',
      'Samira Patel',
    ]);
    expect(
      resolved.rows.every((r) => r.quote.startsWith('named in the minutes of 2026-09-10:')),
    ).toBe(true);

    // Handwriting fallback is invoked ONLY on pages where OCR extracts no roll call, and fallback
    // walks back to 2024-2025 stopping at the first whole 5-member board.
    let handwritingCalls = 0;
    const fallbackRes = await resolveFireBoardAcrossBudgetYears(
      [
        {
          entry: mkEntry('2026-2027'),
          pages: ['Budget Hearing Minutes — illegible scan'],
        },
        {
          entry: mkEntry('2024-2025'),
          pages: [
            [
              'Annual Budget Hearing Minutes — September 12, 2024',
              'Members Present: Avery Vance, Jordan Mercer, Elena Brooks, Devon Caldwell, Nadia Okafor',
              'Votes: Vance, Mercer, Brooks, Caldwell, Okafor all voted Aye.',
            ].join('\n'),
          ],
        },
      ],
      {
        today: '2026-12-30',
        readHandwrittenPage: () => {
          handwritingCalls += 1;
          return Promise.resolve(null);
        },
      },
    );
    expect(handwritingCalls).toBe(1);
    expect(fallbackRes.status).toBe('seated');
    expect(fallbackRes.resolvedYear).toBe('2024-2025');
    expect(fallbackRes.rows).toHaveLength(5);

    // Pure helpers sanity checks.
    expect(
      hasMinutesVoteLineAgreement('Motion moved by Avery Vance to approve budget.', {
        holder: {
          full: 'Avery Vance',
          first: 'Avery',
          middle: null,
          last: 'Vance',
          suffix: null,
          nickname: null,
        },
      }),
    ).toBe(true);
    expect(
      applyPostRollFireMeetingVote([], 'Nominated and re-elected Avery Vance for a 3-year term.')
        .annualVoteDetected,
    ).toBe(true);
  });

  it('extracts Cities and Villages budget minutes strictly as requiresSecondProof corroboration and never seats alone', () => {
    expect(
      classifyNeBudgetEntity(NE_BUDGET_SUBTYPE_CITIES_AND_VILLAGES, 'Village of Cedar Bend'),
    ).toBe('city_village');
    expect(
      classifyNeBudgetEntity(NE_BUDGET_SUBTYPE_CITIES_AND_VILLAGES, 'City of Prairie View'),
    ).toBe('city_village');
    expect(
      classifyNeBudgetEntity(NE_BUDGET_SUBTYPE_CITIES_AND_VILLAGES, 'Cedar Bend Housing Authority'),
    ).toBeNull();

    const villageEntry = {
      county: 'Saunders',
      subdivisionType: NE_BUDGET_SUBTYPE_CITIES_AND_VILLAGES,
      entityName: 'Village of Cedar Bend',
      budgetYear: '2026-2027',
      reportUrl: 'https://auditors.nebraska.gov/Budgets_Filed/2027/Cedar_Bend_B2627.pdf',
    };

    // Full 5-member village board extracts with unit.kind = 'village' and requiresSecondProof = true.
    const fullVillage = extractNeBudgetBoardFromPages(
      [
        `Budget Hearing Minutes - September 14, 2026
         Trustees Present: Avery Vance, Jordan Mercer, Elena Brooks, Devon Caldwell
         Absent: Nadia Okafor`,
      ],
      { entry: villageEntry, today: TEST_TODAY },
    );
    expect(fullVillage.status).toBe('seated');
    expect(fullVillage.rows).toHaveLength(5);
    expect(fullVillage.rows.every((r) => r.unit.kind === 'village')).toBe(true);
    expect(fullVillage.rows.every((r) => r.officeTitle === 'Village Trustee')).toBe(true);
    expect(fullVillage.rows.every((r) => r.requiresSecondProof === true)).toBe(true);

    // 4-of-5 village board also extracts with requiresSecondProof = true; 6+ holds as overflow.
    const fourOfFive = extractNeBudgetBoardFromPages(
      [
        `Budget Hearing Minutes - September 14, 2026
         Trustees Present: Avery Vance, Jordan Mercer, Elena Brooks, Devon Caldwell`,
      ],
      { entry: villageEntry, today: TEST_TODAY },
    );
    expect(fourOfFive.status).toBe('seated');
    expect(fourOfFive.rows).toHaveLength(4);
    expect(fourOfFive.rows.every((r) => r.requiresSecondProof === true)).toBe(true);

    const overflowVillage = extractNeBudgetBoardFromPages(
      [
        `Budget Hearing Minutes - September 14, 2026
         Trustees Present: Alex One, Blair Two, Casey Three, Devon Four, Evan Five, Fran Six`,
      ],
      { entry: villageEntry, today: TEST_TODAY },
    );
    expect(overflowVillage.status).toBe('held_board_overflow');
    expect(overflowVillage.rows).toHaveLength(0);

    // Surname-only and handwritten village minutes are still rejected cleanly.
    const surnameOnlyVillage = extractNeBudgetBoardFromPages(
      [
        `Budget Hearing Minutes - September 14, 2026\nPresent: Vance, Mercer, Brooks, Caldwell, Okafor`,
      ],
      { entry: villageEntry, today: TEST_TODAY },
    );
    expect(surnameOnlyVillage.status).toBe('held_surname_only');
    expect(surnameOnlyVillage.rows).toHaveLength(0);

    // Corroboration gate: never clears requiresSecondProof without an independent second proof.
    const soloCheck = corroborateNeVillageBudgetRows({
      budgetRows: fullVillage.rows,
      secondProofRows: [],
    });
    expect(soloCheck.corroborated).toHaveLength(0);
    expect(soloCheck.heldUnconfirmed).toHaveLength(5);
    expect(soloCheck.heldUnconfirmed.every((r) => r.requiresSecondProof === true)).toBe(true);

    const secondProof = directoryRow({
      directory: 'ne-election-results-2026',
      unit: { state: 'NE', kind: 'village', name: 'Cedar Bend village', county: 'Saunders' },
      officeTitle: 'Village Trustee',
      bodyName: 'Board of Trustees',
      holder: {
        full: 'Avery Vance',
        first: 'Avery',
        middle: null,
        last: 'Vance',
        suffix: null,
        nickname: null,
      },
      selection: 'elected',
      sourceUrl: 'https://sos.nebraska.gov/elections/2026-results',
      quote: 'Village of Cedar Bend Board of Trustees: Avery Vance',
      readOn: TEST_TODAY,
    });
    const corroborated = corroborateNeVillageBudgetRows({
      budgetRows: fullVillage.rows,
      secondProofRows: [secondProof],
    });
    expect(corroborated.corroborated).toHaveLength(1);
    expect(corroborated.corroborated[0]?.holder?.full).toBe('Avery Vance');
    expect(corroborated.corroborated[0]?.requiresSecondProof).toBe(false);
    expect(corroborated.heldConflict).toHaveLength(4);
    expect(corroborated.heldConflict.every((c) => c.budgetRow.requiresSecondProof === true)).toBe(
      true,
    );
  });

  it('parses the live sideways transposed Nebraska Auditor table and rotates 60-paper slices cleanly', () => {
    expect(DEFAULT_NE_BUDGET_MAX_REPORTS).toBe(60);

    const sidewaysHtml = `
      <table>
        <tr><th>County Name</th><td>Saunders County</td><td>Garden County</td><td>Hall County</td></tr>
        <tr><th>Type of Subdivision</th><td>Fire Districts</td><td>Cemetery Districts</td><td>Road Improvement Districts</td></tr>
        <tr><th>Name of Subdivision</th><td>Pine Ridge Rural Fire District</td><td>Meadow Creek Cemetery District</td><td>Cedar Lane Road Improvement District</td></tr>
        <tr><th>Budget Year</th><td>2026-2027</td><td>2026-2027</td><td>2026-2027</td></tr>
        <tr><th>Link to Report</th>
          <td><a href="https://auditors.nebraska.gov/Budgets_Filed/2027/Pine_Ridge_Fire_B2627.pdf">View</a></td>
          <td><a href="https://auditors.nebraska.gov/Budgets_Filed/2027/Meadow_Creek_Cem_B2627.pdf">View</a></td>
          <td><a href="https://auditors.nebraska.gov/Budgets_Filed/2027/Cedar_Lane_Road_B2627.pdf">View</a></td>
        </tr>
      </table>
    `;
    const parsed = parseNeBudgetIndexHtml(sidewaysHtml);
    expect(parsed).toEqual([
      {
        county: 'Saunders',
        subdivisionType: 'Fire Districts',
        entityName: 'Pine Ridge Rural Fire District',
        budgetYear: '2026-2027',
        reportUrl: 'https://auditors.nebraska.gov/Budgets_Filed/2027/Pine_Ridge_Fire_B2627.pdf',
      },
      {
        county: 'Garden',
        subdivisionType: 'Cemetery Districts',
        entityName: 'Meadow Creek Cemetery District',
        budgetYear: '2026-2027',
        reportUrl: 'https://auditors.nebraska.gov/Budgets_Filed/2027/Meadow_Creek_Cem_B2627.pdf',
      },
      {
        county: 'Hall',
        subdivisionType: 'Road Improvement Districts',
        entityName: 'Cedar Lane Road Improvement District',
        budgetYear: '2026-2027',
        reportUrl: 'https://auditors.nebraska.gov/Budgets_Filed/2027/Cedar_Lane_Road_B2627.pdf',
      },
    ]);

    const merged = mergeNeBudgetMinutesRows(
      [
        {
          unit_name: 'Pine Ridge Rural Fire District',
          unit_county: 'Saunders',
          source_url: 'https://auditors.nebraska.gov/Budgets_Filed/2027/Pine_Ridge_Fire_B2627.pdf',
          holder: 'Old Name',
        },
        {
          unit_name: 'Meadow Creek Cemetery District',
          unit_county: 'Garden',
          source_url: 'https://auditors.nebraska.gov/Budgets_Filed/2027/Meadow_Creek_Cem_B2627.pdf',
          holder: 'Kept Name',
        },
      ],
      [
        {
          unit_name: 'Pine Ridge Rural Fire District',
          unit_county: 'Saunders',
          source_url: 'https://auditors.nebraska.gov/Budgets_Filed/2027/Pine_Ridge_Fire_B2627.pdf',
          holder: 'Fresh Name',
        },
      ],
    );
    expect(merged.map((m) => m.holder).sort()).toEqual(['Fresh Name', 'Kept Name']);
  });
});
