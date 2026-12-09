// Stage s13-records-openstates (PIPE-records-openstates, for the states of
// `bodies.yaml` whose source is Open States): the monthly dump read by byte range, or the owner's
// restored tables, to each state's roll calls, linked member votes, party tallies, service dates,
// measures, version dates, sponsors, selected texts and link rate. The records method is a
// parameter, so the stage builds and tests without its rules.
import { measureVersionKey, parseMeasureKey, textVersionCode } from '@citizenrun/shared/record';
import { BucketJsonError, recordsStateKey, selectionKey, versionMapKey } from '../lib/bucket.ts';
import { loadParties, loadRecordsFiles } from '../lib/data-files.ts';
import type { RecordsBodyEntry } from '../lib/data-files.ts';
import { repoRoot } from '../lib/paths.ts';
import type { RunContext, StageModule, StageResult } from '../lib/runner.ts';
import { storeText } from '../crawlers/text-store.ts';
import { locateDump } from '../sources/openstates-dump/locate.ts';
import { DumpRangeRefused, dumpUrl } from '../sources/openstates-dump/range.ts';
import { openDumpTables, openRestoredTables } from '../sources/openstates-dump/source.ts';
import type { DumpTables, DumpTransport } from '../sources/openstates-dump/source.ts';
import { DumpFormatChanged, DumpTableMissing } from '../sources/openstates-dump/toc.ts';
import { loadPublishedPeopleKeys } from './inputs.ts';
import { writeIngestReport, writeRecordsRows, writeRecordsState } from './io.ts';
import {
  arrayElements,
  billAbstract,
  billSourceUrl,
  buildRollCall,
  bump,
  cleanText,
  codePoints,
  cutChars,
  datedVersions,
  hostOf,
  measureTypeOf,
  serviceRows,
  sha256Of,
  sponsorRows,
} from './openstates-build.ts';
import type { Counts, PartyLookup, RawBill } from './openstates-build.ts';
import { extractStates, readSelectedTexts } from './openstates-extract.ts';
import type { DumpExtract, StateExtract } from './openstates-extract.ts';
import {
  DumpCursorSchema,
  RECORDS_INGEST_FILES,
  RecordsMeasureRowSchema,
  RecordsMemberServiceRowSchema,
  RecordsMemberVoteRowSchema,
  RecordsRollCallRowSchema,
  RecordsSponsorRowSchema,
  RecordsVersionRowSchema,
  SelectionRowSchema,
  VersionMapRowSchema,
} from './rows.ts';
import type {
  DumpCursor,
  RecordsIngestReport,
  RecordsMeasureRow,
  RecordsMemberServiceRow,
} from './rows.ts';
import type {
  ClassifiedRollCall,
  IngestRollCall,
  RecordsMethod,
  RollCallRow,
  SelectionRow,
  TextToLabel,
  VersionMapRow,
  VersionRow,
} from './types.ts';

export { datedVersions } from './openstates-build.ts';

export const RECORDS_OPENSTATES_STAGE = 's13-records-openstates';

/** Run-level checks that keep every requested state's last good output. */
export const OPENSTATES_BLOCKING_CHECKS = [
  'dump_format_changed',
  'dump_range_refused',
  'dump_table_missing',
] as const;

const FALLBACK = 'fallback=local_fetch_requested';
const DATASET = 'openstates-dump';
const SOURCE_HOSTS_MAX = 50;
const SUBJECTS_MAX = 300;
const SUBJECT_MAX = 200;
const TITLE_MAX = 2000;
const IDENTIFIER_MAX = 80;
const LOW_LINK_RATE = 0.9;
const RESTORE_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** `bodies.yaml` is absent; the ingest stages cannot run (`records.bodies_missing`). */
export class RecordsBodiesMissingError extends Error {
  override readonly name = 'RecordsBodiesMissingError';
  readonly code = 'records.bodies_missing';

  constructor() {
    super('records.bodies_missing');
  }
}

