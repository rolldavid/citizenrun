// The record pages (E-RWEB-01 to E-RWEB-04, D-949): the shell for everyone, indexed, with head tags
// from the meta builders and a page-data block holding the exact logged-out body of the screen's
// `/v1` read, rebuilt on every request under the switches, holds and overrides in force. The
// values come from the funding, record and people services only; nothing here reads a table.
import { committeePageMeta, methodPageMeta, recordPageMeta } from '@citizenrun/shared';
import type { PublicPageMeta, RecordPageData, TFunction } from '@citizenrun/shared';
import type { Deps } from '../deps.ts';
import { buildCommitteeDetail } from '../services/funding/committee.ts';
import { buildMoneyMethod } from '../services/funding/method.ts';
import { buildPersonMoney } from '../services/funding/person-money.ts';
import { committeePageName, fundingVisible } from '../services/funding/web-status.ts';
import { loadPersonDetail } from '../services/people/get-person.ts';
import { resolveRecordContext } from '../services/records/context.ts';
import { listCorrections } from '../services/records/corrections.ts';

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
// The first page of E-REC-06, as the screen reads it.
const CORRECTIONS_FIRST_PAGE = { limit: 20 } as const;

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
  return {
    kind: 'page',
    meta: recordPageMeta({ name: person.name, path }, input.t, input.origin),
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
    meta: committeePageMeta({ name, path: `/committees/${fecId}` }, input.t, input.origin),
    data: { v: 1, route: 'committee', params: { fecId }, mode: 'placeholder', data: detail },
  };
}

// E-RWEB-03.
async function howWeCountPage(input: PageInput): Promise<RecordPageResult> {
  if (!(await fundingVisible(input.deps, input.now))) {
    return NOT_FOUND;
  }
  const money = await buildMoneyMethod(input.deps.db, await readContext(input));
  if (money === 'not_found') {
    return NOT_FOUND;
  }
  return {
    kind: 'page',
    meta: methodPageMeta({ page: 'how_we_count', path: '/how-we-count' }, input.t, input.origin),
    data: { v: 1, route: 'how_we_count', params: {}, mode: 'placeholder', data: { money } },
  };
}

// E-RWEB-04.
async function correctionsPage(input: PageInput): Promise<RecordPageResult> {
  if (!(await fundingVisible(input.deps, input.now))) {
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
