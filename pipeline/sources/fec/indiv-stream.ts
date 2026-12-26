// The FEC's individual-contributions file (`fec-indiv`), streamed once per loaded cycle and never
// stored: not in the bucket, the cache or on disk (PIPE-money-conduits). Each line is folded in
// memory into committee pair sums, organisation pairs, the five-contributor flags and the
// recipient sets of the conduits. No name, address, employer, occupation, memo text or
// transaction id of a line leaves `foldIndivLine`, and the contributor hashes and the sets are
// dropped by `finishIndivState` (INV-75). A covered campaign's 15E rows coded to a
// listed payment platform are folded into PIPE-money-platforms' sums by campaign and platform, with
// nothing of the line but those ids, the amount and the date, which the match reads and drops. Log
// lines carry counts only. An optional `onIndividual` hook (D-946) receives an individual's
// row inside the line function for the contributor classifier (PIPE-money-categories); the stream
// keeps none of what it hands over.
import { createHash } from 'node:crypto';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { tightKey } from '../../extract/grounding.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import { readZipSequential } from '../../lib/zip-stream.ts';
import { parseCents } from '../../money/amounts.ts';
import { isClosedCycle } from '../../money/period.ts';
import { normaliseText } from '../../money/categories/employer-key.ts';
import {
  newPlatformAccumulator,
  platformAccumulatorResult,
  takePlatformRow,
} from '../../money/platforms.ts';
import type {
  ConduitEarmarkIndex,
  PlatformAccumulator,
  PlatformAccumulatorResult,
} from '../../money/platforms.ts';
import { fecDate } from './common.ts';

export const FEC_INDIV_DATASET = 'fec-indiv';

/** The `indiv` zip is about 2.6 GB; the 200 MB default of a dataset stream would stop it. */
export const INDIV_MAX_BYTES = 8_000_000_000;

/** Maximum byte size of an empty FEC change zip (`indiv<yy>_insert.zip` / `indiv<yy>_delete.zip`). */
export const EMPTY_CHANGE_ZIP_MAX_BYTES = 192;

/** A committee's distinct individual contributors are counted up to this many (the five rule). */
export const FIVE = 5;

/** The columns the fold reads, by position in the verified field list. */
const READ_COLUMNS = [
  'CMTE_ID',
  'TRANSACTION_TP',
  'ENTITY_TP',
  'NAME',
  'ZIP_CODE',
  'TRANSACTION_DT',
  'TRANSACTION_AMT',
  'OTHER_ID',
  'MEMO_CD',
  // PIPE-money-categories: read only to call `onIndividual`.
  'AMNDT_IND',
  'EMPLOYER',
  'OCCUPATION',
  'FILE_NUM',
] as const;

type ReadColumn = (typeof READ_COLUMNS)[number];

/** The field count every line must have and the position of each column the fold reads. */
export type IndivFieldIndex = { readonly count: number } & { readonly [K in ReadColumn]: number };

/** The verified field list lacks a column the fold reads. The message names the column only. */
export class IndivFieldListError extends Error {
  override readonly name = 'IndivFieldListError';
}

/** A line has another field count than the verified list: the file fails (12b PIPE-money-bulk). */
export class IndivFieldCountError extends Error {
  override readonly name = 'IndivFieldCountError';

  constructor() {
    super('an indiv line has another field count than the verified field list');
  }
}

/** The stream did not complete; `reason` is the fetch result's kind, never a value of the file. */
export class IndivStreamError extends Error {
  override readonly name = 'IndivStreamError';
  readonly reason: string;

  constructor(reason: string) {
    super(`the indiv stream did not complete: ${reason}`);
    this.reason = reason;
  }
}

/** The index of the columns the fold reads, from the `fec-indiv` entry's `fields`. */
export function indivFieldIndex(fields: readonly string[]): IndivFieldIndex {
  const index: Record<string, number> = { count: fields.length };
  for (const column of READ_COLUMNS) {
    const at = fields.indexOf(column);
    if (at < 0) {
      throw new IndivFieldListError(`the fec-indiv field list lacks ${column}`);
    }
    index[column] = at;
  }
  return index as IndivFieldIndex;
}

type PairSum = { cents: number; rows: number };

