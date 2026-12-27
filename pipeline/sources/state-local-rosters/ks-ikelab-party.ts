// Kansas August 4, 2026 Primary Precinct Committee starred winners from the Wichita State
// University Institute for Policy and Economic Development / IKE Lab election archive
// (K.S.A. 25-3801, CC BY data, one HTML page per county linked from
// `https://www.ike-lab.com/complete_elex_2026_pri_prec_list.html`).
//
// CRITICAL RULE: ONLY a starred candidate (`<Name>: <votes>*`) is a proven winner.
// Roughly half of county pages list candidate names without votes or stars; unstarred names are
// NEVER seated. Write-in winners marked with `(write-in): <votes>*` are accepted only when starred
// and not `Other (write-in)`. Multi-star ties and negative/suppressed counts (`-2`) are held.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { cleanPartyHolder, partyPersonId, validIsoDay } from './clarity-party-shared.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ks-ikelab-precinct-committee'] as const;

export const KS_IKELAB_INDEX_URL = 'https://www.ike-lab.com/complete_elex_2026_pri_prec_list.html';
const MAX_HTML_BYTES = 2_000_000;
const SEP = ' … ';

const FIELDS = [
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

export const KS_IKELAB_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'KS',
  name: 'Kansas 2026 Primary Precinct Committee Starred Winners (WSU IKE Lab)',
  publisher: 'Wichita State University — Kansas Election Lab (IKE Lab)',
  url: KS_IKELAB_INDEX_URL,
  hosts: ['www.ike-lab.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.ike-lab.com/electionresults.html',
    sentence: 'CC BY',
    readOn: '2026-12-27',
  },
  fields: [...FIELDS],
  notes:
    'Per-county HTML pages for Kansas August 4, 2026 Primary precinct committeeman and committeewoman races. Seats strictly starred winners (`<Name>: <votes>*`) and ignores all unstarred candidate-only pages, aggregate write-ins, suppressed `-2` counts, and ties; zero personal contact fields.',
};

export const KS_IKELAB_PARTY_SOURCES: readonly DirectorySource[] = [
  KS_IKELAB_PRECINCT_COMMITTEE,
] as const;

export type KsIkeLabCountyLink = {
  readonly county: string;
  readonly url: string;
};

export type KsIkeLabCountyParseResult = {
  readonly county: string;
  readonly seatsTotal: number;
  readonly starredWinners: number;
  readonly noCandidateFiledSeats: number;
  readonly unstarredCandidateSeats: number;
  readonly heldTies: number;
  readonly rows: readonly DirectoryRow[];
  readonly unreadLines: readonly string[];
};

export function ksIkeLabPeriod(day: string): boolean {
  return validIsoDay(day) && day >= '2026-08-05' && day < '2028-09-01';
}

/** Extracts county page links from the Kansas IKE Lab 2026 primary precinct index page. */
export function parseKsIkeLabIndexLinks(
  html: string,
  baseUrl: string = KS_IKELAB_INDEX_URL,
): readonly KsIkeLabCountyLink[] {
  const $ = load(html);
  const links: KsIkeLabCountyLink[] = [];
  const seen = new Set<string>();

  for (const el of $('a[href]').toArray()) {
    const href = ($(el).attr('href') ?? '').trim();
    if (!/^complete_elex_2026_pri_prec_[A-Za-z_]+\.html$/u.test(href)) continue;
    const label = words($(el).text());
    const countyMatch = /^(.+?)\s+County$/iu.exec(label);
    if (!countyMatch?.[1]) continue;
    const county = words(countyMatch[1]);
    let resolved: URL;
    try {
      resolved = new URL(href, baseUrl);
    } catch {
      continue;
    }
    if (resolved.protocol !== 'https:' || resolved.hostname !== 'www.ike-lab.com') continue;
    if (seen.has(resolved.href)) continue;
    seen.add(resolved.href);
    links.push({ county, url: resolved.href });
  }

  return links.sort((a, b) => (a.county < b.county ? -1 : a.county > b.county ? 1 : 0));
}

