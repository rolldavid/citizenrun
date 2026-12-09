// The funding reference files under data/funding/ (DATA-funding-*): one strict schema per file, the
// display-name scan and the one loader every pipeline caller uses. No message carries a value.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';
import {
  ISSUE_IDS,
  IsoDateSchema,
  SafeUrlSchema,
  SourceKeySchema,
  StateCodeSchema,
  text,
} from '@citizenrun/shared';
import {
  parseEntityKey,
  parseEntityLinkKey,
  parseGroupKey,
  parseMoneyRowKey,
} from '@citizenrun/shared/funding';
import {
  CycleSchema,
  FecCandidateIdSchema,
  FecCommitteeIdSchema,
  HostPatternSchema,
  RuleMSchema,
  Sha256Schema,
  WindowYearSchema,
  hostMatchesPattern,
} from '@citizenrun/shared/kinds';
import { FEC_HOSTS, hostAllowed, scanDisplayName } from '@citizenrun/shared/record';
import { z } from 'zod';
import {
  collectProblems,
  dataFileLabel,
  parseDataFile,
  readIfPresentSync,
  yamlFilesSync,
} from './data-files-yaml.ts';
import { DataFileError, parseYamlWith } from './yaml.ts';

/** The folder of the funding files, under the repository root. */
export const FUNDING_DIR = join('data', 'funding');

const QUOTE_MAX = 300; // a committee quote is at most 300 characters

/** An https URL that passes the shared safe-URL rule. */
const HttpsUrlSchema = SafeUrlSchema;

/** `fec:<committee id>`, parsed with L-money-keys. */
const FecEntityKeySchema = z
  .string()
  .max(200)
  .refine((key) => parseEntityKey(key)?.kind === 'fec', 'not an fec:<committee id> entity key');

const PERSON_KEY = /^(bioguide|openstates|wikidata|irs990|roster):\S/;

/** A people key or `filing:<filing key>`. */
export const PersonKeySchema = SourceKeySchema.refine(
  (key) => PERSON_KEY.test(key) || /^filing:\S/.test(key),
  'not a people key or filing:<filing key>',
);

const BioguideKeySchema = z.string().regex(/^bioguide:[A-Z]\d{6}$/, 'not a bioguide:<id> key');

const QuoteSchema = text(QUOTE_MAX);

function issue(ctx: z.RefinementCtx, path: PropertyKey[], message: string): void {
  ctx.addIssue({ code: 'custom', path, message });
}

// --- data/funding/scopes.yaml (DATA-funding-scopes) ---

const FederalScopeSchema = z
  .strictObject({
    scope: z.literal('federal'),
    topic_lines_live: z.boolean(),
    window_rule: z.literal('fec_period'),
    cycles: z.array(CycleSchema).min(1).max(10),
  })
  .superRefine((entry, ctx) => {
    entry.cycles.forEach((cycle, i) => {
      const before = entry.cycles[i - 1];
      if (before !== undefined && cycle <= before) {
        issue(ctx, ['cycles', i], 'cycles are distinct and ascending');
      }
    });
  });

const StateScopeSchema = z
  .strictObject({
    scope: StateCodeSchema,
    topic_lines_live: z.boolean(),
    window_rule: z.enum(['latest_campaign', 'two_year_dated', 'election_cycle_by_chamber']),
    topics_matched_on: IsoDateSchema.nullable(),
    cycles: z.array(WindowYearSchema).min(1).max(10),
    official_hosts: z.array(HostPatternSchema).min(1).max(20),
    totals_as_filed: z.boolean(),
    state_site_url: HttpsUrlSchema,
  })
  .superRefine((entry, ctx) => {
    entry.cycles.forEach((cycle, i) => {
      const before = entry.cycles[i - 1];
      if (before !== undefined && cycle <= before) {
        issue(ctx, ['cycles', i], 'cycles are distinct and ascending');
      }
    });
    const host = new URL(entry.state_site_url).hostname.toLowerCase();
    if (!entry.official_hosts.some((pattern) => hostMatchesPattern(pattern, host))) {
      issue(ctx, ['state_site_url'], 'the host of state_site_url is not one of official_hosts');
    }
    if (entry.topic_lines_live && entry.topics_matched_on === null) {
      issue(ctx, ['topics_matched_on'], 'topic_lines_live needs topics_matched_on');
    }
  });

