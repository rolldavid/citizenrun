import { Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import type { FetchRequest, Fetcher, StreamMeta, StreamResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  OK_WATER_REGISTER,
  OK_WATER_REGISTER_CUTOFF,
  WATER_REGISTER_PACE_MS,
  WATER_REGISTER_SOURCES,
  WY_WATER_REGISTER,
  buildWaterRegisterSearchUrl,
  buildWaterSystemDetailUrl,
  corroborateWaterRegisterRows,
  isOkWaterRegisterMayorCurrent,
  loadWaterRegisterTargets,
  parseWaterRegisterSearchResults,
  parseWaterSystemDetailHtml,
  readWaterRegisterState,
} from './water-register.ts';
import type { WaterRegisterSystemTarget } from './water-register.ts';
import { directoryRow, holderName, rowCarriesContact } from './types.ts';

const READ_ON = '2026-12-29';

function makeContactsHtml(rowsHtml: string): string {
  return `
    <html>
      <body>
        <h3>Points of Contact</h3>
        <table>
          <tr><th>Type</th><th>Name</th><th>Title</th><th>Address</th><th>Phone</th><th>Email</th></tr>
          ${rowsHtml}
        </table>
      </body>
    </html>
  `;
}

function mockContext(
  handler: (req: FetchRequest) => { status: number; body: string } | { kind: 'refused' },
  today: string = READ_ON,
): {
  ctx: RunContext;
  requests: FetchRequest[];
  fetchSpy: ReturnType<typeof vi.fn>;
  downloadSpy: ReturnType<typeof vi.fn>;
  bucketPutSpy: ReturnType<typeof vi.fn>;
  warnSpy: ReturnType<typeof vi.fn>;
} {
  const requests: FetchRequest[] = [];
  const fetchSpy = vi.fn();
  const downloadSpy = vi.fn();
  const bucketPutSpy = vi.fn();
  const warnSpy = vi.fn();
  const fetcher: Fetcher = {
    fetch: fetchSpy,
    download: downloadSpy,
    stream: async (req, consume): Promise<StreamResult> => {
      requests.push(req);
      const reply = handler(req);
      if ('kind' in reply) return { kind: 'challenge', status: 403 };
      const buf = Buffer.from(reply.body, 'utf8');
      const meta: StreamMeta = {
        status: reply.status,
        contentType: 'text/html',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: buf.byteLength,
      };
      const outcome = await consume(Readable.from([buf]), meta);
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: reply.status,
        bytes: buf.byteLength,
        aborted: outcome === 'abort',
      };
    },
  };
  const ctx = {
    today,
    now: new Date(`${today}T12:00:00Z`),
    fetcher,
    bucket: { put: bucketPutSpy, getBytes: vi.fn() },
    log: { info: vi.fn(), warn: warnSpy, error: vi.fn() },
  } as unknown as RunContext;
  return { ctx, requests, fetchSpy, downloadSpy, bucketPutSpy, warnSpy };
}

