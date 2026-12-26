import { z } from 'zod';
import {
  CAMPAIGN_FIGURES_REVISION,
  DONOR_CATEGORIES_REVISION,
  FieldMetaMapSchema,
  IsoDateSchema,
  IsoInstantSchema,
  LevelSchema,
  PartySchema,
  RefIdSchema,
  SPENDING_LINES_REVISION,
  STATE_LOBBYING_REVISION,
  SafeUrlSchema,
  SourceKeySchema,
  StateCodeSchema,
  WIN_BENCHMARKS_REVISION,
  text,
} from './common.ts';
import { DonorCategoryKindSchema } from './donor-category-kind.ts';
import {
  BLabelChangeSchema,
  BOverrideResolutionSchema,
  BRecordReportResolutionSchema,
  CentsSchema,
  CommitteeQuoteSchema,
  CycleSchema,
  EntityKeySchema,
  FecCandidateIdSchema,
  FecCommitteeIdSchema,
  FileNumbersSchema,
  GroupKeySchema,
  HostPatternSchema,
  IssueIdSchema,
  NonNegCentsSchema,
  OfficeKeySchema,
  PersonKeySchema,
  RubricVersionSchema,
  Sha256Schema,
  WindowYearSchema,
  hostMatchesPattern,
} from './kinds-common.ts';
import { looksLikePersonName, looksPersonal } from './personal-data.ts';
import { FEC_ORGANISATION_ENTITIES, SPENDING_BASES, SPENDING_PURPOSES } from '../funding/vocab.ts';
import type { SpendingPurpose } from '../funding/vocab.ts';

export { DonorCategoryKindSchema };

// Each row schema refines, after its fields, every check constraint of its table that reads only
// the row; the issue message is the constraint's name, so the writer fails before the loader does.

type Ctx = z.RefinementCtx;
function check(ctx: Ctx, ok: boolean, name: string): void {
  if (!ok) {
    ctx.addIssue({ code: 'custom', message: name });
  }
}
const isEvenCycle = (n: number) => n % 2 === 0;
const PositiveCentsSchema = z.int().min(1).max(Number.MAX_SAFE_INTEGER);
const inList = <T extends string>(value: T | null, list: readonly T[]) =>
  value !== null && list.includes(value);

const SLUG = '[a-z0-9]+(-[a-z0-9]+)*';
const ORG_KEY = new RegExp(`^org:${SLUG}$`);
/** The scope of a money row: `federal`, a state, or a local scope `<ST>-<LOCAL>`; a breakdown and a
 *  benchmark row may be local from CAMPAIGN_FIGURES_REVISION. */
const ScopeSchema = z.string().regex(/^(federal|[A-Z]{2}(-[A-Z0-9]{2,8})?)$/);

export const BEntityGroupSchema = z.strictObject({
  source_key: GroupKeySchema,
  name: text(300),
  reviewed_on: IsoDateSchema,
});

const DONOR_FIELD_META_KEYS = [
  'name_as_filed',
  'fec_committee_type',
  'fec_designation',
  'fec_org_type',
  'connected_org_name',
] as const;

export const BDonorEntitySchema = z
  .strictObject({
    source_key: EntityKeySchema,
    entity_type: z.enum(['fec_committee', 'organisation', 'state_donor']),
    scope: ScopeSchema,
    fec_committee_id: FecCommitteeIdSchema.nullable(),
    name_as_filed: text(300),
    display_name: text(300).nullable(),
    display_name_on: IsoDateSchema.nullable(),
    fec_committee_type: z
      .enum(['C', 'D', 'E', 'H', 'I', 'N', 'O', 'P', 'Q', 'S', 'U', 'V', 'W', 'X', 'Y', 'Z'])
      .nullable(),
    fec_designation: z.enum(['A', 'B', 'D', 'J', 'P', 'U']).nullable(),
    fec_org_type: z.enum(['C', 'L', 'M', 'T', 'V', 'W']).nullable(),
    connected_org_name: text(300).nullable(),
    connected_org_source: z.enum(['bulk_cm', 'form1', 'api']).nullable(),
    connected_org_relationship: z
      .enum([
        'connected_organization',
        'affiliated_committee',
        'joint_fundraising_representative',
        'leadership_pac_sponsor',
      ])
      .nullable(),
    is_lobbyist_registrant: z.boolean().nullable(),
    is_conduit: z.boolean().nullable(),
    conduit_basis: z
      .array(z.enum(['recipient_15e', 'conduit_24t_24i', 'bulk_earmark_text', 'line23_gap']))
      .min(1)
      .max(4)
      .nullable(),
    is_platform: z.boolean().nullable(),
    platform_basis: z.enum(['recipient_count', 'own_words']).nullable(),
    is_major: z.boolean().nullable(),
    major_channel: z.enum(['direct', 'independent', 'earmarked']).nullable(),
    major_cycle: CycleSchema.nullable(),
    major_amount_cents: NonNegCentsSchema.nullable(),
    group_key: GroupKeySchema.nullable(),
    lda_registrant_ids: z
      .array(z.string().regex(/^[0-9]{1,12}$/))
      .max(20)
      .nullable(),
    lda_registrant_name: text(300).nullable(), // set with lda_registrant_ids
    lda_issue_codes: z
      .array(z.string().regex(/^[A-Z]{3}$/))
      .max(80)
      .nullable(), // LD-2 issue codes
    reviewed_on: IsoDateSchema.nullable(),
    field_meta: FieldMetaMapSchema,
  })
  .superRefine((e, ctx) => {
    const federal = e.scope === 'federal';
    check(
      ctx,
      (e.entity_type === 'fec_committee' &&
        federal &&
        e.fec_committee_id !== null &&
        e.source_key === `fec:${e.fec_committee_id}`) ||
        (e.entity_type === 'organisation' &&
          federal &&
          e.fec_committee_id === null &&
          ORG_KEY.test(e.source_key)) ||
        (e.entity_type === 'state_donor' &&
          !federal &&
          e.fec_committee_id === null &&
          new RegExp(`^state:${e.scope}:${SLUG}$`).test(e.source_key)),
      'donor_entities_key_form_check',
    );
    check(
      ctx,
      e.entity_type === 'fec_committee'
        ? e.fec_committee_type !== null &&
            e.fec_designation !== null &&
            e.is_lobbyist_registrant === (e.fec_designation === 'B') &&
            e.is_conduit !== null &&
            e.is_platform !== null &&
            e.is_major !== null
        : e.fec_committee_type === null &&
            e.fec_designation === null &&
            e.fec_org_type === null &&
            e.is_lobbyist_registrant === null &&
            e.is_conduit === null &&
            e.is_platform === null &&
            e.is_major === null,
      'donor_entities_fec_fields_check',
    );
    check(
      ctx,
      (e.connected_org_name === null) === (e.connected_org_source === null),
      'donor_entities_connected_org_check',
    );
    check(
      ctx,
      (e.is_conduit === true) === (e.conduit_basis !== null),
      'donor_entities_conduit_check',
    );
    check(
      ctx,
      (e.is_platform === true) === (e.platform_basis !== null),
      'donor_entities_platform_check',
    );
    check(
      ctx,
      e.is_platform !== true || e.is_major === false,
      'donor_entities_platform_not_conduit_lobby_check',
    );
    check(
      ctx,
      e.is_major === true
        ? e.major_channel !== null && e.major_cycle !== null && e.major_amount_cents !== null
        : e.major_channel === null && e.major_cycle === null && e.major_amount_cents === null,
      'donor_entities_major_check',
    );
    check(
      ctx,
      e.is_major !== true ||
        (!inList(e.fec_committee_type, ['H', 'S', 'P', 'X', 'Y', 'Z']) &&
          !inList(e.fec_designation, ['P', 'A', 'D'])),
      'donor_entities_major_kind_check',
    );
    check(
      ctx,
      (e.display_name === null) === (e.display_name_on === null),
      'donor_entities_display_name_check',
    );
    check(
      ctx,
      (e.lda_registrant_ids === null &&
        e.lda_registrant_name === null &&
        e.lda_issue_codes === null) ||
        (e.lda_registrant_ids !== null && e.lda_registrant_name !== null),
      'donor_entities_lda_check',
    );
    for (const column of Object.keys(e.field_meta)) {
      if (!(DONOR_FIELD_META_KEYS as readonly string[]).includes(column)) {
        ctx.addIssue({
          code: 'custom',
          message: 'field_meta names a column that carries no proof',
          path: ['field_meta', column],
        });
      } else if (e[column as (typeof DONOR_FIELD_META_KEYS)[number]] === null) {
        ctx.addIssue({
          code: 'custom',
          message: 'field_meta has an entry for a null column',
          path: ['field_meta', column],
        });
      }
    }
  });

export const BDonorEntityNameSchema = z
  .strictObject({
    source_key: SourceKeySchema, // <entity key>|<spelling>
    entity_key: EntityKeySchema,
    spelling: text(300),
    source: z.enum(['fec_master', 'fec_form3l', 'state_filed']),
  })
  .refine(
    (n) => n.source_key === `${n.entity_key}|${n.spelling}`,
    'source_key must be <entity key>|<spelling>',
  );

export const BEntityLinkSchema = z
  .strictObject({
    source_key: SourceKeySchema,
    link_type: z.enum([
      'affiliated_transfer',
      'connected_org',
      'own_words',
      'funded_by',
      'transfer_to',
    ]),
    from_entity_key: EntityKeySchema,
    to_entity_key: EntityKeySchema.nullable(),
    to_committee_id: FecCommitteeIdSchema.nullable(),
    to_name: text(300).nullable(),
    cycle: CycleSchema.nullable(),
    amount_cents: NonNegCentsSchema.nullable(),
    share_bp: z.int().min(0).max(10000).nullable(),
    quote: CommitteeQuoteSchema.nullable(),
    quote_url: SafeUrlSchema.nullable(),
    quote_read_on: IsoDateSchema.nullable(),
    saved_copy_sha256: Sha256Schema.nullable(),
    source_url: SafeUrlSchema,
    reviewed_on: IsoDateSchema,
  })
  .superRefine((l, ctx) => {
    check(
      ctx,
      (l.to_entity_key !== null && l.to_committee_id === null && l.to_name === null) ||
        (l.link_type === 'transfer_to' &&
          l.to_entity_key === null &&
          l.to_committee_id !== null &&
          l.to_name !== null),
      'entity_links_to_check',
    );
    check(ctx, l.to_entity_key !== l.from_entity_key, 'entity_links_not_self_check');
    const noQuote =
      l.quote === null &&
      l.quote_url === null &&
      l.quote_read_on === null &&
      l.saved_copy_sha256 === null;
    let shape: boolean;
    switch (l.link_type) {
      case 'own_words':
        shape =
          l.quote !== null &&
          l.quote_url !== null &&
          l.quote_read_on !== null &&
          l.saved_copy_sha256 !== null &&
          l.amount_cents === null &&
          l.share_bp === null;
        break;
      case 'funded_by':
        shape = l.cycle !== null && l.amount_cents !== null && l.share_bp !== null && noQuote;
        break;
      case 'transfer_to':
        shape = l.cycle !== null && l.amount_cents !== null && l.share_bp === null && noQuote;
        break;
      case 'affiliated_transfer':
        shape = l.cycle !== null && l.share_bp === null && noQuote;
        break;
      case 'connected_org':
        shape = l.cycle === null && l.amount_cents === null && l.share_bp === null && noQuote;
        break;
    }
    check(ctx, shape, 'entity_links_shape_check');
    check(ctx, l.amount_cents === null || l.amount_cents > 0, 'entity_links_amount_cents_check');
  });

