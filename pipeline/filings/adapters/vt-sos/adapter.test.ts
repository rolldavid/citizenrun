import { join } from 'node:path';
import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { Fetcher, FetchRequest, FetchResult } from '../../../lib/fetch/types.ts';
import { readSheetsSync } from '../../../lib/xlsx-sync.ts';
import { writeXlsx } from '../../../lib/xlsx.ts';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { readSavedSample } from '../../../testing/saved-sample.ts';
import { filingKey } from '../../filing-key.ts';
import { mapStatus, UnmappedStatusError } from '../../status-map.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import { vtParseContext as ctx } from './__fixtures__/zz-parse-context.fixtures.ts';
import { VT_LIST_PAGE, vtSos, vtSosPrimaryElection } from './adapter.ts';
import { fullCheck } from './check-full.ts';
import { VT_SOS_STATUS } from './status-map.ts';

const sample = (name: string) =>
  readSavedSample(join(import.meta.dirname, '__fixtures__', 'vt-sos-' + name + '.xlsx'));
const [general, primary, malformed] = await Promise.all([
  sample('general'),
  sample('primary'),
  sample('malformed'),
]);
const bytes = (text: string) => new TextEncoder().encode(text);

async function oneRow(office: string, district = 'N/A') {
  const sheets = readSheetsSync(general.bytes);
  const [regular, write] = sheets;
  if (!regular || !write) throw new Error('missing candidate sheet');
  regular.rows.splice(1, Infinity, [
    office,
    district,
    'Sample Fixture',
    'Fixture Residence',
    'INDEPENDENT',
    '123 Fixture St, Testville, ZZ 00000',
    'Testville',
    'ZZ',
    '00000',
    '919-555-0100',
    '919-555-0100',
    'fixture@example.test',
    'https://example.test/website',
    '2',
    'ONE',
    'https://example.test/disclosure',
  ]);
  write.rows.splice(1);
  return vtSos.parse(await writeXlsx(sheets), ctx);
}

