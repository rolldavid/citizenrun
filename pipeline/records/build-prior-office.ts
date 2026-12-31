// The earlier-office record inside `records-build` (PIPE-prior-office; PIPE-records-claims step 8):
// the reviewed links and every body's current holders, each body's links applied to its member
// votes and service before the known-people filter, the former memberships of the scope's
// bodies, and the scope's earlier-office queue. Pure: no clock, environment or network. Nothing
// here logs; the queue holds names only for the review and is never a bundle row.
import type { BMemberVote } from '@citizenrun/shared/kinds';
import type { RecordsBodyEntry, RecordsFiles } from '../lib/data-files-records.ts';
import type { PriorOfficeQueue } from './bundle-rows.ts';
import { byteOrder } from './build-rows.ts';
import { minDate } from './claims.ts';
import type { ServiceWindow } from './claims-members.ts';
import type { PeopleFacts } from './own-words-people.ts';
import {
  applyPriorOfficeLinks,
  linksForBody,
  proposePriorOffice,
  reviewedPriorOffice,
} from './prior-office.ts';
import type { CurrentHolder, FormerMembership, PriorOfficeLink } from './prior-office.ts';

export type EarlierOfficeInputs = {
  readonly links: readonly PriorOfficeLink[];
  readonly current: readonly CurrentHolder[];
};

/** One service window per person: the earliest start and the latest end (open when any is). */
export function serviceWindows(
  rows: readonly { person_key: string; first_day: string; last_day: string | null }[],
): ServiceWindow[] {
  const out = new Map<string, { firstDay: string; lastDay: string | null }>();
  for (const row of rows) {
    const before = out.get(row.person_key);
    if (before === undefined) {
      out.set(row.person_key, { firstDay: row.first_day, lastDay: row.last_day });
      continue;
    }
    out.set(row.person_key, {
      firstDay: row.first_day < before.firstDay ? row.first_day : before.firstDay,
      lastDay:
        before.lastDay === null || row.last_day === null
          ? null
          : row.last_day > before.lastDay
            ? row.last_day
            : before.lastDay,
    });
  }
  return [...out.entries()]
    .sort(([a], [b]) => byteOrder(a, b))
    .map(([personKey, window]) => ({ personKey, ...window }));
}

/** The officeholders of a body: by its office types, in its jurisdiction (local) or its state. */
export function currentOfficesOf(
  people: PeopleFacts,
  body: Pick<RecordsBodyEntry, 'office_type_ids' | 'state' | 'jurisdiction'>,
): ReadonlyMap<string, string> {
  return people.currentOffices({
    officeTypeIds: body.office_type_ids,
    state: body.state,
    jurisdiction: body.jurisdiction,
  });
}

/**
 * The reviewed links of `prior-office.yaml`, and for every body of `bodies.yaml` (every scope)
 * each of its current holders with the start of that service (null when not known).
 */
export function earlierOfficeInputs(
  files: RecordsFiles,
  people: PeopleFacts,
  bodies: readonly RecordsBodyEntry[],
): EarlierOfficeInputs {
  const links = reviewedPriorOffice(files.priorOffice ?? null);
  const current: CurrentHolder[] = [];
  for (const body of [...bodies].sort((a, b) => a.sort - b.sort || byteOrder(a.key, b.key))) {
    for (const [personKey, officeKey] of currentOfficesOf(people, body)) {
      current.push({
        personKey,
        bodyKey: body.key,
        state: body.state,
        since: people.currentSince(personKey, officeKey),
      });
    }
  }
  return { links, current };
}

/** What applying one body's links leaves for the rest of its flow. */
export type BodyLinksApplied = {
  /** Every member vote of the body, re-keyed inside the reviewed windows, known or not. */
  readonly votes: BMemberVote[];
  readonly service: ServiceWindow[];
  /** Person key -> reviewed window in this body, for `buildBodyMembers`' `priorOffice`. */
  readonly windows: ReadonlyMap<string, { readonly from: string; readonly to: string }>;
  readonly counts: {
    readonly links_applied: number;
    readonly person_unknown: number;
    readonly moved: number;
  };
};