export const RuleMSchema = z.strictObject({
  direct_cents: NonNegCentsSchema,
  independent_cents: NonNegCentsSchema,
  earmarked_cents: NonNegCentsSchema,
  window: z.literal('current_or_previous_cycle'),
  kept_for: z.literal('cycle_and_next'),
  excluded: z.array(z.enum(['party', 'candidate', 'leadership_pac', 'platform'])).max(4),
});

/** The givers of a category breakdown (T-money_category_breakdowns). */
export const CategoryGiversSchema = z.enum(['individuals', 'committees']);
const BASIS_POINTS = z.int().min(0).max(10_000);

/**
 * money_scopes.category_split (D-946): per cycle and giver kind, the shares of the scope's base the
 * rules, the model, an owner review and a filed code classified, and the share not classified, in
 * basis points (L-rounding); scope-wide only, never per person.
 */
export const CategorySplitSchema = z
  .array(
    z.strictObject({
      cycle: WindowYearSchema,
      givers: CategoryGiversSchema,
      rule_bp: BASIS_POINTS,
      model_bp: BASIS_POINTS,
      review_bp: BASIS_POINTS,
      filed_code_bp: BASIS_POINTS,
      not_classified_bp: BASIS_POINTS,
    }),
  )
  .max(20)
  .refine(
    (entries) =>
      new Set(entries.map((e) => `${String(e.cycle)}|${e.givers}`)).size === entries.length,
    'one entry per cycle and giver kind',
  );
export type CategorySplit = z.infer<typeof CategorySplitSchema>;

export const BMoneyScopeSchema = z
  .strictObject({
    source_key: ScopeSchema,
    scope: ScopeSchema,
    topic_lines_live: z.boolean(),
    topics_matched_on: IsoDateSchema.nullable(),
    cycles: z.array(WindowYearSchema).min(1).max(10),
    current_cycle: WindowYearSchema,
    through: IsoDateSchema.nullable(),
    periods: z
      .array(
        z.strictObject({
          cycle: WindowYearSchema,
          summary_through: IsoDateSchema.nullable(),
          spending_through: IsoDateSchema.nullable(),
        }),
      )
      .min(1)
      .max(10), // one per entry of cycles, in cycles order
    window_rule: z.enum([
      'fec_period',
      'latest_campaign',
      'two_year_dated',
      'election_cycle_by_chamber',
    ]),
    rule_m: RuleMSchema.nullable(),
    official_hosts: z.array(HostPatternSchema).min(1).max(20).nullable(), // state scopes only
    totals_as_filed: z.boolean(), // D-415 row 5; false for federal
    state_site_url: SafeUrlSchema.nullable(), // D-415 row 5; null for federal, set for every state scope
    checked_at: IsoInstantSchema,
    // From DONOR_CATEGORIES_REVISION; absent in earlier bundles, which load it as null.
    category_split: CategorySplitSchema.nullable().optional(),
    // From GIFT_FIGURES_REVISION: the page of the law behind the scope's itemisation thresholds.
    itemisation_rule_url: SafeUrlSchema.nullable().optional(),
    // From CAMPAIGN_FIGURES_REVISION: the newest day the source itself changed one of the files read.
    source_changed_on: IsoDateSchema.nullable().optional(),
  })
  .refine(
    (s) => (s.category_split ?? []).every((entry) => s.cycles.includes(entry.cycle)),
    'category_split names only cycles of the scope',
  )
  .refine(
    (s) =>
      s.periods.length === s.cycles.length && s.periods.every((p, i) => p.cycle === s.cycles[i]),
    'periods must list every cycle, in cycles order',
  )
  .refine((s) => {
    const url = s.state_site_url;
    return (
      url === null ||
      (s.official_hosts ?? []).some((h) => hostMatchesPattern(h, new URL(url).hostname))
    );
  }, 'state_site_url must be on one of official_hosts')
  .superRefine((s, ctx) => {
    const federal = s.scope === 'federal';
    check(ctx, s.source_key === s.scope, 'money_scopes_key_check');
    check(
      ctx,
      federal
        ? s.window_rule === 'fec_period' && s.rule_m !== null && s.topics_matched_on === null
        : s.window_rule !== 'fec_period' && s.rule_m === null,
      'money_scopes_federal_check',
    );
    check(
      ctx,
      federal
        ? s.official_hosts === null && !s.totals_as_filed && s.state_site_url === null
        : s.official_hosts !== null && s.official_hosts.length >= 1 && s.state_site_url !== null,
      'money_scopes_state_fields_check',
    );
    check(
      ctx,
      federal || !s.topic_lines_live || s.topics_matched_on !== null,
      'money_scopes_state_topics_check',
    );
    check(ctx, s.cycles.includes(s.current_cycle), 'money_scopes_cycles_check');
    check(ctx, !federal || s.cycles.every(isEvenCycle), 'a federal cycle is even');
  });

// FEC instructs PACs to report a void on Form 3X, Schedule B, line 23 as a
// negative entry. A period, including either component, can net below zero.
// https://www.fec.gov/help-candidates-and-committees/filing-pac-reports/voided-contributions/
// Only per-filing checks are signed. Donor totals and receipts retain their own constraints.
export const RawFilingSchema = z
  .strictObject({
    file_number: z.int().min(1),
    form: z.enum(['F3X', 'F3XN', 'F3XA', 'F3XT']),
    coverage_from: IsoDateSchema,
    coverage_through: IsoDateSchema,
    amends: z.int().min(1).nullable(),
    line23_cents: CentsSchema,
    rows_cents: CentsSchema,
    rows: z.int().min(0),
    own_cents: CentsSchema,
    earmark_cents: CentsSchema,
  })
  .refine(
    (f) => f.own_cents + f.earmark_cents === f.rows_cents,
    'own plus earmark must equal rows',
  );

export const BMoneyFilerSchema = z
  .strictObject({
    source_key: SourceKeySchema, // <entity key>|<cycle>
    entity_key: EntityKeySchema,
    cycle: CycleSchema,
    line23_summary_cents: NonNegCentsSchema.nullable(),
    line23_summary_through: IsoDateSchema.nullable(),
    line23_itemised_cents: NonNegCentsSchema.nullable(),
    itemised_from: z.enum(['bulk', 'raw']).nullable(),
    itemised_through: IsoDateSchema.nullable(),
    line23_status: z.enum([
      'reconciled',
      'complete',
      'lagging',
      'over_itemised',
      'no_report',
      'not_yet_due',
      'unreconciled',
    ]),
    ie_summary_cents: NonNegCentsSchema.nullable(),
    ie_summary_through: IsoDateSchema.nullable(),
    ie_itemised_cents: NonNegCentsSchema.nullable(),
    ie_periodic_through: IsoDateSchema.nullable(),
    ie_notice_cents: NonNegCentsSchema.nullable(),
    ie_candidate_count: z.int().min(0).nullable(),
    spend_status: z
      .enum([
        'reconciled',
        'complete',
        'over_itemised',
        'no_report',
        'not_yet_due',
        'unreconciled',
        'held',
        'partial',
      ])
      .nullable(),
    refunds_reported_cents: NonNegCentsSchema.nullable(),
    receipts_cents: NonNegCentsSchema.nullable(),
    receipts_individuals_cents: NonNegCentsSchema.nullable(),
    receipts_orgs_cents: NonNegCentsSchema.nullable(),
    receipts_individual_contributors: z.int().min(5).nullable(),
    tolerance_bp: z.int().min(1).max(1000).nullable(),
    raw_filings: z.array(RawFilingSchema).max(200).nullable(),
    file_numbers: z.array(z.int().min(1)).max(2000),
    checked_at: IsoInstantSchema,
  })
  .superRefine((f, ctx) => {
    check(
      ctx,
      (['reconciled', 'unreconciled'].includes(f.line23_status) &&
        f.itemised_from === 'raw' &&
        f.raw_filings !== null) ||
        (['complete', 'lagging', 'over_itemised'].includes(f.line23_status) &&
          f.itemised_from === 'bulk') ||
        ['no_report', 'not_yet_due'].includes(f.line23_status),
      'money_filers_status_source_check',
    );
    check(
      ctx,
      (f.receipts_individuals_cents === null || f.receipts_individual_contributors !== null) &&
        (f.receipts_individual_contributors === null || f.receipts_individual_contributors >= 5),
      'money_filers_receipts_mix_check',
    );
    check(
      ctx,
      f.ie_notice_cents === null || f.ie_periodic_through !== null,
      'money_filers_notice_check',
    );
    const raw = f.raw_filings ?? [];
    check(
      ctx,
      raw.every((r, i) => i === 0 || (raw[i - 1]?.coverage_from ?? '') <= r.coverage_from),
      'raw_filings must be in coverage_from order',
    );
  });

