import type { Db, Tx } from '@citizenrun/db';
import {
  activeOverridesFor,
  claimsWithEvidence,
  moneyScopeRow,
  readableTitleSql,
  recordBodies,
  recordedVoteSql,
} from '@citizenrun/db/records';
import type { ActiveOverrideRow, TargetRef } from '@citizenrun/db/records';
import { MONEY_TARGET_TYPES } from '@citizenrun/shared';
import type { MoneyTargetType, RecordTargetType } from '@citizenrun/shared';
import {
  parseEntityKey,
  parseEntityLinkKey,
  parseFinanceLinkKey,
  parseMoneyRowKey,
  parseTopicLinkKey,
} from '@citizenrun/shared/funding';
import {
  allowedHostsFor,
  bodyStageShown,
  claimKey,
  documentsShown,
  fundingNoneKey,
  fundingShown,
  isLocalItemKey,
  itemUrl,
  localMemberVoteKey,
  memberVoteKey,
  parseClaimKey,
  parseCommitteeSeatKey,
  parseFundingNoneKey,
  parseItemUrl,
  parseLocalMemberVoteKey,
  parseMeasureKey,
  parseMemberVoteKey,
  parsePersonQuoteKey,
  parseTopicLineKey,
  recordShownForScope,
  topicLineKey,
  topicLinesShown,
} from '@citizenrun/shared/record';
import type { HostPattern, ParsedItemUrl, RecordContext } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { resolvePerson } from '../people/resolve-person.ts';
import { spendingPeopleOfEntity } from './clock-elections.ts';
import { topicListsPublished } from './context.ts';
import { seatSourceUrl } from './person-service.ts';
import {
  claimInSection,
  ownScopeOf,
  ownWordsInSection,
  recordSectionsOf,
  voteInSection,
} from './section-gate.ts';
import type { RecordSection } from './section-gate.ts';
import { topicLineMoneyScope } from './topic-lines.ts';

// The one resolver of a dispute target, shared by the report route, the /support form, the admin
// routes and the change log (PC12C-14, PC12C-55). Holds never hide an item here, so a second report
// can join one; only an override that takes the item off every page removes it.

export type ResolvedTarget = {
  targetType: RecordTargetType;
  targetKey: string;
  /** The row's uuid: a member vote's roll call; null for funding_none and topic_line. */
  targetId: string | null;
  /** Set when exactly one person is concerned (a member vote's voter). */
  personId: string | null;
  /** Every person the item sits on, in people.source_key order. */
  personIds: string[];
  /** The slug of personIds[0]. */
  personSlug: string | null;
  entityId: string | null;
  committeeFecId: string | null;
  cycle: number | null;
  /** The key resolves to a stored row. */
  exists: boolean;
  /** The item's switch, scope and body show it, the row exists and a page can carry it. */
  shows: boolean;
  allowedHosts: HostPattern[];
  /** Whose elections set the dispute clock. */
  clockPersonIds: string[];
  /** The item's link; null when exists is false or the page it sits on is not known. */
  itemUrl: string | null;
  issueId: string | null;
  measureId: string | null;
  measureKey: string | null;
  measureSlug: string | null;
  measureIdentifier: string | null;
  bodyId: string | null;
  /** A claim's distinct evidence measure keys; `[]` otherwise. */
  evidenceMeasureKeys: string[];
  /** A measure label's clock: the elections of its body's offices. */
  clockBodyId: string | null;
};

/** The resolved target under its first name, kept for its callers. */
export type ResolvedMoneyTarget = ResolvedTarget;

type RecordOnlyField =
  | 'issueId'
  | 'measureId'
  | 'measureKey'
  | 'measureSlug'
  | 'measureIdentifier'
  | 'bodyId'
  | 'evidenceMeasureKeys'
  | 'clockBodyId';

/** A money target as the money resolvers build it, before the record fields are added. */
type MoneyPart = Omit<ResolvedTarget, RecordOnlyField | 'targetType'> & {
  targetType: MoneyTargetType;
};

const NO_RECORD_FIELDS: Pick<ResolvedTarget, RecordOnlyField> = {
  issueId: null,
  measureId: null,
  measureKey: null,
  measureSlug: null,
  measureIdentifier: null,
  bodyId: null,
  evidenceMeasureKeys: [],
  clockBodyId: null,
};

const RECORD_TARGET_TYPES = [
  'member_vote',
  'measure_label',
  'claim',
  'person_quote',
  'topic_line',
  'entity_topic_link',
  'person_document',
  'committee_assignment',
  'executive_action',
] as const;
type RecordOnlyTargetType = (typeof RECORD_TARGET_TYPES)[number];
const RECORD_TARGET_SET: ReadonlySet<string> = new Set(RECORD_TARGET_TYPES);

function isRecordTargetType(value: string): value is RecordOnlyTargetType {
  return RECORD_TARGET_SET.has(value);
}

const FEDERAL = 'federal';
const NO_HOST_FACTS = { bodyHosts: [], stateMoneyHosts: [], personSiteHosts: [], entityHosts: [] };
const MONEY_TARGET_SET: ReadonlySet<string> = new Set(MONEY_TARGET_TYPES);

function isMoneyTargetType(value: string): value is MoneyTargetType {
  return MONEY_TARGET_SET.has(value);
}

/** What every target type resolves to when its key names no stored row. */
function missing(targetType: MoneyTargetType, targetKey: string): MoneyPart {
  return {
    targetType,
    targetKey,
    targetId: null,
    personId: null,
    personIds: [],
    personSlug: null,
    entityId: null,
    committeeFecId: null,
    cycle: null,
    exists: false,
    shows: false,
    allowedHosts: allowedHostsFor(targetType, NO_HOST_FACTS),
    clockPersonIds: [],
    itemUrl: null,
  };
}

function withdrawn(overrides: readonly ActiveOverrideRow[], target: TargetRef): boolean {
  return overrides.some(
    (row) =>
      row.targetType === target.targetType &&
      row.targetKey === target.targetKey &&
      row.value.action === 'withdraw',
  );
}

