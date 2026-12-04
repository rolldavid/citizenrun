// PIPE-money-reports: what the owner reads and what `/how-we-count` publishes, written by
// `money-build` into its stage output (no bundle version exists yet) and copied by `money-bundle`
// to `reports/funding/<version>/`, each queue under `queues/`. Ids, codes, counts, dates and cents
// only: no individual's name, transaction id or memo text reaches any of these files. Pure.
import { IsoDateSchema, IsoInstantSchema } from '@citizenrun/shared';
import { CycleSchema, FecCandidateIdSchema, FecCommitteeIdSchema } from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { queuesOverItemised } from './status.ts';
import { LinkQueueItemSchema } from './types.ts';
import type { BMoneyFiler, LinkQueueItem, RawCheckLine } from './types.ts';

const Count = z.int().min(0);
const Cents = z.int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);
const FileNumber = z.int().min(1).max(99_999_999);
const EntityKey = z.string().min(1).max(200);
const Header = { version: z.literal(1), generated_at: IsoInstantSchema };

const LINE23_STATUSES = [
  'reconciled',
  'unreconciled',
  'complete',
  'lagging',
  'over_itemised',
  'no_report',
  'not_yet_due',
] as const;
const SPEND_STATUSES = [
  'complete',
  'partial',
  'over_itemised',
  'held',
  'no_report',
  'not_yet_due',
  'reconciled',
  'unreconciled',
] as const;

/** `report-filers-by-status`: per cycle, the filers of each status, per channel family. */
export const FilersByStatusReportSchema = z.strictObject({
  ...Header,
  cycles: z.array(
    z.strictObject({
      cycle: CycleSchema,
      filers: Count,
      line23: z.strictObject(Object.fromEntries(LINE23_STATUSES.map((s) => [s, Count]))),
      spend: z.strictObject(Object.fromEntries(SPEND_STATUSES.map((s) => [s, Count]))),
    }),
  ),
});

/** `report-failed-reads`: reader faults, unreconciled committees with their per-filing differences, gaps. */
export const FailedReadsReportSchema = z.strictObject({
  ...Header,
  reader_faults: z.array(
    z.strictObject({
      committee_id: FecCommitteeIdSchema,
      cycle: CycleSchema.nullable(),
      file_number: FileNumber.nullable(),
      reason: z.string().min(1).max(40),
      line: z.int().min(1).nullable(),
    }),
  ),
  unreconciled: z.array(
    z.strictObject({
      committee_id: FecCommitteeIdSchema,
      cycle: CycleSchema,
      filings: z.array(
        z.strictObject({
          file_number: FileNumber,
          coverage_from: IsoDateSchema,
          coverage_through: IsoDateSchema,
          line23_cents: Cents,
          rows_cents: Cents,
          difference_cents: Cents,
          // |rows - line 23| x 10000 / line 23, rounded down; null for a zero line
          difference_bp: Count.nullable(),
        }),
      ),
    }),
  ),
  gaps: z.array(
    z.strictObject({
      committee_id: FecCommitteeIdSchema,
      cycle: CycleSchema,
      kind: z.enum(['gap', 'missing_start']),
      gap_after: IsoDateSchema.nullable(),
    }),
  ),
  raw_unfetched: z.array(
    z.strictObject({
      committee_id: FecCommitteeIdSchema,
      file_number: FileNumber,
      reason: z.enum(['refused', 'unavailable', 'deferred']),
    }),
  ),
  headers_pending: Count,
});

/** The kinds of the link review queue (12b PIPE-money-reports). */
export const LINK_QUEUE_KINDS = [
  'u_link',
  'principal_not_pa',
  'recoded_committee',
  'new_candidate_id',
  'filed_candidate_proposal',
  'unmatched_filed_candidate',
  'missing_candidate_id',
  'via_jfc_ambiguous',
] as const;

const Items = <T extends z.ZodType>(item: T) => z.strictObject({ ...Header, items: z.array(item) });

export const LinksQueueSchema = Items(LinkQueueItemSchema);

/** A held spender, or a spender that may be a person (ids and counts only). */
export const HeldSpenderQueueItemSchema = z.strictObject({
  kind: z.literal('held_spender'),
  personKey: z.null(),
  cycle: CycleSchema,
  candidateId: FecCandidateIdSchema.nullable(),
  committeeId: FecCommitteeIdSchema.nullable(),
  evidence: z.record(
    z.string().min(1).max(60),
    z.union([z.string().max(200), z.number(), z.boolean(), z.null()]),
  ),
});
export type HeldSpenderQueueItem = z.infer<typeof HeldSpenderQueueItemSchema>;
export const HeldSpendersQueueSchema = Items(HeldSpenderQueueItemSchema);

