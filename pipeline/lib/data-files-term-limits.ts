// State term-limit rules and official chamber publication tables (`data/term-limits/<st>.yaml`).
// Validates statutory term-limit citations, partial-term counting rules, session convening dates,
// and optional per-seat sworn-in and term-limit year rows with explicit vacancy guards.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  IsoDateSchema,
  RefIdSchema,
  SafeUrlSchema,
  StateCodeSchema,
  text,
} from '@citizenrun/shared';
import { z } from 'zod';
import { parseDataFile, readIfPresentSync } from './data-files-yaml.ts';
import { dataDir } from './paths.ts';
import { DataFileError } from './yaml.ts';

export const TERM_LIMITS_DIR = 'term-limits';

export const PARTIAL_TERM_RULES = ['half_or_more', 'more_than_half', 'any', 'none'] as const;
export type PartialTermRule = (typeof PARTIAL_TERM_RULES)[number];

export const TermLimitRuleEntrySchema = z.strictObject({
  office_type: RefIdSchema.max(60),
  max_consecutive_terms: z.int().min(1).max(20),
  term_years: z.int().min(1).max(12),
  partial_term_rule: z.enum(PARTIAL_TERM_RULES),
  citation: text(300),
  source_url: SafeUrlSchema,
  quote: text(2000),
});
export type TermLimitRuleEntry = z.infer<typeof TermLimitRuleEntrySchema>;

export const TermLimitPublicationSchema = z.strictObject({
  chamber: z.enum(['upper', 'lower', 'legislature']),
  url: SafeUrlSchema,
  publisher: text(200),
  notes: text(1000).nullable().default(null),
});
export type TermLimitPublication = z.infer<typeof TermLimitPublicationSchema>;

export const SessionStartEntrySchema = z.strictObject({
  assembly: z.int().min(1).max(200),
  election_year: z.int().min(1990).max(2100),
  sworn_in: IsoDateSchema,
  source_url: SafeUrlSchema,
});
export type SessionStartEntry = z.infer<typeof SessionStartEntrySchema>;

export const TermLimitMemberEntrySchema = z
  .strictObject({
    chamber: z.enum(['upper', 'lower']),
    district: z.string().regex(/^[1-9]\d{0,2}[A-Z]?$/, 'not a district label'),
    assembly: z.int().min(1).max(200),
    sworn_in: IsoDateSchema.nullable(),
    term_limit_year: z.int().min(2000).max(2100).nullable(),
    next_election_year: z.int().min(2000).max(2100).nullable().default(null),
    vacant: z.boolean().default(false),
    vacancy_fill: z.boolean().default(false),
    source_url: SafeUrlSchema,
  })
  .superRefine((row, ctx) => {
    if (row.vacant && (row.sworn_in !== null || row.term_limit_year !== null)) {
      ctx.addIssue({
        code: 'custom',
        path: ['vacant'],
        message: 'a vacant seat carries no sworn_in date or term_limit_year',
      });
    }
  });
export type TermLimitMemberEntry = z.infer<typeof TermLimitMemberEntrySchema>;

export const TermLimitsFileSchema = z
  .strictObject({
    schema_version: z.literal(1),
    state: StateCodeSchema,
    rules: z.array(TermLimitRuleEntrySchema).min(1).max(50),
    publications: z.array(TermLimitPublicationSchema).max(10).default([]),
    session_starts: z.array(SessionStartEntrySchema).max(50).default([]),
    assembly: z.int().min(1).max(200).nullable().default(null),
    members: z.array(TermLimitMemberEntrySchema).max(500).default([]),
  })
  .superRefine((file, ctx) => {
    const seenRules = new Set<string>();
    file.rules.forEach((rule, i) => {
      if (seenRules.has(rule.office_type)) {
        ctx.addIssue({
          code: 'custom',
          path: ['rules', i, 'office_type'],
          message: 'duplicate office_type rule',
        });
      }
      seenRules.add(rule.office_type);
    });
    const seenAssemblies = new Set<number>();
    file.session_starts.forEach((entry, i) => {
      if (seenAssemblies.has(entry.assembly)) {
        ctx.addIssue({
          code: 'custom',
          path: ['session_starts', i, 'assembly'],
          message: 'duplicate assembly in session_starts',
        });
      }
      seenAssemblies.add(entry.assembly);
    });
    const seenSeats = new Set<string>();
    file.members.forEach((member, i) => {
      const seatKey = `${String(member.assembly)}|${member.chamber}|${member.district}`;
      if (seenSeats.has(seatKey)) {
        ctx.addIssue({
          code: 'custom',
          path: ['members', i, 'district'],
          message: 'duplicate chamber and district in assembly',
        });
      }
      seenSeats.add(seatKey);
      if (file.assembly !== null && member.assembly !== file.assembly) {
        ctx.addIssue({
          code: 'custom',
          path: ['members', i, 'assembly'],
          message: 'member assembly must match file assembly',
        });
      }
    });
  });
export type TermLimitsFile = z.infer<typeof TermLimitsFileSchema>;

const STATE_YAML_FILE = /^([a-z]{2})\.yaml$/;

/** Loads `<dir>/term-limits/<st>.yaml` when present, or null when absent. */
export function loadTermLimitsFileSync(
  state: string,
  dir: string = dataDir(),
): TermLimitsFile | null {
  const lower = state.toLowerCase();
  const path = join(dir, TERM_LIMITS_DIR, `${lower}.yaml`);
  const content = readIfPresentSync(path);
  if (content === null) {
    return null;
  }
  const parsed = parseDataFile(content, path, TermLimitsFileSchema);
  if (parsed.state !== state.toUpperCase()) {
    throw new DataFileError([
      `data/${TERM_LIMITS_DIR}/${lower}.yaml: state ${parsed.state} does not match file name`,
    ]);
  }
  return parsed;
}

/** Loads `<dir>/term-limits/<st>.yaml` when present, or null when absent. */
export function loadTermLimitsFile(
  state: string,
  dir: string = dataDir(),
): Promise<TermLimitsFile | null> {
  return Promise.resolve().then(() => loadTermLimitsFileSync(state, dir));
}

/** Validates and loads every `data/term-limits/<st>.yaml` file under `<dir>/term-limits/`. */
export function loadTermLimitsDirSync(
  dir: string = dataDir(),
): ReadonlyMap<string, TermLimitsFile> {
  const folder = join(dir, TERM_LIMITS_DIR);
  if (!existsSync(folder)) {
    return new Map();
  }
  const files = readdirSync(folder)
    .filter((name) => name.endsWith('.yaml'))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const problems: string[] = [];
  const loaded = new Map<string, TermLimitsFile>();
  for (const name of files) {
    const match = STATE_YAML_FILE.exec(name);
    if (match === null) {
      problems.push(`data/${TERM_LIMITS_DIR}/${name}: file name must be <st>.yaml`);
      continue;
    }
    const stateCode = (match[1] ?? '').toUpperCase();
    try {
      const file = loadTermLimitsFileSync(stateCode, dir);
      if (file !== null) {
        loaded.set(stateCode, file);
      }
    } catch (error) {
      if (error instanceof DataFileError) {
        problems.push(...error.problems);
      } else {
        throw error;
      }
    }
  }
  if (problems.length > 0) {
    throw new DataFileError(problems);
  }
  return loaded;
}

/** Validates every file in `<dir>/term-limits/` for `DATA_FILE_LOADERS`. */
export function validateTermLimitsDir(
  dir: string = dataDir(),
): Promise<ReadonlyMap<string, TermLimitsFile>> {
  return Promise.resolve().then(() => loadTermLimitsDirSync(dir));
}