function linkOf(
  target: { targetType: MoneyTargetType; targetKey: string },
  personSlug: string | null,
  committeeFecId: string | null,
): string | null {
  const needsPerson =
    target.targetType !== 'entity_link' && target.targetType !== 'entity_platform';
  if ((needsPerson && personSlug === null) || (!needsPerson && committeeFecId === null)) {
    return null;
  }
  return itemUrl({ ...target, personSlug, committeeFecId, issueId: null, measureSlug: null });
}

/** The host of a stored link, lower-cased; null when it does not parse. */
function hostOf(url: string): string | null {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === '' ? null : host;
  } catch {
    return null;
  }
}

/** The hosts of every quoted page and source of the entity's own facts. */
async function entityHostsOf(tx: Db | Tx, entityId: string): Promise<string[]> {
  // index: entity_links_from
  const rows = await tx.execute<{ quote_url: string | null; source_url: string }>(
    sql`select quote_url, source_url from entity_links where from_entity_id = ${entityId}::uuid
        order by source_key`,
    'objects',
  );
  const hosts: string[] = [];
  for (const row of rows) {
    for (const url of [row.quote_url, row.source_url]) {
      const host = url === null ? null : hostOf(url);
      if (host !== null) {
        hosts.push(host);
      }
    }
  }
  return hosts;
}

type PersonLinkRow = {
  link_key: string;
  person_id: string;
  person_key: string;
  slug: string;
};

/** A state scope's official hosts as dispute hosts; none for the federal scope (L-record-source-hosts). */
function stateHostsOf(scope: string, officialHosts: readonly string[] | null): readonly string[] {
  return scope === FEDERAL ? [] : (officialHosts ?? []);
}

async function resolveMoneyRow(
  tx: Db | Tx,
  ctx: RecordContext,
  shown: boolean,
  targetKey: string,
): Promise<MoneyPart> {
  if (parseMoneyRowKey(targetKey) === null) {
    return missing('money_row', targetKey);
  }
  // index: money_receipts_source_key_key, donor_entities_pkey, money_scopes_scope_key
  const [row] = await tx.execute<{
    id: string;
    scope: string;
    cycle: number;
    recipient_committee_id: string | null;
    candidate_id: string | null;
    state_filer_id: string | null;
    entity_id: string;
    entity_key: string;
    fec_committee_id: string | null;
    official_hosts: string[] | null;
  }>(
    sql`select r.id, r.scope, r.cycle, r.recipient_committee_id, r.candidate_id, r.state_filer_id,
               r.entity_id, e.source_key as entity_key, e.fec_committee_id, s.official_hosts
        from money_receipts r
        join donor_entities e on e.id = r.entity_id
        left join money_scopes s on s.scope = r.scope
        where r.source_key = ${targetKey}`,
    'objects',
  );
  if (row === undefined) {
    return missing('money_row', targetKey);
  }
  // A receipt reaches people only through the links of its own cycle and scope: a contribution
  // by its recipient committee, a spending row by its candidate, a state row by its state filer
  // (D-582 item 1).
  // index: finance_filer_links_committee, finance_filer_links_candidate,
  // finance_filer_links_state_filer, people_pkey
  const links = await tx.execute<PersonLinkRow>(
    sql`select l.source_key as link_key, p.id as person_id, p.source_key as person_key, p.slug
        from finance_filer_links l
        join people p on p.id = l.person_id
        where l.scope = ${row.scope} and l.cycle = ${row.cycle}
          and ((${row.recipient_committee_id}::text is not null
                and l.fec_committee_id = ${row.recipient_committee_id}::text)
            or (${row.candidate_id}::text is not null and l.filer_kind = 'fec_candidate'
                and l.fec_candidate_id = ${row.candidate_id}::text)
            or (${row.state_filer_id}::text is not null and l.filer_kind = 'state_filer'
                and l.state_filer_id = ${row.state_filer_id}::text))
        order by p.source_key, l.source_key`,
    'objects',
  );
  const people = new Map<string, string>();
  for (const link of links) {
    if (!people.has(link.person_id)) {
      people.set(link.person_id, link.slug);
    }
  }
  const personIds = [...people.keys()];
  const linkKeys = [...new Set(links.map((link) => link.link_key))];
  const overrides = await activeOverridesFor(tx, [
    { targetType: 'money_row', targetKey },
    { targetType: 'entity_platform', targetKey: row.entity_key },
    ...linkKeys.map((key) => ({ targetType: 'finance_link', targetKey: key })),
  ]);
  const platformSet = overrides.some(
    (o) =>
      o.targetType === 'entity_platform' &&
      o.targetKey === row.entity_key &&
      o.value.action === 'set_platform',
  );
  const everyLinkWithdrawn =
    linkKeys.length > 0 &&
    linkKeys.every((key) => withdrawn(overrides, { targetType: 'finance_link', targetKey: key }));
  const firstId = personIds[0];
  const personSlug = firstId === undefined ? null : (people.get(firstId) ?? null);
  const target = { targetType: 'money_row' as const, targetKey };
  return {
    ...target,
    targetId: row.id,
    personId: personIds.length === 1 ? (firstId ?? null) : null,
    personIds,
    personSlug,
    entityId: row.entity_id,
    committeeFecId: row.fec_committee_id,
    cycle: row.cycle,
    exists: true,
    shows:
      shown &&
      fundingShown(ctx, row.scope) &&
      personIds.length > 0 &&
      !withdrawn(overrides, target) &&
      !platformSet &&
      !everyLinkWithdrawn,
    allowedHosts: allowedHostsFor('money_row', {
      ...NO_HOST_FACTS,
      stateMoneyHosts: stateHostsOf(row.scope, row.official_hosts),
    }),
    clockPersonIds: personIds,
    itemUrl: linkOf(target, personSlug, row.fec_committee_id),
  };
}

type EntityDbRow = { entity_id: string; fec_committee_id: string | null; has_page: boolean };

