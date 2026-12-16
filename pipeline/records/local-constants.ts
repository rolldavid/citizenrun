// The local stage's fixed values (PIPE-records-legistar). Each is a plan default where the
// contracts name none; the stage, discovery and intake read them from here.

/** Requests per host per run; under the 2,000 a host a UTC day of D-331 rule 3 and D-770. */
export const LOCAL_RUN_REQUEST_BUDGET = 1800;

/** The head window in days: minutes are approved two to six weeks after a meeting. */
export const LOCAL_HEAD_DAYS = 42;

/** A body that had events and has none for this many days fails (PC12B-52). */
export const LOCAL_NO_EVENTS_DAYS = 60;

/** A client whose last completed head pass is older than this many days fails as `not_refreshed`. */
export const LOCAL_REFRESH_MAX_DAYS = 15;

/** Code points of a matter text kept for its tag, the states' cut (PIPE-version-match rule 5). */
export const LOCAL_TEXT_CAP = 20_000;

/** The name of a client's main body: its council, commission, board or legislature. */
export const MAIN_BODY_PATTERN =
  /\b(city council|council|commission|board of (supervisors|commissioners|aldermen|trustees|selectmen)|legislature|assembly)\b/i;
