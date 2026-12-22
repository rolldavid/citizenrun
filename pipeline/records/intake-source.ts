// The reading half of `records-intake`: the Open States dump by byte range, or a restore-layout
// folder, filtered by one keep rule to the requested states, with an optional local extract in the
// restore layout that `--from-restore` reads back. The extract never holds a contact column: a
// person line keeps its id and name columns and every other field is written as `\N`.
import { createHash } from 'node:crypto';
import { closeSync, createReadStream, existsSync, mkdirSync, openSync, writeSync } from 'node:fs';
import { access, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import type { RunContext } from '../lib/runner.ts';
import { locateDump } from '../sources/openstates-dump/locate.ts';
import { dumpUrl, streamRange } from '../sources/openstates-dump/range.ts';
import {
  readDumpToc,
  restoredTablePath,
  verifyTocTables,
} from '../sources/openstates-dump/source.ts';
import {
  DUMP_TABLES,
  decodeCopyLine,
  dumpTableColumns,
  inflateTableLines,
  requireColumns,
} from '../sources/openstates-dump/tables.ts';
import type { DumpRow, DumpTableName } from '../sources/openstates-dump/tables.ts';
import {
  DumpTableMissing,
  copyColumns,
  dataRange,
  tableDataEntries,
} from '../sources/openstates-dump/toc.ts';
import { ExtractMetaSchema, INTAKE_FROM, IntakeError } from './intake-schemas.ts';
import type { ExtractMeta } from './intake-schemas.ts';
import { startDay } from './openstates-build.ts';
import {
  chamberBodyKey,
  jurisdictionState,
  stateJurisdictionId,
} from './openstates-jurisdictions.ts';

export { INTAKE_FROM } from './intake-schemas.ts';

/**
 * The tables whose rows the census reads; the identifier and text tables keep none in memory, and
 * the bill actions (EXECUTIVE_DUMP_TABLES, not DUMP_TABLES) are never read here.
 */
export type IntakeTableName = Exclude<
  DumpTableName,
  'opencivicdata_personidentifier' | 'opencivicdata_searchablebill' | 'opencivicdata_billaction'
>;

/** Per table of DUMP_TABLES: the decoded rows of one requested state, in the columns the census and ingestStateVotes read. */
export type IntakeTables = { readonly [T in IntakeTableName]: readonly DumpRow[] };

export type IntakeRead = {
  readonly tables: ReadonlyMap<string, IntakeTables>;
  readonly meta: ExtractMeta;
};

/** The order the keep rule reads the tables in: each filter has the ids it needs from the tables before it. */
export const INTAKE_READ_ORDER: readonly DumpTableName[] = [
  'opencivicdata_jurisdiction',
  'opencivicdata_legislativesession',
  'opencivicdata_organization',
  'opencivicdata_voteevent',
  'opencivicdata_votecount',
  'opencivicdata_personvote',
  'opencivicdata_votesource',
  'opencivicdata_bill',
  'opencivicdata_billabstract',
  'opencivicdata_billversion',
  'opencivicdata_billsponsorship',
  'opencivicdata_billsource',
  'opencivicdata_membership',
  'opencivicdata_person',
  'opencivicdata_personidentifier',
  'opencivicdata_searchablebill',
];

/** Columns decoded beyond DUMP_TABLES' where the copy statement lists them (names only; never a contact column). */
const EXTRA_COLUMNS: Partial<Record<DumpTableName, readonly string[]>> = {
  opencivicdata_person: ['name', 'given_name', 'family_name'],
  opencivicdata_legislativesession: ['name'],
};

/** The person columns an extract keeps; every other field of a person line is written as `\N`. */
const PERSON_KEPT: ReadonlySet<string> = new Set(['id', 'name', 'given_name', 'family_name']);

const EXTRACT_FILE = 'extract.json';
const END = '\\.';
const FLUSH_CHARS = 1 << 20;

/** Where a table's statement and lines come from: the dump's ranges or a restore folder. */
type TableSource = {
  /** The table's COPY statement as one line. */
  statement(table: DumpTableName): Promise<string>;
  /** Streams the table's data lines exactly as read (no end marker); returns the original's SHA-256. */
  lines(table: DumpTableName, onLine: (line: string) => void): Promise<string>;
};

/** A file of COPY lines, written in large pieces. */
class LineFile {
  readonly #fd: number;
  #parts: string[] = [];
  #chars = 0;

  constructor(path: string, statement: string) {
    this.#fd = openSync(path, 'w');
    this.write(statement);
  }

  write(line: string): void {
    this.#parts.push(line, '\n');
    this.#chars += line.length + 1;
    if (this.#chars >= FLUSH_CHARS) this.flush();
  }

  flush(): void {
    if (this.#parts.length === 0) return;
    writeSync(this.#fd, this.#parts.join(''));
    this.#parts = [];
    this.#chars = 0;
  }

  /** Writes the end marker and closes the file. */
  end(): void {
    this.write(END);
    this.flush();
    closeSync(this.#fd);
  }

  /** Closes the file without its end marker (a failed read). */
  abandon(): void {
    closeSync(this.#fd);
  }
}

function emptyTables(): Record<IntakeTableName, DumpRow[]> {
  return {
    opencivicdata_jurisdiction: [],
    opencivicdata_legislativesession: [],
    opencivicdata_organization: [],
    opencivicdata_membership: [],
    opencivicdata_voteevent: [],
    opencivicdata_votecount: [],
    opencivicdata_personvote: [],
    opencivicdata_person: [],
    opencivicdata_votesource: [],
    opencivicdata_bill: [],
    opencivicdata_billabstract: [],
    opencivicdata_billversion: [],
    opencivicdata_billsponsorship: [],
    opencivicdata_billsource: [],
  };
}

const text = (row: DumpRow, column: string): string => row[column] ?? '';

/** A person line with every column but the kept name columns written as `\N`. */
function personLine(line: string, columns: readonly string[]): string {
  return line
    .split('\t')
    .map((field, i) => (PERSON_KEPT.has(columns[i] ?? '') ? field : '\\N'))
    .join('\t');
}

/** True when a session starts on or after INTAKE_FROM, or has no start date. */
function sessionKept(start: string): boolean {
  const raw = start.trim();
  return raw === '' || (startDay(raw) ?? '') >= INTAKE_FROM;
}

type KeepState = {
  readonly jurisdictionState: Map<string, string>;
  readonly sessionState: Map<string, string>;
  readonly sessionKept: Set<string>;
  readonly orgState: Map<string, string>;
  readonly chamberOrgs: Set<string>;
  readonly partyOrgs: Set<string>;
  readonly eventState: Map<string, string>;
  readonly namedBills: Map<string, string>;
  readonly billState: Map<string, string>;
  readonly personStates: Map<string, Set<string>>;
};

function addPerson(keep: KeepState, person: string, state: string): void {
  if (person === '') return;
  const set = keep.personStates.get(person) ?? new Set<string>();
  set.add(state);
  keep.personStates.set(person, set);
}

/** The states a decoded row of `table` is kept for (empty: dropped), recording the ids later tables filter on. */
function keepRow(
  table: DumpTableName,
  row: DumpRow,
  keep: KeepState,
  allStates: readonly string[],
): readonly string[] {
  const one = (state: string | undefined): readonly string[] =>
    state === undefined ? [] : [state];
  switch (table) {
    case 'opencivicdata_legislativesession': {
      const state = keep.jurisdictionState.get(text(row, 'jurisdiction_id'));
      if (state !== undefined) {
        keep.sessionState.set(text(row, 'id'), state);
        if (sessionKept(text(row, 'start_date'))) keep.sessionKept.add(text(row, 'id'));
      }
      return one(state);
    }
    case 'opencivicdata_organization': {
      if (text(row, 'classification') === 'party') {
        keep.partyOrgs.add(text(row, 'id'));
        return allStates;
      }
      const state = keep.jurisdictionState.get(text(row, 'jurisdiction_id'));
      if (state === undefined) return [];
      keep.orgState.set(text(row, 'id'), state);
      if (chamberBodyKey(state, text(row, 'classification'), { registered: 'any' }) !== null) {
        keep.chamberOrgs.add(text(row, 'id'));
      }
      return [state];
    }
    case 'opencivicdata_voteevent': {
      const orgId = text(row, 'organization_id');
      const state = keep.partyOrgs.has(orgId) ? undefined : keep.orgState.get(orgId);
      if (state === undefined || text(row, 'start_date').slice(0, 10) < INTAKE_FROM) return [];
      keep.eventState.set(text(row, 'id'), state);
      const bill = text(row, 'bill_id');
      if (bill !== '') keep.namedBills.set(bill, state);
      return [state];
    }
    case 'opencivicdata_votecount':
    case 'opencivicdata_votesource':
      return one(keep.eventState.get(text(row, 'vote_event_id')));
    case 'opencivicdata_personvote': {
      const state = keep.eventState.get(text(row, 'vote_event_id'));
      if (state !== undefined) addPerson(keep, text(row, 'voter_id'), state);
      return one(state);
    }
    case 'opencivicdata_bill': {
      const id = text(row, 'id');
      const session = text(row, 'legislative_session_id');
      const state = keep.sessionKept.has(session)
        ? keep.sessionState.get(session)
        : keep.namedBills.get(id);
      if (state !== undefined) keep.billState.set(id, state);
      return one(state);
    }
    case 'opencivicdata_billsponsorship': {
      const state = keep.billState.get(text(row, 'bill_id'));
      if (state !== undefined) addPerson(keep, text(row, 'person_id'), state);
      return one(state);
    }
    case 'opencivicdata_billabstract':
    case 'opencivicdata_billversion':
    case 'opencivicdata_billsource':
    case 'opencivicdata_searchablebill':
      return one(keep.billState.get(text(row, 'bill_id')));
    case 'opencivicdata_membership': {
      const org = text(row, 'organization_id');
      if (!keep.chamberOrgs.has(org)) return [];
      const state = keep.orgState.get(org);
      if (state !== undefined) addPerson(keep, text(row, 'person_id'), state);
      return one(state);
    }
    case 'opencivicdata_person':
      return [...(keep.personStates.get(text(row, 'id')) ?? [])];
    case 'opencivicdata_jurisdiction':
    case 'opencivicdata_personidentifier':
    case 'opencivicdata_billaction':
      return [];
  }
}

type ReadOutcome = {
  readonly tables: ReadonlyMap<string, IntakeTables>;
  readonly read: Record<string, { rows_kept: number; original_sha256: string }>;
  readonly personColumns: readonly string[];
};

/**
 * The keep rule over every table, each streamed once in INTAKE_READ_ORDER. A requested state whose
 * jurisdiction the source lacks fails with `intake.no_jurisdiction` before anything is written.
 */
async function readTables(
  source: TableSource,
  states: readonly string[],
  opts: { readonly extractDir: string | null; readonly withText: boolean },
): Promise<ReadOutcome> {
  const tables = new Map(states.map((state) => [state, emptyTables()]));
  const keep: KeepState = {
    jurisdictionState: new Map(),
    sessionState: new Map(),
    sessionKept: new Set(),
    orgState: new Map(),
    chamberOrgs: new Set(),
    partyOrgs: new Set(),
    eventState: new Map(),
    namedBills: new Map(),
    billState: new Map(),
    personStates: new Map(),
  };
  const read: Record<string, { rows_kept: number; original_sha256: string }> = {};
  let personColumns: readonly string[] = [];

  for (const table of INTAKE_READ_ORDER) {
    const statement = await source.statement(table);
    const columns = copyColumns(statement);
    requireColumns(table, columns, dumpTableColumns(table));
    const wanted = [
      ...dumpTableColumns(table),
      ...(EXTRA_COLUMNS[table] ?? []).filter((column) => columns.includes(column)),
    ];
    const path = opts.extractDir === null ? null : join(opts.extractDir, `${table}.copy`);
    const readsLines =
      table !== 'opencivicdata_personidentifier' &&
      (table !== 'opencivicdata_searchablebill' || opts.withText);
    if (table === 'opencivicdata_person') {
      personColumns = columns.filter((column) => PERSON_KEPT.has(column));
    }
    if (!readsLines) {
      if (path !== null) new LineFile(path, statement).end();
      continue;
    }

    if (table === 'opencivicdata_jurisdiction') {
      // Buffered, so a missing jurisdiction fails the run before any file is written.
      const kept: string[] = [];
      const seen = new Set<string>();
      const requested = new Set(states);
      let lineNumber = 0;
      const sha = await source.lines(table, (line) => {
        lineNumber += 1;
        const row = decodeCopyLine(line, columns, wanted, lineNumber);
        const state = jurisdictionState(text(row, 'id'));
        if (state === null || !requested.has(state) || seen.has(text(row, 'id'))) return;
        seen.add(text(row, 'id'));
        kept.push(line);
        keep.jurisdictionState.set(text(row, 'id'), state);
        tables.get(state)?.opencivicdata_jurisdiction.push(row);
      });
      if (states.some((state) => !seen.has(stateJurisdictionId(state)))) {
        throw new IntakeError('intake.no_jurisdiction');
      }
      if (opts.extractDir !== null && path !== null) {
        mkdirSync(opts.extractDir, { recursive: true });
        const out = new LineFile(path, statement);
        for (const line of kept) out.write(line);
        out.end();
      }
      read[table] = { rows_kept: kept.length, original_sha256: sha };
      continue;
    }

    const out = path === null ? null : new LineFile(path, statement);
    let kept = 0;
    let lineNumber = 0;
    const partyLines: { line: string; row: DumpRow }[] = [];
    try {
      const sha = await source.lines(table, (line) => {
        lineNumber += 1;
        const row = decodeCopyLine(line, columns, wanted, lineNumber);
        if (
          table === 'opencivicdata_membership' &&
          keep.partyOrgs.has(text(row, 'organization_id'))
        ) {
          partyLines.push({ line, row });
          return;
        }
        const to = keepRow(table, row, keep, states);
        if (to.length === 0) return;
        kept += 1;
        out?.write(table === 'opencivicdata_person' ? personLine(line, columns) : line);
        if (table === 'opencivicdata_searchablebill') return;
        for (const state of to) tables.get(state)?.[table as IntakeTableName].push(row);
      });
      // Party memberships of the people kept, filtered once the table's single pass has ended.
      for (const { line, row } of partyLines) {
        const to = keep.personStates.get(text(row, 'person_id'));
        if (to === undefined) continue;
        kept += 1;
        out?.write(line);
        for (const state of to) tables.get(state)?.opencivicdata_membership.push(row);
      }
      out?.end();
      read[table] = { rows_kept: kept, original_sha256: sha };
    } catch (error) {
      out?.abandon();
      throw error;
    }
  }
  return { tables, read, personColumns };
}

/** The extract folder of a month, refused when it already holds `extract.json`. */
function extractFolder(extractTo: string | null, month: string): string | null {
  if (extractTo === null) return null;
  const dir = join(extractTo, month);
  if (existsSync(join(dir, EXTRACT_FILE))) {
    throw new IntakeError('intake.extract_exists');
  }
  return dir;
}

function buildMeta(fields: {
  month: string;
  url: string;
  lastModified: string | null;
  fetchedAt: string | null;
  source: 'fetch' | 'restore';
  withText: boolean;
  states: readonly string[];
  outcome: ReadOutcome;
}): ExtractMeta {
  return ExtractMetaSchema.parse({
    month: fields.month,
    url: fields.url,
    last_modified: fields.lastModified,
    fetched_at: fields.fetchedAt,
    source: fields.source,
    from: INTAKE_FROM,
    with_text: fields.withText,
    states: [...fields.states],
    person_columns: [...fields.outcome.personColumns],
    tables: fields.outcome.read,
  });
}

async function writeExtractMeta(dir: string | null, meta: ExtractMeta): Promise<void> {
  if (dir === null) return;
  mkdirSync(dir, { recursive: true });
  await writeFile(join(dir, EXTRACT_FILE), `${JSON.stringify(meta, null, 2)}\n`);
}

/**
 * The dump of the current month (else the month before), read by byte range: the table of
 * contents (archive version 1.14 only), then each table's range once. Never the whole file, never
 * the cursor. `fetchedAt` is the run's instant at the start of the first range read.
 */
export async function readDumpTables(
  ctx: RunContext,
  states: readonly string[],
  opts: { extractTo: string | null; withText: boolean; fetchedAt: string },
): Promise<IntakeRead> {
  const dump = await locateDump(ctx);
  const extractDir = extractFolder(opts.extractTo, dump.month);
  const { toc } = await readDumpToc(ctx, dump.url, dump.bytes);
  verifyTocTables(toc);
  const entries = tableDataEntries(toc);
  const entryOf = (table: DumpTableName) => {
    const entry = entries.get(table);
    if (entry?.copyStmt === null || entry?.copyStmt === undefined) {
      throw new DumpTableMissing(table);
    }
    return { ...entry, copyStmt: entry.copyStmt };
  };
  const source: TableSource = {
    statement: (table) => Promise.resolve(entryOf(table).copyStmt.trim()),
    async lines(table, onLine) {
      const entry = entryOf(table);
      const range = dataRange(toc, table, dump.bytes);
      const done = await streamRange(
        ctx,
        dump.url,
        range.start,
        range.endExclusive,
        async (body) => {
          for await (const line of inflateTableLines(body, {
            dumpId: entry.dumpId,
            intSize: toc.intSize,
          })) {
            onLine(line);
          }
        },
      );
      return done.sha256;
    },
  };
  const outcome = await readTables(source, states, { extractDir, withText: opts.withText });
  const meta = buildMeta({
    month: dump.month,
    url: dump.url,
    lastModified: dump.lastModified,
    fetchedAt: opts.fetchedAt,
    source: 'fetch',
    withText: opts.withText,
    states,
    outcome,
  });
  await writeExtractMeta(extractDir, meta);
  return { tables: outcome.tables, meta };
}

/** Streams a UTF-8 file's lines, hashing every byte; `onLine` returns false to stop handing lines on. */
async function scanFile(path: string, onLine: (line: string) => boolean): Promise<string> {
  const hash = createHash('sha256');
  const decoder = new StringDecoder('utf8');
  const stream = createReadStream(path);
  let pending = '';
  let open = true;
  try {
    for await (const chunk of stream) {
      const bytes = chunk as Buffer;
      hash.update(bytes);
      if (!open) continue;
      const data = pending + decoder.write(bytes);
      let from = 0;
      let newline = data.indexOf('\n', from);
      while (newline !== -1 && open) {
        open = onLine(data.slice(from, newline));
        from = newline + 1;
        newline = data.indexOf('\n', from);
      }
      pending = open ? data.slice(from) : '';
    }
    if (open) {
      pending += decoder.end();
      if (pending !== '') onLine(pending);
    }
  } finally {
    stream.destroy();
  }
  return hash.digest('hex');
}

/** The COPY statement of a restored table file; DumpTableMissing when it has none. */
async function restoreStatement(dir: string, table: DumpTableName): Promise<string> {
  const path = restoredTablePath(dir, table);
  let found: string | null = null;
  const stream = createReadStream(path);
  const decoder = new StringDecoder('utf8');
  let pending = '';
  try {
    for await (const chunk of stream) {
      pending += decoder.write(chunk as Buffer);
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      found = lines.find((line) => line.startsWith('COPY ')) ?? null;
      if (found !== null) break;
    }
    if (found === null && pending.startsWith('COPY ')) found = pending;
  } finally {
    stream.destroy();
  }
  if (found === null) throw new DumpTableMissing(table);
  return found;
}

/** The columns of a restored table's COPY statement; DumpTableMissing when it has none. */
export async function restoreColumns(
  dir: string,
  table: DumpTableName,
): Promise<readonly string[]> {
  try {
    await access(restoredTablePath(dir, table));
  } catch {
    throw new DumpTableMissing(table);
  }
  return copyColumns(await restoreStatement(dir, table));
}

/**
 * Hands each data line of a restored table (after its COPY line, up to `\.`) to `onLine` with the
 * statement's columns; returns the file's SHA-256. DumpTableMissing when the file or its COPY line
 * is absent.
 */
export async function scanRestoreTable(
  dir: string,
  table: DumpTableName,
  onLine: (line: string, columns: readonly string[]) => void,
): Promise<string> {
  const path = restoredTablePath(dir, table);
  try {
    await access(path);
  } catch {
    throw new DumpTableMissing(table);
  }
  // Held in an object: a variable assigned only in the callback reads as never assigned.
  const found: { columns: readonly string[] | null } = { columns: null };
  const sha = await scanFile(path, (line) => {
    if (found.columns === null) {
      if (line.startsWith('COPY ')) found.columns = copyColumns(line);
      return true;
    }
    if (line === END) return false;
    onLine(line, found.columns);
    return true;
  });
  if (found.columns === null) throw new DumpTableMissing(table);
  return sha;
}

/** A restore folder's own `extract.json` when it holds a valid one. */
async function ownMeta(dir: string): Promise<ExtractMeta | null> {
  const path = join(dir, EXTRACT_FILE);
  if (!existsSync(path)) return null;
  const parsed = ExtractMetaSchema.safeParse(JSON.parse(await readFile(path, 'utf8')));
  return parsed.success ? parsed.data : null;
}

/**
 * The tables of a restore-layout folder (`<table>.copy` per table of DUMP_TABLES, as `pg_restore
 * --data-only --table` writes them or as an extract holds them) for `month`. A missing table fails
 * with DumpTableMissing before any row is read. `fetched_at` is `--fetched-at`, else the folder's
 * own `extract.json` value, else null.
 */
export async function readRestoreTables(
  dir: string,
  month: string,
  states: readonly string[],
  opts: { extractTo: string | null; withText: boolean; fetchedAt: string | null },
): Promise<IntakeRead> {
  for (const spec of DUMP_TABLES) {
    try {
      await access(restoredTablePath(dir, spec.table));
    } catch {
      throw new DumpTableMissing(spec.table);
    }
  }
  const own = await ownMeta(dir);
  const extractDir = extractFolder(opts.extractTo, month);
  const source: TableSource = {
    statement: (table) => restoreStatement(dir, table),
    lines: (table, onLine) =>
      scanRestoreTable(dir, table, (line) => {
        onLine(line);
      }),
  };
  const outcome = await readTables(source, states, { extractDir, withText: opts.withText });
  const meta = buildMeta({
    month,
    url: dumpUrl(month),
    lastModified: own?.last_modified ?? null,
    fetchedAt: opts.fetchedAt ?? own?.fetched_at ?? null,
    source: 'restore',
    withText: opts.withText,
    states,
    outcome,
  });
  await writeExtractMeta(extractDir, meta);
  return { tables: outcome.tables, meta };
}
