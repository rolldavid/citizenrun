import { parse as parseCsv } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import { BrowserExportError } from '../../../lib/fetch/browser.ts';
import { filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { listRawSnapshots } from '../../raw-snapshot.ts';
import { readParts } from '../../state-files.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext, RawPart } from '../../types.ts';
import { waParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import {
  WA_EXPORT_BUTTON_TEXT,
  WA_LIST_URL,
  combineWaParts,
  electionOptions,
  exportLists,
  fetchWaLists,
} from './export.ts';
import type { WaExportDeps } from './export.ts';

const NOW = '2026-12-02T09:29:00.000Z';
const PART_894 = `${WA_LIST_URL}?e=894`;
const PART_901 = `${WA_LIST_URL}?e=901`;
const PART_990 = `${WA_LIST_URL}?e=990`;

function bytes(text: string): Uint8Array {
  return new Uint8Array(Buffer.from(text, 'utf8'));
}

function part(url: string, label: string | null, body: string): RawPart {
  return { url, label, fetchedAt: NOW, body: bytes(body) };
}

const BOM = String.fromCharCode(0xfeff);
const BODY_901 = `${BOM}Name,Office\r\nFixture Person,"Fixture Office, ZZ"\r\n`;
const BODY_990 =
  'Name,Office\r\n"Fixture ""Quoted"" Person",Fixture Board ZZ\r\nFixture Other,Fixture Office ZZ\r\n';

/** The dropdown of a fixture page: a prompt, then three elections; two of them are in range on 2 December 2026. */
const PAGE = `<html><body>
<select name="fixtureSearch"><option value="">Any</option><option value="x">Fixture</option></select>
<select name="fixtureElections">
  <option value="">Select an election</option>
  <option value="894">August 4, 2026 Primary</option>
  <option value="901">November 3, 2026 General</option>
  <option value="990">Primary 2028</option>
</select>
</body></html>`;

function context(
  bucket = memoryBucket(),
): AdapterContext & { bucket: ReturnType<typeof memoryBucket> } {
  return {
    bucket,
    run: filingsRunContext({ bucket, now: NOW }),
    parse: waParseContext,
    previous: null,
  };
}

/** Fake session functions: the page is `page`, each export is the body of its URL, and every call is recorded. */
function fakeDeps(input: {
  page?: string;
  bodies?: Readonly<Record<string, string>>;
  refuse?: Error;
}): WaExportDeps & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    pageHtml(pageUrl, state) {
      calls.push(`page ${pageUrl} ${state}`);
      if (input.refuse !== undefined) {
        return Promise.reject(input.refuse);
      }
      return Promise.resolve(input.page ?? PAGE);
    },
    exportDownload({ pageUrl, buttonText, state }) {
      calls.push(`export ${pageUrl} ${buttonText} ${state}`);
      const body = input.bodies?.[pageUrl];
      if (body === undefined) {
        return Promise.reject(new BrowserExportError('error', 'no_download'));
      }
      return Promise.resolve({
        bytes: bytes(body),
        suggestedName: 'fixture.csv',
        finalUrl: pageUrl,
        status: 200,
      });
    },
  };
}

describe('combining parts is deterministic', () => {
  const a = part(PART_901, 'November 3, 2026 General', BODY_901);
  const b = part(PART_990, null, BODY_990);

  it('gives identical bytes for the parts in either order, ElectionId and ElectionLabel first', () => {
    const one = combineWaParts([a, b]);
    const two = combineWaParts([b, a]);
    expect(Buffer.from(two).equals(Buffer.from(one))).toBe(true);
    const text = Buffer.from(one).toString('utf8');
    expect(text.split('\r\n')[0]).toBe('"ElectionId","ElectionLabel","Name","Office"');
    expect(text.endsWith('\r\n')).toBe(true);
    const records: string[][] = parseCsv(text, { bom: true });
    expect(records).toEqual([
      ['ElectionId', 'ElectionLabel', 'Name', 'Office'],
      ['901', 'November 3, 2026 General', 'Fixture Person', 'Fixture Office, ZZ'],
      ['990', '', 'Fixture "Quoted" Person', 'Fixture Board ZZ'],
      ['990', '', 'Fixture Other', 'Fixture Office ZZ'],
    ]);
    expect(text).toContain('"Fixture ""Quoted"" Person"');
  });

  it('refuses a part with a different header', () => {
    const other = part(PART_894, null, 'Name,Position\r\nFixture Person,Fixture Office ZZ\r\n');
    expect(() => combineWaParts([a, other])).toThrow(FilingFormatError);
  });

  it('refuses a part that is an HTML page', () => {
    const page = part(PART_894, null, '<html><body>Fixture error page</body></html>');
    expect(() => combineWaParts([a, page])).toThrow(FilingFormatError);
    expect(() =>
      combineWaParts([part(PART_894, null, `${BOM}<html><body>Fixture error page</body></html>`)]),
    ).toThrow(FilingFormatError);
  });

  it('refuses no parts, a part with no election id and a ragged part', () => {
    expect(() => combineWaParts([])).toThrow(FilingFormatError);
    expect(() => combineWaParts([part(WA_LIST_URL, null, BODY_990)])).toThrow(FilingFormatError);
    expect(() =>
      combineWaParts([part(PART_894, null, 'Name,Office\r\nFixture Person\r\n')]),
    ).toThrow(FilingFormatError);
  });
});

