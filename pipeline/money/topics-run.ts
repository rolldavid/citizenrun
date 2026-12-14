// PIPE-money-topics steps 1 and 3 to 5 inside `money-build`: the scan of the committees with a
// displayable row, each listed own-words decision grounded against the saved copy it names (a
// fetch only when that copy is missing), the monthly re-check of the live page, then the owner's
// decisions applied. Nothing waits for the owner: with no decision file every hit is queued.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { loadFundingFiles } from '../lib/data-files-funding.ts';
import { IssuesFileSchema } from '../lib/data-files.ts';
import { loadRubricFilesSync } from '../lib/data-files-records.ts';
import { parseDataYaml } from '../lib/data-files-yaml.ts';
import type { RunContext } from '../lib/runner.ts';
import { captureCommitteePage, quoteGrounds, readSavedPage } from './topics-pages.ts';
import type { CaptureResult } from './topics-pages.ts';
import { applyTopicDecisions, listableKind, scanCommittees } from './topics.ts';
import type {
  BEntityTopicLink,
  Grounding,
  Recheck,
  TopicBuild,
  TopicCommittee,
  TopicDecision,
  TopicMoneyBlock,
  TopicQueueFile,
} from './topics.ts';

export const TopicCheckSchema = z.strictObject({
  key: z.string().min(1).max(200),
  quote_url: z.url(),
  saved_copy_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  live_checked_at: IsoInstantSchema.nullable(),
  live_grounded: z.boolean().nullable(),
});
export type TopicCheck = z.infer<typeof TopicCheckSchema>;

/** `topic-checks.json` of the `s07-funding` output (step 5). */
export const TopicChecksFileSchema = z.strictObject({ checks: z.array(TopicCheckSchema) });

export type TopicStepInput = {
  committees: ReadonlyMap<string, TopicCommittee>;
  rowCommitteeIds: ReadonlySet<string>;
  previousLinks: readonly BEntityTopicLink[];
  previousQueues: readonly TopicQueueFile[];
  previousChecks: readonly TopicCheck[];
  files: {
    blocks: readonly TopicMoneyBlock[];
    identityTerms: readonly string[];
    decisions: ReadonlyMap<string, readonly TopicDecision[]>;
    issueIds: readonly string[];
  };
};

export type TopicStepReport = {
  hits: number;
  skippedKind: number;
  droppedByExclusion: number;
  groundings: Record<Grounding['status'], number>;
  rechecks: { made: number; deferred: number; gone: number };
};

/**
 * The rubric files' money blocks (an empty draft matches nothing), the identity terms, the owner's
 * topic decisions (an absent folder or file is no decision) and the issue ids in sort order.
 */
export function loadTopicFiles(repoRoot: string): TopicStepInput['files'] {
  const dataDir = join(repoRoot, 'data');
  const issuesPath = join(dataDir, 'issues.yaml');
  const issues = IssuesFileSchema.parse(
    parseDataYaml(readFileSync(issuesPath, 'utf8'), issuesPath),
  );
  const issueIds = [...issues].sort((a, b) => a.sort - b.sort).map((issue) => issue.id);
  const rubric = loadRubricFilesSync(dataDir);
  const funding = loadFundingFiles(repoRoot);
  const blocks: TopicMoneyBlock[] = [];
  for (const issueId of issueIds) {
    const file = rubric.get(issueId);
    if (file !== undefined) {
      blocks.push({
        issueId,
        subject: file.money.subject,
        scanTerms: [...file.money.scan_terms],
        exclusions: [...file.money.exclusions],
        approvedOn: file.money.approved_on,
        rubricVersion: file.version,
      });
    }
  }
  const decisions = new Map<string, readonly TopicDecision[]>();
  for (const [issueId, file] of funding.topics) {
    decisions.set(issueId, file.decisions);
  }
  return {
    blocks,
    identityTerms: [...(funding.identityTerms?.identity_terms ?? [])],
    decisions,
    issueIds,
  };
}

const ownWords = (d: TopicDecision): boolean =>
  d.status === 'listed' && (d.basis === 'own_statement' || d.basis === 'connected_org_statement');

const monthOf = (instant: string): string => instant.slice(0, 7);

