// Louisiana Secretary of State party committee exports from the Voter Portal Office tab
// (`voterportal.sos.la.gov/ElectedOfficials/Office/Export?officeId=...`):
// 1. Republican State Central Committee (`062_1`, state party committee, terms to 2028-03-18)
// 2. Republican Parish Executive Committee district seats (`066_0`, terms to 2028-04-03)
// 3. Democratic Parish Executive Committee district seats (`056_0`, terms to 2028-04-03)
//
// Party posts are tagged with `unit.kind = null` so they stay cleanly separate from public seats.
// Every CSV streams in memory (`transientStream: true`) and never writes to the cache bucket.
// Address, City, State, Zip, Phone, Race, and Gender columns are never read, stored, or quoted.
// Rows whose Party cell is empty keep `party: null` (never inferred or guessed).
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'csv-parse/sync';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { repoRoot } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import { validIsoDay } from './ess-party-shared.ts';
import { canonicalLaParish, parseLaExpDate } from './la-officials.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnit,
  HolderName,
} from './types.ts';

const EXPORT_BASE = 'https://voterportal.sos.la.gov/ElectedOfficials/Office/Export?officeId=';

const EXPECTED_HEADER = [
  'OfficeTitle',
  'OfficeTitleDescription',
  'FirstName',
  'LastName',
  'Suffix',
  'Address',
  'City',
  'State',
  'Zip',
  'Phone',
  'Party',
  'Race',
  'Gender',
  'ExpDate',
  'Parish',
] as const;

export const LA_FORBIDDEN_PII_COLUMNS = [
  'Address',
  'City',
  'State',
  'Zip',
  'Phone',
  'Race',
  'Gender',
] as const;

const LA_READ_COLUMNS = [
  'OfficeTitle',
  'OfficeTitleDescription',
  'FirstName',
  'LastName',
  'Suffix',
  'Party',
  'ExpDate',
  'Parish',
] as const;

const MAX_CSV_BYTES = 512_000;
const SEP = ' … ';

export type LaPartyCommitteeScope = 'state_central' | 'parish_district';

export type LaPartyCommitteeConfig = {
  readonly key: string;
  readonly officeId: string;
  readonly url: string;
  readonly scope: LaPartyCommitteeScope;
  readonly partyLabel: 'Republican' | 'Democratic';
  readonly officeTitle: string;
  readonly bodyName: string;
  readonly expectedOfficeTitles: readonly string[];
  readonly cycleTermEnd: string;
  readonly minRows: number;
  readonly maxRows: number;
};

export const LA_REPUBLICAN_STATE_CENTRAL_COMMITTEE: DirectorySource = {
  key: 'la-sos-rscc',
  state: 'LA',
  name: 'Louisiana Republican State Central Committee (RSCC)',
  publisher: 'Louisiana Secretary of State',
  url: `${EXPORT_BASE}062_1`,
  hosts: ['voterportal.sos.la.gov'],
  form: 'csv',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://voterportal.sos.la.gov/Disclaimer',
    sentence:
      'The Voter Portal disclaimer states no restriction on reuse of public officeholder data.',
    readOn: '2026-12-27',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'party', 'termEnd', 'selection'],
  notes:
    'Sitting members of the Louisiana Republican State Central Committee exported from voterportal.sos.la.gov (officeId=062_1). Streamed transiently in memory; address, phone, race, and gender columns are never read, and rows with an empty party cell keep party null.',
};

export const LA_REPUBLICAN_PARISH_EXECUTIVE_COMMITTEE_DISTRICT: DirectorySource = {
  key: 'la-sos-rpec-district',
  state: 'LA',
  name: 'Louisiana Republican Parish Executive Committee District Members',
  publisher: 'Louisiana Secretary of State',
  url: `${EXPORT_BASE}066_0`,
  hosts: ['voterportal.sos.la.gov'],
  form: 'csv',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://voterportal.sos.la.gov/Disclaimer',
    sentence:
      'The Voter Portal disclaimer states no restriction on reuse of public officeholder data.',
    readOn: '2026-12-27',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'party', 'termEnd', 'selection'],
  notes:
    'Sitting district members of Louisiana Republican Parish Executive Committees exported from voterportal.sos.la.gov (officeId=066_0). Streamed transiently in memory; address, phone, race, and gender columns are never read, and rows with an empty party cell keep party null.',
};

