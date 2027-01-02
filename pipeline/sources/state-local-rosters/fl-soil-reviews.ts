// Florida Soil and Water Conservation District (SWCD) published state performance review reader
// (Chapter 582, F.S., s. 189.0695, F.S.).
//
// Each published review prints Table Figure 2 listing the five numbered supervisor seats (1-5)
// with chronological holders and a source line.
//
// Strict verification guards:
// 1. Every name parsed from a review table is recorded ONLY as a dated lead (`asOf: '2024-04-01'`,
//    `isLead: true`, `publishedAsHolder: false`) — NEVER shown as a sitting holder without a newer
//    2024+ official record or certified election winner.
// 2. When a table line prints earlier and later holders together, only the latest holder at the
//    end of the chronological sequence is recorded.
// 3. Narrow cells containing initials (e.g. Escambia) are resolved ONLY through the table's own
//    legend; unresolved initials are withheld rather than guessed.
// 4. Statutory election schedule (s. 582.18(1), s. 582.19(2), F.S.):
//      - Seats 2 and 4: elected in 2024 and 2028 (4-year terms)
//      - Seats 1, 3, and 5: elected in 2026 and 2030 (4-year terms, assuming office on the first
//        Tuesday after the first Monday in January following the election)
//      - Appointed seats: stand at the next general election.
import { looksPersonal, nameKey } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import { cleanRows, countsOf, directoryRow, holderName, withoutContact, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';

export const SOURCE_IDS = ['fl-swcd-reviews'] as const;

export const FL_SWCD_REVIEWS_KEY = 'fl-swcd-reviews';
export const FL_SWCD_REVIEWS_AS_OF = '2024-04-01';
export const FL_SWCD_REVIEWS_INDEX_URL =
  'https://oppaga.fl.gov/ProgramSummary/ProgramDetail?programNumber=5108';

export const FL_SWCD_REVIEWS: DirectorySource = {
  key: FL_SWCD_REVIEWS_KEY,
  state: 'FL',
  name: 'Florida Soil and Water Conservation District Performance Reviews',
  publisher: 'Florida Office of Program Policy Analysis and Government Accountability (OPPAGA)',
  url: FL_SWCD_REVIEWS_INDEX_URL,
  hosts: ['oppaga.fl.gov'],
  form: 'pdf',
  cadence: 'on_publication',
  terms: {
    decision: 'allow',
    url: 'https://oppaga.fl.gov/',
    sentence:
      'Official Florida legislative performance reviews of Soil and Water Conservation Districts published as public records under Florida law.',
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection', 'electionYears', 'asOf'],
  notes:
    'Reads Table Figure 2 from published Florida SWCD reviews as April 2024 leads with statutory per-seat election cycles (seats 2 & 4 in 2024/2028; seats 1, 3, 5 in 2026/2030). Never publishes a review lead as a sitting holder without corroboration from a newer 2024+ official record or certified winner.',
};

export type FlSwcdReviewCatalogEntry = {
  readonly district: string;
  readonly seats: 5;
  readonly lacksCurrentSource: boolean;
  readonly notesVacancies: boolean;
};

/**
 * The 24 Florida SWCD boards (120 seats) reviewed without an existing holder source plus Santa Fe,
 * matching the published state review audit.
 */
export const FL_SWCD_REVIEW_CATALOG: readonly FlSwcdReviewCatalogEntry[] = Object.freeze([
  { district: 'Broward', seats: 5, lacksCurrentSource: true, notesVacancies: true },
  { district: 'Chipola River', seats: 5, lacksCurrentSource: true, notesVacancies: true },
  { district: 'Choctawhatchee River', seats: 5, lacksCurrentSource: true, notesVacancies: true },
  { district: 'Escambia', seats: 5, lacksCurrentSource: true, notesVacancies: true },
  { district: 'Franklin', seats: 5, lacksCurrentSource: true, notesVacancies: true },
  { district: 'Gadsden', seats: 5, lacksCurrentSource: true, notesVacancies: true },
  { district: 'Hamilton', seats: 5, lacksCurrentSource: true, notesVacancies: true },
  { district: 'Hardee', seats: 5, lacksCurrentSource: true, notesVacancies: true },
  { district: 'Jackson', seats: 5, lacksCurrentSource: true, notesVacancies: true },
  { district: 'Jefferson', seats: 5, lacksCurrentSource: true, notesVacancies: true },
  { district: 'Leon', seats: 5, lacksCurrentSource: true, notesVacancies: true },
  { district: 'Manatee River', seats: 5, lacksCurrentSource: true, notesVacancies: true },
  { district: 'Nassau', seats: 5, lacksCurrentSource: true, notesVacancies: true },
  { district: 'Orange', seats: 5, lacksCurrentSource: true, notesVacancies: true },
  { district: 'Orange Hill', seats: 5, lacksCurrentSource: true, notesVacancies: true },
  { district: 'Peace River', seats: 5, lacksCurrentSource: true, notesVacancies: true },
  { district: 'Putnam', seats: 5, lacksCurrentSource: true, notesVacancies: true },
  { district: 'Sarasota', seats: 5, lacksCurrentSource: true, notesVacancies: true },
  { district: 'Seminole', seats: 5, lacksCurrentSource: true, notesVacancies: true },
  { district: 'Suwannee', seats: 5, lacksCurrentSource: true, notesVacancies: true },
  { district: 'Tupelo', seats: 5, lacksCurrentSource: true, notesVacancies: true },
  { district: 'Volusia', seats: 5, lacksCurrentSource: true, notesVacancies: true },
  { district: 'Wakulla', seats: 5, lacksCurrentSource: true, notesVacancies: true },
  { district: 'Yellow River', seats: 5, lacksCurrentSource: true, notesVacancies: true },
  { district: 'Santa Fe', seats: 5, lacksCurrentSource: false, notesVacancies: false },
]);

export type FlSwcdSeatNumber = 1 | 2 | 3 | 4 | 5;

export type FlSwcdSeatSchedule = {
  readonly seat: FlSwcdSeatNumber;
  readonly electionYears: readonly number[];
  readonly appointedNextGeneralYear: number | null;
  readonly termStartAfterElection: (electionYear: number) => string;
};

/**
 * Computes the statutory term start date for a Florida SWCD supervisor elected in `electionYear`:
 * first Tuesday after the first Monday in January of `electionYear + 1` (s. 582.18(1)(c), F.S.).
 */
export function flSwcdTermStartDate(electionYear: number): string {
  const year = electionYear + 1;
  // Day of week of Jan 1 in UTC (0 = Sun, 1 = Mon, 2 = Tue, ...).
  const jan1Dow = new Date(Date.UTC(year, 0, 1)).getUTCDay();
  const firstMondayDay = 1 + ((8 - jan1Dow) % 7);
  const tuesdayAfterFirstMonday = firstMondayDay + 1;
  return `${String(year)}-01-${String(tuesdayAfterFirstMonday).padStart(2, '0')}`;
}

/**
 * Returns the statutory election schedule for a Florida SWCD seat (1-5).
 * Seats 2 & 4 vote in 2024 and 2028; seats 1, 3, 5 vote in 2026 and 2030.
 * An appointed seat also stands at the next general election (e.g. 2024 or 2026).
 */
export function flSwcdSeatSchedule(
  seat: FlSwcdSeatNumber,
  opts: { readonly appointed?: boolean; readonly reviewYear?: number } = {},
): FlSwcdSeatSchedule {
  const baseYears = seat === 2 || seat === 4 ? [2024, 2028] : [2026, 2030];
  const reviewYear = opts.reviewYear ?? 2024;
  const nextGeneral = reviewYear % 2 === 0 ? reviewYear : reviewYear + 1;
  const appointedNextGeneralYear = opts.appointed ? nextGeneral : null;
  const electionYears =
    appointedNextGeneralYear !== null && !baseYears.includes(appointedNextGeneralYear)
      ? [...baseYears, appointedNextGeneralYear].sort((a, b) => a - b)
      : baseYears;

  return {
    seat,
    electionYears,
    appointedNextGeneralYear,
    termStartAfterElection: flSwcdTermStartDate,
  };
}

export type FlSwcdSeatLead = {
  readonly district: string;
  readonly seat: FlSwcdSeatNumber;
  readonly holder: HolderName | null;
  readonly vacant: boolean;
  readonly appointed: boolean;
  readonly electionYears: readonly number[];
  readonly asOf: string;
  readonly isLead: true;
  readonly publishedAsHolder: false;
  readonly sourceLine: string | null;
  readonly unresolvedInitials: string | null;
  readonly quote: string;
};

export type FlSwcdReviewParseResult = {
  readonly district: string;
  readonly leads: readonly FlSwcdSeatLead[];
  readonly sourceLine: string | null;
  readonly legendEntries: Readonly<Record<string, string>>;
};

export type FlSwcdCorroboratingRecord = {
  readonly district: string;
  readonly seat: FlSwcdSeatNumber;
  readonly holderName: string;
  readonly recordDate: string;
  readonly kind: 'election_winner' | 'official_roster' | 'board_minutes';
  readonly sourceUrl: string;
};

export type FlSwcdResolvedSeat = {
  readonly district: string;
  readonly seat: FlSwcdSeatNumber;
  readonly holder: HolderName | null;
  readonly publishedAsHolder: boolean;
  readonly electionYears: readonly number[];
  readonly reason:
    | 'corroborated_winner'
    | 'corroborated_same_person'
    | 'lead_only_uncorroborated'
    | 'lead_expired_after_term_handover'
    | 'vacant';
  readonly asOf: string;
};

const SEAT_LINE_RE = /^(?:Seat|Group|Subdivision)\s*#?\s*([1-5])\s*[:|\-\u2013\t]\s*(.+)$/i;
const SOURCE_LINE_RE = /^Source\s*:\s*(.+)$/i;
const LEGEND_PAIR_RE =
  /\b([A-Z]{2,3}|(?:[A-Z]\.){2,3})\s*(?:=|:|-)\s*([A-Z][a-zA-Z.'-]+(?:\s+[A-Z][a-zA-Z.'-]+){1,3})\b/g;
const VACANT_RE = /\b(?:vacant|unfilled|open seat|no supervisor|none|n\/a)\b/i;
const APPOINTED_RE = /\b(?:appointed|appt\.?)\b/i;
const INITIALS_ONLY_RE = /^(?:[A-Z]\.?){2,3}$/;

function normalizeInitialsKey(raw: string): string {
  return raw.replace(/\./g, '').trim().toUpperCase();
}

function parseLegend(lines: readonly string[]): Record<string, string> {
  const legend: Record<string, string> = {};
  for (const line of lines) {
    for (const match of line.matchAll(LEGEND_PAIR_RE)) {
      const code = match[1];
      const full = match[2];
      if (!code || !full) continue;
      if (looksPersonal(full)) continue;
      legend[normalizeInitialsKey(code)] = words(full);
    }
  }
  return legend;
}

function stripParentheticalNotes(raw: string): string {
  return words(
    raw
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\b(?:19|20)\d{2}\s*(?:[-–—to]+\s*(?:(?:19|20)\d{2}|present|current))?/gi, ' ')
      .replace(/\b(?:elected|appointed|resigned|removed|term|seat|group)\b/gi, ' ')
      .replace(/[;,]+$/g, ''),
  );
}