/** What the stream needs for PIPE-money-platforms; absent, nothing of a platform row is kept. */
export type PlatformStreamOptions = {
  /** The committees of `platforms.yaml`. */
  readonly platformIds: ReadonlySet<string>;
  /** Committees with a P or A link to a covered person in the cycle. */
  readonly coveredCampaigns: ReadonlySet<string>;
  /** The conduits' earmark rows, loaded before the stream starts (`loadConduitEarmarks`). */
  readonly earmarks: ConduitEarmarkIndex;
};

/**
 * One individual's row (`ENTITY_TP` IND) as the contributor classifier's hook sees it, inside the
 * line function (PIPE-money-categories). The name, ZIP code, employer and occupation exist only in
 * this object; the stream keeps none of them and the hook returns nothing.
 */
export type IndivLine = {
  readonly cmteId: string;
  readonly fileNum: number | null;
  readonly amendment: string | null;
  readonly transactionType: string;
  readonly memo: boolean;
  readonly amountCents: number;
  readonly date: string | null;
  readonly employer: string | null;
  readonly occupation: string | null;
  readonly name: string;
  readonly zip: string | null;
};

export type IndivLineHook = (line: IndivLine) => void;

export type IndivStreamState = {
  readonly superPacIds: ReadonlySet<string>;
  readonly listedOrRuleMIds: ReadonlySet<string>;
  /** When true, record organisation pairs for every valid FEC committee id. */
  readonly allOrgPairs: boolean;
  /** `<recipient>|<conduit>` of 15E rows. */
  readonly pairs15e: Map<string, PairSum>;
  /** `<conduit>|<recipient>` of 24T and 24I rows. */
  readonly pairs24: Map<string, PairSum>;
  /** `<recipient>|<tight key of the organisation's name>`, with the first spelling seen. */
  readonly orgPairs: Map<string, { recipient: string; orgName: string; cents: number }>;
  /** Per super PAC, the hashes of its individual contributors, at most five. */
  readonly contributors: Map<string, Set<string>>;
  /** Per conduit, its distinct recipient committees. */
  readonly recipients: Map<string, Set<string>>;
  readonly counts: { lines: number; memoSkipped: number; no15eConduitId: number };
  /** PIPE-money-platforms' sums by campaign and platform; null without the platforms option. */
  readonly platforms: {
    readonly platformIds: ReadonlySet<string>;
    readonly coveredCampaigns: ReadonlySet<string>;
    readonly acc: PlatformAccumulator;
  } | null;
  /** PIPE-money-categories' hook; null without it. */
  readonly onIndividual: IndivLineHook | null;
};

export type IndivStreamResult = {
  pairs15e: { recipient: string; conduit: string; cents: number; rows: number }[];
  pairs24: { conduit: string; recipient: string; cents: number; rows: number }[];
  orgPairs: { recipient: string; orgName: string; cents: number }[];
  fiveOrMore: { committeeId: string; fiveOrMore: boolean }[];
  recipientCounts: { conduit: string; recipients: number }[];
  counts: { lines: number; memoSkipped: number; no15eConduitId: number };
  /** Present only with the platforms option: sums and counts per campaign and platform. */
  platformRows?: PlatformAccumulatorResult;
  /** Compressed byte size of `indiv<yy>.zip` when read via `streamIndiv`. */
  contentLength?: number | null;
};

export function newIndivState(opts: {
  superPacIds: ReadonlySet<string>;
  listedOrRuleMIds: ReadonlySet<string>;
  allOrgPairs?: boolean;
  platforms?: PlatformStreamOptions;
  onIndividual?: IndivLineHook;
}): IndivStreamState {
  return {
    onIndividual: opts.onIndividual ?? null,
    superPacIds: opts.superPacIds,
    listedOrRuleMIds: opts.listedOrRuleMIds,
    allOrgPairs: opts.allOrgPairs ?? false,
    pairs15e: new Map(),
    pairs24: new Map(),
    orgPairs: new Map(),
    contributors: new Map(),
    recipients: new Map(),
    counts: { lines: 0, memoSkipped: 0, no15eConduitId: 0 },
    platforms:
      opts.platforms === undefined
        ? null
        : {
            platformIds: opts.platforms.platformIds,
            coveredCampaigns: opts.platforms.coveredCampaigns,
            acc: newPlatformAccumulator(opts.platforms.earmarks),
          },
  };
}

/** An FEC committee id; a cell filed in any other form (truncated, letter O for zero) names no committee. */
const COMMITTEE_ID = /^C\d{8}$/;

