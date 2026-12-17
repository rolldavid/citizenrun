// Reads a body's motion-rule fixtures (DATA-records-motion-rules "Fixtures") and runs them
// (TEST-records-motion-rules): `runMotionRuleFixtures` parses each saved record with its source's
// parser and runs the body's cases through classifyRollCalls, tieVersions and decideRollCalls
// together, as in a full chamber; `readBodyFixtures` runs the Voteview excerpts and Open States
// records through the facts functions PIPE-spike-labels reads.
import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ROLL_CALL_KINDS,
  ROLL_CALL_NOT_COUNTED_REASONS,
  YES_RELATIONS,
  congressMeasureKey,
  congressMeasureTypeOf,
  measureVersionKey,
  openStatesMeasureKey,
  parseMeasureKey,
  rollCallKey,
} from '@citizenrun/shared/record';
import type {
  CongressMeasureType,
  RollCallKind,
  RollCallNotCountedReason,
  YesRelation,
} from '@citizenrun/shared/record';
import { z } from 'zod';
import { loadMotionRulesSync } from '../lib/data-files-records.ts';
import type { MotionRulesFile } from '../lib/data-files-records.ts';
import { dataDir } from '../lib/paths.ts';
import { parseYamlWith } from '../lib/yaml.ts';
import { parseBillStatus } from '../sources/govinfo.ts';
import type { BillStatus } from '../sources/govinfo.ts';
import { clerkRollCallKey, parseClerkRollCall } from '../sources/house-clerk.ts';
import { parseTextArray } from '../sources/openstates-dump/tables.ts';
import type { DumpRow } from '../sources/openstates-dump/tables.ts';
import { parseSenateRollCall } from '../sources/senate-lis.ts';
import { measureKeyFromBillNumber, parseRollcalls } from '../sources/voteview.ts';
import type { VoteviewRollCall } from '../sources/voteview.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { cleanText } from './congress-rows.ts';
import { classifyRollCalls, decideRollCalls, openStatesMeasureType } from './motion-rules.ts';
import type { CompiledMotionRules } from './motion-rules.ts';
import { datedVersions } from './openstates-build.ts';
import { congressRollCallFacts, stateRollCallFacts } from './select.ts';
import type { RollCallFacts } from './select.ts';
import type { IngestRollCall, RollCallRow, VersionRow } from './types.ts';
import { tieVersions } from './versions.ts';
import { appendAll } from '../lib/arrays.ts';
import { loadRecordsFiles } from '../lib/data-files-records.ts';
import { runLocalActionFixtures } from './local-fixtures.ts';

export function fixturesDir(body: string): string {
  return join(dataDir(), 'records', 'motion-rules', '__fixtures__', body);
}

export const ExpectedFileSchema = z.record(
  z.string().regex(/^[A-Za-z0-9_.-]+\.(?:csv|json|xml)$/),
  z.strictObject({
    roll_call: z.string().min(1).optional(),
    kind: z.enum(ROLL_CALL_KINDS),
    yes_relation: z.enum(YES_RELATIONS),
    not_counted_reason: z.enum(ROLL_CALL_NOT_COUNTED_REASONS).nullable(),
  }),
);
export type ExpectedFile = z.infer<typeof ExpectedFileSchema>;

/** The folders a body's fixture folder may hold beside its records. */
const SUPPORT = new Set(['measures', 'texts', 'expected.yaml']);
/** The records the facts functions read; a `.xml` record is read by `runMotionRuleFixtures` only. */
const RECORD = /\.(?:csv|json)$/;
const XML_RECORD = /\.xml$/;
const BILLSTATUS = /^BILLSTATUS-(\d{1,3})(hr|s|hres|sres|hjres|sjres|hconres|sconres)(\d+)\.xml$/;

export type BodyFixtures = {
  /** Each record's file name and the facts the code gives for its roll call. */
  readonly facts: ReadonlyMap<string, RollCallFacts>;
  readonly expected: ExpectedFile;
  readonly bills: ReadonlyMap<string, BillStatus>;
};

async function savedText(path: string): Promise<string> {
  const { bytes } = await readSavedSample(path);
  return Buffer.from(bytes).toString('utf8');
}

