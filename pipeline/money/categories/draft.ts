// PIPE-money-categories: `money-categories --draft --out <dir>` (R3; D-415 row 2; OI-funding-reviews).
// The committee category proposals of the review package: every committee that gave `direct` money
// to a campaign and whose filed codes decide no category, ordered by dollars until 90% of those
// dollars are covered, each with its filed name, its connected organisation, the code the rules or
// the cache propose with the words that show it, and the evidence. Written only to `--out`, which
// must be git-ignored when it lies inside the repository; nothing is written to the bucket, to
// `data/` or to a queue. Only committees are named, from their own filings; the draft reads no
// partial, queue or review sample, so no individual's text can reach it.
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { shareBp } from '@citizenrun/shared/funding';
import { stringify } from 'yaml';
import { loadCategoryFiles } from '../../lib/data-files-categories.ts';
import type { CategoryFiles } from '../../lib/data-files-categories.ts';
import { repoRoot as defaultRepoRoot } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import { parseYaml } from '../../lib/yaml.ts';
import { MissingInput } from '../build-inputs.ts';
import { draftOutAllowed } from '../state/draft.ts';
import type { BDonorEntity, BMoneyReceipt } from '../types.ts';
import { loadFundingInputs } from './build.ts';
import { filedCodesOf, isCampaignDirect, reviewedDecisions } from './committees.ts';
import { employerKey } from './employer-key.ts';
import { compilePattern, organisationRule, ruleCategory } from './rules.ts';
import { openLookupClassifier, schemeIndex } from './state.ts';
import type { OrganisationProposal, SchemeIndex } from './state.ts';

export const COMMITTEE_DRAFT_FILES = {
  draft: 'committee-categories.draft.yaml',
  summary: 'summary.json',
} as const;

/** The proposals cover this share of the undecided committees' dollars (90%). */
export const DRAFT_COVERAGE_BP = 9_000;

/** What the words of a name propose: a scheme code, how it was found and the words that show it. */
export type NameProposal = {
  readonly code: string;
  readonly method: 'rule' | 'model';
  readonly quote: string;
};

export type CommitteeProposal = {
  readonly entity: string;
  readonly name_as_filed: string;
  readonly connected_org_name: string | null;
  readonly connected_org_source: BDonorEntity['connected_org_source'];
  readonly proposed: {
    readonly code: string;
    readonly basis: 'name' | 'connected_org';
    readonly method: 'rule' | 'model';
    readonly quote: string;
  } | null;
  /** The DATA-funding-committee-categories entry an approval would add; null with no proposal. */
  readonly decision: {
    readonly entity: string;
    readonly code: string;
    readonly basis: 'name' | 'connected_org';
    readonly quote: string;
    readonly decided_on: null;
  } | null;
  readonly evidence: {
    readonly cents: number;
    readonly rows: number;
    readonly recipients: number;
    readonly cycles: readonly number[];
    readonly fec_committee_type: string | null;
    readonly fec_designation: string | null;
    readonly fec_org_type: string | null;
  };
};

export type CommitteeDraftSummary = {
  readonly version: 1;
  readonly committees_with_money: number;
  readonly decided_by_filed_code: number;
  readonly already_reviewed: number;
  readonly undecided: number;
  readonly proposed: number;
  readonly with_proposal: number;
  readonly remaining: number;
  readonly undecided_cents: number;
  readonly listed_cents: number;
  readonly listed_bp: number;
};

/**
 * The rules' proposal for an organisation's name: an employer of DATA-funding-employers (its whole
 * key is the quote) or an employer pattern (the words it matched). Statuses are never an
 * organisation's category; null when no rule decides.
 */
