// Sitting Illinois party rosters:
// 1. Illinois Democratic County Chairs' Association (IDCCA) — sitting Democratic County Chairs
// 2. LaSalle County Clerk — official Democratic and Republican Precinct Committeepersons PDFs (10 ILCS 5/7-8)
// Drops all residential addresses, phone numbers, email addresses, and social links at parse time.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = ['il-lasalle-precinct-committeepersons'] as const;

const IDCCA_URL = 'https://idcca.org/about/county-chairs/';
const LASALLE_CLERK_URL = 'https://lasallecountyil.gov/244/County-Clerk';
const LASALLE_ORIGIN = 'https://lasallecountyil.gov';
const SEP = ' … ';

export const IL_DEMOCRATIC_COUNTY_CHAIRS: DirectorySource = {
  key: 'il-democratic-county-chairs',
  state: 'IL',
  name: 'County Chairs — Illinois Democratic County Chairs’ Association',
  publisher: 'Illinois Democratic County Chairs’ Association',
  url: IDCCA_URL,
  hosts: ['idcca.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://idcca.org/privacy-policy/',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'party'],
  notes:
    'Sitting Illinois Democratic County Party Chairs published by the Illinois Democratic County Chairs’ Association. Reads only county name and sitting chair name with zero contact fields.',
};

export const IL_LASALLE_PRECINCT_COMMITTEEPERSONS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'IL',
  name: 'County Precinct Committeepersons — LaSalle County Clerk',
  publisher: 'LaSalle County Clerk',
  url: LASALLE_CLERK_URL,
  hosts: ['lasallecountyil.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://lasallecountyil.gov/privacy',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'seat', 'holder', 'party', 'selection', 'asOf'],
  notes:
    'Official LaSalle County Clerk Democratic and Republican Precinct Committeeperson PDF rosters (10 ILCS 5/7-8, 2026-2028 term). Reads only precinct label, appointment flag, and sitting member name; drops ADDRESS, CITY, PHONE #, and EMAIL columns at parse time.',
};

export const IL_PARTY_BATCH5_SOURCES: readonly DirectorySource[] = [
  IL_LASALLE_PRECINCT_COMMITTEEPERSONS,
] as const;

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none)\b/iu;

const HONORIFIC_RE = /^(?:Dr\.?|Hon\.?|Rev\.?|Rep\.?|Sen\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu;

const MONTH_MAP: Readonly<Record<string, string>> = {
  january: '01',
  february: '02',
  march: '03',
  april: '04',
  may: '05',
  june: '06',
  july: '07',
  august: '08',
  september: '09',
  october: '10',
  november: '11',
  december: '12',
};

function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const t = Date.parse(day);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day;
}

export function ilPartyBatch5Period(day: string): boolean {
  return validDay(day) && day >= '2026-03-17' && day < '2028-06-01';
}

function titleCaseIfAllCaps(s: string): string {
  const letters = s.replace(/[^A-Za-z]/gu, '');
  if (!letters || letters !== letters.toUpperCase()) return s;
  return s
    .toLowerCase()
    .replace(/\b([a-z])/gu, (m) => m.toUpperCase())
    .replace(/\b(Ii|Iii|Iv)\b/gu, (m) => m.toUpperCase())
    .replace(/\bMc([a-z])/gu, (_, c: string) => 'Mc' + c.toUpperCase())
    .replace(/\bO'([a-z])/gu, (_, c: string) => "O'" + c.toUpperCase());
}

function cleanPerson(raw: string): HolderName | null {
  let s = raw
    .replaceAll('\u00a0', ' ')
    .replace(/[‘’]/gu, "'")
    .replace(/[“”]/gu, '"')
    .replace(/"[^"]*"/gu, ' ')
    .replace(/\([^)]*\)/gu, ' ');
  s = words(s);
  s = titleCaseIfAllCaps(s);
  for (let i = 0; i < 2; i++) {
    const next = words(s.replace(HONORIFIC_RE, ''));
    if (next === s) break;
    s = next;
  }
  if (!s || s.includes('@') || NON_INCUMBENT.test(s)) return null;
  const holder = holderName(s);
  if (!holder || holder.full !== s || !holder.first || !holder.last) return null;
  if (hasUnsafeComma(s, holder)) return null;
  return holder;
}

