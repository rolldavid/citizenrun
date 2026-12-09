// GovInfo bill status (PIPE-records-congress step 5): titles, text versions with their
// codes and dates, the actions' recorded votes, sponsors and cosponsors by bioguide id, policy
// area, subjects and CRS summaries. A sponsor's name, party and state are never copied out, and
// no sponsor reaches a model (INV-72).
import type { Readable } from 'node:stream';
import { congressMeasureKey, congressMeasureTypeOf } from '@citizenrun/shared/record';
import type { CongressMeasureType, MeasureType } from '@citizenrun/shared/record';
import { load } from 'cheerio';
import type { RunContext } from '../lib/runner.ts';
import { parseXml } from '../lib/xml.ts';
import { ZipEntryMissingError, openZipEntry } from '../lib/zip.ts';
import { readZipSequential } from '../lib/zip-stream.ts';
import { DatasetUnavailableError, datasetTempFile, ensureDatasetFile } from './dataset.ts';
import { ensureNewestEdition } from './voteview-edition.ts';

export const SOURCE_IDS = ['govinfo-billstatus', 'govinfo-bills'] as const;

/** The 119th Congress's status zips are about 52 MB in all; one type's zip stays under this. */
const BILLSTATUS_MAX_BYTES = 200_000_000;

export function billStatusZipUrl(congress: number, type: CongressMeasureType): string {
  const c = String(congress);
  return `https://www.govinfo.gov/bulkdata/BILLSTATUS/${c}/${type}/BILLSTATUS-${c}-${type}.zip`;
}

export function billStatusFileName(
  congress: number,
  type: CongressMeasureType,
  number: number,
): string {
  return `BILLSTATUS-${String(congress)}${type}${String(number)}.xml`;
}

/**
 * The element paths read, verified against the saved files and recorded as the
 * `govinfo-billstatus` entry's `fields`. The recorded vote's date is its action's `actionDate`,
 * because the vote's own `date` is a UTC instant that can fall on the next day.
 */
export const BILLSTATUS_PATHS: readonly string[] = [
  'billStatus/bill/congress',
  'billStatus/bill/type',
  'billStatus/bill/number',
  'billStatus/bill/title',
  'billStatus/bill/titles/item/titleType',
  'billStatus/bill/titles/item/title',
  'billStatus/bill/textVersions/item/type',
  'billStatus/bill/textVersions/item/date',
  'billStatus/bill/textVersions/item/formats/item/url',
  'billStatus/bill/actions/item/actionDate',
  'billStatus/bill/actions/item/recordedVotes/recordedVote/chamber',
  'billStatus/bill/actions/item/recordedVotes/recordedVote/congress',
  'billStatus/bill/actions/item/recordedVotes/recordedVote/sessionNumber',
  'billStatus/bill/actions/item/recordedVotes/recordedVote/rollNumber',
  'billStatus/bill/policyArea/name',
  'billStatus/bill/subjects/legislativeSubjects/item/name',
  'billStatus/bill/summaries/summary/actionDate',
  'billStatus/bill/summaries/summary/versionCode',
  'billStatus/bill/summaries/summary/text',
];

/**
 * The sponsor paths read beside BILLSTATUS_PATHS, verified against the saved
 * files of the 118th and 119th Congresses: the bill's own sponsors and cosponsors, never an
 * amendment's.
 */
export const BILLSTATUS_SPONSOR_PATHS: readonly string[] = [
  'billStatus/bill/sponsors/item/bioguideId',
  'billStatus/bill/cosponsors/item/bioguideId',
  'billStatus/bill/cosponsors/item/sponsorshipWithdrawnDate',
];

/** The printed identifier prefix of each Congress measure type. */
const IDENTIFIER_PREFIX: Readonly<Record<CongressMeasureType, string>> = {
  hr: 'H.R.',
  s: 'S.',
  hres: 'H.Res.',
  sres: 'S.Res.',
  hjres: 'H.J.Res.',
  sjres: 'S.J.Res.',
  hconres: 'H.Con.Res.',
  sconres: 'S.Con.Res.',
};

