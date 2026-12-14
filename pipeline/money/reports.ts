// PIPE-money-reports: what the owner reads and what `/how-we-count` publishes, written by
// `money-build` into its stage output (no bundle version exists yet) and copied by `money-bundle`
// to `reports/funding/<version>/`, each queue under `queues/`. Ids, codes, counts, dates and cents
// only: no individual's name, transaction id or memo text reaches any of these files. Pure.
import { IsoDateSchema, IsoInstantSchema } from '@citizenrun/shared';
import { ROW_FLOOR_CENTS } from '@citizenrun/shared/funding';
import {
  CycleSchema,
  EqualTreatmentSchema,
  FecCandidateIdSchema,
  FecCommitteeIdSchema,
} from '@citizenrun/shared/kinds';
import { z } from 'zod';
import type { RegistrantQueueItem } from './lobbying.ts';
import { PlatformTotalSchema } from './platforms.ts';
import type { PlatformTotal } from './platforms.ts';
import { queuesOverItemised } from './status.ts';
import type { BEntityTopicLink, BIssueMoneyList, TopicQueueFile } from './topics.ts';
import { LinkQueueItemSchema } from './types.ts';
import type {
  BDonorEntity,
  BFinanceFilerLink,
  BMoneyFiler,
  BMoneyPersonCycle,
  BMoneyReceipt,
  LinkQueueItem,
  RawCheckLine,
} from './types.ts';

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

/** The kinds of the link review queue (PIPE-money-reports). */
export const LINK_QUEUE_KINDS = [
  'u_link',
  'principal_not_pa',
  'recoded_committee',
  'new_candidate_id',
  'filed_candidate_proposal',
  'unmatched_filed_candidate',
  'missing_candidate_id',
  'via_jfc_ambiguous',
  'leadership_sponsor',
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

const RegistrantId = z.string().regex(/^[0-9]{1,12}$/);
const FiledName = z.string().min(1).max(500);

/**
 * A proposed LD-203 registrant link (PIPE-money-lobbying): the committee, the PAC name and the
 * organisation as filed, their ids and the registrant's issue codes; never a lobbyist's name.
 */
export const RegistrantQueueItemSchema = z.strictObject({
  committeeId: FecCommitteeIdSchema,
  cmName: FiledName,
  cmCycle: CycleSchema,
  designation: z.string().min(1).max(1).nullable(),
  pacNameAsFiled: FiledName,
  normalised: FiledName,
  registrant: z.strictObject({
    houseRegId: RegistrantId.nullable(),
    senateRegId: RegistrantId.nullable(),
    nameAsFiled: FiledName,
  }),
  ld203: z.strictObject({
    filingId: z.string().min(1).max(64),
    year: z.int().min(1990).max(2100),
    period: z.string().min(1).max(40),
  }),
  issueCodes: z.array(z.string().regex(/^[A-Z]{3}$/)).nullable(),
  otherCommitteesWithSameName: z.array(FecCommitteeIdSchema),
});
export const RegistrantsQueueSchema = Items(RegistrantQueueItemSchema);

/**
 * `report-platform-totals` (PIPE-money-reports "Platform totals"): every line of the conduits
 * output for the build's periods, `small` and `pending_conduit_rows` ones with no number.
 */
export const PlatformTotalsReportSchema = z.strictObject({
  version: z.literal(1),
  conduits_output: IsoInstantSchema.nullable(),
  totals: z.array(PlatformTotalSchema),
});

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
  'queue-lda-registrants': RegistrantsQueueSchema,
  'report-platform-totals': PlatformTotalsReportSchema,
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
  /** The registrant queue (PIPE-money-lobbying); none when absent. */
  readonly registrantQueue?: readonly RegistrantQueueItem[];
  /** The conduits output's platform totals (PIPE-money-platforms); none when absent. */
  readonly platformTotals?: {
    readonly conduitsOutput: string | null;
    readonly totals: readonly PlatformTotal[];
  };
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
    {
      name: 'queue-lda-registrants',
      json: {
        ...header,
        items: [...(input.registrantQueue ?? [])].sort(
          (a, b) =>
            byText(a.committeeId, b.committeeId) || byText(a.ld203.filingId, b.ld203.filingId),
        ),
      },
    },
    {
      name: 'report-platform-totals',
      json: {
        version: 1,
        conduits_output: input.platformTotals?.conduitsOutput ?? null,
        totals: [...(input.platformTotals?.totals ?? [])].sort(
          (a, b) =>
            a.cycle - b.cycle ||
            byText(a.campaign_committee_id, b.campaign_committee_id) ||
            byText(a.platform_committee_id, b.platform_committee_id),
        ),
      },
    },
  ];
  return reports.map((report) => ({
    name: report.name,
    json: REPORT_SCHEMAS[report.name].parse(report.json),
  }));
}

// ---------------------------------------------------------------------------------------------
// The equal-treatment report and the topic queues (PIPE-money-reports, rule P)

export type EqualTreatment = z.infer<typeof EqualTreatmentSchema>;

