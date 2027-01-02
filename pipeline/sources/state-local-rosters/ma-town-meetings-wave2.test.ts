import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import type { Fetcher, FetchRequest } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { PdfItem } from './va.ts';
import {
  MA_BILLERICA_TOWN_MEETING,
  MA_BILLERICA_TOWN_MEETING_URL,
  MA_BURLINGTON_TOWN_MEETING,
  MA_BURLINGTON_TOWN_MEETING_URL,
  MA_MILFORD_TOWN_MEETING,
  MA_MILFORD_TOWN_MEETING_URL,
  MA_NEEDHAM_TOWN_MEETING,
  MA_NEEDHAM_TOWN_MEETING_URL,
  MA_STOUGHTON_TOWN_MEETING,
  MA_STOUGHTON_TOWN_MEETING_URL,
  MA_SWAMPSCOTT_TOWN_MEETING,
  MA_SWAMPSCOTT_TOWN_MEETING_URL,
  MA_WALPOLE_TOWN_MEETING,
  MA_WALPOLE_TOWN_MEETING_URL,
  MA_WINCHESTER_TOWN_MEETING,
  MA_WINCHESTER_TOWN_MEETING_URL,
  SOURCE_IDS,
  parseBillericaTownMeetingPages,
  parseBurlingtonTownMeetingPages,
  parseMilfordTownMeetingPages,
  parseNeedhamTownMeetingPages,
  parseStoughtonTownMeetingLines,
  parseSwampscottTownMeetingPages,
  parseWalpoleTownMeetingPages,
  parseWinchesterTownMeetingPages,
  readBillericaTownMeeting,
  readMilfordTownMeeting,
  readStoughtonTownMeeting,
  readWalpoleTownMeeting,
} from './ma-town-meetings-wave2.ts';

const READ_ON = '2026-12-29';

const ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'error',
  PIPELINE_RUN_ID: 'fixture-run',
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

function item(x: number, y: number, str: string): PdfItem {
  return { x, y, str, width: str.length * 5 };
}

function makeStreamingCtx(url: string): {
  readonly ctx: ReturnType<typeof createRunContext>;
  readonly requests: FetchRequest[];
} {
  const requests: FetchRequest[] = [];
  const payload = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
  const fetcher: Fetcher = {
    fetch() {
      throw new Error('must stream strictly in memory, never call fetch()');
    },
    download() {
      throw new Error('must stream strictly in memory, never download to bucket');
    },
    async stream(request, consume) {
      requests.push(request);
      const verdict = await consume(Readable.from([Buffer.from(payload)]), {
        status: 200,
        contentType: 'application/pdf',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: payload.byteLength,
      });
      return {
        kind: 'streamed',
        status: 200,
        finalUrl: url,
        aborted: verdict === 'abort',
        bytes: payload.byteLength,
      };
    },
  };
  return {
    ctx: createRunContext({
      env: ENV,
      now: new Date('2026-12-29T12:00:00.000Z'),
      bucket: createMemoryBucket(),
      fetcher,
      log: captureLogger().log,
    }),
    requests,
  };
}

function assertNoContactOrBoundaryDates(
  rows: readonly { quote: string; termEnd: string | null }[],
) {
  for (const row of rows) {
    expect(row.quote).not.toMatch(/123 Main|200 Oak|555-01|example\.invalid|01821|PRESENT|ABSENT/i);
    if (row.termEnd !== null) {
      expect(row.termEnd).toMatch(/^20\d\d$/u);
      expect(row.termEnd).not.toMatch(/-(?:01-01|12-31)$/u);
    }
  }
}