/**
 * Splits a Figure 2 seat timeline cell into chronological segments and returns the final entry.
 */
function extractLatestSegment(rawTimeline: string): string {
  const segments = rawTimeline
    .split(/\s*(?:->|→|\||;|\/|\bthen\b)\s*/i)
    .map((s) => words(s))
    .filter((s) => s !== '');
  return segments[segments.length - 1] ?? '';
}

/**
 * Parses Table Figure 2 text from a published Florida SWCD performance review.
 * Emits one April 2024 lead per numbered seat found (1-5) with statutory election years.
 */
export function parseFlSoilReviewTable(
  text: string,
  opts: {
    readonly district: string;
    readonly asOf?: string;
    readonly legend?: Readonly<Record<string, string>>;
  },
): FlSwcdReviewParseResult {
  const lines = text
    .split(/\r?\n/)
    .map((l) => words(l))
    .filter((l) => l !== '');

  const parsedLegend = parseLegend(lines);
  const legend: Record<string, string> = { ...parsedLegend };
  if (opts.legend !== undefined) {
    for (const [k, v] of Object.entries(opts.legend)) {
      legend[normalizeInitialsKey(k)] = words(v);
    }
  }

  let sourceLine: string | null = null;
  for (const line of lines) {
    const srcMatch = SOURCE_LINE_RE.exec(line);
    if (srcMatch?.[1]) {
      sourceLine = words(srcMatch[1]);
    }
  }

  const bySeat = new Map<FlSwcdSeatNumber, FlSwcdSeatLead>();
  const asOf = opts.asOf ?? FL_SWCD_REVIEWS_AS_OF;

  for (const line of lines) {
    const match = SEAT_LINE_RE.exec(line);
    if (!match?.[1] || !match[2]) continue;
    const seatNum = Number(match[1]) as FlSwcdSeatNumber;
    const rawTimeline = match[2];
    const latestRaw = extractLatestSegment(rawTimeline);
    const appointed = APPOINTED_RE.test(latestRaw);
    const schedule = flSwcdSeatSchedule(seatNum, { appointed });

    if (latestRaw === '' || VACANT_RE.test(latestRaw)) {
      bySeat.set(seatNum, {
        district: opts.district,
        seat: seatNum,
        holder: null,
        vacant: true,
        appointed: false,
        electionYears: schedule.electionYears,
        asOf,
        isLead: true,
        publishedAsHolder: false,
        sourceLine,
        unresolvedInitials: null,
        quote: `${opts.district} SWCD Seat ${String(seatNum)}: vacant`,
      });
      continue;
    }

    const cleanedCandidate = stripParentheticalNotes(latestRaw);
    let resolvedName: string | null = cleanedCandidate;
    let unresolvedInitials: string | null = null;

    if (INITIALS_ONLY_RE.test(cleanedCandidate)) {
      const fromLegend = legend[normalizeInitialsKey(cleanedCandidate)];
      if (fromLegend !== undefined) {
        resolvedName = fromLegend;
      } else {
        resolvedName = null;
        unresolvedInitials = cleanedCandidate;
      }
    }

    const parsedHolder =
      resolvedName !== null && !looksPersonal(resolvedName) ? holderName(resolvedName) : null;

    bySeat.set(seatNum, {
      district: opts.district,
      seat: seatNum,
      holder: parsedHolder,
      vacant: false,
      appointed,
      electionYears: schedule.electionYears,
      asOf,
      isLead: true,
      publishedAsHolder: false,
      sourceLine,
      unresolvedInitials,
      quote: `${opts.district} SWCD Seat ${String(seatNum)}: ${parsedHolder?.full ?? 'withheld'}`,
    });
  }

  const leads = ([1, 2, 3, 4, 5] as const)
    .map((n) => bySeat.get(n))
    .filter((entry): entry is FlSwcdSeatLead => entry !== undefined);

  return {
    district: opts.district,
    leads,
    sourceLine,
    legendEntries: legend,
  };
}