function addPair(map: Map<string, PairSum>, key: string, cents: number): void {
  const pair = map.get(key);
  if (pair === undefined) {
    map.set(key, { cents, rows: 1 });
  } else {
    pair.cents += cents;
    pair.rows += 1;
  }
}

function addRecipient(state: IndivStreamState, conduit: string, recipient: string): void {
  const set = state.recipients.get(conduit);
  if (set === undefined) {
    state.recipients.set(conduit, new Set([recipient]));
  } else {
    set.add(recipient);
  }
}

const FILE_NUMBER = /^[1-9]\d{0,9}$/;

/**
 * Hands an individual's row to the hook (PIPE-money-categories). A memo row whose amount does not
 * parse is not handed over; a non-memo row with such an amount fails the stream, as the fold does.
 */
function handIndividual(
  hook: IndivLineHook,
  fields: readonly string[],
  index: IndivFieldIndex,
): void {
  const cell = (at: number): string => (fields[at] ?? '').trim();
  const text = (at: number): string | null => {
    const value = cell(at);
    return value === '' ? null : value;
  };
  const memo = cell(index.MEMO_CD) === 'X';
  let amountCents: number;
  try {
    amountCents = parseCents(cell(index.TRANSACTION_AMT));
  } catch (error) {
    if (memo) {
      return;
    }
    throw error;
  }
  const fileNum = cell(index.FILE_NUM);
  hook({
    cmteId: cell(index.CMTE_ID),
    fileNum: FILE_NUMBER.test(fileNum) ? Number(fileNum) : null,
    amendment: text(index.AMNDT_IND),
    transactionType: cell(index.TRANSACTION_TP),
    memo,
    amountCents,
    date: fecDate(cell(index.TRANSACTION_DT)),
    employer: text(index.EMPLOYER),
    occupation: text(index.OCCUPATION),
    name: cell(index.NAME),
    zip: text(index.ZIP_CODE),
  });
}

/**
 * Folds one line, already split on `|`, into the state. Pure per line: nothing of the line but
 * committee ids, an organisation's name as filed, the amount and a hash of an individual's
 * normalised name is kept, and the hash only until `finishIndivState`.
 */
export function foldIndivLine(
  state: IndivStreamState,
  fields: readonly string[],
  index: IndivFieldIndex,
): void {
  if (fields.length !== index.count) {
    throw new IndivFieldCountError();
  }
  state.counts.lines += 1;
  const cell = (at: number): string => (fields[at] ?? '').trim();
  if (state.onIndividual !== null && cell(index.ENTITY_TP) === 'IND') {
    handIndividual(state.onIndividual, fields, index);
  }
  if (cell(index.MEMO_CD) === 'X') {
    state.counts.memoSkipped += 1;
    return;
  }
  const committee = cell(index.CMTE_ID);
  const type = cell(index.TRANSACTION_TP);
  const entity = cell(index.ENTITY_TP);
  const other = cell(index.OTHER_ID);
  const cents = parseCents(cell(index.TRANSACTION_AMT));
  const paired = COMMITTEE_ID.test(committee) && COMMITTEE_ID.test(other);
  if (type === '15E') {
    if (!paired) {
      state.counts.no15eConduitId += 1;
    } else {
      addPair(state.pairs15e, `${committee}|${other}`, cents);
      addRecipient(state, other, committee);
      const platforms = state.platforms;
      if (
        platforms !== null &&
        platforms.coveredCampaigns.has(committee) &&
        platforms.platformIds.has(other)
      ) {
        // PIPE-money-platforms: the campaign, the platform, the amount and the date only.
        takePlatformRow(platforms.acc, {
          campaign: committee,
          platform: other,
          amountCents: cents,
          date: fecDate(cell(index.TRANSACTION_DT)),
        });
      }
    }
  } else if ((type === '24T' || type === '24I') && paired) {
    addPair(state.pairs24, `${committee}|${other}`, cents);
    addRecipient(state, committee, other);
  }
  if (entity !== 'IND' && entity !== 'CAN') {
    if (
      (state.allOrgPairs && COMMITTEE_ID.test(committee)) ||
      state.superPacIds.has(committee) ||
      state.listedOrRuleMIds.has(committee)
    ) {
      const orgName = cell(index.NAME);
      const key = tightKey(orgName);
      if (key !== '') {
        const pairKey = `${committee}|${key}`;
        const pair = state.orgPairs.get(pairKey);
        if (pair === undefined) {
          state.orgPairs.set(pairKey, { recipient: committee, orgName, cents });
        } else {
          pair.cents += cents;
        }
      }
    }
    return;
  }
  if (entity === 'IND' && state.superPacIds.has(committee)) {
    const canonicalName = normaliseText(fields[index.NAME] ?? '');
    if (canonicalName !== '') {
      let set = state.contributors.get(committee);
      if (set === undefined) {
        set = new Set();
        state.contributors.set(committee, set);
      }
      if (set.size < FIVE) {
        set.add(createHash('sha256').update(canonicalName).digest('hex'));
      }
    }
  }
}

