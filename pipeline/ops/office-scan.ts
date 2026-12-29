// Single pass per file. The scheduled ops job reads a pinned publication, never the live database.
// Only compact keys, dates and flags survive each iteration. People and raw pages stay out of CI.
import {
  BUNDLE_SCHEMA_REVISION,
  BElectionSchema,
  BFilingTrackSchema,
  BundleManifestSchema,
  BundlePointerSchema,
  IsoDateSchema,
  RefIdSchema,
  SourceKeySchema,
  SlugSchema,
  isSeatCountKnown,
  openingKnown,
} from '@citizenrun/shared';
import type { BundleFileName } from '@citizenrun/shared';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { readStageMeta, readStageRows } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { BODIES_FILE, BODIES_STAGE, BODY_UNITS_FILE } from '../crawl/registry-schema.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { readManifest, verifiedRows, manifestDigestNow } from './office-coverage/report/reader.ts';
import { retainEvidence, seatCoverage, seatSummary } from './collection/seat-coverage.ts';
import type { HolderEvidence } from './collection/seat-coverage.ts';
import { publishFormReport } from './collection/form-feedback.ts';
import { publishAssignments } from './collection/holder-ledger.ts';
import { holderSignals } from './collection/holder-signals.ts';
import type { HolderSignals } from './collection/holder-signals.ts';
import { combineRefresh, refreshCounts, refreshLine } from './collection/refresh.ts';
import type { Evidence } from './collection/refresh.ts';
import { publishLedger } from './collection/office-ledger.ts';
import { publishResultReport } from './collection/contest-feedback.ts';
import { discoveryUnits, publishDiscovery } from './collection/discovery.ts';
import { evidenceDigest, fieldDigest } from './collection/attempts.ts';
import { calendarClaims, type CalendarClaims } from '../templates/calendar-evidence.ts';
import { payClaim, type PayClaim } from '../pay/evidence.ts';
import { payFeedback } from './collection/pay-feedback.ts';
import { calendarFeedback } from './collection/calendar-feedback.ts';
import {
  bit,
  fields,
  planKey,
  PlanSchema,
  readerRepairEntries,
  statePlan,
  summarizeReaderRepairs,
  summary,
} from './collection/engine.ts';
import type { Plan } from './collection/engine.ts';
import {
  REPAIR_DRILL_REPORT_KEY,
  RepairDrillReportSchema,
  buildRepairDrillReport,
  repairDrillLines,
} from './collection/repair-drill.ts';
import {
  evaluateUnprovedSeats,
  unprovedSeatLines,
  type MonitoredSeat,
} from './collection/unproved-seats.ts';
import {
  DEFAULT_NATIONAL_DISPATCH_BUDGET,
  allocateDispatchBudget,
  dispatchDemands,
  orderWorkBySchedule,
  summarizeBudgetedDispatch,
} from './collection/dispatch.ts';
import type { Dispatch } from './collection/dispatch.ts';
import { outcomes } from './collection/feedback.ts';
import type { Observation } from './collection/feedback.ts';
import {
  CMS_FAILURE_REPORT_KEY,
  CmsFailureReportSchema,
  createGapDiagnosticsAccumulator,
  renderGapDiagnosticsMarkdown,
} from './collection/gap-diagnostics.ts';
import {
  chronicZeroYieldUnits,
  recoveryProbeCandidates,
  yieldDiagnostics,
} from './collection/learning.ts';
import type { Outcome } from './collection/learning.ts';
import {
  ORDER_KEY,
  OrderSchema,
  attachEndedTerms,
  buildDispatchAttemptSpec,
  summarizeAttemptTracking,
} from './collection/work-order.ts';
import type { AttemptTrackingEntry, Work } from './collection/work-order.ts';
import {
  SOURCE_CI_STATUS_REPORT_KEY,
  SourceCiStatusReportSchema,
  classifySourcesCiStatus,
  renderSourceCiStatusMarkdown,
  type SourceCiMetadata,
  type SourceNightlyAnswer,
} from './adapter-health.ts';
import {
  ENDED_TERMS_KEY,
  EndedTermsReportSchema,
  endedTerms,
  endedTermsMarkdown,
  partDayStart,
  resolveEndedTermStart,
  summarizeEndedTerms,
  verifyStartActions,
} from './collection/ended-terms.ts';
import type { EndedTermInput } from './collection/ended-terms.ts';
import type { TermStartRule } from '../templates/schema.ts';
import { reachReport } from './office-reach.ts';
import { PrioritySchema, priorityKey } from './office-priority.ts';
import {
  buildGapPriorityQueue,
  officeClustersFromPlanMetrics,
  renderGapPriorityMarkdown,
  yieldInputsFromDemotedMethods,
} from './gap-priority.ts';
import type { OfficeGapClusterInput } from './gap-priority.ts';

const bodyDiscoveryUnitSchema = z.object({
  kind: z.string(),
  outcome: z.string(),
  platform: z.string().nullable(),
  tried: z.array(z.object({ result: z.string() })),
});

const bodyDiscoveryBodySchema = z.object({
  platform: z.string(),
  pages: z.array(z.object({ role: z.string() })),
});

async function readStateBodyDiscovery(bucket: DataBucket, state: string) {
  const meta = await readStageMeta(bucket, BODIES_STAGE, state);
  if (!meta) return null;
  const units: z.infer<typeof bodyDiscoveryUnitSchema>[] = [];
  const bodies: z.infer<typeof bodyDiscoveryBodySchema>[] = [];
  if (meta.files.some((f) => f.name === BODY_UNITS_FILE)) {
    for await (const row of readStageRows(
      bucket,
      BODIES_STAGE,
      state,
      BODY_UNITS_FILE,
      bodyDiscoveryUnitSchema,
    )) {
      units.push(row);
    }
  }
  if (meta.files.some((f) => f.name === BODIES_FILE)) {
    for await (const row of readStageRows(
      bucket,
      BODIES_STAGE,
      state,
      BODIES_FILE,
      bodyDiscoveryBodySchema,
    )) {
      bodies.push(row);
    }
  }
  return units.length === 0 && bodies.length === 0 ? null : { units, bodies };
}

const placeSchema = z.object({
  source_key: SourceKeySchema,
  kind: z.string(),
  census_id: z
    .string()
    .regex(/^\d{6}$/)
    .nullable(),
  state: z.string().regex(/^[A-Z]{2}$/),
  population: z.number().int().min(0).nullable().optional(),
});
const linkProof = z
  .object({
    source_url: z.string().nullish(),
    checked_at: z.string().nullish(),
    derived: z.unknown().optional(),
    confidence: z.string().optional(),
    quote: z.string().nullish(),
    rule_citation: z.string().nullish(),
    second_source_url: z.unknown().optional(),
    conflict: z.unknown().optional(),
  })
  .nullish();
const officeSchema = z.object({
  title: z.string().optional(),
  field_meta: z
    .object({
      body_page_url: linkProof,
      contact_url: linkProof,
      pay_kind: linkProof,
      pay_period: linkProof,
      pay_amount_cents: linkProof,
      pay_annual_cents: linkProof,
    })
    .nullish(),
  slug: SlugSchema,
  jurisdiction_key: SourceKeySchema,
  office_type_id: RefIdSchema,
  district_key: SourceKeySchema.nullish(),
  contact_url: z.string().nullish(),
  hours_per_week: z.number().nullish(),
  full_time: z.boolean().nullish(),
  term_years: z.number().nullish(),
  partisan: z.boolean().nullish(),
  electorate: z.number().nullish(),
  meeting_times: z.array(z.string()).nullish(),
  placeholder: z.boolean(),
  seat_count_known: z.boolean().optional(),
  seats: z.int().positive(),
  body_page_url: z.string().nullable().optional(),
  pay_kind: z.string().nullable(),
  pay_annual_cents: z.number().nullable(),
  pay_amount_cents: z.number().nullable(),
  pay_period: z.string().nullable(),
  eligibility: z.array(z.unknown()).nullable(),
});
const officeKey = z.object({ office_key: SlugSchema });
const powerSchema = officeKey.extend({
  source_url: z.string().nullish(),
  quote: z.string().nullish(),
});
const holderSchema = officeKey.extend({
  person_key: SourceKeySchema,
  term_end: IsoDateSchema.nullish(),
  seat_label: z.string().nullish(),
  seat_up_next: z.boolean().nullish(),
  term_limited: z.boolean().nullish(),
  not_running: z.boolean().nullish(),
  cash_on_hand_cents: z.int().nonnegative().nullish(),
  cash_as_of: IsoDateSchema.nullish(),
  cash_source_url: z.string().nullish(),
  since: IsoDateSchema.nullable(),
  until: IsoDateSchema.nullable(),
  field_meta: z
    .object({
      person: z
        .object({
          source_url: z.string().nullish(),
          checked_at: z.string().nullish(),
          stated_on: z.string().nullish(),
          derived: z.object({ rule: z.string() }).nullish(),
        })
        .optional(),
    })
    .optional(),
});
const resultSchema = officeKey.extend({
  election_date: IsoDateSchema,
  certified: z.boolean(),
  kind: z.string(),
  margin_votes: z.number().nullable(),
  total_votes: z.number().int().nonnegative().nullable().optional(),
  winner_votes: z.number().int().nonnegative().nullable().optional(),
  takes_office_on: IsoDateSchema.nullable().optional(),
  takes_office_basis: z.string().nullable().optional(),
  candidates: z
    .array(z.object({ winner: z.boolean() }))
    .nullable()
    .optional(),
});

