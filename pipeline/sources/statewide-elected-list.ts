// Second-source reader for Wikipedia's "List of U.S. statewide elected officials"
// (`List_of_U.S._statewide_elected_officials`) covering both current statewide officers/boards and
// incoming elected officers scheduled to take office.
//
// Safety rules:
//   - Used strictly as a second source to fill empty cells or flag conflicts against primary
//     archives and official state pages; never blindly overwrites sitting officeholders.
//   - Refuses unlabelled multi-seat board rows (e.g., Alabama Public Service Commissioners that
//     omit Place / President labels) and blank rows rather than seating candidates by table order.
//   - Refuses acting/interim/vacant placeholders and strips all personal contact data (emails,
//     phone numbers, street addresses, PO boxes) in memory.
//   - Preserves last-good rows whenever a fetch or parse fails.
import { looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import { z } from 'zod';
import type { RunContext } from '../lib/runner.ts';
import { fetchBody, hasUnsafeComma, holderName, words } from './state-local-rosters/types.ts';
import type { HolderName } from './state-local-rosters/types.ts';
import type { StatewideParty } from './statewide-associations.ts';

export const SOURCE_IDS = ['wikipedia-statewide-officials'] as const;

export const WIKIPEDIA_STATEWIDE_API_URL =
  'https://en.wikipedia.org/w/api.php?action=query&prop=revisions&titles=List_of_U.S._statewide_elected_officials&rvprop=content&rvslots=main&format=json&formatversion=2';

export const WIKIPEDIA_STATEWIDE_PAGE_URL =
  'https://en.wikipedia.org/wiki/List_of_U.S._statewide_elected_officials';

export type StatewideListedHolder = {
  readonly state: string;
  readonly office: string;
  readonly seat: string | null;
  readonly holder: HolderName;
  readonly party: StatewideParty | null;
  /** Exact ISO date (`YYYY-MM-DD`) when stated, else null. */
  readonly tookOffice: string | null;
  readonly nextElectionYear: number | null;
  readonly sourceUrl: string;
  readonly quote: string;
  readonly readOn: string;
};

export type IncomingStatewideOfficer = {
  readonly state: string;
  readonly office: string;
  readonly seat: string | null;
  readonly holder: HolderName;
  readonly party: StatewideParty | null;
  /**
   * Raw date listed in the reference table (`YYYY-MM-DD`), which MUST be superseded by the
   * office's cited statutory `term_start` rule whenever a statutory rule exists.
   */
  readonly listedStartDate: string | null;
  readonly nextElectionYear: number | null;
  readonly sourceUrl: string;
  readonly quote: string;
  readonly readOn: string;
};

export type StatewideListRejection = {
  readonly state: string | null;
  readonly office: string;
  readonly reason:
    | 'unlabelled_multi_seat_board'
    | 'blank_or_vacant'
    | 'acting_or_interim'
    | 'pii_detected'
    | 'invalid_name';
  readonly detail: string;
};

export type StatewideListParseResult = {
  readonly current: readonly StatewideListedHolder[];
  readonly incoming: readonly IncomingStatewideOfficer[];
  readonly rejected: readonly StatewideListRejection[];
};

const STATE_BY_NAME: ReadonlyMap<string, string> = new Map([
  ['alabama', 'AL'],
  ['alaska', 'AK'],
  ['arizona', 'AZ'],
  ['arkansas', 'AR'],
  ['california', 'CA'],
  ['colorado', 'CO'],
  ['connecticut', 'CT'],
  ['delaware', 'DE'],
  ['district of columbia', 'DC'],
  ['florida', 'FL'],
  ['georgia', 'GA'],
  ['hawaii', 'HI'],
  ['idaho', 'ID'],
  ['illinois', 'IL'],
  ['indiana', 'IN'],
  ['iowa', 'IA'],
  ['kansas', 'KS'],
  ['kentucky', 'KY'],
  ['louisiana', 'LA'],
  ['maine', 'ME'],
  ['maryland', 'MD'],
  ['massachusetts', 'MA'],
  ['michigan', 'MI'],
  ['minnesota', 'MN'],
  ['mississippi', 'MS'],
  ['missouri', 'MO'],
  ['montana', 'MT'],
  ['nebraska', 'NE'],
  ['nevada', 'NV'],
  ['new hampshire', 'NH'],
  ['new jersey', 'NJ'],
  ['new mexico', 'NM'],
  ['new york', 'NY'],
  ['north carolina', 'NC'],
  ['north dakota', 'ND'],
  ['ohio', 'OH'],
  ['oklahoma', 'OK'],
  ['oregon', 'OR'],
  ['pennsylvania', 'PA'],
  ['rhode island', 'RI'],
  ['south carolina', 'SC'],
  ['south dakota', 'SD'],
  ['tennessee', 'TN'],
  ['texas', 'TX'],
  ['utah', 'UT'],
  ['vermont', 'VT'],
  ['virginia', 'VA'],
  ['washington', 'WA'],
  ['west virginia', 'WV'],
  ['wisconsin', 'WI'],
  ['wyoming', 'WY'],
]);

const VALID_STATES: ReadonlySet<string> = new Set(STATE_BY_NAME.values());
const IsoDateSchema = z.iso.date();
const MAX_BYTES = 4_000_000;

const MONTHS: Readonly<Record<string, string>> = Object.freeze({
  january: '01',
  jan: '01',
  february: '02',
  feb: '02',
  march: '03',
  mar: '03',
  april: '04',
  apr: '04',
  may: '05',
  june: '06',
  jun: '06',
  july: '07',
  jul: '07',
  august: '08',
  aug: '08',
  september: '09',
  sep: '09',
  sept: '09',
  october: '10',
  oct: '10',
  november: '11',
  nov: '11',
  december: '12',
  dec: '12',
});

const FOOTNOTE_RE = /\[[^\]]+\]/gu;
const SEAT_LABEL_RE =
  /\b((?:district|place|seat|division|position|group|circuit|post|zone)\s*#?\s*(?:\d+[A-Za-z]?|[A-Z]\b)|\d+(?:st|nd|rd|th)\s+district|(?:northern|southern|central|eastern|western)\s+district|president|at[\s-]*large)\b/iu;

const UNLABELLED_MULTI_SEAT_BOARD_RE =
  /\b(?:public\s+service\s+commissioners?|corporation\s+commissioners?|railroad\s+commissioners?|public\s+utilities\s+commissioners?|board\s+of\s+(?:regents|governors|trustees))\b/iu;

const ACTING_OR_INTERIM_RE = /\b(?:acting|interim|designate|pro\s+tem)\b/iu;
const BLANK_OR_VACANT_RE = /^(?:vacant|vacancy|none|n\/a|tbd|tba|unknown|—|–|-|\s*)$/iu;

function resolveStateCode(raw: string): string | null {
  const cleaned = words(raw)
    .replace(FOOTNOTE_RE, '')
    .replace(/^(?:state|commonwealth)\s+of\s+/iu, '')
    .trim();
  const upper = cleaned.toUpperCase();
  if (VALID_STATES.has(upper)) return upper;
  return STATE_BY_NAME.get(cleaned.toLowerCase()) ?? null;
}

function parseParty(raw: string | null | undefined): StatewideParty | null {
  if (!raw) return null;
  const cleaned = words(raw).replace(FOOTNOTE_RE, '').toLowerCase();
  if (/^(?:d|dem|democrat|democratic|dfl|democratic-farmer-labor)\b/u.test(cleaned)) {
    return 'democratic';
  }
  if (/^(?:r|rep|republican|gop)\b/u.test(cleaned)) {
    return 'republican';
  }
  if (/^(?:i|ind|independent|nonpartisan)\b/u.test(cleaned)) {
    return 'independent';
  }
  if (/^(?:l|lib|libertarian|g|green|prog|progressive|wf|working\s+families)\b/u.test(cleaned)) {
    return 'other';
  }
  return null;
}

/** Parses an ISO date (`YYYY-MM-DD`) or English calendar date (`January 11, 2027`). */
export function parseStatewideDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = words(raw).replace(FOOTNOTE_RE, '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/u.test(cleaned)) {
    return IsoDateSchema.safeParse(cleaned).success ? cleaned : null;
  }
  const m = /\b([A-Za-z]{3,9})\.?\s+(\d{1,2}),\s*(\d{4})\b/u.exec(cleaned);
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const month = MONTHS[m[1].toLowerCase()];
  if (!month) return null;
  const iso = `${m[3]}-${month}-${String(Number(m[2])).padStart(2, '0')}`;
  return IsoDateSchema.safeParse(iso).success ? iso : null;
}