export const BMoneyFilingSchema = z
  .strictObject({
    source_key: z.string().regex(/^[1-9][0-9]{0,7}$/), // the file number as a decimal string
    file_number: z.int().min(1).max(99_999_999),
    filer_committee_id: FecCommitteeIdSchema,
    form: z.string().regex(/^F\d[0-9A-Z]{0,4}$/),
    report_code: z
      .string()
      .regex(/^[0-9A-Z]{1,4}$/)
      .nullable(),
    report_name: text(80).nullable(),
    coverage_from: IsoDateSchema.nullable(),
    coverage_through: IsoDateSchema.nullable(),
    amends: z.int().min(1).max(99_999_999).nullable(),
    checked_at: IsoInstantSchema,
  })
  .refine((f) => f.source_key === String(f.file_number), 'source_key must be the file number')
  .superRefine((f, ctx) => {
    check(
      ctx,
      (f.report_code === null) === (f.report_name === null),
      'money_filings_report_name_check',
    );
    check(
      ctx,
      f.coverage_from === null ||
        f.coverage_through === null ||
        f.coverage_from <= f.coverage_through,
      'money_filings_coverage_check',
    );
    check(
      ctx,
      f.amends === null || (f.amends > 0 && f.amends !== f.file_number),
      'money_filings_amends_check',
    );
  });

const REVIEWED_METHODS = [
  'candidate_master_match',
  'linked_committee_match',
  'state_rule',
  'admin',
];

export const BFinanceFilerLinkSchema = z
  .strictObject({
    source_key: SourceKeySchema, // <person key>|<filer id>|<cycle>
    person_key: PersonKeySchema,
    scope: ScopeSchema,
    cycle: WindowYearSchema,
    filer_kind: z.enum(['fec_candidate', 'fec_committee', 'state_filer']),
    fec_candidate_id: FecCandidateIdSchema.nullable(),
    fec_committee_id: FecCommitteeIdSchema.nullable(),
    state_filer_id: z
      .string()
      .regex(/^[A-Za-z0-9._:-]{1,64}$/)
      .nullable(),
    committee_name: text(300).nullable(),
    fec_committee_type: z
      .enum(['C', 'D', 'E', 'H', 'I', 'N', 'O', 'P', 'Q', 'S', 'U', 'V', 'W'])
      .nullable(), // never X, Y, Z
    fec_designation: z.enum(['P', 'A', 'D', 'J']).nullable(), // never U
    link_kind: z.enum(['campaign', 'leadership_pac', 'jfc']).nullable(),
    campaign_group: z
      .string()
      .regex(/^(house|senate_\d{4}|senate_later)$/)
      .nullable(),
    method: z.enum([
      'congress_legislators',
      'candidate_master_match',
      'linked_committee_match',
      'state_rule',
      'name_match',
      'auto_link',
      'admin',
    ]), // name_match: Louisiana only; auto_link: a state filer of any state or local scope
    reviewed_on: IsoDateSchema.nullable(),
    checked_at: IsoInstantSchema,
  })
  .superRefine((l, ctx) => {
    const federal = l.scope === 'federal';
    check(ctx, !federal || isEvenCycle(l.cycle), 'finance_filer_links_cycle_check');
    let shape: boolean;
    switch (l.filer_kind) {
      case 'fec_candidate':
        shape =
          federal &&
          l.fec_candidate_id !== null &&
          l.fec_committee_id === null &&
          l.state_filer_id === null &&
          l.committee_name === null &&
          l.fec_committee_type === null &&
          l.fec_designation === null &&
          l.link_kind === null &&
          l.campaign_group === null;
        break;
      case 'fec_committee':
        shape =
          federal &&
          l.fec_candidate_id !== null &&
          l.fec_committee_id !== null &&
          l.state_filer_id === null &&
          l.committee_name !== null &&
          l.fec_committee_type !== null &&
          l.fec_designation !== null &&
          l.link_kind !== null;
        break;
      case 'state_filer':
        shape =
          !federal &&
          l.fec_candidate_id === null &&
          l.fec_committee_id === null &&
          l.state_filer_id !== null &&
          l.committee_name !== null &&
          l.fec_committee_type === null &&
          l.fec_designation === null &&
          l.link_kind === 'campaign' &&
          l.campaign_group === null;
        break;
    }
    check(ctx, shape, 'finance_filer_links_shape_check');
    check(
      ctx,
      l.link_kind === null ||
        (l.link_kind === 'campaign' &&
          (inList(l.fec_designation, ['P', 'A']) || l.filer_kind === 'state_filer')) ||
        (l.link_kind === 'leadership_pac' && l.fec_designation === 'D') ||
        (l.link_kind === 'jfc' && l.fec_designation === 'J'),
      'finance_filer_links_link_kind_check',
    );
    check(
      ctx,
      l.campaign_group === null || (l.link_kind === 'campaign' && l.filer_kind === 'fec_committee'),
      'finance_filer_links_campaign_group_check',
    );
    check(
      ctx,
      l.method !== 'name_match' || (l.filer_kind === 'state_filer' && l.scope === 'LA'),
      'finance_filer_links_name_match_check',
    );
    check(
      ctx,
      !REVIEWED_METHODS.includes(l.method) || l.reviewed_on !== null,
      'finance_filer_links_reviewed_check',
    );
    check(
      ctx,
      l.method !== 'auto_link' ||
        (l.filer_kind === 'state_filer' && !federal && l.reviewed_on === null),
      'finance_filer_links_auto_link_check',
    );
  });

const Channel = z.enum([
  'direct',
  'earmarked_through',
  'ie_support',
  'ie_oppose',
  'comm_cost_support',
  'comm_cost_oppose',
  'ec',
  'via_jfc',
  'jfc_transfer',
  'bundled_3l',
  'state_direct',
  'state_ie',
]);
type ChannelValue = z.infer<typeof Channel>;
const CONTRIBUTION_CHANNELS: readonly ChannelValue[] = [
  'direct',
  'earmarked_through',
  'via_jfc',
  'jfc_transfer',
  'bundled_3l',
];
const SPENDING_CHANNELS: readonly ChannelValue[] = [
  'ie_support',
  'ie_oppose',
  'comm_cost_support',
  'comm_cost_oppose',
  'ec',
];
const MAX_SINGLE_CENTS = 5_000_000_000; // money_receipts_max_single_check

export const BMoneyReceiptSchema = z
  .strictObject({
    source_key: SourceKeySchema,
    scope: ScopeSchema,
    cycle: WindowYearSchema,
    channel: Channel,
    election: z.enum(['primary', 'general', 'runoff', 'special', 'convention', 'other']).nullable(),
    election_year: z.int().min(1976).max(2100).nullable(), // spending channels and state_ie only
    position: z.enum(['support', 'oppose']).nullable(),
    entity_key: EntityKeySchema,
    committee_id: FecCommitteeIdSchema.nullable(),
    recipient_committee_id: FecCommitteeIdSchema.nullable(),
    candidate_id: FecCandidateIdSchema.nullable(),
    state_filer_id: z
      .string()
      .regex(/^[A-Za-z0-9._:-]{1,64}$/)
      .nullable(),
    recipient_kind: z.enum(['campaign', 'leadership_pac', 'jfc']).nullable(),
    via_committee_id: FecCommitteeIdSchema.nullable(),
    via_committee_name: text(300).nullable(),
    jfc_own_cents: NonNegCentsSchema.nullable(),
    amount_net_cents: CentsSchema.nullable(),
    gross_cents: NonNegCentsSchema.nullable(),
    voids_cents: NonNegCentsSchema.nullable(),
    refunds_cents: NonNegCentsSchema.nullable(),
    refund_source: z.enum(['giver_line16', 'recipient_22z']).nullable(),
    voids_unloaded_cents: NonNegCentsSchema.nullable(),
    count: z.int().min(0).nullable(),
    count_kind: z.enum(['contributions', 'none']),
    small_group: z.boolean(),
    built_from: z.enum([
      'raw_filing',
      'bulk_pas2',
      'bulk_oth',
      'ie_file',
      'comm_cost_file',
      'ec_file',
      'raw_form3l',
      'state_file',
    ]),
    earmark_text: z.boolean(),
    notice_cents: NonNegCentsSchema.nullable(),
    notices_from: IsoDateSchema.nullable(),
    max_single_cents: NonNegCentsSchema.nullable(),
    matched_by_name: z.boolean(), // D-415 row 5: true on Louisiana rows only
    through: IsoDateSchema,
    source_files: FileNumbersSchema.nullable(),
    source_url: SafeUrlSchema,
    filer_status: z.enum([
      'reconciled',
      'complete',
      'lagging',
      'over_itemised',
      'no_report',
      'not_yet_due',
      'partial',
    ]),
    checked_at: IsoInstantSchema,
  })
  .superRefine((r, ctx) => {
    const federal = r.scope === 'federal';
    check(ctx, !federal || isEvenCycle(r.cycle), 'money_receipts_cycle_check');
    let shape: boolean;
    if (CONTRIBUTION_CHANNELS.includes(r.channel)) {
      shape =
        federal &&
        r.committee_id !== null &&
        r.recipient_committee_id !== null &&
        r.recipient_kind !== null &&
        r.candidate_id === null &&
        r.state_filer_id === null &&
        r.election === null &&
        r.position === null;
    } else if (SPENDING_CHANNELS.includes(r.channel)) {
      shape =
        federal &&
        r.committee_id !== null &&
        r.candidate_id !== null &&
        r.recipient_committee_id === null &&
        r.recipient_kind === null &&
        r.state_filer_id === null &&
        r.election !== null &&
        r.position === null;
    } else if (r.channel === 'state_direct') {
      shape =
        !federal &&
        r.committee_id === null &&
        r.state_filer_id !== null &&
        r.recipient_kind === 'campaign' &&
        r.recipient_committee_id === null &&
        r.candidate_id === null &&
        r.election === null &&
        r.position === null;
    } else {
      shape =
        !federal &&
        r.committee_id === null &&
        r.state_filer_id !== null &&
        r.recipient_kind === null &&
        r.recipient_committee_id === null &&
        r.candidate_id === null &&
        r.position !== null;
    }
    check(ctx, shape, 'money_receipts_channel_shape_check');
    check(
      ctx,
      r.channel !== 'jfc_transfer' || r.recipient_kind === 'campaign',
      'money_receipts_jfc_transfer_check',
    );
    check(
      ctx,
      r.channel === 'via_jfc'
        ? r.via_committee_id !== null &&
            r.via_committee_name !== null &&
            r.jfc_own_cents !== null &&
            r.jfc_own_cents > 0
        : r.via_committee_id === null && r.via_committee_name === null && r.jfc_own_cents === null,
      'money_receipts_via_check',
    );
    check(
      ctx,
      (r.count !== null) === (r.count_kind === 'contributions') &&
        (r.count === null || r.count >= 0),
      'money_receipts_count_check',
    );
    check(
      ctx,
      r.small_group
        ? r.channel === 'earmarked_through' &&
            r.amount_net_cents === null &&
            r.gross_cents === null &&
            r.voids_cents === null &&
            r.refunds_cents === null &&
            r.refund_source === null &&
            r.voids_unloaded_cents === null &&
            r.count === null &&
            r.count_kind === 'none' &&
            r.source_files === null
        : r.amount_net_cents !== null &&
            r.gross_cents !== null &&
            r.voids_cents !== null &&
            r.refunds_cents !== null &&
            (r.channel === 'state_direct' || r.channel === 'state_ie'
              ? r.source_files === null
              : r.source_files !== null && r.source_files.length > 0),
      'money_receipts_small_group_check',
    );
    check(
      ctx,
      r.channel !== 'earmarked_through' || r.count === null || r.count >= 5,
      'money_receipts_individuals_count_check',
    );
    check(
      ctx,
      r.small_group ||
        r.amount_net_cents === null ||
        r.gross_cents === null ||
        r.voids_cents === null ||
        r.refunds_cents === null ||
        r.amount_net_cents === r.gross_cents - r.voids_cents - r.refunds_cents,
      'money_receipts_net_check',
    );
    check(
      ctx,
      r.refund_source !== null
        ? r.refunds_cents !== null && r.refunds_cents > 0
        : (r.refunds_cents ?? 0) === 0,
      'money_receipts_refund_source_check',
    );
    const b = r.built_from;
    const t = r.earmark_text;
    let sourceRules: boolean;
    switch (r.channel) {
      case 'earmarked_through':
        sourceRules = b === 'raw_filing' && t;
        break;
      case 'direct':
      case 'via_jfc':
        sourceRules = ['raw_filing', 'bulk_pas2', 'bulk_oth'].includes(b) && !t;
        break;
      case 'jfc_transfer':
        sourceRules = b === 'bulk_oth' && !t;
        break;
      case 'ie_support':
      case 'ie_oppose':
        sourceRules = ['bulk_pas2', 'ie_file', 'raw_filing'].includes(b) && !t;
        break;
      case 'comm_cost_support':
      case 'comm_cost_oppose':
        sourceRules = ['comm_cost_file', 'bulk_pas2'].includes(b) && !t;
        break;
      case 'ec':
        sourceRules = b === 'ec_file' && !t;
        break;
      case 'bundled_3l':
        sourceRules = b === 'raw_form3l' && !t;
        break;
      case 'state_direct':
      case 'state_ie':
        sourceRules = b === 'state_file' && !t;
        break;
    }
    check(ctx, sourceRules, 'money_receipts_source_rules_check');
    check(
      ctx,
      (r.notice_cents === null) === (r.notices_from === null) &&
        (r.notice_cents === null || r.channel === 'ie_support' || r.channel === 'ie_oppose'),
      'money_receipts_notice_check',
    );
    check(
      ctx,
      r.max_single_cents === null || r.max_single_cents <= MAX_SINGLE_CENTS,
      'money_receipts_max_single_check',
    );
    check(
      ctx,
      (SPENDING_CHANNELS.includes(r.channel) || r.channel === 'state_ie') ===
        (r.election_year !== null),
      'money_receipts_election_year_check',
    );
    check(
      ctx,
      !r.matched_by_name ||
        (r.scope === 'LA' && (r.channel === 'state_direct' || r.channel === 'state_ie')),
      'money_receipts_matched_by_name_check',
    );
  });

