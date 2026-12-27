// Verified state-level statutory and constitutional rules loaded from `data/state-rules/<st>.yaml`.
// Covers vacancy appointment authority, statutory holdover, ties and recounts, recall signature
// thresholds, sore-loser laws, campaign-fund childcare allowances, write-in filing rules, and
// resign-to-run provisions.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { IsoDateSchema, SafeUrlSchema, StateCodeSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { repoRoot } from '../stages/shared/repo.ts';
import { parseYamlWith } from './yaml.ts';

export const STATE_RULE_FIELDS = [
  'childcare_from_campaign_funds',
  'holdover',
  'recall_signatures',
  'recount_rule',
  'resign_to_run',
  'sore_loser_rule',
  'tie_rule',
  'vacancy_city',
  'vacancy_county',
  'vacancy_school',
  'write_in_filing',
] as const;

export const StateRuleFieldSchema = z.enum(STATE_RULE_FIELDS);
export type StateRuleField = z.infer<typeof StateRuleFieldSchema>;

export const StateRuleRowSchema = z.strictObject({
  field: StateRuleFieldSchema,
  applies_to: z.string().min(1).max(200),
  value: z.string().min(1).max(500),
  citation: z.string().min(1).max(200),
  source_url: SafeUrlSchema,
  quote: z.string().min(1).max(2000),
  valid_from: IsoDateSchema.nullable().optional(),
  valid_to: IsoDateSchema.nullable().optional(),
  note: z.string().min(1).max(500).optional(),
});

export type StateRuleRow = z.infer<typeof StateRuleRowSchema>;

export const StateRulesFileSchema = z.strictObject({
  schema_version: z.literal(1),
  state: StateCodeSchema,
  rules: z.array(StateRuleRowSchema).min(1),
});

export type StateRulesFile = z.infer<typeof StateRulesFileSchema>;

/** Validates semantic invariants on a parsed state rules file. */
export function validateStateRulesFile(file: StateRulesFile, expectedState?: string): string[] {
  const problems: string[] = [];
  if (expectedState !== undefined && file.state !== expectedState.toUpperCase()) {
    problems.push(`state ${file.state} does not match expected ${expectedState.toUpperCase()}`);
  }
  const seen = new Set<string>();
  for (const [i, rule] of file.rules.entries()) {
    const key = `${rule.field}|${rule.applies_to}`;
    if (seen.has(key)) {
      problems.push(`rules[${String(i)}]: duplicate (field, applies_to) key "${key}"`);
    }
    seen.add(key);
    if (rule.valid_from != null && rule.valid_to != null && rule.valid_from > rule.valid_to) {
      problems.push(
        `rules[${String(i)}]: valid_from (${rule.valid_from}) is after valid_to (${rule.valid_to})`,
      );
    }
  }
  return problems;
}

/** Loads and validates `data/state-rules/<st>.yaml`, returning null when absent. */
export async function loadStateRulesForState(
  state: string,
  root: string = repoRoot(),
): Promise<StateRulesFile | null> {
  const code = state.trim().toLowerCase();
  const relPath = join('data', 'state-rules', `${code}.yaml`);
  const fullPath = join(root, relPath);
  let text: string;
  try {
    text = await readFile(fullPath, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return null;
    }
    throw err;
  }
  const parsed = parseYamlWith(text, relPath, StateRulesFileSchema);
  const problems = validateStateRulesFile(parsed, code);
  if (problems.length > 0) {
    throw new Error(`${relPath}: ${problems.join('; ')}`);
  }
  return parsed;
}

/** Loads and validates all `data/state-rules/*.yaml` files in sorted filename order. */
export async function loadAllStateRules(
  root: string = repoRoot(),
): Promise<readonly StateRulesFile[]> {
  const dir = join(root, 'data', 'state-rules');
  const names = (await readdir(dir)).filter((name) => name.endsWith('.yaml')).sort();
  const files: StateRulesFile[] = [];
  for (const name of names) {
    const code = name.slice(0, -'.yaml'.length);
    const loaded = await loadStateRulesForState(code, root);
    if (loaded !== null) {
      files.push(loaded);
    }
  }
  return files;
}

/** Filters a state's rules to a single rule field. */
export function stateRulesByField(
  file: StateRulesFile,
  field: StateRuleField,
): readonly StateRuleRow[] {
  return file.rules.filter((r) => r.field === field);
}
