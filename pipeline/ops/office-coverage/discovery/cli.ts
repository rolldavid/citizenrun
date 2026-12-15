// The seat reconciliation from local files: the repository's templates, and optionally NDJSON
// files of government units, expected seats and contest evidence. Reads local files only: no
// network, no database, no bucket. Writes the report files under --out.
//
//   tsx pipeline/ops/office-coverage/discovery/cli.ts --out <dir> [--states AL,AK] [--as-of
//   YYYY-MM-DD] [--units <file>] [--expected <file>] [--contests <file>] [--stage-map <file>]
//   [--templates <dir>]
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import type { z } from 'zod';
import { PIPELINE_STATES } from '../../../lib/states.ts';
import { parseYaml } from '../../../lib/yaml.ts';
import {
  defaultTemplatesDir,
  listTemplateFiles,
  readTemplateFile,
} from '../../../templates/load.ts';
import { StateTemplateSchema } from '../../../templates/schema.ts';
import type { StateTemplate } from '../../../templates/schema.ts';
import { reconcile } from './reconcile.ts';
import { REPORT_FILES, reportFiles, reportSummary } from './report.ts';
import {
  ContestEvidenceSchema,
  ExpectedSeatSchema,
  StageMapSchema,
  UnitLineSchema,
} from './schema.ts';

export type DiscoveryArgs = {
  readonly out: string;
  readonly states: readonly string[];
  readonly asOf: string | null;
  readonly units: string | null;
  readonly expected: string | null;
  readonly contests: string | null;
  readonly stageMap: string | null;
  readonly templates: string | null;
};

export class DiscoveryArgsError extends Error {
  override readonly name = 'DiscoveryArgsError';
}

const ALL_STATES = PIPELINE_STATES.map((state) => state.code);

export function parseDiscoveryArgs(argv: readonly string[]): DiscoveryArgs {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      out: { type: 'string' },
      states: { type: 'string' },
      'as-of': { type: 'string' },
      units: { type: 'string' },
      expected: { type: 'string' },
      contests: { type: 'string' },
      'stage-map': { type: 'string' },
      templates: { type: 'string' },
    },
    strict: true,
    allowPositionals: false,
  });
  if (values.out === undefined) {
    throw new DiscoveryArgsError('--out is required');
  }
  const states =
    values.states === undefined
      ? ALL_STATES
      : values.states.split(',').map((code) => code.trim().toUpperCase());
  const unknown = states.filter((code) => !ALL_STATES.includes(code));
  if (unknown.length > 0) {
    throw new DiscoveryArgsError(`unknown state codes: ${unknown.join(',')}`);
  }
  const asOf = values['as-of'] ?? null;
  if (asOf !== null && !/^\d{4}-\d{2}-\d{2}$/.test(asOf)) {
    throw new DiscoveryArgsError('--as-of is YYYY-MM-DD');
  }
  return {
    out: values.out,
    states,
    asOf,
    units: values.units ?? null,
    expected: values.expected ?? null,
    contests: values.contests ?? null,
    stageMap: values['stage-map'] ?? null,
    templates: values.templates ?? null,
  };
}

/** The rows of an NDJSON file, each parsed with `schema`; a bad line names its number only. */
export function parseNdjson<T>(text: string, schema: z.ZodType<T>, label: string): T[] {
  const out: T[] = [];
  text.split('\n').forEach((line, i) => {
    if (line.trim() === '') {
      return;
    }
    const parsed = schema.safeParse(JSON.parse(line));
    if (!parsed.success) {
      throw new Error(`${label} line ${String(i + 1)} does not match its schema`);
    }
    out.push(parsed.data);
  });
  return out;
}

async function readRows<T>(path: string | null, schema: z.ZodType<T>, label: string): Promise<T[]> {
  return path === null ? [] : parseNdjson(await readFile(path, 'utf8'), schema, label);
}

/** The templates of `dir` for the states in scope, parsed. */
export async function loadTemplates(
  dir: string,
  states: readonly string[],
): Promise<ReadonlyMap<string, StateTemplate>> {
  const wanted = new Set(states);
  const out = new Map<string, StateTemplate>();
  for (const file of await listTemplateFiles(dir)) {
    if (!wanted.has(file.state)) {
      continue;
    }
    const raw = parseYaml(await readTemplateFile(file.path), `${file.state} template`);
    out.set(file.state, StateTemplateSchema.parse(raw));
  }
  return out;
}

export async function runDiscovery(
  args: DiscoveryArgs,
  today: string,
): Promise<Record<string, unknown>> {
  const templates = await loadTemplates(args.templates ?? defaultTemplatesDir(), args.states);
  const stageMap =
    args.stageMap === null
      ? undefined
      : StageMapSchema.parse(JSON.parse(await readFile(args.stageMap, 'utf8')));
  const rec = reconcile({
    asOf: args.asOf ?? today,
    states: args.states,
    templates,
    units: await readRows(args.units, UnitLineSchema, 'units'),
    expected: await readRows(args.expected, ExpectedSeatSchema, 'expected'),
    contests: await readRows(args.contests, ContestEvidenceSchema, 'contests'),
    ...(stageMap === undefined ? {} : { stageMap }),
  });
  await mkdir(args.out, { recursive: true });
  const files = reportFiles(rec);
  for (const name of REPORT_FILES) {
    await writeFile(join(args.out, name), files[name]);
  }
  return reportSummary(rec);
}

export async function main(argv: readonly string[]): Promise<number> {
  let args: DiscoveryArgs;
  try {
    args = parseDiscoveryArgs(argv);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  const summary = await runDiscovery(args, new Date().toISOString().slice(0, 10));
  process.stdout.write(`${JSON.stringify(summary)}\n`);
  return 0;
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  process.exitCode = await main(process.argv.slice(2));
}
