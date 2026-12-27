import type { Db, Tx } from '@citizenrun/db';
import { moneyShareKey, parseMoneyShareKey } from '@citizenrun/shared';
import type {
  OfficeSummary,
  ResultView,
  SharedThing,
  SharePerson,
  SharePreview,
  ShareSource,
  ShareStatement,
  ShareType,
} from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { loadOfficeSummaries, loadResultViews } from '../civic/loaders.ts';
import type { CivicReadContext } from '../civic/loaders.ts';
import { primaryDecidesSql } from '../feed/sources/stage-result.ts';
import { periodKeyOf } from '../funding/disputed.ts';
import { shareMoneyFacts } from '../funding/share-facts.ts';
import type { ShareMoneyFact } from '../funding/share-facts.ts';
import { listedResultsSql } from '../offices/listed-results.ts';
import { shareVoteFacts } from '../records/share-facts.ts';
import type { RecordContextReader } from '../records/context.ts';
import type { ShareVoteFact } from '../records/share-facts.ts';
import { loadSharePeople } from './share-people.ts';
import type { SharedPerson } from './share-people.ts';
import { shareSourceOf } from './share-source.ts';
import {
  filingAhead,
  moneyStatement,
  officeStatement,
  personStatement,
  resultDigest,
  resultStatement,
  sameFact,
  shareDigest,
  voteDigest,
  voteStatement,
} from './share-statement.ts';

// What shares are about, read live (D-1160): the one builder of `SharedThing`, for a card about to be
// shared and for every share on a page. A fixed number of statements for any number of shares. The
// person's own page rules apply, never who shared it or who reads it: a block between two accounts
// takes no part of the public record away.

/** What a share names, as stored or as asked for. */
export type ShareRef = {
  /** The caller's own handle of the share: a post's id. */
  id: string;
  type: ShareType;
  key: string;
  /** The person it was shared about; null while only the key is known. */
  personId: string | null;
  /** The digest stored with the share; null for a card about to be shared. */
  digest: string | null;
};

