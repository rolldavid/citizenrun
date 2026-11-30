// The spike's committed list of 300 measure versions (PIPE-spike-labels step 1; PC12B-11).
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { IsoDateSchema, SafeUrlSchema } from '@citizenrun/shared';
import {
  parseMeasureKey,
  parseMeasureVersionKey,
  parseRollCallKey,
} from '@citizenrun/shared/record';
import { z } from 'zod';
import { DataFileError, parseYamlWith } from '../../lib/yaml.ts';
import { byKey } from './random.ts';

export const MEASURE_REASONS = [
  'appendix',
  'israel_family',
  'war_powers_family',
  'random',
] as const;

export const MeasureEntrySchema = z.strictObject({
  group: z.enum(['congress', 'washington']),
  measure_key: z.string(),
  version_key: z.string(),
  text_url: SafeUrlSchema,
  roll_calls: z.array(z.string()).min(1),
  reason: z.enum(MEASURE_REASONS),
});
export type MeasureEntry = z.infer<typeof MeasureEntrySchema>;

export const MeasureListSchema = z.strictObject({
  seed: z.literal(20261115),
  built_on: IsoDateSchema,
  entries: z.array(MeasureEntrySchema).length(300),
});
export type MeasureList = z.infer<typeof MeasureListSchema>;

export const APPENDIX_CONGRESS = [
  'congress:118:hr:6126',
  'congress:118:hres:771',
  'congress:119:sjres:41',
  'congress:119:hconres:64',
  'congress:119:hr:1834',
  'congress:119:hr:1',
  'congress:119:hjres:35',
  'congress:119:hr:6500',
  'congress:119:sjres:98',
] as const;
/** E2SHB 1110; the dump's identifier and session, confirmed when the list was built. */
export const APPENDIX_WASHINGTON = { session: '2023-2024', identifier: 'HB 1110' } as const;

/** The list's path inside the repository. */
export const MEASURES_FILE = ['pipeline', 'spike', '22', 'measures.yaml'] as const;
export const PER_GROUP = 150;
const HEADER = '# PIPE-spike-labels';

/** Every problem of a parsed list beyond its schema, by path; none means it is valid. */
export function measureListProblems(list: MeasureList, washingtonAppendix: string): string[] {
  const problems: string[] = [];
  const congress = list.entries.filter((entry) => entry.group === 'congress');
  const washington = list.entries.filter((entry) => entry.group === 'washington');
  if (congress.length !== PER_GROUP) {
    problems.push(`entries: ${String(congress.length)} congress entries, not ${String(PER_GROUP)}`);
  }
  if (washington.length !== PER_GROUP) {
    problems.push(
      `entries: ${String(washington.length)} washington entries, not ${String(PER_GROUP)}`,
    );
  }
  const versions = new Set<string>();
  list.entries.forEach((entry, i) => {
    const at = `entries.${String(i)}`;
    if (versions.has(entry.version_key)) {
      problems.push(`${at}.version_key: repeated`);
    }
    versions.add(entry.version_key);
    const measure = parseMeasureKey(entry.measure_key);
    const version = parseMeasureVersionKey(entry.version_key);
    if (measure === null) {
      problems.push(`${at}.measure_key: not a measure key`);
    } else if ((measure.source === 'congress') !== (entry.group === 'congress')) {
      problems.push(`${at}.measure_key: not a measure of its group`);
    }
    if (version === null || version.measureKey !== entry.measure_key) {
      problems.push(`${at}.version_key: not a version of its measure`);
    }
    entry.roll_calls.forEach((key, j) => {
      const parsed = parseRollCallKey(key);
      if (parsed === null || (parsed.source === 'congress') !== (entry.group === 'congress')) {
        problems.push(`${at}.roll_calls.${String(j)}: not a roll-call key of its group`);
      }
    });
  });
  for (const key of APPENDIX_CONGRESS) {
    const found = congress.filter((entry) => entry.measure_key === key);
    const wanted = key === 'congress:119:hr:6500' ? 2 : 1;
    if (found.length < wanted || found.some((entry) => entry.reason !== 'appendix')) {
      problems.push(`entries: ${key} is not listed as the appendix gives it`);
    }
  }
  const hr6500 = new Set(
    congress
      .filter((entry) => entry.measure_key === 'congress:119:hr:6500')
      .map((entry) => entry.version_key),
  );
  if (hr6500.size !== 2) {
    problems.push('entries: congress:119:hr:6500 is not listed with two versions');
  }
  const e2shb = washington.filter((entry) => entry.measure_key === washingtonAppendix);
  if (e2shb.length !== 1 || e2shb[0]?.reason !== 'appendix') {
    problems.push(`entries: ${washingtonAppendix} is not listed with reason appendix`);
  }
  return problems;
}

/** The measure key of E2SHB 1110 (D-100 row 22; PIPE-motion-rules "Fixtures"). */
export const WASHINGTON_APPENDIX_KEY = 'openstates:ocd-bill/fec5d690-b840-494a-af94-9a0ffef2a20b';

/** Parses and checks the list's text; throws DataFileError naming each problem. */
export function parseMeasureList(text: string, label = MEASURES_FILE.join('/')): MeasureList {
  const list = parseYamlWith(text, label, MeasureListSchema);
  const problems = measureListProblems(list, WASHINGTON_APPENDIX_KEY);
  if (problems.length > 0) {
    throw new DataFileError(problems.map((problem) => `${label}: ${problem}`));
  }
  return list;
}

/** Reads `pipeline/spike/22/measures.yaml` under `repoRoot`, then checks it. */
export async function loadMeasureList(repoRoot: string): Promise<MeasureList> {
  return parseMeasureList(await readFile(join(repoRoot, ...MEASURES_FILE), 'utf8'));
}

/** The order of the file: Congress first, then measure key, then version key. */
export function compareEntries(a: MeasureEntry, b: MeasureEntry): number {
  if (a.group !== b.group) return a.group === 'congress' ? -1 : 1;
  return byKey(a.measure_key, b.measure_key) || byKey(a.version_key, b.version_key);
}

/** A double-quoted YAML scalar; JSON's string form is one. */
function q(value: string): string {
  return JSON.stringify(value);
}

/** The list as the committed file: the header line, then the entries in file order. */
export function measureListYaml(list: MeasureList): string {
  const lines = [HEADER, `seed: ${String(list.seed)}`, `built_on: ${q(list.built_on)}`, 'entries:'];
  for (const entry of [...list.entries].sort(compareEntries)) {
    lines.push(
      `  - group: ${entry.group}`,
      `    measure_key: ${q(entry.measure_key)}`,
      `    version_key: ${q(entry.version_key)}`,
      `    text_url: ${q(entry.text_url)}`,
      '    roll_calls:',
      ...entry.roll_calls.map((key) => `      - ${q(key)}`),
      `    reason: ${entry.reason}`,
    );
  }
  return `${lines.join('\n')}\n`;
}