export function ruleProposal(
  name: string,
  files: CategoryFiles,
  scheme: SchemeIndex,
): NameProposal | null {
  const key = employerKey(name, files);
  if (key === null) return null;
  const match = ruleCategory({ employer: name, occupation: null }, files);
  if (match === null) return null;
  const entry = scheme.get(match.code);
  if (entry === undefined || entry.kind === 'status') return null;
  const pattern = files.rules.employer_rules.find((rule) => rule.id === match.ruleId);
  if (pattern === undefined) {
    return { code: match.code, method: 'rule', quote: key };
  }
  const words = compilePattern(pattern.pattern).exec(key)?.[0]?.trim();
  return words === undefined || words === ''
    ? null
    : { code: match.code, method: 'rule', quote: words };
}

type Giver = {
  readonly entityKey: string;
  cents: number;
  rows: number;
  readonly recipients: Set<string>;
  readonly cycles: Set<number>;
};

/**
 * The proposals (pure): committees with money not decided by their filed codes nor by a reviewed
 * decision, by dollars (ties by entity key), until DRAFT_COVERAGE_BP of their dollars is covered.
 */
export function proposeCommittees(input: {
  readonly receipts: readonly BMoneyReceipt[];
  readonly entities: readonly BDonorEntity[];
  readonly files: CategoryFiles;
  /** The cache's proposal for a filed name; null when it has none. */
  readonly cached: (name: string) => OrganisationProposal | null;
}): { proposals: CommitteeProposal[]; summary: CommitteeDraftSummary } {
  const scheme = schemeIndex(input.files);
  const decisions = reviewedDecisions(input.files);
  const entities = new Map(input.entities.map((entity) => [entity.source_key, entity]));
  const givers = new Map<string, Giver>();
  for (const row of input.receipts) {
    if (!isCampaignDirect(row)) continue;
    let giver = givers.get(row.entity_key);
    if (giver === undefined) {
      giver = {
        entityKey: row.entity_key,
        cents: 0,
        rows: 0,
        recipients: new Set(),
        cycles: new Set(),
      };
      givers.set(row.entity_key, giver);
    }
    giver.cents += row.amount_net_cents ?? 0;
    giver.rows += 1;
    if (row.recipient_committee_id !== null) giver.recipients.add(row.recipient_committee_id);
    giver.cycles.add(row.cycle);
  }
  let decidedByFiled = 0;
  let alreadyReviewed = 0;
  const undecided: { giver: Giver; entity: BDonorEntity }[] = [];
  for (const giver of givers.values()) {
    if (giver.cents <= 0) continue;
    const entity = entities.get(giver.entityKey);
    if (entity === undefined || entity.entity_type !== 'fec_committee') continue;
    const filed = organisationRule(filedCodesOf(entity));
    if (filed !== null && scheme.has(filed.code)) {
      decidedByFiled += 1;
      continue;
    }
    if (decisions.has(giver.entityKey)) {
      alreadyReviewed += 1;
      continue;
    }
    undecided.push({ giver, entity });
  }
  undecided.sort(
    (a, b) =>
      b.giver.cents - a.giver.cents ||
      (a.giver.entityKey < b.giver.entityKey ? -1 : a.giver.entityKey > b.giver.entityKey ? 1 : 0),
  );
  const total = undecided.reduce((sum, item) => sum + item.giver.cents, 0);
  const proposals: CommitteeProposal[] = [];
  let listed = 0;
  for (const { giver, entity } of undecided) {
    if (listed * 10_000 >= DRAFT_COVERAGE_BP * total) break;
    listed += giver.cents;
    const proposed = proposalOf(entity, input.files, scheme, input.cached);
    proposals.push({
      entity: entity.source_key,
      name_as_filed: entity.name_as_filed,
      connected_org_name: entity.connected_org_name,
      connected_org_source: entity.connected_org_source,
      proposed,
      decision:
        proposed === null
          ? null
          : {
              entity: entity.source_key,
              code: proposed.code,
              basis: proposed.basis,
              quote: proposed.quote,
              decided_on: null,
            },
      evidence: {
        cents: giver.cents,
        rows: giver.rows,
        recipients: giver.recipients.size,
        cycles: [...giver.cycles].sort((a, b) => a - b),
        fec_committee_type: entity.fec_committee_type,
        fec_designation: entity.fec_designation,
        fec_org_type: entity.fec_org_type,
      },
    });
  }
  return {
    proposals,
    summary: {
      version: 1,
      committees_with_money: decidedByFiled + alreadyReviewed + undecided.length,
      decided_by_filed_code: decidedByFiled,
      already_reviewed: alreadyReviewed,
      undecided: undecided.length,
      proposed: proposals.length,
      with_proposal: proposals.filter((proposal) => proposal.proposed !== null).length,
      remaining: undecided.length - proposals.length,
      undecided_cents: total,
      listed_cents: listed,
      listed_bp: Math.min(10_000, shareBp(listed, total)),
    },
  };
}