export const LA_DEMOCRATIC_PARISH_EXECUTIVE_COMMITTEE_DISTRICT: DirectorySource = {
  key: 'la-sos-dpec-district',
  state: 'LA',
  name: 'Louisiana Democratic Parish Executive Committee District Members',
  publisher: 'Louisiana Secretary of State',
  url: `${EXPORT_BASE}056_0`,
  hosts: ['voterportal.sos.la.gov'],
  form: 'csv',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://voterportal.sos.la.gov/Disclaimer',
    sentence:
      'The Voter Portal disclaimer states no restriction on reuse of public officeholder data.',
    readOn: '2026-12-27',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'party', 'termEnd', 'selection'],
  notes:
    'Sitting district members of Louisiana Democratic Parish Executive Committees exported from voterportal.sos.la.gov (officeId=056_0). Streamed transiently in memory; address, phone, race, and gender columns are never read, and rows with an empty party cell keep party null.',
};

export const LA_PARTY_COMMITTEE_CONFIGS: readonly LaPartyCommitteeConfig[] = [
  {
    key: LA_REPUBLICAN_STATE_CENTRAL_COMMITTEE.key,
    officeId: '062_1',
    url: LA_REPUBLICAN_STATE_CENTRAL_COMMITTEE.url,
    scope: 'state_central',
    partyLabel: 'Republican',
    officeTitle: 'Republican State Central Committee Member',
    bodyName: 'Louisiana Republican State Central Committee',
    expectedOfficeTitles: ['RSCC Member'],
    cycleTermEnd: '2028-03-18',
    minRows: 50,
    maxRows: 600,
  },
  {
    key: LA_REPUBLICAN_PARISH_EXECUTIVE_COMMITTEE_DISTRICT.key,
    officeId: '066_0',
    url: LA_REPUBLICAN_PARISH_EXECUTIVE_COMMITTEE_DISTRICT.url,
    scope: 'parish_district',
    partyLabel: 'Republican',
    officeTitle: 'Republican Parish Executive Committee Member',
    bodyName: 'Republican Parish Executive Committee',
    expectedOfficeTitles: ['RPEC Member', 'RPEC Member at Large'],
    cycleTermEnd: '2028-04-03',
    minRows: 50,
    maxRows: 1000,
  },
  {
    key: LA_DEMOCRATIC_PARISH_EXECUTIVE_COMMITTEE_DISTRICT.key,
    officeId: '056_0',
    url: LA_DEMOCRATIC_PARISH_EXECUTIVE_COMMITTEE_DISTRICT.url,
    scope: 'parish_district',
    partyLabel: 'Democratic',
    officeTitle: 'Democratic Parish Executive Committee Member',
    bodyName: 'Democratic Parish Executive Committee',
    expectedOfficeTitles: ['DPEC Member', 'DPEC Member at Large'],
    cycleTermEnd: '2028-04-03',
    minRows: 50,
    maxRows: 1000,
  },
] as const;

export const LA_PARTY_COMMITTEE_SOURCES: readonly DirectorySource[] = [
  LA_REPUBLICAN_STATE_CENTRAL_COMMITTEE,
  LA_REPUBLICAN_PARISH_EXECUTIVE_COMMITTEE_DISTRICT,
  LA_DEMOCRATIC_PARISH_EXECUTIVE_COMMITTEE_DISTRICT,
] as const;

export const LaPartyRecipeSchema = z.strictObject({
  schema_version: z.literal(1),
  id: z.string().min(1),
  state: z.literal('LA'),
  office_id: z.string().regex(/^\d{3}_\d$/u),
  office_category: z.literal('party_committee'),
  party_post: z.literal(true),
  unit_kind: z.null(),
  unit_name: z.string().min(1).optional(),
  unit_name_template: z.string().min(1).optional(),
  body_name: z.string().min(1).optional(),
  body_name_template: z.string().min(1).optional(),
  office_title: z.string().min(1),
  url: z.url(),
  format: z.literal('csv'),
  transient_stream: z.literal(true),
  cycle_term_end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),
  expected_office_titles: z.array(z.string().min(1)).min(1),
  columns: z.strictObject({
    read: z.array(z.string().min(1)).min(1),
    forbidden_pii: z.array(z.string().min(1)).min(1),
  }),
  guards: z.strictObject({
    leave_party_empty_when_blank: z.literal(true),
    leave_term_end_empty_when_blank: z.literal(true),
    drop_contact_rows: z.literal(true),
  }),
});

export type LaPartyRecipe = z.infer<typeof LaPartyRecipeSchema>;

