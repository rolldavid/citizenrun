// Presiding-officer table (`data/records/presiding.yaml`): maps legislative titles printed on roll
// calls (such as "Mr. Speaker" or "Mr. President") to the serving member by chamber and date range,
// with session-boundary guards so old-session pages never start roles in a new session and
// non-member Lieutenant Governors are never recorded as chamber presiding officers.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { IsoDateSchema, StateCodeSchema } from '@citizenrun/shared';
import { BodyKeySchema } from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { parseDataFile } from '../../lib/data-files-yaml.ts';
import type { AliasEntry } from './parsers/common.ts';

export const PRESIDING_FILE = join('records', 'presiding.yaml');

const OpenStatesPersonKeySchema = z
  .string()
  .regex(/^openstates:ocd-person\/[0-9a-f-]+$/u, 'not an Open States person key');

const LIEUTENANT_GOVERNOR_RE = /\b(?:lieutenant|lt\.?)\s+gov(?:ernor|\.?)\b/iu;

/**
 * State senates (and the Nebraska unicameral) where an executive-branch Lieutenant Governor
 * presides ex officio as President without being a member of the chamber. Those chambers must not
 * carry a `president` presiding-officer row in `data/records/presiding.yaml`.
 */
export const EX_OFFICIO_LG_SENATES: ReadonlySet<string> = new Set([
  'al-senate',
  'ar-senate',
  'ca-senate',
  'ct-senate',
  'de-senate',
  'ga-senate',
  'id-senate',
  'in-senate',
  'mi-senate',
  'mo-senate',
  'ms-senate',
  'nc-senate',
  'nd-senate',
  'ne-legislature',
  'nm-senate',
  'nv-senate',
  'ny-senate',
  'ok-senate',
  'pa-senate',
  'sd-senate',
  'tx-senate',
  'va-senate',
  'vt-senate',
  'wa-senate',
]);

/** True when a title names a Lieutenant Governor rather than a member presiding role. */
export function isLieutenantGovernorTitle(title: string): boolean {
  return LIEUTENANT_GOVERNOR_RE.test(title);
}

/** Returns the UTC calendar day immediately preceding an ISO date (`YYYY-MM-DD`). */
export function dayBeforeIso(isoDate: string): string {
  const parts = isoDate.split('-').map(Number);
  const year = parts[0] ?? 0;
  const month = parts[1] ?? 1;
  const day = parts[2] ?? 1;
  const dt = new Date(Date.UTC(year, month - 1, day - 1));
  return dt.toISOString().slice(0, 10);
}

function isPresidentRole(entry: {
  readonly chamber: string;
  readonly title?: 'speaker' | 'president' | undefined;
  readonly titles?: readonly string[] | undefined;
}): boolean {
  if (entry.title === 'president') return true;
  if (entry.title === 'speaker') return false;
  if (entry.titles !== undefined) {
    return entry.titles.some((t) => /\bpresident\b/iu.test(t) && !/\bpro\s+tem/iu.test(t));
  }
  return entry.chamber.endsWith('-senate');
}

export const PresidingOfficerEntrySchema = z
  .strictObject({
    state: StateCodeSchema,
    chamber: BodyKeySchema,
    title: z.enum(['speaker', 'president']).optional(),
    titles: z.array(z.string().min(1).max(100)).min(1).max(20).optional(),
    person: OpenStatesPersonKeySchema,
    from: IsoDateSchema,
    to: IsoDateSchema.nullable().optional(),
  })
  .superRefine((entry, ctx) => {
    const st = entry.state.toLowerCase();
    if (!entry.chamber.startsWith(`${st}-`)) {
      ctx.addIssue({
        code: 'custom',
        path: ['chamber'],
        message: 'chamber does not belong to state',
      });
    }
    if (entry.to !== undefined && entry.to !== null && entry.to < entry.from) {
      ctx.addIssue({
        code: 'custom',
        path: ['to'],
        message: 'end date precedes start date',
      });
    }
    if (entry.titles !== undefined) {
      for (let i = 0; i < entry.titles.length; i += 1) {
        const label = entry.titles[i] ?? '';
        if (isLieutenantGovernorTitle(label)) {
          ctx.addIssue({
            code: 'custom',
            path: ['titles', i],
            message: 'lieutenant governor title is not a chamber member presiding role',
          });
        }
      }
    }
    if (EX_OFFICIO_LG_SENATES.has(entry.chamber) && isPresidentRole(entry)) {
      ctx.addIssue({
        code: 'custom',
        path: ['chamber'],
        message: 'ex officio lieutenant governor presides over this senate and is not a member',
      });
    }
  });

