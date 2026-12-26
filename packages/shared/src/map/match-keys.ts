// The filter keys of the map's tiles (D-1087): each district and office feature carries how many of
// its offices share one filter profile, so a device can count the offices that pass its filters
// without a request (D-762). The database writes the keys and the app reads them; both take the
// letters, bands and forms from here.
import type { Level } from '../schemas/civic.ts';

/** The letter of each level of government in a key. */
export const MATCH_LEVEL_CODES: Readonly<Record<Level, string>> = {
  federal: 'f',
  state: 's',
  county: 'c',
  local: 'l',
  special: 'x',
};

/** The bands of a key, each ascending: a band's digit is how many of its thresholds the office passes. */
export const MATCH_BANDS = {
  /** `minPay`: annual pay in cents at least this. */
  payCents: [1_000_000, 4_000_000, 8_000_000],
  /** `maxHours`: hours a week at most this, the loosest first. */
  hours: [40, 20, 10],
  /** `minEase`: Ease at least this. */
  ease: [34, 67],
} as const;

/** The prefix of a count of one profile, of one level (its letter follows), and of one deadline day and profile. */
export const MATCH_COUNT_PREFIX = 'c:';
export const MATCH_LEVEL_PREFIX = 'l:';
export const MATCH_DAY_PREFIX = 't:';
/**
 * The prefix of a count of the offices whose seat is known to be open, of one deadline day and
 * profile: `u:<day number>.<profile>`, the day 0 where no kept deadline is known.
 */
export const MATCH_OPEN_PREFIX = 'u:';
/**
 * The prefix of a count of the offices with a known next vote, of one vote day, seat, deadline day and
 * profile: `v:<vote day number>.<seat>.<deadline day number>.<profile>`. The seat is 1 where it is known
 * to be open, else 0; the deadline day is 0 where no kept deadline is known.
 */
export const MATCH_VOTE_PREFIX = 'v:';
/** The vote days that have keys: from a day before the build to this many days after it. */
export const MATCH_VOTE_DAYS_AHEAD = 210;
/** The deadline days that have keys: from a day before the build to this many days after it. */
export const MATCH_DAYS_AHEAD = 120;

/** The keys one tile version uses: the issues in bit order, and every profile and deadline day in it. */
export type TileFilterKeys = {
  issues: string[];
  profiles: string[];
  /** `<day number>.<profile>`. */
  days: string[];
  /**
   * The same of the offices whose seat is known to be open, with the day 0 for one with no kept
   * deadline. Absent with a version made before its tiles told: nothing is then known of open seats.
   */
  open?: string[] | undefined;
  /**
   * `<vote day number>.<seat>.<deadline day number>.<profile>` of the offices with a next vote. Absent
   * with a version made before its tiles told: nothing is then known of any vote.
   */
  votes?: string[] | undefined;
};

export type MatchProfile = {
  level: Level;
  pay: number;
  dayJob: boolean;
  hours: number;
  ease: number;
  /** Positions in the version's issue list. */
  issues: readonly number[];
};

const LEVEL_OF: ReadonlyMap<string, Level> = new Map(
  (Object.entries(MATCH_LEVEL_CODES) as [Level, string][]).map(([level, code]) => [code, level]),
);
const PROFILE = /^([fsclx])([0-3])([01])([0-3])([0-2])\.([0-9a-f]{1,8})$/;
const DAY_PROFILE = /^([0-9]{1,6})\.(.+)$/;
const VOTE_PROFILE = /^([0-9]{1,6})\.([01])\.(.+)$/;

/** Reads `<level><pay><day job><hours><ease>.<issue bits in hex>`; null for any other text. */
export function parseMatchProfile(text: string): MatchProfile | null {
  const parts = PROFILE.exec(text);
  if (parts === null) return null;
  const level = LEVEL_OF.get(parts[1] ?? '');
  if (level === undefined) return null;
  const bits = Number.parseInt(parts[6] ?? '0', 16);
  const issues: number[] = [];
  for (let at = 0; at < 32; at += 1) {
    if (Math.floor(bits / 2 ** at) % 2 === 1) issues.push(at);
  }
  return {
    level,
    pay: Number(parts[2]),
    dayJob: parts[3] === '1',
    hours: Number(parts[4]),
    ease: Number(parts[5]),
    issues,
  };
}

/** Reads `<day number>.<profile>`, a member of `days` or `open`; null for any other text. */
export function parseMatchDay(text: string): { day: number; profile: MatchProfile } | null {
  const parts = DAY_PROFILE.exec(text);
  if (parts === null) return null;
  const profile = parseMatchProfile(parts[2] ?? '');
  return profile === null ? null : { day: Number(parts[1]), profile };
}

/**
 * Reads `<vote day number>.<seat>.<deadline day number>.<profile>`, a member of `votes`; null for any
 * other text.
 */
export function parseMatchVote(
  text: string,
): { voteDay: number; open: boolean; day: number; profile: MatchProfile } | null {
  const parts = VOTE_PROFILE.exec(text);
  const rest = parts === null ? null : parseMatchDay(parts[3] ?? '');
  return parts === null || rest === null
    ? null
    : { voteDay: Number(parts[1]), open: parts[2] === '1', ...rest };
}
