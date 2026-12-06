import { parse as parseCsv } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import { loadSources } from '../../../lib/data-files.ts';
import { BrowserExportError } from '../../../lib/fetch/browser.ts';
import type { Choice, SelectOption, TablePagesOptions } from '../../../lib/fetch/browser.ts';
import { filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { listRawSnapshots } from '../../raw-snapshot.ts';
import { readParts } from '../../state-files.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext, RawPart } from '../../types.ts';
import { txParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import {
  TX_SOS_MAX_PAGES,
  TX_SOS_SELECTORS,
  combineTxParts,
  exportTxLists,
  fetchTxLists,
  txSosPage,
} from './export.ts';
import type { TxSosExportDeps, TxSosPage } from './export.ts';

// Every page, selector, label and body here is a fixture: the application has not been seen in a
// browser yet, so nothing of its own is written in the test.
const NOW = '2026-12-04T09:29:00.000Z';
const APP_URL = 'https://example.test/fixture-candidate-app';

const CSV_PAGE: TxSosPage = {
  url: APP_URL,
  listFormat: 'csv_export',
  exportControl: 'Fixture Export',
  electionSelect: 'select#fixture-election',
  table: null,
  pageSize: null,
  nextText: null,
};

const TABLE_PAGE: TxSosPage = {
  url: APP_URL,
  listFormat: 'rendered_table',
  exportControl: null,
  electionSelect: 'select#fixture-election',
  table: 'table#fixture-results',
  pageSize: { select: 'select#fixture-page-size', value: '100' },
  nextText: 'Fixture Next',
};

/** The election selector: a prompt, then elections of four years; 2026 and 2027 are this year and next on 4 December 2026. */
const OPTIONS: readonly SelectOption[] = [
  { value: '', label: 'Select an election' },
  { value: '41', label: '2025 CONSTITUTIONAL AMENDMENT ELECTION' },
  { value: '52', label: '2026 GENERAL ELECTION' },
  { value: '53', label: '2027 UNIFORM ELECTION' },
  { value: '60', label: '2028 REPUBLICAN PRIMARY ELECTION' },
  { value: '61', label: 'Fixture option no rule reads' },
];

const BOM = String.fromCharCode(0xfeff);
const CSV_52 = `${BOM}Name,Office\r\nFixture Person,"Fixture Office, ZZ"\r\n`;
const CSV_53 =
  'Name,Office\r\n"Fixture ""Quoted"" Person",Fixture Board ZZ\r\nFixture Other,Fixture Office ZZ\r\n';

function bytes(text: string): Uint8Array {
  return new Uint8Array(Buffer.from(text, 'utf8'));
}

function text(body: Uint8Array): string {
  return Buffer.from(body).toString('utf8');
}

function part(url: string, label: string | null, body: string): RawPart {
  return { url, label, fetchedAt: NOW, body: bytes(body) };
}

function table(rows: readonly (readonly string[])[], head = true): string {
  const cells = (row: readonly string[], tag: string): string =>
    `<tr>${row.map((cell) => `<${tag}> ${cell} </${tag}>`).join('')}</tr>`;
  const [first, ...rest] = rows;
  const headHtml = head && first !== undefined ? `<thead>${cells(first, 'th')}</thead>` : '';
  const bodyRows = head ? rest : rows;
  return `<table id="fixture-results">${headHtml}<tbody>${bodyRows.map((row) => cells(row, 'td')).join('')}</tbody></table>`;
}

function context(
  bucket = memoryBucket(),
): AdapterContext & { bucket: ReturnType<typeof memoryBucket> } {
  return {
    bucket,
    run: filingsRunContext({ bucket, now: NOW }),
    parse: txParseContext,
    previous: null,
  };
}

/** Fake session functions: the selector shows `options`, each export is the body of its chosen value, each table the pages of its chosen value; every call is recorded. */
function fakeDeps(input: {
  options?: readonly SelectOption[];
  exports?: Readonly<Record<string, string>>;
  tables?: Readonly<Record<string, readonly string[]>>;
  refuse?: Error;
}): TxSosExportDeps & { calls: string[]; tableOptions: TablePagesOptions[] } {
  const calls: string[] = [];
  const tableOptions: TablePagesOptions[] = [];
  const chosen = (choices: readonly Choice[]): string => choices.map((c) => c.value).join('+');
  return {
    calls,
    tableOptions,
    readSelectOptions({ pageUrl, state, select }) {
      calls.push(`options ${pageUrl} ${state} ${select}`);
      if (input.refuse !== undefined) {
        return Promise.reject(input.refuse);
      }
      return Promise.resolve(input.options ?? OPTIONS);
    },
    exportAfterChoices({ pageUrl, state, choices, buttonText }) {
      calls.push(`export ${pageUrl} ${state} ${chosen(choices)} ${buttonText}`);
      const body = input.exports?.[chosen(choices)];
      if (body === undefined) {
        return Promise.reject(new BrowserExportError('error', 'no_download'));
      }
      return Promise.resolve({
        bytes: bytes(body),
        suggestedName: 'fixture.csv',
        finalUrl: 'https://example.test/fixture-download',
        status: 200,
      });
    },
    readTablePages({ pageUrl, state, ...options }) {
      calls.push(`table ${pageUrl} ${state} ${chosen(options.choices)}`);
      tableOptions.push(options);
      const pages = input.tables?.[chosen(options.choices)];
      if (pages === undefined) {
        return Promise.reject(new BrowserExportError('error', 'table'));
      }
      return Promise.resolve(
        pages.map((html, index) => ({ url: `${APP_URL}?page=${String(index + 1)}`, html })),
      );
    },
  };
}

describe('combining parts is stable', () => {
  const a = part(`${APP_URL}?page=1`, '2026 GENERAL ELECTION', CSV_52);
  const b = part(`${APP_URL}?page=1`, '2027 UNIFORM ELECTION', CSV_53);

  it('gives identical bytes for the parts in either order, PartUrl and PartLabel first', () => {
    const one = combineTxParts([a, b]);
    const two = combineTxParts([b, a]);
    expect(Buffer.from(two).equals(Buffer.from(one))).toBe(true);
    const combined = text(one);
    expect(combined.split('\r\n')[0]).toBe('"PartUrl","PartLabel","Name","Office"');
    expect(combined.endsWith('\r\n')).toBe(true);
    expect(combined).toContain('"Fixture ""Quoted"" Person"');
    const records: string[][] = parseCsv(combined, { bom: true });
    expect(records).toEqual([
      ['PartUrl', 'PartLabel', 'Name', 'Office'],
      [a.url, '2026 GENERAL ELECTION', 'Fixture Person', 'Fixture Office, ZZ'],
      [b.url, '2027 UNIFORM ELECTION', 'Fixture "Quoted" Person', 'Fixture Board ZZ'],
      [b.url, '2027 UNIFORM ELECTION', 'Fixture Other', 'Fixture Office ZZ'],
    ]);
  });

  it('reads a rendered table as it reads the same list exported, with or without a head', () => {
    const rows = [
      ['Name', 'Office'],
      ['Fixture Person', 'Fixture Office, ZZ'],
    ];
    const fromCsv = combineTxParts([a]);
    expect(text(combineTxParts([part(a.url, a.label, table(rows))]))).toBe(text(fromCsv));
    expect(text(combineTxParts([part(a.url, a.label, table(rows, false))]))).toBe(text(fromCsv));
  });

  it('a part with another header throws FilingFormatError', () => {
    const other = part(`${APP_URL}?page=2`, null, 'Name,Position\r\nFixture Person,Fixture ZZ\r\n');
    expect(() => combineTxParts([a, other])).toThrow(FilingFormatError);
  });

  it('refuses no parts, an HTML page with no table, an empty table and a ragged row', () => {
    expect(() => combineTxParts([])).toThrow(FilingFormatError);
    expect(() =>
      combineTxParts([part(APP_URL, null, '<html><body>Service Unavailable</body></html>')]),
    ).toThrow(FilingFormatError);
    expect(() => combineTxParts([part(APP_URL, null, '<table></table>')])).toThrow(
      FilingFormatError,
    );
    expect(() =>
      combineTxParts([part(APP_URL, null, 'Name,Office\r\nFixture Person\r\n')]),
    ).toThrow(FilingFormatError);
    expect(() =>
      combineTxParts([part(APP_URL, null, table([['Name', 'Office'], ['Fixture Person']]))]),
    ).toThrow(FilingFormatError);
  });
});

describe("fetch maps the fetch layer's refusals", () => {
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
      const error: unknown = await fetchTxLists(ctx, fakeDeps({ refuse: c.error }), CSV_PAGE).catch(
        (thrown: unknown) => thrown,
      );
      expect(error).toBeInstanceOf(FilingFetchError);
      expect((error as FilingFetchError).reason).toBe(c.reason);
      expect(ctx.bucket.keys()).toEqual([]);
    });
  }

  it('a refused export of one election fails the whole fetch and writes nothing', async () => {
    const ctx = context();
    const error: unknown = await fetchTxLists(
      ctx,
      fakeDeps({ exports: { '52': CSV_52 } }),
      CSV_PAGE,
    ).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(FilingFetchError);
    expect((error as FilingFetchError).reason).toBe('fetch_failed');
    expect(ctx.bucket.keys()).toEqual([]);
  });

  it('a success writes one body with parts and updates tx-sos.parts.json', async () => {
    const ctx = context();
    const deps = fakeDeps({ exports: { '52': CSV_52, '53': CSV_53 } });
    const snapshot = await fetchTxLists(ctx, deps, CSV_PAGE);
    expect(snapshot.bodyKey).toBe('raw/filings/TX/2026-12-04/tx-sos/092900Z.csv');
    expect(snapshot.url).toBe(APP_URL);
    const stored = await ctx.bucket.getBytes(snapshot.bodyKey);
    const expected = combineTxParts([
      part(APP_URL, '2026 GENERAL ELECTION', CSV_52),
      part(APP_URL, '2027 UNIFORM ELECTION', CSV_53),
    ]);
    expect(Buffer.from(stored ?? []).equals(Buffer.from(expected))).toBe(true);
    const listed = await listRawSnapshots(ctx.bucket, 'TX', '2026-12-04', 'tx-sos');
    expect(listed).toHaveLength(1);
    expect(listed[0]?.parts).toEqual([APP_URL]);
    expect(Object.keys(await readParts(ctx.bucket, 'tx-sos'))).toEqual([APP_URL]);
    expect(deps.calls).toEqual([
      `options ${APP_URL} TX select#fixture-election`,
      `export ${APP_URL} TX 52 Fixture Export`,
      `export ${APP_URL} TX 53 Fixture Export`,
    ]);
  });
});

