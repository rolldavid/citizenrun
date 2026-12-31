// Iowa 17-county Board of Supervisors canvass minutes reader (`ia-supervisor-minutes`).
//
// For odd-year Iowa city and school seats left unnamed in the statewide Clarity file (aggregate
// write-in wins), county Boards of Supervisors canvass and declare the official winners in
// meeting minutes: Tier 1 (cities) in the second week of November and Tier 2 (schools) on
// November 18-21.
//
// Strict declaration discipline:
// - Emits a seated winner ONLY when the minutes explicitly declare who was elected (`duly
//   elected`, `declared elected`, `was elected`, `elected to`, or `*`/`★` marker when the
//   document or county minutes style defines the star as elected).
// - Holds every county or contest that prints vote tallies without declaring a winner (such as
//   the seven results-only counties tracked in `held_results_only_counties`).
// - Explicitly recognizes `"no person elected"` / `"nobody was elected"` / vacancy declarations
//   and emits a vacant seat row (`holder: null, vacant: true`) instead of leaving the contest
//   ambiguous.
// - Applies the 1-year reader term-end floor (`isTermEndBeyondReaderFloor`) rather than
//   comparing `termEnd` directly against `readOn`.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { IsoDateSchema, SafeUrlSchema, looksPersonal, nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import { repoRoot } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import { parseYamlWith } from '../../lib/yaml.ts';
import { extractCanvassPdfLines } from '../state-results/county-canvass-pdf.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  isIsoDate,
  isTermEndBeyondReaderFloor,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnitKind } from './types.ts';

export const SOURCE_IDS = ['ia-supervisor-minutes'] as const;

export const IA_SUPERVISOR_MINUTES_FILE = 'data/results/ia-supervisor-canvass-minutes.yaml';

export const IA_SUPERVISOR_MINUTES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'IA',
  name: 'Iowa County Boards of Supervisors Canvass Minutes (17 Counties)',
  publisher: 'Iowa County Boards of Supervisors',
  url: 'https://www.bentoncountyia.gov/files/meetings/2025-11-12_minutes_2293.pdf',
  hosts: ['www.bentoncountyia.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-29',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'vacant',
    'termStart',
    'termEnd',
    'selection',
    'asOf',
  ],
  notes:
    'Reads county board of supervisors Tier 1 (second week of November) and Tier 2 (November 18-21) canvass minutes across 17 verified Iowa counties that declare write-in winners or explicit no-person-elected vacancies, holding the seven results-only counties that print tallies without declaring winners.',
};

// --- Registry Schema & Loader --------------------------------------------------------------------

export const IaMinutesDeclarationStyleSchema = z.enum([
  'duly_elected',
  'elected_keyword',
  'star_marker',
  'canvass_paper',
]);
export type IaMinutesDeclarationStyle = z.infer<typeof IaMinutesDeclarationStyleSchema>;

export const IaMinutesDocumentSchema = z.strictObject({
  election_year: z.int().min(2023).max(2035),
  tier: z.enum(['tier1_city', 'tier2_school', 'combined']),
  meeting_date: IsoDateSchema.nullable(),
  url: SafeUrlSchema,
  format: z.enum(['pdf', 'html', 'pdf_scan']),
});
export type IaMinutesDocument = z.infer<typeof IaMinutesDocumentSchema>;

export const IaMinutesCountyEntrySchema = z
  .strictObject({
    county: z.string().trim().min(1).max(80),
    county_fips: z.string().regex(/^19\d{3}$/u),
    declares_winners: z.literal(true),
    declaration_style: IaMinutesDeclarationStyleSchema,
    nameless_council_2025: z.int().min(0),
    nameless_council_2023: z.int().min(0),
    nameless_mayors: z.int().min(0),
    nameless_other: z.int().min(0),
    documents: z.array(IaMinutesDocumentSchema).min(1),
    notes: z.string().trim().min(1).max(500),
  })
  .superRefine((entry, ctx) => {
    if (looksPersonal(entry.notes)) {
      ctx.addIssue({
        code: 'custom',
        path: ['notes'],
        message: 'personal contact text is forbidden in county minutes notes',
      });
    }
  });
export type IaMinutesCountyEntry = z.infer<typeof IaMinutesCountyEntrySchema>;