export const OverItemisedQueueSchema = Items(
  z.strictObject({
    entity_key: EntityKey,
    cycle: CycleSchema,
    channel: z.enum(['line23', 'spending']),
    summary_cents: Cents.nullable(),
    itemised_cents: Cents.nullable(),
  }),
);

export const PlatformCandidatesQueueSchema = Items(LinkQueueItemSchema);
export const EntityKeysQueueSchema = Items(EntityKey);
export const QuotesFailedQueueSchema = Items(z.string().min(1).max(2400));

/** Each report's name (its JSON file name without `.json`) and schema, in write order. */
export const REPORT_SCHEMAS = {
  'report-filers-by-status': FilersByStatusReportSchema,
  'report-failed-reads': FailedReadsReportSchema,
  'queue-links': LinksQueueSchema,
  'queue-held-spenders': HeldSpendersQueueSchema,
  'queue-over-itemised': OverItemisedQueueSchema,
  'queue-platform-candidates': PlatformCandidatesQueueSchema,
  'queue-display-names': EntityKeysQueueSchema,
  'queue-groups': EntityKeysQueueSchema,
  'queue-quotes-failed': QuotesFailedQueueSchema,
} as const satisfies Readonly<Record<string, z.ZodType>>;
export type ReportName = keyof typeof REPORT_SCHEMAS;
export const REPORT_NAMES = Object.keys(REPORT_SCHEMAS) as ReportName[];

/**
 * The stage file of a report: its name with `-` as `_` (`report_filers_by_status`), a one-row
 * NDJSON file, because the runner's file names are `[a-z0-9_]` only.
 */
export function reportFileName(name: ReportName): string {
  return name.replaceAll('-', '_');
}

export type ReportInputs = {
  readonly cycles: readonly number[];
  readonly generatedAt: string;
  readonly filers: readonly BMoneyFiler[];
  /** Entity key → its FEC designation. */
  readonly designations: ReadonlyMap<string, string | null>;
  readonly rawChecks: readonly RawCheckLine[];
  readonly readerFaults: readonly {
    committee_id: string;
    cycle: number | null;
    file_number: number | null;
    reason: string;
    line: number | null;
  }[];
  readonly gaps: readonly {
    committee_id: string;
    cycle: number;
    kind: 'gap' | 'missing_start';
    gap_after: string | null;
  }[];
  readonly rawUnfetched: readonly {
    committee_id: string;
    file_number: number;
    reason: 'refused' | 'unavailable' | 'deferred';
  }[];
  readonly headersPending: number;
  readonly linkQueue: readonly LinkQueueItem[];
  readonly heldSpenders: readonly HeldSpenderQueueItem[];
  readonly platformCandidates: readonly LinkQueueItem[];
  readonly displayNames: readonly string[];
  readonly groups: readonly string[];
  readonly quotesFailed: readonly string[];
};

function byText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function queueOrder(a: LinkQueueItem, b: LinkQueueItem): number {
  return (
    byText(a.kind, b.kind) ||
    a.cycle - b.cycle ||
    byText(a.committeeId ?? '', b.committeeId ?? '') ||
    byText(a.candidateId ?? '', b.candidateId ?? '') ||
    byText(a.personKey ?? '', b.personKey ?? '') ||
    byText(JSON.stringify(a.evidence), JSON.stringify(b.evidence))
  );
}

/** |rows - line| in basis points of the line, rounded down; null for a zero line. */
export function differenceBp(rowsCents: number, line23Cents: number): number | null {
  if (line23Cents === 0) {
    return null;
  }
  return Math.floor((Math.abs(rowsCents - line23Cents) * 10_000) / Math.abs(line23Cents));
}

function zeroCounts(statuses: readonly string[]): Record<string, number> {
  return Object.fromEntries(statuses.map((status) => [status, 0]));
}

