// The funding reference files under data/funding/ (DATA-funding-*): one strict schema per file, the
// display-name scan and the one loader every pipeline caller uses. No message carries a value.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';
import {
  ISSUE_IDS,
  IsoDateSchema,
  SafeUrlSchema,
  SourceKeySchema,
  StateCodeSchema,
  looksPersonal,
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
import { LEGISTAR_CLIENT_NAME } from './data-files-local.ts';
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

const PERSON_KEY = /^(bioguide|openstates|wikidata|irs990|roster|result):\S/;

/**
 * A local holder's people key as stage 9 writes it from a Legistar office record:
 * `legistar:<client>:<person id>`, the client a Legistar client name and the id 1 to 15 digits.
 */
function isLegistarPersonKey(key: string): boolean {
  const [source, client, id, extra] = key.split(':');
  return (
    source === 'legistar' &&
    client !== undefined &&
    LEGISTAR_CLIENT_NAME.test(client) &&
    id !== undefined &&
    /^[0-9]{1,15}$/.test(id) &&
    extra === undefined
  );
}

/** A people key (a local holder's `legistar:` key included) or `filing:<filing key>`. */
export const PersonKeySchema = SourceKeySchema.refine(
  (key) => PERSON_KEY.test(key) || isLegistarPersonKey(key) || /^filing:\S/.test(key),
  'not a people key or filing:<filing key>',
);

const BioguideKeySchema = z.string().regex(/^bioguide:[A-Z]\d{6}$/, 'not a bioguide:<id> key');

const QuoteSchema = text(QUOTE_MAX);

function issue(ctx: z.RefinementCtx, path: PropertyKey[], message: string): void {
  ctx.addIssue({ code: 'custom', path, message });
}

// --- data/funding/scopes.yaml (DATA-funding-scopes) ---

const ItemisationThresholdSchema = z.int().min(0).max(10_000_000).nullable().optional();
const ItemisationRuleUrlSchema = HttpsUrlSchema.nullable().optional();

const FederalScopeSchema = z
  .strictObject({
    scope: z.literal('federal'),
    topic_lines_live: z.boolean(),
    window_rule: z.literal('fec_period'),
    cycles: z.array(CycleSchema).min(1).max(10),
    itemisation_threshold_cents: ItemisationThresholdSchema,
    itemisation_rule_url: ItemisationRuleUrlSchema,
  })
  .superRefine((entry, ctx) => {
    entry.cycles.forEach((cycle, i) => {
      const before = entry.cycles[i - 1];
      if (before !== undefined && cycle <= before) {
        issue(ctx, ['cycles', i], 'cycles are distinct and ascending');
      }
    });
    if (
      entry.itemisation_threshold_cents !== undefined &&
      entry.itemisation_threshold_cents !== null &&
      (entry.itemisation_rule_url === undefined || entry.itemisation_rule_url === null)
    ) {
      issue(
        ctx,
        ['itemisation_rule_url'],
        'itemisation_threshold_cents needs itemisation_rule_url',
      );
    }
  });

type Letter =
  | 'A'
  | 'B'
  | 'C'
  | 'D'
  | 'E'
  | 'F'
  | 'G'
  | 'H'
  | 'I'
  | 'J'
  | 'K'
  | 'L'
  | 'M'
  | 'N'
  | 'O'
  | 'P'
  | 'Q'
  | 'R'
  | 'S'
  | 'T'
  | 'U'
  | 'V'
  | 'W'
  | 'X'
  | 'Y'
  | 'Z';
/** Two upper-case letters, or a local scope `<ST>-<LOCAL>`. */
export type StateScopeCode = `${Letter}${Letter}` | `${Letter}${Letter}-${string}`;

/** A state or local scope: `<ST>`, or `<ST>-<LOCAL>` for a city or county system that is not the state's. */
const STATE_SCOPE = /^[A-Z]{2}(-[A-Z0-9]{2,8})?$/;
/** A local scope `<ST>-<LOCAL>`. */
const LOCAL_SCOPE = /^[A-Z]{2}-[A-Z0-9]{2,8}$/;
const MoneyStateScopeSchema = z.string().regex(STATE_SCOPE);

/**
 * A state or local scope, typed so that a test of `scope === 'federal'` narrows the union to the
 * federal entry.
 */
const StateScopeCodeSchema = MoneyStateScopeSchema.transform((code) => code as StateScopeCode);

/**
 * The local offices a scope covers (PIPE-money "Who is covered"): those of every jurisdiction of
 * the scope's state but `state:<ST>`, or of the listed jurisdiction keys.
 */
const LocalCoverageSchema = z.strictObject({
  jurisdictions: z.union([
    z.literal('all'),
    z
      .array(SourceKeySchema)
      .min(1)
      .max(500)
      .superRefine(onePer((key) => key, 'one entry per jurisdiction')),
  ]),
});

const StateScopeSchema = z
  .strictObject({
    scope: StateScopeCodeSchema,
    topic_lines_live: z.boolean(),
    window_rule: z.enum(['latest_campaign', 'two_year_dated', 'election_cycle_by_chamber']),
    topics_matched_on: IsoDateSchema.nullable(),
    official_hosts: z.array(HostPatternSchema).min(1).max(20),
    totals_as_filed: z.boolean(),
    state_site_url: HttpsUrlSchema,
    itemisation_threshold_cents: ItemisationThresholdSchema,
    itemisation_rule_url: ItemisationRuleUrlSchema,
    // The scope also covers the state's elected statewide offices (PIPE-money "Who is covered").
    statewide: z.boolean().default(false),
    // When true, unambiguous exact seat + full-name proposals link automatically without waiting for manual links.yaml entries.
    auto_link: z.boolean().default(false),
    // The scope also covers the local offices of these jurisdictions; a local scope covers only them.
    local: LocalCoverageSchema.optional(),
  })
  .superRefine((entry, ctx) => {
    if (LOCAL_SCOPE.test(entry.scope)) {
      if (entry.local === undefined || entry.local.jurisdictions === 'all') {
        issue(ctx, ['local'], 'a local scope lists its jurisdictions under local');
      }
      if (entry.statewide) {
        issue(ctx, ['statewide'], 'a local scope covers its local offices only');
      }
    }
    if (entry.local !== undefined && Array.isArray(entry.local.jurisdictions)) {
      const state = `state:${entry.scope.slice(0, 2)}`;
      entry.local.jurisdictions.forEach((key, i) => {
        if (key === state) {
          issue(ctx, ['local', 'jurisdictions', i], "the state's own jurisdiction is not local");
        }
      });
    }
    // A state entry has no cycles: its windows come from PIPE-money-state.
    const host = new URL(entry.state_site_url).hostname.toLowerCase();
    if (!entry.official_hosts.some((pattern) => hostMatchesPattern(pattern, host))) {
      issue(ctx, ['state_site_url'], 'the host of state_site_url is not one of official_hosts');
    }
    if (entry.topic_lines_live && entry.topics_matched_on === null) {
      issue(ctx, ['topics_matched_on'], 'topic_lines_live needs topics_matched_on');
    }
    if (
      entry.itemisation_threshold_cents !== undefined &&
      entry.itemisation_threshold_cents !== null &&
      (entry.itemisation_rule_url === undefined || entry.itemisation_rule_url === null)
    ) {
      issue(
        ctx,
        ['itemisation_rule_url'],
        'itemisation_threshold_cents needs itemisation_rule_url',
      );
    }
  });

/** One entry per scope: `federal`, a state code, or a local scope. */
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
    const federal = entries.filter((entry) => entry.scope === 'federal');
    if (federal.length !== 1) {
      issue(ctx, [], 'exactly one federal entry');
    }
    // money_gate_11's state clause: no state's topic lines before the federal ones.
    const federalLive = federal.some((entry) => entry.topic_lines_live);
    entries.forEach((entry, i) => {
      if (entry.scope !== 'federal' && entry.topic_lines_live && !federalLive) {
        issue(ctx, [i, 'topic_lines_live'], "a state's topic_lines_live needs the federal one");
      }
    });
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
    scope: z.union([z.literal('federal'), MoneyStateScopeSchema]),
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

/** A topic decision's entity: a committee, or a state donor `state:<ST>:<slug>` (12a 1.3). */
const TopicEntityKeySchema = z
  .string()
  .max(200)
  .refine((key) => {
    const kind = parseEntityKey(key)?.kind;
    return kind === 'fec' || kind === 'state';
  }, 'not an fec:<committee id> or state:<ST>:<slug> entity key');

const TopicDecisionSchema = z
  .strictObject({
    entity: TopicEntityKeySchema,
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
    if (
      decision.basis === 'connected_org_statement' &&
      parseEntityKey(decision.entity)?.kind === 'state'
    ) {
      // A state donor files no Form 1, so it has no connected organisation to quote.
      issue(ctx, ['basis'], 'a state donor has no connected_org_statement basis');
    }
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

// --- data/funding/form3l-thresholds.yaml (DATA-funding-form3l-thresholds) ---

const Form3lThresholdSchema = z.strictObject({
  year: z.int().min(2000).max(2100),
  threshold_cents: z.int().positive().max(Number.MAX_SAFE_INTEGER),
});

export const Form3lThresholdsFileSchema = z
  .array(Form3lThresholdSchema)
  .max(200)
  .superRefine(onePer((entry) => String(entry.year), 'one entry per year'));
export type Form3lThreshold = z.infer<typeof Form3lThresholdSchema>;
export type Form3lThresholdsFile = z.infer<typeof Form3lThresholdsFileSchema>;

/** The FEC's Form 3L reporting threshold for `year` in cents; null when the file has no entry. */
export function form3lThresholdFor(file: readonly Form3lThreshold[], year: number): number | null {
  return file.find((entry) => entry.year === year)?.threshold_cents ?? null;
}

// --- data/funding/lda-registrants.yaml (DATA-funding-lda-registrants) ---

/** A House Clerk registrant id: digits only (the `lda_registrant_ids` rule). */
const RegistrantIdSchema = z.string().regex(/^[0-9]{1,12}$/, 'not a registrant id of digits');

const LdaRegistrantEntrySchema = z
  .strictObject({
    entity: FecEntityKeySchema,
    registrant_ids: z.array(RegistrantIdSchema).min(1).max(20),
    decided_on: IsoDateSchema,
  })
  .superRefine((entry, ctx) => {
    const seen = new Set<string>();
    entry.registrant_ids.forEach((id, i) => {
      if (seen.has(id)) issue(ctx, ['registrant_ids', i], 'registrant ids are distinct');
      seen.add(id);
    });
  });

export const LdaRegistrantsFileSchema = z
  .array(LdaRegistrantEntrySchema)
  .max(20_000)
  .superRefine(onePer((entry) => entry.entity, 'one entry per entity'));
export type LdaRegistrantEntry = z.infer<typeof LdaRegistrantEntrySchema>;
export type LdaRegistrantsFile = z.infer<typeof LdaRegistrantsFileSchema>;

// --- data/funding/states/<ST>/donors.yaml (DATA-funding-state-donors) ---

const DONOR_TEXT_MAX = 300;

/**
 * A reviewed donor's category (D-946): a code of the donor scheme (T-donor_categories) of kind
 * industry or interest group; a status is never an organisation's. Whether the scheme publishes
 * the code is checked against the scheme file (`stateDonorCategoryProblems` of data-files.ts).
 */
const StateDonorCategorySchema = z
  .string()
  .regex(
    /^(naics-[0-9]{2,6}(-[0-9]{2})?|ig-[a-z]+(-[a-z]+)*)$/,
    'not an industry or interest group code',
  );

/** Upper case, marks dropped, `&` as AND, every other mark a space: how a quote is found in a name. */
function foldWords(text: string): string {
  return ` ${text
    .toUpperCase()
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/&/g, ' AND ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()} `;
}

const StateDonorSchema = z
  .strictObject({
    key: z
      .string()
      .max(200)
      .refine((key) => parseEntityKey(key)?.kind === 'state', 'not a state:<ST>:<slug> entity key'),
    name: z.string().min(1).max(DONOR_TEXT_MAX),
    spellings: z.array(z.string().min(1).max(DONOR_TEXT_MAX)).min(1).max(200),
    decided_on: IsoDateSchema,
    // A proposal in the draft, then the owner's review; absent: not classified.
    category: StateDonorCategorySchema.optional(),
    // The words of the reviewed name (or a filed spelling) that show the category.
    category_quote: z.string().trim().min(3).max(DONOR_TEXT_MAX).optional(),
  })
  .superRefine((donor, ctx) => {
    if ((donor.category === undefined) !== (donor.category_quote === undefined)) {
      issue(ctx, ['category'], 'category and category_quote come together');
      return;
    }
    if (donor.category_quote === undefined) return;
    const quote = foldWords(donor.category_quote);
    if (quote.trim() === '') {
      issue(ctx, ['category_quote'], 'a quote holds a word');
      return;
    }
    if (![donor.name, ...donor.spellings].some((text) => foldWords(text).includes(quote))) {
      issue(ctx, ['category_quote'], 'the quote is not words of the name or a spelling');
    }
  });

export const StateDonorsFileSchema = z
  .strictObject({
    // The folder's scope: a state code, or a local scope `<ST>-<LOCAL>`.
    state: MoneyStateScopeSchema,
    // Null while the table is a draft; PIPE-money-state refuses a state whose table has none.
    reviewed_on: IsoDateSchema.nullable(),
    donors: z.array(StateDonorSchema).max(20_000),
  })
  .superRefine((file, ctx) => {
    const keys = new Set<string>();
    const spellingOwner = new Map<string, number>();
    file.donors.forEach((donor, i) => {
      const parsed = parseEntityKey(donor.key);
      if (parsed?.kind === 'state' && parsed.state !== file.state) {
        issue(ctx, ['donors', i, 'key'], "the key's state is not the file's state");
      }
      if (keys.has(donor.key)) issue(ctx, ['donors', i, 'key'], 'one entry per key');
      keys.add(donor.key);
      // Only organisations: no address, post office box, phone or email (`looksPersonal`).
      if (looksPersonal(donor.name)) issue(ctx, ['donors', i, 'name'], 'looks personal');
      donor.spellings.forEach((spelling, s) => {
        if (looksPersonal(spelling)) {
          issue(ctx, ['donors', i, 'spellings', s], 'looks personal');
        }
        const folded = spelling.trim().toUpperCase();
        const owner = spellingOwner.get(folded);
        if (owner !== undefined && owner !== i) {
          issue(ctx, ['donors', i, 'spellings', s], 'a spelling is under one donor');
        }
        spellingOwner.set(folded, owner ?? i);
      });
    });
  });
export type StateDonorsFile = z.infer<typeof StateDonorsFileSchema>;

const STATES_DIR = 'states';
const STATE_DONORS_FILE = 'donors.yaml';

/** Every `data/funding/states/<ST>/donors.yaml` by state code; an absent folder is an empty map. */
function loadStateDonors(dataDir: string): ReadonlyMap<string, StateDonorsFile> {
  const folder = join(dataDir, 'funding', STATES_DIR);
  const out = new Map<string, StateDonorsFile>();
  if (!existsSync(folder)) {
    return out;
  }
  const states = readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .sort();
  collectProblems(states, (state) => {
    const path = join(folder, state, STATE_DONORS_FILE);
    const textValue = readIfPresentSync(path);
    if (textValue === null) {
      return;
    }
    const file = parseDataFile(textValue, path, StateDonorsFileSchema);
    if (file.state !== state) {
      throw new DataFileError([
        `${dataFileLabel(path)}: state: the file is not in its state's folder`,
      ]);
    }
    out.set(file.state, file);
  });
  return out;
}

const FORM3L_THRESHOLDS_FILE = 'form3l-thresholds.yaml';
const LDA_REGISTRANTS_FILE = 'lda-registrants.yaml';

/** One required file under `data/funding/`, read with the placeholder rule. */
function loadRequired<T>(dataDir: string, file: string, schema: z.ZodType<T>): T {
  const path = join(dataDir, 'funding', file);
  const textValue = readIfPresentSync(path);
  if (textValue === null) {
    throw new DataFileError([`${labelFor(dataDir, path)}: the file is missing`]);
  }
  return parseDataFile(textValue, path, schema);
}

// --- the files together ---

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
  /** `form3l-thresholds.yaml` (required). */
  readonly form3lThresholds: Form3lThresholdsFile;
  /** `lda-registrants.yaml` (required). */
  readonly ldaRegistrants: LdaRegistrantsFile;
  /** `states/<ST>/donors.yaml` by state code; empty when the folder is absent. */
  readonly stateDonors: ReadonlyMap<string, StateDonorsFile>;
};

type ExtraFundingFiles = Pick<
  FundingFiles,
  'identityTerms' | 'topics' | 'form3lThresholds' | 'ldaRegistrants' | 'stateDonors'
>;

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

/** The funding files under `<dataDir>/funding/`; one DataFileError lists every problem. */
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
  const optional: { -readonly [K in keyof ExtraFundingFiles]: ExtraFundingFiles[K] } = {
    identityTerms: null,
    topics: new Map(),
    form3lThresholds: [],
    ldaRegistrants: [],
    stateDonors: new Map(),
  };
  for (const load of [
    () => {
      optional.identityTerms = loadIdentityTerms(dataDir);
    },
    () => {
      optional.topics = loadTopics(dataDir);
    },
    () => {
      optional.form3lThresholds = loadRequired(
        dataDir,
        FORM3L_THRESHOLDS_FILE,
        Form3lThresholdsFileSchema,
      );
    },
    () => {
      optional.ldaRegistrants = loadRequired(
        dataDir,
        LDA_REGISTRANTS_FILE,
        LdaRegistrantsFileSchema,
      );
    },
    () => {
      optional.stateDonors = loadStateDonors(dataDir);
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
  return deepFreeze({ ...(out as Omit<FundingFiles, keyof ExtraFundingFiles>), ...optional });
}

/**
 * Reads and validates the funding files under `<repoRoot>/data/funding/`. Throws one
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