/** The facts every committee target shares: its page, its hosts and whose elections set its clock. */
async function committeeTarget(
  tx: Db | Tx,
  target: { targetType: 'entity_link' | 'entity_platform'; targetKey: string },
  entity: EntityDbRow,
  extra: { targetId: string; cycle: number | null; hidden: boolean },
): Promise<MoneyPart> {
  const entityHosts = await entityHostsOf(tx, entity.entity_id);
  const clockPersonIds = await spendingPeopleOfEntity(tx, entity.entity_id);
  return {
    ...target,
    targetId: extra.targetId,
    personId: null,
    personIds: [],
    personSlug: null,
    entityId: entity.entity_id,
    committeeFecId: entity.fec_committee_id,
    cycle: extra.cycle,
    exists: true,
    shows: entity.has_page && !extra.hidden,
    allowedHosts: allowedHostsFor(target.targetType, { ...NO_HOST_FACTS, entityHosts }),
    clockPersonIds,
    itemUrl: linkOf(target, null, entity.fec_committee_id),
  };
}

async function resolveEntityLink(
  tx: Db | Tx,
  shown: boolean,
  targetKey: string,
): Promise<MoneyPart> {
  if (parseEntityLinkKey(targetKey) === null) {
    return missing('entity_link', targetKey);
  }
  // index: entity_links_source_key_key, donor_entities_pkey
  const [row] = await tx.execute<EntityDbRow & { id: string; cycle: number | null }>(
    sql`select l.id, l.cycle, e.id as entity_id, e.fec_committee_id,
               (e.is_major is true and e.retired_at is null) as has_page
        from entity_links l
        join donor_entities e on e.id = l.from_entity_id
        where l.source_key = ${targetKey}`,
    'objects',
  );
  if (row === undefined) {
    return missing('entity_link', targetKey);
  }
  const target = { targetType: 'entity_link' as const, targetKey };
  const overrides = await activeOverridesFor(tx, [target]);
  const resolved = await committeeTarget(tx, target, row, {
    targetId: row.id,
    cycle: row.cycle,
    hidden: withdrawn(overrides, target),
  });
  return { ...resolved, shows: shown && resolved.shows };
}

async function resolveEntityPlatform(
  tx: Db | Tx,
  shown: boolean,
  targetKey: string,
): Promise<MoneyPart> {
  if (parseEntityKey(targetKey) === null) {
    return missing('entity_platform', targetKey);
  }
  // index: donor_entities_source_key_key
  const [row] = await tx.execute<EntityDbRow>(
    sql`select e.id as entity_id, e.fec_committee_id,
               (e.is_major is true and e.retired_at is null) as has_page
        from donor_entities e
        where e.source_key = ${targetKey}`,
    'objects',
  );
  if (row === undefined) {
    return missing('entity_platform', targetKey);
  }
  const resolved = await committeeTarget(tx, { targetType: 'entity_platform', targetKey }, row, {
    targetId: row.entity_id,
    cycle: null,
    hidden: false,
  });
  return { ...resolved, shows: shown && resolved.shows };
}

async function resolveFinanceLink(
  tx: Db | Tx,
  ctx: RecordContext,
  shown: boolean,
  targetKey: string,
): Promise<MoneyPart> {
  if (parseFinanceLinkKey(targetKey) === null) {
    return missing('finance_link', targetKey);
  }
  // index: finance_filer_links_source_key_key, people_pkey, money_scopes_scope_key
  const [row] = await tx.execute<{
    id: string;
    cycle: number;
    scope: string;
    filer_kind: string;
    person_id: string;
    slug: string;
    official_hosts: string[] | null;
  }>(
    sql`select l.id, l.cycle, l.scope, l.filer_kind, p.id as person_id, p.slug, s.official_hosts
        from finance_filer_links l
        join people p on p.id = l.person_id
        left join money_scopes s on s.scope = l.scope
        where l.source_key = ${targetKey}`,
    'objects',
  );
  if (row === undefined) {
    return missing('finance_link', targetKey);
  }
  const target = { targetType: 'finance_link' as const, targetKey };
  const overrides = await activeOverridesFor(tx, [target]);
  return {
    ...target,
    targetId: row.id,
    personId: row.person_id,
    personIds: [row.person_id],
    personSlug: row.slug,
    entityId: null,
    committeeFecId: null,
    cycle: row.cycle,
    exists: true,
    shows: shown && fundingShown(ctx, row.scope) && !withdrawn(overrides, target),
    allowedHosts: allowedHostsFor('finance_link', {
      ...NO_HOST_FACTS,
      stateMoneyHosts:
        row.filer_kind === 'state_filer' ? stateHostsOf(row.scope, row.official_hosts) : [],
    }),
    clockPersonIds: [row.person_id],
    itemUrl: linkOf(target, row.slug, null),
  };
}

async function resolveFundingNone(
  tx: Db | Tx,
  shown: boolean,
  targetKey: string,
): Promise<MoneyPart> {
  const parts = parseFundingNoneKey(targetKey);
  // A state scope prints no "none".
  if (parts === null || parts.scope !== FEDERAL) {
    return missing('funding_none', targetKey);
  }
  // index: people_source_key_key, money_person_cycles_person_key
  const [row] = await tx.execute<{ id: string; slug: string; coverage: string }>(
    sql`select p.id, p.slug, c.coverage
        from people p
        join money_person_cycles c
          on c.person_id = p.id and c.scope = ${parts.scope} and c.cycle = ${parts.cycle}
        where p.source_key = ${parts.personKey}`,
    'objects',
  );
  if (row === undefined) {
    return missing('funding_none', targetKey);
  }
  const target = { targetType: 'funding_none' as const, targetKey };
  return {
    ...target,
    targetId: null,
    personId: row.id,
    personIds: [row.id],
    personSlug: row.slug,
    entityId: null,
    committeeFecId: null,
    cycle: parts.cycle,
    exists: true,
    shows: shown && row.coverage === 'covered',
    allowedHosts: allowedHostsFor('funding_none', NO_HOST_FACTS),
    clockPersonIds: [row.id],
    itemUrl: linkOf(target, row.slug, null),
  };
}

/** The money part of a money target with the record fields empty. */
function asResolved(part: MoneyPart): ResolvedTarget {
  return { ...NO_RECORD_FIELDS, ...part };
}