describe('Vermont candidate lists', () => {
  it.each([
    [vtSos, general, 20, 'general', '2026-11-03'],
    [vtSosPrimaryElection, primary, 16, 'primary', '2026-08-11'],
  ] as const)('parses the saved list for $0.id', (adapter, saved, count, kind, date) => {
    const result = adapter.parse(saved.bytes, ctx);
    expect(result.errors).toBe(0);
    expect(result.rows).toHaveLength(count);
    for (const filing of result.rows) {
      expect(AllowedFilingRowSchema.parse(filing.row)).toMatchObject({
        source_url: saved.meta.url,
        election_date: date,
        filed_on: null,
      });
      expect(filing.electionKind).toBe(kind);
      expect(filing.officeHint).not.toBeNull();
    }
    expectNoPersonalData(result.rows);
    expect(result.statusLabels).toEqual(['qualified', 'registered write-in']);
    expect(result.rows.slice(0, -2).every((f) => f.row.status === 'qualified')).toBe(true);
    for (const filing of result.rows.slice(-2)) {
      expect(filing.row).toMatchObject({ status: 'filed', party: null });
      expect(filing.facts).toEqual([]);
    }
    expect(fullCheck(adapter, saved.bytes, ctx)).toEqual({
      rows: count,
      errors: 0,
      placed: count,
      unplaced: 0,
      unresolvedElections: kind === 'primary' ? 2 : 0,
      statusLabels: 2,
      partyLabels: kind === 'primary' ? 3 : 14,
      invalidRows: 0,
      personalRows: 0,
    });
  });

  it('refuses a changed header, missing sheet, or wrong election', async () => {
    expect(() => vtSos.parse(malformed.bytes, ctx)).toThrow(FilingFormatError);
    expect(() => vtSos.parse(primary.bytes, ctx)).toThrow(FilingFormatError);
    const sheets = readSheetsSync(primary.bytes);
    const missing = await writeXlsx(sheets.filter((s) => s.name !== 'PROGRESSIVE'));
    expect(() => vtSosPrimaryElection.parse(missing, ctx)).toThrow(FilingFormatError);
    const write = sheets.find((s) => s.name === 'REGISTERED WRITE-IN');
    if (!write?.rows[0]) throw new Error('missing write-in header');
    write.rows[0][4] = 'PARTY';
    const changed = await writeXlsx(sheets);
    expect(() => vtSosPrimaryElection.parse(changed, ctx)).toThrow(FilingFormatError);
  });

  it('refuses an HTML error page', () => {
    for (const adapter of [vtSos, vtSosPrimaryElection]) {
      expect(() =>
        adapter.parse(bytes('<html><body>Service Unavailable</body></html>'), ctx),
      ).toThrow(FilingFormatError);
    }
  });

  it('reads the House district and suffix from the general write-in columns', async () => {
    const sheets = readSheetsSync(general.bytes);
    const write = sheets.find((s) => s.name === 'Registered Write-in Candidates');
    if (!write) throw new Error('missing write-in sheet');
    write.rows.push([
      'State Representative',
      null,
      'LAMOILLE WASHINGTON',
      'Sample',
      'Q.',
      'Fixture',
      'Jr.',
    ]);
    const result = vtSos.parse(await writeXlsx(sheets), ctx);
    expect(result.errors).toBe(0);
    expect(result.rows.at(-1)).toMatchObject({
      officeHint: 'vt-vermont-lamoille-washington-state-house-district',
      row: {
        district_text: 'LAMOILLE WASHINGTON',
        middle_name: 'Q.',
        suffix: 'jr',
        party: null,
        status: 'filed',
      },
    });
  });

  it('reads past primary titles and counts a row on the wrong party tab as an error', async () => {
    const sheets = readSheetsSync(primary.bytes);
    const [democratic, progressive] = sheets;
    if (!democratic || !progressive?.rows[1]) throw new Error('missing primary sheets');
    democratic.rows.unshift(['Fixture title']);
    progressive.rows.unshift(['Fixture title'], ['Fixture subtitle']);
    const row = democratic.rows[2];
    if (!row) throw new Error('missing primary row');
    row[4] = 'PROGRESSIVE';
    const result = vtSosPrimaryElection.parse(await writeXlsx(sheets), ctx);
    expect(result.errors).toBe(1);
    expect(result.rows).toHaveLength(15);
    expect(result.rows.filter((f) => f.row.party === 'progressive')).toHaveLength(1);
  });

  it('refuses to infer an election from the replay day or from ambiguous dates', () => {
    expect(() => vtSos.parse(general.bytes, { ...ctx, elections: [] })).toThrow(FilingFormatError);
    const election = ctx.elections.find(
      (e) => e.kind === 'general' && e.officeSlug === 'vt-governor-of-vermont',
    );
    if (!election) throw new Error('missing governor election');
    expect(() =>
      vtSos.parse(general.bytes, {
        ...ctx,
        elections: [...ctx.elections, { ...election, date: '2026-03-03' }],
      }),
    ).toThrow(FilingFormatError);
  });

  it('keeps no personal data in any row or fact', async () => {
    const result = await oneRow('GOVERNOR');
    expect(result.rows).toHaveLength(1);
    expectNoPersonalData(result.rows);
    expect(JSON.stringify(result)).not.toMatch(
      /Fixture Residence|Fixture St|Testville|555-0100|example\.test/u,
    );
  });

  it('reads five ballot names and five primary names, including suffixes and separate write-in columns', () => {
    const names = (raw: Uint8Array, primaryList: boolean) =>
      (primaryList ? vtSosPrimaryElection : vtSos)
        .parse(raw, ctx)
        .rows.map(({ row }) => [row.first_name, row.middle_name, row.last_name, row.suffix]);
    const first = ['Sample', 'Q.', 'Fixtureaaa', 'jr'];
    const g = names(general.bytes, false),
      p = names(primary.bytes, true);
    expect([...g.slice(0, 4), g.at(-1)]).toEqual([
      first,
      ['Sample', 'Q.', 'Fixtureaag', null],
      ['Sample', 'Q.', 'Fixtureaaj', null],
      ['Sample', 'Q.', 'Fixtureaam', null],
      ['Sample', null, 'Fixturedxe', null],
    ]);
    expect([...p.slice(0, 4), p.at(-1)]).toEqual([
      first,
      ['Sample', null, 'Fixtureaab', null],
      ['Sample', 'Q.', 'Fixtureaad', null],
      ['Sample', null, 'Fixtureaah', null],
      ['Sample', 'Q.', 'Fixtureapx', null],
    ]);
  });

  it('maps every presence status and rejects an unknown label', () => {
    expect(mapStatus(VT_SOS_STATUS, 'Qualified')).toBe('qualified');
    expect(mapStatus(VT_SOS_STATUS, 'REGISTERED WRITE-IN')).toBe('filed');
    expect(() => mapStatus(VT_SOS_STATUS, 'winner')).toThrow(UnmappedStatusError);
  });

  it('lists every party label, preserving joint labels and leaving UNKNOWN unset', () => {
    const result = vtSos.parse(general.bytes, ctx);
    expect(result.partyLabels).toEqual([
      'DEM/PROG',
      'DEM/REP',
      'DEMOCRATIC',
      'FREEDOM AND UNITY',
      'GREEN',
      'INDEPENDENT',
      'PEACE AND JUSTICE',
      'PROG/DEM',
      'PROGRESSIVE',
      'REP/DEM',
      'REPUBLICAN',
      'UNAFFILIATED',
      'UNKNOWN',
      "WOMEN'S LIBERATION VEGI-ARYAN",
    ]);
    expect(result.rows.map((f) => f.row.party)).toEqual([
      'independent',
      'peace_and_justice',
      'freedom_and_unity',
      'republican',
      'progressive',
      'democratic',
      'democratic',
      'democratic',
      'prog_dem',
      'women_s_liberation_vegi_aryan',
      'dem_rep',
      'democratic',
      'dem_prog',
      'rep_dem',
      'democratic',
      null,
      'green',
      'independent',
      null,
      null,
    ]);
    const p = vtSosPrimaryElection.parse(primary.bytes, ctx);
    expect(p.partyLabels).toEqual(['DEMOCRATIC', 'PROGRESSIVE', 'REPUBLICAN']);
    expect(p.rows.slice(-4).map((f) => f.row.party)).toEqual([
      'progressive',
      'republican',
      null,
      null,
    ]);
  });

  it('retains a row outside the rules with a null hint and no facts', async () => {
    const result = await oneRow('FIXTURE OFFICE');
    expect(result.rows[0]).toMatchObject({ officeHint: null, facts: [] });
  });

  it('uses the district in the filing key and cross-checks the term and vote limit', () => {
    const filing = vtSos.parse(general.bytes, ctx).rows[8];
    if (!filing) throw new Error('missing senator');
    const { row } = filing;
    expect(
      filingKey({
        state: 'VT',
        source: vtSos.id,
        electionDate: row.election_date,
        officeText: row.office_text,
        rawName: row.name,
      }),
    ).toBe('VT|vt-sos|2026-11-03|state senator, chi ct 1|Sample Fixtureabl');
    expect(filing.facts.map((f) => [f.field, f.value])).toEqual([
      ['term_years', 2],
      ['seats', 3],
    ]);
    expect(vtSos.parse(general.bytes, ctx).rows[15]?.facts).toEqual([]);
  });

  it('counts malformed and duplicate rows without dropping a different district', async () => {
    const sheets = readSheetsSync(general.bytes);
    const regular = sheets[0];
    const candidate = regular?.rows[9];
    if (!candidate) throw new Error('missing senator');
    const other = [...candidate];
    other[1] = 'CHI N 1';
    regular.rows.push(candidate, other, ['GOVERNOR']);
    const parsed = vtSos.parse(await writeXlsx(sheets), ctx);
    expect(parsed.errors).toBe(2);
    expect(parsed.rows).toHaveLength(21);
    expect(
      parsed.rows.some((f) => f.officeHint === 'vt-vermont-chittenden-north-senatorial-district'),
    ).toBe(true);
  });
});
const page = [
  general.meta.url.replaceAll('2026', '2024'),
  primary.meta.url,
  general.meta.url,
  general.meta.url.replaceAll('2026', '2028').replace('outside.vermont.gov', 'example.test'),
]
  .map((url) => '<a href="' + url + '">XLSX</a>')
  .join('');

