// `records-notice-list --body <key>` (PIPE-records-notice-list): the published contact of every
// current member of one body and of its clerk, for a go-live notice run started by hand (D-588).
// The contact columns are read here and nowhere else, in memory only, from the newest stored
// edition of the raw dataset file; every other column is dropped as each record is parsed (D-084).
import { Readable } from 'node:stream';
import { SOURCE_URL_MAX, assertNever, parseSafeUrl } from '@citizenrun/shared';
import { parseBodyKey } from '@citizenrun/shared/record';
import { bucketKeys } from '../lib/bucket.ts';
import { readDelimited } from '../lib/csv.ts';
import { loadRecordsBodies } from '../lib/data-files-records.ts';
import type { RecordsBodyEntry } from '../lib/data-files-records.ts';
import { dataDir } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';
import { CONGRESS_DATASET, CONGRESS_REQUIRED, LEGISLATORS_FILE } from '../sources/congress.ts';
import { OPENSTATES_DATASET, OPENSTATES_HEADER } from '../sources/openstates.ts';
import {
  NoticeListError,
  noticeRunId,
  splitAddress,
  writeNoticeList,
} from './notice-list-common.ts';
import type { NoticeContactRow } from './notice-list-common.ts';

type BodyEntry = RecordsBodyEntry;

export type MemberContact = {
  personKey: string;
  email: string | null;
  webFormUrl: string | null;
  postal: string[] | null;
};

/** The congress-legislators columns read here, besides the ones PIPE-known-bodies requires. */
const CONGRESS_CONTACT_COLUMNS = ['contact_form', 'address'] as const;
const CONGRESS_HEADER: readonly string[] = [...CONGRESS_REQUIRED, ...CONGRESS_CONTACT_COLUMNS];
const BIOGUIDE = /^[A-Z]\d{6}$/;
const OPENSTATES_PERSON = /^ocd-person\/[0-9a-f-]{36}$/;
const EMAIL = /^[^\s@;,<>"]+@[^\s@;,<>"]+\.[^\s@;,<>"]+$/;
const EMAIL_MAX = 254;
const DATASET_EDITION = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,199}$/;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function orNull(value: string | undefined): string | null {
  const trimmed = (value ?? '').trim();
  return trimmed === '' ? null : trimmed;
}

/** A published contact form: https only, an `http://` form upgraded first (08 7.1 rule 9). */
function contactFormOf(raw: string | undefined): string | null {
  const value = orNull(raw);
  if (value === null) {
    return null;
  }
  const upgraded = /^http:\/\//i.test(value) ? `https://${value.slice('http://'.length)}` : value;
  return parseSafeUrl(upgraded, SOURCE_URL_MAX)?.url ?? null;
}

/** The first address of an email cell that has the shape of one; null when none has. */
function emailOf(raw: string | undefined): string | null {
  const value = orNull(raw);
  if (value === null) {
    return null;
  }
  const first = value.split(/[;,\s]+/).find((part) => part.length <= EMAIL_MAX && EMAIL.test(part));
  return first ?? null;
}

/**
 * The delivery of one member's row, in 12b's order: `email`, then `web_form`, then `post`, then
 * `no_address`. Exactly the delivery's contact field is set; a `no_address` row carries none.
 */
export function deliveryFor(c: MemberContact): Omit<NoticeContactRow, 'line'> {
  const base = {
    addressee: 'member',
    person_key: c.personKey,
    entity_key: null,
    issue_id: null,
    email: null,
    web_form_url: null,
    postal_address: null,
  } as const;
  if (c.email !== null) {
    return { ...base, delivery: 'email', email: c.email };
  }
  if (c.webFormUrl !== null) {
    return { ...base, delivery: 'web_form', web_form_url: c.webFormUrl };
  }
  if (c.postal !== null && c.postal.length > 0) {
    return { ...base, delivery: 'post', postal_address: [...c.postal] };
  }
  return { ...base, delivery: 'no_address' };
}

/** The clerk's row: `web_form` with the body's `clerk_contact_url`, or `no_address` when it is null. */
export function clerkRow(clerkContactUrl: string | null): Omit<NoticeContactRow, 'line'> {
  const base = {
    addressee: 'clerk',
    person_key: null,
    entity_key: null,
    issue_id: null,
    email: null,
    web_form_url: null,
    postal_address: null,
  } as const;
  return clerkContactUrl === null
    ? { ...base, delivery: 'no_address' }
    : { ...base, delivery: 'web_form', web_form_url: clerkContactUrl };
}

/** The newest stored edition's bytes of `datasets/<dataset>/<edition>/<file>`, or null when none is stored. */
async function newestDatasetFile(
  ctx: RunContext,
  dataset: string,
  file: string,
): Promise<Uint8Array | null> {
  const prefix = bucketKeys.datasetPrefix(dataset);
  const editions: string[] = [];
  for await (const info of ctx.bucket.list(prefix)) {
    const rest = info.key.slice(prefix.length).split('/');
    const [edition = '', name = ''] = rest;
    if (rest.length === 2 && name === file && DATASET_EDITION.test(edition)) {
      editions.push(edition);
    }
  }
  const newest = editions.sort(byteOrder).at(-1);
  return newest === undefined
    ? null
    : ctx.bucket.getBytes(bucketKeys.dataset(dataset, newest, file));
}