/** One entry per scope: `federal`, or a state code. */
const FundingScopeSchema = z.union([FederalScopeSchema, StateScopeSchema]);

export const FundingScopesFileSchema = z
  .array(FundingScopeSchema)
  .min(1)
  .max(60)
  .superRefine((entries, ctx) => {
    const seen = new Set<string>();
    entries.forEach((entry, i) => {
      if (seen.has(entry.scope)) {
        issue(ctx, [i, 'scope'], 'one entry per scope');
      }
      seen.add(entry.scope);
    });
    if (entries.filter((entry) => entry.scope === 'federal').length !== 1) {
      issue(ctx, [], 'exactly one federal entry');
    }
  });
export type FundingScopesFile = z.infer<typeof FundingScopesFileSchema>;
export type FederalScope = z.infer<typeof FederalScopeSchema>;
export type StateScope = z.infer<typeof StateScopeSchema>;

// --- data/funding/rule-m.yaml (DATA-funding-rule-m) ---

export const RuleMFileSchema = z.strictObject({
  version: z.literal(1),
  ...RuleMSchema.shape,
});
export type RuleMFile = z.infer<typeof RuleMFileSchema>;

// --- data/funding/platforms.yaml (DATA-funding-platforms) ---

const PlatformEntrySchema = z
  .strictObject({
    entity: FecEntityKeySchema,
    basis: z.enum(['recipient_count', 'own_words']),
    cycle: CycleSchema.nullable(),
    recipient_count: z.int().min(0).nullable(),
    quote: QuoteSchema.nullable(),
    quote_url: HttpsUrlSchema.nullable(),
    read_on: IsoDateSchema.nullable(),
    saved_copy_sha256: Sha256Schema.nullable(),
    decided_on: IsoDateSchema,
  })
  .superRefine((entry, ctx) => {
    const quoteKeys = ['quote', 'quote_url', 'read_on', 'saved_copy_sha256'] as const;
    if (entry.basis === 'recipient_count') {
      if (entry.cycle === null) {
        issue(ctx, ['cycle'], 'recipient_count needs cycle');
      }
      if (entry.recipient_count === null || entry.recipient_count < 1000) {
        issue(ctx, ['recipient_count'], 'recipient_count needs 1,000 or more recipients');
      }
      for (const key of quoteKeys) {
        if (entry[key] !== null) {
          issue(ctx, [key], 'recipient_count has no quote keys');
        }
      }
      return;
    }
    for (const key of quoteKeys) {
      if (entry[key] === null) {
        issue(ctx, [key], `own_words needs ${key}`);
      }
    }
    for (const key of ['cycle', 'recipient_count'] as const) {
      if (entry[key] !== null) {
        issue(ctx, [key], `own_words has ${key} null`);
      }
    }
  });

function onePer<T>(
  key: (entry: T) => string,
  message: string,
): (entries: readonly T[], ctx: z.RefinementCtx) => void {
  return (entries, ctx) => {
    const seen = new Set<string>();
    entries.forEach((entry, i) => {
      const k = key(entry);
      if (seen.has(k)) {
        issue(ctx, [i], message);
      }
      seen.add(k);
    });
  };
}

export const PlatformsFileSchema = z
  .array(PlatformEntrySchema)
  .max(1000)
  .superRefine(onePer((entry) => entry.entity, 'one entry per entity'));
export type PlatformEntry = z.infer<typeof PlatformEntrySchema>;

// --- data/funding/links.yaml (DATA-funding-links) ---

