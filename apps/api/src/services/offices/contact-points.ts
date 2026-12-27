import type { Db } from '@citizenrun/db';
import {
  CONTACT_POINTS_MAX,
  mayLinkContact,
  parseSafeUrl,
  sendableAddress,
  SOURCE_URL_MAX,
} from '@citizenrun/shared';
import type { ContactPointView, OfficeSummary } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { desksByUse } from './office-desks.ts';

// L-contact-points (D-1125): the official contact points on an office's page. They belong to the
// office, to its body (the offices of its type in its unit) or to its unit, never to a person. No
// value is ever logged.

/** The most of one kind from one owner, so a unit's list of desks leaves room for its hours. */
export const CONTACT_POINTS_PER_KIND = 5;

/** The most rows read of one kind from one owner: more than are shown, as some may be held back. */
const ROWS_READ_PER_KIND = 4 * CONTACT_POINTS_PER_KIND;

const LINK_KINDS: ReadonlySet<ContactPointView['kind']> = new Set([
  'social_account',
  'meeting_link',
  'contact_page',
]);

/** A stored address an entry may carry; null where it is no safe link or holds personal data (D-084). */
export function linkOf(address: string): string | null {
  return sendableAddress(parseSafeUrl(address, SOURCE_URL_MAX)?.url ?? null);
}

const ELECTIONS = 'elections';

/** A stored row, before it is known whether the elections office shares its value. */
export type ContactPointRow = Omit<ContactPointView, 'alsoElections'>;

const reachesElections = (view: ContactPointView): boolean =>
  view.desk === ELECTIONS || view.alsoElections;

/**
 * The first `max` entries, in their order. One of the elections office that lies beyond them takes
 * the place of the last one that is not: whoever wants to run needs it (D-1144).
 */
function cutAt(views: readonly ContactPointView[], max: number): ContactPointView[] {
  const first = views.slice(0, max);
  const beyond = views.slice(max).filter(reachesElections).length;
  let leaves = first.filter((view) => !reachesElections(view)).length - beyond;
  return views.filter((view, at) => {
    if (reachesElections(view)) {
      return true;
    }
    leaves -= 1;
    return at < max && leaves >= 0;
  });
}

/** At most CONTACT_POINTS_PER_KIND of each owner and kind. */
function cutKinds(views: readonly ContactPointView[]): ContactPointView[] {
  const groups = new Map<string, ContactPointView[]>();
  for (const view of views) {
    const key = `${view.ownerKind} ${view.kind}`;
    groups.set(key, [...(groups.get(key) ?? []), view]);
  }
  return [...groups.values()].flatMap((group) => cutAt(group, CONTACT_POINTS_PER_KIND));
}

/**
 * The rows as the page shows them: a value once, under its nearest owner and its first desk, which
 * says so when the elections office shares it (D-1146); a link only as a safe one; at most
 * CONTACT_POINTS_PER_KIND of a kind and CONTACT_POINTS_MAX in all, the elections office always among
 * them. `rows` come nearest owner first and a kind in the order of its desks' use.
 */
export function contactPointViews(rows: readonly ContactPointRow[]): ContactPointView[] {
  const views = new Map<string, ContactPointView>();
  for (const row of rows) {
    const key = `${row.kind} ${row.value.toLowerCase()}`;
    const sourceUrl = linkOf(row.sourceUrl);
    const value = LINK_KINDS.has(row.kind) ? linkOf(row.value) : row.value;
    if (sourceUrl === null || value === null) {
      continue;
    }
    const seen = views.get(key);
    if (seen === undefined) {
      views.set(key, { ...row, value, sourceUrl, alsoElections: false });
    } else if (row.desk === ELECTIONS && seen.desk !== ELECTIONS) {
      seen.alsoElections = true;
    }
  }
  return cutAt(cutKinds([...views.values()]), CONTACT_POINTS_MAX);
}

/**
 * The rows of each owner and kind that are in reach of the page: the first CONTACT_POINTS_PER_KIND, and
 * the first of the elections desk. A row whose address is held back takes no place.
 */
function rowsInReach(rows: readonly ContactPointRow[]): ContactPointRow[] {
  const places = new Map<string, { taken: number; elections: boolean }>();
  return rows.filter((row) => {
    if (
      linkOf(row.sourceUrl) === null ||
      (LINK_KINDS.has(row.kind) && linkOf(row.value) === null)
    ) {
      return false;
    }
    const key = `${row.ownerKind} ${row.kind}`;
    const { taken, elections } = places.get(key) ?? { taken: 0, elections: false };
    const isElections = row.desk === ELECTIONS;
    places.set(key, { taken: taken + 1, elections: elections || isElections });
    return taken < CONTACT_POINTS_PER_KIND || (isElections && !elections);
  });
}

/**
 * The contact points of one office: its own, its body's, its unit's, and in each the ways to reach it
 * before the pages about it. In a kind the desks stand by use (D-1144): the main office, the desks of
 * this office, the clerk, elections, then the rest. Null for a judge or a prosecutor, whose page offers
 * no way to write to them (D-1110), and from the last day of the office's government on (D-1111):
 * nothing is read.
 */
export async function loadContactPoints(
  db: Db,
  office: Pick<OfficeSummary, 'id' | 'officeTypeId' | 'title' | 'jurisdiction' | 'endedOn'>,
): Promise<ContactPointView[] | null> {
  if (
    office.endedOn !== null ||
    !mayLinkContact({
      officeTypeId: office.officeTypeId,
      title: office.title,
      jurisdictionName: office.jurisdiction.name,
    })
  ) {
    return null;
  }
  // index: contact_points_office; contact_points_jurisdiction
  const rows = await db.execute<ContactPointRow>(
    sql`select r.owner_kind as "ownerKind", r.kind, r.value, r.desk,
               r.source_page as "sourceUrl", r.checked_at::text as "checkedOn"
        from (
          select c.*,
                 array_position(array['office', 'body', 'unit'], c.owner_kind) as nearest,
                 array_position(array['phone', 'office_mailbox', 'postal_address', 'hours',
                                      'contact_page', 'meeting_link', 'social_account'], c.kind) as sort,
                 row_number() over (partition by c.owner_kind, c.kind
                                    order by array_position(${sql.param(desksByUse(office.officeTypeId))}::text[], c.desk),
                                             c.desk, c.source_key) as n,
                 row_number() over (partition by c.owner_kind, c.kind, c.desk
                                    order by c.source_key) as nth
          from (
            select * from contact_points
            where office_id = ${office.id}::uuid and retired_at is null
            union all
            select * from contact_points
            where jurisdiction_id = ${office.jurisdiction.id}::uuid and retired_at is null
              and (office_type_id is null or office_type_id = ${office.officeTypeId})) c) r
        where r.n <= ${ROWS_READ_PER_KIND}
           or (r.desk = ${ELECTIONS} and r.nth <= ${ROWS_READ_PER_KIND})
        order by r.nearest, r.sort, r.n`,
    'objects',
  );
  return contactPointViews(rowsInReach(rows));
}
