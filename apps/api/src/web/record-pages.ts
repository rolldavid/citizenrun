// The record pages (E-RWEB-01 to E-RWEB-09, D-949): the shell for everyone, indexed (all but
// E-RWEB-08 and E-RWEB-09, which are `noindex`), with head tags
// from the meta builders and a page-data block holding the exact logged-out body of the screen's
// `/v1` read, rebuilt on every request under the switches, holds and overrides in force. The
// values come from the funding, record and people services only; nothing here reads a table.
import {
  committeePageMeta,
  measurePageMeta,
  methodPageMeta,
  recordPageMeta,
  topicRecordLine,
} from '@citizenrun/shared';
import type { PublicPageMeta, RecordPageData, TFunction } from '@citizenrun/shared';
import type { Deps } from '../deps.ts';
import { buildCommitteeDetail } from '../services/funding/committee.ts';
import { buildMoneyMethod } from '../services/funding/method.ts';
import { buildPersonMoney } from '../services/funding/person-money.ts';
import {
  committeePageName,
  committeeReceipts,
  fundingGapLine,
  fundingVisible,
  personFundingHeadLine,
} from '../services/funding/web-status.ts';
import { loadPersonDetail } from '../services/people/get-person.ts';
import { resolveRecordContext } from '../services/records/context.ts';
import { listCorrections } from '../services/records/corrections.ts';
import { listPersonExecutiveActions } from '../services/records/executive-actions.ts';
import { buildMeasureDetail } from '../services/records/measures.ts';
import { buildPersonRecord } from '../services/records/person-record.ts';
import { buildRubric } from '../services/records/rubric.ts';
import { buildPersonVotesPage, buildVoteRowsPage } from '../services/records/votes.ts';
import {
  issueExists,
  measurePageIdentifier,
  personRecordHeadLine,
  recordGapLine,
  recordSectionShown,
  recordsVisible,
} from '../services/records/web-status.ts';

/** What the catch-all answers for a `record_page` path. */
export type RecordPageResult =
  | { kind: 'not_found' }
  | { kind: 'redirect'; location: string }
  | { kind: 'page'; meta: PublicPageMeta; data: RecordPageData };

const NOT_FOUND: RecordPageResult = { kind: 'not_found' };
// E-RWEB-02: an FEC committee id.
const COMMITTEE_ID = /^C\d{8}$/;
// A slug that, lower-cased, can be redirected to: letters, digits and hyphens only.
const LOWER_SLUG = /^[a-z0-9-]+$/;
// E-RWEB-07: a measure slug (`measures.slug`, E-REC-03's path rule).
const MEASURE_SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const MEASURE_SLUG_MAX = 160;
// The first page of E-REC-06, as the screen reads it.
const CORRECTIONS_FIRST_PAGE = { limit: 20 } as const;
// The first page of E-REC-02 with no query, as the screen reads it.
const VOTES_FIRST_PAGE = { bodyKey: null, group: 'votes', cursor: null, limit: 20 } as const;
// The first page of E-REC-12 with every kind, as the screen reads it (E-RWEB-08).
const ACTIONS_FIRST_PAGE = { kind: null, cursor: null, limit: 20 } as const;
// The fourth segment of E-RWEB-08's path; no issue id of the reference list is this word.
const ACTIONS_SEGMENT = 'actions';
// The first page of E-REC-16, as the screen reads it (E-RWEB-09).
const ALL_VOTES_FIRST_PAGE = { vote: null, cursor: null, limit: 20 } as const;
// The fourth segment of E-RWEB-09's path; no issue id is this word either.
const ALL_VOTES_SEGMENT = 'votes';

type PageInput = { deps: Deps; now: Date; t: TFunction; origin: string };

function segmentsOf(path: string): string[] {
  const bare = path !== '/' && path.endsWith('/') ? path.slice(0, -1) : path;
  return bare.slice(1).split('/');
}

async function readContext(input: PageInput) {
  const record = await resolveRecordContext(input.deps, input.now);
  return { ...record, log: input.deps.logger };
}