/** The one roll call of a Voteview excerpt, parsed with the excerpt's own header. */
export function excerptRollCall(csv: string): VoteviewRollCall {
  const header = (csv.split('\n', 1)[0] ?? '').replace(/\r$/, '');
  const rows = parseRollcalls(csv, header.split(','));
  const [row] = rows;
  if (rows.length !== 1 || row === undefined) {
    throw new Error('a Voteview fixture holds exactly one roll call');
  }
  return row;
}

type TableDoc = {
  columns: readonly string[];
  row?: readonly (string | null)[];
  rows?: readonly (readonly (string | null)[])[];
};

function toRow(columns: readonly string[], values: readonly (string | null)[]): DumpRow {
  return Object.fromEntries(columns.map((column, i) => [column, values[i] ?? null]));
}

function tableRows(doc: TableDoc): DumpRow[] {
  if (doc.row !== undefined) return [toRow(doc.columns, doc.row)];
  return (doc.rows ?? []).map((values) => toRow(doc.columns, values));
}

const OpenStatesRecordSchema = z.strictObject({
  member_tally: z
    .strictObject({ yes: z.int().nonnegative(), no: z.int().nonnegative() })
    .optional(),
  voteevent: z.strictObject({ columns: z.array(z.string()), row: z.array(z.string().nullable()) }),
  votecount: z.strictObject({
    columns: z.array(z.string()),
    rows: z.array(z.array(z.string().nullable())),
  }),
  bill: z.strictObject({ columns: z.array(z.string()), row: z.array(z.string().nullable()) }),
  billversion: z.strictObject({
    columns: z.array(z.string()),
    rows: z.array(z.array(z.string().nullable())),
  }),
});

/** The saved aggregate is a fallback, never an addition to explicit source counts. */
function fixtureCounts(doc: z.infer<typeof OpenStatesRecordSchema>, voteId: string): DumpRow[] {
  const rows = tableRows(doc.votecount);
  const tally = doc.member_tally;
  if (!tally) return rows;
  if (
    rows.some(
      (row) =>
        row['vote_event_id'] === voteId && (row['option'] === 'yes' || row['option'] === 'no'),
    )
  ) {
    throw new Error('an Open States record mixes explicit counts with a member tally');
  }
  return (['yes', 'no'] as const).map((option) => ({
    vote_event_id: voteId,
    option,
    value: String(tally[option]),
  }));
}

export async function readBodyFixtures(
  body: string,
  rules: CompiledMotionRules,
): Promise<BodyFixtures> {
  const dir = fixturesDir(body);
  const names = (await readdir(dir)).sort();
  const records = names.filter((name) => RECORD.test(name) && !name.endsWith('.meta.json'));
  const unknown = names.filter(
    (name) =>
      !SUPPORT.has(name) &&
      !records.includes(name) &&
      !XML_RECORD.test(name) &&
      !name.endsWith('.meta.json'),
  );
  if (unknown.length > 0) {
    throw new Error(`a fixture folder holds an unknown file: ${unknown.join(', ')}`);
  }
  const expected = parseYamlWith(
    await readFile(join(dir, 'expected.yaml'), 'utf8'),
    `${body}/expected.yaml`,
    ExpectedFileSchema,
  );

  const bills = new Map<string, BillStatus>();
  const measureNames = names.includes('measures')
    ? (await readdir(join(dir, 'measures'))).sort()
    : [];
  for (const name of measureNames) {
    if (name.endsWith('.meta.json')) continue;
    const match = BILLSTATUS.exec(name);
    if (match === null) throw new Error(`not a bill status file name: ${name}`);
    const key = congressMeasureKey(
      Number(match[1]),
      match[2] as CongressMeasureType,
      Number(match[3]),
    );
    bills.set(key, parseBillStatus(await savedText(join(dir, 'measures', name)), key));
  }

  const facts = new Map<string, RollCallFacts>();
  const congress = new Map<string, { name: string; rc: VoteviewRollCall }[]>();
  const states = new Map<
    string,
    {
      votes: { name: string; vote: DumpRow }[];
      counts: DumpRow[];
      bill: DumpRow;
      versions: DumpRow[];
    }
  >();
  for (const name of records) {
    const text = await savedText(join(dir, name));
    if (name.endsWith('.csv')) {
      const rc = excerptRollCall(text);
      const group = rc.measureKey ?? `roll-call:${rc.rollCallKey}`;
      congress.set(group, [...(congress.get(group) ?? []), { name, rc }]);
    } else {
      const doc = OpenStatesRecordSchema.parse(JSON.parse(text));
      const [vote] = tableRows(doc.voteevent);
      const [bill] = tableRows(doc.bill);
      if (vote === undefined || bill === undefined)
        throw new Error('an Open States record without its vote or bill');
      const billId = bill['id'] ?? '';
      const entry = states.get(billId) ?? {
        votes: [],
        counts: [],
        bill,
        versions: tableRows(doc.billversion),
      };
      entry.votes.push({ name, vote });
      appendAll(entry.counts, fixtureCounts(doc, vote['id'] ?? ''));
      states.set(billId, entry);
    }
  }
  for (const [group, list] of congress) {
    const out = congressRollCallFacts({
      rules,
      rollCalls: list.map((item) => item.rc),
      bill: bills.get(group) ?? null,
    });
    for (const item of list) {
      const found = out.find((f) => f.key === item.rc.rollCallKey);
      if (found !== undefined) facts.set(item.name, found);
    }
  }
  for (const entry of states.values()) {
    const out = stateRollCallFacts({
      rules,
      votes: entry.votes.map((item) => item.vote),
      voteCounts: entry.counts,
      bill: entry.bill,
      billVersions: entry.versions,
      textSha256: null,
      hasAbstract: false,
    });
    for (const item of entry.votes) {
      const found = out.find((f) => f.key === `openstates:${item.vote['id'] ?? ''}`);
      if (found !== undefined) facts.set(item.name, found);
    }
  }
  return { facts, expected, bills };
}

