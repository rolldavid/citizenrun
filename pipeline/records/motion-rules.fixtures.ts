// Reads a body's motion-rule fixtures (DATA-records-motion-rules "Fixtures") and runs them through
// the code PIPE-spike-labels runs: congressRollCallFacts for Voteview excerpts with their bill status
// files, stateRollCallFacts for Open States vote records.
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ROLL_CALL_KINDS,
  ROLL_CALL_NOT_COUNTED_REASONS,
  YES_RELATIONS,
  congressMeasureKey,
} from '@citizenrun/shared/record';
import type { CongressMeasureType } from '@citizenrun/shared/record';
import { z } from 'zod';
import { dataDir } from '../lib/paths.ts';
import { parseYamlWith } from '../lib/yaml.ts';
import { parseBillStatus } from '../sources/govinfo.ts';
import type { BillStatus } from '../sources/govinfo.ts';
import type { DumpRow } from '../sources/openstates-dump/tables.ts';
import { parseRollcalls } from '../sources/voteview.ts';
import type { VoteviewRollCall } from '../sources/voteview.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import type { CompiledMotionRules } from './motion-rules.ts';
import { congressRollCallFacts, stateRollCallFacts } from './select.ts';
import type { RollCallFacts } from './select.ts';

export function fixturesDir(body: string): string {
  return join(dataDir(), 'records', 'motion-rules', '__fixtures__', body);
}

export const ExpectedFileSchema = z.record(
  z.string().regex(/^[A-Za-z0-9_.-]+\.(?:csv|json)$/),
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
const RECORD = /\.(?:csv|json)$/;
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

export async function readBodyFixtures(
  body: string,
  rules: CompiledMotionRules,
): Promise<BodyFixtures> {
  const dir = fixturesDir(body);
  const names = (await readdir(dir)).sort();
  const records = names.filter((name) => RECORD.test(name) && !name.endsWith('.meta.json'));
  const unknown = names.filter(
    (name) => !SUPPORT.has(name) && !records.includes(name) && !name.endsWith('.meta.json'),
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
      entry.counts.push(...tableRows(doc.votecount));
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
