// PIPE-money-topics (rule P, L-33, L-44): the whole-word scan of committees' own names, the
// owner's decisions applied with their basis checks, the issue lists, the topic queues and the
// change log. Pure: every input is passed in. The scan only queues; a committee is listed only
// through an owner decision whose basis passes (INV-74). No term, party, lobby or person is named
// here (INV-76): the terms come from the rubric files.
import {
  isIdentityName,
  labelChangeKey,
  parseEntityKey,
  topicLinkKey,
} from '@citizenrun/shared/funding';
import { IsoDateSchema, IsoInstantSchema } from '@citizenrun/shared';
import {
  BEntityTopicLinkSchema,
  BIssueMoneyListSchema,
  BLabelChangeSchema,
} from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { tightKey } from '../extract/grounding.ts';
import type { TopicDecision as FundingTopicDecision } from '../lib/data-files-funding.ts';
import type { BLabelChange } from './types.ts';

export type BEntityTopicLink = z.infer<typeof BEntityTopicLinkSchema>;
export type BIssueMoneyList = z.infer<typeof BIssueMoneyListSchema>;

/** The issue a labour organisation's registration queues for (PIPE-money-topics step 2). */
export const LABOUR_REGISTRATION_ISSUE = 'wages-workers';
/** `cm` ORG_TP of a labour organisation. */
export const LABOUR_ORG_TYPE = 'L';

export type TopicMoneyBlock = {
  issueId: string;
  subject: string;
  scanTerms: readonly string[];
  exclusions: readonly string[];
  approvedOn: string | null;
  rubricVersion: string;
};

export type TopicCommittee = {
  committeeId: string;
  entityKey: string;
  nameAsFiled: string;
  spellings: readonly string[];
  connectedOrgName: string | null;
  connectedOrgSource: 'bulk_cm' | 'form1' | 'api' | null;
  committeeType: string | null;
  designation: string | null;
  orgType: string | null;
  isPlatform: boolean;
};

export type TopicMatch = { term: string; in: 'name' | 'connected_org' };

export type TopicHit = {
  issueId: string;
  committeeId: string;
  entityKey: string;
  matches: TopicMatch[];
  labourRegistration: boolean;
  identityName: boolean;
  method: 'term_scan' | 'registration_queue';
};

/** One decision of `data/funding/topics/<issue id>.yaml` (DATA-funding-topics). */
export type TopicDecision = FundingTopicDecision;

export type Grounding = {
  status: 'grounded' | 'ungrounded' | 'copy_missing' | 'copy_hash_differs';
  newCopySha256: string | null;
};

/** null: not checked this run (deferred, refused, failed). */
export type Recheck = { liveGrounded: boolean | null; checkedAt: string | null };

export const QUEUE_REASONS = [
  'new_hit',
  'quote_ungrounded',
  'saved_copy_missing',
  'connected_org_mismatch',
  'basis_term_absent',
  'identity_term',
  'kind_not_allowed',
  'committee_unknown',
  'quote_gone',
] as const;
export type QueueReason = (typeof QUEUE_REASONS)[number];

const ConnectedSourceSchema = z.enum(['bulk_cm', 'form1', 'api']);
const TopicMatchSchema = z.strictObject({
  term: z.string().min(1).max(60),
  in: z.enum(['name', 'connected_org']),
});
const Count = z.int().min(0);

export const TopicQueueEntrySchema = z.strictObject({
  entity_key: z.string().min(1).max(200),
  fec_id: z.string().regex(/^C\d{8}$/),
  name_as_filed: z.string().max(300),
  connected_org_name: z.string().max(300).nullable(),
  connected_org_source: ConnectedSourceSchema.nullable(),
  fec_committee_type: z.string().max(20).nullable(),
  fec_designation: z.string().max(20).nullable(),
  fec_org_type: z.string().max(20).nullable(),
  fec_page_url: z.url(),
  matches: z.array(TopicMatchSchema),
  labour_registration: z.boolean(),
  identity_name: z.boolean(),
  method: z.enum(['term_scan', 'registration_queue', 'owner']),
  reason: z.enum(QUEUE_REASONS),
  detail: z.string().max(300).nullable(),
  since: IsoDateSchema,
});
export type TopicQueueEntry = z.infer<typeof TopicQueueEntrySchema>;

