// The map's own filtering (D-1087): how many offices of a district, a pin or a bubble pass the
// person's filters, as style expressions over the counts every tile already carries. Nothing is
// asked of the server, so neither the filters nor the view leave the device (D-762). Pure.
import {
  MATCH_BANDS,
  MATCH_COUNT_PREFIX,
  MATCH_DAY_PREFIX,
  MATCH_LEVEL_CODES,
  MATCH_LEVEL_PREFIX,
  MATCH_OPEN_PREFIX,
  MATCH_VOTE_PREFIX,
  countKey,
  parseMatchDay,
  parseMatchProfile,
  parseMatchVote,
} from '@citizenrun/shared';
import type { Level, MatchProfile, TileFilterKeys } from '@citizenrun/shared';

import type { StyleExpression } from '@/platform/map';

import type { ExploreFilters } from '../view-models/explore.types';
import { LEVEL_ORDER } from './layer-ids';
import type { MapLevel } from './layer-ids';
import { PULSE_WITHIN_DAYS } from './map-constants';

/** What narrows the map. `issueId` is the chosen issue chip; with none ("My issues") every office counts. */
export type MapFilter = {
  issueId: string | null;
  /** Only offices of this level; null for all. */
  level: Level | null;
  minPayCents: number | null;
  fitsDayJob: boolean;
  maxHours: number | null;
  minEase: number | null;
  deadlineWithin: number | null;
  /** Only offices whose seat is known to be open. */
  openSeat: boolean;
  /** Only offices whose next vote is known and within this many days. */
  voteWithin: number | null;
};

/** The filters the map cannot apply, for the screen to say so: a person's Impact is not in a tile, which is the same for everyone. */
export type UnmappedFilter = 'minImpact' | 'scope';

export type MatchCount = {
  /** False with no filter set, or with a tile version that carries no filter keys: nothing fades. */
  active: boolean;
  /** The offices of a district feature that match. */
  district: StyleExpression;
  /** The offices of a pin or bubble feature that match. */
  office: StyleExpression;
  /**
   * The matching offices of a pin whose filing ends within PULSE_WITHIN_DAYS. Null while nothing
   * narrows the map: the feature's own soonest day, which is of every office, then says it.
   */
  soon: StyleExpression | null;
};

/** The map's filter from the screen's: the chosen issue and the filters a tile can answer, the level among them. */
export function mapFilterOf(filters: ExploreFilters, selectedIssueId: string | null): MapFilter {
  return {
    issueId: selectedIssueId,
    level: filters.level,
    minPayCents: filters.minPayCents,
    fitsDayJob: filters.fitsDayJob,
    maxHours: filters.maxHours,
    minEase: filters.minEase,
    deadlineWithin: filters.deadlineWithin,
    openSeat: filters.openSeat,
    voteWithin: filters.voteWithin,
  };
}

/** The set filters the map leaves out. The place sheet and its counts apply `minImpact` all the same. */
export function unmappedFilters(filters: ExploreFilters): readonly UnmappedFilter[] {
  return [
    ...(filters.minImpact === null ? [] : (['minImpact'] as const)),
    ...(filters.scope === null ? [] : (['scope'] as const)),
  ];
}

/** How many of a band's thresholds an office must pass: the position of the filter's own, from 1; 0 for no filter. */
function bandOf(thresholds: readonly number[], value: number | null): number | null {
  if (value === null) return 0;
  const at = thresholds.indexOf(value);
  return at < 0 ? null : at + 1;
}

type Need = { pay: number; hours: number; ease: number; issue: number | null };

/** What a profile must have; null when a filter names a value no key stands for. */
function needOf(filter: MapFilter, issues: readonly string[]): Need | null {
  const pay = bandOf(MATCH_BANDS.payCents, filter.minPayCents);
  const hours = bandOf(MATCH_BANDS.hours, filter.maxHours);
  const ease = bandOf(MATCH_BANDS.ease, filter.minEase);
  const issue = filter.issueId === null ? null : issues.indexOf(filter.issueId);
  if (pay === null || hours === null || ease === null || issue === -1) return null;
  return { pay, hours, ease, issue };
}

/** Whether every office of the profile passes the filter, the deadline aside. */
function passes(profile: MatchProfile, filter: MapFilter, need: Need): boolean {
  return (
    (filter.level === null || profile.level === filter.level) &&
    profile.pay >= need.pay &&
    profile.hours >= need.hours &&
    profile.ease >= need.ease &&
    (!filter.fitsDayJob || profile.dayJob) &&
    (need.issue === null || profile.issues.includes(need.issue))
  );
}

function levelKeyOf(level: Level): string {
  return `${MATCH_LEVEL_PREFIX}${MATCH_LEVEL_CODES[level]}`;
}

function sumOf(keys: readonly string[]): StyleExpression {
  const parts: StyleExpression[] = keys.map((key) => ['coalesce', ['get', key], 0]);
  return ['+', 0, ...parts];
}

/** Whether the tiles tell the open seats: a version made before they were counted does not. */
export function mapKnowsOpenSeats(keys: TileFilterKeys | undefined): boolean {
  return keys?.open !== undefined;
}

/** Whether the tiles tell the next votes: a version made before they were counted does not. */
export function mapKnowsNextVotes(keys: TileFilterKeys | undefined): boolean {
  return keys?.votes !== undefined;
}

/** The filter without what the tiles cannot answer: the map then draws by the rest, and says so. */
function answered(filter: MapFilter, keys: TileFilterKeys | undefined): MapFilter {
  return {
    ...filter,
    openSeat: filter.openSeat && mapKnowsOpenSeats(keys),
    voteWithin: mapKnowsNextVotes(keys) ? filter.voteWithin : null,
  };
}