/** Loads and validates a declarative Louisiana party committee YAML recipe under `data/rosters/recipes/LA/`. */
export async function loadLaPartyRecipe(recipeId: string): Promise<LaPartyRecipe> {
  const path = join(repoRoot(), 'data', 'rosters', 'recipes', 'LA', `${recipeId}.yaml`);
  const raw = await readFile(path, 'utf8');
  const parsed = LaPartyRecipeSchema.parse(parseYaml(raw));
  const forbidden = new Set(parsed.columns.forbidden_pii);
  for (const col of LA_FORBIDDEN_PII_COLUMNS) {
    if (!forbidden.has(col)) {
      throw new Error(`Recipe ${recipeId} must forbid PII column ${col}`);
    }
  }
  for (const col of parsed.columns.read) {
    if (forbidden.has(col)) {
      throw new Error(`Recipe ${recipeId} lists forbidden PII column ${col} in read columns`);
    }
  }
  const expectedRead = new Set<string>(LA_READ_COLUMNS);
  for (const col of parsed.columns.read) {
    if (!expectedRead.has(col)) {
      throw new Error(`Recipe ${recipeId} reads unexpected column ${col}`);
    }
  }
  return parsed;
}

export function laPartyCommitteePeriod(config: LaPartyCommitteeConfig, day: string): boolean {
  return validIsoDay(day) && day >= '2026-01-01' && day <= config.cycleTermEnd;
}

const NON_INCUMBENT_NAME =
  /\b(?:vacant|vacancy|vacancies|tbd|pending|unknown|interim|acting|deceased|resigned|retired|none|unfilled|open\s+seat)\b/iu;

const SUFFIX_PATTERN = /^(?:|Jr\.?|Sr\.?|II|III|IV|V|VI)$/iu;