/**
 * Resolves whether a Florida SWCD review lead may be published as a sitting holder given a
 * corroborating official record from 2024 or later.
 *
 * Never publishes a review lead without a newer official paper. For seats 1, 3, and 5 on or after
 * the January handover following the 2026 election, requires a post-2026-election winner or roster.
 */
export function corroborateFlSoilLead(
  lead: FlSwcdSeatLead,
  newerRecord: FlSwcdCorroboratingRecord | null,
  referenceDate: string,
): FlSwcdResolvedSeat {
  if (lead.vacant && newerRecord === null) {
    return {
      district: lead.district,
      seat: lead.seat,
      holder: null,
      publishedAsHolder: false,
      electionYears: lead.electionYears,
      reason: 'vacant',
      asOf: lead.asOf,
    };
  }

  if (newerRecord === null || newerRecord.recordDate <= lead.asOf) {
    return {
      district: lead.district,
      seat: lead.seat,
      holder: null,
      publishedAsHolder: false,
      electionYears: lead.electionYears,
      reason: 'lead_only_uncorroborated',
      asOf: lead.asOf,
    };
  }

  // Seats 1, 3, and 5 change hands on the first Tuesday after the first Monday in January after 2026.
  const oddSeatHandover = flSwcdTermStartDate(2026);
  const isOddSeat = lead.seat === 1 || lead.seat === 3 || lead.seat === 5;
  if (isOddSeat && referenceDate >= oddSeatHandover && newerRecord.recordDate < '2026-11-03') {
    return {
      district: lead.district,
      seat: lead.seat,
      holder: null,
      publishedAsHolder: false,
      electionYears: lead.electionYears,
      reason: 'lead_expired_after_term_handover',
      asOf: newerRecord.recordDate,
    };
  }

  const verifiedHolder = holderName(newerRecord.holderName);
  if (verifiedHolder === null) {
    return {
      district: lead.district,
      seat: lead.seat,
      holder: null,
      publishedAsHolder: false,
      electionYears: lead.electionYears,
      reason: 'lead_only_uncorroborated',
      asOf: lead.asOf,
    };
  }

  if (newerRecord.kind === 'election_winner') {
    return {
      district: lead.district,
      seat: lead.seat,
      holder: verifiedHolder,
      publishedAsHolder: true,
      electionYears: lead.electionYears,
      reason: 'corroborated_winner',
      asOf: newerRecord.recordDate,
    };
  }

  const samePerson =
    lead.holder !== null &&
    nameKey(lead.holder.first, lead.holder.last) ===
      nameKey(verifiedHolder.first, verifiedHolder.last);

  return {
    district: lead.district,
    seat: lead.seat,
    holder: verifiedHolder,
    publishedAsHolder: true,
    electionYears: lead.electionYears,
    reason: samePerson ? 'corroborated_same_person' : 'corroborated_winner',
    asOf: newerRecord.recordDate,
  };
}

