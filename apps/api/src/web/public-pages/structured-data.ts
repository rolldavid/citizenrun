// The structured data in the head of the public pages of offices and people (03e section 10.2):
// schema.org's words for what the page itself shows. A property that is not known is left out.
import {
  SOURCE_URL_MAX,
  officePlace,
  parseSafeUrl,
  termEndOf,
  termRunOut,
} from '@citizenrun/shared';
import type {
  FieldMeta,
  JurisdictionKind,
  NameProof,
  OfficeDetail,
  PersonDetail,
} from '@citizenrun/shared';

export type StructuredDataContext = {
  /** The page's own address, as its canonical link has it. */
  url: string;
  origin: string;
  now: Date;
};

type Term = {
  since: string | null;
  termEnd: string | null;
  termEndedOn: string | null;
  fieldMeta: { since?: FieldMeta | undefined; termEnd?: FieldMeta | undefined };
  nameProof: NameProof | null;
};

/** A block of JSON-LD for a page; `sources` are the addresses its facts were read at. */
function pageOf(
  ctx: StructuredDataContext,
  mainEntity: object,
  sources: readonly (string | null | undefined)[],
): object {
  const read = sources.flatMap((source) =>
    typeof source === 'string' ? (parseSafeUrl(source, SOURCE_URL_MAX)?.url ?? []) : [],
  );
  return {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    url: ctx.url,
    ...(read.length === 0 ? {} : { isBasedOn: [...new Set(read)] }),
    mainEntity,
  };
}

/** The bodies that elect their officers and are no government: a cooperative and a party. */
const NO_GOVERNMENT: readonly JurisdictionKind[] = ['coop', 'party'];

function bodyOf(kind: JurisdictionKind, name: string, state: string): object {
  return {
    '@type': NO_GOVERNMENT.includes(kind) ? 'Organization' : 'GovernmentOrganization',
    name,
    areaServed: { '@type': 'AdministrativeArea', name: officePlace(name, state) },
  };
}

/**
 * True for whoever can be said to hold the seat now: the term has neither ended nor run out by the
 * office's own calendar (D-1111), and no source differs on the name, nor was it worked out or read
 * from a page nobody is sure of (D-1140). Beside such a name the page says so, and here nothing can.
 */
function holdsNow(term: Term, zone: string | null, now: Date): boolean {
  const { nameProof } = term;
  return (
    term.termEndedOn === null &&
    termRunOut(term, zone, now) === null &&
    (nameProof === null ||
      (!nameProof.disputed && nameProof.derivedRule === null && nameProof.confidence !== 'low'))
  );
}

/** True for a date read as it stands from one source, or from several that agree. */
function isRead(meta: FieldMeta | undefined): meta is FieldMeta {
  return (
    meta !== undefined &&
    meta.confidence !== 'low' &&
    meta.derived === undefined &&
    meta.conflict === null
  );
}

/** The dates of a term as the page states them: the year it began, and the day it ends. */
function datesOf(term: Term): { dates: object; sources: (string | null)[] } {
  const { since, termEnd } = term.fieldMeta;
  const end = termEndOf(term);
  const start = term.since !== null && isRead(since) ? term.since.slice(0, 4) : null;
  const last = end !== null && isRead(termEnd) ? end.day : null;
  return {
    dates: {
      ...(start === null ? {} : { startDate: start }),
      ...(last === null ? {} : { endDate: last }),
    },
    sources: [
      ...(start === null ? [] : [since?.sourceUrl ?? null]),
      ...(last === null ? [] : [termEnd?.sourceUrl ?? null]),
    ],
  };
}

/**
 * An office, the place it governs and whoever holds it now, each with the dates of the term. Null
 * for an office that is retired, whose government has ended or that is not described yet.
 */
export function officeStructuredData(
  detail: OfficeDetail,
  ctx: StructuredDataContext,
): object | null {
  if (detail.retiredAt !== null || detail.endedOn !== null || detail.placeholder) {
    return null;
  }
  const { jurisdiction } = detail;
  const role = { '@type': 'OrganizationRole', roleName: detail.title };
  const holders = detail.officeholders.filter(
    (holder) =>
      holder.until === null &&
      holder.person.retiredAt === null &&
      holdsNow(holder, jurisdiction.timezone, ctx.now),
  );
  const sources: (string | null | undefined)[] = [];
  const members = holders.map((holder) => {
    const { person } = holder;
    const term = datesOf(holder);
    sources.push(holder.nameProof?.sourceUrl, ...term.sources);
    return {
      ...role,
      ...term.dates,
      member: {
        '@type': 'Person',
        name: person.name,
        // A person known from a roster alone has no page.
        ...(person.rosterOnly ? {} : { url: `${ctx.origin}/c/${person.slug}` }),
      },
    };
  });
  return pageOf(
    ctx,
    {
      ...bodyOf(jurisdiction.kind, jurisdiction.name, jurisdiction.state),
      member: members.length === 0 ? [role] : members,
    },
    sources,
  );
}

/**
 * A person by name, with each office they hold now. A race, a seat they left and one whose term has
 * run out are not said here. Null for a person whose page is retired.
 */
export function personStructuredData(
  detail: PersonDetail,
  ctx: StructuredDataContext,
): object | null {
  if (detail.retiredAt !== null) {
    return null;
  }
  const sources: (string | null | undefined)[] = [];
  const memberOf = detail.seats
    .filter(
      (seat) =>
        seat.current &&
        seat.until === null &&
        seat.governmentEndedOn === null &&
        seat.office.retiredAt === null &&
        holdsNow(seat, seat.timezone, ctx.now),
    )
    .map((seat) => {
      const { office } = seat;
      const term = datesOf(seat);
      sources.push(seat.nameProof?.sourceUrl, ...term.sources);
      return {
        '@type': 'OrganizationRole',
        roleName: office.title,
        url: `${ctx.origin}/office/${office.slug}`,
        ...term.dates,
        memberOf: bodyOf(seat.jurisdictionKind, office.jurisdictionName, office.state),
      };
    });
  return pageOf(
    ctx,
    { '@type': 'Person', name: detail.name, ...(memberOf.length === 0 ? {} : { memberOf }) },
    sources,
  );
}