/**
 * The body's links applied (PIPE-prior-office "Applying a link") to its member votes and service,
 * before the known-people filter: a moved vote takes the person's own member-vote key.
 */
export function applyBodyLinks(input: {
  readonly bodyKey: string;
  readonly links: readonly PriorOfficeLink[];
  readonly votes: readonly BMemberVote[];
  readonly rollCallDates: ReadonlyMap<string, string>;
  readonly service: readonly ServiceWindow[];
  readonly known: ReadonlySet<string>;
}): BodyLinksApplied {
  const links = linksForBody(input.links, input.bodyKey);
  const applied = applyPriorOfficeLinks({
    bodyKey: input.bodyKey,
    links,
    votes: input.votes,
    rollCallDates: input.rollCallDates,
    service: input.service,
    known: input.known,
  });
  return {
    votes: applied.votes.map((vote) => ({
      source_key: `${vote.roll_call_key}|${vote.person_key}`,
      roll_call_key: vote.roll_call_key,
      person_key: vote.person_key,
      option: vote.option,
    })),
    service: applied.service,
    windows: applied.windows,
    counts: {
      links_applied: links.length - applied.counts.person_unknown,
      person_unknown: applied.counts.person_unknown,
      moved: applied.counts.moved,
    },
  };
}

/** Verified external legislative person ID prefixes eligible for automatic past-membership links. */
const VERIFIED_PRIOR_ID = /^(bioguide|openstates):/;
const OCD_PERSON_ID = /^ocd-person\/[0-9a-f-]{36}$/;
const BIOGUIDE_ID = /^[A-Z]\d{6}$/;
const WIKIDATA_QID = /^Q\d+$/;

/** True when a person key carries a verified Bioguide or Open States external identifier. */
export function isVerifiedPriorId(personKey: string): boolean {
  return VERIFIED_PRIOR_ID.test(personKey);
}

/** One verified 1-to-1 cross-identifier bridge between an Open States person and a Congress member. */
export type VerifiedCrossId = {
  readonly openstatesKey: string;
  readonly bioguideKey: string;
  readonly basis: 'openstates_bioguide' | 'congress_openstates' | 'wikidata_qid';
};

export type OpenStatesCrossIdRecord = {
  readonly id: string;
  readonly bioguideId?: string;
  readonly wikidataQid?: string;
};

export type CongressCrossIdRecord = {
  readonly bioguide: string;
  readonly wikidata?: string;
  readonly openstatesId?: string;
};

/**
 * Builds strict 1-to-1 verified cross-identifier bridges between `openstates:ocd-person/...` and
 * `bioguide:...` from authoritative external identifiers only (never fuzzy name matching):
 * 1. Direct `bioguide` / `openstates` cross-IDs declared on official Open States or Congress files.
 * 2. Verified 1-to-1 Wikidata Q-ID matches present on both datasets.
 * Any ambiguity (multiple IDs claiming the same target or same Wikidata Q-ID) excludes all
 * colliding entries.
 */