/**
 * Converts parsed Florida SWCD review leads into clean DirectoryRow records (metadata/schedule
 * rows with `holder: null` unless explicitly corroborated, enforcing the lead-only guard).
 */
export function toFlSoilScheduleDirectoryRows(
  parsed: FlSwcdReviewParseResult,
  opts: {
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly corroborated?: readonly FlSwcdResolvedSeat[];
  },
): readonly DirectoryRow[] {
  const corroboratedBySeat = new Map<FlSwcdSeatNumber, FlSwcdResolvedSeat>();
  for (const row of opts.corroborated ?? []) {
    if (row.publishedAsHolder && row.holder !== null) {
      corroboratedBySeat.set(row.seat, row);
    }
  }

  const rawRows: DirectoryRow[] = parsed.leads.map((lead) => {
    const resolved = corroboratedBySeat.get(lead.seat);
    return directoryRow({
      directory: FL_SWCD_REVIEWS_KEY,
      unit: {
        state: 'FL',
        name: `${parsed.district} Soil and Water Conservation District`,
        kind: 'special_district',
        county: null,
      },
      officeTitle: `${parsed.district} Soil and Water Conservation District Supervisor`,
      bodyName: `${parsed.district} Soil and Water Conservation District`,
      seat: `Seat ${String(lead.seat)}`,
      holder: resolved?.holder ?? null,
      selection: lead.appointed ? 'appointed' : 'elected',
      bodySize: 5,
      staggered: true,
      electionMonth: 11,
      electionYears: lead.electionYears,
      sourceUrl: opts.sourceUrl,
      quote: lead.quote,
      readOn: opts.readOn,
      asOf: resolved?.asOf ?? lead.asOf,
    });
  });

  return cleanRows(rawRows).rows;
}