export const IaHeldResultsOnlyCountySchema = z.strictObject({
  county: z.string().trim().min(1).max(80),
  county_fips: z.string().regex(/^19\d{3}$/u),
  declares_winners: z.literal(false),
  reason: z.string().trim().min(1).max(500),
});
export type IaHeldResultsOnlyCounty = z.infer<typeof IaHeldResultsOnlyCountySchema>;

export const IaMinutesDeclarationEntrySchema = z
  .strictObject({
    county: z.string().trim().min(1).max(80),
    election_year: z.int().min(2023).max(2035),
    unit_kind: z.enum(['city', 'school_district', 'special_district']),
    unit_name: z.string().trim().min(1).max(200),
    office_title: z.string().trim().min(1).max(120),
    seat: z.string().trim().max(80).nullable(),
    outcome: z.enum(['elected', 'no_person_elected']),
    winner_name: z.string().trim().min(1).max(200).nullable(),
    votes: z.int().min(0).nullable(),
    write_in: z.boolean(),
    term_years: z.int().min(1).max(4).nullable().optional(),
    source_url: SafeUrlSchema,
    meeting_date: IsoDateSchema,
    quote: z.string().trim().min(1).max(600),
  })
  .superRefine((entry, ctx) => {
    if (
      looksPersonal(entry.quote) ||
      (entry.winner_name !== null && looksPersonal(entry.winner_name))
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['quote'],
        message: 'personal contact text is forbidden in minutes declarations',
      });
    }
    if (entry.outcome === 'elected' && entry.winner_name === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['winner_name'],
        message: 'elected declarations must name the declared winner',
      });
    }
    if (entry.outcome === 'no_person_elected' && entry.winner_name !== null) {
      ctx.addIssue({
        code: 'custom',
        path: ['winner_name'],
        message: 'no_person_elected declarations must set winner_name to null',
      });
    }
  });
export type IaMinutesDeclarationEntry = z.infer<typeof IaMinutesDeclarationEntrySchema>;

export const IaSupervisorMinutesRegistrySchema = z
  .strictObject({
    schema_version: z.literal(1),
    state: z.literal('IA'),
    canvass_windows: z.strictObject({
      city_tier1: z.string().min(1),
      school_tier2: z.string().min(1),
    }),
    counties: z.array(IaMinutesCountyEntrySchema).min(1),
    held_results_only_counties: z.array(IaHeldResultsOnlyCountySchema),
    declarations: z.array(IaMinutesDeclarationEntrySchema),
  })
  .superRefine((file, ctx) => {
    const declaring = new Set<string>();
    file.counties.forEach((c, i) => {
      const key = c.county.toLowerCase();
      if (declaring.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['counties', i, 'county'],
          message: `duplicate declaring county: ${c.county}`,
        });
      }
      declaring.add(key);
    });
    file.held_results_only_counties.forEach((c, i) => {
      if (declaring.has(c.county.toLowerCase())) {
        ctx.addIssue({
          code: 'custom',
          path: ['held_results_only_counties', i, 'county'],
          message: `county ${c.county} cannot appear in both counties and held_results_only_counties`,
        });
      }
    });
  });

export type IaSupervisorMinutesRegistry = z.infer<typeof IaSupervisorMinutesRegistrySchema>;

/** Loads and validates `data/results/ia-supervisor-canvass-minutes.yaml`. */
export async function loadIaSupervisorMinutesRegistry(
  root: string = repoRoot(),
): Promise<IaSupervisorMinutesRegistry> {
  const filePath = join(root, IA_SUPERVISOR_MINUTES_FILE);
  const raw = await readFile(filePath, 'utf8');
  return parseYamlWith(raw, IA_SUPERVISOR_MINUTES_FILE, IaSupervisorMinutesRegistrySchema);
}

// --- Statutory Term Helpers ----------------------------------------------------------------------

function iaFirstBusinessDayJan(year: number): string {
  // Iowa Code § 39.8: first day of January not a Sunday or legal holiday (Jan 1 is holiday -> Jan 2, or Jan 3 if Jan 2 is Sunday).
  const jan2Dow = new Date(Date.UTC(year, 0, 2)).getUTCDay();
  const day = jan2Dow === 0 ? 3 : 2;
  return `${String(year)}-01-${String(day).padStart(2, '0')}`;
}

