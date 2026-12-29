// The Office of Court Administration describes the Judicial Directory as
// current in April 2026. Never turn the publication month into a term date.
// https://www.txcourts.gov/judicial-directory.aspx
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { nameKey } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import { evaluateRosterTurnover } from '../../stages/local/roster-retention.ts';
import {
  acceptEdition,
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  isIsoDate,
  parseMonthDayYear,
  parseSlashDate,
  readFailure,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type HolderName,
} from './types.ts';
import { pdfItems, type PdfItem } from './va.ts';

export const TX_COURTS = 'tx-oca-county-officers';
export const txPersonnelUrl =
  'https://www.txcourts.gov/media/1462771/district-county-and-justice-court-judges-and-personnel-by-county.pdf';
const clerks = 'https://www.txcourts.gov/media/1462769/district-county-clerks.pdf';
const officials = 'https://www.sos.texas.gov/elections/election-officials-and-officeholders';
const REVIEWED_CLERKS_DIGEST = '2d2e19573aa1c55065315743053f4c54ba53e7fe8efca8f71bbb33dfe4fef449';
/** Baseline OCA publication month; older PDF editions are refused. */
export const TX_COURT_BASELINE_DATE = '2026-04-01';
/** Constitutional county judge, county clerk, and district clerk 2023-2026 term end. */
export const TX_COURT_TERM_END = '2026-12-31';

const TX_MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
] as const;