// --- TEST-records-motion-rules: every body's cases through the records method ---

export type FixtureOutcome = {
  readonly kind: RollCallKind;
  readonly yes_relation: YesRelation;
  readonly not_counted_reason: RollCallNotCountedReason | null;
};

export type FixtureResult = {
  readonly body: string;
  /** The record's file name; for a row of `expected.yaml` without a record, that row's key. */
  readonly file: string;
  readonly rollCall: string | null;
  readonly expected: FixtureOutcome | null;
  readonly got: FixtureOutcome | null;
  readonly pass: boolean;
  /** The case's roll call as the method wrote it; null for a row without a record. */
  readonly decided: RollCallRow | null;
  /** Why the case fails other than by its values: a record without a row, a row without a record, another roll call. */
  readonly problem: string | null;
};

const QUESTION_MAX = 300;
const MOTION_MAX = 1000;
const TITLE_MAX = 2000;
/** The value a case's source link and check time take when the record is read from a fixture. */
const NO_QUESTION = 'Question not given';

function motionTextOf(question: string, description: string): string {
  const joined = description.trim() === '' ? question : `${question}: ${description}`;
  return cleanText(joined, MOTION_MAX) ?? question;
}

type CaseBase = Pick<IngestRollCall, 'source_url' | 'checked_at'>;

function congressRow(
  fields: {
    key: string;
    body: string;
    congress: number;
    session: number;
    number: number;
    date: string;
    question: string;
    description: string;
    measureKey: string | null;
    yes: number;
    no: number;
    result: string;
  },
  bills: ReadonlyMap<string, BillStatus>,
  base: CaseBase,
): IngestRollCall {
  const question = cleanText(fields.question, QUESTION_MAX) ?? NO_QUESTION;
  const measure = fields.measureKey === null ? null : parseMeasureKey(fields.measureKey);
  const bill = fields.measureKey === null ? undefined : bills.get(fields.measureKey);
  return {
    ...base,
    source_key: fields.key,
    body_key: fields.body,
    session: `${String(fields.congress)}-${String(fields.session)}`,
    roll_number: String(fields.number),
    vote_date: fields.date,
    motion_text: motionTextOf(question, fields.description),
    question,
    procedure: fields.description.trim() === '' ? [] : [fields.description],
    measure_key: measure?.source === 'congress' ? fields.measureKey : null,
    measure_type: measure?.source === 'congress' ? congressMeasureTypeOf(measure.type) : null,
    measure_title: bill === undefined ? null : cleanText(bill.title, TITLE_MAX),
    yes_count: fields.yes,
    no_count: fields.no,
    present_count: null,
    not_voting_count: null,
    party_tallies: null,
    tally_only: false,
    result: fields.result,
    passed: null,
    cross_check: 'voteview_only',
  };
}