type Office = {
  district: string | null;
  attributes: number;
  type: string;
  unit: string;
  placeholder: boolean;
  seatCountKnown: boolean;
  seats: number;
  page: boolean;
  paid: boolean;
  eligibility: boolean;
  next: boolean;
  closing: string | null;
  basics: boolean;
  threshold: boolean;
};
type Gap = { unit: string; closing: string | null; missing: number; page: boolean };
function totals() {
  return {
    offices: 0,
    placeholder: 0,
    holders: 0,
    onlyResult: 0,
    withPay: 0,
    powers: 0,
    margin: 0,
    upcoming: 0,
    closing: 0,
    needsRoster: 0,
    needsBasics: 0,
    needsThreshold: 0,
    knownPage: 0,
    partialRoster: 0,
    overCapacity: 0,
    sourcedRoster: 0,
  };
}
type Counts = ReturnType<typeof totals>;
export function rankUnits(
  rows: readonly Gap[],
  scores: ReadonlyMap<string, number> = new Map(),
  linkLosses: ReadonlyMap<string, string | null> = new Map(),
  oldest: ReadonlyMap<string, string> = new Map(),
  cooledUnits: ReadonlySet<string> = new Set(),
  endedTermUnits: ReadonlySet<string> = new Set(),
): string[] {
  // Merge before sorting and capping. Do not change the underlying roster gap counts.
  const candidates = new Map(rows.map((row) => [row.unit, row]));
  for (const [unit, closing] of linkLosses) {
    const row = candidates.get(unit);
    if (!row) candidates.set(unit, { unit, closing, missing: 0, page: false });
    else if (closing && (!row.closing || closing < row.closing))
      candidates.set(unit, { ...row, closing });
  }
  for (const unit of endedTermUnits) {
    if (!candidates.has(unit)) {
      candidates.set(unit, { unit, closing: null, missing: 0, page: false });
    }
  }
  return [...candidates.values()]
    .sort(
      (a, b) =>
        (a.closing ?? '9999-12-31').localeCompare(b.closing ?? '9999-12-31') ||
        Number(endedTermUnits.has(b.unit)) - Number(endedTermUnits.has(a.unit)) ||
        Number(linkLosses.has(b.unit)) - Number(linkLosses.has(a.unit)) ||
        Number(cooledUnits.has(a.unit)) - Number(cooledUnits.has(b.unit)) ||
        (oldest.get(a.unit) ?? '9999-12-31').localeCompare(oldest.get(b.unit) ?? '9999-12-31') ||
        Number(b.page) - Number(a.page) ||
        (scores.get(b.unit) ?? 0) - (scores.get(a.unit) ?? 0) ||
        b.missing - a.missing ||
        a.unit.localeCompare(b.unit),
    )
    .slice(0, 2000)
    .map((r) => r.unit);
}
export type ScanOfficesOptions = {
  /** Stage 10a term-start rules keyed by office slug (`resolveTermStarts`). */
  readonly termStarts?: ReadonlyMap<string, TermStartRule>;
  /** Stated single-seat vacancies keyed by office slug (`effective_on` ISO date). */
  readonly vacantOffices?: ReadonlyMap<string, string>;
};