export const LinkedCommitteeSchema = z.union([
  z.strictObject({
    committee_id: FecCommitteeIdSchema,
    designation: z.enum(['P', 'A', 'D', 'J']),
    link_kind: z.enum(['campaign', 'leadership_pac', 'jfc']),
  }),
  z.strictObject({
    filer_id: z.string().regex(/^[A-Za-z0-9._:-]{1,64}$/),
    link_kind: z.literal('campaign'),
  }),
]);
const FEC_KINDS = [
  'party',
  'pac_corporation',
  'pac_labor',
  'pac_membership',
  'pac_trade',
  'pac_cooperative',
  'pac_corporation_without_stock',
  'pac_other',
  'leadership_pac',
  'candidate_committee',
  'other_committee',
] as const;
export const TypeBreakdownSchema = z
  .array(z.strictObject({ fec_kind: z.enum(FEC_KINDS), cents: NonNegCentsSchema }))
  .max(11);
export const PlatformTotalsSchema = z
  .array(
    z.strictObject({
      entity_key: EntityKeySchema, // fec:<committee id> of a payment platform (money_gate_09)
      amount_cents: z.int().min(1).max(Number.MAX_SAFE_INTEGER),
      contribution_count: z.int().min(5), // stored only from five (money_gate_07)
    }),
  )
  .max(20)
  .refine(
    (a) => a.every((e, i) => i === 0 || (a[i - 1]?.entity_key ?? '') < e.entity_key),
    'one entry per platform, in FEC committee id order',
  );

/** The least number of different donors a gift figure of a person cycle rests on (D-1117). */
export const GIFT_DONOR_FLOOR = 5;

/** The least number of named gifts the place shares of a person cycle rest on. */
export const PLACE_GIFT_FLOOR = 100;
/**
 * The least number of different donors behind every part of the place shares that holds money, the
 * givers with no state on file being a part too (INV-75).
 */
export const PLACE_DONOR_FLOOR = 5;

/** Why no campaign report is on file for a person in a period (D-1110). */
export const NO_REPORT_REASONS = [
  'office_exempt',
  'declared_under',
  'none_listed',
  'none_on_file',
] as const;
export type NoReportReason = (typeof NO_REPORT_REASONS)[number];
/** The reasons that rest on an amount, so no_report_threshold_cents is set. */
const THRESHOLD_REASONS: readonly NoReportReason[] = ['declared_under', 'none_on_file'];

/**
 * Whether what is left of the gift figures without the place shares, the gifts of givers with no state
 * on file, can rest on the number of people place_min_donors states: every giver gave at least one gift.
 * Without the gift figures it cannot be told, so it does not fit.
 */
function placeRestFits(p: {
  gift_donor_count?: number | null | undefined;
  gift_count?: number | null | undefined;
  gift_cents?: number | null | undefined;
  place_gift_count?: number | null | undefined;
  place_base_cents?: number | null | undefined;
  place_min_donors?: number | null | undefined;
}): boolean {
  const donors = p.place_min_donors ?? 0;
  const gifts = (p.gift_count ?? 0) - (p.place_gift_count ?? 0);
  const cents = (p.gift_cents ?? 0) - (p.place_base_cents ?? 0);
  return (
    donors <= (p.gift_donor_count ?? 0) &&
    (gifts === 0 ? cents === 0 : gifts >= donors && cents > 0)
  );
}