// E-RWEB-01.
async function personFundingPage(input: PageInput, slug: string): Promise<RecordPageResult> {
  const lower = slug.toLowerCase();
  if (lower !== slug) {
    return LOWER_SLUG.test(lower)
      ? { kind: 'redirect', location: `/c/${lower}/funding` }
      : NOT_FOUND;
  }
  if (!(await fundingVisible(input.deps, input.now))) {
    return NOT_FOUND;
  }
  // L-person-resolve through the person read's service, with no viewer.
  const person = await loadPersonDetail(input.deps, {
    idOrSlug: slug,
    viewerId: null,
    now: input.now,
  });
  if (person === null) {
    return NOT_FOUND;
  }
  if (person.slug !== slug) {
    return { kind: 'redirect', location: `/c/${person.slug}/funding` };
  }
  const money = await buildPersonMoney(input.deps.db, await readContext(input), person.id, {});
  if (money === 'not_found') {
    return NOT_FOUND;
  }
  const path = `/c/${person.slug}/funding`;
  const line =
    (await personFundingHeadLine(input.deps, input.now, person.id, input.t)) ??
    fundingGapLine(money, input.t);
  return {
    kind: 'page',
    meta: recordPageMeta({ name: person.name, path, line }, input.t, input.origin),
    data: {
      v: 1,
      route: 'person_funding',
      params: { slug: person.slug },
      mode: 'placeholder',
      data: money,
    },
  };
}

// E-RWEB-02.
async function committeePage(input: PageInput, fecId: string): Promise<RecordPageResult> {
  if (!COMMITTEE_ID.test(fecId)) {
    return NOT_FOUND;
  }
  const name = await committeePageName(input.deps, input.now, fecId);
  if (name === null) {
    return NOT_FOUND;
  }
  const detail = await buildCommitteeDetail(input.deps.db, await readContext(input), fecId);
  if (detail === 'not_found') {
    return NOT_FOUND;
  }
  return {
    kind: 'page',
    meta: committeePageMeta(
      { name, path: `/committees/${fecId}`, receipts: committeeReceipts(detail) },
      input.t,
      input.origin,
    ),
    data: { v: 1, route: 'committee', params: { fecId }, mode: 'placeholder', data: detail },
  };
}

/** E-RWEB-03 and E-RWEB-04: the method pages answer while either switch is on. */
async function methodPagesVisible(input: PageInput): Promise<boolean> {
  const [funding, records] = await Promise.all([
    fundingVisible(input.deps, input.now),
    recordsVisible(input.deps, input.now),
  ]);
  return funding || records;
}

/**
 * Which page under `/c/:slug/record` a path names: the Record section (E-RWEB-05), one issue's
 * votes (E-RWEB-06), the executive actions (E-RWEB-08) or all votes (E-RWEB-09).
 */
type RecordView =
  | { kind: 'record' }
  | { kind: 'issue'; issueId: string }
  | { kind: 'actions' }
  | { kind: 'all_votes' };

/** The sub-path of a record view, for its canonical path and its redirects. */
function recordRest(view: RecordView): string {
  switch (view.kind) {
    case 'record':
      return '/record';
    case 'issue':
      return `/record/${view.issueId}`;
    case 'actions':
      return `/record/${ACTIONS_SEGMENT}`;
    case 'all_votes':
      return `/record/${ALL_VOTES_SEGMENT}`;
  }
}

/** A record or measure path whose subject shows, before its data block. */
type RecordSubject =
  | { kind: 'shown_person'; id: string; slug: string; name: string; view: RecordView }
  | { kind: 'shown_measure'; slug: string; identifier: string };

/**
 * E-RWEB-05, E-RWEB-06 and E-RWEB-08: the person a record path names, with no viewer
 * (L-person-resolve through the person read's service): shown, a 301 to the lower-case or
 * survivor's same sub-path, or not found (unknown, roster-only, the Record section not shown by
 * E-REC-01's rule, or an unknown issue).
 */
async function recordPersonGate(
  input: PageInput,
  slug: string,
  view: RecordView,
): Promise<RecordPageResult | RecordSubject> {
  const rest = recordRest(view);
  const lower = slug.toLowerCase();
  if (lower !== slug) {
    return LOWER_SLUG.test(lower)
      ? { kind: 'redirect', location: `/c/${lower}${rest}` }
      : NOT_FOUND;
  }
  if (!(await recordsVisible(input.deps, input.now))) {
    return NOT_FOUND;
  }
  const person = await loadPersonDetail(input.deps, {
    idOrSlug: slug,
    viewerId: null,
    now: input.now,
  });
  if (person === null) {
    return NOT_FOUND;
  }
  if (person.slug !== slug) {
    return { kind: 'redirect', location: `/c/${person.slug}${rest}` };
  }
  if (!(await recordSectionShown(input.deps, input.now, person.id))) {
    return NOT_FOUND;
  }
  if (view.kind === 'issue' && !(await issueExists(input.deps, view.issueId))) {
    return NOT_FOUND;
  }
  return { kind: 'shown_person', id: person.id, slug: person.slug, name: person.name, view };
}

/**
 * E-RWEB-07: a measure path: shown, a 301 to the lower-case path, or not found (a slug outside
 * E-REC-03's rule, no such measure, or its body shown `off`).
 */