/** The proposal of an entity: its filed name, then its connected organisation; rules before the cache. */
function proposalOf(
  entity: BDonorEntity,
  files: CategoryFiles,
  scheme: SchemeIndex,
  cached: (name: string) => OrganisationProposal | null,
): CommitteeProposal['proposed'] {
  const names: [string | null, 'name' | 'connected_org'][] = [
    [entity.name_as_filed, 'name'],
    [entity.connected_org_name, 'connected_org'],
  ];
  for (const [name, basis] of names) {
    if (name === null) continue;
    const rule = ruleProposal(name, files, scheme);
    if (rule !== null) return { ...rule, basis };
    const model = cached(name);
    const entry = model === null ? undefined : scheme.get(model.code);
    if (model !== null && entry !== undefined && entry.kind !== 'status') {
      return { code: model.code, basis, method: 'model', quote: model.quote };
    }
  }
  return null;
}

/** YAML text checked to read back (the data files' own parser) before it is written. */
function yamlText(value: unknown, label: string): string {
  const text = stringify(value, { lineWidth: 0 });
  parseYaml(text, label);
  return text;
}

export type CategoriesDraftDeps = {
  readonly repoRoot?: string;
  readonly files?: CategoryFiles;
};

/**
 * `money-categories --draft --out <dir>`: exit 0 when written; 1 when `money-build`'s output is
 * missing; 2 when `out` lies inside the repository and git does not ignore it. Writes only there.
 */
export async function runCategoriesDraft(
  ctx: RunContext,
  out: string,
  deps: CategoriesDraftDeps = {},
): Promise<number> {
  const repoRoot = deps.repoRoot ?? defaultRepoRoot();
  const outDir = resolve(out);
  if (!draftOutAllowed(repoRoot, outDir)) {
    ctx.log.error('draft.out_not_ignored', { draft: 'committee_categories' });
    return 2;
  }
  const files = deps.files ?? (await loadCategoryFiles());
  let funding: Awaited<ReturnType<typeof loadFundingInputs>>;
  try {
    funding = await loadFundingInputs(ctx);
  } catch (error) {
    if (error instanceof MissingInput) {
      ctx.log.error('categories.draft_failed', { reason: `input:${error.stage}` });
      return 1;
    }
    throw error;
  }
  // The rules and the cache only: the draft queues nothing and writes nothing to the bucket.
  const lookup = await openLookupClassifier(ctx, files);
  const { proposals, summary } = proposeCommittees({
    receipts: funding.receipts,
    entities: funding.entities,
    files,
    cached: (name) => lookup.proposal(name),
  });
  const texts: [string, string][] = [
    [
      COMMITTEE_DRAFT_FILES.draft,
      yamlText(
        {
          drafted_on: ctx.today,
          scheme_version: files.scheme.scheme_version,
          reviewed_on: null,
          proposals,
        },
        COMMITTEE_DRAFT_FILES.draft,
      ),
    ],
    [COMMITTEE_DRAFT_FILES.summary, `${JSON.stringify(summary, null, 2)}\n`],
  ];
  mkdirSync(outDir, { recursive: true });
  for (const [name, text] of texts) {
    const path = join(outDir, name);
    const temporary = `${path}.tmp`;
    writeFileSync(temporary, text, 'utf8');
    renameSync(temporary, path);
  }
  ctx.log.info('categories.draft', { ...summary });
  return 0;
}