/** A state with no `source: openstates` body in `bodies.yaml`. */
export class RecordsStateNotCoveredError extends Error {
  override readonly name = 'RecordsStateNotCoveredError';

  constructor(state: string) {
    super(`no Open States body for ${state}`);
  }
}

/** A text unit whose hash is not its text's. */
export class TextUnitHashError extends Error {
  override readonly name = 'TextUnitHashError';
}

export type OpenstatesStageOptions = {
  /** The states one run reads the dump for together; absent: every state of `states()`. */
  readonly states?: readonly string[];
  /** `--from-restore <dir> --month <YYYY-MM>` (OI-local-fetches). */
  readonly restore?: { readonly dir: string; readonly month: string } | null;
};

/** Each state's `source: openstates` state bodies, by `sort`. */
export function openstatesBodies(
  bodies: readonly RecordsBodyEntry[],
): ReadonlyMap<string, readonly RecordsBodyEntry[]> {
  const out = new Map<string, RecordsBodyEntry[]>();
  for (const body of [...bodies].sort((a, b) => a.sort - b.sort)) {
    if (body.tier !== 'state' || body.source !== 'openstates' || body.state === null) continue;
    out.set(body.state, [...(out.get(body.state) ?? []), body]);
  }
  return out;
}

function loadBodies(): readonly RecordsBodyEntry[] {
  const bodies = loadRecordsFiles(repoRoot()).bodies;
  if (bodies === null) {
    throw new RecordsBodiesMissingError();
  }
  return bodies;
}

type Check = { name: string; passed: boolean; detail: string };

type CommitState = {
  readonly bodies: readonly string[];
  readonly versionMaps: ReadonlyMap<string, readonly VersionMapRow[]>;
  readonly selections: ReadonlyMap<string, readonly SelectionRow[]>;
  readonly cursor: { readonly month: string; readonly lastModified: string };
};

type BuiltState = {
  readonly rollCalls: readonly RollCallRow[];
  readonly memberVotes: readonly ReturnType<typeof RecordsMemberVoteRowSchema.parse>[];
  readonly members: readonly RecordsMemberServiceRow[];
  readonly measures: readonly RecordsMeasureRow[];
  readonly versions: readonly VersionRow[];
  readonly sponsors: readonly ReturnType<typeof RecordsSponsorRowSchema.parse>[];
  readonly selection: readonly SelectionRow[];
  /** Texts for `cache/text/`: abstracts and the label units. */
  readonly cacheTexts: ReadonlyMap<string, string>;
  readonly counts: Counts;
  readonly rates: Record<string, number>;
  readonly sourceHosts: readonly string[];
  readonly commit: CommitState;
};

type StateOutcome =
  | { readonly kind: 'skipped' }
  | { readonly kind: 'failed'; readonly check: Check }
  | { readonly kind: 'error'; readonly error: unknown }
  | {
      readonly kind: 'built';
      readonly built: BuiltState;
      readonly transport: DumpTransport;
      readonly month: string;
    };

/** A run-level error as the blocking check it is, or null for any other error. */
function runCheck(error: unknown, transport: DumpTransport): Check | null {
  const fallback = transport === 'fetch' ? `; ${FALLBACK}` : '';
  if (error instanceof DumpFormatChanged) {
    return {
      name: 'dump_format_changed',
      passed: false,
      detail: `version=${error.found}${fallback}`,
    };
  }
  if (error instanceof DumpRangeRefused) {
    return {
      name: 'dump_range_refused',
      passed: false,
      detail: `status=${String(error.status)}${fallback}`,
    };
  }
  if (error instanceof DumpTableMissing) {
    return { name: 'dump_table_missing', passed: false, detail: `${error.table}${fallback}` };
  }
  return null;
}

function failAll(
  states: readonly string[],
  error: unknown,
  transport: DumpTransport,
): Map<string, StateOutcome> {
  const check = runCheck(error, transport);
  return new Map(
    states.map((state): [string, StateOutcome] => [
      state,
      check === null ? { kind: 'error', error } : { kind: 'failed', check },
    ]),
  );
}