const LinkEntrySchema = z
  .strictObject({
    person: PersonKeySchema,
    scope: z.union([z.literal('federal'), StateCodeSchema]),
    decision: z.enum(['link', 'no_link', 'unregistered']),
    cycle: WindowYearSchema,
    fec_candidate_id: FecCandidateIdSchema.nullable(),
    fec_committee_id: FecCommitteeIdSchema.nullable(),
    state_filer_id: z
      .string()
      .regex(/^[A-Za-z0-9._:-]{1,64}$/)
      .nullable(),
    link_kind: z.enum(['campaign', 'leadership_pac', 'jfc']).nullable(),
    decided_on: IsoDateSchema,
  })
  .superRefine((entry, ctx) => {
    if (entry.scope === 'federal') {
      if (entry.cycle % 2 !== 0) {
        issue(ctx, ['cycle'], 'a federal cycle is even');
      }
      if (entry.state_filer_id !== null) {
        issue(ctx, ['state_filer_id'], 'a federal entry has no state_filer_id');
      }
      switch (entry.decision) {
        case 'link':
          if (entry.fec_candidate_id === null && entry.fec_committee_id === null) {
            issue(ctx, ['fec_candidate_id'], 'link needs fec_candidate_id or fec_committee_id');
          }
          if ((entry.fec_committee_id === null) !== (entry.link_kind === null)) {
            issue(ctx, ['link_kind'], 'fec_committee_id comes with its link_kind');
          }
          return;
        case 'no_link':
          if (entry.fec_candidate_id === null && entry.fec_committee_id === null) {
            issue(ctx, ['fec_candidate_id'], 'no_link needs fec_candidate_id or fec_committee_id');
          }
          if (entry.link_kind !== null && entry.fec_committee_id === null) {
            issue(ctx, ['link_kind'], 'link_kind goes with fec_committee_id');
          }
          return;
        case 'unregistered':
          for (const key of ['fec_candidate_id', 'fec_committee_id', 'link_kind'] as const) {
            if (entry[key] !== null) {
              issue(ctx, [key], `unregistered has ${key} null`);
            }
          }
          return;
      }
    }
    // A state entry.
    if (entry.decision === 'unregistered') {
      issue(ctx, ['decision'], 'unregistered is federal only');
    }
    if (entry.state_filer_id === null) {
      issue(ctx, ['state_filer_id'], 'a state entry needs state_filer_id');
    }
    for (const key of ['fec_candidate_id', 'fec_committee_id'] as const) {
      if (entry[key] !== null) {
        issue(ctx, [key], 'a state entry has no FEC id');
      }
    }
    if (entry.link_kind !== null && entry.link_kind !== 'campaign') {
      issue(ctx, ['link_kind'], 'a state entry has link_kind null or campaign');
    }
  });

export const LinksFileSchema = z
  .array(LinkEntrySchema)
  .max(20_000)
  .superRefine(
    onePer(
      (entry) =>
        JSON.stringify([
          entry.person,
          entry.scope,
          entry.cycle,
          entry.fec_candidate_id,
          entry.fec_committee_id,
          entry.state_filer_id,
        ]),
      'two entries share person, scope, cycle and ids',
    ),
  );
export type LinkEntry = z.infer<typeof LinkEntrySchema>;

// --- data/funding/held-spenders.yaml and tolerances.yaml ---

const HeldSpenderEntrySchema = z.strictObject({
  entity: FecEntityKeySchema,
  cycle: CycleSchema,
  ruling: z.enum(['hold', 'release']),
  decided_on: IsoDateSchema,
});

export const HeldSpendersFileSchema = z
  .array(HeldSpenderEntrySchema)
  .max(5000)
  .superRefine(
    onePer((entry) => `${entry.entity}|${String(entry.cycle)}`, 'one entry per entity and cycle'),
  );
export type HeldSpenderEntry = z.infer<typeof HeldSpenderEntrySchema>;

const ToleranceEntrySchema = z.strictObject({
  entity: FecEntityKeySchema,
  cycle: CycleSchema,
  tolerance_bp: z.int().min(1).max(1000),
  decided_on: IsoDateSchema,
});

export const TolerancesFileSchema = z
  .array(ToleranceEntrySchema)
  .max(5000)
  .superRefine(
    onePer((entry) => `${entry.entity}|${String(entry.cycle)}`, 'one entry per entity and cycle'),
  );