export function iaMinutesTermDates(input: {
  readonly electionYear: number;
  readonly unitKind: DirectoryUnitKind;
  readonly officeTitle: string;
  readonly termYears?: number | null;
  readonly isVacancy?: boolean;
}): { readonly termStart: string; readonly termEnd: string | null } {
  if (input.unitKind === 'school_district') {
    const start = `${String(input.electionYear)}-12`;
    if (input.isVacancy) return { termStart: start, termEnd: null };
    const years = input.termYears ?? 4;
    return { termStart: start, termEnd: `${String(input.electionYear + years)}-12` };
  }
  const termStart = iaFirstBusinessDayJan(input.electionYear + 1);
  if (input.isVacancy) return { termStart, termEnd: null };
  const defaultYears = /\bmayor\b/iu.test(input.officeTitle) ? 2 : 4;
  const years = input.termYears ?? defaultYears;
  return {
    termStart,
    termEnd: `${String(input.electionYear + 1 + years)}-01-01`,
  };
}

// --- Minutes Text Parser -------------------------------------------------------------------------

export type IaMinutesParseOptions = {
  readonly county: string;
  readonly electionYear: number;
  readonly meetingDate: string;
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly declarationStyle?: IaMinutesDeclarationStyle;
};

export type IaMinutesHeldContest = {
  readonly county: string;
  readonly heading: string;
  readonly reason: 'no_declaration' | 'unresolved_tie' | 'unparseable_name';
};

export type IaMinutesVacancyDeclaration = {
  readonly county: string;
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly officeTitle: string;
  readonly seat: string | null;
  readonly quote: string;
};

export type IaMinutesParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly vacancies: readonly IaMinutesVacancyDeclaration[];
  readonly heldNoDeclaration: readonly IaMinutesHeldContest[];
  readonly heldTies: readonly IaMinutesHeldContest[];
  readonly droppedContact: number;
};

const CONTEST_HEADER_RE =
  /^(?:(?<city>City\s+of\s+[A-Za-z][A-Za-z .'-]{1,60})\s*[-–—:,]\s*(?<cityOffice>(?:Mayor|City\s+Council|Council\s*Member|Park(?:\s+and\s+Recreation)?\s+Board|Library\s+Board|Hospital\s+Trustee)[^:\n]*)|(?<school>[A-Za-z][A-Za-z .'-]{1,80}?\s+(?:(?:Community\s+)?School\s+District|(?:Community\s+)?School))\s*(?:[-–—:,]\s*)?(?<schoolOffice>(?:School\s+)?Director[^:\n]*))$/iu;

const EXPLICIT_NO_PERSON_ELECTED_RE =
  /\b(?:no\s+person(?:\s+was)?\s+elected|nobody(?:\s+was)?\s+elected|no\s+one(?:\s+was)?\s+elected|no\s+candidate(?:\s+was)?\s+elected|failed\s+to\s+elect|declared\s+vacant|seat\s+(?:remains|is)\s+vacant|vacancy\s+declared|no\s+winner\s+declared|no\s+qualified\s+write-?in)\b/iu;

const UNRESOLVED_TIE_RE =
  /\b(?:tie\s+vote|tied\s+at|drawn\s+at\s+a\s+later|tie\s+to\s+be\s+broken|tie\s+unresolved)\b/iu;

const LOT_TIE_WINNER_RE =
  /(?:tie\s+(?:broken|decided|resolved)\s+by\s+lot[^A-Za-z]{0,20}|by\s+lot[^A-Za-z]{0,20})(?<name>[A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,3}?)\s+(?:was\s+|is\s+)?(?:duly\s+|declared\s+(?:duly\s+)?)?elected\b/iu;

const EXPLICIT_ELECTED_LINE_RE =
  /^(?:[-•*]\s*)?(?<name>[A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,4})(?:\s*\(\s*write[- ]?in\s*\)|\s*\(\s*WI\s*\))?(?:\s*[-–—:,]\s*(?<votes>\d{1,5})\s*votes?)?[\s,;:-]+(?:was\s+|is\s+|hereby\s+)?(?:duly\s+elected|declared\s+(?:duly\s+)?elected|elected(?:\s+to\s+the\s+office|\s+as|\s+by\s+write-?in|\s+for\s+a|\s*$))/iu;