async function readCursor(ctx: RunContext): Promise<DumpCursor> {
  try {
    return (
      (await ctx.bucket.getJson(recordsStateKey('dump-cursor.json'), DumpCursorSchema)) ?? {
        states: {},
      }
    );
  } catch (error) {
    if (!(error instanceof BucketJsonError)) throw error;
    ctx.log.warn('records.dump_cursor_unreadable', {});
    return { states: {} };
  }
}

// --- Phase one: roll calls, classification and selection (before the texts are read) ---

type PhaseOne = {
  readonly state: StateExtract;
  readonly counts: Counts;
  readonly byBody: ReadonlyMap<string, readonly ClassifiedRollCall[]>;
  readonly memberVotes: readonly ReturnType<typeof RecordsMemberVoteRowSchema.parse>[];
  readonly linkedDays: ReadonlyMap<string, ReadonlyMap<string, readonly string[]>>;
  readonly selection: readonly SelectionRow[];
  readonly selectedBills: ReadonlySet<string>;
};

function phaseOne(
  method: RecordsMethod,
  state: StateExtract,
  bodies: readonly RecordsBodyEntry[],
  lookup: PartyLookup,
  checkedAt: string,
): PhaseOne {
  const counts: Counts = { ...state.counts };
  const rollCalls = new Map<string, IngestRollCall[]>();
  const memberVotes: ReturnType<typeof RecordsMemberVoteRowSchema.parse>[] = [];
  const linkedDays = new Map<string, Map<string, string[]>>();
  for (const event of state.events) {
    const built = buildRollCall(
      event,
      {
        sessionIdentifier: state.sessions.get(event.sessionId) ?? '',
        bill: event.billId === null ? null : (state.bills.get(event.billId) ?? null),
        lookup,
        checkedAt,
      },
      counts,
    );
    if (built === null) continue;
    rollCalls.set(event.bodyKey, [...(rollCalls.get(event.bodyKey) ?? []), built.rollCall]);
    const days = linkedDays.get(event.bodyKey) ?? new Map<string, string[]>();
    for (const vote of built.memberVotes) {
      memberVotes.push(vote);
      const personId = vote.person_key.slice('openstates:'.length);
      days.set(personId, [...(days.get(personId) ?? []), event.voteDate]);
    }
    linkedDays.set(event.bodyKey, days);
  }
  const byBody = new Map<string, readonly ClassifiedRollCall[]>();
  const selection: SelectionRow[] = [];
  const selectedBills = new Set<string>();
  for (const body of bodies) {
    const classified = method.classify({
      bodyKey: body.key,
      rollCalls: rollCalls.get(body.key) ?? [],
    });
    byBody.set(body.key, classified);
    const rows = method.select({ bodyKey: body.key, tier: 'state', rollCalls: classified });
    for (const row of rows) {
      selection.push(row);
      const parsed = parseMeasureKey(row.measure_key);
      if (row.selected && parsed?.source === 'openstates') selectedBills.add(parsed.billId);
    }
  }
  return { state, counts, byBody, memberVotes, linkedDays, selection, selectedBills };
}

// --- Phase two: measures, versions, sponsors, ties and decisions ---

function byKey<T>(key: (row: T) => string): (a: T, b: T) => number {
  return (a, b) => {
    const x = key(a);
    const y = key(b);
    return x < y ? -1 : x > y ? 1 : 0;
  };
}

/** What a selected bill's text gives its version row: the version code, its length and the label text. */
type BillText = {
  readonly code: string;
  readonly fullChars: number | null;
  readonly label: TextToLabel;
};

/**
 * A bill's version code, text length and label text from its raw text (none when the dump has
 * no text), its abstract and its title. Called as each text is read, so only this is kept.
 */