async function resolveMoneyPart(
  tx: Db | Tx,
  ctx: RecordContext,
  targetType: MoneyTargetType,
  targetKey: string,
): Promise<MoneyPart> {
  const shown = fundingShown(ctx, FEDERAL);
  switch (targetType) {
    case 'money_row':
      return resolveMoneyRow(tx, ctx, shown, targetKey);
    case 'entity_link':
      return resolveEntityLink(tx, shown, targetKey);
    case 'entity_platform':
      return resolveEntityPlatform(tx, shown, targetKey);
    case 'finance_link':
      return resolveFinanceLink(tx, ctx, shown, targetKey);
    case 'funding_none':
      return resolveFundingNone(tx, shown, targetKey);
  }
}

/** A money target by its key; null for a target type that is not a money target (the caller answers 404). */
export async function resolveMoneyTarget(
  tx: Db | Tx,
  ctx: RecordContext,
  target: { targetType: string; targetKey: string },
): Promise<ResolvedTarget | null> {
  if (!isMoneyTargetType(target.targetType)) {
    return null;
  }
  return asResolved(await resolveMoneyPart(tx, ctx, target.targetType, target.targetKey));
}

// ---------------------------------------------------------------------------------------------------
// The record targets (L-record-hold's table).

/** What a record target resolves to when its key names no stored row. */
function recordMissing(targetType: RecordOnlyTargetType, targetKey: string): ResolvedTarget {
  return {
    ...NO_RECORD_FIELDS,
    targetType,
    targetKey,
    targetId: null,
    personId: null,
    personIds: [],
    personSlug: null,
    entityId: null,
    committeeFecId: null,
    cycle: null,
    exists: false,
    shows: false,
    allowedHosts: allowedHostsFor(targetType, NO_HOST_FACTS),
    clockPersonIds: [],
    itemUrl: null,
  };
}

/** The item link of a record target, or null when the page it sits on is not known. */
function recordLink(target: {
  targetType: RecordOnlyTargetType;
  targetKey: string;
  personSlug: string | null;
  committeeFecId: string | null;
  issueId: string | null;
  measureSlug: string | null;
}): string | null {
  try {
    return itemUrl(target);
  } catch {
    return null;
  }
}

function hostsOf(urls: ReadonlyArray<string | null>): string[] {
  return urls.flatMap((url) => {
    const host = url === null ? null : hostOf(url);
    return host === null ? [] : [host];
  });
}

type BodyStageDbRow = {
  id: string;
  scope: string;
  stage: 'off' | 'listed' | 'directed';
  audit_status: string;
  official_hosts: string[];
  retired: boolean;
};

/** The stage a body is shown at; a retired or missing body is shown `off`. */
function shownStage(
  ctx: RecordContext,
  body: BodyStageDbRow | undefined,
): 'off' | 'listed' | 'directed' {
  if (body === undefined || body.retired) {
    return 'off';
  }
  return bodyStageShown(ctx, {
    scope: body.scope,
    stage: body.stage,
    auditStatus: body.audit_status,
  });
}

type LabelDbRow = { issue_id: string; status: string; method: string };

/** A measure's labels, first issue first by issues.sort. */
async function labelsOf(tx: Db | Tx, measureId: string | null): Promise<LabelDbRow[]> {
  if (measureId === null) {
    return [];
  }
  // index: measure_labels_measure
  return tx.execute<LabelDbRow>(
    sql`select l.issue_id, l.status, l.method
        from measure_labels l
        join issues i on i.id = l.issue_id
        where l.measure_id = ${measureId}::uuid
        order by i.sort, l.source_key`,
    'objects',
  );
}

/** The person's Record section, by whose rules a report on a part of it is taken; undefined when none shows. */
async function sectionOf(
  tx: Db | Tx,
  ctx: RecordContext,
  personId: string,
): Promise<RecordSection | undefined> {
  return (await recordSectionsOf(tx, ctx, [personId])).get(personId);
}

type MemberVoteDbRow = {
  roll_call_id: string;
  body_id: string;
  vote_date: string;
  measure_id: string | null;
  measure_key: string | null;
  measure_slug: string | null;
  identifier: string | null;
  titled: boolean;
  named: boolean;
  person_id: string;
  person_slug: string;
  voted: boolean;
} & Omit<BodyStageDbRow, 'id'>;

async function resolveMemberVote(
  tx: Db | Tx,
  ctx: RecordContext,
  targetKey: string,
): Promise<ResolvedTarget> {
  // A vote in a local body has its own key form (L-record-keys); it resolves as any other.
  const parts = parseMemberVoteKey(targetKey) ?? parseLocalMemberVoteKey(targetKey);
  if (parts === null) {
    return recordMissing('member_vote', targetKey);
  }
  // index: roll_calls_source_key_key, people_source_key_key, member_votes primary key
  const [row] = await tx.execute<MemberVoteDbRow>(
    sql`select rc.id as roll_call_id, rc.body_id, rc.vote_date::text as vote_date, rc.measure_id, m.source_key as measure_key,
               m.slug as measure_slug, m.identifier,
               coalesce(${readableTitleSql('m')}, false) as titled, p.id as person_id, p.slug as person_slug,
               mv.person_id is not null as voted, ${recordedVoteSql('mv', 'rc')} as named,
               b.scope, b.stage, b.audit_status, b.official_hosts,
               b.retired_at is not null as retired
        from roll_calls rc
        join people p on p.source_key = ${parts.personKey}
        join record_bodies b on b.id = rc.body_id
        left join member_votes mv on mv.roll_call_id = rc.id and mv.person_id = p.id
        left join measures m on m.id = rc.measure_id
        where rc.source_key = ${parts.rollCallKey}`,
    'objects',
  );
  if (row === undefined || !row.voted) {
    return recordMissing('member_vote', targetKey);
  }
  const labels = await labelsOf(tx, row.measure_id);
  const issueId = labels[0]?.issue_id ?? null;
  // A vote worked out from the result is under no topic (D-1138).
  const labelled =
    row.named &&
    labels.some((label) => label.status !== 'withdrawn' && label.method !== 'title_only');
  // A vote is listed under its topic, or with a readable title among all votes (E-REC-16).
  const section =
    (labelled || row.titled) && shownStage(ctx, { ...row, id: row.body_id }) !== 'off'
      ? await sectionOf(tx, ctx, row.person_id)
      : undefined;
  const shows =
    section !== undefined &&
    voteInSection(section, { bodyId: row.body_id, voteDate: row.vote_date });
  return {
    targetType: 'member_vote',
    targetKey,
    targetId: row.roll_call_id,
    personId: row.person_id,
    personIds: [row.person_id],
    personSlug: row.person_slug,
    entityId: null,
    committeeFecId: null,
    cycle: null,
    exists: true,
    shows,
    allowedHosts: allowedHostsFor('member_vote', {
      ...NO_HOST_FACTS,
      bodyHosts: row.official_hosts,
    }),
    clockPersonIds: [row.person_id],
    itemUrl: recordLink({
      targetType: 'member_vote',
      targetKey,
      personSlug: row.person_slug,
      committeeFecId: null,
      // With no label that lists it under a topic, the vote stands on the page of all votes.
      issueId: labelled ? issueId : null,
      measureSlug: null,
    }),
    issueId,
    measureId: row.measure_id,
    measureKey: row.measure_key,
    measureSlug: row.measure_slug,
    measureIdentifier: row.identifier,
    bodyId: row.body_id,
    evidenceMeasureKeys: [],
    clockBodyId: null,
  };
}

