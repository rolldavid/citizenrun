import type { Db } from '@citizenrun/db';
import {
  CONTACT_POINTS_MAX,
  mayLinkContact,
  parseSafeUrl,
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

const LINK_KINDS: ReadonlySet<ContactPointView['kind']> = new Set([
  'social_account',
  'meeting_link',
  'contact_page',
]);

const ELECTIONS = 'elections';

/**
 * The first `max` rows, in their order. An elections desk that lies beyond them takes the place of
 * the last one that is no elections desk: whoever wants to run needs it (D-1144).
 */
function cutAt(rows: readonly ContactPointView[], max: number): ContactPointView[] {
  const beyond = rows.slice(max).filter((row) => row.desk === ELECTIONS).length;
  let leaves = rows.slice(0, max).filter((row) => row.desk !== ELECTIONS).length - beyond;
  return rows.filter((row, at) => {
    if (row.desk === ELECTIONS) {
      return true;
    }
    leaves -= 1;
    return at < max && leaves >= 0;
  });
}

/** At most CONTACT_POINTS_PER_KIND of each owner and kind; `rows` come with those beside each other. */
function cutKinds(rows: readonly ContactPointView[]): ContactPointView[] {
  const groups = new Map<string, ContactPointView[]>();
  for (const row of rows) {
    const key = `${row.ownerKind} ${row.kind}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups.values()].flatMap((group) => cutAt(group, CONTACT_POINTS_PER_KIND));
}

/**
 * The rows as the page shows them: a value once, under its nearest owner; a link only as a safe one;
 * at most CONTACT_POINTS_PER_KIND of a kind and CONTACT_POINTS_MAX in all, the elections desk always
 * among them. `rows` come nearest owner first and a kind in the order of its desks' use.
 */
export function contactPointViews(rows: readonly ContactPointView[]): ContactPointView[] {
  const seen = new Set<string>();
  const views: ContactPointView[] = [];
  for (const row of cutKinds(rows)) {
    const key = `${row.kind} ${row.value.toLowerCase()}`;
    const sourceUrl = parseSafeUrl(row.sourceUrl, SOURCE_URL_MAX)?.url;
    const value = LINK_KINDS.has(row.kind)
      ? parseSafeUrl(row.value, SOURCE_URL_MAX)?.url
      : row.value;
    if (seen.has(key) || sourceUrl === undefined || value === undefined) {
      continue;
    }
    seen.add(key);
    views.push({ ...row, value, sourceUrl });
  }
  return cutAt(views, CONTACT_POINTS_MAX);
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
  const rows = await db.execute<ContactPointView>(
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
        where r.n <= ${CONTACT_POINTS_PER_KIND} or (r.desk = ${ELECTIONS} and r.nth = 1)
        order by r.nearest, r.sort, r.n`,
    'objects',
  );
  return contactPointViews(rows);
}