function parseElectionYear(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const m = /\b(20\d{2})\b/u.exec(raw);
  if (!m?.[1]) return null;
  const year = Number(m[1]);
  return year >= 2024 && year <= 2040 ? year : null;
}

function extractSeatFromOffice(office: string): string | null {
  const m = SEAT_LABEL_RE.exec(office);
  return m?.[1] ? words(m[1]) : null;
}

/**
 * Returns true when an office row represents an unlabelled multi-seat board seat that cannot be
 * safely assigned by table row order (such as Alabama Public Service Commissioners with no Place
 * or President designation).
 */
export function isUnlabelledMultiSeatRow(
  state: string,
  office: string,
  seat: string | null,
): boolean {
  if (seat !== null) return false;
  if (state === 'AL' && /public\s+service\s+commission/iu.test(office)) return true;
  // Any pluralized multi-seat commission/board row lacking a seat/district/place label
  return UNLABELLED_MULTI_SEAT_BOARD_RE.test(office);
}

function cleanAndValidatePerson(rawName: string):
  | {
      readonly ok: true;
      readonly holder: HolderName;
    }
  | {
      readonly ok: false;
      readonly reason: StatewideListRejection['reason'];
      readonly detail: string;
    } {
  const cleaned = words(rawName).replace(FOOTNOTE_RE, '').trim();
  if (cleaned === '' || BLANK_OR_VACANT_RE.test(cleaned)) {
    return { ok: false, reason: 'blank_or_vacant', detail: 'Row is blank or marked vacant.' };
  }
  if (looksPersonal(cleaned)) {
    return {
      ok: false,
      reason: 'pii_detected',
      detail: 'Personal contact data detected in name cell.',
    };
  }
  if (ACTING_OR_INTERIM_RE.test(cleaned)) {
    return { ok: false, reason: 'acting_or_interim', detail: 'Acting or interim holder excluded.' };
  }
  const stripped = cleaned.replace(/\s*\([^)]*\)\s*$/u, '').trim();
  const parsed = holderName(stripped);
  if (
    parsed === null ||
    parsed.first === null ||
    parsed.last === null ||
    hasUnsafeComma(stripped, parsed)
  ) {
    return { ok: false, reason: 'invalid_name', detail: `Unparseable person name: ${stripped}` };
  }
  return { ok: true, holder: parsed };
}

