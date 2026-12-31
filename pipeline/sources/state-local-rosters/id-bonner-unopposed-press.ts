// Bonner County, Idaho unopposed 2023 candidate list press reader (`id-bonner-unopposed-press`):
// reads the Bonner County Daily Bee 2023 candidate list
// (`https://bonnercountydailybee.com/news/2023/oct/21/bonner-county-candidate-list-2023`) strictly
// in memory (`transientStream: true`).
//
// Accuracy & provenance guards:
// - Under Idaho Code § 34-1407 / § 50-406, when the number of filed candidates does not exceed the
//   number of open positions (`candidates.length <= openPositions`), no vote is held and the lone
//   candidate(s) are declared elected. Contested races (`candidates.length > openPositions`) are
//   never seated from a candidate list.
// - Marks provenance explicitly as press (`quote` always includes `press`) and sets
//   `termEnd: '2028-01'` (four-year terms starting January 2024).
// - Oldtown position-count discrepancy guard: papers conflicted on whether Oldtown had 1 or 3 open
//   council seats. Conservatively caps Oldtown council to 1 verified open seat and holds/flags any
//   discrepancy so extra unverified Oldtown seats are never filled.
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { streamTransient } from './batch23-shared.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  hasUnsafeComma,
  holderName,
  isExplicitVacancyText,
  isTermEndBeyondReaderFloor,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnitKind } from './types.ts';

export const SOURCE_IDS = ['id-bonner-unopposed-press'] as const;

export const ID_BONNER_UNOPPOSED_PRESS_URL =
  'https://bonnercountydailybee.com/news/2023/oct/21/bonner-county-candidate-list-2023';

export const ID_BONNER_UNOPPOSED_TERM_START = '2024-01';
export const ID_BONNER_UNOPPOSED_TERM_END = '2028-01';
export const ID_BONNER_PRESS_PUBLISHED_ON = '2023-10-21';

/** Conservative verified seat cap for Oldtown council due to the 1-vs-3 discrepancy across papers. */
export const OLDTOWN_CONSERVATIVE_OPEN_SEATS = 1;

export const ID_BONNER_UNOPPOSED_PRESS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'ID',
  name: 'Bonner County Daily Bee 2023 Unopposed Candidate List',
  publisher: 'Bonner County Daily Bee',
  url: ID_BONNER_UNOPPOSED_PRESS_URL,
  hosts: ['bonnercountydailybee.com'],
  form: 'html',
  cadence: 'on_publication',
  coverage: 'partial',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-31',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'termStart',
    'termEnd',
    'selection',
    'asOf',
  ],
  notes:
    'Press candidate list for November 2023 Bonner County municipal and district elections: seats lone candidates only when filed candidates do not exceed open positions, stamps press provenance and 2028-01 term end, and conservatively guards Oldtown against the 1-vs-3 seat-count discrepancy.',
};

const MAX_HTML_BYTES = 2_000_000;

const NUMBER_WORDS: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
};

const BONNER_CITIES: ReadonlySet<string> = new Set([
  'clark fork',
  'dover',
  'east hope',
  'hope',
  'kootenai',
  'oldtown',
  'ponderay',
  'priest river',
  'sandpoint',
]);

const HONORIFIC_RE = /^(?:(?:Dr|Mr|Mrs|Ms|Miss|Hon|Rev)\.?\s+)+/iu;

const CANDIDATE_NOTE_RE =
  /\s*(?:\((?:incumbent|write-?in|unopposed|appointed)\)|,\s*(?:incumbent|unopposed))\s*$/giu;

