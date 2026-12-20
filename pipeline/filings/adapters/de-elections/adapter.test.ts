import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AllowedFilingRowSchema } from '@citizenrun/shared';
import type { FetchRequest, FetchResult, Fetcher } from '../../../lib/fetch/types.ts';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { readSavedSample } from '../../../testing/saved-sample.ts';
import { filingKey } from '../../filing-key.ts';
import { UnmappedStatusError } from '../../status-map.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import { deParseContext as ctx } from './__fixtures__/zz-parse-context.fixtures.ts';
import {
  deElectionsGeneral as general,
  deElectionsPrimary as primary,
  deElectionsSchoolBoard as school,
} from './adapter.ts';
import { fullCheck } from './check-full.ts';

const sample = (id: string) =>
  readSavedSample(join(import.meta.dirname, '__fixtures__', id + '.html'));
const lists = [
  [
    general,
    await sample('de-elections-general'),
    19,
    '2026-11-03',
    'general',
    ['Democratic', 'Ind Pty of DE', 'Republican'],
    ['Qualified', 'Withdrawn'],
  ],
  [
    primary,
    await sample('de-elections-primary'),
    8,
    '2026-09-15',
    'primary',
    ['Democratic', 'Republican'],
    ['Qualified'],
  ],
  [
    school,
    await sample('de-elections-school-board'),
    1,
    '2027-05-11',
    'general',
    [],
    ['Qualified'],
  ],
] as const;
const bytes = (text: string) => new TextEncoder().encode(text);
const text = (raw: Uint8Array) => new TextDecoder().decode(raw);
const first = text(lists[0][1].bytes).split('\n').slice(0, 4).join('\n') + '</tbody></table>';
const schoolPage = text(lists[2][1].bytes);

