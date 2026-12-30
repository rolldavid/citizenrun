// Official 2026 precinct committee representative rosters for five Montana counties
// (MCA 13-38-201(1), (4)(b); 2026-2028 two-year term from June 2, 2026 primary):
// 1. Flathead County — Final 2026 Precinct Committee Candidate List PDF (sole filers
//    elected by acclamation under MCA 13-38-201(4)(b); streamed transiently in memory,
//    never cached, and drops all mailing address, city, state, ZIP, email, phone, and
//    website columns at parse time before constructing any string or row).
// 2. Cascade County — Signed March 16, 2026 Democratic & Republican Primary Election
//    Cancelation Notices declaring sole filers elected by affirmation/acclamation.
// 3. Ravalli County — Official June 2, 2026 Federal Primary Summary Results Report PDF
//    (contested Republican precinct committee winners strictly outvoting ties/write-ins).
// 4. Fergus County — Official Republican & Democratic Elected Precinct Committee PDFs.
// 5. Carbon County — Official 2026 Precinct Committee Candidate WordPress REST posts
//    (sole non-withdrawn filers elected by acclamation under MCA 13-38-201(4)(b)).
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  PARTY_SEP,
  cleanPartyHolder,
  finalizePartyRead,
  partyPersonId,
  pdfPagesToLines,
  pickDeterministicWinners,
  streamDocumentBytes,
  validIsoDay,
} from './ess-party-shared.ts';
import type { CandidateTally } from './ess-party-shared.ts';
import { directoryRow, rowCarriesContact, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export const SOURCE_IDS = [
  'mt-flathead-precinct-committee',
  'mt-cascade-precinct-committee',
  'mt-ravalli-precinct-committee',
  'mt-fergus-precinct-committee',
  'mt-carbon-precinct-committee',
] as const;

const FLATHEAD_URL =
  'https://flatheadcounty.gov/download_file/view/aca75d39-484a-448a-88ac-98f82d29b1a0/1951';
const CASCADE_DEM_URL = 'https://cascadecountymt.gov/DocumentCenter/View/7773';
const CASCADE_REP_URL = 'https://cascadecountymt.gov/DocumentCenter/View/7774';
const RAVALLI_URL = 'https://ravallicounty.gov/DocumentCenter/View/10946/';
const FERGUS_REP_URL = 'https://fergusmt.gov/images/elections/26.RepsElectionPeople.pdf';
const FERGUS_DEM_URL = 'https://fergusmt.gov/images/elections/26.DemsElectionPeople.pdf';
const CARBON_WP_URL = 'https://carbonmt.gov/wp-json/wp/v2/posts?search=precinct&per_page=100';

const MT_FIELDS = [
  'officeTitle',
  'bodyName',
  'seat',
  'holder',
  'party',
  'selection',
  'termStart',
  'termEnd',
  'asOf',
  'bodyPage',
] as const;

export const MT_FLATHEAD_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MT',
  name: 'Flathead County 2026 Precinct Committee Sole Filers (Elected by Acclamation)',
  publisher: 'Flathead County Election Department',
  url: FLATHEAD_URL,
  hosts: ['flatheadcounty.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...MT_FIELDS],
  notes:
    'Official Flathead County 2026 Precinct Committee People candidate list PDF streamed transiently in memory (never cached). Emits only sole filers elected by acclamation under MCA 13-38-201(4)(b), holds contested seats open, and drops all mailing address, email, phone, and website columns at parse time.',
};

export const MT_CASCADE_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'MT',
  name: 'Cascade County 2026 Precinct Committee Cancelation Notices (Elected by Acclamation)',
  publisher: 'Cascade County Elections Department',
  url: CASCADE_DEM_URL,
  hosts: ['cascadecountymt.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...MT_FIELDS],
  notes:
    'Official Cascade County March 16, 2026 Democratic and Republican Primary Election Cancelation Notices declaring uncontested precinct committee filers elected by acclamation under MCA 13-38-201(4). Zero personal contact fields.',
};

export const MT_RAVALLI_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'MT',
  name: 'Ravalli County Official June 2, 2026 Primary Precinct Committee Winners',
  publisher: 'Ravalli County Clerk and Recorder',
  url: RAVALLI_URL,
  hosts: ['ravallicounty.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...MT_FIELDS],
  notes:
    'Official Ravalli County June 2, 2026 Federal Primary Election Summary Results Report PDF (OFFICIAL RESULTS). Emits deterministic contested precinct committee winners strictly outvoting cutoff ties and write-ins; zero personal contact fields.',
};

export const MT_FERGUS_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[3],
  state: 'MT',
  name: 'Fergus County 2026 Elected Precinct Committee Representatives',
  publisher: 'Fergus County Clerk and Recorder',
  url: FERGUS_REP_URL,
  hosts: ['fergusmt.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...MT_FIELDS],
  notes:
    'Official Fergus County Republican and Democratic 2026 Elected Precinct Committee Representative rosters. Reads precinct, Committeeman, and Committeewoman columns by x-coordinate; zero personal contact fields.',
};

export const MT_CARBON_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[4],
  state: 'MT',
  name: 'Carbon County 2026 Precinct Committee Sole Filers (Elected by Acclamation)',
  publisher: 'Carbon County Elections Office',
  url: CARBON_WP_URL,
  hosts: ['carbonmt.gov'],
  form: 'json',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...MT_FIELDS],
  notes:
    'Official Carbon County 2026 Precinct Committee candidate posts via WordPress REST API. Excludes withdrawn candidates and contested races, seating only sole active filers elected by acclamation under MCA 13-38-201(4)(b); zero personal contact fields.',
};