const DECLARED_ELECTED_PREFIX_RE =
  /^(?:declared\s+(?:duly\s+)?elected|duly\s+elected|elected(?:\s+winner)?)\s*[:\-–—]\s*(?<name>[A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,4})(?:\s*\(\s*(?:write[- ]?in|WI)\s*\))?(?:\s*[-–—,(]\s*(?<votes>\d{1,5})\s*(?:votes?)?\)?)?/iu;

const STAR_LEGEND_RE =
  /(?:\*|★)\s*(?:=|denotes|indicates|means|is)\s*(?:duly\s+)?(?:elected|write-?in\s+winner|winner)/iu;

const STAR_CANDIDATE_LINE_RE =
  /^(?:(?<leadStar>[*★])\s*)?(?<name>[A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,4})(?:\s*\(\s*(?<wi>write[- ]?in|WI)\s*\))?\s*(?<midStar>[*★])?\s*[-–—:\s]\s*(?<votes>\d{1,5})(?:\s*votes?)?\s*(?<trailStar>[*★])?$/iu;

const RAW_TALLY_ONLY_LINE_RE =
  /^(?<name>[A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,4})\s*[-–—:\s]+\s*(?<votes>\d{1,5})(?:\s*votes?)?$/u;

function parseContestHeader(line: string): {
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly seat: string | null;
  readonly isVacancy: boolean;
} | null {
  const cleaned = words(line).replace(/:+$/u, '');
  const m = CONTEST_HEADER_RE.exec(cleaned);
  if (m === null || !m.groups) return null;

  if (m.groups['city'] && m.groups['cityOffice']) {
    const cityName = words(m.groups['city']).replace(/^city\s+of\s+/iu, '');
    const officeRaw = words(m.groups['cityOffice']);
    const isVacancy = /\b(?:to\s+fill\s+(?:a\s+)?vacancy|unexpired)\b/iu.test(officeRaw);
    const wardMatch = /\bward\s+(\d{1,2})\b/iu.exec(officeRaw);
    const isAtLarge = /\bat[- ]large\b/iu.test(officeRaw);
    const isMayor = /\bmayor\b/iu.test(officeRaw);
    const isCouncil = /\bcouncil\b/iu.test(officeRaw);
    const officeTitle = isMayor
      ? 'Mayor'
      : isCouncil
        ? 'City Council'
        : words(officeRaw.replace(/\bto\s+fill\s+(?:a\s+)?vacancy\b/iu, ''));
    const seat = wardMatch?.[1] ? `Ward ${wardMatch[1]}` : isAtLarge ? 'At-Large' : null;
    return {
      unitName: `${cityName} city`,
      unitKind: 'city',
      officeTitle,
      bodyName: isCouncil ? 'City Council' : null,
      seat,
      isVacancy,
    };
  }

  if (m.groups['school'] && m.groups['schoolOffice']) {
    const schoolRaw = words(m.groups['school']);
    const districtName = /\bschool\s+district\b/iu.test(schoolRaw)
      ? schoolRaw
      : schoolRaw.replace(/\bschool$/iu, 'Community School District');
    const officeRaw = words(m.groups['schoolOffice']);
    const isVacancy = /\b(?:to\s+fill\s+(?:a\s+)?vacancy|unexpired)\b/iu.test(officeRaw);
    const distMatch = /\bdistrict\s+(\d{1,2}[A-Z]?)\b/iu.exec(officeRaw);
    const seat = distMatch?.[1] ? `District ${distMatch[1].toUpperCase()}` : 'At-Large';
    return {
      unitName: districtName,
      unitKind: 'school_district',
      officeTitle: 'School Director',
      bodyName: `${districtName} Board of Directors`,
      seat,
      isVacancy,
    };
  }

  return null;
}

/**
 * Parses text extracted from an Iowa county board of supervisors canvass minutes document.
 * Strictly requires an explicit declaration of who was elected (or an explicit no-person-elected
 * declaration), holding any contest that only prints vote tallies without declaring winners.
 */