describe('the election dropdown', () => {
  it('is the first select whose option values are all digits', () => {
    expect(electionOptions(PAGE)).toEqual([
      { id: '894', label: 'August 4, 2026 Primary' },
      { id: '901', label: 'November 3, 2026 General' },
      { id: '990', label: 'Primary 2028' },
    ]);
    expect(electionOptions('<html><body><p>Fixture page</p></body></html>')).toEqual([]);
  });
});

describe("export maps the fetch layer's refusals", () => {
  const cases: readonly { name: string; error: Error; reason: string }[] = [
    {
      name: 'a robots refusal',
      error: new BrowserExportError('disallowed', 'refused_path'),
      reason: 'disallowed',
    },
    {
      name: 'a challenge',
      error: new BrowserExportError('challenge', 'http_403'),
      reason: 'challenge',
    },
    {
      name: 'a network error',
      error: new BrowserExportError('error', 'load'),
      reason: 'fetch_failed',
    },
    {
      name: 'a failure outside the session',
      error: new Error('fixture failure'),
      reason: 'fetch_failed',
    },
  ];
  for (const c of cases) {
    it(`${c.name} is FilingFetchError ${c.reason}`, async () => {
      const ctx = context();
      const error: unknown = await exportLists(ctx, fakeDeps({ refuse: c.error })).catch(
        (thrown: unknown) => thrown,
      );
      expect(error).toBeInstanceOf(FilingFetchError);
      expect((error as FilingFetchError).reason).toBe(c.reason);
      expect(ctx.bucket.keys()).toEqual([]);
    });
  }

  it('a refused export of one election fails the whole fetch', async () => {
    const ctx = context();
    const deps = fakeDeps({ bodies: { [PART_901]: BODY_901 } });
    const error: unknown = await exportLists(ctx, deps).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(FilingFetchError);
    expect((error as FilingFetchError).reason).toBe('fetch_failed');
    expect(ctx.bucket.keys()).toEqual([]);
  });

  it('a success with three options, two in range, returns two parts and merges both labels', async () => {
    const ctx = context();
    const deps = fakeDeps({ bodies: { [PART_901]: BODY_901, [PART_990]: BODY_990 } });
    const parts = await exportLists(ctx, deps);
    expect(parts.map((p) => [p.url, p.label])).toEqual([
      [PART_901, 'November 3, 2026 General'],
      [PART_990, 'Primary 2028'],
    ]);
    expect(Buffer.from(parts[0]?.body ?? []).toString('utf8')).toBe(BODY_901);
    expect(deps.calls).toEqual([
      `page ${WA_LIST_URL} WA`,
      `export ${PART_901} ${WA_EXPORT_BUTTON_TEXT} WA`,
      `export ${PART_990} ${WA_EXPORT_BUTTON_TEXT} WA`,
    ]);
    expect(await readParts(ctx.bucket, 'wa-sos')).toEqual({
      [PART_901]: { label: 'November 3, 2026 General', seen_at: NOW },
      [PART_990]: { label: 'Primary 2028', seen_at: NOW },
    });
  });

  it('keeps labels already in parts.json', async () => {
    const ctx = context();
    await exportLists(ctx, fakeDeps({ bodies: { [PART_901]: BODY_901, [PART_990]: BODY_990 } }));
    const later = { ...ctx, parse: { ...waParseContext, today: '2028-09-01' } };
    await exportLists(later, fakeDeps({ bodies: { [PART_990]: BODY_990 } }));
    expect(Object.keys(await readParts(ctx.bucket, 'wa-sos')).sort()).toEqual([PART_901, PART_990]);
  });
});

describe('the adapter fetch writes one body', () => {
  it('stores the combined body under raw/filings/WA/ with both part URLs', async () => {
    const ctx = context();
    const deps = fakeDeps({ bodies: { [PART_901]: BODY_901, [PART_990]: BODY_990 } });
    const snapshot = await fetchWaLists(ctx, deps);
    expect(snapshot.bodyKey).toBe('raw/filings/WA/2026-12-02/wa-sos/092900Z.csv');
    expect(snapshot.url).toBe(WA_LIST_URL);
    const stored = await ctx.bucket.getBytes(snapshot.bodyKey);
    const expected = combineWaParts([
      part(PART_901, 'November 3, 2026 General', BODY_901),
      part(PART_990, 'Primary 2028', BODY_990),
    ]);
    expect(Buffer.from(stored ?? []).equals(Buffer.from(expected))).toBe(true);
    const listed = await listRawSnapshots(ctx.bucket, 'WA', '2026-12-02', 'wa-sos');
    expect(listed).toHaveLength(1);
    expect(listed[0]?.parts).toEqual([PART_901, PART_990]);
    expect(ctx.bucket.keys().filter((key) => key.startsWith('raw/filings/'))).toHaveLength(2);
  });

  it('with no election in range throws fetch_failed and writes nothing', async () => {
    const ctx = context();
    const page = '<select><option value="894">August 4, 2026 Primary</option></select>';
    const error: unknown = await fetchWaLists(ctx, fakeDeps({ page })).catch(
      (thrown: unknown) => thrown,
    );
    expect(error).toBeInstanceOf(FilingFetchError);
    expect((error as FilingFetchError).reason).toBe('fetch_failed');
    expect(ctx.bucket.keys()).toEqual([]);
  });
});
