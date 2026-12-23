// Illinois sitting elected County State's Attorneys from the Illinois State's Attorneys Appellate
// Prosecutor (ILSAAP) Directory of State's Attorneys PDF (`www.ilsaap.org`).
//
// Under Ill. Const. art. VI, § 19, each of Illinois's 102 counties elects a State's Attorney for a
// four-year term. Discovers the latest `newstatesattorneysdirectory*.pdf` publication via the
// public WordPress media catalog (falling back to the verified September 2026 edition) and parses
// only the County, State's Attorney name, Party, and publication date (`asOf`). Phone numbers,
// cities/ZIP codes, and fax numbers are never parsed or retained.
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export const SOURCE_IDS = ['il-ilsaap-states-attorneys'] as const;

export const IL_ILSAAP_HOST = 'www.ilsaap.org';
export const IL_ILSAAP_MEDIA_URL =
  'https://www.ilsaap.org/wp-json/wp/v2/media?per_page=10&search=newstatesattorneysdirectory';
export const IL_ILSAAP_FALLBACK_PDF_URL =
  'https://www.ilsaap.org/wp-content/uploads/2026/09/newstatesattorneysdirectory105.pdf';
export const IL_ILSAAP_MIN_COUNTIES = 95;

export const IL_ILSAAP_STATES_ATTORNEYS: DirectorySource = {
  key: 'il-ilsaap-states-attorneys',
  state: 'IL',
  name: "Illinois State's Attorneys Appellate Prosecutor Directory of State's Attorneys",
  publisher: "Illinois State's Attorneys Appellate Prosecutor",
  url: 'https://www.ilsaap.org/',
  hosts: [IL_ILSAAP_HOST],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'party', 'selection', 'asOf'],
  notes:
    "Official state-agency PDF directory of all 102 sitting elected Illinois county State's Attorneys with party affiliation and publication date. Reads only the County, State's Attorney, and Party columns; phones, cities/ZIPs, and faxes are discarded at parse.",
};

const MAX_JSON_BYTES = 500_000;
const MAX_PDF_BYTES = 5_000_000;
const SAME_ROW_Y = 3;
const IsoDateSchema = z.iso.date();

const COUNTY_CANONICAL: Readonly<Record<string, string>> = {
  dekalb: 'DeKalb',
  'de kalb': 'DeKalb',
  dewitt: 'DeWitt',
  'de witt': 'DeWitt',
  dupage: 'DuPage',
  'du page': 'DuPage',
  'jo daviess': 'Jo Daviess',
  jodaviess: 'Jo Daviess',
  lasalle: 'LaSalle',
  'la salle': 'LaSalle',
  mcdonough: 'McDonough',
  mchenry: 'McHenry',
  mclean: 'McLean',
  'rock island': 'Rock Island',
  'st. clair': 'St. Clair',
  'st clair': 'St. Clair',
};

const NON_INCUMBENT =
  /\b(?:vacant|vacancy|interim|acting|temporary|tbd|pending|retired|former|resigned|deceased|none|n\/a|unknown)\b/iu;

const MediaEntrySchema = z.object({
  source_url: z.string().optional(),
  date: z.string().optional(),
});

