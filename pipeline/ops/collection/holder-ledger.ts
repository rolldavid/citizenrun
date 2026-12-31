// A private, assignment-level companion to the office ledger. The office identifies
// the applicable collection plan. A digest separates concurrent holders without
// exporting person keys, names, links, votes or amounts into the operations report.
import { IsoDateSchema, RefIdSchema, SlugSchema } from '@citizenrun/shared';
import { z } from 'zod';
import type { DataBucket } from '../../lib/bucket.ts';
import type { Observation } from './feedback.ts';
import { batchSummary, checkBatches, voteBatchPath, VoteBatchesSchema } from './vote-batches.ts';
import { readHolderInputs } from './holder-inputs.ts';
import { flag, signals, signalSource } from './holder-signals.ts';
import type { HolderSignals, Signal } from './holder-signals.ts';
import { BodyEvidenceSchema, voteSummary } from './vote-feedback.ts';
import {
  PHOTO_EXCLUDED_STATES,
  PhotoLaneCoverageReportSchema,
  computePhotoLaneCoverage,
} from './photo-lane-coverage.ts';
export type { PhotoLaneCoverageReport, PhotoLaneEntry } from './photo-lane-coverage.ts';
export { PHOTO_EXCLUDED_STATES, PhotoLaneCoverageReportSchema, computePhotoLaneCoverage };

export const holderKey = 'reports/collection/v1/holders/latest.json';
const count = z.int().nonnegative();
const state = z.string().regex(/^[A-Z]{2}$/u);
const pins = z.strictObject({
  full: z.string().regex(/^\d{8}T\d{6}Z-full$/u),
  records: z
    .string()
    .regex(/^\d{8}T\d{6}Z-records$/u)
    .nullable(),
  money: z
    .string()
    .regex(/^\d{8}T\d{6}Z-money$/u)
    .nullable(),
});
const mask = z
  .int()
  .min(0)
  .max(2 ** signals.length - 1);
const pair = z.strictObject({
  // Older editions had only the published-call counts.
  votes: z.array(BodyEvidenceSchema).optional(),
  office: SlugSchema,
  id: z.string().regex(/^[a-f0-9]{64}$/u),
  state,
  type: RefIdSchema,
  hits: mask,
  known: mask,
  gained: mask,
  lost: mask,
  compared: mask,
  expected: count,
  linked: count,
});
const group = z.strictObject({
  state,
  type: RefIdSchema,
  offices: count,
  assignedOffices: count,
  pairs: count,
  known: mask,
  hits: z.array(count).length(signals.length),
  gains: z.array(count).length(signals.length),
  losses: z.array(count).length(signals.length),
  compared: z.array(count).length(signals.length),
  additions: count,
  departures: count,
  expected: count,
  linked: count,
  withCalls: count,
});
export const HolderLedgerSchema = z
  .strictObject({
    pins,
    day: IsoDateSchema,
    previous: pins.nullable(),
    signals: z.array(z.string()).refine((list) => list.join('|') === signals.join('|')),
    rows: z.array(pair),
    groups: z.array(group),
    photoLane: PhotoLaneCoverageReportSchema.optional(),
  })
  .superRefine((book, ctx) => {
    const fail = () => {
      ctx.addIssue({ code: 'custom', message: 'Inconsistent holder measurements' });
    };
    const ids = new Set<string>();
    for (const row of book.rows) {
      if (
        ids.has(row.id) ||
        (row.votes &&
          (new Set(row.votes.map((v) => v.body)).size !== row.votes.length ||
            !(row.known & flag('memberLink')))) ||
        row.linked > row.expected ||
        row.hits & ~row.known ||
        row.gained & ~row.hits ||
        row.lost & row.hits ||
        (row.lost | row.gained) & ~row.compared ||
        row.compared & ~row.known
      )
        fail();
      ids.add(row.id);
    }
    for (const g of book.groups)
      if (
        g.assignedOffices > g.offices ||
        g.pairs < g.assignedOffices ||
        g.linked > g.expected ||
        g.hits.some((n) => n > g.pairs) ||
        g.compared.some((n) => n > g.pairs)
      )
        fail();
  });
export type HolderLedger = z.infer<typeof HolderLedgerSchema>;
type Group = z.infer<typeof group>;
type Inputs = Omit<Awaited<ReturnType<typeof readHolderInputs>>, 'verify'>;
type Inventory = ReadonlyMap<string, ReadonlyMap<string, Observation>>;