export function parseIaSupervisorMinutesText(
  text: string,
  opts: IaMinutesParseOptions,
): IaMinutesParseResult {
  const lines = text
    .split(/\r?\n/u)
    .map((l) => words(l))
    .filter((l) => l !== '');

  const starAllowed =
    opts.declarationStyle === 'star_marker' || lines.some((l) => STAR_LEGEND_RE.test(l));

  const countyLabel = `${words(opts.county).replace(/\s+county$/iu, '')} County`;
  const rawRows: DirectoryRow[] = [];
  const vacancies: IaMinutesVacancyDeclaration[] = [];
  const heldNoDeclaration: IaMinutesHeldContest[] = [];
  const heldTies: IaMinutesHeldContest[] = [];

  type ContestBlock = {
    readonly heading: string;
    readonly parsed: NonNullable<ReturnType<typeof parseContestHeader>>;
    readonly bodyLines: string[];
  };

  const blocks: ContestBlock[] = [];
  let current: ContestBlock | null = null;

  for (const line of lines) {
    const header = parseContestHeader(line);
    if (header !== null) {
      current = { heading: line, parsed: header, bodyLines: [] };
      blocks.push(current);
      continue;
    }
    if (current !== null) {
      current.bodyLines.push(line);
    }
  }

  const seenRows = new Set<string>();

  for (const block of blocks) {
    const { parsed, heading, bodyLines } = block;
    let declaredCount = 0;
    let hasRawTally = false;
    let hasUnresolvedTie = false;

    const { termStart, termEnd } = iaMinutesTermDates({
      electionYear: opts.electionYear,
      unitKind: parsed.unitKind,
      officeTitle: parsed.officeTitle,
      isVacancy: parsed.isVacancy,
    });

    // Enforce the 1-year reader term-end floor (never compare termEnd directly against readOn).
    if (isTermEndBeyondReaderFloor(termEnd, opts.readOn)) {
      continue;
    }

    for (const line of bodyLines) {
      // 1. Explicit "no person elected" / vacancy declaration.
      if (EXPLICIT_NO_PERSON_ELECTED_RE.test(line)) {
        declaredCount += 1;
        const quote = words(`${heading} | ${line}`);
        vacancies.push({
          county: countyLabel,
          unitName: parsed.unitName,
          unitKind: parsed.unitKind,
          officeTitle: parsed.officeTitle,
          seat: parsed.seat,
          quote,
        });
        const vKey = `vacant|${parsed.unitName.toLowerCase()}|${parsed.officeTitle.toLowerCase()}|${(parsed.seat ?? '').toLowerCase()}`;
        if (!seenRows.has(vKey)) {
          seenRows.add(vKey);
          rawRows.push(
            directoryRow({
              directory: IA_SUPERVISOR_MINUTES.key,
              unit: {
                state: 'IA',
                kind: parsed.unitKind,
                name: parsed.unitName,
                county: countyLabel,
              },
              officeTitle: parsed.officeTitle,
              bodyName: parsed.bodyName,
              seat: parsed.seat,
              holder: null,
              vacant: true,
              termStart,
              termEnd,
              selection: 'elected',
              electionMonth: 11,
              electionYears: [opts.electionYear],
              sourceUrl: opts.sourceUrl,
              quote,
              readOn: opts.readOn,
              asOf: opts.meetingDate,
            }),
          );
        }
        continue;
      }

      // 2. Tie resolved explicitly by lot.
      const lotMatch = LOT_TIE_WINNER_RE.exec(line);
      let candidateName: string | null = null;
      let votes: number | null = null;
      let isWriteIn = /\b(?:write[- ]?in|wi)\b/iu.test(line);

      if (lotMatch?.groups?.['name']) {
        candidateName = words(lotMatch.groups['name']);
      } else if (UNRESOLVED_TIE_RE.test(line)) {
        hasUnresolvedTie = true;
        continue;
      } else {
        // 3. Explicit elected keyword declaration.
        const mElected =
          EXPLICIT_ELECTED_LINE_RE.exec(line) ?? DECLARED_ELECTED_PREFIX_RE.exec(line);
        if (mElected?.groups?.['name']) {
          candidateName = words(mElected.groups['name']);
          votes = mElected.groups['votes'] ? Number(mElected.groups['votes']) : null;
        } else if (starAllowed) {
          // 4. Star-marked winner when legend/county style defines star = elected.
          const mStar = STAR_CANDIDATE_LINE_RE.exec(line);
          if (
            mStar?.groups?.['name'] &&
            (mStar.groups['leadStar'] || mStar.groups['midStar'] || mStar.groups['trailStar'])
          ) {
            candidateName = words(mStar.groups['name']);
            votes = mStar.groups['votes'] ? Number(mStar.groups['votes']) : null;
            if (mStar.groups['wi']) isWriteIn = true;
          } else if (RAW_TALLY_ONLY_LINE_RE.test(line)) {
            hasRawTally = true;
          }
        } else if (RAW_TALLY_ONLY_LINE_RE.test(line)) {
          hasRawTally = true;
        }
      }

      if (candidateName === null) continue;
      const holder = holderName(candidateName);
      if (
        holder === null ||
        holder.first === null ||
        holder.last === null ||
        hasUnsafeComma(holder.full, holder)
      ) {
        continue;
      }

      declaredCount += 1;
      const pKey = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
      const rowKey = `${parsed.unitName.toLowerCase()}|${parsed.officeTitle.toLowerCase()}|${(parsed.seat ?? '').toLowerCase()}|${pKey}`;
      if (seenRows.has(rowKey)) continue;
      seenRows.add(rowKey);

      const voteTag = votes !== null ? ` (${String(votes)} votes)` : '';
      const wiTag = isWriteIn ? ' [write-in]' : '';
      rawRows.push(
        directoryRow({
          directory: IA_SUPERVISOR_MINUTES.key,
          unit: {
            state: 'IA',
            kind: parsed.unitKind,
            name: parsed.unitName,
            county: countyLabel,
          },
          officeTitle: parsed.officeTitle,
          bodyName: parsed.bodyName,
          seat: parsed.seat,
          holder,
          termStart,
          termEnd,
          selection: 'elected',
          electionMonth: 11,
          electionYears: [opts.electionYear],
          sourceUrl: opts.sourceUrl,
          quote: words(`${heading} | ${holder.full}${voteTag}${wiTag} — ${line}`),
          readOn: opts.readOn,
          asOf: opts.meetingDate,
        }),
      );
    }

    if (declaredCount === 0) {
      if (hasUnresolvedTie) {
        heldTies.push({ county: countyLabel, heading, reason: 'unresolved_tie' });
      } else if (hasRawTally) {
        heldNoDeclaration.push({ county: countyLabel, heading, reason: 'no_declaration' });
      }
    }
  }

  const cleaned = cleanRows(rawRows);
  return {
    rows: cleaned.rows,
    vacancies,
    heldNoDeclaration,
    heldTies,
    droppedContact: cleaned.droppedContact,
  };
}

