// The earlier-office record inside `records-build` (PIPE-prior-office; PIPE-records-claims step 8):
// the reviewed links and every body's current holders, each body's links applied to its member
// votes and service before the known-people filter, the former memberships of the scope's
// bodies, and the scope's earlier-office queue. Pure: no clock, environment or network. Nothing
// here logs; the queue holds names only for the review and is never a bundle row.
import type { BMemberVote } from '@citizenrun/shared/kinds';
import type { RecordsBodyEntry, RecordsFiles } from '../lib/data-files-records.ts';
import type { PriorOfficeQueue } from './bundle-rows.ts';
import { byteOrder } from './build-rows.ts';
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

/** True when a person key carries a verified Bioguide or Open States external identifier. */
export function isVerifiedPriorId(personKey: string): boolean {
  return VERIFIED_PRIOR_ID.test(personKey);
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
