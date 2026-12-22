// PIPE-money-topics step 2b (rule P over a state money scope): each donor of the state's reviewed
// donor table is scanned by its filed spellings with the one scan of rule P (`scanNames`), hits
// are queued per issue and state, and only the owner's decisions keyed `state:<ST>:<slug>` list a
// donor, by basis `name` or `own_statement`, the latter grounded against the saved copy it names
// (step 4). Organisations only: a donor whose name or a spelling looks personal is never scanned
// (INV-75). This module reads no vote, label or claim (INV-77).
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { IsoDateSchema, IsoInstantSchema, looksPersonal } from '@citizenrun/shared';
import { isIdentityName, parseEntityKey, topicLinkKey } from '@citizenrun/shared/funding';
import { BEntityTopicLinkSchema } from '@citizenrun/shared/kinds';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { captureCommitteePage, quoteGrounds, readSavedPage } from '../topics-pages.ts';
import type { CaptureResult } from '../topics-pages.ts';
import { loadTopicFiles } from '../topics-run.ts';
import type { TopicStepInput } from '../topics-run.ts';
import { containsWords, scanNames, topicLabelChanges } from '../topics.ts';
import type { BEntityTopicLink, Grounding, TopicDecision, TopicMoneyBlock } from '../topics.ts';
import type { BLabelChange } from '../types.ts';

/** The money blocks, identity terms, decisions and issue ids rule P reads. */
export type StateTopicFiles = TopicStepInput['files'];

/** One donor of the state's reviewed table (DATA-funding-state-donors). */
export type StateTopicDonor = {
  readonly key: string;
  readonly name: string;
  readonly spellings: readonly string[];
};

/** Each issue's money block, in issue sort order, and every issue id in that order. */
export type StateTopicRubric = {
  readonly blocks: readonly TopicMoneyBlock[];
  readonly issueIds: readonly string[];
};

/** The saved copies behind own-words decisions (step 4). */
export type TopicPages = {
  read(entityKey: string, sha256: string): Promise<{ text: string } | null>;
  capture(entityKey: string, url: string): Promise<CaptureResult>;
};

export const STATE_TOPIC_QUEUE_REASONS = [
  'new_hit',
  'quote_ungrounded',
  'saved_copy_missing',
  'basis_term_absent',
  'identity_term',
  'basis_not_allowed',
  'donor_unknown',
] as const;
export type StateTopicQueueReason = (typeof STATE_TOPIC_QUEUE_REASONS)[number];

const Count = z.int().min(0);
// A state code, or a local money scope `<ST>-<LOCAL>` (D-942).
const StateCodeSchema = z.string().regex(/^[A-Z]{2}(-[A-Z0-9]{2,8})?$/);

export const StateTopicQueueEntrySchema = z.strictObject({
  entity_key: z.string().min(1).max(200),
  /** The reviewed organisation name; null for a decision naming no donor of the table. */
  name: z.string().max(300).nullable(),
  spellings: z.array(z.string().max(300)).max(500),
  matches: z.array(z.strictObject({ term: z.string().min(1).max(60), in: z.literal('name') })),
  identity_name: z.boolean(),
  method: z.enum(['term_scan', 'owner']),
  reason: z.enum(STATE_TOPIC_QUEUE_REASONS),
  detail: z.string().max(300).nullable(),
  since: IsoDateSchema,
});
export type StateTopicQueueEntry = z.infer<typeof StateTopicQueueEntrySchema>;

/** One issue's queue for one state: `queues/topics/<issue id>-<ST>.json` once copied. */
export const StateTopicQueueFileSchema = z.strictObject({
  issue_id: z.string().min(1).max(60),
  state: StateCodeSchema,
  built_at: IsoInstantSchema,
  counts: z.strictObject({ queued: Count, listed: Count, rejected: Count }),
  entries: z.array(StateTopicQueueEntrySchema),
});
export type StateTopicQueueFile = z.infer<typeof StateTopicQueueFileSchema>;

/** Every issue's queue for the state, in issue sort order. */
export const StateTopicQueuesSchema = z.array(StateTopicQueueFileSchema);

