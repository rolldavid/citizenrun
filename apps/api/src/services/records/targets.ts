import type { Db, Tx } from '@citizenrun/db';
import { activeOverridesFor } from '@citizenrun/db/records';
import type { ActiveOverrideRow, TargetRef } from '@citizenrun/db/records';
import { MONEY_TARGET_TYPES } from '@citizenrun/shared';
import type { MoneyTargetType } from '@citizenrun/shared';
import {
  parseEntityKey,
  parseEntityLinkKey,
  parseFinanceLinkKey,
  parseMoneyRowKey,
} from '@citizenrun/shared/funding';
import {
  allowedHostsFor,
  fundingNoneKey,
  fundingShown,
  itemUrl,
  parseFundingNoneKey,
  parseItemUrl,
} from '@citizenrun/shared/record';
import type { HostPattern, RecordContext } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { resolvePerson } from '../people/resolve-person.ts';
import { spendingPeopleOfEntity } from './clock-elections.ts';

// The one resolver of a money dispute target, shared by the report route, the /support form, the
// admin routes and the change log (PC12C-14, PC12C-55). Holds never hide an item here, so a
// second report can join one; only a withdraw or set_platform override removes it.

export type ResolvedMoneyTarget = {
  targetType: MoneyTargetType;
  targetKey: string;
  /** The row's uuid; null for funding_none. */
  targetId: string | null;
  /** Set when exactly one person is concerned. */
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
  /** Funding shows, the row exists and a page can carry it. */
  shows: boolean;
  allowedHosts: HostPattern[];
  /** Whose elections set the dispute clock. */
  clockPersonIds: string[];
  /** The item's link; null when exists is false or the page it sits on is not known. */
  itemUrl: string | null;
};

const FEDERAL = 'federal';
const NO_HOST_FACTS = { bodyHosts: [], stateMoneyHosts: [], personSiteHosts: [], entityHosts: [] };
const MONEY_TARGET_SET: ReadonlySet<string> = new Set(MONEY_TARGET_TYPES);

function isMoneyTargetType(value: string): value is MoneyTargetType {
  return MONEY_TARGET_SET.has(value);
}