async function measureGate(
  input: PageInput,
  slug: string,
): Promise<RecordPageResult | RecordSubject> {
  const lower = slug.toLowerCase();
  if (!MEASURE_SLUG.test(lower) || lower.length > MEASURE_SLUG_MAX) {
    return NOT_FOUND;
  }
  if (lower !== slug) {
    return { kind: 'redirect', location: `/measures/${lower}` };
  }
  const identifier = await measurePageIdentifier(input.deps, input.now, slug);
  return identifier === null ? NOT_FOUND : { kind: 'shown_measure', slug, identifier };
}

/**
 * E-RWEB-08: the executive actions page, `noindex`, whose data block is the logged-out body of
 * E-REC-12's first page with every kind, built with no viewer.
 */
async function actionsPage(
  input: PageInput,
  gate: { id: string; slug: string; name: string },
): Promise<RecordPageResult> {
  const page = await listPersonExecutiveActions(input.deps.db, await readContext(input), {
    personId: gate.id,
    ...ACTIONS_FIRST_PAGE,
  });
  if (page === 'not_found') {
    return NOT_FOUND;
  }
  const path = `/c/${gate.slug}${recordRest({ kind: 'actions' })}`;
  return {
    kind: 'page',
    meta: {
      ...recordPageMeta({ name: gate.name, path }, input.t, input.origin),
      robots: 'noindex',
    },
    data: {
      v: 1,
      route: 'person_record_actions',
      params: { slug: gate.slug },
      mode: 'placeholder',
      data: page,
    },
  };
}

/**
 * E-RWEB-09: the page of all votes, `noindex`, whose data block is the logged-out body of
 * E-REC-16's first page.
 */
async function allVotesPage(
  input: PageInput,
  gate: { id: string; slug: string; name: string },
): Promise<RecordPageResult> {
  const page = await buildPersonVotesPage(input.deps.db, await readContext(input), {
    id: gate.id,
    ...ALL_VOTES_FIRST_PAGE,
  });
  if (page === 'not_found') {
    return NOT_FOUND;
  }
  const path = `/c/${gate.slug}${recordRest({ kind: 'all_votes' })}`;
  return {
    kind: 'page',
    meta: {
      ...recordPageMeta({ name: gate.name, path }, input.t, input.origin),
      robots: 'noindex',
    },
    data: {
      v: 1,
      route: 'person_record_votes',
      params: { slug: gate.slug },
      mode: 'placeholder',
      data: page,
    },
  };
}

/**
 * The answer for a record or measure path (E-RWEB-05 to E-RWEB-09): a redirect or not found as the
 * gate answered, else the page whose data block is the logged-out body of E-REC-01, E-REC-02's
 * first page, E-REC-12's first page or E-REC-03 (D-949), built with no viewer under the switches,
 * holds and overrides in force.
 */
async function subjectPage(
  input: PageInput,
  gate: RecordPageResult | RecordSubject,
): Promise<RecordPageResult> {
  if (gate.kind === 'shown_measure') {
    return measurePage(input, gate.slug, gate.identifier);
  }
  if (gate.kind !== 'shown_person') {
    return gate;
  }
  const { view } = gate;
  if (view.kind === 'actions') {
    return actionsPage(input, gate);
  }
  if (view.kind === 'all_votes') {
    return allVotesPage(input, gate);
  }
  const ctx = await readContext(input);
  const record = await buildPersonRecord(input.deps.db, input.deps, ctx, {
    id: gate.id,
    viewerId: null,
    now: input.now,
  });
  if (record === 'not_found') {
    return NOT_FOUND;
  }
  if (view.kind === 'record') {
    const path = `/c/${gate.slug}/record`;
    const line =
      (await personRecordHeadLine(input.deps, input.now, gate.id, input.t)) ??
      recordGapLine(record, input.t);
    return {
      kind: 'page',
      meta: recordPageMeta({ name: gate.name, path, line }, input.t, input.origin),
      data: {
        v: 1,
        route: 'person_record',
        params: { slug: gate.slug },
        mode: 'placeholder',
        data: record,
      },
    };
  }
  const page = await buildVoteRowsPage(input.deps.db, ctx, {
    id: gate.id,
    issueId: view.issueId,
    ...VOTES_FIRST_PAGE,
  });
  if (page === 'not_found') {
    return NOT_FOUND;
  }
  const topic = record.topics.find((item) => item.issueId === view.issueId) ?? null;
  const path = `/c/${gate.slug}${recordRest(view)}`;
  const line =
    topic === null || topic.listedCount === 0
      ? null
      : topicRecordLine({ count: topic.listedCount, topic: topic.topicName }, input.t);
  return {
    kind: 'page',
    meta: recordPageMeta({ name: gate.name, path, line }, input.t, input.origin),
    data: {
      v: 1,
      route: 'person_record_issue',
      params: { slug: gate.slug, issueId: view.issueId },
      mode: 'placeholder',
      data: page,
    },
  };
}