function byText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The result in a stable order; every hash and set of the state is dropped. */
export function finishIndivState(state: IndivStreamState): IndivStreamResult {
  const split = (key: string): [string, string] => {
    const at = key.indexOf('|');
    return [key.slice(0, at), key.slice(at + 1)];
  };
  const pairs15e = [...state.pairs15e]
    .map(([key, sum]) => {
      const [recipient, conduit] = split(key);
      return { recipient, conduit, cents: sum.cents, rows: sum.rows };
    })
    .sort((a, b) => byText(a.recipient, b.recipient) || byText(a.conduit, b.conduit));
  const pairs24 = [...state.pairs24]
    .map(([key, sum]) => {
      const [conduit, recipient] = split(key);
      return { conduit, recipient, cents: sum.cents, rows: sum.rows };
    })
    .sort((a, b) => byText(a.conduit, b.conduit) || byText(a.recipient, b.recipient));
  const orgPairs = [...state.orgPairs.values()]
    .map((pair) => ({ recipient: pair.recipient, orgName: pair.orgName, cents: pair.cents }))
    .sort((a, b) => byText(a.recipient, b.recipient) || byText(a.orgName, b.orgName));
  const fiveOrMore = [...state.superPacIds].sort(byText).map((committeeId) => ({
    committeeId,
    fiveOrMore: (state.contributors.get(committeeId)?.size ?? 0) >= FIVE,
  }));
  const recipientCounts = [...state.recipients]
    .map(([conduit, set]) => ({ conduit, recipients: set.size }))
    .sort((a, b) => byText(a.conduit, b.conduit));
  const counts = { ...state.counts };
  state.pairs15e.clear();
  state.pairs24.clear();
  state.orgPairs.clear();
  for (const set of state.contributors.values()) {
    set.clear();
  }
  state.contributors.clear();
  for (const set of state.recipients.values()) {
    set.clear();
  }
  state.recipients.clear();
  const out: IndivStreamResult = {
    pairs15e,
    pairs24,
    orgPairs,
    fiveOrMore,
    recipientCounts,
    counts,
  };
  if (state.platforms !== null) {
    out.platformRows = platformAccumulatorResult(state.platforms.acc);
  }
  return out;
}

/** Folds every line of a text stream (one zip entry, or a saved excerpt) into the state. */
export async function foldIndivLines(
  state: IndivStreamState,
  body: Readable,
  index: IndivFieldIndex,
): Promise<void> {
  const lines = createInterface({ input: body, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      if (line === '') {
        continue;
      }
      foldIndivLine(state, line.split('|'), index);
    }
  } finally {
    lines.close();
  }
}

/** `https://www.fec.gov/files/bulk-downloads/<yyyy>/indiv<yy>.zip` from the entry's pattern. */
export function indivUrl(pattern: string, cycle: number): string {
  return pattern
    .replaceAll('<yyyy>', String(cycle))
    .replaceAll('<yy>', String(cycle % 100).padStart(2, '0'));
}

/** `indiv<yy>_insert.zip` and `indiv<yy>_delete.zip` beside `indiv<yy>.zip`. */
export function indivChangeUrls(
  pattern: string,
  cycle: number,
): { readonly insert: string; readonly delete: string } {
  const base = indivUrl(pattern, cycle);
  const stem = base.endsWith('.zip') ? base.slice(0, -'.zip'.length) : base;
  return {
    insert: `${stem}_insert.zip`,
    delete: `${stem}_delete.zip`,
  };
}