describe('the election selector', () => {
  it('only this year and next are read', async () => {
    const ctx = context();
    const parts = await exportTxLists(
      ctx,
      fakeDeps({ exports: { '52': CSV_52, '53': CSV_53, '60': CSV_53, '41': CSV_52 } }),
      CSV_PAGE,
    );
    expect(parts.map((p) => p.label)).toEqual(['2026 GENERAL ELECTION', '2027 UNIFORM ELECTION']);
    expect(text(parts[0]?.body ?? new Uint8Array())).toBe(CSV_52);
  });

  it('with no election of this year or next throws fetch_failed and writes nothing', async () => {
    const ctx = context();
    const options = OPTIONS.filter((option) => !['52', '53'].includes(option.value));
    const error: unknown = await fetchTxLists(ctx, fakeDeps({ options }), CSV_PAGE).catch(
      (thrown: unknown) => thrown,
    );
    expect(error).toBeInstanceOf(FilingFetchError);
    expect((error as FilingFetchError).reason).toBe('fetch_failed');
    expect(ctx.bucket.keys()).toEqual([]);
  });
});

describe('a rendered table', () => {
  it('keeps every page as a part, " #<n>" from the second page on, at the recorded page size', async () => {
    const ctx = context();
    const page1 = table([
      ['Name', 'Office'],
      ['Fixture Person', 'Fixture Office ZZ'],
    ]);
    const page2 = table([
      ['Name', 'Office'],
      ['Fixture Other', 'Fixture Office ZZ'],
    ]);
    const page3 = table([
      ['Name', 'Office'],
      ['Fixture Third', 'Fixture Board ZZ'],
    ]);
    const deps = fakeDeps({ tables: { '52': [page1, page2], '53': [page3] } });
    const parts = await exportTxLists(ctx, deps, TABLE_PAGE);
    expect(parts.map((p) => [p.url, p.label])).toEqual([
      [`${APP_URL}?page=1`, '2026 GENERAL ELECTION'],
      [`${APP_URL}?page=2`, '2026 GENERAL ELECTION #2'],
      [`${APP_URL}?page=1`, '2027 UNIFORM ELECTION'],
    ]);
    expect(text(parts[1]?.body ?? new Uint8Array())).toBe(page2);
    expect(deps.tableOptions[0]).toEqual({
      choices: [{ select: 'select#fixture-election', value: '52' }],
      table: 'table#fixture-results',
      pageSize: { select: 'select#fixture-page-size', value: '100' },
      nextText: 'Fixture Next',
      maxPages: TX_SOS_MAX_PAGES,
    });
    const records: string[][] = parseCsv(text(combineTxParts(parts)), { bom: true });
    expect(records.map((record) => record[2])).toEqual([
      'Name',
      'Fixture Person',
      'Fixture Third',
      'Fixture Other',
    ]);
  });
});