export type StateTopicBuild = {
  /** `listed` and `withdrawn` rows of the state's donors, by source key. */
  links: BEntityTopicLink[];
  /** The change log against the previous output's rows (step 9). */
  changes: BLabelChange[];
  queues: StateTopicQueueFile[];
  /** Every donor of the table, by key, and whether it was scanned. */
  donors: { entityKey: string; scanned: boolean }[];
  report: {
    hits: number;
    droppedByExclusion: number;
    skippedPersonal: number;
    withdrawnWithoutBasis: number;
    groundings: Record<Grounding['status'], number>;
  };
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The topic files of the repository (`loadTopicFiles`); a checkout with no `data/issues.yaml`
 * (a fixture repository) has no block, so nothing is scanned and no state is matched.
 */
export function loadStateTopicFiles(repoRoot: string): StateTopicFiles {
  if (!existsSync(join(repoRoot, 'data', 'issues.yaml'))) {
    return { blocks: [], identityTerms: [], decisions: new Map(), issueIds: [] };
  }
  return loadTopicFiles(repoRoot);
}

/** Saved copies read through the run's bucket and captured by `captureCommitteePage`, once per page and run. */
export function topicPages(ctx: RunContext): TopicPages {
  const captured = new Map<string, Promise<CaptureResult>>();
  return {
    read: (entityKey, sha256) => readSavedPage(ctx, entityKey, sha256),
    capture(entityKey, url) {
      const key = `${entityKey}|${url}`;
      let result = captured.get(key);
      if (result === undefined) {
        result = captureCommitteePage(ctx, { entityKey, url }).catch(
          (error: unknown): CaptureResult => ({
            kind: 'failed',
            reason: error instanceof Error ? error.name.slice(0, 100) : 'UnknownError',
          }),
        );
        captured.set(key, result);
      }
      return result;
    },
  };
}

type BasisFields = Pick<
  BEntityTopicLink,
  | 'basis'
  | 'term'
  | 'quote'
  | 'quote_url'
  | 'quote_read_on'
  | 'saved_copy_sha256'
  | 'connected_org_name'
  | 'connected_org_source'
>;

/** A state decision's basis fields when complete for `name` or `own_statement`, else null. */
function stateBasis(d: TopicDecision): BasisFields | null {
  const none = { connected_org_name: null, connected_org_source: null };
  if (d.basis === 'name') {
    return d.term === null
      ? null
      : {
          basis: 'name',
          term: d.term,
          quote: null,
          quote_url: null,
          quote_read_on: null,
          saved_copy_sha256: null,
          ...none,
        };
  }
  if (
    d.basis !== 'own_statement' ||
    d.quote === null ||
    d.quote_url === null ||
    d.read_on === null ||
    d.saved_copy_sha256 === null
  ) {
    return null;
  }
  return {
    basis: 'own_statement',
    term: null,
    quote: d.quote,
    quote_url: d.quote_url,
    quote_read_on: d.read_on,
    saved_copy_sha256: d.saved_copy_sha256,
    ...none,
  };
}

function previousBasis(row: BEntityTopicLink): BasisFields {
  return {
    basis: row.basis,
    term: row.term,
    quote: row.quote,
    quote_url: row.quote_url,
    quote_read_on: row.quote_read_on,
    saved_copy_sha256: row.saved_copy_sha256,
    connected_org_name: row.connected_org_name,
    connected_org_source: row.connected_org_source,
  };
}

/** Step 4: the named saved copy, else a capture of the URL whose hash must equal the decision's. */
async function ground(pages: TopicPages, d: TopicDecision): Promise<Grounding> {
  const sha = d.saved_copy_sha256 ?? '';
  const saved = await pages.read(d.entity, sha);
  let text = saved?.text ?? null;
  if (text === null) {
    const fresh = await pages.capture(d.entity, d.quote_url ?? '');
    if (fresh.kind !== 'saved') {
      return { status: 'copy_missing', newCopySha256: null };
    }
    if (fresh.meta.sha256 !== sha) {
      return { status: 'copy_hash_differs', newCopySha256: fresh.meta.sha256 };
    }
    text = fresh.text;
  }
  return {
    status: quoteGrounds(d.quote ?? '', text) ? 'grounded' : 'ungrounded',
    newCopySha256: null,
  };
}

type Hit = { terms: string[]; identityName: boolean };

/**
 * Step 2b for one state: the scan of every reviewed donor's spellings against every block with
 * terms, then the owner's `state:<ST>:<slug>` decisions applied per issue in entity key order:
 * rejected; withdrawn with its basis (or the previous row's); listed by `name` (the term a whole
 * word of a spelling and no identity term) or by `own_statement` (grounded against its saved
 * copy); a hit with no decision is queued. Queued and rejected placements never become rows.
 */
export async function stateTopicStep(
  scope: string,
  donors: readonly StateTopicDonor[],
  rubric: StateTopicRubric,
  decisions: ReadonlyMap<string, readonly TopicDecision[]>,
  identityTerms: readonly string[],
  pages: TopicPages,
  run: {
    readonly now: string;
    readonly previousLinks: readonly BEntityTopicLink[];
    readonly previousQueues: readonly StateTopicQueueFile[];
  },
): Promise<StateTopicBuild> {
  const today = run.now.slice(0, 10);
  const sorted = [...donors].sort((a, b) => byteOrder(a.key, b.key));
  const donorOf = new Map(sorted.map((donor) => [donor.key, donor]));
  const report: StateTopicBuild['report'] = {
    hits: 0,
    droppedByExclusion: 0,
    skippedPersonal: 0,
    withdrawnWithoutBasis: 0,
    groundings: { grounded: 0, ungrounded: 0, copy_missing: 0, copy_hash_differs: 0 },
  };

  // The scan (queues only).
  const scannedDonors: StateTopicBuild['donors'] = [];
  const scannedKeys = new Set<string>();
  const hits = new Map<string, Map<string, Hit>>();
  for (const donor of sorted) {
    if ([donor.name, ...donor.spellings].some(looksPersonal)) {
      report.skippedPersonal += 1;
      scannedDonors.push({ entityKey: donor.key, scanned: false });
      continue;
    }
    scannedDonors.push({ entityKey: donor.key, scanned: true });
    scannedKeys.add(donor.key);
    for (const block of rubric.blocks) {
      if (block.scanTerms.length === 0) {
        continue;
      }
      const scan = scanNames(donor.spellings, block, identityTerms);
      if (scan.terms.length === 0) {
        continue;
      }
      if (scan.exclusions.length > 0) {
        report.droppedByExclusion += 1;
        continue;
      }
      const byDonor = hits.get(block.issueId) ?? new Map<string, Hit>();
      byDonor.set(donor.key, { terms: scan.terms, identityName: scan.identityName });
      hits.set(block.issueId, byDonor);
      report.hits += 1;
    }
  }

  const since = new Map<string, string>();
  for (const file of run.previousQueues) {
    for (const entry of file.entries) {
      since.set(`${entry.entity_key}|${file.issue_id}|${entry.reason}`, entry.since);
    }
  }
  const previousByKey = new Map(run.previousLinks.map((row) => [row.source_key, row]));
  const ownState = (entity: string) => {
    const parts = parseEntityKey(entity);
    return parts?.kind === 'state' && parts.state === scope;
  };

  const links: BEntityTopicLink[] = [];
  const queues: StateTopicQueueFile[] = [];
  for (const block of rubric.blocks) {
    const issueId = block.issueId;
    const hitOf = hits.get(issueId) ?? new Map<string, Hit>();
    const decisionOf = new Map(
      (decisions.get(issueId) ?? []).filter((d) => ownState(d.entity)).map((d) => [d.entity, d]),
    );
    const entries: StateTopicQueueEntry[] = [];
    const counts = { queued: 0, listed: 0, rejected: 0 };

    const queue = (
      entityKey: string,
      reason: StateTopicQueueReason,
      detail: string | null,
      identity?: boolean,
    ): void => {
      const donor = donorOf.get(entityKey) ?? null;
      const hit = hitOf.get(entityKey) ?? null;
      entries.push(
        StateTopicQueueEntrySchema.parse({
          entity_key: entityKey,
          name: donor?.name ?? null,
          spellings: [...(donor?.spellings ?? [])],
          matches: (hit?.terms ?? []).map((term) => ({ term, in: 'name' })),
          identity_name:
            identity ??
            hit?.identityName ??
            (donor !== null &&
              [donor.name, ...donor.spellings].some((n) => isIdentityName(n, identityTerms))),
          method: hit === null ? 'owner' : 'term_scan',
          reason,
          detail,
          since: since.get(`${entityKey}|${issueId}|${reason}`) ?? today,
        }),
      );
      counts.queued += 1;
    };

    const row = (
      entityKey: string,
      d: TopicDecision,
      status: 'listed' | 'withdrawn',
      basis: BasisFields,
    ): void => {
      links.push(
        BEntityTopicLinkSchema.parse({
          source_key: topicLinkKey({ entityKey, issueId }),
          entity_key: entityKey,
          issue_id: issueId,
          ...basis,
          status,
          method: hitOf.has(entityKey) ? 'term_scan' : 'owner',
          reviewed_on: d.decided_on,
        }),
      );
      if (status === 'listed') {
        counts.listed += 1;
      }
    };

    const keys = [...new Set([...hitOf.keys(), ...decisionOf.keys()])].sort(byteOrder);
    for (const entityKey of keys) {
      const d = decisionOf.get(entityKey);
      if (d === undefined) {
        queue(entityKey, 'new_hit', null);
        continue;
      }
      if (d.status === 'rejected') {
        counts.rejected += 1;
        continue;
      }
      if (d.status === 'withdrawn') {
        const prev = previousByKey.get(topicLinkKey({ entityKey, issueId }));
        const basis = stateBasis(d) ?? (prev === undefined ? null : previousBasis(prev));
        if (basis === null) {
          report.withdrawnWithoutBasis += 1;
        } else {
          row(entityKey, d, 'withdrawn', basis);
        }
        continue;
      }
      // listed (L-33; money_gate_10): a donor of the table, by name or by its own words.
      const donor = donorOf.get(entityKey);
      if (donor === undefined || !scannedKeys.has(entityKey)) {
        queue(entityKey, 'donor_unknown', null);
        continue;
      }
      if (d.basis === 'name') {
        const term = d.term ?? '';
        if (isIdentityName(term, identityTerms)) {
          queue(entityKey, 'identity_term', term, true);
          continue;
        }
        const basis = stateBasis(d);
        if (basis === null || !donor.spellings.some((spelling) => containsWords(spelling, term))) {
          queue(entityKey, 'basis_term_absent', term === '' ? null : term);
          continue;
        }
        row(entityKey, d, 'listed', basis);
        continue;
      }
      const basis = stateBasis(d);
      if (d.basis !== 'own_statement') {
        // A state donor files no Form 1 (DATA-funding-topics).
        queue(entityKey, 'basis_not_allowed', d.basis);
        continue;
      }
      if (basis === null) {
        queue(entityKey, 'saved_copy_missing', null);
        continue;
      }
      const grounding = await ground(pages, d);
      report.groundings[grounding.status] += 1;
      if (grounding.status === 'copy_missing' || grounding.status === 'copy_hash_differs') {
        queue(entityKey, 'saved_copy_missing', grounding.newCopySha256);
        continue;
      }
      if (grounding.status === 'ungrounded') {
        queue(entityKey, 'quote_ungrounded', null);
        continue;
      }
      row(entityKey, d, 'listed', basis);
    }

    entries.sort((a, b) => byteOrder(a.entity_key, b.entity_key) || byteOrder(a.reason, b.reason));
    queues.push(
      StateTopicQueueFileSchema.parse({
        issue_id: issueId,
        state: scope,
        built_at: run.now,
        counts,
        entries,
      }),
    );
  }
  links.sort((a, b) => byteOrder(a.source_key, b.source_key));
  return {
    links,
    changes: topicLabelChanges(run.previousLinks, links, [], today),
    queues,
    donors: scannedDonors,
    report,
  };
}
