// Certified 2026 primary party-office rosters from non-Clarity county election official PDFs
// across Kansas and Oregon:
// 1. Johnson County, KS Election Office — Official Final Results Precinct Committee People PDF
//    (August 4, 2026 Primary; K.S.A. 25-3801, 2026-2028 term)
// 2. Sedgwick County, KS Election Office — Official Results Election Summary PDF
//    (August 4, 2026 Primary; K.S.A. 25-3801, 2026-2028 term)
// 3. Clackamas County, OR Elections — Official Results Accumulative Summary Signed PDF
//    (May 19, 2026 Primary; ORS 248.015, 2026-2028 term, >= 3 votes statutory threshold)
//
// Emits only deterministic ballot-listed winners strictly beating unresolved write-in totals and
// omitting cutoff ties; zero personal contact fields exist in official election summaries.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = [
  'ks-johnson-precinct-committee',
  'ks-sedgwick-precinct-committee',
  'or-clackamas-pcp',
] as const;

export type KsOrPartyBatch19Key = (typeof SOURCE_IDS)[number];

const KS_JOHNSON_PAGE =
  'https://www.jocoelection.org/events-elections/august-4-2026-primary-election';
const KS_SEDGWICK_PAGE =
  'https://www.sedgwickcounty.org/elections/election-results/2026-primary-election/';
const OR_CLACKAMAS_PAGE =
  'https://www.clackamas.us/elections/unofficial-may-19-2026-primary-election-results';

const MAX_HTML_BYTES = 1_500_000;
const MAX_PDF_BYTES = 8_000_000;
const SEP = ' … ';

const PDF_FIELDS = [
  'officeTitle',
  'bodyName',
  'seat',
  'holder',
  'role',
  'party',
  'selection',
  'termStart',
  'termEnd',
  'asOf',
  'bodyPage',
] as const;

export const KS_JOHNSON_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'KS',
  name: 'Johnson County Precinct Committee People Elected August 4, 2026',
  publisher: 'Johnson County Election Office',
  url: KS_JOHNSON_PAGE,
  hosts: ['www.jocoelection.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.jocogov.org/legal-disclosures',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: [...PDF_FIELDS],
  notes:
    'Official Final Results Precinct Committee People Electionware PDF (587 of 587 precincts reporting) for the August 4, 2026 Kansas Primary. Emits deterministic Democratic and Republican Precinct Committeeman and Committeewoman winners strictly beating write-in totals and omitting ties; zero personal contact fields.',
};

export const KS_SEDGWICK_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'KS',
  name: 'Sedgwick County Precinct Committee People Elected August 4, 2026',
  publisher: 'Sedgwick County Election Office',
  url: KS_SEDGWICK_PAGE,
  hosts: ['www.sedgwickcounty.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PDF_FIELDS],
  notes:
    'Official Results Election Summary Electionware PDF for the August 4, 2026 Kansas Primary in Sedgwick County. Emits deterministic ballot-listed Democratic and Republican Precinct Committeeman and Committeewoman winners strictly beating write-in totals and omitting ties; zero personal contact fields.',
};

export const OR_CLACKAMAS_PCP: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'OR',
  name: 'Clackamas County Precinct Committeepersons Elected May 19, 2026',
  publisher: 'Clackamas County Elections',
  url: OR_CLACKAMAS_PAGE,
  hosts: ['www.clackamas.us', 'docs.clackamas.us'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.clackamas.us/rm/policy.html',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: [...PDF_FIELDS],
  notes:
    'Official Results Accumulative Summary Signed PDF for the May 19, 2026 Oregon Primary in Clackamas County. Emits deterministic top-N Democratic and Republican Precinct Committeeperson winners meeting the ORS 248.015 minimum 3-vote threshold, strictly beating unresolved write-in totals, and omitting cutoff ties; zero personal contact fields.',
};