type MeasureDbRow = {
  id: string;
  slug: string;
  identifier: string;
  retired: boolean;
  body_id: string | null;
};

async function resolveMeasureLabel(
  tx: Db | Tx,
  ctx: RecordContext,
  targetKey: string,
): Promise<ResolvedTarget> {
  if (parseMeasureKey(targetKey) === null && !isLocalItemKey(targetKey)) {
    return recordMissing('measure_label', targetKey);
  }
  // The measure's body is its own, else its newest roll call's.
  // index: measures_source_key_key, roll_calls_measure
  const [measure] = await tx.execute<MeasureDbRow>(
    sql`select m.id, m.slug, m.identifier, m.retired_at is not null as retired,
               coalesce(m.body_id,
                        (select rc.body_id from roll_calls rc where rc.measure_id = m.id
                         order by rc.vote_date desc, rc.id desc limit 1)) as body_id
        from measures m
        where m.source_key = ${targetKey}`,
    'objects',
  );
  if (measure === undefined || measure.retired) {
    return recordMissing('measure_label', targetKey);
  }
  // The measure's body first, then every body with a roll call on it.
  // index: record_bodies_pkey, roll_calls_measure
  const bodies = await tx.execute<BodyStageDbRow>(
    sql`select b.id, b.scope, b.stage, b.audit_status, b.official_hosts,
               b.retired_at is not null as retired
        from record_bodies b
        where b.id = ${measure.body_id}::uuid
           or b.id in (select rc.body_id from roll_calls rc where rc.measure_id = ${measure.id}::uuid)
        order by (b.id = ${measure.body_id}::uuid) is true desc, b.sort, b.source_key`,
    'objects',
  );
  const body = bodies.find((row) => row.id === measure.body_id);
  const labels = await labelsOf(tx, measure.id);
  const issueId = labels[0]?.issue_id ?? null;
  const shows =
    shownStage(ctx, body) !== 'off' && labels.some((label) => label.status !== 'withdrawn');
  return {
    targetType: 'measure_label',
    targetKey,
    targetId: measure.id,
    personId: null,
    personIds: [],
    personSlug: null,
    entityId: null,
    committeeFecId: null,
    cycle: null,
    exists: true,
    shows,
    allowedHosts: allowedHostsFor('measure_label', {
      ...NO_HOST_FACTS,
      bodyHosts: bodies.flatMap((row) => row.official_hosts),
    }),
    clockPersonIds: [],
    itemUrl: recordLink({
      targetType: 'measure_label',
      targetKey,
      personSlug: null,
      committeeFecId: null,
      issueId: null,
      measureSlug: measure.slug,
    }),
    issueId,
    measureId: measure.id,
    measureKey: targetKey,
    measureSlug: measure.slug,
    measureIdentifier: measure.identifier,
    bodyId: measure.body_id,
    evidenceMeasureKeys: [],
    clockBodyId: measure.body_id,
  };
}

async function resolveClaim(
  tx: Db | Tx,
  ctx: RecordContext,
  targetKey: string,
): Promise<ResolvedTarget> {
  const parts = parseClaimKey(targetKey);
  if (parts === null) {
    return recordMissing('claim', targetKey);
  }
  // index: position_claims_source_key_key, people_pkey
  const [row] = await tx.execute<{ person_id: string; body_id: string; slug: string }>(
    sql`select pc.person_id, pc.body_id, p.slug
        from position_claims pc
        join people p on p.id = pc.person_id
        where pc.source_key = ${targetKey}`,
    'objects',
  );
  if (row === undefined) {
    return recordMissing('claim', targetKey);
  }
  const claims = await claimsWithEvidence(tx, {
    personIds: [row.person_id],
    bodyIds: [row.body_id],
  });
  const claim = claims.find((found) => found.sourceKey === targetKey);
  if (claim === undefined) {
    return recordMissing('claim', targetKey);
  }
  const [body] = await recordBodies(tx, { ids: [row.body_id] });
  const evidenceMeasureKeys = [
    ...new Set(
      claim.evidence.flatMap((item) => (item.measureKey === null ? [] : [item.measureKey])),
    ),
  ];
  const directed = body !== undefined && bodyStageShown(ctx, body) === 'directed';
  const section = directed ? await sectionOf(tx, ctx, row.person_id) : undefined;
  const shows = section !== undefined && claimInSection(section, parts);
  return {
    targetType: 'claim',
    targetKey,
    targetId: claim.id,
    personId: row.person_id,
    personIds: [row.person_id],
    personSlug: row.slug,
    entityId: null,
    committeeFecId: null,
    cycle: null,
    exists: true,
    shows,
    allowedHosts: allowedHostsFor('claim', {
      ...NO_HOST_FACTS,
      bodyHosts: body?.officialHosts ?? [],
    }),
    clockPersonIds: [row.person_id],
    itemUrl: recordLink({
      targetType: 'claim',
      targetKey,
      personSlug: row.slug,
      committeeFecId: null,
      issueId: claim.issueId,
      measureSlug: null,
    }),
    issueId: claim.issueId,
    measureId: null,
    measureKey: null,
    measureSlug: null,
    measureIdentifier: null,
    bodyId: row.body_id,
    evidenceMeasureKeys,
    clockBodyId: null,
  };
}

