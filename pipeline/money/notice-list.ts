// `money-notice-list` (PIPE-money-notice-list): the FEC registration address of every committee
// listed on an issue's money list, for a committee notice run started by hand (D-588). The
// committee master file is read by position, keeping only the committee id and the
// address fields of the wanted committees; the treasurer's name is never read (D-084). No vote,
// label or claim is read here.
import { createHash } from 'node:crypto';
import { createInterface } from 'node:readline';
import { gunzipSync } from 'node:zlib';
import {
  BEntityTopicLinkSchema,
  KindManifestSchema,
  KindPointerSchema,
} from '@citizenrun/shared/kinds';
import { BucketJsonError, bucketKeys } from '../lib/bucket.ts';
import { loadSources } from '../lib/data-files.ts';
import { dataDir } from '../lib/paths.ts';
import { readZipSequential } from '../lib/zip-stream.ts';
import type { RunContext } from '../lib/runner.ts';
import { NoticeListError, noticeRunId, writeNoticeList } from '../records/notice-list-common.ts';
import type { NoticeContactRow } from '../records/notice-list-common.ts';
import { columnsOf } from './bulk-format.ts';
import { moneyPointerKey } from './bundle-rows.ts';

export type CommitteeAddress = {
  committeeId: string;
  street1: string | null;
  street2: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
};

type TopicLink = { entityKey: string; issueId: string };

const FEC_CM_DATASET = 'fec-cm';
/** The committee master file of a cycle: `cm<yy>.zip`, one pipe-delimited member, no header. */
const CM_FILE = /^cm(\d{2})\.zip$/;
const DATASET_EDITION = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,199}$/;
/** The fields kept, by their names in the dataset's verified field list (`data/sources.yaml`). */
const KEPT = ['CMTE_ID', 'CMTE_ST1', 'CMTE_ST2', 'CMTE_CITY', 'CMTE_ST', 'CMTE_ZIP'] as const;
const FEC_ENTITY = /^fec:(C\d{8})$/;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function cleaned(value: string | undefined): string | null {
  const text = (value ?? '').replace(/\s+/g, ' ').trim();
  return text === '' ? null : text;
}

/**
 * A committee's row: `post` with `[street1, street2 when set, "<CITY>, <ST> <ZIP>"]` when the
 * street line, city, state and ZIP code are all set, otherwise `no_address`. Never an email (the
 * FEC files carry none) and never a name: the send job addresses the committee from its entity row.
 */