/** Extracts a printed publication/edition date from Texas OCA PDF pages when present. */
export function extractTxEditionDate(pages: readonly Page[]): string | null {
  for (const page of pages) {
    for (const item of page) {
      const iso = /\b(20\d{2}-\d{2}-\d{2})\b/u.exec(item.str)?.[1];
      if (iso && isIsoDate(iso)) return iso;
      const mdy =
        /\b((?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s*20\d{2})\b/iu.exec(
          item.str,
        )?.[1];
      if (mdy) {
        const parsed = parseMonthDayYear(mdy);
        if (parsed) return parsed;
      }
      const slash = /\b(\d{1,2}\/\d{1,2}\/20\d{2})\b/u.exec(item.str)?.[1];
      if (slash) {
        const parsed = parseSlashDate(slash);
        if (parsed) return parsed;
      }
      const my =
        /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(20\d{2})\b/iu.exec(
          item.str,
        );
      if (my?.[1] && my[2]) {
        const monthIdx = TX_MONTHS.indexOf(my[1].toLowerCase() as (typeof TX_MONTHS)[number]);
        if (monthIdx >= 0) {
          return `${my[2]}-${String(monthIdx + 1).padStart(2, '0')}-01`;
        }
      }
    }
  }
  return null;
}

export function txCourtPeriod(day: string) {
  return day >= '2026-12-20';
}
/**
 * Per-row active term window plus the 60-day post-term-end hold window for undated listings.
 * Newly observed, result-confirmed, or refreshed-list rows remain active past day 60.
 */
export function txCourtHoldPeriod(
  day: string,
  holdDays = 60,
  row?: {
    readonly firstSeenOn?: string | null;
    readonly readOn?: string | null;
    readonly confirmedByResult?: boolean;
    readonly contradictedByResult?: boolean;
    readonly listRefreshedAfterTermEnd?: boolean;
  },
): boolean {
  if (!txCourtPeriod(day)) return false;
  return (
    evaluateRosterTurnover({
      termEnd: TX_COURT_TERM_END,
      today: day,
      holdDays,
      ...(row !== undefined ? row : {}),
    }).status !== 'expired'
  );
}
export function txDistrictCourtPeriod(day: string) {
  return day >= '2026-12-20' && day < '2028-11-07';
}
export function txStatutoryCourtPeriod(day: string) {
  return day >= '2026-12-20' && day < '2028-11-07';
}
export type Role = 'County Judge' | 'County Clerk' | 'District Clerk';
type Page = readonly PdfItem[];
type RecordLine = { county: string; role: Role; holder: HolderName | null; url: string };
export function txCourtName(value: string) {
  if (
    /\b(?:office|court|county|clerk|judge|pending|unknown|unfilled|vacant|vacancy|acting|interim|temporary|appointed|deputy|former|retired|elect|deceased|resigned|none|tbd|address|street|building|district)\b/iu.test(
      value,
    )
  )
    return null;
  if (value.includes(',') && !/^[^,]+, (?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(value)) return null;
  const h = holderName(value);
  return h?.first && h.last && h.full === value ? h : null;
}

/**
 * Normalized surname key for matching Texas judges across the live register and certified
 * canvass (where returning judges may appear with nicknames or middle-name variations).
 */
export function txSurnameKey(value: string): string | null {
  const cleaned = words(value)
    .replaceAll('’', "'")
    .replace(/["“”][^"“”]+["“”]/gu, ' ')
    .replace(/\([^)]+\)/gu, ' ');
  const parsed = holderName(words(cleaned));
  const last = parsed?.last ?? null;
  if (!last) return null;
  const normalized = last
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[^a-z]/giu, '')
    .toLowerCase();
  return normalized || null;
}
function normal(s: string) {
  return words(s)
    .replaceAll('’', "'")
    .replace(/,?\s+(jr|sr|ii|iii|iv|v)\.?$/iu, ' $1')
    .toLowerCase();
}
function equal(a: HolderName | null, b: HolderName | null) {
  return a !== null && b !== null && normal(a.full) === normal(b.full);
}
export function txCourtQuote(county: string, role: string, name: string) {
  return [county, role, name].join(' … ');
}
const stateLabels = {
  'County Judge': 'County judge',
  'County Clerk': 'County clerk',
  'Tax Assessor-Collector': 'Tax assessor-collector',
} as const;
type ElectedRole = keyof typeof stateLabels;
export function txElectedPage(role: ElectedRole, page: number) {
  return officials + '?role=' + encodeURIComponent(stateLabels[role]) + '&page=' + String(page);
}
export function txElected<R extends ElectedRole>(html: string, role: R, page: number) {
  const $ = load(html),
    nodes = $('.election-official-page > .card');
  const badge = stateLabels[role];
  if (
    words($('h1').text()) !== 'Election Officials, Voter Registrars, and Office Holders' ||
    // The site changes the letter case of its role labels: compare without case.
    !$('select option')
      .toArray()
      .some((o) => words($(o).text()).toLowerCase() === badge.toLowerCase() + ' (254)') ||
    nodes.length !== (page === 5 ? 4 : 50)
  )
    return null;
  const result: Array<Omit<RecordLine, 'role'> & { role: R }> = [];
  for (const el of nodes.toArray()) {
    const card = $(el),
      county = words(card.children('h3.official-county').text());
    const label = words(card.find('.ctop .badge').text());
    if (!/^[A-Za-z .'-]+ County$/u.test(county) || label.toLowerCase() !== badge.toLowerCase())
      return null;
    const title = words(card.children('.official-title').text()),
      field = card.children('.official-name');
    result.push({
      county,
      role,
      holder: title === role && field.length === 1 ? txCourtName(words(field.text())) : null,
      url: txElectedPage(role, page),
    });
  }
  return result;
}

// The leading name is the judge of the listed court. Never read law
// courts or numbered District Courts as the constitutional County Court.
export function txPersonnel(pages: readonly Page[], includeCourt?: (title: string) => boolean) {
  const courts: { county: string; seat: string; holder: HolderName | null }[] = [];
  let previous: string | null = null;
  const result: RecordLine[] = [];
  const counties = new Set<string>();
  for (const [index, p] of pages.entries()) {
    let county: string | null = null;
    // A second page of a county repeats its name above the section heading.
    // Only accept this continuation if the printed header agrees explicitly.
    const top = p.filter((t) => t.y === 732 && t.x > 190 && t.x < 350);
    const continued: string | null = top.length === 1 && top[0]?.str === previous ? previous : null;
    for (const i of [...p].sort((a, b) => b.y - a.y)) {
      if (i.str.startsWith('County Seat:')) {
        const names = p.filter((n) => n.x > 190 && n.x < 350 && Math.abs(n.y - i.y - 22) <= 6);
        const name = names[0]?.str;
        if (names.length !== 1 || !name || !/^[A-Za-z .'-]+$/u.test(name)) return null;
        county = name + ' County';
        previous = name;
        counties.add(county);
        continue;
      }
      if (i.x !== 35) continue;
      const court = includeCourt?.(i.str);
      const currentCounty = county ?? (continued !== null ? continued + ' County' : null);
      if (
        !court &&
        (!currentCounty || !['County Court', 'County Clerk', 'District Clerk'].includes(i.str))
      )
        continue;
      const values = p.filter(
        (n) =>
          Math.abs(n.y - i.y) <= 2 &&
          n.x >= 176 &&
          n.x < 290 &&
          !n.str.startsWith('.') &&
          n.str !== '*' &&
          n.str !== '^',
      );
      const text = values[0];
      const holder = text?.x === 184 && values.length === 1 ? txCourtName(text.str) : null;
      if (court) {
        const location = county?.slice(0, -7) ?? continued;
        if (location) courts.push({ county: location, seat: i.str, holder });
        continue;
      }
      if (!currentCounty) continue;
      const role =
        i.str === 'County Court'
          ? 'County Judge'
          : i.str === 'District Clerk'
            ? 'District Clerk'
            : 'County Clerk';
      result.push({
        county: currentCounty,
        role,
        holder,
        url: txPersonnelUrl + '#page=' + String(index + 1),
      });
    }
  }
  return { result, counties, courts };
}

// Alphabetical companion listing, two columns per page. In this edition
// 'Dist Clk' and 'Co Clk' can name the same person. Keep both slots empty then.
export function txClerkNames(pages: readonly Page[]) {
  const result: RecordLine[] = [];
  for (const [index, p] of pages.entries())
    for (const left of [54, 342]) {
      for (const tag of p.filter((i) => i.x === left + 102)) {
        const m = /^(Dist Clk|Co Clk), ([A-Za-z .'-]+)$/u.exec(tag.str);
        if (!m?.[2]) continue;
        const names = p.filter((t) => t.x === left && Math.abs(t.y - tag.y) <= 1);
        const parts = /^([^,]+), ([^,]+)(?:, (Jr\.?|Sr\.?|II|III|IV|V))?$/iu.exec(
          names[0]?.str ?? '',
        );
        const holder =
          names.length === 1 && parts?.[1] && parts[2]
            ? txCourtName(parts[2] + ' ' + parts[1] + (parts[3] ? ', ' + parts[3] : ''))
            : null;
        result.push({
          county: m[2] + ' County',
          role: m[1] === 'Dist Clk' ? 'District Clerk' : 'County Clerk',
          holder,
          url: clerks + '#page=' + String(index + 1),
        });
      }
    }
  return result;
}

function indexByCounty(records: readonly RecordLine[]) {
  const index = new Map<string, RecordLine | null>();
  for (const r of records) {
    const id = r.county + '|' + r.role;
    index.set(id, index.has(id) ? null : r);
  }
  return index;
}
export function txConfirmed(
  countyRows: readonly RecordLine[],
  clerkRows: readonly RecordLine[],
  live: readonly RecordLine[],
  day: string,
) {
  const result: DirectoryRow[] = [];
  const book = indexByCounty(countyRows),
    alpha = indexByCounty(clerkRows),
    current = indexByCounty(live);
  for (const [id, entry] of book) {
    if (!entry?.holder) continue;
    const { county, role, holder } = entry;
    const sos = current.get(
      county + '|' + (role === 'County Judge' ? 'County Judge' : 'County Clerk'),
    );
    if (!sos?.holder) continue;
    if (role !== 'County Judge') {
      const district = book.get(county + '|District Clerk')?.holder;
      const clerk = book.get(county + '|County Clerk')?.holder;
      if (
        !district ||
        !clerk ||
        nameKey(district.first, district.last) === nameKey(clerk.first, clerk.last) ||
        !equal(sos.holder, clerk) ||
        !equal(alpha.get(id)?.holder ?? null, holder)
      )
        continue;
    }
    const source = role === 'District Clerk' ? entry : sos;
    if (!source.holder || !equal(source.holder, holder)) continue;
    result.push(
      directoryRow({
        directory: TX_COURTS,
        unit: { state: 'TX', name: county, kind: 'county', county: null },
        officeTitle: role,
        holder: source.holder,
        readOn: day,
        sourceUrl: source.url,
        quote: txCourtQuote(county, role, source.holder.full),
      }),
    );
  }
  return result;
}

type Download = { kind: 'body'; bytes: Buffer } | DirectoryRead;
export async function txCourtFile(
  ctx: RunContext,
  url: string,
  directory = TX_COURTS,
  digest?: string,
): Promise<Download> {
  const chunks: Uint8Array[] = [];
  const r = await ctx.fetcher.stream(
    {
      url,
      state: 'TX',
      class: 'adapter',
      maxBytes: 2_000_000,
      transientStream: true,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const b of body) {
        if (!(b instanceof Uint8Array)) return 'abort';
        chunks.push(b);
      }
      return 'done';
    },
  );
  if (r.kind !== 'streamed') return readFailure(directory, failureOf(url, r));
  if (r.status !== 200 || r.aborted || r.finalUrl !== url)
    return { kind: 'fetch_error', directory, url };
  const bytes = Buffer.concat(chunks);
  const actual = createHash('sha256').update(bytes).digest('hex');
  if (url === clerks && actual !== REVIEWED_CLERKS_DIGEST) {
    ctx.log.info('local.tx_courts_clerks_edition_changed', { directory, digest: actual });
  }
  if (digest && actual !== digest) return { kind: 'format', directory, url };
  return { kind: 'body', bytes };
}

export function txCitation(title: string, url: string) {
  if (title === 'District Clerk')
    return (
      url.startsWith(txPersonnelUrl) &&
      /^#page=[1-9]\d{0,3}$/u.test(url.slice(txPersonnelUrl.length))
    );
  if (title !== 'County Judge' && title !== 'County Clerk') return false;
  return Array.from({ length: 6 }, (_, n) => txElectedPage(title, n)).includes(url);
}
export async function readTexasCountyCourts(
  ctx: RunContext,
  parsePdf: (bytes: Uint8Array) => Promise<Page[]> = pdfItems,
): Promise<DirectoryRead> {
  const directory = TX_COURTS;
  if (!txCourtPeriod(ctx.today)) return { kind: 'not_found', directory, url: txPersonnelUrl };
  const a = await txCourtFile(ctx, txPersonnelUrl);
  if (a.kind !== 'body') return a;
  let personnelPages: Page[];
  try {
    personnelPages = await parsePdf(a.bytes);
  } catch {
    return { kind: 'format', directory, url: txPersonnelUrl };
  }
  const personnelDate = extractTxEditionDate(personnelPages);
  const data = txPersonnel(personnelPages);
  if (!data) return { kind: 'format', directory, url: txPersonnelUrl };
  const personnelCheck = acceptEdition({
    today: ctx.today,
    editionDate: personnelDate,
    minEditionDate: TX_COURT_BASELINE_DATE,
    units: data.counties,
    expectedUnitCount: 254,
  });
  if (!personnelCheck.ok) return { kind: 'format', directory, url: txPersonnelUrl };
  const b = await txCourtFile(ctx, clerks);
  if (b.kind !== 'body') return b;
  let clerkPages: Page[];
  try {
    clerkPages = await parsePdf(b.bytes);
  } catch {
    return { kind: 'format', directory, url: clerks };
  }
  const clerksDate = extractTxEditionDate(clerkPages);
  const names = txClerkNames(clerkPages);
  const clerksCheck = acceptEdition({
    today: ctx.today,
    editionDate: clerksDate,
    minEditionDate: TX_COURT_BASELINE_DATE,
    rowCount: names.length,
    expectedRowCount: 508,
    maxRowDeltaRatio: 0.1,
  });
  if (!clerksCheck.ok || names.length > 508) return { kind: 'format', directory, url: clerks };
  const live: RecordLine[] = [];
  for (const role of ['County Judge', 'County Clerk'] as const) {
    const seen = new Set<string>();
    for (let page = 0; page < 6; page++) {
      const url = txElectedPage(role, page);
      const res = await txCourtFile(ctx, url);
      if (res.kind !== 'body') return res;
      const records = txElected(res.bytes.toString('utf8'), role, page);
      if (!records) return { kind: 'format', directory, url };
      for (const record of records) {
        if (seen.has(record.county)) return { kind: 'format', directory, url };
        seen.add(record.county);
        live.push(record);
      }
    }
  }
  const { rows, droppedContact } = cleanRows(txConfirmed(data.result, names, live, ctx.today));
  const editionCheck = acceptEdition({
    today: ctx.today,
    editionDate: clerksDate ?? personnelDate,
    minEditionDate: TX_COURT_BASELINE_DATE,
    rows,
    minRowCount: 1,
    knownOfficeTitles: new Set(['County Judge', 'County Clerk', 'District Clerk']),
  });
  if (!editionCheck.ok) return { kind: 'format', directory, url: txPersonnelUrl };
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 14, droppedContact, 762 - rows.length),
    unreadLines: [],
    failed: [],
    refused: [],
  };
}