/** A Senate file's document (`S.J.Res.` and `98`) as a Voteview bill number (`SJRES98`). */
function senateBillNumber(type: string | null, number: string | null): string | null {
  if (type === null || number === null) return null;
  return `${type}${number}`.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

/** One Congress version row per text version of a bill status, with no text yet. */
function congressVersions(status: BillStatus): VersionRow[] {
  const rows: VersionRow[] = [];
  for (const version of status.versions) {
    let key: string;
    try {
      key = measureVersionKey(status.measureKey, version.code);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      continue;
    }
    rows.push({
      source_key: key,
      measure_key: status.measureKey,
      version_code: version.code,
      version_date: version.date,
      dated_versions: [],
      source_url: null,
      raw_sha256: null,
      full_text_sha256: null,
      full_text_chars: null,
      text_basis: null,
      text_sha256: null,
      text_chars: null,
      division_text_sha256: [],
      units_from_summary: false,
      code_half: null,
    });
  }
  return rows;
}

function tallyOf(counts: readonly DumpRow[], voteId: string, option: 'yes' | 'no'): number {
  return counts
    .filter((row) => row['vote_event_id'] === voteId && row['option'] === option)
    .reduce((sum, row) => sum + Number(row['value'] ?? '0'), 0);
}

function textElements(value: string | null | undefined): readonly string[] {
  if (value === null || value === undefined) return [];
  try {
    return parseTextArray(value);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return [];
  }
}

type BodyCases = {
  readonly rows: Map<string, IngestRollCall>;
  readonly versions: VersionRow[];
  readonly today: string;
};

async function readCases(body: string, dir: string): Promise<BodyCases> {
  const names = (await readdir(dir)).sort();
  const fetched: string[] = [];
  const bills = new Map<string, BillStatus>();
  const measureNames = names.includes('measures')
    ? (await readdir(join(dir, 'measures'))).sort()
    : [];
  for (const name of measureNames) {
    if (name.endsWith('.meta.json')) continue;
    const match = BILLSTATUS.exec(name);
    if (match === null) throw new Error(`not a bill status file name: ${name}`);
    const key = congressMeasureKey(
      Number(match[1]),
      match[2] as CongressMeasureType,
      Number(match[3]),
    );
    const { bytes, meta } = await readSavedSample(join(dir, 'measures', name));
    fetched.push(meta.fetchedAt);
    bills.set(key, parseBillStatus(Buffer.from(bytes).toString('utf8'), key));
  }
  const rows = new Map<string, IngestRollCall>();
  const versions: VersionRow[] = [...bills.values()].flatMap(congressVersions);
  const stateBills = new Map<string, readonly DumpRow[]>();
  for (const name of names) {
    if (name.endsWith('.meta.json') || !(RECORD.test(name) || XML_RECORD.test(name))) continue;
    const { bytes, meta } = await readSavedSample(join(dir, name));
    fetched.push(meta.fetchedAt);
    const text = Buffer.from(bytes).toString('utf8');
    const base: CaseBase = { source_url: meta.url, checked_at: meta.fetchedAt };
    if (name.endsWith('.csv')) {
      const rc = excerptRollCall(text);
      rows.set(
        name,
        congressRow(
          {
            key: rc.rollCallKey,
            body,
            congress: rc.congress,
            session: rc.session,
            number: rc.clerkRollnumber,
            date: rc.date,
            question: rc.voteQuestion,
            description: rc.voteDesc,
            measureKey: rc.measureKey,
            yes: rc.yea,
            no: rc.nay,
            result: rc.voteResult,
          },
          bills,
          base,
        ),
      );
    } else if (name.startsWith('house_')) {
      const rc = parseClerkRollCall(text);
      rows.set(
        name,
        congressRow(
          {
            key: clerkRollCallKey(rc),
            body,
            congress: rc.congress,
            session: rc.session,
            number: rc.rollNumber,
            date: rc.actionDate,
            question: rc.question,
            description: rc.description,
            measureKey: measureKeyFromBillNumber(rc.congress, rc.legisNum),
            yes: rc.totals.yes,
            no: rc.totals.no,
            result: rc.result,
          },
          bills,
          base,
        ),
      );
    } else if (name.startsWith('senate_')) {
      const rc = parseSenateRollCall(text, new Map());
      if (rc.session !== 1 && rc.session !== 2) throw new Error(`not a session: ${name}`);
      rows.set(
        name,
        congressRow(
          {
            key: rollCallKey({
              chamber: 'senate',
              congress: rc.congress,
              session: rc.session,
              number: rc.voteNumber,
            }),
            body,
            congress: rc.congress,
            session: rc.session,
            number: rc.voteNumber,
            date: rc.voteDate,
            question: rc.question,
            description: '',
            measureKey: measureKeyFromBillNumber(
              rc.congress,
              senateBillNumber(rc.documentType, rc.documentNumber),
            ),
            yes: rc.counts.yeas,
            no: rc.counts.nays,
            result: rc.result,
          },
          bills,
          base,
        ),
      );
    } else if (name.endsWith('.json')) {
      const doc = OpenStatesRecordSchema.parse(JSON.parse(text));
      const [vote] = tableRows(doc.voteevent);
      const [bill] = tableRows(doc.bill);
      if (vote === undefined || bill === undefined) {
        throw new Error('an Open States record without its vote or bill');
      }
      const billId = bill['id'] ?? '';
      const voteId = vote['id'] ?? '';
      const measureKey = openStatesMeasureKey(billId);
      const counts = fixtureCounts(doc, voteId);
      const motion = vote['motion_text'] ?? '';
      if (!stateBills.has(measureKey)) stateBills.set(measureKey, tableRows(doc.billversion));
      rows.set(name, {
        ...base,
        source_key: rollCallKey({ source: 'openstates', voteId }),
        body_key: body,
        session: vote['legislative_session_id'] ?? '',
        roll_number: voteId,
        vote_date: (vote['start_date'] ?? '').slice(0, 10),
        motion_text: motion,
        question: motion,
        procedure: [...textElements(vote['motion_classification'])],
        measure_key: measureKey,
        measure_type: openStatesMeasureType(bill),
        measure_title: bill['title'] ?? null,
        yes_count: tallyOf(counts, voteId, 'yes'),
        no_count: tallyOf(counts, voteId, 'no'),
        present_count: null,
        not_voting_count: null,
        party_tallies: null,
        tally_only: false,
        result: vote['result'] ?? '',
        passed: null,
        cross_check: 'openstates',
      });
    }
  }
  // A state bill's one version: its dated versions, coded by its text (none saved: `title`).
  for (const [measureKey, billVersions] of stateBills) {
    const dated = datedVersions(
      billVersions.map((row) => ({ date: row['date'] ?? null, note: row['note'] ?? null })),
    );
    versions.push({
      source_key: measureVersionKey(measureKey, 'title'),
      measure_key: measureKey,
      version_code: 'title',
      version_date: dated.versions.at(-1)?.date ?? null,
      dated_versions: dated.versions,
      source_url: null,
      raw_sha256: null,
      full_text_sha256: null,
      full_text_chars: null,
      text_basis: null,
      text_sha256: null,
      text_chars: null,
      division_text_sha256: [],
      units_from_summary: false,
      code_half: null,
    });
  }
  const today = fetched.sort().at(-1)?.slice(0, 10) ?? '1970-01-01';
  return { rows, versions, today };
}

function outcome(row: {
  kind: RollCallKind;
  yes_relation: YesRelation;
  not_counted_reason: RollCallNotCountedReason | null;
}): FixtureOutcome {
  return {
    kind: row.kind,
    yes_relation: row.yes_relation,
    not_counted_reason: row.not_counted_reason,
  };
}

function sameOutcome(a: FixtureOutcome, b: FixtureOutcome): boolean {
  return (
    a.kind === b.kind &&
    a.yes_relation === b.yes_relation &&
    a.not_counted_reason === b.not_counted_reason
  );
}

/** One body's cases: classified, tied and decided together, each compared with its row. */
export async function runBodyFixtures(
  repoRoot: string,
  body: string,
  rules: MotionRulesFile,
): Promise<FixtureResult[]> {
  const dir = join(repoRoot, 'data', 'records', 'motion-rules', '__fixtures__', body);
  if (!existsSync(join(dir, 'expected.yaml'))) return [];
  const expected = parseYamlWith(
    await readFile(join(dir, 'expected.yaml'), 'utf8'),
    `${body}/expected.yaml`,
    ExpectedFileSchema,
  );
  const cases = await readCases(body, dir);
  const tier = body.startsWith('us-') ? 'congress' : 'state';
  const ingest = [...cases.rows.values()];
  const classified = classifyRollCalls(rules, ingest);
  const map = tieVersions(tier, classified, cases.versions, cases.today);
  const decided = new Map(decideRollCalls(classified, map).map((row) => [row.source_key, row]));
  const results: FixtureResult[] = [];
  for (const [file, row] of cases.rows) {
    const want = expected[file];
    const got = decided.get(row.source_key);
    const gotOutcome = got === undefined ? null : outcome(got);
    if (want === undefined) {
      results.push({
        body,
        file,
        rollCall: row.source_key,
        expected: null,
        got: gotOutcome,
        pass: false,
        decided: got ?? null,
        problem: 'the record has no row in expected.yaml',
      });
      continue;
    }
    const wantOutcome = outcome(want);
    const otherRollCall = want.roll_call !== undefined && want.roll_call !== row.source_key;
    results.push({
      body,
      file,
      rollCall: row.source_key,
      expected: wantOutcome,
      got: gotOutcome,
      pass: !otherRollCall && gotOutcome !== null && sameOutcome(wantOutcome, gotOutcome),
      decided: got ?? null,
      problem: otherRollCall ? `the row names ${want.roll_call ?? ''}` : null,
    });
  }
  for (const [file, want] of Object.entries(expected)) {
    if (cases.rows.has(file)) continue;
    results.push({
      body,
      file,
      rollCall: want.roll_call ?? null,
      expected: outcome(want),
      got: null,
      pass: false,
      decided: null,
      problem: 'the row has no record',
    });
  }
  return results;
}

const LOCAL_FOLDER = /^legistar_([a-z0-9]+(?:-[a-z0-9]+)*)$/;
const LOCAL_BODY = /^legistar:([a-z0-9]+(?:-[a-z0-9]+)*)$/;

/** The clients with a `legistar_<client>` fixture folder, sorted. */
async function localFixtureClients(repoRoot: string): Promise<string[]> {
  const dir = join(repoRoot, 'data', 'records', 'motion-rules', '__fixtures__');
  if (!existsSync(dir)) return [];
  const clients: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const client = entry.isDirectory() ? LOCAL_FOLDER.exec(entry.name)?.[1] : undefined;
    if (client !== undefined) clients.push(client);
  }
  return clients.sort();
}