const HEADING_RE =
  /^(.+?)\s*-\s*(Democratic|Republican)\s+Precinct\s+(Committeeman|Committeewoman)$/iu;
const STARRED_WINNER_RE = /^(.+?):\s*(\d+)\*$/u;
const WRITE_IN_SUFFIX_RE = /\s*\(write-in\)$/iu;
const OTHER_WRITE_IN_RE = /^Other\s*\(write-in\)$/iu;

function decodeHtmlText(fragment: string): string {
  const $ = load(`<div>${fragment}</div>`);
  return words($('div').text());
}

/**
 * Parses one county HTML page from the WSU IKE Lab 2026 primary precinct committee archive.
 * ONLY starred lines (`<Name>: <positive integer>*`) produce holder rows; unstarred candidate
 * listings (which appear on roughly half of counties) produce zero holder rows.
 */
export function parseKsIkeLabCountyHtml(
  html: string,
  pageUrl: string,
  day: string,
): KsIkeLabCountyParseResult | null {
  if (!ksIkeLabPeriod(day)) return null;
  const $ = load(html);
  const h1 = words($('h1').first().text());
  const countyMatch =
    /^2026\s+Primary\s*-\s*Precinct\s+Committee\s+Elections\s*-\s*(.+?)\s+County$/iu.exec(h1);
  if (!countyMatch?.[1]) return null;
  const county = words(countyMatch[1]);

  const contentCell = $('h1').first().parent().html();
  if (!contentCell) return null;

  const segments = contentCell.split(/<h4\b[^>]*>/iu).slice(1);
  if (segments.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  const seenSeatPeople = new Set<string>();
  let seatsTotal = 0;
  let starredWinners = 0;
  let noCandidateFiledSeats = 0;
  let unstarredCandidateSeats = 0;
  let heldTies = 0;

  for (const segment of segments) {
    const endIdx = segment.search(/<\/h4>/iu);
    if (endIdx < 0) continue;

    const rawHeader = decodeHtmlText(segment.slice(0, endIdx));
    const headMatch = HEADING_RE.exec(rawHeader);
    if (!headMatch?.[1] || !headMatch[2] || !headMatch[3]) continue;
    seatsTotal++;

    const precinct = words(headMatch[1]);
    const party = headMatch[2].toLowerCase() === 'democratic' ? 'democratic' : 'republican';
    const role =
      headMatch[3].toLowerCase() === 'committeeman'
        ? 'Precinct Committeeman'
        : 'Precinct Committeewoman';

    const bodyHtml = segment.slice(endIdx + 5);
    const lines = bodyHtml
      .replace(/<br\s*\/?>/giu, '\n')
      .replace(/<\/?(?:p|div|li|tr)\b[^>]*>/giu, '\n')
      .split('\n')
      .map((chunk) => decodeHtmlText(chunk))
      .filter((line) => line !== '');

    if (lines.length === 0) continue;
    if (lines.every((l) => /^No\s+candidates?\s+filed$/iu.test(l))) {
      noCandidateFiledSeats++;
      continue;
    }

    const starred: {
      readonly rawName: string;
      readonly votes: number;
      readonly rawLine: string;
    }[] = [];
    for (const line of lines) {
      const m = STARRED_WINNER_RE.exec(line);
      if (!m?.[1] || !m[2]) continue;
      const votes = Number(m[2]);
      if (!Number.isInteger(votes) || votes <= 0) continue;
      const candidateRaw = words(m[1]);
      if (OTHER_WRITE_IN_RE.test(candidateRaw)) continue;
      starred.push({ rawName: candidateRaw, votes, rawLine: line });
    }

    if (starred.length === 0) {
      unstarredCandidateSeats++;
      continue;
    }
    if (starred.length > 1) {
      heldTies++;
      continue;
    }

    const win = starred[0];
    if (!win) continue;
    const cleanedName = words(win.rawName.replace(WRITE_IN_SUFFIX_RE, ''));
    const holder = cleanPartyHolder(cleanedName);
    if (!holder) {
      unreadLines.push(`${county} County | ${rawHeader} | ${win.rawName}`);
      continue;
    }

    const dedupeKey = `${party}|${role}|${precinct.toLowerCase()}|${partyPersonId(holder)}`;
    if (seenSeatPeople.has(dedupeKey)) continue;
    seenSeatPeople.add(dedupeKey);

    const partyLabel = party === 'democratic' ? 'Democratic' : 'Republican';
    const row = directoryRow({
      directory: SOURCE_IDS[0],
      unit: {
        state: 'KS',
        kind: null,
        name: `${county} County ${partyLabel} Party`,
        county: `${county} County`,
      },
      officeTitle: `${partyLabel} ${role}`,
      bodyName: `${county} County ${partyLabel} Party Central Committee`,
      seat: precinct,
      holder,
      role,
      party,
      selection: 'elected',
      termStart: '2026-08-05',
      termEnd: '2028-08-02',
      asOf: '2026-08-04',
      bodyPage: KS_IKELAB_INDEX_URL,
      sourceUrl: pageUrl,
      quote: [`${county} County`, rawHeader, win.rawLine].join(SEP),
      readOn: day,
    });
    if (rowCarriesContact(row)) {
      unreadLines.push(`${county} County | ${rawHeader} | contact_stripped`);
      continue;
    }
    rows.push(row);
    starredWinners++;
  }

  return {
    county,
    seatsTotal,
    starredWinners,
    noCandidateFiledSeats,
    unstarredCandidateSeats,
    heldTies,
    rows,
    unreadLines,
  };
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Fetches the WSU IKE Lab index and reads starred August 2026 winners across all Kansas counties. */
export async function readKsIkeLabPrecinctCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[0];
  if (!ksIkeLabPeriod(ctx.today)) {
    return { kind: 'not_found', directory: key, url: KS_IKELAB_INDEX_URL };
  }
  const indexRes = await fetchBody(ctx, KS_IKELAB_INDEX_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'KS',
  });
  if (indexRes.kind !== 'ok') return readFailure(key, indexRes);

  const links = parseKsIkeLabIndexLinks(
    new TextDecoder('utf-8').decode(indexRes.bytes),
    indexRes.finalUrl,
  );
  if (links.length < 90) {
    return { kind: 'format', directory: key, url: indexRes.finalUrl };
  }

  const allRows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const unreadLines: string[] = [];
  let documents = 1;

  for (const link of links) {
    const pageRes = await fetchBody(ctx, link.url, {
      class: 'adapter',
      maxBytes: MAX_HTML_BYTES,
      state: 'KS',
    });
    if (pageRes.kind !== 'ok') {
      if (pageRes.kind === 'refused') refused.push(link.url);
      else failed.push(link.url);
      continue;
    }
    documents++;
    const parsed = parseKsIkeLabCountyHtml(
      new TextDecoder('utf-8').decode(pageRes.bytes),
      pageRes.finalUrl,
      ctx.today,
    );
    if (!parsed) {
      failed.push(link.url);
      continue;
    }
    allRows.push(...parsed.rows);
    unreadLines.push(...parsed.unreadLines);
  }

  const clean = cleanRows(allRows);
  clean.rows.sort((a, b) =>
    byteOrder(
      `${a.unit.name}|${a.party ?? ''}|${a.seat ?? ''}|${a.role ?? ''}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.unit.name}|${b.party ?? ''}|${b.seat ?? ''}|${b.role ?? ''}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  if (clean.rows.length === 0) {
    return { kind: 'format', directory: key, url: indexRes.finalUrl };
  }

  return {
    kind: 'ok',
    directory: key,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