export type ToleranceEntry = z.infer<typeof ToleranceEntrySchema>;

// --- data/funding/display-names.yaml (DATA-funding-display-names) ---

const DisplayNameEntrySchema = z.strictObject({
  entity: FecEntityKeySchema,
  display_name: text(300),
  decided_on: IsoDateSchema,
});

export const DisplayNamesFileSchema = z
  .array(DisplayNameEntrySchema)
  .max(20_000)
  .superRefine(onePer((entry) => entry.entity, 'one entry per entity'));
export type DisplayNameEntry = z.infer<typeof DisplayNameEntrySchema>;

/** A display name the never-used scan refuses, or one whose committee has no name as filed. */
export type DisplayNameFinding =
  | { readonly entity: string; readonly rule: 'no_filed_name'; readonly match: null }
  | { readonly entity: string; readonly rule: string; readonly match: string };

/**
 * Runs 12c's `scanDisplayName` on every entry against the committee's name as filed. An entry
 * whose entity has no filed name gives the finding `no_filed_name` (DATA-funding-display-names).
 */
export function checkDisplayNames(
  entries: readonly DisplayNameEntry[],
  filedNameOf: (entityKey: string) => string | null,
): DisplayNameFinding[] {
  const findings: DisplayNameFinding[] = [];
  for (const entry of entries) {
    const filed = filedNameOf(entry.entity);
    if (filed === null) {
      findings.push({ entity: entry.entity, rule: 'no_filed_name', match: null });
      continue;
    }
    for (const found of scanDisplayName(entry.display_name, filed)) {
      findings.push({ entity: entry.entity, rule: found.rule, match: found.match });
    }
  }
  return findings;
}

// --- data/funding/groups.yaml (DATA-funding-groups) ---

const GroupMemberSchema = z
  .strictObject({
    entity: FecEntityKeySchema,
    evidence: z.enum(['affiliated_transfer', 'connected_org', 'own_words']),
    cycle: CycleSchema.nullable(),
    source_url: HttpsUrlSchema.nullable(),
    quote: QuoteSchema.nullable(),
    quote_url: HttpsUrlSchema.nullable(),
    read_on: IsoDateSchema.nullable(),
    saved_copy_sha256: Sha256Schema.nullable(),
  })
  .superRefine((member, ctx) => {
    const quoteKeys = ['quote', 'quote_url', 'read_on', 'saved_copy_sha256'] as const;
    if (member.evidence === 'own_words') {
      for (const key of quoteKeys) {
        if (member[key] === null) {
          issue(ctx, [key], `own_words needs ${key}`);
        }
      }
      if (member.cycle !== null) {
        issue(ctx, ['cycle'], 'own_words has cycle null');
      }
      return;
    }
    for (const key of quoteKeys) {
      if (member[key] !== null) {
        issue(ctx, [key], `${member.evidence} has no quote keys`);
      }
    }
    if (member.source_url === null) {
      issue(ctx, ['source_url'], `${member.evidence} needs source_url`);
    }
    if (member.evidence === 'affiliated_transfer' && member.cycle === null) {
      issue(ctx, ['cycle'], 'affiliated_transfer needs cycle');
    }
    if (member.evidence === 'connected_org' && member.cycle !== null) {
      issue(ctx, ['cycle'], 'connected_org has cycle null');
    }
  });

const GroupEntrySchema = z.strictObject({
  group: z
    .string()
    .max(200)
    .refine((key) => parseGroupKey(key) !== null, 'not a group:<slug> key'),
  name: text(300),
  decided_on: IsoDateSchema,
  members: z.array(GroupMemberSchema).min(1).max(500),
  excluded_facts: z
    .array(
      z
        .string()
        .max(600)
        .refine((key) => parseEntityLinkKey(key) !== null, 'not an entity link key'),
    )
    .max(500),
});

