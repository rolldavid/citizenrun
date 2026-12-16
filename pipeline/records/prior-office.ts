// The earlier-office record (PIPE-prior-office; PC12B-10): the reviewed links of
// `data/records/prior-office.yaml`, the move of an earlier body's member votes and service from
// the key that body's source uses to the person's own key inside the reviewed dates, and the
// proposals of candidate links for the earlier-office queue. A proposal is never a link: only an
// entry of the file reaches applyPriorOfficeLinks. Pure: no clock, environment or network. Nothing
// here logs; a name, a token or a proposal is never written to a log (counts only).
import { IsoDateSchema, StateCodeSchema } from '@citizenrun/shared';
import { BodyKeySchema, PersonKeySchema, type BMemberVote } from '@citizenrun/shared/kinds';
import { z } from 'zod';
import type { PriorOfficeFile } from '../lib/data-files.ts';
import { byteOrder, maxDate, minDate } from './claims.ts';

type MemberVoteRow = BMemberVote;

// Reviewed links ------------------------------------------------------------------------------

export type PriorOfficeLink = {
  readonly person: string;
  readonly earlierPerson: string;
  readonly body: string;
  readonly from: string;
  readonly to: string;
  readonly reviewedOn: string;
};

function compareLinks(a: PriorOfficeLink, b: PriorOfficeLink): number {
  return byteOrder(a.body, b.body) || byteOrder(a.person, b.person) || byteOrder(a.from, b.from);
}

/** The file's entries as links, sorted by body, person and from. Nothing else makes a link (PC12B-10). */
export function reviewedPriorOffice(file: PriorOfficeFile | null): PriorOfficeLink[] {
  if (file === null) {
    return [];
  }
  return file
    .map((entry) => ({
      person: entry.person,
      earlierPerson: entry.earlier_person,
      body: entry.body,
      from: entry.from,
      to: entry.to,
      reviewedOn: entry.reviewed_on,
    }))
    .sort(compareLinks);
}

export function linksForBody(
  links: readonly PriorOfficeLink[],
  bodyKey: string,
): PriorOfficeLink[] {
  return links.filter((link) => link.body === bodyKey);
}

// Applying the links of one body ----------------------------------------------------------------

export type IngestVote = {
  readonly roll_call_key: string;
  readonly person_key: string;
  readonly option: MemberVoteRow['option'];
};

export type ServiceRow = {
  readonly personKey: string;
  readonly firstDay: string;
  readonly lastDay: string | null;
};

export type PriorOfficeApplied = {
  readonly votes: IngestVote[];
  readonly service: ServiceRow[];
  /** Person key -> the reviewed window in this body. */
  readonly windows: ReadonlyMap<string, { readonly from: string; readonly to: string }>;
  readonly counts: {
    readonly moved: number;
    readonly kept_earlier: number;
    readonly duplicate: number;
    readonly person_unknown: number;
  };
};

function voteKeyOf(rollCallKey: string, personKey: string): string {
  return `${rollCallKey}\n${personKey}`;
}

/** The union of two service rows of one person (null last day: still serving). */
function unionService(a: ServiceRow, b: ServiceRow): ServiceRow {
  return {
    personKey: a.personKey,
    firstDay: minDate(a.firstDay, b.firstDay),
    lastDay: a.lastDay === null || b.lastDay === null ? null : maxDate(a.lastDay, b.lastDay),
  };
}

/**
 * Moves the earlier body's rows to each linked person (PIPE-prior-office "Applying a link"): a vote
 * of `earlierPerson` whose roll call falls inside the link's dates is re-keyed to `person` (the
 * person's own row kept where both exist), and the service of `earlierPerson` becomes the person's,
 * clipped to the link's dates. With the same key nothing moves and the service ends no later than
 * `to`. A link whose person the build does not know is skipped.
 */