describe('Massachusetts wave-2 Representative Town Meeting readers', () => {
  it('exports all 13 town meeting source IDs', () => {
    expect(SOURCE_IDS).toEqual([
      'ma-billerica-town-meeting',
      'ma-winchester-town-meeting',
      'ma-burlington-town-meeting',
      'ma-walpole-town-meeting',
      'ma-swampscott-town-meeting',
      'ma-milford-town-meeting',
      'ma-needham-town-meeting',
      'ma-stoughton-town-meeting',
      'ma-falmouth-town-meeting',
      'ma-reading-town-meeting',
      'ma-south-hadley-town-meeting',
      'ma-auburn-town-meeting',
      'ma-saugus-town-meeting',
    ]);
  });

  it('parses Billerica stripping leading stars and addresses, counting vacant rows, and handling precinct 12 numbering reset', () => {
    const pages: PdfItem[][] = [
      [
        item(267, 684, 'PRECINCT ONE'),
        item(108, 634, 'NAME'),
        item(252, 634, 'ADDRESS'),
        item(396, 634, 'CODE'),
        item(468, 634, 'EXPIRES'),
        item(72, 608, '1.*'),
        item(108, 608, '*Jordan A. Mercer'),
        item(252, 608, '123 Main St'),
        item(396, 608, '01821'),
        item(468, 608, '2029'),
        item(72, 596, '2.'),
        item(108, 596, 'VACANT'),
        item(468, 596, '2028'),
      ],
      [
        item(255, 684, 'PRECINCT TWELVE'),
        item(72, 608, '1.*'),
        item(108, 608, 'Morgan E. Hale'),
        item(252, 608, '200 Oak Rd'),
        item(396, 608, '01821'),
        item(468, 608, '2027'),
      ],
    ];
    const parsed = parseBillericaTownMeetingPages(pages, {
      sourceUrl: MA_BILLERICA_TOWN_MEETING_URL,
      readOn: READ_ON,
      minExpected: 2,
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.printedEmpty).toBe(1);
    expect(parsed?.rows).toHaveLength(2);
    expect(parsed?.rows.map((r) => [r.seat, r.holder?.full, r.termEnd])).toEqual([
      ['Precinct 1', 'Jordan A. Mercer', '2029'],
      ['Precinct 12', 'Morgan E. Hale', '2027'],
    ]);
    assertNoContactOrBoundaryDates(parsed?.rows ?? []);
  });

  it('parses Winchester keeping only name before address digits and spring year, discarding phone and email', () => {
    const pages: PdfItem[][] = [
      [
        item(41, 736, 'Precinct 1'),
        item(61, 722, 'Riley K. Vance 123 Main St'),
        item(289, 722, '555-0142'),
        item(356, 722, '2029'),
        item(382, 722, 'riley@example.invalid'),
        item(41, 690, 'Precinct 8'),
        item(61, 676, 'Avery L. Chen'),
        item(178, 676, '200 Oak Ave'),
        item(289, 676, '555-0143'),
        item(356, 676, '2027'),
        item(382, 676, 'avery@example.invalid'),
      ],
    ];
    const parsed = parseWinchesterTownMeetingPages(pages, {
      sourceUrl: MA_WINCHESTER_TOWN_MEETING_URL,
      readOn: READ_ON,
      minExpected: 2,
    });
    expect(parsed?.rows.map((r) => [r.seat, r.holder?.full, r.termEnd])).toEqual([
      ['Precinct 1', 'Riley K. Vance', '2029'],
      ['Precinct 8', 'Avery L. Chen', '2027'],
    ]);
    assertNoContactOrBoundaryDates(parsed?.rows ?? []);
  });

  it('parses Burlington taking the first year (Term Expires) and ignoring Member Since, open seats, and contacts', () => {
    const pages: PdfItem[][] = [
      [
        item(327, 680, 'Term'),
        item(359, 680, 'Member'),
        item(19, 672, 'PRECINCT 2'),
        item(327, 670, 'Expires'),
        item(359, 670, 'Since'),
        item(22, 656, 'Casey M. Nolan'),
        item(159, 656, '123 Main St'),
        item(264, 656, '(781) 555-0111'),
        item(335, 656, '2028'),
        item(360, 656, '2021'),
        item(449, 656, 'casey@example.invalid'),
        item(24, 640, 'OPEN SEAT'),
        item(335, 640, '2027'),
      ],
    ];
    const parsed = parseBurlingtonTownMeetingPages(pages, {
      sourceUrl: MA_BURLINGTON_TOWN_MEETING_URL,
      readOn: READ_ON,
      minExpected: 1,
    });
    expect(parsed?.printedEmpty).toBe(1);
    expect(parsed?.rows.map((r) => [r.seat, r.holder?.full, r.termEnd])).toEqual([
      ['Precinct 2', 'Casey M. Nolan', '2028'],
    ]);
    assertNoContactOrBoundaryDates(parsed?.rows ?? []);
  });

  it('parses Walpole holding members without an oath date, discarding emails, and emitting spring year only', () => {
    const pages: PdfItem[][] = [
      [
        item(355, 718, 'Date Printed:'),
        item(421, 718, 'October 20, 2026'),
        item(19, 694, 'Rtm - Precinct 2'),
        item(19, 670, 'Last Name'),
        item(133, 670, 'First Name'),
        item(238, 670, 'Email'),
        item(412, 670, 'Status'),
        item(472, 670, 'Oath Date'),
        item(526, 670, 'Term End'),
        item(19, 656, 'Parker'),
        item(130, 656, 'Devon'),
        item(235, 656, 'devon@example.invalid'),
        item(409, 656, 'Re-Elected'),
        item(472, 656, '9/15/2026'),
        item(526, 656, '5/15/2029'),
        // Missing oath date -> held!
        item(19, 640, 'Sutton'),
        item(130, 640, 'Quinn'),
        item(235, 640, 'quinn@example.invalid'),
        item(409, 640, 'Caucus'),
        item(526, 640, '5/18/2027'),
      ],
    ];
    const parsed = parseWalpoleTownMeetingPages(pages, {
      sourceUrl: MA_WALPOLE_TOWN_MEETING_URL,
      readOn: READ_ON,
      minExpected: 1,
    });
    expect(parsed?.asOf).toBe('2026-10-20');
    expect(parsed?.held).toBe(1);
    expect(parsed?.rows.map((r) => [r.seat, r.holder?.full, r.termEnd])).toEqual([
      ['Precinct 2', 'Devon Parker', '2029'],
    ]);
    assertNoContactOrBoundaryDates(parsed?.rows ?? []);
  });

  it('parses Swampscott ignoring attendance columns, skipping vacant/pending rows, and holding rows without term year', () => {
    const pages: PdfItem[][] = [
      [
        item(47, 730, 'NAME'),
        item(124, 730, 'NAME A'),
        item(214, 730, 'ADDRESS'),
        item(308, 730, 'TERM END'),
        item(373, 730, '3/19/2025'),
        item(30, 720, '2'),
        item(47, 720, 'Dalton Jr'),
        item(124, 720, 'Sam R.'),
        item(214, 720, '123 Main St'),
        item(320, 720, '2029'),
        item(376, 720, 'PRESENT'),
        item(30, 708, '2'),
        item(47, 708, 'Z - VACANT'),
        item(320, 708, '2027'),
        item(30, 696, '3'),
        item(47, 696, 'Z-VACANT - PENDING'),
        item(320, 696, '2028'),
        item(30, 684, '3'),
        item(47, 684, 'Rowan'),
        item(124, 684, 'Jamie'),
        item(214, 684, '200 Oak St'),
      ],
    ];
    const parsed = parseSwampscottTownMeetingPages(pages, {
      sourceUrl: MA_SWAMPSCOTT_TOWN_MEETING_URL,
      readOn: READ_ON,
      minExpected: 1,
    });
    expect(parsed?.printedEmpty).toBe(2);
    expect(parsed?.held).toBe(1);
    expect(parsed?.rows.map((r) => [r.seat, r.holder?.full, r.termEnd])).toEqual([
      ['Precinct 2', 'Sam R. Dalton Jr', '2029'],
    ]);
    assertNoContactOrBoundaryDates(parsed?.rows ?? []);
  });

  it('parses Milford reading No before Openings as zero, marking openings vacant, and stopping at At Large', () => {
    const pages: PdfItem[][] = [
      [
        item(108, 706, 'PRECINCT 1'),
        item(238, 706, 'Captain:'),
        item(53, 690, 'For 3 Years Term expiring 2029'),
        item(238, 690, '2 Openings'),
        item(53, 670, 'ALEX J MERCER'),
        item(238, 670, '123 Main St'),
        item(53, 650, 'For 2 Years expiring 2028'),
        item(241, 650, 'NO Openings'),
        item(53, 630, 'TAYLOR M ZEIGLER-CARNEIRO'),
        item(238, 630, '200 Oak Rd'),
      ],
      [
        item(156, 706, 'AT LARGE'),
        item(323, 706, 'Captain'),
        item(53, 670, 'EX OFFICIO PERSON'),
        item(238, 670, '100 Town Hall Way'),
      ],
    ];
    const parsed = parseMilfordTownMeetingPages(pages, {
      sourceUrl: MA_MILFORD_TOWN_MEETING_URL,
      readOn: READ_ON,
      minExpected: 2,
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.totalOpenings).toBe(2);
    expect(parsed?.openings).toEqual([
      { precinct: '1', termEnd: '2029', openings: 2 },
      { precinct: '1', termEnd: '2028', openings: 0 },
    ]);
    const holders = (parsed?.rows ?? []).filter((r) => r.holder !== null);
    const vacants = (parsed?.rows ?? []).filter((r) => r.holder === null);
    expect(holders.map((r) => [r.seat, r.holder?.full, r.termEnd])).toEqual([
      ['Precinct 1', 'Taylor M. Zeigler-Carneiro', '2028'],
      ['Precinct 1', 'Alex J. Mercer', '2029'],
    ]);
    expect(vacants).toHaveLength(2);
    expect(vacants.every((r) => r.role === 'Vacant' && r.termEnd === '2029')).toBe(true);
    assertNoContactOrBoundaryDates(parsed?.rows ?? []);
  });

  it('parses Needham Precincts A-J, stops at Town Meeting Members At Large, and reports image-only blocks', () => {
    const pages: PdfItem[][] = [
      [
        item(222, 742, 'Town Meeting Member List'),
        item(224, 722, 'Updated as of May 1, 2026'),
        item(273, 642, 'Precinct A'),
        item(291, 614, '2027'),
        item(147, 590, 'Ellis'),
        item(239, 590, 'Jordan R.'),
        item(344, 590, '123 Main St'),
        item(291, 500, '2029'),
        // No text items under Precinct A 2029 -> embedded image block!
      ],
      [
        item(204, 700, 'Town Meeting Members At Large'),
        item(147, 660, 'Exofficio'),
        item(239, 660, 'Person'),
        item(344, 660, '100 Town Hall'),
      ],
    ];
    const parsed = parseNeedhamTownMeetingPages(pages, {
      sourceUrl: MA_NEEDHAM_TOWN_MEETING_URL,
      readOn: READ_ON,
      minExpected: 1,
    });
    expect(parsed?.asOf).toBe('2026-05-01');
    expect(parsed?.imageOnlyBlocks).toEqual(['Precinct A 2029']);
    expect(parsed?.rows.map((r) => [r.seat, r.holder?.full, r.termEnd])).toEqual([
      ['Precinct A', 'Jordan R. Ellis', '2027'],
    ]);
    assertNoContactOrBoundaryDates(parsed?.rows ?? []);
  });

  it('parses Stoughton OCR lines stripping address, committee, email, and phone, and handles scanned PDF cleanly', async () => {
    const parsed = parseStoughtonTownMeetingLines(
      [
        'PRECINCT 1',
        '1. Robin A. Hayes 123 Main St Finance 2029 robin@example.invalid 555-0188',
        '2. VACANT 2028',
        'PRECINCT 8',
        '1. Kendall Brooks 200 Oak Rd Rules 2027 kendall@example.invalid (781) 555-0199',
        'EX-OFFICIO',
        '1. Town Manager 100 Town Hall 2029',
      ],
      {
        sourceUrl: MA_STOUGHTON_TOWN_MEETING_URL,
        readOn: READ_ON,
        minExpected: 2,
      },
    );
    expect(parsed?.printedEmpty).toBe(1);
    expect(parsed?.rows.map((r) => [r.seat, r.holder?.full, r.termEnd])).toEqual([
      ['Precinct 1', 'Robin A. Hayes', '2029'],
      ['Precinct 8', 'Kendall Brooks', '2027'],
    ]);
    assertNoContactOrBoundaryDates(parsed?.rows ?? []);

    // When the live scanned PDF has 0 extractable text items and no OCR callback, return format cleanly.
    const { ctx, requests } = makeStreamingCtx(MA_STOUGHTON_TOWN_MEETING_URL);
    const scannedRead = await readStoughtonTownMeeting(ctx, {
      readPdf: () => Promise.resolve([[]]),
    });
    expect(scannedRead).toEqual({
      kind: 'format',
      directory: MA_STOUGHTON_TOWN_MEETING.key,
      url: MA_STOUGHTON_TOWN_MEETING_URL,
    });
    expect(requests[0]?.transientStream).toBe(true);
  });

  it('streams every PDF reader strictly in memory with transientStream: true', async () => {
    const bill = makeStreamingCtx(MA_BILLERICA_TOWN_MEETING_URL);
    const billRead = await readBillericaTownMeeting(bill.ctx, {
      minExpected: 1,
      readPdf: () =>
        Promise.resolve([
          [
            item(267, 684, 'PRECINCT ONE'),
            item(72, 608, '1.*'),
            item(108, 608, 'Jordan A. Mercer'),
            item(252, 608, '123 Main St'),
            item(468, 608, '2029'),
          ],
        ]),
    });
    expect(billRead.kind).toBe('ok');
    expect(bill.requests[0]?.transientStream).toBe(true);

    const milf = makeStreamingCtx(MA_MILFORD_TOWN_MEETING_URL);
    const milfRead = await readMilfordTownMeeting(milf.ctx, {
      minExpected: 1,
      readPdf: () =>
        Promise.resolve([
          [
            item(108, 706, 'PRECINCT 1'),
            item(53, 690, 'For 3 Years Term expiring 2029'),
            item(238, 690, '1 Opening'),
            item(53, 670, 'ALEX J MERCER'),
            item(238, 670, '123 Main St'),
          ],
        ]),
    });
    expect(milfRead.kind).toBe('ok');
    if (milfRead.kind === 'ok') {
      expect(milfRead.counts.holders).toBe(1);
      expect(milfRead.counts.rows).toBe(2);
    }
    expect(milf.requests[0]?.transientStream).toBe(true);

    const walp = makeStreamingCtx(MA_WALPOLE_TOWN_MEETING_URL);
    const walpRead = await readWalpoleTownMeeting(walp.ctx, {
      minExpected: 1,
      readPdf: () =>
        Promise.resolve([
          [
            item(19, 694, 'Rtm - Precinct 1'),
            item(19, 656, 'Parker'),
            item(130, 656, 'Devon'),
            item(409, 656, 'Re-Elected'),
            item(472, 656, '9/15/2026'),
            item(526, 656, '5/15/2029'),
          ],
        ]),
    });
    expect(walpRead.kind).toBe('ok');
    expect(walp.requests[0]?.transientStream).toBe(true);
    expect(MA_BILLERICA_TOWN_MEETING.key).toBe('ma-billerica-town-meeting');
    expect(MA_WINCHESTER_TOWN_MEETING.key).toBe('ma-winchester-town-meeting');
    expect(MA_BURLINGTON_TOWN_MEETING.key).toBe('ma-burlington-town-meeting');
    expect(MA_WALPOLE_TOWN_MEETING.key).toBe('ma-walpole-town-meeting');
    expect(MA_SWAMPSCOTT_TOWN_MEETING.key).toBe('ma-swampscott-town-meeting');
    expect(MA_MILFORD_TOWN_MEETING.key).toBe('ma-milford-town-meeting');
    expect(MA_NEEDHAM_TOWN_MEETING.key).toBe('ma-needham-town-meeting');
  });
});