function knownFields(input: Inputs, code: string, type: string) {
  const federal = type.startsWith('us-');
  let known = 0;
  for (const field of signals) {
    const lane = signalSource[field];
    if (input.unavailable.has(field)) continue;
    if (lane === 'records' && !input.scopes.records.includes(federal ? 'US' : code)) continue;
    if (lane === 'money' && !input.scopes.money.includes(federal ? 'federal' : code)) continue;
    known |= flag(field);
  }
  return known;
}
const empty = () => signals.map(() => 0);
function groupFor(input: Inputs, code: string, type: string): Group {
  return {
    state: code,
    type,
    offices: 0,
    assignedOffices: 0,
    pairs: 0,
    known: knownFields(input, code, type),
    hits: empty(),
    gains: empty(),
    losses: empty(),
    compared: empty(),
    additions: 0,
    departures: 0,
    expected: 0,
    linked: 0,
    withCalls: 0,
  };
}
function addCounts(counts: number[], bits: number) {
  for (let i = 0; i < signals.length; i++) if (bits & (1 << i)) counts[i] = (counts[i] ?? 0) + 1;
}
export function assignmentLedger(
  day: string,
  inventory: Inventory,
  input: Inputs,
  prior: HolderLedger | null,
): HolderLedger {
  const previous = new Map(prior?.rows.map((v) => [v.id, v]));
  const groupMap = new Map<string, Group>();
  const assignments = new Set(input.rows.map((row) => row.office));
  const byOffice = new Map<string, Group>();
  const groupOf = (code: string, type: string) => {
    const id = code + '|' + type;
    let g = groupMap.get(id);
    if (!g) {
      g = groupFor(input, code, type);
      groupMap.set(id, g);
    }
    return g;
  };
  for (const [code, offices] of inventory)
    for (const [slug, o] of offices) {
      const g = groupOf(code, o.type);
      g.offices++;
      if (assignments.has(slug)) {
        if (byOffice.has(slug)) throw Error('Conflicting office scopes');
        byOffice.set(slug, g);
        g.assignedOffices++;
      }
    }
  const rows: HolderLedger['rows'] = [];
  for (const raw of input.rows) {
    const g = byOffice.get(raw.office);
    if (!g) throw Error('Missing assignment office');
    const before = previous.get(raw.id);
    const same =
      before && before.office === raw.office && before.state === g.state && before.type === g.type;
    const compared = same ? g.known & before.known : 0;
    const hits = raw.hits & g.known;
    const gained = compared & hits & ~(before?.hits ?? 0);
    const lost = compared & ~hits & (before?.hits ?? 0);
    if (same) previous.delete(raw.id);
    else if (prior) g.additions++;
    g.pairs++;
    g.expected += raw.expected;
    g.linked += raw.linked;
    if (raw.expected) g.withCalls++;
    addCounts(g.hits, hits);
    addCounts(g.gains, gained);
    addCounts(g.losses, lost);
    addCounts(g.compared, compared);
    const { votes, ...base } = raw;
    rows.push({
      ...base,
      ...(votes && g.known & flag('memberLink') ? { votes } : {}),
      hits,
      known: g.known,
      compared,
      gained,
      lost,
      state: g.state,
      type: g.type,
    });
  }
  for (const v of previous.values()) groupOf(v.state, v.type).departures++;
  const groups = [...groupMap].sort(([a], [b]) => a.localeCompare(b)).map(([, g]) => g);
  return {
    pins: input.pins,
    previous: prior?.pins ?? null,
    day,
    signals: [...signals],
    groups,
    rows,
  };
}