export function committeeRow(
  link: { entityKey: string; issueId: string },
  a: CommitteeAddress | null,
): Omit<NoticeContactRow, 'line'> {
  const base = {
    addressee: 'committee',
    person_key: null,
    entity_key: link.entityKey,
    issue_id: link.issueId,
    email: null,
    web_form_url: null,
    postal_address: null,
  } as const;
  if (a === null || a.street1 === null || a.city === null || a.state === null || a.zip === null) {
    return { ...base, delivery: 'no_address' };
  }
  const lines = [a.street1, ...(a.street2 === null ? [] : [a.street2])];
  return {
    ...base,
    delivery: 'post',
    postal_address: [...lines, `${a.city}, ${a.state} ${a.zip}`],
  };
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * The `entity_topic_links` rows with status `listed` of the newest published `money` bundle named
 * by its pointer, one per (entity, issue), sorted by entity key then issue id. No pointer, a bundle
 * without the file (a revision before the topic lists) or no listed row gives an empty list. A
 * manifest, file or row that does not match its schema or hash fails with
 * `notice_list.money_bundle_invalid`.
 */
export async function readListedCommittees(ctx: RunContext): Promise<TopicLink[]> {
  const pointer = await ctx.bucket.readIndexFile(moneyPointerKey(), KindPointerSchema);
  if (pointer === null || pointer.kind !== 'money') {
    return [];
  }
  let manifest;
  try {
    manifest = await ctx.bucket.getJson(pointer.manifest, KindManifestSchema);
  } catch (error) {
    if (error instanceof BucketJsonError) {
      throw new NoticeListError('notice_list.money_bundle_invalid');
    }
    throw error;
  }
  if (manifest === null || manifest.kind !== 'money' || manifest.version !== pointer.version) {
    throw new NoticeListError('notice_list.money_bundle_invalid');
  }
  const links = new Map<string, TopicLink>();
  for (const entry of manifest.files.filter((file) => file.name === 'entity_topic_links')) {
    const bytes = await ctx.bucket.getBytes(bucketKeys.bundleFile(manifest.version, entry.path));
    if (bytes === null || sha256Hex(bytes) !== entry.sha256) {
      throw new NoticeListError('notice_list.money_bundle_invalid');
    }
    for (const line of gunzipSync(bytes).toString('utf8').split('\n')) {
      if (line === '') {
        continue;
      }
      let value: unknown;
      try {
        value = JSON.parse(line);
      } catch {
        throw new NoticeListError('notice_list.money_bundle_invalid');
      }
      const parsed = BEntityTopicLinkSchema.safeParse(value);
      if (!parsed.success) {
        throw new NoticeListError('notice_list.money_bundle_invalid');
      }
      const row = parsed.data;
      if (row.status === 'listed' && !links.has(row.source_key)) {
        links.set(row.source_key, { entityKey: row.entity_key, issueId: row.issue_id });
      }
    }
  }
  return [...links.values()].sort(
    (a, b) => byteOrder(a.entityKey, b.entityKey) || byteOrder(a.issueId, b.issueId),
  );
}

/** The key of the newest stored edition of the latest cycle's committee master file; null when none is stored. */
async function newestCmKey(ctx: RunContext): Promise<string | null> {
  const prefix = bucketKeys.datasetPrefix(FEC_CM_DATASET);
  let best: { file: string; edition: string } | null = null;
  for await (const info of ctx.bucket.list(prefix)) {
    const rest = info.key.slice(prefix.length).split('/');
    const [edition = '', file = ''] = rest;
    if (rest.length !== 2 || !CM_FILE.test(file) || !DATASET_EDITION.test(edition)) {
      continue;
    }
    // Two-digit cycles of one century order as text: the greatest file is the latest cycle.
    const fileOrder = best === null ? 1 : byteOrder(file, best.file);
    if (
      best === null ||
      fileOrder > 0 ||
      (fileOrder === 0 && byteOrder(edition, best.edition) > 0)
    ) {
      best = { file, edition };
    }
  }
  return best === null ? null : bucketKeys.dataset(FEC_CM_DATASET, best.edition, best.file);
}

/** The values at `positions` of one pipe-delimited line of `fieldCount` fields; null for another count. Other fields are skipped, never sliced. */
function fieldsAt(
  line: string,
  fieldCount: number,
  positions: ReadonlySet<number>,
): Map<number, string> | null {
  const kept = new Map<number, string>();
  let start = 0;
  let field = 0;
  for (;;) {
    const bar = line.indexOf('|', start);
    const end = bar === -1 ? line.length : bar;
    if (positions.has(field)) {
      kept.set(field, line.slice(start, end));
    }
    field += 1;
    if (bar === -1) {
      break;
    }
    start = bar + 1;
  }
  return field === fieldCount ? kept : null;
}

/**
 * The registration address of each wanted committee, streamed from the newest stored `fec-cm`
 * file (a zip of one pipe-delimited member with no header). Only CMTE_ID and the five address
 * fields are kept, at the positions of the dataset's verified field list; the treasurer's field is
 * never sliced out of its line. A file not stored fails with `notice_list.dataset_missing`, a line
 * with another field count with `notice_list.cm_format`.
 */
export async function readCommitteeAddresses(
  ctx: RunContext,
  committeeIds: ReadonlySet<string>,
  opts: { dataDir?: string } = {},
): Promise<Map<string, CommitteeAddress>> {
  const found = new Map<string, CommitteeAddress>();
  if (committeeIds.size === 0) {
    return found;
  }
  const entry = (await loadSources(opts.dataDir ?? dataDir())).find(
    (source) => source.id === FEC_CM_DATASET,
  );
  const fields = entry?.fields;
  if (fields === undefined) {
    throw new NoticeListError('notice_list.cm_format');
  }
  const at = columnsOf(fields, KEPT);
  const positions = new Set(Object.values(at));
  const key = await newestCmKey(ctx);
  const stream = key === null ? null : await ctx.bucket.getStream(key);
  if (stream === null) {
    throw new NoticeListError('notice_list.dataset_missing');
  }
  const seen = { member: false, badLine: false };
  try {
    await readZipSequential(stream.body, async (name, open) => {
      if (seen.member || !name.toLowerCase().endsWith('.txt')) {
        return 'skip';
      }
      seen.member = true;
      const lines = createInterface({ input: open(), crlfDelay: Infinity });
      try {
        for await (const raw of lines) {
          const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
          if (line === '') {
            continue;
          }
          const values = fieldsAt(line, fields.length, positions);
          if (values === null) {
            seen.badLine = true;
            return 'stop';
          }
          const committeeId = (values.get(at.CMTE_ID) ?? '').trim();
          if (!committeeIds.has(committeeId) || found.has(committeeId)) {
            continue;
          }
          found.set(committeeId, {
            committeeId,
            street1: cleaned(values.get(at.CMTE_ST1)),
            street2: cleaned(values.get(at.CMTE_ST2)),
            city: cleaned(values.get(at.CMTE_CITY)),
            state: cleaned(values.get(at.CMTE_ST)),
            zip: cleaned(values.get(at.CMTE_ZIP)),
          });
        }
      } finally {
        lines.close();
      }
      return 'consume';
    });
  } finally {
    stream.body.destroy();
  }
  if (!seen.member || seen.badLine) {
    throw new NoticeListError('notice_list.cm_format');
  }
  return found;
}

/**
 * One committee notice list: a row for each listed (committee, issue), written to the run's
 * private file of kind `committee_listed`, the run id from `ctx.now`. With no listed committee it
 * writes nothing, logs `notice_list.empty` and returns `key: null`.
 */
export async function runMoneyNoticeList(
  ctx: RunContext,
  opts: { dataDir?: string } = {},
): Promise<{ runId: string; key: string | null; rows: number }> {
  const runId = noticeRunId(ctx.now);
  const links = await readListedCommittees(ctx);
  if (links.length === 0) {
    ctx.log.info('notice_list.empty', { kind: 'committee_listed', runId });
    return { runId, key: null, rows: 0 };
  }
  const idOf = (entityKey: string): string | null => FEC_ENTITY.exec(entityKey)?.[1] ?? null;
  const ids = new Set(links.map((link) => idOf(link.entityKey)).filter((id) => id !== null));
  const addresses = await readCommitteeAddresses(ctx, ids, opts);
  const rows = links.map((link) => {
    const id = idOf(link.entityKey);
    return committeeRow(link, id === null ? null : (addresses.get(id) ?? null));
  });
  const { key } = await writeNoticeList(ctx, 'committee_listed', runId, rows, 'committees');
  return { runId, key, rows: rows.length };
}