function fake(pageResult?: FetchResult, downloadResult?: FetchResult, html = page) {
  const bucket = memoryBucket();
  const run = filingsRunContext({ bucket, now: ctx.checkedAt });
  const requests: FetchRequest[] = [];
  const fetcher: Fetcher = {
    async fetch() {
      if (pageResult) return pageResult;
      const cacheKey = 'cache/raw/' + 'a'.repeat(64) + '.html';
      await bucket.putBytes(cacheKey, bytes(html), 'text/html');
      return {
        kind: 'ok',
        status: 200,
        finalUrl: VT_LIST_PAGE,
        cacheKey,
        contentType: 'text/html',
        etag: null,
        lastModified: null,
        sha256: 'a'.repeat(64),
        bytes: html.length,
      };
    },
    async download(req, key) {
      requests.push(req);
      if (downloadResult) return downloadResult;
      const saved = req.url === primary.meta.url ? primary : general;
      await bucket.putBytes(key, saved.bytes, saved.meta.contentType);
      return {
        kind: 'ok',
        status: 200,
        finalUrl: req.url,
        cacheKey: key,
        contentType: saved.meta.contentType,
        etag: '"fixture"',
        lastModified: null,
        sha256: saved.meta.sha256,
        bytes: saved.bytes.length,
      };
    },
    stream: () => Promise.reject(new Error('unexpected stream')),
  };
  return { bucket, requests, input: { run: { ...run, fetcher }, parse: ctx, previous: null } };
}

