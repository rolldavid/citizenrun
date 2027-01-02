// California Alameda and Yolo County Registrar of Voters local elected-officials directory
// parsers and split/pooled contest reconciliation helpers.
//
// Preserves critical California registrar invariants:
// - Alameda (`alamedacountyca.gov/rov_app/electedofficials`) and Yolo
//   (`yoloelections.org/330/All-Elected-Officials`) HTML tables: strips zero-width spaces,
//   filters expired 2026 terms, separates explicit vacancies, excludes Landowner-only elections,
//   and flags/holds invalid non-Tuesday next-election dates (e.g. Sunday, November 3, 2030).
// - AC Transit (`census:212909`): tracks the five sworn-in directors (Wards 1, 3, 4, 5, 7;
//   Ward 1 vacancy term through December 2028, others through 2030) while preserving Wards 2 & 6.
// - East Bay Municipal Utility District (`census:100758`, Ward 7): supports reconciling a split
//   multi-county canvass return (paired total) with the county registrar and board roster while
//   holding Short Term vs 2030 conflicts and RCV incomplete-transfer races.
// - Union Sanitary District (`census:141857`, Ward 3): preserves pooled multi-seat ward pools
//   (e.g. two 2030 terms + one 2028 term sharing Ward 3) so deduplication never drops or
//   collapses distinct directors in the same ward.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
  type DirectoryUnitKind,
} from './types.ts';

export const CA_ALAMEDA_YOLO_ROSTERS: DirectorySource = {
  key: 'ca-alameda-yolo-rosters',
  state: 'CA',
  name: 'California Alameda & Yolo County Registrar Elected Officials Rosters',
  publisher: 'Alameda County Registrar of Voters & Yolo County Elections',
  url: 'https://alamedacountyca.gov/rov_app/electedofficials?formLanguage=ENG',
  hosts: ['alamedacountyca.gov', 'www.alamedacountyca.gov', 'www.yoloelections.org'],
  form: 'html',
  cadence: 'monthly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-26',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'termStart', 'termEnd', 'selection'],
  notes:
    'Reads Alameda County and Yolo County Registrar of Voters HTML elected-officials tables with zero-width cleanup, non-Tuesday date holds, and pooled ward preservation.',
};

export const CA_ALAMEDA_REGISTRAR_URL =
  'https://alamedacountyca.gov/rov_app/electedofficials?formLanguage=ENG';
export const CA_YOLO_REGISTRAR_URL = 'https://www.yoloelections.org/330/All-Elected-Officials';

const ZERO_WIDTH_RE = /(?:\u200b|\u200c|\u200d|\ufeff)/gu;
const VACANT_RE = /^vacant(?:\s+\d{1,2}\/\d{1,2}\/\d{4})?$/iu;
const LANDOWNER_RE = /\blandowner\b/iu;
const CONTACT_SCRUB_RE =
  /(?:\S+@\S+|\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}|\bP\.?\s*O\.?\s*Box\b.*$)/giu;