// E-RWEB-07.
async function measurePage(
  input: PageInput,
  slug: string,
  identifier: string,
): Promise<RecordPageResult> {
  const detail = await buildMeasureDetail(input.deps.db, await readContext(input), slug);
  if (detail === 'not_found') {
    return NOT_FOUND;
  }
  const votedOn = detail.rollCalls.reduce<string | null>(
    (newest, rollCall) => (newest === null || rollCall.date > newest ? rollCall.date : newest),
    null,
  );
  return {
    kind: 'page',
    meta: measurePageMeta(
      { identifier, path: `/measures/${slug}`, title: detail.title, votedOn },
      input.t,
      input.origin,
    ),
    data: { v: 1, route: 'measure', params: { slug }, mode: 'placeholder', data: detail },
  };
}

// E-RWEB-03.
async function howWeCountPage(input: PageInput): Promise<RecordPageResult> {
  if (!(await methodPagesVisible(input))) {
    return NOT_FOUND;
  }
  const ctx = await readContext(input);
  const [money, rubric] = await Promise.all([
    buildMoneyMethod(input.deps.db, ctx),
    buildRubric(input.deps.db, ctx),
  ]);
  if (money === 'not_found' && rubric === 'not_found') {
    return NOT_FOUND;
  }
  return {
    kind: 'page',
    meta: methodPageMeta({ page: 'how_we_count', path: '/how-we-count' }, input.t, input.origin),
    data: {
      v: 1,
      route: 'how_we_count',
      params: {},
      mode: 'placeholder',
      data: {
        money: money === 'not_found' ? null : money,
        rubric: rubric === 'not_found' ? null : rubric,
      },
    },
  };
}

// E-RWEB-04.
async function correctionsPage(input: PageInput): Promise<RecordPageResult> {
  if (!(await methodPagesVisible(input))) {
    return NOT_FOUND;
  }
  const page = await listCorrections(
    input.deps.db,
    await resolveRecordContext(input.deps, input.now),
    CORRECTIONS_FIRST_PAGE,
  );
  if (page === 'not_found') {
    return NOT_FOUND;
  }
  return {
    kind: 'page',
    meta: methodPageMeta({ page: 'corrections', path: '/corrections' }, input.t, input.origin),
    data: { v: 1, route: 'corrections', params: {}, mode: 'placeholder', data: page },
  };
}

/**
 * The answer for a path of the `record_page` class: the page, a 301 (an upper-case slug,
 * a merged person) or not found (the switch off, the subject missing). The query string is never
 * read.
 */
export async function resolveRecordPage(input: PageInput, path: string): Promise<RecordPageResult> {
  const segments = segmentsOf(path);
  const [first, second, third] = segments;
  if (segments.length === 3 && first === 'c' && third === 'funding' && second !== undefined) {
    return personFundingPage(input, second);
  }
  const issueId = segments[3];
  if (first === 'c' && third === 'record' && second !== undefined) {
    if (segments.length === 3) {
      return subjectPage(input, await recordPersonGate(input, second, { kind: 'record' }));
    }
    // E-RWEB-08 before E-RWEB-06: `actions` is the executive actions page, never an issue id.
    if (segments.length === 4 && issueId === ACTIONS_SEGMENT) {
      return subjectPage(input, await recordPersonGate(input, second, { kind: 'actions' }));
    }
    // E-RWEB-09, as the line above: `votes` is the page of all votes.
    if (segments.length === 4 && issueId === ALL_VOTES_SEGMENT) {
      return subjectPage(input, await recordPersonGate(input, second, { kind: 'all_votes' }));
    }
    if (segments.length === 4 && issueId !== undefined) {
      return subjectPage(input, await recordPersonGate(input, second, { kind: 'issue', issueId }));
    }
  }
  if (segments.length === 2 && first === 'measures' && second !== undefined) {
    return subjectPage(input, await measureGate(input, second));
  }
  if (segments.length === 2 && first === 'committees' && second !== undefined) {
    return committeePage(input, second);
  }
  if (segments.length === 1 && first === 'how-we-count') {
    return howWeCountPage(input);
  }
  if (segments.length === 1 && first === 'corrections') {
    return correctionsPage(input);
  }
  return NOT_FOUND;
}