/** Step 1 and steps 3 to 5, then the decisions applied (`applyTopicDecisions`). */
export async function runTopicStep(
  ctx: RunContext,
  input: TopicStepInput,
): Promise<{ build: TopicBuild; checks: TopicCheck[]; report: TopicStepReport }> {
  const now = ctx.now.toISOString();
  const { files } = input;
  const scanned = [...input.rowCommitteeIds]
    .map((id) => input.committees.get(id))
    .filter((c): c is TopicCommittee => c !== undefined);
  const scan = scanCommittees(files.blocks, scanned, files.identityTerms);

  // One capture per page and run: the grounding's fetch and the re-check share it.
  const captured = new Map<string, CaptureResult>();
  const capture = async (entityKey: string, url: string): Promise<CaptureResult> => {
    const key = `${entityKey}|${url}`;
    const known = captured.get(key);
    if (known !== undefined) {
      return known;
    }
    const result = await captureCommitteePage(ctx, { entityKey, url });
    captured.set(key, result);
    return result;
  };

  const blocked = new Set(files.blocks.map((b) => b.issueId));
  const groundings = new Map<string, Grounding>();
  const groundingCounts: Record<Grounding['status'], number> = {
    grounded: 0,
    ungrounded: 0,
    copy_missing: 0,
    copy_hash_differs: 0,
  };
  const listedOwnWords: { key: string; decision: TopicDecision }[] = [];
  for (const issueId of [...files.decisions.keys()].sort()) {
    if (!blocked.has(issueId)) {
      continue;
    }
    for (const d of files.decisions.get(issueId) ?? []) {
      const committee = input.committees.get(d.entity.slice(4));
      if (
        !ownWords(d) ||
        committee === undefined ||
        !listableKind(committee) ||
        d.quote === null ||
        d.quote_url === null ||
        d.saved_copy_sha256 === null
      ) {
        continue;
      }
      const key = `${d.entity}|${issueId}`;
      let text: string | null = null;
      let grounding: Grounding = { status: 'copy_missing', newCopySha256: null };
      const saved = await readSavedPage(ctx, d.entity, d.saved_copy_sha256);
      if (saved !== null) {
        text = saved.text;
      } else {
        const fresh = await capture(d.entity, d.quote_url);
        if (fresh.kind === 'saved') {
          if (fresh.meta.sha256 === d.saved_copy_sha256) {
            text = fresh.text;
          } else {
            grounding = { status: 'copy_hash_differs', newCopySha256: fresh.meta.sha256 };
          }
        }
      }
      if (text !== null) {
        grounding = {
          status: quoteGrounds(d.quote, text) ? 'grounded' : 'ungrounded',
          newCopySha256: null,
        };
      }
      groundings.set(key, grounding);
      groundingCounts[grounding.status] += 1;
      if (grounding.status === 'grounded') {
        listedOwnWords.push({ key, decision: d });
      }
    }
  }

  // Step 5: the live page once a UTC month per listed quote and saved copy.
  const rechecks = new Map<string, Recheck>();
  const checks: TopicCheck[] = [];
  const recheck = { made: 0, deferred: 0, gone: 0 };
  for (const { key, decision: d } of listedOwnWords) {
    const quote = d.quote ?? '';
    const url = d.quote_url ?? '';
    const sha = d.saved_copy_sha256 ?? '';
    const prev = input.previousChecks.find((c) => c.key === key && c.saved_copy_sha256 === sha);
    const due =
      prev === undefined ||
      prev.live_checked_at === null ||
      monthOf(prev.live_checked_at) < monthOf(now);
    let entry: TopicCheck;
    if (due) {
      const live = await capture(d.entity, url);
      if (live.kind === 'saved') {
        const grounded = quoteGrounds(quote, live.text);
        entry = {
          key,
          quote_url: url,
          saved_copy_sha256: sha,
          live_checked_at: now,
          live_grounded: grounded,
        };
        recheck.made += 1;
        recheck.gone += grounded ? 0 : 1;
      } else {
        entry = prev ?? {
          key,
          quote_url: url,
          saved_copy_sha256: sha,
          live_checked_at: null,
          live_grounded: null,
        };
        recheck.deferred += 1;
      }
    } else {
      entry = prev;
    }
    checks.push(TopicCheckSchema.parse(entry));
    rechecks.set(key, { liveGrounded: entry.live_grounded, checkedAt: entry.live_checked_at });
  }
  checks.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

  const build = applyTopicDecisions({
    blocks: files.blocks,
    hits: scan.hits,
    decisions: files.decisions,
    committees: input.committees,
    groundings,
    rechecks,
    previousLinks: input.previousLinks,
    previousQueues: input.previousQueues,
    identityTerms: files.identityTerms,
    issueIds: files.issueIds,
    now,
  });
  const report: TopicStepReport = {
    hits: scan.hits.length,
    skippedKind: scan.skippedKind,
    droppedByExclusion: scan.droppedByExclusion.length,
    groundings: groundingCounts,
    rechecks: recheck,
  };
  ctx.log.info('money.topics', {
    hits: report.hits,
    skippedKind: report.skippedKind,
    droppedByExclusion: report.droppedByExclusion,
    grounded: groundingCounts.grounded,
    ungrounded: groundingCounts.ungrounded,
    copyMissing: groundingCounts.copy_missing + groundingCounts.copy_hash_differs,
    rechecksMade: recheck.made,
    rechecksDeferred: recheck.deferred,
    rechecksGone: recheck.gone,
    links: build.links.length,
    lists: build.lists.length,
  });
  return { build, checks, report };
}