export type EqualTreatmentInput = {
  /** The bundle's issue lists, in issue sort order (the owner's copy keeps that order). */
  lists: readonly BIssueMoneyList[];
  links: readonly BEntityTopicLink[];
  entities: readonly BDonorEntity[];
  receipts: readonly BMoneyReceipt[];
  financeLinks: readonly BFinanceFilerLink[];
  personCycles: readonly BMoneyPersonCycle[];
  partyOf: (personKey: string) => string | null;
  asOf: string;
};

/** The owner's per-committee figures: private, never in a bundle, a report, the artifact or a log. */
export type OwnerEqualTreatment = {
  version: string;
  as_of: string;
  issues: Array<{
    issue_id: string;
    committees: Array<{
      entity_key: string;
      fec_id: string;
      name_as_filed: string;
      cycles: Array<{
        cycle: number;
        channels: Array<{
          channel: string;
          by_party: PartyCell[];
        }>;
      }>;
    }>;
  }>;
};

type PartyCell = { party: string; rows: number; cents: number; small_group_rows: number };

const NAMING_CHANNELS: ReadonlySet<string> = new Set(['direct', 'earmarked_through']);
const CONTRIBUTION_CHANNELS: ReadonlySet<string> = new Set([
  'direct',
  'earmarked_through',
  'via_jfc',
  'jfc_transfer',
  'bundled_3l',
]);
const SPENDING_CHANNELS: ReadonlySet<string> = new Set([
  'ie_support',
  'ie_oppose',
  'comm_cost_support',
  'comm_cost_oppose',
  'ec',
]);
const NO_PARTY = 'none';

const linkKey = (committeeId: string, scope: string, cycle: number) =>
  `${committeeId}|${scope}|${String(cycle)}`;

/**
 * The people a receipt names on a topic line (L-money-topic-line step 7): a `direct` or
 * `earmarked_through` row to a campaign, at least ROW_FLOOR_CENTS or a small group, whose recipient
 * committee has a P or A campaign link to the person in the row's cycle, where the person's
 * federal cycle is covered and inside the window (`window_first_cycle` at or below the cycle).
 */
export function topicLinePersons(input: {
  financeLinks: readonly BFinanceFilerLink[];
  personCycles: readonly BMoneyPersonCycle[];
}): (row: BMoneyReceipt) => string[] {
  const campaign = new Map<string, string[]>();
  for (const link of input.financeLinks) {
    if (
      link.filer_kind === 'fec_committee' &&
      link.fec_committee_id !== null &&
      (link.fec_designation === 'P' || link.fec_designation === 'A') &&
      link.link_kind === 'campaign'
    ) {
      const key = linkKey(link.fec_committee_id, link.scope, link.cycle);
      const list = campaign.get(key) ?? [];
      list.push(link.person_key);
      campaign.set(key, list);
    }
  }
  const covered = new Set(
    input.personCycles
      .filter(
        (p) => p.scope === 'federal' && p.coverage === 'covered' && p.window_first_cycle <= p.cycle,
      )
      .map((p) => `${p.person_key}|${String(p.cycle)}`),
  );
  return (row) => {
    if (
      !NAMING_CHANNELS.has(row.channel) ||
      row.recipient_kind !== 'campaign' ||
      row.recipient_committee_id === null ||
      !(row.small_group || (row.amount_net_cents ?? 0) >= ROW_FLOOR_CENTS)
    ) {
      return [];
    }
    const persons = campaign.get(linkKey(row.recipient_committee_id, row.scope, row.cycle)) ?? [];
    return [...new Set(persons)]
      .filter((person) => covered.has(`${person}|${String(row.cycle)}`))
      .sort(byText);
  };
}

function receiptsByEntity(receipts: readonly BMoneyReceipt[]): Map<string, BMoneyReceipt[]> {
  const out = new Map<string, BMoneyReceipt[]>();
  for (const row of receipts) {
    const list = out.get(row.entity_key) ?? [];
    list.push(row);
    out.set(row.entity_key, list);
  }
  return out;
}

const listedOf = (links: readonly BEntityTopicLink[], issueId: string): BEntityTopicLink[] =>
  links.filter((link) => link.issue_id === issueId && link.status === 'listed');

function sortedRecord(record: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(record).sort(([a], [b]) => byText(a, b)));
}

/**
 * The published aggregate of each issue (EqualTreatmentSchema), by issue id: its listed committees
 * and, per party key or `none`, the people whose topic line would name at least one of them. Every
 * issue of `lists` has one, an issue with no listed committee included.
 */
export function equalTreatmentAggregates(input: EqualTreatmentInput): Map<string, EqualTreatment> {
  const personsOf = topicLinePersons(input);
  const byEntity = receiptsByEntity(input.receipts);
  const out = new Map<string, EqualTreatment>();
  for (const list of input.lists) {
    const listed = listedOf(input.links, list.issue_id);
    const people = new Set<string>();
    for (const link of listed) {
      for (const row of byEntity.get(link.entity_key) ?? []) {
        for (const person of personsOf(row)) {
          people.add(person);
        }
      }
    }
    const byParty: Record<string, number> = {};
    for (const person of people) {
      const party = input.partyOf(person) ?? NO_PARTY;
      byParty[party] = (byParty[party] ?? 0) + 1;
    }
    out.set(
      list.issue_id,
      EqualTreatmentSchema.parse({
        committees_listed: listed.length,
        people_named: sortedRecord(byParty),
        as_of: input.asOf,
      }),
    );
  }
  return out;
}