describe('the recorded page', () => {
  it('is not recorded yet, so a fetch is fetch_failed before any request', async () => {
    expect(TX_SOS_SELECTORS).toBeNull();
    const ctx = context();
    const deps = fakeDeps({});
    const error: unknown = await exportTxLists(ctx, deps).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(FilingFetchError);
    expect((error as FilingFetchError).reason).toBe('fetch_failed');
    expect(deps.calls).toEqual([]);
  });

  it('comes from the sources entry and the selectors, and needs each recorded field', async () => {
    const entry = (await loadSources()).find((source) => source.id === 'tx-sos');
    expect(entry).toBeDefined();
    if (entry === undefined) {
      return;
    }
    const selectors = {
      electionSelect: 'select#fixture-election',
      table: 'table#fixture-results',
      pageSize: null,
      nextText: null,
    };
    expect(
      txSosPage(
        { ...entry, list_format: 'csv_export', export_control: 'Fixture Export' },
        selectors,
      ),
    ).toEqual({
      url: entry.url,
      listFormat: 'csv_export',
      exportControl: 'Fixture Export',
      ...selectors,
    });
    expect(txSosPage({ ...entry, list_format: 'rendered_table' }, selectors)?.listFormat).toBe(
      'rendered_table',
    );
    expect(txSosPage({ ...entry, list_format: 'csv_export' }, selectors)).toBeNull();
    expect(
      txSosPage({ ...entry, list_format: 'rendered_table' }, { ...selectors, table: null }),
    ).toBeNull();
    expect(txSosPage({ ...entry, list_format: 'xlsx_file' }, selectors)).toBeNull();
    expect(txSosPage(entry, selectors)).toBeNull();
    expect(txSosPage(entry, null)).toBeNull();
    expect(txSosPage(undefined, selectors)).toBeNull();
  });
});
