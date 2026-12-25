// Read-only loaders of the earlier stages' outputs that the money stages read. Each reads only a
// complete output (its `_meta.json` exists and every file it reads has the SHA-256 the meta lists,
// PIPE-runner rule 1); an output that is missing or does not match is skipped with a
// `money.input_missing` warning naming the stage and the file, never a row.
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import {
  BElectionSchema,
  BFilingSchema,
  BOfficeSchema,
  BOfficeholderSchema,
  BPersonSchema,
  BResultSchema,
} from '@citizenrun/shared';
import type { BFiling, BOffice, BOfficeholder, BPerson, BResult } from '@citizenrun/shared';
import type { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import { readDelimited } from '../lib/csv.ts';
import { NdjsonLineError } from '../lib/ndjson.ts';
import {
  StageOutputMismatchError,
  StageOutputMissingError,
  readStageMeta,
  readStageRows as readRunnerRows,
} from '../lib/runner.ts';
import type { RunContext, StageId, StageOutput } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { CONGRESS_DATASET, LEGISLATORS_FILE } from '../sources/congress.ts';
import {
  CONGRESS_TERMS_DATASET,
  LEGISLATORS_HISTORICAL_FILE,
  parsePastCongress,
} from '../sources/congress-terms.ts';
import { EDITION_RECORD_FILE, EditionRecordSchema } from '../sources/dataset.ts';
import { metaFileName } from '../filings/state-files.ts';
import type { FederalElection, Legislator } from './types.ts';

// ---------------------------------------------------------------------------------------------
// The shared reader and writer

/** The rows of one file of a stage's output, parsed with `schema` and checked against `_meta.json`. */
export function readStageRows<T>(
  ctx: RunContext,
  stage: StageId,
  scope: string,
  file: string,
  schema: z.ZodType<T>,
): AsyncIterable<T> {
  return readRunnerRows(ctx.bucket, stage, scope, file, schema);
}

/** Writes one NDJSON file through the runner's writer, every row checked with `schema` first. */
export async function writeStageRows<T extends Readonly<Record<string, unknown>>>(
  out: StageOutput,
  file: string,
  schema: z.ZodType<T>,
  rows: Iterable<T> | AsyncIterable<T>,
): Promise<{ name: string; rows: number; sha256: string }> {
  async function* checked(): AsyncIterable<T> {
    for await (const row of rows) {
      yield schema.parse(row);
    }
  }
  return out.writeRows(file, checked());
}

function inputMissing(
  ctx: RunContext,
  detail: { stage: string; scope: string; file: string },
): void {
  ctx.log.warn('money.input_missing', detail);
}

/** Every row of a complete file, or null (with the warning) when the output is missing or does not match. */
async function completeRows<T>(
  ctx: RunContext,
  stage: StageId,
  scope: string,
  file: string,
  schema: z.ZodType<T>,
): Promise<T[] | null> {
  const meta = await readStageMeta(ctx.bucket, stage, scope);
  if (meta === null || !meta.files.some((entry) => entry.name === file)) {
    inputMissing(ctx, { stage, scope, file });
    return null;
  }
  const rows: T[] = [];
  try {
    for await (const row of readRunnerRows(ctx.bucket, stage, scope, file, schema)) {
      rows.push(row);
    }
  } catch (error) {
    if (
      error instanceof StageOutputMismatchError ||
      error instanceof StageOutputMissingError ||
      error instanceof NdjsonLineError
    ) {
      inputMissing(ctx, { stage, scope, file });
      return null;
    }
    throw error;
  }
  return rows;
}

const STATE_META = /^([A-Z]{2})\/_meta\.json$/;

/** The scopes (states and `US`) that have a `_meta.json` for the stage, in byte order. */
async function stageScopes(ctx: RunContext, stage: StageId): Promise<string[]> {
  const sample = bucketKeys.stageMeta(stage, 'US');
  const prefix = sample.slice(0, sample.length - 'US/_meta.json'.length);
  const scopes: string[] = [];
  for await (const info of ctx.bucket.list(prefix)) {
    const scope = STATE_META.exec(info.key.slice(prefix.length))?.[1];
    if (scope !== undefined) {
      scopes.push(scope);
    }
  }
  return scopes.sort();
}

/** The rows of one file across every scope of a stage; [] with one warning when no scope has it. */
async function rowsAcrossScopes<T>(
  ctx: RunContext,
  stage: StageId,
  file: string,
  schema: z.ZodType<T>,
): Promise<{ scope: string; rows: T[] }[]> {
  const out: { scope: string; rows: T[] }[] = [];
  const scopes = await stageScopes(ctx, stage);
  if (scopes.length === 0) {
    inputMissing(ctx, { stage, scope: 'all', file });
    return out;
  }
  for (const scope of scopes) {
    const rows = await completeRows(ctx, stage, scope, file, schema);
    if (rows !== null) {
      out.push({ scope, rows });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Names

/** Upper case, punctuation removed, split on spaces and commas, empty tokens dropped. */
export function nameTokens(text: string): string[] {
  return text
    .toUpperCase()
    .replace(/[^\p{L}\p{N}\s,]/gu, '')
    .split(/[\s,]+/)
    .filter((token) => token !== '');
}

// ---------------------------------------------------------------------------------------------
// congress-legislators

/** The columns `loadLegislators` reads; a header without any of them fails the load. */
export const LEGISLATOR_COLUMNS = [
  'bioguide_id',
  'type',
  'state',
  'district',
  'senate_class',
  'fec_ids',
  'first_name',
  'middle_name',
  'last_name',
  'suffix',
  'nickname',
] as const;

/** The congress-legislators file lacks a column the money stages need. */
export class LegislatorsHeaderError extends Error {
  override readonly name = 'LegislatorsHeaderError';
  readonly missing: readonly string[];

  constructor(missing: readonly string[]) {
    super(`the legislators file lacks the columns ${missing.join(', ')}`);
    this.missing = missing;
  }
}

const BIOGUIDE = /^[A-Z]\d{6}$/;
const FEC_ID = /^[HSP]\d[A-Z0-9]{2}\d{5}$/;
const OPTIONAL_COLUMNS: ReadonlySet<string> = new Set(['nickname']);

/** The members of a `legislators-current.csv` text, with their FEC ids and Senate class. */
export async function parseMoneyLegislators(text: string): Promise<Legislator[]> {
  const records = readDelimited(Readable.from([Buffer.from(text, 'utf8')]), {
    delimiter: ',',
    header: true,
    encoding: 'utf8',
  });
  let index: Map<string, number> | null = null;
  const out: Legislator[] = [];
  for await (const { record } of records) {
    if (index === null) {
      const header = record.map((name) => name.trim());
      const missing = LEGISLATOR_COLUMNS.filter(
        (name) => !OPTIONAL_COLUMNS.has(name) && !header.includes(name),
      );
      if (missing.length > 0) {
        throw new LegislatorsHeaderError(missing);
      }
      index = new Map(header.map((name, at) => [name, at]));
      continue;
    }
    const at = index;
    const cell = (name: string): string => {
      const position = at.get(name);
      return position === undefined ? '' : (record[position] ?? '').trim();
    };
    const bioguide = cell('bioguide_id');
    const type = cell('type');
    if (!BIOGUIDE.test(bioguide) || (type !== 'rep' && type !== 'sen')) {
      continue;
    }
    const classText = cell('senate_class');
    const senateClass =
      type === 'sen' && (classText === '1' || classText === '2' || classText === '3')
        ? (Number(classText) as 1 | 2 | 3)
        : null;
    const districtText = cell('district');
    out.push({
      personKey: `bioguide:${bioguide}`,
      bioguideId: bioguide,
      fecIds: cell('fec_ids')
        .split(',')
        .map((id) => id.trim())
        .filter((id) => FEC_ID.test(id)),
      senateClass,
      chamber: type === 'sen' ? 'senate' : 'house',
      state: cell('state'),
      district: type === 'rep' && /^\d{1,2}$/.test(districtText) ? districtText : null,
      nameTokens: nameTokens(
        ['first_name', 'middle_name', 'last_name', 'suffix', 'nickname'].map(cell).join(' '),
      ),
    });
  }
  return out;
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

const COVERED_STATES: ReadonlySet<string> = new Set(PIPELINE_STATES.map((s) => s.code));

/** Keeps only legislators in states covered by the people build (`PIPELINE_STATES`). */
export function filterCoveredLegislators(members: readonly Legislator[]): Legislator[] {
  return members.filter((member) => COVERED_STATES.has(member.state));
}

/**
 * The members of the newest complete edition of the `congress-legislators` dataset: an edition
 * whose record lists the file with the SHA-256 its bytes have. [] with the warning when none is.
 * Members outside `PIPELINE_STATES` (such as territorial delegates) are excluded to match the
 * people build.
 */
export async function loadLegislators(ctx: RunContext): Promise<Legislator[]> {
  const prefix = `datasets/${CONGRESS_DATASET}/`;
  const editions = new Set<string>();
  for await (const info of ctx.bucket.list(prefix)) {
    const edition = info.key.slice(prefix.length).split('/')[0];
    if (edition !== undefined && edition !== '') {
      editions.add(edition);
    }
  }
  for (const edition of [...editions].sort().reverse()) {
    const record = await ctx.bucket.getJson(
      bucketKeys.dataset(CONGRESS_DATASET, edition, EDITION_RECORD_FILE),
      EditionRecordSchema,
    );
    const listed = record?.files.find((file) => file.name === LEGISLATORS_FILE);
    if (listed === undefined) {
      continue;
    }
    const bytes = await ctx.bucket.getBytes(
      bucketKeys.dataset(CONGRESS_DATASET, edition, LEGISLATORS_FILE),
    );
    if (bytes === null || sha256Hex(bytes) !== listed.sha256) {
      continue;
    }
    const all = await parseMoneyLegislators(new TextDecoder('utf-8').decode(bytes));
    const members = filterCoveredLegislators(all);
    if (members.length !== all.length) {
      ctx.log.info('money.members_outside_coverage', { members: all.length - members.length });
    }
    return members;
  }
  inputMissing(ctx, { stage: CONGRESS_DATASET, scope: 'US', file: LEGISLATORS_FILE });
  return [];
}

const DATASET_EDITION = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,199}$/;

/**
 * Past members of Congress from the newest stored edition of `legislators-historical.yaml` whose
 * terms reached 2017-01-03, mapped to `Legislator` records for preserving historical FEC links
 * when members leave Congress. Never downloads; returns [] silently when absent or unreadable.
 */
export async function loadPastLegislators(ctx: RunContext): Promise<Legislator[]> {
  const prefix = bucketKeys.datasetPrefix(CONGRESS_TERMS_DATASET);
  const editions: string[] = [];
  for await (const info of ctx.bucket.list(prefix)) {
    const rest = info.key.slice(prefix.length).split('/');
    const [edition = '', name = ''] = rest;
    if (
      rest.length === 2 &&
      name === LEGISLATORS_HISTORICAL_FILE &&
      DATASET_EDITION.test(edition)
    ) {
      editions.push(edition);
    }
  }
  editions.sort();
  const newest = editions.at(-1);
  if (newest === undefined) {
    return [];
  }
  const bytes = await ctx.bucket.getBytes(
    bucketKeys.dataset(CONGRESS_TERMS_DATASET, newest, LEGISLATORS_HISTORICAL_FILE),
  );
  if (bytes === null) {
    return [];
  }
  const parsed = parsePastCongress(new TextDecoder('utf-8').decode(bytes));
  if (!parsed.ok) {
    return [];
  }
  const out: Legislator[] = [];
  for (const member of parsed.members) {
    const lastTerm = member.terms.at(-1);
    if (lastTerm === undefined || !COVERED_STATES.has(lastTerm.state)) {
      continue;
    }
    const fecIds = member.ids.fec.filter((id) => FEC_ID.test(id));
    out.push({
      personKey: `bioguide:${member.bioguide}`,
      bioguideId: member.bioguide,
      fecIds,
      senateClass: lastTerm.type === 'sen' ? lastTerm.senateClass : null,
      chamber: lastTerm.type === 'sen' ? 'senate' : 'house',
      state: lastTerm.state,
      district:
        lastTerm.type === 'rep' && lastTerm.district !== null && lastTerm.district >= 0
          ? String(lastTerm.district)
          : null,
      nameTokens: nameTokens(
        [member.name.first, member.name.middle, member.name.last, member.name.suffix]
          .filter((part): part is string => part !== null)
          .join(' '),
      ),
    });
  }
  return out;
}

export type FederalExecutive = {
  readonly personKey: string;
  readonly officeKey: string;
  readonly officeType: 'us-president' | 'us-vice-president';
  readonly nameTokens: readonly string[];
  /** Known FEC candidate IDs (for example from prior congressional service). */
  readonly fecIds: readonly string[];
};

const EXECUTIVE_TYPES: ReadonlySet<string> = new Set(['us-president', 'us-vice-president']);

async function optionalNationalRows<T>(
  ctx: RunContext,
  file: string,
  schema: z.ZodType<T>,
): Promise<T[] | null> {
  const meta = await readStageMeta(ctx.bucket, 's02-known', 'US');
  if (meta === null || !meta.files.some((entry) => entry.name === file)) {
    return null;
  }
  const rows: T[] = [];
  try {
    for await (const row of readRunnerRows(ctx.bucket, 's02-known', 'US', file, schema)) {
      rows.push(row);
    }
  } catch (error) {
    if (
      error instanceof StageOutputMismatchError ||
      error instanceof StageOutputMissingError ||
      error instanceof NdjsonLineError
    ) {
      return null;
    }
    throw error;
  }
  return rows;
}

/**
 * Current President and Vice President from `s02-known/US`, attaching any FEC candidate IDs known
 * from `pastLegislators` (such as a Vice President who previously served in Congress). Returns []
 * silently when `s02-known/US` is absent.
 */
export async function loadFederalExecutives(
  ctx: RunContext,
  pastLegislators: readonly Legislator[] = [],
): Promise<FederalExecutive[]> {
  const offices = await optionalNationalRows(ctx, 'offices', BOfficeSchema);
  const holders = await optionalNationalRows(ctx, 'officeholders', BOfficeholderSchema);
  const people = await optionalNationalRows(ctx, 'people', BPersonSchema);
  if (offices === null || holders === null || people === null) {
    return [];
  }
  const officeByKey = new Map<string, 'us-president' | 'us-vice-president'>();
  for (const office of offices) {
    if (EXECUTIVE_TYPES.has(office.office_type_id)) {
      officeByKey.set(
        office.source_key,
        office.office_type_id as 'us-president' | 'us-vice-president',
      );
    }
  }
  const personByKey = new Map<string, BPerson>(people.map((person) => [person.source_key, person]));
  const pastFecIds = new Map<string, readonly string[]>(
    pastLegislators.map((member) => [member.personKey, member.fecIds]),
  );
  const seen = new Set<string>();
  const out: FederalExecutive[] = [];
  for (const holder of holders) {
    if (holder.until !== null) {
      continue;
    }
    const officeType = officeByKey.get(holder.office_key);
    const person = personByKey.get(holder.person_key);
    if (officeType === undefined || person === undefined || seen.has(holder.person_key)) {
      continue;
    }
    seen.add(holder.person_key);
    const nameText =
      person.first_name !== null && person.last_name !== null
        ? `${person.first_name} ${person.last_name}`
        : person.name;
    out.push({
      personKey: holder.person_key,
      officeKey: holder.office_key,
      officeType,
      nameTokens: nameTokens(nameText),
      fecIds: [...(pastFecIds.get(holder.person_key) ?? [])],
    });
  }
  return out.sort((a, b) => (a.personKey < b.personKey ? -1 : a.personKey > b.personKey ? 1 : 0));
}

// ---------------------------------------------------------------------------------------------
// Offices, elections, holders, filings and results

const FEDERAL_TYPES: ReadonlySet<string> = new Set(['us-house', 'us-senate']);

export type FederalOffice = {
  officeKey: string;
  officeType: 'us-house' | 'us-senate';
  state: string;
  /** The two-digit congressional district of a House office (`00` at large); null for the Senate. */
  district: string | null;
  districtKey: string;
};

const HOUSE_DISTRICT = /^tiger:cd:\d{2}(\d{2})$/;

function federalOffice(row: BOffice, state: string): FederalOffice {
  const officeType = row.office_type_id === 'us-senate' ? 'us-senate' : 'us-house';
  return {
    officeKey: row.source_key,
    officeType,
    state,
    district:
      officeType === 'us-house' ? (HOUSE_DISTRICT.exec(row.district_key)?.[1] ?? null) : null,
    districtKey: row.district_key,
  };
}

/** The `us-house` and `us-senate` offices of stage 2's outputs, which own them. */
export async function loadFederalOffices(ctx: RunContext): Promise<FederalOffice[]> {
  const out: FederalOffice[] = [];
  for (const { scope, rows } of await rowsAcrossScopes(
    ctx,
    's02-known',
    'offices',
    BOfficeSchema,
  )) {
    for (const row of rows) {
      if (FEDERAL_TYPES.has(row.office_type_id)) {
        out.push(federalOffice(row, scope));
      }
    }
  }
  return out;
}

async function federalOfficeMap(
  ctx: RunContext,
  offices?: readonly FederalOffice[],
): Promise<Map<string, FederalOffice>> {
  return new Map((offices ?? (await loadFederalOffices(ctx))).map((o) => [o.officeKey, o]));
}

/** The elections of the federal offices, from stage 4's outputs, which own elections. */
export async function loadFederalElections(
  ctx: RunContext,
  offices?: readonly FederalOffice[],
): Promise<FederalElection[]> {
  const byKey = await federalOfficeMap(ctx, offices);
  const out: FederalElection[] = [];
  for (const { rows } of await rowsAcrossScopes(ctx, 's04-expand', 'elections', BElectionSchema)) {
    for (const row of rows) {
      const office = byKey.get(row.office_key);
      if (office !== undefined) {
        out.push({
          electionKey: row.source_key,
          officeKey: office.officeKey,
          officeType: office.officeType,
          state: office.state,
          district: office.district,
          date: row.election_date,
          kind: row.kind,
        });
      }
    }
  }
  return out;
}

/** The current holders (`until` null) of the federal offices, from stage 2's outputs. */
export async function loadCurrentOfficeholders(
  ctx: RunContext,
  offices?: readonly FederalOffice[],
): Promise<BOfficeholder[]> {
  const byKey = await federalOfficeMap(ctx, offices);
  const out: BOfficeholder[] = [];
  for (const { rows } of await rowsAcrossScopes(
    ctx,
    's02-known',
    'officeholders',
    BOfficeholderSchema,
  )) {
    for (const row of rows) {
      if (row.until === null && byKey.has(row.office_key)) {
        out.push(row);
      }
    }
  }
  return out;
}

export type FederalFiling = {
  filingKey: string;
  source: string;
  officeKey: string;
  officeType: 'us-house' | 'us-senate';
  state: string;
  district: string | null;
  electionDate: string;
  electionKind: string;
  firstName: string | null;
  middleName: string | null;
  lastName: string | null;
  suffix: string | null;
  /** The FEC candidate id the `fec` adapter's row carries; null for every other source. */
  fecCandidateId: string | null;
};

const FEC_CANDIDATE_URL = /^https:\/\/www\.fec\.gov\/data\/candidate\/([HSP]\d[A-Z0-9]{2}\d{5})\/$/;

function federalFiling(row: BFiling, office: FederalOffice): FederalFiling {
  return {
    filingKey: row.filing_key,
    source: row.source,
    officeKey: office.officeKey,
    officeType: office.officeType,
    state: office.state,
    district: office.district,
    electionDate: row.raw.election_date,
    electionKind: row.election_kind,
    firstName: row.raw.first_name,
    middleName: row.raw.middle_name,
    lastName: row.raw.last_name,
    suffix: row.raw.suffix,
    fecCandidateId:
      row.source === 'fec' ? (FEC_CANDIDATE_URL.exec(row.raw.source_url)?.[1] ?? null) : null,
  };
}

/** The filings of stage 8's outputs whose office hint is a federal office. */
export async function loadFederalFilings(
  ctx: RunContext,
  offices?: readonly FederalOffice[],
): Promise<FederalFiling[]> {
  const byKey = await federalOfficeMap(ctx, offices);
  const out: FederalFiling[] = [];
  const scopes = await stageScopes(ctx, 's08-filings');
  if (scopes.length === 0) {
    inputMissing(ctx, { stage: 's08-filings', scope: 'all', file: 'filings' });
    return out;
  }
  for (const scope of scopes) {
    const meta = await readStageMeta(ctx.bucket, 's08-filings', scope);
    // A source's rows file is named by the source id alone; its facts and snapshot files carry a suffix.
    const files = (meta?.files ?? [])
      .map((file) => file.name)
      .filter((name) => !name.endsWith('_facts') && !name.endsWith('_snapshot'));
    for (const file of files) {
      const source = file.replaceAll('_', '-');
      if (metaFileName(source, 'rows') !== file) {
        continue;
      }
      const rows = await completeRows(ctx, 's08-filings', scope, file, BFilingSchema);
      for (const row of rows ?? []) {
        const office = row.office_hint === null ? undefined : byKey.get(row.office_hint);
        if (office !== undefined) {
          out.push(federalFiling(row, office));
        }
      }
    }
  }
  return out;
}

/** The certified results of `us-senate` offices (PIPE-money-windows step 2). */
export async function loadCertifiedSenateResults(
  ctx: RunContext,
  offices?: readonly FederalOffice[],
): Promise<BResult[]> {
  const byKey = await federalOfficeMap(ctx, offices);
  const out: BResult[] = [];
  for (const { rows } of await rowsAcrossScopes(ctx, 's07-results', 'results', BResultSchema)) {
    for (const row of rows) {
      if (row.certified && byKey.get(row.office_key)?.officeType === 'us-senate') {
        out.push(row);
      }
    }
  }
  return out;
}