describe('Vermont discovery and conditional requests', () => {
  it.each([
    [vtSos, general],
    [vtSosPrimaryElection, primary],
  ] as const)('stores the newest XLSX and sidecar under $0.id', async (adapter, saved) => {
    const { input, bucket, requests } = fake();
    const base = 'raw/filings/VT/2026-12-15/' + adapter.id + '/120000Z';
    const result = await adapter.fetch(input);
    expect(result).toMatchObject({
      bodyKey: base + '.xlsx',
      url: saved.meta.url,
      sha256: saved.meta.sha256,
    });
    expect(await bucket.getBytes(base + '.xlsx')).toEqual(saved.bytes);
    expect(bucket.keys()).toContain(base + '.json');
    expect(requests[0]?.purpose).toBe('snapshot:' + adapter.id);
  });

  it('sends validators only for the same URL and stores nothing on 304', async () => {
    const previous = {
      url: general.meta.url,
      rawKey: 'raw/filings/VT/2026-12-14/vt-sos/081039Z.xlsx',
      sha256: general.meta.sha256,
      etag: '"old"',
      lastModified: null,
      fetchedAt: general.meta.fetchedAt,
    };
    const { input, bucket, requests } = fake(undefined, {
      kind: 'not_modified',
      finalUrl: previous.url,
    });
    expect(await vtSos.fetch({ ...input, previous })).toBeNull();
    expect(requests[0]?.conditional).toEqual({ etag: '"old"', lastModified: null });
    expect(bucket.keys().filter((k) => k.startsWith('raw/'))).toEqual([]);
    const other = fake();
    expect(await vtSosPrimaryElection.fetch({ ...other.input, previous })).not.toBeNull();
    expect(other.requests[0]?.conditional).toBeUndefined();
  });

  it("fetch maps the fetch layer's refusals", async () => {
    for (const [input, reason] of [
      [fake({ kind: 'disallowed', reason: 'blocked_host' }).input, 'disallowed'],
      [fake(undefined, { kind: 'challenge', status: 403 }).input, 'challenge'],
      [fake(undefined, { kind: 'error', status: null, reason: 'network' }).input, 'fetch_failed'],
      [
        fake(undefined, undefined, '<a href="http://outside.vermont.gov/">bad</a>').input,
        'fetch_failed',
      ],
    ] as const) {
      const error: unknown = await vtSos.fetch(input).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(FilingFetchError);
      expect(error).toMatchObject({ reason });
    }
  });
});
