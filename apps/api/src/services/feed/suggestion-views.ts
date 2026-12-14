import { activeOffices, offices, users, visibleUser } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { SuggestionReasonSchema } from '@citizenrun/shared';
import type {
  OfficeSummary,
  PersonSummary,
  SuggestionReason,
  SuggestionView,
} from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { loadOfficeSummaries, loadPersonSummaries } from '../civic/loaders.ts';
import type { CivicReadContext } from '../civic/loaders.ts';
import { loadUserSummaries } from '../users/user-summary.ts';

// The suggestion views shared by the feed's suggested-follows module (L-feed-page) and
// E-FEED-04: a target is shown only while it is still a suggestion of the viewer and still
// visible. Suggestions are only read here, never computed (R-117).

/** The label key of each suggestion reason (SuggestionView, 03c section 3.10). */
export const SUGGESTION_REASON_LABEL_KEYS: Readonly<Record<SuggestionReason, string>> = {
  co_follow: 'feed:suggestion.coFollow',
  declared_in_district: 'feed:suggestion.declaredInDistrict',
  posts_in_district: 'feed:suggestion.postsInDistrict',
  candidate_in_district: 'feed:suggestion.candidateInDistrict',
  candidate_on_issue: 'feed:suggestion.candidateOnIssue',
  similar_office: 'feed:suggestion.similarOffice',
};

export type SuggestionTargetRef = { targetType: 'user' | 'person' | 'office'; targetId: string };

type UserReason = Extract<SuggestionView, { targetType: 'user' }>['reason'];
type PersonReason = Extract<SuggestionView, { targetType: 'person' }>['reason'];

const USER_REASONS: ReadonlySet<SuggestionReason> = new Set<UserReason>([
  'co_follow',
  'declared_in_district',
  'posts_in_district',
]);
const PERSON_REASONS: ReadonlySet<SuggestionReason> = new Set<PersonReason>([
  'candidate_in_district',
  'candidate_on_issue',
]);

function isUserReason(reason: SuggestionReason): reason is UserReason {
  return USER_REASONS.has(reason);
}

function isPersonReason(reason: SuggestionReason): reason is PersonReason {
  return PERSON_REASONS.has(reason);
}

function refKey(targetType: string, targetId: string): string {
  return `${targetType}:${targetId}`;
}

const su = alias(users, 'su');
const so = alias(offices, 'so');

/**
 * The reason of each target that is still a suggestion of the viewer, keyed `<type>:<id>`; a user
 * failing visibleUser(viewer) and an office failing activeOffices are left out. One statement.
 */
async function currentReasons(
  tx: Tx | Db,
  viewerId: string,
  targets: readonly SuggestionTargetRef[],
): Promise<Map<string, SuggestionReason>> {
  const reasons = new Map<string, SuggestionReason>();
  // index: suggestions primary key; users_pkey; offices_pkey
  const rows = await tx.execute<{ target_type: string; target_id: string; reason: string | null }>(
    sql`select s.target_type, s.target_id, s.reason
        from suggestions s
        join unnest(${sql.param(targets.map((target) => target.targetType))}::text[],
                    ${sql.param(targets.map((target) => target.targetId))}::uuid[])
             as t(target_type, target_id)
          on s.target_type = t.target_type and s.target_id = t.target_id
        where s.user_id = ${viewerId}::uuid
          and case s.target_type
                when 'user' then exists (select 1 from ${users} ${su}
                                         where ${su.id} = s.target_id and ${visibleUser(viewerId, su)})
                when 'person' then true
                when 'office' then exists (select 1 from ${offices} ${so}
                                           where ${so.id} = s.target_id and ${activeOffices(so)})
                else false
              end`,
    'objects',
  );
  for (const row of rows) {
    // The reason column is nullable; a row without one cannot be shown with a label.
    if (row.reason !== null) {
      reasons.set(refKey(row.target_type, row.target_id), SuggestionReasonSchema.parse(row.reason));
    }
  }
  return reasons;
}

/** The views of the given targets, in the given order, leaving out any that is no longer a visible, current suggestion of the viewer. */
export async function buildSuggestionViews(
  tx: Tx | Db,
  viewerId: string,
  targets: readonly SuggestionTargetRef[],
  now: Date,
  civic: CivicReadContext,
): Promise<SuggestionView[]> {
  if (targets.length === 0) {
    return [];
  }
  const reasons = await currentReasons(tx, viewerId, targets);
  const idsOf = (type: SuggestionTargetRef['targetType']): string[] =>
    targets
      .filter(
        (target) =>
          target.targetType === type && reasons.has(refKey(target.targetType, target.targetId)),
      )
      .map((target) => target.targetId);
  const userIds = idsOf('user');
  const personIds = idsOf('person');
  const officeIds = idsOf('office');
  const userViews = await loadUserSummaries(tx, viewerId, userIds, { media: civic.media, now });
  const personViews =
    personIds.length === 0
      ? new Map<string, PersonSummary>()
      : await loadPersonSummaries(tx, { ids: personIds, viewerId, now, ctx: civic });
  const officeViews =
    officeIds.length === 0
      ? new Map<string, OfficeSummary>()
      : await loadOfficeSummaries(tx, { ids: officeIds, viewerId, now, ctx: civic });

  const views: SuggestionView[] = [];
  for (const target of targets) {
    const reason = reasons.get(refKey(target.targetType, target.targetId));
    if (reason === undefined) {
      continue;
    }
    const reasonLabelKey = SUGGESTION_REASON_LABEL_KEYS[reason];
    if (target.targetType === 'user') {
      const user = userViews.get(target.targetId);
      if (user !== undefined && isUserReason(reason)) {
        views.push({ targetType: 'user', reason, reasonLabelKey, user });
      }
    } else if (target.targetType === 'person') {
      const person = personViews.get(target.targetId);
      // activePeople: a roster-only person is not returned; a retired one comes back with
      // retiredAt set; a merged one comes back as its survivor, whose id differs.
      if (
        person !== undefined &&
        person.retiredAt === null &&
        person.id === target.targetId &&
        isPersonReason(reason)
      ) {
        views.push({ targetType: 'person', reason, reasonLabelKey, person });
      }
    } else {
      const office = officeViews.get(target.targetId);
      if (office !== undefined && office.retiredAt === null && reason === 'similar_office') {
        views.push({ targetType: 'office', reason, reasonLabelKey, office });
      }
    }
  }
  return views;
}
