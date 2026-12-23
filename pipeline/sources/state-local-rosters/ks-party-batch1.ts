// Sitting Wyandotte County (Kansas) Democratic and Republican Precinct Committeemen,
// Precinct Committeewomen, and Central Committee Officers (K.S.A. § 25-3801, 2026-2028 term).
// Official roster published by the Wyandotte County Election Office (wycovoteskck.gov).
// Drops residential address, mailing address, phone number, and email columns at parse time.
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

export const SOURCE_IDS = ['ks-wyandotte-precinct-committee'] as const;

const WYCO_HUB_URL = 'https://wycovoteskck.gov/election-results-archive';
const WYCO_ORIGIN = 'https://wycovoteskck.gov';
const SEP = ' … ';

export const KS_WYANDOTTE_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'KS',
  name: 'Dem/Rep Precinct Committee Persons — Wyandotte County Election Office',
  publisher: 'Wyandotte County Election Office',
  url: WYCO_HUB_URL,
  hosts: ['wycovoteskck.gov', 'static1.squarespace.com'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: ['officeTitle', 'seat', 'holder', 'party', 'termStart', 'termEnd'],
  notes:
    'Official Wyandotte County Election Office 2026 Democratic and Republican Precinct Committee Persons PDF (K.S.A. § 25-3801, 2026-2028 term). Reads only precinct party office label and sitting member name; drops Address, Mailing Address, Phone, and E-Mail columns at parse time.',
};

export const KS_PARTY_BATCH1_SOURCES: readonly DirectorySource[] = [
  KS_WYANDOTTE_PRECINCT_COMMITTEE,
] as const;

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none)\b/iu;

function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const t = Date.parse(day);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day;
}

export function ksWyandottePeriod(day: string): boolean {
  return validDay(day) && day >= '2026-08-04' && day < '2028-10-01';
}

function cleanPerson(raw: string): HolderName | null {
  const cleaned = words(
    raw
      .replaceAll('\u00a0', ' ')
      .replace(/[‘’]/gu, "'")
      .replace(/\([^)]*\)/gu, ' '),
  );
  if (!cleaned || cleaned.includes('@') || NON_INCUMBENT.test(cleaned)) return null;
  const holder = holderName(cleaned);
  if (!holder || holder.full !== cleaned || !holder.first || !holder.last) return null;
  if (hasUnsafeComma(cleaned, holder)) return null;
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

export function extractWyandotteCommitteePdfUrl(html: string): string | null {
  const $ = load(html);
  for (const a of $('a[href]').toArray()) {
    const href = ($(a).attr('href') ?? '').trim();
    const text = words($(a).text());
    if (/Precinct-Committee-Offices/iu.test(href) || /Precinct Committee Persons/iu.test(text)) {
      if (href.startsWith('/')) return WYCO_ORIGIN + href;
      if (href.startsWith(WYCO_ORIGIN + '/')) return href;
    }
  }
  return null;
}