function billText(method: RecordsMethod, bill: RawBill, raw: string | null): BillText {
  const abstract = billAbstract(bill.abstracts);
  const title = cleanText(bill.title ?? '');
  const rawText = raw === null || raw === '' ? null : raw.normalize('NFC');
  const code =
    rawText !== null
      ? textVersionCode(sha256Of(rawText))
      : abstract !== null
        ? textVersionCode(sha256Of(abstract))
        : 'title';
  return {
    code,
    fullChars: rawText === null ? null : codePoints(rawText),
    label: method.textToLabel({ tier: 'state', abstract, rawText, title }),
  };
}

function phaseTwo(
  method: RecordsMethod,
  one: PhaseOne,
  bodies: readonly RecordsBodyEntry[],
  ctx: {
    readonly texts: ReadonlyMap<string, BillText | null>;
    readonly extract: DumpExtract;
    readonly peopleKeys: ReadonlySet<string> | null;
    readonly checkedAt: string;
    readonly today: string;
    readonly cursor: CommitState['cursor'];
  },
): BuiltState {
  const { state, counts } = one;
  const cacheTexts = new Map<string, string>();
  const hosts = new Set<string>();
  const bodyHosts = new Map(bodies.map((body) => [body.key, body.official_hosts]));
  const allHosts = bodies.flatMap((body) => body.official_hosts);

  // Measures: every bill a written roll call names.
  const named = new Set<string>();
  for (const rows of one.byBody.values()) {
    for (const row of rows) {
      const parsed = row.measure_key === null ? null : parseMeasureKey(row.measure_key);
      if (parsed?.source === 'openstates') named.add(parsed.billId);
    }
  }
  const measures: RecordsMeasureRow[] = [];
  const sponsors: ReturnType<typeof RecordsSponsorRowSchema.parse>[] = [];
  const versions: VersionRow[] = [];
  const versionsByMeasure = new Map<string, VersionRow>();
  for (const billId of [...named].sort()) {
    const bill = state.bills.get(billId);
    if (bill === undefined) continue;
    const measureKey = `openstates:${billId}`;
    const dated = datedVersions(bill.versions);
    bump(
      counts,
      dated.versions.length > 0 ? 'bills_with_version_dates' : 'bills_without_version_dates',
    );
    bump(counts, 'version_rows_undated', dated.undated);
    bump(counts, 'version_rows_cut', dated.cut);
    for (const row of sponsorRows(measureKey, bill.sponsors, counts)) sponsors.push(row);

    const bodyKey = bill.fromOrgId === null ? null : (state.chambers.get(bill.fromOrgId) ?? null);
    const sourceUrl = billSourceUrl(
      bill.sources,
      bodyKey === null ? allHosts : (bodyHosts.get(bodyKey) ?? allHosts),
    );
    if (sourceUrl === null) bump(counts, 'measures_no_source');
    else hosts.add(hostOf(sourceUrl));
    const abstract = billAbstract(bill.abstracts);
    let summarySha: string | null = null;
    if (abstract !== null) {
      summarySha = sha256Of(abstract);
      cacheTexts.set(summarySha, abstract);
    }
    const title = cleanText(bill.title ?? '');
    const identifier = cleanText(bill.identifier ?? '');
    const session = bill.sessionId === null ? undefined : state.sessions.get(bill.sessionId);
    if (title === '' || identifier === '' || session === undefined || session === '') {
      bump(counts, 'measures_incomplete');
    } else {
      measures.push({
        source_key: measureKey,
        scope: state.state,
        body_key: bodyKey,
        session,
        identifier: cutChars(identifier, IDENTIFIER_MAX),
        measure_type: measureTypeOf(bill.classification),
        title: cutChars(title, TITLE_MAX),
        source_url: sourceUrl,
        policy_area: null,
        subjects: arrayElements(bill.subject)
          .map((subject) => cutChars(cleanText(subject), SUBJECT_MAX))
          .filter((subject) => subject !== '')
          .slice(0, SUBJECTS_MAX),
        summary_source: abstract === null ? null : 'abstract',
        summary_sha256: summarySha,
        checked_at: ctx.checkedAt,
      });
    }

    if (!one.selectedBills.has(billId)) continue;
    // The selected bill's one version and the text sent to the label call.
    const { code, fullChars, label } = ctx.texts.get(billId) ?? billText(method, bill, null);
    const unitShas = label.units.map((unit) => {
      const sha = sha256Of(unit.text);
      if (sha !== unit.sha256) {
        throw new TextUnitHashError('a text unit does not hash to its sha256');
      }
      cacheTexts.set(sha, unit.text);
      return sha;
    });
    const first = label.units[0];
    const version: VersionRow = {
      source_key: measureVersionKey(measureKey, code),
      measure_key: measureKey,
      version_code: code,
      version_date: dated.versions.at(-1)?.date ?? null,
      dated_versions: dated.versions,
      source_url: null,
      raw_sha256: null,
      full_text_sha256: null,
      full_text_chars: fullChars,
      text_basis: label.basis,
      text_sha256: unitShas[0] ?? null,
      text_chars: first === undefined ? null : codePoints(first.text),
      division_text_sha256: unitShas.length > 1 ? unitShas : [],
      units_from_summary: false,
      code_half: { mixed: label.codeHalf.mixed, quote: label.codeHalf.quote },
    };
    versions.push(version);
    versionsByMeasure.set(measureKey, version);
  }

  // Ties and decisions, per body.
  const rollCalls: RollCallRow[] = [];
  const versionMaps = new Map<string, readonly VersionMapRow[]>();
  const selections = new Map<string, readonly SelectionRow[]>();
  const members: RecordsMemberServiceRow[] = [];
  for (const body of bodies) {
    const classified = one.byBody.get(body.key) ?? [];
    const bodyVersions = [
      ...new Set(
        classified.map((row) => row.measure_key).filter((key): key is string => key !== null),
      ),
    ]
      .map((key) => versionsByMeasure.get(key))
      .filter((row): row is VersionRow => row !== undefined);
    const versionMap = method.tieVersions({
      bodyKey: body.key,
      tier: 'state',
      rollCalls: classified,
      versions: bodyVersions,
      today: ctx.today,
    });
    versionMaps.set(body.key, versionMap);
    selections.set(
      body.key,
      one.selection.filter((row) => row.body_key === body.key),
    );
    for (const row of method.decide({ bodyKey: body.key, rollCalls: classified, versionMap })) {
      rollCalls.push(row);
      hosts.add(hostOf(row.source_url));
    }
    const chamberOrgs = new Set(
      [...state.chambers].filter(([, key]) => key === body.key).map(([orgId]) => orgId),
    );
    for (const row of serviceRows(
      body.key,
      chamberOrgs,
      one.linkedDays.get(body.key) ?? new Map(),
      ctx.extract.memberships,
    )) {
      members.push(row);
    }
  }

  // Counts and rates.
  const memberRows = counts['member_rows'] ?? 0;
  const linkedRows = counts['linked_rows'] ?? 0;
  const rates: Record<string, number> = {};
  if (memberRows > 0) {
    rates['link_rate'] = linkedRows / memberRows;
    rates['artefact_share'] = (counts['artefact_rows'] ?? 0) / memberRows;
  }
  const voters = new Set(one.memberVotes.map((vote) => vote.person_key));
  counts['voters_not_in_person'] = [...voters].filter(
    (key) => !ctx.extract.personIds.has(key.slice('openstates:'.length)),
  ).length;
  if (ctx.peopleKeys !== null) {
    counts['member_votes_person_unknown'] = one.memberVotes.filter(
      (vote) => !(ctx.peopleKeys?.has(vote.person_key) ?? false),
    ).length;
  }
  counts['roll_calls'] = rollCalls.length;
  counts['member_votes'] = one.memberVotes.length;
  counts['members'] = members.length;
  counts['measures'] = measures.length;
  counts['measure_versions'] = versions.length;
  counts['measure_sponsors'] = sponsors.length;
  counts['measures_selected'] = one.selectedBills.size;
  counts['selected_texts'] = [...one.selectedBills].filter((id) => ctx.texts.has(id)).length;

  const sortedHosts = [...hosts].sort();
  if (sortedHosts.length > SOURCE_HOSTS_MAX) {
    counts['source_hosts_cut'] = sortedHosts.length - SOURCE_HOSTS_MAX;
  }
  return {
    rollCalls: rollCalls.sort(byKey((row) => `${row.vote_date}|${row.source_key}`)),
    memberVotes: [...one.memberVotes].sort(byKey((row) => row.source_key)),
    members: members.sort(byKey((row) => `${row.body_key}|${row.person_key}`)),
    measures: measures.sort(byKey((row) => row.source_key)),
    versions: versions.sort(byKey((row) => row.source_key)),
    sponsors: sponsors.sort(byKey((row) => row.source_key)),
    selection: [...one.selection].sort(byKey((row) => `${row.body_key}|${row.measure_key}`)),
    cacheTexts,
    counts,
    rates,
    sourceHosts: sortedHosts.slice(0, SOURCE_HOSTS_MAX),
    commit: {
      bodies: bodies.map((body) => body.key),
      versionMaps,
      selections,
      cursor: ctx.cursor,
    },
  };
}

