// Arkansas public school district official websites from the Arkansas Division
// of Elementary and Secondary Education Statewide Personnel Directory export
// (`https://adedata.arkansas.gov/SPD/Home/ExceliseDistricts?sortDescending=False&sortField=DirectoryName`).
//
// Streams the Excel workbook in memory (`transientStream: true`) so staff
// names, phone numbers, fax numbers, and email addresses are never written to
// the cache bucket. Only `LEA Name` (filtered to public school districts) and
// validated `Website` URLs are read and deduplicated, and every emitted row
// passes `cleanRows`.
import { XMLParser } from 'fast-xml-parser';
import yauzl from 'yauzl';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  officialUrl,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ar-ade-school-websites'] as const;

export const AR_SCHOOL_XLSX_URL =
  'https://adedata.arkansas.gov/SPD/Home/ExceliseDistricts?sortDescending=False&sortField=DirectoryName';

export const AR_SCHOOL_WEBSITES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'AR',
  name: 'Arkansas Division of Elementary and Secondary Education School District Websites',
  publisher: 'Arkansas Division of Elementary and Secondary Education',
  url: AR_SCHOOL_XLSX_URL,
  hosts: ['adedata.arkansas.gov'],
  form: 'xlsx',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://portal.arkansas.gov/acceptable-use/',
    sentence:
      'Arkansas state portal acceptable use policy and ADE privacy policy place no restriction on automated reading or public reuse of official directories.',
    readOn: '2026-12-22',
  },
  fields: ['unitSite'],
  notes:
    'Streams the Arkansas ADE district Excel export in memory to extract deduplicated official websites for Arkansas public school districts while strictly discarding all staff names, emails, phones, and faxes.',
};

const MAX_XLSX_BYTES = 8_000_000;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'arkansas.gov',
  'adedata.arkansas.gov',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'youtu.be',
  'google.com',
]);

function hostBlocked(host: string): boolean {
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function titleCaseToken(token: string): string {
  if (/^(?:AR|K12|ISD|SD)$/iu.test(token)) return token.toUpperCase();
  if (/^(?:of|and|the)$/iu.test(token)) return token.toLowerCase();
  return token.charAt(0).toUpperCase() + token.slice(1).toLowerCase();
}

function normalizeArDistrictName(raw: string): string | null {
  const cleaned = words(raw);
  if (!/\bSCHOOL\s+DISTRICT\b/iu.test(cleaned) || cleaned.length > 90) return null;
  if (/\b(?:CHARTER|COOPERATIVE|COOP)\b/iu.test(cleaned)) return null;
  const titled = cleaned
    .split(' ')
    .map((word, idx) =>
      word
        .split('-')
        .map((part) =>
          idx === 0
            ? part.charAt(0).toUpperCase() + part.slice(1).toLowerCase()
            : titleCaseToken(part),
        )
        .join('-'),
    )
    .join(' ')
    .replace(/\bMc([a-z])/gu, (_, ch: string) => `Mc${ch.toUpperCase()}`);
  return titled;
}

/** Validates an official Arkansas school district website URL and normalizes to its root origin. */
export function officialArSchoolUrl(raw: string): string | null {
  const cleaned = words(raw);
  if (cleaned === '' || cleaned === '--' || /^n\/?a$/iu.test(cleaned)) return null;
  const url = officialUrl(cleaned);
  if (url === null) return null;
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();
  if (hostBlocked(host)) return null;
  return `${parsed.origin}/`;
}

function columnIndexOfRef(ref: string): number {
  const letters = /^([A-Z]+)/u.exec(ref)?.[1] ?? '';
  let idx = 0;
  for (let i = 0; i < letters.length; i += 1) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function flattenTextNode(node: unknown): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map((item) => flattenTextNode(item)).join('');
  if (typeof node === 'object' && node !== null) {
    const rec = node as Record<string, unknown>;
    if ('#text' in rec) return flattenTextNode(rec['#text']);
    if ('t' in rec) return flattenTextNode(rec['t']);
    if ('r' in rec) return flattenTextNode(rec['r']);
  }
  return '';
}

function readZipEntries(
  bytes: Uint8Array,
  wanted: readonly string[],
): Promise<Map<string, Buffer>> {
  return new Promise((resolve, reject) => {
    const out = new Map<string, Buffer>();
    yauzl.fromBuffer(Buffer.from(bytes), { lazyEntries: true }, (err, zip) => {
      if (err) {
        reject(err);
        return;
      }
      zip.on('error', reject);
      zip.on('end', () => {
        resolve(out);
      });
      zip.on('entry', (entry: yauzl.Entry) => {
        const match =
          wanted.includes(entry.fileName) ||
          (wanted.includes('__first_sheet__') &&
            /^xl\/worksheets\/sheet\d+\.xml$/iu.test(entry.fileName) &&
            !out.has('__first_sheet__'));
        if (!match) {
          zip.readEntry();
          return;
        }
        const key = wanted.includes(entry.fileName) ? entry.fileName : '__first_sheet__';
        zip.openReadStream(entry, (streamErr, stream) => {
          if (streamErr) {
            zip.close();
            reject(streamErr);
            return;
          }
          const parts: Buffer[] = [];
          stream.on('data', (chunk: Buffer) => parts.push(chunk));
          stream.on('error', reject);
          stream.on('end', () => {
            out.set(key, Buffer.concat(parts));
            zip.readEntry();
          });
        });
      });
      zip.readEntry();
    });
  });
}

/** Extracts sheet rows from an XLSX archive, supporting both shared strings and inline strings. */
export async function extractXlsxRows(bytes: Uint8Array): Promise<string[][] | null> {
  let entries: Map<string, Buffer>;
  try {
    entries = await readZipEntries(bytes, ['xl/sharedStrings.xml', '__first_sheet__']);
  } catch {
    return null;
  }
  const sheetBuf = entries.get('__first_sheet__');
  if (!sheetBuf) return null;

  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    removeNSPrefix: true,
    trimValues: false,
    parseTagValue: false,
  });

  const sharedStrings: string[] = [];
  const sstBuf = entries.get('xl/sharedStrings.xml');
  if (sstBuf) {
    const sstDoc = parser.parse(sstBuf.toString('utf8')) as {
      sst?: { si?: unknown };
    };
    const rawSis = sstDoc.sst?.si;
    const sis = Array.isArray(rawSis) ? rawSis : rawSis !== undefined ? [rawSis] : [];
    for (const si of sis) {
      sharedStrings.push(flattenTextNode(si));
    }
  }

  const sheetDoc = parser.parse(sheetBuf.toString('utf8')) as {
    worksheet?: { sheetData?: { row?: unknown } };
  };
  const rawRows = sheetDoc.worksheet?.sheetData?.row;
  const rowList = Array.isArray(rawRows) ? rawRows : rawRows !== undefined ? [rawRows] : [];

  const result: string[][] = [];
  for (const rowObj of rowList) {
    if (typeof rowObj !== 'object' || rowObj === null) continue;
    const rawCells = (rowObj as { c?: unknown }).c;
    const cells = Array.isArray(rawCells) ? rawCells : rawCells !== undefined ? [rawCells] : [];
    const values: string[] = [];
    for (const cell of cells) {
      if (typeof cell !== 'object' || cell === null) continue;
      const rec = cell as Record<string, unknown>;
      const ref = typeof rec['@_r'] === 'string' ? rec['@_r'] : '';
      const col = ref ? columnIndexOfRef(ref) : values.length;
      const type = typeof rec['@_t'] === 'string' ? rec['@_t'] : '';
      let text = '';
      if (type === 's') {
        const idx = Number(flattenTextNode(rec['v']));
        text = Number.isInteger(idx) && idx >= 0 ? (sharedStrings[idx] ?? '') : '';
      } else if (type === 'inlineStr') {
        text = flattenTextNode(rec['is']);
      } else if ('v' in rec) {
        text = flattenTextNode(rec['v']);
      } else if ('is' in rec) {
        text = flattenTextNode(rec['is']);
      }
      values[col] = words(text);
    }
    result.push(values);
  }
  return result;
}