describe('Delaware candidate lists', () => {
  it.each(lists)(
    'parses the saved list for $0.id',
    (adapter, saved, count, date, kind, parties, statuses) => {
      const result = adapter.parse(saved.bytes, ctx);
      expect(adapter).toMatchObject({
        state: 'DE',
        class: 'fragmented',
        conditional: true,
        coversLocalOffices: true,
      });
      expect(result.rows).toHaveLength(count);
      expect(result.errors).toBe(0);
      expect(result.partyLabels).toEqual(parties);
      expect(result.statusLabels).toEqual(statuses);
      for (const { row, electionKind } of result.rows) {
        expect(AllowedFilingRowSchema.parse(row)).toEqual(row);
        expect(row.source_url).toBe(saved.meta.url);
        expect(row.election_date).toBe(date);
        expect(electionKind).toBe(kind);
        expect(row.status).toBe(
          row.office_text === 'Representative in Congress' && adapter === general
            ? 'withdrawn'
            : 'qualified',
        );
      }
      expectNoPersonalData(result.rows);
      expect(fullCheck(adapter, saved.bytes, ctx)).toMatchObject({
        rows: count,
        placed: count,
        unplaced: 0,
        invalidRows: 0,
        unresolvedElections: 0,
        personalRows: 0,
      });
    },
  );

  it.each(lists)(
    'refuses a changed header, wrong list and HTML error page for $0.id',
    async (adapter) => {
      const malformed = await sample(adapter.id + '-malformed');
      for (const body of [
        malformed.bytes,
        bytes('<html><body>Service Unavailable</body></html>'),
        adapter === general ? lists[1][1].bytes : lists[0][1].bytes,
      ]) {
        expect(() => adapter.parse(body, ctx)).toThrow(FilingFormatError);
      }
    },
  );

  it('keeps contact data out even when the phone has ten digits', () => {
    for (const [adapter, page] of [
      [general, first],
      [school, schoolPage],
    ] as const) {
      const body = page
        .replace('555-0100', '919-555-0100')
        .replace(
          '<span>fixture@example.test',
          '<span>123 Fixture St, Testville, ZZ 00000<br>919-555-0100<br>fixture@example.test',
        );
      for (const value of [
        '123 Fixture St, Testville, ZZ 00000',
        '919-555-0100',
        'fixture@example.test',
      ])
        expect(body).toContain(value);
      const { rows } = adapter.parse(bytes(body), ctx);
      expect(rows).toHaveLength(1);
      expectNoPersonalData(rows);
      expect(JSON.stringify(rows)).not.toMatch(/Fixture St|555-0100|@/u);
    }
  });

  it('rejects partial dates and conflicting election headings', () => {
    for (const heading of [
      'General Election 11/3/20260',
      'General Election last updated 11/3/2026',
      'General Election 11/3/2026 or 11/7/2028',
      'General Election 11/3/2026</h1><h1>Primary Election 9/15/2026',
    ]) {
      expect(() =>
        general.parse(bytes(first.replace('General Election 11/3/2026', heading)), ctx),
      ).toThrow(FilingFormatError);
    }
  });

  it('does not attribute a combined caption to the first school district', () => {
    const combined = schoolPage.replace(
      'Christina School District',
      'Christina School District / Red Clay School District',
    );
    expect(() => school.parse(bytes(combined), ctx)).toThrow(FilingFormatError);
  });

  it('keeps hidden contact text out of names and filing keys on both layouts', () => {
    for (const [adapter, page] of [
      [general, first],
      [school, schoolPage],
    ] as const) {
      const body = page.replace(
        'Sample Q. FixtureAA Jr.',
        'Sample Q. FixtureAA Jr.<span style="display: none;">555-0100</span>',
      );
      expect(adapter.parse(bytes(body), ctx)).toEqual(adapter.parse(bytes(page), ctx));
    }
  });

  it('drops contact elements even when nested in the name control', () => {
    const nested = first.replace(
      '<i class',
      '<span class="sub-span">fixture@example.test</span><i class',
    );
    const result = general.parse(bytes(nested), ctx);
    expect(result.rows[0]?.row.name).toBe('Sample Q. FixtureAA Jr.');
    expectNoPersonalData(result.rows);
  });

  it('reads the name parts of five rows and the independent party alias', () => {
    const { rows } = general.parse(lists[0][1].bytes, ctx);
    expect(
      rows
        .slice(0, 5)
        .map(({ row }) => [row.first_name, row.middle_name, row.last_name, row.suffix, row.party]),
    ).toEqual([
      ['Sample', 'Q.', 'FixtureAA', 'jr', 'democratic'],
      ['Sample', 'Q.', 'FixtureAE', null, 'republican'],
      ['Sample', 'Q.', 'FixtureAF', null, 'democratic'],
      ['Sample', 'Q.', 'FixtureAJ', null, 'independent_party_of_delaware'],
      ['Sample', 'Q.', 'FixtureAK', null, 'democratic'],
    ]);
    expect(rows[16]?.row.filed_on).toBe('2025-11-19');
  });

  it('maps provisional filings, removes withdrawal annotations and rejects an unknown status', () => {
    const provisional = school.parse(bytes(schoolPage.replace('Qualified', 'Provisional')), ctx);
    expect(provisional.rows[0]?.row).toMatchObject({
      party: null,
      status: 'filed',
      filed_on: '2026-12-04',
      district_text: 'Nominating District C',
      jurisdiction_text: 'Christina School District',
    });
    const withdrawn = first
      .replace('Qualified', 'Withdrawn')
      .replace('<i class', ' WITHDRAWN 8/6/2026<i class');
    expect(general.parse(bytes(withdrawn), ctx).rows[0]?.row).toMatchObject({
      name: 'Sample Q. FixtureAA Jr.',
      status: 'withdrawn',
    });
    expect(() => general.parse(bytes(first.replace('Qualified', 'New label')), ctx)).toThrow(
      UnmappedStatusError,
    );
  });

  it('counts broken rows without falling back to contact text or treating failures as an empty list', () => {
    for (const body of [
      first.replace('main-span', 'other'),
      first.replace('<i class', '</span><span class="main-span">Fixture Two<i class'),
      first.replace('6/12/2026', '2/30/2026'),
      first.replace('Sample Q. FixtureAA Jr.', '919-555-0100'),
      first.replace('<td data-label="Party">Democratic</td>', ''),
    ]) {
      const result = general.parse(bytes(body), ctx);
      expect(result).toMatchObject({ rows: [], errors: 1 });
      expect(result.listedEmpty).toBeUndefined();
    }
    const row = first.slice(first.indexOf('<tr data-county'), first.indexOf('</tbody>'));
    expect(general.parse(bytes(first.replace(row, row + row)), ctx).errors).toBe(1);
  });

  it('recognises the district tables before the first filing and rejects a contents-only page', () => {
    const empty = schoolPage.replace(
      /<tr><td data-label="Nominating District">.*<\/tr>/u,
      '<tr><td></td><td></td><td></td><td></td><td></td></tr>',
    );
    expect(school.parse(bytes(empty), ctx)).toMatchObject({
      listedEmpty: true,
      rows: [],
      errors: 0,
    });
    expect(() => school.parse(bytes(empty.slice(0, empty.indexOf('</table>') + 8)), ctx)).toThrow(
      FilingFormatError,
    );
  });

  it('keeps an unrecognised office with a null hint and uses the source election date for the filing key', () => {
    expect(
      general.parse(bytes(first.replace('U.S. Senator', 'Fixture Office')), ctx).rows[0]
        ?.officeHint,
    ).toBeNull();
    const row = general.parse(bytes(first), ctx).rows[0]?.row;
    if (!row) throw new Error('missing fixture');
    expect(
      filingKey({
        state: 'DE',
        source: general.id,
        electionDate: row.election_date,
        officeText: row.office_text,
        rawName: row.name,
      }),
    ).toBe('DE|de-elections-general|2026-11-03|u.s. senator|Sample Q. FixtureAA Jr.');
  });
});

