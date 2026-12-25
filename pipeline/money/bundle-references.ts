// Filters money bundle rows against the accepted full edition's people keys so a person not yet
// present in the accepted directory is set aside with a logged count instead of rejecting the
// entire money edition at load time. Filing keys resolve through candidacy_filings and pass
// through here.
import {
  BUNDLE_SCHEMA_REVISION,
  BundleManifestSchema,
  BundlePointerSchema,
  SourceKeySchema,
} from '@citizenrun/shared';
import type { BundleLoadStatus } from '@citizenrun/shared';
import { z } from 'zod';
import { currentLoads } from '../bundle/load-status.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  manifestDigestNow,
  readManifest,
  verifiedRows,
} from '../ops/office-coverage/report/reader.ts';
import type { MoneyRows } from './bundle-rows.ts';
import { withoutWithdrawnFilers } from './bundle-spending.ts';
import type { SpendingFiles } from './bundle-spending.ts';
import type { GateContext } from './gates.ts';
import type { BMoneyReceipt } from './types.ts';

const PersonKeyRowSchema = z.object({ source_key: SourceKeySchema }).transform((r) => r.source_key);
const FederalOfficeRowSchema = z
  .object({ source_key: SourceKeySchema, office_type_id: z.string() })
  .transform((r): { officeKey: string; officeType: 'us-house' | 'us-senate' } | null =>
    r.office_type_id === 'us-house' || r.office_type_id === 'us-senate'
      ? { officeKey: r.source_key, officeType: r.office_type_id }
      : null,
  );
const HolderRowSchema = z
  .object({
    office_key: SourceKeySchema,
    person_key: SourceKeySchema,
    until: z.string().nullable(),
  })
  .transform((r) =>
    r.until === null ? { officeKey: r.office_key, personKey: r.person_key } : null,
  );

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
const STATE_CHANNELS: ReadonlySet<string> = new Set(['state_direct', 'state_ie']);
const LINK_DESIGNATIONS: ReadonlySet<string> = new Set(['P', 'A', 'D', 'J']);

export type AcceptedDirectory = {
  readonly version: string;
  readonly manifestSha256: string | null;
  readonly people: ReadonlySet<string>;
  readonly federalHolders: GateContext['currentOfficeholders'] | null;
};

export type AcceptedFilterCounts = {
  readonly peopleDropped: number;
  readonly financeFilerLinks: number;
  readonly moneyReceipts: number;
  readonly moneyPersonCycles: number;
  readonly labelChanges: number;
  readonly stateLobbyingRows: number;
  readonly moneyCategoryBreakdowns: number;
  readonly moneySpendingLines: number;
  readonly moneySpendingPayees: number;
  readonly moneyWinBenchmarkWinners: number;
};

/** Raised when the load receipt names an accepted full edition that cannot be verified. */
export class AcceptedDirectoryUnavailableError extends Error {
  override readonly name = 'AcceptedDirectoryUnavailableError';

  constructor(version: string) {
    super(`accepted full edition ${version} could not be verified`);
  }
}

/** True when a person key can resolve against the accepted directory or candidacy_filings. */
export function isAcceptedPerson(personKey: string, acceptedPeople: ReadonlySet<string>): boolean {
  return personKey.startsWith('filing:') || acceptedPeople.has(personKey);
}