/**
 * Parses HTML tables from `List_of_U.S._statewide_elected_officials` into both current statewide
 * officeholders and incoming officers (identified via `elect` / `incoming` / `starts` / future
 * `took office` markers).
 */
export function parseStatewideOfficialsHtml(
  html: string,
  opts: {
    readonly sourceUrl?: string;
    readonly readOn: string;
    readonly today: string;
  },
): StatewideListParseResult {
  if (
    !IsoDateSchema.safeParse(opts.readOn).success ||
    !IsoDateSchema.safeParse(opts.today).success
  ) {
    return { current: [], incoming: [], rejected: [] };
  }
  const sourceUrl = opts.sourceUrl ?? WIKIPEDIA_STATEWIDE_PAGE_URL;
  const $ = load(html);

  const current: StatewideListedHolder[] = [];
  const incoming: IncomingStatewideOfficer[] = [];
  const rejected: StatewideListRejection[] = [];

  $('table.wikitable, table').each((_, table) => {
    const caption = words($(table).find('caption').first().text());
    const prevHeading = words($(table).prevAll('h2, h3, h4').first().text());
    const sectionState = resolveStateCode(caption) ?? resolveStateCode(prevHeading);
    const isIncomingTable = /\b(?:incoming|elect|taking\s+office)\b/iu.test(
      `${caption} ${prevHeading}`,
    );

    const headers = $(table)
      .find('tr')
      .first()
      .find('th, td')
      .toArray()
      .map((cell) => words($(cell).text()).replace(FOOTNOTE_RE, '').toLowerCase());

    const stateIdx = headers.findIndex((h) =>
      /^state(?:\s+or\s+territory)?$|^jurisdiction$/u.test(h),
    );
    const officeIdx = headers.findIndex((h) => /\b(?:office|position|title)\b/u.test(h));
    const seatIdx = headers.findIndex(
      (h, idx) => idx !== officeIdx && /\b(?:seat|district|place|division|post|zone)\b/u.test(h),
    );
    const nameIdx = headers.findIndex((h) =>
      /\b(?:name|officeholder|incumbent|official|incoming|winner)\b/u.test(h),
    );
    const partyIdx = headers.findIndex((h) => /\bparty\b/u.test(h));
    const startIdx = headers.findIndex((h) =>
      /\b(?:took\s+office|assumed\s+office|starts?\s+on|term\s+start|since)\b/u.test(h),
    );
    const nextIdx = headers.findIndex((h) =>
      /\b(?:next\s+election|term\s+expires?|election)\b/u.test(h),
    );

    if (officeIdx < 0 || nameIdx < 0) return;

    let carriedState = sectionState;
    $(table)
      .find('tr')
      .slice(1)
      .each((__, tr) => {
        const cells = $(tr).children('th, td').toArray();
        if (cells.length <= Math.max(officeIdx, nameIdx)) return;

        const rawState = stateIdx >= 0 ? words($(cells[stateIdx]).text()) : '';
        const rowState = resolveStateCode(rawState) ?? carriedState;
        if (rawState !== '' && resolveStateCode(rawState) !== null) {
          carriedState = resolveStateCode(rawState);
        }
        const rawOffice = words($(cells[officeIdx]).text()).replace(FOOTNOTE_RE, '').trim();
        const rawName = words($(cells[nameIdx]).text());
        if (rowState === null || rawOffice === '') return;

        if (looksPersonal(rawOffice)) {
          rejected.push({
            state: rowState,
            office: 'redacted',
            reason: 'pii_detected',
            detail: 'Personal contact data detected in office cell.',
          });
          return;
        }

        const rawSeatCell =
          seatIdx >= 0 && cells[seatIdx] !== undefined
            ? words($(cells[seatIdx]).text()).replace(FOOTNOTE_RE, '').trim()
            : '';
        if (rawSeatCell !== '' && looksPersonal(rawSeatCell)) {
          rejected.push({
            state: rowState,
            office: rawOffice,
            reason: 'pii_detected',
            detail: 'Personal contact data detected in seat cell.',
          });
          return;
        }
        const seat = (rawSeatCell !== '' ? rawSeatCell : null) ?? extractSeatFromOffice(rawOffice);
        if (isUnlabelledMultiSeatRow(rowState, rawOffice, seat)) {
          rejected.push({
            state: rowState,
            office: rawOffice,
            reason: 'unlabelled_multi_seat_board',
            detail:
              'Unlabelled multi-seat board row refused; never seat multi-member board officers by table order.',
          });
          return;
        }

        const isIncomingRow =
          isIncomingTable || /\((?:incoming|elect)\)|\b[\w-]+-elect\b/iu.test(rawName);
        const cleanedRawName = rawName
          .replace(/\((?:incoming|elect)\)|\b[\w-]+-elect\b/giu, '')
          .trim();

        const person = cleanAndValidatePerson(cleanedRawName);
        if (!person.ok) {
          rejected.push({
            state: rowState,
            office: rawOffice,
            reason: person.reason,
            detail: person.detail,
          });
          return;
        }

        const party = partyIdx >= 0 ? parseParty(words($(cells[partyIdx]).text())) : null;
        const parsedDate =
          startIdx >= 0 ? parseStatewideDate(words($(cells[startIdx]).text())) : null;
        const nextElectionYear =
          nextIdx >= 0 ? parseElectionYear(words($(cells[nextIdx]).text())) : null;
        const quote = `${rowState} | ${rawOffice} | ${person.holder.full}`;
        if (looksPersonal(quote)) return;

        if (isIncomingRow || (parsedDate !== null && parsedDate > opts.today)) {
          incoming.push({
            state: rowState,
            office: rawOffice,
            seat,
            holder: person.holder,
            party,
            listedStartDate: parsedDate,
            nextElectionYear,
            sourceUrl,
            quote,
            readOn: opts.readOn,
          });
        } else {
          current.push({
            state: rowState,
            office: rawOffice,
            seat,
            holder: person.holder,
            party,
            tookOffice: parsedDate,
            nextElectionYear,
            sourceUrl,
            quote,
            readOn: opts.readOn,
          });
        }
      });
  });

  return { current, incoming, rejected };
}