export const PresidingOfficersFileSchema = z.array(PresidingOfficerEntrySchema);
export type PresidingOfficerEntry = z.infer<typeof PresidingOfficerEntrySchema>;

const SPEAKER_TITLES: readonly string[] = [
  'Speaker',
  'Mr. Speaker',
  'Mr Speaker',
  'Madam Speaker',
  'Speaker of the House',
  'Speaker of the Assembly',
];

const PRESIDENT_TITLES: readonly string[] = [
  'President',
  'Mr. President',
  'Mr President',
  'Madam President',
  'President of the Senate',
];

function defaultTitlesFor(entry: PresidingOfficerEntry): readonly string[] {
  if (entry.titles !== undefined) return entry.titles;
  if (entry.title === 'speaker') return SPEAKER_TITLES;
  if (entry.title === 'president') return PRESIDENT_TITLES;
  if (entry.chamber.endsWith('-senate')) return PRESIDENT_TITLES;
  return SPEAKER_TITLES;
}

/** Loads `data/records/presiding.yaml` under `repoRoot`; returns `[]` when the file is absent. */
export function loadPresidingOfficers(repoRoot: string): readonly PresidingOfficerEntry[] {
  const path = join(repoRoot, 'data', PRESIDING_FILE);
  if (!existsSync(path)) return [];
  return parseDataFile(readFileSync(path, 'utf8'), path, PresidingOfficersFileSchema);
}

export type PresidingScheduleValidationOptions = {
  /** Mapping of chamber body key (`al-house`, `ma-senate`, ...) to its new-session first day. */
  readonly sessionStarts: Readonly<Record<string, string>>;
  /**
   * Chambers whose active legislative term spans continuously across the boundary date (such as
   * New Jersey's 222nd Legislature, 2026-01-13 to 2027-12-31), which still require an explicit
   * non-null end date.
   */
  readonly continuousChambers?: ReadonlySet<string>;
  /** Chambers whose leader sources are held and must not emit rows. */
  readonly heldChambers?: ReadonlySet<string>;
  /** Optional sitting member person keys (`openstates:ocd-person/...`) per chamber body key. */
  readonly chamberMembers?: ReadonlyMap<string, ReadonlySet<string>>;
};

export type PresidingValidationProblem = {
  readonly index: number;
  readonly chamber: string;
  readonly code:
    | 'old_session_missing_end_date'
    | 'old_session_overruns_new_session'
    | 'ex_officio_lt_gov_senate'
    | 'lt_gov_title'
    | 'non_member_person'
    | 'held_source_chamber'
    | 'overlapping_date_range';
  readonly message: string;
};

/**
 * Validates presiding-officer rows against new-session boundaries, non-member Lieutenant Governor
 * exclusions, held sources, and overlapping date ranges.
 */