export const MT_PRECINCT_COMMITTEE_SOURCES: readonly DirectorySource[] = [
  MT_FLATHEAD_PRECINCT_COMMITTEE,
  MT_CASCADE_PRECINCT_COMMITTEE,
  MT_RAVALLI_PRECINCT_COMMITTEE,
  MT_FERGUS_PRECINCT_COMMITTEE,
  MT_CARBON_PRECINCT_COMMITTEE,
] as const;

type PartyCode = 'democratic' | 'republican';
type SexRole = 'male' | 'female';

// MCA 13-38-202(4): two-year term from the June 2, 2026 primary election.
export function mtPrecinctCommitteePeriod(day: string): boolean {
  return validIsoDay(day) && day >= '2026-06-02' && day < '2028-07-01';
}

/**
 * Normalizes Montana precinct identifiers cleanly across county exports
 * (e.g. `01` -> `Precinct 1`, `19A` -> `Precinct 19A`, `Precinct 02` -> `Precinct 2`).
 */
export function normalizeMtPrecinctSeat(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/^(?:precinct|pct\.?)\s+/iu, '')
    .toUpperCase();
  if (!cleaned || !/^[A-Z0-9][A-Z0-9 -]{0,20}$/u.test(cleaned)) return null;
  const normalized = /^\d+$/u.test(cleaned) ? cleaned.replace(/^0+(?=\d)/u, '') : cleaned;
  return `Precinct ${normalized}`;
}

function mtOfficeTitle(role: SexRole): string {
  return role === 'male'
    ? 'Precinct Committee Representative (Male)'
    : 'Precinct Committee Representative (Female)';
}

function buildMtRow(input: {
  readonly directory: (typeof SOURCE_IDS)[number];
  readonly county: string;
  readonly party: PartyCode;
  readonly role: SexRole;
  readonly seat: string;
  readonly holder: HolderName;
  readonly sourceUrl: string;
  readonly bodyPage: string;
  readonly publisher: string;
  readonly quoteDetail: string;
  readonly asOf: string;
  readonly day: string;
}): DirectoryRow | null {
  const partyLabel = input.party === 'democratic' ? 'Democratic' : 'Republican';
  const row = directoryRow({
    directory: input.directory,
    unit: {
      state: 'MT',
      kind: null,
      name: `${input.county} County ${partyLabel} Party`,
      county: `${input.county} County`,
    },
    officeTitle: mtOfficeTitle(input.role),
    bodyName: `${input.county} County ${partyLabel} Central Committee`,
    seat: input.seat,
    holder: input.holder,
    party: input.party,
    selection: 'elected',
    termStart: '2026-06-02',
    termEnd: '2028-06-06',
    bodyPage: input.bodyPage,
    sourceUrl: input.sourceUrl,
    quote: [input.publisher, input.quoteDetail, input.holder.full].join(PARTY_SEP),
    readOn: input.day,
    asOf: input.asOf,
  });
  return rowCarriesContact(row) ? null : row;
}

function dedupeMtWinners<T extends { readonly party: PartyCode; readonly holder: HolderName }>(
  items: readonly T[],
): readonly T[] {
  const seen = new Set<string>();
  const dups = new Set<string>();
  for (const item of items) {
    const k = `${item.party}|${partyPersonId(item.holder)}`;
    if (seen.has(k)) dups.add(k);
    seen.add(k);
  }
  return items.filter((item) => !dups.has(`${item.party}|${partyPersonId(item.holder)}`));
}