export const KS_OR_PARTY_BATCH19_SOURCES: readonly DirectorySource[] = [
  KS_JOHNSON_PRECINCT_COMMITTEE,
  KS_SEDGWICK_PRECINCT_COMMITTEE,
  OR_CLACKAMAS_PCP,
] as const;

const NON_INCUMBENT_RE =
  /\b(?:vacan\w*|unfilled|no\s+candidates?|write[- ]?in|not\s+assigned|total\s+votes|contest\s+totals|overvotes?|undervotes?|precincts?\s+reporting|ballots?\s+cast|registered\s+voters|turnout|choice|votes)\b/iu;

function validIsoDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const ts = Date.parse(day);
  return Number.isFinite(ts) && new Date(ts).toISOString().slice(0, 10) === day;
}

export function ksOrPartyBatch19Period(key: KsOrPartyBatch19Key, day: string): boolean {
  if (!validIsoDay(day)) return false;
  if (key === SOURCE_IDS[2]) return day >= '2026-06-01' && day < '2028-06-01';
  return day >= '2026-08-05' && day < '2028-09-01';
}

function cleanPerson(raw: string): HolderName | null {
  const cleaned = words(raw.replaceAll('\u00a0', ' ').replace(/[‘’]/gu, "'"));
  if (!cleaned || NON_INCUMBENT_RE.test(cleaned)) return null;
  const holder = holderName(cleaned);
  if (!holder || !holder.first || !holder.last) return null;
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

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Groups PDF positioned items into reading-order lines per page. */
export function pdfPagesToLines(pages: readonly (readonly PdfItem[])[]): string[] {
  const lines: string[] = [];
  for (const page of pages) {
    const byY = new Map<number, { x: number; text: string }[]>();
    for (const item of page) {
      const text = words(item.str);
      if (!text) continue;
      const yBucket = Math.round(item.y * 2) / 2;
      const list = byY.get(yBucket) ?? [];
      list.push({ x: item.x, text });
      byY.set(yBucket, list);
    }
    const ys = [...byY.keys()].sort((a, b) => b - a);
    for (const y of ys) {
      const row = (byY.get(y) ?? [])
        .sort((a, b) => a.x - b.x)
        .map((i) => i.text)
        .join(' ');
      if (row) lines.push(words(row));
    }
  }
  return lines;
}

/** Finds the certified Johnson County KS Precinct Committee People PDF link on the primary page. */
export function findKsJohnsonPdfUrl(html: string): string | null {
  const $ = load(html);
  for (const el of $('a[href]').toArray()) {
    const href = $(el).attr('href') ?? '';
    const text = words($(el).text());
    if (/Official Final Results.*Precinct Committee People/iu.test(text) && /\.pdf$/iu.test(href)) {
      try {
        const resolved = new URL(href, KS_JOHNSON_PAGE);
        if (resolved.hostname === 'www.jocoelection.org' && resolved.protocol === 'https:') {
          return resolved.href;
        }
      } catch {
        continue;
      }
    }
  }
  return null;
}

/** Finds the certified Sedgwick County KS Official Results PDF link on the 2026 primary page. */
export function findKsSedgwickPdfUrl(html: string): string | null {
  const $ = load(html);
  for (const el of $('a[href]').toArray()) {
    const href = $(el).attr('href') ?? '';
    const text = words($(el).text());
    if (
      /^Official Results$/iu.test(text) &&
      /election-summary-official-results\.pdf$/iu.test(href)
    ) {
      try {
        const resolved = new URL(href, KS_SEDGWICK_PAGE);
        if (resolved.hostname === 'www.sedgwickcounty.org' && resolved.protocol === 'https:') {
          return resolved.href;
        }
      } catch {
        continue;
      }
    }
  }
  return null;
}

/** Finds the certified Clackamas County OR Official Results signed PDF link on the primary page. */
export function findOrClackamasPdfUrl(html: string): string | null {
  const $ = load(html);
  for (const el of $('a[href]').toArray()) {
    const href = $(el).attr('href') ?? '';
    const text = words($(el).text());
    if (/^Official Results for the May 19, 2026 Primary Election$/iu.test(text)) {
      try {
        const resolved = new URL(href, OR_CLACKAMAS_PAGE);
        if (
          (resolved.hostname === 'docs.clackamas.us' || resolved.hostname === 'www.clackamas.us') &&
          resolved.protocol === 'https:'
        ) {
          return resolved.href;
        }
      } catch {
        continue;
      }
    }
  }
  return null;
}

type KsCountySpec = {
  readonly key: (typeof SOURCE_IDS)[0] | (typeof SOURCE_IDS)[1];
  readonly county: string;
  readonly bodyPage: string;
  readonly officialBannerRe: RegExp;
  readonly asOfDefault: string;
};

const KS_JOHNSON_SPEC: KsCountySpec = {
  key: SOURCE_IDS[0],
  county: 'Johnson',
  bodyPage: KS_JOHNSON_PAGE,
  officialBannerRe: /Official Final Results/iu,
  asOfDefault: '2026-08-17',
};

const KS_SEDGWICK_SPEC: KsCountySpec = {
  key: SOURCE_IDS[1],
  county: 'Sedgwick',
  bodyPage: KS_SEDGWICK_PAGE,
  officialBannerRe: /OFFICIAL RESULTS/u,
  asOfDefault: '2026-08-15',
};

const KS_CONTEST_RE =
  /^(DEM(?:OCRAT(?:IC)?)?|REP(?:UBLICAN)?)\s+(?:For\s+)?Precinct\s+(Committeeman|Committeewoman)\s+(.+)$/iu;
const KS_WRITE_IN_TOTAL_RE = /^Write-In Totals\s+([\d,]+)$/iu;
const KS_CANDIDATE_RE = /^(.+?)\s+([\d,]+)$/u;

/** Parses Electionware Official Primary Summary lines for Johnson or Sedgwick County, KS. */
export function parseKsElectionwareLines(
  spec: KsCountySpec,
  lines: readonly string[],
  pdfUrl: string,
  day: string,
): DirectoryRead {
  const invalid = { kind: 'format', directory: spec.key, url: pdfUrl } as const;
  if (!ksOrPartyBatch19Period(spec.key, day)) return invalid;
  if (!lines.some((l) => spec.officialBannerRe.test(l))) return invalid;

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  const unread: string[] = [];
  let contests = 0;

  type ActiveContest = {
    readonly party: 'democratic' | 'republican';
    readonly role: 'Precinct Committeeman' | 'Precinct Committeewoman';
    readonly seat: string;
    readonly header: string;
    readonly cands: { readonly name: string; readonly votes: number }[];
    wiTotal: number;
  };
  let cur: ActiveContest | null = null;

  const flush = (): void => {
    if (!cur) return;
    contests++;
    const sorted = cur.cands
      .filter((c) => c.votes > 0)
      .sort((a, b) => b.votes - a.votes || byteOrder(a.name, b.name));
    const top = sorted[0];
    const second = sorted[1];
    if (
      top !== undefined &&
      top.votes > cur.wiTotal &&
      (second === undefined || top.votes > second.votes)
    ) {
      const holder = cleanPerson(top.name);
      if (!holder) {
        unread.push(`${cur.header} | ${top.name}`);
      } else {
        const dedupeKey = `${cur.party}|${cur.role}|${cur.seat.toLowerCase()}|${personId(holder)}`;
        if (!seen.has(dedupeKey)) {
          seen.add(dedupeKey);
          const partyLabel = cur.party === 'democratic' ? 'Democratic' : 'Republican';
          const row = directoryRow({
            directory: spec.key,
            unit: {
              state: 'KS',
              name: `${spec.county} County ${partyLabel} Party`,
              kind: null,
              county: `${spec.county} County`,
            },
            officeTitle: `${partyLabel} ${cur.role}`,
            bodyName: `${spec.county} County ${partyLabel} Party Central Committee`,
            seat: cur.seat,
            holder,
            role: cur.role,
            party: cur.party,
            selection: 'elected',
            termStart: '2026-08-05',
            termEnd: '2028-08-02',
            asOf: spec.asOfDefault,
            bodyPage: spec.bodyPage,
            sourceUrl: pdfUrl,
            quote: `${cur.header}${SEP}${holder.full} (${String(top.votes)} votes)`,
            readOn: day,
          });
          if (rowCarriesContact(row)) {
            unread.push(`${cur.header} | contact_stripped`);
          } else {
            rows.push(row);
          }
        }
      }
    }
    cur = null;
  };

  for (const line of lines) {
    const contestMatch = KS_CONTEST_RE.exec(line);
    if (contestMatch?.[1] && contestMatch[2] && contestMatch[3]) {
      flush();
      const party = contestMatch[1].toUpperCase().startsWith('DEM') ? 'democratic' : 'republican';
      const role =
        contestMatch[2].toLowerCase() === 'committeeman'
          ? 'Precinct Committeeman'
          : 'Precinct Committeewoman';
      cur = {
        party,
        role,
        seat: words(contestMatch[3]),
        header: line,
        cands: [],
        wiTotal: 0,
      };
      continue;
    }
    if (!cur) continue;
    if (/^Total Votes Cast\b/iu.test(line)) {
      flush();
      continue;
    }
    if (
      /^(?:Vote For\b|TOTAL$|Contest Totals|Overvotes|Undervotes|Precincts Reporting|Report generated|Official Final Results|Election Summary|Summary Results Report|Page \d+|Johnson County|Sedgwick|2026 Primary|August 4|OFFICIAL RESULTS|Not Assigned|Write-In:)/iu.test(
        line,
      )
    ) {
      continue;
    }
    const wiMatch = KS_WRITE_IN_TOTAL_RE.exec(line);
    if (wiMatch?.[1]) {
      cur.wiTotal = Number(wiMatch[1].replaceAll(',', ''));
      continue;
    }
    const candMatch = KS_CANDIDATE_RE.exec(line);
    if (candMatch?.[1] && candMatch[2] && !/^\d+$/u.test(candMatch[1])) {
      cur.cands.push({
        name: words(candMatch[1]),
        votes: Number(candMatch[2].replaceAll(',', '')),
      });
    }
  }
  flush();

  if (contests === 0 || rows.length === 0) return invalid;
  rows.sort((a, b) =>
    byteOrder(
      `${a.party ?? ''}|${a.seat ?? ''}|${a.role ?? ''}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.party ?? ''}|${b.seat ?? ''}|${b.role ?? ''}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  const clean = cleanRows(rows);
  if (clean.rows.length === 0) return invalid;

  return {
    kind: 'ok',
    directory: spec.key,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, unread.length),
    refused: [],
    failed: [],
    unreadLines: unread,
  };
}

const OR_PCP_CONTEST_RE =
  /^Precinct Committee Person\s*-\s*(Democratic|Republican)\s*-\s*([^(]+?)\s*(?:\([A-Z]\)\s*)?\(Vote for\s+(\d{1,3})\)$/iu;
const OR_WRITE_IN_LINE_RE = /^Write-in\s+([\d,]+)\s+[\d.]+%$/iu;
const OR_CAND_LINE_RE = /^(.+?)\s+([\d,]+)\s+[\d.]+%$/u;
const OR_STATUTORY_MIN_VOTES = 3;

/** Parses Clackamas County, OR Official Accumulative Summary PDF lines (May 19, 2026 Primary). */
export function parseOrClackamasPcpLines(
  lines: readonly string[],
  pdfUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[2];
  const invalid = { kind: 'format', directory: key, url: pdfUrl } as const;
  if (!ksOrPartyBatch19Period(key, day)) return invalid;
  if (
    !lines.some((l) => /Clackamas County,\s+May 19, 2026 Primary Election/iu.test(l)) ||
    !lines.some((l) => /Official Results/iu.test(l))
  ) {
    return invalid;
  }

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  const unread: string[] = [];
  let contests = 0;

  type ActiveOr = {
    readonly party: 'democratic' | 'republican';
    readonly seat: string;
    readonly header: string;
    readonly magnitude: number;
    readonly cands: { readonly name: string; readonly votes: number }[];
    maxWriteIn: number;
  };
  let cur: ActiveOr | null = null;

  const flush = (): void => {
    const active = cur;
    if (!active) return;
    contests++;
    const eligible = active.cands
      .filter((c) => c.votes >= OR_STATUTORY_MIN_VOTES)
      .sort((a, b) => b.votes - a.votes || byteOrder(a.name, b.name));
    let cutoff = Math.min(active.magnitude, eligible.length);
    if (eligible.length > active.magnitude) {
      const boundary = eligible[active.magnitude - 1]?.votes;
      const next = eligible[active.magnitude]?.votes;
      if (boundary !== undefined && boundary === next) {
        cutoff = eligible.findIndex((c) => c.votes === boundary);
      }
    }
    const winners = eligible
      .slice(0, Math.max(0, cutoff))
      .filter((c) => c.votes > active.maxWriteIn);
    for (const w of winners) {
      const holder = cleanPerson(w.name);
      if (!holder) {
        unread.push(`${active.header} | ${w.name}`);
        continue;
      }
      const dedupeKey = `${active.party}|${active.seat.toLowerCase()}|${personId(holder)}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const partyLabel = active.party === 'democratic' ? 'Democratic' : 'Republican';
      const row = directoryRow({
        directory: key,
        unit: {
          state: 'OR',
          name: `Clackamas County ${partyLabel} Party`,
          kind: null,
          county: 'Clackamas County',
        },
        officeTitle: `${partyLabel} Precinct Committeeperson`,
        bodyName: `Clackamas County ${partyLabel} Central Committee`,
        seat: `Precinct ${active.seat}`,
        holder,
        party: active.party,
        selection: 'elected',
        termStart: '2026-06-23',
        termEnd: '2028-06-20',
        asOf: '2026-06-10',
        bodyPage: OR_CLACKAMAS_PAGE,
        sourceUrl: pdfUrl,
        quote: `${active.header}${SEP}${holder.full} (${String(w.votes)} votes)`,
        readOn: day,
      });
      if (rowCarriesContact(row)) {
        unread.push(`${active.header} | contact_stripped`);
        continue;
      }
      rows.push(row);
    }
    cur = null;
  };

  for (const line of lines) {
    const contestMatch = OR_PCP_CONTEST_RE.exec(line);
    if (contestMatch?.[1] && contestMatch[2] && contestMatch[3]) {
      flush();
      cur = {
        party: contestMatch[1].toLowerCase() === 'democratic' ? 'democratic' : 'republican',
        seat: words(contestMatch[2]),
        header: line,
        magnitude: Number(contestMatch[3]),
        cands: [],
        maxWriteIn: 0,
      };
      continue;
    }
    if (!cur) continue;
    if (/^Total\s+[\d,]+/iu.test(line)) {
      flush();
      continue;
    }
    const wiMatch = OR_WRITE_IN_LINE_RE.exec(line);
    if (wiMatch?.[1]) {
      const votes = Number(wiMatch[1].replaceAll(',', ''));
      if (votes > cur.maxWriteIn) cur.maxWriteIn = votes;
      continue;
    }
    const candMatch = OR_CAND_LINE_RE.exec(line);
    if (
      candMatch?.[1] &&
      candMatch[2] &&
      !/^(?:Choice|Overvotes|Undervotes|Total|Ballots Cast)/iu.test(candMatch[1])
    ) {
      cur.cands.push({
        name: words(candMatch[1]),
        votes: Number(candMatch[2].replaceAll(',', '')),
      });
    }
  }
  flush();

  if (contests === 0 || rows.length === 0) return invalid;
  rows.sort((a, b) =>
    byteOrder(
      `${a.party ?? ''}|${a.seat ?? ''}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.party ?? ''}|${b.seat ?? ''}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  const clean = cleanRows(rows);
  if (clean.rows.length === 0) return invalid;

  return {
    kind: 'ok',
    directory: key,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, unread.length),
    refused: [],
    failed: [],
    unreadLines: unread,
  };
}

async function fetchBytes(
  ctx: RunContext,
  url: string,
  state: string,
  maxBytes: number,
  directory: string,
): Promise<
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly read: DirectoryRead }
> {
  const file = await fetchBody(ctx, url, { class: 'adapter', maxBytes, state });
  if (file.kind !== 'ok') return { ok: false, read: readFailure(directory, file) };
  return { ok: true, bytes: file.bytes };
}

/** Fetches and parses Johnson County, KS Official Precinct Committee People PDF. */
export async function readKsJohnsonPrecinctCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[0];
  const landing = await fetchBytes(ctx, KS_JOHNSON_PAGE, 'KS', MAX_HTML_BYTES, key);
  if (!landing.ok) return landing.read;
  const pdfUrl = findKsJohnsonPdfUrl(new TextDecoder('utf-8').decode(landing.bytes));
  if (!pdfUrl) return { kind: 'format', directory: key, url: KS_JOHNSON_PAGE };
  const pdf = await fetchBytes(ctx, pdfUrl, 'KS', MAX_PDF_BYTES, key);
  if (!pdf.ok) return pdf.read;
  try {
    const pages = await pdfItems(pdf.bytes);
    return parseKsElectionwareLines(KS_JOHNSON_SPEC, pdfPagesToLines(pages), pdfUrl, ctx.today);
  } catch {
    return { kind: 'format', directory: key, url: pdfUrl };
  }
}

/** Fetches and parses Sedgwick County, KS Official Election Summary PDF. */
export async function readKsSedgwickPrecinctCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[1];
  const landing = await fetchBytes(ctx, KS_SEDGWICK_PAGE, 'KS', MAX_HTML_BYTES, key);
  if (!landing.ok) return landing.read;
  const pdfUrl = findKsSedgwickPdfUrl(new TextDecoder('utf-8').decode(landing.bytes));
  if (!pdfUrl) return { kind: 'format', directory: key, url: KS_SEDGWICK_PAGE };
  const pdf = await fetchBytes(ctx, pdfUrl, 'KS', MAX_PDF_BYTES, key);
  if (!pdf.ok) return pdf.read;
  try {
    const pages = await pdfItems(pdf.bytes);
    return parseKsElectionwareLines(KS_SEDGWICK_SPEC, pdfPagesToLines(pages), pdfUrl, ctx.today);
  } catch {
    return { kind: 'format', directory: key, url: pdfUrl };
  }
}

/** Fetches and parses Clackamas County, OR Official Accumulative Summary Signed PDF. */
export async function readOrClackamasPcp(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[2];
  const landing = await fetchBytes(ctx, OR_CLACKAMAS_PAGE, 'OR', MAX_HTML_BYTES, key);
  if (!landing.ok) return landing.read;
  const pdfUrl = findOrClackamasPdfUrl(new TextDecoder('utf-8').decode(landing.bytes));
  if (!pdfUrl) return { kind: 'format', directory: key, url: OR_CLACKAMAS_PAGE };
  const pdf = await fetchBytes(ctx, pdfUrl, 'OR', MAX_PDF_BYTES, key);
  if (!pdf.ok) return pdf.read;
  try {
    const pages = await pdfItems(pdf.bytes);
    return parseOrClackamasPcpLines(pdfPagesToLines(pages), pdfUrl, ctx.today);
  } catch {
    return { kind: 'format', directory: key, url: pdfUrl };
  }
}