export function applyPriorOfficeLinks(input: {
  readonly bodyKey: string;
  readonly links: readonly PriorOfficeLink[];
  readonly votes: readonly IngestVote[];
  readonly rollCallDates: ReadonlyMap<string, string>;
  readonly service: readonly ServiceRow[];
  readonly known: ReadonlySet<string>;
}): PriorOfficeApplied {
  let personUnknown = 0;
  const usable: PriorOfficeLink[] = [];
  for (const link of input.links) {
    if (link.body !== input.bodyKey) {
      continue;
    }
    if (!input.known.has(link.person)) {
      personUnknown += 1;
      continue;
    }
    usable.push(link);
  }

  const windows = new Map<string, { from: string; to: string }>();
  for (const link of usable) {
    const window = windows.get(link.person);
    windows.set(
      link.person,
      window === undefined
        ? { from: link.from, to: link.to }
        : { from: minDate(window.from, link.from), to: maxDate(window.to, link.to) },
    );
  }

  // Votes: re-key inside a window, keep the person's own row on a roll call both keys voted on.
  const moving = usable.filter((link) => link.earlierPerson !== link.person);
  const linksOfEarlier = new Map<string, PriorOfficeLink[]>();
  for (const link of moving) {
    const list = linksOfEarlier.get(link.earlierPerson) ?? [];
    list.push(link);
    linksOfEarlier.set(link.earlierPerson, list);
  }
  const taken = new Set<string>();
  const out: IngestVote[] = [];
  const candidates: IngestVote[] = [];
  for (const vote of input.votes) {
    if (linksOfEarlier.has(vote.person_key)) {
      candidates.push(vote);
      continue;
    }
    taken.add(voteKeyOf(vote.roll_call_key, vote.person_key));
    out.push(vote);
  }
  let moved = 0;
  let keptEarlier = 0;
  let duplicate = 0;
  for (const vote of candidates) {
    const date = input.rollCallDates.get(vote.roll_call_key);
    const link =
      date === undefined
        ? undefined
        : (linksOfEarlier.get(vote.person_key) ?? []).find(
            (candidate) => date >= candidate.from && date <= candidate.to,
          );
    if (link === undefined) {
      keptEarlier += 1;
      taken.add(voteKeyOf(vote.roll_call_key, vote.person_key));
      out.push(vote);
      continue;
    }
    const key = voteKeyOf(vote.roll_call_key, link.person);
    if (taken.has(key)) {
      duplicate += 1; // one human cannot vote twice: the person's own row stays
      continue;
    }
    taken.add(key);
    moved += 1;
    out.push({ roll_call_key: vote.roll_call_key, person_key: link.person, option: vote.option });
  }
  out.sort(
    (a, b) => byteOrder(a.roll_call_key, b.roll_call_key) || byteOrder(a.person_key, b.person_key),
  );

  // Service: the earlier key's service becomes the person's, clipped to the link's dates.
  const serviceOf = new Map<string, ServiceRow>();
  for (const row of input.service) {
    const had = serviceOf.get(row.personKey);
    serviceOf.set(row.personKey, had === undefined ? row : unionService(had, row));
  }
  const movedService: ServiceRow[] = [];
  for (const link of usable) {
    const earlier = serviceOf.get(link.earlierPerson);
    if (link.earlierPerson === link.person) {
      const end = earlier?.lastDay ?? link.to;
      serviceOf.set(link.person, {
        personKey: link.person,
        firstDay: earlier?.firstDay ?? link.from,
        lastDay: minDate(end, link.to),
      });
      continue;
    }
    const firstDay = earlier === undefined ? link.from : maxDate(earlier.firstDay, link.from);
    const lastDay = earlier === undefined ? link.to : minDate(earlier.lastDay ?? link.to, link.to);
    movedService.push({
      personKey: link.person,
      firstDay,
      lastDay: lastDay < firstDay ? firstDay : lastDay,
    });
  }
  for (const link of moving) {
    serviceOf.delete(link.earlierPerson);
  }
  for (const row of movedService) {
    const had = serviceOf.get(row.personKey);
    serviceOf.set(row.personKey, had === undefined ? row : unionService(had, row));
  }
  const service = [...serviceOf.values()].sort((a, b) => byteOrder(a.personKey, b.personKey));

  return {
    votes: out,
    service,
    windows,
    counts: { moved, kept_earlier: keptEarlier, duplicate, person_unknown: personUnknown },
  };
}