export const BMoneyPersonCycleSchema = z
  .strictObject({
    source_key: SourceKeySchema, // <person key>|<scope>|<cycle>
    person_key: PersonKeySchema,
    scope: ScopeSchema,
    cycle: WindowYearSchema,
    office_key: OfficeKeySchema.nullable(),
    election_key: SourceKeySchema.nullable(), // <office slug>|<YYYY-MM-DD>|<kind>|<party key or empty>
    role: z.enum(['officeholder', 'candidate', 'both']),
    seat_class: z.int().min(1).max(3).nullable(),
    seat_up_in_cycle: z.boolean().nullable(),
    next_election_year: z.int().min(2000).max(2100).nullable(),
    window_first_cycle: WindowYearSchema,
    window_from: IsoDateSchema.nullable(),
    window_to: IsoDateSchema.nullable(),
    linked_committees: z.array(LinkedCommitteeSchema).max(50),
    candidate_ids: z.array(FecCandidateIdSchema).max(10),
    candidate_ids_checked: z.boolean(),
    campaign_report_filed: z.boolean(),
    elections_in_cycle: z.int().min(1).max(4).nullable(), // the campaign's elections in the period; null when not known
    total_receipts_cents: NonNegCentsSchema.nullable(),
    committee_money_cents: CentsSchema.nullable(),
    type_breakdown: TypeBreakdownSchema.nullable(),
    lobbyist_pac_cents: NonNegCentsSchema.nullable(),
    individual_itemised_cents: NonNegCentsSchema.nullable(),
    individual_unitemised_cents: NonNegCentsSchema.nullable(),
    // From WIN_BENCHMARKS_REVISION (D-943): the candidate's own contributions and loans from the
    // campaign's own summary; null for a state scope; absent in earlier bundles, which load it as null.
    candidate_contributions_cents: NonNegCentsSchema.nullable().optional(),
    candidate_loans_cents: NonNegCentsSchema.nullable().optional(),
    form3l_lobbyist_count: z.int().min(5).nullable(),
    form3l_lobbyist_cents: NonNegCentsSchema.nullable(),
    platform_totals: PlatformTotalsSchema, // [] for a state scope
    // From TOTALS_CHECK_REVISION (D-944): the agency's own summary figure for the window and whether
    // the itemised receipts agree with it; null on every federal row, and in an earlier bundle.
    second_source_cents: z.int().nullable().default(null),
    second_source_url: SafeUrlSchema.nullable().default(null),
    totals_agreement: z.enum(['agrees', 'conflict', 'no_second_source']).nullable().default(null),
    // From GIFT_FIGURES_REVISION (D-1117), each absent in an earlier bundle, which loads it as null.
    // The itemised gifts counted from individuals: about how many people, how many gifts, their sum,
    // their median and the last day they cover. Set together, from GIFT_DONOR_FLOOR donors.
    gift_donor_count: z.int().min(GIFT_DONOR_FLOOR).nullable().optional(),
    gift_count: z.int().min(GIFT_DONOR_FLOOR).nullable().optional(),
    gift_cents: PositiveCentsSchema.nullable().optional(),
    gift_median_cents: PositiveCentsSchema.nullable().optional(),
    gift_through: IsoDateSchema.nullable().optional(),
    // Money from donors who gave $200 or less in total; a state or local scope only.
    small_donor_cents: NonNegCentsSchema.nullable().optional(),
    // The amount above which the law asks for a donor's name; money_scopes.itemisation_rule_url cites it.
    itemisation_threshold_cents: NonNegCentsSchema.nullable().optional(),
    // Set exactly when coverage is `no_report` (D-1110).
    no_report_reason: z.enum(NO_REPORT_REASONS).nullable().optional(),
    no_report_threshold_cents: PositiveCentsSchema.nullable().optional(),
    no_report_url: SafeUrlSchema.nullable().optional(),
    // From CAMPAIGN_FIGURES_REVISION, each absent in an earlier bundle, which loads it as null. A null
    // is not given by the source; a filed zero is 0. total_spent_cents is the period's spending less the
    // money moved to the campaign's own other committees, so it is not the sum of the spent_cents of
    // B-money_reports. Cash is as filed, so it may be below zero, and stands with its day.
    total_spent_cents: NonNegCentsSchema.nullable().optional(),
    candidate_loans_repaid_cents: NonNegCentsSchema.nullable().optional(),
    cash_on_hand_cents: CentsSchema.nullable().optional(),
    debts_cents: NonNegCentsSchema.nullable().optional(),
    balances_as_of: IsoDateSchema.nullable().optional(),
    covered_from: IsoDateSchema.nullable().optional(), // the first day the figures cover; `through` is the last
    // The named gifts whose giver's state is filed: all of them, those from the campaign's own state and,
    // of those, the ones from its own district and the ones whose district cannot be told (both null
    // where the district is not looked at). Set together, from PLACE_GIFT_FLOOR gifts, and only beside
    // the gift figures, of which they are a part: what is left of those is from givers with no state on
    // file, one more part that place_min_donors counts.
    place_base_cents: PositiveCentsSchema.nullable().optional(),
    home_state_cents: NonNegCentsSchema.nullable().optional(),
    home_district_cents: NonNegCentsSchema.nullable().optional(),
    district_unsure_cents: NonNegCentsSchema.nullable().optional(),
    place_gift_count: z.int().min(PLACE_GIFT_FLOOR).nullable().optional(),
    place_min_donors: z.int().min(PLACE_DONOR_FLOOR).nullable().optional(), // fewest donors in a part that holds money
    coverage: z.enum([
      'covered',
      'no_committee_link',
      'no_registration',
      'race_pending',
      'window_gap',
      'not_covered',
      'no_data_source',
      'no_report', // from GIFT_FIGURES_REVISION
    ]),
    through: IsoDateSchema.nullable(),
    checked_at: IsoInstantSchema,
  })
  .refine(
    (p) => p.scope === 'federal' || p.platform_totals.length === 0,
    'a state scope has no platform totals',
  )
  .superRefine((p, ctx) => {
    const federal = p.scope === 'federal';
    check(
      ctx,
      (!federal || isEvenCycle(p.cycle)) && p.window_first_cycle <= p.cycle,
      'money_person_cycles_cycle_check',
    );
    check(
      ctx,
      (p.seat_class === null && p.seat_up_in_cycle === null) ||
        (p.seat_class !== null && p.seat_up_in_cycle !== null && p.next_election_year !== null),
      'money_person_cycles_seat_check',
    );
    check(
      ctx,
      federal
        ? p.window_from === null && p.window_to === null
        : p.window_from !== null && p.window_to !== null && p.window_from <= p.window_to,
      'money_person_cycles_window_check',
    );
    check(
      ctx,
      (p.form3l_lobbyist_count === null && p.form3l_lobbyist_cents === null) ||
        (p.form3l_lobbyist_count !== null &&
          p.form3l_lobbyist_count >= 5 &&
          p.form3l_lobbyist_cents !== null),
      'money_person_cycles_form3l_check',
    );
    check(ctx, federal || p.candidate_ids.length === 0, 'money_person_cycles_candidate_ids_check');
    check(
      ctx,
      (p.totals_agreement === null &&
        p.second_source_cents === null &&
        p.second_source_url === null) ||
        (!federal &&
          p.totals_agreement === 'no_second_source' &&
          p.second_source_cents === null &&
          p.second_source_url === null) ||
        (!federal &&
          (p.totals_agreement === 'agrees' || p.totals_agreement === 'conflict') &&
          p.second_source_cents !== null &&
          p.second_source_url !== null &&
          p.second_source_url.startsWith('https://')),
      'money_person_cycles_agreement_check',
    );
    check(
      ctx,
      federal ||
        ((p.candidate_contributions_cents ?? null) === null &&
          (p.candidate_loans_cents ?? null) === null),
      'a state scope has no candidate contributions or loans',
    );
    const gifts = [
      p.gift_donor_count ?? null,
      p.gift_count ?? null,
      p.gift_cents ?? null,
      p.gift_median_cents ?? null,
      p.gift_through ?? null,
    ];
    check(
      ctx,
      gifts.every((figure) => figure === null) ||
        (gifts.every((figure) => figure !== null) &&
          (p.gift_count ?? 0) >= (p.gift_donor_count ?? 0)),
      'money_person_cycles_gifts_check',
    );
    // At least three of five gifts are the median or more.
    check(
      ctx,
      3 * (p.gift_median_cents ?? 0) <= (p.gift_cents ?? 0),
      'the median gift does not fit the sum of the gifts',
    );
    check(
      ctx,
      !federal || (p.small_donor_cents ?? null) === null,
      'money_person_cycles_small_donor_check',
    );
    check(
      ctx,
      ((p.balances_as_of ?? null) === null) ===
        ((p.cash_on_hand_cents ?? null) === null && (p.debts_cents ?? null) === null),
      'money_person_cycles_balances_check',
    );
    check(
      ctx,
      (p.covered_from ?? null) === null ||
        p.through === null ||
        (p.covered_from ?? '') <= p.through,
      'covered_from must not be after through',
    );
    const place = [
      p.place_base_cents ?? null,
      p.home_state_cents ?? null,
      p.place_gift_count ?? null,
      p.place_min_donors ?? null,
    ];
    const district = p.home_district_cents ?? null;
    const unsure = p.district_unsure_cents ?? null;
    check(
      ctx,
      place.every((figure) => figure === null)
        ? district === null && unsure === null
        : place.every((figure) => figure !== null) &&
            (p.place_gift_count ?? 0) >= (p.place_min_donors ?? 0) &&
            (p.home_state_cents ?? 0) <= (p.place_base_cents ?? 0) &&
            (district === null) === (unsure === null) &&
            (district ?? 0) + (unsure ?? 0) <= (p.home_state_cents ?? 0),
      'money_person_cycles_place_check',
    );
    check(
      ctx,
      place.some((figure) => figure === null) || placeRestFits(p),
      'the gifts with no state on file must be none, or from no fewer people than place_min_donors',
    );
    const reason = p.no_report_reason ?? null;
    const threshold = p.no_report_threshold_cents ?? null;
    const lawUrl = p.no_report_url ?? null;
    check(
      ctx,
      p.coverage === 'no_report'
        ? reason !== null &&
            lawUrl !== null &&
            (threshold !== null || !THRESHOLD_REASONS.includes(reason))
        : reason === null && threshold === null && lawUrl === null,
      'money_person_cycles_no_report_check',
    );
    check(
      ctx,
      p.linked_committees.every((c) => 'committee_id' in c === federal),
      'linked_committees must be the committee form for federal and the filer form otherwise',
    );
    const order = (p.type_breakdown ?? []).map((e) => FEC_KINDS.indexOf(e.fec_kind));
    check(
      ctx,
      order.every((n, i) => i === 0 || (order[i - 1] ?? -1) < n),
      'type_breakdown must follow the fec_kind order, each kind once',
    );
  });

/** The least number of winners a win benchmark's median rests on (D-943, money_win_benchmarks_median_check). */
export const WIN_BENCHMARK_SAMPLE_FLOOR = 5;

/** The source key of a win benchmark: `<scope>|<office_type_id>|<state or US>|<newest cycle>` (T-money_win_benchmarks). */
export function winBenchmarkKey(p: {
  scope: string;
  officeTypeId: string;
  state: string | null;
  newestCycle: number;
}): string {
  return `${p.scope}|${p.officeTypeId}|${p.state ?? 'US'}|${String(p.newestCycle)}`;
}

/**
 * The median of the winners' totals in cents, or null under WIN_BENCHMARK_SAMPLE_FLOOR: the
 * arithmetic of medianCents (12c 4.15, L-money-median), the mean of the two middle values rounded
 * half up, with the benchmark's own floor in place of the campaigns' floor of ten.
 */
export function winBenchmarkMedianCents(amounts: readonly number[]): number | null {
  for (const amount of amounts) {
    if (!Number.isSafeInteger(amount) || amount < 0) {
      throw new RangeError(`not a non-negative whole number of cents: ${String(amount)}`);
    }
  }
  if (amounts.length < WIN_BENCHMARK_SAMPLE_FLOOR) {
    return null;
  }
  const sorted = [...amounts].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] ?? 0;
  if (sorted.length % 2 === 1) {
    return upper;
  }
  const lower = sorted[middle - 1] ?? 0;
  return Math.floor((lower + upper + 1) / 2);
}

/**
 * B-money_win_benchmarks (T-money_win_benchmarks, D-943): what winners of an office type usually
 * raise, per state or nationally. `winner_person_cycles` names the person cycles of the bundle
 * whose totals the medians rest on, so money_gate_17 recomputes them; it is not stored.
 */
export const BMoneyWinBenchmarkSchema = z
  .strictObject({
    source_key: SourceKeySchema, // <scope>|<office_type_id>|<state or US>|<newest cycle>
    scope: ScopeSchema,
    office_type_id: RefIdSchema,
    state: StateCodeSchema.nullable(), // null for a national group
    level: LevelSchema,
    cycles: z.array(WindowYearSchema).min(1).max(2), // newest first; even for `federal`
    sample: z.int().min(0),
    median_receipts_cents: NonNegCentsSchema.nullable(),
    // From CAMPAIGN_FIGURES_REVISION, each absent in an earlier bundle, which loads it as null: how many
    // of the winners named have a spending total, and its median.
    spent_sample: z.int().min(0).nullable().optional(),
    median_spent_cents: NonNegCentsSchema.nullable().optional(),
    group_level: z.enum(['state', 'national']),
    winner_person_cycles: z.array(SourceKeySchema).max(5000),
    checked_at: IsoInstantSchema,
  })
  .superRefine((b, ctx) => {
    const newest = b.cycles[0] ?? 0;
    check(
      ctx,
      b.source_key ===
        winBenchmarkKey({
          scope: b.scope,
          officeTypeId: b.office_type_id,
          state: b.state,
          newestCycle: newest,
        }),
      'source_key must be winBenchmarkKey of the row',
    );
    check(
      ctx,
      (b.group_level === 'national') === (b.state === null),
      'money_win_benchmarks_group_check',
    );
    check(
      ctx,
      (b.median_receipts_cents === null) === b.sample < WIN_BENCHMARK_SAMPLE_FLOOR,
      'money_win_benchmarks_median_check',
    );
    const spentSample = b.spent_sample ?? null;
    check(
      ctx,
      (spentSample ?? 0) <= b.sample &&
        ((b.median_spent_cents ?? null) === null) ===
          (spentSample ?? 0) < WIN_BENCHMARK_SAMPLE_FLOOR,
      'money_win_benchmarks_spent_check',
    );
    check(ctx, b.scope !== 'federal' || b.cycles.every(isEvenCycle), 'a federal cycle is even');
    check(
      ctx,
      b.cycles.every((cycle, i) => i === 0 || cycle < (b.cycles[i - 1] ?? 0)),
      'cycles must be newest first, each once',
    );
    check(
      ctx,
      b.winner_person_cycles.length === b.sample &&
        b.winner_person_cycles.every(
          (key, i) => i === 0 || (b.winner_person_cycles[i - 1] ?? '') < key,
        ),
      'winner_person_cycles must hold sample keys in byte order, each once',
    );
  });