export function buildVerifiedCrossIds(input: {
  readonly openstates: readonly OpenStatesCrossIdRecord[];
  readonly congress: readonly CongressCrossIdRecord[];
}): VerifiedCrossId[] {
  const directPairs = new Map<
    string,
    {
      openstatesKey: string;
      bioguideKey: string;
      basis: 'openstates_bioguide' | 'congress_openstates';
    }
  >();
  const osToBioguide = new Map<string, Set<string>>();
  const bioguideToOs = new Map<string, Set<string>>();

  const addDirect = (
    openstatesKey: string,
    bioguideKey: string,
    basis: 'openstates_bioguide' | 'congress_openstates',
  ): void => {
    const pairKey = `${openstatesKey}\n${bioguideKey}`;
    if (!directPairs.has(pairKey)) {
      directPairs.set(pairKey, { openstatesKey, bioguideKey, basis });
    }
    const bs = osToBioguide.get(openstatesKey) ?? new Set<string>();
    bs.add(bioguideKey);
    osToBioguide.set(openstatesKey, bs);
    const os = bioguideToOs.get(bioguideKey) ?? new Set<string>();
    os.add(openstatesKey);
    bioguideToOs.set(bioguideKey, os);
  };

  const osByQid = new Map<string, Set<string>>();
  for (const row of input.openstates) {
    if (!OCD_PERSON_ID.test(row.id)) continue;
    const osKey = `openstates:${row.id}`;
    if (row.bioguideId !== undefined && BIOGUIDE_ID.test(row.bioguideId)) {
      addDirect(osKey, `bioguide:${row.bioguideId}`, 'openstates_bioguide');
    }
    if (row.wikidataQid !== undefined && WIKIDATA_QID.test(row.wikidataQid)) {
      const set = osByQid.get(row.wikidataQid) ?? new Set<string>();
      set.add(osKey);
      osByQid.set(row.wikidataQid, set);
    }
  }

  const bioByQid = new Map<string, Set<string>>();
  for (const row of input.congress) {
    if (!BIOGUIDE_ID.test(row.bioguide)) continue;
    const bioKey = `bioguide:${row.bioguide}`;
    if (row.openstatesId !== undefined) {
      const raw = row.openstatesId.startsWith('openstates:')
        ? row.openstatesId.slice('openstates:'.length)
        : row.openstatesId;
      if (OCD_PERSON_ID.test(raw)) {
        addDirect(`openstates:${raw}`, bioKey, 'congress_openstates');
      }
    }
    if (row.wikidata !== undefined && WIKIDATA_QID.test(row.wikidata)) {
      const set = bioByQid.get(row.wikidata) ?? new Set<string>();
      set.add(bioKey);
      bioByQid.set(row.wikidata, set);
    }
  }

  const out: VerifiedCrossId[] = [];
  const claimedOs = new Set<string>();
  const claimedBio = new Set<string>();
  for (const pair of directPairs.values()) {
    const osSet = osToBioguide.get(pair.openstatesKey);
    const bioSet = bioguideToOs.get(pair.bioguideKey);
    // Mark keys seen in direct declarations as claimed even on conflict so Wikidata never overrides a conflict.
    claimedOs.add(pair.openstatesKey);
    claimedBio.add(pair.bioguideKey);
    if (osSet?.size === 1 && bioSet?.size === 1) {
      out.push(pair);
    }
  }

  // Tier 2: verified 1-to-1 Wikidata Q-ID join for pairs not already claimed in Tier 1.
  const qidPairs: VerifiedCrossId[] = [];
  const qidOsCounts = new Map<string, number>();
  const qidBioCounts = new Map<string, number>();
  for (const [qid, osKeys] of osByQid) {
    if (osKeys.size !== 1) continue;
    const bioKeys = bioByQid.get(qid);
    if (bioKeys === undefined || bioKeys.size !== 1) continue;
    const [openstatesKey] = osKeys;
    const [bioguideKey] = bioKeys;
    if (openstatesKey === undefined || bioguideKey === undefined) continue;
    if (claimedOs.has(openstatesKey) || claimedBio.has(bioguideKey)) continue;
    qidPairs.push({ openstatesKey, bioguideKey, basis: 'wikidata_qid' });
    qidOsCounts.set(openstatesKey, (qidOsCounts.get(openstatesKey) ?? 0) + 1);
    qidBioCounts.set(bioguideKey, (qidBioCounts.get(bioguideKey) ?? 0) + 1);
  }
  for (const pair of qidPairs) {
    if (qidOsCounts.get(pair.openstatesKey) === 1 && qidBioCounts.get(pair.bioguideKey) === 1) {
      out.push(pair);
    }
  }

  return out.sort(
    (a, b) =>
      byteOrder(a.bioguideKey, b.bioguideKey) || byteOrder(a.openstatesKey, b.openstatesKey),
  );
}

