import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AllowedFilingRowSchema } from '@citizenrun/shared';
import type { FetchRequest, FetchResult, Fetcher } from '../../../lib/fetch/types.ts';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { readSavedSample } from '../../../testing/saved-sample.ts';
import { filingKey } from '../../filing-key.ts';
import { mapStatus, UnmappedStatusError } from '../../status-map.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import { wyParseContext as ctx } from './__fixtures__/zz-parse-context.fixtures.ts';
import { escapeStrayQuotes, WY_LIST_PAGE, wySos, wySosPrimaryElection } from './adapter.ts';
import { fullCheck } from './check-full.ts';
import { WY_SOS_STATUS } from './status-map.ts';

const sample = (name: string) =>
  readSavedSample(join(import.meta.dirname, '__fixtures__', 'wy-sos-' + name + '.csv'));
const general = await sample('general');
const primary = await sample('primary');
const malformed = await sample('malformed');
const first = new TextDecoder().decode(general.bytes).split(/\r?\n/u).slice(0, 2).join('\n');
const bytes = (text: string) => new TextEncoder().encode(text);
const one = (text: string) => wySos.parse(bytes(text), ctx);

describe('Wyoming rosters', () => {
  it.each([
    [wySos, general, 20, 'general'],
    [wySosPrimaryElection, primary, 14, 'primary'],
  ] as const)('parses the saved list for $0.id', (adapter, saved, count, kind) => {
    expect(adapter).toMatchObject({
      id: kind === 'general' ? 'wy-sos' : 'wy-sos-primary-election',
      state: 'WY',
      class: 'fragmented',
      coversLocalOffices: false,
      conditional: true,
    });
    const result = adapter.parse(saved.bytes, ctx);
    expect(result.errors).toBe(0);
    expect(result.rows).toHaveLength(count);
    expect(result.statusLabels).toEqual(['filed']);
    for (const { row, officeHint, electionKind } of result.rows) {
      expect(AllowedFilingRowSchema.parse(row)).toEqual(row);
      expect(officeHint).not.toBeNull();
      expect(row.source_url).toBe(saved.meta.url);
      expect(row.election_date).toBe(kind === 'primary' ? '2026-08-18' : '2026-11-03');
      expect(electionKind).toBe(row.party === null ? 'retention' : kind);
      expect(row.status).toBe('filed');
    }
    expectNoPersonalData(result.rows);
  });

  it('refuses a changed header, wrong election, malformed record or HTML error page', () => {
    for (const raw of [
      malformed.bytes,
      primary.bytes,
      bytes(first + ',extra'),
      bytes('<html><body>Service Unavailable</body></html>'),
    ]) {
      expect(() => wySos.parse(raw, ctx)).toThrow(FilingFormatError);
    }
  });

  it('no personal data in any row, including a ten digit phone number', () => {
    const body = first.replace('555-0100', '919-555-0100');
    for (const text of [
      '123 Fixture St, Testville, ZZ 00000',
      '919-555-0100',
      'fixture@example.test',
    ])
      expect(body).toContain(text);
    const { rows } = one(body);
    expect(rows).toHaveLength(1);
    expectNoPersonalData(rows);
    expect(JSON.stringify(rows)).not.toMatch(/Fixture St|555-0100|example\.test/u);
  });

  it('name parts of five rows', () => {
    expect(
      wySosPrimaryElection
        .parse(primary.bytes, ctx)
        .rows.slice(0, 5)
        .map(({ row: r }) => [r.first_name, r.middle_name, r.last_name, r.suffix]),
    ).toEqual([
      ['Sample', 'Q.', 'FixtureAA', null],
      ['Sample', 'Q.', 'FixtureAF', null],
      ['Sample', 'Q.', 'FixtureAI', 'jr'],
      ['Sample', null, 'FixtureAQ', null],
      ['Sample', null, 'FixtureAS', null],
    ]);
  });

  it('keeps a nickname the list writes in unescaped quotes', () => {
    const body = first.replace(',Sample,', ',"Sample "Sam"",');
    expect(body).toContain('"Sample "Sam""');
    const { rows, errors } = one(body);
    expect(errors).toBe(0);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.row.first_name).toBe('Sample');
    expect(rows[0]?.row.last_name).toBe('FixtureAA');
    expect(rows[0]?.row.name).toBe('FixtureAA, Sample "Sam" Q.');
    expect(escapeStrayQuotes(new TextDecoder().decode(general.bytes))).toBe(
      new TextDecoder().decode(general.bytes),
    );
    expect(escapeStrayQuotes('"a","b ""c"" d"\r\n')).toBe('"a","b ""c"" d"\r\n');
    expect(escapeStrayQuotes('"a","b "c"",d\n')).toBe('"a","b ""c""",d\n');
    expect(escapeStrayQuotes('"a" , "b"\n')).toBe('"a" , "b"\n');
  });

  it('every party label is listed and the court rows are nonpartisan', () => {
    const result = wySos.parse(general.bytes, ctx);
    expect(result.partyLabels).toEqual(['CT', 'DEM', 'IND', 'LBR', 'REP']);
    expect(wySosPrimaryElection.parse(primary.bytes, ctx).partyLabels).toEqual(['DEM', 'REP']);
    expect(result.rows.map((f) => f.row.party)).toEqual([
      'republican',
      'democratic',
      'republican',
      'libertarian',
      'constitution',
      'republican',
      'republican',
      'republican',
      'republican',
      'republican',
      'republican',
      'republican',
      'republican',
      'independent',
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
    expect(result.rows[13]?.row.district_text).toBe('31');
  });

  it('maps filing and withdrawal dates and rejects unknown status values', () => {
    expect(one(first).rows[0]?.row).toMatchObject({ status: 'filed', filed_on: '2026-05-15' });
    const withdrawn = first.replace('05/15/2026,,', '05/15/2026,07/02/2026,');
    expect(one(withdrawn).rows[0]?.row.status).toBe('withdrawn');
    expect(() => one(withdrawn.replace('07/02/2026', 'unknown'))).toThrow(UnmappedStatusError);
    expect(() => mapStatus(WY_SOS_STATUS, 'won')).toThrow(UnmappedStatusError);
  });

  it('counts invalid dates, blank names, duplicate keys and missing calendar years', () => {
    for (const text of [
      first.replace('05/15/2026', '02/30/2026'),
      first.replace('FixtureAA,Sample,Q.', ' , , '),
      first.replace('2026 GENERAL', '2032 GENERAL'),
    ]) {
      expect(one(text)).toMatchObject({ errors: 1, rows: [] });
    }
    expect(one(first + '\n' + first.split('\n').slice(1).join('')).errors).toBe(1);
  });

  it('a row outside the rules keeps a null hint', () => {
    const result = one(first.replace('UNITED STATES SENATOR', 'FIXTURE OFFICE'));
    expect(result.rows[0]?.officeHint).toBeNull();
  });

  it('does not use a placeholder to date a statewide list', () => {
    const offices = ctx.offices.map((office) => ({ ...office, placeholder: true }));
    expect(wySos.parse(bytes(first), { ...ctx, offices })).toMatchObject({ rows: [], errors: 1 });
  });

  it('keeps the Senate filing without a hint if the only dated class has the wrong ballot', () => {
    const elections = ctx.elections.map((e) =>
      e.officeSlug === 'wy-wyoming-u-s-senator-class-2' && e.kind === 'general'
        ? { ...e, kind: 'primary' as const, party: 'republican' }
        : e,
    );
    const result = wySos.parse(bytes(first), { ...ctx, elections });
    expect(result.rows).toMatchObject([{ electionKind: 'general', officeHint: null }]);
  });

  it('filing key of one row', () => {
    const row = one(first).rows[0]?.row;
    if (!row) throw new Error('missing fixture');
    expect(
      filingKey({
        state: 'WY',
        source: wySos.id,
        electionDate: row.election_date,
        officeText: row.office_text,
        rawName: row.name,
      }),
    ).toBe('WY|wy-sos|2026-11-03|united states senator|FixtureAA, Sample Q.');
  });

  it('counts the unscheduled Senate district and six retentions as unresolved even with office hints', () => {
    expect(fullCheck(wySos, general.bytes, ctx)).toEqual({
      rows: 20,
      errors: 0,
      placed: 20,
      unplaced: 0,
      unresolvedElections: 7,
      retention: 6,
      invalidRows: 0,
      personalRows: 0,
      statusLabels: 1,
      partyLabels: 5,
    });
  });

  it('keeps both District 6 primary filings separate without borrowing another district’s election', () => {
    const { rows } = wySosPrimaryElection.parse(primary.bytes, ctx);
    const district = rows.filter((f) => f.row.office_text === 'STATE SENATOR 06 - REPUBLICAN');
    expect(district.map((f) => f.row.last_name)).toEqual(['FixtureBS', 'FixtureBT']);
    for (const filing of district) {
      expect(filing).toMatchObject({
        officeHint: 'wy-wyoming-state-senate-district-6',
        electionKind: 'primary',
        row: { district_text: '6', party: 'republican', election_date: '2026-08-18' },
      });
    }
    expect(fullCheck(wySosPrimaryElection, primary.bytes, ctx)).toMatchObject({
      rows: 14,
      placed: 14,
      unresolvedElections: 2,
      errors: 0,
      invalidRows: 0,
      personalRows: 0,
    });
  });
});

const page = [
  general.meta.url.replaceAll('2026', '2024'),
  primary.meta.url,
  general.meta.url.replace('https://sos.wyo.gov', ''),
  general.meta.url.replaceAll('2026', '2028').replace('sos.wyo.gov', 'example.test'),
]
  .map((url) => '<a href="' + url + '">CSV</a>')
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
        finalUrl: WY_LIST_PAGE,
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
      await bucket.putBytes(key, saved.bytes, 'text/csv');
      return {
        kind: 'ok',
        status: 200,
        finalUrl: req.url,
        cacheKey: key,
        contentType: 'text/csv',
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

describe('Wyoming discovery and conditional requests', () => {
  it.each([
    [wySos, general],
    [wySosPrimaryElection, primary],
  ] as const)('stores the newest CSV and sidecar under $0.id', async (adapter, saved) => {
    const { input, bucket, requests } = fake();
    const base = 'raw/filings/WY/2026-12-16/' + adapter.id + '/120000Z';
    const result = await adapter.fetch(input);
    expect(result).toMatchObject({
      bodyKey: base + '.csv',
      url: saved.meta.url,
      sha256: saved.meta.sha256,
    });
    expect(await bucket.getBytes(base + '.csv')).toEqual(saved.bytes);
    expect(bucket.keys()).toContain(base + '.json');
    expect(requests[0]?.purpose).toBe('snapshot:' + adapter.id);
  });

  it('sends validators only for the same URL and stores nothing on 304', async () => {
    const previous = {
      url: general.meta.url,
      rawKey: 'raw/filings/WY/2026-12-14/wy-sos/081039Z.csv',
      sha256: general.meta.sha256,
      etag: '"old"',
      lastModified: null,
      fetchedAt: general.meta.fetchedAt,
    };
    const { input, bucket, requests } = fake(undefined, {
      kind: 'not_modified',
      finalUrl: previous.url,
    });
    expect(await wySos.fetch({ ...input, previous })).toBeNull();
    expect(requests[0]?.conditional).toEqual({ etag: '"old"', lastModified: null });
    expect(bucket.keys().filter((k) => k.startsWith('raw/'))).toEqual([]);
    const other = fake();
    expect(await wySosPrimaryElection.fetch({ ...other.input, previous })).not.toBeNull();
    expect(other.requests[0]?.conditional).toBeUndefined();
  });

  it("fetch maps the fetch layer's refusals", async () => {
    for (const [input, reason] of [
      [fake({ kind: 'disallowed', reason: 'blocked_host' }).input, 'disallowed'],
      [fake(undefined, { kind: 'challenge', status: 403 }).input, 'challenge'],
      [fake(undefined, { kind: 'error', status: 403, reason: 'http_status' }).input, 'disallowed'],
      [fake(undefined, { kind: 'error', status: null, reason: 'network' }).input, 'fetch_failed'],
      [fake(undefined, undefined, '<a href="http://sos.wyo.gov/">bad</a>').input, 'fetch_failed'],
    ] as const) {
      const error: unknown = await wySos.fetch(input).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(FilingFetchError);
      expect(error).toMatchObject({ reason });
    }
  });

  it('fast-fails sibling WY primary adapter after a 503 on sos.wyo.gov without extra requests', async () => {
    let pageCalls = 0;
    const fetcher: Fetcher = {
      fetch() {
        pageCalls += 1;
        return Promise.resolve({ kind: 'error', status: 503, reason: 'http_status' });
      },
      download() {
        return Promise.resolve({ kind: 'error', status: 503, reason: 'http_status' });
      },
      stream() {
        return Promise.resolve({ kind: 'error', status: 503, reason: 'http_status' });
      },
    };
    const run = {
      ...filingsRunContext({
        bucket: memoryBucket(),
        now: '2026-12-29T09:29:00.000Z',
      }),
      fetcher,
    };
    await expect(wySos.fetch({ run, parse: ctx, previous: null })).rejects.toMatchObject({
      name: 'FilingFetchError',
      reason: 'fetch_failed',
    });
    await expect(
      wySosPrimaryElection.fetch({ run, parse: ctx, previous: null }),
    ).rejects.toMatchObject({
      name: 'FilingFetchError',
      reason: 'fetch_failed',
    });
    expect(pageCalls).toBe(1);
  });
});