export type BMoneyWinBenchmark = z.infer<typeof BMoneyWinBenchmarkSchema>;

/** A spending line's scope: `federal`, a state, or a state's local scope (the wide pattern). */
const SpendingScopeSchema = z.string().regex(/^(federal|[A-Z]{2}(-[A-Z0-9]{2,8})?)$/);
const StateFilerIdSchema = z.string().regex(/^[A-Za-z0-9._:-]{1,64}$/);
const SpendingCycleSchema = z.int().min(1976).max(2100);

/**
 * The source key of a spending line (T-money_spending_lines): federal
 * `fec:<cycle>:<committee id>:spend:<purpose>`, state `<scope>:<cycle>:<state filer id>:spend:<purpose>`.
 */
export function spendingLineKey(p: {
  scope: string;
  cycle: number;
  filerId: string;
  purpose: SpendingPurpose;
}): string {
  const head = p.scope === 'federal' ? 'fec' : p.scope;
  return `${head}:${String(p.cycle)}:${p.filerId}:spend:${p.purpose}`;
}

/** A payee key: its line's key, `:payee:` and 16 hex of the SHA-256 of the normalised payee name. */
const PAYEE_KEY_TAIL = /:payee:[0-9a-f]{16}$/;

/**
 * B-money_spending_lines (T-money_spending_lines, D-942 O-O): per filer, period and purpose, what a
 * person's own campaign spent as itemised, with the filer's own summary figure beside it. No payee,
 * purpose or memo text: `purpose` is a SPENDING_PURPOSES code.
 */
export const BMoneySpendingLineSchema = z
  .strictObject({
    source_key: SourceKeySchema,
    scope: SpendingScopeSchema,
    cycle: SpendingCycleSchema,
    filer_kind: z.enum(['fec_committee', 'state_filer']),
    fec_committee_id: FecCommitteeIdSchema.nullable(),
    state_filer_id: StateFilerIdSchema.nullable(),
    purpose: z.enum(SPENDING_PURPOSES),
    basis: z.enum(SPENDING_BASES),
    amount_cents: NonNegCentsSchema, // a group summing below zero is written as 0 and counted
    count: z.int().min(0),
    filer_itemised_cents: NonNegCentsSchema,
    second_source_cents: CentsSchema.nullable(),
    second_source_url: SafeUrlSchema.nullable(),
    totals_agreement: z.enum(['agrees', 'conflict', 'no_second_source']),
    built_from: z.enum(['bulk_oppexp', 'raw_filing', 'state_file']),
    through: IsoDateSchema.nullable(),
    source_url: SafeUrlSchema,
    source_files: FileNumbersSchema.nullable(),
    checked_at: IsoInstantSchema,
    individual_payees_cents: NonNegCentsSchema.nullable(),
    individual_payees_few: z.boolean(),
  })
  .superRefine((r, ctx) => {
    const federal = r.scope === 'federal';
    check(ctx, !federal || isEvenCycle(r.cycle), 'money_spending_lines_cycle_check');
    check(
      ctx,
      (r.filer_kind === 'fec_committee' &&
        federal &&
        r.fec_committee_id !== null &&
        r.state_filer_id === null) ||
        (r.filer_kind === 'state_filer' &&
          !federal &&
          r.fec_committee_id === null &&
          r.state_filer_id !== null),
      'money_spending_lines_filer_check',
    );
    check(
      ctx,
      (r.purpose === 'not_categorised') === (r.basis === 'none'),
      'money_spending_lines_basis_check',
    );
    check(
      ctx,
      (r.totals_agreement === 'no_second_source' &&
        r.second_source_cents === null &&
        r.second_source_url === null) ||
        (r.totals_agreement !== 'no_second_source' &&
          r.second_source_cents !== null &&
          r.second_source_url !== null &&
          r.second_source_url.startsWith('https://')),
      'money_spending_lines_agreement_check',
    );
    check(
      ctx,
      (federal &&
        (r.built_from === 'bulk_oppexp' || r.built_from === 'raw_filing') &&
        r.source_files !== null) ||
        (!federal && r.built_from === 'state_file' && r.source_files === null),
      'money_spending_lines_built_from_check',
    );
    check(ctx, r.source_url.startsWith('https://'), 'money_spending_lines_source_url_check');
    check(
      ctx,
      !(r.individual_payees_few && r.individual_payees_cents !== null),
      'money_spending_lines_individuals_check',
    );
    check(
      ctx,
      r.amount_cents <= r.filer_itemised_cents,
      'amount_cents must not exceed filer_itemised_cents',
    );
    check(
      ctx,
      r.source_key ===
        spendingLineKey({
          scope: r.scope,
          cycle: r.cycle,
          filerId: r.fec_committee_id ?? r.state_filer_id ?? '',
          purpose: r.purpose,
        }),
      'source_key must be spendingLineKey of the row',
    );
  });
export type BMoneySpendingLine = z.infer<typeof BMoneySpendingLineSchema>;

const FEC_ORGANISATIONS: readonly string[] = FEC_ORGANISATION_ENTITIES;

/**
 * B-money_spending_payees (T-money_spending_payees, D-949): an organisation a person's own campaign
 * paid, by purpose, named as filed. Only an organisation by the filing's own entity code whose name
 * holds no personal data and has no person's `LAST, FIRST` shape (D-1060 item 2) is a payee row; an
 * individual is never named or stored.
 */
export const BMoneySpendingPayeeSchema = z
  .strictObject({
    source_key: SourceKeySchema,
    line_source_key: SourceKeySchema,
    scope: SpendingScopeSchema,
    cycle: SpendingCycleSchema,
    purpose: z.enum(SPENDING_PURPOSES),
    payee_name: text(200),
    payee_entity: z.string().regex(/^[A-Za-z0-9._-]{1,32}$/),
    amount_cents: NonNegCentsSchema,
    count: z.int().min(1),
    latest_date: IsoDateSchema,
    source_url: SafeUrlSchema,
    checked_at: IsoInstantSchema,
  })
  .superRefine((p, ctx) => {
    const federal = p.scope === 'federal';
    check(ctx, !federal || isEvenCycle(p.cycle), 'a federal cycle is even');
    check(ctx, p.source_url.startsWith('https://'), 'money_spending_payees_source_url_check');
    check(
      ctx,
      p.payee_name === p.payee_name.replace(/\s+/g, ' ').trim(),
      'payee_name must have its whitespace collapsed',
    );
    check(ctx, !looksPersonal(p.payee_name), 'payee_name must hold no personal data');
    check(
      ctx,
      !looksLikePersonName(p.payee_name),
      "payee_name must not have a person's LAST, FIRST shape",
    );
    check(
      ctx,
      !federal || FEC_ORGANISATIONS.includes(p.payee_entity),
      'payee_entity must be an FEC organisation code',
    );
    const head = `${federal ? 'fec' : p.scope}:${String(p.cycle)}:`;
    check(
      ctx,
      p.line_source_key.startsWith(head) && p.line_source_key.endsWith(`:spend:${p.purpose}`),
      'line_source_key must name a line of the same scope, cycle and purpose',
    );
    check(
      ctx,
      p.source_key.startsWith(`${p.line_source_key}:payee:`) &&
        PAYEE_KEY_TAIL.test(p.source_key) &&
        p.source_key.length === p.line_source_key.length + ':payee:'.length + 16,
      'source_key must be the line key, :payee: and 16 hex',
    );
  });
export type BMoneySpendingPayee = z.infer<typeof BMoneySpendingPayeeSchema>;

export const BMoneyComparisonSchema = z
  .strictObject({
    source_key: SourceKeySchema, // <entity key>|<cycle>|<channel>|<campaign group>
    entity_key: EntityKeySchema,
    cycle: CycleSchema,
    channel: Channel.exclude(['state_direct', 'state_ie']),
    campaign_group: z.string().regex(/^(house|senate_\d{4}|senate_later|all)$/),
    campaigns_count: z.int().min(0).nullable(),
    median_cents: NonNegCentsSchema.nullable(),
    officeholders_house: z.int().min(0).nullable(),
    officeholders_senate: z.int().min(0).nullable(),
    spender_total_cents: NonNegCentsSchema.nullable(),
    spender_candidate_count: z.int().min(0).nullable(),
    spender_through: IsoDateSchema.nullable(),
    checked_at: IsoInstantSchema,
  })
  .superRefine((c, ctx) => {
    check(
      ctx,
      c.campaign_group === 'all'
        ? c.campaigns_count === null &&
            c.median_cents === null &&
            c.officeholders_house !== null &&
            c.officeholders_senate !== null
        : c.campaigns_count !== null &&
            c.officeholders_house === null &&
            c.officeholders_senate === null &&
            c.spender_total_cents === null &&
            c.spender_candidate_count === null &&
            c.spender_through === null,
      'money_comparisons_shape_check',
    );
    check(
      ctx,
      c.median_cents === null || (c.campaigns_count !== null && c.campaigns_count >= 10),
      'money_comparisons_median_check',
    );
    check(
      ctx,
      (c.spender_total_cents === null) === (c.spender_candidate_count === null) &&
        (c.spender_total_cents === null || c.channel === 'ie_support' || c.channel === 'ie_oppose'),
      'money_comparisons_spender_check',
    );
  });

