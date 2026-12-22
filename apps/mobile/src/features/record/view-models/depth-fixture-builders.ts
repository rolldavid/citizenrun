import type {
  AttendancePeriod,
  CommitteeSeatView,
  ExecutiveActionRow,
  PersonDocument,
  PersonDocuments,
  PersonExecutive,
  PersonService,
} from '@citizenrun/shared';
import type { RenderedLine } from '@citizenrun/shared/record';

import { DANA, SENATE, line, measureSlugOf } from './record-fixture-builders';
import type { FixtureBody, FixturePerson } from './record-fixture-builders';

// Builders for the record's depth families: committee seats, attendance, executive actions and
// documents, as the API sends them. Every person, office, agency, committee and document here is
// invented (state ZZ); no value names a real one.

/** An invented governor of ZZ, whose Record holds executive actions and no votes. */
export const GOVERNOR: FixturePerson = {
  id: '01890000-0000-7000-8000-0000000000d4',
  key: 'openstates:ocd-person/00000000-0000-4000-8000-00000000d004',
  slug: 'morgan-fixture',
  name: 'Morgan Fixture',
};

/** An invented county sheriff of ZZ, whose office has a 287(g) agreement on the list. */
export const SHERIFF: FixturePerson = {
  id: '01890000-0000-7000-8000-0000000000d5',
  key: 'openstates:ocd-person/00000000-0000-4000-8000-00000000d005',
  slug: 'casey-fixture',
  name: 'Casey Fixture',
};

/** The two offices' titles: data as sent, not catalog text. */
const GOVERNOR_TITLE = 'Fixture State Governor';
const SHERIFF_TITLE = 'Fixture County Sheriff';

export const GOVERNOR_OFFICE = {
  id: '01890000-0000-7000-8000-0000000000b4',
  title: GOVERNOR_TITLE,
};

export const SHERIFF_OFFICE = { id: '01890000-0000-7000-8000-0000000000b5', title: SHERIFF_TITLE };

/** The agency a 287(g) agreement names, as the list writes it: data, not catalog text. */
export const FIXTURE_AGENCY = "Fixture County Sheriff's Office";

export const DEPTH_CHECKED_AT = '2026-10-30T12:00:00.000Z';
const LEGISLATURE_HOST = 'legislature.example.org';
const GOVERNOR_HOST = 'governor.example.org';
const ICE_LIST_HOST = 'agreements.example.org';
const ETHICS_HOST = 'ethics.example.org';

type SeatInput = {
  committeeKey: string;
  name: string;
  role: CommitteeSeatView['role'];
  roleAsWritten?: string | null;
  side?: CommitteeSeatView['side'];
  rank?: number | null;
  parent?: CommitteeSeatView['parent'];
  conflict?: boolean;
  /** Whose seat it is, for its report target (default Dana). */
  person?: FixturePerson;
  /** Held: sent as the under-review line. */
  underReview?: boolean;
};

/** A seat's sentence as the server words it: one `record.committee_*` line by its role. */
function seatLine(o: SeatInput): RenderedLine {
  const committee = o.name;
  switch (o.role) {
    case 'chair':
      return line('record.committee_chair', { committee });
    case 'vice_chair':
      return line('record.committee_vice_chair', { committee });
    case 'ranking_member':
      return line('record.committee_ranking', { committee });
    case 'ex_officio':
      return line('record.committee_ex_officio', { committee });
    case 'other':
      return o.roleAsWritten === undefined || o.roleAsWritten === null
        ? line('record.committee_member', { committee })
        : line('record.committee_role', { role: o.roleAsWritten, committee });
    case 'member':
      return line('record.committee_member', { committee });
  }
}

