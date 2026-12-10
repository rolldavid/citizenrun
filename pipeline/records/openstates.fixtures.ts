// Test support for s13-records-openstates: the fixture body entries, a stub records method, and
// the saved dump excerpts served as a dump (by byte range) or as restored tables. Nothing here is
// real data except the excerpts, which are public records saved with their sidecars.
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { RecordsBodyEntry } from '../lib/data-files.ts';
import type { DumpTableName } from '../sources/openstates-dump/tables.ts';
import { buildDumpFromCopyText } from '../sources/openstates-dump/testing-dump.ts';
import type { CopyTextTable } from '../sources/openstates-dump/testing-dump.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { sha256Of } from './openstates-build.ts';
import type { ClassifiedRollCall, RecordsMethod, SelectionRow, VersionMapRow } from './types.ts';

export const EXCERPT_DIR = join(import.meta.dirname, '__fixtures__', 'openstates');

function body(
  key: string,
  state: string,
  chamber: 'house' | 'senate',
  sort: number,
  hosts: readonly string[],
): RecordsBodyEntry {
  return {
    key,
    name: chamber === 'house' ? 'Fixture House' : 'Fixture Senate',
    tier: 'state',
    scope: state,
    state,
    office_type_ids: [chamber === 'house' ? 'state-house' : 'state-senate'],
    jurisdiction: null,
    legistar_client: null,
    source: 'openstates',
    screen: 'off',
    clerk_contact_url: null,
    coverage: 'votes',
    coverage_reason: null,
    stage_target: 'listed',
    window_from: null,
    minutes_url: null,
    official_hosts: [...hosts],
    sort,
  };
}

/** The bill-source host of the Texas excerpt. */
export const TX_BILL_HOST = 'capitol.texas.gov';

/** The North Carolina and Texas chambers of the body registry, with fixture names. */
export const FIXTURE_BODIES: readonly RecordsBodyEntry[] = [
  body('nc-house', 'NC', 'house', 110, ['www.ncleg.gov']),
  body('nc-senate', 'NC', 'senate', 120, ['www.ncleg.gov']),
  body('tx-house', 'TX', 'house', 310, [TX_BILL_HOST]),
  body('tx-senate', 'TX', 'senate', 320, [TX_BILL_HOST]),
];

/**
 * A stub of the records method: every roll call is a passage vote for its measure, contested when
 * both sides have votes; `selected` picks the measures to label; each roll call is tied to its
 * measure's version when one is given, else `no_version`.
 */
export function stubRecordsMethod(
  opts: { selected?: (measureKey: string) => boolean } = {},
): RecordsMethod & { readonly calls: string[] } {
  const calls: string[] = [];
  const selected = opts.selected ?? (() => false);
  return {
    calls,
    classify({ bodyKey, rollCalls }) {
      calls.push(`classify:${bodyKey}`);
      return rollCalls.map((row): ClassifiedRollCall => ({
        ...row,
        kind: 'passage',
        yes_relation: 'for_measure',
        fast_track_statute: null,
        rule_id: 'fixture-passage',
        contest: row.yes_count > 0 && row.no_count > 0 ? 'contested' : 'unanimous',
      }));
    },
    select({ bodyKey, rollCalls }) {
      calls.push(`select:${bodyKey}`);
      const keys = [
        ...new Set(rollCalls.map((row) => row.measure_key).filter((k): k is string => k !== null)),
      ].sort();
      return keys.map((key): SelectionRow => ({
        body_key: bodyKey,
        measure_key: key,
        selected: selected(key),
        basis: selected(key) ? 'contested_floor' : null,
        lopsided_only: false,
        screen: null,
      }));
    },
    tieVersions({ bodyKey, rollCalls, versions }) {
      calls.push(`tie:${bodyKey}`);
      return rollCalls.map((row): VersionMapRow => {
        const version = versions.find((v) => v.measure_key === row.measure_key);
        return {
          roll_call_key: row.source_key,
          measure_key: row.measure_key,
          version_key: version?.source_key ?? null,
          text_basis: version?.text_basis ?? null,
          text_sha256: version?.text_sha256 ?? null,
          division_text_sha256: [],
          full_text_sha256: null,
          raw_sha256: null,
          reason: version === undefined ? 'no_version' : null,
        };
      });
    },
    decide({ bodyKey, rollCalls, versionMap }) {
      calls.push(`decide:${bodyKey}`);
      return rollCalls.map((row) => {
        const tie = versionMap.find((entry) => entry.roll_call_key === row.source_key);
        return {
          ...row,
          version_key: tie?.version_key ?? null,
          not_counted_reason: tie?.version_key === null ? 'no_version' : null,
        };
      });
    },
    textToLabel(input) {
      if (input.tier !== 'state') {
        throw new Error('a state stub');
      }
      const text = input.rawText ?? input.abstract;
      if (text === null) {
        return {
          basis: 'title',
          units: [],
          codeHalf: { mixed: false, quote: null },
          unitsFromSummary: false,
        };
      }
      return {
        basis: input.rawText === null ? 'abstract' : 'whole',
        units: [{ text, sha256: sha256Of(text), division: null }],
        codeHalf: { mixed: false, quote: null },
        unitsFromSummary: false,
      };
    },
    labelBlockChars() {
      return 1000;
    },
  };
}