export const GroupsFileSchema = z
  .array(GroupEntrySchema)
  .max(2000)
  .superRefine((entries, ctx) => {
    const groups = new Set<string>();
    const memberOf = new Map<string, number>();
    entries.forEach((entry, i) => {
      if (groups.has(entry.group)) {
        issue(ctx, [i, 'group'], 'one entry per group');
      }
      groups.add(entry.group);
      entry.members.forEach((member, m) => {
        const earlier = memberOf.get(member.entity);
        if (earlier !== undefined && earlier !== i) {
          issue(ctx, [i, 'members', m, 'entity'], 'an entity is in at most one group');
        }
        memberOf.set(member.entity, i);
      });
    });
  });
export type GroupEntry = z.infer<typeof GroupEntrySchema>;

// --- data/funding/senate-special-elections.yaml (DATA-funding-senate-special-elections) ---

const SenateSpecialElectionSchema = z.strictObject({
  state: StateCodeSchema,
  class: z.int().min(1).max(3),
  person: BioguideKeySchema,
  special_election_year: z.int().min(2000).max(2100),
  next_election_year: z.int().min(2000).max(2100),
  source_url: HttpsUrlSchema,
  decided_on: IsoDateSchema,
});

export const SenateSpecialElectionsFileSchema = z
  .array(SenateSpecialElectionSchema)
  .max(100)
  .superRefine(
    onePer((entry) => `${entry.state}|${String(entry.class)}`, 'one entry per state and class'),
  );
export type SenateSpecialElection = z.infer<typeof SenateSpecialElectionSchema>;

// --- data/funding/row-corrections.yaml (DATA-funding-row-corrections) ---

const NonNegIntSchema = z.int().min(0).max(Number.MAX_SAFE_INTEGER);

const CorrectedFieldsSchema = z
  .strictObject({
    gross_cents: NonNegIntSchema,
    voids_cents: NonNegIntSchema,
    refunds_cents: NonNegIntSchema,
    refund_source: z.enum(['giver_line16', 'recipient_22z']).nullable(),
    count: NonNegIntSchema.nullable(),
    count_kind: z.enum(['contributions', 'none']),
  })
  .superRefine((fields, ctx) => {
    if ((fields.refund_source !== null) !== fields.refunds_cents > 0) {
      issue(ctx, ['refund_source'], 'refund_source is set exactly when refunds_cents is above 0');
    }
    if ((fields.count === null) !== (fields.count_kind === 'none')) {
      issue(ctx, ['count'], 'count is null exactly when count_kind is none');
    }
  });

const RowCorrectionSchema = z
  .strictObject({
    row: z
      .string()
      .max(600)
      .refine((key) => {
        const form = parseMoneyRowKey(key)?.form;
        return form === 'federal_contribution' || form === 'federal_spending';
      }, 'not a federal money row key'),
    action: z.enum(['withdraw', 'set']),
    fields: CorrectedFieldsSchema.nullable(),
    source_url: z
      .string()
      .max(2048)
      .refine((url) => hostAllowed(url, FEC_HOSTS), 'source_url is not on an FEC host'),
    report_id: z.uuid().nullable(),
    override_id: z.uuid().nullable(),
    decided_on: IsoDateSchema,
  })
  .superRefine((entry, ctx) => {
    if ((entry.action === 'set') !== (entry.fields !== null)) {
      issue(ctx, ['fields'], 'set has fields and withdraw has fields null');
    }
  });

export const RowCorrectionsFileSchema = z
  .array(RowCorrectionSchema)
  .max(20_000)
  .superRefine(onePer((entry) => entry.row, 'one entry per row'));
export type RowCorrection = z.infer<typeof RowCorrectionSchema>;

// --- data/funding/identity-terms.yaml (DATA-funding-identity-terms) ---

export const IdentityTermsFileSchema = z
  .strictObject({
    version: z.literal(1),
    identity_terms: z
      .array(
        z
          .string()
          .max(60)
          .regex(/^[A-Z]+( [A-Z]+)*$/, 'not upper-case letters and spaces'),
      )
      .min(1)
      .max(500),
  })
  .superRefine((file, ctx) => {
    const seen = new Set<string>();
    file.identity_terms.forEach((term, i) => {
      if (seen.has(term)) issue(ctx, ['identity_terms', i], 'duplicate term');
      seen.add(term);
    });
  });