/** A seat on a committee of the invented senate, listed by the legislature's site. */
export function committeeSeat(o: SeatInput): CommitteeSeatView {
  const url = `https://${LEGISLATURE_HOST}/committees/${o.committeeKey}`;
  return {
    committeeKey: o.committeeKey,
    scope: 'ZZ',
    chamber: 'upper',
    name: o.name,
    parent: o.parent ?? null,
    role: o.role,
    roleAsWritten: o.roleAsWritten ?? null,
    side: o.side ?? 'majority',
    rank: o.rank ?? null,
    url,
    sources: [{ sourceId: 'zz-legislature', url }],
    conflict: o.conflict ?? false,
    checkedAt: DEPTH_CHECKED_AT,
    line: o.underReview === true ? line('record.under_review', {}) : seatLine(o),
    underReview: o.underReview === true,
    reportTarget: {
      targetType: 'committee_assignment',
      targetKey: `${o.committeeKey}|${(o.person ?? DANA).key}`,
    },
  };
}

/**
 * One session's attendance in a body: the server's counts and its lines, the excused line only
 * where the source records excused absences.
 */
export function attendancePeriod(o: {
  body?: FixtureBody;
  session: string;
  from: string;
  to: string;
  held: number;
  present: number;
  excused: number | null;
  asOf?: string;
}): AttendancePeriod {
  const { body = SENATE } = o;
  const lines = [
    line('record.attendance', { present: o.present, count: o.held, from: o.from, to: o.to }),
  ];
  if (o.excused !== null) {
    lines.push(line('record.attendance_excused', { count: o.excused }));
  }
  return {
    bodyKey: body.key,
    bodyName: body.name,
    period: { kind: 'session', session: o.session },
    from: o.from,
    to: o.to,
    rollCallsHeld: o.held,
    recorded: o.held,
    present: o.present,
    missed: o.held - o.present,
    excused: o.excused,
    complete: true,
    sourceUrl: `https://${LEGISLATURE_HOST}/journal/${o.session}`,
    asOf: o.asOf ?? '2026-11-01',
    lines,
  };
}

/** The person's seats and attendance, as `GET /v1/people/:id/service` sends them. */
export function personService(o: {
  person?: FixturePerson;
  committees?: readonly CommitteeSeatView[];
  attendance?: readonly AttendancePeriod[];
}): PersonService {
  return {
    personId: (o.person ?? DANA).id,
    committees: [...(o.committees ?? [])],
    attendance: [...(o.attendance ?? [])],
  };
}

type DocumentInput = {
  key: string;
  family: PersonDocument['family'];
  kind: string;
  publisher: string;
  title: string;
  quote: string | null;
  date: string;
  underReview?: boolean;
};

/** A filed document about the person; a held one is sent with its quote null. */
export function personDocument(o: DocumentInput): PersonDocument {
  const underReview = o.underReview ?? false;
  const url = `https://${ETHICS_HOST}/documents/${o.key}`;
  return {
    key: `doc:ZZ:${o.key}`,
    family: o.family,
    kind: o.kind,
    publisher: { sourceId: 'zz-ethics', name: o.publisher },
    title: o.title,
    quote: underReview ? null : o.quote,
    year: Number(o.date.slice(0, 4)),
    date: o.date,
    disposition: null,
    documentUrl: `${url}.pdf`,
    sourceUrl: url,
    checkedAt: DEPTH_CHECKED_AT,
    underReview,
    reportTarget: { targetType: 'person_document', targetKey: `doc:ZZ:${o.key}` },
  };
}

/** The person's documents by family, newest first in each, as sent. */
export function personDocuments(o: {
  person?: FixturePerson;
  financialDisclosures?: readonly PersonDocument[];
  ethics?: readonly PersonDocument[];
}): PersonDocuments {
  return {
    personId: (o.person ?? DANA).id,
    financialDisclosures: [...(o.financialDisclosures ?? [])],
    ethics: [...(o.ethics ?? [])],
    asOf: DEPTH_CHECKED_AT,
  };
}

type ActionInput = {
  kind: ExecutiveActionRow['kind'];
  /** The act's number in the fixtures: ZZ n for a bill, EO n for an order. */
  n: number;
  date: string;
  title: string;
  person?: FixturePerson;
  office?: { id: string; title: string };
  agreementModel?: NonNullable<ExecutiveActionRow['agreementModel']>;
  /** Held: sent as the under-review line. */
  underReview?: boolean;
};