/** A committee's place on an issue's list: by its name, its own words or its connected organisation's. */
export const BEntityTopicLinkSchema = z
  .strictObject({
    source_key: SourceKeySchema, // <entity key>|<issue id>
    entity_key: EntityKeySchema,
    issue_id: IssueIdSchema,
    basis: z.enum(['name', 'own_statement', 'connected_org_statement']), // described_by is not built
    term: text(100).nullable(),
    quote: CommitteeQuoteSchema.nullable(),
    quote_url: SafeUrlSchema.nullable(),
    quote_read_on: IsoDateSchema.nullable(),
    saved_copy_sha256: Sha256Schema.nullable(),
    connected_org_name: text(300).nullable(),
    connected_org_source: z.enum(['bulk_cm', 'form1', 'api']).nullable(),
    status: z.enum(['listed', 'withdrawn']), // queued and rejected never travel
    method: z.enum(['term_scan', 'registration_queue', 'owner']), // model_draft is not built
    reviewed_on: IsoDateSchema,
  })
  .superRefine((l, ctx) => {
    check(
      ctx,
      l.source_key === `${l.entity_key}|${l.issue_id}`,
      'source_key must be the topic link key',
    );
    const quoted =
      l.term === null &&
      l.quote !== null &&
      l.quote_url !== null &&
      l.quote_read_on !== null &&
      l.saved_copy_sha256 !== null;
    const connected = l.connected_org_name !== null && l.connected_org_source !== null;
    const noConnected = l.connected_org_name === null && l.connected_org_source === null;
    check(
      ctx,
      (l.basis === 'name' &&
        l.term !== null &&
        l.quote === null &&
        l.quote_url === null &&
        l.quote_read_on === null &&
        l.saved_copy_sha256 === null &&
        noConnected) ||
        (l.basis === 'own_statement' && quoted && noConnected) ||
        (l.basis === 'connected_org_statement' && quoted && connected),
      'entity_topic_links_basis_shape_check',
    );
  });

/** The published per-topic aggregates of the equal-treatment check. */
export const EqualTreatmentSchema = z.strictObject({
  committees_listed: z.int().min(0),
  people_named: z.record(z.union([PartySchema, z.literal('none')]), z.int().min(0)),
  as_of: IsoDateSchema,
});