export function parseWyandotteCommitteePdf(
  pages: readonly (readonly PdfItem[])[],
  pdfUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: pdfUrl } as const;
  if (!ksWyandottePeriod(day) || pages.length === 0) return invalid;

  const allText = pages
    .flat()
    .map((i) => i.str)
    .join(' ');
  if (!/Precinct Party Office/iu.test(allText) || !/Democratic Precinct/iu.test(allText)) {
    return invalid;
  }

  const candidates: DirectoryRow[] = [];
  const seen = new Set<string>();
  let skipped = 0;

  for (const page of pages) {
    const officeHdr = page.find((i) => /^Precinct Party Office$/iu.test(words(i.str)));
    const nameHdr = page.find((i) => /^Name$/iu.test(words(i.str)) && i.x > 80);
    const addrHdr = page.find((i) => /^Address$/iu.test(words(i.str)));
    if (!officeHdr || !nameHdr || !addrHdr) continue;

    const nameMinX = nameHdr.x - 10;
    const nameMaxX = addrHdr.x - 6;
    const officeMaxX = nameMinX;

    // Collect office labels on the left column and names in the second column below the table header
    const leftItems = page
      .filter((i) => i.y < officeHdr.y - 3 && i.x < officeMaxX && words(i.str).length > 0)
      .sort((a, b) => b.y - a.y || a.x - b.x);
    const nameItems = page
      .filter(
        (i) =>
          i.y < officeHdr.y - 3 && i.x >= nameMinX && i.x < nameMaxX && words(i.str).length > 0,
      )
      .sort((a, b) => b.y - a.y || a.x - b.x);

    // Pair wrapped name fragments vertically within 12pt only when no office line sits between them
    for (const nameItem of nameItems) {
      const rawName = words(nameItem.str);
      if (!rawName || NON_INCUMBENT.test(rawName)) continue;

      const nearOffice = leftItems
        .filter((o) => Math.abs(o.y - nameItem.y) <= 10)
        .sort((a, b) => b.y - a.y)
        .map((o) => words(o.str))
        .join(' ');
      const m =
        /^([A-Z0-9-]+)\s+(Democratic|Republican)\s+Precinct\s+(Committeeman|Committeewoman)$/iu.exec(
          words(nearOffice),
        );
      if (!m?.[1] || !m[2] || !m[3]) continue;

      const precinct = m[1];
      const party = m[2].toLowerCase() === 'democratic' ? 'democratic' : 'republican';
      const partyLabel = party === 'democratic' ? 'Democratic' : 'Republican';
      const role = m[3].charAt(0).toUpperCase() + m[3].slice(1).toLowerCase();
      const holder = cleanPerson(rawName);
      if (!holder) {
        skipped++;
        continue;
      }

      const dedup =
        party + ':' + precinct.toLowerCase() + ':' + role.toLowerCase() + ':' + personId(holder);
      if (seen.has(dedup)) continue;
      seen.add(dedup);

      const row = directoryRow({
        directory: key,
        unit: {
          state: 'KS',
          kind: null,
          name: `Wyandotte County ${partyLabel} Party`,
          county: 'Wyandotte County',
        },
        officeTitle: `${partyLabel} Precinct ${role}`,
        seat: precinct,
        holder,
        party,
        termStart: '2026-08-04',
        termEnd: '2028-08-01',
        sourceUrl: pdfUrl,
        quote: [precinct, `${partyLabel} Precinct ${role}`, holder.full].join(SEP),
        readOn: day,
      });
      if (!rowCarriesContact(row)) candidates.push(row);
    }
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (rows.length < 10) return invalid;
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, 2, droppedContact, skipped),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export async function readWyandotteCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[0];
  if (!ksWyandottePeriod(ctx.today)) {
    return { kind: 'not_found', directory: key, url: WYCO_HUB_URL };
  }

  const hubParts: Uint8Array[] = [];
  let hubTotal = 0;
  const hubMax = 1_500_000;
  const hubRes = await ctx.fetcher.stream(
    {
      url: WYCO_HUB_URL,
      state: 'KS',
      class: 'adapter',
      transientStream: true,
      maxBytes: hubMax,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        hubTotal += chunk.byteLength;
        if (hubTotal > hubMax) return 'abort';
        hubParts.push(chunk);
      }
      return 'done';
    },
  );
  if (hubRes.kind !== 'streamed') return readFailure(key, failureOf(WYCO_HUB_URL, hubRes));
  if (hubRes.aborted || hubRes.status !== 200 || hubRes.finalUrl !== WYCO_HUB_URL) {
    return { kind: 'fetch_error', directory: key, url: WYCO_HUB_URL };
  }

  const pdfUrl = extractWyandotteCommitteePdfUrl(new TextDecoder().decode(Buffer.concat(hubParts)));
  if (!pdfUrl) return { kind: 'format', directory: key, url: WYCO_HUB_URL };

  const pdfParts: Uint8Array[] = [];
  let pdfTotal = 0;
  const pdfMax = 4_000_000;
  const pdfRes = await ctx.fetcher.stream(
    {
      url: pdfUrl,
      state: 'KS',
      class: 'adapter',
      transientStream: true,
      maxBytes: pdfMax,
      followRedirect: (target) => {
        try {
          const host = new URL(target).hostname;
          return host === 'wycovoteskck.gov' || host === 'static1.squarespace.com';
        } catch {
          return false;
        }
      },
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        pdfTotal += chunk.byteLength;
        if (pdfTotal > pdfMax) return 'abort';
        pdfParts.push(chunk);
      }
      return 'done';
    },
  );
  if (pdfRes.kind !== 'streamed') return readFailure(key, failureOf(pdfUrl, pdfRes));
  if (pdfRes.aborted || pdfRes.status !== 200) {
    return { kind: 'fetch_error', directory: key, url: pdfUrl };
  }

  try {
    return parseWyandotteCommitteePdf(await pdfItems(Buffer.concat(pdfParts)), pdfUrl, ctx.today);
  } catch {
    return { kind: 'format', directory: key, url: pdfUrl };
  }
}