export type ClosedCycleCheckInput = {
  readonly cycle: number;
  readonly currentCycle: number;
  readonly hasPriorOutput: boolean;
  readonly storedContentLength: number | null;
  readonly storedRuleVersion: string | null;
  readonly currentRuleVersion: string;
  /** Pre-fetched HEAD metadata for `indiv<yy>.zip` when the caller already issued it. */
  readonly indivHead?: {
    readonly lastModified: string | null;
    readonly contentLength: number | null;
  };
};

export type ClosedCycleCheckResult =
  | {
      readonly unchanged: true;
      readonly reason: 'empty_change_files' | 'content_length_unchanged';
      readonly contentLength: number | null;
      readonly lastModified: string | null;
    }
  | {
      readonly unchanged: false;
      readonly reason:
        | 'open_cycle'
        | 'no_prior_output'
        | 'rule_version_changed'
        | 'head_error'
        | 'content_length_changed'
        | 'change_file_non_empty'
        | 'missing_content_length';
      readonly contentLength: number | null;
      readonly lastModified: string | null;
    };

type HeadProbe =
  | {
      readonly kind: 'ok';
      readonly lastModified: string | null;
      readonly contentLength: number | null;
    }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'error' };

async function headProbe(ctx: RunContext, url: string): Promise<HeadProbe> {
  const res = await ctx.fetcher.fetch({ url, class: 'dataset', method: 'HEAD' });
  if (res.kind === 'ok') {
    return {
      kind: 'ok',
      lastModified: res.lastModified,
      contentLength: res.contentLength ?? null,
    };
  }
  if (res.kind === 'error' && res.status === 404) {
    return { kind: 'not_found' };
  }
  return { kind: 'error' };
}

/**
 * Checks whether a closed FEC cycle's `indiv<yy>.zip` can skip re-streaming despite a nightly
 * `Last-Modified` / `ETag` restamp. Requires prior stored output and a matching rule version, then
 * inspects `indiv<yy>_insert.zip`, `indiv<yy>_delete.zip`, and `indiv<yy>.zip` `Content-Length`.
 * Any error, non-empty change file (> 192 bytes), size change, or missing metadata falls back to
 * streaming the full archive.
 */
export async function checkClosedCycleIndivUnchanged(
  ctx: RunContext,
  input: ClosedCycleCheckInput,
): Promise<ClosedCycleCheckResult> {
  const preLength = input.indivHead?.contentLength ?? null;
  const preModified = input.indivHead?.lastModified ?? null;
  if (!isClosedCycle(input.cycle, input.currentCycle)) {
    return {
      unchanged: false,
      reason: 'open_cycle',
      contentLength: preLength,
      lastModified: preModified,
    };
  }
  if (!input.hasPriorOutput) {
    return {
      unchanged: false,
      reason: 'no_prior_output',
      contentLength: preLength,
      lastModified: preModified,
    };
  }
  if (input.storedRuleVersion === null || input.storedRuleVersion !== input.currentRuleVersion) {
    return {
      unchanged: false,
      reason: 'rule_version_changed',
      contentLength: preLength,
      lastModified: preModified,
    };
  }

  const source = await indivSource();
  let zipLength: number | null;
  let zipLastModified: string | null;
  if (input.indivHead !== undefined) {
    zipLength = input.indivHead.contentLength;
    zipLastModified = input.indivHead.lastModified;
  } else {
    const zipHead = await headProbe(ctx, indivUrl(source.url, input.cycle));
    if (zipHead.kind !== 'ok') {
      return { unchanged: false, reason: 'head_error', contentLength: null, lastModified: null };
    }
    zipLength = zipHead.contentLength;
    zipLastModified = zipHead.lastModified;
  }

  if (
    input.storedContentLength !== null &&
    zipLength !== null &&
    zipLength !== input.storedContentLength
  ) {
    return {
      unchanged: false,
      reason: 'content_length_changed',
      contentLength: zipLength,
      lastModified: zipLastModified,
    };
  }

  const changeUrls = indivChangeUrls(source.url, input.cycle);
  const insertHead = await headProbe(ctx, changeUrls.insert);
  const deleteHead = await headProbe(ctx, changeUrls.delete);
  if (insertHead.kind === 'error' || deleteHead.kind === 'error') {
    return {
      unchanged: false,
      reason: 'head_error',
      contentLength: zipLength,
      lastModified: zipLastModified,
    };
  }

  if (insertHead.kind === 'ok' && deleteHead.kind === 'ok') {
    if (insertHead.contentLength === null || deleteHead.contentLength === null) {
      return {
        unchanged: false,
        reason: 'missing_content_length',
        contentLength: zipLength,
        lastModified: zipLastModified,
      };
    }
    if (
      insertHead.contentLength > EMPTY_CHANGE_ZIP_MAX_BYTES ||
      deleteHead.contentLength > EMPTY_CHANGE_ZIP_MAX_BYTES
    ) {
      return {
        unchanged: false,
        reason: 'change_file_non_empty',
        contentLength: zipLength,
        lastModified: zipLastModified,
      };
    }
    if (input.storedContentLength !== null && zipLength === null) {
      return {
        unchanged: false,
        reason: 'missing_content_length',
        contentLength: zipLength,
        lastModified: zipLastModified,
      };
    }
    return {
      unchanged: true,
      reason: 'empty_change_files',
      contentLength: zipLength,
      lastModified: zipLastModified,
    };
  }

  // At least one change file returned 404 (e.g. older closed cycles without change zips).
  if (
    (insertHead.kind === 'ok' &&
      (insertHead.contentLength === null ||
        insertHead.contentLength > EMPTY_CHANGE_ZIP_MAX_BYTES)) ||
    (deleteHead.kind === 'ok' &&
      (deleteHead.contentLength === null || deleteHead.contentLength > EMPTY_CHANGE_ZIP_MAX_BYTES))
  ) {
    return {
      unchanged: false,
      reason: 'change_file_non_empty',
      contentLength: zipLength,
      lastModified: zipLastModified,
    };
  }

  if (input.storedContentLength !== null && zipLength !== null) {
    return {
      unchanged: true,
      reason: 'content_length_unchanged',
      contentLength: zipLength,
      lastModified: zipLastModified,
    };
  }

  return {
    unchanged: false,
    reason: 'missing_content_length',
    contentLength: zipLength,
    lastModified: zipLastModified,
  };
}