const index = [
  ...lists.map(([, saved]) => new URL(saved.meta.url).pathname),
  'genl_fcddt_2024.html',
  'https://example.test/candidates/candidatelist/genl_fcddt_2028.html',
  'genl_wcddt_2028.html',
]
  .map((link) => '<a href="' + link + '">list</a>')
  .join('');

function fake(pageResult?: FetchResult, downloadResult?: FetchResult, html = index) {
  const bucket = memoryBucket();
  const run = filingsRunContext({ bucket, now: ctx.checkedAt });
  const requests: FetchRequest[] = [];
  const fetcher: Fetcher = {
    async fetch(req) {
      if (pageResult) return pageResult;
      const cacheKey = 'cache/raw/' + 'a'.repeat(64) + '.html';
      await bucket.putBytes(cacheKey, bytes(html), 'text/html');
      return {
        kind: 'ok',
        status: 200,
        finalUrl: req.url,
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
      const saved = lists.find(([, s]) => s.meta.url === req.url)?.[1];
      if (!saved) throw new Error('unexpected list URL');
      await bucket.putBytes(key, saved.bytes, 'text/html');
      return {
        kind: 'ok',
        status: 200,
        finalUrl: req.url,
        cacheKey: key,
        contentType: 'text/html',
        etag: null,
        lastModified: null,
        sha256: saved.meta.sha256,
        bytes: saved.bytes.length,
      };
    },
    stream: () => Promise.reject(new Error('unexpected stream')),
  };
  return { bucket, requests, input: { run: { ...run, fetcher }, parse: ctx, previous: null } };
}

describe('Delaware list discovery', () => {
  it.each(lists)(
    'stores the newest same-host HTML and its sidecar under $0.id',
    async (adapter, saved) => {
      const { input, bucket, requests } = fake();
      const base = 'raw/filings/DE/2026-12-16/' + adapter.id + '/120000Z';
      expect(await adapter.fetch(input)).toMatchObject({
        bodyKey: base + '.html',
        url: saved.meta.url,
        sha256: saved.meta.sha256,
      });
      expect(await bucket.getBytes(base + '.html')).toEqual(saved.bytes);
      expect(bucket.keys()).toContain(base + '.json');
      expect(requests[0]?.purpose).toBe('snapshot:' + adapter.id);
    },
  );
  it('uses validators only for the same list and writes no raw copy on 304', async () => {
    const meta = lists[0][1].meta;
    const previous = {
      url: meta.url,
      rawKey: 'raw/filings/DE/2026-12-16/de-elections-general/081039Z.html',
      sha256: meta.sha256,
      etag: null,
      lastModified: 'Tue, 15 Dec 2026 08:10:39 GMT',
      fetchedAt: meta.fetchedAt,
    };
    const { input, bucket, requests } = fake(undefined, {
      kind: 'not_modified',
      finalUrl: previous.url,
    });
    expect(await general.fetch({ ...input, previous })).toBeNull();
    expect(requests[0]?.conditional).toEqual({ etag: null, lastModified: previous.lastModified });
    expect(bucket.keys().filter((k) => k.startsWith('raw/'))).toEqual([]);
    const other = fake();
    expect(await primary.fetch({ ...other.input, previous })).not.toBeNull();
    expect(other.requests[0]?.conditional).toBeUndefined();
  });

  it("maps the fetch layer's refusals and fails closed on unrelated links", async () => {
    for (const [input, reason] of [
      [fake({ kind: 'disallowed', reason: 'blocked_host' }).input, 'disallowed'],
      [fake(undefined, { kind: 'challenge', status: 403 }).input, 'challenge'],
      [fake(undefined, { kind: 'error', status: null, reason: 'network' }).input, 'fetch_failed'],
      [
        fake(
          undefined,
          undefined,
          '<a href="https://example.test/candidates/candidatelist/genl_fcddt_2028.html">not official</a>',
        ).input,
        'fetch_failed',
      ],
    ] as const) {
      const error: unknown = await general.fetch(input).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(FilingFetchError);
      expect(error).toMatchObject({ reason });
    }
  });
});