describe('State drinking water register reader', () => {
  it('builds 2-year SearchDispatch URLs, detail URLs, and parses WaterSystemDetail links', () => {
    const searchUrl = buildWaterRegisterSearchUrl(WATER_REGISTER_SOURCES.OK.baseUrl, '2026-12-29');
    expect(searchUrl).toContain('JSP/SearchDispatch?');
    expect(searchUrl).toContain('WaterSystemType=C');
    expect(searchUrl).toContain('PointOfContactType=AC');
    expect(searchUrl).toContain('begin_date=12%2F29%2F2024');
    expect(searchUrl).toContain('end_date=12%2F29%2F2026');

    const listingHtml = `
      <table>
        <tr><td><a href="WaterSystemDetail.jsp?tinwsys_is_number=1001&tinwsys_st_code=OK&wsnumber=OK2000707">OK2000707</a></td></tr>
      </table>
    `;
    const map = parseWaterRegisterSearchResults(listingHtml);
    const query = map.get('OK2000707');
    expect(query).toBe('tinwsys_is_number=1001&tinwsys_st_code=OK&wsnumber=OK2000707');
    expect(buildWaterSystemDetailUrl(WATER_REGISTER_SOURCES.OK.baseUrl, query ?? '')).toBe(
      'https://sdwis.deq.state.ok.us/DWW/JSP/WaterSystemDetail.jsp?tinwsys_is_number=1001&tinwsys_st_code=OK&wsnumber=OK2000707',
    );
  });

  it('strips phone, street address, and email while reading, keeps MAYOR/VILLAGE PRESIDENT, excludes VICE/PRO TEM/PAST/SECRETARY and ignores CHAIRMAN on town pages', () => {
    const okTown: WaterRegisterSystemTarget = {
      state: 'OK',
      waterSystemNo: 'OK2000707',
      pageQuery: 'tinwsys_is_number=1&tinwsys_st_code=OK&wsnumber=OK2000707',
      systemName: 'ACHILLE',
      unitKind: 'town',
      unitName: 'Achille town',
      county: 'BRYAN',
    };

    const html = makeContactsHtml(`
      <tr>
        <td>AC</td>
        <td>Owen Gallagher</td>
        <td>CHAIRMAN</td>
        <td>123 Main St, Achille, OK 74720</td>
        <td>580-555-0101</td>
        <td>chair@example.invalid</td>
      </tr>
      <tr>
        <td>AC</td>
        <td>Gavin Porter</td>
        <td>VICE MAYOR</td>
        <td>123 Main St, Achille, OK 74720</td>
        <td>580-555-0102</td>
        <td>vice@example.invalid</td>
      </tr>
      <tr>
        <td>AC</td>
        <td>Tessa Holloway</td>
        <td>MAYOR PRO TEM</td>
        <td>123 Main St, Achille, OK 74720</td>
        <td>580-555-0103</td>
        <td>protem@example.invalid</td>
      </tr>
      <tr>
        <td>AC</td>
        <td>Samira Haddad</td>
        <td>PAST MAYOR</td>
        <td>123 Main St, Achille, OK 74720</td>
        <td>580-555-0104</td>
        <td>past@example.invalid</td>
      </tr>
      <tr>
        <td>AC</td>
        <td>Clara Vance</td>
        <td>SECRETARY</td>
        <td>123 Main St, Achille, OK 74720</td>
        <td>580-555-0105</td>
        <td>sec@example.invalid</td>
      </tr>
      <tr>
        <td>EC</td>
        <td>Jordan Ellis</td>
        <td>MAYOR</td>
        <td>123 Main St, Achille, OK 74720</td>
        <td>580-555-0106</td>
        <td>mayor@example.invalid</td>
      </tr>
      <tr>
        <td>FC</td>
        <td>Jordan Ellis</td>
        <td>MAYOR</td>
        <td>123 Main St, Achille, OK 74720</td>
        <td>580-555-0106</td>
        <td>mayor@example.invalid</td>
      </tr>
    `);

    const parsed = parseWaterSystemDetailHtml(html, okTown, {
      sourceUrl: buildWaterSystemDetailUrl(WATER_REGISTER_SOURCES.OK.baseUrl, okTown.pageQuery),
      readOn: READ_ON,
    });

    expect(parsed.ignoredTownChairmen).toEqual(['OK2000707']);
    expect(parsed.heldMultipleHeads).toEqual([]);
    expect(parsed.rows).toHaveLength(1);
    const [row] = parsed.rows;
    expect(row).toBeDefined();
    if (row === undefined) return;
    expect(row.holder?.full).toBe('Jordan Ellis');
    expect(row.officeTitle).toBe('Mayor');
    expect(row.role).toBe('Mayor');
    expect(row.requiresSecondProof).toBe(true);
    expect(row.asOf).toBeNull();
    expect(row.readOn).toBe(READ_ON);
    expect(rowCarriesContact(row)).toBe(false);
    expect(JSON.stringify(row)).not.toMatch(/example\.invalid|555-|123 Main St|74720/iu);
  });

  it('extracts The Honorable NAME, Mayor from Oklahoma address lines while discarding street/box/zip, and accepts CHAIRMAN on water boards', () => {
    const okTown: WaterRegisterSystemTarget = {
      state: 'OK',
      waterSystemNo: 'OK1021613',
      pageQuery: 'tinwsys_is_number=2&tinwsys_st_code=OK&wsnumber=OK1021613',
      systemName: 'ADAIR',
      unitKind: 'town',
      unitName: 'Adair town',
      county: 'MAYES',
    };

    const okHonHtml = makeContactsHtml(`
      <tr>
        <td>AC</td>
        <td></td>
        <td></td>
        <td>The Honorable Priya Nair, Mayor<br/>P.O. Box 100<br/>123 Main St, Adair, OK 74330</td>
        <td>918-555-0190</td>
        <td>town@example.invalid</td>
      </tr>
    `);

    const okParsed = parseWaterSystemDetailHtml(okHonHtml, okTown, {
      sourceUrl: buildWaterSystemDetailUrl(WATER_REGISTER_SOURCES.OK.baseUrl, okTown.pageQuery),
      readOn: READ_ON,
    });
    expect(okParsed.rows).toHaveLength(1);
    expect(okParsed.rows[0]?.holder?.full).toBe('Priya Nair');
    expect(okParsed.rows[0]?.officeTitle).toBe('Mayor');
    expect(okParsed.rows[0]?.requiresSecondProof).toBe(true);
    expect(JSON.stringify(okParsed.rows[0])).not.toMatch(
      /Box 100|123 Main St|74330|555-|example\.invalid/iu,
    );

    const wyBoard: WaterRegisterSystemTarget = {
      state: 'WY',
      waterSystemNo: 'WY5600968',
      pageQuery: 'tinwsys_is_number=3&tinwsys_st_code=WY&wsnumber=WY5600968',
      systemName: 'AMERICAN ROAD W&S DISTRICT',
      unitKind: 'special_district',
      unitName: 'American Road Water and Sewer District',
      county: 'CAMPBELL',
    };

    const wyBoardHtml = makeContactsHtml(`
      <tr>
        <td>AC</td>
        <td>Devon Brooks</td>
        <td>CHAIRMAN</td>
        <td>123 Main St, Gillette, WY 82716</td>
        <td>307-555-0140</td>
        <td>board@example.invalid</td>
      </tr>
    `);

    const wyParsed = parseWaterSystemDetailHtml(wyBoardHtml, wyBoard, {
      sourceUrl: buildWaterSystemDetailUrl(WATER_REGISTER_SOURCES.WY.baseUrl, wyBoard.pageQuery),
      readOn: READ_ON,
    });
    expect(wyParsed.rows).toHaveLength(1);
    expect(wyParsed.rows[0]?.holder?.full).toBe('Devon Brooks');
    expect(wyParsed.rows[0]?.role).toBe('Chairman');
    expect(wyParsed.rows[0]?.officeTitle).toBe('Board of Directors');
    expect(wyParsed.rows[0]?.requiresSecondProof).toBe(true);
  });

  it('holds BOTH names when two distinct mayors appear on one system page', () => {
    const ilVillage: WaterRegisterSystemTarget = {
      state: 'IL',
      waterSystemNo: 'IL0430050',
      pageQuery: 'tinwsys_is_number=4&tinwsys_st_code=IL&wsnumber=IL0430050',
      systemName: 'ADDISON',
      unitKind: 'village',
      unitName: 'Addison village',
      county: 'DUPAGE',
    };

    const twoMayorsHtml = makeContactsHtml(`
      <tr><td>AC</td><td>Caleb Mercer</td><td>VILLAGE PRESIDENT</td><td>123 Main St</td><td>630-555-0101</td><td>a@example.invalid</td></tr>
      <tr><td>EC</td><td>Naomi Bennett</td><td>MAYOR</td><td>123 Main St</td><td>630-555-0102</td><td>b@example.invalid</td></tr>
    `);

    const parsed = parseWaterSystemDetailHtml(twoMayorsHtml, ilVillage, {
      sourceUrl: buildWaterSystemDetailUrl(WATER_REGISTER_SOURCES.IL.baseUrl, ilVillage.pageQuery),
      readOn: READ_ON,
    });
    expect(parsed.rows).toEqual([]);
    expect(parsed.heldMultipleHeads).toEqual(['Caleb Mercer', 'Naomi Bennett']);
  });

  it('enforces second-proof corroboration (never solo) and drops Oklahoma mayors on/after 2027-04-06 until refreshed', () => {
    expect(OK_WATER_REGISTER_CUTOFF).toBe('2027-04-06');
    expect(isOkWaterRegisterMayorCurrent('2026-12-29', '2027-04-05')).toBe(true);
    expect(isOkWaterRegisterMayorCurrent('2026-12-29', '2027-04-06')).toBe(false);
    expect(isOkWaterRegisterMayorCurrent('2027-04-06', '2027-04-06')).toBe(false);
    expect(isOkWaterRegisterMayorCurrent('2027-04-10', '2027-04-10')).toBe(true);

    const makeRegRow = (state: string, unit: string, person: string, readOn = READ_ON) =>
      directoryRow({
        directory: `${state.toLowerCase()}-water-register`,
        unit: { state, name: unit, kind: 'town', county: null },
        officeTitle: 'Mayor',
        holder: holderName(person),
        role: 'Mayor',
        selection: 'elected',
        requiresSecondProof: true,
        sourceUrl: WATER_REGISTER_SOURCES[state as 'OK' | 'IL'].baseUrl,
        quote: `${unit} | Mayor | ${person}`,
        readOn,
      });

    const makeSecondRow = (state: string, unit: string, person: string) =>
      directoryRow({
        directory: 'town-official-site',
        unit: { state, name: unit, kind: 'town', county: null },
        officeTitle: 'Mayor',
        holder: holderName(person),
        selection: 'elected',
        sourceUrl: 'https://example.invalid/officials',
        quote: `${unit} | Mayor | ${person}`,
        readOn: READ_ON,
      });

    // Before 2027-04-06: matching OK row corroborates, solo row stays held, mismatching row conflicts.
    const beforeVote = corroborateWaterRegisterRows({
      registerRows: [
        makeRegRow('OK', 'Achille', 'Jordan Ellis', '2026-12-29'),
        makeRegRow('OK', 'Adair', 'Priya Nair', '2026-12-29'),
        makeRegRow('IL', 'Abingdon', 'Devon Brooks', '2026-12-29'),
      ],
      secondProofRows: [
        makeSecondRow('OK', 'Achille', 'Jordan Ellis'),
        makeSecondRow('IL', 'Abingdon', 'Clara Vance'),
      ],
      today: '2027-04-05',
    });

    expect(
      beforeVote.corroborated.map((r) => [r.unit.name, r.holder?.full, r.requiresSecondProof]),
    ).toEqual([['Achille', 'Jordan Ellis', false]]);
    expect(beforeVote.heldUnconfirmed.map((r) => r.unit.name)).toEqual(['Adair']);
    expect(beforeVote.heldConflict).toHaveLength(1);
    expect(beforeVote.droppedExpiredOk).toEqual([]);

    // On 2027-04-06: pre-vote Oklahoma water-register mayors are dropped; post-vote refresh is accepted.
    const onVoteDay = corroborateWaterRegisterRows({
      registerRows: [
        makeRegRow('OK', 'Achille', 'Jordan Ellis', '2026-12-29'),
        makeRegRow('OK', 'Adair', 'Priya Nair', '2027-04-12'),
      ],
      secondProofRows: [
        makeSecondRow('OK', 'Achille', 'Jordan Ellis'),
        makeSecondRow('OK', 'Adair', 'Priya Nair'),
      ],
      today: '2027-04-12',
    });

    expect(onVoteDay.droppedExpiredOk.map((r) => r.unit.name)).toEqual(['Achille']);
    expect(onVoteDay.corroborated.map((r) => r.unit.name)).toEqual(['Adair']);
  });

  it('warms up Wyoming start page + search form, paces at 3s between detail pages, and stops after 5 consecutive empty-contact pages', async () => {
    expect(WATER_REGISTER_PACE_MS).toBe(3_000);

    const targets: WaterRegisterSystemTarget[] = Array.from({ length: 7 }, (_, idx) => ({
      state: 'WY',
      waterSystemNo: `WY560000${String(idx + 1)}`,
      pageQuery: `tinwsys_is_number=${String(idx + 1)}&tinwsys_st_code=WY&wsnumber=WY560000${String(idx + 1)}`,
      systemName: `TOWN ${String(idx + 1)}`,
      unitKind: 'town',
      unitName: `Town ${String(idx + 1)}`,
      county: 'LARAMIE',
    }));

    const delays: number[] = [];
    const { ctx, requests, fetchSpy, downloadSpy, bucketPutSpy } = mockContext((req) => {
      if (req.url === WATER_REGISTER_SOURCES.WY.baseUrl || req.url.includes('SearchDispatch')) {
        return { status: 200, body: '<html><body>WY DWW Session Ready</body></html>' };
      }
      // Every detail page returns an empty body with no Points of Contact rows.
      return { status: 200, body: '<html><body><p>No records</p></body></html>' };
    });

    const result = await readWaterRegisterState(ctx, 'WY', {
      targets,
      sleep: (ms) => {
        delays.push(ms);
        return Promise.resolve();
      },
    });

    expect(result).toEqual({
      kind: 'format',
      directory: WY_WATER_REGISTER.key,
      url: WATER_REGISTER_SOURCES.WY.baseUrl,
    });
    // 2 warmup requests (start page + SearchDispatch) + strictly 5 empty detail pages (not 7!).
    expect(requests).toHaveLength(7);
    expect(requests[0]?.url).toBe(WATER_REGISTER_SOURCES.WY.baseUrl);
    expect(requests[1]?.url).toContain('JSP/SearchDispatch?');
    expect(delays).toEqual([3000, 3000, 3000, 3000]);
    expect(requests.every((r) => r.transientStream === true)).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(downloadSpy).not.toHaveBeenCalled();
    expect(bucketPutSpy).not.toHaveBeenCalled();

    // Verify Oklahoma reader also works end-to-end strictly in memory.
    const okTarget: WaterRegisterSystemTarget = {
      state: 'OK',
      waterSystemNo: 'OK2000707',
      pageQuery: 'tinwsys_is_number=1&tinwsys_st_code=OK&wsnumber=OK2000707',
      systemName: 'ACHILLE',
      unitKind: 'town',
      unitName: 'Achille town',
      county: 'BRYAN',
    };
    const okMock = mockContext(() => ({
      status: 200,
      body: makeContactsHtml(
        '<tr><td>AC</td><td>Jordan Ellis</td><td>MAYOR</td><td>123 Main St</td><td>580-555-0100</td><td>m@example.invalid</td></tr>',
      ),
    }));
    const okRes = await readWaterRegisterState(okMock.ctx, 'OK', {
      targets: [okTarget],
      sleep: async () => {},
    });
    expect(okRes.kind).toBe('ok');
    if (okRes.kind === 'ok') {
      expect(okRes.directory).toBe(OK_WATER_REGISTER.key);
      expect(okRes.rows.map((r) => [r.unit.name, r.holder?.full, r.requiresSecondProof])).toEqual([
        ['Achille', 'Jordan Ellis', true],
      ]);
    }
  });

  it('loads verified water register targets for all five states and fails instead of returning ok on empty targets', async () => {
    for (const st of ['GA', 'IL', 'MS', 'OK', 'WY'] as const) {
      const targets = loadWaterRegisterTargets(st);
      expect(targets.length, st).toBeGreaterThan(0);
      expect(targets.every((t) => t.state === st && t.pageQuery.length > 0)).toBe(true);
    }

    const emptyMock = mockContext(() => ({ status: 200, body: '' }));
    const res = await readWaterRegisterState(emptyMock.ctx, 'OK');
    expect(res).toEqual({ kind: 'failed', directory: OK_WATER_REGISTER.key });
    expect(emptyMock.warnSpy).toHaveBeenCalledWith('roster.empty_targets', {
      directory: OK_WATER_REGISTER.key,
      state: 'OK',
    });
  });
});