type Source = {
  readonly dataset: string;
  readonly file: string;
  readonly header: readonly string[];
  /** The member of one parsed row, or null when the row is not one of the body's members. */
  readonly memberOf: (cell: (column: string) => string) => MemberContact | null;
};

function congressSource(chamber: 'house' | 'senate'): Source {
  const type = chamber === 'house' ? 'rep' : 'sen';
  return {
    dataset: CONGRESS_DATASET,
    file: LEGISLATORS_FILE,
    header: CONGRESS_HEADER,
    memberOf(cell) {
      const bioguide = cell('bioguide_id').trim();
      if (cell('type').trim() !== type || !BIOGUIDE.test(bioguide)) {
        return null;
      }
      return {
        personKey: `bioguide:${bioguide}`,
        email: null, // the file publishes no email
        webFormUrl: contactFormOf(cell('contact_form')),
        postal: splitAddress(orNull(cell('address'))),
      };
    },
  };
}

function openStatesSource(state: string, chamber: 'lower' | 'upper' | 'legislature'): Source {
  return {
    dataset: OPENSTATES_DATASET,
    file: `${state.toLowerCase()}.csv`,
    header: OPENSTATES_HEADER,
    memberOf(cell) {
      const id = cell('id').trim();
      if (cell('current_chamber').trim() !== chamber || !OPENSTATES_PERSON.test(id)) {
        return null;
      }
      return {
        personKey: `openstates:${id}`,
        email: emailOf(cell('email')),
        webFormUrl: null, // the file publishes no contact form
        postal:
          splitAddress(orNull(cell('capitol_address'))) ??
          splitAddress(orNull(cell('district_address'))),
      };
    },
  };
}

/** Where a body's members are published; a body no published file covers is refused. */
function sourceFor(body: BodyEntry): Source {
  const parsed = parseBodyKey(body.key);
  if (body.tier === 'congress' && parsed?.scope === 'US') {
    if (parsed.chamber === 'house' || parsed.chamber === 'senate') {
      return congressSource(parsed.chamber);
    }
  }
  if (body.tier !== 'state' || parsed === null || body.state === null) {
    throw new NoticeListError('notice_list.unsupported_body');
  }
  switch (parsed.chamber) {
    case 'house':
    case 'assembly':
      return openStatesSource(body.state, 'lower');
    case 'senate':
      return openStatesSource(body.state, 'upper');
    case 'legislature':
      return openStatesSource(body.state, 'legislature');
    default:
      return assertNever(parsed.chamber);
  }
}

/**
 * The published contacts of the body's current members, in person-key byte order, one per person,
 * from the newest stored edition of the raw dataset file (never through 08's readers, which drop
 * these columns). Only the named columns leave the parse. A header that lacks a required column
 * fails with `notice_list.header_mismatch`; a file not stored fails with
 * `notice_list.dataset_missing`. Nothing is fetched.
 */
export async function readMemberContacts(
  ctx: RunContext,
  body: BodyEntry,
): Promise<MemberContact[]> {
  const source = sourceFor(body);
  const bytes = await newestDatasetFile(ctx, source.dataset, source.file);
  if (bytes === null) {
    throw new NoticeListError('notice_list.dataset_missing');
  }
  const members = new Map<string, MemberContact>();
  let index: ReadonlyMap<string, number> | null = null;
  for await (const { record } of readDelimited(Readable.from([Buffer.from(bytes)]), {
    delimiter: ',',
    header: true,
    encoding: 'utf8',
  })) {
    if (index === null) {
      const header = record.map((name) => name.trim());
      if (source.header.some((name) => !header.includes(name))) {
        throw new NoticeListError('notice_list.header_mismatch');
      }
      index = new Map(source.header.map((name) => [name, header.indexOf(name)] as const));
      continue;
    }
    const at = index;
    const member = source.memberOf((column) => {
      const position = at.get(column);
      return position === undefined ? '' : (record[position] ?? '');
    });
    if (member !== null && !members.has(member.personKey)) {
      members.set(member.personKey, member);
    }
  }
  if (index === null) {
    throw new NoticeListError('notice_list.header_mismatch');
  }
  return [...members.values()].sort((a, b) => byteOrder(a.personKey, b.personKey));
}

/**
 * One go-live notice list: the members in person-key byte order, then the clerk, written to the
 * run's private file of kind `body_go_live`, the run id from `ctx.now`. A body key not in
 * `bodies.yaml` is refused with `notice_list.unknown_body` (exit 2) and nothing is written. The
 * body's stage is not checked (D-588).
 */
export async function runRecordsNoticeList(
  ctx: RunContext,
  bodyKey: string,
  opts: { dataDir?: string } = {},
): Promise<{ runId: string; key: string; rows: number }> {
  const bodies = loadRecordsBodies(opts.dataDir ?? dataDir()) ?? [];
  const body = bodies.find((entry) => entry.key === bodyKey);
  if (body === undefined) {
    throw new NoticeListError('notice_list.unknown_body');
  }
  const members = await readMemberContacts(ctx, body);
  const rows = [...members.map(deliveryFor), clerkRow(body.clerk_contact_url)];
  const runId = noticeRunId(ctx.now);
  const { key } = await writeNoticeList(ctx, 'body_go_live', runId, rows, body.key);
  return { runId, key, rows: rows.length };
}