async function readFullDirectory(bucket: DataBucket, version: string): Promise<AcceptedDirectory> {
  const pin = await readManifest(bucket, version, BundleManifestSchema, 'full');
  if (pin.manifest.kind !== 'full' || pin.manifest.schema_revision > BUNDLE_SCHEMA_REVISION) {
    throw new Error('full manifest');
  }
  const peopleParts = pin.manifest.files.filter((f) => f.name === 'people');
  if (!peopleParts.length || new Set(peopleParts.map((f) => f.path)).size !== peopleParts.length) {
    throw new Error('full people parts');
  }
  const people = new Set<string>();
  for (const part of peopleParts) {
    if (part.path.split('/').includes('..')) throw new Error('full path');
    let count = 0;
    for await (const key of verifiedRows(
      bucket,
      pin.key,
      { ...part, part: part.state ?? '' },
      PersonKeyRowSchema,
      'people',
    )) {
      count += 1;
      people.add(key);
    }
    if (count !== part.rows) throw new Error('full people count');
  }

  let federalHolders: GateContext['currentOfficeholders'] | null = null;
  const officeParts = pin.manifest.files.filter((f) => f.name === 'offices');
  const holderParts = pin.manifest.files.filter((f) => f.name === 'officeholders');
  if (
    officeParts.length > 0 &&
    holderParts.length > 0 &&
    new Set(officeParts.map((f) => f.path)).size === officeParts.length &&
    new Set(holderParts.map((f) => f.path)).size === holderParts.length
  ) {
    const officeType = new Map<string, 'us-house' | 'us-senate'>();
    for (const part of officeParts) {
      if (part.path.split('/').includes('..')) throw new Error('full path');
      let count = 0;
      for await (const row of verifiedRows(
        bucket,
        pin.key,
        { ...part, part: part.state ?? '' },
        FederalOfficeRowSchema,
        'offices',
      )) {
        count += 1;
        if (row !== null) {
          officeType.set(row.officeKey, row.officeType);
        }
      }
      if (count !== part.rows) throw new Error('full offices count');
    }
    const holders: { personKey: string; officeType: 'us-house' | 'us-senate' }[] = [];
    for (const part of holderParts) {
      if (part.path.split('/').includes('..')) throw new Error('full path');
      let count = 0;
      for await (const row of verifiedRows(
        bucket,
        pin.key,
        { ...part, part: part.state ?? '' },
        HolderRowSchema,
        'officeholders',
      )) {
        count += 1;
        if (row !== null) {
          const type = officeType.get(row.officeKey);
          if (type !== undefined) {
            holders.push({ personKey: row.personKey, officeType: type });
          }
        }
      }
      if (count !== part.rows) throw new Error('full officeholders count');
    }
    federalHolders = holders;
  }

  if ((await manifestDigestNow(bucket, pin.key)) !== pin.sha256) {
    throw new Error('full moved');
  }
  return {
    version,
    manifestSha256: pin.sha256,
    people,
    federalHolders,
  };
}

function activeFullVersion(loads: BundleLoadStatus | null): string | null {
  return loads?.loads.find((row) => row.kind === 'full')?.active?.version ?? null;
}

/**
 * Loads the accepted full edition's people keys (and current federal officeholders when present).
 * Prefers the worker's active full version from `currentLoads`; falls back to the published full
 * pointer only when no fresh load receipt exists and a verified full manifest is present in the
 * bucket. Returns null when no full edition is available (such as isolated unit tests).
 */
export async function loadAcceptedDirectory(
  ctx: RunContext,
  clock: () => Date = () => new Date(),
): Promise<AcceptedDirectory | null> {
  const status = await currentLoads(ctx.bucket, clock);
  if (status.status === 'ok') {
    const active = activeFullVersion(status.report);
    if (active === null) {
      ctx.log.warn('money.accepted_directory_unavailable', { reason: 'no_active_full' });
      return null;
    }
    try {
      return await readFullDirectory(ctx.bucket, active);
    } catch {
      throw new AcceptedDirectoryUnavailableError(active);
    }
  }
  const pointer = await ctx.bucket.readIndexFile(bucketKeys.pointer('full'), BundlePointerSchema);
  if (pointer === null) {
    return null;
  }
  try {
    return await readFullDirectory(ctx.bucket, pointer.version);
  } catch {
    ctx.log.warn('money.accepted_directory_unavailable', { reason: status.status });
    return null;
  }
}

/** True when a receipt resolves through at least one finance link in `links`. */
function receiptResolves(links: MoneyRows['finance_filer_links'], row: BMoneyReceipt): boolean {
  return links.some((link) => {
    if (link.scope !== row.scope || link.cycle !== row.cycle) {
      return false;
    }
    if (CONTRIBUTION_CHANNELS.has(row.channel)) {
      return (
        link.filer_kind === 'fec_committee' &&
        link.fec_committee_id === row.recipient_committee_id &&
        LINK_DESIGNATIONS.has(link.fec_designation ?? '')
      );
    }
    if (STATE_CHANNELS.has(row.channel)) {
      return link.filer_kind === 'state_filer' && link.state_filer_id === row.state_filer_id;
    }
    return (
      SPENDING_CHANNELS.has(row.channel) &&
      link.filer_kind === 'fec_candidate' &&
      link.fec_candidate_id === row.candidate_id
    );
  });
}

