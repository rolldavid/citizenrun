import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  UT_UAC_COUNTY_DIRECTORY,
  UT_UAC_DIRECTORY_URL,
  extractAirtableCsvRequest,
  extractUtUacEmbedUrl,
  isUtUacDailyRefreshDue,
  isUtUacDirectoryActive,
  parseUtUacCountyCsv,
  readUtUacCountyDirectory,
  utUacCountyTitle,
} from './ut-uac-county-directory.ts';

const ALL_29_UTAH_COUNTIES = [
  'Beaver',
  'Box Elder',
  'Cache',
  'Carbon',
  'Daggett',
  'Davis',
  'Duchesne',
  'Emery',
  'Garfield',
  'Grand',
  'Iron',
  'Juab',
  'Kane',
  'Millard',
  'Morgan',
  'Piute',
  'Rich',
  'Salt Lake',
  'San Juan',
  'Sanpete',
  'Sevier',
  'Summit',
  'Tooele',
  'Uintah',
  'Utah',
  'Wasatch',
  'Washington',
  'Wayne',
  'Weber',
] as const;

const FIRST_NAMES = [
  'Avery',
  'Bailey',
  'Cameron',
  'Devon',
  'Elena',
  'Finley',
  'Grace',
  'Harper',
  'Jordan',
  'Kendall',
] as const;

const LAST_NAMES = [
  'Mercer',
  'Bennett',
  'Carter',
  'Ellis',
  'Fletcher',
  'Grant',
  'Hale',
  'Kessler',
  'Monroe',
  'Parker',
  'Quinn',
  'Reynolds',
] as const;

function fakeName(index: number): string {
  const first = FIRST_NAMES[index % FIRST_NAMES.length] ?? 'Avery';
  const last = LAST_NAMES[Math.floor(index / FIRST_NAMES.length) % LAST_NAMES.length] ?? 'Mercer';
  const mid = String.fromCharCode(65 + (Math.floor(index / 120) % 26));
  return `${first} ${mid}. ${last}`;
}

function buildSyntheticFullCsv(): string {
  const lines = ['Name,County,Office,Office Detail,Email,Office Phone'];
  let idx = 0;
  for (const county of ALL_29_UTAH_COUNTIES) {
    const add = (office: string, detail = '') => {
      const name = fakeName(idx++);
      lines.push(
        `"${name}","${county}","${office}","${detail}","official${String(idx)}@example.invalid","801-555-01${String(idx % 100).padStart(2, '0')}"`,
      );
    };
    if (county === 'Salt Lake') {
      add('County Council', 'At-Large A, Chair');
      add('County Council', 'At-Large B');
      add('County Council', 'At-Large C');
      for (let d = 1; d <= 6; d += 1) add('County Council', `District ${String(d)}`);
      add('County Assessor');
      add('County Auditor');
      // Duplicate auditor entry in the source table should be deduplicated.
      lines.push(lines[lines.length - 1] ?? '');
      add('County Clerk');
      add('County Recorder');
      add('County Sheriff');
      add('County Surveyor');
      add('County Treasurer');
    } else if (county === 'Cache') {
      for (const seat of [
        'Logan 1',
        'Logan 2',
        'Logan 3',
        'North',
        'Northeast',
        'South',
        'Southeast',
      ]) {
        add('County Council', seat);
      }
      add('County Assessor');
      add('County Attorney');
      add('County Auditor');
      add('County Clerk');
      add('County Recorder');
      add('County Sheriff');
      add('County Treasurer');
    } else if (county === 'Grand') {
      add('County Commissioner', 'At-Large');
      for (let d = 1; d <= 5; d += 1) add('County Commissioner', `District ${String(d)}`);
      add('County Assessor');
      add('County Attorney');
      add('County Clerk/Auditor');
      add('County Recorder');
      add('County Sheriff');
      add('County Surveyor');
      add('County Treasurer');
    } else if (county === 'Morgan') {
      add('County Commissioner', 'At-Large A');
      add('County Commissioner', 'At-Large B');
      for (let d = 1; d <= 3; d += 1) add('County Commissioner', `District ${String(d)}`);
      add('County Assessor');
      add('County Attorney');
      add('County Clerk/Auditor');
      add('County Recorder');
      add('County Sheriff');
      add('County Treasurer');
    } else if (county === 'Summit' || county === 'Tooele') {
      for (let d = 1; d <= 5; d += 1) add('County Council', `District ${String(d)}`);
      add('County Assessor');
      add('County Attorney');
      add('County Clerk');
      add(county === 'Tooele' ? 'County Recorder/Surveyor' : 'County Recorder');
      add('County Sheriff');
      add('County Treasurer');
    } else if (county === 'Wasatch') {
      for (const letter of ['A', 'B', 'C', 'D', 'E', 'F', 'G'])
        add('County Council', `Seat ${letter}`);
      add('County Assessor');
      add('County Attorney');
      add('County Clerk/Auditor');
      add('County Recorder');
      add('County Sheriff');
      add('County Surveyor');
      add('County Treasurer');
    } else {
      add('County Commissioner', 'Chair');
      add('County Commissioner', 'Vice Chair');
      add('County Commissioner', '');
      add('County Assessor');
      if (county === 'Rich') {
        add('County Attorney', 'Staff');
      } else {
        add('County Attorney');
      }
      if (county === 'Davis') {
        add('County Auditor');
        add('County Clerk');
      } else {
        add('County Clerk');
      }
      add('County Recorder');
      add('County Sheriff');
      add('County Treasurer');
    }
    // Appointed staff row must be skipped.
    add('Human Resources Director', 'Staff');
  }
  return lines.join('\n');
}