export const TopicQueueFileSchema = z.strictObject({
  issue_id: z.string().min(1).max(60),
  built_at: IsoInstantSchema,
  counts: z.strictObject({ queued: Count, listed: Count, rejected: Count }),
  entries: z.array(TopicQueueEntrySchema),
});
export type TopicQueueFile = z.infer<typeof TopicQueueFileSchema>;

/** `topic-queues.json`: one queue file per block, in issue sort order. */
export const TopicQueuesSchema = z.array(TopicQueueFileSchema);

export type TopicBuildInput = {
  blocks: readonly TopicMoneyBlock[];
  hits: readonly TopicHit[];
  /** Issue id -> entries; an absent issue has none. */
  decisions: ReadonlyMap<string, readonly TopicDecision[]>;
  /** Committee id -> facts of this build. */
  committees: ReadonlyMap<string, TopicCommittee>;
  /** `${entityKey}|${issueId}`. */
  groundings: ReadonlyMap<string, Grounding>;
  /** `${entityKey}|${issueId}`. */
  rechecks: ReadonlyMap<string, Recheck>;
  /** The last published money bundle's rows, [] when none. */
  previousLinks: readonly BEntityTopicLink[];
  /** The last complete s07-funding output's, [] when none. */
  previousQueues: readonly TopicQueueFile[];
  identityTerms: readonly string[];
  issueIds: readonly string[];
  now: string;
};

export type TopicBuild = {
  links: BEntityTopicLink[];
  lists: BIssueMoneyList[];
  queues: TopicQueueFile[];
  topicCommitteeIds: Set<string>;
  withdrawnWithoutBasis: number;
};

// ---------------------------------------------------------------------------------------------
// Words

/** Upper-case words: marks removed, every run of other than letters and digits a boundary. */
export function normaliseWords(text: string): string[] {
  const normal = text
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  return normal === '' ? [] : normal.split(' ');
}

/** True when the phrase's words occur as consecutive whole words of the text. */
export function containsWords(text: string, phrase: string): boolean {
  const want = normaliseWords(phrase);
  if (want.length === 0) {
    return false;
  }
  const words = normaliseWords(text);
  for (let start = 0; start + want.length <= words.length; start += 1) {
    if (want.every((word, i) => words[start + i] === word)) {
      return true;
    }
  }
  return false;
}

const PARTY_TYPES: ReadonlySet<string> = new Set(['X', 'Y', 'Z']);
const CANDIDATE_TYPES: ReadonlySet<string> = new Set(['H', 'S', 'P']);
const LEADERSHIP_DESIGNATION = 'D';