function sortMtRows(rows: readonly DirectoryRow[]): DirectoryRow[] {
  return [...rows].sort((a, b) => {
    const ka = `${a.unit.name}|${a.seat ?? ''}|${a.officeTitle ?? ''}|${a.holder?.full ?? ''}`;
    const kb = `${b.unit.name}|${b.seat ?? ''}|${b.officeTitle ?? ''}|${b.holder?.full ?? ''}`;
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
}

async function fetchTransientPdfPages(
  ctx: RunContext,
  directory: (typeof SOURCE_IDS)[number],
  url: string,
  readItems: PdfItemsReader,
): Promise<{ readonly ok: true; readonly pages: readonly (readonly PdfItem[])[] } | DirectoryRead> {
  const streamed = await streamDocumentBytes(ctx, directory, 'MT', url);
  if (!streamed.ok) return streamed.read;
  if (Buffer.from(streamed.bytes.slice(0, 5)).toString('ascii') !== '%PDF-') {
    return { kind: 'format', directory, url };
  }
  try {
    const pages = await readItems(streamed.bytes);
    if (!pages.length) return { kind: 'format', directory, url };
    return { ok: true, pages };
  } catch {
    return { kind: 'format', directory, url };
  }
}

// --- 1. Flathead County, MT (sole filers only; drops all contact PII at parse time) ---

const FLATHEAD_POS_RE =
  /^(Republican|Democrat(?:ic)?)\s+Precinct\s+([A-Za-z0-9-]+)\s*-\s*Committee(man|woman)$/iu;

export function parseFlatheadMtPages(
  pages: readonly (readonly PdfItem[])[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!mtPrecinctCommitteePeriod(day) || !pages.length) return invalid;

  const firstPageSafe = (pages[0] ?? [])
    .filter((it) => it.x < 460 || it.y >= 680)
    .map((it) => words(it.str))
    .join(' ');
  if (
    !/2026\s+Flathead\s+County\s+Precinct\s+Committee\s+People/iu.test(firstPageSafe) ||
    !/2026\s+Precinct\s+Committee\s+People\s+Positions/iu.test(firstPageSafe)
  ) {
    return invalid;
  }

  type SeatBucket = {
    readonly party: PartyCode;
    readonly role: SexRole;
    readonly seat: string;
    readonly rawPosition: string;
    readonly filers: HolderName[];
  };

  const buckets = new Map<string, SeatBucket>();

  for (const page of pages) {
    // Dynamically read First Name / Last Name / Mailing Address column boundaries if printed on page.
    let firstMinX = 270;
    let lastMinX = 365;
    let piiMinX = 460;
    for (const it of page) {
      const label = words(it.str);
      if (/^First Name$/iu.test(label)) firstMinX = Math.min(firstMinX, it.x - 20);
      else if (/^Last Name$/iu.test(label)) lastMinX = Math.min(lastMinX, it.x - 20);
      else if (/^Mailing Address$/iu.test(label)) piiMinX = Math.min(piiMinX, it.x - 15);
    }

    const posItems: {
      readonly y: number;
      readonly party: PartyCode;
      readonly role: SexRole;
      readonly seat: string;
      readonly rawPosition: string;
    }[] = [];
    const firstItems: PdfItem[] = [];
    const lastItems: PdfItem[] = [];

    // Drop every item at x >= piiMinX (Mailing Address, City, State, Zip, Email, Phone, Website).
    for (const it of page) {
      if (it.x >= piiMinX) continue;
      const text = words(it.str);
      if (!text) continue;
      if (it.x < firstMinX - 15) {
        const m = FLATHEAD_POS_RE.exec(text);
        if (m?.[1] && m[2] && m[3]) {
          const seat = normalizeMtPrecinctSeat(m[2]);
          if (seat) {
            posItems.push({
              y: it.y,
              party: m[1].toLowerCase().startsWith('dem') ? 'democratic' : 'republican',
              role: m[3].toLowerCase() === 'woman' ? 'female' : 'male',
              seat,
              rawPosition: text,
            });
          }
        }
      } else if (it.x >= firstMinX && it.x < lastMinX) {
        if (!/^First Name$/iu.test(text)) firstItems.push(it);
      } else if (it.x >= lastMinX && it.x < piiMinX) {
        if (!/^Last Name$/iu.test(text)) lastItems.push(it);
      }
    }

    const usedLast = new Set<number>();
    for (const first of firstItems) {
      let bestLastIdx = -1;
      let bestLastDy = 5;
      for (let i = 0; i < lastItems.length; i++) {
        if (usedLast.has(i)) continue;
        const dy = Math.abs((lastItems[i]?.y ?? 0) - first.y);
        if (dy < bestLastDy) {
          bestLastDy = dy;
          bestLastIdx = i;
        }
      }
      if (bestLastIdx === -1) continue;
      usedLast.add(bestLastIdx);
      const last = lastItems[bestLastIdx];
      if (!last) continue;

      const holder = cleanPartyHolder(`${words(first.str)} ${words(last.str)}`);
      if (!holder) continue;

      let bestPos: (typeof posItems)[number] | null = null;
      let bestPosDy = 30;
      for (const pos of posItems) {
        const dy = Math.abs(first.y - pos.y);
        if (dy < bestPosDy) {
          bestPosDy = dy;
          bestPos = pos;
        }
      }
      if (!bestPos) continue;

      const seatKey = `${bestPos.party}|${bestPos.seat}|${bestPos.role}`;
      let bucket = buckets.get(seatKey);
      if (!bucket) {
        bucket = {
          party: bestPos.party,
          role: bestPos.role,
          seat: bestPos.seat,
          rawPosition: bestPos.rawPosition,
          filers: [],
        };
        buckets.set(seatKey, bucket);
      }
      bucket.filers.push(holder);
    }
  }

  let contested = 0;
  const soleFilers: {
    readonly party: PartyCode;
    readonly role: SexRole;
    readonly seat: string;
    readonly rawPosition: string;
    readonly holder: HolderName;
  }[] = [];

  for (const bucket of buckets.values()) {
    if (bucket.filers.length !== 1 || !bucket.filers[0]) {
      if (bucket.filers.length > 1) contested++;
      continue;
    }
    soleFilers.push({
      party: bucket.party,
      role: bucket.role,
      seat: bucket.seat,
      rawPosition: bucket.rawPosition,
      holder: bucket.filers[0],
    });
  }

  const rows: DirectoryRow[] = [];
  for (const item of dedupeMtWinners(soleFilers)) {
    const row = buildMtRow({
      directory: key,
      county: 'Flathead',
      party: item.party,
      role: item.role,
      seat: item.seat,
      holder: item.holder,
      sourceUrl,
      bodyPage: sourceUrl,
      publisher: 'Flathead County Election Department',
      quoteDetail: `${item.rawPosition} (sole filer, elected by acclamation)`,
      asOf: '2026-06-02',
      day,
    });
    if (row) rows.push(row);
  }
  return finalizePartyRead(key, sourceUrl, sortMtRows(rows), contested);
}

export async function readMtFlatheadPrecinctCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const fetched = await fetchTransientPdfPages(
    ctx,
    SOURCE_IDS[0],
    FLATHEAD_URL,
    deps.pdfItems ?? pdfItems,
  );
  if (!('ok' in fetched)) return fetched;
  return parseFlatheadMtPages(fetched.pages, FLATHEAD_URL, ctx.today);
}

// --- 2. Cascade County, MT (Primary Election Cancelation Notices — Democratic & Republican) ---

export function parseCascadeMtNoticePages(
  pages: readonly (readonly PdfItem[])[],
  party: PartyCode,
  sourceUrl: string,
  day: string,
): readonly DirectoryRow[] | null {
  if (!mtPrecinctCommitteePeriod(day) || !pages.length) return null;
  const allText = pdfPagesToLines(pages).join(' ');
  const partyCheck =
    party === 'democratic' ? /Cascade County Democrats/iu : /Cascade County Republican/iu;
  if (
    !/Primary Election Cancelation Notice/iu.test(allText) ||
    !/13-38-201/u.test(allText) ||
    !partyCheck.test(allText)
  ) {
    return null;
  }

  const partyLabel = party === 'democratic' ? 'Democratic' : 'Republican';
  const winners: {
    readonly party: PartyCode;
    readonly role: SexRole;
    readonly seat: string;
    readonly holder: HolderName;
  }[] = [];

  for (const page of pages) {
    const rowBuckets: { y: number; items: PdfItem[] }[] = [];
    for (const item of page) {
      let bucket = rowBuckets.find((r) => Math.abs(r.y - item.y) <= 3);
      if (!bucket) {
        bucket = { y: item.y, items: [] };
        rowBuckets.push(bucket);
      }
      bucket.items.push(item);
    }
    rowBuckets.sort((a, b) => b.y - a.y);

    let manX: number | null = null;
    let womanX: number | null = null;
    let inTable = false;

    for (const row of rowBuckets) {
      row.items.sort((a, b) => a.x - b.x);
      const joined = words(row.items.map((i) => i.str).join(' '));
      if (!inTable) {
        const manItem = row.items.find((i) => /^Committeeman$/iu.test(words(i.str)));
        const womanItem = row.items.find((i) => /^Committeewoman$/iu.test(words(i.str)));
        if (manItem && womanItem && womanItem.x > manItem.x) {
          manX = manItem.x;
          womanX = womanItem.x;
          inTable = true;
        }
        continue;
      }
      if (/^(?:Additionally,|In accordance with|I, Terry Thompson|Sincerely,)/iu.test(joined)) {
        break;
      }
      if (manX === null || womanX === null) continue;
      const manColX = manX;
      const womanColX = womanX;

      const pctText = words(
        row.items
          .filter((i) => i.x < manColX - 10)
          .map((i) => i.str)
          .join(' '),
      );
      if (!/^\d+[A-Z]?$/u.test(pctText)) continue;
      const seat = normalizeMtPrecinctSeat(pctText);
      if (!seat) continue;

      const manText = words(
        row.items
          .filter((i) => i.x >= manColX - 10 && i.x < womanColX - 10)
          .map((i) => i.str)
          .join(' '),
      );
      const womanText = words(
        row.items
          .filter((i) => i.x >= womanColX - 10)
          .map((i) => i.str)
          .join(' '),
      );

      if (manText) {
        const holder = cleanPartyHolder(manText);
        if (holder) winners.push({ party, role: 'male', seat, holder });
      }
      if (womanText) {
        const holder = cleanPartyHolder(womanText);
        if (holder) winners.push({ party, role: 'female', seat, holder });
      }
    }
  }

  const rows: DirectoryRow[] = [];
  for (const w of dedupeMtWinners(winners)) {
    const row = buildMtRow({
      directory: SOURCE_IDS[1],
      county: 'Cascade',
      party: w.party,
      role: w.role,
      seat: w.seat,
      holder: w.holder,
      sourceUrl,
      bodyPage: sourceUrl,
      publisher: 'Cascade County Elections Department',
      quoteDetail: `Primary Election Cancelation Notice (${partyLabel}, ${w.seat}, ${w.role === 'male' ? 'Committeeman' : 'Committeewoman'})`,
      asOf: '2026-03-16',
      day,
    });
    if (row) rows.push(row);
  }
  return rows;
}

export async function readMtCascadePrecinctCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const key = SOURCE_IDS[1];
  const reader = deps.pdfItems ?? pdfItems;
  const dem = await fetchTransientPdfPages(ctx, key, CASCADE_DEM_URL, reader);
  if (!('ok' in dem)) return dem;
  const rep = await fetchTransientPdfPages(ctx, key, CASCADE_REP_URL, reader);
  if (!('ok' in rep)) return rep;

  const demRows = parseCascadeMtNoticePages(dem.pages, 'democratic', CASCADE_DEM_URL, ctx.today);
  const repRows = parseCascadeMtNoticePages(rep.pages, 'republican', CASCADE_REP_URL, ctx.today);
  if (!demRows || !repRows) return { kind: 'format', directory: key, url: CASCADE_DEM_URL };

  return finalizePartyRead(key, CASCADE_DEM_URL, sortMtRows([...demRows, ...repRows]), 0);
}