async function resolvePersonQuote(
  tx: Db | Tx,
  ctx: RecordContext,
  targetKey: string,
): Promise<ResolvedTarget> {
  if (parsePersonQuoteKey(targetKey) === null) {
    return recordMissing('person_quote', targetKey);
  }
  // index: person_quotes_source_key_key, people_pkey
  const [row] = await tx.execute<{
    id: string;
    person_id: string;
    issue_id: string;
    page_date: string | null;
    source_url: string;
    slug: string;
    website: string | null;
  }>(
    sql`select q.id, q.person_id, q.issue_id, q.page_date::text as page_date, q.source_url,
               p.slug, p.website
        from person_quotes q
        join people p on p.id = q.person_id
        where q.source_key = ${targetKey}`,
    'objects',
  );
  if (row === undefined || row.page_date === null) {
    return recordMissing('person_quote', targetKey);
  }
  const target = { targetType: 'person_quote' as const, targetKey };
  const section = await sectionOf(tx, ctx, row.person_id);
  const shows =
    section !== undefined &&
    ownWordsInSection(ctx, section) &&
    !withdrawn(await activeOverridesFor(tx, [target]), target);
  return {
    ...NO_RECORD_FIELDS,
    ...target,
    targetId: row.id,
    personId: row.person_id,
    personIds: [row.person_id],
    personSlug: row.slug,
    entityId: null,
    committeeFecId: null,
    cycle: null,
    exists: true,
    shows,
    allowedHosts: allowedHostsFor('person_quote', {
      ...NO_HOST_FACTS,
      personSiteHosts: hostsOf([row.website, row.source_url]),
    }),
    clockPersonIds: [row.person_id],
    itemUrl: recordLink({
      ...target,
      personSlug: row.slug,
      committeeFecId: null,
      issueId: row.issue_id,
      measureSlug: null,
    }),
    issueId: row.issue_id,
  };
}

/** A person document's key (12a 1.3): `doc:<source id>:<document id>`. */
const PERSON_DOCUMENT_KEY = /^doc:[a-z0-9-]+:[A-Za-z0-9._-]{1,120}$/;

async function resolvePersonDocument(
  tx: Db | Tx,
  ctx: RecordContext,
  targetKey: string,
): Promise<ResolvedTarget> {
  if (!PERSON_DOCUMENT_KEY.test(targetKey)) {
    return recordMissing('person_document', targetKey);
  }
  // index: person_documents_source_key_key, people_pkey
  const [row] = await tx.execute<{
    id: string;
    person_id: string;
    document_url: string;
    source_url: string;
    slug: string;
  }>(
    sql`select d.id, d.person_id, d.document_url, d.source_url, p.slug
        from person_documents d
        join people p on p.id = d.person_id
        where d.source_key = ${targetKey}`,
    'objects',
  );
  if (row === undefined) {
    return recordMissing('person_document', targetKey);
  }
  const target = { targetType: 'person_document' as const, targetKey };
  const shows =
    documentsShown(ctx, true) && !withdrawn(await activeOverridesFor(tx, [target]), target);
  return {
    ...NO_RECORD_FIELDS,
    ...target,
    targetId: row.id,
    personId: row.person_id,
    personIds: [row.person_id],
    personSlug: row.slug,
    entityId: null,
    committeeFecId: null,
    cycle: null,
    exists: true,
    shows,
    // The cited page must be on the document's own hosts: the filed document's or its listing's.
    allowedHosts: allowedHostsFor('person_document', {
      ...NO_HOST_FACTS,
      documentHosts: hostsOf([row.document_url, row.source_url]),
    }),
    clockPersonIds: [row.person_id],
    // A person document has no item link (E-REC-11): it is reported by its target alone.
    itemUrl: null,
  };
}

/**
 * A committee seat by its key, `<committee key>|<person key>`: the seat's committee as its row
 * (`targetId`), shown while the Record section shows the committee's scope and the committee is not
 * retired. The cited page must be on the seat's own hosts: its sources' and its committee's pages.
 */
async function resolveCommitteeAssignment(
  tx: Db | Tx,
  ctx: RecordContext,
  targetKey: string,
): Promise<ResolvedTarget> {
  const parts = parseCommitteeSeatKey(targetKey);
  if (parts === null) {
    return recordMissing('committee_assignment', targetKey);
  }
  // index: record_committees_source_key_key, people_source_key_key, committee_seats_pkey
  const [row] = await tx.execute<{
    committee_id: string;
    scope: string;
    url: string | null;
    source_url: string;
    retired: boolean;
    sources: string[];
    person_id: string;
    slug: string;
  }>(
    sql`select s.committee_id, c.scope, c.url, c.source_url, c.retired_at is not null as retired,
               s.sources, p.id as person_id, p.slug
        from record_committees c
        join committee_seats s on s.committee_id = c.id
        join people p on p.id = s.person_id
        where c.source_key = ${parts.committeeKey} and p.source_key = ${parts.personKey}`,
    'objects',
  );
  if (row === undefined) {
    return recordMissing('committee_assignment', targetKey);
  }
  const target = { targetType: 'committee_assignment' as const, targetKey };
  const shows =
    ctx.switches.recordsOn &&
    recordShownForScope(ctx, row.scope) &&
    !row.retired &&
    !withdrawn(await activeOverridesFor(tx, [target]), target);
  return {
    ...NO_RECORD_FIELDS,
    ...target,
    targetId: row.committee_id,
    personId: row.person_id,
    personIds: [row.person_id],
    personSlug: row.slug,
    entityId: null,
    committeeFecId: null,
    cycle: null,
    exists: true,
    shows,
    allowedHosts: allowedHostsFor('committee_assignment', {
      ...NO_HOST_FACTS,
      itemHosts: hostsOf([
        ...row.sources.map((sourceId) => seatSourceUrl(sourceId, parts.committeeKey)),
        row.url,
        row.source_url,
      ]),
    }),
    clockPersonIds: [row.person_id],
    // A committee seat has no item link: it is reported by its target alone.
    itemUrl: null,
  };
}