export async function scanOffices(
  bucket: DataBucket,
  version: string,
  day: string,
  assignments?: HolderSignals,
  opts: ScanOfficesOptions = {},
) {
  const today = IsoDateSchema.parse(day);
  const through = new Date(Date.parse(today) + 60 * 86400000).toISOString().slice(0, 10);
  const pin = await readManifest(bucket, version, BundleManifestSchema, 'full:manifest');
  if (pin.manifest.kind !== 'full' || pin.manifest.schema_revision > BUNDLE_SCHEMA_REVISION)
    throw new Error('Unsupported full edition');
  async function* rows<T>(
    name: BundleFileName,
    schema: z.ZodType<T>,
    opts: { readonly optional?: boolean } = {},
  ) {
    const files = pin.manifest.files.filter((f) => f.name === name);
    if (!files.length) {
      if (opts.optional) return;
      throw new Error('Missing office scan input');
    }
    for (const file of files) {
      let count = 0;
      for await (const row of verifiedRows(
        bucket,
        pin.key,
        { ...file, part: file.state ?? '' },
        schema,
        name,
      )) {
        count++;
        yield row;
      }
      if (count !== file.rows) throw new Error('Office scan input count changed');
    }
  }
  const places = new Map<string, z.infer<typeof placeSchema>>(),
    offices = new Map<string, Office>();
  for await (const row of rows('jurisdictions', placeSchema)) {
    if (places.has(row.source_key)) throw new Error('Duplicate jurisdiction');
    places.set(row.source_key, row);
  }
  const proofs = new Set<string>();
  const evidence = new Map<string, Evidence>();
  const payClaims = new Map<string, Map<string, PayClaim>>();
  const rosterProofs = new Map<string, Map<string, { digest: string; checked: string }>>();
  for await (const o of rows('offices', officeSchema)) {
    if (!o.placeholder) {
      for (const [column, field] of [
        ['body_page_url', 'bodyPage'],
        ['contact_url', 'contact'],
      ] as const) {
        const value = o[column],
          source = o.field_meta?.[column];
        if (
          value &&
          !source?.derived &&
          source?.checked_at &&
          source.source_url?.startsWith('https://')
        ) {
          const digest = fieldDigest(o.slug, field, value, source.source_url, source.checked_at);
          proofs.add(digest);
          const current = evidence.get(o.slug) ?? {};
          current[field] = digest;
          evidence.set(o.slug, current);
        }
      }
    }
    if (!places.has(o.jurisdiction_key) || offices.has(o.slug))
      throw new Error('Unresolved office');
    const claim = payClaim(o, day);
    const state = places.get(o.jurisdiction_key)?.state;
    if (claim && state) {
      const found = payClaims.get(state) ?? new Map<string, PayClaim>();
      found.set(o.slug, claim);
      payClaims.set(state, found);
    }
    offices.set(o.slug, {
      unit: o.jurisdiction_key,
      type: o.office_type_id,
      district: o.district_key ?? null,
      attributes:
        (o.hours_per_week != null ? bit('hours') : 0) |
        (o.full_time != null ? bit('schedule') : 0) |
        ((o.pay_kind === 'none' || (o.pay_amount_cents !== null && o.pay_period !== null)) &&
        /^https?:[/][/]/u.test(o.field_meta?.pay_kind?.source_url ?? '')
          ? bit('citedPay')
          : 0) |
        (o.contact_url ? bit('contact') : 0) |
        (o.term_years != null ? bit('termLength') : 0) |
        (o.partisan != null ? bit('partisan') : 0) |
        (o.electorate != null ? bit('electorate') : 0) |
        (o.meeting_times?.length ? bit('meetings') : 0),
      placeholder: o.placeholder,
      seatCountKnown: isSeatCountKnown(o),
      seats: o.seats,
      page: Boolean(o.body_page_url),
      paid:
        o.pay_kind === 'none' ||
        o.pay_annual_cents !== null ||
        (o.pay_amount_cents !== null && o.pay_period !== null),
      eligibility: Boolean(o.eligibility?.length),
      next: false,
      closing: null,
      basics: false,
      threshold: false,
    });
  }
  if (!offices.size) throw new Error('No published offices');
  // Retain only distinct person keys and their evidence level. Feed overlap is a reason to
  // check the office again. It cannot justify dropping a holder or increasing capacity.
  const certified = new Set<string>();
  const observations = new Map<string, Map<string, Observation>>();
  const capacity = seatCoverage();
  const holders = new Map<string, Map<string, HolderEvidence>>(),
    independent = new Set<string>(),
    powers = new Set<string>(),
    margins = new Set<string>();
  type HolderMonitorEntry = {
    since: string | null;
    statedDay: string | null;
    sourced: boolean;
  };
  const holderMonitorByOffice = new Map<string, Map<string, HolderMonitorEntry>>();
  const lastTermEndByOffice = new Map<string, string>();
  const currentHolderByOffice = new Map<string, { since: string | null; listDay: string | null }>();
  for await (const h of rows('officeholders', holderSchema)) {
    const endDay =
      h.term_end && h.until
        ? h.term_end > h.until
          ? h.term_end
          : h.until
        : (h.term_end ?? h.until ?? null);
    if (endDay !== null) {
      const priorEnd = lastTermEndByOffice.get(h.office_key);
      if (priorEnd === undefined || endDay > priorEnd) {
        lastTermEndByOffice.set(h.office_key, endDay);
      }
    }
    if ((h.since !== null && h.since > today) || (h.until !== null && h.until < today)) continue;
    const office = offices.get(h.office_key);
    if (!office) throw new Error('Unresolved holding');
    const state = places.get(office.unit)?.state;
    if (!state) throw new Error('Unresolved holding jurisdiction');
    assignments?.holder(h, office.type.startsWith('us-') ? 'federal' : state);
    const listDay = partDayStart(h.field_meta?.person?.stated_on);
    const prevHolder = currentHolderByOffice.get(h.office_key);
    if (!prevHolder) {
      currentHolderByOffice.set(h.office_key, { since: h.since, listDay });
    } else {
      if (h.since !== null && (prevHolder.since === null || h.since > prevHolder.since)) {
        prevHolder.since = h.since;
      }
      if (listDay !== null && (prevHolder.listDay === null || listDay > prevHolder.listDay)) {
        prevHolder.listDay = listDay;
      }
    }
    const roster = holders.get(h.office_key) ?? new Map<string, HolderEvidence>();
    holders.set(h.office_key, roster);
    const person = h.field_meta?.person;
    const sourced =
      Boolean(person?.source_url?.trim()) &&
      !person?.derived &&
      !h.person_key.startsWith('irs990:');
    const expired = h.term_end != null && h.term_end < today;
    // Post-start monitor distinguishes the list's stated date (`stated_on`) from the fetch date
    // (`checked_at`): a re-read of a pre-start list never clears a post-start check.
    const statedDay = sourced ? listDay : null;
    const monitorMap =
      holderMonitorByOffice.get(h.office_key) ?? new Map<string, HolderMonitorEntry>();
    const prevMon = monitorMap.get(h.person_key);
    if (prevMon === undefined) {
      monitorMap.set(h.person_key, { since: h.since, statedDay, sourced });
    } else {
      if (h.since !== null && (prevMon.since === null || h.since < prevMon.since)) {
        prevMon.since = h.since;
      }
      if (statedDay !== null && (prevMon.statedDay === null || statedDay > prevMon.statedDay)) {
        prevMon.statedDay = statedDay;
      }
      prevMon.sourced = prevMon.sourced || sourced;
    }
    holderMonitorByOffice.set(h.office_key, monitorMap);
    if (!expired && sourced && person?.source_url?.startsWith('https://') && person.checked_at) {
      const digest = evidenceDigest(
        h.office_key,
        h.person_key,
        person.source_url,
        person.checked_at,
      );
      proofs.add(digest);
      const current =
        rosterProofs.get(h.office_key) ?? new Map<string, { digest: string; checked: string }>();
      const prior = current.get(h.person_key);
      if (!prior || person.checked_at > prior.checked)
        current.set(h.person_key, { digest, checked: person.checked_at });
      rosterProofs.set(h.office_key, current);
    }
    retainEvidence(roster, h.person_key, expired, sourced);
    if (h.field_meta?.person?.derived?.rule !== 'result_winner') independent.add(h.office_key);
  }
  for await (const p of rows('office_powers', powerSchema)) {
    powers.add(p.office_key);
    const office = offices.get(p.office_key);
    if (office && /^https?:[/][/]/u.test(p.source_url ?? '') && p.quote?.trim())
      office.attributes |= bit('citedAuthority');
  }
  type ResultVoteSummary = {
    readonly date: string;
    readonly certified: boolean;
    readonly kind: string;
    readonly winners: number;
    readonly majority: boolean | null;
    readonly takesOfficeOn: string | null;
  };
  const resultsByOffice = new Map<string, ResultVoteSummary[]>();
  const resultsMeasured = pin.manifest.files.some((f) => f.name === 'results');
  for await (const r of rows('results', resultSchema, { optional: true })) {
    if (r.election_date <= today) {
      const winners =
        r.candidates !== undefined && r.candidates !== null
          ? r.candidates.filter((c) => c.winner).length
          : r.winner_votes !== undefined && r.winner_votes !== null && r.winner_votes > 0
            ? 1
            : 0;
      const majority =
        r.total_votes !== undefined &&
        r.total_votes !== null &&
        r.total_votes > 0 &&
        r.winner_votes !== undefined &&
        r.winner_votes !== null
          ? r.winner_votes * 2 > r.total_votes
          : null;
      const takesOfficeOn =
        r.takes_office_basis === 'cited_term_start' && r.takes_office_on ? r.takes_office_on : null;
      const list = resultsByOffice.get(r.office_key) ?? [];
      list.push({
        date: r.election_date,
        certified: r.certified,
        kind: r.kind,
        winners,
        majority,
        takesOfficeOn,
      });
      resultsByOffice.set(r.office_key, list);
    }
    if (
      r.certified &&
      r.election_date <= today &&
      ['general', 'general_runoff', 'special'].includes(r.kind)
    )
      certified.add(r.office_key);
    if (
      r.certified &&
      r.election_date <= today &&
      r.margin_votes !== null &&
      ['general', 'general_runoff', 'special'].includes(r.kind)
    )
      margins.add(r.office_key);
  }
  const calendar = calendarClaims(day);
  const claims = new Map<string, Map<string, CalendarClaims>>();
  const electionsByOffice = new Map<string, { readonly date: string; readonly kind: string }[]>();
  const elections = new Map<
    string,
    { office: Office; date: string; cycle: ReturnType<typeof calendar.election> }
  >();
  for await (const e of rows('elections', BElectionSchema)) {
    const office = offices.get(e.office_key);
    if (!office || elections.has(e.source_key)) throw new Error('Unresolved election');
    elections.set(e.source_key, { office, date: e.election_date, cycle: calendar.election(e) });
    if (e.election_date >= today) office.next = true;
    if (e.election_date <= today) {
      const list = electionsByOffice.get(e.office_key) ?? [];
      list.push({ date: e.election_date, kind: e.kind });
      electionsByOffice.set(e.office_key, list);
    }
  }
  for await (const t of rows('filing_tracks', BFilingTrackSchema)) {
    const election = elections.get(t.election_key);
    if (!election) throw new Error('Unresolved filing track');
    calendar.track(election.cycle, t);
    const { office, date } = election;
    const close = t.closes_on;
    if (date < today) continue;
    office.attributes |= bit('track');
    if (!close || close < today || close > date) continue;
    // Never join fees, deadlines, or destinations across alternative filing paths.
    const rowCited = Boolean(t.source_url?.trim() || t.rule_citation?.trim());
    const openingProof = t.field_meta.opens_on;
    const openingNotSetCited = Boolean(
      (openingProof &&
        (openingProof.source_url?.trim() || openingProof.rule_citation?.trim()) &&
        openingProof.checked_at) ||
      (rowCited && t.checked_at),
    );
    const timelyCited =
      openingKnown(t) && (t.opening_basis === 'not_set_by_law' ? openingNotSetCited : rowCited);
    const destination = timelyCited && t.where_to_file?.trim();
    const basics = Boolean(destination && !office.placeholder && office.eligibility);
    const threshold = t.fee_cents !== null || t.signatures !== null;
    if (timelyCited && t.closes_time?.trim()) office.attributes |= bit('cutoffTime');
    if (destination) office.attributes |= bit('filingDestination');
    if (basics) {
      office.attributes |= bit('filingBasics');
      if (threshold) office.attributes |= bit('filingThreshold');
    }
    if (close > through) continue;
    if (office.closing === null || close < office.closing) {
      office.closing = close;
      office.basics = false;
      office.threshold = false;
    }
    if (close === office.closing && basics) {
      office.basics = true;
      office.threshold ||= threshold;
    }
  }
  const types = new Map<string, Counts>(),
    states = new Map<string, Counts>(),
    gaps = new Map<string, Map<string, Gap>>();
  for (const [slug, o] of offices) {
    const state = places.get(o.unit)?.state;
    if (!state) throw new Error('Unresolved jurisdiction');
    const c = states.get(state) ?? totals();
    states.set(state, c);
    const byType = types.get(o.type) ?? totals();
    types.set(o.type, byType);
    const people = holders.get(slug);
    const headcount = people?.size ?? 0;
    const { complete: supported, missingEvidence } = capacity.add(state, o, people);
    const roster = !supported;
    const groups = observations.get(state) ?? new Map<string, Observation>();
    observations.set(state, groups);
    const hits = o.placeholder
      ? 0
      : o.attributes |
        bit('nonPlaceholder') |
        (o.seatCountKnown ? bit('sized') : 0) |
        (headcount > 0 ? bit('withHolder') : 0) |
        (independent.has(slug) ? bit('nonResultHolder') : 0) |
        (o.seatCountKnown && headcount === o.seats ? bit('headcountAgrees') : 0) |
        (headcount > 0 && o.paid ? bit('holderAndPay') : 0) |
        (o.closing && headcount > 0 ? bit('nearHolder') : 0) |
        (supported ? bit('sourcedRoster') : 0) |
        (o.paid ? bit('paySignal') : 0) |
        (o.next ? bit('upcoming') : 0) |
        (o.eligibility ? bit('eligibility') : 0) |
        (o.page ? bit('bodyPage') : 0) |
        (powers.has(slug) ? bit('powers') : 0) |
        (certified.has(slug) ? bit('certifiedOutcome') : 0) |
        (o.basics ? bit('nearBasics') : 0) |
        (o.threshold ? bit('nearThreshold') : 0);
    const candidates = calendar.take(state, slug, o);
    if (candidates && !o.placeholder) {
      const byOffice = claims.get(state) ?? new Map<string, CalendarClaims>();
      byOffice.set(slug, candidates);
      claims.set(state, byOffice);
    }
    const current = evidence.get(slug);
    const rosterSources = rosterProofs.get(slug);
    const fullProofs =
      supported && !o.placeholder && rosterSources?.size === o.seats
        ? [...rosterSources.values()].map((entry) => entry.digest)
        : undefined;
    groups.set(slug, {
      ...(current || fullProofs
        ? { evidence: { ...current, ...(fullProofs ? { sourcedRoster: fullProofs } : {}) } }
        : {}),
      unit: o.unit,
      district: o.district,
      type: o.type,
      due: o.closing,
      missingEvidence,
      seats: o.seats,
      hits,
      page: o.page,
    });
    for (const counts of [c, byType]) {
      counts.offices++;
      counts.placeholder += Number(o.placeholder);
      counts.withPay += Number(o.paid);
      counts.powers += Number(powers.has(slug));
      counts.margin += Number(margins.has(slug));
      counts.upcoming += Number(o.next);
      counts.holders += Number(holders.has(slug));
      counts.onlyResult += Number(holders.has(slug) && !independent.has(slug));
      counts.knownPage += Number(o.page && !holders.has(slug));
      counts.partialRoster += Number(!o.placeholder && headcount > 0 && headcount < o.seats);
      counts.overCapacity += Number(!o.placeholder && headcount > o.seats);
      counts.sourcedRoster += Number(supported);
      if (o.closing) {
        counts.closing++;
        counts.needsRoster += Number(roster);
        counts.needsBasics += Number(!o.basics);
        counts.needsThreshold += Number(!o.threshold);
      }
    }
    if (o.closing) {
      if (!roster && o.paid && o.threshold && powers.has(slug)) continue;
    } else if (!o.page || !roster) continue;
    const units = gaps.get(state) ?? new Map<string, Gap>();
    gaps.set(state, units);
    const g = units.get(o.unit) ?? { unit: o.unit, closing: o.closing, missing: 0, page: false };
    if (o.closing && (!g.closing || o.closing < g.closing)) g.closing = o.closing;
    g.page ||= o.page && roster;
    g.missing +=
      Number(roster) +
      Number(!o.paid) +
      Number(o.closing !== null && !o.threshold) +
      Number(!powers.has(slug));
    units.set(o.unit, g);
  }
  const endedInputs: EndedTermInput[] = [];
  const resolvedFirstDayByOffice = new Map<string, string>();
  const isRunoffKind = (kind: string) => kind === 'general_runoff' || kind === 'primary_runoff';
  const resultRank = (r: ResultVoteSummary) =>
    (r.certified ? 4 : 0) +
    (r.kind === 'general' ||
    r.kind === 'general_runoff' ||
    r.kind === 'special' ||
    r.kind === 'retention'
      ? 2
      : 0) +
    (r.winners === 1 ? 1 : 0);
  for (const [slug, o] of offices) {
    if (o.placeholder) continue;
    const place = places.get(o.unit);
    if (!place || !/^[A-Z]{2}$/u.test(place.state)) continue;
    const officeElections = electionsByOffice.get(slug) ?? [];
    const officeResults = resultsByOffice.get(slug) ?? [];
    const allVotes: { readonly date: string; readonly kind: string }[] = [
      ...officeElections,
      ...officeResults.map((r) => ({ date: r.date, kind: r.kind })),
    ];
    let latestPrimaryOrRegular: string | null = null;
    let latestRunoff: string | null = null;
    for (const v of allVotes) {
      if (isRunoffKind(v.kind)) {
        if (latestRunoff === null || v.date > latestRunoff) latestRunoff = v.date;
      } else if (latestPrimaryOrRegular === null || v.date > latestPrimaryOrRegular) {
        latestPrimaryOrRegular = v.date;
      }
    }
    const bestResultOn = (voteDate: string | null): ResultVoteSummary | null => {
      if (voteDate === null) return null;
      const matching = officeResults.filter((r) => r.date === voteDate);
      if (matching.length === 0) return null;
      return matching.sort((a, b) => resultRank(b) - resultRank(a))[0] ?? null;
    };
    let lastVote = latestPrimaryOrRegular;
    let secondVote: string | null = null;
    if (latestRunoff !== null) {
      const runoffResult = bestResultOn(latestRunoff);
      if (lastVote === null || latestRunoff <= lastVote) {
        if (lastVote === null) lastVote = latestRunoff;
      } else if (runoffResult !== null) {
        lastVote = latestRunoff;
      } else {
        secondVote = latestRunoff;
      }
    }
    const latestResult = bestResultOn(lastVote);
    const firstDay = resolveEndedTermStart(opts.termStarts?.get(slug) ?? null, lastVote, {
      fallbackTakesOfficeOn: latestResult?.takesOfficeOn ?? null,
    });
    if (firstDay !== null) {
      resolvedFirstDayByOffice.set(slug, firstDay);
    }
    if (o.seats !== 1) continue;
    endedInputs.push({
      officeKey: slug,
      state: place.state,
      officeType: o.type,
      population: place.population ?? 0,
      seats: o.seats,
      lastVote,
      firstDay,
      lastTermEnd: lastTermEndByOffice.get(slug) ?? null,
      holder: currentHolderByOffice.get(slug) ?? null,
      result:
        latestResult === null
          ? null
          : {
              certified: latestResult.certified,
              kind: latestResult.kind,
              winners: latestResult.winners,
              majority: latestResult.majority,
            },
      secondVote,
      vacantSince: opts.vacantOffices?.get(slug) ?? null,
    });
  }

  // Evaluate post-start monitoring per seat cohort so a newly seated member's grace window
  // on a multi-seat board never silences overdue alarms on other seats, and positive dated
  // vacancies are counted separately from overdue seats.
  const monitoredSeats: MonitoredSeat[] = [];
  let unknownTermStartOffices = 0;
  let unknownTermStartSeats = 0;
  for (const [slug, o] of offices) {
    if (o.placeholder) continue;
    const state = places.get(o.unit)?.state;
    if (!state || !/^[A-Z]{2}$/u.test(state)) continue;
    const entries = [...(holderMonitorByOffice.get(slug)?.values() ?? [])];
    const cohorts = new Map<string, HolderMonitorEntry[]>();
    let undatedHolderCount = 0;
    for (const entry of entries) {
      if (entry.since === null) {
        undatedHolderCount += 1;
        continue;
      }
      const list = cohorts.get(entry.since) ?? [];
      list.push(entry);
      cohorts.set(entry.since, list);
    }
    const vacantSince = opts.vacantOffices?.get(slug) ?? null;
    const resolvedFirstDay = resolvedFirstDayByOffice.get(slug) ?? null;
    const fallbackStart = resolvedFirstDay ?? lastTermEndByOffice.get(slug) ?? null;

    if (cohorts.size > 0) {
      let seatsRemaining = o.seats;
      const sortedStarts = [...cohorts.keys()].sort();
      for (const cohortStart of sortedStarts) {
        if (seatsRemaining <= 0) break;
        const cohortEntries = cohorts.get(cohortStart) ?? [];
        const cohortSeatCount = Math.min(seatsRemaining, cohortEntries.length);
        seatsRemaining -= cohortSeatCount;
        let provedInCohort = 0;
        let latestStatedInCohort: string | null = null;
        for (const entry of cohortEntries) {
          if (
            entry.statedDay !== null &&
            (latestStatedInCohort === null || entry.statedDay > latestStatedInCohort)
          ) {
            latestStatedInCohort = entry.statedDay;
          }
          if (entry.sourced && entry.statedDay !== null && entry.statedDay >= cohortStart) {
            provedInCohort += 1;
          }
        }
        monitoredSeats.push({
          officeKey: slug,
          state,
          officeType: o.type,
          seatCount: cohortSeatCount,
          linkedSeats: cohortSeatCount,
          provedSeats: Math.min(cohortSeatCount, provedInCohort),
          termStart: cohortStart,
          latestProofDate: latestStatedInCohort,
        });
      }

      const undatedSeats = Math.min(seatsRemaining, undatedHolderCount);
      if (undatedSeats > 0) {
        unknownTermStartSeats += undatedSeats;
        seatsRemaining -= undatedSeats;
      }

      if (seatsRemaining > 0) {
        const unlinkedStart = fallbackStart ?? sortedStarts[0] ?? null;
        if (unlinkedStart !== null) {
          const confirmedVacant =
            vacantSince !== null && vacantSince >= unlinkedStart ? seatsRemaining : 0;
          monitoredSeats.push({
            officeKey: slug,
            state,
            officeType: o.type,
            seatCount: seatsRemaining,
            linkedSeats: 0,
            provedSeats: 0,
            ...(confirmedVacant > 0 ? { confirmedVacantSeats: confirmedVacant } : {}),
            termStart: unlinkedStart,
            latestProofDate: null,
          });
        } else {
          unknownTermStartSeats += seatsRemaining;
        }
      }
      continue;
    }

    if (
      entries.length === 0 &&
      fallbackStart !== null &&
      (resolvedFirstDay !== null || vacantSince !== null)
    ) {
      const confirmedVacant = vacantSince !== null && vacantSince >= fallbackStart ? o.seats : 0;
      monitoredSeats.push({
        officeKey: slug,
        state,
        officeType: o.type,
        seatCount: o.seats,
        linkedSeats: 0,
        provedSeats: 0,
        ...(confirmedVacant > 0 ? { confirmedVacantSeats: confirmedVacant } : {}),
        termStart: fallbackStart,
        latestProofDate: null,
      });
      continue;
    }

    unknownTermStartOffices += 1;
    unknownTermStartSeats += o.seats;
  }

  const endedTermsRows = endedTerms(endedInputs, today);
  const verifyStartRows = verifyStartActions(endedInputs, today);
  const endedTermsReport = summarizeEndedTerms(endedTermsRows, today, version, verifyStartRows);
  const endedTermUnitsByState = new Map<string, Set<string>>();
  for (const row of endedTermsRows) {
    const office = offices.get(row.officeKey);
    if (!office) continue;
    const set = endedTermUnitsByState.get(row.state) ?? new Set<string>();
    set.add(office.unit);
    endedTermUnitsByState.set(row.state, set);
  }
  if ((await manifestDigestNow(bucket, pin.key)) !== pin.sha256)
    throw new Error('Office scan edition changed');
  return {
    version,
    asOf: today,
    fullDigest: pin.sha256,
    claims,
    payClaims,
    publishedAt: pin.manifest.created_at,
    capacity,
    states,
    types,
    gaps,
    places,
    proofs,
    observations,
    resultsMeasured,
    monitoredSeats,
    unknownTermStart: { offices: unknownTermStartOffices, seats: unknownTermStartSeats },
    endedTerms: endedTermsRows,
    verifyStartActions: verifyStartRows,
    endedTermsReport,
    endedTermUnitsByState,
  };
}