function personId(holder: HolderName): string {
  return (
    nameKey(holder.first, holder.last) ??
    holder.full
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}]/gu, '')
  );
}

function parseLongDate(raw: string): string | null {
  const m =
    /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s*(20\d{2})\b/iu.exec(
      raw,
    );
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const month = MONTH_MAP[m[1].toLowerCase()];
  if (!month) return null;
  const iso = `${m[3]}-${month}-${m[2].padStart(2, '0')}`;
  return validDay(iso) ? iso : null;
}

export function parseIlDemocraticCountyChairs(html: string, day: string): DirectoryRead {
  const key = IL_DEMOCRATIC_COUNTY_CHAIRS.key;
  const invalid = { kind: 'format', directory: key, url: IDCCA_URL } as const;
  if (!ilPartyBatch5Period(day)) return invalid;

  const $ = load(html);
  if (!/COUNTY CHAIRS/iu.test(words($('title').text()))) return invalid;

  const parsed: {
    readonly county: string;
    readonly holder: HolderName;
    readonly quote: string;
  }[] = [];
  let totalRaw = 0;

  $('h4').each((_, h4) => {
    const rawName = words($(h4).text());
    const parentText = words($(h4).parent().text());
    if (!rawName || !parentText.startsWith(rawName)) return;
    const rest = words(parentText.slice(rawName.length));
    const countyMatch = /^([A-Za-z.' -]+?)\s+County\b/iu.exec(rest);
    if (!countyMatch?.[1]) return;
    const county = words(countyMatch[1]);
    totalRaw++;
    const holder = cleanPerson(rawName);
    if (!holder) return;
    parsed.push({
      county,
      holder,
      quote: [county + ' County', holder.full, 'Democratic County Chair'].join(SEP),
    });
  });

  if (parsed.length < 20) return invalid;

  const seen = new Set<string>();
  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    const dedup = item.county.toLowerCase() + ':' + personId(item.holder);
    if (seen.has(dedup)) continue;
    seen.add(dedup);
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'IL',
        kind: null,
        name: `${item.county} County Democratic Party`,
        county: `${item.county} County`,
      },
      officeTitle: 'County Party Chair',
      seat: `${item.county} County`,
      holder: item.holder,
      party: 'democratic',
      sourceUrl: IDCCA_URL,
      quote: item.quote,
      readOn: day,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, 1, droppedContact, Math.max(0, totalRaw - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export function extractLaSallePdfLinks(
  html: string,
): { readonly democratic: string; readonly republican: string } | null {
  const $ = load(html);
  let democratic: string | null = null;
  let republican: string | null = null;
  for (const a of $('a[href]').toArray()) {
    const href = ($(a).attr('href') ?? '').trim();
    const abs = href.startsWith('/') ? LASALLE_ORIGIN + href : href;
    if (!abs.startsWith(LASALLE_ORIGIN + '/DocumentCenter/View/')) continue;
    if (/Precinct-Committeemen---Democratic-PDF/iu.test(abs)) democratic = abs;
    if (/Precinct-Committeemen---Republican-PDF/iu.test(abs)) republican = abs;
  }
  return democratic && republican ? { democratic, republican } : null;
}

function parseLaSallePartyPdf(
  pages: readonly (readonly PdfItem[])[],
  party: 'democratic' | 'republican',
  pdfUrl: string,
  day: string,
): { readonly rows: DirectoryRow[]; readonly skipped: number } | null {
  const key = IL_LASALLE_PRECINCT_COMMITTEEPERSONS.key;
  const expectedWord = party === 'democratic' ? 'DEMOCRATIC' : 'REPUBLICAN';
  const partyLabel = party === 'democratic' ? 'Democratic' : 'Republican';
  const allText = pages
    .flat()
    .map((i) => i.str)
    .join(' ');
  if (
    !/PRECINCT\s+COMMITTEEPERSONS/iu.test(allText) ||
    !new RegExp(expectedWord, 'iu').test(allText)
  ) {
    return null;
  }

  const asOf = parseLongDate(allText);
  const unit = {
    state: 'IL',
    kind: null,
    name: `LaSalle County ${partyLabel} Party`,
    county: 'LaSalle County',
  } as const;

  const candidates: DirectoryRow[] = [];
  const seen = new Set<string>();
  let skipped = 0;

  for (const page of pages) {
    // Locate column X boundaries from the header row ("PRECINCT", "NAME", "ADDRESS")
    const precHdr = page.find((i) => /^PRECINCT$/iu.test(words(i.str)));
    const nameHdr = page.find((i) => /^NAME$/iu.test(words(i.str)));
    const addrHdr = page.find((i) => /^ADDRESS$/iu.test(words(i.str)));
    if (!precHdr || !nameHdr || !addrHdr) continue;

    const headerY = precHdr.y;
    const nameMinX = nameHdr.x - 10;
    const nameMaxX = addrHdr.x - 6;
    const apptMinX = precHdr.x + 55;
    const apptMaxX = nameMinX;

    // Group items below the header row into horizontal rows (within 4.5pt Y tolerance)
    const below = page
      .filter((i) => i.y < headerY - 3 && words(i.str).length > 0)
      .sort((a, b) => b.y - a.y || a.x - b.x);

    const lines: { y: number; items: PdfItem[] }[] = [];
    for (const item of below) {
      const existing = lines.find((l) => Math.abs(l.y - item.y) <= 4.5);
      if (existing) existing.items.push(item);
      else lines.push({ y: item.y, items: [item] });
    }

    // Merge continuation lines (name wrapping onto the next line with no precinct label)
    type Entry = { precinct: string; appointed: boolean; nameParts: string[] };
    const entries: Entry[] = [];
    for (const line of lines) {
      line.items.sort((a, b) => a.x - b.x);
      const precParts = line.items.filter((i) => i.x < apptMinX).map((i) => words(i.str));
      const apptParts = line.items
        .filter((i) => i.x >= apptMinX && i.x < apptMaxX)
        .map((i) => words(i.str));
      const nameParts = line.items
        .filter((i) => i.x >= nameMinX && i.x < nameMaxX)
        .map((i) => words(i.str));

      const rawPrec = words(precParts.join(' '));
      const cleanedPrec = words(rawPrec.replace(/\s*\(\d+\)\s*$/u, ''));
      if (cleanedPrec) {
        entries.push({
          precinct: cleanedPrec,
          appointed: apptParts.some((t) => /^A$/iu.test(t)),
          nameParts: [...nameParts],
        });
      } else if (nameParts.length > 0 && entries.length > 0) {
        const prev = entries[entries.length - 1];
        if (prev && prev.nameParts.length > 0) {
          prev.nameParts.push(...nameParts);
        }
      }
    }

    for (const entry of entries) {
      const rawName = words(entry.nameParts.join(' '));
      if (!rawName) continue;
      const holder = cleanPerson(rawName);
      if (!holder) {
        skipped++;
        continue;
      }
      const dedup = party + ':' + entry.precinct.toLowerCase() + ':' + personId(holder);
      if (seen.has(dedup)) continue;
      seen.add(dedup);
      const row = directoryRow({
        directory: key,
        unit,
        officeTitle: `${partyLabel} Precinct Committeeperson`,
        seat: entry.precinct,
        holder,
        party,
        selection: entry.appointed ? 'appointed' : null,
        termStart: '2026-03-17',
        termEnd: '2028-03-21',
        sourceUrl: pdfUrl,
        quote: [
          `LaSalle County ${partyLabel} Precinct Committeepersons`,
          entry.precinct,
          holder.full,
        ].join(SEP),
        readOn: day,
        asOf,
      });
      if (!rowCarriesContact(row)) candidates.push(row);
    }
  }

  return candidates.length > 0 ? { rows: candidates, skipped } : null;
}

export function parseLaSalleCommitteepersons(
  demPages: readonly (readonly PdfItem[])[],
  repPages: readonly (readonly PdfItem[])[],
  demUrl: string,
  repUrl: string,
  day: string,
): DirectoryRead {
  const key = IL_LASALLE_PRECINCT_COMMITTEEPERSONS.key;
  const invalid = { kind: 'format', directory: key, url: LASALLE_CLERK_URL } as const;
  if (!ilPartyBatch5Period(day)) return invalid;

  const dem = parseLaSallePartyPdf(demPages, 'democratic', demUrl, day);
  const rep = parseLaSallePartyPdf(repPages, 'republican', repUrl, day);
  if (!dem || !rep) return invalid;

  const { rows, droppedContact } = cleanRows([...dem.rows, ...rep.rows]);
  if (rows.length < 10) return invalid;
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, 3, droppedContact, dem.skipped + rep.skipped),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

async function fetchBytes(
  ctx: RunContext,
  key: string,
  url: string,
  maxBytes: number,
  allowSameHostRedirect = false,
): Promise<Buffer | DirectoryRead> {
  const expectedHost = new URL(url).hostname;
  const parts: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'IL',
      class: 'adapter',
      transientStream: true,
      maxBytes,
      followRedirect: (target) => {
        if (!allowSameHostRedirect) return false;
        try {
          return new URL(target).hostname === expectedHost;
        } catch {
          return false;
        }
      },
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        total += chunk.byteLength;
        if (total > maxBytes) return 'abort';
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(key, failureOf(url, result));
  if (
    result.aborted ||
    result.status !== 200 ||
    (!allowSameHostRedirect && result.finalUrl !== url)
  ) {
    return { kind: 'fetch_error', directory: key, url };
  }
  return Buffer.concat(parts);
}

export async function readIlDemocraticCountyChairs(ctx: RunContext): Promise<DirectoryRead> {
  if (!ilPartyBatch5Period(ctx.today)) {
    return { kind: 'not_found', directory: IL_DEMOCRATIC_COUNTY_CHAIRS.key, url: IDCCA_URL };
  }
  const bytes = await fetchBytes(ctx, IL_DEMOCRATIC_COUNTY_CHAIRS.key, IDCCA_URL, 3_000_000);
  if (!Buffer.isBuffer(bytes)) return bytes;
  return parseIlDemocraticCountyChairs(new TextDecoder().decode(bytes), ctx.today);
}

export async function readLaSalleCommitteepersons(ctx: RunContext): Promise<DirectoryRead> {
  const key = IL_LASALLE_PRECINCT_COMMITTEEPERSONS.key;
  if (!ilPartyBatch5Period(ctx.today)) {
    return { kind: 'not_found', directory: key, url: LASALLE_CLERK_URL };
  }
  const hubBytes = await fetchBytes(ctx, key, LASALLE_CLERK_URL, 1_500_000);
  if (!Buffer.isBuffer(hubBytes)) return hubBytes;
  const links = extractLaSallePdfLinks(new TextDecoder().decode(hubBytes));
  if (!links) return { kind: 'format', directory: key, url: LASALLE_CLERK_URL };

  const demBytes = await fetchBytes(ctx, key, links.democratic, 3_000_000, true);
  if (!Buffer.isBuffer(demBytes)) return demBytes;
  const repBytes = await fetchBytes(ctx, key, links.republican, 3_000_000, true);
  if (!Buffer.isBuffer(repBytes)) return repBytes;

  try {
    const demPages = await pdfItems(demBytes);
    const repPages = await pdfItems(repBytes);
    return parseLaSalleCommitteepersons(
      demPages,
      repPages,
      links.democratic,
      links.republican,
      ctx.today,
    );
  } catch {
    return { kind: 'format', directory: key, url: LASALLE_CLERK_URL };
  }
}