function receiptLinkIndex(
  links: MoneyRows['finance_filer_links'],
): (row: BMoneyReceipt) => boolean {
  const federalCommittees = new Set<string>();
  const federalCandidates = new Set<string>();
  const stateFilers = new Set<string>();
  for (const link of links) {
    if (
      link.filer_kind === 'fec_committee' &&
      link.fec_committee_id !== null &&
      LINK_DESIGNATIONS.has(link.fec_designation ?? '')
    ) {
      federalCommittees.add(`${link.scope}|${String(link.cycle)}|${link.fec_committee_id}`);
    } else if (link.filer_kind === 'fec_candidate' && link.fec_candidate_id !== null) {
      federalCandidates.add(`${link.scope}|${String(link.cycle)}|${link.fec_candidate_id}`);
    } else if (link.filer_kind === 'state_filer' && link.state_filer_id !== null) {
      stateFilers.add(`${link.scope}|${String(link.cycle)}|${link.state_filer_id}`);
    }
  }
  return (row: BMoneyReceipt): boolean => {
    if (CONTRIBUTION_CHANNELS.has(row.channel)) {
      return (
        row.recipient_committee_id !== null &&
        federalCommittees.has(`${row.scope}|${String(row.cycle)}|${row.recipient_committee_id}`)
      );
    }
    if (STATE_CHANNELS.has(row.channel)) {
      return (
        row.state_filer_id !== null &&
        stateFilers.has(`${row.scope}|${String(row.cycle)}|${row.state_filer_id}`)
      );
    }
    if (SPENDING_CHANNELS.has(row.channel)) {
      return (
        row.candidate_id !== null &&
        federalCandidates.has(`${row.scope}|${String(row.cycle)}|${row.candidate_id}`)
      );
    }
    return receiptResolves(links, row);
  };
}

export type FilteredMoneyRows = {
  readonly rows: MoneyRows;
  readonly changed: boolean;
  readonly droppedPeople: ReadonlySet<string>;
  readonly counts: {
    readonly financeFilerLinks: number;
    readonly moneyReceipts: number;
    readonly moneyPersonCycles: number;
    readonly labelChanges: number;
  };
};

/**
 * Sets aside rows in `finance_filer_links`, `money_person_cycles`, `label_changes`, and any
 * `money_receipts` that no longer resolve through a surviving link when a row's `person_key` is
 * absent from the accepted directory.
 */
export function filterMoneyRowsByAcceptedPeople(
  input: MoneyRows,
  acceptedPeople: ReadonlySet<string>,
): FilteredMoneyRows {
  const droppedPeople = new Set<string>();
  const keptLinks = input.finance_filer_links.filter((link) => {
    if (isAcceptedPerson(link.person_key, acceptedPeople)) {
      return true;
    }
    droppedPeople.add(link.person_key);
    return false;
  });
  const financeFilerLinks = input.finance_filer_links.length - keptLinks.length;

  let keptReceipts = input.money_receipts;
  let moneyReceipts = 0;
  if (financeFilerLinks > 0) {
    const resolves = receiptLinkIndex(keptLinks);
    keptReceipts = input.money_receipts.filter((receipt) => resolves(receipt));
    moneyReceipts = input.money_receipts.length - keptReceipts.length;
  }

  const keptCycles = input.money_person_cycles.filter((cycle) => {
    if (isAcceptedPerson(cycle.person_key, acceptedPeople)) {
      return true;
    }
    droppedPeople.add(cycle.person_key);
    return false;
  });
  const moneyPersonCycles = input.money_person_cycles.length - keptCycles.length;

  const keptLabels = input.label_changes.filter((change) => {
    const personKey = (change as { person_key?: unknown }).person_key;
    if (typeof personKey === 'string' && !isAcceptedPerson(personKey, acceptedPeople)) {
      droppedPeople.add(personKey);
      return false;
    }
    return true;
  });
  const labelChanges = input.label_changes.length - keptLabels.length;

  const changed =
    financeFilerLinks > 0 || moneyReceipts > 0 || moneyPersonCycles > 0 || labelChanges > 0;
  return {
    rows: changed
      ? {
          ...input,
          finance_filer_links: keptLinks,
          money_receipts: keptReceipts,
          money_person_cycles: keptCycles,
          label_changes: keptLabels,
        }
      : input,
    changed,
    droppedPeople,
    counts: {
      financeFilerLinks,
      moneyReceipts,
      moneyPersonCycles,
      labelChanges,
    },
  };
}