// --- 3. Ravalli County, MT (Official June 2, 2026 Primary Summary Results Report PDF) ---

const RAVALLI_CONTEST_RE =
  /^(REP|DEM)\s+FOR\s+PRECINCT\s+COMMITTEE(MAN|WOMAN)\s+PRECINCT\s+(\d+[A-Z]?)$/iu;

export function parseRavalliMtPrimaryLines(
  lines: readonly string[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[2];
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!mtPrecinctCommitteePeriod(day)) return invalid;

  const head = lines.slice(0, 15).join(' ');
  if (
    !/OFFICIAL RESULTS/u.test(head) ||
    /UNOFFICIAL/iu.test(head) ||
    !/June 2,\s*2026/iu.test(head) ||
    !/RAVALLI COUNTY/iu.test(head)
  ) {
    return invalid;
  }

  let curParty: PartyCode | null = null;
  let curRole: SexRole | null = null;
  let curSeat: string | null = null;
  let curTitle = '';
  let curVoteFor = 1;
  let curTallies: CandidateTally[] = [];
  let curWriteIns = 0;
  let vacant = 0;

  const winners: {
    readonly party: PartyCode;
    readonly role: SexRole;
    readonly seat: string;
    readonly rawTitle: string;
    readonly holder: HolderName;
  }[] = [];

  const flush = (): void => {
    if (!curParty || !curRole || !curSeat) return;
    const picked = pickDeterministicWinners(curTallies, curVoteFor, curWriteIns);
    if (!picked.length) vacant++;
    for (const w of picked) {
      winners.push({
        party: curParty,
        role: curRole,
        seat: curSeat,
        rawTitle: curTitle,
        holder: w.holder,
      });
    }
    curParty = null;
    curRole = null;
    curSeat = null;
    curTitle = '';
    curVoteFor = 1;
    curTallies = [];
    curWriteIns = 0;
  };

  for (const line of lines) {
    const m = RAVALLI_CONTEST_RE.exec(line);
    if (m?.[1] && m[2] && m[3]) {
      flush();
      const seat = normalizeMtPrecinctSeat(m[3]);
      if (!seat) continue;
      curParty = m[1].toUpperCase() === 'DEM' ? 'democratic' : 'republican';
      curRole = m[2].toUpperCase() === 'WOMAN' ? 'female' : 'male';
      curSeat = seat;
      curTitle = line;
      continue;
    }
    if (/^(?:REP|DEM|LIB|FOR|DISTRICT COURT|RAVALLI COUNTY MILL)/u.test(line)) {
      flush();
      continue;
    }
    if (!curSeat) continue;
    const vf = /^Vote For (\d+)$/iu.exec(line);
    if (vf?.[1]) {
      curVoteFor = Number(vf[1]);
      continue;
    }
    const wi = /^Write-In(?:\s+Totals)?\s+([\d,]+)/iu.exec(line);
    if (wi?.[1]) {
      curWriteIns += Number(wi[1].replaceAll(',', ''));
      continue;
    }
    if (
      /^(?:TOTAL|Summary Results|FEDERAL PRIMARY|June 2,|Election Summary|Statistics|Overvotes|Undervotes|Contest Totals)/iu.test(
        line,
      )
    ) {
      continue;
    }
    const cand = /^(.+?)\s+([\d,]+)\s+\d+(?:\.\d+)?%$/u.exec(line);
    if (cand?.[1] && cand[2]) {
      const nameRaw = words(cand[1]);
      const holder = cleanPartyHolder(nameRaw);
      if (holder) {
        curTallies.push({
          holder,
          votes: Number(cand[2].replaceAll(',', '')),
          rawName: nameRaw,
        });
      }
    }
  }
  flush();

  const rows: DirectoryRow[] = [];
  for (const w of dedupeMtWinners(winners)) {
    const row = buildMtRow({
      directory: key,
      county: 'Ravalli',
      party: w.party,
      role: w.role,
      seat: w.seat,
      holder: w.holder,
      sourceUrl,
      bodyPage: sourceUrl,
      publisher: 'Ravalli County Clerk and Recorder',
      quoteDetail: w.rawTitle,
      asOf: '2026-06-02',
      day,
    });
    if (row) rows.push(row);
  }
  return finalizePartyRead(key, sourceUrl, sortMtRows(rows), vacant);
}

export async function readMtRavalliPrecinctCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const fetched = await fetchTransientPdfPages(
    ctx,
    SOURCE_IDS[2],
    RAVALLI_URL,
    deps.pdfItems ?? pdfItems,
  );
  if (!('ok' in fetched)) return fetched;
  return parseRavalliMtPrimaryLines(pdfPagesToLines(fetched.pages), RAVALLI_URL, ctx.today);
}

// --- 4. Fergus County, MT (Official Republican & Democratic Elected Rosters) ---

export function parseFergusMtPages(
  pages: readonly (readonly PdfItem[])[],
  party: PartyCode,
  sourceUrl: string,
  day: string,
): readonly DirectoryRow[] | null {
  if (!mtPrecinctCommitteePeriod(day) || !pages.length) return null;
  const firstText = pdfPagesToLines([pages[0] ?? []]).join(' ');
  const partyRe = party === 'democratic' ? /DEMOCRAT/iu : /REPUBLICAN/iu;
  if (
    !/Precinct Committee/iu.test(firstText) ||
    !/ELECTED/iu.test(firstText) ||
    !partyRe.test(firstText)
  ) {
    return null;
  }

  const partyLabel = party === 'democratic' ? 'Democratic' : 'Republican';
  const winners: {
    readonly party: PartyCode;
    readonly role: SexRole;
    readonly seat: string;
    readonly holder: HolderName;
  }[] = [];

  for (const page of pages) {
    const rowBuckets: { y: number; items: PdfItem[] }[] = [];
    for (const item of page) {
      let bucket = rowBuckets.find((r) => Math.abs(r.y - item.y) <= 3);
      if (!bucket) {
        bucket = { y: item.y, items: [] };
        rowBuckets.push(bucket);
      }
      bucket.items.push(item);
    }
    rowBuckets.sort((a, b) => b.y - a.y);

    let manX = 271;
    let womanX = 431;
    for (const row of rowBuckets) {
      const m = row.items.find((i) => /^COMMITTEEMAN$/iu.test(words(i.str)));
      const w = row.items.find((i) => /^COMMITTEEWOMAN$/iu.test(words(i.str)));
      if (m && w && w.x > m.x) {
        manX = m.x;
        womanX = w.x;
        break;
      }
    }

    const splitManMin = manX - 35;
    const splitWomanMin = womanX - 35;

    for (const row of rowBuckets) {
      row.items.sort((a, b) => a.x - b.x);
      const pctText = words(
        row.items
          .filter((i) => i.x < splitManMin)
          .map((i) => i.str)
          .join(' '),
      );
      if (!/^\d+[A-Z]?$/u.test(pctText)) continue;
      const seat = normalizeMtPrecinctSeat(pctText);
      if (!seat) continue;

      const manText = words(
        row.items
          .filter((i) => i.x >= splitManMin && i.x < splitWomanMin)
          .map((i) => i.str)
          .join(' '),
      );
      const womanText = words(
        row.items
          .filter((i) => i.x >= splitWomanMin)
          .map((i) => i.str)
          .join(' '),
      );

      if (manText) {
        const holder = cleanPartyHolder(manText);
        if (holder) winners.push({ party, role: 'male', seat, holder });
      }
      if (womanText) {
        const holder = cleanPartyHolder(womanText);
        if (holder) winners.push({ party, role: 'female', seat, holder });
      }
    }
  }

  const rows: DirectoryRow[] = [];
  for (const w of dedupeMtWinners(winners)) {
    const row = buildMtRow({
      directory: SOURCE_IDS[3],
      county: 'Fergus',
      party: w.party,
      role: w.role,
      seat: w.seat,
      holder: w.holder,
      sourceUrl,
      bodyPage: sourceUrl,
      publisher: 'Fergus County Clerk and Recorder',
      quoteDetail: `Precinct Committee ${partyLabel} Elected (${w.seat}, ${w.role === 'male' ? 'Committeeman' : 'Committeewoman'})`,
      asOf: '2026-06-02',
      day,
    });
    if (row) rows.push(row);
  }
  return rows;
}