// Proposals ---------------------------------------------------------------------------------------

const NAME_SUFFIXES: ReadonlySet<string> = new Set(['JR', 'SR', 'II', 'III', 'IV', 'V']);

/** An official's name as tokens: NFKD, marks removed, upper-cased, A to Z only, no initials or suffixes. */
export function nameTokens(name: string): string[] {
  return name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(/[^A-Z ]/g, ' ')
    .split(' ')
    .filter((token) => token.length > 1 && !NAME_SUFFIXES.has(token));
}

export type CurrentHolder = {
  readonly personKey: string;
  readonly bodyKey: string;
  readonly state: string | null;
  readonly since: string | null;
};

export type FormerMembership = {
  readonly personKey: string;
  readonly bodyKey: string;
  readonly state: string | null;
  readonly firstDay: string;
  readonly lastDay: string;
};

export const PriorOfficeProposalSchema = z.strictObject({
  person: PersonKeySchema,
  earlier_person: PersonKeySchema,
  body: BodyKeySchema,
  from: IsoDateSchema,
  to: IsoDateSchema,
  current_body: BodyKeySchema,
  basis: z.enum(['same_key', 'name_tokens']),
  evidence: z.strictObject({
    shared_tokens: z.array(z.string().max(40)).max(10),
    state: StateCodeSchema.nullable(),
    current_since: IsoDateSchema.nullable(),
  }),
});

export const PriorOfficeQueueSchema = z.strictObject({
  scope: z.string().regex(/^(US|[A-Z]{2})$/),
  proposals: z.array(PriorOfficeProposalSchema),
  unnamed: z.array(
    z.strictObject({
      earlier_person: PersonKeySchema,
      body: BodyKeySchema,
      from: IsoDateSchema,
      to: IsoDateSchema,
    }),
  ),
  counts: z.record(z.string().regex(/^[a-z0-9_]+$/), z.int().min(0)),
});

type Proposal = z.infer<typeof PriorOfficeProposalSchema>;
type Unnamed = z.infer<typeof PriorOfficeQueueSchema>['unnamed'][number];

const SHARED_TOKENS_MAX = 10;
const TOKEN_MAX = 40;

/** Both lists have two tokens or more, one set holds the other, and the last tokens are equal. */
function tokensAgree(a: readonly string[], b: readonly string[]): boolean {
  if (a.length < 2 || b.length < 2 || a.at(-1) !== b.at(-1)) {
    return false;
  }
  const setA = new Set(a);
  const setB = new Set(b);
  const aInB = [...setA].every((token) => setB.has(token));
  const bInA = [...setB].every((token) => setA.has(token));
  return aInB || bInA;
}

function sharedTokens(a: readonly string[], b: readonly string[]): string[] {
  const setB = new Set(b);
  return [...new Set(a)]
    .filter((token) => setB.has(token) && token.length <= TOKEN_MAX)
    .sort(byteOrder)
    .slice(0, SHARED_TOKENS_MAX);
}

function compareProposals(a: Proposal, b: Proposal): number {
  return (
    byteOrder(a.body, b.body) ||
    byteOrder(a.person, b.person) ||
    byteOrder(a.earlier_person, b.earlier_person) ||
    byteOrder(a.from, b.from) ||
    byteOrder(a.current_body, b.current_body)
  );
}

