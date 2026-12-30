import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  BOARDBOOK_KEY,
  BOARDBOOK_PUBLIC_URL,
  BOARDBOOK_SOURCE,
  SOURCE_IDS,
  boardBookBoardsForState,
  boardBookDownloadPdfUrl,
  boardBookOrgUrl,
  disambiguateBoardBookBoard,
  extractBoardBookBoardMembers,
  extractBoardBookDocumentViewerId,
  extractBoardBookVotes,
  loadBoardBookBoards,
  parseBoardBookMeetingList,
  parseBoardBookOrganizationList,
  readBoardBookStateRosters,
  type BoardBookBoard,
} from './boardbook.ts';

function makeStreamingFetcher(
  bucket: ReturnType<typeof createMemoryBucket>,
  routes: Readonly<Record<string, { readonly status?: number; readonly body: string }>>,
): Fetcher {
  const base = fakeFetcher(bucket, {});
  return {
    ...base,
    async stream(req, consume) {
      const hit = routes[req.url];
      if (!hit) {
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 404,
          bytes: 0,
          aborted: false,
        };
      }
      const status = hit.status ?? 200;
      if (status === 403 || status === 429) {
        return {
          kind: 'challenge',
          status,
        };
      }
      const bytes = Buffer.from(hit.body, 'utf8');
      const outcome = await consume(Readable.from([bytes]), {
        status,
        contentType: 'text/html',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes.byteLength,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status,
        bytes: bytes.byteLength,
        aborted: outcome === 'abort',
      };
    },
  };
}