/**
 * Standard `DirectoryRead` entrypoint for Florida OPPAGA Soil & Water Conservation District
 * performance reviews: reads saved review text extracts from `datasets/fl-swcd-reviews/<slug>.txt`
 * and emits schedule/metadata rows (`holder: null` unless corroborated, preserving the lead-only
 * invariant).
 */
export async function readFlSwcdReviews(ctx: RunContext): Promise<DirectoryRead> {
  const rows: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  let documents = 0;

  for (const entry of FL_SWCD_REVIEW_CATALOG) {
    const slug = entry.district
      .toLowerCase()
      .replace(/[^a-z0-9]+/gu, '-')
      .replace(/^-|-$/gu, '');
    const raw = await ctx.bucket.getBytes(`datasets/${FL_SWCD_REVIEWS_KEY}/${slug}.txt`);
    if (raw === null) continue;
    const text = new TextDecoder('utf-8').decode(raw);
    const parsed = parseFlSoilReviewTable(text, {
      district: entry.district,
      asOf: FL_SWCD_REVIEWS_AS_OF,
    });
    documents += 1;
    rows.push(
      ...toFlSoilScheduleDirectoryRows(parsed, {
        sourceUrl: FL_SWCD_REVIEWS_INDEX_URL,
        readOn: ctx.today,
      }),
    );
  }

  if (documents === 0 || rows.length === 0) {
    return { kind: 'not_found', directory: FL_SWCD_REVIEWS_KEY, url: FL_SWCD_REVIEWS_INDEX_URL };
  }
  const clean = cleanRows(rows);
  const safeUnread = withoutContact(unreadLines);
  return {
    kind: 'ok',
    directory: FL_SWCD_REVIEWS_KEY,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, safeUnread.length),
    refused: [],
    failed: [],
    unreadLines: safeUnread,
  };
}