function parseLaPartyHolder(
  firstRaw: string,
  lastRaw: string,
  suffixRaw: string,
): HolderName | null {
  const first = words(firstRaw);
  const last = words(lastRaw);
  const suffix = words(suffixRaw);
  if (first === '' || last === '' || !SUFFIX_PATTERN.test(suffix)) return null;
  const full = [first, last, suffix].filter(Boolean).join(' ');
  if (NON_INCUMBENT_NAME.test(full)) return null;

  // Handle Louisiana SOS nickname conventions while preserving the exact source spelling in `full`:
  // 1) A first name written solely in single quotes (`'Mike'` -> `Mike`) parses as the given name.
  // 2) Single-word single-quoted nicknames (`'Trey'`, `'K.B.'`) convert to double quotes.
  // 3) Multi-word single-quoted nicknames (`'Big Mike'`) are stripped for name-part parsing only.
  const firstForParse = /^['‘]([\p{L}'’.\s-]+)['’]$/u.test(first)
    ? first.slice(1, -1)
    : first
        .replace(/ ['‘]([\p{L}.-]+)['’](?= |$)/gu, ' "$1"')
        .replace(/ ['‘][^'’]+['’](?= |$)/gu, '');
  const normalized = words([firstForParse, last, suffix].filter(Boolean).join(' '));
  const parsed = holderName(normalized);
  if (!parsed || parsed.first === null || parsed.last === null) return null;
  return { ...parsed, full };
}

/**
 * Normalizes an explicitly printed Louisiana Voter Portal `Party` cell.
 * Blank cells ALWAYS return `null` — never inferred from the committee name.
 */
function parseExplicitLaParty(raw: string): string | null {
  const value = words(raw);
  if (value === '') return null;
  const lower = value.toLowerCase();
  if (lower === 'republican') return 'Republican';
  if (lower === 'democrat' || lower === 'democratic') return 'Democrat';
  if (lower === 'independent') return 'Independent';
  if (lower === 'no party' || lower === 'other' || lower === 'libertarian' || lower === 'green') {
    return value;
  }
  return null;
}

function parseParishes(parishRaw: string): readonly string[] {
  return parishRaw
    .split(',')
    .map((part) => canonicalLaParish(part))
    .filter((p): p is string => p !== null);
}

function buildPartyUnit(
  config: LaPartyCommitteeConfig,
  parishes: readonly string[],
): { readonly unit: DirectoryUnit; readonly bodyName: string } | null {
  if (config.scope === 'state_central') {
    const singleParish = parishes.length === 1 ? (parishes[0] ?? null) : null;
    return {
      unit: {
        state: 'LA',
        kind: null,
        name: `Louisiana ${config.partyLabel} Party`,
        county: singleParish !== null ? `${singleParish} Parish` : null,
      },
      bodyName: config.bodyName,
    };
  }
  if (parishes.length !== 1 || !parishes[0]) return null;
  const parish = parishes[0];
  return {
    unit: {
      state: 'LA',
      kind: null,
      name: `${parish} Parish ${config.partyLabel} Party`,
      county: `${parish} Parish`,
    },
    bodyName: `${parish} Parish ${config.partyLabel} Executive Committee`,
  };
}

/**
 * Parses one Louisiana Secretary of State party committee CSV export (`062_1`, `066_0`, or
 * `056_0`) into `DirectoryRow` records. Never reads Address, City, State, Zip, Phone, Race,
 * or Gender columns, and leaves `party` and `termEnd` null whenever their source cells are blank.
 */
export function parseLaPartyCommitteeCsv(
  config: LaPartyCommitteeConfig,
  csv: string,
  day: string,
): DirectoryRead {
  const { key: directory, url } = config;
  const invalid = { kind: 'format', directory, url } as const;
  if (!laPartyCommitteePeriod(config, day)) return invalid;

  let records: string[][];
  try {
    records = parse(csv, {
      bom: true,
      rtrim: true,
      skip_empty_lines: true,
      max_record_size: 4096,
    });
  } catch {
    return invalid;
  }

  const headerRow = records.shift();
  if (
    !headerRow ||
    headerRow.length !== EXPECTED_HEADER.length ||
    EXPECTED_HEADER.some((col, idx) => words(headerRow[idx] ?? '') !== col)
  ) {
    return invalid;
  }

  if (records.length < config.minRows || records.length > config.maxRows) {
    return invalid;
  }

  const allowedTitles = new Set(config.expectedOfficeTitles);
  const candidates: DirectoryRow[] = [];
  let unread = 0;

  for (const cells of records) {
    // Only access non-PII column indices:
    // 0=OfficeTitle, 1=OfficeTitleDescription, 2=FirstName, 3=LastName, 4=Suffix,
    // 10=Party, 13=ExpDate, 14=Parish.
    // Columns 5..9 (Address, City, State, Zip, Phone) and 11..12 (Race, Gender) are never read.
    const officeTitleRaw = words(cells[0] ?? '');
    const descRaw = words(cells[1] ?? '');
    const firstRaw = words(cells[2] ?? '');
    const lastRaw = words(cells[3] ?? '');
    const suffixRaw = words(cells[4] ?? '');
    const partyRaw = words(cells[10] ?? '');
    const expRaw = words(cells[13] ?? '');
    const parishRaw = words(cells[14] ?? '');

    if (!allowedTitles.has(officeTitleRaw)) {
      unread += 1;
      continue;
    }

    // For parish district registers, skip plain `at Large` rows (owned by `la-parishes.ts`).
    if (config.scope === 'parish_district' && (descRaw === '' || /^at\s+large$/iu.test(descRaw))) {
      unread += 1;
      continue;
    }

    const termEnd = parseLaExpDate(expRaw);
    if (expRaw !== '' && termEnd === null) {
      unread += 1;
      continue;
    }
    if (termEnd !== null && termEnd < day) {
      unread += 1;
      continue;
    }

    const holder = parseLaPartyHolder(firstRaw, lastRaw, suffixRaw);
    if (holder === null) {
      unread += 1;
      continue;
    }

    const parishes = parseParishes(parishRaw);
    if (parishes.length === 0) {
      unread += 1;
      continue;
    }

    const mapped = buildPartyUnit(config, parishes);
    if (mapped === null) {
      unread += 1;
      continue;
    }

    // Critical guard: leave party null whenever the source Party cell is blank.
    const party = parseExplicitLaParty(partyRaw);
    const seat = descRaw === '' ? null : descRaw;
    const quoteParts = [officeTitleRaw, descRaw, holder.full, partyRaw, expRaw, parishRaw].filter(
      Boolean,
    );

    candidates.push(
      directoryRow({
        directory,
        unit: mapped.unit,
        officeTitle: config.officeTitle,
        bodyName: mapped.bodyName,
        seat,
        holder,
        party,
        termEnd,
        selection: termEnd !== null ? 'elected' : null,
        sourceUrl: url,
        quote: quoteParts.join(SEP),
        readOn: day,
      }),
    );
  }

  const cleaned = cleanRows(candidates);
  if (cleaned.rows.length === 0) return invalid;

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export async function readLaPartyCommittee(
  ctx: RunContext,
  config: LaPartyCommitteeConfig,
): Promise<DirectoryRead> {
  const { key: directory, url } = config;
  if (!laPartyCommitteePeriod(config, ctx.today)) {
    return { kind: 'not_found', directory, url };
  }

  const chunks: Uint8Array[] = [];
  let total = 0;
  const response = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'LA',
      maxBytes: MAX_CSV_BYTES,
      followRedirect: () => false,
      transientStream: true,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        total += chunk.byteLength;
        if (total > MAX_CSV_BYTES) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );

  if (response.kind !== 'streamed') {
    return readFailure(directory, failureOf(url, response));
  }
  if (response.aborted || response.status !== 200 || response.finalUrl !== url) {
    return { kind: 'fetch_error', directory, url };
  }
  return parseLaPartyCommitteeCsv(config, Buffer.concat(chunks).toString('utf8'), ctx.today);
}