/**
 * Automatic verified cross-ID earlier-office links for one body (e.g. a state legislator under
 * `openstates:ocd-person/...` who moved to the U.S. House/Senate under `bioguide:...`, or vice
 * versa). Only verified 1-to-1 external cross-IDs with non-overlapping service dates qualify;
 * reviewed entries in `data/records/prior-office.yaml` always take precedence.
 */
export function verifiedCrossIdPriorOfficeLinks(input: {
  readonly bodyKey: string;
  readonly crossIds: readonly VerifiedCrossId[];
  readonly votes: readonly { readonly roll_call_key: string; readonly person_key: string }[];
  readonly rollCallDates: ReadonlyMap<string, string>;
  readonly service: readonly ServiceWindow[];
  readonly known: ReadonlySet<string>;
  readonly currentInBody: ReadonlyMap<string, string>;
  readonly currentHolders: readonly CurrentHolder[];
  readonly reviewed: readonly PriorOfficeLink[];
}): PriorOfficeLink[] {
  if (input.crossIds.length === 0 || input.votes.length === 0) {
    return [];
  }
  const voteSpans = new Map<string, { first: string; last: string }>();
  for (const vote of input.votes) {
    const date = input.rollCallDates.get(vote.roll_call_key);
    if (date === undefined) continue;
    const span = voteSpans.get(vote.person_key);
    if (span === undefined) {
      voteSpans.set(vote.person_key, { first: date, last: date });
    } else {
      if (date < span.first) span.first = date;
      if (date > span.last) span.last = date;
    }
  }
  const serviceOf = new Map(input.service.map((row) => [row.personKey, row]));
  const reviewedPairs = new Set(
    input.reviewed
      .filter((link) => link.body === input.bodyKey)
      .map((link) => `${link.person}\n${link.body}`),
  );
  const otherBodySince = new Map<string, string>();
  for (const holder of input.currentHolders) {
    if (holder.bodyKey === input.bodyKey || holder.since === null) continue;
    const prev = otherBodySince.get(holder.personKey);
    if (prev === undefined || holder.since < prev) {
      otherBodySince.set(holder.personKey, holder.since);
    }
  }

  const out = new Map<string, PriorOfficeLink>();
  const tryDirection = (earlierPerson: string, person: string): void => {
    if (earlierPerson === person) return;
    if (!input.known.has(person)) return;
    if (input.currentInBody.has(person) || input.currentInBody.has(earlierPerson)) return;
    if (reviewedPairs.has(`${person}\n${input.bodyKey}`)) return;
    const span = voteSpans.get(earlierPerson);
    if (span === undefined) return;
    const currentSince = otherBodySince.get(person) ?? null;
    if (currentSince !== null && span.last > currentSince) {
      return; // actual votes cast after the new office began: overlapping service
    }
    const svc = serviceOf.get(earlierPerson);
    let from = svc?.firstDay ?? span.first;
    const rawTo = svc?.lastDay ?? span.last;
    let to = currentSince === null ? rawTo : minDate(rawTo, currentSince);
    if (currentSince !== null && from > currentSince) {
      return;
    }
    if (to < from) {
      from = span.first;
      to = currentSince === null ? span.last : minDate(span.last, currentSince);
      if (to < from) return;
    }
    const key = `${person}\n${earlierPerson}`;
    if (!out.has(key)) {
      out.set(key, {
        person,
        earlierPerson,
        body: input.bodyKey,
        from,
        to,
        reviewedOn: to,
      });
    }
  };

  for (const pair of input.crossIds) {
    tryDirection(pair.openstatesKey, pair.bioguideKey);
    tryDirection(pair.bioguideKey, pair.openstatesKey);
  }

  return [...out.values()].sort(
    (a, b) =>
      byteOrder(a.person, b.person) ||
      byteOrder(a.earlierPerson, b.earlierPerson) ||
      byteOrder(a.from, b.from),
  );
}