/** "H.J.Res. 35" for `hjres` 35. */
export function measureIdentifier(type: CongressMeasureType, number: number): string {
  return `${IDENTIFIER_PREFIX[type]} ${String(number)}`;
}

/** The type of the official title as introduced, in `titles`. */
const OFFICIAL_TITLE_TYPE = 'Official Title as Introduced';

/**
 * A text version: `code` from the text file's name, lower-cased; `date` YYYY-MM-DD, or null when
 * the file gives none (GovInfo leaves the enrolled bill's date empty).
 */
export type BillTextVersion = { code: string; date: string | null; label: string };
export type RecordedVote = {
  chamber: 'House' | 'Senate';
  congress: number;
  session: number;
  rollNumber: number;
  date: string;
};
export type BillSponsor = { bioguide: string; role: 'primary' | 'co' };
export type BillStatus = {
  measureKey: string;
  /** "H.R. 1834". */
  identifier: string;
  measureType: MeasureType;
  /** The bill's sponsors, then its cosponsors that were not withdrawn, each person once. */
  sponsors: readonly BillSponsor[];
  title: string;
  officialTitle: string | null;
  versions: readonly BillTextVersion[];
  recordedVotes: readonly RecordedVote[];
  policyArea: string | null;
  subjects: readonly string[];
  summaries: readonly { date: string; versionCode: string | null; text: string }[];
};

/** What a parse or a load skipped. */
export type BillStatusCounts = {
  version_no_code: number;
  version_no_date: number;
  bad_recorded_vote: number;
  missing: number;
  billstatus_shape: number;
};

export function emptyBillStatusCounts(): BillStatusCounts {
  return {
    version_no_code: 0,
    version_no_date: 0,
    bad_recorded_vote: 0,
    missing: 0,
    billstatus_shape: 0,
  };
}

/** A file without a required path, or for another measure: the measure fails. */
export class BillStatusShapeError extends Error {
  override readonly name = 'BillStatusShapeError';
  readonly code = 'billstatus_shape';
  readonly path: string;

  constructor(path: string) {
    super(`billstatus_shape: ${path}`);
    this.path = path;
  }
}

type XmlNode = Record<string, unknown>;