/**
 * TEST-records-motion-rules: every `data/records/motion-rules/<body>.yaml` present, its cases
 * under `__fixtures__/<body>/` read with their sources' parsers, each compared with its
 * `expected.yaml` row; then every local client's `__fixtures__/legistar_<client>/` cases through
 * its action table (runLocalActionFixtures).
 */
export async function runMotionRuleFixtures(repoRoot: string): Promise<FixtureResult[]> {
  const files = loadMotionRulesSync(join(repoRoot, 'data'));
  const results: FixtureResult[] = [];
  for (const body of [...files.keys()].sort()) {
    const rules = files.get(body);
    if (rules !== undefined) appendAll(results, await runBodyFixtures(repoRoot, body, rules));
  }
  for (const client of await localFixtureClients(repoRoot)) {
    appendAll(results, await runLocalActionFixtures(repoRoot, client));
  }
  return results;
}

/**
 * True when the body has at least one case and every case passes: a chamber with its rule file;
 * a local body (`legistar:<client>`) with its client's `legistar-clients.yaml` entry.
 */
export async function motionRulesPass(repoRoot: string, bodyKey: string): Promise<boolean> {
  const client = LOCAL_BODY.exec(bodyKey)?.[1];
  if (client !== undefined) {
    const clients = loadRecordsFiles(repoRoot).legistarClients ?? [];
    if (!clients.some((entry) => entry.client === client)) return false;
    const results = await runLocalActionFixtures(repoRoot, client);
    return results.length > 0 && results.every((result) => result.pass);
  }
  const rules = loadMotionRulesSync(join(repoRoot, 'data')).get(bodyKey);
  if (rules === undefined) return false;
  const results = await runBodyFixtures(repoRoot, bodyKey, rules);
  return results.length > 0 && results.every((result) => result.pass);
}