function normalizeGenerationalSuffix(name: string): string {
  return name.replace(/,?\s+(Jr|Sr)\.?\s*$/u, ', $1.').replace(/\s+,/gu, ',');
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Normalizes an Illinois county name into canonical `<Name> County` form. */
export function normalizeIlCounty(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+County$/iu, '')
    .trim();
  if (cleaned === '' || !/^[A-Za-z][A-Za-z .'-]{1,35}$/u.test(cleaned)) return null;
  if (/^(?:County|State|Phone|City|Fax|Party|Directory)$/iu.test(cleaned)) return null;
  const canonical = COUNTY_CANONICAL[cleaned.toLowerCase()];
  return `${canonical ?? cleaned} County`;
}

/** Canonical Illinois County State's Attorney template title (`<County> County State's Attorney`). */
export function ilIlsaapStatesAttorneyTitle(unitName: string, role: string): string | null {
  if (!unitName.endsWith(' County') || role !== "State's Attorney") return null;
  return `${unitName} State's Attorney`;
}

/** Selects the newest `newstatesattorneysdirectory*.pdf` URL from WP media JSON. */
export function selectLatestIlsaapPdfUrl(jsonText: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;

  const candidates: { url: string; edition: number; date: string }[] = [];
  for (const raw of parsed) {
    const entry = MediaEntrySchema.safeParse(raw);
    if (!entry.success || !entry.data.source_url) continue;
    const urlStr = entry.data.source_url;
    let url: URL;
    try {
      url = new URL(urlStr);
    } catch {
      continue;
    }
    if (url.protocol !== 'https:' || url.hostname.toLowerCase() !== IL_ILSAAP_HOST) continue;
    const m = /newstatesattorneysdirectory(\d+)\.pdf$/iu.exec(url.pathname);
    if (!m?.[1]) continue;
    candidates.push({
      url: url.href,
      edition: Number(m[1]),
      date: entry.data.date ?? '',
    });
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.edition - a.edition || byteOrder(b.date, a.date));
  return candidates[0]?.url ?? null;
}

function parsePartyCode(raw: string): string | null {
  const upper = words(raw).toUpperCase();
  if (upper === 'R' || upper === 'REPUBLICAN') return 'R';
  if (upper === 'D' || upper === 'DEMOCRAT' || upper === 'DEMOCRATIC') return 'D';
  if (upper === 'I' || upper === 'IND' || upper === 'INDEPENDENT') return 'I';
  return null;
}

function parseAsOfDate(pages: readonly (readonly PdfItem[])[]): string | null {
  for (const page of pages) {
    for (const item of page) {
      const m = /\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20\d\d)\b/u.exec(item.str);
      if (m?.[1] && m[2] && m[3]) {
        const iso = `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
        if (IsoDateSchema.safeParse(iso).success) return iso;
      }
    }
  }
  return null;
}

function groupByRow(pages: readonly (readonly PdfItem[])[]): PdfItem[][] {
  const rows: PdfItem[][] = [];
  for (const page of pages) {
    const sorted = [...page]
      .filter((i) => i.str.trim() !== '')
      .sort((a, b) => b.y - a.y || a.x - b.x);
    const pageRows: PdfItem[][] = [];
    for (const item of sorted) {
      const last = pageRows[pageRows.length - 1];
      const first = last?.[0];
      if (last && first && Math.abs(first.y - item.y) <= SAME_ROW_Y) {
        last.push(item);
      } else {
        pageRows.push([item]);
      }
    }
    for (const row of pageRows) {
      row.sort((a, b) => a.x - b.x);
      rows.push(row);
    }
  }
  return rows;
}

/** Parses PDF text pages from the ILSAAP Directory of State's Attorneys into `DirectoryRow` entries. */
export function parseIlIlsaapPdfPages(
  pages: readonly (readonly PdfItem[])[],
  opts: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
  readonly asOf: string | null;
} | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  if (pages.length === 0) return null;

  const asOf = parseAsOfDate(pages);
  const lines = groupByRow(pages);

  // Locate header column x-coordinates (County, State's Attorney, Party, Phone).
  let nameColX = 110;
  let partyColX = 250;
  let phoneColX = 310;
  let foundHeader = false;

  for (const line of lines) {
    const joined = words(line.map((i) => i.str).join(' '));
    if (/\bCounty\b/iu.test(joined) && /\bParty\b/iu.test(joined) && /\bPhone\b/iu.test(joined)) {
      const nameItem = line.find((i) => /Attorney/iu.test(i.str));
      const partyItem = line.find((i) => /^Party$/iu.test(words(i.str)));
      const phoneItem = line.find((i) => /^Phone$/iu.test(words(i.str)));
      if (nameItem && partyItem && phoneItem) {
        const countyItem = line.find((i) => /^County$/iu.test(words(i.str)));
        nameColX = countyItem ? (countyItem.x + nameItem.x) / 2 : nameItem.x - 32;
        partyColX = partyItem.x - 12;
        phoneColX = (partyItem.x + phoneItem.x) / 2;
        foundHeader = true;
        break;
      }
    }
  }
  if (!foundHeader) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const line of lines) {
    const countyParts = line.filter((i) => i.x < nameColX).map((i) => i.str);
    const nameParts = line.filter((i) => i.x >= nameColX && i.x < partyColX).map((i) => i.str);
    const partyParts = line.filter((i) => i.x >= partyColX && i.x < phoneColX).map((i) => i.str);

    const countyText = words(countyParts.join(' '));
    const nameText = words(nameParts.join(' '));
    const partyText = words(partyParts.join(' '));

    if (countyText === '' || nameText === '') continue;
    if (/^County$/iu.test(countyText) || /Directory\s+of\s+State/iu.test(countyText)) continue;

    const county = normalizeIlCounty(countyText);
    if (county === null) {
      unread.push(`invalid_county:${countyText}`);
      continue;
    }

    const strippedName = normalizeGenerationalSuffix(nameText);
    if (strippedName === '' || NON_INCUMBENT.test(strippedName)) {
      unread.push(`${county} | non_sitting`);
      continue;
    }

    const holder = holderName(strippedName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(strippedName, holder)
    ) {
      unread.push(`${county} | invalid_name:${strippedName}`);
      continue;
    }

    const key = county.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const party = parsePartyCode(partyText);
    const quoteParts = [county, "State's Attorney", holder.full];
    if (party !== null) quoteParts.push(party);

    rows.push(
      directoryRow({
        directory: IL_ILSAAP_STATES_ATTORNEYS.key,
        unit: { state: 'IL', name: county, kind: 'county', county: null },
        officeTitle: "State's Attorney",
        holder,
        party,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: quoteParts.join(' | '),
        readOn: opts.readOn,
        asOf,
      }),
    );
  }

  return rows.length === 0 ? null : { rows, unread, asOf };
}

/** Fetches and parses all 102 sitting Illinois County State's Attorneys from ILSAAP. */
export async function readIlIlsaapStatesAttorneys(
  ctx: RunContext,
  readPdf: PdfItemsReader = pdfItems,
): Promise<DirectoryRead> {
  const directory = IL_ILSAAP_STATES_ATTORNEYS.key;

  let pdfUrl = IL_ILSAAP_FALLBACK_PDF_URL;
  const mediaFile = await fetchBody(ctx, IL_ILSAAP_MEDIA_URL, {
    class: 'adapter',
    maxBytes: MAX_JSON_BYTES,
    state: 'IL',
  });
  if (mediaFile.kind === 'ok') {
    const discovered = selectLatestIlsaapPdfUrl(new TextDecoder('utf-8').decode(mediaFile.bytes));
    if (discovered !== null) pdfUrl = discovered;
  }

  const pdfFile = await fetchBody(ctx, pdfUrl, {
    class: 'adapter',
    maxBytes: MAX_PDF_BYTES,
    state: 'IL',
  });
  if (pdfFile.kind !== 'ok') return readFailure(directory, pdfFile);

  let pages: readonly (readonly PdfItem[])[];
  try {
    pages = await readPdf(pdfFile.bytes);
  } catch {
    return { kind: 'format', directory, url: pdfFile.finalUrl };
  }

  const parsed = parseIlIlsaapPdfPages(pages, {
    sourceUrl: pdfFile.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) {
    return { kind: 'format', directory, url: pdfFile.finalUrl };
  }

  const sorted = [...parsed.rows].sort((a, b) =>
    byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()),
  );
  const cleaned = cleanRows(sorted);
  if (cleaned.rows.length < IL_ILSAAP_MIN_COUNTIES) {
    return { kind: 'format', directory, url: pdfFile.finalUrl };
  }

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}