/** Every report and queue file of the build, each validated with its schema. */
export function buildReports(input: ReportInputs): { name: ReportName; json: unknown }[] {
  const header = { version: 1 as const, generated_at: input.generatedAt };

  const cycles = [...new Set(input.cycles)]
    .sort((a, b) => a - b)
    .map((cycle) => {
      const line23 = zeroCounts(LINE23_STATUSES);
      const spend = zeroCounts(SPEND_STATUSES);
      let filers = 0;
      for (const filer of input.filers) {
        if (filer.cycle !== cycle) {
          continue;
        }
        filers += 1;
        line23[filer.line23_status] = (line23[filer.line23_status] ?? 0) + 1;
        if (filer.spend_status !== null) {
          spend[filer.spend_status] = (spend[filer.spend_status] ?? 0) + 1;
        }
      }
      return { cycle, filers, line23, spend };
    });

  const unreconciled = input.rawChecks
    .filter((line) => line.outcome === 'unreconciled')
    .sort((a, b) => byText(a.committeeId, b.committeeId) || a.cycle - b.cycle)
    .map((line) => ({
      committee_id: line.committeeId,
      cycle: line.cycle,
      filings: [...line.checks]
        .sort((a, b) => byText(a.coverageFrom, b.coverageFrom) || a.fileNumber - b.fileNumber)
        .map((check) => ({
          file_number: check.fileNumber,
          coverage_from: check.coverageFrom,
          coverage_through: check.coverageThrough,
          line23_cents: check.line23Cents,
          rows_cents: check.rowsCents,
          difference_cents: check.rowsCents - check.line23Cents,
          difference_bp: differenceBp(check.rowsCents, check.line23Cents),
        })),
    }));

  const overItemised: z.infer<typeof OverItemisedQueueSchema>['items'] = [];
  for (const filer of [...input.filers].sort(
    (a, b) => byText(a.entity_key, b.entity_key) || a.cycle - b.cycle,
  )) {
    const designation = input.designations.get(filer.entity_key) ?? null;
    if (queuesOverItemised(filer.line23_status, designation)) {
      overItemised.push({
        entity_key: filer.entity_key,
        cycle: filer.cycle,
        channel: 'line23',
        summary_cents: filer.line23_summary_cents,
        itemised_cents: filer.line23_itemised_cents,
      });
    }
    // A joint fundraising filer keeps its status and is never queued (PIPE-money-status).
    if (filer.spend_status === 'over_itemised' && designation !== 'J') {
      overItemised.push({
        entity_key: filer.entity_key,
        cycle: filer.cycle,
        channel: 'spending',
        summary_cents: filer.ie_summary_cents,
        itemised_cents: filer.ie_itemised_cents,
      });
    }
  }

  const linkKinds: ReadonlySet<string> = new Set(LINK_QUEUE_KINDS);
  const reports: { name: ReportName; json: unknown }[] = [
    {
      name: 'report-filers-by-status',
      json: { ...header, cycles },
    },
    {
      name: 'report-failed-reads',
      json: {
        ...header,
        reader_faults: [...input.readerFaults].sort(
          (a, b) =>
            byText(a.committee_id, b.committee_id) ||
            (a.cycle ?? 0) - (b.cycle ?? 0) ||
            (a.file_number ?? 0) - (b.file_number ?? 0),
        ),
        unreconciled,
        gaps: [...input.gaps].sort(
          (a, b) => byText(a.committee_id, b.committee_id) || a.cycle - b.cycle,
        ),
        raw_unfetched: [...input.rawUnfetched].sort(
          (a, b) => byText(a.committee_id, b.committee_id) || a.file_number - b.file_number,
        ),
        headers_pending: input.headersPending,
      },
    },
    {
      name: 'queue-links',
      json: {
        ...header,
        items: input.linkQueue.filter((item) => linkKinds.has(item.kind)).sort(queueOrder),
      },
    },
    {
      name: 'queue-held-spenders',
      json: {
        ...header,
        items: [...input.heldSpenders].sort(
          (a, b) =>
            a.cycle - b.cycle ||
            byText(a.committeeId ?? '', b.committeeId ?? '') ||
            byText(JSON.stringify(a.evidence), JSON.stringify(b.evidence)),
        ),
      },
    },
    { name: 'queue-over-itemised', json: { ...header, items: overItemised } },
    {
      name: 'queue-platform-candidates',
      json: { ...header, items: [...input.platformCandidates].sort(queueOrder) },
    },
    {
      name: 'queue-display-names',
      json: { ...header, items: [...new Set(input.displayNames)].sort(byText) },
    },
    { name: 'queue-groups', json: { ...header, items: [...new Set(input.groups)].sort(byText) } },
    {
      name: 'queue-quotes-failed',
      json: { ...header, items: [...new Set(input.quotesFailed)].sort(byText) },
    },
  ];
  return reports.map((report) => ({
    name: report.name,
    json: REPORT_SCHEMAS[report.name].parse(report.json),
  }));
}