/**
 * Candidate earlier-office links of one scope for the earlier-office queue (PIPE-prior-office
 * "Proposals"): an ended membership of the scope's bodies against every current holder of another
 * body, by the same key or by agreeing name tokens, with dates that do not overlap and the state
 * tested only when both sides carry one. A membership with no shared key and no known name is
 * listed once as unnamed. The queue is a report; nothing in it is a link.
 */
export function proposePriorOffice(input: {
  readonly scope: string;
  readonly current: readonly CurrentHolder[];
  readonly former: readonly FormerMembership[];
  readonly nameOf: (personKey: string) => string | null;
  readonly reviewed: readonly PriorOfficeLink[];
}): z.infer<typeof PriorOfficeQueueSchema> {
  const reviewed = new Set(input.reviewed.map((link) => `${link.person}\n${link.body}`));
  const holderKeys = new Set(input.current.map((holder) => holder.personKey));
  const tokensOf = new Map<string, string[] | null>();
  const tokens = (personKey: string): string[] | null => {
    if (!tokensOf.has(personKey)) {
      const name = input.nameOf(personKey);
      tokensOf.set(personKey, name === null ? null : nameTokens(name));
    }
    return tokensOf.get(personKey) ?? null;
  };

  const proposals = new Map<string, Proposal>();
  const unnamed = new Map<string, Unnamed>();
  let overlap = 0;
  let alreadyReviewed = 0;
  for (const former of input.former) {
    const formerTokens = tokens(former.personKey);
    if (formerTokens === null && !holderKeys.has(former.personKey)) {
      const entry: Unnamed = {
        earlier_person: former.personKey,
        body: former.bodyKey,
        from: former.firstDay,
        to: former.lastDay,
      };
      unnamed.set(JSON.stringify(entry), entry);
    }
    for (const holder of input.current) {
      if (holder.bodyKey === former.bodyKey) {
        continue;
      }
      const holderTokens = tokens(holder.personKey);
      let basis: Proposal['basis'] | null = null;
      if (former.personKey === holder.personKey) {
        basis = 'same_key';
      } else if (
        formerTokens !== null &&
        holderTokens !== null &&
        tokensAgree(formerTokens, holderTokens)
      ) {
        basis = 'name_tokens';
      }
      if (basis === null) {
        continue;
      }
      if (former.state !== null && holder.state !== null && former.state !== holder.state) {
        continue;
      }
      if (reviewed.has(`${holder.personKey}\n${former.bodyKey}`)) {
        alreadyReviewed += 1;
        continue;
      }
      if (holder.since !== null && former.lastDay > holder.since) {
        overlap += 1;
        continue;
      }
      const proposal: Proposal = {
        person: holder.personKey,
        earlier_person: former.personKey,
        body: former.bodyKey,
        from: former.firstDay,
        to: former.lastDay,
        current_body: holder.bodyKey,
        basis,
        evidence: {
          shared_tokens:
            formerTokens !== null && holderTokens !== null
              ? sharedTokens(formerTokens, holderTokens)
              : [],
          state:
            former.state !== null && holder.state !== null && former.state === holder.state
              ? former.state
              : null,
          current_since: holder.since,
        },
      };
      proposals.set(JSON.stringify(proposal), proposal);
    }
  }

  const sorted = [...proposals.values()].sort(compareProposals);
  const unnamedSorted = [...unnamed.values()].sort(
    (a, b) =>
      byteOrder(a.body, b.body) ||
      byteOrder(a.earlier_person, b.earlier_person) ||
      byteOrder(a.from, b.from),
  );
  return PriorOfficeQueueSchema.parse({
    scope: input.scope,
    proposals: sorted,
    unnamed: unnamedSorted,
    counts: {
      former: input.former.length,
      proposed_same_key: sorted.filter((proposal) => proposal.basis === 'same_key').length,
      proposed_name_tokens: sorted.filter((proposal) => proposal.basis === 'name_tokens').length,
      unnamed: unnamedSorted.length,
      overlap,
      already_reviewed: alreadyReviewed,
    },
  });
}