export type BonnerPressRace = {
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly seat: string | null;
  readonly openPositions: number;
  readonly candidates: readonly string[];
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function parseSeatCount(raw: string): number | null {
  const numeric =
    /\b(\d+)\s*(?:open\s+)?(?:seats?|positions?|openings?|spots?|vacancies?)\b/iu.exec(raw);
  if (numeric?.[1] !== undefined) {
    const n = Number(numeric[1]);
    return Number.isInteger(n) && n >= 1 && n <= 9 ? n : null;
  }
  const wordMatch =
    /\b(one|two|three|four|five|six)\s+(?:open\s+)?(?:seats?|positions?|openings?|spots?)\b/iu.exec(
      raw,
    );
  if (wordMatch?.[1] !== undefined) {
    return NUMBER_WORDS[wordMatch[1].toLowerCase()] ?? null;
  }
  const parenNum = /\(\s*(\d+)\s*\)/u.exec(raw);
  if (parenNum?.[1] !== undefined) {
    const n = Number(parenNum[1]);
    return Number.isInteger(n) && n >= 1 && n <= 9 ? n : null;
  }
  return null;
}

function classifyBonnerUnit(rawHeading: string): {
  readonly name: string;
  readonly kind: DirectoryUnitKind;
} | null {
  const cleaned = words(rawHeading)
    .replace(/[:–—-]+$/u, '')
    .trim();
  if (cleaned === '' || cleaned.length > 90) return null;

  const cityPrefix = /^city\s+of\s+([A-Za-z][A-Za-z .'-]+)$/iu.exec(cleaned);
  if (cityPrefix?.[1] !== undefined) {
    const cityName = words(cityPrefix[1]);
    return { name: cityName, kind: 'city' };
  }

  const lower = cleaned.toLowerCase();
  if (BONNER_CITIES.has(lower)) {
    return { name: cleaned, kind: 'city' };
  }

  if (/\bschool\s+district\b/iu.test(cleaned)) {
    return { name: cleaned, kind: 'school_district' };
  }

  if (
    /\b(?:fire|water|sewer|library|highway|cemetery|recreation|hospital|ambulance|aquifer|soil|conservation|flood|port|sanitary)\b.*\bdistrict\b/iu.test(
      cleaned,
    )
  ) {
    return { name: cleaned, kind: 'special_district' };
  }

  return null;
}

function parseRaceHeader(
  raw: string,
  unitKind: DirectoryUnitKind,
): {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly seat: string | null;
  readonly openPositions: number;
  readonly inlineCandidates: string;
} | null {
  const cleaned = words(raw);
  if (cleaned === '') return null;

  const colonIdx = cleaned.indexOf(':');
  const headerPart = colonIdx >= 0 ? words(cleaned.slice(0, colonIdx)) : cleaned;
  const inlineCandidates = colonIdx >= 0 ? words(cleaned.slice(colonIdx + 1)) : '';

  const seatMatch =
    /\b((?:subdistrict|zone|seat|position|district|ward)\s*(?:#\s*)?[a-z0-9-]+)\b/iu.exec(
      headerPart,
    );
  const seat = seatMatch?.[1] !== undefined ? words(seatMatch[1]) : null;
  const parsedSeats = parseSeatCount(headerPart);

  if (/\bmayor\b/iu.test(headerPart)) {
    return {
      officeTitle: 'Mayor',
      bodyName: null,
      seat: null,
      openPositions: parsedSeats ?? 1,
      inlineCandidates,
    };
  }
  if (/\b(?:city\s+)?council\b/iu.test(headerPart)) {
    return {
      officeTitle: 'Councilmember',
      bodyName: 'City Council',
      seat,
      openPositions: parsedSeats ?? 1,
      inlineCandidates,
    };
  }
  if (/\bcommissioner\b/iu.test(headerPart)) {
    return {
      officeTitle: 'Commissioner',
      bodyName: 'Board of Commissioners',
      seat,
      openPositions: parsedSeats ?? 1,
      inlineCandidates,
    };
  }
  if (/\btrustee\b/iu.test(headerPart)) {
    return {
      officeTitle: 'Trustee',
      bodyName: unitKind === 'school_district' ? 'Board of Trustees' : 'Board of Trustees',
      seat,
      openPositions: parsedSeats ?? 1,
      inlineCandidates,
    };
  }
  if (/\bdirector\b/iu.test(headerPart)) {
    return {
      officeTitle: 'Director',
      bodyName: 'Board of Directors',
      seat,
      openPositions: parsedSeats ?? 1,
      inlineCandidates,
    };
  }
  return null;
}

function splitCandidateList(raw: string): string[] {
  const cleaned = words(raw);
  if (cleaned === '' || /\bno\s+candidates?\s+filed\b|\bnone\s+filed\b/iu.test(cleaned)) {
    return [];
  }
  return cleaned
    .split(/\s*(?:;|,|\band\b)\s*/iu)
    .map((part) => words(part.replace(CANDIDATE_NOTE_RE, '').replace(HONORIFIC_RE, '')))
    .filter((part) => part !== '' && !isExplicitVacancyText(part));
}

/**
 * Extracts structured race blocks (unit, office, open seat count, and filed candidates) from the
 * Bonner County Daily Bee 2023 candidate list HTML.
 */
export function parseBonnerCandidateRacesHtml(html: string): readonly BonnerPressRace[] {
  const $ = load(html);
  $('script, style, noscript, svg, nav, header, footer, aside').remove();
  $('br').replaceWith('\n');
  $('h1, h2, h3, h4, h5, h6, p, li, tr, div').each((_idx, el) => {
    $(el).prepend('\n');
    $(el).append('\n');
  });

  const root = $('article, .article-body, .entry-content, main, body').first();
  const lines = (root.length > 0 ? root.text() : $.root().text())
    .split(/\r?\n/u)
    .map((line) => words(line))
    .filter((line) => line !== '');

  const races: BonnerPressRace[] = [];
  let currentUnit: { readonly name: string; readonly kind: DirectoryUnitKind } | null = null;
  let activeRace: {
    unitName: string;
    unitKind: DirectoryUnitKind;
    officeTitle: string;
    bodyName: string | null;
    seat: string | null;
    openPositions: number;
    candidates: string[];
  } | null = null;

  const flushRace = () => {
    if (activeRace !== null) {
      races.push({ ...activeRace, candidates: [...activeRace.candidates] });
      activeRace = null;
    }
  };

  for (const line of lines) {
    const unitHit = classifyBonnerUnit(line);
    if (unitHit !== null) {
      flushRace();
      currentUnit = unitHit;
      continue;
    }

    if (currentUnit === null) continue;

    const raceHit = parseRaceHeader(line, currentUnit.kind);
    if (raceHit !== null) {
      flushRace();
      activeRace = {
        unitName: currentUnit.name,
        unitKind: currentUnit.kind,
        officeTitle: raceHit.officeTitle,
        bodyName: raceHit.bodyName,
        seat: raceHit.seat,
        openPositions: raceHit.openPositions,
        candidates:
          raceHit.inlineCandidates !== '' ? splitCandidateList(raceHit.inlineCandidates) : [],
      };
      continue;
    }

    if (activeRace !== null) {
      if (/\bno\s+candidates?\s+filed\b|\bnone\s+filed\b/iu.test(line)) {
        continue;
      }
      const names = splitCandidateList(line);
      for (const candidate of names) {
        if (holderName(candidate) !== null) {
          activeRace.candidates.push(candidate);
        }
      }
    }
  }
  flushRace();
  return races;
}

export type ParseBonnerUnopposedResult = {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
  readonly skippedContested: number;
  readonly heldOldtownDiscrepancy: number;
  readonly droppedContact: number;
};

function isOldtownCouncilRace(race: BonnerPressRace): boolean {
  return (
    race.unitKind === 'city' &&
    race.unitName.toLowerCase() === 'oldtown' &&
    /\bcouncil\b/iu.test(`${race.officeTitle} ${race.bodyName ?? ''}`)
  );
}

/**
 * Evaluates parsed Bonner County 2023 candidate races (or raw HTML) and emits `DirectoryRow`
 * records ONLY for unopposed lone candidates where `candidates.length <= openPositions`.
 *
 * Enforces:
 * - Press provenance (`quote` always contains `press`) and `termEnd: '2028-01'`.
 * - Conservative Oldtown 1-vs-3 position-count discrepancy guard so unverified Oldtown seats are
 *   never filled.
 */
export function parseIdBonnerUnopposedPress(
  racesOrHtml: string | readonly BonnerPressRace[],
  opts: { readonly readOn: string; readonly sourceUrl?: string },
): ParseBonnerUnopposedResult {
  const sourceUrl = opts.sourceUrl ?? ID_BONNER_UNOPPOSED_PRESS_URL;
  const races =
    typeof racesOrHtml === 'string' ? parseBonnerCandidateRacesHtml(racesOrHtml) : racesOrHtml;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let skippedContested = 0;
  let heldOldtownDiscrepancy = 0;

  if (isTermEndBeyondReaderFloor(ID_BONNER_UNOPPOSED_TERM_END, opts.readOn)) {
    return {
      rows: [],
      unread: [
        `Bonner County 2023 press unopposed list expired (termEnd ${ID_BONNER_UNOPPOSED_TERM_END})`,
      ],
      skippedContested: 0,
      heldOldtownDiscrepancy: 0,
      droppedContact: 0,
    };
  }

  for (const race of races) {
    const cleanCandidates = race.candidates
      .map((raw) => words(raw.replace(CANDIDATE_NOTE_RE, '').replace(HONORIFIC_RE, '')))
      .filter((c) => c !== '' && !looksPersonal(c) && !isExplicitVacancyText(c));

    if (cleanCandidates.length === 0) {
      unread.push(
        `Bonner County press | ${race.unitName} ${race.officeTitle}: no candidates filed`,
      );
      continue;
    }

    // TRAP: Oldtown has a documented 1-vs-3 position-count discrepancy across newspapers.
    // Conservatively cap verified open council seats at 1 and flag/hold extra unverified seats.
    let effectiveOpenPositions = race.openPositions;
    if (isOldtownCouncilRace(race) && race.openPositions > OLDTOWN_CONSERVATIVE_OPEN_SEATS) {
      unread.push(
        `Bonner County press | Oldtown ${race.officeTitle}: position-count discrepancy (1 vs ${String(race.openPositions)} across papers); capped conservatively at ${String(OLDTOWN_CONSERVATIVE_OPEN_SEATS)} seat`,
      );
      effectiveOpenPositions = OLDTOWN_CONSERVATIVE_OPEN_SEATS;
      if (cleanCandidates.length > OLDTOWN_CONSERVATIVE_OPEN_SEATS) {
        heldOldtownDiscrepancy += cleanCandidates.length;
        unread.push(
          `Bonner County press | Oldtown ${race.officeTitle}: held ${String(cleanCandidates.length)} candidates due to 1-vs-3 seat discrepancy`,
        );
        continue;
      }
    }

    if (cleanCandidates.length > effectiveOpenPositions) {
      skippedContested += 1;
      unread.push(
        `Bonner County press | ${race.unitName} ${race.officeTitle}: contested (${String(cleanCandidates.length)} candidates for ${String(effectiveOpenPositions)} seat${effectiveOpenPositions === 1 ? '' : 's'})`,
      );
      continue;
    }

    for (const candidateName of cleanCandidates) {
      const holder = holderName(candidateName);
      if (
        holder === null ||
        holder.first === null ||
        holder.last === null ||
        hasUnsafeComma(candidateName, holder)
      ) {
        unread.push(`Bonner County press | ${race.unitName}: unparsed candidate name`);
        continue;
      }

      const personId = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
      const dedupeKey = `${race.unitKind}|${race.unitName.toLowerCase()}|${race.officeTitle}|${race.seat ?? ''}|${personId}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const quoteParts = [
        'press',
        'Bonner County Daily Bee 2023 candidate list',
        `${race.unitName} (Bonner County)`,
        race.officeTitle,
        race.seat,
        `unopposed (${String(cleanCandidates.length)}/${String(effectiveOpenPositions)})`,
        holder.full,
        `term ends ${ID_BONNER_UNOPPOSED_TERM_END}`,
      ].filter((part): part is string => part !== null && part !== '');

      rows.push(
        directoryRow({
          directory: ID_BONNER_UNOPPOSED_PRESS.key,
          unit: {
            state: 'ID',
            name: race.unitName,
            kind: race.unitKind,
            county: 'Bonner County',
          },
          officeTitle: race.officeTitle,
          bodyName: race.bodyName,
          seat: race.seat,
          holder,
          termStart: ID_BONNER_UNOPPOSED_TERM_START,
          termEnd: ID_BONNER_UNOPPOSED_TERM_END,
          selection: 'elected',
          sourceUrl,
          quote: words(quoteParts.join(' | ')),
          readOn: opts.readOn,
          asOf: ID_BONNER_PRESS_PUBLISHED_ON,
        }),
      );
    }
  }

  rows.sort((a, b) =>
    byteOrder(
      `${a.unit.name}|${a.officeTitle ?? ''}|${a.seat ?? ''}|${a.holder?.full ?? ''}`,
      `${b.unit.name}|${b.officeTitle ?? ''}|${b.seat ?? ''}|${b.holder?.full ?? ''}`,
    ),
  );
  const cleaned = cleanRows(rows);
  return {
    rows: cleaned.rows,
    unread: withoutContact(unread),
    skippedContested,
    heldOldtownDiscrepancy,
    droppedContact: cleaned.droppedContact,
  };
}

/**
 * Streams the Bonner County Daily Bee 2023 candidate list strictly in memory and seats unopposed
 * lone candidates with explicit press provenance and `termEnd: '2028-01'`.
 */
export async function readIdBonnerUnopposedPress(ctx: RunContext): Promise<DirectoryRead> {
  const directory = ID_BONNER_UNOPPOSED_PRESS.key;
  const res = await streamTransient(ctx, ID_BONNER_UNOPPOSED_PRESS_URL, 'ID', MAX_HTML_BYTES);
  if (res.kind !== 'ok') {
    return readFailure(directory, res);
  }

  const parsed = parseIdBonnerUnopposedPress(res.bytes.toString('utf8'), {
    readOn: ctx.today,
    sourceUrl: res.finalUrl,
  });

  if (parsed.rows.length === 0) {
    return { kind: 'format', directory, url: res.finalUrl };
  }

  return {
    kind: 'ok',
    directory,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, 1, parsed.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}