const labels: Record<Signal, string> = {
  currentProof: 'Direct holder citation',
  recentSource: 'Direct check in 90 days',
  startDate: 'Start date',
  termEnd: 'Term end',
  seatLabel: 'Seat label',
  seatUpNext: 'Seat up next known',
  termLimited: 'Term limit status',
  notRunning: 'Running status',
  citedCash: 'Cited cash balance',
  partyIdentity: 'Party listed',
  website: 'Website',
  licensedPhoto: 'Licensed photo',
  memberLink: 'Current voting body link',
  voteLinked: 'At least one vote',
  yesNo: 'At least one yes or no',
  publishedCalls95: 'At least 95% of published calls',
  issueLinked: 'Issue tag on a yes or no',
  reviewedIssue: 'Audited issue on a counted vote',
  votePosition: 'In-term vote claim',
  sponsorship: 'In-term sponsorship claim',
  attendance: 'Attendance record',
  executiveAction: 'In-term executive action',
  personQuote: 'Published personal statement',
  fundingCycle: 'Covered holder cycle',
  linkedCommittee: 'Committee link',
  reportedReceipts: 'Receipts reported',
  financingMix: 'Financing breakdown',
};
export function assignmentSummary(book: HolderLedger) {
  const sum = (value: (g: Group) => number) => book.groups.reduce((n, g) => n + value(g), 0);
  const amount = (n: number) => n.toLocaleString('en-US');
  const lines = [
    '### Current officeholder evidence',
    '',
    'Full ' +
      book.pins.full +
      ', records ' +
      (book.pins.records ?? 'unavailable') +
      ', money ' +
      (book.pins.money ?? 'unavailable') +
      '.',
    '',
    amount(book.rows.length) +
      ' distinct office and person pairs. ' +
      amount(sum((g) => g.offices - g.assignedOffices)) +
      ' modeled offices have no assignment. New pairs and departures are separate from changes on continuing pairs.',
    '',
    'Counts show presence in publications before loading. Applicability and upstream completeness require independent checks. An unavailable edition or scope stays unmeasured. A single vote does not establish full voting history.',
    '',
    '| Signal | Observed | Measured pairs | Unmeasured | Continuing | Gains | Losses |',
    '|---|---:|---:|---:|---:|---:|---:|',
  ];
  for (const [i, name] of signals.entries()) {
    const n = sum((g) => (g.known & flag(name) ? g.pairs : 0));
    const compared = sum((g) => g.compared[i] ?? 0);
    const observed = sum((g) => g.hits[i] ?? 0);
    const changes = compared
      ? [
          amount(compared),
          amount(sum((g) => g.gains[i] ?? 0)),
          amount(sum((g) => g.losses[i] ?? 0)),
        ]
      : ['—', '—', '—'];
    lines.push(
      '| ' +
        [
          labels[name],
          n ? amount(observed) : '—',
          amount(n),
          amount(book.rows.length - n),
          ...changes,
        ].join(' | ') +
        ' |',
    );
  }
  if (sum((g) => g.expected))
    lines.push(
      '',
      amount(sum((g) => g.linked)) +
        ' of ' +
        amount(sum((g) => g.expected)) +
        ' published in-term roll call opportunities have a member record across ' +
        amount(sum((g) => g.withCalls)) +
        ' assignments with a known start date and eligible calls. Missing chambers, missing sessions and earlier service require separate review.',
    );
  lines.push(...voteSummary(book.rows));
  if (book.photoLane !== undefined) {
    const overall = book.photoLane.overall;
    const shareText = overall.share === null ? '—' : `${(overall.share * 100).toFixed(1)}%`;
    lines.push(
      '',
      `Known free pictures: ${amount(overall.knownFreePicturesShown)} of ${amount(overall.knownFreePictures)} shown (${shareText}, ${amount(overall.gapCount)} remaining; ${amount(overall.totalOffices)} total offices, excluded states: ${book.photoLane.excludedStates.join(', ')}).`,
    );
  }
  return lines.join('\n');
}

export async function publishAssignments(
  bucket: DataBucket,
  version: string,
  fullDigest: string,
  day: string,
  inventory: Inventory,
  data: HolderSignals,
) {
  const input = await readHolderInputs(bucket, version, fullDigest, data);
  const prior = await bucket.getJson(holderKey, HolderLedgerSchema);
  if (prior && prior.day > day) throw Error('Assignment history is newer');
  // The pinned report is independent of money. On the first run after an upgrade
  // the day may already have an assignment ledger, but no matching vote work yet.
  const report =
    input.pins.records &&
    !input.unavailable.has('voteLinked') &&
    !input.unavailable.has('issueLinked')
      ? VoteBatchesSchema.parse({
          schema: 1,
          day,
          full: version,
          records: input.pins.records,
          packets: data.batches(),
        })
      : null;
  if (report) checkBatches(report, input.rows);
  async function publishVotes() {
    await input.verify();
    if (!report) return '';
    await bucket.putJson(voteBatchPath(report), report, VoteBatchesSchema);
    return '\n' + batchSummary(report);
  }
  // A retry against the same day and identical inputs must preserve the original
  // comparison. Never publish movement against the previous attempt itself.
  if (prior && prior.day === day && JSON.stringify(input.pins) === JSON.stringify(prior.pins)) {
    return assignmentSummary(prior) + (await publishVotes());
  }
  const book = assignmentLedger(day, inventory, input, prior);
  const key =
    'reports/collection/v1/holders/' +
    day +
    '/' +
    Object.values(book.pins)
      .map((p) => p ?? 'absent')
      .join('_') +
    '.json';
  await bucket.putJson(key, book, HolderLedgerSchema);
  const review = await publishVotes();
  await bucket.putJson(holderKey, book, HolderLedgerSchema);
  return assignmentSummary(book) + review;
}
