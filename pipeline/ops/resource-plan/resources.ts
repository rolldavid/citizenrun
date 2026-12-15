// The resources that only one writer may use at a time, and how each job of the pipeline
// workflows uses them (D-1006, D-1025, D-1029).
import type { JobFacts, ProviderKey, PublishKind } from './workflow-facts.ts';

export type ResourceKind = 'provider_budget' | 'budget_ledger' | 'publish_pointer' | 'state_store';

export type ResourceSpec = {
  readonly id: string;
  readonly kind: ResourceKind;
  /** `state`: one writer per state; `global`: one writer in all. */
  readonly scope: 'global' | 'state';
  /** What the writers share, in a few words. */
  readonly shared: string;
};

export const RESOURCES: readonly ResourceSpec[] = [
  {
    id: 'ai-ledger',
    kind: 'budget_ledger',
    scope: 'global',
    shared: 'the AI budget ledger and queue',
  },
  {
    id: 'corpus-law-ledger',
    kind: 'budget_ledger',
    scope: 'global',
    shared: "the month's Corpus Law call ledger, read then written with no condition",
  },
  {
    id: 'fec-api-key',
    kind: 'provider_budget',
    scope: 'global',
    shared: "the FEC key's 1,000 requests an hour, paced in each process alone",
  },
  {
    id: 'pipeline-crawl-state',
    kind: 'state_store',
    scope: 'state',
    shared: "a state's crawl pages and body discovery output",
  },
  {
    id: 'pipeline-results-state',
    kind: 'state_store',
    scope: 'state',
    shared: "a state's stored results exports, contests and results output",
  },
  { id: 'publish-filings', kind: 'publish_pointer', scope: 'global', shared: "filings' pointer" },
  {
    id: 'publish-full',
    kind: 'publish_pointer',
    scope: 'global',
    shared: "the full bundle's pointer",
  },
  { id: 'publish-money', kind: 'publish_pointer', scope: 'global', shared: "money's pointer" },
  { id: 'publish-records', kind: 'publish_pointer', scope: 'global', shared: "records' pointer" },
];

export const KEY_RESOURCES: Readonly<Record<ProviderKey, string>> = {
  FEC_API_KEY: 'fec-api-key',
  CORPUS_LAW_KEY: 'corpus-law-ledger',
  ANTHROPIC_API_KEY: 'ai-ledger',
};

export function publishResource(kind: PublishKind): string {
  return `publish-${kind}`;
}

/** Pipeline commands that write every state's store of a resource without holding its group. */
export const EVERY_STATE_WRITERS: Readonly<Record<string, string>> = {
  'results-rekey': 'pipeline-results-state',
};

/**
 * A matrix job that holds a global resource yet keeps one writer inside its run:
 * `one_shard`: the resource's host belongs to exactly one shard of the matrix;
 * `planned_serial`: the plan sets the matrix to one job at a time whenever the key is set.
 */
export type InRunExemption = 'one_shard' | 'planned_serial';
export const IN_RUN_EXEMPTIONS: Readonly<Record<string, Readonly<Record<string, InRunExemption>>>> =
  {
    // Corpus Law's host is packed into one collect shard, the ledger's one writer in the run.
    'pipeline-crawl.yml#collect': { 'corpus-law-ledger': 'one_shard' },
    // The plan's `parallel` output is 1 while the Corpus Law key is set (D-1025 item 3).
    'pipeline-local.yml#local-bodies': { 'corpus-law-ledger': 'planned_serial' },
  };

/** A job's use of one resource. */
export type Consumer = {
  readonly resource: string;
  readonly workflow: string;
  readonly job: string;
  /** Through what the job reaches the resource. */
  readonly via: string;
};

export function jobId(entry: { readonly workflow: string; readonly job: string }): string {
  return `${entry.workflow}#${entry.job}`;
}

function stateResourceOf(groupName: string): string {
  return groupName.replace(/-<ST>$/, '');
}

/** Every use of a resource by a staging job, by resource then workflow then job. */
export function consumersOf(facts: readonly JobFacts[]): Consumer[] {
  const out: Consumer[] = [];
  for (const entry of facts) {
    if (entry.productionOnly) continue;
    const add = (resource: string, via: string): void => {
      out.push({ resource, workflow: entry.workflow, job: entry.job, via });
    };
    for (const key of entry.keys) {
      add(KEY_RESOURCES[key], key);
    }
    for (const kind of entry.publishes) {
      add(publishResource(kind), 'publish');
    }
    if (entry.jobGroup?.perState === true) {
      add(stateResourceOf(entry.jobGroup.name), 'state group');
    }
    for (const command of entry.commands) {
      const resource = EVERY_STATE_WRITERS[command];
      if (resource !== undefined) {
        add(resource, command);
      }
    }
  }
  const order = (a: string, b: string): number => Buffer.compare(Buffer.from(a), Buffer.from(b));
  return out.sort(
    (a, b) => order(a.resource, b.resource) || order(a.workflow, b.workflow) || order(a.job, b.job),
  );
}