// Integer ceiling keeps small populations in scope. A missing cohort has no target.
export function toNinetyFive(total: number, observed: number): number | null {
  if (
    !Number.isSafeInteger(total) ||
    !Number.isSafeInteger(observed) ||
    observed < 0 ||
    observed > total
  ) {
    throw new Error('Invalid office coverage count');
  }
  return total === 0 ? null : Math.max(0, total - Math.floor(total / 20) - observed);
}

function shortfalls(name: string, c: Counts) {
  const all = (n: number) => toNinetyFive(c.offices, n);
  const near = (missing: number) => toNinetyFive(c.closing, c.closing - missing);
  const cells = [
    all(c.offices - c.placeholder),
    all(c.sourcedRoster),
    all(c.withPay),
    all(c.powers),
    all(c.upcoming),
    near(c.needsRoster),
    near(c.needsBasics),
    near(c.needsThreshold),
  ];
  return '| ' + [name, ...cells.map((n) => n ?? '—')].join(' | ') + ' |';
}

// Separate party elections from other offices without dropping them from the workload.
export function typeBreakdown(types: ReadonlyMap<string, Counts>): string {
  const party = totals(),
    other = totals();
  for (const [type, c] of types) {
    const group = type === 'party-precinct-committee' || type === 'party-committee' ? party : other;
    for (const key of Object.keys(group) as (keyof Counts)[]) group[key] += c[key];
  }
  const line = (name: string, counts: Counts) =>
    '| ' + [name, ...Object.values(counts)].join(' | ') + ' |';
  const ranked = [...types].sort(
    ([a, x], [b, y]) =>
      y.needsRoster - x.needsRoster || y.knownPage - x.knownPage || a.localeCompare(b),
  );
  return [
    '### Office types',
    '',
    'First two rows are subtotals. The remaining rows cover the same offices by type, ordered by near-term roster gaps and then by known pages without holders. Counts describe office records. One record can represent several seats.',
    '',
    '| Type | Offices | Placeholders | Holder | Result only | Pay | Powers | Margin | Future election | Closing | Roster gaps | Filing gaps | Threshold gaps | Page without holder | Partial | Over capacity | Sourced roster |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
    line('Other offices', other),
    line('Party committees', party),
    ...ranked.map(([name, c]) => line(name, c)),
    '',
    '### Additional records to reach 95% in the published inventory',
    '',
    'Each column measures one signal independently. First five use all listed offices including placeholders. Last three use offices closing within 60 days. A sourced roster requires a non-placeholder record, the modeled headcount and a source URL for every person. Annual tax lists, derived links and terms ended before today do not qualify. A dash means no cohort. Zero means the signal met its target. Applicability, source quality, missing offices, seat counts and app loading require separate checks. Do not add columns or combine subtotals with types.',
    '',
    '| Type | Non-placeholder | Sourced roster | Pay | Powers | Upcoming | Near roster | Near filing | Near threshold |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|',
    shortfalls('Other offices', other),
    shortfalls('Party committees', party),
    ...ranked.map(([name, c]) => shortfalls(name, c)),
  ].join('\n');
}