/**
 * Emits verified rows from structured `declarations` in `data/results/ia-supervisor-canvass-minutes.yaml`,
 * strictly refusing any county in `held_results_only_counties` and enforcing the 1-year reader floor.
 */
export function rowsFromIaSupervisorMinutesRegistry(
  registry: IaSupervisorMinutesRegistry,
  opts: { readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly droppedContact: number } {
  if (!isIsoDate(opts.readOn)) return { rows: [], droppedContact: 0 };
  const heldCounties = new Set(
    registry.held_results_only_counties.map((c) => c.county.toLowerCase()),
  );
  const rawRows: DirectoryRow[] = [];

  for (const decl of registry.declarations) {
    if (heldCounties.has(decl.county.toLowerCase())) continue;
    const { termStart, termEnd } = iaMinutesTermDates({
      electionYear: decl.election_year,
      unitKind: decl.unit_kind,
      officeTitle: decl.office_title,
      termYears: decl.term_years ?? null,
    });
    if (isTermEndBeyondReaderFloor(termEnd, opts.readOn)) continue;

    const countyLabel = `${words(decl.county).replace(/\s+county$/iu, '')} County`;
    if (decl.outcome === 'no_person_elected') {
      rawRows.push(
        directoryRow({
          directory: IA_SUPERVISOR_MINUTES.key,
          unit: {
            state: 'IA',
            kind: decl.unit_kind,
            name: decl.unit_name,
            county: countyLabel,
          },
          officeTitle: decl.office_title,
          bodyName:
            decl.unit_kind === 'city' && /council/iu.test(decl.office_title)
              ? 'City Council'
              : null,
          seat: decl.seat,
          holder: null,
          vacant: true,
          termStart,
          termEnd,
          selection: 'elected',
          electionMonth: 11,
          electionYears: [decl.election_year],
          sourceUrl: decl.source_url,
          quote: decl.quote,
          readOn: opts.readOn,
          asOf: decl.meeting_date,
        }),
      );
      continue;
    }

    const holder = decl.winner_name !== null ? holderName(decl.winner_name) : null;
    if (holder === null || hasUnsafeComma(holder.full, holder)) continue;
    rawRows.push(
      directoryRow({
        directory: IA_SUPERVISOR_MINUTES.key,
        unit: {
          state: 'IA',
          kind: decl.unit_kind,
          name: decl.unit_name,
          county: countyLabel,
        },
        officeTitle: decl.office_title,
        bodyName:
          decl.unit_kind === 'city' && /council/iu.test(decl.office_title) ? 'City Council' : null,
        seat: decl.seat,
        holder,
        termStart,
        termEnd,
        selection: 'elected',
        electionMonth: 11,
        electionYears: [decl.election_year],
        sourceUrl: decl.source_url,
        quote: decl.quote,
        readOn: opts.readOn,
        asOf: decl.meeting_date,
      }),
    );
  }

  return cleanRows(rawRows);
}

const MAX_MINUTES_BYTES = 15 * 1024 * 1024;

function extractHtmlTextLines(html: string): string {
  const $ = load(html);
  $('script, style, nav, footer').remove();
  return $('body')
    .text()
    .split(/\r?\n/u)
    .map((l) => words(l))
    .filter((l) => l !== '')
    .join('\n');
}

/**
 * Fetches verified supervisor canvass minutes across the 17 declaring Iowa counties (never
 * reading the 7 results-only counties), parses declared winners and explicit vacancies, and
 * combines them with any curated declarations in `data/results/ia-supervisor-canvass-minutes.yaml`.
 */
export async function readIaSupervisorMinutes(
  ctx: RunContext,
  opts: { readonly root?: string; readonly counties?: readonly IaMinutesCountyEntry[] } = {},
): Promise<DirectoryRead> {
  const directory = IA_SUPERVISOR_MINUTES.key;
  const registry = await loadIaSupervisorMinutesRegistry(opts.root);
  const counties = opts.counties ?? registry.counties;

  const rows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const unreadLines: string[] = [];
  let documents = 0;
  let droppedContact = 0;

  for (const county of counties) {
    for (const doc of county.documents) {
      if (doc.format === 'pdf_scan') continue;
      const res = await fetchBody(ctx, doc.url, {
        class: 'adapter',
        maxBytes: MAX_MINUTES_BYTES,
        state: 'IA',
      });
      if (res.kind !== 'ok') {
        if (res.kind === 'refused') refused.push(res.url);
        else if (res.kind === 'fetch_error') failed.push(res.url);
        continue;
      }
      documents += 1;
      try {
        let text: string;
        if (doc.format === 'html') {
          text = extractHtmlTextLines(new TextDecoder().decode(res.bytes));
        } else {
          const pdfLines = await extractCanvassPdfLines(res.bytes, { sourceId: directory });
          text = pdfLines.join('\n');
        }
        const parsed = parseIaSupervisorMinutesText(text, {
          county: county.county,
          electionYear: doc.election_year,
          meetingDate: doc.meeting_date ?? `${String(doc.election_year)}-11-12`,
          sourceUrl: res.finalUrl,
          readOn: ctx.today,
          declarationStyle: county.declaration_style,
        });
        rows.push(...parsed.rows);
        droppedContact += parsed.droppedContact;
        for (const held of [...parsed.heldNoDeclaration, ...parsed.heldTies]) {
          unreadLines.push(`${held.county} | ${held.heading} | ${held.reason}`);
        }
      } catch {
        failed.push(res.finalUrl);
      }
    }
  }

  const fromRegistry = rowsFromIaSupervisorMinutesRegistry(registry, { readOn: ctx.today });
  rows.push(...fromRegistry.rows);
  droppedContact += fromRegistry.droppedContact;

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, documents, droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines: withoutContact(unreadLines),
  };
}