/** The `fec-indiv` entry's URL pattern and field index, from `data/sources.yaml`. */
export async function indivSource(): Promise<{ url: string; index: IndivFieldIndex }> {
  const entry = (await loadSources()).find((candidate) => candidate.id === FEC_INDIV_DATASET);
  if (entry?.fields === undefined) {
    throw new IndivFieldListError('data/sources.yaml has no verified field list for fec-indiv');
  }
  return { url: entry.url, index: indivFieldIndex(entry.fields) };
}

/**
 * Streams one cycle's `indiv<yy>.zip` through the fetcher and folds its one data entry line by
 * line. Nothing is written to the bucket, the cache or the disk.
 */
export async function streamIndiv(
  ctx: RunContext,
  cycle: number,
  opts: {
    superPacIds: ReadonlySet<string>;
    listedOrRuleMIds: ReadonlySet<string>;
    allOrgPairs?: boolean;
    platforms?: PlatformStreamOptions;
    /** PIPE-money-categories: called for every individual's row, inside the line function. */
    onIndividual?: IndivLineHook;
  },
): Promise<IndivStreamResult> {
  const source = await indivSource();
  const state = newIndivState(opts);
  let entries = 0;
  const streamMeta: { contentLength: number | null } = { contentLength: null };
  const result = await ctx.fetcher.stream(
    { url: indivUrl(source.url, cycle), class: 'dataset', maxBytes: INDIV_MAX_BYTES },
    async (body, meta) => {
      streamMeta.contentLength = meta.contentLength;
      await readZipSequential(body, async (_name, open) => {
        if (entries > 0) {
          return 'stop';
        }
        entries += 1;
        await foldIndivLines(state, open(), source.index);
        return 'consume';
      });
      return 'done';
    },
  );
  if (result.kind !== 'streamed') {
    throw new IndivStreamError(result.kind);
  }
  if (entries === 0) {
    throw new IndivStreamError('no_entry');
  }
  const out = finishIndivState(state);
  out.contentLength = streamMeta.contentLength ?? result.bytes;
  ctx.log.info('money.indiv_streamed', {
    cycle,
    lines: out.counts.lines,
    memoSkipped: out.counts.memoSkipped,
    no15eConduitId: out.counts.no15eConduitId,
    pairs15e: out.pairs15e.length,
    pairs24: out.pairs24.length,
    orgPairs: out.orgPairs.length,
  });
  return out;
}
