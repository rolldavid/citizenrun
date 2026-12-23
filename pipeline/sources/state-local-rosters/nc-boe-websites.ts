// North Carolina County Boards of Elections official websites from the North
// Carolina State Board of Elections printable directory
// (`https://vt.ncsbe.gov/BOEInfo/PrintableVersion/`).
//
// Streams the page in memory (`transientStream: true`) and parses only each
// county's `Name` and `WebsiteAddr` fields; street addresses, mailing
// addresses, phone numbers, fax numbers, email addresses, and appointed
// director names are strictly discarded, and every emitted row passes
// `cleanRows`.
import { z } from 'zod';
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

export const SOURCE_IDS = ['nc-sbe-county-boe-websites'] as const;

export const NC_BOE_WEBSITES_URL = 'https://vt.ncsbe.gov/BOEInfo/PrintableVersion/';

export const NC_BOE_WEBSITES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'NC',
  name: 'North Carolina State Board of Elections County Board of Elections Websites',
  publisher: 'North Carolina State Board of Elections',
  url: NC_BOE_WEBSITES_URL,
  hosts: ['vt.ncsbe.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.nc.gov/disclaimer-terms-use',
    sentence:
      'The State of North Carolina grants permission to copy and distribute non-image files, documents, and information for non-commercial use without alteration and with source attribution.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'officePage', 'unitSite'],
  notes:
    'Single-page printable directory of all 100 North Carolina County Boards of Elections; streams in memory to retain only county names and validated County Board of Elections website URLs while discarding all addresses, phones, faxes, emails, and staff names.',
};

const MAX_PAGE_BYTES = 1_500_000;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'ncsbe.gov',
  'nc.gov',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'youtu.be',
  'google.com',
  'bit.ly',
  'tinyurl.com',
]);

const RawCountySchema = z.object({
  Name: z.string().optional(),
  WebsiteAddr: z.string().nullish(),
});

function hostBlocked(host: string): boolean {
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function titleCaseCounty(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+county$/iu, '')
    .trim();
  if (!/^[A-Za-z][A-Za-z.' -]{1,30}$/u.test(cleaned)) return null;
  const titled = cleaned
    .toLowerCase()
    .replace(/\b[a-z]/gu, (ch) => ch.toUpperCase())
    .replace(/\bMc([a-z])/gu, (_, ch: string) => `Mc${ch.toUpperCase()}`);
  return `${titled} County`;
}

/** Validates an official NC County Board of Elections website URL. */
export function officialNcBoeLinks(
  raw: string | null | undefined,
): { readonly unitSite: string | null; readonly officePage: string } | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();
  if (hostBlocked(host)) return null;

  const isDedicatedElectionsHost =
    /^(?:elections?|boe|vote)\./iu.test(host) ||
    /(?:elections|boe|vote)\.(?:gov|us|org|com|net)$/iu.test(host);

  return {
    unitSite: isDedicatedElectionsHost ? null : `${parsed.origin}/`,
    officePage: url,
  };
}

/** Extracts the embedded `"Data":[...]` JSON array from the Kendo grid script in the printable page. */
export function extractNcBoeJsonArray(html: string): unknown[] | null {
  const marker = '"data":{"Data":[';
  const start = html.indexOf(marker);
  if (start < 0) return null;
  const arrayStart = start + marker.length - 1;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = arrayStart; i < html.length; i += 1) {
    const ch = html[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '[') {
      depth += 1;
    } else if (ch === ']') {
      depth -= 1;
      if (depth === 0) {
        try {
          const parsed: unknown = JSON.parse(html.slice(arrayStart, i + 1));
          return Array.isArray(parsed) ? parsed : null;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

/** Parses the North Carolina County Boards of Elections printable directory HTML. */
export function parseNcBoeWebsites(html: string, readOn: string): DirectoryRead {
  const items = extractNcBoeJsonArray(html);
  if (items === null) {
    return { kind: 'format', directory: NC_BOE_WEBSITES.key, url: NC_BOE_WEBSITES_URL };
  }

  const seen = new Set<string>();
  const rawRows: DirectoryRow[] = [];
  let unread = 0;

  for (const item of items) {
    const parsed = RawCountySchema.safeParse(item);
    if (!parsed.success) {
      unread += 1;
      continue;
    }
    const countyName = titleCaseCounty(parsed.data.Name ?? '');
    if (countyName === null || seen.has(countyName)) {
      if (countyName === null) unread += 1;
      continue;
    }
    const links = officialNcBoeLinks(parsed.data.WebsiteAddr);
    if (links === null) {
      unread += 1;
      continue;
    }

    seen.add(countyName);
    rawRows.push(
      directoryRow({
        directory: NC_BOE_WEBSITES.key,
        unit: { state: 'NC', name: countyName, kind: 'county', county: null },
        officeTitle: 'Board of Elections',
        unitSite: links.unitSite,
        officePage: links.officePage,
        sourceUrl: NC_BOE_WEBSITES_URL,
        quote: `${countyName} Board of Elections — ${links.officePage}`,
        readOn,
      }),
    );
  }

  rawRows.sort((a, b) => byteOrder(a.unit.name, b.unit.name));
  const cleaned = cleanRows(rawRows);
  if (cleaned.rows.length === 0) {
    return { kind: 'format', directory: NC_BOE_WEBSITES.key, url: NC_BOE_WEBSITES_URL };
  }

  return {
    kind: 'ok',
    directory: NC_BOE_WEBSITES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

/** Streams the North Carolina County Boards of Elections directory in memory and parses it. */
export async function readNcBoeWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const chunks: Uint8Array[] = [];
  const stream = await ctx.fetcher.stream(
    {
      url: NC_BOE_WEBSITES_URL,
      class: 'adapter',
      state: 'NC',
      maxBytes: MAX_PAGE_BYTES,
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
    return readFailure(NC_BOE_WEBSITES.key, failureOf(NC_BOE_WEBSITES_URL, stream));
  }
  if (stream.aborted || stream.status !== 200) {
    return { kind: 'fetch_error', directory: NC_BOE_WEBSITES.key, url: NC_BOE_WEBSITES_URL };
  }
  return parseNcBoeWebsites(Buffer.concat(chunks).toString('utf8'), ctx.today);
}