/** Sets aside state lobbying rows whose non-null `person_key` is absent from the accepted directory. */
export function filterLobbyingByAcceptedPeople(
  lobbying: readonly unknown[],
  acceptedPeople: ReadonlySet<string>,
): { rows: unknown[]; dropped: number; droppedPeople: ReadonlySet<string> } {
  const droppedPeople = new Set<string>();
  const rows = lobbying.filter((row) => {
    const personKey = (row as { person_key?: unknown } | null)?.person_key;
    if (typeof personKey === 'string' && !isAcceptedPerson(personKey, acceptedPeople)) {
      droppedPeople.add(personKey);
      return false;
    }
    return true;
  });
  return { rows, dropped: lobbying.length - rows.length, droppedPeople };
}

/**
 * Sets aside spending lines and payees whose own campaign or state link was dropped by the
 * accepted-directory filter.
 */
export function filterSpendingByAcceptedPeople(
  files: SpendingFiles,
  beforeAcceptedLinks: MoneyRows['finance_filer_links'],
  afterAcceptedLinks: MoneyRows['finance_filer_links'],
): { files: SpendingFiles; linesDropped: number; payeesDropped: number } {
  const filtered = withoutWithdrawnFilers(files, beforeAcceptedLinks, afterAcceptedLinks);
  return {
    files: filtered,
    linesDropped: files.lines.length - filtered.lines.length,
    payeesDropped: files.payees.length - filtered.payees.length,
  };
}

export function totalSetAside(counts: AcceptedFilterCounts): number {
  return (
    counts.financeFilerLinks +
    counts.moneyReceipts +
    counts.moneyPersonCycles +
    counts.labelChanges +
    counts.stateLobbyingRows +
    counts.moneyCategoryBreakdowns +
    counts.moneySpendingLines +
    counts.moneySpendingPayees +
    counts.moneyWinBenchmarkWinners
  );
}

/**
 * Permits one money rebuild on unchanged inputs when the last published money edition was
 * rejected by the worker and either the loader changed (`bundles/index/loader.json`) or a full
 * edition was accepted since that rejected edition was published. Because the newly published
 * edition's `published_at` moves past that timestamp, a repeated refusal cannot loop.
 */
export function shouldRetryRejectedMoney(input: {
  readonly loads: BundleLoadStatus | null;
  readonly last: { readonly version: string; readonly published_at: string } | null;
  readonly loaderUpdatedAt: string | null;
  readonly now: Date;
}): boolean {
  const { loads, last, loaderUpdatedAt, now } = input;
  if (loads === null || last === null) return false;
  const money = loads.loads.find((row) => row.kind === 'money');
  if (money === undefined || money.latest !== last.version || money.status !== 'rejected') {
    return false;
  }
  const lastPublishedMs = Date.parse(last.published_at);
  const nowMs = now.getTime();
  if (!Number.isFinite(lastPublishedMs) || !Number.isFinite(nowMs)) return false;

  const loaderUpdatedMs = loaderUpdatedAt === null ? Number.NaN : Date.parse(loaderUpdatedAt);
  const loaderChangedSince =
    Number.isFinite(loaderUpdatedMs) &&
    loaderUpdatedMs > lastPublishedMs &&
    loaderUpdatedMs <= nowMs;

  const fullActive = loads.loads.find((row) => row.kind === 'full')?.active;
  const fullLoadedMs = fullActive ? Date.parse(fullActive.loaded_at) : Number.NaN;
  const fullAcceptedSince =
    Number.isFinite(fullLoadedMs) && fullLoadedMs > lastPublishedMs && fullLoadedMs <= nowMs;

  return loaderChangedSince || fullAcceptedSince;
}