/** Parses the Arkansas ADE districts XLSX rows into deduplicated public school district website rows. */
export function parseArSchoolWebsitesRows(
  rows: readonly (readonly string[])[],
  readOn: string,
): DirectoryRead {
  const header = rows[0]?.map((cell) => words(cell).toLowerCase()) ?? [];
  const nameCol = header.indexOf('lea name');
  const websiteCol = header.indexOf('website');
  if (nameCol < 0 || websiteCol < 0) {
    return { kind: 'format', directory: AR_SCHOOL_WEBSITES.key, url: AR_SCHOOL_XLSX_URL };
  }

  const byDistrict = new Map<string, { readonly name: string; readonly site: string }>();
  const missingSite = new Set<string>();

  for (const row of rows.slice(1)) {
    const name = normalizeArDistrictName(row[nameCol] ?? '');
    if (name === null) continue;
    const key = name.toLowerCase();
    if (byDistrict.has(key)) continue;

    const site = officialArSchoolUrl(row[websiteCol] ?? '');
    if (site === null) {
      missingSite.add(key);
      continue;
    }
    missingSite.delete(key);
    byDistrict.set(key, { name, site });
  }

  const rawRows: DirectoryRow[] = [...byDistrict.values()]
    .sort((a, b) => byteOrder(a.name, b.name))
    .map((entry) =>
      directoryRow({
        directory: AR_SCHOOL_WEBSITES.key,
        unit: { state: 'AR', name: entry.name, kind: 'school_district', county: null },
        unitSite: entry.site,
        sourceUrl: AR_SCHOOL_XLSX_URL,
        quote: `${entry.name} — ${entry.site}`,
        readOn,
      }),
    );

  const cleaned = cleanRows(rawRows);
  if (cleaned.rows.length === 0) {
    return { kind: 'format', directory: AR_SCHOOL_WEBSITES.key, url: AR_SCHOOL_XLSX_URL };
  }

  return {
    kind: 'ok',
    directory: AR_SCHOOL_WEBSITES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, missingSite.size),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

/** Streams the Arkansas ADE districts workbook in memory and extracts district websites. */
export async function readArSchoolWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const chunks: Uint8Array[] = [];
  const stream = await ctx.fetcher.stream(
    {
      url: AR_SCHOOL_XLSX_URL,
      class: 'adapter',
      state: 'AR',
      maxBytes: MAX_XLSX_BYTES,
      transientStream: true,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (stream.kind !== 'streamed') {
    return readFailure(AR_SCHOOL_WEBSITES.key, failureOf(AR_SCHOOL_XLSX_URL, stream));
  }
  if (stream.aborted || stream.status !== 200) {
    return { kind: 'fetch_error', directory: AR_SCHOOL_WEBSITES.key, url: AR_SCHOOL_XLSX_URL };
  }
  const rows = await extractXlsxRows(Buffer.concat(chunks));
  if (rows === null) {
    return { kind: 'format', directory: AR_SCHOOL_WEBSITES.key, url: AR_SCHOOL_XLSX_URL };
  }
  return parseArSchoolWebsitesRows(rows, ctx.today);
}