describe('Utah Association of Counties weekly county directory', () => {
  it('defers before noon MST on January 4, 2027 and enables daily refresh Jan 4-31', () => {
    expect(isUtUacDirectoryActive(new Date('2027-01-04T18:59:59.000Z'))).toBe(false);
    expect(isUtUacDirectoryActive(new Date('2027-01-04T19:00:00.000Z'))).toBe(true);
    expect(isUtUacDailyRefreshDue(undefined, new Date('2027-01-04T18:00:00.000Z'))).toBe(false);
    expect(isUtUacDailyRefreshDue(undefined, new Date('2027-01-04T19:05:00.000Z'))).toBe(true);
    expect(
      isUtUacDailyRefreshDue('2027-01-04T18:00:00.000Z', new Date('2027-01-04T19:05:00.000Z')),
    ).toBe(true);
    expect(
      isUtUacDailyRefreshDue('2027-01-04T19:05:00.000Z', new Date('2027-01-04T22:00:00.000Z')),
    ).toBe(false);
    expect(
      isUtUacDailyRefreshDue('2027-01-04T19:05:00.000Z', new Date('2027-01-05T19:05:00.000Z')),
    ).toBe(true);
    expect(
      isUtUacDailyRefreshDue('2027-01-31T19:05:00.000Z', new Date('2027-02-01T19:05:00.000Z')),
    ).toBe(false);
  });

  it('extracts embed URL and Airtable downloadCsv request parameters', () => {
    const landingHtml = `<html><body><iframe class="airtable-embed" src="https://airtable.com/embed/appSample123/shrSample123?viewControls=on"></iframe></body></html>`;
    expect(extractUtUacEmbedUrl(landingHtml)).toBe(
      'https://airtable.com/embed/appSample123/shrSample123?viewControls=on',
    );

    const embedHtml = `<script>window.initData = {"applicationId":"appSample123","pageLoadId":"pglTest12345","urlWithParams":"\\/v0.3\\/view\\/viwSample123\\/readSharedViewData?requestId=reqTest99&accessPolicy=%7B%22allowedActions%22%3A%5B%5D%7D"};</script>`;
    const req = extractAirtableCsvRequest(embedHtml);
    expect(req).toEqual({
      csvUrl:
        'https://airtable.com/v0.3/view/viwSample123/downloadCsv?accessPolicy=%7B%22allowedActions%22%3A%5B%5D%7D&requestId=reqTest99',
      headers: {
        'x-airtable-application-id': 'appSample123',
        'x-airtable-inter-service-client': 'webClient',
        'x-airtable-page-load-id': 'pglTest12345',
        'x-requested-with': 'XMLHttpRequest',
      },
    });
  });

  it('parses all 29 counties, maps combined titles and council seats, skips staff and Rich attorney, deduplicates rows, and drops Email/Office Phone', () => {
    const csv = buildSyntheticFullCsv();
    const parsed = parseUtUacCountyCsv(csv, { readOn: '2027-01-05' });
    expect(parsed).not.toBeNull();
    expect(parsed?.countyCount).toBe(29);
    expect(parsed?.rows.length).toBeGreaterThanOrEqual(280);

    // Zero email or phone data leaks into any row or quote.
    const serialized = JSON.stringify(parsed?.rows);
    expect(serialized).not.toMatch(/example\.invalid|555-01|@/u);

    // Combined titles & special counties map to exact Utah template titles.
    const titles = new Set(
      (parsed?.rows ?? []).map((r) => utUacCountyTitle(r.unit.name, r.officeTitle ?? '')),
    );
    expect(titles.has('Beaver County Clerk/Auditor')).toBe(true);
    expect(titles.has('Davis County Controller')).toBe(true);
    expect(titles.has('Daggett County Recorder/Treasurer')).toBe(true);
    expect(titles.has('Tooele County Recorder/Surveyor')).toBe(true);
    expect(titles.has('Salt Lake County Council, At-Large A')).toBe(true);
    expect(titles.has('Salt Lake County Council, District 6')).toBe(true);
    expect(titles.has('Cache County Council, Logan 2')).toBe(true);
    expect(titles.has('Grand County Commission, At-Large')).toBe(true);
    expect(titles.has('Morgan County Commission, At-Large B')).toBe(true);
    expect(titles.has('Wasatch County Council, Seat G')).toBe(true);
    expect(titles.has('Rich County Attorney')).toBe(false);

    // Salt Lake Auditor was duplicated in the CSV and must appear only once.
    const slcoAuditors = (parsed?.rows ?? []).filter(
      (r) => r.unit.name === 'Salt Lake County' && r.officeTitle === 'Auditor',
    );
    expect(slcoAuditors).toHaveLength(1);
  });

  it('streams through the fetcher, respects robots refusal cleanly, and rejects truncated CSVs', async () => {
    const bucket = createMemoryBucket();
    const preHandover = await readUtUacCountyDirectory(
      fixtureContext({
        bucket,
        fetcher: fakeFetcher(bucket, {}),
        now: new Date('2027-01-04T18:00:00.000Z'),
      }),
    );
    expect(preHandover).toEqual({ kind: 'deferred', directory: UT_UAC_COUNTY_DIRECTORY.key });

    // Robots refusal on airtable.com returns refused without bypassing robots.txt.
    const landingHtml = `<iframe src="https://airtable.com/embed/appSample123/shrSample123?viewControls=on"></iframe>`;
    const robotsFetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('must use transientStream')),
      download: () => Promise.reject(new Error('must use transientStream')),
      async stream(req, consume) {
        if (req.url === UT_UAC_DIRECTORY_URL) {
          const bytes = Buffer.from(landingHtml, 'utf8');
          const outcome = await consume(Readable.from([bytes]), {
            status: 200,
            contentType: 'text/html',
            etag: null,
            lastModified: null,
            contentRange: null,
            contentLength: bytes.length,
          });
          return {
            kind: 'streamed',
            finalUrl: req.url,
            status: 200,
            bytes: bytes.length,
            aborted: outcome === 'abort',
          };
        }
        return { kind: 'disallowed', reason: 'blocked_host' };
      },
    };
    const refusedRead = await readUtUacCountyDirectory(
      fixtureContext({
        bucket,
        fetcher: robotsFetcher,
        now: new Date('2027-01-05T19:00:00.000Z'),
      }),
    );
    expect(refusedRead.kind).toBe('refused');

    // Full end-to-end stream with valid 29-county / 280+-row CSV succeeds with transientStream: true.
    const embedHtml = `<script>{"applicationId":"appSample123","pageLoadId":"pglTest12345","urlWithParams":"\\/v0.3\\/view\\/viwSample123\\/readSharedViewData?requestId=req1&accessPolicy=pol1"}</script>`;
    const fullCsv = buildSyntheticFullCsv();
    const seenReqs: FetchRequest[] = [];
    const okFetcher = (csvBody: string): Fetcher => ({
      fetch: () => Promise.reject(new Error('must use transientStream')),
      download: () => Promise.reject(new Error('must use transientStream')),
      async stream(req, consume) {
        seenReqs.push(req);
        const body =
          req.url === UT_UAC_DIRECTORY_URL
            ? landingHtml
            : req.url.includes('/embed/')
              ? embedHtml
              : csvBody;
        const bytes = Buffer.from(body, 'utf8');
        const outcome = await consume(Readable.from([bytes]), {
          status: 200,
          contentType: req.url.includes('downloadCsv') ? 'text/csv' : 'text/html',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes.length,
        });
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 200,
          bytes: bytes.length,
          aborted: outcome === 'abort',
        };
      },
    });

    const okRead = await readUtUacCountyDirectory(
      fixtureContext({
        bucket,
        fetcher: okFetcher(fullCsv),
        now: new Date('2027-01-05T19:00:00.000Z'),
      }),
    );
    expect(okRead.kind).toBe('ok');
    expect(seenReqs.every((r) => r.transientStream === true)).toBe(true);
    if (okRead.kind === 'ok') {
      expect(okRead.rows.length).toBeGreaterThanOrEqual(280);
    }

    // Truncated CSV (< 29 counties / < 280 rows) returns format so prior rows are preserved.
    const shortCsv =
      'Name,County,Office,Office Detail,Email,Office Phone\n"Avery Mercer","Beaver","County Sheriff","","a@example.invalid","801-555-0100"\n';
    const shortRead = await readUtUacCountyDirectory(
      fixtureContext({
        bucket,
        fetcher: okFetcher(shortCsv),
        now: new Date('2027-01-05T19:00:00.000Z'),
      }),
    );
    expect(shortRead.kind).toBe('format');
  });
});