const FEC_ENTITY = /^fec:(C\d{8})$/;

/**
 * The owner's private copy: for every listed committee of every issue, per cycle and channel of
 * its rows, per recipient party, the rows, the sum of the non-null net cents and the small-group
 * rows. A contribution reaches its person through the recipient committee's link of the cycle, a
 * spending row through its candidate's. No person key, person name or row key is in it.
 */
export function equalTreatmentOwnerCopy(
  input: EqualTreatmentInput & { version: string },
): OwnerEqualTreatment {
  const committeeLinks = new Map<string, string[]>();
  const candidateLinks = new Map<string, string[]>();
  for (const link of input.financeLinks) {
    const target =
      link.filer_kind === 'fec_committee' && link.fec_committee_id !== null
        ? { map: committeeLinks, id: link.fec_committee_id }
        : link.filer_kind === 'fec_candidate' && link.fec_candidate_id !== null
          ? { map: candidateLinks, id: link.fec_candidate_id }
          : null;
    if (target !== null) {
      const key = linkKey(target.id, link.scope, link.cycle);
      const list = target.map.get(key) ?? [];
      list.push(link.person_key);
      target.map.set(key, list);
    }
  }
  const partiesOf = (row: BMoneyReceipt): string[] => {
    let persons: string[] = [];
    if (CONTRIBUTION_CHANNELS.has(row.channel) && row.recipient_committee_id !== null) {
      persons = committeeLinks.get(linkKey(row.recipient_committee_id, row.scope, row.cycle)) ?? [];
    } else if (SPENDING_CHANNELS.has(row.channel) && row.candidate_id !== null) {
      persons = candidateLinks.get(linkKey(row.candidate_id, row.scope, row.cycle)) ?? [];
    }
    const parties = new Set(persons.map((person) => input.partyOf(person) ?? NO_PARTY));
    return parties.size === 0 ? [NO_PARTY] : [...parties].sort(byText);
  };
  const entities = new Map(input.entities.map((entity) => [entity.source_key, entity]));
  const byEntity = receiptsByEntity(input.receipts);
  const issues: OwnerEqualTreatment['issues'] = [];
  for (const list of input.lists) {
    const committees: OwnerEqualTreatment['issues'][number]['committees'] = [];
    for (const link of listedOf(input.links, list.issue_id)) {
      const entity = entities.get(link.entity_key);
      const fecId =
        entity?.fec_committee_id ?? FEC_ENTITY.exec(link.entity_key)?.[1] ?? link.entity_key;
      const cells = new Map<string, { rows: number; cents: number; small_group_rows: number }>();
      for (const row of byEntity.get(link.entity_key) ?? []) {
        for (const party of partiesOf(row)) {
          const key = JSON.stringify([row.cycle, row.channel, party]);
          const cell = cells.get(key) ?? { rows: 0, cents: 0, small_group_rows: 0 };
          cell.rows += 1;
          cell.cents += row.amount_net_cents ?? 0;
          cell.small_group_rows += row.small_group ? 1 : 0;
          cells.set(key, cell);
        }
      }
      const cycles = new Map<number, Map<string, PartyCell[]>>();
      for (const [key, cell] of cells) {
        const [cycle, channel, party] = JSON.parse(key) as [number, string, string];
        const channels = cycles.get(cycle) ?? new Map<string, PartyCell[]>();
        const parties = channels.get(channel) ?? [];
        parties.push({ party, ...cell });
        channels.set(channel, parties);
        cycles.set(cycle, channels);
      }
      committees.push({
        entity_key: link.entity_key,
        fec_id: fecId,
        name_as_filed: entity?.name_as_filed ?? '',
        cycles: [...cycles.entries()]
          .sort(([a], [b]) => a - b)
          .map(([cycle, channels]) => ({
            cycle,
            channels: [...channels.entries()]
              .sort(([a], [b]) => byText(a, b))
              .map(([channel, byParty]) => ({
                channel,
                by_party: byParty.sort((a, b) => byText(a.party, b.party)),
              })),
          })),
      });
    }
    committees.sort((a, b) => byText(a.fec_id, b.fec_id));
    issues.push({ issue_id: list.issue_id, committees });
  }
  return { version: input.version, as_of: input.asOf, issues };
}

/** The topic queues as report entries, `topics/<issue id>` each, the file unchanged. */
export function topicQueueReports(
  queues: readonly TopicQueueFile[],
): Array<{ name: string; json: unknown }> {
  return queues.map((queue) => ({ name: `topics/${queue.issue_id}`, json: queue }));
}