/**
 * Parses a structured CSV of incoming statewide officers (with columns `state`, `office`,
 * `name`/`holder`, optional `party`, `starts_on`, `next_election`). Refuses unlabelled multi-seat
 * board rows and PII.
 */
export function parseIncomingOfficersCsv(
  rawCsv: string,
  opts: { readonly sourceUrl?: string; readonly readOn: string },
): {
  readonly incoming: readonly IncomingStatewideOfficer[];
  readonly rejected: readonly StatewideListRejection[];
} {
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    return { incoming: [], rejected: [] };
  }
  const sourceUrl = opts.sourceUrl ?? WIKIPEDIA_STATEWIDE_PAGE_URL;
  const trimmed = rawCsv.replace(/^\uFEFF/u, '').trim();
  if (trimmed === '') return { incoming: [], rejected: [] };

  const records = parseCsv<Record<string, string>>(trimmed, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
    relax_column_count: true,
  });

  const incoming: IncomingStatewideOfficer[] = [];
  const rejected: StatewideListRejection[] = [];

  for (const row of records) {
    const state = resolveStateCode(row['state'] ?? '');
    const office = words(row['office'] ?? '');
    const rawName = words(row['name'] ?? row['holder'] ?? row['incoming_holder'] ?? '');
    if (state === null || office === '') continue;

    if (looksPersonal(office)) {
      rejected.push({
        state,
        office: 'redacted',
        reason: 'pii_detected',
        detail: 'Personal contact data detected in office column.',
      });
      continue;
    }

    const rawSeatCol = words(row['seat'] ?? row['district'] ?? row['place'] ?? '');
    if (rawSeatCol !== '' && looksPersonal(rawSeatCol)) {
      rejected.push({
        state,
        office,
        reason: 'pii_detected',
        detail: 'Personal contact data detected in seat column.',
      });
      continue;
    }

    const seat = (rawSeatCol !== '' ? rawSeatCol : null) ?? extractSeatFromOffice(office);
    if (isUnlabelledMultiSeatRow(state, office, seat)) {
      rejected.push({
        state,
        office,
        reason: 'unlabelled_multi_seat_board',
        detail: 'Unlabelled multi-seat board row refused.',
      });
      continue;
    }

    const person = cleanAndValidatePerson(rawName);
    if (!person.ok) {
      rejected.push({ state, office, reason: person.reason, detail: person.detail });
      continue;
    }

    const party = parseParty(row['party']);
    const listedStartDate = parseStatewideDate(row['starts_on'] ?? row['start_date']);
    const nextElectionYear = parseElectionYear(row['next_election']);
    const quote = `${state} | ${office} | ${person.holder.full}`;
    if (looksPersonal(quote)) continue;

    incoming.push({
      state,
      office,
      seat,
      holder: person.holder,
      party,
      listedStartDate,
      nextElectionYear,
      sourceUrl,
      quote,
      readOn: opts.readOn,
    });
  }

  return { incoming, rejected };
}

export type StatewideListRead =
  | { readonly kind: 'ok'; readonly data: StatewideListParseResult }
  | { readonly kind: 'failed'; readonly reason: string };

/**
 * Fetches and parses Wikipedia's statewide elected officials list via `ctx.fetcher`.
 * Returns `{ kind: 'failed' }` on network or format errors so callers preserve last-good rows.
 */
export async function readStatewideElectedList(
  ctx: RunContext,
  url: string = WIKIPEDIA_STATEWIDE_PAGE_URL,
): Promise<StatewideListRead> {
  const fetched = await fetchBody(ctx, url, {
    class: 'adapter',
    state: 'US',
    maxBytes: MAX_BYTES,
  });
  if (fetched.kind !== 'ok') {
    return { kind: 'failed', reason: fetched.kind };
  }
  const html = Buffer.from(fetched.bytes).toString('utf8');
  const parsed = parseStatewideOfficialsHtml(html, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
    today: ctx.today,
  });
  if (parsed.current.length === 0 && parsed.incoming.length === 0) {
    return { kind: 'failed', reason: 'format' };
  }
  return { kind: 'ok', data: parsed };
}