export type IdentityTermsFile = z.infer<typeof IdentityTermsFileSchema>;

// --- data/funding/topics/<issue id>.yaml (DATA-funding-topics) ---

const TopicDecisionSchema = z
  .strictObject({
    entity: FecEntityKeySchema,
    status: z.enum(['listed', 'rejected', 'withdrawn']),
    // `described_by` is not a basis (L-33).
    basis: z.enum(['name', 'own_statement', 'connected_org_statement']),
    term: z
      .string()
      .max(60)
      .regex(/^[A-Z][A-Z0-9]*$/, 'not one whole upper-case word')
      .nullable(),
    quote: QuoteSchema.nullable(),
    quote_url: HttpsUrlSchema.nullable(),
    read_on: IsoDateSchema.nullable(),
    saved_copy_sha256: Sha256Schema.nullable(),
    connected_org: z
      .strictObject({ name: text(300), source: z.enum(['form1', 'api', 'bulk_cm']) })
      .nullable(),
    decided_on: IsoDateSchema,
  })
  .superRefine((decision, ctx) => {
    if ((decision.term !== null) !== (decision.basis === 'name')) {
      issue(ctx, ['term'], 'term is given exactly when the basis is name');
    }
    if ((decision.connected_org !== null) !== (decision.basis === 'connected_org_statement')) {
      issue(
        ctx,
        ['connected_org'],
        'connected_org is given exactly when the basis is connected_org_statement',
      );
    }
    if (decision.status === 'listed' && decision.basis !== 'name') {
      for (const key of ['quote', 'quote_url', 'read_on', 'saved_copy_sha256'] as const) {
        if (decision[key] === null)
          issue(ctx, [key], 'a listed statement carries its quote, URL, date read and saved copy');
      }
    }
  });
export type TopicDecision = z.infer<typeof TopicDecisionSchema>;

export const FundingTopicsFileSchema = z
  .strictObject({
    issue: z.enum(ISSUE_IDS),
    decisions: z.array(TopicDecisionSchema).max(10_000),
  })
  .superRefine((file, ctx) => {
    const seen = new Set<string>();
    file.decisions.forEach((decision, i) => {
      if (seen.has(decision.entity))
        issue(ctx, ['decisions', i, 'entity'], 'one decision per entity');
      seen.add(decision.entity);
    });
  });
export type FundingTopicsFile = z.infer<typeof FundingTopicsFileSchema>;

const IDENTITY_TERMS_FILE = 'identity-terms.yaml';
const TOPICS_DIR = 'topics';

/** `data/funding/identity-terms.yaml`; null when absent. */
function loadIdentityTerms(dataDir: string): IdentityTermsFile | null {
  const path = join(dataDir, 'funding', IDENTITY_TERMS_FILE);
  const textValue = readIfPresentSync(path);
  return textValue === null ? null : parseDataFile(textValue, path, IdentityTermsFileSchema);
}

/** Every `data/funding/topics/<issue id>.yaml` by issue id; an absent folder is an empty map. */
function loadTopics(dataDir: string): ReadonlyMap<string, FundingTopicsFile> {
  const folder = join(dataDir, 'funding', TOPICS_DIR);
  const out = new Map<string, FundingTopicsFile>();
  collectProblems(yamlFilesSync(folder), (name) => {
    const path = join(folder, name);
    const file = parseDataFile(readFileSync(path, 'utf8'), path, FundingTopicsFileSchema);
    if (name !== `${file.issue}.yaml`) {
      throw new DataFileError([
        `${dataFileLabel(path)}: issue: the file is not named after its issue`,
      ]);
    }
    out.set(file.issue, file);
  });
  return out;
}

// --- the ten files together ---