const SEAT_RE =
  /\b(Trustee\s+Area|Sub-?Area|Area|District|Ward|Division|Zone)\s*(?:#|No\.?\s*)?(\d+[A-Za-z]?|III|II|IV|I|V)\b/iu;

const MONTH_INDEX: Readonly<Record<string, number>> = {
  january: 0,
  february: 1,
  march: 2,
  april: 3,
  may: 4,
  june: 5,
  july: 6,
  august: 7,
  september: 8,
  october: 9,
  november: 10,
  december: 11,
};

function cleanCellText(raw: string): string {
  return words(raw.replace(ZERO_WIDTH_RE, ' ').replace(CONTACT_SCRUB_RE, ' '));
}

function normalizePersonKey(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replace(/[^a-z]+/gu, ' ')
    .trim();
}

function extractSeat(raw: string): string | null {
  const m = SEAT_RE.exec(raw);
  if (m?.[1] !== undefined && m[2] !== undefined) {
    const num = m[2].toUpperCase() === 'III' ? '3' : m[2].toUpperCase() === 'II' ? '2' : m[2];
    return `${words(m[1])} ${num}`;
  }
  if (/\bat[- ]large\b/iu.test(raw)) return 'At-Large';
  return null;
}

/**
 * Parses a printed next-election date such as `"November 3, 2030"` or `"November 7, 2028"` and
 * validates that it falls on a Tuesday (California uniform election dates are Tuesdays).
 */
export function parseAndValidateCaElectionDate(raw: string): {
  readonly iso: string | null;
  readonly isTuesday: boolean;
  readonly invalidReason: 'non_tuesday' | 'landowner' | 'unparseable' | null;
} {
  const text = cleanCellText(raw);
  if (text === '') return { iso: null, isTuesday: false, invalidReason: null };
  if (LANDOWNER_RE.test(text)) {
    return { iso: null, isTuesday: false, invalidReason: 'landowner' };
  }
  const match = /\b([A-Za-z]+)\s+(\d{1,2}),?\s+(20\d{2})\b/u.exec(text);
  if (match?.[1] === undefined || match[2] === undefined || match[3] === undefined) {
    return { iso: null, isTuesday: false, invalidReason: 'unparseable' };
  }
  const monthIdx = MONTH_INDEX[match[1].toLowerCase()];
  if (monthIdx === undefined) {
    return { iso: null, isTuesday: false, invalidReason: 'unparseable' };
  }
  const year = Number(match[3]);
  const day = Number(match[2]);
  const dt = new Date(Date.UTC(year, monthIdx, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== monthIdx || dt.getUTCDate() !== day) {
    return { iso: null, isTuesday: false, invalidReason: 'unparseable' };
  }
  const iso = `${String(year)}-${String(monthIdx + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const isTuesday = dt.getUTCDay() === 2;
  return {
    iso,
    isTuesday,
    invalidReason: isTuesday ? null : 'non_tuesday',
  };
}

function inferUnitKind(bodyName: string): DirectoryUnitKind {
  if (
    /\b(?:school\s+district|unified|elementary|high\s+school|board\s+of\s+education|community\s+college)\b/iu.test(
      bodyName,
    )
  ) {
    return 'school_district';
  }
  if (/^(?:city|town)\s+of\b|\bcity\s+council\b/iu.test(bodyName)) {
    return /\btown\b/iu.test(bodyName) ? 'town' : 'city';
  }
  return 'special_district';
}

export type CaRegistrarHold = {
  readonly body: string;
  readonly office: string;
  readonly name: string | null;
  readonly reason: 'expired_term' | 'vacancy' | 'landowner' | 'non_tuesday_election_date';
};

export type CaRegistrarParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly holds: readonly CaRegistrarHold[];
};

/**
 * Parses Alameda County Registrar of Voters elected-officials HTML tables.
 * Preserves pooled multi-seat wards (such as Union Sanitary District Ward 3 with multiple
 * directors serving different or matching term ends) by keying uniqueness on
 * `(body, seat, person)` rather than `(body, seat)`.
 */
export function parseCaAlamedaRegistrarHtml(
  html: string,
  opts: {
    readonly readOn: string;
    readonly sourceUrl?: string;
    readonly minEndYear?: number;
  },
): CaRegistrarParseResult {
  const $ = load(html);
  const sourceUrl = opts.sourceUrl ?? CA_ALAMEDA_REGISTRAR_URL;
  const minEndYear = opts.minEndYear ?? Number(opts.readOn.slice(0, 4)) + 1;
  const rawRows: DirectoryRow[] = [];
  const holds: CaRegistrarHold[] = [];
  const seen = new Set<string>();

  $('table').each((_, table) => {
    const caption = cleanCellText(
      $(table).find('caption').first().text() ||
        $(table).prevAll('h1, h2, h3, h4, strong').first().text(),
    );
    if (
      caption === '' ||
      /\b(?:federal|state\s+(?:senate|assembly)|congress|governor|superior\s+court|central\s+committee)\b/iu.test(
        caption,
      )
    ) {
      return;
    }

    const kind = inferUnitKind(caption);
    const unitName = caption.replace(/^(?:City|Town)\s+of\s+/iu, '').trim();

    $(table)
      .find('tr')
      .each((_, tr) => {
        if ($(tr).children('td').length === 0) return;
        const cells = $(tr)
          .children('th, td')
          .toArray()
          .map((cell) => cleanCellText($(cell).text()));
        if (cells.length < 3) return;
        const officeRaw = cells[0] ?? '';
        const nameRaw = cells[1] ?? '';
        const termRaw = cells[2] ?? '';
        if (officeRaw === '' || /^(?:office|title|seat)$/iu.test(officeRaw)) return;

        if (VACANT_RE.test(nameRaw)) {
          holds.push({ body: caption, office: officeRaw, name: null, reason: 'vacancy' });
          return;
        }

        const termMatch = /(20\d{2})\s*[-–—]\s*(20\d{2})/u.exec(termRaw);
        const startYear = termMatch?.[1] ?? null;
        const endYear = termMatch?.[2] ? Number(termMatch[2]) : null;
        if (endYear !== null && endYear < minEndYear) {
          holds.push({ body: caption, office: officeRaw, name: nameRaw, reason: 'expired_term' });
          return;
        }

        const holder = holderName(nameRaw);
        if (holder === null || holder.first === null || holder.last === null) return;
        const seat = extractSeat(officeRaw);

        // Deduplicate by (unit, seat, person) so pooled multi-seat wards (Union Sanitary Ward 3)
        // keep every distinct director rather than collapsing on seat alone.
        const dedupeKey = `${unitName.toLowerCase()}|${(seat ?? '').toLowerCase()}|${normalizePersonKey(holder.full)}`;
        if (seen.has(dedupeKey)) return;
        seen.add(dedupeKey);

        const row = directoryRow({
          directory: 'ca-alameda-local-directory',
          unit: { state: 'CA', kind, name: unitName, county: 'Alameda' },
          officeTitle: officeRaw,
          bodyName:
            kind === 'city'
              ? 'City Council'
              : kind === 'school_district'
                ? 'Board of Education'
                : 'Board of Directors',
          seat,
          holder,
          termStart: startYear !== null ? `${startYear}-12` : null,
          termEnd: endYear !== null ? `${String(endYear)}-12` : null,
          selection: 'elected',
          sourceUrl,
          quote: `${caption} | ${officeRaw} | ${holder.full} | ${termRaw}`,
          readOn: opts.readOn,
          asOf: null,
        });
        if (!rowCarriesContact(row)) rawRows.push(row);
      });
  });

  return { rows: cleanRows(rawRows).rows, holds };
}

/**
 * Parses Yolo County Elections All Elected Officials HTML tables.
 * Excludes Landowner-only district elections, expired terms, explicit vacancies, and rows whose
 * printed Next Election date does not fall on a Tuesday (e.g. Sunday, November 3, 2030).
 */
export function parseCaYoloRegistrarHtml(
  html: string,
  opts: {
    readonly readOn: string;
    readonly sourceUrl?: string;
    readonly minEndYear?: number;
  },
): CaRegistrarParseResult {
  const $ = load(html);
  const sourceUrl = opts.sourceUrl ?? CA_YOLO_REGISTRAR_URL;
  const minEndYear = opts.minEndYear ?? Number(opts.readOn.slice(0, 4)) + 1;
  const rawRows: DirectoryRow[] = [];
  const holds: CaRegistrarHold[] = [];
  const seen = new Set<string>();

  $('table').each((_, table) => {
    const heading = cleanCellText(
      $(table).find('caption').first().text() ||
        $(table).prevAll('h1, h2, h3, h4, strong').first().text(),
    );
    if (
      /\b(?:federal|state\s+(?:senate|assembly)|congress|governor|superior\s+court|central\s+committee)\b/iu.test(
        heading,
      )
    ) {
      return;
    }

    $(table)
      .find('tr')
      .each((_, tr) => {
        if ($(tr).children('td').length === 0) return;
        const cells = $(tr)
          .children('th, td')
          .toArray()
          .map((cell) => cleanCellText($(cell).text()));
        if (cells.length < 3) return;
        const bodyOffice = cells[0] ?? '';
        const nameRaw = cells[1] ?? '';
        const termRaw = cells[2] ?? '';
        const nextElectionRaw = cells[3] ?? '';
        if (bodyOffice === '' || /^(?:office|district|jurisdiction)$/iu.test(bodyOffice)) return;

        if (LANDOWNER_RE.test(bodyOffice) || LANDOWNER_RE.test(nextElectionRaw)) {
          holds.push({
            body: bodyOffice,
            office: bodyOffice,
            name: nameRaw || null,
            reason: 'landowner',
          });
          return;
        }
        if (VACANT_RE.test(nameRaw)) {
          holds.push({ body: bodyOffice, office: bodyOffice, name: null, reason: 'vacancy' });
          return;
        }

        const dateCheck = parseAndValidateCaElectionDate(nextElectionRaw);
        if (dateCheck.invalidReason === 'non_tuesday') {
          holds.push({
            body: bodyOffice,
            office: bodyOffice,
            name: nameRaw,
            reason: 'non_tuesday_election_date',
          });
          return;
        }

        const termMatch = /(20\d{2})\s*(?:to|-|–|—)\s*(20\d{2})/iu.exec(termRaw);
        const startYear = termMatch?.[1] ?? null;
        const endYear = termMatch?.[2] ? Number(termMatch[2]) : null;
        if (endYear !== null && endYear < minEndYear) {
          holds.push({
            body: bodyOffice,
            office: bodyOffice,
            name: nameRaw,
            reason: 'expired_term',
          });
          return;
        }

        const holder = holderName(nameRaw);
        if (holder === null || holder.first === null || holder.last === null) return;
        const seat = extractSeat(bodyOffice);
        const kind = inferUnitKind(bodyOffice);
        const unitName =
          bodyOffice
            .replace(/^(?:City|Town)\s+of\s+/iu, '')
            .replace(
              /\s*[-–—,]\s*(?:Councilmember|Council\s+Member|Mayor|Director|Trustee|Board\s+Member|Ward|District|Area|Division).*$/iu,
              '',
            )
            .trim() || bodyOffice;

        const dedupeKey = `${unitName.toLowerCase()}|${(seat ?? '').toLowerCase()}|${normalizePersonKey(holder.full)}`;
        if (seen.has(dedupeKey)) return;
        seen.add(dedupeKey);

        const row = directoryRow({
          directory: 'ca-yolo-local-directory',
          unit: { state: 'CA', kind, name: unitName, county: 'Yolo' },
          officeTitle: bodyOffice,
          bodyName:
            kind === 'city'
              ? 'City Council'
              : kind === 'school_district'
                ? 'Board of Education'
                : 'Board of Directors',
          seat,
          holder,
          termStart: startYear !== null ? `${startYear}-12` : null,
          termEnd: endYear !== null ? `${String(endYear)}-12` : null,
          selection: 'elected',
          sourceUrl,
          quote: `${bodyOffice} | ${holder.full} | ${termRaw}`,
          readOn: opts.readOn,
          asOf: null,
        });
        if (!rowCarriesContact(row)) rawRows.push(row);
      });
  });

  return { rows: cleanRows(rawRows).rows, holds };
}

export type CaSplitReturnCandidate = {
  readonly name: string;
  readonly countyVotes: number;
  readonly pairedMultiCountyTotal: number | null;
};

export type CaSplitReturnResolution = {
  readonly resolvedWinner: string | null;
  readonly status:
    | 'confirmed_paired_total'
    | 'held_short_term_conflict'
    | 'held_rcv_requires_final_transfer'
    | 'held_partial_county_only';
};

/**
 * Reconciles a multi-county split return (such as EBMUD Ward 7 across Alameda and Contra Costa)
 * against the county registrar listing, holding short-term vs 4-year term conflicts and ranked
 * choice contests that lack final transfer rounds.
 */
export function resolveCaSplitCanvassReturn(input: {
  readonly contestTitle: string;
  readonly registrarEndYear: number;
  readonly electionYear: number;
  readonly registrarName: string;
  readonly candidates: readonly CaSplitReturnCandidate[];
}): CaSplitReturnResolution {
  if (/\b(?:rcv|ranked\s+choice)\b/iu.test(input.contestTitle)) {
    return { resolvedWinner: null, status: 'held_rcv_requires_final_transfer' };
  }
  if (
    /\bshort\s+term\b/iu.test(input.contestTitle) &&
    input.registrarEndYear - input.electionYear >= 4
  ) {
    return { resolvedWinner: null, status: 'held_short_term_conflict' };
  }
  const withPaired = input.candidates.filter((c) => c.pairedMultiCountyTotal !== null);
  if (withPaired.length === 0) {
    return { resolvedWinner: null, status: 'held_partial_county_only' };
  }
  const sorted = [...withPaired].sort(
    (a, b) => (b.pairedMultiCountyTotal ?? 0) - (a.pairedMultiCountyTotal ?? 0),
  );
  const top = sorted[0];
  if (top === undefined) {
    return { resolvedWinner: null, status: 'held_partial_county_only' };
  }
  const regKey = normalizePersonKey(input.registrarName);
  const topKey = normalizePersonKey(top.name);
  if (regKey === topKey) {
    return { resolvedWinner: top.name, status: 'confirmed_paired_total' };
  }
  return { resolvedWinner: null, status: 'held_partial_county_only' };
}

/** Fetches and parses both Alameda and Yolo County Registrar of Voters HTML directories. */
export async function readCaAlamedaYoloRosters(ctx: RunContext): Promise<DirectoryRead> {
  const rows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;

  const targets: readonly {
    readonly url: string;
    readonly parse: (html: string, finalUrl: string) => readonly DirectoryRow[];
  }[] = [
    {
      url: CA_ALAMEDA_REGISTRAR_URL,
      parse: (html, finalUrl) =>
        parseCaAlamedaRegistrarHtml(html, { sourceUrl: finalUrl, readOn: ctx.today }).rows,
    },
    {
      url: CA_YOLO_REGISTRAR_URL,
      parse: (html, finalUrl) =>
        parseCaYoloRegistrarHtml(html, { sourceUrl: finalUrl, readOn: ctx.today }).rows,
    },
  ];

  let lastFailure: Exclude<Awaited<ReturnType<typeof fetchBody>>, { kind: 'ok' }> | null = null;
  for (const target of targets) {
    const fetched = await fetchBody(ctx, target.url, {
      class: 'adapter',
      maxBytes: 8_000_000,
      state: 'CA',
    });
    if (fetched.kind !== 'ok') {
      lastFailure = fetched;
      if (fetched.kind === 'refused') refused.push(target.url);
      else failed.push(target.url);
      continue;
    }
    documents += 1;
    const html = new TextDecoder('utf-8').decode(fetched.bytes);
    rows.push(...target.parse(html, fetched.finalUrl));
  }

  if (documents === 0 && lastFailure !== null) {
    return readFailure(CA_ALAMEDA_YOLO_ROSTERS.key, lastFailure);
  }
  const cleaned = cleanRows(rows);
  return {
    kind: 'ok',
    directory: CA_ALAMEDA_YOLO_ROSTERS.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, 0),
    refused,
    failed,
    unreadLines: [],
  };
}