function isNode(value: unknown): value is XmlNode {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** An element that may repeat, as a list. */
function list(value: unknown): unknown[] {
  if (value === undefined || value === null || value === '') {
    return [];
  }
  return Array.isArray(value) ? value : [value];
}

/** An element's text: a string, or the `#text` of an element with attributes. */
function textOf(value: unknown): string | null {
  if (typeof value === 'string') {
    return value;
  }
  if (isNode(value) && typeof value['#text'] === 'string') {
    return value['#text'];
  }
  return null;
}

function required(node: XmlNode, name: string, path: string): unknown {
  if (!(name in node)) {
    throw new BillStatusShapeError(path);
  }
  return node[name];
}

const ISO_DAY = /^(\d{4}-\d{2}-\d{2})/;

function dayOf(value: string | null): string | null {
  return value === null ? null : (ISO_DAY.exec(value.trim())?.[1] ?? null);
}

/** HTML of a CRS summary as plain text: tags removed, entities decoded, one line per block. */
export function summaryText(html: string): string {
  const withBreaks = html.replace(/<\/(p|li|div|h[1-6]|ul|ol|table|tr)\s*>|<br\s*\/?>/gi, '$&\n');
  const text = load(withBreaks, null, false).text();
  return text
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter((line) => line !== '')
    .join('\n')
    .normalize('NFC');
}

function positiveInt(value: string | null): number | null {
  if (value === null || !/^\d+$/.test(value.trim())) {
    return null;
  }
  const n = Number(value.trim());
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** Parses one BILLSTATUS file; a missing required path throws BillStatusShapeError. */
export function parseBillStatus(
  xml: string,
  measureKey: string,
  counts: BillStatusCounts = emptyBillStatusCounts(),
): BillStatus {
  const doc = parseXml(xml);
  if (!isNode(doc)) {
    throw new BillStatusShapeError('billStatus');
  }
  const root = required(doc, 'billStatus', 'billStatus');
  if (!isNode(root)) {
    throw new BillStatusShapeError('billStatus');
  }
  const bill = required(root, 'bill', 'billStatus/bill');
  if (!isNode(bill)) {
    throw new BillStatusShapeError('billStatus/bill');
  }
  const congress = positiveInt(textOf(required(bill, 'congress', 'billStatus/bill/congress')));
  const type =
    textOf(required(bill, 'type', 'billStatus/bill/type'))
      ?.trim()
      .toLowerCase() ?? '';
  const number = positiveInt(textOf(required(bill, 'number', 'billStatus/bill/number')));
  let fileKey: string | null = null;
  try {
    fileKey =
      congress === null || number === null
        ? null
        : congressMeasureKey(congress, type as CongressMeasureType, number);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
  if (fileKey !== measureKey || congress === null || number === null) {
    throw new BillStatusShapeError('billStatus/bill/number');
  }
  const title = textOf(required(bill, 'title', 'billStatus/bill/title'));
  if (title === null) {
    throw new BillStatusShapeError('billStatus/bill/title');
  }

  let officialTitle: string | null = null;
  for (const item of list(isNode(bill['titles']) ? bill['titles']['item'] : undefined)) {
    if (isNode(item) && textOf(item['titleType']) === OFFICIAL_TITLE_TYPE) {
      officialTitle = textOf(item['title']);
      break;
    }
  }

  const textVersions = required(bill, 'textVersions', 'billStatus/bill/textVersions');
  const fileName = new RegExp(
    `^BILLS-${String(congress)}${type}${String(number)}([a-z]+)\\.[a-z]+$`,
  );
  const versions: BillTextVersion[] = [];
  for (const item of list(isNode(textVersions) ? textVersions['item'] : undefined)) {
    if (!isNode(item)) continue;
    const formats = isNode(item['formats']) ? list(item['formats']['item']) : [];
    let code: string | null = null;
    for (const format of formats) {
      const url = isNode(format) ? textOf(format['url']) : null;
      const base = url === null ? '' : (url.trim().split('/').pop() ?? '');
      const match = fileName.exec(base);
      if (match !== null) {
        code = (match[1] ?? '').toLowerCase();
        break;
      }
    }
    if (code === null) {
      counts.version_no_code += 1;
      continue;
    }
    const date = dayOf(textOf(item['date']));
    if (date === null) {
      counts.version_no_date += 1;
    }
    versions.push({ code, date, label: (textOf(item['type']) ?? '').trim() });
  }

  const actions = required(bill, 'actions', 'billStatus/bill/actions');
  const seen = new Set<string>();
  const recordedVotes: RecordedVote[] = [];
  for (const action of list(isNode(actions) ? actions['item'] : undefined)) {
    if (!isNode(action)) continue;
    const day = dayOf(textOf(action['actionDate']));
    const holder = action['recordedVotes'];
    for (const vote of list(isNode(holder) ? holder['recordedVote'] : undefined)) {
      if (!isNode(vote)) continue;
      const chamber = textOf(vote['chamber'])?.trim();
      const voteCongress = positiveInt(textOf(vote['congress']));
      const session = positiveInt(textOf(vote['sessionNumber']));
      const rollNumber = positiveInt(textOf(vote['rollNumber']));
      if (
        (chamber !== 'House' && chamber !== 'Senate') ||
        voteCongress === null ||
        session === null ||
        rollNumber === null ||
        day === null
      ) {
        counts.bad_recorded_vote += 1;
        continue;
      }
      const key = `${chamber}|${String(voteCongress)}|${String(session)}|${String(rollNumber)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      recordedVotes.push({ chamber, congress: voteCongress, session, rollNumber, date: day });
    }
  }
  recordedVotes.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.chamber.localeCompare(b.chamber) ||
      a.rollNumber - b.rollNumber,
  );

  const policy = bill['policyArea'];
  const policyArea = isNode(policy) ? (textOf(policy['name'])?.trim() ?? null) : null;
  const subjectHolder = bill['subjects'];
  const legislative = isNode(subjectHolder) ? subjectHolder['legislativeSubjects'] : undefined;
  const subjects = list(isNode(legislative) ? legislative['item'] : undefined)
    .map((item) => (isNode(item) ? textOf(item['name'])?.trim() : null))
    .filter((name): name is string => name !== null && name !== undefined && name !== '');

  const summaryHolder = bill['summaries'];
  const summaries = list(isNode(summaryHolder) ? summaryHolder['summary'] : undefined)
    .filter(isNode)
    .map((summary) => {
      const versionCode = textOf(summary['versionCode'])?.trim() ?? '';
      return {
        date: dayOf(textOf(summary['actionDate'])) ?? '',
        versionCode: versionCode === '' ? null : versionCode,
        text: summaryText(textOf(summary['text']) ?? ''),
      };
    });

  const sponsors: BillSponsor[] = [];
  const seenSponsor = new Set<string>();
  const addSponsor = (item: unknown, role: BillSponsor['role']) => {
    if (!isNode(item)) return;
    if (role === 'co' && (textOf(item['sponsorshipWithdrawnDate'])?.trim() ?? '') !== '') return;
    const bioguide = textOf(item['bioguideId'])?.trim() ?? '';
    if (!/^[A-Z]\d{6}$/.test(bioguide) || seenSponsor.has(bioguide)) return;
    seenSponsor.add(bioguide);
    sponsors.push({ bioguide, role });
  };
  for (const item of list(isNode(bill['sponsors']) ? bill['sponsors']['item'] : undefined)) {
    addSponsor(item, 'primary');
  }
  for (const item of list(isNode(bill['cosponsors']) ? bill['cosponsors']['item'] : undefined)) {
    addSponsor(item, 'co');
  }

  const measureType = type as CongressMeasureType;
  return {
    measureKey,
    identifier: measureIdentifier(measureType, number),
    measureType: congressMeasureTypeOf(measureType),
    sponsors,
    title: title.trim(),
    officialTitle: officialTitle === null ? null : officialTitle.trim(),
    versions,
    recordedVotes,
    policyArea: policyArea === '' ? null : policyArea,
    subjects,
    summaries,
  };
}

async function readAll(body: Readable): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of body) {
    chunks.push(Buffer.from(chunk as Uint8Array));
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Downloads (conditionally) one type's status zip and parses the wanted measures. A measure
 * missing from the zip, or whose file fails its shape, is absent from the map and counted.
 */
export async function loadBillStatuses(
  ctx: RunContext,
  congress: number,
  type: CongressMeasureType,
  numbers: ReadonlySet<number>,
): Promise<ReadonlyMap<string, BillStatus>> {
  const dataset = 'govinfo-billstatus';
  const result = await ensureDatasetFile(ctx, {
    dataset,
    edition: `${String(congress)}-${type}-${ctx.today}`,
    url: billStatusZipUrl(congress, type),
    file: `BILLSTATUS-${String(congress)}-${type}.zip`,
    maxBytes: BILLSTATUS_MAX_BYTES,
  });
  if (!('key' in result)) {
    throw new DatasetUnavailableError(
      dataset,
      'needsSeed' in result ? 'needs_seed' : result.failed,
    );
  }
  const counts = emptyBillStatusCounts();
  const out = new Map<string, BillStatus>();
  const temp = await datasetTempFile(ctx, result.key, '.zip');
  try {
    for (const number of [...numbers].sort((a, b) => a - b)) {
      const measureKey = congressMeasureKey(congress, type, number);
      let xml: string;
      try {
        xml = await readAll(
          await openZipEntry(temp.path, billStatusFileName(congress, type, number)),
        );
      } catch (error) {
        if (!(error instanceof ZipEntryMissingError)) throw error;
        counts.missing += 1;
        continue;
      }
      try {
        out.set(measureKey, parseBillStatus(xml, measureKey, counts));
      } catch (error) {
        if (!(error instanceof BillStatusShapeError)) throw error;
        counts.billstatus_shape += 1;
      }
    }
  } finally {
    await temp.remove();
  }
  ctx.log.info('govinfo.billstatus_read', {
    congress,
    type,
    wanted: numbers.size,
    read: out.size,
    missing: counts.missing,
    billstatusShape: counts.billstatus_shape,
    versionsNoCode: counts.version_no_code,
    versionsNoDate: counts.version_no_date,
  });
  return out;
}

/** The newest CRS summary's text (latest action date, then the last listed); null when none. */
export function newestSummary(status: BillStatus): string | null {
  let best: { date: string; text: string } | null = null;
  for (const summary of status.summaries) {
    if (summary.text === '') continue;
    if (best === null || summary.date >= best.date) best = summary;
  }
  return best === null ? null : best.text;
}

/** One type's bill statuses for the records stage, with the edition of its zip. */
export type BillStatusGroup = {
  readonly statuses: ReadonlyMap<string, BillStatus>;
  readonly edition: string | null;
  readonly counts: BillStatusCounts;
};

/**
 * The status files of `numbers` from one Congress and type (PIPE-records-congress step 5): the
 * zip through PIPE-fetch (class `dataset`), conditional on the newest stored edition, to
 * `datasets/govinfo-billstatus/<edition>/`, then only the wanted entries read front to back. A
 * zip the source does not have gives no status; a wanted file missing from the zip, or one that
 * fails its shape, is counted and gives no status.
 */
export async function loadBillStatusGroup(
  ctx: RunContext,
  congress: number,
  type: CongressMeasureType,
  numbers: ReadonlySet<number>,
): Promise<BillStatusGroup> {
  const dataset = 'govinfo-billstatus';
  const counts = emptyBillStatusCounts();
  const got = await ensureNewestEdition(ctx, {
    dataset,
    file: `BILLSTATUS-${String(congress)}-${type}.zip`,
    url: billStatusZipUrl(congress, type),
    maxBytes: BILLSTATUS_MAX_BYTES,
  });
  if (got.kind === 'not_found') {
    counts.missing += numbers.size;
    return { statuses: new Map(), edition: null, counts };
  }
  const wanted = new Map<string, number>();
  for (const number of numbers) {
    wanted.set(billStatusFileName(congress, type, number), number);
  }
  const stored = await ctx.bucket.getStream(got.key);
  if (stored === null) {
    throw new DatasetUnavailableError(dataset, 'not_stored');
  }
  const out = new Map<string, BillStatus>();
  const found = new Set<number>();
  await readZipSequential(stored.body, async (name, open) => {
    const number = wanted.get(name.split('/').pop() ?? name);
    if (number === undefined) {
      return 'skip';
    }
    found.add(number);
    const measureKey = congressMeasureKey(congress, type, number);
    const xml = await readAll(open());
    try {
      out.set(measureKey, parseBillStatus(xml, measureKey, counts));
    } catch (error) {
      if (!(error instanceof BillStatusShapeError)) throw error;
      counts.billstatus_shape += 1;
    }
    return found.size === wanted.size ? 'stop' : 'consume';
  });
  counts.missing += wanted.size - found.size;
  return { statuses: out, edition: got.edition, counts };
}