/** The act's sentence as the server words it: one `record.exec_*` line by its kind. */
function actionLine(
  o: ActionInput,
  identifier: string | null,
  number: string | null,
): RenderedLine {
  const bill = identifier === null ? null : { identifier, title: o.title };
  const fallback = line('record.exec_action', { action: o.title, date: o.date });
  switch (o.kind) {
    case 'bill_signed':
      return bill === null ? fallback : line('record.exec_signed', bill);
    case 'bill_vetoed':
    case 'matter_vetoed':
      return bill === null ? fallback : line('record.exec_vetoed', bill);
    case 'bill_line_item_veto':
      return bill === null ? fallback : line('record.exec_line_item', bill);
    case 'bill_pocket_veto':
      return bill === null ? fallback : line('record.exec_pocket', bill);
    case 'bill_became_law_unsigned':
      return bill === null ? fallback : line('record.exec_unsigned', bill);
    case 'executive_order':
      return number === null ? fallback : line('record.exec_order', { number, title: o.title });
    case 'agreement_287g':
      return o.agreementModel === undefined
        ? fallback
        : line(`record.exec_287g_${o.agreementModel}`, { agency: o.title, signed: o.date });
    case 'veto_overridden':
    case 'tie_breaking_vote':
      return fallback;
  }
}

const BILL_KINDS: ReadonlySet<ExecutiveActionRow['kind']> = new Set([
  'bill_signed',
  'bill_vetoed',
  'bill_line_item_veto',
  'bill_pocket_veto',
  'bill_became_law_unsigned',
]);

/** One executive act of the invented governor, with its source link, unless stated. */
export function executiveRow(o: ActionInput): ExecutiveActionRow {
  const person = o.person ?? GOVERNOR;
  const office = o.office ?? GOVERNOR_OFFICE;
  const isBill = BILL_KINDS.has(o.kind);
  const identifier = isBill ? `ZZ ${String(o.n)}` : null;
  const number = o.kind === 'executive_order' ? `2026-${String(o.n).padStart(2, '0')}` : null;
  const host = o.kind === 'agreement_287g' ? ICE_LIST_HOST : GOVERNOR_HOST;
  const links: ExecutiveActionRow['links'] = [
    { kind: 'source', url: `https://${host}/actions/${o.kind}-${String(o.n)}`, host },
  ];
  if (o.kind === 'executive_order') {
    links.push({
      kind: 'document',
      url: `https://${GOVERNOR_HOST}/orders/${String(o.n)}.pdf`,
      host: GOVERNOR_HOST,
    });
  }
  return {
    key: `exec:ZZ:${o.kind}:${String(o.n)}`,
    kind: o.kind,
    scope: 'ZZ',
    office,
    person: { id: person.id, name: person.name },
    holderBasis: 'term_dates',
    holderConflict: false,
    date: o.date,
    actionText: o.title,
    identifier,
    title: o.title,
    number,
    agreementModel: o.agreementModel ?? null,
    measure: isBill
      ? {
          key: `openstates:ocd-bill/00000000-0000-4000-8000-00000000b${String(o.n)}`,
          slug: measureSlugOf(o.n),
        }
      : null,
    links,
    checkedAt: DEPTH_CHECKED_AT,
    line:
      o.underReview === true ? line('record.under_review', {}) : actionLine(o, identifier, number),
    underReview: o.underReview === true,
    reportTarget: { targetType: 'executive_action', targetKey: `exec:ZZ:${o.kind}:${String(o.n)}` },
  };
}

/** The Record section's executive block: the summary per year, newest first, and the latest acts. */
export function executiveBlock(o: {
  person?: FixturePerson;
  years: readonly { year: number; signed: number; vetoed: number }[];
  latest: readonly ExecutiveActionRow[];
  total: number;
}): PersonExecutive {
  const person = o.person ?? GOVERNOR;
  return {
    summary: o.years.map((each) => line('record.exec_summary', { ...each })),
    latest: [...o.latest],
    total: o.total,
    href: `/c/${person.slug}/record/actions`,
  };
}