/**
 * Automatic earlier-office windows for known people whose verified Bioguide or Open States ID
 * matches votes in a covered legislative body where they are not currently seated.
 * Reviewed links from `data/records/prior-office.yaml` always take precedence; name-matched or
 * unverified person keys continue to require explicit review in `data/records/prior-office.yaml`.
 */
export function verifiedPriorOfficeWindows(input: {
  readonly known: ReadonlySet<string>;
  readonly current: ReadonlyMap<string, string>;
  readonly votes: readonly { readonly roll_call_key: string; readonly person_key: string }[];
  readonly rollCallDates: ReadonlyMap<string, string>;
  readonly service: readonly ServiceWindow[];
  readonly pastTerms?: ReadonlyMap<string, { readonly from: string | null; readonly to: string }>;
  readonly reviewed: ReadonlyMap<string, { readonly from: string; readonly to: string }>;
}): Map<string, { readonly from: string; readonly to: string }> {
  const out = new Map<string, { readonly from: string; readonly to: string }>(input.reviewed);
  const voteSpans = new Map<string, { first: string; last: string }>();
  for (const vote of input.votes) {
    const date = input.rollCallDates.get(vote.roll_call_key);
    if (date === undefined) continue;
    const span = voteSpans.get(vote.person_key);
    if (span === undefined) {
      voteSpans.set(vote.person_key, { first: date, last: date });
    } else {
      if (date < span.first) span.first = date;
      if (date > span.last) span.last = date;
    }
  }
  const serviceOf = new Map(input.service.map((row) => [row.personKey, row]));
  for (const [personKey, span] of voteSpans) {
    if (
      !input.known.has(personKey) ||
      !isVerifiedPriorId(personKey) ||
      input.current.has(personKey) ||
      out.has(personKey)
    ) {
      continue;
    }
    const svc = serviceOf.get(personKey);
    const term = input.pastTerms?.get(personKey);
    const from = svc?.firstDay ?? term?.from ?? span.first;
    const to = svc?.lastDay ?? term?.to ?? span.last;
    out.set(personKey, to < from ? { from: span.first, to: span.last } : { from, to });
  }
  return out;
}

/**
 * The former memberships of one body: every service row whose person is not current in the body,
 * any key, known or not (taken before the known-people filter), ending on the row's last day or,
 * when it has none, on the date of the person's last roll call with a row. A row with neither
 * has no end to propose from and is left out.
 */
export function formerMemberships(input: {
  readonly body: RecordsBodyEntry;
  readonly service: readonly ServiceWindow[];
  readonly current: ReadonlyMap<string, string>;
  readonly votes: readonly { readonly roll_call_key: string; readonly person_key: string }[];
  readonly rollCallDates: ReadonlyMap<string, string>;
}): FormerMembership[] {
  const lastVote = new Map<string, string>();
  for (const vote of input.votes) {
    const date = input.rollCallDates.get(vote.roll_call_key);
    if (date === undefined) continue;
    const had = lastVote.get(vote.person_key);
    if (had === undefined || date > had) lastVote.set(vote.person_key, date);
  }
  const out: FormerMembership[] = [];
  for (const row of input.service) {
    if (input.current.has(row.personKey)) continue;
    const lastDay = row.lastDay ?? lastVote.get(row.personKey) ?? null;
    if (lastDay === null) continue;
    out.push({
      personKey: row.personKey,
      bodyKey: input.body.key,
      state: input.body.state,
      firstDay: row.firstDay,
      lastDay,
    });
  }
  return out.sort((a, b) => byteOrder(a.bodyKey, b.bodyKey) || byteOrder(a.personKey, b.personKey));
}

/** The scope's earlier-office queue: `proposePriorOffice` over the scope's former memberships. */
export function earlierOfficeQueue(
  scope: string,
  inputs: EarlierOfficeInputs,
  former: readonly FormerMembership[],
  people: PeopleFacts,
): PriorOfficeQueue {
  return proposePriorOffice({
    scope,
    current: inputs.current,
    former,
    nameOf: (personKey) => people.nameOf(personKey),
    reviewed: inputs.links,
  });
}
