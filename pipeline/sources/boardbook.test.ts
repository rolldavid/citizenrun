import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  BOARDBOOK_KEY,
  BOARDBOOK_PUBLIC_URL,
  BOARDBOOK_SOURCE,
  DEFAULT_BOARDBOOK_MAX_BOARDS,
  KEYSTONE_AGENDA_KEY,
  KEYSTONE_AGENDA_ORIGIN,
  KEYSTONE_AGENDA_PUBLIC_URL,
  KEYSTONE_AGENDA_SOURCE,
  SOURCE_IDS,
  boardBookBoardsForState,
  boardBookDownloadPdfUrl,
  boardBookOrgIdOfUrl,
  boardBookOrgUrl,
  disambiguateBoardBookBoard,
  extractBoardBookBoardMembers,
  extractBoardBookDocumentViewerId,
  extractBoardBookInlineMinutesText,
  extractBoardBookRegularMeetingSchedule,
  extractBoardBookVotes,
  extractKeystoneOathAndVacancySignals,
  isAllowedPortalUrl,
  isBlankMinutesVoteForm,
  isBoardBookMaintenanceWindow,
  keystoneDownloadPdfUrl,
  keystoneOrgUrl,
  loadBoardBookBoards,
  loadKeystonePaBoards,
  mergeBoardBookRows,
  normalizeBoardBookMinutesText,
  parseBoardBookMeetingList,
  parseBoardBookOrganizationList,
  readBoardBookStateRosters,
  readKeystonePaSchoolBoards,
  selectBoardBookRotatingSlice,
  type BoardBookBoard,
  type KeystonePaBoard,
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
    expect(SOURCE_IDS).toEqual(['boardbook-school-boards', 'keystoneagenda-pa-schools']);
    expect(BOARDBOOK_SOURCE.key).toBe(BOARDBOOK_KEY);
    expect(KEYSTONE_AGENDA_SOURCE.key).toBe(KEYSTONE_AGENDA_KEY);
    expect(KEYSTONE_AGENDA_ORIGIN).toBe('https://meetings.keystoneagenda.com');
    expect(KEYSTONE_AGENDA_PUBLIC_URL).toBe('https://meetings.keystoneagenda.com/Public');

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

  it('loads PA Keystone Agenda boards excluding test/trial clients and separating CTC/IU/charter boards', async () => {
    const boards = await loadKeystonePaBoards();
    expect(boards.length).toBe(217);

    // Excluded generic test and Trial orgs must never appear.
    const orgIds = new Set(boards.map((b) => b.orgId));
    for (const excludedId of ['3916', '3918', '3919', '3924', '3954', '4039']) {
      expect(orgIds.has(excludedId)).toBe(false);
    }

    const matchedDistricts = boards.filter(
      (b) => b.boardKind === 'school_district' && b.unitKey !== null,
    );
    expect(matchedDistricts).toHaveLength(168);

    const careerCenters = boards.filter((b) => b.boardKind === 'career_center');
    const intermediateUnits = boards.filter((b) => b.boardKind === 'intermediate_unit');
    const charters = boards.filter((b) => b.boardKind === 'charter_school');
    expect(careerCenters.length).toBe(23);
    expect(intermediateUnits.length).toBe(10);
    expect(charters.length).toBe(4);

    // Career centers, IUs, and charters must NEVER join to a regular school district unitKey.
    for (const nonDistrict of [...careerCenters, ...intermediateUnits, ...charters]) {
      expect(nonDistrict.unitKey).toBeNull();
    }
  });

  it('strictly isolates BoardBook and Keystone Agenda portal hosts so they never cross-mix', () => {
    expect(keystoneOrgUrl('4135')).toBe(
      'https://meetings.keystoneagenda.com/Public/Organization/4135',
    );
    expect(keystoneDownloadPdfUrl('554433', '4135')).toBe(
      'https://meetings.keystoneagenda.com/Documents/DownloadPDF/554433?org=4135',
    );

    expect(isAllowedPortalUrl('https://meetings.boardbook.org/Public', 'boardbook')).toBe(true);
    expect(isAllowedPortalUrl('https://meetings.keystoneagenda.com/Public', 'boardbook')).toBe(
      false,
    );
    expect(isAllowedPortalUrl('https://meetings.keystoneagenda.com/Public', 'keystone')).toBe(true);
    expect(isAllowedPortalUrl('https://meetings.boardbook.org/Public', 'keystone')).toBe(false);

    const mixedHtml = `
      <ul>
        <li><a href="https://meetings.keystoneagenda.com/Public/Organization/4135">Allegheny Valley SD</a></li>
        <li><a href="https://meetings.boardbook.org/Public/Organization/1111">Cross Host BoardBook</a></li>
      </ul>
    `;
    const parsedKeystone = parseBoardBookOrganizationList(
      mixedHtml,
      KEYSTONE_AGENDA_PUBLIC_URL,
      'keystone',
    );
    expect(parsedKeystone.map((o) => o.orgId)).toEqual(['4135']);
  });

  it('derives regular meeting schedules, detects blank vote forms, and marks December oath/vacancy signals for verification', () => {
    const orgHtml = `
      <table>
        <tr><td>January 19, 2027 7:00 PM Regular Board Meeting</td><td><a href="/Public/Minutes/4135?meeting=901">Minutes</a></td></tr>
        <tr><td>February 16, 2027 7:00 PM Regular Board Meeting</td><td><a href="/Public/Minutes/4135?meeting=902">Minutes</a></td></tr>
        <tr><td>March 16, 2027 7:00 PM Regular Board Meeting</td><td><a href="/Public/Minutes/4135?meeting=903">Minutes</a></td></tr>
        <tr><td>April 20, 2027 7:00 PM Regular Board Meeting</td><td><a href="/Public/Minutes/4135?meeting=904">Minutes</a></td></tr>
        <tr><td>April 27, 2027 6:00 PM Special Workshop</td><td><a href="/Public/Minutes/4135?meeting=905">Minutes</a></td></tr>
      </table>
    `;
    const meetings = parseBoardBookMeetingList(orgHtml, '4135', KEYSTONE_AGENDA_ORIGIN, 'keystone');
    const schedule = extractBoardBookRegularMeetingSchedule(meetings);
    expect(schedule).toEqual({
      weekday: 'Tuesday',
      weeks: '3',
      hour: '19:00',
      datesUsed: 4,
      shareThatFits: 1,
    });

    // Blank minutes form guard: empty Yes/No cells and underscore placeholders must never be read as votes.
    const blankFormText = [
      'Roll Call Vote: ________________________',
      '| Member | Yes | No |',
      '| Alex Mercer |  |  |',
      '| Jordan Vance |  |  |',
      'Ayes: ____  Nays: ____',
    ].join('\n');
    expect(isBlankMinutesVoteForm(blankFormText)).toBe(true);
    expect(extractBoardBookVotes(blankFormText)).toEqual([]);

    // December oath-of-office and vacancy signals must always carry requiresVerification: true.
    const decMinutes = [
      'December 7, 2026 Annual Reorganization Meeting',
      'Judge Morgan Ellis administered the oath of office to newly elected Directors Alex Mercer and Jordan Vance.',
      'The Board accepted the resignation of Casey Lin effective December 15, 2026 and declared a vacancy.',
      'Contact clerk@example.test or 000-555-0199 for copies.',
    ].join('\n');
    const signals = extractKeystoneOathAndVacancySignals(decMinutes, {
      meetingDate: '2026-12-07',
      sourceUrl: keystoneDownloadPdfUrl('990011', '4135'),
    });
    expect(signals.some((s) => s.kind === 'december_oath_of_office')).toBe(true);
    expect(signals.some((s) => s.kind === 'resignation_or_vacancy')).toBe(true);
    expect(signals.map((s) => s.requiresVerification)).toEqual(signals.map(() => true));
    expect(signals.some((s) => s.excerpt.includes('clerk@example.test'))).toBe(false);
  });

  it('walks PA school boards via readKeystonePaSchoolBoards and skips career centers/IUs', async () => {
    const bucket = createMemoryBucket();
    const orgUrl = keystoneOrgUrl('4135');
    const minUrl = 'https://meetings.keystoneagenda.com/Public/Minutes/4135?meeting=8101';
    const pdfUrl = keystoneDownloadPdfUrl('771122', '4135');

    const fetcher = makeStreamingFetcher(bucket, {
      [orgUrl]: {
        body: `<table><tr><td>November 17, 2026 7:00 PM Regular Board Meeting</td><td><a href="${minUrl}">Minutes</a></td></tr></table>`,
      },
      [minUrl]: {
        body: `<input type="hidden" name="DocumentViewerDocumentID" value="771122" />`,
      },
      [pdfUrl]: {
        body: 'PDF_BYTES_PLACEHOLDER',
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-30T12:00:00Z') });

    const boards: readonly KeystonePaBoard[] = [
      {
        orgId: '4135',
        portalName: 'Allegheny Valley School District',
        state: 'PA',
        boardKind: 'school_district',
        matchStatus: 'one',
        unitKey: 'census:210869',
        unitName: 'Allegheny Valley School District',
        seats: 9,
      },
      {
        orgId: '4391',
        portalName: 'Beaver County CTC',
        state: 'PA',
        boardKind: 'career_center',
        matchStatus: 'none',
        unitKey: null,
        unitName: 'Beaver County CTC',
        seats: null,
      },
    ];

    const read = await readKeystonePaSchoolBoards(
      ctx,
      [{ source_key: 'census:210869', state: 'PA', name: 'Allegheny Valley School District' }],
      {
        boards,
        paceMs: 0,
        extractPdfText: () =>
          Promise.resolve(
            [
              'Allegheny Valley School District Board of School Directors',
              'Minutes of November 17, 2026',
              'Present: Alex Mercer, Jordan Vance, Morgan Ellis, Casey Lin, Taylor Brooks',
            ].join('\n'),
          ),
      },
    );

    expect(read?.kind).toBe('ok');
    if (read?.kind === 'ok') {
      expect(read.directory).toBe(KEYSTONE_AGENDA_KEY);
      expect(read.rows).toHaveLength(5);
      expect(read.rows.every((r) => r.directory === KEYSTONE_AGENDA_KEY)).toBe(true);
    }
  });

  it('advances deterministic 60-board rotating slices across consecutive days and wraps cleanly', () => {
    expect(DEFAULT_BOARDBOOK_MAX_BOARDS).toBe(60);

    // 150 boards with maxBoards=60: day 0 -> 0..59, day 1 -> 60..119, day 2 -> 120..149 + 0..29.
    const boards150 = Array.from({ length: 150 }, (_, idx) => idx);
    const day0 = selectBoardBookRotatingSlice(boards150, 60, '1970-01-01');
    const day1 = selectBoardBookRotatingSlice(boards150, 60, '1970-01-02');
    const day2 = selectBoardBookRotatingSlice(boards150, 60, '1970-01-03');
    const day3 = selectBoardBookRotatingSlice(boards150, 60, '1970-01-04');

    expect(day0).toEqual(Array.from({ length: 60 }, (_, idx) => idx));
    expect(day1).toEqual(Array.from({ length: 60 }, (_, idx) => 60 + idx));
    expect(day2).toEqual([
      ...Array.from({ length: 30 }, (_, idx) => 120 + idx),
      ...Array.from({ length: 30 }, (_, idx) => idx),
    ]);
    expect(day3).toEqual(Array.from({ length: 60 }, (_, idx) => 30 + idx));

    // Full Texas sweep (698 boards at 60/night): every single board is visited within 12 consecutive nights.
    const txIndices = Array.from({ length: 698 }, (_, idx) => idx);
    const visited = new Set<number>();
    for (let day = 0; day < 12; day += 1) {
      const date = new Date(Date.UTC(2026, 11, 31 + day)).toISOString().slice(0, 10);
      const slice = selectBoardBookRotatingSlice(txIndices, 60, date);
      expect(slice).toHaveLength(60);
      for (const idx of slice) visited.add(idx);
    }
    expect(visited.size).toBe(698);

    // Small states (<= 60 boards) return all boards without truncation.
    const small = Array.from({ length: 14 }, (_, idx) => idx);
    expect(selectBoardBookRotatingSlice(small, 60, '2026-12-31')).toEqual(small);
  });

  it('merges a partial rotated BoardBook slice with prior rows without dropping unvisited boards', async () => {
    expect(
      boardBookOrgIdOfUrl('https://meetings.boardbook.org/Documents/DownloadPDF/555?org=2001'),
    ).toBe('2001');
    expect(
      boardBookOrgIdOfUrl('https://meetings.boardbook.org/Public/DownloadMinutes/2002?meeting=9'),
    ).toBe('2002');

    const boards: readonly BoardBookBoard[] = [
      {
        orgId: '2001',
        portalName: 'Cedar Creek ISD',
        state: 'TX',
        unitKey: 'census:480001',
        unitName: 'Cedar Creek Independent School District',
        seats: 5,
      },
      {
        orgId: '2002',
        portalName: 'Oak Ridge ISD',
        state: 'TX',
        unitKey: 'census:480002',
        unitName: 'Oak Ridge Independent School District',
        seats: 5,
      },
      {
        orgId: '2003',
        portalName: 'Pine Valley ISD',
        state: 'TX',
        unitKey: 'census:480003',
        unitName: 'Pine Valley Independent School District',
        seats: 5,
      },
    ];

    const routes: Record<string, { readonly body: string }> = {};
    const textByPdf = new Map<string, string>();
    const makeBoardFixture = (orgId: string, docId: string, district: string, members: string) => {
      const orgUrl = boardBookOrgUrl(orgId);
      const minUrl = `https://meetings.boardbook.org/Public/Minutes/${orgId}?meeting=100`;
      const pdfUrl = boardBookDownloadPdfUrl(docId, orgId);
      routes[orgUrl] = {
        body: `<table><tr><td>November 18, 2026 Regular Meeting</td><td><a href="${minUrl}">Minutes</a></td></tr></table>`,
      };
      routes[minUrl] = {
        body: `<input type="hidden" name="DocumentViewerDocumentID" value="${docId}" />`,
      };
      routes[pdfUrl] = { body: pdfUrl };
      textByPdf.set(
        pdfUrl,
        `${district} Board of Trustees\nMinutes of November 18, 2026\nPresent: ${members}`,
      );
    };

    makeBoardFixture(
      '2001',
      '1001',
      'Cedar Creek Independent School District',
      'Avery Vance, Jordan Mercer',
    );
    makeBoardFixture(
      '2002',
      '1002',
      'Oak Ridge Independent School District',
      'Elena Brooks, Devon Caldwell',
    );
    makeBoardFixture(
      '2003',
      '1003',
      'Pine Valley Independent School District',
      'Nadia Okafor, Casey Lin',
    );

    const bucket = createMemoryBucket();
    const fetchedUrls: string[] = [];
    const baseFetcher = makeStreamingFetcher(bucket, routes);
    const fetcher: Fetcher = {
      ...baseFetcher,
      stream(req, consume) {
        fetchedUrls.push(req.url);
        return baseFetcher.stream(req, consume);
      },
    };

    // Day 0 (epochDay=0): maxBoards=2 -> visits boards 0 and 1 (2001 and 2002).
    const ctxDay0 = fixtureContext({ bucket, fetcher, now: new Date('1970-01-01T12:00:00Z') });
    const day0Read = await readBoardBookStateRosters(
      ctxDay0,
      'TX',
      boards.map((b) => ({ source_key: b.unitKey, state: 'TX', name: b.unitName })),
      {
        boards,
        maxBoards: 2,
        paceMs: 0,
        extractPdfText: (bytes) =>
          Promise.resolve(textByPdf.get(Buffer.from(bytes).toString('utf8')) ?? ''),
      },
    );
    expect(day0Read?.kind).toBe('ok');
    const day0Rows = day0Read?.kind === 'ok' ? day0Read.rows : [];
    expect(day0Rows.map((r) => `${r.unit.name}:${r.holder?.full ?? ''}`).sort()).toEqual([
      'Cedar Creek Independent School District:Avery Vance',
      'Cedar Creek Independent School District:Jordan Mercer',
      'Oak Ridge Independent School District:Devon Caldwell',
      'Oak Ridge Independent School District:Elena Brooks',
    ]);

    // Update board 2001's trustee list before Day 1.
    // Day 1 (epochDay=1): offset = (1 * 2) % 3 = 2 -> wraps cleanly to boards 2 (2003) and 0 (2001).
    // Board 2002 is NOT visited on Day 1 and MUST retain its prior officeholders!
    textByPdf.set(
      boardBookDownloadPdfUrl('1001', '2001'),
      `Cedar Creek Independent School District Board of Trustees\nMinutes of December 16, 2026\nPresent: Avery Vance, Morgan Ellis`,
    );
    fetchedUrls.length = 0;
    const ctxDay1 = fixtureContext({ bucket, fetcher, now: new Date('1970-01-02T12:00:00Z') });
    const day1Read = await readBoardBookStateRosters(
      ctxDay1,
      'TX',
      boards.map((b) => ({ source_key: b.unitKey, state: 'TX', name: b.unitName })),
      {
        boards,
        maxBoards: 2,
        priorRows: day0Rows,
        paceMs: 0,
        extractPdfText: (bytes) =>
          Promise.resolve(textByPdf.get(Buffer.from(bytes).toString('utf8')) ?? ''),
      },
    );

    // Day 1 must only fetch orgs 2003 and 2001 — never 2002.
    expect(fetchedUrls.some((u) => u.includes('/2003'))).toBe(true);
    expect(fetchedUrls.some((u) => u.includes('/2001'))).toBe(true);
    expect(fetchedUrls.some((u) => u.includes('/2002'))).toBe(false);

    expect(day1Read?.kind).toBe('ok');
    const day1Rows = day1Read?.kind === 'ok' ? day1Read.rows : [];
    expect(day1Rows.map((r) => `${r.unit.name}:${r.holder?.full ?? ''}`).sort()).toEqual([
      // Board 2001 updated: Jordan Mercer replaced by Morgan Ellis.
      'Cedar Creek Independent School District:Avery Vance',
      'Cedar Creek Independent School District:Morgan Ellis',
      // Board 2002 unvisited: preserved completely intact!
      'Oak Ridge Independent School District:Devon Caldwell',
      'Oak Ridge Independent School District:Elena Brooks',
      // Board 2003 newly visited: added!
      'Pine Valley Independent School District:Casey Lin',
      'Pine Valley Independent School District:Nadia Okafor',
    ]);

    // Pure merge helper preserves prior rows when freshRows is empty.
    expect(mergeBoardBookRows(day1Rows, [])).toHaveLength(6);
  });

  it('extracts NewDocumentViewerDocumentID (id/name), parses Present/Absent while excluding staff, and reads inline HTML text minutes', async () => {
    // Live BoardBook viewer markup uses id="NewDocumentViewerDocumentID".
    expect(
      extractBoardBookDocumentViewerId(
        '<div class="viewer"><input type="hidden" id="NewDocumentViewerDocumentID" value="942105" /></div>',
      ),
    ).toBe('942105');
    expect(
      extractBoardBookDocumentViewerId(
        '<input value="778899" type="hidden" id="NewDocumentViewerDocumentID">',
      ),
    ).toBe('778899');
    expect(
      extractBoardBookDocumentViewerId(
        '<input type="hidden" name="NewDocumentViewerDocumentID" value="334455" />',
      ),
    ).toBe('334455');
    expect(
      extractBoardBookDocumentViewerId(
        '<script>var NewDocumentViewerDocumentID = "661122";</script>',
      ),
    ).toBe('661122');

    // Present/Absent lines that mix staff (Superintendent, Board Attorney, Recording Secretary)
    // must seat only trustees (both present and absent) and exclude all staff.
    const mixedRollCallText = [
      'Sample Prairie Independent School District — Board of Trustees',
      'Minutes of November 18, 2026',
      'Present:',
      'Avery Vance, President',
      'Jordan Mercer, Vice President',
      'Elena Brooks, Secretary',
      'Devon Caldwell, Member',
      'Samira Patel, Superintendent',
      'Liam Hargrove, Board Attorney',
      'Tessa Whitfield, Recording Secretary',
      '',
      'Absent:',
      'Nadia Okafor',
    ].join('\n');

    const normalized = normalizeBoardBookMinutesText(mixedRollCallText);
    expect(normalized).not.toContain('Samira Patel');
    expect(normalized).not.toContain('Liam Hargrove');
    expect(normalized).not.toContain('Tessa Whitfield');

    const board: BoardBookBoard = {
      orgId: '3101',
      portalName: 'Sample Prairie ISD',
      state: 'TX',
      unitKey: 'census:483101',
      unitName: 'Sample Prairie Independent School District',
      seats: 5,
    };

    const bucket = createMemoryBucket();
    const orgUrl = boardBookOrgUrl('3101');
    const minUrl = 'https://meetings.boardbook.org/Public/Minutes/3101?meeting=9001';
    const pdfUrl = boardBookDownloadPdfUrl('942105', '3101');

    const fetcher = makeStreamingFetcher(bucket, {
      [orgUrl]: {
        body: `<table><tr><td>November 18, 2026 Regular Board Meeting</td><td><a href="${minUrl}">Minutes</a></td></tr></table>`,
      },
      [minUrl]: {
        body: `<html><body><input type="hidden" id="NewDocumentViewerDocumentID" value="942105"></body></html>`,
      },
      [pdfUrl]: { body: 'PDF_PLACEHOLDER' },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-30T12:00:00Z') });
    const pdfRead = await readBoardBookStateRosters(
      ctx,
      'TX',
      [{ source_key: board.unitKey, state: 'TX', name: board.unitName }],
      {
        boards: [board],
        paceMs: 0,
        extractPdfText: () => Promise.resolve(mixedRollCallText),
      },
    );
    expect(pdfRead?.kind).toBe('ok');
    if (pdfRead?.kind === 'ok') {
      expect(pdfRead.rows.map((r) => r.holder?.full).sort()).toEqual([
        'Avery Vance',
        'Devon Caldwell',
        'Elena Brooks',
        'Jordan Mercer',
        'Nadia Okafor',
      ]);
      expect(pdfRead.rows.some((r) => r.holder?.full === 'Samira Patel')).toBe(false);
      expect(pdfRead.rows.some((r) => r.holder?.full === 'Liam Hargrove')).toBe(false);
      expect(pdfRead.rows.some((r) => r.holder?.full === 'Tessa Whitfield')).toBe(false);
    }

    // Inline HTML text minutes fallback (no DocumentViewerDocumentID / no separate PDF file).
    const inlineHtml = `
      <html>
        <body>
          <nav>BoardBook Navigation Menu</nav>
          <div class="minutes-content">
            <h2>Sample Inline Independent School District Board of Trustees</h2>
            <p>Regular Meeting Minutes — November 18, 2026</p>
            <p>Present: Morgan Ellis, President; Casey Lin, Vice President; Taylor Brooks; Riley Quinn, Superintendent</p>
            <p>Absent: Harper Shaw</p>
          </div>
        </body>
      </html>
    `;
    const extractedInline = extractBoardBookInlineMinutesText(inlineHtml);
    expect(extractedInline).not.toBeNull();
    expect(extractedInline).toContain('Morgan Ellis');

    const inlineBoard: BoardBookBoard = {
      orgId: '3102',
      portalName: 'Sample Inline ISD',
      state: 'TX',
      unitKey: 'census:483102',
      unitName: 'Sample Inline Independent School District',
      seats: 5,
    };
    const inlineOrgUrl = boardBookOrgUrl('3102');
    const inlineMinUrl = 'https://meetings.boardbook.org/Public/Minutes/3102?meeting=9002';
    const inlineFetcher = makeStreamingFetcher(bucket, {
      [inlineOrgUrl]: {
        body: `<table><tr><td>November 18, 2026 Regular Meeting</td><td><a href="${inlineMinUrl}">Minutes</a></td></tr></table>`,
      },
      [inlineMinUrl]: { body: inlineHtml },
    });
    const inlineCtx = fixtureContext({
      bucket,
      fetcher: inlineFetcher,
      now: new Date('2026-12-30T12:00:00Z'),
    });
    const inlineRead = await readBoardBookStateRosters(
      inlineCtx,
      'TX',
      [{ source_key: inlineBoard.unitKey, state: 'TX', name: inlineBoard.unitName }],
      { boards: [inlineBoard], paceMs: 0 },
    );
    expect(inlineRead?.kind).toBe('ok');
    if (inlineRead?.kind === 'ok') {
      expect(inlineRead.rows.map((r) => r.holder?.full).sort()).toEqual([
        'Casey Lin',
        'Harper Shaw',
        'Morgan Ellis',
        'Taylor Brooks',
      ]);
      expect(inlineRead.rows.some((r) => r.holder?.full === 'Riley Quinn')).toBe(false);
    }
  });

  it('skips BoardBook fetches during 06:00-11:00 UTC maintenance window preserving stored rows and alarms on >50 zero-extraction minutes pages', async () => {
    expect(isBoardBookMaintenanceWindow(new Date('2026-12-31T05:59:59Z'))).toBe(false);
    expect(isBoardBookMaintenanceWindow(new Date('2026-12-31T06:00:00Z'))).toBe(true);
    expect(isBoardBookMaintenanceWindow(new Date('2026-12-31T08:30:00Z'))).toBe(true);
    expect(isBoardBookMaintenanceWindow(new Date('2026-12-31T10:59:59Z'))).toBe(true);
    expect(isBoardBookMaintenanceWindow(new Date('2026-12-31T11:00:00Z'))).toBe(false);

    const bucket = createMemoryBucket();
    const fetchedDuringMaintenance: string[] = [];
    const baseFetcher = makeStreamingFetcher(bucket, {});
    const maintenanceFetcher: Fetcher = {
      ...baseFetcher,
      stream(req, consume) {
        fetchedDuringMaintenance.push(req.url);
        return baseFetcher.stream(req, consume);
      },
    };
    const priorRow = {
      directory: BOARDBOOK_KEY,
      unit: {
        state: 'TX',
        kind: 'school_district' as const,
        name: 'Cedar Creek Independent School District',
        county: null,
      },
      officeTitle: 'Board of Education Member',
      bodyName: 'Board of Education',
      seat: null,
      holder: {
        full: 'Avery Vance',
        first: 'Avery',
        middle: null,
        last: 'Vance',
        suffix: null,
        nickname: null,
      },
      role: 'President',
      party: null,
      termStart: null,
      termEnd: null,
      termYears: null,
      staggered: null,
      selection: 'elected' as const,
      electionMonth: null,
      electionYears: [],
      seatsByYear: null,
      electionMethod: null,
      electedFrom: null,
      formOfGovernment: null,
      bodySize: null,
      meetingSchedule: null,
      unitSite: null,
      bodyPage: null,
      officePage: null,
      sourceUrl: boardBookDownloadPdfUrl('1001', '2001'),
      quote: 'Present: Avery Vance',
      readOn: '2026-12-30',
      asOf: '2026-11-18',
    };

    const maintCtx = fixtureContext({
      bucket,
      fetcher: maintenanceFetcher,
      now: new Date('2026-12-31T08:30:00Z'),
    });
    const maintRead = await readBoardBookStateRosters(
      maintCtx,
      'TX',
      [
        {
          source_key: 'census:480001',
          state: 'TX',
          name: 'Cedar Creek Independent School District',
        },
      ],
      { priorRows: [priorRow], paceMs: 0 },
    );
    expect(fetchedDuringMaintenance).toEqual([]);
    expect(maintRead?.kind).toBe('ok');
    if (maintRead?.kind === 'ok') {
      expect(maintRead.rows.map((r) => r.holder?.full)).toEqual(['Avery Vance']);
    }

    // Zero-extraction alarm: opening 51 minutes pages with 0 document/text extractions emits warning & unreadLines alarm.
    const routes: Record<string, { readonly body: string }> = {};
    const boards51: BoardBookBoard[] = [];
    for (let i = 1; i <= 51; i += 1) {
      const orgId = String(5000 + i);
      const minUrl = `https://meetings.boardbook.org/Public/Minutes/${orgId}?meeting=${String(i)}`;
      routes[boardBookOrgUrl(orgId)] = {
        body: `<table><tr><td>November 18, 2026 Regular Meeting</td><td><a href="${minUrl}">Minutes</a></td></tr></table>`,
      };
      // Empty shell page with neither DocumentViewerDocumentID nor inline minutes text.
      routes[minUrl] = { body: '<html><body><div id="loading">Loading...</div></body></html>' };
      boards51.push({
        orgId,
        portalName: `Sample District ${String(i)}`,
        state: 'TX',
        unitKey: `census:${String(485000 + i)}`,
        unitName: `Sample District ${String(i)} Independent School District`,
        seats: 5,
      });
    }
    const warnings: string[] = [];
    const alarmCtx = fixtureContext({
      bucket,
      fetcher: makeStreamingFetcher(bucket, routes),
      now: new Date('2026-12-31T12:00:00Z'),
    });
    const origWarn = alarmCtx.log.warn.bind(alarmCtx.log);
    alarmCtx.log.warn = (event, fields) => {
      warnings.push(event);
      origWarn(event, fields);
    };
    const alarmRead = await readBoardBookStateRosters(
      alarmCtx,
      'TX',
      boards51.map((b) => ({ source_key: b.unitKey, state: 'TX', name: b.unitName })),
      { boards: boards51, maxBoards: 60, paceMs: 0 },
    );
    expect(warnings).toContain('boardbook.zero_document_extractions_alarm');
    expect(alarmRead?.kind).toBe('ok');
    if (alarmRead?.kind === 'ok') {
      expect(alarmRead.unreadLines.some((l) => l.includes('opened 51 minutes pages with 0'))).toBe(
        true,
      );
    }
  });
});