/** One saved excerpt: the COPY statement and its rows, exactly as inflated. */
export type Excerpt = {
  readonly table: DumpTableName;
  readonly copyStmt: string;
  lines: string[];
};

/** Every saved excerpt, checked against its sidecar. */
export async function readExcerpts(): Promise<Map<DumpTableName, Excerpt>> {
  const out = new Map<DumpTableName, Excerpt>();
  for (const name of (await readdir(EXCERPT_DIR)).sort()) {
    if (!name.endsWith('.txt')) continue;
    const { bytes } = await readSavedSample(join(EXCERPT_DIR, name));
    const [copyStmt = '', ...lines] = Buffer.from(bytes).toString('utf8').split('\n');
    const table = name.slice(0, -'.txt'.length) as DumpTableName;
    out.set(table, { table, copyStmt, lines: lines.filter((line) => line !== '') });
  }
  return out;
}

/** The excerpts as a whole custom-format dump, every table in DUMP_TABLES order. */
export function excerptDump(excerpts: ReadonlyMap<DumpTableName, Excerpt>): Uint8Array {
  const tables: CopyTextTable[] = [...excerpts.values()].map((excerpt) => ({
    name: excerpt.table,
    copyStmt: excerpt.copyStmt,
    lines: excerpt.lines,
  }));
  return buildDumpFromCopyText(tables);
}

/** The excerpts as `pg_restore --data-only --table <table> --file <dir>/<table>.copy` writes them. */
export async function writeRestoredTables(
  excerpts: ReadonlyMap<DumpTableName, Excerpt>,
  dir: string,
): Promise<void> {
  for (const excerpt of excerpts.values()) {
    const text = [
      '--',
      '-- PostgreSQL database dump',
      '--',
      '',
      "SET client_encoding = 'UTF8';",
      '',
      excerpt.copyStmt,
      ...excerpt.lines,
      '\\.',
      '',
      '',
    ].join('\n');
    await writeFile(join(dir, `${excerpt.table}.copy`), text);
  }
}

/** A field of an excerpt line by column name, raw (still escaped). */
export function field(excerpt: Excerpt, line: string, column: string): string {
  const columns =
    /\(([^)]*)\)/
      .exec(excerpt.copyStmt)?.[1]
      ?.split(',')
      .map((c) => c.trim().replace(/^"|"$/g, '')) ?? [];
  return line.split('\t')[columns.indexOf(column)] ?? '';
}

/** Reads a whole text file (for a test that checks what a run wrote). */
export function readText(path: string): Promise<string> {
  return readFile(path, 'utf8');
}
