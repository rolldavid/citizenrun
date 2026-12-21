// The fixed rules of the minutes reader (PIPE-records-minutes, D-942 O-Q): the platforms it never
// requests, the words that name a minutes page or an agenda, the window of meetings it reads, the
// office types that sit on a unit's governing body, and the one motion kind a minutes body counts
// as final. Pure constants and predicates: no clock, network or bucket.
import { FORBIDDEN_PLATFORMS, forbiddenPlatformOfHost, hostIsOrUnder } from '../lib/fetch/hosts.ts';

/**
 * The register ids of the meeting platforms whose terms or robots refuse collection (12b 1.8):
 * their `forbidden: true` rows of data/sources.yaml.
 */
export const MINUTES_DENY_SOURCE_IDS = [
  'boarddocs',
  'civicweb',
  'civicclerk-portal',
  'municode-meetings',
] as const;

/**
 * The host patterns of those rows: every host under one of these domains is denied, except the
 * CivicClerk API tenants, which keep their own entry (FORBIDDEN_PLATFORMS' `except`).
 */
export const MINUTES_DENY_HOSTS: readonly string[] = Object.freeze(
  FORBIDDEN_PLATFORMS.map((platform) => platform.domain),
);

/** True when a minutes page or document on `host` must never be requested. */
export function isMinutesDeniedHost(host: string, registerHosts: readonly string[] = []): boolean {
  const lower = host.toLowerCase().replace(/\.$/, '');
  return (
    forbiddenPlatformOfHost(lower) !== null ||
    registerHosts.some((listed) => hostIsOrUnder(lower, listed))
  );
}

/** A minutes index page or document: its URL, anchor or title names minutes or proceedings. */
export const MINUTES_KEYWORDS =
  /\b(minutes|meeting minutes|approved minutes|journal of proceedings|proceedings)\b/i;

/** An agenda link: used only as a change signal on the index page; no agenda item is stored. */
export const AGENDA_KEYWORDS = /\bagenda\b/i;

/** Minutes of meetings older than this many months before the run are not read. */
export const MINUTES_WINDOW_MONTHS = 24;

/** The most pages discovery requests on one unit's site (home page included). */
export const MINUTES_DISCOVERY_PAGES = 12;

/** The units `records-minutes --discover` crawls in one run unless `--max-units` says otherwise. */
export const MINUTES_DISCOVERY_MAX_UNITS = 400;

/** A state's discovery pass is run again once its last completed pass is this many days old. */
export const MINUTES_DISCOVERY_STALE_DAYS = 30;

/** The most new minutes documents one body fetches in one run, newest first (Plan choice). */
export const MINUTES_DOCUMENTS_PER_RUN = 24;

/** Three failed daily checks running fail the body (`adapter_failed`). */
export const MINUTES_FAILED_CHECKS_MAX = 3;

/**
 * The office types that sit on a unit's governing body, with the body's name and slug: a council,
 * a commission, a board of supervisors, of education, of directors or of trustees.
 */
export const MINUTES_BODY_TYPES: Readonly<
  Record<string, { readonly name: string; readonly slug: string }>
> = Object.freeze({
  'city-council': { name: 'City Council', slug: 'city-council' },
  'county-commission': { name: 'County Commission', slug: 'county-commission' },
  'township-board': { name: 'Township Board', slug: 'township-board' },
  'school-board': { name: 'Board of Education', slug: 'board-of-education' },
  'community-college-board': { name: 'Board of Trustees', slug: 'board-of-trustees' },
  'water-district-board': { name: 'Board of Directors', slug: 'board-of-directors' },
  'hospital-district-board': { name: 'Board of Directors', slug: 'board-of-directors' },
  'transit-board': { name: 'Board of Directors', slug: 'board-of-directors' },
  'public-power-board': { name: 'Board of Directors', slug: 'board-of-directors' },
  'fire-district-board': { name: 'Board of Directors', slug: 'board-of-directors' },
});

/** The office type ids of MINUTES_BODY_TYPES, in their listed order. */
export const MINUTES_BODY_OFFICE_TYPES: readonly string[] = Object.freeze(
  Object.keys(MINUTES_BODY_TYPES),
);

/**
 * A minutes body's published rule table (12a T-record_bodies' `motion_rules`): the one kind the
 * reader keeps, a motion that disposes of the item in its favour, listed and never counted (L-19).
 */
export const MINUTES_MOTION_RULES = Object.freeze([
  Object.freeze({
    kind: 'passage' as const,
    yes_relation: 'for_measure' as const,
    counted: false,
    fast_track_statute: null,
    examples: Object.freeze([] as string[]),
  }),
]);

/** The rule id a minutes roll call carries: the one row of MINUTES_MOTION_RULES. */
export const MINUTES_RULE_ID = 'minutes:passage';