// --- The run ---

async function prepareRun(
  ctx: RunContext,
  method: RecordsMethod,
  bodiesByState: ReadonlyMap<string, readonly RecordsBodyEntry[]>,
  requested: readonly string[],
  restore: OpenstatesStageOptions['restore'],
): Promise<Map<string, StateOutcome>> {
  const outcomes = new Map<string, StateOutcome>();
  let tables: DumpTables;
  let stale: string[];
  let cursor: CommitState['cursor'];
  const transport: DumpTransport = restore === null || restore === undefined ? 'fetch' : 'restore';
  try {
    if (restore !== null && restore !== undefined) {
      if (!RESTORE_MONTH.test(restore.month)) {
        throw new RangeError('--month is not YYYY-MM');
      }
      stale = [...requested];
      cursor = { month: restore.month, lastModified: 'restore' };
      tables = await openRestoredTables(restore.dir);
    } else {
      const located = await locateDump(ctx);
      const current = await readCursor(ctx);
      stale = [];
      for (const state of requested) {
        const entry = current.states[state];
        if (entry?.dump_month === located.month && entry.last_modified === located.lastModified) {
          outcomes.set(state, { kind: 'skipped' });
          ctx.log.info('records.openstates_not_modified', { state, month: located.month });
        } else {
          stale.push(state);
        }
      }
      if (stale.length === 0) {
        return outcomes;
      }
      cursor = { month: located.month, lastModified: located.lastModified };
      tables = await openDumpTables(ctx, located);
    }
  } catch (error) {
    // DumpNotFound and any other error fail every state with the error; a changed format, a
    // refused range or a missing table with its blocking check.
    const pending = requested.filter((state) => !outcomes.has(state));
    for (const [state, outcome] of failAll(pending, error, transport)) {
      outcomes.set(state, outcome);
    }
    return outcomes;
  }

  let extract: DumpExtract;
  let lookup: PartyLookup;
  try {
    extract = await extractStates(
      tables,
      stale.map((state) => ({ state, bodies: bodiesByState.get(state) ?? [] })),
      ctx.log,
    );
    lookup = {
      partyOrgs: extract.partyOrgs,
      memberships: extract.memberships,
      parties: await loadParties(),
    };
  } catch (error) {
    for (const [state, outcome] of failAll(stale, error, transport)) outcomes.set(state, outcome);
    return outcomes;
  }

  const checkedAt = ctx.now.toISOString();
  const ones = new Map<string, PhaseOne>();
  for (const state of stale) {
    const found = extract.states.get(state);
    try {
      if (found === undefined) throw new RecordsStateNotCoveredError(state);
      ones.set(state, phaseOne(method, found, bodiesByState.get(state) ?? [], lookup, checkedAt));
    } catch (error) {
      outcomes.set(state, { kind: 'error', error });
    }
  }

  const wanted = new Set<string>();
  for (const one of ones.values()) for (const id of one.selectedBills) wanted.add(id);
  const wantedBills = new Map<string, RawBill>();
  for (const one of ones.values()) {
    for (const id of one.selectedBills) {
      const bill = one.state.bills.get(id);
      if (bill !== undefined) wantedBills.set(id, bill);
    }
  }
  let texts: ReadonlyMap<string, BillText | null>;
  try {
    texts = (
      await readSelectedTexts(
        tables,
        wanted,
        (id, raw) => {
          const bill = wantedBills.get(id);
          return bill === undefined ? null : billText(method, bill, raw);
        },
        ctx.log,
      )
    ).texts;
  } catch (error) {
    for (const [state, outcome] of failAll([...ones.keys()], error, transport)) {
      outcomes.set(state, outcome);
    }
    return outcomes;
  }
  const people = await loadPublishedPeopleKeys(ctx);
  for (const [state, one] of ones) {
    try {
      const built = phaseTwo(method, one, bodiesByState.get(state) ?? [], {
        texts,
        extract,
        peopleKeys: people?.keys ?? null,
        checkedAt,
        today: ctx.today,
        cursor,
      });
      outcomes.set(state, { kind: 'built', built, transport, month: cursor.month });
    } catch (error) {
      outcomes.set(state, { kind: 'error', error });
    }
  }
  return outcomes;
}