export function validatePresidingSchedule(
  entries: readonly PresidingOfficerEntry[],
  opts: PresidingScheduleValidationOptions,
): PresidingValidationProblem[] {
  const problems: PresidingValidationProblem[] = [];
  const byChamberRole = new Map<string, { index: number; from: string; to: string | null }[]>();

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (entry === undefined) continue;

    if (opts.heldChambers?.has(entry.chamber) === true) {
      problems.push({
        index: i,
        chamber: entry.chamber,
        code: 'held_source_chamber',
        message: `chamber ${entry.chamber} source is held and must not be populated`,
      });
    }

    if (EX_OFFICIO_LG_SENATES.has(entry.chamber) && isPresidentRole(entry)) {
      problems.push({
        index: i,
        chamber: entry.chamber,
        code: 'ex_officio_lt_gov_senate',
        message: `chamber ${entry.chamber} is presided over by a non-member lieutenant governor`,
      });
    }

    if (entry.titles?.some((t) => isLieutenantGovernorTitle(t)) === true) {
      problems.push({
        index: i,
        chamber: entry.chamber,
        code: 'lt_gov_title',
        message: `chamber ${entry.chamber} includes a lieutenant governor title`,
      });
    }

    const members = opts.chamberMembers?.get(entry.chamber);
    if (members !== undefined && !members.has(entry.person)) {
      problems.push({
        index: i,
        chamber: entry.chamber,
        code: 'non_member_person',
        message: `person ${entry.person} is not a sitting member of ${entry.chamber}`,
      });
    }

    const sessionStart = opts.sessionStarts[entry.chamber];
    if (sessionStart !== undefined && entry.from < sessionStart) {
      const to = entry.to ?? null;
      if (to === null) {
        problems.push({
          index: i,
          chamber: entry.chamber,
          code: 'old_session_missing_end_date',
          message: `old-session row for ${entry.chamber} (from ${entry.from}) lacks an end date before ${sessionStart}`,
        });
      } else if (to >= sessionStart && opts.continuousChambers?.has(entry.chamber) !== true) {
        problems.push({
          index: i,
          chamber: entry.chamber,
          code: 'old_session_overruns_new_session',
          message: `old-session row for ${entry.chamber} ends ${to}, overlapping new session starting ${sessionStart}`,
        });
      }
    }

    const roleKey = `${entry.chamber}|${isPresidentRole(entry) ? 'president' : 'speaker'}`;
    const list = byChamberRole.get(roleKey) ?? [];
    list.push({ index: i, from: entry.from, to: entry.to ?? null });
    byChamberRole.set(roleKey, list);
  }

  for (const [roleKey, ranges] of byChamberRole.entries()) {
    const sorted = [...ranges].sort((a, b) => a.from.localeCompare(b.from));
    for (let i = 1; i < sorted.length; i += 1) {
      const prev = sorted[i - 1];
      const curr = sorted[i];
      if (prev === undefined || curr === undefined) continue;
      if (prev.to === null || prev.to >= curr.from) {
        const chamber = roleKey.split('|')[0] ?? roleKey;
        problems.push({
          index: curr.index,
          chamber,
          code: 'overlapping_date_range',
          message: `overlapping presiding ranges on ${chamber}: ${prev.from}..${prev.to ?? 'open'} and ${curr.from}..${curr.to ?? 'open'}`,
        });
      }
    }
  }

  return problems;
}

export type PresidingTransitionInput = {
  readonly state: string;
  readonly chamber: string;
  readonly title: 'speaker' | 'president';
  readonly titles?: readonly string[];
  readonly rawTitle: string;
  /** Open States person key (`openstates:ocd-person/...`), or null if unmatched/non-member. */
  readonly person: string | null;
  /** True when the matched person is confirmed as a sitting member of `chamber`. */
  readonly isChamberMember: boolean;
  /** True when the chamber's leader source is currently held. */
  readonly held?: boolean;
  /** True when the page explicitly marks the title as Designate or Elect for the next session. */
  readonly designate?: boolean;
  /** First day (`YYYY-MM-DD`) of the new legislative session (e.g. AL `2027-01-12`). */
  readonly firstDayNewSession: string;
  /** Start day (`YYYY-MM-DD`) of the prior session, used when emitting an end-dated old row. */
  readonly priorSessionStart: string;
  /** Date (`YYYY-MM-DD`) on which the leadership page was observed. */
  readonly observedOn: string;
  /**
   * Session status detected from the page text itself:
   * - `'new'`: page explicitly names the new session (e.g. `2027-2028`, `70th`, `61st`, `133rd`)
   * - `'old'`: page explicitly names the prior session (e.g. `2025-2026`, `104th`, `89th`)
   * - `'unspecified'`: page prints no session year or number
   */
  readonly pageSession: 'old' | 'new' | 'unspecified';
  /** Hash of the current page's extracted leader pairs. */
  readonly pageHash?: string | null;
  /** Last recorded hash from the prior session, used to detect stale unchanged pages. */
  readonly previousSessionHash?: string | null;
};

export type PresidingTransitionDecision =
  | {
      readonly allowed: true;
      readonly session: 'old' | 'new';
      readonly entry: PresidingOfficerEntry;
    }
  | {
      readonly allowed: false;
      readonly reason:
        'source_held' | 'lieutenant_governor' | 'non_member' | 'stale_old_session_page';
    };