export async function readMtFergusPrecinctCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const key = SOURCE_IDS[3];
  const reader = deps.pdfItems ?? pdfItems;
  const rep = await fetchTransientPdfPages(ctx, key, FERGUS_REP_URL, reader);
  if (!('ok' in rep)) return rep;
  const dem = await fetchTransientPdfPages(ctx, key, FERGUS_DEM_URL, reader);
  if (!('ok' in dem)) return dem;

  const repRows = parseFergusMtPages(rep.pages, 'republican', FERGUS_REP_URL, ctx.today);
  const demRows = parseFergusMtPages(dem.pages, 'democratic', FERGUS_DEM_URL, ctx.today);
  if (!repRows || !demRows) return { kind: 'format', directory: key, url: FERGUS_REP_URL };

  return finalizePartyRead(key, FERGUS_REP_URL, sortMtRows([...repRows, ...demRows]), 0);
}

// --- 5. Carbon County, MT (WordPress REST API 2026 precinct candidate posts — sole filers) ---

const WpPostSchema = z.object({
  id: z.number().int(),
  link: z.string().optional(),
  title: z.object({ rendered: z.string() }),
  content: z.object({ rendered: z.string() }),
});

const WpPostsSchema = z.array(WpPostSchema);

const CARBON_TITLE_RE =
  /^2026\s+Precinct\s+(\d+[A-Z]?)\s+(Republican|Democrat(?:ic)?)\s+Committee(man|woman)\s+Candidates$/iu;

