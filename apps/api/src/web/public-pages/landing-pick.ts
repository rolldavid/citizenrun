// Which offices the landing page shows (E-WEB-05): one featured office, whose figures make the page's
// promise, and a row of up to five whose filing closes soon. No two of the six are the same kind of
// office or have the same holder. Nothing here reads the database.
import { illustrationFor } from '@citizenrun/cards';
import type { OfficeSummary } from '@citizenrun/shared';

/** The offices of the "Filing closes soon" row. */
export const LANDING_ROW_MAX = 5;
/** The most days ahead a filing deadline is and still counts as soon. */
export const LANDING_SOON_DAYS = 120;
/** A featured office closes no sooner than this many days ahead, where one does. */
export const FEATURED_MIN_DAYS = 7;

const DAY_MS = 86_400_000;

/** What the choice reads of an office. */
export type PickableOffice = Pick<
  OfficeSummary,
  | 'id'
  | 'title'
  | 'state'
  | 'officeTypeId'
  | 'payAnnualCents'
  | 'filingDeadline'
  | 'hoursPerWeek'
  | 'fullTime'
  | 'headlineIssueId'
  | 'votesToWin'
> & { featuredOfficeholder: { id: string } | null };

/** One office that has its pay and a filing deadline ahead. */
type Candidate<T extends PickableOffice> = { office: T; deadline: string };

function candidatesOf<T extends PickableOffice>(offices: readonly T[]): Candidate<T>[] {
  return offices.flatMap((office) => {
    const { filingDeadline, payAnnualCents } = office;
    return filingDeadline === null || payAnnualCents === null || payAnnualCents <= 0
      ? []
      : [{ office, deadline: filingDeadline.date }];
  });
}

/** How many of the promise's parts beside the pay the office can fill. */
function promiseParts(office: PickableOffice): number {
  const hours = office.hoursPerWeek !== null || office.fullTime === true;
  const impact = office.headlineIssueId !== null;
  return [hours, impact, office.votesToWin !== null].filter(Boolean).length;
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
}

/** The office with the most of the promise known; the caller's order, best first, settles a tie. */
function featuredOf<T extends PickableOffice>(
  candidates: readonly Candidate<T>[],
  today: string,
): Candidate<T> | undefined {
  const inTime = candidates.filter(
    ({ deadline }) => daysBetween(today, deadline) >= FEATURED_MIN_DAYS,
  );
  const from = inTime.length > 0 ? inTime : candidates;
  return from.reduce<Candidate<T> | undefined>(
    (best, next) =>
      best === undefined || promiseParts(next.office) > promiseParts(best.office) ? next : best,
    undefined,
  );
}

/** The hard rule: never the same kind of office twice, and never the same holder twice. */
function mayStandWith(
  chosen: readonly Candidate<PickableOffice>[],
  next: Candidate<PickableOffice>,
): boolean {
  const holder = next.office.featuredOfficeholder?.id;
  return chosen.every(
    ({ office }) =>
      office.id !== next.office.id &&
      office.officeTypeId !== next.office.officeTypeId &&
      (holder === undefined || office.featuredOfficeholder?.id !== holder),
  );
}

/** The wishes, strictest first: a new drawing, a new state and a new day; then fewer of them. */
const WISHES: readonly ((
  chosen: readonly Candidate<PickableOffice>[],
  next: Candidate<PickableOffice>,
) => boolean)[] = [
  (chosen, next) =>
    chosen.every(
      ({ office, deadline }) =>
        illustrationFor(office.officeTypeId) !== illustrationFor(next.office.officeTypeId) &&
        office.state !== next.office.state &&
        deadline !== next.deadline,
    ),
  (chosen, next) =>
    chosen.every(
      ({ office }) =>
        illustrationFor(office.officeTypeId) !== illustrationFor(next.office.officeTypeId) &&
        office.state !== next.office.state,
    ),
  (chosen, next) =>
    chosen.every(
      ({ office }) =>
        illustrationFor(office.officeTypeId) !== illustrationFor(next.office.officeTypeId),
    ),
  () => true,
];

/**
 * The page's offices from the ones read, best first: the featured one, then the row in the order its
 * filing closes. An office whose filing closes later than soon may be featured, where nothing closes
 * sooner, and never stands in the row.
 */
export function pickLandingOffices<T extends PickableOffice>(
  offices: readonly T[],
  today: string,
): T[] {
  const candidates = candidatesOf(offices);
  const soon = candidates.filter(
    ({ deadline }) => daysBetween(today, deadline) <= LANDING_SOON_DAYS,
  );
  const featured = featuredOf(soon.length > 0 ? soon : candidates, today);
  if (featured === undefined) {
    return [];
  }
  const chosen = [featured];
  for (const wish of WISHES) {
    for (const next of soon) {
      if (chosen.length <= LANDING_ROW_MAX && mayStandWith(chosen, next) && wish(chosen, next)) {
        chosen.push(next);
      }
    }
  }
  const row = chosen
    .slice(1)
    .sort(
      (a, b) =>
        a.deadline.localeCompare(b.deadline) || a.office.title.localeCompare(b.office.title, 'en'),
    );
  return [featured, ...row].map(({ office }) => office);
}