/**
 * Guards creation of a presiding-officer table row from an observed leadership page:
 * - Held sources never emit rows.
 * - Lieutenant Governors and non-members never emit rows.
 * - Designate / Elect titles start strictly on `firstDayNewSession` (never earlier).
 * - An old-session page never starts a role in the new session: before `firstDayNewSession` it
 *   produces only an old-session row end-dated on `dayBeforeIso(firstDayNewSession)`, and on or
 *   after `firstDayNewSession` it is refused unless the page names the new session or its content
 *   hash changed after `firstDayNewSession`.
 */
export function guardPresidingTransition(
  input: PresidingTransitionInput,
): PresidingTransitionDecision {
  if (input.held === true) {
    return { allowed: false, reason: 'source_held' };
  }
  if (
    isLieutenantGovernorTitle(input.rawTitle) ||
    (input.title === 'president' && EX_OFFICIO_LG_SENATES.has(input.chamber))
  ) {
    return { allowed: false, reason: 'lieutenant_governor' };
  }
  if (input.person === null || !input.isChamberMember) {
    return { allowed: false, reason: 'non_member' };
  }

  const base = {
    state: input.state,
    chamber: input.chamber,
    title: input.title,
    ...(input.titles !== undefined ? { titles: [...input.titles] } : {}),
    person: input.person,
  };

  if (input.designate === true) {
    return {
      allowed: true,
      session: 'new',
      entry: PresidingOfficerEntrySchema.parse({
        ...base,
        from: input.firstDayNewSession,
        to: null,
      }),
    };
  }

  if (input.pageSession === 'new') {
    return {
      allowed: true,
      session: 'new',
      entry: PresidingOfficerEntrySchema.parse({
        ...base,
        from: input.firstDayNewSession,
        to: null,
      }),
    };
  }

  if (input.pageSession === 'old') {
    if (input.observedOn >= input.firstDayNewSession) {
      return { allowed: false, reason: 'stale_old_session_page' };
    }
    return {
      allowed: true,
      session: 'old',
      entry: PresidingOfficerEntrySchema.parse({
        ...base,
        from: input.priorSessionStart,
        to: dayBeforeIso(input.firstDayNewSession),
      }),
    };
  }

  // `pageSession === 'unspecified'`
  if (input.observedOn < input.firstDayNewSession) {
    return {
      allowed: true,
      session: 'old',
      entry: PresidingOfficerEntrySchema.parse({
        ...base,
        from: input.priorSessionStart,
        to: dayBeforeIso(input.firstDayNewSession),
      }),
    };
  }

  const hashChanged =
    input.pageHash !== undefined &&
    input.pageHash !== null &&
    input.previousSessionHash !== undefined &&
    input.previousSessionHash !== null &&
    input.pageHash !== input.previousSessionHash;

  if (!hashChanged) {
    return { allowed: false, reason: 'stale_old_session_page' };
  }

  return {
    allowed: true,
    session: 'new',
    entry: PresidingOfficerEntrySchema.parse({
      ...base,
      from: input.firstDayNewSession,
      to: null,
    }),
  };
}

/**
 * Expands a state's presiding-officer rows into chamber- and date-scoped alias entries for
 * `NameIndex`, using the dump's chamber organization id from `chambers`. When `opts.members` is
 * supplied (keyed by chamber body key), non-member entries are skipped defensively.
 */
export function presidingAliasesForState(
  entries: readonly PresidingOfficerEntry[],
  state: string,
  chambers: Readonly<Record<string, string>>,
  opts: { readonly members?: ReadonlyMap<string, ReadonlySet<string>> } = {},
): AliasEntry[] {
  const out: AliasEntry[] = [];
  for (const entry of entries) {
    if (entry.state !== state) continue;
    const orgId = chambers[entry.chamber];
    if (orgId === undefined || orgId === '') continue;
    const chamberMembers = opts.members?.get(entry.chamber);
    if (chamberMembers !== undefined && !chamberMembers.has(entry.person)) continue;
    for (const sourceName of defaultTitlesFor(entry)) {
      if (isLieutenantGovernorTitle(sourceName)) continue;
      out.push({
        source_name: sourceName,
        person: entry.person,
        chamber: orgId,
        from: entry.from,
        to: entry.to ?? null,
        presiding: true,
      });
    }
  }
  return out;
}