export async function publishPriorities(
  ctx: RunContext,
  version: string,
  day: string,
  opts: {
    readonly dispatchBudget?: number;
    readonly parserUpdatedOn?: string | Readonly<Record<string, string>>;
    readonly sourceCiAnswers?: readonly SourceNightlyAnswer[];
    readonly sourceCiMetadata?: readonly SourceCiMetadata[];
    readonly termStarts?: ReadonlyMap<string, TermStartRule>;
    readonly vacantOffices?: ReadonlyMap<string, string>;
    /** Allow monitoring a last-active edition while a newer publication is still loading. */
    readonly allowFallbackEdition?: boolean;
  } = {},
) {
  const { bucket } = ctx;
  const assignments = holderSignals(day);
  const {
    states,
    types,
    gaps,
    places,
    proofs,
    observations,
    fullDigest,
    capacity: seats,
    claims,
    payClaims,
    publishedAt,
    resultsMeasured,
    monitoredSeats,
    unknownTermStart,
    endedTerms: endedTermsRows,
    endedTermsReport,
    endedTermUnitsByState,
  } = await scanOffices(bucket, version, day, assignments, {
    ...(opts.termStarts !== undefined ? { termStarts: opts.termStarts } : {}),
    ...(opts.vacantOffices !== undefined ? { vacantOffices: opts.vacantOffices } : {}),
  });
  if (!resultsMeasured) {
    ctx.log.warn('office_scan.results_not_measured', { version });
  }
  const pointer = await bucket.getJson(bucketKeys.pointer('full'), BundlePointerSchema);
  if (opts.allowFallbackEdition !== true && pointer?.version !== version) {
    throw new Error('Publication changed while scanning');
  }
  const lines = [
    '### Upcoming office evidence',
    '',
    'Full publication ' +
      version +
      ' on ' +
      day +
      '. Office counts, including placeholders. A roster gap requires a new check for missing evidence or a headcount mismatch. Partial and over-capacity counts exclude placeholders. Basics cover at least one track at the earliest closing date through day 60. Threshold gaps lack a basic track with a fee or signature count at that same close. Margin means any past certified general, general runoff or special with a margin. These counts precede app loading and identity checks.',
    ...(resultsMeasured
      ? []
      : [
          '',
          'Results file was omitted from this publication; certified-outcome and margin signals were not measured.',
        ]),
    '',
    '| Scope | Offices | Placeholders | Holder | Result only | Pay | Powers | Margin | Future election | Closing | Roster gaps | Filing gaps | Threshold gaps | Page without holder | Partial | Over capacity | Sourced roster | Priority units |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
  ];
  const order: Work[] = [];
  const reports: string[] = [];
  let reviewOffices = 0,
    reviewNames = 0;
  const refresh = refreshCounts();
  let planned = 0,
    paths = 0,
    recovering = 0;
  const disputes: string[] = [];
  const staleCalendars: string[] = [];
  const stalePay: string[] = [];
  const payVerified = { register: 0, statute: 0, template: 0 };
  const verifiedDates = { upcoming: 0, track: 0, filingDestination: 0, cutoffTime: 0 };
  const withoutWikidata: string[] = [];
  const incomplete: string[] = [];
  const unavailable: string[] = [];
  const missing: string[] = [];
  let noReaderDue = 0;
  let noReaderOverdue = 0;
  let oldestMissed: string | null = null;
  let verifiedReceipts = 0;
  let rejectedReceipts = 0;
  let zeroYieldReceipts = 0;
  const allOutcomes: Outcome[] = [];
  const allDispatches: Dispatch[] = [];
  const measuredPlans: Plan[] = [];
  const partyRoutes = new Set<string>();
  const untriedUnitsByRoute = new Map<string, number>();
  const gapAcc = createGapDiagnosticsAccumulator();
  const priorityClusters: OfficeGapClusterInput[] = [];
  const starvedByRoute = new Map<
    string,
    { lane: string; method: string; field: string; overdue: number; oldest: string; scopes: number }
  >();
  for (const { code } of [...PIPELINE_STATES, { code: 'US' }]) {
    const counts = states.get(code);
    if (!counts) {
      missing.push(code);
      continue;
    }
    let scores: ReadonlyMap<string, number> = new Map();
    let linkLosses: ReadonlyMap<string, string | null> = new Map();
    let pagesDue: ReadonlyMap<string, string> = new Map();
    let rostersDue: ReadonlyMap<string, string> = new Map();
    let stateCooledUnits: ReadonlySet<string> = new Set();
    const offices = observations.get(code);
    if (offices) {
      try {
        const candidates = claims.get(code);
        if (candidates) {
          try {
            const dates = await calendarFeedback(
              bucket,
              code,
              ctx.now,
              publishedAt,
              offices,
              candidates,
            );
            for (const [office, checks] of dates) {
              const row = offices.get(office);
              if (!row?.seats) continue;
              (row.evidence ??= {}).calendar = {
                office,
                unit: row.unit,
                type: row.type,
                district: row.district,
                seats: row.seats,
                fields: checks,
              };
              for (const field of ['upcoming', 'track', 'filingDestination', 'cutoffTime'] as const)
                if (checks[field]) verifiedDates[field]++;
            }
          } catch {
            staleCalendars.push(code);
          }
          claims.delete(code);
        }
        const rates = payClaims.get(code);
        if (rates) {
          try {
            const accepted = await payFeedback(bucket, code, ctx.now, publishedAt, offices, rates);
            for (const [office, check] of accepted) {
              const row = offices.get(office);
              if (!row) continue;
              (row.evidence ??= {}).pay = check;
              payVerified[check.from]++;
            }
          } catch {
            stalePay.push(code);
          }
          payClaims.delete(code);
        }
        const feedback = await statePlan(ctx, code, version, day, offices, proofs);
        await bucket.putJson(planKey(code), feedback.plan, PlanSchema);
        measuredPlans.push(feedback.plan);
        gapAcc.addParserDiagnostics(code, feedback.localDiagnostics);
        if (code !== 'US') {
          try {
            const discovery = await readStateBodyDiscovery(bucket, code);
            if (discovery) gapAcc.addBodyDiscovery(code, discovery);
          } catch {
            // Optional body-discovery summary never blocks priority publication.
          }
        }
        for (const r of feedback.plan.receipts) {
          if (r.rejected) rejectedReceipts++;
          else if (r.outcome === 'zero_yield') zeroYieldReceipts++;
          else verifiedReceipts++;
        }
        const stateOutcomes = outcomes(code, feedback.plan.receipts);
        allOutcomes.push(...stateOutcomes);
        const stateRecovery = recoveryProbeCandidates(stateOutcomes, {
          day,
          ...(opts.parserUpdatedOn !== undefined ? { parserUpdatedOn: opts.parserUpdatedOn } : {}),
        });
        const stateRecoveryProbes = new Map(
          stateRecovery.candidates.map((c) => [c.method, c.probeUnits]),
        );
        const stateCoolingDownMethods = new Set(stateRecovery.coolingDown.map((c) => c.method));
        const stateChronic = chronicZeroYieldUnits(stateOutcomes, {
          day,
          ...(opts.parserUpdatedOn !== undefined ? { parserUpdatedOn: opts.parserUpdatedOn } : {}),
        });
        stateCooledUnits = stateChronic.cooledUnits;
        if (feedback.disputed) disputes.push(code + ' (' + String(feedback.disputed) + ')');
        if (feedback.withoutWikidata) withoutWikidata.push(code);
        scores = feedback.scores;
        try {
          const ledger = await publishLedger(bucket, feedback.plan, offices, feedback.capacity, {
            recoveryProbes: stateRecoveryProbes,
            coolingDownMethods: stateCoolingDownMethods,
            chronicZeroYieldUnits: stateChronic.cooledUnits,
          });
          allDispatches.push(ledger.dispatch);
          for (const key of ledger.partyRoutes) partyRoutes.add(key);
          for (const [routeKey, count] of ledger.untriedByRoute) {
            const fullKey = `${code}|${routeKey}`;
            untriedUnitsByRoute.set(fullKey, (untriedUnitsByRoute.get(fullKey) ?? 0) + count);
          }
          gapAcc.add(ledger.dispatch, feedback.plan);
          priorityClusters.push(...officeClustersFromPlanMetrics(code, feedback.plan.metrics));
          noReaderDue += ledger.health.noReaderDue;
          noReaderOverdue += ledger.health.noReaderOverdue;
          if (
            ledger.health.oldestMissed !== null &&
            (oldestMissed === null || ledger.health.oldestMissed < oldestMissed)
          ) {
            oldestMissed = ledger.health.oldestMissed;
          }
          for (const route of ledger.health.starvedRoutes) {
            const k = `${route.lane}|${route.method}|${route.field}`;
            const cur = starvedByRoute.get(k);
            if (!cur) {
              starvedByRoute.set(k, {
                lane: route.lane,
                method: route.method,
                field: route.field,
                overdue: route.overdue,
                oldest: route.oldest,
                scopes: 1,
              });
            } else {
              cur.overdue += route.overdue;
              cur.scopes++;
              if (route.oldest < cur.oldest) cur.oldest = route.oldest;
            }
          }
          reviewOffices += feedback.capacity.size;
          for (const check of feedback.capacity.values()) reviewNames += check.listed;
          combineRefresh(refresh, ledger.refresh);
          planned += ledger.offices;
          paths = ledger.paths;
          recovering += ledger.losses;
          linkLosses = ledger.linkLosses;
          pagesDue = ledger.body;
          rostersDue = ledger.roster;
          order.push(...ledger.order);
          const ranked = new Map(feedback.scores);
          for (const [unit, score] of ledger.scores)
            ranked.set(unit, Math.max(score, ranked.get(unit) ?? 0));
          scores = ranked;
        } catch (error) {
          incomplete.push(code);
          ctx.log.warn('collection.office_ledger_unavailable', {
            state: code,
            errorClass: error instanceof Error ? error.name.slice(0, 100) : 'UnknownError',
          });
        }
        reports.push('| ' + summary(feedback.plan).join(' | ') + ' |');
      } catch (error) {
        // A missing or damaged method ledger cannot block evidence collection or erase its history.
        unavailable.push(code);
        ctx.log.warn('collection.plan_unavailable', {
          state: code,
          errorClass: error instanceof Error ? error.name.slice(0, 100) : 'UnknownError',
          errorMessage: (error instanceof Error ? error.message : String(error))
            .replace(/https?:\/\/\S+/gu, '[url]')
            .slice(0, 300),
        });
      }
    }
    if (code === 'US') continue;
    if (offices) {
      try {
        await publishDiscovery(
          bucket,
          code,
          version,
          day,
          discoveryUnits(offices, scores, pagesDue, stateCooledUnits),
        );
      } catch {
        ctx.log.warn('collection.discovery_unavailable', { state: code });
      }
    }
    const units = rankUnits(
      [...(gaps.get(code)?.values() ?? [])],
      scores,
      linkLosses,
      rostersDue,
      stateCooledUnits,
      endedTermUnitsByState.get(code),
    );
    await bucket.putJson(
      priorityKey(code),
      { version, asOf: day, state: code, units },
      PrioritySchema,
    );
    lines.push('| ' + [code, ...Object.values(counts), units.length].join(' | ') + ' |');
  }
  const diagnostics = yieldDiagnostics(allOutcomes, { topHotspots: 10 });
  const chronicSummary = chronicZeroYieldUnits(allOutcomes, {
    day,
    ...(opts.parserUpdatedOn !== undefined ? { parserUpdatedOn: opts.parserUpdatedOn } : {}),
  }).summary;
  const recovery = recoveryProbeCandidates(allOutcomes, {
    day,
    ...(opts.parserUpdatedOn !== undefined ? { parserUpdatedOn: opts.parserUpdatedOn } : {}),
  });
  const recoveryProbeByMethod = new Map(
    recovery.candidates.map((c) => [`${c.state}|${c.method}`, c.probeUnits]),
  );
  const coolingDownMethods = new Set(recovery.coolingDown.map((c) => `${c.state}|${c.method}`));
  const repairNeededMethods = new Set(
    diagnostics.demotedMethods
      .filter((m) => m.status === 'repair_needed')
      .map((m) => `${m.state}|${m.method}`),
  );
  const demands = dispatchDemands(allDispatches, {
    scopeFor: ({ state, lane, method, field }) => {
      if (state === 'US') return 'federal';
      if (partyRoutes.has(`${state}|${lane}|${method}|${field}`)) return 'party';
      if (lane === 'pipeline-local') return 'local';
      return 'state';
    },
    untriedUnitsByRoute,
    recoveryProbeByMethod,
  });
  const nationalSchedule = allocateDispatchBudget(demands, {
    day,
    budget: opts.dispatchBudget ?? DEFAULT_NATIONAL_DISPATCH_BUDGET,
    coolingDownMethods,
    repairNeededMethods,
  });
  const dispatchMetrics = summarizeBudgetedDispatch(nationalSchedule);
  const prioritizedOrder = attachEndedTerms(
    orderWorkBySchedule(order, nationalSchedule),
    endedTermsRows,
  );
  if (prioritizedOrder.length) {
    try {
      const active = await bucket.getJson(bucketKeys.pointer('full'), BundlePointerSchema);
      if (active?.version === version)
        await bucket.putJson(ORDER_KEY, { version, day, rows: prioritizedOrder }, OrderSchema);
    } catch {
      ctx.log.warn('collection.order_unavailable');
      lines.push('', 'Workflow order unavailable. Existing jobs keep their default order.');
    }
  }
  if (endedTermsReport.totals.total > 0 || (endedTermsReport.verifyStartActions?.length ?? 0) > 0) {
    ctx.log.info('collection.ended_terms', {
      version,
      day,
      totals: endedTermsReport.totals,
      byState: endedTermsReport.byState,
    });
    try {
      const active = await bucket.getJson(bucketKeys.pointer('full'), BundlePointerSchema);
      if (active?.version === version) {
        await bucket.putJson(ENDED_TERMS_KEY, endedTermsReport, EndedTermsReportSchema);
      }
    } catch {
      ctx.log.warn('collection.ended_terms_unavailable');
    }
  }
  const federal = states.get('US');
  if (federal) lines.push('| ' + ['US', ...Object.values(federal), 0].join(' | ') + ' |');
  if (missing.length) lines.push('', 'No inventory measured for ' + missing.join(', ') + '.');
  lines.push(...endedTermsMarkdown(endedTermsReport));
  lines.push('', ...seatSummary(seats), '', typeBreakdown(types));
  lines.push(
    '',
    '### Office-level collection',
    '',
    refreshLine(refresh),
    'Verified published compensation on ' +
      String(payVerified.register) +
      ' offices from current-year registers, ' +
      String(payVerified.statute) +
      ' from statutory schedules and ' +
      String(payVerified.template) +
      ' from cited templates. Each match uses the original check date. Ceilings and historical values do not count.',
    ...(stalePay.length
      ? [
          'Compensation evidence could not be verified for ' +
            stalePay.join(', ') +
            '. Keep outstanding checks due.',
        ]
      : []),
    'Exact rule checks on every applicable path for an office. Future elections ' +
      String(verifiedDates.upcoming) +
      ', filing routes ' +
      String(verifiedDates.track) +
      ', filing destinations ' +
      String(verifiedDates.filingDestination) +
      ', cutoff times ' +
      String(verifiedDates.cutoffTime) +
      '. These checks verify source text before loading.',
    ...(staleCalendars.length
      ? [
          'Could not verify calendar receipts for ' +
            staleCalendars.join(', ') +
            '. Keep outstanding checks due.',
        ]
      : []),
    '',
    String(planned) +
      ' modeled offices have instructions for ' +
      String(paths) +
      ' checks apiece. The publication measures ' +
      String(fields.length) +
      ' office signals. Other checks need separate evidence and applicability review. ' +
      String(recovering) +
      ' offices have a previously observed signal to recover. Schedules suggest when to review a source. They do not send messages, authorize spending or confirm a fetch.',
  );
  if (reviewOffices)
    lines.push(
      '',
      String(reviewOffices) +
        ' offices need a seat-count or district review. Their pages listed ' +
        String(reviewNames) +
        ' names across the affected groups. Each group lists more names than its modeled capacity. None of these signals establishes an assignment or changes the seat count.',
    );
  if (incomplete.length || unavailable.length)
    lines.push(
      '',
      'Office plans unavailable for ' + [...incomplete, ...unavailable].join(', ') + '.',
    );
  lines.push('', await reachReport(ctx, gaps, places));
  const topStarved = [...starvedByRoute.values()]
    .sort(
      (a, b) =>
        a.oldest.localeCompare(b.oldest) ||
        b.overdue - a.overdue ||
        a.method.localeCompare(b.method),
    )
    .slice(0, 10);
  let resultsLines: readonly string[] = [];
  try {
    const activePointer = await bucket.getJson(bucketKeys.pointer('full'), BundlePointerSchema);
    if (activePointer?.version === version) {
      const resultsReport = await publishResultReport(
        bucket,
        version,
        PIPELINE_STATES.map((s) => s.code),
      );
      gapAcc.addResultRoutes(resultsReport.rows);
      resultsLines = resultsReport.lines;
    }
  } catch {
    ctx.log.warn('collection.results_unavailable');
    resultsLines = [
      '',
      'Result placement measurements unavailable. Check the source stage metadata.',
    ];
  }
  const gapReport = gapAcc.finish({
    topBottlenecks: 15,
    topNoReaderFields: 15,
    topParserReasons: 15,
    topCmsPatterns: 20,
    topResultsStates: 15,
  });
  if (reports.length) {
    try {
      const active = await bucket.getJson(bucketKeys.pointer('full'), BundlePointerSchema);
      if (active?.version === version) {
        await bucket.putJson(
          CMS_FAILURE_REPORT_KEY,
          { version, day, summary: gapReport.cmsFailures },
          CmsFailureReportSchema,
        );
      }
    } catch {
      ctx.log.warn('collection.parser_failures_unavailable');
    }
  }
  const totalCost =
    Math.round(diagnostics.byMethod.reduce((sum, row) => sum + row.totalCost, 0) * 10_000) / 10_000;
  const readerRepairs = summarizeReaderRepairs(measuredPlans, 25);
  const allBrokenReaders = measuredPlans.flatMap((plan) => readerRepairEntries(plan));
  const repairDrill = buildRepairDrillReport({
    version,
    day,
    brokenReaders: allBrokenReaders,
  });
  if (repairDrill.totalBrokenReaders > 0) {
    try {
      const active = await bucket.getJson(bucketKeys.pointer('full'), BundlePointerSchema);
      if (active?.version === version) {
        await bucket.putJson(REPAIR_DRILL_REPORT_KEY, repairDrill, RepairDrillReportSchema);
      }
    } catch {
      ctx.log.warn('collection.repair_drill_unavailable');
    }
  }
  const unprovedSeatsReport = evaluateUnprovedSeats(monitoredSeats, day, {
    unknownTermStartOffices: unknownTermStart.offices,
    unknownTermStartSeats: unknownTermStart.seats,
  });
  const sourceCiStatus =
    opts.sourceCiAnswers !== undefined
      ? classifySourcesCiStatus({
          day,
          answers: opts.sourceCiAnswers,
          ...(opts.sourceCiMetadata !== undefined ? { metadata: opts.sourceCiMetadata } : {}),
        })
      : null;
  if (sourceCiStatus !== null) {
    try {
      const active = await bucket.getJson(bucketKeys.pointer('full'), BundlePointerSchema);
      if (active?.version === version) {
        await bucket.putJson(
          SOURCE_CI_STATUS_REPORT_KEY,
          sourceCiStatus,
          SourceCiStatusReportSchema,
        );
      }
    } catch {
      ctx.log.warn('collection.source_ci_status_unavailable');
    }
  }
  const attemptEntries: AttemptTrackingEntry[] = nationalSchedule.items.map((item, idx) => ({
    spec: buildDispatchAttemptSpec({
      state: item.state,
      unit: `${item.state}:${item.lane}:${item.method}`,
      lane: item.lane,
      method: item.method,
      field: item.field,
      reason: item.reason,
      generation: version,
      sequence: idx,
    }),
    counts: {
      planned: item.unitsDue,
      dispatched: item.allocated,
      attempted: 0,
      observed: 0,
      placed: 0,
      held: 0,
      loaded: 0,
      verified: 0,
    },
  }));
  const attemptTracking = summarizeAttemptTracking(attemptEntries);
  const engineHealth = {
    version,
    day,
    noReaderDue,
    noReaderOverdue,
    oldestMissed,
    verifiedReceipts,
    rejectedReceipts,
    zeroYieldReceipts,
    totalCost,
    reader_repair: readerRepairs.reader_repair,
    readerRepairs,
    repairDrill: {
      dryRun: repairDrill.dryRun,
      autoApply: repairDrill.autoApply,
      totalBrokenReaders: repairDrill.totalBrokenReaders,
      statesAffected: repairDrill.statesAffected,
      plannedSpendUsd: repairDrill.plannedSpendUsd,
      counts: repairDrill.counts,
    },
    unprovedSeats: {
      totals: unprovedSeatsReport.totals,
      byState: unprovedSeatsReport.byState,
    },
    attemptTracking,
    ...(sourceCiStatus !== null ? { sourceCiStatus: sourceCiStatus.totals } : {}),
    starvedRoutes: starvedByRoute.size,
    dispatchBudget: dispatchMetrics.budget,
    allocatedTotal: dispatchMetrics.allocatedTotal,
    protectedAllocated: dispatchMetrics.protectedAllocated,
    starvedAllocated: dispatchMetrics.starvedAllocated,
    untriedAllocated: dispatchMetrics.untriedAllocated,
    recoveryProbeAllocated: dispatchMetrics.recoveryProbeAllocated,
    coolingDownDeferredUnits: dispatchMetrics.coolingDownDeferredUnits,
    recoveryProbeCandidateCount: recovery.candidates.length,
    coolingDownMethodCount: recovery.coolingDown.length,
    cooledUnitCount: chronicSummary.totalCooledUnits,
    chronicZeroYield: chronicSummary,
    deferredDemands: dispatchMetrics.deferredDemands,
    demotedMethodCount: diagnostics.demotedMethods.length,
    demotedMethods: diagnostics.demotedMethods,
    gapSummary: {
      totalMissing: gapReport.totalMissing,
      totalOverdue: gapReport.totalOverdue,
      totalLost: gapReport.totalLost,
      readerMissing: gapReport.readerMissing,
      noReaderMissing: gapReport.noReaderMissing,
      noReaderFields: gapReport.noReaderByField.length,
      bottlenecks: gapReport.topBottlenecks.length,
      publicBottlenecks: gapReport.topPublicBottlenecks.length,
      partyBottlenecks: gapReport.topPartyBottlenecks.length,
      parserFailureCount: gapReport.parserFailures.totalCount,
      parserFailureReasons: gapReport.parserFailures.topReasons.length,
      cmsFailureCount: gapReport.cmsFailures.totalCount,
      cmsFailureFamilies: gapReport.cmsFailures.byCmsFamily.length,
      resultsUnmappedContests: gapReport.resultsBacklog.totalUnmapped,
      resultsBacklogStates: gapReport.resultsBacklog.statesWithBacklog,
    },
    noReaderByField: gapReport.noReaderByField,
    topGapBottlenecks: gapReport.topBottlenecks,
    topPublicGapBottlenecks: gapReport.topPublicBottlenecks,
    topPartyGapBottlenecks: gapReport.topPartyBottlenecks,
    parserFailures: gapReport.parserFailures,
    cmsFailures: gapReport.cmsFailures,
    resultsBacklog: gapReport.resultsBacklog,
    methodYield: diagnostics.byMethod,
    topZeroYieldHotspots: diagnostics.topZeroYieldHotspots,
  };
  ctx.log.info('collection.engine_health', engineHealth);
  lines.push(
    '',
    '### Engine health and starvation',
    '',
    'Learning receipts across measured scopes: ' +
      String(verifiedReceipts) +
      ' verified, ' +
      String(rejectedReceipts) +
      ' rejected, ' +
      String(zeroYieldReceipts) +
      ' zero-yield (total measured cost: ' +
      String(totalCost) +
      '). Due checks without an automated reader (`source-review`): ' +
      String(noReaderDue) +
      ' (' +
      String(noReaderOverdue) +
      ' overdue).' +
      (oldestMissed === null ? '' : ' Oldest missed check: ' + oldestMissed + '.'),
    'National dispatch budget: ' +
      String(dispatchMetrics.allocatedTotal) +
      '/' +
      String(dispatchMetrics.budget) +
      ' allocated (' +
      String(dispatchMetrics.starvedAllocated) +
      ' starved-oldest, ' +
      String(dispatchMetrics.protectedAllocated) +
      ' protected local/party, ' +
      String(dispatchMetrics.untriedAllocated) +
      ' untried-discovery, ' +
      String(dispatchMetrics.recoveryProbeAllocated) +
      ' parser-recovery, ' +
      String(dispatchMetrics.deferredDemands) +
      ' deferred routes).',
    'Gap-closure backlog: ' +
      String(gapReport.totalMissing) +
      ' missing checks (' +
      String(gapReport.readerMissing) +
      ' with automated reader, ' +
      String(gapReport.noReaderMissing) +
      ' without reader), ' +
      String(gapReport.totalOverdue) +
      ' overdue, ' +
      String(gapReport.totalLost) +
      ' regressions.',
  );
  if (topStarved.length) {
    lines.push(
      '',
      '| Lane | Method | Field | Scopes | Overdue | Oldest missed |',
      '|---|---|---|---:|---:|---|',
      ...topStarved.map(
        (r) =>
          `| ${r.lane} | ${r.method} | ${r.field} | ${String(r.scopes)} | ${String(r.overdue)} | ${r.oldest} |`,
      ),
    );
  }
  if (diagnostics.byMethod.length) {
    lines.push(
      '',
      '#### Method yield efficiency',
      '',
      '| Method | Verified | Zero-yield | Rejected | Total cost | Yield / cost |',
      '|---|---:|---:|---:|---:|---:|',
      ...diagnostics.byMethod.map(
        (r) =>
          `| ${r.method} | ${String(r.verified)} | ${String(r.zeroYield)} | ${String(r.rejected)} | ${String(r.totalCost)} | ${r.yieldPerCost === null ? '—' : r.yieldPerCost.toFixed(2)} |`,
      ),
    );
  }
  if (diagnostics.topZeroYieldHotspots.length) {
    lines.push(
      '',
      '#### Top zero-yield repair targets',
      '',
      '| State | Method | Zero-yield | Verified | Rejected | Total cost | Zero-yield rate |',
      '|---|---|---:|---:|---:|---:|---:|',
      ...diagnostics.topZeroYieldHotspots.map(
        (h) =>
          `| ${h.state} | ${h.method} | ${String(h.zeroYield)} | ${String(h.verified)} | ${String(h.rejected)} | ${String(h.totalCost)} | ${(h.zeroYieldRate * 100).toFixed(1)}% |`,
      ),
    );
  }
  if (diagnostics.demotedMethods.length) {
    lines.push(
      '',
      '#### Demoted and decaying methods',
      '',
      '| State | Method | Status | Reason | Consecutive zero-yield | Verified | Yield / cost | Trend ratio |',
      '|---|---|---|---|---:|---:|---:|---:|',
      ...diagnostics.demotedMethods.map(
        (m) =>
          `| ${m.state} | ${m.method} | ${m.status} | ${m.reason} | ${String(m.consecutiveZeroYield)} | ${String(m.verified)} | ${m.yieldPerCost === null ? '—' : m.yieldPerCost.toFixed(2)} | ${m.yieldPerCostRatio === null ? '—' : m.yieldPerCostRatio.toFixed(2)} |`,
      ),
    );
  }
  lines.push(...renderGapDiagnosticsMarkdown(gapReport));
  const priorityQueue = buildGapPriorityQueue({
    officeClusters: priorityClusters,
    adapterYields: yieldInputsFromDemotedMethods(diagnostics.demotedMethods),
  });
  lines.push(...renderGapPriorityMarkdown(priorityQueue));
  lines.push(
    '',
    '### Collection decisions',
    '',
    'Each plan contains up to 2,000 office and field examples. Credits count distinct roster placements and office page or contact observations matched to proof in a full publication over 90 days. Rejections are capacity conflicts. Pending means a matching supported publication is still needed. These are collection signals before loading. The crawl, discovery and local plans can reprioritize eligible work. No requests are added. Owner, reader-repair and search counts request review only.',
    '',
    '| Scope | Examples | Credits | Rejected | Pending | Regressions | Flat fields for two editions | Access review | Reader repair | Broken readers | Search review |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|---|---:|',
    ...reports,
  );
  if (readerRepairs.reader_repair > 0) {
    lines.push(
      '',
      '#### Broken readers (reader-repair)',
      '',
      `Broken directory readers recorded across measured scopes: ${String(readerRepairs.reader_repair)} across ${String(readerRepairs.states)} states (format=${String(readerRepairs.byReason.format)}, not_found=${String(readerRepairs.byReason.not_found)}${readerRepairs.byReason.unknown > 0 ? `, unknown=${String(readerRepairs.byReason.unknown)}` : ''}).`,
      '',
      '| State | Directory | Failure reason |',
      '|---|---|---|',
      ...readerRepairs.top.map((entry) => `| ${entry.state} | ${entry.source} | ${entry.reason} |`),
    );
    lines.push(...repairDrillLines(repairDrill));
  }
  lines.push(...unprovedSeatLines(unprovedSeatsReport));
  if (sourceCiStatus !== null) {
    lines.push('', renderSourceCiStatusMarkdown(sourceCiStatus).trimEnd());
  }
  lines.push(...resultsLines);
  if (disputes.length)
    lines.push(
      '',
      'Conflicting published and rejected placements excluded from source ranking in ' +
        disputes.join(', ') +
        '. Review capacity and source dates before rematching.',
    );
  if (withoutWikidata.length)
    lines.push(
      '',
      'Wikidata listing unavailable for ' +
        withoutWikidata.join(', ') +
        '. Independent roster readers passed. No Wikidata attribution was credited.',
    );
  if (unavailable.length)
    lines.push(
      '',
      'Collection feedback unavailable for ' + unavailable.join(', ') + '. Default order used.',
    );
  try {
    lines.push(
      '',
      await publishAssignments(bucket, version, fullDigest, day, observations, assignments),
    );
  } catch {
    ctx.log.warn('collection.assignment_evidence_unavailable');
    lines.push(
      '',
      'Officeholder evidence unavailable. The last verified report is retained. Check the people, records and money editions before comparing coverage.',
    );
  }
  try {
    lines.push('', await publishFormReport(ctx, version, day, fullDigest, observations));
  } catch {
    ctx.log.warn('collection.forms_unavailable');
    lines.push('', 'Filing form reconciliation unavailable. The last verified report is retained.');
  }
  return { markdown: lines.join('\n') + '\n', missing, unavailable, engineHealth };
}