/**
 * The stage `s13-records-openstates`. One run reads each dump table once for every requested
 * state (`options.states`, else every state of `states()`) and splits the rows by state; a
 * failure in one state never stops another, and a run-level failure (the dump not found, a
 * changed format, a refused range, a missing table) fails every state and keeps its last output.
 */
export function createRecordsOpenstatesStage(
  method: RecordsMethod,
  options: OpenstatesStageOptions = {},
): StageModule {
  let memo: { runId: string; outcomes: Map<string, Promise<StateOutcome>> } | null = null;
  const commits = new Map<string, CommitState>();

  async function outcomeFor(ctx: RunContext, state: string): Promise<StateOutcome> {
    const bodiesByState = openstatesBodies(loadBodies());
    if (!bodiesByState.has(state)) {
      throw new RecordsStateNotCoveredError(state);
    }
    if (memo?.runId !== ctx.runId) {
      memo = { runId: ctx.runId, outcomes: new Map() };
      commits.clear();
    }
    const known = memo.outcomes.get(state);
    if (known !== undefined) {
      return known;
    }
    const requested = [...new Set([...(options.states ?? [...bodiesByState.keys()]), state])]
      .filter((s) => bodiesByState.has(s))
      .filter((s) => !memo?.outcomes.has(s));
    const all = prepareRun(ctx, method, bodiesByState, requested, options.restore);
    for (const s of requested) {
      memo.outcomes.set(
        s,
        all.then(
          (outcomes) =>
            outcomes.get(s) ?? { kind: 'error', error: new RecordsStateNotCoveredError(s) },
        ),
      );
    }
    return (
      memo.outcomes.get(state) ?? { kind: 'error', error: new RecordsStateNotCoveredError(state) }
    );
  }

  return {
    id: RECORDS_OPENSTATES_STAGE,
    milestone: 15,
    blockingChecks: OPENSTATES_BLOCKING_CHECKS,
    states() {
      return Promise.resolve([...openstatesBodies(loadBodies()).keys()]);
    },
    async run(ctx, state, opts): Promise<StageResult> {
      const outcome = await outcomeFor(ctx, state);
      // Each state's built rows are released once written.
      memo?.outcomes.set(state, Promise.resolve({ kind: 'skipped' }));
      switch (outcome.kind) {
        case 'skipped':
          return { files: [], checks: [], datasets: {}, skipped: true };
        case 'failed':
          return { files: [], checks: [outcome.check], datasets: {} };
        case 'error':
          throw outcome.error;
        case 'built':
          break;
      }
      const { built, transport, month } = outcome;
      for (const text of built.cacheTexts.values()) {
        await storeText(ctx.bucket, text);
      }
      const files = [
        await writeRecordsRows(
          opts.out,
          RECORDS_INGEST_FILES.rollCalls,
          RecordsRollCallRowSchema,
          built.rollCalls,
        ),
        await writeRecordsRows(
          opts.out,
          RECORDS_INGEST_FILES.memberVotes,
          RecordsMemberVoteRowSchema,
          built.memberVotes,
        ),
        await writeRecordsRows(
          opts.out,
          RECORDS_INGEST_FILES.members,
          RecordsMemberServiceRowSchema,
          built.members,
        ),
        await writeRecordsRows(
          opts.out,
          RECORDS_INGEST_FILES.measures,
          RecordsMeasureRowSchema,
          built.measures,
        ),
        await writeRecordsRows(
          opts.out,
          RECORDS_INGEST_FILES.versions,
          RecordsVersionRowSchema,
          built.versions,
        ),
        await writeRecordsRows(
          opts.out,
          RECORDS_INGEST_FILES.sponsors,
          RecordsSponsorRowSchema,
          built.sponsors,
        ),
        await writeRecordsRows(
          opts.out,
          RECORDS_INGEST_FILES.selection,
          SelectionRowSchema,
          built.selection,
        ),
      ];
      const report: RecordsIngestReport = {
        stage: RECORDS_OPENSTATES_STAGE,
        scope: state,
        run_id: ctx.runId,
        transport,
        counts: built.counts,
        rates: built.rates,
        source_hosts: [...built.sourceHosts],
        fallbacks: [],
        senate_lis: null,
      };
      await writeIngestReport(opts.out, report);
      const linkRate = built.rates['link_rate'];
      if (linkRate !== undefined && linkRate < LOW_LINK_RATE) {
        ctx.log.warn('records.link_rate_low', { state, linkRate });
      }
      commits.set(state, built.commit);
      return {
        files: [
          ...RECORDS_INGEST_FILE_ORDER.map((name, i) => ({
            name,
            rows: files[i]?.rows ?? 0,
            sha256: files[i]?.sha256 ?? '',
          })),
        ],
        checks: [],
        datasets: {
          [DATASET]: { edition: month, downloaded_on: ctx.today, source_url: dumpUrl(month) },
        },
      };
    },
    async afterCommit(ctx, state) {
      const commit = commits.get(state);
      if (commit === undefined) return;
      for (const body of commit.bodies) {
        await writeRecordsState(
          ctx,
          versionMapKey(body),
          commit.versionMaps.get(body) ?? [],
          VersionMapRowSchema,
        );
        await writeRecordsState(
          ctx,
          selectionKey(body),
          commit.selections.get(body) ?? [],
          SelectionRowSchema,
        );
      }
      const cursor = await readCursor(ctx);
      const next: DumpCursor = {
        states: {
          ...cursor.states,
          [state]: {
            dump_month: commit.cursor.month,
            last_modified: commit.cursor.lastModified,
            finished_at: ctx.now.toISOString(),
          },
        },
      };
      await writeRecordsState(ctx, recordsStateKey('dump-cursor.json'), [next], DumpCursorSchema);
      commits.delete(state);
    },
  };
}

const RECORDS_INGEST_FILE_ORDER = [
  RECORDS_INGEST_FILES.rollCalls,
  RECORDS_INGEST_FILES.memberVotes,
  RECORDS_INGEST_FILES.members,
  RECORDS_INGEST_FILES.measures,
  RECORDS_INGEST_FILES.versions,
  RECORDS_INGEST_FILES.sponsors,
  RECORDS_INGEST_FILES.selection,
] as const;