/** The tile properties whose sum is the filter's count; null when one property alone cannot be summed (no filter). */
export function matchKeysOf(
  filter: MapFilter,
  keys: TileFilterKeys,
  today: number,
): readonly string[] | null {
  const need = needOf(filter, keys.issues);
  // A value no key stands for cannot be counted, but the level still can: another level's office is
  // never counted as one of it.
  if (need === null) return filter.level === null ? null : [levelKeyOf(filter.level)];
  const attributes = need.pay > 0 || need.hours > 0 || need.ease > 0 || filter.fitsDayJob;
  const { deadlineWithin, voteWithin } = filter;
  const inTime = (day: number): boolean =>
    deadlineWithin === null || (day >= today && day <= today + deadlineWithin);
  const byDay = (texts: readonly string[], prefix: string): string[] =>
    texts
      .filter((text) => {
        const entry = parseMatchDay(text);
        return entry !== null && inTime(entry.day) && passes(entry.profile, filter, need);
      })
      .map((text) => `${prefix}${text}`);
  // A next vote's key carries its seat, its deadline day and its profile, so one family answers every filter.
  if (voteWithin !== null && keys.votes !== undefined) {
    return keys.votes
      .filter((text) => {
        const entry = parseMatchVote(text);
        return (
          entry !== null &&
          entry.voteDay >= today &&
          entry.voteDay <= today + voteWithin &&
          (!filter.openSeat || entry.open) &&
          inTime(entry.day) &&
          passes(entry.profile, filter, need)
        );
      })
      .map((text) => `${MATCH_VOTE_PREFIX}${text}`);
  }
  // An open seat's key carries its deadline day and its profile, so one family answers every filter.
  if (filter.openSeat && keys.open !== undefined) return byDay(keys.open, MATCH_OPEN_PREFIX);
  if (deadlineWithin !== null) return byDay(keys.days, MATCH_DAY_PREFIX);
  // One property holds the whole answer for a level alone and for an issue alone.
  if (!attributes && filter.issueId === null) {
    return filter.level === null ? [] : [levelKeyOf(filter.level)];
  }
  if (!attributes && filter.level === null && filter.issueId !== null) {
    return [countKey(filter.issueId)];
  }
  return keys.profiles
    .filter((text) => {
      const profile = parseMatchProfile(text);
      return profile !== null && passes(profile, filter, need);
    })
    .map((text) => `${MATCH_COUNT_PREFIX}${text}`);
}

function isSet(filter: MapFilter): boolean {
  return (
    filter.issueId !== null ||
    filter.level !== null ||
    filter.minPayCents !== null ||
    filter.fitsDayJob ||
    filter.maxHours !== null ||
    filter.minEase !== null ||
    filter.deadlineWithin !== null ||
    filter.openSeat ||
    filter.voteWithin !== null
  );
}

/**
 * The matching count of a feature. `keys` is `MapMeta.filterKeys`, absent for a tile version made
 * before them; `today` is `mapToday`. With no filter the count is every office of the feature.
 */
export function buildMatchCount(
  asked: MapFilter,
  keys: TileFilterKeys | undefined,
  today: number,
): MatchCount {
  const filter = answered(asked, keys);
  const every: MatchCount = {
    active: false,
    district: ['coalesce', ['get', 'n'], 0],
    office: ['coalesce', ['get', 'count'], 0],
    soon: null,
  };
  if (keys === undefined || !isSet(filter)) return every;
  const read = matchKeysOf(filter, keys, today);
  if (read === null) return every;
  const count = sumOf(read);
  const within = Math.min(filter.deadlineWithin ?? PULSE_WITHIN_DAYS, PULSE_WITHIN_DAYS);
  const soon =
    needOf(filter, keys.issues) === null
      ? null
      : matchKeysOf({ ...filter, deadlineWithin: within }, keys, today);
  return {
    active: true,
    district: count,
    office: count,
    soon: soon === null ? null : sumOf(soon),
  };
}

/** `whenMatching` for a feature with a matching office, `whenNot` for any other; `whenMatching` alone with no filter. */
export function fadeUnmatched(
  match: MatchCount,
  of: 'district' | 'office',
  whenMatching: number,
  whenNot: number,
): StyleExpression | number {
  return match.active ? ['case', ['>', match[of], 0], whenMatching, whenNot] : whenMatching;
}

/** The levels of the offices of one feature that pass the filters; none where the tiles do not tell. */
export function matchLevelsOf(
  properties: Readonly<Record<string, unknown>>,
  filter: MapFilter,
  keys: TileFilterKeys | undefined,
  today: number,
): readonly MapLevel[] {
  if (keys === undefined) return [];
  return LEVEL_ORDER.filter(
    (level) =>
      (filter.level === null || filter.level === level) &&
      (matchCountOf(properties, { ...filter, level }, keys, today) ?? 0) > 0,
  );
}

/** The matching count of one feature's properties, as the expressions count it: for a tooltip or a press. */
export function matchCountOf(
  properties: Readonly<Record<string, unknown>>,
  asked: MapFilter,
  keys: TileFilterKeys | undefined,
  today: number,
): number | null {
  const filter = answered(asked, keys);
  const read = keys === undefined || !isSet(filter) ? null : matchKeysOf(filter, keys, today);
  if (read === null) {
    const all = properties['n'] ?? properties['count'];
    return typeof all === 'number' ? all : null;
  }
  return read.reduce((sum, key) => {
    const value = properties[key];
    return typeof value === 'number' ? sum + value : sum;
  }, 0);
}