/** An issue's money subject, scan terms, exclusions and queue counts. */
export const BIssueMoneyListSchema = z
  .strictObject({
    source_key: IssueIdSchema,
    issue_id: IssueIdSchema,
    subject: text(300),
    scan_terms: z
      .array(z.string().regex(/^[A-Z0-9][A-Z0-9 '&.-]{0,59}$/))
      .min(1)
      .max(100), // whole words, upper case
    exclusions: z.array(text(300)).max(50),
    queued_count: z.int().min(0),
    listed_count: z.int().min(0),
    rejected_count: z.int().min(0),
    equal_treatment: EqualTreatmentSchema.nullable(),
    approved_on: IsoDateSchema.nullable(), // null while the issue's money block is a draft
    rubric_version: RubricVersionSchema,
    checked_at: IsoInstantSchema,
  })
  .superRefine((l, ctx) => {
    check(ctx, l.source_key === l.issue_id, 'issue_money_lists_key_check');
  });

/** `lobby:<ST>:<dataset id>:<record id>` (state_lobbying_rows_source_key_check). */
export const StateLobbyingKeySchema = z
  .string()
  .regex(/^lobby:[A-Z]{2}:[a-z0-9-]+:[A-Za-z0-9._-]{1,80}$/);

/**
 * A state lobbying record, money-side only (D-942): an employer's year, or an official's
 * employment or benefit. The employer is named only from a reviewed entry; no field holds a
 * lobbyist's, a firm's or an employee's name (INV-75).
 */
export const BStateLobbyingRowSchema = z
  .strictObject({
    source_key: StateLobbyingKeySchema,
    scope: StateCodeSchema,
    kind: z.enum(['employer_year', 'official_employment', 'official_benefit']),
    year: z.int().min(2000).max(2100),
    period_from: IsoDateSchema.nullable(),
    period_to: IsoDateSchema.nullable(),
    employer_display_name: text(300),
    employer_names_as_filed: z.array(text(200)).min(1).max(20),
    entity_key: EntityKeySchema.nullable(),
    person_key: PersonKeySchema.nullable(),
    official_role_text: text(200).nullable(),
    compensation_cents: NonNegCentsSchema.nullable(),
    expenses_cents: NonNegCentsSchema.nullable(),
    amount_cents: NonNegCentsSchema.nullable(),
    amount_text: text(300).nullable(),
    benefit_kind: z.enum(['employment', 'entertainment', 'gift', 'travel', 'other']).nullable(),
    cross_check: z.enum(['agrees', 'conflict', 'single_source']),
    cross_check_cents: NonNegCentsSchema.nullable(),
    source_url: SafeUrlSchema,
    checked_at: IsoInstantSchema,
  })
  .superRefine((r, ctx) => {
    const employerYear = r.kind === 'employer_year';
    check(ctx, employerYear === (r.person_key === null), 'state_lobbying_rows_person_check');
    check(
      ctx,
      (employerYear &&
        r.benefit_kind === null &&
        r.official_role_text === null &&
        r.amount_cents === null &&
        r.amount_text === null) ||
        (!employerYear && r.benefit_kind !== null),
      'state_lobbying_rows_benefit_check',
    );
    check(
      ctx,
      (r.cross_check === 'single_source' && r.cross_check_cents === null) ||
        (r.cross_check !== 'single_source' && r.cross_check_cents !== null && employerYear),
      'state_lobbying_rows_cross_check',
    );
    check(ctx, r.source_url.startsWith('https://'), 'state_lobbying_rows_source_url_check');
  });
export type BStateLobbyingRow = z.infer<typeof BStateLobbyingRowSchema>;

/** A donor category code (donor_categories_code_check). */
export const DonorCategoryCodeSchema = z
  .string()
  .regex(/^(naics-[0-9]{2,6}(-[0-9]{2})?|ig-[a-z]+(-[a-z]+)*|st-[a-z]+(-[a-z]+)*)$/);
/** The donor scheme's version, as its data file states it. */
export const SchemeVersionSchema = z
  .string()
  .min(1)
  .max(40)
  .regex(/^[0-9A-Za-z._-]+$/);

/** One category of the published donor scheme (T-donor_categories; D-946): keyed by `code`, no source_key. */
export const BDonorCategorySchema = z.strictObject({
  code: DonorCategoryCodeSchema,
  kind: DonorCategoryKindSchema,
  name: text(200),
  sort: z.int().min(0).max(1_000_000),
  basis_source: z
    .string()
    .max(80)
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/), // a data/sources.yaml id
  basis_code: text(80),
  basis_url: SafeUrlSchema,
  scheme_version: SchemeVersionSchema,
});
export type BDonorCategory = z.infer<typeof BDonorCategorySchema>;

/** The filer of a campaign figure: an FEC committee of the `federal` scope, or a state filer of any other. */
function campaignFilerFits(r: {
  scope: string;
  filer_kind: 'fec_committee' | 'state_filer';
  fec_committee_id: string | null;
  state_filer_id: string | null;
}): boolean {
  const federal = r.scope === 'federal';
  return r.filer_kind === 'fec_committee'
    ? federal && r.fec_committee_id !== null && r.state_filer_id === null
    : !federal && r.fec_committee_id === null && r.state_filer_id !== null;
}

/** The source key of a report: `<fec or scope>:<cycle>:<filer id>:report:<first day>:<last day>`. */
export function moneyReportKey(p: {
  scope: string;
  cycle: number;
  filerId: string;
  coverageFrom: string;
  coverageThrough: string;
}): string {
  const head = p.scope === 'federal' ? 'fec' : p.scope;
  return `${head}:${String(p.cycle)}:${p.filerId}:report:${p.coverageFrom}:${p.coverageThrough}`;
}

/**
 * B-money_reports (T-money_reports): what one report of a person's own campaign says, one row per
 * filer and days covered, from its newest version. The amounts are of those days alone, as filed, so
 * one may be below zero; null is not given by the source, and a filed zero is 0. spent_cents is the
 * report's own total of money paid out, transfers to the campaign's own other committees included.
 */
export const BMoneyReportSchema = z
  .strictObject({
    source_key: SourceKeySchema,
    scope: ScopeSchema,
    cycle: WindowYearSchema,
    filer_kind: z.enum(['fec_committee', 'state_filer']),
    fec_committee_id: FecCommitteeIdSchema.nullable(),
    state_filer_id: StateFilerIdSchema.nullable(),
    report_name: text(80).nullable(),
    coverage_from: IsoDateSchema,
    coverage_through: IsoDateSchema,
    filed_on: IsoDateSchema.nullable(),
    receipts_cents: CentsSchema.nullable(),
    spent_cents: CentsSchema.nullable(),
    cash_on_hand_cents: CentsSchema.nullable(), // on coverage_through
    debts_cents: NonNegCentsSchema.nullable(), // on coverage_through
    source_url: SafeUrlSchema,
    checked_at: IsoInstantSchema,
  })
  .superRefine((r, ctx) => {
    check(ctx, r.scope !== 'federal' || isEvenCycle(r.cycle), 'money_reports_cycle_check');
    check(ctx, campaignFilerFits(r), 'money_reports_filer_check');
    check(ctx, r.coverage_from <= r.coverage_through, 'money_reports_days_check');
    check(
      ctx,
      r.receipts_cents !== null ||
        r.spent_cents !== null ||
        r.cash_on_hand_cents !== null ||
        r.debts_cents !== null,
      'money_reports_amounts_check',
    );
    check(ctx, r.source_url.startsWith('https://'), 'money_reports_source_url_check');
    check(
      ctx,
      r.source_key ===
        moneyReportKey({
          scope: r.scope,
          cycle: r.cycle,
          filerId: r.fec_committee_id ?? r.state_filer_id ?? '',
          coverageFrom: r.coverage_from,
          coverageThrough: r.coverage_through,
        }),
      'source_key must be moneyReportKey of the row',
    );
  });
export type BMoneyReport = z.infer<typeof BMoneyReportSchema>;

/** The source key of a seat's campaign: `<scope>|<office key>|<election date>|<filer id>`. */
export function seatCycleKey(p: {
  scope: string;
  officeKey: string;
  electionDate: string;
  filerId: string;
}): string {
  return `${p.scope}|${p.officeKey}|${p.electionDate}|${p.filerId}`;
}

/**
 * B-money_seat_cycles (T-money_seat_cycles): what a campaign for a seat raised and spent in the period
 * of a decided election, for the campaign of each winner and of the runner-up. The votes are the
 * result's. total_spent_cents means what it means on a person cycle: less the money moved to the
 * campaign's own other committees. `person_key` is null for a campaign whose person is not in the data.
 * No rank of people (L-49): `finish` is the result of one election.
 */
export const BMoneySeatCycleSchema = z
  .strictObject({
    source_key: SourceKeySchema,
    scope: ScopeSchema,
    cycle: WindowYearSchema,
    office_key: OfficeKeySchema,
    election_date: IsoDateSchema,
    finish: z.enum(['winner', 'runner_up']),
    person_key: PersonKeySchema.nullable(),
    filer_kind: z.enum(['fec_candidate', 'state_filer']),
    fec_candidate_id: FecCandidateIdSchema.nullable(),
    state_filer_id: StateFilerIdSchema.nullable(),
    total_receipts_cents: NonNegCentsSchema.nullable(),
    total_spent_cents: NonNegCentsSchema.nullable(),
    through: IsoDateSchema.nullable(),
    source_url: SafeUrlSchema,
    checked_at: IsoInstantSchema,
  })
  .superRefine((r, ctx) => {
    const federal = r.scope === 'federal';
    check(ctx, !federal || isEvenCycle(r.cycle), 'money_seat_cycles_cycle_check');
    check(
      ctx,
      r.filer_kind === 'fec_candidate'
        ? federal && r.fec_candidate_id !== null && r.state_filer_id === null
        : !federal && r.fec_candidate_id === null && r.state_filer_id !== null,
      'money_seat_cycles_filer_check',
    );
    check(
      ctx,
      r.total_receipts_cents !== null || r.total_spent_cents !== null,
      'money_seat_cycles_amounts_check',
    );
    check(ctx, r.source_url.startsWith('https://'), 'money_seat_cycles_source_url_check');
    check(
      ctx,
      r.source_key ===
        seatCycleKey({
          scope: r.scope,
          officeKey: r.office_key,
          electionDate: r.election_date,
          filerId: r.fec_candidate_id ?? r.state_filer_id ?? '',
        }),
      'source_key must be seatCycleKey of the row',
    );
  });
export type BMoneySeatCycle = z.infer<typeof BMoneySeatCycleSchema>;

/** One line of a breakdown: a published category and its cents (12a section 4). */
export const CategoryLineSchema = z.strictObject({
  code: DonorCategoryCodeSchema,
  cents: NonNegCentsSchema,
});

/**
 * A person's or a committee's receipts by the givers' category (T-money_category_breakdowns;
 * D-946): `person_key` or `entity_key` in place of the ids. No field holds an individual's name,
 * employer, occupation, transaction, date or count (F2, INV-75); `lines` is in the scheme's
 * `sort` order (F5, INV-73), which money_gate_16 checks with the key and the arithmetic.
 */
export const BMoneyCategoryBreakdownSchema = z
  .strictObject({
    source_key: SourceKeySchema,
    scope: ScopeSchema,
    cycle: WindowYearSchema,
    subject_kind: z.enum(['person', 'committee']),
    person_key: PersonKeySchema.nullable(),
    entity_key: EntityKeySchema.nullable(),
    givers: CategoryGiversSchema,
    withheld: z.enum(['few_contributors', 'no_count']).nullable(),
    base_cents: NonNegCentsSchema.nullable(),
    lines: z.array(CategoryLineSchema).max(64),
    smaller_cents: NonNegCentsSchema.nullable(),
    smaller_includes_not_classified: z.boolean(),
    not_classified_cents: NonNegCentsSchema.nullable(),
    agreement: z.enum(['agrees', 'conflict', 'no_second_source']),
    second_source_cents: NonNegCentsSchema.nullable(),
    scheme_version: SchemeVersionSchema,
    source_url: SafeUrlSchema,
    checked_at: IsoInstantSchema,
  })
  .superRefine((r, ctx) => {
    check(
      ctx,
      (r.subject_kind === 'person' && r.person_key !== null && r.entity_key === null) ||
        (r.subject_kind === 'committee' && r.entity_key !== null && r.person_key === null),
      'money_category_breakdowns_subject_check',
    );
    check(
      ctx,
      (r.withheld === null && r.base_cents !== null) ||
        (r.withheld !== null &&
          r.givers === 'individuals' &&
          r.base_cents === null &&
          r.lines.length === 0 &&
          r.smaller_cents === null &&
          r.not_classified_cents === null &&
          !r.smaller_includes_not_classified),
      'money_category_breakdowns_withheld_check',
    );
    check(
      ctx,
      !r.smaller_includes_not_classified ||
        (r.smaller_cents !== null && r.not_classified_cents === null),
      'money_category_breakdowns_smaller_check',
    );
    check(
      ctx,
      (r.agreement === 'no_second_source' && r.second_source_cents === null) ||
        (r.agreement !== 'no_second_source' && r.second_source_cents !== null),
      'money_category_breakdowns_agreement_check',
    );
    check(ctx, r.source_url.startsWith('https://'), 'money_category_breakdowns_source_url_check');
  });
export type BMoneyCategoryBreakdown = z.infer<typeof BMoneyCategoryBreakdownSchema>;

/** The files of a revision 6 money bundle, in load order (B-kind-manifest). */
export const MONEY_FILES_R6 = [
  'entity_groups',
  'donor_entities',
  'donor_entity_names',
  'entity_links',
  'money_scopes',
  'money_filers',
  'money_filings',
  'finance_filer_links',
  'money_receipts',
  'money_person_cycles',
  'money_comparisons',
  'label_changes',
  'override_resolutions',
  'record_report_resolutions',
] as const;
export type MoneyFileName = (typeof MONEY_FILES_R6)[number];
/** The files of a revision 7 money bundle, in load order (B-kind-manifest): revision 6 and the topic lists. */
export const MONEY_FILES_R7 = [
  'entity_groups',
  'donor_entities',
  'donor_entity_names',
  'entity_links',
  'money_scopes',
  'money_filers',
  'money_filings',
  'finance_filer_links',
  'money_receipts',
  'money_person_cycles',
  'money_comparisons',
  'entity_topic_links',
  'issue_money_lists',
  'label_changes',
  'override_resolutions',
  'record_report_resolutions',
] as const;
export type MoneyFileNameR7 = (typeof MONEY_FILES_R7)[number];
/** The strict row schema of each money file. */
export const MONEY_ROW_SCHEMAS: { readonly [F in MoneyFileNameR7]: z.ZodType } = {
  entity_groups: BEntityGroupSchema,
  donor_entities: BDonorEntitySchema,
  donor_entity_names: BDonorEntityNameSchema,
  entity_links: BEntityLinkSchema,
  money_scopes: BMoneyScopeSchema,
  money_filers: BMoneyFilerSchema,
  money_filings: BMoneyFilingSchema,
  finance_filer_links: BFinanceFilerLinkSchema,
  money_receipts: BMoneyReceiptSchema,
  money_person_cycles: BMoneyPersonCycleSchema,
  money_comparisons: BMoneyComparisonSchema,
  entity_topic_links: BEntityTopicLinkSchema,
  issue_money_lists: BIssueMoneyListSchema,
  label_changes: BLabelChangeSchema,
  override_resolutions: BOverrideResolutionSchema,
  record_report_resolutions: BRecordReportResolutionSchema,
};

/**
 * Every file a money bundle may carry, in load order (B-kind-manifest): revision 7's files and,
 * from STATE_LOBBYING_REVISION, state_lobbying_rows after the topic lists, then, from
 * DONOR_CATEGORIES_REVISION, donor_categories and money_category_breakdowns, then, from
 * WIN_BENCHMARKS_REVISION, money_win_benchmarks, then, from SPENDING_LINES_REVISION,
 * money_spending_lines and money_spending_payees, then, from CAMPAIGN_FIGURES_REVISION, money_reports
 * and money_seat_cycles.
 */
export const MONEY_KIND_FILES = [
  'entity_groups',
  'donor_entities',
  'donor_entity_names',
  'entity_links',
  'money_scopes',
  'money_filers',
  'money_filings',
  'finance_filer_links',
  'money_receipts',
  'money_person_cycles',
  'money_comparisons',
  'entity_topic_links',
  'issue_money_lists',
  'state_lobbying_rows',
  'donor_categories',
  'money_category_breakdowns',
  'money_win_benchmarks',
  'money_spending_lines',
  'money_spending_payees',
  'money_reports',
  'money_seat_cycles',
  'label_changes',
  'override_resolutions',
  'record_report_resolutions',
] as const;
export type MoneyKindFileName = (typeof MONEY_KIND_FILES)[number];
/** The schema revision a money file first appears in, for each file later than the topic revision. */
export const MONEY_FILE_FIRST_REVISION: Readonly<Partial<Record<MoneyKindFileName, number>>> = {
  state_lobbying_rows: STATE_LOBBYING_REVISION,
  donor_categories: DONOR_CATEGORIES_REVISION,
  money_category_breakdowns: DONOR_CATEGORIES_REVISION,
  money_win_benchmarks: WIN_BENCHMARKS_REVISION,
  money_spending_lines: SPENDING_LINES_REVISION,
  money_spending_payees: SPENDING_LINES_REVISION,
  money_reports: CAMPAIGN_FIGURES_REVISION,
  money_seat_cycles: CAMPAIGN_FIGURES_REVISION,
};
/** The strict row schema of every money file the loader reads. */
export const MONEY_KIND_ROW_SCHEMAS: { readonly [F in MoneyKindFileName]: z.ZodType } = {
  ...MONEY_ROW_SCHEMAS,
  state_lobbying_rows: BStateLobbyingRowSchema,
  donor_categories: BDonorCategorySchema,
  money_category_breakdowns: BMoneyCategoryBreakdownSchema,
  money_win_benchmarks: BMoneyWinBenchmarkSchema,
  money_spending_lines: BMoneySpendingLineSchema,
  money_spending_payees: BMoneySpendingPayeeSchema,
  money_reports: BMoneyReportSchema,
  money_seat_cycles: BMoneySeatCycleSchema,
};