/** What every target type resolves to when its key names no stored row. */
function missing(targetType: MoneyTargetType, targetKey: string): ResolvedMoneyTarget {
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

async function resolveMoneyRow(
  tx: Db | Tx,
  shown: boolean,
  targetKey: string,
): Promise<ResolvedMoneyTarget> {
  if (parseMoneyRowKey(targetKey) === null) {
    return missing('money_row', targetKey);
  }
  // index: money_receipts_source_key_key, donor_entities_pkey
  const [row] = await tx.execute<{
    id: string;
    scope: string;
    cycle: number;
    recipient_committee_id: string | null;
    candidate_id: string | null;
    entity_id: string;
    entity_key: string;
    fec_committee_id: string | null;
  }>(
    sql`select r.id, r.scope, r.cycle, r.recipient_committee_id, r.candidate_id, r.entity_id,
               e.source_key as entity_key, e.fec_committee_id
        from money_receipts r
        join donor_entities e on e.id = r.entity_id
        where r.source_key = ${targetKey}`,
    'objects',
  );
  if (row === undefined) {
    return missing('money_row', targetKey);
  }
  // A receipt reaches people only through the links of its own cycle and scope: a contribution
  // by its recipient committee, a spending row by its candidate (D-582 item 1).
  // index: finance_filer_links_committee, finance_filer_links_candidate, people_pkey
  const links = await tx.execute<PersonLinkRow>(
    sql`select l.source_key as link_key, p.id as person_id, p.source_key as person_key, p.slug
        from finance_filer_links l
        join people p on p.id = l.person_id
        where l.scope = ${row.scope} and l.cycle = ${row.cycle}
          and ((${row.recipient_committee_id}::text is not null
                and l.fec_committee_id = ${row.recipient_committee_id}::text)
            or (${row.candidate_id}::text is not null and l.filer_kind = 'fec_candidate'
                and l.fec_candidate_id = ${row.candidate_id}::text))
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
      personIds.length > 0 &&
      !withdrawn(overrides, target) &&
      !platformSet &&
      !everyLinkWithdrawn,
    allowedHosts: allowedHostsFor('money_row', NO_HOST_FACTS),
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
): Promise<ResolvedMoneyTarget> {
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
): Promise<ResolvedMoneyTarget> {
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
): Promise<ResolvedMoneyTarget> {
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
  shown: boolean,
  targetKey: string,
): Promise<ResolvedMoneyTarget> {
  if (parseFinanceLinkKey(targetKey) === null) {
    return missing('finance_link', targetKey);
  }
  // index: finance_filer_links_source_key_key, people_pkey
  const [row] = await tx.execute<{ id: string; cycle: number; person_id: string; slug: string }>(
    sql`select l.id, l.cycle, p.id as person_id, p.slug
        from finance_filer_links l
        join people p on p.id = l.person_id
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
    shows: shown && !withdrawn(overrides, target),
    allowedHosts: allowedHostsFor('finance_link', NO_HOST_FACTS),
    clockPersonIds: [row.person_id],
    itemUrl: linkOf(target, row.slug, null),
  };
}

async function resolveFundingNone(
  tx: Db | Tx,
  shown: boolean,
  targetKey: string,
): Promise<ResolvedMoneyTarget> {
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

/** A money target by its key; null for a target type that is not a money target (the caller answers 404). */
export async function resolveMoneyTarget(
  tx: Db | Tx,
  ctx: RecordContext,
  target: { targetType: string; targetKey: string },
): Promise<ResolvedMoneyTarget | null> {
  if (!isMoneyTargetType(target.targetType)) {
    return null;
  }
  const shown = fundingShown(ctx, FEDERAL);
  switch (target.targetType) {
    case 'money_row':
      return resolveMoneyRow(tx, shown, target.targetKey);
    case 'entity_link':
      return resolveEntityLink(tx, shown, target.targetKey);
    case 'entity_platform':
      return resolveEntityPlatform(tx, shown, target.targetKey);
    case 'finance_link':
      return resolveFinanceLink(tx, shown, target.targetKey);
    case 'funding_none':
      return resolveFundingNone(tx, shown, target.targetKey);
  }
}

/**
 * The money target an item link names, or null unless the link parses on the public origin and
 * its key belongs to the path's subject: a row or link of that person, a fact of that committee.
 * The link is read as text and never fetched.
 */
export async function resolveItemUrl(
  tx: Db | Tx,
  ctx: RecordContext,
  url: string,
  publicOrigin: string,
): Promise<ResolvedMoneyTarget | null> {
  const parsed = parseItemUrl(url, publicOrigin);
  // A record link is not a money target: the money kind answers it as an unknown link.
  if (parsed === null || !isMoneyTargetType(parsed.targetType)) {
    return null;
  }
  if (parsed.committeeFecId !== null) {
    if (parsed.targetKey === null) {
      return null;
    }
    const resolved = await resolveMoneyTarget(tx, ctx, {
      targetType: parsed.targetType,
      targetKey: parsed.targetKey,
    });
    return resolved !== null && resolved.committeeFecId === parsed.committeeFecId ? resolved : null;
  }
  if (parsed.personSlug === null) {
    return null;
  }
  const person = await resolvePerson(tx, parsed.personSlug);
  if (person === null) {
    return null;
  }
  let targetKey = parsed.targetKey;
  if (parsed.none !== null) {
    // index: people_pkey
    const [row] = await tx.execute<{ source_key: string }>(
      sql`select source_key from people where id = ${person.id}::uuid`,
      'objects',
    );
    if (row === undefined) {
      return null;
    }
    try {
      targetKey = fundingNoneKey(row.source_key, FEDERAL, parsed.none.cycle, parsed.none.line);
    } catch {
      return null; // a person key no "none" key can hold
    }
  }
  if (targetKey === null) {
    return null;
  }
  const resolved = await resolveMoneyTarget(tx, ctx, {
    targetType: parsed.targetType,
    targetKey,
  });
  return resolved !== null && resolved.personIds.includes(person.id) ? resolved : null;
}