/** An executive act's key (T-executive_actions): `exec:<scope>:<office kind>:<source id>`. */
const EXECUTIVE_ACTION_KEY = /^exec:(US|[A-Z]{2}):[a-z_0-9]+:.+$/;
const EXECUTIVE_ACTION_KEY_MAX = 300;

/**
 * An executive act by its key: shown while the Record section shows its scope. The person is its
 * holder on its date where the rows place one. The cited page must be on the act's own hosts.
 */
async function resolveExecutiveAction(
  tx: Db | Tx,
  ctx: RecordContext,
  targetKey: string,
): Promise<ResolvedTarget> {
  if (targetKey.length > EXECUTIVE_ACTION_KEY_MAX || !EXECUTIVE_ACTION_KEY.test(targetKey)) {
    return recordMissing('executive_action', targetKey);
  }
  // index: executive_actions_source_key_key, people_pkey
  const [row] = await tx.execute<{
    id: string;
    scope: string;
    person_id: string | null;
    slug: string | null;
    source_url: string;
    document_url: string | null;
  }>(
    sql`select x.id, x.scope, x.person_id, p.slug, x.source_url, x.document_url
        from executive_actions x
        left join people p on p.id = x.person_id
        where x.source_key = ${targetKey}`,
    'objects',
  );
  if (row === undefined) {
    return recordMissing('executive_action', targetKey);
  }
  const target = { targetType: 'executive_action' as const, targetKey };
  const shows =
    ctx.switches.recordsOn &&
    recordShownForScope(ctx, row.scope) &&
    !withdrawn(await activeOverridesFor(tx, [target]), target);
  const people = row.person_id === null ? [] : [row.person_id];
  return {
    ...NO_RECORD_FIELDS,
    ...target,
    targetId: row.id,
    personId: row.person_id,
    personIds: people,
    personSlug: row.slug,
    entityId: null,
    committeeFecId: null,
    cycle: null,
    exists: true,
    shows,
    allowedHosts: allowedHostsFor('executive_action', {
      ...NO_HOST_FACTS,
      itemHosts: hostsOf([row.source_url, row.document_url]),
    }),
    clockPersonIds: people,
    // An executive act has no item link: it is reported by its target alone.
    itemUrl: null,
  };
}

async function resolveTopicLine(
  tx: Db | Tx,
  ctx: RecordContext,
  targetKey: string,
): Promise<ResolvedTarget> {
  const parts = parseTopicLineKey(targetKey);
  if (parts === null) {
    return recordMissing('topic_line', targetKey);
  }
  // index: people_source_key_key, issues_pkey
  const [row] = await tx.execute<{ id: string; slug: string; issue_found: boolean }>(
    sql`select p.id, p.slug,
               exists (select 1 from issues i where i.id = ${parts.issueId}) as issue_found
        from people p
        where p.source_key = ${parts.personKey}`,
    'objects',
  );
  if (row === undefined || !row.issue_found) {
    return recordMissing('topic_line', targetKey);
  }
  const section = await sectionOf(tx, ctx, row.id);
  // The lines' money scope: federal, the person's state scope, or none (no line, nothing shows).
  const recordScope = section === undefined ? null : ownScopeOf(section);
  const moneyScope =
    recordScope === null ? null : await topicLineMoneyScope(tx, ctx, { id: row.id, recordScope });
  const shows = moneyScope !== null && topicLinesShown(ctx, recordScope, moneyScope);
  const stateMoneyHosts =
    moneyScope === null || moneyScope === FEDERAL
      ? []
      : ((await moneyScopeRow(tx, moneyScope))?.officialHosts ?? []);
  return {
    ...NO_RECORD_FIELDS,
    targetType: 'topic_line',
    targetKey,
    targetId: null,
    personId: row.id,
    personIds: [row.id],
    personSlug: row.slug,
    entityId: null,
    committeeFecId: null,
    cycle: null,
    exists: true,
    shows,
    allowedHosts: allowedHostsFor('topic_line', { ...NO_HOST_FACTS, stateMoneyHosts }),
    clockPersonIds: [row.id],
    itemUrl: recordLink({
      targetType: 'topic_line',
      targetKey,
      personSlug: row.slug,
      committeeFecId: null,
      issueId: parts.issueId,
      measureSlug: null,
    }),
    issueId: parts.issueId,
  };
}

async function resolveEntityTopicLink(
  tx: Db | Tx,
  ctx: RecordContext,
  targetKey: string,
): Promise<ResolvedTarget> {
  const parts = parseTopicLinkKey(targetKey);
  if (parts === null) {
    return recordMissing('entity_topic_link', targetKey);
  }
  // index: donor_entities_source_key_key, entity_topic_links_entity_issue_key
  const [row] = await tx.execute<{
    id: string;
    status: string;
    issue_id: string;
    entity_id: string;
    fec_committee_id: string | null;
  }>(
    sql`select t.id, t.status, t.issue_id, e.id as entity_id, e.fec_committee_id
        from donor_entities e
        join entity_topic_links t on t.entity_id = e.id and t.issue_id = ${parts.issueId}
        where e.source_key = ${parts.entityKey}`,
    'objects',
  );
  if (row === undefined) {
    return recordMissing('entity_topic_link', targetKey);
  }
  const target = { targetType: 'entity_topic_link' as const, targetKey };
  // The committee's own quoted pages: its topic links' quotes, then its facts' pages.
  // index: entity_topic_links_entity_issue_key (entity prefix)
  const quotes = await tx.execute<{ quote_url: string }>(
    sql`select quote_url from entity_topic_links
        where entity_id = ${row.entity_id}::uuid and quote_url is not null
        order by source_key`,
    'objects',
  );
  const entityHosts = [
    ...hostsOf(quotes.map((quote) => quote.quote_url)),
    ...(await entityHostsOf(tx, row.entity_id)),
  ];
  const clockPersonIds = await spendingPeopleOfEntity(tx, row.entity_id);
  const shows =
    row.status === 'listed' &&
    topicListsPublished(ctx) &&
    !withdrawn(await activeOverridesFor(tx, [target]), target);
  return {
    ...NO_RECORD_FIELDS,
    ...target,
    targetId: row.id,
    personId: null,
    personIds: [],
    personSlug: null,
    entityId: row.entity_id,
    committeeFecId: row.fec_committee_id,
    cycle: null,
    exists: true,
    shows,
    allowedHosts: allowedHostsFor('entity_topic_link', { ...NO_HOST_FACTS, entityHosts }),
    clockPersonIds,
    itemUrl: recordLink({
      ...target,
      personSlug: null,
      committeeFecId: row.fec_committee_id,
      issueId: row.issue_id,
      measureSlug: null,
    }),
    issueId: row.issue_id,
  };
}