function flipLastFirstName(raw: string): string {
  const cleaned = words(raw);
  const commaIdx = cleaned.indexOf(',');
  if (commaIdx === -1) return cleaned;
  const left = words(cleaned.slice(0, commaIdx));
  const right = words(cleaned.slice(commaIdx + 1));
  if (!left || !right) return cleaned;
  // Move generational suffix from end of left side ("Alexander II, William L" -> "William L Alexander II").
  const sufM = /^(.+?)\s+(Jr\.?|Sr\.?|II|III|IV|V|VI)$/iu.exec(left);
  if (sufM?.[1] && sufM[2]) {
    return words(`${right} ${sufM[1]} ${sufM[2]}`);
  }
  return words(`${right} ${left}`);
}

export function parseCarbonMtPostsJson(
  rawJson: unknown,
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[4];
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!mtPrecinctCommitteePeriod(day)) return invalid;

  const parsed = WpPostsSchema.safeParse(rawJson);
  if (!parsed.success) return invalid;

  let matchedPosts = 0;
  let contested = 0;
  const soleFilers: {
    readonly party: PartyCode;
    readonly role: SexRole;
    readonly seat: string;
    readonly title: string;
    readonly postUrl: string;
    readonly holder: HolderName;
  }[] = [];

  for (const post of parsed.data) {
    const title = words(load(`<span>${post.title.rendered}</span>`).text());
    const m = CARBON_TITLE_RE.exec(title);
    if (!m?.[1] || !m[2] || !m[3]) continue;
    matchedPosts++;

    const seat = normalizeMtPrecinctSeat(m[1]);
    if (!seat) continue;
    const party: PartyCode = m[2].toLowerCase().startsWith('dem') ? 'democratic' : 'republican';
    const role: SexRole = m[3].toLowerCase() === 'woman' ? 'female' : 'male';

    const $ = load(post.content.rendered);
    // Inspect top-level <li> elements only so nested withdrawal sub-lists do not count as candidates.
    const topLis = $('body > ul > li').length
      ? $('body > ul > li').toArray()
      : $('ul').first().children('li').toArray();
    const active: HolderName[] = [];

    for (const li of topLis) {
      const $li = $(li);
      const nestedText = words($li.find('ul').text());
      if (/\bwithdraw(?:al|n)\b/iu.test(nestedText)) continue;
      const heading = $li.children('h3, h4, a, p').first();
      const rawLabel = words(
        heading.length ? heading.text() : $li.clone().children('ul').remove().end().text(),
      );
      if (!rawLabel || /\bwithdraw(?:al|n)\b/iu.test(rawLabel)) continue;
      const holder = cleanPartyHolder(flipLastFirstName(rawLabel));
      if (holder) active.push(holder);
    }

    if (active.length === 1 && active[0]) {
      soleFilers.push({
        party,
        role,
        seat,
        title,
        postUrl: post.link && post.link.startsWith('https://carbonmt.gov/') ? post.link : sourceUrl,
        holder: active[0],
      });
    } else if (active.length > 1) {
      contested++;
    }
  }

  if (matchedPosts === 0) return invalid;

  const rows: DirectoryRow[] = [];
  for (const item of dedupeMtWinners(soleFilers)) {
    const row = buildMtRow({
      directory: key,
      county: 'Carbon',
      party: item.party,
      role: item.role,
      seat: item.seat,
      holder: item.holder,
      sourceUrl: item.postUrl,
      bodyPage: sourceUrl,
      publisher: 'Carbon County Elections Office',
      quoteDetail: `${item.title} (sole filer, elected by acclamation)`,
      asOf: '2026-06-02',
      day,
    });
    if (row) rows.push(row);
  }
  return finalizePartyRead(key, sourceUrl, sortMtRows(rows), contested);
}

export async function readMtCarbonPrecinctCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[4];
  const streamed = await streamDocumentBytes(ctx, key, 'MT', CARBON_WP_URL);
  if (!streamed.ok) return streamed.read;
  try {
    const data = JSON.parse(new TextDecoder().decode(streamed.bytes)) as unknown;
    return parseCarbonMtPostsJson(data, CARBON_WP_URL, ctx.today);
  } catch {
    return { kind: 'format', directory: key, url: CARBON_WP_URL };
  }
}