export type SharedRead = {
  thing: SharedThing;
  /** Why it cannot be shared now; null when it can be, and when it is `gone`. */
  refusal: SharePreview['refusal'];
  personId: string | null;
  officeId: string | null;
  /** The digest of the fact as it is now; null unless it shows. */
  digest: string | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function gone(ref: ShareRef): SharedRead {
  return {
    thing: {
      type: ref.type,
      key: ref.key,
      state: 'gone',
      href: null,
      subject: null,
      statement: null,
      details: null,
      source: null,
    },
    refusal: null,
    personId: null,
    officeId: null,
    digest: null,
  };
}

const HELD = { state: 'under_review', statement: null, details: null, source: null } as const;

/** `changed` for a vote or a result that is no longer the fact stored; `ok` for anything else. */
function stateOf(ref: ShareRef, digest: string): 'ok' | 'changed' {
  return ref.digest === null || sameFact(ref.digest, digest) ? 'ok' : 'changed';
}

/** A result with the office it is of, while the office's page lists it; `ofPrimary` when it only chose who runs. */
type ListedResult = { view: ResultView; officeId: string; ofPrimary: boolean };

async function loadListedResults(
  tx: Db | Tx,
  ids: readonly string[],
): Promise<Map<string, ListedResult>> {
  const asked = [...new Set(ids)].filter((id) => UUID.test(id));
  if (asked.length === 0) {
    return new Map();
  }
  // index: results_pkey, results_contest_key, offices_pkey, districts_pkey
  const rows = await tx.execute<{ id: string; officeId: string; ofPrimary: boolean }>(
    sql`select r.id, r.office_id as "officeId",
               r.kind in ('primary', 'primary_runoff')
                 and (${primaryDecidesSql('r', 'o', 'd')}) is not true as "ofPrimary"
        from results r
        join offices o on o.id = r.office_id
        join districts d on d.id = o.district_id
        where r.id = any(${sql.param(asked)}::uuid[])
          and exists (select 1 from (${listedResultsSql(sql`r.office_id`)}) listed
                      where listed.id = r.id)`,
    'objects',
  );
  const views = await loadResultViews(tx, { ids: rows.map((row) => row.id) });
  return new Map(
    rows.flatMap((row): [string, ListedResult][] => {
      const view = views.get(row.id);
      return view === undefined ? [] : [[row.id, { ...row, view }]];
    }),
  );
}

type Facts = {
  votes: ReadonlyMap<string, ShareVoteFact>;
  money: ReadonlyMap<string, ShareMoneyFact>;
  people: ReadonlyMap<string, SharedPerson>;
  results: ReadonlyMap<string, ListedResult>;
  offices: ReadonlyMap<string, OfficeSummary>;
};

const subjectOf = (person: SharePerson): SharedThing['subject'] => ({
  name: person.name,
  place: person.office?.place ?? null,
});

const officeSubject = (office: OfficeSummary): SharedThing['subject'] => ({
  name: office.title,
  place: office.jurisdiction.name,
});

function officeRead(ref: ShareRef, facts: Facts): SharedRead {
  const office = facts.offices.get(ref.key);
  if (office === undefined) {
    return gone(ref);
  }
  const statement = officeStatement(office);
  const proof = filingAhead(office) === null ? null : (office.fieldMeta.filingDeadline ?? null);
  return {
    thing: {
      type: 'office',
      key: office.id,
      state: 'ok',
      href: `/office/${office.slug}`,
      subject: officeSubject(office),
      statement,
      details: { office },
      source: shareSourceOf(proof),
    },
    refusal: outOfUse(office) ? 'not_shareable' : null,
    personId: null,
    officeId: office.id,
    digest: shareDigest(statement),
  };
}

/** An office that is not in the current edition, or whose government has ended. */
function outOfUse(office: OfficeSummary): boolean {
  return office.retiredAt !== null || office.endedOn !== null;
}

function personRead(ref: ShareRef, facts: Facts): SharedRead {
  const found = facts.people.get(ref.personId ?? ref.key);
  if (found === undefined) {
    return gone(ref);
  }
  const { person, source, retired } = found;
  const statement = personStatement(person);
  return {
    thing: {
      type: 'person',
      key: person.id,
      state: 'ok',
      href: `/c/${person.slug}`,
      subject: subjectOf(person),
      statement,
      details: { person },
      source,
    },
    refusal: retired ? 'not_shareable' : null,
    personId: person.id,
    officeId: null,
    digest: shareDigest(statement),
  };
}

function voteRead(ref: ShareRef, facts: Facts): SharedRead {
  const fact = facts.votes.get(ref.key);
  if (fact === undefined) {
    return gone(ref);
  }
  if (fact.state === 'not_recorded') {
    return { ...gone(ref), refusal: 'not_recorded' };
  }
  const found = facts.people.get(fact.personId);
  if (found === undefined) {
    return gone(ref);
  }
  const { person, retired } = found;
  const head = {
    type: 'vote',
    key: fact.key,
    href: fact.href,
    subject: subjectOf(person),
  } as const;
  const about = { personId: person.id, officeId: null };
  if (fact.state === 'under_review') {
    return { thing: { ...head, ...HELD }, refusal: 'under_review', ...about, digest: null };
  }
  const statement = voteStatement(person.name, fact);
  const digest = voteDigest(fact);
  return {
    thing: {
      ...head,
      state: stateOf(ref, digest),
      statement,
      details: {
        person,
        vote: {
          option: fact.option,
          date: fact.date,
          body: fact.body,
          measure: {
            slug: fact.measure.slug,
            identifier: fact.measure.identifier,
            title: fact.measure.title,
          },
          issueId: fact.issueId,
          motion: fact.motion,
          yesMeant: fact.yesMeant,
          result: fact.result,
        },
      },
      source: shareSourceOf({
        sourceUrl: fact.sourceUrl,
        checkedAt: fact.checkedAt.toISOString(),
      }),
    },
    refusal: retired ? 'not_shareable' : null,
    ...about,
    digest,
  };
}

function moneyRead(ref: ShareRef, facts: Facts): SharedRead {
  const period = parseMoneyShareKey(ref.key);
  const fact = period === null ? undefined : facts.money.get(periodKeyOf(period));
  const found = fact === undefined ? undefined : facts.people.get(fact.personId);
  if (period === null || fact === undefined || found === undefined) {
    return gone(ref);
  }
  const { person, retired } = found;
  if (fact.state === 'no_day') {
    return { ...gone(ref), refusal: 'not_shareable' };
  }
  const page = `/c/${fact.personSlug}/funding`;
  const head = {
    type: 'money',
    key: moneyShareKey({ ...period, personId: person.id }),
    // The page opens on the federal periods first, and only they are found by their cycle.
    href: period.scope === 'federal' ? `${page}?cycle=${String(period.cycle)}` : page,
    subject: subjectOf(person),
  } as const;
  const about = { personId: person.id, officeId: null };
  if (fact.state === 'under_review') {
    return { thing: { ...head, ...HELD }, refusal: 'under_review', ...about, digest: null };
  }
  const statement = moneyStatement(person.name, fact);
  return {
    thing: {
      ...head,
      state: 'ok',
      statement,
      details: {
        person,
        money: {
          scope: fact.scope,
          level: fact.level,
          scopeName: fact.scopeName,
          campaign: fact.campaign,
          cycle: fact.cycle,
          from: fact.from,
          through: fact.through,
          raisedCents: fact.raisedCents,
          smallDonorShareBp: fact.smallDonorShareBp,
        },
      },
      source: shareSourceOf({
        sourceUrl: fact.sourceUrl,
        checkedAt: fact.checkedAt.toISOString(),
      }),
    },
    refusal: retired ? 'not_shareable' : null,
    ...about,
    digest: shareDigest(statement),
  };
}

function resultRead(ref: ShareRef, facts: Facts): SharedRead {
  const listed = facts.results.get(ref.key);
  const office = listed === undefined ? undefined : facts.offices.get(listed.officeId);
  if (listed === undefined || office === undefined) {
    return gone(ref);
  }
  if (listed.ofPrimary) {
    // Its card would say that the winner of a primary won the office.
    return { ...gone(ref), refusal: 'not_shareable' };
  }
  const result = listed.view;
  const statement: ShareStatement = resultStatement(office, result);
  const digest = resultDigest(result);
  const source: ShareSource | null = shareSourceOf(result);
  return {
    thing: {
      type: 'result',
      key: result.id,
      state: stateOf(ref, digest),
      href: `/office/${office.slug}`,
      subject: officeSubject(office),
      statement,
      details: { office, result },
      source,
    },
    refusal: outOfUse(office) ? 'not_shareable' : null,
    personId: null,
    officeId: office.id,
    digest,
  };
}

function readOne(ref: ShareRef, facts: Facts): SharedRead {
  switch (ref.type) {
    case 'office':
      return officeRead(ref, facts);
    case 'person':
      return personRead(ref, facts);
    case 'vote':
      return voteRead(ref, facts);
    case 'money':
      return moneyRead(ref, facts);
    case 'result':
      return resultRead(ref, facts);
  }
}

/**
 * What each share is about now, by the share's id; every share has an entry, `gone` where its thing
 * is no longer in the record we hold. Offices are read for the viewer, whose own follow and bookmark
 * they carry; everything else is the same for everyone.
 */
export async function loadShared(
  tx: Db | Tx,
  input: {
    refs: readonly ShareRef[];
    viewerId: string | null;
    now: Date;
    ctx: CivicReadContext;
    /** Asked only where a vote or a figure is among the shares. */
    record: RecordContextReader;
  },
): Promise<Map<string, SharedRead>> {
  const { refs, viewerId, now, ctx } = input;
  const of = (type: ShareType): ShareRef[] => refs.filter((ref) => ref.type === type);
  if (refs.length === 0) {
    return new Map();
  }
  const voteRefs = of('vote');
  const periods = of('money').flatMap((ref) => parseMoneyShareKey(ref.key) ?? []);
  const record = voteRefs.length === 0 && periods.length === 0 ? null : await input.record(tx);
  const votes: Facts['votes'] =
    record === null ? new Map() : await shareVoteFacts(tx, record, voteRefs);
  const money: Facts['money'] =
    record === null ? new Map() : await shareMoneyFacts(tx, record, periods);
  const personIds = [
    ...of('person')
      .map((ref) => ref.personId ?? ref.key)
      .filter((id) => UUID.test(id)),
    ...[...votes.values()].flatMap((fact) => ('personId' in fact ? [fact.personId] : [])),
    ...[...money.values()].map((fact) => fact.personId),
  ];
  const people = await loadSharePeople(tx, { ids: [...new Set(personIds)], now, ctx });
  const results = await loadListedResults(
    tx,
    of('result').map((ref) => ref.key),
  );
  const officeIds = [
    ...of('office')
      .map((ref) => ref.key)
      .filter((id) => UUID.test(id)),
    ...[...results.values()].map((result) => result.officeId),
  ];
  const offices =
    officeIds.length === 0
      ? new Map<string, OfficeSummary>()
      : await loadOfficeSummaries(tx, { ids: [...new Set(officeIds)], viewerId, now, ctx });
  const facts: Facts = { votes, money, people, results, offices };
  return new Map(refs.map((ref) => [ref.id, readOne(ref, facts)]));
}