/** False for the kinds money_gate_10 never lets be listed: party, candidate, leadership, platform. */
export function listableKind(
  c: Pick<TopicCommittee, 'committeeType' | 'designation' | 'isPlatform'>,
): boolean {
  const type = c.committeeType ?? '';
  return !(
    PARTY_TYPES.has(type) ||
    CANDIDATE_TYPES.has(type) ||
    c.designation === LEADERSHIP_DESIGNATION ||
    c.isPlatform
  );
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

const hasTerms = (block: TopicMoneyBlock): boolean => block.scanTerms.length > 0;

/** One block's scan over a set of names (steps 2 and 2b). */
export type NamesScan = {
  /** The block's terms found as whole words in any of the names, in the block's order. */
  terms: string[];
  /** The block's exclusions found as consecutive whole words in any of the names, in its order. */
  exclusions: string[];
  /** With a term matched: whether a matched term or a name holds an identity term (L-identity-test). */
  identityName: boolean;
};

/**
 * The whole-word, case-insensitive scan of one block's terms and exclusions against names as
 * filed: the one scan of rule P, which the committee scan (step 2) and the state donor scan
 * (step 2b) both call.
 */
export function scanNames(
  names: readonly string[],
  block: TopicMoneyBlock,
  identityTerms: readonly string[],
): NamesScan {
  const inAny = (phrase: string) => names.some((name) => containsWords(name, phrase));
  const terms = block.scanTerms.filter(inAny);
  return {
    terms,
    exclusions: block.exclusions.filter(inAny),
    identityName:
      terms.length > 0 &&
      (terms.some((term) => isIdentityName(term, identityTerms)) ||
        names.some((name) => isIdentityName(name, identityTerms))),
  };
}

/**
 * The whole-word scan (step 2): each listable committee's name as filed, its filed spellings and
 * its connected organisation's name against each block's terms; exclusions drop a hit; a labour
 * organisation's registration queues for the wages issue. Party, candidate, leadership and
 * platform committees are skipped and counted.
 */
export function scanCommittees(
  blocks: readonly TopicMoneyBlock[],
  committees: readonly TopicCommittee[],
  identityTerms: readonly string[],
): {
  hits: TopicHit[];
  skippedKind: number;
  droppedByExclusion: Array<{ issueId: string; committeeId: string; exclusion: string }>;
} {
  const hits: TopicHit[] = [];
  const dropped: Array<{ issueId: string; committeeId: string; exclusion: string }> = [];
  let skippedKind = 0;
  const order = new Map(blocks.map((block, i) => [block.issueId, i]));
  for (const c of [...committees].sort((a, b) => byteOrder(a.committeeId, b.committeeId))) {
    if (!listableKind(c)) {
      skippedKind += 1;
      continue;
    }
    const names = [c.nameAsFiled, ...c.spellings];
    const org = c.connectedOrgName;
    for (const block of blocks) {
      if (!hasTerms(block)) {
        continue;
      }
      const inNames = scanNames(names, block, identityTerms);
      const inOrg = org === null ? null : scanNames([org], block, identityTerms);
      const matches: TopicMatch[] = [];
      for (const term of block.scanTerms) {
        if (inNames.terms.includes(term)) {
          matches.push({ term, in: 'name' });
        } else if (inOrg?.terms.includes(term) === true) {
          matches.push({ term, in: 'connected_org' });
        }
      }
      const labourRegistration =
        block.issueId === LABOUR_REGISTRATION_ISSUE && c.orgType === LABOUR_ORG_TYPE;
      if (matches.length === 0 && !labourRegistration) {
        continue;
      }
      const exclusion = block.exclusions.find(
        (phrase) =>
          inNames.exclusions.includes(phrase) || inOrg?.exclusions.includes(phrase) === true,
      );
      if (exclusion !== undefined) {
        dropped.push({ issueId: block.issueId, committeeId: c.committeeId, exclusion });
        continue;
      }
      const identityName =
        matches.some((m) => isIdentityName(m.term, identityTerms)) ||
        isIdentityName(c.nameAsFiled, identityTerms) ||
        (org !== null && isIdentityName(org, identityTerms));
      hits.push({
        issueId: block.issueId,
        committeeId: c.committeeId,
        entityKey: c.entityKey,
        matches,
        labourRegistration,
        identityName,
        method: matches.length > 0 ? 'term_scan' : 'registration_queue',
      });
    }
  }
  const place = (issueId: string) => order.get(issueId) ?? Number.MAX_SAFE_INTEGER;
  hits.sort(
    (a, b) => place(a.issueId) - place(b.issueId) || byteOrder(a.committeeId, b.committeeId),
  );
  return { hits, skippedKind, droppedByExclusion: dropped };
}

// ---------------------------------------------------------------------------------------------
// Decisions, lists and queues

const fecPage = (committeeId: string) => `https://www.fec.gov/data/committee/${committeeId}/`;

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

/** The decision's basis fields when they are complete for its basis, else null. */
function decisionBasis(d: TopicDecision): BasisFields | null {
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
          connected_org_name: null,
          connected_org_source: null,
        };
  }
  if (
    d.quote === null ||
    d.quote_url === null ||
    d.read_on === null ||
    d.saved_copy_sha256 === null
  ) {
    return null;
  }
  const quoted = {
    term: null,
    quote: d.quote,
    quote_url: d.quote_url,
    quote_read_on: d.read_on,
    saved_copy_sha256: d.saved_copy_sha256,
  };
  if (d.basis === 'own_statement') {
    return {
      basis: 'own_statement',
      ...quoted,
      connected_org_name: null,
      connected_org_source: null,
    };
  }
  return d.connected_org === null
    ? null
    : {
        basis: 'connected_org_statement',
        ...quoted,
        connected_org_name: d.connected_org.name,
        connected_org_source: d.connected_org.source,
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

function committeeIdOf(entity: string): string | null {
  const parts = parseEntityKey(entity);
  return parts?.kind === 'fec' ? parts.committeeId : null;
}

/**
 * Steps 3, 5, 7 and 8: for each block and each committee with a hit or a decision for its issue,
 * in committee id order, the first rule that applies (rejected; listed with its basis checks;
 * withdrawn; a hit with no decision queues). Rows are parsed with their schemas before they are
 * returned; queued and rejected placements never become rows (PC12A-14).
 */
export function applyTopicDecisions(input: TopicBuildInput): TopicBuild {
  const today = input.now.slice(0, 10);
  const links: BEntityTopicLink[] = [];
  const lists: BIssueMoneyList[] = [];
  const queues: TopicQueueFile[] = [];
  const topicCommitteeIds = new Set<string>();
  let withdrawnWithoutBasis = 0;

  const since = new Map<string, string>();
  for (const file of input.previousQueues) {
    for (const entry of file.entries) {
      since.set(`${entry.entity_key}|${file.issue_id}|${entry.reason}`, entry.since);
    }
  }
  const previousByKey = new Map(input.previousLinks.map((row) => [row.source_key, row]));
  for (const hit of input.hits) {
    topicCommitteeIds.add(hit.committeeId);
  }

  for (const block of input.blocks) {
    const issueId = block.issueId;
    const hitOf = new Map(
      input.hits.filter((h) => h.issueId === issueId).map((h) => [h.committeeId, h]),
    );
    const decisionOf = new Map<string, TopicDecision>();
    for (const d of input.decisions.get(issueId) ?? []) {
      const id = committeeIdOf(d.entity);
      if (id !== null) {
        decisionOf.set(id, d);
        if (d.status === 'listed' || d.status === 'withdrawn') {
          topicCommitteeIds.add(id);
        }
      }
    }
    const entries: TopicQueueEntry[] = [];
    let queued = 0;
    let listed = 0;
    let rejected = 0;

    const queue = (
      committeeId: string,
      reason: QueueReason,
      detail: string | null,
      identity?: boolean,
    ): void => {
      const c = input.committees.get(committeeId) ?? null;
      const hit = hitOf.get(committeeId) ?? null;
      const entityKey = c?.entityKey ?? `fec:${committeeId}`;
      const identityName =
        identity ??
        hit?.identityName ??
        (c !== null &&
          (isIdentityName(c.nameAsFiled, input.identityTerms) ||
            (c.connectedOrgName !== null &&
              isIdentityName(c.connectedOrgName, input.identityTerms))));
      entries.push(
        TopicQueueEntrySchema.parse({
          entity_key: entityKey,
          fec_id: committeeId,
          name_as_filed: c?.nameAsFiled ?? '',
          connected_org_name: c?.connectedOrgName ?? null,
          connected_org_source: c?.connectedOrgSource ?? null,
          fec_committee_type: c?.committeeType ?? null,
          fec_designation: c?.designation ?? null,
          fec_org_type: c?.orgType ?? null,
          fec_page_url: fecPage(committeeId),
          matches: hit?.matches ?? [],
          labour_registration: hit?.labourRegistration ?? false,
          identity_name: c === null ? false : identityName,
          method: hit?.method ?? 'owner',
          reason,
          detail,
          since: since.get(`${entityKey}|${issueId}|${reason}`) ?? today,
        }),
      );
      if (reason !== 'quote_gone') {
        queued += 1;
      }
    };

    const row = (
      committeeId: string,
      d: TopicDecision,
      status: 'listed' | 'withdrawn',
      basis: BasisFields,
    ): void => {
      const hit = hitOf.get(committeeId);
      const method =
        hit === undefined ? 'owner' : hit.matches.length > 0 ? 'term_scan' : 'registration_queue';
      const entityKey = `fec:${committeeId}`;
      links.push(
        BEntityTopicLinkSchema.parse({
          source_key: topicLinkKey({ entityKey, issueId }),
          entity_key: entityKey,
          issue_id: issueId,
          basis: basis.basis,
          term: basis.term,
          quote: basis.quote,
          quote_url: basis.quote_url,
          quote_read_on: basis.quote_read_on,
          saved_copy_sha256: basis.saved_copy_sha256,
          connected_org_name: basis.connected_org_name,
          connected_org_source: basis.connected_org_source,
          status,
          method,
          reviewed_on: d.decided_on,
        }),
      );
      if (status === 'listed') {
        listed += 1;
      }
    };

    const ids = [...new Set([...hitOf.keys(), ...decisionOf.keys()])].sort(byteOrder);
    for (const committeeId of ids) {
      const d = decisionOf.get(committeeId);
      if (d === undefined) {
        queue(committeeId, 'new_hit', null);
        continue;
      }
      if (d.status === 'rejected') {
        rejected += 1;
        continue;
      }
      if (d.status === 'withdrawn') {
        const own = decisionBasis(d);
        const prev = previousByKey.get(topicLinkKey({ entityKey: d.entity, issueId }));
        const basis = own ?? (prev === undefined ? null : previousBasis(prev));
        if (basis === null) {
          withdrawnWithoutBasis += 1;
        } else {
          row(committeeId, d, 'withdrawn', basis);
        }
        continue;
      }
      // listed (L-33; money_gate_10).
      const c = input.committees.get(committeeId);
      if (c === undefined) {
        queue(committeeId, 'committee_unknown', null);
        continue;
      }
      if (!listableKind(c)) {
        queue(committeeId, 'kind_not_allowed', null);
        continue;
      }
      if (d.basis === 'name') {
        const term = d.term ?? '';
        if (isIdentityName(term, input.identityTerms)) {
          queue(committeeId, 'identity_term', term, true);
          continue;
        }
        if (![c.nameAsFiled, ...c.spellings].some((name) => containsWords(name, term))) {
          queue(committeeId, 'basis_term_absent', term);
          continue;
        }
        const basis = decisionBasis(d);
        if (basis === null) {
          queue(committeeId, 'basis_term_absent', null);
          continue;
        }
        row(committeeId, d, 'listed', basis);
        continue;
      }
      let basis = decisionBasis(d);
      if (d.basis === 'connected_org_statement') {
        const named = d.connected_org;
        if (
          named === null ||
          c.connectedOrgName === null ||
          tightKey(named.name) !== tightKey(c.connectedOrgName) ||
          named.source !== c.connectedOrgSource
        ) {
          queue(committeeId, 'connected_org_mismatch', null);
          continue;
        }
        basis =
          basis === null
            ? null
            : {
                ...basis,
                connected_org_name: c.connectedOrgName,
                connected_org_source: c.connectedOrgSource,
              };
      }
      const key = `fec:${committeeId}|${issueId}`;
      const grounding = input.groundings.get(key) ?? {
        status: 'copy_missing',
        newCopySha256: null,
      };
      if (basis === null || grounding.status === 'copy_missing') {
        queue(committeeId, 'saved_copy_missing', grounding.newCopySha256);
        continue;
      }
      if (grounding.status === 'copy_hash_differs') {
        queue(committeeId, 'saved_copy_missing', grounding.newCopySha256);
        continue;
      }
      if (grounding.status === 'ungrounded') {
        queue(committeeId, 'quote_ungrounded', null);
        continue;
      }
      row(committeeId, d, 'listed', basis);
      if (input.rechecks.get(key)?.liveGrounded === false) {
        // The link stays listed until the owner decides; the saved copy keeps the basis.
        queue(committeeId, 'quote_gone', null);
      }
    }

    entries.sort((a, b) => byteOrder(a.fec_id, b.fec_id) || byteOrder(a.reason, b.reason));
    queues.push(
      TopicQueueFileSchema.parse({
        issue_id: issueId,
        built_at: input.now,
        counts: { queued, listed, rejected },
        entries,
      }),
    );
    if (hasTerms(block)) {
      lists.push(
        BIssueMoneyListSchema.parse({
          source_key: issueId,
          issue_id: issueId,
          subject: block.subject,
          scan_terms: [...block.scanTerms],
          exclusions: [...block.exclusions],
          queued_count: queued,
          listed_count: listed,
          rejected_count: rejected,
          equal_treatment: null,
          approved_on: block.approvedOn,
          rubric_version: block.rubricVersion,
          checked_at: input.now,
        }),
      );
    }
  }
  return { links, lists, queues, topicCommitteeIds, withdrawnWithoutBasis };
}

/**
 * Step 8 (money_gate_11; blocking check `topic_lines_queue_open`): with `live` true the queues are
 * open while any issue has a queued committee, an unapproved money block or no row. Every issue at
 * once or none (L-31). The detail names issues and counts, never a committee.
 */
export function topicLinesQueueOpen(
  lists: readonly BIssueMoneyList[],
  issueIds: readonly string[],
  live: boolean,
): { open: boolean; detail: string } {
  if (!live) {
    return { open: false, detail: 'not live' };
  }
  const byIssue = new Map(lists.map((row) => [row.issue_id, row]));
  const problems: string[] = [];
  for (const issueId of issueIds) {
    const row = byIssue.get(issueId);
    if (row === undefined) {
      problems.push(`${issueId}: no row`);
      continue;
    }
    const parts: string[] = [];
    if (row.queued_count > 0) {
      parts.push(`queued ${String(row.queued_count)}`);
    }
    if (row.approved_on === null) {
      parts.push('not approved');
    }
    if (parts.length > 0) {
      problems.push(`${issueId}: ${parts.join(', ')}`);
    }
  }
  return problems.length === 0
    ? { open: false, detail: 'every queue closed' }
    : { open: true, detail: problems.join('; ') };
}

// ---------------------------------------------------------------------------------------------
// The change log (step 9)

type LinkValue = {
  issue_id: string;
  status: BEntityTopicLink['status'];
  basis: BEntityTopicLink['basis'];
};

const valueOf = (row: BEntityTopicLink | undefined): LinkValue | null =>
  row === undefined ? null : { issue_id: row.issue_id, status: row.status, basis: row.basis };

/**
 * One `label_changes` row per topic link key whose issue, status or basis changed between the
 * previous and the next rows: `dispute_upheld` with the report id when an active override
 * with a report id targets the key, else `owner_review`. Counts any carried rows already logged
 * on `today` so multiple editions on one day never collide on `source_key`.
 */
export function topicLabelChanges(
  previous: readonly BEntityTopicLink[],
  next: readonly BEntityTopicLink[],
  overrides: ReadonlyArray<{ targetKey: string; reportId: string | null }>,
  today: string,
  carried: readonly BLabelChange[] = [],
): BLabelChange[] {
  const before = new Map(previous.map((row) => [row.source_key, row]));
  const after = new Map(next.map((row) => [row.source_key, row]));
  const keys = [...new Set([...before.keys(), ...after.keys()])].sort(byteOrder);
  const counter = new Map<string, number>();
  for (const row of carried) {
    if (row.subject_type === 'entity_topic_link' && row.changed_on === today) {
      const at = row.source_key.lastIndexOf('|');
      const tail = Number(row.source_key.slice(at + 1));
      const seen = counter.get(row.subject_key) ?? 0;
      const nextCount = Number.isInteger(tail) && tail > 0 ? tail : seen + 1;
      if (nextCount > seen) {
        counter.set(row.subject_key, nextCount);
      }
    }
  }
  const out: BLabelChange[] = [];
  for (const key of keys) {
    const oldValue = valueOf(before.get(key));
    const newValue = valueOf(after.get(key));
    if (JSON.stringify(oldValue) === JSON.stringify(newValue)) {
      continue;
    }
    const row = after.get(key) ?? before.get(key);
    if (row === undefined) {
      continue;
    }
    const n = (counter.get(key) ?? 0) + 1;
    counter.set(key, n);
    const report = overrides.find((o) => o.targetKey === key && o.reportId !== null);
    out.push(
      BLabelChangeSchema.parse({
        source_key: labelChangeKey({
          subjectType: 'entity_topic_link',
          subjectKey: key,
          changedOn: today,
          n,
        }),
        subject_type: 'entity_topic_link',
        subject_key: key,
        measure_key: null,
        entity_key: row.entity_key,
        issue_id: row.issue_id,
        old_value: oldValue,
        new_value: newValue,
        reason: report === undefined ? 'owner_review' : 'dispute_upheld',
        report_id: report?.reportId ?? null,
        changed_on: today,
      }),
    );
  }
  return out;
}