/** A record target by its key; null for a target type that is not a record target. */
export async function resolveRecordTarget(
  tx: Db | Tx,
  ctx: RecordContext,
  target: { targetType: string; targetKey: string },
): Promise<ResolvedTarget | null> {
  if (!isRecordTargetType(target.targetType)) {
    return null;
  }
  switch (target.targetType) {
    case 'member_vote':
      return resolveMemberVote(tx, ctx, target.targetKey);
    case 'measure_label':
      return resolveMeasureLabel(tx, ctx, target.targetKey);
    case 'claim':
      return resolveClaim(tx, ctx, target.targetKey);
    case 'person_quote':
      return resolvePersonQuote(tx, ctx, target.targetKey);
    case 'topic_line':
      return resolveTopicLine(tx, ctx, target.targetKey);
    case 'entity_topic_link':
      return resolveEntityTopicLink(tx, ctx, target.targetKey);
    case 'person_document':
      return resolvePersonDocument(tx, ctx, target.targetKey);
    case 'committee_assignment':
      return resolveCommitteeAssignment(tx, ctx, target.targetKey);
    case 'executive_action':
      return resolveExecutiveAction(tx, ctx, target.targetKey);
  }
}

/** Money types to resolveMoneyTarget, record types to resolveRecordTarget; null for an unknown type. */
export async function resolveTarget(
  tx: Db | Tx,
  ctx: RecordContext,
  target: { targetType: string; targetKey: string },
): Promise<ResolvedTarget | null> {
  return isMoneyTargetType(target.targetType)
    ? resolveMoneyTarget(tx, ctx, target)
    : resolveRecordTarget(tx, ctx, target);
}

/** The key a person-scoped link names once its person key is known; null when it cannot hold it. */
async function personScopedKey(
  tx: Db | Tx,
  ctx: RecordContext,
  parsed: ParsedItemUrl,
  personKey: string,
): Promise<string | null> {
  try {
    if (parsed.targetType === 'funding_none') {
      return parsed.none === null
        ? null
        : fundingNoneKey(personKey, FEDERAL, parsed.none.cycle, parsed.none.line);
    }
    if (parsed.targetType === 'member_vote') {
      if (parsed.rollCallKey === null) {
        return null;
      }
      const vote = { rollCallKey: parsed.rollCallKey, personKey };
      return isLocalItemKey(parsed.rollCallKey) ? localMemberVoteKey(vote) : memberVoteKey(vote);
    }
    if (parsed.targetType === 'topic_line') {
      return parsed.issueId === null ? null : topicLineKey(personKey, parsed.issueId);
    }
    if (parsed.targetType === 'claim') {
      if (parsed.familyId === null || parsed.bodyKey === null) {
        return null;
      }
      const base = { personKey, bodyKey: parsed.bodyKey, familyId: parsed.familyId };
      const votes = claimKey({ ...base, kind: 'votes' });
      const found = await resolveRecordTarget(tx, ctx, { targetType: 'claim', targetKey: votes });
      // The path carries no kind: the votes claim, else the sponsorship claim.
      return found?.exists === true ? votes : claimKey({ ...base, kind: 'sponsorship' });
    }
    // The link carries the whole key: a money row, a finance link, a quote.
    return parsed.targetKey;
  } catch {
    return null; // a person key the target's key cannot hold
  }
}

/**
 * The target an item link names, or null unless the link parses on the public origin and its key
 * belongs to the path's subject: a person-scoped key of that person, a fact or placement of that
 * committee. The link is read as text and never fetched (INV-88).
 */
export async function resolveItemUrl(
  tx: Db | Tx,
  ctx: RecordContext,
  url: string,
  publicOrigin: string,
): Promise<ResolvedTarget | null> {
  const parsed = parseItemUrl(url, publicOrigin);
  if (parsed === null) {
    return null;
  }
  if (parsed.committeeFecId !== null) {
    if (parsed.targetKey === null) {
      return null;
    }
    const resolved = await resolveTarget(tx, ctx, {
      targetType: parsed.targetType,
      targetKey: parsed.targetKey,
    });
    return resolved !== null && resolved.committeeFecId === parsed.committeeFecId ? resolved : null;
  }
  if (parsed.measureSlug !== null) {
    // index: measures_slug_key
    const [measure] = await tx.execute<{ source_key: string }>(
      sql`select source_key from measures where slug = ${parsed.measureSlug}`,
      'objects',
    );
    return measure === undefined
      ? null
      : resolveRecordTarget(tx, ctx, {
          targetType: 'measure_label',
          targetKey: measure.source_key,
        });
  }
  if (parsed.personSlug === null) {
    return null;
  }
  const person = await resolvePerson(tx, parsed.personSlug);
  if (person === null) {
    return null;
  }
  // index: people_pkey
  const [row] = await tx.execute<{ source_key: string }>(
    sql`select source_key from people where id = ${person.id}::uuid`,
    'objects',
  );
  if (row === undefined) {
    return null;
  }
  const targetKey = await personScopedKey(tx, ctx, parsed, row.source_key);
  if (targetKey === null) {
    return null;
  }
  const resolved = await resolveTarget(tx, ctx, { targetType: parsed.targetType, targetKey });
  return resolved !== null && resolved.personIds.includes(person.id) ? resolved : null;
}
