// The published placing rules of the contest inventory (PIPE-contest-inventory, D-942 O-B):
// data/local-contests.yaml, one rule per office string form, read in file order (the first rule of
// the state and source whose pattern matches places the contest).
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { RefIdSchema, StateCodeSchema, text } from '@citizenrun/shared';
import { z } from 'zod';
import { dataDir } from '../../lib/paths.ts';
import { DataFileError, parseYamlWith } from '../../lib/yaml.ts';

export const LOCAL_CONTESTS_FILE = 'local-contests.yaml';
const OFFICE_TYPES_FILE = 'office-types.yaml';

/** The most rules the file may hold. */
export const LOCAL_CONTEST_RULES_MAX = 5000;

/** The kinds of unit a rule places a contest on. */
export const INVENTORY_UNIT_KINDS = [
  'county',
  'city',
  'township',
  'school_district',
  'special_district',
] as const;
export type InventoryUnitKind = (typeof INVENTORY_UNIT_KINDS)[number];

/** `unit_from` values that name a column of the contest rather than a group of the pattern. */
export const UNIT_COLUMNS: ReadonlySet<string> = new Set([
  'district',
  'jurisdiction_name',
  'county',
]);
/** `district_from` values that name no group of the pattern. */
export const DISTRICT_COLUMNS: ReadonlySet<string> = new Set(['district', 'none']);

const GROUP_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** `medsl`, or the id of a PIPE-results-state source. */
const SOURCE_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** The pattern compiled as the resolver compiles it; null when it does not compile. */
export function compileOfficePattern(pattern: string): RegExp | null {
  try {
    return new RegExp(pattern, 'u');
  } catch {
    return null;
  }
}

/** The named groups a compiled pattern declares. */
function namedGroups(pattern: string): ReadonlySet<string> {
  const names = new Set<string>();
  for (const match of pattern.matchAll(/\(\?<([A-Za-z_][A-Za-z0-9_]*)>/g)) {
    const name = match[1];
    if (name !== undefined) names.add(name);
  }
  return names;
}

/** True when the pattern starts with `^` and ends with an unescaped `$`. */
function isAnchored(pattern: string): boolean {
  if (!pattern.startsWith('^') || !pattern.endsWith('$')) return false;
  let backslashes = 0;
  for (let i = pattern.length - 2; i >= 0 && pattern[i] === '\\'; i -= 1) backslashes += 1;
  return backslashes % 2 === 0;
}

export const LocalContestRuleSchema = z
  .strictObject({
    state: StateCodeSchema,
    source: z.string().max(60).regex(SOURCE_ID),
    office_pattern: z.string().min(3).max(500),
    office_type_id: RefIdSchema,
    unit_kind: z.enum(INVENTORY_UNIT_KINDS),
    unit_from: z.string().max(40).regex(GROUP_NAME),
    unit_key: z
      .string()
      .regex(/^census:\d{6}$/)
      .optional(),
    strip_words: z.array(text(60)).max(20),
    district_from: z.string().max(40).regex(GROUP_NAME),
    title: text(120),
    /** True when a template office the rule places on must carry `title` (its title ends with it). */
    match_title: z.boolean().optional(),
    note: text(300).optional(),
  })
  .superRefine((rule, issue) => {
    if (compileOfficePattern(rule.office_pattern) === null) {
      issue.addIssue({ code: 'custom', path: ['office_pattern'], message: 'does not compile' });
      return;
    }
    if (!isAnchored(rule.office_pattern)) {
      issue.addIssue({
        code: 'custom',
        path: ['office_pattern'],
        message: 'not anchored with ^ and $',
      });
    }
    const groups = namedGroups(rule.office_pattern);
    if (!UNIT_COLUMNS.has(rule.unit_from) && !groups.has(rule.unit_from)) {
      issue.addIssue({
        code: 'custom',
        path: ['unit_from'],
        message: 'names no group of the pattern',
      });
    }
    if (!DISTRICT_COLUMNS.has(rule.district_from) && !groups.has(rule.district_from)) {
      issue.addIssue({
        code: 'custom',
        path: ['district_from'],
        message: 'names no group of the pattern',
      });
    }
    if (rule.unit_from === 'county' && rule.unit_kind !== 'county') {
      issue.addIssue({
        code: 'custom',
        path: ['unit_from'],
        message: 'the county code names a county unit only',
      });
    }
  });
export type LocalContestRule = z.infer<typeof LocalContestRuleSchema>;

export const LocalContestRulesSchema = z.array(LocalContestRuleSchema).max(LOCAL_CONTEST_RULES_MAX);

const OfficeTypeIdsSchema = z.array(z.looseObject({ id: RefIdSchema }));

/** Every rule whose office type is not an id of data/office-types.yaml, as a problem line. */
export function checkLocalContestRules(
  rules: readonly LocalContestRule[],
  officeTypeIds: ReadonlySet<string>,
): readonly string[] {
  const problems: string[] = [];
  rules.forEach((rule, i) => {
    if (!officeTypeIds.has(rule.office_type_id)) {
      problems.push(
        `data/${LOCAL_CONTESTS_FILE}: [${String(i)}].office_type_id: not an office type of data/${OFFICE_TYPES_FILE}`,
      );
    }
  });
  return problems;
}

/** Reads and checks `<dir>/local-contests.yaml`; throws DataFileError with every problem. */
export async function loadLocalContestRules(
  dir: string = dataDir(),
): Promise<readonly LocalContestRule[]> {
  const rules = parseYamlWith(
    await readFile(join(dir, LOCAL_CONTESTS_FILE), 'utf8'),
    `data/${LOCAL_CONTESTS_FILE}`,
    LocalContestRulesSchema,
  );
  const types = parseYamlWith(
    await readFile(join(dir, OFFICE_TYPES_FILE), 'utf8'),
    `data/${OFFICE_TYPES_FILE}`,
    OfficeTypeIdsSchema,
  );
  const problems = checkLocalContestRules(rules, new Set(types.map((row) => row.id)));
  if (problems.length > 0) {
    throw new DataFileError(problems);
  }
  return Object.freeze(rules.map((rule) => Object.freeze(rule)));
}