/** The ten funding files, by key, with their file names under data/funding/. */
export const FUNDING_FILES = Object.freeze({
  scopes: { file: 'scopes.yaml', schema: FundingScopesFileSchema },
  ruleM: { file: 'rule-m.yaml', schema: RuleMFileSchema },
  senateSpecialElections: {
    file: 'senate-special-elections.yaml',
    schema: SenateSpecialElectionsFileSchema,
  },
  platforms: { file: 'platforms.yaml', schema: PlatformsFileSchema },
  links: { file: 'links.yaml', schema: LinksFileSchema },
  heldSpenders: { file: 'held-spenders.yaml', schema: HeldSpendersFileSchema },
  tolerances: { file: 'tolerances.yaml', schema: TolerancesFileSchema },
  displayNames: { file: 'display-names.yaml', schema: DisplayNamesFileSchema },
  groups: { file: 'groups.yaml', schema: GroupsFileSchema },
  rowCorrections: { file: 'row-corrections.yaml', schema: RowCorrectionsFileSchema },
});

type FundingFileKey = keyof typeof FUNDING_FILES;

export type FundingFiles = {
  readonly [K in FundingFileKey]: z.infer<(typeof FUNDING_FILES)[K]['schema']>;
} & {
  /** `identity-terms.yaml`; null when absent. */
  readonly identityTerms: IdentityTermsFile | null;
  /** `topics/<issue id>.yaml` by issue id; empty when the folder is absent. */
  readonly topics: ReadonlyMap<string, FundingTopicsFile>;
};

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    for (const inner of Object.values(value)) {
      deepFreeze(inner);
    }
    Object.freeze(value);
  }
  return value;
}

function labelFor(dataDir: string, path: string): string {
  const fromRoot = relative(dirname(dataDir), path);
  return fromRoot.startsWith('..') || isAbsolute(fromRoot) ? path : fromRoot;
}

/** The ten funding files under `<dataDir>/funding/`; one DataFileError lists every problem. */
export function loadFundingDir(dataDir: string): FundingFiles {
  const problems: string[] = [];
  const out: Partial<Record<FundingFileKey, unknown>> = {};
  for (const [key, { file, schema }] of Object.entries(FUNDING_FILES) as [
    FundingFileKey,
    (typeof FUNDING_FILES)[FundingFileKey],
  ][]) {
    const path = join(dataDir, 'funding', file);
    const label = labelFor(dataDir, path);
    let textValue: string;
    try {
      textValue = readFileSync(path, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        problems.push(`${label}: the file is missing`);
        continue;
      }
      throw error;
    }
    try {
      out[key] = parseYamlWith(textValue, label, schema as z.ZodType);
    } catch (error) {
      if (!(error instanceof DataFileError)) {
        throw error;
      }
      problems.push(...error.problems);
    }
  }
  const optional: {
    identityTerms: IdentityTermsFile | null;
    topics: ReadonlyMap<string, FundingTopicsFile>;
  } = {
    identityTerms: null,
    topics: new Map(),
  };
  for (const load of [
    () => {
      optional.identityTerms = loadIdentityTerms(dataDir);
    },
    () => {
      optional.topics = loadTopics(dataDir);
    },
  ]) {
    try {
      load();
    } catch (error) {
      if (!(error instanceof DataFileError)) {
        throw error;
      }
      problems.push(...error.problems);
    }
  }
  if (problems.length > 0) {
    throw new DataFileError(problems);
  }
  return deepFreeze({ ...(out as Omit<FundingFiles, 'identityTerms' | 'topics'>), ...optional });
}

/**
 * Reads and validates the ten funding files under `<repoRoot>/data/funding/`. Throws one
 * DataFileError listing every problem of every file: the file path and the zod issue paths, never
 * a value. Every caller passes `repoRoot()` of `pipeline/lib/paths.ts`, or a test's folder.
 */
export function loadFundingFiles(repoRoot: string): FundingFiles {
  return loadFundingDir(join(repoRoot, 'data'));
}

/**
 * The start-of-command check of the funding files under `<dataDir>/funding/`: every file of a
 * folder that exists must be present and valid; a data folder without `funding/` has none to check.
 */
export function validateFundingDir(dataDir: string): Promise<FundingFiles | null> {
  return Promise.resolve().then(() =>
    existsSync(join(dataDir, 'funding')) ? loadFundingDir(dataDir) : null,
  );
}