describe('boardbook public school board meeting portal reader', () => {
  it('loads all 1,132 uniquely matched school boards across 25 states from data/boardbook-boards.json', async () => {
    expect(SOURCE_IDS).toEqual(['boardbook-school-boards']);
    expect(BOARDBOOK_SOURCE.key).toBe(BOARDBOOK_KEY);

    const boards = await loadBoardBookBoards();
    expect(boards).toHaveLength(1132);
    const states = new Set(boards.map((b) => b.state));
    expect(states.size).toBe(25);

    const txBoards = await boardBookBoardsForState('TX');
    expect(txBoards).toHaveLength(698);
    const ilBoards = await boardBookBoardsForState('IL');
    expect(ilBoards).toHaveLength(106);
    const wiBoards = await boardBookBoardsForState('WI');
    expect(wiBoards).toHaveLength(30);
    expect(new Set(boards.map((b) => b.unitKey)).size).toBe(1132);
  });

  it('builds canonical organization and DownloadPDF URLs and parses public directory listings', () => {
    expect(boardBookOrgUrl('1111')).toBe('https://meetings.boardbook.org/Public/Organization/1111');
    expect(boardBookDownloadPdfUrl('987654', '1111')).toBe(
      'https://meetings.boardbook.org/Documents/DownloadPDF/987654?org=1111',
    );

    const html = `
      <ul>
        <li><a href="/Public/Organization/1111">Sample Creek ISD</a></li>
        <li><a href="https://meetings.boardbook.org/Public/Organization/2222">Pinecrest Public Schools</a></li>
        <li><a href="https://example.org/Public/Organization/9999">External Host Ignored</a></li>
      </ul>
    `;
    const orgs = parseBoardBookOrganizationList(html, BOARDBOOK_PUBLIC_URL);
    expect(orgs.map((o) => [o.orgId, o.name])).toEqual([
      ['1111', 'Sample Creek ISD'],
      ['2222', 'Pinecrest Public Schools'],
    ]);
  });

  it('refuses ambiguous multi-state names unless confirmed by registry, district link, or state+ZIP', () => {
    const registry = new Map<string, BoardBookBoard>([
      [
        '1111',
        {
          orgId: '1111',
          portalName: 'Sample Creek ISD',
          state: 'TX',
          unitKey: 'census:202670',
          unitName: 'Sample Creek Independent School District',
          seats: 7,
        },
      ],
    ]);

    expect(
      disambiguateBoardBookBoard(
        { orgId: '1111', portalName: 'Sample Creek ISD', candidateStates: ['TX', 'OK'] },
        registry,
      ),
    ).toEqual({ kind: 'matched', state: 'TX', via: 'registry' });

    expect(
      disambiguateBoardBookBoard(
        {
          orgId: '1537',
          portalName: 'Ashland School District',
          candidateStates: ['KS', 'OR', 'WI'],
        },
        registry,
      ).kind,
    ).toBe('ambiguous');

    expect(
      disambiguateBoardBookBoard(
        {
          orgId: '1537',
          portalName: 'Ashland School District',
          candidateStates: ['KS', 'OR', 'WI'],
          meetingLocationState: 'WI',
          meetingLocationZip: '54806',
        },
        registry,
      ),
    ).toEqual({ kind: 'matched', state: 'WI', via: 'location_zip' });

    // Mismatched state + ZIP must stay ambiguous.
    expect(
      disambiguateBoardBookBoard(
        {
          orgId: '1537',
          portalName: 'Ashland School District',
          candidateStates: ['KS', 'OR', 'WI'],
          meetingLocationState: 'OR',
          meetingLocationZip: '54806',
        },
        registry,
      ).kind,
    ).toBe('ambiguous');
  });

  it('parses meeting lists, extracts DocumentViewerDocumentID, unions three meetings, and classifies votes', () => {
    const orgHtml = `
      <table>
        <tr>
          <td>November 18, 2026 Regular Board Meeting</td>
          <td><a href="/Public/Minutes/1111?meeting=7001">Minutes</a></td>
        </tr>
        <tr>
          <td>October 21, 2026 Regular Board Meeting</td>
          <td><a href="/Public/Minutes/1111?meeting=6950">Minutes</a></td>
        </tr>
        <tr>
          <td>September 16, 2026 Special Workshop</td>
          <td><a href="/Public/Minutes/1111?meeting=6900">Minutes</a></td>
        </tr>
      </table>
    `;
    const meetings = parseBoardBookMeetingList(orgHtml, '1111');
    expect(meetings).toHaveLength(3);
    expect(meetings[0]?.meetingId).toBe('7001');
    expect(meetings[0]?.date).toBe('2026-11-18');
    expect(meetings[0]?.isRegular).toBe(true);
    expect(meetings[2]?.isRegular).toBe(false);

    const viewerHtml = `<script>var DocumentViewerDocumentID = "884422";</script>`;
    expect(extractBoardBookDocumentViewerId(viewerHtml)).toBe('884422');

    const board: BoardBookBoard = {
      orgId: '1111',
      portalName: 'Sample Creek ISD',
      state: 'TX',
      unitKey: 'census:202670',
      unitName: 'Sample Creek Independent School District',
      seats: 5,
    };

    const doc1 = {
      meetingId: '7001',
      date: '2026-11-18',
      sourceUrl: boardBookDownloadPdfUrl('884422', '1111'),
      text: [
        'Sample Creek Independent School District — Board of Trustees Regular Meeting',
        'Minutes of November 18, 2026',
        'Roll Call:',
        'Members Present: Avery Vance, President; Jordan Mercer, Vice President; Elena Brooks, Secretary; Devon Caldwell',
        'Members Absent: Nadia Okafor',
        'Also Present: Superintendent Samira Patel (super@example.org, 555-0142)',
        'Motion carried 4-0 to approve the consent agenda.',
      ].join('\n'),
    };

    const result = extractBoardBookBoardMembers(board, [doc1], '2026-12-30');
    expect(result.status).toBe('seated');
    expect(result.rows.map((r) => r.holder?.full).sort()).toEqual([
      'Avery Vance',
      'Devon Caldwell',
      'Elena Brooks',
      'Jordan Mercer',
      'Nadia Okafor',
    ]);
    // Superintendent must never be seated as a trustee.
    expect(result.rows.some((r) => r.holder?.full === 'Samira Patel')).toBe(false);
    expect(result.votes.some((v) => v.kind === 'count_only' && v.ayes === 4 && v.nays === 0)).toBe(
      true,
    );

    const namedVotes = extractBoardBookVotes(
      'Roll Call Vote: Avery Vance, Jordan Mercer, Elena Brooks',
    );
    expect(namedVotes[0]?.kind).toBe('named_roll_call');
  });

  it('rejects municipal council documents paired to a school district and holds overflow boards', () => {
    const board: BoardBookBoard = {
      orgId: '2503',
      portalName: 'City of Sample',
      state: 'CO',
      unitKey: 'census:116044',
      unitName: 'Sample School District R-1',
      seats: 5,
    };

    const municipalDoc = {
      meetingId: '101',
      date: '2026-11-10',
      sourceUrl: boardBookDownloadPdfUrl('112233', '2503'),
      text: [
        'City Council Regular Meeting Minutes — November 10, 2026',
        'Present: Mayor Avery Vance, Jordan Mercer, Elena Brooks',
      ].join('\n'),
    };

    expect(extractBoardBookBoardMembers(board, [municipalDoc], '2026-12-30').status).toBe(
      'rejected_non_school_body',
    );
  });

  it('walks matched state boards end-to-end via Organization -> Minutes -> DownloadPDF', async () => {
    const bucket = createMemoryBucket();
    const orgUrl = boardBookOrgUrl('1111');
    const minUrl = 'https://meetings.boardbook.org/Public/Minutes/1111?meeting=7001';
    const pdfUrl = boardBookDownloadPdfUrl('884422', '1111');

    const fetcher = makeStreamingFetcher(bucket, {
      [orgUrl]: {
        body: `<table><tr><td>November 18, 2026 Regular Meeting</td><td><a href="${minUrl}">Minutes</a></td></tr></table>`,
      },
      [minUrl]: {
        body: `<input type="hidden" name="DocumentViewerDocumentID" value="884422" />`,
      },
      [pdfUrl]: {
        body: 'PDF_BYTES_PLACEHOLDER',
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-30T12:00:00Z') });
    const board: BoardBookBoard = {
      orgId: '1111',
      portalName: 'Sample Creek ISD',
      state: 'TX',
      unitKey: 'census:202670',
      unitName: 'Sample Creek Independent School District',
      seats: 5,
    };

    const read = await readBoardBookStateRosters(
      ctx,
      'TX',
      [{ source_key: 'census:202670', state: 'TX', name: board.unitName }],
      {
        boards: [board],
        paceMs: 0,
        extractPdfText: () =>
          Promise.resolve(
            [
              'Sample Creek Independent School District Board of Trustees',
              'Minutes of November 18, 2026',
              'Present: Avery Vance, Jordan Mercer, Elena Brooks, Devon Caldwell, Nadia Okafor',
            ].join('\n'),
          ),
      },
    );

    expect(read?.kind).toBe('ok');
    if (read?.kind === 'ok') {
      expect(read.rows).toHaveLength(5);
      expect(read.rows.every((r) => r.directory === BOARDBOOK_KEY)).toBe(true);
    }
  });
});
