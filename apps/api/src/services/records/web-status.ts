import { personLabelledVoteCount } from '@citizenrun/db/records';
import { personRecordLine } from '@citizenrun/shared';
import type { PersonRecord, RecordStage, RenderedLine, TFunction } from '@citizenrun/shared';
import { bodyStageShown, renderLine } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import { resolveRecordContext } from './context.ts';
import { resolveRecordSection } from './section-gate.ts';

// What the web shells read of the Record (E-RWEB-03 to E-RWEB-07, and the head of E-WEB-16). Each
// answers yes or no, or the one name or line a page head needs; none returns a label or a quote.

type MeasureBodyDbRow = {
  identifier: string;
  scope: string;
  stage: RecordStage;
  audit_status: string;
};

/** True while `records_on` is on, read through the record context. */
export async function recordsVisible(deps: Deps, now: Date): Promise<boolean> {
  return (await resolveRecordContext(deps, now)).switches.recordsOn;
}

/**
 * True when the person's Record section shows (E-REC-01's rule): the person resolves and has a
 * current body or candidacy that shows and leaves a coverage, or an earlier office that shows.
 */
export async function recordSectionShown(
  deps: Deps,
  now: Date,
  personId: string,
): Promise<boolean> {
  const ctx = await resolveRecordContext(deps, now);
  if (!ctx.switches.recordsOn) {
    return false;
  }
  return (await resolveRecordSection(deps.db, ctx, personId)) !== 'not_found';
}

/**
 * The person's record line of a page head: how many recorded votes the record page lists, over the
 * bodies it shows, a roll call under two topics counted once. Null when the section does not show or
 * lists no vote.
 */
export async function personRecordHeadLine(
  deps: Deps,
  now: Date,
  personId: string,
  t: TFunction,
): Promise<string | null> {
  const ctx = await resolveRecordContext(deps, now);
  if (!ctx.switches.recordsOn) {
    return null;
  }
  const section = await resolveRecordSection(deps.db, ctx, personId);
  if (section === 'not_found') {
    return null;
  }
  const shown = [...section.bodies, ...section.priorBodies.map(({ body }) => body)].filter(
    (body) => bodyStageShown(ctx, body) !== 'off',
  );
  const count = await personLabelledVoteCount(deps.db, {
    personId: section.person.id,
    bodyIds: shown.map((body) => body.id),
  });
  return count === 0 ? null : personRecordLine({ count }, t);
}

/** A sent line as a page head's text: the head's translator reads the same catalogs. */
export function headText(sent: RenderedLine, t: TFunction): string | null {
  return renderLine(sent, t as unknown as Parameters<typeof renderLine>[1]);
}

/** What a record page with no vote to list says: the section's own reason, or null for none. */
export function recordGapLine(record: PersonRecord, t: TFunction): string | null {
  return record.coverageLine === null ? null : headText(record.coverageLine, t);
}

/**
 * The identifier of the measure with this slug as written, or null when it has no page: no such
 * measure, a retired one, or its body (its own, else its newest roll call's) shown `off`.
 */
export async function measurePageIdentifier(
  deps: Deps,
  now: Date,
  slug: string,
): Promise<string | null> {
  const ctx = await resolveRecordContext(deps, now);
  if (!ctx.switches.recordsOn) {
    return null;
  }
  // index: measures_slug_key, roll_calls_measure, record_bodies primary key
  const [row] = await deps.db.execute<MeasureBodyDbRow>(
    sql`select m.identifier, b.scope, b.stage, b.audit_status
        from measures m
        join record_bodies b on b.retired_at is null and b.id = coalesce(
          m.body_id,
          (select rc.body_id from roll_calls rc
           where rc.measure_id = m.id
           order by rc.vote_date desc, rc.id desc
           limit 1))
        where m.slug = ${slug} and m.retired_at is null`,
    'objects',
  );
  if (row === undefined) {
    return null;
  }
  const shown = bodyStageShown(ctx, {
    scope: row.scope,
    stage: row.stage,
    auditStatus: row.audit_status,
  });
  return shown === 'off' ? null : row.identifier;
}

/** True when the id is a row of `issues`. */
export async function issueExists(deps: Deps, issueId: string): Promise<boolean> {
  // index: issues primary key
  const [row] = await deps.db.execute<{ found: boolean }>(
    sql`select exists (select 1 from issues where id = ${issueId}) as found`,
    'objects',
  );
  return row?.found === true;
}
