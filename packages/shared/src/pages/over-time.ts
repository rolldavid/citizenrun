import { parseSafeUrl, SOURCE_URL_MAX } from '../policy/links.ts';
import type {
  FieldMeta,
  HolderRoleView,
  PastHolderView,
  PersonDetail,
  PersonFactView,
} from '../schemas/index.ts';
import { sentOrNull } from '../text/sent-or-null.ts';
import type {
  FactLine,
  LineSource,
  PastHolderEntry,
  PersonRoleLine,
  RoleLine,
} from './over-time.types.ts';

// Roles, facts and past holders from the API's answers. An answer from before they were sent has no
// such key, which reads as none on file.

function sourceOf(sent: {
  sourceUrl: string | null;
  sourceWithheld?: boolean | undefined;
  quote: string | null;
  checkedAt: string | null;
  confidence?: FieldMeta['confidence'] | undefined;
  stale?: boolean | undefined;
}): LineSource {
  const link = sent.sourceUrl === null ? null : parseSafeUrl(sent.sourceUrl, SOURCE_URL_MAX);
  return {
    url: link?.url ?? null,
    host: link?.domain ?? null,
    withheld: sent.sourceWithheld === true,
    quote: sent.quote,
    checkedOn: sent.checkedAt?.slice(0, 10) ?? null,
    confidence: sent.confidence ?? null,
    stale: sent.stale === true,
  };
}

const metaSource = (meta: FieldMeta): LineSource => sourceOf(meta);

/** The roles of a holder, the first the one to show under the name. */
export function roleLinesOf(roles: readonly HolderRoleView[] | null | undefined): RoleLine[] {
  return (sentOrNull(roles) ?? []).map((role) => ({
    key: `${role.role}:${role.roleAsWritten}:${role.since ?? ''}`,
    role: role.role,
    text: role.roleAsWritten,
    chosenBy: role.chosenBy,
    since: role.since,
    source: metaSource(role.meta),
    pay:
      role.pay === null
        ? null
        : { annualCents: role.pay.annualCents, source: metaSource(role.pay.meta) },
  }));
}

/** The roles in every seat the person holds, in the order of the seats. */
export function personRoleLines(person: Pick<PersonDetail, 'seats'>): PersonRoleLine[] {
  return person.seats.flatMap(({ office, roles }) =>
    roleLinesOf(roles).map((line) => ({
      ...line,
      key: `${office.id}:${line.key}`,
      office: { id: office.id, title: office.title },
    })),
  );
}

/** The facts about a person, in the order sent: by kind, then the newest year first. */
export function factLinesOf(facts: readonly PersonFactView[] | null | undefined): FactLine[] {
  return (sentOrNull(facts) ?? []).map((fact, place) => ({
    key: `${fact.kind}:${String(place)}`,
    kind: fact.kind,
    values: fact.values,
    issuer: fact.issuer,
    year: fact.year,
    statedBy: fact.statedBy,
    source: sourceOf(fact),
  }));
}

/** How many more past holders a press brings: the most one answer holds, so most lists then stand whole. */
export const PAST_PAGE = 50;

/** One past holder. */
export function pastHolderEntry(holder: PastHolderView): PastHolderEntry {
  const nextLink =
    holder.nextSourceUrl === null ? null : parseSafeUrl(holder.nextSourceUrl, SOURCE_URL_MAX);
  return {
    key: holder.id,
    name: holder.name,
    href: holder.person === null ? null : `/c/${holder.person.slug}`,
    seatLabel: holder.seatLabel,
    from: holder.firstListed,
    to: holder.lastListed,
    // A basis of a later version is not known to state the term.
    days: holder.basis === 'seat' || holder.basis === 'register' ? 'term' : 'listed',
    chosen: holder.chosen,
    source: sourceOf(holder),
    next: holder.nextListed === null ? null : { on: holder.nextListed, url: nextLink?.url ?? null },
  };
}
